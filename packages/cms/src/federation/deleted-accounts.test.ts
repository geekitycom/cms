/** What the site keeps of an account that deleted itself. */
import assert from 'node:assert/strict';
import { appendFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';

import { addComment, updateComment } from '../comments/records.ts';
import { repliesKey } from '../content/guids.ts';
import type { FediverseReplyRule } from '../site/fediverse-replies.ts';
import {
  ACTOR,
  ADA,
  EVE,
  PERMALINK,
  POST,
  USER,
  VERIFYING_READS,
  activity,
  answers,
  comments,
  deliver,
  edit,
  editPrivately,
  follow,
  moderate,
  note,
  noteId,
  outputs,
  page,
  quote,
  reply,
  requestQuote,
  restart,
  send,
  serve,
  setRule,
  site,
  useSignedInbox,
} from './__testing__/signed-inbox.ts';
import type { Peer, Site } from './__testing__/signed-inbox.ts';
import { quotesFile, readAllQuoteAuthorizations } from './quotes.ts';
import { inboxDirectory, readFollowers, readInboxLog } from './records.ts';

useSignedInbox();

const HOUR = 60 * 60 * 1000;

const deletion = (from: Peer = ADA) => ({
  id: `${from.id}#delete`,
  type: 'Delete',
  object: from.id,
});

function later(box: Site): void {
  box.clock.at = new Date(box.clock.at.getTime() + HOUR);
}

async function deleteAccount(box: Site, from: Peer = ADA): Promise<void> {
  later(box);
  await deliver(box, from, deletion(from));
}

/** Deliver the `Delete` while the account's server answers 410 for the account and its key. */
async function deleteAccountWithItsKey(box: Site): Promise<Site> {
  const again = await restart(box);
  later(again);
  answers.set(ADA.id, () => new Response('', { status: 410 }));
  await deliver(again, ADA, deletion());
  answers.clear();
  return again;
}

async function everything(rule: FediverseReplyRule): Promise<Site> {
  const box = await site(rule);
  await follow(box, ADA);
  await deliver(box, ADA, activity(ADA, 'Like', POST));
  await deliver(box, ADA, activity(ADA, 'Announce', POST));
  await reply(box, ADA, 1, 'First words by Ada.');
  await requestQuote(box, ADA, 2);
  await quote(box, ADA, 2, 'Quoted words by Ada.');
  await reply(box, EVE, 1, 'Eve stays.');
  return box;
}

function commentWords(box: Site): string[] {
  return comments(box).map((one) => one.content.markdown);
}

/** Every file under `_data`, as one text. */
async function published(box: Site): Promise<string> {
  const files = await readdir(path.join(box.contentDir, '_data'), {
    recursive: true,
    withFileTypes: true,
  });
  const texts = await Promise.all(
    files
      .filter((one) => one.isFile())
      .map((one) => readFile(path.join(one.parentPath, one.name), 'utf8')),
  );
  return texts.join('\n');
}

async function assertNothingOfAda(box: Site): Promise<void> {
  assert.deepEqual(
    readFollowers(box.contentDir, USER).filter((one) => one.actorId === ADA.id),
    [],
  );
  assert.deepEqual(readAllQuoteAuthorizations(box.contentDir), []);
  assert.deepEqual(
    comments(box).filter((one) => one.actor === ADA.id),
    [],
  );
  const said = readInboxLog(box.contentDir)
    .map(({ json }) => JSON.parse(json) as Record<string, unknown>)
    .filter((one) => one['actor'] === ADA.id);
  assert.deepEqual(
    said.map(({ type, object }) => ({ type, object })),
    [{ type: 'Delete', object: ADA.id }],
    'the log keeps the Delete alone',
  );
  assert.doesNotMatch(await published(box), /words by Ada/);
  for (const output of await outputs(box)) {
    assert.doesNotMatch(output, /words by Ada/);
    assert.ok(!output.includes(ADA.id), 'nothing names the account');
  }
}

describe('an account’s Delete of itself', () => {
  for (const rule of ['show', 'hold'] as const) {
    it(`takes away all it sent under "${rule}", and nobody else’s, also after a restart`, async () => {
      const box = await everything(rule);
      if (rule === 'show') assert.match(await page(box), /First words by Ada/);
      else assert.ok(commentWords(box).includes('First words by Ada.'));

      await deleteAccount(box);
      await assertNothingOfAda(box);

      const again = await restart(box);
      await serve(again);
      await assertNothingOfAda(again);
      if (rule === 'show') assert.match(await page(again), /Eve stays/);
      else assert.deepEqual(commentWords(again), ['Eve stays.']);
    });
  }

  it('takes away an approved reply and the edit of it that waits', async () => {
    const box = await site('hold');
    await reply(box, ADA, 1, 'First words by Ada.');
    await moderate(box, 'approve', 'First words by Ada.');
    await edit(box, ADA, 1, 'Later words by Ada.');
    assert.match(await page(box), /First words by Ada/);
    assert.equal(comments(box).length, 2);

    await deleteAccount(box);
    await assertNothingOfAda(box);
  });

  it('counts when the key went with the account, and is logged with no id', async () => {
    const box = await deleteAccountWithItsKey(await everything('show'));
    await assertNothingOfAda(box);
    const said = readInboxLog(box.contentDir).map(({ json }) => JSON.parse(json) as object);
    assert.ok(said.some((one) => 'type' in one && one.type === 'Delete' && !('id' in one)));
    await assertNothingOfAda(await restart(box));
  });

  it('counts for a stored like of an account the log does not name', async () => {
    const box = await site();
    await addImported(box, { kind: 'like', origin: `${ADA.id}#likes/1` });
    assert.ok((await page(box)).includes(ADA.id));
    await deleteAccount(box);
    assert.deepEqual(comments(box), []);
  });

  it('ends the follow and takes the replies away while quotes.json is damaged', async (t) => {
    t.mock.method(console, 'warn', () => undefined);
    const box = await everything('hold');
    const file = quotesFile(box.contentDir, USER);
    const whole = await readFile(file, 'utf8');
    await writeFile(file, '[{');
    await deleteAccount(box);
    assert.equal(box.cms.admin.countFollowers(), 0);
    assert.deepEqual(commentWords(box), ['Eve stays.']);

    const again = await restart(box, () => writeFile(file, whole));
    await serve(again);
    await assertNothingOfAda(again);
  });

  it('is one line however often it is delivered', async () => {
    const box = await everything('show');
    await deleteAccount(box);
    await deliver(box, ADA, { ...deletion(), id: `${ADA.id}#delete-again` });
    await assertNothingOfAda(box);
  });
});

describe('an account’s Delete the site did not finish', () => {
  /** A site that stopped right after it logged the `Delete`. */
  async function stopped(rule: FediverseReplyRule): Promise<Site> {
    const box = await everything(rule);
    return await restart(box, async () => {
      const [month] = await readdir(inboxDirectory(box.contentDir));
      const line = { receivedAt: '2026-09-20T13:00:00.000Z', actor: ADA.id, ...deletion() };
      await appendFile(
        path.join(inboxDirectory(box.contentDir), String(month)),
        `${JSON.stringify(line)}\n`,
      );
    });
  }

  for (const rule of ['show', 'hold'] as const) {
    it(`is finished on the next start, under "${rule}"`, async () => {
      const box = await stopped(rule);
      assert.doesNotMatch(await page(box), /words by Ada/, 'the log shows nothing before it');
      await serve(box);
      await assertNothingOfAda(box);
      assert.match(await published(box), /Eve stays/);
    });
  }

  it('takes away a reply dated after it, which came before it', async () => {
    const box = await site('hold');
    await reply(box, ADA, 1, 'First words by Ada.', { published: '2099-01-01T00:00:00Z' });
    await moderate(box, 'approve', 'First words by Ada.');
    const again = await restart(box, async () => {
      const line = { receivedAt: '2026-09-20T13:00:00.000Z', actor: ADA.id, ...deletion() };
      await appendFile(
        path.join(inboxDirectory(box.contentDir), '2026-09.jsonl'),
        `${JSON.stringify(line)}\n`,
      );
    });
    await serve(again);
    await assertNothingOfAda(again);
  });

  for (const submitted of ['', 'last year']) {
    it(`takes away an imported comment dated "${submitted}"`, async () => {
      const box = await site('show');
      await addImported(box, { n: 7, submitted });
      const again = await restart(box, async () => {
        await mkdir(inboxDirectory(box.contentDir), { recursive: true });
        const line = { receivedAt: '2026-09-20T13:00:00.000Z', actor: ADA.id, ...deletion() };
        await writeFile(
          path.join(inboxDirectory(box.contentDir), '2026-09.jsonl'),
          `${JSON.stringify(line)}\n`,
        );
      });
      await serve(again);
      await assertNothingOfAda(again);
    });
  }

  it('takes away older lines that are not public', async () => {
    const box = await site();
    const said = note(ADA, 1, 'Private words by Ada.', { to: [ACTOR] });
    const lines = [
      { ...activity(ADA, 'Create', said), to: [ACTOR] },
      { ...deletion(), receivedAt: '2026-09-20T13:00:00.000Z' },
    ];
    const again = await restart(box, async () => {
      await mkdir(inboxDirectory(box.contentDir), { recursive: true });
      await writeFile(
        path.join(inboxDirectory(box.contentDir), '2026-09.jsonl'),
        lines
          .map((line) =>
            JSON.stringify({ receivedAt: '2026-09-20T11:00:00Z', actor: ADA.id, ...line }),
          )
          .map((line) => `${line}\n`)
          .join(''),
      );
    });
    await serve(again);
    await assertNothingOfAda(again);
  });
});

describe('an account that comes back under the same id', () => {
  it('is a new sender, whose new words stay after a restart', async () => {
    const box = await site('hold');
    await follow(box, ADA);
    await reply(box, ADA, 1, 'First words by Ada.');
    await moderate(box, 'approve', 'First words by Ada.');
    await deleteAccount(box);

    await setRule(box.contentDir, 'known');
    later(box);
    await reply(box, ADA, 3, 'Back again.', { published: box.clock.at.toISOString() });
    assert.deepEqual(
      comments(box).map((one) => [one.content.markdown, one.status]),
      [['Back again.', 'pending']],
      'the approval it had before does not count',
    );
    await follow(box, ADA);
    await requestQuote(box, ADA, 4);

    const again = await restart(box);
    await serve(again);
    assert.equal(again.cms.admin.countFollowers(), 1);
    assert.deepEqual(commentWords(again), ['Back again.']);
    assert.equal(readAllQuoteAuthorizations(again.contentDir).length, 1);

    await deleteAccount(again);
    await assertNothingOfAda(again);
  });

  it('keeps an imported comment from after the Delete on the next start, and loses an older one', async () => {
    const box = await site('show');
    await follow(box, ADA);
    await deleteAccount(box);
    later(box);
    await addImported(box, { n: 7, submitted: '2025-01-01T00:00:00.000Z', text: 'Old words.' });
    await addImported(box, { n: 8, submitted: box.clock.at.toISOString(), text: 'New words.' });
    const again = await restart(box);
    await serve(again);
    assert.deepEqual(commentWords(again), ['New words.']);
  });

  it('does not bring back a post from before the Delete that arrives late', async () => {
    const box = await site('show');
    await follow(box, ADA);
    await deleteAccount(box);
    await reply(await restart(box), ADA, 1, 'First words by Ada.');
    await assertNothingOfAda(await restart(box));
  });

  it('does not become a follower by a Follow the site was handling when the Delete came', async () => {
    const box = await site('show');
    let release = (): void => undefined;
    const waiting = new Promise<void>((reached) => {
      let reads = 0;
      answers.set(ADA.id, async () => {
        reads += 1;
        if (reads === VERIFYING_READS + 1) {
          reached();
          await new Promise<void>((done) => (release = done));
        }
        return undefined;
      });
    });
    const arriving = send(box, ADA, activity(ADA, 'Follow', ACTOR));
    await waiting;
    assert.equal(readInboxLog(box.contentDir).length, 1, 'the Follow is logged');
    await deleteAccount(box);
    release();
    await arriving;
    assert.equal(box.cms.admin.countFollowers(), 0);
  });
});

async function addImported(
  box: Site,
  {
    kind = 'reply',
    n = 1,
    origin = noteId(ADA, n),
    submitted = '2025-01-01T00:00:00.000Z',
    text = 'First words by Ada.',
  }: {
    kind?: 'reply' | 'like';
    n?: number;
    origin?: string;
    submitted?: string;
    text?: string;
  } = {},
): Promise<void> {
  await addComment(
    { admin: box.cms.admin, contentDir: box.contentDir, dataDir: box.dataDir },
    {
      id: repliesKey(origin),
      permalink: PERMALINK,
      source: 'activitypub',
      kind,
      status: 'approved',
      author: { name: 'Ada', url: ADA.id, email: null, avatar: null },
      content: { markdown: text, html: `<p>${text}</p>` },
      submitted,
      url: noteId(ADA, n),
      addressHash: null,
      inReplyTo: null,
      notify: false,
      origin,
      actor: ADA.id,
      migrated: true,
    },
  );
}

describe('the Delete of a reply that was imported', () => {
  it('takes it off the page and out of the comments file', async () => {
    const box = await site();
    await addImported(box);
    assert.match(await page(box), /First words by Ada/);
    await deliver(box, ADA, activity(ADA, 'Delete', { id: noteId(ADA, 1), type: 'Tombstone' }));
    assert.doesNotMatch(await page(box), /First words by Ada/);
    assert.deepEqual(comments(box), []);
  });

  it('changes nothing when another account sent it', async () => {
    const box = await site();
    await addImported(box);
    await deliver(box, EVE, activity(EVE, 'Delete', noteId(ADA, 1)));
    await deliver(box, EVE, deletion(EVE));
    const again = await restart(box);
    await serve(again);
    assert.match(await page(again), /First words by Ada/);
  });

  it('counts on the next start when it is in the log already', async () => {
    const box = await site();
    await deliver(box, ADA, activity(ADA, 'Delete', noteId(ADA, 1)));
    await addImported(box);
    const again = await restart(box);
    await serve(again);
    assert.deepEqual(comments(again), []);
  });
});

describe('an edit of a reply that was imported', () => {
  it('changes nothing', async () => {
    const box = await site();
    await addImported(box);
    await edit(box, ADA, 1, 'Later words by Ada.');
    assert.deepEqual(commentWords(box), ['First words by Ada.']);
  });

  it('takes it away when the edit is not public', async () => {
    const box = await site();
    await addImported(box);
    await editPrivately(box, ADA, 1);
    assert.deepEqual(comments(box), []);
    assert.doesNotMatch(await page(box), /First words by Ada/);
  });
});

describe('the Delete of a reply the site did not finish', () => {
  it('is finished on the next start, for an approved reply and for a quote', async () => {
    const box = await site('hold');
    await reply(box, ADA, 1, 'First words by Ada.');
    await requestQuote(box, ADA, 2);
    await quote(box, ADA, 2, 'Quoted words by Ada.');
    const [first] = comments(box);
    assert.ok(first);
    const records = { admin: box.cms.admin, contentDir: box.contentDir, dataDir: box.dataDir };
    await updateComment(records, first.id, { status: 'approved' });
    const again = await restart(box, async () => {
      const lines = [1, 2].map((n) =>
        JSON.stringify({
          receivedAt: '2026-09-20T13:00:00.000Z',
          actor: ADA.id,
          ...activity(ADA, 'Delete', noteId(ADA, n)),
        }),
      );
      await appendFile(
        path.join(inboxDirectory(box.contentDir), '2026-09.jsonl'),
        `${lines.join('\n')}\n`,
      );
    });
    await serve(again);
    assert.deepEqual(comments(again), []);
    assert.deepEqual(readAllQuoteAuthorizations(again.contentDir), []);
  });
});
