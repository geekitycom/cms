import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { SqliteMessageQueue } from '@fedify/sqlite';

import { lockQueuedOrderingKeys, messagesHeldBy } from '../__testing__/federation-queue.ts';
import { nextEvent } from '../__testing__/wait.ts';
import { messagesInHand } from '../store/messages-in-hand.ts';
import { FEDERATION_QUEUE_TABLE, inHandTable, openQueueDatabase } from '../store/queue-database.ts';
import { queueOrder } from '../store/queue-order.ts';
import { takeOverAbandonedMessages } from './abandoned-messages.ts';
import { createOrderedSqliteQueue } from './ordered-queue.ts';

const OLD_WORKER = fileURLToPath(new URL('./__testing__/worker-that-holds.ts', import.meta.url));

const ends: (() => Promise<void> | void)[] = [];
after(async () => {
  for (const end of ends.reverse()) await end();
});

async function dataDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'geekity-abandoned-'));
  ends.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function openQueue(dir: string) {
  const db = openQueueDatabase(dir);
  return createOrderedSqliteQueue(
    new SqliteMessageQueue(db, {
      tableName: FEDERATION_QUEUE_TABLE,
      pollInterval: { milliseconds: 20 },
    }),
    queueOrder(db, FEDERATION_QUEUE_TABLE),
    messagesInHand(db, FEDERATION_QUEUE_TABLE),
  );
}

async function enqueue(dir: string, ...names: readonly string[]): Promise<void> {
  const queue = openQueue(dir);
  for (const name of names) {
    const orderingKey = name.replace(/^\w+ /, '');
    await queue.enqueue({ name, orderingKey }, { orderingKey });
  }
  queue[Symbol.dispose]();
}

/** A process that has the first message of the queue in hand, and takes no other. */
async function oldWorker(dir: string) {
  const worker = spawn(process.execPath, [OLD_WORKER, dir], { stdio: ['pipe', 'pipe', 'inherit'] });
  const exited = once(worker, 'exit');
  ends.push(() => {
    worker.kill('SIGKILL');
  });
  await nextEvent('the old worker taking a message', (done, fail) => {
    worker.stdout.once('data', () => done());
    worker.once('exit', () => fail(new Error('the worker exited')));
  });
  return {
    finish: async () => {
      worker.stdin.write('finish\n');
      await exited;
    },
    kill: async () => {
      worker.kill('SIGKILL');
      await exited;
    },
  };
}

/** Start as a server does: take over what is left, then listen. */
function newWorker(dir: string) {
  const stopTakingOver = takeOverAbandonedMessages(dir, { checkMs: 20 });
  const queue = openQueue(dir);
  const handled: string[] = [];
  const stopping = new AbortController();
  const listening = queue.listen(
    (message) => {
      handled.push((message as { name: string }).name);
    },
    { signal: stopping.signal },
  );
  let stopped: Promise<void> | undefined;
  const stop = () =>
    (stopped ??= (async () => {
      stopTakingOver();
      stopping.abort();
      await listening;
      queue[Symbol.dispose]();
    })());
  ends.push(stop);
  return {
    handled,
    stop,
    handles: (name: string) =>
      nextEvent(`"${name}" handled`, (done) => {
        const timer = setInterval(() => {
          if (handled.includes(name)) done();
        }, 5);
        return () => {
          clearInterval(timer);
        };
      }),
  };
}

describe('a worker that starts while the old one has a message in hand', () => {
  // `Create two` was queued after `Delete one`, so by the time it is handled
  // `Delete one` was passed over.
  const QUEUED = ['Create one', 'Delete one', 'Create two'];

  it('handles the later messages of its key once the old worker finishes', async () => {
    const dir = await dataDir();
    await enqueue(dir, ...QUEUED);
    const old = await oldWorker(dir);

    const worker = newWorker(dir);
    await worker.handles('Create two');
    assert.deepEqual(worker.handled, ['Create two']);
    await old.finish();
    await worker.handles('Delete one');

    assert.deepEqual(worker.handled, ['Create two', 'Delete one']);
    await worker.stop();
  });

  it('handles that message, then the later ones of its key, once the old worker is killed', async () => {
    const dir = await dataDir();
    await enqueue(dir, ...QUEUED);
    const old = await oldWorker(dir);

    const worker = newWorker(dir);
    await worker.handles('Create two');
    await old.kill();
    await worker.handles('Delete one');

    assert.deepEqual(worker.handled, ['Create two', 'Create one', 'Delete one']);
    await worker.stop();
  });

  it('leaves them to the next worker, in order, when both have ended', async () => {
    const dir = await dataDir();
    await enqueue(dir, ...QUEUED);
    const old = await oldWorker(dir);
    const second = newWorker(dir);
    await second.handles('Create two');
    await second.stop();
    await old.kill();

    const third = newWorker(dir);
    await third.handles('Delete one');

    assert.deepEqual(third.handled, ['Create one', 'Delete one']);
    await third.stop();
  });

  it('unlocks the key of a worker killed after its message was finished', async () => {
    const dir = await dataDir();
    await enqueue(dir, ...QUEUED);
    const old = await oldWorker(dir);
    const worker = newWorker(dir);
    await worker.handles('Create two');

    const db = openQueueDatabase(dir);
    db.exec(`DELETE FROM ${inHandTable(FEDERATION_QUEUE_TABLE)}`);
    db.close();
    await old.kill();
    await worker.handles('Delete one');

    assert.deepEqual(worker.handled, ['Create two', 'Delete one']);
    await worker.stop();
  });
});

describe('a worker that starts after the last one ended', () => {
  it('unlocks a key no message in hand has', async () => {
    const dir = await dataDir();
    await enqueue(dir, 'Create one');
    lockQueuedOrderingKeys(dir);

    const worker = newWorker(dir);
    await worker.handles('Create one');

    await worker.stop();
    assert.deepEqual(messagesHeldBy(dir), []);
  });
});
