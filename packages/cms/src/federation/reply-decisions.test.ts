import assert from 'node:assert/strict';
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';

import { commentsFile, updateComment } from '../comments/records.ts';
import { BACKFILL_INTERVAL_MS } from './backfill.ts';
import { inboxFile, inboxRowFrom, readInboxLog } from './records.ts';
import { createReplyReview } from './reply-review.ts';
import {
  ADA,
  BASE,
  EVE,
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
  reads,
  postFile,
  reply,
  restart,
  send,
  serve,
  serveDecided,
  serveNote,
  setRule,
  site,
  useSignedInbox,
} from './__testing__/signed-inbox.ts';
import type { Peer, Site } from './__testing__/signed-inbox.ts';

useSignedInbox();

const NOT_YET = '/2026/09/not-yet/';

function pending(box: Site, permalink?: string): string[] {
  const held = permalink === undefined ? comments(box) : box.cms.admin.listCommentsFor(permalink);
  return held
    .filter((one) => one.status === 'pending')
    .map((one) => one.content.markdown)
    .sort();
}

function refusedFile(box: Site): string {
  return path.join(box.contentDir, '_data', 'federation', 'refusedNotes.json');
}

describe('a reply logged before the site can decide about it', () => {
  for (const rule of ['known', 'hold'] as const) {
    it(`waits with the reply it answers when it is delivered first (${rule})`, async () => {
      const box = await site(rule);
      await reply(box, EVE, 3, 'The grandchild.', { inReplyTo: noteId(EVE, 2) });
      await reply(box, EVE, 2, 'The child.', { inReplyTo: noteId(EVE, 1) });
      assert.deepEqual(pending(box), []);

      await reply(box, EVE, 1, 'The parent.');

      const html = await page(box);
      for (const words of ['The parent.', 'The child.', 'The grandchild.']) {
        assert.ok(!html.includes(words), words);
      }
      assert.deepEqual(pending(box), ['The child.', 'The grandchild.', 'The parent.']);
      const child = comments(box).find((one) => one.origin === noteId(EVE, 2));
      const parent = comments(box).find((one) => one.origin === noteId(EVE, 1));
      assert.equal(child?.inReplyTo, parent?.id);
      assert.ok(!(await get(box, '/comments/feed/')).includes('The child.'));
    });
  }

  it('shows when the reply it answers arrives and the rule shows its author', async () => {
    const box = await site();
    await follow(box, ADA);
    await reply(box, ADA, 2, 'The child.', { inReplyTo: noteId(ADA, 1) });
    await reply(box, ADA, 1, 'The parent.');

    assert.ok((await page(box)).includes('The child.'));
    assert.ok((await page(await restart(box))).includes('The child.'), 'after a restart');
    assert.equal(
      box.provider.sent.filter((message) => message.text.includes('The child.')).length,
      1,
    );
  });

  it('waits when it arrives before its post is published', async () => {
    const box = await site('hold');
    await reply(box, EVE, 1, 'Early words.', { inReplyTo: `${BASE}${NOT_YET}` });

    await addPost(box.contentDir, '2026-09-19-not-yet.md', postFile('Not yet', NOT_YET));
    await box.cms.sync();

    assert.ok(!(await get(box, NOT_YET)).includes('Early words.'));
    const again = await restart(box);
    assert.ok(!(await get(again, NOT_YET)).includes('Early words.'), 'after a restart');
    assert.deepEqual(pending(again, NOT_YET), ['Early words.']);
  });

  it('stands where its comment does, on every list of replies', async () => {
    const box = await site('hold');
    await reply(box, EVE, 1, 'One reply.');
    const { admin } = box.cms;
    const standing = (): unknown[] => [
      ...admin.replyDecisions(admin.listInboxActivities().map(({ id }) => id)).values(),
      admin.listLatestInteractions(10).length,
    ];

    assert.deepEqual(standing(), ['waiting', 0]);
    await moderate(box, 'approve', 'One reply.');
    assert.deepEqual(standing(), ['shown', 1]);
    const [held] = comments(box);
    assert.ok(held !== undefined);
    await updateComment({ admin, contentDir: box.contentDir, dataDir: box.dataDir }, held.id, {
      status: 'spam',
    });
    assert.deepEqual(standing(), ['spam', 0]);
  });

  it('is off every list of shown replies', async () => {
    const box = await site('hold');
    await reply(box, EVE, 1, 'Early words.', { inReplyTo: `${BASE}${NOT_YET}` });
    const { admin } = box.cms;
    const since = '2026-09-01T00:00:00Z';

    assert.deepEqual(admin.listLatestInteractions(10), []);
    assert.deepEqual(admin.countInteractionsSince(since), []);
    const [row] = logged(box, noteId(EVE, 1));
    assert.ok(row !== undefined);
    assert.deepEqual([...admin.replyDecisions([row.id]).values()], ['waiting']);
  });
});

describe('a reply decided while its post is deleted for good', () => {
  it('is not stored, and waits for a post at that address', async (t) => {
    const box = await site('hold');
    const { admin, store } = box.cms;
    const post = store.getByPermalink(PERMALINK);
    assert.ok(post !== undefined);
    const undecided = admin.listUndecidedRepliesTo.bind(admin);
    // Asked once the post of the reply is known and before the reply is stored.
    t.mock.method(admin, 'listUndecidedRepliesTo', (targets: readonly string[]) => {
      store.removeForGood(post);
      return undecided(targets);
    });
    await reply(box, EVE, 1, 'Too late.');
    assert.deepEqual(comments(box), []);
    await assert.rejects(readFile(commentsFile(box.contentDir, PERMALINK)), { code: 'ENOENT' });

    t.mock.restoreAll();
    store.upsert(post);
    await addPost(box.contentDir, 'one-more.md', postFile('One more', NOT_YET));
    await box.cms.sync();
    assert.deepEqual(pending(box), ['Too late.']);
  });
});

describe('replies that arrive together', () => {
  it('all wait when a stranger sends them', async () => {
    const box = await site();

    await Promise.all([1, 2, 3, 4].map((n) => reply(box, EVE, n, `At once ${String(n)}.`)));

    assert.ok(!(await page(box)).includes('At once'));
    assert.equal(pending(box).length, 4);
  });
});

describe('a site that stops between two writes', () => {
  it('does not show a reply it could not hold, and holds it on its next start', async () => {
    const box = await site('hold');
    await reply(box, ADA, 1, 'Held as usual.');
    const file = commentsFile(box.contentDir, PERMALINK);
    const good = await readFile(file, 'utf8');

    await writeFile(file, '{ not json');
    const status = await send(box, EVE, activity(EVE, 'Create', note(EVE, 1, 'Never reviewed.')));
    await writeFile(file, good);

    assert.equal(status, 500);
    assert.ok(!(await page(box)).includes('Never reviewed.'));
    const again = await restart(box);
    assert.ok(!(await page(again)).includes('Never reviewed.'), 'after a restart');
    await serve(again);
    const settled = await restart(again);
    assert.deepEqual(pending(settled), ['Held as usual.', 'Never reviewed.']);
  });

  it('holds a reply whose hold failed when the reply is delivered again', async () => {
    const box = await site('hold');
    await reply(box, ADA, 1, 'Held as usual.');
    const file = commentsFile(box.contentDir, PERMALINK);
    const good = await readFile(file, 'utf8');
    const create = activity(EVE, 'Create', note(EVE, 1, 'Delivered twice.'));
    await writeFile(file, '{ not json');
    await send(box, EVE, create);
    await writeFile(file, good);

    await deliver(box, EVE, create);

    assert.deepEqual(pending(box), ['Delivered twice.', 'Held as usual.']);
    assert.equal(logged(box, noteId(EVE, 1)).length, 1);
  });

  it('does not show a reply whose delete could not finish', async () => {
    const box = await site('hold');
    await reply(box, EVE, 1, 'Something rude.');
    const file = inboxFile(box.contentDir, box.clock.at.toISOString());
    const good = await readFile(file, 'utf8');

    await writeFile(file, `${good}not json\n`);
    const status = await moderate(box, 'delete', 'Something rude.');
    await writeFile(file, good);

    assert.equal(status, 500);
    assert.ok(!(await page(box)).includes('Something rude.'));
    const again = await restart(box);
    assert.ok(!(await page(again)).includes('Something rude.'), 'after a restart');
    await serve(again);
    assert.ok(!(await readFile(file, 'utf8')).includes('Something rude.'), 'nor in the log');
  });

  it('finishes the delete of an approved reply before it serves', async () => {
    const box = await site('hold');
    await reply(box, EVE, 1, 'Something rude.');
    await moderate(box, 'approve', 'Something rude.');
    assert.ok((await page(box)).includes('Something rude.'));

    const again = await restart(box, async () => {
      await mkdir(path.dirname(refusedFile(box)), { recursive: true });
      await writeFile(refusedFile(box), JSON.stringify([{ id: noteId(EVE, 1), actor: EVE.id }]));
    });
    await serve(again);

    assert.ok(!(await page(again)).includes('Something rude.'));
    assert.deepEqual(comments(again), []);
  });
});

describe('a reply a moderator deleted', () => {
  it('leaves its id and its author in the content directory, and none of its words', async () => {
    const box = await site('hold');
    await reply(box, EVE, 1, 'Something rude.');
    await moderate(box, 'delete', 'Something rude.');

    assert.deepEqual(JSON.parse(await readFile(refusedFile(box), 'utf8')), [
      { id: noteId(EVE, 1), actor: EVE.id },
    ]);
    assert.ok(!readInboxLog(box.contentDir).some(({ json }) => json.includes('Something rude.')));
  });

  it('stays gone after a restart when its Create had no id', async () => {
    const box = await site('hold');
    await deliver(box, EVE, {
      ...activity(EVE, 'Create', note(EVE, 1, 'Something rude.')),
      id: undefined,
    });
    assert.equal(await moderate(box, 'delete', 'Something rude.'), 200);

    assert.ok(!(await page(await restart(box))).includes('Something rude.'));
    assert.deepEqual(readInboxLog(box.contentDir), []);
  });

  it('stays gone after a restart when an older log holds it in two months', async () => {
    const box = await site('hold', new Date('2026-10-01T00:00:10Z'));
    await reply(box, EVE, 1, 'Something rude.');
    const october = inboxFile(box.contentDir, '2026-10-01T00:00:10Z');
    const september = inboxFile(box.contentDir, '2026-09-30T23:59:50Z');
    await writeFile(september, await readFile(october, 'utf8'));
    const second = await restart(box);

    assert.equal(await moderate(second, 'delete', 'Something rude.'), 200);

    assert.ok(!(await page(await restart(second))).includes('Something rude.'));
    assert.deepEqual(readInboxLog(box.contentDir), []);
  });

  it('is not queued when its Create is delivered again, under any activity id', async () => {
    const box = await site('hold');
    const create = activity(EVE, 'Create', note(EVE, 1, 'Something rude.'));
    await deliver(box, EVE, create);
    assert.equal(await moderate(box, 'delete', 'Something rude.'), 200);
    await deliver(box, EVE, create);
    const again = await restart(box);

    await deliver(again, EVE, create);
    await reply(again, EVE, 1, 'Something rude.');

    assert.deepEqual(comments(again), []);
    assert.deepEqual(logged(again, noteId(EVE, 1)), []);
  });

  it('is neither queued nor published when the next sweep lists it', async () => {
    const box = await site();
    await follow(box, ADA);
    serveNote(note(ADA, 1, 'Ada’s point.'), [noteId(EVE, 1)]);
    serveNote(note(EVE, 1, 'Something rude.', { inReplyTo: noteId(ADA, 1) }), []);
    await reply(box, ADA, 1, 'Ada’s point.');
    await box.cms.replyBackfill.sweep();
    await box.cms.mail.settled();
    assert.deepEqual(pending(box), ['Something rude.']);
    assert.equal(await moderate(box, 'delete', 'Something rude.'), 200);

    await setRule(box.contentDir, 'show');
    box.clock.at = new Date(box.clock.at.getTime() + BACKFILL_INTERVAL_MS);
    await box.cms.replyBackfill.sweep();

    assert.deepEqual(comments(box), []);
    assert.deepEqual(logged(box, noteId(EVE, 1)), []);
    assert.ok(!(await page(box)).includes('Something rude.'));
  });
});

describe('a reply from a log that keeps no decision', () => {
  it('stays on the page, and its author stays known', async () => {
    const first = await site();
    const create = activity(EVE, 'Create', note(EVE, 9, 'From before the rule.'));
    const box = await restart(first, async () => {
      const file = inboxFile(first.contentDir, '2026-09-19T10:00:00.000Z');
      await mkdir(path.dirname(file), { recursive: true });
      const line = { receivedAt: '2026-09-19T10:00:00.000Z', actor: EVE.id, ...create };
      await writeFile(file, `${JSON.stringify(line)}\n`);
    });

    assert.ok((await page(box)).includes('From before the rule.'));
    await reply(box, EVE, 1, 'After the rule.');
    assert.ok((await page(box)).includes('After the rule.'));
  });

  it('keeps out a line whose decision this version cannot read', async () => {
    const first = await site();
    const create = activity(EVE, 'Create', note(EVE, 9, 'Unreadable decision.'));
    const box = await restart(first, async () => {
      const file = inboxFile(first.contentDir, '2026-09-19T10:00:00.000Z');
      await mkdir(path.dirname(file), { recursive: true });
      const line = { receivedAt: '2026-09-19T10:00:00.000Z', review: 'later', actor: EVE.id };
      await writeFile(file, `${JSON.stringify({ ...line, ...create })}\n`);
    });

    assert.ok(!(await page(box)).includes('Unreadable decision.'));
  });
});

describe('what a decision costs', () => {
  /** A site whose log holds this many of Eve's replies to the post, each line with `words`. */
  async function withLines(answers: number, words: Record<string, unknown>): Promise<Site> {
    const box = await site();
    const lines = Array.from({ length: answers }, (_, n) => ({
      receivedAt: '2026-09-20T11:00:00.000Z',
      ...words,
      actor: EVE.id,
      ...activity(EVE, 'Create', note(EVE, n + 10, `Answer ${String(n)}.`)),
    }));
    return await restart(box, async () => {
      const file = inboxFile(box.contentDir, '2026-09-20T11:00:00.000Z');
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
    });
  }

  it('is the same for the page however many replies wait on it', async () => {
    const few = await withLines(2, { review: 'waiting' });
    const many = await withLines(200, { review: 'waiting' });
    assert.equal(await reads(many, () => page(many)), await reads(few, () => page(few)));
    assert.equal(many.cms.admin.listUndecidedRepliesTo([POST]).length, 200);
  });

  it('is the same for a reply however many its author has on the site', async () => {
    const cost = async (earlier: number): Promise<number> => {
      const box = await withLines(earlier, {});
      const review = createReplyReview({
        admin: box.cms.admin,
        store: box.cms.store,
        config: box.cms.config,
        settings: box.cms.settings,
        conversation: { documentOf: () => box.cms.store.getByPermalink(PERMALINK) },
        notices: box.cms.notifications,
        refusedIn: [],
        deletedWithLines: [],
      });
      const json = JSON.stringify({
        ...activity(EVE, 'Create', note(EVE, 1, 'One more.')),
        actor: EVE.id,
      });
      const row = inboxRowFrom({
        receivedAt: '',
        recipient: null,
        fetched: false,
        review: null,
        json,
      });
      assert.ok(row !== undefined);
      let mark: unknown;
      const count = await reads(box, async () => {
        mark = await review.decide(row);
      });
      assert.equal(mark, 'shown');
      return count;
    };
    assert.equal(await cost(200), await cost(2));
  });

  it('is the same for a changed post however many replies wait for something elsewhere', async () => {
    const cost = async (count: number): Promise<number> => {
      const elsewhere = Array.from({ length: count }, (_, n) => ({
        from: EVE,
        n: n + 1,
        text: 'To somebody else.',
        to: `https://other.example/notes/${String(n)}`,
      }));
      const box = await withWaiting(await site('hold'), elsewhere);
      await serveDecided(box);
      await addPost(box.contentDir, 'one-more.md', postFile('One more', NOT_YET));
      return await reads(box, () => box.cms.sync());
    };
    assert.equal(await cost(60), await cost(2));
  });

  /** Shown replies to the post, and as many that wait: to the post, or one to each of those. */
  async function withBacklog(
    rule: 'show' | 'hold',
    answering: 'the post' | 'other replies',
    count: number,
  ): Promise<Site> {
    const first = await site(rule);
    const each = Array.from({ length: count }, (_, n) => n + 1);
    const lines = [
      ...each.map((n) => ({
        review: 'shown',
        actor: ADA.id,
        ...activity(ADA, 'Create', note(ADA, n, `Point ${String(n)}.`)),
      })),
      ...each.map((n) => ({
        review: 'waiting',
        actor: EVE.id,
        ...activity(
          EVE,
          'Create',
          note(EVE, n, `Answer ${String(n)}.`, {
            inReplyTo: answering === 'the post' ? POST : noteId(ADA, n),
          }),
        ),
      })),
    ].map((line) => ({ receivedAt: '2026-09-20T11:00:00.000Z', ...line }));
    return await restart(first, async () => {
      const file = inboxFile(first.contentDir, '2026-09-20T11:00:00.000Z');
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
    });
  }

  /** Decide the backlog as a start does. Returns how often a thread was read for it. */
  async function decideBacklog(box: Site): Promise<number> {
    const { admin, config, settings, notifications, store, webmentions } = box.cms;
    const review = createReplyReview({
      admin,
      store,
      config,
      refusedIn: [],
      deletedWithLines: [],
      settings,
      conversation: { documentOf: () => store.getByPermalink(PERMALINK) },
      notices: notifications,
    });
    return await reads(
      box,
      async () => {
        await review.start();
        await review.settled();
        await webmentions.settled();
      },
      /^listCommentsFor$/,
    );
  }

  for (const answering of ['the post', 'other replies'] as const) {
    it(`is one write for all the replies to ${answering} that are held together`, async () => {
      const threads: number[] = [];
      for (const count of [3, 40]) {
        const box = await withBacklog('hold', answering, count);
        const inFile = new Set<number>();
        box.cms.admin.onConversationWrite(() => inFile.add(comments(box).length));
        threads.push(await decideBacklog(box));
        assert.deepEqual([...inFile], [count]);
        assert.equal(pending(box).length, count);
      }
      assert.equal(threads[1], threads[0]);
    });

    it(`is one write for all the replies to ${answering} that are shown together`, async () => {
      const threads: number[] = [];
      for (const count of [3, 40]) {
        const box = await withBacklog('show', answering, count);
        const stillWaiting = new Set<number>();
        box.cms.admin.onConversationWrite(() => {
          const lines = readInboxLog(box.contentDir);
          stillWaiting.add(lines.filter(({ review }) => review === 'waiting').length);
        });
        threads.push(await decideBacklog(box));
        assert.deepEqual([...stillWaiting], [0]);
      }
      assert.equal(threads[1], threads[0]);
    });
  }

  it('leaves a reply to one that could not be stored undecided, and decides the rest', async () => {
    const first = await site('known');
    await follow(first, ADA);
    await reply(first, ADA, 1, 'On another post.', { inReplyTo: `${BASE}${NOT_YET}` });
    await reply(first, EVE, 1, 'Cannot be stored.');
    const file = commentsFile(first.contentDir, PERMALINK);
    const good = await readFile(file, 'utf8');
    await writeFile(file, '{ not json');
    await reply(first, ADA, 3, 'Answers Eve.', { inReplyTo: noteId(EVE, 2) });
    await send(first, EVE, activity(EVE, 'Create', note(EVE, 2, 'The second.')));
    assert.ok(!(await page(first)).includes('Answers Eve.'));
    assert.equal(logged(first, noteId(ADA, 3))[0]?.review, 'waiting');
    await writeFile(file, good);

    await send(first, EVE, activity(EVE, 'Create', note(EVE, 2, 'The second.')));
    assert.deepEqual(pending(first), ['Cannot be stored.', 'The second.']);
    assert.equal(logged(first, noteId(ADA, 3))[0]?.review, 'shown');
  });
});

/** A site whose log holds these notes, each waiting, in this order. */
async function withWaiting(
  first: Site,
  notes: readonly { from: Peer; n?: number; text: string; to?: string }[],
): Promise<Site> {
  return await restart(first, async () => {
    const file = inboxFile(first.contentDir, '2026-09-20T11:00:00.000Z');
    await mkdir(path.dirname(file), { recursive: true });
    const lines = notes.map(({ from, n = 1, text, to = POST }) =>
      JSON.stringify({
        receivedAt: '2026-09-20T11:00:00.000Z',
        review: 'waiting',
        actor: from.id,
        ...activity(from, 'Create', note(from, n, text, { inReplyTo: to })),
      }),
    );
    await appendFile(file, `${lines.join('\n')}\n`);
  });
}

describe('a note with two lines in an older log', () => {
  const twice = [
    { from: EVE, text: 'Said once.' },
    { from: EVE, text: 'Said once.' },
  ];

  it('is held once with one notice, and stays approved after a restart', async () => {
    const box = await withWaiting(await site('hold'), twice);
    await serveDecided(box);
    assert.equal(comments(box).length, 1);
    assert.equal(box.provider.sent.length, 1);

    assert.equal(await moderate(box, 'approve', 'Said once.'), 200);
    assert.ok((await page(box)).includes('Said once.'));
    assert.ok((await page(await restart(box))).includes('Said once.'), 'after a restart');
  });

  it('is announced once when the rule shows it', async () => {
    const box = await withWaiting(await site('show'), twice);
    await serveDecided(box);
    assert.ok((await page(box)).includes('Said once.'));
    assert.equal(box.provider.sent.length, 1);
  });
});

describe('a chain of replies decided together', () => {
  const FIRST_HOST: Peer = { id: 'https://aaa.example/users/amy', key: 1 };
  const LAST_HOST: Peer = { id: 'https://zzz.example/users/zed', key: 1 };

  const orders = {
    'before the site': [FIRST_HOST, { ...FIRST_HOST, id: 'https://aab.example/users/abe' }],
    'after the site': [LAST_HOST, { ...LAST_HOST, id: 'https://zza.example/users/zoe' }],
    'on both sides, the parent first': [FIRST_HOST, LAST_HOST],
    'on both sides, the parent last': [LAST_HOST, FIRST_HOST],
  } as const;

  for (const [where, [top, middle]] of Object.entries(orders)) {
    const chain = [
      { from: top, text: 'The parent.' },
      { from: middle, text: 'The child.', to: noteId(top, 1) },
      { from: ADA, text: 'The grandchild.', to: noteId(middle, 1) },
    ];

    it(`names each parent by its comment, on hosts that sort ${where}`, async () => {
      const box = await withWaiting(await site('hold'), chain);
      await serveDecided(box);
      const held = new Map(comments(box).map((one) => [one.content.markdown, one]));
      assert.equal(held.get('The parent.')?.inReplyTo, null);
      assert.equal(held.get('The child.')?.inReplyTo, held.get('The parent.')?.id);
      assert.equal(held.get('The grandchild.')?.inReplyTo, held.get('The child.')?.id);

      for (const { text } of chain) assert.equal(await moderate(box, 'approve', text), 200);
      const html = await page(box);
      for (const { text } of chain) assert.ok(html.includes(text), text);
    });

    it(`does not show the end when the start could not be stored, on hosts that sort ${where}`, async () => {
      const first = await site('known');
      await follow(first, ADA);
      await follow(first, EVE);
      const box = await withWaiting(first, [
        { from: top, text: 'The parent.' },
        { from: EVE, text: 'The child.', to: noteId(top, 1) },
        { from: ADA, text: 'The grandchild.', to: noteId(EVE, 1) },
      ]);
      const file = commentsFile(box.contentDir, PERMALINK);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, '{ not json');
      await serveDecided(box);
      for (const from of [EVE, ADA]) {
        assert.equal(logged(box, noteId(from, 1))[0]?.review, 'waiting', from.id);
      }
      await rm(file);
      const again = await restart(box);
      await serveDecided(again);
      assert.deepEqual(pending(again), ['The parent.']);
      assert.equal(logged(again, noteId(ADA, 1))[0]?.review, 'shown');
    });
  }
});
