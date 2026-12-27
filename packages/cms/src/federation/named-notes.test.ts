/** A `Create` that names its note by id instead of carrying it. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { afterEach, describe, it, mock } from 'node:test';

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
import { readInboxLog } from './records.ts';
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

describe('a Create logged without its note, sent again when the note can be read', () => {
  /**
   * A site whose log has the `Create` as it came, because the note was not served. It
   * has restarted, because Fedify drops an activity id it has seen since the start.
   */
  async function logsBare(rule: 'show' | 'hold' = 'show') {
    delete web[NOTE];
    const box = await site(rule);
    const create = naming(ADA, NOTE);
    await deliver(box, ADA, create);
    assert.deepEqual(objects(box), [NOTE]);
    serveReply();
    return { box: await restart(box), create };
  }

  /** What each line of the log names, as an object with the id when the line carries it. */
  function objects(box: Site): unknown[] {
    const inFile = readInboxLog(box.contentDir).map(({ json }) => json);
    const indexed = box.cms.admin
      .listInboxActivities()
      .map(({ json }) => json)
      .reverse();
    assert.deepEqual(indexed, inFile, 'the index says what the file says');
    return inFile.map((json) => {
      const { object } = JSON.parse(json) as { object: string | { id: string } };
      return typeof object === 'string' ? object : { id: object.id };
    });
  }

  it('shows the note, and is logged once', async () => {
    const { box: first, create } = await logsBare();
    await deliver(first, ADA, create);
    assert.ok(await shows(first));

    const box = await restart(first);
    await deliver(box, ADA, create);
    assert.ok(await shows(box));
    assert.deepEqual(objects(box), [{ id: NOTE }]);
  });

  it('is logged once when the second Create has another id', async () => {
    const { box } = await logsBare();
    await deliver(box, ADA, naming(ADA, NOTE));
    assert.ok(await shows(box));
    assert.deepEqual(objects(box), [{ id: NOTE }]);
  });

  it('waits for review under "hold"', async () => {
    const { box, create } = await logsBare('hold');
    await deliver(box, ADA, create);
    assert.ok(!(await shows(box)));
    assert.deepEqual(
      comments(box).map(({ origin, status }) => [origin, status]),
      [[NOTE, 'pending']],
    );
  });

  it('does not show when its author took the note back or a moderator deleted it', async () => {
    const taken = await logsBare();
    await deliver(taken.box, ADA, activity(ADA, 'Delete', NOTE));
    await deliver(taken.box, ADA, taken.create);
    assert.ok(!(await shows(taken.box)));

    const refused = await logsBare();
    await refuseNote(refused.box.contentDir, { id: NOTE, actor: ADA.id });
    await deliver(refused.box, ADA, refused.create);
    assert.ok(!(await shows(refused.box)));
  });

  it('is not replaced by another account’s Create of the note', async () => {
    const { box } = await logsBare();
    await deliver(box, MAL, activity(MAL, 'Create', note(ADA, 1, 'Sent by reference.')));
    assert.deepEqual(objects(box), [NOTE]);
  });

  it('is logged once when the site stops after the old line is gone', async () => {
    const { box: first, create } = await logsBare();
    const { openSync } = fs;
    const full = mock.method(fs, 'openSync', (...args: Parameters<typeof openSync>) => {
      if (args[1] === 'a+') throw new Error('no space left on device');
      return openSync(...args);
    });
    syncBuiltinESMExports();
    try {
      assert.equal(await send(first, ADA, create), 500);
    } finally {
      full.mock.restore();
      syncBuiltinESMExports();
    }
    assert.deepEqual(objects(first), []);

    const box = await restart(first);
    await deliver(box, ADA, create);
    assert.ok(await shows(box));
    assert.deepEqual(objects(box), [{ id: NOTE }]);
  });
});
