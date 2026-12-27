import assert from 'node:assert/strict';
import fs, { fstatSync, readFileSync, statSync } from 'node:fs';
import { open, readFile, rename, writeFile } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { after, describe, it, mock } from 'node:test';

import { sandbox } from '../admin/__testing__/harness.ts';
import { lockFileFor, withLockFile } from '../files/lock-file.ts';
import { openAdminStore } from '../store/admin-store.ts';
import type { AdminStore, NewFollower } from '../store/admin-store.ts';
import { authorizeQuote, quotesFile, revokeQuotes } from './quotes.ts';
import type { QuoteAsked } from './quotes.ts';
import {
  addFollower,
  appendInboxActivity,
  followersFile,
  inboxDirectory,
  inboxFile,
  removeFollower,
  removeInboxActivities,
} from './records.ts';

const USER = 'ada';
const POST = 'https://blog.example/2026/09/hello/';

function followerOf(name: string): Omit<NewFollower, 'username'> {
  const actorId = `https://remote.example/users/${name}`;
  return {
    actorId,
    inboxId: `${actorId}/inbox`,
    sharedInboxId: null,
    handle: null,
    name: null,
    iconUrl: null,
    url: null,
  };
}

function likeOf(name: string): string {
  const actor = `https://remote.example/users/${name}`;
  return JSON.stringify({ id: `${actor}/like`, type: 'Like', actor, object: POST });
}

function quoteOf(name: string): QuoteAsked {
  const actor = `https://remote.example/users/${name}`;
  return { quote: `${actor}/quote`, post: POST, request: `${actor}/request`, actor };
}

const box = sandbox();
const stores: AdminStore[] = [];
after(async () => {
  for (const store of stores) store.close();
  await box.cleanup();
});

/** A site with two followers, two likes and two quote approvals. */
async function records() {
  const dataDir = await box.dir('geekity-shared-files-data-');
  const contentDir = await box.dir('geekity-shared-files-content-');
  const admin = openAdminStore({ dataDir });
  stores.push(admin);
  const site = { admin, contentDir, dataDir };
  for (const name of ['bea0', 'bea1']) {
    await addFollower(site, USER, followerOf(name));
    await appendInboxActivity(site, likeOf(name));
    await authorizeQuote(contentDir, USER, quoteOf(name), admin.now());
  }
  return site;
}
type Records = Awaited<ReturnType<typeof records>>;

const followers = ({ contentDir }: Records): string => followersFile(contentDir, USER);
const quotes = ({ contentDir }: Records): string => quotesFile(contentDir, USER);
const log = ({ admin, contentDir }: Records): string =>
  inboxFile(contentDir, admin.now().toISOString());

/** The inodes flushed to disk while `task` ran, by either flush Node offers. */
async function flushedDuring(task: () => Promise<unknown>): Promise<Set<number>> {
  const flushed = new Set<number>();
  const probe = await open(process.execPath, 'r');
  const prototype = Object.getPrototypeOf(probe) as FileHandle;
  await probe.close();
  const sync = Reflect.get(prototype, 'sync') as (this: FileHandle) => Promise<void>;
  const { fsyncSync } = fs;
  const spies = [
    mock.method(prototype, 'sync', async function (this: FileHandle) {
      flushed.add((await this.stat()).ino);
      await sync.call(this);
    }),
    mock.method(fs, 'fsyncSync', (fd: number) => {
      flushed.add(fstatSync(fd).ino);
      fsyncSync(fd);
    }),
  ];
  syncBuiltinESMExports();
  try {
    await task();
  } finally {
    for (const spy of spies) spy.mock.restore();
    syncBuiltinESMExports();
  }
  return flushed;
}

describe('a change to the federation files is on the disk before it counts', () => {
  const changes: Record<
    string,
    [file: (site: Records) => string, change: (site: Records) => Promise<unknown>]
  > = {
    'a follow': [followers, (site) => addFollower(site, USER, followerOf('cy'))],
    'an unfollow': [followers, (site) => removeFollower(site, USER, followerOf('bea0').actorId)],
    'a logged activity': [log, (site) => appendInboxActivity(site, likeOf('cy'))],
    'a removed activity': [
      log,
      (site) => removeInboxActivities(site, site.admin.listActivitiesAbout([POST]).slice(0, 1)),
    ],
    'a quote approval': [
      quotes,
      (site) => authorizeQuote(site.contentDir, USER, quoteOf('cy'), site.admin.now()),
    ],
    'a quote revocation': [
      quotes,
      (site) => revokeQuotes(site.contentDir, ({ quote }) => quote === quoteOf('bea0').quote),
    ],
  };
  for (const [name, [fileOf, change]] of Object.entries(changes)) {
    it(name, async () => {
      const site = await records();
      const file = fileOf(site);
      const before = readFileSync(file, 'utf8');
      const flushed = await flushedDuring(() => change(site));
      assert.notEqual(readFileSync(file, 'utf8'), before);
      assert.ok(flushed.has(statSync(file).ino), 'the file that is there now was flushed');
      assert.ok(flushed.has(statSync(path.dirname(file)).ino) || name === 'a logged activity');
    });
  }
});

describe('two processes that change one federation file at once', () => {
  /**
   * Make a change here while another process holds the lock and takes `bea1` out
   * of the file, and say whom the file names afterwards.
   */
  async function namedAfter(
    file: string,
    lockedAs: string,
    mine: () => Promise<unknown>,
  ): Promise<string[]> {
    let changing: Promise<unknown> | undefined;
    await withLockFile(lockFileFor(lockedAs), async () => {
      const current = await readFile(file, 'utf8');
      changing = mine();
      const theirs = file.endsWith('.jsonl')
        ? current.replace(/^.*bea1.*\n/m, '')
        : JSON.stringify(
            (JSON.parse(current) as unknown[]).filter(
              (entry) => !JSON.stringify(entry).includes('bea1'),
            ),
          );
      await writeFile(`${file}.theirs`, theirs);
      await rename(`${file}.theirs`, file);
    });
    await changing;
    const held = readFileSync(file, 'utf8');
    return ['bea0', 'bea1', 'cy'].filter((name) => held.includes(`/users/${name}`));
  }

  it('keep a follow and an unfollow', async () => {
    const site = await records();
    const file = followers(site);
    const follow = () => addFollower(site, USER, followerOf('cy'));
    assert.deepEqual(await namedAfter(file, file, follow), ['bea0', 'cy']);

    const other = await records();
    const unfollow = () => removeFollower(other, USER, followerOf('bea0').actorId);
    assert.deepEqual(await namedAfter(followers(other), followers(other), unfollow), []);
  });

  it('keep a logged and a removed activity', async () => {
    const site = await records();
    const directory = ({ contentDir }: Records): string => inboxDirectory(contentDir);
    const add = () => appendInboxActivity(site, likeOf('cy'));
    assert.deepEqual(await namedAfter(log(site), directory(site), add), ['bea0', 'cy']);

    const other = await records();
    const first = other.admin
      .listActivitiesAbout([POST])
      .filter(({ actorId }) => actorId.endsWith('bea0'));
    const remove = () => removeInboxActivities(other, first);
    assert.deepEqual(await namedAfter(log(other), directory(other), remove), []);
  });

  it('keep a quote approval and a revocation', async () => {
    const site = await records();
    const approve = () => authorizeQuote(site.contentDir, USER, quoteOf('cy'), site.admin.now());
    assert.deepEqual(await namedAfter(quotes(site), quotes(site), approve), ['bea0', 'cy']);

    const other = await records();
    const revoke = () => revokeQuotes(other.contentDir, ({ actor }) => actor.endsWith('bea0'));
    assert.deepEqual(await namedAfter(quotes(other), quotes(other), revoke), []);
  });
});
