import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { createCms } from '../index.ts';
import type { Cms, GeekityConfig } from '../index.ts';
import { shared } from './__testing__/shared.ts';

const started: Cms[] = [];
const temporaryDirs: string[] = [];

after(async () => {
  for (const instance of started) await instance.close();
  await Promise.all(temporaryDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function temporaryDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  temporaryDirs.push(dir);
  return dir;
}

async function writeTree(root: string, files: Record<string, string>): Promise<void> {
  for (const [relative, contents] of Object.entries(files)) {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents, 'utf8');
  }
}

/** A synced CMS over a content directory holding `files`, with the watcher off. */
async function site(
  files: Record<string, string>,
  config: GeekityConfig = {},
): Promise<{ cms: Cms; contentDir: string }> {
  const contentDir = await temporaryDir('geekity-negotiate-content-');
  const dataDir = await temporaryDir('geekity-negotiate-data-');
  await writeTree(contentDir, files);

  const instance = createCms({
    contentDir,
    dataDir,
    watch: false,
    baseUrl: 'https://example.com',
    ...config,
  });
  started.push(instance);
  await instance.sync();
  return { cms: instance, contentDir };
}

const sharedSite = shared(site);

/** The file text of the one post every test in here negotiates over. */
const HELLO_FILE = [
  '---',
  'title: Hello, World!',
  "date: '2026-09-02T09:00:00Z'",
  "updated: '2026-09-04T11:30:00Z'",
  'permalink: /2026/09/hello/',
  'tags:',
  '  - introductions',
  'description: The first post.',
  'series: notebook',
  '---',
  '',
  'A *file-first* CMS.',
  '',
].join('\n');

const HELLO = { 'posts/2026-09-02-hello.md': HELLO_FILE };

function feedsYaml(
  feeds: readonly (readonly [url: string, title: string, type: string])[],
): string {
  return [
    'feeds:',
    ...feeds.flatMap(([url, title, type]) => [
      `  - url: ${url}`,
      `    title: ${title}`,
      `    type: ${type}`,
    ]),
  ].join('\n');
}

function siteFeeds(title: string): [url: string, title: string, type: string][] {
  return [
    ['/feed/', title, 'application/rss+xml'],
    ['/feed/atom/', title, 'application/atom+xml'],
    ['/feed/json/', title, 'application/feed+json'],
    ['/comments/feed/', `${title} comments`, 'application/rss+xml'],
  ];
}

const SITE_FEEDS_YAML = feedsYaml(siteFeeds('Geekity'));

const SITE_FEEDS = [
  '- [Geekity (RSS)](/feed/)',
  '- [Geekity (Atom)](/feed/atom/)',
  '- [Geekity (JSON Feed)](/feed/json/)',
  '- [Geekity comments (RSS)](/comments/feed/)',
];

const HELLO_MARKDOWN = [
  HELLO_FILE.replace(
    'series: notebook\n---\n\n',
    `series: notebook\nhome: /index.md\n${SITE_FEEDS_YAML}\n---\n\n# Hello, World!\n\n`,
  ),
  '## Filed under',
  '',
  '- [Tag: introductions](/tag/introductions/index.md)',
  '',
  '## Feeds',
  '',
  ...SITE_FEEDS,
  '',
].join('\n');

describe('the Markdown representation', () => {
  it('serves the stored file under its title as a heading, front matter included', async () => {
    const { cms } = await sharedSite(HELLO);

    const response = await cms.app.request('/2026/09/hello/', {
      headers: { accept: 'text/markdown' },
    });
    const body = await response.text();

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^text\/markdown;\s*charset=utf-8$/);
    assert.equal(body, HELLO_MARKDOWN);
  });

  it('adds no heading to a note, or to a body that already opens with one', async () => {
    const note = `---\ndate: '2026-09-05T09:00:00Z'\npermalink: /note/\n---\n\nJust a thought.\n`;
    const headed = `---\ntitle: Headed\ndate: '2026-09-06T09:00:00Z'\npermalink: /headed/\n---\n\n# My own heading\n\nBody.\n`;
    const { cms } = await sharedSite({ 'posts/note.md': note, 'posts/headed.md': headed });

    const markdown = async (url: string): Promise<string> =>
      (await cms.app.request(url, { headers: { accept: 'text/markdown' } })).text();

    const navigated = (file: string, neighbour: string, footer: string[]): string =>
      [
        file.replace('\n---\n\n', `\nhome: /index.md\n${neighbour}\n${SITE_FEEDS_YAML}\n---\n\n`),
        '## More posts',
        '',
        ...footer,
        '',
      ].join('\n');
    assert.equal(
      await markdown('/note/'),
      navigated(note, 'urlNext: /headed/index.md', [
        '- [Next: Headed](/headed/index.md)',
        '',
        '## Feeds',
        '',
        ...SITE_FEEDS,
      ]),
    );
    assert.equal(
      await markdown('/headed/'),
      navigated(headed, 'urlPrev: /note/index.md', [
        '- [Previous: Just a thought.](/note/index.md)',
        '',
        '## Feeds',
        '',
        ...SITE_FEEDS,
      ]),
    );
  });

  it('keeps the stored body in the JSON', async () => {
    const { cms } = await sharedSite(HELLO);

    const json = (await (
      await cms.app.request('/2026/09/hello/', { headers: { accept: 'application/json' } })
    ).json()) as { markdown: string };

    assert.equal(json.markdown, 'A *file-first* CMS.');
  });

  it('serves the same file as text/plain to a reader that asks for that', async () => {
    const { cms } = await sharedSite(HELLO);

    const response = await cms.app.request('/2026/09/hello/', {
      headers: { accept: 'text/plain' },
    });

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(response.headers.get('content-disposition'), 'inline');
    assert.equal(await response.text(), HELLO_MARKDOWN);
    assert.doesNotMatch(response.headers.get('link') ?? '', /text\/plain/);
  });

  it('labels it Markdown when the request ranks text/markdown as high', async () => {
    const { cms } = await sharedSite(HELLO);

    const response = await cms.app.request('/2026/09/hello/', {
      headers: { accept: 'text/plain, text/markdown' },
    });

    assert.equal(response.headers.get('content-type'), 'text/markdown; charset=utf-8');
  });
});

describe('the JSON representation', () => {
  it('serves schema, url, front matter, markdown and html', async () => {
    const { cms } = await sharedSite(HELLO);

    const response = await cms.app.request('/2026/09/hello/', {
      headers: { accept: 'application/json' },
    });
    const body: unknown = await response.json();

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
    assert.deepEqual(body, {
      schema: 1,
      url: 'https://example.com/2026/09/hello/',
      frontMatter: {
        title: 'Hello, World!',
        date: '2026-09-02T09:00:00Z',
        updated: '2026-09-04T11:30:00Z',
        permalink: '/2026/09/hello/',
        tags: ['introductions'],
        description: 'The first post.',
        series: 'notebook',
      },
      markdown: 'A *file-first* CMS.',
      html: '<p>A <em>file-first</em> CMS.</p>\n',
    });
  });
});

describe('the extension escape hatch', () => {
  it('beats Accept', async () => {
    const { cms } = await sharedSite(HELLO);

    const markdown = await cms.app.request('/2026/09/hello/index.md', {
      headers: { accept: 'text/html' },
    });
    assert.equal(markdown.status, 200);
    assert.match(markdown.headers.get('content-type') ?? '', /^text\/markdown/);
    assert.equal(await markdown.text(), HELLO_MARKDOWN);

    const json = await cms.app.request('/2026/09/hello/index.json', {
      headers: { accept: 'text/markdown' },
    });
    assert.equal(json.status, 200);
    assert.match(json.headers.get('content-type') ?? '', /^application\/json/);
    const body = (await json.json()) as { url: string };
    assert.equal(body.url, 'https://example.com/2026/09/hello/');
  });

  it('redirects the bare .ext spelling to the index.ext one', async () => {
    const { cms } = await sharedSite({ ...HELLO, ...ARCHIVE });

    for (const [url, location] of [
      ['/2026/09/hello.md', '/2026/09/hello/index.md'],
      ['/2026/09/hello.json', '/2026/09/hello/index.json'],
      ['/2026/09/hello.json?full=1', '/2026/09/hello/index.json?full=1'],
      ['/tag/notes.md', '/tag/notes/index.md'],
      ['/page/2.json', '/page/2/index.json'],
    ] as const) {
      const response = await cms.app.request(url);
      assert.equal(response.status, 301, `${url} redirects`);
      assert.equal(response.headers.get('location'), location);
    }
  });

  it('serves the bare .ext spelling in place when the permalink has no slash', async () => {
    const { cms } = await sharedSite({
      'pages/colophon.md': '---\ntitle: Colophon\npermalink: /colophon\n---\n\nMade by hand.\n',
    });

    const response = await cms.app.request('/colophon.md');

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^text\/markdown/);
  });

  it('leaves a path that merely contains a dot alone', async () => {
    const { cms } = await sharedSite({
      'pages/notes.md': [
        '---',
        'title: Notes',
        'permalink: /notes.txt/',
        '---',
        '',
        'Still a page.',
        '',
      ].join('\n'),
    });

    const response = await cms.app.request('/notes.txt/');

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /text\/html/);
  });

  it('404s an extension on a path no document claims', async () => {
    const { cms } = await sharedSite(HELLO);

    for (const url of ['/nothing-here.md', '/nothing-here/index.json']) {
      assert.equal((await cms.app.request(url)).status, 404, `${url} is not found`);
    }
  });
});

describe('choosing from Accept', () => {
  it('gives HTML to a request that expresses no preference', async () => {
    const { cms } = await sharedSite(HELLO);

    for (const headers of [
      {},
      { accept: '*/*' },
      { accept: '' },
      { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
    ]) {
      const response = await cms.app.request('/2026/09/hello/', { headers });
      assert.equal(response.status, 200, 'the document is served');
      assert.match(
        response.headers.get('content-type') ?? '',
        /^text\/html/,
        `${JSON.stringify(headers)} gets HTML`,
      );
    }
  });

  it('honours q-values rather than header order', async () => {
    const { cms } = await sharedSite(HELLO);

    for (const [accept, expected] of [
      ['text/html;q=0.5, text/markdown;q=0.9', /^text\/markdown/],
      ['application/json;q=0.2, text/html;q=0.3', /^text\/html/],
      ['text/*', /^text\/html/],
      ['application/*', /^application\/json/],
      ['text/html;q=0, application/json', /^application\/json/],
    ] as const) {
      const response = await cms.app.request('/2026/09/hello/', { headers: { accept } });
      assert.match(response.headers.get('content-type') ?? '', expected, accept);
    }
  });

  it('406s a request that accepts nothing on offer, and lists the alternates', async () => {
    const { cms } = await sharedSite(HELLO);

    const response = await cms.app.request('/2026/09/hello/', {
      headers: { accept: 'image/png, application/pdf' },
    });
    const body: unknown = await response.json();

    assert.equal(response.status, 406);
    assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
    assert.equal(response.headers.get('vary'), 'Accept, Accept-Encoding');
    assert.deepEqual((body as { alternates: unknown }).alternates, [
      { type: 'text/html', url: '/2026/09/hello/' },
      { type: 'text/markdown', url: '/2026/09/hello/index.md' },
      { type: 'text/gemini', url: '/2026/09/hello/index.gmi' },
      { type: 'application/json', url: '/2026/09/hello/index.json' },
    ]);
  });

  it('406s when every acceptable type is refused with q=0', async () => {
    const { cms } = await sharedSite(HELLO);

    const response = await cms.app.request('/2026/09/hello/', {
      headers: { accept: '*/*;q=0' },
    });

    assert.equal(response.status, 406);
  });
});

describe('validators and alternates', () => {
  it('advertises Vary and the other representations on every representation', async () => {
    const { cms } = await site(HELLO);

    // Every representation of a document also advertises /llms.txt and where a webmention
    // about it is sent, because a sender should not have to parse a page — or
    // ask for the HTML one — to find the endpoint (TASK-51).
    const shared =
      ', </llms.txt>; rel="describedby"; type="text/markdown", </_geekity/webmention>; rel="webmention"';

    for (const [accept, expected] of [
      [
        'text/html',
        `</2026/09/hello/index.md>; rel="alternate"; type="text/markdown", </2026/09/hello/index.gmi>; rel="alternate"; type="text/gemini", </2026/09/hello/index.json>; rel="alternate"; type="application/json"${shared}`,
      ],
      [
        'text/markdown',
        `</2026/09/hello/>; rel="alternate"; type="text/html", </2026/09/hello/index.gmi>; rel="alternate"; type="text/gemini", </2026/09/hello/index.json>; rel="alternate"; type="application/json"${shared}`,
      ],
      [
        'application/json',
        `</2026/09/hello/>; rel="alternate"; type="text/html", </2026/09/hello/index.md>; rel="alternate"; type="text/markdown", </2026/09/hello/index.gmi>; rel="alternate"; type="text/gemini"${shared}`,
      ],
    ] as const) {
      const response = await cms.app.request('/2026/09/hello/', { headers: { accept } });
      assert.equal(
        response.headers.get('vary'),
        'Accept, Accept-Encoding',
        `${accept} varies on Accept`,
      );
      assert.equal(response.headers.get('link'), expected, `${accept} links its alternates`);
    }
  });

  it('gives each representation its own ETag, and the JSON a Last-Modified', async () => {
    const { cms } = await sharedSite(HELLO);
    const etags = new Set<string>();

    for (const accept of ['text/html', 'text/markdown', 'application/json']) {
      const response = await cms.app.request('/2026/09/hello/', { headers: { accept } });
      const etag = response.headers.get('etag');

      assert.ok(etag !== null, `${accept} carries an ETag`);
      assert.match(etag, /^"[0-9a-f]{32}"$/, `${accept} has a quoted hex ETag`);
      etags.add(etag);
      assert.equal(
        response.headers.get('last-modified'),
        accept === 'application/json' ? new Date('2026-09-04T11:30:00Z').toUTCString() : null,
        `${accept} reports the updated date only when the file is all it shows`,
      );
    }

    assert.equal(etags.size, 3, 'the three representations do not share a validator');
  });

  it('answers 304 with an empty body when If-None-Match still matches', async () => {
    const { cms } = await sharedSite(HELLO);

    for (const accept of ['text/html', 'text/markdown', 'application/json']) {
      const first = await cms.app.request('/2026/09/hello/', { headers: { accept } });
      const etag = first.headers.get('etag') ?? '';

      const second = await cms.app.request('/2026/09/hello/', {
        headers: { accept, 'if-none-match': etag },
      });

      assert.equal(second.status, 304, `${accept} revalidates to 304`);
      assert.equal(await second.text(), '', `${accept} sends no body`);
      assert.equal(second.headers.get('etag'), etag, `${accept} repeats the validator`);
      assert.equal(second.headers.get('vary'), 'Accept, Accept-Encoding');
    }
  });

  it('does not honour one representation ETag for another', async () => {
    const { cms } = await sharedSite(HELLO);
    const markdown = await cms.app.request('/2026/09/hello/', {
      headers: { accept: 'text/markdown' },
    });

    const response = await cms.app.request('/2026/09/hello/', {
      headers: { accept: 'application/json', 'if-none-match': markdown.headers.get('etag') ?? '' },
    });

    assert.equal(response.status, 200);
  });

  it('answers 304 to a fresh If-Modified-Since and 200 to a stale one', async () => {
    const { cms } = await sharedSite(HELLO);

    const fresh = await cms.app.request('/2026/09/hello/', {
      headers: {
        accept: 'application/json',
        'if-modified-since': new Date('2026-09-05T00:00:00Z').toUTCString(),
      },
    });
    assert.equal(fresh.status, 304);

    const stale = await cms.app.request('/2026/09/hello/', {
      headers: {
        accept: 'application/json',
        'if-modified-since': new Date('2026-09-03T00:00:00Z').toUTCString(),
      },
    });
    assert.equal(stale.status, 200);
  });
});

/** A post file, for the listing tests. */
function post(title: string, date: string, permalink: string, tags: string[] = []): string {
  const tagLines = tags.length === 0 ? '' : `tags:\n${tags.map((t) => `  - ${t}`).join('\n')}\n`;
  return `---\ntitle: ${title}\ndate: '${date}'\npermalink: ${permalink}\n${tagLines}---\n\nBody of ${title}.\n`;
}

const ARCHIVE = {
  '_data/site.json': JSON.stringify({ title: 'Archive', postsPerPage: 2 }),
  'posts/one.md': post('One', '2026-09-03T09:00:00Z', '/one/', ['notes']),
  'posts/two.md': post('Two', '2026-09-02T09:00:00Z', '/two/', ['notes']),
  'posts/three.md': post('Three', '2026-09-01T09:00:00Z', '/three/'),
  'posts/hidden.md': `---\ntitle: Hidden\ndate: '2026-08-04T09:00:00Z'\npermalink: /hidden/\ndraft: true\n---\n\nNo.\n`,
};

describe('listings', () => {
  it('serves an array of summaries with no markdown or html', async () => {
    const { cms } = await sharedSite(ARCHIVE);

    const response = await cms.app.request('/', { headers: { accept: 'application/json' } });
    const body: unknown = await response.json();

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
    assert.deepEqual(body, [
      {
        schema: 1,
        url: 'https://example.com/one/',
        frontMatter: {
          title: 'One',
          date: '2026-09-03T09:00:00Z',
          permalink: '/one/',
          tags: ['notes'],
        },
      },
      {
        schema: 1,
        url: 'https://example.com/two/',
        frontMatter: {
          title: 'Two',
          date: '2026-09-02T09:00:00Z',
          permalink: '/two/',
          tags: ['notes'],
        },
      },
    ]);
  });

  it('includes markdown and html when ?full=1 asks for them', async () => {
    const { cms } = await sharedSite(ARCHIVE);

    const response = await cms.app.request('/?full=1', {
      headers: { accept: 'application/json' },
    });
    const body = (await response.json()) as { markdown?: string; html?: string }[];

    assert.equal(body.length, 2);
    assert.equal(body[0]?.markdown, 'Body of One.');
    assert.equal(body[0]?.html, '<p>Body of One.</p>\n');
  });

  it('negotiates later pages and tag archives too', async () => {
    const { cms } = await sharedSite(ARCHIVE);

    const second = (await (
      await cms.app.request('/page/2/', { headers: { accept: 'application/json' } })
    ).json()) as { url: string }[];
    assert.deepEqual(
      second.map((item) => item.url),
      ['https://example.com/three/'],
    );

    const tagged = (await (
      await cms.app.request('/tag/notes/', { headers: { accept: 'application/json' } })
    ).json()) as { url: string }[];
    assert.deepEqual(
      tagged.map((item) => item.url),
      ['https://example.com/one/', 'https://example.com/two/'],
    );
  });

  it('answers the .json extension on a listing URL', async () => {
    const { cms } = await sharedSite(ARCHIVE);

    for (const url of ['/index.json', '/page/2/index.json', '/tag/notes/index.json']) {
      const response = await cms.app.request(url, { headers: { accept: 'text/html' } });
      assert.equal(response.status, 200, `${url} resolves`);
      assert.match(response.headers.get('content-type') ?? '', /^application\/json/, url);
      assert.ok(Array.isArray(await response.json()), `${url} is an array`);
    }
  });

  it('406s what a listing does not offer, listing the alternates that have a URL', async () => {
    const { cms } = await sharedSite(ARCHIVE);

    const response = await cms.app.request('/', { headers: { accept: 'image/png' } });
    const body = (await response.json()) as { alternates: unknown };

    assert.equal(response.status, 406);
    assert.deepEqual(body.alternates, [
      { type: 'text/html', url: '/' },
      { type: 'text/markdown', url: '/index.md' },
      { type: 'text/gemini', url: '/index.gmi' },
      { type: 'application/json', url: '/index.json' },
    ]);
  });

  it('links the Markdown and JSON alternates from a listing, and revalidates', async () => {
    const { cms } = await sharedSite(ARCHIVE);

    const html = await cms.app.request('/tag/notes/');
    assert.equal(
      html.headers.get('link'),
      '</tag/notes/index.md>; rel="alternate"; type="text/markdown", </tag/notes/index.gmi>; rel="alternate"; type="text/gemini", ' +
        '</tag/notes/index.json>; rel="alternate"; type="application/json", ' +
        '</llms.txt>; rel="describedby"; type="text/markdown"',
    );

    const response = await cms.app.request('/tag/notes/', {
      headers: { accept: 'application/json' },
    });
    const etag = response.headers.get('etag') ?? '';

    assert.equal(response.headers.get('vary'), 'Accept, Accept-Encoding');
    assert.equal(
      response.headers.get('link'),
      '</tag/notes/>; rel="alternate"; type="text/html", ' +
        '</tag/notes/index.md>; rel="alternate"; type="text/markdown", </tag/notes/index.gmi>; rel="alternate"; type="text/gemini", ' +
        '</llms.txt>; rel="describedby"; type="text/markdown"',
    );
    assert.match(etag, /^"[0-9a-f]{32}"$/);

    const again = await cms.app.request('/tag/notes/', {
      headers: { accept: 'application/json', 'if-none-match': etag },
    });
    assert.equal(again.status, 304);

    const full = await cms.app.request('/tag/notes/?full=1', {
      headers: { accept: 'application/json', 'if-none-match': etag },
    });
    assert.equal(full.status, 200, 'a fuller body is a different entity');
  });

  it('still renders HTML for a listing when nothing else is asked for', async () => {
    const { cms } = await sharedSite(ARCHIVE);

    for (const accept of [undefined, '*/*', 'text/html', 'text/*']) {
      const response = await cms.app.request(
        '/tag/notes/',
        accept === undefined ? {} : { headers: { accept } },
      );
      assert.equal(response.status, 200, String(accept));
      assert.match(response.headers.get('content-type') ?? '', /^text\/html/, String(accept));
      assert.ok((await response.text()).includes('href="/one/"'));
    }
  });
});

const LONG_ARCHIVE = {
  ...ARCHIVE,
  'posts/four.md': post('Four', '2026-08-30T09:00:00Z', '/four/', ['notes']),
};

const ARCHIVE_FEEDS = [
  '- [Archive (RSS)](/feed/)',
  '- [Archive (Atom)](/feed/atom/)',
  '- [Archive (JSON Feed)](/feed/json/)',
  '- [Archive comments (RSS)](/comments/feed/)',
];

describe('a listing as Markdown (TASK-289)', () => {
  it('lists the page’s posts under its title, with the older page’s Markdown', async () => {
    const { cms } = await sharedSite(LONG_ARCHIVE);

    const response = await cms.app.request('/tag/notes/', {
      headers: { accept: 'text/markdown' },
    });

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/markdown; charset=utf-8');
    assert.equal(response.headers.get('content-disposition'), 'inline');
    assert.equal(
      await response.text(),
      [
        '---',
        'title: notes',
        'permalink: /tag/notes/',
        'home: /index.md',
        'urlNext: /tag/notes/page/2/index.md',
        feedsYaml([
          ...siteFeeds('Archive'),
          ['/tag/notes/feed/', "'Archive: notes'", 'application/rss+xml'],
          ['/tag/notes/feed/atom/', "'Archive: notes'", 'application/atom+xml'],
          ['/tag/notes/feed/json/', "'Archive: notes'", 'application/feed+json'],
        ]),
        '---',
        '',
        '# notes',
        '',
        '## Posts',
        '',
        '- [2026-09-03 One](/one/index.md)',
        '- [2026-09-02 Two](/two/index.md)',
        '',
        '## More posts',
        '',
        '- [Older posts](/tag/notes/page/2/index.md)',
        '',
        '## Feeds',
        '',
        ...ARCHIVE_FEEDS,
        '- [Archive: notes (RSS)](/tag/notes/feed/)',
        '- [Archive: notes (Atom)](/tag/notes/feed/atom/)',
        '- [Archive: notes (JSON Feed)](/tag/notes/feed/json/)',
        '',
      ].join('\n'),
    );
  });

  it('links a later page back to the newer one', async () => {
    const { cms } = await sharedSite(LONG_ARCHIVE);

    const body = await (
      await cms.app.request('/tag/notes/page/2/', { headers: { accept: 'text/markdown' } })
    ).text();

    assert.match(body, /^- \[2026-08-30 Four\]\(\/four\/index\.md\)$/m);
    assert.match(body, /^- \[Newer posts\]\(\/tag\/notes\/index\.md\)$/m);
    assert.match(body, /^urlPrev: \/tag\/notes\/index\.md$/m);
    assert.doesNotMatch(body, /Older posts/);
  });

  it('heads /page/N/ with the site’s title, and links both neighbours', async () => {
    const { cms } = await sharedSite({
      ...LONG_ARCHIVE,
      'posts/five.md': post('Five', '2026-08-29T09:00:00Z', '/five/'),
    });

    const body = await (
      await cms.app.request('/page/2/', { headers: { accept: 'text/markdown' } })
    ).text();

    assert.match(body, /\n---\n\n# Archive\n/);
    assert.match(body, /\[2026-09-01 Three\]/);
    assert.match(body, /\[Newer posts\]\(\/index\.md\)/);
    assert.match(body, /\[Older posts\]\(\/page\/3\/index\.md\)/);
  });

  it('renders the home listing under the site’s title and tagline, not llms.txt', async () => {
    const { cms } = await sharedSite({
      ...LONG_ARCHIVE,
      '_data/site.json': JSON.stringify({
        title: 'Archive',
        tagline: 'Notes, mostly',
        postsPerPage: 2,
      }),
      'llms.txt': '# A curated index\n',
    });

    const response = await cms.app.request('/', { headers: { accept: 'text/markdown' } });

    assert.equal(response.status, 200);
    assert.equal(
      await response.text(),
      [
        '---',
        'title: Archive',
        'permalink: /',
        'home: /index.md',
        'urlNext: /page/2/index.md',
        feedsYaml(siteFeeds('Archive')),
        '---',
        '',
        '# Archive',
        '',
        '> Notes, mostly',
        '',
        '## Posts',
        '',
        '- [2026-09-03 One](/one/index.md)',
        '- [2026-09-02 Two](/two/index.md)',
        '',
        '## More posts',
        '',
        '- [Older posts](/page/2/index.md)',
        '',
        '## Feeds',
        '',
        ...ARCHIVE_FEEDS,
        '',
      ].join('\n'),
    );
    assert.equal(
      await (await cms.app.request('/index.md')).text(),
      await (await cms.app.request('/', { headers: { accept: 'text/markdown' } })).text(),
      '/index.md is the same listing',
    );
  });

  it('is served at {listing}/index.md exactly as Accept serves it', async () => {
    const { cms } = await sharedSite(LONG_ARCHIVE);

    const negotiated = await (
      await cms.app.request('/tag/notes/', { headers: { accept: 'text/markdown' } })
    ).text();
    const extension = await cms.app.request('/tag/notes/index.md');

    assert.equal(extension.status, 200);
    assert.equal(extension.headers.get('content-type'), 'text/markdown; charset=utf-8');
    assert.equal(await extension.text(), negotiated);
  });

  it('answers text/plain with the same body under that label', async () => {
    const { cms } = await sharedSite(LONG_ARCHIVE);

    const markdown = await (
      await cms.app.request('/tag/notes/', { headers: { accept: 'text/markdown' } })
    ).text();
    const plain = await cms.app.request('/tag/notes/', { headers: { accept: 'text/plain' } });

    assert.equal(plain.status, 200);
    assert.equal(plain.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(plain.headers.get('content-disposition'), 'inline');
    assert.equal(await plain.text(), markdown);
    assert.doesNotMatch(plain.headers.get('link') ?? '', /text\/plain/);
  });

  it('revalidates on its own bytes, apart from the text/plain copy', async () => {
    const { cms } = await sharedSite(LONG_ARCHIVE);

    const first = await cms.app.request('/tag/notes/', { headers: { accept: 'text/markdown' } });
    const etag = first.headers.get('etag') ?? '';
    assert.match(etag, /^"[0-9a-f]{32}"$/);

    const again = await cms.app.request('/tag/notes/', {
      headers: { accept: 'text/markdown', 'if-none-match': etag },
    });
    assert.equal(again.status, 304);

    const plain = await cms.app.request('/tag/notes/', {
      headers: { accept: 'text/plain', 'if-none-match': etag },
    });
    assert.equal(plain.status, 200, 'a differently labelled body is a different entity');
  });
});
