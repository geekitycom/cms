import path from 'node:path';

import type { Document } from '../content/document.ts';
import type { CatalogReader, DocumentLookup, IndexClock } from '../content/store.ts';
import { SYNDICATION_FRONT_MATTER_KEY, syndicateToOf } from '../content/syndicate-to.ts';
import type { SyndicationTarget } from '../content/syndicate-to.ts';
import { publicDocumentAt } from '../content/permalinks.ts';
import { readFileIfPresentSync } from '../files/atomic.ts';
import { isRecord, nonEmptyStrings } from '../util/guards.ts';
import { canonicalLocale, DEFAULT_LOCALE, documentLanguage } from '../content/locale.ts';

/**
 * Syndication targets: services such as IndieNews and Bridgy
 * Publish that take a copy of a post when it links to them and sends them a
 * webmention, and answer with the URL of the copy they made.
 *
 * Nothing here names a service. A site declares its targets in
 * {@link SYNDICATION_TARGETS_FILE}; a post selects some with its
 * `syndicate-to` list or by carrying a target's tag; the theme links to each
 * one inside the post's h-entry; the sender notifies them as it notifies any
 * linked page; and the URL each one answers with is written into the post's
 * `syndication` list and printed as `u-syndication`.
 */

/** Where a site declares its targets, relative to the content directory. */
export const SYNDICATION_TARGETS_FILE = '_data/syndicationTargets.json';

/** What an id may be made of, so it can name a form field and a Micropub uid alike. */
const ID_PATTERN = /^[A-Za-z0-9._-]+$/;

/** What a target's `url` may hold to follow the post's language. */
export const LANGUAGE_PLACEHOLDER = '{lang}';

/** The declared targets, and a sentence for each entry that was not one. */
export interface ParsedSyndicationTargets {
  readonly targets: readonly SyndicationTarget[];
  readonly problems: readonly string[];
}

/** The keys a target is declared with, in the order a form or a file lists them. */
export type SyndicationTargetField = 'id' | 'name' | 'url' | 'tag' | 'languages';

/** A sentence for each key of one entry that is wrong. */
export type SyndicationTargetProblems = Partial<Record<SyndicationTargetField, string>>;

/** One entry checked: the target it declares, or what is wrong with each key. */
export type CheckedSyndicationTarget =
  { readonly target: SyndicationTarget } | { readonly problems: SyndicationTargetProblems };

/** One entry of the file as written, and what it declares or why it declares nothing. */
export type SyndicationEntry =
  | { readonly raw: unknown; readonly target: SyndicationTarget }
  | { readonly raw: unknown; readonly problems: readonly string[] };

/** The file's text read as a list of entries, or the one reason it is not a list. */
export type SyndicationEntries =
  { readonly entries: readonly SyndicationEntry[] } | { readonly problem: string };

/** Read the targets file's text. An entry that is not a target is reported and left out. */
export function parseSyndicationTargets(text: string): ParsedSyndicationTargets {
  const read = syndicationEntries(text);
  if ('problem' in read) return { targets: [], problems: [read.problem] };

  const targets: SyndicationTarget[] = [];
  const problems: string[] = [];
  read.entries.forEach((entry, index) => {
    if ('target' in entry) {
      targets.push(entry.target);
      return;
    }
    const id = isRecord(entry.raw) && typeof entry.raw['id'] === 'string' ? entry.raw['id'] : '';
    const named = id === '' ? '' : ` ("${id}")`;
    problems.push(
      `${SYNDICATION_TARGETS_FILE} entry ${String(index + 1)}${named} was ignored. ${entry.problems.join(' ')}`,
    );
  });
  return { targets, problems };
}

/**
 * Every entry of the targets file's text, each with the target it declares or
 * its problems, in file order. A later entry repeating an earlier one's id
 * declares nothing, so the first one wins.
 */
export function syndicationEntries(text: string): SyndicationEntries {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { problem: `${SYNDICATION_TARGETS_FILE} is not valid JSON.` };
  }
  if (!Array.isArray(parsed)) {
    return { problem: `${SYNDICATION_TARGETS_FILE} is not a list of targets.` };
  }

  const seen = new Set<string>();
  const entries = parsed.map((raw: unknown): SyndicationEntry => {
    if (!isRecord(raw)) {
      return { raw, problems: ['It is not an object with an id, a name and a url.'] };
    }
    const checked = checkSyndicationTarget(raw);
    if ('problems' in checked) return { raw, problems: Object.values(checked.problems) };
    if (seen.has(checked.target.id)) {
      return { raw, problems: [repeatedIdProblem(checked.target.id)] };
    }
    seen.add(checked.target.id);
    return { raw, target: checked.target };
  });
  return { entries };
}

/** What an id another target already has is told. */
export function repeatedIdProblem(id: string): string {
  return `Another target already has the id "${id}".`;
}

/**
 * One entry as a target, or a sentence for each key that is wrong. The one
 * rule a target is read by, whether it comes from the file or from the admin's
 * form; whether its id is unique depends on the other entries, so that is the
 * caller's.
 */
export function checkSyndicationTarget(
  entry: Readonly<Record<string, unknown>>,
): CheckedSyndicationTarget {
  const { id, name, url, tag, languages } = entry;
  const problems: SyndicationTargetProblems = {};

  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    problems.id = 'An id is letters, digits, dots, dashes and underscores, and nothing else.';
  }
  if (typeof name !== 'string' || name.trim() === '') problems.name = 'A target needs a name.';
  const href = urlTemplate(url);
  if (href === undefined) {
    problems.url = `The url must be an http or https address. It may hold ${LANGUAGE_PLACEHOLDER} where the language goes.`;
  }
  if (tag !== undefined && (typeof tag !== 'string' || tag.trim() === '')) {
    problems.tag = 'A tag must be a word, or left out.';
  }
  const tags = languages === undefined ? undefined : languageList(languages);
  if (tags === null) {
    problems.languages = 'Languages must be a list of language tags, such as en or de-AT.';
  }

  if (
    typeof id !== 'string' ||
    typeof name !== 'string' ||
    href === undefined ||
    tags === null ||
    Object.keys(problems).length > 0
  ) {
    return { problems };
  }
  return {
    target: {
      id,
      name: name.trim(),
      url: href,
      ...(typeof tag === 'string' ? { tag: tag.trim() } : {}),
      ...(tags === undefined ? {} : { languages: tags }),
    },
  };
}

/**
 * A declared `url` as kept: an http or https URL, which may hold
 * {@link LANGUAGE_PLACEHOLDER}. One with the placeholder is checked with a
 * language filled in and kept as written, since a URL parser would escape the
 * braces.
 */
function urlTemplate(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (!value.includes(LANGUAGE_PLACEHOLDER)) return webUrl(value);
  const template = value.trim();
  return webUrl(fillLanguage(template, DEFAULT_LOCALE)) === undefined ? undefined : template;
}

/** A non-empty list of language tags, canonical, or `null` when it is not one. */
function languageList(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const tags: string[] = [];
  for (const item of value) {
    const tag = typeof item === 'string' ? canonicalLocale(item) : undefined;
    if (tag === undefined) return null;
    tags.push(tag);
  }
  return tags;
}

/**
 * The targets a site declares, read from its content directory.
 *
 * Read on every call and parsed again only when the bytes change, the way the
 * reply contexts are, so a target added by hand is offered on the next page.
 */
export interface SyndicationTargetsReader {
  (): readonly SyndicationTarget[];
}

/** A reader over one content directory's targets file. A missing file declares none. */
export function syndicationTargetsReader(contentDir: string): SyndicationTargetsReader {
  const file = path.join(contentDir, ...SYNDICATION_TARGETS_FILE.split('/'));
  let cachedText: string | undefined;
  let cached: readonly SyndicationTarget[] = [];

  return () => {
    const text = readFileIfPresentSync(file);
    if (text === undefined) {
      cachedText = undefined;
      cached = [];
    } else if (text !== cachedText) {
      cachedText = text;
      cached = parseSyndicationTargets(text).targets;
    }
    return cached;
  };
}

/** What is wrong with a content directory's targets file, for the boot log. */
export function syndicationTargetProblems(contentDir: string): readonly string[] {
  const text = readFileIfPresentSync(path.join(contentDir, ...SYNDICATION_TARGETS_FILE.split('/')));
  return text === undefined ? [] : parseSyndicationTargets(text).problems;
}

/**
 * The declared targets a post selects, in the order the site declares them,
 * each with its `url` filled for the post: those its `syndicate-to` names, and
 * those whose tag it carries. An id nobody declared selects nothing.
 *
 * The post's language is its own `lang`, else `siteLanguage`. A
 * target that lists `languages` is selected only for a post in one of them or
 * in a regional form of one, so `de-AT` goes to a target that lists `de`, and
 * {@link LANGUAGE_PLACEHOLDER} takes the listed tag; without a list it takes
 * the post's. The one place the URL is decided, so the theme's link, the
 * webmention and the stored copy's key cannot disagree.
 */
export function selectedTargets(
  document: Pick<Document, 'tags' | 'extra'>,
  targets: readonly SyndicationTarget[],
  siteLanguage: string,
): SyndicationTarget[] {
  const listed = new Set(syndicateToOf(document.extra));
  const tags = new Set(document.tags.map((tag) => tag.toLowerCase()));
  const language = documentLanguage(document) ?? canonicalLocale(siteLanguage) ?? DEFAULT_LOCALE;

  return targets.flatMap((target) => {
    const selected =
      listed.has(target.id) || (target.tag !== undefined && tags.has(target.tag.toLowerCase()));
    if (!selected) return [];
    const filled =
      target.languages === undefined ? language : matchingLanguage(language, target.languages);
    if (filled === undefined) return [];
    if (!target.url.includes(LANGUAGE_PLACEHOLDER)) return [target];
    const url = webUrl(fillLanguage(target.url, filled));
    return url === undefined ? [] : [{ ...target, url }];
  });
}

/** The first of `languages` that `language` is, or is a regional form of. */
function matchingLanguage(language: string, languages: readonly string[]): string | undefined {
  const wanted = language.toLowerCase();
  return languages.find((tag) => {
    const listed = tag.toLowerCase();
    return wanted === listed || wanted.startsWith(`${listed}-`);
  });
}

function fillLanguage(template: string, language: string): string {
  return template.replaceAll(LANGUAGE_PLACEHOLDER, encodeURIComponent(language));
}

/**
 * The post's copies elsewhere, its `syndication` list, each an http or https
 * URL: those its author listed by hand and those its targets answered with.
 */
export function syndicationOf(extra: Record<string, unknown>): string[] {
  return nonEmptyStrings(extra[SYNDICATION_FRONT_MATTER_KEY]).flatMap(
    (value) => webUrl(value) ?? [],
  );
}

/** The public post whose `syndication` lists `url` as a copy of it, or `undefined`. */
export function postSyndicatedAt(
  url: string,
  store: CatalogReader & DocumentLookup & IndexClock,
): Document | undefined {
  const post = store
    .listAll({ syndicated: true })
    .find((document) => syndicationOf(document.extra).includes(url));
  return post === undefined ? undefined : publicDocumentAt(store, post.permalink);
}

/** The value as an absolute http or https URL, or `undefined` when it is not one. */
function webUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}
