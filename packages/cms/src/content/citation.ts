/**
 * What a post cites, under the mf2 property of the same name, one to a post:
 * `in-reply-to`, `like-of`, `repost-of` or `bookmark-of`. Each takes the bare
 * URL, or a map of the cited page with that URL under `url`.
 *
 * ```yaml
 * like-of: https://example.com/a-post/
 * repost-of:
 *   url: https://example.com/another-post/
 *   name: Another post
 *   author: Grace
 * ```
 *
 * The value is kept as the file wrote it ({@link CitationValue}), so a key
 * the CMS does not know survives a save; {@link citeOf} is its one typed
 * reading. `in-reply-to` is {@link Document.inReplyTo}; the others stay in
 * {@link Document.extra}, and {@link citationsOf} reads them for the theme,
 * the webmentions, the federation and Post Type Discovery.
 */
import { isRecord } from '../util/guards.ts';
import type { CitationValue, Document } from './document.ts';
import { isWebUrl } from './enclosure.ts';

export const PREVIEW_FRONT_MATTER_KEY = 'preview';

export function previewShown(extra: Readonly<Record<string, unknown>>): boolean {
  return extra[PREVIEW_FRONT_MATTER_KEY] !== false;
}

export const CITED_ALT_FRONT_MATTER_KEY = 'cited-alt';

export function citedImageAlt(document: Pick<Document, 'extra' | 'title'>): string {
  const alt = document.extra[CITED_ALT_FRONT_MATTER_KEY];
  return (typeof alt === 'string' ? alt.trim() : '') || document.title.trim();
}

export function citedHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export interface CitedPage {
  readonly name?: string;
  readonly comment?: true;
  readonly author?: { readonly name: string };
  readonly picture?: { readonly kind: string };
}

export type CitedPageReader = (url: string) => CitedPage | undefined;

export type CitedPagesNow = () => Promise<CitedPageReader>;

export function shownInFull(property: string, picture: { readonly kind: string }): boolean {
  return property === 'repost-of' && picture.kind === 'photo';
}

export function citesAnImage(context: CitedPage): boolean {
  return (
    context.picture?.kind === 'photo' && context.name === undefined && context.author === undefined
  );
}

export function citedPageName(url: string, context: CitedPage | undefined): string {
  if (context?.name !== undefined) return context.name;
  if (context?.comment === true) return 'a comment';
  if (context?.author !== undefined) return 'a post';
  const image = context !== undefined && citesAnImage(context);
  return `${image ? 'an image from' : 'a page on'} ${citedHost(url)}`;
}

export const CITATION_VERBS: Readonly<Record<CitationProperty, string>> = {
  'repost-of': 'Reposted',
  'like-of': 'Liked',
  'bookmark-of': 'Bookmarked',
};

/** The citing properties, each a front matter key, in Post Type Discovery's order. */
export const CITATION_PROPERTIES = ['repost-of', 'like-of', 'bookmark-of'] as const;

export type CitationProperty = (typeof CITATION_PROPERTIES)[number];

/** Who wrote a cited page. A bare name in the file reads as `{ name }`. */
export interface CiteAuthor {
  readonly name?: string;
  readonly url?: string;
  /** Their fediverse handle, `user@host`. */
  readonly handle?: string;
  /** Their avatar. A bare address in the file reads as `{ url }`. */
  readonly photo?: CitePhoto;
}

/**
 * A picture of a cited page, the shape of a post photo: a web address or a
 * path on this site. A fetch adds what it measured of a copy it keeps.
 */
export interface CitePhoto {
  readonly url: string;
  readonly alt?: string;
  readonly width?: number;
  readonly height?: number;
  /** `photo` when the cited page is the picture, else a `thumbnail` of it. */
  readonly kind?: 'photo' | 'thumbnail';
  /** Set when it is a video's thumbnail. */
  readonly video?: true;
}

/** The RSS feed a cited page is published in. */
export interface CiteFeed {
  readonly url: string;
  readonly title?: string;
}

/**
 * A cited page as the citing post describes it. Every field but `url` is
 * absent when the file gives none, or gives one of the wrong shape.
 */
export interface Cite {
  /** An absolute `http` or `https` URL. */
  readonly url: string;
  /** The page `url` is a copy of, when the copy names it and it names the copy back. */
  readonly original?: string;
  readonly name?: string;
  readonly author?: CiteAuthor;
  /** The site it is on. */
  readonly site?: string;
  /** When it was published, ISO 8601. */
  readonly published?: string;
  /** A short excerpt of what it says. */
  readonly text?: string;
  readonly photo?: CitePhoto;
  readonly feed?: CiteFeed;
  /** When a cited event starts. */
  readonly start?: string;
  /** Where a cited event takes place. */
  readonly location?: string;
}

/** One page a post cites, and how. */
export interface Citation extends Cite {
  readonly property: CitationProperty;
}

/**
 * The citations a post's front matter makes, in {@link CITATION_PROPERTIES}
 * order. A value that is no web address cites nothing, so it is left out; a
 * list of one, which mf2 allows, is its one URL.
 */
export function citationsOf(extra: Readonly<Record<string, unknown>>): Citation[] {
  return CITATION_PROPERTIES.flatMap((property) => {
    const cite = citeOf(extra[property]);
    return cite === undefined ? [] : [{ property, ...cite }];
  });
}

/** The URL a post cites under one property, or `undefined`. */
export function citationOf(
  document: Pick<Document, 'extra'>,
  property: CitationProperty,
): string | undefined {
  return citationsOf(document.extra).find((citation) => citation.property === property)?.url;
}

/**
 * What a document's own front matter says about a page it cites, when it says
 * more than the page's URL: `undefined` for a bare URL, so a citation nobody
 * has described reads as one with nothing known.
 */
export function citeIn(
  document: Pick<Document, 'inReplyTo' | 'extra'>,
  url: string,
): Cite | undefined {
  const values = [document.inReplyTo, ...CITATION_PROPERTIES.map((key) => document.extra[key])];
  const found = values.map(citeOf).find((cite) => cite?.url === url);
  return found === undefined || Object.keys(found).length === 1 ? undefined : found;
}

/** {@link citeIn} as a post's label reads it. */
export function citedPageIn(
  document: Pick<Document, 'inReplyTo' | 'extra'>,
  url: string,
): CitedPage | undefined {
  const cite = citeIn(document, url);
  if (cite === undefined) return undefined;
  const name = cite.author?.name;
  return {
    ...optional('name', cite.name),
    ...(name === undefined ? {} : { author: { name } }),
    ...(cite.photo === undefined ? {} : { picture: { kind: cite.photo.kind ?? 'thumbnail' } }),
  };
}

/** Whether a citing key holds nothing but the URL it cites. */
export function isBareCitation(value: unknown): boolean {
  const first: unknown = Array.isArray(value) && value.length === 1 ? value[0] : value;
  if (typeof first === 'string') return true;
  return isRecord(first) && Object.keys(first).length === 1 && typeof first['url'] === 'string';
}

/**
 * The URL a citing key names as the file spells it, valid or not: the text,
 * a map's `url`, or either as the one entry of a list, which mf2 allows.
 * Anything else is its JSON, which is no URL, so the editor shows it and
 * refuses to save it rather than dropping it; nothing at all is empty.
 */
export function citationText(value: unknown): string {
  const first: unknown = Array.isArray(value) && value.length === 1 ? value[0] : value;
  if (first === undefined || first === null) return '';
  if (typeof first === 'string') return first;
  if (isRecord(first) && typeof first['url'] === 'string') return first['url'];
  return JSON.stringify(first);
}

/** A citing key read, or `undefined` when it names no `http` or `https` URL. */
export function citeOf(value: unknown): Cite | undefined {
  const url = citationText(value).trim();
  if (!isWebUrl(url)) return undefined;
  const first: unknown = Array.isArray(value) ? value[0] : value;
  if (!isRecord(first)) return { url };
  return {
    url,
    ...optional('original', webUrl(first['original'])),
    ...optional('name', text(first['name'])),
    ...optional('author', authorOf(first['author'])),
    ...optional('site', text(first['site'])),
    ...optional('published', text(first['published'])),
    ...optional('text', text(first['text'])),
    ...optional('photo', photoOf(first['photo'])),
    ...optional('feed', feedOf(first['feed'])),
    ...optional('start', text(first['start'])),
    ...optional('location', text(first['location'])),
  };
}

/**
 * A citing key as a save writes it: a map that says nothing but its `url` is
 * that URL, and every other value is kept as it is.
 */
export function citationFrontMatter(value: unknown): unknown {
  if (isRecord(value) && Object.keys(value).length === 1 && typeof value['url'] === 'string') {
    return value['url'];
  }
  return value;
}

/**
 * What a save writes under a citing key the editor shows as `url`: the value
 * the file holds while its URL stands, so the map of the cited page and the
 * keys the CMS does not know survive, and the bare new URL once it changes.
 */
export function keptCitation(previous: unknown, url: string): CitationValue | undefined {
  if (url === '') return undefined;
  const kept = citationFrontMatter(previous);
  return isRecord(kept) && citationText(kept).trim() === url ? kept : url;
}

function text(value: unknown): string | undefined {
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function authorOf(value: unknown): CiteAuthor | undefined {
  const name = text(value);
  if (name !== undefined) return { name };
  if (!isRecord(value)) return undefined;
  const author = {
    ...optional('name', text(value['name'])),
    ...optional('url', webUrl(value['url'])),
    ...optional('handle', text(value['handle'])),
    ...optional('photo', photoOf(value['photo'])),
  };
  return Object.keys(author).length === 0 ? undefined : author;
}

function photoOf(value: unknown): CitePhoto | undefined {
  const url = imageUrl(isRecord(value) ? value['url'] : value);
  if (url === undefined) return undefined;
  if (!isRecord(value)) return { url };
  const kind = value['kind'];
  return {
    url,
    ...optional('alt', text(value['alt'])),
    ...optional('width', dimension(value['width'])),
    ...optional('height', dimension(value['height'])),
    ...(kind === 'photo' || kind === 'thumbnail' ? { kind } : {}),
    ...(value['video'] === true ? { video: true as const } : {}),
  };
}

/** A web address, or a path on this site such as a copied picture's. */
function imageUrl(value: unknown): string | undefined {
  const url = text(value);
  if (url === undefined) return undefined;
  return isWebUrl(url) || (url.startsWith('/') && !url.startsWith('//')) ? url : undefined;
}

function dimension(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

function feedOf(value: unknown): CiteFeed | undefined {
  if (!isRecord(value)) return undefined;
  const url = webUrl(value['url']);
  return url === undefined ? undefined : { url, ...optional('title', text(value['title'])) };
}

function webUrl(value: unknown): string | undefined {
  const url = text(value);
  return url !== undefined && isWebUrl(url) ? url : undefined;
}

function optional<K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}
