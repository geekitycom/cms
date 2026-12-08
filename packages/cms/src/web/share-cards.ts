import type { Context, Next } from 'hono';

import type { Document } from '../content/document.ts';
import { publicDocumentAt } from '../content/permalinks.ts';
import { postShareCard, SHARE_CARD_NAME, shareCardFile } from '../images/share-cards.ts';
import type { PostShareCard } from '../images/share-cards.ts';
import {
  ASSET_VERSION_PARAM,
  assetReply,
  IMMUTABLE_ASSET,
  THEME_ASSET_MAX_AGE,
} from '../theme/assets.ts';
import type { GeekityEnv } from './env.ts';
import { requestPath } from './request.ts';

/** The route a post's card is served at: any path ending in {@link SHARE_CARD_NAME}. */
export const SHARE_CARD_ROUTE = `/:card{.+/${SHARE_CARD_NAME.replace('.', '\\.')}}`;

/** The card a document is shared with in this request, or `undefined` when it has none. */
export function requestShareCard(
  c: Context<GeekityEnv>,
  document: Document,
): PostShareCard | undefined {
  return postShareCard({
    config: c.var.config,
    post: document,
    now: c.var.store.now(),
    site: c.var.renderer.site(),
    tokens: c.var.renderer.siteColors()?.tokens.light,
  });
}

/**
 * A post's share card, drawn on the spot when the cached one is out of date.
 *
 * A URL whose `v` is the card's current version is cached for a year, which
 * is what the head names; any other `v`, or none, gets the current card for
 * an hour. A path that is not a carded post's goes on to the not-found
 * handler, so a document or a redirect there still answers.
 */
export async function shareCard(c: Context<GeekityEnv>, next: Next): Promise<Response | undefined> {
  const pathname = requestPath(c);
  const permalink = pathname.slice(0, -SHARE_CARD_NAME.length);
  const document = publicDocumentAt(c.var.store, permalink);
  const card = document === undefined ? undefined : requestShareCard(c, document);
  const asset = card === undefined ? undefined : await shareCardFile(card);
  if (card === undefined || asset === undefined) {
    await next();
    return undefined;
  }

  const fingerprinted = c.req.query(ASSET_VERSION_PARAM) === card.version;
  const options = fingerprinted ? IMMUTABLE_ASSET : { maxAge: THEME_ASSET_MAX_AGE };
  return assetReply(asset, c.req.raw.headers, options);
}
