import type { InboxRefusalReason, JsonLdDocument } from '../plugin.ts';
import type { Clock } from '../util/clock.ts';

/**
 * How far a signature's date may be from now before Fedify refuses it: its
 * default `signatureTimeWindow`, which neither the site's federation nor a
 * plugin's overrides.
 */
const SIGNATURE_TIME_WINDOW_MS = 60 * 60 * 1000;

/** How long one keyId's refusals after the first are counted rather than logged. */
export const REFUSAL_LOG_WINDOW_MS = 5 * 60 * 1000;

/** How many senders one window logs a refusal of each for. The refusals of the rest are only counted. */
export const REFUSAL_LOG_MAX_SENDERS = 1000;

/** How many characters of one value a line keeps. */
const VALUE_MAX_LENGTH = 200;

const OTHER_SENDERS = 'other senders';

/**
 * The log of inbox deliveries refused for their signature. One
 * instance serves the site's inboxes and every plugin's, so a peer retrying
 * at several of them is still one burst.
 */
export interface InboxRefusals {
  refused(request: Request, activity: JsonLdDocument, reason: InboxRefusalReason): void;
}

export interface InboxRefusalsOptions {
  now: Clock;
  warn: (line: string) => void;
}

interface Burst {
  readonly loggedAt: number;
  suppressed: number;
}

export function createInboxRefusals(options: InboxRefusalsOptions): InboxRefusals {
  const bursts = new Map<string, Burst>();
  let timer: NodeJS.Timeout | undefined;

  function sweep(at: number): void {
    for (const [sender, burst] of bursts) {
      if (at - burst.loggedAt < REFUSAL_LOG_WINDOW_MS) continue;
      bursts.delete(sender);
      if (burst.suppressed > 0) {
        options.warn(
          `Suppressed ${String(burst.suppressed)} more inbox refusals for ${sender} ` +
            `after the one logged at ${new Date(burst.loggedAt).toISOString()}`,
        );
      }
    }
  }

  function sweepWhenOver(at: number): void {
    const [oldest] = bursts.values();
    if (timer !== undefined || oldest === undefined) return;
    timer = setTimeout(
      () => {
        timer = undefined;
        const now = options.now().getTime();
        sweep(now);
        sweepWhenOver(now);
      },
      Math.max(1, oldest.loggedAt + REFUSAL_LOG_WINDOW_MS - at),
    );
    timer.unref();
  }

  function log(sender: string, burst: Burst, line: string): void {
    bursts.set(sender, burst);
    sweepWhenOver(burst.loggedAt);
    options.warn(line);
  }

  return {
    refused(request, activity, reason) {
      const at = options.now().getTime();
      sweep(at);

      const keyId =
        'keyId' in reason && reason.keyId !== undefined ? printable(reason.keyId.href) : 'none';
      const actor = printable(idOf(activity.actor));
      const sender = keyId === 'none' ? `keyId=none (actor ${actor})` : `keyId=${keyId}`;
      const full = bursts.size >= REFUSAL_LOG_MAX_SENDERS;
      const burst = bursts.get(sender) ?? (full ? bursts.get(OTHER_SENDERS) : undefined);
      if (burst !== undefined) {
        burst.suppressed += 1;
        return;
      }
      if (full) {
        log(
          OTHER_SENDERS,
          { loggedAt: at, suppressed: 1 },
          `Refused inbox POSTs from more than ${String(REFUSAL_LOG_MAX_SENDERS)} senders; ` +
            'counting the refusals of other senders',
        );
        return;
      }

      log(
        sender,
        { loggedAt: at, suppressed: 0 },
        `Refused an inbox POST to ${printable(new URL(request.url).pathname)}: ` +
          `${describe(request, reason, at)}; keyId=${keyId} actor=${actor} ` +
          `type=${printable(typeOf(activity.type))} id=${printable(idOf(activity.id))}`,
      );
    },
  };
}

/**
 * A value from the request as a log line carries it: without control, format
 * and line separator characters, and cut. Built one character at a time so
 * the result is a string of its own: a slice would keep the whole value in
 * memory for as long as it is a key.
 */
function printable(value: string): string {
  const kept = Array.from(value.slice(0, VALUE_MAX_LENGTH)).filter(
    (character) => !/[\p{C}\p{Zl}\p{Zp}]/u.test(character),
  );
  return `${kept.join('')}${value.length > VALUE_MAX_LENGTH ? '…' : ''}`;
}

function describe(request: Request, reason: InboxRefusalReason, at: number): string {
  switch (reason.type) {
    case 'keyFetchError':
      return 'status' in reason.result
        ? `key not fetchable (HTTP ${String(reason.result.status)})`
        : `key not fetchable (${printable(`${reason.result.error.name}: ${reason.result.error.message}`)})`;
    case 'invalidSignature': {
      const stale = staleDate(request, at);
      return stale === undefined ? 'signature mismatch' : `date out of range (${stale})`;
    }
    case 'noSignature':
      return 'no signature';
  }
}

function staleDate(request: Request, at: number): string | undefined {
  const outside = (time: number) => Math.abs(time - at) > SIGNATURE_TIME_WINDOW_MS;

  const header = request.headers.get('date');
  if (header !== null) {
    const time = Date.parse(header);
    return Number.isNaN(time) || !outside(time) ? undefined : `Date ${printable(header)}`;
  }
  const created = /;created=(\d+)/.exec(request.headers.get('signature-input') ?? '')?.[1];
  if (created === undefined) return undefined;
  const time = Number(created) * 1000;
  if (!outside(time)) return undefined;
  const date = new Date(time);
  return `created ${Number.isNaN(date.getTime()) ? printable(created) : date.toISOString()}`;
}

function idOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return idOf(value[0]);
  if (typeof value === 'object' && value !== null && 'id' in value) return idOf(value.id);
  return 'none';
}

function typeOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return 'none';
}
