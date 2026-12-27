import assert from 'node:assert/strict';
import fs, { readFileSync, statSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it, mock } from 'node:test';

import { writeUsers } from '../admin/__testing__/users.ts';
import type { Browser } from '../admin/__testing__/harness.ts';
import { openAdminStore } from '../store/admin-store.ts';
import type { AdminStore, NewFollower } from '../store/admin-store.ts';
import { createCms } from '../index.ts';
import type { Cms, Document } from '../index.ts';
import { DEFAULT_SITE_SETTINGS } from '../site/settings.ts';
import { writeSiteSettings } from '../__testing__/site-settings.ts';
import { deliveryTargets } from './delivery.ts';
import { readFileIfPresentSync, withFileLock } from '../files/atomic.ts';
import { dropOldestUnplaced, MAX_UNPLACED_REPLIES } from './unplaced-replies.ts';
import { readFollowerChanges } from './follower-history.ts';
import { signedInAs } from './__testing__/session.ts';
import { authorizeQuote, readAllQuoteAuthorizations, revokeQuotes } from './quotes.ts';
import {
  addFollower,
  appendInboxActivity,
  federatedUsernames,
  followersFile,
  inboxDirectory,
  inboxFile,
  migrateFederationToFiles,
  readFollowers,
  readInboxLog,
  removeInboxActivities,
  rebuildFederationIndexes,
  removeFollower,
  showReplies,
} from './records.ts';

const temporaryDirs: string[] = [];
const openStores: AdminStore[] = [];

after(async () => {
  for (const opened of openStores) opened.close();
  await Promise.all(temporaryDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A directory that goes away when the file finishes. */
async function temporaryDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'geekity-records-'));
  temporaryDirs.push(dir);
  return dir;
}

/** A content directory and the index over it, both of this test's own. */
async function records(): Promise<{ admin: AdminStore; contentDir: string; dataDir: string }> {
  const dataDir = await temporaryDir();
  const admin = openAdminStore({ dataDir });
  openStores.push(admin);
  return { admin, contentDir: await temporaryDir(), dataDir };
}

const ADA = 'https://remote.example/users/ada';

/** The user every follower in this file follows (decision-14). */
const BLOG = 'blog';

/** One follower, as a `Follow` from Ada's instance would describe her. */
function ada(overrides: Partial<NewFollower> = {}): Omit<NewFollower, 'username'> {
  return {
    actorId: ADA,
    inboxId: `${ADA}/inbox`,
    sharedInboxId: 'https://remote.example/inbox',
    handle: '@ada@remote.example',
    name: 'Ada Lovelace',
    iconUrl: 'https://remote.example/avatars/ada.png',
    url: 'https://remote.example/@ada',
    ...overrides,
  };
}

describe('the followers file', () => {
  it('is written by a follow, with everything the actor published', async () => {
    const site = await records();

    const stored = await addFollower(site, BLOG, ada({ followedAt: '2026-09-01T10:00:00.000Z' }));

    assert.deepEqual(JSON.parse(await readFile(followersFile(site.contentDir, BLOG), 'utf8')), [
      {
        actorId: ADA,
        inboxId: `${ADA}/inbox`,
        sharedInboxId: 'https://remote.example/inbox',
        handle: '@ada@remote.example',
        name: 'Ada Lovelace',
        iconUrl: 'https://remote.example/avatars/ada.png',
        url: 'https://remote.example/@ada',
        followedAt: '2026-09-01T10:00:00.000Z',
      },
    ]);
    assert.equal(stored.followedAt, '2026-09-01T10:00:00.000Z');
  });

  it('lives under content/_data/federation, so the site publishes it', async () => {
    const site = await records();

    assert.equal(
      path.relative(site.contentDir, followersFile(site.contentDir, BLOG)),
      path.join('_data', 'federation', BLOG, 'followers.json'),
    );
  });

  it('updates the index in the same step, so the collection sees the follow at once', async () => {
    const site = await records();

    await addFollower(site, BLOG, ada());

    assert.equal(site.admin.countFollowers(BLOG), 1);
    assert.equal(site.admin.getFollower(BLOG, ADA)?.inboxId, `${ADA}/inbox`);
  });

  it('times a follow that did not say when it happened', async () => {
    const site = await records();

    const stored = await addFollower(site, BLOG, ada());

    assert.ok(!Number.isNaN(new Date(stored.followedAt).getTime()), stored.followedAt);
    assert.equal(readFollowers(site.contentDir, BLOG)[0]?.followedAt, stored.followedAt);
  });

  it('refreshes a profile rather than adding a second entry, keeping the follow time', async () => {
    const site = await records();
    await addFollower(site, BLOG, ada({ followedAt: '2026-09-01T10:00:00.000Z' }));

    await addFollower(site, BLOG, ada({ name: 'Ada, Countess of Lovelace' }));

    const held = readFollowers(site.contentDir, BLOG);
    assert.equal(held.length, 1);
    assert.equal(held[0]?.name, 'Ada, Countess of Lovelace');
    assert.equal(held[0]?.followedAt, '2026-09-01T10:00:00.000Z');
    assert.equal(site.admin.countFollowers(BLOG), 1);
  });

  it('keeps the followers in the order they arrived', async () => {
    const site = await records();

    await addFollower(site, BLOG, ada());
    await addFollower(
      site,
      BLOG,
      ada({ actorId: 'https://remote.example/users/bob', handle: '@bob@remote.example' }),
    );

    assert.deepEqual(
      readFollowers(site.contentDir, BLOG).map((follower) => follower.handle),
      ['@ada@remote.example', '@bob@remote.example'],
    );
  });

  it('loses an entry to an unfollow, and the index with it', async () => {
    const site = await records();
    await addFollower(site, BLOG, ada());

    const forgotten = await removeFollower(site, BLOG, ADA);

    assert.equal(forgotten, true);
    assert.deepEqual(readFollowers(site.contentDir, BLOG), []);
    assert.equal(site.admin.countFollowers(BLOG), 0);
    // Emptied rather than removed: an empty list is still what the file is for,
    // and an Eleventy build reads it either way.
    assert.deepEqual(JSON.parse(await readFile(followersFile(site.contentDir, BLOG), 'utf8')), []);
  });

  it('says nothing was forgotten when the actor never followed', async () => {
    const site = await records();
    await addFollower(site, BLOG, ada());

    assert.equal(await removeFollower(site, BLOG, 'https://remote.example/users/nobody'), false);
    assert.equal(readFollowers(site.contentDir, BLOG).length, 1);
  });

  it('is an empty list on a site nobody has followed yet', async () => {
    const site = await records();

    assert.deepEqual(readFollowers(site.contentDir, BLOG), []);
  });

  it('leaves valid JSON after every step of a burst of follows and unfollows', async () => {
    const site = await records();

    await Promise.all([
      addFollower(site, BLOG, ada({ actorId: `${ADA}-1` })),
      addFollower(site, BLOG, ada({ actorId: `${ADA}-2` })),
      addFollower(site, BLOG, ada({ actorId: `${ADA}-3` })),
      removeFollower(site, BLOG, `${ADA}-1`),
      addFollower(site, BLOG, ada({ actorId: `${ADA}-4` })),
    ]);

    const held = readFollowers(site.contentDir, BLOG);
    // Whichever order they landed in, the file and the index say the same
    // thing, because the index write is inside the same lock as the file.
    assert.deepEqual(
      held.map((follower) => follower.actorId).sort(),
      site.admin
        .listFollowers()
        .map((follower) => follower.actorId)
        .sort(),
    );
    assert.ok(held.length >= 3, `only ${String(held.length)} followers survived`);
  });

  it('is a named error when it will not parse, rather than a site with no followers', async () => {
    const site = await records();
    await addFollower(site, BLOG, ada());
    await writeFile(followersFile(site.contentDir, BLOG), '[{"actorId": "https://rem', 'utf8');

    assert.throws(() => readFollowers(site.contentDir, BLOG), /followers\.json/);
  });

  it('is a named error when an entry the site could never deliver to is edited in', async () => {
    const site = await records();
    await mkdir(path.dirname(followersFile(site.contentDir, BLOG)), { recursive: true });
    await writeFile(
      followersFile(site.contentDir, BLOG),
      JSON.stringify([{ actorId: ADA, handle: '@ada@remote.example' }]),
      'utf8',
    );

    // No inbox is no follower: delivering to it is the only thing a follower
    // is for, and a silent drop would leave the file and the index disagreeing
    // with nobody any the wiser.
    assert.throws(() => readFollowers(site.contentDir, BLOG), /followers\.json/);
  });
});

/** One Like, as a peer's server would compact it before delivering it. */
function likeJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    '@context': 'https://www.w3.org/ns/activitystreams',
    id: 'https://remote.example/likes/1',
    type: 'Like',
    actor: ADA,
    object: 'https://blog.example/ap/posts/hello',
    ...overrides,
  });
}

function replyNote(): Record<string, unknown> {
  return {
    id: 'https://remote.example/notes/1',
    type: 'Note',
    attributedTo: ADA,
    content: '<p>Good post.</p>',
    inReplyTo: 'https://blog.example/ap/posts/hello',
  };
}

/** One reply: a `Create` of a `Note` that answers a post of this site's. */
function replyJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    '@context': 'https://www.w3.org/ns/activitystreams',
    id: 'https://remote.example/creates/1',
    type: 'Create',
    actor: ADA,
    to: ['https://www.w3.org/ns/activitystreams#Public'],
    object: replyNote(),
    ...overrides,
  });
}

describe('the follower history (TASK-446)', () => {
  const BOB = 'https://remote.example/users/bob';

  it('records a follow and an unfollow with the site’s count after each', async () => {
    const site = await records();
    await addFollower(site, BLOG, ada({ followedAt: '2026-09-01T10:00:00.000Z' }));
    await addFollower(site, 'second', ada({ actorId: BOB, inboxId: `${BOB}/inbox` }));
    await removeFollower(site, BLOG, ADA);

    assert.deepEqual(
      readFollowerChanges(site.dataDir).map(({ username, change, count }) => ({
        username,
        change,
        count,
      })),
      [
        { username: BLOG, change: 'follow', count: 1 },
        { username: 'second', change: 'follow', count: 2 },
        { username: BLOG, change: 'unfollow', count: 1 },
      ],
    );
  });

  it('records when the change happened, not when the actor says it followed', async () => {
    const dataDir = await temporaryDir();
    const admin = openAdminStore({ dataDir, now: () => new Date('2026-10-20T15:00:00.000Z') });
    openStores.push(admin);
    const site = { admin, contentDir: await temporaryDir(), dataDir };
    await addFollower(site, BLOG, ada({ followedAt: '2020-01-01T00:00:00.000Z' }));

    assert.equal(readFollowerChanges(dataDir)[0]?.at, '2026-10-20T15:00:00.000Z');
  });

  it('records nothing for a repeated follow or an unfollow by an actor that did not follow', async () => {
    const site = await records();
    await addFollower(site, BLOG, ada());
    await addFollower(site, BLOG, ada({ name: 'Ada' }));
    await removeFollower(site, BLOG, BOB);

    assert.deepEqual(
      readFollowerChanges(site.dataDir).map((entry) => entry.change),
      ['follow'],
    );
  });
});

describe('the inbox log', () => {
  it('appends the activity to the month it arrived in, one line of JSON', async () => {
    const site = await records();

    await appendInboxActivity(site, likeJson(), { receivedAt: '2026-09-03T10:00:00.000Z' });

    const file = inboxFile(site.contentDir, '2026-09-03T10:00:00.000Z');
    assert.equal(path.basename(file), '2026-09.jsonl');
    assert.equal(
      path.relative(site.contentDir, path.dirname(file)),
      path.join('_data', 'federation', 'inbox'),
    );

    const lines = (await readFile(file, 'utf8')).split('\n').filter((line) => line !== '');
    assert.equal(lines.length, 1);
    assert.deepEqual(JSON.parse(lines[0] as string), {
      receivedAt: '2026-09-03T10:00:00.000Z',
      ...(JSON.parse(likeJson()) as Record<string, unknown>),
    });
  });

  it('files an activity by the month it arrived in, not the month before it', async () => {
    const site = await records();

    await appendInboxActivity(site, likeJson(), { receivedAt: '2026-10-01T00:00:00.000Z' });
    await appendInboxActivity(site, likeJson({ id: 'https://remote.example/likes/2' }), {
      receivedAt: '2026-11-30T23:59:59.000Z',
    });

    assert.deepEqual(
      (await readdir(path.join(site.contentDir, '_data', 'federation', 'inbox'))).sort(),
      ['2026-10.jsonl', '2026-11.jsonl'],
    );
  });

  it('indexes it in the same step, deriving every column from the activity', async () => {
    const site = await records();

    const logged = await appendInboxActivity(site, likeJson(), {
      receivedAt: '2026-09-03T10:00:00.000Z',
    });

    assert.equal(logged?.activityId, 'https://remote.example/likes/1');
    assert.equal(logged?.activityType, 'Like');
    assert.equal(logged?.actorId, ADA);
    assert.equal(logged?.objectId, 'https://blog.example/ap/posts/hello');
    assert.equal(logged?.receivedAt, '2026-09-03T10:00:00.000Z');
    assert.equal(logged?.inReplyTo, null);
    // The index keeps the activity as it arrived; `receivedAt` is the log's
    // word, not the peer's, so it is on the line and not in the JSON.
    assert.equal(logged?.json, likeJson());
    assert.equal(site.admin.countInboxActivities(), 1);
  });

  it('indexes a reply by what it answers', async () => {
    const site = await records();

    const logged = await appendInboxActivity(site, replyJson(), {
      receivedAt: '2026-09-03T10:00:00.000Z',
    });

    assert.equal(logged?.inReplyTo, 'https://blog.example/ap/posts/hello');
    assert.equal(site.admin.listRepliesTo('https://blog.example/ap/posts/hello').length, 1);
  });

  it('keeps the first line of an activity delivered again, in the same month or a later one', async () => {
    const site = await records();
    await appendInboxActivity(site, likeJson(), { receivedAt: '2026-11-30T23:59:50.000Z' });

    for (const receivedAt of ['2026-11-30T23:59:55.000Z', '2026-12-01T00:00:10.000Z']) {
      const again = await appendInboxActivity(site, likeJson(), { receivedAt });
      assert.equal(again?.repeat, true);
    }

    assert.deepEqual(
      readInboxLog(site.contentDir).map((line) => line.receivedAt),
      ['2026-11-30T23:59:50.000Z'],
    );
    assert.equal(site.admin.countInboxActivities(), 1);
  });

  it('keeps one line for an activity with no id delivered again, and one for each object', async () => {
    const site = await records();
    const second = 'https://blog.example/ap/posts/second';
    for (const receivedAt of ['2026-11-29T10:00:00.000Z', '2026-12-01T10:00:00.000Z']) {
      await appendInboxActivity(site, likeJson({ id: undefined }), { receivedAt });
      await appendInboxActivity(site, likeJson({ id: undefined, object: second }), { receivedAt });
    }

    assert.equal(readInboxLog(site.contentDir).length, 2);
    assert.equal(site.admin.countInboxActivities(), 2);
  });

  it('removes an activity with no id from the log and from a rebuilt index', async () => {
    const site = await records();
    const row = await appendInboxActivity(site, likeJson({ id: undefined }), {
      receivedAt: '2026-11-29T10:00:00.000Z',
    });
    assert.ok(row !== undefined);

    await removeInboxActivities(site, [row]);
    rebuildFederationIndexes(site);

    assert.deepEqual(readInboxLog(site.contentDir), []);
    assert.equal(site.admin.countInboxActivities(), 0);
  });

  it('writes a new reply as waiting unless it is told that the reply shows', async () => {
    const site = await records();
    await appendInboxActivity(site, replyJson(), { receivedAt: '2026-09-03T10:00:00.000Z' });
    const other = {
      id: 'https://remote.example/creates/2',
      object: {
        id: 'https://remote.example/notes/2',
        attributedTo: ADA,
        inReplyTo: 'https://blog.example/ap/posts/hello',
      },
    };
    await appendInboxActivity(site, replyJson(other), {
      receivedAt: '2026-09-03T10:00:00.000Z',
      review: () => 'shown',
    });

    assert.deepEqual(
      readInboxLog(site.contentDir).map((line) => line.review),
      ['waiting', 'shown'],
    );
  });

  it('does not take its own words from the activity', async () => {
    const site = await records();
    await appendInboxActivity(
      site,
      replyJson({ review: 'shown', receivedAt: 'x', fetched: true }),
      {
        receivedAt: '2026-09-03T10:00:00.000Z',
      },
    );

    const [line] = readInboxLog(site.contentDir);
    assert.deepEqual(
      [line?.review, line?.receivedAt, line?.fetched],
      ['waiting', '2026-09-03T10:00:00.000Z', false],
    );
  });

  it('keeps two actors’ activities under one id apart, in the log and in the index', async () => {
    const site = await records();
    const MAL = 'https://remote.example/users/mal';
    const receivedAt = '2026-09-03T10:00:00.000Z';
    await appendInboxActivity(site, likeJson({ actor: MAL }), { receivedAt });
    await appendInboxActivity(site, likeJson(), { receivedAt });

    await appendInboxActivity(site, likeJson({ actor: MAL, summary: 'again' }), { receivedAt });
    const actors = () => site.admin.listInboxActivities().map((row) => row.actorId);
    assert.deepEqual(actors(), [ADA, MAL]);
    rebuildFederationIndexes(site);
    assert.deepEqual(actors(), [ADA, MAL]);

    await removeInboxActivities(
      site,
      site.admin.listInboxActivities().filter((row) => row.actorId === ADA),
    );
    assert.deepEqual(actors(), [MAL]);
    assert.equal(readInboxLog(site.contentDir).length, 1);
  });

  it('drops an activity with no actor without writing anything', async () => {
    const site = await records();

    const logged = await appendInboxActivity(
      site,
      JSON.stringify({ id: 'https://remote.example/likes/9', type: 'Like' }),
      { receivedAt: '2026-09-03T10:00:00.000Z' },
    );

    assert.equal(logged, undefined);
    assert.deepEqual(readInboxLog(site.contentDir), []);
    assert.equal(site.admin.countInboxActivities(), 0);
  });

  it('reads the months back in order, oldest first', async () => {
    const site = await records();

    await appendInboxActivity(site, likeJson({ id: 'https://remote.example/likes/late' }), {
      receivedAt: '2026-11-01T00:00:00.000Z',
    });
    await appendInboxActivity(site, likeJson({ id: 'https://remote.example/likes/early' }), {
      receivedAt: '2026-09-01T00:00:00.000Z',
    });

    assert.deepEqual(
      readInboxLog(site.contentDir).map((line) => line.receivedAt),
      ['2026-09-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z'],
    );
  });

  it('is an empty log on a site nobody has interacted with', async () => {
    const site = await records();

    assert.deepEqual(readInboxLog(site.contentDir), []);
  });

  it('is a named error when a line will not parse', async () => {
    const site = await records();
    await appendInboxActivity(site, likeJson(), { receivedAt: '2026-09-03T10:00:00.000Z' });
    await writeFile(
      inboxFile(site.contentDir, '2026-09-03T10:00:00.000Z'),
      '{"receivedAt":"2026-09-03T10:00:00.000Z","type":"Li\n',
      'utf8',
    );

    assert.throws(() => readInboxLog(site.contentDir), /2026-09\.jsonl/);
  });

  it('keeps every line whole through a burst of arrivals', async () => {
    const site = await records();

    await Promise.all(
      Array.from({ length: 12 }, (_unused, index) =>
        appendInboxActivity(
          site,
          likeJson({ id: `https://remote.example/likes/${String(index)}` }),
          { receivedAt: '2026-09-03T10:00:00.000Z' },
        ),
      ),
    );

    assert.equal(readInboxLog(site.contentDir).length, 12);
    assert.equal(site.admin.countInboxActivities(), 12);
  });
});

const SEPTEMBER = '2026-09-03T10:00:00.000Z';

/** Write a month's log by hand, one line per activity. */
async function writeLog(
  contentDir: string,
  lines: readonly string[],
  receivedAt = SEPTEMBER,
): Promise<string> {
  const file = inboxFile(contentDir, receivedAt);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, lines.join(''), 'utf8');
  return file;
}

function likeLine(n: number, receivedAt = SEPTEMBER): string {
  const id = `https://remote.example/likes/${String(n)}`;
  return `${JSON.stringify({ receivedAt, ...(JSON.parse(likeJson({ id })) as object) })}\n`;
}

/**
 * How often each file is opened while `task` runs, by its name, or by `whole`
 * and its name when it is read in one piece.
 */
async function opensDuring(task: () => unknown): Promise<Map<string, number>> {
  const opens = new Map<string, number>();
  const count = (file: unknown): void => {
    const name = path.basename(String(file));
    opens.set(name, (opens.get(name) ?? 0) + 1);
  };
  const { openSync, readFileSync: read } = fs;
  const spies = [
    mock.method(fs, 'openSync', (...args: Parameters<typeof openSync>) => {
      count(args[0]);
      return openSync(...args);
    }),
    mock.method(fs, 'readFileSync', (...args: Parameters<typeof read>) => {
      count(`whole ${path.basename(String(args[0]))}`);
      return read(...args);
    }),
  ];
  syncBuiltinESMExports();
  try {
    await task();
  } finally {
    for (const spy of spies) spy.mock.restore();
    syncBuiltinESMExports();
  }
  return opens;
}

describe('a month that holds very many activities', () => {
  it('is indexed at boot, and never read as one piece', async () => {
    const site = await records();
    await writeLog(
      site.contentDir,
      Array.from({ length: 150_000 }, (_, n) => likeLine(n)),
    );

    const opens = await opensDuring(() => rebuildFederationIndexes(site));

    assert.equal(site.admin.countInboxActivities(), 150_000);
    assert.equal(opens.get('2026-09.jsonl'), 1);
    assert.equal(opens.get('whole 2026-09.jsonl'), undefined);
  });

  it('keeps every byte it holds when an activity is added', async () => {
    const site = await records();
    // Not how the site itself would write it, so a line written again shows.
    const spaced = '{ "receivedAt": "2026-09-03T10:00:00.000Z", "type": "Like" }\n';
    const file = await writeLog(site.contentDir, [spaced, likeLine(1)]);
    const { ino } = statSync(file);
    rebuildFederationIndexes(site);

    await appendInboxActivity(site, likeJson({ id: 'https://remote.example/likes/2' }), {
      receivedAt: SEPTEMBER,
    });

    assert.equal(readFileSync(file, 'utf8'), `${spaced}${likeLine(1)}${likeLine(2)}`);
    assert.equal(statSync(file).ino, ino);
  });

  it('keeps the bytes of the lines around one that is removed', async () => {
    const site = await records();
    const spaced = '{ "receivedAt": "2026-09-03T10:00:00.000Z", "type": "Like" }\n';
    const file = await writeLog(site.contentDir, [spaced, likeLine(1), likeLine(2)]);
    rebuildFederationIndexes(site);

    await removeInboxActivities(
      site,
      site.admin.listInboxActivities().filter((row) => row.activityId?.endsWith('/1')),
    );

    assert.equal(readFileSync(file, 'utf8'), `${spaced}${likeLine(2)}`);
  });
});

describe('a log whose last line was cut short', () => {
  const cut = '{"receivedAt":"2026-09-03T10:00:00.000Z","type":"Li';

  it('is read without that line, with a warning, and takes the next activity', async (t) => {
    const warn = t.mock.method(console, 'warn', () => undefined);
    const site = await records();
    const file = await writeLog(site.contentDir, [likeLine(1), cut]);

    rebuildFederationIndexes(site);
    assert.equal(site.admin.countInboxActivities(), 1);
    assert.match(String(warn.mock.calls[0]?.arguments[0]), /2026-09\.jsonl: line 2/);

    await appendInboxActivity(site, likeJson({ id: 'https://remote.example/likes/2' }), {
      receivedAt: SEPTEMBER,
    });
    assert.equal(readFileSync(file, 'utf8'), `${likeLine(1)}${likeLine(2)}`);
  });

  it('stops the boot when another line follows it, naming the file and the line', async () => {
    const site = await records();
    await appendInboxActivity(site, likeJson(), { receivedAt: SEPTEMBER });
    await writeLog(site.contentDir, [likeLine(1), `${cut}\n`, likeLine(2)]);

    assert.throws(() => rebuildFederationIndexes(site), /2026-09\.jsonl: line 2 is not JSON/);
    assert.equal(site.admin.countInboxActivities(), 1, 'the index is as it was');
  });

  it('is not one whose last line holds a whole activity and a slip, which stops the boot', async () => {
    for (const last of [`${likeLine(2).trim()},`, likeLine(2).trim() + likeLine(3).trim()]) {
      const site = await records();
      const file = await writeLog(site.contentDir, [likeLine(1), last]);
      assert.throws(() => rebuildFederationIndexes(site), /2026-09\.jsonl: line 2 is not JSON/);

      await appendInboxActivity(site, likeJson(), { receivedAt: SEPTEMBER });
      assert.ok(readFileSync(file, 'utf8').startsWith(`${likeLine(1)}${last}\n`));
      assert.throws(() => rebuildFederationIndexes(site), /2026-09\.jsonl: line 2 is not JSON/);
    }

    const site = await records();
    await writeLog(site.contentDir, [`\ufeff${likeLine(1).trim()}`]);
    assert.throws(() => rebuildFederationIndexes(site), /2026-09\.jsonl: line 1 is not JSON/);
  });
});

describe('replies with no stored comment', () => {
  const create = (n: number, inReplyTo: string): string => {
    const id = `https://remote.example/notes/${String(n)}`;
    const object = { id, type: 'Note', attributedTo: ADA, inReplyTo, content: 'Hi.' };
    const to = 'https://www.w3.org/ns/activitystreams#Public';
    const line = { id: `${id}/create`, type: 'Create', actor: ADA, to, object };
    return `${JSON.stringify({ receivedAt: SEPTEMBER, review: 'waiting', ...line })}\n`;
  };
  const undo = (n: number): string => {
    const id = `https://remote.example/notes/${String(n)}`;
    const line = { id: `${id}/delete`, type: 'Delete', actor: ADA, object: id };
    return `${JSON.stringify({ receivedAt: SEPTEMBER, ...line })}\n`;
  };

  it('are dropped past the limit, but not while the site knows what they answer', async () => {
    const site = await records();
    const elsewhere = 'https://third.example/notes/1';
    const known = 'https://blog.example/2026/09/hello/';
    const more = Array.from({ length: MAX_UNPLACED_REPLIES }, (_, n) => create(n + 10, elsewhere));
    await writeLog(site.contentDir, [create(1, known), create(2, known), undo(2), ...more]);
    rebuildFederationIndexes(site);
    const has = (n: number) =>
      site.admin
        .listActivitiesAbout([`https://remote.example/notes/${String(n)}`])
        .some(({ activityType }) => activityType === 'Create');

    const document = {} as Document;
    await dropOldestUnplaced(site, { documentOf: (id) => (id === known ? document : undefined) });

    assert.deepEqual([1, 2, 10, 1000].map(has), [true, false, false, true]);
  });
});

describe('which months a change to the log reads', () => {
  const AUGUST = '2026-08-03T10:00:00.000Z';

  async function twoMonths() {
    const site = await records();
    await appendInboxActivity(site, likeJson(), { receivedAt: AUGUST });
    await appendInboxActivity(site, replyJson(), { receivedAt: SEPTEMBER });
    return site;
  }

  it('is the month a shown reply arrived in', async () => {
    const site = await twoMonths();
    const opens = await opensDuring(() =>
      showReplies(site, [{ id: 'https://remote.example/notes/1', actorId: ADA }]),
    );
    assert.equal(opens.get('2026-08.jsonl'), undefined);
    assert.deepEqual(
      readInboxLog(site.contentDir).map((line) => line.review),
      [null, 'shown'],
    );
  });

  it('is the month of the fetched copy a delivery replaces', async () => {
    const site = await twoMonths();
    const id = 'https://remote.example/notes/2';
    const fetched = replyJson({ id: `${id}#fetched`, object: { ...replyNote(), id } });
    await appendInboxActivity(site, fetched, { receivedAt: SEPTEMBER, fetched: true });

    const opens = await opensDuring(() =>
      appendInboxActivity(site, replyJson({ id: `${id}/create`, object: { ...replyNote(), id } }), {
        receivedAt: SEPTEMBER,
      }),
    );

    assert.equal(opens.get('2026-08.jsonl'), undefined);
    assert.equal(readInboxLog(site.contentDir).filter((line) => line.json.includes(id)).length, 1);
  });

  it('is every month for a delivered activity, which an older log can hold in two', async () => {
    const site = await records();
    await writeLog(site.contentDir, [likeLine(1, AUGUST)], AUGUST);
    await writeLog(site.contentDir, [likeLine(1), likeLine(2)]);
    rebuildFederationIndexes(site);

    await removeInboxActivities(
      site,
      site.admin.listInboxActivities().filter((row) => row.activityId?.endsWith('/1')),
    );

    assert.equal(readInboxLog(site.contentDir).length, 1);
  });
});

describe('rebuilding the indexes from the files', () => {
  it('puts the followers and the log into an empty database, and says what it indexed', async () => {
    const site = await records();
    await addFollower(site, BLOG, ada({ followedAt: '2026-09-01T10:00:00.000Z' }));
    await appendInboxActivity(site, likeJson(), { receivedAt: '2026-09-03T10:00:00.000Z' });
    await appendInboxActivity(site, replyJson(), { receivedAt: '2026-09-04T10:00:00.000Z' });
    const before = {
      followers: site.admin.listFollowers(),
      inbox: site.admin.listInboxActivities(),
    };

    // What a deleted database is: the files as they stand, and an index with
    // nothing in it.
    const empty = openAdminStore({ dataDir: await temporaryDir() });
    openStores.push(empty);
    const report = rebuildFederationIndexes({ ...site, admin: empty });

    assert.deepEqual(report, {
      followers: 1,
      activities: 2,
      refusedIn: [],
      deletedWithLines: [],
    });
    assert.deepEqual(empty.listFollowers(), before.followers);
    assert.deepEqual(empty.listInboxActivities(), before.inbox);
  });

  it('is what the files say and nothing else: a row they do not carry goes', async () => {
    const site = await records();
    await addFollower(site, BLOG, ada());
    site.admin.putFollower({
      username: BLOG,
      actorId: 'https://remote.example/users/ghost',
      inboxId: 'https://remote.example/users/ghost/inbox',
      sharedInboxId: null,
      handle: null,
      name: null,
      iconUrl: null,
      url: null,
    });
    assert.equal(site.admin.countFollowers(BLOG), 2);

    rebuildFederationIndexes(site);

    assert.deepEqual(
      site.admin.listFollowers().map((follower) => follower.actorId),
      [ADA],
    );
  });

  it('gives the log the same row ids every time, so a rebuild is not a reshuffle', async () => {
    const site = await records();
    await appendInboxActivity(site, likeJson(), { receivedAt: '2026-09-03T10:00:00.000Z' });
    await appendInboxActivity(site, replyJson(), { receivedAt: '2026-09-04T10:00:00.000Z' });
    const first = site.admin.listInboxActivities();

    rebuildFederationIndexes(site);
    rebuildFederationIndexes(site);

    assert.deepEqual(site.admin.listInboxActivities(), first);
  });

  it('reflects an edit made to followers.json by hand', async () => {
    const site = await records();
    await addFollower(site, BLOG, ada());
    const held = readFollowers(site.contentDir, BLOG);
    await writeFile(
      followersFile(site.contentDir, BLOG),
      JSON.stringify([
        ...held,
        {
          actorId: 'https://remote.example/users/grace',
          inboxId: 'https://remote.example/users/grace/inbox',
          handle: '@grace@remote.example',
          followedAt: '2026-09-02T10:00:00.000Z',
        },
      ]),
      'utf8',
    );

    rebuildFederationIndexes(site);

    assert.equal(site.admin.countFollowers(BLOG), 2);
    assert.equal(
      site.admin.getFollower(BLOG, 'https://remote.example/users/grace')?.handle,
      '@grace@remote.example',
    );
  });

  it('reads every user’s followers back, not just one’s (AC #4)', async () => {
    const site = await records();
    await addFollower(site, BLOG, ada());
    await addFollower(site, 'grace', ada({ actorId: 'https://remote.example/users/bob' }));
    site.admin.replaceFollowers([]);

    const report = rebuildFederationIndexes(site);

    assert.equal(report.followers, 2);
    assert.deepEqual(
      site.admin.listFollowers().map((follower) => [follower.username, follower.actorId]),
      [
        ['grace', 'https://remote.example/users/bob'],
        [BLOG, ADA],
      ],
    );
  });

  it('throws over a file it cannot read rather than emptying the index', async () => {
    const site = await records();
    await addFollower(site, BLOG, ada());
    await writeFile(followersFile(site.contentDir, BLOG), 'not json at all', 'utf8');

    assert.throws(() => rebuildFederationIndexes(site), /followers\.json/);
    assert.equal(
      site.admin.countFollowers(BLOG),
      1,
      'the index was emptied before the read failed',
    );
  });
});

describe('a user named inbox, on a site made before the name was refused', () => {
  it('keeps their followers after a rebuild, beside the inbox log', async () => {
    const site = await records();
    await addFollower(site, 'inbox', ada());
    await appendInboxActivity(site, likeJson());

    const report = rebuildFederationIndexes(site);

    assert.deepEqual([report.followers, report.activities], [1, 1]);
    assert.equal(site.admin.countFollowers('inbox'), 1);
  });

  it('has their quote approvals read, and can lose them', async () => {
    const { contentDir } = await records();
    const quote = `${ADA}/statuses/1`;
    await authorizeQuote(
      contentDir,
      'inbox',
      { quote, post: 'https://blog.example/one/', request: `${ADA}/quotes/1`, actor: ADA },
      new Date('2026-09-14T10:00:00Z'),
    );

    assert.deepEqual(
      readAllQuoteAuthorizations(contentDir).map((one) => one.quote),
      [quote],
    );
    assert.equal((await revokeQuotes(contentDir, () => true)).length, 1);
    assert.deepEqual(readAllQuoteAuthorizations(contentDir), []);
  });

  it('is nobody on a site with only the log', async () => {
    const site = await records();
    await appendInboxActivity(site, likeJson());
    assert.deepEqual(federatedUsernames(site.contentDir), []);
  });
});

describe('a follower whose ids are not URLs', () => {
  for (const field of ['actorId', 'inboxId', 'sharedInboxId'] as const) {
    it(`refuses a followers file whose ${field} is not a URL, naming the file`, async () => {
      const site = await records();
      await addFollower(site, BLOG, ada());
      const file = followersFile(site.contentDir, BLOG);
      const [entry] = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>[];
      await writeFile(file, JSON.stringify([{ ...entry, [field]: 'not a url' }]), 'utf8');

      assert.throws(() => rebuildFederationIndexes(site), /followers\.json.*not a URL/);
      assert.equal(site.admin.countFollowers(BLOG), 1, 'the index is left as it was');
    });
  }

  it('is not recorded by a follow', async () => {
    const site = await records();

    await assert.rejects(addFollower(site, BLOG, ada({ inboxId: 'not a url' })), /not a URL/);
    assert.equal(readFileIfPresentSync(followersFile(site.contentDir, BLOG)), undefined);
    assert.equal(site.admin.countFollowers(BLOG), 0);
  });
});

/** Run `task` while a rename to a path that ends in `ending` fails, as on a full disk. */
async function withoutRoomFor(ending: string, task: () => unknown): Promise<void> {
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

const likeId = (n: number): string => `https://remote.example/likes/${String(n)}`;

function likesIn(site: { admin: AdminStore; contentDir: string }): {
  file: unknown[];
  index: unknown[];
} {
  return {
    file: readInboxLog(site.contentDir).map(({ json }) => JSON.parse(json).id),
    index: site.admin
      .listInboxActivities()
      .map(({ activityId }) => activityId)
      .reverse(),
  };
}

describe('removing a listed activity', () => {
  it('removes that one when the index is rebuilt while the removal waits', async () => {
    const site = await records();
    for (const n of [1, 2, 3]) {
      await appendInboxActivity(site, likeJson({ id: likeId(n) }), { receivedAt: SEPTEMBER });
    }
    // Without this removal the rebuild would give the rows the numbers they already have.
    await removeInboxActivities(site, [site.admin.getActivity(likeId(1), ADA)!]);

    const listed = site.admin.getActivity(likeId(2), ADA)!;
    let removal: Promise<void> | undefined;
    await withFileLock(inboxDirectory(site.contentDir), () => {
      removal = removeInboxActivities(site, [listed]);
      rebuildFederationIndexes(site);
      assert.notEqual(site.admin.getActivity(likeId(2), ADA)?.id, listed.id);
    });
    await removal;

    assert.deepEqual(likesIn(site), { file: [likeId(3)], index: [likeId(3)] });
  });

  it('removes one with no id from the index, whatever number it has by then', async () => {
    const site = await records();
    const nameless = likeJson({ id: undefined });
    await appendInboxActivity(site, likeJson({ id: likeId(1) }), { receivedAt: SEPTEMBER });
    await appendInboxActivity(site, nameless, { receivedAt: SEPTEMBER });
    await appendInboxActivity(site, likeJson({ id: likeId(3) }), { receivedAt: SEPTEMBER });
    await removeInboxActivities(site, [site.admin.getActivity(likeId(1), ADA)!]);

    const listed = site.admin.listInboxActivities().find((row) => row.activityId === null)!;
    rebuildFederationIndexes(site);
    await removeInboxActivities(site, [listed]);

    assert.deepEqual(likesIn(site), { file: [likeId(3)], index: [likeId(3)] });
  });

  it('is finished by a second try when the first stops between two months', async () => {
    const site = await records();
    const october = '2026-10-03T10:00:00.000Z';
    await writeLog(site.contentDir, [likeLine(1), likeLine(2)]);
    await writeLog(site.contentDir, [likeLine(3, october), likeLine(4, october)], october);
    rebuildFederationIndexes(site);
    const listed = [1, 3].map((n) => site.admin.getActivity(likeId(n), ADA)!);

    await withoutRoomFor('2026-10.jsonl', () =>
      assert.rejects(removeInboxActivities(site, listed), /no space left/),
    );
    rebuildFederationIndexes(site);
    assert.deepEqual(likesIn(site).file, [2, 3, 4].map(likeId));

    await removeInboxActivities(site, listed);
    const left = [2, 4].map(likeId);
    assert.deepEqual(likesIn(site), { file: left, index: left });
  });
});

describe('a federation directory that is there and cannot be listed', () => {
  async function held(): Promise<Awaited<ReturnType<typeof records>>> {
    const site = await records();
    await addFollower(site, BLOG, ada());
    await appendInboxActivity(site, likeJson(), { receivedAt: SEPTEMBER });
    return site;
  }
  const counts = ({ admin }: { admin: AdminStore }) => [
    admin.listFollowers().length,
    admin.countInboxActivities(),
  ];
  const boots = (site: Awaited<ReturnType<typeof records>>) => () => {
    migrateFederationToFiles(site);
    rebuildFederationIndexes(site);
  };
  async function withMode(directory: string, mode: number, task: () => unknown): Promise<void> {
    await chmod(directory, mode);
    try {
      await task();
    } finally {
      await chmod(directory, 0o755);
    }
  }

  for (const [what, directoryOf] of [
    ['the federation directory', (dir: string) => path.dirname(inboxDirectory(dir))],
    ['the inbox directory', inboxDirectory],
  ] as const) {
    it(`stops the rebuild and keeps the index when ${what} may not be read`, async () => {
      const site = await held();
      await withMode(directoryOf(site.contentDir), 0o000, () => {
        assert.throws(() => rebuildFederationIndexes(site), /EACCES/);
      });
      assert.deepEqual(counts(site), [1, 1]);
    });

    it(`stops the rebuild and keeps the index when ${what} is a file`, async () => {
      const site = await held();
      const directory = directoryOf(site.contentDir);
      await rename(directory, `${directory}.moved`);
      await writeFile(directory, 'not a directory');
      assert.throws(() => rebuildFederationIndexes(site), /ENOTDIR/);
      assert.deepEqual(counts(site), [1, 1]);
    });
  }

  it('stops the boot of a new database', async () => {
    const { contentDir } = await held();
    const site = { ...(await records()), contentDir };
    await withMode(path.dirname(inboxDirectory(contentDir)), 0o000, () => {
      assert.throws(boots(site), /EACCES/);
    });
  });

  it('leaves the month’s file as it was when only the listing is refused', async () => {
    const site = await held();
    const lines = likeLine(1) + likeLine(2);
    const file = await writeLog(site.contentDir, [lines]);
    await withMode(inboxDirectory(site.contentDir), 0o300, () => {
      assert.throws(boots(site), /EACCES/);
    });
    assert.equal(await readFile(file, 'utf8'), lines);
  });
});

describe('an older database, whose rows the files do not have yet', () => {
  const MONTHS = ['2026-08', '2026-09', '2026-10'];

  /** A site with one like for each of {@link MONTHS} in the table, and no files. */
  async function olderSite(): Promise<Awaited<ReturnType<typeof records>>> {
    const site = await records();
    for (const [n, month] of MONTHS.entries()) {
      site.admin.logInboxActivity({
        activityId: likeId(n),
        activityType: 'Like',
        actorId: ADA,
        objectId: 'https://blog.example/ap/posts/hello',
        receivedAt: `${month}-03T10:00:00.000Z`,
        json: likeJson({ id: likeId(n) }),
      });
    }
    return site;
  }

  for (const month of MONTHS) {
    it(`keeps every month when the move stops at ${month} and runs again`, async () => {
      const site = await olderSite();
      await withoutRoomFor(`${month}.jsonl`, () => {
        assert.throws(() => {
          migrateFederationToFiles(site);
        }, /no space left/);
      });

      migrateFederationToFiles(site);
      rebuildFederationIndexes(site);

      const every = [0, 1, 2].map(likeId);
      assert.deepEqual(likesIn(site), { file: every, index: every });
    });
  }

  it('does not write over a month the move has already written', async () => {
    const site = await olderSite();
    await withoutRoomFor('2026-10.jsonl', () => {
      assert.throws(() => {
        migrateFederationToFiles(site);
      }, /no space left/);
    });
    const august = await writeLog(site.contentDir, [likeLine(7)], '2026-08-03T10:00:00.000Z');

    migrateFederationToFiles(site);

    assert.equal(await readFile(august, 'utf8'), likeLine(7));
  });

  it('does not bring back a month removed by hand after the move', async () => {
    const site = await olderSite();
    migrateFederationToFiles(site);
    rebuildFederationIndexes(site);
    await rm(inboxFile(site.contentDir, SEPTEMBER));

    migrateFederationToFiles(site);
    rebuildFederationIndexes(site);

    assert.deepEqual(likesIn(site).file, [0, 2].map(likeId));
  });

  it('has its inbox log written out once, and reads back the same', async () => {
    const site = await records();
    site.admin.logInboxActivity({
      activityId: 'https://remote.example/likes/1',
      activityType: 'Like',
      actorId: ADA,
      objectId: 'https://blog.example/ap/posts/hello',
      receivedAt: '2026-09-03T10:00:00.000Z',
      json: likeJson(),
    });
    const before = site.admin.listInboxActivities();

    migrateFederationToFiles(site);
    rebuildFederationIndexes(site);

    assert.deepEqual(site.admin.listInboxActivities(), before);
    assert.equal(
      path.basename(inboxFile(site.contentDir, '2026-09-03T10:00:00.000Z')),
      '2026-09.jsonl',
    );
  });

  it('leaves the site actor’s followers behind, because nobody inherits them', async () => {
    // decision-14 replaced one site actor with one actor per user, and a
    // follow is an agreement with somebody: handing the site actor's followers
    // to whichever account happens to exist would be answering for them. The
    // rows are simply not written out, and the rebuild empties the index of
    // them on the same boot.
    const site = await records();
    site.admin.putFollower({ username: BLOG, ...ada(), followedAt: '2026-09-01T10:00:00.000Z' });

    migrateFederationToFiles(site);
    rebuildFederationIndexes(site);

    assert.equal(readFileIfPresentSync(followersFile(site.contentDir, BLOG)), undefined);
    assert.deepEqual(site.admin.listFollowers(), []);
  });

  it('leaves the log alone when it is already there, because the file wins', async () => {
    const site = await records();
    await appendInboxActivity(site, likeJson(), { receivedAt: '2026-09-03T10:00:00.000Z' });
    site.admin.logInboxActivity({
      activityId: 'https://remote.example/likes/ghost',
      activityType: 'Like',
      actorId: ADA,
      objectId: 'https://blog.example/ap/posts/hello',
      receivedAt: '2026-09-03T11:00:00.000Z',
      json: likeJson({ id: 'https://remote.example/likes/ghost' }),
    });

    migrateFederationToFiles(site);

    assert.deepEqual(
      readInboxLog(site.contentDir).map(
        (line) => (JSON.parse(line.json) as { id?: string }).id ?? '',
      ),
      ['https://remote.example/likes/1'],
    );
  });

  it('writes nothing at all for a site that has never been federated', async () => {
    const site = await records();

    migrateFederationToFiles(site);

    assert.deepEqual(readFollowers(site.contentDir, BLOG), []);
    assert.deepEqual(readInboxLog(site.contentDir), []);
  });
});

/** The site under test in the boot tests. Fedify answers by origin. */
const BASE_URL = 'https://blog.example';
const FOLLOWERS_URL = `${BASE_URL}/author/${BLOG}/followers/`;

const booted: Cms[] = [];
after(async () => {
  for (const instance of booted) await instance.close();
});

/** A federated site over one pair of directories, booted from what they hold. */
async function boot(dirs: { contentDir: string; dataDir: string }): Promise<Cms> {
  const instance = createCms({
    ...dirs,
    watch: false,
    baseUrl: BASE_URL,
    federation: { queue: null, allowPrivateAddress: true },
  });
  booted.push(instance);
  return await Promise.resolve(instance);
}

/** A content and data directory with the settings a federated site needs. */
async function federatedDirs(): Promise<{ contentDir: string; dataDir: string }> {
  const contentDir = await temporaryDir();
  const dataDir = await temporaryDir();
  await writeSiteSettings({
    contentDir,
    settings: {
      ...DEFAULT_SITE_SETTINGS,
      title: 'Geekity',
      base_url: BASE_URL,
      timezone: 'UTC',
    },
  });
  // decision-14: the actor is a user, so the followers belong to one.
  writeUsers(dataDir, [{ username: BLOG }]);
  return { contentDir, dataDir };
}

/** The followers collection and its first page, as a peer would read them. */
async function followersCollection(instance: Cms): Promise<unknown[]> {
  const headers = { accept: 'application/activity+json' };
  const collection = await instance.app.request(FOLLOWERS_URL, { headers });
  const page = await instance.app.request(`${FOLLOWERS_URL}?cursor=0`, { headers });
  assert.equal(collection.status, 200);
  assert.equal(page.status, 200);
  return [await collection.json(), await page.json()];
}

/** The federation screen, with the one thing on it that is per-session taken out. */
async function federationScreen(agent: Browser): Promise<string> {
  const response = await agent.get('/admin/federation');
  assert.equal(response.status, 200);
  return (await response.text())
    .replaceAll(/name="csrf_token" value="[^"]*"/g, 'name="csrf_token"')
    .replaceAll(/ nonce="[^"]*"/g, '');
}

/** Throw the database away, the way decision-9 says a site is free to. */
async function deleteDatabase(dataDir: string): Promise<void> {
  for (const suffix of ['', '-wal', '-shm']) {
    await rm(path.join(dataDir, `geekity.db${suffix}`), { force: true });
  }
}

describe('a site whose database is thrown away', () => {
  it('serves the same followers collection, screen and fan-out from the files alone', async () => {
    const dirs = await federatedDirs();
    const first = await boot(dirs);
    const site = { admin: first.admin, contentDir: dirs.contentDir, dataDir: dirs.dataDir };

    await addFollower(site, BLOG, ada({ followedAt: '2026-09-01T10:00:00.000Z' }));
    await addFollower(
      site,
      BLOG,
      ada({
        actorId: 'https://remote.example/users/grace',
        inboxId: 'https://remote.example/users/grace/inbox',
        sharedInboxId: null,
        handle: '@grace@remote.example',
        name: 'Grace Hopper',
        followedAt: '2026-09-02T10:00:00.000Z',
      }),
    );
    await appendInboxActivity(site, likeJson(), { receivedAt: '2026-09-03T10:00:00.000Z' });
    await appendInboxActivity(site, replyJson(), { receivedAt: '2026-09-04T10:00:00.000Z' });

    const before = {
      collection: await followersCollection(first),
      targets: deliveryTargets(first.admin, BLOG),
      screen: await federationScreen(signedInAs(first, BLOG)),
    };

    // The comparison below is only worth making over a screen and a collection
    // that had something on them.
    assert.match(JSON.stringify(before.collection), /users\/grace/);
    assert.equal(before.targets.length, 2, 'two inboxes to fan out to');
    assert.match(before.screen, /liked/);
    assert.match(before.screen, /replied to/);
    assert.match(before.screen, /Grace Hopper/);

    await first.close();
    await deleteDatabase(dirs.dataDir);
    const second = await boot(dirs);

    assert.deepEqual(await followersCollection(second), before.collection);
    assert.deepEqual(deliveryTargets(second.admin, BLOG), before.targets);
    assert.equal(await federationScreen(signedInAs(second, BLOG)), before.screen);
  });
});

describe('the follower history across a restart (TASK-446)', () => {
  it('is still there after a restart that throws the database away', async () => {
    const dirs = await federatedDirs();
    const first = await boot(dirs);
    const site = { admin: first.admin, contentDir: dirs.contentDir, dataDir: dirs.dataDir };
    await addFollower(site, BLOG, ada());
    await removeFollower(site, BLOG, ADA);
    const before = readFollowerChanges(dirs.dataDir);
    assert.equal(before.length, 2);

    await first.close();
    await deleteDatabase(dirs.dataDir);
    await boot(dirs);

    assert.deepEqual(readFollowerChanges(dirs.dataDir), before);
  });
});

describe('a site whose files the database is ahead of', () => {
  it('has its inbox rows written out on the first boot', async () => {
    const dirs = await federatedDirs();
    const first = await boot(dirs);

    // Straight into the index, the way the version before this one stored
    // them: no file is written, so the next boot is the migrating one.
    first.admin.logInboxActivity({
      activityId: 'https://remote.example/likes/1',
      activityType: 'Like',
      actorId: ADA,
      objectId: 'https://blog.example/ap/posts/hello',
      receivedAt: '2026-09-03T10:00:00.000Z',
      json: likeJson(),
    });

    await first.close();
    const second = await boot(dirs);

    assert.deepEqual(
      readInboxLog(dirs.contentDir).map((line) => line.receivedAt),
      ['2026-09-03T10:00:00.000Z'],
    );
    assert.deepEqual(
      second.admin.listInboxActivities().map((row) => row.activityId),
      ['https://remote.example/likes/1'],
    );
  });
});

describe('followers.json edited by hand', () => {
  it('is what the collection says after a restart', async () => {
    const dirs = await federatedDirs();
    const first = await boot(dirs);
    await addFollower(
      { admin: first.admin, contentDir: dirs.contentDir, dataDir: dirs.dataDir },
      BLOG,
      ada(),
    );
    await first.close();

    await writeFile(
      followersFile(dirs.contentDir, BLOG),
      JSON.stringify([
        {
          actorId: 'https://remote.example/users/grace',
          inboxId: 'https://remote.example/users/grace/inbox',
          handle: '@grace@remote.example',
          followedAt: '2026-09-02T10:00:00.000Z',
        },
      ]),
      'utf8',
    );
    const second = await boot(dirs);

    assert.deepEqual(
      second.admin.listFollowers().map((follower) => follower.actorId),
      ['https://remote.example/users/grace'],
    );
    const [, page] = await followersCollection(second);
    assert.match(JSON.stringify(page), /users\/grace/);
    assert.doesNotMatch(JSON.stringify(page), /users\/ada/);
  });
});
