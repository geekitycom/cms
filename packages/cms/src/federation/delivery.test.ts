import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { watch } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';

import { exportJwk, importJwk, InProcessMessageQueue, ParallelMessageQueue } from '@fedify/fedify';
import type { MessageQueue } from '@fedify/fedify';
import { CryptographicKey, Endpoints, Image, Note, Person } from '@fedify/vocab';

import { csrfField } from '../admin/__testing__/harness.ts';
import type { Browser } from '../admin/__testing__/harness.ts';
import { writeUsers } from '../admin/__testing__/users.ts';
import { createCms } from '../index.ts';
import type { Cms } from '../index.ts';
import type { Delivery as RecordedDelivery } from '../store/admin-store.ts';
import { DEFAULT_SITE_SETTINGS } from '../site/settings.ts';
import { writeSiteSettings } from '../__testing__/site-settings.ts';
import { listUsers } from '../site/users.ts';
import { lockQueuedOrderingKeys, queuedMessages } from '../__testing__/federation-queue.ts';
import { nextEvent } from '../__testing__/wait.ts';
import { seedActorKeys, testKeyPair } from './__testing__/keys.ts';
import { signedInAs } from './__testing__/session.ts';
import { addFollower, removeFollower } from './records.ts';
import { handleDirectory } from '../content/handles.ts';
import { fillCitation } from '../content/save.ts';
import { resendJob } from './resend-job.ts';
import { retryDeliveriesJob } from './retry-job.ts';
import { SITE } from '../site/namespace.ts';
import { readDevModeRecord } from '../settings/dev-mode.ts';
import type { DevModeEntry } from '../settings/dev-mode.ts';

/** The site under test. Fedify answers by origin, so every request uses this one. */
const BASE_URL = 'https://blog.example';

/**
 * The one account these sites have — the name the setup form creates — and so
 * the actor every post is announced by (decision-14).
 */
const ADA = 'ada';
const ACTOR_URL = `${BASE_URL}/author/${ADA}/`;

/** The peer that follows the site. It exists only in the fetch stub. */
const REMOTE_ORIGIN = 'https://remote.example';
const REMOTE_ACTOR = `${REMOTE_ORIGIN}/users/ada`;
const REMOTE_INBOX = `${REMOTE_ORIGIN}/users/ada/inbox`;
const REMOTE_SHARED_INBOX = `${REMOTE_ORIGIN}/inbox`;
const REMOTE_KEY = `${REMOTE_ACTOR}#main-key`;

/**
 * The fixture key pair the peer signs and is verified by, which is not the one
 * the site under test holds: two identities whose keys were the same would
 * prove nothing about a signature.
 */
const REMOTE_PAIR = 1;

/** A second follower on the same instance, so a shared inbox has two people behind it. */
const OTHER_ACTOR = `${REMOTE_ORIGIN}/users/bob`;
const OTHER_INBOX = `${REMOTE_ORIGIN}/users/bob/inbox`;

/** A third host, whose inbox answers every delivery with a server error. */
const BROKEN_ORIGIN = 'https://broken.example';
const BROKEN_ACTOR = `${BROKEN_ORIGIN}/users/nobody`;
const BROKEN_INBOX = `${BROKEN_ORIGIN}/users/nobody/inbox`;

const STRANGER_ORIGIN = 'https://stranger.example';
const MISATTRIBUTED_NOTE = `${STRANGER_ORIGIN}/notes/1`;

/**
 * A fediverse author nobody here follows, and the status of theirs a post
 * likes or reposts (TASK-169). The status is served at its id and at the URL
 * a browser shows, which differ, as Mastodon's do.
 */
const CAROL_ACTOR = `${REMOTE_ORIGIN}/users/carol`;
const CAROL_INBOX = `${REMOTE_ORIGIN}/users/carol/inbox`;
const STATUS_ID = `${REMOTE_ORIGIN}/users/carol/statuses/1`;
const STATUS_URL = `${REMOTE_ORIGIN}/@carol/1`;

const SHARED_INBOX_AUTHOR = `${REMOTE_ORIGIN}/users/dora`;
const SHARED_INBOX_AUTHOR_STATUS_ID = `${REMOTE_ORIGIN}/users/dora/statuses/2`;
const SHARED_INBOX_AUTHOR_STATUS_URL = `${REMOTE_ORIGIN}/@dora/2`;

/** A page on the remote host that is no ActivityPub object. */
const PLAIN_PAGE = `${REMOTE_ORIGIN}/blog/a-page/`;

const SLOW_PAGE = `${REMOTE_ORIGIN}/blog/slow-page/`;

const ERIN_ACTOR = `${REMOTE_ORIGIN}/users/erin`;
const ERIN_INBOX = `${REMOTE_ORIGIN}/users/erin/inbox`;
const ERIN_PROFILE = `${REMOTE_ORIGIN}/@erin`;

/**
 * An account whose handle is on the stranger's host while its actor is on the
 * remote one, as a Mastodon server with a separate web domain publishes it:
 * the actor's own host answers WebFinger with the handle as its subject.
 */
const FRANK_ACTOR = `${REMOTE_ORIGIN}/users/frank`;
const FRANK_INBOX = `${REMOTE_ORIGIN}/users/frank/inbox`;

const RELAY_ACTOR = `${REMOTE_ORIGIN}/relay`;
const RELAY_INBOX = `${REMOTE_ORIGIN}/relay/inbox`;

/** One POST the site made while delivering. */
interface Delivery {
  /** Where it went. */
  url: string;
  /** Its body, as the JSON-LD the peer would read. */
  body: Record<string, unknown>;
  /**
   * What it was signed with: the `Signature-Input` header RFC 9421 asks for,
   * which names the key id a receiving server has to dereference.
   */
  signature: string;
}

const started: Cms[] = [];
const temporaryDirs: string[] = [];
const deliveries: Delivery[] = [];
const arrivals = new Set<() => void>();
const ownFetches: string[] = [];

let remoteActorDocument: unknown;
let carolDocument: unknown;
let statusDocument: unknown;
let sharedInboxAuthorDocument: unknown;
let sharedInboxAuthorStatusDocument: unknown;
let erinDocument: unknown;
let frankDocument: unknown;
let misattributedNoteDocument: unknown;
const webfingerLookups: string[] = [];
let restoreFetch: () => void;
let slowPage: Promise<void> = Promise.resolve();
let inboxes: Promise<void> = Promise.resolve();
let rejectingEveryPost = false;
let refusalStatus = 503;
let refusalBody = 'Try again later.';
const refused: string[] = [];
let postsBegun = 0;
let statusUnavailable = false;

before(async () => {
  const keys = await testKeyPair(REMOTE_PAIR);
  remoteActorDocument = await remoteActor(keys.publicKey);
  carolDocument = await new Person({
    id: new URL(CAROL_ACTOR),
    preferredUsername: 'carol',
    inbox: new URL(CAROL_INBOX),
  }).toJsonLd();
  statusDocument = await new Note({
    id: new URL(STATUS_ID),
    url: new URL(STATUS_URL),
    attribution: new URL(CAROL_ACTOR),
    content: 'Something worth liking.',
  }).toJsonLd();
  sharedInboxAuthorDocument = await new Person({
    id: new URL(SHARED_INBOX_AUTHOR),
    preferredUsername: 'dora',
    inbox: new URL(`${SHARED_INBOX_AUTHOR}/inbox`),
    endpoints: new Endpoints({ sharedInbox: new URL(REMOTE_SHARED_INBOX) }),
  }).toJsonLd();
  sharedInboxAuthorStatusDocument = await new Note({
    id: new URL(SHARED_INBOX_AUTHOR_STATUS_ID),
    url: new URL(SHARED_INBOX_AUTHOR_STATUS_URL),
    attribution: new URL(SHARED_INBOX_AUTHOR),
    content: 'Something worth answering.',
  }).toJsonLd();
  erinDocument = await new Person({
    id: new URL(ERIN_ACTOR),
    preferredUsername: 'erin',
    url: new URL(ERIN_PROFILE),
    inbox: new URL(ERIN_INBOX),
  }).toJsonLd();
  frankDocument = await new Person({
    id: new URL(FRANK_ACTOR),
    preferredUsername: 'frank',
    inbox: new URL(FRANK_INBOX),
  }).toJsonLd();
  misattributedNoteDocument = await new Note({
    id: new URL(MISATTRIBUTED_NOTE),
    url: new URL(MISATTRIBUTED_NOTE),
    attribution: new URL(CAROL_ACTOR),
    content: 'Something carol did not write.',
  }).toJsonLd();
  restoreFetch = routeRemoteHost();
});

// A site left running past its test can still send, and what it sends would
// land in the next test's deliveries.
afterEach(async () => {
  rejectingEveryPost = false;
  refusalStatus = 503;
  refusalBody = 'Try again later.';
  statusUnavailable = false;
  inboxes = Promise.resolve();
  for (const instance of started.splice(0)) await instance.close();
});

after(async () => {
  restoreFetch();
  for (const instance of started) await instance.close();
  await Promise.all(temporaryDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/** The actor document the stubbed host serves when the site dereferences the follower. */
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
      publicKey: await importJwk(await exportJwk(publicKey), 'public'),
    }),
  });
  return await person.toJsonLd();
}

/**
 * Route the make-believe hosts through memory instead of the network: a POST to
 * a follower's inbox is recorded rather than sent, and the broken host answers
 * every one of them with a server error.
 *
 * The URL is read without consuming the argument, so a request for anything
 * else — a JSON-LD context Fedify has not cached — reaches the real `fetch`
 * untouched.
 */
function routeRemoteHost(): () => void {
  const original = globalThis.fetch;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(requestUrl(input));
    if (url.origin === BROKEN_ORIGIN) {
      return new Response('This instance is having a bad day.', { status: 500 });
    }
    if (url.origin === BASE_URL) ownFetches.push(url.href);
    if (url.origin === STRANGER_ORIGIN) {
      if (url.pathname === '/.well-known/webfinger') {
        const resource = url.searchParams.get('resource') ?? '';
        webfingerLookups.push(resource);
        const self = new Map([
          ['acct:mallory@stranger.example', ERIN_ACTOR],
          ['acct:frank@stranger.example', FRANK_ACTOR],
        ]).get(resource);
        if (self === undefined) return new Response('', { status: 404 });
        return Response.json({
          subject: resource,
          links: [{ rel: 'self', type: 'application/activity+json', href: self }],
        });
      }
      if (url.href !== MISATTRIBUTED_NOTE) return new Response('Not found.', { status: 404 });
      return new Response(JSON.stringify(misattributedNoteDocument), {
        headers: { 'content-type': 'application/activity+json' },
      });
    }
    if (url.origin !== REMOTE_ORIGIN) return await original(input, init);

    const request = new Request(input, init);
    if (request.method === 'POST') {
      postsBegun += 1;
      for (const arrived of arrivals) arrived();
      await inboxes;
      if (rejectingEveryPost) {
        refused.push(request.url);
        for (const arrived of arrivals) arrived();
        return new Response(refusalBody, { status: refusalStatus });
      }
      deliveries.push({
        url: request.url,
        signature: request.headers.get('signature-input') ?? request.headers.get('signature') ?? '',
        body: (await request.json()) as Record<string, unknown>,
      });
      for (const arrived of arrivals) arrived();
      return new Response('', { status: 202 });
    }
    if (url.pathname === new URL(REMOTE_ACTOR).pathname) {
      return new Response(JSON.stringify(remoteActorDocument), {
        headers: { 'content-type': 'application/activity+json' },
      });
    }
    if (
      statusUnavailable &&
      [STATUS_ID, STATUS_URL].some((status) => new URL(status).pathname === url.pathname)
    ) {
      return new Response('Service unavailable.', { status: 503 });
    }
    const served = new Map([
      [new URL(CAROL_ACTOR).pathname, carolDocument],
      [new URL(ERIN_ACTOR).pathname, erinDocument],
      [new URL(FRANK_ACTOR).pathname, frankDocument],
      [new URL(STATUS_ID).pathname, statusDocument],
      [new URL(STATUS_URL).pathname, statusDocument],
      [new URL(SHARED_INBOX_AUTHOR).pathname, sharedInboxAuthorDocument],
      [new URL(SHARED_INBOX_AUTHOR_STATUS_ID).pathname, sharedInboxAuthorStatusDocument],
      [new URL(SHARED_INBOX_AUTHOR_STATUS_URL).pathname, sharedInboxAuthorStatusDocument],
    ]).get(url.pathname);
    if (served !== undefined) {
      return new Response(JSON.stringify(served), {
        headers: { 'content-type': 'application/activity+json' },
      });
    }
    if (url.pathname === '/.well-known/webfinger') {
      const resource = url.searchParams.get('resource') ?? '';
      webfingerLookups.push(resource);
      const found = new Map([
        ['acct:erin@remote.example', { subject: resource, self: ERIN_ACTOR }],
        [
          'acct:frank@remote.example',
          { subject: 'acct:frank@stranger.example', self: FRANK_ACTOR },
        ],
      ]).get(resource);
      if (found === undefined) return new Response('', { status: 404 });
      return Response.json({
        subject: found.subject,
        links: [{ rel: 'self', type: 'application/activity+json', href: found.self }],
      });
    }
    if (url.href === SLOW_PAGE) {
      await slowPage;
      return new Response('<!doctype html><title>A slow page</title>', {
        headers: { 'content-type': 'text/html' },
      });
    }
    if (url.href === PLAIN_PAGE) {
      return new Response('<!doctype html><title>A page</title>', {
        headers: { 'content-type': 'text/html' },
      });
    }
    return new Response('Not found.', { status: 404 });
  }) as typeof fetch;

  return () => {
    globalThis.fetch = original;
  };
}

/** The URL a `fetch` argument names, without reading the body a Request holds. */
function requestUrl(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

async function temporaryDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  temporaryDirs.push(dir);
  return dir;
}

/** What {@link site} hands a test: the CMS and the directories it was built over. */
interface Site {
  cms: Cms;
  contentDir: string;
  dataDir: string;
}

/**
 * A federated CMS with one follower, no queue — so a delivery is a POST that
 * has already happened by the time `settled()` resolves — and the
 * private-address guard off, because neither host in this file resolves. The
 * same reason gives it a host lookup that answers for the remote host, so a
 * cited page's context is fetched from the stub there.
 */
async function site(
  options: {
    watch?: boolean;
    followers?: number;
    files?: Record<string, string>;
    now?: () => Date;
    /**
     * Create the account before the site boots, for a test that never signs
     * in: decision-14 makes a user the actor a post is announced by, and a
     * site with no accounts federates nothing at all. A test that *does* sign
     * in leaves this off, because the setup form only answers for a site with
     * no accounts and it creates this same name.
     */
    account?: boolean;
    /**
     * The id the account was published under somewhere else (TASK-69), which
     * is then what every activity it sends names as its actor. Implies
     * `account`, because a stored id is a field of a user record.
     */
    actorId?: string;
    /** Fedify's in-process queue, as a site that names none runs, instead of sending inline. */
    queued?: boolean;
    queue?: MessageQueue;
    /** The config a site that names no `allowPrivateAddress` runs with. */
    defaultAddressGuard?: boolean;
    deliveryTimeoutMs?: number;
    citedReadWaitMs?: number;
  } = {},
): Promise<Site> {
  slowPage = Promise.resolve();
  inboxes = Promise.resolve();
  const dataDir = await temporaryDir('geekity-delivery-data-');
  const contentDir = await temporaryDir('geekity-delivery-content-');
  // Before the site boots, so nothing here spends a quarter of a second
  // minting an actor key whose value no test in this file reads.
  seedActorKeys(dataDir, ADA);

  for (const [relative, source] of Object.entries(options.files ?? {})) {
    await writeDocument(contentDir, relative, source);
  }

  await writeSiteSettings({
    contentDir,
    settings: {
      ...DEFAULT_SITE_SETTINGS,
      title: 'Geekity',
      tagline: 'A file-first CMS',
      base_url: BASE_URL,
      timezone: 'UTC',
      posts_per_page: 10,
      author: ADA,
    },
  });

  if (options.account === true || options.actorId !== undefined) {
    writeUsers(dataDir, [
      { username: ADA, ...(options.actorId === undefined ? {} : { actorId: options.actorId }) },
    ]);
  }

  deliveries.length = 0;
  const cms = createCms({
    dataDir,
    contentDir,
    port: 0,
    watch: options.watch ?? false,
    baseUrl: BASE_URL,
    federation: {
      ...(options.defaultAddressGuard === true
        ? { queue: null }
        : options.queue !== undefined
          ? { queue: options.queue, allowPrivateAddress: true }
          : options.queued === true
            ? { allowPrivateAddress: true }
            : { queue: null, allowPrivateAddress: true }),
      ...(options.deliveryTimeoutMs === undefined
        ? {}
        : { deliveryTimeoutMs: options.deliveryTimeoutMs }),
      ...(options.citedReadWaitMs === undefined
        ? {}
        : { citedReadWaitMs: options.citedReadWaitMs }),
    },
    hostLookup: (host) =>
      Promise.resolve(
        [REMOTE_ORIGIN, STRANGER_ORIGIN].some((origin) => new URL(origin).hostname === host)
          ? ['203.0.113.7']
          : [],
      ),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  started.push(cms);

  // Through the file rather than straight into the index (decision-9): the
  // index is emptied and read back from `followers.json` on every boot, so a
  // row written only to SQLite would vanish the next time a test reboots the
  // same directories.
  const records = { admin: cms.admin, contentDir, dataDir: cms.config.dataDir };
  await addFollower(records, ADA, {
    actorId: REMOTE_ACTOR,
    inboxId: REMOTE_INBOX,
    sharedInboxId: REMOTE_SHARED_INBOX,
    handle: '@ada@remote.example',
    name: 'Ada Lovelace',
    iconUrl: null,
    url: null,
  });
  if ((options.followers ?? 1) > 1) {
    await addFollower(records, ADA, {
      actorId: OTHER_ACTOR,
      inboxId: OTHER_INBOX,
      sharedInboxId: REMOTE_SHARED_INBOX,
      handle: '@bob@remote.example',
      name: 'Bob',
      iconUrl: null,
      url: null,
    });
  }

  await cms.sync();
  return { cms, contentDir, dataDir };
}

/** Write one Markdown file under the content directory. */
async function writeDocument(contentDir: string, relative: string, source: string): Promise<void> {
  const file = path.join(contentDir, ...relative.split('/'));
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, source, 'utf8');
}

/** Post the "add post" form the way a browser would, and follow nothing. */
async function publishNewPost(
  agent: Browser,
  fields: Record<string, string> = {},
): Promise<Response> {
  const html = await (await agent.get('/admin/posts/new')).text();
  const token = csrfField(html);
  assert.ok(token !== undefined, 'the editor carried a CSRF token');

  return agent.post('/admin/posts/new', {
    csrf_token: token,
    title: 'Hello, world',
    slug: 'hello-world',
    permalink: '',
    date: '2026-03-04T10:00:00.000Z',
    tags: 'essays',
    description: '',
    body: 'The first post.',
    hash: '',
    action: 'publish',
    ...fields,
  });
}

async function deleteTrashed(agent: Browser): Promise<string> {
  const html = await (await agent.get('/admin/posts/trash/delete')).text();
  const response = await agent.post('/admin/posts/trash/delete', {
    csrf_token: csrfField(html) ?? '',
    item: field(html, 'item') ?? '',
  });
  assert.equal(response.status, 303);
  return html;
}

/** The value of a form field in a rendered editor. */
function field(html: string, name: string): string | undefined {
  return new RegExp(`name="${name}"[^>]*value="([^"]*)"`).exec(html)?.[1];
}

/**
 * Fill in the editor for an existing post and submit it, the way a browser
 * would: load the form, keep every value it came with, change the ones the
 * test cares about, and post it back with the CSRF token and the hash.
 */
async function submitEditor(
  agent: Browser,
  url: string,
  changes: Record<string, string>,
): Promise<Response> {
  const html = await (await agent.get(url)).text();
  const token = csrfField(html);
  assert.ok(token !== undefined, `the editor at ${url} carried a CSRF token`);

  return agent.post(url, {
    csrf_token: token,
    hash: field(html, 'hash') ?? '',
    title: field(html, 'title') ?? '',
    slug: field(html, 'slug') ?? '',
    permalink: field(html, 'permalink') ?? '',
    date: field(html, 'date') ?? '',
    tags: field(html, 'tags') ?? '',
    description: field(html, 'description') ?? '',
    body: /<textarea[^>]*name="body"[^>]*>([\s\S]*?)<\/textarea>/.exec(html)?.[1] ?? '',
    action: 'update',
    ...changes,
  });
}

function pathOf(cms: Cms, slug: string): string {
  const document = cms.store.getBySlug(slug);
  assert.ok(document, `no post has the slug ${slug}`);
  return document.path;
}

/** Every delivery whose activity is of this type. */
function delivered(type: string): Delivery[] {
  return deliveries.filter((delivery) => delivery.body['type'] === type);
}

function contentOf(delivery: Delivery | undefined): string {
  assert.ok(delivery !== undefined, `expected a delivery, saw ${JSON.stringify(deliveries)}`);
  return String((delivery.body['object'] as Record<string, unknown>)['content']);
}

/**
 * The first delivery of this type, waiting for it to arrive.
 *
 * The watcher debounces, and the scheduler waits for a post's date, so a
 * change is federated a moment after it is made rather than during it.
 */
function waitForDelivery(type: string): Promise<Delivery> {
  return nextEvent(`a delivery of a ${type}`, (done) => {
    const check = () => {
      const found = delivered(type)[0];
      if (found !== undefined) done(found);
    };
    check();
    arrivals.add(check);
    return () => arrivals.delete(check);
  });
}

function waitForAnyDelivery(): Promise<Delivery> {
  return nextEvent('a delivery', (done) => {
    const check = () => {
      const found = deliveries[0];
      if (found !== undefined) done(found);
    };
    check();
    arrivals.add(check);
    return () => arrivals.delete(check);
  });
}

/** A draft nobody outside the site has ever seen. */
function draftPost(): string {
  return `---
title: Not finished
date: 2026-03-04T10:00:00.000Z
permalink: /2026/03/secret/
draft: true
---

Still thinking about it.
`;
}

/**
 * The same post after somebody took it back to a draft, still carrying the
 * stamp that says the followers were once told about it — which is what makes
 * a resend a `Delete` rather than nothing at all.
 */
function draftedPost(): string {
  return `---
title: On watching files
date: 2026-03-04T10:00:00.000Z
permalink: /2026/03/watched/
author: ${ADA}
draft: true
activitypub:
  published: '2026-03-04T10:00:00Z'
---

Back to the drawing board.
`;
}

/** A published post file, as a site's own content directory would hold it. */
function publishedPost(body: string): string {
  return `---
title: On watching files
date: 2026-03-04T10:00:00.000Z
permalink: /2026/03/watched/
author: ${ADA}
tags:
  - essays
---

${body}
`;
}

/** {@link publishedPost} carrying the stamp that says its followers were told. */
function announcedPost(body: string): string {
  return publishedPost(body).replace(
    'tags:',
    "activitypub:\n  published: '2026-03-04T10:00:00Z'\ntags:",
  );
}

describe('publishing a post from the admin', () => {
  it('delivers a Create of the Article to the follower’s shared inbox', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);

    const response = await publishNewPost(agent);
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();

    const creates = delivered('Create');
    assert.equal(creates.length, 1, `expected one Create, saw ${JSON.stringify(deliveries)}`);
    const create = creates[0] as Delivery;
    assert.equal(create.url, REMOTE_SHARED_INBOX, 'the shared inbox was preferred');
    assert.equal(create.body['actor'], ACTOR_URL);

    const object = create.body['object'] as Record<string, unknown>;
    assert.equal(object['type'], 'Article');
    assert.equal(object['id'], `${BASE_URL}/2026/03/hello-world/`);
    assert.equal(object['name'], 'Hello, world');
  });

  it('writes the first-published time, and no id, into the post’s front matter', async () => {
    const { cms, contentDir } = await site();
    const agent = signedInAs(cms, ADA);

    await publishNewPost(agent);
    await cms.delivery.settled();

    const source = await readFile(
      path.join(contentDir, 'posts', '2026-03-04-hello-world.md'),
      'utf8',
    );
    assert.match(source, /^activitypub:$/m);
    assert.match(source, /^ {2}published: '2026-03-04T10:00:00Z'$/m);
    // decision-13: the id is the permalink, so there is nothing to freeze.
    assert.doesNotMatch(source, /^ {2}id:/m);

    const indexed = cms.store.getBySlug('hello-world');
    assert.equal(indexed?.activitypub?.id, undefined);
    assert.equal(indexed?.activitypub?.published, '2026-03-04T10:00:00Z');
  });
});

describe('a publish whose Create never went out', () => {
  it('leaves the post unstamped when the Create threw, so a resend sends a Create', async () => {
    const { cms, contentDir } = await site();
    const objectIds = path.join(contentDir, '_data', 'federation', 'objectIds.json');
    await mkdir(path.dirname(objectIds), { recursive: true });
    await writeFile(objectIds, '<<<<<<< HEAD\n', 'utf8');
    const agent = signedInAs(cms, ADA);

    const response = await publishNewPost(agent);
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();
    assert.deepEqual(deliveries, [], 'the damaged objectIds.json stopped the Create');
    const source = await readFile(
      path.join(contentDir, 'posts', '2026-03-04-hello-world.md'),
      'utf8',
    );
    assert.doesNotMatch(source, /^activitypub:$/m, 'no stamp for a Create that never went out');

    await rm(objectIds);
    const report = await cms.delivery.resend(pathOf(cms, 'hello-world'));
    assert.equal(report?.activityType, 'Create');
    assert.equal(delivered('Create').length, 1, `saw ${JSON.stringify(deliveries)}`);
    assert.equal(
      cms.store.getBySlug('hello-world')?.activitypub?.published,
      '2026-03-04T10:00:00Z',
    );
  });

  it('resends a post first published while dev mode held its Create as a Create', async () => {
    const { cms } = await site();
    await cms.settings.set('dev_mode', new Map([['on', true]]), 'cli');
    const agent = signedInAs(cms, ADA);

    await publishNewPost(agent);
    await cms.delivery.settled();
    assert.deepEqual(deliveries, [], 'dev mode held the Create');
    assert.equal(cms.store.getBySlug('hello-world')?.activitypub?.published, undefined);

    await cms.settings.set('dev_mode', new Map([['on', false]]), 'cli');
    const report = await cms.delivery.resend(pathOf(cms, 'hello-world'));
    assert.equal(report?.activityType, 'Create');
    assert.equal(delivered('Create').length, 1, `saw ${JSON.stringify(deliveries)}`);
  });
});

describe('a save while the post’s Create is still on its way', () => {
  it('answers without waiting for an inbox that has not answered', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    let openInboxes = (): void => undefined;
    inboxes = new Promise((resolve) => {
      openInboxes = resolve;
    });

    const response = await publishNewPost(agent);
    assert.equal(response.status, 303, await response.text());
    assert.deepEqual(deliveries, [], 'the inbox has not answered yet');

    openInboxes();
    await cms.delivery.settled();
    assert.equal(delivered('Create').length, 1, `saw ${JSON.stringify(deliveries)}`);
  });

  it('sends an edit saved before the Create went out as an Update, and stamps the edit', async () => {
    const { cms, contentDir } = await site();
    const agent = signedInAs(cms, ADA);
    let openInboxes = (): void => undefined;
    inboxes = new Promise((resolve) => {
      openInboxes = resolve;
    });
    await publishNewPost(agent);

    const response = await submitEditor(agent, '/admin/posts/hello-world', {
      body: 'The first post, revised.',
    });
    assert.equal(response.status, 303, await response.text());
    openInboxes();
    await cms.delivery.settled();

    const source = await readFile(
      path.join(contentDir, 'posts', '2026-03-04-hello-world.md'),
      'utf8',
    );
    assert.match(source, /The first post, revised\./);
    assert.match(source, /^ {2}published: '2026-03-04T10:00:00Z'$/m);
    assert.equal(delivered('Create').length, 1, `saw ${JSON.stringify(deliveries)}`);
    assert.equal(delivered('Update').length, 1, `saw ${JSON.stringify(deliveries)}`);
  });

  it('takes a second save from an editor loaded before the stamp, and keeps both', async () => {
    const { cms, contentDir } = await site();
    const agent = signedInAs(cms, ADA);
    let openInboxes = (): void => undefined;
    inboxes = new Promise((resolve) => {
      openInboxes = resolve;
    });
    await publishNewPost(agent);
    const html = await (await agent.get('/admin/posts/hello-world')).text();
    openInboxes();
    await cms.delivery.settled();
    assert.equal(
      cms.store.getBySlug('hello-world')?.activitypub?.published,
      '2026-03-04T10:00:00Z',
    );

    const response = await agent.post('/admin/posts/hello-world', {
      csrf_token: csrfField(html) ?? '',
      hash: field(html, 'hash') ?? '',
      title: field(html, 'title') ?? '',
      slug: field(html, 'slug') ?? '',
      permalink: field(html, 'permalink') ?? '',
      date: field(html, 'date') ?? '',
      tags: field(html, 'tags') ?? '',
      description: '',
      body: 'The first post, revised.',
      action: 'update',
    });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();

    const source = await readFile(
      path.join(contentDir, 'posts', '2026-03-04-hello-world.md'),
      'utf8',
    );
    assert.match(source, /The first post, revised\./);
    assert.match(source, /^ {2}published: '2026-03-04T10:00:00Z'$/m);
    assert.equal(delivered('Create').length, 1, `saw ${JSON.stringify(deliveries)}`);
    assert.equal(delivered('Update').length, 1, `saw ${JSON.stringify(deliveries)}`);
  });
});

describe('an unlisted post (TASK-227 AC #3)', () => {
  const PUBLIC = 'https://www.w3.org/ns/activitystreams#Public';
  const FOLLOWERS = `${BASE_URL}/author/${ADA}/followers/`;

  it('delivers a Create addressed to the followers, with Public in cc', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);

    assert.equal((await publishNewPost(agent, { visibility: 'unlisted' })).status, 303);
    await cms.delivery.settled();

    const [create] = delivered('Create');
    assert.ok(create !== undefined, `expected a Create, saw ${JSON.stringify(deliveries)}`);
    assert.equal(create.body['to'], FOLLOWERS, 'the activity is to the followers');
    assert.equal(create.body['cc'], PUBLIC, 'and copied to Public');
    const object = create.body['object'] as Record<string, unknown>;
    assert.equal(object['to'], FOLLOWERS, 'the object is to the followers');
    assert.equal(object['cc'], PUBLIC, 'and copied to Public');
  });

  it('delivers an Update with the new addressing when a post is unlisted, and back', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();
    deliveries.length = 0;

    const unlisted = await submitEditor(agent, '/admin/posts/hello-world', {
      visibility: 'unlisted',
    });
    assert.equal(unlisted.status, 303);
    await cms.delivery.settled();
    const [quiet] = delivered('Update');
    assert.ok(quiet !== undefined, `expected an Update, saw ${JSON.stringify(deliveries)}`);
    assert.equal(quiet.body['to'], FOLLOWERS, 'unlisting moves Public to cc');
    assert.equal(quiet.body['cc'], PUBLIC);
    deliveries.length = 0;

    await submitEditor(agent, '/admin/posts/hello-world', { visibility: 'public' });
    await cms.delivery.settled();
    const [loud] = delivered('Update');
    assert.ok(loud !== undefined, `expected an Update, saw ${JSON.stringify(deliveries)}`);
    assert.equal(loud.body['to'], PUBLIC, 'listing it again moves Public back to to');
    assert.equal(loud.body['cc'], FOLLOWERS);
  });
});

describe('a post whose visibility the site does not recognize (TASK-227)', () => {
  it('is withdrawn with a Delete, as a post taken back to a draft is', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();
    deliveries.length = 0;

    const response = await submitEditor(agent, '/admin/posts/hello-world', {
      visibility: 'private',
    });
    assert.equal(response.status, 303);
    await cms.delivery.settled();

    const [withdrawal] = delivered('Delete');
    assert.ok(withdrawal !== undefined, `expected a Delete, saw ${JSON.stringify(deliveries)}`);
    const object = withdrawal.body['object'] as Record<string, unknown>;
    assert.equal(object['id'], `${BASE_URL}/2026/03/hello-world/`);
    assert.deepEqual(delivered('Update'), [], 'and no Update went out');
  });
});

describe('a scheduled post', () => {
  it('federates nothing while its date is ahead, then one Create when it arrives', async () => {
    let now = new Date('2026-09-03T12:00:00Z');
    const { cms } = await site({ now: () => now });
    const agent = signedInAs(cms, ADA);
    await cms.scheduler.start();

    const response = await publishNewPost(agent, { date: '2026-09-04T09:00:00.000Z' });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();

    assert.deepEqual(deliveries, [], 'nothing goes out while the post is held');
    assert.equal(cms.scheduler.waitingFor(), '2026-09-04T09:00:00.000Z');

    now = new Date('2026-09-04T09:00:00Z');
    assert.equal(await cms.scheduler.run(), 1);
    await cms.delivery.settled();

    const creates = delivered('Create');
    assert.equal(creates.length, 1, `expected one Create, saw ${JSON.stringify(deliveries)}`);
    const object = (creates[0] as Delivery).body['object'] as Record<string, unknown>;
    assert.equal(object['type'], 'Article');
    assert.equal(object['name'], 'Hello, world');
    assert.equal(object['id'], `${BASE_URL}/2026/09/hello-world/`);

    await cms.scheduler.run();
    await cms.delivery.settled();

    assert.equal(delivered('Create').length, 1, 'and only once');
  });

  it('federates one Create for a post published live with a date after the scheduler last ran', async () => {
    let now = new Date('2026-09-03T12:00:00Z');
    const { cms } = await site({ now: () => now });
    const agent = signedInAs(cms, ADA);
    await cms.scheduler.start();

    now = new Date('2026-09-03T12:05:00Z');
    const response = await publishNewPost(agent, { date: '2026-09-03T12:04:00.000Z' });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();
    assert.equal(await cms.scheduler.run(), 0, 'the scheduler had nothing left to publish');
    await cms.delivery.settled();

    assert.deepEqual(
      deliveries.map((delivery) => delivery.body['type']),
      ['Create'],
    );
  });

  it('withdraws a published post whose date is pushed into the future', async () => {
    const now = new Date('2026-09-03T12:00:00Z');
    const { cms } = await site({ now: () => now });
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent, { date: '2026-09-03T09:00:00.000Z' });
    await cms.delivery.settled();
    assert.equal(delivered('Create').length, 1);

    await submitEditor(agent, '/admin/posts/hello-world', { date: '2026-09-10T09:00:00.000Z' });
    await cms.delivery.settled();

    const deletes = delivered('Delete');
    assert.equal(deletes.length, 1, `expected one Delete, saw ${JSON.stringify(deliveries)}`);
    const tombstone = (deletes[0] as Delivery).body['object'] as Record<string, unknown>;
    assert.equal(tombstone['type'], 'Tombstone');
    assert.equal(tombstone['formerType'], 'as:Article');
  });

  it('federates once, on the next boot, a post that came due while nothing was running', async () => {
    const now = new Date('2026-09-03T12:00:00Z');
    const { cms, dataDir, contentDir } = await site({ now: () => now });
    const agent = signedInAs(cms, ADA);
    await cms.scheduler.start();
    await publishNewPost(agent, { date: '2026-09-04T09:00:00.000Z' });
    await cms.delivery.settled();
    assert.deepEqual(deliveries, []);
    await cms.close();

    // The date passed while nothing was running; the same directories come back
    // up under a clock that is past it.
    let later = new Date('2026-09-05T08:00:00Z');
    const rebooted = createCms({
      dataDir,
      contentDir,
      port: 0,
      watch: false,
      baseUrl: BASE_URL,
      federation: { queue: null, allowPrivateAddress: true },
      now: () => later,
    });
    started.push(rebooted);
    await rebooted.sync();
    await rebooted.scheduler.start();
    await rebooted.delivery.settled();

    assert.equal(delivered('Create').length, 1, `saw ${JSON.stringify(deliveries)}`);

    // And a second boot after that says nothing about it again.
    await rebooted.close();
    later = new Date('2026-09-06T08:00:00Z');
    const again = createCms({
      dataDir,
      contentDir,
      port: 0,
      watch: false,
      baseUrl: BASE_URL,
      federation: { queue: null, allowPrivateAddress: true },
      now: () => later,
    });
    started.push(again);
    await again.sync();
    await again.scheduler.start();
    await again.delivery.settled();

    assert.equal(delivered('Create').length, 1, 'the watermark had already passed it');
  });

  it('publishes on its own timer, with no restart and nothing prompting it', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await cms.scheduler.start();

    const due = new Date(Date.now() + 1000).toISOString();
    await publishNewPost(agent, { date: due });
    await cms.delivery.settled();
    assert.deepEqual(deliveries, [], 'nothing goes out at the moment of saving');

    const create = await waitForDelivery('Create');

    assert.equal(
      (create.body['object'] as Record<string, unknown>)['name'],
      'Hello, world',
      'the timer fired on its own',
    );
  });
});

describe('the queue in data/queue.sqlite (TASK-379)', () => {
  function nextCms(from: Site, options: { devMode?: boolean } = {}): Cms {
    const next = createCms({
      dataDir: from.dataDir,
      contentDir: from.contentDir,
      port: 0,
      watch: false,
      baseUrl: BASE_URL,
      federation: { allowPrivateAddress: true },
      ...(options.devMode === true ? { devMode: true } : {}),
    });
    started.push(next);
    return next;
  }

  function waitForRefusal(): Promise<void> {
    return nextEvent('a refused delivery', (done) => {
      const check = () => {
        if (refused.length > 0) done();
      };
      check();
      arrivals.add(check);
      return () => arrivals.delete(check);
    });
  }

  it('sends a delivery queued by a CMS that stopped before sending it once the next one starts (AC #1)', async () => {
    const queued = await site({ queued: true });
    const agent = signedInAs(queued.cms, ADA);
    const response = await publishNewPost(agent);
    assert.equal(response.status, 303, await response.text());
    await queued.cms.delivery.settled();
    await queued.cms.close();
    assert.deepEqual(deliveries, [], 'a CMS that never served took nothing from the queue');

    await nextCms(queued).serve();

    const create = await waitForDelivery('Create');
    assert.equal(create.url, REMOTE_SHARED_INBOX);
  });

  it('still sends the one Delete queued for a trashed post whose file is then deleted for good', async () => {
    const queued = await site({ queued: true });
    const agent = signedInAs(queued.cms, ADA);
    await publishNewPost(agent);
    await queued.cms.delivery.settled();
    await submitEditor(agent, '/admin/posts/hello-world', { action: 'trash', return: '' });
    const confirmation = await deleteTrashed(agent);
    assert.match(
      confirmation,
      /A server that still has a copy can no longer be asked to remove it\./,
    );
    await queued.cms.delivery.settled();
    assert.equal(queued.cms.store.counts().trashed, 0);
    await queued.cms.close();
    assert.deepEqual(deliveries, [], 'a CMS that never served took nothing from the queue');
    assert.equal(queuedMessages(queued.dataDir).length, 2, 'the Create and one Delete');

    await nextCms(queued).serve();

    const sent = await waitForDelivery('Delete');
    assert.equal(sent.url, REMOTE_SHARED_INBOX);
  });

  it('sends a delivery whose ordering key a worker killed mid-send still holds a lock for', async () => {
    const queued = await site({ queued: true });
    const agent = signedInAs(queued.cms, ADA);
    await publishNewPost(agent);
    await queued.cms.delivery.settled();
    await queued.cms.close();
    assert.equal(queuedMessages(queued.dataDir).length, 1);
    lockQueuedOrderingKeys(queued.dataDir);

    await nextCms(queued).serve();

    const create = await waitForDelivery('Create');
    assert.equal(create.url, REMOTE_SHARED_INBOX);
  });

  it('drops a queued delivery signed with a key file that was replaced before the next start', async () => {
    const queued = await site({ queued: true });
    const agent = signedInAs(queued.cms, ADA);
    await publishNewPost(agent);
    await queued.cms.delivery.settled();
    await queued.cms.close();
    assert.equal(queuedMessages(queued.dataDir).length, 1);
    seedActorKeys(queued.dataDir, ADA, 1);

    const next = nextCms(queued);
    await next.serve();

    assert.equal(queuedMessages(queued.dataDir).length, 0);
    const row = next.admin.lastDeliveryToObject(`${BASE_URL}/2026/03/hello-world/`);
    assert.equal(row?.status, 'unknown', 'the dropped message was never handed to the worker');
    assert.deepEqual(deliveries, []);
  });

  it('sends a retry Fedify scheduled for later after the CMS is stopped and started again (AC #1)', async () => {
    refused.length = 0;
    rejectingEveryPost = true;
    const queued = await site({ queued: true });
    await queued.cms.serve();
    const agent = signedInAs(queued.cms, ADA);
    await publishNewPost(agent);
    await waitForRefusal();
    await queued.cms.close();
    rejectingEveryPost = false;
    assert.deepEqual(deliveries, [], 'the first attempt was refused and the retry not yet due');

    await nextCms(queued).serve();

    const create = await waitForDelivery('Create');
    assert.equal(create.url, REMOTE_SHARED_INBOX);
    assert.ok(refused.length > 0 && refused.every((url) => url === REMOTE_SHARED_INBOX));
  });

  it('finishes the delivery in hand as the worker drains, and the next worker sends it no more (AC #3)', async () => {
    const queued = await site({ queued: true });
    await queued.cms.serve();
    const agent = signedInAs(queued.cms, ADA);
    let release = (): void => undefined;
    inboxes = new Promise((resolve) => {
      release = resolve;
    });

    postsBegun = 0;
    const response = await publishNewPost(agent);
    assert.equal(response.status, 303, await response.text());
    await nextEvent('the delivery in hand', (done) => {
      const check = () => {
        if (postsBegun > 0) done();
      };
      check();
      arrivals.add(check);
      return () => arrivals.delete(check);
    });
    const draining = queued.cms.drain();
    release();
    await draining;

    assert.equal(delivered('Create').length, 1, 'the drain waited for the delivery in hand');

    const next = nextCms(queued);
    await next.serve();
    await queued.cms.close();
    await next.close();

    assert.equal(delivered('Create').length, 1, `saw ${JSON.stringify(deliveries)}`);
    assert.equal(queuedMessages(queued.dataDir).length, 0);
  });

  it('records a follower whose inbox is no http(s) URL as failed, as nothing can be queued for it', async () => {
    const queued = await site({ queued: true });
    const portable = 'https://portable.example/users/p';
    await addFollower(
      { admin: queued.cms.admin, contentDir: queued.contentDir, dataDir: queued.dataDir },
      ADA,
      {
        actorId: portable,
        inboxId: 'ap://portable.example/inbox',
        sharedInboxId: null,
        handle: '@p@portable.example',
        name: 'P',
        iconUrl: null,
        url: null,
      },
    );
    const agent = signedInAs(queued.cms, ADA);
    await publishNewPost(agent);
    await queued.cms.delivery.settled();

    const [row] = queued.cms.admin.searchDeliveries({ actorId: portable }).items;
    assert.equal(row?.status, 'failed', `row ${JSON.stringify(row)}`);
    assert.match(row.error ?? '', /ap:\/\/portable\.example\/inbox/);
    assert.equal(queuedMessages(queued.dataDir).length, 1, 'only the other follower is queued');
  });

  it('holds a delivery left in the queue when the next CMS boots in dev mode (AC #4)', async () => {
    const queued = await site({ queued: true });
    const agent = signedInAs(queued.cms, ADA);
    await publishNewPost(agent);
    await queued.cms.delivery.settled();
    await queued.cms.close();
    assert.equal(queuedMessages(queued.dataDir).length, 1);

    const next = nextCms(queued, { devMode: true });
    await next.serve();
    const held = await nextEvent<DevModeEntry>('the leftover delivery held', (done) => {
      const check = () => {
        const entry = readDevModeRecord(queued.dataDir).find((one) => one.type === 'held');
        if (entry !== undefined) done(entry);
      };
      const watcher = watch(queued.dataDir, check);
      check();
      return () => watcher.close();
    });
    await next.drain();
    const row = next.admin.lastDeliveryToInbox(REMOTE_SHARED_INBOX);
    await next.close();

    assert.deepEqual(deliveries, []);
    assert.equal(row, undefined, 'a held delivery keeps no row');
    assert.equal(held.type === 'held' && held.kind, 'activitypub');
    assert.match(held.type === 'held' ? held.what : '', /^Create /);
    assert.equal(queuedMessages(queued.dataDir).length, 0, 'a held delivery is dropped, not kept');
  });
});

function settledAt(
  cms: Cms,
  inbox: string,
  settled: (delivery: RecordedDelivery) => boolean,
): Promise<RecordedDelivery> {
  return nextEvent(`the delivery to ${inbox} settling`, (done) => {
    const timer = setInterval(() => {
      const last = cms.admin.lastDeliveryToInbox(inbox);
      if (last !== undefined && settled(last)) done(last);
    }, 10);
    return () => {
      clearInterval(timer);
    };
  });
}

describe('how a queued delivery settles in the delivery log', () => {
  it('records a delivery the inbox accepted as sent', async () => {
    const { cms } = await site({ queued: true });
    await cms.serve();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);

    const settled = await settledAt(cms, REMOTE_SHARED_INBOX, (one) => one.status !== 'queued');
    assert.equal(settled.status, 'sent');
    assert.equal(settled.error, null);
    assert.equal(delivered('Create').length, 1);
  });

  it('records a refused attempt the queue will retry as retrying, with the reason', async () => {
    rejectingEveryPost = true;
    const { cms } = await site({ queued: true });
    await cms.serve();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);

    const settled = await settledAt(cms, REMOTE_SHARED_INBOX, (one) => one.error !== null);
    assert.equal(settled.status, 'retrying');
    assert.match(settled.error ?? '', /503/);
  });

  it('records a delivery the inbox refused for good as failed, with the reason', async () => {
    rejectingEveryPost = true;
    refusalStatus = 410;
    const { cms } = await site({ queued: true });
    await cms.serve();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);

    const settled = await settledAt(cms, REMOTE_SHARED_INBOX, (one) => one.status !== 'queued');
    assert.equal(settled.status, 'failed');
    assert.match(settled.error ?? '', /410/);
  });
});

describe('the log line for a delivery the inbox refused', () => {
  it('is one line with no control characters, whatever the refusal body holds', async (t) => {
    const warn = t.mock.method(console, 'warn', () => undefined);
    rejectingEveryPost = true;
    refusalStatus = 500;
    refusalBody = 'oops\nCould not deliver https://forged.example/ to nobody: fake\u001b[2J\u009b';
    const { cms } = await site();
    await publishNewPost(signedInAs(cms, ADA));
    await cms.delivery.settled();

    const lines = warn.mock.calls.map((call) => String(call.arguments[0]));
    const refusals = lines.filter((line) => line.startsWith('Could not deliver'));
    assert.equal(refusals.length, 1, `warned ${JSON.stringify(lines)}`);
    const line = refusals[0] ?? '';
    const controls = [...line].filter((character) => {
      const code = character.charCodeAt(0);
      return code < 0x20 || (code >= 0x7f && code <= 0x9f);
    });
    assert.deepEqual(controls, [], `logged ${JSON.stringify(line)}`);
    assert.doesNotMatch(line, /forged/);
    assert.match(line, /500/);
    assert.match(cms.admin.lastDeliveryToInbox(REMOTE_SHARED_INBOX)?.error ?? '', /forged/);
  });
});

describe('a post changed while its Create waits in the queue for a retry', () => {
  function queueEmpty(dataDir: string): Promise<void> {
    return nextEvent('the queue emptying', (done) => {
      const timer = setInterval(() => {
        if (queuedMessages(dataDir).length === 0) done();
      }, 20);
      return () => {
        clearInterval(timer);
      };
    });
  }

  async function publishedAndRefused(): Promise<{
    site: Site;
    agent: ReturnType<typeof signedInAs>;
  }> {
    rejectingEveryPost = true;
    const queued = await site({ queued: true });
    await queued.cms.serve();
    const agent = signedInAs(queued.cms, ADA);
    await publishNewPost(agent);
    await settledAt(queued.cms, REMOTE_SHARED_INBOX, (one) => one.status === 'retrying');
    rejectingEveryPost = false;
    return { site: queued, agent };
  }

  async function everythingSent({ cms, dataDir }: Site): Promise<string[]> {
    await cms.delivery.settled();
    await queueEmpty(dataDir);
    await cms.drain();
    return deliveries.map((one) => String(one.body['type']));
  }

  it('delivers the retried Create before the Update of an edit', async () => {
    const { site: queued, agent } = await publishedAndRefused();
    await submitEditor(agent, '/admin/posts/hello-world', { body: 'A second thought.' });

    assert.deepEqual(await everythingSent(queued), ['Create', 'Update']);
    assert.match(contentOf(deliveries.at(-1)), /A second thought/);
  });

  it('delivers the retried Create before the Delete of a withdrawal', async () => {
    const { site: queued, agent } = await publishedAndRefused();
    await submitEditor(agent, '/admin/posts/hello-world', { action: 'save-draft' });

    assert.deepEqual(await everythingSent(queued), ['Create', 'Delete']);
  });
});

describe('a queue the site passes in (TASK-382)', () => {
  it('sends a delivery queued just before the drain before the drain resolves', async () => {
    const { cms } = await site({ queue: new InProcessMessageQueue() });
    await cms.serve();
    const agent = signedInAs(cms, ADA);

    const response = await publishNewPost(agent);
    assert.equal(response.status, 303, await response.text());
    await cms.drain();

    assert.equal(delivered('Create').length, 1, `saw ${JSON.stringify(deliveries)}`);
  });

  it('sends what an in-memory queue wrapped in another holds before the drain resolves', async () => {
    const { cms } = await site({
      queue: new ParallelMessageQueue(new InProcessMessageQueue(), 2),
    });
    await cms.serve();
    const agent = signedInAs(cms, ADA);

    const response = await publishNewPost(agent);
    assert.equal(response.status, 303, await response.text());
    await cms.drain();

    assert.equal(delivered('Create').length, 1, `saw ${JSON.stringify(deliveries)}`);
  });

  it('stops listening on it when the site closes', async () => {
    const inner = new InProcessMessageQueue();
    const listening: Promise<void>[] = [];
    const queue: MessageQueue = {
      enqueue: (message, options) => inner.enqueue(message, options),
      listen: (handler, options) => {
        const listened = inner.listen(handler, options);
        listening.push(listened);
        return listened;
      },
    };
    const { cms } = await site({ queue });
    await cms.serve();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();
    assert.ok(listening.length > 0, 'the site listened on the queue it was given');

    await cms.close();

    await nextEvent('every listener on the queue ending', (done, fail) => {
      Promise.all(listening).then(() => done(), fail);
    });
  });
});

describe('unpublishing a post', () => {
  it('delivers a Delete of a Tombstone that keeps the object’s id', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();
    deliveries.length = 0;

    const response = await submitEditor(agent, '/admin/posts/hello-world', {
      action: 'save-draft',
    });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();

    const deletes = delivered('Delete');
    assert.equal(deletes.length, 1, `expected one Delete, saw ${JSON.stringify(deliveries)}`);
    const withdrawal = deletes[0] as Delivery;
    assert.equal(withdrawal.url, REMOTE_SHARED_INBOX);

    const object = withdrawal.body['object'] as Record<string, unknown>;
    assert.equal(object['type'], 'Tombstone');
    assert.equal(object['id'], `${BASE_URL}/2026/03/hello-world/`);
    assert.equal(object['formerType'], 'as:Article', 'the tombstone says what it used to be');
    assert.ok(typeof object['deleted'] === 'string', 'the tombstone was dated');
  });

  it('stops serving the object, so a peer that refetches sees it is gone', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();

    await submitEditor(agent, '/admin/posts/hello-world', { action: 'save-draft' });
    await cms.delivery.settled();

    const response = await cms.app.request(`${BASE_URL}/2026/03/hello-world/`, {
      headers: { accept: 'application/activity+json' },
    });
    assert.equal(response.status, 404);
  });
});

describe('likes, reposts and bookmarks (TASK-169 AC #3)', () => {
  /** Publish a note citing `target` under `property`, and wait for what it sent. */
  async function cite(property: string, target: string): Promise<Site & { agent: Browser }> {
    const published = await site();
    const agent = signedInAs(published.cms, ADA);
    const response = await publishNewPost(agent, {
      title: '',
      slug: 'cited',
      body: 'So good.',
      [property]: target,
    });
    assert.equal(response.status, 303, await response.text());
    await published.cms.delivery.settled();
    return { ...published, agent };
  }

  it('sends a Like of a fediverse status to the followers and the status’s author', async () => {
    await cite('like-of', STATUS_URL);

    assert.deepEqual(delivered('Create'), [], 'a like is no post of its own to a peer');
    const likes = delivered('Like');
    assert.deepEqual(likes.map((one) => one.url).sort(), [CAROL_INBOX, REMOTE_SHARED_INBOX].sort());
    const like = likes[0] as Delivery;
    assert.equal(like.body['actor'], ACTOR_URL);
    assert.equal(
      like.body['object'],
      STATUS_ID,
      'the status by its id, not the URL it was liked at',
    );
    assert.equal(
      like.body['id'],
      `${BASE_URL}/2026/03/cited/#like/${encodeURIComponent(STATUS_ID)}`,
    );
  });

  it('sends an Announce of a fediverse status, in public', async () => {
    await cite('repost-of', STATUS_URL);

    assert.deepEqual(delivered('Create'), []);
    const announces = delivered('Announce');
    assert.deepEqual(
      announces.map((one) => one.url).sort(),
      [CAROL_INBOX, REMOTE_SHARED_INBOX].sort(),
    );
    const announce = announces[0] as Delivery;
    assert.equal(announce.body['object'], STATUS_ID);
    assert.equal(announce.body['to'], 'https://www.w3.org/ns/activitystreams#Public');
    assert.deepEqual(
      [announce.body['cc']].flat().sort(),
      [`${ACTOR_URL}followers/`, CAROL_ACTOR].sort(),
    );
  });

  it('sends an unlisted repost addressed to the followers, with Public in cc', async () => {
    const { cms } = await site();
    const response = await publishNewPost(signedInAs(cms, ADA), {
      title: '',
      slug: 'cited',
      body: 'So good.',
      'repost-of': STATUS_URL,
      visibility: 'unlisted',
    });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();

    const announce = delivered('Announce')[0];
    assert.ok(announce !== undefined, `saw ${JSON.stringify(deliveries)}`);
    assert.equal(announce.body['to'], `${ACTOR_URL}followers/`);
    assert.deepEqual(
      [announce.body['cc']].flat().sort(),
      ['https://www.w3.org/ns/activitystreams#Public', CAROL_ACTOR].sort(),
    );
  });

  it('federates a like of a page that is no fediverse object as a note linking it', async () => {
    await cite('like-of', PLAIN_PAGE);

    assert.deepEqual(delivered('Like'), []);
    const [create] = delivered('Create');
    assert.ok(create !== undefined, `expected a Create, saw ${JSON.stringify(deliveries)}`);
    assert.deepEqual([create.url], [REMOTE_SHARED_INBOX], 'to the followers only');
    const object = create.body['object'] as Record<string, unknown>;
    assert.equal(object['type'], 'Note');
    assert.match(String(object['content']), new RegExp(`Liked <a href="${PLAIN_PAGE}">`));
    assert.match(String(object['content']), /So good\./);
  });

  it('federates a bookmark, even of a fediverse status, as a note linking it', async () => {
    await cite('bookmark-of', STATUS_URL);

    assert.deepEqual(delivered('Like'), []);
    assert.deepEqual(delivered('Announce'), []);
    const [create] = delivered('Create');
    assert.ok(create !== undefined);
    const object = create.body['object'] as Record<string, unknown>;
    assert.match(String(object['content']), new RegExp(`Bookmarked <a href="${STATUS_URL}">`));
  });

  it('takes a like back with an Undo when the post stops being published', async () => {
    const { cms, agent } = await cite('like-of', STATUS_URL);
    deliveries.length = 0;

    const response = await submitEditor(agent, '/admin/posts/cited', {
      action: 'save-draft',
      'like-of': STATUS_URL,
    });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();

    assert.deepEqual(delivered('Delete'), [], 'there is no note of its own to delete');
    const undos = delivered('Undo');
    assert.deepEqual(undos.map((one) => one.url).sort(), [CAROL_INBOX, REMOTE_SHARED_INBOX].sort());
    const undone = (undos[0] as Delivery).body['object'] as Record<string, unknown>;
    assert.equal(undone['type'], 'Like');
    assert.equal(undone['id'], `${BASE_URL}/2026/03/cited/#like/${encodeURIComponent(STATUS_ID)}`);
    assert.equal(undone['object'], STATUS_ID);
  });

  it('sends the same Like again on a resend', async () => {
    const { cms } = await cite('like-of', STATUS_URL);
    deliveries.length = 0;

    const report = await cms.delivery.resend(pathOf(cms, 'cited'));

    assert.equal(report?.activityType, 'Like');
    const id = `${BASE_URL}/2026/03/cited/#like/${encodeURIComponent(STATUS_ID)}`;
    assert.deepEqual(
      delivered('Like').map((one) => one.body['id']),
      [id, id],
      'one to the followers and one to the author, under the id they already hold',
    );
  });

  it('sends nothing for a like whose status cannot be reached, and the Like on a resend once it can', async () => {
    statusUnavailable = true;
    const { cms } = await cite('like-of', STATUS_URL);

    assert.deepEqual(deliveries, [], 'a Note would be the wrong activity');

    statusUnavailable = false;
    const report = await cms.delivery.resend(pathOf(cms, 'cited'));

    assert.equal(report?.activityType, 'Like');
    assert.deepEqual(
      delivered('Like')
        .map((one) => one.url)
        .sort(),
      [CAROL_INBOX, REMOTE_SHARED_INBOX].sort(),
    );
  });

  for (const [property, action] of [
    ['like-of', 'save-draft'],
    ['repost-of', 'trash'],
  ] as const) {
    it(`takes a ${property} post back with an Undo on ${action} while its status cannot be reached`, async () => {
      const { cms, agent } = await cite(property, STATUS_URL);
      deliveries.length = 0;

      statusUnavailable = true;
      const response = await submitEditor(agent, '/admin/posts/cited', {
        action,
        return: '',
        [property]: STATUS_URL,
      });
      assert.equal(response.status, 303, await response.text());
      await cms.delivery.settled();

      assert.deepEqual(delivered('Delete'), []);
      const undos = delivered('Undo');
      assert.deepEqual(
        undos.map((one) => one.url).sort(),
        [CAROL_INBOX, REMOTE_SHARED_INBOX].sort(),
      );
      const undone = (undos[0] as Delivery).body['object'] as Record<string, unknown>;
      assert.equal(undone['object'], STATUS_ID);
    });
  }

  it('sends nothing when a like is edited while its status cannot be reached', async () => {
    const { cms, agent } = await cite('like-of', STATUS_URL);
    deliveries.length = 0;

    statusUnavailable = true;
    await submitEditor(agent, '/admin/posts/cited', {
      body: 'So very good.',
      'like-of': STATUS_URL,
    });
    await cms.delivery.settled();

    assert.deepEqual(deliveries, []);
  });

  it('sends nothing more when a like is edited without changing what it likes', async () => {
    const { cms, agent } = await cite('like-of', STATUS_URL);
    deliveries.length = 0;

    await submitEditor(agent, '/admin/posts/cited', {
      body: 'So very good.',
      'like-of': STATUS_URL,
    });
    await cms.delivery.settled();

    assert.deepEqual(deliveries, []);
  });
});

describe('a reply to a fediverse status (TASK-240)', () => {
  const PUBLIC = 'https://www.w3.org/ns/activitystreams#Public';
  const FOLLOWERS = `${BASE_URL}/author/${ADA}/followers/`;

  async function reply(
    target: string,
    fields: Record<string, string> = {},
  ): Promise<Site & { agent: Browser }> {
    const published = await site();
    const agent = signedInAs(published.cms, ADA);
    const response = await publishNewPost(agent, {
      title: '',
      slug: 'answer',
      body: 'I agree.',
      'in-reply-to': target,
      ...fields,
    });
    assert.equal(response.status, 303, await response.text());
    await published.cms.delivery.settled();
    return { ...published, agent };
  }

  function objectOf(delivery: Delivery): Record<string, unknown> {
    return delivery.body['object'] as Record<string, unknown>;
  }

  function list(value: unknown): unknown[] {
    return value === undefined ? [] : [value].flat();
  }

  function mentions(note: Record<string, unknown>): unknown[] {
    return list(note['tag']).filter(
      (tag) => (tag as Record<string, unknown>)['type'] === 'Mention',
    );
  }

  it('sends a Create in reply to the status’s id, mentioning its author (AC #1, #4)', async () => {
    await reply(STATUS_URL);

    const creates = delivered('Create');
    const toCarol = creates.find((one) => one.url === CAROL_INBOX);
    assert.ok(
      toCarol !== undefined,
      `expected a Create at carol's inbox, saw ${JSON.stringify(deliveries.map((one) => one.url))}`,
    );
    assert.equal(toCarol.body['to'], PUBLIC);
    assert.deepEqual(list(toCarol.body['cc']).sort(), [CAROL_ACTOR, FOLLOWERS].sort());

    const note = objectOf(toCarol);
    assert.equal(note['type'], 'Note');
    assert.equal(
      note['inReplyTo'],
      STATUS_ID,
      'the status by its id, not the URL it was answered at',
    );
    assert.equal(note['to'], PUBLIC);
    assert.deepEqual(list(note['cc']).sort(), [CAROL_ACTOR, FOLLOWERS].sort());
    assert.deepEqual(mentions(note), [
      { type: 'Mention', href: CAROL_ACTOR, name: '@carol@remote.example' },
    ]);
  });

  it('delivers the Create to the author’s inbox and the followers’ (AC #2)', async () => {
    await reply(STATUS_URL);

    assert.deepEqual(
      delivered('Create')
        .map((one) => one.url)
        .sort(),
      [CAROL_INBOX, REMOTE_SHARED_INBOX].sort(),
    );
  });

  it('posts once to an inbox the author shares with the followers (AC #2)', async () => {
    await reply(SHARED_INBOX_AUTHOR_STATUS_URL);

    const creates = delivered('Create');
    assert.deepEqual(
      creates.map((one) => one.url),
      [REMOTE_SHARED_INBOX],
    );
    const note = objectOf(creates[0] as Delivery);
    assert.equal(note['inReplyTo'], SHARED_INBOX_AUTHOR_STATUS_ID);
    assert.deepEqual(list(note['cc']).sort(), [SHARED_INBOX_AUTHOR, FOLLOWERS].sort());
  });

  it('sends the Update of an edited reply to the author as well (AC #2)', async () => {
    const { cms, agent } = await reply(STATUS_URL);
    deliveries.length = 0;

    const response = await submitEditor(agent, '/admin/posts/answer', {
      body: 'I agree, mostly.',
      'in-reply-to': STATUS_URL,
    });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();

    const updates = delivered('Update');
    assert.deepEqual(
      updates.map((one) => one.url).sort(),
      [CAROL_INBOX, REMOTE_SHARED_INBOX].sort(),
    );
    const note = objectOf(updates[0] as Delivery);
    assert.equal(note['inReplyTo'], STATUS_ID);
    assert.match(String(note['content']), /I agree, mostly\./);
    assert.deepEqual(mentions(note), [
      { type: 'Mention', href: CAROL_ACTOR, name: '@carol@remote.example' },
    ]);
  });

  it('sends the Delete of a withdrawn reply to the author as well (AC #2)', async () => {
    const { cms, agent } = await reply(STATUS_URL);
    deliveries.length = 0;

    const response = await submitEditor(agent, '/admin/posts/answer', {
      action: 'save-draft',
      'in-reply-to': STATUS_URL,
    });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();

    const deletes = delivered('Delete');
    assert.deepEqual(
      deletes.map((one) => one.url).sort(),
      [CAROL_INBOX, REMOTE_SHARED_INBOX].sort(),
    );
    assert.equal(objectOf(deletes[0] as Delivery)['id'], `${BASE_URL}/2026/03/answer/`);
  });

  it('resends a reply to the author as well', async () => {
    const { cms } = await reply(STATUS_URL);
    deliveries.length = 0;

    await cms.delivery.resend(pathOf(cms, 'answer'));

    const updates = delivered('Update');
    assert.deepEqual(
      updates.map((one) => one.url).sort(),
      [CAROL_INBOX, REMOTE_SHARED_INBOX].sort(),
    );
    assert.equal(objectOf(updates[0] as Delivery)['inReplyTo'], STATUS_ID);
  });

  it('keeps an unlisted reply’s addressing, plus the author', async () => {
    await reply(STATUS_URL, { visibility: 'unlisted' });

    const create = delivered('Create').find((one) => one.url === CAROL_INBOX);
    assert.ok(
      create !== undefined,
      `expected a Create at carol's inbox, saw ${JSON.stringify(deliveries.map((one) => one.url))}`,
    );
    assert.equal(create.body['to'], FOLLOWERS);
    assert.deepEqual(list(create.body['cc']).sort(), [CAROL_ACTOR, PUBLIC].sort());
    const note = objectOf(create);
    assert.equal(note['to'], FOLLOWERS);
    assert.deepEqual(list(note['cc']).sort(), [CAROL_ACTOR, PUBLIC].sort());
  });

  async function served(cms: Site['cms']): Promise<Record<string, unknown>> {
    const response = await cms.app.request(`${BASE_URL}/2026/03/answer/`, {
      headers: { accept: 'application/activity+json' },
    });
    assert.equal(response.status, 200);
    return (await response.json()) as Record<string, unknown>;
  }

  it('serves the reply in reply to the status’s id, as it was delivered', async () => {
    const { cms } = await reply(STATUS_URL);

    assert.equal((await served(cms))['inReplyTo'], STATUS_ID);
  });

  it('keeps the reply’s inReplyTo when its status cannot be reached during an edit', async () => {
    const { cms, agent } = await reply(STATUS_URL);
    deliveries.length = 0;

    statusUnavailable = true;
    const response = await submitEditor(agent, '/admin/posts/answer', {
      body: 'I agree, mostly.',
      'in-reply-to': STATUS_URL,
    });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();
    statusUnavailable = false;

    const updates = delivered('Update');
    assert.ok(updates.length > 0, JSON.stringify(deliveries.map((one) => one.body['type'])));
    for (const update of updates) assert.equal(objectOf(update)['inReplyTo'], STATUS_ID);
    assert.equal((await served(cms))['inReplyTo'], STATUS_ID);
  });

  it('neither mentions, copies nor delivers to an author on another host than the status', async () => {
    await reply(MISATTRIBUTED_NOTE);

    const creates = delivered('Create');
    assert.deepEqual(
      creates.map((one) => one.url),
      [REMOTE_SHARED_INBOX],
      'to the followers only',
    );
    const create = creates[0] as Delivery;
    assert.equal(create.body['cc'], FOLLOWERS);
    const note = objectOf(create);
    assert.equal(note['inReplyTo'], MISATTRIBUTED_NOTE);
    assert.equal(note['cc'], FOLLOWERS);
    assert.deepEqual(mentions(note), []);
  });

  it('federates a reply to a page that is no fediverse object with no inReplyTo', async () => {
    const { cms } = await reply(PLAIN_PAGE);

    const creates = delivered('Create');
    assert.deepEqual(
      creates.map((one) => one.url),
      [REMOTE_SHARED_INBOX],
      'to the followers only',
    );
    const note = objectOf(creates[0] as Delivery);
    assert.equal('inReplyTo' in note, false);
    assert.equal(note['cc'], FOLLOWERS);
    assert.deepEqual(mentions(note), []);
    assert.equal('inReplyTo' in (await served(cms)), false, 'nor when a peer fetches it');
  });

  it('sends no inReplyTo in the Update of a reply to a page that is no fediverse object', async () => {
    const { cms, agent } = await reply(PLAIN_PAGE);
    deliveries.length = 0;

    await submitEditor(agent, '/admin/posts/answer', {
      body: 'I agree, mostly.',
      'in-reply-to': PLAIN_PAGE,
    });
    await cms.delivery.settled();

    const [update] = delivered('Update');
    assert.ok(update !== undefined, `expected an Update, saw ${JSON.stringify(deliveries)}`);
    assert.equal('inReplyTo' in objectOf(update), false);
  });

  it('federates a reply to one of the site’s own posts as before, without asking itself', async () => {
    const own = `${BASE_URL}/2026/03/earlier/`;
    ownFetches.length = 0;
    await reply(own);

    assert.deepEqual(ownFetches, [], 'the site did not fetch its own post to deliver the reply');

    const creates = delivered('Create');
    assert.deepEqual(
      creates.map((one) => one.url),
      [REMOTE_SHARED_INBOX],
    );
    const note = objectOf(creates[0] as Delivery);
    assert.equal(note['inReplyTo'], own);
    assert.equal(note['cc'], FOLLOWERS);
  });
});

describe('pinning a post (TASK-207 AC #3)', () => {
  const POST_ID = `${BASE_URL}/2026/03/hello-world/`;
  const FEATURED = `${ACTOR_URL}featured/`;

  /** The activity types delivered, in the order they went out. */
  function types(): unknown[] {
    return deliveries.map((delivery) => delivery.body['type']);
  }

  async function publishedThenCleared(): Promise<{ cms: Cms; agent: Browser }> {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();
    deliveries.length = 0;
    return { cms, agent };
  }

  it('sends an Add of the post to the featured collection after its Update', async () => {
    const { cms, agent } = await publishedThenCleared();

    await submitEditor(agent, '/admin/posts/hello-world', { pinned: '1' });
    await cms.delivery.settled();

    assert.deepEqual(types(), ['Update', 'Add']);
    const add = delivered('Add')[0] as Delivery;
    assert.equal(add.url, REMOTE_SHARED_INBOX);
    assert.equal(add.body['actor'], ACTOR_URL);
    assert.equal(add.body['object'], POST_ID);
    assert.equal(add.body['target'], FEATURED);
  });

  it('sends a Remove when it is unpinned, and nothing about pins for an ordinary edit', async () => {
    const { cms, agent } = await publishedThenCleared();
    await submitEditor(agent, '/admin/posts/hello-world', { pinned: '1' });
    await cms.delivery.settled();

    deliveries.length = 0;
    await submitEditor(agent, '/admin/posts/hello-world', { pinned: '1', body: 'Edited.' });
    await cms.delivery.settled();
    assert.deepEqual(types(), ['Update'], 'still pinned is not news');

    deliveries.length = 0;
    await submitEditor(agent, '/admin/posts/hello-world', {});
    await cms.delivery.settled();

    assert.deepEqual(types(), ['Update', 'Remove']);
    const remove = delivered('Remove')[0] as Delivery;
    assert.equal(remove.body['actor'], ACTOR_URL);
    assert.equal(remove.body['object'], POST_ID);
    assert.equal(remove.body['target'], FEATURED);
    assert.notEqual(remove.body['id'], undefined);
  });

  it('sends a Create then an Add for a post published already pinned', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);

    await publishNewPost(agent, { pinned: '1' });
    await cms.delivery.settled();

    assert.deepEqual(types(), ['Create', 'Add']);
  });

  it('drops a pinned post that is unpublished: its Delete goes out and the collection forgets it', async () => {
    const { cms, agent } = await publishedThenCleared();
    await submitEditor(agent, '/admin/posts/hello-world', { pinned: '1' });
    await cms.delivery.settled();

    deliveries.length = 0;
    await submitEditor(agent, '/admin/posts/hello-world', { pinned: '1', action: 'save-draft' });
    await cms.delivery.settled();

    assert.deepEqual(types(), ['Delete']);
    const response = await cms.app.request(FEATURED, {
      headers: { accept: 'application/activity+json' },
    });
    const collection = (await response.json()) as Record<string, unknown>;
    assert.equal(collection['totalItems'], 0);
  });
});

describe('a post that comes back after its Delete (TASK-417)', () => {
  const PERMALINK_ID = `${BASE_URL}/2026/03/hello-world/`;

  function objectOf(delivery: Delivery | undefined): Record<string, unknown> {
    assert.ok(delivery !== undefined, `expected a delivery, saw ${JSON.stringify(deliveries)}`);
    return delivery.body['object'] as Record<string, unknown>;
  }

  it('announces a post restored from the trash under an id it never deleted (AC #1)', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();
    assert.equal(objectOf(delivered('Create')[0])['id'], PERMALINK_ID);

    await submitEditor(agent, '/admin/posts/hello-world', { action: 'trash', return: '' });
    await cms.delivery.settled();
    assert.equal(objectOf(delivered('Delete')[0])['id'], PERMALINK_ID, 'trashing withdrew it');

    deliveries.length = 0;
    const response = await submitEditor(agent, '/admin/posts/hello-world', {
      action: 'restore',
      return: '',
    });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();

    const creates = delivered('Create');
    assert.equal(creates.length, 1, `expected one Create, saw ${JSON.stringify(deliveries)}`);
    const object = objectOf(creates[0]);
    assert.equal(object['id'], `${PERMALINK_ID}?v=2`);
    assert.equal(object['url'], PERMALINK_ID, 'the page is where it was');
    assert.equal((creates[0] as Delivery).body['id'], `${PERMALINK_ID}?v=2#create`);
  });

  it('sends no second Delete when the trashed post is deleted for good, and never reuses its id', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await submitEditor(agent, '/admin/posts/hello-world', { action: 'trash', return: '' });
    await cms.delivery.settled();
    const read = () =>
      cms.app.request('/2026/03/hello-world/', {
        headers: { accept: 'application/activity+json' },
      });
    assert.equal((await read()).status, 410);
    deliveries.length = 0;

    await deleteTrashed(agent);
    await cms.delivery.settled();

    assert.deepEqual(deliveries, []);
    assert.equal((await read()).status, 404);

    await publishNewPost(agent, { title: 'Another' });
    await cms.delivery.settled();
    assert.equal(objectOf(delivered('Create')[0])['id'], `${PERMALINK_ID}?v=2`);
  });

  /** Post A announced and trashed, then a live post B announced at A's permalink. */
  async function trashedUnderLivePost(): Promise<{
    cms: Cms;
    contentDir: string;
    trashed: string;
  }> {
    const { cms, contentDir } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();
    await submitEditor(agent, '/admin/posts/hello-world', { action: 'trash', return: '' });
    await cms.delivery.settled();
    const trashed = pathOf(cms, 'hello-world');

    // Dated before the trashed post, so a walk of the announced posts, newest
    // first, meets the trashed one first.
    const response = await publishNewPost(agent, {
      title: 'Another',
      slug: 'another',
      permalink: '/2026/03/hello-world/',
      date: '2026-03-01T10:00:00.000Z',
      body: 'The live post.',
    });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();
    assert.equal(objectOf(delivered('Create').at(-1))['id'], `${PERMALINK_ID}?v=2`);
    deliveries.length = 0;
    return { cms, contentDir, trashed };
  }

  it('resends a trashed post’s Delete under its own id, not the live post’s at its permalink', async () => {
    const { cms, contentDir, trashed } = await trashedUnderLivePost();

    await cms.delivery.resend(trashed);
    await cms.delivery.settled();

    assert.deepEqual(
      delivered('Delete').map((delivery) => objectOf(delivery)['id']),
      [PERMALINK_ID],
    );
    const record = JSON.parse(
      await readFile(path.join(contentDir, '_data', 'federation', 'objectIds.json'), 'utf8'),
    ) as { deleted: string[] };
    assert.deepEqual(record.deleted, [PERMALINK_ID]);
  });

  it('retries a failed Create of the live post’s id as the live post, not the trashed one', async () => {
    const { cms } = await trashedUnderLivePost();
    cms.admin.recordDelivery({
      activityId: `${PERMALINK_ID}?v=2#create`,
      activityType: 'Create',
      objectId: `${PERMALINK_ID}?v=2`,
      slug: 'hello-world',
      actorId: REMOTE_ACTOR,
      inboxId: REMOTE_SHARED_INBOX,
      status: 'failed',
      error: 'HTTP 503',
    });

    await retryDeliveriesJob(cms, () => Promise.resolve()).run(
      { path: null, inbox: REMOTE_SHARED_INBOX },
      { signal: new AbortController().signal, attempt: 1, progress: () => Promise.resolve() },
    );

    assert.deepEqual(delivered('Delete'), [], 'nothing was withdrawn');
    assert.deepEqual(
      delivered('Create').map((delivery) => objectOf(delivery)['id']),
      [`${PERMALINK_ID}?v=2`],
    );
  });

  it('announces a post published again from a draft under a fresh id each time (AC #1)', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();

    const ids: unknown[] = [];
    for (let round = 0; round < 2; round += 1) {
      await submitEditor(agent, '/admin/posts/hello-world', { action: 'save-draft' });
      await cms.delivery.settled();
      deliveries.length = 0;
      await submitEditor(agent, '/admin/posts/hello-world', { action: 'publish' });
      await cms.delivery.settled();
      const creates = delivered('Create');
      assert.equal(creates.length, 1, `expected one Create, saw ${JSON.stringify(deliveries)}`);
      ids.push(objectOf(creates[0])['id']);
    }
    assert.deepEqual(ids, [`${PERMALINK_ID}?v=2`, `${PERMALINK_ID}?v=3`]);
  });

  it('keeps the fresh id for the edits, the Delete and the page after it', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();
    await submitEditor(agent, '/admin/posts/hello-world', { action: 'save-draft' });
    await cms.delivery.settled();
    await submitEditor(agent, '/admin/posts/hello-world', { action: 'publish' });
    await cms.delivery.settled();

    deliveries.length = 0;
    await submitEditor(agent, '/admin/posts/hello-world', { body: 'A second thought.' });
    await cms.delivery.settled();
    assert.deepEqual(delivered('Create'), [], 'an edit is not a new post');
    assert.equal(objectOf(delivered('Update')[0])['id'], `${PERMALINK_ID}?v=2`);

    for (const url of [PERMALINK_ID, `${PERMALINK_ID}?v=2`]) {
      const response = await cms.app.request(url, {
        headers: { accept: 'application/activity+json' },
      });
      assert.equal(response.status, 200, url);
      const article = (await response.json()) as Record<string, unknown>;
      assert.equal(article['id'], `${PERMALINK_ID}?v=2`, `${url} answers with the current id`);
      assert.equal(article['url'], PERMALINK_ID);
    }

    deliveries.length = 0;
    await submitEditor(agent, '/admin/posts/hello-world', { action: 'save-draft' });
    await cms.delivery.settled();
    assert.equal(objectOf(delivered('Delete')[0])['id'], `${PERMALINK_ID}?v=2`);
  });

  it('keeps the permalink as the id of a post that was never deleted (AC #4)', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();
    await submitEditor(agent, '/admin/posts/hello-world', { body: 'Edited.' });
    await cms.delivery.settled();

    const response = await cms.delivery.resend(pathOf(cms, 'hello-world'));
    await cms.delivery.settled();
    assert.equal(response?.objectId, PERMALINK_ID);
    for (const delivery of deliveries) {
      assert.equal(objectOf(delivery)['id'], PERMALINK_ID, JSON.stringify(delivery.body));
    }
  });

  it('remembers what it deleted across a restart over the same directories', async () => {
    const first = await site();
    const agent = signedInAs(first.cms, ADA);
    await publishNewPost(agent);
    await first.cms.delivery.settled();
    await submitEditor(agent, '/admin/posts/hello-world', { action: 'save-draft' });
    await first.cms.delivery.settled();
    await first.cms.close();
    started.splice(started.indexOf(first.cms), 1);
    for (const file of ['geekity.db', 'geekity.db-wal', 'geekity.db-shm']) {
      await rm(path.join(first.dataDir, file), { force: true });
    }

    const cms = createCms({
      dataDir: first.dataDir,
      contentDir: first.contentDir,
      port: 0,
      watch: false,
      baseUrl: BASE_URL,
      federation: { queue: null, allowPrivateAddress: true },
    });
    started.push(cms);
    await cms.sync();
    await writeDocument(
      first.contentDir,
      'posts/2026-03-04-hello-world.md',
      (
        await readFile(path.join(first.contentDir, 'posts/2026-03-04-hello-world.md'), 'utf8')
      ).replace(/^draft: true\n/m, ''),
    );
    await cms.sync();
    deliveries.length = 0;
    await cms.delivery.resend(pathOf(cms, 'hello-world'));
    await cms.delivery.settled();

    const creates = delivered('Create');
    assert.equal(creates.length, 1, `expected one Create, saw ${JSON.stringify(deliveries)}`);
    assert.equal(objectOf(creates[0])['id'], `${PERMALINK_ID}?v=2`);
  });
});

describe('a Delete sent before objectIds.json kept a record of it (TASK-417)', () => {
  const PERMALINK_ID = `${BASE_URL}/2026/03/hello-world/`;
  const POST_FILE = 'posts/2026-03-04-hello-world.md';

  function restart(dataDir: string, contentDir: string): Cms {
    const cms = createCms({
      dataDir,
      contentDir,
      port: 0,
      watch: false,
      baseUrl: BASE_URL,
      federation: { queue: null, allowPrivateAddress: true },
    });
    started.push(cms);
    return cms;
  }

  it('learns the ids from the delivery log at boot, once', async () => {
    const first = await site();
    const agent = signedInAs(first.cms, ADA);
    await publishNewPost(agent);
    await first.cms.delivery.settled();
    await submitEditor(agent, '/admin/posts/hello-world', { action: 'save-draft' });
    await first.cms.delivery.settled();
    await first.cms.close();
    started.splice(started.indexOf(first.cms), 1);
    const objectIds = path.join(first.contentDir, '_data', 'federation', 'objectIds.json');
    await rm(objectIds);

    await restart(first.dataDir, first.contentDir).close();
    const cms = restart(first.dataDir, first.contentDir);
    assert.deepEqual(JSON.parse(await readFile(objectIds, 'utf8')), {
      deleted: [PERMALINK_ID],
      reissued: {},
    });

    await cms.sync();
    await writeDocument(
      first.contentDir,
      POST_FILE,
      (await readFile(path.join(first.contentDir, POST_FILE), 'utf8')).replace(
        /^draft: true\n/m,
        '',
      ),
    );
    await cms.sync();
    deliveries.length = 0;
    await cms.delivery.resend(pathOf(cms, 'hello-world'));
    await cms.delivery.settled();

    const creates = delivered('Create');
    assert.equal(creates.length, 1, `expected one Create, saw ${JSON.stringify(deliveries)}`);
    assert.equal(
      ((creates[0] as Delivery).body['object'] as Record<string, unknown>)['id'],
      `${PERMALINK_ID}?v=2`,
    );
  });
});

describe('editing a published post file on disk', () => {
  const POST_FILE = 'posts/2026-03-04-watched.md';

  it('delivers an Update of the Article', async () => {
    const { cms, contentDir } = await site({
      watch: true,
      account: true,
      files: { [POST_FILE]: announcedPost('The version everybody already has.') },
    });
    await cms.serve();
    await cms.delivery.settled();
    assert.deepEqual(deliveries, [], 'the boot scan announced nothing');

    await writeDocument(contentDir, POST_FILE, announcedPost('A second thought, written later.'));

    const update = await waitForDelivery('Update');
    assert.equal(update.url, REMOTE_SHARED_INBOX);
    assert.equal(update.body['actor'], ACTOR_URL);

    const object = update.body['object'] as Record<string, unknown>;
    assert.equal(object['type'], 'Article');
    assert.equal(object['id'], `${BASE_URL}/2026/03/watched/`);
    assert.match(String(object['content']), /A second thought, written later\./);

    // The write-back that stamps the front matter goes through the index the
    // same way an admin save does, so it is not itself an edit to announce.
    await cms.delivery.settled();
    assert.equal(delivered('Update').length, 1, `saw ${JSON.stringify(deliveries)}`);
    assert.equal(delivered('Create').length, 0, 'an edit is not a new post');
  });

  it('dates the Update when it is sent, so a peer applies an edit that left updated alone', async () => {
    const { cms, contentDir } = await site({
      watch: true,
      account: true,
      files: { [POST_FILE]: announcedPost('The version everybody already has.') },
    });
    await cms.serve();
    await cms.delivery.settled();

    await writeDocument(contentDir, POST_FILE, announcedPost('A second thought, written later.'));

    const update = await waitForDelivery('Update');
    const object = update.body['object'] as Record<string, unknown>;
    assert.ok(
      Date.parse(String(object['updated'])) > Date.parse(String(object['published'])),
      `updated ${String(object['updated'])}`,
    );
  });

  it('gives each Update its own id when the text goes back to an earlier version', async () => {
    const { cms, contentDir } = await site({
      watch: true,
      account: true,
      files: { [POST_FILE]: announcedPost('First.') },
    });
    await cms.serve();
    await cms.delivery.settled();

    for (const [at, body] of ['Second.', 'First.', 'Second.'].entries()) {
      await writeDocument(contentDir, POST_FILE, announcedPost(body));
      await nextEvent(`Update ${String(at + 1)}`, (done) => {
        const check = () => {
          if (delivered('Update').length > at) done(undefined);
        };
        check();
        arrivals.add(check);
        return () => arrivals.delete(check);
      });
      await cms.delivery.settled();
    }

    const ids = delivered('Update').map((update) => update.body['id']);
    assert.equal(new Set(ids).size, 3, `ids ${JSON.stringify(ids)}`);
  });

  it('delivers a Create when the post was served but never announced', async () => {
    const { cms, contentDir } = await site({
      watch: true,
      account: true,
      files: { [POST_FILE]: publishedPost('Written while the server was down.') },
    });
    await cms.serve();
    await cms.delivery.settled();
    assert.deepEqual(deliveries, [], 'the boot scan announced nothing');

    await writeDocument(contentDir, POST_FILE, publishedPost('A second thought, written later.'));

    const create = await waitForDelivery('Create');
    const object = create.body['object'] as Record<string, unknown>;
    assert.equal(object['id'], `${BASE_URL}/2026/03/watched/`);
    assert.match(String(object['content']), /A second thought, written later\./);

    await cms.delivery.settled();
    assert.equal(delivered('Create').length, 1, `saw ${JSON.stringify(deliveries)}`);
    assert.equal(delivered('Update').length, 0, 'no follower holds a copy to update');
    assert.match(
      await readFile(path.join(contentDir, POST_FILE), 'utf8'),
      /^ {2}published: /m,
      'and the post is stamped as announced',
    );
  });
});

describe('a post file moved to another path on disk with its permalink unchanged', () => {
  const OLD_FILE = 'posts/2026-03-04-watched.md';
  const OBJECT_ID = `${BASE_URL}/2026/03/watched/`;

  async function moveTo(newFile: string): Promise<void> {
    const { cms, contentDir } = await site({
      watch: true,
      account: true,
      files: {
        [OLD_FILE]: announcedPost('Body.'),
      },
    });
    await cms.serve();
    await cms.delivery.settled();
    assert.deepEqual(deliveries, [], 'the boot scan announced nothing');

    await mkdir(path.dirname(path.join(contentDir, newFile)), { recursive: true });
    await rename(path.join(contentDir, OLD_FILE), path.join(contentDir, newFile));
    await nextEvent('the move to be indexed', (done) => {
      const timer = setInterval(() => {
        if (
          cms.store.getByPath(newFile) !== undefined &&
          cms.store.getByPath(OLD_FILE) === undefined
        ) {
          done(undefined);
        }
      }, 20);
      return () => clearInterval(timer);
    });
    await cms.delivery.settled();

    assert.deepEqual(delivered('Delete'), [], 'the post was not withdrawn');
    assert.deepEqual(delivered('Create'), [], 'the post was not announced again');
    for (const update of delivered('Update')) {
      assert.equal((update.body['object'] as Record<string, unknown>)['id'], OBJECT_ID);
    }
  }

  it('keeps its object id when renamed in the same folder', async () => {
    await moveTo('posts/watched.md');
  });

  it('keeps its object id when moved into a new folder', async () => {
    await moveTo('posts/2026/watched.md');
  });
});

describe('a post file whose permalink is moved away and back on disk (TASK-417 AC #2)', () => {
  const POST_FILE = 'posts/2026-03-04-watched.md';
  const FIRST = `${BASE_URL}/2026/03/watched/`;
  const SECOND = `${BASE_URL}/2026/03/moved/`;

  function waitForCount(type: string, count: number): Promise<Delivery[]> {
    return nextEvent(`${count} deliveries of a ${type}`, (done) => {
      const check = () => {
        const found = delivered(type);
        if (found.length >= count) done(found);
      };
      check();
      arrivals.add(check);
      return () => arrivals.delete(check);
    });
  }

  it('federates under an id it never deleted when it returns to an old permalink', async () => {
    const { cms, contentDir } = await site({
      watch: true,
      account: true,
      files: { [POST_FILE]: announcedPost('Where it started.') },
    });
    await cms.serve();
    await cms.delivery.settled();

    await writeDocument(
      contentDir,
      POST_FILE,
      announcedPost('Moved.').replace('/2026/03/watched/', '/2026/03/moved/'),
    );
    await waitForCount('Create', 1);
    await cms.delivery.settled();
    assert.deepEqual(
      delivered('Delete').map((one) => (one.body['object'] as Record<string, unknown>)['id']),
      [FIRST],
    );

    await writeDocument(contentDir, POST_FILE, announcedPost('Back where it started.'));
    const creates = await waitForCount('Create', 2);
    await cms.delivery.settled();

    const ids = creates.map((one) => (one.body['object'] as Record<string, unknown>)['id']);
    assert.deepEqual(ids, [SECOND, `${FIRST}?v=2`]);
    assert.deepEqual(
      delivered('Delete').map((one) => (one.body['object'] as Record<string, unknown>)['id']),
      [FIRST, SECOND],
    );
  });
});

describe('the object type across a post’s life', () => {
  const FILE = 'posts/2026-03-04-hello-world.md';

  it('names a Note in the Create, the Update and the Delete of an untitled post', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);

    await publishNewPost(agent, { title: '', body: 'A thought with no title.' });
    await cms.delivery.settled();
    const created = (delivered('Create')[0] as Delivery | undefined)?.body['object'];
    assert.equal((created as Record<string, unknown>)['type'], 'Note');

    await submitEditor(agent, '/admin/posts/hello-world', { body: 'A second thought.' });
    await cms.delivery.settled();
    const updated = (delivered('Update')[0] as Delivery | undefined)?.body['object'];
    assert.equal((updated as Record<string, unknown>)['type'], 'Note');

    await submitEditor(agent, '/admin/posts/hello-world', { action: 'save-draft' });
    await cms.delivery.settled();
    const deleted = (delivered('Delete')[0] as Delivery | undefined)?.body['object'];
    assert.equal((deleted as Record<string, unknown>)['formerType'], 'as:Note');
  });

  it('keeps an author-written activitypub.type through an admin save, and sends it', async () => {
    const { cms, contentDir } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();

    // The author adds the override by hand, beside the key the delivery stamped.
    const file = path.join(contentDir, ...FILE.split('/'));
    const stamped = await readFile(file, 'utf8');
    await writeFile(file, stamped.replace(/^activitypub:$/m, 'activitypub:\n  type: Note'), 'utf8');
    await cms.sync();
    deliveries.length = 0;

    const response = await submitEditor(agent, '/admin/posts/hello-world', {
      body: 'The first post, edited.',
    });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();

    const source = await readFile(file, 'utf8');
    assert.match(source, /^ {2}type: Note$/m, 'the save kept the author’s type');
    assert.match(source, /^ {2}published: '2026-03-04T10:00:00Z'$/m, 'and the stamp beside it');

    const update = delivered('Update')[0] as Delivery | undefined;
    assert.ok(update !== undefined, `expected an Update, saw ${JSON.stringify(deliveries)}`);
    assert.equal((update.body['object'] as Record<string, unknown>)['type'], 'Note');

    deliveries.length = 0;
    await submitEditor(agent, '/admin/posts/hello-world', { action: 'save-draft' });
    await cms.delivery.settled();
    const deleted = (delivered('Delete')[0] as Delivery | undefined)?.body['object'];
    assert.equal((deleted as Record<string, unknown>)['formerType'], 'as:Note');
  });
});

describe('the delivery log', () => {
  it('records how every follower behind a shared inbox fared', async () => {
    const { cms } = await site({ followers: 2 });
    const agent = signedInAs(cms, ADA);

    await publishNewPost(agent);
    await cms.delivery.settled();

    const activity = cms.admin.lastDeliveryToObject(`${BASE_URL}/2026/03/hello-world/`);
    assert.ok(activity !== undefined, 'the activity that went out was recorded');
    assert.equal(activity.activityType, 'Create');
    assert.equal(activity.objectId, `${BASE_URL}/2026/03/hello-world/`);
    assert.equal(activity.slug, 'hello-world');

    const recorded = cms.admin.listDeliveries(activity.activityId);
    assert.deepEqual(
      recorded.map((delivery) => [delivery.actorId, delivery.inboxId, delivery.status]),
      [
        [REMOTE_ACTOR, REMOTE_SHARED_INBOX, 'sent'],
        [OTHER_ACTOR, REMOTE_SHARED_INBOX, 'sent'],
      ].sort(),
    );
    assert.deepEqual(cms.admin.countDeliveriesByStatus(activity.activityId), {
      sent: 2,
      queued: 0,
      retrying: 0,
      failed: 0,
      unknown: 0,
    });
    assert.equal(delivered('Create').length, 1, 'one shared inbox took one POST');
  });

  it('records the reason a delivery failed', async () => {
    const { cms } = await site();
    cms.admin.putFollower({
      username: ADA,
      actorId: BROKEN_ACTOR,
      inboxId: BROKEN_INBOX,
      sharedInboxId: null,
      handle: '@nobody@broken.example',
      name: null,
      iconUrl: null,
      url: null,
    });
    const agent = signedInAs(cms, ADA);

    await publishNewPost(agent);
    await cms.delivery.settled();

    const activity = cms.admin.lastDeliveryToObject(`${BASE_URL}/2026/03/hello-world/`);
    assert.ok(activity !== undefined);
    const failed = cms.admin
      .listDeliveries(activity.activityId)
      .find((delivery) => delivery.actorId === BROKEN_ACTOR);
    assert.equal(failed?.status, 'failed');
    assert.ok((failed?.error ?? '') !== '', 'the failure was explained');

    const reached = cms.admin
      .listDeliveries(activity.activityId)
      .find((delivery) => delivery.actorId === REMOTE_ACTOR);
    assert.equal(reached?.status, 'sent', 'one bad inbox does not stop the others');
  });
});

describe('a follower whose inbox is on a private address', () => {
  it('is sent nothing, and the delivery is recorded as failed', async () => {
    const received: string[] = [];
    const server = createServer((request, response) => {
      received.push(`${request.method ?? ''} ${request.url ?? ''}`);
      response.writeHead(202).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const localInbox = `http://127.0.0.1:${String(port)}/inbox`;
    try {
      const { cms, contentDir, dataDir } = await site({ defaultAddressGuard: true });
      const records = { admin: cms.admin, contentDir, dataDir };
      await removeFollower(records, ADA, REMOTE_ACTOR);
      await addFollower(records, ADA, {
        actorId: `http://127.0.0.1:${String(port)}/users/mallory`,
        inboxId: localInbox,
        sharedInboxId: null,
        handle: '@mallory@127.0.0.1',
        name: 'Mallory',
        iconUrl: null,
        url: null,
      });

      await publishNewPost(signedInAs(cms, ADA));
      await cms.delivery.settled();

      assert.deepEqual(received, []);
      const last = cms.admin.lastDeliveryToInbox(localInbox);
      assert.equal(last?.status, 'failed');
      assert.match(last.error ?? '', /private address/i);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('a user whose record carries a stored actor id', () => {
  /** What the WordPress ActivityPub plugin published this person as. */
  const STORED = `${BASE_URL}/?author=2`;
  const POST_FILE = 'posts/2026-03-04-watched.md';
  const WATCHED_OBJECT = `${BASE_URL}/2026/03/watched/`;

  /** A site whose one account was published under {@link STORED} elsewhere. */
  async function migrated(): Promise<Site> {
    return await site({ actorId: STORED, files: { [POST_FILE]: publishedPost('A first post.') } });
  }

  it('names the stored id as the actor of a Create, and signs with its key (AC #3)', async () => {
    const { cms } = await migrated();

    const report = await cms.delivery.resend(pathOf(cms, 'watched'));
    await cms.delivery.settled();

    assert.equal(report?.activityType, 'Create');
    const create = delivered('Create')[0] as Delivery;
    assert.equal(create.body['actor'], STORED);
    assert.match(
      create.signature,
      new RegExp(`keyid="${STORED.replaceAll('?', '\\?')}#main-key"`),
      `the signature names a key the actor publishes: ${create.signature}`,
    );
    // FEP-8b32, the proof a peer verifies when it does not use the HTTP
    // signature. Fedify numbers the Ed25519 multikey 1 (doc-8).
    const proof = create.body['proof'] as { verificationMethod?: string } | undefined;
    assert.equal(proof?.verificationMethod, `${STORED}#multikey-1`);
  });

  it('names it on an Update and on a Delete as well (AC #3)', async () => {
    const { cms, contentDir } = await migrated();
    await cms.delivery.resend(pathOf(cms, 'watched'));
    await cms.delivery.settled();
    // The Create stamped the announcement into the file; the index re-reads it,
    // so the next resend knows the followers already hold this post.
    await cms.sync();
    deliveries.length = 0;

    // A post the followers already hold goes out again as an Update.
    await cms.delivery.resend(pathOf(cms, 'watched'));
    await cms.delivery.settled();
    assert.equal((delivered('Update')[0] as Delivery).body['actor'], STORED);

    // And one that has become a draft is withdrawn with a Delete.
    deliveries.length = 0;
    await writeDocument(contentDir, POST_FILE, draftedPost());
    await cms.sync();
    await cms.delivery.resend(pathOf(cms, 'watched'));
    await cms.delivery.settled();

    const withdrawal = delivered('Delete')[0] as Delivery;
    assert.equal(withdrawal.body['actor'], STORED);
    assert.equal((withdrawal.body['object'] as Record<string, unknown>)['id'], WATCHED_OBJECT);
  });

  it('sends an Update of the actor under the stored id itself (AC #3)', async () => {
    const { cms, dataDir } = await migrated();
    const user = listUsers(dataDir)[0];
    assert.ok(user !== undefined);

    await cms.delivery.updateActor(user);
    await cms.delivery.settled();

    const update = delivered('Update')[0] as Delivery;
    assert.equal(update.body['actor'], STORED);
    const object = update.body['object'] as Record<string, unknown>;
    assert.equal(object['id'], STORED, 'the object is the actor, under the id followers hold');
    assert.equal(
      (object['publicKey'] as { id?: string } | undefined)?.id,
      `${STORED}#main-key`,
      'and the key a peer verifies the signature with hangs off it',
    );
  });
});

describe('with the clock pinned through createCms', () => {
  const PINNED = '2026-05-06T07:08:09.000Z';
  const pinned = () => new Date(PINNED);
  const PUBLISHED_FILE = 'posts/2026-03-04-hello-world.md';
  const PUBLISHED_OBJECT = `${BASE_URL}/2026/03/hello-world/`;

  it('stamps every recorded delivery with the pinned instant', async () => {
    const { cms } = await site({ now: pinned, followers: 2 });
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();

    const created = String((delivered('Create')[0] as Delivery).body['id']);
    const recorded = cms.admin.listDeliveries(created);
    assert.ok(recorded.length > 0, 'the Create was recorded');
    assert.deepEqual(
      recorded.map((delivery) => delivery.attemptedAt),
      recorded.map(() => PINNED),
    );
  });

  it('names a resent Update of an edited post by the pinned instant', async () => {
    const { cms, contentDir } = await site({ now: pinned });
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();

    const file = path.join(contentDir, ...PUBLISHED_FILE.split('/'));
    const edited = (await readFile(file, 'utf8')).replace('The first post.', 'Edited.');
    await writeFile(file, edited, 'utf8');
    await cms.sync();
    deliveries.length = 0;

    const report = await cms.delivery.resend(pathOf(cms, 'hello-world'));

    const expected = `${PUBLISHED_OBJECT}#update/${encodeURIComponent(PINNED)}`;
    assert.equal(report?.activityId, expected);
    assert.deepEqual(
      delivered('Update').map((update) => update.body['id']),
      [expected],
    );
  });

  it('names an actor Update by the pinned instant', async () => {
    const { cms, dataDir } = await site({ now: pinned, account: true });
    const user = listUsers(dataDir)[0];
    assert.ok(user !== undefined);

    await cms.delivery.updateActor(user);
    await cms.delivery.settled();

    assert.deepEqual(
      delivered('Update').map((update) => update.body['id']),
      [`${ACTOR_URL}#update/${encodeURIComponent(PINNED)}`],
    );
  });
});

describe('resending a post', () => {
  /** Where the editor files the post {@link publishNewPost} writes. */
  const PUBLISHED_FILE = 'posts/2026-03-04-hello-world.md';
  const PUBLISHED_OBJECT = `${BASE_URL}/2026/03/hello-world/`;

  it('sends an Update built from the file as it now reads (AC #1)', async () => {
    const { cms, contentDir } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();
    const announced = String((delivered('Create')[0] as Delivery).body['id']);

    // Edited on disk and indexed by a scan, which federates nothing: the
    // followers are a revision behind, which is the state a resend is pressed
    // in. The front matter is carried through, so the post keeps the id they
    // were given.
    const file = path.join(contentDir, ...PUBLISHED_FILE.split('/'));
    const edited = (await readFile(file, 'utf8')).replace(
      'The first post.',
      'A second thought, written later.',
    );
    await writeFile(file, edited, 'utf8');
    await cms.sync();
    deliveries.length = 0;

    const report = await cms.delivery.resend(pathOf(cms, 'hello-world'));
    assert.ok(report !== undefined, 'the post was found and sent');
    assert.equal(report.activityType, 'Update');
    assert.equal(report.objectId, PUBLISHED_OBJECT);

    const updates = delivered('Update');
    assert.equal(updates.length, 1, `expected one Update, saw ${JSON.stringify(deliveries)}`);
    const update = updates[0] as Delivery;
    assert.equal(update.body['id'], report.activityId);
    assert.notEqual(update.body['id'], announced, 'under an id no follower has seen');

    const object = update.body['object'] as Record<string, unknown>;
    assert.equal(object['id'], PUBLISHED_OBJECT, 'about the object the followers hold');
    assert.match(String(object['content']), /A second thought, written later\./);
  });

  it('gives up on an inbox that never answers, and records it as failed', async () => {
    const { cms } = await site({
      account: true,
      deliveryTimeoutMs: 50,
      files: { 'posts/2026-03-04-watched.md': announcedPost('Waiting for nobody.') },
    });
    inboxes = new Promise<void>(() => undefined);

    const report = await cms.delivery.resend('posts/2026-03-04-watched.md');

    assert.equal(report?.deliveries[0]?.status, 'failed', JSON.stringify(report));
    assert.match(report.deliveries[0]?.error ?? '', /no answer/i);
  });

  it('gives two resends of an unchanged post two activity ids (AC #1)', async () => {
    let now = new Date('2026-03-05T10:00:00.000Z');
    const { cms } = await site({ now: () => now });
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();

    // Nothing about the post moves between them, so an id derived from its
    // content — which is what a save uses — would be the same id twice, and a
    // peer is entitled to ignore an activity id it has already seen.
    const first = await cms.delivery.resend(pathOf(cms, 'hello-world'));
    now = new Date('2026-03-05T10:00:01.000Z');
    const second = await cms.delivery.resend(pathOf(cms, 'hello-world'));

    assert.ok(first !== undefined && second !== undefined);
    assert.equal(first.objectId, second.objectId, 'both were about the same post');
    assert.notEqual(first.activityId, second.activityId);
  });

  it('sends a Create and stamps the announcement into the file when it has none (AC #2)', async () => {
    const file = 'posts/2026-03-04-watched.md';
    // Indexed by the boot scan, which federates nothing and stamps nothing, so
    // the file is a published post no follower has ever been told about.
    const { cms, contentDir } = await site({
      account: true,
      files: { [file]: publishedPost('Published, but never announced.') },
    });
    assert.deepEqual(deliveries, [], 'the scan announced nothing');

    const report = await cms.delivery.resend(pathOf(cms, 'watched'));
    assert.equal(report?.activityType, 'Create');

    const creates = delivered('Create');
    assert.equal(creates.length, 1, `expected one Create, saw ${JSON.stringify(deliveries)}`);
    const object = (creates[0] as Delivery).body['object'] as Record<string, unknown>;
    assert.equal(object['id'], `${BASE_URL}/2026/03/watched/`);

    const source = await readFile(path.join(contentDir, ...file.split('/')), 'utf8');
    assert.match(source, /activitypub:/, 'and the announcement is in the file');
    assert.match(source, /^ {2}published: /m);
    assert.doesNotMatch(source, /^ {2}id:/m);
  });

  it('sends a Delete of a Tombstone for a post in the trash (AC #3)', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();

    await submitEditor(agent, '/admin/posts/hello-world', { action: 'trash', return: '' });
    await cms.delivery.settled();
    const withdrawn = String((delivered('Delete')[0] as Delivery).body['id']);
    deliveries.length = 0;

    const report = await cms.delivery.resend(pathOf(cms, 'hello-world'));
    assert.equal(report?.activityType, 'Delete');

    const deletes = delivered('Delete');
    assert.equal(deletes.length, 1, `expected one Delete, saw ${JSON.stringify(deliveries)}`);
    const withdrawal = deletes[0] as Delivery;
    assert.notEqual(withdrawal.body['id'], withdrawn, 'under an id no follower has seen');

    const object = withdrawal.body['object'] as Record<string, unknown>;
    assert.equal(object['type'], 'Tombstone');
    assert.equal(object['id'], PUBLISHED_OBJECT, 'for the id the followers were given');
    assert.equal(object['formerType'], 'as:Article');
  });

  it('sends a Delete of a Tombstone for a post that has become a draft (AC #3)', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();
    await submitEditor(agent, '/admin/posts/hello-world', { action: 'save-draft' });
    await cms.delivery.settled();
    deliveries.length = 0;

    const report = await cms.delivery.resend(pathOf(cms, 'hello-world'));

    assert.equal(report?.activityType, 'Delete');
    const object = (delivered('Delete')[0] as Delivery).body['object'] as Record<string, unknown>;
    assert.equal(object['id'], PUBLISHED_OBJECT);
  });

  it('records the outcome per follower, exactly as a publish does', async () => {
    const { cms } = await site({ followers: 2 });
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();

    const report = await cms.delivery.resend(pathOf(cms, 'hello-world'));
    assert.ok(report !== undefined);

    assert.deepEqual(
      cms.admin.listDeliveries(report.activityId).map((delivery) => delivery.status),
      ['sent', 'sent'],
    );
    const last = cms.admin.lastDeliveryToObject(PUBLISHED_OBJECT);
    assert.equal(last?.activityType, 'Update');
    assert.equal(last?.slug, 'hello-world');
  });

  it('answers undefined for a path no post is at', async () => {
    const { cms } = await site();

    assert.equal(await cms.delivery.resend('posts/2026-03-04-nothing-of-the-sort.md'), undefined);
    assert.deepEqual(deliveries, [], 'and nothing was sent');
  });

  it('answers undefined for a draft the site has never announced', async () => {
    const { cms } = await site({
      files: { 'posts/2026-03-04-secret.md': draftPost() },
    });

    assert.equal(await cms.delivery.resend(pathOf(cms, 'secret')), undefined);
    assert.deepEqual(deliveries, [], 'there is no copy anywhere to withdraw');
  });

  describe('of a post that changes before its Create is stamped', () => {
    const FILE = 'posts/2026-03-04-watched.md';

    /** Publish another post and wait until its Create is in flight, blocking the queue. */
    async function holdTheQueue(agent: Browser): Promise<() => void> {
      let release = (): void => undefined;
      inboxes = new Promise((resolve) => {
        release = resolve;
      });
      postsBegun = 0;
      await publishNewPost(agent);
      await nextEvent('the blocking POST', (done) => {
        const check = () => {
          if (postsBegun > 0) done(undefined);
        };
        check();
        arrivals.add(check);
        return () => arrivals.delete(check);
      });
      return release;
    }

    it('does not mark an edit made on disk since the index read the post as announced', async () => {
      const { cms, contentDir } = await site({
        account: true,
        files: { [FILE]: publishedPost('Published, but never announced.') },
      });
      const absolute = path.join(contentDir, ...FILE.split('/'));
      await writeFile(absolute, publishedPost('A newer edit on disk.'), 'utf8');

      const report = await cms.delivery.resend(FILE);
      assert.equal(report?.activityType, 'Create');

      const source = await readFile(absolute, 'utf8');
      assert.match(source, /A newer edit on disk\./, source);
      assert.doesNotMatch(source, /published:/, 'no follower has been sent this version');
    });

    it('sends nothing for a post trashed while the resend waited, and does not bring it back', async () => {
      const { cms, contentDir } = await site({
        files: { [FILE]: publishedPost('Published, but never announced.') },
      });
      const agent = signedInAs(cms, ADA);
      const absolute = path.join(contentDir, ...FILE.split('/'));
      const release = await holdTheQueue(agent);

      const resending = cms.delivery.resend(FILE);
      const trashed = await submitEditor(agent, '/admin/posts/watched', {
        action: 'trash',
        return: '',
      });
      assert.equal(trashed.status, 303, await trashed.text());
      release();

      assert.equal(await resending, undefined);
      await cms.delivery.settled();
      await assert.rejects(readFile(absolute, 'utf8'), 'the old path stays empty');
      assert.ok(
        delivered('Create').every(
          (create) =>
            (create.body['object'] as Record<string, unknown>)['id'] !==
            `${BASE_URL}/2026/03/watched/`,
        ),
        `saw ${JSON.stringify(deliveries)}`,
      );
    });

    it('sends and keeps an admin edit saved while the resend waited', async () => {
      const { cms, contentDir } = await site({
        files: { [FILE]: publishedPost('Published, but never announced.') },
      });
      const agent = signedInAs(cms, ADA);
      const release = await holdTheQueue(agent);

      const resending = cms.delivery.resend(FILE);
      const edited = await submitEditor(agent, '/admin/posts/watched', {
        body: 'Edited while the resend waited.',
      });
      assert.equal(edited.status, 303, await edited.text());
      release();

      const report = await resending;
      assert.equal(report?.activityType, 'Create');
      await cms.delivery.settled();

      const create = delivered('Create').find(
        (delivery) => delivery.body['id'] === report.activityId,
      );
      assert.match(contentOf(create), /Edited while the resend waited\./);
      const source = await readFile(path.join(contentDir, ...FILE.split('/')), 'utf8');
      assert.match(source, /Edited while the resend waited\./, source);
      assert.match(source, /^ {2}published: /m, 'and the version sent is stamped');
    });
  });
});

describe('the first stamp of a hand-written post', () => {
  const POST_FILE = 'posts/2026-03-04-watched.md';

  it('adds the stamp and leaves every other byte of the file as it was', async () => {
    const original = `---
# Written by hand; keep this note.
title: "On watching files"
date: 2026-03-04T10:00:00.000Z
author: ${ADA}
permalink: /2026/03/watched/
activitypub:
  note: kept # a key the CMS does not model
  id: ${BASE_URL}/2026/03/watched/
---

First.
`;
    const { cms, contentDir } = await site({ account: true, files: { [POST_FILE]: original } });

    const report = await cms.delivery.resend(pathOf(cms, 'watched'));
    assert.equal(report?.activityType, 'Create');

    const after = await readFile(path.join(contentDir, POST_FILE), 'utf8');
    assert.equal(
      after,
      original.replace('activitypub:\n', "activitypub:\n  published: '2026-03-04T10:00:00Z'\n"),
    );
  });

  it('keeps the instant of a date written with no offset when the site and server zones differ', async (t) => {
    const zone = process.env['TZ'];
    process.env['TZ'] = 'UTC';
    t.after(() => {
      if (zone === undefined) delete process.env['TZ'];
      else process.env['TZ'] = zone;
    });
    const source = publishedPost('First.').replace(
      'date: 2026-03-04T10:00:00.000Z',
      'date: 2026-03-04 10:00',
    );
    const { cms, contentDir } = await site({ account: true, files: { [POST_FILE]: source } });
    await cms.settings.set('site', new Map([['timezone', 'Pacific/Auckland']]), 'admin');
    const served = cms.store.getByPath(POST_FILE)?.date;

    await cms.delivery.resend(pathOf(cms, 'watched'));

    const create = delivered('Create')[0] as Delivery | undefined;
    const published = (create?.body['object'] as Record<string, unknown> | undefined)?.[
      'published'
    ];
    assert.equal(published, '2026-03-04T10:00:00Z', 'the Create names the instant the site served');
    assert.equal(cms.store.getByPath(POST_FILE)?.date, served, 'the index keeps the date');
    const after = await readFile(path.join(contentDir, POST_FILE), 'utf8');
    assert.match(after, /^date: 2026-03-04 10:00$/m, 'the file keeps the date as written');
    assert.match(
      after,
      /^ {2}published: '2026-03-04T10:00:00Z'$/m,
      'stamped with the same instant',
    );
  });
});

describe('retrying a failed delivery', () => {
  const RETRIED = `${BASE_URL}/2026/03/hello-world/`;

  async function retry(cms: Cms): Promise<void> {
    const job = retryDeliveriesJob(cms, () => Promise.resolve());
    await job.run(
      { path: 'posts/2026-03-04-hello-world.md', inbox: null },
      { signal: new AbortController().signal, attempt: 1, progress: () => Promise.resolve() },
    );
  }

  it('sends a recipient whose Create failed the Create, for the post as it now reads', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    rejectingEveryPost = true;
    await publishNewPost(agent);
    await cms.delivery.settled();
    assert.equal(cms.admin.lastDeliveryToInbox(REMOTE_SHARED_INBOX)?.status, 'failed');
    rejectingEveryPost = false;

    await retry(cms);

    assert.deepEqual(delivered('Update'), [], 'an Update of a post it never stored is dropped');
    const creates = delivered('Create');
    assert.equal(creates.length, 1, `expected one Create, saw ${JSON.stringify(deliveries)}`);
    const object = (creates[0] as Delivery).body['object'] as Record<string, unknown>;
    assert.equal(object['id'], RETRIED);
    assert.equal(cms.admin.lastDeliveryToInbox(REMOTE_SHARED_INBOX)?.status, 'sent');
  });

  it('sends a recipient whose Update failed an Update, when its Create arrived', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();
    rejectingEveryPost = true;
    await submitEditor(agent, '/admin/posts/hello-world', { body: 'Edited while it was down.' });
    await cms.delivery.settled();
    assert.equal(cms.admin.lastDeliveryToInbox(REMOTE_SHARED_INBOX)?.activityType, 'Update');
    rejectingEveryPost = false;
    deliveries.length = 0;

    await retry(cms);

    assert.deepEqual(delivered('Create'), []);
    assert.equal(delivered('Update').length, 1, `saw ${JSON.stringify(deliveries)}`);
    assert.match(contentOf(delivered('Update')[0]), /Edited while it was down\./);
  });

  it('sends the Create when the Create and the Update after it both failed', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    rejectingEveryPost = true;
    await publishNewPost(agent);
    await cms.delivery.settled();
    await submitEditor(agent, '/admin/posts/hello-world', { body: 'Edited while it was down.' });
    await cms.delivery.settled();
    rejectingEveryPost = false;

    await retry(cms);

    assert.deepEqual(delivered('Update'), []);
    assert.equal(delivered('Create').length, 1, `saw ${JSON.stringify(deliveries)}`);
    assert.match(contentOf(delivered('Create')[0]), /Edited while it was down\./);
  });

  it('sends a recipient whose pin failed the Update it also missed, then the Add', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();
    rejectingEveryPost = true;
    await submitEditor(agent, '/admin/posts/hello-world', { pinned: '1' });
    await cms.delivery.settled();
    assert.equal(cms.admin.lastDeliveryToInbox(REMOTE_SHARED_INBOX)?.activityType, 'Add');
    rejectingEveryPost = false;
    deliveries.length = 0;

    await retry(cms);

    assert.deepEqual(
      deliveries.map((delivery) => delivery.body['type']),
      ['Update', 'Add'],
    );
    assert.equal(cms.admin.lastDeliveryToInbox(REMOTE_SHARED_INBOX)?.status, 'sent');
  });

  it('sends a recipient whose unpin failed the Update it also missed, then the Remove', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent, { pinned: '1' });
    await cms.delivery.settled();
    rejectingEveryPost = true;
    await submitEditor(agent, '/admin/posts/hello-world', {});
    await cms.delivery.settled();
    assert.equal(cms.admin.lastDeliveryToInbox(REMOTE_SHARED_INBOX)?.activityType, 'Remove');
    rejectingEveryPost = false;
    deliveries.length = 0;

    await retry(cms);

    assert.deepEqual(
      deliveries.map((delivery) => delivery.body['type']),
      ['Update', 'Remove'],
    );
  });
});

describe('two announced posts that share a slug', () => {
  const OLDER = `${BASE_URL}/2025/03/hello/`;
  const NEWER = `${BASE_URL}/2026/03/hello/`;
  const JOB_CONTEXT = {
    signal: new AbortController().signal,
    attempt: 1,
    progress: () => Promise.resolve(),
  };

  function announcedHello(year: string): string {
    return `---
title: Hello ${year}
date: ${year}-03-04T10:00:00.000Z
permalink: /${year}/03/hello/
author: ${ADA}
activitypub:
  published: '${year}-03-04T10:00:00Z'
---

Hello from ${year}.
`;
  }

  async function twoHellos(): Promise<Cms> {
    const { cms } = await site({
      account: true,
      files: {
        'posts/2025-03-04-hello.md': announcedHello('2025'),
        'posts/2026-03-04-hello.md': announcedHello('2026'),
      },
    });
    return cms;
  }

  function objectIds(): unknown[] {
    return deliveries.map(({ body }) => (body['object'] as Record<string, unknown>)['id']);
  }

  it('resends each of them once when every post is resent', async () => {
    const cms = await twoHellos();
    const job = resendJob({
      store: cms.store,
      content: { reread: () => Promise.resolve() },
      delivery: cms.delivery,
      webmentions: { send: () => Promise.resolve(undefined) },
    });

    await job.run({ paths: 'all', webmentions: false }, JOB_CONTEXT);

    assert.deepEqual(objectIds().toSorted(), [OLDER, NEWER]);
  });

  it('retries a failed delivery of the older one by sending the older one', async () => {
    const cms = await twoHellos();
    cms.admin.recordDelivery({
      activityId: `${OLDER}#update`,
      activityType: 'Update',
      objectId: OLDER,
      slug: 'hello',
      actorId: REMOTE_ACTOR,
      inboxId: REMOTE_SHARED_INBOX,
      status: 'failed',
      error: 'HTTP 503',
    });

    await retryDeliveriesJob(cms, () => Promise.resolve()).run(
      { path: null, inbox: REMOTE_SHARED_INBOX },
      JOB_CONTEXT,
    );

    assert.deepEqual(objectIds(), [OLDER]);
  });
});

describe('renaming a post that has already been announced (TASK-127)', () => {
  const OLD_ID = `${BASE_URL}/2026/03/hello-world/`;

  it('keeps the object id its followers hold and sends them an Update', async () => {
    const { cms, contentDir } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();
    deliveries.length = 0;

    await submitEditor(agent, '/admin/posts/hello-world', { slug: 'renamed', action: 'update' });
    await cms.delivery.settled();

    assert.deepEqual(delivered('Delete'), [], 'nothing was withdrawn');
    assert.deepEqual(delivered('Create'), [], 'and no second object was handed out');
    const update = delivered('Update')[0];
    assert.ok(update !== undefined, 'the followers were told about the move');
    const object = update.body['object'] as Record<string, unknown>;
    assert.equal(object['id'], OLD_ID);
    assert.equal(object['url'], `${BASE_URL}/2026/03/renamed/`);

    const written = await readFile(path.join(contentDir, 'posts', '2026-03-04-renamed.md'), 'utf8');
    assert.match(written, new RegExp(`^ {2}id: ${OLD_ID}$`, 'm'), 'the id is pinned in the file');
  });

  it('answers a peer at the old URL with the object and a browser with a redirect', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();

    await submitEditor(agent, '/admin/posts/hello-world', { slug: 'renamed', action: 'update' });
    await cms.delivery.settled();

    const peer = await cms.app.request(OLD_ID, {
      headers: { accept: 'application/activity+json' },
    });
    assert.equal(peer.status, 200, 'the id every follower holds still dereferences');
    const article = (await peer.json()) as Record<string, unknown>;
    assert.equal(article['id'], OLD_ID);
    assert.equal(article['url'], `${BASE_URL}/2026/03/renamed/`);

    const browser = await cms.app.request(OLD_ID);
    assert.equal(browser.status, 301);
    assert.equal(
      new URL(browser.headers.get('location') ?? '', BASE_URL).pathname,
      '/2026/03/renamed/',
    );

    const atNewUrl = await cms.app.request(`${BASE_URL}/2026/03/renamed/`, {
      headers: { accept: 'application/activity+json' },
    });
    assert.equal(atNewUrl.status, 200, 'the new permalink answers a peer too');
    assert.equal(((await atNewUrl.json()) as Record<string, unknown>)['id'], OLD_ID);
  });
});

describe('two users', () => {
  const FILE = 'posts/2026-03-04-watched.md';
  const GRACE_URL = `${BASE_URL}/author/grace/`;
  const POST_ID = `${BASE_URL}/2026/03/watched/`;

  async function adaAndGrace(options: { watch?: boolean } = {}): Promise<Site> {
    const built = await site({ account: true, ...options });
    const { cms, contentDir } = built;
    writeUsers(cms.config.dataDir, [
      { username: ADA, id: 1 },
      { username: 'grace', id: 2 },
    ]);
    seedActorKeys(cms.config.dataDir, 'grace');
    await addFollower({ admin: cms.admin, contentDir, dataDir: cms.config.dataDir }, 'grace', {
      actorId: OTHER_ACTOR,
      inboxId: OTHER_INBOX,
      sharedInboxId: null,
      handle: '@bob@remote.example',
      name: 'Bob',
      iconUrl: null,
      url: null,
    });
    return built;
  }

  async function rewriteAndSettle(
    cms: Cms,
    contentDir: string,
    edit: (source: string) => string,
  ): Promise<void> {
    const file = path.join(contentDir, ...FILE.split('/'));
    deliveries.length = 0;
    await writeFile(file, edit(await readFile(file, 'utf8')), 'utf8');
    await waitForAnyDelivery();
    await cms.delivery.settled();
  }

  function sent(): [type: unknown, actor: unknown, inbox: string, objectId: unknown][] {
    return deliveries.map((one) => {
      const object = one.body['object'];
      return [
        one.body['type'],
        one.body['actor'],
        one.url,
        typeof object === 'string' ? object : (object as Record<string, unknown>)['id'],
      ];
    });
  }

  it('delivers a post only to its own author’s followers (AC #3)', async () => {
    // decision-14: a post belongs to a person, and only that person's
    // followers agreed to hear from them.
    const { cms, contentDir } = await adaAndGrace();

    await writeDocument(contentDir, FILE, publishedPost('Ada wrote this one.'));
    await cms.sync();
    const report = await cms.delivery.resend(pathOf(cms, 'watched'));

    assert.equal(report?.deliveries.length, 1, 'one recipient, not two');
    assert.equal(report?.deliveries[0]?.actorId, REMOTE_ACTOR, 'Ada’s follower');
    assert.deepEqual(
      delivered('Create').map((one) => one.url),
      [REMOTE_SHARED_INBOX],
      'Grace’s follower heard nothing about Ada’s post',
    );
  });

  it('tells a deleted user’s followers that their account is gone, as that account', async () => {
    const { cms } = await adaAndGrace();
    const agent = signedInAs(cms, ADA);
    const token = csrfField(await (await agent.get('/admin/users/2')).text());
    assert.ok(token !== undefined);
    deliveries.length = 0;

    const response = await agent.post('/admin/users/delete', { csrf_token: token, user_id: '2' });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();

    assert.deepEqual(sent(), [['Delete', GRACE_URL, OTHER_INBOX, GRACE_URL]]);
  });

  it('withdraws a post from the old author’s followers as the old author when the author changes', async () => {
    const { cms, contentDir } = await adaAndGrace({ watch: true });
    await cms.serve();
    await writeDocument(contentDir, FILE, publishedPost('Ada wrote this one.'));
    await waitForAnyDelivery();
    await cms.delivery.settled();
    assert.deepEqual(sent(), [['Create', ACTOR_URL, REMOTE_SHARED_INBOX, POST_ID]]);

    await rewriteAndSettle(cms, contentDir, (source) =>
      source.replace(`author: ${ADA}`, 'author: grace'),
    );
    assert.deepEqual(sent(), [
      ['Delete', ACTOR_URL, REMOTE_SHARED_INBOX, POST_ID],
      ['Create', GRACE_URL, OTHER_INBOX, `${POST_ID}?v=2`],
    ]);

    await rewriteAndSettle(cms, contentDir, (source) =>
      source.replace('Ada wrote this one.', 'Grace took it over.'),
    );
    assert.deepEqual(
      sent(),
      [['Update', GRACE_URL, OTHER_INBOX, `${POST_ID}?v=2`]],
      'a later edit reaches only the new author’s followers',
    );
  });

  it('pins a pinned post for the new author after it changes hands', async () => {
    const { cms, contentDir } = await adaAndGrace({ watch: true });
    await cms.serve();
    await writeDocument(
      contentDir,
      FILE,
      publishedPost('Ada pinned this one.').replace('tags:', 'pinned: true\ntags:'),
    );
    await waitForAnyDelivery();
    await cms.delivery.settled();

    await rewriteAndSettle(cms, contentDir, (source) =>
      source.replace(`author: ${ADA}`, 'author: grace'),
    );
    assert.deepEqual(sent(), [
      ['Delete', ACTOR_URL, REMOTE_SHARED_INBOX, POST_ID],
      ['Create', GRACE_URL, OTHER_INBOX, `${POST_ID}?v=2`],
      ['Add', GRACE_URL, OTHER_INBOX, `${POST_ID}?v=2`],
    ]);
  });
});

describe('a user’s own profile', () => {
  /** Save one user's profile through the users screen, as a browser would. */
  async function saveProfile(agent: Browser, fields: Record<string, string>): Promise<Response> {
    const token = csrfField(await (await agent.get('/admin/users')).text());
    assert.ok(token !== undefined, 'the users screen carried a CSRF token');

    return agent.post('/admin/users/profile', {
      csrf_token: token,
      user_id: '1',
      display_name: '',
      bio: '',
      avatar: '',
      links: '',
      ...fields,
    });
  }

  it('delivers an Update of the actor when the profile is saved (AC #4)', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);

    const response = await saveProfile(agent, {
      display_name: 'Ada Lovelace',
      bio: 'Writes about engines.',
      avatar: '/uploads/2026/09/me.png',
    });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();

    const updates = delivered('Update');
    assert.equal(updates.length, 1, `expected one Update, saw ${JSON.stringify(deliveries)}`);
    const update = updates[0] as Delivery;
    assert.equal(update.url, REMOTE_SHARED_INBOX, 'the shared inbox was preferred');
    assert.equal(update.body['actor'], ACTOR_URL);

    const object = update.body['object'] as Record<string, unknown>;
    assert.equal(object['id'], ACTOR_URL, 'the object is the actor itself');
    assert.equal(object['type'], 'Person');
    assert.equal(object['name'], 'Ada Lovelace');
    assert.equal(object['summary'], '<p>Writes about engines.</p>\n');
    const icon = object['icon'] as { url?: string } | undefined;
    assert.equal(
      icon?.url,
      `${BASE_URL}/uploads/2026/09/me.png`,
      'carrying the avatar as an absolute URL',
    );

    assert.match(
      await (await agent.get('/admin/users')).text(),
      /One follower has been told\./,
      'and the screen says so',
    );

    // Recorded like every other delivery, so the cache says who was told.
    const recorded = cms.admin.lastDeliveryToObject(ACTOR_URL);
    assert.ok(recorded !== undefined);
    assert.equal(recorded.activityType, 'Update');
    assert.equal(recorded.objectId, ACTOR_URL);
    assert.equal(recorded.slug, null, 'an actor update is about no post');
    assert.deepEqual(
      cms.admin.listDeliveries(recorded.activityId).map((delivery) => delivery.status),
      ['sent'],
    );
  });

  it('saves the profile when working out who to tell about it fails', async () => {
    const { cms } = await site();
    cms.admin.putFollower({
      username: ADA,
      actorId: `${REMOTE_ORIGIN}/users/odd`,
      inboxId: 'not a url',
      sharedInboxId: null,
      handle: null,
      name: null,
      iconUrl: null,
      url: null,
      followedAt: '2026-03-04T10:00:00.000Z',
    });

    const response = await saveProfile(signedInAs(cms, ADA), { display_name: 'Ada Lovelace' });

    assert.equal(response.status, 303, await response.text());
    assert.equal(listUsers(cms.config.dataDir)[0]?.profile?.displayName, 'Ada Lovelace');
  });

  it('sends no Update when a save leaves the profile as it was', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    const fields = { display_name: 'Ada Lovelace', bio: 'Writes about engines.' };

    assert.equal((await saveProfile(agent, fields)).status, 303);
    await cms.delivery.settled();
    assert.equal(delivered('Update').length, 1);

    assert.equal(
      (await saveProfile(agent, { ...fields, bio: ' Writes about engines. ' })).status,
      303,
    );
    await cms.delivery.settled();

    assert.equal(
      delivered('Update').length,
      1,
      'the second save changed nothing, so it sent nothing',
    );
    assert.doesNotMatch(
      await (await agent.get('/admin/users')).text(),
      /follower has been told/,
      'and the screen does not say anybody was told',
    );
  });

  it('keeps the attribution domain on the actor it sends (TASK-210 AC #1)', async () => {
    // Mastodon hands an Update's embedded actor straight to the code that
    // reads `attributionDomains`, and an actor without it clears the list.
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);

    assert.equal((await saveProfile(agent, { display_name: 'Ada Lovelace' })).status, 303);
    await cms.delivery.settled();

    const update = delivered('Update')[0] as Delivery | undefined;
    assert.ok(update !== undefined, `expected an Update, saw ${JSON.stringify(deliveries)}`);
    const object = update.body['object'] as Record<string, unknown>;
    assert.deepEqual(object['attributionDomains'], ['blog.example']);
    const contexts = update.body['@context'] as unknown[];
    assert.ok(
      contexts.some(
        (entry) =>
          JSON.stringify((entry as Record<string, unknown>)['attributionDomains']) ===
          JSON.stringify({ '@id': 'toot:attributionDomains', '@container': '@set' }),
      ),
      `the Update's context defines the term as Mastodon does: ${JSON.stringify(contexts)}`,
    );
  });

  it('delivers another Update when the avatar is taken off again', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);

    await saveProfile(agent, { avatar: '/uploads/2026/09/me.png' });
    await cms.delivery.settled();
    deliveries.length = 0;

    assert.equal((await saveProfile(agent, {})).status, 303);
    await cms.delivery.settled();

    const updates = delivered('Update');
    assert.equal(updates.length, 1, `expected one Update, saw ${JSON.stringify(deliveries)}`);
    const object = (updates[0] as Delivery).body['object'] as Record<string, unknown>;
    assert.equal(object['id'], ACTOR_URL);
    assert.equal(object['icon'], undefined, 'the profile no longer carries a picture');
    assert.equal(object['name'], ADA, 'and is called by the username again');
  });

  it('tells nobody about a setting that is the site’s own business', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    const token = csrfField(await (await agent.get('/admin/settings')).text());
    assert.ok(token !== undefined, 'the settings screen carried a CSRF token');

    const response = await agent.post('/admin/settings', {
      csrf_token: token,
      title: 'Renamed',
      tagline: 'A file-first CMS',
      base_url: BASE_URL,
      timezone: 'Europe/London',
      language: 'en',
      author: ADA,
    });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();

    // decision-14: the site is not an actor any more, so nothing on the
    // settings screen is anybody's profile.
    assert.equal(delivered('Update').length, 0);
  });
});

describe('a cited page in a delivered note (TASK-262)', () => {
  const GIF = `${REMOTE_ORIGIN}/gifs/no-nope/`;
  const UNFETCHED = `${REMOTE_ORIGIN}/gifs/never-read/`;
  const DESCRIBED = [
    '---',
    'draft: true',
    "date: '2026-01-01T00:00:00Z'",
    'permalink: /2026/01/described/',
    `bookmark-of: ${JSON.stringify({ url: GIF, name: 'No No No GIF' })}`,
    '---',
    '',
  ].join('\n');

  async function bookmark(target: string): Promise<Site & { agent: Browser }> {
    const published = await site({ files: { 'posts/2026-01-01-described.md': DESCRIBED } });
    const agent = signedInAs(published.cms, ADA);
    const response = await publishNewPost(agent, {
      title: '',
      slug: 'cited',
      body: '',
      'bookmark-of': target,
    });
    assert.equal(response.status, 303, await response.text());
    await published.cms.delivery.settled();
    return { ...published, agent };
  }

  it('names the page by its stored title in the Create and the Update', async () => {
    const { cms, agent } = await bookmark(GIF);
    const line = `<p>Bookmarked <a href="${GIF}">No No No GIF</a></p>\n`;

    assert.equal(contentOf(delivered('Create')[0]), line);

    deliveries.length = 0;
    const response = await submitEditor(agent, '/admin/posts/cited', {
      'bookmark-of': GIF,
      body: 'Worth a look.',
    });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();

    assert.equal(contentOf(delivered('Update')[0]), `${line}<p>Worth a look.</p>\n`);
  });

  it('uses the host form in the Create when nothing was fetched', async () => {
    await bookmark(UNFETCHED);

    assert.equal(
      contentOf(delivered('Create')[0]),
      `<p>Bookmarked <a href="${UNFETCHED}">a page on remote.example</a></p>\n`,
    );
  });
});

function describing(fields: Record<string, string>): Record<string, string> {
  return {
    'posts/2026-01-01-described.md': [
      '---',
      'draft: true',
      "date: '2026-01-01T00:00:00Z'",
      'permalink: /2026/01/described/',
      `bookmark-of: ${JSON.stringify({ url: SLOW_PAGE, ...fields })}`,
      '---',
      '',
    ].join('\n'),
  };
}

const line = (name: string): string =>
  `<p>Bookmarked <a href="${SLOW_PAGE}">${name}</a></p>\n<p>Worth keeping</p>`;
const GIVE_UP_MS = 20;

function holdSlowPage(): () => void {
  let open = (): void => undefined;
  slowPage = new Promise<void>((resolve) => {
    open = resolve;
  });
  return open;
}

function holdInboxes(): () => void {
  let open = (): void => undefined;
  inboxes = new Promise<void>((resolve) => {
    open = resolve;
  });
  return open;
}

async function bookmarkSlowPage(agent: Browser): Promise<void> {
  const response = await publishNewPost(agent, {
    title: 'Worth keeping',
    slug: 'cited',
    body: '',
    'bookmark-of': SLOW_PAGE,
  });
  assert.equal(response.status, 303, await response.text());
}

async function storeContext(cms: Cms, open: () => void): Promise<void> {
  open();
  await cms.replyContexts.settled();
  await cms.delivery.settled();
}

describe('a new post citing a page still being read', () => {
  it('waits for the read, and names the page in the Create with no Update after', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    const open = holdSlowPage();
    await bookmarkSlowPage(agent);
    await storeContext(cms, open);

    const creates = delivered('Create');
    assert.equal(creates.length, 1, `saw ${JSON.stringify(deliveries)}`);
    assert.equal(contentOf(creates[0]), line('A slow page'));
    assert.deepEqual(delivered('Update'), [], `saw ${JSON.stringify(deliveries)}`);
  });

  it('sends the Create with the host form when the page cannot be read', async (t) => {
    t.mock.method(console, 'warn', () => undefined);
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    const missing = `${REMOTE_ORIGIN}/blog/gone/`;
    const response = await publishNewPost(agent, {
      title: 'Worth keeping',
      slug: 'cited',
      body: '',
      'bookmark-of': missing,
    });
    assert.equal(response.status, 303, await response.text());
    await cms.replyContexts.settled();
    await cms.delivery.settled();

    assert.equal(
      contentOf(delivered('Create')[0]),
      `<p>Bookmarked <a href="${missing}">a page on remote.example</a></p>\n<p>Worth keeping</p>`,
    );
  });

  it('gives up on a page that has not answered by the time the wait runs out', async () => {
    const { cms } = await site({ citedReadWaitMs: GIVE_UP_MS });
    const agent = signedInAs(cms, ADA);
    const open = holdSlowPage();
    await bookmarkSlowPage(agent);
    await cms.delivery.settled();

    assert.equal(contentOf(delivered('Create')[0]), line('a page on remote.example'));
    await storeContext(cms, open);
  });

  it('does not wait for a page another post already describes', { timeout: 10_000 }, async () => {
    const { cms } = await site({ files: describing({ name: 'A stored name' }) });
    const agent = signedInAs(cms, ADA);
    const open = holdSlowPage();
    await bookmarkSlowPage(agent);
    await cms.delivery.settled();

    assert.equal(contentOf(delivered('Create')[0]), line('A stored name'));
    await storeContext(cms, open);
  });

  it(
    'does not hold a post citing nothing behind another post’s read',
    { timeout: 10_000 },
    async () => {
      const { cms } = await site();
      const agent = signedInAs(cms, ADA);
      const open = holdSlowPage();
      const draft = await publishNewPost(agent, {
        title: 'Not yet',
        slug: 'cited',
        body: '',
        'bookmark-of': SLOW_PAGE,
        action: 'save-draft',
      });
      assert.equal(draft.status, 303, await draft.text());
      await publishNewPost(agent, { title: 'Plain', slug: 'plain', body: 'Nothing cited.' });
      await cms.delivery.settled();

      assert.equal(delivered('Create').length, 1, `saw ${JSON.stringify(deliveries)}`);
      await storeContext(cms, open);
    },
  );
});

describe('a cited page whose context is stored after the Create (TASK-263)', () => {
  it('sends an Update naming the page to the inbox the host-form Create went to (AC #1)', async () => {
    const { cms } = await site({ citedReadWaitMs: GIVE_UP_MS });
    const agent = signedInAs(cms, ADA);
    const open = holdSlowPage();
    await bookmarkSlowPage(agent);
    await cms.delivery.settled();
    const [create] = delivered('Create');
    assert.equal(contentOf(create), line('a page on remote.example'));

    deliveries.length = 0;
    await storeContext(cms, open);

    const updates = delivered('Update');
    assert.equal(updates.length, 1, `expected one Update, saw ${JSON.stringify(deliveries)}`);
    assert.equal(contentOf(updates[0]), line('A slow page'));
    assert.equal(updates[0]?.url, create?.url);
    const dated = (delivery: Delivery | undefined): number => {
      const object = delivery?.body['object'] as Record<string, unknown>;
      return Date.parse(String(object['updated'] ?? object['published']));
    };
    assert.ok(dated(updates[0]) > dated(create), 'dated after the Create, so a peer applies it');
    assert.deepEqual(
      deliveries.map((delivery) => delivery.url),
      [REMOTE_SHARED_INBOX],
      'once per shared inbox',
    );
  });

  it('sends nothing when the filled context changes nothing in the Note (AC #2)', async () => {
    const { cms, contentDir } = await site({ files: describing({ name: 'A slow page' }) });
    const agent = signedInAs(cms, ADA);
    await bookmarkSlowPage(agent);
    await cms.delivery.settled();
    assert.equal(contentOf(delivered('Create')[0]), line('A slow page'));

    deliveries.length = 0;
    const [file] = (await readdir(path.join(contentDir, 'posts'))).filter((name) =>
      name.endsWith('-cited.md'),
    );
    const filled = await fillCitation({
      contentDir,
      store: cms.store,
      path: `posts/${String(file)}`,
      url: SLOW_PAGE,
      fill: (value) => ({ ...(value as Record<string, unknown>), text: 'Words no Note shows.' }),
    });
    assert.ok(filled !== undefined, 'the post was filled');
    cms.delivery.citedPageFilled(filled.previous, filled.next);
    await cms.delivery.settled();

    assert.deepEqual(delivered('Update'), [], `saw ${JSON.stringify(deliveries)}`);
  });

  it('sends nothing to a post whose Create was built after the context landed (AC #2)', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    const openPage = holdSlowPage();
    const openInboxes = holdInboxes();

    await publishNewPost(agent);
    await bookmarkSlowPage(agent);
    openPage();
    await cms.replyContexts.settled();
    openInboxes();
    await cms.delivery.settled();

    const cited = delivered('Create').find((delivery) => contentOf(delivery).includes(SLOW_PAGE));
    assert.equal(contentOf(cited), line('A slow page'));
    assert.deepEqual(delivered('Update'), [], `saw ${JSON.stringify(deliveries)}`);
  });

  it('sends nothing to a post its followers were never sent', async () => {
    const open = holdSlowPage();
    const { cms } = await site({
      account: true,
      files: {
        'posts/kept.md': `---
title: Kept before federation
date: 2026-03-04T10:00:00.000Z
permalink: /2026/03/kept/
author: ${ADA}
bookmark-of: ${SLOW_PAGE}
---
`,
      },
    });

    await storeContext(cms, open);

    assert.equal(
      cms.replyContexts.known(SLOW_PAGE, await cms.settings.values(SITE))?.name,
      'A slow page',
    );
    assert.deepEqual(deliveries, [], `saw ${JSON.stringify(deliveries)}`);
  });

  for (const [hidden, changes] of [
    ['a draft', { action: 'save-draft' }],
    ['a trashed post', { action: 'trash', return: '' }],
    ['a post of unrecognised visibility', { visibility: 'private' }],
    ['a post re-dated into the future', { date: '2999-01-01T00:00:00.000Z' }],
  ] as const) {
    it(`sends nothing to ${hidden} (AC #3)`, async () => {
      const { cms } = await site({ citedReadWaitMs: GIVE_UP_MS });
      const agent = signedInAs(cms, ADA);
      const open = holdSlowPage();
      await bookmarkSlowPage(agent);
      await cms.delivery.settled();
      const response = await submitEditor(agent, '/admin/posts/cited', {
        'bookmark-of': SLOW_PAGE,
        ...changes,
      });
      assert.equal(response.status, 303, await response.text());
      await cms.delivery.settled();
      assert.equal(delivered('Delete').length, 1, 'the post was withdrawn');

      deliveries.length = 0;
      await storeContext(cms, open);

      assert.deepEqual(deliveries, [], `saw ${JSON.stringify(deliveries)}`);
    });
  }
});

describe('a cited page stored on a site with no accounts (TASK-311 AC #1)', () => {
  it('reports no delivery failure for the announced reply that cites it', async (t) => {
    const warn = t.mock.method(console, 'warn', () => undefined);
    const { cms } = await site({
      files: {
        'posts/imported-reply.md': `---
title: An imported reply
date: 2020-05-01T10:00:00.000Z
permalink: /2020/05/imported-reply/
migrated: true
in-reply-to: ${PLAIN_PAGE}
activitypub:
  published: 2020-05-01T10:00:00.000Z
---
Agreed.
`,
      },
    });

    await cms.replyContexts.settled();
    await cms.delivery.settled();

    assert.equal(
      cms.replyContexts.known(PLAIN_PAGE, await cms.settings.values(SITE))?.name,
      'A page',
      'the context was stored',
    );
    assert.deepEqual(
      warn.mock.calls.map((call) => String(call.arguments[0])),
      [],
    );
    assert.deepEqual(deliveries, []);
  });
});

describe('a published post on a site with no accounts (TASK-312)', () => {
  const POST_FILE = 'posts/2026-03-04-watched.md';

  async function noAccounts(): Promise<Site> {
    return await site({ files: { [POST_FILE]: publishedPost('Nobody can send this.') } });
  }

  it('is not stamped as announced, and no delivery fails, when it appears or changes', async (t) => {
    const warn = t.mock.method(console, 'warn', () => undefined);
    const { cms, contentDir } = await noAccounts();
    const post = cms.store.getByPath(POST_FILE);
    assert.ok(post !== undefined);

    const change = { type: 'created', path: POST_FILE, origin: 'watch' } as const;
    await cms.delivery.handle({ ...change, previous: undefined, next: post });
    await cms.delivery.handle({ ...change, type: 'updated', previous: post, next: post });
    await cms.delivery.settled();

    const file = await readFile(path.join(contentDir, POST_FILE), 'utf8');
    assert.doesNotMatch(file, /activitypub/);
    assert.deepEqual(
      warn.mock.calls.map((call) => String(call.arguments[0])),
      [],
    );
  });

  it('is not stamped by a resend, which says why it cannot send', async () => {
    const { cms, contentDir } = await noAccounts();

    await assert.rejects(cms.delivery.resend(pathOf(cms, 'watched')), /the site has no accounts/);

    const file = await readFile(path.join(contentDir, POST_FILE), 'utf8');
    assert.doesNotMatch(file, /activitypub/);
  });
});

describe('a post that mentions a fediverse handle (TASK-194)', () => {
  const PUBLIC = 'https://www.w3.org/ns/activitystreams#Public';
  const FOLLOWERS = `${BASE_URL}/author/${ADA}/followers/`;
  const BODY = 'Thanks @erin@remote.example, and @ghost@remote.example too.';

  async function mention(): Promise<Site & { agent: Browser }> {
    const published = await site();
    const agent = signedInAs(published.cms, ADA);
    webfingerLookups.length = 0;
    const response = await publishNewPost(agent, { title: '', slug: 'thanks', body: BODY });
    assert.equal(response.status, 303, await response.text());
    await published.cms.delivery.settled();
    return { ...published, agent };
  }

  function objectOf(delivery: Delivery): Record<string, unknown> {
    return delivery.body['object'] as Record<string, unknown>;
  }

  function list(value: unknown): unknown[] {
    return value === undefined ? [] : [value].flat();
  }

  it('links a handle WebFinger resolves to the profile, as an h-card, and leaves the other as text (AC #2, #4)', async () => {
    const { cms } = await mention();

    const html = cms.store.getByPath('posts/2026-03-04-thanks.md')?.html ?? '';
    assert.equal(
      html,
      `<p>Thanks <a class="u-category h-card" href="${ERIN_PROFILE}">@erin@remote.example</a>, and @ghost@remote.example too.</p>\n`,
    );
    const page = await (await cms.app.request(`${BASE_URL}/2026/03/thanks/`)).text();
    assert.match(
      page,
      /<a class="u-category h-card" href="https:\/\/remote\.example\/@erin">@erin@remote\.example<\/a>/,
    );
  });

  it('carries a Mention of the resolved account, with it in cc, and none for the other (AC #3)', async () => {
    await mention();

    const create = delivered('Create').find((one) => one.url === REMOTE_SHARED_INBOX);
    assert.ok(create !== undefined, `saw ${JSON.stringify(deliveries.map((one) => one.url))}`);
    const note = objectOf(create);
    assert.deepEqual(
      list(note['tag']).filter((tag) => (tag as Record<string, unknown>)['type'] === 'Mention'),
      [{ type: 'Mention', href: ERIN_ACTOR, name: '@erin@remote.example' }],
    );
    assert.equal(note['to'], PUBLIC);
    assert.deepEqual(list(note['cc']).sort(), [ERIN_ACTOR, FOLLOWERS].sort());
    assert.deepEqual(list(create.body['cc']).sort(), [ERIN_ACTOR, FOLLOWERS].sort());
  });

  it('delivers the Create to the mentioned account’s inbox as well as the followers’ (AC #3)', async () => {
    await mention();

    assert.deepEqual(
      delivered('Create')
        .map((one) => one.url)
        .sort(),
      [ERIN_INBOX, REMOTE_SHARED_INBOX].sort(),
    );
  });

  it('does not take a handle whose WebFinger names an account on another host', async () => {
    const { cms, contentDir } = await site();
    const response = await publishNewPost(signedInAs(cms, ADA), {
      title: '',
      slug: 'thanks',
      body: 'Thanks @mallory@stranger.example.',
    });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();

    assert.equal(handleDirectory(contentDir)('mallory@stranger.example'), undefined);
    const create = delivered('Create').find((one) => one.url === REMOTE_SHARED_INBOX);
    assert.ok(create !== undefined);
    assert.deepEqual(
      list(objectOf(create)['tag']).filter(
        (tag) => (tag as Record<string, unknown>)['type'] === 'Mention',
      ),
      [],
    );
    assert.deepEqual(
      delivered('Create').map((one) => one.url),
      [REMOTE_SHARED_INBOX],
    );
  });

  it('takes a handle on another host when the account’s own host names it', async () => {
    const { cms, contentDir } = await site();
    const response = await publishNewPost(signedInAs(cms, ADA), {
      title: '',
      slug: 'thanks',
      body: 'Thanks @frank@stranger.example.',
    });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();

    assert.equal(handleDirectory(contentDir)('frank@stranger.example')?.actor, FRANK_ACTOR);
    assert.deepEqual(
      delivered('Create')
        .map((one) => one.url)
        .sort(),
      [FRANK_INBOX, REMOTE_SHARED_INBOX].sort(),
    );
  });

  it('asks WebFinger once per handle, and not again for one it already knows', async () => {
    const { agent, cms } = await mention();
    assert.deepEqual(webfingerLookups.toSorted(), [
      'acct:erin@remote.example',
      'acct:ghost@remote.example',
    ]);

    webfingerLookups.length = 0;
    const response = await submitEditor(agent, '/admin/posts/thanks', {
      body: `${BODY} Edited.`,
    });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();
    assert.deepEqual(webfingerLookups, ['acct:ghost@remote.example']);
  });
});

describe('an Update or a Delete of a post whose audience has narrowed', () => {
  function inboxesOf(type: string): string[] {
    return delivered(type)
      .map((one) => one.url)
      .sort();
  }

  it('reaches an accepted relay that got the public Create once the post is unlisted, then drafted', async () => {
    const { cms } = await site();
    await cms.relays.settled();
    cms.admin.putRelay({
      inboxId: RELAY_INBOX,
      actorId: RELAY_ACTOR,
      state: 'accepted',
      reason: null,
      followId: `${ACTOR_URL}#relay-follow/1`,
    });
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent);
    await cms.delivery.settled();
    assert.deepEqual(inboxesOf('Create'), [RELAY_INBOX, REMOTE_SHARED_INBOX].sort());

    await submitEditor(agent, '/admin/posts/hello-world', { visibility: 'unlisted' });
    await cms.delivery.settled();
    await submitEditor(agent, '/admin/posts/hello-world', { action: 'save-draft' });
    await cms.delivery.settled();

    assert.deepEqual(
      { update: inboxesOf('Update'), delete: inboxesOf('Delete') },
      {
        update: [RELAY_INBOX, REMOTE_SHARED_INBOX].sort(),
        delete: [RELAY_INBOX, REMOTE_SHARED_INBOX].sort(),
      },
    );
  });

  it('reaches an account mentioned in an earlier version after the mention was edited out', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent, {
      title: '',
      slug: 'thanks',
      body: 'Thanks @erin@remote.example.',
    });
    await cms.delivery.settled();
    assert.deepEqual(inboxesOf('Create'), [ERIN_INBOX, REMOTE_SHARED_INBOX].sort());

    await submitEditor(agent, '/admin/posts/thanks', { body: 'Thanks, everyone.' });
    await cms.delivery.settled();
    await submitEditor(agent, '/admin/posts/thanks', { action: 'save-draft' });
    await cms.delivery.settled();

    assert.deepEqual(
      { update: inboxesOf('Update'), delete: inboxesOf('Delete') },
      {
        update: [ERIN_INBOX, REMOTE_SHARED_INBOX].sort(),
        delete: [ERIN_INBOX, REMOTE_SHARED_INBOX].sort(),
      },
    );
  });

  it('records the earlier recipient in the delivery log like any other', async () => {
    const { cms } = await site();
    const agent = signedInAs(cms, ADA);
    await publishNewPost(agent, {
      title: '',
      slug: 'thanks',
      body: 'Thanks @erin@remote.example.',
    });
    await cms.delivery.settled();
    await submitEditor(agent, '/admin/posts/thanks', { body: 'Thanks, everyone.' });
    await cms.delivery.settled();
    await submitEditor(agent, '/admin/posts/thanks', { action: 'save-draft' });
    await cms.delivery.settled();

    const deleteId = String(delivered('Delete')[0]?.body['id']);
    assert.deepEqual(
      cms.admin
        .listDeliveries(deleteId)
        .map((row) => [row.actorId, row.inboxId, row.status])
        .sort(),
      [
        [ERIN_ACTOR, ERIN_INBOX, 'sent'],
        [REMOTE_ACTOR, REMOTE_SHARED_INBOX, 'sent'],
      ].sort(),
    );
  });
});

describe('a reply from the thread to a fediverse reply (TASK-300 AC #5)', () => {
  it('federates in reply to the note by its id, addressed to its author', async () => {
    const post = `---
title: On watching files
date: 2026-03-04T10:00:00.000Z
permalink: /2026/03/watched/
comments: true
---

Words.
`;
    const { cms } = await site({ files: { 'posts/2026-03-04-watched.md': post } });
    const agent = signedInAs(cms, ADA);
    cms.admin.logInboxActivity({
      activityId: `${STATUS_ID}/activity`,
      activityType: 'Create',
      actorId: CAROL_ACTOR,
      objectId: STATUS_ID,
      json: JSON.stringify({
        '@context': 'https://www.w3.org/ns/activitystreams',
        id: `${STATUS_ID}/activity`,
        type: 'Create',
        actor: CAROL_ACTOR,
        object: {
          id: STATUS_ID,
          type: 'Note',
          attributedTo: CAROL_ACTOR,
          content: '<p>Something worth answering.</p>',
          inReplyTo: `${BASE_URL}/2026/03/watched/`,
        },
      }),
    });

    const html = await (await agent.get('/2026/03/watched/')).text();
    const token = new RegExp('name="csrf_token" value="([^"]+)"').exec(html)?.[1];
    assert.ok(token !== undefined, 'the thread offers the signed-in form');
    deliveries.length = 0;
    const response = await agent.post('/_geekity/comments', {
      post: 'watched',
      body: 'Answering Carol from the thread.',
      in_reply_to: createHash('sha256').update(STATUS_ID).digest('hex').slice(0, 16),
      csrf_token: token,
    });
    assert.equal(response.status, 303, await response.text());
    await cms.delivery.settled();

    const toCarol = delivered('Create').find((one) => one.url === CAROL_INBOX);
    assert.ok(toCarol !== undefined, JSON.stringify(deliveries.map((one) => one.url)));
    const note = toCarol.body['object'] as Record<string, unknown>;
    assert.equal(note['inReplyTo'], STATUS_ID);
    assert.ok([note['to'], note['cc']].flat().includes(CAROL_ACTOR), 'addressed to Carol');
    assert.match(String(note['content']), /Answering Carol from the thread\./);
  });
});
