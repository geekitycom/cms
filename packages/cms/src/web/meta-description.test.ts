import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { sandbox } from '../admin/__testing__/harness.ts';
import { addUser } from '../admin/__testing__/users.ts';
import type { Cms } from '../index.ts';
import { setUserProfile } from '../site/users.ts';
import { decodeEntities } from '../util/html.ts';
import { shared } from './__testing__/shared.ts';

const box = sandbox();
after(() => box.cleanup());

const TAGLINE = 'Words about words';

const CONTENT: Record<string, string> = {
  '_data/site.json': JSON.stringify({
    title: "Ada's Site",
    tagline: TAGLINE,
    url: 'https://example.com',
    author: 'ada',
    postsPerPage: 1,
  }),
  'posts/first.md':
    "---\ntitle: First\ndate: '2025-03-02T09:00:00Z'\npermalink: /2025/03/first/\nauthor: ada\ntags:\n  - rss\ncategories:\n  - rssCloud\n---\n\nFirst words.\n",
  'posts/second.md':
    "---\ntitle: Second\ndate: '2025-03-03T09:00:00Z'\npermalink: /2025/03/second/\nauthor: ada\ntags:\n  - rss\ncategories:\n  - rssCloud\n---\n\nSecond words.\n",
  'posts/repost.md': [
    '---',
    "date: '2026-11-27T09:00:00Z'",
    'permalink: /2026/11/reposted/',
    'repost-of:',
    '  url: https://joshuamorris.info/notes/2026/11/26/let-the-web-speak-markdown/',
    '  name: Let the Web Speak Markdown',
    '  author:',
    '    name: Joshua Morris',
    '  text: In October, I wrote A Markdown File Should Just Open.',
    '---',
    '',
  ].join('\n'),
  'posts/picture.md':
    "---\ntitle: Max Headroom\ndate: '2026-04-01T09:00:00Z'\npermalink: /2026/04/max-headroom/\n---\n\n![](/uploads/2026/04/max.jpg)\n\nWith all the advances in AI, where is he?\n",
  'pages/essays.md': '---\ntitle: All Essays\npermalink: /essays/\narchive: true\n---\n',
};

const site = shared(async (): Promise<Cms> => {
  const contentDir = await box.dir('geekity-meta-description-content-');
  for (const [relative, contents] of Object.entries(CONTENT)) {
    const file = path.join(contentDir, ...relative.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents, 'utf8');
  }
  const cms = await box.open({
    contentDir,
    dataDir: await box.dir('geekity-meta-description-data-'),
  });
  const user = addUser({
    dataDir: cms.config.dataDir,
    username: 'ada',
    password: 'a password of hers',
  });
  await setUserProfile({
    dataDir: cms.config.dataDir,
    userId: user.id,
    profile: { displayName: 'Ada Lovelace' },
  });
  return cms;
});

async function page(pathname: string): Promise<string> {
  const response = await (await site()).app.request(pathname);
  assert.equal(response.status, 200, `GET ${pathname} answered ${String(response.status)}`);
  return response.text();
}

function meta(html: string, key: string): string | undefined {
  const found = new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)">`).exec(html)?.[1];
  return found === undefined ? undefined : decodeEntities(found);
}

function jsonLdDescription(html: string): unknown {
  const script = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const nodes = (JSON.parse(script ?? '{}') as { '@graph'?: Record<string, unknown>[] })['@graph'];
  return nodes?.find((node) => ['BlogPosting', 'Article'].includes(String(node['@type'])))?.[
    'description'
  ];
}

async function described(pathname: string): Promise<string | undefined> {
  const html = await page(pathname);
  const description = meta(html, 'description');
  assert.equal(meta(html, 'og:description'), description, `${pathname} og:description`);
  assert.equal(meta(html, 'twitter:description'), description, `${pathname} twitter:description`);
  return description;
}

describe('the meta description of a page with none of its own', () => {
  it('names each archive page and the site, with the page number past the first', async () => {
    const expected: Record<string, string> = {
      '/2025/': "Posts from 2025 on Ada's Site.",
      '/2025/page/2/': "Posts from 2025 on Ada's Site, page 2.",
      '/2025/03/': "Posts from March 2025 on Ada's Site.",
      '/2025/03/page/2/': "Posts from March 2025 on Ada's Site, page 2.",
      '/tag/rss/': "Posts tagged rss on Ada's Site.",
      '/tag/rss/page/2/': "Posts tagged rss on Ada's Site, page 2.",
      '/category/rssCloud/': "Posts filed under rssCloud on Ada's Site.",
      '/category/rssCloud/page/2/': "Posts filed under rssCloud on Ada's Site, page 2.",
      '/author/ada/': "Posts by Ada Lovelace on Ada's Site.",
      '/author/ada/page/2/': "Posts by Ada Lovelace on Ada's Site, page 2.",
      '/page/2/': "Posts on Ada's Site, page 2.",
    };
    for (const [pathname, description] of Object.entries(expected)) {
      assert.equal(await described(pathname), description, pathname);
    }
  });

  it('keeps the tagline for the first page of the home listing', async () => {
    assert.equal(await described('/'), TAGLINE);
  });

  it('names an archive page that has no words of its own', async () => {
    const html = await page('/essays/');
    assert.equal(await described('/essays/'), "All Essays on Ada's Site.");
    assert.equal(jsonLdDescription(html), "All Essays on Ada's Site.");
  });

  it('describes a repost with no words of its own by what it reposts', async () => {
    const description =
      'Reposted: Let the Web Speak Markdown by Joshua Morris. In October, I wrote A Markdown File Should Just Open.';
    assert.equal(await described('/2026/11/reposted/'), description);
    assert.equal(jsonLdDescription(await page('/2026/11/reposted/')), description);
  });

  it('sums up a post that opens with a picture by the words under it', async () => {
    const description = 'With all the advances in AI, where is he?';
    assert.equal(await described('/2026/04/max-headroom/'), description);
    assert.equal(jsonLdDescription(await page('/2026/04/max-headroom/')), description);
  });
});
