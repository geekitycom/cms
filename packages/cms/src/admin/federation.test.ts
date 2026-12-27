import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { writeUsers } from './__testing__/users.ts';
import { csrfField, FIRST_ADMIN, sandbox, signedIn, signIn } from './__testing__/harness.ts';
import type { Browser } from './__testing__/harness.ts';
import type { Cms } from '../index.ts';
import { appendInboxActivity } from '../federation/records.ts';
import { RESEND_JOB } from '../federation/resend-job.ts';
import { RETRY_DELIVERIES_JOB } from '../federation/retry-job.ts';
import { createFileRecords } from '../jobs/file-records.ts';
import type { JobState } from '../jobs/types.ts';
import { flashes } from './__testing__/flash.ts';
import type { FederationRecords } from '../federation/records.ts';
import { openContentStore } from '../content/index.ts';
import type { ContentStore } from '../content/store.ts';
import { parseDocument } from '../content/parser.ts';
import { followerRow, localPosts } from './federation.ts';
import { avatarHref } from '../avatars/avatars.ts';

/** The site under test. Its origin is what an ActivityStreams id is built on. */
const BASE_URL = 'https://blog.example';

/** The account the setup form creates, and so the site's one actor. */
const ADA = 'ada';
const ACTOR_URL = `${BASE_URL}/author/${ADA}/`;

/** A post's ActivityStreams id is its permalink (decision-13). */
const HELLO_WORLD = `${BASE_URL}/2026/03/hello-world/`;

/** The peer whose likes, boosts and replies the screen shows. */
const REMOTE_ORIGIN = 'https://remote.example';
const REMOTE_ACTOR = `${REMOTE_ORIGIN}/users/ada`;
const REMOTE_INBOX = `${REMOTE_ACTOR}/inbox`;

/** Every POST the site made to the make-believe peer while a test ran. */
const deliveries: { url: string; body: Record<string, unknown> }[] = [];

let restoreFetch: () => void;

before(() => {
  restoreFetch = routeRemoteHost();
});

after(() => {
  restoreFetch();
});

const box = sandbox();
after(() => box.cleanup());

/**
 * Route the peer through memory: a POST to its inbox is recorded rather than
 * sent, and its actor document is served from here. Every other host reaches
 * the real `fetch`, which is what a JSON-LD context Fedify has not cached
 * needs.
 */
function routeRemoteHost(): () => void {
  const original = globalThis.fetch;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href);
    if (url.origin !== REMOTE_ORIGIN) return await original(input, init);

    const request = new Request(input, init);
    if (request.method === 'POST') {
      deliveries.push({
        url: request.url,
        body: (await request.json()) as Record<string, unknown>,
      });
      return new Response('', { status: 202 });
    }
    return new Response(
      JSON.stringify({
        '@context': 'https://www.w3.org/ns/activitystreams',
        id: REMOTE_ACTOR,
        type: 'Person',
        preferredUsername: 'ada',
        name: 'Ada Lovelace',
        inbox: REMOTE_INBOX,
      }),
      { headers: { 'content-type': 'application/activity+json' } },
    );
  }) as typeof fetch;

  return () => {
    globalThis.fetch = original;
  };
}

/**
 * A site whose posts have ids a test can write out by hand, with no queue —
 * so a delivery has already happened by the time `settled()` resolves — and
 * the private-address guard off, because the peer does not resolve.
 */
async function federatedSite(): Promise<Cms> {
  deliveries.length = 0;
  return await box.site({
    baseUrl: BASE_URL,
    federation: { queue: null, allowPrivateAddress: true },
  });
}

/** The federation screen's HTML. */
async function federationScreen(agent: Browser): Promise<string> {
  const response = await agent.get('/admin/federation');
  assert.equal(response.status, 200, 'the federation screen answered');
  return await response.text();
}

/** The federation screen's HTML and the CSRF token its forms carry. */
async function federationForm(agent: Browser): Promise<{ html: string; token: string }> {
  const html = await federationScreen(agent);
  const token = csrfField(html);
  assert.ok(token !== undefined, 'the federation screen carried a CSRF token');
  return { html, token };
}

const POST_FILE = 'posts/2026-03-04-hello-world.md';

/** Publish a post through the editor, which is what sets a delivery going. */
async function publishPost(agent: Browser, cms: Cms): Promise<void> {
  const token = csrfField(await (await agent.get('/admin/posts/new')).text());
  assert.ok(token !== undefined, 'the editor carried a CSRF token');

  const response = await agent.post('/admin/posts/new', {
    csrf_token: token,
    title: 'Hello, world',
    slug: 'hello-world',
    permalink: '',
    date: '2026-03-04T10:00:00.000Z',
    tags: '',
    description: '',
    body: 'The first post.',
    hash: '',
    action: 'publish',
  });
  assert.equal(response.status, 303, 'the post was published');
  await cms.delivery.settled();
}

/** Write one published post into the content directory and index it. */
async function writePost(cms: Cms, slug: string, title: string): Promise<void> {
  const file = path.join(cms.config.contentDir, 'posts', `2026-03-04-${slug}.md`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(
    file,
    `---\ntitle: ${title}\ndate: 2026-03-04T10:00:00.000Z\nauthor: ${ADA}\n---\n\nThe first post.\n`,
    'utf8',
  );
  await cms.sync();
}

/** One follower, with everything the screen has to show about them. */
function follow(cms: Cms, overrides: Record<string, unknown> = {}): void {
  cms.admin.putFollower({
    username: ADA,
    actorId: 'https://remote.example/users/ada',
    inboxId: 'https://remote.example/users/ada/inbox',
    sharedInboxId: 'https://remote.example/inbox',
    handle: '@ada@remote.example',
    name: 'Ada Lovelace',
    iconUrl: 'https://remote.example/avatars/ada.png',
    url: 'https://remote.example/@ada',
    followedAt: '2026-03-04T10:00:00.000Z',
    ...overrides,
  } as Parameters<Cms['admin']['putFollower']>[0]);
}

describe('the follower list', () => {
  it('shows a follower’s name, handle, avatar, profile and follow date (AC #1)', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    follow(cms);

    const html = await federationScreen(agent);

    assert.match(html, /Ada Lovelace/, 'the display name is there');
    assert.match(html, /@ada@remote\.example/, 'the handle is there');
    assert.match(html, /2026/, 'the follow date is there');
    assert.match(html, /https:\/\/remote\.example\/@ada/, 'the profile is linked');
    assert.ok(
      html.includes(avatarHref('https://remote.example/avatars/ada.png')),
      'the avatar is shown',
    );
  });

  it('shows a follower’s avatar from the site’s own avatar cache, under the admin CSP', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    follow(cms);

    const response = await agent.get('/admin/federation');
    const html = await response.text();

    assert.ok(
      html.includes(`src="${avatarHref('https://remote.example/avatars/ada.png')}"`),
      'the avatar is the same-origin cache URL',
    );
    const remote = [...html.matchAll(/<img[^>]*src="(https?:[^"]*)"/g)].map((match) => match[1]);
    assert.deepEqual(remote, [], 'no follower avatar is hotlinked');
    assert.match(
      response.headers.get('content-security-policy') ?? '',
      /(^|; )img-src 'self' data:(;|$)/,
      'the CSP still allows only same-origin and data: images',
    );
  });

  it('draws the placeholder circle for a follower with no avatar', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    follow(cms, { iconUrl: null });

    const html = await federationScreen(agent);
    const table = html.slice(html.indexOf('Followers of'));

    assert.match(table, /avatar-placeholder/, 'the placeholder circle is there');
    assert.doesNotMatch(table, /<img\b/, 'and no image');
  });

  it('falls back to the actor id when the actor published no name or handle', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    follow(cms, { handle: null, name: null, iconUrl: null, url: null });

    const html = await federationScreen(agent);

    assert.match(html, /https:\/\/remote\.example\/users\/ada/, 'the id stands in for both');
  });

  it('says so when nobody follows the site yet', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);

    assert.match(await federationScreen(agent), /Nobody follows/);
  });
});

describe('the actor panels', () => {
  it('shows one actor per user, with the handle, the id and the follower count', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    follow(cms);

    const html = await federationScreen(agent);

    assert.match(html, /@ada@blog\.example/, 'the handle is the username and the host');
    assert.match(html, new RegExp(ACTOR_URL.replaceAll('/', '\\/')), 'the actor id is shown');
    assert.match(html, /Followers[\s\S]{0,120}>1</, 'the follower count is shown');
  });

  it('shows the user’s avatar beside them, and a placeholder without one (AC #5)', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);

    assert.match(
      await federationScreen(agent),
      /admin-avatar-blank|avatar-placeholder/,
      'a user with no avatar gets the placeholder',
    );

    const token = csrfField(await (await agent.get('/admin/users')).text());
    assert.ok(token !== undefined);
    await agent.post('/admin/users/profile', {
      csrf_token: token,
      user_id: '1',
      display_name: 'Ada Lovelace',
      bio: '',
      avatar: '/uploads/2026/09/me.png',
      links: '',
    });

    assert.match(
      await federationScreen(agent),
      new RegExp(`<img\\b[^>]*src="${BASE_URL}/uploads/2026/09/me\\.png"`),
      'and the avatar itself once there is one',
    );
  });

  it('shows a stored actor id as the id, because that is what a peer gets', async () => {
    const stored = `${BASE_URL}/?author=2`;
    const dataDir = await box.dir('geekity-fed-admin-data-');
    writeUsers(dataDir, [{ username: ADA, password: FIRST_ADMIN.password, actorId: stored }]);
    deliveries.length = 0;
    const cms = await box.open({
      contentDir: await box.dir('geekity-fed-admin-content-'),
      dataDir,
      baseUrl: BASE_URL,
      federation: { queue: null, allowPrivateAddress: true },
    });
    const agent = await signIn(cms);

    const html = await federationScreen(agent);

    assert.match(
      html,
      /<dt>Actor<\/dt>[\s\S]{0,120}https:\/\/blog\.example\/\?author=2/,
      'the Actor row is the id a follower holds, not the dispatcher path',
    );
    assert.match(
      html,
      new RegExp(`<dt>Profile</dt>[\\s\\S]{0,120}${ACTOR_URL.replaceAll('/', '\\/')}`),
      'and the archive is still where a person is sent',
    );
  });

  it('names the user each announced post was announced by', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    follow(cms, { sharedInboxId: null, inboxId: REMOTE_INBOX });
    await publishPost(agent, cms);

    const html = await federationScreen(agent);
    assert.match(html, /Announced by/, 'the delivery table has a column for it');
    assert.match(html, /<td>@ada<\/td>/, 'and the row says whose post it was');
  });
});

describe('an actor update in the delivery log', () => {
  it('is not shown as a post, because it is not about one', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    follow(cms, { sharedInboxId: null, inboxId: REMOTE_INBOX });

    const token = csrfField(await (await agent.get('/admin/users')).text());
    assert.ok(token !== undefined);
    await agent.post('/admin/users/profile', {
      csrf_token: token,
      user_id: '1',
      display_name: 'Ada Lovelace',
      bio: '',
      avatar: '',
      links: '',
    });
    await cms.delivery.settled();

    const recorded = cms.admin.lastDeliveryToObject(ACTOR_URL);
    assert.equal(recorded?.activityType, 'Update', 'the actor update was recorded');
    assert.equal(recorded?.slug, null, 'against no post');

    const html = await federationScreen(agent);
    assert.match(html, /No post has been announced/, 'the delivery table is still about posts');
    assert.doesNotMatch(html, /author\/ada\/#update/, 'and the actor update is not a row in it');
  });
});

describe('recent inbox activity', () => {
  it('lists likes, boosts and replies with links to the remote objects (AC #2)', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    await writePost(cms, 'hello-world', 'Hello, world');
    logLike(cms);
    logAnnounce(cms);
    logReply(cms);

    const html = await federationScreen(agent);

    assert.match(html, /liked/, 'a Like reads as a like');
    assert.match(html, /boosted/, 'an Announce reads as a boost');
    assert.match(html, /replied/, 'a Create of a Note reads as a reply');

    assert.match(html, /https:\/\/remote\.example\/likes\/1/, 'the Like links to the activity');
    assert.match(
      html,
      /https:\/\/remote\.example\/users\/ada\/statuses\/8\/activity/,
      'the Announce links to the activity',
    );
    assert.match(html, /https:\/\/remote\.example\/@ada\/9/, 'the reply links to the note itself');
    assert.match(html, new RegExp(REMOTE_ACTOR.replaceAll('.', '\\.')), 'the actor is linked');

    // Every one of the three was about the same post, so the row says which.
    const mentions = html.match(/Hello, world/g) ?? [];
    assert.equal(mentions.length, 3, 'each row names the post it was about');
    assert.match(html, /\/admin\/posts\/hello-world/, 'and links to its editor');
  });

  it('leaves out the follow traffic, which the follower list already shows', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    cms.admin.logInboxActivity({
      activityId: 'https://remote.example/follows/1',
      activityType: 'Follow',
      actorId: REMOTE_ACTOR,
      objectId: ACTOR_URL,
      json: '{}',
    });

    const html = await federationScreen(agent);

    assert.doesNotMatch(html, /remote\.example\/follows\/1/, 'a Follow is not an interaction');
    assert.match(html, /Nothing has arrived/, 'and the list reads as empty');
  });

  it('marks a reply the site read from a replies collection as fetched, and where from (TASK-334)', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    await writePost(cms, 'hello-world', 'Hello, world');
    logReply(cms);
    await appendInboxActivity(recordsOf(cms), JSON.stringify(answerCreate(ANSWER_FETCHED)), {
      fetched: true,
    });

    const html = await federationScreen(agent);
    const fetched = rowAbout(html, ANSWER_URL);
    assert.match(fetched, />fetched</, 'the read reply is labelled fetched');
    assert.doesNotMatch(fetched, />delivered</, 'and not delivered');
    assert.match(
      fetched,
      new RegExp(`href="${REPLY_NOTE.replaceAll('.', '\\.')}"[^>]*>from the replies to`),
      'it links the note whose replies it was read from',
    );
    assert.match(fetched, /in the thread on <a[^>]*>Hello, world</, 'it names the thread it is in');
    assert.doesNotMatch(fetched, /something of ours/, 'rather than a post it does not answer');

    const delivered = rowAbout(html, 'https://remote.example/@ada/9');
    assert.match(delivered, />delivered</, 'the reply the inbox was sent is labelled delivered');
    assert.doesNotMatch(delivered, />fetched</, 'and not fetched');
  });

  it('says that a reply waits for review, and nothing of one that shows', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    await appendInboxActivity(recordsOf(cms), JSON.stringify(answerCreate(ANSWER_DELIVERED)));
    logReply(cms);

    const html = await federationScreen(agent);

    assert.match(rowAbout(html, ANSWER_URL), />waiting for review</);
    assert.doesNotMatch(rowAbout(html, 'https://remote.example/@ada/9'), />waiting for review</);
  });

  it('says that a post which quotes one of the site’s quoted it', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    await writePost(cms, 'hello-world', 'Hello, world');
    const { inReplyTo: about, ...note } = answerCreate(ANSWER_DELIVERED)['object'] as Record<
      string,
      unknown
    >;
    assert.ok(about !== undefined);
    await appendInboxActivity(
      recordsOf(cms),
      JSON.stringify({
        ...answerCreate(ANSWER_DELIVERED),
        object: { ...note, quote: HELLO_WORLD },
      }),
    );

    const row = rowAbout(await federationScreen(agent), ANSWER_URL);
    assert.match(row, /quoted/);
    assert.match(row, />Hello, world</);
    assert.match(row, />not shown: quote not approved</);
    assert.doesNotMatch(row, />waiting for review</);
  });

  it('says that a post which answers and quotes nothing here was posted', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    const { inReplyTo: about, ...note } = answerCreate(ANSWER_DELIVERED)['object'] as Record<
      string,
      unknown
    >;
    assert.ok(about !== undefined);
    await appendInboxActivity(
      recordsOf(cms),
      JSON.stringify({ ...answerCreate(ANSWER_DELIVERED), object: note }),
    );

    const row = rowAbout(await federationScreen(agent), ANSWER_URL);
    assert.match(row, />posted</);
    assert.doesNotMatch(row, /replied|quoted|something/);
  });

  it('says that a reply to a note the site does not know answers something elsewhere', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    await appendInboxActivity(recordsOf(cms), JSON.stringify(answerCreate(ANSWER_DELIVERED)));

    const row = rowAbout(await federationScreen(agent), ANSWER_URL);
    assert.match(row, /replied to<[\s\S]*something elsewhere/);
  });

  it('says that a like, a boost and a reply were taken back, and not one that stands', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    logLike(cms);
    logAnnounce(cms);
    logReply(cms);
    const takeBack = (type: string, id: string, actor: string) =>
      appendInboxActivity(
        recordsOf(cms),
        JSON.stringify({ id: `${id}#${type}`, type, actor, object: id }),
      );
    const taken = />taken back</;

    await takeBack('Undo', 'https://remote.example/likes/1', 'https://remote.example/users/grace');
    assert.doesNotMatch(await federationScreen(agent), taken);

    await takeBack('Undo', 'https://remote.example/likes/1', REMOTE_ACTOR);
    await takeBack('Delete', 'https://remote.example/users/ada/statuses/9', REMOTE_ACTOR);
    const html = await federationScreen(agent);
    assert.match(rowAbout(html, 'https://remote.example/likes/1'), taken);
    assert.match(rowAbout(html, 'https://remote.example/@ada/9'), taken);
    assert.doesNotMatch(rowAbout(html, 'https://remote.example/users/ada/statuses/8'), taken);
  });

  it('reads the address and the target of a reply that lists them', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    await writePost(cms, 'hello-world', 'Hello, world');
    const { object } = answerCreate(ANSWER_DELIVERED);
    await appendInboxActivity(
      recordsOf(cms),
      JSON.stringify({
        ...answerCreate(ANSWER_DELIVERED),
        object: {
          ...(object as object),
          url: [{ type: 'Link', href: ANSWER_URL }],
          inReplyTo: [HELLO_WORLD],
        },
      }),
    );

    assert.match(rowAbout(await federationScreen(agent), ANSWER_URL), />Hello, world</);
  });

  it('shows a delivered reply that replaced a fetched one as delivered (TASK-334)', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    await appendInboxActivity(recordsOf(cms), JSON.stringify(answerCreate(ANSWER_FETCHED)), {
      fetched: true,
    });
    await appendInboxActivity(recordsOf(cms), JSON.stringify(answerCreate(ANSWER_DELIVERED)));

    const html = await federationScreen(agent);
    const rows = html.split('<li>').filter((row) => row.includes(ANSWER_URL));
    assert.equal(rows.length, 1, 'the reply is listed once');
    assert.match(rows[0] ?? '', />delivered</, 'as delivered');
    assert.doesNotMatch(rows[0] ?? '', />fetched</, 'and no longer as fetched');
  });

  it('labels neither a like nor a boost, which only ever arrive delivered', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    logLike(cms);
    logAnnounce(cms);

    const html = await federationScreen(agent);
    assert.doesNotMatch(html, />delivered</, 'no delivered label');
    assert.doesNotMatch(html, />fetched</, 'no fetched label');
  });

  for (const type of ['Like', 'Announce', 'Create'] as const) {
    it(`lists a ${type} about an address on this site with an invalid escape`, async () => {
      const cms = await federatedSite();
      const agent = await signedIn(cms);
      const note = `${REMOTE_ORIGIN}/notes/1`;
      const about = `${BASE_URL}/2026/10/%E0%A4%A/`;
      cms.admin.logInboxActivity({
        activityId: `${REMOTE_ORIGIN}/activities/1`,
        activityType: type,
        actorId: REMOTE_ACTOR,
        objectId: type === 'Create' ? note : about,
        json: JSON.stringify({
          type,
          object: type === 'Create' ? { id: note, type: 'Note', inReplyTo: about } : about,
        }),
      });

      const row = rowAbout(await federationScreen(agent), REMOTE_ACTOR);

      assert.match(row, /something of ours/, 'the row names no post');
    });
  }

  for (const { name, note, link } of [
    {
      name: 'a url of another scheme by its id',
      note: { id: `${REMOTE_ORIGIN}/notes/1`, url: 'example-app:open' },
      link: `${REMOTE_ORIGIN}/notes/1`,
    },
    {
      name: 'neither a web url nor a web id to nothing',
      note: { id: 'example-app:note', url: 'example-app:open' },
      link: null,
    },
  ]) {
    it(`links a reply with ${name}`, async () => {
      const cms = await federatedSite();
      const agent = await signedIn(cms);
      cms.admin.logInboxActivity({
        activityId: `${REMOTE_ORIGIN}/activities/1`,
        activityType: 'Create',
        actorId: REMOTE_ACTOR,
        objectId: note.id,
        json: JSON.stringify({
          type: 'Create',
          object: { ...note, type: 'Note', inReplyTo: HELLO_WORLD },
        }),
      });

      const row = rowAbout(await federationScreen(agent), REMOTE_ACTOR);

      assert.match(row, /replied/);
      assert.deepEqual(
        [...row.matchAll(/href="([^"]*)"/g)].map(([, href]) => href),
        link === null ? [REMOTE_ACTOR] : [REMOTE_ACTOR, link],
      );
    });
  }
});

describe('per-post delivery status', () => {
  it('shows the last activity for a post and how it landed', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    follow(cms, { sharedInboxId: null, inboxId: REMOTE_INBOX });
    await publishPost(agent, cms);

    const html = await federationScreen(agent);

    assert.match(html, /Hello, world/, 'the post is named');
    assert.match(html, /\/admin\/posts\/hello-world/, 'and links to its editor');
    assert.match(html, /Create/, 'the last activity type is shown');
    assert.match(html, /<button type="submit"[^>]*>Resend<\/button>/, 'and it can be sent again');
  });

  it('leaves the resend-everything box to its own page and links to it', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    follow(cms, { sharedInboxId: null, inboxId: REMOTE_INBOX });
    await publishPost(agent, cms);

    const html = await federationScreen(agent);

    assert.doesNotMatch(html, /id="resend"/);
    assert.doesNotMatch(html, /Resend every announced post/);
    assert.match(html, /href="\/admin\/federation\/resend">Resend<\/a>/);
  });

  it('counts a delivery whose outcome was never seen apart from the sent ones', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    follow(cms, { sharedInboxId: null, inboxId: REMOTE_INBOX });
    await publishPost(agent, cms);
    const [sent] = cms.admin.searchDeliveries({}).items;
    assert.ok(sent !== undefined);
    cms.admin.recordDelivery({ ...sent, status: 'unknown' });

    const html = await federationScreen(agent);

    assert.match(html, /<td>0, 1 outcome unknown<\/td>/);
  });

  it('lists a post in the trash, which is a copy the followers still hold', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    follow(cms, { sharedInboxId: null, inboxId: REMOTE_INBOX });
    await publishPost(agent, cms);

    const token = csrfField(await (await agent.get('/admin/posts/hello-world')).text());
    assert.ok(token !== undefined);
    await agent.post('/admin/posts/hello-world', {
      csrf_token: token,
      action: 'trash',
      return: '',
    });
    await cms.delivery.settled();

    const html = await federationScreen(agent);
    assert.match(html, /Hello, world/, 'the post is still a row');
    assert.match(html, /In the trash/, 'and the row says where it is');
    assert.match(html, /Delete/, 'with the withdrawal it last sent');
  });

  it('says so when no post has been announced yet', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);

    assert.match(await federationScreen(agent), /No post has been announced/);
  });

  it('leaves out a post that has never been announced', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    await writePost(cms, 'never-announced', 'Never announced');

    const html = await federationScreen(agent);
    assert.doesNotMatch(html, /Never announced/, 'no follower holds a copy of it');
    assert.match(html, /No post has been announced/);
  });

  it('lists the posts with no outcomes when the database has been deleted (AC #4)', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    follow(cms, { sharedInboxId: null, inboxId: REMOTE_INBOX });
    await publishPost(agent, cms);
    assert.match(await federationScreen(agent), /Create <span\b/, 'the outcome was recorded first');

    const { contentDir, dataDir } = cms.config;
    await cms.close();
    for (const suffix of ['', '-wal', '-shm']) {
      await rm(path.join(dataDir, `geekity.db${suffix}`), { force: true });
    }

    const rebooted = await box.open({
      contentDir,
      dataDir,
      baseUrl: BASE_URL,
      federation: { queue: null, allowPrivateAddress: true },
    });
    const rebootedAgent = await signIn(rebooted);

    const html = await federationScreen(rebootedAgent);
    assert.match(html, /Hello, world/, 'the post is listed, because its file says it was sent');
    assert.match(html, /Nothing recorded/, 'with no outcome, because the cache is gone');
    assert.match(html, /<button type="submit"[^>]*>Resend<\/button>/, 'and it can be sent again');
  });
});

describe('failed deliveries', () => {
  async function failedPost(): Promise<{ cms: Cms; agent: Browser }> {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    follow(cms, { sharedInboxId: null, inboxId: REMOTE_INBOX });
    await publishPost(agent, cms);
    const [sent] = cms.admin.searchDeliveries({}).items;
    assert.ok(sent !== undefined);
    cms.admin.recordDelivery({ ...sent, status: 'failed', error: '502 Bad Gateway' });
    return { cms, agent };
  }

  it('lists each failure with its post, recipient, activity and error', async () => {
    const { agent } = await failedPost();

    const section = failuresSection(await federationScreen(agent));

    assert.match(section, /Hello, world/);
    assert.match(section, new RegExp(REMOTE_INBOX));
    assert.match(section, /Create/);
    assert.match(section, /502 Bad Gateway/);
    assert.match(section, /<button type="submit"[^>]*>Retry<\/button>/);
  });

  it('queues a retry of that post to that inbox, and the failure goes once it lands', async () => {
    const { cms, agent } = await failedPost();
    const { token } = await federationForm(agent);
    assert.match(
      failuresSection(await federationScreen(agent)),
      new RegExp(`name="path" value="${POST_FILE}"`),
      'the Retry form names the post by its file',
    );

    const response = await agent.post('/admin/federation/retry', {
      csrf_token: token,
      path: POST_FILE,
      inbox: REMOTE_INBOX,
    });

    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/admin/federation#failures');
    const queued = await cms.jobs.latest(RETRY_DELIVERIES_JOB.name);
    assert.equal(queued?.state, 'queued');
    assert.deepEqual(queued.payload, { path: POST_FILE, inbox: REMOTE_INBOX });

    await cms.jobs.run(queued.id);
    await cms.delivery.settled();
    assert.equal(deliveries.length, 2, 'the post went out again');
    assert.equal(deliveries[1]?.url, REMOTE_INBOX);

    const section = failuresSection(await federationScreen(agent));
    assert.doesNotMatch(section, /502 Bad Gateway/);
    assert.match(section, /Finished/, 'the retry run is shown');
  });

  it('names a relay subscription that failed, and says where to retry it and the profile', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    cms.admin.recordDelivery({
      activityId: 'https://blog.example/author/ada/#relay-follow/1',
      activityType: 'Follow',
      objectId: 'https://relay.example/actor',
      slug: null,
      actorId: 'https://relay.example/actor',
      inboxId: 'https://relay.example/inbox',
      status: 'failed',
      error: '502 Bad Gateway',
    });

    const section = failuresSection(await federationScreen(agent));

    assert.match(section, /A relay subscription/);
    assert.doesNotMatch(section, /<button type="submit"[^>]*>Retry<\/button>/);
    assert.match(section, /Relays panel/);
    assert.match(section, /the profile: its next change goes to every follower/);
  });

  it('says so when nothing has failed', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);

    assert.match(failuresSection(await federationScreen(agent)), /No delivery has failed/);
  });
});

function failuresSection(html: string): string {
  const match = /<section[^>]*id="failures"[\s\S]*?<\/section>/.exec(html);
  assert.ok(match, 'the federation screen has a failures section');
  return match[0].replace(/\s+/g, ' ');
}

async function resendScreen(agent: Browser): Promise<string> {
  const response = await agent.get('/admin/federation/resend');
  assert.equal(response.status, 200, 'the resend screen answered');
  return await response.text();
}

function resendSection(html: string): string {
  const match = /<section[^>]*id="resend"[\s\S]*?<\/section>/.exec(html);
  assert.ok(match, 'the federation screen has a resend section');
  return match[0].replace(/\s+/g, ' ');
}

async function recordResend(cms: Cms, state: JobState): Promise<void> {
  await createFileRecords(path.join(cms.config.dataDir, 'jobs.json')).create({
    id: `resend-${state.state}`,
    name: RESEND_JOB.name,
    payload: { paths: 'all', webmentions: false },
    queuedAt: '2026-10-14T09:00:00.000Z',
    ...state,
  });
}

describe('resending a post', () => {
  it('queues the resend and answers at once, then sends the post as it now reads (AC #1)', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    follow(cms, { sharedInboxId: null, inboxId: REMOTE_INBOX });
    await publishPost(agent, cms);

    assert.equal(deliveries.length, 1, 'publishing delivered once');
    const announced = deliveries[0]?.body['id'];

    const { token, html: screen } = await federationForm(agent);
    assert.match(
      screen,
      new RegExp(`name="path" value="${POST_FILE}"`),
      'the Resend form names the post by its file',
    );
    const response = await agent.post('/admin/federation/resend', {
      csrf_token: token,
      path: POST_FILE,
    });

    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/admin/federation/resend');
    const queued = await cms.jobs.latest(RESEND_JOB.name);
    assert.equal(queued?.state, 'queued', 'the request did not wait for the resend');
    assert.deepEqual(queued.payload, { paths: [POST_FILE], webmentions: true });
    assert.equal(deliveries.length, 1, 'nothing was sent inside the request');

    const html = await resendScreen(agent);
    assert.ok(
      flashes(html).some((flash) => flash.message.startsWith(`Queued a resend of ${POST_FILE}.`)),
    );
    assert.match(resendSection(html), />Queued</);

    const finished = await cms.jobs.run(queued.id);
    assert.equal(finished.state, 'finished');
    await cms.delivery.settled();
    assert.equal(deliveries.length, 2, 'the post went out a second time');
    assert.equal(deliveries[1]?.url, REMOTE_INBOX, 'to the follower’s inbox');
    assert.equal(deliveries[1]?.body['type'], 'Update', 'as an update of what they hold');
    assert.notEqual(deliveries[1]?.body['id'], announced, 'under an id they have not seen');

    assert.match(
      resendSection(await resendScreen(agent)),
      /hello-world\.md<\/code>: Update reached 1 of 1 inbox/,
    );
  });

  it('queues a resend of every announced post and answers at once (AC #2)', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    follow(cms, { sharedInboxId: null, inboxId: REMOTE_INBOX });
    await publishPost(agent, cms);

    const { token } = await federationForm(agent);
    assert.match(
      resendSection(await resendScreen(agent)),
      /action="\/admin\/federation\/resend-all"[\s\S]*Resend every announced post<\/button>/,
    );
    const response = await agent.post('/admin/federation/resend-all', { csrf_token: token });

    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/admin/federation/resend');
    const queued = await cms.jobs.latest(RESEND_JOB.name);
    assert.equal(queued?.state, 'queued');
    assert.deepEqual(queued.payload, { paths: 'all', webmentions: false });
    assert.equal(deliveries.length, 1, 'nothing was sent inside the request');

    const again = await agent.post('/admin/federation/resend-all', { csrf_token: token });
    assert.equal(again.status, 303);
    assert.equal(
      (await cms.jobs.latest(RESEND_JOB.name))?.id,
      queued.id,
      'no second job was queued',
    );
    assert.ok(
      flashes(await federationScreen(agent)).some((flash) =>
        /already queued or running/.test(flash.message),
      ),
    );

    await cms.jobs.run(queued.id);
    await cms.delivery.settled();
    assert.equal(deliveries.length, 2);
    assert.match(
      resendSection(await resendScreen(agent)),
      /Resent 1 post to 1 inbox: 1 reached\..*<details[^>]*>.*hello-world\.md<\/code>: Update reached 1 of 1 inbox/,
    );
  });

  it('shows a running resend with the posts sent out of the total (AC #3)', async () => {
    const cms = await federatedSite();
    await recordResend(cms, {
      state: 'running',
      attempt: 1,
      owner: 'elsewhere',
      startedAt: '2026-10-14T09:00:01.000Z',
      progress: { done: 2, total: 5 },
    });

    const section = resendSection(await resendScreen(await signedIn(cms)));

    assert.match(section, />Running</);
    assert.match(section, /Sent 2 of 5 posts/);
    assert.match(section, /<progress[^>]*value="2"[^>]*max="5"/);
    assert.doesNotMatch(section, /resend-all/, 'no second resend is offered while one runs');
  });

  it('shows per post what a finished resend reached, held and could not find (AC #3)', async () => {
    const cms = await federatedSite();
    await recordResend(cms, {
      state: 'finished',
      attempt: 1,
      finishedAt: '2026-10-14T09:00:02.000Z',
      result: {
        posts: [
          {
            path: 'posts/2026-03-04-hello-world.md',
            resent: true,
            activity: {
              activityType: 'Update',
              heldByDevMode: false,
              inboxes: 3,
              reached: 2,
              queued: 0,
              failed: 1,
            },
            webmentions: { pages: 2, told: 1, none: 1, failed: 0 },
          },
          {
            path: 'posts/2026-03-04-quiet.md',
            resent: true,
            activity: {
              activityType: 'Update',
              heldByDevMode: true,
              inboxes: 0,
              reached: 0,
              queued: 0,
              failed: 0,
            },
            webmentions: null,
          },
          { path: 'posts/2026-03-04-nothing-of-the-sort.md', resent: false },
        ],
      },
    });

    const section = resendSection(await resendScreen(await signedIn(cms)));

    assert.match(section, />Finished</);
    assert.match(section, /Resent 2 posts to 3 inboxes: 2 reached, <span[^>]*>1 failed<\/span>\./);
    assert.match(
      section,
      /hello-world\.md<\/code>: Update reached 2 of 3 inboxes, <span[^>]*>1 failed<\/span>\./,
    );
    assert.match(section, /Webmentions to 2 linked pages: 1 told, 1 take none, 0 failed/);
    assert.match(section, /quiet\.md<\/code>: dev mode held the Update, nothing was sent/);
    assert.match(section, /Nothing to resend: <code[^>]*>[^<]*nothing-of-the-sort\.md<\/code>/);
    assert.match(section, /Resend every announced post<\/button>/);
  });

  it('refuses a form that names no post, without queuing anything', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    const { token } = await federationForm(agent);

    const response = await agent.post('/admin/federation/resend', { csrf_token: token });

    assert.equal(response.status, 303);
    assert.match(await federationScreen(agent), /no post to send under that name/i);
    assert.equal(await cms.jobs.latest(RESEND_JOB.name), undefined, 'and nothing was queued');
  });
});

/** The reply `logReply` logs, whose `replies` collection the backfill reads. */
const REPLY_NOTE = 'https://remote.example/users/ada/statuses/9';

/** A reply to that reply, from somebody who addressed Ada and not the site. */
const ANSWER_NOTE = 'https://remote.example/users/grace/statuses/10';
const ANSWER_URL = 'https://remote.example/@grace/10';

/** The `Create` the backfill logs for the answer, under its synthetic id. */
const ANSWER_FETCHED = `${ANSWER_NOTE}#fetched`;

/** The `Create` that delivers the same answer. */
const ANSWER_DELIVERED = `${ANSWER_NOTE}/activity`;

/** The answer to `REPLY_NOTE` as a `Create` with the given id. */
function answerCreate(id: string): Record<string, unknown> {
  return {
    '@context': 'https://www.w3.org/ns/activitystreams',
    id,
    type: 'Create',
    actor: 'https://remote.example/users/grace',
    object: {
      id: ANSWER_NOTE,
      type: 'Note',
      url: ANSWER_URL,
      attributedTo: 'https://remote.example/users/grace',
      content: '<p>Agreed.</p>',
      inReplyTo: REPLY_NOTE,
      to: ['https://www.w3.org/ns/activitystreams#Public'],
    },
  };
}

function recordsOf(cms: Cms): FederationRecords {
  return { admin: cms.admin, contentDir: cms.config.contentDir, dataDir: cms.config.dataDir };
}

/** The one recent-activity row that links `url`. */
function rowAbout(html: string, url: string): string {
  const rows = html.split('<li>').filter((row) => row.includes(url));
  assert.equal(rows.length, 1, `one row links ${url}`);
  return (rows[0] ?? '').split('</li>')[0] ?? '';
}

/** A like of `hello-world`, exactly as the inbox would have logged it. */
function logLike(cms: Cms): void {
  cms.admin.logInboxActivity({
    activityId: 'https://remote.example/likes/1',
    activityType: 'Like',
    actorId: REMOTE_ACTOR,
    objectId: HELLO_WORLD,
    json: JSON.stringify({
      id: 'https://remote.example/likes/1',
      type: 'Like',
      actor: REMOTE_ACTOR,
      object: HELLO_WORLD,
    }),
  });
}

/** A boost of `hello-world`. */
function logAnnounce(cms: Cms): void {
  cms.admin.logInboxActivity({
    activityId: 'https://remote.example/users/ada/statuses/8/activity',
    activityType: 'Announce',
    actorId: REMOTE_ACTOR,
    objectId: HELLO_WORLD,
    json: JSON.stringify({
      id: 'https://remote.example/users/ada/statuses/8/activity',
      type: 'Announce',
      actor: REMOTE_ACTOR,
      object: HELLO_WORLD,
    }),
  });
}

/** A reply to `hello-world`: a `Create` whose object is the Note itself. */
function logReply(cms: Cms): void {
  cms.admin.logInboxActivity({
    activityId: 'https://remote.example/users/ada/statuses/9/activity',
    activityType: 'Create',
    actorId: REMOTE_ACTOR,
    objectId: 'https://remote.example/users/ada/statuses/9',
    json: JSON.stringify({
      id: 'https://remote.example/users/ada/statuses/9/activity',
      type: 'Create',
      actor: REMOTE_ACTOR,
      object: {
        id: 'https://remote.example/users/ada/statuses/9',
        type: 'Note',
        url: 'https://remote.example/@ada/9',
        attributedTo: REMOTE_ACTOR,
        content: '<p>Lovely post.</p>',
        inReplyTo: HELLO_WORLD,
      },
    }),
  });
}

describe('the relays panel', () => {
  const RELAY_INBOX = `${REMOTE_ORIGIN}/user/_____relay_____/inbox`;
  const RELAY_ACTOR = `${REMOTE_ORIGIN}/actor`;

  it('says nothing is subscribed to when the site has no relays', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);

    const html = await federationScreen(agent);

    assert.match(html, /Relays/);
    assert.match(html, /The site subscribes to no relay/);
  });

  it('lists each relay with its state and its last outcome (AC #5)', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    cms.admin.putRelay({
      inboxId: RELAY_INBOX,
      actorId: RELAY_ACTOR,
      state: 'accepted',
      reason: null,
      followId: `${ACTOR_URL}#relay-follow/1`,
    });
    cms.admin.recordDelivery({
      activityId: `${BASE_URL}/2026/03/hello/#create`,
      activityType: 'Create',
      objectId: `${BASE_URL}/2026/03/hello/`,
      slug: 'hello',
      actorId: RELAY_ACTOR,
      inboxId: RELAY_INBOX,
      status: 'sent',
      error: null,
    });

    const html = await federationScreen(agent);

    assert.match(html, new RegExp(RELAY_INBOX.replace(/[/.]/g, '\\$&')));
    assert.match(html, /Accepted/);
    assert.match(html, /Create sent/, 'the last thing that went there, and how it went');
  });

  it('says a follow the relay refused is being retried, and why', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    cms.admin.putRelay({
      inboxId: RELAY_INBOX,
      actorId: null,
      state: 'pending',
      reason: null,
      followId: `${ACTOR_URL}#relay-follow/1`,
    });
    cms.admin.recordDelivery({
      activityId: `${ACTOR_URL}#relay-follow/1`,
      activityType: 'Follow',
      objectId: 'https://www.w3.org/ns/activitystreams#Public',
      slug: null,
      actorId: RELAY_INBOX,
      inboxId: RELAY_INBOX,
      status: 'retrying',
      error: 'Failed to send activity (500 Internal Server Error)',
    });

    const html = await federationScreen(agent);

    assert.match(html, /Follow retrying/);
    assert.match(html, /500 Internal Server Error/);
  });

  it('shows why a rejected relay refused (AC #2, AC #5)', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    cms.admin.putRelay({
      inboxId: RELAY_INBOX,
      actorId: RELAY_ACTOR,
      state: 'rejected',
      reason: 'This relay is invitation only.',
      followId: `${ACTOR_URL}#relay-follow/1`,
    });

    const html = await federationScreen(agent);

    assert.match(html, /Rejected/);
    assert.match(html, /This relay is invitation only\./);
  });

  it('offers Retry for a pending relay, which sends the follow again (AC #5)', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    await cms.settings.set('site', new Map([['relays', [RELAY_INBOX]]]), 'admin');
    await cms.relays.settled();
    const firstFollow = cms.admin.getRelay(RELAY_INBOX)?.followId;
    assert.ok(firstFollow, 'listing the relay followed it');
    deliveries.length = 0;

    const { html, token } = await federationForm(agent);
    assert.match(html, /Waiting/);
    assert.match(html, /Retry/);

    const response = await agent.post('/admin/federation/relays/retry', {
      csrf_token: token,
      relay: RELAY_INBOX,
    });
    assert.equal(response.status, 303);
    await cms.relays.settled();

    const follows = deliveries.filter((one) => one.body['type'] === 'Follow');
    assert.equal(follows.length, 1, `expected one Follow, saw ${JSON.stringify(deliveries)}`);
    assert.equal(follows[0]?.url, RELAY_INBOX);
    assert.equal(
      follows[0]?.body['object'],
      'https://www.w3.org/ns/activitystreams#Public',
      'a relay follow names the Public collection',
    );
    assert.notEqual(
      cms.admin.getRelay(RELAY_INBOX)?.followId,
      firstFollow,
      'and the retry is a follow of its own',
    );
  });

  it('says so when Retry names a relay the site does not subscribe to', async () => {
    const cms = await federatedSite();
    const agent = await signedIn(cms);
    const { token } = await federationForm(agent);

    const response = await agent.post('/admin/federation/relays/retry', {
      csrf_token: token,
      relay: 'https://nowhere.example/inbox',
    });

    assert.equal(response.status, 303);
    assert.match(await federationScreen(agent), /does not subscribe to that relay/);
  });
});

describe('the post a logged id names (TASK-417)', () => {
  const MIGRATED = `${BASE_URL}/?p=813`;

  async function posts(): Promise<ContentStore> {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'geekity-local-posts-'));
    after(() => rm(dataDir, { recursive: true, force: true }));
    const store = openContentStore({ dataDir, baseUrl: BASE_URL });
    after(() => store.close());
    store.upsertAll([
      parseDocument(
        [
          '---',
          'title: Old news',
          "date: '2011-06-06T09:00:00Z'",
          'permalink: /2011/06/old-news/',
          'activitypub:',
          `  id: '${MIGRATED}'`,
          '---',
          '',
        ].join('\n'),
        { path: 'posts/2011-06-06-old-news.md' },
      ),
      parseDocument(
        ['---', 'title: Welcome', "date: '2026-01-01T09:00:00Z'", 'permalink: /', '---', ''].join(
          '\n',
        ),
        { path: 'pages/home.md' },
      ),
    ]);
    return store;
  }

  it('links a reissued stored id to its post, and an unissued one to none', async () => {
    const post = localPosts(
      await posts(),
      BASE_URL,
      { deleted: [MIGRATED], reissued: { [MIGRATED]: [`${MIGRATED}&v=2`] } },
      () => undefined,
    );

    assert.equal(post(`${MIGRATED}&v=2`)?.slug, 'old-news');
    assert.equal(post(MIGRATED)?.slug, 'old-news');
    assert.equal(post(`${MIGRATED}&v=3`), null);
  });

  it('answers none for an address on this site with an invalid escape', async () => {
    const post = localPosts(
      await posts(),
      BASE_URL,
      { deleted: [], reissued: {} },
      () => undefined,
    );

    assert.equal(post(`${BASE_URL}/2026/10/%E0%A4%A/`), null);
  });
});

describe('a follower row', () => {
  const follower = {
    username: ADA,
    actorId: 'https://remote.example/users/ada',
    inboxId: 'https://remote.example/users/ada/inbox',
    sharedInboxId: null,
    handle: '@ada@remote.example',
    name: 'Ada',
    iconUrl: null,
    followedAt: '2026-09-20T09:00:00.000Z',
  };

  it('links the actor id when the stored profile page is not a web address', () => {
    assert.equal(followerRow({ ...follower, url: 'javascript:alert(1)' }).url, follower.actorId);
  });

  it('links the stored profile page when it is a web address', () => {
    assert.equal(
      followerRow({ ...follower, url: 'https://remote.example/@ada' }).url,
      'https://remote.example/@ada',
    );
  });
});
