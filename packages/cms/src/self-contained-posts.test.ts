/**
 * A site from before posts carried their own citations, copies and alt text
 * has them moved into the posts on start and on sync, once, silently.
 */
import assert from 'node:assert/strict';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { sandbox } from './admin/__testing__/harness.ts';
import { settleConfig } from './config-loader.ts';
import { parseDocument } from './content/parser.ts';
import { createCms } from './index.ts';
import type { Cms } from './index.ts';
import type { DocumentChange } from './content/sync.ts';
import { nextEvent } from './__testing__/wait.ts';

const box = sandbox();

const BASE_URL = 'https://blog.example';
const ENTRY = 'https://them.example/2026/09/tomatoes/';
const HAND = 'https://them.example/2026/09/hand/';
const TRASHED = 'https://them.example/2026/09/trashed/';
const TARGET = 'https://news.indieweb.org/en';
const COPY = 'https://news.indieweb.org/en/blog.example/2026/09/shared/';
const KEPT_COPY = 'https://social.example/@me/1';
const HAND_COPY = 'https://elsewhere.example/copy';

const ENTRY_STORED = {
  url: ENTRY,
  name: 'Growing tomatoes',
  text: 'Tomatoes want sun.',
  author: {
    name: 'Pat Them',
    url: 'https://them.example/',
    photo: { src: '/uploads/cited/pat.png', width: 48, height: 48 },
  },
  published: '2026-09-01T12:00:00.000Z',
  picture: { src: '/uploads/cited/tomato.png', width: 640, height: 480, kind: 'photo' },
  feed: { url: 'https://them.example/feed.xml', title: 'Them' },
  storedAt: '2026-09-02T00:00:00.000Z',
};

const ENTRY_MAP = {
  url: ENTRY,
  name: 'Growing tomatoes',
  text: 'Tomatoes want sun.',
  author: {
    name: 'Pat Them',
    url: 'https://them.example/',
    photo: { url: '/uploads/cited/pat.png', width: 48, height: 48 },
  },
  published: '2026-09-01T12:00:00.000Z',
  photo: { url: '/uploads/cited/tomato.png', width: 640, height: 480, kind: 'photo' },
  feed: { url: 'https://them.example/feed.xml', title: 'Them' },
};

const fetched: string[] = [];
const original = globalThis.fetch;

before(() => {
  globalThis.fetch = ((input: string | URL | Request) => {
    fetched.push(new Request(input).url);
    return Promise.resolve(new Response('', { status: 404 }));
  }) as typeof fetch;
});

after(async () => {
  await box.cleanup();
  globalThis.fetch = original;
});

function post(name: string, lines: string[]): string {
  return [
    '---',
    "date: '2026-09-10T09:00:00Z'",
    "updated: '2026-09-11T09:00:00Z'",
    `permalink: /2026/09/${name}/`,
    ...lines,
    '---',
    '',
    `The post called ${name}.`,
    '',
  ].join('\n');
}

const POSTS: Record<string, string> = {
  'posts/2026-09-10-reply.md': post('reply', [`in-reply-to: ${ENTRY}`]),
  'posts/2026-09-10-like.md': post('like', ['like-of:', `  - ${ENTRY}`]),
  'posts/2026-09-10-hand.md': post('hand', ['bookmark-of:', `  url: ${HAND}`, '  name: Mine']),
  'posts/2026-09-10-shared.md': post('shared', ['syndication:', `  - ${HAND_COPY}`]),
  'posts/2026-09-10-photo.md': post('photo', [
    'photo:',
    '  - /uploads/2026/09/described.jpg',
    '  - url: /uploads/2026/09/own.jpg',
    '    alt: My own words',
    '  - /uploads/2026/09/undescribed.jpg',
  ]),
  'posts/2026-09-10-review.md': post('review', [
    'item:',
    '  type: book',
    '  name: A Book',
    '  photo: /uploads/2026/09/cover.jpg',
  ]),
};

const OLD_FILES: Record<string, string> = {
  '_data/replyContexts.json': JSON.stringify({
    [ENTRY]: ENTRY_STORED,
    [HAND]: { url: HAND, name: 'Fetched name', storedAt: '2026-09-02T00:00:00.000Z' },
    'https://uncited.example/': { url: 'https://uncited.example/', name: 'Nobody cites me' },
  }),
  '_data/syndication.json': JSON.stringify({ '/2026/09/shared/': { [TARGET]: COPY } }),
};

const MEDIA = JSON.stringify({
  '2026/09/described.jpg': { alt: 'A described photo' },
  '2026/09/own.jpg': { alt: 'The library words' },
  '2026/09/cover.jpg': { alt: 'The cover of A Book' },
});

async function write(dir: string, files: Record<string, string>): Promise<void> {
  for (const [relative, contents] of Object.entries(files)) {
    const file = path.join(dir, ...relative.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents, 'utf8');
  }
}

async function read(dir: string, relative: string): Promise<string> {
  return await readFile(path.join(dir, ...relative.split('/')), 'utf8');
}

async function frontMatter(contentDir: string, relative: string) {
  return parseDocument(await read(contentDir, relative), { path: relative });
}

async function exists(dir: string, relative: string): Promise<boolean> {
  return await access(path.join(dir, ...relative.split('/'))).then(
    () => true,
    () => false,
  );
}

const quietly = async <T>(work: () => Promise<T>): Promise<T> => {
  const { warn, log } = console;
  console.warn = () => undefined;
  console.log = () => undefined;
  try {
    return await work();
  } finally {
    console.warn = warn;
    console.log = log;
  }
};

interface Site {
  cms: Cms;
  contentDir: string;
  dataDir: string;
}

/** A site indexed before the old files arrive, so a sent row can be seeded first. */
async function site(files: Record<string, string> = POSTS): Promise<Site> {
  const contentDir = await box.dir('geekity-self-contained-content-');
  const dataDir = await box.dir('geekity-self-contained-data-');
  await write(contentDir, { ...files, '_data/media.json': MEDIA });
  const cms = await quietly(() =>
    box.open({ contentDir, dataDir, baseUrl: BASE_URL, hostLookup: () => Promise.resolve([]) }),
  );
  return { cms, contentDir, dataDir };
}

async function sync(cms: Cms): Promise<void> {
  await quietly(() => cms.sync());
  await cms.replyContexts.settled();
}

describe('a site with replyContexts.json, syndication.json and undescribed photos', () => {
  let opened: Site;
  let written: Record<string, string>;

  before(async () => {
    opened = await site();
    const { cms, contentDir, dataDir } = opened;
    cms.admin.recordSentWebmention({
      slug: cms.store.getByPermalink('/2026/09/shared/')?.slug ?? '',
      source: `${BASE_URL}/2026/09/shared/`,
      target: TARGET,
      endpoint: `${TARGET}/webmention`,
      status: 'sent',
      error: null,
    });
    await write(dataDir, {
      'kept-properties.json': JSON.stringify({
        '/2026/09/shared/': { syndication: [KEPT_COPY], rsvp: ['yes'] },
      }),
    });
    await write(contentDir, OLD_FILES);
    written = Object.fromEntries(
      await Promise.all(
        Object.keys(POSTS).map(async (relative) => [relative, await read(contentDir, relative)]),
      ),
    );
    fetched.length = 0;
    await sync(cms);
  });

  it('writes the stored context into every post citing the page by its bare URL', async () => {
    const reply = await frontMatter(opened.contentDir, 'posts/2026-09-10-reply.md');
    const like = await frontMatter(opened.contentDir, 'posts/2026-09-10-like.md');

    assert.deepEqual(reply.inReplyTo, ENTRY_MAP);
    assert.deepEqual(like.extra['like-of'], ENTRY_MAP);
  });

  it('leaves a map a person wrote as it was', async () => {
    assert.equal(
      await read(opened.contentDir, 'posts/2026-09-10-hand.md'),
      written['posts/2026-09-10-hand.md'],
    );
  });

  it('lists the copy a target made and the copy Micropub kept, after the ones written by hand', async () => {
    const shared = await frontMatter(opened.contentDir, 'posts/2026-09-10-shared.md');

    assert.deepEqual(shared.extra['syndication'], [HAND_COPY, COPY, KEPT_COPY]);
    assert.deepEqual(
      opened.cms.admin.listSentWebmentions(shared.slug).map((sent) => [sent.target, sent.copy]),
      [[TARGET, COPY]],
    );
    const kept = JSON.parse(await read(opened.dataDir, 'kept-properties.json')) as unknown;
    assert.deepEqual(kept, { '/2026/09/shared/': { rsvp: ['yes'] } });
  });

  it('writes the library alt text into photos that have none', async () => {
    const photo = await frontMatter(opened.contentDir, 'posts/2026-09-10-photo.md');
    const review = await frontMatter(opened.contentDir, 'posts/2026-09-10-review.md');

    assert.deepEqual(photo.extra['photo'], [
      { url: '/uploads/2026/09/described.jpg', alt: 'A described photo' },
      { url: '/uploads/2026/09/own.jpg', alt: 'My own words' },
      '/uploads/2026/09/undescribed.jpg',
    ]);
    assert.deepEqual(review.extra['item'], {
      type: 'book',
      name: 'A Book',
      photo: { url: '/uploads/2026/09/cover.jpg', alt: 'The cover of A Book' },
    });
  });

  it('changes no updated and fetches nothing', async () => {
    for (const relative of Object.keys(POSTS)) {
      const document = await frontMatter(opened.contentDir, relative);
      assert.equal(document.updated, '2026-09-11T09:00:00Z', relative);
    }
    assert.deepEqual(fetched, []);
  });

  it('removes both old files', async () => {
    assert.equal(await exists(opened.contentDir, '_data/replyContexts.json'), false);
    assert.equal(await exists(opened.contentDir, '_data/syndication.json'), false);
  });

  it('changes nothing when it runs again', async () => {
    const now = Object.fromEntries(
      await Promise.all(
        Object.keys(POSTS).map(async (relative) => [
          relative,
          await read(opened.contentDir, relative),
        ]),
      ),
    );
    await sync(opened.cms);
    for (const relative of Object.keys(POSTS)) {
      assert.equal(await read(opened.contentDir, relative), now[relative], relative);
    }
  });
});

describe('a site an earlier run left half migrated', () => {
  it('fills the posts the run did not reach and then removes the files', async () => {
    const filled = post('reply', ['in-reply-to:', ...yamlMap(ENTRY_MAP, '  ')]);
    const { cms, contentDir, dataDir } = await site({
      'posts/2026-09-10-reply.md': filled,
      'posts/2026-09-10-like.md': POSTS['posts/2026-09-10-like.md'] ?? '',
      'posts/2026-09-10-shared.md': post('shared', ['syndication:', `  - ${COPY}`]),
    });
    await write(dataDir, {
      'kept-properties.json': JSON.stringify({ '/2026/09/shared/': { syndication: [COPY] } }),
    });
    await write(contentDir, OLD_FILES);

    await sync(cms);

    assert.equal(await read(contentDir, 'posts/2026-09-10-reply.md'), filled);
    const like = await frontMatter(contentDir, 'posts/2026-09-10-like.md');
    assert.deepEqual(like.extra['like-of'], ENTRY_MAP);
    const shared = await frontMatter(contentDir, 'posts/2026-09-10-shared.md');
    assert.deepEqual(shared.extra['syndication'], [COPY]);
    assert.equal(await exists(contentDir, '_data/replyContexts.json'), false);
    assert.equal(await exists(contentDir, '_data/syndication.json'), false);
    assert.equal(await read(dataDir, 'kept-properties.json'), '{}\n');
  });
});

describe('a site with neither file', () => {
  it('rewrites no post and writes neither file', async () => {
    const files = {
      'posts/2026-09-10-reply.md': POSTS['posts/2026-09-10-reply.md'] ?? '',
      'posts/2026-09-10-shared.md': POSTS['posts/2026-09-10-shared.md'] ?? '',
    };
    const { cms, contentDir } = await site(files);

    await sync(cms);

    for (const [relative, contents] of Object.entries(files)) {
      assert.equal(await read(contentDir, relative), contents);
    }
    assert.equal(await exists(contentDir, '_data/replyContexts.json'), false);
    assert.equal(await exists(contentDir, '_data/syndication.json'), false);
  });
});

describe('an old file that cannot be read', () => {
  it('is left in place and no post is changed from it', async () => {
    const { cms, contentDir } = await site({
      'posts/2026-09-10-reply.md': POSTS['posts/2026-09-10-reply.md'] ?? '',
    });
    await write(contentDir, { '_data/replyContexts.json': '{ not json' });

    await sync(cms);

    assert.equal(
      await read(contentDir, 'posts/2026-09-10-reply.md'),
      POSTS['posts/2026-09-10-reply.md'],
    );
    assert.equal(await read(contentDir, '_data/replyContexts.json'), '{ not json');
  });
});

describe('a site that starts serving with the old files', () => {
  it('migrates before the cited pages are read, and the watcher reports nothing', async () => {
    const contentDir = await box.dir('geekity-self-contained-serve-content-');
    const dataDir = await box.dir('geekity-self-contained-serve-data-');
    await write(contentDir, {
      'posts/2026-09-10-reply.md': POSTS['posts/2026-09-10-reply.md'] ?? '',
      'posts/2026-09-10-like.md': POSTS['posts/2026-09-10-like.md'] ?? '',
      'posts/2026-09-10-sentinel.md': post('sentinel', []),
      '_trash/posts/2026-09-10-trashed.md': post('trashed', [`bookmark-of: ${TRASHED}`]),
      'uploads/cited/trashed.png': 'picture',
      'uploads/cited/tomato.png': 'picture',
      'uploads/cited/pat.png': 'avatar',
      '_data/replyContexts.json': JSON.stringify({
        [ENTRY]: ENTRY_STORED,
        [TRASHED]: {
          url: TRASHED,
          name: 'Trashed',
          picture: { src: '/uploads/cited/trashed.png', width: 10, height: 10, kind: 'photo' },
        },
      }),
    });
    const cms = createCms(
      await settleConfig({
        contentDir,
        dataDir,
        baseUrl: BASE_URL,
        port: 0,
        watch: true,
        hostLookup: () => Promise.resolve([]),
      }),
    );
    const watched: DocumentChange[] = [];
    cms.events.on('change', (change) => {
      if (change.origin === 'watch') watched.push(change);
    });
    fetched.length = 0;
    try {
      await quietly(() => cms.serve());
      await cms.replyContexts.settled();

      const sentinel = nextEvent('the watcher to report the sentinel edit', (done) =>
        cms.events.on('change', (change) => {
          if (change.path === 'posts/2026-09-10-sentinel.md') done();
        }),
      );
      await write(contentDir, { 'posts/2026-09-10-sentinel.md': post('sentinel', ['tags: [x]']) });
      await sentinel;

      const reply = await frontMatter(contentDir, 'posts/2026-09-10-reply.md');
      assert.deepEqual(reply.inReplyTo, ENTRY_MAP);
      assert.deepEqual(
        fetched.filter((url) => url.startsWith('https://them.example/')),
        [],
      );
      assert.deepEqual(
        watched.map((change) => change.path),
        ['posts/2026-09-10-sentinel.md'],
      );
      assert.equal(await exists(contentDir, 'uploads/cited/tomato.png'), true);
      assert.equal(await exists(contentDir, 'uploads/cited/pat.png'), true);
      assert.equal(
        await exists(contentDir, 'uploads/cited/trashed.png'),
        true,
        'a post in the trash keeps its picture',
      );
    } finally {
      await cms.close();
    }
  });
});

function yamlMap(value: Record<string, unknown>, indent: string): string[] {
  return Object.entries(value).flatMap(([key, field]) =>
    typeof field === 'object' && field !== null
      ? [`${indent}${key}:`, ...yamlMap(field as Record<string, unknown>, `${indent}  `)]
      : [`${indent}${key}: ${JSON.stringify(field)}`],
  );
}
