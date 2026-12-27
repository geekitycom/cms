import path from 'node:path';

import type { KvStore, MessageQueue } from '@fedify/fedify';

import type { CommentChecker } from './forms/checker.ts';
import type { FormChallenge } from './forms/challenge.ts';
import { KNOWN_UPLOAD_TYPES, normalizeUploadType } from './files/upload-types.ts';
import { systemClock } from './util/clock.ts';
import type { Clock } from './util/clock.ts';
import type { DocumentChange } from './content/sync.ts';
import { defaultWatchDebounce } from './content/watch-debounce.ts';
import type { WatchDebounce } from './content/watch-debounce.ts';
import type { MailProvider, MailLogger } from './mail/provider.ts';
import type { JobDefinition, JobRecords, MessageTransport } from './jobs/types.ts';
import type { Plugin } from './plugin.ts';
import { withoutTrailingSlash } from './util/url.ts';
import { isAddressOrRange, systemHostLookup, withDeniedAddresses } from './util/public-address.ts';
import type { HostLookup } from './util/public-address.ts';

/**
 * Something a site wants to happen when the index changes.
 *
 * Whatever a hook returns is ignored, which is what the `unknown` return says:
 * `void` would have a linter reject an `async` hook, and `void | Promise<void>`
 * would have the compiler reject a one-expression hook like
 * `(change) => queue.push(change)`. A hook may therefore be `async`, and a
 * promise that rejects is caught and reported rather than left unhandled. The
 * CMS never waits for a hook, so a slow or broken subscriber can neither delay
 * nor wedge the watcher.
 */
export type DocumentChangeHook = (change: DocumentChange) => unknown;

/**
 * Where one access-log line goes.
 *
 * The line arrives without a trailing newline; the sink decides the framing.
 * The default sink is stdout — what a container collects, what dockge shows
 * and what journald keeps — and a test hands in one that keeps the lines.
 */
export type AccessLogWriter = (line: string) => void;

/**
 * The federation stores and guards a site may swap, as configuration rather
 * than a redesign.
 *
 * Everything here has a default that is right for a single-process personal
 * blog; a site only names one when it has outgrown that, and a test names one
 * when it needs the federation to behave predictably.
 */
export interface FederationOverrides {
  /**
   * Fedify's cache and idempotence store. Defaults to an in-memory one, per
   * Nothing that has to survive a restart lives in it.
   */
  kv?: KvStore | undefined;
  /**
   * The delivery and inbox queue. Defaults to a `SqliteMessageQueue` in
   * `data/queue.sqlite`, which keeps what waits across a restart.
   *
   * `null` means no queue at all: an inbound activity is handled, and an
   * outbound one delivered, before the request that carried it is answered.
   * That is slower under load and has no retry, which is why it is not the
   * default, but it is the only way to know from outside when the work is
   * done — so it is what a test asks for.
   */
  queue?: MessageQueue | null | undefined;
  /**
   * Whether Fedify's document loader may fetch private and loopback
   * addresses. Off, as it must be in production: turning it on removes the
   * guard that stops a hostile actor id from making the server fetch its own
   * network. Tests that federate two make-believe hosts turn it on.
   */
  allowPrivateAddress?: boolean | undefined;
  /**
   * How long one delivery POST is waited for before it is recorded as failed,
   * in milliseconds. Defaults to {@link DEFAULT_DELIVERY_TIMEOUT_MS}. Fedify
   * has no way to cancel the request, so this bounds the wait, not the socket.
   */
  deliveryTimeoutMs?: number | undefined;
  /**
   * How long a new post's `Create` waits for a page it cites that is still
   * being read, in milliseconds, so the post goes out with the page's name.
   * Defaults to {@link DEFAULT_CITED_READ_WAIT_MS}.
   */
  citedReadWaitMs?: number | undefined;
  /**
   * How many activities one host may deliver in ten minutes before it is
   * answered 429. Defaults to {@link DEFAULT_INBOX_ACTIVITIES_PER_HOST}.
   */
  inboxActivitiesPerHost?: number | undefined;
}

/** How long a delivery POST is waited for when the config names no limit. */
export const DEFAULT_DELIVERY_TIMEOUT_MS = 30_000;

/**
 * Long enough for a cited page, its picture and its author's photo to be read
 * at their own limits, and short enough that a hung peer holds the delivery
 * queue for no longer than one slow inbox would.
 */
export const DEFAULT_CITED_READ_WAIT_MS = 30_000;

/**
 * The admin job queue's two swap points, and the jobs a site
 * adds to the CMS's own.
 */
export interface JobOverrides {
  /**
   * What carries a job's id to the worker. Defaults to an in-process one. Any
   * Fedify `MessageQueue`, such as `SqliteMessageQueue`, is one as it ships;
   * give it a queue of its own, not the federation's.
   */
  transport?: MessageTransport | undefined;
  /** Where job status lives. Defaults to `data/jobs.json`. */
  records?: JobRecords | undefined;
  /** Jobs to register beside the CMS's own. */
  definitions?: readonly JobDefinition[] | undefined;
}

/**
 * The mail pieces a site may swap.
 *
 * Everything here has a default that is right for a personal blog: the
 * provider comes from the settings screen and `data/mail.json`, a refused
 * message is tried three times with a growing wait, and attempts go to the
 * console. A site names one of these when it has outgrown that, and a test
 * names them to read back the mail and to not wait for the backoff.
 */
export interface MailOverrides {
  /**
   * What carries the site's email.
   *
   * Naming one wins outright over the provider the settings screen chose and
   * the credential in `data/mail.json`, exactly as
   * {@link GeekityConfig.commentChecker} wins over the Akismet key: a site
   * that wrote a provider meant it. `createMemoryMailProvider()` is what a
   * test names here to read back the mail a feature would have sent.
   */
  provider?: MailProvider | undefined;
  /** How many times one message is tried. Defaults to three. */
  attempts?: number | undefined;
  /**
   * How long to wait before attempt `n + 1`, in milliseconds. Defaults to two
   * seconds, then eight, then eighteen. A test hands in `() => 0`.
   */
  backoffMs?: ((attempt: number) => number) | undefined;
  /** Where attempts are logged. Defaults to `console`. */
  logger?: MailLogger | undefined;
}

/**
 * The IndexNow pieces a site may swap.
 *
 * Whether IndexNow is on is a setting; these are how it sends. A test names
 * `fetch` so that nothing it publishes reaches a search engine, and `batchMs`
 * and `backoffMs` so that it waits for neither.
 */
export interface IndexNowOverrides {
  /** What submits the URLs. Defaults to the global `fetch`. */
  fetch?: typeof fetch | undefined;
  /** Where they go. Defaults to `https://api.indexnow.org/indexnow`, which shares with every engine. */
  endpoint?: string | undefined;
  /** How long changes are gathered before one request carries them. Defaults to ten seconds. */
  batchMs?: number | undefined;
  /** How many times one batch is tried. Defaults to three. */
  attempts?: number | undefined;
  /** How long to wait before attempt `n + 1`, in milliseconds. Defaults to ten seconds, then forty. */
  backoffMs?: ((attempt: number) => number) | undefined;
  /** Where a batch that could not be sent is reported. Defaults to `console`. */
  logger?: { warn(message: string): void } | undefined;
}

/**
 * How the CMS treats webmentions: how many one address may send, how one
 * whose source could not be read is tried again, how many may wait, and how
 * long a pingback waits for its answer. A test names short delays so that it
 * waits for none of the defaults.
 */
export interface WebmentionOverrides {
  /**
   * How long to wait before each further check, in milliseconds. Defaults to
   * one minute, then ten, then an hour, then six hours; after the last, the
   * webmention is given up.
   */
  retryDelaysMs?: readonly number[] | undefined;
  /**
   * How many accepted webmentions and pingbacks may wait for their check at
   * once. A new one past this is refused with a 503. Defaults to 1,000.
   */
  maxWaiting?: number | undefined;
  /**
   * How long a pingback waits for its check before it is answered that the
   * check is still running, in milliseconds. Defaults to twenty seconds.
   */
  pingbackAnswerMs?: number | undefined;
  /**
   * How many webmentions and pingbacks one client address may send in a
   * window of seconds. One past this is answered 429, or a pingback fault.
   * Defaults to 60 in 600 seconds.
   */
  rateLimit?: { readonly requests: number; readonly windowSeconds: number } | undefined;
}

/**
 * What a site writes in `geekity.config.ts`. Every field is optional; see
 * {@link DEFAULT_PORT} and friends for what each one falls back to.
 */
export interface GeekityConfig {
  /** Port the HTTP server listens on. Default 3000. Overridden by `GEEKITY_PORT`, then `PORT`. */
  port?: number;
  /** Markdown content directory. Default `<cwd>/content`. Overridden by `GEEKITY_CONTENT_DIR`. */
  contentDir?: string;
  /** Directory for derived state such as the SQLite index. Default `<cwd>/data`. Overridden by `GEEKITY_DATA_DIR`. */
  dataDir?: string;
  /**
   * Where this site's themes are, one directory per theme, each with a
   * `theme.json`. Default `<cwd>/themes`. Overridden by
   * `GEEKITY_THEMES_DIR`. It need not exist: a site using the packaged theme
   * has no themes of its own.
   *
   * Which one is in use is a setting rather than a deployment fact — `theme`
   * in `content/_data/site.json`, chosen on the Appearance screen — because it
   * is a look a site changes, not a path a host decides.
   */
  themesDir?: string;
  /** Public origin, used for canonical URLs, feeds and ActivityPub ids. Default `http://localhost:<port>`. Overridden by `GEEKITY_BASE_URL`. */
  baseUrl?: string;
  /**
   * Watch the content directory and keep the index in step with it while the
   * server runs. Default `true`. Turn it off for a one-shot sync or a host
   * whose content cannot change under the process. Overridden by `GEEKITY_WATCH`.
   */
  watch?: boolean;
  /**
   * How long an admin login lasts, in seconds. Default 14 days, at most ten
   * years. Overridden by `GEEKITY_SESSION_LIFETIME`. The clock starts when the session is created,
   * and an expired session is deleted rather than merely ignored.
   */
  sessionLifetime?: number;
  /**
   * Largest file the editor's upload endpoint accepts, in bytes. Default 10
   * MiB. Overridden by `GEEKITY_UPLOAD_MAX_BYTES`.
   */
  uploadMaxBytes?: number;
  /**
   * Largest audio or video file the upload endpoint accepts, in bytes. Default
   * 200 MiB. Overridden by `GEEKITY_UPLOAD_MEDIA_MAX_BYTES`.
   *
   * It is a limit of its own because an episode is a hundred times the size
   * of a photo: raising {@link GeekityConfig.uploadMaxBytes} far enough for
   * one would let every other upload be that big too.
   */
  uploadMediaMaxBytes?: number;
  /**
   * File extensions the upload endpoint accepts, with or without the leading
   * dot and in any case. Default: PNG, JPEG, GIF, WebP, AVIF, PDF, plain text,
   * Markdown, WebVTT and SubRip captions, and MP3, M4A, AAC, Ogg, Opus, MP4,
   * M4V and WebM audio and video. Overridden by `GEEKITY_UPLOAD_TYPES`, a comma-separated
   * list. Every entry has to be one the CMS knows a media type for; see
   * `KNOWN_UPLOAD_TYPES`.
   */
  uploadTypes?: string[];
  /**
   * Derive smaller and more modern copies of an uploaded raster image, and
   * serve the site's pages a `<picture>` that offers them. Default `true`.
   * Overridden by `GEEKITY_IMAGE_OPTIMIZATION`.
   *
   * Turning it off changes nothing on disk under `content/uploads/` — the
   * original was always the only source of truth — and nothing
   * about the feeds. The pages go back to the plain `<img>` the Markdown
   * asked for, and no encoding happens on upload.
   */
  imageOptimization?: boolean;
  /**
   * The widths variants are made at, in pixels. Default 320, 640, 960, 1280
   * and 1920, which is 11ty/image's own set. Overridden by
   * `GEEKITY_IMAGE_WIDTHS`, a comma-separated list.
   *
   * Nothing is ever upscaled: a width wider than the original is skipped, and
   * the original's own width is always added, so the `srcset` has a full-size
   * entry whatever the list says.
   */
  imageWidths?: number[];
  /**
   * The formats variants are made in, besides the original's own. Default
   * `['webp']`. Overridden by `GEEKITY_IMAGE_FORMATS`, a comma-separated list.
   *
   * The original's format is always generated too, because it is what the
   * `<img>` inside the `<picture>` falls back to; these are the `<source>`
   * elements in front of it, in the order they are given. AVIF is opt-in —
   * `['avif', 'webp']` — because its encoder is an order of magnitude slower
   * than WebP's and the encoding happens in the request that uploads the file.
   */
  imageFormats?: string[];
  /**
   * Refuse to publish a post or page that shows an image with no alt text.
   * Default `false`, which publishes it and warns, naming the image.
   * Overridden by `GEEKITY_REQUIRE_ALT_TEXT`.
   *
   * An image is described when its own `![…](…)` says something, or when it
   * is an upload the media library marks decorative. A draft is never checked.
   */
  requireAltText?: boolean;
  /**
   * How many failed sign-ins a client address may make, at one username or in
   * all, before the admin locks it out. A username alone, counted over every
   * address, locks at ten times this. Default 5. Overridden by
   * `GEEKITY_LOGIN_ATTEMPTS`.
   */
  loginAttempts?: number;
  /**
   * How long the first lockout lasts, in seconds. Default 15 minutes. Each
   * further failure doubles the wait, up to sixteen times the first one.
   * Overridden by `GEEKITY_LOGIN_LOCKOUT`.
   */
  loginLockout?: number;
  /**
   * Whether an `X-Forwarded-For` header may be believed when the admin decides
   * which client address a failed login belongs to. Default `false`.
   * Overridden by `GEEKITY_TRUST_PROXY`.
   *
   * Off by default because anyone may send that header: believing it on a site
   * reached directly would let an attacker put every guess on a different
   * make-believe address and never be locked out at all. Turn it on only when
   * a reverse proxy in front of the site sets it.
   */
  trustProxy?: boolean;
  /**
   * Write one line per request — method, path, status, duration — to stdout.
   * Overridden by `GEEKITY_ACCESS_LOG`.
   *
   * Default `false`, which is what `createCms` gets: a CMS embedded in
   * somebody else's server has no business writing to their stdout uninvited.
   * `geekity serve` turns it on, because a server that answers the internet
   * should be able to say what it answered; a config that names this either
   * way is obeyed, and the environment variable wins over both.
   */
  accessLog?: boolean;
  /**
   * Put the client address on each access-log line. Default `false`.
   * Overridden by `GEEKITY_ACCESS_LOG_ADDRESS`.
   *
   * Off unless the site asks, because an address is personal data and a
   * self-hosted blog has no retention policy for it. Which address is right is
   * {@link GeekityConfig.trustProxy}'s answer, the same one a failed sign-in
   * is counted against.
   */
  accessLogAddress?: boolean;
  /**
   * Where the access log's lines go. Defaults to stdout, written one line at a
   * time exactly as the CLI writes.
   *
   * Config only, with no environment override: a sink is a function, and the
   * only callers with one are a test reading the lines back and a site that
   * has somewhere of its own to put them.
   */
  accessLogWriter?: AccessLogWriter;
  /**
   * Fill a missing or empty content directory with the starter site
   * `geekity init` writes, when `geekity serve` starts. Default `false`.
   * Overridden by `GEEKITY_SEED_CONTENT`.
   *
   * Off by default so a site run from npm never has content written that it
   * did not ask for. The Docker image turns it on, because its content volume
   * is empty on a new box. A directory with anything in it at all, even a lone
   * dotfile, is never touched.
   */
  seedContent?: boolean;
  /**
   * Keep the site in maintenance mode for the life of the process: public
   * pages, feeds and inbox deliveries answer 503. Default `false`.
   * Overridden by `GEEKITY_MAINTENANCE`.
   *
   * The boot-time switch, for a site that must come up already down. The
   * everyday one is `geekity maintenance on` and `off`, which write and remove
   * `data/maintenance.json` and take effect on a running site within a second;
   * with this on, removing that file does not bring the site back until a
   * restart without it.
   */
  maintenance?: boolean;
  /**
   * Start the site in dev mode: nothing it does is sent
   * to followers, relays, linked sites, feed hubs, search engines or inboxes,
   * and each held side effect is recorded in `data/dev-mode.jsonl`. Default
   * `false`. Overridden by `GEEKITY_DEV_MODE`.
   *
   * Boot writes `data/dev-mode.json`, and that file keeps the mode on after
   * this is gone: only `geekity dev-mode off` takes the site live.
   */
  devMode?: boolean;
  /**
   * Compress text responses (HTML, CSS, JavaScript, feeds, JSON, Markdown,
   * SVG, sitemaps) with brotli, or gzip for a client without it. Default
   * `true`. Overridden by `GEEKITY_COMPRESSION`.
   *
   * On because the documented Docker deployment has nothing in front of it
   * that is guaranteed to compress. Turn it off behind a proxy or CDN that
   * compresses already, so the work is done once.
   */
  compression?: boolean;
  /**
   * Security headers every response carries, merged over
   * {@link DEFAULT_SECURITY_HEADERS} by name, case aside. A string replaces a
   * default or adds a header of the site's own; `false` removes a default.
   * Config file only: a table of headers does not fit one environment
   * variable.
   *
   * The admin keeps its own `Content-Security-Policy`, `Referrer-Policy` and
   * `X-Frame-Options` whatever this says, so nothing here can loosen them.
   * The post editor sends this `Permissions-Policy` with `geolocation=()`
   * changed to `geolocation=(self)`, for its Use my location button.
   * The embed view at `/_geekity/embed` keeps its own
   * `Content-Security-Policy`, whose `frame-ancestors *` lets any site frame
   * it, and never carries `X-Frame-Options`, even one configured here, so
   * nothing here can tighten it either.
   */
  securityHeaders?: Record<string, string | false>;
  /**
   * Called for every `created`, `updated` and `deleted` the index records.
   *
   * The boot scan reports a cold index as a directory full of creations, so a
   * hook that must not re-fire on a rebuilt index should check
   * `change.origin !== 'scan'`.
   */
  onDocumentChange?: DocumentChangeHook;
  /**
   * Called when a document becomes visible on the public site: created live, a
   * draft published, or a document restored from the trash. Subject to the
   * same `origin` caveat as {@link GeekityConfig.onDocumentChange}.
   */
  onPublish?: DocumentChangeHook;
  /**
   * A third-party opinion on native comments: Akismet, or anything else that
   * answers the same three questions.
   *
   * The whole of the CMS's knowledge of such a service. It is asked about
   * every comment that gets past the honeypot, the form's age and the rate
   * limit, and its `spam`, `discard` and `ham` are the three things it can
   * say; a checker that throws is treated as having no opinion, so a service
   * that is down never stops a site taking comments. The moderation screen
   * tells it when a human disagrees.
   *
   * Naming one here wins outright over the Akismet checker the package ships:
   * `createCms` builds that only when this is not set, so a site
   * that wrote a checker gets the checker it wrote whether or not there is a
   * key in `data/akismet.json`.
   */
  commentChecker?: CommentChecker;
  /**
   * The challenge a stranger answers before the contact form or the comment
   * form is sent, such as a CAPTCHA.
   *
   * Asked about every stranger's submission that gets past the honeypot, the
   * form's age and the rate limit, before {@link commentChecker}. A `fail` files
   * the submission as spam rather than refusing it, and `unknown` is no
   * opinion. A signed-in commenter, a webmention and a moderator's reply are
   * never asked.
   *
   * Naming one here wins outright over the hCaptcha challenge the package
   * ships, which `createCms` builds only when this is not set, and which does
   * nothing until a site key and a secret are stored on Settings > Discussion.
   */
  formChallenge?: FormChallenge;
  /**
   * How the site sends email. Every field has a default; see
   * {@link MailOverrides}.
   */
  mail?: MailOverrides;
  /**
   * How the site submits URLs to IndexNow. Every field has a
   * default; see {@link IndexNowOverrides}.
   */
  indexNow?: IndexNowOverrides;
  /**
   * What the CMS reads the time from.
   *
   * A post's date decides whether it is public yet, so the index and
   * the scheduler both need a clock, and it is one clock so they cannot
   * disagree. Defaults to {@link systemClock}. A site has no reason to name
   * one; a test that wants to be somewhere else in time does.
   */
  now?: Clock;
  /**
   * How the content watcher waits for a changed file to stand still before
   * it re-reads it. Defaults to 100 ms per path. A site has no reason to name
   * one; a test about the order of watched changes names one it releases by
   * hand.
   */
  watchDebounce?: WatchDebounce;
  /**
   * Federation stores and guards. Every field has a default; see
   * {@link FederationOverrides}.
   */
  federation?: FederationOverrides;
  /**
   * The admin job queue's transport, record store and extra jobs. Every
   * field has a default; see {@link JobOverrides}.
   */
  jobs?: JobOverrides;
  /** How accepted webmentions are checked, held and tried again. See {@link WebmentionOverrides}. */
  webmentions?: WebmentionOverrides;
  /**
   * How a host name is resolved before the CMS fetches a page a reply answers,
   * so a name that resolves to this network is refused. Defaults
   * to the system resolver. A test names one so that nothing it does reaches
   * a real DNS server.
   */
  hostLookup?: HostLookup;
  /**
   * Addresses the CMS refuses to fetch from besides the private and reserved
   * ranges, each an IP address or a CIDR range: the server's own public
   * addresses, which a request from inside reaches without passing the
   * firewall in front of them. Default none. Overridden by
   * `GEEKITY_DENIED_ADDRESSES`, a comma-separated list.
   */
  deniedAddresses?: string[];
  /**
   * The plugins installed on this site. Each is registered at
   * boot and runs only while the `plugins` key of `content/_data/site.json`
   * enables it, so installing one here changes nothing until it is enabled.
   */
  plugins?: readonly Plugin[];
  /**
   * A folder of plugins, one folder each with a bundled `index.js` whose
   * default export is the plugin: `<name>/` or
   * `@scope/<name>/`. `geekity serve` loads them at boot beside
   * {@link GeekityConfig.plugins}, and Reload on the Plugins screen loads a
   * changed folder without a restart. Overridden by `GEEKITY_PLUGINS_DIR`.
   * No default: a site loads code from a folder only when it names one.
   */
  pluginsDir?: string;
  /**
   * Whether Admin > Plugins may add, update and remove plugins in
   * {@link GeekityConfig.pluginsDir}. On by default. Overridden by
   * `GEEKITY_PLUGIN_INSTALL`.
   */
  pluginInstall?: boolean;
  /**
   * Whether `geekity serve` reloads by itself once
   * {@link GeekityConfig.pluginsDir} has changed and then stood still for
   * {@link GeekityConfig.pluginSettle} seconds. On by default. Off leaves
   * Reload on the Plugins screen and the reload `geekity plugin` and the admin
   * ask for. Overridden by `GEEKITY_PLUGIN_WATCH`.
   */
  pluginWatch?: boolean;
  /**
   * How many seconds {@link GeekityConfig.pluginsDir} must stand still after
   * a change before `geekity serve` reloads it, so that a plugin copied in by
   * hand loads once the copy has finished. Five by default. Overridden by
   * `GEEKITY_PLUGIN_SETTLE`.
   */
  pluginSettle?: number;
  /**
   * The operator's own certificate for the Gemini listener, a PEM file,
   * instead of the self-signed one the site generates under
   * `data/gemini/`. Needs {@link GeekityConfig.geminiKey} too. Overridden by
   * `GEEKITY_GEMINI_CERT`.
   */
  geminiCert?: string;
  /** The private key for {@link GeekityConfig.geminiCert}, a PEM file. Overridden by `GEEKITY_GEMINI_KEY`. */
  geminiKey?: string;
  /**
   * Port the Gemini listener uses while `site.gemini` is on. Default 1965,
   * Gemini's own. Overridden by `GEEKITY_GEMINI_PORT`.
   */
  geminiPort?: number;
}

/**
 * A {@link GeekityConfig} with every field filled in and every path absolute,
 * frozen.
 *
 * The two hooks are the exception to "filled in": they have no default, so
 * they are present and `undefined` when the site named neither.
 */
export interface ResolvedConfig {
  /** Set by {@link resolveConfig} alone; see {@link isResolvedConfig}. */
  readonly [RESOLVED]: true;
  readonly port: number;
  readonly contentDir: string;
  readonly dataDir: string;
  readonly themesDir: string;
  readonly baseUrl: string;
  /**
   * Where {@link ResolvedConfig.baseUrl} came from.
   *
   * `default` means nobody named one and it is the `http://localhost:<port>`
   * fallback, which is what lets the admin's settings screen offer a base URL
   * of its own: an `environment` or `config` value is a deployment fact and
   * wins over the `url` in `content/_data/site.json`.
   */
  readonly baseUrlSource: 'environment' | 'config' | 'default';
  readonly watch: boolean;
  readonly sessionLifetime: number;
  readonly uploadMaxBytes: number;
  readonly uploadMediaMaxBytes: number;
  /** Normalised: lower case, each with its leading dot. */
  readonly uploadTypes: readonly string[];
  readonly imageOptimization: boolean;
  /** Ascending and without repeats. */
  readonly imageWidths: readonly number[];
  /** Normalised: lower case, in the order the `<source>` elements go. */
  readonly imageFormats: readonly string[];
  readonly requireAltText: boolean;
  readonly loginAttempts: number;
  readonly loginLockout: number;
  readonly trustProxy: boolean;
  /** Trimmed, each an IP address or a CIDR range. */
  readonly deniedAddresses: readonly string[];
  readonly accessLog: boolean;
  readonly accessLogAddress: boolean;
  /** The sink, when the site named one; otherwise the log writes to stdout. */
  readonly accessLogWriter: AccessLogWriter | undefined;
  readonly seedContent: boolean;
  readonly maintenance: boolean;
  readonly devMode: boolean;
  readonly compression: boolean;
  /** Header name, lower case, to value: the defaults with the site's changes applied. */
  readonly securityHeaders: Readonly<Record<string, string>>;
  readonly onDocumentChange: DocumentChangeHook | undefined;
  readonly onPublish: DocumentChangeHook | undefined;
  /**
   * The comment checker, when the site named one.
   *
   * `undefined` as this leaves {@link resolveConfig}. The boot's config, a new
   * one, has the Akismet checker here when the site named none, so
   * by the time a request reads it off the context there is one — and with no key in
   * `data/akismet.json` that one sends nothing anywhere.
   */
  readonly commentChecker: CommentChecker | undefined;
  /**
   * The form challenge, when the site named one.
   */
  readonly formChallenge: FormChallenge | undefined;
  /** Mail overrides, empty when the site named none. */
  readonly mail: MailOverrides;
  /** IndexNow overrides, empty when the site named none. */
  readonly indexNow: IndexNowOverrides;
  /** The clock the index and the scheduler read. */
  readonly now: Clock;
  /** How the content watcher waits for a changed file to stand still. */
  readonly watchDebounce: WatchDebounce;
  /** Federation stores and guards, empty when the site named none. */
  readonly federation: FederationOverrides;
  /** Job queue overrides, empty when the site named none. */
  readonly jobs: JobOverrides;
  /** Webmention overrides, empty when the site named none. */
  readonly webmentions: WebmentionOverrides;
  /** How host names are resolved before a stranger's page is fetched. */
  readonly hostLookup: HostLookup;
  /** The installed plugins, empty when the site named none. */
  readonly plugins: readonly Plugin[];
  /** The folder of plugins `geekity serve` loads, or `undefined` when the site names none. */
  readonly pluginsDir: string | undefined;
  /** Whether Admin > Plugins may change the plugins folder. */
  readonly pluginInstall: boolean;
  /** Whether `geekity serve` reloads by itself when the plugins folder changes. */
  readonly pluginWatch: boolean;
  /** How many seconds the plugins folder stands still before it reloads by itself. */
  readonly pluginSettle: number;
  /** The operator's Gemini certificate file, or `undefined` for the generated one. */
  readonly geminiCert: string | undefined;
  /** The operator's Gemini key file, or `undefined` for the generated one. */
  readonly geminiKey: string | undefined;
  readonly geminiPort: number;
}

/** Ambient inputs {@link resolveConfig} reads, injectable so the resolution is testable. */
export interface ResolveConfigContext {
  /** Directory relative paths resolve against. Defaults to `process.cwd()`. */
  cwd?: string;
  /** Environment to read overrides from. Defaults to `process.env`. */
  env?: Record<string, string | undefined>;
}

export const DEFAULT_PORT = 3000;
export const DEFAULT_GEMINI_PORT = 1965;
export const DEFAULT_CONTENT_DIR = 'content';
export const DEFAULT_DATA_DIR = 'data';
export const DEFAULT_THEMES_DIR = 'themes';
/** How long an admin login lasts by default: fourteen days, in seconds. */
export const DEFAULT_SESSION_LIFETIME = 14 * 24 * 60 * 60;
/** The longest admin login a site may set: ten years, in seconds. */
export const MAX_SESSION_LIFETIME = 10 * 365 * 24 * 60 * 60;
/** Largest upload a site accepts by default: ten mebibytes. */
export const DEFAULT_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
/** Largest audio or video upload a site accepts by default: two hundred mebibytes. */
export const DEFAULT_UPLOAD_MEDIA_MAX_BYTES = 200 * 1024 * 1024;
/**
 * What the editor may upload by default: the raster image formats a browser
 * displays, PDFs, the text formats, captions, and the audio and video formats
 * a browser plays. Everything the CMS knows about
 * except SVG, which is script-bearing markup served from the site's own origin
 * and so is opt-in.
 */
export const DEFAULT_UPLOAD_TYPES: readonly string[] = KNOWN_UPLOAD_TYPES;
/**
 * The widths an image is offered at by default.
 *
 * These are 11ty/image's own defaults, and deliberately so: that plugin is the
 * reference for the markup and the width set, so a site that
 * builds the same `content/` with Eleventy and runs the plugin over the same
 * originals gets an equivalent `srcset` rather than a different one.
 */
export const DEFAULT_IMAGE_WIDTHS: readonly number[] = [320, 640, 960, 1280, 1920];
/** The derived formats a site gets without asking. AVIF is not one; see {@link GeekityConfig.imageFormats}. */
export const DEFAULT_IMAGE_FORMATS: readonly string[] = ['webp'];
/**
 * The formats a site may ask for.
 *
 * Every one of them is something sharp can write and every browser that
 * matters can read. There is no `gif` and no `svg`: an animated GIF cannot
 * survive being resized frame by frame into a still, and an SVG has no
 * intrinsic pixels to resize at all, so neither is ever varianted.
 */
export const KNOWN_IMAGE_FORMATS: readonly string[] = ['avif', 'jpeg', 'png', 'webp'];
/** Failed sign-ins allowed before the admin locks a username or an address out. */
export const DEFAULT_LOGIN_ATTEMPTS = 5;
/** How long the first lockout lasts by default: a quarter of an hour, in seconds. */
export const DEFAULT_LOGIN_LOCKOUT = 15 * 60;

/**
 * The security headers a site gets without asking.
 *
 * Each one restricts nothing a theme loads. `frame-ancestors` is the only
 * directive in the policy, so it says who may frame a page and nothing about
 * what a page may reference. The Permissions-Policy turns off the features a
 * blog has no use for and a hostile script would, and leaves alone the ones an
 * embedded video player asks for: autoplay, fullscreen, encrypted-media,
 * picture-in-picture and the motion sensors behind a 360-degree video.
 */
export const DEFAULT_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'referrer-policy': 'strict-origin-when-cross-origin',
  'content-security-policy': "frame-ancestors 'self'",
  'x-frame-options': 'SAMEORIGIN',
  'permissions-policy': [
    'browsing-topics=()',
    'camera=()',
    'display-capture=()',
    'geolocation=()',
    'hid=()',
    'microphone=()',
    'midi=()',
    'payment=()',
    'serial=()',
    'usb=()',
    'xr-spatial-tracking=()',
  ].join(', '),
  'cross-origin-opener-policy': 'same-origin',
};

/**
 * Identity helper that gives a `geekity.config.ts` file type checking and
 * completion without the site importing the type by hand.
 */
export function defineConfig(config: GeekityConfig): GeekityConfig {
  return config;
}

export const RESOLVED: unique symbol = Symbol('geekity.resolvedConfig');

export function isResolvedConfig(config: GeekityConfig | ResolvedConfig): config is ResolvedConfig {
  return RESOLVED in config;
}

/**
 * Merge a site's config with environment overrides and defaults.
 *
 * Precedence is environment variable, then config file, then default. Relative
 * directories resolve against `cwd`; absolute ones are left alone. The result
 * is frozen: a value the boot settles later goes into a new config.
 */
export function resolveConfig(
  config: GeekityConfig = {},
  context: ResolveConfigContext = {},
): ResolvedConfig {
  const cwd = context.cwd ?? process.cwd();
  const env = context.env ?? process.env;

  const settings = resolveEnvSettings(config, env, cwd);
  const baseUrlFromEnv = env[ENV_SETTINGS.baseUrl.env[0]];

  return Object.freeze({
    [RESOLVED]: true as const,
    ...settings,
    baseUrl: settings.baseUrl ?? `http://localhost:${String(settings.port)}`,
    baseUrlSource: baseUrlSource(baseUrlFromEnv, config.baseUrl),
    accessLogWriter: config.accessLogWriter,
    securityHeaders: Object.freeze(resolveSecurityHeaders(config.securityHeaders)),
    onDocumentChange: config.onDocumentChange,
    onPublish: config.onPublish,
    commentChecker: config.commentChecker,
    formChallenge: config.formChallenge,
    mail: config.mail ?? {},
    indexNow: config.indexNow ?? {},
    now: config.now ?? systemClock,
    watchDebounce: config.watchDebounce ?? defaultWatchDebounce,
    federation: config.federation ?? {},
    jobs: config.jobs ?? {},
    webmentions: config.webmentions ?? {},
    hostLookup: deniedOn(config.hostLookup ?? systemHostLookup, settings.deniedAddresses),
    plugins: config.plugins ?? [],
  });
}

interface Source {
  readonly variable: string;
  readonly field: string;
  readonly cwd: string;
}

interface SettingKind<In, Out> {
  fromEnv(text: string, source: Source): Out;
  fromConfig(value: In | undefined, fallback: Out, source: Source): Out;
}

function numberKind(
  valid: (value: number) => boolean,
  mustBe: string,
): SettingKind<number, number> {
  return {
    fromEnv(text, { variable }) {
      const parsed = Number(text);
      if (!valid(parsed)) {
        throw new TypeError(`${variable} must be ${mustBe}, received ${JSON.stringify(text)}`);
      }
      return parsed;
    },
    fromConfig(value, fallback, { field }) {
      if (value === undefined) return fallback;
      if (!valid(value)) {
        throw new TypeError(`${field} must be ${mustBe}, received ${JSON.stringify(value)}`);
      }
      return value;
    },
  };
}

function listKind<In, Out>(
  split: (text: string) => In[],
  check: (values: In[], source: string) => Out[],
): SettingKind<In[], readonly Out[]> {
  return {
    fromEnv: (text, { variable }) => Object.freeze(check(split(text), variable)),
    fromConfig: (value, fallback, { field }) =>
      Object.freeze(value === undefined ? [...fallback] : check(value, field)),
  };
}

function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

const BOOLEAN: SettingKind<boolean, boolean> = {
  fromEnv(text, { variable }) {
    const normalized = text.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
    if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
    throw new TypeError(
      `${variable} must be a boolean such as true or false, received ${JSON.stringify(text)}`,
    );
  },
  fromConfig: (value, fallback) => value ?? fallback,
};

const PORT = numberKind(
  (value) => Number.isInteger(value) && value >= 0 && value <= 65535,
  'an integer between 0 and 65535',
);
const COUNT = numberKind(isPositiveInteger, 'a positive whole number');
const BYTES = numberKind(isPositiveInteger, 'a positive whole number of bytes');
const SECONDS = numberKind(
  (value) => Number.isFinite(value) && value > 0,
  'a positive number of seconds',
);
const SESSION_SECONDS = numberKind(
  (value) => Number.isFinite(value) && value > 0 && value <= MAX_SESSION_LIFETIME,
  `a positive number of seconds no more than ${MAX_SESSION_LIFETIME} (ten years)`,
);

const DIRECTORY: SettingKind<string, string> = {
  fromEnv: (text, { cwd }) => path.resolve(cwd, text),
  fromConfig: (value, fallback, { cwd }) =>
    path.resolve(cwd, value === undefined || value === '' ? fallback : value),
};

const OPTIONAL_PATH: SettingKind<string, string | undefined> = {
  fromEnv: (text, { cwd }) => path.resolve(cwd, text),
  fromConfig: (value, fallback, { cwd }) =>
    value === undefined || value === '' ? fallback : path.resolve(cwd, value),
};

const URL_KIND: SettingKind<string, string | undefined> = {
  fromEnv: (text, { variable }) => normalizedBaseUrl(text, variable),
  fromConfig: (value, fallback, { field }) =>
    value === undefined || value === '' ? fallback : normalizedBaseUrl(value, field),
};

const UPLOAD_TYPES = listKind((text) => text.split(','), checkedUploadTypes);
const IMAGE_WIDTHS = listKind(
  (text) =>
    text
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value !== '')
      .map(Number),
  checkedImageWidths,
);
const IMAGE_FORMATS = listKind((text) => text.split(','), checkedImageFormats);
const DENIED_ADDRESSES = listKind((text) => text.split(','), checkedDeniedAddresses);

interface EnvSetting<In, Out> {
  readonly env: readonly [string, ...string[]];
  readonly kind: SettingKind<In, Out>;
  readonly fallback: Out;
}

function setting<In, Out>(
  env: string | readonly [string, ...string[]],
  kind: SettingKind<In, Out>,
  fallback: Out,
): EnvSetting<In, Out> {
  return { env: typeof env === 'string' ? [env] : env, kind, fallback };
}

const ENV_SETTINGS = {
  port: setting(['GEEKITY_PORT', 'PORT'], PORT, DEFAULT_PORT),
  contentDir: setting('GEEKITY_CONTENT_DIR', DIRECTORY, DEFAULT_CONTENT_DIR),
  dataDir: setting('GEEKITY_DATA_DIR', DIRECTORY, DEFAULT_DATA_DIR),
  themesDir: setting('GEEKITY_THEMES_DIR', DIRECTORY, DEFAULT_THEMES_DIR),
  baseUrl: setting('GEEKITY_BASE_URL', URL_KIND, undefined),
  watch: setting('GEEKITY_WATCH', BOOLEAN, true),
  sessionLifetime: setting('GEEKITY_SESSION_LIFETIME', SESSION_SECONDS, DEFAULT_SESSION_LIFETIME),
  uploadMaxBytes: setting('GEEKITY_UPLOAD_MAX_BYTES', BYTES, DEFAULT_UPLOAD_MAX_BYTES),
  uploadMediaMaxBytes: setting(
    'GEEKITY_UPLOAD_MEDIA_MAX_BYTES',
    BYTES,
    DEFAULT_UPLOAD_MEDIA_MAX_BYTES,
  ),
  uploadTypes: setting('GEEKITY_UPLOAD_TYPES', UPLOAD_TYPES, DEFAULT_UPLOAD_TYPES),
  imageOptimization: setting('GEEKITY_IMAGE_OPTIMIZATION', BOOLEAN, true),
  imageWidths: setting('GEEKITY_IMAGE_WIDTHS', IMAGE_WIDTHS, DEFAULT_IMAGE_WIDTHS),
  imageFormats: setting('GEEKITY_IMAGE_FORMATS', IMAGE_FORMATS, DEFAULT_IMAGE_FORMATS),
  requireAltText: setting('GEEKITY_REQUIRE_ALT_TEXT', BOOLEAN, false),
  loginAttempts: setting('GEEKITY_LOGIN_ATTEMPTS', COUNT, DEFAULT_LOGIN_ATTEMPTS),
  loginLockout: setting('GEEKITY_LOGIN_LOCKOUT', COUNT, DEFAULT_LOGIN_LOCKOUT),
  trustProxy: setting('GEEKITY_TRUST_PROXY', BOOLEAN, false),
  deniedAddresses: setting('GEEKITY_DENIED_ADDRESSES', DENIED_ADDRESSES, []),
  accessLog: setting('GEEKITY_ACCESS_LOG', BOOLEAN, false),
  accessLogAddress: setting('GEEKITY_ACCESS_LOG_ADDRESS', BOOLEAN, false),
  seedContent: setting('GEEKITY_SEED_CONTENT', BOOLEAN, false),
  maintenance: setting('GEEKITY_MAINTENANCE', BOOLEAN, false),
  devMode: setting('GEEKITY_DEV_MODE', BOOLEAN, false),
  compression: setting('GEEKITY_COMPRESSION', BOOLEAN, true),
  pluginsDir: setting('GEEKITY_PLUGINS_DIR', OPTIONAL_PATH, undefined),
  pluginInstall: setting('GEEKITY_PLUGIN_INSTALL', BOOLEAN, true),
  pluginWatch: setting('GEEKITY_PLUGIN_WATCH', BOOLEAN, true),
  pluginSettle: setting('GEEKITY_PLUGIN_SETTLE', SECONDS, 5),
  geminiCert: setting('GEEKITY_GEMINI_CERT', OPTIONAL_PATH, undefined),
  geminiKey: setting('GEEKITY_GEMINI_KEY', OPTIONAL_PATH, undefined),
  geminiPort: setting('GEEKITY_GEMINI_PORT', PORT, DEFAULT_GEMINI_PORT),
} satisfies {
  [K in keyof GeekityConfig]?: EnvSetting<NonNullable<GeekityConfig[K]>, unknown>;
};

type EnvSettings = typeof ENV_SETTINGS;
type EnvValues = {
  [K in keyof EnvSettings]: EnvSettings[K] extends EnvSetting<never, infer Out> ? Out : never;
};

export const ENV_VARIABLES: readonly string[] = Object.values(ENV_SETTINGS).flatMap(
  (each) => each.env,
);

export function configVariables(field: string): readonly string[] {
  return Object.entries(ENV_SETTINGS).find(([key]) => key === field)?.[1].env ?? [];
}

function resolveEnvSettings(
  config: GeekityConfig,
  env: Record<string, string | undefined>,
  cwd: string,
): EnvValues {
  const values: Record<string, unknown> = {};
  for (const [key, each] of Object.entries(ENV_SETTINGS) as [
    keyof EnvSettings,
    EnvSetting<unknown, unknown>,
  ][]) {
    const source = { variable: each.env.join('/'), field: `config.${key}`, cwd };
    const text = firstSetVariable(env, each.env);
    values[key] =
      text !== undefined && text !== ''
        ? each.kind.fromEnv(text, source)
        : each.kind.fromConfig(config[key], each.fallback, source);
  }
  return values as EnvValues;
}

function firstSetVariable(
  env: Record<string, string | undefined>,
  names: readonly string[],
): string | undefined {
  return names.map((name) => env[name]).find((value) => value !== undefined);
}

/** RFC 9110's `token`: the characters a header name may be made of. */
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/**
 * The defaults with a site's changes applied, keyed by lower-case name.
 *
 * Checked here rather than when a response is sent, where a bad name or a
 * value with a line break in it would throw on every request instead of once
 * at boot.
 */
function resolveSecurityHeaders(
  configured: Record<string, string | false> | undefined,
): Record<string, string> {
  const headers: Record<string, string> = { ...DEFAULT_SECURITY_HEADERS };
  for (const [name, value] of Object.entries(configured ?? {})) {
    if (!HEADER_NAME.test(name)) {
      throw new Error(`securityHeaders: ${JSON.stringify(name)} is not a header name`);
    }
    const key = name.toLowerCase();
    if (value === false) {
      delete headers[key];
      continue;
    }
    if (typeof value !== 'string' || value.trim() === '' || /[\r\n\0]/.test(value)) {
      throw new Error(
        `securityHeaders: ${name} must be a non-empty single-line string, or false to remove it`,
      );
    }
    headers[key] = value;
  }
  return headers;
}

/**
 * A name the CMS has no media type for is refused rather than ignored: a
 * config that says `.svg` and silently gets nothing would be a config that
 * lies, and a typo in an allowlist is worth hearing about at boot.
 */
function checkedUploadTypes(values: string[], source: string): string[] {
  const types: string[] = [];
  for (const value of values) {
    const normalized = normalizeUploadType(value);
    if (normalized === '') continue;
    if (!KNOWN_UPLOAD_TYPES.includes(normalized)) {
      throw new TypeError(
        `${source} names ${JSON.stringify(normalized)}, which the CMS has no media type for. It knows ${KNOWN_UPLOAD_TYPES.join(', ')}.`,
      );
    }
    if (!types.includes(normalized)) types.push(normalized);
  }
  return types;
}

function deniedOn(lookup: HostLookup, entries: readonly string[]): HostLookup {
  return entries.length === 0 ? lookup : withDeniedAddresses(lookup, entries);
}

function checkedDeniedAddresses(values: string[], source: string): string[] {
  const entries = values.map((value) => value.trim()).filter((value) => value !== '');
  const wrong = entries.find((entry) => !isAddressOrRange(entry));
  if (wrong !== undefined) {
    throw new TypeError(
      `${source} must list IP addresses or CIDR ranges, received ${JSON.stringify(wrong)}`,
    );
  }
  return entries;
}

/**
 * Ascending and deduplicated because the `srcset` it becomes is read by a
 * browser picking the first entry wide enough, and because two identical
 * widths would be two encodes of the same picture.
 */
function checkedImageWidths(values: number[], source: string): number[] {
  const widths = new Set<number>();
  for (const value of values) {
    if (!isPositiveInteger(value)) {
      throw new TypeError(
        `${source} must be positive whole numbers of pixels, received ${JSON.stringify(value)}`,
      );
    }
    widths.add(value);
  }
  return [...widths].sort((a, b) => a - b);
}

/**
 * A name sharp cannot write is refused rather than dropped, for the reason an
 * unknown upload type is: a config that silently produced nothing would be a
 * config that lies about what the site is serving.
 */
function checkedImageFormats(values: string[], source: string): string[] {
  const formats: string[] = [];
  for (const value of values) {
    const normalized = value.trim().toLowerCase();
    if (normalized === '') continue;
    if (!KNOWN_IMAGE_FORMATS.includes(normalized)) {
      throw new TypeError(
        `${source} names ${JSON.stringify(normalized)}, which is not a format the CMS writes. It knows ${KNOWN_IMAGE_FORMATS.join(', ')}.`,
      );
    }
    if (!formats.includes(normalized)) formats.push(normalized);
  }
  return formats;
}

/** Which of the two doors named the base URL, if either did. */
function baseUrlSource(
  fromEnv: string | undefined,
  configured: string | undefined,
): 'environment' | 'config' | 'default' {
  if (fromEnv !== undefined && fromEnv !== '') return 'environment';
  if (configured !== undefined && configured !== '') return 'config';
  return 'default';
}

function normalizedBaseUrl(chosen: string, source: string): string {
  let parsed: URL;
  try {
    parsed = new URL(chosen);
  } catch {
    throw new TypeError(`${source} must be an absolute URL, received ${JSON.stringify(chosen)}`);
  }
  return parsed.origin + withoutTrailingSlash(parsed.pathname);
}
