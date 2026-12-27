import { createHash } from 'node:crypto';

import type { Document } from '../content/document.ts';
import { documentFrontMatter } from '../content/writer.ts';
import { absoluteUrl } from '../util/url.ts';
import { matchesEtag } from '../theme/assets.ts';

/**
 * Which of a resource's representations a request asked for.
 *
 * Every public content URL is one resource with several bodies. The routes
 * decide *what* is at a URL; this module decides *which body* to hand back and
 * how to label it, so the two questions never get tangled together.
 */
export type Representation = 'html' | 'markdown' | 'gemini' | 'text' | 'json';

export type TextFormat = 'markdown' | 'gemini';

export type TextRepresentation = 'markdown' | 'gemini' | 'text';

export function textFormatOf(representation: Representation): TextFormat | undefined {
  switch (representation) {
    case 'markdown':
    case 'text':
      return 'markdown';
    case 'gemini':
      return 'gemini';
    case 'html':
    case 'json':
      return undefined;
  }
}

/** The media type each representation is served as. */
export const MEDIA_TYPES: Readonly<Record<Representation, string>> = {
  html: 'text/html',
  markdown: 'text/markdown',
  gemini: 'text/gemini',
  text: 'text/plain',
  json: 'application/json',
};

/**
 * What a document offers, in preference order.
 *
 * Order is the tie-break when a request is indifferent — `Accept: *\/*`, or no
 * `Accept` at all — so HTML comes first: a browser that says nothing gets a
 * page.
 */
export const DOCUMENT_REPRESENTATIONS: readonly Representation[] = [
  'html',
  'markdown',
  'gemini',
  'text',
  'json',
];

export const LISTING_REPRESENTATIONS: readonly Representation[] = DOCUMENT_REPRESENTATIONS;

export const COMMENT_REPRESENTATIONS: readonly Representation[] = [
  'html',
  'markdown',
  'gemini',
  'text',
];

/**
 * The representation a request accepts, or `undefined` when it accepts none of
 * them and is owed a 406.
 *
 * A missing header means "anything", which is HTML. A present header is matched
 * by the usual rules: highest q wins, the more specific match wins a tie, and
 * our own preference order breaks what is left.
 */
export function selectRepresentation(
  accept: string | undefined,
  available: readonly Representation[],
): Representation | undefined {
  if (accept === undefined || accept.trim() === '') return available[0];

  const ranges = parseAccept(accept);
  if (ranges.length === 0) return available[0];

  let best:
    { representation: Representation; quality: number; specificity: Specificity } | undefined;

  for (const representation of available) {
    const match = bestRange(ranges, MEDIA_TYPES[representation]);
    if (match === undefined || match.quality <= 0) continue;

    if (
      best === undefined ||
      match.quality > best.quality ||
      (match.quality === best.quality && match.specificity > best.specificity)
    ) {
      best = { representation, quality: match.quality, specificity: match.specificity };
    }
  }

  return best?.representation;
}

/**
 * The media types that ask for the ActivityStreams document rather than for
 * one of the representations this layer serves.
 *
 * The `ld+json` spelling is listed without its
 * `profile="https://www.w3.org/ns/activitystreams"` parameter, because that is
 * how `Accept` matching works: a range's parameters other than `q` do not
 * narrow what it matches, and nothing else the CMS serves is `ld+json`.
 */
export const ACTIVITY_STREAMS_MEDIA_TYPES: readonly string[] = [
  'application/activity+json',
  'application/ld+json',
];

/**
 * Whether a request would rather have the ActivityStreams object than any
 * representation of the document.
 *
 * It is the same comparison {@link selectRepresentation} makes — highest q
 * wins, the more specific range wins a tie — with the ActivityStreams types on
 * one side and the document's own on the other. A tie between exact types goes
 * to the object: a peer that names `application/activity+json` and lists
 * `application/json` beside it at the same q, as activitypub-bot does, is asking
 * for the actor or post. The one exception is `text/html` named at that q: a
 * client that will read either, as XRay does when IndieNews fetches a submitted
 * post, gets the page, since the page carries the microformats such a client
 * reads and the object does not. Mastodon and other peers never name
 * `text/html` at the object's q. Any other tie goes to the document, so
 * `Accept: application/*` still gets JSON and a browser's
 * `text/html,…,*\/*;q=0.8` still gets a page.
 */
export function prefersActivityStreams(accept: string | undefined): boolean {
  if (accept === undefined || accept.trim() === '') return false;

  const ranges = parseAccept(accept);
  if (ranges.length === 0) return false;

  const wanted = bestOf(ranges, ACTIVITY_STREAMS_MEDIA_TYPES);
  if (wanted === undefined || wanted.quality <= 0) return false;

  const alternative = bestOf(
    ranges,
    DOCUMENT_REPRESENTATIONS.map((representation) => MEDIA_TYPES[representation]),
  );
  if (alternative === undefined || alternative.quality <= 0) return true;

  if (wanted.quality !== alternative.quality) return wanted.quality > alternative.quality;
  if (wanted.specificity !== alternative.specificity) {
    return wanted.specificity > alternative.specificity;
  }
  if (wanted.specificity !== EXACT) return false;

  const html = bestRange(ranges, MEDIA_TYPES.html);
  return !(html?.specificity === EXACT && html.quality === wanted.quality);
}

/** The best match among several media types, or `undefined` when none match. */
function bestOf(
  ranges: readonly AcceptRange[],
  mediaTypes: readonly string[],
): { quality: number; specificity: Specificity } | undefined {
  let best: { quality: number; specificity: Specificity } | undefined;

  for (const mediaType of mediaTypes) {
    const match = bestRange(ranges, mediaType);
    if (match === undefined) continue;
    if (
      best === undefined ||
      match.quality > best.quality ||
      (match.quality === best.quality && match.specificity > best.specificity)
    ) {
      best = match;
    }
  }

  return best;
}

/**
 * The extension that names a representation in a URL. HTML has none: it is
 * what the canonical URL itself serves.
 */
export const REPRESENTATION_EXTENSIONS: Readonly<Partial<Record<Representation, string>>> = {
  markdown: '.md',
  gemini: '.gmi',
  json: '.json',
};

/** A request that named its representation in the path rather than in a header. */
export interface RepresentationExtension {
  /** The representation the extension asked for. */
  representation: Representation;
  /** The paths to look the resource up under, likeliest first. */
  paths: readonly string[];
}

export function splitRepresentationExtension(
  pathname: string,
): RepresentationExtension | undefined {
  for (const [representation, extension] of Object.entries(REPRESENTATION_EXTENSIONS)) {
    if (extension === undefined || !pathname.endsWith(extension)) continue;

    let base = pathname.slice(0, -extension.length);
    const named = base.endsWith('/index');
    if (named) base = base.slice(0, -'index'.length);
    // `/.md` and `/x/.md` name no resource: the extension is the whole of the
    // last segment. Only the `index` spelling may leave a path ending in `/`.
    if (base === '' || (!named && base.endsWith('/'))) continue;

    const withSlash = base.endsWith('/') ? base : `${base}/`;
    const paths = base === withSlash ? [base] : [withSlash, base];

    return { representation: representation as Representation, paths };
  }

  return undefined;
}

/**
 * The URL one representation of a resource is served at, given the resource's
 * canonical URL.
 *
 * `index` is inserted before the extension when the canonical URL is a
 * directory-style path, which every permalink and every listing URL is. A
 * query, which only the search has, stays after the extension.
 */
export function representationHref(href: string, representation: Representation): string {
  const extension = REPRESENTATION_EXTENSIONS[representation];
  if (extension === undefined) return href;
  const queryAt = href.indexOf('?');
  const path = queryAt < 0 ? href : href.slice(0, queryAt);
  const query = queryAt < 0 ? '' : href.slice(queryAt);
  return `${path.endsWith('/') ? `${path}index${extension}` : `${path}${extension}`}${query}`;
}

/**
 * Version of the JSON representation.
 *
 * It is in every JSON body so a consumer can tell what it is reading. Keys are
 * only ever added within a version; anything that would break a reader gets a
 * new number.
 */
export const JSON_SCHEMA_VERSION = 1;

/** A document as JSON. `markdown` and `html` are absent from a listing summary. */
export interface DocumentJson {
  /** {@link JSON_SCHEMA_VERSION}. */
  schema: number;
  /** Absolute URL of the document, built on the site's `baseUrl`. */
  url: string;
  /** The front matter, exactly as the Markdown file carries it. */
  frontMatter: Record<string, unknown>;
  /** The Markdown body, without the front matter. Omitted from a summary. */
  markdown?: string;
  /** The rendered body. Omitted from a summary. */
  html?: string;
}

/** How to build a {@link DocumentJson}. */
export interface DocumentJsonOptions {
  /** The site's public origin, for the absolute `url`. */
  baseUrl: string;
  /** `false` leaves out `markdown` and `html`. Defaults to `true`. */
  body?: boolean | undefined;
}

/**
 * One document as JSON.
 *
 * The front matter is the writer's own block rather than a second rendering of
 * it, so what this reports and what the `.md` representation contains are the
 * same data.
 */
export function documentJson(document: Document, options: DocumentJsonOptions): DocumentJson {
  const json: DocumentJson = {
    schema: JSON_SCHEMA_VERSION,
    url: absoluteUrl(document.permalink, options.baseUrl),
    frontMatter: documentFrontMatter(document),
  };

  if (options.body !== false) {
    json.markdown = document.body;
    json.html = document.html;
  }

  return json;
}

/** What each representation is labelled with on the wire. */
export const CONTENT_TYPES: Readonly<Record<Representation, string>> = {
  html: 'text/html; charset=utf-8',
  markdown: 'text/markdown; charset=utf-8',
  gemini: 'text/gemini; charset=utf-8',
  text: 'text/plain; charset=utf-8',
  json: 'application/json; charset=utf-8',
};

/** The conditional headers a request may carry. */
export interface ConditionalHeaders {
  /** `If-None-Match`. */
  ifNoneMatch?: string | undefined;
  /** `If-Modified-Since`. */
  ifModifiedSince?: string | undefined;
}

/** Everything one negotiated response needs. */
export interface RepresentationResponseOptions {
  /** A string for HTML and Markdown; anything serialisable for JSON. */
  body: unknown;
  /** Which representation `body` is. */
  representation: Representation;
  /** The resource's canonical URL path, percent-encoded and with the site's base path. */
  href: string;
  /** Which representations this resource offers, for the `Link` alternates. */
  available: readonly Representation[];
  /** Ask search engines not to index even the HTML: an unlisted document's. */
  noindex?: boolean | undefined;
  /**
   * Whole `Link` header values to advertise alongside the alternates, such as
   * `/llms.txt` and the webmention endpoint. Required, so that no route forgets
   * them.
   *
   * Spelled by the caller rather than built here, because they are not
   * representations of this resource and nothing about them is this module's
   * business beyond joining them to the header.
   */
  links: readonly string[];
  /**
   * Whether this response was drawn for one named reader rather than for
   * everybody.
   *
   * A post page is the same for every reader, which is what lets a CDN or a
   * reverse proxy — the Docker deployment documents one — hold it and hand it
   * out. The moment it says "Commenting as ada" it is one person's page, and
   * anything in front of the site holding it would hand her name to the next
   * reader. Such a response says so, and carries no validator either: a
   * browser revalidating its own copy would otherwise be told a page drawn for
   * somebody signed in is still fresh after they signed out.
   */
  private?: boolean | undefined;
  /** Validator for this representation. Omit when one cannot be trusted. */
  etag?: string | undefined;
  /** When the resource last changed. */
  lastModified?: Date | undefined;
  /** The request's conditional headers, for the 304. */
  conditional?: ConditionalHeaders | undefined;
}

/**
 * One representation as an HTTP response, validators and alternates included.
 *
 * Every negotiated response in the CMS comes from here, so `Vary`, `Link` and
 * the conditional handling cannot be right on one route and forgotten on the
 * next. A request whose validators still match gets the 304 from here too: the
 * body is built either way, but building it is cheap next to shipping it, and
 * one exit means one place where the headers are decided.
 */
export function representationResponse(options: RepresentationResponseOptions): Response {
  const headers = new Headers({
    vary: 'Accept',
    link: [
      alternateLinks(options.href, options.representation, options.available),
      ...options.links,
    ]
      .filter((value) => value !== '')
      .join(', '),
  });

  // The Markdown and the JSON say what the HTML says, for programs rather
  // than readers. A search engine that indexed them would list the same page
  // two or three times, and the copies would compete with the one a reader
  // should land on.
  if (options.representation !== 'html' || options.noindex === true) {
    headers.set('x-robots-tag', 'noindex');
  }

  // A Markdown browser finds a page in the table of contents by its `.md` URL,
  // which it only learns from here when it asked at the canonical one.
  if (options.representation === 'markdown') {
    headers.set('content-location', representationHref(options.href, 'markdown'));
  }

  const personal = options.private === true;
  if (!personal) {
    if (options.etag !== undefined) headers.set('etag', options.etag);
    if (options.lastModified !== undefined) {
      headers.set('last-modified', options.lastModified.toUTCString());
    }
    // A validator without a directive leaves the browser to guess how long the
    // response stays fresh. `no-cache` keeps the validator's value — a cheap
    // 304 — without ever letting a stale page through.
    if (options.etag !== undefined || options.lastModified !== undefined) {
      headers.set('cache-control', 'no-cache');
    }
  } else {
    headers.set('cache-control', PRIVATE_CACHE_CONTROL);
  }

  if (!personal && isNotModified(options.conditional, options.etag, options.lastModified)) {
    return new Response(null, { status: 304, headers });
  }

  headers.set('content-type', CONTENT_TYPES[options.representation]);
  if (textFormatOf(options.representation) !== undefined) {
    headers.set('content-disposition', 'inline');
  }

  const body =
    options.representation === 'json'
      ? `${JSON.stringify(options.body, undefined, 2)}\n`
      : String(options.body);

  return new Response(body, { headers });
}

/**
 * What a response drawn for one named reader says about itself.
 *
 * `private` is the part that matters: it tells a shared cache this belongs to
 * one reader and must not be handed to another. `no-store` is the belt to its
 * braces, and keeps the page off the disk of a browser somebody else uses
 * after them.
 */
export const PRIVATE_CACHE_CONTROL = 'private, no-store';

/**
 * The 406 a request earns when it accepts none of the representations on
 * offer, with the options in the body so a client can pick one and retry.
 * `href` carries the site's base path, as {@link representationResponse}'s does.
 */
export function notAcceptableResponse(
  href: string,
  available: readonly Representation[],
): Response {
  return new Response(
    `${JSON.stringify(
      {
        error: 'not_acceptable',
        message: 'This URL is not available in any of the media types you accept.',
        alternates: available.filter(hasOwnUrl).map((representation) => ({
          type: MEDIA_TYPES[representation],
          url: representationHref(href, representation),
        })),
      },
      undefined,
      2,
    )}\n`,
    {
      status: 406,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        vary: 'Accept',
        link: alternateLinks(href, undefined, available),
      },
    },
  );
}

/**
 * A `Link` header advertising the representations other than the current one,
 * as the content negotiation design specifies.
 */
export function alternateLinks(
  href: string,
  current: Representation | undefined,
  available: readonly Representation[],
): string {
  return available
    .filter((representation) => representation !== current && hasOwnUrl(representation))
    .map(
      (representation) =>
        `<${representationHref(href, representation)}>; rel="alternate"; type="${MEDIA_TYPES[representation]}"`,
    )
    .join(', ');
}

function hasOwnUrl(representation: Representation): boolean {
  return representation === 'html' || REPRESENTATION_EXTENSIONS[representation] !== undefined;
}

/**
 * The validator for one representation, given its body or a hash of what it
 * holds.
 *
 * Mixing the representation in is what keeps the three bodies at a URL apart:
 * a client holding the JSON must not be told its Markdown is unchanged.
 */
export function representationEtag(representation: Representation, fingerprint: string): string {
  return contentEtag(representation, fingerprint);
}

/**
 * A validator over any kind of body, given something that changes whenever the
 * body does.
 *
 * `kind` is what keeps two bodies built from the same documents apart — the
 * Atom feed and the JSON feed over one archive share every hash, and a client
 * holding one must not be told the other is unchanged.
 */
export function contentEtag(kind: string, fingerprint: string): string {
  const digest = createHash('sha256').update(`${kind}\n${fingerprint}`, 'utf8').digest('hex');
  return `"${digest.slice(0, 32)}"`;
}

/** When a document last changed: its `updated`, else its publish `date`. */
export function lastModifiedOf(document: Document): Date | undefined {
  for (const value of [document.updated, document.date]) {
    if (value === undefined) continue;
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return undefined;
}

/** The most recent modification time among some documents, if any has one. */
export function latestModified(documents: readonly Document[]): Date | undefined {
  let latest: Date | undefined;
  for (const document of documents) {
    const modified = lastModifiedOf(document);
    if (modified === undefined) continue;
    if (latest === undefined || modified > latest) latest = modified;
  }
  return latest;
}

/**
 * Whether a conditional request may be answered with 304.
 *
 * `If-None-Match` wins outright when it is present, as RFC 9110 requires, so a
 * client that has both validators is never told a page is fresh on the
 * strength of a timestamp its ETag disagrees with.
 */
export function isNotModified(
  conditional: ConditionalHeaders | undefined,
  etag: string | undefined,
  lastModified: Date | undefined,
): boolean {
  if (conditional === undefined) return false;

  if (conditional.ifNoneMatch !== undefined) {
    return etag !== undefined && matchesEtag(conditional.ifNoneMatch, etag);
  }

  if (conditional.ifModifiedSince === undefined || lastModified === undefined) return false;
  const since = new Date(conditional.ifModifiedSince);
  if (Number.isNaN(since.getTime())) return false;

  // HTTP dates have one-second resolution; a document modified within the same
  // second as the copy the client holds is the copy the client holds.
  return Math.floor(lastModified.getTime() / 1000) <= Math.floor(since.getTime() / 1000);
}

/** One media range from an `Accept` header. */
export interface AcceptRange {
  /** The type, or `*`. */
  type: string;
  /** The subtype, or `*`. */
  subtype: string;
  /** The q-value, 0 to 1. Defaults to 1, as the header's grammar says. */
  quality: number;
}

/**
 * An `Accept` header as media ranges.
 *
 * Parameters other than `q` are parsed and dropped: none of our representations
 * are distinguished by one, and a range that carries some unknown parameter is
 * still a request for its media type. Anything unparseable is skipped rather
 * than failing the request, because a malformed `Accept` should cost a client
 * its preference, not its page.
 */
export function parseAccept(header: string): AcceptRange[] {
  const ranges: AcceptRange[] = [];

  for (const part of splitList(header)) {
    const [mediaRange, ...parameters] = part.split(';');
    const slash = (mediaRange ?? '').indexOf('/');
    if (slash <= 0) continue;

    const type = (mediaRange ?? '').slice(0, slash).trim().toLowerCase();
    const subtype = (mediaRange ?? '')
      .slice(slash + 1)
      .trim()
      .toLowerCase();
    if (type === '' || subtype === '') continue;

    ranges.push({ type, subtype, quality: qualityOf(parameters) });
  }

  return ranges;
}

/** The best range matching one media type, or `undefined` when none does. */
function bestRange(
  ranges: readonly AcceptRange[],
  mediaType: string,
): { quality: number; specificity: Specificity } | undefined {
  const slash = mediaType.indexOf('/');
  const type = mediaType.slice(0, slash);
  const subtype = mediaType.slice(slash + 1);

  let best: { quality: number; specificity: Specificity } | undefined;

  for (const range of ranges) {
    const specificity = specificityOf(range, type, subtype);
    if (specificity === undefined) continue;

    if (best === undefined || specificity > best.specificity) {
      best = { quality: range.quality, specificity };
    }
  }

  return best;
}

const ANY_TYPE = 0;
const ANY_SUBTYPE = 1;
const EXACT = 2;

type Specificity = typeof ANY_TYPE | typeof ANY_SUBTYPE | typeof EXACT;

function specificityOf(range: AcceptRange, type: string, subtype: string): Specificity | undefined {
  if (range.type === '*' && range.subtype === '*') return ANY_TYPE;
  if (range.type !== type) return undefined;
  if (range.subtype === '*') return ANY_SUBTYPE;
  return range.subtype === subtype ? EXACT : undefined;
}

/** The `q` parameter of a media range, clamped to the range the grammar allows. */
function qualityOf(parameters: readonly string[]): number {
  for (const parameter of parameters) {
    const equals = parameter.indexOf('=');
    if (equals < 0) continue;
    if (parameter.slice(0, equals).trim().toLowerCase() !== 'q') continue;

    const quality = Number(parameter.slice(equals + 1).trim());
    if (Number.isNaN(quality)) return 1;
    return Math.min(1, Math.max(0, quality));
  }
  return 1;
}

/** Split a comma-separated header, dropping the empty elements a stray comma leaves. */
function splitList(header: string): string[] {
  return header
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

export function representationOf(pathname: string, accept: string | undefined): Representation {
  return (
    splitRepresentationExtension(pathname)?.representation ??
    selectRepresentation(accept, DOCUMENT_REPRESENTATIONS) ??
    'html'
  );
}
