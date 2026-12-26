import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { isKey, isRecord, repliesKey, writeFileAtomically } from '@geekity/cms/plugin';
import type {
  PluginCommandContext,
  PluginComment,
  PluginDataFolder,
  PluginSite,
} from '@geekity/cms/plugin';

import type { WordPressExport, WordPressItem } from './wxr.ts';

export interface ImportedFile {
  readonly item: WordPressItem;
  readonly path: string;
  readonly contents: string | Uint8Array;
}

export interface ItemNote {
  readonly item: WordPressItem;
  readonly outcome: 'skipped' | 'warned';
  readonly why: string;
}

export interface DataEntry {
  readonly item: WordPressItem;
  readonly file: string;
  readonly key: string;
  readonly value: unknown;
}

export interface ImportedComment {
  readonly item: WordPressItem;
  readonly permalink: string;
  readonly comment: PluginComment;
  /** Its id as plugin-wordpress 0.2.0 wrote it: its WordPress URL, `{guid}#comment-N`. */
  readonly formerId: string;
  readonly wordPressId: number;
  readonly label: string;
}

export interface ImportedPost {
  readonly item: WordPressItem;
  readonly permalink: string;
}

export interface ImporterOutput {
  readonly files: readonly ImportedFile[];
  readonly notes: readonly ItemNote[];
  readonly entries?: readonly DataEntry[] | undefined;
  readonly comments?: readonly ImportedComment[] | undefined;
  readonly posts?: readonly ImportedPost[] | undefined;
}

export interface WordPressImporter {
  readonly postTypes: readonly string[];
  import(
    exported: WordPressExport,
    context: PluginCommandContext,
  ): ImporterOutput | Promise<ImporterOutput>;
}

const SKIPPED_POST_TYPES: Readonly<Record<string, string>> = {
  revision: 'an earlier version of a post; the import takes the current one',
  oembed_cache: "WordPress's cache of embed answers; Geekity CMS fetches its own",
  nav_menu_item: 'a navigation menu entry; a Geekity CMS theme draws its own menu',
  wp_navigation: 'a block navigation menu; a Geekity CMS theme draws its own menu',
  wp_global_styles: "the block theme's styles; a Geekity CMS theme carries its own",
  wp_template: 'a block theme template; a Geekity CMS theme carries its own',
  wp_template_part: 'a block theme template part; a Geekity CMS theme carries its own',
  wp_font_family: 'a font installed into the block theme',
  wp_font_face: 'a font installed into the block theme',
  custom_css: "the Customizer's extra CSS; put it in a Geekity theme",
  customize_changeset: 'an unsaved Customizer session',
  user_request: 'a personal data export or erasure request',
  wp_block: 'a reusable block; its content is already in each post that used it',
  ap_actor:
    "the ActivityPub plugin's cache of a remote actor; its avatar goes to the comments it wrote",
  ap_inbox: "the ActivityPub plugin's record of an incoming activity",
  ap_outbox: "the ActivityPub plugin's record of an outgoing activity",
  ap_extrafield: "an ActivityPub plugin profile field; carry it to the user's profile by hand",
  ap_extrafield_blog:
    "an ActivityPub plugin blog profile field; carry it to the site's profile by hand",
  ap_post: "the ActivityPub plugin's copy of a remote post",
  feedback: 'a contact form submission; Geekity keeps its own',
};

export type Outcome =
  'written' | 'unchanged' | 'removed' | 'kept' | 'conflict' | 'clash' | 'skipped' | 'warned';

export interface ReportRow {
  readonly outcome: Outcome;
  readonly item?: WordPressItem | undefined;
  readonly path?: string | undefined;
  readonly why: string;
}

export interface ImportReport {
  readonly rows: readonly ReportRow[];
}

export const IMPORT_RECORD_FILE = 'import.json';

export const IMPORT_REDIRECTS_FILE = '_data/redirects/wordpress.json';

export async function importWordPressContent(options: {
  exported: WordPressExport;
  context: PluginCommandContext;
  data: PluginDataFolder;
  importers: readonly WordPressImporter[];
}): Promise<ImportReport> {
  const { exported, context, data, importers } = options;
  const contentDir = context.site.contentDir;

  const claimed = new Set(importers.flatMap((importer) => importer.postTypes));
  const rows: ReportRow[] = exported.items
    .filter((item) => !claimed.has(item.type))
    .map((item) => ({
      outcome: 'skipped',
      item,
      why: SKIPPED_POST_TYPES[item.type] ?? `there is no importer for ${item.type} items`,
    }));

  const files: ImportedFile[] = [];
  const entries: DataEntry[] = [];
  const comments: ImportedComment[] = [];
  const posts: ImportedPost[] = [];
  for (const importer of importers) {
    const output = await importer.import(exported, context);
    files.push(...output.files);
    rows.push(...output.notes);
    entries.push(...(output.entries ?? []));
    comments.push(...(output.comments ?? []));
    posts.push(...(output.posts ?? []));
  }

  const record = readRecord(data);
  const seen = new Set<string>();
  for (const file of files) {
    const relative = contentPath(file.path);
    if (seen.has(relative)) {
      throw new Error(`Two importers both write ${relative}; each path has one owner.`);
    }
    seen.add(relative);
    rows.push(await writeOne(contentDir, relative, file, record, data));
  }
  const byFile = new Map<ContentPath, DataEntry[]>();
  for (const entry of entries) {
    const file = contentPath(entry.file);
    byFile.set(file, [...(byFile.get(file) ?? []), entry]);
  }
  for (const [file, inFile] of byFile) {
    rows.push(...(await writeEntries(contentDir, file, inFile, record, data)));
  }
  const byPost = new Map<string, ImportedComment[]>();
  for (const comment of comments) {
    byPost.set(comment.permalink, [...(byPost.get(comment.permalink) ?? []), comment]);
  }
  await followCommentFileNames(context.site, byPost, posts, record, data);
  for (const [permalink, onPost] of byPost) {
    rows.push(...(await writeComments(context.site, permalink, onPost, record, data)));
  }
  rows.push(...(await pruneComments(context.site, byPost, posts, record, data)));

  const order = new Map(exported.items.map((item, index) => [item, index]));
  const at = (row: ReportRow) =>
    row.item === undefined ? exported.items.length : (order.get(row.item) ?? 0);
  rows.sort((a, b) => at(a) - at(b));
  return { rows };
}

type ContentPath = string;
type Sha256 = string;
type EntryKey = string;
type JsonText = string;
type CommentId = string;
type Permalink = string;

interface ImportRecord {
  readonly files: Map<ContentPath, Sha256>;
  readonly entries: Map<ContentPath, Map<EntryKey, JsonText>>;
  readonly comments: Map<ContentPath, Map<CommentId, Sha256>>;
  readonly commentPosts: Map<ContentPath, Permalink>;
  readonly commentWordPressIds: Map<ContentPath, Map<CommentId, number>>;
}

interface SavedRecord {
  files?: Record<ContentPath, Sha256>;
  entries?: Record<ContentPath, Record<EntryKey, JsonText>>;
  comments?: Record<ContentPath, Record<CommentId, Sha256>>;
  commentPosts?: Record<ContentPath, Permalink>;
  commentWordPressIds?: Record<ContentPath, Record<CommentId, number>>;
}

function readRecord(data: PluginDataFolder): ImportRecord {
  const text = data.read(IMPORT_RECORD_FILE);
  const parsed = text === undefined ? {} : (JSON.parse(text) as SavedRecord);
  const nested = <Value>(saved: Record<string, Record<string, Value>> | undefined) =>
    new Map(
      Object.entries(saved ?? {}).map(([file, keys]) => [file, new Map(Object.entries(keys))]),
    );
  return {
    files: new Map(Object.entries(parsed.files ?? {})),
    entries: nested(parsed.entries),
    comments: nested(parsed.comments),
    commentPosts: new Map(Object.entries(parsed.commentPosts ?? {})),
    commentWordPressIds: nested(parsed.commentWordPressIds),
  };
}

async function saveRecord(data: PluginDataFolder, record: ImportRecord): Promise<void> {
  const sorted = <Value>(map: ReadonlyMap<string, Value>) =>
    Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : 1)));
  const nested = <Value>(map: ReadonlyMap<string, ReadonlyMap<string, Value>>) =>
    Object.fromEntries(
      [...map].sort(([a], [b]) => (a < b ? -1 : 1)).map(([file, keys]) => [file, sorted(keys)]),
    );
  const saved: SavedRecord = { files: sorted(record.files) };
  if (record.entries.size > 0) saved.entries = nested(record.entries);
  if (record.comments.size > 0) saved.comments = nested(record.comments);
  if (record.commentPosts.size > 0) saved.commentPosts = sorted(record.commentPosts);
  if (record.commentWordPressIds.size > 0) {
    saved.commentWordPressIds = nested(record.commentWordPressIds);
  }
  await data.update(IMPORT_RECORD_FILE, () => `${JSON.stringify(saved, null, 2)}\n`);
}

interface Decision {
  readonly action: 'write' | 'adopt' | 'leave';
  readonly outcome: Outcome;
  readonly why: string;
}

function decide(current: Sha256 | undefined, recorded: Sha256 | undefined, next: Sha256): Decision {
  if (current === undefined) {
    return {
      action: 'write',
      outcome: 'written',
      why: recorded === undefined ? 'new' : 'removed on this site, written again',
    };
  }
  if (current === next) {
    return { action: 'adopt', outcome: 'unchanged', why: 'already as WordPress has it' };
  }
  if (recorded === undefined) {
    return {
      action: 'leave',
      outcome: 'clash',
      why: 'a file not written by the import is already there; it was left alone',
    };
  }
  if (current === recorded) {
    return {
      action: 'write',
      outcome: 'written',
      why: 'changed on WordPress since the last import',
    };
  }
  return next === recorded
    ? {
        action: 'leave',
        outcome: 'kept',
        why: 'WordPress has not changed it since the last import',
      }
    : { action: 'leave', outcome: 'conflict', why: "this site's version was kept" };
}

async function writeOne(
  contentDir: string,
  relative: ContentPath,
  file: ImportedFile,
  record: ImportRecord,
  data: PluginDataFolder,
): Promise<ReportRow> {
  const absolute = path.join(contentDir, relative);
  const current = await readIfPresent(absolute);
  const recorded = record.files.get(relative);
  const next = sha256(file.contents);
  const decision = decide(current === undefined ? undefined : sha256(current), recorded, next);

  if (decision.action === 'write') await writeFileAtomically(absolute, file.contents);
  if (decision.action !== 'leave' && recorded !== next) {
    record.files.set(relative, next);
    await saveRecord(data, record);
  }

  let why = decision.why;
  if (decision.outcome === 'kept' || decision.outcome === 'conflict') {
    const editedAt = (await stat(absolute)).mtime.toISOString();
    const changedAt = file.item.modifiedGmt ?? file.item.dateGmt ?? 'an unknown time';
    why =
      decision.outcome === 'kept'
        ? `edited on this site at ${editedAt}; ${why}`
        : `edited on this site at ${editedAt}, and changed on WordPress at ${changedAt}; ${why}`;
  }
  return { outcome: decision.outcome, item: file.item, path: relative, why };
}

async function writeEntries(
  contentDir: string,
  file: ContentPath,
  entries: readonly DataEntry[],
  record: ImportRecord,
  data: PluginDataFolder,
): Promise<ReportRow[]> {
  const absolute = path.join(contentDir, file);
  const text = await readIfPresent(absolute);
  const held =
    text === undefined ? {} : (JSON.parse(text.toString('utf8')) as Record<string, unknown>);
  const recordedKeys = record.entries.get(file) ?? new Map<EntryKey, JsonText>();
  const name = path.posix.basename(file);

  const rows: ReportRow[] = [];
  let changed = false;
  for (const { item, key, value } of entries) {
    const next = JSON.stringify(value);
    const current = held[key] === undefined ? undefined : JSON.stringify(held[key]);
    const recorded = recordedKeys.get(key);
    const decision = decide(current, recorded, next);
    if (decision.action === 'write') {
      held[key] = value;
      changed = true;
    }
    if (decision.action !== 'leave' && recorded !== next) {
      recordedKeys.set(key, next);
      record.entries.set(file, recordedKeys);
      await saveRecord(data, record);
    }
    let why = `${key} is ${next}`;
    if (decision.outcome === 'clash') {
      why = `${name} already sets ${key} to ${current ?? ''}; it was left alone`;
    } else if (decision.action === 'leave') {
      why = `${key} was changed on this site to ${current ?? ''}; it was left alone`;
    }
    rows.push({ outcome: decision.outcome, item, path: file, why });
  }
  if (changed) await writeFileAtomically(absolute, `${JSON.stringify(held, null, 2)}\n`);
  return rows;
}

/**
 * Move a record kept under slug-named comment files to the names they have
 * now. Two posts with one slug shared a file, so each comment goes back to the
 * post the export has it on, on the site and in the record.
 */
async function followCommentFileNames(
  site: PluginSite,
  imported: ReadonlyMap<Permalink, readonly ImportedComment[]>,
  posts: readonly ImportedPost[],
  record: ImportRecord,
  data: PluginDataFolder,
): Promise<void> {
  const permalinks = new Set([
    ...posts.map((post) => post.permalink),
    ...imported.keys(),
    ...record.commentPosts.values(),
  ]);
  const held = new Map([...permalinks].map((permalink) => [permalink, site.comments(permalink)]));
  const byFile = new Map([...held].map(([permalink, { file }]) => [file, permalink]));
  const bySlugFile = new Map(
    posts.map(({ permalink }) => [formerCommentFileOf(permalink), permalink]),
  );

  const outdated: ContentPath[] = [];
  for (const file of record.comments.keys()) {
    const permalink = byFile.get(file);
    if (permalink === undefined) outdated.push(file);
    else if (!record.commentPosts.has(file)) record.commentPosts.set(file, permalink);
  }
  if (outdated.length === 0) return;

  // A shared file may have gone to a post that is not in the export.
  for (const permalink of await commentedPermalinks(site.contentDir)) {
    if (held.has(permalink)) continue;
    try {
      held.set(permalink, site.comments(permalink));
    } catch (error) {
      console.warn(
        `Not searched for imported comments: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  const postOf = new Map<CommentId, Permalink>();
  for (const [permalink, comments] of imported) {
    for (const { comment, formerId } of comments) {
      for (const id of [comment.id, formerId, repliesKey(formerId)]) postOf.set(id, permalink);
    }
  }

  const recordedIds = new Set(
    outdated.flatMap((file) => [...(record.comments.get(file)?.keys() ?? [])]).map(keyOfRecorded),
  );
  const misplaced = new Map<Permalink, PluginComment[]>();
  for (const [permalink, { comments }] of held) {
    for (const comment of comments) {
      const home = postOf.get(comment.id);
      if (home === undefined || home === permalink || !recordedIds.has(comment.id)) continue;
      misplaced.set(home, [...(misplaced.get(home) ?? []), comment]);
    }
  }
  for (const [permalink, comments] of misplaced) await site.putComments(permalink, comments);

  for (const file of outdated) {
    const fallback = record.commentPosts.get(file) ?? bySlugFile.get(file);
    const hashes = record.comments.get(file) ?? new Map<CommentId, Sha256>();
    const wordPressIds = record.commentWordPressIds.get(file);
    for (const [id, hash] of [...hashes]) {
      const permalink = postOf.get(id) ?? fallback;
      const now = permalink === undefined ? undefined : held.get(permalink)?.file;
      if (permalink === undefined || now === undefined) continue;
      record.comments.set(
        now,
        (record.comments.get(now) ?? new Map<CommentId, Sha256>()).set(id, hash),
      );
      record.commentPosts.set(now, permalink);
      const wordPressId = wordPressIds?.get(id);
      if (wordPressId !== undefined) {
        record.commentWordPressIds.set(
          now,
          (record.commentWordPressIds.get(now) ?? new Map<CommentId, number>()).set(
            id,
            wordPressId,
          ),
        );
      }
      hashes.delete(id);
      wordPressIds?.delete(id);
    }
    if (hashes.size > 0) continue;
    record.comments.delete(file);
    record.commentPosts.delete(file);
    record.commentWordPressIds.delete(file);
  }
  await saveRecord(data, record);
}

async function commentedPermalinks(contentDir: string): Promise<Permalink[]> {
  const directory = path.join(contentDir, '_data', 'comments');
  const names = (await readdir(directory).catch(() => [])).filter((name) => name.endsWith('.json'));
  const posts = await Promise.all(
    names.sort().map(async (name) => {
      try {
        const parsed: unknown = JSON.parse(await readFile(path.join(directory, name), 'utf8'));
        return isRecord(parsed) ? parsed['post'] : undefined;
      } catch {
        return undefined;
      }
    }),
  );
  return posts.filter((post): post is Permalink => typeof post === 'string' && post !== '');
}

function formerCommentFileOf(permalink: Permalink): ContentPath {
  const slug = permalink.split('/').findLast((segment) => segment !== '') ?? '';
  return `_data/comments/${encodeURIComponent(slug)}.json`;
}

async function writeComments(
  site: PluginSite,
  permalink: string,
  comments: readonly ImportedComment[],
  record: ImportRecord,
  data: PluginDataFolder,
): Promise<ReportRow[]> {
  // A boot gave each id 0.2.0 wrote the key of that WordPress URL. A comment
  // now keyed by its origin moves from that key to its own.
  await site.renameComments(
    permalink,
    new Map(comments.map(({ comment, formerId }) => [repliesKey(formerId), comment.id])),
  );
  const held = site.comments(permalink);
  const byId = new Map(held.comments.map((comment) => [comment.id, comment]));
  const { recorded, carried } = carryOver(record.comments.get(held.file), comments, byId);

  const rows: ReportRow[] = [];
  const writes: PluginComment[] = [];
  const wordPressIds = record.commentWordPressIds.get(held.file) ?? new Map<CommentId, number>();
  for (const { item, comment, wordPressId, label } of comments) {
    const here = byId.get(comment.id);
    const now = here === undefined ? undefined : sha256(canonical(here));
    const before = recorded.get(comment.id);
    const next = sha256(canonical(comment));
    const deletedHere = now === undefined && before !== undefined;
    const decision: Decision = deletedHere
      ? { action: 'leave', outcome: 'kept', why: 'deleted on this site; left out' }
      : decide(now, before, next);
    let why = decision.why;
    if (decision.action === 'write') {
      writes.push(comment);
      if (carried.has(comment.id)) why = 'written again with its key, migrated and its origin';
    } else if (
      here !== undefined &&
      before !== undefined &&
      (here.migrated !== true ||
        here.origin !== comment.origin ||
        (comment.user !== undefined && here.user !== comment.user) ||
        (comment.actor !== undefined && here.actor !== comment.actor))
    ) {
      // The import owns what a comment is and who wrote it, though this site
      // owns what it says.
      writes.push({
        ...here,
        migrated: true,
        ...(comment.origin === undefined ? {} : { origin: comment.origin }),
        ...(comment.user === undefined ? {} : { user: comment.user }),
        ...(comment.actor === undefined ? {} : { actor: comment.actor }),
      });
      why = `${why}; marked migrated, with its origin${comment.user === undefined ? '' : ' and its user'}${comment.actor === undefined ? '' : ' and its actor'}`;
    }
    if (decision.action !== 'leave') recorded.set(comment.id, next);
    if (recorded.has(comment.id)) wordPressIds.set(comment.id, wordPressId);
    rows.push({ outcome: decision.outcome, item, path: held.file, why: `${label}: ${why}` });
  }

  await site.putComments(permalink, writes);
  if (recorded.size > 0) {
    record.comments.set(held.file, recorded);
    record.commentPosts.set(held.file, permalink);
    record.commentWordPressIds.set(held.file, wordPressIds);
  }
  await saveRecord(data, record);
  return rows;
}

async function pruneComments(
  site: PluginSite,
  imported: ReadonlyMap<Permalink, readonly ImportedComment[]>,
  posts: readonly ImportedPost[],
  record: ImportRecord,
  data: PluginDataFolder,
): Promise<ReportRow[]> {
  const items = new Map(posts.map(({ item, permalink }) => [permalink, item]));
  const formerIds = new Map(
    [...imported.values()].flat().map(({ comment, formerId }) => [comment.id, formerId]),
  );

  const rows: ReportRow[] = [];
  let changed = false;
  for (const [file, recorded] of [...record.comments]) {
    const permalink = record.commentPosts.get(file);
    if (permalink === undefined) continue;
    const item = items.get(permalink);
    const kept = new Set((imported.get(permalink) ?? []).map(({ comment }) => comment.id));
    const held = new Map(site.comments(permalink).comments.map((comment) => [comment.id, comment]));
    const wordPressIds = record.commentWordPressIds.get(file);
    const former = new Map(
      [...recorded.keys()]
        .filter((entry) => !isKey(entry))
        .map((entry) => [repliesKey(entry), entry]),
    );

    for (const [entry, before] of [...recorded]) {
      const id = keyOfRecorded(entry);
      if (kept.has(id)) continue;
      const forget = () => {
        recorded.delete(entry);
        wordPressIds?.delete(entry);
        changed = true;
      };
      const here = held.get(id);
      if (here === undefined) {
        forget();
        continue;
      }
      const asWritten = isKey(entry)
        ? here
        : {
            ...here,
            id: entry,
            inReplyTo:
              here.inReplyTo === null
                ? null
                : (former.get(here.inReplyTo) ?? formerIds.get(here.inReplyTo) ?? here.inReplyTo),
          };
      const wordPressId = wordPressIds?.get(entry) ?? /#comment-(\d+)$/.exec(entry)?.[1];
      const label = `${wordPressId === undefined ? `comment with key ${id}` : `comment ${String(wordPressId)}`}, a ${here.kind} by ${here.author.name}`;
      const where =
        item === undefined ? `on ${permalink}, which this export no longer imports; ` : '';
      const gone = 'no longer on WordPress, or spam or trash there';
      if (sha256(canonical(asWritten)) === before) {
        await site.removeComment(id);
        forget();
        rows.push({
          outcome: 'removed',
          item,
          path: file,
          why: `${label}: ${where}${gone}; removed`,
        });
      } else {
        rows.push({
          outcome: 'kept',
          item,
          path: file,
          why: `${label}: ${where}${gone}, but edited on this site; left alone`,
        });
      }
    }
    if (recorded.size === 0) {
      record.comments.delete(file);
      record.commentPosts.delete(file);
      record.commentWordPressIds.delete(file);
    }
  }
  if (changed) await saveRecord(data, record);
  return rows;
}

/**
 * The record of what the import last wrote on a post, each entry under the
 * comment's key. 0.2.0 recorded each one under its former id; its entry moves
 * to the key, and keeps saying the import wrote what is there only while the
 * comment still is what 0.2.0 wrote.
 */
function carryOver(
  saved: ReadonlyMap<CommentId, Sha256> | undefined,
  comments: readonly ImportedComment[],
  held: ReadonlyMap<CommentId, PluginComment>,
): { recorded: Map<CommentId, Sha256>; carried: Set<CommentId> } {
  const recorded = new Map(saved);
  const carried = new Set<CommentId>();
  const formerIds = new Map(comments.map(({ comment, formerId }) => [comment.id, formerId]));
  for (const { comment, formerId } of comments) {
    const then = recorded.get(formerId);
    if (then === undefined) continue;
    recorded.delete(formerId);
    carried.add(comment.id);
    const here = held.get(comment.id);
    const asWritten = here && {
      ...here,
      id: formerId,
      inReplyTo: here.inReplyTo === null ? null : (formerIds.get(here.inReplyTo) ?? here.inReplyTo),
    };
    const untouched = asWritten !== undefined && sha256(canonical(asWritten)) === then;
    recorded.set(comment.id, untouched ? sha256(canonical(here)) : then);
  }
  return { recorded, carried };
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    isRecord(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1)))
      : inner,
  );
}

function contentPath(given: string): string {
  const normalised = path.posix.normalize(given);
  if (path.posix.isAbsolute(normalised) || normalised.startsWith('../') || normalised === '..') {
    throw new Error(
      `${given} is outside the content directory; an importer writes only inside it.`,
    );
  }
  return normalised;
}

async function readIfPresent(file: string): Promise<Buffer | undefined> {
  try {
    return await readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function sha256(contents: string | Uint8Array): string {
  return createHash('sha256').update(contents).digest('hex');
}

/** A record entry's comment key; plugin-wordpress 0.2.0 recorded the former id instead. */
function keyOfRecorded(entry: string): string {
  return isKey(entry) ? entry : repliesKey(entry);
}
