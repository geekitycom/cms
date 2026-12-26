import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { after, describe, it } from 'node:test';

import type { Document } from '../content/document.ts';
import type { DocumentLookup } from '../content/store.ts';
import { openAdminStore } from '../store/admin-store.ts';
import type { AdminStore } from '../store/admin-store.ts';
import {
  addComment,
  commentsFile,
  deleteComment,
  followMovedComments,
  putComments,
  renameComments,
  rewriteComments,
  updateComment,
} from './records.ts';
import type { CommentRecords, NewComment } from './records.ts';

const HOLDER = path.join(
  import.meta.dirname,
  '..',
  'files',
  '__fixtures__',
  'hold-locks-process.ts',
);

const HERE = '/2026/09/hello-world/';
const THERE = '/2026/09/moved-world/';

const directories: string[] = [];
const stores: AdminStore[] = [];

after(async () => {
  for (const store of stores) store.close();
  await Promise.all(directories.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function temporaryDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'geekity-comment-lock-'));
  directories.push(dir);
  return dir;
}

function comment(id: string, permalink = HERE): NewComment & { id: string } {
  return {
    id,
    permalink,
    source: 'comment',
    kind: 'reply',
    status: 'pending',
    author: { name: 'Ada', url: null, email: 'ada@example.com', avatar: null },
    content: { markdown: 'Good post.', html: '<p>Good post.</p>\n' },
    submitted: '2026-09-04T10:00:00.000Z',
    addressHash: null,
    inReplyTo: null,
    url: null,
    notify: false,
  };
}

const HELD = 'aaaaaaaaaaaaaaaa';
const NEW = 'bbbbbbbbbbbbbbbb';

const moved = { path: 'posts/hello.md', permalink: THERE, redirectFrom: [HERE] } as Document;
const movedPosts = {
  getByPermalink: (permalink: string) => (permalink === THERE ? moved : undefined),
  getByFormerPermalink: (permalink: string) => (permalink === HERE ? moved : undefined),
  getByPath: () => undefined,
} as unknown as DocumentLookup;

const WRITERS: readonly {
  readonly name: string;
  readonly lockedPermalink: string;
  readonly write: (records: CommentRecords) => Promise<unknown>;
}[] = [
  { name: 'add', lockedPermalink: HERE, write: (site) => addComment(site, comment(NEW)) },
  { name: 'put', lockedPermalink: HERE, write: (site) => putComments(site, HERE, [comment(NEW)]) },
  {
    name: 'put, taking the comment off its other post',
    lockedPermalink: HERE,
    write: (site) => putComments(site, THERE, [comment(HELD, THERE)]),
  },
  {
    name: 'rename',
    lockedPermalink: HERE,
    write: (site) => renameComments(site, HERE, new Map([[HELD, NEW]])),
  },
  {
    name: 'update',
    lockedPermalink: HERE,
    write: (site) => updateComment(site, HELD, { status: 'approved' }),
  },
  { name: 'delete', lockedPermalink: HERE, write: (site) => deleteComment(site, HELD) },
  {
    name: 'rewrite',
    lockedPermalink: HERE,
    write: (site) => rewriteComments(site, HERE, (entry) => ({ ...entry, status: 'spam' })),
  },
  {
    name: 'follow, from the old permalink',
    lockedPermalink: HERE,
    write: (site) => followMovedComments(site, movedPosts, moved),
  },
  {
    name: 'follow, to the new permalink',
    lockedPermalink: THERE,
    write: (site) => followMovedComments(site, movedPosts, moved),
  },
];

const contentsOf = (file: string) => readFile(file, 'utf8').catch(() => null);

describe('a comment file another process holds the lock file of', () => {
  it('is not written by any writer until the lock file is released, and then is', async () => {
    const waiting = await Promise.all(
      WRITERS.map(async (writer) => {
        const admin = openAdminStore({ dataDir: await temporaryDir() });
        stores.push(admin);
        const site = { admin, contentDir: await temporaryDir(), dataDir: await temporaryDir() };
        await addComment(site, comment(HELD));
        const file = commentsFile(site.contentDir, writer.lockedPermalink);
        return { ...writer, site, file, before: await contentsOf(file) };
      }),
    );
    const named = (contents: readonly unknown[]) =>
      Object.fromEntries(waiting.map(({ name }, index) => [name, contents[index]]));

    const holder = spawn(process.execPath, [HOLDER, ...waiting.map(({ file }) => file)], {
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    const exited = once(holder, 'exit');
    const lines = createInterface({ input: holder.stdout })[Symbol.asyncIterator]();
    assert.equal((await lines.next()).value, 'held');

    const writes = waiting.map(({ site, write }) => write(site));
    holder.stdin.end();
    const atRelease = JSON.parse(String((await lines.next()).value)) as unknown[];
    await Promise.all(writes);
    assert.deepEqual(await exited, [0, null]);

    assert.deepEqual(named(atRelease), named(waiting.map(({ before }) => before)));
    for (const { name, file, before, site } of waiting) {
      assert.notEqual(await contentsOf(file), before, `${name} wrote nothing in the end`);
      const left = await readdir(path.dirname(file));
      assert.deepEqual(
        left.filter((entry) => !entry.endsWith('.json')),
        [],
        `${name} left its lock file in ${site.contentDir}`,
      );
    }
  });
});
