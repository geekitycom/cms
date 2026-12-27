import assert from 'node:assert/strict';
import { readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it, mock } from 'node:test';

import { moderateComment, saidDigest } from '../comments/moderate.ts';
import type { ModerationAction, ModerationOutcome } from '../comments/moderate.ts';
import { addComment, commentsFile, updateComment } from '../comments/records.ts';
import { withCrossProcessLock } from '../files/atomic.ts';
import { MODERATE_PATH } from '../notifications/links.ts';
import { signNotificationToken } from '../notifications/tokens.ts';
import {
  ADA,
  EVE,
  PERMALINK,
  POST,
  PUBLIC,
  activity,
  comments,
  deliver,
  edit,
  editPrivately,
  get,
  logged,
  moderate,
  note,
  noteId,
  outputs,
  page,
  quote,
  reply,
  requestQuote,
  restart,
  serve,
  serveDecided,
  setRule,
  site,
  useSignedInbox,
} from './__testing__/signed-inbox.ts';
import type { Site } from './__testing__/signed-inbox.ts';
import { applyEdit } from './note-edits.ts';
import { inboxFile, readInboxLog } from './records.ts';
import { deleteModerated } from './reply-review.ts';

useSignedInbox();

const FIRST = 'The first words.';
const NEW = 'The new words.';

interface Kind {
  readonly send: (box: Site) => Promise<void>;
  readonly edit: (box: Site, text: string) => Promise<void>;
}

const QUOTED = { inReplyTo: undefined, quote: POST };

const REPLY: Kind = {
  send: (box) => reply(box, ADA, 1, FIRST),
  edit: (box, text) => edit(box, ADA, 1, text),
};

const KINDS: Readonly<Record<string, Kind>> = {
  reply: REPLY,
  quote: {
    send: async (box) => {
      await requestQuote(box, ADA, 1);
      await quote(box, ADA, 1, FIRST);
    },
    edit: (box, text) => edit(box, ADA, 1, text, QUOTED),
  },
};

/** Shown by the rule, so the words are in the inbox log and no comment is stored. */
async function shownFromLog(kind: Kind): Promise<Site> {
  const box = await site('show');
  await kind.send(box);
  assert.deepEqual(comments(box), []);
  await setRule(box.contentDir, 'hold');
  return await restart(box);
}

async function approvedByModerator(kind: Kind): Promise<Site> {
  const box = await site('hold');
  await kind.send(box);
  await moderate(box, 'approve', FIRST);
  return box;
}

const STATES = {
  'shown by the rule': shownFromLog,
  'approved by a moderator': approvedByModerator,
};

async function assertSays(box: Site, words: string, not: string): Promise<void> {
  assert.equal((await page(box)).split(words).length - 1, 1, `the page says "${words}" once`);
  for (const output of await outputs(box)) {
    assert.ok(output.includes(words), `an output has no "${words}": ${output}`);
    assert.ok(!output.includes(not), `an output has "${not}": ${output}`);
  }
}

async function assertGone(box: Site): Promise<void> {
  assert.deepEqual(logged(box, noteId(ADA, 1)), []);
  for (const output of await outputs(box)) {
    for (const words of [FIRST, 'In between.']) assert.ok(!output.includes(words), output);
  }
}

const waiting = (box: Site) => box.cms.admin.listComments({ status: 'pending' });

it('queues an edit of an approved reply while its post is out of the index', async () => {
  const box = await approvedByModerator(REPLY);
  box.cms.store.clear();
  await REPLY.edit(box, NEW);
  await box.cms.sync();

  await assertSays(box, FIRST, NEW);
  assert.equal(waiting(box).length, 1);
  await moderate(box, 'approve', NEW);
  await assertSays(box, NEW, FIRST);
});

it('stores no edit of a reply whose post is deleted for good meanwhile', async (t) => {
  const box = await shownFromLog(REPLY);
  const { admin, store } = box.cms;
  const post = store.getByPermalink(PERMALINK);
  assert.ok(post !== undefined);
  const editsOf = admin.listEditsOf.bind(admin);
  // Asked once the post is known and before the edit is stored.
  t.mock.method(admin, 'listEditsOf', (noteId: string) => {
    store.removeForGood(post);
    return editsOf(noteId);
  });
  await REPLY.edit(box, NEW);
  assert.deepEqual(comments(box), []);
  assert.deepEqual(
    logged(box, noteId(ADA, 1)).map(({ review }) => review),
    ['waiting'],
  );
});

for (const [name, kind] of Object.entries(KINDS)) {
  for (const [state, shown] of Object.entries(STATES)) {
    describe(`an edit of a ${name} ${state}, when every reply waits`, () => {
      it('waits, and the page keeps the words it has', async () => {
        const box = await shown(kind);
        await kind.edit(box, NEW);
        await assertSays(box, FIRST, NEW);
        assert.equal(waiting(box).length, 1);
        await assertSays(await restart(box), FIRST, NEW);
      });

      it('replaces the words when a moderator approves it', async () => {
        const box = await shown(kind);
        await kind.edit(box, NEW);
        await moderate(box, 'approve', NEW);
        await assertSays(box, NEW, FIRST);
        assert.equal(waiting(box).length, 0);
        await assertSays(await restart(box), NEW, FIRST);
      });

      for (const action of ['spam', 'delete']) {
        it(`leaves the words on the page on ${action}`, async () => {
          const box = await shown(kind);
          await kind.edit(box, NEW);
          await moderate(box, action, NEW);
          assert.equal(waiting(box).length, 0);
          const again = await restart(box);
          await serve(again);
          await assertSays(again, FIRST, NEW);
        });
      }

      it('gives way to a later edit', async () => {
        const box = await shown(kind);
        await kind.edit(box, NEW);
        await kind.edit(box, 'The last words.');
        assert.equal(waiting(box).length, 1);
        assert.match(await get(box, linkTo(box, NEW)), /not here any more/);
        await moderate(box, 'approve', 'The last words.');
        await assertSays(box, 'The last words.', FIRST);
      });

      it('goes when its author takes it back or deletes the note', async () => {
        const box = await shown(kind);
        await kind.edit(box, NEW);
        await kind.edit(box, FIRST);
        assert.equal(waiting(box).length, 0, 'the note says what the page says');

        await kind.edit(box, NEW);
        const gone = { id: noteId(ADA, 1), type: 'Tombstone' };
        await deliver(box, ADA, activity(ADA, 'Delete', gone));
        assert.equal(waiting(box).length, 0);
        const html = await page(await restart(box));
        assert.ok(!html.includes(FIRST) && !html.includes(NEW));
      });
    });

    describe(`an edit of a ${name} ${state}, when known accounts show`, () => {
      for (const rule of ['show', 'known'] as const) {
        it(`applies at once (${rule})`, async () => {
          const before = await shown(kind);
          await kind.edit(before, 'An edit that waited.');
          await setRule(before.contentDir, rule);
          const box = await restart(before);
          await kind.edit(box, NEW);
          await assertSays(box, NEW, FIRST);
          assert.equal(waiting(box).length, 0, 'and the edit that waited is over');
          await assertSays(await restart(box), NEW, FIRST);
        });
      }
    });
  }
}

/** The approve link of the newest notice about these words, as a path. */
function linkTo(box: Site, about: string): string {
  const text = box.provider.sent.filter((one) => one.text.includes(about)).at(-1)?.text ?? '';
  const link = /https:\/\/blog\.example(\/_geekity\/\S*action=approve\S*)/.exec(text)?.[1];
  assert.ok(link !== undefined, text);
  return link;
}

describe('an edit', () => {
  it('shows a moderator the words on the page and the new ones', async () => {
    for (const shown of Object.values(STATES)) {
      const box = await shown(REPLY);
      await REPLY.edit(box, NEW);
      for (const words of [FIRST, NEW]) {
        assert.ok(box.provider.sent.at(-1)?.text.includes(words), 'in the notice');
        assert.ok((await get(box, linkTo(box, NEW))).includes(words), 'on the page of its link');
      }
    }
  });

  it('is one entry in the queue and one notice when it is delivered twice', async () => {
    const box = await approvedByModerator(REPLY);
    await REPLY.edit(box, NEW);
    const { length } = box.provider.sent;
    await REPLY.edit(box, NEW);
    assert.equal(waiting(box).length, 1);
    assert.equal(box.provider.sent.length, length);
  });

  it('of a reply that still waits replaces its words in the queue', async () => {
    const box = await site('hold');
    await reply(box, ADA, 1, FIRST);
    await REPLY.edit(box, NEW);
    assert.deepEqual(
      waiting(box).map(({ content }) => content.html),
      [`<p>${NEW}</p>`],
    );
  });

  it('by another account changes nothing', async () => {
    for (const rule of ['show', 'hold'] as const) {
      const box = await site('show');
      await reply(box, ADA, 1, FIRST);
      await setRule(box.contentDir, rule);
      const again = await restart(box);
      const forged = { id: noteId(ADA, 1), type: 'Note', content: NEW, to: [PUBLIC] };
      await deliver(again, EVE, activity(EVE, 'Update', forged));
      await assertSays(again, FIRST, NEW);
      assert.equal(waiting(again).length, 0);
    }
  });

  it('with no words changes nothing', async () => {
    const box = await site('show');
    await reply(box, ADA, 1, FIRST);
    await edit(box, ADA, 1, '', { content: undefined });
    await assertSays(box, FIRST, NEW);
  });

  it('with no words changes nothing in a stored reply either', async () => {
    const box = await site('hold');
    await reply(box, ADA, 1, FIRST);
    await edit(box, ADA, 1, '', { content: undefined });
    assert.deepEqual(waitingWords(box), [FIRST]);
    await moderate(box, 'approve', FIRST);
    await edit(box, ADA, 1, '', { content: undefined });
    await assertSays(box, FIRST, NEW);
    assert.deepEqual(waitingWords(box), []);
  });

  it('applies to a reply logged before replies were reviewed', async () => {
    const first = await site('show');
    await reply(first, ADA, 1, FIRST);
    const box = await restart(first, async () => {
      const lines = readInboxLog(first.contentDir).map(({ json, receivedAt }) =>
        JSON.stringify({ receivedAt, ...(JSON.parse(json) as object) }),
      );
      const file = inboxFile(first.contentDir, '2026-09-20T11:00:00.000Z');
      await writeFile(file, `${lines.join('\n')}\n`);
    });
    await REPLY.edit(box, NEW);
    await assertSays(await restart(box), NEW, FIRST);
  });

  it('that waits goes when a moderator deletes the reply itself', async () => {
    const box = await approvedByModerator(REPLY);
    await REPLY.edit(box, NEW);
    const { config, admin } = box.cms;
    const [held] = admin.listComments({ status: 'approved' });
    assert.ok(held !== undefined);
    await deleteModerated({ ...config, admin }, held);
    assert.deepEqual(comments(box), []);
  });
});

const waitingWords = (box: Site): string[] => waiting(box).map(({ content }) => content.markdown);

const recordsOf = (box: Site) => ({ ...box.cms.config, admin: box.cms.admin });

/** What each notice sent so far says, oldest first. */
const notices = (box: Site): string[] => box.provider.sent.map(({ text }) => text);

/** The approve link of the newest notice about these words, as a path. */
function approveLink(box: Site, about: string): string {
  const text = notices(box).findLast((one) => one.includes(about)) ?? '';
  const link = /https:\/\/blog\.example(\/_geekity\/\S*action=approve\S*)/.exec(text)?.[1];
  assert.ok(link !== undefined, text);
  return link;
}

/** Press the button of a page a link opened, as it was when it was read. */
async function press(box: Site, html: string): Promise<{ status: number; html: string }> {
  const fields = [...html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)];
  assert.ok(fields.length > 0, html);
  const response = await box.cms.app.request(MODERATE_PATH, {
    method: 'POST',
    body: new URLSearchParams(fields.map(([, name = '', value = '']) => [name, value])),
  });
  await box.cms.notifications.settled();
  return { status: response.status, html: await response.text() };
}

async function decide(
  box: Site,
  id: string,
  action: ModerationAction,
  seen?: string,
): Promise<ModerationOutcome> {
  return await moderateComment({
    records: recordsOf(box),
    id,
    action,
    seen,
    remove: deleteModerated,
    applyEdit,
    baseUrl: 'https://blog.example',
  });
}

for (const [name, kind] of Object.entries(KINDS)) {
  describe(`the link to approve a ${name} that its author has edited since`, () => {
    async function edited(): Promise<{ box: Site; link: string }> {
      const box = await site('hold');
      await kind.send(box);
      const link = approveLink(box, FIRST);
      await kind.edit(box, NEW);
      return { box, link };
    }

    it('does not approve the new words', async () => {
      const { box } = await edited();
      assert.equal(await moderate(box, 'approve', FIRST), 409);
      assert.deepEqual(waitingWords(box), [NEW]);
      assert.ok(!(await page(box)).includes(NEW));
    });

    it('opens a page that says so and approves the words it shows', async () => {
      const { box, link } = await edited();
      const html = await get(box, link);
      assert.match(html, /has changed since/);
      assert.ok(html.includes(NEW));
      assert.equal((await press(box, html)).status, 200);
      assert.ok((await page(box)).includes(NEW));
    });

    it('does not approve them from a page opened before the edit, and can be tried again', async () => {
      const box = await site('hold');
      await kind.send(box);
      const before = await get(box, approveLink(box, FIRST));
      await kind.edit(box, NEW);

      const refused = await press(box, before);
      assert.equal(refused.status, 409);
      assert.match(refused.html, /has changed since/);
      assert.ok(refused.html.includes(NEW));
      assert.deepEqual(waitingWords(box), [NEW]);

      assert.equal((await press(box, refused.html)).status, 200);
      assert.ok((await page(box)).includes(NEW));
    });

    for (const action of ['spam', 'delete']) {
      it(`still works for ${action}`, async () => {
        const { box } = await edited();
        assert.equal(await moderate(box, action, FIRST), 200);
        assert.deepEqual(waitingWords(box), []);
      });
    }
  });

  describe(`an edit of a ${name} on a page, when its post is not in the index`, () => {
    it('waits with the new words, and shows neither until a moderator approves', async () => {
      const first = await site('show');
      await kind.send(first);
      await setRule(first.contentDir, 'hold');
      const box = await restart(first);
      const file = path.join(box.contentDir, 'posts/2026-09-19-hello-world.md');
      const away = path.join(box.dataDir, 'away.md');
      await rename(file, away);
      await box.cms.sync();

      await kind.edit(box, NEW);
      await rename(away, file);
      await box.cms.sync();

      for (const output of await outputs(box)) assert.ok(!output.includes(NEW), output);
      assert.deepEqual(waitingWords(box), [NEW]);
      await box.cms.notifications.settled();
      await box.cms.mail.settled();
      await moderate(box, 'approve', NEW);
      assert.ok((await page(box)).includes(NEW));
    });
  });

  describe(`an edit of a ${name} that a moderator deleted`, () => {
    async function refused(): Promise<Site> {
      const box = await site('hold');
      await kind.send(box);
      await moderate(box, 'approve', FIRST);
      await kind.edit(box, NEW);
      await moderate(box, 'delete', NEW);
      assert.deepEqual(waitingWords(box), []);
      return box;
    }

    it('stays gone when another Update carries the same words, also after a restart', async () => {
      const box = await refused();
      await kind.edit(box, NEW);
      assert.deepEqual(waitingWords(box), []);
      const again = await restart(box);
      await kind.edit(again, NEW);
      assert.deepEqual(waitingWords(again), []);
      assert.ok((await page(again)).includes(FIRST));
    });

    it('leaves none of its words in the content directory, and does not refuse the note', async () => {
      const box = await refused();
      for (const file of await readdir(box.contentDir, { recursive: true, withFileTypes: true })) {
        if (!file.isFile()) continue;
        const text = await readFile(path.join(file.parentPath, file.name), 'utf8');
        assert.ok(!text.includes('new words'), file.name);
      }
      await serve(box);
      assert.ok((await page(box)).includes(FIRST));
    });

    it('does not stop other words from waiting, nor take those away', async () => {
      const box = await refused();
      await kind.edit(box, 'Other words.');
      await kind.edit(box, NEW);
      assert.deepEqual(waitingWords(box), ['Other words.']);
    });
  });
}

for (const restarted of [false, true]) {
  const when = restarted ? ', also when the site restarted before that' : '';
  describe(`a note on a post that is not in the index${when}`, () => {
    /** Take the post away, run `meanwhile`, and put it back. */
    async function whileAway(box: Site, meanwhile: (box: Site) => Promise<void>): Promise<Site> {
      const file = path.join(box.contentDir, 'posts/2026-09-19-hello-world.md');
      const away = path.join(box.dataDir, 'away.md');
      await rename(file, away);
      await box.cms.sync();
      await meanwhile(box);
      let back = box;
      if (restarted) {
        back = await restart(box);
        await serveDecided(back);
      }
      await rename(away, file);
      await back.cms.sync();
      return back;
    }

    async function assertWaits(box: Site): Promise<void> {
      assert.deepEqual(waitingWords(box), [NEW]);
      for (const output of await outputs(box)) assert.ok(!output.includes(NEW), output);
      const [held] = waiting(box);
      assert.ok(held !== undefined);
      assert.equal((await decide(box, held.id, 'approve', saidDigest(held))).kind, 'moved');
      assert.ok((await page(box)).includes(NEW));
    }

    it('waits once the post is back, as an edited reply to a reply', async () => {
      const first = await site('show');
      const extra = { inReplyTo: noteId(EVE, 1) };
      await reply(first, EVE, 1, 'The parent.');
      await reply(first, ADA, 1, FIRST, extra);
      await setRule(first.contentDir, 'hold');
      const box = await restart(first);
      await assertWaits(await whileAway(box, (away) => edit(away, ADA, 1, NEW, extra)));
    });

    it('keeps the approved replies to it once it is approved again', async () => {
      const first = await site('show');
      await reply(first, EVE, 1, FIRST);
      await setRule(first.contentDir, 'hold');
      const box = await restart(first);
      await reply(box, ADA, 1, 'The answer.', { inReplyTo: noteId(EVE, 1) });
      await moderate(box, 'approve', 'The answer.');
      assert.ok((await page(box)).includes('The answer.'));

      const back = await whileAway(box, (away) => edit(away, EVE, 1, NEW));
      await assertWaits(back);
      assert.ok((await page(back)).includes('The answer.'));
    });

    it('waits once the post is back, as an edited quote', async () => {
      const box = await shownFromLog(KINDS['quote'] ?? REPLY);
      await assertWaits(await whileAway(box, (away) => edit(away, ADA, 1, NEW, QUOTED)));
    });

    it('waits once the post is back, as a reply to a reply that first arrived then', async () => {
      const box = await site('hold');
      await reply(box, EVE, 1, 'The parent.');
      await moderate(box, 'approve', 'The parent.');
      const extra = { inReplyTo: noteId(EVE, 1) };
      await assertWaits(await whileAway(box, (away) => reply(away, ADA, 1, NEW, extra)));
    });

    it('waits once the post is back, as a quote that first arrived then', async () => {
      const box = await site('hold');
      await requestQuote(box, ADA, 1);
      await assertWaits(await whileAway(box, (away) => quote(away, ADA, 1, NEW)));
    });
  });
}

describe('an edit of a quote the site has not approved, when every reply waits', () => {
  it('is in no queue and no notice, and waits with its new words once the site approves', async () => {
    const first = await site('show');
    await quote(first, ADA, 1, FIRST);
    await setRule(first.contentDir, 'hold');
    const box = await restart(first);
    await edit(box, ADA, 1, NEW, QUOTED);
    assert.deepEqual(waitingWords(box), []);
    assert.ok(!notices(box).some((text) => text.includes(NEW)));

    await requestQuote(box, ADA, 1);
    assert.deepEqual(waitingWords(box), [NEW]);
    assert.ok(!(await page(box)).includes(NEW));
    assert.ok(!notices(box).some((text) => /on the page now/i.test(text)));
    await moderate(box, 'approve', NEW);
    await assertSays(box, NEW, FIRST);
  });
});

describe('a reply with half a surrogate pair', () => {
  it('is approved in its words, by a link and by the button of the queue, also after a restart', async () => {
    const box = await site('hold');
    await reply(box, ADA, 1, 'Half \ud83d here.');
    assert.equal(await moderate(box, 'approve', 'Half'), 200);
    assert.ok((await page(box)).includes('Half'));

    await reply(box, EVE, 1, 'Another \ud83d here.');
    const again = await restart(box);
    const [held] = waiting(again);
    assert.ok(held !== undefined);
    assert.equal((await decide(again, held.id, 'approve', saidDigest(held))).kind, 'moved');
  });

  it('is approved when it is in the author’s name', async () => {
    const box = await site('hold');
    const { id } = await addComment(recordsOf(box), {
      permalink: PERMALINK,
      source: 'webmention',
      kind: 'reply',
      status: 'pending',
      author: { name: 'Bob \ud83d', url: null, email: null, avatar: null },
      content: { markdown: FIRST, html: `<p>${FIRST}</p>` },
      submitted: '2026-09-20T11:00:00Z',
      addressHash: null,
      inReplyTo: null,
      url: 'https://bob.example/reply',
      notify: false,
    });
    const held = box.cms.admin.getComment(id);
    assert.ok(held !== undefined);
    assert.equal((await decide(box, id, 'approve', saidDigest(held))).kind, 'moved');
  });
});

describe('an approve link that was used', () => {
  it('offers no button once the comment says something else', async () => {
    const box = await site('hold');
    await reply(box, ADA, 1, FIRST);
    const link = approveLink(box, FIRST);
    const before = await get(box, link);
    assert.equal((await press(box, before)).status, 200);
    const [held] = comments(box);
    assert.ok(held !== undefined);
    await updateComment(recordsOf(box), held.id, {
      status: 'pending',
      content: { markdown: NEW, html: `<p>${NEW}</p>` },
    });

    for (const html of [(await press(box, before)).html, await get(box, link)]) {
      assert.match(html, /already been used/);
      assert.ok(!html.includes('<button'), html);
    }
    assert.deepEqual(waitingWords(box), [NEW]);
  });
});

describe('an edit whose delete a stop interrupted', () => {
  it('leaves the queue before the next start serves', async () => {
    const box = await site('hold');
    await reply(box, ADA, 1, FIRST);
    await moderate(box, 'approve', FIRST);
    await edit(box, ADA, 1, NEW);
    const file = commentsFile(box.contentDir, PERMALINK);
    const before = await readFile(file, 'utf8');
    await moderate(box, 'delete', NEW);

    const again = await restart(box, async () => {
      await writeFile(file, before);
    });
    assert.deepEqual(waitingWords(again), [NEW]);
    await serve(again);
    assert.deepEqual(waitingWords(again), []);
    assert.ok((await page(again)).includes(FIRST));
  });
});

describe('an edit that arrives after its note was taken back', () => {
  for (const [how, taking] of Object.entries({
    'by a Delete of the note': () =>
      activity(ADA, 'Delete', { id: noteId(ADA, 1), type: 'Tombstone' }),
    'by an Undo of its Create': (box: Site) =>
      activity(ADA, 'Undo', logged(box, noteId(ADA, 1))[0]?.activityId),
  })) {
    it(`is ignored (${how})`, async () => {
      const first = await site('show');
      await reply(first, ADA, 1, FIRST);
      await setRule(first.contentDir, 'hold');
      const box = await restart(first);
      await deliver(box, ADA, taking(box));
      const sent = box.provider.sent.length;
      await edit(box, ADA, 1, NEW);
      assert.deepEqual(waitingWords(box), []);
      assert.equal(box.provider.sent.length, sent);
      assert.ok(!(await page(box)).includes(NEW));
    });
  }

  it('is taken when it was another account that said Delete', async () => {
    const box = await site('hold');
    await reply(box, ADA, 1, FIRST);
    await moderate(box, 'approve', FIRST);
    await deliver(box, EVE, activity(EVE, 'Delete', { id: noteId(ADA, 1), type: 'Tombstone' }));
    await edit(box, ADA, 1, NEW);
    assert.deepEqual(waitingWords(box), [NEW]);
  });
});

describe('a link sent before links named the words they were for', () => {
  const linked = async (box: Site, id: string): Promise<{ status: number; html: string }> => {
    const token = signNotificationToken(
      box.dataDir,
      { action: 'approve', subject: id, lifetimeSeconds: 3600 },
      box.clock.at,
    );
    const response = await box.cms.app.request(MODERATE_PATH, {
      method: 'POST',
      body: new URLSearchParams({ token, action: 'approve' }),
    });
    return { status: response.status, html: await response.text() };
  };

  it('asks the moderator to look again at a fediverse reply', async () => {
    const box = await site('hold');
    await reply(box, ADA, 1, FIRST);
    const asked = await linked(box, comments(box)[0]?.id ?? '');
    assert.equal(asked.status, 409);
    assert.deepEqual(waitingWords(box), [FIRST]);
    assert.equal((await press(box, asked.html)).status, 200);
    assert.deepEqual(waitingWords(box), []);
  });

  it('approves a comment left through the form', async () => {
    const box = await site('hold');
    const { id } = await addComment(recordsOf(box), {
      permalink: PERMALINK,
      source: 'comment',
      kind: 'reply',
      status: 'pending',
      author: { name: 'Bob', url: null, email: null, avatar: null },
      content: { markdown: FIRST, html: `<p>${FIRST}</p>` },
      submitted: '2026-09-20T11:00:00Z',
      addressHash: null,
      inReplyTo: null,
      url: null,
      notify: false,
    });
    assert.equal((await linked(box, id)).status, 200);
    assert.equal(box.cms.admin.getComment(id)?.status, 'approved');
  });
});

describe('an edit and an approval at the same moment', () => {
  /** Start `task` and resolve once `method` of the index has been called by it. */
  async function untilCalled(
    box: Site,
    method: 'listEditsOf',
    task: () => Promise<void>,
  ): Promise<{ done: Promise<void> }> {
    let called = (): void => {};
    const calling = new Promise<void>((resolve) => {
      called = resolve;
    });
    const watched = mock.method(box.cms.admin, method, (...args: [string]) => {
      called();
      watched.mock.restore();
      return box.cms.admin[method](...args);
    });
    const done = task();
    await calling;
    return { done };
  }

  it('approve the words the moderator saw and queue the edit, when the approval is first', async () => {
    const box = await site('hold');
    await reply(box, EVE, 1, FIRST);
    const [held] = comments(box);
    assert.ok(held !== undefined);
    let approval: Promise<ModerationOutcome> | undefined;
    let editing: { done: Promise<void> } | undefined;
    await withCrossProcessLock(commentsFile(box.contentDir, PERMALINK), async () => {
      approval = decide(box, held.id, 'approve', saidDigest(held));
      editing = await untilCalled(box, 'listEditsOf', () => edit(box, EVE, 1, NEW));
    });
    assert.equal((await approval)?.kind, 'moved');
    await editing?.done;
    const html = await page(box);
    assert.ok(html.includes(FIRST) && !html.includes(NEW), html);
    assert.deepEqual(waitingWords(box), [NEW]);
  });

  it('refuse the approval when the edit is first', async () => {
    const box = await site('hold');
    await reply(box, EVE, 1, FIRST);
    const [held] = comments(box);
    assert.ok(held !== undefined);
    let approval: Promise<ModerationOutcome> | undefined;
    await withCrossProcessLock(commentsFile(box.contentDir, PERMALINK), () => {
      void updateComment(recordsOf(box), held.id, {
        content: { markdown: NEW, html: `<p>${NEW}</p>` },
      });
      approval = decide(box, held.id, 'approve', saidDigest(held));
    });
    assert.equal((await approval)?.kind, 'changed');
    assert.deepEqual(waitingWords(box), [NEW]);
  });
});

describe('the notice about words that changed while they waited', () => {
  it('goes out for the new words, and its link approves them', async () => {
    const box = await site('hold');
    await reply(box, ADA, 1, FIRST);
    await edit(box, ADA, 1, NEW);
    assert.equal(notices(box).filter((text) => text.includes(NEW)).length, 1);
    assert.equal(await moderate(box, 'approve', NEW), 200);
    assert.ok((await page(box)).includes(NEW));
  });

  for (const state of ['waiting', 'approved']) {
    it(`goes out five times in a day at most for one ${state} reply`, async () => {
      const box = await site('hold');
      await reply(box, ADA, 1, FIRST);
      if (state === 'approved') await moderate(box, 'approve', FIRST);
      const words = Array.from({ length: 12 }, (_unused, at) => `Version ${String(at)}.`);
      for (const text of words) await edit(box, ADA, 1, text);
      assert.equal(box.provider.sent.length, 5);
      assert.deepEqual(waitingWords(box), ['Version 11.'], 'the queue has the newest');

      await reply(box, EVE, 1, 'Somebody else.');
      assert.equal(box.provider.sent.length, 6, 'another reply is not held back');

      box.clock.at = new Date(box.clock.at.getTime() + 25 * 60 * 60 * 1000);
      await edit(box, ADA, 1, NEW);
      assert.equal(box.provider.sent.length, 7);
    });
  }
});

describe('an edit older than one that came before it', () => {
  const LATER = { updated: '2026-09-20T11:20:00Z' };
  const EARLIER = { updated: '2026-09-20T11:10:00Z' };
  const OLD = 'The older words.';

  for (const restarted of [false, true]) {
    const when = restarted ? ', also after a restart' : '';
    const again = async (box: Site): Promise<Site> => (restarted ? await restart(box) : box);

    it(`changes nothing in a reply shown from the log${when}`, async () => {
      const box = await site('show');
      await reply(box, ADA, 1, FIRST);
      await edit(box, ADA, 1, NEW, LATER);
      const after = await again(box);
      await edit(after, ADA, 1, OLD, EARLIER);
      await assertSays(after, NEW, OLD);
    });

    it(`changes nothing in a reply that waits${when}`, async () => {
      const box = await site('hold');
      await reply(box, ADA, 1, FIRST);
      await edit(box, ADA, 1, NEW, LATER);
      const after = await again(box);
      const sent = after.provider.sent.length;
      await edit(after, ADA, 1, OLD, EARLIER);
      assert.deepEqual(waitingWords(after), [NEW]);
      assert.equal(after.provider.sent.length, sent);
    });

    for (const [state, shown] of Object.entries(STATES)) {
      it(`does not take the place of the edit that waits, ${state}${when}`, async () => {
        const box = await shown(REPLY);
        await edit(box, ADA, 1, NEW, LATER);
        const after = await again(box);
        await edit(after, ADA, 1, OLD, EARLIER);
        assert.deepEqual(waitingWords(after), [NEW]);
        await assertSays(after, FIRST, OLD);
      });

      it(`does not enter the queue once a moderator has decided, ${state}${when}`, async () => {
        for (const action of ['approve', 'delete', 'spam']) {
          const box = await shown(REPLY);
          await edit(box, ADA, 1, NEW, LATER);
          await moderate(box, action, NEW);
          const after = await again(box);
          await edit(after, ADA, 1, OLD, EARLIER);
          assert.deepEqual(waitingWords(after), [], action);
          await assertSays(after, action === 'approve' ? NEW : FIRST, OLD);
        }
      });

      it(`does not enter the queue after its author took the later one back, ${state}${when}`, async () => {
        const box = await shown(REPLY);
        await edit(box, ADA, 1, FIRST, LATER);
        const after = await again(box);
        await edit(after, ADA, 1, OLD, EARLIER);
        assert.deepEqual(waitingWords(after), []);
      });
    }
  }

  it('changes nothing when it is older than the reply as it arrived', async () => {
    const box = await site('show');
    await reply(box, ADA, 1, NEW, LATER);
    await edit(box, ADA, 1, OLD, EARLIER);
    await assertSays(box, NEW, OLD);
  });

  it('leaves the reply on the page when it was not public', async () => {
    const box = await site('show');
    await reply(box, ADA, 1, FIRST);
    await edit(box, ADA, 1, NEW, LATER);
    const said = { ...note(ADA, 1, OLD, EARLIER), to: [`${ADA.id}/followers`] };
    await deliver(box, ADA, activity(ADA, 'Update', said, { to: [`${ADA.id}/followers`] }));
    await assertSays(box, NEW, OLD);
  });
});

describe('the newest edit to arrive', () => {
  for (const [how, extra] of Object.entries({
    'the edits have no date': { updated: undefined },
    'nothing has a date': { updated: undefined, published: undefined },
    'they have the same date': {},
  })) {
    it(`counts when ${how}`, async () => {
      const box = await site('show');
      await reply(box, ADA, 1, FIRST, 'published' in extra ? { published: undefined } : {});
      await edit(box, ADA, 1, 'In between.', extra);
      await edit(box, ADA, 1, NEW, extra);
      await assertSays(box, NEW, FIRST);
    });
  }

  for (const [how, dates] of Object.entries({
    published: { published: '2099-01-01T00:00:00Z' },
    updated: { updated: '2099-01-01T00:00:00Z' },
  })) {
    it(`counts when the reply arrived with a future "${how}"`, async () => {
      const box = await site('show');
      await reply(box, ADA, 1, FIRST, dates);
      box.clock.at = new Date(box.clock.at.getTime() + 60_000);
      const updated = box.clock.at.toISOString();
      await edit(box, ADA, 1, NEW, { ...dates, updated });
      await assertSays(box, NEW, FIRST);
    });

    it(`takes the reply away when it is not public and the reply had a future "${how}"`, async () => {
      const box = await site('show');
      await reply(box, ADA, 1, FIRST, dates);
      box.clock.at = new Date(box.clock.at.getTime() + 60_000);
      await editPrivately(box, ADA, 1, { updated: box.clock.at.toISOString() });
      await assertGone(box);
    });
  }

  it('counts when the date the reply arrived with has passed since', async () => {
    const box = await site('show');
    await reply(box, ADA, 1, FIRST, { published: '2026-09-20T13:00:00Z' });
    box.clock.at = new Date('2026-09-20T14:00:00Z');
    await edit(box, ADA, 1, NEW, { updated: '2026-09-20T12:30:00Z' });
    await assertSays(box, NEW, FIRST);
  });

  for (const isPublic of [true, false]) {
    it(`counts when the "updated" the reply arrived with has passed since and it is ${isPublic ? 'public' : 'not public'}`, async () => {
      const first = await site('show');
      await reply(first, ADA, 1, FIRST, { updated: '2026-09-20T12:04:30Z' });
      first.clock.at = new Date('2026-09-20T12:05:00Z');
      const box = await restart(first);
      const updated = '2026-09-20T12:03:00Z';
      if (isPublic) {
        await edit(box, ADA, 1, NEW, { updated });
        await assertSays(box, NEW, FIRST);
      } else {
        await editPrivately(box, ADA, 1, { updated });
        await assertGone(box);
      }
    });
  }

  it('counts when an earlier version logged the reply with a future "updated"', async () => {
    const first = await site('show');
    await reply(first, ADA, 1, FIRST, { updated: '2026-09-20T11:00:00Z' });
    first.clock.at = new Date('2026-09-20T12:05:00Z');
    const box = await restart(first, async () => {
      const file = inboxFile(first.contentDir, '2026-09-20');
      const line = await readFile(file, 'utf8');
      const future = line.replace(/"updated":"[^"]*"/, '"updated":"2099-01-01T00:00:00Z"');
      assert.notEqual(future, line);
      await writeFile(file, future);
    });
    await edit(box, ADA, 1, NEW, { updated: '2026-09-20T12:03:00Z' });
    await assertSays(box, NEW, FIRST);
  });

  it('counts when it has no date and the one before it had', async () => {
    const box = await site('show');
    await reply(box, ADA, 1, FIRST);
    await edit(box, ADA, 1, 'In between.');
    await edit(box, ADA, 1, NEW, { updated: undefined });
    await assertSays(box, NEW, 'In between.');
  });

  it('takes the reply away when it is not public, has no date, and the one before it had', async () => {
    const box = await site('show');
    await reply(box, ADA, 1, FIRST);
    await edit(box, ADA, 1, 'In between.');
    await editPrivately(box, ADA, 1);
    await assertGone(box);
  });

  it('is not undone by one from before it that comes after it, long after the reply', async () => {
    const box = await site('show');
    await reply(box, ADA, 1, FIRST);
    box.clock.at = new Date('2026-09-20T15:00:00Z');
    await edit(box, ADA, 1, NEW, { updated: '2026-09-20T14:30:00Z' });
    await edit(box, ADA, 1, 'In between.', { updated: '2026-09-20T14:00:00Z' });
    await assertSays(box, NEW, 'In between.');
  });

  it('counts after one that was dated in the future', async () => {
    const box = await site('show');
    await reply(box, ADA, 1, FIRST);
    await edit(box, ADA, 1, 'In between.', { updated: '2099-01-01T00:00:00Z' });
    box.clock.at = new Date(box.clock.at.getTime() + 60_000);
    await edit(box, ADA, 1, NEW, { updated: box.clock.at.toISOString() });
    await assertSays(box, NEW, 'In between.');
  });
});
