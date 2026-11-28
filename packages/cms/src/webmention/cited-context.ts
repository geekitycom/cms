/**
 * A cited page's context as the citing post's map holds it, and back: the one
 * place a map turns into what a theme, a feed or the federation shows, and a
 * fetch into what is written into the map.
 */
import { CITATION_PROPERTIES, citeIn, citeOf } from '../content/citation.ts';
import type { Cite, CitePhoto } from '../content/citation.ts';
import type { Document } from '../content/document.ts';
import { isRecord } from '../util/guards.ts';
import type { CitedImage } from './cited-picture.ts';
import type { ReplyContext } from './reply-context.ts';

/** What a document says about a page it cites, else what `held` knows of it. */
export function citedContextIn<T>(
  document: Pick<Document, 'inReplyTo' | 'extra'>,
  url: string,
  held?: (url: string) => T | undefined,
): ReplyContext | T | undefined {
  const cite = citeIn(document, url);
  return cite === undefined ? held?.(url) : replyContextOf(cite);
}

/** A map as the renderers read it. A photo with only its `url` shows unmeasured. */
export function replyContextOf(cite: Cite): ReplyContext {
  const { author, photo, ...said } = cite;
  const name = author?.name;
  return {
    ...said,
    ...(name === undefined
      ? {}
      : {
          author: {
            name,
            ...(author?.url === undefined ? {} : { url: author.url }),
            ...(author?.handle === undefined ? {} : { handle: author.handle }),
            ...(author?.photo === undefined ? {} : { photo: imageOf(author.photo) }),
          },
        }),
    ...(photo === undefined
      ? {}
      : {
          picture: {
            ...imageOf(photo),
            kind: photo.kind ?? 'thumbnail',
            ...(photo.video === true ? { video: true as const } : {}),
          },
        }),
  };
}

function imageOf(photo: CitePhoto): CitedImage {
  return {
    src: photo.url,
    ...(photo.width === undefined ? {} : { width: photo.width }),
    ...(photo.height === undefined ? {} : { height: photo.height }),
  };
}

/** What a fetch writes into a citing post's map for `url`. */
export function citeMapOf(url: string, context: ReplyContext): Record<string, unknown> {
  const { author, picture } = context;
  return dropUndefined({
    url,
    original: context.original,
    name: context.name,
    author:
      author === undefined
        ? undefined
        : dropUndefined({
            name: author.name,
            url: author.url,
            handle: author.handle,
            photo: author.photo === undefined ? undefined : photoMapOf(author.photo),
          }),
    site: context.site,
    published: context.published,
    text: context.text,
    photo:
      picture === undefined
        ? undefined
        : dropUndefined({
            ...photoMapOf(picture),
            kind: picture.kind,
            video: picture.video,
          }),
    feed: context.feed,
    start: context.start,
    location: context.location,
  });
}

function photoMapOf(image: CitedImage): Record<string, unknown> {
  return dropUndefined({ url: image.src, width: image.width, height: image.height });
}

/**
 * `current` with each key of `fetched` it lacks added, and an author map's
 * missing keys filled the same way: a key a person wrote is never replaced.
 * `undefined` when nothing would be added.
 */
export function filledCitation(
  current: unknown,
  fetched: Readonly<Record<string, unknown>>,
): Record<string, unknown> | undefined {
  const first: unknown = Array.isArray(current) && current.length === 1 ? current[0] : current;
  const base: Record<string, unknown> = isRecord(first)
    ? { ...first }
    : { url: typeof first === 'string' ? first : fetched['url'] };
  let added = false;
  for (const [key, value] of Object.entries(fetched)) {
    const held = base[key];
    if (held === undefined) {
      base[key] = value;
      added = true;
    } else if (key === 'author' && isRecord(held) && isRecord(value)) {
      const author = filledCitation(held, value);
      if (author !== undefined) {
        base[key] = author;
        added = true;
      }
    }
  }
  return added ? base : undefined;
}

function dropUndefined(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

/** Each copy a post cites whose original a fill named for the first time, with that original. */
export function foundOriginals(
  previous: Pick<Document, 'inReplyTo' | 'extra'>,
  next: Pick<Document, 'inReplyTo' | 'extra'>,
): [string, string][] {
  const cites = [next.inReplyTo, ...CITATION_PROPERTIES.map((key) => next.extra[key])].map(citeOf);
  return cites.flatMap((cite) => {
    const original = cite?.original;
    if (cite === undefined || original === undefined) return [];
    return citeIn(previous, cite.url)?.original === original ? [] : [[cite.url, original]];
  });
}

/** The original a document's reply target is a copy of, as its map names it. */
export function originalIn(
  document: Pick<Document, 'inReplyTo' | 'extra'>,
  url: string,
): string | undefined {
  return citeIn(document, url)?.original;
}
