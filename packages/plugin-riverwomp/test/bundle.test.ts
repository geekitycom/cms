import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import type { Plugin } from '@geekity/cms';

import { closeSites, page, RIVERWOMP, riverSite } from './site.ts';

let bundled: Plugin;

before(async () => {
  const bundle = new URL('../dist/bundle/index.js', import.meta.url).href;
  bundled = ((await import(bundle)) as { default: Plugin }).default;
});
after(closeSites);

describe('the bundled plugin', () => {
  it('puts the element on the blogroll page', async () => {
    assert.equal(bundled.name, RIVERWOMP);
    assert.match(await page(await riverSite(bundled), '/blogroll/'), /<river-blogroll opml="/);
  });
});
