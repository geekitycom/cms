import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';

import { resolvePublic } from '../admin/__testing__/harness.ts';
import type { PostComment } from '../store/admin-store.ts';
import { addComment, rebuildCommentIndexes, updateComment } from '../comments/records.ts';
import type { NewComment } from '../comments/records.ts';
import { seedActorKeys } from '../federation/__testing__/keys.ts';
import { createCms } from '../index.ts';
import type { Cms, GeekityConfig } from '../index.ts';
import type { CommentChecker } from '../forms/checker.ts';
import { createMemoryMailProvider } from '../mail/memory.ts';
import { writeUsers } from '../admin/__testing__/users.ts';
import { DEFAULT_SITE_SETTINGS } from '../site/settings.ts';
import { writeSiteSettings } from '../__testing__/site-settings.ts';
import { readSourcePage, sourceEntry } from './microformats.ts';
import { WEBMENTION_PATH } from './endpoint.ts';
import { SALMENTION_LIMIT } from './service.ts';

/**
 * Salmention (TASK-320), both halves, against a make-believe web: a source
 * page sent again brings the replies nested in its h-entry into the thread,
 * and a reply post of this site's tells what it answers when the replies under
 * it change.
 */

const BASE_URL = 'https://blog.example';
const POST_URL = `${BASE_URL}/2026/09/hello-world/`;
const NOW = new Date('2026-09-20T12:00:00.000Z');

const POST = `---
title: Hello world
date: '2026-09-19T09:00:00Z'
permalink: /2026/09/hello-world/
---

Words.
`;

/** A remote post this site's reply post answers, and its endpoint. */
const UPSTREAM = 'https://them.example/2026/09/upstream/';
const UPSTREAM_ENDPOINT = 'https://them.example/webmention';

const REPLY_POST = `---
title: ''
date: '2026-09-19T11:00:00Z'
permalink: /2026/09/re-upstream/
in-reply-to: ${UPSTREAM}
---

Answering them.
`;
const REPLY_POST_URL = `${BASE_URL}/2026/09/re-upstream/`;

const EVENT = `---
title: IndieWeb Camp
date: '2026-09-19T09:00:00Z'
permalink: /2026/09/camp/
start: '2026-10-10T14:00:00Z'
location: Chicago Public Library
---

Two days of building.
`;
const EVENT_URL = `${BASE_URL}/2026/09/camp/`;

const SOURCE = 'https://ada.example/2026/09/reply/';

interface Page {
  status?: number;
  body?: string;
}

const pages = new Map<string, Page>();
/** The site the upstream page sends its own webmention back to, as a salmention site would. */
let echoTo: Cms | undefined;
const sent: { source: string; target: string }[] = [];
const requested: string[] = [];
const echoes: Promise<void>[] = [];
const started: Cms[] = [];
const temporaryDirs: string[] = [];

const restoreFetch = routeTheWeb();

after(async () => {
  restoreFetch();
  for (const instance of started) await instance.close();
  await Promise.all(temporaryDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

beforeEach(() => {
  pages.clear();
  sent.length = 0;
  requested.length = 0;
  echoes.length = 0;
  echoTo = undefined;
});

function routeTheWeb(): () => void {
  const original = globalThis.fetch;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    requested.push(request.url);
    if (request.method === 'POST') {
      if (request.url !== UPSTREAM_ENDPOINT) return new Response('missing', { status: 404 });
      const body = new URLSearchParams(await request.text());
      sent.push({ source: body.get('source') ?? '', target: body.get('target') ?? '' });
      const echo = echoTo;
      if (echo !== undefined) {
        echoes.push(sendEcho(echo));
      }
      return new Response('', { status: 202 });
    }
    if (request.url === UPSTREAM) {
      const response = html(
        `<link rel="webmention" href="${UPSTREAM_ENDPOINT}">${pages.get(UPSTREAM)?.body ?? '<p>Upstream.</p>'}`,
      );
      Object.defineProperty(response, 'url', { value: UPSTREAM });
      return response;
    }
    const fetched = new URL(request.url);
    fetched.hash = '';
    const page = pages.get(fetched.href);
    if (page === undefined) return new Response('missing', { status: 404 });
    const response = html(page.body ?? '', page.status ?? 200);
    Object.defineProperty(response, 'url', { value: fetched.href });
    return response;
  }) as typeof fetch;

  return () => {
    globalThis.fetch = original;
  };
}

async function sendEcho(echo: Cms): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  await echo.app.request(WEBMENTION_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ source: UPSTREAM, target: REPLY_POST_URL }).toString(),
  });
}

function html(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

async function temporaryDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  temporaryDirs.push(dir);
  return dir;
}

async function site(
  options: {
    webmentionsSend?: boolean;
    checker?: CommentChecker;
    migrated?: boolean;
    mail?: GeekityConfig['mail'];
  } = {},
): Promise<Cms> {
  const contentDir = await temporaryDir('geekity-salmention-content-');
  const dataDir = await temporaryDir('geekity-salmention-data-');
  seedActorKeys(dataDir, 'admin');

  await mkdir(path.join(contentDir, 'posts'), { recursive: true });
  await writeFile(path.join(contentDir, 'posts', '2026-09-19-hello-world.md'), POST, 'utf8');
  await writeFile(path.join(contentDir, 'posts', '2026-09-19-camp.md'), EVENT, 'utf8');
  await writeFile(
    path.join(contentDir, 'posts', '2026-09-19-re-upstream.md'),
    options.migrated === true ? REPLY_POST.replace('---\n', '---\nmigrated: true\n') : REPLY_POST,
    'utf8',
  );
  await writeSiteSettings({
    contentDir,
    settings: {
      ...DEFAULT_SITE_SETTINGS,
      base_url: BASE_URL,
      notify_server: '',
      webmentions_send: options.webmentionsSend ?? false,
      webmentions_receive: true,
    },
  });

  const instance = createCms({
    contentDir,
    dataDir,
    baseUrl: BASE_URL,
    watch: false,
    now: () => NOW,
    hostLookup: resolvePublic,
    ...(options.checker === undefined ? {} : { commentChecker: options.checker }),
    ...(options.mail === undefined ? {} : { mail: options.mail }),
  });
  started.push(instance);
  await instance.sync();
  return instance;
}

async function sendAndSettle(cms: Cms, source: string, target = POST_URL): Promise<void> {
  const response = await cms.app.request(WEBMENTION_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ source, target }).toString(),
  });
  assert.equal(response.status, 202);
  await cms.webmentions.settled();
}

function records(cms: Cms) {
  return { admin: cms.admin, contentDir: cms.config.contentDir, dataDir: cms.config.dataDir };
}

function held(cms: Cms, permalink = '/2026/09/hello-world/'): PostComment[] {
  return cms.admin.listCommentsFor(permalink);
}

function byUrl(
  cms: Cms,
  url: string,
  permalink = '/2026/09/hello-world/',
): PostComment | undefined {
  return held(cms, permalink).find((one) => one.url === url);
}

async function approveAll(cms: Cms, permalink = '/2026/09/hello-world/'): Promise<void> {
  for (const one of held(cms, permalink)) {
    await updateComment(records(cms), one.id, { status: 'approved' });
  }
}

/** A nested reply as a salmention source prints it inside its entry. */
function cite(url: string, name: string, words: string, inside = ''): string {
  return `<div class="p-comment h-cite">
    <a class="p-author h-card" href="https://${name.toLowerCase()}.example/">${name}</a>
    <a class="u-url" href="${url}"><time class="dt-published" datetime="2026-09-20T10:00:00Z">then</time></a>
    <div class="e-content"><p>${words}</p></div>
    ${inside}
  </div>`;
}

/** A source page answering the post, carrying these nested replies. */
function source(...nested: string[]): string {
  return sourceTo(POST_URL, ...nested);
}

function sourceTo(target: string, ...nested: string[]): string {
  return `<html><body><article class="h-entry">
    <a class="p-author h-card" href="https://ada.example/">Ada</a>
    <a class="u-url" href="${SOURCE}">permalink</a>
    <a class="u-in-reply-to" href="${target}">re</a>
    <div class="e-content"><p>Ada replies.</p></div>
    ${nested.join('')}
  </article></body></html>`;
}

const CAROL = 'https://carol.example/1';
const DAN = 'https://dan.example/2';

describe('receiving a salmention (TASK-320)', () => {
  it('updates the source it already holds rather than adding a second (AC #2)', async () => {
    const cms = await site();
    pages.set(SOURCE, { body: source() });
    await sendAndSettle(cms, SOURCE);
    const first = byUrl(cms, SOURCE);

    pages.set(SOURCE, { body: source(cite(CAROL, 'Carol', 'Carol answers.')) });
    await sendAndSettle(cms, SOURCE);

    assert.equal(held(cms).filter((one) => one.url === SOURCE).length, 1);
    assert.equal(byUrl(cms, SOURCE)?.id, first?.id, 'the same comment');
  });

  it('threads the replies nested in the source under it, and drops them when the source does (AC #3)', async () => {
    const cms = await site();
    pages.set(SOURCE, {
      body: source(cite(CAROL, 'Carol', 'Carol answers.', cite(DAN, 'Dan', 'Dan answers Carol.'))),
    });
    await sendAndSettle(cms, SOURCE);

    const ada = byUrl(cms, SOURCE);
    const carol = byUrl(cms, CAROL);
    const dan = byUrl(cms, DAN);
    assert.ok(ada !== undefined && carol !== undefined && dan !== undefined);
    assert.equal(carol.source, 'webmention');
    assert.equal(carol.kind, 'reply');
    assert.equal(carol.status, 'pending', 'held for a moderator as any webmention is');
    assert.equal(carol.inReplyTo, ada.id, 'under the source that carried it');
    assert.equal(carol.via, SOURCE, 'naming the page that carried it');
    assert.equal(carol.author.name, 'Carol');
    assert.equal(dan.inReplyTo, carol.id, 'and a reply to it under it');
    rebuildCommentIndexes(records(cms));
    assert.equal(byUrl(cms, CAROL)?.via, SOURCE, 'which the comment file keeps through a rebuild');

    await approveAll(cms);
    const page = await (await cms.app.request('/2026/09/hello-world/')).text();
    assert.match(page, /Carol answers\./);
    assert.match(page, /Dan answers Carol\./);
    assert.match(page, new RegExp(`href="${CAROL}"`), 'with its own URL');

    pages.set(SOURCE, { body: source(cite(CAROL, 'Carol', 'Carol answers again.')) });
    await sendAndSettle(cms, SOURCE);
    assert.equal(byUrl(cms, DAN), undefined, 'one the source no longer carries is gone');
    assert.equal(byUrl(cms, CAROL)?.content.html, '<p>Carol answers again.</p>');
    assert.equal(
      byUrl(cms, CAROL)?.status,
      'pending',
      'new words wait for a moderator, who approved the old ones',
    );

    pages.set(SOURCE, { status: 410 });
    await sendAndSettle(cms, SOURCE);
    assert.deepEqual(held(cms), [], 'and the source going takes what it carried with it');
  });

  it('leaves out a nested reply that is one of this site’s own, or already held on its own (AC #4)', async () => {
    const cms = await site();
    const native = await addComment(records(cms), nativeComment());
    const ownPage = `${BASE_URL}/comment/${native.id}/`;
    pages.set(DAN, {
      body: `<article class="h-entry"><a class="u-in-reply-to" href="${POST_URL}">re</a>
        <div class="e-content"><p>Dan on his own.</p></div></article>`,
    });
    await sendAndSettle(cms, DAN);
    const direct = byUrl(cms, DAN);
    await updateComment(records(cms), direct?.id ?? '', { status: 'approved' });

    pages.set(SOURCE, {
      body: source(
        cite(ownPage, 'Bob', 'Bob says so.'),
        cite(REPLY_POST_URL, 'Me', 'Answering them.'),
        cite(DAN, 'Dan', 'Dan as Ada quotes him.', cite(CAROL, 'Carol', 'Carol answers Dan.')),
      ),
    });
    await sendAndSettle(cms, SOURCE);

    assert.equal(held(cms).length, 4, 'the native comment, Dan, Ada and Carol');
    assert.equal(byUrl(cms, ownPage), undefined, 'this site’s own comment is not copied');
    assert.equal(byUrl(cms, REPLY_POST_URL), undefined, 'nor is its own reply post');
    const dan = byUrl(cms, DAN);
    assert.equal(dan?.id, direct?.id, 'Dan is the one held from his own webmention');
    assert.equal(dan?.via, undefined);
    assert.equal(dan?.content.html, '<p>Dan on his own.</p>', 'and keeps his own words');
    assert.equal(
      byUrl(cms, CAROL)?.inReplyTo,
      dan?.id,
      'a reply nested under him threads under him',
    );

    pages.set(SOURCE, { status: 410 });
    await sendAndSettle(cms, SOURCE);
    assert.ok(byUrl(cms, DAN) !== undefined, 'what the source did not bring, it does not take');
  });

  it('hands a nested reply over to its own webmention when that page sends one', async () => {
    const cms = await site();
    pages.set(SOURCE, { body: source(cite(CAROL, 'Carol', 'Carol answers.')) });
    await sendAndSettle(cms, SOURCE);
    const nested = byUrl(cms, CAROL);

    pages.set(CAROL, {
      body: `<article class="h-entry"><a class="u-in-reply-to" href="${SOURCE}">re</a>
        <a class="u-in-reply-to" href="${POST_URL}">re</a>
        <div class="e-content"><p>Carol on her own.</p></div></article>`,
    });
    await sendAndSettle(cms, CAROL);

    const carol = held(cms).filter((one) => one.url === CAROL);
    assert.equal(carol.length, 1, 'still one Carol');
    assert.equal(carol[0]?.id, nested?.id);
    assert.equal(carol[0]?.via, undefined, 'held from her own page now');

    pages.set(SOURCE, { body: source() });
    await sendAndSettle(cms, SOURCE);
    assert.ok(byUrl(cms, CAROL) !== undefined, 'so the source dropping her does not delete her');
  });
});

describe('a nested reply two pages carry', () => {
  const OTHER = 'https://eve.example/2026/09/also/';

  function otherSource(...nested: string[]): string {
    return `<html><body><article class="h-entry">
      <a class="p-author h-card" href="https://eve.example/">Eve</a>
      <a class="u-url" href="${OTHER}">permalink</a>
      <a class="u-in-reply-to" href="${POST_URL}">re</a>
      <div class="e-content"><p>Eve replies.</p></div>
      ${nested.join('')}
    </article></body></html>`;
  }

  it('passes to the other page when the first drops it, approval and all', async () => {
    const cms = await site();
    pages.set(SOURCE, { body: source(cite(CAROL, 'Carol', 'Carol answers.')) });
    await sendAndSettle(cms, SOURCE);
    pages.set(OTHER, { body: otherSource(cite(CAROL, 'Carol', 'Carol answers.')) });
    await sendAndSettle(cms, OTHER);
    await approveAll(cms);
    const carol = byUrl(cms, CAROL);
    assert.equal(carol?.via, SOURCE);

    pages.set(SOURCE, { body: source() });
    await sendAndSettle(cms, SOURCE);

    const after = byUrl(cms, CAROL);
    assert.equal(after?.id, carol?.id, 'the same Carol');
    assert.equal(after?.status, 'approved');
    assert.equal(after?.via, OTHER, 'carried by the page that still carries her');
    assert.equal(after?.inReplyTo, byUrl(cms, OTHER)?.id, 'and threaded under it');
  });

  it('passes from what is stored, reading no other page, and through a rebuild', async () => {
    const cms = await site();
    pages.set(SOURCE, { body: source(cite(CAROL, 'Carol', 'Carol answers.')) });
    await sendAndSettle(cms, SOURCE);
    pages.set(OTHER, { body: otherSource(cite(CAROL, 'Carol', 'Carol answers.')) });
    await sendAndSettle(cms, OTHER);
    await approveAll(cms);
    rebuildCommentIndexes(records(cms));

    requested.length = 0;
    pages.set(SOURCE, { body: source() });
    await sendAndSettle(cms, SOURCE);

    assert.deepEqual(
      requested.filter((url) => url !== SOURCE),
      [],
      'only the source sent again is read',
    );
    assert.equal(byUrl(cms, CAROL)?.via, OTHER);
    assert.equal(byUrl(cms, CAROL)?.status, 'approved');

    pages.set(OTHER, { body: otherSource() });
    await sendAndSettle(cms, OTHER);
    assert.equal(byUrl(cms, CAROL), undefined, 'gone once the last page carrying her drops her');
  });

  it('stays with its first page when another that also carried it drops it', async () => {
    const cms = await site();
    pages.set(SOURCE, { body: source(cite(CAROL, 'Carol', 'Carol answers.')) });
    await sendAndSettle(cms, SOURCE);
    pages.set(OTHER, { body: otherSource(cite(CAROL, 'Carol', 'Carol answers.')) });
    await sendAndSettle(cms, OTHER);

    pages.set(OTHER, { body: otherSource() });
    await sendAndSettle(cms, OTHER);
    assert.equal(byUrl(cms, CAROL)?.via, SOURCE);

    pages.set(SOURCE, { body: source() });
    await sendAndSettle(cms, SOURCE);
    assert.equal(byUrl(cms, CAROL), undefined, 'the page that dropped her no longer carries her');
  });

  it('is deleted when no other page held on the post carries it', async () => {
    const cms = await site();
    pages.set(SOURCE, { body: source(cite(CAROL, 'Carol', 'Carol answers.')) });
    await sendAndSettle(cms, SOURCE);
    pages.set(OTHER, { body: otherSource() });
    await sendAndSettle(cms, OTHER);

    pages.set(SOURCE, { body: source() });
    await sendAndSettle(cms, SOURCE);

    assert.equal(byUrl(cms, CAROL), undefined);
  });
});

describe('a nested reply with a long name', () => {
  it('keeps the name to one line of a form’s length', async () => {
    const cms = await site();
    const name = `Carol\nBcc: someone@example.com ${'x'.repeat(5000)}`;
    pages.set(SOURCE, { body: source(cite(CAROL, name, 'Carol answers.')) });
    await sendAndSettle(cms, SOURCE);

    const carol = byUrl(cms, CAROL);
    assert.ok(carol !== undefined);
    assert.ok(carol.author.name.length <= 80, `a name of ${String(carol.author.name.length)}`);
    assert.doesNotMatch(carol.author.name, /[\r\n]/);
  });
});

describe('a nested reply naming a webmention that is not a reply', () => {
  it('leaves an approved like as it is, and the carrier cannot take it away', async () => {
    const cms = await site();
    pages.set(DAN, {
      body: `<article class="h-entry"><a class="p-author h-card" href="https://dan.example/">Dan</a>
        <a class="u-like-of" href="${POST_URL}">liked</a></article>`,
    });
    await sendAndSettle(cms, DAN);
    const like = byUrl(cms, DAN);
    assert.equal(like?.kind, 'like');
    await updateComment(records(cms), like?.id ?? '', { status: 'approved' });

    pages.set(SOURCE, { body: source(cite(DAN, 'Mallory', 'Words Dan never wrote.')) });
    await sendAndSettle(cms, SOURCE);

    const after = byUrl(cms, DAN);
    assert.equal(after?.kind, 'like');
    assert.equal(after?.via, undefined);
    assert.equal(after?.author.name, 'Dan');
    assert.equal(after?.content.html, '');
    const page = await (await cms.app.request('/2026/09/hello-world/')).text();
    assert.doesNotMatch(page, /Words Dan never wrote\./);

    pages.set(SOURCE, { body: source() });
    await sendAndSettle(cms, SOURCE);
    assert.equal(byUrl(cms, DAN)?.status, 'approved');
  });

  it('leaves an approved like alone when a checker says to throw the nested reply away', async () => {
    const cms = await site({
      checker: {
        check: ({ comment }) => (comment.author.name === 'Mallory' ? 'discard' : 'unknown'),
      },
    });
    const like = await addComment(records(cms), {
      ...nativeComment(),
      source: 'webmention',
      kind: 'like',
      status: 'approved',
      author: { name: 'Dan', url: 'https://dan.example/', email: null, avatar: null },
      content: { markdown: '', html: '' },
      url: DAN,
    });
    pages.set(SOURCE, { body: source(cite(DAN, 'Mallory', 'Words Dan never wrote.')) });
    await sendAndSettle(cms, SOURCE);
    assert.equal(byUrl(cms, DAN)?.id, like.id);
  });

  it('leaves an approved RSVP on an event as it is', async () => {
    const cms = await site();
    pages.set(DAN, {
      body: `<article class="h-entry"><a class="p-author h-card" href="https://dan.example/">Dan</a>
        <a class="u-in-reply-to" href="${EVENT_URL}">camp</a>
        <data class="p-rsvp" value="yes">yes</data></article>`,
    });
    await sendAndSettle(cms, DAN, EVENT_URL);
    const rsvp = byUrl(cms, DAN, '/2026/09/camp/');
    assert.equal(rsvp?.rsvp, 'yes');
    await updateComment(records(cms), rsvp?.id ?? '', { status: 'approved' });

    pages.set(SOURCE, { body: sourceTo(EVENT_URL, cite(DAN, 'Mallory', 'Forged RSVP words.')) });
    await sendAndSettle(cms, SOURCE, EVENT_URL);

    const after = byUrl(cms, DAN, '/2026/09/camp/');
    assert.equal(after?.kind, rsvp?.kind);
    assert.equal(after?.rsvp, 'yes');
    assert.equal(after?.via, undefined);
    assert.equal(after?.author.name, 'Dan');
  });
});

describe('a webmention from a carried reply’s own URL', () => {
  it('leaves an approved carried reply with its carrier when its URL answers 404', async () => {
    const cms = await site();
    pages.set(SOURCE, { body: source(cite(CAROL, 'Carol', 'Carol answers.')) });
    await sendAndSettle(cms, SOURCE);
    await approveAll(cms);

    await sendAndSettle(cms, CAROL);

    const carol = byUrl(cms, CAROL);
    assert.ok(carol !== undefined, 'the carried reply is still held');
    assert.equal(carol.via, SOURCE);
    assert.equal(carol.status, 'approved');
  });

  it('keeps a reply whose URL is a fragment on the carrier page as the carrier wrote it', async () => {
    const cms = await site();
    const fragment = `${SOURCE}#comment-5`;
    pages.set(SOURCE, { body: source(cite(fragment, 'Carol', 'Carol answers.')) });
    await sendAndSettle(cms, SOURCE);
    await approveAll(cms);

    await sendAndSettle(cms, fragment);

    const carol = byUrl(cms, fragment);
    assert.equal(carol?.author.name, 'Carol');
    assert.equal(carol?.content.html, '<p>Carol answers.</p>');
    assert.equal(carol?.via, SOURCE);
  });

  it('keeps it as the carrier wrote it when the carrier names no url of its own', async () => {
    const cms = await site();
    const fragment = `${SOURCE}#comment-5`;
    const carrier = source(cite(fragment, 'Carol', 'Carol answers.'));
    pages.set(SOURCE, {
      body: carrier.replace(`<a class="u-url" href="${SOURCE}">permalink</a>`, ''),
    });
    await sendAndSettle(cms, SOURCE);
    await approveAll(cms);

    await sendAndSettle(cms, fragment);

    const carol = byUrl(cms, fragment);
    assert.equal(carol?.author.name, 'Carol');
    assert.equal(carol?.via, SOURCE);
  });

  it('sends the reply’s own page to the moderators when a forged copy of it was filed as spam', async () => {
    const cms = await site();
    pages.set(SOURCE, { body: source(cite(CAROL, 'Carol', 'Forged Carol.')) });
    await sendAndSettle(cms, SOURCE);
    await updateComment(records(cms), byUrl(cms, CAROL)?.id ?? '', { status: 'spam' });

    pages.set(CAROL, {
      body: `<article class="h-entry"><a class="p-author h-card" href="https://carol.example/">Carol</a>
        <a class="u-in-reply-to" href="${POST_URL}">re</a>
        <div class="e-content"><p>Carol on her own.</p></div></article>`,
    });
    await sendAndSettle(cms, CAROL);

    const carol = byUrl(cms, CAROL);
    assert.equal(carol?.content.html, '<p>Carol on her own.</p>');
    assert.equal(carol?.via, undefined);
    assert.equal(carol?.status, 'pending');
  });
});

describe('a source that carries many replies', () => {
  const many = (count: number): string[] =>
    Array.from({ length: count }, (_, n) =>
      cite(`https://p${String(n)}.example/${String(n)}`, `P${String(n)}`, `Reply ${String(n)}.`),
    );

  it('brings in no more than twenty of them', async () => {
    const cms = await site();
    pages.set(SOURCE, { body: source(...many(50)) });
    await sendAndSettle(cms, SOURCE);

    assert.equal(held(cms).filter((one) => one.via === SOURCE).length, 20);
  });

  it('sends the moderators one email listing them, and asks the checker once', async () => {
    const provider = createMemoryMailProvider();
    let checked = 0;
    const cms = await site({
      mail: { provider, backoffMs: () => 0, logger: { info: () => {}, warn: () => {} } },
      checker: {
        check: () => {
          checked += 1;
          return 'unknown';
        },
      },
    });
    writeUsers(cms.config.dataDir, [{ username: 'ada', email: 'ada@example.com' }]);
    pages.set(SOURCE, { body: source(...many(50)) });

    await sendAndSettle(cms, SOURCE);
    await cms.notifications.settled();
    await cms.mail.settled();

    assert.equal(checked, 1);
    assert.equal(provider.sent.length, 1);
    const [message] = provider.sent;
    assert.match(message?.text ?? '', /Ada replies\./);
    assert.match(message?.text ?? '', /https:\/\/p0\.example\/0/);
    assert.match(message?.text ?? '', /Reply 19\./);
    assert.match(message?.html ?? '', /Reply 19\./);
  });

  it('files the replies a spam source carries as spam without asking about each', async () => {
    let checked = 0;
    const cms = await site({
      checker: {
        check: () => {
          checked += 1;
          return 'spam';
        },
      },
    });
    pages.set(SOURCE, { body: source(...many(3)) });
    await sendAndSettle(cms, SOURCE);

    assert.equal(checked, 1);
    assert.deepEqual(
      held(cms).map((one) => one.status),
      ['spam', 'spam', 'spam', 'spam'],
    );
  });

  it('sends one email when only the replies it carries are new', async () => {
    const provider = createMemoryMailProvider();
    const cms = await site({
      mail: { provider, backoffMs: () => 0, logger: { info: () => {}, warn: () => {} } },
    });
    writeUsers(cms.config.dataDir, [{ username: 'ada', email: 'ada@example.com' }]);
    pages.set(SOURCE, { body: source() });
    await sendAndSettle(cms, SOURCE);
    await cms.notifications.settled();
    await cms.mail.settled();
    provider.clear();

    pages.set(SOURCE, { body: source(...many(5)) });
    await sendAndSettle(cms, SOURCE);
    await cms.notifications.settled();
    await cms.mail.settled();

    assert.equal(provider.sent.length, 1);
    assert.match(provider.sent[0]?.text ?? '', /Reply 0\./);
    assert.match(provider.sent[0]?.text ?? '', /Reply 4\./);
  });
});

describe('a nested reply whose author link is not a web address', () => {
  it('is stored with no author URL', async () => {
    const cms = await site();
    const carol = cite(CAROL, 'Carol', 'Carol answers.').replace(
      'href="https://carol.example/"',
      'href="javascript:alert(1)"',
    );
    pages.set(SOURCE, { body: source(carol) });
    await sendAndSettle(cms, SOURCE);

    const stored = byUrl(cms, CAROL);
    assert.ok(stored !== undefined);
    assert.equal(stored.author.url, null);
  });
});

function nativeComment(values: Partial<NewComment> = {}): NewComment {
  return {
    permalink: '/2026/09/hello-world/',
    source: 'comment',
    kind: 'reply',
    status: 'approved',
    author: { name: 'Bob', url: null, email: null, avatar: null },
    content: { markdown: 'Bob says so.', html: '<p>Bob says so.</p>' },
    submitted: '2026-09-19T10:00:00.000Z',
    addressHash: null,
    inReplyTo: null,
    url: null,
    notify: false,
    ...values,
  };
}

/** Wait until neither half of the service has anything left to do. */
async function quiet(cms: Cms): Promise<void> {
  for (let round = 0; round < 20; round += 1) {
    await Promise.all(echoes);
    await new Promise((resolve) => setImmediate(resolve));
    await cms.webmentions.settled();
  }
}

const TO_UPSTREAM = { source: REPLY_POST_URL, target: UPSTREAM };

describe('sending a salmention (TASK-320)', () => {
  const onReplyPost = (values: Partial<NewComment> = {}): NewComment =>
    nativeComment({ permalink: '/2026/09/re-upstream/', ...values });

  it('re-sends a reply post’s webmention when a reply under it comes, changes or goes (AC #1)', async () => {
    const cms = await site({ webmentionsSend: true });
    await quiet(cms);
    assert.deepEqual(sent, [], 'a boot is not news');

    const reply = await addComment(records(cms), onReplyPost());
    await quiet(cms);
    assert.deepEqual(sent, [TO_UPSTREAM], 'a reply came');

    const page = await (await cms.app.request('/2026/09/re-upstream/')).text();
    const carried = sourceEntry(
      readSourcePage(page, REPLY_POST_URL),
      (url) => url === UPSTREAM,
      NOW,
    ).replies;
    assert.deepEqual(
      carried.map((one) => one.url),
      [`${BASE_URL}/comment/${reply.id}/`],
      'and its page carries the reply inside its h-entry, as a receiver reads it',
    );

    await updateComment(records(cms), reply.id, { status: 'approved' });
    await quiet(cms);
    assert.equal(sent.length, 1, 'nothing a reader sees changed, so nothing is sent');

    await updateComment(records(cms), reply.id, {
      content: { markdown: 'Bob thinks again.', html: '<p>Bob thinks again.</p>' },
    });
    await quiet(cms);
    assert.equal(sent.length, 2, 'it changed');

    await updateComment(records(cms), reply.id, { status: 'spam' });
    await quiet(cms);
    assert.deepEqual(sent.at(-1), TO_UPSTREAM);
    assert.equal(sent.length, 3, 'it went');
  });

  it('re-sends from a comment’s page to the webmention reply it answers', async () => {
    const cms = await site({ webmentionsSend: true });
    const webmention = await addComment(
      records(cms),
      nativeComment({ source: 'webmention', url: UPSTREAM }),
    );
    const native = await addComment(records(cms), nativeComment({ inReplyTo: webmention.id }));
    await quiet(cms);
    assert.deepEqual(sent, [], 'a comment with no replies under it has nothing to tell');

    await addComment(records(cms), nativeComment({ inReplyTo: native.id }));
    await quiet(cms);
    assert.deepEqual(sent, [{ source: `${BASE_URL}/comment/${native.id}/`, target: UPSTREAM }]);
  });

  it('starts a post brought over from another site at the replies it arrived with', async () => {
    const cms = await site({ webmentionsSend: true, migrated: true });
    await addComment(records(cms), onReplyPost());
    await quiet(cms);
    assert.deepEqual(sent, [], 'what it arrived with is not news');

    await addComment(records(cms), onReplyPost({ submitted: '2026-09-20T11:00:00.000Z' }));
    await quiet(cms);
    assert.deepEqual(sent, [TO_UPSTREAM], 'a reply after that is');
  });

  it('sends nothing when the setting is off', async () => {
    const cms = await site({ webmentionsSend: false });
    await addComment(records(cms), onReplyPost());
    await quiet(cms);
    assert.deepEqual(sent, []);
  });

  it('stops when two salmention sites answer each other (AC #5)', async () => {
    const cms = await site({
      webmentionsSend: true,
      checker: { check: () => Promise.resolve('ham') },
    });
    echoTo = cms;
    const reply = await addComment(records(cms), onReplyPost());
    // The upstream page answers this site's reply post in turn, shows it with
    // the reply under it, and sends its webmention back each time it is told.
    pages.set(UPSTREAM, {
      body: `<article class="h-entry"><a class="u-url" href="${UPSTREAM}">up</a>
        <a class="u-in-reply-to" href="${REPLY_POST_URL}">answering it back</a>
        ${cite(REPLY_POST_URL, 'Me', 'Answering them.', cite(`${BASE_URL}/comment/${reply.id}/`, 'Bob', 'Bob says so.'))}
        <div class="e-content"><p>Upstream.</p></div></article>`,
    });
    await quiet(cms);

    assert.equal(
      sent.length,
      2,
      'once for the reply, once for the upstream page’s answer appearing under it',
    );
    assert.equal(
      cms.admin.listCommentsFor('/2026/09/re-upstream/').length,
      2,
      'and nothing of its own was copied back',
    );
  });

  it('sends no more than a few times an hour, however often the replies change (AC #5)', async () => {
    const cms = await site({ webmentionsSend: true });
    const reply = await addComment(records(cms), onReplyPost());
    for (let edit = 0; edit < SALMENTION_LIMIT * 2; edit += 1) {
      await updateComment(records(cms), reply.id, {
        content: { markdown: `Edit ${String(edit)}`, html: `<p>Edit ${String(edit)}</p>` },
      });
      await quiet(cms);
    }
    assert.equal(sent.length, SALMENTION_LIMIT);
  });
});
