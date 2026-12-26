import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, describe, it } from 'node:test';

import { databaseFile, openDatabase } from '../cache.ts';
import {
  migrateActorKeysToFiles,
  migrateSettingsToFile,
  migrateUsersToFile,
} from '../admin/legacy-migrations.ts';
import { openAdminStore } from './admin-store.ts';
import { LEDGER, MIGRATIONS, openAdminDatabase } from './schema.ts';
import { systemClock } from '../util/clock.ts';

interface SchemaShape {
  schema: { type: string; name: string; tbl_name: string; sql: string | null }[];
  userVersion: number;
  ledger: number[];
}

const RELEASED: SchemaShape = JSON.parse(
  readFileSync(new URL('./__fixtures__/schema.json', import.meta.url), 'utf8'),
) as SchemaShape;

const temporaryDirs: string[] = [];

after(async () => {
  await Promise.all(temporaryDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function temporaryDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'geekity-schema-'));
  temporaryDirs.push(dir);
  return dir;
}

function shapeOf(dataDir: string): SchemaShape {
  const db = new DatabaseSync(databaseFile(dataDir));
  try {
    return {
      schema: db
        .prepare('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name')
        .all()
        .map((row) => ({ ...row })) as SchemaShape['schema'],
      userVersion: Number(db.prepare('PRAGMA user_version').get()?.['user_version']),
      ledger: db
        .prepare(`SELECT version FROM ${LEDGER} ORDER BY version`)
        .all()
        .map((row) => Number(row['version'])),
    };
  } finally {
    db.close();
  }
}

describe('the admin schema', () => {
  it('is what the previous release created, on a new database', async () => {
    const dataDir = await temporaryDir();
    openAdminStore({ dataDir }).close();

    assert.deepEqual(shapeOf(dataDir), RELEASED);
  });

  it('is reached from a database stopped at every earlier migration', async () => {
    for (let applied = 1; applied < MIGRATIONS.length; applied += 1) {
      const dataDir = await temporaryDir();
      openDatabase({
        dataDir,
        ledger: LEDGER,
        migrations: MIGRATIONS.slice(0, applied),
        now: systemClock,
      }).close();

      openAdminStore({ dataDir }).close();

      assert.deepEqual(shapeOf(dataDir), RELEASED, `from migration ${String(applied)}`);
    }
  });

  it('keeps the logged activities of a database that held one per activity id', async () => {
    const dataDir = await temporaryDir();
    const id = 'https://remote.example/activities/1';
    const db = openDatabase({
      dataDir,
      ledger: LEDGER,
      migrations: MIGRATIONS.filter(({ version }) => version <= 35),
      now: systemClock,
    });
    db.prepare(
      `INSERT INTO ap_inbox (activity_id, activity_type, actor_id, received_at, json)
       VALUES (?, 'Like', 'https://remote.example/users/ada', '2026-09-01T00:00:00.000Z', '{}')`,
    ).run(id);
    db.close();

    const admin = openAdminStore({ dataDir });
    const like = { activityId: id, activityType: 'Like', objectId: null, json: '{}' };
    admin.logInboxActivity({ ...like, actorId: 'https://remote.example/users/mal' });
    admin.logInboxActivity({ ...like, actorId: 'https://remote.example/users/ada' });
    const actors = admin.listInboxActivities().map((row) => row.actorId);
    admin.close();

    assert.deepEqual(actors.sort(), [
      'https://remote.example/users/ada',
      'https://remote.example/users/mal',
    ]);
  });

  it('loses only the three legacy tables to the legacy migrations', async () => {
    const dataDir = await temporaryDir();
    const db = openAdminDatabase(dataDir, systemClock);
    migrateSettingsToFile(db, path.join(dataDir, 'content'));
    migrateActorKeysToFiles(db, dataDir);
    migrateUsersToFile(db, dataDir);
    db.close();

    const legacy = ['settings', 'actor_keys', 'users'];
    assert.deepEqual(shapeOf(dataDir), {
      ...RELEASED,
      schema: RELEASED.schema.filter((entry) => !legacy.includes(entry.tbl_name)),
    });
  });
});

describe('the delivery log', () => {
  it('finds the deliveries to one inbox through an index rather than a scan', async () => {
    const dataDir = await temporaryDir();
    openAdminStore({ dataDir }).close();
    const db = new DatabaseSync(databaseFile(dataDir), { readOnly: true });
    try {
      const plan = db
        .prepare(
          `EXPLAIN QUERY PLAN SELECT * FROM ap_deliveries WHERE inbox_id = 'https://a.example/inbox'
           ORDER BY attempted_at DESC, rowid DESC`,
        )
        .all()
        .map((row) => String(row['detail']))
        .join('\n');
      assert.match(plan, /USING INDEX ap_deliveries_inbox_id/);
    } finally {
      db.close();
    }
  });
});
