import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { remoteHostsDoNotExist } from '../__testing__/offline.ts';
import {
  addComment,
  commentsFile,
  rebuildCommentIndexes,
  updateComment,
} from '../comments/records.ts';
import type { NewComment } from '../comments/records.ts';
import { repliesKey } from '../content/guids.ts';
import type { CommentReport } from '../forms/checker.ts';
import type { Cms, GeekityConfig } from '../index.ts';
import { createMemoryMailProvider } from '../mail/memory.ts';
import type { MemoryMailProvider } from '../mail/memory.ts';
import { csrfField, sandbox, signedIn } from './__testing__/harness.ts';
import { saveSettings } from './__testing__/settings.ts';
import type { Browser } from './__testing__/harness.ts';
import {
  COMMENT_ADMIN_FIELDS,
  COMMENTS_MODERATE_PATH,
  COMMENTS_PATH,
  COMMENTS_REPLY_PATH,
} from './comments.ts';

/**
 * The moderation queue as a moderator meets it: three lists, four actions, and
 * a number on the dashboard that says somebody is waiting.
 */

// A reply post answering a fediverse note reads it, and here that host does not answer.
remoteHostsDoNotExist();

const box = sandbox();

after(async () => {
  await box.cleanup();
});

/** The post everything below is commented on. */
const POST = `---
title: Hello world
date: '2026-09-19T09:00:00Z'
permalink: /2026/09/hello-world/
---

Words.
`;

/**
 * The moment the site's clock is stopped at: the day after the post, so it is
 * published and still open, whenever these tests are actually run.
 */
const NOW = new Date('2026-09-20T12:00:00.000Z');

/** A signed-in admin over a site with one post. */
async function moderating(
  config: GeekityConfig = {},
): Promise<{ cms: Cms; agent: Browser; token: string }> {
  const contentDir = await box.dir('geekity-moderation-content-');
  const dataDir = await box.dir('geekity-moderation-data-');
  await mkdir(path.join(contentDir, 'posts'), { recursive: true });
  await writeFile(path.join(contentDir, 'posts/2026-09-19-hello-world.md'), POST, 'utf8');

  const cms = await box.open({
    contentDir,
    dataDir,
    baseUrl: 'https://blog.example',
    now: () => NOW,
    ...config,
  });
  const agent = await signedIn(cms);
  const token = csrfField(await (await agent.get(COMMENTS_PATH)).text());
  assert.ok(token !== undefined, 'the queue carried a CSRF token');
  return { cms, agent, token };
}

/** One stored comment on the post. */
function comment(overrides: Partial<NewComment> = {}): NewComment {
  return {
    permalink: '/2026/09/hello-world/',
    source: 'comment',
    kind: 'reply',
    status: 'pending',
    author: { name: 'Ada Lovelace', url: null, email: 'ada@example.com', avatar: null },
    content: { markdown: 'Good post.', html: '<p>Good post.</p>\n' },
    submitted: '2026-09-19T10:00:00.000Z',
    addressHash: 'deadbeefcafe',
    notify: false,
    inReplyTo: null,
    url: null,
    ...overrides,
  };
}

/** Store one comment straight into the files, the way the form would. */
async function stored(cms: Cms, overrides: Partial<NewComment> = {}): Promise<string> {
  const written = await addComment(
    { admin: cms.admin, contentDir: cms.config.contentDir, dataDir: cms.config.dataDir },
    comment(overrides),
  );
  return written.id;
}

/** The digest each Approve button of the screen carries. */
function seenIn(html: string): string[] {
  const field = new RegExp(`name="${COMMENT_ADMIN_FIELDS.seen}" value="([^"]+)"`, 'g');
  return [...html.matchAll(field)].map((match) => match[1] ?? '');
}

describe('the comments screen', () => {
  it('opens on what is waiting, and counts each list', async () => {
    const { cms, agent } = await moderating();
    await stored(cms);
    await stored(cms, {
      status: 'approved',
      content: { markdown: 'Let through.', html: '<p>Let through.</p>' },
    });
    await stored(cms, {
      status: 'spam',
      content: { markdown: 'Buy pills.', html: '<p>Buy pills.</p>' },
    });

    const html = await (await agent.get(COMMENTS_PATH)).text();

    assert.match(html, /Pending \(1\)/);
    assert.match(html, /Approved \(1\)/);
    assert.match(html, /Spam \(1\)/);
    assert.match(html, /Good post\./);
    assert.ok(!html.includes('Buy pills.'), 'the spam list is not the pending one');
    // The email is the one thing only this screen shows.
    assert.match(html, /ada@example\.com/);
  });

  it('shows an edit that waits beside the words on the page, and approves it onto them', async () => {
    const { cms, agent, token } = await moderating();
    const note = 'https://remote.example/users/ada/statuses/1';
    const fediverse = {
      source: 'activitypub' as const,
      author: { name: 'Ada Lovelace', url: null, email: null, avatar: null },
      actor: 'https://remote.example/users/ada',
      addressHash: null,
    };
    const id = await stored(cms, {
      ...fediverse,
      id: repliesKey(note),
      status: 'approved',
      origin: note,
      content: { markdown: 'Approved words.', html: '<p>Approved words.</p>' },
    });
    const edit = await stored(cms, {
      ...fediverse,
      edits: note,
      content: { markdown: 'New words.', html: '<p>New words.</p>' },
    });

    const html = await (await agent.get(COMMENTS_PATH)).text();
    const [seen] = seenIn(html);
    assert.match(
      html,
      /On the page now[\s\S]*Approved words\.[\s\S]*Edited by its author to[\s\S]*New words\./,
    );

    await agent.post(COMMENTS_MODERATE_PATH, {
      csrf_token: token,
      [COMMENT_ADMIN_FIELDS.id]: edit,
      [COMMENT_ADMIN_FIELDS.action]: 'approve',
      [COMMENT_ADMIN_FIELDS.seen]: seen ?? '',
    });
    assert.equal(cms.admin.getComment(edit), undefined);
    assert.equal(cms.admin.getComment(id)?.content.html, '<p>New words.</p>');
    assert.equal(cms.admin.getComment(id)?.status, 'approved');
  });

  it('links no author address in a comment file that is not a web address', async () => {
    const { cms, agent } = await moderating();
    const { contentDir, dataDir } = cms.config;
    const file = commentsFile(contentDir, '/2026/09/hello-world/');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(
      file,
      `${JSON.stringify({
        post: '/2026/09/hello-world/',
        comments: [
          {
            id: '0000000000000001',
            source: 'webmention',
            kind: 'reply',
            status: 'pending',
            author: { name: 'Mallory', url: 'javascript:alert(1)', avatar: null },
            content: { markdown: 'Waiting.', html: '<p>Waiting.</p>' },
            submitted: '2026-09-20T09:00:00.000Z',
            url: 'https://mallory.example/reply',
          },
        ],
      })}\n`,
    );
    rebuildCommentIndexes({ admin: cms.admin, contentDir, dataDir });

    const html = await (await agent.get(COMMENTS_PATH)).text();
    assert.match(html, /Waiting\./);
    assert.doesNotMatch(html, /javascript:/);
  });

  it('shows the nearest page there is for a page number it does not have', async () => {
    const { cms, agent } = await moderating();
    await stored(cms);

    for (const page of ['1e400', '1e20', '2', '0', '-1e400', 'two']) {
      const response = await agent.get(`${COMMENTS_PATH}?page=${page}`);
      assert.equal(response.status, 200, page);
      assert.match(await response.text(), /Good post\./, page);
    }
  });

  it('shows the spam list when asked for it', async () => {
    const { cms, agent } = await moderating();
    await stored(cms, {
      status: 'spam',
      content: { markdown: 'Buy pills.', html: '<p>Buy pills.</p>' },
    });

    const html = await (await agent.get(`${COMMENTS_PATH}?status=spam`)).text();
    assert.match(html, /Buy pills\./);
  });

  it('approves a comment, which puts it on the page', async () => {
    const { cms, agent, token } = await moderating();
    const id = await stored(cms);

    const response = await agent.post(COMMENTS_MODERATE_PATH, {
      csrf_token: token,
      [COMMENT_ADMIN_FIELDS.id]: id,
      [COMMENT_ADMIN_FIELDS.action]: 'approve',
      [COMMENT_ADMIN_FIELDS.status]: 'pending',
    });

    assert.equal(response.status, 303);
    assert.equal(cms.admin.getComment(id)?.status, 'approved');
    assert.match(await (await cms.app.request('/2026/09/hello-world/')).text(), /Good post\./);
  });

  it('does not approve words that changed after the screen was opened', async () => {
    const { cms, agent, token } = await moderating();
    const id = await stored(cms, {
      source: 'webmention',
      url: 'https://them.example/note',
      author: { name: 'Grace Hopper', url: null, email: null, avatar: null },
    });
    const press = async (seen: string, action: string): Promise<string> => {
      const { headers } = await agent.post(COMMENTS_MODERATE_PATH, {
        csrf_token: token,
        [COMMENT_ADMIN_FIELDS.id]: id,
        [COMMENT_ADMIN_FIELDS.action]: action,
        [COMMENT_ADMIN_FIELDS.seen]: seen,
      });
      return await (await agent.get(headers.get('location') ?? '')).text();
    };
    const [before = ''] = seenIn(await (await agent.get(COMMENTS_PATH)).text());
    const { contentDir, dataDir } = cms.config;
    await updateComment({ admin: cms.admin, contentDir, dataDir }, id, {
      content: { markdown: 'Other words.', html: '<p>Other words.</p>' },
    });

    for (const seen of [before, '']) {
      const html = await press(seen, 'approve');
      assert.match(html, /Grace Hopper’s comment has changed since you saw it/);
      assert.match(html, /Other words\./);
      assert.equal(cms.admin.getComment(id)?.status, 'pending');
    }

    const [now = ''] = seenIn(await (await agent.get(COMMENTS_PATH)).text());
    await press(now, 'approve');
    assert.equal(cms.admin.getComment(id)?.status, 'approved');
    await press(before, 'spam');
    assert.equal(cms.admin.getComment(id)?.status, 'spam');
  });

  it('files a comment as spam and takes it off the page', async () => {
    const { cms, agent, token } = await moderating();
    const id = await stored(cms, { status: 'approved' });

    await agent.post(COMMENTS_MODERATE_PATH, {
      csrf_token: token,
      [COMMENT_ADMIN_FIELDS.id]: id,
      [COMMENT_ADMIN_FIELDS.action]: 'spam',
      [COMMENT_ADMIN_FIELDS.status]: 'approved',
    });

    assert.equal(cms.admin.getComment(id)?.status, 'spam');
    assert.ok(
      !(await (await cms.app.request('/2026/09/hello-world/')).text()).includes('Good post.'),
      'spam is off the page',
    );
  });

  it('deletes a comment from the file as well as the index', async () => {
    const { cms, agent, token } = await moderating();
    const id = await stored(cms);

    await agent.post(COMMENTS_MODERATE_PATH, {
      csrf_token: token,
      [COMMENT_ADMIN_FIELDS.id]: id,
      [COMMENT_ADMIN_FIELDS.action]: 'delete',
      [COMMENT_ADMIN_FIELDS.status]: 'pending',
    });

    assert.equal(cms.admin.getComment(id), undefined);
    assert.equal(cms.admin.listComments({}).length, 0);
  });

  it('posts a reply under the comment it answers, as a reply post (TASK-326)', async () => {
    const { cms, agent, token } = await moderating();
    const id = await stored(cms, { status: 'approved' });

    await agent.post(COMMENTS_REPLY_PATH, {
      csrf_token: token,
      [COMMENT_ADMIN_FIELDS.id]: id,
      [COMMENT_ADMIN_FIELDS.body]: 'Thanks, **Ada**.',
      [COMMENT_ADMIN_FIELDS.status]: 'approved',
    });

    assert.equal(
      cms.admin.listCommentsFor('/2026/09/hello-world/').length,
      1,
      'no comment was added',
    );
    const reply = cms.store.listAll({ type: 'post' }).find((post) => post.inReplyTo !== undefined);
    assert.equal(reply?.inReplyTo, `https://blog.example/comment/${id}/`);
    assert.match(reply.html, /<strong>Ada<\/strong>/);

    const html = await (await cms.app.request('/2026/09/hello-world/')).text();
    assert.ok(
      /<ol class="children">[\s\S]*?Thanks, <strong>Ada<\/strong>[\s\S]*?<\/ol>/.test(html),
      `the reply is nested under the comment: ${html}`,
    );
  });

  it('answers an imported fediverse comment by the note it came from', async () => {
    const note = 'https://social.example/users/grace/statuses/1';
    const { cms, agent, token } = await moderating();
    for (const from of [{ origin: note, url: 'https://social.example/@grace/1' }, { url: note }]) {
      const id = await stored(cms, {
        source: 'activitypub',
        status: 'approved',
        migrated: true,
        ...from,
      });

      await agent.post(COMMENTS_REPLY_PATH, {
        csrf_token: token,
        [COMMENT_ADMIN_FIELDS.id]: id,
        [COMMENT_ADMIN_FIELDS.body]: 'Thanks, Grace.',
        [COMMENT_ADMIN_FIELDS.status]: 'approved',
      });
    }

    const replies = cms.store.listAll({ type: 'post' }).filter((post) => post.inReplyTo);
    assert.deepEqual(
      replies.map((post) => post.inReplyTo),
      [note, note],
    );
  });

  it('refuses a reply with nothing in it', async () => {
    const { cms, agent, token } = await moderating();
    const id = await stored(cms);

    await agent.post(COMMENTS_REPLY_PATH, {
      csrf_token: token,
      [COMMENT_ADMIN_FIELDS.id]: id,
      [COMMENT_ADMIN_FIELDS.body]: '   ',
      [COMMENT_ADMIN_FIELDS.status]: 'pending',
    });

    assert.equal(cms.admin.listCommentsFor('/2026/09/hello-world/').length, 1);
  });

  it('shows how many comments are waiting on the dashboard', async () => {
    const { cms, agent } = await moderating();
    await stored(cms);
    await stored(cms, {
      author: { name: 'Grace', url: null, email: 'g@example.com', avatar: null },
    });

    const html = await (await agent.get('/admin')).text();

    assert.match(html, /Comments waiting/);
    assert.match(
      html,
      /href="\/admin\/comments\?status=pending"[^>]*>\s*<div class="stat-title">Comments waiting<\/div>\s*<div class="stat-value[^"]*">2</,
    );
  });
});

describe('the checker the moderation actions correct', () => {
  /** A checker that remembers what it was told, and has no opinion on the way in. */
  function recorder(): {
    spam: CommentReport[];
    ham: CommentReport[];
    check: () => 'unknown';
    reportSpam: (report: CommentReport) => void;
    reportHam: (report: CommentReport) => void;
  } {
    const spam: CommentReport[] = [];
    const ham: CommentReport[] = [];
    return {
      spam,
      ham,
      check: () => 'unknown',
      reportSpam: (report) => spam.push(report),
      reportHam: (report) => ham.push(report),
    };
  }

  it('is told when a moderator files something as spam', async () => {
    const checker = recorder();
    const { cms, agent, token } = await moderating({ commentChecker: checker });
    const id = await stored(cms, { status: 'approved' });

    await agent.post(COMMENTS_MODERATE_PATH, {
      csrf_token: token,
      [COMMENT_ADMIN_FIELDS.id]: id,
      [COMMENT_ADMIN_FIELDS.action]: 'spam',
      [COMMENT_ADMIN_FIELDS.status]: 'approved',
    });

    assert.equal(checker.spam.length, 1);
    assert.equal(checker.spam[0]?.comment.id, id);
    assert.equal(checker.spam[0]?.url, 'https://blog.example/2026/09/hello-world/');
    assert.equal(checker.ham.length, 0);
  });

  it('is told when a moderator lets something out of the spam list', async () => {
    const checker = recorder();
    const { cms, agent, token } = await moderating({ commentChecker: checker });
    const id = await stored(cms, { status: 'spam' });

    await agent.post(COMMENTS_MODERATE_PATH, {
      csrf_token: token,
      [COMMENT_ADMIN_FIELDS.id]: id,
      [COMMENT_ADMIN_FIELDS.action]: 'approve',
      [COMMENT_ADMIN_FIELDS.status]: 'spam',
    });

    assert.equal(checker.ham.length, 1);
    assert.equal(checker.ham[0]?.comment.id, id);
    assert.equal(checker.spam.length, 0);
  });

  it('is not told when approving something that was only waiting', async () => {
    const checker = recorder();
    const { cms, agent, token } = await moderating({ commentChecker: checker });
    const id = await stored(cms);

    await agent.post(COMMENTS_MODERATE_PATH, {
      csrf_token: token,
      [COMMENT_ADMIN_FIELDS.id]: id,
      [COMMENT_ADMIN_FIELDS.action]: 'approve',
      [COMMENT_ADMIN_FIELDS.status]: 'pending',
    });

    assert.equal(checker.ham.length, 0);
    assert.equal(checker.spam.length, 0);
  });
});

describe('the editor’s Comments field', () => {
  /** The editor for the fixture post, and the token to save it with. */
  async function editing(agent: Browser): Promise<{ html: string; token: string }> {
    const html = await (await agent.get('/admin/posts/hello-world')).text();
    const token = csrfField(html);
    assert.ok(token !== undefined, 'the editor carried a CSRF token');
    return { html, token };
  }

  it('offers three answers and starts on the site’s own rules', async () => {
    const { agent } = await moderating();
    const { html } = await editing(agent);

    assert.match(html, /<select id="editor-comments" name="comments"[\s>]/);
    assert.match(
      html,
      /<option value=""[^>]* selected>Follow the site settings \(open for posts, closing 14 days after the date\)<\/option>/,
    );
    assert.match(html, /<option value="open">Open<\/option>/);
    assert.match(html, /<option value="closed">Closed<\/option>/);
  });

  it('names what the site settings say for the document’s type', async () => {
    const { agent } = await moderating();
    const label = async (url: string): Promise<string | undefined> =>
      /<option value=""[^>]*>(Follow the site settings[^<]*)<\/option>/.exec(
        await (await agent.get(url)).text(),
      )?.[1];

    assert.equal(await label('/admin/pages/new'), 'Follow the site settings (closed for pages)');

    await saveSettings(agent, 'discussion', {
      comments_on_pages: '1',
      comments_close_after_days: '0',
    });
    assert.equal(await label('/admin/pages/new'), 'Follow the site settings (open for pages)');
    assert.equal(
      await label('/admin/posts/new?kind=note'),
      'Follow the site settings (open for posts)',
    );

    await saveSettings(agent, 'discussion', { comments: '', comments_on_pages: '1' });
    assert.equal(
      await label('/admin/pages/new'),
      'Follow the site settings (comments are off on this site)',
    );
  });

  it('writes comments: false into the front matter, and closes the post', async () => {
    const { cms, agent } = await moderating();
    const { token } = await editing(agent);

    await agent.post('/admin/posts/hello-world', {
      csrf_token: token,
      title: 'Hello world',
      slug: 'hello-world',
      permalink: '/2026/09/hello-world/',
      date: '2026-09-19T09:00:00Z',
      tags: '',
      categories: '',
      description: '',
      comments: 'closed',
      body: 'Words.',
      hash: cms.store.getBySlug('hello-world')?.hash ?? '',
      action: 'update',
    });
    await cms.sync();

    assert.equal(cms.store.getBySlug('hello-world')?.extra['comments'], false);
    assert.ok(
      !(await (await cms.app.request('/2026/09/hello-world/')).text()).includes('id="respond"'),
      'the post is closed',
    );
    // And the editor comes back showing what the file says.
    assert.match((await editing(agent)).html, /<option value="closed" selected>Closed<\/option>/);
  });
});

describe('the reply notices this screen sets off (TASK-55)', () => {
  /** The site above with mail in a list rather than on a wire. */
  async function withMail(): Promise<{
    cms: Cms;
    agent: Browser;
    token: string;
    provider: MemoryMailProvider;
  }> {
    const provider = createMemoryMailProvider();
    const site = await moderating({
      mail: { provider, backoffMs: () => 0, logger: { info: () => {}, warn: () => {} } },
    });
    return { ...site, provider };
  }

  it('tells the commenter when Approve puts a reply on the page', async () => {
    const { cms, agent, token, provider } = await withMail();
    const parent = await stored(cms, { status: 'approved', notify: true });
    const reply = await stored(cms, {
      author: { name: 'Grace Hopper', url: null, email: 'grace@example.com', avatar: null },
      content: { markdown: 'And another thing.', html: '<p>And another thing.</p>\n' },
      inReplyTo: parent,
    });

    await agent.post(COMMENTS_MODERATE_PATH, {
      csrf_token: token,
      [COMMENT_ADMIN_FIELDS.id]: reply,
      [COMMENT_ADMIN_FIELDS.action]: 'approve',
    });
    await cms.notifications.settled();
    await cms.mail.settled();

    assert.equal(provider.sent.length, 1);
    assert.deepEqual(
      provider.sent[0]?.to.map((to) => to.address),
      ['ada@example.com'],
    );
    assert.match(provider.sent[0]?.text ?? '', /And another thing\./);
  });

  it('tells them when a moderator answers them from the Reply box', async () => {
    const { cms, agent, token, provider } = await withMail();
    const parent = await stored(cms, { status: 'approved', notify: true });

    await agent.post(COMMENTS_REPLY_PATH, {
      csrf_token: token,
      [COMMENT_ADMIN_FIELDS.id]: parent,
      [COMMENT_ADMIN_FIELDS.body]: 'Thank you for reading.',
    });
    await cms.notifications.settled();
    await cms.mail.settled();

    assert.equal(provider.sent.length, 1);
    assert.match(provider.sent[0]?.text ?? '', /Thank you for reading\./);
  });

  it('says nothing when Spam or Delete is what happened', async () => {
    const { cms, agent, token, provider } = await withMail();
    const parent = await stored(cms, { status: 'approved', notify: true });
    const reply = await stored(cms, { inReplyTo: parent });

    await agent.post(COMMENTS_MODERATE_PATH, {
      csrf_token: token,
      [COMMENT_ADMIN_FIELDS.id]: reply,
      [COMMENT_ADMIN_FIELDS.action]: 'spam',
    });
    await cms.notifications.settled();
    await cms.mail.settled();

    assert.equal(provider.sent.length, 0);
  });
});
