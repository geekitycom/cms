import { trimmedField } from '../util/forms.ts';
import { isRecord } from '../util/guards.ts';
import { CITATION_PROPERTIES, citationFrontMatter, citationText, citeOf } from './citation.ts';
import type { CitationProperty, Cite } from './citation.ts';
import type { CitationValue, Document } from './document.ts';
import { isUploadUrl, isWebUrl } from './enclosure.ts';
import type { FieldError } from './form-error.ts';
import { isLibraryImage } from './photo-form.ts';

export type CitingKey = 'in-reply-to' | CitationProperty;

/** What the editor shows of a cited page, for the author to correct. */
export interface CitedPageForm {
  /** The address the fields describe, so ones left from another address are not saved over it. */
  url: string;
  name: string;
  text: string;
  authorName: string;
  authorUrl: string;
  photoUrl: string;
  photoAlt: string;
}

/** The fields of each slot the editor showed, by the key it cites under. */
export type CitedPageForms = Partial<Record<CitingKey, CitedPageForm>>;

export const CITED_PAGE_FIELDS = {
  url: 'url',
  name: 'name',
  text: 'text',
  authorName: 'author-name',
  authorUrl: 'author-url',
  photoUrl: 'photo',
  photoAlt: 'photo-alt',
} as const satisfies Record<keyof CitedPageForm, string>;

/**
 * The prefix the Link section's chosen address posts its page's fields
 * under, as it posts the address itself as `link-url`: the verb is the
 * author's to change in the browser.
 */
export const LINK_CITED_PREFIX = 'link';

function citedFieldName(prefix: string, key: keyof CitedPageForm): string {
  return `cited-${prefix}-${CITED_PAGE_FIELDS[key]}`;
}

function citedFieldId(key: CitingKey, field: keyof CitedPageForm): `editor-${string}` {
  return `editor-cited-${key}-${CITED_PAGE_FIELDS[field]}`;
}

export function citedPageForm(url: string, cite: Cite | undefined): CitedPageForm {
  return {
    url,
    name: cite?.name ?? '',
    text: cite?.text ?? '',
    authorName: cite?.author?.name ?? '',
    authorUrl: cite?.author?.url ?? '',
    photoUrl: cite?.photo?.url ?? '',
    photoAlt: cite?.photo?.alt ?? '',
  };
}

export function citedPagesOf(document: Pick<Document, 'inReplyTo' | 'extra'>): CitedPageForms {
  const values: [CitingKey, unknown][] = [
    ['in-reply-to', document.inReplyTo],
    ...CITATION_PROPERTIES.map((key): [CitingKey, unknown] => [key, document.extra[key]]),
  ];
  return Object.fromEntries(
    values.flatMap(([key, value]) => {
      const cite = citeOf(value);
      return cite === undefined ? [] : [[key, citedPageForm(cite.url, cite)]];
    }),
  );
}

/** The slot's fields as posted, or `undefined` when the form did not show them. */
export function submittedCitedPage(
  body: Readonly<Record<string, unknown>>,
  prefix: string,
): CitedPageForm | undefined {
  if (!Object.hasOwn(body, citedFieldName(prefix, 'url'))) return undefined;
  const read = (key: keyof CitedPageForm): string =>
    trimmedField(body, citedFieldName(prefix, key));
  return {
    url: read('url'),
    name: read('name'),
    text: read('text'),
    authorName: read('authorName'),
    authorUrl: read('authorUrl'),
    photoUrl: read('photoUrl'),
    photoAlt: read('photoAlt'),
  };
}

/** The fields the form holds for the page `key` cites at `url`. */
export function citedPageAt(
  pages: CitedPageForms | undefined,
  key: CitingKey,
  url: string,
): CitedPageForm | undefined {
  const page = pages?.[key];
  return page?.url === url ? page : undefined;
}

export function refusedCitedPage(
  key: CitingKey,
  page: CitedPageForm,
  held: unknown,
  contentDir: string,
): FieldError | undefined {
  if (page.authorUrl !== '' && !isWebUrl(page.authorUrl)) {
    return {
      error: 'The author’s page has to be a web address, like https://example.com/.',
      field: citedFieldId(key, 'authorUrl'),
    };
  }
  const photo = page.photoUrl;
  if (photo === '' || photo === citeOf(held)?.photo?.url) return undefined;
  if (isUploadUrl(photo) ? isLibraryImage(photo, contentDir) : isWebUrl(photo)) return undefined;
  return {
    error: `A picture is an image in the media library or a web address, not ${photo}.`,
    field: citedFieldId(key, 'photoUrl'),
  };
}

export type ImageSize = (url: string) => { width: number; height: number } | undefined;

/**
 * `value` with what the editor's fields say: a field with text sets its key,
 * an empty one removes it, and the author goes with both of their fields
 * empty. Every key the editor does not show is kept, and so is what was
 * measured of a picture while its address stands.
 */
export function editedCitation(
  value: unknown,
  page: CitedPageForm,
  sizeOf: ImageSize,
): CitationValue {
  const map: Record<string, unknown> = isRecord(value)
    ? { ...value }
    : { url: citationText(value).trim() };
  put(map, 'name', page.name);
  put(map, 'text', page.text);
  const author: Record<string, unknown> = isRecord(map['author'])
    ? { ...map['author'] }
    : typeof map['author'] === 'string'
      ? { name: map['author'] }
      : {};
  put(author, 'name', page.authorName);
  put(author, 'url', page.authorUrl);
  const named = page.authorName !== '' || page.authorUrl !== '';
  put(map, 'author', named ? author : undefined);
  put(map, 'photo', editedPhoto(map['photo'], page, sizeOf));
  return citationFrontMatter(map) as CitationValue;
}

function editedPhoto(
  held: unknown,
  page: CitedPageForm,
  sizeOf: ImageSize,
): Record<string, unknown> | undefined {
  if (page.photoUrl === '') return undefined;
  const before: Record<string, unknown> = isRecord(held)
    ? held
    : typeof held === 'string'
      ? { url: held }
      : {};
  const photo: Record<string, unknown> =
    before['url'] === page.photoUrl
      ? { ...before }
      : { url: page.photoUrl, ...sizeOf(page.photoUrl) };
  put(photo, 'alt', page.photoAlt);
  return photo;
}

function put(map: Record<string, unknown>, key: string, value: unknown): void {
  if (value === undefined || value === '') delete map[key];
  else map[key] = value;
}
