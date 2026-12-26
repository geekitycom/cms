import { respondWithObject } from '@fedify/fedify';
import { federation as federationMiddleware } from '@fedify/hono';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import type { Document } from '../content/document.ts';
import { isGone, isFederatedDocument } from '../content/served.ts';
import { isTrashedPath } from '../content/store.ts';
import { listUsers } from '../site/users.ts';
import type { User } from '../site/users.ts';
import { absoluteUrl } from '../util/url.ts';
import { authorHref, parseAuthorPath } from '../content/authors.ts';
import { goneDocumentAt, publicDocumentAt } from '../content/permalinks.ts';
import { actorAliases, actorId, userActor } from '../federation/actor.ts';
import { postObject, postTombstone } from '../federation/article.ts';
import type { FederationContextData, SiteFederation } from '../federation/federation.ts';
import { InboxLimitError, tooManyDeliveries } from '../federation/inbox-limit.ts';
import { naturalObjectId } from '../federation/object-ids.ts';
import { acctOf, WEBFINGER_PATH, webFingerUser } from '../federation/webfinger.ts';
import type { GeekityEnv } from './env.ts';
import { prefersActivityStreams } from './negotiate.ts';
import { requestPath } from './request.ts';
import { notFound } from './status-pages.ts';

/** The largest delivery an inbox reads. */
export const INBOX_MAX_BYTES = 1024 * 1024;

const readInboxBodyWithinLimit = bodyLimit({
  maxSize: INBOX_MAX_BYTES,
  onError: (c) => c.text('The activity is too large.', 413),
});

/**
 * Bounds every inbox under one rule, a plugin's included: a path that ends in
 * `/inbox`, with or without a trailing slash.
 */
const limitInboxBody: MiddlewareHandler<GeekityEnv> = async (c, next) =>
  /\/inbox\/?$/.test(requestPath(c)) ? await readInboxBodyWithinLimit(c, next) : await next();

/**
 * Put Fedify in front of the rest of the app.
 *
 * The middleware only answers the paths Fedify registered — the actor, its
 * collections, WebFinger and NodeInfo; everything else falls through to
 * `next()` and reaches the admin and the public site as before. That is why it
 * is mounted first: the public site claims every unmatched path in its
 * not-found handler, so anything registered after it never sees a request.
 *
 * A post's object is not one of Fedify's paths at all. A post's
 * ActivityStreams id is its permalink, so {@link activityStreamsDocument}
 * is what serves the `Article`: one URL, answering a browser with the page and
 * a peer with the object. The same handler answers at the `activitypub.id` a
 * migrated post's file names, and sends a browser from there to the permalink.
 *
 * The dispatchers are handed the stores off the Hono context rather than
 * closing over them, so one federation object could serve more than one CMS
 * and so a dispatcher is never reading a store the request did not come with.
 */
export function mountFederation(
  app: Hono<GeekityEnv>,
  federation: SiteFederation,
  options: MountFederationOptions = {},
): void {
  // WebFinger is ours rather than Fedify's, and so has to be registered before
  // the middleware that would otherwise answer it. Fedify hard-codes the
  // `self` link to the dispatcher path and computes `aliases` from the
  // resource, neither of which can be added to, so an actor served under the
  // id it had elsewhere could never be discovered by it. Owning the
  // route is a dozen lines and gives complete control of `subject`, `aliases`
  // and `links`.
  app.get(WEBFINGER_PATH, (c) => {
    const resource = c.req.query('resource') ?? '';
    const user = webFingerSubject(c, resource);
    if (user === undefined) return c.notFound();

    const context = federation.createContext(c.req.raw, contextData(c));
    const { baseUrl } = c.var.config;
    const aliases = actorAliases(context, user, baseUrl);

    return c.json(
      {
        subject: acctOf(user.username, c.var.config.baseUrl),
        aliases: aliases.map((alias) => alias.href),
        links: [
          {
            rel: 'self',
            type: 'application/activity+json',
            href: actorId(context, user).href,
          },
          {
            rel: 'http://webfinger.net/rel/profile-page',
            type: 'text/html',
            href: absoluteUrl(authorHref(user.username), baseUrl),
          },
        ],
      },
      200,
      {
        // The media type RFC 7033 defines, and the header that lets a browser
        // application read the answer, which is what every other WebFinger
        // server sends.
        'content-type': 'application/jrd+json; charset=utf-8',
        'access-control-allow-origin': '*',
      },
    );
  });

  // `/@ada`, the short URL WordPress publishes beside the author archive and
  // the one a person is most likely to type. It is an alias rather than a
  // second identity, so it goes where the identity is.
  app.get('/:handle{@.+}', async (c, next) => {
    // The pattern is a regex rather than `/@:username`, because Hono's path
    // parameters are whole segments: the `@` has to be matched inside one.
    const handle = (c.req.param('handle') ?? '').slice(1);

    // An alias is only an alias of somebody. The route used to send every
    // handle to `/author/<whatever was typed>/`, so a profile link with a
    // menu item's flag on the end of it — `https://shll.me/@a | me` — landed a
    // reader on `/author/a%20%7C%20me/` instead of saying there is no such
    // person. Spelled exactly, the way WebFinger matches: `Ada` and
    // `ada` are two accounts on a screen that can tell them apart, and only
    // one of them exists.
    const user = listUsers(c.var.config.dataDir).find((account) => account.username === handle);
    // The site's own not-found handler answers rather than a bare 404 here, so
    // a handle nobody has gets the theme's 404 page like any other URL that is
    // not there.
    if (user === undefined) return await next();

    return c.redirect(authorHref(user.username), 301);
  });

  // `@fedify/hono` types its context as the two properties it actually reads,
  // which is looser than Hono's own; the cast is what puts `c.var` back.
  const fedify = federationMiddleware(federation, (context) => {
    const c = context as unknown as Context<GeekityEnv>;
    return contextData(c);
  }) as MiddlewareHandler<GeekityEnv>;

  // The one path where Fedify and the public site both have a claim: a user's
  // author archive is their actor id, and Fedify answers a bare `Accept:
  // application/json` as an ActivityStreams request while content negotiation
  // gives that spelling the listing's own JSON. The CMS's rule decides, so a
  // peer asking for `activity+json` or `ld+json` gets the actor and everything
  // else — a browser, a reader, a feed tool — reaches the archive it asked for.
  // Every other Fedify path is left exactly as it was.
  const federationGate: MiddlewareHandler<GeekityEnv> = async (c, next) => {
    const isArchive = parseAuthorPath(requestPath(c)) !== undefined;
    if (isArchive && !prefersActivityStreams(c.req.header('accept'))) return await next();
    try {
      return await fedify(c, next);
    } catch (error) {
      if (error instanceof InboxLimitError) return tooManyDeliveries(error);
      throw error;
    }
  };

  // In front of Fedify, whose own limit is 16 MiB.
  app.use('*', limitInboxBody);
  app.use('*', federationGate);

  if (options.plugins !== undefined) app.use('*', options.plugins);

  // Named, and typed as a middleware, so the Hono context arrives with its
  // path parameters resolved rather than as `any`.
  const activityStreams: MiddlewareHandler<GeekityEnv> = async (c, next) => {
    const response =
      (await activityStreamsActor(c, federation)) ?? (await activityStreamsDocument(c, federation));
    if (response !== undefined) return response;
    await next();
  };

  app.use('*', activityStreams);
}

/** What {@link mountFederation} takes beyond the site's own federation. */
export interface MountFederationOptions {
  /** The phase plugins answer federation requests in. */
  plugins?: MiddlewareHandler<GeekityEnv> | undefined;
}

/**
 * The person this request is about, when it asks at the id they were published
 * under somewhere else: the `Person` for a peer, a redirect to the author
 * archive for a browser, and `undefined` for everything else.
 *
 * The twin of {@link activityStreamsDocument}, and for the same reason:
 * a stored actor id is identity. A follower's server keys the
 * account by the URL it first saw, so that URL has to keep answering with this
 * person's actor for as long as the account exists, or every follow out there
 * points at nothing.
 *
 * Fedify cannot serve it — its router matches paths, and a stored id is
 * commonly a query string on the site root — so it is served here,
 * ahead of the public site, exactly as a post's stored `activitypub.id` is.
 */
async function activityStreamsActor(
  c: Context<GeekityEnv>,
  federation: SiteFederation,
): Promise<Response | undefined> {
  const user = storedActorAt(c);
  if (user === undefined) return undefined;
  if (!prefersActivityStreams(c.req.header('accept'))) {
    return c.redirect(authorHref(user.username), 301);
  }

  const context = federation.createContext(c.req.raw, contextData(c));
  const actor = await userActor(context, user, { baseUrl: c.var.config.baseUrl });
  return await respondWithObject(actor, { contextLoader: context.contextLoader });
}

/**
 * The user whose stored actor id is the URL this request asks for, or
 * `undefined`.
 *
 * Built the way {@link storedObjectAt} builds a post's candidate — the
 * request's path and query on the site's base URL, rather than `request.url`,
 * which behind a proxy is the internal address — and matched on the whole URL,
 * query string and all, because a stored WordPress actor id may be a
 * query-string URL that has to keep answering exactly as it was issued.
 *
 * A user whose stored id happens to be their author URL is not one of these:
 * the actor dispatcher has already answered for that URL, and answering again
 * here would only redirect a browser to where it already is.
 */
function storedActorAt(c: Context<GeekityEnv>): User | undefined {
  const { search } = new URL(c.req.url);
  const candidate = `${absoluteUrl(requestPath(c), c.var.config.baseUrl)}${search}`;

  const user = listUsers(c.var.config.dataDir).find((entry) => entry.actorId === candidate);
  if (user === undefined) return undefined;
  if (absoluteUrl(authorHref(user.username), c.var.config.baseUrl) === candidate) return undefined;
  return user;
}

/**
 * The post this request is about, when it is about one: the `Article` for a
 * peer, a redirect to the permalink for a browser at a stored id, and
 * `undefined` for everything else.
 *
 * Two URLs can name a post. Its permalink always does — a post's object id is
 * its permalink, and a peer that dereferences a link somebody shared lands on
 * the object rather than on a page it cannot read. The other is the
 * `activitypub.id` a migrated post's file carries: the name its followers, its
 * replies and, unless it sets a `guid`, its RSS subscribers already hold, which
 * has to keep answering or every copy out there points at nothing. A browser
 * that follows one of those old links is sent on to the permalink, because that
 * is the URL a person should end up at.
 *
 * Anything else — a browser at a permalink, a `.md` or `.json` request, a
 * page, a listing — gets `undefined` and falls through to the public site
 * untouched.
 */
async function activityStreamsDocument(
  c: Context<GeekityEnv>,
  federation: SiteFederation,
): Promise<Response | undefined> {
  const wantsObject = prefersActivityStreams(c.req.header('accept'));

  if (wantsObject) {
    const atPermalink = publicDocumentAt(c.var.store, requestPath(c));
    if (atPermalink !== undefined && isFederatedDocument(atPermalink, c.var.store.now())) {
      return await article(c, federation, atPermalink);
    }
  }

  const stored = storedObjectAt(c);
  if (wantsObject) {
    const trashed = stored ?? goneDocumentAt(c.var.store, requestPath(c));
    if (trashed?.type === 'post' && isTrashedPath(trashed.path)) {
      return isGone(trashed, c.var.store.now())
        ? await tombstone(c, federation, trashed)
        : undefined;
    }
  }
  if (stored === undefined) return undefined;
  const now = c.var.store.now();
  if (!isFederatedDocument(stored, now) && !isGone(stored, now)) {
    return wantsObject ? notFound(c) : undefined;
  }
  if (wantsObject) return await article(c, federation, stored);
  // A renamed post's old URL is its stored id. Once a new
  // document takes that URL over, a browser there is reading the new one; the
  // id keeps answering peers, who hold it as a name rather than a page.
  if (publicDocumentAt(c.var.store, requestPath(c)) !== undefined) return undefined;
  return c.redirect(stored.permalink, 301);
}

/**
 * The post whose `activitypub.id` is the URL this request asks for, or
 * `undefined`.
 *
 * The candidate is built the way the ids themselves are — the request's path
 * and query on the site's base URL — rather than taken from `request.url`,
 * which behind a proxy is the internal address. A post whose stored id is its
 * permalink is not one of these: the permalink lookup has already answered for
 * it, and answering again here would only invite a redirect to itself.
 */
function storedObjectAt(c: Context<GeekityEnv>): Document | undefined {
  const { search } = new URL(c.req.url);
  const candidate = naturalObjectId(
    `${absoluteUrl(requestPath(c), c.var.config.baseUrl)}${search}`,
  );

  const document = c.var.store.getByStoredObjectId(candidate);
  if (document === undefined || document.type !== 'post') return undefined;
  if (absoluteUrl(document.permalink, c.var.config.baseUrl) === candidate) return undefined;
  return document;
}

/**
 * One post as the ActivityStreams response a peer asked for.
 *
 * The object is built through the same {@link postObject} the outbox uses,
 * off a context Fedify makes for this request, so the object a peer fetches
 * and the one it is delivered cannot drift apart.
 */
async function article(
  c: Context<GeekityEnv>,
  federation: SiteFederation,
  document: Document,
): Promise<Response> {
  const context = federation.createContext(c.req.raw, contextData(c));
  if (listUsers(c.var.config.dataDir).length === 0) return notFound(c);
  return await respondWithObject(postObject(context, document), {
    contextLoader: context.contextLoader,
  });
}

async function tombstone(
  c: Context<GeekityEnv>,
  federation: SiteFederation,
  document: Document,
): Promise<Response> {
  const context = federation.createContext(c.req.raw, contextData(c));
  const response = await respondWithObject(postTombstone(context, document), {
    contextLoader: context.contextLoader,
  });
  return new Response(response.body, { status: 410, headers: response.headers });
}

export function webFingerSubject(c: Context<GeekityEnv>, resource: string): User | undefined {
  return webFingerUser(listUsers(c.var.config.dataDir), resource, c.var.config.baseUrl);
}

/** What the dispatchers are handed, off the Hono context. */
export function contextData(c: Context<GeekityEnv>): FederationContextData {
  return federationContextData(c.var);
}

export function federationContextData(
  vars: Pick<
    GeekityEnv['Variables'],
    | 'admin'
    | 'store'
    | 'config'
    | 'settings'
    | 'actorProfiles'
    | 'siteAtRequestStart'
    | 'replyContexts'
  > &
    Partial<Pick<GeekityEnv['Variables'], 'replyReview' | 'conversation' | 'activityNotices'>>,
): FederationContextData {
  return {
    admin: vars.admin,
    store: vars.store,
    config: vars.config,
    settings: vars.settings,
    actorProfiles: vars.actorProfiles,
    site: vars.siteAtRequestStart,
    cited: (url) => vars.replyContexts.held(url, vars.siteAtRequestStart),
    replies: vars.replyReview,
    conversation: vars.conversation,
    notices: vars.activityNotices,
  };
}
