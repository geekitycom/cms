import assert from 'node:assert/strict';
import { after, afterEach, describe, it } from 'node:test';

import { isPrivateHost, publicHost } from '../util/public-address.ts';
import type { HostLookup } from '../util/public-address.ts';
import { fetchReplyContext, readReplyContext } from './reply-context.ts';

const TARGET = 'https://them.example/2026/09/their-post/';

/** What each host in the make-believe web resolves to. */
const ADDRESSES: Record<string, string[]> = {
  'them.example': ['203.0.113.10'],
  'plain.example': ['203.0.113.11'],
  'inside.example': ['10.0.0.5'],
  'sneaky.example': ['203.0.113.12', '127.0.0.1'],
  'youtube.com': ['203.0.113.20'],
  'www.youtube.com': ['203.0.113.20'],
  'm.youtube.com': ['203.0.113.20'],
  'youtu.be': ['203.0.113.21'],
  'www.tiktok.com': ['203.0.113.22'],
  'www.reddit.com': ['203.0.113.23'],
  'giphy.com': ['203.0.113.24'],
  'www.giphy.com': ['203.0.113.24'],
  'scripting.com': ['203.0.113.25'],
};

const lookup: HostLookup = (hostname) => {
  const found = ADDRESSES[hostname];
  return found === undefined
    ? Promise.reject(new Error(`getaddrinfo ENOTFOUND ${hostname}`))
    : Promise.resolve(found);
};

/** Every URL the stubbed web was asked for. */
const requested: string[] = [];
let answer: (request: Request) => Response | Promise<Response> = () =>
  new Response('missing', { status: 404 });

const original = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const request = new Request(input, init);
  requested.push(request.url);
  return answer(request);
}) as typeof fetch;

after(() => {
  globalThis.fetch = original;
});

afterEach(() => {
  requested.length = 0;
  answer = () => new Response('missing', { status: 404 });
});

function html(body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
  });
}

const H_ENTRY = `<!doctype html>
<html><head><title>Their site</title></head>
<body>
  <article class="h-entry">
    <h1 class="p-name">Growing tomatoes</h1>
    <a class="p-author h-card" href="https://them.example/">Pat Them</a>
    <time class="dt-published" datetime="2026-09-01T12:00:00Z">1 September</time>
    <div class="e-content"><p>Tomatoes want sun, water and patience.</p></div>
  </article>
</body></html>`;

describe('readReplyContext', () => {
  it('reads an h-entry’s name, author and published date', () => {
    assert.deepEqual(readReplyContext(H_ENTRY, TARGET), {
      url: TARGET,
      name: 'Growing tomatoes',
      text: 'Tomatoes want sun, water and patience.',
      author: { name: 'Pat Them', url: 'https://them.example/' },
      published: '2026-09-01T12:00:00.000Z',
    });
  });

  it('gives a note no name, only its words, since its name is its text', () => {
    const note = `<div class="h-entry"><p class="e-content p-name">Just a quick thought.</p></div>`;

    assert.deepEqual(readReplyContext(note, TARGET), {
      url: TARGET,
      text: 'Just a quick thought.',
    });
  });

  it('implies no name for an entry that has other text properties, as mf2 says', () => {
    const wiki = `<div class="mw-body h-entry">
      <h1>reply-context</h1>
      <nav>Tools Actions History</nav>
      <div class="p-summary">A reply context is the display of what a reply is in reply to.</div>
      <div class="e-content">A reply context is the display of what a reply is in reply to. More.</div>
    </div>`;

    assert.deepEqual(readReplyContext(wiki, TARGET), {
      url: TARGET,
      text: 'A reply context is the display of what a reply is in reply to. More.',
    });
  });

  it('cuts a long text to a short excerpt', () => {
    const words = Array.from({ length: 200 }, (_, at) => `word${String(at)}`).join(' ');
    const context = readReplyContext(
      `<div class="h-entry"><div class="e-content">${words}</div></div>`,
      TARGET,
    );

    assert.ok(context !== undefined);
    assert.ok((context.text ?? '').length < 400, 'the excerpt is short');
    assert.match(context.text ?? '', /^word0 word1 .* …$/);
  });

  it('falls back to the page title and description when there is no h-entry', () => {
    const page = `<html><head>
      <title>A plain page</title>
      <meta name="description" content="What the page is about.">
    </head><body><p>Hello.</p></body></html>`;

    assert.deepEqual(readReplyContext(page, TARGET), {
      url: TARGET,
      name: 'A plain page',
      text: 'What the page is about.',
    });
  });

  it('reads the Open Graph title and description when the plain ones are missing', () => {
    const page = `<html><head>
      <meta property="og:title" content="Shared title">
      <meta property="og:description" content="Shared words.">
    </head></html>`;

    assert.deepEqual(readReplyContext(page, TARGET), {
      url: TARGET,
      name: 'Shared title',
      text: 'Shared words.',
    });
  });

  it('prefers og:title to the page title', () => {
    const page = `<html><head>
      <title>Shared title - Their site</title>
      <meta property="og:title" content="Shared title">
    </head></html>`;

    assert.deepEqual(readReplyContext(page, TARGET), { url: TARGET, name: 'Shared title' });
  });

  it('treats a title that is only a site suffix as no title', () => {
    for (const title of ['- YouTube', '| Their site', ' – Their site', '· Site']) {
      assert.equal(readReplyContext(`<title>${title}</title>`, TARGET), undefined, title);
      assert.equal(
        readReplyContext(`<meta property="og:title" content="${title}">`, TARGET),
        undefined,
        title,
      );
    }
    assert.deepEqual(
      readReplyContext('<meta property="og:title" content="- YouTube"><title>Real</title>', TARGET),
      { url: TARGET, name: 'Real' },
    );
  });

  it('keeps a title that only contains a separator', () => {
    assert.deepEqual(readReplyContext('<title>Tomatoes - a guide</title>', TARGET), {
      url: TARGET,
      name: 'Tomatoes - a guide',
    });
  });

  it('has nothing to say about a page with no entry, title or description', () => {
    assert.equal(readReplyContext('<p>just words</p>', TARGET), undefined);
  });

  it('keeps markup from the target as text rather than as markup', () => {
    const hostile = `<div class="h-entry">
      <h1 class="p-name">&lt;script&gt;alert(1)&lt;/script&gt;</h1>
      <div class="e-content"><p>Hi <img src=x onerror="alert(2)"></p></div>
    </div>`;
    const context = readReplyContext(hostile, TARGET);

    assert.equal(context?.name, '<script>alert(1)</script>');
    assert.doesNotMatch(context?.text ?? '', /onerror/);
  });
});

describe('fetchReplyContext', () => {
  it('fetches and reads a target that publishes an h-entry', async () => {
    answer = () => html(H_ENTRY);

    const fetched = await fetchReplyContext(TARGET, { lookup });

    assert.deepEqual(fetched, {
      ok: true,
      context: readReplyContext(H_ENTRY, TARGET),
    });
    assert.deepEqual(requested, [TARGET]);
  });

  it('reads a page’s metadata when it has no h-entry', async () => {
    answer = () => html('<title>Just a page</title><meta name="description" content="About it.">');

    const fetched = await fetchReplyContext('https://plain.example/page', { lookup });

    assert.deepEqual(fetched, {
      ok: true,
      context: { url: 'https://plain.example/page', name: 'Just a page', text: 'About it.' },
    });
  });

  it('reads a page in the character set it names', async () => {
    const page = H_ENTRY.replace('Pat Them', 'René Thém');
    answer = () =>
      new Response(
        Uint8Array.from(page, (char) => char.charCodeAt(0)),
        {
          headers: { 'content-type': 'text/html; charset=windows-1252' },
        },
      );

    const fetched = await fetchReplyContext(TARGET, { lookup });

    assert.ok(fetched.ok);
    assert.equal(fetched.context.author?.name, 'René Thém');
  });

  it('gives up on a target it cannot reach', async () => {
    answer = () => Promise.reject(new TypeError('fetch failed'));

    const fetched = await fetchReplyContext(TARGET, { lookup });

    assert.deepEqual(fetched, { ok: false, reason: 'fetch failed' });
  });

  it('gives up on a host that does not resolve, without fetching', async () => {
    const fetched = await fetchReplyContext('https://nowhere.example/', { lookup });

    assert.equal(fetched.ok, false);
    assert.deepEqual(requested, []);
  });

  it('gives up on a target that answers an error', async () => {
    answer = () => new Response('gone', { status: 410 });

    assert.deepEqual(await fetchReplyContext(TARGET, { lookup }), {
      ok: false,
      reason: 'answered 410',
    });
  });

  it('gives up on a target that is too slow', async () => {
    answer = (request) => untilAborted(request);

    const started = Date.now();
    const fetched = await fetchReplyContext(TARGET, { lookup, timeoutMs: 50 });

    assert.equal(fetched.ok, false);
    assert.ok(Date.now() - started < 2_000, 'it did not wait on the target');
  });

  it('reads the head of a target bigger than the limit, and nothing past the limit', async () => {
    const head = `<title>Big</title>${'x'.repeat(1_000 - '<title>Big</title>'.length)}`;
    const page = `${head}<meta name="description" content="Past the limit">${'x'.repeat(5_000)}`;

    for (const headers of [{}, { 'content-length': String(page.length) }]) {
      answer = () => html(page, headers);

      assert.deepEqual(await fetchReplyContext(TARGET, { lookup, maxBytes: 1_000 }), {
        ok: true,
        context: { url: TARGET, name: 'Big' },
      });
    }
  });

  it('does not trust an h-entry on a page it read only part of', async () => {
    answer = () => html(`${H_ENTRY}${'x'.repeat(5_000)}`);

    assert.deepEqual(await fetchReplyContext(TARGET, { lookup, maxBytes: H_ENTRY.length + 10 }), {
      ok: true,
      context: { url: TARGET, name: 'Their site' },
    });
  });

  it('stops reading an endless target at the limit', async () => {
    const encoder = new TextEncoder();
    let sent = 0;
    let cancelled = false;
    answer = () =>
      new Response(
        new ReadableStream(
          {
            pull(controller) {
              const next = encoder.encode(sent === 0 ? '<title>Endless</title>' : 'x'.repeat(100));
              sent += next.length;
              controller.enqueue(next);
            },
            cancel() {
              cancelled = true;
            },
          },
          { highWaterMark: 0 },
        ),
        { headers: { 'content-type': 'text/html' } },
      );

    assert.deepEqual(await fetchReplyContext(TARGET, { lookup, maxBytes: 1_000 }), {
      ok: true,
      context: { url: TARGET, name: 'Endless' },
    });
    assert.ok(cancelled, 'the rest of the body was cancelled');
    assert.ok(sent <= 1_100, `pulled ${String(sent)} bytes`);
  });

  it('gives up on a big target whose head says nothing', async () => {
    answer = () => html(`<p>${'x'.repeat(5_000)}</p>`);

    assert.deepEqual(await fetchReplyContext(TARGET, { lookup, maxBytes: 1_000 }), {
      ok: false,
      reason: 'nothing to show',
    });
  });

  it('gives up on a target that is not a web page', async () => {
    answer = () =>
      new Response('{"title":"json"}', { headers: { 'content-type': 'application/json' } });

    assert.deepEqual(await fetchReplyContext(TARGET, { lookup }), {
      ok: false,
      reason: 'not an HTML page',
    });
  });

  it('gives up on a page it can read nothing from', async () => {
    answer = () => html('<p>nothing to name</p>');

    assert.deepEqual(await fetchReplyContext(TARGET, { lookup }), {
      ok: false,
      reason: 'nothing to show',
    });
  });

  it('refuses anything but http and https', async () => {
    const fetched = await fetchReplyContext('ftp://them.example/file', { lookup });

    assert.deepEqual(fetched, { ok: false, reason: 'not an http or https URL' });
    assert.deepEqual(requested, []);
  });

  it('refuses a private address written out, without fetching', async () => {
    for (const target of [
      'http://127.0.0.1/',
      'http://localhost:3000/',
      'http://192.168.1.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]/',
    ]) {
      assert.deepEqual(await fetchReplyContext(target, { lookup }), {
        ok: false,
        reason: 'not a public address',
      });
    }
    assert.deepEqual(requested, []);
  });

  it('refuses a name that resolves to a private address, without fetching', async () => {
    for (const target of ['https://inside.example/', 'https://sneaky.example/']) {
      assert.deepEqual(await fetchReplyContext(target, { lookup }), {
        ok: false,
        reason: 'not a public address',
      });
    }
    assert.deepEqual(requested, []);
  });

  it('refuses a redirect to a private address, and does not follow it', async () => {
    answer = (request) =>
      request.url === TARGET
        ? new Response(null, { status: 302, headers: { location: 'http://10.1.2.3/admin' } })
        : html(H_ENTRY);

    assert.deepEqual(await fetchReplyContext(TARGET, { lookup }), {
      ok: false,
      reason: 'not a public address',
    });
    assert.deepEqual(requested, [TARGET]);
  });

  it('follows a redirect to a public page and reads it', async () => {
    const moved = 'https://plain.example/new-home';
    answer = (request) =>
      request.url === TARGET
        ? new Response(null, { status: 301, headers: { location: moved } })
        : html('<title>New home</title>');

    const fetched = await fetchReplyContext(TARGET, { lookup });

    assert.deepEqual(fetched, { ok: true, context: { url: TARGET, name: 'New home' } });
    assert.deepEqual(requested, [TARGET, moved]);
  });
});

describe('fetchReplyContext with oEmbed', () => {
  const PAGE = 'https://plain.example/watch?v=1';
  const OEMBED = 'https://plain.example/oembed?url=watch';

  function json(body: unknown, type = 'application/json'): Response {
    return new Response(JSON.stringify(body), { headers: { 'content-type': type } });
  }

  function pageWith(head: string, body = ''): string {
    return `<html><head>${head}
      <link rel="alternate" type="application/json+oembed" href="/oembed?url=watch">
    </head><body>${body}</body></html>`;
  }

  const GENERIC = pageWith(
    `<title>- YouTube</title>
     <meta property="og:title" content="Filled by script">
     <meta name="description" content="What the video is about.">`,
  );

  it('reads the oEmbed title and author ahead of the page title and og:title', async () => {
    answer = (request) =>
      request.url === PAGE
        ? html(GENERIC)
        : json({
            version: '1.0',
            type: 'video',
            title: 'How to grow tomatoes',
            author_name: 'Pat Them',
            author_url: 'https://plain.example/@pat',
            html: '<iframe src="https://plain.example/embed"></iframe><script>alert(1)</script>',
          });

    const fetched = await fetchReplyContext(PAGE, { lookup });

    assert.deepEqual(fetched, {
      ok: true,
      context: {
        url: PAGE,
        name: 'How to grow tomatoes',
        text: 'What the video is about.',
        author: { name: 'Pat Them', url: 'https://plain.example/@pat' },
      },
    });
    assert.deepEqual(requested, [PAGE, OEMBED]);
  });

  it('keeps an author with no page when author_url is not a web address', async () => {
    answer = (request) =>
      request.url === PAGE
        ? html(GENERIC)
        : json({ title: 'A video', author_name: 'Pat', author_url: 'javascript:alert(1)' });

    const fetched = await fetchReplyContext(PAGE, { lookup });

    assert.ok(fetched.ok);
    assert.deepEqual(fetched.context.author, { name: 'Pat' });
  });

  it('takes the oEmbed author alongside the page title when oEmbed has no title', async () => {
    answer = (request) =>
      request.url === PAGE
        ? html(pageWith('<title>A toot</title>'))
        : json({ author_name: 'Pat', author_url: 'https://plain.example/@pat' });

    const fetched = await fetchReplyContext(PAGE, { lookup });

    assert.deepEqual(fetched, {
      ok: true,
      context: {
        url: PAGE,
        name: 'A toot',
        author: { name: 'Pat', url: 'https://plain.example/@pat' },
      },
    });
  });

  it('describes a page that has nothing but its oEmbed', async () => {
    answer = (request) =>
      request.url === PAGE ? html(pageWith('')) : json({ title: 'Only oEmbed' });

    assert.deepEqual(await fetchReplyContext(PAGE, { lookup }), {
      ok: true,
      context: { url: PAGE, name: 'Only oEmbed' },
    });
  });

  it('falls back to the page title when the oEmbed endpoint fails', async () => {
    for (const failure of [
      () => new Response('gone', { status: 404 }),
      () => Promise.reject(new TypeError('fetch failed')),
      () => json('not an object'),
      () => new Response('{not json', { headers: { 'content-type': 'application/json' } }),
      () => html('<title>Not JSON</title>'),
    ]) {
      answer = (request) =>
        request.url === PAGE ? html(pageWith('<title>The page title</title>')) : failure();

      assert.deepEqual(await fetchReplyContext(PAGE, { lookup }), {
        ok: true,
        context: { url: PAGE, name: 'The page title' },
      });
    }
  });

  it('reads the oEmbed link from the head of a page bigger than the limit', async () => {
    answer = (request) =>
      request.url === PAGE
        ? html(pageWith('<title>- YouTube</title>', 'x'.repeat(5_000)))
        : json({ title: 'A long video', author_name: 'Pat' });

    assert.deepEqual(await fetchReplyContext(PAGE, { lookup, maxBytes: 1_000 }), {
      ok: true,
      context: { url: PAGE, name: 'A long video', author: { name: 'Pat' } },
    });
    assert.deepEqual(requested, [PAGE, OEMBED]);
  });

  it('does not read an oEmbed endpoint bigger than the byte limit', async () => {
    const page = pageWith('<title>Small page</title>');
    answer = (request) =>
      request.url === PAGE ? html(page) : json({ title: 'x'.repeat(page.length * 2) });

    assert.deepEqual(await fetchReplyContext(PAGE, { lookup, maxBytes: page.length + 10 }), {
      ok: true,
      context: { url: PAGE, name: 'Small page' },
    });
  });

  it('gives the oEmbed endpoint only what is left of the one timeout', async () => {
    answer = (request) =>
      request.url === PAGE ? html(pageWith('<title>Patient page</title>')) : untilAborted(request);

    const started = Date.now();
    const fetched = await fetchReplyContext(PAGE, { lookup, timeoutMs: 100 });

    assert.deepEqual(fetched, { ok: true, context: { url: PAGE, name: 'Patient page' } });
    assert.ok(Date.now() - started < 2_000, 'it did not wait on the endpoint');
  });

  it('never fetches an oEmbed endpoint on a private address', async () => {
    answer = () =>
      html(`<title>Sneaky</title>
        <link rel="alternate" type="application/json+oembed" href="http://10.0.0.5/oembed">`);

    assert.deepEqual(await fetchReplyContext(PAGE, { lookup }), {
      ok: true,
      context: { url: PAGE, name: 'Sneaky' },
    });
    assert.deepEqual(requested, [PAGE]);
  });

  it('finds the endpoint under the spellings providers use', async () => {
    for (const link of [
      '<link rel="alternate" type="text/json+oembed" href="/oembed?url=watch">',
      '<link rel="alternative" type="application/json+oembed" href="/oembed?url=watch">',
    ]) {
      answer = (request) =>
        request.url === PAGE
          ? html(`<title>Generic</title>${link}`)
          : json({ title: 'Named by oEmbed' });

      assert.deepEqual(await fetchReplyContext(PAGE, { lookup }), {
        ok: true,
        context: { url: PAGE, name: 'Named by oEmbed' },
      });
    }
  });

  it('ignores an XML oEmbed endpoint, reading only JSON', async () => {
    answer = () =>
      html(`<title>XML only</title>
        <link rel="alternate" type="text/xml+oembed" href="/oembed.xml">`);

    assert.deepEqual(await fetchReplyContext(PAGE, { lookup }), {
      ok: true,
      context: { url: PAGE, name: 'XML only' },
    });
    assert.deepEqual(requested, [PAGE]);
  });

  it('does not ask oEmbed about a page with an h-entry', async () => {
    answer = (request) =>
      request.url === TARGET
        ? html(
            H_ENTRY.replace(
              '</head>',
              '<link rel="alternate" type="application/json+oembed" href="/oembed"></head>',
            ),
          )
        : json({ title: 'Not this' });

    const fetched = await fetchReplyContext(TARGET, { lookup });

    assert.deepEqual(fetched, { ok: true, context: readReplyContext(H_ENTRY, TARGET) });
    assert.deepEqual(requested, [TARGET]);
  });
});

describe('fetchReplyContext with a known oEmbed provider', () => {
  const BOT_CHECK = `<html><head><title> - YouTube</title></head>
    <body><p>Sign in to confirm you’re not a bot</p></body></html>`;

  const VIDEO = {
    title: 'How to grow tomatoes',
    author_name: 'Matt Talks Tech',
    author_url: 'https://www.youtube.com/@MattTalksTech',
    html: '<iframe src="https://www.youtube.com/embed/abc"></iframe>',
  };

  function json(body: unknown): Response {
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  }

  function endpointFor(endpoint: string, target: string): string {
    const url = new URL(endpoint);
    url.searchParams.set('format', 'json');
    url.searchParams.set('url', target);
    return url.href;
  }

  function serve(page: () => Response, oembed: unknown, endpoint: string): void {
    answer = (request) =>
      new URL(request.url).pathname === new URL(endpoint).pathname &&
      new URL(request.url).host === new URL(endpoint).host
        ? json(oembed)
        : page();
  }

  it('asks YouTube’s endpoint for a watch, shorts or youtu.be URL, and not the page', async () => {
    for (const target of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtube.com/watch?v=dQw4w9WgXcQ&t=42',
      'https://m.youtube.com/watch?feature=share&v=dQw4w9WgXcQ',
      'https://www.youtube.com/shorts/abc_DEF-123',
      'https://youtu.be/dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ?si=share',
    ]) {
      requested.length = 0;
      serve(() => html(BOT_CHECK), VIDEO, 'https://www.youtube.com/oembed');

      assert.deepEqual(
        await fetchReplyContext(target, { lookup }),
        {
          ok: true,
          context: {
            url: target,
            name: 'How to grow tomatoes',
            author: { name: 'Matt Talks Tech', url: 'https://www.youtube.com/@MattTalksTech' },
          },
        },
        target,
      );
      assert.deepEqual(requested, [endpointFor('https://www.youtube.com/oembed', target)], target);
    }
  });

  it('asks TikTok’s, Reddit’s and Giphy’s endpoints, and not their pages', async () => {
    for (const [target, endpoint, generic] of [
      [
        'https://www.tiktok.com/@someone/video/7312345678901234567',
        'https://www.tiktok.com/oembed',
        '<title>TikTok - Make Your Day</title>',
      ],
      [
        'https://www.reddit.com/r/selfhosted/comments/1abcde/my_little_server/',
        'https://www.reddit.com/oembed',
        '<title>Reddit</title>',
      ],
      [
        'https://giphy.com/gifs/cat-kitten-3o7TKSjRrfIPjeiVyM',
        'https://giphy.com/services/oembed',
        '<title>Cat Kitten GIF - Find &amp; Share on GIPHY</title>',
      ],
      [
        'https://www.giphy.com/gifs/3o7TKSjRrfIPjeiVyM',
        'https://giphy.com/services/oembed',
        '<title>GIF - Find &amp; Share on GIPHY</title>',
      ],
    ] as const) {
      requested.length = 0;
      serve(() => html(generic), { title: 'The real title', author_name: 'someone' }, endpoint);

      assert.deepEqual(
        await fetchReplyContext(target, { lookup }),
        { ok: true, context: { url: target, name: 'The real title', author: { name: 'someone' } } },
        target,
      );
      assert.deepEqual(requested, [endpointFor(endpoint, target)], target);
    }
  });

  it('names a Giphy GIF from the endpoint’s photo answer', async () => {
    const target = 'https://giphy.com/gifs/cat-kitten-3o7TKSjRrfIPjeiVyM';
    serve(
      () => html('<title>Cat Kitten GIF - Find &amp; Share on GIPHY</title>'),
      {
        type: 'photo',
        version: '1.0',
        title: 'Cat Kitten GIF',
        author_name: 'Pat Them',
        author_url: 'https://giphy.com/pat',
        url: 'https://media.giphy.com/media/3o7TKSjRrfIPjeiVyM/giphy.gif',
        width: 480,
        height: 270,
      },
      'https://giphy.com/services/oembed',
    );

    assert.deepEqual(await fetchReplyContext(target, { lookup }), {
      ok: true,
      context: {
        url: target,
        name: 'Cat Kitten GIF',
        author: { name: 'Pat Them', url: 'https://giphy.com/pat' },
      },
      picture: { url: 'https://media.giphy.com/media/3o7TKSjRrfIPjeiVyM/giphy.gif', kind: 'photo' },
    });
  });

  it('names a known provider’s URL from its endpoint even when the page would be refused', async () => {
    const target = 'https://www.reddit.com/r/selfhosted/comments/1abcde/my_little_server/';
    serve(
      () => new Response('blocked', { status: 403 }),
      { title: 'My little server', author_name: 'someone' },
      'https://www.reddit.com/oembed',
    );

    assert.deepEqual(await fetchReplyContext(target, { lookup }), {
      ok: true,
      context: { url: target, name: 'My little server', author: { name: 'someone' } },
    });
    assert.deepEqual(requested, [endpointFor('https://www.reddit.com/oembed', target)]);
  });

  it('reads the page when the known endpoint fails or names nothing', async () => {
    const target = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    const endpoint = endpointFor('https://www.youtube.com/oembed', target);
    for (const failure of [
      () => new Response('gone', { status: 404 }),
      () => Promise.reject(new TypeError('fetch failed')),
      () => json({ type: 'video', html: '<iframe></iframe>' }),
      () => json({ title: '‮', author_name: ' ' }),
    ]) {
      requested.length = 0;
      answer = (request) =>
        request.url === target
          ? html(`<title>- YouTube</title>
              <meta property="og:title" content="From the page">
              <link rel="alternate" type="application/json+oembed" href="${endpoint}">`)
          : failure();

      assert.deepEqual(await fetchReplyContext(target, { lookup }), {
        ok: true,
        context: { url: target, name: 'From the page' },
      });
      assert.deepEqual(requested, [endpoint, target], 'the page’s own link is not asked again');
    }
  });

  it('keeps the page’s refusal when the known endpoint fails too', async () => {
    const target = 'https://www.reddit.com/r/selfhosted/comments/1abcde/my_little_server/';
    answer = () => new Response('blocked', { status: 403 });

    assert.deepEqual(await fetchReplyContext(target, { lookup }), {
      ok: false,
      reason: 'answered 403',
    });
    assert.deepEqual(requested, [endpointFor('https://www.reddit.com/oembed', target), target]);
  });

  it('reads an h-entry on the page when the known endpoint names nothing', async () => {
    const target = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    answer = (request) =>
      request.url === target ? html(H_ENTRY) : new Response('gone', { status: 404 });

    assert.deepEqual(await fetchReplyContext(target, { lookup }), {
      ok: true,
      context: readReplyContext(H_ENTRY, target),
    });
  });

  it('asks nothing more of a provider or a page the table does not know', async () => {
    for (const target of [
      'https://plain.example/watch?v=dQw4w9WgXcQ',
      'https://www.youtube.com/@MattTalksTech',
      'https://www.youtube.com/watch',
      'https://www.tiktok.com/@someone',
      'https://www.reddit.com/r/selfhosted/',
      'https://giphy.com/someone',
      'https://giphy.com/gifs/',
    ]) {
      requested.length = 0;
      answer = () => html('<title>Just the page</title>');

      assert.deepEqual(
        await fetchReplyContext(target, { lookup }),
        { ok: true, context: { url: target, name: 'Just the page' } },
        target,
      );
      assert.deepEqual(requested, [target], target);
    }
  });

  it('holds the known endpoint and the page to the one timeout', async () => {
    const target = 'https://youtu.be/dQw4w9WgXcQ';
    for (const slow of ['endpoint', 'page']) {
      answer = (request) =>
        (request.url === target) === (slow === 'page')
          ? untilAborted(request)
          : request.url === target
            ? html('<title>Patient page</title>')
            : new Response('gone', { status: 404 });

      const started = Date.now();
      const fetched = await fetchReplyContext(target, { lookup, timeoutMs: 100 });

      assert.equal(fetched.ok, false, slow);
      assert.ok(Date.now() - started < 2_000, `it did not wait on the ${slow}`);
    }
  });
});

describe('fetchReplyContext and the cited page’s picture', () => {
  const GIF = 'https://media.giphy.com/media/3o7TKSjRrfIPjeiVyM/giphy.gif';
  const THUMBNAIL = 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg';
  /** YouTube's large still of the same video, tried before the thumbnail. */
  const LARGER = { url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg', width: 1280 };

  function json(body: unknown): Response {
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  }

  function endpointAnswers(oembed: unknown, page = '<title>The page</title>'): void {
    answer = (request) =>
      /oembed/.test(new URL(request.url).pathname) ? json(oembed) : html(page);
  }

  it('keeps a photo answer’s image as the picture itself', async () => {
    const target = 'https://giphy.com/gifs/cat-kitten-3o7TKSjRrfIPjeiVyM';
    endpointAnswers({ type: 'photo', title: 'Cat Kitten GIF', url: GIF, width: 480, height: 270 });

    assert.deepEqual(await fetchReplyContext(target, { lookup }), {
      ok: true,
      context: { url: target, name: 'Cat Kitten GIF' },
      picture: { url: GIF, kind: 'photo' },
    });
  });

  it('keeps a video answer’s thumbnail, marked as a video', async () => {
    const target = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    endpointAnswers({
      type: 'video',
      title: 'Never Gonna Give You Up',
      thumbnail_url: THUMBNAIL,
      thumbnail_width: 480,
      thumbnail_height: 360,
      html: '<iframe></iframe>',
    });

    const fetched = await fetchReplyContext(target, { lookup });

    assert.ok(fetched.ok);
    assert.deepEqual(fetched.picture, {
      url: THUMBNAIL,
      kind: 'thumbnail',
      video: true,
      larger: LARGER,
    });
  });

  it('takes a thumbnail when a photo answer has no image of its own', async () => {
    const target = 'https://giphy.com/gifs/cat-kitten-3o7TKSjRrfIPjeiVyM';
    endpointAnswers({ type: 'photo', title: 'Cat', thumbnail_url: THUMBNAIL });

    const fetched = await fetchReplyContext(target, { lookup });

    assert.ok(fetched.ok);
    assert.deepEqual(fetched.picture, { url: THUMBNAIL, kind: 'thumbnail', larger: LARGER });
  });

  it('falls back to the page’s og:image, resolved against the page', async () => {
    const target = 'https://plain.example/articles/beans';
    answer = () =>
      html(`<title>Beans</title>
        <meta property="og:image" content="/images/beans.jpg">`);

    const fetched = await fetchReplyContext(target, { lookup });

    assert.ok(fetched.ok);
    assert.deepEqual(fetched.picture, {
      url: 'https://plain.example/images/beans.jpg',
      kind: 'thumbnail',
    });
  });

  it('marks an og:image a video’s when the page says it is a video', async () => {
    const target = 'https://plain.example/watch/9';
    answer = () =>
      html(`<title>A clip</title>
        <meta property="og:type" content="video.other">
        <meta property="og:image" content="https://cdn.plain.example/9.jpg">`);

    const fetched = await fetchReplyContext(target, { lookup });

    assert.ok(fetched.ok);
    assert.deepEqual(fetched.picture, {
      url: 'https://cdn.plain.example/9.jpg',
      kind: 'thumbnail',
      video: true,
    });
  });

  it('keeps an og:image beside an h-entry', async () => {
    answer = () =>
      html(H_ENTRY.replace('<title>', '<meta property="og:image" content="/tomato.png"><title>'));

    const fetched = await fetchReplyContext(TARGET, { lookup });

    assert.ok(fetched.ok);
    assert.equal(fetched.context.name, 'Growing tomatoes');
    assert.deepEqual(fetched.picture, {
      url: 'https://them.example/tomato.png',
      kind: 'thumbnail',
    });
  });

  it('prefers oEmbed’s thumbnail to the page’s og:image', async () => {
    const target = 'https://plain.example/watch?v=1';
    answer = (request) =>
      request.url === target
        ? html(`<meta property="og:image" content="/og.jpg">
            <link rel="alternate" type="application/json+oembed" href="/oembed">`)
        : json({ type: 'video', title: 'Clip', thumbnail_url: THUMBNAIL });

    const fetched = await fetchReplyContext(target, { lookup });

    assert.ok(fetched.ok);
    assert.deepEqual(fetched.picture, {
      url: THUMBNAIL,
      kind: 'thumbnail',
      video: true,
      larger: LARGER,
    });
  });

  it('keeps no picture that is not an http or https address', async () => {
    const target = 'https://plain.example/page';
    for (const image of ['javascript:alert(1)', 'data:image/gif;base64,R0lGODlh', '']) {
      answer = () => html(`<title>Page</title><meta property="og:image" content="${image}">`);

      const fetched = await fetchReplyContext(target, { lookup });

      assert.ok(fetched.ok, image);
      assert.equal(fetched.picture, undefined, image);
    }
  });

  it('has no picture when nothing names one', async () => {
    answer = () => html('<title>Words only</title>');

    const fetched = await fetchReplyContext('https://plain.example/words', { lookup });

    assert.ok(fetched.ok);
    assert.equal('picture' in fetched, false);
  });
});

describe('fetchReplyContext and Twitter card pictures', () => {
  it('takes twitter:image when the page has no og:image', async () => {
    for (const name of ['twitter:image', 'twitter:image:src']) {
      answer = () =>
        html(
          `<title>Card only</title><meta name="${name}" content="https://cdn.plain.example/card.png">`,
        );

      const fetched = await fetchReplyContext('https://plain.example/card', { lookup });

      assert.ok(fetched.ok, name);
      assert.deepEqual(
        fetched.picture,
        { url: 'https://cdn.plain.example/card.png', kind: 'thumbnail' },
        name,
      );
    }
  });

  it('prefers og:image to twitter:image', async () => {
    answer = () =>
      html(`<title>Both</title>
        <meta name="twitter:image" content="https://cdn.plain.example/card.png">
        <meta property="og:image" content="https://cdn.plain.example/og.png">`);

    const fetched = await fetchReplyContext('https://plain.example/both', { lookup });

    assert.ok(fetched.ok);
    assert.deepEqual(fetched.picture, {
      url: 'https://cdn.plain.example/og.png',
      kind: 'thumbnail',
    });
  });

  it('prefers oEmbed’s thumbnail to twitter:image', async () => {
    const target = 'https://plain.example/watch?v=2';
    answer = (request) =>
      request.url === target
        ? html(`<meta name="twitter:image" content="/card.png">
            <link rel="alternate" type="application/json+oembed" href="/oembed">`)
        : new Response(
            JSON.stringify({
              type: 'rich',
              title: 'Rich',
              thumbnail_url: 'https://cdn.plain.example/t.jpg',
            }),
            { headers: { 'content-type': 'application/json' } },
          );

    const fetched = await fetchReplyContext(target, { lookup });

    assert.ok(fetched.ok);
    assert.deepEqual(fetched.picture, {
      url: 'https://cdn.plain.example/t.jpg',
      kind: 'thumbnail',
    });
  });

  it('marks a player card’s image a video’s', async () => {
    answer = () =>
      html(`<title>Clip</title>
        <meta name="twitter:card" content="player">
        <meta name="twitter:image" content="https://cdn.plain.example/clip.jpg">`);

    const fetched = await fetchReplyContext('https://plain.example/clip', { lookup });

    assert.ok(fetched.ok);
    assert.deepEqual(fetched.picture, {
      url: 'https://cdn.plain.example/clip.jpg',
      kind: 'thumbnail',
      video: true,
    });
  });
});

describe('fetchReplyContext and the site a page belongs to', () => {
  const SCRIPTING = 'http://scripting.com/2026/10/03/225649.html';
  const SCRIPTING_PAGE = `<html><head>
    <title>Scripting News: RSS tip #2</title>
    <meta property="og:title" content="RSS tip #2">
    <meta property="og:site_name" content="Scripting News">
    <meta property="og:description" content="It's even worse than it appears.">
    <meta name="description" content="It's even worse than it appears.">
    <meta name="twitter:card" content="summary_large_image">
  </head><body><p>RSS tip #2</p></body></html>`;

  it('labels a page with no author by its og:site_name', async () => {
    answer = () => html(SCRIPTING_PAGE);

    assert.deepEqual(await fetchReplyContext(SCRIPTING, { lookup }), {
      ok: true,
      context: {
        url: SCRIPTING,
        name: 'RSS tip #2',
        text: "It's even worse than it appears.",
        site: 'Scripting News',
      },
    });
  });

  it('labels an h-entry with no author by its og:site_name', async () => {
    answer = () =>
      html(`<meta property="og:site_name" content="Their Site">
        <article class="h-entry"><h1 class="p-name">Growing tomatoes</h1>
        <div class="e-content"><p>Sun.</p></div></article>`);

    const fetched = await fetchReplyContext(TARGET, { lookup });

    assert.ok(fetched.ok);
    assert.equal(fetched.context.site, 'Their Site');
  });

  it('leaves the site out when the page names an author', async () => {
    answer = () =>
      html(
        H_ENTRY.replace('<title>', '<meta property="og:site_name" content="Their Site"><title>'),
      );

    const fetched = await fetchReplyContext(TARGET, { lookup });

    assert.ok(fetched.ok);
    assert.equal(fetched.context.author?.name, 'Pat Them');
    assert.equal('site' in fetched.context, false);
  });

  it('leaves the site out when oEmbed names an author', async () => {
    const target = 'https://plain.example/watch?v=3';
    answer = (request) =>
      request.url === target
        ? html(`<meta property="og:site_name" content="Plain">
            <link rel="alternate" type="application/json+oembed" href="/oembed">`)
        : new Response(JSON.stringify({ title: 'Clip', author_name: 'Sam' }), {
            headers: { 'content-type': 'application/json' },
          });

    const fetched = await fetchReplyContext(target, { lookup });

    assert.ok(fetched.ok);
    assert.equal('site' in fetched.context, false);
  });
});

describe('fetchReplyContext and a provider’s title suffix', () => {
  function json(body: unknown): Response {
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  }

  it('cuts Giphy’s " - Find & Share on GIPHY" from its endpoint’s title', async () => {
    const target = 'https://giphy.com/gifs/newyorkcomiccon-wow-3o7TKSjRrfIPjeiVyM';
    answer = () =>
      json({
        type: 'photo',
        title: 'Neil Degrasse Tyson Wow GIF by New York Comic Con - Find & Share on GIPHY',
        author_name: 'New York Comic Con',
      });

    const fetched = await fetchReplyContext(target, { lookup });

    assert.ok(fetched.ok);
    assert.equal(fetched.context.name, 'Neil Degrasse Tyson Wow GIF by New York Comic Con');
  });

  it('keeps a Giphy title that does not end in the suffix', async () => {
    const target = 'https://giphy.com/gifs/3o7TKSjRrfIPjeiVyM';
    answer = () => json({ title: 'Find & Share on GIPHY is a fine name' });

    const fetched = await fetchReplyContext(target, { lookup });

    assert.ok(fetched.ok);
    assert.equal(fetched.context.name, 'Find & Share on GIPHY is a fine name');
  });

  it('leaves another provider’s title as its endpoint wrote it', async () => {
    const target = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    answer = () => json({ title: 'My GIF - Find & Share on GIPHY' });

    const fetched = await fetchReplyContext(target, { lookup });

    assert.ok(fetched.ok);
    assert.equal(fetched.context.name, 'My GIF - Find & Share on GIPHY');
  });
});

describe('fetchReplyContext and direction controls', () => {
  const CONTROLS = [...'\u202A\u202B\u202C\u202D\u202E\u2066\u2067\u2068\u2069\u200E\u200F\u061C'];
  const wrap = (text: string): string => `${CONTROLS.join('')}${text}\u202E`;
  const entity = (text: string): string =>
    [...wrap(text)]
      .map((character) =>
        CONTROLS.includes(character)
          ? `&#x${character.codePointAt(0)?.toString(16) ?? ''};`
          : character,
      )
      .join('');

  function fetched(body: string, oembed?: unknown): Promise<unknown> {
    answer = (request) =>
      request.url === TARGET
        ? html(body)
        : new Response(JSON.stringify(oembed), { headers: { 'content-type': 'application/json' } });
    return fetchReplyContext(TARGET, { lookup });
  }

  it('drops them from an oEmbed title and author name', async () => {
    const page = `<link rel="alternate" type="application/json+oembed" href="/oembed">
      <meta name="description" content="${entity('Words')}">`;

    const result = await fetched(page, {
      title: wrap('Flickermood'),
      author_name: wrap('Forss'),
      author_url: 'https://them.example/forss',
    });

    assert.deepEqual(result, {
      ok: true,
      context: {
        url: TARGET,
        name: 'Flickermood',
        text: 'Words',
        author: { name: 'Forss', url: 'https://them.example/forss' },
      },
    });
  });

  it('drops them from an h-entry name, author and words', async () => {
    const page = `<article class="h-entry">
      <h1 class="p-name">${entity('Growing tomatoes')}</h1>
      <a class="p-author h-card" href="https://them.example/">${entity('Pat Them')}</a>
      <div class="e-content"><p>${entity('Tomatoes want sun.')}</p></div>
    </article>`;

    assert.deepEqual(await fetched(page), {
      ok: true,
      context: {
        url: TARGET,
        name: 'Growing tomatoes',
        text: 'Tomatoes want sun.',
        author: { name: 'Pat Them', url: 'https://them.example/' },
      },
    });
  });

  it('drops them from a page title and og:title', async () => {
    assert.deepEqual(await fetched(`<title>${entity('A plain page')}</title>`), {
      ok: true,
      context: { url: TARGET, name: 'A plain page' },
    });
    assert.deepEqual(
      await fetched(`<meta property="og:title" content="${entity('Shared title')}">`),
      { ok: true, context: { url: TARGET, name: 'Shared title' } },
    );
  });

  it('treats a name made only of them as no name', async () => {
    const page = `<title>${CONTROLS.join('')}</title>
      <link rel="alternate" type="application/json+oembed" href="/oembed">`;

    assert.deepEqual(await fetched(page, { author_name: CONTROLS.join('') }), {
      ok: false,
      reason: 'nothing to show',
    });
  });

  it('keeps every other character of the text', async () => {
    const result = await fetched('<title>Ελληνικά — עברית ✓</title>');

    assert.deepEqual(result, { ok: true, context: { url: TARGET, name: 'Ελληνικά — עברית ✓' } });
  });
});

describe('the address guard', () => {
  it('knows the spellings of this network', () => {
    for (const host of [
      'localhost',
      'foo.localhost',
      'printer.local',
      '127.0.0.1',
      '10.0.0.1',
      '172.16.0.1',
      '192.168.0.1',
      '169.254.1.1',
      '100.64.0.1',
      '0.0.0.0',
      '[::1]',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
    ]) {
      assert.equal(isPrivateHost(host), true, host);
    }
    for (const host of ['them.example', '203.0.113.10', '8.8.8.8', '2001:db8::1']) {
      assert.equal(isPrivateHost(host), false, host);
    }
  });

  it('is public only when every address a name resolves to is', async () => {
    assert.equal(await publicHost('them.example', lookup), true);
    assert.equal(await publicHost('inside.example', lookup), false);
    assert.equal(await publicHost('sneaky.example', lookup), false);
    assert.equal(await publicHost('nowhere.example', lookup), false);
  });
});

/**
 * A server that never answers. The interval stands in for the socket a real
 * request holds open: AbortSignal.timeout's timer does not keep the event
 * loop alive, so without it the loop can drain before the abort fires.
 */
function untilAborted(request: Request): Promise<Response> {
  return new Promise((_, reject) => {
    const socket = setInterval(() => undefined, 1_000);
    request.signal.addEventListener('abort', () => {
      clearInterval(socket);
      reject(request.signal.reason as Error);
    });
  });
}

describe('fetchReplyContext and a cited URL that is an image', () => {
  const IMAGE = 'https://plain.example/photos/calculator.png?w=1200&sig=abc';

  it('answers with the image as a photo picture and no name, without reading its bytes', async () => {
    let read = false;
    answer = () =>
      new Response(
        new ReadableStream(
          {
            pull(controller) {
              read = true;
              controller.enqueue(new Uint8Array(1024));
            },
          },
          { highWaterMark: 0 },
        ),
        { headers: { 'content-type': 'image/png' } },
      );

    const fetched = await fetchReplyContext(IMAGE, { lookup });

    assert.deepEqual(fetched, {
      ok: true,
      context: { url: IMAGE },
      picture: { url: IMAGE, kind: 'photo' },
    });
    assert.equal(read, false);
    assert.deepEqual(requested, [IMAGE]);
  });

  it('names the picture by the address the image came from after a redirect', async () => {
    const moved = 'https://plain.example/cdn/calculator.png';
    answer = (request) =>
      request.url === IMAGE
        ? new Response(null, { status: 302, headers: { location: moved } })
        : new Response(new Uint8Array(8), { headers: { 'content-type': 'image/jpeg' } });

    const fetched = await fetchReplyContext(IMAGE, { lookup });

    assert.ok(fetched.ok);
    assert.deepEqual(fetched.context, { url: IMAGE });
    assert.deepEqual(fetched.picture, { url: moved, kind: 'photo' });
  });

  it('still refuses a type that is neither a page nor an image', async () => {
    answer = () => new Response('%PDF', { headers: { 'content-type': 'application/pdf' } });

    const fetched = await fetchReplyContext(IMAGE, { lookup });

    assert.equal(fetched.ok, false);
  });
});
