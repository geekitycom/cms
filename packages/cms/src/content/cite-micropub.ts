/**
 * A citing key's value as Micropub carries it: the cited page's URL, or an
 * embedded microformat (an h-cite) describing it. The post keeps the map
 * {@link citeOf} reads; the two convert one into the other so `q=source`
 * answers what an update can send back unchanged.
 *
 * h-cite `content` (or `summary`) is the map's `text`; a picture's `value` is
 * its `url`, and a picture this site keeps is a path in the file and an
 * absolute URL to the client. Every other property is kept under its own
 * name: one value as itself, several as a list.
 */
import { isRecord } from '../util/guards.ts';
import { absoluteUrl } from '../util/url.ts';
import { citationFrontMatter, citationText } from './citation.ts';
import type { CitationValue } from './document.ts';
import { isWebUrl } from './enclosure.ts';
import { UPLOAD_ASSET_PREFIX } from './uploads.ts';

interface Microformat {
  readonly type: readonly unknown[];
  readonly properties: Readonly<Record<string, unknown>>;
}

/** The single-valued properties, read from their first value. */
const FIRST_VALUE = new Set(['url', 'name', 'published', 'author', 'photo', 'text']);

/**
 * What a post stores for one Micropub citing value, or `undefined` when it is
 * neither a URL nor a microformat with an `http` or `https` URL. A URL is kept
 * as sent, valid or not, for the editor's own check to refuse.
 */
export function citationFromMicropub(value: unknown, baseUrl: string): CitationValue | undefined {
  if (typeof value === 'string') return value.trim();
  if (!isMicroformat(value)) return undefined;
  const map = mapOf(value.properties, baseUrl);
  if (!isWebUrl(citationText(map).trim())) return undefined;
  return citationFrontMatter(map) as CitationValue;
}

/** A stored citing value as `q=source` answers it: a URL, or an h-cite of the map. */
export function citationToMicropub(value: unknown, baseUrl: string): unknown {
  const first: unknown = Array.isArray(value) && value.length === 1 ? value[0] : value;
  const kept = citationFrontMatter(first);
  if (!isRecord(kept)) return citationText(kept);
  return { type: ['h-cite'], properties: propertiesOf(kept, baseUrl) };
}

/** The URL a Micropub citing value names, for a `delete` that lists it by its URL. */
export function citedUrlOf(value: unknown): unknown {
  return isMicroformat(value) ? citationText(value.properties['url']) : value;
}

function isMicroformat(value: unknown): value is Microformat {
  return isRecord(value) && Array.isArray(value['type']) && isRecord(value['properties']);
}

function mapOf(
  properties: Readonly<Record<string, unknown>>,
  baseUrl: string,
): Record<string, unknown> {
  const map: Record<string, unknown> = {};
  for (const [name, given] of Object.entries(properties)) {
    const values: unknown[] = Array.isArray(given) ? given : [given];
    if (values.length === 0) continue;
    const key = name === 'content' || name === 'summary' ? 'text' : name;
    if (name === 'summary' && 'text' in map) continue;
    if (!FIRST_VALUE.has(key)) {
      const kept = values.map((value) => keptValue(value, baseUrl));
      map[key] = kept.length === 1 ? kept[0] : kept;
      continue;
    }
    const value = fromMicropub(key, values[0], baseUrl);
    if (value !== undefined) map[key] = value;
  }
  return map;
}

function fromMicropub(key: string, value: unknown, baseUrl: string): unknown {
  switch (key) {
    case 'text':
      return isRecord(value) ? value['value'] : value;
    case 'photo':
      return photoFromMicropub(value, baseUrl);
    default:
      return keptValue(value, baseUrl);
  }
}

function keptValue(value: unknown, baseUrl: string): unknown {
  return isMicroformat(value) ? mapOf(value.properties, baseUrl) : value;
}

function photoFromMicropub(value: unknown, baseUrl: string): unknown {
  if (typeof value === 'string') return sitePath(value, baseUrl);
  if (!isRecord(value) || typeof value['value'] !== 'string') return value;
  const { value: url, ...rest } = value;
  return { url: sitePath(url, baseUrl), ...rest };
}

function propertiesOf(
  map: Readonly<Record<string, unknown>>,
  baseUrl: string,
): Record<string, unknown[]> {
  const properties: Record<string, unknown[]> = {};
  for (const [key, value] of Object.entries(map)) {
    if (value === undefined || value === null) continue;
    const name = key === 'text' ? 'content' : key;
    if (key === 'photo') properties[name] = [photoToMicropub(value, baseUrl)];
    else if (Array.isArray(value))
      properties[name] = value.map((each) => toMicropub(key, each, baseUrl));
    else properties[name] = [toMicropub(key, value, baseUrl)];
  }
  return properties;
}

function toMicropub(key: string, value: unknown, baseUrl: string): unknown {
  if (value instanceof Date) return value.toISOString();
  if (key === 'author' && isRecord(value)) {
    return { type: ['h-card'], properties: propertiesOf(value, baseUrl) };
  }
  return value;
}

function photoToMicropub(value: unknown, baseUrl: string): unknown {
  if (typeof value === 'string') return absolute(value, baseUrl);
  if (!isRecord(value) || typeof value['url'] !== 'string') return value;
  const { url, ...rest } = value;
  const address = absolute(url, baseUrl);
  return Object.keys(rest).length === 0 ? address : { value: address, ...rest };
}

function sitePath(url: string, baseUrl: string): string {
  const address = url.trim();
  const uploads = absoluteUrl(UPLOAD_ASSET_PREFIX, baseUrl);
  return address.startsWith(uploads)
    ? `${UPLOAD_ASSET_PREFIX}${address.slice(uploads.length)}`
    : address;
}

function absolute(url: string, baseUrl: string): string {
  return url.startsWith('/') && !url.startsWith('//') ? absoluteUrl(url, baseUrl) : url;
}
