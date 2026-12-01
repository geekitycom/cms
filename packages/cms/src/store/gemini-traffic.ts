import type { DatabaseSync } from 'node:sqlite';

import { allRows, oneOf } from './rows.ts';
import type { Row } from './rows.ts';

/** How a gemtext page was asked for. */
export const GEMINI_TRANSPORTS = ['gemini', 'http'] as const;

/**
 * One of {@link GEMINI_TRANSPORTS}: `gemini` through the site's own Gemini
 * listener, `http` as a `.gmi` URL or `Accept: text/gemini` over HTTP.
 */
export type GeminiTransport = (typeof GEMINI_TRANSPORTS)[number];

/** One gemtext request, as much of it as is counted. */
export interface GeminiHit {
  /** The calendar day in the site's time zone, as `YYYY-MM-DD`. */
  readonly day: string;
  readonly transport: GeminiTransport;
  /** The page's path, with no query string. */
  readonly path: string;
}

/** How many times one page was served over one transport on one day. */
export interface GeminiTraffic extends GeminiHit {
  readonly hits: number;
}

export interface GeminiTrafficStore {
  /** Count one gemtext page served. */
  recordGeminiHit(hit: GeminiHit): void;
  /** Every count from `firstDay` to `lastDay`, both included, oldest day first. */
  listGeminiTraffic(firstDay: string, lastDay: string): GeminiTraffic[];
}

export function openGeminiTrafficStore(db: DatabaseSync): GeminiTrafficStore {
  const statements = {
    record: db.prepare(`
      INSERT INTO gemini_traffic (day, transport, path, hits) VALUES (?, ?, ?, 1)
      ON CONFLICT (day, transport, path) DO UPDATE SET hits = hits + 1
    `),
    list: db.prepare(`
      SELECT * FROM gemini_traffic WHERE day BETWEEN ? AND ?
      ORDER BY day, transport, path
    `),
  };
  return {
    recordGeminiHit({ day, transport, path }) {
      statements.record.run(day, transport, path);
    },

    listGeminiTraffic(firstDay, lastDay) {
      return allRows(statements.list, toGeminiTraffic, firstDay, lastDay);
    },
  };
}

function toGeminiTraffic(row: Row): GeminiTraffic {
  return {
    day: String(row['day']),
    transport: oneOf(row['transport'], GEMINI_TRANSPORTS, 'http'),
    path: String(row['path']),
    hits: Number(row['hits']),
  };
}
