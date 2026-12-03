import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { sandbox } from '../admin/__testing__/harness.ts';
import type { Cms } from '../index.ts';

const box = sandbox();
after(() => box.cleanup());

function post(title: string, date: string, extra = ''): string {
  return `---\ntitle: ${title}\ndate: ${date}\npermalink: /${title.toLowerCase()}/\n${extra}---\n\nBody.\n`;
}

const FILES: Record<string, string> = {
  'posts/old.md': post('Old', '2025-12-31T18:00:00Z'),
  // Still 2025 in Chicago.
  'posts/edge.md': post('Edge', '2026-01-01T05:59:59Z'),
  'posts/first.md': post('First', '2026-01-01T06:00:00Z'),
  'posts/two.md': post('Two', '2026-09-02T18:00:00Z'),
  'posts/three.md': post('Three', '2026-09-03T18:00:00Z'),
  'posts/four.md': post('Four', '2026-09-04T18:00:00Z'),
  'posts/draft.md': post('Draft', '2026-05-02T18:00:00Z', 'draft: true\n'),
  'posts/unlisted.md': post('Unlisted', '2026-06-02T18:00:00Z', 'visibility: unlisted\n'),
  'posts/later.md': post('Later', '2999-01-01T00:00:00Z'),
};

async function site(files: Record<string, string> = {}): Promise<Cms> {
  const contentDir = await box.dir('geekity-dates-content-');
  const dataDir = await box.dir('geekity-dates-data-');
  const all = {
    ...FILES,
    ...files,
    '_data/site.json': JSON.stringify({
      title: 'Engines',
      timezone: 'America/Chicago',
      postsPerPage: 2,
    }),
  };
  for (const [name, text] of Object.entries(all)) {
    await mkdir(path.dirname(path.join(contentDir, name)), { recursive: true });
    await writeFile(path.join(contentDir, name), text, 'utf8');
  }
  return box.open({ contentDir, dataDir, baseUrl: 'https://blog.example' });
}

async function text(cms: Cms, url: string): Promise<string> {
  const response = await cms.app.request(url);
  assert.equal(response.status, 200, url);
  return response.text();
}

async function titles(cms: Cms, url: string): Promise<string[]> {
  const body = await text(cms, `${url}index.json`);
  return (JSON.parse(body) as { frontMatter: { title: string } }[]).map(
    ({ frontMatter }) => frontMatter.title,
  );
}

describe('year and month archives', () => {
  it('list their posts newest first, counted in the site timezone', async () => {
    const cms = await site();
    assert.deepEqual(await titles(cms, '/2025/'), ['Edge', 'Old']);
    assert.deepEqual(await titles(cms, '/2025/12/'), ['Edge', 'Old']);
    assert.deepEqual(await titles(cms, '/2026/01/'), ['First']);
    assert.deepEqual(await titles(cms, '/2026/'), ['Four', 'Three']);
    assert.deepEqual(await titles(cms, '/2026/page/2/'), ['Two', 'First']);
    assert.deepEqual(await titles(cms, '/2026/09/page/2/'), ['Two']);
  });

  it('answer HTML and Markdown headed by the period', async () => {
    const cms = await site();
    assert.match(await text(cms, '/2026/09/'), /<h1 class="page-title">September 2026<\/h1>/);
    const markdown = await text(cms, '/2026/09/index.md');
    assert.match(markdown, /^# September 2026$/m);
    assert.match(markdown, /\[2026-09-04 Four\]\(\/four\/index\.md\)/);
    assert.match(markdown, /^urlNext: \/2026\/09\/page\/2\/index\.md$/m);
    assert.match(await text(cms, '/2026/index.md'), /^# 2026$/m);
  });

  it('are a 404 with nothing public in them, or past the last page', async () => {
    const cms = await site();
    for (const url of [
      '/2024/',
      '/2026/05/',
      '/2026/06/',
      '/2999/',
      '/2026/13/',
      '/2026/1/',
      '/9999/',
      '/2026/09/page/3/',
      '/2026/09/01/',
    ]) {
      assert.equal((await cms.app.request(url)).status, 404, url);
    }
  });

  it('redirect the spellings that are not canonical', async () => {
    const cms = await site();
    for (const [from, to] of [
      ['/2026', '/2026/'],
      ['/2026/09', '/2026/09/'],
      ['/2026/09/page/1/', '/2026/09/'],
      ['/2026/09.md', '/2026/09/index.md'],
      ['/2026/?feed=rss2', '/feed/'],
    ] as const) {
      const response = await cms.app.request(from);
      assert.equal(response.status, 301, from);
      assert.equal(response.headers.get('location'), to);
    }
  });

  it('leave a document at their URL where it is, and the sitemap lists it once', async () => {
    const cms = await site({
      'pages/year.md': '---\ntitle: My year\npermalink: /2026/\n---\n\nA review.\n',
    });
    assert.match(await text(cms, '/2026/'), /A review\./);
    const sitemap = await text(cms, '/sitemap.xml');
    assert.equal(sitemap.split('<loc>https://blog.example/2026/</loc>').length, 2);
  });

  it('are in the sitemap', async () => {
    const sitemap = await text(await site(), '/sitemap.xml');
    for (const url of ['/2025/', '/2025/12/', '/2026/', '/2026/page/2/', '/2026/09/']) {
      assert.ok(sitemap.includes(`<loc>https://blog.example${url}</loc>`), url);
    }
    assert.ok(!sitemap.includes('/2026/05/'));
  });
});
