import { createFederation, MemoryKvStore } from '@fedify/fedify';
import type {
  Context,
  Federation,
  FederationOptions,
  MessageQueue,
  PageItems,
} from '@fedify/fedify';
import { Create, type Object as APObject, QuoteAuthorization, Undo } from '@fedify/vocab';

import type { AdminStore } from '../store/admin-store.ts';
import { PACKAGE_VERSION } from '../util/package-version.ts';
import type { JsonLdDocument } from '../plugin.ts';
import type { FederationOverrides, ResolvedConfig } from '../config.ts';
import type { SiteSettings } from '../site/settings.ts';
import type { SettingsRegistry } from '../settings/types.ts';
import type { CitedPageReader } from '../content/citation.ts';
import type { Document } from '../content/document.ts';
import type {
  ArchiveReader,
  CatalogReader,
  DocumentLookup,
  IndexClock,
  TaxonomyReader,
} from '../content/store.ts';
import { countUsers, listUsers, primaryUser } from '../site/users.ts';
import type { User } from '../site/users.ts';
import { authorNames } from '../content/authors.ts';
import { actorId, keyIdFor, senderKeyPairs, userActor, userByUsername } from './actor.ts';
import { articleObjectId, postByObjectId, postCreateActivity } from './article.ts';
import { isFederatedDocument } from '../content/served.ts';
import { cursorOffset, followersPage, lastFollowersCursor } from './followers.ts';
import { acceptGoneActorDelete, INBOX_LISTENERS } from './inbox.ts';
import { loadActorKeyPairs } from './keys.ts';
import { InboxLimitError } from './inbox-limit.ts';
import type { InboxLimit } from './inbox-limit.ts';
import type { InboxRefusals } from './refusals.ts';
import type { ConversationReader } from '../comments/conversation.ts';
import type { ActorProfileService } from './profiles.ts';
import type { ReplyReview } from './reply-review.ts';
import type { ActivityNotices } from '../notifications/activity.ts';
import {
  ACTOR_PATH,
  FEATURED_PATH,
  federationOrigin,
  FOLLOWERS_PATH,
  FOLLOWING_PATH,
  INBOX_PATH,
  NODEINFO_PATH,
  OUTBOX_PATH,
  QUOTE_AUTHORIZATION_PATH,
  SHARED_INBOX_PATH,
} from './paths.ts';
import { quoteAuthorization, readQuoteAuthorizations } from './quotes.ts';
import { publicLoaders } from './public-loaders.ts';
import type { HostLookup } from '../util/public-address.ts';

/** The `software.name` this CMS reports in NodeInfo. Lower case, as the schema demands. */
export const SOFTWARE_NAME = 'geekity-cms';

/**
 * How many activities one page of the outbox holds.
 *
 * A constant rather than the site's `postsPerPage`, because an outbox cursor
 * is a URL a peer may come back to: changing the setting would silently move
 * every page boundary underneath whoever is walking the collection.
 */
export const OUTBOX_PAGE_SIZE = 20;

/** What every Fedify dispatcher in the CMS is handed. */
export interface FederationContextData {
  /** The followers, the inbox log and the relay records. */
  readonly admin: AdminStore;
  /** The content index, which the outbox and the post articles are built from. */
  readonly store: DocumentLookup & ArchiveReader & CatalogReader & TaxonomyReader & IndexClock;
  /** Config after defaults and environment overrides. */
  readonly config: ResolvedConfig;
  readonly settings: SettingsRegistry;
  /** Where the inbox asks for the profile of an actor it has just heard from. */
  readonly actorProfiles: Pick<ActorProfileService, 'capture' | 'renew'>;
  /** The site's settings, as whoever made this context read them. */
  readonly site: SiteSettings;
  /** The stored contexts a note names the pages it cites by. */
  readonly cited: CitedPageReader;
  /**
   * What decides whether a fediverse reply the inbox is sent shows at once or
   * waits for review. Absent from a context that only sends, such as a relay
   * subscription's.
   */
  readonly replies?: ReplyReview | undefined;
  /** The conversations here, which a reaction can be about. Absent from a context that only sends. */
  readonly conversation?: Pick<ConversationReader, 'documentOf'> | undefined;
  /**
   * Who hears about a like, a boost, a quote or a new follower. Absent from a
   * context that only sends.
   */
  readonly notices?: ActivityNotices | undefined;
}

/** A CMS federation object, with the context data its dispatchers expect. */
export type SiteFederation = Federation<FederationContextData>;

/**
 * What {@link createSiteFederation} takes: the site's base URL, and the
 * {@link FederationOverrides} a site may swap the defaults for.
 */
export interface CreateSiteFederationOptions extends FederationOverrides {
  /**
   * The site's base URL. Fedify otherwise mints ids from `request.url`, which
   * behind a proxy is the internal address rather than the one peers
   * dereference, so this is the one option with no sensible default.
   *
   * Only its origin is used; see {@link federationOrigin}.
   */
  baseUrl: string;
  queue: MessageQueue | null;
  /** Where a delivery refused for its signature is logged. */
  refusals: InboxRefusals;
  /** How much one server may deliver. */
  inboxLimit: InboxLimit;
  /** How a remote document's host is resolved, and the addresses refused besides the private ones. */
  hostLookup: HostLookup;
  /** Anything else Fedify takes, for a site that needs to reach past this factory. */
  federationOptions?: Partial<FederationOptions<FederationContextData>> | undefined;
}

/**
 * Build the site's `Federation` object: one actor per user, their keys, their
 * collections, WebFinger's neighbours and NodeInfo.
 *
 * A post's object is not here — it is its permalink, served by
 * the middleware in `web/federation-routes.ts`, which also owns `/.well-known/webfinger`
 * because Fedify's own cannot publish the aliases every user's actor needs.
 */
export function createSiteFederation(options: CreateSiteFederationOptions): SiteFederation {
  const kv = options.kv ?? new MemoryKvStore();
  const allowPrivateAddress = options.allowPrivateAddress ?? false;
  // Fedify names a personal inbox's signing key under the author URL, even for
  // a user whose stored actor id publishes it elsewhere.
  const publishedKeyIds = new WeakMap<object, URL>();
  const federation = createFederation<FederationContextData>({
    kv,
    origin: federationOrigin(options.baseUrl),
    // `null` asks for no queue at all, so an activity is handled and delivered
    // inside the request that carried it. Fedify is told that by leaving the
    // key off, which is why this is a spread rather than a value.
    ...(options.queue === null ? {} : { queue: options.queue }),
    ...(allowPrivateAddress
      ? { allowPrivateAddress }
      : publicLoaders(options.hostLookup, kv, (key) => publishedKeyIds.get(key))),
    ...options.federationOptions,
  });

  /** The user a dispatcher's identifier names, off the context's data dir. */
  function actorFor(
    context: { data: FederationContextData },
    identifier: string,
  ): User | undefined {
    return userByUsername(context.data.config.dataDir, identifier);
  }

  federation
    .setActorDispatcher(ACTOR_PATH, async (context, identifier) => {
      const user = actorFor(context, identifier);
      if (user === undefined) return null;
      return await userActor(context, user, { baseUrl: context.data.config.baseUrl });
    })
    // WebFinger asks for a username, and a user's username *is* their
    // identifier now, so this is the identity function over the people who
    // exist. It stays registered because Fedify's own lookups — `parseUri`,
    // the collection URIs — go through it, even though `web/federation-routes.ts` answers
    // `/.well-known/webfinger` itself.
    .mapHandle((context, username) => (actorFor(context, username) === undefined ? null : username))
    .setKeyPairsDispatcher(async (context, identifier) => {
      const user = actorFor(context, identifier);
      if (user === undefined) return [];
      const pairs = await loadActorKeyPairs(context.data.config.dataDir, identifier);
      const id = actorId(context, user);
      pairs.forEach(({ privateKey }, index) => {
        publishedKeyIds.set(privateKey, keyIdFor(id, index));
      });
      return pairs;
    });

  // No object dispatcher for posts. A post's id is its
  // permalink, which Fedify never minted and cannot route: the permalink
  // middleware in `web/federation-routes.ts` answers an ActivityStreams request there, and
  // `isFederatedDocument` is the one rule it and the outbox both read, so they
  // cannot disagree about what exists.

  // A quote approval, for anybody who asks, as long as the quote still stands
  // and the post it quotes is still one this site federates: a stamp on a post
  // nobody can see any more approves nothing (FEP-044f).
  federation.setObjectDispatcher(
    QuoteAuthorization,
    QUOTE_AUTHORIZATION_PATH,
    (context, { identifier, id }) => {
      const user = actorFor(context, identifier);
      if (user === undefined) return null;
      const { config, store } = context.data;
      const record = readQuoteAuthorizations(config.contentDir, user.username).find(
        (entry) => entry.id === id,
      );
      if (record === undefined) return null;
      const post = postByObjectId(store, record.post, config);
      if (post === undefined || !isFederatedDocument(post, store.now())) return null;
      return quoteAuthorization(context, user, record);
    },
  );

  /** Every stored `author` string that reads as this user. */
  function namesOf(context: { data: FederationContextData }, user: User): string[] {
    return authorNames(listUsers(context.data.config.dataDir), user);
  }

  federation
    .setOutboxDispatcher(OUTBOX_PATH, (context, identifier, cursor) => {
      const user = actorFor(context, identifier);
      return user === undefined ? null : outboxPage(context, namesOf(context, user), cursor);
    })
    .setCounter((context, identifier) => {
      const user = actorFor(context, identifier);
      return user === undefined ? null : context.data.store.countByAuthor(namesOf(context, user));
    })
    // Paging is cursor-based, and the cursor is an offset, so the first page
    // is always the start of the archive and the last is wherever the archive
    // currently ends.
    .setFirstCursor((context, identifier) =>
      actorFor(context, identifier) === undefined ? null : '0',
    )
    .setLastCursor((context, identifier) => {
      const user = actorFor(context, identifier);
      if (user === undefined) return null;
      return lastOutboxCursor(context.data.store.countByAuthor(namesOf(context, user)));
    });

  // One user's followers, straight out of SQLite and paged like the outbox.
  // Fedify renders each one as its actor id, and hands the same rows — inbox
  // and shared inbox included — to `ctx.sendActivity(…, 'followers', …)`, so
  // this one dispatcher is both what a peer reads and where delivery would fan
  // out to.
  federation
    .setFollowersDispatcher(FOLLOWERS_PATH, (context, identifier, cursor) => {
      const user = actorFor(context, identifier);
      return user === undefined ? null : followersPage(context, user.username, cursor);
    })
    .setCounter((context, identifier) => {
      const user = actorFor(context, identifier);
      return user === undefined ? null : context.data.admin.countFollowers(user.username);
    })
    .setFirstCursor((context, identifier) =>
      actorFor(context, identifier) === undefined ? null : '0',
    )
    .setLastCursor((context, identifier) => {
      const user = actorFor(context, identifier);
      return user === undefined
        ? null
        : lastFollowersCursor(context.data.admin.countFollowers(user.username));
    });
  // Always empty: a blog's author follows nobody through this CMS,
  // and the one thing the site does follow — a relay (FEP-ae0c) — is a
  // subscription rather than a relationship anybody reads this collection to
  // learn about.
  federation.setFollowingDispatcher(FOLLOWING_PATH, (context, identifier) =>
    actorFor(context, identifier) === undefined ? null : { items: [] },
  );

  // One user's pinned posts, as bare ids. Mastodon reads an embedded item
  // only when it is a `Note` and skips an `Article`, which every titled post
  // here is; an id it fetches like any other status. Few enough by
  // construction (PINNED_POST_LIMIT) that it is never paged.
  federation
    .setFeaturedDispatcher(FEATURED_PATH, (context, identifier) => {
      const user = actorFor(context, identifier);
      if (user === undefined) return null;
      const posts = context.data.store.listPinnedByAuthor(namesOf(context, user));
      // Fedify types featured items as objects, but serialises a `URL` item
      // as the bare id (`filterCollectionItems`), which is the shape wanted.
      // featured.test.ts pins that down, so a Fedify that stops doing it fails.
      const ids = posts.map((post) => articleObjectId(context, post));
      return { items: ids as unknown as APObject[] };
    })
    .setCounter((context, identifier) => {
      const user = actorFor(context, identifier);
      return user === undefined
        ? null
        : context.data.store.listPinnedByAuthor(namesOf(context, user)).length;
    });

  // The inbox, personal and shared. Fedify has already verified the signature
  // by the time a listener runs — an unsigned or badly signed delivery never
  // reaches one — so a handler may trust that the activity's actor really sent
  // it. An activity of a type not listed here is answered 202 and dropped.
  const inbox = federation
    .setInboxListeners(INBOX_PATH, SHARED_INBOX_PATH)
    // Without the recipient, which Fedify's default folds into the key: one
    // `Follow` delivered to a personal and a shared inbox, or to a plugin's
    // second federation over the same KV store, would otherwise be handled
    // twice. With the actor, because two accounts can use one activity id. A
    // plugin that shares the store has to build the same key.
    //
    // Fedify asks for the key once it has verified the signature and before it
    // queues the activity, so this is also where the activity is counted.
    //
    // An `Undo` is handled each time it arrives, because Misskey gives every `Undo`
    // of one follow the same id. The queue does not use this key: it remembers the
    // id alone under a key of its own, which is removed here.
    .withIdempotency(async ({ origin }, activity) => {
      const { id, actorId } = activity;
      const wait = actorId === null ? undefined : options.inboxLimit.take(actorId);
      if (wait !== undefined) throw new InboxLimitError(wait);
      if (activity instanceof Undo && id !== null) {
        await kv.delete(['_fedify', 'activityIdempotence', origin, id.href]);
        return null;
      }
      return [origin, id?.href, actorId?.href].join('\n');
    })
    // A personal inbox fetches the sender's key signed as its owner; the
    // shared one has no owner, so it signs as the site's first account. Fetched
    // unsigned, a key on a server in authorized fetch mode answers 401, and
    // Fedify keeps that failure long enough to refuse the same key at the
    // personal inbox too.
    .setSharedKeyDispatcher(async (context) => {
      const signer = primaryUser(context.data.config.dataDir);
      const [key] = signer === undefined ? [] : await senderKeyPairs(context, signer);
      return key ?? null;
    })
    .onUnverifiedActivity(async (context, activity, reason) => {
      if (await acceptGoneActorDelete(context, activity, reason)) {
        return new Response(null, { status: 202 });
      }
      const json = (await activity.toJsonLd()) as JsonLdDocument;
      options.refusals.refused(context.request, json, reason);
    });
  for (const { type, handle } of INBOX_LISTENERS) {
    inbox.on(type, async (context, activity) => {
      // Fedify asks for no key when an activity has no id, so it is counted
      // here, too late to answer 429.
      const { id, actorId } = activity;
      if (id === null && actorId !== null && options.inboxLimit.take(actorId) !== undefined) return;
      await handle(context, activity);
    });
  }

  federation.setNodeInfoDispatcher(NODEINFO_PATH, (context) => {
    const counts = context.data.store.counts();
    return {
      software: { name: SOFTWARE_NAME, version: PACKAGE_VERSION },
      protocols: ['activitypub'],
      // A CMS is not a signup service; the admin makes accounts by hand.
      openRegistrations: false,
      usage: {
        users: { total: countUsers(context.data.config.dataDir) },
        localPosts: counts.posts,
        localComments: 0,
      },
    };
  });

  return federation;
}

/**
 * The published post a slug names, or `undefined`.
 *
 * Slugs are not unique across years, and the index answers with the newest
 * match. That is the same rule the admin's own slug lookup follows, so a
 * collision resolves the same way wherever it is asked about.
 */
export function federatedPost(
  store: DocumentLookup & IndexClock,
  slug: string,
): Document | undefined {
  const document = store.getBySlug(slug);
  return document !== undefined && isFederatedDocument(document, store.now())
    ? document
    : undefined;
}

/**
 * One page of one user's outbox: the `Create` that announced each of their
 * posts, newest first.
 *
 * The cursor is the offset into the archive as a decimal string. That keeps a
 * page URL meaning what it meant when it was minted, which a cursor derived
 * from the site's page size would not: the size is a setting somebody may
 * change between two requests.
 *
 * Exported for the plugin federation bridge, which hands the same page to a
 * plugin serving it at a path of its own.
 */
export function outboxPage(
  context: Context<FederationContextData>,
  names: readonly string[],
  cursor: string | null,
): PageItems<Create> {
  const offset = cursorOffset(cursor);
  const { store } = context.data;
  const documents = store.listByAuthor(names, { limit: OUTBOX_PAGE_SIZE, offset });
  const total = store.countByAuthor(names);
  const next = offset + OUTBOX_PAGE_SIZE;

  return {
    items: documents.map((document) => postCreateActivity(context, document)),
    nextCursor: next < total ? String(next) : null,
    prevCursor: offset <= 0 ? null : String(Math.max(0, offset - OUTBOX_PAGE_SIZE)),
  };
}

/** The cursor of the outbox's last page, and `0` for an empty one. */
export function lastOutboxCursor(total: number): string {
  return String(total === 0 ? 0 : Math.floor((total - 1) / OUTBOX_PAGE_SIZE) * OUTBOX_PAGE_SIZE);
}
