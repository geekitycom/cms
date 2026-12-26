import assert from 'node:assert/strict';
import { chmod, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, it, mock } from 'node:test';

import { sandbox } from '../admin/__testing__/harness.ts';
import { webmentionKey } from '../content/guids.ts';
import type { Cms } from '../index.ts';
import { COMMENT_POST_PATH } from './form.ts';
import {
  addComment,
  commentEmailsFile,
  commentsFile,
  deleteComment,
  readComments,
  updateComment,
} from './records.ts';
import { COMMENT_FIELDS } from './submission.ts';

const box = sandbox();
after(() => box.cleanup());

const NOW = new Date('2026-09-20T12:00:00.000Z');
const AUGUST = '/2026/08/hello/';
const SEPTEMBER = '/2026/09/hello/';
const AUGUST_FILE = 'posts/2026-08-10-hello.md';
const SEPTEMBER_FILE = 'posts/2026-09-19-hello.md';

function post(title: string, date: string, permalink: string, more: string[] = []): string {
  return [
    '---',
    `title: ${title}`,
    `date: '${date}T09:00:00Z'`,
    `permalink: ${permalink}`,
    'comments: true',
    ...more,
    '---',
    '',
    `Words of ${title}.`,
    '',
  ].join('\n');
}

const TWO_POSTS = {
  [AUGUST_FILE]: post('August', '2026-08-10', AUGUST),
  [SEPTEMBER_FILE]: post('September', '2026-09-19', SEPTEMBER),
};

function comment(id: string, name: string, values: Record<string, unknown> = {}): object {
  return {
    id: id.padStart(16, '0'),
    source: 'comment',
    kind: 'reply',
    status: 'approved',
    author: { name, url: null, avatar: null },
    content: { markdown: `${name} says so.`, html: `<p>${name} says so.</p>` },
    submitted: '2026-09-19T10:00:00.000Z',
    addressHash: null,
    inReplyTo: null,
    url: null,
    ...values,
  };
}

interface Site {
  readonly contentDir: string;
  readonly dataDir: string;
}

async function write(root: string, files: Record<string, string>): Promise<void> {
  for (const [relative, contents] of Object.entries(files)) {
    const file = path.join(root, ...relative.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents, { mode: relative.startsWith('comments/') ? 0o600 : 0o644 });
  }
}

async function laidOut(
  content: Record<string, string>,
  data: Record<string, string> = {},
): Promise<Site> {
  const contentDir = await box.dir('geekity-shared-slug-content-');
  const dataDir = await box.dir('geekity-shared-slug-data-');
  await write(contentDir, content);
  await write(dataDir, data);
  return { contentDir, dataDir };
}

async function boot({ contentDir, dataDir }: Site): Promise<Cms> {
  return await box.open({
    contentDir,
    dataDir,
    baseUrl: 'https://blog.example',
    trustProxy: true,
    now: () => NOW,
  });
}

async function page(cms: Cms, permalink: string): Promise<string> {
  const response = await cms.app.request(permalink);
  assert.equal(response.status, 200);
  return await response.text();
}

function postFieldOf(html: string): string {
  const field = new RegExp(`name="${COMMENT_FIELDS.post}" value="([^"]*)"`).exec(html);
  assert.ok(field !== null, 'the form names its post');
  return field[1] ?? '';
}

async function submit(cms: Cms, postField: string, body = 'Good post.'): Promise<Response> {
  return await cms.app.request(COMMENT_POST_PATH, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-forwarded-for': '198.51.100.7',
    },
    body: new URLSearchParams({
      [COMMENT_FIELDS.post]: postField,
      [COMMENT_FIELDS.name]: 'Ada Lovelace',
      [COMMENT_FIELDS.email]: 'ada@example.com',
      [COMMENT_FIELDS.body]: body,
      [COMMENT_FIELDS.loaded]: String(NOW.getTime() - 60_000),
    }).toString(),
  });
}

async function snapshot(root: string): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  const names = await readdir(root, { recursive: true }).catch(() => []);
  for (const name of names.toSorted()) {
    const file = path.join(root, name);
    const stats = await stat(file);
    if (stats.isFile()) {
      found[name] =
        `${String(stats.mtimeMs)} ${String(stats.mode)} ${await readFile(file, 'utf8')}`;
    }
  }
  return found;
}

async function commentFilesOf(site: Site): Promise<[string[], string[]]> {
  const names = async (root: string) =>
    (await readdir(path.join(root, 'comments')).catch(() => [])).toSorted();
  return [await names(path.join(site.contentDir, '_data')), await names(site.dataDir)];
}

const fileOf = (permalink: string) => path.basename(commentsFile('/', permalink));
const said = (site: Site, permalink: string) =>
  readComments(site, permalink).map(({ author }) => author.name);

describe('comments on two posts with one slug', () => {
  it('keeps a comment on the post whose form it came from', async () => {
    const site = await laidOut(TWO_POSTS);
    const cms = await boot(site);

    const response = await submit(cms, postFieldOf(await page(cms, AUGUST)), 'About August.');

    assert.equal(response.headers.get('location'), `${AUGUST}?comment=pending#respond`);
    assert.deepEqual(
      cms.admin.listComments({}).map(({ permalink }) => permalink),
      [AUGUST],
    );
    assert.deepEqual(said(site, AUGUST), ['Ada Lovelace']);
    assert.deepEqual(said(site, SEPTEMBER), []);
  });

  it('shows an approved comment on its own post only', async () => {
    const site = await laidOut(TWO_POSTS);
    const cms = await boot(site);
    await submit(cms, postFieldOf(await page(cms, SEPTEMBER)), 'Only about September.');
    const [held] = cms.admin.listComments({});
    await updateComment({ admin: cms.admin, ...site }, held?.id ?? '', { status: 'approved' });

    assert.match(await page(cms, SEPTEMBER), /Only about September\./);
    assert.doesNotMatch(await page(cms, AUGUST), /Only about September\./);
    const feed = await cms.app.request(`${AUGUST}feed/`);
    assert.doesNotMatch(await feed.text(), /Only about September\./);
  });

  it('moves the comments of the post that is renamed, and leaves the other’s', async () => {
    const site = await laidOut(TWO_POSTS);
    const first = await boot(site);
    for (const permalink of [AUGUST, SEPTEMBER]) await submit(first, permalink);
    await first.close();

    await write(site.contentDir, {
      [AUGUST_FILE]: post('August', '2026-08-10', '/2026/08/greetings/', [
        `redirect_from: ${AUGUST}`,
      ]),
    });
    const cms = await boot(site);

    assert.deepEqual(said(site, '/2026/08/greetings/'), ['Ada Lovelace']);
    assert.deepEqual(said(site, SEPTEMBER), ['Ada Lovelace']);
    assert.deepEqual(await commentFilesOf(site), [
      [fileOf('/2026/08/greetings/'), fileOf(SEPTEMBER)].toSorted(),
      [fileOf('/2026/08/greetings/'), fileOf(SEPTEMBER)].toSorted(),
    ]);
    assert.equal(cms.admin.listCommentsFor('/2026/08/greetings/').length, 1);
  });

  it('follows a permalink edited in the file with no redirect_from', async () => {
    const site = await laidOut(TWO_POSTS);
    const cms = await boot(site);
    for (const permalink of [AUGUST, SEPTEMBER]) await submit(cms, permalink);

    await write(site.contentDir, {
      [AUGUST_FILE]: post('August', '2026-07-10', '/2026/07/hello/'),
    });
    await cms.sync();

    assert.deepEqual(said(site, '/2026/07/hello/'), ['Ada Lovelace']);
    assert.deepEqual(said(site, SEPTEMBER), ['Ada Lovelace']);
    assert.equal(readComments(site, '/2026/07/hello/')[0]?.author.email, 'ada@example.com');
  });

  it('leaves comments at an address another post has taken', async () => {
    const site = await laidOut(TWO_POSTS);
    const cms = await boot(site);
    await submit(cms, AUGUST);

    await write(site.contentDir, {
      [AUGUST_FILE]: post('August', '2026-08-10', '/2026/08/greetings/'),
      'posts/2026-08-11-new.md': post('New', '2026-08-11', AUGUST),
    });
    await cms.sync();

    assert.deepEqual(said(site, AUGUST), ['Ada Lovelace']);
    assert.deepEqual(said(site, '/2026/08/greetings/'), []);
  });

  it('moves with the live post when a post in the trash has the address it left', async () => {
    const site = await laidOut({
      [`_trash/${AUGUST_FILE}`]: TWO_POSTS[AUGUST_FILE],
      'posts/2026-08-11-new.md': post('New', '2026-08-11', AUGUST),
    });
    const cms = await boot(site);
    await submit(cms, AUGUST, 'About the live one.');
    const [held] = cms.admin.listComments({});
    await updateComment({ admin: cms.admin, ...site }, held?.id ?? '', { status: 'approved' });

    await write(site.contentDir, {
      'posts/2026-08-11-new.md': post('New', '2026-07-11', '/2026/07/hello/', [
        `redirect_from: ${AUGUST}`,
      ]),
    });
    await cms.sync();

    assert.match(await page(cms, '/2026/07/hello/'), /About the live one\./);
    assert.deepEqual(said(site, AUGUST), []);
  });

  it('moves with the post that just left an address, not one that left it before', async () => {
    for (const redirect of [[], ['redirect_from: /spot/']]) {
      const site = await laidOut({
        'posts/first.md': post('First', '2026-08-11', '/first/', ['redirect_from: /spot/']),
        'posts/second.md': post('Second', '2026-08-10', '/spot/'),
      });
      const cms = await boot(site);
      await submit(cms, '/spot/');

      await write(site.contentDir, {
        'posts/second.md': post('Second', '2026-08-10', '/second/', redirect),
      });
      await cms.sync();

      assert.deepEqual(said(site, '/second/'), ['Ada Lovelace']);
      assert.deepEqual(said(site, '/first/'), []);
    }
  });
});

describe('the post a comment form names', () => {
  it('may be a slug, while one served post has it', async () => {
    const site = await laidOut({
      ...TWO_POSTS,
      'posts/2026-09-01-alone.md': post('Alone', '2026-09-01', '/2026/09/alone/'),
      'posts/2026-08-01-alone.md': post('Draft', '2026-08-01', '/2026/08/alone/', ['draft: true']),
    });
    const cms = await boot(site);

    const alone = await submit(cms, 'alone');
    assert.match(alone.headers.get('location') ?? '', /^\/2026\/09\/alone\//);

    assert.equal((await submit(cms, 'hello')).status, 409, 'two posts have it');
    assert.equal((await submit(cms, 'nothing')).status, 404);
    assert.equal((await submit(cms, '/2026/08/alone/')).status, 404, 'a draft');
    assert.equal((await submit(cms, '')).status, 404);
    assert.equal(cms.admin.listComments({}).length, 1);
  });

  it('may be a permalink the post has moved from', async () => {
    const site = await laidOut({
      [AUGUST_FILE]: post('August', '2026-08-10', '/2026/08/greetings/', [
        `redirect_from: ${AUGUST}`,
      ]),
    });
    const cms = await boot(site);

    const response = await submit(cms, AUGUST);
    assert.match(response.headers.get('location') ?? '', /^\/2026\/08\/greetings\//);
  });
});

const HEART = '/2026/07/i-♥-rss/';
const LONE = '/2026/09/lone/';
const GONE = '/2026/01/gone/';

const IDS = { lone: '1', august: '2', september: '3', heart: '4', gone: '5', reply: '6' } as const;
const idOf = (key: keyof typeof IDS) => IDS[key].padStart(16, '0');

function commentFile(permalink: string, comments: object[]): string {
  return JSON.stringify({ post: permalink, comments, kept: 'as it was' });
}

function emails(...keys: (keyof typeof IDS)[]): string {
  return JSON.stringify({
    comments: Object.fromEntries(
      keys.map((key) => [idOf(key), { email: `${key}@example.com`, notify: key === 'lone' }]),
    ),
  });
}

const BY_SLUG = {
  ...TWO_POSTS,
  'posts/2026-09-01-lone.md': post('Lone', '2026-09-01', LONE),
  'posts/2026-07-01-heart.md': post('Heart', '2026-07-01', HEART),
  '_data/comments/lone.json': commentFile(LONE, [comment(IDS.lone, 'Lone')]),
  '_data/comments/hello.json': commentFile(SEPTEMBER, [
    comment(IDS.august, 'August'),
    comment(IDS.september, 'September'),
    comment(IDS.reply, 'Reply', { inReplyTo: idOf('august') }),
    { unknown: 'an entry with no id' },
  ]),
  '_data/comments/i-%E2%99%A5-rss.json': commentFile(HEART, [comment(IDS.heart, 'Heart')]),
  '_data/comments/gone.json': commentFile(GONE, [comment(IDS.gone, 'Gone')]),
};

const EMAILS_BY_SLUG = {
  'comments/lone.json': emails('lone'),
  'comments/hello.json': emails('august', 'september'),
  'comments/i-%E2%99%A5-rss.json': emails('heart'),
  'comments/gone.json': emails('gone'),
};

const RENAMED = [LONE, SEPTEMBER, HEART, GONE].map(fileOf).toSorted();

async function bootHearing(site: Site): Promise<{ cms: Cms; logged: string[]; warned: string[] }> {
  const log = mock.method(console, 'log', () => undefined);
  const warn = mock.method(console, 'warn', () => undefined);
  try {
    const cms = await boot(site);
    const linesOf = (method: typeof log) =>
      method.mock.calls
        .map((call) => String((call.arguments as unknown[])[0]))
        .filter((line) => /comment/i.test(line));
    return { cms, logged: linesOf(log), warned: linesOf(warn as unknown as typeof log) };
  } finally {
    log.mock.restore();
    warn.mock.restore();
  }
}

async function assertMigrated(site: Site): Promise<void> {
  assert.deepEqual(await commentFilesOf(site), [RENAMED, RENAMED]);
  assert.deepEqual(said(site, LONE), ['Lone']);
  assert.deepEqual(said(site, SEPTEMBER), ['August', 'September', 'Reply']);
  assert.deepEqual(said(site, HEART), ['Heart']);
  assert.deepEqual(said(site, GONE), ['Gone']);
  assert.deepEqual(
    [LONE, SEPTEMBER, HEART, GONE].flatMap((permalink) =>
      readComments(site, permalink).map(({ author }) => author.email),
    ),
    [
      'lone@example.com',
      'august@example.com',
      'september@example.com',
      null,
      'heart@example.com',
      'gone@example.com',
    ],
  );
  assert.equal(readComments(site, LONE)[0]?.notify, true);
  for (const permalink of [LONE, SEPTEMBER, HEART, GONE]) {
    const { mode } = await stat(commentEmailsFile(site.dataDir, permalink));
    assert.equal(mode & 0o777, 0o600);
  }
  const shared = JSON.parse(
    await readFile(commentsFile(site.contentDir, SEPTEMBER), 'utf8'),
  ) as Record<string, unknown>;
  assert.equal(shared['post'], SEPTEMBER);
  assert.equal(shared['kept'], 'as it was');
  assert.deepEqual((shared['comments'] as unknown[]).at(-1), { unknown: 'an entry with no id' });
}

describe('comment files named by slug, at the next boot', () => {
  it('are named after their post’s permalink, once', async () => {
    const site = await laidOut(BY_SLUG, EMAILS_BY_SLUG);

    const first = await bootHearing(site);
    await assertMigrated(site);
    assert.equal(first.logged.length, 1, first.logged.join('\n'));
    assert.match(first.logged[0] ?? '', /Renamed 4 comment file/);
    assert.equal(first.warned.length, 1, first.warned.join('\n'));
    assert.match(first.warned[0] ?? '', /\/2026\/09\/hello\/ .*\/2026\/08\/hello\//);
    assert.match(await page(first.cms, SEPTEMBER), /August says so\./);
    assert.doesNotMatch(await page(first.cms, AUGUST), /says so\./);
    assert.match(await page(first.cms, HEART), /Heart says so\./);
    assert.equal(first.cms.admin.listCommentsFor(GONE).length, 1);
    await first.cms.close();

    const content = await snapshot(path.join(site.contentDir, '_data', 'comments'));
    const data = await snapshot(path.join(site.dataDir, 'comments'));
    const second = await bootHearing(site);
    assert.deepEqual([second.logged, second.warned], [[], []]);
    assert.deepEqual(await snapshot(path.join(site.contentDir, '_data', 'comments')), content);
    assert.deepEqual(await snapshot(path.join(site.dataDir, 'comments')), data);
  });

  it('end up the same when an earlier boot stopped after any one write', async () => {
    const whole = await laidOut(BY_SLUG, EMAILS_BY_SLUG);
    await (await bootHearing(whole)).cms.close();
    const written = JSON.parse(
      await readFile(commentsFile(whole.contentDir, SEPTEMBER), 'utf8'),
    ) as object;
    const comments = { [`_data/comments/${fileOf(SEPTEMBER)}`]: JSON.stringify(written) };
    const { '_data/comments/hello.json': _old, ...withoutOld } = BY_SLUG;
    const { 'comments/hello.json': _emails, ...withoutEmails } = EMAILS_BY_SLUG;
    const both = { [`comments/${fileOf(SEPTEMBER)}`]: emails('august', 'september') };

    const stops: [Record<string, string>, Record<string, string>][] = [
      [{ ...BY_SLUG, ...comments }, EMAILS_BY_SLUG],
      [{ ...withoutOld, ...comments }, EMAILS_BY_SLUG],
      [
        { ...withoutOld, ...comments },
        { ...EMAILS_BY_SLUG, ...both },
      ],
      [
        { ...withoutOld, ...comments },
        { ...withoutEmails, ...both },
      ],
    ];
    for (const [content, data] of stops) {
      const site = await laidOut(content, data);
      await bootHearing(site);
      await assertMigrated(site);
    }
  });

  it('keep the entries and emails a file at the new name already has', async () => {
    const site = await laidOut(
      {
        ...BY_SLUG,
        [`_data/comments/${fileOf(LONE)}`]: commentFile(LONE, [
          comment(IDS.lone, 'Lone, edited'),
          comment('9', 'Newer'),
        ]),
      },
      {
        ...EMAILS_BY_SLUG,
        [`comments/${fileOf(LONE)}`]: JSON.stringify({
          comments: { [idOf('lone')]: { email: 'edited@example.com', notify: false } },
        }),
      },
    );
    await bootHearing(site);

    assert.deepEqual(said(site, LONE), ['Lone, edited', 'Newer']);
    assert.equal(readComments(site, LONE)[0]?.author.email, 'edited@example.com');
  });

  it('stay on the post their file names when a newer one took the slug since', async () => {
    const site = await laidOut({
      ...TWO_POSTS,
      '_data/comments/hello.json': commentFile(AUGUST, [comment(IDS.august, 'August')]),
    });
    const { warned } = await bootHearing(site);

    assert.deepEqual(said(site, AUGUST), ['August']);
    assert.deepEqual(said(site, SEPTEMBER), []);
    assert.match(warned[0] ?? '', /\/2026\/08\/hello\/ .*\/2026\/09\/hello\//);
  });

  it('go to the newest post with the slug when their file names none', async () => {
    const site = await laidOut({
      ...TWO_POSTS,
      '_data/comments/hello.json': commentFile('', [comment(IDS.august, 'August')]),
    });
    await bootHearing(site);

    assert.deepEqual(said(site, AUGUST), []);
    assert.deepEqual(said(site, SEPTEMBER), ['August']);
  });

  it('go to the post that left the slug, not to the one that has it now', async () => {
    const site = await laidOut({
      [AUGUST_FILE]: post('August', '2026-08-10', '/2026/08/greetings/', [
        `redirect_from: ${AUGUST}`,
      ]),
      [SEPTEMBER_FILE]: TWO_POSTS[SEPTEMBER_FILE],
      '_data/comments/hello.json': commentFile(AUGUST, [comment(IDS.august, 'August')]),
    });
    const { warned } = await bootHearing(site);

    assert.deepEqual(said(site, '/2026/08/greetings/'), ['August']);
    assert.deepEqual(said(site, SEPTEMBER), []);
    assert.deepEqual(warned, []);
  });

  it('go to the post that left the slug when it is a draft or in the trash', async () => {
    for (const [file, more] of [
      [AUGUST_FILE, ['draft: true']],
      [`_trash/${AUGUST_FILE}`, []],
    ] as const) {
      const site = await laidOut({
        [file]: post('August', '2026-08-10', '/2026/08/greetings/', [
          `redirect_from: ${AUGUST}`,
          ...more,
        ]),
        [SEPTEMBER_FILE]: TWO_POSTS[SEPTEMBER_FILE],
        '_data/comments/hello.json': commentFile(AUGUST, [comment(IDS.august, 'August')]),
      });
      await bootHearing(site);

      assert.deepEqual(said(site, '/2026/08/greetings/'), ['August'], file);
      assert.deepEqual(said(site, SEPTEMBER), [], file);
    }
  });

  it('wait under their old name, shown, while a document that may be their post cannot be read', async () => {
    const site = await laidOut(
      {
        ...TWO_POSTS,
        '_data/comments/hello.json': commentFile(AUGUST, [
          comment(IDS.august, 'August'),
          comment(IDS.reply, 'Reply'),
        ]),
      },
      { 'comments/hello.json': emails('august') },
    );
    const files = await commentFilesOf(site);
    await write(site.contentDir, {
      [AUGUST_FILE]: post('August: part: one', '2026-08-10', AUGUST),
    });

    const { cms, warned } = await bootHearing(site);

    assert.deepEqual(await commentFilesOf(site), files);
    const about = warned.filter((line) => line.includes('hello.json'));
    assert.equal(about.length, 1, warned.join('\n'));
    assert.ok(about[0]?.includes(AUGUST) && about[0].includes(AUGUST_FILE), about[0]);
    assert.deepEqual(
      cms.admin.listCommentsFor(AUGUST).map(({ author }) => [author.name, author.email]),
      [
        ['August', 'august@example.com'],
        ['Reply', null],
      ],
    );
    assert.equal(cms.admin.listCommentsFor(SEPTEMBER).length, 0);

    const records = { admin: cms.admin, ...site };
    await assert.rejects(deleteComment(records, idOf('august')), /hello\.json/);
    await assert.rejects(updateComment(records, idOf('august'), { status: 'spam' }), /hello\.json/);
    assert.equal(cms.admin.listCommentsFor(AUGUST).length, 2, 'a refused change changes nothing');
    await cms.close();

    await write(site.contentDir, { [AUGUST_FILE]: TWO_POSTS[AUGUST_FILE] });
    const repaired = await bootHearing(site);
    assert.deepEqual(said(site, AUGUST), ['August', 'Reply']);
    assert.equal(readComments(site, AUGUST)[0]?.author.email, 'august@example.com');
    assert.deepEqual(said(site, SEPTEMBER), []);
    assert.match(await page(repaired.cms, AUGUST), /August says so\./);
  });

  it('stay shown on a post the index still has while its document cannot be read', async () => {
    const site = await laidOut(TWO_POSTS);
    await (await boot(site)).close();
    await write(site.contentDir, {
      [AUGUST_FILE]: post('August: part: one', '2026-08-10', AUGUST),
      '_data/comments/hello.json': commentFile(AUGUST, [comment(IDS.august, 'August')]),
    });
    const { cms } = await bootHearing(site);

    assert.match(await page(cms, AUGUST), /August says so\./);
    await submit(cms, AUGUST, 'Meanwhile.');
    assert.equal(cms.admin.listCommentsFor(AUGUST).length, 2);
    await cms.close();

    await write(site.contentDir, { [AUGUST_FILE]: TWO_POSTS[AUGUST_FILE] });
    await bootHearing(site);
    assert.deepEqual(said(site, AUGUST).toSorted(), ['Ada Lovelace', 'August']);
  });

  it('wait too when their file names no post', async () => {
    const nameless = await laidOut({
      [AUGUST_FILE]: TWO_POSTS[AUGUST_FILE],
      [SEPTEMBER_FILE]: post('September: part: one', '2026-09-19', SEPTEMBER),
      '_data/comments/hello.json': commentFile('', [comment(IDS.august, 'August')]),
    });
    await bootHearing(nameless);
    assert.deepEqual((await commentFilesOf(nameless))[0], ['hello.json']);
  });

  it('wait too while a folder of documents cannot be read', async (t) => {
    if (process.getuid?.() === 0) {
      t.skip('root ignores directory permissions');
      return;
    }
    const site = await laidOut({
      'posts/old/august.md': TWO_POSTS[AUGUST_FILE],
      [SEPTEMBER_FILE]: TWO_POSTS[SEPTEMBER_FILE],
      '_data/comments/hello.json': commentFile(AUGUST, [comment(IDS.august, 'August')]),
    });
    const folder = path.join(site.contentDir, 'posts', 'old');
    await chmod(folder, 0o000);
    try {
      const { warned } = await bootHearing(site);
      assert.deepEqual((await commentFilesOf(site))[0], ['hello.json']);
      assert.ok(warned.some((line) => line.includes('posts/old')));
    } finally {
      await chmod(folder, 0o755);
    }
  });

  it('split off each webmention whose key says which post it was sent to', async () => {
    const mention = (name: string, permalink: string, values: Record<string, unknown> = {}) => {
      const source = `https://them.example/${name}`;
      return comment(webmentionKey(source, permalink) ?? '', name, {
        source: 'webmention',
        url: source,
        ...values,
      });
    };
    const imported = 'https://them.example/imported';
    const toAugust = webmentionKey('https://them.example/ToAugust', AUGUST) ?? '';
    const site = await laidOut(
      {
        [AUGUST_FILE]: post('August', '2026-08-10', AUGUST, ['redirect_from: /old/hello/']),
        [SEPTEMBER_FILE]: TWO_POSTS[SEPTEMBER_FILE],
        '_data/comments/hello.json': commentFile(SEPTEMBER, [
          mention('ToAugust', AUGUST),
          comment(IDS.september, 'Visitor'),
          mention('ToSeptember', SEPTEMBER),
          mention('BeforeTheMove', '/old/hello/'),
          comment(webmentionKey(imported, AUGUST) ?? '', 'Imported', { origin: imported }),
          mention('Elsewhere', '/nowhere/'),
        ]),
      },
      {
        'comments/hello.json': JSON.stringify({
          comments: {
            [toAugust]: { email: 'them@example.com', notify: false },
            [idOf('september')]: { email: 'visitor@example.com', notify: true },
          },
        }),
      },
    );
    const { warned } = await bootHearing(site);

    assert.deepEqual(said(site, AUGUST), ['ToAugust', 'BeforeTheMove', 'Imported']);
    assert.deepEqual(said(site, SEPTEMBER), ['Visitor', 'ToSeptember', 'Elsewhere']);
    assert.equal(readComments(site, AUGUST)[0]?.author.email, 'them@example.com');
    assert.equal(readComments(site, SEPTEMBER)[0]?.author.email, 'visitor@example.com');
    assert.equal(warned.length, 1);
    assert.deepEqual(
      await commentFilesOf(site),
      Array.from({ length: 2 }, () => [AUGUST, SEPTEMBER].map(fileOf).toSorted()),
    );
  });

  it('are left where they are while they cannot be read', async () => {
    const site = await laidOut(
      {
        ...BY_SLUG,
        '_data/comments/broken.json': '{ "post": ',
      },
      { ...EMAILS_BY_SLUG, 'comments/lone.json': '{ "comments": ' },
    );
    const { cms } = await bootHearing(site);

    const [content, data] = await commentFilesOf(site);
    assert.ok(content.includes('broken.json') && content.includes('lone.json'));
    assert.ok(data.includes('lone.json'));
    assert.deepEqual(said(site, HEART), ['Heart']);
    await cms.close();

    await write(site.dataDir, { 'comments/lone.json': EMAILS_BY_SLUG['comments/lone.json'] });
    await rm(path.join(site.contentDir, '_data', 'comments', 'broken.json'));
    await bootHearing(site);
    await assertMigrated(site);
  });

  it('give an email to its comment when only the comment file was renamed', async () => {
    const site = await laidOut({ 'posts/2026-09-01-lone.md': BY_SLUG['posts/2026-09-01-lone.md'] });
    const cms = await boot(site);
    const stored = await addComment(
      { admin: cms.admin, ...site },
      {
        permalink: LONE,
        source: 'comment',
        kind: 'reply',
        status: 'approved',
        author: { name: 'Lone', url: null, email: null, avatar: null },
        content: { markdown: 'Hi.', html: '<p>Hi.</p>' },
        submitted: NOW.toISOString(),
        addressHash: null,
        inReplyTo: null,
        url: null,
        notify: false,
      },
    );
    await cms.close();
    const contact = (email: string) => ({ email, notify: true });
    await write(site.dataDir, {
      'comments/lone.json': JSON.stringify({
        comments: {
          [stored.id]: contact('lone@example.com'),
          ffffffffffffffff: contact('nobody@example.com'),
        },
      }),
    });
    await bootHearing(site);

    assert.equal(readComments(site, LONE)[0]?.author.email, 'lone@example.com');
    assert.deepEqual((await commentFilesOf(site))[1], [fileOf(LONE)]);
  });

  it('take the emails of comments no file has out of data/, once every comment file is read', async () => {
    const orphan = { email: 'nobody@example.com', notify: true };
    const kept = { email: 'kept@example.com', notify: false };
    const data = {
      'comments/lone.json': JSON.stringify({
        comments: { [idOf('lone')]: kept, eeeeeeeeeeeeeeee: kept, ffffffffffffffff: orphan },
      }),
    };
    const content = {
      'posts/2026-09-01-lone.md': BY_SLUG['posts/2026-09-01-lone.md'],
      '_data/comments/lone.json': commentFile(LONE, [
        comment(IDS.lone, 'Lone'),
        { id: 'eeeeeeeeeeeeeeee', note: 'an entry with no name' },
      ]),
    };
    const inData = async (site: Site) =>
      (
        await Promise.all(
          (await commentFilesOf(site))[1].map((name) =>
            readFile(path.join(site.dataDir, 'comments', name), 'utf8'),
          ),
        )
      ).join('');

    const site = await laidOut(content, data);
    const { logged } = await bootHearing(site);
    assert.doesNotMatch(await inData(site), /nobody@/);
    assert.equal((await inData(site)).match(/kept@/g)?.length, 2);
    assert.ok(
      logged.some((line) => /emails? of 1 comment/.test(line)),
      logged.join('\n'),
    );

    for (const unread of ['broken.json', 'a copy (1).json']) {
      const waiting = await laidOut(
        { ...content, [`_data/comments/${unread}`]: '{ "post": ' },
        data,
      );
      await bootHearing(waiting);
      assert.match(await inData(waiting), /nobody@/, unread);
    }
    const missing = await laidOut(
      { 'posts/2026-09-01-lone.md': BY_SLUG['posts/2026-09-01-lone.md'] },
      data,
    );
    await bootHearing(missing);
    assert.match(await inData(missing), /nobody@/, 'no comment folder at all');
  });
});
