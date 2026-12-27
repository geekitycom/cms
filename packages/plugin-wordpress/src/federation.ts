import { createFederation, getAuthenticatedDocumentLoader } from '@fedify/fedify';
import type {
  Context,
  Federation,
  HttpMessageSignaturesSpec,
  HttpMessageSignaturesSpecDeterminer,
  KvStore,
} from '@fedify/fedify';
import { Activity, Create, Person, Undo } from '@fedify/vocab';
import type {
  JsonLdDocument,
  PluginFederationContext,
  PluginFederationMiddleware,
} from '@geekity/cms/plugin';

import {
  WORDPRESS_ACTOR_PATH,
  WORDPRESS_FOLLOWERS_PATH,
  WORDPRESS_FOLLOWING_PATH,
  WORDPRESS_INBOX_PATH,
  WORDPRESS_OUTBOX_PATH,
  WORDPRESS_SHARED_INBOX_PATH,
  wordPressRequestTarget,
} from './records.ts';
import type { WordPressRecords } from './records.ts';

/**
 * The WordPress ActivityPub plugin's paths, served while this plugin is
 * enabled.
 *
 * A follower's server delivers to the inbox URL it cached from the actor
 * document, and replaces it only when it next refetches the actor. A site that
 * moved here from the plugin therefore goes on being delivered to at
 * `/wp-json/activitypub/1.0/actors/2/inbox` and `/wp-json/activitypub/1.0/inbox`
 * for as long as those caches last, and that is **cache rather than
 * identity**: the site carries the plugin's layout until the caches have
 * moved on, and then the plugin is disabled.
 *
 * Everything a peer reads back is the canonical identity. The actor served at
 * `…/actors/2` is the same `Person` the author URL serves, same `id`, same
 * canonical `inbox`, so a peer that refetches here learns the new endpoints.
 *
 * A Fedify federation of the plugin's own is how a second inbox path gets
 * signature verification at all: one federation has exactly one pair of inbox
 * listeners. It shares the site federation's KV store and the key an activity is
 * remembered by, so one `Follow` redelivered to `andrew`'s inbox and to `2`'s is
 * handled once.
 *
 * Every document crosses from the site as JSON-LD and is parsed here with
 * this plugin's own vocabulary, because a bundled plugin carries its own copy
 * of Fedify and the site's objects are not instances of this copy's classes.
 */
export function wordPressFederation(records: WordPressRecords): PluginFederationMiddleware {
  let federation: Federation<PluginFederationContext> | undefined;

  return async (context, next) => {
    const target = wordPressRequestTarget(new URL(context.request.url).pathname);
    if (target === undefined) return await next();

    await records.recordRequest({
      target,
      username:
        target.wordpressActorId === undefined
          ? undefined
          : records.userByNumber(context.site, target.wordpressActorId),
      at: context.now(),
    });

    federation ??= build(context, records);
    return await federation.fetch(context.request, {
      contextData: context,
      onNotFound: next,
      async onNotAcceptable() {
        const response = await next();
        if (response.status !== 404) return response;
        return new Response('Not acceptable', {
          status: 406,
          headers: { 'content-type': 'text/plain', vary: 'Accept' },
        });
      },
    });
  };
}

/**
 * Which signature format each server accepts, kept under the keys Fedify's own
 * loader uses. Fedify gives a custom loader none, and it would then try the
 * newest format first on every read.
 */
function rememberedSpecs(kv: KvStore): HttpMessageSignaturesSpecDeterminer {
  const keyOf = (origin: string) => ['_fedify', 'httpMessageSignaturesSpec', origin] as const;
  return {
    determineSpec: async (origin) =>
      (await kv.get<HttpMessageSignaturesSpec>(keyOf(origin))) ?? 'rfc9421',
    rememberSpec: (origin, spec) =>
      kv.set(keyOf(origin), spec, { ttl: Temporal.Duration.from({ days: 90 }) }),
  };
}

/**
 * The compatibility federation: the plugin's inbox and collections, mapped to
 * users by the number WordPress gave them. Nothing else is registered:
 * WebFinger, NodeInfo and the actor's real endpoints belong to the site.
 */
function build(
  first: PluginFederationContext,
  records: WordPressRecords,
): Federation<PluginFederationContext> {
  // Fedify names a personal inbox's signing key under the plugin's path, where
  // no actor document publishes it.
  const publishedKeyIds = new WeakMap<object, URL>();
  const federation = createFederation<PluginFederationContext>({
    kv: first.kv,
    origin: new URL(first.site.baseUrl).origin,
    // Fedify takes no loader of ours together with `allowPrivateAddress`.
    ...(first.allowPrivateAddress
      ? { allowPrivateAddress: true }
      : {
          authenticatedDocumentLoaderFactory: (identity, options) =>
            getAuthenticatedDocumentLoader(
              { ...identity, keyId: publishedKeyIds.get(identity.privateKey) ?? identity.keyId },
              { ...options, specDeterminer: rememberedSpecs(first.kv) },
            ),
        }),
  });

  async function signingKeys(context: PluginFederationContext, username: string) {
    const [actor, pairs] = await Promise.all([context.actor(username), context.keyPairs(username)]);
    const id = actor?.['id'];
    const [rsa] = pairs;
    if (typeof id !== 'string' || rsa === undefined) return { pairs };
    const signer = { keyId: new URL(`${id}#main-key`), privateKey: rsa.privateKey };
    return { pairs, signer };
  }

  /**
   * The username behind the identifier in a path Fedify matched, which on the
   * plugin's paths is the number WordPress gave the user.
   */
  function usernameOfWordPressNumber(
    context: { data: PluginFederationContext },
    wordpressNumber: string,
  ) {
    return records.userByNumber(context.data.site, wordpressNumber);
  }

  /** What parsing a document from the site with this copy's vocabulary needs. */
  function loaders(context: Context<PluginFederationContext>) {
    return { documentLoader: context.documentLoader, contextLoader: context.contextLoader };
  }

  federation
    .setActorDispatcher(WORDPRESS_ACTOR_PATH, async (context, identifier) => {
      const username = usernameOfWordPressNumber(context, identifier);
      if (username === undefined) return null;
      const actor = await context.data.actor(username);
      return actor === undefined ? null : await Person.fromJsonLd(actor, loaders(context));
    })
    .setKeyPairsDispatcher(async (context, identifier) => {
      const username = usernameOfWordPressNumber(context, identifier);
      if (username === undefined) return [];
      const { pairs, signer } = await signingKeys(context.data, username);
      if (signer !== undefined) publishedKeyIds.set(signer.privateKey, signer.keyId);
      return pairs;
    });

  async function outboxOf(context: Context<PluginFederationContext>, identifier: string) {
    const username = usernameOfWordPressNumber(context, identifier);
    return username === undefined ? undefined : await context.data.outbox(username);
  }

  async function followersOf(context: Context<PluginFederationContext>, identifier: string) {
    const username = usernameOfWordPressNumber(context, identifier);
    return username === undefined ? undefined : await context.data.followers(username);
  }

  federation
    .setOutboxDispatcher(WORDPRESS_OUTBOX_PATH, async (context, identifier, cursor) => {
      const outbox = await outboxOf(context, identifier);
      if (outbox === undefined) return null;
      const page = await outbox.page(cursor);
      return {
        items: await Promise.all(
          page.items.map((item: JsonLdDocument) => Create.fromJsonLd(item, loaders(context))),
        ),
        nextCursor: page.nextCursor,
        prevCursor: page.prevCursor,
      };
    })
    .setCounter(
      async (context, identifier) => (await outboxOf(context, identifier))?.totalItems ?? null,
    )
    .setFirstCursor(
      async (context, identifier) => (await outboxOf(context, identifier))?.firstCursor ?? null,
    )
    .setLastCursor(
      async (context, identifier) => (await outboxOf(context, identifier))?.lastCursor ?? null,
    );

  federation
    .setFollowersDispatcher(WORDPRESS_FOLLOWERS_PATH, async (context, identifier, cursor) => {
      const followers = await followersOf(context, identifier);
      if (followers === undefined) return null;
      const page = await followers.page(cursor);
      return {
        items: page.items.map((recipient) => ({
          id: new URL(recipient.id),
          inboxId: new URL(recipient.inboxId),
          endpoints: {
            sharedInbox: recipient.sharedInboxId === null ? null : new URL(recipient.sharedInboxId),
          },
        })),
        nextCursor: page.nextCursor,
        prevCursor: page.prevCursor,
      };
    })
    .setCounter(
      async (context, identifier) => (await followersOf(context, identifier))?.totalItems ?? null,
    )
    .setFirstCursor(
      async (context, identifier) => (await followersOf(context, identifier))?.firstCursor ?? null,
    )
    .setLastCursor(
      async (context, identifier) => (await followersOf(context, identifier))?.lastCursor ?? null,
    );

  federation.setFollowingDispatcher(WORDPRESS_FOLLOWING_PATH, (context, identifier) =>
    usernameOfWordPressNumber(context, identifier) === undefined ? null : { items: [] },
  );

  federation
    .setInboxListeners(WORDPRESS_INBOX_PATH, WORDPRESS_SHARED_INBOX_PATH)
    // The key the site's own inbox uses: they share a store, and an activity
    // sent to both is handled once. As there, an `Undo` has no key and is handled
    // each time it arrives, because Misskey gives every `Undo` of one follow the
    // same id. This federation has no queue that would remember the id as well.
    .withIdempotency(({ origin }, activity) =>
      activity instanceof Undo
        ? null
        : [origin, activity.id?.href, activity.actorId?.href].join('\n'),
    )
    // A server in authorized fetch mode refuses an unsigned read of the sender's key.
    .setSharedKeyDispatcher(async (context) => {
      const [user] = context.data.site.users();
      if (user === undefined) return null;
      try {
        return (await signingKeys(context.data, user.username)).signer ?? null;
      } catch {
        // One user's unreadable key file must not close the inbox to everybody.
        return null;
      }
    })
    .on(Activity, async (context, activity) => {
      const wordpressNumber = context.recipient;
      const recipient =
        wordpressNumber === null ? undefined : usernameOfWordPressNumber(context, wordpressNumber);
      await context.data.receive((await activity.toJsonLd()) as JsonLdDocument, recipient ?? null);
    })
    .onUnverifiedActivity(async (context, activity, reason) => {
      context.data.refused((await activity.toJsonLd()) as JsonLdDocument, reason);
    });

  return federation;
}
