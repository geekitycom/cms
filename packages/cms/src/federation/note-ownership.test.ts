import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it, mock } from 'node:test';

import { moderateComment } from '../comments/moderate.ts';
import { addComment } from '../comments/records.ts';
import { repliesKey } from '../content/guids.ts';
import type { FediverseReplyRule } from '../site/fediverse-replies.ts';
import {
  ADA,
  AS,
  BASE,
  EVE,
  MAL,
  PERMALINK,
  POST,
  activity,
  addPost,
  comments,
  deliver,
  follow,
  get,
  logged,
  moderate,
  note,
  noteId,
  page,
  postFile,
  reply,
  requested,
  restart,
  serveNote,
  site,
  useSignedInbox,
} from './__testing__/signed-inbox.ts';
import type { Peer, Site } from './__testing__/signed-inbox.ts';
import { inboxFile } from './records.ts';
import { applyEdit } from './note-edits.ts';
import { deleteModerated } from './reply-review.ts';

useSignedInbox();

type Row = ReturnType<typeof activity>;

/** A `Create` from `from` whose note carries the given id, later than the note it names. */
function claim(from: Peer, id: string, text: string, extra: Record<string, unknown> = {}): Row {
  return activity(
    from,
    'Create',
    note(from, 90, text, { id, published: '2026-09-20T11:30:00Z', ...extra }),
  );
}

async function withLoggedRows(box: Site, rows: readonly (readonly [Peer, Row])[]): Promise<Site> {
  const receivedAt = box.clock.at.toISOString();
  const file = inboxFile(box.contentDir, receivedAt);
  return await restart(box, async () => {
    const held = await readFile(file, 'utf8').catch(() => '');
    const lines = rows.map(([from, row]) =>
      JSON.stringify({ receivedAt, recipient: null, '@context': AS, actor: from.id, ...row }),
    );
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `${held}${lines.join('\n')}\n`, 'utf8');
  });
}

async function withDeliveries(box: Site, rows: readonly (readonly [Peer, Row])[]): Promise<Site> {
  for (const [from, row] of rows) await deliver(box, from, row);
  return box;
}

const ARRIVALS = [
  { how: 'delivered', arrive: withDeliveries },
  { how: 'already in the log', arrive: withLoggedRows },
] as const;

const OWN_REPLY = '/2026/09/my-answer/';

async function withOwnReply(): Promise<Site> {
  const box = await site('show');
  await addPost(
    box.contentDir,
    '2026-09-19-my-answer.md',
    postFile('My answer', OWN_REPLY, `in-reply-to: ${POST}\n`),
  );
  await box.cms.sync();
  assert.ok((await page(box)).includes('Words of My answer.'), 'in the thread at first');
  return box;
}

for (const { how, arrive } of ARRIVALS) {
  describe(`a Create of another account’s note, ${how}`, () => {
    const NAMED: readonly (readonly [string, Row, Peer])[] = [
      ['from another server', claim(EVE, noteId(ADA, 1), 'Other words.'), EVE],
      [
        'from the same server, attributed to its author',
        claim(MAL, noteId(ADA, 1), 'Other words.', { attributedTo: ADA.id }),
        MAL,
      ],
      [
        'from the same server, attributed to its sender',
        claim(MAL, noteId(ADA, 1), 'Other words.'),
        MAL,
      ],
      [
        'from the same server, attributed to nobody',
        claim(MAL, noteId(ADA, 1), 'Other words.', { attributedTo: undefined }),
        MAL,
      ],
    ];
    for (const [who, row, from] of NAMED) {
      for (const rule of ['show', 'known'] as const) {
        it(`${who}, leaves the reply on the page and queues nothing under "${rule}"`, async () => {
          let box = await site(rule);
          await follow(box, ADA);
          await reply(box, ADA, 1, 'Ada’s words.');

          box = await arrive(box, [[from, row]]);

          const html = await page(box);
          assert.ok(html.includes('Ada’s words.'));
          assert.ok(!html.includes('Other words.'));
          const feed = await get(box, '/comments/feed/');
          assert.ok(feed.includes('Ada’s words.'));
          assert.ok(!feed.includes('Other words.'));
          assert.equal(feed.split('<item>').length, 2, 'the reply is in the feed once');
          assert.deepEqual(comments(box), []);
        });
      }
    }

    it('gives no right to delete the note, named by id or embedded', async () => {
      let box = await site('show');
      await reply(box, ADA, 1, 'Ada’s words.');

      box = await arrive(box, [
        [EVE, activity(EVE, 'Create', noteId(ADA, 1))],
        [EVE, claim(EVE, noteId(ADA, 1), 'Other words.')],
        [EVE, activity(EVE, 'Delete', noteId(ADA, 1))],
      ]);

      assert.ok((await page(box)).includes('Ada’s words.'));
    });

    it('leaves the author able to delete it', async () => {
      let box = await site('show');
      await reply(box, ADA, 1, 'Ada’s words.');

      box = await arrive(box, [
        [EVE, activity(EVE, 'Create', noteId(ADA, 1))],
        [EVE, claim(EVE, noteId(ADA, 1), 'Other words.')],
        [ADA, activity(ADA, 'Delete', noteId(ADA, 1))],
      ]);

      const html = await page(box);
      assert.ok(!html.includes('Ada’s words.'));
      assert.ok(!html.includes('Other words.'));
    });

    for (const type of ['Like', 'Announce']) {
      it(`gives no right to undo another account’s ${type}`, async () => {
        let box = await site('show');
        const reaction = activity(ADA, type, POST);
        const id = String(reaction['id']);
        await deliver(box, ADA, reaction);

        box = await arrive(box, [
          [EVE, activity(EVE, 'Create', id)],
          [MAL, claim(MAL, id, 'Other words.')],
          [EVE, activity(EVE, 'Undo', id)],
          [MAL, activity(MAL, 'Undo', id)],
        ]);
        assert.ok((await page(box)).includes(ADA.id));

        await deliver(box, ADA, activity(ADA, 'Undo', id));
        assert.ok(!(await page(box)).includes(ADA.id), 'its sender can');
      });
    }

    it('leaves the site’s own reply posts in the thread', async () => {
      const own = `${BASE}${OWN_REPLY}`;
      const box = await arrive(await withOwnReply(), [
        [EVE, claim(EVE, own, 'Other words.')],
        [EVE, activity(EVE, 'Create', own)],
        [EVE, activity(EVE, 'Delete', own)],
      ]);

      const html = await page(box);
      assert.ok(html.includes('Words of My answer.'));
      assert.ok(!html.includes('Other words.'));
    });

    it('does not keep the note from being shown when it arrives', async () => {
      let box = await site();
      await follow(box, ADA);
      box = await arrive(box, [
        [EVE, claim(EVE, noteId(ADA, 1), 'Other words.')],
        [EVE, activity(EVE, 'Create', noteId(ADA, 1))],
      ]);

      await reply(box, ADA, 1, 'Ada’s words.');

      assert.ok((await page(box)).includes('Ada’s words.'));
    });

    it('leaves a fetched copy of the note in the log and on the page', async () => {
      let box = await site('show');
      serveNote(note(EVE, 1, 'Eve’s point.'), [noteId(ADA, 5)]);
      serveNote(note(ADA, 5, 'Ada, fetched.', { inReplyTo: noteId(EVE, 1) }), []);
      await reply(box, EVE, 1, 'Eve’s point.');
      await box.cms.replyBackfill.sweep();
      assert.ok((await page(box)).includes('Ada, fetched.'), 'fetched at first');

      box = await arrive(box, [
        [EVE, activity(EVE, 'Create', noteId(ADA, 5))],
        [EVE, claim(EVE, noteId(ADA, 5), 'Other words.')],
      ]);

      assert.ok((await page(box)).includes('Ada, fetched.'));
      assert.equal(logged(box, noteId(ADA, 5)).filter((row) => row.fetched).length, 1);
    });

    it('does not keep the note from being fetched', async () => {
      let box = await site('show');
      serveNote(note(EVE, 1, 'Eve’s point.'), [noteId(ADA, 6)]);
      serveNote(note(ADA, 6, 'Ada, fetched later.', { inReplyTo: noteId(EVE, 1) }), []);
      await reply(box, EVE, 1, 'Eve’s point.');
      box = await arrive(box, [[EVE, activity(EVE, 'Create', noteId(ADA, 6))]]);

      await box.cms.replyBackfill.sweep();

      assert.ok((await page(box)).includes('Ada, fetched later.'));
    });

    it('sends the backfill to no server but the sender’s', async () => {
      const third = 'https://third.example/notes/1';
      const box = await arrive(await site('show'), [[EVE, claim(EVE, third, 'Other words.')]]);

      await box.cms.replyBackfill.sweep();

      assert.ok(!requested.includes(third));
    });

    it('under an activity id its author already used, leaves the reply in place', async () => {
      let box = await site('show');
      const create = activity(ADA, 'Create', note(ADA, 1, 'Ada’s words.'));
      await deliver(box, ADA, create);
      box = await restart(box);

      box = await arrive(box, [
        [MAL, { ...claim(MAL, noteId(MAL, 1), 'Mal’s words.'), id: create['id'] }],
      ]);

      const html = await page(box);
      assert.ok(html.includes('Ada’s words.'));
      assert.ok(html.includes('Mal’s words.'));
    });
  });
}

describe('an activity under an id another account on its server used first', () => {
  async function afterUseOf(id: unknown, box: Site): Promise<Site> {
    await deliver(box, MAL, { ...activity(MAL, 'Like', POST), id });
    return box;
  }

  it('takes the reply off the page when it is its author’s Delete', async () => {
    const box = await site('show');
    await reply(box, ADA, 1, 'Ada’s words.');
    const remove = activity(ADA, 'Delete', noteId(ADA, 1));
    await afterUseOf(remove['id'], box);
    assert.ok((await page(box)).includes('Ada’s words.'), 'on the page at first');

    await deliver(box, ADA, remove);

    assert.ok(!(await page(box)).includes('Ada’s words.'));
    const html = await page(await restart(box));
    assert.ok(!html.includes('Ada’s words.'), 'and still off it once the index is rebuilt');
    assert.ok(html.includes(MAL.id), 'beside the like that used the id first');
  });

  it('shows the reply when it is a Create', async () => {
    const create = activity(ADA, 'Create', note(ADA, 1, 'Ada’s words.'));
    const box = await afterUseOf(create['id'], await site('show'));

    await deliver(box, ADA, create);

    assert.ok((await page(box)).includes('Ada’s words.'));
  });

  it('shows the reply when the id used first is the note’s own', async () => {
    const box = await afterUseOf(noteId(ADA, 1), await site('show'));

    await reply(box, ADA, 1, 'Ada’s words.');

    assert.ok((await page(box)).includes('Ada’s words.'));
  });

  it('takes the like back when it is an Undo', async () => {
    const box = await site('show');
    const like = activity(ADA, 'Like', POST);
    await deliver(box, ADA, like);
    const undo = activity(ADA, 'Undo', like['id']);
    await afterUseOf(undo['id'], box);
    assert.ok((await page(box)).includes(ADA.id), 'liked at first');

    await deliver(box, ADA, undo);

    assert.ok(!(await page(box)).includes(ADA.id));
  });

  it('can be undone by its own sender only when it is a Like', async () => {
    const like = activity(ADA, 'Like', POST);
    const box = await afterUseOf(like['id'], await site('show'));
    await deliver(box, ADA, like);

    await deliver(box, MAL, activity(MAL, 'Undo', like['id']));
    const html = await page(box);
    assert.ok(html.includes(ADA.id));
    assert.ok(!html.includes(MAL.id));

    await deliver(box, ADA, activity(ADA, 'Undo', like['id']));
    assert.ok(!(await page(box)).includes(ADA.id));
  });
});

describe('how often the log is read about one note', () => {
  async function readsAbout(box: Site, id: string, act: () => Promise<unknown>): Promise<number> {
    const read = mock.method(box.cms.admin, 'listActivitiesAbout');
    await act();
    read.mock.restore();
    return read.mock.calls.filter((call) => call.arguments[0]?.includes(id)).length;
  }

  async function heldReplyWith(rule: FediverseReplyRule, rows: readonly Row[]): Promise<Site> {
    const box = await site(rule);
    await reply(box, EVE, 1, 'Eve’s words.');
    assert.equal(comments(box)[0]?.status, 'pending');
    if (rule === 'hold') await moderate(box, 'approve', 'Eve’s words.');
    return await withLoggedRows(
      box,
      rows.map((row) => [EVE, row] as const),
    );
  }

  const answers = (count: number): Row[] =>
    Array.from({ length: count }, (_unused, at) =>
      activity(
        EVE,
        'Create',
        note(EVE, 100 + at, `Answer ${String(at)}.`, { inReplyTo: noteId(EVE, 1) }),
      ),
    );
  const repeats = (count: number): Row[] =>
    Array.from({ length: count }, () => activity(EVE, 'Create', note(EVE, 1, 'Eve’s words.')));

  for (const [where, url] of [
    ['the page', PERMALINK],
    ['the comments feed', '/comments/feed/'],
  ] as const) {
    it(`does not grow with the answers to a held reply, on ${where}`, async () => {
      const reads: number[] = [];
      for (const count of [2, 9]) {
        const box = await heldReplyWith('hold', answers(count));
        const read = await readsAbout(box, noteId(EVE, 1), async () => {
          const shown = (await get(box, url)).match(/Answer \d+\./g);
          assert.equal(new Set(shown).size, count, 'every answer is shown');
        });
        reads.push(read);
      }
      assert.equal(reads[1], reads[0]);
    });
  }

  it('does not grow with the repeats of a pending note, on the page or for the next delivery', async () => {
    const reads: (readonly [number, number])[] = [];
    for (const count of [2, 9]) {
      const box = await heldReplyWith('known', repeats(count));
      const id = noteId(EVE, 1);
      const onPage = await readsAbout(box, id, async () => await page(box));
      const delivering = await readsAbout(box, id, async () => await reply(box, EVE, 2, 'More.'));
      assert.equal(comments(box).length, 2, 'the next note waits too');
      reads.push([onPage, delivering]);
    }
    assert.deepEqual(reads[1], reads[0]);
  });
});

describe('a Create of the sender’s own note', () => {
  it('is shown when the note names several authors, the sender among them', async () => {
    const box = await site('show');
    await reply(box, ADA, 1, 'Two of us wrote this.', {
      attributedTo: [{ type: 'Person', id: MAL.id }, ADA.id],
    });
    assert.ok((await page(box)).includes('Two of us wrote this.'));
  });

  it('is kept in the log, without a reply, when it names the note by id alone', async () => {
    const box = await site('show');
    await deliver(box, ADA, activity(ADA, 'Create', noteId(ADA, 1)));
    assert.equal(logged(box, noteId(ADA, 1)).length, 1);
    assert.deepEqual(box.cms.admin.listReplies(), []);
  });

  it('is not logged when the note is another account’s', async () => {
    const box = await site('show');
    await deliver(box, EVE, claim(EVE, noteId(ADA, 1), 'Other words.'));
    assert.deepEqual(logged(box, noteId(ADA, 1)), []);
  });
});

describe('a comment held for one account under another account’s note id', () => {
  async function holdCopy(box: Site): Promise<void> {
    await addComment(
      { admin: box.cms.admin, contentDir: box.contentDir, dataDir: box.dataDir },
      {
        id: repliesKey(noteId(ADA, 1)),
        permalink: PERMALINK,
        source: 'activitypub',
        kind: 'reply',
        author: { name: 'Eve', url: null, email: null, avatar: null },
        content: { markdown: 'Held words.', html: '<p>Held words.</p>' },
        submitted: box.clock.at.toISOString(),
        url: null,
        status: 'pending',
        addressHash: null,
        inReplyTo: null,
        notify: false,
        origin: noteId(ADA, 1),
        actor: EVE.id,
      },
    );
  }

  async function withHeldCopy(): Promise<Site> {
    const first = await site();
    await follow(first, ADA);
    await reply(first, ADA, 1, 'Ada’s words.');
    const box = await withLoggedRows(first, [[EVE, claim(EVE, noteId(ADA, 1), 'Held words.')]]);
    await holdCopy(box);
    return box;
  }

  it('leaves the reply on the page', async () => {
    const box = await withHeldCopy();
    assert.ok((await page(box)).includes('Ada’s words.'));
  });

  it('takes only its own Create with it when a moderator deletes it', async () => {
    const box = await withHeldCopy();
    const [held] = comments(box);
    assert.ok(held !== undefined);
    await moderateComment({
      records: { admin: box.cms.admin, contentDir: box.contentDir, dataDir: box.dataDir },
      id: held.id,
      action: 'delete',
      seen: undefined,
      remove: deleteModerated,
      applyEdit,
      baseUrl: BASE,
    });
    assert.deepEqual(
      logged(box, noteId(ADA, 1)).map((row) => row.actorId),
      [ADA.id],
    );
  });

  it('gives way to the note when its author delivers it for review', async () => {
    const box = await site('hold');
    await holdCopy(box);

    await reply(box, ADA, 1, 'Ada’s words.');

    assert.deepEqual(
      comments(box).map((one) => [one.actor, one.status, one.content.markdown]),
      [[ADA.id, 'pending', 'Ada’s words.']],
    );
  });
});

describe('a held reply', () => {
  it('leaves the log when a moderator deletes it', async () => {
    const box = await site('hold');
    await reply(box, EVE, 1, 'Eve’s own words.');
    await moderate(box, 'delete', 'Eve’s own words.');
    assert.deepEqual(logged(box, noteId(EVE, 1)), []);
  });
});
