import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';

import { SqliteMessageQueue } from '@fedify/sqlite';
import { Temporal } from '@js-temporal/polyfill';

import {
  cleanupTemporaryDirs,
  exists,
  runCli,
  siteWithContent,
  temporaryDir,
} from './__testing__/cli.ts';
import { queuedMessages } from './__testing__/federation-queue.ts';
import { MOVED_LIKES, stopInboxMove } from './federation/__testing__/stopped-move.ts';
import { inboxDirectory, readInboxLog } from './federation/records.ts';
import { FEDERATION_QUEUE_TABLE, queueFile } from './store/queue-database.ts';
import { createCms } from './index.ts';

after(cleanupTemporaryDirs);

describe('geekity rebuild', () => {
  const ADA = 'https://remote.example/users/ada';

  /** A site directory holding these files under `content/`, and nothing else. */
  async function site(files: Record<string, string>): Promise<string> {
    return await siteWithContent('geekity-rebuild-', files);
  }

  /** A federated site: two posts, one follower, two inbound activities. */
  async function federatedSite(): Promise<string> {
    return await site({
      'posts/2026-01-01-one.md': '---\ntitle: One\npermalink: /one/\n---\n\nOne.\n',
      'posts/2026-01-02-two.md': '---\ntitle: Two\npermalink: /two/\n---\n\nTwo.\n',
      '_data/federation/ada/followers.json': `${JSON.stringify(
        [
          {
            actorId: ADA,
            inboxId: `${ADA}/inbox`,
            sharedInboxId: null,
            handle: '@ada@remote.example',
            name: 'Ada Lovelace',
            iconUrl: null,
            url: 'https://remote.example/@ada',
            followedAt: '2026-01-03T10:00:00.000Z',
          },
        ],
        null,
        2,
      )}\n`,
      '_data/federation/inbox/2026-01.jsonl': [
        JSON.stringify({
          receivedAt: '2026-01-04T10:00:00.000Z',
          '@context': 'https://www.w3.org/ns/activitystreams',
          id: 'https://remote.example/likes/1',
          type: 'Like',
          actor: ADA,
          object: 'https://blog.example/ap/posts/one',
        }),
        JSON.stringify({
          receivedAt: '2026-01-05T10:00:00.000Z',
          '@context': 'https://www.w3.org/ns/activitystreams',
          id: 'https://remote.example/announces/1',
          type: 'Announce',
          actor: ADA,
          object: 'https://blog.example/ap/posts/two',
        }),
        '',
      ].join('\n'),
    });
  }

  let synced: string;
  before(async () => {
    synced = await federatedSite();
    const run = await runCli(['sync'], synced);
    assert.equal(run.code, 0, run.stderr);
  });

  async function syncedSite(): Promise<string> {
    const directory = await temporaryDir('geekity-rebuild-');
    await fs.cp(synced, directory, { recursive: true });
    return directory;
  }

  it('deletes the database and reports what it read back out of the files', async () => {
    const directory = await syncedSite();
    const database = path.join(directory, 'data', 'geekity.db');
    // Something the rebuild must not carry over: a table nothing in the files
    // says anything about. Its absence afterwards is what proves the file was
    // replaced rather than migrated in place — an inode comparison would say
    // the same on macOS, but Linux hands a deleted file's inode straight to
    // the next file created in the directory.
    const marker = new DatabaseSync(database);
    marker.exec('CREATE TABLE leftover (x)');
    marker.close();

    const run = await runCli(['rebuild'], directory);

    assert.equal(run.code, 0, run.stderr);
    const rebuilt = new DatabaseSync(database);
    const leftover = rebuilt
      .prepare("SELECT name FROM sqlite_master WHERE name = 'leftover'")
      .all();
    rebuilt.close();
    assert.equal(leftover.length, 0, 'a different file entirely');
    assert.match(run.stdout, /Rebuilt/);
    assert.match(run.stdout, /geekity\.db/);
    assert.match(run.stdout, /Scanned 2: 2 created/);
    assert.match(run.stdout, /1 follower/);
    assert.match(run.stdout, /2 inbox activities/);
  });

  it('builds one for a site that has never had a database', async () => {
    const directory = await federatedSite();

    const run = await runCli(['rebuild'], directory);

    assert.equal(run.code, 0, run.stderr);
    assert.match(run.stdout, /2 created/);
    assert.ok(await exists(path.join(directory, 'data', 'geekity.db')));
  });

  it('is the way past a database the site would otherwise refuse to open', async () => {
    const directory = await federatedSite();
    await fs.mkdir(path.join(directory, 'data'), { recursive: true });
    await fs.writeFile(path.join(directory, 'data', 'geekity.db'), 'not a database\n', 'utf8');

    const refused = await runCli(['sync'], directory);
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /geekity rebuild/);

    const run = await runCli(['rebuild'], directory);

    assert.equal(run.code, 0, run.stderr);
    assert.match(run.stdout, /2 created/);
  });

  describe('while the inbox log is only partly in the files', () => {
    async function stoppedSite() {
      const directory = await site({
        'posts/2026-01-01-one.md': '---\ntitle: One\npermalink: /one/\n---\n\nOne.\n',
      });
      const dirs = {
        contentDir: path.join(directory, 'content'),
        dataDir: path.join(directory, 'data'),
      };
      await stopInboxMove(dirs);
      return { directory, ...dirs, database: path.join(dirs.dataDir, 'geekity.db') };
    }
    const likesIn = (contentDir: string) =>
      readInboxLog(contentDir).map(({ json }) => (JSON.parse(json) as { id: string }).id);

    it('writes the months that only the database has before it deletes it', async () => {
      const { directory, contentDir } = await stoppedSite();
      assert.deepEqual(likesIn(contentDir), MOVED_LIKES.slice(0, 1));

      const run = await runCli(['rebuild'], directory);

      assert.equal(run.code, 0, run.stderr);
      assert.match(run.stdout, /3 inbox activities/);
      assert.deepEqual(likesIn(contentDir), MOVED_LIKES);
    });

    it('stops and keeps the database when they cannot be written, and works when they can', async () => {
      const { directory, contentDir, database } = await stoppedSite();
      const before = (await fs.stat(database)).ino;
      await fs.chmod(inboxDirectory(contentDir), 0o555);
      let run;
      try {
        run = await runCli(['rebuild'], directory);
      } finally {
        await fs.chmod(inboxDirectory(contentDir), 0o755);
      }
      assert.equal(run.code, 1);
      assert.match(run.stderr, /geekity\.db was not deleted.*EACCES/s);
      assert.equal((await fs.stat(database)).ino, before);

      const again = await runCli(['rebuild'], directory);
      assert.equal(again.code, 0, again.stderr);
      assert.deepEqual(likesIn(contentDir), MOVED_LIKES);
    });

    it('stops and keeps a database that a newer version wrote', async () => {
      const { directory, database } = await stoppedSite();
      const newer = new DatabaseSync(database);
      newer.exec("INSERT INTO admin_migrations VALUES (9999, '2027-01-01T00:00:00.000Z')");
      newer.close();
      const before = (await fs.stat(database)).ino;

      const run = await runCli(['rebuild'], directory);

      assert.equal(run.code, 1);
      assert.match(run.stderr, /newer version of @geekity\/cms/);
      assert.equal((await fs.stat(database)).ino, before);
    });
  });

  it('refuses while a server holds the database, and leaves it where it is', async () => {
    const directory = await syncedSite();
    const database = path.join(directory, 'data', 'geekity.db');
    const before = (await fs.stat(database)).ino;

    const cms = createCms({
      contentDir: path.join(directory, 'content'),
      dataDir: path.join(directory, 'data'),
      watch: false,
    });
    try {
      const run = await runCli(['rebuild'], directory);

      assert.equal(run.code, 1);
      assert.match(run.stderr, /in use/);
      assert.equal((await fs.stat(database)).ino, before);
    } finally {
      await cms.close();
    }
  });

  it('leaves data/queue.sqlite and the deliveries waiting in it alone (TASK-379 AC #2)', async () => {
    const directory = await syncedSite();
    const file = queueFile(path.join(directory, 'data'));
    assert.ok(await exists(file), 'the site keeps its queue in a file of its own');
    const queue = new SqliteMessageQueue(new DatabaseSync(file), {
      tableName: FEDERATION_QUEUE_TABLE,
    });
    await queue.enqueue({ type: 'outbox', id: 'waiting' });
    await queue.enqueue(
      { type: 'outbox', id: 'retry' },
      { delay: Temporal.Duration.from({ hours: 1 }) as never },
    );
    queue[Symbol.dispose]();

    const run = await runCli(['rebuild'], directory);

    assert.equal(run.code, 0, run.stderr);
    const ids = queuedMessages(path.join(directory, 'data')).map(
      (message) => (message as { id: string }).id,
    );
    assert.deepEqual(ids, ['waiting', 'retry']);
  });

  it('exits non-zero and says so when a file will not parse', async () => {
    const directory = await site({
      'posts/2026-01-01-one.md': '---\ntitle: One\npermalink: /one/\n---\n\nOne.\n',
      'posts/2026-01-02-broken.md': '---\ntitle: [unclosed\n---\n\nBroken.\n',
    });

    const run = await runCli(['rebuild'], directory);

    assert.equal(run.code, 1);
    assert.match(run.stdout, /1 failed/);
    assert.match(run.stderr, /could not be parsed/);
  });
});
