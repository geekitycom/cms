import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { sandbox } from '../admin/__testing__/harness.ts';
import type { Cms } from '../index.ts';

const box = sandbox();
after(() => box.cleanup());

const LISTINGS = ['/', '/page/2/', '/tag/notes/', '/2026/', '/search/?q=body', '/wiki/'];
const REPRESENTATIONS = ['text/html', 'text/markdown', 'text/gemini', 'application/json'];

interface SiteDirs {
  contentDir: string;
  dataDir: string;
  themesDir: string;
}

async function write(root: string, files: Record<string, string>): Promise<void> {
  for (const [relative, contents] of Object.entries(files)) {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents, 'utf8');
  }
}

function post(slug: string, day: string): string {
  return `---\ntitle: ${slug}\ndate: '2026-09-${day}T09:00:00Z'\npermalink: /${slug}/\ntags:\n  - notes\n---\n\nBody of ${slug}.\n`;
}

const footer = (words: string): Record<string, string> => ({
  'house/partials/body-end.njk': `<p>${words}</p>\n`,
});

function siteJson(settings: Record<string, unknown> = {}): Record<string, string> {
  return {
    '_data/site.json': JSON.stringify({
      title: 'A Site',
      theme: 'house',
      postsPerPage: 1,
      ...settings,
    }),
  };
}

async function siteDirs(): Promise<SiteDirs> {
  const dirs = {
    contentDir: await box.dir('geekity-validators-content-'),
    dataDir: await box.dir('geekity-validators-data-'),
    themesDir: await box.dir('geekity-validators-themes-'),
  };
  await write(dirs.contentDir, {
    ...siteJson(),
    'posts/one.md': post('one', '01'),
    'posts/two.md': post('two', '02'),
    'wiki/garden.md': '---\ntitle: Garden\n---\n\nPlants.\n',
  });
  await write(dirs.themesDir, {
    'house/theme.json': JSON.stringify({ name: 'House', kind: 'site' }),
    ...footer('First footer'),
  });
  return dirs;
}

async function ask(
  cms: Cms,
  pathname: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  return await cms.app.request(pathname, { headers });
}

async function etagOf(cms: Cms, pathname: string, accept = 'text/html'): Promise<string> {
  const response = await ask(cms, pathname, { accept });
  assert.equal(response.status, 200, `${pathname} as ${accept}`);
  const etag = response.headers.get('etag');
  assert.ok(etag !== null, `${pathname} as ${accept} has an ETag`);
  return etag;
}

describe('a listing’s validators', () => {
  it('sends the new page once the theme draws it differently', async () => {
    const dirs = await siteDirs();
    const before = await box.open(dirs);
    const held = new Map<string, string>();
    for (const pathname of LISTINGS) held.set(pathname, await etagOf(before, pathname));
    await before.close();

    await write(dirs.themesDir, footer('Second footer'));
    const restarted = await box.open(dirs);
    for (const [pathname, etag] of held) {
      const response = await ask(restarted, pathname, { 'if-none-match': etag });
      assert.equal(response.status, 200, pathname);
      assert.match(await response.text(), /Second footer/, pathname);
    }
  });

  it('revalidates while the site watches its files, and sees a template edit', async () => {
    const dirs = await siteDirs();
    const cms = await box.site({ ...dirs, watch: true });
    const etag = await etagOf(cms, '/');
    assert.equal((await ask(cms, '/', { 'if-none-match': etag })).status, 304);

    await write(dirs.themesDir, footer('Second footer'));
    const response = await ask(cms, '/', { 'if-none-match': etag });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Second footer/);
  });

  it('sends the new page once a setting changes what it draws', async () => {
    const dirs = await siteDirs();
    const cms = await box.open(dirs);
    const etag = await etagOf(cms, '/');

    await write(dirs.contentDir, siteJson({ title: 'A Renamed Site' }));
    const response = await ask(cms, '/', { 'if-none-match': etag });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /A Renamed Site/);
  });

  it('sends the new page to a client that holds only a date', async () => {
    const dirs = await siteDirs();
    const cms = await box.open(dirs);
    const later = { 'if-modified-since': new Date('2030-01-01').toUTCString() };
    for (const pathname of LISTINGS) {
      for (const accept of REPRESENTATIONS) {
        const response = await ask(cms, pathname, { accept, ...later });
        assert.equal(response.status, 200, `${pathname} as ${accept}`);
        assert.equal(response.headers.get('last-modified'), null, `${pathname} as ${accept}`);
      }
    }
  });

  it('keeps an unchanged listing’s ETag across requests and restarts', async () => {
    const dirs = await siteDirs();
    const cms = await box.open(dirs);
    const held: [pathname: string, accept: string, etag: string][] = [];
    for (const pathname of LISTINGS) {
      for (const accept of REPRESENTATIONS) {
        const etag = await etagOf(cms, pathname, accept);
        const again = await ask(cms, pathname, { accept, 'if-none-match': etag });
        assert.equal(again.status, 304, `${pathname} as ${accept} again`);
        held.push([pathname, accept, etag]);
      }
    }
    await cms.close();

    const restarted = await box.open(dirs);
    for (const [pathname, accept, etag] of held) {
      const response = await ask(restarted, pathname, { accept, 'if-none-match': etag });
      assert.equal(response.status, 304, `${pathname} as ${accept} after a restart`);
    }
  });
});
