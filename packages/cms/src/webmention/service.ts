import { createHash } from 'node:crypto';

import type {
  AdminStore,
  ConversationWrite,
  SentWebmention,
  WebmentionSendStatus,
} from '../store/admin-store.ts';
import { permalinkOwner } from '../comments/records.ts';
import type { CommentNotices } from '../comments/intake.ts';
import type { CommentRecords } from '../comments/records.ts';
import type { ResolvedConfig } from '../config.ts';
import type { Document } from '../content/document.ts';
import { holdOutbound } from '../dev-mode.ts';
import type { SettingsRegistry } from '../settings/types.ts';
import { SITE } from '../site/namespace.ts';
import type { SiteSettings } from '../site/settings.ts';
import { citationsOf } from '../content/citation.ts';
import { isMigrated, isMigratedArrival } from '../content/migrated.ts';
import { replyTarget } from '../content/post-type.ts';
import { reviewOf } from '../content/review.ts';
import type { CatalogReader, DocumentLookup, IndexClock, IndexWriter } from '../content/store.ts';
import { rewriteFrontMatter, withDocumentWrites } from '../content/save.ts';
import { nonEmptyStrings } from '../util/guards.ts';
import type { DocumentChange } from '../content/sync.ts';
import { isFederatedDocument } from '../content/served.ts';
import { messageOf } from '../util/errors.ts';
import {
  createConcurrencyLimit,
  createKeyedConcurrencyLimit,
  createSerialQueue,
} from '../util/queue.ts';
import { absoluteUrl } from '../util/url.ts';
import { permalinkOfObjectId } from '../content/permalinks.ts';
import type { RedirectSource } from '../content/redirects.ts';
import { waitingChecks } from './checks.ts';
import type { AcceptedWebmention, WaitingCheck } from './checks.ts';
import { discoverEndpoint } from './discovery.ts';
import { requestPublic } from './fetch-public.ts';
import { externalLinks, externalTarget } from './links.ts';
import { checkWebmentionRequest, verifyWebmention } from './receive.ts';
import type { WebmentionOutcome } from './receive.ts';
import { postSyndicatedAt, selectedTargets, syndicationTargetsReader } from './syndication.ts';
import { SYNDICATION_FRONT_MATTER_KEY } from '../content/syndicate-to.ts';
import type { SyndicationTarget } from '../content/syndicate-to.ts';
import { isWithheld } from '../comments/conversation.ts';
import type { ConversationReader, ThreadReply, Upstream } from '../comments/conversation.ts';
import { originalIn } from './cited-context.ts';

/**
 * Telling the pages a post links to that it links to them.
 *
 * The other half of the same conversation the fediverse carries: a post is
 * published, and everything it points at is asked whether it takes webmentions
 * and told if it does. It is driven by the same index changes delivery is —
 * a post saved in the editor and a post edited on disk are one thing here —
 * and, like delivery, it ignores a full scan: the boot scan reports a cold
 * index as a directory full of creations, and notifying every page the archive
 * has ever linked to every time somebody deleted the database would be a
 * denial of service with this site's name on it.
 *
 * What is recorded is a cache of outcomes, one row per (post, target), exactly
 * as `ap_deliveries` is: the links themselves are in the post's
 * file, so a database thrown away costs the record of how it went and nothing
 * else — and {@link WebmentionSender.send} reads the file again rather than
 * replaying anything.
 */

/** How long one webmention POST is given before it is abandoned. */
export const SEND_TIMEOUT_MS = 10_000;

/**
 * How many salmentions one page sends one target in {@link SALMENTION_WINDOW_MS}.
 * Two sites that both send them, each answering the other, stop
 * on their own once neither has anything new; this is for one that never
 * settles, such as a page that prints something different every time it is
 * read.
 */
export const SALMENTION_LIMIT = 5;
export const SALMENTION_WINDOW_MS = 60 * 60 * 1000;

/**
 * How long an accepted webmention whose source could not be read waits before
 * each further check. After the last, it is given up.
 */
export const RETRY_DELAYS_MS: readonly number[] = [
  60 * 1000,
  10 * 60 * 1000,
  60 * 60 * 1000,
  6 * 60 * 60 * 1000,
];

/** How many accepted webmentions may wait for their check at once. */
export const MAX_WAITING_CHECKS = 1000;

/**
 * How many checks run at once, and how many of those read from one host, so
 * one slow source holds one check and not every check behind it.
 */
export const CHECK_LIMIT = 4;
export const CHECKS_PER_HOST = 1;

/** What one post's links came to. */
export interface WebmentionReport {
  /** The post they were in. */
  readonly slug: string;
  /** Its absolute URL, which is the `source` that was sent. */
  readonly source: string;
  /** One row per external link, in the order the post links to them. */
  readonly sent: readonly SentWebmention[];
}

/** Where a service reports what it could not do. `console` will do. */
export interface WebmentionLogger {
  warn(message: string): void;
}

/** What {@link createWebmentionService} needs. */
export interface CreateWebmentionServiceOptions {
  /** Where the outcomes are recorded, and where the comment index lives. */
  admin: AdminStore;
  /** The content index, which a resend reads the post out of. */
  store: DocumentLookup & CatalogReader & IndexClock & IndexWriter;
  /**
   * Config after defaults: the base URL, the content and data directories, the
   * clock, the checker an incoming webmention is put through, and how one
   * whose source could not be read is tried again.
   */
  config: Pick<
    ResolvedConfig,
    'baseUrl' | 'contentDir' | 'dataDir' | 'now' | 'commentChecker' | 'hostLookup' | 'webmentions'
  >;
  settings: SettingsRegistry;
  /** The site's declared redirects, which an accepted target is followed through when it is checked. */
  redirects: RedirectSource;
  /** The page the Reading setting serves at `/` now, or `undefined` for the latest posts. */
  homePage: () => Document | undefined;
  /** Where failures are reported. Defaults to `console`. */
  logger?: WebmentionLogger | undefined;
  /**
   * Who to tell when an incoming webmention lands in the queue.
   *
   * Handed straight to the intake, which decides whether this one is worth a
   * message. Optional, because a service built for a test of sending has
   * nobody to tell; the CMS always hands one in.
   */
  notifications?: CommentNotices | undefined;
  /**
   * What says which reply on a post an incoming webmention answers,
   * and which pages a salmention goes from.
   */
  conversation: Pick<ConversationReader, 'replyFinder' | 'upstreams' | 'documentOf' | 'comment'>;
}

/** Sends a site's webmentions, takes the ones sent to it, and remembers both. */
export interface WebmentionService {
  /**
   * Consider one index change and tell whatever pages it moved. Returns as
   * soon as the sends are queued rather than when they are answered — a save
   * is not something a stranger's server should be able to hold up.
   */
  handle(change: DocumentChange): void;
  /**
   * Consider one comment or activity written to the index, and send
   * a salmention from each page whose replies it changed. Returns at once, as
   * {@link handle} does.
   */
  heard(written: ConversationWrite): void;
  /**
   * Send one post's webmentions again, from the file as it now reads.
   *
   * Not "send those again": the links are read out of the post at the moment
   * this is called, so a link added since the last publish goes
   * out and one taken out is told, which is what somebody pressing Resend is
   * asking for. `undefined` when nothing is at that content path.
   */
  send(path: string): Promise<WebmentionReport | undefined>;
  /**
   * Record one webmention the endpoint has accepted, then check it out of the
   * request that brought it.
   *
   * Resolves once the record is written, which is what a 202 promises: the
   * check is made from the record, so a restart before it finishes leaves it
   * for the next start. `checked` is the outcome of the check, for a
   * pingback, which answers with it, or a test; nothing has to look at it.
   * It is `undefined` when the source is not read now: the site is stopping,
   * or the check waits to try again. The record waits for that try.
   *
   * The same source and target sent again while its check waits to start
   * joins that check. Sent while the source is being read, it has the source
   * read once more afterwards, since the page may have changed. `busy` when
   * {@link MAX_WAITING_CHECKS} others are waiting and nothing was recorded.
   */
  receive(accepted: AcceptedWebmention): Promise<ReceivedWebmention>;
  /**
   * Tell `original` about every public post that replies to `copy`, once its
   * reply context has found that the copy is of it: the post was
   * sent before anybody knew.
   */
  originalFound(copy: string, original: string): void;
  /** Check, or wait to check again, every accepted webmention a previous run left. */
  start(): Promise<void>;
  /** Start no more checks: what is left waits in its record for the next start. */
  stop(): void;
  /** Resolve once every queued send and check has finished, however it finished. */
  settled(): Promise<void>;
}

/** An accepted webmention, recorded, or not when too many are waiting. */
export type ReceivedWebmention =
  | { readonly busy: false; readonly checked: Promise<WebmentionOutcome | undefined> }
  | { readonly busy: true };

/** Build the webmention service for one site. */
export function createWebmentionService(
  options: CreateWebmentionServiceOptions,
): WebmentionService {
  const { admin, store, config, settings } = options;
  const logger = options.logger ?? console;

  /** The comment files an incoming webmention is written into. */
  const records: CommentRecords = {
    admin,
    contentDir: config.contentDir,
    dataDir: config.dataDir,
  };

  const checkSlots = createConcurrencyLimit(CHECK_LIMIT);
  const hostSlots = createKeyedConcurrencyLimit(CHECKS_PER_HOST);
  const waiting = waitingChecks(
    config.dataDir,
    config.webmentions.maxWaiting ?? MAX_WAITING_CHECKS,
  );
  const retryDelays = config.webmentions.retryDelaysMs ?? RETRY_DELAYS_MS;
  const recording = new Set<Promise<WaitingCheck | undefined>>();
  const queued = new Map<string, Promise<WebmentionOutcome | undefined>>();
  const reading = new Set<string>();
  const sentAgain = new Set<string>();
  const timers = new Map<string, NodeJS.Timeout>();
  let stopped = false;

  const sends = createSerialQueue();

  const targets = syndicationTargetsReader(config.contentDir);

  /**
   * Tell one page about one post, and answer with what happened and, when the
   * page made a copy of the post, where the copy is.
   */
  async function tell(slug: string, source: string, target: string): Promise<Told> {
    const endpoint = await discoverEndpoint(target, config.hostLookup);
    if (endpoint === undefined) {
      // Not a failure: most of the web takes no webmentions, and recording it
      // is what tells a person why nothing went.
      return { sent: record(slug, source, target, null, 'none', null) };
    }

    const answered = await requestPublic(endpoint, {
      lookup: config.hostLookup,
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'text/html, application/json;q=0.9, */*;q=0.8',
      },
      body: new URLSearchParams({ source, target }).toString(),
    });

    const failed = (error: string): Told => {
      logger.warn(`Could not send a webmention for ${source}: ${error}`);
      return { sent: record(slug, source, target, endpoint, 'failed', error) };
    };
    if (!answered.ok) return failed(answered.reason);
    const { response, url } = answered;
    if (!response.ok) return failed(`${endpoint} answered ${String(response.status)}`);

    return {
      sent: record(slug, source, target, endpoint, 'sent', null),
      copy: copyOf(response, url),
    };
  }

  /** Write one outcome down. */
  function record(
    slug: string,
    source: string,
    target: string,
    endpoint: string | null,
    status: WebmentionSendStatus,
    error: string | null,
  ): SentWebmention {
    return admin.recordSentWebmention({ slug, source, target, endpoint, status, error });
  }

  /** The URLs of the targets a version of a post selects. */
  function selectedUrls(document: Document | undefined, language: string): string[] {
    if (document === undefined) return [];
    return selectedTargets(document, targets(), language).map((target) => target.url);
  }

  async function held(source: string, links: readonly string[]): Promise<boolean> {
    return (
      links.length > 0 &&
      (await holdOutbound(settings, config, { kind: 'webmention', what: source, to: links }))
    );
  }

  /** Tell every one of a post's targets, one after another. */
  async function tellAll(slug: string, source: string, links: readonly string[]): Promise<Told[]> {
    if (await held(source, links)) return [];
    const outcomes: Told[] = [];
    for (const target of links) outcomes.push(await tell(slug, source, target));
    return outcomes;
  }

  /**
   * Bring the post's `syndication` list in line with what was just sent: a
   * target the post selects has the copy it answered with listed in place of
   * the one it made before, and the copy of a target only an earlier version
   * selected, of a post nobody can read, or of a post's old permalink is
   * taken out. Which target made a copy is what its sent webmention records,
   * since a copy may live on another host than the target, as Bridgy
   * Publish's do. A copy no target made, such as one listed by hand, is left
   * alone. A target's URL is the one it had for the version that selected
   * it, since it can follow the post's language.
   *
   * The list is written without touching `updated`, and the index is updated
   * from the bytes written, so the change is no news and nothing is sent
   * again for it.
   */
  async function keepCopies(
    document: Document,
    versions: readonly (Document | undefined)[],
    current: Document | undefined,
    outcomes: readonly Told[],
    language: string,
    moved = false,
  ): Promise<void> {
    const targeted = new Set(versions.flatMap((version) => selectedUrls(version, language)));
    const selected = new Set(selectedUrls(current, language));
    const made = new Map(
      admin.listSentWebmentions(document.slug).map((sent) => [sent.target, sent.copy]),
    );
    const gone = new Set<string>();
    const added: string[] = [];
    const recorded = new Map<string, string | null>();
    for (const { sent, copy } of outcomes) {
      if (!targeted.has(sent.target)) continue;
      const earlier = moved ? null : (made.get(sent.target) ?? null);
      const kept = selected.has(sent.target) ? (copy ?? earlier) : null;
      const before = made.get(sent.target) ?? null;
      if (kept === before) continue;
      if (before !== null) gone.add(before);
      if (kept !== null) added.push(kept);
      recorded.set(sent.target, kept);
    }
    if (recorded.size === 0) return;

    await withDocumentWrites(config.contentDir, () =>
      rewriteFrontMatter({
        contentDir: config.contentDir,
        store,
        path: document.path,
        keys: (written) => {
          const listed = nonEmptyStrings(written.extra[SYNDICATION_FRONT_MATTER_KEY]);
          const copies = [...new Set([...listed.filter((url) => !gone.has(url)), ...added])];
          return { [SYNDICATION_FRONT_MATTER_KEY]: copies.length === 0 ? undefined : copies };
        },
      }),
    );
    for (const [target, copy] of recorded) {
      admin.recordSyndicationCopy(document.slug, target, copy);
    }
  }

  // The documents whose conversations changed since the salmentions were
  // last looked at. A webmention carrying nested replies writes several
  // comments in a row, and they are looked at once.
  const changed = new Map<string, Document>();
  let looking = false;

  function conversationChanged(document: Document): void {
    changed.set(document.path, document);
    if (looking) return;
    looking = true;
    sends
      .run(async () => {
        looking = false;
        const documents = [...changed.values()];
        changed.clear();
        const site = await settings.values(SITE);
        for (const one of documents) {
          for (const upstream of options.conversation.upstreams(one, site)) {
            await salmention(upstream);
          }
        }
      })
      .catch((thrown: unknown) => {
        logger.warn(`A salmention failed: ${messageOf(thrown)}`);
      });
  }

  /**
   * Tell what a page answers that the replies under it changed, when they did
   * since it was last told, and it has not been told too often lately.
   */
  async function salmention(upstream: Upstream): Promise<void> {
    const at = config.now();
    const fingerprint = fingerprintOf(upstream.replies);
    const targets = new Set(
      [upstream.target, originalIn(upstream.post, upstream.target)].flatMap((url) => {
        const target = externalTarget(url, config.baseUrl);
        return target === undefined ? [] : [target];
      }),
    );
    for (const target of targets) {
      const key = `salmention:${upstream.source} ${target}`;
      const recorded = admin.getState(key);
      // A post brought over from another site arrives with the replies it
      // already had, which are not news to anybody: they are where it starts.
      if (recorded === undefined && isMigrated(upstream.post)) {
        admin.setState(key, JSON.stringify({ fingerprint, sent: [] }));
        continue;
      }
      const told = toldOf(recorded);
      if (told.fingerprint === fingerprint) continue;
      const recent = told.sent.filter(
        (sent) => at.getTime() - Date.parse(sent) < SALMENTION_WINDOW_MS,
      );
      if (recent.length >= SALMENTION_LIMIT) {
        logger.warn(
          `Not sending another salmention from ${upstream.source} to ${target} this hour.`,
        );
        continue;
      }
      if (await held(upstream.source, [target])) continue;
      admin.setState(key, JSON.stringify({ fingerprint, sent: [...recent, at.toISOString()] }));
      await tell(upstream.post.slug, upstream.source, target);
    }
  }

  /** Tell whatever pages one change of a post moved, as {@link WebmentionService.handle} says. */
  function sendFor(change: DocumentChange, language: string): void {
    const now = config.now();
    const document = change.next ?? change.previous;
    if (document === undefined || isMigratedArrival(change, now)) return;

    // Nothing goes out about a post the outside world has never been able to
    // read: a draft edited into another draft is not news.
    const wasPublic = isPublic(change.previous, now);
    const isNowPublic = isPublic(change.next, now);
    if (!wasPublic && !isNowPublic) return;

    // Both versions' links, because a page that has just been unlinked has
    // to be told too: it goes and looks, finds the link gone, and drops what
    // it was showing. That is how a webmention is withdrawn — there is no
    // other way to say it.
    const source = absoluteUrl(document.permalink, config.baseUrl);
    const links = targetsOf([change.previous, change.next], targets(), config.baseUrl, language);
    if (links.length === 0) return;

    // A post that moved is a new source to its targets, which answer with
    // their copies of it under its new permalink.
    const moved =
      change.previous !== undefined &&
      change.next !== undefined &&
      change.previous.permalink !== change.next.permalink;
    const current = isNowPublic ? change.next : undefined;

    sends
      .run(async () => {
        await keepCopies(
          document,
          [change.previous, change.next],
          current,
          await tellAll(document.slug, source, links),
          language,
          moved,
        );
      })
      .catch((thrown: unknown) => {
        logger.warn(`A webmention failed: ${messageOf(thrown)}`);
      });
  }

  function tellOriginal(copy: string, target: string): void {
    const now = config.now();
    for (const document of store.listAll()) {
      if (replyTarget(document) !== copy || !isPublic(document, now) || isMigrated(document)) {
        continue;
      }
      const source = absoluteUrl(document.permalink, config.baseUrl);
      sends
        .run(async () => {
          if (!(await held(source, [target]))) await tell(document.slug, source, target);
        })
        .catch((thrown: unknown) => {
          logger.warn(`A webmention failed: ${messageOf(thrown)}`);
        });
    }
  }

  function whenSending(then: (site: SiteSettings) => void): void {
    sends
      .run(async () => {
        const site = await settings.values(SITE);
        if (site.webmentions_send) then(site);
      })
      .catch((thrown: unknown) => {
        logger.warn(`A webmention failed: ${messageOf(thrown)}`);
      });
  }

  function run(check: WaitingCheck): Promise<WebmentionOutcome | undefined> {
    const known = queued.get(check.id);
    if (known !== undefined) {
      if (reading.has(check.id)) sentAgain.add(check.id);
      return known;
    }
    if (timers.has(check.id)) return Promise.resolve(undefined);
    const job = hostSlots
      .run(hostOf(check.source), () => checkSlots.run(() => checkUntilCurrent(check)))
      .finally(() => {
        queued.delete(check.id);
      });
    queued.set(check.id, job);
    return job;
  }

  async function checkUntilCurrent(check: WaitingCheck): Promise<WebmentionOutcome | undefined> {
    let outcome: WebmentionOutcome | undefined;
    do {
      if (stopped) return outcome;
      sentAgain.delete(check.id);
      reading.add(check.id);
      try {
        outcome = await checkAndRecord(check, () => sentAgain.has(check.id) && !stopped);
      } finally {
        reading.delete(check.id);
      }
    } while (sentAgain.has(check.id));
    return outcome;
  }

  function wait(check: WaitingCheck, delay: number): void {
    const timer = setTimeout(() => {
      timers.delete(check.id);
      void run(check);
    }, delay);
    timer.unref();
    timers.set(check.id, timer);
  }

  async function checkAndRecord(
    check: WaitingCheck,
    again: () => boolean,
  ): Promise<WebmentionOutcome> {
    let outcome: WebmentionOutcome;
    try {
      outcome = await checkNow(check);
    } catch (thrown) {
      const reason = messageOf(thrown);
      logger.warn(`A webmention from ${check.source} could not be checked: ${reason}`);
      outcome = { kind: 'unreachable', reason };
    }
    try {
      if (again()) return outcome;
      if (outcome.kind === 'unreachable') await checkAgainLater(check);
      else await waiting.remove(check.id);
      // A send of the same pair can find the record just before it goes, and
      // the check it asks for needs the record behind it.
      if (again()) await waiting.restore(check);
    } catch (thrown) {
      logger.warn(
        `The check of a webmention from ${check.source} was not recorded: ${messageOf(thrown)}`,
      );
    }
    return outcome;
  }

  async function checkNow(check: WaitingCheck): Promise<WebmentionOutcome> {
    const site = await settings.values(SITE);
    if (!site.webmentions_receive) {
      return { kind: 'refused', problem: 'target', message: 'This site takes no webmentions.' };
    }
    const pages = {
      store,
      redirects: options.redirects.current(),
      home: options.homePage(),
      conversation: options.conversation,
      site,
    };
    const request = checkWebmentionRequest(check.source, check.target, {
      ...pages,
      baseUrl: config.baseUrl,
      syndicatedAt: (url) => postSyndicatedAt(url, store),
    });
    if (!request.ok) return { kind: 'refused', problem: request.problem, message: request.message };
    return await verifyWebmention({
      ...pages,
      incoming: { ...check, document: request.document },
      records,
      dataDir: config.dataDir,
      baseUrl: config.baseUrl,
      conversation: options.conversation,
      checker: config.commentChecker,
      // The intake decides whether this one is news: a page that is
      // edited and re-sent updates the entry it made, and putting the
      // moderators through a message every time would make the notice
      // worth ignoring.
      notices: options.notifications,
      now: config.now(),
      lookup: config.hostLookup,
      logger,
    });
  }

  async function checkAgainLater(check: WaitingCheck): Promise<void> {
    const delay = retryDelays[check.failures];
    if (delay === undefined) {
      logger.warn(
        `Gave up on a webmention from ${check.source}: it could not be checked ${String(check.failures + 1)} times.`,
      );
      await waiting.remove(check.id);
      return;
    }
    const later = await waiting.postpone(check.id, new Date(config.now().getTime() + delay));
    if (later !== undefined && !stopped) wait(later, delay);
  }

  return {
    handle(change) {
      // A full scan is a rebuild of the index, not news about the site.
      if (change.origin === 'scan') return;
      whenSending((site) => {
        sendFor(change, site.language);
        for (const version of [change.previous, change.next]) {
          if (version !== undefined) conversationChanged(version);
        }
      });
    },

    heard(written) {
      const document =
        written.kind === 'comment'
          ? store.getBySlug(written.slug)
          : written.about
              .map((url) => options.conversation.documentOf(url))
              .find((found) => found !== undefined);
      if (document === undefined) return;
      whenSending(() => {
        conversationChanged(document);
      });
    },

    async send(path) {
      const document = store.getByPath(path);
      if (document === undefined) return undefined;
      const { slug } = document;

      const source = absoluteUrl(document.permalink, config.baseUrl);
      const site = await settings.values(SITE);
      if (!site.webmentions_send) return { slug, source, sent: [] };

      const links = targetsOf([document], targets(), config.baseUrl, site.language);

      return await sends.run(async () => {
        const outcomes = await tellAll(slug, source, links);
        const current = isPublic(document, config.now()) ? document : undefined;
        await keepCopies(document, [document], current, outcomes, site.language);
        return { slug, source, sent: outcomes.map((one) => one.sent) };
      });
    },

    async receive(accepted) {
      const adding = waiting.add(accepted, config.now());
      recording.add(adding);
      try {
        const check = await adding;
        return check === undefined ? { busy: true } : { busy: false, checked: run(check) };
      } finally {
        recording.delete(adding);
      }
    },

    async start() {
      stopped = false;
      let held: WaitingCheck[];
      try {
        held = await waiting.list();
      } catch (thrown) {
        logger.warn(`The accepted webmentions could not be read: ${messageOf(thrown)}`);
        return;
      }
      const longest = Math.max(0, ...retryDelays);
      for (const check of held) {
        if (queued.has(check.id) || timers.has(check.id)) continue;
        const delay = Date.parse(check.dueAt) - config.now().getTime();
        if (delay > 0) wait(check, Math.min(delay, longest));
        else void run(check);
      }
    },

    stop() {
      stopped = true;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },

    originalFound(copy, original) {
      const target = externalTarget(original, config.baseUrl);
      if (target === undefined) return;
      whenSending(() => {
        tellOriginal(copy, target);
      });
    },

    async settled() {
      await Promise.allSettled(recording);
      while (queued.size > 0) await Promise.allSettled(queued.values());
      await sends.settled();
    },
  };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/** What a page last told its target, and when it has told it lately. */
interface Salmentioned {
  readonly fingerprint: string;
  readonly sent: readonly string[];
}

/** The ledger entry as the state holds it; nothing recorded is no replies, never told. */
function toldOf(value: string | undefined): Salmentioned {
  const nothing: Salmentioned = { fingerprint: fingerprintOf([]), sent: [] };
  if (value === undefined) return nothing;
  try {
    const parsed = JSON.parse(value) as Partial<Salmentioned>;
    return {
      fingerprint: typeof parsed.fingerprint === 'string' ? parsed.fingerprint : '',
      sent: Array.isArray(parsed.sent) ? parsed.sent.filter((one) => typeof one === 'string') : [],
    };
  } catch {
    return nothing;
  }
}

/** What a reader sees under a page, as one value that changes when any of it does. */
function fingerprintOf(replies: readonly ThreadReply[]): string {
  const shape = (list: readonly ThreadReply[]): unknown[] =>
    list.map((reply) =>
      isWithheld(reply)
        ? [reply.id, shape(reply.replies)]
        : [
            reply.id,
            reply.url,
            reply.author.name,
            reply.content,
            reply.published.toISOString(),
            shape(reply.replies),
          ],
    );
  return createHash('sha256')
    .update(JSON.stringify(shape(replies)))
    .digest('hex');
}

/** One page told, and the copy of the post it made, when it said where. */
interface Told {
  readonly sent: SentWebmention;
  readonly copy?: string | undefined;
}

/**
 * Every external page any of these versions of a post links to, in order: the
 * post it replies to first, and the original that post is a copy of,
 * then what it reposts, likes, bookmarks or reads, then the links in its body,
 * then the syndication targets it selects, which the theme links to inside its
 * h-entry.
 */
function targetsOf(
  documents: readonly (Document | undefined)[],
  declared: readonly SyndicationTarget[],
  baseUrl: string,
  siteLanguage: string,
): string[] {
  const targets = new Set<string>();

  for (const document of documents) {
    if (document === undefined) continue;
    const reply = externalTarget(replyTarget(document), baseUrl);
    if (reply !== undefined) {
      targets.add(reply);
      const original = externalTarget(originalIn(document, replyTarget(document) ?? ''), baseUrl);
      if (original !== undefined) targets.add(original);
    }
    const item = reviewOf(document.extra)?.item;
    const cites = [...citationsOf(document.extra).map(({ url }) => url), item?.url ?? item?.uid];
    for (const url of cites) {
      const cited = externalTarget(url, baseUrl);
      if (cited !== undefined) targets.add(cited);
    }
    for (const target of externalLinks(document.html, baseUrl)) targets.add(target);
    for (const target of selectedTargets(document, declared, siteLanguage)) targets.add(target.url);
  }

  return [...targets];
}

/**
 * Where a target says its copy of the post is: the `Location` of a 201 or 202,
 * as IndieNews and Bridgy Publish answer, resolved against the endpoint.
 */
function copyOf(response: Response, endpoint: string): string | undefined {
  if (response.status !== 201 && response.status !== 202) return undefined;
  const location = response.headers.get('location');
  if (location === null || location === '') return undefined;
  try {
    const url = new URL(location, endpoint);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** Whether a version of a document was one a stranger could read. */
function isPublic(document: Document | undefined, now: Date): boolean {
  return document !== undefined && isFederatedDocument(document, now);
}

/**
 * File the outcomes of a post whose slug changed under the post it is now.
 * Rows are keyed by slug, so a moved post would otherwise show
 * nothing sent and leave its rows to whatever post takes the old slug. A row
 * whose slug names no document belongs to the document its source names, by
 * the redirect rule comment files follow.
 */
export function followMovedWebmentions(
  admin: AdminStore,
  store: DocumentLookup & CatalogReader,
  baseUrl: string,
): void {
  for (const recorded of admin.listSentWebmentionSources()) {
    if (store.getBySlug(recorded.slug) !== undefined) continue;
    const permalink = permalinkOfObjectId(recorded.source, baseUrl);
    const owner = permalink === undefined ? undefined : permalinkOwner(store, permalink);
    if (owner !== undefined) admin.moveSentWebmentions(recorded, owner.slug);
  }
}
