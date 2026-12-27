import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { sandbox } from '../admin/__testing__/harness.ts';
import { gemini } from '../gemini/__testing__/client.ts';
import type { Cms } from '../index.ts';
import { shared } from './__testing__/shared.ts';

const box = sandbox();
after(() => box.cleanup());

const BASE = 'https://example.com/blog';
const COMMENT = '0000000000000001';

const CONTENT: Record<string, string> = {
  '_data/site.json': JSON.stringify({ title: 'A Site', postsPerPage: 1, gemini: true }),
  '_data/redirects.json': JSON.stringify([
    { from: '/old/', to: '/about/' },
    { from: '/?p=1', to: '/about/' },
    { from: '/away/', to: 'https://elsewhere.example/there/' },
  ]),
  'posts/one.md':
    "---\ntitle: One\ndate: '2026-09-01T09:00:00Z'\npermalink: /one/\ntags:\n  - notes\nredirect_from:\n  - /was-one/\n---\n\nBody.\n",
  'posts/two.md': "---\ntitle: Two\ndate: '2026-09-02T09:00:00Z'\npermalink: /two/\n---\n\nBody.\n",
  '_data/comments/one.json': JSON.stringify({
    post: '/one/',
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
  'pages/about.md': '---\ntitle: About\npermalink: /about/\n---\n\nAbout.\n',
};

const siteAt = shared(async (baseUrl: string): Promise<Cms> => {
  const contentDir = await box.dir('geekity-base-path-content-');
  for (const [relative, contents] of Object.entries(CONTENT)) {
    const file = path.join(contentDir, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents, 'utf8');
  }
  return await box.open({
    contentDir,
    dataDir: await box.dir('geekity-base-path-data-'),
    baseUrl,
    port: 0,
    geminiPort: 0,
  });
});

async function throughProxy(cms: Cms, url: string, init: RequestInit = {}): Promise<Response> {
  assert.ok(url.startsWith(`${BASE}/`), `${url} is under the base path`);
  return await cms.app.request(url.slice(BASE.length), init);
}

function linkTargets(response: Response): { href: string; rel: string }[] {
  return [...(response.headers.get('link') ?? '').matchAll(/<([^>]*)>; rel="([^"]*)"/g)].map(
    ([, href = '', rel = '']) => ({ href, rel }),
  );
}

describe('a site whose base URL has a path', () => {
  it('names only URLs that answer in its Link headers', async () => {
    const cms = await siteAt(BASE);
    for (const pathname of ['/', '/about/', '/one/', '/tag/notes/', '/search/?q=body']) {
      for (const accept of ['text/html', 'text/markdown', 'application/json']) {
        const page = `${BASE}${pathname}`;
        const response = await throughProxy(cms, page, { headers: { accept } });
        assert.equal(response.status, 200, `${pathname} as ${accept}`);
        const targets = linkTargets(response);
        assert.ok(
          targets.some(({ rel }) => rel === 'alternate'),
          `${pathname} as ${accept} has alternates`,
        );
        for (const { href, rel } of targets) {
          const target = new URL(href, page).href;
          const method = rel === 'token_endpoint' ? 'POST' : 'GET';
          const { status } = await throughProxy(cms, target, { method });
          assert.notEqual(status, 404, `${rel} ${target} from ${pathname} as ${accept}`);
        }
      }
    }
  });

  it('names the Markdown’s own URL in Content-Location', async () => {
    const cms = await siteAt(BASE);
    const response = await throughProxy(cms, `${BASE}/about/`, {
      headers: { accept: 'text/markdown' },
    });
    assert.equal(response.headers.get('content-location'), '/blog/about/index.md');
  });

  it('names URLs that answer in a 406', async () => {
    const cms = await siteAt(BASE);
    for (const pathname of ['/about/', '/tag/notes/']) {
      const page = `${BASE}${pathname}`;
      const response = await throughProxy(cms, page, { headers: { accept: 'image/png' } });
      assert.equal(response.status, 406);
      const { alternates } = (await response.json()) as { alternates: { url: string }[] };
      for (const { url } of alternates) {
        const answer = await throughProxy(cms, new URL(url, page).href);
        assert.equal(answer.status, 200, url);
      }
    }
  });

  it('keeps the base path in the redirects it sends', async () => {
    const cms = await siteAt(BASE);
    for (const [asked, location] of [
      ['/one', '/blog/one/'],
      ['/one?x=1', '/blog/one/?x=1'],
      ['/page/1/', '/blog/'],
      ['/one.md', '/blog/one/index.md'],
      ['/was-one/', '/blog/one/'],
      ['/feed', '/blog/feed/'],
      ['/?feed=atom', '/blog/feed/atom/'],
      ['/search?q=a', '/blog/search/?q=a'],
      ['/feed.xml', '/blog/feed/'],
      ['/old/', '/blog/about/'],
      ['/?p=1', '/blog/about/'],
      ['/.well-known/change-password', '/blog/admin/login'],
      ['/admin/', '/blog/admin/setup'],
      ['/away/', 'https://elsewhere.example/there/'],
    ] as const) {
      const response = await throughProxy(cms, `${BASE}${asked}`);
      assert.equal(Math.floor(response.status / 100), 3, asked);
      assert.equal(response.headers.get('location'), location, asked);
    }
  });
});

describe('a comment page under a base path', () => {
  it('names its alternates under it', async () => {
    const response = await throughProxy(await siteAt(BASE), `${BASE}/comment/${COMMENT}/`);
    assert.equal(response.status, 200);
    const alternates = linkTargets(response).filter(({ rel }) => rel === 'alternate');
    assert.ok(alternates.length > 0);
    for (const { href } of alternates) {
      assert.equal((await throughProxy(await siteAt(BASE), new URL(href, BASE).href)).status, 200);
    }
  });
});

describe('a served site whose base URL has a path', () => {
  it('answers over Gemini there, and sends a reader on to the new worker there', async () => {
    const cms = await siteAt(`${BASE}/`);
    const { geminiPort } = await cms.serve();
    assert.ok(geminiPort !== undefined);
    assert.equal((await gemini(geminiPort, '/blog/one/')).status, 20);

    await cms.drain();
    const closing = cms.close();
    const moved = await cms.app.request('/about/?x=1');
    assert.equal(moved.status, 307);
    assert.equal(moved.headers.get('location'), '/blog/about/?x=1');
    await closing;
  });
});

describe('a site at the root of its host', () => {
  it('names root paths in its headers and redirects', async () => {
    const cms = await siteAt('https://example.com');
    const page = await cms.app.request('/about/', { headers: { accept: 'text/markdown' } });
    assert.equal(page.headers.get('content-location'), '/about/index.md');
    assert.equal(
      page.headers.get('link'),
      '</about/>; rel="alternate"; type="text/html", ' +
        '</about/index.gmi>; rel="alternate"; type="text/gemini", ' +
        '</about/index.json>; rel="alternate"; type="application/json", ' +
        '</llms.txt>; rel="describedby"; type="text/markdown", ' +
        '</_geekity/webmention>; rel="webmention"',
    );
    const moved = await cms.app.request('/one');
    assert.equal(moved.headers.get('location'), '/one/');
  });
});
