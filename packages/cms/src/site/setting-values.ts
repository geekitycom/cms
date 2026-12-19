import { LANGUAGE_TAG_PATTERN } from '../content/language.ts';
import { clientIdentifier } from '../util/client-id.ts';
import { MAIL_PROVIDERS } from '../mail/provider.ts';
import type { MailProviderName } from '../mail/provider.ts';
import { isCreativeCommonsKey } from '../content/license.ts';
import { AI_CRAWLER_POLICIES } from './robots.ts';
import type { AiCrawlerPolicy } from './robots.ts';
import type { ContentSignalChoice, LicenseChoice } from './settings.ts';

/**
 * What an email address has to look like before the settings screen will keep
 * it: something, an `@`, and a dotted host.
 *
 * Deliberately loose. The grammar in RFC 5321 allows addresses nobody has ever
 * typed, and the only test that settles whether an address works is sending to
 * it — which is what the Send test email button is for. This catches the
 * typo where a whole field was pasted into the wrong box.
 */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

export function isContentSignalChoice(value: unknown): value is ContentSignalChoice {
  return value === '' || value === 'yes' || value === 'no';
}

/** Whether a value is a count of polls the Syndication module allows: a whole number from 1. */
export function isPollCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

export function isAiCrawlerPolicy(value: unknown): value is AiCrawlerPolicy {
  return (AI_CRAWLER_POLICIES as readonly unknown[]).includes(value);
}

export function isMailProvider(value: unknown): value is MailProviderName {
  return (MAIL_PROVIDERS as readonly unknown[]).includes(value);
}

export function isLicenseChoice(value: string): value is LicenseChoice {
  return value === '' || value === 'custom' || isCreativeCommonsKey(value);
}

export function isWholeDays(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

export function clientsWithoutPkceOf(entries: readonly unknown[]): string[] {
  const valid = entries.filter(
    (entry): entry is string => typeof entry === 'string' && clientIdentifier(entry) !== undefined,
  );
  return [...new Set(valid)];
}

/**
 * A base URL, normalised the way `resolveConfig` normalises the configured
 * one, or `undefined` when it is not an absolute http(s) URL.
 */
export function normalizeBaseUrl(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed === '') return undefined;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;

  const pathname = parsed.pathname.endsWith('/') ? parsed.pathname.slice(0, -1) : parsed.pathname;
  return parsed.origin + pathname;
}

export function relayLines(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/**
 * A relay textarea as the list of inboxes it names: normalised, in the order
 * they were given, with repeats dropped.
 *
 * Exported because the same parsing turns a stored setting, a submitted form
 * and a `site.json` array into the one list; a second spelling of it would let
 * the file and the database disagree about what a site subscribes to.
 */
export function relayList(value: string): string[] {
  const relays: string[] = [];
  for (const line of relayLines(value)) {
    const inbox = normalizeRelayInbox(line);
    if (inbox !== undefined && !relays.includes(inbox)) relays.push(inbox);
  }
  return relays;
}

/**
 * A relay inbox URL, or `undefined` when it is not an absolute http(s) one.
 *
 * Unlike {@link normalizeBaseUrl} this keeps the whole URL bar a trailing
 * slash on a path with nothing after it: a relay inbox is a path —
 * `/user/_____relay_____/inbox` — rather than an origin, and some relays hang
 * one off a query string, whose final slash is part of a value.
 */
export function normalizeRelayInbox(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed === '') return undefined;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;

  if (parsed.search === '' && parsed.hash === '' && parsed.pathname !== '/') {
    parsed.pathname = parsed.pathname.replace(/\/$/, '');
  }
  return parsed.href;
}

export function normalizeWebAddress(value: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    return undefined;
  }
  return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : undefined;
}

/** A security contact textarea as its URIs, in order, repeats dropped. */
export function securityContactList(value: string): string[] {
  const contacts: string[] = [];
  for (const line of relayLines(value)) {
    const contact = normalizeSecurityContact(line);
    if (contact !== undefined && !contacts.includes(contact)) contacts.push(contact);
  }
  return contacts;
}

/** A phone number as a `tel:` URI writes it: digits and visual separators. */
const TEL_PATTERN = /^tel:\+?[0-9][0-9().-]*$/i;

/**
 * One security contact as the URI security.txt carries, or `undefined`.
 *
 * A bare address is taken as the `mailto:` it means, since that is what
 * somebody filling in a settings form types.
 */
export function normalizeSecurityContact(value: string): string | undefined {
  const trimmed = value.trim();
  const address = trimmed.toLowerCase().startsWith('mailto:') ? trimmed.slice(7) : trimmed;
  if (EMAIL_PATTERN.test(address)) return `mailto:${address}`;
  if (TEL_PATTERN.test(trimmed)) return `tel:${trimmed.slice(4)}`;
  return httpsUrl(trimmed);
}

/** A security policy URL, or `undefined` when it is not an https one. */
export function normalizeSecurityPolicy(value: string): string | undefined {
  return httpsUrl(value.trim());
}

function httpsUrl(value: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return undefined;
  }
  return parsed.protocol === 'https:' ? parsed.href : undefined;
}

/**
 * A comma-separated list of language tags, joined the way RFC 9116's example
 * writes them, or `undefined` when one of them is not a tag. Empty is a value.
 */
export function normalizeLanguageList(value: string): string | undefined {
  const tags = value
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag !== '');
  return tags.every((tag) => LANGUAGE_TAG_PATTERN.test(tag)) ? tags.join(', ') : undefined;
}

export function isTimeOfDay(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** Whether `Intl` knows the zone. An empty name is not a zone. */
export function isValidTimezone(value: string): boolean {
  const zone = value.trim();
  if (zone === '') return false;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
