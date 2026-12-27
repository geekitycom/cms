import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, afterEach, beforeEach, describe, it, mock } from 'node:test';

import { signRequest } from '@fedify/fedify';

import { sandbox } from '../admin/__testing__/harness.ts';
import { writeUsers } from '../admin/__testing__/users.ts';
import { writeSiteSettings } from '../__testing__/site-settings.ts';
import type { Cms } from '../index.ts';
import { DEFAULT_SITE_SETTINGS } from '../site/settings.ts';
import { ADA, ADA_KEY, adaDocument } from './__testing__/ada.ts';
import { testKeyPair } from './__testing__/keys.ts';

const BASE_URL = 'https://blog.example';
const AUTHOR = `${BASE_URL}/author/blog/`;
const STORED_ID = `${BASE_URL}/?author=2`;
const POST = `${BASE_URL}/2026/09/hello-world/`;
const AS = 'https://www.w3.org/ns/activitystreams';

const document = await adaDocument();
const { privateKey } = await testKeyPair(1);
const box = sandbox();
after(() => box.cleanup());

const readsSignedWith: (string | null)[] = [];
const delivered: Record<string, unknown>[] = [];
let knownKey: string;

function signedWith(request: Request): string | null {
  const headers = `${request.headers.get('signature-input') ?? ''} ${request.headers.get('signature') ?? ''}`;
  return /keyid="([^"]+)"/i.exec(headers)?.[1] ?? null;
}

beforeEach(() => {
  readsSignedWith.length = 0;
  delivered.length = 0;
  mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.method === 'POST') {
      delivered.push((await request.json()) as Record<string, unknown>);
      return new Response('', { status: 202 });
    }
    const keyId = signedWith(request);
    readsSignedWith.push(keyId);
    if (keyId !== knownKey) return new Response('Public key not found', { status: 401 });
    return new Response(document, { headers: { 'content-type': 'application/activity+json' } });
  });
});

afterEach(() => {
  mock.restoreAll();
});

async function site(actorId?: string): Promise<Cms> {
  knownKey = `${actorId ?? AUTHOR}#main-key`;
  const contentDir = await box.dir('geekity-signed-reads-content-');
  const dataDir = await box.dir('geekity-signed-reads-data-');
  await mkdir(path.join(contentDir, 'posts'), { recursive: true });
  await writeFile(
    path.join(contentDir, 'posts', '2026-09-19-hello-world.md'),
    "---\ntitle: Hello\ndate: '2026-09-19T09:00:00Z'\npermalink: /2026/09/hello-world/\n---\n\nWords.\n",
  );
  await writeSiteSettings({
    contentDir,
    settings: { ...DEFAULT_SITE_SETTINGS, title: 'A Site', base_url: BASE_URL, author: 'blog' },
  });
  writeUsers(dataDir, [{ username: 'blog', ...(actorId === undefined ? {} : { actorId }) }]);
  return await box.open(
    {
      contentDir,
      dataDir,
      baseUrl: BASE_URL,
      now: () => new Date('2026-09-20T12:00:00Z'),
      federation: { queue: null },
      hostLookup: () => Promise.resolve(['93.184.216.35']),
    },
    { actorKeys: ['blog'] },
  );
}

async function deliver(cms: Cms, activity: Record<string, unknown>): Promise<number> {
  const request = new Request(`${AUTHOR}inbox/`, {
    method: 'POST',
    headers: { 'content-type': 'application/activity+json' },
    body: JSON.stringify({ '@context': AS, actor: ADA, ...activity }),
  });
  const response = await cms.app.request(await signRequest(request, privateKey, new URL(ADA_KEY)));
  await cms.actorProfiles.settled();
  return response.status;
}

function assertEveryReadSigned(): void {
  assert.ok(readsSignedWith.length > 0, 'the sender was read');
  assert.deepEqual([...new Set(readsSignedWith)], [knownKey]);
}

describe('what a personal inbox reads from a server in authorized fetch mode', () => {
  for (const [name, actorId] of [
    ['a stored actor id', STORED_ID],
    ['no stored actor id', undefined],
  ] as const) {
    it(`accepts a Follow, signing with the published key id, for a user with ${name}`, async () => {
      const cms = await site(actorId);

      const status = await deliver(cms, {
        id: `${ADA}/follows/1`,
        type: 'Follow',
        object: actorId ?? AUTHOR,
      });

      assert.equal(status, 202);
      assert.equal(cms.admin.getFollower('blog', ADA)?.inboxId, `${ADA}/inbox`);
      assert.deepEqual(
        delivered.map((one) => one['type']),
        ['Accept'],
      );
      assertEveryReadSigned();
    });

    it(`answers a QuoteRequest, signing with the published key id, for a user with ${name}`, async () => {
      const cms = await site(actorId);

      const status = await deliver(cms, {
        '@context': [
          AS,
          {
            QuoteRequest: 'https://w3id.org/fep/044f#QuoteRequest',
            quote: { '@id': 'https://w3id.org/fep/044f#quote', '@type': '@id' },
          },
        ],
        id: `${ADA}/quote_requests/1`,
        type: 'QuoteRequest',
        object: POST,
        instrument: {
          id: `${ADA}/statuses/1`,
          type: 'Note',
          attributedTo: ADA,
          content: '<p>A quote.</p>',
          to: [`${AS}#Public`],
          quote: POST,
        },
      });

      assert.equal(status, 202);
      assert.deepEqual(
        delivered.map((one) => one['type']),
        ['Accept'],
      );
      assertEveryReadSigned();
    });
  }
});
