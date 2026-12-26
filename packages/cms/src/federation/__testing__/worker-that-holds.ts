/**
 * A worker on a site's federation queue that has stopped taking messages, as
 * one does on a reload, with one message still in hand. It prints `taken` once
 * it has the message, and finishes it when it is sent a line.
 */
import { once } from 'node:events';

import { SqliteMessageQueue } from '@fedify/sqlite';

import { messagesInHand } from '../../store/messages-in-hand.ts';
import { FEDERATION_QUEUE_TABLE, openQueueDatabase } from '../../store/queue-database.ts';
import { queueOrder } from '../../store/queue-order.ts';
import { createOrderedSqliteQueue } from '../ordered-queue.ts';

const [, , dataDir = ''] = process.argv;

const db = openQueueDatabase(dataDir);
const queue = createOrderedSqliteQueue(
  new SqliteMessageQueue(db, { tableName: FEDERATION_QUEUE_TABLE }),
  queueOrder(db, FEDERATION_QUEUE_TABLE),
  messagesInHand(db, FEDERATION_QUEUE_TABLE),
);
const stopping = new AbortController();
await queue.listen(
  async () => {
    stopping.abort();
    process.stdout.write('taken\n');
    await once(process.stdin, 'data');
  },
  { signal: stopping.signal },
);
queue[Symbol.dispose]();
process.stdin.destroy();
