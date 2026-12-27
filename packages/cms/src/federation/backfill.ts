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
import { fitToLog } from './activity-size.ts';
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
 * {@link BACKFILL_PAGES} pages of it. {@link BACKFILL_COLLECTION_NOTES},
 * {@link BACKFILL_THREAD_NOTES} and {@link BACKFILL_SWEEP_NOTES} limit the notes.
 * Nothing runs while a page is served.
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

/** How many of the notes one collection lists are read in one turn of its thread. */
export const BACKFILL_COLLECTION_NOTES = 100;

/**
 * How many notes of one thread a sweep reads. Each reply whose collection is read
 * counts, and so does each listed note. Below {@link BACKFILL_SWEEP_NOTES}, so that
 * a busy thread leaves room for the next.
 */
export const BACKFILL_THREAD_NOTES = 150;

/** How many notes one sweep reads across all threads. */
export const BACKFILL_SWEEP_NOTES = 200;

/** The least that reading a reply's collection takes: the reply and one note it lists. */
const NOTES_FOR_ONE_REPLY = 2;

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
  /** Set when this is the copy the collection embeds, and the note's own URL was not read. */
  readonly embedded?: boolean | undefined;
}

/** What reading one note's `replies` collection came to. */
export type RepliesRead =
  /** Its server answered 410. */
  | { readonly kind: 'gone' }
  /** Its server answered 404. */
  | { readonly kind: 'notFound' }
  /** Nothing could be learned, so nothing is concluded. */
  | { readonly kind: 'failed'; readonly reason: string }
  | {
      readonly kind: 'read';
      /** Every id the pages read listed, whether or not it was read. */
      readonly listed: ReadonlySet<string>;
      /** The listed ids whose own server answered 410. */
      readonly gone: ReadonlySet<string>;
      /** The listed ids whose own server answered 404. */
      readonly notFound: ReadonlySet<string>;
      /** How many of the listed notes were read or requested. */
      readonly asked: number;
      /** The listed id to continue after next time, when some were left unread. */
      readonly resumeAfter?: string | undefined;
      /** The listed replies to the note that are public and could be read. */
      readonly notes: readonly FetchedNote[];
      /**
       * Whether the whole collection was read, which is the only time a reply
       * it does not list is known to be dropped. A note that publishes no
       * collection says nothing either way, and neither does a collection that
       * lists nothing without saying that it is empty.
       */
      readonly complete: boolean;
    };

type FetchedReply = Pick<FetchedNote, 'id' | 'actorId'>;

/** Which of a collection's listed notes to read. */
export interface RepliesWindow {
  readonly limit: number;
  /** Start after this listed note. Start at the first when it is absent or not listed. */
  readonly after?: string | undefined;
}

/** Read one note's replies. */
export type RepliesLoader = (
  noteId: string,
  signal: AbortSignal,
  window: RepliesWindow,
) => Promise<RepliesRead>;

/** How many posts the sweep asks the index for at a time, newest first. */
const POSTS_PAGE = 50;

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
  return async (noteId, signal, { limit, after }) => {
    const context = await contextOf();
    const site = new URL(context.data.config.baseUrl).origin;
    const ends = AbortSignal.any([signal, AbortSignal.timeout(BACKFILL_TIMEOUT_MS)]);
    const signed = await siteLoaders(context, ends);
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
      const status = statusOf(thrown);
      if (status === 410) return { kind: 'gone' };
      if (status === 404) return { kind: 'notFound' };
      return { kind: 'failed', reason: messageOf(thrown) };
    }

    let collection: Collection | null;
    try {
      collection = await note.getReplies(loaders);
    } catch (thrown) {
      return { kind: 'failed', reason: messageOf(thrown) };
    }
    if (collection === null) {
      return {
        kind: 'read',
        listed: new Set(),
        gone: new Set(),
        notFound: new Set(),
        asked: 0,
        notes: [],
        complete: false,
      };
    }

    const pages: Collection[] = [];
    let count = collection.totalItems;
    let current = collection;
    let readToEnd = false;

    for (;;) {
      // A collection lists its items itself or pages them from `first`.
      if (current instanceof CollectionPage || current.itemIds.length > 0) pages.push(current);

      const following = current instanceof CollectionPage ? current.nextId : current.firstId;
      if (following === null) {
        readToEnd = true;
        break;
      }
      if (pages.length >= BACKFILL_PAGES) break;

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
      count ??= current.totalItems;
    }

    const listed = new Set(pages.flatMap((page) => page.itemIds.map((id) => id.href)));
    const elsewhere = [...listed].filter((id) => new URL(id).origin !== site);
    const start = after === undefined ? 0 : elsewhere.indexOf(after) + 1;
    const window = elsewhere.slice(start, start + limit);
    const wanted = new Set(window);
    const asked = new Set<string>();
    const gone = new Set<string>();
    const notFound = new Set<string>();
    const itemLoader: DocumentLoader = async (url, options) => {
      if (!wanted.has(url) || asked.has(url) || ends.aborted)
        throw new Error(`${url} is not read now`);
      asked.add(url);
      try {
        return await documentLoader(url, options);
      } catch (thrown) {
        const status = statusOf(thrown);
        if (status === 410) gone.add(url);
        if (status === 404) notFound.add(url);
        throw thrown;
      }
    };

    const notes: FetchedNote[] = [];
    for (const page of pages) {
      const items = page.getItems({ ...loaders, documentLoader: itemLoader, suppressError: true });
      for await (const item of items) {
        const id = item.id?.href;
        if (id === undefined || !wanted.delete(id)) continue;
        const embedded = !asked.has(id);
        asked.add(id);
        const reply = await replyOf(item, noteId, loaders.contextLoader);
        if (reply !== undefined) notes.push({ ...reply, embedded });
      }
    }

    // An empty collection is trusted when it gives a count of 0, or gives no count
    // but has a page. Otherwise its server may only have stopped listing the
    // replies.
    const saysEmpty = count === 0 || (count === null && pages.length > 0);
    const last = ends.aborted ? ([...asked].at(-1) ?? after) : window.at(-1);
    const isAtEnd = last !== undefined && last === elsewhere.at(-1);
    return {
      kind: 'read',
      listed,
      gone,
      notFound,
      asked: asked.size,
      notes,
      complete: readToEnd && (listed.size > 0 || saysEmpty),
      resumeAfter: isAtEnd || elsewhere.length === 0 ? undefined : last,
    };
  };
}

function statusOf(thrown: unknown): number | undefined {
  return thrown instanceof FetchError ? thrown.response?.status : undefined;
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

/** Where the service reports a thread it could not read, or could not read all of. */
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
  readonly review?: Pick<ReplyReview, 'decide' | 'received' | 'edited' | 'deleted'> | undefined;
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

  /**
   * Where a limit stopped the last read. By permalink, the reply to start the
   * thread from. By note id, the listed note to continue after. A restart forgets
   * both and starts from the first again.
   */
  const nextInThread = new Map<string, string>();
  const nextInCollection = new Map<string, string>();

  /**
   * The turn of its thread in which a note was first not found, by note id, or first
   * not listed by a collection read to its end, by {@link listingOf}. Either can be a
   * fault of the server, so it counts when the next answer, in a later turn, is the
   * same. A read that fails is no answer, and neither is a copy that a collection
   * embeds.
   */
  const notFoundIn = new Map<string, number>();
  const unlistedIn = new Map<string, number>();
  let turn = 0;

  function isSaidAgain(firstIn: Map<string, number>, key: string): boolean {
    const first = firstIn.get(key) ?? turn;
    firstIn.set(key, first);
    return first < turn;
  }

  /** One note in the collection of one parent. Another parent's says nothing about it. */
  function listingOf(parentId: string, noteId: string): string {
    return `${parentId} ${noteId}`;
  }

  async function sweepOnce(): Promise<void> {
    const { signal } = untilStopped;
    const site = await settings.values(SITE);
    const due = dueThreads();
    let left = BACKFILL_SWEEP_NOTES;
    for (const [at, { permalink, post }] of due.entries()) {
      if (signal.aborted) return;
      if (left < NOTES_FOR_ONE_REPLY) {
        logger.warn(
          `The reply backfill read ${String(BACKFILL_SWEEP_NOTES - left)} notes, the most for one sweep. ` +
            `Threads left for the next sweep: ${String(due.length - at)}.`,
        );
        return;
      }
      // Stamped before reading, so a thread whose server fails is not asked
      // again on every sweep.
      admin.setState(`${BACKFILL_STATE_PREFIX}${permalink}`, config.now().toISOString());

      const shown = level(conversation.thread(post, site).replies);
      left -= await backfill(permalink, shown, Math.min(left, BACKFILL_THREAD_NOTES), signal);
    }
  }

  /**
   * The threads that are due, longest waiting first, so that a thread the last
   * sweep did not reach is not skipped again.
   */
  function dueThreads(): { permalink: string; post: Document }[] {
    const now = config.now().getTime();
    return recentPosts()
      .map((post) => {
        const { permalink } = post;
        const last = Date.parse(admin.getState(`${BACKFILL_STATE_PREFIX}${permalink}`) ?? '');
        return { permalink, post, last: Number.isNaN(last) ? -Infinity : last };
      })
      .filter(({ last }) => now - last >= BACKFILL_INTERVAL_MS)
      .sort((left, right) => (left.last === right.last ? 0 : left.last - right.last));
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

  async function read(noteId: string, limit: number, signal: AbortSignal): Promise<RepliesRead> {
    try {
      return await load(noteId, signal, { limit, after: nextInCollection.get(noteId) });
    } catch (thrown) {
      return { kind: 'failed', reason: messageOf(thrown) };
    }
  }

  /** Read at most `limit` notes of a thread. Returns how many were read. */
  async function backfill(
    permalink: string,
    shown: readonly { id: string; depth: number }[],
    limit: number,
    signal: AbortSignal,
  ): Promise<number> {
    const first = Math.max(
      0,
      shown.findIndex(({ id }) => id === nextInThread.get(permalink)),
    );
    const queue = [...shown.slice(first), ...shown.slice(0, first)];
    nextInThread.delete(permalink);
    turn += 1;
    let used = 0;
    for (let parent = queue.shift(); parent !== undefined; parent = queue.shift()) {
      if (limit - used < NOTES_FOR_ONE_REPLY) {
        nextInThread.set(permalink, parent.id);
        logger.warn(
          `Read ${String(used)} notes of the thread at ${permalink}, the most for now. ` +
            `The rest is for its next turn.`,
        );
        break;
      }
      const room = Math.min(limit - used - 1, BACKFILL_COLLECTION_NOTES);
      const found = await read(parent.id, room, signal);
      if (signal.aborted) return used;
      used += 1 + (found.kind === 'read' ? found.asked : 0);

      if (found.kind === 'failed') {
        logger.warn(
          `Could not read the replies to ${parent.id}: ${oneLineMessageOf(found.reason)}`,
        );
        continue;
      }
      if (found.kind !== 'read') {
        const isRepeated = isSaidAgain(notFoundIn, parent.id);
        if (found.kind === 'notFound' && !isRepeated) continue;
        await remove(
          permalink,
          fetchedReplies(permalink, createsOf(parent.id), ({ origin }) => origin === parent.id),
        );
        continue;
      }

      notFoundIn.delete(parent.id);
      for (const { id, embedded } of found.notes) if (embedded !== true) notFoundIn.delete(id);
      for (const id of found.listed) unlistedIn.delete(listingOf(parent.id, id));

      if (found.resumeAfter === undefined) {
        nextInCollection.delete(parent.id);
      } else {
        nextInCollection.set(parent.id, found.resumeAfter);
        logger.warn(
          `Read ${String(found.asked)} of the ${String(found.listed.size)} replies ${parent.id} lists. ` +
            `The rest is for the next turn of its thread.`,
        );
      }

      for (const note of found.notes) {
        if (
          createsOf(note.id).some((activity) => carriesNoteOf(activity, note.actorId)) ||
          heldComment(admin, note.id) !== undefined
        ) {
          // Cut to the log's size limit, as the stored copy was, so that a long
          // note does not look edited.
          const now = isFetched(note) ? fitToLog(createOf(note)) : undefined;
          if (now !== undefined) await options.review?.edited(note.actorId, now);
          continue;
        }
        // The collection still embeds a note that its own server says is gone.
        if (note.embedded === true && notFoundIn.has(note.id)) continue;
        const logged = await appendInboxActivity(records, createOf(note), {
          fetched: true,
          receivedAt: config.now().toISOString(),
          review: options.review?.decide,
        });
        if (logged === undefined) continue;
        await options.review?.received(logged);
        options.heard?.(note.actorId);
        if (
          parent.depth < BACKFILL_DEPTH &&
          admin.replyDecisions([logged.id]).get(logged.id) === 'shown'
        ) {
          queue.push({ id: note.id, depth: parent.depth + 1 });
        }
      }

      // A collection can go on listing a note that is gone.
      await remove(
        permalink,
        fetchedRepliesTo(permalink, parent.id).filter(
          ({ id }) =>
            found.gone.has(id) ||
            (found.notFound.has(id) && isSaidAgain(notFoundIn, id)) ||
            (found.complete &&
              !found.listed.has(id) &&
              isSaidAgain(unlistedIn, listingOf(parent.id, id))),
        ),
      );
    }
    return used;
  }

  /** Whether the site has this note only because a sweep read it. */
  function isFetched({ id, actorId }: FetchedReply): boolean {
    const lines = createsOf(id).filter((activity) => activity.actorId === actorId);
    if (lines.length > 0) return lines.every(({ fetched }) => fetched);
    const held = heldComment(admin, id);
    return held?.actor === actorId && held.migrated !== true;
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
   * The replies the site has only because a sweep read them: the fetched ones in
   * `logged`, and the post's stored comments that `picks` accepts and that have no
   * log line. Such a comment remains when a removal was interrupted after its line
   * went. An imported comment is left out.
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
   * Remove fetched replies and every fetched reply below them, which would no
   * longer be shown. The log lines are removed first. If the site stops before the
   * comments are removed, the next sweep finds them by their missing lines.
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
