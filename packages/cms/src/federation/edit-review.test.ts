import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

import {
  ADA,
  EVE,
  POST,
  PUBLIC,
  activity,
  comments,
  deliver,
  edit,
  get,
  moderate,
  noteId,
  outputs,
  page,
  quote,
  reply,
  requestQuote,
  restart,
  serve,
  setRule,
  site,
  useSignedInbox,
} from './__testing__/signed-inbox.ts';
import type { Site } from './__testing__/signed-inbox.ts';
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

const waiting = (box: Site) => box.cms.admin.listComments({ status: 'pending' });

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
