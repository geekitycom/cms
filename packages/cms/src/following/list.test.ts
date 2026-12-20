import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';

import { sandbox } from '../admin/__testing__/harness.ts';
import { settingsOver } from '../__testing__/settings.ts';
import { resolveConfig } from '../config.ts';
import type { NotificationTimers } from '../notifications/digest.ts';
import type { HostLookup } from '../util/public-address.ts';
import {
  createFollowingService,
  FOLLOWING,
  FOLLOWING_REFRESH_MS,
  followingStatus,
  readFollowing,
  servedFollowing,
} from './list.ts';
import type { FollowingService } from './list.ts';

const box = sandbox();
after(() => box.cleanup());

const SOURCE = 'https://public.example/index.opml';
const ALTERNATE = 'https://public.example/index.opml?format=opml';

const FRESHRSS = readFileSync(
  path.join(import.meta.dirname, '__fixtures__', 'freshrss.opml'),
  'utf8',
);
const PAGE = readFileSync(path.join(import.meta.dirname, '__fixtures__', 'page.html'), 'utf8');

interface Sent {
  readonly url: string;
  readonly headers: Headers;
  readonly method: string;
  readonly body: string;
}

type Answer = (sent: Sent) => Response;

const answers = new Map<string, Answer>();
const sent: Sent[] = [];

const original = globalThis.fetch;
globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  const request = {
    url,
    headers: new Headers(init?.headers),
    method: init?.method ?? 'GET',
    body: typeof init?.body === 'string' ? init.body : '',
  };
  sent.push(request);
  const answer = answers.get(url);
  return Promise.resolve(
    answer === undefined ? new Response('missing', { status: 404 }) : answer(request),
  );
}) as typeof fetch;
after(() => {
  globalThis.fetch = original;
});

beforeEach(() => {
  answers.clear();
  sent.length = 0;
});

const publicLookup: HostLookup = () => Promise.resolve(['203.0.113.7']);
const privateLookup: HostLookup = () => Promise.resolve(['10.0.0.5']);

function opml(body: string, headers: Record<string, string> = {}): Answer {
  return () =>
    new Response(body, { headers: { 'content-type': 'text/x-opml; charset=utf-8', ...headers } });
}

const fakeTimers = (): NotificationTimers & { tick(): void; everyMs: number | undefined } => {
  let callback: (() => void) | undefined;
  const timers = {
    everyMs: undefined as number | undefined,
    set(run: () => void, everyMs: number) {
      callback = run;
      timers.everyMs = everyMs;
      return 1;
    },
    clear() {
      callback = undefined;
    },
    tick() {
      callback?.();
    },
  };
  return timers;
};

async function siteFollowing(
  source: string,
  options: {
    lookup?: HostLookup;
    now?: () => Date;
    timers?: NotificationTimers;
    baseUrl?: string;
    devMode?: boolean;
  } = {},
): Promise<{ service: FollowingService; dataDir: string }> {
  const contentDir = await box.dir('geekity-following-content-');
  const dataDir = await box.dir('geekity-following-data-');
  await mkdir(path.join(contentDir, '_data'), { recursive: true });
  await writeFile(
    path.join(contentDir, '_data', 'site.json'),
    JSON.stringify({ followingOpml: source }),
    'utf8',
  );
  const config = resolveConfig(
    {
      contentDir,
      dataDir,
      hostLookup: options.lookup ?? publicLookup,
      baseUrl: options.baseUrl ?? 'https://blog.example',
      ...(options.now === undefined ? {} : { now: options.now }),
    },
    { env: {} },
  );
  const settings = settingsOver({ contentDir, dataDir });
  if (options.devMode === true) await settings.set('dev_mode', new Map([['on', true]]), 'cli');
  const service = createFollowingService({
    list: FOLLOWING,
    config,
    settings,
    timers: options.timers ?? fakeTimers(),
    logger: { warn: () => undefined },
  });
  return { service, dataDir };
}

describe('the following list', () => {
  it('asks for OPML and stores the list it is answered with', async () => {
    answers.set(SOURCE, opml(FRESHRSS, { etag: '"v1"' }));
    const { service, dataDir } = await siteFollowing(SOURCE);

    await service.refresh();

    assert.equal(
      sent[0]?.headers.get('accept'),
      'text/x-opml, application/xml;q=0.9, text/xml;q=0.8, text/html;q=0.1',
    );
    const list = servedFollowing(dataDir, FOLLOWING, SOURCE);
    assert.deepEqual(
      list?.feeds.map((feed) => feed.xmlUrl),
      [
        'https://aaronparecki.com/feed.xml',
        'https://tantek.com/updates.atom',
        'https://nodejs.org/en/feed/blog.xml',
      ],
    );
    assert.equal(list?.etag, '"v1"');
    assert.deepEqual(followingStatus(dataDir, FOLLOWING, SOURCE), {
      fetchedAt: list?.fetchedAt,
      feedCount: 3,
    });
  });

  it('reads a list in the encoding its XML declaration names', async () => {
    const list = `<?xml version="1.0" encoding="ISO-8859-1"?>
<opml version="2.0"><body>
  <outline type="rss" text="Café" xmlUrl="https://cafe.example/feed.xml"/>
</body></opml>`;
    answers.set(
      SOURCE,
      () =>
        new Response(
          Uint8Array.from(list, (char) => char.charCodeAt(0)),
          {
            headers: { 'content-type': 'text/x-opml' },
          },
        ),
    );
    const { service, dataDir } = await siteFollowing(SOURCE);

    await service.refresh();

    assert.deepEqual(
      servedFollowing(dataDir, FOLLOWING, SOURCE)?.feeds.map((feed) => feed.text),
      ['Café'],
    );
  });

  it('follows the OPML alternate a web page names, once', async () => {
    answers.set(SOURCE, () => new Response(PAGE, { headers: { 'content-type': 'text/html' } }));
    answers.set(ALTERNATE, opml(FRESHRSS));
    const { service, dataDir } = await siteFollowing(SOURCE);

    await service.refresh();

    assert.deepEqual(
      sent.map((each) => each.url),
      [SOURCE, ALTERNATE],
    );
    assert.equal(servedFollowing(dataDir, FOLLOWING, SOURCE)?.feeds.length, 3);
    assert.equal(servedFollowing(dataDir, FOLLOWING, SOURCE)?.opmlUrl, ALTERNATE);
  });

  it('does not follow a second page from the alternate', async () => {
    const html = () => new Response(PAGE, { headers: { 'content-type': 'text/html' } });
    answers.set(SOURCE, html);
    answers.set(ALTERNATE, html);
    const { service, dataDir } = await siteFollowing(SOURCE);

    await service.refresh();

    assert.equal(sent.length, 2);
    assert.equal(servedFollowing(dataDir, FOLLOWING, SOURCE), undefined);
    assert.match(
      followingStatus(dataDir, FOLLOWING, SOURCE)?.failure?.reason ?? '',
      /answered a web page/,
    );
  });

  it('sends the validators it was given, and a 304 keeps the list', async () => {
    answers.set(
      SOURCE,
      opml(FRESHRSS, { etag: '"v1"', 'last-modified': 'Mon, 16 Nov 2026 18:00:00 GMT' }),
    );
    let now = new Date('2026-11-16T18:00:00Z');
    const { service, dataDir } = await siteFollowing(SOURCE, { now: () => now });
    await service.refresh();

    answers.set(SOURCE, () => new Response(null, { status: 304 }));
    now = new Date('2026-11-17T00:00:00Z');
    await service.refresh();

    assert.equal(sent[1]?.headers.get('if-none-match'), '"v1"');
    assert.equal(sent[1]?.headers.get('if-modified-since'), 'Mon, 16 Nov 2026 18:00:00 GMT');
    const list = servedFollowing(dataDir, FOLLOWING, SOURCE);
    assert.equal(list?.feeds.length, 3);
    assert.equal(list?.fetchedAt, '2026-11-17T00:00:00.000Z');
    assert.equal(list?.changedAt, '2026-11-16T18:00:00.000Z');
  });

  it('keeps the last good list when a refetch fails, and says why', async () => {
    answers.set(SOURCE, opml(FRESHRSS));
    const { service, dataDir } = await siteFollowing(SOURCE);
    await service.refresh();
    const good = servedFollowing(dataDir, FOLLOWING, SOURCE);

    answers.set(SOURCE, opml('<opml version="2.0"><body><outline></body></opml>'));
    await service.refresh();

    assert.deepEqual(servedFollowing(dataDir, FOLLOWING, SOURCE), good);
    assert.match(
      followingStatus(dataDir, FOLLOWING, SOURCE)?.failure?.reason ?? '',
      /not OPML: not well-formed/,
    );

    answers.set(SOURCE, () => new Response('down', { status: 503 }));
    await service.refresh();
    assert.deepEqual(servedFollowing(dataDir, FOLLOWING, SOURCE), good);
    assert.match(
      followingStatus(dataDir, FOLLOWING, SOURCE)?.failure?.reason ?? '',
      /answered 503/,
    );

    answers.set(SOURCE, opml(FRESHRSS));
    await service.refresh();
    assert.equal(
      followingStatus(dataDir, FOLLOWING, SOURCE)?.failure,
      undefined,
      'a fetch that works clears the error',
    );
  });

  it('refuses an address that is not public', async () => {
    answers.set(SOURCE, opml(FRESHRSS));
    const { service, dataDir } = await siteFollowing(SOURCE, { lookup: privateLookup });

    await service.refresh();

    assert.equal(sent.length, 0);
    assert.equal(servedFollowing(dataDir, FOLLOWING, SOURCE), undefined);
    assert.equal(
      followingStatus(dataDir, FOLLOWING, SOURCE)?.failure?.reason,
      'not a public address',
    );
  });

  it('refuses a list larger than the limit', async () => {
    answers.set(SOURCE, opml(FRESHRSS, { 'content-length': String(3_000_000) }));
    const { service, dataDir } = await siteFollowing(SOURCE);

    await service.refresh();

    assert.match(followingStatus(dataDir, FOLLOWING, SOURCE)?.failure?.reason ?? '', /larger than/);
  });

  it('serves nothing for a different address than the one fetched', async () => {
    answers.set(SOURCE, opml(FRESHRSS));
    const { service, dataDir } = await siteFollowing(SOURCE);
    await service.refresh();

    assert.equal(servedFollowing(dataDir, FOLLOWING, 'https://other.example/list.opml'), undefined);
    assert.equal(servedFollowing(dataDir, FOLLOWING, ''), undefined);
    assert.equal(followingStatus(dataDir, FOLLOWING, 'https://other.example/list.opml'), undefined);
  });

  it('fetches on start when nothing is stored, then on every tick', async () => {
    answers.set(SOURCE, opml(FRESHRSS));
    const timers = fakeTimers();
    const { service, dataDir } = await siteFollowing(SOURCE, { timers });

    service.start();
    await service.settled();
    assert.ok(readFollowing(dataDir, FOLLOWING) !== undefined);
    assert.equal(sent.length, 1);
    assert.equal(timers.everyMs, FOLLOWING_REFRESH_MS);

    timers.tick();
    await service.settled();
    assert.equal(sent.length, 2);
    service.stop();
  });

  it('does not fetch on start while the stored list is fresh', async () => {
    answers.set(SOURCE, opml(FRESHRSS));
    const { service: first, dataDir } = await siteFollowing(SOURCE);
    await first.refresh();
    sent.length = 0;

    const again = createFollowingService({
      list: FOLLOWING,
      config: resolveConfig({ dataDir, hostLookup: publicLookup }, { env: {} }),
      settings: { get: () => Promise.resolve(SOURCE) } as never,
      timers: fakeTimers(),
      logger: { warn: () => undefined },
    });
    again.start();
    await again.settled();
    assert.equal(sent.length, 0);
    again.stop();
  });

  it('fetches when the setting changes only once started', async () => {
    answers.set(SOURCE, opml(FRESHRSS));
    const { service } = await siteFollowing(SOURCE);

    service.settingChanged();
    await service.settled();
    assert.equal(sent.length, 0);
  });

  it('reads a damaged record as none', async () => {
    const dataDir = await box.dir('geekity-following-damaged-');
    await writeFile(path.join(dataDir, 'following.json'), '{ nope', 'utf8');
    assert.equal(readFollowing(dataDir, FOLLOWING), undefined);
  });
});

const PLEASE_NOTIFY = 'https://cloud.example/pleaseNotify';

const CLOUDY = `<?xml version="1.0"?>
<opml version="2.0" xmlns:source="https://source.scripting.com/">
  <head><title>Blogroll</title><source:cloud>${PLEASE_NOTIFY}</source:cloud></head>
  <body><outline type="rss" text="One" xmlUrl="https://one.example/feed"/></body>
</opml>`;

const granted: Answer = () => Response.json({ success: true, msg: 'Thanks for the registration.' });

function registrations(): URLSearchParams[] {
  return sent
    .filter((request) => request.url === PLEASE_NOTIFY)
    .map((request) => new URLSearchParams(request.body));
}

describe('a list that names an rssCloud server', () => {
  it('asks the server to notify the site of changes to the list', async () => {
    answers.set(SOURCE, opml(CLOUDY));
    answers.set(PLEASE_NOTIFY, granted);
    const now = new Date('2026-12-20T12:00:00Z');
    const { service, dataDir } = await siteFollowing(SOURCE, { now: () => now });

    await service.refresh();

    const [form, ...more] = registrations();
    assert.equal(more.length, 0);
    assert.deepEqual(Object.fromEntries(form ?? []), {
      domain: 'blog.example',
      port: '443',
      path: '/_geekity/rsscloud',
      protocol: 'https-post',
      url1: SOURCE,
    });
    assert.equal(sent.find((request) => request.url === PLEASE_NOTIFY)?.method, 'POST');
    assert.deepEqual(readFollowing(dataDir, FOLLOWING)?.cloud, {
      server: PLEASE_NOTIFY,
      resource: SOURCE,
      at: now.toISOString(),
      ok: true,
    });
  });

  it('asks again only once the registration is 19 hours old', async () => {
    answers.set(SOURCE, opml(CLOUDY));
    answers.set(PLEASE_NOTIFY, granted);
    let now = new Date('2026-12-20T00:00:00Z');
    const { service } = await siteFollowing(SOURCE, { now: () => now });

    await service.refresh();
    now = new Date('2026-12-20T18:59:00Z');
    await service.refresh();
    assert.equal(registrations().length, 1);

    now = new Date('2026-12-20T19:00:00Z');
    await service.refresh();
    assert.equal(registrations().length, 2);
  });

  it('records a refusal and asks again at the next refresh', async () => {
    answers.set(SOURCE, opml(CLOUDY));
    answers.set(PLEASE_NOTIFY, () =>
      Response.json({ success: false, msg: 'The subscription was cancelled.' }),
    );
    const { service, dataDir } = await siteFollowing(SOURCE);

    await service.refresh();
    const cloud = readFollowing(dataDir, FOLLOWING)?.cloud;
    assert.equal(cloud?.ok, false);
    assert.equal(cloud?.reason, 'The subscription was cancelled.');

    answers.set(PLEASE_NOTIFY, granted);
    await service.refresh();
    assert.equal(registrations().length, 2);
    assert.equal(readFollowing(dataDir, FOLLOWING)?.cloud?.ok, true);
  });

  it('reads an XML notifyResult', async () => {
    answers.set(SOURCE, opml(CLOUDY));
    answers.set(
      PLEASE_NOTIFY,
      () =>
        new Response('<?xml version="1.0"?><notifyResult success="true" msg="Thanks"/>', {
          headers: { 'content-type': 'text/xml' },
        }),
    );
    const { service, dataDir } = await siteFollowing(SOURCE);

    await service.refresh();

    assert.equal(readFollowing(dataDir, FOLLOWING)?.cloud?.ok, true);
  });

  it('names port 80 and http-post for a site served over http', async () => {
    answers.set(SOURCE, opml(CLOUDY));
    answers.set(PLEASE_NOTIFY, granted);
    const { service } = await siteFollowing(SOURCE, { baseUrl: 'http://blog.example' });

    await service.refresh();

    const form = registrations()[0];
    assert.equal(form?.get('port'), '80');
    assert.equal(form?.get('protocol'), 'http-post');
  });

  it('asks nothing for a site no server could reach, or while dev mode holds', async () => {
    for (const options of [{ baseUrl: 'http://localhost:3000' }, { devMode: true }]) {
      answers.set(SOURCE, opml(CLOUDY));
      answers.set(PLEASE_NOTIFY, granted);
      const { service, dataDir } = await siteFollowing(SOURCE, options);

      await service.refresh();

      assert.equal(registrations().length, 0);
      assert.equal(readFollowing(dataDir, FOLLOWING)?.cloud, undefined);
      assert.equal(readFollowing(dataDir, FOLLOWING)?.list?.cloud, PLEASE_NOTIFY);
    }
  });

  it('asks nothing of a list that names no server', async () => {
    answers.set(SOURCE, opml(FRESHRSS));
    const { service } = await siteFollowing(SOURCE);

    await service.refresh();

    assert.equal(sent.length, 1);
  });
});

describe('a notification that a list changed', () => {
  it('fetches the list again when it names the list the site follows', async () => {
    answers.set(SOURCE, opml(CLOUDY));
    answers.set(PLEASE_NOTIFY, granted);
    const { service } = await siteFollowing(SOURCE);
    await service.refresh();
    sent.length = 0;

    assert.equal(await service.notified(SOURCE), true);
    await service.settled();

    assert.deepEqual(
      sent.map((request) => request.url),
      [SOURCE],
    );
  });

  it('fetches nothing for any other address', async () => {
    answers.set(SOURCE, opml(CLOUDY));
    answers.set(PLEASE_NOTIFY, granted);
    const { service } = await siteFollowing(SOURCE);
    await service.refresh();
    sent.length = 0;

    assert.equal(await service.notified('https://elsewhere.example/list.opml'), false);
    assert.equal(await service.follows(''), false);
    await service.settled();

    assert.equal(sent.length, 0);
  });

  it('fetches at most once a minute however many arrive', async () => {
    answers.set(SOURCE, opml(CLOUDY));
    answers.set(PLEASE_NOTIFY, granted);
    let now = new Date('2026-12-20T12:00:00Z');
    const { service } = await siteFollowing(SOURCE, { now: () => now });
    await service.refresh();
    sent.length = 0;

    await Promise.all([service.notified(SOURCE), service.notified(SOURCE)]);
    await service.settled();
    assert.equal(sent.filter((request) => request.url === SOURCE).length, 1);

    now = new Date('2026-12-20T12:01:00Z');
    await service.notified(SOURCE);
    await service.settled();
    assert.equal(sent.filter((request) => request.url === SOURCE).length, 2);
  });
});
