import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createRequestLimit } from '../web/throttle.ts';
import { createInboxLimit } from './inbox-limit.ts';

function limit(perHost: number, perDomain: number) {
  const now = () => new Date('2026-09-20T12:00:00Z');
  const counter = (requests: number) => createRequestLimit({ requests, windowSeconds: 600, now });
  return createInboxLimit(counter(perHost), counter(perDomain));
}

describe('the limit on what a server delivers', () => {
  it('counts a host whatever the port', () => {
    const inbox = limit(1, 100);
    assert.equal(inbox.take(new URL('https://remote.example/users/ada')), undefined);
    assert.equal(inbox.take(new URL('https://remote.example:8443/users/ada')), 600);
  });

  it('counts the hosts under one domain together as well', () => {
    const inbox = limit(100, 3);
    const waits = ['a', 'b', 'c', 'd'].map((name) =>
      inbox.take(new URL(`https://${name}.remote.example/users/ada`)),
    );
    assert.deepEqual(waits, [undefined, undefined, undefined, 600]);
    assert.equal(inbox.take(new URL('https://a.other.test/users/ada')), undefined);
  });
});
