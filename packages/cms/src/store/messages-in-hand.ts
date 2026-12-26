import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';

import { isClaimerAlive, thisProcess } from '../jobs/processes.ts';
import type { Claimer } from '../jobs/types.ts';
import {
  FEDERATION_QUEUE_TABLE,
  inHandTable,
  openQueueDatabase,
  queueFile,
  releaseOrderingLocks,
} from './queue-database.ts';
import { hasTable, inTransaction } from './rows.ts';

/**
 * How many times a message is put back after the process that held it ended,
 * before it is given up. A message whose handling ends the process each time
 * would otherwise do so on every start.
 */
export const MAX_PUT_BACKS = 5;

/** The messages one open queue has taken and not finished with. */
export interface MessagesInHand {
  /** Keep each message the queue takes from now on until {@link finished}. */
  keep(): void;
  finished(message: unknown): void;
  /** The queue is closed, and holds none of its messages any more. */
  release(): void;
}

interface Holder extends Claimer {
  readonly queue: string;
}

const openQueues = new Set<string>();

/**
 * Over the connection a `SqliteMessageQueue` takes its messages with. That
 * queue deletes a message as it takes it, so a trigger copies the row in the
 * same transaction. The trigger is a temporary one: only this connection has
 * it, and a message another one deletes stays deleted.
 */
export function messagesInHand(db: DatabaseSync, tableName: string): MessagesInHand {
  const queue = randomUUID();
  const inHand = inHandTable(tableName);
  let holder: string | undefined;

  function prepareTables(): void {
    inTransaction(
      db,
      () => {
        const columns = db.prepare(`PRAGMA table_info("${tableName}")`).all();
        if (!columns.some((column) => column['name'] === 'times_put_back')) {
          db.exec(
            `ALTER TABLE "${tableName}" ADD COLUMN times_put_back INTEGER NOT NULL DEFAULT 0`,
          );
        }
        db.exec(
          `CREATE TABLE IF NOT EXISTS "${inHand}" (
             id TEXT PRIMARY KEY,
             message TEXT NOT NULL,
             created INTEGER NOT NULL,
             scheduled INTEGER NOT NULL,
             ordering_key TEXT,
             times_put_back INTEGER NOT NULL,
             holder TEXT NOT NULL
           )`,
        );
        db.exec(
          `CREATE INDEX IF NOT EXISTS "idx_${tableName}_ordering_key"
             ON "${tableName}" (ordering_key, scheduled)`,
        );
        db.exec(
          `CREATE INDEX IF NOT EXISTS "idx_${inHand}_message_id"
             ON "${inHand}" (json_extract(message, '$.id'))`,
        );
      },
      'IMMEDIATE',
    );
  }

  return {
    keep() {
      if (holder !== undefined) return;
      prepareTables();
      holder = JSON.stringify({ ...thisProcess(), queue } satisfies Holder);
      db.exec(
        `CREATE TEMP TRIGGER keep_in_hand AFTER DELETE ON main."${tableName}" BEGIN
           INSERT OR REPLACE INTO "${inHand}"
             (id, message, created, scheduled, ordering_key, times_put_back, holder)
           VALUES (OLD.id, OLD.message, OLD.created, OLD.scheduled, OLD.ordering_key,
                   OLD.times_put_back, '${holder.replaceAll("'", "''")}');
         END`,
      );
      openQueues.add(queue);
    },

    // The queue hands over a message without the id of its row. Two rows with
    // the same text are the same work, so either may go. Every Fedify message
    // has an id of its own, which finds the row without reading the others.
    finished(message) {
      if (holder === undefined) return;
      db.prepare(
        `DELETE FROM "${inHand}" WHERE id = (
           SELECT id FROM "${inHand}"
            WHERE json_extract(message, '$.id') IS json_extract(?1, '$.id')
              AND message = ?1 AND holder = ?2
            LIMIT 1)`,
      ).run(JSON.stringify(message), holder);
    },

    release() {
      openQueues.delete(queue);
    },
  };
}

export interface PutBack {
  /** How many messages a running process still holds. */
  readonly stillHeld: number;
  /** What each message put back {@link MAX_PUT_BACKS} times already was. */
  readonly givenUp: readonly string[];
}

/**
 * Put each message back in the queue whose holder ended without finishing it,
 * ahead of the later messages of its ordering key, and unlock each key that no
 * message in hand has. A message a running process still holds keeps its key
 * locked, so the later messages of that key wait for it.
 */
export function putBackAbandonedMessages(dataDir: string): PutBack {
  const nothing: PutBack = { stillHeld: 0, givenUp: [] };
  if (!existsSync(queueFile(dataDir))) return nothing;
  const table = FEDERATION_QUEUE_TABLE;
  const inHand = inHandTable(table);
  const db = openQueueDatabase(dataDir);
  try {
    if (!hasTable(db, inHand)) {
      releaseOrderingLocks(db);
      return nothing;
    }
    const abandoned = db
      .prepare(`SELECT DISTINCT holder FROM "${inHand}"`)
      .all()
      .map((row) => String(row['holder']))
      .filter((holder) => !stillHolds(JSON.parse(holder) as Holder));
    const givenUp: string[] = [];
    inTransaction(
      db,
      () => {
        for (const holder of abandoned) givenUp.push(...putBackHeldBy(db, table, holder));
        releaseOrderingLocks(db);
      },
      'IMMEDIATE',
    );
    const held = db.prepare(`SELECT count(*) AS held FROM "${inHand}"`).get();
    return { stillHeld: Number(held?.['held'] ?? 0), givenUp };
  } finally {
    db.close();
  }
}

function putBackHeldBy(db: DatabaseSync, table: string, holder: string): string[] {
  const inHand = inHandTable(table);
  const givenUp = db
    .prepare(
      `DELETE FROM "${inHand}" WHERE holder = ? AND times_put_back >= ?
        RETURNING json_extract(message, '$.type') AS type,
                  coalesce(json_extract(message, '$.activityId'),
                           json_extract(message, '$.activity.id'), id) AS about`,
    )
    .all(holder, MAX_PUT_BACKS)
    .map((row) => `${String(row['type'] ?? 'message')} ${String(row['about'])}`);

  const putBack = db.prepare(
    `INSERT OR IGNORE INTO "${table}" (id, message, created, scheduled, ordering_key, times_put_back)
       SELECT id, message, created,
              min(scheduled, coalesce((SELECT min(waiting.scheduled) - 1 FROM "${table}" AS waiting
                                        WHERE waiting.ordering_key = held.ordering_key),
                                      scheduled)),
              ordering_key, times_put_back + 1
         FROM "${inHand}" AS held WHERE id = ?`,
  );
  const lastTakenFirst = db
    .prepare(`SELECT id FROM "${inHand}" WHERE holder = ? ORDER BY rowid DESC`)
    .all(holder);
  for (const row of lastTakenFirst) putBack.run(String(row['id']));
  db.prepare(`DELETE FROM "${inHand}" WHERE holder = ?`).run(holder);
  return givenUp;
}

function stillHolds(holder: Holder): boolean {
  return openQueues.has(holder.queue) || isClaimerAlive(holder);
}
