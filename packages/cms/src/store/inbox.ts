import type { DatabaseSync } from 'node:sqlite';

import type { Clock } from '../util/clock.ts';

import { repliesKey } from '../content/guids.ts';
import { REPLY_ACTIVITY_TYPE, replyIdOf, replyTargetOf } from './inbox-replies.ts';
import type { ConversationWrite } from './conversation.ts';
import { allRows, getRow, inTransaction, NO_LIMIT, nullableText, readCount } from './rows.ts';
import type { ListPageOptions, Page, Row } from './rows.ts';

/**
 * Which rows of the inbox log are replies: a `Create` that named something it
 * answers. Spelled once, because a count and a listing that disagreed about it
 * would show a post a number no page of comments could produce.
 */
const IS_REPLY = `activity_type = '${REPLY_ACTIVITY_TYPE}' AND in_reply_to IS NOT NULL`;

/**
 * What the review rule said about a logged reply or quote. A moderator may since have
 * decided about one that waits, which its stored comment says.
 */
export type ReviewMark = 'shown' | 'waiting';

/** Where a logged reply or quote stands now: its stored comment's status, else its own mark. */
export type ReplyDecision = ReviewMark | 'spam';

/** That nobody took the row `said` back: its actor undid or deleted neither it nor its note. */
const NOT_TAKEN_BACK = `NOT EXISTS (
      SELECT 1 FROM ap_inbox AS taken
      WHERE taken.actor_id = said.actor_id
        AND taken.activity_type IN ('Undo', 'Delete')
        AND (
          taken.object_id = said.activity_id
          OR (said.activity_type = '${REPLY_ACTIVITY_TYPE}' AND taken.object_id = said.object_id)
        )
    )`;

/**
 * That the row `taken` is an `Undo` or a `Delete` of nothing the log holds. An
 * account's `Delete` of itself is not one.
 */
const TAKES_NOTHING_BACK = `taken.activity_type IN ('Undo', 'Delete')
  AND taken.object_id IS NOT taken.actor_id
  AND NOT EXISTS (
    SELECT 1 FROM ap_inbox AS said
    WHERE said.activity_id = taken.object_id AND said.actor_id = taken.actor_id
  )
  AND NOT EXISTS (
    SELECT 1 FROM ap_inbox AS said
    WHERE said.object_id = taken.object_id AND said.actor_id = taken.actor_id
      AND said.activity_type = '${REPLY_ACTIVITY_TYPE}'
  )`;

/** The stored comment for the note of the row `said`, unless it was held from another account. */
const HELD = `FROM comments AS held
  WHERE held.id = said.reply_key
    AND (held.migrated = 1 OR held.actor IS NULL OR held.actor = said.actor_id)`;

/** The {@link ReplyDecision} of the row `said`. */
const DECISION = `COALESCE(
  (SELECT CASE held.status WHEN 'approved' THEN 'shown' WHEN 'spam' THEN 'spam' ELSE 'waiting' END
    ${HELD}),
  said.review,
  'shown')`;

/**
 * That the row `said` is a reply that waits and has no stored comment: nothing
 * here is known to be what it answers yet, or the site stopped before it could
 * store the comment.
 */
const IS_UNDECIDED = `${IS_REPLY} AND review = 'waiting'
  AND NOT EXISTS (SELECT 1 ${HELD}) AND ${NOT_TAKEN_BACK}`;

/** The same, with the ones their author has taken back since. */
const HAS_NO_COMMENT = `${IS_REPLY} AND review = 'waiting' AND NOT EXISTS (SELECT 1 ${HELD})`;

const PUT_ACTIVITY = `
  INSERT INTO ap_inbox (
    activity_id, activity_type, actor_id, object_id, in_reply_to, reply_key, recipient,
    received_at, fetched, review, json
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (activity_id, actor_id) DO UPDATE SET
    activity_type = excluded.activity_type,
    object_id = excluded.object_id,
    in_reply_to = excluded.in_reply_to,
    reply_key = excluded.reply_key,
    recipient = excluded.recipient,
    received_at = excluded.received_at,
    fetched = excluded.fetched,
    review = excluded.review,
    json = excluded.json`;

/**
 * One activity that arrived in the inbox and was recorded rather than acted
 * on: a `Like`, an `Announce` or a `Create(Note)` reply, and the follow
 * traffic alongside them.
 *
 * The raw JSON-LD is kept beside the columns, as the log has it, because likes,
 * boosts and comments are read back out of it.
 */
export interface InboxActivity {
  /** Row id, and the order activities arrived in. */
  readonly id: number;
  /** The activity's own id, or `null` for one that arrived without one. */
  readonly activityId: string | null;
  /** The compacted ActivityStreams type name, such as `Like` or `Announce`. */
  readonly activityType: string;
  /** Who sent it. */
  readonly actorId: string;
  /** What it was about — the post that was liked, the note replied to — or `null`. */
  readonly objectId: string | null;
  /**
   * Which of this site's users it was addressed to, or `null` for one
   * delivered to the shared inbox without naming one.
   *
   * Every user is an actor, so the log records whose inbox was
   * told as well as what it was told. Derived from the log line rather than
   * from the activity, because the addressee is a fact about the delivery.
   */
  readonly recipient: string | null;
  /**
   * The object this activity answers, for a `Create` that carried an
   * `inReplyTo`, and `null` for everything else.
   *
   * Derived from {@link InboxActivity.json} by {@link replyTargetOf} rather
   * than supplied, so an index rebuilt from the inbox log holds exactly what
   * the live one holds. It is a column so a post's replies can be counted
   * without reading every activity the site was ever sent.
   */
  readonly inReplyTo: string | null;
  /** When it arrived, as an ISO 8601 instant. */
  readonly receivedAt: string;
  /**
   * Whether the site read it rather than was told it: a reply found in a
   * fediverse reply's `replies` collection, logged as the `Create`
   * nobody delivered. Only these are the site's to remove when the remote
   * server stops listing them.
   */
  readonly fetched: boolean;
  /**
   * What the review rule said about a reply or a quote. `null` for everything
   * else, and for one logged before the log kept this, which stays on the page
   * it was on.
   */
  readonly review: ReviewMark | null;
  /** The activity as compacted JSON-LD, as the log keeps it. */
  readonly json: string;
}

/**
 * An {@link InboxActivity} before the store has given it a row and the reply
 * target it derives.
 *
 * `receivedAt` is optional and defaults to now, exactly as a follower's
 * `followedAt` is: naming one is what lets the boot rebuild put the log's own
 * arrival times back rather than stamping every activity with the moment the
 * index was rebuilt.
 */
export type NewInboxActivity = Omit<
  InboxActivity,
  'id' | 'receivedAt' | 'inReplyTo' | 'recipient' | 'fetched' | 'review'
> & {
  receivedAt?: string | undefined;
  /** Delivered, unless it says otherwise. */
  fetched?: boolean | undefined;
  review?: ReviewMark | null | undefined;
  /**
   * Who it was addressed to, when the delivery said. Optional and `null` by
   * default: an activity that reached the shared inbox without naming one of
   * this site's actors is addressed to nobody in particular, and so is every
   * line of a log written when the site had one actor.
   */
  recipient?: string | null | undefined;
};

/**
 * A reply that waits and has no stored comment, without its JSON: there can be
 * thousands, each as large as the log takes.
 */
export interface UnheldReply extends Pick<
  InboxActivity,
  'id' | 'activityId' | 'activityType' | 'actorId' | 'receivedAt' | 'fetched' | 'review'
> {
  readonly objectId: string;
  readonly inReplyTo: string;
  /** Whether its author has undone or deleted it since. */
  readonly takenBack: boolean;
}

export interface InboxInteraction {
  readonly kind: 'like' | 'boost' | 'reply';
  readonly receivedAt: string;
}

export interface LatestInteraction extends InboxInteraction {
  readonly actorId: string;
  readonly about: string | null;
}

const INTERACTIONS = `
  SELECT activity_type, actor_id,
    CASE WHEN activity_type = '${REPLY_ACTIVITY_TYPE}' THEN in_reply_to ELSE object_id END AS about,
    MIN(received_at) AS received_at
  FROM ap_inbox AS said
  WHERE received_at >= ?
    AND (activity_type IN ('Like', 'Announce') OR (${IS_REPLY} AND ${DECISION} = 'shown'))
    AND ${NOT_TAKEN_BACK}
  GROUP BY activity_type,
    CASE WHEN activity_type = '${REPLY_ACTIVITY_TYPE}' THEN NULL ELSE actor_id END,
    object_id`;

export interface InteractionCount {
  readonly kind: InboxInteraction['kind'];
  readonly about: string | null;
  readonly count: number;
}

const INTERACTION_KINDS: Readonly<Record<string, InboxInteraction['kind']>> = {
  Like: 'like',
  Announce: 'boost',
  [REPLY_ACTIVITY_TYPE]: 'reply',
};

export interface AccountDelete {
  readonly actorId: string;
  readonly receivedAt: string;
}

export function isAccountDelete(
  activity: Pick<InboxActivity, 'activityType' | 'actorId' | 'objectId'>,
): boolean {
  return activity.activityType === 'Delete' && activity.objectId === activity.actorId;
}

/** What {@link InboxStore.searchInboxActivities} narrows by. Every field given must match. */
export interface InboxSearch {
  readonly id?: number | undefined;
  readonly activityId?: string | undefined;
  readonly type?: string | undefined;
  readonly actor?: string | undefined;
  readonly object?: string | undefined;
  readonly inReplyTo?: string | undefined;
  readonly recipient?: string | undefined;
  /** Received at or after this instant. */
  readonly since?: string | undefined;
  /** Received before this instant. */
  readonly until?: string | undefined;
}

const INBOX_SEARCH = `
  WHERE (:id IS NULL OR id = :id)
    AND (:activityId IS NULL OR activity_id = :activityId)
    AND (:type IS NULL OR activity_type = :type)
    AND (:actor IS NULL OR actor_id = :actor)
    AND (:object IS NULL OR object_id = :object)
    AND (:inReplyTo IS NULL OR in_reply_to = :inReplyTo)
    AND (:recipient IS NULL OR recipient = :recipient)
    AND (:since IS NULL OR received_at >= :since)
    AND (:until IS NULL OR received_at < :until)`;

export interface InboxStore {
  /** How many activities the inbound log holds. */
  countInboxActivities(): number;
  /** Logged activities, newest first, optionally one page of them. */
  listInboxActivities(options?: ListPageOptions): InboxActivity[];
  /**
   * Record an inbound activity, replacing an earlier row with the same
   * activity id and actor so a redelivered `Like` stays one like. An activity
   * that arrived without an id is always a new row: there is nothing to match
   * it against.
   *
   * An account's `Delete` of itself removes every earlier row of the account, here
   * and in {@link replaceInboxActivities}.
   */
  logInboxActivity(activity: NewInboxActivity): InboxActivity;
  /**
   * The row an activity already has, when it was delivered before: the one
   * with its id from its actor or, for an activity with no id, one with no id
   * and the same type, actor and object.
   */
  findInboxActivity(activity: NewInboxActivity): InboxActivity | undefined;
  getActivity(activityId: string, actorId: string): InboxActivity | undefined;
  /**
   * Whether this actor has undone or deleted any of these ids, each an activity's
   * or a note's. Another actor's `Undo` or `Delete` does not count.
   */
  isTakenBack(ids: readonly string[], actorId: string): boolean;
  /** Every row of one actor, in the order they arrived. */
  listActivitiesBy(actorId: string): InboxActivity[];
  accountDeletedAt(actorId: string): string | undefined;
  listAccountDeletes(): AccountDelete[];
  /** An actor's `Follow` activities that they have not undone, in the order they arrived. */
  listStandingFollows(actorId: string): InboxActivity[];
  /**
   * How many `Undo` and `Delete` activities take back nothing the log holds. An
   * account's `Delete` of itself does not count.
   */
  countUnmatchedWithdrawals(): number;
  /** The first `limit` of those, in the order they arrived. */
  listUnmatchedWithdrawals(limit: number): InboxActivity[];
  /** Forget one logged activity by its row id. Returns `false` when there was none. */
  deleteInboxActivity(id: number): boolean;
  /** Forget these logged activities by their row ids, in one transaction. */
  deleteInboxActivities(ids: Iterable<number>): void;
  /**
   * Make the inbound log index say exactly this, in one transaction, with the
   * row ids starting again from one.
   *
   * The counterpart of {@link FollowerStore.replaceFollowers} over
   * `content/_data/federation/inbox/{yyyy}-{mm}.jsonl`. The ids restart
   * because a row id is the order things arrived in and nothing else: letting
   * them climb on every boot would give the same log different ids on two
   * machines holding the same files.
   */
  replaceInboxActivities(activities: Iterable<NewInboxActivity>): void;
  /** Record that a reply or quote which waited is shown, by its note and its actor. */
  markReplyShown(noteId: string, actorId: string): void;
  /** Put these words and this mark in a row, which stays the same activity otherwise. */
  replaceActivityJson(id: number, json: string, review: ReviewMark | null): void;
  /** The `Create` of each of these notes that nobody took back, in the order they arrived. */
  listStandingNotes(noteIds: readonly string[]): InboxActivity[];
  /** Where each of these rows that is a reply or a reviewed quote stands, by row id. */
  replyDecisions(ids: readonly number[]): Map<number, ReplyDecision>;
  /**
   * One actor's replies that are shown from the log and not taken back, the
   * ones the review rule showed first.
   */
  listShownRepliesBy(actorId: string): InboxActivity[];
  /**
   * The replies to these objects that wait and have no stored comment, in the
   * order they arrived.
   */
  listUndecidedRepliesTo(objectIds: readonly string[]): InboxActivity[];
  /** How many replies wait with no stored comment, the ones taken back included. */
  countUnheldReplies(): number;
  /** Those replies, in the order they arrived. */
  listUnheldReplies(): UnheldReply[];
  /** Whether an account follows a user here, has an activity in the log or has a stored comment. */
  isKnownActor(actorId: string): boolean;
  /** Every object that such a reply answers. */
  listUndecidedTargets(): string[];
  /** The logged activities that match, newest first, one page of them. */
  searchInboxActivities(search: InboxSearch, page?: ListPageOptions): Page<InboxActivity>;
  /**
   * Every logged reply the review rule did not hold back, newest first,
   * optionally one page of them. One a moderator approved is a stored comment.
   */
  listReplies(options?: ListPageOptions): InboxActivity[];
  /** One object's replies, newest first, optionally one page of them. */
  listRepliesTo(objectId: string, options?: ListPageOptions): InboxActivity[];
  /**
   * Every logged activity that names one of these objects — as what it is
   * about, or as what it answers — oldest first.
   *
   * The query a conversation is built from: the likes and boosts of a post,
   * the replies to it, and the `Delete` or `Undo` that takes one of those
   * back, all name an object this side already knows the id of. Both columns
   * are read because a `Create` is *about* the note it carries and only
   * `in_reply_to` says which post that note answers.
   *
   * Oldest first, because that is the order a thread reads in; a caller
   * wanting the newest can reverse a page it has. Naming nothing returns
   * nothing rather than everything.
   */
  listActivitiesAbout(objectIds: readonly string[]): InboxActivity[];

  /** The logged replies whose note's id has this `/replies/` key. */
  listRepliesByKey(key: string): InboxActivity[];

  listInteractionsSince(since: string): InboxInteraction[];

  listLatestInteractions(limit: number): LatestInteraction[];

  countInteractionsSince(since: string): InteractionCount[];
}

export function openInboxStore(
  db: DatabaseSync,
  written: (change: ConversationWrite) => void,
  clock: Clock,
): InboxStore {
  const statements = {
    clearInboxActivities: db.prepare('DELETE FROM ap_inbox'),
    resetInboxSequence: db.prepare("DELETE FROM sqlite_sequence WHERE name = 'ap_inbox'"),
    countInboxActivities: db.prepare('SELECT COUNT(*) AS count FROM ap_inbox'),
    deleteInboxActivity: db.prepare('DELETE FROM ap_inbox WHERE id = ? RETURNING *'),
    loggedUnderId: db.prepare('SELECT * FROM ap_inbox WHERE activity_id = ? AND actor_id = ?'),
    loggedWithoutId: db.prepare(`
      SELECT * FROM ap_inbox
      WHERE activity_id IS NULL AND actor_id = ? AND activity_type = ? AND object_id IS ?
        AND (object_id IS NOT NULL OR json = ?)
      ORDER BY id LIMIT 1
    `),
    markReplyShown: db.prepare(`
      UPDATE ap_inbox SET review = 'shown'
      WHERE object_id = ? AND actor_id = ? AND review = 'waiting'
      RETURNING *
    `),
    replaceActivityJson: db.prepare(
      'UPDATE ap_inbox SET json = ?, review = ? WHERE id = ? RETURNING *',
    ),
    standingNotes: db.prepare(`
      SELECT * FROM ap_inbox AS said
      WHERE object_id IN (SELECT value FROM json_each(?))
        AND activity_type = '${REPLY_ACTIVITY_TYPE}' AND ${NOT_TAKEN_BACK}
      ORDER BY id
    `),
    replyDecisions: db.prepare(`
      SELECT id, ${DECISION} AS decision FROM ap_inbox AS said
      WHERE activity_type = '${REPLY_ACTIVITY_TYPE}'
        AND (in_reply_to IS NOT NULL OR review IS NOT NULL)
        AND id IN (SELECT value FROM json_each(?))
    `),
    shownRepliesBy: db.prepare(`
      SELECT * FROM ap_inbox AS said
      WHERE actor_id = ? AND ${IS_REPLY} AND review IS NOT 'waiting'
        AND NOT EXISTS (SELECT 1 ${HELD}) AND ${NOT_TAKEN_BACK}
      ORDER BY review IS NULL, id
    `),
    undecidedRepliesTo: db.prepare(`
      SELECT * FROM ap_inbox AS said
      WHERE in_reply_to IN (SELECT value FROM json_each(?)) AND ${IS_UNDECIDED}
      ORDER BY id
    `),
    countUnheldReplies: db.prepare(`
      SELECT COUNT(*) AS count FROM ap_inbox AS said WHERE ${HAS_NO_COMMENT}
    `),
    unheldReplies: db.prepare(`
      SELECT id, activity_id, activity_type, actor_id, object_id, in_reply_to, received_at,
        fetched, review, NOT (${NOT_TAKEN_BACK}) AS taken_back
      FROM ap_inbox AS said WHERE ${HAS_NO_COMMENT} ORDER BY id
    `),
    knownActor: db.prepare(`
      SELECT 1 FROM followers WHERE actor_id = :actor
      UNION ALL SELECT 1 FROM ap_inbox WHERE actor_id = :actor
      UNION ALL SELECT 1 FROM comments WHERE actor = :actor
      LIMIT 1
    `),
    // The unary plus keeps SQLite off the actor_id index, because a relay can have
    // very many rows. It uses the object_id index.
    takenBack: db.prepare(`
      SELECT 1 FROM ap_inbox
      WHERE object_id IN (SELECT value FROM json_each(?)) AND +actor_id = ?
        AND activity_type IN ('Undo', 'Delete')
      LIMIT 1
    `),
    activitiesBy: db.prepare('SELECT * FROM ap_inbox WHERE actor_id = ? ORDER BY id'),
    clearActivitiesBy: db.prepare('DELETE FROM ap_inbox WHERE actor_id = ?'),
    accountDeletedAt: db.prepare(`
      SELECT received_at FROM ap_inbox
      WHERE object_id = ? AND actor_id = object_id AND activity_type = 'Delete'
    `),
    // SQLite uses the partial index `ap_inbox_withdrawals` only when the query
    // repeats the index's condition exactly.
    accountDeletes: db.prepare(`
      SELECT actor_id, received_at FROM ap_inbox
      WHERE activity_type IN ('Undo', 'Delete') AND activity_type = 'Delete'
        AND object_id = actor_id
    `),
    standingFollows: db.prepare(`
      SELECT * FROM ap_inbox AS said
      WHERE actor_id = ? AND activity_type = 'Follow' AND ${NOT_TAKEN_BACK}
      ORDER BY id
    `),
    countUnmatchedWithdrawals: db.prepare(`
      SELECT COUNT(*) AS count FROM ap_inbox AS taken WHERE ${TAKES_NOTHING_BACK}
    `),
    unmatchedWithdrawals: db.prepare(`
      SELECT * FROM ap_inbox AS taken WHERE ${TAKES_NOTHING_BACK} ORDER BY id LIMIT ?
    `),
    undecidedTargets: db.prepare(`
      SELECT DISTINCT in_reply_to FROM ap_inbox AS said WHERE ${IS_UNDECIDED}
    `),
    listInboxActivities: db.prepare(`
      SELECT * FROM ap_inbox
      ORDER BY received_at DESC, id DESC
      LIMIT ? OFFSET ?
    `),
    logInboxActivity: db.prepare(`${PUT_ACTIVITY} RETURNING *`),
    // No RETURNING: a rebuild reads none of the rows back, and they slow it down.
    indexInboxActivity: db.prepare(PUT_ACTIVITY),
    searchInboxActivities: db.prepare(`
      SELECT * FROM ap_inbox ${INBOX_SEARCH}
      ORDER BY received_at DESC, id DESC
      LIMIT :limit OFFSET :offset
    `),
    countInboxSearch: db.prepare(`SELECT COUNT(*) AS count FROM ap_inbox ${INBOX_SEARCH}`),
    listReplies: db.prepare(`
      SELECT * FROM ap_inbox WHERE ${IS_REPLY} AND review IS NOT 'waiting'
      ORDER BY received_at DESC, id DESC
      LIMIT ? OFFSET ?
    `),
    listRepliesTo: db.prepare(`
      SELECT * FROM ap_inbox WHERE ${IS_REPLY} AND in_reply_to = ?
      ORDER BY received_at DESC, id DESC
      LIMIT ? OFFSET ?
    `),

    repliesByKey: db.prepare(`
      SELECT * FROM ap_inbox WHERE ${IS_REPLY} AND reply_key = ? ORDER BY received_at, id
    `),
    interactionsSince: db.prepare(`${INTERACTIONS} ORDER BY received_at`),
    latestInteractions: db.prepare(`${INTERACTIONS} ORDER BY received_at DESC LIMIT ?`),
    interactionCounts: db.prepare(`
      SELECT activity_type, about, COUNT(*) AS count FROM (${INTERACTIONS})
      GROUP BY activity_type, about
    `),
  };
  return {
    countInboxActivities() {
      return readCount(statements.countInboxActivities);
    },

    listInboxActivities(options = {}) {
      return allRows(
        statements.listInboxActivities,
        toInboxActivity,
        options.limit ?? NO_LIMIT,
        options.offset ?? 0,
      );
    },

    logInboxActivity(activity) {
      if (isAccountDelete(activity)) {
        const cleared = allRows(statements.activitiesBy, toInboxActivity, activity.actorId);
        statements.clearActivitiesBy.run(activity.actorId);
        for (const row of cleared) written(activityWrite(row));
      }
      const logged = getRow(
        statements.logInboxActivity,
        toInboxActivity,
        activity.activityId,
        activity.activityType,
        activity.actorId,
        activity.objectId,
        // Derived here rather than passed in, so the column cannot say
        // something the stored activity does not.
        replyTargetOf(activity.json),
        replyKeyOf(activity),
        activity.recipient ?? null,
        activity.receivedAt ?? clock().toISOString(),
        activity.fetched === true ? 1 : 0,
        activity.review ?? null,
        activity.json,
      );
      if (logged === undefined) {
        throw new Error(`The activity "${activity.activityType}" was not written to the log.`);
      }
      written(activityWrite(logged));
      return logged;
    },

    findInboxActivity({ activityId, activityType, actorId, objectId, json }) {
      return activityId === null
        ? getRow(statements.loggedWithoutId, toInboxActivity, actorId, activityType, objectId, json)
        : getRow(statements.loggedUnderId, toInboxActivity, activityId, actorId);
    },

    getActivity(activityId, actorId) {
      return getRow(statements.loggedUnderId, toInboxActivity, activityId, actorId);
    },

    isTakenBack(ids, actorId) {
      return statements.takenBack.get(JSON.stringify(ids), actorId) !== undefined;
    },

    listActivitiesBy(actorId) {
      return allRows(statements.activitiesBy, toInboxActivity, actorId);
    },

    accountDeletedAt(actorId) {
      return getRow(statements.accountDeletedAt, (row) => String(row['received_at']), actorId);
    },

    listAccountDeletes() {
      return allRows(statements.accountDeletes, (row) => ({
        actorId: String(row['actor_id']),
        receivedAt: String(row['received_at']),
      }));
    },

    listStandingFollows(actorId) {
      return allRows(statements.standingFollows, toInboxActivity, actorId);
    },

    countUnmatchedWithdrawals() {
      return readCount(statements.countUnmatchedWithdrawals);
    },

    listUnmatchedWithdrawals(limit) {
      return allRows(statements.unmatchedWithdrawals, toInboxActivity, limit);
    },

    markReplyShown(noteId, actorId) {
      for (const changed of allRows(statements.markReplyShown, toInboxActivity, noteId, actorId)) {
        written(activityWrite(changed));
      }
    },

    replaceActivityJson(id, json, review) {
      const changed = getRow(statements.replaceActivityJson, toInboxActivity, json, review, id);
      if (changed !== undefined) written(activityWrite(changed));
    },

    listStandingNotes(noteIds) {
      return allRows(statements.standingNotes, toInboxActivity, JSON.stringify(noteIds));
    },

    replyDecisions(ids) {
      return new Map(
        allRows(
          statements.replyDecisions,
          (row) => [Number(row['id']), String(row['decision']) as ReplyDecision] as const,
          JSON.stringify(ids),
        ),
      );
    },

    listShownRepliesBy(actorId) {
      return allRows(statements.shownRepliesBy, toInboxActivity, actorId);
    },

    listUndecidedRepliesTo(objectIds) {
      return allRows(statements.undecidedRepliesTo, toInboxActivity, JSON.stringify(objectIds));
    },

    countUnheldReplies() {
      return readCount(statements.countUnheldReplies);
    },

    listUnheldReplies() {
      return allRows(statements.unheldReplies, toUnheldReply);
    },

    isKnownActor(actorId) {
      return statements.knownActor.get({ actor: actorId }) !== undefined;
    },

    listUndecidedTargets() {
      return allRows(statements.undecidedTargets, (row) => String(row['in_reply_to']));
    },

    deleteInboxActivity(id) {
      const deleted = getRow(statements.deleteInboxActivity, toInboxActivity, id);
      if (deleted === undefined) return false;
      written(activityWrite(deleted));
      return true;
    },

    deleteInboxActivities(ids) {
      const changes: ConversationWrite[] = [];
      inTransaction(db, () => {
        for (const id of ids) {
          const deleted = getRow(statements.deleteInboxActivity, toInboxActivity, id);
          if (deleted !== undefined) changes.push(activityWrite(deleted));
        }
      });
      for (const change of changes) written(change);
    },

    replaceInboxActivities(activities) {
      inTransaction(db, () => {
        statements.clearInboxActivities.run();
        // The AUTOINCREMENT high-water mark goes with the rows, so the same
        // log always produces the same ids however many times it is rebuilt.
        statements.resetInboxSequence.run();
        for (const activity of activities) {
          if (isAccountDelete(activity)) statements.clearActivitiesBy.run(activity.actorId);
          statements.indexInboxActivity.run(
            activity.activityId,
            activity.activityType,
            activity.actorId,
            activity.objectId,
            replyTargetOf(activity.json),
            replyKeyOf(activity),
            activity.recipient ?? null,
            activity.receivedAt ?? clock().toISOString(),
            activity.fetched === true ? 1 : 0,
            activity.review ?? null,
            activity.json,
          );
        }
      });
    },

    searchInboxActivities(search, page = {}) {
      const filter = {
        id: search.id ?? null,
        activityId: search.activityId ?? null,
        type: search.type ?? null,
        actor: search.actor ?? null,
        object: search.object ?? null,
        inReplyTo: search.inReplyTo ?? null,
        recipient: search.recipient ?? null,
        since: search.since ?? null,
        until: search.until ?? null,
      };
      return {
        total: Number(statements.countInboxSearch.get(filter)?.['count'] ?? 0),
        items: statements.searchInboxActivities
          .all({ ...filter, limit: page.limit ?? NO_LIMIT, offset: page.offset ?? 0 })
          .map(toInboxActivity),
      };
    },

    listReplies(options = {}) {
      return allRows(
        statements.listReplies,
        toInboxActivity,
        options.limit ?? NO_LIMIT,
        options.offset ?? 0,
      );
    },

    listRepliesTo(objectId, options = {}) {
      return allRows(
        statements.listRepliesTo,
        toInboxActivity,
        objectId,
        options.limit ?? NO_LIMIT,
        options.offset ?? 0,
      );
    },

    listActivitiesAbout(objectIds) {
      if (objectIds.length === 0) return [];

      // Prepared here rather than beside the others because the number of
      // placeholders is the number of ids: a conversation asks about the post,
      // then about the notes that answered it, and neither count is known when
      // the statements are built.
      const placeholders = objectIds.map(() => '?').join(', ');
      return allRows(
        db.prepare(
          `SELECT * FROM ap_inbox
           WHERE object_id IN (${placeholders}) OR in_reply_to IN (${placeholders})
           ORDER BY id ASC`,
        ),
        toInboxActivity,
        ...objectIds,
        ...objectIds,
      );
    },

    listRepliesByKey(key) {
      return allRows(statements.repliesByKey, toInboxActivity, key);
    },

    listInteractionsSince(since) {
      return allRows(
        statements.interactionsSince,
        (row) => {
          const kind = INTERACTION_KINDS[String(row['activity_type'])];
          return kind === undefined ? [] : [{ kind, receivedAt: String(row['received_at']) }];
        },
        since,
      ).flat();
    },

    listLatestInteractions(limit) {
      return allRows(
        statements.latestInteractions,
        (row) => {
          const kind = INTERACTION_KINDS[String(row['activity_type'])];
          return kind === undefined
            ? []
            : [
                {
                  kind,
                  actorId: String(row['actor_id']),
                  about: nullableText(row['about']),
                  receivedAt: String(row['received_at']),
                },
              ];
        },
        '',
        limit,
      ).flat();
    },

    countInteractionsSince(since) {
      return allRows(
        statements.interactionCounts,
        (row) => {
          const kind = INTERACTION_KINDS[String(row['activity_type'])];
          return kind === undefined
            ? []
            : [{ kind, about: nullableText(row['about']), count: Number(row['count']) }];
        },
        since,
      ).flat();
    },
  };
}

function toInboxActivity(row: Row): InboxActivity {
  return {
    id: Number(row['id']),
    activityId: nullableText(row['activity_id']),
    activityType: String(row['activity_type']),
    actorId: String(row['actor_id']),
    objectId: nullableText(row['object_id']),
    inReplyTo: nullableText(row['in_reply_to']),
    recipient: nullableText(row['recipient']),
    receivedAt: String(row['received_at']),
    fetched: Number(row['fetched']) === 1,
    review: reviewMark(row['review']),
    json: String(row['json']),
  };
}

function toUnheldReply(row: Row): UnheldReply {
  return {
    id: Number(row['id']),
    activityId: nullableText(row['activity_id']),
    activityType: String(row['activity_type']),
    actorId: String(row['actor_id']),
    objectId: String(row['object_id']),
    inReplyTo: String(row['in_reply_to']),
    receivedAt: String(row['received_at']),
    fetched: Number(row['fetched']) === 1,
    review: reviewMark(row['review']),
    takenBack: Number(row['taken_back']) === 1,
  };
}

/** A stored mark. A word this version does not know waits. */
export function reviewMark(value: unknown): ReviewMark | null {
  if (value === undefined || value === null) return null;
  return value === 'shown' ? 'shown' : 'waiting';
}

/** What {@link ConversationEvents.onConversationWrite} hears about one logged activity. */
function activityWrite(activity: InboxActivity): ConversationWrite {
  return {
    kind: 'activity',
    about: [activity.objectId, activity.inReplyTo].filter((id) => id !== null),
  };
}

/** The `/replies/` key of a logged reply's or quote's note, or `null` for anything else. */
export function replyKeyOf(activity: Parameters<typeof replyIdOf>[0]): string | null {
  const id = replyIdOf(activity);
  return id === null ? null : repliesKey(id);
}
