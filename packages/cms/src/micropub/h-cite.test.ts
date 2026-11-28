/**
 * Micropub reads and writes the page a post cites as an embedded h-cite: a
 * create or update stores it as the citing key's map, and `q=source` answers
 * a map as an h-cite and a bare URL as a string.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { remoteHostsDoNotExist } from '../__testing__/offline.ts';
import { FIRST_ADMIN, sandbox } from '../admin/__testing__/harness.ts';
import { writeUsers } from '../admin/__testing__/users.ts';
import { issueTokens } from '../indieauth/tokens.ts';
import type { Cms } from '../index.ts';
import { findUser } from '../site/users.ts';

remoteHostsDoNotExist();

const box = sandbox();
after(() => box.cleanup());

const BASE = 'https://blog.example';
const ENDPOINT = '/_geekity/micropub';
const NOW = new Date('2026-09-20T12:00:00.000Z');

async function site(): Promise<{ cms: Cms; token: string }> {
  const contentDir = await box.dir('geekity-micropub-h-cite-content-');
  const dataDir = await box.dir('geekity-micropub-h-cite-data-');
  writeUsers(dataDir);
  const cms = await box.open({ contentDir, dataDir, baseUrl: BASE, now: () => NOW });
  const ada = findUser(cms.config.dataDir, FIRST_ADMIN.username);
  assert.ok(ada !== undefined);
  const { accessToken } = await issueTokens(
    cms.config.dataDir,
    {
      clientId: 'https://app.example/',
      redirectUri: 'https://app.example/callback',
      codeChallenge: { method: 'S256', value: 'unused' },
      userId: ada.id,
      me: `${BASE}/author/${ada.username}/`,
      scopes: ['create', 'update'],
    },
    NOW,
  );
  return { cms, token: accessToken };
}

async function postJson(cms: Cms, token: string, body: unknown): Promise<Response> {
  return await cms.app.request(ENDPOINT, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function created(cms: Cms, token: string, properties: object): Promise<string> {
  const response = await postJson(cms, token, { type: ['h-entry'], properties });
  assert.equal(response.status, 201, await response.clone().text());
  const location = response.headers.get('location');
  assert.ok(location !== null);
  return location;
}

async function fileOf(cms: Cms, url: string): Promise<string> {
  const document = cms.store.getByPermalink(new URL(url).pathname);
  assert.ok(document !== undefined, `${url} is in the index`);
  return await readFile(path.join(cms.config.contentDir, ...document.path.split('/')), 'utf8');
}

async function source(cms: Cms, token: string, url: string): Promise<Record<string, unknown[]>> {
  const response = await cms.app.request(`${ENDPOINT}?q=source&url=${encodeURIComponent(url)}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 200);
  return ((await response.json()) as { properties: Record<string, unknown[]> }).properties;
}

const LIKED = 'https://elsewhere.example/liked';

const LIKED_CITE = {
  type: ['h-cite'],
  properties: {
    url: [LIKED],
    name: ['A liked post'],
    author: [
      {
        type: ['h-card'],
        properties: {
          name: ['Grace'],
          url: ['https://elsewhere.example/grace'],
          photo: ['https://elsewhere.example/grace.jpg'],
        },
      },
    ],
    published: ['2026-09-01T09:00:00Z'],
    content: [{ html: '<p>What it says.</p>', value: 'What it says.' }],
    photo: [{ value: 'https://elsewhere.example/picture.jpg', alt: 'A picture' }],
    'x-shelf': ['kept'],
  },
};

describe('an embedded h-cite', () => {
  it('is stored as the citing key’s map on a JSON create', async () => {
    const { cms, token } = await site();
    const url = await created(cms, token, { 'like-of': [LIKED_CITE] });

    const file = await fileOf(cms, url);

    assert.match(
      file,
      new RegExp(
        [
          'like-of:',
          `  url: ${LIKED}`,
          '  name: A liked post',
          '  author:',
          '    name: Grace',
          '    url: https://elsewhere.example/grace',
          '    photo: https://elsewhere.example/grace.jpg',
          "  published: '2026-09-01T09:00:00Z'",
          '  text: What it says.',
          '  photo:',
          '    url: https://elsewhere.example/picture.jpg',
          '    alt: A picture',
          '  x-shelf: kept',
        ].join('\n'),
      ),
    );
  });

  it('takes an author that is only a name, and summary as the text', async () => {
    const { cms, token } = await site();
    const url = await created(cms, token, {
      'in-reply-to': [
        {
          type: ['h-cite'],
          properties: { url: [LIKED], author: ['Grace'], summary: ['In short.'] },
        },
      ],
      content: ['I agree.'],
    });

    assert.match(
      await fileOf(cms, url),
      new RegExp(`in-reply-to:\\n  url: ${LIKED}\\n  author: Grace\\n  text: In short\\.\\n`),
    );
  });

  it('with nothing but its url is stored as the bare URL', async () => {
    const { cms, token } = await site();
    const url = await created(cms, token, {
      'bookmark-of': [{ type: ['h-cite'], properties: { url: [LIKED] } }],
    });

    assert.match(await fileOf(cms, url), new RegExp(`\\nbookmark-of: ${LIKED}\\n`));
  });

  it('is refused without a web address', async () => {
    const { cms, token } = await site();
    for (const value of [
      { type: ['h-cite'], properties: { name: ['No address'] } },
      { type: ['h-cite'], properties: { url: ['ftp://elsewhere.example/a'] } },
      { name: 'not a microformat' },
    ]) {
      const response = await postJson(cms, token, {
        type: ['h-entry'],
        properties: { 'repost-of': [value] },
      });
      assert.equal(response.status, 400, JSON.stringify(value));
    }
  });

  it('replaces the map on a JSON update', async () => {
    const { cms, token } = await site();
    const url = await created(cms, token, { 'like-of': [LIKED] });

    const response = await postJson(cms, token, {
      action: 'update',
      url,
      replace: {
        'like-of': [{ type: ['h-cite'], properties: { url: [LIKED], name: ['Named later'] } }],
      },
    });

    assert.ok(response.status < 300, await response.text());
    assert.match(
      await fileOf(cms, url),
      new RegExp(`like-of:\\n  url: ${LIKED}\\n  name: Named later\\n`),
    );
  });

  it('round-trips through q=source and a replace with what it answered', async () => {
    const { cms, token } = await site();
    const url = await created(cms, token, { 'like-of': [LIKED_CITE] });
    const before = await fileOf(cms, url);

    const answered = await source(cms, token, url);
    const response = await postJson(cms, token, {
      action: 'update',
      url,
      replace: { 'like-of': answered['like-of'] },
    });

    assert.ok(response.status < 300, await response.text());
    assert.equal(await fileOf(cms, url), before);
  });

  it('is deleted by its URL', async () => {
    const { cms, token } = await site();
    const url = await created(cms, token, { 'like-of': [LIKED_CITE], content: ['Hi.'] });

    const response = await postJson(cms, token, {
      action: 'update',
      url,
      delete: { 'like-of': [LIKED] },
    });

    assert.ok(response.status < 300, await response.text());
    assert.doesNotMatch(await fileOf(cms, url), /like-of/);
  });
});

describe('q=source', () => {
  it('answers a map as an h-cite and a bare URL as a string', async () => {
    const { cms, token } = await site();
    const url = await created(cms, token, {
      'like-of': [LIKED_CITE],
      'in-reply-to': ['https://elsewhere.example/replied'],
      content: ['Hi.'],
    });

    const properties = await source(cms, token, url);

    assert.deepEqual(properties['in-reply-to'], ['https://elsewhere.example/replied']);
    assert.deepEqual(properties['like-of'], [
      {
        type: ['h-cite'],
        properties: {
          url: [LIKED],
          name: ['A liked post'],
          author: [
            {
              type: ['h-card'],
              properties: {
                name: ['Grace'],
                url: ['https://elsewhere.example/grace'],
                photo: ['https://elsewhere.example/grace.jpg'],
              },
            },
          ],
          published: ['2026-09-01T09:00:00Z'],
          content: ['What it says.'],
          photo: [{ value: 'https://elsewhere.example/picture.jpg', alt: 'A picture' }],
          'x-shelf': ['kept'],
        },
      },
    ]);
  });

  it('answers a cited picture kept on this site at its absolute URL, and takes it back as the path', async () => {
    const { cms, token } = await site();
    const url = await created(cms, token, {
      'repost-of': [
        {
          type: ['h-cite'],
          properties: {
            url: [LIKED],
            photo: [`${BASE}/uploads/cited/picture.jpg`],
          },
        },
      ],
    });

    assert.match(await fileOf(cms, url), /\n {2}photo: \/uploads\/cited\/picture\.jpg\n/);
    const properties = await source(cms, token, url);
    assert.deepEqual(properties['repost-of'], [
      {
        type: ['h-cite'],
        properties: { url: [LIKED], photo: [`${BASE}/uploads/cited/picture.jpg`] },
      },
    ]);
  });
});
