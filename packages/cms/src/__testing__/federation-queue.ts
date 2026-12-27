import { hostname } from 'node:os';
import { DatabaseSync } from 'node:sqlite';

import { FEDERATION_QUEUE_TABLE, inHandTable, queueFile } from '../store/queue-database.ts';

export function queuedMessages(dataDir: string): unknown[] {
  const db = new DatabaseSync(queueFile(dataDir));
  try {
    return db
      .prepare(`SELECT message FROM ${FEDERATION_QUEUE_TABLE} ORDER BY scheduled`)
      .all()
      .map((row) => JSON.parse(String(row['message'])) as unknown);
  } finally {
    db.close();
  }
}

/** The text of each message in hand, by the process that holds it. */
export function messagesHeldBy(dataDir: string): { pid: number; message: string }[] {
  const db = new DatabaseSync(queueFile(dataDir));
  try {
    return db
      .prepare(`SELECT holder, message FROM ${inHandTable(FEDERATION_QUEUE_TABLE)} ORDER BY rowid`)
      .all()
      .map((row) => ({
        pid: (JSON.parse(String(row['holder'])) as { pid: number }).pid,
        message: String(row['message']),
      }));
  } finally {
    db.close();
  }
}

/** Say that a process holds every message in hand, as if it had taken them. */
export function handMessagesTo(dataDir: string, pid: number): void {
  const db = new DatabaseSync(queueFile(dataDir));
  try {
    db.prepare(`UPDATE ${inHandTable(FEDERATION_QUEUE_TABLE)} SET holder = ?`).run(
      JSON.stringify({ host: hostname(), pid, queue: 'another' }),
    );
  } finally {
    db.close();
  }
}

/** Hold every queued message's ordering key, as a worker killed mid-send leaves it. */
export function lockQueuedOrderingKeys(dataDir: string): void {
  const db = new DatabaseSync(queueFile(dataDir));
  try {
    db.exec(
      `INSERT OR IGNORE INTO ${FEDERATION_QUEUE_TABLE}_locks (ordering_key)
         SELECT DISTINCT ordering_key FROM ${FEDERATION_QUEUE_TABLE} WHERE ordering_key IS NOT NULL`,
    );
  } finally {
    db.close();
  }
}
