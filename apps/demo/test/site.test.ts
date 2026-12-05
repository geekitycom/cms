/**
 * The demo site, booted the way `pnpm --filter demo dev` boots it.
 *
 * The demo ships wearing the packaged theme, so what a person sees on
 * `pnpm dev` is what a new site gets. It also ships one theme of its own,
 * `themes/demo/`, whose whole content is `layouts/post.njk` and
 * `static/style.css`: the worked example of the override mechanism of
 * decision-6 and the named themes of decision-15, chosen here on a copy of the
 * content the way the Appearance screen would choose it. The assertions are
 * about what the site serves over HTTP, not about which file was read.
 *
 * Every site in this file runs on a copy of `apps/demo/content/` in a
 * temporary directory, with a fresh data directory beside it. The tracked
 * content is the seed `pnpm dev` copies into `playground/`, so a test never
 * writes to it, not even residue.
 */
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  CONTACT_FIELDS,
  CONTACT_POST_PATH,
  createCms,
  createUser,
  PACKAGED_THEME_DIR,
  setUserProfile,
  SITE,
} from '@geekity/cms';
import type { Cms } from '@geekity/cms';
import { HOST_API_VERSION } from '@geekity/cms/plugin';

import config from '../geekity.config.ts';

/** The demo's tracked content, absolute: the seed every site here is copied from. */
const SEED_DIR = fileURLToPath(new URL('../content', import.meta.url));

/** The demo's themes directory, absolute: one folder, `demo/`. */
const THEMES_DIR = fileURLToPath(new URL('../themes', import.meta.url));

/** A running copy of the demo: where it serves and where its files are. */
interface DemoSite {
  cms: Cms;
  origin: string;
  sandbox: string;
  contentDir: string;
  dataDir: string;
}

/**
 * Boot a copy of the seed, with `edit` given the copy's settings to change
 * before the CMS reads them.
 */
async function bootCopy(edit?: (settings: Record<string, unknown>) => void): Promise<DemoSite> {
  const sandbox = await mkdtemp(path.join(tmpdir(), 'geekity-demo-'));
  const contentDir = path.join(sandbox, 'content');
  const dataDir = path.join(sandbox, 'data');
  await cp(SEED_DIR, contentDir, { recursive: true });
  await mkdir(dataDir, { recursive: true });

  if (edit !== undefined) {
    const settingsFile = path.join(contentDir, '_data', 'site.json');
    const settings = JSON.parse(await readFile(settingsFile, 'utf8')) as Record<string, unknown>;
    edit(settings);
    await writeFile(settingsFile, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  }

  const cms = createCms({
    ...config,
    port: 0,
    contentDir,
    dataDir,
    themesDir: THEMES_DIR,
    watch: false,
  });
  const { port } = await cms.serve();
  return { cms, origin: `http://127.0.0.1:${String(port)}`, sandbox, contentDir, dataDir };
}

async function shutDown(site: DemoSite): Promise<void> {
  await site.cms.close();
  await rm(site.sandbox, { recursive: true, force: true });
}

let demo: DemoSite;

/** GET a path from the running demo site. */
async function get(pathname: string, init?: RequestInit): Promise<Response> {
  return fetch(new URL(pathname, demo.origin), init);
}

/** GET a path and assert it came back 200, returning the body. */
async function text(pathname: string): Promise<string> {
  const response = await get(pathname);
  assert.equal(response.status, 200, `GET ${pathname} answered ${String(response.status)}`);
  return response.text();
}

before(async () => {
  demo = await bootCopy();
});

after(async () => {
  await shutDown(demo);
});

describe('the demo as it ships, on the packaged theme', () => {
  it('chooses no theme, so pnpm dev shows what a new site gets', async () => {
    const settings = JSON.parse(
      await readFile(path.join(SEED_DIR, '_data', 'site.json'), 'utf8'),
    ) as Record<string, unknown>;

    assert.equal(settings['theme'], undefined, 'the demo has chosen a theme of its own');
  });

  it('serves a post through the packaged post layout', async () => {
    const body = await text('/2026/08/markdown-on-disk/');

    // The packaged entry is the andrewshell.org one (TASK-83): the Published
    // line lives inside the `e-content`, not in a meta line under the title.
    assert.match(body, /<article class="blog-post h-entry">/, 'not the packaged entry');
    assert.match(body, /<p class="entry-meta">[\s\S]*?Published/, 'not the packaged meta line');
    assert.doesNotMatch(body, /post-byline/, 'the unchosen theme is on the search path');
    assert.doesNotMatch(body, /minute read/, 'the unchosen theme is on the search path');
  });

  it('serves the packaged stylesheet at /theme/style.css', async () => {
    const response = await get('/theme/style.css');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/css; charset=utf-8');

    const packaged = await readFile(path.join(PACKAGED_THEME_DIR, 'static', 'style.css'), 'utf8');
    assert.equal(await response.text(), packaged, 'not the stylesheet inside the package');
  });

  it('wears the packaged shell on every page of it', async () => {
    const body = await text('/');

    // The shell of the andrewshell.org design (decision-16): the skip link,
    // the wrapper that says it is the root path, and the site title as the
    // heading with the tagline under it.
    assert.match(body, /<a class="screen-reader-text" href="#main">Skip to content<\/a>/);
    assert.match(body, /<div class="global-wrapper" data-is-root-path="true">/);
    assert.match(body, /<h1 class="main-heading">\s*<a href="\/">Geekity Demo<\/a>/);
    assert.match(body, /A file-first site, served straight from Markdown/);
    assert.match(await text('/colophon/'), /<a class="header-link-home" href="\/">/);
  });

  it('links the footer out of menus.footer and off no account', async () => {
    // The demo names no site author, so it is a site with several authors
    // (TASK-192): the copyright line credits the site title, and everything
    // linked — the feed included — is a line the demo typed into its footer
    // menu (TASK-105).
    const body = await text('/2026/08/markdown-on-disk/');
    const footer =
      /<footer>([\s\S]*?)<\/footer>/.exec(body.slice(body.lastIndexOf('</main>')))?.[1] ?? '';

    assert.match(footer, /&copy; \d{4}, Geekity Demo/, 'no copyright line');
    assert.match(footer, /Published with[\s\S]*Geekity/, 'no colophon');
    assert.match(
      footer,
      /<nav class="site-nav" aria-label="Footer">[\s\S]*<a href="\/feed\/">RSS<\/a>/,
      'the feed is not in the footer menu',
    );
    assert.doesNotMatch(footer, /rel="me"/, 'a name with no profile behind it has links');
  });

  it('heads every page but the front one with the small link home', async () => {
    const body = await text('/2026/08/markdown-on-disk/');

    assert.match(body, /<a class="header-link-home" href="\/">Geekity Demo<\/a>/);
    assert.doesNotMatch(body, /main-heading/, 'the front page heading is on an entry');
  });

  it('serves the packaged token colours with the packaged stylesheet', async () => {
    const css = await text('/theme/style.css');

    assert.match(css, /--color-code-keyword:/, 'the stylesheet has no highlighting palette');
    assert.match(css, /\.hljs-addition \{/, 'the stylesheet has no diff treatment');
  });
});

/**
 * The same content with the demo's theme chosen (decision-15), which is what
 * the Appearance screen writes into `site.json` when `themes/demo/` is
 * activated. Only `layouts/post.njk` and the stylesheet change; every other
 * template still comes from the package.
 */
describe('the demo with its own theme chosen', () => {
  let themed: DemoSite;

  /** GET a path from the themed copy and assert it came back 200. */
  async function themedText(pathname: string): Promise<string> {
    const response = await fetch(new URL(pathname, themed.origin));
    assert.equal(response.status, 200, `GET ${pathname} answered ${String(response.status)}`);
    return response.text();
  }

  before(async () => {
    themed = await bootCopy((settings) => {
      settings['theme'] = 'demo';
    });
  });

  after(async () => {
    await shutDown(themed);
  });

  it('serves a post through the demo post layout, not the packaged one', async () => {
    const body = await themedText('/2026/08/markdown-on-disk/');

    // The packaged `layouts/post.njk` prints its byline in the meta line and
    // no reading time; the demo's override gives the byline a line of its own
    // and adds the reading time, and that is the whole visible difference.
    assert.match(body, /<p class="post-byline">[\s\S]{0,200}Andrew Shell/);
    assert.match(body, /\d+ minute read/);
  });

  it('keeps the packaged layouts it did not override', async () => {
    // `layouts/home.njk` and `partials/post-list.njk` are the package's, and
    // the listing they draw is on the posts page now (TASK-85).
    const listing = await themedText('/posts/');
    assert.match(listing, /<div class="feed h-feed">/);
    assert.match(listing, /<article class="feed-item h-entry">/);

    assert.match(
      await themedText('/'),
      /<div class="global-wrapper" data-is-root-path="true">/,
      'the packaged base layout is not the shell',
    );
  });

  it('serves the demo stylesheet at /theme/style.css', async () => {
    const css = await themedText('/theme/style.css');

    assert.match(css, /Geekity demo/, 'the packaged stylesheet is being served, not the demo one');
  });

  it('gives the demo stylesheet its own token colours for what the bundle marks up', async () => {
    // A stylesheet is an all-or-nothing override, so the theme that ships one
    // owns the highlighter's colours too. Without these the bundle would still
    // run and every token would come out the colour of the code around it.
    const css = await themedText('/theme/style.css');

    assert.match(css, /--code-keyword:/, 'the demo stylesheet has no highlighting palette');
    assert.match(css, /\.hljs-addition \{/, 'the demo stylesheet has no diff treatment');
  });

  it('serves the packaged bundle, because the demo theme has no static of its own', async () => {
    const response = await fetch(new URL('/theme/highlight.js', themed.origin));
    assert.equal(response.status, 200);

    const packaged = await readFile(
      path.join(PACKAGED_THEME_DIR, 'static', 'highlight.js'),
      'utf8',
    );
    assert.equal(await response.text(), packaged);
  });
});

describe('the demo content', () => {
  it('paginates the posts page at the configured postsPerPage', async () => {
    const body = await text('/posts/');
    assert.match(body, /class="pagination"/, 'the listing is not paginated');

    // `postsPerPage` is 2 and five posts are published, so there is a page 2
    // and a page 3 to page through.
    assert.match(await text('/posts/page/2/'), /<div class="feed h-feed">/);
    assert.match(await text('/posts/page/3/'), /<div class="feed h-feed">/);
  });

  it('gives the person its posts name an archive, once there is an account (TASK-67)', async () => {
    // Every demo post says `author: Andrew Shell`, which is a display name
    // rather than a login — what a file written before decision-14 holds. With
    // a user answering to it, that name reads as that user: their posts land
    // on their archive and the byline links to it. Without one — which is what
    // a fresh checkout has, because `data/` is not in git — the name is still
    // printed, it simply links nowhere.
    const andrew = await createUser({
      dataDir: demo.dataDir,
      username: 'andrew',
      password: 'a password for the demo',
    });
    await setUserProfile({
      dataDir: demo.dataDir,
      userId: andrew.id,
      profile: { displayName: 'Andrew Shell', bio: 'Writes the CMS this runs on.' },
    });

    const archive = await text('/author/andrew/');
    assert.match(archive, /Andrew Shell/, 'the archive is headed with the profile');
    assert.match(archive, /Writes the CMS this runs on\./);
    assert.match(archive, /The theme is just templates/, 'and lists the posts they wrote');
    assert.match(archive, /href="\/author\/andrew\/page\/2\/"/, 'paginated like the home page');
    assert.match(await text('/author/andrew/page/2/'), /Markdown on disk/);
    assert.doesNotMatch(archive, /A draft nobody can see/, 'but not the draft');

    assert.match(
      await text('/2026/08/markdown-on-disk/'),
      /href="\/author\/andrew\/"/,
      'and the byline on a post links to it',
    );
    assert.match(await text('/author/andrew/feed/'), /The theme is just templates/);
    assert.equal((await get('/author/nobody/')).status, 404);
  });

  it('serves the page with an explicit permalink at that permalink', async () => {
    assert.match(await text('/colophon/'), /Colophon/);
  });

  it('serves the starter privacy page and links it from the footer (TASK-136)', async () => {
    assert.match(await text('/privacy/'), /not legal advice/);
    const body = await text('/colophon/');
    const footer =
      /<footer>([\s\S]*?)<\/footer>/.exec(body.slice(body.lastIndexOf('</main>')))?.[1] ?? '';
    assert.match(footer, /<a href="\/privacy\/">Privacy<\/a>/);
  });

  it('serves the post that opted out of the dated permalink', async () => {
    assert.match(await text('/reading-the-index/'), /Reading the index/);
  });

  it('renders footnotes and fenced code in the post that carries them', async () => {
    const body = await text('/2026/07/six-tables-and-a-migration/');
    assert.match(body, /class="footnotes"/, 'markdown-it-footnote did not run');
    assert.match(body, /<code class="language-sql"/, 'the fenced block lost its language class');
  });

  it('keeps the draft off the site', async () => {
    assert.equal((await get('/2026/09/a-draft-nobody-can-see/')).status, 404);
    assert.doesNotMatch(await text('/'), /A draft nobody can see/);
    assert.doesNotMatch(await text('/posts/'), /A draft nobody can see/);
    assert.doesNotMatch(await text('/archive/'), /A draft nobody can see/);
    assert.doesNotMatch(await text('/tag/theme/'), /A draft nobody can see/);
    assert.doesNotMatch(await text('/category/general/'), /A draft nobody can see/);
  });

  it('files its posts under categories, with an archive at /category/{slug}/', async () => {
    const post = await text('/2026/08/markdown-on-disk/');
    assert.match(post, /href="\/category\/engineering\/"/, 'the post links its category');

    const archive = await text('/category/engineering/');
    assert.match(archive, /Markdown on disk/);
    assert.doesNotMatch(archive, /The theme is just templates/, 'filed elsewhere');

    assert.equal((await get('/category/nothing-is-filed-here/')).status, 404);
  });

  it('offers the same document as Markdown and as JSON', async () => {
    const markdown = await get('/2026/08/markdown-on-disk/', {
      headers: { accept: 'text/markdown' },
    });
    assert.equal(markdown.status, 200);
    assert.match(await markdown.text(), /^---\ntitle: Markdown on disk\n/);

    const json = (await (await get('/2026/08/markdown-on-disk/index.json')).json()) as {
      frontMatter: { title: string };
    };
    assert.equal(json.frontMatter.title, 'Markdown on disk');
  });

  it('publishes a feed holding the published posts', async () => {
    const feed = (await (await get('/feed/json/')).json()) as { items: { title: string }[] };
    assert.ok(feed.items.length >= 5, `the feed holds only ${String(feed.items.length)} items`);
    assert.ok(!feed.items.some((item) => item.title === 'A draft nobody can see'));

    // The RSS feed at `/feed/` is what a subscriber of a WordPress site holds.
    const rss = await (await get('/feed/')).text();
    assert.match(rss, /^<\?xml version="1\.0" encoding="utf-8"\?>\n<rss version="2\.0"/);
    assert.equal((rss.match(/<item>/g) ?? []).length, feed.items.length);
    assert.ok(!rss.includes('A draft nobody can see'));
  });
});

/**
 * The demo's Reading settings (TASK-74) and the two page kinds they turn on
 * (TASK-85): `site.json` names About as the homepage and Posts as the posts
 * page, so `/` is the About page's title and words (TASK-317) and the
 * listing lives at `/posts/`. The Archive page says `archive: true`, and is
 * the whole archive grouped by month.
 */
describe('the demo front page and archive page', () => {
  it('serves the About page at /, its title and words and nothing else', async () => {
    const body = await text('/');

    assert.match(body, /<h2 class="section-title">About<\/h2>/, 'the homepage’s own title');
    assert.match(body, /The demo site exists so the CMS/, 'the homepage’s own words');
    assert.doesNotMatch(body, /Recent Posts|feed-title|front-links/, 'the posts are listed');
  });

  it('redirects the About page’s own permalink to /', async () => {
    const response = await get('/about/', { redirect: 'manual' });
    assert.equal(response.status, 301);
    assert.equal(response.headers.get('location'), '/');
  });

  it('lists every published post by month on the archive page', async () => {
    const body = await text('/archive/');

    assert.match(body, /puts every published post below/, 'the page’s own words');
    assert.match(body, /<h2>September 2026<\/h2>\s*<ol class="list-none">/);
    assert.match(body, /<h2>August 2026<\/h2>/);
    assert.match(body, /<a href="\/reading-the-index\/">/, 'the oldest post is missing');

    // Newest month first, and the pages are not on it: an archive is the posts.
    const months = [...body.matchAll(/<h2>(\w+ 2026)<\/h2>/g)].map((match) => match[1]);
    assert.deepEqual(months, ['September 2026', 'August 2026', 'July 2026', 'June 2026']);
    assert.doesNotMatch(body, /<a href="\/colophon\/"><span>/);
  });
});

/**
 * The contact page is the demo's only page that asks for a form, and the only
 * place the demo exercises TASK-56 at all. What is asserted here is what a
 * visitor can see: the form is under the page, the page is reachable from the
 * menu, and the address the message goes to is not anywhere in the bytes.
 */
describe('the demo contact page', () => {
  it('renders the contact form under the page content', async () => {
    const body = await text('/contact/');

    assert.match(body, new RegExp(`action="${CONTACT_POST_PATH}"`), 'the form posts to the CMS');
    for (const field of [
      CONTACT_FIELDS.name,
      CONTACT_FIELDS.email,
      CONTACT_FIELDS.subject,
      CONTACT_FIELDS.message,
    ]) {
      assert.match(body, new RegExp(`name="${field}"`), `the form has no ${field} field`);
    }
  });

  it('puts the contact page in the site navigation', async () => {
    const body = await text('/');

    assert.match(body, /<nav class="site-nav"/, 'the demo renders no menu at all');
    assert.match(body, /<a href="\/contact\/"[^>]*>Contact<\/a>/, 'the menu has no contact item');
  });

  it('keeps the address a message goes to out of the HTML', async () => {
    const { contact_email: contactEmail } = await demo.cms.settings.values(SITE);
    assert.notEqual(contactEmail, '', 'the demo configures no contact address to look for');

    // Both what a visitor asks for and what the form itself is rendered into:
    // the address is read when a submission arrives and reaches no template.
    assert.doesNotMatch(await text('/contact/'), new RegExp(contactEmail));
    assert.doesNotMatch(await text('/'), new RegExp(contactEmail));
  });
});

/**
 * Code highlighting (TASK-86), on the demo as it ships.
 *
 * The packaged base layout loads `/theme/highlight.js` on a page whose rendered
 * body holds a `language-` class and on no other page, so the demo is where
 * that is worth proving end to end: one post has three fenced blocks on it and
 * another has none, and both are served by the same layout.
 */
describe('the demo highlights code where there is code', () => {
  /** The post with fenced SQL, TypeScript and a diff in it. */
  const WITH_CODE = '/2026/07/six-tables-and-a-migration/';

  /** A post of the same shape with nothing fenced in it. */
  const WITHOUT_CODE = '/2026/08/one-url-many-representations/';

  it('marks the fenced blocks up for the highlighter to find', async () => {
    const body = await text(WITH_CODE);

    for (const language of ['sql', 'typescript', 'diff']) {
      assert.match(
        body,
        new RegExp(`<pre tabindex="0"><code class="language-${language}">`),
        `the post has no ${language} block, or it lost its class`,
      );
    }
  });

  it('loads the highlighter there and nowhere else', async () => {
    assert.match(
      await text(WITH_CODE),
      /<script src="\/theme\/highlight\.js\?v=[0-9a-f]{12}" defer><\/script>/,
    );
    const withoutCode = await text(WITHOUT_CODE);
    assert.doesNotMatch(withoutCode, /highlight\.js/, 'a post with no code ships JavaScript');
    assert.deepEqual(
      [
        ...withoutCode.matchAll(
          /<script(?![^>]*(?:application\/ld\+json|speculationrules))[^>]*>/g,
        ),
      ].map(([tag]) => /src="([^"?]*)/.exec(tag)?.[1] ?? '(inline)'),
      ['/theme/interact.js'],
      'and no script but Like, Boost and Reply',
    );
    assert.doesNotMatch(await text('/'), /highlight\.js/);
  });
});

describe('the demo example plugins (decision-33)', () => {
  const PLUGINS_DIR = fileURLToPath(new URL('../plugins', import.meta.url));
  const HELLO = '@geekity-demo/plugin-hello';
  const GREETINGS = '@geekity-demo/plugin-greetings';

  /** Write the enabled set into the running copy's site.json, as a hand edit. */
  async function enable(names: string[]): Promise<void> {
    const file = path.join(demo.contentDir, '_data', 'site.json');
    const settings = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    settings['plugins'] = Object.fromEntries(names.map((name) => [name, { enabled: true }]));
    await writeFile(file, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  }

  after(() => enable([]));

  it('serves /plugin-hello/ only while hello and what it requires are enabled', async () => {
    const control = await get('/plugin-hello-was-never-here/');
    const controlBody = (await control.text()).replaceAll('/plugin-hello-was-never-here/', '');

    const disabled = await get('/plugin-hello/');
    assert.equal(disabled.status, 404);
    assert.equal(
      (await disabled.text()).replaceAll('/plugin-hello/', ''),
      controlBody,
      'a disabled plugin route answers what an absent path answers',
    );

    await enable([HELLO]);
    assert.equal((await get('/plugin-hello/')).status, 404, 'hello runs without greetings');

    await enable([HELLO, GREETINGS]);
    assert.equal(
      await text('/plugin-hello/'),
      `Hello from a plugin, on host API version ${String(HOST_API_VERSION)}.\n`,
      'the route is served on the next request, with no restart',
    );

    await enable([GREETINGS]);
    assert.equal((await get('/plugin-hello/')).status, 404, 'disabling takes effect at once');
  });

  it('imports nothing from core but @geekity/cms/plugin', async () => {
    const specifiers: string[] = [];
    for (const name of ['hello.ts', 'greetings.ts']) {
      const source = await readFile(path.join(PLUGINS_DIR, name), 'utf8');
      for (const [, from, dynamic] of source.matchAll(
        /\bfrom\s+'([^']+)'|\bimport\s*\(?\s*'([^']+)'/g,
      )) {
        const specifier = from ?? dynamic;
        if (specifier !== undefined) specifiers.push(specifier);
      }
    }
    assert.deepEqual([...new Set(specifiers)], ['@geekity/cms/plugin']);
  });
});
