import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { sandbox } from '../admin/__testing__/harness.ts';
import { addUser } from '../admin/__testing__/users.ts';
import type { Cms } from '../index.ts';
import { setUserProfile } from '../site/users.ts';

const box = sandbox();
after(() => box.cleanup());

const POSTS: Record<string, string> = {
  'posts/titled.md':
    "---\ntitle: On gardens\nauthor: ada\ndate: '2026-09-03T09:00:00Z'\npermalink: /2026/09/on-gardens/\n---\n\nBody.\n",
  'posts/note.md':
    "---\nauthor: ada\ndate: '2026-09-02T09:00:00Z'\npermalink: /2026/09/note/\n---\n\nBeans climb the fence.\n",
  'posts/older.md':
    "---\ntitle: Older\nauthor: ada\ndate: '2026-08-02T09:00:00Z'\npermalink: /2026/08/older/\n---\n\nBody.\n",
};

async function site(settings: Record<string, unknown> = {}): Promise<Cms> {
  const contentDir = await box.dir('geekity-head-title-content-');
  const dataDir = await box.dir('geekity-head-title-data-');
  const files = {
    ...POSTS,
    '_data/site.json': JSON.stringify({ title: 'Engines', postsPerPage: 2, ...settings }),
  };
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(contentDir, name)), { recursive: true });
    await writeFile(path.join(contentDir, name), text, 'utf8');
  }
  const ada = addUser({ dataDir, username: 'ada', password: 'correct horse battery' });
  await setUserProfile({ dataDir, userId: ada.id, profile: { displayName: 'Ada Lovelace' } });
  return box.open({ contentDir, dataDir, baseUrl: 'https://blog.example' }, { actorKeys: ['ada'] });
}

async function head(
  cms: Cms,
  url: string,
): Promise<{ title: string; og: string; twitter: string }> {
  const response = await cms.app.request(url);
  assert.equal(response.status, 200, url);
  const html = await response.text();
  const read = (pattern: RegExp): string => pattern.exec(html)?.[1] ?? '';
  return {
    title: read(/<title>([^<]*)<\/title>/),
    og: read(/<meta property="og:title" content="([^"]*)">/),
    twitter: read(/<meta name="twitter:title" content="([^"]*)">/),
  };
}

describe('<title>', () => {
  it('follows a post or page title with the site title by default', async () => {
    const cms = await site();
    assert.equal((await head(cms, '/2026/09/on-gardens/')).title, 'On gardens &middot; Engines');
    assert.match(
      (await head(cms, '/2026/09/note/')).title,
      /^Beans climb the fence\S* &middot; Engines$/,
    );
    assert.equal((await head(cms, '/')).title, 'Engines');
  });

  it('prints a post or page title alone with pageTitlesAlone', async () => {
    const cms = await site({ pageTitlesAlone: true });
    assert.equal((await head(cms, '/2026/09/on-gardens/')).title, 'On gardens');
    assert.match((await head(cms, '/2026/09/note/')).title, /^Beans climb the fence\S*$/);
    assert.equal((await head(cms, '/')).title, 'Engines');
  });

  for (const pageTitlesAlone of [false, true]) {
    describe(`on an archive, pageTitlesAlone ${String(pageTitlesAlone)}`, () => {
      for (const [url, named] of [
        ['/2026/', 'Posts from 2026'],
        ['/2026/page/2/', 'Posts from 2026, page 2'],
        ['/2026/09/', 'Posts from September 2026'],
        ['/author/ada/', 'Posts by Ada Lovelace'],
        ['/author/ada/page/2/', 'Posts by Ada Lovelace, page 2'],
      ] as const) {
        it(`names ${url} for what it holds, with the site title`, async () => {
          const cms = await site({ pageTitlesAlone });
          const got = await head(cms, url);
          assert.equal(got.title, `${named} &middot; Engines`);
          assert.equal(got.og, named);
          assert.equal(got.twitter, named);
        });
      }

      it('keeps a tag archive title', async () => {
        const cms = await site({ pageTitlesAlone });
        await writeFile(
          path.join(cms.config.contentDir, 'posts/tagged.md'),
          "---\ntitle: Tagged\ntags: [beans]\ndate: '2026-07-02T09:00:00Z'\npermalink: /2026/07/tagged/\n---\n\nBody.\n",
          'utf8',
        );
        await cms.sync();
        assert.equal(
          (await head(cms, '/tag/beans/')).title,
          'Tagged &ldquo;beans&rdquo; &middot; Engines',
        );
      });
    });
  }
});
