import { randomUUID } from 'node:crypto';
import path from 'node:path';

import type { Context } from '@fedify/fedify';
import { QuoteAuthorization } from '@fedify/vocab';

import {
  readFileIfPresentSync,
  withCrossProcessLock,
  withFileLock,
  writeFileAtomicallySync,
} from '../files/atomic.ts';
import { createCachedFile } from '../files/cached-file.ts';
import { lockFileFor, withLockFile } from '../files/lock-file.ts';
import type { User } from '../site/users.ts';
import type { AdminStore, InboxActivity } from '../store/admin-store.ts';
import { instrumentOf } from '../store/inbox-replies.ts';
import { messageOf } from '../util/errors.ts';
import { actorId } from './actor.ts';
import type { FederationContextData } from './federation.ts';
import { naturalObjectId } from './object-ids.ts';
import { federatedUsernames, userDirectory } from './records.ts';

/**
 * Quote approvals (FEP-044f), as files, which are the truth.
 *
 * Mastodon 4.5 shows a quote only once the quoted author's server has stamped
 * it: an `Accept` of the `QuoteRequest` whose `result` is a
 * `QuoteAuthorization`, dereferenceable by anybody who can see the post. The
 * stamp is a promise the site keeps for as long as the quote stands, so each
 * one is written to `content/_data/federation/{username}/quotes.json`, beside
 * the followers of the author who granted it, and served from there.
 */

/** One quote this site's author let somebody make of one of their posts. */
export interface QuoteAuthorizationRecord {
  /** The stamp's own name, the last segment of its URL. */
  readonly id: string;
  /** The quoting post: the stamp's `interactingObject`. */
  readonly quote: string;
  /** This site's post it quotes: the stamp's `interactionTarget`. */
  readonly post: string;
  /** The `QuoteRequest` this approval was created for. {@link undoneRequests} finds repeats. */
  readonly request: string;
  /** Who quoted, the only actor that may take the quote back. */
  readonly actor: string;
  /** When the site approved it. */
  readonly authorizedAt: string;
}

/** What a quote is asked for with: everything but the name the site gives it. */
export type QuoteAsked = Omit<QuoteAuthorizationRecord, 'id' | 'authorizedAt'>;

export interface QuoteApproval {
  readonly record: QuoteAuthorizationRecord;
  readonly created: boolean;
}

/** What a user's quote approvals file is called, inside their own directory. */
export const QUOTES_FILE = 'quotes.json';

/** The absolute path of one user's `content/_data/federation/{username}/quotes.json`. */
export function quotesFile(contentDir: string, username: string): string {
  return path.join(contentDir, ...userDirectory(username).split('/'), QUOTES_FILE);
}

/**
 * One user's quote approvals, oldest first. A missing file is none; a damaged
 * one throws naming the file, since reading it as empty would silently
 * withdraw every stamp the user ever gave.
 */
export function readQuoteAuthorizations(
  contentDir: string,
  username: string,
): QuoteAuthorizationRecord[] {
  return parseQuotes(quotesFile(contentDir, username));
}

function parseQuotes(file: string): QuoteAuthorizationRecord[] {
  const source = readFileIfPresentSync(file);
  if (source === undefined) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    throw new Error(`${file} could not be read as JSON: ${messageOf(error)}.`, { cause: error });
  }
  if (!Array.isArray(parsed) || !parsed.every(isQuoteAuthorization)) {
    throw new Error(`${file} should be a list of quote approvals, one object per quote.`);
  }
  return parsed;
}

const cache = createCachedFile<readonly QuoteAuthorizationRecord[]>(
  parseQuotes,
  'Its quotes are not shown, and nothing is written to it, until it is fixed.',
);

/**
 * Every user's quote approvals, which is every quote the site vouches for. A
 * damaged file is left out, with a warning, so it costs the pages its quotes and
 * nothing else.
 */
export function readAllQuoteAuthorizations(contentDir: string): QuoteAuthorizationRecord[] {
  return federatedUsernames(contentDir).flatMap(
    (username) => cache.read(quotesFile(contentDir, username)) ?? [],
  );
}

const FIELDS = ['id', 'quote', 'post', 'request', 'actor', 'authorizedAt'] as const;

function isQuoteAuthorization(value: unknown): value is QuoteAuthorizationRecord {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Record<string, unknown>;
  return FIELDS.every((field) => typeof entry[field] === 'string' && entry[field] !== '');
}

/**
 * Approve one quote of one user's post, or hand back the approval it already
 * has. Keyed by the quote, the post and the account, so a redelivered or repeated
 * request gets the same stamp.
 *
 * `stands` is called while the file is locked. When it returns false, nothing is
 * approved. An `Undo` or a `Delete` is logged before it revokes the approval, so
 * `stands` sees it or the revocation follows.
 */
export function authorizeQuote(
  contentDir: string,
  username: string,
  asked: QuoteAsked,
  now: Date,
): Promise<QuoteApproval>;
export function authorizeQuote(
  contentDir: string,
  username: string,
  asked: QuoteAsked,
  now: Date,
  stands: () => boolean,
): Promise<QuoteApproval | undefined>;
export async function authorizeQuote(
  contentDir: string,
  username: string,
  asked: QuoteAsked,
  now: Date,
  stands: () => boolean = () => true,
): Promise<QuoteApproval | undefined> {
  const file = quotesFile(contentDir, username);
  return await withCrossProcessLock(file, () => {
    if (!stands()) return undefined;
    const held = readQuoteAuthorizations(contentDir, username);
    const existing = held.find(
      ({ quote, post, actor }) =>
        quote === asked.quote && post === asked.post && actor === asked.actor,
    );
    if (existing !== undefined) return { record: existing, created: false };

    const stored: QuoteAuthorizationRecord = {
      id: randomUUID(),
      ...asked,
      authorizedAt: now.toISOString(),
    };
    writeFileAtomicallySync(file, quotesJson([...held, stored]), { durable: true });
    return { record: stored, created: true };
  });
}

/**
 * Withdraw every approval `taken` picks out, whichever user gave it: the quote
 * was deleted or its request undone, and a stamp for a quote that no longer
 * stands is one nobody should be shown. A damaged file is left as it is, and the
 * other users' files are still gone through.
 */
export async function revokeQuotes(
  contentDir: string,
  taken: (record: QuoteAuthorizationRecord) => boolean,
): Promise<QuoteAuthorizationRecord[]> {
  const revoked: QuoteAuthorizationRecord[] = [];
  for (const username of federatedUsernames(contentDir)) {
    const file = quotesFile(contentDir, username);
    await withFileLock(file, async () => {
      // Most activities withdraw no quote, and those need no lock file.
      if (cache.read(file)?.some(taken) !== true) return;
      await withLockFile(lockFileFor(file), () => {
        const held = readQuoteAuthorizations(contentDir, username);
        const kept = held.filter((record) => !taken(record));
        writeFileAtomicallySync(file, quotesJson(kept), { durable: true });
        revoked.push(...held.filter(taken));
        return Promise.resolve();
      });
    });
  }
  return revoked;
}

/**
 * Whether the quoting account has undone a request for this quote of this post. A
 * server can ask again under a new id, and the approval records one request only. An
 * `Undo` of another request counts when it arrived at or after the approval. The
 * request may name the post by any id the post was federated under.
 */
export function undoneRequests(admin: AdminStore): (record: QuoteAuthorizationRecord) => boolean {
  const rowsBy = new Map<string, readonly InboxActivity[]>();
  return ({ actor, quote, post, request, authorizedAt }) => {
    if (admin.isTakenBack([request], actor)) return true;
    const rows = rowsBy.get(actor) ?? admin.listActivitiesBy(actor);
    rowsBy.set(actor, rows);
    const undone = new Set(
      rows
        .filter(({ activityType, receivedAt }) => {
          return activityType === 'Undo' && Date.parse(receivedAt) >= Date.parse(authorizedAt);
        })
        .map(({ objectId }) => objectId),
    );
    return rows.some(
      ({ activityType, activityId, objectId, json }) =>
        activityType === 'QuoteRequest' &&
        activityId !== null &&
        undone.has(activityId) &&
        objectId !== null &&
        naturalObjectId(objectId) === naturalObjectId(post) &&
        instrumentOf(json) === quote,
    );
  };
}

/** One approval as the `QuoteAuthorization` a peer dereferences. */
export function quoteAuthorization(
  context: Context<FederationContextData>,
  user: User,
  record: QuoteAuthorizationRecord,
): QuoteAuthorization {
  return new QuoteAuthorization({
    id: context.getObjectUri(QuoteAuthorization, { identifier: user.username, id: record.id }),
    attribution: actorId(context, user),
    interactingObject: new URL(record.quote),
    interactionTarget: new URL(record.post),
  });
}

function quotesJson(records: readonly QuoteAuthorizationRecord[]): string {
  return `${JSON.stringify(records, null, 2)}\n`;
}
