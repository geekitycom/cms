# Content

## Documents and files

A Markdown file and a `Document` convert both ways. The file is the source of
truth. Front-matter keys the CMS does not model survive an admin save.

```ts
import { parseDocument, serializeDocument } from '@geekity/cms';

const document = parseDocument(source, { path: 'posts/2026-09-02-hello.md' });
document.title; // 'Hello, World!'
document.html; // rendered with markdown-it

await writeFile(file, serializeDocument({ ...document, draft: false }));
```

`parseDocument` does four things:

- It reads the type from the directory (`posts/`, `pages/` or `wiki/`).
- It fills in a default permalink when the file has none. A wiki page always
  gets one, because it has no permalink of its own.
- It normalises dates to ISO 8601 strings.
- It hashes the document's canonical text.

`serializeDocument` writes front matter in a fixed key order. An unchanged
document writes the same bytes, and a real edit produces a small diff.

The admin form proposes a slug with `slugify(title)` and a permalink with
`defaultPermalink({ type, slug, date })`:

| Type      | Default permalink      |
| --------- | ---------------------- |
| Post      | `/{yyyy}/{mm}/{slug}/` |
| Page      | `/{slug}/`             |
| Wiki page | `/{wikiBase}/{slug}/`  |

`renderMarkdown(body)` is markdown-it with Eleventy's `html: true`. It adds
footnotes, heading ids and a language class on fenced code. It also turns
`[[wiki links]]` into links. See [Wiki links](#wiki-links).

### Footnotes and sidenotes

Mark the place with `[^name]` and write the note anywhere below it, or write
the note in place with `^[...]`:

```markdown
The data was reanalysed.[^source] It held up.^[Twice, in fact.]

[^source]: See the 1986 report.
```

Notes are numbered in order and print at the end of the text, with a link each
way. A wide window shows each note in the margin beside its reference. See
[Sidenotes](theme/page-shell.md#sidenotes).

### Fixtures

The fixtures that this package and the Eleventy compatibility test both build
from are in `packages/cms/test/fixtures/content/`.

## Titles

A title is optional on a post and on a page. A wiki page needs one: the
editor will not save it without a title. A file with no `title`, or with
`title: ''`, parses with an empty `document.title`. A post with no title is a
note. A page with no title suits a static homepage or a landing page with no
heading of its own. The editor saves either one. Without a title, it takes the
slug from the first words of the body.

**The label.** Where the site names an untitled document, it uses the
document's label, `postLabel(document)`. The label is the title, else the first
ten words of the text, else what a post with no words is (TASK-261), else
"Untitled". An untitled page gets the same label as an untitled post with the
same words.

**Where an untitled page is named.** A page with no title has no name of its
own. Its own heading and head print no name for it. Everything that links to it
or lists it uses its label.

| Where                                                                                                         | An untitled page shows                                   |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `<title>`, `og:title` and `twitter:title`                                                                     | The site title alone.                                    |
| The `h1` of `layouts/page.njk` and the `h2` of `layouts/front-page.njk`                                       | No heading.                                              |
| The JSON-LD `Article`                                                                                         | No `headline`.                                           |
| The Markdown representation (`index.md`)                                                                      | No `#` heading.                                          |
| The JSON representation (`index.json`)                                                                        | No `title` in `frontMatter`.                             |
| The posts page's heading, `<title>` and Markdown heading                                                      | The site title.                                          |
| The admin lists, the editor heading, the save and trash messages, and the homepage and posts page choices     | The label.                                               |
| Search results, `llms.txt`, backlinks, the comments feed and its link, oEmbed and the contact message records | The label.                                               |
| A menu item that points at the page                                                                           | The item's own label. A menu never reads a page's title. |

Micropub creates posts only. It refuses the URL of a page or a wiki page on an
update, so it never creates or edits either.

## Two directories: `content/` and `data/`

Every file a site cannot afford to lose is in one of two directories
(decision-9). Back up these two directories and carry them across a deploy.
Nothing else needs either.

`content/` holds what the site publishes. Keep it in git. An Eleventy build of
the same directory reads all of it, and everything in it is public.

| Path                                                 | What it holds                                                                                               |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `content/posts/`, `content/pages/`, `content/wiki/`  | The Markdown documents, `_trash/` included.                                                                 |
| `content/uploads/`                                   | Uploaded files, with their location and camera metadata removed.                                            |
| `content/_data/site.json`                            | Every site setting.                                                                                         |
| `content/_data/media.json`                           | The media library's alt text, keyed by upload.                                                              |
| `content/_data/federation/{username}/followers.json` | Who follows that user.                                                                                      |
| `content/_data/federation/inbox/{yyyy}-{mm}.jsonl`   | Every activity that has to do with this site, one per line.                                                 |
| `content/_data/federation/refusedNotes.json`         | The ids of the fediverse replies a moderator deleted.                                                       |
| `content/_data/comments/{name}.json`                 | Every comment left on one post, in every moderation state. [Comments](comments.md#comments) gives the name. |

`data/` is private. It is gitignored. Copy it somewhere safe.

| Path                             | What it holds                                                                                                                                                                                  |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data/users.json`                | Usernames and argon2id password hashes. Mode `0600`.                                                                                                                                           |
| `data/keys/`                     | Each user's actor key pairs as JWK files. Mode `0600`. **Losing these breaks federation.**                                                                                                     |
| `data/locations.json`            | Where each post was written, keyed by permalink. It is never in `content/`, so a public repository never holds it (decision-29). Mode `0600`.                                                  |
| `data/kept-properties.json`      | The Micropub properties a post was sent that the site does not understand, such as an `itinerary`, keyed by permalink (decision-27). Mode `0600`.                                              |
| `data/comment-salt`              | The salt of the hashes kept of commenters' IP addresses. Mode `0600`.                                                                                                                          |
| `data/comments/{name}.json`      | The emails of one post's commenters, whether each asked to hear about replies, and the salted hashes of their IP addresses, keyed by comment id. Mode `0600`.                                  |
| `data/akismet.json`              | The Akismet key, and the last `verify-key` result for it. Mode `0600`.                                                                                                                         |
| `data/mail.json`                 | The mail credential: a Brevo API key, an SMTP connection, or both. Mode `0600`.                                                                                                                |
| `data/gemini/cert.pem`           | The site's self-signed Gemini certificate. Gemini clients pin it on their first visit. See [The Gemini certificate](configuration.md#the-gemini-certificate).                                  |
| `data/gemini/key.pem`            | The private key of that certificate. Mode `0600`, in a folder of mode `0700`.                                                                                                                  |
| `data/notification-secret`       | The secret that signs the one-click links in a notification. Mode `0600`. Losing it breaks every link already sent, and nothing else.                                                          |
| `data/comment-optouts.json`      | The addresses that have unsubscribed from reply notices. Mode `0600`.                                                                                                                          |
| `data/indieauth-tokens.json`     | A SHA-256 hash of each IndieAuth access and refresh token, with its user, app, scopes and expiry (decision-24). Mode `0600`.                                                                   |
| `data/following.json`            | The last subscription list fetched for `/.well-known/following.opml`, with when it was fetched and the last error. Losing it fetches the list again.                                           |
| `data/blogroll.json`             | The same for the blogroll at `/.well-known/recommendations.opml`. Losing it fetches the list again.                                                                                            |
| `data/notification-digests.json` | When each user was last sent a digest of each notice, and when the daily digest last ran. Mode `0600`. Losing it can send an hourly digest early and a daily one a day late, and nothing else. |
| `data/notification-log.json`     | Likes, quotes, followers and other notices not yet sent in someone's hourly or daily digest. Mode `0600`. See [Comments](comments.md).                                                         |
| `data/plugins/<package name>/`   | Each plugin's private folder. Its secret settings are in `secrets.json`, mode `0600`. The plugin decides what else goes there.                                                                 |
| `data/plugin-changes.json`       | Who added, updated and removed which plugin on Admin > Plugins, and when. Mode `0600`.                                                                                                         |
| `data/follower-history.jsonl`    | One line for each follow and unfollow: when, which user, and the site's follower count after it. The dashboard's Followers card is drawn from it.                                              |
| `data/jobs.json`                 | The admin jobs: each one's state, progress and result, with the newest five ended jobs of each name. See [Admin jobs](configuration.md#admin-jobs).                                            |
| `data/queue.sqlite`              | Deliveries, inbox activities and retries still waiting. Mode `0600`. See [The message queue](federation.md#the-message-queue).                                                                 |
| `data/webmention-checks.json`    | The webmentions and pingbacks accepted and not yet checked. Mode `0600`. See [Webmentions](webmentions.md).                                                                                    |
| `data/autosave/{user id}/`       | Each user's editor forms not saved yet, one file for each document. Mode `0600`. See [Autosaved copies](admin.md#autosaved-copies).                                                            |
| `data/writing/{user id}.json`    | The words each user wrote on each day, for writing goals. Mode `0600`. See [Writing goals](writing-goals.md#where-the-counts-are-kept).                                                        |

[Personal data](personal-data.md) lists the files that hold readers' data, and
how long each is kept.

Each file under `data/` has a declared class (decision-55). Core files are
declared in `packages/cms/src/files/data-files.ts`, and each settings namespace
declares its own file.

| Class       | Files                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| kept        | The site cannot be rebuilt without it: every file in the table above apart from those below, `dev-mode.json`, `dev-mode.jsonl`, each plugin's `settings.json`, each plugin file the plugin declares `kept`, and every file but `secrets.json` in the folder of a plugin that is not loaded. See **Data files** in [Writing a plugin](plugins.md#writing-a-plugin).                         |
| credential  | Typed in again from another service: `mail.json`, `akismet.json` and each plugin's `secrets.json`.                                                                                                                                                                                                                                                                                         |
| rebuildable | Made again, fetched again or reset to a default: `geekity.db` with its `-wal` and `-shm`, `images/`, `share-cards/`, `avatars/`, `fonts/`, `maintenance.json`, `notification-digests.json`, `following.json`, `blogroll.json`, `indieauth-activity.json`, `mcp-activity.json`, `micropub-media.json`, and each plugin file the plugin declares `rebuildable`.                              |
| pending     | Work not done yet, tied to this host: `queue.sqlite` with its `-wal` and `-shm`, `webmention-checks.json`, `notification-log.json` and `autosave/`.                                                                                                                                                                                                                                        |
| scratch     | Left by a write or a lock in flight: the `<file>.<pid>-<n>.tmp` files of atomic writes, the `*.lock` files with their `.lock.takeover`, under `data/` and under `content/_data/`. Also `exports/`, for site exports written inside `data/`, and what `geekity import` leaves while it runs or after `--replace`: `.geekity-import`, `.geekity-importing/` and `.geekity-before-import-*/`. |

`geekity export` follows these classes: it exports `kept` files, and
`credential` files only when asked. See [Exporting a site](cli.md#exporting-a-site).

You may delete five things under `data/` while the site is stopped. Do not
delete anything else in either directory.

| Path                | What it is                                                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data/geekity.db`   | The SQLite cache, with its `-wal` and `-shm`. `geekity rebuild` deletes and rebuilds it.                                                                                                                                  |
| `data/images/`      | Image variants derived from `content/uploads/` (decision-10), with their `image.json` sidecars. Delete it with `rm -r`.                                                                                                   |
| `data/share-cards/` | The share cards drawn for posts (decision-70). Delete it with `rm -r`. The server draws each card again the next time it is requested.                                                                                    |
| `data/avatars/`     | Remote avatars served from `/_geekity/avatars/` (TASK-134). The server fetches and shrinks them, so a visitor's browser never contacts the server that hosts them. Delete it with `rm -r`. The server fetches them again. |
| `data/fonts/`       | The Google Fonts the site hosts (decision-61). Delete it with `rm -r`. Pages use the theme's system fonts until a `fetch-font` job downloads the files again.                                                             |

The next boot builds the database from the files with no manual step. A request
for a missing image variant derives it and serves it. `geekity rebuild` rebuilds
the database on demand. **Tools > Content index** in the admin rebuilds it
[without stopping the site](#rebuilding-the-index-from-the-admin). The images
have no command. Run `rm -r data/images`.

### What is in the database, and what a rebuild costs

Every table holds data that is either read back from the files or safe to lose.

| Table                                               | Where it comes back from                                                                |
| --------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `documents`, `document_tags`, `document_categories` | The boot scan of `content/`.                                                            |
| `followers`, `ap_inbox`                             | `content/_data/federation/`, emptied and read back on every boot.                       |
| `comments`                                          | `content/_data/comments/`, emptied and read back on every boot.                         |
| `sessions`                                          | Nothing. Every signed-in user is signed out.                                            |
| `ap_deliveries`                                     | Nothing. The federation screen shows its posts with "Nothing recorded."                 |
| `ap_relays`                                         | The relay list in `site.json`. The next server start sends each relay a fresh `Follow`. |
| `password_resets`                                   | Nothing. Every password reset link stops working.                                       |
| `spent_tokens`                                      | Nothing. A one-click link that was already used works again.                            |
| `cms_state`                                         | Nothing. The scheduler's watermark and its first run.                                   |
| `gemini_traffic`                                    | Nothing. The Gemini traffic card counts from zero again.                                |
| `migrations`, `admin_migrations`                    | The package. They record which schema versions have run.                                |

A rebuild loses four things:

- **Logins.** Every signed-in user has to sign in again. The accounts are in
  `data/users.json`, and a rebuild does not touch them.
- **Whether a one-click link was used.** The server signs these links and does
  not store them, so they keep working. A rebuild forgets only which links were
  already used. Every action they perform is idempotent, so at worst a
  moderation link works a second time. The server does store password reset
  links, and those stop working.
- **Relay handshakes.** When the server starts, it follows every relay in the
  settings that the database has no record of. CLI commands do not. A rebuild
  therefore sends every listed relay a new `Follow` at the next start, and loses
  the reason a relay gave for its last rejection. A relay that refuses the site
  gets a new request after each rebuild.
- **A scheduled post that came due while the site was down.** The scheduler
  treats a missing watermark as "start from here". Without that rule, a rebuilt
  database would re-announce the whole archive to every follower. Such a post is
  public on the next boot, but the server delivers no `Create` for it. If it
  should have gone out, resend it from `/admin/federation`.

The file-first design (decision-9) gives up one more thing. If a post's **file
is gone entirely**, the server can no longer withdraw it from followers'
timelines, because the permalink a `Delete` names was in the file. Trashing a
post in the admin keeps the file under `_trash/`, so the normal way to
unpublish a post still sends the `Delete`. Deleting it from the trash
permanently removes the file. A `Delete` that is already queued is still sent,
but it cannot be sent again. See [The trash](admin.md#the-trash).

### A database this version will not open

The server refuses to boot in two cases. In both, the error names the file and
says what to do.

- **Written by a newer `@geekity/cms`.** Its migration ledger records a schema
  version this package does not ship. Usually the fix is to upgrade the package
  again. If the newer version was a mistake, `geekity rebuild` deletes the
  database.
- **Damaged.** SQLite cannot open it. Run `geekity rebuild`.

The server deletes and rebuilds without asking in one case: a database _older_
than the oldest migration the package still ships. No migration path exists
from it, and it holds only data read from the files.

## The content index

The Markdown files are the source of truth. SQLite is an index derived from
them, so you can delete `data/geekity.db` and the next boot rebuilds it. The two
federation indexes work the same way.
`content/_data/federation/{username}/followers.json` and
`content/_data/federation/inbox/{yyyy}-{mm}.jsonl` are the source. The server
empties the `followers` and `ap_inbox` tables and reads them back from those
files on every boot.

`createCms` opens the database in `dataDir`, creating the directory, and applies
the migrations the package ships. Migrations are versioned and recorded, so
applying them again does nothing.

```ts
const cms = createCms({ dataDir: 'data' });

cms.store.upsert(parseDocument(source, { path: 'posts/2026-09-02-hello.md' }));

cms.store.getByPermalink('/2026/09/hello/'); // the same Document back
cms.store.listPosts({ limit: 10, offset: 0 }); // published, newest first
cms.store.listByTag('eleventy', { type: 'post' });
cms.store.listByCategory('general'); // the second taxonomy, same shape
cms.store.listAll({ draft: true }); // the admin's view
cms.store.counts(); // { total, posts, pages, wiki, drafts, scheduled, trashed }
```

A row converts back to the `Document` it came from. Optional fields stay absent
and do not become `undefined`. `extra` is stored as JSON, so any value JSON can
hold survives.

The index follows these rules:

- **Dates.** The index keeps `date` as the file has it, with its
  offset. Listings sort on a second column that holds the same instant in UTC.
  So `2026-06-01T09:00:00-05:00` sorts after `2026-06-01T12:00:00Z`. A document
  with no date sorts last. Ties sort by path, descending.
- **Trash.** A document under a `_trash/` directory is trashed. The flag comes
  from the path, not the front matter. To trash or restore a file, move it into
  or out of `_trash/`. `listPosts`, `listByTag` and `listByCategory` exclude
  drafts and trash. `listAll` shows drafts and hides trash, unless you pass
  `{ trashed: true }`.
- **Scheduling.** A non-draft document whose `date` has not arrived is not
  public yet, so every listing above excludes it. `listAll` shows it, and
  `{ scheduled: true }` shows only those documents. The index reads the clock
  through `store.now()`. `createCms` sets it from the `now` config option. The
  listings, the permalink and the scheduler all use this one clock, so they
  cannot disagree. The same clock stamps the operational records and the
  activities the site sends.
- **Permalinks** are unique and indexed. If you index a second document at a
  URL another file already uses, the store throws `DuplicatePermalinkError`,
  which names both paths.

## Keeping the index in step

Before it listens, `serve()` scans `contentDir`. It indexes every Markdown file
under `posts/`, `pages/` and `wiki/` and drops index rows whose file is gone. After that,
a watcher keeps the index and the files in step. The index never serves a
document that differs from its file. An edit on disk reaches the live site in
about a second, with no restart. `cms.sync()` runs the same scan once, for
one-shot commands.

```ts
const result = await cms.sync();
// { scanned, created, updated, removed, unchanged, failed }
```

A scan parses every `.md` and `.markdown` file under a `posts/`, `pages/` or
`wiki/` directory. It writes each file whose hash differs from the indexed row, and
drops rows whose file is gone. The watcher does the same for one path at a
time. It debounces changes by 100 ms, so a burst of writes causes one re-parse.

- **What is a document.** Only Markdown under `posts/`, `pages/` and `wiki/`.
  The scan skips uploads, `posts.json`, `README.md` at the top level and every other
  file.
- **Underscore directories.** Eleventy ignores them, and so does the scan, with
  one exception. `_trash/` still holds documents. They stay indexed as trashed
  and out of every public listing, so the admin can restore them. The scan
  never indexes `_data/`, at any depth. `_data/site.json` holds the settings,
  and `_data/federation/` holds the followers and the inbox log. A theme and an
  Eleventy build read these as data, not as documents.
- **No-op writes.** A file rewritten with the same content has the same hash.
  The scan writes nothing to the index and emits no event. An admin save writes
  the file and updates the index itself, so it costs one index write, not two.
- **A file that does not parse** is logged and skipped. Its old row stays.
  Neither the scan nor the watcher stops.
- **Renames.** Trashing and restoring are renames. A rename briefly leaves two
  rows with one permalink. The row whose file is gone is dropped. The watcher
  reports a file that changes path but keeps its permalink as one `updated`
  event for the new path, with the old document as `previous`, not as a
  `deleted` and a `created`. A federated post therefore keeps its object id,
  and followers get at most an `Update`. Before the watcher drops the row of
  a file that is gone, it reads every document on disk that is not indexed
  yet. A moved file therefore takes the row over, however late the watcher
  reports its new path.

Each change emits an event that a site can act on. See
[Hooks](plugins.md#hooks).

To scan on boot and then stop, set `watch: false` (or `GEEKITY_WATCH=false`).
Use it on a host where the content cannot change while the process runs.
`geekity sync` sets it for you.

### Rebuilding the index from the admin

A scan skips a row when its hash matches the file. That rule fails when the
index and the files no longer match. For example:

- Content was edited over ssh while the site was down.
- A `git pull` ran that the watcher did not see.
- The database was restored from a backup older than the content.

**Tools > Content index** in the admin fixes this. It shows the documents,
followers, inbox activities and comments the index holds. One button empties
the index and reads every file again while the site runs.

The button has a confirm step. Between the emptying and the end of the scan,
the site answers 404 for documents whose files are fine. On a small site this
takes well under a second. On a large one it takes longer, and the site serves
requests the whole time. The server refuses a second rebuild while one is
running.

This rebuild deletes nothing and replaces no connection, so it costs much less
than `geekity rebuild`:

- You stay signed in.
- The delivery log, the relay handshakes and the scheduler's watermark are
  kept.
- A post that comes due during the rebuild is still announced.

It also notifies no one. Every change a scan makes carries `origin: 'scan'`.
Delivery, webmentions and feed pings all ignore those changes. No follower,
linked page or feed server hears about a post that was only re-indexed.

Use `geekity rebuild` at the command line for one case: a database this version
refuses to open. In that case no site is running, so the admin button is not
available. See
[Starting the database again](cli.md#starting-the-database-again) and
[A database this version will not open](#a-database-this-version-will-not-open).

## Dates and the timezone setting

Every date the CMS writes into a file is a UTC instant ending in `Z`. That
covers `date`, `updated` and `activitypub.published`. The `timezone` setting is
not stored with the date. The CMS uses it to display and read instants.

The setting applies in three places:

- **The editor** shows a stored instant as wall-clock time in the site's zone,
  and names the zone under the field (`Wall-clock time in America/Chicago
(CDT). Stored as UTC.`). It reads what you type in the same zone. In a site
  set to `America/Chicago`, type `2026-09-04 09:00` and the file gets
  `date: '2026-09-04T14:00:00Z'`. A value with its own offset, such as
  `2026-09-04T09:00:00+02:00`, already names an instant, and the editor keeps
  that instant.
- **The theme's `date` filter** renders `readable`, `html` and `year` in the
  site's zone. `iso` stays the UTC instant, because a `<time datetime>` and a
  feed need the instant. A change to the setting shows on every page at the
  next request. No file changes and no rebuild runs.
- **A new post's filename day and its `/{yyyy}/{mm}/` permalink** come from the
  calendar day in the site's zone at that instant. A post published at 00:30 on
  1 October in Berlin is filed under October, not under 30 September, the day
  it still was in UTC.

A later change to the setting never moves a URL. The CMS writes the permalink
into every file it saves. The day a post is filed under is the day in its
filename. The CMS sets that day once, when it writes the file, and the setting
does not change it.

Files written by hand keep working. The CMS reads a `date` with an offset, or
one that YAML parses as a timestamp, as the instant it names. It sorts and
schedules the post by that instant. It rewrites the date as UTC the next time
the CMS saves that file. A scan never rewrites it, and neither does the
federation's `activitypub.published` stamp, which adds one line to the file. A hand-written file with no
`permalink` still resolves to the URL Eleventy gives it, which Eleventy builds
from the date as the file writes it.

Feeds, the sitemap and the ActivityStreams objects emit instants, so the
setting does not affect them. A scheduled post publishes at its instant in every
zone setting.

## Scheduling

A post whose `date` is in the future is saved now and published at that date,
as in WordPress. Save it with Publish. The editor answers `Scheduled: {title}`
and shows when it goes out, in the site's `timezone` setting.

Until that date, the post is not public:

- It is not on the home page or any archive.
- It is not in any of the three feeds or the ActivityPub outbox.
- Its permalink returns 404 in every representation.
- No follower has been notified.

At that date, the running server publishes the post with no restart and no
build. The same delivery as a live publish sends the `Create` and pings the
notify server.

There is no `scheduled` key and no stored state. A scheduled post is an
ordinary published post whose date has not arrived. Every query checks the date
against the clock. As a result:

- Changing the date changes the publication time.
- Ticking Draft cancels the publication.
- Moving the date of a published post into the future withdraws it and sends
  the followers a `Delete`, the same as marking it a draft.

If a post's date passes while the server is down, the post is public as soon as
the next boot finishes its scan, and that boot federates it once. The CMS
records how far through the calendar it has published. A restart never
announces the same post twice, and a deleted database never announces the
archive.

The admin lists scheduled posts under their own Scheduled filter, with a
Scheduled status beside each one. The public permalink returns 404 for a
signed-in admin too.

Why: the public site has no session, on purpose. Every response it gives is
cacheable. A URL that answered differently for one viewer would be cached and
served to everyone else.

To see a scheduled post, use the editor's Preview button. It renders the post
through the theme's own layout at an admin URL.

## Unlisted posts

An unlisted post is published at its URL and left off every list. To make a
post unlisted, do one of these:

- Choose Unlisted in the editor's Visibility field.
- Send `visibility=unlisted` from a Micropub app.
- Write it into the front matter:

```yaml
visibility: unlisted
```

A post with no `visibility` key is public. When you choose Public again, the
editor removes the key. The site has no private posts.

Any other value, such as a hand-typed `visibility: private`, hides the post the
same way `draft: true` does:

- Its URL answers 404 to every visitor who is not signed in.
- It is on no list.
- If followers already have the post, the server withdraws it with a `Delete`.

The editor shows the value as stored and marks the post Hidden in the list. It
keeps the value through a save until you choose Public or Unlisted.

The same rules apply to pages.

| Where                                                                      | An unlisted post                                                                                                                                                       |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Its permalink, in every representation                                     | 200, with `X-Robots-Tag: noindex`. The default theme also prints `<meta name="robots" content="noindex">`.                                                             |
| The home page, tag, category and author archives, the `archive: true` page | Absent, and not counted in a pager or a tag count.                                                                                                                     |
| Previous and next links under other posts, a front page's `newestPosts`    | Absent.                                                                                                                                                                |
| Every RSS, Atom and JSON feed, and the site-wide comments feed             | Absent. Saving one pings no notify server. An unlisted reply post shown in a thread is still in that thread's comments feeds.                                          |
| The sitemap, search (HTML and JSON) and `llms.txt`                         | Absent.                                                                                                                                                                |
| IndexNow                                                                   | Not submitted. A public post that becomes unlisted is submitted once, so a search engine reads the `noindex`.                                                          |
| The ActivityPub outbox and featured collection                             | Absent.                                                                                                                                                                |
| Followers                                                                  | Get the `Create` and every `Update`, or a repost's `Announce`, addressed `to` the followers with Public in `cc`, which Mastodon shows as unlisted. Relays get nothing. |
| Webmentions                                                                | Sent as for any post, because the page is public.                                                                                                                      |

When a published post changes between public and unlisted, the server sends
its followers an `Update` with the new addressing.

In code, `isServed(document)` says whether the site serves a document at its
URL. `isListed(document)` says whether the site also lists it. The index
applies the same two rules in SQL. An Eleventy build with the example config
also reads the key. An unlisted post gets its page and `noindex`, and is in no
collection. An unrecognized value builds no page. See
[Building the same content with Eleventy](eleventy.md).

## Reviews

A review is a post about one item: a book, a movie, a TV show, an album, a
place, or anything else. Its body is the review. Its title is optional. Two
front matter keys make it one, under the names the microformats2 h-review
uses:

- `item` is what it reviews. `kind` is `book`, `movie`, `tv`, `album`,
  `place` or `other`, and `name` is required.
- `rating` is a whole number from 1 to 5, where 5 is best. It is optional.

Every kind has the same shape, so reviews can be listed by kind and sorted by
rating. Each kind uses these fields:

| Kind                     | Fields                                                                                                          |
| ------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `book`, `movie`, `album` | `by` (author, director or artist), `year`, `uid`, `url`, `photo`, `date`                                        |
| `tv`                     | the same, with `by` as the network, plus `season` and `episode`                                                 |
| `place`                  | `category`, `street-address`, `locality`, `region`, `country-name`, `url` (its website), `uid`, `photo`, `date` |
| `other`                  | `category`, `by`, `uid`, `url`, `photo`                                                                         |

`uid` is the item's canonical address: its page on TMDb, IMDb or MusicBrainz
(a release group), or its own website. A book or a paper can use `isbn:…` or
`doi:…` instead. Other prefixes, such as `imdb:`, are refused. `photo` is the
item's picture (a cover, a poster, album art) with an optional `alt`. It is not
a photo on the post. `date` is the day you finished, watched, listened to or
visited it. `category` is what a place or an other is, in your own word, such
as `Coffee shop` or `App`.

A book:

```yaml
rating: 5
item:
  kind: book
  name: Piranesi
  by: Susanna Clarke
  year: 2020
  uid: isbn:9781635575637
  photo:
    url: /uploads/2026/11/piranesi.jpg
    alt: The cover of Piranesi
  date: '2026-11-09'
```

A movie:

```yaml
rating: 4
item:
  kind: movie
  name: 'Dune: Part Two'
  by: Denis Villeneuve
  year: 2024
  uid: https://www.themoviedb.org/movie/693134
  date: '2026-10-18'
```

One episode of a TV show. Leave out `season` and `episode` to review the whole
show:

```yaml
item:
  kind: tv
  name: Severance
  by: Apple TV+
  year: 2022
  uid: https://www.themoviedb.org/tv/95396
  season: 2
  episode: 3
  date: '2026-10-12'
```

An album:

```yaml
rating: 5
item:
  kind: album
  name: In Rainbows
  by: Radiohead
  year: 2007
  uid: https://musicbrainz.org/release-group/6e335887-60ba-38f0-95af-fae7774336bf
```

A place. Its own `photo` entries are your photos, the meal or the room, and
show as a photo post's do:

```yaml
rating: 4
item:
  kind: place
  name: Blue Door Coffee
  category: Coffee shop
  street-address: 1234 Wealthy St SE
  locality: Grand Rapids
  region: MI
  country-name: USA
  url: https://bluedoor.coffee
  date: '2026-10-14'
photo:
  - url: /uploads/2026/10/flat-white.jpg
    alt: A flat white on a blue table
```

Anything else:

```yaml
rating: 3
item:
  kind: other
  name: Tot
  category: App
  by: The Iconfactory
  url: https://tot.rocks
```

The page shows the item's picture beside its details, then the rating as stars
and as words, such as "Rated 4 out of 5". A review without a rating shows no
stars. The feeds and the fediverse copy say the same in plain text and carry
the picture. The editor's Review group fills in these keys, and a Micropub app
can send them as an `h-review`. See [Micropub](micropub.md).

## Cited pages, copies and alt text

A post's file holds everything its page shows about what it cites, where its
copies are, and what its photos show (decision-69). An Eleventy build of
`content/` renders all three from the post alone, and you can write any of
them by hand.

### Cited pages

`in-reply-to`, `like-of`, `repost-of` and `bookmark-of` each name one page the
post cites. The value is the page's URL, or a map of the page:

```yaml
like-of:
  url: https://source.scripting.com/
  name: The source namespace
  author: Dave Winer
  site: Scripting News
  published: 2022-05-03T14:00:00Z
  text: A namespace for RSS that carries Markdown and more.
```

| Field       | What it holds                                                                                                                                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`       | The cited page. Required, an `http` or `https` URL. A map without one cites nothing.                                                                                                                                                        |
| `name`      | The page's title.                                                                                                                                                                                                                           |
| `author`    | Who wrote it: a name, or a map of `name`, `url`, `handle` (a fediverse account, `user@host`) and `photo` (an address, or a map with `url`). The page prints an author only when it has a `name`.                                            |
| `site`      | The site it is on, printed when there is no author.                                                                                                                                                                                         |
| `published` | When it was published, an ISO 8601 date.                                                                                                                                                                                                    |
| `text`      | A short excerpt of what it says. A reply and a repost quote it.                                                                                                                                                                             |
| `photo`     | Its picture: `url` (a web address, or a path on this site such as `/uploads/cited/…`), `alt`, and optional `width`, `height`, `kind` (`photo` when the page is the picture, else `thumbnail`) and `video` (`true` for a video's thumbnail). |
| `feed`      | The feed the page is published in: `url` and `title`. The RSS.chat reply feed reads it.                                                                                                                                                     |
| `start`     | When a cited event starts. An RSVP prints it after the event's name.                                                                                                                                                                        |
| `location`  | Where a cited event is.                                                                                                                                                                                                                     |
| `original`  | The post that `url` is a silo copy of, when that post lists the copy as its own. A reply then cites the original and links the copy as well.                                                                                                |

The CMS keeps a field it does not know when it saves the post. A map that holds
only `url` is written back as the bare URL.

When a post cites a page by its bare URL, the CMS fetches the page after the
save and writes what it read into the post as that map. It fetches only for a
citation that holds nothing but the URL, and it never changes a field that the
file already has. So a map you write is never fetched or overwritten. Writing
the map does not change `updated`. A copy of the page's picture goes under
`content/uploads/cited/` and is deleted when no post's map names it.

A post saved before the CMS kept YouTube's large still holds the 480 × 360
thumbnail. Each time the site starts, the CMS looks for a cited video whose
`photo` is a copy under `/uploads/cited/` at 480 × 360 and asks YouTube for the
1280 × 720 still. When YouTube has it, the CMS copies it and changes the
`photo` map's `url`, `width` and `height`, and keeps `alt` and the other keys.
The small copy is deleted once no post names it. When YouTube has no large
still, the post stays as it is, and the CMS asks again at the next start.

Two posts that cite the same page each hold their own copy of what it says.

The post editor shows these fields under each cited address: the page's
title, an excerpt, the author's name and page, and a picture with its alt
text. When you enter or paste an address, the editor reads the page and fills
the fields that are still empty. It never replaces a field you typed in. If the
page cannot be read, for example because it is behind a bot challenge, the
editor says so and leaves the fields empty for you to fill in before you
publish. A save writes the fields into the map. A field you empty is removed
from the map, and fields the editor does not show are kept. When you change
the address, the fields that described the old page are cleared.

### Syndication copies

`syndication` lists the post's copies on other sites, under the microformats2
and Micropub name:

```yaml
syndication:
  - https://mastodon.social/@ada/113000000000000000
  - https://news.indieweb.org/en/example.com/2026/09/hello-world/
```

When a syndication target answers with the address of a copy, the CMS adds it
to the list, again without changing `updated`. It removes that copy when you
deselect the target. Addresses you write by hand stay. The theme prints each
copy after the post's dates as **Also on**, with a `u-syndication` link. See
[Syndication targets](webmentions.md#syndication-targets).

### Alt text

A `photo` entry, and an `item.photo` of a review, carries its own `alt`:

```yaml
photo:
  - url: /uploads/2026/10/flat-white.jpg
    alt: A flat white on a blue table
```

When you save a post from the editor, over Micropub or through MCP, each entry
with no `alt` gets the media library's alt text for that upload. Alt text in
the post always wins. A later change to the library's alt text does not reach
posts saved before it. An upload marked decorative in the library has no
spelling in front matter yet. Its entry stays without `alt`, and the CMS still
renders it with empty alt text from the library.

### Sites that kept these in files

Before decision-69, a site kept cited pages in
`content/_data/replyContexts.json` and syndication copies in
`content/_data/syndication.json`. The first start or `geekity sync` after the
upgrade moves both into the posts:

- It writes each cited page's context into every post that cites the page by
  its bare URL.
- It appends each post's copies from `syndication.json`, and the Micropub
  `syndication` values kept in `data/kept-properties.json`, to the post's
  `syndication` list.
- It writes the media library's alt text into each `photo` and `item.photo`
  entry that has none.
- It removes the two files and logs one line, such as
  `Moved 7 cited page contexts, 1 syndication copies and 0 alt texts into 8 posts, and removed _data/replyContexts.json and _data/syndication.json.`

The move changes no `updated` date, fetches no page and sends nothing to
followers, webmention targets or feed readers. A content git repository shows
it as one large commit. A file that cannot be read as JSON is left in place
with a warning, and the next start tries again once you repair it. The same
goes for a post the move could not write.

## The archive page

A page with `archive: true` in its front matter lists every published post
under the page's own text. Posts are grouped by the month they were published
in. The newest month is first, and the newest post is first inside each month.
The archive page has no pagination, because its purpose is to find one post,
not to read a listing. Drafts and posts whose date has not arrived are absent,
as everywhere else.

The default theme renders it from `partials/archive.njk`. The CMS passes the
layout `archiveMonths`, which is `{ year, month, posts }` per month. The month is
already converted to the site's `timezone`, so the heading and the dates agree.
The page's Markdown lists the same posts after its own text. See
[The Markdown](public-site.md#the-markdown).
Eleventy ignores the key. A static build of the same directory publishes the
page as an ordinary page.

## The blogroll page

A page with `blogroll: true` in its front matter lists the sites on the
[blogroll](settings.md#blogroll) under the page's own text, in the order of the
OPML list. Each entry links to the blog's web address, or to its feed when the
list gives no web address. The HTML, the Markdown and the Gemini page all carry
the list. Without a blogroll address, or before its first fetch succeeds, the
page shows only its own text.

The page editor has a **Blogroll** checkbox for the key while a blogroll address
is set. Without one the checkbox is not shown, and saving the page keeps the key
as it was.

The default theme renders the list from `partials/blogroll.njk`. A plugin can
replace it on the HTML page with an element of its own. See
[Blogroll element](plugins.md#writing-a-plugin).
[`@geekity/plugin-riverwomp`](../packages/plugin-riverwomp/README.md) does this
with a live RiverWomp blogroll. Eleventy ignores the key.

## Wiki pages

A wiki page is a Markdown file under `content/wiki/` (decision-66). Wiki pages
are linked notes. They have no date, tags or categories, and readers reach them
through their links and the wiki index, not through the feeds or the archives.

```markdown
---
title: Garden tools
description: What is in the shed, and what each tool is for.
---

A spade, a fork and a hoe. The hoe is for [[Weeding]].
```

The URL comes from the wiki base and the file name. With the default base,
`content/wiki/garden-tools.md` is served at `/wiki/garden-tools/`. The file
name is slugified first, so `content/wiki/Garden Tools.md` is at the same URL.
The URL is not stored in the file. When you change the wiki base on
**Settings > Permalinks**, every wiki page moves at once, and the old URLs
answer 301. See [The archive bases](settings.md#the-archive-bases).

A wiki page does not read these front matter keys: `permalink`, `date`, `tags`,
`categories` and `in-reply-to`. If a file has any of them, the scan logs a
warning that names them, and the next save in the admin drops them. The other
keys work as they do on a page, including `description`, `lang`, `updated`,
`draft`, `visibility` and `comments`. A wiki page also reads `aliases`. See
[Aliases](#aliases).

The CMS refuses to save a post or a page with a permalink under the wiki base,
and the refusal names the base.

### Aliases

A wiki page can list other names for itself under `aliases` (decision-67). A
`[[Name]]` link to any of them reaches the page:

```markdown
---
title: Gabe Newport
aliases:
  - Gabe
  - The Captain
---

The captain of the _Marigold_.
```

Each alias claims the path its slug names under the wiki base. With the default
base, `/wiki/gabe/` and `/wiki/the-captain/` answer 301 to
`/wiki/gabe-newport/`, and their `index.md`, `index.gmi` and `index.json`
answer 301 to the page's own. The paths are worked out when the file is read,
as the page's URL is, so a change of wiki base moves the aliases too. One alias
may be a bare string, `aliases: Gabe`.

`[[Gabe]]` still renders as a link to `/wiki/gabe/`, and a visitor who follows
it takes one redirect. The stored HTML does not depend on which aliases exist.
See [Wiki links](#wiki-links).

These rules decide what an alias does:

- Only a published, served wiki page answers at its aliases. The aliases of a
  draft or of a page in the trash answer 404.
- A published wiki page whose own slug is an alias slug is served at that path
  instead of the redirect.
- A link through an alias counts as a backlink of the page.
- An alias whose slug is the page's own slug, or repeats another alias's slug,
  is dropped when the page is saved.
- The admin and the MCP wiki tools refuse to save an alias whose slug another
  wiki page outside the trash already holds, as its slug or as one of its
  aliases. The refusal names that page. A file edited by hand is not checked.
  If two published pages claim one alias path, the one updated most recently
  gets it.

On a post or a page, `aliases` is an ordinary unmodelled key and does nothing.

The wiki editor lists the documents that name a page or one of its aliases
without linking to it, and can link the first mention in each. See
[Unlinked mentions](admin.md#unlinked-mentions).

A published wiki page is on these parts of the site:

| Where                                                   | A wiki page                                                                                   |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Its URL                                                 | The theme's `layouts/wiki.njk`, and the `.md`, `.gmi` and `.json` representations.            |
| The wiki index at `/{wikiBase}/`                        | Listed A to Z by title. See [The wiki index](#the-wiki-index).                                |
| Search                                                  | Listed, with the kicker Wiki.                                                                 |
| The sitemap and `llms.txt`                              | Listed. `llms.txt` lists wiki pages under a `## Wiki` heading.                                |
| Backlinks                                               | Listed under every document it links to. Its own page lists the documents that link to it.    |
| Export                                                  | Included, as `content/wiki/`.                                                                 |
| The home page, the archives and previous and next links | Absent.                                                                                       |
| Every feed                                              | Absent.                                                                                       |
| ActivityPub                                             | Absent. A wiki page is never delivered to followers and is not in the outbox.                 |
| The comment form                                        | Closed unless the front matter says `comments: true`. No Discussion setting opens wiki pages. |

A draft wiki page answers 404 to visitors and a wiki page in the trash answers
410, as other documents do. A signed-in user sees a draft at its URL, as for a
draft post. An unlisted wiki page is served at its URL with `noindex`,
and is absent from the wiki index, search, the sitemap and `llms.txt`.

### The wiki index

`/{wikiBase}/` lists every published, listed wiki page on one page, sorted by
title. Each letter has its own heading, with the pages whose titles start with
it listed under it:

- The sort ignores case and accents. `Éclairs` is under E.
- A title that starts with a digit or a symbol is under `#`, which comes
  first.
- An untitled page is listed by its label. See [Titles](#titles).

The index has no pagination and no feed. `/{wikiBase}/page/2/` and
`/{wikiBase}/feed/` answer 404, and `/{wikiBase}/page/` is the wiki page whose
file is `page.md`. The index has `.md`, `.gmi` and `.json` representations. The
JSON is a list of the pages, in the same order. The sitemap lists the index,
dated by its newest page.

While no published wiki page exists, the index answers 404, as an empty tag
archive does. After a change of wiki base, the old base's index answers 301 to
the new one.

### Creating a missing page

A visitor who follows a link to a wiki page that does not exist gets the
theme's 404. A signed-in user gets the same 404 with a **Create {title}**
button. The button opens the wiki editor at
`/admin/wiki/new?slug={slug}&title={title}`, with the slug filled in and a
title made from it: `potting-shed` becomes "Potting shed". The page is sent
with `Cache-Control: private, no-store`, so no cache serves the button to a
visitor. The Markdown and Gemini 404s have no button.

## Wiki links

Write `[[Title]]` in a post, a page or a wiki page to link to the wiki page of
that name. The CMS turns the brackets into a link when it renders the
body:

| You write                                | The link goes to                  | The link text |
| ---------------------------------------- | --------------------------------- | ------------- |
| `[[Garden tools]]`                       | `/wiki/garden-tools/`             | Garden tools  |
| `[[Garden tools\|the tools]]`            | `/wiki/garden-tools/`             | the tools     |
| `[[Garden tools#In the shed]]`           | `/wiki/garden-tools/#in-the-shed` | Garden tools  |
| `[[Garden tools#In the shed\|the shed]]` | `/wiki/garden-tools/#in-the-shed` | the shed      |

The HTML is an ordinary link with the class `wiki-link`:

```html
<a class="wiki-link" href="/wiki/garden-tools/">Garden tools</a>
```

The target is slugified as a title is, and the slug names the wiki page's file.
`[[Garden Tools]]`, `[[garden tools]]` and `[[Garden tools!]]` all link to
`content/wiki/garden-tools.md`. A link names the file, not the title, so if
that file's title is "Tools in the shed", `[[Tools in the shed]]` does not
reach it. The part after `#` is slugified as heading ids are, so it matches the
`id` of that heading on the page.

These rules decide what is a link:

- The link text is plain text. `[[Garden tools|*the* tools]]` shows the
  asterisks.
- A target that slugifies to nothing stays as written. `[[!!]]` and
  `[[#Heading]]` are not links. A link to a heading on the same page is an
  ordinary Markdown link.
- A link cannot cross a line break or contain `[` or `]`.
- Code spans and code blocks are left alone, so `` `[[Garden tools]]` `` shows
  the brackets. Outside code, write `\[[Garden tools]]` to show them.
- Comments do not render wiki links. A comment shows the brackets as written.

A link is written whether or not its target exists. A link to a missing page
answers 404 until someone writes the page, and a signed-in user gets a button
that creates it. See [Creating a missing page](#creating-a-missing-page). The
admin editor marks a link whose target has no wiki page. See
[Wiki links in the editor](admin.md#wiki-links-in-the-editor).

The file keeps the `[[ ]]`. The CMS renders the link into the HTML it stores
when it indexes the file, so the feeds, ActivityPub, excerpts and backlinks all
get the real link. The `.md` representation gets an ordinary Markdown link,
`[Garden tools](/wiki/garden-tools/index.md)`, which keeps the site path
`/wiki/garden-tools/` when the page does not exist. The `.gmi` representation
writes the link as a numbered link line after the paragraph.

When the wiki base changes, the site renders every document that has a wiki
link again, so each link moves with the base. The re-render is a scan change,
so no follower is sent an `Update`.

An Eleventy build of the same content does not render wiki links. See
[Building the same content with Eleventy](eleventy.md).
