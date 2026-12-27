import type { Hono } from 'hono';

import type { Document } from '../content/document.ts';
import { isTrashedPath } from '../content/store.ts';
import { firstWebUrl, isWebUrl } from '../content/enclosure.ts';
import type { CatalogReader, DocumentLookup, IndexClock } from '../content/store.ts';
import { postLabel } from '../content/post-type.ts';
import type { CitedPageReader } from '../content/citation.ts';
import type { GeekityEnv } from '../web/env.ts';
import { listUsers } from '../site/users.ts';
import type { User } from '../site/users.ts';
import { absoluteUrl } from '../util/url.ts';
import { reviewStates } from '../federation/review-states.ts';
import type { ReviewState } from '../federation/review-states.ts';
import { avatarUrl } from '../federation/actor.ts';
import { avatarHref } from '../avatars/avatars.ts';
import { RESEND_JOB } from '../federation/resend-job.ts';
import type { ResendActivity, ResendPost } from '../federation/resend-job.ts';
import { federatedPostOf, RETRY_DELIVERIES_JOB } from '../federation/retry-job.ts';
import { finishedResult } from '../jobs/types.ts';
import {
  selectedTargets,
  syndicationOf,
  syndicationTargetsReader,
} from '../webmention/syndication.ts';
import { accountOf, authorHref, userForAuthor } from '../content/authors.ts';
import { ACTOR_PATH, federationOrigin } from '../federation/paths.ts';
import { profileContext } from '../site/authors.ts';
import { permalinkOfObjectId, publicDocumentAt } from '../content/permalinks.ts';
import { postObjectId } from '../content/guids.ts';
import {
  currentObjectId,
  isObjectIdOf,
  naturalObjectId,
  readObjectIds,
} from '../federation/object-ids.ts';
import type { ObjectIdRecord } from '../federation/object-ids.ts';
import { documentEditorPath, POST_SCREENS } from './documents.ts';
import type { AdminRender } from './documents.ts';
import { flash } from './flash.ts';
import { jobStatusView, queueJobFromForm } from './job-status.ts';
import { ADMIN_PREFIX } from '../site/admin-paths.ts';
import type {
  Delivery,
  DeliveryStatus,
  Follower,
  InboxActivity,
  Relay,
  RelayState,
  WebmentionSendStatus,
} from '../store/admin-store.ts';
import { activityObject, quoteFrom, uriOf } from '../store/inbox-replies.ts';
import { ADMIN_TEMPLATES } from './templates.ts';

/** Where the federation screen lives. */
export const FEDERATION_PATH = `${ADMIN_PREFIX}/federation`;

/**
 * Where Federation's own settings live: Federation > Settings.
 *
 * The relays used to be a child of Settings, which meant two menu entries
 * called Federation, neither saying the other existed. It is here
 * instead, beside the followers it is about; the constant is here rather than
 * beside the page so the section's URL is written once.
 */
export const FEDERATION_SETTINGS_PATH = `${FEDERATION_PATH}/settings`;

/** Federation > Resend, which is also where a post's Resend button posts. */
export const RESEND_PATH = `${FEDERATION_PATH}/resend`;

export const RESEND_ALL_PATH = `${FEDERATION_PATH}/resend-all`;

export const RESEND_PANEL = RESEND_PATH;

export const DELIVERY_PANEL = `${FEDERATION_PATH}#delivery`;

export const FAILURES_PANEL = `${FEDERATION_PATH}#failures`;

export const FAILURE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Where a failed delivery's Retry button posts. */
export const RETRY_PATH = `${FEDERATION_PATH}/retry`;

const RESEND_BUSY = 'A resend is already queued or running. Nothing new was queued.';

/** Where a relay's Retry button posts. */
export const RELAY_RETRY_PATH = `${FEDERATION_PATH}/relays/retry`;

/** The fields the screen's forms submit. */
export const FEDERATION_FIELDS = { path: 'path', relay: 'relay', inbox: 'inbox' } as const;

/** What each relay state reads as on the screen. */
export const RELAY_STATE_LABELS: Readonly<Record<RelayState, string>> = {
  pending: 'Waiting',
  accepted: 'Accepted',
  rejected: 'Rejected',
  leaving: 'Leaving',
};

/**
 * How many rows each of the screen's lists holds.
 *
 * One number for all of them, because the screen is a look at what is
 * happening now rather than an archive: the store pages, and a site that wants
 * the whole log has `cms.admin` to read it with.
 */
export const FEDERATION_RECENT = 50;

/** What {@link mountFederationScreen} needs from the admin around it. */
export interface MountFederationScreenOptions {
  /** The admin's renderer, which injects the chrome, the CSRF token and the flash. */
  render: AdminRender;
}

/**
 * Register `/admin/federation`: who the site is to the fediverse, who follows
 * it, what arrived in the inbox, and how the posts that went out landed.
 *
 * Nothing on it is fetched: the followers and the inbox log are indexed in
 * SQLite from the files that hold them precisely so the admin can show them
 * without dereferencing a remote actor per row.
 *
 * The delivery panel is the one that reads two sources at once. Which posts
 * belong on it is a question for the content index — the posts carrying an
 * `activitypub.published`, which is the same thing as the posts a follower
 * holds a copy of — and how each of them last landed is a question for the outcome
 * cache. That order matters: the cache is disposable, so a site
 * that has just deleted its database sees every federated post listed with
 * nothing yet recorded against it, rather than an empty panel.
 */
export function mountFederationScreen(
  app: Hono<GeekityEnv>,
  options: MountFederationScreenOptions,
): void {
  const { render } = options;

  app.get(FEDERATION_PATH, async (c) => {
    const latestRetry = await c.var.jobs.latest(RETRY_DELIVERIES_JOB.name);
    const failuresSince = new Date(c.var.config.now().getTime() - FAILURE_WINDOW_MS).toISOString();
    const admin = c.var.admin;
    const baseUrl = c.var.config.baseUrl;
    const cited: CitedPageReader = (url) => c.var.replyContexts.held(url, c.var.siteAtRequestStart);
    const objectIds = readObjectIds(c.var.config.contentDir);
    const post = localPosts(c.var.store, baseUrl, objectIds, cited, (url) =>
      c.var.conversation.documentOf(url),
    );
    const federatedPost = federatedPostOf({
      store: c.var.store,
      admin,
      config: c.var.config,
    });
    const users = listUsers(c.var.config.dataDir);
    const targets = syndicationTargetsReader(c.var.config.contentDir);
    const siteLanguage = c.var.siteAtRequestStart.language;
    // The log holds the follow traffic as well, and only a fraction of it
    // survives {@link inboxRows}, so more is read than is shown.
    const recent = admin.listInboxActivities({ limit: FEDERATION_RECENT * 4 });

    return render(c, ADMIN_TEMPLATES.federation, {
      section: 'federation',
      child: 'followers',
      resendUrl: RESEND_PATH,
      resendPageUrl: RESEND_PATH,
      federationUrl: FEDERATION_PATH,
      retryUrl: RETRY_PATH,
      retry: jobStatusView(latestRetry),
      retryResult: finishedResult(RETRY_DELIVERIES_JOB, latestRetry),
      failures: admin.listStandingFailuresSince(failuresSince).map((failure) => ({
        ...failure,
        post: post(failure.objectId),
        path: federatedPost(failure.objectId)?.path ?? null,
      })),
      fields: FEDERATION_FIELDS,
      actors: users.map((user) =>
        actorSummary(user, {
          baseUrl,
          followerCount: admin.countFollowers(user.username),
          followers: admin
            .listFollowers(user.username, { limit: FEDERATION_RECENT })
            .map((follower) => followerRow(follower)),
        }),
      ),
      inbox: inboxRows(recent, {
        followers: admin.listFollowers(),
        decisions: reviewStates(admin, c.var.config.contentDir, recent),
        post,
        isAtSite: (id) =>
          URL.canParse(id) && URL.canParse(baseUrl) && new URL(id).host === new URL(baseUrl).host,
        isTakenBack: (ids, actorId) => admin.isTakenBack(ids, actorId),
      }),
      relayRetryUrl: RELAY_RETRY_PATH,
      relays: admin
        .listRelays()
        .map((relay) => relayRow(relay, admin.lastDeliveryToInbox(relay.inboxId))),
      posts: deliveryRows(c.var.store.listFederated({ limit: FEDERATION_RECENT }), {
        baseUrl,
        objectIds,
        cited,
        author: (document) => userForAuthor(users, document.author)?.username ?? null,
        lastDelivery: (objectId) => admin.lastDeliveryToObject(objectId),
        counts: (activityId) => admin.countDeliveriesByStatus(activityId),
        webmentions: (slug) => admin.countSentWebmentionsByStatus(slug),
        syndication: (document) => {
          const outcomes = admin.listSentWebmentions(document.slug);
          const listed = new Set(syndicationOf(document.extra));
          return selectedTargets(document, targets(), siteLanguage).map((target) => {
            const outcome = outcomes.find((one) => one.target === target.url);
            const copy = outcome?.copy ?? null;
            return {
              name: target.name,
              status: outcome?.status ?? null,
              error: outcome?.error ?? null,
              copy: copy !== null && listed.has(copy) ? copy : null,
            };
          });
        },
      }),
    });
  });

  app.get(RESEND_PATH, async (c) => {
    const latest = await c.var.jobs.latest(RESEND_JOB.name);
    const report = finishedResult(RESEND_JOB, latest);
    return render(c, ADMIN_TEMPLATES.federationResend, {
      section: 'federation',
      child: 'resend',
      resendUrl: RESEND_PATH,
      resendAllUrl: RESEND_ALL_PATH,
      resend: jobStatusView(latest),
      resendResult: report && resendResult(report.posts),
    });
  });

  /**
   * Send one relay's `Follow` again.
   *
   * The relay is named by its inbox, which is what the settings hold and what
   * the row shows: a subscription is identified by where it was made, not by
   * the follow it is currently waiting on, which is the thing a retry replaces.
   */
  app.post(RELAY_RETRY_PATH, async (c) => {
    const body = await c.req.parseBody();
    const inboxId = body[FEDERATION_FIELDS.relay];

    const relay = typeof inboxId === 'string' ? await c.var.relays.retry(inboxId) : undefined;

    if (relay === undefined) {
      flash(c, 'error', 'The site does not subscribe to that relay, so there is nothing to retry.');
    } else if (relay.state === 'accepted') {
      flash(
        c,
        'error',
        `${relay.inboxId} has already accepted the subscription, so the follow was not sent again.`,
      );
    } else if (relay.state === 'rejected') {
      flash(
        c,
        'error',
        `${relay.inboxId} refused the subscription, so the follow was not sent again. ` +
          'To ask again, remove the relay and add it back.',
      );
    } else {
      flash(
        c,
        'notice',
        `The follow has been sent to ${relay.inboxId} again. A relay may take a while to answer.`,
      );
    }

    return c.redirect(FEDERATION_PATH, 303);
  });

  app.post(RETRY_PATH, async (c) => {
    const body = await c.req.parseBody();
    const path = body[FEDERATION_FIELDS.path];
    const inbox = body[FEDERATION_FIELDS.inbox];
    if (typeof path !== 'string' || path === '' || typeof inbox !== 'string' || inbox === '') {
      flash(c, 'error', 'That form named no post and inbox to retry, so nothing was sent.');
      return c.redirect(FAILURES_PANEL, 303);
    }
    return queueJobFromForm(
      c,
      RETRY_DELIVERIES_JOB,
      { path, inbox },
      {
        panel: FAILURES_PANEL,
        queued: `Queued a retry of ${path} to ${inbox}. Its progress is below.`,
        busy: 'A retry is already queued or running. Nothing new was queued.',
      },
    );
  });

  /**
   * Queue a resend of one post: as it now reads, to every follower and every
   * accepted relay, with its webmentions. The job builds the
   * activity from the file when it runs, so a post edited between
   * the page load and the run goes out as it is then.
   */
  app.post(RESEND_PATH, async (c) => {
    const body = await c.req.parseBody();
    const path = body[FEDERATION_FIELDS.path];
    if (typeof path !== 'string' || path === '') {
      flash(c, 'error', 'There is no post to send under that name, so nothing was sent.');
      return c.redirect(FEDERATION_PATH, 303);
    }
    return queueJobFromForm(
      c,
      RESEND_JOB,
      { paths: [path], webmentions: true },
      {
        panel: RESEND_PANEL,
        queued: `Queued a resend of ${path}. It runs in the background; its progress is below.`,
        busy: RESEND_BUSY,
      },
    );
  });

  app.post(RESEND_ALL_PATH, (c) =>
    queueJobFromForm(
      c,
      RESEND_JOB,
      { paths: 'all', webmentions: false },
      {
        panel: RESEND_PANEL,
        queued:
          'Queued a resend of every announced post. It runs in the background; its progress is below.',
        busy: RESEND_BUSY,
      },
    ),
  );
}

/** What the resend panel shows of a finished resend. */
interface ResendResult {
  readonly sent: readonly Extract<ResendPost, { resent: true }>[];
  readonly nothing: readonly string[];
  readonly totals: Pick<ResendActivity, 'inboxes' | 'reached' | 'queued' | 'failed'>;
}

function resendResult(posts: readonly ResendPost[]): ResendResult {
  const sent = posts.filter((post) => post.resent);
  const totals = { inboxes: 0, reached: 0, queued: 0, failed: 0 };
  for (const { activity } of sent) {
    if (activity === null || activity.heldByDevMode) continue;
    totals.inboxes += activity.inboxes;
    totals.reached += activity.reached;
    totals.queued += activity.queued;
    totals.failed += activity.failed;
  }
  return {
    sent,
    nothing: posts.flatMap((post) => (post.resent ? [] : [post.path])),
    totals,
  };
}

/** One post the fediverse holds a copy of, and how it last landed. */
export interface DeliveryRow {
  /** The post, as the row names and links to it. */
  readonly post: LocalPost;
  /**
   * The username whose actor announced it, or `null` when its `author` names
   * nobody this site knows — in which case the site's first account announced
   * it, which the screen says nothing about because it is a fallback rather
   * than an attribution.
   */
  readonly author: string | null;
  /** What the Resend button submits: the content path, which names one post where a slug may not. */
  readonly path: string;
  /** Whether the post is in the trash, which is why its last activity was a `Delete`. */
  readonly trashed: boolean;
  /**
   * The last activity about this post the cache remembers, or `null` when it
   * remembers none — which is what a database deleted since is, and is not a
   * reason to leave the post off the screen.
   */
  readonly lastActivity: {
    /** `Create`, `Update` or `Delete`. */
    readonly activityType: string;
    /** When it was delivered. */
    readonly attemptedAt: string;
    /** How many recipients it reached, is still queued for, and failed for. */
    readonly counts: Record<DeliveryStatus, number>;
  } | null;
  /**
   * How the post's outgoing webmentions stand: how many linked pages were
   * told, how many advertise no endpoint, and how many refused.
   *
   * All zero for a post that links nowhere outside the site, and for one whose
   * links have never been sent — which, like the delivery counts, is what a
   * deleted database looks like rather than a fact about the post.
   */
  readonly webmentions: Record<WebmentionSendStatus, number>;
  /** How each syndication target the post selects stands, in declaration order. */
  readonly syndication: readonly SyndicationRow[];
}

/** One syndication target a post selects, as its row shows it. */
export interface SyndicationRow {
  /** The target's name. */
  readonly name: string;
  /** How the last webmention to it went, or `null` when none is recorded. */
  readonly status: WebmentionSendStatus | null;
  /** Why it failed, or `null`. */
  readonly error: string | null;
  /** The copy it answered with, or `null` when it named none. */
  readonly copy: string | null;
}

/** What {@link deliveryRows} needs to fill a row in. */
export interface DeliveryRowsContext {
  /** The site's public origin, which a post's object id is built on. */
  readonly baseUrl: string;
  /** What each post was federated under after a `Delete`, so its current id is the one looked up. */
  readonly objectIds: ObjectIdRecord;
  readonly cited: CitedPageReader;
  /** Whose actor announced one post, or `null` when its `author` names nobody. */
  readonly author: (document: Document) => string | null;
  /** The newest outcome recorded about one object id, or `undefined`. */
  readonly lastDelivery: (objectId: string) => Delivery | undefined;
  /** How one activity's deliveries ended, by status. */
  readonly counts: (activityId: string) => Record<DeliveryStatus, number>;
  /** How one post's outgoing webmentions ended, by status. */
  readonly webmentions: (slug: string) => Record<WebmentionSendStatus, number>;
  /** How each syndication target one post selects stands. */
  readonly syndication?: ((document: Document) => readonly SyndicationRow[]) | undefined;
}

/**
 * One row per post the site has announced, newest post first.
 *
 * The posts come from the content index and the outcomes from the cache, in
 * that order and not the other way round, because they are answers to two
 * different questions. Which posts belong here is a fact about the files: a
 * post carrying an `activitypub.published` is one some follower holds a copy
 * of, and that stays true however often the database is thrown away. How each of them
 * landed is a fact about the last delivery, which is exactly the sort of thing
 * a cache is allowed to forget.
 *
 * A post is usually several activities — a `Create` and every `Update` since —
 * and the newest is the only one worth showing: it is the version a follower
 * who missed everything is owed, and the one a resend supersedes anyway.
 */
export function deliveryRows(
  documents: readonly Document[],
  context: DeliveryRowsContext,
): DeliveryRow[] {
  return documents.map((document) => {
    const last = context.lastDelivery(
      currentObjectId(context.objectIds, postObjectId(document, context.baseUrl)),
    );

    return {
      post: {
        slug: document.slug,
        permalink: document.permalink,
        title: postLabel(document, context.cited),
        editUrl: documentEditorPath(POST_SCREENS, document),
        inThread: false,
      },
      author: context.author(document),
      path: document.path,
      trashed: isTrashedPath(document.path),
      lastActivity:
        last === undefined
          ? null
          : {
              activityType: last.activityType,
              attemptedAt: last.attemptedAt,
              counts: context.counts(last.activityId),
            },
      webmentions: context.webmentions(document.slug),
      syndication: context.syndication?.(document) ?? [],
    };
  });
}

/** One user's actor, as a panel of the screen describes it. */
export interface ActorSummary {
  /** Their login, which is also their Fedify identifier and their handle. */
  readonly username: string;
  /** `@username@host`, the way somebody would type it into a search box. */
  readonly handle: string;
  /** The display name, or the username when they have written none. */
  readonly name: string;
  /** The summary, which is their bio as text. May be empty. */
  readonly summary: string;
  /** The actor's ActivityStreams id, which is also their archive. */
  readonly actorId: string;
  /** The profile a human would open, which is that same archive. */
  readonly url: string;
  /**
   * The avatar the actor's `icon` carries, absolute, or `null` when they have
   * none — which is what the screen draws a placeholder for.
   */
  readonly avatarUrl: string | null;
  /** How many actors follow them. */
  readonly followerCount: number;
  /** The newest of those followers, as the table renders them. */
  readonly followers: readonly FollowerRow[];
}

/**
 * One user's actor as the screen shows it.
 *
 * The handle's host and the actor's id both come from the base URL's origin
 * rather than from the whole of it, because that is where the federation
 * endpoints are served: a site under `/blog` still answers `@ada@example.com`.
 * The id is built from {@link ACTOR_PATH} rather than from `authorHref` for
 * the same reason — it is the path Fedify dispatches the actor at, and the
 * screen should say what a peer would get. Which is also why a user with a
 * stored actor id is shown under that: it is the id their followers
 * hold, and a screen naming the other one would be describing a document
 * nobody fetches.
 */
export function actorSummary(
  user: User,
  context: {
    /** The base URL actually in effect, which the settings' own may not be. */
    baseUrl: string;
    followerCount: number;
    followers: readonly FollowerRow[];
  },
): ActorSummary {
  const baseUrl = context.baseUrl === '' ? 'http://localhost' : context.baseUrl;
  const origin = federationOrigin(baseUrl);
  const profile = profileContext(user);

  return {
    username: user.username,
    handle: `@${accountOf(user.username, baseUrl)}`,
    avatarUrl: profile.avatar === undefined ? null : (avatarUrl(profile.avatar, baseUrl) ?? null),
    name: profile.name,
    summary: profile.bioText ?? '',
    actorId:
      user.actorId ??
      new URL(
        ACTOR_PATH.replace('{identifier}', encodeURIComponent(user.username)),
        origin.webOrigin,
      ).href,
    url: absoluteUrl(authorHref(user.username), baseUrl),
    followerCount: context.followerCount,
    followers: context.followers,
  };
}

/**
 * The inbox types the screen shows, and the word each of them reads as.
 *
 * The follow traffic is deliberately not here. `Follow`, `Undo` and `Delete`
 * are already in the log because it records everything the inbox was told,
 * but their effect is the follower list a few centimetres up the page: showing
 * them again would bury the three things that have nowhere else to appear.
 */
export const INBOX_INTERACTIONS: Readonly<Record<string, string>> = {
  Like: 'liked',
  Announce: 'boosted',
  Create: 'replied to',
};

/** What a `Create` that quotes a post, and answers nothing, reads as. */
const QUOTED = 'quoted';

/** What a `Create` reads as when the log has nothing that it answers or quotes. */
const POSTED = 'posted';

/** One inbound interaction, as the list renders it. */
export interface InboxRow {
  /** The log's row id, which is also the order things arrived in. */
  readonly id: number;
  /** `Like`, `Announce` or `Create`. */
  readonly type: string;
  /** What it reads as: "liked", "boosted", "replied to", "quoted" or "posted". */
  readonly action: string;
  /** Who did it. */
  readonly actorId: string;
  /** Their name or handle when they follow the site, else their id. */
  readonly actorLabel: string;
  /** When it arrived. */
  readonly receivedAt: string;
  /**
   * Where the remote thing lives: the reply itself, or the activity that
   * carried the like or the boost. `null` when it arrived without an `http` or
   * `https` address.
   */
  readonly remoteUrl: string | null;
  /** The site's own post it was about, when it was about one. */
  readonly post: LocalPost | null;
  /**
   * Whether it is about something at the site's address, or `null` when it names
   * nothing. A like or a boost is always `ours`, because the log keeps no others.
   * The screen uses this only when `post` is `null`.
   */
  readonly about: 'ours' | 'elsewhere' | null;
  /** Whether its sender has undone or deleted it. */
  readonly takenBack: boolean;
  /**
   * How a reply came to be in the log. `null` for a like or a boost, which
   * only ever arrive delivered.
   */
  readonly via: ReplyVia | null;
  /** Whether the site shows a reply or a quote. `null` for a like or a boost. */
  readonly decision: ReviewState | null;
}

/**
 * Whether the inbox was sent a reply or the site read it.
 *
 * A fetched reply was read from the `replies` collection of the note it
 * answers, and the backfill keeps only items whose `inReplyTo` names that
 * note, so `from` is where it was read from without the log recording more.
 */
export type ReplyVia =
  { readonly kind: 'delivered' } | { readonly kind: 'fetched'; readonly from: string | null };

/** One of the site's posts, as an inbound activity or a delivery names it. */
export interface LocalPost {
  readonly slug: string;
  readonly permalink: string;
  /** The post's title, or its slug when the file is no longer there. */
  readonly title: string;
  /** Where its editor is. */
  readonly editUrl: string;
  /** Whether the id named something in the post's thread rather than the post. */
  readonly inThread: boolean;
}

/** What {@link inboxRows} needs to turn ids into names. */
export interface InboxRowsContext {
  /** The site's followers, so a familiar actor is shown by name. */
  readonly followers: readonly Follower[];
  /** Where each reply or quote stands, by row id. */
  readonly decisions: ReadonlyMap<number, ReviewState>;
  /** Resolve one of the site's ActivityStreams object ids to a post. */
  readonly post: (objectId: string | null) => LocalPost | null;
  readonly isAtSite: (id: string) => boolean;
  /** Whether this actor has undone or deleted any of these ids. */
  readonly isTakenBack: (ids: readonly string[], actorId: string) => boolean;
}

/**
 * The inbox log as the screen's "recent activity" list, newest first.
 *
 * Only {@link INBOX_INTERACTIONS} survive, and only as much of each row as the
 * screen shows: the log stores the whole JSON-LD because it could not know
 * what a later screen would want, and this is that screen deciding.
 */
export function inboxRows(
  activities: readonly InboxActivity[],
  context: InboxRowsContext,
): InboxRow[] {
  const names = new Map(
    context.followers.map((follower) => [
      follower.actorId,
      follower.name ?? follower.handle ?? follower.actorId,
    ]),
  );

  const rows: InboxRow[] = [];

  for (const activity of activities) {
    const action = INBOX_INTERACTIONS[activity.activityType];
    if (action === undefined) continue;

    const quoted = quoteFrom(activity)?.quoted;
    const isCreate = activity.activityType === 'Create';
    const note = isCreate ? activityObject(activity.json) : undefined;
    const about = isCreate ? (quoted ?? uriOf(note?.['inReplyTo'])) : activity.objectId;
    const ids = [activity.activityId, isCreate ? activity.objectId : null];

    rows.push({
      id: activity.id,
      type: activity.activityType,
      action: about === null ? POSTED : quoted === undefined ? action : QUOTED,
      actorId: activity.actorId,
      actorLabel: names.get(activity.actorId) ?? activity.actorId,
      receivedAt: activity.receivedAt,
      // A reply is a thing of its own with a page of its own; a like or a
      // boost is only ever the activity that announced it.
      remoteUrl:
        (note === undefined
          ? firstWebUrl(activity.activityId)
          : firstWebUrl(uriOf(note['url']), uriOf(note['id']))) ?? null,
      post: context.post(about),
      about: about === null ? null : isCreate && !context.isAtSite(about) ? 'elsewhere' : 'ours',
      takenBack: context.isTakenBack(
        ids.filter((id) => id !== null),
        activity.actorId,
      ),
      via: viaOf(activity),
      decision: context.decisions.get(activity.id) ?? null,
    });
  }

  return rows;
}

function viaOf(activity: InboxActivity): ReplyVia | null {
  if (activity.activityType !== 'Create') return null;
  return activity.fetched ? { kind: 'fetched', from: activity.inReplyTo } : { kind: 'delivered' };
}

/**
 * Resolve one of the site's own ActivityStreams ids to the post behind it.
 *
 * A post's id is its permalink, so this is a lookup by URL
 * against the content index: an id from anywhere else — a like of somebody
 * else's post that reached the shared inbox, a reply to a reply — is `null`
 * rather than a guess, and so is one whose path the index has never heard of,
 * or a revision the post was never federated under.
 */
export function localPosts(
  store: DocumentLookup & CatalogReader & IndexClock,
  baseUrl: string,
  objectIds: ObjectIdRecord,
  cited: CitedPageReader,
  threadOf: (url: string) => Document | undefined = () => undefined,
): (objectId: string | null) => LocalPost | null {
  const site = baseUrl === '' ? 'http://localhost' : baseUrl;
  const { origin } = new URL(site);

  return (objectId) => {
    if (objectId === null || !URL.canParse(objectId)) return null;

    const natural = naturalObjectId(objectId);
    const permalink = permalinkOfObjectId(natural, site);
    const own =
      new URL(objectId).origin === origin && isObjectIdOf(objectIds, natural, objectId)
        ? (store.getByStoredObjectId(natural) ??
          (permalink === undefined ? undefined : publicDocumentAt(store, permalink)))
        : undefined;
    const document = own ?? threadOf(objectId);
    if (document === undefined || document.type !== 'post') return null;

    return {
      slug: document.slug,
      permalink: document.permalink,
      title: postLabel(document, cited),
      editUrl: documentEditorPath(POST_SCREENS, document),
      inThread: own === undefined,
    };
  };
}

/** One relay subscription, as the panel renders it. */
export interface RelayRow {
  /** The relay's inbox, which is what the settings list and what identifies it. */
  readonly inboxId: string;
  /** Where the subscription stands. */
  readonly state: RelayState;
  /** What that state reads as: "Waiting", "Accepted", "Rejected", "Leaving". */
  readonly stateLabel: string;
  /** The relay's actor, once it has answered, for a human following the link. */
  readonly actorId: string | null;
  /** When the site subscribed. */
  readonly createdAt: string;
  /** When it was accepted or refused, which for a waiting one is when it was asked. */
  readonly updatedAt: string;
  /** Why it refused, or what went wrong sending the follow, or `null`. */
  readonly reason: string | null;
  /** The last activity delivered there and how it went, or `null` for nothing yet. */
  readonly lastDelivery: {
    readonly activityId: string;
    /** `Create`, `Update` or `Delete`. */
    readonly activityType: string;
    readonly status: DeliveryStatus;
    readonly error: string | null;
    readonly attemptedAt: string;
  } | null;
  /** Whether the row offers Retry: only a subscription still waiting to be answered. */
  readonly retriable: boolean;
}

/**
 * One stored relay as the screen shows it.
 *
 * The last outcome is looked up by inbox rather than by actor, because that is
 * the column a relay is guaranteed to have: a subscription that has not been
 * accepted has no actor id at all, and the point of the row is to say so. The
 * outcome carries what the activity was, so there is nothing else to look up.
 */
export function relayRow(relay: Relay, lastDelivery: Delivery | undefined): RelayRow {
  return {
    inboxId: relay.inboxId,
    state: relay.state,
    stateLabel: RELAY_STATE_LABELS[relay.state],
    actorId: relay.actorId,
    createdAt: relay.createdAt,
    updatedAt: relay.updatedAt,
    reason: relay.reason,
    lastDelivery:
      lastDelivery === undefined
        ? null
        : {
            activityId: lastDelivery.activityId,
            activityType: lastDelivery.activityType,
            status: lastDelivery.status,
            error: lastDelivery.error,
            attemptedAt: lastDelivery.attemptedAt,
          },
    // A rejected relay is not retried from here: it said no, and asking again
    // is a decision to take by removing it and adding it back, not a button
    // that quietly re-asks a server that refused.
    retriable: relay.state === 'pending',
  };
}

/** One follower, as the table renders it. */
export interface FollowerRow {
  readonly actorId: string;
  /** The display name, or the handle, or the id: whichever the actor gave. */
  readonly name: string;
  /** `@name@host`, or the id when the actor published no username. */
  readonly handle: string;
  /** The avatar's same-origin cache URL, or `null` for the placeholder circle. */
  readonly iconUrl: string | null;
  /** Where a click on the row goes: the actor's profile, else its id. */
  readonly url: string;
  readonly followedAt: string;
}

/**
 * One stored follower as the screen shows it.
 *
 * Every display column is nullable, because they are a copy of what the actor
 * said about itself and an actor need say none of it. The id is the fallback
 * for all of them: it is the one thing a follower always has, and it is
 * usually legible enough to recognise an instance by.
 */
export function followerRow(follower: Follower): FollowerRow {
  return {
    actorId: follower.actorId,
    name: follower.name ?? follower.handle ?? follower.actorId,
    handle: follower.handle ?? follower.actorId,
    iconUrl: follower.iconUrl === null ? null : avatarHref(follower.iconUrl),
    url: follower.url !== null && isWebUrl(follower.url) ? follower.url : follower.actorId,
    followedAt: follower.followedAt,
  };
}
