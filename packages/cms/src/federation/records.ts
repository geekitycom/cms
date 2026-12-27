import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

import type {
  AdminStore,
  Follower,
  InboxActivity,
  NewFollower,
  NewInboxActivity,
  ReviewMark,
} from '../store/admin-store.ts';
import {
  readFileIfPresentSync,
  withCrossProcessLock,
  writeFileAtomicallySync,
} from '../files/atomic.ts';
import {
  appendJsonLineSync,
  excerptOf,
  isCutShort,
  readLinesSync,
  writeLinesSync,
} from '../files/json-lines.ts';
import { messageOf } from '../util/errors.ts';
import { nonEmptyStringOrNull } from '../util/forms.ts';
import { isRecord } from '../util/guards.ts';
import { isAccountDelete, reviewMark } from '../store/inbox.ts';
import {
  activityObject,
  editedNoteOf,
  instrumentOf,
  isPublicActivity,
  ownNoteOf,
  publishedAt,
  REPLY_ACTIVITY_TYPE,
  reviewTargetOf,
  revisedAt,
  uriOf,
  withArrivalDate,
  withoutPrivateObjects,
  withRevision,
} from '../store/inbox-replies.ts';
import { RESERVED_USERNAME } from '../site/users.ts';
import { fitToLog } from './activity-size.ts';
import { recordFollowerChange } from './follower-history.ts';
import { readRefusedNotes, refuseNote } from './refused-notes.ts';
import type { RefusedNote, RefusedNotes } from './refused-notes.ts';

/**
 * The two things an ActivityPub site cannot regenerate, as files it publishes.
 *
 * The filesystem is the source of truth for everything durable, and for
 * federation that is the followers and the log of what the inbox was
 * told. Both live under `content/_data/federation/`, which puts them in git
 * beside the posts, hands them to an Eleventy build of the same directory as
 * `federation.followers` and `federation.inbox`, and leaves SQLite holding
 * nothing but an index of them — one that is rebuilt from these files on every
 * boot and may be deleted at rest.
 *
 * Two rules make that safe, and both live here so no handler has to remember
 * them:
 *
 * - **The file first, the index inside the same step.** Every writer takes
 *   {@link withCrossProcessLock} over the followers file or the inbox directory
 *   it is about to change and writes the index before it lets go, so a follow and
 *   an unfollow arriving together cannot leave the index saying something the
 *   file does not. SQLite's transactions used to cover this and cover nothing
 *   here any more.
 * - **The index is derived, never told.** A row is built from a line of the
 *   log by {@link inboxRowFrom} whether it is being written for the first time
 *   or rebuilt at boot, so a rebuilt index cannot differ from the live one.
 */

/** Where the federation files live, relative to the content directory. */
export const FEDERATION_DATA_DIRECTORY = '_data/federation';

/** What a user's followers file is called, inside their own directory. */
export const FOLLOWERS_FILE = 'followers.json';

/** The directory of monthly inbox logs, relative to the content directory. */
export const INBOX_DIRECTORY = `${FEDERATION_DATA_DIRECTORY}/inbox`;

/**
 * The directory one user's federation files live in, relative to the content
 * directory: `_data/federation/{username}`.
 *
 * Every user is an actor, and an actor's followers are its own — an actor that
 * was followed and forgotten simply stops hearing from the site — so there is
 * one followers file per user rather than one for the site. The name is the
 * username verbatim, because it is also the name in the actor's id and in the
 * key files, and a directory nobody can match to a person would be worse than
 * one with an unusual name in it.
 *
 * `inbox` is where the shared log lives, so no new user can take the name. A
 * user who already had it keeps their files there, beside the log. A name that
 * could climb out of the directory is refused rather than sanitised, because
 * sanitising two different usernames into one directory would merge two
 * people's followers.
 */
export function userDirectory(username: string): string {
  if (username === '' || username === '.' || username === '..' || /[/\\]/.test(username)) {
    throw new Error(`"${username}" cannot name a federation directory.`);
  }
  return `${FEDERATION_DATA_DIRECTORY}/${username}`;
}

/** The absolute path of one user's `content/_data/federation/{username}/followers.json`. */
export function followersFile(contentDir: string, username: string): string {
  return path.join(contentDir, ...userDirectory(username).split('/'), FOLLOWERS_FILE);
}

/**
 * Every user the content directory holds federation files for, sorted.
 *
 * Read from the directory rather than from `data/users.json`, because
 * the files are the truth: a rebuilt database has to put back
 * exactly what is on disk, including the followers of a user whose account was
 * removed — deleting the account is not the same act as unfollowing everybody
 * on their behalf, and only one of the two can be taken back.
 *
 * A missing directory gives an empty list. A directory that exists and cannot be
 * listed throws, because an empty list would empty the follower index.
 */
export function federatedUsernames(contentDir: string): string[] {
  const directory = path.join(contentDir, ...FEDERATION_DATA_DIRECTORY.split('/'));
  return ifPresent(() => readdirSync(directory, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => name !== RESERVED_USERNAME || inboxHoldsUserFiles(contentDir))
    .sort();
}

function ifPresent<T>(list: () => T[]): T[] {
  try {
    return list();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

/** Whether `inbox` is a user's directory too: the log's files are `.jsonl`, a user's `.json`. */
function inboxHoldsUserFiles(contentDir: string): boolean {
  return readdirSync(inboxDirectory(contentDir)).some((name) => name.endsWith('.json'));
}

/** The absolute path of one site's `content/_data/federation/inbox`. */
export function inboxDirectory(contentDir: string): string {
  return path.join(contentDir, ...INBOX_DIRECTORY.split('/'));
}

/**
 * The month an instant falls in, `yyyy-mm`, in UTC.
 *
 * UTC rather than the site's zone because the log is a record of what a server
 * was told, not of a site's day: the name of a file that has been written must
 * not move when somebody changes the `timezone` setting.
 */
export function inboxMonth(instant: string): string {
  const at = new Date(instant);
  if (Number.isNaN(at.getTime())) return instant.slice(0, 7);
  return `${String(at.getUTCFullYear()).padStart(4, '0')}-${String(at.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The log file an activity that arrived at this instant belongs in. */
export function inboxFile(contentDir: string, instant: string): string {
  return path.join(inboxDirectory(contentDir), `${inboxMonth(instant)}.jsonl`);
}

/** What every writer here needs: the file it owns, and the index over it. */
export interface FederationRecords {
  /** The index the files are rebuilt into. */
  readonly admin: AdminStore;
  /** The content directory the files live under. */
  readonly contentDir: string;
  readonly dataDir: string;
}

/**
 * One user's followers, as their `followers.json` says them, oldest follow
 * first.
 *
 * A missing file is an empty list, which is what a site nobody has followed
 * yet has. Anything else that is not a list of deliverable followers throws,
 * naming the file: this is read at boot to build the index, and a damaged file
 * read as "no followers" would quietly unfollow everybody — the one thing
 * an ActivityPub site can never take back.
 */
export function readFollowers(contentDir: string, username: string): Follower[] {
  const file = followersFile(contentDir, username);
  const source = readFileIfPresentSync(file);
  if (source === undefined) return [];

  return parseFollowers(source, file, username);
}

/**
 * Record a follow of one user in that user's file and in the index.
 *
 * The file has one entry for each actor id. A repeated or redelivered `Follow`
 * replaces the actor's profile and inboxes. The entry keeps its place and its
 * original follow time.
 *
 * `stands` is called while the file is locked, with the entry the file has for this
 * actor. When it returns false, nothing is recorded. An `Undo` is logged before it
 * removes the follower, so `stands` sees it or the removal follows.
 */
export function addFollower(
  records: FederationRecords,
  username: string,
  follower: Omit<NewFollower, 'username'>,
): Promise<Follower>;
export function addFollower(
  records: FederationRecords,
  username: string,
  follower: Omit<NewFollower, 'username'>,
  stands: (existing: Follower | undefined) => boolean,
): Promise<Follower | undefined>;
export async function addFollower(
  records: FederationRecords,
  username: string,
  follower: Omit<NewFollower, 'username'>,
  stands: (existing: Follower | undefined) => boolean = () => true,
): Promise<Follower | undefined> {
  const { admin, contentDir, dataDir } = records;
  const file = followersFile(contentDir, username);
  const unreadable = unreadableId(follower);
  if (unreadable !== undefined) throw new Error(`Not followed: ${unreadable}`);

  return await withCrossProcessLock(file, async () => {
    const held = readFollowers(contentDir, username);
    const existing = held.find((entry) => entry.actorId === follower.actorId);
    if (!stands(existing)) return undefined;
    const stored: Follower = {
      username,
      actorId: follower.actorId,
      inboxId: follower.inboxId,
      sharedInboxId: follower.sharedInboxId,
      handle: follower.handle,
      name: follower.name,
      iconUrl: follower.iconUrl,
      url: follower.url,
      // The file remembers when the follow began, so a profile refresh cannot
      // move an actor to the top of the list it has been on for a year.
      followedAt: existing?.followedAt ?? follower.followedAt ?? admin.now().toISOString(),
    };

    const next =
      existing === undefined
        ? [...held, stored]
        : held.map((entry) => (entry.actorId === stored.actorId ? stored : entry));

    writeFileAtomicallySync(file, followersJson(next), { durable: true });
    admin.putFollower(stored);
    if (existing === undefined) {
      await recordFollowerChange(dataDir, {
        at: admin.now().toISOString(),
        username,
        change: 'follow',
        count: admin.countFollowers(),
      });
    }
    return stored;
  });
}

/**
 * Forget one of a user's followers: an `Undo(Follow)`, or an actor deleting
 * itself.
 *
 * Returns whether anything was there to forget. The index is emptied of the
 * actor whether or not the file held it, so a row left over from a file that
 * was edited by hand cannot go on being delivered to.
 *
 * `follows` is called while the file is locked. When it returns true, the follower
 * stays.
 */
export async function removeFollower(
  records: FederationRecords,
  username: string,
  actorId: string,
  follows: () => boolean = () => false,
): Promise<boolean> {
  const { admin, contentDir, dataDir } = records;
  const file = followersFile(contentDir, username);

  return await withCrossProcessLock(file, async () => {
    if (follows()) return false;
    const held = readFollowers(contentDir, username);
    const next = held.filter((entry) => entry.actorId !== actorId);
    const unfollowed = next.length !== held.length;
    if (unfollowed) writeFileAtomicallySync(file, followersJson(next), { durable: true });

    const indexed = admin.deleteFollower(username, actorId);
    if (unfollowed) {
      await recordFollowerChange(dataDir, {
        at: admin.now().toISOString(),
        username,
        change: 'unfollow',
        count: admin.countFollowers(),
      });
    }
    return unfollowed || indexed;
  });
}

/**
 * One line of the inbox log: an activity, and when the site was told it.
 *
 * The line is the activity's own compacted JSON-LD with `receivedAt` in front
 * of it. That is the one thing the activity cannot say for itself — a peer
 * publishes when a note was written, not when this server heard about it — and
 * it is what the federation screen orders by, so an index rebuilt from the log
 * would otherwise have to invent it.
 */
export interface InboxLine {
  /** When the activity arrived, as an ISO 8601 instant. */
  readonly receivedAt: string;
  /**
   * The user it was addressed to, or `null` for one delivered to the shared
   * inbox without naming an actor of this site.
   *
   * Every user is an actor, so "what the inbox was told" is no
   * longer one question: a `Follow` is a follow *of somebody*, and a reply is
   * a reply to somebody's post. The log stays one chronological record, as it
   * is a record of what this server was told, and each line says whose it was.
   */
  readonly recipient: string | null;
  /**
   * Whether the site read it off a remote server rather than was told it:
   * a reply found in another reply's `replies` collection, which
   * nobody delivered. Absent from the file for everything delivered.
   */
  readonly fetched: boolean;
  /**
   * What the review rule said about a reply or a quote. `null`, and absent
   * from the file, for every other activity and for one logged before the log
   * kept this.
   */
  readonly review: ReviewMark | null;
  /** The activity as compacted JSON-LD, as {@link fitToLog} left it. */
  readonly json: string;
}

/**
 * The whole inbox log, oldest month first and, within a month, in the order
 * the activities arrived, held in memory at once. A log can be far larger than
 * that is good for, so anything that goes through all of it takes the lines
 * from {@link inboxLines}.
 */
export function readInboxLog(contentDir: string): InboxLine[] {
  return [...inboxLines(contentDir)];
}

/**
 * The lines of the inbox log in the order of {@link readInboxLog}, one at a
 * time.
 *
 * Every month file under `content/_data/federation/inbox` is read; a line that
 * will not parse throws, naming the file and the line. Fedify answers a
 * throwing dispatcher by swallowing the throw, so a log this cannot read has to
 * stop the boot rather than wait to be noticed through a request.
 *
 * A last line with no newline that {@link isCutShort} is different. That is what
 * a crash or a full disk leaves of a line being added, so it is left out, with a
 * warning, and the next activity logged that month takes its place.
 */
export function* inboxLines(contentDir: string): Generator<InboxLine, void, undefined> {
  for (const file of inboxFiles(contentDir)) {
    for (const { line } of readInboxFile(file)) yield line;
  }
}

/**
 * Record one inbound activity: append it to the month's log and index it.
 *
 * `json` is the activity as compacted JSON-LD, which is what the handler has
 * and what the federation design keeps whole — nothing is picked out of it here
 * beyond the columns the index pages and counts by, because what a later phase
 * will want out of an activity is not knowable from here. There are three
 * exceptions. What is not addressed to the public is left out by
 * {@link inboxRowFrom}, because the content directory is published. An activity
 * larger than the log takes is cut down by {@link fitToLog}. A note's future
 * `updated` is replaced by {@link withArrivalDate}.
 *
 * An activity with no actor is dropped and nothing is written: Fedify has
 * already refused anything whose signature does not match its actor, so one
 * without an actor is malformed rather than anonymous. A `Create` that embeds
 * a note which is not its sender's own, as {@link ownNoteOf} reads it, is
 * dropped too. A `Create` that names its note by id alone is kept as a record.
 *
 * A `Create` of a note a moderator deleted is dropped as well, and so is an
 * activity that {@link isWithdrawn} says its sender took back. A `Follow`, like or
 * boost that {@link replacedByRepeat} finds rows for is logged in their place.
 *
 * An activity delivered again is not logged again: the line it has stays as it
 * was, and that row comes back with `repeat` set. {@link earlierRow} says what
 * counts as the same activity. A delivered `Create` that carries its note takes the
 * place of the lines {@link createsWithoutNote} finds. Those go first, because they can
 * have its id, and a stop in between leaves nothing that the next try takes for a
 * repeat.
 *
 * A new reply or quote is written with what `options.review` says about it, asked while
 * the log is locked, so replies that arrive together are decided one by one.
 * Without it the reply waits.
 */
export async function appendInboxActivity(
  records: FederationRecords,
  json: string,
  options: {
    recipient?: string | null | undefined;
    receivedAt?: string | undefined;
    fetched?: boolean | undefined;
    review?: ((reply: NewInboxActivity) => ReviewMark | Promise<ReviewMark>) | undefined;
  } = {},
): Promise<LoggedActivity | undefined> {
  const { admin, contentDir } = records;
  const receivedAt = options.receivedAt ?? admin.now().toISOString();
  const fetched = options.fetched ?? false;
  const fitted = fitToLog(withArrivalDate(withoutLogWords(json), receivedAt));
  if (fitted === undefined) return undefined;
  const line: InboxLine = {
    receivedAt,
    recipient: options.recipient ?? null,
    fetched,
    review: null,
    json: fitted,
  };
  const row = inboxRowFrom(line);
  if (row === undefined || embedsUnownedNote(row)) return undefined;

  return await withLogLock(contentDir, async () => {
    if (isRefused(row, readRefusedNotes(contentDir))) return undefined;
    const replaced = replacedByRepeat(admin, row);
    if (replaced.length === 0 && isWithdrawn(admin, row)) return undefined;
    dropActivities(records, replaced);

    const withoutNote = fetched ? [] : createsWithoutNote(admin, row);
    const held = earlierRow(admin, row);
    const earlier = withoutNote.some(({ id }) => id === held?.id) ? undefined : held;
    if (earlier !== undefined && (fetched || !earlier.fetched)) return { ...earlier, repeat: true };

    const json = earlier === undefined ? row.json : withNewerWords(line, earlier, admin.now());
    const review = await reviewOf({ ...row, json }, earlier, options.review);
    dropActivities(records, withoutNote);
    appendJsonLineSync(inboxFile(contentDir, receivedAt), inboxJson({ ...line, json, review }));
    const logged = admin.logInboxActivity({ ...row, json, review });
    // A note the site read before its author delivered it is held once: the
    // delivery is what it was told, so the copy it fetched goes.
    if (earlier !== undefined) dropActivities(records, [earlier]);
    return { ...logged, repeat: false };
  });
}

/** The row an activity has in the log. */
export interface LoggedActivity extends InboxActivity {
  /** Whether the log already held the activity, so nothing was written. */
  readonly repeat: boolean;
}

/**
 * The row an activity already has. A note is created once, so for a `Create`
 * that is the row its sender's note has, whatever the activity's id. For the
 * rest, and for a `Create` with an id whose note has no row, it is the one
 * {@link AdminStore.findInboxActivity} finds.
 */
function earlierRow(admin: AdminStore, row: NewInboxActivity): InboxActivity | undefined {
  const note = row.activityType === REPLY_ACTIVITY_TYPE ? ownNoteOf(row.json) : undefined;
  if (note === undefined) return admin.findInboxActivity(row);
  const created = admin
    .listActivitiesAbout([note.id])
    .find((held) => isCreateOf(held, note.id, row.actorId) && ownNoteOf(held.json) !== undefined);
  return created ?? (row.activityId === null ? undefined : admin.findInboxActivity(row));
}

/** The sender's logged `Create`s that name by id alone the note this `Create` carries. */
function createsWithoutNote(admin: AdminStore, row: NewInboxActivity): InboxActivity[] {
  const note = row.activityType === REPLY_ACTIVITY_TYPE ? ownNoteOf(row.json) : undefined;
  if (note === undefined) return [];
  return admin
    .listActivitiesAbout([note.id])
    .filter(
      (held) => isCreateOf(held, note.id, row.actorId) && activityObject(held.json) === undefined,
    );
}

/**
 * The delivered `Create`, with the words of the fetched copy it replaces when the
 * copy has the later date.
 */
function withNewerWords(delivered: InboxLine, fetchedCopy: InboxActivity, now: Date): string {
  const { json } = delivered;
  const at = revisedAt(fetchedCopy, now);
  const html = editedNoteOf(fetchedCopy.json)?.html;
  if (html === undefined || !(at > revisedAt(delivered, now))) return json;
  return revised(json, { html, updated: new Date(at).toISOString() });
}

/**
 * The mark a new row is written with. A note shown from a fetched copy stays
 * shown when it is delivered with the same words.
 */
async function reviewOf(
  row: NewInboxActivity,
  fetchedCopy: InboxActivity | undefined,
  decide: ((reply: NewInboxActivity) => ReviewMark | Promise<ReviewMark>) | undefined,
): Promise<ReviewMark | null> {
  if (!isReviewed(row)) return null;
  const sameWords = editedNoteOf(fetchedCopy?.json ?? '')?.html === editedNoteOf(row.json)?.html;
  if (fetchedCopy !== undefined && fetchedCopy.review !== 'waiting' && sameWords) return 'shown';
  return (await decide?.(row)) ?? 'waiting';
}

function isCreateOf(row: NewInboxActivity, noteId: string, actorId: string | undefined): boolean {
  return (
    row.activityType === REPLY_ACTIVITY_TYPE &&
    row.objectId === noteId &&
    (actorId === undefined || row.actorId === actorId)
  );
}

/** Whether a row gets a mark: it is a reply or a quote. */
function isReviewed(row: NewInboxActivity): boolean {
  return row.activityType === REPLY_ACTIVITY_TYPE && reviewTargetOf(row.json) !== null;
}

function isRefused(row: NewInboxActivity, refused: RefusedNotes): boolean {
  return row.activityType === REPLY_ACTIVITY_TYPE && refused.has(row.objectId, row.actorId);
}

/**
 * Whether the sender already took this activity back. It did when it undid or
 * deleted the activity, the note it creates or the quote it asks approval for. An
 * `Undo` or a `Delete` is never taken back.
 *
 * An activity published before its account deleted itself counts as taken back too.
 * A fetched note is exempt, because its author's server still serves it.
 */
function isWithdrawn(admin: AdminStore, row: NewInboxActivity): boolean {
  if (WITHDRAWALS.has(row.activityType)) return false;
  const deletedAt = row.fetched === true ? undefined : admin.accountDeletedAt(row.actorId);
  if (deletedAt !== undefined && publishedAt(row.json) <= Date.parse(deletedAt)) return true;
  const said = row.activityType === REPLY_ACTIVITY_TYPE ? row.objectId : quoteAskedFor(row);
  const ids = [row.activityId, said].filter((id) => id !== null);
  return ids.length > 0 && admin.isTakenBack(ids, row.actorId);
}

/**
 * Whether the log drops this activity whatever its note says: the activity is not
 * addressed to the public, its sender took it back, or a moderator deleted the note.
 */
export function isTurnedAway({ admin, contentDir }: FederationRecords, json: string): boolean {
  const row = inboxRowFrom({ receivedAt: '', recipient: null, fetched: false, review: null, json });
  return (
    row === undefined || isRefused(row, readRefusedNotes(contentDir)) || isWithdrawn(admin, row)
  );
}

/**
 * How long a repeated activity id still means the activity that was undone. The
 * time runs from the logged activity with that id, or from the last `Undo` when
 * the log has none. Fedify drops a repeated activity id for the same length of time.
 */
const REPEAT_MS = 24 * 60 * 60 * 1000;

const REPEATABLE: ReadonlySet<string> = new Set(['Follow', 'Like', 'Announce']);

/**
 * The rows a new `Follow`, like or boost replaces: the logged one with the same id
 * and every `Undo` of it. Empty for any other activity, for one nobody undid and
 * within {@link REPEAT_MS}. Misskey builds a `Follow` id from the two accounts, so
 * following again sends the id that was undone. A like or a boost whose server
 * reuses its id is treated the same way.
 */
function replacedByRepeat(admin: AdminStore, row: NewInboxActivity): readonly InboxActivity[] {
  if (!REPEATABLE.has(row.activityType) || row.activityId === null) return [];
  const undone = admin
    .listActivitiesAbout([row.activityId])
    .filter((one) => one.actorId === row.actorId && WITHDRAWALS.has(one.activityType));
  const last = admin.getActivity(row.activityId, row.actorId) ?? undone.at(-1);
  if (undone.length === 0 || last === undefined) return [];
  if (admin.now().getTime() - Date.parse(last.receivedAt) < REPEAT_MS) return [];
  return WITHDRAWALS.has(last.activityType) ? undone : [last, ...undone];
}

const WITHDRAWALS: ReadonlySet<string> = new Set(['Undo', 'Delete']);

function quoteAskedFor(row: NewInboxActivity): string | null {
  return row.activityType === 'QuoteRequest' ? instrumentOf(row.json) : null;
}

function embedsUnownedNote(row: NewInboxActivity): boolean {
  return (
    row.activityType === REPLY_ACTIVITY_TYPE &&
    activityObject(row.json) !== undefined &&
    ownNoteOf(row.json) === undefined
  );
}

/**
 * Take logged activities out of the log and the index. Every line an activity has
 * goes, in whichever month it is.
 */
export async function removeInboxActivities(
  records: FederationRecords,
  activities: readonly LoggedRow[],
): Promise<void> {
  if (activities.length === 0) return;
  await withLogLock(records.contentDir, () => {
    dropActivities(records, activities);
  });
}

function dropActivities(records: FederationRecords, activities: readonly LoggedRow[]): void {
  const gone = new Set(activities.map(identityOf));
  rewriteLog(filesOf(records.contentDir, activities), (line, row) =>
    gone.has(identityOf(row)) ? undefined : line,
  );
  // Found by identity, because a rebuild can renumber the rows after the caller
  // listed them. Repeated, because an older log can hold several rows for one
  // activity without an id.
  const { admin } = records;
  const rowsLeft = (): number[] =>
    activities.flatMap((one) => admin.findInboxActivity({ json: '', ...one })?.id ?? []);
  for (let ids = rowsLeft(); ids.length > 0; ids = rowsLeft()) admin.deleteInboxActivities(ids);
}

/**
 * The months to look for these activities in. An activity delivered twice to an
 * older version can have a line in two months, so those are looked for in all of
 * them. A fetched copy and a line with a review mark have only ever had one.
 */
function filesOf(contentDir: string, activities: readonly LoggedRow[]): string[] {
  return activities.every(({ fetched, review }) => fetched || review !== null)
    ? monthsOf(contentDir, activities)
    : inboxFiles(contentDir);
}

/** The files of the months these activities arrived in. */
function monthsOf(
  contentDir: string,
  activities: readonly Pick<InboxActivity, 'receivedAt'>[],
): string[] {
  return [...new Set(activities.map(({ receivedAt }) => inboxFile(contentDir, receivedAt)))];
}

/**
 * What makes two lines the same activity: the id and the actor, else what the
 * actor did to what. {@link AdminStore.findInboxActivity} matches rows by the
 * same rule.
 */
function identityOf(row: Identified): string {
  const { activityId, activityType, actorId, objectId, json } = row;
  return JSON.stringify(
    activityId !== null ? [activityId, actorId] : [activityType, actorId, objectId ?? { json }],
  );
}

/** What {@link identityOf} reads. The JSON counts only for an activity about nothing. */
type Identified = Pick<InboxActivity, 'activityId' | 'activityType' | 'actorId'> &
  ({ readonly objectId: string; readonly json?: never } | Pick<InboxActivity, 'objectId' | 'json'>);

/** What it takes to remove a logged activity. */
type LoggedRow = Identified & Pick<InboxActivity, 'receivedAt' | 'fetched' | 'review'>;

/**
 * Take a note's `Create` lines out of the log and the index, whatever the ids
 * of the activities, because its author no longer addresses it to the public.
 */
export async function removeNote(
  records: FederationRecords,
  note: { readonly id: string; readonly actor: string },
): Promise<void> {
  await removeInboxActivities(
    records,
    records.admin
      .listActivitiesAbout([note.id])
      .filter((row) => isCreateOf(row, note.id, note.actor)),
  );
}

/** What {@link reviseNote} changes in a note's line. What is absent stays. */
export interface NoteRevision {
  readonly html?: string;
  readonly review?: ReviewMark;
  /** The date of the newest edit received, whether or not the site shows that edit. */
  readonly updated?: string | undefined;
}

function revised(json: string, { html, updated }: Omit<NoteRevision, 'review'>): string {
  return fitToLog(withRevision(json, { html, updated })) ?? json;
}

function linesOf(
  admin: AdminStore,
  note: { readonly id: string; readonly actor: string },
): InboxActivity[] {
  return admin.listActivitiesAbout([note.id]).filter((row) => isLineOf(row, note));
}

function isLineOf(
  row: NewInboxActivity,
  note: { readonly id: string; readonly actor: string },
): boolean {
  return isCreateOf(row, note.id, note.actor) && ownNoteOf(row.json) !== undefined;
}

/**
 * Whether the note's line already says these words. Words that {@link fitToLog} cut
 * when they were written count as the same.
 */
export function saysAlready(
  admin: AdminStore,
  note: { readonly id: string; readonly actor: string },
  html: string,
): boolean {
  const rows = linesOf(admin, note);
  return rows.length > 0 && rows.every(({ json }) => revised(json, { html }) === json);
}

/** Change a note's line. A revision that changes nothing does not write the log. */
export async function reviseNote(
  records: FederationRecords,
  note: { readonly id: string; readonly actor: string },
  revision: NoteRevision,
): Promise<void> {
  const { admin, contentDir } = records;
  const { review } = revision;
  await withLogLock(contentDir, () => {
    const rows = linesOf(admin, note);
    const isSame = (row: InboxActivity): boolean =>
      revised(row.json, revision) === row.json && (review ?? row.review) === row.review;
    if (rows.every(isSame)) return;
    rewriteLog(filesOf(contentDir, rows), (line, row) =>
      isLineOf(row, note)
        ? { ...line, json: revised(line.json, revision), review: review ?? line.review }
        : line,
    );
    for (const row of rows) {
      admin.replaceActivityJson(row.id, revised(row.json, revision), review ?? row.review);
    }
  });
}

/** Record that replies and quotes which waited are shown: the lines first, then the index. */
export async function showReplies(
  records: FederationRecords,
  replies: readonly { readonly id: string; readonly actorId: string }[],
): Promise<void> {
  if (replies.length === 0) return;
  const { admin, contentDir } = records;
  const shown = new Set(replies.map(({ id, actorId }) => `${id} ${actorId}`));
  await withLogLock(contentDir, () => {
    const waiting = replies.flatMap(({ id, actorId }) =>
      admin.listActivitiesAbout([id]).filter((row) => isCreateOf(row, id, actorId)),
    );
    rewriteLog(monthsOf(contentDir, waiting), (line, row) =>
      line.review === 'waiting' && isReviewed(row) && shown.has(`${row.objectId} ${row.actorId}`)
        ? { ...line, review: 'shown' }
        : line,
    );
    for (const { id, actorId } of replies) admin.markReplyShown(id, actorId);
  });
}

/**
 * Record that a moderator deleted a note, and take it out of the index. From
 * here on nothing shows it from the log, whether or not
 * {@link removeRefusedLines} gets to run.
 */
export async function refuseReply(records: FederationRecords, note: RefusedNote): Promise<void> {
  const { admin, contentDir } = records;
  await refuseNote(contentDir, note);
  for (const row of admin.listActivitiesAbout([note.id])) {
    if (isCreateOf(row, note.id, note.actor)) admin.deleteInboxActivity(row.id);
  }
}

/**
 * Take the line of every refused note out of the log, words and all: out of
 * every month, as an older log can hold a note in two, or out of the months a
 * rebuild found one in.
 */
export async function removeRefusedLines(
  { contentDir }: FederationRecords,
  files: readonly string[] = inboxFiles(contentDir),
): Promise<void> {
  if (files.length === 0) return;
  await withLogLock(contentDir, () => {
    const refused = readRefusedNotes(contentDir);
    rewriteLog(files, (line, row) => (isRefused(row, refused) ? undefined : line));
  });
}

/**
 * Log that an account deleted itself, which removes everything it sent before from
 * the index. Returns the removed rows. `repeat` is true when the log already ends
 * with this account's `Delete`, and then no line is written.
 *
 * The line holds the account and the activity's id, and nothing else the activity
 * carried. {@link removeLinesOfDeleted} removes the account's older lines.
 */
export async function logAccountDelete(
  { admin, contentDir }: FederationRecords,
  account: { readonly actorId: string; readonly activityId: string | null },
  recipient: string | null,
): Promise<{ readonly earlier: readonly InboxActivity[]; readonly repeat: boolean }> {
  const { actorId, activityId } = account;
  const line: InboxLine = {
    receivedAt: admin.now().toISOString(),
    recipient,
    fetched: false,
    review: null,
    json: JSON.stringify({
      '@context': 'https://www.w3.org/ns/activitystreams',
      ...(activityId === null ? {} : { id: activityId }),
      type: 'Delete',
      actor: actorId,
      object: actorId,
    }),
  };
  return await withLogLock(contentDir, () => {
    const earlier = admin.listActivitiesBy(actorId);
    if (earlier.length === 1 && earlier.every(isAccountDelete)) {
      return { earlier: [], repeat: true };
    }
    appendJsonLineSync(inboxFile(contentDir, line.receivedAt), inboxJson(line));
    const row = inboxRowFrom(line);
    if (row !== undefined) admin.logInboxActivity(row);
    return { earlier, repeat: false };
  });
}

/**
 * Remove the log lines these accounts sent before their `Delete`. The index no
 * longer has those rows. A line is removed when the index has no row for it with
 * the same `receivedAt`, or when {@link inboxRowFrom} makes no row of it.
 *
 * `earlier` is the rows the index had. With it, only the months those rows can be
 * in are read, so a line that never had a row stays until the next start.
 */
export async function removeLinesOfDeleted(
  { admin, contentDir }: FederationRecords,
  actorIds: readonly string[],
  earlier?: readonly InboxActivity[],
): Promise<void> {
  if (actorIds.length === 0) return;
  const deleted = new Set(actorIds);
  await withLogLock(contentDir, () => {
    const files = earlier === undefined ? inboxFiles(contentDir) : filesOf(contentDir, earlier);
    rewriteLines(files, (line) => {
      const actorId = senderOf(line);
      if (actorId === null || !deleted.has(actorId)) return line;
      const row = inboxRowFrom(line);
      const held = row === undefined ? undefined : admin.findInboxActivity(row);
      return held !== undefined && held.receivedAt === line.receivedAt ? line : undefined;
    });
  });
}

function senderOf(line: InboxLine): string | null {
  const activity: unknown = JSON.parse(line.json);
  return isRecord(activity) ? uriOf(activity['actor']) : null;
}

/** One lock for every month, because an activity can have its line in any of them. */
function withLogLock<T>(contentDir: string, task: () => T | Promise<T>): Promise<T> {
  return withCrossProcessLock(inboxDirectory(contentDir), task);
}

/**
 * {@link rewriteLines} for the lines that {@link inboxRowFrom} makes a row of. Any
 * other line is kept.
 */
function rewriteLog(
  files: readonly string[],
  change: (line: InboxLine, row: NewInboxActivity) => InboxLine | undefined,
): void {
  rewriteLines(files, (line) => {
    const row = inboxRowFrom(line);
    return row === undefined ? line : change(line, row);
  });
}

/**
 * Pass every line of these month files through `next`, which keeps it, replaces it
 * or, by returning `undefined`, removes it. Every file is read before any is
 * written, and a file without changes is not written. A kept line keeps its bytes.
 * The caller holds the log's lock.
 */
function rewriteLines(
  files: readonly string[],
  next: (line: InboxLine) => InboxLine | undefined,
): void {
  const changed = files.filter((file) => {
    let differs = false;
    for (const { line } of readInboxFile(file)) differs = next(line) !== line || differs;
    return differs;
  });
  for (const file of changed) writeLinesSync(file, rewritten(file, next));
}

function* rewritten(
  file: string,
  next: (line: InboxLine) => InboxLine | undefined,
): Generator<string, void, undefined> {
  for (const { line, text } of readInboxFile(file)) {
    const kept = next(line);
    if (kept !== undefined) yield kept === line ? text : inboxJson(kept);
  }
}

/**
 * One line of the log as the index row it makes, or `undefined` when it is not
 * an activity the log keeps: one with no actor, or a `Create` that is not
 * addressed to the public. Any other activity is kept whoever it is addressed
 * to, because a like or a follow says nothing about its audience, without the
 * words of a private object it embeds.
 *
 * This is the only place a row is derived, and the live append and the boot
 * rebuild both go through it, so a row rebuilt from the log cannot say
 * something different from the row the activity made when it arrived. Every
 * column is read out of the JSON, so the file really is the whole story;
 * `inReplyTo` is the one the store derives for itself, from this same JSON and
 * by the same rule.
 */
export function inboxRowFrom(line: InboxLine): NewInboxActivity | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line.json);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;

  const actorId = uriOf(parsed['actor']);
  if (actorId === null) return undefined;
  const activityType = activityTypeOf(parsed['type']);
  const isCreate = activityType === REPLY_ACTIVITY_TYPE;
  if (isCreate && !isPublicActivity(line.json)) return undefined;

  return {
    activityId: uriOf(parsed['id']),
    activityType,
    actorId,
    objectId: uriOf(parsed['object']),
    recipient: line.recipient,
    receivedAt: line.receivedAt,
    fetched: line.fetched,
    review: line.review,
    json: isCreate ? line.json : JSON.stringify(withoutPrivateObjects(parsed)),
  };
}

/** What a rebuild put in the index. */
export interface FederationIndexReport {
  /** How many followers the files named, across every user. */
  followers: number;
  /** How many activities the log held. */
  activities: number;
  /** The month files that still hold a note a moderator deleted, for {@link removeRefusedLines}. */
  refusedIn: readonly string[];
  /**
   * The accounts with log lines from before they deleted themselves, for
   * {@link removeLinesOfDeleted}.
   */
  deletedWithLines: readonly string[];
}

/**
 * Rebuild the followers and inbox indexes from the files.
 *
 * This is what makes `data/geekity.db` disposable for federation:
 * the two tables hold nothing but what these files say, so every boot throws
 * away what they hold and reads them again. That is also what makes editing
 * `followers.json` by hand and restarting a supported thing to do, and why a
 * database deleted at rest costs a site nothing.
 *
 * Exported so `geekity rebuild` can call the very function boot calls. It is
 * synchronous because both callers are. The log goes into the index line by
 * line, in one transaction, so its size is not a limit, and a file that will not
 * parse throws with the file named and leaves the index exactly as it was,
 * rather than emptying it and then failing.
 *
 * A note a moderator deleted is left out when its line is still in the log. So is
 * everything an account sent before it deleted itself.
 */
export function rebuildFederationIndexes(records: FederationRecords): FederationIndexReport {
  const { admin, contentDir } = records;

  const followers = federatedUsernames(contentDir).flatMap((username) =>
    readFollowers(contentDir, username),
  );
  const refused = readRefusedNotes(contentDir);
  const refusedIn = new Set<string>();
  const senders = new Set<string>();
  const deletedWithLines = new Set<string>();
  function* rows(): Generator<NewInboxActivity, void, undefined> {
    for (const file of inboxFiles(contentDir)) {
      for (const { line } of readInboxFile(file)) {
        const row = inboxRowFrom(line);
        const sender = row?.actorId ?? senderOf(line);
        if (row !== undefined && isAccountDelete(row) && senders.has(row.actorId)) {
          deletedWithLines.add(row.actorId);
        }
        if (sender !== null) senders.add(sender);
        if (row === undefined) continue;
        if (isRefused(row, refused)) {
          refusedIn.add(file);
          continue;
        }
        yield row;
      }
    }
  }

  admin.replaceInboxActivities(rows());
  admin.replaceFollowers(followers);

  return {
    followers: followers.length,
    activities: admin.countInboxActivities(),
    refusedIn: [...refusedIn],
    deletedWithLines: [...deletedWithLines],
  };
}

/**
 * Write an older site's inbox rows out as files, once.
 *
 * Before the files became the source of truth the table was the source rather
 * than an index of one, so a site upgrading has rows that no file carries. The
 * rule is the simple one the other file migrations use, and it is simple here
 * because the log did not exist as a file at all before: a log that is already
 * there wins outright and is not touched, and rows are written out only where
 * there is none. The lines it writes name no recipient, because the site they
 * came from had one actor and it is gone. What {@link inboxRowFrom} leaves out
 * of the log is not written.
 *
 * The site actor's followers are **not** migrated. The one site actor was
 * replaced with one actor per user, and there is no honest answer to which
 * user inherited the followers of an account that no longer exists: a follow
 * is an agreement with somebody, and handing it to whoever happens to have the
 * lowest user id would be answering it for them. A site that federated as the
 * site actor starts again as its users, and the old
 * `content/_data/federation/followers.json` is left exactly where it is for an
 * operator who wants to move rows into a user's file by hand.
 *
 * The table is not dropped, unlike `settings`, `actor_keys` and `users`: it
 * stays as the index the rest of the CMS reads. {@link rebuildFederationIndexes}
 * is what runs next and puts the files back into it.
 *
 * A move that stops partway resumes when this runs again. {@link LOG_MOVE_STATE} says
 * that it started, and only months with no file are written. Until then the table has
 * the only copy of those months. A boot runs this before it rebuilds the index, and
 * `geekity rebuild` and `geekity import` run it before they discard the database.
 */
export function migrateFederationToFiles(records: FederationRecords): void {
  const { admin, contentDir } = records;

  if (inboxFiles(contentDir).length === 0 || admin.getState(LOG_MOVE_STATE) === 'started') {
    const byMonth = new Map<string, InboxLine[]>();
    for (const activity of [...admin.listInboxActivities()].reverse()) {
      const line: InboxLine = {
        receivedAt: activity.receivedAt,
        recipient: activity.recipient,
        fetched: activity.fetched,
        review: activity.review,
        json: activity.json,
      };
      const row = inboxRowFrom(line);
      if (row === undefined) continue;
      const month = inboxFile(contentDir, activity.receivedAt);
      const lines = byMonth.get(month) ?? [];
      lines.push({ ...line, json: row.json });
      byMonth.set(month, lines);
    }
    if (byMonth.size === 0) return;
    admin.setState(LOG_MOVE_STATE, 'started');
    for (const [month, lines] of byMonth) {
      if (!existsSync(month)) writeLinesSync(month, lines.map(inboxJson));
    }
    admin.setState(LOG_MOVE_STATE, 'done');
  }
}

/** The {@link AdminStore.getState} key of that move: `started`, then `done`. */
export const LOG_MOVE_STATE = 'inbox-log.move';

/**
 * One user's followers as their file spells them: an array, indented, newline
 * ended.
 *
 * The username is not written into the entries. It is the name of the
 * directory the file is in, and saying it again once per follower would be a
 * second place for it to be wrong.
 */
function followersJson(followers: readonly Follower[]): string {
  const entries = followers.map(({ username: _username, ...rest }) => rest);
  return `${JSON.stringify(entries, null, 2)}\n`;
}

/**
 * `followers.json` as the followers it names, or a thrown error naming it.
 *
 * An entry with no actor id or no inbox is refused rather than dropped. Those
 * two are the whole of what a follower is for — something to deliver to, and a
 * name to key it by — and skipping such an entry would leave the file and the
 * index quietly disagreeing about who follows the site.
 */
function parseFollowers(source: string, file: string, username: string): Follower[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    throw new Error(`${file} could not be read as JSON: ${messageOf(error)}`, { cause: error });
  }

  if (!Array.isArray(parsed)) {
    throw new Error(`${file} should be a list of followers, one object per follower.`);
  }

  return parsed.map((entry, index) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new Error(`${file}: entry ${String(index + 1)} is not a follower object.`);
    }
    const follower = entry as Record<string, unknown>;
    const actorId = follower['actorId'];
    const inboxId = follower['inboxId'];
    if (typeof actorId !== 'string' || actorId === '') {
      throw new Error(`${file}: entry ${String(index + 1)} has no actorId.`);
    }
    if (typeof inboxId !== 'string' || inboxId === '') {
      throw new Error(`${file}: the follower "${actorId}" has no inboxId to deliver to.`);
    }

    const parsed = {
      username,
      actorId,
      inboxId,
      sharedInboxId: nonEmptyStringOrNull(follower['sharedInboxId']),
      handle: nonEmptyStringOrNull(follower['handle']),
      name: nonEmptyStringOrNull(follower['name']),
      iconUrl: nonEmptyStringOrNull(follower['iconUrl']),
      url: nonEmptyStringOrNull(follower['url']),
      followedAt: typeof follower['followedAt'] === 'string' ? follower['followedAt'] : '',
    };
    const unreadable = unreadableId(parsed);
    if (unreadable !== undefined) throw new Error(`${file}: ${unreadable}`);
    return parsed;
  });
}

function unreadableId(
  follower: Pick<Follower, 'actorId' | 'inboxId' | 'sharedInboxId'>,
): string | undefined {
  for (const field of ['actorId', 'inboxId', 'sharedInboxId'] as const) {
    const value = follower[field];
    if (value !== null && !URL.canParse(value)) {
      return `the follower "${follower.actorId}" has ${field} ${value}, which is not a URL`;
    }
  }
  return undefined;
}

/**
 * Every month log a site has, oldest first. A missing directory gives an empty
 * list. A directory that exists and cannot be listed throws, because an empty list
 * would empty the index.
 */
function inboxFiles(contentDir: string): string[] {
  const directory = inboxDirectory(contentDir);

  // The names are `yyyy-mm`, so sorting them as text sorts them by month, and
  // reading them in that order is what makes the row ids the arrival order.
  return ifPresent(() => readdirSync(directory))
    .filter((name) => name.endsWith('.jsonl'))
    .sort()
    .map((name) => path.join(directory, name));
}

/** One month's log, line by line and with each line's own text, as {@link inboxLines} reads it. */
function* readInboxFile(
  file: string,
): Generator<{ line: InboxLine; text: string }, void, undefined> {
  for (const { number, text, ended } of readLinesSync(file)) {
    if (text.trim() === '') continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      if (!ended && isCutShort(text)) {
        console.warn(
          `${file}: line ${String(number)}, the last, was cut short when it was written. ` +
            `It is left out: ${excerptOf(text)}`,
        );
        continue;
      }
      throw new Error(`${file}: line ${String(number)} is not JSON: ${messageOf(error)}`, {
        cause: error,
      });
    }
    if (!isRecord(parsed)) {
      throw new Error(`${file}: line ${String(number)} is not an activity.`);
    }

    // These are the log's own words. Everything else is the activity.
    const { receivedAt, recipient, fetched, review, ...activity } = parsed;
    const line: InboxLine = {
      receivedAt: typeof receivedAt === 'string' ? receivedAt : '',
      recipient: typeof recipient === 'string' && recipient !== '' ? recipient : null,
      fetched: fetched === true,
      review: reviewMark(review),
      json: JSON.stringify(activity),
    };
    yield { line, text };
  }
}

/** A line as the file spells it, without its newline: one compact JSON object. */
function inboxJson(line: InboxLine): string {
  return JSON.stringify({
    receivedAt: line.receivedAt,
    // Absent rather than null for a shared-inbox delivery that named
    // nobody, so a log written when the site had one actor and one
    // written since read the same.
    ...(line.recipient === null ? {} : { recipient: line.recipient }),
    ...(line.fetched ? { fetched: true } : {}),
    ...(line.review === null ? {} : { review: line.review }),
    ...(JSON.parse(line.json) as object),
  });
}

/** An activity without the names the log keeps for its own words, which a peer may not set. */
function withoutLogWords(json: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return json;
  }
  if (!isRecord(parsed)) return json;
  const { receivedAt, recipient, fetched, review, ...activity } = parsed;
  const words = [receivedAt, recipient, fetched, review];
  return words.every((word) => word === undefined) ? json : JSON.stringify(activity);
}

/**
 * The short ActivityStreams type name an activity carries: `Like`, `Announce`,
 * `Create`.
 *
 * A compacted document usually spells it as that word, which is what the
 * `INBOX_INTERACTIONS` table on the federation screen keys on. Anything else
 * is reduced the way the type IRI is: the fragment, else the last path
 * segment, so an activity outside the core vocabulary still has a name rather
 * than a URL. An activity with several types is filed under the first, and one
 * with none is `Activity`, which is what it is.
 */
function activityTypeOf(value: unknown): string {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = activityTypeOf(item);
      if (found !== 'Activity') return found;
    }
    return 'Activity';
  }
  if (typeof value !== 'string' || value === '') return 'Activity';
  if (!value.includes(':')) return value;

  try {
    const url = new URL(value);
    if (url.hash !== '') return url.hash.slice(1);
    const last = url.pathname
      .split('/')
      .filter((segment) => segment !== '')
      .pop();
    return last ?? value;
  } catch {
    return value;
  }
}
