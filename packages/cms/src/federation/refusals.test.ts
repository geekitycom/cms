import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { InboxRefusalReason } from '../plugin.ts';
import { createInboxRefusals, REFUSAL_LOG_MAX_SENDERS, REFUSAL_LOG_WINDOW_MS } from './refusals.ts';

const NOW = new Date('2026-10-19T12:00:00.000Z');
const KEY = 'https://remote.example/users/ada#main-key';
const DELETE = {
  '@context': 'https://www.w3.org/ns/activitystreams',
  id: 'https://remote.example/users/ada#delete',
  type: 'Delete',
  actor: 'https://remote.example/users/ada',
  object: 'https://remote.example/users/ada',
};

function inboxPost(headers: Record<string, string> = {}): Request {
  return new Request('https://blog.example/inbox/', {
    method: 'POST',
    headers: { date: NOW.toUTCString(), ...headers },
  });
}

function harness(start = NOW) {
  let now = start;
  const lines: string[] = [];
  const refusals = createInboxRefusals({ now: () => now, warn: (line) => lines.push(line) });
  return {
    lines,
    refusals,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
}

const invalid: InboxRefusalReason = { type: 'invalidSignature', keyId: new URL(KEY) };

describe('an inbox refusal', () => {
  it('names the inbox, the reason, the keyId and the activity', () => {
    const { lines, refusals } = harness();

    refusals.refused(inboxPost(), DELETE, {
      type: 'keyFetchError',
      keyId: new URL(KEY),
      result: { status: 410 },
    });

    assert.deepEqual(lines, [
      `Refused an inbox POST to /inbox/: key not fetchable (HTTP 410); keyId=${KEY} ` +
        'actor=https://remote.example/users/ada type=Delete id=https://remote.example/users/ada#delete',
    ]);
  });

  it('gives the error when the key fetch failed without a response', () => {
    const { lines, refusals } = harness();

    refusals.refused(inboxPost(), DELETE, {
      type: 'keyFetchError',
      keyId: new URL(KEY),
      result: { error: new TypeError('fetch failed') },
    });

    assert.match(lines[0] ?? '', /: key not fetchable \(TypeError: fetch failed\); keyId=/);
  });

  it('tells a stale Date from a signature that does not match', () => {
    const stale = new Date(NOW.getTime() - 2 * 60 * 60 * 1000).toUTCString();
    const { lines, refusals } = harness();

    refusals.refused(inboxPost({ date: stale }), DELETE, invalid);
    refusals.refused(inboxPost(), DELETE, { type: 'invalidSignature', keyId: new URL(`${KEY}2`) });

    assert.match(lines[0] ?? '', new RegExp(`: date out of range \\(Date ${stale}\\); keyId=`));
    assert.match(lines[1] ?? '', /: signature mismatch; keyId=/);
  });

  it('reads a stale RFC 9421 created time when there is no Date header', () => {
    const created = Math.floor(NOW.getTime() / 1000) + 2 * 60 * 60;
    const request = new Request('https://blog.example/inbox/', {
      method: 'POST',
      headers: { 'signature-input': `sig1=("@method" "@target-uri");created=${String(created)}` },
    });
    const { lines, refusals } = harness();

    refusals.refused(request, DELETE, invalid);

    assert.match(lines[0] ?? '', /: date out of range \(created 2026-10-19T14:00:00\.000Z\);/);
  });

  it('says when there is no signature at all', () => {
    const { lines, refusals } = harness();

    refusals.refused(
      inboxPost(),
      { type: 'Follow', actor: { id: 'https://a.example/u' } },
      {
        type: 'noSignature',
      },
    );

    assert.deepEqual(lines, [
      'Refused an inbox POST to /inbox/: no signature; keyId=none actor=https://a.example/u type=Follow id=none',
    ]);
  });
});

describe('a burst of refusals from one keyId', () => {
  it('logs the first, counts the rest, and reports the count once the window is over', () => {
    const { lines, refusals, advance } = harness();

    for (let index = 0; index < 50; index += 1) refusals.refused(inboxPost(), DELETE, invalid);
    assert.equal(lines.length, 1);

    advance(REFUSAL_LOG_WINDOW_MS);
    refusals.refused(inboxPost(), DELETE, invalid);

    assert.equal(lines.length, 3);
    assert.equal(
      lines[1],
      `Suppressed 49 more inbox refusals for keyId=${KEY} after the one logged at ${NOW.toISOString()}`,
    );
    assert.match(lines[2] ?? '', /^Refused an inbox POST/);
  });

  it('does not hold back a different keyId', () => {
    const { lines, refusals } = harness();

    refusals.refused(inboxPost(), DELETE, invalid);
    refusals.refused(inboxPost(), DELETE, { type: 'invalidSignature', keyId: new URL(`${KEY}2`) });

    assert.equal(lines.length, 2);
  });
});

describe('the values of a refused activity', () => {
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  const UNPRINTABLE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202e]/;
  const unsigned: InboxRefusalReason = { type: 'noSignature' };

  for (const field of ['id', 'type', 'actor']) {
    it(`gives one line when the ${field} has line breaks and escapes`, () => {
      const { lines, refusals } = harness();

      refusals.refused(
        inboxPost(),
        { ...DELETE, [field]: 'before\r\nafter\u001b[0m\u2028\u202eend' },
        unsigned,
      );

      assert.equal(lines.length, 1);
      assert.doesNotMatch(lines[0] ?? '', UNPRINTABLE);
      assert.match(lines[0] ?? '', new RegExp(`${field}=beforeafter\\[0mend`));
    });
  }

  it('cuts every long value', () => {
    const long = 'a'.repeat(50_000);
    const { lines, refusals } = harness();

    refusals.refused(
      new Request(`https://blog.example/${long}/inbox/`, { method: 'POST' }),
      { id: long, type: long, actor: long },
      {
        type: 'keyFetchError',
        keyId: new URL(`https://remote.example/${long}`),
        result: { error: new TypeError(`${long}\n${long}`) },
      },
    );

    assert.equal(lines.length, 1);
    assert.doesNotMatch(lines[0] ?? '', UNPRINTABLE);
    assert.ok((lines[0] ?? '').length < 2000, `${String(lines[0]?.length)} characters`);
  });

  it('gives a created time no date can hold as it was sent', () => {
    const { lines, refusals } = harness();

    refusals.refused(
      new Request('https://blog.example/inbox/', {
        method: 'POST',
        headers: { 'signature-input': 'sig1=("@method");created=99999999999999999' },
      }),
      DELETE,
      invalid,
    );

    assert.match(lines[0] ?? '', /: date out of range \(created 99999999999999999\);/);
  });
});

describe('refusals from many senders in one window', () => {
  it('logs a bounded number of lines, and counts the senders past the limit', (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: NOW });
    const lines: string[] = [];
    const refusals = createInboxRefusals({
      now: () => new Date(),
      warn: (line) => lines.push(line),
    });

    for (let index = 0; index < REFUSAL_LOG_MAX_SENDERS + 500; index += 1) {
      const actor = `https://remote.example/users/${String(index)}`;
      refusals.refused(inboxPost(), { ...DELETE, actor }, { type: 'noSignature' });
    }
    assert.equal(lines.length, REFUSAL_LOG_MAX_SENDERS + 1);
    assert.match(lines.at(-1) ?? '', /^Refused inbox POSTs from more than 1000 senders/);

    t.mock.timers.tick(REFUSAL_LOG_WINDOW_MS);
    assert.deepEqual(lines.slice(REFUSAL_LOG_MAX_SENDERS + 1), [
      `Suppressed 500 more inbox refusals for other senders after the one logged at ${NOW.toISOString()}`,
    ]);

    refusals.refused(inboxPost(), DELETE, { type: 'noSignature' });
    assert.match(lines.at(-1) ?? '', /^Refused an inbox POST/);
  });
});

describe('a window that ends with no later refusal', () => {
  it('logs each count when its own window is over', (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: NOW });
    const lines: string[] = [];
    const refusals = createInboxRefusals({
      now: () => new Date(),
      warn: (line) => lines.push(line),
    });
    const other: InboxRefusalReason = { type: 'invalidSignature', keyId: new URL(`${KEY}2`) };

    refusals.refused(inboxPost(), DELETE, invalid);
    refusals.refused(inboxPost(), DELETE, invalid);
    t.mock.timers.tick(60_000);
    refusals.refused(inboxPost(), DELETE, other);
    refusals.refused(inboxPost(), DELETE, other);
    refusals.refused(inboxPost(), DELETE, other);
    assert.equal(lines.length, 2);

    t.mock.timers.tick(REFUSAL_LOG_WINDOW_MS - 60_000);
    assert.deepEqual(lines.slice(2), [
      `Suppressed 1 more inbox refusals for keyId=${KEY} after the one logged at ${NOW.toISOString()}`,
    ]);

    t.mock.timers.tick(60_000);
    assert.match(lines[3] ?? '', /^Suppressed 2 more inbox refusals for keyId=.*main-key2 /);
    assert.equal(lines.length, 4);
  });
});
