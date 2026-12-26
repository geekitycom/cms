import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  ADA,
  EVE,
  PERMALINK,
  POST,
  USER,
  activity,
  comments,
  deliver,
  follow,
  noteId,
  page,
  reply,
  send,
  site,
  useSignedInbox,
} from './__testing__/signed-inbox.ts';
import type { Site } from './__testing__/signed-inbox.ts';
import { authorizeQuote, quotesFile, readAllQuoteAuthorizations } from './quotes.ts';

useSignedInbox();

const CUT_SHORT = '[\n  {\n    "id": "3f';

/** Leave another user's quote approvals cut short, and return the file. */
function damage(box: Site, username = 'grace', contents = CUT_SHORT): string {
  const file = quotesFile(box.contentDir, username);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, contents);
  return file;
}

async function approve(box: Site, username = USER): Promise<unknown> {
  const quote = {
    quote: noteId(EVE, 1),
    post: POST,
    request: `${EVE.id}/requests/1`,
    actor: EVE.id,
  };
  return await authorizeQuote(box.contentDir, username, quote, box.clock.at);
}

describe('one damaged file of quote approvals', () => {
  it('leaves the post and the comments feeds served, and is reported once with its name', async (t) => {
    const warn = t.mock.method(console, 'warn', () => undefined);
    const box = await site('show');
    await reply(box, ADA, 1, 'Ada’s words.');
    for (const contents of [CUT_SHORT, '{"not":"a list"}']) {
      const file = damage(box, 'grace', contents);
      const before = warn.mock.callCount();

      for (const url of [PERMALINK, `${PERMALINK}feed/`, '/comments/feed/', PERMALINK]) {
        const response = await box.cms.app.request(url);
        assert.equal(response.status, 200, url);
        assert.ok((await response.text()).includes('Ada’s words.'), url);
      }

      const warnings = warn.mock.calls.slice(before).map((call) => String(call.arguments[0]));
      assert.equal(warnings.length, 1);
      assert.ok(warnings[0]?.includes(file));
      assert.equal(readFileSync(file, 'utf8'), contents);
    }
  });

  it('leaves an Undo and a Delete their effect', async (t) => {
    t.mock.method(console, 'warn', () => undefined);
    const box = await site('hold');
    const file = damage(box);
    const followed = {
      ...activity(ADA, 'Follow', POST),
      object: `https://blog.example/author/${USER}/`,
    };
    await deliver(box, ADA, followed);
    await reply(box, ADA, 1, 'Held words.');
    assert.equal(box.cms.admin.countFollowers(USER), 1);
    assert.equal(comments(box).length, 1);

    await deliver(box, ADA, activity(ADA, 'Undo', { ...followed, actor: ADA.id }));
    await deliver(box, ADA, activity(ADA, 'Delete', noteId(ADA, 1)));

    assert.equal(box.cms.admin.countFollowers(USER), 0);
    assert.deepEqual(comments(box), []);
    await follow(box, ADA);
    await deliver(box, ADA, activity(ADA, 'Delete', ADA.id));
    assert.equal(box.cms.admin.countFollowers(USER), 0);
    assert.equal(readFileSync(file, 'utf8'), CUT_SHORT);
  });

  it('leaves the other users’ quotes shown, and withdrawn when they are deleted', async (t) => {
    t.mock.method(console, 'warn', () => undefined);
    const box = await site();
    damage(box);
    await approve(box);
    assert.equal(readAllQuoteAuthorizations(box.contentDir).length, 1);
    await page(box);

    await deliver(box, EVE, activity(EVE, 'Delete', noteId(EVE, 1)));
    assert.deepEqual(readAllQuoteAuthorizations(box.contentDir), []);
  });

  it('is not written over by a new approval, and counts again once it is fixed', async (t) => {
    t.mock.method(console, 'warn', () => undefined);
    const box = await site();
    const file = damage(box, USER);
    await assert.rejects(approve(box), (error: Error) => error.message.includes(file));
    assert.equal(readFileSync(file, 'utf8'), CUT_SHORT);

    damage(box, USER, '[]\n');
    await approve(box);
    assert.equal(readAllQuoteAuthorizations(box.contentDir).length, 1);
    assert.equal(await send(box, EVE, activity(EVE, 'Delete', noteId(EVE, 1))), 202);
    assert.deepEqual(readAllQuoteAuthorizations(box.contentDir), []);
  });
});
