/**
 * An Eleventy 3 config that builds a Geekity content directory.
 *
 * Copy this to `eleventy.config.js` in the root of your site and run
 * `npx @11ty/eleventy`. The same `content/` directory that the CMS serves
 * becomes a static site at the same URLs, which is the promise this file
 * exists to keep: nothing here is Geekity-specific magic, only the rules the
 * CMS follows written out in Eleventy's own terms.
 *
 * 1. `draft: true` hides a document.
 * 2. A `date` in the future holds a post back until it arrives.
 * 3. A document with no `permalink` gets the CMS default:
 *    `/{yyyy}/{mm}/{slug}/` for posts, `/{slug}/` for pages.
 * 4. `content/uploads/` is copied through to `/uploads/`.
 * 5. `content/_trash/` is not built.
 * 6. `categories`, the CMS's second taxonomy, becomes `collections.categories`.
 * 7. The site's named menus become `collections.menus`.
 * 8. A `date` filter that reads a UTC instant through `site.timezone` and
 *    writes it in the site's locale, and a `plural` filter for counts.
 * 9. `content/_data/federation/` — each user's followers and the inbox log — is data.
 * 10. The Reading choice: `homepage` puts a page at `/` and `postsPage` puts
 *     the listing on a page of its own.
 * 11. A `conversation` filter that builds a post's replies, likes, boosts and
 *     mentions out of that log — and the approved comments and webmentions
 *     from `content/_data/comments/` alongside them — sanitised and nested,
 *     with a placeholder for a hidden comment a visible reply answers, in the
 *     shape the CMS hands its own theme.
 * 12. `soloAuthor`: the user `author` in `site.json` names, read out of
 *     `data/users.json`, so a footer prints their display name as the CMS
 *     does rather than their username.
 * 13. `visibility: unlisted` builds the page and leaves it out of every
 *     collection, with `noindex` set for the layout; any other value besides
 *     `public` hides the document like a draft.
 * 14. The rest of the CMS's template filters — `absoluteUrl`, `asset`, `host`
 *     and `fediverseHandle` — and `newestPosts(count)` for a front page, so
 *     the default theme's layouts and partials build, and so does a site
 *     theme's override of them.
 * 15. A wiki page under `content/wiki/` is built at `/{wikiBase}/{slug}/`,
 *     the slug being its file name, whatever its front matter says.
 * 16. What a post cites and where its copies are, read from its own front
 *     matter: `in-reply-to`, `like-of`, `repost-of` and `bookmark-of`, each a
 *     URL or a map of the cited page, become `inReplyTo`, `replyContext` and
 *     `citations`, and `syndication` becomes a list of `{ url, label }`, the
 *     context the default theme's citation partials and Published line read.
 *
 * You supply the layouts. The directory data files name them — `posts.json`
 * says `"layout": "post"`, `pages.json` says `"layout": "page"` — so
 * `content/_includes/post.njk` and `content/_includes/page.njk` need to exist.
 * They may be copies of the default theme's: put its `layouts/` and
 * `partials/` in `content/_includes/` and name `layouts/post.njk` and
 * `layouts/page.njk`. They build, but they get only the context this file
 * gives, not all of what the CMS gives them for a request: menus here are
 * `collections.menus` rather than `menus`, the conversation is the filter
 * rather than the `conversation` key, and the comment form, search, a
 * listing's pagination and the feeds (which the CMS writes in code, not from
 * a template) are not there at all. Layouts of your own read what this file
 * provides, as the package's fixtures do.
 *
 * What the CMS shows that a static build of the files leaves out:
 *
 * - A comment's own page. The CMS serves each approved comment at
 *   `/comment/{id}/` (TASK-318), a page made for answering it. A build has no
 *   server to take a comment, so it writes no such page, and a comment's
 *   `url` is its `#comment-{id}` anchor on the post, which the default theme
 *   prints on every comment.
 * - A fediverse quote the CMS shows without a moderator. This filter reads
 *   replies, likes and boosts from the inbox log. A quote a moderator approved
 *   is in the comment file, so it is built.
 * - Reply posts in a thread. The CMS threads the site's own posts that answer
 *   a post or a comment on it (TASK-300), out of its index of every post's
 *   `in-reply-to`. This filter reads the inbox log and the comment file only,
 *   so a reply post is built as a post of its own and is not in the thread.
 * - Backlinks (TASK-322, TASK-330): the documents that link to this one,
 *   resolved through the site's redirects. That needs every document's
 *   rendered links and the redirect table at once, which no filter here has.
 *   `neighbours`, the previous and next post, is not given either.
 *
 * This file has no dependencies beyond Eleventy itself, so it stays copyable.
 * It is not part of the published package; it lives in the repository, and the
 * package's `test:11ty` suite builds the test fixtures with it to prove the
 * URLs still match, and builds them again with the default theme's layouts.
 */

import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';

/** The content subdirectory that holds dated posts; everything else is a page. */
const POSTS_DIRECTORY = 'posts';

const WIKI_DIRECTORY = 'wiki';

/**
 * `content/_data/site.json`, which the settings screen mirrors, or `{}` when
 * there is none. Read here rather than off the template context because a
 * filter's `this` differs between Eleventy's template engines and a build has
 * one site.
 */
function siteJson() {
  try {
    return JSON.parse(readFileSync('content/_data/site.json', 'utf8')) ?? {};
  } catch {
    return {};
  }
}

/**
 * The zone the CMS shows its dates in: dates in the files are UTC instants,
 * and the `timezone` setting is the lens they are read through.
 */
function siteTimezone(site) {
  return typeof site.timezone === 'string' && site.timezone !== '' ? site.timezone : 'UTC';
}

/**
 * A tag as Intl spells it, or `undefined` for a value that is empty or that
 * Intl will not take.
 */
function canonicalLocale(tag) {
  if (typeof tag !== 'string' || tag.trim() === '') return undefined;
  try {
    return Intl.getCanonicalLocales(tag.trim())[0];
  } catch {
    return undefined;
  }
}

/**
 * The locale the CMS writes dates and counts in: the `locale` setting, else
 * the `language`, else `en`.
 */
function siteLocale(site) {
  return canonicalLocale(site.locale) ?? canonicalLocale(site.language) ?? 'en';
}

/** What Intl is asked for by each of the `date` filter's word formats. */
const DATE_FORMATS = {
  full: { dateStyle: 'full' },
  long: { dateStyle: 'long' },
  medium: { dateStyle: 'medium' },
  short: { dateStyle: 'short' },
  readable: { dateStyle: 'long' },
  datetime: {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  },
  month: { year: 'numeric', month: 'long' },
  year: { year: 'numeric' },
};

/** The calendar day a zone was on at an instant, `YYYY-MM-DD`. */
function calendarDayIn(date, zone) {
  const parts = {};
  for (const part of new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)) {
    parts[part.type] = part.value;
  }
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/**
 * Letters that Unicode decomposition leaves alone, spelled out before the
 * ASCII filter throws them away. Mirrors `slugify` in the CMS.
 */
const TRANSLITERATIONS = [
  [/ß/g, 'ss'],
  [/æ/g, 'ae'],
  [/œ/g, 'oe'],
  [/ø/g, 'o'],
  [/đ|ð/g, 'd'],
  [/ł/g, 'l'],
  [/þ/g, 'th'],
  [/ħ/g, 'h'],
  [/ı/g, 'i'],
  [/ŋ/g, 'n'],
];

/** Turn a title into a URL slug: lowercase ASCII letters, digits and hyphens. */
function slugify(title) {
  let value = String(title).normalize('NFKD').toLowerCase();

  for (const [pattern, replacement] of TRANSLITERATIONS) {
    value = value.replace(pattern, replacement);
  }

  return value
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * The year and month a post is filed under, read from the date as written
 * rather than shifted into UTC: a post published at 00:30 on 1 October in
 * Berlin belongs to October.
 */
function yearAndMonth(date) {
  if (typeof date === 'string') {
    const match = /^(\d{4})-(\d{2})/.exec(date);
    if (match) return { year: match[1], month: match[2] };
  }

  const parsed = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(parsed.getTime())) return undefined;

  return {
    year: String(parsed.getUTCFullYear()).padStart(4, '0'),
    month: String(parsed.getUTCMonth() + 1).padStart(2, '0'),
  };
}

/**
 * Who the site is, as the CMS puts it on every page as `soloAuthor`
 * (TASK-192): the user `author` in `site.json` names, or `undefined` on a site
 * with several authors.
 *
 * `author` holds a username. A file written before the CMS's Site author
 * select may hold a display name, which reads as the one user who has it, so
 * this is the CMS's own rule (`userForAuthor`). The users live in the CMS's
 * data directory, `data/` unless `GEEKITY_DATA_DIR` says otherwise; a build
 * with no users file has nobody to name. Only the name and the archive URL
 * are copied out: the file also holds password hashes, which a template has
 * no business seeing.
 *
 * A footer prints the site title where there is nobody:
 *
 *     &copy; {{ soloAuthor.name or site.title }}
 */
function soloAuthorOf(site) {
  const wanted = typeof site?.author === 'string' ? site.author.trim() : '';
  if (wanted === '') return undefined;

  let users;
  try {
    const file = JSON.parse(
      readFileSync(`${process.env.GEEKITY_DATA_DIR ?? 'data'}/users.json`, 'utf8'),
    );
    users = Array.isArray(file.users) ? file.users : [];
  } catch {
    return undefined;
  }

  const named = users.filter((user) => user.profile?.displayName === wanted);
  const user =
    users.find((candidate) => candidate.username === wanted) ??
    (named.length === 1 ? named[0] : undefined);
  if (user === undefined) return undefined;

  return {
    username: user.username,
    name: user.profile?.displayName ?? user.username,
    url: `/author/${encodeURIComponent(user.username)}/`,
  };
}

/**
 * The Reading choice `site.json` names: which page is the front page, and
 * which one carries the post listing.
 *
 * Both are page slugs, absent when the site shows its latest posts at `/`, and
 * a posts page means nothing without a homepage — the listing would already be
 * at `/` — so it is dropped alongside one, exactly as the CMS drops it.
 */
function readingPages(site) {
  const homepage = typeof site?.homepage === 'string' ? site.homepage.trim() : '';
  const postsPage = typeof site?.postsPage === 'string' ? site.postsPage.trim() : '';
  return { homepage, postsPage: homepage === '' ? '' : postsPage };
}

/** One document's `categories`, which Eleventy hands over as written. */
function categoriesOf(data) {
  const value = data?.categories;
  if (typeof value === 'string') return value === '' ? [] : [value];
  if (!Array.isArray(value)) return [];
  return value.filter((category) => typeof category === 'string' && category !== '');
}

/** Whether a content-relative input path is a post rather than a page. */
function isPost(inputPath) {
  return String(inputPath).split('/').includes(POSTS_DIRECTORY);
}

function isWikiPage(inputPath) {
  return String(inputPath).split('/').includes(WIKI_DIRECTORY);
}

function wikiPermalink(data) {
  const base =
    typeof data.site?.wikiBase === 'string' && data.site.wikiBase !== ''
      ? data.site.wikiBase
      : 'wiki';
  const file = String(data.page?.inputPath ?? '')
    .split('/')
    .at(-1)
    .replace(/\.(md|markdown)$/i, '');
  const slug = slugify(file) || slugify(data.title ?? '') || 'untitled';
  return `/${base}/${slug}/`;
}

/**
 * The permalink the CMS would compute for a document whose front matter has
 * none. Returns undefined when there is nothing to compute it from, in which
 * case Eleventy falls back to its own filename-based URL.
 */
function defaultPermalink(data) {
  const slug = slugify(data.title ?? '') || data.page?.fileSlug;
  if (!slug) return undefined;

  if (!isPost(data.page?.inputPath ?? '')) return `/${slug}/`;

  // `data.date` is what the file wrote; `page.date` is Eleventy's parse of it.
  const filed = yearAndMonth(data.date ?? data.page?.date);
  if (!filed) return undefined;

  return `/${filed.year}/${filed.month}/${slug}/`;
}

/**
 * The slug that names a post in the fediverse: its permalink's last segment,
 * or — for a file that has neither a permalink nor one computed above — the
 * slug of its title. Mirrors the CMS's own rule.
 */
function slugOf(data) {
  const permalink = typeof data.permalink === 'string' ? data.permalink : '';
  const last = permalink
    .split('/')
    .filter((segment) => segment !== '')
    .pop();
  if (last !== undefined && last !== '') return last.replace(/\.[^.]+$/, '');

  return slugify(data.title ?? '') || data.page?.fileSlug || undefined;
}

/**
 * A path on the site as an absolute URL, on the site's own base URL.
 *
 * A base URL carrying a path — a site served from a subdirectory — puts that
 * path in front of a root-relative one, exactly as the CMS's own `absoluteUrl`
 * does, so a post's object id is the same string on both sides.
 */
function absoluteUrl(pathname, url) {
  try {
    const base = new URL(String(url).endsWith('/') ? String(url) : `${String(url)}/`);
    const directory = base.pathname === '/' ? '' : base.pathname.replace(/\/$/, '');
    return new URL(
      pathname.startsWith('/') ? `${directory}${pathname}` : pathname,
      base,
    ).toString();
  } catch {
    return undefined;
  }
}

/** A JSON-LD value as the one absolute URI it names, or undefined. */
function uriOf(value) {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = uriOf(item);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  // A node object names its subject with `id`; a Link names its target with
  // `href`, which is how a note usually spells its `url`.
  if (value && typeof value === 'object') return uriOf(value.id ?? value['@id'] ?? value.href);
  if (typeof value !== 'string') return undefined;

  try {
    return new URL(value).href;
  } catch {
    return undefined;
  }
}

/** A JSON-LD value as the one string it holds, or undefined. */
function textOf(value) {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = textOf(item);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (value && typeof value === 'object') return textOf(value['@value']);
  return typeof value === 'string' ? value : undefined;
}

/**
 * `@user@host` for an actor URL, the way the CMS guesses one. An id ending in
 * a number, as a current Mastodon mints them, implies no handle.
 */
function handleOf(actorId) {
  try {
    const url = new URL(actorId);
    const last = url.pathname
      .split('/')
      .filter((segment) => segment !== '')
      .pop();
    return last === undefined || /^\d+$/.test(last)
      ? undefined
      : `@${last.replace(/^@/, '')}@${url.host}`;
  } catch {
    return undefined;
  }
}

/**
 * What the CMS names an actor it has no profile of: their handle, else their
 * server. The CMS names everybody else from the profiles it keeps in its
 * database, which a build of the files cannot read.
 */
function guessedNameOf(actorId) {
  const handle = handleOf(actorId);
  if (handle !== undefined) return handle;
  try {
    return new URL(actorId).host;
  } catch {
    return actorId;
  }
}

/**
 * One post's stored comments, as its file in `content/_data/comments/` says
 * them, whatever their status. The name is built from the permalink exactly as
 * the CMS builds it.
 *
 * Read from disk rather than through Eleventy's data cascade on purpose. A
 * namespaced `_data/comments/` directory would arrive as a global called
 * `comments`, and `comments: true` or `comments: false` in a post's front
 * matter is a real key that would shadow it on exactly the pages that need it.
 *
 * A missing file is a post nobody has commented on, and a file that will not
 * parse is treated the same way: a build should not fail over one broken
 * comment file, which is the rule the CMS applies to it too.
 */
function storedCommentsFor(permalink) {
  if (typeof permalink !== 'string' || permalink === '') return [];

  const readable = permalink
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 80)
    .replace(/^-|-$/g, '');
  const digits = createHash('sha256').update(permalink).digest('hex').slice(0, 16);
  const name = `${readable === '' ? '' : `${readable}-`}${digits}.json`;

  let parsed;
  try {
    parsed = JSON.parse(readFileSync(`content/_data/comments/${name}`, 'utf8'));
  } catch {
    return [];
  }

  const held = Array.isArray(parsed?.comments) ? parsed.comments : [];
  return held.filter((entry) => typeof entry?.id === 'string');
}

/** One post as `newestPosts` lists it: the fields `partials/post-list.njk` reads. */
function listingEntry(item) {
  const title = typeof item.data.title === 'string' ? item.data.title.trim() : '';
  return {
    url: item.url,
    title,
    named: title !== '',
    postType: title === '' ? 'note' : 'article',
    date: item.date,
    summary: typeof item.data.description === 'string' ? item.data.description : '',
    excerpt: typeof item.data.description === 'string' ? item.data.description : '',
    content: item.content,
    categories: categoriesOf(item.data),
    tags: Array.isArray(item.data.tags) ? item.data.tags : [],
    lang: item.data.lang,
  };
}

/** Whether an activity, or the object in it, is addressed to the Public collection. */
function isPublic(activity) {
  // `Public` alone is a relative URL, so it may be resolved against the id.
  const publics = [
    'https://www.w3.org/ns/activitystreams#Public',
    'as:Public',
    'Public',
    URL.parse('Public', uriOf(activity.id))?.href,
  ];
  return [activity, activity.object]
    .flatMap((said) => [said?.to, said?.cc].flat())
    .some((address) => address && publics.includes(address.id ?? address));
}

/** Every activity in the log, oldest month first and in arrival order. */
function activitiesIn(inbox) {
  const months = Object.keys(inbox ?? {}).sort();
  return months.flatMap((month) => (Array.isArray(inbox[month]) ? inbox[month] : []));
}

/**
 * The conversation under one post, as the CMS builds it.
 *
 * A reply is a `Create` whose object names what it answers; a like and a boost
 * are a `Like` and an `Announce` of the post itself, counted once per actor. A
 * `Delete` of a note or an `Undo` of a like takes it back, but only when the
 * actor sending it is the one who did it in the first place — otherwise anyone
 * could delete anybody's comment off the page. Replies are nested by
 * `inReplyTo`, and one whose target was deleted moves up to whatever that was
 * answering rather than disappearing with it.
 *
 * A reply to a comment a reader may not see — waiting for a moderator, filed
 * as spam, or deleted — sits under a placeholder for it (TASK-325):
 * `{ id, withheld: true, replies }`, which names nobody and says nothing. A
 * held comment still says what it answers, and its placeholder goes there; a
 * deleted one is known by nothing, so its placeholder goes under the post. A
 * hidden comment with no visible reply under it gets no placeholder, and a
 * placeholder is not counted as a reply.
 */
function conversationIn(inbox, objectId, permalink) {
  const empty = {
    replies: [],
    likes: [],
    boosts: [],
    mentions: [],
    counts: { replies: 0, likes: 0, boosts: 0, mentions: 0, total: 0 },
  };

  // What a top-level answer names. A post that has never been delivered has no
  // object id and so no fediverse replies, but it can still have comments, and
  // they have to hang off something.
  const root = typeof objectId === 'string' && objectId !== '' ? objectId : '\u0000post';

  const activities = root === objectId ? activitiesIn(inbox) : [];
  const owners = new Map();
  const withdrawn = new Set();
  const notes = [];
  const likes = [];
  const boosts = [];
  const mentions = [];
  const reacted = new Set();
  const held = new Map();
  const storedComments = storedCommentsFor(permalink);
  // A fediverse reply that waited for review is a comment here, named by the
  // note it came from. The comment's status decides, not the logged copy.
  const byOrigin = new Map(
    storedComments.filter(({ origin }) => origin).map(({ origin, id }) => [origin, id]),
  );

  const author = (actorId) => {
    const handle = handleOf(actorId);
    return {
      name: guessedNameOf(actorId),
      handle: handle ?? null,
      url: actorId,
      avatar: null,
      actorId,
    };
  };

  for (const activity of activities) {
    const actorId = uriOf(activity.actor);
    if (actorId === undefined) continue;
    const type = activity.type;
    const target = uriOf(activity.object);
    if (target !== undefined) owners.set(target, actorId);
    const own = uriOf(activity.id);
    if (own !== undefined) owners.set(own, actorId);

    if (type === 'Create' && activity.object && typeof activity.object === 'object') {
      const note = activity.object;
      const id = uriOf(note.id);
      const inReplyTo = uriOf(note.inReplyTo);
      if (id === undefined || inReplyTo === undefined || byOrigin.has(id)) continue;
      // Only a reply addressed to the public is shown.
      if (!isPublic(activity)) continue;
      // A log written before the CMS kept this word has none, and shows.
      if ((activity.review ?? 'shown') !== 'shown') continue;
      notes.push({
        id,
        source: 'activitypub',
        kind: 'reply',
        author: author(actorId),
        url: uriOf(note.url) ?? id,
        content: sanitizeComment(textOf(note.content) ?? ''),
        published: textOf(note.published) ?? activity.receivedAt ?? '',
        inReplyTo: byOrigin.get(inReplyTo) ?? inReplyTo,
        status: 'published',
        replies: [],
      });
      continue;
    }

    if ((type === 'Like' || type === 'Announce') && target === objectId) {
      const kind = type === 'Like' ? 'like' : 'boost';
      const key = `${kind} ${actorId}`;
      if (reacted.has(key)) continue;
      reacted.add(key);
      (kind === 'like' ? likes : boosts).push({
        id: own ?? `${actorId}#${kind}`,
        source: 'activitypub',
        kind,
        author: author(actorId),
        url: actorId,
        content: '',
        published: activity.receivedAt ?? '',
        inReplyTo: null,
        status: 'published',
        replies: [],
      });
    }
  }

  // The comments people left on the site itself, and the webmentions other
  // pages sent it. They are the same shape as a fediverse reply, so they thread
  // with them rather than sitting in a section of their own — which is the
  // whole reason an entry says its `source`. A webmention lives on the page it
  // came from, so its `url` is that page rather than an anchor here; a repost
  // is a boost by another name and joins them; and a mention is neither an
  // answer nor a reaction, so it gets a list of its own.
  for (const stored of storedComments) {
    if (stored.status !== 'approved') {
      held.set(stored.id, stored.inReplyTo ?? root);
      continue;
    }
    const kind = stored.kind ?? 'reply';
    const entry = {
      id: stored.id,
      source: stored.source ?? 'comment',
      kind,
      author: {
        name: stored.author?.name ?? '',
        handle: null,
        url: stored.author?.url ?? null,
        avatar: stored.author?.avatar ?? null,
        actorId: null,
      },
      url: stored.url ?? `#comment-${stored.id}`,
      content: stored.content?.html ?? '',
      published: stored.submitted ?? '',
      inReplyTo: stored.inReplyTo ?? root,
      status: stored.status,
      replies: [],
    };

    if (kind === 'reply') notes.push(entry);
    else if (kind === 'like') likes.push(entry);
    else if (kind === 'mention') mentions.push(entry);
    else boosts.push(entry);
  }

  if (notes.length === 0 && likes.length === 0 && boosts.length === 0 && mentions.length === 0) {
    return empty;
  }

  // A second pass, because a `Delete` may arrive before this walk has seen the
  // thing it deletes.
  for (const activity of activities) {
    if (activity.type !== 'Delete' && activity.type !== 'Undo') continue;
    const actorId = uriOf(activity.actor);
    const target = uriOf(activity.object);
    if (target === undefined || owners.get(target) !== actorId) continue;
    withdrawn.add(target);
  }

  const top = threadOf(notes, withdrawn, held, root);
  const kept = countReplies(top);
  const heldLikes = likes.filter((like) => !withdrawn.has(like.id));
  const heldBoosts = boosts.filter((boost) => !withdrawn.has(boost.id));

  return {
    replies: top,
    likes: heldLikes,
    boosts: heldBoosts,
    mentions,
    counts: {
      replies: kept,
      likes: heldLikes.length,
      boosts: heldBoosts.length,
      mentions: mentions.length,
      total: kept + heldLikes.length + heldBoosts.length + mentions.length,
    },
  };
}

/**
 * The replies as a thread under `root`, oldest first at every level, with a
 * placeholder for each hidden comment a visible reply answers. The walk is
 * bounded by the number of notes and a placeholder is made once, so a log
 * carrying a cycle ends rather than hangs.
 */
function threadOf(notes, withdrawn, held, root) {
  const targets = new Map(notes.map((note) => [note.id, note.inReplyTo]));
  const shown = new Map(
    notes.filter((note) => !withdrawn.has(note.id)).map((note) => [note.id, note]),
  );
  const top = [];
  const placeholders = new Map();

  // The list an entry answering `target` joins, or undefined for one that
  // belongs somewhere else. Only a native entry can answer a deleted comment:
  // a fediverse note naming an unknown id is answering something else.
  const siblings = (target, self, native) => {
    for (let step = 0; step <= targets.size; step += 1) {
      if (target === undefined) return undefined;
      if (target === root) return top;
      const parent = shown.get(target);
      if (parent !== undefined) return parent.id === self ? undefined : parent.replies;
      if (held.has(target) || (native && !targets.has(target))) {
        return placeholder(target)?.replies;
      }
      target = targets.get(target);
    }
    return undefined;
  };

  const placeholder = (id) => {
    if (placeholders.has(id)) return placeholders.get(id);
    placeholders.set(id, undefined);
    const list = siblings(held.get(id) ?? root, id, true);
    if (list === undefined) return undefined;
    const entry = { id, withheld: true, replies: [] };
    list.push(entry);
    placeholders.set(id, entry);
    return entry;
  };

  for (const note of shown.values()) {
    siblings(targets.get(note.id), note.id, note.source !== 'activitypub')?.push(note);
  }

  sortThread(top);
  return top;
}

/**
 * When a thread entry starts: a reply's own date, and a placeholder's first
 * visible reply's, since the date of a hidden comment is not the reader's.
 */
function startOf(reply) {
  if (!reply.withheld) return String(reply.published);
  return reply.replies.length === 0 ? '' : startOf(reply.replies[0]);
}

/** Every level of a thread oldest first, whatever source an entry came from. */
function sortThread(replies) {
  for (const reply of replies) sortThread(reply.replies);
  replies.sort((left, right) => startOf(left).localeCompare(startOf(right)));
}

/** How many visible replies a thread holds, counting all the way down. */
function countReplies(replies) {
  let total = 0;
  for (const reply of replies) total += (reply.withheld ? 0 : 1) + countReplies(reply.replies);
  return total;
}

/** Elements a comment may keep, and nothing else. */
const COMMENT_ELEMENTS = [
  'a',
  'b',
  'blockquote',
  'br',
  'code',
  'del',
  'em',
  'i',
  'li',
  'ol',
  'p',
  'pre',
  's',
  'strong',
  'u',
  'ul',
];

/** URL schemes a link in a comment may use. An allowlist, not a denylist. */
const COMMENT_SCHEMES = ['http://', 'https://', 'mailto:'];

/**
 * A stranger's HTML, reduced to markup this site is willing to republish.
 *
 * A shorter version of the CMS's own `sanitizeCommentHtml`: the input is
 * tokenised and the output rebuilt from the allowlist above, so a tag or an
 * attribute this does not name cannot reach a reader however it was spelled.
 * An element that is not on the list is unwrapped rather than deleted, except
 * `script` and `style`, whose contents are a program rather than words. Where
 * this and the CMS's version differ, it is that this one gives up on a
 * malformed tag sooner and escapes it as text: erring toward showing the
 * markup, never toward running it.
 *
 * Swap in `sanitize-html` if you would rather depend on one; this file keeps
 * its promise of no dependencies beyond Eleventy.
 */
function sanitizeComment(html) {
  const out = [];
  const open = [];
  let at = 0;

  const closeThrough = (name) => {
    const index = open.lastIndexOf(name);
    if (index < 0) return;
    while (open.length > index) out.push(`</${open.pop()}>`);
  };

  while (at < html.length) {
    const next = html.indexOf('<', at);
    if (next < 0) {
      out.push(escapeComment(html.slice(at)));
      break;
    }
    if (next > at) out.push(escapeComment(html.slice(at, next)));
    at = next;

    if (html.startsWith('<!--', at)) {
      const end = html.indexOf('-->', at);
      at = end < 0 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith('<!', at) || html.startsWith('<?', at)) {
      const end = html.indexOf('>', at);
      at = end < 0 ? html.length : end + 1;
      continue;
    }

    const tag = /^<(\/?)([A-Za-z][A-Za-z0-9]*)([^>]*)>/.exec(html.slice(at));
    if (tag === null) {
      // A `<` that begins no tag is a character somebody typed.
      out.push('&lt;');
      at += 1;
      continue;
    }
    at += tag[0].length;
    const name = tag[2].toLowerCase();

    if (tag[1] === '/') {
      closeThrough(name);
      continue;
    }
    if (name === 'script' || name === 'style') {
      const end = new RegExp(`</${name}\\s*>`, 'i').exec(html.slice(at));
      at = end === null ? html.length : at + end.index + end[0].length;
      continue;
    }
    if (!COMMENT_ELEMENTS.includes(name)) continue; // Unwrapped: its words stay.
    if (name === 'br') {
      out.push('<br>');
      continue;
    }
    if (name === 'a') {
      const href = commentHref(tag[3]);
      if (href === undefined) continue;
      out.push(`<a href="${escapeComment(href)}" rel="nofollow noopener noreferrer">`);
    } else {
      // `<p>one<p>two` is two paragraphs, not a nested one.
      if (name === 'p' || name === 'li') closeThrough(name);
      out.push(`<${name}>`);
    }
    open.push(name);
  }

  while (open.length > 0) out.push(`</${open.pop()}>`);
  return out.join('');
}

/** A link's target, or undefined when it is not one to publish. */
function commentHref(attributes) {
  const match = /href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attributes ?? '');
  if (match === null) return undefined;

  // Control characters go and the ends are trimmed before the scheme is read,
  // because that is what a browser's URL parser does: `java&#10;script:` is a
  // script URL to everything that will render this.
  const href = [...decodeComment(match[2] ?? match[3] ?? match[4] ?? '')]
    .filter((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code >= 0x20 && code !== 0x7f;
    })
    .join('')
    .trim();
  const lowered = href.toLowerCase();
  return COMMENT_SCHEMES.some((scheme) => lowered.startsWith(scheme)) ? href : undefined;
}

const COMMENT_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Character references resolved, so escaping them again cannot double up. */
function decodeComment(value) {
  return value.replace(/&(#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);/g, (whole, body) => {
    try {
      if (body.startsWith('#x') || body.startsWith('#X')) {
        return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
      }
      if (body.startsWith('#')) return String.fromCodePoint(Number.parseInt(body.slice(1), 10));
    } catch {
      return whole;
    }
    return COMMENT_ENTITIES[body] ?? whole;
  });
}

/** Text as markup: decoded, then escaped. */
function escapeComment(value) {
  return decodeComment(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** The citing keys besides `in-reply-to`, in the order the CMS lists them. */
const CITING_KEYS = ['repost-of', 'like-of', 'bookmark-of'];

/** An event start written with no offset: the wall clock where the event is. */
const WALL_CLOCK = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?$/;

function isMap(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Text a person wrote, trimmed; YAML reads an unquoted date as a Date. */
function citedText(value) {
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function webAddress(value) {
  const text = citedText(value);
  if (text === undefined) return undefined;
  try {
    const { protocol } = new URL(text);
    return protocol === 'http:' || protocol === 'https:' ? text : undefined;
  } catch {
    return undefined;
  }
}

/** A cited picture's address: a web address, or a path on this site. */
function citedPhotoOf(value) {
  const text = citedText(isMap(value) ? value.url : value);
  const url = text?.startsWith('/') && !text.startsWith('//') ? text : webAddress(text);
  if (url === undefined) return undefined;
  if (!isMap(value)) return { url };
  const size = (n) => (Number.isInteger(n) && n > 0 ? n : undefined);
  return {
    url,
    width: size(value.width),
    height: size(value.height),
    kind: value.kind === 'photo' ? 'photo' : 'thumbnail',
    video: value.video === true,
  };
}

/**
 * A citing key as the CMS reads it: the URL, or a list of one URL, or a map
 * with `url` and what the post says of the page. `undefined` when it names no
 * web address. Every field but `url` is absent when the file gives none.
 */
function citeOf(value) {
  const first = Array.isArray(value) ? (value.length === 1 ? value[0] : undefined) : value;
  const url = webAddress(isMap(first) ? first.url : first);
  if (url === undefined) return undefined;
  if (!isMap(first)) return { url };
  const author = isMap(first.author)
    ? {
        name: citedText(first.author.name),
        url: webAddress(first.author.url),
        handle: citedText(first.author.handle),
        photo: citedPhotoOf(first.author.photo),
      }
    : { name: citedText(first.author) };
  return {
    url,
    original: webAddress(first.original),
    name: citedText(first.name),
    author: author.name === undefined ? undefined : author,
    site: citedText(first.site),
    published: citedText(first.published),
    text: citedText(first.text),
    photo: citedPhotoOf(first.photo),
    start: citedText(first.start),
    location: citedText(first.location),
  };
}

function escapeAttribute(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function citedImgHtml(photo, className, alt) {
  const size =
    photo.width === undefined || photo.height === undefined
      ? ''
      : ` width="${photo.width}" height="${photo.height}"`;
  return (
    `<img class="${className}" src="${escapeAttribute(photo.url)}" alt="${escapeAttribute(alt)}"` +
    `${size} loading="lazy" decoding="async">`
  );
}

/** When a cited event starts, as the default theme's reply context prints it. */
function citedStartOf(start) {
  if (start === undefined || !/^\d{4}-\d{2}-\d{2}/.test(start)) return {};
  const wallClock = WALL_CLOCK.exec(start);
  const at = wallClock ? new Date(`${wallClock[1]}T${wallClock[2] ?? '00:00'}Z`) : new Date(start);
  if (Number.isNaN(at.getTime())) return {};
  return wallClock ? { startDate: at, startZone: 'UTC' } : { startDate: at };
}

/**
 * What a citation partial reads of a cited page, in the shape the CMS hands
 * the default theme: `undefined` for a bare URL, of which nothing is known.
 * `preview: false` on the post leaves the pictures out, as the CMS does.
 */
function citedContextOf(cite, property, data) {
  const known = Object.entries(cite).filter(([key, value]) => key !== 'url' && value !== undefined);
  if (known.length === 0) return undefined;
  const { author, photo, published } = cite;
  const fields = Object.fromEntries(
    known.filter(([key]) => !['author', 'photo', 'published'].includes(key)),
  );
  const shown = data.preview !== false;
  const image = photo?.kind === 'photo' && cite.name === undefined && author === undefined;
  const context = { ...fields, ...citedStartOf(cite.start) };
  const at = published === undefined ? undefined : new Date(published);
  if (at !== undefined && !Number.isNaN(at.getTime())) context.published = at;
  if (author !== undefined) {
    context.author = { name: author.name };
    if (author.url !== undefined) context.author.url = author.url;
    if (author.handle !== undefined) context.author.handle = author.handle;
    if (author.photo !== undefined && shown) {
      context.author.photo = { imgHtml: citedImgHtml(author.photo, 'u-photo cite-avatar', '') };
    }
  }
  if (cite.text !== undefined && (property === 'in-reply-to' || property === 'repost-of')) {
    context.quote = cite.text;
  }
  if (image) context.image = true;
  if (photo !== undefined && shown) {
    const shownInFull = property === 'repost-of' && photo.kind === 'photo';
    const title = typeof data.title === 'string' ? data.title.trim() : '';
    const alt = !shownInFull
      ? ''
      : image
        ? (citedText(data['cited-alt']) ?? title)
        : (cite.name ?? '');
    context.picture = {
      src: photo.url,
      kind: photo.kind,
      ...(photo.video ? { video: true } : {}),
      shownInFull,
      imgHtml: citedImgHtml(photo, 'u-photo', alt),
    };
  }
  return context;
}

/** A post's copies elsewhere, each `{ url, label }`, from its `syndication` list. */
function syndicationLinksOf(value) {
  const urls = (Array.isArray(value) ? value : [value]).map(webAddress).filter(Boolean);
  return urls.map((url) => ({ url, label: new URL(url).hostname.replace(/^www\./, '') }));
}

export default function (eleventyConfig) {
  // The CMS's `date` filter, in Eleventy's terms: `iso` is the instant,
  // because a <time datetime> and a feed want UTC and must not move when a
  // setting does; `html` is the calendar day the site's own zone is on; and
  // the word formats (`readable`, the default, and Intl's `full`, `long`,
  // `medium` and `short` styles, `month` and `year`) are that day written in
  // the site's locale. Bare `en` is written as `en-GB` writes it, day first,
  // which is what the CMS printed before it had locales. Pass a zone as the
  // second argument to override, and a locale as the third to write the words
  // in another language: the default theme passes a post's `lang` for the
  // dates inside its article, `{{ date | date("readable", none, lang) }}`, so
  // `none` keeps the site's zone and a post with no `lang` keeps its locale.
  //
  // `'now'` is the one word the filter reads rather than parses: the default
  // theme's footer writes `{{ "now" | date("year") }}` for its copyright line,
  // because that is the one date a page has that no file carries.
  const site = siteJson();
  const defaultZone = siteTimezone(site);
  const locale = siteLocale(site);
  // Who the site is, read once per build like the zone (TASK-192).
  eleventyConfig.addGlobalData('soloAuthor', () => soloAuthorOf(site));

  eleventyConfig.addFilter('date', (value, format = 'readable', zone, tag) => {
    const at = value === 'now' ? new Date() : value instanceof Date ? value : new Date(value);
    if (Number.isNaN(at.getTime())) return '';
    if (format === 'iso') return at.toISOString();
    zone ||= defaultZone;
    if (format === 'html') return calendarDayIn(at, zone);

    const written = canonicalLocale(tag) ?? locale;
    return new Intl.DateTimeFormat(written === 'en' ? 'en-GB' : written, {
      ...(DATE_FORMATS[format] ?? DATE_FORMATS.long),
      timeZone: zone,
    }).format(at);
  });

  // The CMS's `plural` filter: the form for the count's plural category in
  // the site's locale, or in the one the template names, `other` when the
  // forms have none for it, with `#` replaced by the count.
  //
  //     {{ n | plural({ one: "# reply", other: "# replies" }) }}
  eleventyConfig.addFilter('plural', (count, forms, tag = locale) => {
    const n = Number(count);
    const form = forms?.[new Intl.PluralRules(tag).select(n)] ?? forms?.other;
    if (typeof form !== 'string') return '';
    return form.replaceAll('#', new Intl.NumberFormat(tag, { useGrouping: false }).format(n));
  });

  // The rest of the CMS's filters, so the default theme's templates build.
  // `absoluteUrl` puts a path on the site's base URL, base path and all;
  // `host` is the host a cited URL names; `fediverseHandle` is a user's
  // account on this site, `@ada@example.com`. `asset` is a theme file's URL
  // under `/theme/`, where the CMS serves them: copy the theme's `static/`
  // there, `eleventyConfig.addPassthroughCopy({ 'themes/default/static': 'theme' })`
  // for a copy of the default theme. The CMS adds a hash of the file to the
  // URL so it can be cached for a year; a build of yours caches as you set it.
  eleventyConfig.addFilter('absoluteUrl', (value) => {
    const pathname = typeof value === 'string' ? value : '';
    return absoluteUrl(pathname, site.url) ?? pathname;
  });
  eleventyConfig.addFilter('host', (value) => {
    try {
      return new URL(value).hostname;
    } catch {
      return typeof value === 'string' ? value : '';
    }
  });
  eleventyConfig.addFilter('fediverseHandle', (username) => {
    if (typeof username !== 'string' || username === '') return '';
    let host = 'localhost';
    try {
      host = new URL(site.url).host;
    } catch {
      // No base URL: the host the CMS would answer on locally.
    }
    return `@${username}@${host}`;
  });
  eleventyConfig.addFilter('asset', (value) =>
    typeof value === 'string' ? `/theme/${value.replace(/^\/+/, '')}` : '/theme/',
  );

  // `newestPosts(count)`, which the CMS hands a front page so a theme that
  // overrides `front-page.njk` can list the newest published posts (TASK-317):
  //
  //     {% set posts = newestPosts(5) %}
  //     {% include "partials/post-list.njk" %}
  //
  // Each is a listing entry in the shape the default theme's
  // `partials/post-list.njk` reads: `url`, `title`, `named`, `postType`,
  // `date`, `summary`, `excerpt`, `content`, `categories`, `tags` and `lang`. The CMS
  // reads a post's kind out of its front matter (a reply, a like, a photo);
  // here a post with a title is an `article` and one without is a `note`, and
  // the `summary` and `excerpt` are the `description`, where the CMS cuts the first
  // paragraph for a post that has none. Drafts, scheduled and unlisted posts
  // are out, because the preprocessors below keep them out of every
  // collection. Call it from a layout: a layout runs once every document's
  // own content is rendered, which is what `content` needs.
  eleventyConfig.addNunjucksGlobal('newestPosts', function (count) {
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) {
      throw new RangeError(
        `newestPosts(count) takes a whole number of posts, at least 1, not ${String(count)}`,
      );
    }
    return (this.ctx.collections?.all ?? [])
      .filter((item) => isPost(item.inputPath))
      .sort((a, b) => Number(b.date ?? 0) - Number(a.date ?? 0))
      .slice(0, count)
      .map(listingEntry);
  });

  // The CMS publishes each user's ActivityPub followers and the log of what
  // its inbox was told under `content/_data/federation/` (decision-9), so a
  // build of the same directory can show them. Eleventy reads each
  // `{username}/followers.json` by itself — they are data files in a
  // namespaced `_data` subdirectory, so they arrive as
  // `federation.{username}.followers` (decision-14) — but the inbox log is
  // JSON Lines, one activity per line, which Eleventy has no reader for. This
  // is that reader: each month file becomes an entry of `federation.inbox`,
  // keyed by its `{yyyy}-{mm}` name and holding an array of compact JSON-LD
  // activities, each with the `receivedAt` the log stamped it with and the
  // `recipient` it was addressed to.
  //
  //     {% for follower in federation.ada.followers %}{{ follower.handle }}{% endfor %}
  //     {% for month, activities in federation.inbox %}…{% endfor %}
  //
  // The file is read in pieces and parsed line by line, because a busy month can
  // be larger than one string can be. Only a newline ends a line: a reply can
  // hold U+2028, which Node's readline takes for a line end too. A blank line is
  // skipped, and so is a last line that was cut short when it was written: one
  // with no newline that does not end in `}`, white space and commas aside. Any
  // other line that will not parse fails the build. The CMS does the same with
  // each when it starts.
  eleventyConfig.addDataExtension('jsonl', {
    read: false,
    parser: async (file) => {
      const activities = [];
      const add = (line) => {
        if (line.trim() !== '') activities.push(JSON.parse(line));
      };
      let rest = '';
      for await (const chunk of createReadStream(file, { encoding: 'utf8' })) {
        const lines = (rest + chunk).split('\n');
        rest = lines.pop();
        lines.forEach(add);
      }
      if (/\}[\s,]*$/.test(rest)) add(rest);
      return activities;
    },
  });

  // `draft: true` is the CMS's only status flag. Set BUILD_DRAFTS=1 to preview
  // them locally.
  eleventyConfig.addPreprocessor('geekity-drafts', '*', (data) => {
    if (data.draft === true && !process.env.BUILD_DRAFTS) return false;
  });

  eleventyConfig.addPreprocessor('geekity-visibility', '*', (data) => {
    const visibility = data.visibility;
    if (visibility === undefined || visibility === null || visibility === 'public') return;
    if (visibility !== 'unlisted') return false;

    data.eleventyExcludeFromCollections = true;
    data.noindex = true;
  });

  // A post dated in the future is scheduled: the CMS holds it until its date
  // and publishes it then. A build has no clock, only the moment it ran, so the
  // nearest equivalent is to leave a future-dated post out of this build and
  // let the next build after its date pick it up — which means a site with
  // scheduled posts needs a build on a schedule. Set BUILD_SCHEDULED=1 to
  // include them anyway.
  eleventyConfig.addPreprocessor('geekity-scheduled', '*', (data) => {
    if (process.env.BUILD_SCHEDULED) return;

    const date = data.date ?? data.page?.date;
    if (date === undefined || date === null) return;

    const at = date instanceof Date ? date : new Date(date);
    if (!Number.isNaN(at.getTime()) && at.getTime() > Date.now()) return false;
  });

  // The CMS writes `permalink` into every file it saves, so this only matters
  // for hand-authored files. Front matter always wins.
  eleventyConfig.addPreprocessor('geekity-permalinks', 'md', (data) => {
    if (isWikiPage(data.page?.inputPath ?? '')) {
      data.permalink = wikiPermalink(data);
      return;
    }
    if (typeof data.permalink === 'string' && data.permalink !== '') return;

    const permalink = defaultPermalink(data);
    if (permalink !== undefined) data.permalink = permalink;
  });

  // The slug and the permalink the CMS knows a document by. The permalink is
  // copied because the next preprocessor changes the homepage's to `/`.
  eleventyConfig.addPreprocessor('geekity-slug', 'md', (data) => {
    data.geekitySlug = slugOf(data);
    data.geekityPermalink = data.permalink;
  });

  // WordPress's Reading choice, which the CMS keeps in `site.json` as two page
  // slugs: `homepage` is the page served at `/` instead of the latest posts,
  // and `postsPage` is the page whose own URL carries the listing.
  //
  // The homepage's permalink becomes `/` — the CMS serves it there and
  // redirects its own URL to it, and a static build has one URL rather than a
  // redirect — and both pages are flagged on the context, so a layout knows
  // which one it is rendering:
  //
  //     {% if isPostsPage %}
  //     {% for post in collections.post | reverse %}…{% endfor %}
  //     {% endif %}
  //
  // It runs after the preprocessor above, which reads the permalink this is
  // about to change.
  eleventyConfig.addPreprocessor('geekity-front-page', 'md', (data) => {
    const { homepage, postsPage } = readingPages(data.site);
    if (homepage === '' || isPost(data.page?.inputPath ?? '')) return;

    if (data.geekitySlug === homepage) {
      data.permalink = '/';
      data.isHomepage = true;
      return;
    }

    if (postsPage !== '' && data.geekitySlug === postsPage) data.isPostsPage = true;
  });

  // The post's name in the fediverse, which is what a reply, a like or a boost
  // in the inbox log points at. The CMS puts it on the template context as
  // `activityStreams`, and this does the same, so a layout can hand it to the
  // `conversation` filter below. It runs after the permalink preprocessor
  // because decision-13 makes a post's ActivityStreams id its permalink: one
  // URL, answering a browser with the page and a peer with the Article. The
  // exception is a post migrated from somewhere else, whose `activitypub.id`
  // is the name its followers already hold, so a stored id always wins.
  eleventyConfig.addPreprocessor('geekity-activitypub', 'md', (data) => {
    if (!isPost(data.page?.inputPath ?? '')) return;

    const stored = data.activitypub?.id;
    if (typeof stored === 'string' && stored !== '') {
      data.activityStreams = stored;
      return;
    }

    const permalink = typeof data.permalink === 'string' ? data.permalink : undefined;
    if (permalink === undefined) return;
    const id = absoluteUrl(permalink, data.site?.url);
    if (id !== undefined) data.activityStreams = id;
  });

  // What a post cites, and its copies elsewhere, all read from the post's own
  // front matter. A citing key is the cited page's URL, or a map
  // of it:
  //
  //     like-of:
  //       url: https://source.scripting.com/
  //       name: The source namespace
  //       author: Dave Winer
  //
  // The CMS writes what it reads of a cited page into that map, so a file it
  // saved carries the page's name, author, date, words and picture. This puts
  // them on the context in the shape the CMS hands its own theme:
  // `inReplyTo` and `replyContext` for `partials/reply-context.njk`,
  // `citations` (`{ property, url, context }`) for `partials/citations.njk`,
  // and `syndication` as `{ url, label }` for the Published line's "Also on".
  // A picture under `/uploads/cited/` is copied through with the rest of
  // `content/uploads/`.
  eleventyConfig.addPreprocessor('geekity-citations', 'md', (data) => {
    if (!isPost(data.page?.inputPath ?? '')) return;

    const reply = citeOf(data['in-reply-to']);
    if (reply !== undefined) {
      data.inReplyTo = reply.url;
      const context = citedContextOf(reply, 'in-reply-to', data);
      if (context !== undefined) data.replyContext = context;
    }

    data.citations = CITING_KEYS.flatMap((property) => {
      const cite = citeOf(data[property]);
      if (cite === undefined) return [];
      const context = citedContextOf(cite, property, data);
      return [{ property, url: cite.url, ...(context === undefined ? {} : { context }) }];
    });

    data.syndication = syndicationLinksOf(data.syndication);
  });

  // The conversation under a post: the replies, likes and boosts the inbox log
  // holds about it, in the shape the CMS hands its own theme (TASK-49). The
  // whole log is in memory as `federation.inbox`, so this is a filter rather
  // than a collection:
  //
  //     {% set conversation = federation.inbox | conversation(activityStreams, geekityPermalink) %}
  //     {% for reply in conversation.replies %}…{% endfor %}
  //
  // The second argument is the post's permalink, which is what names its comment
  // file under `content/_data/comments/`: the approved comments there are
  // threaded in with the fediverse replies, exactly as the CMS threads them.
  // `geekityPermalink` is put on the context by the preprocessor above.
  //
  // What comes back is `{ replies, likes, boosts, mentions, counts }`, with `replies`
  // nested by `inReplyTo` and every `content` already sanitised. The shape is
  // documented in docs/theme/conversation.md in the repository.
  eleventyConfig.addFilter('conversation', (inbox, objectId, permalink) =>
    conversationIn(inbox, objectId, permalink),
  );

  // Eleventy builds a collection from every value of `tags` by itself. The
  // CMS's second taxonomy, `categories`, is an ordinary data key to Eleventy,
  // so this exposes it: `collections.categories` holds one entry per category
  // in use, `{ name, posts }`, sorted by name with each category's documents
  // newest first — the order the CMS's own archive serves them in.
  //
  // Paginate it to build those archives. The base comes from `site.json`, which
  // the settings screen mirrors, so a base changed in the CMS moves the built
  // archives too:
  //
  //     ---
  //     pagination:
  //       data: collections.categories
  //       size: 1
  //       alias: category
  //     permalink: "/{{ site.categoryBase or 'category' }}/{{ category.name | urlencode }}/"
  //     ---
  //     {% for post in category.posts %}…{% endfor %}
  eleventyConfig.addCollection('categories', (collectionApi) => {
    const byCategory = new Map();

    for (const item of collectionApi.getAll()) {
      for (const category of categoriesOf(item.data)) {
        const posts = byCategory.get(category) ?? [];
        posts.push(item);
        byCategory.set(category, posts);
      }
    }

    return [...byCategory.keys()].sort().map((name) => ({
      name,
      posts: (byCategory.get(name) ?? [])
        .slice()
        .sort((a, b) => Number(b.date ?? 0) - Number(a.date ?? 0)),
    }));
  });

  // The site's menus, by name. The CMS puts them on every template as `menus`;
  // here they are `collections.menus`, because a collection is the only place
  // a build can see both the global data and every page at once.
  //
  // They are the `menus` object of `content/_data/site.json` — `primary`,
  // `footer`, and whatever else a theme declares an area for — and nothing
  // else: one screen, one order, and no way for a page to add itself. A page
  // that should be linked is typed into a menu, including the one a site
  // serves as its front page, which is typed at `/` rather than at the
  // permalink that redirects there.
  //
  // Each entry is `{ label, url }`, plus `rel` on a link that carries `rel`
  // values: one string holding all of them — `"me"`, `"nofollow noopener"` —
  // printed as the whole attribute. A layout marks the current item itself,
  // because a collection is built once for the whole site and `page.url` is
  // per template:
  //
  //     {% for item in collections.menus.primary %}
  //     <a href="{{ item.url }}"{% if item.rel %} rel="{{ item.rel }}"{% endif %}
  //        {% if item.url == page.url %}aria-current="page"{% endif %}>{{ item.label }}</a>
  //     {% endfor %}
  eleventyConfig.addCollection('menus', (collectionApi) => {
    const site = collectionApi.getAll()[0]?.data?.site ?? {};
    const stored = site.menus;
    if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return {};

    const menus = {};
    for (const [name, items] of Object.entries(stored)) {
      menus[name] = (Array.isArray(items) ? items : [])
        .filter(
          (item) =>
            item &&
            typeof item.label === 'string' &&
            item.label !== '' &&
            typeof item.url === 'string' &&
            item.url !== '',
        )
        .map((item) => ({
          label: item.label,
          url: item.url,
          // `me: true` is how the flag was spelled before `rel` held a list of
          // values; a site.json written then still renders the same link.
          ...(typeof item.rel === 'string' && item.rel !== ''
            ? { rel: item.rel }
            : item.me === true
              ? { rel: 'me' }
              : {}),
        }));
    }
    return menus;
  });

  // Documents are Markdown; Nunjucks and HTML are here for the layouts and for
  // any index pages you write by hand.
  eleventyConfig.setTemplateFormats(['md', 'njk', 'html']);

  // Uploads are files, not templates: copy them through unchanged. The ignore
  // matters as much as the copy — the CMS only ever indexes `posts/`,
  // `pages/` and `wiki/`, so a Markdown file that happens to be an upload is
  // something to download, not a page Eleventy should render at a URL of its
  // own.
  eleventyConfig.addPassthroughCopy({ 'content/uploads': 'uploads' });
  eleventyConfig.ignores.add('content/uploads/**');

  // The CMS's derived image variants are NOT copied and NOT ignored here,
  // because there is nothing to ignore: they live in `data/images/`, outside
  // this build's input directory, and they are disposable state the CMS
  // rebuilds on demand (decision-9, decision-10). A build makes its own.
  //
  // To get the markup the CMS serves — a <picture> with a WebP <source> and an
  // <img> carrying srcset, sizes, width, height and loading="lazy" — run
  // @11ty/eleventy-img over the same originals, at the same widths:
  //
  //     import { eleventyImageTransformPlugin } from '@11ty/eleventy-img';
  //
  //     eleventyConfig.addPlugin(eleventyImageTransformPlugin, {
  //       widths: [320, 640, 960, 1280, 1920],
  //       formats: ['webp', 'auto'],
  //       defaultAttributes: { loading: 'lazy', sizes: '100vw' },
  //     });
  //
  // It is left out of this file rather than switched on, because this config
  // promises to have no dependencies beyond Eleventy itself.

  // Eleventy ignores `_includes` and `_data` because they are configured
  // directories; every other underscore directory is built unless it is
  // ignored, and the CMS keeps deleted documents in `content/_trash/`.
  eleventyConfig.ignores.add('content/_trash/**');

  return {
    dir: {
      input: 'content',
      output: '_site',
      includes: '_includes',
      data: '_data',
    },
    // Markdown is rendered as Markdown, not as a template. The CMS renders it
    // with markdown-it and no template engine, so leaving Liquid or Nunjucks on
    // here would let `{{ … }}` in a post mean two different things.
    markdownTemplateEngine: false,
    htmlTemplateEngine: 'njk',
  };
}
