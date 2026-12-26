import { isRecord } from '../util/guards.ts';
import { ownNoteOf, QUOTE_PROPERTIES, textOf, uriOf, wordsOf } from '../store/inbox-replies.ts';

/**
 * The largest activity the inbox log keeps whole, in bytes of JSON. A post of
 * 100,000 characters fits, once the copy of its text some servers send beside it
 * is gone.
 */
export const MAX_LOGGED_ACTIVITY_BYTES = 256 * 1024;

/** How many addressees a reduced activity keeps, the public collection first. */
const ADDRESSEES_KEPT = 10;

const PUBLIC_NAMES = new Set([
  'https://www.w3.org/ns/activitystreams#Public',
  'as:Public',
  'Public',
]);

/**
 * An activity as the log keeps it, or `undefined` for one it cannot keep.
 *
 * Up to {@link MAX_LOGGED_ACTIVITY_BYTES} that is the activity as it is. A
 * larger one is reduced to what the site reads: who did what to what, when, what
 * it answers or quotes, whom it is addressed to, and its words. Words that still
 * do not fit are cut short and end in an ellipsis; the reader finds the rest at
 * the note's own URL, which is kept. The same activity always comes out the
 * same, so one delivered again is recognised.
 */
export function fitToLog(json: string): string | undefined {
  if (fits(json)) return json;
  let activity: unknown;
  try {
    activity = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!isRecord(activity)) return undefined;

  const { object } = activity;
  if (!isRecord(object)) return ifFits({ ...factsOf(activity), object: idOf(object) });

  const facts = { ...factsOf(activity), object: idOf(object['object']) };
  const reduced = {
    ...factsOf(object),
    object: idOf(object['object']),
    attributedTo: ownNoteOf(json) === undefined ? idOf(object['attributedTo']) : facts.actor,
    name: textOf(object['name']),
    ...Object.fromEntries(QUOTE_PROPERTIES.map((property) => [property, idOf(object[property])])),
  };
  const words = wordsOf(object);
  for (let length = words.length; length > 0;) {
    const content = length === words.length ? words : cutShort(words, length);
    const written = JSON.stringify({ ...facts, object: { ...reduced, content } });
    if (fits(written)) return written;
    const share = MAX_LOGGED_ACTIVITY_BYTES / Buffer.byteLength(written);
    length = Math.min(length - 1, Math.floor(length * share));
  }
  return ifFits({ ...facts, object: reduced });
}

/** What any object says about itself, each as one short value. */
function factsOf(node: Record<string, unknown>) {
  return {
    '@context': 'https://www.w3.org/ns/activitystreams',
    id: idOf(node['id']),
    type: node['type'],
    actor: idOf(node['actor']),
    inReplyTo: idOf(node['inReplyTo']),
    url: idOf(node['url']),
    published: textOf(node['published']),
    updated: textOf(node['updated']),
    to: addresseesOf(node['to']),
    cc: addresseesOf(node['cc']),
  };
}

function idOf(value: unknown): string | undefined {
  return uriOf(value) ?? undefined;
}

function addresseesOf(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  const named = (Array.isArray(value) ? value : [value]).filter((one) => typeof one === 'string');
  const [publicly, others] = [true, false].map((wanted) =>
    named.filter((one) => PUBLIC_NAMES.has(one) === wanted),
  );
  return [...(publicly ?? []), ...(others ?? [])].slice(0, ADDRESSEES_KEPT);
}

/** The start of some HTML, not ending inside a tag or half a character. */
function cutShort(html: string, length: number): string {
  let start = html.slice(0, length).replace(/[\uD800-\uDBFF]$/, '');
  if (start.lastIndexOf('<') > start.lastIndexOf('>'))
    start = start.slice(0, start.lastIndexOf('<'));
  return `${start}…`;
}

function ifFits(activity: Record<string, unknown>): string | undefined {
  const json = JSON.stringify(activity);
  return fits(json) ? json : undefined;
}

function fits(json: string): boolean {
  return Buffer.byteLength(json) <= MAX_LOGGED_ACTIVITY_BYTES;
}
