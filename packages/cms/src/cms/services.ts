import { MemoryKvStore } from '@fedify/fedify';
import type { KvStore } from '@fedify/fedify';

import { listUsers } from '../admin/index.ts';
import { postEngagement } from '../admin/engagement.ts';
import { postsByPath, postsPublishedSince } from '../admin/posts-by-path.ts';
import { readObjectIds } from '../federation/object-ids.ts';
import type { ConversationWrite } from '../store/admin-store.ts';
import { dropMessagesSignedByRetiredKeys } from '../store/queue-database.ts';
import { createAvatarService } from '../avatars/index.ts';
import type { AvatarService } from '../avatars/index.ts';
import { BLOGROLL, createFollowingService, FOLLOWING } from '../following/list.ts';
import type { FollowingService } from '../following/list.ts';
import { createFontStore, createPageFonts, fontFetchJob, queueFontFetch } from '../fonts/index.ts';
import type { FontStore } from '../fonts/index.ts';
import { warnAboutGeminiCertificate } from '../gemini/site-certificate.ts';
import { followAllMovedComments, followMovedComments } from '../comments/index.ts';
import { createReplyNotices } from '../comments/reply-notices.ts';
import { createContentSync, createScheduler } from '../content/index.ts';
import type { ContentEventListener, ContentSync, Scheduler } from '../content/index.ts';
import { createReplyReview } from '../federation/reply-review.ts';
import type { ReplyReview } from '../federation/reply-review.ts';
import { createActivityNotices } from '../notifications/activity.ts';
import type { ActivityNotices } from '../notifications/activity.ts';
import { createReplyBackfill, signedRepliesLoader } from '../federation/backfill.ts';
import type { ReplyBackfill } from '../federation/backfill.ts';
import type { ConversationSite } from '../comments/conversation.ts';
import type { CitedPageReader } from '../content/citation.ts';
import { takeOverAbandonedMessages } from '../federation/abandoned-messages.ts';
import { citedPostReader } from '../federation/cited-post.ts';
import { mintMissingIndexNowKey, SITE } from '../site/namespace.ts';
import { DEV_MODE } from '../settings/dev-mode.ts';
import { messageOf } from '../util/errors.ts';
import { handleLearner } from '../federation/handles.ts';
import { heldPrivateKeys } from '../federation/keys.ts';
import type { HandleLearner } from '../federation/handles.ts';
import {
  createActorProfileService,
  createDeliveryService,
  createRelayService,
  createSiteFederation,
  signedProfileLoader,
} from '../federation/index.ts';
import type {
  ActorProfileService,
  DeliveryService,
  RelayService,
  SiteFederation,
} from '../federation/index.ts';
import { markForgottenDeliveries } from '../federation/forgotten-deliveries.ts';
import { observeOutbox } from '../federation/outbox-observer.ts';
import { createFederationQueue } from '../federation/queue.ts';
import {
  createInboxLimit,
  DEFAULT_INBOX_ACTIVITIES_PER_HOST,
  DOMAIN_FACTOR,
  INBOX_LIMIT_WINDOW_SECONDS,
} from '../federation/inbox-limit.ts';
import type { InboxLimit } from '../federation/inbox-limit.ts';
import { createInboxRefusals } from '../federation/refusals.ts';
import type { InboxRefusals } from '../federation/refusals.ts';
import { createRequestLimit } from '../web/throttle.ts';
import { systemClock } from '../util/clock.ts';
import { settleImageVariants } from '../images/variants.ts';
import { stripMetadataJob } from '../content/metadata/strip-job.ts';
import { siteExportJob } from '../export/export-job.ts';
import { resendJob } from '../federation/resend-job.ts';
import { retryDeliveriesJob } from '../federation/retry-job.ts';
import { JOBS, dataPath } from '../files/data-files.ts';
import { createFileRecords } from '../jobs/file-records.ts';
import { createInProcessTransport } from '../jobs/in-process.ts';
import { createJobQueue } from '../jobs/queue.ts';
import type { JobQueue } from '../jobs/types.ts';
import { createIndexNowNotifier } from '../indexnow.ts';
import type { IndexNowNotifier } from '../indexnow.ts';
import { activityLogSettled } from '../web/indieauth-activity-log.ts';
import { createIndieAuthState } from '../indieauth/grants.ts';
import type { IndieAuthState } from '../indieauth/grants.ts';
import {
  createMailService,
  createCommentDigest,
  createCommentNotifier,
} from '../notifications/index.ts';
import type { MailService, CommentDigest, CommentNotifier } from '../notifications/index.ts';
import { createMaintenanceSwitch } from '../maintenance.ts';
import type { MaintenanceSwitch } from '../maintenance.ts';
import { createFeedNotifier } from '../notify.ts';
import type { FeedNotifier } from '../notify.ts';
import { readEnabledPlugins } from '../plugins/enabled.ts';
import { createRetentionService } from '../privacy/retention.ts';
import type { RetentionService } from '../privacy/retention.ts';
import type { ConversationReader } from '../comments/conversation.ts';
import {
  createConversation,
  createRedirectSource,
  createRenderer,
  createSiteDataSource,
  createThemeSource,
  permalinkBases,
  themeName,
} from '../web/index.ts';
import { pageSources } from '../web/page-sources.ts';
import { frontPages } from '../web/site-view.ts';
import type { RedirectSource } from '../content/redirects.ts';
import type { SiteRecords } from '../content/write.ts';
import type { Renderer } from '../web/render.ts';
import {
  createReplyContextService,
  createWebmentionService,
  followMovedWebmentions,
} from '../webmention/index.ts';
import type { ReplyContextService, WebmentionService } from '../webmention/index.ts';
import { foundOriginals } from '../webmention/cited-context.ts';
import { heldReplyContext } from '../webmention/reply-context.ts';
import { heldFeed } from '../web/conversation-feed.ts';
import type { Booted } from './boot.ts';
import { holdsOldContexts, moveIntoSelfContainedPosts } from './self-contained-posts.ts';
import type { PluginRegistry } from '../plugins/registry.ts';
import type { Ending, Service } from './lifecycle.ts';
import { siteRecords } from './site-records.ts';

/**
 * Where the scheduler's watermark lives in {@link AdminStore.getState}: the
 * instant up to which scheduled documents have been announced.
 */
export const SCHEDULE_WATERMARK_KEY = 'schedule.watermark';

/** Where the instant the scheduler first ran on this site lives in {@link AdminStore.getState}. */
export const SCHEDULE_FIRST_RUN_KEY = 'schedule.firstRun';

export interface Services {
  readonly content: ContentSync;
  readonly conversation: ConversationReader;
  readonly renderer: Renderer;
  readonly redirects: RedirectSource;
  readonly mail: MailService;
  readonly federation: SiteFederation;
  readonly federationKv: KvStore;
  readonly inboxRefusals: InboxRefusals;
  readonly inboxLimit: InboxLimit;
  readonly delivery: DeliveryService;
  readonly relays: RelayService;
  readonly webmentions: WebmentionService;
  readonly replyContexts: ReplyContextService;
  readonly avatars: AvatarService;
  readonly fonts: FontStore;
  readonly actorProfiles: ActorProfileService;
  readonly replyReview: ReplyReview;
  readonly activityNotices: ActivityNotices;
  readonly replyBackfill: ReplyBackfill;
  readonly retention: RetentionService;
  readonly notifier: FeedNotifier;
  readonly indexNow: IndexNowNotifier;
  readonly notifications: CommentNotifier;
  readonly digests: CommentDigest;
  readonly following: FollowingService;
  readonly blogroll: FollowingService;
  readonly scheduler: Scheduler;
  readonly learnHandles: HandleLearner;
  readonly siteRecords: SiteRecords;
  readonly maintenance: MaintenanceSwitch;
  readonly indieauth: IndieAuthState;
  readonly jobs: JobQueue;
  /** Move what posts showed from the old files into the posts; run after a scan. */
  readonly selfContainedPosts: () => Promise<void>;
  readonly lifecycle: readonly Service[];
}

export function createServices({
  resolved,
  plugins,
  store,
  admin,
  commentRecords,
  settings,
  refusedIn,
  deletedWithLines,
}: Booted): Services {
  const site = { admin, store, config: resolved, settings };

  // Which theme this site renders through. One source for the
  // whole CMS: the pages, the `/theme/` assets and the site's email all read
  // it, so they cannot disagree about which theme is in use and a choice that
  // cannot be honoured is reported once rather than three times. It reads the
  // site data rather than holding a directory, so a theme chosen on the
  // Appearance screen — or written into `site.json` by hand — is the one the
  // next request renders through, with no restart and with the watcher off.
  const siteData = createSiteDataSource(resolved);
  const themes = createThemeSource({
    themesDir: resolved.themesDir,
    chosen: () => themeName(siteData.read()),
  });
  // Asked once here so a site whose chosen theme is missing says so at boot,
  // rather than at whatever moment the first request happens to arrive.
  themes.current();

  // The site's declared redirects, read per request for the reason
  // the site data is. Asked once here for the reason the theme is: an entry
  // that cannot be served, or a loop, is reported at boot.
  const redirects = createRedirectSource({ contentDir: resolved.contentDir });
  redirects.current();

  const content = createContentSync({
    store,
    contentDir: resolved.contentDir,
    watch: resolved.watch,
    debounce: resolved.watchDebounce,
    wikiBase: () => permalinkBases(siteData.read()).wiki,
  });
  // Each permalink left since the index last settled, with the content path of
  // the document that left it. A file edited by hand has no `redirect_from` to
  // say so.
  const movedSinceSettled = new Map<string, string>();
  content.onSettled(async () => {
    const moved = new Map(movedSinceSettled);
    movedSinceSettled.clear();
    await followAllMovedComments(commentRecords, store, moved);
    followMovedWebmentions(admin, store, resolved.baseUrl);
  });

  // Email. Built whether or not the site has a provider or a credential, for
  // the reason the Akismet checker is: the settings and `data/mail.json` are
  // read per send, so a key pasted into the settings screen sends the next
  // message and one removed stops the message after it, neither needing a
  // restart. With nothing configured, sending is a line in the log.
  const mail = createMailService({ config: resolved, settings, themes, ...resolved.mail });

  // The one reader of the two indexes a conversation is made of. The page, the
  // per-post comments feed, `/comments/feed/` and the `source:comments` count
  // on a post feed are all drawn from it, so a reader cannot be shown one
  // thing on the page and another in the feed.
  const conversation = createConversation({
    admin,
    store,
    contentDir: resolved.contentDir,
    baseUrl: resolved.baseUrl,
    users: () => listUsers(resolved.dataDir),
  });

  let postsSelfContained = (): void => undefined;
  const selfContained = new Promise<void>((resolve) => {
    postsSelfContained = resolve;
  });
  const replyContexts = createReplyContextService({
    startAfter: holdsOldContexts(resolved.contentDir) ? selfContained : undefined,
    store,
    config: resolved,
    lookup: resolved.hostLookup,
    fediverse: citedPostReader(() => federationContext()),
    held: {
      settings,
      at: (target, site) => {
        const found = conversation.heldAt(target, site);
        if (found === undefined) return undefined;
        const feeds = {
          title: site.title,
          baseUrl: resolved.baseUrl,
          cited: () => undefined,
        };
        return heldReplyContext(target, found, heldFeed(found, feeds));
      },
    },
    onFilled: (previous, next) => {
      delivery.citedPageFilled(previous, next);
      for (const [copy, original] of foundOriginals(previous, next)) {
        webmentions.originalFound(copy, original);
      }
    },
  });
  const citedWith =
    (site: ConversationSite): CitedPageReader =>
    (url) =>
      replyContexts.held(url, site);
  const cited = async (): Promise<CitedPageReader> => citedWith(await settings.values(SITE));

  plugins.provideCore({
    '@geekity/cms/engagement': {
      posts: async ({ since }) =>
        postEngagement(
          {
            store,
            admin,
            baseUrl: resolved.baseUrl,
            objectIds: readObjectIds(resolved.contentDir),
            cited: await cited(),
            threadOf: (url) => conversation.documentOf(url),
          },
          since,
        ),
    },
    '@geekity/cms/posts': {
      byPath: async (paths) =>
        postsByPath({ store, baseUrl: resolved.baseUrl, cited: await cited() }, paths),
      publishedSince: async ({ since }) =>
        postsPublishedSince({ store, baseUrl: resolved.baseUrl, cited: await cited() }, since),
    },
  });

  // The faces in a conversation, fetched here and served from here so a
  // reader's address never reaches the servers they live on.
  const avatars = createAvatarService({ admin, config: resolved });

  const fonts = createFontStore(resolved);

  // What keeps a site from holding its readers' personal data for longer than
  // its settings say.
  const retention = createRetentionService({ admin, config: resolved, settings });

  const renderer = createRenderer({
    config: resolved,
    themes,
    fonts: createPageFonts({
      store: fonts,
      refetch: (family, styles) => queueFontFetch(jobs, family, styles),
      jobStatus: (id) => jobs.status(id),
      now: resolved.now,
    }),
    replyContext: (target, site) => replyContexts.held(target, site),
    // What has been said about a post, from the very reader the comments
    // feeds are published from, so the page and the feed cannot disagree.
    conversation: conversation.thread,
    ...pageSources({
      config: resolved,
      store,
      redirects,
      siteData,
    }),
  });

  const federationKv = resolved.federation.kv ?? new MemoryKvStore();
  const settlingQueue = createFederationQueue(resolved.federation.queue, site);
  const outbox =
    settlingQueue === undefined
      ? undefined
      : observeOutbox(settlingQueue, (outcome) => {
          admin.settleDeliveries(outcome);
        });
  const federationQueue = outbox?.queue;
  // On the system clock rather than the site's: Fedify checks a signature's
  // date against the real time, and the log has to agree with it about which
  // dates were out of range.
  const inboxRefusals = createInboxRefusals({
    now: systemClock,
    warn: (line) => {
      console.warn(line);
    },
  });
  const perHost = resolved.federation.inboxActivitiesPerHost ?? DEFAULT_INBOX_ACTIVITIES_PER_HOST;
  const deliveries = (requests: number) =>
    createRequestLimit({ requests, windowSeconds: INBOX_LIMIT_WINDOW_SECONDS, now: resolved.now });
  const inboxLimit = createInboxLimit(deliveries(perHost), deliveries(perHost * DOMAIN_FACTOR));
  const federation = createSiteFederation({
    baseUrl: resolved.baseUrl,
    ...resolved.federation,
    queue: federationQueue ?? null,
    kv: federationKv,
    refusals: inboxRefusals,
    inboxLimit,
    hostLookup: resolved.hostLookup,
    federationOptions: {
      manuallyStartQueue: true,
      ...(outbox === undefined ? {} : { onOutboxError: outbox.onOutboxError }),
    },
  });
  if (outbox !== undefined) {
    // A delivery held while its host's circuit was open can be dropped before
    // any attempt, and this is the only place Fedify says so.
    federation.setOutboxPermanentFailureHandler((_, { error }) => {
      outbox.onOutboxError(error);
    });
  }

  // The names and faces of the actors who are not followers,
  // fetched in the background when one is heard from and on a sweep.
  const actorProfiles = createActorProfileService({
    admin,
    config: resolved,
    load: signedProfileLoader(() => federationContext()),
  });

  // Who hears about a comment. It reads the users file and the mail
  // settings per message rather than at boot, so an address added on the users
  // screen is written to by the very next comment.
  const notifications = createCommentNotifier({ ...site, mail, cited });

  const replyReview = createReplyReview({
    admin,
    store,
    config: resolved,
    settings,
    conversation,
    notices: notifications,
    refusedIn,
    deletedWithLines,
  });

  const activityNotices = createActivityNotices({ mail, config: resolved });

  const federated = {
    ...site,
    actorProfiles,
    cited: citedWith,
    replies: replyReview,
    conversation,
    notices: activityNotices,
  };
  const federationData = async () => {
    const settled = await settings.values(SITE);
    return { ...federated, site: settled, cited: citedWith(settled) };
  };
  const federationContext = async () =>
    federation.createContext(new URL(resolved.baseUrl), await federationData());

  const learnHandles = handleLearner(federationContext);

  const replyBackfill = createReplyBackfill({
    ...site,
    conversation,
    load: signedRepliesLoader(federationContext),
    review: replyReview,
    heard: (actorId) => {
      actorProfiles.capture(actorId);
    },
  });

  // Federation listens to the index rather than to the admin, so a post edited
  // on disk federates exactly as one saved through the editor does.
  const delivery = createDeliveryService({
    ...federated,
    federation,
    citedPagesRead: (document) => replyContexts.whenRead(document),
  });

  const replyNotices = createReplyNotices({
    ...site,
    conversation,
    notices: notifications,
  });

  // A user who asked for an hourly or a daily digest hears nothing from the
  // notifiers and one message when a digest is due from here,
  // listing whatever is still pending then and whatever
  // else they batch that happened since. It reads the users file, the site
  // settings, the notice log and the record of what it has sent per run, for the same reason: a
  // mode chosen on Settings > Notifications takes effect at the next tick.
  const digests = createCommentDigest({ ...site, mail, cited });

  // And so does the webmention sender: telling the pages a post links to is
  // the same news as telling the followers, and it should not matter which
  // door the post came in by.
  const webmentions = createWebmentionService({
    ...site,
    redirects,
    homePage: () => frontPages(store, renderer.frontPageSlugs()).home,
    notifications,
    conversation,
  });

  // The notify server listens to the index for the same reason: a post edited
  // on disk changed the same feeds as one saved through the editor.
  const notifier = createFeedNotifier({ config: resolved, settings });

  // IndexNow listens for the same reason, and wants the pages as well as the
  // posts: a search engine indexes both.
  const indexNow = createIndexNowNotifier({ config: resolved, settings });
  mintMissingIndexNowKey(settings, 'boot').catch((thrown: unknown) => {
    console.error(`No IndexNow key was minted: ${messageOf(thrown)}`);
  });

  // A post whose date is in the future is held back, and nothing
  // watches a clock: this is what notices that one has come due and reports it
  // as the publish it is, so delivery, the notifier and a site's `onPublish`
  // all run without knowing a timer was involved. Subscribed to every change
  // so a save that moves a date moves the timer with it.
  const scheduler = createScheduler({
    store,
    announce: (change) => content.announce(change),
    watermark: {
      read: () => admin.getState(SCHEDULE_WATERMARK_KEY),
      write: (instant) => {
        admin.setState(SCHEDULE_WATERMARK_KEY, instant);
      },
      readFirstRun: () => admin.getState(SCHEDULE_FIRST_RUN_KEY),
      writeFirstRun: (instant) => {
        admin.setState(SCHEDULE_FIRST_RUN_KEY, instant);
      },
    },
  });

  // Relay subscriptions (FEP-ae0c). The list is a setting and the handshake is
  // a record, so serving reconciles the two: a relay the file names and the
  // database has never heard of is followed then, which is what makes a
  // rebuilt database catch up rather than silently stop federating to it.
  const relays = createRelayService({ ...federated, federation });
  const startRelaySync = (): void => {
    relays.sync().catch((thrown: unknown) => {
      console.warn(`The relays could not be read: ${messageOf(thrown)}`);
    });
  };
  const sendRelayUndosHeldByDevMode = ({ next }: { readonly next: boolean }): void => {
    if (!next) startRelaySync();
  };
  settings.watch(SITE.relays, startRelaySync);
  settings.watch(DEV_MODE.on, sendRelayUndosHeldByDevMode);
  settings.watch(SITE.wiki_base, rescanOnWikiBaseChange(content));

  const following = createFollowingService({ list: FOLLOWING, config: resolved, settings });
  settings.watch(SITE.following_opml, () => {
    following.settingChanged();
  });
  const blogroll = createFollowingService({ list: BLOGROLL, config: resolved, settings });
  settings.watch(SITE.blogroll_opml, () => {
    blogroll.settingChanged();
  });
  settings.watch(SITE.gemini, async ({ next }) => {
    if (next) await warnAboutGeminiCertificate(resolved, settings);
  });

  const jobs = createJobQueue({
    transport: resolved.jobs.transport ?? createInProcessTransport(),
    records: resolved.jobs.records ?? createFileRecords(dataPath(resolved.dataDir, JOBS)),
    jobs: [
      stripMetadataJob(resolved.contentDir),
      resendJob({ store, content, delivery, webmentions }),
      retryDeliveriesJob({ store, admin, config: resolved, delivery }),
      siteExportJob({ config: resolved, settings, plugins }, resolved.now),
      fontFetchJob(fonts),
      ...(resolved.jobs.definitions ?? []),
    ],
    now: resolved.now,
  });

  async function selfContainedPosts(): Promise<void> {
    try {
      await moveIntoSelfContainedPosts({
        contentDir: resolved.contentDir,
        dataDir: resolved.dataDir,
        store,
        admin,
        isHeld: async (url) => replyContexts.held(url, await settings.values(SITE)) !== undefined,
      });
    } finally {
      postsSelfContained();
    }
  }

  const changeSubscribers: readonly ContentEventListener[] = [
    // First, so it judges whether a post is public no later than the
    // subscribers that act on it: one that saw the post still held must never
    // find the scheduler has written it off as already announced.
    (change) => {
      scheduler.handle(change);
    },
    // A watched change waits for its burst to settle, as a scan does: a git
    // pull that moves a post and adds another at its old URL must not hand the
    // new post's comments to the moved one before the new one is indexed.
    async (change) => {
      const { previous, next, origin } = change;
      if (next === undefined) return;
      const left = previous?.permalink === next.permalink ? undefined : previous?.permalink;
      if (origin === 'scan' || origin === 'watch') {
        if (left !== undefined && !movedSinceSettled.has(left)) {
          movedSinceSettled.set(left, next.path);
        }
        return;
      }
      await followMovedComments(commentRecords, store, next, left);
      followMovedWebmentions(admin, store, resolved.baseUrl);
    },
    (change) => delivery.handle(change),
    async ({ next }) => {
      if (next !== undefined) await replyReview.documentChanged(next);
    },
    (change) => {
      replyNotices.handle(change);
    },
    (change) => {
      webmentions.handle(change);
    },
    (change) => {
      replyContexts.handle(change);
    },
    (change) => {
      notifier.handle(change);
    },
    (change) => {
      indexNow.handle(change);
    },
  ];
  for (const listener of changeSubscribers) content.events.on('change', listener);

  // A reply under a reply post or a comment's page changes what its page
  // says, whichever door it came in by, and the page tells what it answers
  // (a salmention).
  const conversationWriteSubscribers: readonly ((written: ConversationWrite) => void)[] = [
    (written) => {
      replyNotices.queueNoticesFor(written);
    },
    (written) => {
      webmentions.heard(written);
    },
  ];
  for (const listener of conversationWriteSubscribers) admin.onConversationWrite(listener);

  let stopTakingOver = (): void => undefined;
  const lifecycle: readonly Service[] = [
    // Before the federation queue listens, so a message put back is handled
    // before the later ones of its ordering key.
    {
      name: 'what the last worker left in the queue',
      start: () => {
        if (resolved.federation.queue === undefined) {
          stopTakingOver();
          stopTakingOver = takeOverAbandonedMessages(resolved.dataDir);
          dropMessagesSignedByRetiredKeys(resolved.dataDir, heldPrivateKeys(resolved.dataDir));
        }
        markForgottenDeliveries(admin, {
          dataDir: resolved.dataDir,
          queue: resolved.federation.queue,
          now: resolved.now,
        });
      },
      stop: () => {
        stopTakingOver();
      },
    },
    // Only a CMS that serves subscribes, so a CLI command never sends a
    // Follow or an Undo, and only once forgotten deliveries are marked, so
    // the Follow's row is not taken for one of them.
    { name: 'relays', start: startRelaySync, settled: () => relays.settled() },
    // The index is brought up to date before the first request, so a site
    // never serves a stale document, and the watcher takes over from there.
    {
      name: 'the content index',
      start: async () => {
        await content.start();
      },
      stop: () => content.stop(),
    },
    { name: 'self-contained posts', start: selfContainedPosts, stop: postsSelfContained },
    // Before the first request, so a delete that was interrupted is finished.
    {
      name: 'reply review',
      start: () => replyReview.start(),
      stop: () => {
        replyReview.stop();
      },
      settled: () => replyReview.settled(),
    },
    // After the scan, because the catch-up reads the index: a post whose
    // date passed while nothing was running is published here, once.
    {
      name: 'the scheduler',
      start: () => scheduler.start(),
      stop: () => {
        scheduler.stop();
      },
      settled: () => scheduler.settled(),
    },
    // After the scan, so a job reads an index that is up to date. Settled
    // before delivery, so what a job queued there is waited for after it.
    {
      name: 'the job queue',
      start: () => jobs.start(),
      stop: () => {
        jobs.stop();
      },
      settled: () => jobs.close(),
    },
    { name: 'federation delivery', settled: () => delivery.settled() },
    {
      name: 'the federation queue',
      start: async () => {
        if (federationQueue === undefined) return;
        if (federationQueue.kind === 'pausing') federationQueue.resume();
        federation.startQueue(await federationData()).catch((error: unknown) => {
          console.error(`The federation queue stopped: ${messageOf(error)}`);
        });
      },
      stop: () => {
        if (federationQueue?.kind === 'pausing') federationQueue.pause();
      },
      settled: async () => {
        await federationQueue?.settled();
      },
      release: () => {
        federationQueue?.close();
      },
    },
    {
      name: 'webmentions',
      start: () => webmentions.start(),
      stop: () => {
        webmentions.stop();
      },
      settled: () => webmentions.settled(),
    },
    {
      name: 'reply contexts',
      start: () => {
        replyContexts.catchUp();
      },
      settled: () => replyContexts.settled(),
    },
    sweeping('avatars', avatars),
    { name: 'fonts', settled: () => fonts.settled() },
    sweeping('actor profiles', actorProfiles),
    sweeping('reply backfill', replyBackfill),
    sweeping('the retention sweep', retention),
    sweeping('digests', digests),
    sweeping('the following list', following),
    sweeping('the blogroll', blogroll),
    { name: 'feed pings', settled: () => notifier.settled() },
    {
      name: 'IndexNow',
      // What was gathered and not yet sent is dropped rather than sent on the
      // way down; a batch already going out finishes.
      settled: (ending) => {
        if (ending === 'close') indexNow.close();
        return indexNow.settled();
      },
    },
    {
      name: 'plugins',
      start: () => plugins.reconcile(readEnabledPlugins(resolved.contentDir)),
      stop: (ending) => stopPlugins(plugins, ending),
    },
    { name: 'reply notices', settled: () => replyNotices.settled() },
    { name: 'notifications', settled: () => notifications.settled() },
    { name: 'mail', settled: () => mail.settled() },
    // A page render derives an upload's variants in the background; the
    // encode finishes before the directories it writes into can be removed.
    { name: 'image variants', settled: () => settleImageVariants(resolved) },
    { name: 'the activity log', settled: () => activityLogSettled(resolved.dataDir) },
  ];

  return {
    content,
    conversation,
    renderer,
    redirects,
    mail,
    federation,
    federationKv,
    inboxRefusals,
    inboxLimit,
    delivery,
    relays,
    webmentions,
    replyContexts,
    avatars,
    fonts,
    actorProfiles,
    replyReview,
    activityNotices,
    replyBackfill,
    retention,
    notifier,
    indexNow,
    notifications,
    digests,
    following,
    blogroll,
    scheduler,
    learnHandles,
    siteRecords: siteRecords(resolved),
    maintenance: createMaintenanceSwitch({ settings, now: resolved.now }),
    indieauth: createIndieAuthState(resolved.now),
    jobs,
    selfContainedPosts,
    lifecycle,
  };
}

function sweeping(
  name: string,
  service: { start(): void; stop(): void; settled(): Promise<void> },
): Service {
  return {
    name,
    start: () => {
      service.start();
    },
    stop: () => {
      service.stop();
    },
    settled: () => service.settled(),
  };
}

function stopPlugins(plugins: PluginRegistry, ending: Ending): Promise<void> {
  switch (ending) {
    case 'drain':
      return plugins.reconcile(new Set());
    case 'close':
      return plugins.close();
  }
}

function rescanOnWikiBaseChange(content: ContentSync): () => Promise<void> {
  return async () => {
    await content.sync();
  };
}
