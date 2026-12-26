import type { DatabaseSync } from 'node:sqlite';

import { allRows, getRow, nullableText } from './rows.ts';
import type { Row } from './rows.ts';

/**
 * How a remote actor presents itself. A conversation shows this of somebody
 * who is not a follower; for a follower it records when they were last read.
 *
 * Read out of the actor document when one of their activities arrives, and
 * kept only in the cache: a profile is somebody else's to change,
 * and it can always be fetched again.
 */
export interface ActorProfile {
  /** The actor's ActivityStreams id, which is what identifies them. */
  readonly actorId: string;
  /** `@preferredUsername@host`, or `null` when the document names no username. */
  readonly handle: string | null;
  /** The display name the actor published, or `null`. */
  readonly name: string | null;
  /** The actor's avatar, or `null`. */
  readonly iconUrl: string | null;
  /** The actor's profile page, for a human following the link, or `null`. */
  readonly url: string | null;
}

/** An {@link ActorProfile} as the cache holds it, with when it was fetched. */
export interface StoredActorProfile extends ActorProfile {
  /** When the document was read, as an ISO 8601 instant. */
  readonly fetchedAt: string;
}

export interface ProfileStore {
  /**
   * Whether a URL is an avatar a reader of this site can be shown: the picture
   * of a follower, which the admin's follower list shows, of a remote actor
   * who has done something to a post, or of the author of an approved comment
   * or webmention. The avatar proxy fetches nothing else,
   * so it cannot be pointed at an arbitrary URL.
   */
  isAvatarSource(url: string): boolean;
  /** Every URL {@link ProfileStore.isAvatarSource} answers yes for, each once. */
  listAvatarSources(): string[];
  /** The stored profile of a remote actor, or `undefined`. */
  getActorProfile(actorId: string): StoredActorProfile | undefined;
  /** Store a remote actor's profile, replacing whatever was stored for them. */
  putActorProfile(profile: StoredActorProfile): void;
  /**
   * The actors whose profiles are due, each once: every actor the inbox log
   * names and every follower whose profile is missing or was fetched before
   * `fetchedBefore`. A follow since then read the profile too, so its
   * follower is not due.
   */
  listActorsToProfile(fetchedBefore: string): string[];
}

export function openProfileStore(db: DatabaseSync): ProfileStore {
  const statements = {
    isAvatarSource: db.prepare(`
      SELECT 1 FROM followers WHERE icon_url = ?1
      UNION ALL
      SELECT 1 FROM actor_profiles
      WHERE icon_url = ?1 AND actor_id IN (SELECT actor_id FROM ap_inbox)
      UNION ALL
      SELECT 1 FROM comments WHERE author_avatar = ?1 AND status = 'approved'
      LIMIT 1
    `),
    listAvatarSources: db.prepare(`
      SELECT icon_url AS url FROM followers WHERE icon_url IS NOT NULL
      UNION
      SELECT icon_url AS url FROM actor_profiles
      WHERE icon_url IS NOT NULL AND actor_id IN (SELECT actor_id FROM ap_inbox)
      UNION
      SELECT author_avatar AS url FROM comments
      WHERE author_avatar IS NOT NULL AND status = 'approved'
    `),
    actorProfileById: db.prepare('SELECT * FROM actor_profiles WHERE actor_id = ?'),
    putActorProfile: db.prepare(`
      INSERT INTO actor_profiles (actor_id, handle, name, icon_url, url, fetched_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (actor_id) DO UPDATE SET
        handle = excluded.handle,
        name = excluded.name,
        icon_url = excluded.icon_url,
        url = excluded.url,
        fetched_at = excluded.fetched_at
    `),
    listActorsToProfile: db.prepare(`
      SELECT actor_id FROM (
        SELECT actor_id FROM ap_inbox
        WHERE actor_id NOT IN (SELECT actor_id FROM followers)
        UNION
        SELECT actor_id FROM followers WHERE followed_at < ?1
      )
      WHERE actor_id NOT IN (SELECT actor_id FROM actor_profiles WHERE fetched_at >= ?1)
      ORDER BY actor_id
    `),
  };
  return {
    isAvatarSource(url) {
      return statements.isAvatarSource.get(url) !== undefined;
    },

    listAvatarSources() {
      return allRows(statements.listAvatarSources, (row) => String(row['url']));
    },

    getActorProfile(actorId) {
      return getRow(statements.actorProfileById, toActorProfile, actorId);
    },

    putActorProfile(profile) {
      statements.putActorProfile.run(
        profile.actorId,
        profile.handle,
        profile.name,
        profile.iconUrl,
        profile.url,
        profile.fetchedAt,
      );
    },

    listActorsToProfile(fetchedBefore) {
      return allRows(
        statements.listActorsToProfile,
        (row) => String(row['actor_id']),
        fetchedBefore,
      );
    },
  };
}

function toActorProfile(row: Row): StoredActorProfile {
  return {
    actorId: String(row['actor_id']),
    handle: nullableText(row['handle']),
    name: nullableText(row['name']),
    iconUrl: nullableText(row['icon_url']),
    url: nullableText(row['url']),
    fetchedAt: String(row['fetched_at']),
  };
}
