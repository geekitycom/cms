import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';

import riverwomp from '../src/index.ts';
import { closeSites, headOf, page, riverSite } from './site.ts';

after(closeSites);

describe('the RiverWomp blogroll', () => {
  it('goes around the plain list, with the address of the blogroll', async () => {
    const html = await page(await riverSite(riverwomp), '/blogroll/');
    assert.match(
      html,
      /<river-blogroll opml="https:\/\/example\.com\/blogroll\.opml\?who=me&amp;all=1">\s*<ul>\s*<li><a href="https:\/\/brine\.example\/">Brine<\/a><\/li>\s*<\/ul>\s*<\/river-blogroll>/,
    );
  });

  it('loads its stylesheet and module from river.wompland.com unless another server is set', async () => {
    const head = headOf(await page(await riverSite(riverwomp), '/blogroll/'));
    assert.ok(
      head.includes(
        '<link rel="stylesheet" href="https://river.wompland.com/static/client/river.css">',
      ),
    );
    assert.ok(
      head.includes(
        '<script src="https://river.wompland.com/static/client/river-blogroll.js" type="module"></script>',
      ),
    );
  });

  it('loads them from the server the settings name', async () => {
    const head = headOf(
      await page(await riverSite(riverwomp, 'https://rivers.example.net/'), '/blogroll/'),
    );
    assert.ok(head.includes('href="https://rivers.example.net/static/client/river.css"'));
    assert.ok(head.includes('src="https://rivers.example.net/static/client/river-blogroll.js"'));
    assert.ok(!head.includes('river.wompland.com'));
  });

  it('leaves other pages, the Markdown and the Gemini page as they were', async () => {
    const cms = await riverSite(riverwomp);
    for (const pathname of ['/about/', '/blogroll/index.md', '/blogroll/index.gmi']) {
      const response = await cms.app.request(pathname);
      assert.equal(response.status, 200, pathname);
      assert.doesNotMatch(await response.text(), /river/, pathname);
    }
    assert.match(await page(cms, '/blogroll/index.md'), /\[Brine\]\(https:\/\/brine\.example\/\)/);
  });
});
