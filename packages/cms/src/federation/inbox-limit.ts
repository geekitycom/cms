/**
 * How many activities another server may deliver to the site.
 *
 * Every activity whose signature was verified is counted, by the host of the
 * account it is from. Before that the host is only a claim, and counting claims
 * would let one server use up what another is allowed.
 */

/** How many activities one host may deliver in {@link INBOX_LIMIT_WINDOW_SECONDS}. */
export const DEFAULT_INBOX_ACTIVITIES_PER_HOST = 1000;

/** Ten minutes. */
export const INBOX_LIMIT_WINDOW_SECONDS = 600;

/** How many times that all the hosts under one domain may deliver between them. */
export const DOMAIN_FACTOR = 5;

/** Counts one more under a key, and says how many seconds to wait once there were too many. */
interface Counter {
  take(key: string): number | undefined;
}

export interface InboxLimit {
  /** Count one activity from this account. For one too many, how many seconds to wait. */
  take(actorId: URL): number | undefined;
}

/** An activity refused for now, because its host delivered too many. */
export class InboxLimitError extends Error {
  readonly retryAfter: number;

  constructor(retryAfter: number) {
    super('This server has delivered too many activities.');
    this.name = 'InboxLimitError';
    this.retryAfter = retryAfter;
  }
}

/**
 * Somebody with a domain can have any number of hosts under it, so the last two
 * labels of the name are counted as well, with more room, because servers that
 * have nothing to do with each other share some of those.
 */
export function createInboxLimit(perHost: Counter, perDomain: Counter): InboxLimit {
  return {
    take({ hostname }) {
      const domain = hostname.split('.').slice(-2).join('.');
      return perHost.take(hostname) ?? perDomain.take(domain);
    },
  };
}

/** The answer to a delivery that is over the limit, which the sender's server tries again later. */
export function tooManyDeliveries({ retryAfter }: InboxLimitError): Response {
  return new Response('Too many deliveries from this server. Try again later.\n', {
    status: 429,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'retry-after': String(retryAfter) },
  });
}
