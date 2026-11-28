import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { copyChanges, syndicationListAfter } from './syndication-copies.ts';

const NEWS = 'https://news.example/';
const OLD_COPY = 'https://news.example/copies/1';
const BY_HAND = 'https://elsewhere.example/by-hand';

describe('copies of a post nobody can read', () => {
  it('drops the copy its target made and keeps the one listed by hand', () => {
    const changes = copyChanges({
      targetsAnyVersionSelected: new Set([NEWS]),
      targetsTheReadableVersionSelects: new Set(),
      copyEachTargetMadeBefore: new Map([[NEWS, OLD_COPY]]),
      answers: [{ target: NEWS }],
      permalinkMoved: false,
    });

    assert.deepEqual([...changes.copyByTarget], [[NEWS, null]]);
    assert.deepEqual(syndicationListAfter([BY_HAND, OLD_COPY], changes), [BY_HAND]);
  });
});
