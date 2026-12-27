/** A disk with no room for one file, and a move of the inbox log that it stopped. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mock } from 'node:test';

import { openAdminStore } from '../../store/admin-store.ts';
import { migrateFederationToFiles } from '../records.ts';

export async function withoutRoomFor(ending: string, task: () => unknown): Promise<void> {
  const { renameSync } = fs;
  const full = mock.method(fs, 'renameSync', (from: string, to: string) => {
    if (to.endsWith(ending)) throw new Error('no space left on device');
    renameSync(from, to);
  });
  syncBuiltinESMExports();
  try {
    await task();
  } finally {
    full.mock.restore();
    syncBuiltinESMExports();
  }
}

/** The ids of the likes that {@link stopInboxMove} logs, one for each month. */
export const MOVED_LIKES = ['2026-08', '2026-09', '2026-10'].map(
  (month) => `https://remote.example/likes/${month}`,
);

/** Stop the move of three months out of the table after the first. The table alone has the rest. */
export async function stopInboxMove(site: { contentDir: string; dataDir: string }): Promise<void> {
  const admin = openAdminStore({ dataDir: site.dataDir });
  try {
    for (const id of MOVED_LIKES) {
      const like = {
        id,
        type: 'Like',
        actor: 'https://remote.example/users/ada',
        object: 'https://blog.example/one/',
      };
      admin.logInboxActivity({
        activityId: id,
        activityType: like.type,
        actorId: like.actor,
        objectId: like.object,
        receivedAt: `${id.slice(-7)}-03T10:00:00.000Z`,
        json: JSON.stringify(like),
      });
    }
    await withoutRoomFor('2026-09.jsonl', () => {
      assert.throws(() => {
        migrateFederationToFiles({ admin, ...site });
      }, /no space left/);
    });
  } finally {
    admin.close();
  }
}
