import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { after, before, describe, it, mock } from 'node:test';
import { fileURLToPath } from 'node:url';

import { sandbox } from '../admin/__testing__/harness.ts';
import { writeUsers } from '../admin/__testing__/users.ts';
import { messagesHeldBy } from '../__testing__/federation-queue.ts';
import { nextEvent } from '../__testing__/wait.ts';
import type { Cms, GeekityConfig } from '../index.ts';
import { adaDocument, adasServer, BASE_URL, followFromAda, USER } from './__testing__/ada.ts';
import { seedActorKeys } from './__testing__/keys.ts';
import { readFollowerChanges } from './follower-history.ts';
import { readFollowers, readInboxLog } from './records.ts';

const WORKER = fileURLToPath(new URL('./__testing__/worker-to-kill.ts', import.meta.url));

interface Dirs {
  readonly contentDir: string;
  readonly dataDir: string;
}

const box = sandbox();
before(async () => {
  mock.method(globalThis, 'fetch', adasServer(await adaDocument()));
});
after(async () => {
  await box.cleanup();
  mock.restoreAll();
});

async function siteWithUser(): Promise<Dirs> {
  const contentDir = await box.dir('geekity-killed-worker-content-');
  const dataDir = await box.dir('geekity-killed-worker-data-');
  seedActorKeys(dataDir, USER);
  writeUsers(dataDir, [{ username: USER }]);
  return { contentDir, dataDir };
}

/** What a worker's inbox answered a Follow with, the worker killed while it handles it. */
async function followAndKill({ contentDir, dataDir }: Dirs): Promise<string> {
  const worker = spawn(process.execPath, [WORKER, contentDir, dataDir], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(worker, 'exit');
  try {
    return await nextEvent<string>('the handler waiting', (done, fail) => {
      worker.stdout.setEncoding('utf8').once('data', (line: string) => done(line.trim()));
      worker.once('exit', () => fail(new Error('the worker exited')));
    });
  } finally {
    worker.kill('SIGKILL');
    await exited;
  }
}

async function serve(
  dirs: Dirs,
  federation: NonNullable<GeekityConfig['federation']> = {},
): Promise<Cms> {
  const cms = await box.open(
    { ...dirs, baseUrl: BASE_URL, watch: false, port: 0, federation },
    { actorKeys: [] },
  );
  await cms.serve();
  return cms;
}

function follower(cms: Cms): Promise<void> {
  return nextEvent('the follower', (done) => {
    const timer = setInterval(() => {
      if (cms.admin.countFollowers(USER) > 0) done();
    }, 20);
    return () => {
      clearInterval(timer);
    };
  });
}

describe('an inbox activity whose handler was running when the process was killed', () => {
  it('is handled by the next process, as one follow', async () => {
    const dirs = await siteWithUser();
    assert.equal(await followAndKill(dirs), 'answered 202');
    assert.equal(readInboxLog(dirs.contentDir).length, 1, 'the handler had begun its work');
    assert.equal(readFollowers(dirs.contentDir, USER).length, 0);

    const cms = await serve(dirs);
    await follower(cms);
    await cms.close();

    assert.equal(readFollowers(dirs.contentDir, USER).length, 1);
    assert.equal(readInboxLog(dirs.contentDir).length, 1);
    assert.equal(readFollowerChanges(dirs.dataDir).length, 1);
    assert.deepEqual(messagesHeldBy(dirs.dataDir), []);
  });

  it('is still one follow when it was handled to the end and is handled again', async () => {
    const dirs = await siteWithUser();
    const handledBy = async (): Promise<void> => {
      const cms = await serve(dirs, { queue: null });
      const response = await cms.app.request(await followFromAda());
      assert.equal(response.status, 202);
      await cms.close();
    };
    await handledBy();
    const followers = readFollowers(dirs.contentDir, USER);
    assert.equal(followers.length, 1);

    await handledBy();

    assert.deepEqual(readFollowers(dirs.contentDir, USER), followers);
    assert.equal(readInboxLog(dirs.contentDir).length, 1);
    assert.equal(readFollowerChanges(dirs.dataDir).length, 1);
  });
});
