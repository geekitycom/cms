import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { settingsOver } from '../__testing__/settings.ts';
import { writeSiteSettings } from '../__testing__/site-settings.ts';
import { DEFAULT_SITE_SETTINGS } from '../site/settings.ts';
import { findUser, setUserProfile } from '../site/users.ts';
import { flashes } from './__testing__/flash.ts';
import { csrfField, FIRST_ADMIN, sandbox, signedIn, signIn } from './__testing__/harness.ts';
import type { Browser } from './__testing__/harness.ts';
import { classesOutsideTheBar, screenOf, text } from './__testing__/markup.ts';
import { saveUrlOf } from './__testing__/editor-form.ts';
import { writeUsers } from './__testing__/users.ts';

const box = sandbox();
after(() => box.cleanup());

/** One Markdown file in a content directory, written the way a site's would be. */
interface Seed {
  file: string;
  title: string;
  permalink: string;
  date?: string | undefined;
  draft?: boolean | undefined;
}

/** A content directory holding exactly these documents. */
async function seeded(documents: Seed[]): Promise<string> {
  const contentDir = await box.dir('geekity-dashboard-content-');

  for (const document of documents) {
    const file = path.join(contentDir, ...document.file.split('/'));
    await mkdir(path.dirname(file), { recursive: true });

    const frontMatter = [
      `title: ${document.title}`,
      document.date === undefined ? undefined : `date: ${document.date}`,
      `permalink: ${document.permalink}`,
      document.draft === true ? 'draft: true' : undefined,
    ].filter((line) => line !== undefined);

    await writeFile(file, `---\n${frontMatter.join('\n')}\n---\n\nBody.\n`, 'utf8');
  }

  return contentDir;
}

/**
 * Save a new draft post through the editor, the way a browser would: load the
 * form for its CSRF token and post the fields back with the save-draft action.
 * The tests below only need a post to exist and a flash to have been queued.
 */
async function newDraft(agent: Browser, title: string): Promise<Response> {
  const html = await (await agent.get('/admin/posts/new?kind=note')).text();
  const token = csrfField(html);
  assert.ok(token !== undefined, 'the editor carries a form with a CSRF token');

  const saveUrl = saveUrlOf(html);
  assert.ok(saveUrl !== undefined, 'the editor knew where to post');

  return agent.post(saveUrl, {
    csrf_token: token,
    hash: '',
    title,
    slug: '',
    permalink: '',
    date: '',
    tags: '',
    description: '',
    body: '',
    action: 'save-draft',
  });
}

describe('the admin shell', () => {
  it('lists every section doc-5 lists, each landing on its first child', async () => {
    const cms = await box.site();
    const agent = await signedIn(cms);

    const html = await (await agent.get('/admin')).text();

    for (const [label, url] of [
      ['Dashboard', '/admin'],
      ['Posts', '/admin/posts'],
      ['Pages', '/admin/pages'],
      ['Wiki', '/admin/wiki'],
      ['Media', '/admin/media'],
      ['Comments', '/admin/comments'],
      ['Messages', '/admin/messages'],
      ['Users', '/admin/users'],
      ['Settings', '/admin/settings'],
      ['Federation', '/admin/federation'],
    ] as const) {
      assert.match(html, new RegExp(`<a[^>]*href="${url}"[^>]*>${label}</a>`), url);
    }

    assert.match(
      html,
      /<a\b[^>]*href="\/admin" aria-current="page">Home<\/a>/,
      'the dashboard is open on its own first child',
    );
  });

  it('carries the site name, a link to the public site and the account menu', async () => {
    const cms = await box.site();
    const agent = await signedIn(cms);

    const html = await (await agent.get('/admin')).text();

    assert.match(html, /class="admin-bar-site"[^>]*>Geekity</);
    assert.match(html, /<a href="\/">View site<\/a>/);
    assert.doesNotMatch(html, /Signed in as/);
  });

  it('leaves the login page without navigation', async () => {
    const cms = await box.site();
    await signedIn(cms);

    const html = await (await cms.app.request('/admin/login')).text();

    assert.match(html, /<h1\b[^>]*>Log in<\/h1>/);
    assert.ok(!/aria-label="Sections"/.test(html), 'nowhere to navigate until you are in');
  });
});

/** The account menu's button and the popover it controls, out of a page. */
function accountMenu(html: string): { button: string; menu: string } {
  const button = /<button[^>]*popovertarget="admin-account-menu"[^>]*>([^<]*)<\/button>/.exec(html);
  assert.ok(button, 'the bar has a button that controls the account menu');
  const menu = /<div id="admin-account-menu"[^>]*\bpopover\b[^>]*>([\s\S]*?)<\/div>/.exec(html);
  assert.ok(menu, 'and the menu is a popover');
  return { button: (button[1] ?? '').trim(), menu: menu[1] ?? '' };
}

describe('the admin bar inside the admin (TASK-183)', () => {
  /** The links in the admin bar, as label and href, in order. */
  function barLinks(html: string): { label: string; href: string }[] {
    const bar = /<nav class="admin-bar"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? '';
    const menuless = bar.replace(/<div id="admin-account-menu"[\s\S]*?<\/div>/, '');
    return [...menuless.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map((match) => ({
      label: (match[2] ?? '').trim(),
      href: match[1] ?? '',
    }));
  }

  it('keeps View site and gains + New, which opens the new-post editor (AC #3, #4)', async () => {
    const cms = await box.site();
    const agent = await signedIn(cms);

    const html = await (await agent.get('/admin')).text();
    assert.match(html, /<nav class="admin-bar" aria-label="Admin bar">/);
    assert.deepEqual(barLinks(html), [
      { label: 'Geekity', href: '/admin' },
      { label: 'View site', href: '/' },
      { label: '+ New', href: '/admin/posts/new' },
    ]);

    const chooser = await agent.get('/admin/posts/new');
    assert.equal(chooser.status, 200);
    assert.match(await chooser.text(), /What are you posting\?/);
  });

  it('offers View Post or View Page on the editor of a published document, and not of a draft (AC #3)', async () => {
    const contentDir = await seeded([
      {
        file: 'posts/2026-01-02-published.md',
        title: 'Published',
        date: '2026-01-02T09:00:00Z',
        permalink: '/2026/01/published/',
      },
      {
        file: 'posts/2026-01-03-unfinished.md',
        title: 'Unfinished',
        date: '2026-01-03T09:00:00Z',
        permalink: '/2026/01/unfinished/',
        draft: true,
      },
      { file: 'pages/about.md', title: 'About', permalink: '/about/' },
    ]);
    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);

    const views = async (url: string): Promise<{ label: string; href: string }[]> =>
      barLinks(await (await agent.get(url)).text()).filter((link) =>
        link.label.startsWith('View '),
      );

    assert.deepEqual(await views('/admin/posts/published'), [
      { label: 'View site', href: '/' },
      { label: 'View Post', href: '/2026/01/published/' },
    ]);
    assert.deepEqual(await views('/admin/pages/about'), [
      { label: 'View site', href: '/' },
      { label: 'View Page', href: '/about/' },
    ]);
    assert.deepEqual(await views('/admin/posts/unfinished'), [{ label: 'View site', href: '/' }]);
    assert.deepEqual(await views('/admin/posts'), [{ label: 'View site', href: '/' }]);
  });
});

describe('the account menu (TASK-126)', () => {
  it('greets a user without a display name by their username', async () => {
    const cms = await box.site();
    const agent = await signedIn(cms);

    const { button } = accountMenu(await (await agent.get('/admin')).text());

    assert.equal(button, 'Hoopla! ada');
  });

  it('greets a user with a display name by that name', async () => {
    const cms = await box.site();
    const agent = await signedIn(cms);
    const ada = findUser(cms.config.dataDir, 'ada');
    assert.ok(ada);
    await setUserProfile({
      dataDir: cms.config.dataDir,
      userId: ada.id,
      profile: { displayName: 'Ada Lovelace' },
    });

    const { button } = accountMenu(await (await agent.get('/admin')).text());

    assert.equal(button, 'Hoopla! Ada Lovelace');
  });

  it("holds a link to the signed-in user's own edit screen and the logout form", async () => {
    const cms = await box.site();
    const agent = await signedIn(cms);
    const ada = findUser(cms.config.dataDir, 'ada');
    assert.ok(ada);

    const { menu } = accountMenu(await (await agent.get('/admin')).text());

    assert.match(menu, new RegExp(`<a href="/admin/users/${String(ada.id)}">Edit profile</a>`));
    assert.match(menu, /<form method="post" action="\/admin\/logout">/);
    assert.match(menu, /<button type="submit">Log out<\/button>/);
  });

  it("signs out through the menu's form, with its CSRF token", async () => {
    const cms = await box.site();
    const agent = await signedIn(cms);
    const sessionId = agent.session();
    assert.ok(sessionId !== undefined);

    const { menu } = accountMenu(await (await agent.get('/admin')).text());
    const action = /<form method="post" action="([^"]+)">/.exec(menu)?.[1];
    const token = csrfField(menu);
    assert.ok(action !== undefined && token !== undefined, 'the menu carries the logout form');

    const refused = await agent.post(action, { csrf_token: 'not-the-token' });
    assert.equal(refused.status, 403, 'a wrong token is still refused');
    assert.ok(cms.admin.getSession(sessionId), 'and signs nobody out');

    const response = await agent.post(action, { csrf_token: token });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/admin/login');
    assert.equal(cms.admin.getSession(sessionId), undefined, 'the session is gone');
  });
});

/** One count under At a glance: its label, its number, and where it leads. */
interface Count {
  label: string;
  value: string;
  href: string | undefined;
}

/** The counts: a stat each, the whole stat a link when it leads somewhere. */
function counts(html: string): Count[] {
  const glance = /<h2[^>]*>At a glance<\/h2>[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
  return [
    ...glance.matchAll(
      /<(?:div|a) class="stat\b[^"]*"(?: href="([^"]*)")?>\s*<div class="stat-title">([^<]*)<\/div>\s*<div class="stat-value\b[^"]*">([^<]*)<\/div>/g,
    ),
  ].map(([, href, label, value]) => ({ label: label ?? '', value: value ?? '', href }));
}

function rowTexts(html: string): string[] {
  const tables = screenOf(html).replace(/<details\b[\s\S]*?<\/details>/g, '');
  return [...tables.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map(([, row]) => text(row ?? ''));
}

const COUNTED: Seed[] = [
  { file: 'posts/2026-01-01-one.md', title: 'One', date: '2026-01-01', permalink: '/one/' },
  { file: 'posts/2026-01-02-two.md', title: 'Two', date: '2026-01-02', permalink: '/two/' },
  { file: 'posts/2026-01-03-three.md', title: 'Three', date: '2026-01-03', permalink: '/three/' },
  {
    file: 'posts/2026-01-04-four.md',
    title: 'Four',
    date: '2026-01-04',
    permalink: '/four/',
    draft: true,
  },
  { file: 'pages/about.md', title: 'About', permalink: '/about/' },
  { file: 'pages/now.md', title: 'Now', permalink: '/now/' },
  { file: 'wiki/compost.md', title: 'Compost', permalink: '/wiki/compost/' },
  { file: 'wiki/seeds.md', title: 'Seeds', permalink: '/wiki/seeds/' },
  { file: 'wiki/beans.md', title: 'Beans', permalink: '/wiki/beans/' },
  { file: 'wiki/unfinished.md', title: 'Unfinished', permalink: '/wiki/unfinished/', draft: true },
];

const RECENT: Seed[] = Array.from({ length: 7 }, (_, index) => {
  const day = String(index + 1).padStart(2, '0');
  return {
    file: `posts/2026-02-${day}-post-${String(index + 1)}.md`,
    title: `Post ${String(index + 1)}`,
    date: `2026-02-${day}`,
    permalink: `/2026/02/post-${String(index + 1)}/`,
    draft: index === 6,
  };
});

/** The dashboard a signed-in user is served over `contentDir`. */
async function dashboardOver(contentDir: string): Promise<string> {
  const agent = await signedIn(await box.site({ contentDir }));
  return await (await agent.get('/admin')).text();
}

describe('the dashboard', async () => {
  const dashboards = await Promise.all(
    [COUNTED, RECENT, []].map(async (seeds) => dashboardOver(await seeded(seeds))),
  );
  const [counted = ''] = dashboards;

  it('counts what the index holds, each number under its label', () => {
    assert.deepEqual(counts(counted), [
      { label: 'Published posts', value: '3', href: undefined },
      { label: 'Drafts', value: '2', href: undefined },
      { label: 'Pages', value: '2', href: undefined },
      { label: 'Wiki pages', value: '3', href: undefined },
      { label: 'Followers', value: '0', href: '/admin/federation' },
      { label: 'Comments waiting', value: '0', href: '/admin/comments?status=pending' },
      { label: 'Messages unread', value: '0', href: '/admin/messages' },
    ]);
  });

  it('draws no Recent posts card, with posts or without (TASK-441 AC #1)', () => {
    for (const html of dashboards) {
      assert.doesNotMatch(screenOf(html), /Recent posts/);
      assert.deepEqual(rowTexts(html), [], 'and no table of posts');
    }
  });

  it('does not ask the store for recent posts (TASK-441 AC #1)', async () => {
    const cms = await box.site({ contentDir: await seeded(RECENT) });
    const agent = await signedIn(cms);
    const asked: unknown[] = [];
    const listAll = cms.store.listAll.bind(cms.store);
    cms.store.listAll = (options) => {
      asked.push(options);
      return listAll(options);
    };

    const response = await agent.get('/admin');

    assert.equal(response.status, 200);
    assert.deepEqual(asked, []);
  });

  it('carries no admin-* class outside the bar', () => {
    for (const html of dashboards) {
      assert.deepEqual(
        classesOutsideTheBar(html).filter((token) => token.startsWith('admin-')),
        [],
      );
    }
  });
});

describe('flash messages', () => {
  it('survive one redirect and then clear', async () => {
    const cms = await box.site({ contentDir: await seeded([]) });
    const agent = await signedIn(cms);

    const created = await newDraft(agent, 'Kept for one page');
    const editor = created.headers.get('location');
    assert.ok(editor !== null);

    const first = await (await agent.get(editor)).text();
    assert.deepEqual(
      flashes(first).map(({ kind }) => kind),
      ['notice'],
    );
    assert.match(first, /Draft saved: Kept for one page/);

    const second = await (await agent.get(editor)).text();
    assert.ok(!/Draft saved/.test(second), 'a flash is shown once and then gone');
  });

  it('are not shown to a different session', async () => {
    const cms = await box.site({ contentDir: await seeded([]) });
    const agent = await signedIn(cms);
    await newDraft(agent, 'Mine alone');

    const stranger = await signIn(cms);
    const html = await (await stranger.get('/admin/posts')).text();

    assert.match(html, /Mine alone/, 'the stranger sees the draft in the listing');
    assert.deepEqual(flashes(html), [], 'but not the message queued for someone else');
  });
});

describe('the setup warnings', () => {
  async function dashboard(
    options: {
      provider?: 'brevo' | 'none';
      apiKey?: string;
      email?: string;
      hcaptcha?: Record<string, string>;
      akismet?: Record<string, string>;
    } = {},
  ): Promise<string> {
    const contentDir = await box.dir('geekity-dashboard-content-');
    const dataDir = await box.dir('geekity-dashboard-data-');
    await writeSiteSettings({
      contentDir,
      settings: {
        ...DEFAULT_SITE_SETTINGS,
        title: 'A Site',
        mail_provider: options.provider ?? 'brevo',
      },
    });
    const { apiKey = 'xkeysib-not-used' } = options;
    for (const [namespace, values] of [
      ['mail', apiKey === '' ? {} : { brevo_api_key: apiKey }],
      ['hcaptcha', options.hcaptcha ?? {}],
      ['akismet', options.akismet ?? {}],
    ] as const) {
      if (Object.keys(values).length === 0) continue;
      const saved = await settingsOver({ dataDir }).set(
        namespace,
        new Map<string, unknown>(Object.entries(values)),
        'admin',
      );
      assert.ok(saved.ok, JSON.stringify(saved));
    }
    const { email = 'ada@example.com' } = options;
    writeUsers(dataDir, [
      { username: FIRST_ADMIN.username, id: 7, ...(email === '' ? {} : { email }) },
    ]);
    const agent = await signIn(await box.open({ contentDir, dataDir }), FIRST_ADMIN);
    return await (await agent.get('/admin')).text();
  }

  it('says nothing on a site that is set up, whatever optional features it leaves off', async () => {
    assert.doesNotMatch(await dashboard(), /Finish setting up/);
  });

  it('links a user with no address to their account', async () => {
    assert.match(
      await dashboard({ email: '' }),
      /Your account has no email address[^]*?href="\/admin\/users\/7"/,
    );
  });

  it('says when no mail can be sent, and not also that the user has no address', async () => {
    const none = await dashboard({ provider: 'none', email: '' });
    assert.match(none, /No mail provider is chosen[^]*?href="\/admin\/settings\/email"/);
    assert.doesNotMatch(none, /account has no email address/);
    assert.match(await dashboard({ apiKey: '' }), /The mail provider has no credential/);
  });

  it('says when a spam check that was set up is not working', async () => {
    const html = await dashboard({
      hcaptcha: { site_key: '10000000-ffff-ffff-ffff-000000000001' },
      akismet: { key: 'abcdef123456', status: 'invalid' },
    });
    assert.match(html, /only one of its site key and secret/);
    assert.match(html, /Akismet does not recognise/);

    const refused = await dashboard({
      hcaptcha: {
        site_key: '10000000-ffff-ffff-ffff-000000000001',
        secret: 'not-a-secret',
        status: 'invalid',
      },
    });
    assert.match(refused, /hCaptcha refused the stored site key or secret/);

    const refusing = await dashboard({
      hcaptcha: {
        site_key: '10000000-ffff-ffff-ffff-000000000001',
        secret: 'not-a-secret',
        status: 'valid',
        refused_since: '2026-10-28T12:00:00.000Z',
      },
    });
    assert.match(refusing, /hCaptcha refused to check a visitor/);
  });
});
