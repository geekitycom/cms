import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { fitToLog, MAX_LOGGED_ACTIVITY_BYTES } from './activity-size.ts';

const ADA = 'https://remote.example/users/ada';
const POST = 'https://blog.example/2026/09/hello/';
const PUBLIC = 'https://www.w3.org/ns/activitystreams#Public';

function create(note: Record<string, unknown>): string {
  return JSON.stringify({
    id: `${ADA}/creates/1`,
    type: 'Create',
    actor: ADA,
    object: {
      id: `${ADA}/notes/1`,
      type: 'Article',
      attributedTo: ADA,
      inReplyTo: POST,
      url: 'https://remote.example/@ada/1',
      published: '2026-09-20T11:00:00Z',
      to: PUBLIC,
      ...note,
    },
  });
}

function fitted(json: string): { bytes: number; object: Record<string, unknown> } {
  const kept = fitToLog(json) ?? '';
  const { object } = JSON.parse(kept) as { object: Record<string, unknown> };
  return { bytes: Buffer.byteLength(kept), object };
}

describe('an activity as the log keeps it', () => {
  it('is left as it is up to the largest size', () => {
    const json = create({ content: 'é'.repeat(90_000), anything: { of: 'its own' } });
    assert.equal(fitToLog(json), json);
  });

  it('keeps a post of 100,000 characters whole without the second copy of its words', () => {
    const words = `<p>${'long '.repeat(40_000)}</p>`;
    const { bytes, object } = fitted(create({ content: words, contentMap: { en: words } }));
    assert.ok(bytes <= MAX_LOGGED_ACTIVITY_BYTES);
    assert.equal(object['content'], words);
    assert.equal(object['contentMap'], undefined);
  });

  it('cuts longer words short, and keeps what the note answers and where to read it', () => {
    for (const piece of [
      '<p>words</p>',
      '☂',
      '\u{1F600}',
      '"\\\n',
      '<a href="https://x.example/">',
    ]) {
      const { bytes, object } = fitted(create({ content: piece.repeat(200_000) }));
      assert.ok(bytes <= MAX_LOGGED_ACTIVITY_BYTES && bytes > MAX_LOGGED_ACTIVITY_BYTES * 0.8);
      const content = String(object['content']);
      assert.ok(content.endsWith('…') && Buffer.from(content).toString() === content);
      assert.ok(content.lastIndexOf('<') <= content.lastIndexOf('>'), 'no half of a tag');
      assert.deepEqual(
        [object['id'], object['inReplyTo'], object['url'], object['attributedTo'], object['to']],
        [`${ADA}/notes/1`, POST, 'https://remote.example/@ada/1', ADA, [PUBLIC]],
      );
    }
  });

  it('still names the public among very many addressees', () => {
    const others = Array.from({ length: 9000 }, (_, n) => `${ADA}/friends/${String(n)}`);
    const { object } = fitted(create({ content: 'Hi.', to: [...others, 'as:Public'] }));
    assert.equal((object['to'] as string[])[0], 'as:Public');
    assert.equal(object['content'], 'Hi.');
  });

  it('comes out the same each time', () => {
    const json = create({ content: '<p>words</p>'.repeat(50_000) });
    assert.equal(fitToLog(json), fitToLog(json));
    assert.equal(fitToLog(fitToLog(json) ?? ''), fitToLog(json));
  });

  it('keeps a large like as who liked what, and nothing whose ids alone are too large', () => {
    const like = { id: `${ADA}/likes/1`, type: 'Like', actor: ADA, object: POST };
    const kept = fitToLog(JSON.stringify({ ...like, summary: 'x'.repeat(300_000) }));
    assert.deepEqual(
      { ...JSON.parse(kept ?? ''), '@context': undefined },
      { ...like, '@context': undefined },
    );
    const id = `${ADA}/${'x'.repeat(300_000)}`;
    assert.equal(fitToLog(JSON.stringify({ ...like, id })), undefined);
  });
});
