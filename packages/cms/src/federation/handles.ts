import type { Context } from '@fedify/fedify';
import { isActor } from '@fedify/vocab';
import type { Actor } from '@fedify/vocab';

import { isWebUrl } from '../content/enclosure.ts';
import { handleDirectory, rememberHandles } from '../content/handles.ts';
import type { ResolvedHandle } from '../content/handles.ts';
import { handlesIn } from '../content/markdown.ts';
import { oneLineMessageOf } from '../util/errors.ts';
import type { FederationContextData } from './federation.ts';
import { siteLoaders } from './site-loaders.ts';

/** How long one save waits for the handles it names to resolve. */
export const HANDLE_TIMEOUT_MS = 5_000;

/** Resolve and store the handles a body names that the directory does not know yet. */
export type HandleLearner = (body: string) => Promise<void>;

/**
 * The site's {@link HandleLearner}: WebFinger for each new
 * `@user@host`, then the actor it points at, fetched signed as the site's first
 * account for a server in authorized fetch mode.
 *
 * It runs before the file is written, so the first parse of the post already
 * links the handle and its first `Create` already mentions the account. A
 * handle that does not resolve in time is left out and asked about again at
 * the next save; the save itself never fails over one.
 */
export function handleLearner(
  contextOf: () => Promise<Context<FederationContextData>>,
  logger: { warn(message: string): void } = console,
): HandleLearner {
  return async (body) => {
    const context = await contextOf();
    const { contentDir } = context.data.config;
    const known = handleDirectory(contentDir);
    const unknown = handlesIn(body).filter((handle) => known(handle) === undefined);
    if (unknown.length === 0) return;

    const signal = AbortSignal.timeout(HANDLE_TIMEOUT_MS);
    const options = { ...(await siteLoaders(context, signal)), signal };

    const resolved = await Promise.all(
      unknown.map(async (handle): Promise<[string, ResolvedHandle] | undefined> => {
        try {
          const actor = await context.lookupObject(`@${handle}`, options);
          if (!isActor(actor) || actor.id === null || actor.inboxId === null) {
            logger.warn(`@${handle} did not resolve to a fediverse account.`);
            return undefined;
          }
          if (!(await answersFor(context, handle, actor.id, actor, signal))) {
            logger.warn(`@${handle} resolved to ${actor.id.href}, whose server does not claim it.`);
            return undefined;
          }
          const url = (actor.url instanceof URL ? actor.url : actor.url?.href)?.href;
          const sharedInbox = actor.endpoints?.sharedInbox?.href;
          return [
            handle,
            {
              profile: url !== undefined && isWebUrl(url) ? url : actor.id.href,
              actor: actor.id.href,
              inbox: actor.inboxId.href,
              ...(sharedInbox === undefined ? {} : { sharedInbox }),
            },
          ];
        } catch (thrown) {
          logger.warn(`Could not resolve @${handle}: ${oneLineMessageOf(thrown)}`);
          return undefined;
        }
      }),
    );
    const found = resolved.filter((entry) => entry !== undefined);
    if (found.length === 0) return;
    try {
      await rememberHandles(contentDir, Object.fromEntries(found));
    } catch (thrown) {
      const names = found.map(([handle]) => `@${handle}`).join(', ');
      logger.warn(`Could not remember ${names}: ${oneLineMessageOf(thrown)}`);
    }
  };
}

/**
 * Whether the actor a handle's WebFinger pointed at is that handle's account:
 * it lives on the handle's host, or its own host's WebFinger names the handle,
 * which is how a server whose handles use another domain publishes them.
 */
async function answersFor(
  context: Context<FederationContextData>,
  handle: string,
  id: URL,
  actor: Actor,
  signal: AbortSignal,
): Promise<boolean> {
  const host = handle.slice(handle.lastIndexOf('@') + 1).toLowerCase();
  if (id.host === host) return true;
  if (actor.preferredUsername === null) return false;
  const descriptor = await context.lookupWebFinger(
    `acct:${actor.preferredUsername.toString()}@${id.host}`,
    { signal },
  );
  const claims = [descriptor?.subject, ...(descriptor?.aliases ?? [])];
  return (
    claims.some((claim) => claim?.toLowerCase() === `acct:${handle.toLowerCase()}`) &&
    (descriptor?.links ?? []).some((link) => link.rel === 'self' && link.href === id.href)
  );
}

/** One account a post mentions: the handle as `user@host` and what it resolved to. */
export interface MentionedAccount {
  readonly handle: string;
  readonly account: ResolvedHandle;
}

/** The resolved accounts a post's body mentions, in the order it names them. */
export function mentionedAccounts(body: string, contentDir: string): MentionedAccount[] {
  const directory = handleDirectory(contentDir);
  return handlesIn(body).flatMap((handle) => {
    const account = directory(handle);
    return account === undefined ? [] : [{ handle, account }];
  });
}
