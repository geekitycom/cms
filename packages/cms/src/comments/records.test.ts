import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, describe, it, mock } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import { databaseFile } from '../cache.ts';
import { openAdminStore } from '../store/admin-store.ts';
import type { AdminStore, PostComment } from '../store/admin-store.ts';
import { openContentStore } from '../content/index.ts';
import type { ContentStore } from '../content/store.ts';
import { createMemoryMailProvider } from '../mail/memory.ts';
import type { MemoryMailProvider } from '../mail/memory.ts';
import { createMailService } from '../notifications/mail-service.ts';
import { createCommentNotifier } from '../notifications/comments.ts';
import { writeUsers } from '../admin/__testing__/users.ts';
import {
  addComment,
  commentEmailsFile,
  commentsFile,
  deleteComment,
  putComments,
  readComments,
  rebuildCommentIndexes,
  renameComments,
  updateComment,
} from './records.ts';
import type { CommentRecords, NewComment } from './records.ts';
import { intakeComment } from './intake.ts';
import type { CommentIntakeOutcome, IntakeCommentOptions, ProposedComment } from './intake.ts';
import { migrateCommentEmails, migrateCommentKeys } from './migrations.ts';
import { moderateComment } from './moderate.ts';
import type { CommentChecker, CommentSubmission, CommentVerdict } from '../forms/checker.ts';
import { systemClock } from '../util/clock.ts';
import { settingsOver } from '../__testing__/settings.ts';

const temporaryDirs: string[] = [];
const openStores: (AdminStore | ContentStore)[] = [];

after(async () => {
  for (const opened of openStores) opened.close();
  await Promise.all(temporaryDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A directory that goes away when the file finishes. */
async function temporaryDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'geekity-comments-'));
  temporaryDirs.push(dir);
  return dir;
}

/** A content directory and the index over it, both of this test's own. */
async function records(): Promise<CommentRecords> {
  const admin = openAdminStore({ dataDir: await temporaryDir() });
  openStores.push(admin);
  return { admin, contentDir: await temporaryDir(), dataDir: await temporaryDir() };
}

/** Every file under a directory, as its text, keyed by its path relative to it. */
async function filesUnder(dir: string): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    found[path.relative(dir, file)] = await readFile(file, 'utf8');
  }
  return found;
}

/** Run a task as if the process stopped just before `file` was replaced. */
async function stoppedBefore(file: string, task: () => unknown): Promise<void> {
  const { renameSync } = fs;
  const replaced = mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
    if (to === file) throw new Error('stopped');
    renameSync(from, to);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(async () => {
      await task();
    }, /stopped/);
  } finally {
    replaced.mock.restore();
    syncBuiltinESMExports();
  }
}

/** One comment on `hello-world`, as the form would submit it. */
function ada(overrides: Partial<NewComment> = {}): NewComment {
  return {
    permalink: '/2026/09/hello-world/',
    source: 'comment',
    kind: 'reply',
    status: 'pending',
    author: {
      name: 'Ada Lovelace',
      url: 'https://ada.example/',
      email: 'ada@example.com',
      avatar: null,
    },
    content: { markdown: 'Good post.', html: '<p>Good post.</p>\n' },
    submitted: '2026-09-04T10:00:00.000Z',
    addressHash: 'abc123',
    inReplyTo: null,
    url: null,
    notify: false,
    ...overrides,
  };
}

describe('a comment file', () => {
  it('is one JSON file per post, naming the post and holding its comments', async () => {
    const site = await records();

    const stored = await addComment(site, ada());

    assert.deepEqual(
      JSON.parse(await readFile(commentsFile(site.contentDir, '/2026/09/hello-world/'), 'utf8')),
      {
        post: '/2026/09/hello-world/',
        comments: [
          {
            id: stored.id,
            source: 'comment',
            kind: 'reply',
            status: 'pending',
            author: {
              name: 'Ada Lovelace',
              url: 'https://ada.example/',
              avatar: null,
            },
            content: { markdown: 'Good post.', html: '<p>Good post.</p>\n' },
            submitted: '2026-09-04T10:00:00.000Z',
            inReplyTo: null,
            url: null,
          },
        ],
      },
    );
  });

  it('keeps the commenter’s email and address hash out of content/, in a 0600 file under data/', async () => {
    const site = await records();

    const stored = await addComment(site, ada({ notify: true }));

    const published = await filesUnder(site.contentDir);
    assert.ok(Object.keys(published).length > 0, 'the comment file was written');
    for (const [file, text] of Object.entries(published)) {
      assert.ok(!text.includes('ada@example.com'), `${file} carries no email`);
      assert.ok(!text.includes('"notify"'), `${file} says nothing about notices`);
      assert.doesNotMatch(text, /abc123|addressHash/, `${file} carries no address hash`);
    }

    const privateFile = commentEmailsFile(site.dataDir, '/2026/09/hello-world/');
    assert.deepEqual(JSON.parse(await readFile(privateFile, 'utf8')), {
      comments: {
        [stored.id]: { email: 'ada@example.com', notify: true, addressHash: 'abc123' },
      },
    });
    assert.equal((await stat(privateFile)).mode & 0o777, 0o600);
    const [held] = readComments(site, '/2026/09/hello-world/');
    assert.equal(held?.author.email, 'ada@example.com');
    assert.equal(held?.addressHash, 'abc123');
  });

  it('keeps the address hash of a comment with no email, through a rebuild and a moderation', async () => {
    const site = await records();
    const { id } = await addComment(
      site,
      ada({ author: { name: 'Grace', url: null, email: null, avatar: null } }),
    );

    rebuildCommentIndexes(site);
    await updateComment(site, id, { status: 'approved' });

    assert.equal(site.admin.getComment(id)?.addressHash, 'abc123');
    assert.deepEqual(
      JSON.parse(await readFile(commentEmailsFile(site.dataDir, '/2026/09/hello-world/'), 'utf8')),
      { comments: { [id]: { addressHash: 'abc123' } } },
    );
  });

  it('writes no private file for a post whose comments carry neither', async () => {
    const site = await records();

    await addComment(
      site,
      ada({
        author: { name: 'Grace', url: null, email: null, avatar: null },
        addressHash: null,
      }),
    );

    assert.deepEqual(await filesUnder(site.dataDir).then(Object.keys), []);
  });

  it('records whether the commenter asked to hear about replies', async () => {
    const site = await records();

    const stored = await addComment(site, ada({ notify: true }));

    assert.equal(readComments(site, '/2026/09/hello-world/')[0]?.notify, true);
    assert.equal(site.admin.getComment(stored.id)?.notify, true);
  });

  it('reads an entry that predates the flag as one that asked for nothing', async () => {
    const site = await records();
    await mkdir(path.dirname(commentsFile(site.contentDir, '/2026/09/hello-world/')), {
      recursive: true,
    });
    await writeFile(
      commentsFile(site.contentDir, '/2026/09/hello-world/'),
      JSON.stringify({
        post: '/2026/09/hello-world/',
        comments: [{ id: 'old', author: { name: 'Ada' } }],
      }),
    );

    assert.equal(readComments(site, '/2026/09/hello-world/')[0]?.notify, false);
  });

  it('is appended to, oldest first, by the next comment on the same post', async () => {
    const site = await records();

    await addComment(site, ada());
    await addComment(
      site,
      ada({ author: { name: 'Grace', url: null, email: null, avatar: null } }),
    );

    const held = readComments(site, '/2026/09/hello-world/');
    assert.deepEqual(
      held.map((comment) => comment.author.name),
      ['Ada Lovelace', 'Grace'],
    );
  });

  it('gives every comment an id of its own, which is what a reply names', async () => {
    const site = await records();

    const first = await addComment(site, ada());
    const second = await addComment(site, ada({ inReplyTo: first.id }));

    assert.notEqual(first.id, second.id);
    assert.equal(second.inReplyTo, first.id);
  });

  it('keeps each post in a file of its own', async () => {
    const site = await records();

    await addComment(site, ada());
    await addComment(site, ada({ permalink: '/2026/09/second-post/' }));

    assert.equal(readComments(site, '/2026/09/hello-world/').length, 1);
    assert.equal(readComments(site, '/2026/09/second-post/').length, 1);
  });

  it('names a post whose permalink is not ASCII in ASCII, and reads it back at boot', async () => {
    const site = await records();

    await addComment(site, ada({ permalink: '/2026/07/i-♥-rss/' }));

    assert.deepEqual(Object.keys(await filesUnder(site.contentDir)), [
      path.join('_data', 'comments', '2026-07-i-rss-42b19e35ee9d0742.json'),
    ]);
    assert.deepEqual(Object.keys(await filesUnder(site.dataDir)), [
      path.join('comments', '2026-07-i-rss-42b19e35ee9d0742.json'),
    ]);
    assert.equal(rebuildCommentIndexes(site).comments, 1);
    assert.equal(site.admin.listCommentsFor('/2026/07/i-♥-rss/').length, 1);
  });

  it('names each permalink’s file apart from every other, on any file system', () => {
    const permalinks = [
      '/2026/08/hello/',
      '/2026/09/hello/',
      '/2026/09/Hello/',
      '/2026-09/hello/',
      '/2026/09/caf\u00e9/',
      '/2026/09/cafe\u0301/',
      '/2026/09/日本/',
      '/2026/09/日月/',
      '/日本/',
      '/',
      '../../../etc/passwd',
      'C:\\con',
      `/${'long'.repeat(400)}/a/`,
      `/${'long'.repeat(400)}/b/`,
      `/${'長'.repeat(400)}/`,
    ];
    const names = permalinks.map((permalink) => path.basename(commentsFile('/c', permalink)));

    assert.equal(new Set(names).size, permalinks.length);
    for (const name of names) {
      assert.match(name, /^(?:[a-z0-9]+-)*[0-9a-f]{16}\.json$/);
      assert.ok(name.length <= 102, name);
    }
    assert.match(names[1] ?? '', /^2026-09-hello-/);
    assert.throws(() => commentsFile('/c', ''));
  });

  it('reads and writes nothing in a file that holds another post’s comments', async () => {
    const site = await records();
    const file = commentsFile(site.contentDir, '/2026/09/hello-world/');
    await mkdir(path.dirname(file), { recursive: true });
    const other = JSON.stringify({ post: '/2026/08/hello-world/', comments: [] });
    await writeFile(file, other);

    assert.throws(() => readComments(site, '/2026/09/hello-world/'), /holds the comments on/);
    await assert.rejects(addComment(site, ada()), /holds the comments on/);
    assert.equal(await readFile(file, 'utf8'), other);
  });

  it('takes a comment written to one post off the post that held it', async () => {
    const site = await records();
    const stored = await addComment(site, ada());
    await putComments(site, '/2026/08/hello-world/', readComments(site, stored.permalink));

    assert.deepEqual(readComments(site, '/2026/09/hello-world/'), []);
    const [moved] = readComments(site, '/2026/08/hello-world/');
    assert.equal(moved?.id, stored.id);
    assert.equal(moved?.author.email, 'ada@example.com');
    assert.equal(site.admin.getComment(stored.id)?.permalink, '/2026/08/hello-world/');
  });
});

describe('the comment index', () => {
  it('holds what the file holds, as soon as the comment is written', async () => {
    const site = await records();

    const stored = await addComment(site, ada());

    assert.deepEqual(site.admin.listCommentsFor('/2026/09/hello-world/'), [stored]);
    assert.deepEqual(site.admin.getComment(stored.id), stored);
  });

  it('is rebuilt from the files, so deleting the database costs nothing', async () => {
    const site = await records();
    await addComment(site, ada());
    await addComment(site, ada({ permalink: '/2026/09/second-post/' }));

    const before = site.admin.listComments({});
    // What a deleted database looks like from here: an index with nothing in it.
    site.admin.replaceComments(() => []);
    assert.deepEqual(site.admin.listComments({}), []);

    const report = rebuildCommentIndexes(site);

    assert.equal(report.comments, 2);
    assert.deepEqual(site.admin.listComments({}), before);
  });

  it('keeps a comment another process saves as a rebuild starts', async () => {
    const site = await records();
    const saved: PostComment = {
      ...(await addComment(site, ada())),
      id: 'bbbbbbbbbbbbbbbb',
      submitted: '2026-09-05T10:00:00.000Z',
    };
    const file = commentsFile(site.contentDir, saved.permalink);
    const other = Object.create(site.admin, {
      replaceComments: {
        value: (read: () => readonly PostComment[]) => {
          const held = JSON.parse(readFileSync(file, 'utf8')) as { comments: object[] };
          writeFileSync(file, JSON.stringify({ ...held, comments: [...held.comments, saved] }));
          site.admin.putComment(saved);
          site.admin.replaceComments(read);
        },
      },
    }) as AdminStore;

    rebuildCommentIndexes({ ...site, admin: other });

    assert.equal(site.admin.listCommentsFor(saved.permalink).length, 2);
  });

  it('is read from the files while no other process can write to it', async () => {
    const dataDir = await temporaryDir();
    const admin = openAdminStore({ dataDir });
    openStores.push(admin);
    const other = new DatabaseSync(databaseFile(dataDir));
    try {
      let refused: unknown;
      admin.replaceComments(() => {
        try {
          other.exec('DELETE FROM comments');
        } catch (error) {
          refused = error;
        }
        return [];
      });
      assert.match(String(refused), /database is locked/);
      other.exec('DELETE FROM comments');
    } finally {
      other.close();
    }
  });

  it('counts what is waiting for a moderator', async () => {
    const site = await records();
    await addComment(site, ada());
    await addComment(site, ada({ status: 'approved' }));
    await addComment(site, ada({ status: 'spam' }));

    assert.deepEqual(site.admin.countCommentsByStatus(), { pending: 1, approved: 1, spam: 1 });
  });

  it('lists one status at a time, newest first', async () => {
    const site = await records();
    await addComment(site, ada({ submitted: '2026-09-01T10:00:00.000Z', status: 'approved' }));
    await addComment(site, ada({ submitted: '2026-09-03T10:00:00.000Z', status: 'approved' }));
    await addComment(site, ada({ submitted: '2026-09-02T10:00:00.000Z', status: 'pending' }));

    assert.deepEqual(
      site.admin.listComments({ status: 'approved' }).map((comment) => comment.submitted),
      ['2026-09-03T10:00:00.000Z', '2026-09-01T10:00:00.000Z'],
    );
  });

  it('knows an author it has approved before, by name and email together', async () => {
    const site = await records();
    await addComment(site, ada({ status: 'approved' }));

    assert.equal(site.admin.hasApprovedAuthor('Ada Lovelace', 'ada@example.com'), true);
    // A different email under the same name is a different person.
    assert.equal(site.admin.hasApprovedAuthor('Ada Lovelace', 'someone@example.com'), false);
    assert.equal(site.admin.hasApprovedAuthor('Grace Hopper', 'ada@example.com'), false);
    // And an author whose only comment is still waiting is not approved.
    await addComment(
      site,
      ada({ author: { name: 'Grace', url: null, email: 'g@example.com', avatar: null } }),
    );
    assert.equal(site.admin.hasApprovedAuthor('Grace', 'g@example.com'), false);
  });

  it('knows no author without an email', async () => {
    const site = await records();
    await addComment(
      site,
      ada({ status: 'approved', author: { name: 'Jane', url: null, email: null, avatar: null } }),
    );

    assert.equal(site.admin.hasApprovedAuthor('Jane', null), false);
  });

  it('knows an author by form comments only', async () => {
    const site = await records();
    await addComment(site, ada({ status: 'approved', source: 'activitypub', migrated: true }));
    await addComment(site, ada({ status: 'approved', source: 'webmention' }));

    assert.equal(site.admin.hasApprovedAuthor('Ada Lovelace', 'ada@example.com'), false);
  });
});

describe('moderating a stored comment', () => {
  it('rewrites the file where the comment stands, and the index with it', async () => {
    const site = await records();
    const stored = await addComment(site, ada());

    const moved = await updateComment(site, stored.id, { status: 'approved' });

    assert.equal(moved?.status, 'approved');
    assert.equal(readComments(site, '/2026/09/hello-world/')[0]?.status, 'approved');
    assert.equal(site.admin.getComment(stored.id)?.status, 'approved');
  });

  it('takes a deleted comment out of both', async () => {
    const site = await records();
    const stored = await addComment(site, ada());

    assert.equal(await deleteComment(site, stored.id), true);

    assert.deepEqual(readComments(site, '/2026/09/hello-world/'), []);
    assert.equal(site.admin.getComment(stored.id), undefined);
    assert.ok(
      !Object.values(await filesUnder(site.dataDir)).some((text) => text.includes('ada@')),
      'its email went with it',
    );
    // And says so when there is nothing to delete.
    assert.equal(await deleteComment(site, stored.id), false);
  });
});

describe('a comment file written before emails and address hashes moved to data/', () => {
  /** A legacy file: two emails, two hashes, and an entry nothing can read. */
  const LEGACY = {
    post: '/2026/09/hello-world/',
    comments: [
      {
        id: 'c1',
        status: 'approved',
        author: { name: 'Ada', url: null, email: 'ada@example.com', avatar: null },
        content: { markdown: 'Hi', html: '<p>Hi</p>' },
        notify: true,
        addressHash: 'abc123',
        someday: 'a key this version does not know',
      },
      {
        id: 'c2',
        source: 'webmention',
        author: { name: 'Grace', url: 'https://grace.example/', email: null, avatar: null },
        notify: false,
        addressHash: 'def456',
      },
      { id: 'c3', author: { name: 'Cy', url: null, avatar: null }, addressHash: null },
      { author: { name: 'Nameless', email: 'nameless@example.com' } },
    ],
  };

  async function legacySite(): Promise<CommentRecords> {
    const site = await records();
    const file = commentsFile(site.contentDir, '/2026/09/hello-world/');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `${JSON.stringify(LEGACY, null, 2)}\n`);
    return site;
  }

  it('is read with both before anything has moved them', async () => {
    const site = await legacySite();

    const [held, other] = readComments(site, '/2026/09/hello-world/');
    assert.equal(held?.author.email, 'ada@example.com');
    assert.equal(held?.notify, true);
    assert.equal(held?.addressHash, 'abc123');
    assert.equal(other?.addressHash, 'def456');
  });

  it('has them moved to data/ on boot, and nothing else about it changed', async () => {
    const site = await legacySite();

    migrateCommentEmails(site);

    const published = await readFile(
      commentsFile(site.contentDir, '/2026/09/hello-world/'),
      'utf8',
    );
    assert.ok(!published.includes('@example.com'), 'no email is left under content/');
    assert.ok(!published.includes('addressHash'), 'nor any address hash');
    assert.deepEqual(JSON.parse(published), {
      post: '/2026/09/hello-world/',
      comments: [
        {
          id: 'c1',
          status: 'approved',
          author: { name: 'Ada', url: null, avatar: null },
          content: { markdown: 'Hi', html: '<p>Hi</p>' },
          someday: 'a key this version does not know',
        },
        {
          id: 'c2',
          source: 'webmention',
          author: { name: 'Grace', url: 'https://grace.example/', avatar: null },
        },
        { id: 'c3', author: { name: 'Cy', url: null, avatar: null } },
        // An entry nothing can read has no id to key an email by, so the email
        // is taken off it and not kept: there is nothing it could ever be used for.
        { author: { name: 'Nameless' } },
      ],
    });

    const privateFile = commentEmailsFile(site.dataDir, '/2026/09/hello-world/');
    assert.deepEqual(JSON.parse(await readFile(privateFile, 'utf8')), {
      comments: {
        c1: { email: 'ada@example.com', notify: true, addressHash: 'abc123' },
        c2: { addressHash: 'def456' },
      },
    });
    assert.equal((await stat(privateFile)).mode & 0o777, 0o600);

    rebuildCommentIndexes(site);
    assert.equal(site.admin.getComment('c2')?.addressHash, 'def456');
    assert.equal(site.admin.getComment('c1')?.author.email, 'ada@example.com');
    assert.equal(site.admin.getComment('c1')?.notify, true);
  });

  it('is migrated once: a second boot writes nothing', async () => {
    const site = await legacySite();

    assert.equal(migrateCommentEmails(site).files, 1);
    const content = await filesUnder(site.contentDir);
    const data = await filesUnder(site.dataDir);

    assert.equal(migrateCommentEmails(site).files, 0);
    assert.deepEqual(await filesUnder(site.contentDir), content);
    assert.deepEqual(await filesUnder(site.dataDir), data);
  });

  it('loses nothing when the boot stops between the two files', async () => {
    const site = await legacySite();
    const file = commentsFile(site.contentDir, '/2026/09/hello-world/');
    const before = readComments(site, '/2026/09/hello-world/');

    await stoppedBefore(file, () => migrateCommentEmails(site));
    assert.deepEqual(readComments(site, '/2026/09/hello-world/'), before);
    migrateCommentEmails(site);

    assert.deepEqual(readComments(site, '/2026/09/hello-world/'), before);
    assert.doesNotMatch(await readFile(file, 'utf8'), /@example\.com|addressHash/);
  });

  it('adds the hash to the email data/ already holds', async () => {
    const site = await legacySite();
    const privateFile = commentEmailsFile(site.dataDir, '/2026/09/hello-world/');
    await mkdir(path.dirname(privateFile), { recursive: true });
    await writeFile(
      privateFile,
      JSON.stringify({ comments: { c2: { email: 'grace@example.com', notify: true } } }),
    );

    migrateCommentEmails(site);

    const grace = readComments(site, '/2026/09/hello-world/')[1];
    assert.equal(grace?.author.email, 'grace@example.com');
    assert.equal(grace?.notify, true);
    assert.equal(grace?.addressHash, 'def456');
  });

  it('keeps an email data/ already holds over one somebody wrote into content/', async () => {
    const site = await legacySite();
    const privateFile = commentEmailsFile(site.dataDir, '/2026/09/hello-world/');
    await mkdir(path.dirname(privateFile), { recursive: true });
    await writeFile(
      privateFile,
      JSON.stringify({ comments: { c1: { email: 'ada@new.example', notify: false } } }),
    );

    migrateCommentEmails(site);

    assert.equal(readComments(site, '/2026/09/hello-world/')[0]?.author.email, 'ada@new.example');
    assert.equal(readComments(site, '/2026/09/hello-world/')[0]?.notify, false);
  });
});

function keyOf(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}

describe('a comment key (decision-51)', () => {
  it('is minted for a new comment: 16 lowercase hex digits, one per comment', async () => {
    const site = await records();

    const first = await addComment(site, ada());
    const second = await addComment(site, ada());

    assert.match(first.id, /^[0-9a-f]{16}$/);
    assert.match(second.id, /^[0-9a-f]{16}$/);
    assert.notEqual(first.id, second.id);
  });

  it('is the only id a comment is stored with: any other is refused, naming the file and the id', async () => {
    const site = await records();
    const file = commentsFile(site.contentDir, '/2026/09/hello-world/');

    await assert.rejects(
      addComment(site, ada({ id: '00000000-0000-4000-8000-000000000001' })),
      (error: Error) =>
        error.message.includes(file) &&
        error.message.includes('"00000000-0000-4000-8000-000000000001"'),
    );
    await assert.rejects(
      putComments(site, '/2026/09/hello-world/', [
        { ...ada(), id: 'https://old.example/?p=1#comment-2' },
      ]),
      (error: Error) =>
        error.message.includes(file) &&
        error.message.includes('"https://old.example/?p=1#comment-2"'),
    );
    await assert.rejects(addComment(site, ada({ id: 'ABCDEF0123456789' })), /not a key/);
    assert.deepEqual(readComments(site, '/2026/09/hello-world/'), [], 'nothing was written');
  });
});

describe('a migrated comment (TASK-336)', () => {
  it('keeps migrated and its origin in the file and the index, through a rebuild and a moderation', async () => {
    const site = await records();
    const note = 'https://remote.example/notes/1';
    const stored = await addComment(
      site,
      ada({ id: '0123456789abcdef', source: 'activitypub', migrated: true, origin: note }),
    );

    const [entry] = (
      JSON.parse(
        await readFile(commentsFile(site.contentDir, '/2026/09/hello-world/'), 'utf8'),
      ) as {
        comments: Record<string, unknown>[];
      }
    ).comments;
    assert.equal(entry?.['migrated'], true);
    assert.equal(entry['origin'], note);
    assert.deepEqual(site.admin.getComment(stored.id), stored);

    site.admin.replaceComments(() => []);
    rebuildCommentIndexes(site);
    assert.deepEqual(site.admin.getComment(stored.id), stored);

    const moved = await updateComment(site, stored.id, { status: 'approved' });
    assert.equal(moved?.migrated, true);
    assert.equal(moved.origin, note);
    assert.deepEqual(readComments(site, '/2026/09/hello-world/')[0]?.origin, note);
  });

  it('is the only kind that says so: a native comment’s entry has neither field', async () => {
    const site = await records();
    await addComment(site, ada());

    const source = await readFile(commentsFile(site.contentDir, '/2026/09/hello-world/'), 'utf8');
    assert.ok(!source.includes('"migrated"'));
    assert.ok(!source.includes('"origin"'));
  });
});

describe('a comment file from before keys', () => {
  const POST = '/2026/09/hello-world/';
  const FORM = '0b7c3c9e-7d6a-4a51-9d5f-6f1f2b1c0a11';
  const ANSWER = '5e1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
  const IMPORTED = 'https://old.example/?p=574#comment-32';
  const MENTION = 'aa11bb22-cc33-4d44-8e55-ff6677889900';

  async function legacySite(): Promise<CommentRecords> {
    const site = await records();
    const file = commentsFile(site.contentDir, '/2026/09/hello-world/');
    await mkdir(path.dirname(file), { recursive: true });
    const entry = (id: string, values: Record<string, unknown> = {}) => ({
      id,
      status: 'approved',
      author: { name: 'Ada', url: null, avatar: null },
      content: { markdown: 'Hi', html: '<p>Hi</p>' },
      inReplyTo: null,
      ...values,
    });
    await writeFile(
      file,
      `${JSON.stringify({
        post: POST,
        comments: [
          entry(FORM, { someday: 'a key this version does not know' }),
          entry(ANSWER, { inReplyTo: FORM }),
          entry(IMPORTED),
          entry(MENTION, {
            source: 'webmention',
            url: 'https://grace.example/reply',
            inReplyTo: `https://blog.example/comment/${FORM}/`,
          }),
        ],
      })}\n`,
    );
    const privateFile = commentEmailsFile(site.dataDir, '/2026/09/hello-world/');
    await mkdir(path.dirname(privateFile), { recursive: true });
    await writeFile(
      privateFile,
      JSON.stringify({ comments: { [FORM]: { email: 'ada@example.com', notify: true } } }),
    );
    await mkdir(path.join(site.contentDir, 'posts'), { recursive: true });
    await writeFile(
      path.join(site.contentDir, 'posts', '2026-09-05-answer.md'),
      `---\nin-reply-to: https://blog.example/comment/${FORM}/\n---\n\nSee [the other one](https://blog.example${POST}#comment-${ANSWER}).\n`,
    );
    await writeFile(
      path.join(site.contentDir, 'posts', '2026-09-06-unrelated.md'),
      '---\ntitle: Unrelated\n---\n\nNothing about comments.\n',
    );
    return site;
  }

  it('has every id that is not a key given the key of that id, and what names it follows', async () => {
    const site = await legacySite();

    assert.equal(migrateCommentKeys(site).comments, 4);

    const held = readComments(site, '/2026/09/hello-world/');
    assert.deepEqual(
      held.map((comment) => [comment.id, comment.inReplyTo]),
      [
        [keyOf(FORM), null],
        [keyOf(ANSWER), keyOf(FORM)],
        [keyOf(IMPORTED), null],
        [keyOf(MENTION), `https://blog.example/comment/${keyOf(FORM)}/`],
      ],
    );
    assert.equal(held[0]?.author.email, 'ada@example.com', 'the email follows its comment');
    assert.equal(held[0]?.notify, true);
    assert.deepEqual(
      Object.keys(
        JSON.parse(await readFile(commentEmailsFile(site.dataDir, '/2026/09/hello-world/'), 'utf8'))
          .comments,
      ),
      [keyOf(FORM)],
      'no email is left under the old id',
    );
    const published = JSON.parse(
      await readFile(commentsFile(site.contentDir, '/2026/09/hello-world/'), 'utf8'),
    );
    assert.equal(published.comments[0].someday, 'a key this version does not know');
    assert.equal(
      await readFile(path.join(site.contentDir, 'posts', '2026-09-05-answer.md'), 'utf8'),
      `---\nin-reply-to: https://blog.example/comment/${keyOf(FORM)}/\n---\n\nSee [the other one](https://blog.example${POST}#comment-${keyOf(ANSWER)}).\n`,
    );
  });

  it('is migrated once: a second boot writes nothing', async () => {
    const site = await legacySite();

    migrateCommentKeys(site);
    const content = await filesUnder(site.contentDir);
    const data = await filesUnder(site.dataDir);

    assert.equal(migrateCommentKeys(site).comments, 0);
    assert.deepEqual(await filesUnder(site.contentDir), content);
    assert.deepEqual(await filesUnder(site.dataDir), data);
  });

  it('finishes after a boot stopped between the comment file and the emails', async () => {
    const site = await legacySite();
    const privateFile = commentEmailsFile(site.dataDir, '/2026/09/hello-world/');
    const before = await readFile(privateFile, 'utf8');

    migrateCommentKeys(site);
    // As if the boot stopped before the private file was written with the new
    // key alone: it holds the old id's email and nothing else.
    await writeFile(privateFile, before);
    migrateCommentKeys(site);

    assert.deepEqual(JSON.parse(await readFile(privateFile, 'utf8')), {
      comments: { [keyOf(FORM)]: { email: 'ada@example.com', notify: true } },
    });
    assert.equal(readComments(site, '/2026/09/hello-world/')[0]?.author.email, 'ada@example.com');
  });
});

describe('a comment file somebody edited by hand', () => {
  it('is read as far as it makes sense, so one bad entry loses only itself', async () => {
    const site = await records();
    const file = commentsFile(site.contentDir, '/2026/09/hello-world/');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(
      file,
      `${JSON.stringify({
        post: '/2026/09/hello-world/',
        comments: [
          { id: 'c1', author: { name: 'Ada' }, content: { markdown: 'Hi' }, status: 'approved' },
          { author: { name: 'Nameless' } },
        ],
      })}\n`,
    );

    const held = readComments(site, '/2026/09/hello-world/');

    assert.equal(held.length, 1);
    assert.equal(held[0]?.id, 'c1');
    // Everything the entry did not say falls back to something a template can
    // print rather than to `undefined`.
    assert.equal(held[0]?.source, 'comment');
    assert.equal(held[0]?.kind, 'reply');
    assert.equal(held[0]?.author.email, null);
    assert.equal(held[0]?.content.html, '');
  });

  it('keeps an entry it cannot read, and that entry’s email, when the next comment lands', async () => {
    const site = await records();
    const file = commentsFile(site.contentDir, '/2026/09/hello-world/');
    await mkdir(path.dirname(file), { recursive: true });
    const unread = [
      { author: { name: 'Idless' }, content: { markdown: 'No id.' }, extra: [1, 2] },
      { id: '00000000000000b2', author: {}, content: { markdown: 'No name.' } },
      'a line somebody pasted',
    ];
    await writeFile(
      file,
      `${JSON.stringify({ post: '/2026/09/hello-world/', comments: unread }, null, 2)}\n`,
    );
    const privateFile = commentEmailsFile(site.dataDir, '/2026/09/hello-world/');
    await mkdir(path.dirname(privateFile), { recursive: true });
    await writeFile(
      privateFile,
      `${JSON.stringify({ comments: { '00000000000000b2': { email: 'nameless@example.com', notify: true } } })}\n`,
    );

    const added = await addComment(site, ada());

    const written = JSON.parse(await readFile(file, 'utf8')) as { comments: unknown[] };
    for (const entry of unread)
      assert.ok(written.comments.some((kept) => isDeepStrictEqual(kept, entry)));
    assert.ok(
      written.comments.some((kept) => (kept as { id?: unknown }).id === added.id),
      'and the new comment is there too',
    );
    const emails = await readFile(privateFile, 'utf8');
    assert.match(emails, /nameless@example\.com/);
    assert.match(emails, /ada@example\.com/);
  });

  async function handWritten(site: CommentRecords, comments: unknown[]): Promise<string> {
    const file = commentsFile(site.contentDir, '/2026/09/hello-world/');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `${JSON.stringify({ post: '/2026/09/hello-world/', comments })}\n`);
    rebuildCommentIndexes(site);
    return file;
  }

  async function entriesIn(file: string): Promise<unknown[]> {
    return (JSON.parse(await readFile(file, 'utf8')) as { comments: unknown[] }).comments;
  }

  const first = { id: '00000000000000a1', author: { name: 'Ada' }, status: 'approved' };
  const kept = { id: '00000000000000b2', author: {}, inReplyTo: '00000000000000a1', note: 'x' };
  const last = { id: '00000000000000c3', author: { name: 'Cy' }, status: 'approved' };

  it('keeps an entry it cannot read in its place among the others, oldest first', async () => {
    const site = await records();
    const file = await handWritten(site, ['a pasted line', first, kept, last]);

    await updateComment(site, first.id, { status: 'spam' });
    await deleteComment(site, last.id);
    await addComment(site, ada({ id: '00000000000000d4' }));

    const ids = (await entriesIn(file)).map((entry) =>
      typeof entry === 'string' ? entry : (entry as { id?: unknown }).id,
    );
    assert.deepEqual(ids, ['a pasted line', first.id, kept.id, '00000000000000d4']);
  });

  it('keeps an entry it cannot read in its place when the comment before it goes', async () => {
    const site = await records();
    const file = await handWritten(site, [first, kept, last]);

    await deleteComment(site, first.id);

    const ids = (await entriesIn(file)).map((entry) => (entry as { id?: unknown }).id);
    assert.deepEqual(ids, [kept.id, last.id]);
  });

  it('renames what an entry it cannot read answers, touching nothing else in it', async () => {
    const site = await records();
    const file = await handWritten(site, [first, kept, last]);

    await renameComments(site, '/2026/09/hello-world/', new Map([[first.id, 'aaaaaaaaaaaaaaaa']]));

    const entries = await entriesIn(file);
    assert.deepEqual(entries[1], { ...kept, inReplyTo: 'aaaaaaaaaaaaaaaa' });
    assert.equal((entries[0] as { id?: unknown }).id, 'aaaaaaaaaaaaaaaa');
  });

  it('takes comments and moderation beside an entry whose id is not a key', async () => {
    const site = await records();
    const file = await handWritten(site, [{ ...first, id: 'note-1' }, last]);

    const added = await addComment(site, ada());
    await updateComment(site, 'note-1', { status: 'spam' });

    assert.deepEqual(
      (await entriesIn(file)).map((entry) => (entry as { id?: unknown }).id),
      ['note-1', last.id, added.id],
    );
    assert.equal(readComments(site, '/2026/09/hello-world/')[0]?.status, 'spam');
  });

  it('refuses to rename a comment to an id that is not a key', async () => {
    const site = await records();
    const file = await handWritten(site, [first]);
    const before = await readFile(file, 'utf8');

    await assert.rejects(
      renameComments(site, '/2026/09/hello-world/', new Map([[first.id, 'note-1']])),
      /"note-1" is not a key/,
    );
    assert.equal(await readFile(file, 'utf8'), before);
  });

  it('refuses to rename a comment to the id an entry it cannot read holds', async () => {
    const site = await records();
    const file = await handWritten(site, [first, kept, last]);
    const before = await readFile(file, 'utf8');

    await assert.rejects(
      renameComments(site, '/2026/09/hello-world/', new Map([[last.id, kept.id]])),
      /cannot take id "00000000000000b2"/,
    );
    assert.equal(await readFile(file, 'utf8'), before);
  });
});

describe('renaming comments', () => {
  const POST = '/2026/09/hello-world/';
  const [from, to] = ['1111111111111111', '2222222222222222'];

  it('keeps every email when it stops between its writes and is run again', async () => {
    const site = await records();
    await addComment(site, ada({ id: from, notify: true }));
    const rename = () => renameComments(site, POST, new Map([[from, to]]));

    await stoppedBefore(commentsFile(site.contentDir, POST), rename);
    assert.equal(readComments(site, POST)[0]?.id, from);
    assert.equal(readComments(site, POST)[0]?.author.email, 'ada@example.com');
    await rename();

    const [held] = readComments(site, POST);
    assert.equal(held?.id, to);
    assert.equal(held?.author.email, 'ada@example.com');
    assert.equal(held?.notify, true);
    const kept = JSON.parse(await readFile(commentEmailsFile(site.dataDir, POST), 'utf8'));
    assert.deepEqual(Object.keys(kept.comments), [to], 'no email is left under the old id');
  });

  it('keeps every email when it stops and another comment lands before it runs again', async () => {
    const site = await records();
    await addComment(site, ada({ id: from }));
    const rename = () => renameComments(site, POST, new Map([[from, to]]));

    await stoppedBefore(commentsFile(site.contentDir, POST), rename);
    await addComment(site, ada({ author: { ...ada().author, email: 'grace@example.com' } }));
    await rename();

    assert.deepEqual(
      readComments(site, POST).map((comment) => comment.author.email),
      ['ada@example.com', 'grace@example.com'],
    );
  });
});

describe('moderating one comment twice at once', () => {
  it('moves it once and corrects the checker once', async () => {
    const site = await records();
    const { id } = await addComment(site, ada({ status: 'spam' }));
    let corrections = 0;
    const approve = () =>
      moderateComment({
        records: site,
        id,
        action: 'approve',
        seen: undefined,
        remove: async (from, comment) => {
          await deleteComment(from, comment.id);
        },
        applyEdit: () => Promise.resolve(),
        baseUrl: 'https://blog.example',
        checker: {
          check: () => 'unknown',
          reportHam: () => {
            corrections += 1;
          },
        },
      });

    const outcomes = await Promise.all([approve(), approve()]);

    assert.deepEqual(
      outcomes.map((outcome) => outcome.kind),
      ['moved', 'unchanged'],
    );
    assert.equal(corrections, 1);
    assert.equal(site.admin.getComment(id)?.status, 'approved');
  });
});

describe('a comment or email file that does not parse', () => {
  async function damage(file: string): Promise<string> {
    const damaged = (await readFile(file, 'utf8')).replace(/\n}\n$/, ',\n}\n');
    assert.throws(() => JSON.parse(damaged));
    await writeFile(file, damaged);
    return damaged;
  }

  function warnings<T>(task: () => T): { result: T; warned: string[] } {
    const warned: string[] = [];
    const warn = console.warn;
    console.warn = (line: string) => warned.push(line);
    try {
      return { result: task(), warned };
    } finally {
      console.warn = warn;
    }
  }

  const noEmail = (): NewComment => ada({ author: { ...ada().author, email: null } });

  it('refuses a new comment and leaves the comment file as it was', async () => {
    const site = await records();
    await addComment(site, ada());
    const file = commentsFile(site.contentDir, '/2026/09/hello-world/');
    const damaged = await damage(file);

    await assert.rejects(addComment(site, noEmail()), (error: Error) =>
      error.message.includes(file),
    );

    assert.equal(await readFile(file, 'utf8'), damaged);
  });

  it('keeps a private email file, byte for byte, when another comment lands on the post', async () => {
    const site = await records();
    await addComment(site, ada());
    const privateFile = commentEmailsFile(site.dataDir, '/2026/09/hello-world/');
    const damaged = await damage(privateFile);

    await assert.rejects(addComment(site, noEmail()), (error: Error) =>
      error.message.includes(privateFile),
    );

    assert.equal(await readFile(privateFile, 'utf8'), damaged);
  });

  it('refuses a comment file that parses but is not an object of comments', async () => {
    const site = await records();
    const file = commentsFile(site.contentDir, '/2026/09/hello-world/');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, '{"post": "/2026/09/hello-world/", "comments": {}}\n');

    await assert.rejects(addComment(site, noEmail()));

    assert.equal(
      await readFile(file, 'utf8'),
      '{"post": "/2026/09/hello-world/", "comments": {}}\n',
    );
  });

  it('is skipped by the index rebuild, which indexes every other post and names the file', async () => {
    const site = await records();
    await addComment(site, ada());
    const other = await addComment(site, ada({ permalink: '/2026/09/second-post/' }));
    const file = commentsFile(site.contentDir, '/2026/09/hello-world/');
    await damage(file);

    const { result: report, warned } = warnings(() => rebuildCommentIndexes(site));

    assert.equal(report.comments, 1);
    assert.deepEqual(
      site.admin.listComments({}).map((comment) => comment.id),
      [other.id],
    );
    assert.equal(warned.length, 1);
    assert.ok(warned[0]?.includes(file));
  });

  it('is left alone by the boot that moves emails out of a comment file', async () => {
    const site = await records();
    const file = commentsFile(site.contentDir, '/2026/09/hello-world/');
    await mkdir(path.dirname(file), { recursive: true });
    const legacy = `${JSON.stringify({
      post: '/2026/09/hello-world/',
      comments: [{ id: 'c1', author: { name: 'Ada', email: 'ada@example.com' }, notify: true }],
    })}\n`;
    await writeFile(file, legacy);
    const privateFile = commentEmailsFile(site.dataDir, '/2026/09/hello-world/');
    await mkdir(path.dirname(privateFile), { recursive: true });
    await writeFile(privateFile, '{"comments": {"c0": {"email": "grace@example.com"},}}\n');

    const { warned } = warnings(() => migrateCommentEmails(site));

    assert.ok(warned[0]?.includes(privateFile));
    assert.equal(
      await readFile(privateFile, 'utf8'),
      '{"comments": {"c0": {"email": "grace@example.com"},}}\n',
    );
    assert.equal(await readFile(file, 'utf8'), legacy);
  });
});

describe('an author link in a comment file', () => {
  it('is read only when it is an http or https address', async () => {
    const site = await records();
    const file = commentsFile(site.contentDir, '/2026/09/hello-world/');
    await mkdir(path.dirname(file), { recursive: true });
    const entry = (id: string, url: string, avatar: string) => ({
      id,
      author: { name: 'Ada', url, avatar },
      content: { markdown: 'Hi' },
      status: 'approved',
    });
    await writeFile(
      file,
      `${JSON.stringify({
        post: '/2026/09/hello-world/',
        comments: [
          entry('c1', 'javascript:alert(1)', 'data:image/png;base64,AAAA'),
          entry('c2', 'https://ada.example/', 'http://ada.example/me.jpg'),
          entry('c3', 'ada.example', '/me.jpg'),
        ],
      })}\n`,
    );

    const held = readComments(site, '/2026/09/hello-world/').map(({ author }) => [
      author.url,
      author.avatar,
    ]);

    assert.deepEqual(held, [
      [null, null],
      ['https://ada.example/', 'http://ada.example/me.jpg'],
      [null, null],
    ]);
  });

  it('is not written by an import, nor indexed, when it is not one', async () => {
    const site = await records();
    const imported = {
      ...ada({ author: { ...ada().author, url: 'javascript:alert(1)', avatar: 'data:,x' } }),
      id: '00000000000000a1',
    };

    await putComments(site, '/2026/09/hello-world/', [imported]);

    const { author } = site.admin.getComment(imported.id) ?? {};
    assert.deepEqual([author?.url, author?.avatar], [null, null]);
    assert.doesNotMatch(
      await readFile(commentsFile(site.contentDir, '/2026/09/hello-world/'), 'utf8'),
      /javascript:|data:/,
    );
  });

  it('is not written, nor indexed, when it is not one', async () => {
    const site = await records();

    const stored = await addComment(
      site,
      ada({ author: { name: 'Ada', url: 'javascript:alert(1)', email: null, avatar: 'data:,x' } }),
    );
    await updateComment(site, stored.id, {
      author: { name: 'Ada', url: 'javascript:alert(2)', email: null, avatar: null },
    });

    assert.equal(stored.author.url, null);
    assert.equal(stored.author.avatar, null);
    assert.equal(site.admin.getComment(stored.id)?.author.url, null);
    assert.doesNotMatch(
      await readFile(commentsFile(site.contentDir, '/2026/09/hello-world/'), 'utf8'),
      /javascript:|data:/,
    );
  });
});

/**
 * The intake, driven through its own interface.
 *
 * Everything below hands {@link intakeComment} a proposed comment and reads
 * what became of it: the file, the index, and the messages a memory mail
 * provider was given. No HTTP, no form parsing and no webmention fetching —
 * those are the callers' half, and they have site-level tests of their own.
 */

/** A checker that answers whatever this test told it to, and remembers. */
interface RememberingChecker extends CommentChecker {
  /** Every submission it was shown, in order. */
  readonly seen: CommentSubmission[];
}

/** One that always says the same thing, or always throws. */
function checkerSaying(answer: CommentVerdict | Error): RememberingChecker {
  const seen: CommentSubmission[] = [];
  return {
    seen,
    check(submission) {
      seen.push(submission);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}

/** One that runs `meanwhile` before it answers, as a moderator acting during a slow check. */
function checkerMeanwhile(meanwhile: () => Promise<void>, answer: CommentVerdict): CommentChecker {
  return {
    async check() {
      await meanwhile();
      return answer;
    },
  };
}

/** What one intake is handed, on top of the defaults below. */
interface Taking {
  /** Where the comment came from. */
  origin?: IntakeCommentOptions['origin'] | undefined;
  /** What is different about the comment itself. */
  comment?: Partial<ProposedComment> | undefined;
  /** The checker, when this test has one. */
  checker?: CommentChecker | undefined;
  /** Where the submission came from, unhashed. */
  address?: string | undefined;
}

/** A site the intake can be driven against. */
interface IntakeSite extends CommentRecords {
  /** Where the salt, the signing secret and the users live. */
  dataDir: string;
  /** Every message the notices actually produced. */
  provider: MemoryMailProvider;
  /** Take one comment, and wait for whatever mail it set off. */
  take(taking?: Taking): Promise<CommentIntakeOutcome>;
}

/** A comment on `hello-world` as a caller proposes it, judged by nobody yet. */
function proposal(overrides: Partial<ProposedComment> = {}): ProposedComment {
  return {
    permalink: '/2026/09/hello-world/',
    source: 'comment',
    kind: 'reply',
    author: {
      name: 'Ada Lovelace',
      url: 'https://ada.example/',
      email: 'ada@example.com',
      avatar: null,
    },
    content: { markdown: 'Good post.', html: '<p>Good post.</p>\n' },
    submitted: '2026-09-04T10:00:00.000Z',
    inReplyTo: null,
    url: null,
    notify: false,
    ...overrides,
  };
}

/** The same, as a page that links here would propose it. */
function mention(overrides: Partial<ProposedComment> = {}): ProposedComment {
  return proposal({
    source: 'webmention',
    kind: 'mention',
    author: { name: 'Grace Hopper', url: 'https://grace.example/', email: null, avatar: null },
    content: { markdown: 'Somebody wrote about this', html: '<p>Somebody wrote about this</p>' },
    url: 'https://grace.example/2026/09/about-that/',
    ...overrides,
  });
}

/** The files, the index, one moderator with an address, and mail in a list. */
async function intakeSite(): Promise<IntakeSite> {
  const dataDir = await temporaryDir();
  const contentDir = await temporaryDir();
  const admin = openAdminStore({ dataDir });
  const store = openContentStore({ dataDir });
  openStores.push(admin, store);

  const provider = createMemoryMailProvider();
  const mail = createMailService({
    config: {
      baseUrl: BASE_URL,
      contentDir,
      dataDir,
      themesDir: path.join(contentDir, 'themes'),
      watch: false,
      now: systemClock,
    },
    settings: settingsOver({ contentDir, dataDir }),
    provider,
    backoffMs: () => 0,
    logger: { info: () => {}, warn: () => {} },
  });
  const notices = createCommentNotifier({
    admin,
    store,
    mail,
    config: { baseUrl: BASE_URL, dataDir, now: () => new Date('2026-09-04T12:00:00.000Z') },
  });

  writeUsers(dataDir, [{ username: 'moderator', email: 'moderator@example.com' }]);

  const records: CommentRecords = { admin, contentDir, dataDir };

  return {
    admin,
    contentDir,
    dataDir,
    provider,
    async take(taking: Taking = {}) {
      const outcome = await intakeComment({
        records,
        origin: taking.origin ?? 'form',
        comment: proposal(taking.comment),
        post: { title: 'Hello world', url: `${BASE_URL}/2026/09/hello-world/` },
        dataDir,
        baseUrl: BASE_URL,
        notices,
        ...(taking.checker === undefined ? {} : { checker: taking.checker }),
        ...(taking.address === undefined ? {} : { address: taking.address }),
        logger: { warn: () => {} },
      });
      await notices.settled();
      await mail.settled();
      return outcome;
    },
  };
}

/** Where the site in these tests is. */
const BASE_URL = 'https://blog.example';

/** The one comment that was stored, or a failed assertion saying none was. */
function onlyStored(outcome: CommentIntakeOutcome): PostComment {
  assert.equal(outcome.kind, 'stored');
  assert.ok(outcome.kind === 'stored');
  return outcome.comment;
}

describe('the comment intake', () => {
  it('holds a stranger’s comment and tells the moderators once', async () => {
    const site = await intakeSite();

    const stored = onlyStored(await site.take());

    assert.equal(stored.status, 'pending');
    assert.equal(readComments(site, '/2026/09/hello-world/')[0]?.status, 'pending');
    assert.equal(site.admin.getComment(stored.id)?.status, 'pending');
    assert.equal(site.provider.sent.length, 1);
    assert.deepEqual(
      site.provider.sent[0]?.to.map((recipient) => recipient.address),
      ['moderator@example.com'],
    );
  });

  it('approves an author a moderator has let through before, and says it is published', async () => {
    const site = await intakeSite();
    await addComment(site, ada({ status: 'approved' }));
    site.provider.clear();

    const stored = onlyStored(await site.take());

    assert.equal(stored.status, 'approved');
    assert.equal(site.provider.sent.length, 1);
    assert.doesNotMatch(site.provider.sent[0]?.text ?? '', /\/_geekity\//, 'nothing to moderate');
  });

  it('holds a comment with no email, named like an approved webmention author', async () => {
    const site = await intakeSite();
    await addComment(site, { ...mention(), status: 'approved', addressHash: null });

    const stored = onlyStored(
      await site.take({
        comment: proposal({
          author: { name: 'Grace Hopper', url: null, email: null, avatar: null },
        }),
      }),
    );

    assert.equal(stored.status, 'pending');
  });

  it('holds a comment with no email, named like an approved commenter who gave none', async () => {
    const site = await intakeSite();
    const author = { name: 'Jane', url: null, email: null, avatar: null };
    await addComment(site, ada({ status: 'approved', author }));

    const stored = onlyStored(await site.take({ comment: proposal({ author }) }));

    assert.equal(stored.status, 'pending');
  });

  it('holds a comment that matches an imported comment by a site user', async () => {
    const site = await intakeSite();
    await addComment(site, ada({ status: 'approved', migrated: true, user: 'ada' }));

    const stored = onlyStored(await site.take());

    assert.equal(stored.status, 'pending');
  });

  it('drops an author link that is not a web address before anything reads it', async () => {
    const site = await intakeSite();
    const checker = checkerSaying('ham');
    const author = { name: 'Grace', url: 'javascript:alert(1)', email: null, avatar: 'data:,x' };
    const sent = { origin: 'webmention' as const, comment: mention({ author }) };

    const stored = onlyStored(await site.take({ ...sent, checker }));
    const again = onlyStored(await site.take(sent));

    assert.deepEqual([stored.author.url, stored.author.avatar], [null, null]);
    assert.equal(checker.seen[0]?.comment.author.url, null);
    assert.equal(again.status, 'approved', 'the same words sent again keep their approval');
  });

  it('hashes the address rather than storing it', async () => {
    const site = await intakeSite();

    const stored = onlyStored(await site.take({ address: '198.51.100.7' }));

    assert.ok(stored.addressHash !== null);
    assert.doesNotMatch(stored.addressHash, /198\.51\.100\.7/);
    assert.equal(readComments(site, '/2026/09/hello-world/')[0]?.addressHash, stored.addressHash);
  });

  it('files what a checker calls spam, and tells nobody about it', async () => {
    const site = await intakeSite();

    const stored = onlyStored(await site.take({ checker: checkerSaying('spam') }));

    assert.equal(stored.status, 'spam');
    assert.equal(site.provider.sent.length, 0);
  });

  it('lets a comment a checker calls ham past the queue, and says it is published', async () => {
    const site = await intakeSite();

    const stored = onlyStored(await site.take({ checker: checkerSaying('ham') }));

    assert.equal(stored.status, 'approved');
    assert.equal(site.provider.sent.length, 1);
    assert.doesNotMatch(site.provider.sent[0]?.text ?? '', /\/_geekity\//, 'nothing to moderate');
  });

  it('tells whoever a comment answers when it is approved on arrival', async () => {
    const site = await intakeSite();
    const parent = await addComment(site, ada({ status: 'approved', notify: true }));
    site.provider.clear();

    const stored = onlyStored(
      await site.take({
        checker: checkerSaying('ham'),
        comment: proposal({
          author: { name: 'Grace Hopper', url: null, email: 'grace@example.com', avatar: null },
          content: { markdown: 'Thanks.', html: '<p>Thanks.</p>\n' },
          inReplyTo: parent.id,
        }),
      }),
    );

    assert.equal(stored.status, 'approved');
    assert.deepEqual(
      site.provider.sent.flatMap((message) => message.to.map((to) => to.address)).sort(),
      ['ada@example.com', 'moderator@example.com'],
      'the commenter it answers, and the moderator who never saw it',
    );
  });

  it('stores nothing at all for a checker that says discard', async () => {
    const site = await intakeSite();

    const outcome = await site.take({ checker: checkerSaying('discard') });

    assert.deepEqual(outcome, { kind: 'discarded', removed: false });
    assert.deepEqual(readComments(site, '/2026/09/hello-world/'), []);
    assert.deepEqual(site.admin.listComments({}), []);
    assert.equal(site.provider.sent.length, 0);
  });

  it('treats a checker that will not answer as no opinion', async () => {
    const site = await intakeSite();
    const checker = checkerSaying(new Error('the service is down'));

    const stored = onlyStored(await site.take({ checker }));

    assert.equal(checker.seen.length, 1);
    assert.equal(stored.status, 'pending');
  });

  it('shows the checker the comment as it would be stored, and its post', async () => {
    const site = await intakeSite();
    const checker = checkerSaying('unknown');

    await site.take({ checker, address: '198.51.100.7' });

    const submission = checker.seen[0];
    assert.equal(submission?.comment.source, 'comment');
    assert.equal(submission?.comment.status, 'pending');
    assert.equal(submission?.comment.author.name, 'Ada Lovelace');
    assert.equal(submission?.address, '198.51.100.7');
    assert.deepEqual(submission?.post, {
      slug: 'hello-world',
      title: 'Hello world',
      url: `${BASE_URL}/2026/09/hello-world/`,
    });
    assert.equal(submission?.baseUrl, BASE_URL);
  });

  it('holds a webmention whatever the site would have done with a comment', async () => {
    const site = await intakeSite();
    // Ada has been approved before; a page of hers linking here still waits,
    // because a webmention is a page rather than a person the site knows.
    await addComment(site, ada({ status: 'approved' }));
    site.provider.clear();

    const stored = onlyStored(await site.take({ origin: 'webmention', comment: mention() }));

    assert.equal(stored.status, 'pending');
    assert.equal(stored.source, 'webmention');
    assert.equal(site.provider.sent.length, 1);
  });

  it('tells the checker a webmention is one', async () => {
    const site = await intakeSite();
    const checker = checkerSaying('unknown');

    await site.take({ origin: 'webmention', comment: mention(), checker });

    assert.equal(checker.seen[0]?.comment.source, 'webmention');
  });

  it('files a webmention a checker calls spam, and approves one it calls ham', async () => {
    const spam = await intakeSite();
    assert.equal(
      onlyStored(
        await spam.take({
          origin: 'webmention',
          comment: mention(),
          checker: checkerSaying('spam'),
        }),
      ).status,
      'spam',
    );

    const ham = await intakeSite();
    assert.equal(
      onlyStored(
        await ham.take({ origin: 'webmention', comment: mention(), checker: checkerSaying('ham') }),
      ).status,
      'approved',
    );
  });

  it('rewrites the one a source already sent rather than adding a second, and says so', async () => {
    const site = await intakeSite();
    const first = onlyStored(await site.take({ origin: 'webmention', comment: mention() }));
    site.provider.clear();

    const outcome = await site.take({
      origin: 'webmention',
      comment: mention({ kind: 'reply', content: { markdown: 'Edited', html: '<p>Edited</p>' } }),
    });

    assert.equal(outcome.kind, 'stored');
    assert.ok(outcome.kind === 'stored');
    assert.equal(outcome.created, false);
    assert.equal(outcome.comment.id, first.id);
    assert.equal(outcome.comment.content.markdown, 'Edited');
    assert.equal(readComments(site, '/2026/09/hello-world/').length, 1);
    // The links in the first notice do not approve these words.
    assert.equal(site.provider.sent.length, 1);
    assert.match(site.provider.sent[0]?.text ?? '', /Edited/);
  });

  it('keys a webmention by its source and the post it was sent to', async () => {
    const site = await intakeSite();
    const source = 'https://grace.example/2026/09/about-that/';

    const here = onlyStored(await site.take({ origin: 'webmention', comment: mention() }));
    const there = onlyStored(
      await site.take({
        origin: 'webmention',
        comment: mention({ permalink: '/2026/09/another/' }),
      }),
    );

    assert.equal(here.id, keyOf(`${source} /2026/09/hello-world/`));
    assert.equal(there.id, keyOf(`${source} /2026/09/another/`));
    assert.equal(
      site.admin.getComment(here.id)?.permalink,
      '/2026/09/hello-world/',
      'one page, two mentions',
    );
    assert.equal(site.admin.getComment(there.id)?.permalink, '/2026/09/another/');
  });

  it('keeps a moderator’s decision when a source sends its webmention again', async () => {
    const site = await intakeSite();
    const first = onlyStored(await site.take({ origin: 'webmention', comment: mention() }));
    await updateComment(site, first.id, { status: 'approved' });

    for (const verdict of ['unknown', 'ham'] as const) {
      const outcome = await site.take({
        origin: 'webmention',
        comment: mention(),
        checker: checkerSaying(verdict),
      });
      assert.equal(onlyStored(outcome).status, 'approved');
    }
  });

  it('moves an approved webmention only when the fresh verdict is spam', async () => {
    const site = await intakeSite();
    const first = onlyStored(await site.take({ origin: 'webmention', comment: mention() }));
    await updateComment(site, first.id, { status: 'approved' });

    const outcome = await site.take({
      origin: 'webmention',
      comment: mention(),
      checker: checkerSaying('spam'),
    });

    assert.equal(onlyStored(outcome).status, 'spam');
  });

  it('keeps what a moderator decided while the checker was still answering', async () => {
    const site = await intakeSite();
    const first = onlyStored(await site.take({ origin: 'webmention', comment: mention() }));

    const outcome = await site.take({
      origin: 'webmention',
      comment: mention(),
      checker: checkerMeanwhile(async () => {
        await updateComment(site, first.id, { status: 'approved' });
      }, 'unknown'),
    });

    assert.equal(onlyStored(outcome).status, 'approved');
    assert.equal(readComments(site, '/2026/09/hello-world/')[0]?.status, 'approved');
  });

  it('decides an approval again when it was made during the check of other words', async () => {
    const site = await intakeSite();
    const first = onlyStored(await site.take({ origin: 'webmention', comment: mention() }));

    const outcome = await site.take({
      origin: 'webmention',
      comment: mention({ content: { markdown: 'Other words', html: '<p>Other words</p>' } }),
      checker: checkerMeanwhile(async () => {
        await updateComment(site, first.id, { status: 'approved' });
      }, 'unknown'),
    });

    assert.equal(onlyStored(outcome).status, 'pending');
    assert.match(site.provider.sent.at(-1)?.text ?? '', /Other words/);
  });

  it('keeps a moderator’s spam made during the check of an approved one that now says something else', async () => {
    const site = await intakeSite();
    const first = onlyStored(await site.take({ origin: 'webmention', comment: mention() }));
    await updateComment(site, first.id, { status: 'approved' });
    const before = site.provider.sent.length;

    const outcome = await site.take({
      origin: 'webmention',
      comment: mention({ content: { markdown: 'Other words', html: '<p>Other words</p>' } }),
      checker: checkerMeanwhile(async () => {
        await updateComment(site, first.id, { status: 'spam' });
      }, 'unknown'),
    });

    assert.equal(onlyStored(outcome).status, 'spam');
    assert.equal(readComments(site, '/2026/09/hello-world/')[0]?.status, 'spam');
    assert.equal(site.provider.sent.length, before, 'and nobody is told it waits');
  });

  it('takes the webmention it already held away when a checker says discard', async () => {
    const site = await intakeSite();
    const first = onlyStored(await site.take({ origin: 'webmention', comment: mention() }));

    const outcome = await site.take({
      origin: 'webmention',
      comment: mention(),
      checker: checkerSaying('discard'),
    });

    assert.deepEqual(outcome, { kind: 'discarded', removed: true });
    assert.deepEqual(readComments(site, '/2026/09/hello-world/'), []);
    assert.equal(site.admin.getComment(first.id), undefined);
  });
});
