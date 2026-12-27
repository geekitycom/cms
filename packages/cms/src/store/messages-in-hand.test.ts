import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync, StatementSync } from 'node:sqlite';
import { after, describe, it, mock } from 'node:test';

import { SqliteMessageQueue } from '@fedify/sqlite';

import { handMessagesTo, messagesHeldBy, queuedMessages } from '../__testing__/federation-queue.ts';
import { nextEvent } from '../__testing__/wait.ts';
import { takeOverAbandonedMessages } from '../federation/abandoned-messages.ts';
import { createOrderedSqliteQueue } from '../federation/ordered-queue.ts';
import { MAX_PUT_BACKS, messagesInHand, putBackAbandonedMessages } from './messages-in-hand.ts';
import {
  FEDERATION_QUEUE_TABLE,
  countWaitingMessages,
  dropMessagesSignedByRetiredKeys,
  listWaitingDeliveries,
  openQueueDatabase,
  queueFile,
} from './queue-database.ts';
import { queueOrder } from './queue-order.ts';

const dirs: string[] = [];
after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function dataDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'geekity-in-hand-'));
  dirs.push(dir);
  return dir;
}

function openQueue(dir: string) {
  const db = openQueueDatabase(dir);
  return createOrderedSqliteQueue(
    new SqliteMessageQueue(db, { tableName: FEDERATION_QUEUE_TABLE }),
    queueOrder(db, FEDERATION_QUEUE_TABLE),
    messagesInHand(db, FEDERATION_QUEUE_TABLE),
  );
}

interface Taken {
  /** Finish the message, take no other and close the queue. */
  readonly finish: () => Promise<void>;
}

/** Take the first message of the queue and hold it. */
async function takeOne(dir: string): Promise<Taken> {
  const queue = openQueue(dir);
  const stopping = new AbortController();
  let finish = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let listening: Promise<void> = Promise.resolve();
  await nextEvent('a message taken', (done) => {
    listening = queue.listen(
      async () => {
        done();
        await held;
      },
      { signal: stopping.signal },
    );
  });
  return {
    finish: async () => {
      stopping.abort();
      finish();
      await listening;
      queue[Symbol.dispose]();
    },
  };
}

function endedProcess(): number {
  return spawnSync(process.execPath, ['--version']).pid;
}

/** Leave the first message of the queue as a process that ended with it in hand does. */
async function cutOffFirst(dir: string): Promise<void> {
  const taken = await takeOne(dir);
  handMessagesTo(dir, endedProcess());
  await taken.finish();
}

async function enqueue(dir: string, messages: readonly unknown[], orderingKey?: string) {
  const queue = openQueue(dir);
  for (const message of messages) {
    await queue.enqueue(message, orderingKey === undefined ? undefined : { orderingKey });
  }
  queue[Symbol.dispose]();
}

describe('a message a handler has in hand', () => {
  it('stays in the file until the handler finishes', async () => {
    const dir = await dataDir();
    await enqueue(dir, [{ id: 'one' }]);

    const taken = await takeOne(dir);
    assert.deepEqual(queuedMessages(dir), []);
    assert.equal(messagesHeldBy(dir).length, 1);
    assert.equal(countWaitingMessages(dir), 1);

    await taken.finish();
    assert.deepEqual(messagesHeldBy(dir), []);
    assert.equal(countWaitingMessages(dir), 0);
  });

  it('is not put back while the queue that took it is open', async () => {
    const dir = await dataDir();
    await enqueue(dir, [{ id: 'one' }]);
    const taken = await takeOne(dir);

    assert.deepEqual(putBackAbandonedMessages(dir), { stillHeld: 1, givenUp: [] });

    assert.deepEqual(queuedMessages(dir), []);
    await taken.finish();
  });

  it('is not put back while another process that runs holds it', async () => {
    const dir = await dataDir();
    await enqueue(dir, [{ id: 'one' }]);
    const taken = await takeOne(dir);
    handMessagesTo(dir, process.ppid);
    await taken.finish();

    assert.deepEqual(putBackAbandonedMessages(dir), { stillHeld: 1, givenUp: [] });

    assert.deepEqual(queuedMessages(dir), []);
  });

  it('is still named as a waiting delivery', async () => {
    const dir = await dataDir();
    const delivery = { activityId: 'https://blog.example/#create', inbox: 'https://a.example/in' };
    await enqueue(dir, [{ type: 'outbox', ...delivery }]);
    const taken = await takeOne(dir);

    assert.deepEqual(listWaitingDeliveries(dir), [delivery]);
    await taken.finish();
  });
});

describe('a message whose process ended while it was in hand', () => {
  it('is put back ahead of the later messages of its ordering key', async () => {
    const dir = await dataDir();
    await enqueue(dir, [{ id: 'create' }, { id: 'update' }, { id: 'delete' }], 'post');
    await cutOffFirst(dir);
    assert.deepEqual(queuedMessages(dir), [{ id: 'update' }, { id: 'delete' }]);

    assert.deepEqual(putBackAbandonedMessages(dir), { stillHeld: 0, givenUp: [] });

    assert.deepEqual(queuedMessages(dir), [{ id: 'create' }, { id: 'update' }, { id: 'delete' }]);
    assert.deepEqual(messagesHeldBy(dir), []);
  });

  it('is put back a limited number of times, then named and given up', async () => {
    const dir = await dataDir();
    await enqueue(dir, [{ type: 'outbox', activityId: 'https://blog.example/#create' }], 'post');
    for (let time = 1; time <= MAX_PUT_BACKS; time += 1) {
      await cutOffFirst(dir);
      assert.deepEqual(putBackAbandonedMessages(dir).givenUp, []);
    }
    await cutOffFirst(dir);
    const lines: string[] = [];

    takeOverAbandonedMessages(dir, { log: (line: string) => lines.push(line) })();

    assert.deepEqual(lines, [
      'The federation queue gave up on outbox https://blog.example/#create: the server ended 6 times while handling it.',
    ]);
    assert.equal(countWaitingMessages(dir), 0);
  });

  it('is put back once a process that outlived the start ends', async () => {
    const dir = await dataDir();
    await enqueue(dir, [{ id: 'one' }]);
    const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
    const exited = once(other, 'exit');
    assert.ok(other.pid !== undefined);
    const taken = await takeOne(dir);
    handMessagesTo(dir, other.pid);
    await taken.finish();

    const stop = takeOverAbandonedMessages(dir, { checkMs: 20 });
    assert.deepEqual(queuedMessages(dir), []);
    other.kill('SIGKILL');
    await exited;

    await nextEvent('the message put back', (done) => {
      const timer = setInterval(() => {
        if (queuedMessages(dir).length === 1) done();
      }, 20);
      return () => {
        clearInterval(timer);
      };
    });
    stop();
  });

  it('is not put back when the key it is signed with is retired', async () => {
    const dir = await dataDir();
    await enqueue(dir, [{ type: 'outbox', keys: [{ keyId: 'k', privateKey: { d: 'retired' } }] }]);
    await cutOffFirst(dir);

    dropMessagesSignedByRetiredKeys(dir, new Set(['current']));
    putBackAbandonedMessages(dir);

    assert.equal(countWaitingMessages(dir), 0);
  });
});

/** How SQLite carries out each statement that ran more than once during `work`. */
function plansOfRepeatedStatements(dir: string, work: () => void): string[] {
  const preparing = mock.method(DatabaseSync.prototype, 'prepare');
  const running = mock.method(StatementSync.prototype, 'run');
  try {
    work();
  } finally {
    preparing.mock.restore();
    running.mock.restore();
  }
  const runs = running.mock.calls.map((call) => call.this as StatementSync);
  const times = new Map<string, number>();
  for (const { arguments: args, result } of preparing.mock.calls) {
    const count = runs.filter((statement) => statement === result).length;
    times.set(args[0], (times.get(args[0]) ?? 0) + count);
  }
  const db = new DatabaseSync(queueFile(dir));
  try {
    return [...times]
      .filter(([, count]) => count > 1)
      .flatMap(([sql]) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all())
      .map((step) => String(step['detail']));
  } finally {
    db.close();
  }
}

/** A step that seeks a row names what it seeks by in brackets, as `(id=?)`. */
function readsWithoutASeek(step: string): boolean {
  return /^(SCAN|SEARCH) /.test(step) && !step.includes('=?)');
}

describe('many messages in hand at once', () => {
  const messages = ['one', 'two', 'three'].flatMap((name) => [
    { type: 'outbox', id: `sent ${name}`, orderingKey: `post ${name}` },
    { type: 'inbox', id: `received ${name}` },
  ]);

  /** A queue that has taken every message, and its connection. */
  async function takenAll(dir: string) {
    for (const message of messages) await enqueue(dir, [message], message.orderingKey);
    const db = openQueueDatabase(dir);
    const inHand = messagesInHand(db, FEDERATION_QUEUE_TABLE);
    inHand.keep();
    db.exec(`DELETE FROM ${FEDERATION_QUEUE_TABLE}`);
    assert.equal(messagesHeldBy(dir).length, messages.length);
    return { db, inHand };
  }

  it('are each finished without a read of the others', async () => {
    const dir = await dataDir();
    const { db, inHand } = await takenAll(dir);

    const plans = plansOfRepeatedStatements(dir, () => {
      for (const message of messages) inHand.finished(message);
    });

    assert.deepEqual(messagesHeldBy(dir), []);
    assert.notDeepEqual(plans, []);
    assert.deepEqual(plans.filter(readsWithoutASeek), []);
    inHand.release();
    db.close();
  });

  it('are each put back without a read of the queue', async () => {
    const dir = await dataDir();
    const { db, inHand } = await takenAll(dir);
    inHand.release();
    db.close();

    const plans = plansOfRepeatedStatements(dir, () => {
      putBackAbandonedMessages(dir);
    });

    assert.equal(queuedMessages(dir).length, messages.length);
    assert.notDeepEqual(plans, []);
    assert.deepEqual(plans.filter(readsWithoutASeek), []);
  });
});

describe('a queue file made before messages were kept in hand', () => {
  it('keeps the messages it holds', async () => {
    const dir = await dataDir();
    const before = new SqliteMessageQueue(openQueueDatabase(dir), {
      tableName: FEDERATION_QUEUE_TABLE,
    });
    await before.enqueue({ id: 'one' }, { orderingKey: 'post' });
    await before.enqueue({ id: 'two' }, { orderingKey: 'post' });
    before[Symbol.dispose]();

    assert.deepEqual(putBackAbandonedMessages(dir), { stillHeld: 0, givenUp: [] });
    await cutOffFirst(dir);
    putBackAbandonedMessages(dir);

    assert.deepEqual(queuedMessages(dir), [{ id: 'one' }, { id: 'two' }]);
  });
});
