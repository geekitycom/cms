import type { Context, DocumentLoader } from '@fedify/fedify';
import { FetchError } from '@fedify/fedify';
import {
  Article,
  Collection,
  CollectionPage,
  Note,
  Object as ActivityObject,
  Page,
  Question,
} from '@fedify/vocab';

import type { AdminStore, InboxActivity, PostComment } from '../store/admin-store.ts';
import type { ResolvedConfig } from '../config.ts';
import type { Document } from '../content/document.ts';
import { repliesKey } from '../content/guids.ts';
import type { CatalogReader } from '../content/store.ts';
import type { NotificationTimers } from '../notifications/digest.ts';
import { systemNotificationTimers } from '../notifications/digest.ts';
import { messageOf, oneLineMessageOf } from '../util/errors.ts';
import { createSerialQueue } from '../util/queue.ts';
import { heldComment, isWithheld } from '../comments/conversation.ts';
import type { ConversationReader, ThreadReply } from '../comments/conversation.ts';
import { isFederatedDocument } from '../content/served.ts';
import type { FederationContextData } from './federation.ts';
import { namesPublic, ownNoteOf } from '../store/inbox-replies.ts';
import { appendInboxActivity, removeInboxActivities } from './records.ts';
import type { FederationRecords } from './records.ts';
import type { ReplyReview } from './reply-review.ts';
import { siteLoaders } from './site-loaders.ts';
import { SITE } from '../site/namespace.ts';
import type { SettingsRegistry } from '../settings/types.ts';

/**
 * The fediverse replies nobody delivered.
 *
 * Somebody answering a fediverse reply on one of this site's posts addresses
 * the person they answer, not the site, so their reply never reaches the
 * inbox. The server the reply they answered lives on lists it in that note's
 * `replies` collection, so the site reads those collections and logs what it
 * finds as the `Create` it was never sent, marked as fetched.
 * From there it is a reply like any other: threaded, counted, given a
 * `/replies/` key and a feed, and taken back by its author's `Delete`.
 *
 * It is polling, so everything is bounded: a thread is read at most once per
 * {@link BACKFILL_INTERVAL_MS} and only while its post is younger than
 * {@link BACKFILL_MAX_AGE_MS}; a reply's collection is read only while it sits
 * at most {@link BACKFILL_DEPTH} levels below the post, and at most
 * {@link BACKFILL_PAGES} pages of it. Nothing runs while a page is served.
 */

/** How often the sweep looks for a thread that is due. */
export const BACKFILL_SWEEP_MS = 60 * 60 * 1000;

/** How long a thread is left alone after it was read. */
export const BACKFILL_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** How old a post gets before its thread is no longer read. */
export const BACKFILL_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** How far below the post a reply may sit and still have its collection read. */
export const BACKFILL_DEPTH = 4;

/** How many pages of one collection are read. */
export const BACKFILL_PAGES = 3;

/** How long reading one note and its collection may take. */
export const BACKFILL_TIMEOUT_MS = 30 * 1000;

/** Where when a thread was last read lives in {@link AdminStore.getState}, by permalink. */
export const BACKFILL_STATE_PREFIX = 'backfill.thread:';

/** One reply read out of a collection, ready to log. */
export interface FetchedNote {
  /** The note's id. */
  readonly id: string;
  /** Who wrote it, on the note's own server. */
  readonly actorId: string;
  /** The note as compacted JSON-LD. */
  readonly object: unknown;
}

/** What reading one note's `replies` collection came to. */
export type RepliesRead =
  /** The note is gone: its server answered 404 or 410. */
  | { readonly kind: 'gone' }
  /** Nothing could be learned, so nothing is concluded. */
  | { readonly kind: 'failed'; readonly reason: string }
  | {
      readonly kind: 'read';
      /** Every id the pages read listed, whether or not it could be read. */
      readonly listed: ReadonlySet<string>;
      /** The listed replies to the note that are public and could be read. */
      readonly notes: readonly FetchedNote[];
      /**
       * Whether the whole collection was read, which is the only time a reply
       * it does not list is known to be dropped. A note that publishes no
       * collection says nothing either way.
       */
      readonly complete: boolean;
    };

/** A reply the sweep found, by its note and its author. */
type FetchedReply = Pick<FetchedNote, 'id' | 'actorId'>;

/** Read one note's replies. */
export type RepliesLoader = (noteId: string, signal: AbortSignal) => Promise<RepliesRead>;

/** How many posts the sweep asks the index for at a time, newest first. */
const POSTS_PAGE = 50;

/** HTTP statuses that mean a note is gone rather than unreachable. */
const GONE = new Set([404, 410]);

/**
 * The site's {@link RepliesLoader}: the note and its collection read with
 * {@link siteLoaders}, signed as the site's first account because a server in
 * authorized fetch mode answers an unsigned request with a 401.
 *
 * A listed item is read from its own server whenever it is not on the
 * collection's (Fedify refuses to trust an embedded copy across origins), and
 * never from this site: what this site published is in the thread already.
 */
export function signedRepliesLoader(
  contextOf: () => Promise<Context<FederationContextData>>,
): RepliesLoader {
  return async (noteId, signal) => {
    const context = await contextOf();
    const site = new URL(context.data.config.baseUrl).origin;
    const signed = await siteLoaders(
      context,
      AbortSignal.any([signal, AbortSignal.timeout(BACKFILL_TIMEOUT_MS)]),
    );
    const documentLoader: DocumentLoader = (url, options) =>
      new URL(url).origin === site
        ? Promise.reject(new Error(`${url} is this site's own`))
        : signed.documentLoader(url, options);
    const loaders = { contextLoader: signed.contextLoader, documentLoader };

    let note: ActivityObject;
    try {
      const remote = await loaders.documentLoader(noteId);
      note = await ActivityObject.fromJsonLd(remote.document, {
        ...loaders,
        baseUrl: new URL(remote.documentUrl),
      });
      if (note.id?.origin !== new URL(remote.documentUrl).origin) {
        return { kind: 'failed', reason: `${noteId} names an id on another server` };
      }
    } catch (thrown) {
      if (thrown instanceof FetchError && GONE.has(thrown.response?.status ?? 0)) {
        return { kind: 'gone' };
      }
      return { kind: 'failed', reason: messageOf(thrown) };
    }

    let collection: Collection | null;
    try {
      collection = await note.getReplies(loaders);
    } catch (thrown) {
      return { kind: 'failed', reason: messageOf(thrown) };
    }
    if (collection === null) return { kind: 'read', listed: new Set(), notes: [], complete: false };

    const listed = new Set<string>();
    const notes: FetchedNote[] = [];
    let current = collection;
    let pages = 0;

    for (;;) {
      // A collection lists its items itself or pages them from `first`.
      const paged = current instanceof CollectionPage;
      if (paged || current.itemIds.length > 0) {
        pages += 1;
        for (const id of current.itemIds) listed.add(id.href);
        for await (const item of current.getItems({ ...loaders, suppressError: true })) {
          const reply = await replyOf(item, noteId, loaders.contextLoader);
          if (reply !== undefined) notes.push(reply);
        }
      }

      const following = current instanceof CollectionPage ? current.nextId : current.firstId;
      if (following === null) return { kind: 'read', listed, notes, complete: true };
      if (pages >= BACKFILL_PAGES) break;

      let loaded: Collection | null;
      try {
        loaded =
          current instanceof CollectionPage
            ? await current.getNext(loaders)
            : await current.getFirst(loaders);
      } catch {
        loaded = null;
      }
      if (loaded === null) break;
      current = loaded;
    }
    return { kind: 'read', listed, notes, complete: false };
  };
}

/**
 * A listed item as the reply it is, or `undefined`.
 *
 * It has to answer the note whose collection listed it, be written by
 * somebody on its own server, so a page cannot put words in a stranger's
 * mouth, and be public, because the site is about to republish it.
 */
async function replyOf(
  item: unknown,
  noteId: string,
  contextLoader: DocumentLoader,
): Promise<FetchedNote | undefined> {
  if (
    !(item instanceof Note) &&
    !(item instanceof Article) &&
    !(item instanceof Page) &&
    !(item instanceof Question)
  ) {
    return undefined;
  }
  const id = item.id;
  const author = item.attributionId;
  if (id === null || author === null || author.origin !== id.origin) return undefined;
  if (item.replyTargetId?.href !== noteId) return undefined;
  const audience = [...item.toIds, ...item.ccIds].map((address) => address.href);
  if (!namesPublic(audience, id.href)) return undefined;

  return {
    id: id.href,
    actorId: author.href,
    object: await item.toJsonLd({ format: 'compact', contextLoader }),
  };
}

/** Where the service reports a thread it could not read. */
export interface ReplyBackfillLogger {
  warn(message: string): void;
}

/** What {@link createReplyBackfill} needs. */
export interface CreateReplyBackfillOptions {
  readonly admin: AdminStore;
  readonly store: CatalogReader;
  readonly conversation: Pick<ConversationReader, 'thread'>;
  readonly config: Pick<ResolvedConfig, 'now' | 'contentDir' | 'dataDir'>;
  readonly settings: Pick<SettingsRegistry, 'values'>;
  readonly load: RepliesLoader;
  readonly review?: Pick<ReplyReview, 'decide' | 'received' | 'deleted'> | undefined;
  /** Told the author of every reply logged, so the thread can name them. */
  readonly heard?: ((actorId: string) => void) | undefined;
  /** Defaults to the real interval timer. */
  readonly timers?: NotificationTimers | undefined;
  /** Defaults to `console`. */
  readonly logger?: ReplyBackfillLogger | undefined;
}

/** Reads the replies collections of the fediverse replies in recent threads. */
export interface ReplyBackfill {
  /** Read every thread that is due, one at a time. Queued behind a sweep already running. */
  sweep(): Promise<void>;
  /** Sweep now and then every {@link BACKFILL_SWEEP_MS}. Safe twice. */
  start(): void;
  stop(): void;
  /** Resolve once the sweep in flight has finished. */
  settled(): Promise<void>;
}

/** Build the backfill for one site. */
export function createReplyBackfill(options: CreateReplyBackfillOptions): ReplyBackfill {
  const { admin, store, conversation, config, settings, load } = options;
  const timers = options.timers ?? systemNotificationTimers;
  const logger = options.logger ?? console;
  const records: FederationRecords = {
    admin,
    contentDir: config.contentDir,
    dataDir: config.dataDir,
  };

  const sweeps = createSerialQueue();
  let handle: unknown;
  let untilStopped = new AbortController();

  async function sweepOnce(): Promise<void> {
    const { signal } = untilStopped;
    const site = await settings.values(SITE);
    for (const post of recentPosts()) {
      if (signal.aborted) return;
      const now = config.now();
      const key = `${BACKFILL_STATE_PREFIX}${post.permalink}`;
      const last = Date.parse(admin.getState(key) ?? '');
      if (!Number.isNaN(last) && now.getTime() - last < BACKFILL_INTERVAL_MS) continue;
      // Stamped before reading, so a thread whose server fails is not asked
      // again on every sweep.
      admin.setState(key, now.toISOString());

      const shown = level(conversation.thread(post, site).replies);
      await backfill(post.permalink, shown, signal);
    }
  }

  /** The served posts younger than {@link BACKFILL_MAX_AGE_MS}, newest first. */
  function recentPosts(): Document[] {
    const now = config.now();
    const cutoff = now.getTime() - BACKFILL_MAX_AGE_MS;
    const recent: Document[] = [];
    for (let offset = 0; ; offset += POSTS_PAGE) {
      const posts = store.listAll({ type: 'post', draft: false, limit: POSTS_PAGE, offset });
      for (const post of posts) {
        const published = Date.parse(post.date ?? '');
        if (Number.isNaN(published)) continue;
        if (published < cutoff) return recent;
        if (isFederatedDocument(post, now)) recent.push(post);
      }
      if (posts.length < POSTS_PAGE) return recent;
    }
  }

  async function read(noteId: string, signal: AbortSignal): Promise<RepliesRead> {
    try {
      return await load(noteId, signal);
    } catch (thrown) {
      return { kind: 'failed', reason: messageOf(thrown) };
    }
  }

  async function backfill(
    permalink: string,
    queue: { id: string; depth: number }[],
    signal: AbortSignal,
  ): Promise<void> {
    const asked = new Set(queue.map(({ id }) => id));
    for (let parent = queue.shift(); parent !== undefined; parent = queue.shift()) {
      const found = await read(parent.id, signal);
      if (signal.aborted) return;

      if (found.kind === 'failed') {
        logger.warn(
          `Could not read the replies to ${parent.id}: ${oneLineMessageOf(found.reason)}`,
        );
        continue;
      }
      if (found.kind === 'gone') {
        await remove(
          permalink,
          fetchedReplies(permalink, createsOf(parent.id), ({ origin }) => origin === parent.id),
        );
        continue;
      }

      for (const note of found.notes) {
        if (
          createsOf(note.id).some((activity) => carriesNoteOf(activity, note.actorId)) ||
          heldComment(admin, note.id) !== undefined
        )
          continue;
        const logged = await appendInboxActivity(records, createOf(note), {
          fetched: true,
          receivedAt: config.now().toISOString(),
          review: options.review?.decide,
        });
        if (logged === undefined) continue;
        await options.review?.received(logged);
        options.heard?.(note.actorId);
        if (parent.depth < BACKFILL_DEPTH) {
          asked.add(note.id);
          queue.push({ id: note.id, depth: parent.depth + 1 });
        }
      }

      const answers = fetchedRepliesTo(permalink, parent.id);
      if (found.complete) {
        await remove(
          permalink,
          answers.filter(({ id }) => !found.listed.has(id)),
        );
      }
      // One that waits for review is asked about only here. A collection can go on
      // listing a note that is gone.
      const readable = new Set(found.notes.map(({ id }) => id));
      for (const reply of answers) {
        if (!found.listed.has(reply.id) || readable.has(reply.id) || asked.has(reply.id)) continue;
        const { kind } = await read(reply.id, signal);
        if (signal.aborted) return;
        if (kind === 'gone') await remove(permalink, [reply]);
      }
    }
  }

  /** The logged `Create` rows carrying this note, delivered or fetched. */
  function createsOf(noteId: string): InboxActivity[] {
    return admin
      .listActivitiesAbout([noteId])
      .filter((activity) => activity.activityType === 'Create' && activity.objectId === noteId);
  }

  function carriesNoteOf(activity: InboxActivity, actorId: string): boolean {
    return activity.actorId === actorId && ownNoteOf(activity.json) !== undefined;
  }

  /**
   * The replies that only the sweep knows of: those of `logged` that were fetched,
   * and the post's stored comments `picks` says yes for that have no log line,
   * because an earlier sweep took it. A delivered reply has a line that says so,
   * and an imported one is not the sweep's.
   */
  function fetchedReplies(
    permalink: string,
    logged: readonly InboxActivity[],
    picks: (comment: PostComment) => boolean,
  ): FetchedReply[] {
    const rows = logged.flatMap(({ fetched, objectId, actorId }) =>
      fetched && objectId !== null ? [{ id: objectId, actorId }] : [],
    );
    const stored = admin.listCommentsFor(permalink).flatMap((comment) => {
      const { source, kind, migrated, origin, actor } = comment;
      if (source !== 'activitypub' || kind !== 'reply' || migrated === true) return [];
      if (origin === undefined || actor === undefined || !picks(comment)) return [];
      const isLogged = createsOf(origin).some((activity) => activity.actorId === actor);
      return isLogged ? [] : [{ id: origin, actorId: actor }];
    });
    return [...rows, ...stored];
  }

  function fetchedRepliesTo(permalink: string, noteId: string): FetchedReply[] {
    const key = repliesKey(noteId);
    return fetchedReplies(
      permalink,
      admin
        .listActivitiesAbout([noteId])
        .filter(({ activityType, inReplyTo }) => activityType === 'Create' && inReplyTo === noteId),
      ({ inReplyTo }) => inReplyTo === noteId || inReplyTo === key,
    );
  }

  /**
   * Remove fetched replies and every fetched reply under them, which nothing would
   * show. The log lines go first: a stored comment left without one is found again
   * by the next sweep.
   */
  async function remove(permalink: string, replies: readonly FetchedReply[]): Promise<void> {
    const gone = new Map<string, FetchedReply>();
    let frontier = replies;
    while (frontier.length > 0) {
      const next: FetchedReply[] = [];
      for (const reply of frontier) {
        const identity = `${reply.id} ${reply.actorId}`;
        if (gone.has(identity)) continue;
        gone.set(identity, reply);
        next.push(...fetchedRepliesTo(permalink, reply.id));
      }
      frontier = next;
    }
    const removed = [...gone.values()];
    await removeInboxActivities(
      records,
      removed.flatMap(({ id, actorId }) =>
        createsOf(id).filter((activity) => activity.fetched && activity.actorId === actorId),
      ),
    );
    for (const { id, actorId } of removed) await options.review?.deleted(actorId, id);
  }

  return {
    sweep() {
      return sweeps.run(sweepOnce).catch((thrown: unknown) => {
        logger.warn(`The reply backfill failed: ${oneLineMessageOf(thrown)}`);
      });
    },

    start() {
      if (handle !== undefined) return;
      if (untilStopped.signal.aborted) untilStopped = new AbortController();
      void this.sweep();
      handle = timers.set(() => void this.sweep(), BACKFILL_SWEEP_MS);
    },

    stop() {
      if (handle !== undefined) timers.clear(handle);
      handle = undefined;
      untilStopped.abort();
    },

    async settled() {
      await sweeps.settled();
    },
  };
}

/**
 * The fediverse replies a reader sees in a thread, shallowest first, each
 * with how far below the post it sits, down to {@link BACKFILL_DEPTH}. Each is
 * named by its guid, the note's id, which for one imported from another site
 * is its origin rather than its key.
 */
function level(replies: readonly ThreadReply[]): { id: string; depth: number }[] {
  const found: { id: string; depth: number }[] = [];
  let current = replies;
  for (let depth = 1; depth <= BACKFILL_DEPTH && current.length > 0; depth += 1) {
    for (const reply of current) {
      if (!isWithheld(reply) && reply.source === 'activitypub' && reply.kind === 'reply') {
        found.push({ id: reply.guid, depth });
      }
    }
    current = current.flatMap((reply) => reply.replies);
  }
  return found;
}

/** The `Create` nobody delivered: the note, attributed to the author it names. */
function createOf(note: FetchedNote): string {
  const id = new URL(note.id);
  id.hash = 'fetched';
  return JSON.stringify({
    '@context': 'https://www.w3.org/ns/activitystreams',
    id: id.href,
    type: 'Create',
    actor: note.actorId,
    object: note.object,
  });
}
