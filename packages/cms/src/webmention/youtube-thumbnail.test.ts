import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import sharp from 'sharp';

import { sandbox } from '../admin/__testing__/harness.ts';
import { parseDocument } from '../content/parser.ts';

const box = sandbox();

/** A video YouTube keeps a 1280×720 still of. */
const LARGE = 'https://youtu.be/LargeStill1';
/** A video it answers 404 for at maxresdefault. */
const MISSING = 'https://youtu.be/NoStill0001';
/** A video it answers its 120×90 placeholder for at maxresdefault. */
const PLACEHOLDER = 'https://youtu.be/Placeholder';

const original = globalThis.fetch;
const stills = new Map<string, Uint8Array>();

async function jpeg(width: number, height: number): Promise<Uint8Array> {
  const bytes = await sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 80, b: 40 } },
  })
    .jpeg()
    .toBuffer();
  return new Uint8Array(bytes);
}

function image(bytes: Uint8Array): Response {
  return new Response(bytes, { headers: { 'content-type': 'image/jpeg' } });
}

before(async () => {
  stills.set('hq', await jpeg(480, 360));
  stills.set('maxres', await jpeg(1280, 720));
  stills.set('placeholder', await jpeg(120, 90));
  globalThis.fetch = ((input: string | URL | Request) => {
    const url = new URL(new Request(input).url);
    if (url.host === 'www.youtube.com' && url.pathname === '/oembed') {
      const id = new URL(url.searchParams.get('url') ?? '').pathname.slice(1);
      const body = {
        type: 'video',
        title: `Video ${id}`,
        author_name: 'A channel',
        thumbnail_url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
        thumbnail_width: 480,
        thumbnail_height: 360,
      };
      return Promise.resolve(
        new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }),
      );
    }
    const still = /^\/vi\/([\w-]+)\/(hqdefault|maxresdefault)\.jpg$/.exec(url.pathname);
    if (url.host === 'i.ytimg.com' && still !== null) {
      const [, id, name] = still;
      if (name === 'hqdefault') return Promise.resolve(image(stills.get('hq') ?? new Uint8Array()));
      if (id === 'LargeStill1')
        return Promise.resolve(image(stills.get('maxres') ?? new Uint8Array()));
      if (id === 'Placeholder') {
        return Promise.resolve(image(stills.get('placeholder') ?? new Uint8Array()));
      }
      return Promise.resolve(new Response('missing', { status: 404 }));
    }
    return Promise.reject(new TypeError('fetch failed'));
  }) as typeof fetch;
});

after(async () => {
  await box.cleanup();
  globalThis.fetch = original;
});

function post(name: string, citing: string[]): string {
  return [
    '---',
    "date: '2026-12-01T09:00:00Z'",
    `permalink: /2026/12/${name}/`,
    ...citing,
    '---',
    '',
    `The post called ${name}.`,
    '',
  ].join('\n');
}

async function open(files: Record<string, string | Uint8Array>): Promise<string> {
  const contentDir = await box.dir('geekity-youtube-thumbnail-content-');
  for (const [relative, contents] of Object.entries(files)) {
    const file = path.join(contentDir, ...relative.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents);
  }
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    const cms = await box.open({
      contentDir,
      dataDir: await box.dir('geekity-youtube-thumbnail-data-'),
      hostLookup: () => Promise.resolve(['203.0.113.7']),
    });
    // What the site does when it starts serving.
    cms.replyContexts.catchUp();
    await cms.replyContexts.settled();
    return contentDir;
  } finally {
    console.warn = warn;
  }
}

interface Photo {
  readonly url?: string;
  readonly width?: number;
  readonly height?: number;
  readonly alt?: string;
  readonly kind?: string;
  readonly video?: boolean;
}

async function photoOf(contentDir: string, name: string): Promise<Photo | undefined> {
  const relative = `posts/2026-12-01-${name}.md`;
  const text = await readFile(path.join(contentDir, ...relative.split('/')), 'utf8');
  const map = parseDocument(text, { path: relative }).extra['repost-of'] as { photo?: Photo };
  return map.photo;
}

async function sizeOf(contentDir: string, src: string): Promise<[number?, number?]> {
  const { width, height } = await sharp(path.join(contentDir, src)).metadata();
  return [width, height];
}

describe('a cited YouTube video', () => {
  let contentDir: string;

  before(async () => {
    contentDir = await open({
      'posts/2026-12-01-large.md': post('large', [`repost-of: ${LARGE}`]),
      'posts/2026-12-01-missing.md': post('missing', [`repost-of: ${MISSING}`]),
      'posts/2026-12-01-placeholder.md': post('placeholder', [`repost-of: ${PLACEHOLDER}`]),
    });
  });

  it('keeps the 1280×720 still when YouTube has one', async () => {
    const photo = await photoOf(contentDir, 'large');

    assert.equal(photo?.width, 1280);
    assert.equal(photo?.height, 720);
    assert.equal(photo?.video, true);
    assert.deepEqual(await sizeOf(contentDir, photo?.url ?? ''), [1280, 720]);
  });

  it('keeps the oEmbed thumbnail when YouTube answers 404 for the large still', async () => {
    const photo = await photoOf(contentDir, 'missing');

    assert.equal(photo?.width, 480);
    assert.equal(photo?.height, 360);
    assert.deepEqual(await sizeOf(contentDir, photo?.url ?? ''), [480, 360]);
  });

  it('keeps the oEmbed thumbnail when YouTube answers its small placeholder', async () => {
    const photo = await photoOf(contentDir, 'placeholder');

    assert.equal(photo?.width, 480);
    assert.equal(photo?.height, 360);
  });

  it('stores no copy of a placeholder it turned down', async () => {
    const names = await readdir(path.join(contentDir, 'uploads', 'cited'));
    const sizes = await Promise.all(
      names.map((name) => sizeOf(contentDir, `/uploads/cited/${name}`)),
    );

    assert.ok(!sizes.some(([width]) => width === 120), 'the placeholder was kept');
  });
});

describe('a post that already holds the small YouTube thumbnail', () => {
  const SMALL = '/uploads/cited/0123456789abcdef.jpg';

  function holding(url: string): string[] {
    return [
      'repost-of:',
      `  url: ${url}`,
      `  name: Video ${new URL(url).pathname.slice(1)}`,
      '  photo:',
      `    url: ${SMALL}`,
      '    alt: My own words for it',
      '    width: 480',
      '    height: 360',
      '    kind: thumbnail',
      '    video: true',
    ];
  }

  let contentDir: string;

  before(async () => {
    contentDir = await open({
      'posts/2026-12-01-large.md': post('large', holding(LARGE)),
      'posts/2026-12-01-missing.md': post('missing', holding(MISSING)),
      [SMALL.slice(1)]: stills.get('hq') ?? new Uint8Array(),
    });
  });

  it('is brought up to the large still when the site starts', async () => {
    const photo = await photoOf(contentDir, 'large');

    assert.match(photo?.url ?? '', /^\/uploads\/cited\/[0-9a-f]{16}\.jpg$/);
    assert.notEqual(photo?.url, SMALL);
    assert.deepEqual(
      { ...photo, url: undefined },
      {
        url: undefined,
        alt: 'My own words for it',
        width: 1280,
        height: 720,
        kind: 'thumbnail',
        video: true,
      },
    );
    assert.deepEqual(await sizeOf(contentDir, photo?.url ?? ''), [1280, 720]);
  });

  it('keeps the small thumbnail when YouTube has no large still', async () => {
    const photo = await photoOf(contentDir, 'missing');

    assert.equal(photo?.url, SMALL);
    assert.equal(photo?.width, 480);
  });
});
