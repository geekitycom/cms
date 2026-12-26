import { MODERATION_ACTIONS } from '../comments/moderate.ts';
import { readFileIfPresentSync, updateFileAtomically } from '../files/atomic.ts';
import type { AdminStore, PostComment } from '../store/admin-store.ts';
import type { ResolvedConfig } from '../config.ts';
import type { DocumentLookup } from '../content/store.ts';
import { postLabel } from '../content/post-type.ts';
import type { CitedPageReader, CitedPagesNow } from '../content/citation.ts';
import type { MailService } from './mail-service.ts';
import { listUsers } from '../site/users.ts';
import { messageOf } from '../util/errors.ts';
import { isRecord } from '../util/guards.ts';
import { lastTimeOfDay } from '../content/time.ts';
import { SITE } from '../site/namespace.ts';
import { DEFAULT_SITE_SETTINGS } from '../site/settings.ts';
import { isTimeOfDay } from '../site/setting-values.ts';
import type { SettingsRegistry } from '../settings/types.ts';
import { absoluteUrl } from '../util/url.ts';
import { wordsUnderEdit } from '../comments/note-words.ts';
import { COMMENTS_NOTIFICATION, onPageOf } from './comments.ts';
import { moderationLink } from './links.ts';
import {
  HOURLY_DIGEST_MS,
  NOTIFICATION_EVENTS,
  isBatchedMode,
  notificationMode,
  notificationWanted,
} from '../site/notification-preferences.ts';
import type {
  NotificationDeliveryMode,
  NotificationEvent,
} from '../site/notification-preferences.ts';
import { markNoticesSent, noticesFor, readNoticeLog } from './notice-log.ts';
import { NOTIFICATION_DIGESTS, dataPath } from '../files/data-files.ts';

export const COMMENT_DIGEST_TEMPLATE = 'comment-digest';

/** Nobody but the site's own user reads it. */
export const DIGEST_TIMES_FILE_MODE = 0o600;

/**
 * How often the timer looks.
 *
 * A minute. The tick is not the window — each user's own mode, and the site's
 * daily digest time, decide whether they are due — so this only sets how promptly a window that has come up is
 * noticed, and a minute's lag on an hourly digest is nothing while a busier
 * tick would be a query a minute for no one.
 */
export const DIGEST_TICK_MS = 60 * 1000;

/**
 * The most items one digest lists.
 *
 * A cap rather than "everything", because "everything" during a spam wave is a
 * message with thousands of entries and three signed links each, which no mail
 * provider would take and nobody could read. What is over the cap is counted
 * in a line at the bottom pointing at the moderation queue, and the next
 * window lists the next hundred.
 */
export const DIGEST_MAX_ITEMS = 100;

/** Where the digest times live for a given data directory. */
export function digestTimesFile(dataDir: string): string {
  return dataPath(dataDir, NOTIFICATION_DIGESTS);
}

/**
 * When each user last had a digest of each event, as
 * `{ [event]: { [userId]: instant } }`.
 *
 * Keyed by event as well as by user because each hourly event is on a window
 * of its own. A file that is missing, damaged or the wrong shape reads as nobody
 * having had anything — the same direction {@link readCommentOptOuts} fails
 * in, and for the same reason: the cost is an hourly digest early or a daily one late, and the
 * alternative is a site whose timer throws over a stray comma.
 */
export function readDigestTimes(dataDir: string): Record<string, Record<string, string>> {
  return digestRecordIn(readFileIfPresentSync(digestTimesFile(dataDir))).times;
}

export function readDailyCheck(dataDir: string): string | undefined {
  return digestRecordIn(readFileIfPresentSync(digestTimesFile(dataDir))).dailyCheckedAt;
}

export async function recordDailyCheck(dataDir: string, at: Date): Promise<void> {
  await updateFileAtomically(
    digestTimesFile(dataDir),
    (current) =>
      digestRecordSource({ ...digestRecordIn(current), dailyCheckedAt: at.toISOString() }),
    { mode: DIGEST_TIMES_FILE_MODE },
  );
}

/**
 * Write down that these users have just been sent a digest of this event.
 *
 * The read is inside the write, so two runs at once cannot lose one another's
 * timestamps.
 */
export async function recordDigestTimes(
  dataDir: string,
  event: string,
  users: readonly number[],
  at: Date,
): Promise<void> {
  if (users.length === 0) return;

  await updateFileAtomically(
    digestTimesFile(dataDir),
    (current) => {
      const { times, dailyCheckedAt } = digestRecordIn(current);
      const forEvent = { ...times[event] };
      for (const id of users) forEvent[String(id)] = at.toISOString();
      return digestRecordSource({ times: { ...times, [event]: forEvent }, dailyCheckedAt });
    },
    { mode: DIGEST_TIMES_FILE_MODE },
  );
}

/**
 * The timer the digest waits on, injected so a test can fire it rather than
 * wait for it. The shape {@link ScheduleTimers} has, for the same reason: a
 * repeating tick, unreferenced so it never holds the process open on its own.
 */
export interface NotificationTimers {
  set(callback: () => void, everyMs: number): unknown;
  clear(handle: unknown): void;
}

/** The real one. */
export const systemNotificationTimers: NotificationTimers = {
  set(callback, everyMs) {
    const handle = setInterval(callback, everyMs);
    handle.unref?.();
    return handle;
  },
  clear(handle) {
    clearInterval(handle as NodeJS.Timeout);
  },
};

/** Where a digest run reports what it could not do. `console` will do. */
export interface DigestLogger {
  warn(message: string): void;
}

/** What {@link createCommentDigest} needs. */
export interface CreateCommentDigestOptions {
  /** The comment index, which is what "still pending" is asked of. */
  admin: AdminStore;
  /** The content index, for the posts the items are on. */
  store: DocumentLookup;
  cited?: CitedPagesNow | undefined;
  /** The one door out for email. */
  mail: MailService;
  /**
   * Config after defaults: the base URL the links are absolute against, the
   * data directory the signing secret and the record live in, and the clock.
   */
  config: Pick<ResolvedConfig, 'baseUrl' | 'dataDir' | 'now'>;
  settings: Pick<SettingsRegistry, 'values'>;
  /** The timer to tick on. Defaults to {@link systemNotificationTimers}. */
  timers?: NotificationTimers | undefined;
  /** How often it ticks. Defaults to {@link DIGEST_TICK_MS}. */
  tickMs?: number | undefined;
  /** The most items one message lists. Defaults to {@link DIGEST_MAX_ITEMS}. */
  maxItems?: number | undefined;
  /** Where failures are reported. Defaults to `console`. */
  logger?: DigestLogger | undefined;
  events?: readonly NotificationEvent[] | undefined;
}

interface DigestSection {
  event: string;
  label: string;
  mode: NotificationDeliveryMode;
  total: number;
  more: number;
  items: Record<string, unknown>[];
  url: string | undefined;
  keys: readonly string[];
}

/** Sends the batched notices. Never throws, and never waits on a provider. */
export interface CommentDigest {
  /**
   * Send a digest to every user who is due one and has something in it.
   * Resolves with how many messages were handed to the mail service.
   */
  run(): Promise<number>;
  /** Start ticking. Safe twice. */
  start(): void;
  /** Stop ticking. Safe before starting and safe twice. */
  stop(): void;
  /** Resolve once the run in flight, if there is one, has finished. */
  settled(): Promise<void>;
}

/** Build the digest sender for one site. */
export function createCommentDigest(options: CreateCommentDigestOptions): CommentDigest {
  const { admin, store, mail, config, settings } = options;
  const timers = options.timers ?? systemNotificationTimers;
  const tickMs = options.tickMs ?? DIGEST_TICK_MS;
  const maxItems = options.maxItems ?? DIGEST_MAX_ITEMS;
  const logger = options.logger ?? console;
  const events = (options.events ?? NOTIFICATION_EVENTS).filter((event) => event.batched);

  let handle: unknown;
  let running: Promise<unknown> = Promise.resolve();

  /** The post an item is on, as a message names it. */
  function postOf(
    comment: PostComment,
    cited: CitedPageReader | undefined,
  ): { title: string; url: string } {
    const document = store.getByPermalink(comment.permalink);
    return {
      title: document === undefined ? comment.permalink : postLabel(document, cited),
      url: absoluteUrl(comment.permalink, config.baseUrl),
    };
  }

  /**
   * One item of the digest: the comment as a message prints it, the post it is
   * on, and its three links.
   *
   * The links are minted per recipient rather than once for the run, because a
   * moderation link is spent the first time it is used: two moderators sharing
   * one link would mean the second of them clicking a dead one.
   */
  function itemFor(
    comment: PostComment,
    now: Date,
    cited: CitedPageReader | undefined,
  ): Record<string, unknown> {
    const context = { dataDir: config.dataDir, baseUrl: config.baseUrl, now };
    return {
      comment: {
        author: comment.author.name,
        // The website they gave, never their email: the message goes to a
        // moderator, but it also goes through a third party's servers.
        website: comment.author.url,
        source: comment.source,
        kind: comment.kind,
        text: comment.content.markdown,
        html: comment.content.html,
        submitted: comment.submitted,
        url: comment.url,
        ...onPageOf(wordsUnderEdit(admin, comment)),
      },
      post: postOf(comment, cited),
      actions: MODERATION_ACTIONS.map((action) => ({
        action,
        label: action === 'approve' ? 'Approve' : action === 'spam' ? 'Spam' : 'Delete',
        url: moderationLink(context, comment.id, action),
      })),
    };
  }

  async function send(): Promise<number> {
    // Asked before anything else, so a site that sends no mail never mints a
    // signing secret it would have no use for and never writes a record of
    // digests it did not send.
    if (!(await mail.configured())) return 0;

    const now = config.now();
    // Read per run rather than held, so a record written by another process —
    // or one restored with the rest of `data/` — is what this run goes on.
    const sentAt = readDigestTimes(config.dataDir);
    const log = readNoticeLog(config.dataDir);
    const site = await settings.values(SITE);
    const sendTime = isTimeOfDay(site.daily_digest_time)
      ? site.daily_digest_time
      : DEFAULT_SITE_SETTINGS.daily_digest_time;
    const dailyCheckedAt = Date.parse(readDailyCheck(config.dataDir) ?? '');
    const neverChecked = Number.isNaN(dailyCheckedAt);
    const dailyDue =
      !neverChecked && dailyCheckedAt < lastTimeOfDay(sendTime, site.timezone, now).getTime();
    const queueUrl = absoluteUrl('/admin/comments', config.baseUrl);
    const settingsUrl = absoluteUrl('/admin/settings/notifications', config.baseUrl);

    let queue: { pending: PostComment[]; cited: CitedPageReader | undefined } | undefined;
    async function waiting() {
      queue ??= {
        pending: admin.listComments({ status: 'pending' }),
        cited: await options.cited?.(),
      };
      return queue;
    }

    async function sectionOf(
      event: NotificationEvent,
      userId: number,
      mode: NotificationDeliveryMode,
    ): Promise<DigestSection | undefined> {
      if (event.name === COMMENTS_NOTIFICATION) {
        const { pending, cited } = await waiting();
        if (pending.length === 0) return undefined;
        const listed = pending.slice(0, maxItems);
        return {
          event: event.name,
          label: event.label,
          mode,
          total: pending.length,
          more: pending.length - listed.length,
          items: listed.map((comment) => itemFor(comment, now, cited)),
          url: queueUrl,
          keys: [],
        };
      }

      const happened = noticesFor(log, event.name, userId);
      if (happened.length === 0) return undefined;
      const listed = happened.slice(0, maxItems);
      return {
        event: event.name,
        label: event.label,
        mode,
        total: happened.length,
        more: happened.length - listed.length,
        items: listed.map(({ key: _key, for: _for, ...shown }) => shown),
        url: undefined,
        keys: listed.map((item) => item.key),
      };
    }

    const recorded = new Map<string, number[]>();
    const carried: { userId: number; event: string; keys: readonly string[] }[] = [];
    let messages = 0;

    for (const user of listUsers(config.dataDir)) {
      if (user.email === undefined || user.email === '') continue;

      const sections: DigestSection[] = [];
      for (const event of events) {
        if (!notificationWanted(user, event.name, events)) continue;
        const mode = notificationMode(user, event.name, events);
        if (!isBatchedMode(mode)) continue;
        const due =
          mode === 'daily'
            ? dailyDue
            : elapsed(sentAt[event.name]?.[String(user.id)], now) >= HOURLY_DIGEST_MS;
        if (!due) continue;
        const section = await sectionOf(event, user.id, mode);
        if (section !== undefined) sections.push(section);
      }
      if (sections.length === 0) continue;

      const comments = sections.find((section) => section.event === COMMENTS_NOTIFICATION);
      void mail.send({
        to: user.email,
        template: COMMENT_DIGEST_TEMPLATE,
        data: {
          sections: sections.map(({ keys: _keys, ...shown }) => shown),
          count: sections.reduce((sum, section) => sum + section.total, 0),
          mode: busiestWindow(sections),
          settingsUrl,
          items: comments?.items ?? [],
          total: comments?.total ?? 0,
          more: comments?.more ?? 0,
          queueUrl,
        },
      });
      messages += 1;

      for (const section of sections) {
        recorded.set(section.event, [...(recorded.get(section.event) ?? []), user.id]);
        carried.push({ userId: user.id, event: section.event, keys: section.keys });
      }
    }

    // After the sends rather than before, because `send` never rejects: a
    // message the provider refuses is retried by the mail service itself, and
    // a run that recorded nothing would send the whole digest again next tick.
    if (dailyDue || neverChecked) await recordDailyCheck(config.dataDir, now);
    for (const [event, users] of recorded) {
      await recordDigestTimes(config.dataDir, event, users, now);
    }
    await markNoticesSent(config.dataDir, carried, now);

    return messages;
  }

  function runOnce(): Promise<number> {
    const started = running.catch(ignore).then(send);
    running = started;
    return started;
  }

  return {
    async run() {
      return await runOnce();
    },

    start() {
      if (handle !== undefined) return;
      handle = timers.set(() => {
        running = runOnce().catch((error: unknown) => {
          // A tick that fails is a line in the log and nothing else: the
          // record was not written, so the next tick tries the same window
          // again.
          logger.warn(`A comment digest could not be sent: ${messageOf(error)}`);
        });
      }, tickMs);
    },

    stop() {
      if (handle !== undefined) timers.clear(handle);
      handle = undefined;
    },

    async settled() {
      await running.catch(ignore);
    },
  };
}

/** How long ago that instant was, or `Infinity` for one that was never. */
function elapsed(instant: string | undefined, now: Date): number {
  if (instant === undefined) return Number.POSITIVE_INFINITY;
  const at = Date.parse(instant);
  // A timestamp nobody can read is a timestamp there is no reason to trust,
  // and treating it as "never" costs one duplicate digest at most.
  if (Number.isNaN(at)) return Number.POSITIVE_INFINITY;
  return now.getTime() - at;
}

interface DigestRecord {
  readonly times: Record<string, Record<string, string>>;
  readonly dailyCheckedAt: string | undefined;
}

function digestRecordIn(source: string | undefined): DigestRecord {
  const parsed = parsedRecord(source);
  const { dailyCheckedAt, ...events } = parsed;

  const times: Record<string, Record<string, string>> = {};
  for (const [event, byUser] of Object.entries(events)) {
    if (!isRecord(byUser)) continue;
    const forEvent: Record<string, string> = {};
    for (const [id, at] of Object.entries(byUser)) {
      if (typeof at === 'string' && at !== '') forEvent[id] = at;
    }
    if (Object.keys(forEvent).length > 0) times[event] = forEvent;
  }
  return { times, dailyCheckedAt: typeof dailyCheckedAt === 'string' ? dailyCheckedAt : undefined };
}

function digestRecordSource({ times, dailyCheckedAt }: DigestRecord): string {
  return `${JSON.stringify({ dailyCheckedAt, ...times }, null, 2)}\n`;
}

function parsedRecord(source: string | undefined): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(source ?? '');
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function ignore(): void {
  // A failed run is already logged; waiting for it must not throw.
}

function busiestWindow(
  sections: readonly { mode: NotificationDeliveryMode }[],
): 'hourly' | 'daily' {
  return sections.some((section) => section.mode === 'hourly') ? 'hourly' : 'daily';
}
