import { statSync } from 'node:fs';

import type { ResolvedConfig } from '../config.ts';
import { holdOutbound } from '../dev-mode.ts';
import { readFileIfPresentSync, writeFileAtomically } from '../files/atomic.ts';
import { BLOGROLL_LIST, dataPath, FOLLOWING_LIST } from '../files/data-files.ts';
import { systemNotificationTimers } from '../notifications/digest.ts';
import type { NotificationTimers } from '../notifications/digest.ts';
import { SITE } from '../site/namespace.ts';
import type { SettingsRegistry } from '../settings/types.ts';
import { isRecord } from '../util/guards.ts';
import { messageOf } from '../util/errors.ts';
import type { HostLookup } from '../util/public-address.ts';
import { createSerialQueue } from '../util/queue.ts';
import { decodeBody, readWithin, requestPublic } from '../webmention/fetch-public.ts';
import { cloudCallback, registerWithCloud, RSSCLOUD_EXPIRY_MS } from './cloud.ts';
import { opmlAlternate, parseOpml } from './opml.ts';
import type { FollowedFeed } from './opml.ts';

export const FOLLOWING_REFRESH_MS = 6 * 60 * 60 * 1000;

const FOLLOWING_EXCHANGE_TIMEOUT_MS = 15_000;

const FOLLOWING_MAX_BYTES = 2_000_000;

const ACCEPT = 'text/x-opml, application/xml;q=0.9, text/xml;q=0.8, text/html;q=0.1';

const HTML_TYPE = /^\s*(?:text\/html|application\/xhtml\+xml)\s*(?:;|$)/i;

/** The least time between two fetches an rssCloud notification asks for. */
export const NOTIFIED_REFRESH_GAP_MS = 60_000;

export interface SubscriptionList {
  readonly setting: typeof SITE.following_opml;
  readonly file: typeof FOLLOWING_LIST;
}

export const FOLLOWING: SubscriptionList = { setting: SITE.following_opml, file: FOLLOWING_LIST };

export const BLOGROLL: SubscriptionList = { setting: SITE.blogroll_opml, file: BLOGROLL_LIST };

export interface FetchedList {
  readonly feeds: readonly FollowedFeed[];
  readonly fetchedAt: string;
  readonly changedAt: string;
  readonly opmlUrl: string;
  readonly etag?: string;
  readonly lastModified?: string;
  /** The rssCloud `pleaseNotify` address the list names, if it names one. */
  readonly cloud?: string;
}

/** The last time the site asked a list's rssCloud server to notify it. */
export interface CloudRegistration {
  readonly server: string;
  readonly resource: string;
  readonly at: string;
  readonly ok: boolean;
  readonly reason?: string;
}

export interface FollowingRecord {
  readonly source: string;
  readonly list?: FetchedList;
  readonly failure?: { readonly at: string; readonly reason: string };
  readonly cloud?: CloudRegistration;
}

const parsedUntilFileChanges = new Map<
  string,
  { readonly stamp: string; readonly record: FollowingRecord | undefined }
>();

export function readFollowing(
  dataDir: string,
  which: SubscriptionList,
): FollowingRecord | undefined {
  const file = dataPath(dataDir, which.file);
  const stats = statSync(file, { throwIfNoEntry: false });
  if (stats === undefined) return undefined;
  const stamp = `${String(stats.ino)}:${String(stats.mtimeMs)}:${String(stats.size)}`;
  const known = parsedUntilFileChanges.get(file);
  if (known?.stamp === stamp) return known.record;
  const text = readFileIfPresentSync(file);
  let record: FollowingRecord | undefined;
  try {
    record = text === undefined ? undefined : recordOf(JSON.parse(text));
  } catch {
    record = undefined;
  }
  parsedUntilFileChanges.set(file, { stamp, record });
  return record;
}

export function servedFollowing(
  dataDir: string,
  which: SubscriptionList,
  source: string,
): FetchedList | undefined {
  return listFor(readFollowing(dataDir, which), source);
}

export interface FollowingStatus {
  readonly fetchedAt?: string;
  readonly feedCount?: number;
  readonly failure?: FollowingRecord['failure'];
  readonly cloud?: CloudRegistration;
}

export function followingStatus(
  dataDir: string,
  which: SubscriptionList,
  source: string,
): FollowingStatus | undefined {
  const record = readFollowing(dataDir, which);
  if (source === '' || record?.source !== source) return undefined;
  return {
    ...(record.list === undefined
      ? {}
      : { fetchedAt: record.list.fetchedAt, feedCount: record.list.feeds.length }),
    ...(record.failure === undefined ? {} : { failure: record.failure }),
    ...(record.cloud === undefined ? {} : { cloud: record.cloud }),
  };
}

function listFor(record: FollowingRecord | undefined, source: string): FetchedList | undefined {
  return source !== '' && record?.source === source ? record.list : undefined;
}

type Fetched =
  | {
      readonly kind: 'list';
      readonly feeds: readonly FollowedFeed[];
      readonly opmlUrl: string;
      readonly etag?: string;
      readonly lastModified?: string;
      readonly cloud?: string;
    }
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'failed'; readonly reason: string };

type Answer =
  | {
      readonly kind: 'body';
      readonly url: string;
      readonly type: string;
      readonly text: string;
      readonly etag?: string;
      readonly lastModified?: string;
    }
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'failed'; readonly reason: string };

async function fetchFollowing(
  source: string,
  held: FetchedList | undefined,
  lookup: HostLookup,
): Promise<Fetched> {
  const signal = AbortSignal.timeout(FOLLOWING_EXCHANGE_TIMEOUT_MS);
  const ask = (url: string): Promise<Answer> =>
    get(url, held?.opmlUrl === url ? held : undefined, lookup, signal);

  let opmlUrl = source;
  let answer = await ask(source);
  if (answer.kind === 'body' && HTML_TYPE.test(answer.type)) {
    const alternate = opmlAlternate(answer.text, answer.url);
    if (alternate === undefined) {
      return { kind: 'failed', reason: 'it answered a web page that names no OPML alternate' };
    }
    opmlUrl = alternate;
    answer = await ask(alternate);
    if (answer.kind === 'body' && HTML_TYPE.test(answer.type)) {
      return { kind: 'failed', reason: `its OPML alternate ${alternate} answered a web page` };
    }
  }
  if (answer.kind !== 'body') return answer;

  const parsed = parseOpml(answer.text);
  if (!parsed.ok) return { kind: 'failed', reason: `it is not OPML: ${parsed.problem}` };
  return {
    kind: 'list',
    feeds: parsed.feeds,
    opmlUrl,
    ...(answer.etag === undefined ? {} : { etag: answer.etag }),
    ...(answer.lastModified === undefined ? {} : { lastModified: answer.lastModified }),
    ...(parsed.cloud === undefined ? {} : { cloud: parsed.cloud }),
  };
}

async function get(
  url: string,
  validators: FetchedList | undefined,
  lookup: HostLookup,
  signal: AbortSignal,
): Promise<Answer> {
  const headers: Record<string, string> = { accept: ACCEPT };
  if (validators?.etag !== undefined) headers['if-none-match'] = validators.etag;
  if (validators?.lastModified !== undefined) {
    headers['if-modified-since'] = validators.lastModified;
  }
  const answered = await requestPublic(url, { lookup, signal, headers });
  if (!answered.ok) return { kind: 'failed', reason: answered.reason };
  const { response } = answered;
  try {
    if (response.status === 304) {
      await response.body?.cancel();
      return { kind: 'unchanged' };
    }
    if (!response.ok) {
      await response.body?.cancel();
      return { kind: 'failed', reason: `${url} answered ${String(response.status)}` };
    }
    const read = await readWithin(response, FOLLOWING_MAX_BYTES, 'refuse');
    if (read === undefined) {
      return {
        kind: 'failed',
        reason: `${url} is larger than ${String(FOLLOWING_MAX_BYTES)} bytes`,
      };
    }
    const etag = response.headers.get('etag') ?? undefined;
    const lastModified = response.headers.get('last-modified') ?? undefined;
    const type = response.headers.get('content-type') ?? '';
    return {
      kind: 'body',
      url: answered.url,
      type,
      text: decodeBody(read.body, type),
      ...(etag === undefined ? {} : { etag }),
      ...(lastModified === undefined ? {} : { lastModified }),
    };
  } catch (thrown) {
    return { kind: 'failed', reason: messageOf(thrown) };
  }
}

function afterFetch(
  record: FollowingRecord | undefined,
  source: string,
  fetched: Fetched,
  now: Date,
): FollowingRecord {
  const at = now.toISOString();
  const held = listFor(record, source);
  const cloud = record?.source === source ? record.cloud : undefined;
  const kept = cloud === undefined ? {} : { cloud };
  switch (fetched.kind) {
    case 'failed':
      return {
        source,
        ...(held === undefined ? {} : { list: held }),
        failure: { at, reason: fetched.reason },
        ...kept,
      };
    case 'unchanged':
      return held === undefined
        ? { source, failure: { at, reason: 'it answered 304 to a request that held no list' } }
        : { source, list: { ...held, fetchedAt: at }, ...kept };
    case 'list': {
      const { kind: _kind, ...fresh } = fetched;
      const same =
        held !== undefined && JSON.stringify(held.feeds) === JSON.stringify(fetched.feeds);
      return {
        source,
        list: { ...fresh, fetchedAt: at, changedAt: same ? held.changedAt : at },
        ...kept,
      };
    }
  }
}

function registrationDue(record: FollowingRecord, now: Date): boolean {
  const { list, cloud } = record;
  if (list?.cloud === undefined) return false;
  if (cloud?.server !== list.cloud || cloud.resource !== list.opmlUrl || !cloud.ok) return true;
  return now.getTime() - new Date(cloud.at).getTime() >= RSSCLOUD_EXPIRY_MS - FOLLOWING_REFRESH_MS;
}

export interface CreateFollowingServiceOptions {
  readonly list: SubscriptionList;
  readonly config: Pick<
    ResolvedConfig,
    'baseUrl' | 'baseUrlSource' | 'dataDir' | 'hostLookup' | 'now'
  >;
  readonly settings: Pick<SettingsRegistry, 'get'>;
  readonly timers?: NotificationTimers | undefined;
  readonly logger?: { warn(message: string): void } | undefined;
}

export interface FollowingService {
  refresh(): Promise<FollowingRecord | undefined>;
  /** Whether `url` is the address the list the setting names was fetched from. */
  follows(url: string): Promise<boolean>;
  /**
   * An rssCloud server says `url` changed. When it is this list, fetch it
   * again, at most once a minute however often the server says so.
   */
  notified(url: string): Promise<boolean>;
  start(): void;
  settingChanged(): void;
  stop(): void;
  settled(): Promise<void>;
}

export function createFollowingService(options: CreateFollowingServiceOptions): FollowingService {
  const { config, list: which, settings } = options;
  const timers = options.timers ?? systemNotificationTimers;
  const logger = options.logger ?? console;
  const fetches = createSerialQueue();
  let handle: unknown;
  let lastNotifiedFetch = Number.NEGATIVE_INFINITY;
  let notifiedFetch: Promise<void> | undefined;

  async function refreshOnce(): Promise<FollowingRecord | undefined> {
    const source = await settings.get(which.setting);
    if (source === '') return undefined;
    const record = readFollowing(config.dataDir, which);
    const fetched = await fetchFollowing(source, listFor(record, source), config.hostLookup);
    const next = afterFetch(record, source, fetched, config.now());
    await writeFileAtomically(
      dataPath(config.dataDir, which.file),
      `${JSON.stringify(next, null, 2)}\n`,
    );
    if (next.failure !== undefined) {
      logger.warn(`The subscription list at ${source} was not fetched: ${next.failure.reason}`);
    }
    return registrationDue(next, config.now()) ? await register(next) : next;
  }

  async function register(record: FollowingRecord): Promise<FollowingRecord> {
    const { list } = record;
    if (list?.cloud === undefined) return record;
    const site = await settings.get(SITE.base_url);
    const baseUrl = config.baseUrlSource !== 'default' || site === '' ? config.baseUrl : site;
    const callback = cloudCallback(baseUrl);
    if (callback === undefined) return record;
    const effect = {
      kind: 'rsscloud' as const,
      what: `Ask ${list.cloud} to notify ${baseUrl} when ${list.opmlUrl} changes`,
      to: [list.cloud],
    };
    if (await holdOutbound(settings, config, effect)) return record;
    const answer = await registerWithCloud({
      pleaseNotify: list.cloud,
      resource: list.opmlUrl,
      callback,
      lookup: config.hostLookup,
    });
    const registered: FollowingRecord = {
      ...record,
      cloud: {
        server: list.cloud,
        resource: list.opmlUrl,
        at: config.now().toISOString(),
        ok: answer.ok,
        ...(answer.ok ? {} : { reason: answer.reason }),
      },
    };
    await writeFileAtomically(
      dataPath(config.dataDir, which.file),
      `${JSON.stringify(registered, null, 2)}\n`,
    );
    if (!answer.ok) {
      logger.warn(`${list.cloud} would not notify the site of ${list.opmlUrl}: ${answer.reason}`);
    }
    return registered;
  }

  async function due(): Promise<boolean> {
    const source = await settings.get(which.setting);
    if (source === '') return false;
    const list = servedFollowing(config.dataDir, which, source);
    return (
      list === undefined ||
      config.now().getTime() - new Date(list.fetchedAt).getTime() >= FOLLOWING_REFRESH_MS
    );
  }

  const service: FollowingService = {
    async follows(url) {
      const source = await settings.get(which.setting);
      return url !== '' && servedFollowing(config.dataDir, which, source)?.opmlUrl === url;
    },

    async notified(url) {
      if (!(await service.follows(url))) return false;
      if (notifiedFetch !== undefined) return true;
      const wait = Math.max(
        0,
        lastNotifiedFetch + NOTIFIED_REFRESH_GAP_MS - config.now().getTime(),
      );
      notifiedFetch = new Promise<void>((resolve) => {
        setTimeout(resolve, wait).unref();
      }).then(async () => {
        notifiedFetch = undefined;
        lastNotifiedFetch = config.now().getTime();
        await service.refresh();
      });
      return true;
    },

    refresh() {
      return fetches.run(refreshOnce).catch((thrown: unknown) => {
        logger.warn(`The subscription list could not be refreshed: ${messageOf(thrown)}`);
        return undefined;
      });
    },

    start() {
      if (handle !== undefined) return;
      handle = timers.set(() => void service.refresh(), FOLLOWING_REFRESH_MS);
      void fetches
        .run(async () => ((await due()) ? await refreshOnce() : undefined))
        .catch((thrown: unknown) => {
          logger.warn(`The subscription list could not be refreshed: ${messageOf(thrown)}`);
        });
    },

    settingChanged() {
      if (handle !== undefined) void service.refresh();
    },

    stop() {
      if (handle !== undefined) timers.clear(handle);
      handle = undefined;
    },

    async settled() {
      await notifiedFetch;
      await fetches.settled();
    },
  };
  return service;
}

function recordOf(raw: unknown): FollowingRecord | undefined {
  if (!isRecord(raw) || typeof raw['source'] !== 'string') return undefined;
  const list = listOf(raw['list']);
  const failure = raw['failure'];
  const cloud = registrationOf(raw['cloud']);
  return {
    source: raw['source'],
    ...(list === undefined ? {} : { list }),
    ...(isRecord(failure) &&
    typeof failure['at'] === 'string' &&
    typeof failure['reason'] === 'string'
      ? { failure: { at: failure['at'], reason: failure['reason'] } }
      : {}),
    ...(cloud === undefined ? {} : { cloud }),
  };
}

function registrationOf(raw: unknown): CloudRegistration | undefined {
  if (!isRecord(raw)) return undefined;
  const { server, resource, at, ok, reason } = raw;
  if (
    typeof server !== 'string' ||
    typeof resource !== 'string' ||
    typeof at !== 'string' ||
    typeof ok !== 'boolean'
  ) {
    return undefined;
  }
  return { server, resource, at, ok, ...(typeof reason === 'string' ? { reason } : {}) };
}

function listOf(raw: unknown): FetchedList | undefined {
  if (!isRecord(raw) || !Array.isArray(raw['feeds'])) return undefined;
  const { fetchedAt, changedAt, opmlUrl, etag, lastModified, cloud } = raw;
  if (
    typeof fetchedAt !== 'string' ||
    typeof changedAt !== 'string' ||
    typeof opmlUrl !== 'string'
  ) {
    return undefined;
  }
  return {
    feeds: raw['feeds'].filter(isFeed),
    fetchedAt,
    changedAt,
    opmlUrl,
    ...(typeof etag === 'string' ? { etag } : {}),
    ...(typeof lastModified === 'string' ? { lastModified } : {}),
    ...(typeof cloud === 'string' ? { cloud } : {}),
  };
}

function isFeed(raw: unknown): raw is FollowedFeed {
  return (
    isRecord(raw) &&
    typeof raw['text'] === 'string' &&
    typeof raw['xmlUrl'] === 'string' &&
    ['htmlUrl', 'description', 'category'].every(
      (key) => raw[key] === undefined || typeof raw[key] === 'string',
    )
  );
}
