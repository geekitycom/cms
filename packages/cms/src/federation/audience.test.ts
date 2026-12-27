import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  ACTOR,
  ADA,
  AS,
  EVE,
  PERMALINK,
  POST,
  PUBLIC,
  activity,
  comments,
  deliver,
  follow,
  get,
  logged,
  moderate,
  note,
  noteId,
  page,
  posted,
  quote,
  reply,
  requestQuote,
  restart,
  serve,
  site,
  useSignedInbox,
} from './__testing__/signed-inbox.ts';
import type { Site } from './__testing__/signed-inbox.ts';
import { readQuoteAuthorizations } from './quotes.ts';
import { inboxFile } from './records.ts';

useSignedInbox();

const PRIVATE = {
  direct: { to: [ACTOR], cc: [] },
  'followers-only': { to: [`${ADA.id}/followers`], cc: [ACTOR] },
  'addressed to nobody': { to: undefined, cc: undefined },
};

/** Every file under the site's content directory, as one string. */
async function published(box: Site): Promise<string> {
  const files = await readdir(box.contentDir, { recursive: true, withFileTypes: true });
  const read = files
    .filter((file) => file.isFile())
    .map((file) => readFile(path.join(file.parentPath, file.name), 'utf8'));
  return (await Promise.all(read)).join('\n');
}

/** What any reader of the site is served about the post. */
async function served(box: Site): Promise<string> {
  const urls = [PERMALINK, `${PERMALINK}index.md`, `${PERMALINK}feed/`, '/comments/feed/'];
  return (await Promise.all(urls.map((url) => get(box, url)))).join('\n');
}

/** Boot the site with these lines as its log. */
async function withLog(box: Site, lines: readonly Record<string, unknown>[]): Promise<Site> {
  return await restart(box, async () => {
    const file = inboxFile(box.contentDir, '2026-09-20T11:00:00.000Z');
    await mkdir(path.dirname(file), { recursive: true });
    const written = lines.map((line) =>
      JSON.stringify({ receivedAt: '2026-09-20T11:00:00.000Z', '@context': AS, ...line }),
    );
    await writeFile(file, `${written.join('\n')}\n`);
  });
}

describe('a reply that is not addressed to the public', () => {
  for (const [kind, audience] of Object.entries(PRIVATE)) {
    it(`${kind}: is not shown, queued, announced or written under content/`, async () => {
      const box = await site('show');
      const said = note(ADA, 1, 'Between us.', audience);
      await deliver(box, ADA, activity(ADA, 'Create', said, audience));

      assert.ok(!(await served(box)).includes('Between us.'));
      assert.deepEqual(comments(box), []);
      assert.deepEqual(logged(box, noteId(ADA, 1)), []);
      assert.deepEqual(box.provider.sent, []);
      assert.ok(!(await published(box)).includes('Between us.'));
    });
  }

  it('is not queued when its sender is a stranger', async () => {
    const box = await site('hold');
    const said = note(EVE, 1, 'Between us.', PRIVATE.direct);
    await deliver(box, EVE, activity(EVE, 'Create', said, PRIVATE.direct));
    assert.deepEqual(comments(box), []);
  });
});

describe('a direct message that answers nothing', () => {
  it('is not written under content/', async () => {
    const box = await site();
    const said = note(EVE, 1, 'A private message.', { ...PRIVATE.direct, inReplyTo: undefined });
    await deliver(box, EVE, activity(EVE, 'Create', said, PRIVATE.direct));
    assert.ok(!(await published(box)).includes('A private message.'));
  });
});

describe('a reply that is addressed to the public', () => {
  const PUBLIC_AUDIENCES = {
    'unlisted, public in cc': { to: [`${ADA.id}/followers`], cc: [PUBLIC] },
    'as:Public': { to: 'as:Public' },
    'the bare word Public': { to: ['Public'] },
    'an object that names it': { to: { id: PUBLIC } },
  };
  for (const [kind, audience] of Object.entries(PUBLIC_AUDIENCES)) {
    it(`${kind}: is shown`, async () => {
      const box = await site('show');
      const said = note(ADA, 1, 'For everybody.', audience);
      await deliver(box, ADA, activity(ADA, 'Create', said, { to: undefined }));
      assert.ok((await page(box)).includes('For everybody.'));
      assert.ok((await page(await restart(box))).includes('For everybody.'), 'after a restart');
    });
  }

  it('is shown when only the activity says so', async () => {
    const box = await site('show');
    const said = note(ADA, 1, 'For everybody.', { to: undefined });
    await deliver(box, ADA, activity(ADA, 'Create', said, { to: [PUBLIC] }));
    assert.ok((await page(box)).includes('For everybody.'));
  });
});

describe('a quote that is not addressed to the public', () => {
  const audience = PRIVATE['followers-only'];

  it('is approved for the other server, and its words stay out of the site', async () => {
    const box = await site('show');
    const said = note(EVE, 1, 'Quoting this.', {
      ...audience,
      inReplyTo: undefined,
      quote: POST,
    });
    await requestQuote(box, EVE, 1, said);
    await quote(box, EVE, 1, 'Quoting this.', audience);

    assert.equal(posted.at(-1)?.type, 'Accept');
    assert.equal(readQuoteAuthorizations(box.contentDir, 'blog').length, 1);
    const html = await served(box);
    assert.ok(!html.includes('Quoting this.'));
    assert.ok(!html.includes(noteId(EVE, 1)));
    assert.ok(!(await published(box)).includes('Quoting this.'));
    assert.ok(
      !(await readFile(path.join(box.dataDir, 'notification-log.json'), 'utf8')).includes(
        'Quoting this.',
      ),
    );
  });

  it('control: a public quote is shown', async () => {
    const box = await site('show');
    await requestQuote(box, EVE, 1);
    await quote(box, EVE, 1, 'Quoting this.');
    assert.ok((await get(box, '/comments/feed/')).includes('Quoting this.'));
  });
});

describe('activities that say nothing about the public', () => {
  it('are logged and count as before', async () => {
    const box = await site('show');
    await follow(box, ADA);
    const bare = { to: undefined };
    await deliver(box, ADA, activity(ADA, 'Like', POST, bare));
    assert.match(await page(box), /1 like|Likes <span class="reaction-count">1</);
    await reply(box, ADA, 1, 'Taken back.');
    await deliver(
      box,
      ADA,
      activity(ADA, 'Delete', { id: noteId(ADA, 1), type: 'Tombstone' }, bare),
    );
    assert.ok(!(await page(box)).includes('Taken back.'));
    const follows = { id: `${ADA.id}/activities/f`, type: 'Follow', actor: ADA.id, object: ACTOR };
    await deliver(box, ADA, activity(ADA, 'Undo', follows, bare));
    assert.equal(box.cms.admin.countFollowers(), 0);
    assert.deepEqual(
      box.cms.admin
        .listInboxActivities()
        .map((row) => row.activityType)
        .sort(),
      ['Create', 'Delete', 'Follow', 'Like', 'Undo'],
    );
  });
});

describe('a reply whose audience changes', () => {
  const edited = (n: number, text: string, extra: Record<string, unknown>) =>
    activity(
      ADA,
      'Update',
      note(ADA, n, text, { ...extra, updated: '2026-09-20T11:30:00Z' }),
      extra,
    );

  it('leaves the page and the content directory when its author makes it private', async () => {
    const box = await site('show');
    await reply(box, ADA, 1, 'Public at first.');
    await deliver(box, ADA, edited(1, 'Now between us.', PRIVATE.direct));

    for (const words of ['Public at first.', 'Now between us.']) {
      assert.ok(!(await served(box)).includes(words), words);
      assert.ok(!(await published(box)).includes(words), words);
    }
    assert.ok(!(await page(await restart(box))).includes('Public at first.'), 'after a restart');
  });

  for (const approved of [false, true]) {
    it(`leaves the ${approved ? 'page once approved' : 'queue'} when its author makes it private`, async () => {
      const box = await site('hold');
      await reply(box, ADA, 1, 'Public at first.');
      if (approved) await moderate(box, 'approve', noteId(ADA, 1));
      await deliver(box, ADA, edited(1, 'Now between us.', PRIVATE.direct));
      assert.deepEqual(comments(box), []);
      assert.ok(!(await published(box)).includes('Public at first.'));
    });
  }

  it('is not taken off by somebody else', async () => {
    const box = await site('show');
    await reply(box, ADA, 1, 'Public words.');
    const forged = note(ADA, 1, 'Forged.', PRIVATE.direct);
    await deliver(box, EVE, activity(EVE, 'Update', forged, PRIVATE.direct));
    assert.ok((await page(box)).includes('Public words.'));
  });

  it('stays off the site when a private one is made public by an edit alone', async () => {
    const box = await site('show');
    await deliver(
      box,
      ADA,
      activity(ADA, 'Create', note(ADA, 1, 'Private.', PRIVATE.direct), PRIVATE.direct),
    );
    await deliver(box, ADA, edited(1, 'Now for everybody.', { to: [PUBLIC] }));
    assert.ok(!(await served(box)).includes('Now for everybody.'));

    await reply(box, ADA, 1, 'Now for everybody.');
    assert.ok((await page(box)).includes('Now for everybody.'), 'until its server sends it');
  });
});

describe('a log from before the site read who an activity is addressed to', () => {
  it('keeps its private lines, and nothing shows or counts them', async () => {
    const first = await site('show');
    const create = (n: number, text: string, audience: Record<string, unknown>) => ({
      ...activity(EVE, 'Create', note(EVE, n, text, audience), audience),
      actor: EVE.id,
    });
    const box = await withLog(first, [
      create(1, 'Between us.', PRIVATE.direct),
      create(2, 'For everybody.', { to: [PUBLIC] }),
      {
        id: `${EVE.id}/quote_requests/1`,
        type: 'QuoteRequest',
        actor: EVE.id,
        object: POST,
        instrument: note(EVE, 3, 'Quoted between us.', PRIVATE.direct),
      },
    ]);

    const html = await served(box);
    assert.ok(html.includes('For everybody.'), 'control');
    assert.ok(!html.includes('Between us.'));
    const { admin } = box.cms;
    assert.equal(admin.listReplies().length, 1);
    assert.equal(admin.listRepliesTo(POST).length, 1);
    assert.equal(admin.countInteractionsSince('2026-09-01T00:00:00Z')[0]?.count, 1);
    const held = admin.searchInboxActivities({}).items;
    assert.deepEqual(held.map((row) => row.activityType).sort(), ['Create', 'QuoteRequest']);
    assert.ok(!held.some((row) => row.json.includes('between us.')));

    await reply(box, ADA, 1, 'One more.');
    assert.ok((await published(box)).includes('Between us.'), 'the old line is not rewritten');
  });

  it('drops a comment the site made from a private line, whatever its status', async () => {
    const first = await site('hold');
    await reply(first, EVE, 1, 'Waited between us.');
    await reply(first, EVE, 2, 'Approved between us.');
    await reply(first, EVE, 3, 'For everybody.');
    await moderate(first, 'approve', noteId(EVE, 2));
    await moderate(first, 'approve', noteId(EVE, 3));
    const box = await restart(first, async () => {
      const file = inboxFile(first.contentDir, '2026-09-20T11:00:00.000Z');
      const lines = (await readFile(file, 'utf8')).trimEnd().split('\n');
      const older = lines.map((line) =>
        line.includes('For everybody.') ? line : line.replaceAll('as:Public', ACTOR),
      );
      await writeFile(file, `${older.join('\n')}\n`);
    });
    await serve(box);
    assert.deepEqual(
      comments(box).map(({ origin }) => origin),
      [noteId(EVE, 3)],
    );
    assert.ok(!(await served(box)).includes('between us.'));
  });
});
