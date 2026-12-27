/** A `Create` that names its note by id instead of carrying it. */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

import {
  ADA,
  AS,
  BASE,
  EVE,
  MAL,
  POST,
  activity,
  answers,
  comments,
  deliver,
  logged,
  note,
  noteId,
  page,
  reply,
  requested,
  restart,
  send,
  serveNote,
  site,
  useSignedInbox,
  web,
} from './__testing__/signed-inbox.ts';
import type { Peer, Site } from './__testing__/signed-inbox.ts';
import { refuseNote } from './refused-notes.ts';

useSignedInbox();

afterEach(() => {
  for (const url of Object.keys(web)) delete web[url];
  requested.length = 0;
});

const NOTE = noteId(ADA, 1);

const naming = (from: Peer, id: string, extra = {}) => activity(from, 'Create', id, extra);

function reads(url = NOTE): number {
  return requested.filter((one) => one === url).length;
}

function serveReply(extra: Record<string, unknown> = {}): void {
  serveNote(note(ADA, 1, 'Sent by reference.', extra), []);
}

async function shows(box: Site): Promise<boolean> {
  return (await page(box)).includes('Sent by reference.');
}

describe('a Create that names its note by id', () => {
  it('shows the note its server serves, also after a restart', async () => {
    serveReply();
    const first = await site('show');
    await deliver(first, ADA, naming(ADA, NOTE));
    assert.ok(await shows(first));

    const box = await restart(first);
    assert.ok(await shows(box));
    assert.equal(logged(box, NOTE)[0]?.fetched, false);
  });

  it('holds the note for review under "hold"', async () => {
    serveReply();
    const box = await site('hold');
    await deliver(box, ADA, naming(ADA, NOTE));
    assert.deepEqual(
      comments(box).map(({ origin, status }) => [origin, status]),
      [[NOTE, 'pending']],
    );
    assert.ok(!(await shows(box)));
  });

  it('gives a note that its author can edit and delete', async () => {
    serveReply();
    const box = await site('show');
    await deliver(box, ADA, naming(ADA, NOTE));
    await deliver(box, ADA, activity(ADA, 'Delete', NOTE));
    assert.ok(!(await shows(box)));
  });

  for (const [what, extra] of [
    ['is another account’s', { attributedTo: MAL.id }],
    ['is not addressed to the public', { to: [`${ADA.id}/followers`] }],
    ['has another id', { id: noteId(ADA, 2) }],
    ['has nothing to do with the site', { inReplyTo: undefined }],
  ] as const) {
    it(`shows and logs nothing of a note that ${what}`, async () => {
      web[NOTE] = { '@context': AS, ...note(ADA, 1, 'Sent by reference.', extra) };
      const box = await site('show');
      await deliver(box, ADA, naming(ADA, NOTE));
      assert.equal(reads(), 1);
      assert.ok(!(await shows(box)));
      assert.deepEqual(box.cms.admin.listInboxActivities(), []);
    });
  }

  for (const [what, from, id] of [
    ['on another server', EVE, NOTE],
    ['on this site', ADA, POST],
  ] as const) {
    it(`does not read a note ${what}`, async () => {
      serveReply();
      const box = await site('show');
      await deliver(box, from, naming(from, id));
      assert.equal(reads(id), 0);
      assert.ok(!(await shows(box)));
    });
  }

  it('does not read a note when the Create is not addressed to the public', async () => {
    serveReply();
    const box = await site('show');
    await deliver(box, ADA, naming(ADA, NOTE, { to: [`${BASE}/author/blog/`] }));
    assert.equal(reads(), 0);
    assert.deepEqual(box.cms.admin.listInboxActivities(), []);
  });

  it('does not read a note its author took back', async () => {
    serveReply();
    const box = await site('show');
    await deliver(box, ADA, activity(ADA, 'Delete', NOTE));
    await deliver(box, ADA, naming(ADA, NOTE));
    assert.equal(reads(), 0);
    assert.ok(!(await shows(box)));
  });

  it('does not read a note a moderator deleted', async () => {
    serveReply();
    const box = await site('show');
    await refuseNote(box.contentDir, { id: NOTE, actor: ADA.id });
    await deliver(box, ADA, naming(ADA, NOTE));
    assert.equal(reads(), 0);
    assert.ok(!(await shows(box)));
  });

  it('does not read or log again a note the site was sent whole', async () => {
    serveReply();
    const box = await site('show');
    await reply(box, ADA, 1, 'Sent whole.');
    await deliver(box, ADA, naming(ADA, NOTE));
    assert.equal(reads(), 0);
    assert.equal(logged(box, NOTE).length, 1);
    assert.match(await page(box), /Sent whole\./);
  });

  it('is handled when it is tried again, after a fault of the note’s server', async () => {
    serveReply();
    const box = await site('show');
    answers.set(NOTE, () => new Response('Busy.', { status: 503 }));
    const create = naming(ADA, NOTE);
    assert.equal(await send(box, ADA, create), 500);
    assert.deepEqual(box.cms.admin.listInboxActivities(), []);

    answers.clear();
    await deliver(box, ADA, create);
    assert.ok(await shows(box));
  });
});
