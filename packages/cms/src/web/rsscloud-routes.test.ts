import assert from 'node:assert/strict';
import { watch } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { sandbox } from '../admin/__testing__/harness.ts';
import { FOLLOWING as FOLLOWING_LIST, readFollowing } from '../following/list.ts';
import type { FollowingRecord } from '../following/list.ts';
import type { Cms } from '../index.ts';
import { nextEvent } from '../__testing__/wait.ts';

const box = sandbox();
after(() => box.cleanup());

const FOLLOWING = 'https://reader.example/index.opml';
const BLOGROLL = 'https://lists.example/blogroll.opml';

function record(source: string): FollowingRecord {
  return {
    source,
    list: {
      feeds: [{ text: 'One', xmlUrl: 'https://one.example/feed' }],
      fetchedAt: '2026-12-20T12:00:00.000Z',
      changedAt: '2026-12-20T12:00:00.000Z',
      opmlUrl: source,
      cloud: 'https://cloud.example/pleaseNotify',
    },
  };
}

async function site(settings: { followingOpml: string; blogrollOpml: string }): Promise<Cms> {
  const contentDir = await box.dir('geekity-rsscloud-content-');
  const dataDir = await box.dir('geekity-rsscloud-data-');
  await mkdir(path.join(contentDir, '_data'), { recursive: true });
  await writeFile(path.join(contentDir, '_data', 'site.json'), JSON.stringify(settings), 'utf8');
  await writeFile(path.join(dataDir, 'following.json'), JSON.stringify(record(FOLLOWING)), 'utf8');
  await writeFile(path.join(dataDir, 'blogroll.json'), JSON.stringify(record(BLOGROLL)), 'utf8');
  return box.open({ contentDir, dataDir, baseUrl: 'https://blog.example' });
}

const both = { followingOpml: FOLLOWING, blogrollOpml: BLOGROLL };

function challenge(cms: Cms, url: string, token = 'f00dfeed') {
  const query = new URLSearchParams({ url, challenge: token });
  return cms.app.request(`/_geekity/rsscloud?${query.toString()}`);
}

function notify(cms: Cms, url: string) {
  return cms.app.request('/_geekity/rsscloud', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ url }).toString(),
  });
}

describe('the rssCloud callback', () => {
  it('echoes the challenge for the following list and the blogroll', async () => {
    const cms = await site(both);

    for (const url of [FOLLOWING, BLOGROLL]) {
      const response = await challenge(cms, url);
      assert.equal(response.status, 200);
      assert.equal(await response.text(), 'f00dfeed');
    }
  });

  it('answers 404 to a challenge for any other address, or with no challenge', async () => {
    const cms = await site(both);

    assert.equal((await challenge(cms, 'https://elsewhere.example/list.opml')).status, 404);
    assert.equal((await challenge(cms, FOLLOWING, '')).status, 404);
  });

  it('answers 404 once the setting no longer names the list', async () => {
    const cms = await site({ followingOpml: '', blogrollOpml: '' });

    assert.equal((await challenge(cms, FOLLOWING)).status, 404);
  });

  it('acknowledges a notification for another address and fetches nothing', async () => {
    const cms = await site(both);

    const response = await notify(cms, 'https://elsewhere.example/list.opml');

    assert.equal(response.status, 200);
    assert.deepEqual(readFollowing(cms.config.dataDir, FOLLOWING_LIST), record(FOLLOWING));
  });

  it('fetches the followed list again when told it changed', async () => {
    const cms = await site(both);
    const rewritten = nextEvent('the following list being fetched again', (done) => {
      const watcher = watch(cms.config.dataDir, (_event, name) => {
        if (name === 'following.json') done();
      });
      return () => {
        watcher.close();
      };
    });

    const response = await notify(cms, FOLLOWING);

    assert.equal(response.status, 200);
    await rewritten;
  });
});
