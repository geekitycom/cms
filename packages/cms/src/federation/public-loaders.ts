import {
  getAuthenticatedDocumentLoader,
  getDocumentLoader,
  kvCache,
  preloadedContexts,
  UrlError,
} from '@fedify/fedify';
import type {
  AuthenticatedDocumentLoaderFactory,
  DocumentLoader,
  FederationOptions,
  HttpMessageSignaturesSpec,
  HttpMessageSignaturesSpecDeterminer,
  KvStore,
} from '@fedify/fedify';

import { publicHost } from '../util/public-address.ts';
import type { HostLookup } from '../util/public-address.ts';
import { heldContexts } from './contexts.ts';

type LoaderFactories = Required<
  Pick<
    FederationOptions<unknown>,
    'documentLoaderFactory' | 'contextLoaderFactory' | 'authenticatedDocumentLoaderFactory'
  >
>;

type SigningKey = Parameters<AuthenticatedDocumentLoaderFactory>[0]['privateKey'];

const SPEC_PREFIX = ['_fedify', 'httpMessageSignaturesSpec'] as const;

/**
 * Fedify's own document loaders, as it builds them by default, with each URL's host
 * first checked by {@link publicHost} through `lookup`, so the addresses an
 * operator denied are refused as well as the private ones Fedify knows.
 *
 * Only the URL a loader is handed is checked this way: a redirect it follows
 * is checked by Fedify alone. JSON-LD contexts are never fetched; see
 * {@link heldContexts}.
 *
 * `publishedKeyId` gives the key id to sign with for a private key, in place of
 * the one Fedify derives from the actor's path.
 */
export function publicLoaders(
  lookup: HostLookup,
  kv: KvStore,
  publishedKeyId: (privateKey: SigningKey) => URL | undefined,
): LoaderFactories {
  const guard =
    (loader: DocumentLoader): DocumentLoader =>
    async (url, options) => {
      if (
        !(url in preloadedContexts) &&
        !(await publicHost(new URL(url).hostname, lookup, options?.signal))
      ) {
        throw new UrlError(`${url} is not on a public address`);
      }
      return await loader(url, options);
    };

  const specDeterminer: HttpMessageSignaturesSpecDeterminer = {
    determineSpec: async (origin) =>
      (await kv.get<HttpMessageSignaturesSpec>([...SPEC_PREFIX, origin])) ?? 'rfc9421',
    rememberSpec: async (origin, spec) => {
      await kv.set([...SPEC_PREFIX, origin], spec, { ttl: Temporal.Duration.from({ days: 90 }) });
    },
  };

  return {
    documentLoaderFactory: (options) =>
      kvCache({
        loader: guard(getDocumentLoader({ ...options, allowPrivateAddress: false })),
        kv,
        kind: 'object',
      }),
    contextLoaderFactory: () => heldContexts,
    authenticatedDocumentLoaderFactory: (identity, options) =>
      guard(
        getAuthenticatedDocumentLoader(
          { ...identity, keyId: publishedKeyId(identity.privateKey) ?? identity.keyId },
          { ...options, allowPrivateAddress: false, specDeterminer },
        ),
      ),
  };
}
