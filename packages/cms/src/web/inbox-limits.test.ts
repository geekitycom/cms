import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, afterEach, beforeEach, describe, it, mock } from 'node:test';

import { exportJwk, importJwk, signJsonLd, signRequest } from '@fedify/fedify';
import { CryptographicKey, Person } from '@fedify/vocab';

import { sandbox } from '../admin/__testing__/harness.ts';
import { writeUsers } from '../admin/__testing__/users.ts';
import { seedActorKeys, testKeyPair } from '../federation/__testing__/keys.ts';
import type { Cms } from '../index.ts';
import { definePlugin, HOST_API_VERSION } from '../plugin.ts';
import { INBOX_MAX_BYTES } from './federation-routes.ts';

const BASE_URL = 'https://blog.example';
const POST_ID = `${BASE_URL}/2026/09/hello-world/`;
const PERSONAL_INBOX = `${BASE_URL}/author/blog/inbox/`;
const SHARED_INBOX = `${BASE_URL}/inbox/`;
const PLUGIN = '@test/another-inbox';
const PLUGIN_INBOX = `${BASE_URL}/elsewhere/inbox`;

const AS = 'https://www.w3.org/ns/activitystreams';
const SECURITY = 'https://w3id.org/security/v1';
/** A public address, so the site reads it with its private-address guard on and asks no DNS server. */
const PEER = 'https://93.184.216.34';
const ADA = `${PEER}/users/ada`;
const ADA_KEY = `${ADA}#main-key`;
/** The context Pleroma and Akkoma serve from each instance and name in all they send. */
const INSTANCE_CONTEXT = `${PEER}/schemas/litepub-0.1.jsonld`;

const keys = await testKeyPair(1);
const box = sandbox();
after(() => box.cleanup());

const fetched: string[] = [];
let actorDocument: Record<string, unknown>;

beforeEach(async () => {
  fetched.length = 0;
  actorDocument = await actor([AS, SECURITY]);
  mock.method(globalThis, 'fetch', (input: Request | URL | string) => {
    const url = input instanceof Request ? input.url : String(input);
    fetched.push(url);
    return Promise.resolve(
      url === ADA || url === ADA_KEY
        ? new Response(JSON.stringify(actorDocument), {
            headers: { 'content-type': 'application/activity+json' },
          })
        : new Response('Not found.', { status: 404 }),
    );
  });
});

afterEach(() => {
  mock.restoreAll();
});

async function actor(context: unknown): Promise<Record<string, unknown>> {
  const person = new Person({
    id: new URL(ADA),
    preferredUsername: 'ada',
    inbox: new URL(`${ADA}/inbox`),
    publicKey: new CryptographicKey({
      id: new URL(ADA_KEY),
      owner: new URL(ADA),
      publicKey: await importJwk(await exportJwk(keys.publicKey), 'public'),
    }),
  });
  const document = (await person.toJsonLd({
    format: 'compact',
    context: [AS, SECURITY],
  })) as Record<string, unknown>;
  return { ...document, '@context': context };
}

const anotherInbox = definePlugin({
  name: PLUGIN,
  version: '1.0.0',
  label: 'Another inbox',
  description: 'Serves an inbox of its own.',
  hostApi: HOST_API_VERSION,
  register(host) {
    host.federation(async ({ request }, next) => {
      if (new URL(request.url).pathname !== '/elsewhere/inbox') return await next();
      return new Response(String((await request.text()).length), { status: 202 });
    });
  },
});

async function site(): Promise<{ cms: Cms; looked: string[] }> {
  const contentDir = await box.dir('geekity-inbox-limits-content-');
  const dataDir = await box.dir('geekity-inbox-limits-data-');
  await mkdir(path.join(contentDir, '_data'), { recursive: true });
  await mkdir(path.join(contentDir, 'posts'), { recursive: true });
  await writeFile(
    path.join(contentDir, '_data', 'site.json'),
    JSON.stringify({ title: 'A Site', author: 'blog', plugins: { [PLUGIN]: { enabled: true } } }),
  );
  await writeFile(
    path.join(contentDir, 'posts', '2026-09-19-hello-world.md'),
    "---\ntitle: Hello\ndate: '2026-09-19T09:00:00Z'\npermalink: /2026/09/hello-world/\n---\n\nWords.\n",
  );
  seedActorKeys(dataDir, 'blog');
  writeUsers(dataDir, [{ username: 'blog' }]);
  const looked: string[] = [];
  const cms = await box.open({
    contentDir,
    dataDir,
    baseUrl: BASE_URL,
    federation: { queue: null },
    hostLookup: (name) => {
      looked.push(name);
      return Promise.resolve(['93.184.216.35']);
    },
    plugins: [anotherInbox],
  });
  return { cms, looked };
}

function like(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    '@context': AS,
    id: `${PEER}/likes/1`,
    type: 'Like',
    actor: ADA,
    object: POST_ID,
    ...extra,
  };
}

function inboxPost(body: string | ReadableStream<Uint8Array>, inbox = PERSONAL_INBOX): Request {
  return new Request(inbox, {
    method: 'POST',
    headers: { 'content-type': 'application/activity+json' },
    body,
    duplex: 'half',
  } as RequestInit);
}

async function signed(activity: Record<string, unknown>): Promise<Request> {
  return await signRequest(inboxPost(JSON.stringify(activity)), keys.privateKey, new URL(ADA_KEY));
}

/** Deliver, and wait for the sender's profile to be read, so one test's fetches end with it. */
async function deliver(cms: Cms, request: Request): Promise<Response> {
  const response = await cms.app.request(request);
  await cms.actorProfiles.settled();
  return response;
}

function likers(cms: Cms): string[] {
  return cms.admin.listInboxActivities({ limit: 10 }).map((entry) => entry.actorId);
}

function streamed(bytes: number): ReadableStream<Uint8Array> {
  const chunk = new Uint8Array(64 * 1024).fill(0x20);
  let left = bytes;
  return new ReadableStream({
    pull(controller) {
      if (left <= 0) {
        controller.close();
        return;
      }
      controller.enqueue(chunk.subarray(0, Math.min(left, chunk.length)));
      left -= chunk.length;
    },
  });
}

describe('the size of an inbox delivery', () => {
  for (const [name, inbox] of [
    ['a personal inbox', PERSONAL_INBOX],
    ['the shared inbox', SHARED_INBOX],
    ['an inbox a plugin serves', PLUGIN_INBOX],
  ] as const) {
    it(`is refused over the limit at ${name}, by its Content-Length`, async () => {
      const { cms } = await site();
      const request = inboxPost('{}', inbox);
      request.headers.set('content-length', String(INBOX_MAX_BYTES + 1));

      assert.equal((await deliver(cms, request)).status, 413);
    });

    it(`is refused over the limit at ${name}, with no Content-Length`, async () => {
      const { cms } = await site();
      const request = inboxPost(streamed(INBOX_MAX_BYTES + 1), inbox);
      assert.equal(request.headers.get('content-length'), null);

      assert.equal((await deliver(cms, request)).status, 413);
    });
  }

  it('reaches a plugin whole when it is exactly the limit', async () => {
    const { cms } = await site();

    const response = await deliver(cms, inboxPost(streamed(INBOX_MAX_BYTES), PLUGIN_INBOX));

    assert.equal(response.status, 202);
    assert.equal(await response.text(), String(INBOX_MAX_BYTES));
  });

  it('leaves the signature good on one sent with no Content-Length', async () => {
    const { cms } = await site();

    const request = await signed(like());
    assert.equal(request.headers.get('content-length'), null);
    const response = await deliver(cms, request);

    assert.equal(response.status, 202, await response.text());
    assert.deepEqual(likers(cms), [ADA]);
  });
});

describe('the contexts an inbox delivery names', () => {
  it('are not looked up or fetched when it is unsigned', async () => {
    const { cms, looked } = await site();
    const contexts = [1, 2, 3].map((n) => `https://other.example/context/${String(n)}`);

    const response = await deliver(
      cms,
      inboxPost(JSON.stringify(like({ '@context': [AS, ...contexts] }))),
    );

    assert.equal(response.status, 401);
    assert.deepEqual(looked, []);
    assert.deepEqual(fetched, []);
  });

  it('do not stop a signed one that also names a context the site does not know', async () => {
    const { cms, looked } = await site();

    const response = await deliver(
      cms,
      await signed(like({ '@context': [AS, 'https://other.example/context/1'] })),
    );

    assert.equal(response.status, 202, await response.text());
    assert.deepEqual(likers(cms), [ADA]);
    assert.deepEqual(looked, []);
  });

  it('are known when they are the sending server’s own copy of the LitePub one', async () => {
    const { cms } = await site();
    actorDocument = await actor([AS, INSTANCE_CONTEXT, { '@language': 'und' }]);

    const response = await deliver(
      cms,
      await signed(like({ '@context': [AS, INSTANCE_CONTEXT, { '@language': 'und' }] })),
    );

    assert.equal(response.status, 202, await response.text());
    assert.deepEqual(likers(cms), [ADA]);
    assert.ok(!fetched.includes(INSTANCE_CONTEXT), fetched.join(', '));
  });

  it('may be the only ones that define the sender’s key, though the site knows none', async () => {
    const { cms } = await site();
    const context = `${PEER}/contexts`;
    actorDocument = await actor([AS, context]);

    const response = await deliver(cms, await signed(like()));

    assert.equal(response.status, 202, await response.text());
    assert.deepEqual(likers(cms), [ADA]);
    assert.ok(!fetched.includes(context), fetched.join(', '));
  });

  it('are known by http as well as https', async () => {
    const { cms } = await site();

    const response = await deliver(
      cms,
      await signed(like({ '@context': 'http://www.w3.org/ns/activitystreams' })),
    );

    assert.equal(response.status, 202, await response.text());
    assert.deepEqual(likers(cms), [ADA]);
  });
});

describe('an inbox delivery signed in its body', () => {
  it('is accepted with no HTTP signature', async () => {
    const { cms } = await site();
    const body = await signJsonLd(
      like({ '@context': [AS, SECURITY] }),
      keys.privateKey,
      new URL(ADA_KEY),
      {},
    );

    const response = await deliver(cms, inboxPost(JSON.stringify(body)));

    assert.equal(response.status, 202, await response.text());
    assert.deepEqual(likers(cms), [ADA]);
  });
});
