import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';

import { remoteHostsDoNotExist } from '../__testing__/offline.ts';
import { csrfField, FIRST_ADMIN } from '../admin/__testing__/harness.ts';
import type { Browser } from '../admin/__testing__/harness.ts';
import { fieldsOf } from '../admin/__testing__/editor-form.ts';
import { seedActorKeys } from '../federation/__testing__/keys.ts';
import { signedInAs } from '../federation/__testing__/session.ts';
import { RESEND_JOB } from '../federation/resend-job.ts';
import { parseDocument } from '../content/parser.ts';
import { createCms } from '../index.ts';
import type { Cms } from '../index.ts';
import { DEFAULT_SITE_SETTINGS } from '../site/settings.ts';
import { writeSiteSettings } from '../__testing__/site-settings.ts';
import type { HostLookup } from '../util/public-address.ts';

remoteHostsDoNotExist();

/** The site under test. */
const BASE_URL = 'https://blog.example';

/** A page that advertises an endpoint, and the endpoint it advertises. */
const FRIENDLY = 'https://them.example/post';
const FRIENDLY_ENDPOINT = 'https://them.example/wm';

/** A page that advertises nothing at all, which is most of the web. */
const QUIET = 'https://quiet.example/page';

/** A page whose endpoint is there and refuses. */
const BROKEN = 'https://broken.example/page';
const BROKEN_ENDPOINT = 'https://broken.example/wm';

/** A syndication target that answers with the copy it made, as IndieNews does. */
const NEWS = 'https://news.example/en';
const NEWS_ENDPOINT = 'https://news.example/en/webmention';
const NEWS_COPY = 'https://news.example/en/blog.example/2026/03/hello-world';

/** The same service's German page, for a target that follows the post's language. */
const NEWS_DE = 'https://news.example/de';
const NEWS_DE_ENDPOINT = 'https://news.example/de/webmention';

const SILO = 'https://publish.example/mastodon';
const SILO_ENDPOINT = 'https://publish.example/wm';
const SILO_COPY = 'https://social.example/@me/1';

const BY_HAND = 'https://elsewhere.example/notes/1';

const SNEAKY = 'https://sneaky.example/page';
const INSIDE_ENDPOINT = 'http://wm.internal.example/wm';

const BOUNCE = 'https://bounce.example/page';
const BOUNCE_ENDPOINT = 'https://bounce.example/wm';

const lookup: HostLookup = (hostname) =>
  Promise.resolve(hostname.endsWith('.internal.example') ? ['10.0.0.5'] : ['203.0.113.7']);

/** The targets file the syndication tests declare. */
const TARGETS_FILE = JSON.stringify([
  { id: 'news', name: 'News', url: NEWS, tag: 'news' },
  { id: 'friend', name: 'Friend', url: FRIENDLY },
]);

/** One webmention this site sent. */
interface Sent {
  /** The endpoint it went to. */
  endpoint: string;
  /** The post it was about. */
  source: string;
  /** The page it was about. */
  target: string;
  /** What it was labelled as on the wire. */
  contentType: string | null;
}

const started: Cms[] = [];
const temporaryDirs: string[] = [];
const sent: Sent[] = [];
let refusal: (() => Response) | undefined;
const requested: string[] = [];

let verifyingAgainst: Cms | undefined;
const verified: { source: string; status: number }[] = [];

const restoreFetch = routeTheWeb();

after(async () => {
  restoreFetch();
  for (const instance of started) await instance.close();
  await Promise.all(temporaryDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

beforeEach(() => {
  sent.length = 0;
  refusal = undefined;
  requested.length = 0;
  verified.length = 0;
  verifyingAgainst = undefined;
});

/** The make-believe web this test sends into. Nothing leaves the process. */
function routeTheWeb(): () => void {
  const original = globalThis.fetch;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = request.url;
    requested.push(url);

    if (request.method === 'POST') {
      if (url === BOUNCE_ENDPOINT) {
        return new Response(null, { status: 307, headers: { location: INSIDE_ENDPOINT } });
      }
      if (url === NEWS_ENDPOINT || url === NEWS_DE_ENDPOINT) {
        const body = new URLSearchParams(await request.text());
        sent.push({
          endpoint: url,
          source: body.get('source') ?? '',
          target: body.get('target') ?? '',
          contentType: request.headers.get('content-type'),
        });
        return new Response('{}', { status: 201, headers: { location: NEWS_COPY } });
      }
      if (url === SILO_ENDPOINT) {
        const body = new URLSearchParams(await request.text());
        sent.push({
          endpoint: url,
          source: body.get('source') ?? '',
          target: body.get('target') ?? '',
          contentType: request.headers.get('content-type'),
        });
        return new Response('{}', { status: 201, headers: { location: SILO_COPY } });
      }
      if (url === BROKEN_ENDPOINT) return refusal?.() ?? new Response(null, { status: 500 });
      if (url !== FRIENDLY_ENDPOINT) return new Response('missing', { status: 404 });

      const body = new URLSearchParams(await request.text());
      const source = body.get('source') ?? '';
      sent.push({
        endpoint: url,
        source,
        target: body.get('target') ?? '',
        contentType: request.headers.get('content-type'),
      });
      if (verifyingAgainst !== undefined) {
        const response = await verifyingAgainst.app.request(new Request(source));
        verified.push({ source, status: response.status });
      }
      return new Response('', { status: 202 });
    }

    if (url === FRIENDLY) {
      return html(`<link rel="webmention" href="${FRIENDLY_ENDPOINT}">`);
    }
    if (url === BROKEN) {
      return html(`<link rel="webmention" href="${BROKEN_ENDPOINT}">`);
    }
    if (url === QUIET) return html('<p>Just a page.</p>');
    if (url === SNEAKY) return html(`<link rel="webmention" href="${INSIDE_ENDPOINT}">`);
    if (url === BOUNCE) return html(`<link rel="webmention" href="${BOUNCE_ENDPOINT}">`);
    if (url === NEWS) return html(`<link rel="webmention" href="${NEWS_ENDPOINT}">`);
    if (url === NEWS_DE) return html(`<link rel="webmention" href="${NEWS_DE_ENDPOINT}">`);
    if (url === SILO) return html(`<link rel="webmention" href="${SILO_ENDPOINT}">`);

    return new Response('missing', { status: 404 });
  }) as typeof fetch;

  return () => {
    globalThis.fetch = original;
  };
}

function html(body: string): Response {
  return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });
}

async function temporaryDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  temporaryDirs.push(dir);
  return dir;
}

/** A CMS over a content directory of its own. */
async function site(
  options: { files?: Record<string, string>; webmentionsSend?: boolean; now?: () => Date } = {},
): Promise<Cms> {
  const dataDir = await temporaryDir('geekity-wm-send-data-');
  const contentDir = await temporaryDir('geekity-wm-send-content-');
  // The admin these tests sign in as, with their actor key already on disk:
  // publishing a post federates, and minting a real key for it would cost a
  // quarter of a second per test to prove nothing about a webmention.
  seedActorKeys(dataDir, FIRST_ADMIN.username);

  for (const [relative, source] of Object.entries(options.files ?? {})) {
    const file = path.join(contentDir, ...relative.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, source, 'utf8');
  }

  await writeSiteSettings({
    contentDir,
    settings: {
      ...DEFAULT_SITE_SETTINGS,
      base_url: BASE_URL,
      notify_server: '',
      webmentions_send: options.webmentionsSend ?? true,
    },
  });

  const cms = createCms({
    dataDir,
    contentDir,
    port: 0,
    watch: false,
    baseUrl: BASE_URL,
    hostLookup: lookup,
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  started.push(cms);
  await cms.sync();
  return cms;
}

/** A post file linking at the three pages of the make-believe web. */
function linkingPost(): string {
  return [
    '---',
    'title: Hello world',
    "date: '2026-03-04T09:00:00Z'",
    'permalink: /2026/03/hello-world/',
    '---',
    '',
    `A friendly [one](${FRIENDLY}), a [quiet one](${QUIET}), a [broken one](${BROKEN}),`,
    'and [one of my own](/2026/09/other/).',
    '',
  ].join('\n');
}

/** Publish a post through the editor, the way a browser would. */
async function publish(
  agent: Browser,
  body: string,
  fields: Record<string, string> = {},
): Promise<Response> {
  const html = await (await agent.get('/admin/posts/new')).text();
  const token = csrfField(html);
  assert.ok(token !== undefined, 'the editor carried a CSRF token');

  return agent.post('/admin/posts/new', {
    csrf_token: token,
    title: 'Hello world',
    slug: 'hello-world',
    permalink: '',
    date: '2026-03-04T09:00:00.000Z',
    tags: '',
    categories: '',
    description: '',
    body,
    hash: '',
    action: 'publish',
    ...fields,
  });
}

describe('sending webmentions when a post is published', () => {
  it('tells every external page the post links to, and records what came of each', async () => {
    const cms = await site();
    const agent = signedInAs(cms, FIRST_ADMIN.username);

    const response = await publish(
      agent,
      `A friendly [one](${FRIENDLY}), a [quiet one](${QUIET}), a [broken one](${BROKEN}), ` +
        'and [one of my own](/2026/09/other/).',
    );
    assert.equal(response.status, 303, 'the post was published');
    await cms.webmentions.settled();

    assert.deepEqual(
      sent,
      [
        {
          endpoint: FRIENDLY_ENDPOINT,
          source: `${BASE_URL}/2026/03/hello-world/`,
          target: FRIENDLY,
          contentType: 'application/x-www-form-urlencoded',
        },
      ],
      'only the page that advertised an endpoint was told',
    );

    const outcomes = cms.admin.listSentWebmentions('hello-world');
    assert.deepEqual(
      outcomes.map((one) => [one.target, one.status]),
      [
        [BROKEN, 'failed'],
        [QUIET, 'none'],
        [FRIENDLY, 'sent'],
      ],
      'each link has an outcome, and the site’s own is not one of them',
    );
    assert.equal(outcomes[0]?.endpoint, BROKEN_ENDPOINT, 'the endpoint that refused is recorded');
    assert.ok((outcomes[0]?.error ?? '').includes('500'), 'and why it refused');
  });

  it('sends nothing for a full scan, however many links the archive holds', async () => {
    const cms = await site({ files: { 'posts/hello-world.md': linkingPost() } });
    await cms.webmentions.settled();

    assert.deepEqual(sent, [], 'booting over an archive announced none of it');
    assert.deepEqual(cms.admin.listSentWebmentions('hello-world'), []);
  });

  it('sends none at all when the setting is off', async () => {
    const cms = await site({ webmentionsSend: false });
    const agent = signedInAs(cms, FIRST_ADMIN.username);

    await publish(agent, `A friendly [one](${FRIENDLY}).`);
    await cms.webmentions.settled();

    assert.deepEqual(sent, []);
    assert.deepEqual(cms.admin.listSentWebmentions('hello-world'), []);
  });
});

describe('with the clock pinned through createCms', () => {
  it('stamps every sent webmention with the pinned instant', async () => {
    const PINNED = '2026-05-06T07:08:09.000Z';
    const cms = await site({ now: () => new Date(PINNED) });
    const agent = signedInAs(cms, FIRST_ADMIN.username);

    await publish(agent, `A friendly [one](${FRIENDLY}) and a [quiet one](${QUIET}).`);
    await cms.webmentions.settled();

    const outcomes = cms.admin.listSentWebmentions('hello-world');
    assert.ok(outcomes.length > 0, 'the links were recorded');
    assert.deepEqual(
      outcomes.map((outcome) => outcome.attemptedAt),
      outcomes.map(() => PINNED),
    );
  });
});

describe('sending to an endpoint inside this network', () => {
  it('posts nothing to an advertised endpoint that resolves to a private address', async () => {
    const cms = await site();
    const agent = signedInAs(cms, FIRST_ADMIN.username);

    await publish(agent, `A [sneaky one](${SNEAKY}).`);
    await cms.webmentions.settled();

    assert.ok(!requested.includes(INSIDE_ENDPOINT), 'the private endpoint was never asked');
    const [outcome] = cms.admin.listSentWebmentions('hello-world');
    assert.equal(outcome?.status, 'failed');
    assert.equal(outcome.endpoint, INSIDE_ENDPOINT);
    assert.match(outcome.error ?? '', /not a public address/);
  });

  it('does not follow an endpoint that redirects to a private address', async () => {
    const cms = await site();
    const agent = signedInAs(cms, FIRST_ADMIN.username);

    await publish(agent, `A [bouncing one](${BOUNCE}).`);
    await cms.webmentions.settled();

    assert.ok(requested.includes(BOUNCE_ENDPOINT), 'the public endpoint was asked');
    assert.ok(!requested.includes(INSIDE_ENDPOINT), 'the redirect was not followed');
    const [outcome] = cms.admin.listSentWebmentions('hello-world');
    assert.equal(outcome?.status, 'failed');
    assert.match(outcome.error ?? '', /not a public address/);
  });
});

describe('recording why an endpoint refused', () => {
  async function errorFor(answer: () => Response): Promise<string | null | undefined> {
    refusal = answer;
    const cms = await site({ files: { 'posts/hello-world.md': linkingPost() } });
    const report = await cms.webmentions.send('posts/hello-world.md');
    return report?.sent.find((one) => one.target === BROKEN)?.error;
  }

  function json(value: unknown): () => Response {
    return () => Response.json(value, { status: 400 });
  }

  it('keeps the code and description of a JSON error, as IndieNews answers', async () => {
    assert.equal(
      await errorFor(
        json({ error: 'target_mismatch', error_description: 'The URL did not\n match.' }),
      ),
      `${BROKEN_ENDPOINT} answered 400: target_mismatch: The URL did not match.`,
    );
  });

  it('keeps a plain text answer', async () => {
    assert.equal(
      await errorFor(() => new Response('No link found.\n', { status: 400 })),
      `${BROKEN_ENDPOINT} answered 400: No link found.`,
    );
  });

  it('cuts a long answer short', async () => {
    const error = await errorFor(json({ error: 'x'.repeat(5000) }));

    assert.equal(error, `${BROKEN_ENDPOINT} answered 400: ${'x'.repeat(300)}…`);
  });

  for (const [what, answer] of [
    [
      'an HTML page',
      () => new Response('<h1>No</h1>', { status: 400, headers: { 'content-type': 'text/html' } }),
    ],
    ['JSON without an error', json({ status: 'refused' })],
    [
      'broken JSON',
      () => new Response('{', { status: 400, headers: { 'content-type': 'application/json' } }),
    ],
    ['an empty body', () => new Response(null, { status: 400 })],
  ] as const) {
    it(`records the status alone for ${what}`, async () => {
      assert.equal(await errorFor(answer), `${BROKEN_ENDPOINT} answered 400`);
    });
  }
});

describe('sending webmentions to a bare URL (TASK-194 AC #5)', () => {
  it('tells a page the post names by its URL alone, as it tells a link', async () => {
    const cms = await site();
    const agent = signedInAs(cms, FIRST_ADMIN.username);

    const response = await publish(agent, `Worth reading: ${FRIENDLY}`);
    assert.equal(response.status, 303, 'the post was published');
    await cms.webmentions.settled();

    assert.deepEqual(
      sent.map((one) => [one.endpoint, one.target]),
      [[FRIENDLY_ENDPOINT, FRIENDLY]],
    );
  });
});

describe('sending a webmention for a reply', () => {
  it('tells the post it replies to, though the body links nowhere', async () => {
    const cms = await site();
    const agent = signedInAs(cms, FIRST_ADMIN.username);

    const response = await publish(agent, 'Completely agree with this.', {
      'in-reply-to': FRIENDLY,
    });
    assert.equal(response.status, 303, 'the reply was published');
    await cms.webmentions.settled();

    assert.deepEqual(
      sent.map((one) => [one.source, one.target]),
      [[`${BASE_URL}/2026/03/hello-world/`, FRIENDLY]],
    );
    assert.deepEqual(
      cms.admin.listSentWebmentions('hello-world').map((one) => [one.target, one.status]),
      [[FRIENDLY, 'sent']],
      'recorded like any other target',
    );
  });

  it('tells it once when the body links to it as well', async () => {
    const cms = await site();
    const agent = signedInAs(cms, FIRST_ADMIN.username);

    await publish(agent, `Agree with [this](${FRIENDLY}).`, { 'in-reply-to': FRIENDLY });
    await cms.webmentions.settled();

    assert.deepEqual(
      sent.map((one) => one.target),
      [FRIENDLY],
    );
  });

  it('sends nothing for a reply when the setting is off', async () => {
    const cms = await site({ webmentionsSend: false });
    const agent = signedInAs(cms, FIRST_ADMIN.username);

    await publish(agent, 'Completely agree with this.', { 'in-reply-to': FRIENDLY });
    await cms.webmentions.settled();

    assert.deepEqual(sent, []);
  });
});

describe('sending a webmention for a like, a repost or a bookmark (TASK-169 AC #1)', () => {
  for (const property of ['like-of', 'repost-of', 'bookmark-of']) {
    it(`tells the page a post's ${property} cites, though the body links nowhere`, async () => {
      const cms = await site();
      const agent = signedInAs(cms, FIRST_ADMIN.username);

      const response = await publish(agent, 'Worth it.', { [property]: FRIENDLY });
      assert.equal(response.status, 303, 'the post was published');
      await cms.webmentions.settled();

      assert.deepEqual(
        sent.map((one) => [one.source, one.target]),
        [[`${BASE_URL}/2026/03/hello-world/`, FRIENDLY]],
      );
    });
  }
});

describe('sending a webmention for an RSVP (TASK-198 AC #2)', () => {
  it('tells the event it answers, though the body links nowhere', async () => {
    const cms = await site();
    const agent = signedInAs(cms, FIRST_ADMIN.username);

    const response = await publish(agent, '', { 'in-reply-to': FRIENDLY, rsvp: 'yes' });
    assert.equal(response.status, 303, 'the RSVP was published');
    await cms.webmentions.settled();

    assert.equal(cms.store.getBySlug('hello-world')?.extra['rsvp'], 'yes', 'saved as an RSVP');
    assert.deepEqual(
      sent.map((one) => [one.source, one.target]),
      [[`${BASE_URL}/2026/03/hello-world/`, FRIENDLY]],
    );
  });
});

describe('sending webmentions when a post is deleted', () => {
  it('tells the pages it linked to, which find it gone when they verify (TASK-195)', async () => {
    const cms = await site();
    const agent = signedInAs(cms, FIRST_ADMIN.username);
    assert.equal((await publish(agent, `A friendly [one](${FRIENDLY}).`)).status, 303);
    await cms.webmentions.settled();
    sent.length = 0;
    verifyingAgainst = cms;

    const token = csrfField(await (await agent.get('/admin/posts/hello-world')).text());
    assert.ok(token !== undefined, 'the editor carried a CSRF token');
    const trashed = await agent.post('/admin/posts/hello-world', {
      csrf_token: token,
      action: 'trash',
    });
    assert.equal(trashed.status, 303, 'the post was moved to the trash');
    await cms.webmentions.settled();

    const source = `${BASE_URL}/2026/03/hello-world/`;
    assert.deepEqual(
      sent.map((one) => [one.source, one.target]),
      [[source, FRIENDLY]],
      'the page it linked to was told',
    );
    assert.deepEqual(verified, [{ source, status: 410 }], 'and found the post gone');
  });
});

describe('sending them again', () => {
  it('sends a post’s links again from the file as it now reads', async () => {
    const cms = await site({ files: { 'posts/hello-world.md': linkingPost() } });
    await cms.webmentions.settled();

    const report = await cms.webmentions.send('posts/hello-world.md');

    assert.ok(report !== undefined, 'the post was found');
    assert.equal(report.source, `${BASE_URL}/2026/03/hello-world/`);
    assert.deepEqual(
      sent.map((one) => one.target),
      [FRIENDLY],
      'the friendly page was told',
    );
    assert.deepEqual(
      report.sent.map((one) => [one.target, one.status]),
      [
        [FRIENDLY, 'sent'],
        [QUIET, 'none'],
        [BROKEN, 'failed'],
      ],
      'one outcome per link, in the order the post links to them',
    );
  });

  it('answers with nothing for a post that does not exist', async () => {
    const cms = await site();

    assert.equal(await cms.webmentions.send('posts/nothing-here.md'), undefined);
  });

  it('moves the outcome for a target rather than adding a second one', async () => {
    const cms = await site({ files: { 'posts/hello-world.md': linkingPost() } });

    await cms.webmentions.send('posts/hello-world.md');
    await cms.webmentions.send('posts/hello-world.md');

    assert.equal(
      cms.admin.listSentWebmentions('hello-world').length,
      3,
      'still one row per target',
    );
  });
});

async function copiesOf(
  cms: Cms,
  slug = 'hello-world',
): Promise<{ listed: unknown; by: Record<string, string> }> {
  const document = cms.store.getBySlug(slug);
  assert.ok(document !== undefined, `${slug} is in the index`);
  const file = await readFile(
    path.join(cms.config.contentDir, ...document.path.split('/')),
    'utf8',
  );
  const listed = parseDocument(file, { path: document.path }).extra['syndication'];
  const by = Object.fromEntries(
    cms.admin
      .listSentWebmentions(slug)
      .flatMap((sent) => (sent.copy === null ? [] : [[sent.target, sent.copy]])),
  );
  return { listed, by };
}

const NO_COPIES = { listed: undefined, by: {} };

describe('syndicating a post to the site’s targets', () => {
  it('tells a target the post selects by tag, and keeps the copy it answers with', async () => {
    const cms = await site({ files: { '_data/syndicationTargets.json': TARGETS_FILE } });
    const agent = signedInAs(cms, FIRST_ADMIN.username);

    const response = await publish(agent, 'Nothing linked in the body.', { tags: 'news' });
    assert.equal(response.status, 303, 'the post was published');
    await cms.webmentions.settled();

    assert.deepEqual(
      sent.map((one) => [one.source, one.target]),
      [[`${BASE_URL}/2026/03/hello-world/`, NEWS]],
      'the target was told, though the body links nowhere',
    );
    assert.deepEqual(await copiesOf(cms), { listed: [NEWS_COPY], by: { [NEWS]: NEWS_COPY } });
  });

  it('tells a target the post lists in syndicate-to', async () => {
    const cms = await site({ files: { '_data/syndicationTargets.json': TARGETS_FILE } });
    const agent = signedInAs(cms, FIRST_ADMIN.username);

    await publish(agent, 'Nothing linked.', { 'syndicate-to-friend': '1' });
    await cms.webmentions.settled();

    assert.deepEqual(
      sent.map((one) => one.target),
      [FRIENDLY],
    );
    assert.deepEqual(await copiesOf(cms), NO_COPIES, 'a 202 without a Location leaves no copy');
  });

  it('tells a deselected target again and forgets its copy', async () => {
    const cms = await site({ files: { '_data/syndicationTargets.json': TARGETS_FILE } });
    const agent = signedInAs(cms, FIRST_ADMIN.username);
    await publish(agent, 'Nothing linked.', { tags: 'news' });
    await cms.webmentions.settled();
    sent.length = 0;

    const tagged = cms.store.getBySlug('hello-world');
    assert.ok(tagged !== undefined);
    cms.webmentions.handle({
      type: 'updated',
      origin: 'watch',
      path: 'posts/hello-world.md',
      previous: tagged,
      next: { ...tagged, tags: [] },
    });
    await cms.webmentions.settled();

    assert.deepEqual(
      sent.map((one) => one.target),
      [NEWS],
      'the target was told the link is gone',
    );
    assert.deepEqual(await copiesOf(cms), NO_COPIES, 'and its copy is no longer claimed');
  });

  it('keeps a moved post’s copies under its new permalink only', async () => {
    const cms = await site({ files: { '_data/syndicationTargets.json': TARGETS_FILE } });
    const agent = signedInAs(cms, FIRST_ADMIN.username);
    await publish(agent, 'Nothing linked.', { tags: 'news' });
    await cms.webmentions.settled();

    const before = cms.store.getBySlug('hello-world');
    assert.ok(before !== undefined);
    cms.webmentions.handle({
      type: 'updated',
      origin: 'watch',
      path: 'posts/hello-world.md',
      previous: before,
      next: { ...before, permalink: '/2026/03/hello-again/' },
    });
    await cms.webmentions.settled();

    assert.deepEqual(await copiesOf(cms), { listed: [NEWS_COPY], by: { [NEWS]: NEWS_COPY } });
  });

  it('sends to targets again on a resend', async () => {
    const cms = await site({
      files: {
        '_data/syndicationTargets.json': TARGETS_FILE,
        'posts/hello-world.md': linkingPost().replace('---\n\nA', 'tags: [news]\n---\n\nA'),
      },
    });

    const report = await cms.webmentions.send('posts/hello-world.md');

    assert.ok(report?.sent.some((one) => one.target === NEWS && one.status === 'sent'));
    assert.deepEqual(await copiesOf(cms), { listed: [NEWS_COPY], by: { [NEWS]: NEWS_COPY } });
  });
});

describe('copies written into the post', () => {
  const TARGETS = JSON.stringify([
    { id: 'news', name: 'News', url: NEWS, tag: 'news' },
    { id: 'silo', name: 'Silo', url: SILO, tag: 'silo' },
  ]);

  function taggedPost(tags: string, extra: readonly string[] = []): string {
    return [
      '---',
      'title: Hello world',
      "date: '2026-03-04T09:00:00Z'",
      "updated: '2026-03-05T09:00:00Z'",
      'permalink: /2026/03/hello-world/',
      `tags: [${tags}]`,
      ...extra,
      '---',
      '',
      'Nothing linked.',
      '',
    ].join('\n');
  }

  it('lists the copy under syndication and leaves updated and the rest of the file alone', async () => {
    const cms = await site({
      files: {
        '_data/syndicationTargets.json': TARGETS,
        'posts/hello-world.md': taggedPost('news'),
      },
    });

    await cms.webmentions.send('posts/hello-world.md');

    const file = await readFile(
      path.join(cms.config.contentDir, 'posts', 'hello-world.md'),
      'utf8',
    );
    assert.equal(file, taggedPost('news', ['syndication:', `  - ${NEWS_COPY}`]));
    assert.equal(cms.store.getBySlug('hello-world')?.updated, '2026-03-05T09:00:00Z');
    assert.equal((await cms.sync()).updated, 0, 'the index already holds the file as written');
    await assert.rejects(
      readFile(path.join(cms.config.contentDir, '_data', 'syndication.json'), 'utf8'),
      { code: 'ENOENT' },
      'no copies file is written',
    );
  });

  it('tells a target once: writing its copy sends nothing, and the copy itself is never told', async () => {
    const cms = await site({ files: { '_data/syndicationTargets.json': TARGETS } });
    const agent = signedInAs(cms, FIRST_ADMIN.username);

    await publish(agent, 'Nothing linked.', { tags: 'news' });
    await cms.webmentions.settled();
    await cms.sync();
    await cms.webmentions.settled();

    assert.deepEqual(
      sent.map((one) => one.target),
      [NEWS],
    );
    assert.equal(requested.includes(NEWS_COPY), false, 'the copy was never asked for an endpoint');
    assert.deepEqual(await copiesOf(cms), { listed: [NEWS_COPY], by: { [NEWS]: NEWS_COPY } });
  });

  it('keeps the copies through a save from the editor, which has no field for them', async () => {
    const cms = await site({ files: { '_data/syndicationTargets.json': TARGETS } });
    const agent = signedInAs(cms, FIRST_ADMIN.username);
    await publish(agent, 'Nothing linked.', { tags: 'news' });
    await cms.webmentions.settled();

    const fields = Object.fromEntries(
      fieldsOf(await (await agent.get('/admin/posts/hello-world')).text()),
    );
    const saved = await agent.post('/admin/posts/hello-world', {
      ...fields,
      body: 'Edited.',
      action: 'publish',
    });
    assert.equal(saved.status, 303, 'the edit was saved');
    await cms.webmentions.settled();

    assert.equal(cms.store.getBySlug('hello-world')?.body.trim(), 'Edited.');
    assert.deepEqual(await copiesOf(cms), { listed: [NEWS_COPY], by: { [NEWS]: NEWS_COPY } });
  });

  it('knows a copy on another host is the target’s, and takes it away when the target is', async () => {
    const cms = await site({
      files: {
        '_data/syndicationTargets.json': TARGETS,
        'posts/hello-world.md': taggedPost('news, silo', ['syndication:', `  - ${BY_HAND}`]),
      },
    });
    await cms.webmentions.send('posts/hello-world.md');
    assert.deepEqual(await copiesOf(cms), {
      listed: [BY_HAND, NEWS_COPY, SILO_COPY],
      by: { [NEWS]: NEWS_COPY, [SILO]: SILO_COPY },
    });

    const tagged = cms.store.getBySlug('hello-world');
    assert.ok(tagged !== undefined);
    cms.webmentions.handle({
      type: 'updated',
      origin: 'watch',
      path: 'posts/hello-world.md',
      previous: tagged,
      next: { ...tagged, tags: ['news'] },
    });
    await cms.webmentions.settled();

    assert.deepEqual(await copiesOf(cms), {
      listed: [BY_HAND, NEWS_COPY],
      by: { [NEWS]: NEWS_COPY },
    });
  });
});

describe('syndicating to a target per language (TASK-156)', () => {
  const PER_LANGUAGE = JSON.stringify([
    {
      id: 'news',
      name: 'News',
      url: 'https://news.example/{lang}',
      tag: 'news',
      languages: ['en', 'de'],
    },
  ]);

  /** The pages of the news service this site was told about. */
  function toldNews(): string[] {
    return sent
      .filter((one) => new URL(one.target).host === 'news.example')
      .map((one) => one.target);
  }

  it('tells the German page about a German post and keeps its copy under that page', async () => {
    const cms = await site({ files: { '_data/syndicationTargets.json': PER_LANGUAGE } });
    const agent = signedInAs(cms, FIRST_ADMIN.username);

    await publish(agent, 'Nichts verlinkt.', { tags: 'news', lang: 'de' });
    await cms.webmentions.settled();

    assert.deepEqual(toldNews(), [NEWS_DE]);
    assert.deepEqual(await copiesOf(cms), { listed: [NEWS_COPY], by: { [NEWS_DE]: NEWS_COPY } });
    const page = await (await cms.app.request('/2026/03/hello-world/')).text();
    assert.match(
      page,
      /<a class="u-syndication small" href="https:\/\/news\.example\/de">News<\/a>/,
    );
  });

  it('tells the English page about a post in the site’s language', async () => {
    const cms = await site({ files: { '_data/syndicationTargets.json': PER_LANGUAGE } });
    const agent = signedInAs(cms, FIRST_ADMIN.username);

    await publish(agent, 'Nothing linked.', { tags: 'news' });
    await cms.webmentions.settled();

    assert.deepEqual(toldNews(), [NEWS]);
    const page = await (await cms.app.request('/2026/03/hello-world/')).text();
    assert.match(
      page,
      /<a class="u-syndication small" href="https:\/\/news\.example\/en">News<\/a>/,
    );
  });

  it('neither links to nor tells a target about a post in a language it does not list', async () => {
    const cms = await site({ files: { '_data/syndicationTargets.json': PER_LANGUAGE } });
    const agent = signedInAs(cms, FIRST_ADMIN.username);

    await publish(agent, 'Rien de lié.', { tags: 'news', lang: 'fr' });
    await cms.webmentions.settled();

    assert.deepEqual(toldNews(), []);
    const page = await (await cms.app.request('/2026/03/hello-world/')).text();
    assert.doesNotMatch(page, /news\.example/);
  });

  it('tells the German page the link is gone when the post turns English, and forgets its copy', async () => {
    const cms = await site({ files: { '_data/syndicationTargets.json': PER_LANGUAGE } });
    const agent = signedInAs(cms, FIRST_ADMIN.username);
    await publish(agent, 'Nichts verlinkt.', { tags: 'news', lang: 'de' });
    await cms.webmentions.settled();
    sent.length = 0;

    const german = cms.store.getBySlug('hello-world');
    assert.ok(german !== undefined);
    cms.webmentions.handle({
      type: 'updated',
      origin: 'watch',
      path: 'posts/hello-world.md',
      previous: german,
      next: { ...german, extra: { ...german.extra, lang: 'en' } },
    });
    await cms.webmentions.settled();

    assert.deepEqual(toldNews().sort(), [NEWS, NEWS_DE].sort());
    assert.deepEqual(await copiesOf(cms), { listed: [NEWS_COPY], by: { [NEWS]: NEWS_COPY } });
  });
});

describe('declaring syndication targets (TASK-155 AC #1)', () => {
  it('reports each invalid entry when the site starts serving, and ignores it', async (t) => {
    const warn = t.mock.method(console, 'warn', () => undefined);
    const cms = await site({
      files: {
        '_data/syndicationTargets.json': JSON.stringify([
          { id: 'news', name: 'News', url: NEWS },
          { id: 'nameless', url: 'https://a.example/' },
        ]),
      },
    });

    await cms.serve();
    await cms.close();

    const warnings = warn.mock.calls.map((call) => String(call.arguments[0]));
    assert.ok(
      warnings.some((line) => line.includes('syndicationTargets.json entry 2')),
      `the bad entry was reported: ${warnings.join(' | ')}`,
    );
    assert.ok(!warnings.some((line) => line.includes('entry 1')), 'the good one was not');
  });
});

describe('syndication on the federation screen (TASK-155 AC #9)', () => {
  it('shows each selected target’s outcome and copy, and Resend sends to it again', async () => {
    const cms = await site({ files: { '_data/syndicationTargets.json': TARGETS_FILE } });
    const agent = signedInAs(cms, FIRST_ADMIN.username);
    await publish(agent, 'Nothing linked.', { tags: 'news', 'syndicate-to-friend': '1' });
    await cms.delivery.settled();
    await cms.webmentions.settled();

    const html = await (await agent.get('/admin/federation')).text();

    assert.match(
      html,
      new RegExp(`News: sent, <a class="link" href="${NEWS_COPY}">copy</a>`),
      'the target that made a copy links it',
    );
    assert.match(html, /Friend: sent</, 'the target that made none says how it went');

    sent.length = 0;
    const token = csrfField(html);
    assert.ok(token !== undefined);
    const resend = await agent.post('/admin/federation/resend', {
      csrf_token: token,
      path: cms.store.getBySlug('hello-world')?.path ?? '',
    });
    assert.equal(resend.status, 303);
    const queued = await cms.jobs.latest(RESEND_JOB.name);
    assert.ok(queued);
    assert.equal((await cms.jobs.run(queued.id)).state, 'finished');
    assert.deepEqual(
      sent.map((one) => one.target).sort(),
      [FRIENDLY, NEWS].sort(),
      'both targets were sent to again',
    );
  });
});

describe('a reply from the thread to a webmention (TASK-300 AC #5)', () => {
  it('sends a webmention to the page the webmention came from', async () => {
    const cms = await site({
      files: {
        'posts/2026-03-04-hello-world.md': [
          '---',
          'title: Hello world',
          "date: '2026-03-04T09:00:00Z'",
          'permalink: /2026/03/hello-world/',
          'comments: true',
          '---',
          '',
          'Words.',
          '',
        ].join('\n'),
        '_data/comments/hello-world.json': JSON.stringify({
          post: '/2026/03/hello-world/',
          comments: [
            {
              id: '00000000000000b1',
              source: 'webmention',
              kind: 'reply',
              status: 'approved',
              author: { name: 'Them', url: null, email: null, avatar: null },
              content: { markdown: 'A reply.', html: '<p>A reply.</p>' },
              submitted: '2026-03-05T09:00:00.000Z',
              addressHash: null,
              inReplyTo: null,
              url: FRIENDLY,
              notify: false,
            },
          ],
        }),
      },
    });
    const agent = signedInAs(cms, FIRST_ADMIN.username);
    const html = await (await agent.get('/2026/03/hello-world/')).text();
    const token = csrfField(html);
    assert.ok(token !== undefined, 'the thread offers the signed-in form');

    const response = await agent.post('/_geekity/comments', {
      post: 'hello-world',
      body: 'Answering them from the thread.',
      in_reply_to: '00000000000000b1',
      csrf_token: token,
    });
    assert.equal(response.status, 303, await response.text());
    await cms.webmentions.settled();

    const [reply] = cms.store
      .listAll({ type: 'post' })
      .filter((document) => document.inReplyTo === FRIENDLY);
    assert.ok(reply !== undefined, 'a reply post answers the page');
    assert.deepEqual(
      sent.map((one) => [one.source, one.target]),
      [[`${BASE_URL}${reply.permalink}`, FRIENDLY]],
    );
  });
});
