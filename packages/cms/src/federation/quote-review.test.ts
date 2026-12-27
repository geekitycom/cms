import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

import { commentsFile } from '../comments/records.ts';
import {
  ADA,
  EVE,
  MAL,
  PERMALINK,
  POST,
  activity,
  comments,
  deliver,
  follow,
  get,
  logged,
  moderate,
  note,
  noteId,
  outputs,
  page,
  posted,
  quote,
  reads,
  reply,
  requestQuote,
  restart,
  serve,
  setRule,
  site,
  useSignedInbox,
} from './__testing__/signed-inbox.ts';
import type { Peer, Site } from './__testing__/signed-inbox.ts';
import { quotesFile, readQuoteAuthorizations } from './quotes.ts';
import { inboxFile, readInboxLog } from './records.ts';
import { createReplyReview } from './reply-review.ts';
import { reviewStates } from './review-states.ts';

useSignedInbox();

const WORDS = 'Quoting this.';

async function quoted(box: Site, from: Peer, n = 1, text = WORDS): Promise<void> {
  await requestQuote(box, from, n);
  await quote(box, from, n, text);
}

/** Run what a start does about quotes that wait, to its end. */
async function startReview(box: Site): Promise<void> {
  const { admin, config, settings, notifications, store } = box.cms;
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
  await review.start();
  await review.settled();
}

const times = (text: string, words: string): number => text.split(words).length - 1;

async function assertShown(box: Site, words = WORDS): Promise<void> {
  assert.equal(times(await page(box), words), 1, 'once on the page');
  for (const output of await outputs(box)) assert.ok(output.includes(words), output);
}

async function assertHidden(box: Site, words = WORDS): Promise<void> {
  for (const output of await outputs(box)) assert.ok(!output.includes(words), output);
}

describe('a quote under each reply rule', () => {
  it('show: a stranger’s quote shows at once', async () => {
    const box = await site('show');
    await quoted(box, EVE);
    await assertShown(box);
    assert.deepEqual(comments(box), []);
  });

  it('known: a stranger’s quote waits, and a follower’s shows', async () => {
    const box = await site('known');
    await follow(box, ADA);
    await quoted(box, ADA, 1, 'From a follower.');
    await quoted(box, EVE);
    await assertShown(box, 'From a follower.');
    await assertHidden(box);
    assert.deepEqual(
      comments(box).map(({ kind, status, origin }) => [kind, status, origin]),
      [['mention', 'pending', noteId(EVE, 1)]],
    );
  });

  it('known: an account with an approved reply is known', async () => {
    const box = await site('known');
    await reply(box, EVE, 1, 'A first reply.');
    await moderate(box, 'approve', 'A first reply.');
    await quoted(box, EVE, 2);
    await assertShown(box);
  });

  it('hold: a follower’s quote waits', async () => {
    const box = await site('hold');
    await follow(box, ADA);
    await quoted(box, ADA);
    await assertHidden(box);
    assert.equal(comments(box).length, 1);
  });
});

describe('a quote that waits', () => {
  it('is approved for the other server all the same', async () => {
    const box = await site('hold');
    await quoted(box, EVE);
    assert.equal(posted.at(-1)?.type, 'Accept');
    assert.equal(readQuoteAuthorizations(box.contentDir, 'blog').length, 1);
  });

  it('is queued once whichever of the request and the note comes first', async () => {
    const box = await site('hold');
    await quote(box, EVE, 1, WORDS);
    assert.deepEqual(comments(box), [], 'nothing has approved it yet');
    await requestQuote(box, EVE, 1);
    await requestQuote(box, EVE, 1);
    await quote(box, EVE, 1, WORDS);
    assert.equal(comments(box).length, 1);
    assert.equal(box.provider.sent.filter((one) => one.text.includes(WORDS)).length, 1);
  });

  it('shows once, as a quote, when a moderator approves it', async () => {
    const box = await site('hold');
    await quoted(box, EVE);
    await moderate(box, 'approve', WORDS);
    await assertShown(box);
    const again = await restart(box);
    await assertShown(again);
    assert.match(await page(again), /1 mention|Mentions/i);
  });

  it('stays off the page when it is filed as spam', async () => {
    const box = await site('hold');
    await quoted(box, EVE);
    await moderate(box, 'spam', WORDS);
    await assertHidden(box);
    await quoted(box, EVE);
    await assertHidden(await restart(box));
  });

  it('is refused when a moderator deletes it', async () => {
    const box = await site('hold');
    await quoted(box, EVE);
    await moderate(box, 'delete', WORDS);
    assert.deepEqual(comments(box), []);
    assert.deepEqual(logged(box, noteId(EVE, 1)), []);
    await quoted(box, EVE);
    const again = await restart(box);
    await serve(again);
    assert.deepEqual(comments(again), []);
    await assertHidden(again);
  });

  for (const approved of [false, true]) {
    const state = approved ? 'approved' : 'waiting';
    it(`leaves when its author deletes it (${state})`, async () => {
      const box = await site('hold');
      await quoted(box, EVE);
      if (approved) await moderate(box, 'approve', WORDS);
      await deliver(box, EVE, activity(EVE, 'Delete', { id: noteId(EVE, 1), type: 'Tombstone' }));
      assert.deepEqual(comments(box), []);
      await assertHidden(await restart(box));
    });

    it(`leaves when its author undoes the request (${state})`, async () => {
      const box = await site('hold');
      await quoted(box, EVE);
      if (approved) await moderate(box, 'approve', WORDS);
      await deliver(box, EVE, activity(EVE, 'Undo', `${EVE.id}/quote_requests/1`));
      assert.deepEqual(comments(box), []);
      await assertHidden(await restart(box));
    });
  }

  it('is held on the next start when the site stopped before it was stored', async () => {
    const box = await site('hold');
    await requestQuote(box, EVE, 1);
    await quote(box, EVE, 1, WORDS);
    const again = await restart(box, async () => {
      await writeFile(
        commentsFile(box.contentDir, PERMALINK),
        JSON.stringify({ post: PERMALINK, comments: [] }),
      );
    });
    await assertHidden(again);
    await startReview(again);
    assert.equal(comments(again).length, 1);
  });

  it('says on the Federation screen’s data where it stands', async () => {
    const box = await site('hold');
    const state = (): unknown => {
      const rows = logged(box, noteId(EVE, 1));
      return reviewStates(box.cms.admin, box.contentDir, rows).get(rows[0]?.id ?? 0);
    };
    await quote(box, EVE, 1, WORDS);
    assert.equal(state(), 'unapproved');
    await requestQuote(box, EVE, 1);
    assert.equal(state(), 'waiting');
    await moderate(box, 'approve', WORDS);
    assert.equal(state(), 'shown');
  });

  it('is unapproved, not shown, once its request is taken back', async () => {
    const box = await site('show');
    await quoted(box, EVE);
    const rows = logged(box, noteId(EVE, 1));
    const states = (): unknown[] => [...reviewStates(box.cms.admin, box.contentDir, rows).values()];
    assert.deepEqual(states(), ['shown']);
    await deliver(box, EVE, activity(EVE, 'Undo', `${EVE.id}/quote_requests/1`));
    await assertHidden(box);
    assert.deepEqual(states(), ['unapproved']);
  });
});

describe('a quote and the queue', () => {
  it('queues a post that quotes and replies once, as a reply', async () => {
    const box = await site('hold');
    await requestQuote(box, EVE, 1);
    await quote(box, EVE, 1, WORDS, { inReplyTo: POST });
    assert.deepEqual(
      comments(box).map(({ kind }) => kind),
      ['reply'],
    );
  });

  it('ignores a quote of somebody else’s post', async () => {
    const box = await site('hold');
    await quote(box, MAL, 1, WORDS, { quote: 'https://elsewhere.example/a-post' });
    assert.deepEqual(comments(box), []);
  });

  it('keeps showing a quote logged before quotes were reviewed', async () => {
    const first = await site('show');
    await quoted(first, EVE);
    const box = await restart(first, async () => {
      const lines = readInboxLog(first.contentDir).map(({ json, receivedAt }) =>
        JSON.stringify({ receivedAt, ...(JSON.parse(json) as object) }),
      );
      await writeFile(
        inboxFile(first.contentDir, '2026-09-20T11:00:00.000Z'),
        `${lines.join('\n')}\n`,
      );
      await setRule(first.contentDir, 'hold');
    });
    await serve(box);
    await assertShown(box);
    assert.deepEqual(comments(box), []);
    const rows = logged(box, noteId(EVE, 1));
    assert.deepEqual([...reviewStates(box.cms.admin, box.contentDir, rows).values()], ['shown']);
    assert.ok((await get(box, '/comments/feed/')).includes(noteId(EVE, 1)));
  });

  it('looks the quotes up once for the page and for the site’s feed, however many there are', async () => {
    const cost = async (count: number, url: string): Promise<number> => {
      const box = await site('show');
      for (let n = 1; n <= count; n += 1) await quoted(box, EVE, n, `${WORDS} ${String(n)}`);
      return await reads(
        box,
        async () => {
          assert.equal(times(await get(box, url), noteId(EVE, count)) > 0, true);
        },
        /^(listActivitiesAbout|listStandingNotes)$/,
      );
    };
    for (const url of [`${PERMALINK}feed/`, '/comments/feed/']) {
      assert.equal(await cost(6, url), await cost(2, url), url);
    }
  });

  it('reads the log as often on a start however many quotes wait', async () => {
    const cost = async (count: number): Promise<number> => {
      const first = await site('hold');
      await requestQuote(first, EVE, 0);
      const [approval] = readQuoteAuthorizations(first.contentDir, 'blog');
      const each = Array.from({ length: count }, (_, n) => n + 1);
      const held = await restart(first, async () => {
        await writeFile(
          quotesFile(first.contentDir, 'blog'),
          JSON.stringify(
            each.map((n) => ({
              ...approval,
              id: String(n),
              quote: noteId(EVE, n),
              request: 'https://a.example/r',
            })),
          ),
        );
        const lines = each.map((n) => ({
          receivedAt: '2026-09-20T11:00:00.000Z',
          review: 'waiting',
          actor: EVE.id,
          ...activity(EVE, 'Create', note(EVE, n, WORDS, { inReplyTo: undefined, quote: POST })),
        }));
        await writeFile(
          inboxFile(first.contentDir, '2026-09-20T11:00:00.000Z'),
          lines.map((line) => `${JSON.stringify(line)}\n`).join(''),
        );
      });
      await startReview(held);
      assert.equal(comments(held).length, count);
      const box = await restart(held);
      return await reads(box, () => startReview(box), /^(listActivitiesAbout|listStandingNotes)$/);
    };
    assert.equal(await cost(60), await cost(2));
  });
});
