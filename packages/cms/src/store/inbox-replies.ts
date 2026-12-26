/**
 * What a logged inbound activity means as a reply.
 *
 * The inbox keeps every `Create` it is sent whole, and a reply is
 * simply one whose object answers something: `inReplyTo` naming a post's
 * ActivityStreams object id. Everything the comments feeds show is read back
 * out of that stored JSON-LD rather than out of columns, so the index can be
 * thrown away and rebuilt from the inbox log files.
 */

import type { InboxActivity } from './admin-store.ts';
import { isRecord } from '../util/guards.ts';

/** The activity type a reply arrives as. A comment is a note somebody created. */
export const REPLY_ACTIVITY_TYPE = 'Create';

/** One logged reply, as everything that shows a comment wants it. */
export interface Reply {
  /** The note's own id: its name in the fediverse, and the feed item's `guid`. */
  id: string;
  /** Where the note can be read — its `url`, else its id. */
  url: string;
  /** Who wrote it, as a name to show. */
  author: string;
  /** Who wrote it, as an id. */
  actorId: string;
  /**
   * What it says, as the remote server rendered it and *not* sanitised.
   *
   * Sanitising belongs to whatever publishes the reply, so there is one place
   * that has to be right rather than one per caller.
   */
  html: string;
  /** When the note says it was published, or when it arrived if it names no date or a later one. */
  published: Date;
  /** The object it answers: a post's ActivityStreams id. */
  inReplyTo: string;
}

/**
 * A logged activity as the reply it is, or `undefined` when it is not one.
 *
 * Everything is read back out of the stored JSON-LD rather than out of columns
 * beside it, so what a comment shows survives the index being deleted.
 *
 * `nameFor` is the site's chance to name the author better than the activity
 * can: the actor document is not in the activity, so without it the best
 * available name is the `@user@host` the actor's own URL implies.
 */
export function replyFrom(
  activity: InboxActivity,
  nameFor?: (actorId: string) => string | undefined,
): Reply | undefined {
  const note = noteFrom(activity);
  if (note === undefined) return undefined;

  const inReplyTo = uriOf(note.object['inReplyTo']);
  if (inReplyTo === null) return undefined;

  return {
    ...note.said,
    author: nameFor?.(note.said.actorId) ?? guessedName(note.said.actorId),
    inReplyTo,
  };
}

/** One logged quote: a note that is about somebody's post without answering it. */
export interface Quote {
  /** The note's own id, which a quote approval names. */
  id: string;
  /** Where the note can be read: its `url`, else its id. */
  url: string;
  /** Who wrote it, as an id. */
  actorId: string;
  /** What it says, as the remote server rendered it and *not* sanitised. */
  html: string;
  /** When the note says it was published, or when it arrived if it names no date or a later one. */
  published: Date;
  /** The object it quotes. */
  quoted: string;
}

/**
 * The properties a note names what it quotes in: FEP-044f's `quote` first, and
 * the older spellings Mastodon still writes beside it for servers that only
 * know those (Fedibird's, ActivityStreams' proposed one and Misskey's).
 */
export const QUOTE_PROPERTIES = ['quote', 'quoteUri', 'quoteUrl', '_misskey_quote'] as const;

/**
 * A logged activity as the quote it is, or `undefined` when it is not one.
 *
 * A note that quotes something and also answers something is a reply, and
 * only a reply: it is part of that thread, and showing it twice under one
 * post would count it twice.
 */
export function quoteFrom(activity: InboxActivity): Quote | undefined {
  const note = noteFrom(activity);
  const quoted = note === undefined ? null : quotedBy(note.object);
  return note === undefined || quoted === null ? undefined : { ...note.said, quoted };
}

function quotedBy(note: Record<string, unknown>): string | null {
  if (uriOf(note['inReplyTo']) !== null) return null;
  for (const property of QUOTE_PROPERTIES) {
    const quoted = uriOf(note[property]);
    if (quoted !== null) return quoted;
  }
  return null;
}

/** What a logged `Create` answers or quotes, for a note that is its sender's own. */
export function reviewTargetOf(json: string): string | null {
  const note = ownNoteOf(json)?.object;
  return note === undefined ? null : (uriOf(note['inReplyTo']) ?? quotedBy(note));
}

/** The note an activity embeds and its words. `html` is absent when it carries none. */
export function editedNoteOf(json: string): { id: string; html?: string } | undefined {
  const object = activityObject(json);
  if (object === undefined) return undefined;
  const id = uriOf(object['id']);
  if (id === null) return undefined;
  const html = givenWords(object);
  return { id, ...(html === undefined ? {} : { html }) };
}

/** A logged activity with other words, or another `updated`, in the note it embeds. */
export function withRevision(
  json: string,
  { html, updated }: { readonly html?: string | undefined; readonly updated?: string | undefined },
): string {
  const activity = parsedRecord(json);
  const object = activityObject(json);
  if (activity === undefined || object === undefined) return json;
  const { contentMap: _contentMap, ...wordless } = object;
  const note = html === undefined ? object : { ...wordless, content: html };
  return JSON.stringify({
    ...activity,
    object: updated === undefined ? note : { ...note, updated },
  });
}

/**
 * A `Create` whose note has an `updated` later than its arrival, with the arrival as
 * its `updated`. Any other activity is returned as it is.
 */
export function withArrivalDate(json: string, receivedAt: string): string {
  const isCreate = parsedRecord(json)?.['type'] === REPLY_ACTIVITY_TYPE;
  return isCreate && noteDates(json).updated > Date.parse(receivedAt)
    ? withRevision(json, { updated: receivedAt })
    : json;
}

/**
 * When a logged note was last edited: its `updated`, else its `published`. `NaN`
 * when it has neither, so any comparison with it is false.
 *
 * A `published` later than `receivedAt` counts as `receivedAt`. An `updated` later
 * than that is the date of an edit the site took. A line from an earlier version can
 * hold a future `updated` that the note arrived with, which counts as `receivedAt`.
 */
export function revisedAt(
  { json, receivedAt }: Pick<InboxActivity, 'json' | 'receivedAt'>,
  now: Date,
): number {
  const { updated, published } = noteDates(json);
  const received = Date.parse(receivedAt);
  if (Number.isNaN(updated)) return Math.min(published, received);
  return updated > now.getTime() ? received : updated;
}

/**
 * When an edit that arrives now was made, or `NaN` when it does not say.
 *
 * An `Update` with no `updated` does not say: some servers send that property with
 * some edits only. A copy the site fetched falls back to `published`, and a future
 * date in one is no date, because the same copy is read again on the next sweep.
 */
export function editedAt(json: string, now: Date): number {
  const { updated, published } = noteDates(json);
  if (parsedRecord(json)?.['type'] === 'Update') return Math.min(updated, now.getTime());
  const at = Number.isNaN(updated) ? published : updated;
  return at > now.getTime() ? NaN : at;
}

function noteDates(json: string): { updated: number; published: number } {
  const note = activityObject(json);
  const dateOf = (property: string): number => Date.parse(textOf(note?.[property]) ?? '');
  return { updated: dateOf('updated'), published: dateOf('published') };
}

/**
 * The object a logged activity embeds, when it is the sender's own: its id is
 * on the sender's origin and its `attributedTo` names the sender.
 *
 * An object named by id alone does not pass.
 */
export function ownNoteOf(
  json: string,
): { id: string; object: Record<string, unknown> } | undefined {
  const activity = parsedRecord(json);
  const object = activity?.['object'];
  if (activity === undefined || !isRecord(object)) return undefined;

  const id = uriOf(object);
  const sender = uriOf(activity['actor']);
  if (id === null || sender === null || !onSameOrigin(id, sender)) return undefined;

  const attributed = object['attributedTo'];
  const authors: unknown[] = Array.isArray(attributed) ? attributed : [attributed];
  return authors.some((author) => uriOf(author) === sender) ? { id, object } : undefined;
}

const PUBLIC = 'https://www.w3.org/ns/activitystreams#Public';

/**
 * Whether an address, or one in a list of them, is the Public collection.
 *
 * ActivityPub lets it be spelled in full, as `as:Public` and as `Public`. The
 * bare word is a relative URL to a JSON-LD reader, so it may also have been
 * resolved against `base`, the id of the document that said it.
 */
export function namesPublic(address: unknown, base: string | null): boolean {
  if (Array.isArray(address)) return address.some((one) => namesPublic(one, base));
  if (isRecord(address)) return namesPublic(address['id'] ?? address['@id'], base);
  if (typeof address !== 'string') return false;
  return (
    [PUBLIC, 'as:Public', 'Public'].includes(address) ||
    (base !== null && address === URL.parse('Public', base)?.href)
  );
}

/** Whether `to` or `cc` of an activity, or of the object it embeds, names the Public collection. */
export function isPublicActivity(json: string): boolean {
  const activity = parsedRecord(json);
  if (activity === undefined) return false;
  const base = uriOf(activity['id']);
  return [activity, activity['object']].some((said) => isAddressedToPublic(said, base));
}

function isAddressedToPublic(said: unknown, base: string | null): boolean {
  return isRecord(said) && namesPublic([said['to'], said['cc']], base);
}

/** The properties of an activity that name what it is about, or embed it. */
const OBJECTS = ['object', 'instrument', 'result', 'target', 'origin'] as const;

/** What an embedded object that is not public keeps, beside its own {@link OBJECTS}. */
const NAMES = ['@context', 'id', '@id', 'type', '@type', 'actor'] as const;

/**
 * An activity without the words of the objects it embeds that are not
 * addressed to the public. Each keeps what names it and what it is about, so
 * the `Follow` in an `Undo` still says who followed whom.
 */
export function withoutPrivateObjects(activity: Record<string, unknown>): Record<string, unknown> {
  const base = uriOf(activity['id']);
  const objectsOf = (one: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(
      OBJECTS.filter((name) => name in one).map((name) => [name, withoutWords(one[name])]),
    );
  const withoutWords = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(withoutWords);
    if (!isRecord(value) || isAddressedToPublic(value, base)) return value;
    const names = NAMES.filter((name) => name in value).map((name) => [name, value[name]]);
    return { ...Object.fromEntries(names), ...objectsOf(value) };
  };
  return { ...activity, ...objectsOf(activity) };
}

function onSameOrigin(left: string, right: string): boolean {
  if (!URL.canParse(left) || !URL.canParse(right)) return false;
  const { origin } = new URL(left);
  return origin !== 'null' && origin === new URL(right).origin;
}

/** What every note somebody created says, whatever else it is. */
function noteFrom(activity: InboxActivity):
  | {
      object: Record<string, unknown>;
      said: { id: string; url: string; actorId: string; html: string; published: Date };
    }
  | undefined {
  if (activity.activityType !== REPLY_ACTIVITY_TYPE) return undefined;

  const note = ownNoteOf(activity.json);
  if (note === undefined) return undefined;
  const { id, object } = note;

  const published = new Date(textOf(object['published']) ?? '');
  const received = new Date(activity.receivedAt);
  return {
    object,
    said: {
      id,
      url: uriOf(object['url']) ?? id,
      actorId: activity.actorId,
      html: wordsOf(object),
      published: Number.isNaN(published.getTime()) || published > received ? received : published,
    },
  };
}

/**
 * `@user@host` for an actor URL, or `undefined` when the URL implies none.
 *
 * A guess, and the last resort: a follower is named from the profile it
 * published when it followed, and anybody else from the profile the site
 * fetched when they were first heard from. This is for an actor
 * neither of those knows yet.
 *
 * An id whose last segment is a number implies nothing. A current Mastodon
 * mints `/ap/users/117132440785278319`, and a number is nobody's handle.
 */
export function actorHandle(actorId: string): string | undefined {
  let url: URL;
  try {
    url = new URL(actorId);
  } catch {
    return undefined;
  }

  const last = url.pathname
    .split('/')
    .filter((segment) => segment !== '')
    .pop();
  if (last === undefined || last === '' || /^\d+$/.test(last)) return undefined;
  return `@${last.replace(/^@/, '')}@${url.host}`;
}

/**
 * The best name an actor URL alone gives: the handle it implies, else the
 * server it is on, else the id itself. What a conversation shows for an actor
 * the site has no profile of.
 */
export function guessedName(actorId: string): string {
  const handle = actorHandle(actorId);
  if (handle !== undefined) return handle;
  try {
    return new URL(actorId).host;
  } catch {
    return actorId;
  }
}

/**
 * What a stored activity replies to, or `null` when it replies to nothing.
 *
 * This is the whole definition of the `in_reply_to` index column: it is
 * derived from the activity and never supplied, so a database rebuilt from the
 * inbox log holds exactly what the live one holds.
 *
 * JSON-LD lets `inReplyTo` be a string, a node object or an array of either,
 * and a compacted activity may carry the object as a bare id instead of
 * inlining it. Anything that is not a single absolute URI is no target, and
 * neither is what an object {@link ownNoteOf} turns away says it answers.
 */
export function replyTargetOf(json: string): string | null {
  return uriOf(ownNoteOf(json)?.object['inReplyTo']);
}

/**
 * The id of the note a logged activity delivers as a reply, or `null` when it
 * delivers none: what {@link replyFrom} names the reply, worked out from what
 * a row stores so the admin store can index its `/replies/` key.
 */
export function replyIdOf(activity: Pick<InboxActivity, 'activityType' | 'json'>): string | null {
  if (activity.activityType !== REPLY_ACTIVITY_TYPE) return null;
  return reviewTargetOf(activity.json) === null ? null : (ownNoteOf(activity.json)?.id ?? null);
}

/** The inlined object of a stored activity, or `undefined` when there is none. */
export function activityObject(json: string): Record<string, unknown> | undefined {
  const object = parsedRecord(json)?.['object'];
  return isRecord(object) ? object : undefined;
}

/**
 * The `published` date of the object an activity embeds, else of the activity.
 * `NaN` when neither has one.
 */
export function publishedAt(json: string): number {
  const said = activityObject(json)?.['published'] ?? parsedRecord(json)?.['published'];
  return Date.parse(textOf(said) ?? '');
}

/** The id of an activity's `instrument`. In a `QuoteRequest` that is the quoting post. */
export function instrumentOf(json: string): string | null {
  return uriOf(parsedRecord(json)?.['instrument']);
}

function parsedRecord(json: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(json);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    // A row whose JSON does not parse is not a reply. It is not anything.
    return undefined;
  }
}

/**
 * A JSON-LD value as the one absolute URI it names, or `null`.
 *
 * The three spellings a compacted document may use — a string, `{"id": …}`,
 * and either of those wrapped in an array — all mean the same thing here, and
 * the first of a list is the one that is kept: a note that answers several
 * things is shown under the first one it names.
 *
 * Exported for the inbox log's sake: every id column of the index is read out
 * of the stored activity by this, so what a rebuilt row says about an actor or
 * an object is what a live one says.
 */
export function uriOf(value: unknown): string | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = uriOf(item);
      if (found !== null) return found;
    }
    return null;
  }
  // A node object names its subject with `id`; a `Link` — which is how a note
  // often spells its `url` — names its target with `href`.
  if (isRecord(value)) return uriOf(value['id'] ?? value['@id'] ?? value['href']);
  if (typeof value !== 'string') return null;

  try {
    return new URL(value).href;
  } catch {
    return null;
  }
}

/** What an object says, as HTML: its `content`, or the one it gives for a language. */
export function wordsOf(object: Record<string, unknown>): string {
  return givenWords(object) ?? '';
}

function givenWords(object: Record<string, unknown>): string | undefined {
  return textOf(object['content']) ?? languageText(object['contentMap']);
}

/** A JSON-LD value as the one string it holds, or `undefined`. */
export function textOf(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = textOf(item);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (isRecord(value)) return textOf(value['@value']);
  return typeof value === 'string' ? value : undefined;
}

/**
 * One value out of a language map, which is how a compacted document spells a
 * property that named its language. Which language is not worth choosing: a
 * note is written in one, and the map holds that one.
 */
function languageText(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined;
  for (const entry of Object.values(value)) {
    const found = textOf(entry);
    if (found !== undefined) return found;
  }
  return undefined;
}
