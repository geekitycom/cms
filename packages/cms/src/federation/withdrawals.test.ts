/** An `Undo` or a `Delete` counts whether it arrives before or after what it takes back. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';

import { queuedMessages } from '../__testing__/federation-queue.ts';
import { nextEvent } from '../__testing__/wait.ts';
import { writeUsers } from '../admin/__testing__/users.ts';
import {
  ACTOR,
  ADA,
  AS,
  BASE,
  EVE,
  POST,
  USER,
  VERIFYING_READS,
  activity,
  answers,
  comments,
  deliver,
  follow,
  logged,
  note,
  noteId,
  page,
  posted,
  quote,
  reply,
  requestQuote,
  requested,
  restart,
  send,
  serve,
  site,
  useSignedInbox,
  web,
} from './__testing__/signed-inbox.ts';
import type { Peer, Site } from './__testing__/signed-inbox.ts';
import { readAllQuoteAuthorizations } from './quotes.ts';
import { inboxDirectory, readFollowers, readInboxLog } from './records.ts';
import { MAX_UNMATCHED_WITHDRAWALS } from './unmatched-withdrawals.ts';

useSignedInbox();

const HOUR_MS = 60 * 60 * 1000;
const SECOND_USER = 'second';
const actorOf = (username: string): string => `${BASE}/author/${username}/`;

function following(n: number, object = ACTOR, from: Peer = ADA) {
  return { id: `${from.id}/follows/${String(n)}`, type: 'Follow', actor: from.id, object };
}

const undo = (object: unknown, from: Peer = ADA) => activity(from, 'Undo', object);

function followers(box: Site, username = USER): string[] {
  const inFile = readFollowers(box.contentDir, username).map((one) => one.actorId);
  const indexed = box.cms.admin
    .listFollowers()
    .filter((one) => one.username === username)
    .map((one) => one.actorId);
  assert.deepEqual(indexed, inFile, 'the index says what the file says');
  return inFile;
}

function types(box: Site): string[] {
  return readInboxLog(box.contentDir).map(({ json }) => String(JSON.parse(json).type));
}

function until(what: string, holds: () => boolean): Promise<void> {
  return nextEvent(what, (done) => {
    const timer = setInterval(() => {
      if (holds()) done();
    }, 20);
    return () => clearInterval(timer);
  });
}

const approvals = (box: Site): string[] =>
  readAllQuoteAuthorizations(box.contentDir).map((one) => one.quote);

describe('a Follow and its Undo', () => {
  it('in order, leave no follower, and a new Follow after them is recorded', async () => {
    const box = await site();
    await deliver(box, ADA, following(1));
    await deliver(box, ADA, undo(following(1)));
    assert.deepEqual(followers(box), []);

    await deliver(box, ADA, following(2));
    assert.deepEqual(followers(box), [ADA.id]);
  });

  for (const [how, object] of [
    ['embeds the Follow', following(1)],
    ['names it by id', following(1).id],
  ] as const) {
    for (const [when, between] of [
      ['at once', (box: Site) => Promise.resolve(box)],
      ['after a restart', (box: Site) => restart(box)],
    ] as const) {
      it(`in the other order, when the Undo ${how} and the Follow comes ${when}`, async () => {
        const first = await site();
        await deliver(first, ADA, undo(object));
        const box = await between(first);
        await deliver(box, ADA, following(1));

        assert.deepEqual(followers(box), []);
        assert.deepEqual(types(box), ['Undo'], 'the Follow is not logged');
        assert.deepEqual(posted, [], 'and is not accepted');

        await deliver(box, ADA, following(2));
        assert.deepEqual(followers(box), [ADA.id], 'a new Follow counts');
      });
    }
  }

  // Misskey names a follow by the two accounts, so each new one has the id of the last.
  for (const [what, lines] of [
    ['the Follow is a day old', [following(1)]],
    ['only the Undo is here, and it is a day old', [undo(following(1))]],
  ] as const) {
    it(`leave a follower when the Follow is sent again under its old id and ${what}`, async () => {
      const first = await site();
      const receivedAt = new Date(first.clock.at.getTime() - 25 * HOUR_MS).toISOString();
      const month = path.join(inboxDirectory(first.contentDir), `${receivedAt.slice(0, 7)}.jsonl`);
      const box = await restart(first, async () => {
        await mkdir(path.dirname(month), { recursive: true });
        const logged = lines.map(
          (line) => `${JSON.stringify({ receivedAt, actor: ADA.id, ...line })}\n`,
        );
        await writeFile(month, logged.join(''));
      });
      if (what.startsWith('the Follow')) await deliver(box, ADA, undo(following(1)));
      assert.deepEqual(followers(box), []);

      await deliver(box, ADA, following(1));
      assert.deepEqual(followers(box), [ADA.id]);
      assert.deepEqual(types(box), ['Follow'], 'it takes the place of the old lines');

      const again = await restart(box);
      assert.deepEqual(followers(again), [ADA.id]);
      await deliver(again, ADA, undo(following(1)));
      assert.deepEqual(followers(again), []);
    });
  }

  it('leave no follower when the Undo is handled while the Follow reads the actor', async () => {
    const box = await site();
    let reads = 0;
    let release = (): void => undefined;
    const waiting = new Promise<void>((reached) => {
      answers.set(ADA.id, async () => {
        reads += 1;
        if (reads === VERIFYING_READS + 1) {
          reached();
          await new Promise<void>((done) => (release = done));
        }
        return undefined;
      });
    });
    const arriving = deliver(box, ADA, following(1));
    await waiting;
    await deliver(box, ADA, undo(following(1)));
    release();
    await arriving;

    assert.deepEqual(types(box), ['Follow', 'Undo']);
    assert.deepEqual(followers(box), []);
    assert.deepEqual(posted, []);
  });

  it('leave no follower when the Follow failed and is handled again after the Undo', async () => {
    const box = await site();
    let reads = 0;
    answers.set(ADA.id, () => {
      reads += 1;
      return reads > VERIFYING_READS ? new Response('Busy.', { status: 503 }) : undefined;
    });
    await send(box, ADA, following(1));
    assert.deepEqual(types(box), ['Follow'], 'it was logged before it failed');
    assert.deepEqual(followers(box), []);
    answers.clear();

    await deliver(box, ADA, undo(following(1)));
    await send(box, ADA, following(1));
    assert.deepEqual(followers(box), []);
  });

  it('leave no follower when the queue tries the Follow again after the Undo', async () => {
    const box = await site('known', undefined, { queue: undefined });
    await serve(box);
    let reads = 0;
    answers.set(ADA.id, () => {
      reads += 1;
      return reads > VERIFYING_READS ? new Response('Busy.', { status: 503 }) : undefined;
    });
    const attempts = () => queuedMessages(box.dataDir) as { attempt?: number }[];
    await deliver(box, ADA, following(1));
    await until('the retry', () => attempts().some(({ attempt = 0 }) => attempt > 0));
    answers.clear();

    await deliver(box, ADA, undo(following(1)));
    await until('the end of the queue', () => attempts().length === 0);
    await box.cms.close();

    assert.deepEqual(types(box), ['Follow', 'Undo']);
    assert.deepEqual(readFollowers(box.contentDir, USER), []);
    assert.deepEqual(posted, []);
  });

  it('leave the follower of a newer Follow, when the Undo of the older one is late', async () => {
    const box = await site();
    await deliver(box, ADA, following(1));
    await deliver(box, ADA, following(2));
    await deliver(box, ADA, undo(following(1)));
    assert.deepEqual(followers(box), [ADA.id]);

    await deliver(box, ADA, undo(following(2)));
    assert.deepEqual(followers(box), []);
  });
});

describe('an Undo that names the Follow by id', () => {
  it('removes the follower without asking the sender’s server for the Follow', async () => {
    const box = await site();
    await deliver(box, ADA, following(1));
    requested.length = 0;
    await deliver(box, ADA, undo(following(1).id));
    assert.deepEqual(followers(box), []);
    assert.ok(!requested.includes(following(1).id));
  });

  it('removes a follower the log does not name, when the sender’s server has the Follow', async () => {
    const box = await site();
    await follow(box, ADA);
    web[following(7).id] = { '@context': AS, ...following(7) };
    await deliver(box, ADA, undo(following(7).id));
    delete web[following(7).id];
    assert.deepEqual(followers(box), []);
  });

  it('changes nothing when another account sent it', async () => {
    const box = await site();
    await deliver(box, ADA, following(1));
    await deliver(box, EVE, undo(following(1).id, EVE));
    assert.deepEqual(followers(box), [ADA.id]);
  });

  it('does not keep the Follow away when another account sent it first', async () => {
    const box = await site();
    await deliver(box, EVE, undo(following(1).id, EVE));
    await deliver(box, ADA, following(1));
    assert.deepEqual(followers(box), [ADA.id]);
  });
});

describe('an Undo of a Follow of one of two users', () => {
  async function followingBoth(): Promise<Site> {
    const box = await site();
    writeUsers(box.dataDir, [
      { username: USER, email: 'blog@example.com' },
      { username: SECOND_USER, email: 'second@example.com' },
    ]);
    await deliver(box, ADA, following(1));
    await deliver(box, ADA, following(2, actorOf(SECOND_USER)));
    assert.deepEqual([followers(box), followers(box, SECOND_USER)], [[ADA.id], [ADA.id]]);
    return box;
  }

  it('leaves the other', async () => {
    const box = await followingBoth();
    await deliver(box, ADA, undo(following(1)));
    assert.deepEqual([followers(box), followers(box, SECOND_USER)], [[], [ADA.id]]);
  });

  for (const [what, object] of [
    ['a user this site no longer has', actorOf('former')],
    ['an account on another site', EVE.id],
  ] as const) {
    it(`leaves both when it names ${what}`, async () => {
      const box = await followingBoth();
      await deliver(box, ADA, undo(following(9, object)));
      assert.deepEqual([followers(box), followers(box, SECOND_USER)], [[ADA.id], [ADA.id]]);
    });
  }

  it('leaves both when it names a Follow nobody has', async () => {
    const box = await followingBoth();
    await deliver(box, ADA, undo(following(9).id));
    assert.deepEqual([followers(box), followers(box, SECOND_USER)], [[ADA.id], [ADA.id]]);
  });
});

describe('a QuoteRequest', () => {
  const REQUEST = `${ADA.id}/quote_requests/1`;

  it('is approved, and the approval ends with its Undo', async () => {
    const box = await site();
    await requestQuote(box, ADA, 1);
    assert.deepEqual(approvals(box), [noteId(ADA, 1)]);
    await deliver(box, ADA, undo(REQUEST));
    assert.deepEqual(approvals(box), []);
  });

  for (const [what, withdrawal] of [
    ['its Undo', () => undo(REQUEST)],
    ['the Delete of the quote', () => activity(ADA, 'Delete', noteId(ADA, 1))],
  ] as const) {
    it(`is not approved after ${what}, also after a restart`, async () => {
      const first = await site('show');
      await deliver(first, ADA, withdrawal());
      const box = await restart(first);
      await requestQuote(box, ADA, 1);
      assert.deepEqual(approvals(box), []);
      assert.deepEqual(posted, []);
    });
  }

  it('is approved when another account took back the same ids', async () => {
    const box = await site();
    await deliver(box, EVE, undo(REQUEST, EVE));
    await deliver(box, EVE, activity(EVE, 'Delete', noteId(ADA, 1)));
    await requestQuote(box, ADA, 1);
    assert.deepEqual(approvals(box), [noteId(ADA, 1)]);
  });
});

describe('a reply or a quote after its Delete', () => {
  for (const rule of ['hold', 'show'] as const) {
    it(`is not recorded under "${rule}", also after a restart`, async () => {
      const first = await site(rule);
      await deliver(first, ADA, activity(ADA, 'Delete', noteId(ADA, 1)));
      await deliver(first, ADA, activity(ADA, 'Delete', noteId(ADA, 2)));
      const box = await restart(first);
      await reply(box, ADA, 1, 'Never mind.');
      await quote(box, ADA, 2, 'Nor this.');

      assert.deepEqual(comments(box), []);
      assert.deepEqual([...logged(box, noteId(ADA, 1)), ...logged(box, noteId(ADA, 2))], []);
      assert.doesNotMatch(await page(box), /Never mind|Nor this/);
      assert.deepEqual(types(box), ['Delete', 'Delete']);
    });
  }

  it('is recorded when another account sent the Delete', async () => {
    const box = await site('show');
    await deliver(box, EVE, activity(EVE, 'Delete', noteId(ADA, 1)));
    await reply(box, ADA, 1, 'Still here.');
    assert.match(await page(box), /Still here\./);
  });
});

describe('a like after its Undo', () => {
  it('is not recorded, and a new like is', async () => {
    const box = await site();
    const like = { ...activity(ADA, 'Like', POST), actor: ADA.id };
    await deliver(box, ADA, undo(like));
    await deliver(box, ADA, like);
    assert.deepEqual(types(box), ['Undo']);
    await deliver(box, ADA, activity(ADA, 'Like', POST));
    assert.deepEqual(types(box), ['Undo', 'Like']);
  });
});

describe('withdrawals of things the site has never seen', () => {
  it('are dropped oldest first past a limit, and never one that takes something back', async () => {
    const first = await site('show');
    const said = activity(ADA, 'Create', note(ADA, 1, 'Taken back.'));
    const line = (sent: Record<string, unknown>, actor: string) =>
      `${JSON.stringify({ receivedAt: '2026-09-20T11:00:00.000Z', actor, ...sent })}\n`;
    const box = await restart(first, async () => {
      await mkdir(inboxDirectory(first.contentDir), { recursive: true });
      await writeFile(
        `${inboxDirectory(first.contentDir)}/2026-09.jsonl`,
        [
          line(activity(ADA, 'Delete', noteId(ADA, 1)), ADA.id),
          line(said, ADA.id),
          ...Array.from({ length: MAX_UNMATCHED_WITHDRAWALS }, (_, n) =>
            line(activity(EVE, 'Delete', noteId(EVE, n + 10)), EVE.id),
          ),
        ].join(''),
      );
    });

    await deliver(box, EVE, activity(EVE, 'Delete', noteId(EVE, 5)));

    const kept = readInboxLog(box.contentDir).map(({ json }) => String(JSON.parse(json).object));
    assert.ok(kept.length < MAX_UNMATCHED_WITHDRAWALS);
    assert.ok(kept.includes(noteId(ADA, 1)), 'the Delete of a note in the log stays');
    assert.ok(kept.includes(noteId(EVE, 5)), 'the newest stays');
    assert.ok(!kept.includes(noteId(EVE, 10)), 'the oldest goes');
    assert.equal(box.cms.admin.countInboxActivities(), kept.length);
    assert.doesNotMatch(await page(box), /Taken back/);
  });
});
