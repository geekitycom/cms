import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { leakedSecrets, pngWithMetadata } from '../__testing__/metadata.ts';
import { readFollowerChanges } from '../federation/follower-history.ts';
import { openAdminStore } from '../store/admin-store.ts';
import type { AdminStore } from '../store/admin-store.ts';
import { addComment, commentFileName } from '../comments/records.ts';
import { resolveConfig } from '../config.ts';
import { definePlugin, HOST_API_VERSION } from '../plugin.ts';
import type { PluginComment, PluginHost, PluginSite } from '../plugin.ts';
import type { SettingsRegistry } from '../settings/types.ts';
import { createSettings } from '../site/namespace.ts';
import { sitePluginRegistry } from './site-registry.ts';
import { pluginSite } from './site.ts';

const roots: string[] = [];
const stores: AdminStore[] = [];
after(async () => {
  for (const store of stores) store.close();
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
});

async function site(
  limits: { uploadMaxBytes?: number; uploadTypes?: string[] } = {},
): Promise<{ site: PluginSite; contentDir: string; dataDir: string; admin: AdminStore }> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'geekity-plugin-site-'));
  roots.push(root);
  const config = resolveConfig(
    { contentDir: path.join(root, 'content'), dataDir: path.join(root, 'data'), ...limits },
    { env: {} },
  );
  const admin = openAdminStore({ dataDir: config.dataDir });
  stores.push(admin);
  return {
    site: pluginSite({ admin, config }),
    contentDir: config.contentDir,
    dataDir: config.dataDir,
    admin,
  };
}

describe('PluginSite.addFollower', () => {
  it('records an imported follower in the follower history', async () => {
    const { site: plugin, dataDir } = await site();

    await plugin.addFollower('ada', {
      actorId: 'https://remote.example/users/bob',
      inboxId: 'https://remote.example/users/bob/inbox',
      sharedInboxId: null,
      handle: null,
      name: null,
      iconUrl: null,
      url: null,
    });

    assert.deepEqual(
      readFollowerChanges(dataDir).map(({ username, change, count }) => [username, change, count]),
      [['ada', 'follow', 1]],
    );
  });
});

describe('PluginSite.checkUpload', () => {
  it('answers the bytes the editor would store, metadata stripped, and writes nothing', async () => {
    const { site: plugin, contentDir } = await site();
    const original = await pngWithMetadata();
    assert.notDeepEqual(leakedSecrets(original), []);

    const check = plugin.checkUpload('photo.png', original);

    assert.equal(check.accepted, true);
    assert.deepEqual(check.accepted && leakedSecrets(check.bytes), []);
    await assert.rejects(readdir(contentDir));
  });

  it('refuses a type the site does not accept, saying why', async () => {
    const { site: plugin } = await site();

    const check = plugin.checkUpload('drawing.svg', new TextEncoder().encode('<svg/>'));

    assert.equal(check.accepted, false);
    assert.match(check.accepted ? '' : check.why, /\.svg are not allowed here/);
  });

  it('refuses a file over the site’s limit for its kind', async () => {
    const { site: plugin } = await site({ uploadMaxBytes: 64 });

    const check = plugin.checkUpload('photo.png', await pngWithMetadata());

    assert.equal(check.accepted, false);
    assert.match(
      check.accepted ? '' : check.why,
      /too big\. This site accepts uploads up to 64 bytes/,
    );
  });

  it('refuses a file whose bytes are not the format its name says', async () => {
    const { site: plugin } = await site();

    const check = plugin.checkUpload('photo.png', new TextEncoder().encode('not a png at all'));

    assert.equal(check.accepted, false);
    assert.match(check.accepted ? '' : check.why, /does not look like a \.png/);
  });
});

const HELLO_FILE = commentFileName('/2026/09/hello/');

function imported(overrides: Partial<PluginComment> = {}): PluginComment {
  return {
    id: '0000000000007003',
    source: 'activitypub',
    kind: 'reply',
    status: 'approved',
    author: {
      name: 'Weldon',
      url: 'https://mstdn.example/@weldon',
      email: null,
      avatar: null,
    },
    markdown: 'Nice *post*. <script>alert(1)</script>',
    submitted: '2026-03-06T10:00:00.000Z',
    inReplyTo: null,
    url: 'https://mstdn.example/@weldon/1',
    ...overrides,
  };
}

describe('PluginSite.putComments and PluginSite.comments', () => {
  it('writes comments onto the post a permalink names, rendered by the site, the email only in data/', async () => {
    const { site: plugin, contentDir, dataDir, admin } = await site();

    await plugin.putComments('/2026/07/i-♥-rss/', [
      imported(),
      imported({
        id: '0000000000007004',
        source: 'comment',
        author: { name: 'Ada', url: null, email: 'ada@example.com', avatar: null },
        url: null,
      }),
    ]);

    const file = path.join(contentDir, '_data', 'comments', '2026-07-i-rss-42b19e35ee9d0742.json');
    const held = JSON.parse(await readFile(file, 'utf8')) as {
      post: string;
      comments: { id: string; source: string; content: { html: string } }[];
    };
    assert.equal(held.post, '/2026/07/i-♥-rss/');
    assert.deepEqual(
      held.comments.map((comment) => [comment.id, comment.source]),
      [
        ['0000000000007003', 'activitypub'],
        ['0000000000007004', 'comment'],
      ],
    );
    assert.equal(
      held.comments[0]?.content.html,
      '<p>Nice <em>post</em>. &lt;script&gt;alert(1)&lt;/script&gt;</p>\n',
    );
    assert.doesNotMatch(await readFile(file, 'utf8'), /ada@example\.com/);
    assert.match(
      await readFile(path.join(dataDir, 'comments', '2026-07-i-rss-42b19e35ee9d0742.json'), 'utf8'),
      /ada@example\.com/,
    );
    assert.equal(admin.listCommentsFor('/2026/07/i-♥-rss/').length, 2, 'the index holds them');

    const read = plugin.comments('/2026/07/i-♥-rss/');
    assert.equal(read.file, '_data/comments/2026-07-i-rss-42b19e35ee9d0742.json');
    assert.deepEqual(read.comments, [
      imported(),
      imported({
        id: '0000000000007004',
        source: 'comment',
        author: { name: 'Ada', url: null, email: 'ada@example.com', avatar: null },
        url: null,
      }),
    ]);
  });

  it('carries migrated and the origin identity both ways, and neither for a native comment', async () => {
    const { site: plugin, admin } = await site();
    const migrated = imported({ migrated: true, origin: 'https://mstdn.example/notes/1' });

    await plugin.putComments('/2026/09/hello/', [migrated, imported({ id: '0000000000007005' })]);

    assert.deepEqual(plugin.comments('/2026/09/hello/').comments, [
      migrated,
      imported({ id: '0000000000007005' }),
    ]);
    const stored = admin.getComment('0000000000007003');
    assert.equal(stored?.migrated, true);
    assert.equal(stored.origin, 'https://mstdn.example/notes/1');
  });

  it('replaces a comment by id where it stands, appends a new one, and moves nothing else', async () => {
    const { site: plugin, contentDir, dataDir, admin } = await site();
    await plugin.putComments('/2026/09/hello/', [imported()]);
    const live = await addComment(
      { admin, contentDir, dataDir },
      {
        permalink: '/2026/09/hello/',
        source: 'comment',
        kind: 'reply',
        status: 'approved',
        author: { name: 'Live', url: null, email: null, avatar: null },
        content: { markdown: 'Here now.', html: '<p>Here now.</p>\n' },
        submitted: '2026-10-09T10:00:00.000Z',
        addressHash: 'hash',
        inReplyTo: null,
        url: null,
        notify: false,
      },
    );
    const file = path.join(contentDir, '_data', 'comments', HELLO_FILE);
    const liveEntry = (JSON.parse(await readFile(file, 'utf8')) as { comments: unknown[] })
      .comments[1];

    await plugin.putComments('/2026/09/hello/', [
      imported({ markdown: 'Edited at the source.' }),
      imported({ id: '0000000000007009', kind: 'like', markdown: '' }),
    ]);

    const held = JSON.parse(await readFile(file, 'utf8')) as {
      comments: { id: string; content: { markdown: string } }[];
    };
    assert.deepEqual(
      held.comments.map((comment) => comment.id),
      ['0000000000007003', live.id, '0000000000007009'],
    );
    assert.equal(held.comments[0]?.content.markdown, 'Edited at the source.');
    assert.deepEqual(held.comments[1], liveEntry, 'the live comment is byte for byte as it was');
  });

  it('renames a comment in its place, its email and the replies naming it following, and refuses a taken id', async () => {
    const { site: plugin, contentDir, admin } = await site();
    await plugin.putComments('/2026/09/hello/', [
      imported({ author: { name: 'Ada', url: null, email: 'ada@example.com', avatar: null } }),
      imported({ id: '0000000000007004', inReplyTo: '0000000000007003' }),
      imported({ id: '0000000000007005' }),
    ]);

    await plugin.renameComments(
      '/2026/09/hello/',
      new Map([
        ['0000000000007003', 'aaaaaaaaaaaaaaaa'],
        ['ffffffffffffffff', 'bbbbbbbbbbbbbbbb'],
      ]),
    );

    const held = plugin.comments('/2026/09/hello/').comments;
    assert.deepEqual(
      held.map((comment) => [comment.id, comment.inReplyTo, comment.author.email]),
      [
        ['aaaaaaaaaaaaaaaa', null, 'ada@example.com'],
        ['0000000000007004', 'aaaaaaaaaaaaaaaa', null],
        ['0000000000007005', null, null],
      ],
    );
    assert.equal(admin.getComment('0000000000007003'), undefined);
    assert.equal(admin.getComment('aaaaaaaaaaaaaaaa')?.permalink, '/2026/09/hello/');
    assert.equal(admin.getComment('0000000000007004')?.inReplyTo, 'aaaaaaaaaaaaaaaa');

    const file = path.join(contentDir, '_data', 'comments', HELLO_FILE);
    const before = await readFile(file, 'utf8');
    await assert.rejects(
      plugin.renameComments('/2026/09/hello/', new Map([['0000000000007004', '0000000000007005']])),
      /2026-09-hello-[0-9a-f]{16}\.json: comment "0000000000007004" cannot take id "0000000000007005"/,
    );
    assert.equal(await readFile(file, 'utf8'), before);
  });

  it('removes a comment by id from its post, its email and the index, and answers whether it held one', async () => {
    const { site: plugin, dataDir, admin } = await site();
    await plugin.putComments('/2026/09/hello/', [
      imported({ author: { name: 'Ada', url: null, email: 'ada@example.com', avatar: null } }),
      imported({
        id: '0000000000007004',
        author: { name: 'Bo', url: null, email: 'bo@example.com', avatar: null },
      }),
    ]);

    assert.equal(await plugin.removeComment('0000000000007003'), true);

    assert.deepEqual(
      plugin.comments('/2026/09/hello/').comments.map((comment) => comment.id),
      ['0000000000007004'],
    );
    assert.equal(admin.getComment('0000000000007003'), undefined);
    assert.doesNotMatch(
      await readFile(path.join(dataDir, 'comments', HELLO_FILE), 'utf8'),
      /ada@example\.com/,
    );
    assert.equal(await plugin.removeComment('0000000000007003'), false);
  });
});

describe('PluginHost.siteInfo', () => {
  async function hostOf(env: Record<string, string>): Promise<{
    host: PluginHost;
    settings: SettingsRegistry;
  }> {
    const root = await mkdtemp(path.join(os.tmpdir(), 'geekity-plugin-site-info-'));
    roots.push(root);
    const config = resolveConfig(
      {
        contentDir: path.join(root, 'content'),
        dataDir: path.join(root, 'data'),
        baseUrl: 'https://blog.example',
      },
      { env: {} },
    );
    const settings = createSettings({ config, env });
    let captured: PluginHost | undefined;
    const plugin = definePlugin({
      name: '@acme/plugin-site-info',
      label: 'Site info',
      description: 'Reads the site info.',
      version: '1.0.0',
      hostApi: HOST_API_VERSION,
      register(host) {
        captured = host;
      },
    });
    sitePluginRegistry({ ...config, plugins: [plugin] }, [], settings);
    assert.ok(captured, 'the plugin registered');
    return { host: captured, settings };
  }

  it('resolves to the base URL and the title the settings hold when asked', async () => {
    const { host, settings } = await hostOf({});
    assert.deepEqual(await host.siteInfo(), { baseUrl: 'https://blog.example', title: 'Geekity' });

    await settings.set('site', new Map([['title', 'Shell Notes']]), 'admin');

    assert.deepEqual(await host.siteInfo(), {
      baseUrl: 'https://blog.example',
      title: 'Shell Notes',
    });
  });

  it('reads the title the environment sets over the file', async () => {
    const { host } = await hostOf({ GEEKITY_SITE__TITLE: 'From the environment' });
    assert.equal((await host.siteInfo()).title, 'From the environment');
  });
});
