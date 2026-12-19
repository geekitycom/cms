import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { csrfField, sandbox, signedIn } from '../admin/__testing__/harness.ts';
import type { Cms } from '../index.ts';
import { definePlugin, HOST_API_VERSION } from '../plugin.ts';
import type { Plugin, PluginHost } from '../plugin.ts';

const box = sandbox();
after(() => box.cleanup());

const ROLL = 'https://public.example/blogroll.opml';

interface SiteOptions {
  readonly blogrollOpml?: string;
  readonly fetched?: boolean;
  readonly homepage?: string;
  readonly plugins?: Plugin[];
}

async function site({
  blogrollOpml = ROLL,
  fetched = true,
  homepage = '',
  plugins = [],
}: SiteOptions = {}): Promise<{ cms: Cms; contentDir: string }> {
  const contentDir = await box.dir('geekity-blogroll-content-');
  const dataDir = await box.dir('geekity-blogroll-data-');
  await mkdir(path.join(contentDir, '_data'), { recursive: true });
  await mkdir(path.join(contentDir, 'pages'), { recursive: true });
  await writeFile(
    path.join(contentDir, '_data', 'site.json'),
    JSON.stringify({
      title: 'Engines',
      followingOpml: 'https://public.example/index.opml',
      blogrollOpml,
      homepage,
      plugins: Object.fromEntries(plugins.map(({ name }) => [name, { enabled: true }])),
    }),
  );
  await writeFile(
    path.join(contentDir, 'pages', 'blogroll.md'),
    '---\ntitle: Blogroll\npermalink: /blogroll/\nblogroll: true\n---\n\nBlogs I read.\n',
  );
  await writeFile(
    path.join(contentDir, 'pages', 'about.md'),
    '---\ntitle: About\npermalink: /about/\n---\n\nAbout us.\n',
  );
  await writeFile(
    path.join(contentDir, 'pages', 'everything.md'),
    '---\ntitle: Everything\npermalink: /everything/\nupdated: 2026-12-19T22:26:13.668Z\narchive: true\nblogroll: true\ncontact: true\n---\n\nAll of it.\n',
  );
  await mkdir(path.join(contentDir, 'posts'), { recursive: true });
  await writeFile(
    path.join(contentDir, 'posts', 'first.md'),
    '---\ntitle: First\ndate: 2026-12-01\n---\n\nHello.\n',
  );
  const stored = (source: string, text: string) => ({
    source,
    list: {
      feeds: [
        { text, xmlUrl: 'https://brine.example/rss', htmlUrl: 'https://brine.example/' },
        { text: 'Feed only', xmlUrl: 'https://feed.example/rss' },
      ],
      fetchedAt: '2026-12-19T20:00:00.000Z',
      changedAt: '2026-12-19T18:00:00.000Z',
      opmlUrl: source,
    },
  });
  await writeFile(
    path.join(dataDir, 'following.json'),
    JSON.stringify(stored('https://public.example/index.opml', 'Somebody followed')),
  );
  if (fetched) {
    await writeFile(
      path.join(dataDir, 'blogroll.json'),
      JSON.stringify(stored(ROLL, 'Brine & <co>')),
    );
  }
  return { cms: await box.open({ contentDir, dataDir, plugins }), contentDir };
}

async function page(cms: Cms, pathname: string): Promise<string> {
  const response = await cms.app.request(pathname);
  assert.equal(response.status, 200, pathname);
  return await response.text();
}

function sectionOf(html: string): string {
  return /<section class="blogroll"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
}

describe('a page that says blogroll: true', () => {
  it('dates itself after the blogroll, the archive and the contact form', async () => {
    const { cms } = await site();
    const html = await page(cms, '/everything/');
    const order = [
      'class="e-content"',
      'class="archive"',
      'class="blogroll"',
      'id="contact"',
      'class="page-meta"',
    ];
    const places = order.map((mark) => html.indexOf(mark));
    assert.ok(
      places.every((place) => place > 0),
      `${order.join()} at ${places.join()}`,
    );
    assert.deepEqual(
      places,
      places.toSorted((a, b) => a - b),
    );
    assert.equal(html.split('class="page-meta"').length, 2, 'the date line is drawn once');
  });

  it('lists the sites on the blogroll in HTML, Markdown and Gemini', async () => {
    const { cms } = await site();

    const html = sectionOf(await page(cms, '/blogroll/'));
    assert.match(html, /<a href="https:\/\/brine\.example\/">Brine &amp; &lt;co&gt;<\/a>/);
    assert.match(html, /<a href="https:\/\/feed\.example\/rss">Feed only<\/a>/);

    const markdown = await page(cms, '/blogroll/index.md');
    assert.match(
      markdown,
      /Blogs I read\.\n\n- \[Brine & \\<co\\>\]\(https:\/\/brine\.example\/\)\n- \[Feed only\]/,
    );

    const gemini = await page(cms, '/blogroll/index.gmi');
    assert.match(gemini, /^=> https:\/\/brine\.example\/ Brine & <co>$/m);
    assert.match(gemini, /^=> https:\/\/feed\.example\/rss Feed only$/m);
  });

  it('is the only page with the list', async () => {
    const { cms } = await site();
    for (const pathname of ['/about/', '/about/index.md', '/about/index.gmi']) {
      assert.doesNotMatch(await page(cms, pathname), /brine\.example/, pathname);
    }
  });

  it('lists nothing without a fetched blogroll, whatever the site follows', async () => {
    for (const options of [{ blogrollOpml: '' }, { fetched: false }]) {
      const { cms } = await site(options);
      for (const pathname of ['/blogroll/', '/blogroll/index.md', '/blogroll/index.gmi']) {
        assert.doesNotMatch(await page(cms, pathname), /Somebody followed|brine/, pathname);
      }
      assert.equal(sectionOf(await page(cms, '/blogroll/')), '');
    }
  });

  it('keeps the head’s blogroll link whole when it is the homepage', async () => {
    const { cms } = await site({ homepage: 'blogroll' });
    const html = await page(cms, '/');
    assert.match(sectionOf(html), /brine\.example/);
    assert.match(html, /<link rel="blogroll"[^>]*recommendations\.opml">/);

    const unset = await site({ homepage: 'blogroll', blogrollOpml: '' });
    assert.doesNotMatch(await page(unset.cms, '/'), /rel="blogroll"/);
  });
});

describe('the editor’s Blogroll box', () => {
  const BOX = /<input[^>]*type="checkbox"[^>]*name="blogroll"|name="blogroll"[^>]*type="checkbox"/;

  async function saved(
    cms: Cms,
    contentDir: string,
    slug: string,
    changes: Record<string, string>,
  ): Promise<{ html: string; file: string }> {
    const agent = await signedIn(cms);
    const html = await (await agent.get(`/admin/pages/${slug}`)).text();
    const hidden = /<input type="hidden" name="blogroll" value="on"/.test(html);
    const hash = /name="hash"[^>]*value="([^"]*)"/.exec(html)?.[1] ?? '';
    const response = await agent.post(`/admin/pages/${slug}`, {
      csrf_token: csrfField(html) ?? '',
      title: 'Renamed',
      slug,
      permalink: `/${slug}/`,
      hash,
      body: 'Words.',
      action: 'update',
      ...(hidden ? { blogroll: 'on' } : {}),
      ...changes,
    });
    assert.equal(response.status, 303);
    return { html, file: await readFile(path.join(contentDir, 'pages', `${slug}.md`), 'utf8') };
  }

  it('writes and removes the key while a blogroll address is set', async () => {
    const ticking = await site();
    const ticked = await saved(ticking.cms, ticking.contentDir, 'about', { blogroll: 'on' });
    assert.match(ticked.html, BOX);
    assert.match(ticked.file, /^blogroll: true$/m);

    const clearing = await site();
    const cleared = await saved(clearing.cms, clearing.contentDir, 'blogroll', {});
    assert.doesNotMatch(cleared.file, /^blogroll:/m);
  });

  it('is not offered without an address, and a save keeps what the page said', async () => {
    const kept = await site({ blogrollOpml: '' });
    const listing = await saved(kept.cms, kept.contentDir, 'blogroll', {});
    assert.doesNotMatch(listing.html, BOX);
    assert.match(listing.file, /^title: Renamed$/m);
    assert.match(listing.file, /^blogroll: true$/m);

    const plain = await site({ blogrollOpml: '' });
    const other = await saved(plain.cms, plain.contentDir, 'about', {});
    assert.doesNotMatch(other.html, /name="blogroll"/);
    assert.doesNotMatch(other.file, /^blogroll:/m);
  });
});

describe('a plugin’s blogroll element', () => {
  type Read = Parameters<PluginHost['blogroll']>[0];

  function enhancer(read: Read, name = '@test/plugin-river'): Plugin {
    return definePlugin({
      name,
      version: '1.0.0',
      label: name,
      description: 'Draws a live blogroll.',
      hostApi: HOST_API_VERSION,
      register(host) {
        host.blogroll(read);
      },
    });
  }

  const river: Read = ({ opmlUrl }) => ({
    element: { name: 'river-blogroll', attributes: { opml: `${opmlUrl}?a=1&b="2"` } },
    headEnd: [
      { tag: 'link', attributes: { rel: 'stylesheet', href: 'https://river.example/river.css' } },
      {
        tag: 'script',
        src: 'https://river.example/river-blogroll.js',
        attributes: { type: 'module' },
      },
    ],
  });

  it('goes around the list, with its tags on that page alone', async () => {
    const { cms } = await site({ plugins: [enhancer(river)] });
    const html = await page(cms, '/blogroll/');

    assert.match(
      sectionOf(html),
      /<river-blogroll opml="https:\/\/public\.example\/blogroll\.opml\?a=1&amp;b=&quot;2&quot;">\s*<ul>[\s\S]*brine\.example[\s\S]*<\/ul>\s*<\/river-blogroll>/,
    );
    const head = html.slice(0, html.indexOf('</head>'));
    assert.match(head, /<script src="https:\/\/river\.example\/river-blogroll\.js" type="module">/);
    assert.match(head, /river\.example\/river\.css/);

    for (const pathname of [
      '/',
      '/about/',
      '/blogroll/index.md',
      '/blogroll/index.gmi',
      '/blogroll/index.json',
    ]) {
      assert.doesNotMatch(await page(cms, pathname), /river/, pathname);
    }
  });

  it('is not asked for while there is no blogroll', async () => {
    let asked = 0;
    const counting = enhancer((context) => {
      asked += 1;
      return river(context);
    });
    const { cms } = await site({ plugins: [counting], fetched: false });
    assert.doesNotMatch(await page(cms, '/blogroll/'), /river/);
    assert.equal(asked, 0);
  });

  it('leaves the plain list when it offers nothing, throws or is not valid', async (t) => {
    t.mock.method(console, 'warn', () => undefined);
    const refused: Read[] = [
      () => undefined,
      () => {
        throw new Error('no settings');
      },
      () => ({ element: { name: 'script' } }),
      () => ({ element: { name: 'x-y><script' } }),
      () => ({ element: { name: 'river-blogroll', attributes: { onclick: 'steal()' } } }),
    ];
    for (const read of refused) {
      const { cms } = await site({ plugins: [enhancer(read)] });
      assert.match(sectionOf(await page(cms, '/blogroll/')), /aria-label="Blogroll">\s*<ul>/);
    }
  });

  it('is the first plugin’s that offers one', async () => {
    const { cms } = await site({
      plugins: [
        enhancer(() => undefined, '@test/plugin-a'),
        enhancer(() => ({ element: { name: 'b-roll' } }), '@test/plugin-b'),
        enhancer(() => ({ element: { name: 'c-roll' } }), '@test/plugin-c'),
      ],
    });
    const html = await page(cms, '/blogroll/');
    assert.match(html, /<b-roll>/);
    assert.doesNotMatch(html, /<c-roll>/);
  });
});
