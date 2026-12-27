import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

import {
  ACTOR,
  ADA,
  AS,
  BASE,
  EVE,
  MAL,
  POST,
  activity,
  addPost,
  deliver,
  follow,
  note,
  noteId,
  page,
  postFile,
  reply,
  restart,
  send,
  site,
  useSignedInbox,
} from './__testing__/signed-inbox.ts';
import type { Peer, Site } from './__testing__/signed-inbox.ts';
import { recordDeleted } from './object-ids.ts';
import { inboxDirectory, readInboxLog } from './records.ts';
import { MAX_UNPLACED_REPLIES } from './unplaced-replies.ts';
import { MAX_LOGGED_ACTIVITY_BYTES } from './activity-size.ts';

useSignedInbox();

const ELSEWHERE = 'https://third.example/notes/1';
const FORMER = 'https://old.example/?p=813';
const MOVED = '/2026/09/moved/';

function types(box: Site): string[] {
  return readInboxLog(box.contentDir).map(
    ({ json }) => (JSON.parse(json) as { type: string }).type,
  );
}

/** Deliver an activity, which must be answered 202, and say whether it was logged. */
async function logs(box: Site, from: Peer, one: Record<string, unknown>): Promise<boolean> {
  const before = readInboxLog(box.contentDir).length;
  await deliver(box, from, one);
  return readInboxLog(box.contentDir).length > before;
}

describe('a like or a boost', () => {
  for (const type of ['Like', 'Announce']) {
    it(`${type}: of a post on another site is accepted and not logged`, async () => {
      const box = await site();
      assert.equal(await logs(box, EVE, activity(EVE, type, ELSEWHERE)), false);
      assert.equal(box.cms.admin.countInboxActivities(), 0);
      assert.equal(box.cms.admin.getActorProfile(EVE.id), undefined, 'nobody is looked up');
    });

    it(`${type}: of anything of this site’s is logged`, async () => {
      const box = await site('show');
      await addPost(
        box.contentDir,
        '2026-09-18-moved.md',
        postFile('Moved', MOVED, `activitypub:\n  id: '${FORMER}'\n`),
      );
      await box.cms.sync();
      await recordDeleted(box.contentDir, 'https://old.example/?p=9');
      await reply(box, ADA, 1, 'A reply here.');

      for (const object of [
        POST,
        `${POST}?v=2`,
        `${BASE}/2026/01/deleted-long-ago/`,
        `${BASE}/wiki/a-page/`,
        FORMER,
        'https://old.example/?p=9',
        noteId(ADA, 1),
      ]) {
        assert.equal(await logs(box, EVE, activity(EVE, type, object)), true, object);
      }
    });
  }
});

describe('an undone like', () => {
  it('that was not logged changes nothing, whether it is embedded or named', async () => {
    const box = await site();
    const like = { ...activity(EVE, 'Like', ELSEWHERE), actor: EVE.id };
    await deliver(box, EVE, like);

    assert.equal(await logs(box, EVE, activity(EVE, 'Undo', like)), false);
    await deliver(box, EVE, activity(EVE, 'Undo', `${EVE.id}/activities/unknown`));
    await page(box);
  });

  it('of something here is logged, also when it arrives before the like', async () => {
    const box = await site();
    const like = { ...activity(EVE, 'Like', POST), actor: EVE.id };
    assert.equal(await logs(box, EVE, activity(EVE, 'Undo', like)), true);
  });

  it('is logged when an older log holds the like', async () => {
    const box = await site();
    const like = { ...activity(EVE, 'Like', ELSEWHERE), actor: EVE.id };
    await deliver(box, EVE, activity(EVE, 'Like', POST));
    const again = await restart(box, async () => {
      const line = JSON.stringify({ receivedAt: '2026-09-20T11:00:00.000Z', ...like });
      await writeFile(`${inboxDirectory(box.contentDir)}/2026-08.jsonl`, `${line}\n`);
    });
    assert.equal(await logs(again, EVE, activity(EVE, 'Undo', like)), true);
  });
});

describe('the Delete of an account', () => {
  const spelled = { 'by its id': EVE.id, 'as a Tombstone': { id: EVE.id, type: 'Tombstone' } };
  for (const [how, object] of Object.entries(spelled)) {
    it(`is not logged when the site never had anything to do with the account, named ${how}`, async () => {
      const box = await site();
      assert.equal(await logs(box, EVE, activity(EVE, 'Delete', object)), false);
    });

    it(`is logged when the account sent something here before, named ${how}`, async () => {
      const box = await site();
      await deliver(box, EVE, activity(EVE, 'Like', POST));
      await deliver(box, EVE, activity(EVE, 'Delete', object));
      assert.deepEqual(types(box), ['Delete'], 'in place of what the account sent');
    });
  }

  it('is logged for a follower the log does not name, and ends the follow', async () => {
    const box = await site();
    await follow(box, EVE);
    const again = await restart(box, async () => {
      await writeFile(`${inboxDirectory(box.contentDir)}/2026-09.jsonl`, '');
    });
    assert.deepEqual([types(again), again.cms.admin.countFollowers()], [[], 1]);

    await deliver(again, EVE, activity(EVE, 'Delete', EVE.id));
    assert.deepEqual(types(again), ['Delete']);
    assert.equal(again.cms.admin.countFollowers(), 0);
  });

  it('is not what the Delete of a note is, which is logged from anybody', async () => {
    const box = await site();
    assert.equal(await logs(box, EVE, activity(EVE, 'Delete', noteId(EVE, 1))), true);
  });
});

describe('a post from another server', () => {
  const alone = { inReplyTo: undefined };

  it('is not logged when it has nothing to do with this site', async () => {
    const box = await site();
    assert.equal(await logs(box, EVE, activity(EVE, 'Create', note(EVE, 1, 'Hi.', alone))), false);
  });

  for (const [how, extra] of Object.entries({
    'answers something the site does not know': { inReplyTo: ELSEWHERE },
    'quotes a post here': {
      ...alone,
      '@context': [AS, { quoteUrl: 'as:quoteUrl' }],
      quoteUrl: POST,
    },
    'is addressed to somebody here': { ...alone, cc: [ACTOR] },
    'mentions somebody here': { ...alone, tag: [{ type: 'Mention', href: ACTOR }] },
  })) {
    it(`is logged when it ${how}`, async () => {
      const box = await site();
      assert.equal(await logs(box, EVE, activity(EVE, 'Create', note(EVE, 1, 'Hi.', extra))), true);
    });
  }

  it('shows under the post it answers, with its words cut short, when it is very long', async () => {
    const box = await site('show');
    const words = `Start. ${'<b>words</b> '.repeat(60_000)}End.`;
    await reply(box, EVE, 1, words, { type: 'Article', url: `${noteId(EVE, 1)}/read` });

    const [line] = readInboxLog(box.contentDir);
    assert.ok(Buffer.byteLength(line?.json ?? '') <= MAX_LOGGED_ACTIVITY_BYTES);
    const html = await page(box);
    assert.ok(html.includes('Start.') && !html.includes('End.'));
    assert.ok(html.includes(`${noteId(EVE, 1)}/read`), 'a link to the whole of it');

    assert.equal(
      await logs(box, EVE, activity(EVE, 'Create', note(EVE, 1, words, { type: 'Article' }))),
      false,
      'delivered again, it is recognised',
    );
  });
});

describe('replies to something the site has never seen', () => {
  it('are dropped oldest first past a limit, and the newer ones still find their parent', async () => {
    const box = await site('hold');
    const waiting = (n: number, inReplyTo: string) => ({
      receivedAt: '2026-09-20T11:00:00.000Z',
      review: 'waiting',
      actor: EVE.id,
      ...activity(EVE, 'Create', note(EVE, n, `Reply ${String(n)}.`, { inReplyTo })),
    });
    const full = await restart(box, async () => {
      const lines = Array.from({ length: MAX_UNPLACED_REPLIES }, (_, n) =>
        waiting(
          n + 10,
          n === MAX_UNPLACED_REPLIES - 1 ? noteId(ADA, 1) : `${ELSEWHERE}/${String(n)}`,
        ),
      );
      await mkdir(inboxDirectory(box.contentDir), { recursive: true });
      await writeFile(
        `${inboxDirectory(box.contentDir)}/2026-09.jsonl`,
        lines.map((line) => `${JSON.stringify(line)}\n`).join(''),
      );
    });

    await reply(full, EVE, 5, 'One more.', { inReplyTo: ELSEWHERE });

    const kept = readInboxLog(full.contentDir).map(({ json }) => json);
    assert.ok(kept.length < MAX_UNPLACED_REPLIES);
    assert.ok(kept.some((json) => json.includes('One more.')));
    assert.ok(!kept.some((json) => json.includes('Reply 10.')));
    assert.equal(full.cms.admin.countInboxActivities(), kept.length);

    await reply(full, ADA, 1, 'The parent.');
    const last = `Reply ${String(MAX_UNPLACED_REPLIES + 9)}.`;
    assert.ok(
      full.cms.admin
        .listCommentsFor('/2026/09/hello-world/')
        .some((one) => one.content.markdown === last),
    );
  });
});

describe('how much one host may deliver', () => {
  const like = (from: Peer) => activity(from, 'Like', POST);

  it('is limited for its accounts together, answered 429 with Retry-After, and free again later', async () => {
    const box = await site('known', undefined, { inboxActivitiesPerHost: 3 });
    for (const from of [ADA, MAL, ADA]) assert.equal(await send(box, from, like(from)), 202);

    const refused = like(MAL);
    assert.equal(await send(box, MAL, refused), 429);
    assert.equal(box.lastAnswer?.headers.get('retry-after'), '600');
    assert.equal(await send(box, EVE, like(EVE)), 202, 'another host is not affected');
    assert.equal(types(box).length, 4);

    box.clock.at = new Date(box.clock.at.getTime() + 601_000);
    assert.equal(
      await send(box, MAL, refused),
      202,
      'the same activity is taken when it is sent again',
    );
    assert.equal(types(box).length, 5);
  });

  it('is not used up by deliveries whose signature is not the account’s', async () => {
    const box = await site('known', undefined, { inboxActivitiesPerHost: 1 });
    const forged = { id: ADA.id, key: EVE.key };
    for (let n = 0; n < 3; n += 1) assert.equal(await send(box, forged, like(ADA)), 401);
    assert.equal(await send(box, ADA, like(ADA)), 202);
  });

  it('covers an Undo that is delivered again', async () => {
    const box = await site('known', undefined, { inboxActivitiesPerHost: 2 });
    const undone = activity(ADA, 'Undo', like(ADA)['id']);
    assert.equal(await send(box, ADA, undone), 202);
    assert.equal(await send(box, ADA, undone), 202);
    assert.equal(await send(box, ADA, undone), 429);
  });

  it('covers activities that have no id', async () => {
    const box = await site('known', undefined, { inboxActivitiesPerHost: 2 });
    for (let n = 0; n < 4; n += 1) {
      await send(box, ADA, { ...like(ADA), id: undefined, object: `${POST}?n=${String(n)}` });
    }
    assert.equal(types(box).length, 2);
  });
});
