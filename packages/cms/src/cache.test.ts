import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, describe, it } from 'node:test';

import {
  BUSY_TIMEOUT_MS,
  applyMigrations,
  databaseFile,
  databaseFiles,
  discardDatabase,
  openDatabase,
  OutdatedDatabaseError,
  UnusableDatabaseError,
  rebuildingIfOutdated,
} from './cache.ts';
import type { Migration } from './cache.ts';
import { STALE_LOCK_MS } from './files/lock-file.ts';
import { systemClock } from './util/clock.ts';

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function dataDir(): Promise<string> {
  const created = await mkdtemp(path.join(tmpdir(), 'geekity-cache-'));
  dirs.push(created);
  return created;
}

/** A ledger of two migrations, so a test can talk about "the ones we ship". */
const SHIPPED: readonly Migration[] = [
  { version: 1, sql: 'CREATE TABLE things (id INTEGER PRIMARY KEY, name TEXT)' },
  { version: 2, sql: 'ALTER TABLE things ADD COLUMN colour TEXT' },
];

/** The same ledger as a package that has since dropped its first migrations. */
const PRUNED: readonly Migration[] = [
  { version: 6, sql: 'CREATE TABLE things (id INTEGER PRIMARY KEY, colour TEXT)' },
];

/** Open one database and hand it to `use`, closing it however that ends. */
function withDatabase<T>(file: string, use: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(file);
  try {
    return use(db);
  } finally {
    db.close();
  }
}

describe('applyMigrations', () => {
  it('stamps each version it applies with the clock it is given', async () => {
    const file = databaseFile(await dataDir());
    const now = () => new Date('2026-05-06T07:08:09.000Z');

    const stamps = withDatabase(file, (db) => {
      applyMigrations(db, { file, ledger: 'test_migrations', migrations: SHIPPED, now });
      return db
        .prepare('SELECT DISTINCT applied_at FROM test_migrations')
        .all()
        .map((row) => row['applied_at']);
    });

    assert.deepEqual(stamps, ['2026-05-06T07:08:09.000Z']);
  });

  it('applies what has not been applied, and applying twice does nothing', async () => {
    const file = databaseFile(await dataDir());

    withDatabase(file, (db) => {
      applyMigrations(db, {
        file,
        ledger: 'test_migrations',
        migrations: SHIPPED,
        now: systemClock,
      });
      db.prepare('INSERT INTO things (name, colour) VALUES (?, ?)').run('kettle', 'red');
    });

    const applied = withDatabase(file, (db) => {
      applyMigrations(db, {
        file,
        ledger: 'test_migrations',
        migrations: SHIPPED,
        now: systemClock,
      });
      return db
        .prepare('SELECT version FROM test_migrations ORDER BY version')
        .all()
        .map((row) => Number(row['version']));
    });

    assert.deepEqual(applied, [1, 2]);
  });

  it('carries a database at an older version forward, keeping its rows', async () => {
    const file = databaseFile(await dataDir());

    withDatabase(file, (db) => {
      applyMigrations(db, {
        file,
        ledger: 'test_migrations',
        migrations: SHIPPED.slice(0, 1),
        now: systemClock,
      });
      db.prepare('INSERT INTO things (name) VALUES (?)').run('kettle');
    });

    const rows = withDatabase(file, (db) => {
      applyMigrations(db, {
        file,
        ledger: 'test_migrations',
        migrations: SHIPPED,
        now: systemClock,
      });
      db.prepare('UPDATE things SET colour = ?').run('red');
      return db
        .prepare('SELECT name, colour FROM things')
        .all()
        .map((row) => ({ ...row }));
    });

    assert.deepEqual(rows, [{ name: 'kettle', colour: 'red' }]);
  });

  it('leaves the schema and the ledger as they were when a migration fails', async () => {
    const file = databaseFile(await dataDir());
    const broken: readonly Migration[] = [
      ...SHIPPED,
      { version: 3, sql: 'ALTER TABLE nothing ADD COLUMN size INTEGER' },
    ];

    const state = withDatabase(file, (db) => {
      assert.throws(() => {
        applyMigrations(db, {
          file,
          ledger: 'test_migrations',
          migrations: broken,
          now: systemClock,
        });
      });
      return {
        tables: db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
          .all()
          .map((row) => row['name']),
        versions: db.prepare('SELECT version FROM test_migrations').all(),
      };
    });

    assert.deepEqual(state, { tables: ['test_migrations'], versions: [] });
  });

  it('refuses a ledger holding a version this package does not ship', async () => {
    const file = databaseFile(await dataDir());

    withDatabase(file, (db) => {
      applyMigrations(db, {
        file,
        ledger: 'test_migrations',
        migrations: SHIPPED,
        now: systemClock,
      });
      db.prepare('INSERT INTO test_migrations (version, applied_at) VALUES (?, ?)').run(
        3,
        '2026-09-13T12:00:00.000Z',
      );
    });

    assert.throws(
      () =>
        withDatabase(file, (db) => {
          applyMigrations(db, {
            file,
            ledger: 'test_migrations',
            migrations: SHIPPED,
            now: systemClock,
          });
        }),
      (error: unknown) => {
        assert.ok(error instanceof UnusableDatabaseError);
        assert.match(error.message, /geekity\.db/);
        assert.match(error.message, /\b3\b/);
        assert.match(error.message, /geekity rebuild/);
        return true;
      },
    );
  });

  it('refuses a database that is too old to carry forward', async () => {
    const file = databaseFile(await dataDir());

    withDatabase(file, (db) => {
      applyMigrations(db, {
        file,
        ledger: 'test_migrations',
        migrations: SHIPPED,
        now: systemClock,
      });
    });

    assert.throws(
      () =>
        withDatabase(file, (db) => {
          applyMigrations(db, {
            file,
            ledger: 'test_migrations',
            migrations: PRUNED,
            now: systemClock,
          });
        }),
      (error: unknown) => {
        assert.ok(error instanceof OutdatedDatabaseError);
        assert.match(error.message, /geekity\.db/);
        return true;
      },
    );
  });

  it('takes an empty ledger as a new database rather than an old one', async () => {
    const file = databaseFile(await dataDir());

    withDatabase(file, (db) => {
      applyMigrations(db, {
        file,
        ledger: 'test_migrations',
        migrations: PRUNED,
        now: systemClock,
      });
      db.prepare('INSERT INTO things (colour) VALUES (?)').run('green');
    });
  });
});

describe('openDatabase', () => {
  it('waits for a write another process has under way instead of failing at once', async () => {
    const dir = await dataDir();
    const db = openDatabase({
      dataDir: dir,
      ledger: 'migrations',
      migrations: SHIPPED,
      now: systemClock,
    });
    const writer = spawn(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        `import { DatabaseSync } from 'node:sqlite';
         const db = new DatabaseSync(process.argv[1]);
         db.exec("BEGIN IMMEDIATE; INSERT INTO things (name) VALUES ('theirs')");
         process.stdout.write('writing');
         process.stdin.on('end', () => process.exit());
         process.stdin.once('data', () => { db.exec('COMMIT'); db.close(); process.exit(); });`,
        databaseFile(dir),
      ],
      { stdio: ['pipe', 'pipe', 'inherit'] },
    );
    const exited = once(writer, 'exit');
    try {
      await once(writer.stdout, 'data');
      writer.stdin.write('commit');
      db.exec("INSERT INTO things (name) VALUES ('ours')");
      assert.deepEqual(
        db
          .prepare('SELECT name FROM things ORDER BY id')
          .all()
          .map((row) => row['name']),
        ['theirs', 'ours'],
      );
    } finally {
      writer.stdin.end();
      await exited;
      db.close();
    }
  });

  it('gives up on another process before a lock file held meanwhile counts as abandoned', () => {
    assert.ok(BUSY_TIMEOUT_MS < STALE_LOCK_MS);
  });

  it('creates the data directory and the database under it', async () => {
    const dir = path.join(await dataDir(), 'nested', 'data');

    const db = openDatabase({
      dataDir: dir,
      ledger: 'test_migrations',
      migrations: SHIPPED,
      now: systemClock,
    });
    try {
      assert.ok(existsSync(databaseFile(dir)));
      assert.equal(db.prepare('PRAGMA journal_mode').get()?.['journal_mode'], 'wal');
    } finally {
      db.close();
    }
  });

  it('refuses a file that is not a database, naming it and the way out', async () => {
    const dir = await dataDir();
    await writeFile(databaseFile(dir), 'this is not a database, it is a note\n');

    assert.throws(
      () =>
        openDatabase({
          dataDir: dir,
          ledger: 'test_migrations',
          migrations: SHIPPED,
          now: systemClock,
        }),
      (error: unknown) => {
        assert.ok(error instanceof UnusableDatabaseError);
        assert.match(error.message, /geekity\.db/);
        assert.match(error.message, /geekity rebuild/);
        return true;
      },
    );
  });
});

describe('discardDatabase', () => {
  it('takes the database and its write-ahead log with it', async () => {
    const dir = await dataDir();
    const db = openDatabase({
      dataDir: dir,
      ledger: 'test_migrations',
      migrations: SHIPPED,
      now: systemClock,
    });
    db.close();
    for (const file of databaseFiles(dir)) await writeFile(file, '');

    discardDatabase(dir);

    for (const file of databaseFiles(dir)) assert.equal(existsSync(file), false);
  });

  it('is happy when there is nothing to discard', async () => {
    discardDatabase(await dataDir());
  });
});

describe('rebuildingIfOutdated', () => {
  it('discards the database and opens again when one is too old to carry forward', async () => {
    const dir = await dataDir();
    const file = databaseFile(dir);
    withDatabase(file, (db) => {
      applyMigrations(db, {
        file,
        ledger: 'test_migrations',
        migrations: SHIPPED,
        now: systemClock,
      });
      db.prepare('INSERT INTO things (name) VALUES (?)').run('kettle');
    });

    let attempts = 0;
    const rows = rebuildingIfOutdated(dir, () => {
      attempts += 1;
      const db = openDatabase({
        dataDir: dir,
        ledger: 'test_migrations',
        // The first attempt is the package that has dropped its early
        // migrations; the discard leaves a database it can build from nothing.
        migrations: PRUNED,
        now: systemClock,
      });
      try {
        return db.prepare('SELECT * FROM things').all().length;
      } finally {
        db.close();
      }
    });

    assert.equal(attempts, 2);
    assert.equal(rows, 0);
  });

  it('lets a database it must not throw away refuse the boot', async () => {
    const dir = await dataDir();
    await writeFile(databaseFile(dir), 'not a database\n');

    assert.throws(
      () =>
        rebuildingIfOutdated(dir, () =>
          openDatabase({
            dataDir: dir,
            ledger: 'test_migrations',
            migrations: SHIPPED,
            now: systemClock,
          }),
        ),
      UnusableDatabaseError,
    );
    assert.ok(existsSync(databaseFile(dir)), 'the file it refused is still there to look at');
  });
});
