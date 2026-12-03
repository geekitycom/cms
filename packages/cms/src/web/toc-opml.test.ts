import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { sandbox } from '../admin/__testing__/harness.ts';
import type { Cms } from '../index.ts';
import { child, childrenNamed, parseXml } from './__testing__/xml.ts';
import type { XmlElement } from './__testing__/xml.ts';

const box = sandbox();
after(() => box.cleanup());

const TOC = '/.well-known/toc.opml';

function post(title: string, slug: string, date: string, extra = ''): string {
  return `---\ntitle: ${JSON.stringify(title)}\ndate: ${date}\npermalink: /${slug}/\n${extra}---\n\nBody.\n`;
}

const FILES: Record<string, string> = {
  'posts/old.md': post('Old', 'old', '2025-12-31T18:00:00Z'),
  // Still 31 August in Chicago.
  'posts/edge.md': post('Edge <b> & "q"', 'edge', '2026-09-01T02:00:00Z'),
  'posts/new.md': post('New', 'new', '2026-09-03T18:00:00Z'),
  'posts/draft.md': post('Hidden', 'draft', '2026-09-02T18:00:00Z', 'draft: true\n'),
  'posts/later.md': post('Hidden', 'later', '2999-01-01T00:00:00Z'),
  'posts/unlisted.md': post('Hidden', 'unlisted', '2026-09-02T18:00:00Z', 'visibility: unlisted\n'),
  'posts/private.md': post('Hidden', 'private', '2026-09-02T18:00:00Z', 'visibility: private\n'),
  'pages/zed.md': '---\ntitle: Zed\npermalink: /zed/\n---\n\nZ.\n',
  'pages/about.md': '---\ntitle: About\npermalink: /about/\n---\n\nA.\n',
  'wiki/note.md': '---\ntitle: A note\n---\n\nN.\n',
};

async function site(
  files: Record<string, string> = FILES,
  settings: Record<string, unknown> = {},
): Promise<Cms> {
  const contentDir = await box.dir('geekity-toc-content-');
  const dataDir = await box.dir('geekity-toc-data-');
  const all = {
    ...files,
    '_data/site.json': JSON.stringify({
      title: 'Engines & co',
      timezone: 'America/Chicago',
      ...settings,
    }),
  };
  for (const [name, text] of Object.entries(all)) {
    await mkdir(path.dirname(path.join(contentDir, name)), { recursive: true });
    await writeFile(path.join(contentDir, name), text, 'utf8');
  }
  return box.open({ contentDir, dataDir, baseUrl: 'https://blog.example' });
}

async function lines(cms: Cms): Promise<string[]> {
  const body = await (await cms.app.request(TOC)).text();
  const walk = (element: XmlElement, depth: number): string[] =>
    childrenNamed(element, 'outline').flatMap((outline) => {
      const { text, name, url } = outline.attributes;
      const written = [text, name, url?.replace('https://blog.example', '')]
        .filter((part) => part !== undefined)
        .join(' | ');
      return [`${'  '.repeat(depth)}${written}`, ...walk(outline, depth + 1)];
    });
  return walk(child(parseXml(body), 'body'), 0);
}

describe('/.well-known/toc.opml', () => {
  it('lists home, pages and the wiki in groups, then posts by year and month, and nothing hidden', async () => {
    assert.deepEqual(await lines(await site()), [
      'Home | /index.md',
      'Pages',
      '  About | /about/index.md',
      '  Zed | /zed/index.md',
      'Wiki | /wiki/index.md',
      '  A note | /wiki/note/index.md',
      '2026 | 2026 | /2026/index.md',
      '  September 2026 | 09 | /2026/09/index.md',
      '    New | 03 | /new/index.md',
      '  August 2026 | 08 | /2026/08/index.md',
      '    Edge <b> & "q" | 31 | /edge/index.md',
      '2025 | 2025 | /2025/index.md',
      '  December 2025 | 12 | /2025/12/index.md',
      '    Old | 31 | /old/index.md',
    ]);
  });

  it('lists a homepage that is a page once, as home', async () => {
    const listed = await lines(await site(FILES, { homepage: 'about' }));
    assert.equal(listed[0], 'Home | /index.md');
    assert.ok(!listed.some((line) => line.includes('/about/')));
  });

  it('has no Wiki line when no wiki page is public', async () => {
    const { 'wiki/note.md': _, ...noWiki } = FILES;
    const hidden = {
      ...noWiki,
      'wiki/draft.md': '---\ntitle: Draft\ndraft: true\n---\n\nN.\n',
      'wiki/unlisted.md': '---\ntitle: Unlisted\nvisibility: unlisted\n---\n\nN.\n',
    };
    for (const files of [noWiki, hidden]) {
      const listed = await lines(await site(files));
      assert.ok(listed.includes('Pages'));
      assert.ok(!listed.some((line) => /wiki/i.test(line)), listed.join('\n'));
    }
  });

  it('lists only home on an empty site', async () => {
    assert.deepEqual(await lines(await site({})), ['Home | /index.md']);
  });

  it('names months in the site locale', async () => {
    const listed = await lines(await site(FILES, { locale: 'fr-FR' }));
    assert.ok(listed.includes('  septembre 2026 | 09 | /2026/09/index.md'));
  });

  it('is OPML with a title, open to other origins, and revalidates', async () => {
    const cms = await site();
    const response = await cms.app.request(TOC);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/x-opml; charset=utf-8');
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
    const opml = parseXml(await response.text());
    assert.equal(opml.attributes['version'], '2.0');
    assert.equal(child(child(opml, 'head'), 'title').text, 'Engines & co');

    const etag = response.headers.get('etag');
    assert.ok(etag !== null);
    const again = await cms.app.request(TOC, { headers: { 'if-none-match': etag } });
    assert.equal(again.status, 304);
  });

  it('links only URLs that answer Markdown', async () => {
    const cms = await site();
    const listed = await lines(cms);
    const urls = listed.flatMap((line) => line.split(' | ').filter((part) => part.startsWith('/')));
    assert.equal(urls.length, 13);
    for (const url of urls) {
      const response = await cms.app.request(url);
      assert.equal(response.status, 200, url);
      assert.equal(response.headers.get('content-type'), 'text/markdown; charset=utf-8');
    }
  });
});

describe('Content-Location', () => {
  const asMarkdown = { accept: 'text/markdown' };

  it('names the Markdown of a page asked for at its canonical URL', async () => {
    const cms = await site();
    for (const [asked, named] of [
      ['/', '/index.md'],
      ['/about/', '/about/index.md'],
      ['/about/index.md', '/about/index.md'],
      ['/search/?q=body', '/search/index.md?q=body'],
    ] as const) {
      const response = await cms.app.request(asked, { headers: asMarkdown });
      assert.equal(response.status, 200, asked);
      assert.equal(response.headers.get('content-location'), named);
    }
  });

  it('is on a 304 too', async () => {
    const cms = await site();
    const first = await cms.app.request('/about/', { headers: asMarkdown });
    const etag = first.headers.get('etag');
    assert.ok(etag !== null);
    const again = await cms.app.request('/about/', {
      headers: { ...asMarkdown, 'if-none-match': etag },
    });
    assert.equal(again.status, 304);
    assert.equal(again.headers.get('content-location'), '/about/index.md');
  });

  it('is on no other representation', async () => {
    const cms = await site();
    for (const accept of ['text/html', 'application/json', 'text/plain']) {
      const response = await cms.app.request('/about/', { headers: { accept } });
      assert.equal(response.headers.get('content-location'), null, accept);
    }
  });
});
