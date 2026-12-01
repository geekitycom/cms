import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { gifWithMetadata, pngWithMetadata } from '../__testing__/metadata.ts';
import { parseDocument } from '../content/parser.ts';
import { settleImageVariants } from '../images/variants.ts';
import { issueTokens } from '../indieauth/tokens.ts';
import type { Cms } from '../index.ts';
import { SITE } from '../site/namespace.ts';
import { findUser } from '../site/users.ts';
import type { HostLookup } from '../util/public-address.ts';
import { citedCard } from './__testing__/editor-form.ts';
import { csrfField, FIRST_ADMIN, sandbox, signedIn } from './__testing__/harness.ts';
import type { Browser } from './__testing__/harness.ts';

const box = sandbox();

const GIPHY = 'https://giphy.com/gifs/theinnernette-happy-dance-3o7TKSjRrfIPjeiVyM';
const GIF = 'https://media.giphy.com/media/3o7TKSjRrfIPjeiVyM/giphy.gif';
const WORDS = 'https://words.example/post';
const ARTICLE = 'https://essays.example/the-idea/';
const INTRANET = 'https://intranet.example/secret/';
const READABLE = 'https://readable.example/post';
const UNREADABLE = 'https://bearblog.example/discover/';

let articleTitle = 'The Idea of Slop';
const pagesFetched: string[] = [];

let gif: Uint8Array;

const lookup: HostLookup = (host) =>
  Promise.resolve(host === new URL(INTRANET).hostname ? ['10.0.0.7'] : ['203.0.113.7']);

const original = globalThis.fetch;
globalThis.fetch = ((input: string | URL | Request) => {
  const url = new URL(new Request(input).url);
  pagesFetched.push(url.href);
  if (url.href === ARTICLE) {
    return Promise.resolve(
      new Response(`<title>${articleTitle}</title><meta name="author" content="Ann Essayist">`, {
        headers: { 'content-type': 'text/html' },
      }),
    );
  }
  if (url.href === INTRANET) {
    return Promise.resolve(
      new Response('<title>Internal</title>', { headers: { 'content-type': 'text/html' } }),
    );
  }
  if (url.origin + url.pathname === 'https://giphy.com/services/oembed') {
    return Promise.resolve(
      new Response(
        JSON.stringify({
          type: 'photo',
          title: 'Happy Dance GIF - Find & Share on GIPHY',
          author_name: 'Nette',
          url: GIF,
          width: 40,
          height: 20,
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
    );
  }
  if (url.href === GIF) {
    return Promise.resolve(new Response(gif, { headers: { 'content-type': 'image/gif' } }));
  }
  if (url.href === READABLE) {
    return Promise.resolve(
      new Response(
        '<title>What the page says</title><meta name="author" content="Page Author"><meta name="description" content="Its own words.">',
        { headers: { 'content-type': 'text/html' } },
      ),
    );
  }
  if (url.href === WORDS) {
    return Promise.resolve(
      new Response('<title>Only words</title>', { headers: { 'content-type': 'text/html' } }),
    );
  }
  return Promise.reject(new TypeError('fetch failed'));
}) as typeof fetch;

const warn = console.warn;

before(async () => {
  gif = await gifWithMetadata();
  console.warn = () => undefined;
});

after(async () => {
  await box.cleanup();
  globalThis.fetch = original;
  console.warn = warn;
});

function post(name: string, lines: string[]): string {
  return [
    '---',
    "date: '2026-09-10T09:00:00Z'",
    `permalink: /2026/09/${name}/`,
    ...lines,
    '---',
    '',
    `The post called ${name}.`,
    '',
  ].join('\n');
}

async function site(files: Record<string, string>): Promise<{ cms: Cms; contentDir: string }> {
  const contentDir = await box.dir('geekity-cited-preview-content-');
  for (const [relative, contents] of Object.entries(files)) {
    const file = path.join(contentDir, ...relative.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents, 'utf8');
  }
  const cms = await box.open({
    contentDir,
    dataDir: await box.dir('geekity-cited-preview-data-'),
    hostLookup: lookup,
    federation: { allowPrivateAddress: true },
  });
  await cms.replyContexts.settled();
  return { cms, contentDir };
}

function respondingGroup(editor: string): string {
  const found = /name="link-verb"[\s\S]*?id="editor-body"/.exec(editor)?.[0];
  assert.ok(found !== undefined, 'the editor has a Link form');
  return found;
}

function fieldsOf(editor: string): [string, string][] {
  const fields: [string, string][] = [];
  for (const match of editor.matchAll(/<input\b[^>]*>/g)) {
    const tag = match[0];
    const name = /\sname="([^"]*)"/.exec(tag)?.[1];
    if (name === undefined) continue;
    const type = /\stype="([^"]*)"/.exec(tag)?.[1] ?? 'text';
    if ((type === 'checkbox' || type === 'radio') && !/\schecked\b/.test(tag)) continue;
    if (type === 'file' || type === 'submit') continue;
    fields.push([name, decode(/\svalue="([^"]*)"/.exec(tag)?.[1] ?? '')]);
  }
  for (const match of editor.matchAll(
    /<textarea\b[^>]*name="([^"]*)"[^>]*>([\s\S]*?)<\/textarea>/g,
  )) {
    fields.push([match[1] ?? '', decode(match[2] ?? '')]);
  }
  for (const match of editor.matchAll(/<select\b[^>]*name="([^"]*)"[^>]*>([\s\S]*?)<\/select>/g)) {
    const selected = /<option value="([^"]*)"[^>]*\sselected/.exec(match[2] ?? '')?.[1] ?? '';
    fields.push([match[1] ?? '', decode(selected)]);
  }
  return fields;
}

function decode(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

async function save(
  agent: Browser,
  slug: string,
  change: (fields: [string, string][]) => [string, string][],
): Promise<void> {
  const editor = await (await agent.get(`/admin/posts/${slug}`)).text();
  const response = await agent.post(
    `/admin/posts/${slug}`,
    change([...fieldsOf(editor), ['action', 'update']]),
  );
  assert.equal(response.status, 303, await response.clone().text());
}

async function frontMatter(contentDir: string, name: string): Promise<string> {
  return readFile(path.join(contentDir, 'posts', `2026-09-10-${name}.md`), 'utf8');
}

describe('the editor’s preview of a cited page', () => {
  let cms: Cms;
  let contentDir: string;
  let agent: Browser;

  before(async () => {
    ({ cms, contentDir } = await site({
      'posts/2026-09-10-gif.md': post('gif', [`repost-of: ${GIPHY}`]),
      'posts/2026-09-10-words.md': post('words', [`like-of: ${WORDS}`]),
      'posts/2026-09-10-hidden.md': post('hidden', [`like-of: ${WORDS}`, 'preview: false']),
    }));
    agent = await signedIn(cms);
  });

  it('shows the stored card under the cited URL, with a named remove control', async () => {
    const group = respondingGroup(await (await agent.get('/admin/posts/gif')).text());

    const afterInput = group.slice(group.indexOf('id="editor-repost-of"'));
    const card = citedCard(afterInput) ?? '';
    assert.ok(card !== '', 'the card is under the cited address');
    assert.match(
      card,
      /<img\b[^>]*\bsrc="\/uploads\/cited\/[0-9a-f]{16}\.gif" alt="" width="40" height="20"/,
    );
    assert.match(card, /Happy Dance GIF/);
    const toggle = /<input\b[^>]*\bid="editor-preview-repost-of"[^>]*>/.exec(card)?.[0] ?? '';
    assert.match(toggle, /\btype="checkbox"/);
    assert.match(toggle, /\bname="preview" value="hide"[^>]*>$/);
    assert.doesNotMatch(toggle, /\schecked\b/);
    assert.match(
      card,
      /<label\b[^>]*\bfor="editor-preview-repost-of"[^>]*><span aria-hidden="true">×<\/span><span class="[^"]+">Remove the preview of Happy Dance GIF<\/span><\/label>/,
    );
  });

  it('shows the name of a cited page with no picture, and no preview toggle', async () => {
    const group = respondingGroup(await (await agent.get('/admin/posts/words')).text());

    assert.equal(new Map(fieldsOf(group)).get('cited-link-name'), 'Only words');
    assert.equal(citedCard(group), undefined);
    assert.doesNotMatch(group, /name="preview"/);
  });

  it('writes preview: false when the preview is removed, and the page shows the plain citation', async () => {
    await save(agent, 'gif', (fields) => [...fields, ['preview', 'hide']]);

    assert.match(await frontMatter(contentDir, 'gif'), /^preview: false$/m);
    const page = await (await cms.app.request('/2026/09/gif/')).text();
    assert.doesNotMatch(page, /uploads\/cited|cite-photo|cite-thumb/);
    const feed = await (await cms.app.request('/feed/json/')).text();
    assert.doesNotMatch(feed, /uploads\/cited/);

    const group = respondingGroup(await (await agent.get('/admin/posts/gif')).text());
    assert.match(group, /name="preview" value="hide" checked\b/);
  });

  it('shows it again when the box is cleared, and takes the key out', async () => {
    await save(agent, 'gif', (fields) => fields.filter(([name]) => name !== 'preview'));

    assert.doesNotMatch(await frontMatter(contentDir, 'gif'), /preview:/);
    const page = await (await cms.app.request('/2026/09/gif/')).text();
    assert.match(
      page,
      /<a class="cite-photo" href="[^"]+"><img class="u-photo" src="\/uploads\/cited\//,
    );
  });

  it('keeps a removed preview removed when the editor shows no card for it', async () => {
    await save(agent, 'hidden', (fields) => fields);

    assert.match(await frontMatter(contentDir, 'hidden'), /^preview: false$/m);
  });

  it('opens a post that cites a page on the Link form', async () => {
    const editor = await (await agent.get('/admin/posts/gif')).text();

    assert.match(editor, /<input type="hidden" name="kind" value="link" \/>/);
  });
});

describe('a new post that reposts a GIF', () => {
  it('gets its picture after the save names it, and shows it until the author removes it', async () => {
    const { cms, contentDir } = await site({});
    const agent = await signedIn(cms);
    const csrf = csrfField(await (await agent.get('/admin/posts/new?kind=note')).text());
    assert.ok(csrf !== undefined);

    const response = await agent.post('/admin/posts/new', {
      csrf_token: csrf,
      action: 'publish',
      'repost-of': GIPHY,
    });
    assert.equal(response.status, 303, await response.clone().text());
    await cms.replyContexts.settled();

    const slug = (response.headers.get('location') ?? '').replace('/admin/posts/', '');
    assert.equal(slug, 'reposted-happy-dance-gif');
    assert.equal((await readdir(path.join(contentDir, 'uploads', 'cited'))).length, 1);
    const editor = await (await agent.get(`/admin/posts/${slug}`)).text();
    assert.notEqual(citedCard(respondingGroup(editor)), undefined);
  });
});

describe('reading a cited page from the editor before a save', () => {
  let cms: Cms;
  let contentDir: string;
  let agent: Browser;
  let csrf: string;

  before(async () => {
    ({ cms, contentDir } = await site({}));
    agent = await signedIn(cms);
    csrf = csrfField(await (await agent.get('/admin/posts/new?kind=link')).text()) ?? '';
    assert.notEqual(csrf, '');
  });

  async function previewOf(url: string, property: string): Promise<Response> {
    return agent.post('/admin/cited-preview', { csrf_token: csrf, url, property });
  }

  it('answers with the card the editor shows: name, author and picture', async () => {
    const response = await previewOf(GIPHY, 'repost-of');

    assert.equal(response.status, 200);
    const card = await response.text();
    const fields = new Map(fieldsOf(card));
    assert.equal(fields.get('cited-repost-of-name'), 'Happy Dance GIF');
    assert.equal(fields.get('cited-repost-of-author-name'), 'Nette');
    assert.match(card, /<img\b[^>]*\bsrc="\/uploads\/cited\/[0-9a-f]{16}\.gif"/);
    assert.match(card, /<input\b[^>]*\bid="editor-preview-repost-of"[^>]*\bname="preview"/);
    assert.doesNotMatch(card, /<html|<nav/, 'the card alone, with no admin chrome');
  });

  it('says so when the page cannot be read', async () => {
    const card = await (await previewOf('https://gone.example/page', 'like-of')).text();

    assert.match(
      card,
      /could not be read\. Fill in what it says, or the post will call it a page on gone\.example\./,
    );
  });

  it('reads no page on a private address', async () => {
    const card = await (await previewOf(INTRANET, 'bookmark-of')).text();

    assert.match(card, /could not be read/);
    assert.ok(!pagesFetched.includes(INTRANET), 'the private page was never requested');
  });

  it('refuses an address that is no web address, or a field that cites nothing', async () => {
    assert.equal((await previewOf('javascript:alert(1)', 'like-of')).status, 400);
    assert.equal((await previewOf(WORDS, 'title')).status, 400);
  });

  it('refuses a post with no CSRF token', async () => {
    const response = await agent.post('/admin/cited-preview', { url: WORDS, property: 'like-of' });

    assert.equal(response.status, 403);
  });

  it('refuses a visitor who is not signed in', async () => {
    const response = await cms.app.request('/admin/cited-preview', {
      method: 'POST',
      body: new URLSearchParams({ url: WORDS, property: 'like-of' }),
    });

    assert.equal(response.status, 302);
    assert.match(response.headers.get('location') ?? '', /\/admin\/login/);
  });

  it('names a post saved after the read after the page, with no second read', async () => {
    assert.match(await (await previewOf(ARTICLE, 'bookmark-of')).text(), /The Idea of Slop/);
    articleTitle = 'Retitled since';

    const response = await agent.post('/admin/posts/new', {
      csrf_token: csrf,
      action: 'publish',
      kind: 'link',
      'link-verb': 'bookmark-of',
      'link-url': ARTICLE,
    });
    assert.equal(response.status, 303, await response.clone().text());
    await cms.replyContexts.settled();

    const slug = (response.headers.get('location') ?? '').replace('/admin/posts/', '');
    assert.equal(slug, 'bookmarked-the-idea-of-slop');
    assert.equal(
      cms.replyContexts.known(ARTICLE, await cms.settings.values(SITE))?.name,
      'The Idea of Slop',
      'not read again',
    );
    const feed = await (await cms.app.request('/feed/json/')).text();
    assert.match(feed, /Bookmarked .*The Idea of Slop/);
    const [file] = (await readdir(path.join(contentDir, 'posts'))).filter((name) =>
      name.endsWith(`${slug}.md`),
    );
    assert.ok(file !== undefined, 'the post was written');
    const permalink = /^permalink: (\S+)$/m.exec(
      await readFile(path.join(contentDir, 'posts', file), 'utf8'),
    )?.[1];
    const object = (await (
      await cms.app.request(permalink ?? '', {
        headers: { accept: 'application/activity+json' },
      })
    ).json()) as { content?: string };
    assert.match(object.content ?? '', />The Idea of Slop<\/a>/);
  });
});

describe('correcting what the editor says of a cited page', () => {
  let cms: Cms;
  let contentDir: string;
  let agent: Browser;
  let csrf: string;

  before(async () => {
    ({ cms, contentDir } = await site({
      'posts/2026-09-10-both.md': post('both', [
        'like-of: https://nobody.example/liked',
        'bookmark-of:',
        `  url: ${ARTICLE}`,
        '  name: The Idea of Slop',
      ]),
      'posts/2026-09-10-described.md': post('described', [
        'like-of:',
        `  url: ${WORDS}`,
        '  name: Only words',
        '  text: What the page said.',
        '  mood: kept',
        '  author:',
        '    name: Pat',
        '    handle: pat@words.example',
        '  photo:',
        '    url: https://words.example/cover.png',
        '    width: 40',
        '    height: 20',
        '    kind: thumbnail',
      ]),
    }));
    agent = await signedIn(cms);
    csrf = csrfField(await (await agent.get('/admin/posts/new?kind=link')).text()) ?? '';
    assert.notEqual(csrf, '');
  });

  async function preview(url: string, property: string): Promise<Map<string, string>> {
    const response = await agent.post('/admin/cited-preview', {
      csrf_token: csrf,
      url,
      property,
      fields: 'link',
    });
    assert.equal(response.status, 200);
    return new Map(fieldsOf(await response.text()));
  }

  async function publish(fields: Record<string, string>): Promise<string> {
    const response = await agent.post('/admin/posts/new', {
      csrf_token: csrf,
      action: 'publish',
      kind: 'link',
      ...fields,
    });
    assert.equal(response.status, 303, await response.clone().text());
    await cms.replyContexts.settled();
    return (response.headers.get('location') ?? '').replace('/admin/posts/', '');
  }

  async function saved(
    slug: string,
  ): Promise<{ permalink: string; extra: Record<string, unknown> }> {
    const posts = path.join(contentDir, 'posts');
    const [file] = (await readdir(posts)).filter((name) => name.endsWith(`-${slug}.md`));
    assert.ok(file !== undefined, `no post ends in ${slug}.md`);
    const text = await readFile(path.join(posts, file), 'utf8');
    return parseDocument(text, { path: `posts/${file}` });
  }

  it('offers empty fields to fill in when the page cannot be read', async () => {
    const fields = await preview(UNREADABLE, 'like-of');

    assert.equal(fields.get('cited-link-url'), UNREADABLE);
    for (const name of ['name', 'text', 'author-name', 'author-url', 'photo', 'photo-alt']) {
      assert.equal(fields.get(`cited-link-${name}`), '', `cited-link-${name} is there and empty`);
    }
  });

  it('fills the fields from what a page says about itself', async () => {
    const fields = await preview(READABLE, 'bookmark-of');

    assert.equal(fields.get('cited-link-name'), 'What the page says');
    assert.equal(fields.get('cited-link-text'), 'Its own words.');
  });

  it('publishes what the author wrote of a page that cannot be read, everywhere the post goes', async () => {
    const slug = await publish({
      'link-verb': 'like-of',
      'link-url': UNREADABLE,
      'cited-link-url': UNREADABLE,
      'cited-link-name': 'Discover',
      'cited-link-text': 'The most popular posts on Bear.',
      'cited-link-author-name': 'Bear',
      'cited-link-author-url': 'https://bearblog.example/',
      'cited-link-photo': 'https://bearblog.example/cover.png',
      'cited-link-photo-alt': 'A bear reading',
    });

    assert.equal(slug, 'liked-discover');
    const post = await saved(slug);
    assert.deepEqual(post.extra['like-of'], {
      url: UNREADABLE,
      name: 'Discover',
      text: 'The most popular posts on Bear.',
      author: { name: 'Bear', url: 'https://bearblog.example/' },
      photo: { url: 'https://bearblog.example/cover.png', alt: 'A bear reading' },
    });
    const feed = await (await cms.app.request('/feed/json/')).text();
    assert.match(feed, /Liked .*Discover/);
    const editor = new Map(fieldsOf(await (await agent.get(`/admin/posts/${slug}`)).text()));
    assert.equal(editor.get('cited-link-name'), 'Discover');
    assert.equal(editor.get('cited-link-photo-alt'), 'A bear reading');
    const source = (await (
      await cms.app.request(
        `/_geekity/micropub?q=source&url=${encodeURIComponent(new URL(post.permalink, cms.config.baseUrl).href)}`,
        { headers: { authorization: `Bearer ${await token()}` } },
      )
    ).json()) as { properties: Record<string, unknown[]> };
    assert.match(JSON.stringify(source.properties['like-of']), /"name":\["Discover"\]/);
  });

  it('keeps what the author typed over what a read of the page found', async () => {
    assert.equal(
      (await preview(READABLE, 'bookmark-of')).get('cited-link-name'),
      'What the page says',
    );

    const slug = await publish({
      'link-verb': 'bookmark-of',
      'link-url': READABLE,
      'cited-link-url': READABLE,
      'cited-link-name': 'What I call it',
      'cited-link-text': '',
      'cited-link-author-name': '',
      'cited-link-author-url': '',
      'cited-link-photo': '',
      'cited-link-photo-alt': '',
    });

    assert.equal(slug, 'bookmarked-what-i-call-it');
    assert.deepEqual((await saved(slug)).extra['bookmark-of'], {
      url: READABLE,
      name: 'What I call it',
    });
  });

  it('writes a bare address when every field is empty', async () => {
    const nobody = 'https://nobody.example/page';
    const slug = await publish({
      'link-verb': 'repost-of',
      'link-url': nobody,
      'cited-link-url': nobody,
      'cited-link-name': '',
      'cited-link-text': '',
      'cited-link-author-name': '',
      'cited-link-author-url': '',
      'cited-link-photo': '',
      'cited-link-photo-alt': '',
    });

    assert.equal((await saved(slug)).extra['repost-of'], nobody);
  });

  it('keeps the keys the editor does not show, and what was measured of the picture', async () => {
    await save(agent, 'described', (fields) =>
      fields.map(([name, value]): [string, string] =>
        name === 'cited-link-name'
          ? [name, 'Words, renamed']
          : name === 'cited-link-photo-alt'
            ? [name, 'A cover']
            : [name, value],
      ),
    );

    assert.deepEqual((await saved('described')).extra['like-of'], {
      url: WORDS,
      name: 'Words, renamed',
      text: 'What the page said.',
      mood: 'kept',
      author: { name: 'Pat', handle: 'pat@words.example' },
      photo: {
        url: 'https://words.example/cover.png',
        width: 40,
        height: 20,
        kind: 'thumbnail',
        alt: 'A cover',
      },
    });
  });

  it('gives each address the post cites its own fields', async () => {
    await save(agent, 'both', (fields) =>
      fields.map(([name, value]): [string, string] =>
        name === 'cited-bookmark-of-name' ? [name, 'An essay'] : [name, value],
      ),
    );

    const { extra } = await saved('both');
    assert.equal(extra['like-of'], 'https://nobody.example/liked');
    assert.deepEqual(extra['bookmark-of'], { url: ARTICLE, name: 'An essay' });
  });

  it('drops the old details when the address changes', async () => {
    const moved = 'https://moved.example/elsewhere';
    await save(agent, 'described', (fields) =>
      fields.map(([name, value]): [string, string] =>
        name === 'link-url' ? [name, moved] : [name, value],
      ),
    );

    assert.equal((await saved('described')).extra['like-of'], moved);
  });

  it('measures a picture chosen from the media library', async () => {
    const upload = await agent.upload(
      '/admin/uploads',
      csrf,
      { name: 'cover.png', type: 'image/png', bytes: await pngWithMetadata() },
      'file',
      { images: '1' },
    );
    const { url } = (await upload.json()) as { url: string };
    await settleImageVariants(cms.config);

    const slug = await publish({
      'link-verb': 'like-of',
      'link-url': UNREADABLE,
      'cited-link-url': UNREADABLE,
      'cited-link-name': 'Pictured',
      'cited-link-photo': url,
      'cited-link-photo-alt': 'Noise',
    });

    assert.deepEqual((await saved(slug)).extra['like-of'], {
      url: UNREADABLE,
      name: 'Pictured',
      photo: { url, width: 40, height: 20, alt: 'Noise' },
    });
  });

  it('refuses a picture that is neither in the media library nor on the web', async () => {
    const response = await agent.post('/admin/posts/new', {
      csrf_token: csrf,
      action: 'publish',
      kind: 'link',
      'link-verb': 'like-of',
      'link-url': UNREADABLE,
      'cited-link-url': UNREADABLE,
      'cited-link-photo': '/uploads/2026/01/missing.png',
    });

    assert.equal(response.status, 400);
    assert.match(
      await response.text(),
      /A picture is an image in the media library or a web address/,
    );
  });

  async function token(): Promise<string> {
    const ada = findUser(cms.config.dataDir, FIRST_ADMIN.username);
    assert.ok(ada !== undefined);
    const { accessToken } = await issueTokens(
      cms.config.dataDir,
      {
        clientId: 'https://app.example/',
        redirectUri: 'https://app.example/callback',
        codeChallenge: { method: 'S256', value: 'unused' },
        userId: ada.id,
        me: `${cms.config.baseUrl}/author/${ada.username}/`,
        scopes: ['create'],
      },
      new Date(),
    );
    return accessToken;
  }
});
