import { setTimeout } from 'node:timers/promises';

import type { ConversationSite } from '../comments/conversation.ts';
import { CITATION_PROPERTIES, citeIn, citeOf, isBareCitation } from '../content/citation.ts';
import type { Document } from '../content/document.ts';
import { replyTarget } from '../content/post-type.ts';
import { fillCitation, withDocumentWrites, withWholeIndex } from '../content/save.ts';
import type { CatalogReader, IndexWriter } from '../content/store.ts';
import type { DocumentChange } from '../content/sync.ts';
import type { SettingsRegistry } from '../settings/types.ts';
import { SITE } from '../site/namespace.ts';
import { messageOf } from '../util/errors.ts';
import { isRecord } from '../util/guards.ts';
import type { HostLookup } from '../util/public-address.ts';
import { createSerialQueue } from '../util/queue.ts';
import { citeMapOf, filledCitation, replyContextOf } from './cited-context.ts';
import {
  CITED_PICTURE_PREFIX,
  copyCitedImage,
  copyCitedPicture,
  sweepCitedPictures,
} from './cited-picture.ts';
import type { CitedImage, CitedPictureConfig, PictureSource } from './cited-picture.ts';
import { fetchReplyContext } from './reply-context.ts';
import { knownEndpoint, OEMBED_THUMBNAIL_SIZE } from './reply-context/oembed.ts';
import type { FediverseLookup, ReplyContext } from './reply-context.ts';

export const CITED_SLUG_TIMEOUT_MS = 3_000;

const UNSAVED_READS_KEPT = 50;

/** Where the service reports a target it could not read. */
export interface ReplyContextLogger {
  warn(message: string): void;
}

/** What {@link createReplyContextService} needs. */
export interface CreateReplyContextServiceOptions {
  /** The index: which posts cite a page, and the rows a filled post replaces. */
  readonly store: CatalogReader & IndexWriter;
  /** Where the posts and the copied pictures live, and the limit a picture is held to. */
  readonly config: CitedPictureConfig;
  /** How host names are resolved before a target is fetched. */
  readonly lookup: HostLookup;
  /** How the ActivityPub object a cited page links is read. */
  readonly fediverse?: FediverseLookup | undefined;
  /** Defaults to `console`. */
  readonly logger?: ReplyContextLogger | undefined;
  /**
   * The context of a target that is a reply this site holds, read
   * from the index rather than fetched or written: a reply post answering a
   * comment cites the comment, not the post page it is on.
   */
  readonly held?: HeldReplies | undefined;
  /** Told each time a post's file is filled with what a page said. */
  readonly onFilled?: ((previous: Document, next: Document) => void) | undefined;
  /** Nothing queued starts before this resolves: the posts may not hold what they cite yet. */
  readonly startAfter?: Promise<void> | undefined;
}

export interface HeldReplies {
  readonly at: (target: string, site: ConversationSite) => ReplyContext | undefined;
  readonly settings: Pick<SettingsRegistry, 'values'>;
}

/**
 * Fills each citing post's map of the page it cites — a reply's
 * `in-reply-to`, a like's, repost's or bookmark's target — from what that
 * page says about itself. The post file is the only store: a map holding only
 * `url` is filled, and a field already in a map is never replaced.
 */
export interface ReplyContextService {
  /**
   * Consider one index change: read each page the post cites by its bare URL.
   * Returns at once: the work is queued, so a save never waits on a
   * stranger's server.
   */
  handle(change: DocumentChange): void;
  /**
   * Read every page a post cites by its bare URL, bring each video thumbnail
   * the CMS copied at YouTube's small size up to the large still, and sweep
   * the cited pictures no post names. Run when the site starts serving,
   * because a scan of an index that is already up to date reports no change.
   */
  catchUp(): void;
  /**
   * The context a new post can be named after: one known, else one fetch
   * within {@link CITED_SLUG_TIMEOUT_MS}, kept for the save to write into the
   * new post. `undefined` when the target could not be read in time.
   */
  describe(target: string): Promise<ReplyContext | undefined>;
  /**
   * The context the editor shows for a target: one known, else one read
   * now. `undefined` when the page could not be read.
   */
  readNow(target: string): Promise<ReplyContext | undefined>;
  /** The reply this site holds at a target, named with `site`. */
  held(target: string, site: ConversationSite): ReplyContext | undefined;
  /**
   * What is known of a target without reading it: the reply this site holds
   * there, a read waiting for its post's save, or a post's map of it.
   */
  known(target: string, site: ConversationSite): ReplyContext | undefined;
  /** The map a save writes for a target it cites by its bare URL, when one is known. */
  citedMap(target: string): Readonly<Record<string, unknown>> | undefined;
  /**
   * Resolve once each page the document cites by its bare URL has been read,
   * queuing the read when none is queued, and written or given up.
   */
  whenRead(document: Document): Promise<void>;
  /** Resolve once everything queued has finished, however it finished. */
  settled(): Promise<void>;
}

/** A sweep reads every document, so the changes a batch makes one after another share one. */
const SWEEP_DELAY_MS = 100;

/** Build the reply context service for one site. */
export function createReplyContextService(
  options: CreateReplyContextServiceOptions,
): ReplyContextService {
  const { store, lookup, config, fediverse, held } = options;
  const isHeld = async (target: string): Promise<boolean> =>
    held !== undefined && held.at(target, await held.settings.values(SITE)) !== undefined;
  const logger = options.logger ?? console;

  const unsaved = new Map<string, ReplyContext>();
  function remember(target: string, context: ReplyContext): void {
    unsaved.delete(target);
    unsaved.set(target, context);
    for (const oldest of unsaved.keys()) {
      if (unsaved.size <= UNSAVED_READS_KEPT) break;
      unsaved.delete(oldest);
    }
  }

  function posted(target: string): ReplyContext | undefined {
    for (const document of store.listAll()) {
      const cite = citeIn(document, target);
      if (cite !== undefined) return replyContextOf(cite);
    }
    return undefined;
  }

  const knownUnheld = (target: string): ReplyContext | undefined =>
    unsaved.get(target) ?? posted(target);

  async function writeBack(
    target: string,
    fill: (value: unknown) => Readonly<Record<string, unknown>> | undefined,
  ): Promise<number> {
    const citing = store.listAll().filter((document) => targetsOf(document).includes(target));
    for (const document of citing) {
      const written = await withDocumentWrites(config.contentDir, () =>
        fillCitation({
          contentDir: config.contentDir,
          store,
          path: document.path,
          url: target,
          fill,
        }),
      );
      if (written !== undefined) options.onFilled?.(written.previous, written.next);
    }
    return citing.length;
  }

  async function keep(target: string, context: ReplyContext): Promise<void> {
    const map = citeMapOf(target, context);
    const citing = await writeBack(target, (value) =>
      isBareCitation(value) ? filledCitation(value, map) : undefined,
    );
    if (citing > 0) unsaved.delete(target);
    else remember(target, context);
  }

  async function withImages(context: ReplyContext, images: Images): Promise<ReplyContext> {
    const { picture: source, authorPhoto } = images;
    const picture =
      source === undefined || context.picture !== undefined
        ? undefined
        : await copyCitedPicture(source, { lookup, config });
    if (source !== undefined && context.picture === undefined && picture === undefined) {
      logger.warn(`Could not copy ${source.url}, the picture of ${context.url}`);
    }
    const { author } = context;
    const photo =
      authorPhoto === undefined || author === undefined || author.photo !== undefined
        ? undefined
        : await copyCitedImage(authorPhoto, { lookup, config });
    if (authorPhoto !== undefined && author?.photo === undefined && photo === undefined) {
      logger.warn(`Could not copy ${authorPhoto}, the author's photo on ${context.url}`);
    }
    return {
      ...context,
      ...(picture === undefined ? {} : { picture }),
      ...(photo === undefined || author === undefined ? {} : { author: { ...author, photo } }),
    };
  }

  const sweep = (): Promise<void> => withWholeIndex(config.contentDir, sweepUncited);

  async function sweepUncited(): Promise<void> {
    const kept = new Set<string>();
    const contexts = [
      ...unsaved.values(),
      ...[...store.listAll(), ...store.listAll({ trashed: true })].flatMap((document) =>
        targetsOf(document).flatMap((target) => {
          const cite = citeIn(document, target);
          return cite === undefined ? [] : [replyContextOf(cite)];
        }),
      ),
    ];
    for (const context of contexts) {
      for (const src of [context.picture?.src, context.author?.photo?.src]) {
        if (src?.startsWith(CITED_PICTURE_PREFIX) === true) kept.add(src);
      }
    }
    await sweepCitedPictures(config, kept);
  }

  async function refresh(target: string): Promise<void> {
    if (await isHeld(target)) return;
    const known = knownUnheld(target);
    if (known !== undefined) {
      await keep(target, known);
      return;
    }
    const fetched = await fetchReplyContext(target, { lookup, fediverse });
    if (!fetched.ok) {
      logger.warn(`Could not read ${target} for a citation's context: ${fetched.reason}`);
      return;
    }
    const context = await withImages(fetched.context, fetched);
    if (hasNoPictureOrWords(context)) return;
    await keep(target, context);
    await sweep();
  }

  async function enlarge(target: string): Promise<void> {
    const fetched = await fetchReplyContext(target, { lookup, fediverse });
    const larger = fetched.ok ? fetched.picture?.larger : undefined;
    if (larger === undefined) return;
    const copied = await copyCitedImage(larger.url, { lookup, config, minWidth: larger.width });
    if (copied === undefined) return;
    await writeBack(target, (value) => enlargedCitation(value, copied));
  }

  async function attachImages(
    target: string,
    context: ReplyContext,
    images: Images,
  ): Promise<void> {
    const pictured = await withImages(context, images);
    if (unsaved.get(target) === context) remember(target, pictured);
    const map = citeMapOf(target, pictured);
    const photos = {
      ...(map['photo'] === undefined ? {} : { photo: map['photo'] }),
      ...(isRecord(map['author']) && map['author']['photo'] !== undefined
        ? { author: { photo: map['author']['photo'] } }
        : {}),
    };
    await writeBack(target, (value) =>
      isBareCitation(value) ? filledCitation(value, map) : filledCitation(value, photos),
    );
  }

  const work = createSerialQueue();
  function enqueue(task: () => Promise<void>): Promise<void> {
    return work
      .run(async () => {
        await options.startAfter;
        await task();
      })
      .catch((thrown: unknown) => {
        logger.warn(`A reply context failed: ${messageOf(thrown)}`);
      });
  }

  const readsNotStarted = new Map<string, Promise<void>>();
  function queueRead(target: string): Promise<void> {
    const queued = readsNotStarted.get(target);
    if (queued !== undefined) return queued;
    const read = enqueue(() => {
      readsNotStarted.delete(target);
      return refresh(target);
    });
    readsNotStarted.set(target, read);
    return read;
  }

  let sweepNotStarted = false;
  function queueSweep(): void {
    if (sweepNotStarted) return;
    sweepNotStarted = true;
    void enqueue(async () => {
      await setTimeout(SWEEP_DELAY_MS);
      sweepNotStarted = false;
      await sweep();
    });
  }

  return {
    handle(change) {
      for (const target of bareTargetsOf(change.next)) void queueRead(target);
      const after = targetsOf(change.next);
      if (targetsOf(change.previous).some((target) => !after.includes(target))) {
        queueSweep();
      }
    },

    catchUp() {
      const bare = new Set(store.listAll().flatMap(bareTargetsOf));
      for (const target of bare) void queueRead(target);
      const small = new Set(store.listAll().flatMap(smallThumbnailTargetsOf));
      for (const target of small) void enqueue(() => enlarge(target));
      queueSweep();
    },

    async describe(target) {
      if (held !== undefined) {
        const found = held.at(target, await held.settings.values(SITE));
        if (found !== undefined) return found;
      }
      const known = knownUnheld(target);
      if (known !== undefined) return known;
      const deadline = Date.now() + CITED_SLUG_TIMEOUT_MS;
      const fetched = await fetchReplyContext(target, {
        lookup,
        fediverse,
        timeoutMs: CITED_SLUG_TIMEOUT_MS,
      });
      if (!fetched.ok) return undefined;
      const { picture } = fetched;
      if (hasNoPictureOrWords(fetched.context)) {
        const timeoutMs = deadline - Date.now();
        const copied =
          picture === undefined || timeoutMs <= 0
            ? undefined
            : await copyCitedPicture(picture, { lookup, config, timeoutMs });
        if (copied === undefined) return undefined;
        const context = { ...fetched.context, picture: copied };
        remember(target, context);
        return context;
      }
      const { context } = fetched;
      remember(target, context);
      if (picture !== undefined || fetched.authorPhoto !== undefined) {
        void enqueue(() => attachImages(target, context, fetched));
      }
      return context;
    },

    async readNow(target) {
      const known = knownUnheld(target);
      if (known !== undefined) return known;
      await queueRead(target);
      return knownUnheld(target);
    },

    held(target, site) {
      return held?.at(target, site);
    },

    known(target, site) {
      return held?.at(target, site) ?? knownUnheld(target);
    },

    citedMap(target) {
      const known = knownUnheld(target);
      return known === undefined ? undefined : citeMapOf(target, known);
    },

    async whenRead(document) {
      await Promise.all(bareTargetsOf(document).map(queueRead));
    },

    settled() {
      return work.settled();
    },
  };
}

interface Images {
  readonly picture?: PictureSource | undefined;
  readonly authorPhoto?: string | undefined;
}

function hasNoPictureOrWords(context: ReplyContext): boolean {
  return (
    context.picture === undefined &&
    context.name === undefined &&
    context.text === undefined &&
    context.author === undefined &&
    context.site === undefined &&
    context.start === undefined &&
    context.location === undefined
  );
}

function targetsOf(document: Document | undefined): string[] {
  if (document === undefined) return [];
  return [...new Set(citingValues(document).map(([target]) => target))];
}

function bareTargetsOf(document: Document | undefined): string[] {
  if (document === undefined) return [];
  const bare = citingValues(document).filter(([, value]) => isBareCitation(value));
  return [...new Set(bare.map(([target]) => target))];
}

function smallThumbnailTargetsOf(document: Document): string[] {
  const small = citingValues(document).filter(
    ([target, value]) =>
      knownEndpoint(target) !== undefined && smallThumbnailOf(value) !== undefined,
  );
  return small.map(([target]) => target);
}

function smallThumbnailOf(value: unknown): Record<string, unknown> | undefined {
  const map: unknown = Array.isArray(value) && value.length === 1 ? value[0] : value;
  if (!isRecord(map) || !isRecord(map['photo'])) return undefined;
  const photo = map['photo'];
  const copied = typeof photo['url'] === 'string' && photo['url'].startsWith(CITED_PICTURE_PREFIX);
  const small =
    photo['width'] === OEMBED_THUMBNAIL_SIZE.width &&
    photo['height'] === OEMBED_THUMBNAIL_SIZE.height;
  return copied && small && photo['video'] === true ? photo : undefined;
}

function enlargedCitation(
  value: unknown,
  larger: Required<CitedImage>,
): Record<string, unknown> | undefined {
  const photo = smallThumbnailOf(value);
  if (photo === undefined) return undefined;
  const map = (Array.isArray(value) ? value[0] : value) as Record<string, unknown>;
  return {
    ...map,
    photo: { ...photo, url: larger.src, width: larger.width, height: larger.height },
  };
}

function citingValues(document: Document): [string, unknown][] {
  const answered = replyTarget(document);
  return [
    ...(answered === undefined ? [] : [[answered, document.inReplyTo] as [string, unknown]]),
    ...CITATION_PROPERTIES.flatMap((property): [string, unknown][] => {
      const value = document.extra[property];
      const url = citeOf(value)?.url;
      return url === undefined ? [] : [[url, value]];
    }),
  ];
}
