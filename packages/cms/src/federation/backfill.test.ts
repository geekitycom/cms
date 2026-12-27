/**
 * The fediverse replies nobody delivered (TASK-321).
 *
 * Ada answers a post from mastodon.social and her reply is delivered. Bob
 * answers Ada from hachyderm.io, which tells Ada's server and not this site,
 * so the only way the site learns of him is the `replies` collection Ada's
 * server publishes for her note. The network is a table in memory that
 * records every GET, and mastodon.social answers an unsigned GET with a 401,
 * as a server in authorized fetch mode does.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';

import { sandbox } from '../admin/__testing__/harness.ts';
import { changeSiteSettings } from '../__testing__/site-settings.ts';
import { nextEvent } from '../__testing__/wait.ts';
import { writeUsers } from '../admin/__testing__/users.ts';
import { discardDatabase } from '../cache.ts';
import type { Cms, GeekityConfig } from '../index.ts';
import { createMemoryMailProvider } from '../mail/memory.ts';
import { createConversation } from '../web/conversation.ts';
import type { ThreadReply } from '../comments/conversation.ts';
import type { HostLookup } from '../util/public-address.ts';
import {
  BACKFILL_COLLECTION_NOTES,
  BACKFILL_DEPTH,
  BACKFILL_INTERVAL_MS,
  BACKFILL_MAX_AGE_MS,
  BACKFILL_PAGES,
  BACKFILL_SWEEP_NOTES,
  BACKFILL_THREAD_NOTES,
  createReplyBackfill,
} from './backfill.ts';
import { updateComment } from '../comments/records.ts';
import { appendInboxActivity, inboxFile, removeInboxActivities } from './records.ts';
import { DEFAULT_SITE_SETTINGS } from '../site/settings.ts';

const box = sandbox();

const BASE_URL = 'https://blog.example';
const LOCAL_USER = 'blog';
const PERMALINK = '/2026/09/hello/';
const POST = `${BASE_URL}${PERMALINK}`;
const POST_DATE = '2026-09-20T09:00:00Z';

const AS = 'https://www.w3.org/ns/activitystreams';
const PUBLIC = 'https://www.w3.org/ns/activitystreams#Public';

const ADA = 'https://mastodon.social/users/ada';
const BOB = 'https://hachyderm.io/users/bob';
const CAROL = 'https://mastodon.social/users/carol';

const A = `${ADA}/statuses/1`;
const B = `${BOB}/statuses/2`;
const C = `${CAROL}/statuses/3`;

const ADDRESSES: Record<string, string[]> = {
  'mastodon.social': ['203.0.113.20'],
  'hachyderm.io': ['203.0.113.30'],
};

const lookup: HostLookup = (hostname) => {
  const found = ADDRESSES[hostname];
  return found === undefined
    ? Promise.reject(new Error(`getaddrinfo ENOTFOUND ${hostname}`))
    : Promise.resolve(found);
};

/** Every GET the stubbed web was asked, by URL. */
const requested: string[] = [];
/** What each URL answers; anything missing is a 404. */
let web: Record<string, () => Response> = {};
/** What answers a URL the table does not name, for the generated ones. */
let fallback: (url: string) => Response | undefined = () => undefined;

const original = globalThis.fetch;
before(() => {
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = request.url.replace(/#.*$/, '');
    if (request.method !== 'GET') return Promise.resolve(new Response('no', { status: 405 }));
    requested.push(url);
    const signed = request.headers.has('signature') || request.headers.has('signature-input');
    if (new URL(url).host === 'mastodon.social' && !signed) {
      return Promise.resolve(new Response('{"error":"Request not signed"}', { status: 401 }));
    }
    return Promise.resolve(
      web[url]?.() ?? fallback(url) ?? new Response('missing', { status: 404 }),
    );
  }) as typeof fetch;
});

after(async () => {
  globalThis.fetch = original;
  await box.cleanup();
});

afterEach(() => {
  requested.length = 0;
  web = {};
  fallback = () => undefined;
});

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/activity+json' },
  });
}

/** A public note as a Mastodon serves it, its page at `/@user/n` rather than its id. */
function note(
  id: string,
  inReplyTo: string,
  text: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  const actor = id.replace(/\/statuses\/.*$/, '');
  return {
    '@context': AS,
    id,
    type: 'Note',
    attributedTo: actor,
    inReplyTo,
    content: `<p>${text}</p>`,
    published: '2026-09-21T10:00:00Z',
    url: pageOf(id),
    to: [PUBLIC],
    cc: [`${actor}/followers`],
    replies: `${id}/replies`,
    ...extra,
  };
}

function pageOf(id: string): string {
  const url = new URL(id);
  const [, , user, , n] = url.pathname.split('/');
  return `${url.origin}/@${user ?? ''}/${n ?? ''}`;
}

/**
 * Serve a note and its replies collection the way Mastodon pages one: an
 * embedded first page of the author's own replies, empty here, and the
 * others' replies on the next page.
 */
function serveNote(body: Record<string, unknown>, items: readonly unknown[]): void {
  const id = String(body['id']);
  const others = `${id}/replies?only_other_accounts=true&page=true`;
  web[id] = () => json(body);
  web[`${id}/replies`] = () =>
    json({
      '@context': AS,
      id: `${id}/replies`,
      type: 'Collection',
      first: {
        id: `${id}/replies?page=true`,
        type: 'CollectionPage',
        partOf: `${id}/replies`,
        next: others,
        items: [],
      },
    });
  web[others] = () =>
    json({ '@context': AS, id: others, type: 'CollectionPage', partOf: `${id}/replies`, items });
}

/** Ada's delivered reply to the post, as the inbox log holds it. */
function deliveredLine(id: string, actor: string, inReplyTo: string): string {
  return `${JSON.stringify({
    receivedAt: '2026-09-21T10:05:00.000Z',
    recipient: LOCAL_USER,
    '@context': AS,
    id: `${id}/activity`,
    type: 'Create',
    actor,
    object: {
      id,
      type: 'Note',
      attributedTo: actor,
      inReplyTo,
      content: '<p>Ada says hello.</p>',
      published: '2026-09-21T10:00:00Z',
      url: pageOf(id),
      to: [PUBLIC],
    },
  })}\n`;
}

interface Site {
  cms: Cms;
  contentDir: string;
  dataDir: string;
  clock: { at: Date };
}

async function site(
  log = deliveredLine(A, ADA, POST),
  clock = { at: new Date('2026-09-29T12:00:00Z') },
  extra: Record<string, string> = {},
  config: GeekityConfig = {},
): Promise<Site> {
  const contentDir = await box.dir('geekity-backfill-content-');
  const dataDir = await box.dir('geekity-backfill-data-');
  const files: Record<string, string> = {
    'posts/hello.md': [
      '---',
      'title: Hello',
      `date: '${POST_DATE}'`,
      `permalink: ${PERMALINK}`,
      '---',
      '',
      'Words.',
      '',
    ].join('\n'),
    '_data/site.json': JSON.stringify({
      title: 'A Site',
      baseUrl: BASE_URL,
      author: LOCAL_USER,
      fediverseReplies: 'show',
    }),
    '_data/federation/inbox/2026-09.jsonl': log,
    ...extra,
  };
  for (const [relative, contents] of Object.entries(files)) {
    const file = path.join(contentDir, ...relative.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents, 'utf8');
  }
  writeUsers(dataDir, [{ username: LOCAL_USER, profile: { displayName: 'Blog' } }]);
  return { cms: await boot(contentDir, dataDir, clock, config), contentDir, dataDir, clock };
}

async function boot(
  contentDir: string,
  dataDir: string,
  clock: { at: Date },
  config: GeekityConfig = {},
): Promise<Cms> {
  return await box.open(
    {
      ...config,
      contentDir,
      dataDir,
      baseUrl: BASE_URL,
      hostLookup: lookup,
      now: () => clock.at,
      federation: { queue: null, allowPrivateAddress: true },
    },
    { actorKeys: [LOCAL_USER] },
  );
}

/** The thread under the post, as ids nested the way a reader sees them. */
function tree(cms: Cms, contentDir: string): unknown[] {
  const post = cms.store.getByPermalink(PERMALINK);
  assert.ok(post);
  const reader = createConversation({
    admin: cms.admin,
    store: cms.store,
    contentDir,
    baseUrl: BASE_URL,
    users: () => [],
  });
  const shape = (replies: readonly ThreadReply[]): unknown[] =>
    replies.map((reply) =>
      reply.replies.length === 0 ? reply.id : { [reply.id]: shape(reply.replies) },
    );
  return shape(reader.thread(post, DEFAULT_SITE_SETTINGS).replies);
}

function conversationOf(cms: Cms, contentDir: string) {
  const post = cms.store.getByPermalink(PERMALINK);
  assert.ok(post);
  return createConversation({
    admin: cms.admin,
    store: cms.store,
    contentDir,
    baseUrl: BASE_URL,
    users: () => [],
  }).thread(post, DEFAULT_SITE_SETTINGS);
}

function creates(cms: Cms, noteId: string) {
  return cms.admin
    .listActivitiesAbout([noteId])
    .filter((activity) => activity.activityType === 'Create' && activity.objectId === noteId);
}

describe('a fetched reply under the default review rule', () => {
  it('waits in the queue when a stranger wrote it, and is not on the page', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob answers Ada.'), []);
    const { cms, contentDir } = await site(undefined, undefined, {
      '_data/site.json': JSON.stringify({ title: 'A Site', baseUrl: BASE_URL, author: LOCAL_USER }),
    });

    await cms.replyBackfill.sweep();

    assert.deepEqual(tree(cms, contentDir), [A]);
    const [held] = cms.admin.listComments({ status: 'pending' });
    assert.equal(held?.origin, B);
    assert.equal(held?.inReplyTo, A);
    assert.doesNotMatch(await (await cms.app.request(PERMALINK)).text(), /Bob answers Ada\./);
  });
});

describe('a fetched reply the review rule shows', () => {
  it('sends no published notice: it is an old reply pulled in, not news', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob answers Ada.'), []);
    const provider = createMemoryMailProvider();
    const { cms, contentDir, dataDir } = await site(
      undefined,
      undefined,
      {},
      {
        mail: { provider, backoffMs: () => 0, logger: { info: () => {}, warn: () => {} } },
      },
    );
    writeUsers(dataDir, [{ username: LOCAL_USER, email: 'blog@example.com' }]);

    await cms.replyBackfill.sweep();
    await cms.notifications.settled();
    await cms.mail.settled();

    assert.deepEqual(tree(cms, contentDir), [{ [A]: [B] }]);
    assert.equal(provider.sent.length, 0);
  });
});

describe('a reply answering a fediverse reply (AC #1)', () => {
  it('is read off the replies collection and threaded under it, with its own URL', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob answers Ada.'), [C]);
    serveNote(note(C, B, 'Carol answers Bob.'), []);
    const { cms, contentDir } = await site();

    await cms.replyBackfill.sweep();

    assert.deepEqual(tree(cms, contentDir), [{ [A]: [{ [B]: [C] }] }]);
    const page = await (await cms.app.request(PERMALINK)).text();
    assert.match(page, /Bob answers Ada\./);
    assert.match(page, /Carol answers Bob\./);
    assert.ok(page.includes(`href="${pageOf(B)}"`), 'links Bob’s reply where it lives');
    assert.ok(requested.includes(A), 'read Ada’s note');
    assert.equal(creates(cms, B)[0]?.fetched, true);
    assert.equal(creates(cms, B)[0]?.actorId, BOB);
  });

  it('is logged as a fetched line that a rebuilt index reads back', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob answers Ada.'), []);
    const { cms, contentDir, dataDir, clock } = await site();
    await cms.replyBackfill.sweep();

    const log = await readFile(
      path.join(contentDir, '_data', 'federation', 'inbox', '2026-09.jsonl'),
      'utf8',
    );
    const line = log
      .trim()
      .split('\n')
      .map((row) => JSON.parse(row) as Record<string, unknown>)
      .find((row) => row['type'] === 'Create' && JSON.stringify(row['object']).includes(B));
    assert.equal(line?.['fetched'], true);
    assert.equal(line?.['actor'], BOB);

    await cms.close();
    discardDatabase(dataDir);
    const rebuilt = await boot(contentDir, dataDir, clock);
    assert.deepEqual(tree(rebuilt, contentDir), [{ [A]: [B] }]);
    assert.equal(creates(rebuilt, B)[0]?.fetched, true);
    assert.equal(creates(rebuilt, A)[0]?.fetched, false);
  });

  it('keeps only public replies to the note, by somebody on their own server, from elsewhere', async () => {
    const own = `${BASE_URL}/2026/09/answer/`;
    const elsewhere = `${BOB}/statuses/20`;
    const private_ = `${BOB}/statuses/21`;
    const forged = `${BOB}/statuses/22`;
    serveNote(note(A, POST, 'Ada says hello.'), [own, elsewhere, private_, forged, B]);
    serveNote(note(elsewhere, 'https://hachyderm.io/users/bob/statuses/1', 'Not to Ada.'), []);
    serveNote(note(private_, A, 'Just for Ada.', { to: [ADA], cc: [] }), []);
    serveNote(note(forged, A, 'Carol never said this.', { attributedTo: CAROL }), []);
    serveNote(note(B, A, 'Bob answers Ada.'), []);
    const { cms, contentDir } = await site();

    await cms.replyBackfill.sweep();

    assert.deepEqual(tree(cms, contentDir), [{ [A]: [B] }]);
    assert.ok(!requested.some((url) => url.startsWith(BASE_URL)), 'never reads this site');
  });
});

describe('the bounds (AC #2)', () => {
  it('reads a thread once per interval', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), []);
    const { cms, clock } = await site();

    await cms.replyBackfill.sweep();
    assert.ok(requested.includes(A));

    requested.length = 0;
    clock.at = new Date(clock.at.getTime() + BACKFILL_INTERVAL_MS - 60_000);
    await cms.replyBackfill.sweep();
    assert.equal(requested.length, 0);

    clock.at = new Date(clock.at.getTime() + 120_000);
    await cms.replyBackfill.sweep();
    assert.ok(requested.includes(A));
  });

  it('does not read a thread whose post is older than the age limit', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), []);
    const { cms } = await site(undefined, {
      at: new Date(Date.parse(POST_DATE) + BACKFILL_MAX_AGE_MS + 60_000),
    });

    await cms.replyBackfill.sweep();

    assert.deepEqual(requested, []);
  });

  it('reads collections no deeper than the depth limit', async () => {
    const chain = (n: number): string => `${ADA}/statuses/chain-${String(n)}`;
    fallback = (url) => {
      const match = /\/statuses\/chain-(\d+)(\/replies)?$/.exec(url);
      if (match === null) return undefined;
      const n = Number(match[1]);
      const id = chain(n);
      return match[2] === undefined
        ? json(note(id, n === 1 ? POST : chain(n - 1), `Reply ${String(n)}.`))
        : json({ '@context': AS, id: `${id}/replies`, type: 'Collection', items: [chain(n + 1)] });
    };
    const { cms } = await site(deliveredLine(chain(1), ADA, POST));

    await cms.replyBackfill.sweep();

    const held = Array.from({ length: BACKFILL_DEPTH + 3 }, (_, n) => n + 1).filter(
      (n) => creates(cms, chain(n)).length > 0,
    );
    assert.deepEqual(
      held,
      Array.from({ length: BACKFILL_DEPTH + 1 }, (_, n) => n + 1),
    );
    assert.ok(requested.includes(`${chain(BACKFILL_DEPTH)}/replies`));
    assert.ok(!requested.includes(`${chain(BACKFILL_DEPTH + 1)}/replies`));
  });

  it('reads no more pages of one collection than the page limit', async () => {
    const pageUrl = (n: number): string => `${A}/replies?page=${String(n)}`;
    const reply = (n: number): string => `${BOB}/statuses/page-${String(n)}`;
    web[A] = () => json(note(A, POST, 'Ada says hello.', { replies: pageUrl(1) }));
    fallback = (url) => {
      const pageMatch = /replies\?page=(\d+)$/.exec(url);
      if (pageMatch !== null) {
        const n = Number(pageMatch[1]);
        return json({
          '@context': AS,
          id: pageUrl(n),
          type: 'CollectionPage',
          next: pageUrl(n + 1),
          items: [reply(n)],
        });
      }
      const replyMatch = /\/statuses\/page-(\d+)(\/replies)?$/.exec(url);
      if (replyMatch === null || replyMatch[2] !== undefined) return undefined;
      return json(note(reply(Number(replyMatch[1])), A, 'Another.', { replies: undefined }));
    };
    const { cms } = await site();

    await cms.replyBackfill.sweep();

    const pages = requested.filter((url) => url.startsWith(`${A}/replies`));
    assert.deepEqual(
      pages,
      Array.from({ length: BACKFILL_PAGES }, (_, n) => pageUrl(n + 1)),
    );
    assert.equal(creates(cms, reply(BACKFILL_PAGES)).length, 1);
  });
});

describe('a reply held once and dropped when the remote drops it (AC #3)', () => {
  it('is not logged again when the inbox already holds it', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob answers Ada.'), []);
    const { cms, contentDir } = await site(deliveredLine(A, ADA, POST) + deliveredLine(B, BOB, A));

    await cms.replyBackfill.sweep();

    assert.equal(creates(cms, B).length, 1);
    assert.equal(creates(cms, B)[0]?.fetched, false);
    assert.deepEqual(tree(cms, contentDir), [{ [A]: [B] }]);
  });

  it('gives way to the delivery when the reply is delivered later', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob answers Ada.'), []);
    const { cms, contentDir } = await site();
    await cms.replyBackfill.sweep();
    assert.equal(creates(cms, B)[0]?.fetched, true);

    const delivered = JSON.parse(deliveredLine(B, BOB, A)) as Record<string, unknown>;
    delete delivered['receivedAt'];
    delete delivered['recipient'];
    await appendInboxActivity(
      { admin: cms.admin, contentDir, dataDir: cms.config.dataDir },
      JSON.stringify(delivered),
      {
        receivedAt: '2026-09-29T13:00:00.000Z',
        review: () => 'shown',
      },
    );

    assert.equal(creates(cms, B).length, 1);
    assert.equal(creates(cms, B)[0]?.fetched, false);
    assert.deepEqual(tree(cms, contentDir), [{ [A]: [B] }]);
    const log = await readFile(
      path.join(contentDir, '_data', 'federation', 'inbox', '2026-09.jsonl'),
      'utf8',
    );
    assert.ok(!log.includes('"fetched":true'), 'the fetched line is gone from the log');
  });

  it('is removed, with the fetched replies under it, when its server says it is gone', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob answers Ada.'), [C]);
    serveNote(note(C, B, 'Carol answers Bob.'), []);
    const { cms, contentDir, clock } = await site();
    await cms.replyBackfill.sweep();
    assert.deepEqual(tree(cms, contentDir), [{ [A]: [{ [B]: [C] }] }]);

    web[B] = () => new Response('gone', { status: 410 });
    clock.at = new Date(clock.at.getTime() + BACKFILL_INTERVAL_MS);
    await cms.replyBackfill.sweep();

    assert.deepEqual(tree(cms, contentDir), [A]);
    assert.equal(creates(cms, B).length, 0);
    assert.equal(creates(cms, C).length, 0);
    const page = await (await cms.app.request(PERMALINK)).text();
    assert.doesNotMatch(page, /Bob answers Ada\./);
  });

  it('is removed when the collection no longer lists it', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob answers Ada.'), []);
    const { cms, contentDir, clock } = await site();
    await cms.replyBackfill.sweep();
    assert.deepEqual(tree(cms, contentDir), [{ [A]: [B] }]);

    serveNote(note(A, POST, 'Ada says hello.'), []);
    for (const thread of [[{ [A]: [B] }], [A]]) {
      clock.at = new Date(clock.at.getTime() + BACKFILL_INTERVAL_MS);
      await cms.replyBackfill.sweep();
      assert.deepEqual(tree(cms, contentDir), thread);
    }
  });

  for (const [how, away] of [
    [
      'its server answers 404 for it',
      () => {
        serveNote(note(A, POST, 'Ada says hello.'), [B]);
        web[B] = () => new Response('', { status: 404 });
      },
    ],
    [
      'the collection leaves it out',
      () => serveNote(note(A, POST, 'Ada says hello.'), [`${BOB}/statuses/77`]),
    ],
    ['the collection is empty', () => serveNote(note(A, POST, 'Ada says hello.'), [])],
  ] as const) {
    it(`stays, approved as it was, when ${how} once, and once more later`, async () => {
      const back = (): void => {
        serveNote(note(A, POST, 'Ada says hello.'), [B]);
        serveNote(note(B, A, 'Bob answers Ada.'), []);
      };
      back();
      const box_ = await site(undefined, undefined, HOLD);
      const { admin } = box_.cms;
      await box_.cms.replyBackfill.sweep();
      const [held] = admin.listComments({ status: 'pending' });
      assert.ok(held);
      await updateComment({ admin, ...box_ }, held.id, { status: 'approved' });

      for (const change of [away, back, away, back]) {
        change();
        await sweepAgain(box_);
        assert.deepEqual(
          admin.listComments({}).map(({ id, status }) => [id, status]),
          [[held.id, 'approved']],
        );
      }

      away();
      await sweepAgain(box_);
      for (const id of [A, B]) web[id] = () => new Response('busy', { status: 503 });
      await sweepAgain(box_);
      assert.equal(admin.listComments({}).length, 1, 'a failed read confirms nothing');
      away();
      await sweepAgain(box_);
      assert.deepEqual(admin.listComments({}), [], 'and does not withdraw the first answer');
    });
  }

  it('is removed when its collection no longer lists it and another reply’s still does', async () => {
    const other = `${CAROL}/statuses/5`;
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob answers Ada.'), []);
    serveNote(note(other, POST, 'Carol says hello.'), [B]);
    const box_ = await site(deliveredLine(A, ADA, POST) + deliveredLine(other, CAROL, POST));
    await box_.cms.replyBackfill.sweep();
    assert.equal(creates(box_.cms, B).length, 1);

    serveNote(note(A, POST, 'Ada says hello.'), []);
    await sweepAgain(box_);
    assert.equal(creates(box_.cms, B).length, 1);
    await sweepAgain(box_);
    assert.equal(creates(box_.cms, B).length, 0);
  });

  // Carol's server is Ada's, so the copy in the collection is taken without a read.
  for (const [status, sweeps] of [
    [404, 2],
    [410, 1],
  ] as const) {
    it(`is removed and stays away when its server answers ${String(status)} and the collection still embeds it`, async () => {
      const embedded = note(C, A, 'Carol answers Ada.');
      serveNote(note(A, POST, 'Ada says hello.'), [embedded]);
      serveNote(embedded, []);
      const box_ = await site();
      await box_.cms.replyBackfill.sweep();
      assert.deepEqual(tree(box_.cms, box_.contentDir), [{ [A]: [C] }]);

      web[C] = () => new Response('', { status });
      for (let sweep = 1; sweep < sweeps; sweep += 1) {
        await sweepAgain(box_);
        assert.deepEqual(tree(box_.cms, box_.contentDir), [{ [A]: [C] }]);
      }
      await sweepAgain(box_);
      assert.deepEqual(tree(box_.cms, box_.contentDir), [A]);

      await changeSiteSettings(box_.contentDir, { fediverse_replies: 'hold' });
      await sweepAgain(box_);
      assert.deepEqual(waitingWords(box_.cms), [], 'the copy is not taken again');
      assert.equal(creates(box_.cms, C).length, 0);
    });
  }

  it('is not removed by one 404 that a sweep meets twice', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob answers Ada.'), [C]);
    serveNote(note(C, B, 'Carol answers Bob.'), []);
    const box_ = await site();
    await box_.cms.replyBackfill.sweep();
    web[B] = () => new Response('missing', { status: 404 });
    await sweepAgain(box_);
    assert.ok(requested.filter((url) => url === B).length >= 2);
    assert.deepEqual(tree(box_.cms, box_.contentDir), [{ [A]: [{ [B]: [C] }] }]);
    await sweepAgain(box_);
    assert.deepEqual(tree(box_.cms, box_.contentDir), [A]);
  });

  for (const how of ['no longer lists it', 'says it is gone'] as const) {
    for (const status of ['pending', 'approved', 'its log line gone'] as const) {
      it(`leaves the comments when its server ${how}: ${status}`, async () => {
        serveNote(note(A, POST, 'Ada says hello.'), [B]);
        serveNote(note(B, A, 'Bob answers Ada.'), []);
        const { cms, contentDir, dataDir, clock } = await site(undefined, undefined, {
          '_data/site.json': JSON.stringify({
            title: 'A Site',
            baseUrl: BASE_URL,
            author: LOCAL_USER,
          }),
        });
        const records = { admin: cms.admin, contentDir, dataDir };
        await cms.replyBackfill.sweep();
        const [held] = cms.admin.listComments({ status: 'pending' });
        assert.equal(held?.origin, B);
        if (status !== 'pending') await updateComment(records, held.id, { status: 'approved' });
        if (status === 'its log line gone') await removeInboxActivities(records, creates(cms, B));

        if (how === 'no longer lists it') serveNote(note(A, POST, 'Ada says hello.'), []);
        else web[B] = () => new Response('gone', { status: 410 });
        for (const _turn of how === 'no longer lists it' ? [1, 2] : [1]) {
          clock.at = new Date(clock.at.getTime() + BACKFILL_INTERVAL_MS);
          await cms.replyBackfill.sweep();
        }

        assert.deepEqual(cms.admin.listComments({}), []);
        assert.equal(creates(cms, B).length, 0);
        assert.doesNotMatch(await (await cms.app.request(PERMALINK)).text(), /Bob answers Ada\./);
      });
    }
  }

  it('stays in the queue when its server fails for now', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob answers Ada.'), []);
    const { cms, clock } = await site(undefined, undefined, {
      '_data/site.json': JSON.stringify({ title: 'A Site', baseUrl: BASE_URL, author: LOCAL_USER }),
    });
    await cms.replyBackfill.sweep();
    web[B] = () => new Response('busy', { status: 503 });
    clock.at = new Date(clock.at.getTime() + BACKFILL_INTERVAL_MS);
    await cms.replyBackfill.sweep();
    assert.equal(cms.admin.listComments({ status: 'pending' }).length, 1);
  });

  it('leaves a delivered reply alone whatever its server says', async () => {
    web[A] = () => new Response('gone', { status: 410 });
    serveNote(note(B, A, 'Bob answers Ada.'), []);
    web[B] = () => new Response('gone', { status: 404 });
    const { cms, contentDir } = await site(deliveredLine(A, ADA, POST) + deliveredLine(B, BOB, A));

    await cms.replyBackfill.sweep();

    assert.deepEqual(tree(cms, contentDir), [{ [A]: [B] }]);
  });

  it('keeps an unlisted reply when the collection was not read to its end', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob answers Ada.'), []);
    const { cms, contentDir, clock } = await site();
    await cms.replyBackfill.sweep();

    const pageUrl = (n: number): string => `${A}/replies?page=${String(n)}`;
    web[A] = () => json(note(A, POST, 'Ada says hello.', { replies: pageUrl(1) }));
    fallback = (url) => {
      const match = /replies\?page=(\d+)$/.exec(url);
      if (match === null) return undefined;
      const n = Number(match[1]);
      return json({
        '@context': AS,
        id: pageUrl(n),
        type: 'CollectionPage',
        next: pageUrl(n + 1),
        items: [],
      });
    };
    clock.at = new Date(clock.at.getTime() + BACKFILL_INTERVAL_MS);
    await cms.replyBackfill.sweep();

    assert.deepEqual(tree(cms, contentDir), [{ [A]: [B] }]);
  });
});

describe('a server that publishes nothing or fails (AC #4)', () => {
  it('leaves the thread as it was when the note has no replies collection', async () => {
    web[A] = () => json(note(A, POST, 'Ada says hello.', { replies: undefined }));
    const { cms, contentDir } = await site();

    await cms.replyBackfill.sweep();

    assert.deepEqual(tree(cms, contentDir), [A]);
    assert.ok(requested.includes(A));
  });

  it('keeps what it holds when a server errors', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob answers Ada.'), [C]);
    serveNote(note(C, B, 'Carol answers Bob.'), []);
    const { cms, contentDir, clock } = await site();
    await cms.replyBackfill.sweep();

    web[A] = () => new Response('boom', { status: 500 });
    web[`${B}/replies`] = () => new Response('boom', { status: 503 });
    requested.length = 0;
    clock.at = new Date(clock.at.getTime() + BACKFILL_INTERVAL_MS);
    await cms.replyBackfill.sweep();

    assert.deepEqual(tree(cms, contentDir), [{ [A]: [{ [B]: [C] }] }]);
    assert.ok(requested.includes(`${C}/replies`), 'went on to the next reply');
    const response = await cms.app.request(PERMALINK);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Carol answers Bob\./);
  });

  it('reports a loader that throws and goes on to the next reply', async () => {
    const { cms, contentDir } = await site(deliveredLine(A, ADA, POST) + deliveredLine(B, BOB, A));
    const warnings: string[] = [];
    const asked: string[] = [];
    const backfill = createReplyBackfill({
      admin: cms.admin,
      store: cms.store,
      conversation: createConversation({
        admin: cms.admin,
        store: cms.store,
        contentDir,
        baseUrl: BASE_URL,
        users: () => [],
      }),
      config: cms.config,
      settings: cms.settings,
      load: (noteId) => {
        asked.push(noteId);
        return noteId === A
          ? Promise.reject(new Error('the server fell over'))
          : Promise.resolve({
              kind: 'read',
              listed: new Set(),
              gone: new Set(),
              notFound: new Set(),
              asked: 0,
              notes: [],
              complete: true,
            });
      },
      logger: { warn: (message) => warnings.push(message) },
    });

    await backfill.sweep();

    assert.deepEqual(asked, [A, B]);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0] ?? '', /the server fell over/);
    assert.deepEqual(tree(cms, contentDir), [{ [A]: [B] }]);
  });
});

describe('a fediverse comment imported from another site (TASK-336 AC #10)', () => {
  const ADA_PAGE = 'https://mastodon.social/@ada';
  const LIKE = `${ADA}#likes/1`;

  function keyOf(origin: string): string {
    return createHash('sha256').update(origin).digest('hex').slice(0, 16);
  }

  const IMPORTED = keyOf(A);
  const IMPORTED_LIKE = keyOf(LIKE);

  /** Ada's reply and like as plugin-wordpress imports them: migrated, keyed by their origin. */
  const comments = {
    '_data/comments/hello.json': JSON.stringify({
      post: PERMALINK,
      comments: [
        {
          id: IMPORTED,
          source: 'activitypub',
          kind: 'reply',
          status: 'approved',
          author: { name: 'Ada', url: ADA_PAGE, email: null, avatar: null },
          content: { markdown: 'Ada, as imported.', html: '<p>Ada, as imported.</p>' },
          submitted: '2026-09-21T10:00:00.000Z',
          addressHash: null,
          inReplyTo: null,
          url: pageOf(A),
          notify: false,
          migrated: true,
          origin: A,
        },
        {
          id: IMPORTED_LIKE,
          source: 'activitypub',
          kind: 'like',
          status: 'approved',
          author: { name: 'Ada', url: ADA_PAGE, email: null, avatar: null },
          content: { markdown: '… liked this!', html: '<p>… liked this!</p>' },
          submitted: '2026-09-21T10:01:00.000Z',
          addressHash: null,
          inReplyTo: null,
          url: ADA_PAGE,
          notify: false,
          migrated: true,
          origin: LIKE,
          actor: ADA,
        },
      ],
    }),
  };

  function fetchedLine(id: string, actor: string, inReplyTo: string): string {
    const line = JSON.parse(deliveredLine(id, actor, inReplyTo)) as Record<string, unknown>;
    return `${JSON.stringify({ ...line, id: `${id}#fetched`, recipient: null, fetched: true })}\n`;
  }

  function likeLine(id: string, actor: string): string {
    return `${JSON.stringify({
      receivedAt: '2026-09-22T10:05:00.000Z',
      recipient: LOCAL_USER,
      '@context': AS,
      id,
      type: 'Like',
      actor,
      object: POST,
    })}\n`;
  }

  async function guids(cms: Cms, pathname: string): Promise<string[]> {
    const response = await cms.app.request(pathname);
    assert.equal(response.status, 200, `GET ${pathname} answered ${String(response.status)}`);
    return [...(await response.text()).matchAll(/<guid[^>]*>([^<]*)<\/guid>/g)].map(
      (match) => match[1] ?? '',
    );
  }

  it('shows once, as the imported comment, when its Create is delivered again', async () => {
    const { cms, contentDir } = await site(deliveredLine(A, ADA, POST), undefined, comments);

    assert.deepEqual(tree(cms, contentDir), [IMPORTED]);
    const page = await (await cms.app.request(PERMALINK)).text();
    assert.match(page, /Ada, as imported\./);
    assert.doesNotMatch(page, /Ada says hello\./);
    assert.ok(!(await guids(cms, '/comments/feed/')).includes(A), 'the site feed has no copy');
    assert.ok(!(await guids(cms, `${PERMALINK}feed/`)).includes(A), 'the post feed has no copy');
  });

  it('shows once when an earlier backfill logged it as fetched', async () => {
    const { cms, contentDir } = await site(fetchedLine(A, ADA, POST), undefined, comments);

    assert.deepEqual(tree(cms, contentDir), [IMPORTED]);
    assert.ok(!(await guids(cms, '/comments/feed/')).includes(A));
  });

  it('has its replies read by its origin and threaded under it, and they are fed', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob answers Ada.'), []);
    const { cms, contentDir } = await site('', undefined, comments);

    await cms.replyBackfill.sweep();

    assert.ok(requested.includes(A), 'read Ada’s note by its id, not by its key');
    assert.equal(creates(cms, A).length, 0, 'the imported note is not logged');
    assert.deepEqual(tree(cms, contentDir), [{ [IMPORTED]: [B] }]);
    const site_ = await guids(cms, '/comments/feed/');
    assert.ok(site_.includes(B), 'Bob’s answer is news on the site feed');
    assert.ok(!site_.includes(A));
    assert.ok((await guids(cms, `${PERMALINK}feed/`)).includes(B), 'and on the post feed');
  });

  it('is not logged when another note’s collection lists it', async () => {
    serveNote(note(C, POST, 'Carol says hello.'), [A]);
    serveNote(note(A, C, 'Ada says hello.'), []);
    const { cms, contentDir } = await site(deliveredLine(C, CAROL, POST), undefined, comments);

    await cms.replyBackfill.sweep();

    assert.equal(creates(cms, A).length, 0);
    assert.deepEqual(tree(cms, contentDir).sort(), [C, IMPORTED].sort());
  });

  it('counts an imported like once when the Like is delivered again', async () => {
    const { cms, contentDir } = await site(likeLine(LIKE, ADA), undefined, comments);

    const { likes } = conversationOf(cms, contentDir);
    assert.deepEqual(
      likes.map((like) => like.id),
      [IMPORTED_LIKE],
    );
  });

  for (const held of [false, true]) {
    it(`counts one like from Ada when she likes the post again under a new id, ${held ? 'her profile held' : 'with no profile of her held'}`, async () => {
      const { cms, contentDir } = await site(likeLine(`${ADA}#likes/2`, ADA), undefined, comments);
      if (held) {
        cms.admin.putActorProfile({
          actorId: ADA,
          handle: '@ada@mastodon.social',
          name: 'Ada',
          iconUrl: null,
          url: ADA_PAGE,
          fetchedAt: '2026-09-22T10:00:00.000Z',
        });
      }

      const { likes } = conversationOf(cms, contentDir);
      assert.deepEqual(
        likes.map((like) => like.id),
        [IMPORTED_LIKE],
      );
    });
  }

  it('names an imported like by the handle its actor id implies', async () => {
    const { cms, contentDir } = await site('', undefined, comments);

    const { likes } = conversationOf(cms, contentDir);
    assert.equal(likes[0]?.author.handle, '@ada@mastodon.social');
  });

  it('counts a like from somebody else as theirs', async () => {
    const { cms, contentDir } = await site(
      likeLine(`${CAROL}#likes/1`, CAROL),
      undefined,
      comments,
    );

    const { likes } = conversationOf(cms, contentDir);
    assert.deepEqual(
      likes.map((like) => like.id).sort(),
      [IMPORTED_LIKE, `${CAROL}#likes/1`].sort(),
    );
  });
});

describe('stopping the sweep', () => {
  it('ends the sweep in flight: the read under way is aborted and no other reply is read', async () => {
    const { cms, contentDir } = await site(deliveredLine(A, ADA, POST) + deliveredLine(B, BOB, A));
    const asked: string[] = [];
    let heard: (() => void) | undefined;
    const backfill = createReplyBackfill({
      admin: cms.admin,
      store: cms.store,
      conversation: createConversation({
        admin: cms.admin,
        store: cms.store,
        contentDir,
        baseUrl: BASE_URL,
        users: () => [],
      }),
      config: cms.config,
      settings: cms.settings,
      load: (noteId, signal) => {
        asked.push(noteId);
        heard?.();
        return new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        });
      },
      logger: { warn: () => undefined },
    });

    const asking = nextEvent('a replies read', (done) => {
      heard = done;
    });
    backfill.start();
    await asking;
    backfill.stop();

    await nextEvent(
      'settled',
      (done, fail) => {
        backfill.settled().then(done, fail);
      },
      1000,
    );
    assert.deepEqual(asked, [A]);
  });
});

const HOLD = {
  '_data/site.json': JSON.stringify({
    title: 'A Site',
    baseUrl: BASE_URL,
    author: LOCAL_USER,
    fediverseReplies: 'hold',
  }),
};

async function sweepAgain({ cms, clock }: Site): Promise<void> {
  clock.at = new Date(clock.at.getTime() + BACKFILL_INTERVAL_MS);
  await cms.replyBackfill.sweep();
}

async function pageText(cms: Cms): Promise<string> {
  return await (await cms.app.request(PERMALINK)).text();
}

const waitingWords = (cms: Cms): string[] =>
  cms.admin.listComments({ status: 'pending' }).map(({ content }) => content.markdown);

describe('a fetched reply that its author edits', () => {
  for (const [dated, extra] of [
    ['', { updated: '2026-09-29T13:00:00Z' }],
    [', on a server that gives no date of the edit', {}],
  ] as const) {
    it(`has its new words after the next sweep${dated}`, async () => {
      serveNote(note(A, POST, 'Ada says hello.'), [B]);
      serveNote(note(B, A, 'Bob answers Ada.'), []);
      const box_ = await site();
      await box_.cms.replyBackfill.sweep();

      serveNote(note(B, A, 'Bob thought again.', extra), []);
      await sweepAgain(box_);

      const html = await pageText(box_.cms);
      assert.match(html, /Bob thought again\./);
      assert.doesNotMatch(html, /Bob answers Ada\./);
      assert.equal(creates(box_.cms, B).length, 1);
    });

    it(`waits once when every reply waits${dated}`, async () => {
      serveNote(note(A, POST, 'Ada says hello.'), [B]);
      serveNote(note(B, A, 'Bob answers Ada.'), []);
      const box_ = await site(undefined, undefined, HOLD);
      const records = { admin: box_.cms.admin, ...box_ };
      await box_.cms.replyBackfill.sweep();
      const [held] = box_.cms.admin.listComments({ status: 'pending' });
      assert.ok(held);
      await updateComment(records, held.id, { status: 'approved' });

      serveNote(note(B, A, 'Bob thought again.', extra), []);
      await sweepAgain(box_);
      const [edit] = box_.cms.admin.listComments({ status: 'pending' });
      assert.equal(edit?.edits, B);
      assert.match(await pageText(box_.cms), /Bob answers Ada\./);

      await sweepAgain(box_);
      assert.deepEqual(box_.cms.admin.listComments({ status: 'pending' }), [edit]);
      await updateComment(records, edit.id, { status: 'spam' });
      await sweepAgain(box_);
      assert.deepEqual(waitingWords(box_.cms), []);
    });
  }

  it('takes its new words while it waits', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob answers Ada.'), []);
    const box_ = await site(undefined, undefined, HOLD);
    await box_.cms.replyBackfill.sweep();
    serveNote(note(B, A, 'Bob thought again.'), []);
    await sweepAgain(box_);
    assert.deepEqual(waitingWords(box_.cms), ['Bob thought again.']);
  });

  it('keeps its words when the copy on its server is older', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob thought again.', { updated: '2026-09-29T11:00:00Z' }), []);
    const box_ = await site();
    await box_.cms.replyBackfill.sweep();
    serveNote(note(B, A, 'Bob answers Ada.'), []);
    await sweepAgain(box_);
    assert.match(await pageText(box_.cms), /Bob thought again\./);
  });

  it('keeps its newer words when its first version is delivered later', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob thought again.', { updated: '2026-09-29T11:00:00Z' }), []);
    const { cms, contentDir, dataDir } = await site();
    await cms.replyBackfill.sweep();

    const { receivedAt: _receivedAt, ...delivered } = JSON.parse(
      deliveredLine(B, BOB, A),
    ) as Record<string, unknown>;
    await appendInboxActivity({ admin: cms.admin, contentDir, dataDir }, JSON.stringify(delivered));

    assert.deepEqual(
      creates(cms, B).map(({ fetched }) => fetched),
      [false],
    );
    assert.match(await pageText(cms), /Bob thought again\./);
  });

  for (const [what, text, extra] of [
    ['is too long for the log', 'b'.repeat(300_000), { updated: '2026-09-29T13:00:00Z' }],
    ['is dated in the future', 'Bob thought again.', { updated: '2099-01-01T00:00:00Z' }],
  ] as const) {
    it(`is written to the log once when the edit ${what}`, async () => {
      serveNote(note(A, POST, 'Ada says hello.'), [B]);
      serveNote(note(B, A, 'Bob answers Ada.'), []);
      const box_ = await site();
      await box_.cms.replyBackfill.sweep();
      const [before] = creates(box_.cms, B);

      serveNote(note(B, A, text, extra), []);
      await sweepAgain(box_);
      const [edited] = creates(box_.cms, B);
      assert.notEqual(edited?.json, before?.json);

      const log = inboxFile(box_.contentDir, '2026-09-29');
      const written = await stat(log);
      await sweepAgain(box_);
      await sweepAgain(box_);
      assert.equal((await stat(log)).ino, written.ino, 'the log file is not replaced');

      await changeSiteSettings(box_.contentDir, { fediverse_replies: 'hold' });
      await sweepAgain(box_);
      assert.deepEqual(waitingWords(box_.cms), [], 'the words it has are not an edit');
    });
  }

  it('is not written again when it had a future date from the start, and still takes an edit', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob answers Ada.', { updated: '2099-01-01T00:00:00Z' }), []);
    const box_ = await site();
    await box_.cms.replyBackfill.sweep();
    const log = inboxFile(box_.contentDir, '2026-09-29');
    const written = await stat(log);
    await sweepAgain(box_);
    assert.equal((await stat(log)).ino, written.ino, 'the log file is not replaced');

    serveNote(note(B, A, 'Bob thought again.', { updated: '2026-09-29T19:00:00Z' }), []);
    await sweepAgain(box_);
    assert.match(await pageText(box_.cms), /Bob thought again\./);
  });

  it('is written to the log at most once more when the future date it had from the start passes', async () => {
    const copy = note(B, A, 'Bob answers Ada.', { updated: '2026-09-29T17:00:00Z' });
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(copy, []);
    const box_ = await site();
    await box_.cms.replyBackfill.sweep();
    await sweepAgain(box_);
    const log = inboxFile(box_.contentDir, '2026-09-29');
    const written = await stat(log);
    await sweepAgain(box_);
    await sweepAgain(box_);
    assert.equal((await stat(log)).ino, written.ino, 'the log file is not replaced');
    await changeSiteSettings(box_.contentDir, { fediverse_replies: 'hold' });
    await sweepAgain(box_);
    assert.deepEqual(waitingWords(box_.cms), [], 'the words it has are not an edit');
  });

  it('is left alone when it was delivered', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Another copy.'), []);
    const { cms } = await site(deliveredLine(A, ADA, POST) + deliveredLine(B, BOB, A));
    await cms.replyBackfill.sweep();
    assert.doesNotMatch(await pageText(cms), /Another copy\./);
  });
});

describe('how many notes a sweep reads', () => {
  const answer = (parent: string, n: number): string => `${parent}0${String(n)}`;

  function serveCrowd(parent: string, about: string, count: number): void {
    const ids = Array.from({ length: count }, (_unused, n) => answer(parent, n));
    serveNote(note(parent, about, 'A busy one.'), ids);
    for (const id of ids)
      web[id] = () => json(note(id, parent, 'Another.', { replies: undefined }));
  }

  const fetched = (cms: Cms): number =>
    cms.admin.listInboxActivities().filter((activity) => activity.fetched).length;

  function postFile(n: number): Record<string, string> {
    const text = `---\ntitle: Post ${String(n)}\ndate: '2026-09-1${String(n)}T09:00:00Z'\npermalink: /post-${String(n)}/\n---\n\nWords.\n`;
    return { [`posts/post-${String(n)}.md`]: text };
  }
  const postUrl = (n: number): string => `${BASE_URL}/post-${String(n)}/`;

  async function warningsOf(task: () => Promise<void>): Promise<string[]> {
    const said: string[] = [];
    const { warn } = console;
    console.warn = (message: string) => said.push(message);
    try {
      await task();
    } finally {
      console.warn = warn;
    }
    return said;
  }

  it('stops at the limit for one collection, says so, and goes on from there next time', async () => {
    const count = BACKFILL_COLLECTION_NOTES + 30;
    serveCrowd(A, POST, count);
    const box_ = await site();

    const said = await warningsOf(() => box_.cms.replyBackfill.sweep());
    assert.equal(fetched(box_.cms), BACKFILL_COLLECTION_NOTES);
    assert.ok(said.some((line) => line.includes(A) && line.includes(String(count))));

    await sweepAgain(box_);
    assert.equal(fetched(box_.cms), count, 'the rest is logged and none of the first is gone');
  });

  it('counts the notes that cannot be read', async () => {
    const ids = Array.from({ length: 500 }, (_unused, n) => answer(A, n));
    serveNote(note(A, POST, 'A busy one.'), ids);
    const { cms } = await site();
    await cms.replyBackfill.sweep();
    assert.equal(
      new Set(requested.filter((url) => url.startsWith(`${A}0`))).size,
      BACKFILL_COLLECTION_NOTES,
    );
  });

  it('reads a note once that is listed many times', async () => {
    const missing = answer(A, 1);
    const twice = answer(A, 2);
    serveNote(note(A, POST, 'A busy one.'), [missing, twice, missing, twice, missing]);
    web[twice] = () => json(note(twice, A, 'Another.', { replies: undefined }));
    const { cms } = await site();
    await cms.replyBackfill.sweep();
    const times = (id: string): number => requested.filter((url) => url === id).length;
    // Fedify repeats a signed request with its other signature format after an
    // error, a 404 included.
    assert.ok(times(missing) <= 2, `asked ${String(times(missing))} times`);
    assert.equal(creates(cms, twice).length, 1);
  });

  it('stops at the limit for one thread, still reads the next, and gets to all in the end', async () => {
    const parents = [1, 2, 3, 4, 5].map((n) => `${ADA}/statuses/${String(n)}`);
    for (const id of parents) serveCrowd(id, POST, 50);
    const next = `${CAROL}/statuses/9`;
    serveCrowd(next, postUrl(1), 5);
    const log = parents.map((id) => deliveredLine(id, ADA, POST)).join('');
    const box_ = await site(log + deliveredLine(next, CAROL, postUrl(1)), undefined, postFile(1));

    const said = await warningsOf(() => box_.cms.replyBackfill.sweep());
    assert.ok(creates(box_.cms, answer(next, 4)).length === 1, 'the next thread was read');
    assert.ok(fetched(box_.cms) - 5 <= BACKFILL_THREAD_NOTES);
    assert.ok(said.some((line) => line.includes(PERMALINK)));

    for (let turn = 0; turn < 6; turn += 1) await sweepAgain(box_);
    assert.equal(fetched(box_.cms), 5 * 50 + 5);
  });

  it('stops at the limit for one sweep, and the next sweep reads the thread it did not get to', async () => {
    const threads = [1, 2, 3];
    const parents = threads.map((n) => `${ADA}/statuses/${String(n)}`);
    const log = threads.map((n, at) => {
      serveCrowd(parents[at] ?? '', postUrl(n), BACKFILL_COLLECTION_NOTES);
      return deliveredLine(parents[at] ?? '', ADA, postUrl(n));
    });
    const box_ = await site(
      log.join(''),
      undefined,
      Object.assign({}, ...threads.map(postFile)) as Record<string, string>,
    );
    const [last = ''] = parents;

    const said = await warningsOf(() => box_.cms.replyBackfill.sweep());
    assert.ok(fetched(box_.cms) <= BACKFILL_SWEEP_NOTES);
    assert.ok(!requested.includes(last));
    assert.ok(said.some((line) => line.includes('for one sweep')));

    requested.length = 0;
    box_.clock.at = new Date(box_.clock.at.getTime() + 60 * 60 * 1000);
    await box_.cms.replyBackfill.sweep();
    assert.ok(requested.includes(last), 'the thread that was left');
    assert.ok(!requested.includes(parents[2] ?? ''), 'and not one that was read an hour ago');
  });
});

describe('the replies to a fetched reply', () => {
  it('are not read while it waits, and are once it is shown', async () => {
    serveNote(note(A, POST, 'Ada says hello.'), [B]);
    serveNote(note(B, A, 'Bob answers Ada.'), [C]);
    serveNote(note(C, B, 'Carol answers Bob.'), []);
    const box_ = await site(undefined, undefined, HOLD);

    await box_.cms.replyBackfill.sweep();
    await sweepAgain(box_);
    assert.ok(!requested.includes(`${B}/replies`));
    assert.equal(creates(box_.cms, C).length, 0);

    const [held] = box_.cms.admin.listComments({ status: 'pending' });
    assert.equal(held?.origin, B);
    await updateComment({ admin: box_.cms.admin, ...box_ }, held.id, { status: 'approved' });
    await sweepAgain(box_);
    assert.equal(creates(box_.cms, C).length, 1);
  });
});

describe('a collection that lists nothing', () => {
  const EMPTY_PAGE = { id: `${A}/replies?page=1`, type: 'CollectionPage', items: [] };

  for (const [what, collection, stays] of [
    ['counts replies', { totalItems: 1 }, true],
    ['counts replies on an empty page', { totalItems: 1, first: EMPTY_PAGE }, true],
    ['says nothing about its items', {}, true],
    ['counts none', { totalItems: 0 }, false],
    ['has an empty page and no count', { first: EMPTY_PAGE }, false],
  ] as const) {
    it(`${stays ? 'keeps' : 'removes'} the fetched reply when it ${what}`, async () => {
      serveNote(note(A, POST, 'Ada says hello.'), [B]);
      serveNote(note(B, A, 'Bob answers Ada.'), []);
      const box_ = await site();
      await box_.cms.replyBackfill.sweep();
      web[`${A}/replies`] = () =>
        json({ '@context': AS, id: `${A}/replies`, type: 'Collection', ...collection });
      await sweepAgain(box_);
      await sweepAgain(box_);
      assert.deepEqual(tree(box_.cms, box_.contentDir), stays ? [{ [A]: [B] }] : [A]);
    });
  }
});
