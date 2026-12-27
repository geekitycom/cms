/** Which quotes of a post the site approves, and which request an `Undo` may name. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';

import {
  ADA,
  AS,
  BASE,
  MAL,
  POST,
  activity,
  addPost,
  answers,
  deliver,
  note,
  noteId,
  page,
  postFile,
  posted,
  quote,
  requestQuote,
  requested,
  restart,
  send,
  serve,
  site,
  useSignedInbox,
  web,
} from './__testing__/signed-inbox.ts';
import type { Peer, Site } from './__testing__/signed-inbox.ts';
import { readAllQuoteAuthorizations } from './quotes.ts';
import { appendInboxActivity, FEDERATION_DATA_DIRECTORY } from './records.ts';

useSignedInbox();

const QUOTE = noteId(ADA, 1);
const NAMES_QUOTE = [AS, { quote: { '@id': 'https://w3id.org/fep/044f#quote', '@type': '@id' } }];

function quoting(about: string | undefined): Record<string, unknown> {
  return note(ADA, 1, 'Ada quotes this.', { inReplyTo: undefined, quote: about });
}

function serveQuote(about: string | undefined = POST): void {
  web[QUOTE] = { '@context': NAMES_QUOTE, ...quoting(about) };
}

afterEach(() => {
  delete web[QUOTE];
});

const requestId = (from: Peer, n: number) => `${from.id}/quote_requests/${String(n)}`;

async function ask(
  box: Site,
  from: Peer,
  n = 1,
  instrument: unknown = QUOTE,
  about = POST,
): Promise<void> {
  await requestQuote(box, from, n, instrument, about);
}

function approved(box: Site): string[] {
  return readAllQuoteAuthorizations(box.contentDir).map(({ actor }) => actor);
}

describe('a request to quote a post', () => {
  it('is approved for the quote’s author, and ends with their Delete', async () => {
    serveQuote();
    const box = await site('show');
    await ask(box, ADA);
    await quote(box, ADA, 1, 'Ada quotes this.');
    assert.deepEqual(approved(box), [ADA.id]);
    assert.match(await page(box), /Ada quotes this\./);

    await deliver(box, ADA, activity(ADA, 'Delete', QUOTE));
    assert.deepEqual(approved(box), []);
  });

  for (const property of ['quoteUri', 'quoteUrl', '_misskey_quote']) {
    it(`is approved when the note names the post as ${property}`, async () => {
      const terms = {
        quoteUri: 'http://fedibird.com/ns#quoteUri',
        quoteUrl: 'as:quoteUrl',
        _misskey_quote: 'https://misskey-hub.net/ns#_misskey_quote',
      };
      web[QUOTE] = { '@context': [AS, terms], ...quoting(undefined), [property]: POST };
      const box = await site('show');
      await ask(box, ADA);
      assert.deepEqual(approved(box), [ADA.id]);
    });
  }

  it('is refused for another account of the author’s server', async () => {
    serveQuote();
    const box = await site('show');
    await ask(box, MAL);
    assert.deepEqual(approved(box), []);
    assert.deepEqual(
      posted.map(({ type }) => type),
      ['Reject'],
    );
  });

  it('is refused for another account that sends the quote along', async () => {
    const box = await site('show');
    await ask(box, MAL, 1, quoting(POST));
    assert.deepEqual(approved(box), []);
  });

  for (const [what, about] of [
    ['another post', `${BASE}/2026/09/another-post/`],
    ['nothing', undefined],
  ] as const) {
    it(`is refused when the note quotes ${what}`, async () => {
      web[QUOTE] = { '@context': NAMES_QUOTE, ...quoting(about) };
      const box = await site('show');
      await ask(box, ADA);
      assert.deepEqual(approved(box), []);
    });
  }

  it('is approved for the author when another account has an approval of the same quote', async () => {
    serveQuote();
    const box = await site('show');
    web[QUOTE] = { ...(web[QUOTE] as object), attributedTo: MAL.id };
    await ask(box, MAL);
    assert.deepEqual(approved(box), [MAL.id]);
    serveQuote();

    await ask(box, ADA);
    await quote(box, ADA, 1, 'Ada quotes this.');
    assert.match(await page(box), /Ada quotes this\./);
    await deliver(box, ADA, activity(ADA, 'Delete', QUOTE));
    assert.deepEqual(approved(box), [MAL.id]);
  });

  it('is approved when it is tried again, once a note that could not be read can be', async () => {
    const box = await site('show');
    answers.set(QUOTE, () => new Response('Busy.', { status: 503 }));
    const request = {
      '@context': [AS, { QuoteRequest: 'https://w3id.org/fep/044f#QuoteRequest' }],
      id: requestId(ADA, 1),
      type: 'QuoteRequest',
      object: POST,
      instrument: QUOTE,
    };
    assert.equal(await send(box, ADA, request), 500);
    assert.deepEqual(approved(box), []);

    answers.clear();
    serveQuote();
    await deliver(box, ADA, request);
    assert.deepEqual(approved(box), [ADA.id]);
  });

  /** The inbox's status and the site's replies for a request whose note answers `status`. */
  async function answerTo(status: number): Promise<[number, unknown[]]> {
    const box = await site('show');
    answers.set(QUOTE, () => new Response('No.', { status }));
    const answered = await send(box, ADA, {
      '@context': [AS, { QuoteRequest: 'https://w3id.org/fep/044f#QuoteRequest' }],
      id: requestId(ADA, 1),
      type: 'QuoteRequest',
      object: POST,
      instrument: QUOTE,
    });
    assert.deepEqual(approved(box), []);
    return [answered, posted.map(({ type }) => type)];
  }

  for (const status of [403, 410]) {
    it(`is refused when the note’s server answers ${String(status)}`, async () => {
      assert.deepEqual(await answerTo(status), [202, ['Reject']]);
    });
  }

  for (const status of [401, 404, 429, 503]) {
    it(`gets no answer and is tried again when the note’s server answers ${String(status)}`, async () => {
      assert.deepEqual(await answerTo(status), [500, []]);
    });
  }

  it('reads no note for a request it refuses anyway', async () => {
    serveQuote();
    const box = await site('show');
    requested.length = 0;
    await deliver(box, ADA, {
      '@context': [AS, { QuoteRequest: 'https://w3id.org/fep/044f#QuoteRequest' }],
      id: requestId(ADA, 1),
      type: 'QuoteRequest',
      object: `${BASE}/2026/09/never-written/`,
      instrument: QUOTE,
    });
    assert.ok(!requested.includes(QUOTE));
  });
});

describe('an Undo of a repeated request for one quote', () => {
  for (const n of [1, 2]) {
    it(`ends the approval when it names request ${String(n)}`, async () => {
      serveQuote();
      const box = await site('show');
      await ask(box, ADA, 1);
      await ask(box, ADA, 2);
      assert.deepEqual(approved(box), [ADA.id]);
      await deliver(box, ADA, activity(ADA, 'Undo', requestId(ADA, n)));
      assert.deepEqual(approved(box), []);
    });
  }

  it('leaves the approval of the same note’s quote of another post', async () => {
    const first = await site('show');
    await addPost(
      first.contentDir,
      '2026-09-19-second.md',
      postFile('Second post', '/2026/09/second-post/'),
    );
    const box = await restart(first);
    const second = `${BASE}/2026/09/second-post/`;
    const posts = () => readAllQuoteAuthorizations(box.contentDir).map(({ post }) => post);
    await ask(box, ADA, 1, quoting(POST));
    await ask(box, ADA, 2, quoting(second), second);
    assert.deepEqual(posts(), [POST, second]);

    await deliver(box, ADA, activity(ADA, 'Undo', requestId(ADA, 1)));
    assert.deepEqual(posts(), [second]);
  });

  it('ends the approval when that request named the post by an id it had before', async () => {
    serveQuote();
    const first = await site('show');
    const box = await restart(first, async () => {
      const directory = path.join(first.contentDir, FEDERATION_DATA_DIRECTORY);
      await mkdir(directory, { recursive: true });
      const ids = { deleted: [POST], reissued: { [POST]: [`${POST}?v=2`] } };
      await writeFile(path.join(directory, 'objectIds.json'), JSON.stringify(ids));
    });
    await ask(box, ADA, 1, QUOTE, `${POST}?v=2`);
    await ask(box, ADA, 2, QUOTE, POST);
    const held = readAllQuoteAuthorizations(box.contentDir).map(({ post }) => post);
    assert.deepEqual(held, [`${POST}?v=2`]);

    await deliver(box, ADA, activity(ADA, 'Undo', requestId(ADA, 2)));
    assert.deepEqual(approved(box), []);
  });

  it('leaves the approval when it is of a like, and a request without an id is logged', async () => {
    serveQuote();
    const box = await site('show');
    await ask(box, ADA, 1);
    await deliver(box, ADA, {
      '@context': [AS, { QuoteRequest: 'https://w3id.org/fep/044f#QuoteRequest' }],
      type: 'QuoteRequest',
      object: POST,
      instrument: QUOTE,
    });
    await deliver(box, ADA, activity(ADA, 'Undo', { type: 'Like', actor: ADA.id, object: POST }));
    await deliver(box, ADA, activity(ADA, 'Undo', `${ADA.id}/likes/1`));
    assert.deepEqual(approved(box), [ADA.id]);
  });

  it('changes nothing when another account sent it', async () => {
    serveQuote();
    const box = await site('show');
    await ask(box, ADA, 1);
    await ask(box, ADA, 2);
    await deliver(box, MAL, activity(MAL, 'Undo', requestId(ADA, 2)));
    assert.deepEqual(approved(box), [ADA.id]);
  });

  it('leaves the approval of a later request when it arrives a second time', async () => {
    serveQuote();
    const box = await site('show');
    await ask(box, ADA, 1);
    const undo = activity(ADA, 'Undo', requestId(ADA, 1));
    await deliver(box, ADA, undo);
    box.clock.at = new Date(box.clock.at.getTime() + 60_000);
    await ask(box, ADA, 2);
    await deliver(box, ADA, undo);
    assert.deepEqual(approved(box), [ADA.id]);
  });

  it('ends the approval at the next start when the site stopped after logging it', async () => {
    serveQuote();
    const first = await site('show');
    await ask(first, ADA, 1);
    await ask(first, ADA, 2);
    first.clock.at = new Date(first.clock.at.getTime() + 60_000);
    await appendInboxActivity(
      { admin: first.cms.admin, contentDir: first.contentDir, dataDir: first.dataDir },
      JSON.stringify({ actor: ADA.id, ...activity(ADA, 'Undo', requestId(ADA, 2)) }),
    );
    assert.deepEqual(approved(first), [ADA.id]);

    const box = await restart(first);
    await serve(box);
    assert.deepEqual(approved(box), []);
  });
});
