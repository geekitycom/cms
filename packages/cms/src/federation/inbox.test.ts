import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import type { TestContext } from 'node:test';

import { exportJwk, importJwk, signRequest } from '@fedify/fedify';
import {
  Announce,
  Create,
  CryptographicKey,
  Delete,
  Endpoints,
  Follow,
  Image,
  Like,
  Note,
  Person,
  PUBLIC_COLLECTION,
  Undo,
} from '@fedify/vocab';

import { writeUsers } from '../admin/__testing__/users.ts';
import { readDevModeRecord } from '../settings/dev-mode.ts';
import { readFileIfPresentSync } from '../files/atomic.ts';
import { createCms } from '../index.ts';
import type { Cms } from '../index.ts';
import { DEFAULT_SITE_SETTINGS } from '../site/settings.ts';
import { writeSiteSettings } from '../__testing__/site-settings.ts';
import { seedActorKeys, testKeyPair } from './__testing__/keys.ts';
import { readFollowerChanges } from './follower-history.ts';
import { followersFile, inboxFile, readFollowers, readInboxLog } from './records.ts';

/** The site under test. Fedify answers by origin, so every request uses this one. */
const BASE_URL = 'https://blog.example';

/** The one account this site has, and so the one actor it publishes. */
const LOCAL_USER = 'blog';
const SITE_ACTOR = `${BASE_URL}/author/${LOCAL_USER}/`;
const SITE_INBOX = `${SITE_ACTOR}inbox/`;
/** The instance-wide inbox, which a peer may deliver to instead (decision-14). */
const SHARED_INBOX = `${BASE_URL}/inbox/`;

/** The peer that follows, likes and boosts. It exists only in the fetch stub. */
const REMOTE_ORIGIN = 'https://remote.example';
const REMOTE_ACTOR = `${REMOTE_ORIGIN}/users/ada`;
const REMOTE_INBOX = `${REMOTE_ORIGIN}/users/ada/inbox`;
const REMOTE_SHARED_INBOX = `${REMOTE_ORIGIN}/inbox`;
const REMOTE_KEY = `${REMOTE_ACTOR}#main-key`;

/** A second peer, so a test can tell one actor's follow from another's. */
const OTHER_ACTOR = `${REMOTE_ORIGIN}/users/bob`;

/**
 * The fixture key pairs the two peers hold. Three identities are at play in
 * this file — the site, the actor it believes in, and somebody signing in that
 * actor's name — and each needs a pair of its own, or the test that refuses a
 * stranger's signature would be refusing its own.
 */
const REMOTE_PAIR = 1;
const STRANGER_PAIR = 2;

/** One POST the site made while handling an inbox delivery. */
interface Delivery {
  /** Where it went. */
  url: string;
  /** Its body, as the JSON-LD the peer would read. */
  body: Record<string, unknown>;
}

const started: Cms[] = [];
const temporaryDirs: string[] = [];
const deliveries: Delivery[] = [];

let remoteKeys: CryptoKeyPair;
/** A key pair that signs nothing the remote actor claims to own. */
let strangerKeys: CryptoKeyPair;
let remoteActorDocument: unknown;
let restoreFetch: () => void;
let authorizedFetch = false;
let actorGone = false;

before(async () => {
  remoteKeys = await testKeyPair(REMOTE_PAIR);
  strangerKeys = await testKeyPair(STRANGER_PAIR);
  remoteActorDocument = await remoteActor(remoteKeys.publicKey);
  restoreFetch = routeRemoteHost();
});

after(async () => {
  restoreFetch();
  for (const instance of started) await instance.close();
  await Promise.all(temporaryDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/** The actor document the stubbed host serves, with the key its requests are signed by. */
async function remoteActor(publicKey: CryptoKey): Promise<unknown> {
  const person = new Person({
    id: new URL(REMOTE_ACTOR),
    preferredUsername: 'ada',
    name: 'Ada Lovelace',
    url: new URL(`${REMOTE_ORIGIN}/@ada`),
    icon: new Image({ url: new URL(`${REMOTE_ORIGIN}/avatars/ada.png`) }),
    inbox: new URL(REMOTE_INBOX),
    endpoints: new Endpoints({ sharedInbox: new URL(REMOTE_SHARED_INBOX) }),
    publicKey: new CryptographicKey({
      id: new URL(REMOTE_KEY),
      owner: new URL(REMOTE_ACTOR),
      // Round-tripped through JWK so the document holds a key that was
      // exported the way a real instance would export it.
      publicKey: await importJwk(await exportJwk(publicKey), 'public'),
    }),
  });
  return await person.toJsonLd();
}

/**
 * Route the make-believe host through memory instead of the network.
 *
 * Fedify dereferences an actor with the global `fetch` and delivers with it
 * too, so replacing it is what lets one process hold both ends of a
 * federation: a GET of the remote actor answers with its document, and a POST
 * to its inbox is recorded rather than sent.
 */
function routeRemoteHost(): () => void {
  const original = globalThis.fetch;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== REMOTE_ORIGIN) return await original(input, init);

    if (request.method === 'POST') {
      deliveries.push({
        url: request.url,
        body: (await request.json()) as Record<string, unknown>,
      });
      return new Response('', { status: 202 });
    }
    if (url.pathname === '/keys/withdrawn') return new Response('Gone.', { status: 410 });
    if (url.pathname === new URL(REMOTE_ACTOR).pathname && actorGone) {
      return new Response('Gone.', { status: 410 });
    }
    if (url.pathname === new URL(REMOTE_ACTOR).pathname) {
      const signed = request.headers.has('signature') || request.headers.has('signature-input');
      if (authorizedFetch && !signed) return new Response('Request not signed', { status: 401 });
      return new Response(JSON.stringify(remoteActorDocument), {
        headers: { 'content-type': 'application/activity+json' },
      });
    }
    return new Response('Not found.', { status: 404 });
  }) as typeof fetch;

  return () => {
    globalThis.fetch = original;
  };
}

async function temporaryDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  temporaryDirs.push(dir);
  return dir;
}

/**
 * A federated CMS with no queue, so an activity is handled and any reply
 * delivered before the inbox request is answered, and with the private-address
 * guard off, because neither host in this file resolves.
 */
async function site(
  /** The id the account was published under elsewhere, when it has one. */
  storedActorId?: string,
  now?: () => Date,
): Promise<Cms> {
  const dataDir = await temporaryDir('geekity-inbox-data-');
  const contentDir = await temporaryDir('geekity-inbox-content-');
  // Before the site boots, so nothing here spends a quarter of a second
  // minting an actor key whose value no test in this file reads.
  seedActorKeys(dataDir, LOCAL_USER);

  await writeSiteSettings({
    contentDir,
    settings: {
      ...DEFAULT_SITE_SETTINGS,
      title: 'Geekity',
      tagline: 'A file-first CMS',
      base_url: BASE_URL,
      timezone: 'UTC',
      posts_per_page: 10,
      author: LOCAL_USER,
    },
  });
  writeUsers(dataDir, [
    {
      username: LOCAL_USER,
      profile: { displayName: 'Geekity' },
      ...(storedActorId === undefined ? {} : { actorId: storedActorId }),
    },
  ]);

  deliveries.length = 0;
  const instance = createCms({
    dataDir,
    contentDir,
    watch: false,
    baseUrl: BASE_URL,
    federation: { queue: null, allowPrivateAddress: true },
    ...(now === undefined ? {} : { now }),
  });
  started.push(instance);
  return instance;
}

/** The content directory the site under test writes its federation files to. */
function contentOf(instance: Cms): string {
  return instance.config.contentDir;
}

/** How a POST to the inbox is signed. */
interface PostOptions {
  /** The private key that signs it. The remote actor's, by default. */
  key?: CryptoKey;
  /** The key id the signature names. The remote actor's, by default. */
  keyId?: string;
  /** Skip the signature altogether. */
  unsigned?: boolean;
  /** Headers besides the content type, such as Fetch Metadata. */
  headers?: Record<string, string>;
}

/** How a POST to the inbox is addressed, signed and delivered. */
interface DeliverOptions extends PostOptions {
  /** Which inbox to deliver to. The user's own, by default. */
  inbox?: string;
}

/** Deliver one activity to the site's inbox, signed as a real peer would. */
async function deliver(
  instance: Cms,
  activity: { toJsonLd(): Promise<unknown> },
  options: DeliverOptions = {},
): Promise<Response> {
  const body = JSON.stringify(await activity.toJsonLd());
  const request = new Request(options.inbox ?? SITE_INBOX, {
    method: 'POST',
    headers: { ...options.headers, 'content-type': 'application/activity+json' },
    body,
  });
  const sent =
    options.unsigned === true
      ? request
      : await signRequest(
          request,
          options.key ?? remoteKeys.privateKey,
          new URL(options.keyId ?? REMOTE_KEY),
        );
  return await instance.app.request(sent);
}

/** A `Follow` of the site actor from the remote peer. */
function follow(id = `${REMOTE_ORIGIN}/follows/1`, actor = REMOTE_ACTOR): Follow {
  return new Follow({
    id: new URL(id),
    actor: new URL(actor),
    object: new URL(SITE_ACTOR),
  });
}

describe('a Follow', () => {
  it('stores the follower with the inboxes and the profile it published', async () => {
    const instance = await site();

    const response = await deliver(instance, follow());

    assert.equal(response.status, 202, await response.text());
    const stored = instance.admin.getFollower(LOCAL_USER, REMOTE_ACTOR);
    assert.equal(stored?.inboxId, REMOTE_INBOX);
    assert.equal(stored?.sharedInboxId, REMOTE_SHARED_INBOX);
    assert.equal(stored?.handle, '@ada@remote.example');
    assert.equal(stored?.name, 'Ada Lovelace');
    assert.equal(stored?.iconUrl, `${REMOTE_ORIGIN}/avatars/ada.png`);
    assert.equal(stored?.url, `${REMOTE_ORIGIN}/@ada`);
    assert.ok((stored?.followedAt ?? '') !== '', 'the follow was timed');
  });

  it('replies Accept to the follower’s inbox', async () => {
    const instance = await site();

    await deliver(instance, follow());

    const accept = deliveries.find((delivery) => delivery.url === REMOTE_INBOX);
    assert.ok(accept !== undefined, `nothing was delivered to ${REMOTE_INBOX}`);
    assert.equal(accept.body['type'], 'Accept');
    assert.equal(accept.body['actor'], SITE_ACTOR);
    const accepted = accept.body['object'] as Record<string, unknown> | string;
    const acceptedId = typeof accepted === 'string' ? accepted : accepted['id'];
    assert.equal(acceptedId, `${REMOTE_ORIGIN}/follows/1`);
  });

  it('in dev mode, stores the follower and holds the Accept (TASK-295)', async () => {
    const instance = await site();
    await instance.settings.set('dev_mode', new Map([['on', true]]), 'cli');

    const response = await deliver(instance, follow());

    assert.equal(response.status, 202, await response.text());
    assert.equal(instance.admin.getFollower(LOCAL_USER, REMOTE_ACTOR)?.inboxId, REMOTE_INBOX);
    assert.deepEqual(deliveries, [], 'no Accept went out');
    const held = readDevModeRecord(instance.config.dataDir).filter(
      (entry) => entry.type === 'held',
    );
    assert.equal(held.length, 1);
    assert.match(held[0]?.type === 'held' ? held[0].what : '', /^Accept /);
    assert.deepEqual(held[0]?.type === 'held' ? held[0].to : [], [REMOTE_INBOX]);
  });

  it('answers from the stored actor id when the user has one (AC #3)', async () => {
    const stored = `${BASE_URL}/?author=2`;
    const instance = await site(stored);

    await deliver(instance, follow());

    const accept = deliveries.find((delivery) => delivery.url === REMOTE_INBOX);
    assert.ok(accept !== undefined, `nothing was delivered to ${REMOTE_INBOX}`);
    assert.equal(accept.body['type'], 'Accept');
    assert.equal(accept.body['actor'], stored, 'the Accept comes from the id the peer followed');
    assert.match(
      String(accept.body['id']),
      /^https:\/\/blog\.example\/\?author=2#accept\//,
      'and its own id hangs off that actor',
    );
  });

  it('accepts a Follow addressed to the stored actor id itself', async () => {
    const stored = `${BASE_URL}/?author=2`;
    const instance = await site(stored);

    // What a peer that read the actor document actually sends: the `id` it
    // found there, which under a stored id is not the dispatcher path.
    const response = await deliver(
      instance,
      new Follow({
        id: new URL(`${REMOTE_ORIGIN}/follows/1`),
        actor: new URL(REMOTE_ACTOR),
        object: new URL(stored),
      }),
    );

    assert.equal(response.status, 202, await response.text());
    assert.equal(instance.admin.getFollower(LOCAL_USER, REMOTE_ACTOR)?.inboxId, REMOTE_INBOX);
    const accept = deliveries.find((delivery) => delivery.url === REMOTE_INBOX);
    assert.equal(accept?.body['actor'], stored);
  });

  it('ignores a Follow of something that is not the site actor', async () => {
    const instance = await site();

    await deliver(
      instance,
      new Follow({
        id: new URL(`${REMOTE_ORIGIN}/follows/elsewhere`),
        actor: new URL(REMOTE_ACTOR),
        object: new URL(`${BASE_URL}/2026/03/hello/`),
      }),
    );

    assert.equal(instance.admin.countFollowers(LOCAL_USER), 0);
    assert.deepEqual(deliveries, []);
  });

  it('is idempotent: following twice leaves one follower', async () => {
    const instance = await site();

    await deliver(instance, follow(`${REMOTE_ORIGIN}/follows/1`));
    await deliver(instance, follow(`${REMOTE_ORIGIN}/follows/2`));

    assert.equal(instance.admin.countFollowers(LOCAL_USER), 1);
  });

  it('is accepted at the shared inbox too, and lands on the user it named (AC #2)', async () => {
    // decision-14 puts the shared inbox at `/inbox/`, where a delivery names
    // no actor in the path: the addressee is read out of the activity, which
    // is what every instance-wide delivery relies on.
    const instance = await site();

    const response = await deliver(instance, follow(), { inbox: SHARED_INBOX });

    assert.equal(response.status, 202, await response.text());
    assert.equal(instance.admin.getFollower(LOCAL_USER, REMOTE_ACTOR)?.inboxId, REMOTE_INBOX);
    assert.deepEqual(
      readFollowers(contentOf(instance), LOCAL_USER).map((entry) => entry.actorId),
      [REMOTE_ACTOR],
      'and the file the site publishes says so',
    );
  });

  it('is accepted at either inbox whatever Fetch Metadata it carries (TASK-132)', async () => {
    // The admin refuses a cross-site POST. A peer's delivery is one by
    // definition, and it acts on no session, so nothing in front of the inbox
    // may read that header.
    const crossSite = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors' };

    for (const inbox of [SITE_INBOX, SHARED_INBOX]) {
      const instance = await site();
      const response = await deliver(instance, follow(), { inbox, headers: crossSite });

      assert.equal(response.status, 202, await response.text());
      assert.equal(instance.admin.countFollowers(LOCAL_USER), 1, inbox);
    }
  });

  it('records which user the inbox was told about', async () => {
    const instance = await site();

    await deliver(instance, follow());

    assert.deepEqual(
      readInboxLog(contentOf(instance)).map((line) => line.recipient),
      [LOCAL_USER],
      'the log attributes the activity to the actor it was addressed to',
    );
    assert.equal(instance.admin.listInboxActivities()[0]?.recipient, LOCAL_USER);
  });
});

describe('an Undo of a Follow', () => {
  it('removes the follower', async () => {
    const instance = await site();
    await deliver(instance, follow());
    assert.equal(instance.admin.countFollowers(LOCAL_USER), 1);

    const response = await deliver(
      instance,
      new Undo({
        id: new URL(`${REMOTE_ORIGIN}/undos/1`),
        actor: new URL(REMOTE_ACTOR),
        object: follow(),
      }),
    );

    assert.equal(response.status, 202, await response.text());
    assert.equal(instance.admin.countFollowers(LOCAL_USER), 0);
    assert.equal(instance.admin.getFollower(LOCAL_USER, REMOTE_ACTOR), undefined);
  });

  it('will not let one actor undo another actor’s follow', async () => {
    const instance = await site();
    await deliver(instance, follow());

    await deliver(
      instance,
      new Undo({
        id: new URL(`${REMOTE_ORIGIN}/undos/2`),
        actor: new URL(REMOTE_ACTOR),
        object: follow(`${REMOTE_ORIGIN}/follows/bob`, OTHER_ACTOR),
      }),
    );

    assert.equal(
      instance.admin.countFollowers(LOCAL_USER),
      1,
      'the follow that was not undone stands',
    );
  });
});

describe('a Delete of an actor', () => {
  it('removes the follower the deleted actor was', async () => {
    const instance = await site();
    await deliver(instance, follow());

    const response = await deliver(
      instance,
      new Delete({
        id: new URL(`${REMOTE_ACTOR}#delete`),
        actor: new URL(REMOTE_ACTOR),
        object: new URL(REMOTE_ACTOR),
      }),
    );

    assert.equal(response.status, 202, await response.text());
    assert.equal(instance.admin.countFollowers(LOCAL_USER), 0);
  });

  describe('whose key went with it', () => {
    // A key id the site has not cached, so verifying the Delete fetches it.
    const UNCACHED_KEY = `${REMOTE_ACTOR}#rsa-1`;

    afterEach(() => {
      actorGone = false;
    });

    function deleteOf(object: string): Delete {
      return new Delete({
        id: new URL(`${REMOTE_ACTOR}#delete`),
        actor: new URL(REMOTE_ACTOR),
        object: new URL(object),
      });
    }

    it('removes the follower, quietly, when the actor’s server says it is gone', async (t) => {
      const warn = t.mock.method(console, 'warn', () => undefined);
      const instance = await site();
      await deliver(instance, follow());
      actorGone = true;

      const response = await deliver(instance, deleteOf(REMOTE_ACTOR), { keyId: UNCACHED_KEY });

      assert.equal(response.status, 202, await response.text());
      assert.equal(instance.admin.countFollowers(LOCAL_USER), 0);
      assert.deepEqual(warn.mock.calls, []);
    });

    it('is refused when it deletes something other than the actor', async (t) => {
      t.mock.method(console, 'warn', () => undefined);
      const instance = await site();
      await deliver(instance, follow());
      actorGone = true;

      const response = await deliver(instance, deleteOf(`${REMOTE_ORIGIN}/notes/1`), {
        keyId: UNCACHED_KEY,
      });

      assert.equal(response.status, 401);
    });

    it('is refused when the gone key is not the actor’s own', async (t) => {
      t.mock.method(console, 'warn', () => undefined);
      const instance = await site();
      await deliver(instance, follow());

      const response = await deliver(instance, deleteOf(REMOTE_ACTOR), {
        keyId: `${REMOTE_ORIGIN}/keys/withdrawn`,
      });

      assert.equal(response.status, 401);
      assert.equal(instance.admin.countFollowers(LOCAL_USER), 1);
    });
  });

  it('leaves the follower alone when something other than the actor is deleted', async () => {
    const instance = await site();
    await deliver(instance, follow());

    await deliver(
      instance,
      new Delete({
        id: new URL(`${REMOTE_ORIGIN}/deletes/note`),
        actor: new URL(REMOTE_ACTOR),
        object: new URL(`${REMOTE_ORIGIN}/notes/1`),
      }),
    );

    assert.equal(instance.admin.countFollowers(LOCAL_USER), 1);
  });
});

describe('the inbound activity log', () => {
  it('records a Like with its actor, type, object and arrival time', async () => {
    const instance = await site();

    await deliver(
      instance,
      new Like({
        id: new URL(`${REMOTE_ORIGIN}/likes/1`),
        actor: new URL(REMOTE_ACTOR),
        object: new URL(`${BASE_URL}/2026/03/hello/`),
      }),
    );

    const logged = instance.admin
      .listInboxActivities()
      .find((entry) => entry.activityType === 'Like');
    assert.ok(logged !== undefined, 'the Like was logged');
    assert.equal(logged.actorId, REMOTE_ACTOR);
    assert.equal(logged.objectId, `${BASE_URL}/2026/03/hello/`);
    assert.equal(logged.activityId, `${REMOTE_ORIGIN}/likes/1`);
    assert.ok(logged.receivedAt !== '', 'the arrival was timed');
    assert.match(logged.json, /"Like"/);
  });

  it('records an Announce', async () => {
    const instance = await site();

    await deliver(
      instance,
      new Announce({
        id: new URL(`${REMOTE_ORIGIN}/announces/1`),
        actor: new URL(REMOTE_ACTOR),
        object: new URL(`${BASE_URL}/2026/03/hello/`),
      }),
    );

    const logged = instance.admin
      .listInboxActivities()
      .find((entry) => entry.activityType === 'Announce');
    assert.equal(logged?.actorId, REMOTE_ACTOR);
    assert.equal(logged?.objectId, `${BASE_URL}/2026/03/hello/`);
  });

  it('records a reply, which arrives as a Create of a Note', async () => {
    const instance = await site();

    await deliver(
      instance,
      new Create({
        id: new URL(`${REMOTE_ORIGIN}/creates/1`),
        actor: new URL(REMOTE_ACTOR),
        object: new Note({
          id: new URL(`${REMOTE_ORIGIN}/notes/1`),
          attribution: new URL(REMOTE_ACTOR),
          content: 'Good post.',
          replyTarget: new URL(`${BASE_URL}/2026/03/hello/`),
          to: PUBLIC_COLLECTION,
        }),
      }),
    );

    const logged = instance.admin
      .listInboxActivities()
      .find((entry) => entry.activityType === 'Create');
    assert.ok(logged !== undefined, 'the reply was logged');
    assert.equal(logged.actorId, REMOTE_ACTOR);
    assert.equal(logged.objectId, `${REMOTE_ORIGIN}/notes/1`);
    assert.match(logged.json, /Good post\./);

    // And it is indexed as a reply to that post, which is what makes the
    // comments feeds possible without reading every activity ever received.
    assert.equal(logged.inReplyTo, `${BASE_URL}/2026/03/hello/`);
    assert.equal(instance.admin.listRepliesTo(`${BASE_URL}/2026/03/hello/`).length, 1);
    // A stranger's reply waits, so it is not on the list of shown ones.
    assert.equal(logged.review, 'waiting');
    assert.deepEqual(instance.admin.listReplies(), []);
  });

  it('indexes a Like as no reply at all', async () => {
    const instance = await site();

    await deliver(
      instance,
      new Like({
        id: new URL(`${REMOTE_ORIGIN}/likes/3`),
        actor: new URL(REMOTE_ACTOR),
        object: new URL(`${BASE_URL}/2026/03/hello/`),
      }),
    );

    assert.equal(instance.admin.countInboxActivities(), 1);
    assert.deepEqual(instance.admin.listReplies(), []);
  });

  it('acts on none of them: a Like is not a follow and gets no reply', async () => {
    const instance = await site();

    await deliver(
      instance,
      new Like({
        id: new URL(`${REMOTE_ORIGIN}/likes/2`),
        actor: new URL(REMOTE_ACTOR),
        object: new URL(`${BASE_URL}/2026/03/hello/`),
      }),
    );

    assert.equal(instance.admin.countFollowers(LOCAL_USER), 0);
    assert.deepEqual(deliveries, []);
  });

  it('records the follow traffic too, so the log is the whole story', async () => {
    const instance = await site();

    await deliver(instance, follow());

    assert.deepEqual(
      instance.admin.listInboxActivities().map((entry) => entry.activityType),
      ['Follow'],
    );
  });
});

describe('an invalid HTTP signature', () => {
  it('is refused when the request is not signed at all', async () => {
    const instance = await site();

    const response = await deliver(instance, follow(), { unsigned: true });

    assert.ok(!response.ok, `an unsigned Follow was answered ${String(response.status)}`);
    assert.equal(instance.admin.countFollowers(LOCAL_USER), 0);
    assert.equal(instance.admin.countInboxActivities(), 0);
    assert.deepEqual(deliveries, []);
  });

  it('is refused when the signature is by a key the actor does not own', async () => {
    const instance = await site();

    const response = await deliver(instance, follow(), { key: strangerKeys.privateKey });

    assert.ok(!response.ok, `a forged Follow was answered ${String(response.status)}`);
    assert.equal(instance.admin.countFollowers(LOCAL_USER), 0);
    assert.equal(instance.admin.countInboxActivities(), 0);
    assert.deepEqual(deliveries, []);
  });

  it('is refused when the signature names a key nobody publishes', async () => {
    const instance = await site();

    const response = await deliver(instance, follow(), {
      keyId: `${REMOTE_ACTOR}#unpublished-key`,
    });

    assert.ok(
      !response.ok,
      `a Follow signed by an unknown key was answered ${String(response.status)}`,
    );
    assert.equal(instance.admin.countFollowers(LOCAL_USER), 0);
  });
});

describe('a delivery refused for its signature (TASK-427)', () => {
  async function warnings(t: TestContext, run: () => Promise<unknown>): Promise<string[]> {
    const warn = t.mock.method(console, 'warn', () => undefined);
    await run();
    const lines = warn.mock.calls.map((call) => String(call.arguments[0]));
    warn.mock.restore();
    return lines;
  }

  const FOLLOW = `actor=${REMOTE_ACTOR} type=Follow id=${REMOTE_ORIGIN}/follows/1`;

  it('logs a missing signature at the personal inbox, and still answers 401', async (t) => {
    const instance = await site();
    let status = 0;

    const lines = await warnings(t, async () => {
      status = (await deliver(instance, follow(), { unsigned: true })).status;
    });

    assert.equal(status, 401);
    assert.deepEqual(lines, [
      `Refused an inbox POST to /author/blog/inbox/: no signature; keyId=none ${FOLLOW}`,
    ]);
  });

  it('logs one line for an activity whose id has line breaks', async (t) => {
    const instance = await site();
    const sent = {
      toJsonLd: async () => ({
        ...((await follow().toJsonLd()) as object),
        id: `${REMOTE_ACTOR}#a\nb`,
      }),
    };

    const lines = await warnings(t, () => deliver(instance, sent, { unsigned: true }));

    assert.equal(lines.length, 1);
    assert.ok(lines[0]?.endsWith(` id=${REMOTE_ACTOR}#ab`), lines[0]);
  });

  it('logs a key that 404s at the shared inbox', async (t) => {
    const instance = await site();
    const keyId = `${REMOTE_ORIGIN}/keys/gone#main-key`;

    const lines = await warnings(t, () =>
      deliver(instance, follow(), { inbox: SHARED_INBOX, keyId }),
    );

    assert.deepEqual(lines, [
      `Refused an inbox POST to /inbox/: key not fetchable (HTTP 404); keyId=${keyId} ${FOLLOW}`,
    ]);
  });

  it('logs a stale Date, and holds back the next refusal from that keyId', async (t) => {
    const instance = await site();
    const stale = new Date(Date.now() - 2 * 60 * 60 * 1000).toUTCString();

    const lines = await warnings(t, async () => {
      await deliver(instance, follow(), { headers: { date: stale } });
      await deliver(instance, follow(), { key: strangerKeys.privateKey, inbox: SHARED_INBOX });
    });

    assert.deepEqual(lines, [
      `Refused an inbox POST to /author/blog/inbox/: date out of range (Date ${stale}); keyId=${REMOTE_KEY} ${FOLLOW}`,
    ]);
    assert.equal(lines.length, 1, 'the second refusal from the same keyId is held back');
  });

  it('logs a signature that does not match', async (t) => {
    const instance = await site();

    const lines = await warnings(t, () =>
      deliver(instance, follow(), { key: strangerKeys.privateKey }),
    );

    assert.deepEqual(lines, [
      `Refused an inbox POST to /author/blog/inbox/: signature mismatch; keyId=${REMOTE_KEY} ${FOLLOW}`,
    ]);
  });

  it('logs nothing for a delivery it accepts', async (t) => {
    const instance = await site();

    const lines = await warnings(t, () => deliver(instance, follow()));

    assert.deepEqual(lines, []);
    assert.equal(instance.admin.countFollowers(LOCAL_USER), 1);
  });
});

describe('with the clock pinned through createCms', () => {
  const PINNED = '2026-05-06T07:08:09.000Z';
  const pinned = () => new Date(PINNED);

  it('stamps a follower with the pinned instant, in the index and the file', async () => {
    const instance = await site(undefined, pinned);

    await deliver(instance, follow());

    assert.equal(instance.admin.getFollower(LOCAL_USER, REMOTE_ACTOR)?.followedAt, PINNED);
    assert.equal(readFollowers(contentOf(instance), LOCAL_USER)[0]?.followedAt, PINNED);
  });

  it('stamps an inbox activity with the pinned instant, in the index and the month file', async () => {
    const instance = await site(undefined, pinned);

    await deliver(
      instance,
      new Like({
        id: new URL(`${REMOTE_ORIGIN}/likes/pinned`),
        actor: new URL(REMOTE_ACTOR),
        object: new URL(`${BASE_URL}/2026/03/hello/`),
      }),
    );

    const logged = instance.admin
      .listInboxActivities()
      .find((entry) => entry.activityType === 'Like');
    assert.equal(logged?.receivedAt, PINNED);
    assert.deepEqual(
      readInboxLog(contentOf(instance)).map((line) => line.receivedAt),
      [PINNED],
    );
    assert.ok(readFileIfPresentSync(inboxFile(contentOf(instance), PINNED)) !== undefined);
  });
});

describe('the federation files', () => {
  it('gains the follower on a Follow and loses it on an Undo, valid JSON throughout', async () => {
    const instance = await site();

    await deliver(instance, follow());

    const held = readFollowers(contentOf(instance), LOCAL_USER);
    assert.deepEqual(
      held.map((follower) => [follower.actorId, follower.inboxId, follower.handle]),
      [[REMOTE_ACTOR, REMOTE_INBOX, '@ada@remote.example']],
    );
    assert.equal(held[0]?.sharedInboxId, REMOTE_SHARED_INBOX);
    assert.equal(held[0]?.name, 'Ada Lovelace');
    assert.equal(held[0]?.iconUrl, `${REMOTE_ORIGIN}/avatars/ada.png`);
    assert.equal(held[0]?.url, `${REMOTE_ORIGIN}/@ada`);

    await deliver(
      instance,
      new Undo({
        id: new URL(`${REMOTE_ORIGIN}/undos/file`),
        actor: new URL(REMOTE_ACTOR),
        object: follow(),
      }),
    );

    assert.deepEqual(readFollowers(contentOf(instance), LOCAL_USER), []);
    assert.deepEqual(
      JSON.parse(readFileIfPresentSync(followersFile(contentOf(instance), LOCAL_USER)) ?? 'null'),
      [],
    );
  });

  it('records a Follow and its Undo in the follower history', async () => {
    const instance = await site();

    await deliver(instance, follow());
    await deliver(
      instance,
      new Undo({
        id: new URL(`${REMOTE_ORIGIN}/undos/history`),
        actor: new URL(REMOTE_ACTOR),
        object: follow(),
      }),
    );

    assert.deepEqual(
      readFollowerChanges(instance.config.dataDir).map(({ username, change, count }) => [
        username,
        change,
        count,
      ]),
      [
        [LOCAL_USER, 'follow', 1],
        [LOCAL_USER, 'unfollow', 0],
      ],
    );
  });

  it('loses the follower when the actor deletes itself', async () => {
    const instance = await site();
    await deliver(instance, follow());

    await deliver(
      instance,
      new Delete({
        id: new URL(`${REMOTE_ORIGIN}/deletes/1`),
        actor: new URL(REMOTE_ACTOR),
        object: new URL(REMOTE_ACTOR),
      }),
    );

    assert.deepEqual(readFollowers(contentOf(instance), LOCAL_USER), []);
  });

  it('gains a line per like, boost and reply, in the month they arrived in', async () => {
    const instance = await site();

    await deliver(
      instance,
      new Like({
        id: new URL(`${REMOTE_ORIGIN}/likes/file`),
        actor: new URL(REMOTE_ACTOR),
        object: new URL(`${BASE_URL}/2026/03/hello/`),
      }),
    );
    await deliver(
      instance,
      new Announce({
        id: new URL(`${REMOTE_ORIGIN}/announces/file`),
        actor: new URL(REMOTE_ACTOR),
        object: new URL(`${BASE_URL}/2026/03/hello/`),
      }),
    );
    await deliver(
      instance,
      new Create({
        id: new URL(`${REMOTE_ORIGIN}/creates/file`),
        actor: new URL(REMOTE_ACTOR),
        object: new Note({
          id: new URL(`${REMOTE_ORIGIN}/notes/file`),
          attribution: new URL(REMOTE_ACTOR),
          content: 'Good post.',
          replyTarget: new URL(`${BASE_URL}/2026/03/hello/`),
          to: PUBLIC_COLLECTION,
        }),
      }),
    );

    const log = readInboxLog(contentOf(instance));
    const types = log.map((line) => (JSON.parse(line.json) as { type: string }).type);
    assert.deepEqual(types, ['Like', 'Announce', 'Create']);

    // Every line is one whole compact activity with the arrival time in front
    // of it, and it landed in the file for the month it arrived in.
    const month = inboxFile(contentOf(instance), log[0]?.receivedAt ?? '');
    const text = readFileIfPresentSync(month) ?? '';
    assert.equal(text.split('\n').filter((line) => line !== '').length, 3);
    assert.ok(text.endsWith('\n'), 'every line, the last one included, is terminated');
    assert.match(text, /"receivedAt":"20/);
    assert.match(text, /Good post\./);

    // And what the index says is what the file says, because the row is
    // derived from the line either way.
    assert.deepEqual(
      instance.admin
        .listInboxActivities()
        .map((entry) => entry.activityType)
        .reverse(),
      types,
    );
  });
});

describe('a peer in authorized fetch mode', () => {
  beforeEach(() => {
    authorizedFetch = true;
  });

  afterEach(() => {
    authorizedFetch = false;
  });

  it('has its delivery to the shared inbox accepted, the key fetched signed', async () => {
    const instance = await site();

    const response = await deliver(instance, follow(), { inbox: SHARED_INBOX });

    assert.equal(response.status, 202, await response.text());
    assert.equal(deliveries.filter((delivery) => delivery.body['type'] === 'Accept').length, 1);
  });
});

describe('one Follow delivered to two inboxes', () => {
  it('is handled once, because the canonical inbox dedupes per origin', async () => {
    const instance = await site();

    // Fedify's default idempotence folds the recipient into the key, so the
    // personal inbox (recipient `blog`) and the shared one (no recipient) would
    // each handle it, and the follower would be told twice. A plugin's second
    // federation shares this KV store and relies on the same rule (doc-8).
    await deliver(instance, follow(), { inbox: SITE_INBOX });
    await deliver(instance, follow(), { inbox: SHARED_INBOX });

    assert.equal(
      deliveries.filter((delivery) => delivery.body['type'] === 'Accept').length,
      1,
      'the follower is told once',
    );
  });
});
