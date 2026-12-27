import { isDeepStrictEqual } from 'node:util';

import type { Context, DocumentLoader } from '@fedify/fedify';
import { isActor } from '@fedify/vocab';
import type { Activity, Actor, Link, Object as APObject } from '@fedify/vocab';

import { isWebUrl } from '../content/enclosure.ts';
import type { ActorProfile, AdminStore, Follower } from '../store/admin-store.ts';
import type { ResolvedConfig } from '../config.ts';
import type { NotificationTimers } from '../notifications/digest.ts';
import { systemNotificationTimers } from '../notifications/digest.ts';
import { oneLineMessageOf } from '../util/errors.ts';
import { createSerialQueue } from '../util/queue.ts';
import { withoutDirectionControls } from '../webmention/reply-context/source.ts';
import type { FederationContextData } from './federation.ts';
import { addFollower } from './records.ts';
import { siteLoaders } from './site-loaders.ts';
import type { SiteLoaders } from './site-loaders.ts';

/**
 * The names and faces of the fediverse actors the site knows.
 *
 * A follower is named from its follower record, written when it followed and
 * refreshed here together with the inbox it is delivered to. Anybody
 * else who liked, boosted, answered or quoted a post used to be named by a
 * guess at their handle from the last segment of their actor URL, and a
 * current Mastodon mints ids like `/ap/users/117132440785278319`, which hold
 * no name at all. So the actor document is read when one of their activities
 * arrives, and what it says is kept in the `actor_profiles` cache.
 *
 * Nothing here runs while a page is served. {@link ActorProfileService.capture}
 * is how the inbox asks for a profile, and it hands back nothing to wait on;
 * the sweep fetches every actor with no profile or a stale one, which is
 * the backfill of a log written before this existed, the refresh of profiles
 * that have changed, and the rebuild after the database has been deleted
 * all at once.
 */

/** How old a stored profile gets before the sweep fetches it again. */
export const PROFILE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** How long an actor whose document could not be read is left alone. */
export const PROFILE_RETRY_MS = 60 * 60 * 1000;

/** How often the sweep runs. */
export const PROFILE_SWEEP_MS = 6 * 60 * 60 * 1000;

/** The longest name kept for a remote account, and the longest username a handle is built from. */
export const MAXIMUM_NAME_LENGTH = 200;

/** An actor document as read, with its inboxes when it publishes one. */
export type FetchedActor = ActorProfile & Partial<Pick<Follower, 'inboxId' | 'sharedInboxId'>>;

export type ActorProfileLoader = (
  actorId: string,
  signal: AbortSignal,
) => Promise<FetchedActor | undefined>;

/**
 * The site's {@link ActorProfileLoader}: a GET of the actor document, signed
 * as the site's first account.
 *
 * Signed because mastodon.social, like any server in authorized fetch mode,
 * answers an unsigned request for an actor with a 401. The inbox verifies a
 * delivery's signature with a fetch signed as the recipient, which is why the
 * activity got in at all; the sweep has no recipient, and the first account is
 * the one that can be chosen without asking, as it is for a relay.
 */
export function signedProfileLoader(
  contextOf: () => Promise<Context<FederationContextData>>,
): ActorProfileLoader {
  return async (actorId, signal) => {
    const context = await contextOf();
    const loaders = await siteLoaders(context, signal);
    const found = await context.lookupObject(actorId, { ...loaders, signal });
    const actor = actorWithId(found, actorId);
    const profile = actor === undefined ? undefined : await profileFrom(actor, loaders);
    if (profile === undefined || !actor?.inboxId) return profile;
    return {
      ...profile,
      inboxId: actor.inboxId.href,
      sharedInboxId: actor.endpoints?.sharedInbox?.href ?? null,
    };
  };
}

/** Where the service reports an actor it could not read. */
export interface ActorProfileLogger {
  warn(message: string): void;
}

/** What {@link createActorProfileService} needs. */
export interface CreateActorProfileServiceOptions {
  readonly admin: AdminStore;
  readonly config: Pick<ResolvedConfig, 'now' | 'contentDir' | 'dataDir'>;
  readonly load: ActorProfileLoader;
  /** Defaults to the real interval timer. */
  readonly timers?: NotificationTimers | undefined;
  /** Defaults to `console`. */
  readonly logger?: ActorProfileLogger | undefined;
}

/** Fetches and keeps the profiles of remote actors, and the follower records of those who follow. */
export interface ActorProfileService {
  /**
   * Fetch this actor's profile in the background when the site knows nothing
   * of them: no follower record, no stored profile, no fetch already running
   * and no failure within {@link PROFILE_RETRY_MS}. Returns at once.
   */
  capture(actorId: string): void;
  /**
   * Fetch this actor again in the background because it says it changed, when
   * it follows a user of this site or has a stored profile. Returns at once.
   */
  renew(actorId: string): void;
  /**
   * Fetch every inbox actor and every follower with no profile, or one older
   * than {@link PROFILE_MAX_AGE_MS}, one at a time. Queued behind any sweep
   * already running.
   */
  sweep(): Promise<void>;
  /** Sweep now and then every {@link PROFILE_SWEEP_MS}. Safe twice. */
  start(): void;
  stop(): void;
  /** Resolve once every fetch and sweep in flight has finished. */
  settled(): Promise<void>;
}

/** Build the profile service for one site. */
export function createActorProfileService(
  options: CreateActorProfileServiceOptions,
): ActorProfileService {
  const { admin, config, load } = options;
  const timers = options.timers ?? systemNotificationTimers;
  const logger = options.logger ?? console;

  const inFlight = new Map<string, Promise<void>>();
  /** When each actor last failed to load, in milliseconds. Lost on restart, which only means one more try. */
  const failedAt = new Map<string, number>();
  const sweeps = createSerialQueue();
  let handle: unknown;
  let untilStopped = new AbortController();

  const now = (): number => config.now().getTime();

  function failedRecently(actorId: string): boolean {
    const at = failedAt.get(actorId);
    return at !== undefined && now() - at < PROFILE_RETRY_MS;
  }

  /** Fetch one profile into the cache, once at a time per actor. */
  function refresh(actorId: string): Promise<void> {
    const running = inFlight.get(actorId);
    if (running !== undefined) return running;

    const started = fetchInto(actorId, untilStopped.signal).finally(() => inFlight.delete(actorId));
    inFlight.set(actorId, started);
    return started;
  }

  async function fetchInto(actorId: string, signal: AbortSignal): Promise<void> {
    let profile: ActorProfile | undefined;
    try {
      profile = await load(actorId, signal);
    } catch (thrown) {
      if (!signal.aborted) {
        logger.warn(`Could not read the actor ${actorId}: ${oneLineMessageOf(thrown)}`);
      }
    }
    if (signal.aborted) return;
    if (profile === undefined) {
      failedAt.set(actorId, now());
      return;
    }
    failedAt.delete(actorId);
    // Keyed by the id as the activity spells it, which is the one a
    // conversation looks up.
    const read = { ...profile, actorId };
    await refreshFollowers(read);
    admin.putActorProfile({ ...read, fetchedAt: config.now().toISOString() });
  }

  function isFollower(actorId: string): boolean {
    return admin.listFollowsBy(actorId).length > 0;
  }

  async function refreshFollowers(actor: FetchedActor): Promise<void> {
    const records = { admin, contentDir: config.contentDir, dataDir: config.dataDir };
    for (const held of admin.listFollowsBy(actor.actorId)) {
      const refreshed = { ...held, ...actor };
      if (isDeepStrictEqual(refreshed, held)) continue;
      await addFollower(records, held.username, refreshed, (existing) => existing !== undefined);
    }
  }

  /** {@link refresh} for a caller that waits for nothing, so a failed save ends in the log. */
  function refreshInBackground(actorId: string): void {
    refresh(actorId).catch((thrown: unknown) => {
      logger.warn(`Could not save the profile of ${actorId}: ${oneLineMessageOf(thrown)}`);
    });
  }

  async function sweepOnce(): Promise<void> {
    const { signal } = untilStopped;
    const due = admin.listActorsToProfile(new Date(now() - PROFILE_MAX_AGE_MS).toISOString());
    for (const actorId of due) {
      if (signal.aborted) return;
      if (failedRecently(actorId)) continue;
      await refresh(actorId);
    }
  }

  return {
    capture(actorId) {
      if (inFlight.has(actorId) || failedRecently(actorId)) return;
      if (admin.getActorProfile(actorId) !== undefined) return;
      if (isFollower(actorId)) return;
      refreshInBackground(actorId);
    },

    renew(actorId) {
      if (admin.getActorProfile(actorId) === undefined && !isFollower(actorId)) return;
      refreshInBackground(actorId);
    },

    sweep() {
      return sweeps.run(sweepOnce).catch((thrown: unknown) => {
        logger.warn(`The actor profile sweep failed: ${oneLineMessageOf(thrown)}`);
      });
    },

    start() {
      if (handle !== undefined) return;
      if (untilStopped.signal.aborted) untilStopped = new AbortController();
      void this.sweep();
      handle = timers.set(() => void this.sweep(), PROFILE_SWEEP_MS);
    },

    stop() {
      if (handle !== undefined) timers.clear(handle);
      handle = undefined;
      untilStopped.abort();
    },

    async settled() {
      await sweeps.settled();
      await Promise.allSettled([...inFlight.values()]);
    },
  };
}

/**
 * What was read at an actor's URL, when it is that actor's own document. A
 * read follows redirects, so the id in the document decides whose it is.
 */
export function actorWithId(found: APObject | null, actorId: string | URL): Actor | undefined {
  if (found === null || !isActor(found) || found.id === null) return undefined;
  return found.id.href === URL.parse(actorId)?.href ? found : undefined;
}

/** The actor an activity's signature was checked for, read again for the rest of its document. */
export async function senderOf(
  activity: Activity,
  loaders: SiteLoaders,
): Promise<Actor | undefined> {
  // Taken first: once `getActor` has read a document, `actorId` is that document's id.
  const signer = activity.actorId;
  if (signer === null) return undefined;
  return actorWithId(await activity.getActor(loaders), signer);
}

/**
 * What an actor document says about how to show its actor. The one reading of
 * a profile, shared by a follow and by the profile cache, so a follower and a
 * stranger are named by the same rule.
 *
 * The handle is built from the document rather than from WebFinger: a
 * canonical one would take a round trip per actor to confirm the host, and
 * this is display data. The id is what identifies the actor, and the id is
 * what every other part of the system keys on.
 *
 * A name is one line of at most {@link MAXIMUM_NAME_LENGTH} characters, and
 * one that shows nothing is no name. A username with other characters than
 * {@link USERNAME} allows gives no handle.
 */
export async function profileFrom(
  actor: Actor,
  loaders: { documentLoader: DocumentLoader; contextLoader: DocumentLoader },
): Promise<ActorProfile | undefined> {
  if (actor.id === null) return undefined;
  const icon = await actor.getIcon({ ...loaders, suppressError: true });
  const username = actor.preferredUsername?.toString() ?? '';

  return {
    actorId: actor.id.href,
    handle: USERNAME.test(username) ? `@${username}@${actor.id.host}` : null,
    name: displayName(actor.name?.toString() ?? ''),
    iconUrl: linkHref(icon?.url ?? null) ?? actor.iconId?.href ?? null,
    url: webAddress(linkHref(actor.url)),
  };
}

/** Letters and digits of any script, and the punctuation the fediverse puts in a username. */
const USERNAME = new RegExp(`^[\\p{L}\\p{M}\\p{N}._~+-]{1,${String(MAXIMUM_NAME_LENGTH)}}$`, 'u');

function displayName(published: string): string | null {
  const line = withoutDirectionControls(published.replace(/\p{Cc}/gu, ' '));
  const name = [...line].slice(0, MAXIMUM_NAME_LENGTH).join('').trim();
  return /^\p{Cf}*$/u.test(name) ? null : name;
}

function webAddress(value: string | null): string | null {
  return value !== null && isWebUrl(value) ? value : null;
}

/** A `URL` or a `Link` as a plain href, or `null`. */
function linkHref(value: URL | Link | null): string | null {
  if (value === null) return null;
  return value instanceof URL ? value.href : (value.href?.href ?? null);
}
