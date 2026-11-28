/**
 * Moves what a post showed from files beside it into the post itself: the
 * cited pages' contexts from `_data/replyContexts.json`, the syndication
 * copies from `_data/syndication.json` and from the Micropub properties kept
 * in `data/kept-properties.json`, and the media library's alt text. Then the
 * two content files go.
 *
 * Every write leaves `updated` alone and updates the index from the bytes
 * written, so the watcher finds nothing new and nothing is federated, pinged,
 * sent or mailed. A run that stopped half way is finished by the next one: a
 * post already holding what a file says is left as it is, and a file is
 * removed only once every post took what it held.
 */
import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';

import { readAltTexts, withLibraryAltText } from '../content/alt-text.ts';
import type { AltTextLibrary } from '../content/alt-text.ts';
import { CITATION_PROPERTIES, citationText, isBareCitation } from '../content/citation.ts';
import type { Document } from '../content/document.ts';
import { keptProperties } from '../content/kept-properties.ts';
import { PHOTO_FRONT_MATTER_KEY } from '../content/photo.ts';
import { ITEM_FRONT_MATTER_KEY } from '../content/review.ts';
import { rewriteFrontMatter, withDocumentWrites } from '../content/save.ts';
import type { CatalogReader, DocumentLookup, IndexWriter } from '../content/store.ts';
import { SYNDICATION_FRONT_MATTER_KEY } from '../content/syndicate-to.ts';
import type { WebmentionStore } from '../store/webmentions.ts';
import { messageOf } from '../util/errors.ts';
import { isNotFound } from '../util/files.ts';
import { isRecord, nonEmptyStrings } from '../util/guards.ts';
import { citeMapOf, filledCitation } from '../webmention/cited-context.ts';
import { CITED_PICTURE_PREFIX } from '../webmention/cited-picture.ts';
import type { CitedImage, CitedPicture } from '../webmention/cited-picture.ts';
import type { ReplyContext } from '../webmention/reply-context.ts';

const REPLY_CONTEXTS_FILE = '_data/replyContexts.json';
const SYNDICATION_FILE = '_data/syndication.json';

export interface SelfContainedPostsOptions {
  readonly contentDir: string;
  readonly dataDir: string;
  readonly store: CatalogReader & DocumentLookup & IndexWriter;
  readonly admin: Pick<WebmentionStore, 'recordSyndicationCopy'>;
  /** Whether the page is a reply this site holds, which a page shows before any stored context. */
  readonly isHeld: (url: string) => Promise<boolean>;
  readonly logger?: Pick<Console, 'log' | 'warn'> | undefined;
}

/** What one run moved. */
export interface SelfContainedPostsReport {
  readonly citations: number;
  readonly copies: number;
  readonly altTexts: number;
  readonly posts: number;
  readonly removed: readonly string[];
}

/** Whether a cited page's context may still be in the old file rather than in its posts. */
export function holdsOldContexts(contentDir: string): boolean {
  return existsSync(path.join(contentDir, ...REPLY_CONTEXTS_FILE.split('/')));
}

type Copies = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** Run the move once; safe to run on every start. */
export async function moveIntoSelfContainedPosts(
  options: SelfContainedPostsOptions,
): Promise<SelfContainedPostsReport> {
  const { contentDir, store, admin } = options;
  const logger = options.logger ?? console;
  const contexts = await readOld(contentDir, REPLY_CONTEXTS_FILE, parseContexts, logger);
  const copies = await readOld(contentDir, SYNDICATION_FILE, parseCopies, logger);
  const kept = keptProperties(options.dataDir);
  const library = readAltTexts(contentDir);
  const held = new Set<string>();
  for (const url of Object.keys(contexts ?? {})) {
    if (await options.isHeld(url)) held.add(url);
  }

  const report = { citations: 0, copies: 0, altTexts: 0, posts: 0 };
  let failed = false;
  const documents = [...store.listAll(), ...store.listAll({ trashed: true })];
  for (const document of documents) {
    const keptHere = kept.read(document.permalink);
    const keptCopies = nonEmptyStrings(keptHere?.[SYNDICATION_FRONT_MATTER_KEY]).filter(isWebUrl);
    const made = copies?.[document.permalink] ?? {};
    try {
      const written = await withDocumentWrites(contentDir, () =>
        rewriteFrontMatter({
          contentDir,
          store,
          path: document.path,
          keys: (current) => {
            const keys: Record<string, unknown> = {};
            const cited = citationsFilled(current, contexts ?? {}, held);
            Object.assign(keys, cited.keys);
            const listed = nonEmptyStrings(current.extra[SYNDICATION_FRONT_MATTER_KEY]);
            const all = [...new Set([...listed, ...Object.values(made), ...keptCopies])];
            if (all.length > listed.length) keys[SYNDICATION_FRONT_MATTER_KEY] = all;
            const described = altTextsFilled(current, library);
            Object.assign(keys, described.keys);
            report.citations += cited.count;
            report.copies += all.length - listed.length;
            report.altTexts += described.count;
            return keys;
          },
        }),
      );
      if (written !== undefined) report.posts += 1;
      for (const [target, copy] of Object.entries(made)) {
        admin.recordSyndicationCopy(document.slug, target, copy);
      }
      if (keptHere !== undefined && keptCopies.length > 0) {
        const { [SYNDICATION_FRONT_MATTER_KEY]: moved, ...rest } = keptHere;
        const left = nonEmptyStrings(moved).filter((value) => !isWebUrl(value));
        await kept.set(document.permalink, {
          ...rest,
          ...(left.length === 0 ? {} : { [SYNDICATION_FRONT_MATTER_KEY]: left }),
        });
      }
    } catch (error) {
      failed = true;
      logger.warn(`Could not move what ${document.path} shows into it: ${messageOf(error)}`);
    }
  }

  const removed: string[] = [];
  if (!failed) {
    for (const [file, parsed] of [
      [REPLY_CONTEXTS_FILE, contexts],
      [SYNDICATION_FILE, copies],
    ] as const) {
      if (parsed === undefined) continue;
      await rm(path.join(contentDir, ...file.split('/')), { force: true });
      removed.push(file);
    }
  }

  if (report.posts > 0 || removed.length > 0) {
    logger.log(
      `Moved ${String(report.citations)} cited page contexts, ${String(report.copies)} syndication ` +
        `copies and ${String(report.altTexts)} alt texts into ${String(report.posts)} posts` +
        (removed.length === 0 ? '.' : `, and removed ${removed.join(' and ')}.`),
    );
  }
  return { ...report, removed };
}

function citationsFilled(
  document: Document,
  contexts: Readonly<Record<string, ReplyContext>>,
  held: ReadonlySet<string>,
): { keys: Record<string, unknown>; count: number } {
  const keys: Record<string, unknown> = {};
  for (const key of ['in-reply-to', ...CITATION_PROPERTIES]) {
    const value = key === 'in-reply-to' ? document.inReplyTo : document.extra[key];
    if (!isBareCitation(value)) continue;
    const url = citationText(value).trim();
    const target = contexts[url] === undefined ? normalized(url) : url;
    const context = target === undefined ? undefined : contexts[target];
    if (target === undefined || context === undefined || held.has(target)) continue;
    const filled = filledCitation(value, citeMapOf(url, context));
    if (filled !== undefined) keys[key] = filled;
  }
  return { keys, count: Object.keys(keys).length };
}

function altTextsFilled(
  document: Document,
  library: AltTextLibrary,
): { keys: Record<string, unknown>; count: number } {
  const described = withLibraryAltText(document.extra, library);
  const keys: Record<string, unknown> = {};
  let count = 0;
  const photos = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value]);
  for (const key of [PHOTO_FRONT_MATTER_KEY, ITEM_FRONT_MATTER_KEY]) {
    const before =
      key === ITEM_FRONT_MATTER_KEY ? itemPhoto(document.extra[key]) : document.extra[key];
    const after = key === ITEM_FRONT_MATTER_KEY ? itemPhoto(described[key]) : described[key];
    const changed = photos(after).filter(
      (entry, index) => JSON.stringify(entry) !== JSON.stringify(photos(before)[index]),
    ).length;
    if (changed === 0) continue;
    keys[key] = described[key];
    count += changed;
  }
  return { keys, count };
}

function itemPhoto(item: unknown): unknown {
  return isRecord(item) ? item['photo'] : undefined;
}

async function readOld<T>(
  contentDir: string,
  file: string,
  parse: (raw: Record<string, unknown>) => T,
  logger: Pick<Console, 'warn'>,
): Promise<T | undefined> {
  const absolute = path.join(contentDir, ...file.split('/'));
  let text: string;
  try {
    text = await readFile(absolute, 'utf8');
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    logger.warn(
      `${absolute} cannot be read (${messageOf(error)}), so it is left for you to repair.`,
    );
    return undefined;
  }
  if (!isRecord(raw)) {
    logger.warn(`${absolute} is not a JSON object, so it is left for you to repair.`);
    return undefined;
  }
  return parse(raw);
}

/** The entries as the site read them before, each checked, since a person may have edited the file. */
function parseContexts(raw: Record<string, unknown>): Record<string, ReplyContext> {
  const contexts: Record<string, ReplyContext> = {};
  for (const [target, value] of Object.entries(raw)) {
    if (!isRecord(value)) continue;
    const author = isRecord(value['author']) ? value['author'] : undefined;
    const authorName = stringOf(author?.['name']);
    const photo = citedImageOf(author?.['photo']);
    const picture = citedPictureOf(value['picture']);
    const feed = isRecord(value['feed']) ? value['feed'] : undefined;
    const feedUrl = webUrlOf(feed?.['url']);
    contexts[target] = {
      url: target,
      ...optional('original', webUrlOf(value['original'])),
      ...optional('name', stringOf(value['name'])),
      ...optional('text', stringOf(value['text'])),
      ...(authorName === undefined
        ? {}
        : {
            author: {
              name: authorName,
              ...optional('url', webUrlOf(author?.['url'])),
              ...optional('handle', stringOf(author?.['handle'])),
              ...(photo === undefined ? {} : { photo }),
            },
          }),
      ...optional('published', stringOf(value['published'])),
      ...optional('site', stringOf(value['site'])),
      ...optional('start', stringOf(value['start'])),
      ...optional('location', stringOf(value['location'])),
      ...(picture === undefined ? {} : { picture }),
      ...(feedUrl === undefined
        ? {}
        : { feed: { url: feedUrl, ...optional('title', stringOf(feed?.['title'])) } }),
    };
  }
  return contexts;
}

function parseCopies(raw: Record<string, unknown>): Copies {
  const all: Record<string, Record<string, string>> = {};
  for (const [permalink, value] of Object.entries(raw)) {
    if (!isRecord(value)) continue;
    const copies: Record<string, string> = {};
    for (const [target, copy] of Object.entries(value)) {
      const href = webUrlOf(copy);
      if (href !== undefined) copies[target] = href;
    }
    if (Object.keys(copies).length > 0) all[permalink] = copies;
  }
  return all;
}

function citedPictureOf(value: unknown): CitedPicture | undefined {
  const image = citedImageOf(value);
  if (image === undefined || !isRecord(value)) return undefined;
  const { kind } = value;
  if (kind !== 'photo' && kind !== 'thumbnail') return undefined;
  return { ...image, kind, ...(value['video'] === true ? { video: true } : {}) };
}

function citedImageOf(value: unknown): CitedImage | undefined {
  if (!isRecord(value)) return undefined;
  const { src, width, height } = value;
  if (
    typeof src !== 'string' ||
    !src.startsWith(CITED_PICTURE_PREFIX) ||
    src.slice(CITED_PICTURE_PREFIX.length).includes('/') ||
    !positiveInteger(width) ||
    !positiveInteger(height)
  ) {
    return undefined;
  }
  return { src, width, height };
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function isWebUrl(value: string): boolean {
  return webUrlOf(value) !== undefined;
}

function webUrlOf(value: unknown): string | undefined {
  return typeof value === 'string' ? normalized(value) : undefined;
}

function normalized(value: string): string | undefined {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function optional<K extends string>(key: K, value: string | undefined): Partial<Record<K, string>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, string>);
}
