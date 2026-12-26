import type { DatabaseSync } from 'node:sqlite';

import type { Clock } from '../util/clock.ts';

import { allRows, getRow, inTransaction, NO_LIMIT, nullableText, readCount } from './rows.ts';
import type { ListPageOptions, Row } from './rows.ts';

/**
 * A remote actor that follows this site.
 *
 * The followers are irreplaceable — an actor that followed and was forgotten
 * never hears from the site again and has no way of noticing — so
 * `content/_data/federation/followers.json` is where they are kept,
 * and this row is the index of that file, emptied and read back
 * on every boot. The display columns are a copy of what the actor said about
 * itself when it followed, so the admin can list its followers without
 * dereferencing every one of them.
 */
export interface Follower {
  /**
   * Which user is followed.
   *
   * Every user is an actor with followers of their own, so a follower is only
   * ever a follower *of somebody*: the column is what makes one person's
   * followers collection, and one person's delivery, theirs. It is the name of
   * the directory the file came from rather than anything the file says.
   */
  readonly username: string;
  /** The follower's ActivityStreams id, which is what identifies it. */
  readonly actorId: string;
  /** Where an activity addressed to this follower is delivered. */
  readonly inboxId: string;
  /**
   * The follower's instance-wide inbox, when it published one. Delivering one
   * activity to a shared inbox reaches every follower on that instance, so it
   * is what keeps a popular post from becoming a thousand POSTs.
   */
  readonly sharedInboxId: string | null;
  /** `@name@host`, as the follower's own instance spells it, or `null`. */
  readonly handle: string | null;
  /** The display name the actor published, or `null`. */
  readonly name: string | null;
  /** The actor's avatar, or `null`. */
  readonly iconUrl: string | null;
  /** The actor's profile page, for a human following the link, or `null`. */
  readonly url: string | null;
  /** When the follow arrived, as an ISO 8601 instant. */
  readonly followedAt: string;
}

/**
 * A {@link Follower} on its way in.
 *
 * `followedAt` is optional and defaults to now; naming one is what makes an
 * import — or a test — able to say when a follow really happened.
 */
export type NewFollower = Omit<Follower, 'followedAt'> & {
  followedAt?: string | undefined;
};

export interface FollowerStore {
  /**
   * How many actors follow one user, or the whole site when no user is named.
   * What a user's followers collection counts.
   */
  countFollowers(username?: string): number;
  /**
   * Followers, newest follow first, optionally one page of them.
   *
   * Newest first matches the outbox, and means the collection's first page is
   * the followers a human is most likely to be looking for. A follow that
   * arrives while somebody is walking the collection shifts the pages under
   * them by one, which is the same trade the outbox makes.
   */
  listFollowers(username?: string, options?: ListPageOptions): Follower[];
  /** One user's follower by actor id, or `undefined`. */
  getFollower(username: string, actorId: string): Follower | undefined;
  /** One actor's follower record for each user it follows. */
  listFollowsBy(actorId: string): Follower[];

  /**
   * Store a follower, replacing whatever was known about that actor. The
   * original `followedAt` is kept, because a repeat `Follow` from an actor
   * that already follows is a redelivery rather than a new follow.
   */
  putFollower(follower: NewFollower): Follower;
  /** Forget one user's follower. Returns `false` when there was nothing to forget. */
  deleteFollower(username: string, actorId: string): boolean;
  /**
   * Make the followers index say exactly this, in one transaction.
   *
   * What a rebuild from every `content/_data/federation/{username}/followers.json` calls:
   * the file is the source, so a row it does not carry is a row
   * that should not be delivered to, and replacing the lot is the only way to
   * say that. Nothing outside a rebuild should reach for it.
   */
  replaceFollowers(followers: readonly NewFollower[]): void;
}

export function openFollowerStore(db: DatabaseSync, clock: Clock): FollowerStore {
  const statements = {
    // `?1 IS NULL` is how one statement answers both questions: naming a user
    // counts theirs, naming nobody counts the site's.
    countFollowers: db.prepare(
      'SELECT COUNT(*) AS count FROM followers WHERE ?1 IS NULL OR username = ?1',
    ),
    listFollowers: db.prepare(`
      SELECT * FROM followers
      WHERE ?1 IS NULL OR username = ?1
      ORDER BY followed_at DESC, actor_id DESC
      LIMIT ?2 OFFSET ?3
    `),
    followerById: db.prepare('SELECT * FROM followers WHERE username = ? AND actor_id = ?'),
    followsByActor: db.prepare('SELECT * FROM followers WHERE actor_id = ? ORDER BY username'),

    putFollower: db.prepare(`
      INSERT INTO followers (
        username, actor_id, inbox_id, shared_inbox_id, handle, name, icon_url, url, followed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (username, actor_id) DO UPDATE SET
        inbox_id = excluded.inbox_id,
        shared_inbox_id = excluded.shared_inbox_id,
        handle = excluded.handle,
        name = excluded.name,
        icon_url = excluded.icon_url,
        url = excluded.url
    `),
    deleteFollower: db.prepare('DELETE FROM followers WHERE username = ? AND actor_id = ?'),
    clearFollowers: db.prepare('DELETE FROM followers'),
  };
  return {
    countFollowers(username) {
      return readCount(statements.countFollowers, username ?? null);
    },

    listFollowers(username, options = {}) {
      return allRows(
        statements.listFollowers,
        toFollower,
        username ?? null,
        options.limit ?? NO_LIMIT,
        options.offset ?? 0,
      );
    },

    getFollower(username, actorId) {
      return getRow(statements.followerById, toFollower, username, actorId);
    },

    listFollowsBy(actorId) {
      return allRows(statements.followsByActor, toFollower, actorId);
    },

    putFollower(follower) {
      statements.putFollower.run(
        follower.username,
        follower.actorId,
        follower.inboxId,
        follower.sharedInboxId,
        follower.handle,
        follower.name,
        follower.iconUrl,
        follower.url,
        follower.followedAt ?? clock().toISOString(),
      );
      // Read back rather than returning what was written: the upsert leaves an
      // existing `followed_at` alone, so the row is the only thing that knows
      // when the follow really began.
      const stored = getRow(
        statements.followerById,
        toFollower,
        follower.username,
        follower.actorId,
      );
      if (stored === undefined) {
        throw new Error(`The follower "${follower.actorId}" vanished between insert and read.`);
      }
      return stored;
    },

    deleteFollower(username, actorId) {
      return statements.deleteFollower.run(username, actorId).changes > 0;
    },

    replaceFollowers(followers) {
      inTransaction(db, () => {
        statements.clearFollowers.run();
        for (const follower of followers) {
          statements.putFollower.run(
            follower.username,
            follower.actorId,
            follower.inboxId,
            follower.sharedInboxId,
            follower.handle,
            follower.name,
            follower.iconUrl,
            follower.url,
            follower.followedAt ?? clock().toISOString(),
          );
        }
      });
    },
  };
}

function toFollower(row: Row): Follower {
  return {
    username: String(row['username']),
    actorId: String(row['actor_id']),
    inboxId: String(row['inbox_id']),
    sharedInboxId: nullableText(row['shared_inbox_id']),
    handle: nullableText(row['handle']),
    name: nullableText(row['name']),
    iconUrl: nullableText(row['icon_url']),
    url: nullableText(row['url']),
    followedAt: String(row['followed_at']),
  };
}
