import { DatabaseSync } from 'node:sqlite';

import type { Clock } from '../util/clock.ts';

import { getRow } from './rows.ts';

export interface StateStore {
  /**
   * One piece of the CMS's own operational state, or `undefined`.
   *
   * Not a setting: nothing here is a site's choice and nothing here belongs in
   * `content/_data/site.json`, which is where a setting lives. It is a cache
   * like the rest of the database, and losing it costs a site nothing it
   * cannot work out again. The scheduler's watermark — how far through the
   * calendar it has got — lives here.
   */
  getState(key: string): string | undefined;
  /** Write one piece of that state. */
  setState(key: string, value: string): void;
}

export function openStateStore(db: DatabaseSync, clock: Clock): StateStore {
  const statements = {
    getState: db.prepare('SELECT value FROM cms_state WHERE key = ?'),
    putState: db.prepare(`
      INSERT INTO cms_state (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `),
  };
  return {
    getState(key) {
      return getRow(statements.getState, (row) => String(row['value']), key);
    },

    setState(key, value) {
      statements.putState.run(key, value, clock().toISOString());
    },
  };
}

/** Read without the migrations, so that a database this version refuses can be asked. */
export function hasState(file: string, key: string, value: string): boolean {
  const db = new DatabaseSync(file);
  try {
    const found = db.prepare('SELECT 1 FROM cms_state WHERE key = ? AND value = ?').get(key, value);
    return found !== undefined;
  } catch (error) {
    if (HOLDS_NO_STATE.has(primaryCodeOf(error))) return false;
    throw error;
  } finally {
    db.close();
  }
}

function primaryCodeOf(error: unknown): number {
  return Number((error as { errcode?: unknown } | null)?.errcode) & 0xff;
}

/** SQLite's codes for a table that is not there, a damaged database and a file that is none. */
const HOLDS_NO_STATE: ReadonlySet<number> = new Set([1, 11, 26]);
