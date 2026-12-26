/**
 * `@geekity/cms/plugin`: the whole of what a plugin may import from core.
 * Types, the host API version, {@link definePlugin}, which is
 * an identity function, the key rule a plugin writing comments names them
 * by, and the helpers core writes content with. A bundled plugin inlines what
 * it uses of these.
 *
 * Removing or reshaping anything here is a breaking change to `@geekity/cms`,
 * and bumps {@link HOST_API_VERSION}.
 */

import type { webcrypto } from 'node:crypto';

import type { KvStore } from '@fedify/fedify';

import type { FromSchema, ObjectSchema } from './util/json-schema.ts';

/**
 * The version of the host API this core provides. A plugin names the version
 * it targets in {@link Plugin.hostApi}, and one that targets a newer version
 * than this is unavailable.
 *
 * A core runs every plugin that targets a version from the oldest it keeps
 * up to this one, so a plugin built against an earlier version still loads.
 * Raise this number in the release that adds to this module, such as a new
 * method on {@link PluginHost}, so a plugin that uses the addition is refused
 * by a core without it. A release that changes this module so a plugin written
 * for an earlier version would fail on the new core (a type, method or field
 * removed or renamed, an argument or return value reshaped, or a behavior a
 * plugin relies on changed) also raises the oldest version the core keeps.
 */
export const HOST_API_VERSION = 5;

/**
 * The site federation's key-value store, as Fedify defines it. A plugin that
 * runs a federation of its own hands it this store, so the two agree about
 * which activities they have already handled.
 */
export type { KvStore };

/**
 * The key rule, so a plugin that writes comments keys each one
 * as the site would key the same comment arriving here: a fediverse reply or
 * reaction by {@link repliesKey} of its note or activity id, a webmention by
 * {@link webmentionKey} of its source and the post's permalink.
 */
export { isKey, repliesKey } from './content/guids.ts';
export { webmentionKey } from './content/guids.ts';

/**
 * The trailing-slash pair core joins URLs with, so a base URL with a doubled
 * trailing slash means the same thing to a plugin as to the site.
 */
export { withoutTrailingSlash, withTrailingSlash } from './util/url.ts';

/**
 * How core turns a title into a slug and a document into its Markdown file, so
 * an importer names and writes a file as the editor would, and the site
 * writing an imported file back unchanged gives the same bytes.
 */
export { slugify } from './content/slug.ts';
export { serializeDocument } from './content/writer.ts';
export type { ActivityPubMetadata, DocumentContent } from './content/document.ts';

/** Core's atomic write: a temporary sibling renamed over the target. */
export { writeFileAtomically } from './files/atomic.ts';
export type { FileContents, WriteFileAtomicallyOptions } from './files/atomic.ts';

export { isRecord } from './util/guards.ts';
export { messageOf } from './util/errors.ts';

/** What a plugin's route handler is handed. */
export interface PluginRequestContext {
  /** The request as it arrived. */
  readonly request: Request;
  /** The named parameters of the route's path, such as `:slug`. */
  readonly params: Readonly<Record<string, string>>;
}

/** Answers one request to a plugin's route. */
export type PluginRouteHandler = (context: PluginRequestContext) => Response | Promise<Response>;

/**
 * A JSON-LD document as plain data. Documents cross the host boundary this way
 * rather than as objects built by a library, because a bundled plugin carries
 * its own copy of every library and an `instanceof` across two copies fails.
 */
export type JsonLdDocument = Readonly<Record<string, unknown>>;

/** One account on the site. */
export interface PluginUser {
  readonly username: string;
  /** The ActivityStreams id this person was published under elsewhere, if any. */
  readonly actorId?: string | undefined;
}

/** A follower, as a user's `followers.json` holds one. */
export interface PluginFollower {
  readonly actorId: string;
  readonly inboxId: string;
  readonly sharedInboxId: string | null;
  /** `@name@host`, or `null`. */
  readonly handle: string | null;
  readonly name: string | null;
  readonly iconUrl: string | null;
  readonly url: string | null;
}

/** The algorithms an actor holds a key pair for. */
export type PluginKeyAlgorithm = 'RSASSA-PKCS1-v1_5' | 'Ed25519';

/** One of a user's key files. */
export interface PluginActorKey {
  /** The file, absolute. */
  readonly file: string;
  /** The private JWK it holds, or `undefined` when there is no file yet. */
  readonly jwk: string | undefined;
}

/** The site's accounts, keys, followers and content, as a plugin may read and change them. */
export interface PluginSite {
  readonly baseUrl: string;
  /**
   * The content directory, absolute. A file written here is picked up as an
   * edit by hand is: by the watcher while the site runs, else at the next boot.
   */
  readonly contentDir: string;
  /** Every account, in the users file's order. */
  users(): readonly PluginUser[];
  /**
   * Set the id a user was published under elsewhere. Returns whether anything
   * changed. Throws for a user the site does not have, an id that is not an
   * absolute http(s) URL, or an id another user already carries or answers to
   * at their author URL.
   */
  setActorId(username: string, actorId: string): Promise<boolean>;
  actorKey(username: string, algorithm: PluginKeyAlgorithm): PluginActorKey;
  /** Write a private JWK as the user's key for one algorithm. */
  writeActorKey(username: string, algorithm: PluginKeyAlgorithm, jwk: string): void;
  /**
   * Load every key pair the user signs with, minting any that is missing.
   * Throws when a key file does not import.
   */
  loadActorKeys(username: string): Promise<void>;
  followers(username: string): readonly PluginFollower[];
  /** Add a follower, or refresh the one already held. */
  addFollower(username: string, follower: PluginFollower): Promise<void>;
  /**
   * Hold a file to the rules an upload through the editor is held to: the
   * site's allowed types, its size limit for the file's kind, the format's
   * leading bytes, and location and camera metadata removed. Answers the
   * bytes to store under `uploads/`, or why the site refuses the file. It
   * writes nothing.
   */
  checkUpload(name: string, bytes: Uint8Array): PluginUploadCheck;
  /** The comments on the post at a permalink, as its comment file holds them, emails included. */
  comments(permalink: string): PluginPostComments;
  /**
   * Write comments onto the post at a permalink: each in place of the one
   * with its id, or after the last. One the site holds on another post moves
   * here, and no other comment changes or moves. The site renders each one's
   * Markdown through its comment profile and keeps an email only in `data/`.
   * Nobody is told: no notice, digest or delivery.
   */
  putComments(permalink: string, comments: readonly PluginComment[]): Promise<void>;
  /**
   * Give comments on the post at a permalink new ids: each one whose id
   * `renames` maps takes the new id in its place, and every reply naming it
   * names the new one. An id the post does not hold is passed over. Throws,
   * changing nothing, when a new id is one the post already holds.
   */
  renameComments(permalink: string, renames: ReadonlyMap<string, string>): Promise<void>;
  /**
   * Remove the comment with an id from whichever post holds it, its email in
   * `data/` with it. Returns whether the site held it. Nobody is told.
   */
  removeComment(id: string): Promise<boolean>;
}

/** What {@link PluginSite.comments} reads. */
export interface PluginPostComments {
  /** The comment file, relative to the content directory, named after the permalink. */
  readonly file: string;
  readonly comments: readonly PluginComment[];
}

/** One comment, reaction or webmention on a post, as a plugin reads and writes it. */
export interface PluginComment {
  /** Unique across the site, and what a reply names in {@link PluginComment.inReplyTo}. */
  readonly id: string;
  readonly source: 'comment' | 'webmention' | 'activitypub';
  readonly kind: 'reply' | 'like' | 'boost' | 'repost' | 'mention';
  readonly status: 'pending' | 'approved' | 'spam';
  readonly author: {
    readonly name: string;
    readonly url: string | null;
    /** Never published: the site keeps it in `data/`. */
    readonly email: string | null;
    readonly avatar: string | null;
  };
  readonly markdown: string;
  /** An ISO 8601 instant. */
  readonly submitted: string;
  readonly inReplyTo: string | null;
  /** Where it lives when it lives somewhere else, such as a webmention's source page. */
  readonly url: string | null;
  /** Whether it was imported from another system: shown in its thread, in no feed. */
  readonly migrated?: boolean;
  /**
   * Its name where it was first published, for an imported comment that has
   * one: a fediverse note or activity id, or a webmention's source URL.
   */
  readonly origin?: string;
  /** The site user who wrote it, by username, when it names one. */
  readonly user?: string;
  /** The fediverse actor who wrote it, by id, for an imported fediverse comment that names one. */
  readonly actor?: string;
}

/** What {@link PluginSite.checkUpload} makes of a file. */
export type PluginUploadCheck =
  | { readonly accepted: true; readonly bytes: Uint8Array }
  | { readonly accepted: false; readonly why: string };

/**
 * What a file in a plugin's folder is to the site, and so what a site export
 * does with it.

 *
 * - `kept`: the site cannot be rebuilt without it. Always exported.
 * - `rebuildable`: the plugin makes it again, fetches it again, or falls back
 *   to a default. Never exported.
 * - `credential`: typed in again from another service, such as an API key.
 *   Exported only when asked, and written at mode `0600`.
 */
export type PluginDataClass = 'kept' | 'rebuildable' | 'credential';

/**
 * The plugin's private folder, `data/plugins/<package name>/`. It reads and
 * writes only the files {@link Plugin.data} declares, and throws on any other
 * name.
 */
export interface PluginDataFolder {
  /** A file's text, or `undefined` when it is not there. */
  read(file: string): string | undefined;
  /**
   * Read a file, decide what it says next and write it, as one step nothing
   * else writing that file can get between. The write is atomic.
   */
  update(file: string, change: (current: string | undefined) => string): Promise<void>;
}

/** One page of a collection the site's federation publishes. */
export interface PluginCollectionPage<Item> {
  readonly items: readonly Item[];
  readonly nextCursor: string | null;
  readonly prevCursor: string | null;
}

/** A collection the site's federation publishes, paged by offset cursors. */
export interface PluginCollection<Item> {
  readonly totalItems: number;
  readonly firstCursor: string;
  readonly lastCursor: string;
  /** One page; a `null` cursor is every item at once. */
  page(cursor: string | null): Promise<PluginCollectionPage<Item>>;
}

/** A follower as a delivery reaches them. */
export interface PluginRecipient {
  readonly id: string;
  readonly inboxId: string;
  readonly sharedInboxId: string | null;
}

/**
 * Why an inbox could not verify a delivery's signature: Fedify's
 * `UnverifiedActivityReason`, as plain data any copy of Fedify produces.
 */
export type InboxRefusalReason =
  | {
      readonly type: 'keyFetchError';
      readonly keyId: URL;
      readonly result: { readonly status: number } | { readonly error: Error };
    }
  | { readonly type: 'invalidSignature'; readonly keyId?: URL }
  | { readonly type: 'noSignature' };

/** What a federation middleware is handed for one request. */
export interface PluginFederationContext {
  readonly request: Request;
  readonly site: PluginSite;
  /** The site federation's store, for idempotence shared with its inboxes. */
  readonly kv: KvStore;
  /** Whether the site's federation may fetch from private addresses. */
  readonly allowPrivateAddress: boolean;
  /** The site's clock. */
  now(): Date;
  /** A user's actor document, exactly as the site's federation serves it. */
  actor(username: string): Promise<JsonLdDocument | undefined>;
  /**
   * The key pairs a user signs with, as WebCrypto keys, which belong to no
   * library. Empty for a user the site does not have.
   */
  keyPairs(username: string): Promise<webcrypto.CryptoKeyPair[]>;
  /**
   * A user's outbox, the activities announcing their posts, or `undefined`
   * for a user the site does not have.
   */
  outbox(username: string): Promise<PluginCollection<JsonLdDocument> | undefined>;
  /** A user's followers, or `undefined` for a user the site does not have. */
  followers(username: string): Promise<PluginCollection<PluginRecipient> | undefined>;
  /**
   * Handle an activity a plugin's inbox verified, as the site's own inbox
   * handles it. `recipient` is the username of the personal inbox it arrived
   * at, or `null` for a shared inbox.
   */
  receive(activity: JsonLdDocument, recipient: string | null): Promise<void>;
  /**
   * Log a delivery a plugin's inbox refused because its signature did not
   * verify, as the site's own inbox logs one. It changes no response.
   */
  refused(activity: JsonLdDocument, reason: InboxRefusalReason): void;
}

/**
 * Answers a request in the federation mount, or hands it on with `next`, which
 * resolves to what the rest of the site answers.
 */
export type PluginFederationMiddleware = (
  context: PluginFederationContext,
  next: () => Promise<Response>,
) => Promise<Response>;

/** Text on a plugin screen: plain, or set as code. */
export type PluginScreenText = string | { readonly code: string };

/**
 * A table cell: text, an instant drawn as a date (`null` for never), or text
 * linked to `href`, which is drawn as a link only when it is a path on this
 * site or a web address.
 */
export type PluginScreenCell =
  | PluginScreenText
  | { readonly time: string | null }
  | { readonly text: string; readonly href: string };

/**
 * One block of a plugin screen's card or a dashboard widget. Core draws each
 * kind, charts as SVG, and draws input it cannot use (no points, a negative or
 * non-numeric value) as "No data to show." Counts and values are whole or
 * decimal numbers of zero or more; days are `YYYY-MM-DD`.
 */
export type PluginBlock =
  | { readonly paragraph: readonly PluginScreenText[] }
  | {
      readonly table: {
        readonly caption: string;
        readonly columns: readonly string[];
        readonly rows: readonly (readonly PluginScreenCell[])[];
      };
    }
  | {
      /**
       * Numbers in a row. Given `previous`, the value for the period before,
       * a stat says its change in words; `better` says which way is good,
       * `up` when left out. `format` says how `value` and `previous` are
       * written: `number` when left out, `percent` for a percentage from 0 to
       * 100 (`41.5` is 41.5%), or `duration` for a number of seconds.
       */
      readonly stats: readonly {
        readonly label: string;
        readonly value: number;
        readonly previous?: number;
        readonly better?: 'up' | 'down';
        readonly format?: 'number' | 'percent' | 'duration';
      }[];
    }
  | {
      /** Up to four named series, each with one value for every day in `days`. */
      readonly timeSeries: {
        readonly caption: string;
        readonly days: readonly string[];
        readonly series: readonly { readonly name: string; readonly values: readonly number[] }[];
      };
    }
  | {
      /**
       * Labels drawn largest value first, each linked when `href` is a path
       * or a web address. `format` says how every value is written, as for
       * stats.
       */
      readonly ranked: {
        readonly caption: string;
        readonly format?: 'number' | 'percent' | 'duration';
        readonly items: readonly {
          readonly label: string;
          readonly value: number;
          readonly href?: string;
        }[];
      };
    }
  | {
      /**
       * A stacked bar for each labelled group, such as a month, with a segment
       * for each of up to four named series, each with one value per group.
       */
      readonly bars: {
        readonly caption: string;
        readonly groups: readonly string[];
        /** What a group is, such as `Month`: the heading of the table's first column. `Group` when left out. */
        readonly groupName?: string;
        readonly series: readonly { readonly name: string; readonly values: readonly number[] }[];
      };
    }
  | {
      /**
       * A count for each day; days between the first and the last that are
       * left out count none. A day with `marked: true` is outlined, and
       * `mark` names what the outline means, `Marked` when left out.
       */
      readonly calendar: {
        readonly caption: string;
        readonly mark?: string;
        readonly days: readonly {
          readonly day: string;
          readonly count: number;
          readonly marked?: boolean;
        }[];
      };
    }
  | {
      /** A bar filled to `value` out of `max`, with both numbers and the percentage. */
      readonly progress: {
        readonly label: string;
        readonly value: number;
        readonly max: number;
      };
    };

/** One block of a plugin screen's card, the same blocks a widget draws. */
export type PluginScreenBlock = PluginBlock;

/** One card on a plugin screen. */
export interface PluginScreenCard {
  readonly title: string;
  readonly blocks: readonly PluginBlock[];
}

/** What a plugin screen's render and its actions are handed. */
export interface PluginScreenContext {
  readonly site: PluginSite;
}

/** What an action reports, which the screen shows as a notice or an error. */
export interface PluginScreenOutcome {
  readonly ok: boolean;
  /** Plain words. Core shows them escaped. */
  readonly message: string;
}

/** A button on a plugin's screen, such as Test connection. */
export interface PluginScreenAction {
  /** Lower case words joined by `-`, unique on the screen. */
  readonly id: string;
  readonly label: string;
  run(context: PluginScreenContext): PluginScreenOutcome | Promise<PluginScreenOutcome>;
}

/**
 * A screen under Plugins in the admin, listed in the menu while the plugin is
 * active. Core draws it, so a plugin writes no markup.
 */
export interface PluginScreen {
  /** Its heading and its label in the menu. */
  readonly title: string;
  render(
    context: PluginScreenContext,
  ): readonly PluginScreenCard[] | Promise<readonly PluginScreenCard[]>;
  /** Buttons core draws under the settings, each run when pressed. */
  readonly actions?: readonly PluginScreenAction[] | undefined;
}

/** How many days, ending today, the dashboard's widgets cover. The owner picks one. */
export type DashboardPeriod = 7 | 30;

/** What a dashboard widget's `load` is handed. */
export interface PluginWidgetContext {
  readonly site: PluginSite;
  /** The site's time zone, an IANA name such as `Europe/London`, which days follow. */
  readonly timezone: string;
  /**
   * The days the dashboard covers, ending today: 7 unless the owner chose 30.
   * A widget that does not cover a period ignores it. A result is kept for
   * each period apart.
   */
  readonly period: DashboardPeriod;
  /**
   * Aborts when the widget's time limit runs out. Pass it to
   * {@link PluginHost.fetch} so a request stops when core stops waiting.
   */
  readonly signal?: AbortSignal | undefined;
}

/**
 * A card on the admin dashboard, drawn after the core's own while the plugin
 * is enabled. Core loads every widget at once under a time limit and keeps a
 * good result for `refreshSeconds`. A load that throws or runs out of time
 * shows the last good result marked stale, or says the stats are unavailable.
 * A load that returns no blocks draws no card.
 */
export interface PluginWidget {
  /** Lower case words joined by `-`, unique among the plugin's widgets. */
  readonly id: string;
  readonly title: string;
  /** Accepted for older plugins; every card sits in one of the dashboard's two columns. */
  readonly width: 'full' | 'half';
  /** How long a good result is drawn again before `load` is called again, zero or more. */
  readonly refreshSeconds: number;
  load(context: PluginWidgetContext): readonly PluginBlock[] | Promise<readonly PluginBlock[]>;
}

/**
 * An attribute of a page tag. Text is escaped when it is drawn. `true` writes
 * the attribute bare, such as `defer`, and `false` leaves it out.
 */
export type PluginPageTagAttributes = Readonly<Record<string, string | boolean>>;

/**
 * One tag a plugin adds to the public pages. Core writes the markup and
 * escapes every value, so there is no raw HTML and no inline script. An
 * attribute name is letters, digits, `-`, `_`, `:` or `.`, starting with a
 * letter, and never an event handler such as `onload`. A `src` or `href` is an
 * `http:` or `https:` URL or a path that starts with `/`.
 */
export type PluginPageTag =
  | {
      readonly tag: 'script';
      readonly src: string;
      readonly attributes?: PluginPageTagAttributes | undefined;
    }
  | { readonly tag: 'link'; readonly attributes: PluginPageTagAttributes }
  | { readonly tag: 'meta'; readonly attributes: PluginPageTagAttributes };

/** The tags a plugin adds at the end of `<head>` and at the end of `<body>`. */
export interface PluginPageTags {
  readonly headEnd?: readonly PluginPageTag[] | undefined;
  readonly bodyEnd?: readonly PluginPageTag[] | undefined;
}

/** Who a public page is drawn for, as a plugin's page tags see it. */
export interface PluginPageTagsContext {
  /** The reader's session names a user of the site, so the page carries the admin bar. */
  readonly signedIn: boolean;
  /** The site is in dev mode, holding every outbound side effect. */
  readonly devMode: boolean;
}

/** Who a public page is drawn for, and the blogroll it may list. */
export interface PluginBlogrollContext extends PluginPageTagsContext {
  /** The address of the OPML list the blogroll was read from. */
  readonly opmlUrl: string;
}

/**
 * The custom element a plugin puts around the blogroll on an HTML page. The
 * CMS writes its tags, with the plain list of links inside, so the list is
 * what a reader gets until the element's script replaces it.
 */
export interface PluginBlogroll extends PluginPageTags {
  readonly element: {
    /** A custom element's name: lower case, with a `-` in it, such as `river-blogroll`. */
    readonly name: string;
    readonly attributes?: PluginPageTagAttributes | undefined;
  };
}

/** What every settings field has. */
interface PluginSettingBase {
  /**
   * Lower case words joined by `_`, such as `api_key`. It is the key in
   * `settings.json` or `secrets.json` in the plugin's data folder, and
   * upper-cased it ends the field's environment variable.
   */
  readonly key: string;
  readonly label: string;
  /** A sentence under the box. */
  readonly hint?: string | undefined;
}

/** A line of text. An empty box stores nothing, so the default applies. */
export interface PluginTextSetting extends PluginSettingBase {
  readonly type: 'text';
  readonly default?: string | undefined;
}

/** An absolute `http:` or `https:` URL. */
export interface PluginUrlSetting extends PluginSettingBase {
  readonly type: 'url';
  readonly default?: string | undefined;
}

/** One of a fixed list. */
export interface PluginSelectSetting extends PluginSettingBase {
  readonly type: 'select';
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly default: string;
}

/** On or off, off unless a default says otherwise. */
export interface PluginCheckboxSetting extends PluginSettingBase {
  readonly type: 'checkbox';
  readonly default?: boolean | undefined;
}

/**
 * A credential. It is kept in `secrets.json` in the plugin's data folder at
 * mode 0600, or set by an environment variable, and is never drawn on a page.
 */
export interface PluginSecretSetting extends PluginSettingBase {
  readonly type: 'secret';
}

/** One field of a plugin's settings form. */
export type PluginSettingField =
  | PluginTextSetting
  | PluginUrlSetting
  | PluginSelectSetting
  | PluginCheckboxSetting
  | PluginSecretSetting;

/** What one field hands the plugin: a secret may be unset, the rest always have a value. */
export type PluginSettingValue<Field extends PluginSettingField> =
  Field extends PluginCheckboxSetting
    ? boolean
    : Field extends PluginSecretSetting
      ? string | undefined
      : Field extends PluginSelectSetting
        ? Field['options'][number]['value']
        : string;

/** Every field's value, keyed by its key. */
export type PluginSettingValues<Fields extends readonly PluginSettingField[]> = {
  readonly [Field in Fields[number] as Field['key']]: PluginSettingValue<Field>;
};

/** A plugin's settings, as {@link PluginHost.settings} hands them back. */
export interface PluginSettings<Fields extends readonly PluginSettingField[]> {
  /**
   * The values now, read from the files and the environment on every call. A
   * stored value the field does not accept is replaced by the field's default.
   */
  current(): Promise<PluginSettingValues<Fields>>;
}

/** One option a command takes. */
export interface PluginCommandOption {
  /** Its name without the dashes. */
  readonly name: string;
  /** What its value is called in the help, or absent for an on-off switch. */
  readonly value?: string | undefined;
  readonly description: string;
}

/** What a command's run is handed. */
export interface PluginCommandContext {
  /** The arguments after the command's words. */
  readonly args: readonly string[];
  /** Each option given: the text after it, or `true` for a switch. */
  readonly options: Readonly<Record<string, string | true>>;
  /** The directory the command was run from. */
  readonly cwd: string;
  readonly site: PluginSite;
  /** Write to standard output. */
  write(text: string): void;
}

/** A command on the `geekity` command line. */
export interface PluginCommand {
  /** The words that name it, such as `['import', 'old-blog']`. */
  readonly words: readonly string[];
  /** What follows the words in the usage line, such as `<username> --id <n>`. */
  readonly usage: string;
  /** What `geekity --help` says it does. */
  readonly summary: string;
  /** Every option it takes; any other is refused. */
  readonly options?: readonly PluginCommandOption[] | undefined;
  /** Run it and answer the exit code. A thrown error is printed and exits 1. */
  run(context: PluginCommandContext): number | Promise<number>;
}

/**
 * The service each plugin provides, keyed by its package name. Empty here: a
 * plugin package that provides one adds its entry by declaration merging, and
 * a consumer that imports the package's types sees it.
 *
 * ```ts
 * declare module '@geekity/cms/plugin' {
 *   interface PluginServices {
 *     '@acme/plugin-clock': Clock;
 *   }
 * }
 * ```
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- providers fill it by declaration merging.
export interface PluginServices {}

/** The service a package provides, as {@link PluginServices} says, or `unknown` when it says nothing. */
export type PluginService<Name extends string> = Name extends keyof PluginServices
  ? PluginServices[Name]
  : unknown;

/** One post's likes, boosts, replies, webmentions and approved comments over a span of time. */
export interface PostEngagement {
  readonly slug: string;
  /** The post's title, or what the admin calls an untitled one. */
  readonly title: string;
  /** The post's permalink, a path on the site such as `/2026/10/hello/`. */
  readonly path: string;
  /** Where its editor is in the admin. */
  readonly editUrl: string;
  /** Fediverse likes, leaving out any its actor undid. */
  readonly likes: number;
  /** Fediverse boosts, leaving out any its actor undid. */
  readonly boosts: number;
  /** Fediverse replies, in the post's thread, leaving out any deleted. */
  readonly replies: number;
  /** Approved webmentions, whatever kind. */
  readonly webmentions: number;
  /** Approved comments from the form. */
  readonly comments: number;
  /** All five added up. */
  readonly total: number;
}

/** The core's per-post engagement, which `host.use('@geekity/cms/engagement')` returns. */
export interface EngagementService {
  /**
   * Each post that drew anything at or after `since`, an ISO 8601 instant,
   * most first. A post that drew nothing is not listed.
   */
  posts(options: { readonly since: string }): Promise<readonly PostEngagement[]>;
}

/** The post a path on the site leads to, which {@link PostsService.byPath} finds. */
export interface PostAtPath {
  /** The path as it was asked for. */
  readonly path: string;
  /** The post's permalink, such as `/2026/10/hello/`. */
  readonly permalink: string;
  /** The post's title, or what the admin calls an untitled one. */
  readonly title: string;
  /** Where its editor is in the admin. */
  readonly editUrl: string;
}

/** A published post, which {@link PostsService.publishedSince} lists. */
export interface PublishedPost {
  /** The post's permalink, such as `/2026/10/hello/`. */
  readonly permalink: string;
  /** The post's title, or what the admin calls an untitled one. */
  readonly title: string;
  /** Where its editor is in the admin. */
  readonly editUrl: string;
  /** The post's date, an ISO 8601 instant. */
  readonly published: string;
}

/** The site's posts, which `host.use('@geekity/cms/posts')` returns. */
export interface PostsService {
  /**
   * The published post each path leads to, in the order asked. A path is a
   * URL's path on the site, such as an analytics tool records: its query
   * string and fragment are dropped, the base URL's directory is taken off,
   * and one without a trailing slash also matches the permalink with one. A
   * path that leads to no published post is not listed.
   */
  byPath(paths: readonly string[]): Promise<readonly PostAtPath[]>;
  /**
   * The posts a reader can open, public or unlisted, dated at or after
   * `since`, an ISO 8601 instant, newest first.
   */
  publishedSince(options: { readonly since: string }): Promise<readonly PublishedPost[]>;
}

/**
 * The services the core provides, which any plugin may `use` without naming
 * them in `requires`. Their names are not npm package names, so no plugin's
 * can be mistaken for one.
 */
export interface CoreServices {
  '@geekity/cms/engagement': EngagementService;
  '@geekity/cms/posts': PostsService;
}

/** What `host.use` returns for a name: a core service, or the service a plugin provides. */
export type UsedService<Name extends string> = Name extends keyof CoreServices
  ? CoreServices[Name]
  : PluginService<Name>;

/** A field of the post and page editor that a plugin's button can sit beside. */
export type PluginEditorField = 'title' | 'description' | 'tags';

/**
 * What kind of post a draft is, by Post Type Discovery over what the editor
 * holds: a post with a `like-of` is a `like`, one with photos a `photo`, an
 * untitled one a `note` and a titled one an `article`. One with a reviewed
 * item is a `review`.
 */
export type PluginPostType =
  | 'event'
  | 'rsvp'
  | 'repost'
  | 'like'
  | 'reply'
  | 'review'
  | 'photo'
  | 'bookmark'
  | 'note'
  | 'article';

/** The document in the editor as it stands when a button is pressed, saved or not. */
export interface PluginEditorDraft {
  readonly type: 'post' | 'page' | 'wiki';
  /** A post's kind, or `undefined` for a page or a wiki page. */
  readonly postType: PluginPostType | undefined;
  /** Whether the document is on disk, rather than new in the editor. */
  readonly saved: boolean;
  readonly title: string;
  /** The Markdown body. */
  readonly body: string;
  readonly description: string;
  readonly tags: readonly string[];
  /** The language it is written in: its own `lang`, else the site's. */
  readonly lang: string;
}

/** What a press of an editor button hands its plugin. */
export interface PluginEditorContext {
  readonly draft: PluginEditorDraft;
  /** Every tag on the site's published documents, as written, most used first. */
  readonly siteTags: readonly string[];
  /**
   * The titles of the site's latest published posts that have one, newest
   * first, at most ten, leaving out any the draft's own title repeats.
   */
  readonly recentTitles: readonly string[];
  /** Aborts when the author leaves the page before the answer comes. */
  readonly signal: AbortSignal;
}

/** One of several values an editor button offers, each drawn with a box to tick. */
export interface PluginEditorChoice {
  readonly value: string;
  /** A few words after it, such as `120 followers`. */
  readonly note?: string | undefined;
  /** A word or two drawn as a badge, such as `Used here`. */
  readonly badge?: string | undefined;
  /**
   * The heading the choice is listed under, such as `For reach`. The editor
   * draws the heading before a choice whose group differs from the one before
   * it, so a plugin lists each group's choices together.
   */
  readonly group?: string | undefined;
}

/**
 * What an editor button answers: a value the author may accept into the
 * field, choices the author picks from before accepting, a note with nothing
 * to accept (such as that the field is best kept as it is), or why there is
 * none, in plain words. Core shows each escaped. Choices beside the tags
 * field are ticked and accepting adds every ticked one; beside the title the
 * author picks one and accepting fills the title with it; beside the
 * description they are a failure.
 */
export type PluginEditorSuggestion =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: true; readonly choices: readonly PluginEditorChoice[] }
  | { readonly ok: true; readonly message: string }
  | { readonly ok: false; readonly message: string };

/**
 * A button beside an editor field. Core draws it, posts the draft to the
 * plugin when it is pressed, and shows the suggestion with Accept and
 * Dismiss. Accepting fills the field and saves nothing; nothing is sent
 * unless the author presses the button. Without JavaScript there is no
 * button.
 */
export interface PluginEditorAction {
  /** Lower case words joined by `-`, unique among the plugin's editor actions. */
  readonly id: string;
  readonly field: PluginEditorField;
  /** The button's words, such as `Suggest title`. */
  readonly label: string;
  /**
   * Whether the button is offered for this draft. Asked when the editor opens
   * and again when the button is pressed. Absent offers it always.
   */
  offers?(draft: PluginEditorDraft): boolean;
  suggest(context: PluginEditorContext): PluginEditorSuggestion | Promise<PluginEditorSuggestion>;
}

/** What a plugin's {@link PluginHost.fetch} sends besides the URL. */
export interface PluginFetchInit {
  /** `GET` when absent. */
  readonly method?: 'GET' | 'POST' | undefined;
  /** Sent with `POST` as `JSON.stringify(json)`, with `content-type: application/json`. */
  readonly json?: unknown;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  /** Ends the request, and any redirect it leads to, when it aborts. */
  readonly signal?: AbortSignal | undefined;
}

/**
 * The scopes an MCP tool, core's or a plugin's, may declare. Core fixes the
 * list so the consent screen reads the same whatever is installed: a tool
 * needs exactly one of these and no plugin can add its own.
 */
export const MCP_SCOPES = [
  'profile',
  'create',
  'update',
  'media',
  'publish',
  'inspect',
  'repair',
] as const;

export type McpScope = (typeof MCP_SCOPES)[number];

export type {
  ArraySchema,
  BooleanSchema,
  FromSchema,
  JsonSchema,
  NullableSchema,
  NumberSchema,
  ObjectSchema,
  StringSchema,
} from './util/json-schema.ts';
export { nullable } from './util/json-schema.ts';

/**
 * What a tool tells a client about itself beyond its schemas. Every hint is
 * stated, so no tool falls back on MCP's defaults, which assume the worst
 * about writes and nothing about reads.
 */
export interface McpToolAnnotations {
  readonly readOnlyHint: boolean;
  readonly destructiveHint: boolean;
  readonly idempotentHint: boolean;
  readonly openWorldHint: boolean;
}

/**
 * What a tool's run came to: a short summary for a person and the structured
 * result its output schema describes, or a message the model can act on.
 */
export type McpToolOutcome<O> =
  | { readonly ok: true; readonly summary: string; readonly structured: O }
  | { readonly ok: false; readonly message: string };

/** Who calls a plugin's MCP tool, through which connection, and on which site. */
export interface PluginToolContext {
  /** The site user the connection acts as. */
  readonly user: PluginUser;
  /** The `client_id` of the app, or the name of a token created by hand. */
  readonly client: string;
  /** What the app called itself, when it said. */
  readonly clientName: string | undefined;
  /** Aborts when the client goes away. Pass it to {@link PluginHost.fetch}. */
  readonly signal: AbortSignal;
  readonly site: PluginSite;
  /** The site's time zone, an IANA name such as `Europe/London`, which days follow. */
  readonly timezone: string;
}

/**
 * A tool an MCP client can call, offered while the plugin is enabled. Core
 * names it after the plugin, checks the arguments against `inputSchema` and
 * the token's scopes against `scope` before `run`, and counts and records
 * every call, so a plugin cannot skip any of it.
 */
export interface PluginTool<
  I extends ObjectSchema = ObjectSchema,
  O extends ObjectSchema = ObjectSchema,
> {
  /**
   * Lower case words joined by `-`, unique among the plugin's tools. Clients
   * see it after the plugin's prefix: `post-stats` from `@acme/plugin-stats`
   * is `acme_plugin_stats__post_stats`.
   */
  readonly id: string;
  readonly title: string;
  /** What the tool does and when to call it, for the model choosing a tool. */
  readonly description: string;
  /** The one scope a token needs to call it, from {@link MCP_SCOPES}. */
  readonly scope: McpScope;
  readonly annotations: McpToolAnnotations;
  readonly inputSchema: I;
  readonly outputSchema: O;
  run(args: FromSchema<I>, context: PluginToolContext): Promise<McpToolOutcome<FromSchema<O>>>;
}

/** What a plugin knows of the site it runs on. */
export interface PluginSiteInfo {
  /** The site's public URL. */
  readonly baseUrl: string;
  /** The site title, as the site's settings have it now. */
  readonly title: string;
}

/**
 * A plugin's only door into the CMS, handed to {@link Plugin.register}. It
 * reaches no other plugin during `register`: registration order never
 * matters. Everything is declared during `register`; a declaration after it
 * returns throws.
 */
export interface PluginHost<
  Name extends string = string,
  Requires extends PluginRequirements = PluginRequirements,
> {
  /** {@link HOST_API_VERSION} of the core running the plugin. */
  readonly apiVersion: number;
  /** The name of the plugin this host belongs to. */
  readonly name: Name;
  /** The plugin's private folder under `data/`. */
  readonly data: PluginDataFolder;
  /**
   * Answer `GET` (and `HEAD`) on a public path, in Hono's path syntax. The
   * route answers only while the plugin is enabled; otherwise the request
   * falls through as if the route were absent.
   */
  get(path: string, handler: PluginRouteHandler): void;
  /**
   * Run a middleware in the federation mount, after the site's own federation
   * has answered its paths and before stored ids are. It runs only while the
   * plugin is enabled.
   */
  federation(middleware: PluginFederationMiddleware): void;
  /** Add the plugin's screen under Plugins. At most one per plugin. */
  screen(screen: PluginScreen): void;
  /**
   * Declare the plugin's settings, which core draws as a form on its screen.
   * At most once per plugin. Public values are kept in `settings.json` in its
   * data folder and secrets in `secrets.json` beside it. Any of them can be
   * set instead by the environment variable named by the package name, `__`
   * and the key, upper-cased with every run of other characters as one `_`.
   */
  settings<const Fields extends readonly PluginSettingField[]>(
    fields: Fields,
  ): PluginSettings<Fields>;
  /**
   * Add a command to the command line. It runs whenever the plugin is
   * installed and available, enabled or not.
   */
  command(command: PluginCommand): void;
  /**
   * Add a button beside a field of the post and page editor, drawn while the
   * plugin is enabled. Pressing it posts the draft to
   * `/admin/plugins/<package name>/editor/<id>`, which only a signed-in user
   * with the page's CSRF token reaches.
   */
  editorAction(action: PluginEditorAction): void;
  /**
   * Add tags to the end of `<head>` and `<body>` on every public page while
   * the plugin is enabled. `read` is called each time a page is drawn, so the
   * tags can follow the plugin's settings and the reader `context` names;
   * return no tags while they are unset. Left out of the editor's preview. At
   * most once per plugin.
   */
  pageTags(
    read: (context: PluginPageTagsContext) => PluginPageTags | Promise<PluginPageTags>,
  ): void;
  /**
   * Put a custom element around the list on every public HTML page that shows
   * the blogroll, and add the tags it needs to those pages alone. `read` is
   * called on every public request while the blogroll has a list, so keep it
   * cheap; return `undefined` to leave the plain list. When two plugins offer
   * an element, the first in the order they run is used. Left out of the
   * Markdown, the Gemini page and the editor's preview. At most once per plugin.
   */
  blogroll(
    read: (
      context: PluginBlogrollContext,
    ) => PluginBlogroll | undefined | Promise<PluginBlogroll | undefined>,
  ): void;
  /** Add a card to the admin dashboard, drawn while the plugin is enabled. */
  widget(widget: PluginWidget): void;
  /**
   * Offer a tool to MCP clients at `/_geekity/mcp` while the plugin is
   * enabled. Throws for an id that is not lower case words joined by `-`, one
   * the plugin already declared, or a scope outside {@link MCP_SCOPES}.
   */
  tool<const I extends ObjectSchema, const O extends ObjectSchema>(tool: PluginTool<I, O>): void;
  /** The site's base URL and its title as the settings have it when asked. */
  siteInfo(): Promise<PluginSiteInfo>;
  /**
   * `GET` another site's URL, or `POST` it a JSON body. Redirects are
   * followed, at most five, and every address on the way must be public: a
   * loopback, private or link-local address, or a name that resolves to one,
   * rejects with an error, unless the site lets its federation reach private
   * addresses. After a `POST`, a 301, 302 or 303 is followed as a `GET`
   * without the body, and a 307 or 308 resends the body only to the same
   * origin; one to another origin rejects. The plugin's headers go only to
   * the origin of `url`; a hop to another origin carries just its `accept`,
   * `accept-language` and `user-agent`. Rejects as `fetch` does when the
   * host cannot be reached; any status is answered as it came.
   */
  fetch(url: string, init?: PluginFetchInit): Promise<Response>;
  /**
   * Offer this plugin's service to the plugins that require it, under the
   * plugin's own package name. At most once per plugin, during `register`.
   * Every consumer receives this one instance, so it carries plain data and
   * the host's types across, never an object built by a library.
   */
  provide(service: PluginService<Name>): void;
  /**
   * The service a required plugin provides, or one of {@link CoreServices}.
   * Only a name in `requires` or a core service's name is accepted, and only
   * once every plugin has registered: call it when handling a request, a
   * command or a job, never in `register`. A core service is there while the
   * site runs, not in a command run from the command line.
   */
  use<Dependency extends (keyof Requires & string) | keyof CoreServices>(
    name: Dependency,
  ): UsedService<Dependency>;
}

/**
 * The plugins this one depends on: package name to the semver range it
 * needs, the same pairs as its peer dependencies.
 */
export type PluginRequirements = Readonly<Record<string, string>>;

/** A plugin, as a site config or a bundle's default export hands it over. */
export interface Plugin<
  Name extends string = string,
  Requires extends PluginRequirements = PluginRequirements,
> {
  /**
   * The npm package name, such as `@geekity/plugin-llm`. A plugin installed by
   * hand still declares a package-style name. It is the key of the plugin
   * everywhere: `requires`, the `plugins` key in `site.json` and its data.
   */
  readonly name: Name;
  /** The package version, shown on the Plugins screen. */
  readonly version: string;
  /** What the Plugins screen calls it. */
  readonly label: string;
  /** One or two sentences on what it does. */
  readonly description: string;
  /** The {@link HOST_API_VERSION} it was written against. */
  readonly hostApi: number;
  /** The plugins it needs installed and enabled before it can be enabled. */
  readonly requires?: Requires;
  /**
   * Every file it keeps in its folder through {@link PluginHost.data}, by
   * name, with its class. A name is one path segment and may not be
   * `settings.json` or `secrets.json`, which hold its settings.
   */
  readonly data?: Readonly<Record<string, PluginDataClass>>;
  /**
   * Called once at boot for every installed plugin, enabled or not, to
   * declare what the plugin contributes.
   */
  register(host: PluginHost<Name, Requires>): void;
  /** Called when the plugin starts running: at boot when enabled, and on enable. */
  start?(): void | Promise<void>;
  /** Called when it stops: on disable and when the CMS closes. */
  stop?(): void | Promise<void>;
}

/**
 * Declare a plugin, typed. Returns it unchanged. Its name and `requires` are
 * kept as written, so `host.use` accepts only a required name and
 * `host.provide` only the service {@link PluginServices} names for the plugin.
 */
export function definePlugin<
  const Name extends string,
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- a plugin that names no requirement may use nothing.
  const Requires extends PluginRequirements = {},
>(
  plugin: Plugin<Name, Requires>,
  // Without NoInfer, a call inside `plugins: [...]` infers `requires` from the
  // array's wide type, and `use` would accept any name.
): Plugin<NoInfer<Name>, NoInfer<Requires>> {
  return plugin;
}
