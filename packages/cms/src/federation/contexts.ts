import { preloadedContexts } from '@fedify/fedify';
import type { DocumentLoader } from '@fedify/fedify';

/**
 * What the LitePub context of Pleroma and Akkoma defines, as far as the site
 * reads it: their actors name `publicKey` through nothing else.
 */
const LITEPUB = {
  '@context': [
    'https://www.w3.org/ns/activitystreams',
    'https://w3id.org/security/v1',
    {
      litepub: 'http://litepub.social/ns#',
      toot: 'http://joinmastodon.org/ns#',
      schema: 'http://schema.org#',
      fedibird: 'http://fedibird.com/ns#',
      misskey: 'https://misskey-hub.net/ns#',
      ChatMessage: 'litepub:ChatMessage',
      EmojiReact: 'litepub:EmojiReact',
      Emoji: 'toot:Emoji',
      Hashtag: 'as:Hashtag',
      PropertyValue: 'schema:PropertyValue',
      value: 'schema:value',
      alsoKnownAs: { '@id': 'as:alsoKnownAs', '@type': '@id' },
      discoverable: 'toot:discoverable',
      featured: { '@id': 'toot:featured', '@type': '@id' },
      manuallyApprovesFollowers: 'as:manuallyApprovesFollowers',
      quoteUri: 'fedibird:quoteUri',
      quoteUrl: 'as:quoteUrl',
      _misskey_quote: 'misskey:_misskey_quote',
      sensitive: 'as:sensitive',
    },
  ],
};

/** Each Pleroma or Akkoma instance names the copy on its own host. */
const LITEPUB_PATH = /^\/schemas\/litepub-[\d.]+\.jsonld$/;
const LITEPUB_HOST = 'litepub.social';

const SECURITY = preloadedContexts['https://w3id.org/security/v1'];

const known = new Map(
  Object.entries(preloadedContexts).map(([url, context]) => [nameOf(new URL(url)), context]),
);

/**
 * Answers every JSON-LD context without a request, so reading a document needs
 * nothing but the document.
 *
 * A context the site does not hold reads as the security vocabulary, because an
 * actor may define `publicKey` through nothing else. That redefines no term of
 * ActivityStreams, so the document still reads by the contexts beside it.
 */
export const heldContexts: DocumentLoader = (url) => {
  const named = new URL(url);
  const document =
    known.get(nameOf(named)) ??
    (LITEPUB_PATH.test(named.pathname) || named.hostname === LITEPUB_HOST ? LITEPUB : SECURITY);
  return Promise.resolve({ contextUrl: null, documentUrl: url, document });
};

/** The address without its scheme or fragment: senders spell one context both ways. */
function nameOf(url: URL): string {
  return `${url.host}${url.pathname}${url.search}`;
}
