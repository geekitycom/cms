import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { sandbox } from '../admin/__testing__/harness.ts';
import type { Cms } from '../index.ts';
import { commentsFeedResponse } from './feeds.ts';

const box = sandbox();
after(() => box.cleanup());

const BASE = 'https://blog.example';
const PERMALINK = '/2026/10/alpha/';
const NOW = new Date('2026-10-20T15:00:00Z');
const PAST = '2026-10-19T10:00:00Z';
const FUTURE = '9999-01-01T00:00:00Z';

async function site(): Promise<Cms> {
  const contentDir = await box.dir('geekity-future-reply-');
  await mkdir(path.join(contentDir, 'posts'), { recursive: true });
  await mkdir(path.join(contentDir, '_data'), { recursive: true });
  await writeFile(
    path.join(contentDir, '_data', 'site.json'),
    JSON.stringify({ title: 'A Site', fediverseReplies: 'show' }),
  );
  await writeFile(
    path.join(contentDir, 'posts', '2026-10-01-alpha.md'),
    `---\ntitle: Alpha\ndate: '2026-10-01T09:00:00Z'\npermalink: ${PERMALINK}\n---\n\nWords.\n`,
  );
  return await box.site({ contentDir, baseUrl: BASE, now: () => NOW });
}

function reply(cms: Cms, n: number, published: string, receivedAt: string): void {
  const actor = `https://remote.example/users/u${String(n)}`;
  const note = `https://remote.example/notes/${String(n)}`;
  cms.admin.logInboxActivity({
    activityId: `${note}/activity`,
    activityType: 'Create',
    actorId: actor,
    objectId: note,
    receivedAt,
    json: JSON.stringify({
      id: `${note}/activity`,
      type: 'Create',
      actor,
      object: {
        id: note,
        type: 'Note',
        attributedTo: actor,
        inReplyTo: `${BASE}${PERMALINK}`,
        content: `<p>Reply ${String(n)}.</p>`,
        published,
      },
    }),
  });
}

for (const feed of ['/comments/feed/', `${PERMALINK}feed/`]) {
  describe(`${feed} after a reply dated in the future`, () => {
    it('sends no Last-Modified later than now', async () => {
      const cms = await site();
      reply(cms, 1, FUTURE, '2026-10-19T10:00:00.000Z');
      const response = await cms.app.request(feed);
      assert.equal(response.status, 200);
      const sent = response.headers.get('last-modified');
      assert.ok(Date.parse(sent ?? '') <= NOW.getTime(), `Last-Modified: ${String(sent)}`);
    });

    for (const [name, first] of [
      ['control: an ordinary date', PAST],
      ['a future date', FUTURE],
    ] as const) {
      it(`serves a later reply to a reader that revalidates by date, ${name}`, async () => {
        const cms = await site();
        reply(cms, 1, first, '2026-10-19T10:00:00.000Z');
        const seen = (await cms.app.request(feed)).headers.get('last-modified') ?? '';
        reply(cms, 2, '2026-10-20T14:00:00Z', '2026-10-20T14:00:01.000Z');
        const response = await cms.app.request(feed, { headers: { 'if-modified-since': seen } });
        assert.equal(response.status, 200);
        assert.match(await response.text(), /Reply 2\./);
      });
    }

    it('serves a later reply to a reader that revalidates by ETag', async () => {
      const cms = await site();
      reply(cms, 1, FUTURE, '2026-10-19T10:00:00.000Z');
      const { headers } = await cms.app.request(feed);
      reply(cms, 2, '2026-10-20T14:00:00Z', '2026-10-20T14:00:01.000Z');
      const response = await cms.app.request(feed, {
        headers: {
          'if-none-match': headers.get('etag') ?? '',
          'if-modified-since': headers.get('last-modified') ?? '',
        },
      });
      assert.equal(response.status, 200);
      assert.match(await response.text(), /Reply 2\./);
    });

    it('lists a reply received later above it', async () => {
      const cms = await site();
      reply(cms, 1, FUTURE, '2026-10-19T10:00:00.000Z');
      reply(cms, 2, '2026-10-20T14:00:00Z', '2026-10-20T14:00:01.000Z');
      const xml = await (await cms.app.request(feed)).text();
      assert.ok(xml.indexOf('Reply 2.') < xml.indexOf('Reply 1.'), 'the newest reply is first');
    });
  });
}

describe('a comments feed whose newest comment is stored with a future date', () => {
  it('sends the present as its Last-Modified', () => {
    const response = commentsFeedResponse(
      {
        site: { title: 'A Site', url: BASE },
        comments: [
          {
            id: 'https://remote.example/notes/1',
            url: 'https://remote.example/notes/1',
            author: 'Ada',
            published: new Date(FUTURE),
            html: '<p>Hello.</p>',
          },
        ],
        title: 'Comments',
        href: '/',
        feedHref: '/comments/feed/',
        baseUrl: BASE,
      },
      undefined,
      NOW,
    );
    assert.equal(response.headers.get('last-modified'), NOW.toUTCString());
  });
});
