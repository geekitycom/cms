import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { autosaveCopies } from '../autosave/index.ts';
import { addComment, commentEmailsFile, commentsFile } from '../comments/records.ts';
import type { DocumentChange } from '../content/sync.ts';
import { keptProperties } from '../content/kept-properties.ts';
import { locationOf } from '../content/location.ts';
import { postLocations } from '../content/locations.ts';
import { releasePermalink } from '../content/write.ts';
import { COMMENT_FIELDS } from '../comments/submission.ts';
import { COMMENT_POST_PATH } from '../comments/form.ts';
import type { Cms, GeekityConfig } from '../index.ts';
import { rebuildContentIndex } from './tools.ts';
import { csrfField, resolvePublic, sandbox, signedIn } from './__testing__/harness.ts';
import type { Browser } from './__testing__/harness.ts';

const box = sandbox();
after(() => box.cleanup());

const OLD_POST = '_trash/posts/2026-01-01-old.md';
const OLD_URL = '/2026/01/old/';

function post(title: string, permalink = OLD_URL, extra = ''): string {
  return `---\ntitle: ${title}\ndate: 2026-01-01T09:00:00Z\npermalink: ${permalink}\n${extra}---\n\nBody of ${title}.\n`;
}

function page(title: string, permalink: string): string {
  return `---\ntitle: ${title}\npermalink: ${permalink}\n---\n\nBody of ${title}.\n`;
}

async function write(contentDir: string, relative: string, source: string): Promise<void> {
  const file = path.join(contentDir, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, source);
}

interface Site {
  cms: Cms;
  agent: Browser;
  contentDir: string;
  dataDir: string;
}

async function site(files: Record<string, string>, config: GeekityConfig = {}): Promise<Site> {
  const contentDir = await box.dir('geekity-trash-delete-');
  for (const [relative, source] of Object.entries(files)) await write(contentDir, relative, source);
  const cms = await box.site({ contentDir, ...config });
  return { cms, agent: await signedIn(cms), contentDir, dataDir: cms.config.dataDir };
}

function decoded(html: string): string {
  return html.replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&#39;', "'");
}

function itemsIn(html: string): string[] {
  return [...html.matchAll(/name="item" value="([^"]*)"/g)].map(([, item]) => item ?? '');
}

function linkNamed(html: string, label: string): string {
  const href = new RegExp(`href="([^"]*)">${label}</a>`).exec(html)?.[1];
  assert.ok(href !== undefined, `there is a link "${label}"`);
  return decoded(href);
}

async function shown(agent: Browser, url: string): Promise<string> {
  const response = await agent.get(url);
  assert.equal(response.status, 200, url);
  return decoded(await response.text());
}

function confirmUrl(section: string, file?: string): string {
  const query = file === undefined ? '' : `?${new URLSearchParams({ path: file }).toString()}`;
  return `/admin/${section}/trash/delete${query}`;
}

async function confirm(
  agent: Browser,
  section: string,
  html: string,
  extra: [string, string][] = [],
): Promise<{ location: string | null; notices: string }> {
  const response = await agent.post(confirmUrl(section), [
    ['csrf_token', csrfField(html) ?? ''],
    ...itemsIn(html).map((item): [string, string] => ['item', item]),
    ...extra,
  ]);
  assert.equal(response.status, 303);
  const location = response.headers.get('location');
  return { location, notices: await shown(agent, `/admin/${section}?status=trash`) };
}

const COMMENT = {
  source: 'comment',
  kind: 'reply',
  status: 'approved',
  author: { name: 'bea', url: null, email: null, avatar: null },
  content: { markdown: 'Hi', html: '<p>Hi</p>' },
  submitted: '2026-01-02T00:00:00Z',
  addressHash: null,
  inReplyTo: null,
  url: null,
  notify: true,
} as const;

async function comment(where: Site, permalink: string, name: string): Promise<void> {
  await addComment(
    { admin: where.cms.admin, contentDir: where.contentDir, dataDir: where.dataDir },
    {
      ...COMMENT,
      permalink,
      author: { name, url: null, email: `${name}@example.com`, avatar: null },
    },
  );
}

async function trash({ agent }: Site, slug: string): Promise<void> {
  const token = csrfField(await shown(agent, '/admin/posts/new')) ?? '';
  const response = await agent.post(`/admin/posts/${slug}`, { csrf_token: token, action: 'trash' });
  assert.equal(response.status, 303);
}

/** A promise a test settles, for something that has to wait while the test acts. */
function gate(): { reached: Promise<void>; pass: () => Promise<void>; open: () => void } {
  let reach = (): void => undefined;
  let open = (): void => undefined;
  const reached = new Promise<void>((resolve) => (reach = resolve));
  const opened = new Promise<void>((resolve) => (open = resolve));
  return {
    reached,
    pass: () => {
      reach();
      return opened;
    },
    open: () => {
      open();
    },
  };
}

const PUBLIC = { baseUrl: 'https://blog.example', hostLookup: resolvePublic };

const LIVE_POST = 'posts/2026-01-01-old.md';

const has = (where: Site, relative: string) => existsSync(path.join(where.contentDir, relative));

describe('deleting one trashed document', () => {
  const KINDS = [
    { section: 'posts', slug: 'old', file: OLD_POST, source: post('Old thing'), url: OLD_URL },
    {
      section: 'pages',
      slug: 'old',
      file: '_trash/pages/old.md',
      source: page('Old thing', '/old/'),
      url: '/old/',
    },
    {
      section: 'wiki',
      slug: 'old',
      file: '_trash/wiki/old.md',
      source: '---\ntitle: Old thing\n---\n\nBody.\n',
      url: '/wiki/old/',
    },
  ];
  for (const { section, slug, file, source, url } of KINDS) {
    it(`asks first, then deletes the file, from the list and the editor of ${section}`, async () => {
      const where = await site({ [file]: source });
      const { agent, cms } = where;
      assert.equal((await cms.app.request(url)).status, 410);

      const editor = await shown(
        agent,
        `/admin/${section}/${slug}?${new URLSearchParams({ path: file }).toString()}`,
      );
      assert.equal(linkNamed(editor, 'Delete permanently'), confirmUrl(section, file));

      const list = await shown(agent, `/admin/${section}?status=trash`);
      const html = await shown(agent, linkNamed(list, 'Delete permanently'));
      assert.match(html, /<h1[^>]*>Delete permanently: Old thing<\/h1>/);
      assert.match(html, /cannot be restored/);
      assert.ok(has(where, file), 'the confirmation deletes nothing');

      const { location, notices } = await confirm(agent, section, html);
      assert.equal(location, `/admin/${section}?status=trash`);
      assert.match(notices, /Deleted permanently: Old thing/);
      assert.ok(!has(where, file));
      assert.equal(cms.store.getByPath(file), undefined);
      assert.equal((await cms.app.request(url)).status, 404);
    });
  }

  it('offers neither delete outside the trash', async () => {
    const { agent } = await site({ 'posts/2026-01-01-live.md': post('Live', '/live/') });

    for (const url of ['/admin/posts', '/admin/posts?status=trash', '/admin/posts/live']) {
      assert.doesNotMatch(await shown(agent, url), /Delete permanently|Empty trash/, url);
    }
    const live = await agent.get(confirmUrl('posts', 'posts/2026-01-01-live.md'));
    assert.equal(live.status, 404);
  });

  it('deletes the data kept for the document, and no upload', async () => {
    const where = await site({
      [OLD_POST]: post('Old', OLD_URL, 'image: /uploads/2026/01/cat.png\n'),
      'uploads/2026/01/cat.png': 'cat',
    });
    const { cms, agent, dataDir, contentDir } = where;
    await comment(where, OLD_URL, 'bea');
    await comment(where, OLD_URL, 'cy');
    await comment(where, '/elsewhere/', 'dee');
    await postLocations(dataDir).set(OLD_URL, locationOf({ geo: { latitude: 1, longitude: 2 } }));
    await keptProperties(dataDir).set(OLD_URL, { mood: ['odd'] });
    const sent = { target: 'https://a.example/', endpoint: null, status: 'none', error: null };
    for (const permalink of [OLD_URL, '/2025/01/old/']) {
      const source = new URL(permalink, cms.config.baseUrl).href;
      cms.admin.recordSentWebmention({ ...sent, status: 'none', slug: 'old', source });
      sent.target = 'https://b.example/';
    }
    const autosaved = {
      type: 'post',
      path: OLD_POST,
      hash: '',
      fields: {},
      savedAt: '2026-01-03T00:00:00Z',
    } as const;
    for (const user of [1, 2]) autosaveCopies(dataDir).save(user, OLD_POST, autosaved);

    const html = await shown(agent, confirmUrl('posts', OLD_POST));
    assert.match(html, /2 comments and webmentions are deleted too/);
    assert.match(html, /Uploaded files stay in the media library/);
    await confirm(agent, 'posts', html);

    assert.ok(!existsSync(commentsFile(contentDir, OLD_URL)));
    assert.ok(!existsSync(commentEmailsFile(dataDir, OLD_URL)));
    assert.deepEqual(cms.admin.listCommentsFor(OLD_URL), []);
    assert.equal(cms.admin.listCommentsFor('/elsewhere/').length, 1);
    assert.equal(postLocations(dataDir).read(OLD_URL), undefined);
    assert.equal(keptProperties(dataDir).read(OLD_URL), undefined);
    assert.deepEqual(
      cms.admin.listSentWebmentions('old').map(({ source }) => new URL(source).pathname),
      ['/2025/01/old/'],
      'another post with the slug keeps its own',
    );
    for (const user of [1, 2]) assert.deepEqual(autosaveCopies(dataDir).list(user), []);
    assert.ok(has(where, 'uploads/2026/01/cat.png'));
  });

  for (const [holder, file] of [
    ['a live document', 'pages/new.md'],
    ['another trashed document', '_trash/pages/new.md'],
  ] as const) {
    it(`keeps what is stored for a permalink ${holder} has too`, async () => {
      const where = await site({ [OLD_POST]: post('Old'), [file]: page('New', OLD_URL) });
      await comment(where, OLD_URL, 'bea');
      await postLocations(where.dataDir).set(
        OLD_URL,
        locationOf({ geo: { latitude: 1, longitude: 2 } }),
      );
      await keptProperties(where.dataDir).set(OLD_URL, { mood: ['odd'] });

      const html = await shown(where.agent, confirmUrl('posts', OLD_POST));
      assert.match(html, /Another document has, or used to have, the same URL as this one/);
      assert.doesNotMatch(html, /deleted too/);
      await confirm(where.agent, 'posts', html);

      assert.ok(!has(where, OLD_POST));
      assert.ok(has(where, file));
      assert.equal(where.cms.admin.listCommentsFor(OLD_URL).length, 1);
      assert.ok(existsSync(commentsFile(where.contentDir, OLD_URL)));
      assert.ok(existsSync(commentEmailsFile(where.dataDir, OLD_URL)));
      assert.ok(postLocations(where.dataDir).read(OLD_URL) !== undefined);
      assert.ok(keptProperties(where.dataDir).read(OLD_URL) !== undefined);
    });
  }

  it('leaves a document restored after the confirmation was shown', async () => {
    const where = await site({ [OLD_POST]: post('Old') });
    await comment(where, OLD_URL, 'bea');
    const html = await shown(where.agent, confirmUrl('posts', OLD_POST));
    const restored = await where.agent.post(
      `/admin/posts/old?${new URLSearchParams({ path: OLD_POST }).toString()}`,
      { csrf_token: csrfField(html) ?? '', action: 'restore' },
    );
    assert.equal(restored.status, 303);

    const { notices } = await confirm(where.agent, 'posts', html);

    assert.match(notices, /“_trash\/posts\/2026-01-01-old.md” is no longer in the trash\./);
    assert.ok(has(where, 'posts/2026-01-01-old.md'));
    assert.equal((await where.cms.app.request(OLD_URL)).status, 200);
    assert.equal(where.cms.admin.listCommentsFor(OLD_URL).length, 1);
  });

  it('leaves a file moved out of the trash on disk, which the index has not seen', async () => {
    const where = await site({ [OLD_POST]: post('Old') });
    const html = await shown(where.agent, confirmUrl('posts', OLD_POST));
    await mkdir(path.join(where.contentDir, 'posts'), { recursive: true });
    await rename(
      path.join(where.contentDir, OLD_POST),
      path.join(where.contentDir, 'posts', 'old.md'),
    );

    const { notices } = await confirm(where.agent, 'posts', html);

    assert.match(notices, /no longer in the trash/);
    assert.ok(has(where, 'posts/old.md'));
  });

  it('leaves a file edited or replaced after the confirmation was shown', async () => {
    const where = await site({ [OLD_POST]: post('Old') });
    await comment(where, OLD_URL, 'bea');
    const html = await shown(where.agent, confirmUrl('posts', OLD_POST));
    await write(where.contentDir, OLD_POST, post('Something else'));

    const { notices } = await confirm(where.agent, 'posts', html);

    assert.match(notices, /has changed since the confirmation was shown/);
    assert.match(await readFile(path.join(where.contentDir, OLD_POST), 'utf8'), /Something else/);
    assert.equal(where.cms.admin.listCommentsFor(OLD_URL).length, 1);
  });

  it('refuses a path that is live, of another kind or outside the content', async () => {
    const files = {
      'posts/2026-01-01-live.md': post('Live', '/live/'),
      [OLD_POST]: post('Old'),
      '_trash/pages/p.md': page('P', '/p/'),
    };
    const { cms, agent, contentDir } = await site(files);
    const html = await shown(agent, confirmUrl('posts', OLD_POST));

    for (const file of ['posts/2026-01-01-live.md', '_trash/pages/p.md', '_trash/../../x.md']) {
      const hash = cms.store.getByPath(file)?.hash ?? 'none';
      const response = await agent.post(confirmUrl('posts'), {
        csrf_token: csrfField(html) ?? '',
        item: `${hash} ${file}`,
      });
      assert.equal(response.status, 303);
      assert.match(await shown(agent, '/admin/posts'), /no longer in the trash/, file);
    }
    for (const file of Object.keys(files)) assert.ok(existsSync(path.join(contentDir, file)), file);
  });

  it('needs the CSRF token and a login, and never returns off the admin', async () => {
    const where = await site({ [OLD_POST]: post('Old') });
    const html = await shown(where.agent, confirmUrl('posts', OLD_POST));
    const item = itemsIn(html)[0] ?? '';

    const forged = await where.agent.post(confirmUrl('posts'), { item });
    assert.equal(forged.status, 403);
    const anonymous = await where.cms.app.request(confirmUrl('posts', OLD_POST));
    assert.equal(anonymous.status, 302);
    assert.ok(has(where, OLD_POST));

    const { location } = await confirm(where.agent, 'posts', html, [
      ['return', 'https://evil.example/'],
    ]);
    assert.equal(location, '/admin/posts?status=trash');
  });

  it('is one deleted change to subscribers, which a later scan does not repeat', async () => {
    const { cms, agent } = await site({ [OLD_POST]: post('Old') });
    const changes: DocumentChange[] = [];
    const published: DocumentChange[] = [];
    cms.onDocumentChange((change) => changes.push(change));
    cms.onPublish((change) => published.push(change));

    await confirm(agent, 'posts', await shown(agent, confirmUrl('posts', OLD_POST)));
    await cms.sync();

    assert.deepEqual(
      changes.map(({ type, path: file, origin }) => [type, file, origin]),
      [['deleted', OLD_POST, 'admin']],
    );
    assert.deepEqual(published, []);
  });
});

describe('what a deleted document leaves behind', () => {
  it('deletes a wiki page with redirects on a site with its own wiki base', async () => {
    const file = '_trash/wiki/old.md';
    const where = await site({
      [file]: '---\ntitle: Old\nredirect_from:\n  - /wiki/old/\n---\n\nBody.\n',
      '_data/site.json': JSON.stringify({ wikiBase: 'notes' }),
    });

    const html = await shown(where.agent, confirmUrl('wiki', file));
    const { notices } = await confirm(where.agent, 'wiki', html);

    assert.match(notices, /Deleted permanently: Old/);
    assert.ok(!has(where, file));
  });

  for (const [what, extra] of [
    ['a published post', ''],
    ['a draft', 'draft: true\n'],
    ['a scheduled post', ''],
  ] as const) {
    it(`keeps the comments ${what} that moved away left at the permalink`, async () => {
      const moved = post('Moved', '/new/', `redirect_from:\n  - ${OLD_URL}\n${extra}`);
      const where = await site({
        [OLD_POST]: post('Old'),
        'posts/moved.md':
          what === 'a scheduled post' ? moved.replace('date: 2026', 'date: 2999') : moved,
      });
      await comment(where, OLD_URL, 'bea');

      const html = await shown(where.agent, confirmUrl('posts', OLD_POST));
      assert.match(html, /Another document has, or used to have, the same URL as this one/);
      await confirm(where.agent, 'posts', html);

      assert.ok(!has(where, OLD_POST));
      assert.ok(existsSync(commentsFile(where.contentDir, OLD_URL)));
    });
  }

  it('deletes and counts the comments still at an address only it used to have', async () => {
    const where = await site({
      [OLD_POST]: post('Old', '/moved/', `redirect_from:\n  - ${OLD_URL}\n  - /taken/\n`),
      'posts/taken.md': post('Taken', '/taken/'),
    });
    await comment(where, OLD_URL, 'bea');
    await comment(where, '/moved/', 'cy');
    await comment(where, '/taken/', 'dee');

    const html = await shown(where.agent, confirmUrl('posts', OLD_POST));
    assert.match(html, /2 comments and webmentions are deleted too/);
    await confirm(where.agent, 'posts', html);

    assert.ok(!existsSync(commentsFile(where.contentDir, OLD_URL)));
    assert.ok(!existsSync(commentEmailsFile(where.dataDir, OLD_URL)));
    assert.equal(where.cms.admin.listCommentsFor('/taken/').length, 1);
  });

  const MEANWHILE = {
    'deleted for good': async (where: Site) => {
      await trash(where, 'old');
      await confirm(where.agent, 'posts', await shown(where.agent, confirmUrl('posts')));
    },
    'only trashed': (where: Site) => trash(where, 'old'),
    'out of the index for a rebuild': ({ cms }: Site) => {
      cms.store.clear();
    },
    'out of the index for a new slug': ({ cms }: Site) => {
      const document = cms.store.getByPath(LIVE_POST);
      assert.ok(document !== undefined);
      releasePermalink(cms.store, document);
    },
  };
  for (const [then, meanwhile] of Object.entries(MEANWHILE)) {
    const deleted = then === 'deleted for good';

    it(`answers a comment sent before its post was ${then}`, async () => {
      const checker = gate();
      const where = await site(
        {
          [LIVE_POST]: post('Old'),
          '_data/site.json': JSON.stringify({ commentsCloseAfterDays: 0 }),
        },
        {
          ...PUBLIC,
          commentChecker: {
            check: async () => {
              await checker.pass();
              return 'ham' as const;
            },
          },
        },
      );
      const sending = where.cms.app.request(COMMENT_POST_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          [COMMENT_FIELDS.post]: OLD_URL,
          [COMMENT_FIELDS.name]: 'Bea',
          [COMMENT_FIELDS.email]: 'bea@example.com',
          [COMMENT_FIELDS.body]: 'Hi',
          [COMMENT_FIELDS.loaded]: String(Date.now() - 60_000),
        }).toString(),
      });
      await Promise.race([checker.reached, sending]);
      await meanwhile(where);
      checker.open();

      assert.equal((await sending).status, deleted ? 404 : 303);
      assert.equal(where.cms.admin.listCommentsFor(OLD_URL).length, deleted ? 0 : 1);
      assert.equal(existsSync(commentsFile(where.contentDir, OLD_URL)), !deleted);
      assert.equal(existsSync(commentEmailsFile(where.dataDir, OLD_URL)), !deleted);
    });

    it(`answers a webmention checked while its post was ${then}`, async (t) => {
      const source = gate();
      t.mock.method(globalThis, 'fetch', async () => {
        await source.pass();
        return new Response(`<p><a href="https://blog.example${OLD_URL}">x</a></p>`, {
          headers: { 'content-type': 'text/html' },
        });
      });
      const where = await site({ [LIVE_POST]: post('Old') }, PUBLIC);
      const received = await where.cms.webmentions.receive({
        source: 'https://them.example/p',
        target: `https://blog.example${OLD_URL}`,
      });
      assert.ok(!received.busy);
      await source.reached;
      await meanwhile(where);
      source.open();

      assert.equal((await received.checked)?.kind, deleted ? 'refused' : 'stored');
      assert.equal(existsSync(commentsFile(where.contentDir, OLD_URL)), !deleted);
    });
  }

  it('waits for an index rebuild, so a post not read back yet keeps its comments', async () => {
    const where = await site({ [OLD_POST]: post('Old'), [LIVE_POST]: post('New') });
    const { cms, agent, contentDir, dataDir } = where;
    await comment(where, OLD_URL, 'bea');
    const html = await shown(agent, confirmUrl('posts', OLD_POST));
    const trashed = cms.store.getByPath(OLD_POST);
    assert.ok(trashed !== undefined);

    const scan = gate();
    const rebuilding = rebuildContentIndex({
      store: cms.store,
      admin: cms.admin,
      contentDir,
      dataDir,
      rescan: async () => {
        cms.store.upsert(trashed);
        await scan.pass();
        return await cms.sync();
      },
    });
    await scan.reached;
    const deleting = confirm(agent, 'posts', html);
    for (let request = 0; request < 20; request += 1) {
      await shown(agent, '/admin/posts?status=trash');
    }
    scan.open();
    await rebuilding;
    await deleting;

    assert.ok(!has(where, OLD_POST));
    assert.equal(cms.admin.listCommentsFor(OLD_URL).length, 1);
    assert.ok(existsSync(commentsFile(contentDir, OLD_URL)));
  });

  it('leaves no comment that arrives between the cleanup and the file going', async () => {
    const where = await site({ [OLD_POST]: post('Old') });
    const { admin, store } = where.cms;
    const html = await shown(where.agent, confirmUrl('posts', OLD_POST));
    const remove = store.removeForGood.bind(store);
    store.removeForGood = (document) => {
      const late = { id: '00000000000000aa', permalink: OLD_URL };
      const comments = commentsFile(where.contentDir, OLD_URL);
      mkdirSync(path.dirname(comments), { recursive: true });
      writeFileSync(comments, JSON.stringify({ post: OLD_URL, comments: [] }));
      admin.putComment({ ...COMMENT, ...late });
      remove(document);
    };

    await confirm(where.agent, 'posts', html);

    assert.ok(!existsSync(commentsFile(where.contentDir, OLD_URL)));
    assert.deepEqual(admin.listCommentsFor(OLD_URL), []);
  });

  it('forgets a webmention whose send was in flight, without waiting for it', async (t) => {
    const target = gate();
    t.mock.method(globalThis, 'fetch', async () => {
      await target.pass();
      return new Response('<p>no endpoint</p>', { headers: { 'content-type': 'text/html' } });
    });
    const where = await site(
      { [LIVE_POST]: `${post('Old')}\n[them](https://them.example/post)\n` },
      PUBLIC,
    );
    const { cms } = where;
    await trash(where, 'old');
    await confirm(where.agent, 'posts', await shown(where.agent, confirmUrl('posts')));
    await target.reached;
    target.open();
    await cms.webmentions.settled();

    assert.deepEqual(cms.admin.listSentWebmentions('old'), []);
  });

  it('deletes every user’s copy saved while the document was live, unless one is live there now', async () => {
    const autosaved = {
      type: 'post',
      hash: '',
      fields: {},
      savedAt: '2026-01-03T00:00:00Z',
    } as const;
    for (const replaced of [false, true]) {
      const where = await site({
        [OLD_POST]: post('Old'),
        ...(replaced ? { [LIVE_POST]: post('New', '/new/') } : {}),
      });
      const copies = autosaveCopies(where.dataDir);
      for (const user of [1, 2]) copies.save(user, LIVE_POST, { ...autosaved, path: LIVE_POST });

      await confirm(where.agent, 'posts', await shown(where.agent, confirmUrl('posts', OLD_POST)));

      assert.deepEqual(
        [1, 2].map((user) => copies.list(user).length),
        replaced ? [1, 1] : [0, 0],
      );
    }
  });

  it('counts the documents, not the URLs, that another document shares', async () => {
    const where = await site({
      '_trash/posts/a.md': post('A'),
      '_trash/posts/b.md': post('B'),
      'pages/c.md': page('C', OLD_URL),
    });

    assert.match(
      await shown(where.agent, confirmUrl('posts')),
      /Another document has, or used to have, the same URL as 2 of these/,
    );
  });

  it('deletes a document once when the form names it twice, and says so again later', async () => {
    const { agent } = await site({ [OLD_POST]: post('Old') });
    const html = await shown(agent, confirmUrl('posts', OLD_POST));

    const first = await confirm(agent, 'posts', html, [['item', itemsIn(html)[0] ?? '']]);
    assert.match(first.notices, /Deleted permanently: Old/);
    assert.doesNotMatch(first.notices, /no longer in the trash/);

    const second = await confirm(agent, 'posts', html);
    assert.match(second.notices, /is no longer in the trash\./);
    assert.doesNotMatch(second.notices, /not deleted/);
  });
});

describe('emptying the trash', () => {
  it('deletes the documents the confirmation showed, of that kind only', async () => {
    const where = await site({
      '_trash/posts/a.md': post('First', '/a/'),
      '_trash/posts/b.md': post('Second', '/b/'),
      '_trash/pages/p.md': page('A page', '/p/'),
      'posts/live.md': post('Live', '/live/'),
      'posts/later.md': post('Later', '/later/'),
    });
    const { agent } = where;
    const list = await shown(agent, '/admin/posts?status=trash');
    assert.equal(linkNamed(list, 'Empty trash'), confirmUrl('posts'));
    const html = await shown(agent, confirmUrl('posts'));
    assert.match(html, /<h1[^>]*>Empty the trash: 2 posts<\/h1>/);
    assert.match(html, />Delete 2 posts permanently</);

    const trashed = await agent.post('/admin/posts/later', {
      csrf_token: csrfField(html) ?? '',
      action: 'trash',
    });
    assert.equal(trashed.status, 303);
    const { notices } = await confirm(agent, 'posts', html);

    assert.match(notices, /Deleted permanently: 2 posts/);
    assert.deepEqual(await readdir(path.join(where.contentDir, '_trash/posts')), ['later.md']);
    assert.ok(has(where, '_trash/pages/p.md'));
    assert.ok(has(where, 'posts/live.md'));
  });

  it('deletes the comments on a permalink once its last document goes', async () => {
    const where = await site({
      '_trash/posts/a.md': post('First'),
      '_trash/posts/b.md': post('Second'),
    });
    await comment(where, OLD_URL, 'bea');

    const html = await shown(where.agent, confirmUrl('posts'));
    assert.match(html, /1 comment or webmention is deleted too/);
    await confirm(where.agent, 'posts', html);

    assert.deepEqual(where.cms.admin.listCommentsFor(OLD_URL), []);
    assert.ok(!existsSync(commentsFile(where.contentDir, OLD_URL)));
  });

  it('says which documents it could not delete and deletes the rest', async () => {
    const where = await site({
      '_trash/posts/a.md': post('First', '/a/'),
      '_trash/posts/b.md': post('Second', '/b/'),
    });
    await write(
      where.contentDir,
      path.relative(where.contentDir, commentsFile(where.contentDir, '/a/')),
      'not JSON',
    );

    const { notices } = await confirm(
      where.agent,
      'posts',
      await shown(where.agent, confirmUrl('posts')),
    );

    assert.match(notices, /Deleted permanently: Second/);
    assert.match(notices, /“First” is still in the trash because deleting it failed/);
    assert.ok(!where.cms.store.isDeletedForGood('/a/'));
    assert.ok(where.cms.store.isDeletedForGood('/b/'));
    assert.ok(has(where, '_trash/posts/a.md'));
    assert.ok(!has(where, '_trash/posts/b.md'));
  });

  it('says so when there is nothing in the trash', async () => {
    const { agent } = await site({});
    const response = await agent.get(confirmUrl('posts'));
    assert.equal(response.status, 303);
    assert.match(await shown(agent, '/admin/posts?status=trash'), /The trash is empty/);
  });
});
