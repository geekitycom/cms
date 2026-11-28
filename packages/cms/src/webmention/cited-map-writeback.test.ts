/**
 * A cited page's context lives in the citing post's own map: a fetch fills a
 * map that holds only `url`, leaves a written field alone, keeps `updated`,
 * and a picture no post names is swept.
 */
import assert from 'node:assert/strict';
import { access, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { gifWithMetadata } from '../__testing__/metadata.ts';
import { sandbox } from '../admin/__testing__/harness.ts';
import { parseDocument } from '../content/parser.ts';
import type { Cms } from '../index.ts';

const box = sandbox();

const ENTRY = 'https://them.example/2026/09/tomatoes/';
const WRITTEN = 'https://them.example/2026/09/written/';
const PICTURED = 'https://them.example/2026/09/pictured/';
const PICTURE = 'https://them.example/picture.gif';

const ENTRY_PAGE = `<article class="h-entry">
  <h1 class="p-name">Growing tomatoes</h1>
  <a class="p-author h-card" href="https://them.example/">Pat Them</a>
  <time class="dt-published" datetime="2026-09-01T12:00:00Z">1 September</time>
  <div class="e-content"><p>Tomatoes want sun, water and patience.</p></div>
</article>`;

const fetched: string[] = [];
let gif: Uint8Array;
const original = globalThis.fetch;

before(async () => {
  gif = await gifWithMetadata();
  globalThis.fetch = ((input: string | URL | Request) => {
    const url = new URL(new Request(input).url).href;
    fetched.push(url);
    if (url === PICTURE) {
      return Promise.resolve(new Response(gif, { headers: { 'content-type': 'image/gif' } }));
    }
    const html =
      url === ENTRY
        ? ENTRY_PAGE
        : url === WRITTEN
          ? '<title>Fetched title</title><meta name="description" content="Fetched text.">'
          : url === PICTURED
            ? `<title>Pictured</title><meta property="og:image" content="${PICTURE}">`
            : undefined;
    if (html === undefined) return Promise.reject(new TypeError('fetch failed'));
    return Promise.resolve(new Response(html, { headers: { 'content-type': 'text/html' } }));
  }) as typeof fetch;
});

after(async () => {
  await box.cleanup();
  globalThis.fetch = original;
});

function post(name: string, citing: string[]): string {
  return [
    '---',
    "date: '2026-09-10T09:00:00Z'",
    "updated: '2026-09-11T09:00:00Z'",
    `permalink: /2026/09/${name}/`,
    ...citing,
    '---',
    '',
    `The post called ${name}.`,
    '',
  ].join('\n');
}

async function open(files: Record<string, string>): Promise<{ cms: Cms; contentDir: string }> {
  const contentDir = await box.dir('geekity-cited-map-content-');
  for (const [relative, contents] of Object.entries(files)) {
    const file = path.join(contentDir, ...relative.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents, 'utf8');
  }
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    const cms = await box.open({
      contentDir,
      dataDir: await box.dir('geekity-cited-map-data-'),
      hostLookup: () => Promise.resolve(['203.0.113.7']),
    });
    await cms.replyContexts.settled();
    return { cms, contentDir };
  } finally {
    console.warn = warn;
  }
}

async function frontMatter(contentDir: string, relative: string) {
  const text = await readFile(path.join(contentDir, ...relative.split('/')), 'utf8');
  return parseDocument(text, { path: relative });
}

function cite(html: string): string | undefined {
  return /<div class="[^"]*\bu-in-reply-to h-cite\b[^"]*">[\s\S]*?<\/div>/.exec(html)?.[0];
}

describe('a fetched context is written into the citing posts', () => {
  let cms: Cms;
  let contentDir: string;

  before(async () => {
    ({ cms, contentDir } = await open({
      'posts/2026-09-10-one.md': post('one', [`in-reply-to: ${ENTRY}`]),
      'posts/2026-09-10-two.md': post('two', ['like-of:', `  url: ${ENTRY}`]),
      'posts/2026-09-10-kept.md': post('kept', [
        'in-reply-to:',
        `  url: ${WRITTEN}`,
        '  name: My own name',
      ]),
    }));
  });

  it('fills the map of every post citing the URL, without touching updated', async () => {
    const one = await frontMatter(contentDir, 'posts/2026-09-10-one.md');
    const two = await frontMatter(contentDir, 'posts/2026-09-10-two.md');

    assert.deepEqual(one.inReplyTo, {
      url: ENTRY,
      name: 'Growing tomatoes',
      text: 'Tomatoes want sun, water and patience.',
      author: { name: 'Pat Them', url: 'https://them.example/' },
      published: '2026-09-01T12:00:00.000Z',
    });
    assert.deepEqual(two.extra['like-of'], one.inReplyTo);
    assert.equal(one.updated, '2026-09-11T09:00:00Z');
    assert.equal(two.updated, '2026-09-11T09:00:00Z');
  });

  it('never fetches or overwrites a map a person wrote', async () => {
    const kept = await frontMatter(contentDir, 'posts/2026-09-10-kept.md');

    assert.deepEqual(kept.inReplyTo, { url: WRITTEN, name: 'My own name' });
    assert.ok(!fetched.includes(WRITTEN), 'the written map was fetched');
  });

  it('keeps no replyContexts.json', async () => {
    await assert.rejects(access(path.join(contentDir, '_data', 'replyContexts.json')));
  });

  it('renders a hand-written map as it renders the fetched one', async () => {
    const handWritten = await open({
      '_data/site.json': JSON.stringify({ title: 'A Site', timezone: 'UTC' }),
      'posts/2026-09-10-one.md': post('one', [
        'in-reply-to:',
        `  url: ${ENTRY}`,
        '  name: Growing tomatoes',
        '  text: Tomatoes want sun, water and patience.',
        '  author:',
        '    name: Pat Them',
        '    url: https://them.example/',
        "  published: '2026-09-01T12:00:00.000Z'",
      ]),
    });
    const fromFetch = await (await cms.app.request('/2026/09/one/')).text();
    const fromHand = await (await handWritten.cms.app.request('/2026/09/one/')).text();

    assert.ok(cite(fromFetch) !== undefined, 'the fetched post cites nothing');
    assert.equal(cite(fromHand), cite(fromFetch));
  });
});

describe('a cited picture', () => {
  it('is written as the map photo and swept once no post names it', async () => {
    const { cms, contentDir } = await open({
      'posts/2026-09-10-pictured.md': post('pictured', [`bookmark-of: ${PICTURED}`]),
      'uploads/cited/0000000000000000.gif': 'stale',
    });
    const pictured = await frontMatter(contentDir, 'posts/2026-09-10-pictured.md');
    const map = pictured.extra['bookmark-of'] as { photo?: { url?: string } };
    const src = map.photo?.url ?? '';

    assert.match(src, /^\/uploads\/cited\/[0-9a-f]{16}\.gif$/);
    const names = await readdir(path.join(contentDir, 'uploads', 'cited'));
    assert.deepEqual(names, [path.basename(src)]);

    await writeFile(
      path.join(contentDir, 'posts', '2026-09-10-pictured.md'),
      post('pictured', [`bookmark-of: https://elsewhere.example/`]),
    );
    await cms.sync();
    cms.replyContexts.catchUp();
    await cms.replyContexts.settled();

    assert.deepEqual(await readdir(path.join(contentDir, 'uploads', 'cited')), []);
  });
});
