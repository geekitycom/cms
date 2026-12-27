import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

import {
  carriersField,
  COMMENT_KINDS,
  COMMENT_SOURCES,
  COMMENT_STATUSES,
  importedFields,
  REDACTED_FIELDS,
  rsvpField,
  stringListOf,
  viaField,
} from '../store/admin-store.ts';
import type {
  AdminStore,
  CommentContent,
  CommentRecord,
  CommentStatus,
  PostComment,
} from '../store/admin-store.ts';
import type { Document } from '../content/document.ts';
import { isWebUrl } from '../content/enclosure.ts';
import { rsvpValue } from '../content/rsvp.ts';
import type { RsvpValue } from '../content/rsvp.ts';
import { isTrashedPath } from '../content/store.ts';
import type { DocumentLookup } from '../content/store.ts';
import {
  readFileIfPresentSync,
  withCrossProcessLock,
  writeFileAtomicallySync,
} from '../files/atomic.ts';
import { COMMENT_EMAILS, dataPath } from '../files/data-files.ts';
import { messageOf } from '../util/errors.ts';
import { nonEmptyStringOrNull } from '../util/forms.ts';
import { isRecord } from '../util/guards.ts';
import { isKey } from '../content/guids.ts';

/**
 * Native comments as the files that hold them.
 *
 * The filesystem is the source of truth for everything durable, and a comment
 * somebody typed into this site is exactly that: nothing else holds it, and no
 * other server can be asked for it again. So it lives under
 * `content/_data/comments/`, one JSON file per post, which puts it in git
 * beside the posts, hands it to an Eleventy build of the same directory, and
 * leaves SQLite holding nothing but an index — one rebuilt from these files on
 * every boot and deletable at rest.
 *
 * The two rules `federation/records.ts` follows apply here for the same
 * reasons, and are why every writer in this module goes through
 * {@link withCrossProcessLock}, which a plugin's command and the server
 * beside it both take:
 *
 * - **The file first, the index inside the same step.** Two comments arriving
 *   at once cannot leave the index saying something the file does not.
 * - **The index is derived, never told.** A row is built from a file entry by
 *   {@link commentFrom} whether it is being written for the first time or
 *   rebuilt at boot.
 *
 * **The email and the address hash are not in the file.** Everything under
 * `content/` is published and goes into git, where a removed line stays in
 * history until somebody rewrites it, so a commenter's `author.email`, the
 * `notify` that only means anything beside it and the `addressHash` only a
 * moderator reads live in a file of the same name under `data/comments/`
 * instead (mode `0600`), keyed by comment id. A record read here has them
 * merged back in, and a record written here is split again, so nothing outside
 * this module and the boot migrations knows there are two files.
 *
 * The entry shape is deliberately wider than a form submission. A webmention
 * is somebody else's post pointing at this one: it has a `url` and no
 * email, it may be a like rather than a reply, and it belongs in the same file
 * and the same thread. So every entry says its `source` and its `kind`, and
 * nothing here assumes a person filled in a form.
 */

/** Where the comment files live, relative to the content directory. */
export const COMMENTS_DATA_DIRECTORY = '_data/comments';

/** The absolute path of one site's `content/_data/comments`. */
export function commentsDirectory(contentDir: string): string {
  return path.join(contentDir, ...COMMENTS_DATA_DIRECTORY.split('/'));
}

/**
 * The name of one post's comment file, in `content/` and in `data/` alike.
 *
 * The readable part may be the same for two permalinks, or empty: the digits
 * tell them apart. A name is lower-case ASCII, so a file system that ignores
 * case or Unicode normalisation keeps two names apart too.
 */
export function commentFileName(permalink: string): string {
  if (permalink === '') throw new Error('A comment file is named after a permalink, not "".');
  const readable = permalink
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, READABLE_LENGTH)
    .replace(/^-|-$/g, '');
  const digits = createHash('sha256').update(permalink).digest('hex').slice(0, 16);
  return `${readable === '' ? '' : `${readable}-`}${digits}.json`;
}

const READABLE_LENGTH = 80;

export function commentsFile(contentDir: string, permalink: string): string {
  return path.join(commentsDirectory(contentDir), commentFileName(permalink));
}

/** Nobody but the site's own user reads a commenter's email. */
export const COMMENT_EMAILS_FILE_MODE = 0o600;

/**
 * The private file of one post's commenters' emails and address hashes, named
 * as its comment file is but never published.
 */
export function commentEmailsFile(dataDir: string, permalink: string): string {
  return dataPath(dataDir, COMMENT_EMAILS, commentFileName(permalink));
}

/** What `data/` holds about one comment: how to reach whoever wrote it, and where it came from. */
export interface CommentContact {
  email: string | null;
  /** Whether to write to `email` about replies. */
  notify: boolean;
  addressHash: string | null;
}

/** A comment as `content/` spells it: everything but what a {@link CommentContact} holds. */
type PublishedComment = Omit<CommentRecord, 'author' | 'notify' | 'addressHash'> & {
  author: Omit<CommentRecord['author'], 'email'>;
};

/** A {@link CommentRecord} on its way in, before the store has named it. */
export type NewComment = Omit<CommentRecord, 'id'> & {
  permalink: string;
  /** Its key, when a caller has one. Minted when it does not. */
  id?: string | undefined;
};

/** What every writer here needs: the files it owns, and the index over them. */
export interface CommentRecords {
  /** The index the files are rebuilt into. */
  readonly admin: AdminStore;
  /** The content directory the files live under. */
  readonly contentDir: string;
  /** The data directory the commenters' emails and address hashes live under. */
  readonly dataDir: string;
}

/**
 * One post's comments, as its files say them, oldest first.
 *
 * A missing file is no comments, which is what almost every post has. An
 * entry without an id or a name is left out, and every write puts it back as
 * it was. A file that does not parse throws, naming it: every writer reads
 * before it writes, and a file read as empty would be written back holding
 * only the new comment.
 */
export function readComments(
  records: Pick<CommentRecords, 'contentDir' | 'dataDir'>,
  permalink: string,
): CommentRecord[] {
  return readPost(records, permalink).comments;
}

/**
 * One post's comments with their emails and address hashes merged back in.
 *
 * `data/` wins over `content/`. One still in a comment file is read too, so a
 * site that has not booted since upgrading loses nothing before
 * `migrateCommentEmails` moves it.
 */
function readPost(
  records: Pick<CommentRecords, 'contentDir' | 'dataDir'>,
  permalink: string,
): HeldPost {
  const held = readNamed(records, commentFileName(permalink));
  if (held.post !== '' && held.post !== permalink) {
    throw new Error(
      `${commentsFile(records.contentDir, permalink)} holds the comments on ${held.post}, ` +
        `so nothing is read from it or written to it for ${permalink}.`,
    );
  }
  return held;
}

function readNamed(
  records: Pick<CommentRecords, 'contentDir' | 'dataDir'>,
  name: string,
): HeldPost {
  const held = fileContents(path.join(commentsDirectory(records.contentDir), name));
  const contacts = contactsIn(dataPath(records.dataDir, COMMENT_EMAILS, name));
  const uninterpretedIds = new Set(held.uninterpreted.flatMap((kept) => idOf(kept.entry)));
  return {
    post: held.post,
    uninterpreted: {
      entries: held.uninterpreted,
      contacts: new Map([...contacts].filter(([id]) => uninterpretedIds.has(id))),
    },
    comments: held.comments.map((comment) => {
      const held = contacts.get(comment.id);
      if (held === undefined) return comment;
      const { email, notify, addressHash } = mergedContact(held, contactOf(comment));
      return { ...comment, author: { ...comment.author, email }, notify, addressHash };
    }),
  };
}

export function isCarried(comment: { readonly via?: string | null | undefined }): boolean {
  return comment.via !== undefined;
}

interface HeldPost {
  post: string;
  comments: CommentRecord[];
  uninterpreted: Uninterpreted;
}

/** Entries this version cannot read, and their emails, kept in place on every write. */
interface Uninterpreted {
  entries: KeptEntry[];
  contacts: ReadonlyMap<string, CommentContact>;
}

/**
 * One entry kept as written, and the ids of the comments before it in the
 * file, nearest first: it is written back after the nearest one still there.
 */
interface KeptEntry {
  entry: unknown;
  after: readonly string[];
}

function idOf(entry: unknown): string[] {
  return isRecord(entry) && typeof entry['id'] === 'string' ? [entry['id']] : [];
}

/** The comments and the kept entries in one list, each kept one in its place. */
function laidOut(comments: readonly CommentRecord[], kept: readonly KeptEntry[]): unknown[] {
  const at = new Map(comments.map((comment, index) => [comment.id, index]));
  const placed = kept.map(({ entry, after }) => ({
    entry,
    behind: after.map((id) => at.get(id)).find((index) => index !== undefined) ?? -1,
  }));
  const keptBehind = (index: number): unknown[] =>
    placed.filter((one) => one.behind === index).map((one) => one.entry);
  return [
    ...keptBehind(-1),
    ...comments.flatMap((comment, index) => [publishedEntryOf(comment), ...keptBehind(index)]),
  ];
}

/**
 * Write one post's comments: the emails and address hashes to `data/`,
 * everything else to `content/`. Called inside the lock on the post's comment file,
 * which covers both: once boot is done, only this module writes the private
 * file.
 *
 * `data/` goes first, so a crash between the writes never loses an email or a
 * hash. `leaving` holds what `data/` has under ids this write renames away,
 * kept there until the comment file is written.
 */
function writePost(
  records: Pick<CommentRecords, 'contentDir' | 'dataDir'>,
  permalink: string,
  comments: readonly CommentRecord[],
  uninterpreted: Uninterpreted,
  leaving: ReadonlyMap<string, CommentContact> = new Map(),
): void {
  const contacts = new Map([...uninterpreted.contacts, ...contactsOf(comments)]);
  writeContacts(records.dataDir, permalink, new Map([...leaving, ...contacts]));
  writeFileAtomicallySync(
    commentsFile(records.contentDir, permalink),
    commentsJson(permalink, laidOut(comments, uninterpreted.entries)),
    { durable: true },
  );
  if (leaving.size > 0) writeContacts(records.dataDir, permalink, contacts);
}

function writeContacts(
  dataDir: string,
  permalink: string,
  contacts: ReadonlyMap<string, CommentContact>,
): void {
  const privateFile = commentEmailsFile(dataDir, permalink);
  if (contacts.size === 0) {
    rmSync(privateFile, { force: true });
    return;
  }
  writeFileAtomicallySync(privateFile, contactsJson(contacts), {
    mode: COMMENT_EMAILS_FILE_MODE,
    durable: true,
  });
}

/** What `data/` holds for these comments, by comment id. */
function contactsOf(comments: readonly CommentRecord[]): Map<string, CommentContact> {
  return new Map(
    comments
      .map((comment) => [comment.id, contactOf(comment)] as const)
      .filter(([, { email, addressHash }]) => email !== null || addressHash !== null),
  );
}

function contactOf({ author, notify, addressHash }: CommentRecord): CommentContact {
  return { email: author.email, notify, addressHash };
}

/**
 * Two records of one comment as one. Where both have an email or a hash, the
 * first's is kept, and `notify` goes with the email.
 */
export function mergedContact(first: CommentContact, second: CommentContact): CommentContact {
  const { email, notify } = first.email === null ? second : first;
  return { email, notify, addressHash: first.addressHash ?? second.addressHash };
}

function assertKeys(file: string, ids: Iterable<string>): void {
  for (const id of ids) {
    if (!isKey(id)) {
      throw new Error(`${file}: comment id "${id}" is not a key of 16 lowercase hex digits.`);
    }
  }
}

/**
 * What a private file holds, by comment id. A missing file holds nothing; one
 * that is not JSON of that shape throws, naming the file, so nothing writes
 * over or removes what cannot be read back from anywhere else.
 */
export function contactsIn(file: string): Map<string, CommentContact> {
  const contacts = new Map<string, CommentContact>();
  const parsed = parsedFile(file);
  if (parsed === undefined || parsed['comments'] === undefined) return contacts;
  if (!isRecord(parsed['comments'])) throw unreadable(file, '"comments" is not an object');

  for (const [id, value] of Object.entries(parsed['comments'])) {
    if (!isRecord(value)) continue;
    const email = nonEmptyStringOrNull(value['email']);
    const addressHash = nonEmptyStringOrNull(value['addressHash']);
    if (email === null && addressHash === null) continue;
    contacts.set(id, { email, notify: value['notify'] === true, addressHash });
  }
  return contacts;
}

/** A private file's contents: what each comment has, indented, newline ended. */
export function contactsJson(contacts: ReadonlyMap<string, CommentContact>): string {
  const comments = Object.fromEntries(
    [...contacts].map(([id, { email, notify, addressHash }]) => [
      id,
      {
        ...(email === null ? {} : { email, notify }),
        ...(addressHash === null ? {} : { addressHash }),
      },
    ]),
  );
  return `${JSON.stringify({ comments }, null, 2)}\n`;
}

function fileContents(file: string): {
  post: string;
  comments: CommentRecord[];
  uninterpreted: KeptEntry[];
} {
  const parsed = parsedFile(file);
  if (parsed === undefined) return { post: '', comments: [], uninterpreted: [] };

  const entries: unknown = parsed['comments'] ?? [];
  if (!Array.isArray(entries)) throw unreadable(file, '"comments" is not a list');
  const comments: CommentRecord[] = [];
  const uninterpreted: KeptEntry[] = [];
  for (const entry of entries) {
    const comment = commentFrom(entry);
    if (comment !== undefined) comments.push(comment);
    else uninterpreted.push({ entry, after: comments.map((before) => before.id).reverse() });
  }
  return {
    post: typeof parsed['post'] === 'string' ? parsed['post'] : '',
    comments,
    uninterpreted,
  };
}

function parsedFile(file: string): Record<string, unknown> | undefined {
  const source = readFileIfPresentSync(file);
  if (source === undefined) return undefined;

  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    throw unreadable(file, messageOf(error));
  }
  if (!isRecord(parsed)) throw unreadable(file, 'it is not a JSON object');
  return parsed;
}

function unreadable(file: string, why: string): Error {
  return new Error(
    `${file} cannot be read (${why}), so nothing is written to it until it is repaired.`,
  );
}

/**
 * One file entry as the record it is, or `undefined` when it is not one.
 *
 * An entry needs an id and a name and nothing else: everything a hand-written
 * file leaves out gets the value that means "the site was not told", so a
 * template printing it has something to print. An entry with no id is refused,
 * because an id is what a reply names and what a moderation action moves.
 */
function commentFrom(value: unknown): CommentRecord | undefined {
  if (!isRecord(value)) return undefined;

  const id = value['id'];
  if (typeof id !== 'string' || id === '') return undefined;

  const author = isRecord(value['author']) ? value['author'] : {};
  const content = isRecord(value['content']) ? value['content'] : {};
  const name = typeof author['name'] === 'string' ? author['name'] : '';
  if (name === '') return undefined;

  return {
    id,
    source: oneOf(value['source'], COMMENT_SOURCES, 'comment'),
    kind: oneOf(value['kind'], COMMENT_KINDS, 'reply'),
    // An entry that does not say where it stands is waiting: showing something
    // nobody approved would be the one mistake this cannot make.
    status: oneOf(value['status'], COMMENT_STATUSES, 'pending'),
    author: {
      name,
      url: webLink(author['url']),
      email: nonEmptyStringOrNull(author['email']),
      avatar: webLink(author['avatar']),
    },
    content: {
      markdown: typeof content['markdown'] === 'string' ? content['markdown'] : '',
      html: typeof content['html'] === 'string' ? content['html'] : '',
    },
    submitted: typeof value['submitted'] === 'string' ? value['submitted'] : '',
    addressHash: nonEmptyStringOrNull(value['addressHash']),
    inReplyTo: nonEmptyStringOrNull(value['inReplyTo']),
    url: nonEmptyStringOrNull(value['url']),
    // An entry that does not say means one that never asked: a comment file
    // written before reply notices existed, or edited by hand, has nobody
    // waiting on it, and defaulting the other way would email people who never
    // opted in.
    notify: value['notify'] === true,
    ...redactedIn(value['redacted']),
    ...rsvpField(rsvpValue(value['rsvp'])),
    ...viaField(nonEmptyStringOrNull(value['via'])),
    ...carriersField(nonEmptyStringOrNull(value['via']), stringListOf(value['carriers'])),
    ...importedFields({
      migrated: value['migrated'] === true,
      origin: nonEmptyStringOrNull(value['origin']),
      user: nonEmptyStringOrNull(value['user']),
      actor: nonEmptyStringOrNull(value['actor']),
      edits: nonEmptyStringOrNull(value['edits']),
    }),
  };
}

/** An entry's `redacted` list, kept only when it names something this version knows. */
function redactedIn(value: unknown): Pick<CommentRecord, 'redacted'> {
  if (!Array.isArray(value)) return {};
  const fields = REDACTED_FIELDS.filter((field) => value.includes(field));
  return fields.length === 0 ? {} : { redacted: fields };
}

/**
 * Record a comment: append it to its post's file and index it.
 *
 * The key is minted here unless the caller brought one, and it is random
 * rather than a counter so two comments written at once on two machines
 * holding the same content directory are never given the same name. Of two
 * calls that bring the same key, the first one's comment is kept.
 */
export async function addComment(
  records: CommentRecords,
  comment: NewComment,
): Promise<PostComment> {
  const stored: PostComment = { ...commentRecordOf(comment), permalink: comment.permalink };
  await appendComments(records, comment.permalink, [stored]);
  return stored;
}

/**
 * Record several comments on one post as {@link addComment} records one, in one
 * write. Of two with the same key, the first is recorded and returned.
 *
 * Given `posts`, it records nothing and returns `undefined` when the post was
 * deleted for good, as it can be while the comments are being decided. It asks
 * inside the lock that deleting them takes.
 */
export async function addComments(
  records: CommentRecords,
  permalink: string,
  comments: readonly Omit<NewComment, 'permalink'>[],
): Promise<PostComment[]>;
export async function addComments(
  records: CommentRecords,
  permalink: string,
  comments: readonly Omit<NewComment, 'permalink'>[],
  posts: DeletedPosts | undefined,
): Promise<PostComment[] | undefined>;
export async function addComments(
  records: CommentRecords,
  permalink: string,
  comments: readonly Omit<NewComment, 'permalink'>[],
  posts?: DeletedPosts,
): Promise<PostComment[] | undefined> {
  const byId = new Map<string, PostComment>();
  for (const comment of comments) {
    const one = { ...commentRecordOf({ ...comment, permalink }), permalink };
    if (!byId.has(one.id)) byId.set(one.id, one);
  }
  const stored = [...byId.values()];
  return (await appendComments(records, permalink, stored, posts)) ? stored : undefined;
}

export type DeletedPosts = Pick<DocumentLookup, 'isDeletedForGood'>;

async function appendComments(
  records: CommentRecords,
  permalink: string,
  comments: readonly PostComment[],
  posts?: DeletedPosts,
): Promise<boolean> {
  const file = commentsFile(records.contentDir, permalink);
  assertKeys(
    file,
    comments.map(({ id }) => id),
  );
  const elsewhere = idsByOtherPermalink(records, permalink, comments);

  const stored = await withCrossProcessLock(file, () => {
    if (posts?.isDeletedForGood(permalink) === true) return false;
    const held = readPost(records, permalink);
    const taken = new Set(held.comments.map(({ id }) => id));
    const added = comments.filter(({ id }) => !taken.has(id));
    if (added.length === 0) return true;
    writePost(records, permalink, [...held.comments, ...added], held.uninterpreted);
    for (const comment of added) records.admin.putComment(comment);
    return true;
  });
  if (stored) await takeOffOtherPosts(records, elsewhere);
  return stored;
}

export async function putComments(
  records: CommentRecords,
  permalink: string,
  given: readonly CommentRecord[],
): Promise<void> {
  if (given.length === 0) return;
  const comments = given.map((comment) => ({ ...comment, author: withWebLinks(comment.author) }));
  assertKeys(
    commentsFile(records.contentDir, permalink),
    comments.map((comment) => comment.id),
  );
  const elsewhere = idsByOtherPermalink(records, permalink, comments);

  await withCrossProcessLock(commentsFile(records.contentDir, permalink), () => {
    const held = readPost(records, permalink);
    const next = [...held.comments];
    for (const comment of comments) {
      const at = next.findIndex((entry) => entry.id === comment.id);
      if (at === -1) next.push(comment);
      else next[at] = comment;
    }
    writePost(records, permalink, next, held.uninterpreted);
    for (const comment of comments) records.admin.putComment({ ...comment, permalink });
  });
  await takeOffOtherPosts(records, elsewhere);
}

function idsByOtherPermalink(
  records: CommentRecords,
  permalink: string,
  comments: readonly CommentRecord[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const elsewhere = new Map<string, Set<string>>();
  for (const { id } of comments) {
    const from = records.admin.getComment(id)?.permalink;
    if (from === undefined || from === '' || from === permalink) continue;
    elsewhere.set(from, (elsewhere.get(from) ?? new Set()).add(id));
  }
  return elsewhere;
}

/** An id is on one post only. */
async function takeOffOtherPosts(
  records: CommentRecords,
  elsewhere: ReadonlyMap<string, ReadonlySet<string>>,
): Promise<void> {
  for (const [permalink, ids] of elsewhere) {
    await withCrossProcessLock(commentsFile(records.contentDir, permalink), () => {
      const held = readPost(records, permalink);
      const next = held.comments.filter((comment) => !ids.has(comment.id));
      if (next.length === held.comments.length) return;
      writePost(records, permalink, next, held.uninterpreted);
    });
  }
}

/**
 * Give comments on one post new ids: each one `renames` maps keeps its place
 * under its new id, what `data/` holds for it follows it, and every reply naming
 * its old id names the new one. Refuses a new id that is not a key or that the
 * post already holds. Stopped at any point and run again, it keeps every email and address hash.
 */
export async function renameComments(
  records: CommentRecords,
  permalink: string,
  renames: ReadonlyMap<string, string>,
): Promise<void> {
  const file = commentsFile(records.contentDir, permalink);

  await withCrossProcessLock(file, () => {
    const held = readPost(records, permalink);
    const ids = new Set(held.comments.map((comment) => comment.id));
    const moved = new Map([...renames].filter(([from, to]) => from !== to && ids.has(from)));
    if (moved.size === 0) return;
    assertKeys(file, moved.values());
    const taken = new Set([
      ...ids,
      ...held.uninterpreted.entries.flatMap(({ entry }) => idOf(entry)),
    ]);
    for (const [from, to] of moved) {
      if (taken.has(to)) {
        throw new Error(`${file}: comment "${from}" cannot take id "${to}", which another has.`);
      }
    }

    const changed: CommentRecord[] = [];
    const next = held.comments.map((entry) => {
      const id = moved.get(entry.id) ?? entry.id;
      const inReplyTo =
        entry.inReplyTo === null ? null : (moved.get(entry.inReplyTo) ?? entry.inReplyTo);
      if (id === entry.id && inReplyTo === entry.inReplyTo) return entry;
      const renamed = { ...entry, id, inReplyTo };
      changed.push(renamed);
      return renamed;
    });
    const kept = held.uninterpreted.entries.map(({ entry, after }) => ({
      entry: withInReplyToRenamed(entry, moved),
      after: after.map((id) => moved.get(id) ?? id),
    }));
    writePost(
      records,
      permalink,
      next,
      { ...held.uninterpreted, entries: kept },
      contactsOf(held.comments.filter((comment) => moved.has(comment.id))),
    );
    for (const from of moved.keys()) records.admin.deleteComment(from);
    for (const comment of changed) records.admin.putComment({ ...comment, permalink });
  });
}

/** A kept entry naming a renamed comment as what it answers, naming the new id. */
function withInReplyToRenamed(entry: unknown, moved: ReadonlyMap<string, string>): unknown {
  if (!isRecord(entry) || typeof entry['inReplyTo'] !== 'string') return entry;
  const to = moved.get(entry['inReplyTo']);
  return to === undefined ? entry : { ...entry, inReplyTo: to };
}

/**
 * Move a stored comment: approve it, mark it spam, put it back, or rewrite
 * what it says.
 *
 * The rewrite is what a webmention needs: a page that links here and
 * is then edited sends its webmention again, and what this site shows should
 * be what that page says now rather than what it said last month. Its id, the
 * post it is on and the source it came from never move, which is what makes it
 * the same comment.
 *
 * Returns the comment as it now stands, or `undefined` when the index has no
 * such comment. The index is what says which post's file to open, which is the
 * one thing an id alone does not carry.
 */
export async function updateComment(
  records: CommentRecords,
  id: string,
  change: Partial<Pick<CommentRecord, 'author' | 'kind' | 'submitted' | 'inReplyTo'>> & {
    /** What it says now, or how to decide that from the entry as the file holds it. */
    readonly content?: CommentContent | ((current: CommentRecord) => CommentContent);
    /**
     * Where it stands now, or how to decide that from the entry as the file
     * holds it, read inside the lock so a moderator's move is never written over.
     */
    readonly status?: CommentStatus | ((current: CommentRecord) => CommentStatus);
    /** What the comment now says it is going to, or `null` when it no longer says. */
    readonly rsvp?: RsvpValue | null;
    /** The page now carrying it, or `null` once it is sent on its own. */
    readonly via?: string | null;
    /** Every page carrying it now, `via` among them. */
    readonly carriers?: readonly string[] | null;
  },
): Promise<PostComment | undefined> {
  const known = records.admin.getComment(id);
  if (known === undefined) return undefined;

  const file = commentsFile(records.contentDir, known.permalink);

  return await withCrossProcessLock(file, () => {
    const { comments: held, uninterpreted } = readPost(records, known.permalink);
    const at = held.findIndex((entry) => entry.id === id);
    if (at === -1) {
      assertNotInMisnamedFile(records.contentDir, id);
      return undefined;
    }

    const current = held[at] as CommentRecord;
    const { rsvp, via, carriers, status, content, ...fields } = change;
    const {
      rsvp: was,
      via: carried,
      carriers: carrying,
      ...merged
    }: PostComment = {
      ...known,
      ...current,
      ...fields,
      ...(content === undefined
        ? {}
        : { content: typeof content === 'function' ? content(current) : content }),
      ...(status === undefined
        ? {}
        : { status: typeof status === 'function' ? status(current) : status }),
      ...(fields.author === undefined ? {} : { author: withWebLinks(fields.author) }),
    };
    const moved: PostComment = {
      ...merged,
      ...rsvpField(rsvp === undefined ? was : (rsvp ?? undefined)),
      ...viaField(via === undefined ? carried : via),
      ...carriersField(
        via === undefined ? carried : via,
        carriers === undefined ? carrying : carriers,
      ),
    };
    writePost(records, known.permalink, held.with(at, moved), uninterpreted);
    records.admin.putComment(moved);
    return moved;
  });
}

/**
 * Forget a comment altogether.
 *
 * Returns whether there was anything to forget. The index is emptied of the id
 * whether or not the file held it, so a row left over from a file somebody
 * edited by hand cannot go on being shown.
 */
export async function deleteComment(records: CommentRecords, id: string): Promise<boolean> {
  const known = records.admin.getComment(id);
  if (known === undefined) return false;

  const file = commentsFile(records.contentDir, known.permalink);

  return await withCrossProcessLock(file, () => {
    const { comments: held, uninterpreted } = readPost(records, known.permalink);
    const next = held.filter((entry) => entry.id !== id);
    if (next.length !== held.length) {
      writePost(records, known.permalink, next, uninterpreted);
    } else {
      assertNotInMisnamedFile(records.contentDir, id);
    }

    const indexed = records.admin.deleteComment(id);
    return next.length !== held.length || indexed;
  });
}

/** Delete one post's comments. A comment file that cannot be read throws and is left alone. */
export async function deletePostComments(
  records: CommentRecords,
  permalink: string,
): Promise<void> {
  const file = commentsFile(records.contentDir, permalink);

  await withCrossProcessLock(file, () => {
    readPost(records, permalink);
    rmSync(commentEmailsFile(records.dataDir, permalink), { force: true });
    rmSync(file, { force: true });
    for (const { id } of records.admin.listCommentsFor(permalink)) records.admin.deleteComment(id);
  });
}

/**
 * A file boot could not name for its post is still indexed, so its comments
 * can be asked for here. Passing over one would report a change that the next
 * boot undoes.
 */
function assertNotInMisnamedFile(contentDir: string, id: string): void {
  for (const { name } of commentedPosts(contentDir).skipped) {
    const file = path.join(commentsDirectory(contentDir), name);
    let held;
    try {
      held = fileContents(file);
    } catch {
      continue;
    }
    if (held.comments.some((comment) => comment.id === id)) {
      throw new Error(
        `${file} holds comment "${id}" and is not named for its post, ` +
          'so the comment cannot be changed until a boot renames the file.',
      );
    }
  }
}

/**
 * Rewrite one post's comments in place: `change` is shown each entry as the
 * file holds it and answers with the entry it should become, or `undefined`
 * to leave it alone.
 *
 * What the retention sweep and an erasure on request are built on.
 * The read, the change and the write happen inside the file's lock, so a
 * comment arriving or a moderator approving one in the same moment is never
 * written over, and the file is only written when something changed, so a
 * sweep that has nothing to do leaves it untouched. The ids of the entries
 * that changed come back, each already put into the index.
 */
export async function rewriteComments(
  records: CommentRecords,
  permalink: string,
  change: (comment: CommentRecord) => CommentRecord | undefined,
): Promise<string[]> {
  const file = commentsFile(records.contentDir, permalink);

  return await withCrossProcessLock(file, () => {
    const held = readPost(records, permalink);
    const changed: PostComment[] = [];
    const next = held.comments.map((entry) => {
      const moved = change(entry);
      if (moved === undefined) return entry;
      changed.push({ ...moved, permalink });
      return moved;
    });
    if (changed.length === 0) return [];

    writePost(records, permalink, next, held.uninterpreted);
    for (const comment of changed) records.admin.putComment(comment);
    return changed.map((comment) => comment.id);
  });
}

/**
 * Bring a moved post's comments to its address: the ones at each address its
 * `redirect_from` names, and the ones at `previous`, the address it has just
 * left. Comments at an address another document has now, outside the trash, are
 * that document's, and stay. `previous` goes first, because the document that
 * was there last has a better claim to it than one whose `redirect_from` names it.
 */
export async function followMovedComments(
  records: CommentRecords,
  store: DocumentLookup,
  document: Document,
  previous?: string,
): Promise<void> {
  if (previous !== undefined) await follow(records, store, previous, document.path);
  for (const from of document.redirectFrom ?? []) await follow(records, store, from);
}

/**
 * {@link followMovedComments} for every post with comments. `moved` is the
 * content path of the document that left each address since this last ran.
 */
export async function followAllMovedComments(
  records: CommentRecords,
  store: DocumentLookup,
  moved: ReadonlyMap<string, string> = new Map(),
): Promise<void> {
  for (const permalink of commentedPosts(records.contentDir).permalinks) {
    try {
      await follow(records, store, permalink, moved.get(permalink));
    } catch (error) {
      console.warn(`Comments not moved with their post: ${messageOf(error)}`);
    }
  }
}

async function follow(
  records: CommentRecords,
  store: DocumentLookup,
  from: string,
  path?: string,
): Promise<void> {
  const at = store.getByPermalink(from);
  const mover = path === undefined ? undefined : store.getByPath(path);
  const live = at !== undefined && !isTrashedPath(at.path);
  const owner = live ? at : (mover ?? permalinkOwner(store, from));
  const to = owner?.permalink;
  if (to === undefined || to === from) return;

  const [first = '', second = ''] = [
    commentsFile(records.contentDir, from),
    commentsFile(records.contentDir, to),
  ].sort();
  await withCrossProcessLock(first, () =>
    withCrossProcessLock(second, () => {
      moveComments(records, from, to);
    }),
  );
}

function moveComments(records: CommentRecords, from: string, to: string): void {
  const left = readPost(records, from);
  if (left.post === '') return;

  const held = readPost(records, to);
  const known = new Set(held.comments.map((comment) => comment.id));
  const merged = [...held.comments, ...left.comments.filter((comment) => !known.has(comment.id))];
  const heldIds = held.comments.map((comment) => comment.id).reverse();
  writePost(records, to, merged, {
    entries: [
      ...held.uninterpreted.entries,
      ...left.uninterpreted.entries.map((kept) => ({
        ...kept,
        after: [...kept.after, ...heldIds],
      })),
    ],
    contacts: new Map([...held.uninterpreted.contacts, ...left.uninterpreted.contacts]),
  });
  rmSync(commentEmailsFile(records.dataDir, from), { force: true });
  rmSync(commentsFile(records.contentDir, from), { force: true });

  const moved = new Set(left.comments.map((comment) => comment.id));
  for (const comment of merged) {
    if (moved.has(comment.id)) records.admin.putComment({ ...comment, permalink: to });
  }
}

/**
 * The document a URL of this site belongs to: the one at it, else the one
 * whose `redirect_from` names it.
 */
export function permalinkOwner(store: DocumentLookup, permalink: string): Document | undefined {
  if (permalink === '') return undefined;
  return store.getByPermalink(permalink) ?? store.getByFormerPermalink(permalink);
}

export interface CommentedPosts {
  readonly permalinks: readonly string[];
  readonly skipped: readonly { readonly name: string; readonly why: string }[];
}

export function commentedPosts(contentDir: string): CommentedPosts {
  const permalinks: string[] = [];
  const skipped: { name: string; why: string }[] = [];
  for (const name of commentFileNames(contentDir)) {
    const file = path.join(commentsDirectory(contentDir), name);
    try {
      const { post } = fileContents(file);
      if (post !== '' && commentFileName(post) === name) permalinks.push(post);
      else skipped.push({ name, why: `${file} is not named for the post it says it is on.` });
    } catch (error) {
      skipped.push({ name, why: messageOf(error) });
    }
  }
  return { permalinks, skipped };
}

/** What a rebuild put in the index. */
export interface CommentIndexReport {
  /** How many comments the files held. */
  comments: number;
}

/**
 * Rebuild the comment index from the files.
 *
 * This is what makes `data/geekity.db` disposable for comments:
 * the table holds nothing but what these files say, so every boot throws away
 * what it holds and reads them again. Editing a comment file by hand and
 * restarting is therefore a supported thing to do, and a database deleted at
 * rest costs a site nothing.
 *
 * Exported so `geekity rebuild` can call the very function boot calls.
 * Synchronous because boot is. The files are read inside the transaction that
 * replaces the rows. A writer changes its file before its row, so another
 * process either has its file read here or waits to write its row until this is
 * done, and no comment is left out.
 */
export function rebuildCommentIndexes(records: CommentRecords): CommentIndexReport {
  const comments: PostComment[] = [];
  records.admin.replaceComments(() => {
    for (const name of commentFileNames(records.contentDir)) {
      try {
        const held = readNamed(records, name);
        for (const entry of held.comments) comments.push({ ...entry, permalink: held.post });
      } catch (error) {
        console.warn(`Comments left out of the index: ${messageOf(error)}`);
      }
    }
    return comments;
  });
  return { comments: comments.length };
}

export function commentFileNames(contentDir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(commentsDirectory(contentDir));
  } catch {
    // No directory is no comments, which is what a site nobody has answered
    // has. Every other way this can fail fails again on the next boot.
    return [];
  }
  return entries.filter((name) => FILE_NAME.test(name)).sort();
}

const FILE_NAME = /^[A-Za-z0-9%][A-Za-z0-9._%-]*\.json$/;

/**
 * An author's link or picture, kept only when it is an http or https address:
 * both are printed as links, and the page they are on is the admin's origin.
 */
function webLink(value: unknown): string | null {
  const text = nonEmptyStringOrNull(value);
  return text !== null && isWebUrl(text) ? text : null;
}

export function withWebLinks<Author extends CommentRecord['author']>(author: Author): Author {
  return { ...author, url: webLink(author.url), avatar: webLink(author.avatar) };
}

/** A new comment as the record it becomes, id and all. */
function commentRecordOf(comment: NewComment): CommentRecord {
  return {
    id: comment.id ?? randomBytes(8).toString('hex'),
    source: comment.source,
    kind: comment.kind,
    status: comment.status,
    author: withWebLinks(comment.author),
    content: { ...comment.content },
    submitted: comment.submitted,
    addressHash: comment.addressHash,
    inReplyTo: comment.inReplyTo,
    url: comment.url,
    notify: comment.notify,
    ...(comment.redacted === undefined ? {} : { redacted: [...comment.redacted] }),
    ...rsvpField(comment.rsvp),
    ...viaField(comment.via),
    ...carriersField(comment.via, comment.carriers),
    ...importedFields(comment),
  };
}

/**
 * A row as `content/` spells it: the post it is on is the file's, not the
 * entry's, and the email, `notify` and the address hash are `data/`'s.
 */
function publishedEntryOf(comment: CommentRecord): PublishedComment {
  return {
    id: comment.id,
    source: comment.source,
    kind: comment.kind,
    status: comment.status,
    author: { name: comment.author.name, url: comment.author.url, avatar: comment.author.avatar },
    content: { ...comment.content },
    submitted: comment.submitted,
    inReplyTo: comment.inReplyTo,
    url: comment.url,
    ...(comment.redacted === undefined ? {} : { redacted: [...comment.redacted] }),
    ...rsvpField(comment.rsvp),
    ...viaField(comment.via),
    ...carriersField(comment.via, comment.carriers),
    ...importedFields(comment),
  };
}

/** One post's comments as the file spells them: indented, newline ended. */
function commentsJson(permalink: string, comments: readonly unknown[]): string {
  return `${JSON.stringify({ post: permalink, comments }, null, 2)}\n`;
}

/** A stored enumeration value, or the fallback for one this version does not know. */
function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}
