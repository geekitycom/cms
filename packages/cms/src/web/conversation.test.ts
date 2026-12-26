import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { openAdminStore } from '../store/admin-store.ts';
import type { AdminStore, CommentStatus, NewInboxActivity } from '../store/admin-store.ts';
import { openContentStore } from '../content/index.ts';
import type { ContentStore } from '../content/store.ts';
import { parseDocument } from '../content/parser.ts';
import type { Document } from '../content/document.ts';
import { authorizeQuote } from '../federation/quotes.ts';
import { createCms } from '../index.ts';
import type { Cms } from '../index.ts';
import { createConversation } from './conversation.ts';
import type { ConversationReader, Interaction, ThreadReply } from '../comments/conversation.ts';
import { avatarHref } from '../avatars/avatars.ts';
import { DEFAULT_SITE_SETTINGS } from '../site/settings.ts';

const temporaryDirs: string[] = [];
const stores: (AdminStore | ContentStore)[] = [];
const started: Cms[] = [];

after(async () => {
  for (const instance of started) await instance.close();
  for (const store of stores) store.close();
  await Promise.all(temporaryDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A directory of this test's own, swept when the file is done. */
async function temporaryDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  temporaryDirs.push(dir);
  return dir;
}

/** What one post's conversation is read out of: both indexes, over one database. */
async function reader(): Promise<{
  admin: AdminStore;
  posts: ContentStore;
  contentDir: string;
  conversation: ConversationReader;
}> {
  const dataDir = await temporaryDir('geekity-conversation-');
  const contentDir = await temporaryDir('geekity-conversation-content-');
  const admin = openAdminStore({ dataDir });
  const posts = openContentStore({ dataDir, baseUrl: BASE_URL });
  stores.push(admin, posts);
  return {
    admin,
    posts,
    contentDir,
    conversation: createConversation({
      admin,
      store: posts,
      contentDir,
      baseUrl: BASE_URL,
      users: () => [],
    }),
  };
}

const BASE_URL = 'https://blog.example';

/** The post every test here is about, and the id the fediverse knows it by. */
const POST = 'https://blog.example/2026/09/hello/';

function visible(reply: ThreadReply | undefined): Interaction | undefined {
  assert.ok(reply === undefined || !('withheld' in reply), 'a visible reply');
  return reply;
}

function hello(): Document {
  return parseDocument(
    [
      '---',
      'title: Hello',
      "date: '2026-09-02T09:00:00Z'",
      'permalink: /2026/09/hello/',
      '---',
      '',
    ].join('\n'),
    { path: 'posts/2026-09-02-hello.md' },
  );
}

/** What a reply looks like once the inbox has logged it. */
interface ReplyOptions {
  /** The object the note answers: the post, or another note. */
  inReplyTo: string;
  /** The note's own id. */
  id: string;
  /** Who wrote it. */
  actor?: string;
  /** The note's content, as the remote server rendered it. */
  content?: string;
  /** When the note says it was published. */
  published?: string;
  /** Where the note can be read on its own server. */
  url?: string;
  /** When the log stamped it. */
  receivedAt?: string;
}

/**
 * Log one reply the way the inbox logs one: a compacted `Create` of a `Note`,
 * the shape Fedify writes.
 */
function logReply(admin: AdminStore, options: ReplyOptions): void {
  const actor = options.actor ?? 'https://remote.example/users/ada';
  const activityId = `${options.id}/activity`;

  admin.logInboxActivity({
    activityId,
    activityType: 'Create',
    actorId: actor,
    objectId: options.id,
    ...(options.receivedAt === undefined ? {} : { receivedAt: options.receivedAt }),
    json: JSON.stringify({
      '@context': 'https://www.w3.org/ns/activitystreams',
      id: activityId,
      type: 'Create',
      actor,
      object: {
        id: options.id,
        type: 'Note',
        attributedTo: actor,
        content: options.content ?? '<p>Good post.</p>',
        inReplyTo: options.inReplyTo,
        ...(options.published === undefined ? {} : { published: options.published }),
        ...(options.url === undefined ? {} : { url: options.url }),
      },
    }),
  });
}

/** Log a `Like` or an `Announce` of an object. */
function logReaction(
  admin: AdminStore,
  type: 'Like' | 'Announce',
  options: { id: string; actor: string; object?: string; receivedAt?: string },
): void {
  const object = options.object ?? POST;
  admin.logInboxActivity({
    activityId: options.id,
    activityType: type,
    actorId: options.actor,
    objectId: object,
    ...(options.receivedAt === undefined ? {} : { receivedAt: options.receivedAt }),
    json: JSON.stringify({
      '@context': 'https://www.w3.org/ns/activitystreams',
      id: options.id,
      type,
      actor: options.actor,
      object,
    }),
  });
}

describe('a post’s conversation', () => {
  it('reads the replies the inbox logged, oldest first', async () => {
    const { admin, conversation: read } = await reader();
    logReply(admin, {
      inReplyTo: POST,
      id: 'https://remote.example/notes/1',
      content: '<p>Good post.</p>',
      published: '2026-09-02T10:00:00Z',
      url: 'https://remote.example/@ada/1',
    });
    logReply(admin, {
      inReplyTo: POST,
      id: 'https://remote.example/notes/2',
      actor: 'https://remote.example/users/bob',
      content: '<p>Agreed.</p>',
      published: '2026-09-02T11:00:00Z',
    });

    const conversation = read.thread(hello(), DEFAULT_SITE_SETTINGS);

    assert.equal(conversation.counts.replies, 2);
    assert.equal(conversation.counts.total, 2);
    const [first, second] = conversation.replies.map(visible);

    assert.equal(first?.id, 'https://remote.example/notes/1');
    assert.equal(first?.source, 'activitypub');
    assert.equal(first?.kind, 'reply');
    assert.equal(first?.status, 'published');
    assert.equal(first?.content, '<p>Good post.</p>');
    assert.equal(first?.url, 'https://remote.example/@ada/1');
    assert.equal(first?.inReplyTo, POST);
    assert.deepEqual(first?.published, new Date('2026-09-02T10:00:00Z'));
    assert.deepEqual(first?.replies, []);
    // Nothing is known about the author beyond the actor URL, so the handle it
    // implies is the name, and the actor is the profile to link to.
    assert.deepEqual(first?.author, {
      name: '@ada@remote.example',
      handle: '@ada@remote.example',
      url: 'https://remote.example/users/ada',
      avatar: null,
      actorId: 'https://remote.example/users/ada',
      feed: null,
      username: null,
    });

    // Newest last: the conversation reads down the page.
    assert.equal(second?.id, 'https://remote.example/notes/2');
    assert.equal(second?.author.handle, '@bob@remote.example');
  });

  it('names an author from the follower profile the site holds', async () => {
    const { admin, conversation: read } = await reader();
    admin.putFollower({
      username: 'ada',
      actorId: 'https://remote.example/users/ada',
      inboxId: 'https://remote.example/users/ada/inbox',
      sharedInboxId: null,
      handle: '@ada@remote.example',
      name: 'Ada Lovelace',
      iconUrl: 'https://remote.example/avatars/ada.png',
      url: 'https://remote.example/@ada',
    });
    logReply(admin, { inReplyTo: POST, id: 'https://remote.example/notes/1' });

    const conversation = read.thread(hello(), DEFAULT_SITE_SETTINGS);

    assert.deepEqual(visible(conversation.replies[0])?.author, {
      name: 'Ada Lovelace',
      handle: '@ada@remote.example',
      url: 'https://remote.example/@ada',
      avatar: avatarHref('https://remote.example/avatars/ada.png'),
      actorId: 'https://remote.example/users/ada',
      feed: null,
      username: null,
    });
  });

  it('links neither an author nor a note whose address is not a web address', async () => {
    const { admin, conversation: read } = await reader();
    admin.putFollower({
      username: 'ada',
      actorId: 'https://remote.example/users/ada',
      inboxId: 'https://remote.example/users/ada/inbox',
      sharedInboxId: null,
      handle: '@ada@remote.example',
      name: 'Ada Lovelace',
      iconUrl: null,
      url: 'javascript:alert(document.domain)',
    });
    logReply(admin, {
      inReplyTo: POST,
      id: 'https://remote.example/notes/1',
      url: 'javascript:alert(document.domain)',
    });
    logReply(admin, {
      inReplyTo: POST,
      id: 'https://remote.example/notes/2',
      actor: 'https://remote.example/users/bob',
      url: 'data:text/html,<script>alert(1)</script>',
    });
    logReaction(admin, 'Like', {
      id: 'https://remote.example/likes/1',
      actor: 'https://remote.example/users/ada',
    });

    const conversation = read.thread(hello(), DEFAULT_SITE_SETTINGS);
    const [first, second] = conversation.replies.map(visible);

    assert.equal(first?.author.url, null);
    assert.equal(first?.url, null);
    assert.equal(second?.author.url, 'https://remote.example/users/bob');
    assert.equal(second?.url, null);
    assert.equal(conversation.likes[0]?.author.url, null);
    assert.equal(conversation.likes[0]?.url, null);
  });

  it('nests a reply under the reply it answers', async () => {
    const { admin, conversation: read } = await reader();
    logReply(admin, {
      inReplyTo: POST,
      id: 'https://remote.example/notes/1',
      published: '2026-09-02T10:00:00Z',
    });
    logReply(admin, {
      inReplyTo: 'https://remote.example/notes/1',
      id: 'https://remote.example/notes/2',
      actor: 'https://remote.example/users/bob',
      published: '2026-09-02T11:00:00Z',
    });
    logReply(admin, {
      inReplyTo: 'https://remote.example/notes/2',
      id: 'https://remote.example/notes/3',
      published: '2026-09-02T12:00:00Z',
    });
    logReply(admin, {
      inReplyTo: POST,
      id: 'https://remote.example/notes/4',
      actor: 'https://remote.example/users/cal',
      published: '2026-09-02T13:00:00Z',
    });

    const conversation = read.thread(hello(), DEFAULT_SITE_SETTINGS);

    // Four replies in the thread, two of them at the top of it.
    assert.equal(conversation.counts.replies, 4);
    assert.deepEqual(
      conversation.replies.map((reply) => reply.id),
      ['https://remote.example/notes/1', 'https://remote.example/notes/4'],
    );
    assert.deepEqual(
      conversation.replies[0]?.replies.map((reply) => reply.id),
      ['https://remote.example/notes/2'],
    );
    assert.deepEqual(
      conversation.replies[0]?.replies[0]?.replies.map((reply) => reply.id),
      ['https://remote.example/notes/3'],
    );
  });

  it('leaves out a note that answers something this post has nothing to do with', async () => {
    const { admin, conversation: read } = await reader();
    logReaction(admin, 'Like', {
      id: 'https://remote.example/likes/1',
      actor: 'https://remote.example/users/ada',
    });
    // A note answering the like activity rather than the post or any reply to
    // it. The log holds it because it names something this conversation knows;
    // it is still no part of the conversation.
    logReply(admin, {
      inReplyTo: 'https://remote.example/likes/1',
      id: 'https://remote.example/notes/1',
    });

    const conversation = read.thread(hello(), DEFAULT_SITE_SETTINGS);

    assert.deepEqual(conversation.replies, []);
    assert.equal(conversation.counts.likes, 1);
  });

  it('drops a reply its author deleted, and keeps one a stranger claimed to delete', async () => {
    const { admin, conversation: read } = await reader();
    logReply(admin, { inReplyTo: POST, id: 'https://remote.example/notes/1' });
    logReply(admin, {
      inReplyTo: POST,
      id: 'https://remote.example/notes/2',
      actor: 'https://remote.example/users/bob',
    });
    admin.logInboxActivity({
      activityId: 'https://remote.example/deletes/1',
      activityType: 'Delete',
      actorId: 'https://remote.example/users/ada',
      objectId: 'https://remote.example/notes/1',
      json: JSON.stringify({
        type: 'Delete',
        actor: 'https://remote.example/users/ada',
        object: { id: 'https://remote.example/notes/1', type: 'Tombstone' },
      }),
    });
    admin.logInboxActivity({
      activityId: 'https://remote.example/deletes/2',
      activityType: 'Delete',
      actorId: 'https://remote.example/users/mallory',
      objectId: 'https://remote.example/notes/2',
      json: JSON.stringify({
        type: 'Delete',
        actor: 'https://remote.example/users/mallory',
        object: { id: 'https://remote.example/notes/2', type: 'Tombstone' },
      }),
    });

    const conversation = read.thread(hello(), DEFAULT_SITE_SETTINGS);

    assert.deepEqual(
      conversation.replies.map((reply) => reply.id),
      ['https://remote.example/notes/2'],
    );
    assert.equal(conversation.counts.replies, 1);
  });

  it('keeps the answers to a deleted reply, under whatever it was answering', async () => {
    const { admin, conversation: read } = await reader();
    logReply(admin, { inReplyTo: POST, id: 'https://remote.example/notes/1' });
    logReply(admin, {
      inReplyTo: 'https://remote.example/notes/1',
      id: 'https://remote.example/notes/2',
      actor: 'https://remote.example/users/bob',
    });
    admin.logInboxActivity({
      activityId: 'https://remote.example/deletes/1',
      activityType: 'Delete',
      actorId: 'https://remote.example/users/ada',
      objectId: 'https://remote.example/notes/1',
      json: JSON.stringify({
        type: 'Delete',
        actor: 'https://remote.example/users/ada',
        object: { id: 'https://remote.example/notes/1', type: 'Tombstone' },
      }),
    });

    const conversation = read.thread(hello(), DEFAULT_SITE_SETTINGS);

    assert.deepEqual(
      conversation.replies.map((reply) => reply.id),
      ['https://remote.example/notes/2'],
    );
  });

  it('sanitises what a remote server sent', async () => {
    const { admin, conversation: read } = await reader();
    logReply(admin, {
      inReplyTo: POST,
      id: 'https://remote.example/notes/1',
      content:
        '<p>Nice<script>alert(1)</script> <a href="javascript:alert(2)">post</a> ' +
        '<a href="https://elsewhere.example/">link</a></p>',
    });

    const conversation = read.thread(hello(), DEFAULT_SITE_SETTINGS);

    assert.equal(
      visible(conversation.replies[0])?.content,
      '<p>Nice post <a href="https://elsewhere.example/" rel="nofollow noopener noreferrer">link</a></p>',
    );
  });

  it('counts the likes and the boosts, and keeps the actors behind them', async () => {
    const { admin, conversation: read } = await reader();
    logReaction(admin, 'Like', {
      id: 'https://remote.example/likes/1',
      actor: 'https://remote.example/users/ada',
      receivedAt: '2026-09-02T10:00:00.000Z',
    });
    logReaction(admin, 'Announce', {
      id: 'https://remote.example/boosts/1',
      actor: 'https://remote.example/users/bob',
      receivedAt: '2026-09-02T11:00:00.000Z',
    });
    logReaction(admin, 'Like', {
      id: 'https://remote.example/likes/2',
      actor: 'https://remote.example/users/cal',
      receivedAt: '2026-09-02T12:00:00.000Z',
    });
    // Somebody else's post, which this conversation knows nothing about.
    logReaction(admin, 'Like', {
      id: 'https://remote.example/likes/3',
      actor: 'https://remote.example/users/dee',
      object: 'https://blog.example/2026/09/other/',
    });

    const conversation = read.thread(hello(), DEFAULT_SITE_SETTINGS);

    assert.equal(conversation.counts.likes, 2);
    assert.equal(conversation.counts.boosts, 1);
    assert.equal(conversation.counts.total, 3);
    assert.deepEqual(
      conversation.likes.map((like) => like.author.handle),
      ['@ada@remote.example', '@cal@remote.example'],
    );
    assert.deepEqual(
      conversation.boosts.map((boost) => boost.author.handle),
      ['@bob@remote.example'],
    );

    const [like] = conversation.likes;
    assert.equal(like?.kind, 'like');
    assert.equal(like?.source, 'activitypub');
    assert.equal(like?.content, '');
    assert.equal(like?.inReplyTo, null);
    assert.equal(like?.url, 'https://remote.example/users/ada');
    assert.deepEqual(like?.published, new Date('2026-09-02T10:00:00.000Z'));
  });

  it('counts one like per actor, however many times it was delivered', async () => {
    const { admin, conversation: read } = await reader();
    logReaction(admin, 'Like', {
      id: 'https://remote.example/likes/1',
      actor: 'https://remote.example/users/ada',
    });
    logReaction(admin, 'Like', {
      id: 'https://remote.example/likes/2',
      actor: 'https://remote.example/users/ada',
    });

    const conversation = read.thread(hello(), DEFAULT_SITE_SETTINGS);

    assert.equal(conversation.counts.likes, 1);
  });

  it('takes a like back when the actor undoes it', async () => {
    const { admin, conversation: read } = await reader();
    logReaction(admin, 'Like', {
      id: 'https://remote.example/likes/1',
      actor: 'https://remote.example/users/ada',
    });
    logReaction(admin, 'Announce', {
      id: 'https://remote.example/boosts/1',
      actor: 'https://remote.example/users/bob',
    });
    admin.logInboxActivity({
      activityId: 'https://remote.example/undos/1',
      activityType: 'Undo',
      actorId: 'https://remote.example/users/ada',
      objectId: 'https://remote.example/likes/1',
      json: JSON.stringify({
        type: 'Undo',
        actor: 'https://remote.example/users/ada',
        object: 'https://remote.example/likes/1',
      }),
    });
    // An undo by anybody but the actor who liked is not an undo at all.
    admin.logInboxActivity({
      activityId: 'https://remote.example/undos/2',
      activityType: 'Undo',
      actorId: 'https://remote.example/users/mallory',
      objectId: 'https://remote.example/boosts/1',
      json: JSON.stringify({
        type: 'Undo',
        actor: 'https://remote.example/users/mallory',
        object: 'https://remote.example/boosts/1',
      }),
    });

    const conversation = read.thread(hello(), DEFAULT_SITE_SETTINGS);

    assert.equal(conversation.counts.likes, 0);
    assert.equal(conversation.counts.boosts, 1);
  });

  it('is empty for a post nobody has answered', async () => {
    const { conversation: read } = await reader();

    const conversation = read.thread(hello(), DEFAULT_SITE_SETTINGS);

    assert.deepEqual(conversation.replies, []);
    assert.deepEqual(conversation.likes, []);
    assert.deepEqual(conversation.boosts, []);
    assert.equal(conversation.counts.total, 0);
  });
});

/**
 * The whole read side through the app: one post with an answer from every
 * door, read once as a page and once as a feed.
 *
 * It is here rather than in a feed test because the point is that the two are
 * the same reading. A reader who subscribes to a post's comments and a reader
 * who scrolls to the bottom of it are looking at one conversation, and the
 * only way to prove that is to ask for both and compare them.
 */
/** A second post, for the readings that are about more than one. */
function second(): Document {
  return parseDocument(
    [
      '---',
      'title: Second',
      "date: '2026-09-01T09:00:00Z'",
      'permalink: /2026/09/second/',
      '---',
      '',
    ].join('\n'),
    { path: 'posts/2026-09-01-second.md' },
  );
}

/** One approved native comment in the index, as the file layer would leave it. */
function indexComment(
  admin: AdminStore,
  document: Document,
  values: { id: string; name: string; html: string; submitted: string; status?: CommentStatus },
): void {
  admin.putComment({
    id: values.id,
    permalink: document.permalink,
    source: 'comment',
    kind: 'reply',
    status: values.status ?? 'approved',
    author: { name: values.name, url: null, email: null, avatar: null },
    content: { markdown: values.html, html: values.html },
    submitted: values.submitted,
    addressHash: null,
    inReplyTo: null,
    url: null,
    notify: false,
  });
}

describe('a post with more activities than SQLite takes variables', () => {
  const MANY = 17_000;
  const actorOf = (index: number) => `https://remote.example/users/u${String(index % 20)}`;

  async function site(activity: (index: number) => NewInboxActivity): Promise<Cms> {
    const contentDir = await temporaryDir('geekity-many-content-');
    await mkdir(path.join(contentDir, 'posts'), { recursive: true });
    await writeFile(
      path.join(contentDir, 'posts', '2026-09-02-hello.md'),
      "---\ntitle: Hello\ndate: '2026-09-02T09:00:00Z'\npermalink: /2026/09/hello/\n---\n",
    );
    const cms = createCms({
      contentDir,
      dataDir: await temporaryDir('geekity-many-data-'),
      baseUrl: BASE_URL,
      watch: false,
    });
    started.push(cms);
    await cms.sync();
    cms.admin.replaceInboxActivities(Array.from({ length: MANY }, (_, index) => activity(index)));
    return cms;
  }

  it('serves the page of a post with that many likes', async () => {
    const cms = await site((index) => {
      const id = `https://remote.example/likes/${String(index)}`;
      const actor = actorOf(index);
      return {
        activityId: id,
        activityType: 'Like',
        actorId: actor,
        objectId: POST,
        json: JSON.stringify({ id, type: 'Like', actor, object: POST }),
      };
    });

    assert.equal((await cms.app.request('/2026/09/hello/')).status, 200);
  });

  it('serves the page of a post with that many replies', async () => {
    const cms = await site((index) => {
      const note = `https://remote.example/notes/${String(index)}`;
      const id = `${note}/activity`;
      const actor = actorOf(index);
      return {
        activityId: id,
        activityType: 'Create',
        actorId: actor,
        objectId: note,
        json: JSON.stringify({
          id,
          type: 'Create',
          actor,
          object: {
            id: note,
            type: 'Note',
            attributedTo: actor,
            url: `https://remote.example/@ada/${String(index)}`,
            content: '<p>Hi.</p>',
            inReplyTo: POST,
          },
        }),
      };
    });

    assert.equal((await cms.app.request('/2026/09/hello/')).status, 200);
  });
});

describe('a post federated again under a fresh id (TASK-417 AC #3)', () => {
  const REISSUED = `${POST}?v=2`;

  async function reissued(): Promise<Awaited<ReturnType<typeof reader>>> {
    const opened = await reader();
    const file = path.join(opened.contentDir, '_data', 'federation', 'objectIds.json');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify({ deleted: [POST], reissued: { [POST]: [REISSUED] } }));
    return opened;
  }

  it('reads replies, likes and boosts of every id the post has had', async () => {
    const { admin, conversation: read } = await reissued();
    logReply(admin, { inReplyTo: POST, id: 'https://remote.example/notes/1' });
    logReply(admin, { inReplyTo: REISSUED, id: 'https://remote.example/notes/2' });
    logReply(admin, {
      inReplyTo: 'https://remote.example/notes/2',
      id: 'https://remote.example/notes/3',
    });
    logReaction(admin, 'Like', {
      id: 'https://remote.example/likes/1',
      actor: 'https://remote.example/users/ada',
    });
    logReaction(admin, 'Like', {
      id: 'https://remote.example/likes/2',
      actor: 'https://remote.example/users/bob',
      object: REISSUED,
    });
    logReaction(admin, 'Announce', {
      id: 'https://remote.example/boosts/1',
      actor: 'https://remote.example/users/cal',
      object: REISSUED,
    });

    const conversation = read.thread(hello(), DEFAULT_SITE_SETTINGS);

    assert.deepEqual(
      conversation.replies.map((reply) => reply.id),
      ['https://remote.example/notes/1', 'https://remote.example/notes/2'],
    );
    assert.deepEqual(
      visible(conversation.replies[1])?.replies.map((reply) => reply.id),
      ['https://remote.example/notes/3'],
    );
    assert.equal(conversation.counts.likes, 2);
    assert.equal(conversation.counts.boosts, 1);
  });

  it('takes no reaction to an id the post never had', async () => {
    const { admin, conversation: read } = await reissued();
    logReaction(admin, 'Like', {
      id: 'https://remote.example/likes/1',
      actor: 'https://remote.example/users/ada',
      object: `${POST}?v=3`,
    });

    assert.equal(read.thread(hello(), DEFAULT_SITE_SETTINGS).counts.likes, 0);
  });
});

describe('which ids name a post here (TASK-417)', () => {
  const MIGRATED = 'https://blog.example/?p=813';

  function migrated(): Document {
    return parseDocument(
      [
        '---',
        'title: Old news',
        "date: '2011-06-06T09:00:00Z'",
        'permalink: /2011/06/old-news/',
        'activitypub:',
        `  id: '${MIGRATED}'`,
        "  published: '2011-06-06T09:00:00Z'",
        '---',
        '',
      ].join('\n'),
      { path: 'posts/2011-06-06-old-news.md' },
    );
  }

  function frontPage(): Document {
    return parseDocument(
      ['---', 'title: Welcome', "date: '2026-01-01T09:00:00Z'", 'permalink: /', '---', ''].join(
        '\n',
      ),
      { path: 'pages/home.md' },
    );
  }

  function replyPost(name: string, inReplyTo: string): Document {
    return parseDocument(
      [
        '---',
        "title: ''",
        "date: '2026-09-03T09:00:00Z'",
        `permalink: /2026/09/${name}/`,
        'visibility: unlisted',
        `in-reply-to: ${inReplyTo}`,
        '---',
        '',
        `${name} says so.`,
        '',
      ].join('\n'),
      { path: `posts/2026-09-03-${name}.md` },
    );
  }

  async function reissued(): Promise<Awaited<ReturnType<typeof reader>>> {
    const opened = await reader();
    opened.posts.upsertAll([hello(), migrated(), frontPage()]);
    const file = path.join(opened.contentDir, '_data', 'federation', 'objectIds.json');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(
      file,
      JSON.stringify({
        deleted: [POST, MIGRATED],
        reissued: { [POST]: [`${POST}?v=2`], [MIGRATED]: [`${MIGRATED}&v=2`] },
      }),
    );
    return opened;
  }

  it('finds a migrated post by its stored id and its reissued one, not the front page', async () => {
    const { conversation: read } = await reissued();

    for (const id of [MIGRATED, `${MIGRATED}&v=2`]) {
      assert.equal(read.documentOf(id)?.path, 'posts/2011-06-06-old-news.md', id);
    }
  });

  it('finds no post by a revision it was never given', async () => {
    const { conversation: read } = await reissued();

    assert.equal(read.documentOf(`${POST}?v=2`)?.path, 'posts/2026-09-02-hello.md');
    assert.equal(read.documentOf(`${POST}?v=3`), undefined);
    assert.equal(read.documentOf(`${MIGRATED}&v=3`), undefined);
  });

  it('lists the latest replies to the ids a post has, and not to one it never had', async () => {
    const { admin, posts, conversation: read } = await reissued();
    logReply(admin, { inReplyTo: `${POST}?v=2`, id: 'https://remote.example/notes/1' });
    logReply(admin, { inReplyTo: `${POST}?v=3`, id: 'https://remote.example/notes/2' });
    posts.upsert(replyPost('answer', `${MIGRATED}&v=2`));

    const latest = read.latest(10, DEFAULT_SITE_SETTINGS);

    assert.deepEqual(latest.map((said) => [said.url, said.post.path]).sort(), [
      ['/2026/09/answer/', 'posts/2011-06-06-old-news.md'],
      ['https://remote.example/notes/1', 'posts/2026-09-02-hello.md'],
    ]);
  });
});

describe('how many answers a post has', () => {
  it('counts the fediverse replies and the approved comments together, by permalink', async () => {
    const { admin, conversation: read } = await reader();
    logReply(admin, { inReplyTo: POST, id: 'https://remote.example/notes/1' });
    logReply(admin, { inReplyTo: POST, id: 'https://remote.example/notes/2' });
    indexComment(admin, hello(), {
      id: 'comment-1',
      name: 'Ada Lovelace',
      html: '<p>Approved.</p>',
      submitted: '2026-09-02T12:00:00.000Z',
    });
    // Neither of these is anything a reader would find on the page, so neither
    // is anything to promise one in a feed.
    indexComment(admin, hello(), {
      id: 'comment-2',
      name: 'Nobody Yet',
      html: '<p>Waiting.</p>',
      submitted: '2026-09-02T13:00:00.000Z',
      status: 'pending',
    });
    indexComment(admin, second(), {
      id: 'comment-3',
      name: 'Grace Hopper',
      html: '<p>Elsewhere.</p>',
      submitted: '2026-09-02T14:00:00.000Z',
    });

    const counts = read.counts([hello(), second()], DEFAULT_SITE_SETTINGS);

    assert.equal(counts.get('/2026/09/hello/'), 3);
    assert.equal(counts.get('/2026/09/second/'), 1);
  });

  it('says zero for a post nobody has answered', async () => {
    const { conversation: read } = await reader();

    assert.equal(read.counts([hello()], DEFAULT_SITE_SETTINGS).get('/2026/09/hello/'), 0);
  });
});

describe('a quote of a post (TASK-171)', () => {
  const QUOTE = 'https://remote.example/notes/q';
  const QUOTER = 'https://remote.example/users/bea';

  /** Log the quoting `Create` the way the inbox logs one. */
  function logQuote(
    admin: AdminStore,
    options: {
      quoted?: string;
      spelling?: string;
      actor?: string;
      inReplyTo?: string;
      url?: string;
    } = {},
  ): void {
    const actor = options.actor ?? QUOTER;
    admin.logInboxActivity({
      activityId: `${QUOTE}/activity`,
      activityType: 'Create',
      actorId: actor,
      objectId: QUOTE,
      json: JSON.stringify({
        '@context': 'https://www.w3.org/ns/activitystreams',
        id: `${QUOTE}/activity`,
        type: 'Create',
        actor,
        object: {
          id: QUOTE,
          type: 'Note',
          attributedTo: actor,
          url: options.url ?? 'https://remote.example/@bea/q',
          content: '<p>Quoted<script>alert(1)</script></p>',
          published: '2026-09-03T10:00:00Z',
          inReplyTo: options.inReplyTo ?? null,
          [options.spelling ?? 'quote']: options.quoted ?? POST,
        },
      }),
    });
  }

  async function approve(contentDir: string, post = POST, actor = QUOTER): Promise<void> {
    await authorizeQuote(
      contentDir,
      'ada',
      {
        quote: QUOTE,
        post,
        request: `${QUOTE}/request`,
        actor,
      },
      new Date(),
    );
  }

  it('is a mention of the post it quotes, once approved', async () => {
    const { admin, contentDir, conversation: read } = await reader();
    await approve(contentDir);
    logQuote(admin);

    const conversation = read.thread(hello(), DEFAULT_SITE_SETTINGS);

    assert.deepEqual(conversation.replies, []);
    assert.equal(conversation.counts.mentions, 1);
    assert.equal(conversation.counts.total, 1);
    const [mention] = conversation.mentions;
    assert.equal(mention?.id, QUOTE);
    assert.equal(mention?.source, 'activitypub');
    assert.equal(mention?.kind, 'mention');
    assert.equal(mention?.url, 'https://remote.example/@bea/q');
    assert.equal(mention?.author.handle, '@bea@remote.example');
    assert.equal(mention?.content, '<p>Quoted</p>');
    assert.deepEqual(mention?.published, new Date('2026-09-03T10:00:00Z'));
  });

  for (const spelling of ['quoteUri', 'quoteUrl', '_misskey_quote']) {
    it(`is read from the older ${spelling} spelling`, async () => {
      const { admin, contentDir, conversation: read } = await reader();
      await approve(contentDir);
      logQuote(admin, { spelling });

      assert.equal(read.thread(hello(), DEFAULT_SITE_SETTINGS).counts.mentions, 1);
    });
  }

  for (const [label, arrange] of [
    ['with no approval', (): Promise<void> => Promise.resolve()],
    [
      'approved for another post',
      async (dir: string) => approve(dir, `${BASE_URL}/2026/09/second/`),
    ],
    [
      'approved for another actor',
      async (dir: string) => approve(dir, POST, 'https://remote.example/users/eve'),
    ],
  ] as const) {
    it(`is not shown ${label}`, async () => {
      const { admin, contentDir, conversation: read } = await reader();
      await arrange(contentDir);
      logQuote(admin);

      assert.deepEqual(read.thread(hello(), DEFAULT_SITE_SETTINGS).mentions, []);
      assert.equal(read.counts([hello()], DEFAULT_SITE_SETTINGS).get('/2026/09/hello/'), 0);
    });
  }

  it('has no link when its address is not a web address', async () => {
    const { admin, contentDir, conversation: read } = await reader();
    await approve(contentDir);
    logQuote(admin, { url: 'javascript:alert(document.domain)' });

    const conversation = read.thread(hello(), DEFAULT_SITE_SETTINGS);

    assert.equal(conversation.mentions[0]?.url, null);
  });

  it('is not shown when the note quotes something else', async () => {
    const { admin, contentDir, conversation: read } = await reader();
    await approve(contentDir);
    logQuote(admin, { quoted: 'https://elsewhere.example/notes/1' });

    assert.deepEqual(read.thread(hello(), DEFAULT_SITE_SETTINGS).mentions, []);
  });

  it('is a reply, and only a reply, when it also answers the post', async () => {
    const { admin, contentDir, conversation: read } = await reader();
    await approve(contentDir);
    logQuote(admin, { inReplyTo: POST });

    const conversation = read.thread(hello(), DEFAULT_SITE_SETTINGS);

    assert.deepEqual(conversation.mentions, []);
    assert.deepEqual(
      conversation.replies.map((reply) => reply.id),
      [QUOTE],
    );
    assert.equal(read.counts([hello()], DEFAULT_SITE_SETTINGS).get('/2026/09/hello/'), 1);
    assert.equal(conversation.counts.total, 1);
  });

  it('is not counted among the post’s direct replies, which a quote is not', async () => {
    const { admin, contentDir, conversation: read } = await reader();
    await approve(contentDir);
    logQuote(admin);
    logReply(admin, { inReplyTo: POST, id: 'https://remote.example/notes/1' });

    assert.equal(read.counts([hello(), second()], DEFAULT_SITE_SETTINGS).get('/2026/09/hello/'), 1);
    assert.equal(
      read.counts([hello(), second()], DEFAULT_SITE_SETTINGS).get('/2026/09/second/'),
      0,
    );
  });

  it('is among the site’s latest answers, naming the post it quotes', async () => {
    const { admin, posts, contentDir, conversation: read } = await reader();
    posts.upsertAll([hello(), second()]);
    await approve(contentDir);
    logQuote(admin);
    logReply(admin, {
      inReplyTo: POST,
      id: 'https://remote.example/notes/1',
      published: '2026-09-02T10:00:00Z',
    });

    const latest = read.latest(10, DEFAULT_SITE_SETTINGS);

    assert.deepEqual(
      latest.map((said) => [said.id, said.kind, said.post.permalink]),
      [
        [QUOTE, 'mention', '/2026/09/hello/'],
        ['https://remote.example/notes/1', 'reply', '/2026/09/hello/'],
      ],
    );
    assert.equal(latest[0]?.content, '<p>Quoted</p>');
  });
});

describe('the site’s latest answers', () => {
  it('merges both sources newest first, each naming the post it answers', async () => {
    const { admin, posts, conversation: read } = await reader();
    posts.upsertAll([hello(), second()]);
    logReply(admin, {
      inReplyTo: POST,
      id: 'https://remote.example/notes/1',
      published: '2026-09-02T10:00:00Z',
    });
    logReply(admin, {
      inReplyTo: 'https://blog.example/2026/09/second/',
      id: 'https://remote.example/notes/2',
      published: '2026-09-02T08:00:00Z',
    });
    indexComment(admin, hello(), {
      id: 'comment-1',
      name: 'Ada Lovelace',
      html: '<p>Approved.</p>',
      submitted: '2026-09-02T09:00:00.000Z',
    });
    indexComment(admin, hello(), {
      id: 'comment-2',
      name: 'Nobody Yet',
      html: '<p>Waiting.</p>',
      submitted: '2026-09-02T11:00:00.000Z',
      status: 'pending',
    });

    const latest = read.latest(10, DEFAULT_SITE_SETTINGS);

    assert.deepEqual(
      latest.map((said) => said.id),
      ['https://remote.example/notes/1', 'comment-1', 'https://remote.example/notes/2'],
    );
    assert.deepEqual(
      latest.map((said) => said.post.permalink),
      ['/2026/09/hello/', '/2026/09/hello/', '/2026/09/second/'],
    );
    assert.equal(latest[1]?.source, 'comment');
    assert.equal(latest[1]?.url, '/comment/comment-1/');
  });

  it('forgets an answer whose post is not there to read', async () => {
    const { admin, posts, conversation: read } = await reader();
    const draft = parseDocument(
      [
        '---',
        'title: Hidden',
        "date: '2026-09-01T09:00:00Z'",
        'permalink: /2026/09/hidden/',
        'draft: true',
        '---',
        '',
      ].join('\n'),
      { path: 'posts/2026-09-01-hidden.md' },
    );
    posts.upsertAll([hello(), draft]);
    logReply(admin, {
      inReplyTo: 'https://blog.example/2026/09/hidden/',
      id: 'https://remote.example/notes/1',
    });
    indexComment(admin, draft, {
      id: 'comment-1',
      name: 'Ada Lovelace',
      html: '<p>Approved.</p>',
      submitted: '2026-09-02T09:00:00.000Z',
    });

    assert.deepEqual(read.latest(10, DEFAULT_SITE_SETTINGS), []);
  });

  it('cuts the merged list to the limit', async () => {
    const { admin, posts, conversation: read } = await reader();
    posts.upsert(hello());
    for (const hour of ['08', '09', '10']) {
      logReply(admin, {
        inReplyTo: POST,
        id: `https://remote.example/notes/${hour}`,
        published: `2026-09-02T${hour}:00:00Z`,
      });
    }
    indexComment(admin, hello(), {
      id: 'comment-1',
      name: 'Ada Lovelace',
      html: '<p>Approved.</p>',
      submitted: '2026-09-02T11:00:00.000Z',
    });

    assert.deepEqual(
      read.latest(2, DEFAULT_SITE_SETTINGS).map((said) => said.id),
      ['comment-1', 'https://remote.example/notes/10'],
    );
  });
});

describe('the conversation a reader meets', () => {
  /** The post everything below answers. */
  const HELLO = `---
title: Hello world
date: '2026-09-01T09:00:00Z'
permalink: /2026/09/hello-world/
---

Words.
`;

  /** The moment the site's clock is stopped at. */
  const NOW = new Date('2026-09-05T12:00:00.000Z');

  /** One entry of a comment file, with the fields a reader never sees left out. */
  function entry(values: Record<string, unknown>): Record<string, unknown> {
    return {
      source: 'comment',
      kind: 'reply',
      status: 'approved',
      author: { name: 'Somebody', url: null, email: null, avatar: null },
      content: { markdown: '', html: '' },
      submitted: '2026-09-02T10:00:00.000Z',
      addressHash: null,
      inReplyTo: null,
      url: null,
      notify: false,
      ...values,
    };
  }

  /** A site with one post, a comment file beside it and one logged reply. */
  async function site(): Promise<Cms> {
    const contentDir = await temporaryDir('geekity-conversation-content-');
    const dataDir = await temporaryDir('geekity-conversation-data-');

    await mkdir(path.join(contentDir, 'posts'), { recursive: true });
    await writeFile(path.join(contentDir, 'posts', '2026-09-01-hello-world.md'), HELLO, 'utf8');
    await mkdir(path.join(contentDir, '_data', 'comments'), { recursive: true });
    await writeFile(
      path.join(contentDir, '_data', 'comments', 'hello-world.json'),
      JSON.stringify({
        post: '/2026/09/hello-world/',
        comments: [
          entry({
            id: APPROVED,
            author: { name: 'Ada Lovelace', url: null, email: null, avatar: null },
            content: { markdown: 'Approved words.', html: '<p>Approved words.</p>' },
            submitted: '2026-09-02T10:00:00.000Z',
          }),
          entry({
            id: PENDING,
            status: 'pending',
            author: { name: 'Nobody Yet', url: null, email: null, avatar: null },
            content: { markdown: 'Pending words.', html: '<p>Pending words.</p>' },
            submitted: '2026-09-02T10:30:00.000Z',
          }),
          entry({
            id: MENTIONED,
            source: 'webmention',
            kind: 'mention',
            author: {
              name: 'Grace Hopper',
              url: 'https://grace.example/',
              email: null,
              avatar: null,
            },
            content: {
              markdown: 'Somebody wrote about this',
              html: '<p>Somebody wrote about this</p>',
            },
            submitted: '2026-09-02T11:00:00.000Z',
            url: SOURCE_PAGE,
          }),
        ],
      }),
      'utf8',
    );

    const cms = createCms({
      contentDir,
      dataDir,
      baseUrl: BASE_URL,
      watch: false,
      now: () => NOW,
    });
    started.push(cms);
    await cms.sync();

    logReply(cms.admin, {
      inReplyTo: 'https://blog.example/2026/09/hello-world/',
      id: NOTE,
      content: '<p>Federated words.</p>',
      published: '2026-09-02T09:00:00Z',
      url: 'https://remote.example/@ada/1',
    });

    return cms;
  }

  const APPROVED = '0000000000000001';
  const PENDING = '0000000000000002';
  const MENTIONED = '0000000000000003';
  const NOTE = 'https://remote.example/notes/1';
  const SOURCE_PAGE = 'https://grace.example/2026/09/about-that/';

  it('shows the page and the post’s feed the same entries', async () => {
    const cms = await site();

    const page = await (await cms.app.request('/2026/09/hello-world/')).text();
    const feed = await (await cms.app.request('/2026/09/hello-world/feed/')).text();

    // Every entry a reader may see, and only those: the moderated one that was
    // never approved is in neither.
    const guids = [...feed.matchAll(/<guid isPermaLink="(?:true|false)">([^<]+)<\/guid>/g)].map(
      (match) => match[1],
    );
    assert.deepEqual(
      guids.sort(),
      [`https://blog.example/comment/${APPROVED}/`, SOURCE_PAGE, NOTE].sort(),
    );

    assert.ok(page.includes(`id="comment-${APPROVED}"`), 'the page shows the approved comment');
    const noteKey = createHash('sha256').update(NOTE).digest('hex').slice(0, 16);
    assert.ok(page.includes(`id="comment-${noteKey}"`), 'the page shows the fediverse reply');
    assert.ok(page.includes(SOURCE_PAGE), 'the page shows the webmention');
    assert.ok(!page.includes('Pending words'), 'the page shows nothing nobody approved');
    assert.ok(!feed.includes('Pending words'), 'the feed shows nothing nobody approved');

    // And it points them at the same places. A webmention lives on the page
    // that sent it, wherever it is read.
    assert.ok(feed.includes(`<link>${SOURCE_PAGE}</link>`), 'the feed points at the source page');
    assert.ok(
      feed.includes(`<link>https://blog.example/comment/${APPROVED}/</link>`),
      'the feed points at the comment’s own page',
    );
    assert.ok(feed.includes('<link>https://remote.example/@ada/1</link>'), 'and at the note');
  });
});

describe('the RSVPs to an event (TASK-200 AC #2, AC #3)', () => {
  const EVENT = 'https://blog.example/2026/09/camp/';

  function camp(): Document {
    return parseDocument(
      [
        '---',
        'title: IndieWeb Camp',
        "date: '2026-09-02T09:00:00Z'",
        'permalink: /2026/09/camp/',
        "start: '2026-10-10T14:00:00Z'",
        '---',
        '',
      ].join('\n'),
      { path: 'posts/2026-09-02-camp.md' },
    );
  }

  function logAnswer(
    admin: AdminStore,
    type: 'Accept' | 'TentativeAccept' | 'Reject' | 'Undo',
    options: { id: string; actor: string; object?: string; receivedAt: string },
  ): void {
    const object = options.object ?? EVENT;
    admin.logInboxActivity({
      activityId: options.id,
      activityType: type,
      actorId: options.actor,
      objectId: object,
      receivedAt: options.receivedAt,
      json: JSON.stringify({
        '@context': 'https://www.w3.org/ns/activitystreams',
        id: options.id,
        type,
        actor: options.actor,
        object,
      }),
    });
  }

  function rsvpComment(
    admin: AdminStore,
    values: {
      id: string;
      name: string;
      url: string;
      rsvp: 'yes' | 'no' | 'maybe' | 'interested';
      status?: CommentStatus;
      submitted: string;
    },
  ): void {
    const document = camp();
    admin.putComment({
      id: values.id,
      permalink: document.permalink,
      source: 'webmention',
      kind: 'reply',
      status: values.status ?? 'approved',
      author: { name: values.name, url: values.url, email: null, avatar: null },
      content: { markdown: '', html: '<p>See you there.</p>' },
      submitted: values.submitted,
      addressHash: null,
      inReplyTo: null,
      url: `${values.url}rsvp`,
      notify: false,
      rsvp: values.rsvp,
    });
  }

  function grouped(
    conversation: ReturnType<ConversationReader['thread']>,
  ): Record<string, string[]> {
    return Object.fromEntries(
      conversation.rsvps.map((group) => [group.label, group.people.map((one) => one.author.name)]),
    );
  }

  it('groups webmentions and fediverse answers as going, maybe, interested and not going', async () => {
    const { admin, conversation: read } = await reader();
    logAnswer(admin, 'Accept', {
      id: 'https://remote.example/a/1',
      actor: 'https://remote.example/users/ada',
      receivedAt: '2026-09-03T09:00:00Z',
    });
    logAnswer(admin, 'TentativeAccept', {
      id: 'https://remote.example/a/2',
      actor: 'https://remote.example/users/bob',
      receivedAt: '2026-09-03T10:00:00Z',
    });
    logAnswer(admin, 'Reject', {
      id: 'https://remote.example/a/3',
      actor: 'https://remote.example/users/cy',
      receivedAt: '2026-09-03T11:00:00Z',
    });
    rsvpComment(admin, {
      id: 'wm-1',
      name: 'Dee',
      url: 'https://dee.example/',
      rsvp: 'interested',
      submitted: '2026-09-03T12:00:00Z',
    });
    rsvpComment(admin, {
      id: 'wm-2',
      name: 'Eve',
      url: 'https://eve.example/',
      rsvp: 'yes',
      submitted: '2026-09-03T13:00:00Z',
    });

    const conversation = read.thread(camp(), DEFAULT_SITE_SETTINGS);

    assert.deepEqual(
      conversation.rsvps.map((group) => [group.value, group.label]),
      [
        ['yes', 'Going'],
        ['maybe', 'Maybe'],
        ['interested', 'Interested'],
        ['no', 'Not going'],
      ],
    );
    assert.deepEqual(grouped(conversation), {
      Going: ['@ada@remote.example', 'Eve'],
      Maybe: ['@bob@remote.example'],
      Interested: ['Dee'],
      'Not going': ['@cy@remote.example'],
    });
    assert.equal(conversation.counts.rsvps, 5);
    assert.equal(conversation.counts.total, 5);
    assert.deepEqual(conversation.replies, [], 'an RSVP is not in the thread as well');
  });

  it('keeps each person’s latest answer, and drops one they undid', async () => {
    const { admin, conversation: read } = await reader();
    const ada = 'https://remote.example/users/ada';
    logAnswer(admin, 'Accept', {
      id: 'https://remote.example/a/1',
      actor: ada,
      receivedAt: '2026-09-03T09:00:00Z',
    });
    logAnswer(admin, 'Reject', {
      id: 'https://remote.example/a/2',
      actor: ada,
      receivedAt: '2026-09-04T09:00:00Z',
    });
    const bob = 'https://remote.example/users/bob';
    logAnswer(admin, 'Accept', {
      id: 'https://remote.example/b/1',
      actor: bob,
      receivedAt: '2026-09-03T09:00:00Z',
    });
    logAnswer(admin, 'Undo', {
      id: 'https://remote.example/b/2',
      actor: bob,
      object: 'https://remote.example/b/1',
      receivedAt: '2026-09-04T09:00:00Z',
    });

    assert.deepEqual(grouped(read.thread(camp(), DEFAULT_SITE_SETTINGS)), {
      'Not going': ['@ada@remote.example'],
    });
  });

  it('shows no webmention RSVP a moderator has not approved', async () => {
    const { admin, conversation: read } = await reader();
    rsvpComment(admin, {
      id: 'wm-1',
      name: 'Dee',
      url: 'https://dee.example/',
      rsvp: 'yes',
      status: 'pending',
      submitted: '2026-09-03T12:00:00Z',
    });

    assert.deepEqual(read.thread(camp(), DEFAULT_SITE_SETTINGS).rsvps, []);
  });

  it('takes no Accept of a post that is no event, and no answer to something else', async () => {
    const { admin, conversation: read } = await reader();
    logAnswer(admin, 'Accept', {
      id: 'https://remote.example/a/1',
      actor: 'https://remote.example/users/ada',
      object: POST,
      receivedAt: '2026-09-03T09:00:00Z',
    });
    logAnswer(admin, 'Accept', {
      id: 'https://remote.example/a/2',
      actor: 'https://remote.example/users/ada',
      object: 'https://blog.example/other/',
      receivedAt: '2026-09-03T09:00:00Z',
    });

    assert.deepEqual(read.thread(hello(), DEFAULT_SITE_SETTINGS).rsvps, []);
    assert.equal(read.thread(hello(), DEFAULT_SITE_SETTINGS).counts.total, 0);
    assert.deepEqual(read.thread(camp(), DEFAULT_SITE_SETTINGS).rsvps, []);
  });
});

describe('reply posts in a conversation (TASK-300)', () => {
  function replyPost(name: string, inReplyTo: string, date = '2026-09-03T09:00:00Z'): Document {
    return parseDocument(
      [
        '---',
        "title: ''",
        `date: '${date}'`,
        `permalink: /2026/09/${name}/`,
        'visibility: unlisted',
        `in-reply-to: ${inReplyTo}`,
        '---',
        '',
        `${name} says so.`,
        '',
      ].join('\n'),
      { path: `posts/2026-09-03-${name}.md` },
    );
  }

  it('threads a reply post under what it names and counts it', async () => {
    const { admin, posts, conversation: read } = await reader();
    posts.upsert(hello());
    logReply(admin, { inReplyTo: POST, id: 'https://remote.example/notes/1' });
    posts.upsert(replyPost('answer', 'https://remote.example/notes/1'));

    const [note] = read.thread(hello(), DEFAULT_SITE_SETTINGS).replies;
    const answer = visible(note)?.replies[0];
    assert.equal(visible(answer)?.source, 'post');
    assert.equal(visible(answer)?.url, '/2026/09/answer/');
    assert.equal(read.thread(hello(), DEFAULT_SITE_SETTINGS).counts.replies, 2);
    // Only the note answers the post directly; the reply post answers the note.
    assert.equal(read.counts([hello()], DEFAULT_SITE_SETTINGS).get('/2026/09/hello/'), 1);
  });

  it('drops a note under a reply post once its author deletes it', async () => {
    const { admin, posts, conversation: read } = await reader();
    posts.upsert(hello());
    posts.upsert(replyPost('answer', POST));
    const ANSWER = 'https://blog.example/2026/09/answer/';
    logReply(admin, { inReplyTo: ANSWER, id: 'https://remote.example/notes/1' });
    logReply(admin, { inReplyTo: ANSWER, id: 'https://remote.example/notes/2' });
    admin.logInboxActivity({
      activityId: 'https://remote.example/deletes/1',
      activityType: 'Delete',
      actorId: 'https://remote.example/users/ada',
      objectId: 'https://remote.example/notes/1',
      json: JSON.stringify({
        type: 'Delete',
        actor: 'https://remote.example/users/ada',
        object: { id: 'https://remote.example/notes/1', type: 'Tombstone' },
      }),
    });

    const [answer] = read.thread(hello(), DEFAULT_SITE_SETTINGS).replies;
    assert.equal(visible(answer)?.url, '/2026/09/answer/');
    assert.deepEqual(
      visible(answer)?.replies.map((reply) => reply.id),
      ['https://remote.example/notes/2'],
    );
  });

  it('ends at two reply posts that answer each other', async () => {
    const { posts, conversation: read } = await reader();
    const two = replyPost('two', 'https://blog.example/2026/09/three/');
    posts.upsert(two);
    posts.upsert(replyPost('three', 'https://blog.example/2026/09/two/'));

    const thread = read.thread(two, DEFAULT_SITE_SETTINGS);
    assert.equal(thread.counts.replies, 1);
    assert.equal(visible(thread.replies[0])?.url, '/2026/09/three/');
  });

  it('puts an unlisted reply post among the site’s latest, naming the thread’s post', async () => {
    const { posts, conversation: read } = await reader();
    posts.upsert(hello());
    posts.upsert(replyPost('one', POST));
    posts.upsert(replyPost('two', 'https://blog.example/2026/09/one/', '2026-09-04T09:00:00Z'));

    const latest = read.latest(10, DEFAULT_SITE_SETTINGS);
    assert.deepEqual(
      latest.map((entry) => [entry.url, entry.post.permalink]),
      [
        ['/2026/09/two/', '/2026/09/hello/'],
        ['/2026/09/one/', '/2026/09/hello/'],
      ],
    );
  });
});

describe('what a /replies/ key names (TASK-327)', () => {
  function keyOf(guid: string): string {
    return createHash('sha256').update(guid).digest('hex').slice(0, 16);
  }

  /** The same store, refusing every read that walks a whole source. */
  function refusingScans<T extends object>(target: T, scans: readonly string[]): T {
    return new Proxy(target, {
      get(object, property, receiver) {
        if (typeof property === 'string' && scans.includes(property)) {
          return () => assert.fail(`${property} walked the site`);
        }
        return Reflect.get(object, property, receiver) as unknown;
      },
    });
  }

  it('finds a post, a comment and a note by key without walking any source', async () => {
    const { admin, posts, contentDir } = await reader();
    posts.upsert(hello());
    indexComment(admin, hello(), {
      id: '00000000000000c1',
      name: 'Ada',
      html: '<p>Hi.</p>',
      submitted: '2026-09-02T12:00:00.000Z',
    });
    logReply(admin, { inReplyTo: POST, id: 'https://remote.example/notes/1' });
    const read = createConversation({
      admin: refusingScans(admin, ['listComments', 'listReplies']),
      store: refusingScans(posts, ['listAll', 'listReplyPosts', 'listPosts']),
      contentDir,
      baseUrl: BASE_URL,
      users: () => [],
    });

    assert.equal(
      read.repliesTo('0123456789abcdef', DEFAULT_SITE_SETTINGS),
      undefined,
      'an unknown key',
    );
    assert.equal(
      read.repliesTo(keyOf(POST), DEFAULT_SITE_SETTINGS)?.reply,
      null,
      'the post itself',
    );
    assert.equal(
      read.repliesTo('00000000000000c1', DEFAULT_SITE_SETTINGS)?.reply?.id,
      '00000000000000c1',
      'a comment',
    );
    assert.equal(
      read.repliesTo(keyOf(`${BASE_URL}/comment/00000000000000c1/`), DEFAULT_SITE_SETTINGS),
      undefined,
      'a comment is named by its key alone, not the key of its page',
    );
    assert.equal(
      read.repliesTo(keyOf('https://remote.example/notes/1'), DEFAULT_SITE_SETTINGS)?.reply?.id,
      'https://remote.example/notes/1',
      'a fediverse note',
    );
  });
});
