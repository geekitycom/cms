import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { addUser } from '../admin/__testing__/users.ts';
import { sandbox } from '../admin/__testing__/harness.ts';
import type { Cms } from '../index.ts';

const box = sandbox();
after(() => box.cleanup());

const COMMENT = '0000000000000001';

function post(title: string, day: string, front = ''): string {
  return `---\ntitle: ${title}\ndate: '2026-09-${day}T09:00:00Z'\npermalink: /2026/09/${title}/\nauthor: ada\ntags: [Field & notes]\ncategories: [Big trips]\n${front}---\n\nOtters in ${title}.\n`;
}

const FILES: Record<string, string> = {
  'posts/one.md': post('one', '01'),
  'posts/two.md': post('two', '02'),
  'posts/unlisted.md': post('unlisted', '03', 'visibility: unlisted\n'),
  'posts/cafe.md':
    "---\ntitle: Café\ndate: '2026-08-01T09:00:00Z'\npermalink: /2026/08/café, à deux/\n---\n\nCoffee.\n",
  'pages/about.md': '---\ntitle: About\npermalink: /about/\n---\n\nWho writes this.\n',
  'pages/words.md': '---\ntitle: Words\npermalink: /words/\n---\n\nThe posts.\n',
  'wiki/otter.md': '---\ntitle: Otter\n---\n\nA mustelid.\n',
  '_trash/pages/binned.md': '---\ntitle: Binned\npermalink: /binned/\n---\n\nGone.\n',
  '_data/comments/one.json': JSON.stringify({
    post: '/2026/09/one/',
    comments: [
      {
        id: COMMENT,
        source: 'comment',
        kind: 'reply',
        status: 'approved',
        author: { name: 'Grace', url: null, email: null, avatar: null },
        content: { markdown: 'Yes.', html: '<p>Yes.</p>' },
        submitted: '2026-09-11T10:00:00.000Z',
        addressHash: null,
        inReplyTo: null,
        url: null,
        notify: false,
      },
    ],
  }),
};

async function write(root: string, files: Record<string, string>): Promise<void> {
  for (const [relative, contents] of Object.entries(files)) {
    const file = path.join(root, ...relative.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents, 'utf8');
  }
}

async function site(
  settings: Record<string, unknown> = {},
  { baseUrl = 'https://example.com', theme = {} as Record<string, string> } = {},
): Promise<Cms> {
  const contentDir = await box.dir('geekity-markdown-alternate-content-');
  const dataDir = await box.dir('geekity-markdown-alternate-data-');
  const themesDir = await box.dir('geekity-markdown-alternate-themes-');
  addUser({ dataDir, username: 'ada', password: 'a password of hers' });
  await write(themesDir, theme);
  await write(contentDir, {
    ...FILES,
    '_data/site.json': JSON.stringify({ title: 'Field Notes', postsPerPage: 1, ...settings }),
  });
  return await box.open({
    contentDir,
    dataDir,
    themesDir,
    baseUrl,
    now: () => new Date('2026-09-13T12:00:00Z'),
  });
}

function headLinks(html: string): string[] {
  const head = html.slice(0, html.indexOf('</head>'));
  return [
    ...head.matchAll(
      /<link rel="alternate" type="text\/markdown" href="([^"]*)" title="Markdown version">/g,
    ),
  ].map((match) => (match[1] ?? '').replaceAll('&amp;', '&').replaceAll('&#39;', "'"));
}

function headerTarget(response: Response): string | undefined {
  return /<([^>]*)>; rel="alternate"; type="text\/markdown"/.exec(
    response.headers.get('link') ?? '',
  )?.[1];
}

async function assertNames(cms: Cms, url: string, target: string): Promise<void> {
  const response = await cms.app.request(url);
  assert.equal(response.status, 200, url);
  assert.equal(headerTarget(response), target, `${url} in the Link header`);
  assert.deepEqual(headLinks(await response.text()), [target], `${url} in the head`);

  const markdown = await cms.app.request(target);
  assert.equal(markdown.status, 200, target);
  assert.equal(markdown.headers.get('content-type'), 'text/markdown; charset=utf-8', target);
}

describe('the Markdown version in the head', () => {
  it('is the Link header’s target on every kind of page', async () => {
    const cms = await site();
    const expected: [url: string, target: string][] = [
      ['/', '/index.md'],
      ['/page/2/', '/page/2/index.md'],
      ['/2026/09/one/', '/2026/09/one/index.md'],
      ['/2026/09/unlisted/', '/2026/09/unlisted/index.md'],
      ['/2026/08/caf%C3%A9%2C%20%C3%A0%20deux/', '/2026/08/caf%C3%A9%2C%20%C3%A0%20deux/index.md'],
      ['/about/', '/about/index.md'],
      ['/wiki/', '/wiki/index.md'],
      ['/wiki/otter/', '/wiki/otter/index.md'],
      ['/tag/field%20%26%20notes/', '/tag/field%20%26%20notes/index.md'],
      ['/tag/field%20%26%20notes/page/2/', '/tag/field%20%26%20notes/page/2/index.md'],
      ['/category/Big%20trips/page/2/', '/category/Big%20trips/page/2/index.md'],
      ['/author/ada/page/2/', '/author/ada/page/2/index.md'],
      ['/2026/09/page/2/', '/2026/09/page/2/index.md'],
      ['/search/', '/search/index.md'],
      ['/search/?q=otters&page=2', '/search/index.md?q=otters&page=2'],
      [`/comment/${COMMENT}/`, `/comment/${COMMENT}/index.md`],
    ];
    for (const [url, target] of expected) await assertNames(cms, url, target);
  });

  it('follows a static homepage and its posts page', async () => {
    const cms = await site({ homepage: 'about', postsPage: 'words' });
    await assertNames(cms, '/', '/index.md');
    await assertNames(cms, '/words/', '/words/index.md');
    await assertNames(cms, '/words/page/2/', '/words/page/2/index.md');
  });

  it('reaches a site theme’s own layout that extends the base', async () => {
    const cms = await site(
      { theme: 'mine', homepage: 'about' },
      {
        theme: {
          'mine/theme.json': JSON.stringify({ name: 'Mine', kind: 'site' }),
          'mine/layouts/front-page.njk':
            '{% extends "layouts/base.njk" %}{% block content %}Mine.{% endblock %}',
        },
      },
    );
    assert.match(await (await cms.app.request('/')).text(), /Mine\./);
    await assertNames(cms, '/', '/index.md');
  });

  it('carries the base path of a site in a subdirectory', async () => {
    const cms = await site({}, { baseUrl: 'https://example.com/blog' });
    const html = await (await cms.app.request('/about/')).text();
    assert.deepEqual(headLinks(html), ['/blog/about/index.md']);
  });

  it('is absent from a page with no Markdown version', async () => {
    const cms = await site();
    for (const [url, status] of [
      ['/nowhere/', 404],
      ['/binned/', 410],
    ] as const) {
      const response = await cms.app.request(url);
      assert.equal(response.status, status, url);
      assert.equal(headerTarget(response), undefined, url);
      assert.deepEqual(headLinks(await response.text()), [], url);
    }
  });
});
