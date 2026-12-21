import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { sandbox, signedIn } from './__testing__/harness.ts';
import { saveSettings } from './__testing__/settings.ts';
import { siteSettingsIn } from '../__testing__/site-settings.ts';
import { readGeminiCertificate } from '../gemini/certificate.ts';

/**
 * The Reading settings page: what the homepage shows, how many posts a listing
 * holds, and the server told when a feed changes. The menus moved to the
 * Navigation screen (TASK-108).
 */

const box = sandbox();
after(() => box.cleanup());

/** `content/_data/site.json` as it stands. */
async function siteJson(contentDir: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(path.join(contentDir, '_data', 'site.json'), 'utf8')) as Record<
    string,
    unknown
  >;
}

/** A content directory holding one published page per slug. */
async function withPages(...slugs: string[]): Promise<string> {
  const contentDir = await box.dir('geekity-settings-pages-');
  await mkdir(path.join(contentDir, 'pages'), { recursive: true });

  for (const slug of slugs) {
    await writeFile(
      path.join(contentDir, 'pages', `${slug}.md`),
      `---\ntitle: ${slug}\npermalink: /${slug}/\n---\n\nThe ${slug} page.\n`,
      'utf8',
    );
  }

  return contentDir;
}

/** The value of a form field in the rendered page. */
function field(html: string, name: string): string | undefined {
  const match = new RegExp(`name="${name}"[^>]*value="([^"]*)"`).exec(html);
  return match?.[1];
}

/** A content directory holding `count` published posts, newest first. */
async function withPosts(count: number): Promise<string> {
  const contentDir = await box.dir('geekity-settings-posts-');
  await mkdir(path.join(contentDir, 'posts'), { recursive: true });

  for (let index = 1; index <= count; index += 1) {
    const day = String(index).padStart(2, '0');
    await writeFile(
      path.join(contentDir, 'posts', `2026-01-${day}-post-${String(index)}.md`),
      `---\ntitle: Post ${String(index)}\ndate: 2026-01-${day}T09:00:00Z\npermalink: /2026/01/post-${String(index)}/\n---\n\nBody.\n`,
      'utf8',
    );
  }

  return contentDir;
}

describe('what the homepage displays', () => {
  it('stores the two picks as slugs, and says nothing at all for the latest posts (AC #1)', async () => {
    const contentDir = await withPages('about', 'news');
    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);

    assert.equal((await saveSettings(agent, 'reading')).status, 303);
    const fresh = await siteJson(contentDir);
    assert.equal('homepage' in fresh, false, 'a new site shows its latest posts');
    assert.equal('postsPage' in fresh, false);

    assert.equal(
      (await saveSettings(agent, 'reading', { homepage: 'about', posts_page: 'news' })).status,
      303,
    );

    const settings = await siteSettingsIn(contentDir);
    assert.equal(settings.homepage, 'about');
    assert.equal(settings.posts_page, 'news');

    const written = await siteJson(contentDir);
    assert.equal(written['homepage'], 'about', 'an Eleventy build reads it from the file');
    assert.equal(written['postsPage'], 'news');

    // Back to the latest posts: the keys go away rather than being emptied, so
    // "no static front page" is the absence the description asks for.
    assert.equal(
      (await saveSettings(agent, 'reading', { homepage: '', posts_page: '' })).status,
      303,
    );
    const cleared = await siteJson(contentDir);
    assert.equal('homepage' in cleared, false);
    assert.equal('postsPage' in cleared, false);
    assert.equal((await siteSettingsIn(contentDir)).homepage, '');
  });

  it('refuses a posts page with no homepage (AC #1)', async () => {
    const contentDir = await withPages('about', 'news');
    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);

    const response = await saveSettings(agent, 'reading', { homepage: '', posts_page: 'news' });
    assert.equal(response.status, 400);
    assert.match(await response.text(), /posts page/i);

    assert.equal((await siteSettingsIn(contentDir)).posts_page, '', 'nothing was written');
  });

  it('offers Your latest posts beside every published page, and keeps the pick (AC #1)', async () => {
    const contentDir = await withPages('about', 'news');
    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);

    const html = await (await agent.get('/admin/settings/reading')).text();
    assert.match(html, /<option value="">Your latest posts<\/option>/);
    assert.match(html, /<option value="about"/, 'a published page is on offer');
    assert.match(html, /<option value="news"/);

    await saveSettings(agent, 'reading', { homepage: 'about', posts_page: 'news' });

    const back = await (await agent.get('/admin/settings/reading')).text();
    assert.match(back, /<option value="about" selected>/, 'the homepage comes back chosen');
    assert.match(back, /<option value="news" selected>/);
  });

  it('says why a pick came up empty once its page stopped being published (AC #4)', async () => {
    const contentDir = await withPages('about', 'news');
    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);

    await saveSettings(agent, 'reading', { homepage: 'about', posts_page: 'news' });

    // The page is drafted behind the setting's back, which is the case the
    // criterion is about: the pick still names it and nothing published has
    // that slug any more.
    await writeFile(
      path.join(contentDir, 'pages', 'about.md'),
      '---\ntitle: about\npermalink: /about/\ndraft: true\n---\n\nThe about page.\n',
      'utf8',
    );
    await cms.sync();

    const html = await (await agent.get('/admin/settings/reading')).text();
    assert.match(html, /no longer published/i, 'the Reading page says why the pick is empty');
    assert.match(html, /about/);
    assert.doesNotMatch(html, /<option value="about"/, 'and it is off the list');
    assert.equal((await siteSettingsIn(contentDir)).homepage, 'about', 'the pick itself is kept');
  });

  it('refuses one page picked as both', async () => {
    const contentDir = await withPages('about');
    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);

    const response = await saveSettings(agent, 'reading', {
      homepage: 'about',
      posts_page: 'about',
    });
    assert.equal(response.status, 400);
    assert.equal((await siteSettingsIn(contentDir)).homepage, '');
  });
});

describe('the About page', () => {
  it('is none until a published page is picked, and stores the pick as a slug', async () => {
    const contentDir = await withPages('about', 'news');
    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);

    const select = async (): Promise<string> => {
      const html = await (await agent.get('/admin/settings/reading')).text();
      return /<select[^>]*name="about_page"[\s\S]*?<\/select>/.exec(html)?.[0] ?? '';
    };
    assert.match(await select(), /<option value="">The author.s profile<\/option>/);
    assert.match(await select(), /<option value="news"/);

    assert.equal((await saveSettings(agent, 'reading', { about_page: 'about' })).status, 303);
    assert.equal((await siteJson(contentDir))['aboutPage'], 'about');
    assert.match(await select(), /<option value="about" selected>/);

    await saveSettings(agent, 'reading', { about_page: '' });
    assert.equal('aboutPage' in (await siteJson(contentDir)), false);
  });

  it('keeps a pick whose page stopped being published, and says so', async () => {
    const contentDir = await withPages('about');
    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);
    await saveSettings(agent, 'reading', { about_page: 'about' });

    await writeFile(
      path.join(contentDir, 'pages', 'about.md'),
      '---\ntitle: about\npermalink: /about/\ndraft: true\n---\n\nThe about page.\n',
      'utf8',
    );
    await cms.sync();

    const html = await (await agent.get('/admin/settings/reading')).text();
    assert.match(html, /The about page was <code>about<\/code>, which is no longer published/);
    assert.equal((await siteSettingsIn(contentDir)).about_page, 'about');
  });

  it('refuses a value that is no slug', async () => {
    const contentDir = await withPages('about');
    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);

    const response = await saveSettings(agent, 'reading', { about_page: 'a page' });
    assert.equal(response.status, 400);
    assert.match(await response.text(), /An about page is the slug/);
  });
});

describe('posts per page', () => {
  it('decides how the home page paginates (AC #3)', async () => {
    const cms = await box.site({ contentDir: await withPosts(4) });
    const agent = await signedIn(cms);

    assert.equal(
      (await cms.app.request('/page/2/')).status,
      404,
      'four posts fit on one page at the default of ten',
    );

    await saveSettings(agent, 'reading', { posts_per_page: '2' });

    const second = await cms.app.request('/page/2/');
    assert.equal(second.status, 200, 'two per page makes a second page');

    const html = await second.text();
    assert.match(html, /Post 2/, 'the second page holds the older half');
    assert.doesNotMatch(html, /Post 4/, 'and not the newer half');

    const first = await (await cms.app.request('/')).text();
    assert.match(first, /Post 4/);
    assert.doesNotMatch(first, /Post 2<\/a>/);
  });
});

describe('a Reading form the validator refuses', () => {
  it('refuses a posts per page that is not a positive whole number', async () => {
    const cms = await box.site();
    const agent = await signedIn(cms);

    for (const bad of ['0', '-3', '2.5', 'ten', '']) {
      const response = await saveSettings(agent, 'reading', { posts_per_page: bad });
      assert.equal(response.status, 400, JSON.stringify(bad));
      assert.match(await response.text(), /whole number of one or more/, JSON.stringify(bad));
    }
  });
});

describe('the notify server setting', () => {
  it('starts on rpc.rsscloud.io, shows on the form and reaches site.json', async () => {
    const contentDir = await box.dir('geekity-settings-notify-');
    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);

    const html = await (await agent.get('/admin/settings/reading')).text();
    assert.equal(field(html, 'notify_server'), 'https://rpc.rsscloud.io');

    assert.equal(
      (await saveSettings(agent, 'reading', { notify_server: 'https://cloud.example/' })).status,
      303,
    );
    assert.equal(
      (await siteSettingsIn(cms.config.contentDir)).notify_server,
      'https://cloud.example',
    );

    const written = JSON.parse(
      await readFile(path.join(contentDir, '_data', 'site.json'), 'utf8'),
    ) as Record<string, unknown>;
    assert.equal(written['notifyServer'], 'https://cloud.example');
  });

  it('takes an empty value, which is how the feature is turned off', async () => {
    const contentDir = await box.dir('geekity-settings-notify-off-');
    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);

    assert.equal((await saveSettings(agent, 'reading', { notify_server: '' })).status, 303);
    assert.equal((await siteSettingsIn(cms.config.contentDir)).notify_server, '');

    const written = JSON.parse(
      await readFile(path.join(contentDir, '_data', 'site.json'), 'utf8'),
    ) as Record<string, unknown>;
    assert.equal(written['notifyServer'], '', 'the file says so rather than saying nothing');

    // An emptied setting seeds as empty on the next boot, rather than being
    // filled back in from the default.
    const again = await box.site({
      contentDir,
      dataDir: await box.dir('geekity-settings-notify-boot-'),
    });
    assert.equal((await siteSettingsIn(again.config.contentDir)).notify_server, '');
  });

  it('refuses anything that is not an absolute URL, and keeps the stored one', async () => {
    const cms = await box.site();
    const agent = await signedIn(cms);

    assert.equal(
      (await saveSettings(agent, 'reading', { notify_server: 'https://kept.example' })).status,
      303,
    );

    for (const bad of ['rpc.rsscloud.io', 'ftp://cloud.example', '/pleaseNotify']) {
      const response = await saveSettings(agent, 'reading', { notify_server: bad });
      assert.equal(response.status, 400, JSON.stringify(bad));
      assert.match(
        await response.text(),
        /absolute http:\/\/ or https:\/\/ URL/,
        JSON.stringify(bad),
      );
    }

    assert.equal(
      (await siteSettingsIn(cms.config.contentDir)).notify_server,
      'https://kept.example',
    );
  });
});

describe('the menu box that moved to Navigation (TASK-108)', () => {
  it('is not on this page any more, and a save leaves every stored menu alone (AC #7)', async () => {
    const contentDir = await box.dir('geekity-settings-menus-kept-');
    await mkdir(path.join(contentDir, '_data'), { recursive: true });
    await writeFile(
      path.join(contentDir, '_data', 'site.json'),
      JSON.stringify({
        title: 'Seeded',
        menus: {
          primary: [{ label: 'Home', url: '/' }],
          footer: [{ label: 'Colophon', url: '/colophon/' }],
          sidebar: [{ label: 'Blogroll', url: '/blogroll/' }],
        },
      }),
      'utf8',
    );

    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);

    const html = await (await agent.get('/admin/settings/reading')).text();
    assert.doesNotMatch(html, /name="navigation"/, 'the Menu box is gone from Reading');

    assert.equal((await saveSettings(agent, 'reading', { posts_per_page: '7' })).status, 303);

    assert.equal((await siteSettingsIn(cms.config.contentDir)).posts_per_page, 7);
    assert.deepEqual(
      (await siteJson(contentDir))['menus'],
      {
        primary: [{ label: 'Home', url: '/' }],
        footer: [{ label: 'Colophon', url: '/colophon/' }],
        sidebar: [{ label: 'Blogroll', url: '/blogroll/' }],
      },
      'a page that does not carry the menus writes them back as they were',
    );
  });
});

describe('what crawlers are told (TASK-148)', () => {
  it('offers the three AI-crawler policies and the three Content-Signal choices (AC #2, #3)', async () => {
    const cms = await box.site({ contentDir: await withPages() });
    const agent = await signedIn(cms);

    const html = await (await agent.get('/admin/settings/reading')).text();
    assert.match(html, /<option value="allow" selected>/, 'a new site allows every crawler');
    assert.match(html, /<option value="block-training"/);
    assert.match(html, /<option value="block-all"/);
    for (const name of [
      'content_signal_search',
      'content_signal_ai_input',
      'content_signal_ai_train',
    ]) {
      assert.match(html, new RegExp(`name="${name}"`), `${name} is on the page`);
    }
    assert.match(html, /name="robots_rules"/);
  });

  it('writes the policy, the signals and the rules to site.json and serves them (AC #1, #2, #3)', async () => {
    const contentDir = await withPages();
    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);

    const response = await saveSettings(agent, 'reading', {
      ai_crawlers: 'block-training',
      content_signal_search: 'yes',
      content_signal_ai_input: '',
      content_signal_ai_train: 'no',
      robots_rules: 'User-agent: SlowBot\r\nCrawl-delay: 10\r\n',
    });
    assert.equal(response.status, 303);

    const written = await siteJson(contentDir);
    assert.equal(written['aiCrawlers'], 'block-training');
    assert.equal(written['contentSignalSearch'], 'yes');
    assert.equal(written['contentSignalAiInput'], '');
    assert.equal(written['contentSignalAiTrain'], 'no');
    assert.deepEqual(written['robotsRules'], ['User-agent: SlowBot', 'Crawl-delay: 10']);

    const robots = await (await cms.app.request('/robots.txt')).text();
    assert.match(robots, /^User-agent: GPTBot\nDisallow: \/$/m);
    assert.match(robots, /^Content-Signal: search=yes, ai-train=no$/m);
    assert.match(
      robots,
      /^User-agent: SlowBot\nDisallow: \/admin\/\nCrawl-delay: 10\nContent-Signal: search=yes, ai-train=no$/m,
    );
    assert.match(robots, /^Disallow: \/admin\/$/m);
    assert.match(robots, /^Sitemap: .*\/sitemap\.xml$/m);

    const back = await (await agent.get('/admin/settings/reading')).text();
    assert.match(back, /<option value="block-training" selected>/, 'the policy comes back chosen');
    assert.match(back, /SlowBot/);
  });

  it('refuses rules that are not robots.txt, or that would reopen the admin (AC #1)', async () => {
    const contentDir = await withPages();
    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);

    for (const [rules, says] of [
      ['Disallow: /x/', /User-agent/],
      ['User-agent: Bot\nWhatever', /not a robots\.txt rule/],
      ['User-agent: Bot\nAllow: /admin/users', /admin/],
    ] as const) {
      const response = await saveSettings(agent, 'reading', { robots_rules: rules });
      assert.equal(response.status, 400, rules);
      assert.match(await response.text(), says, rules);
    }

    assert.deepEqual((await siteSettingsIn(contentDir)).robots_rules, [], 'nothing was written');
  });

  it('refuses a policy or a signal that is not one on offer', async () => {
    const cms = await box.site({ contentDir: await withPages() });
    const agent = await signedIn(cms);

    assert.equal((await saveSettings(agent, 'reading', { ai_crawlers: 'maybe' })).status, 400);
    assert.equal(
      (await saveSettings(agent, 'reading', { content_signal_ai_train: 'perhaps' })).status,
      400,
    );
  });
});

describe('how often the RSS feeds say to poll (TASK-152)', () => {
  it('offers every Syndication period, hourly and once by default', async () => {
    const cms = await box.site({ contentDir: await withPages() });
    const agent = await signedIn(cms);

    const html = await (await agent.get('/admin/settings/reading')).text();
    assert.match(html, /<option value="hourly" selected>/, 'a new site declares hourly');
    for (const period of ['daily', 'weekly', 'monthly', 'yearly']) {
      assert.match(html, new RegExp(`<option value="${period}"`), `${period} is on offer`);
    }
    assert.match(html, /name="feed_update_frequency"[^>]*value="1"/);
  });

  it('writes the cadence to site.json and the RSS feed declares it', async () => {
    const contentDir = await withPages();
    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);

    const response = await saveSettings(agent, 'reading', {
      feed_update_period: 'daily',
      feed_update_frequency: ' 2 ',
    });
    assert.equal(response.status, 303);

    const written = await siteJson(contentDir);
    assert.equal(written['feedUpdatePeriod'], 'daily');
    assert.equal(written['feedUpdateFrequency'], 2);

    const feed = await (await cms.app.request('/feed/')).text();
    assert.match(feed, /<sy:updatePeriod>daily<\/sy:updatePeriod>/);
    assert.match(feed, /<sy:updateFrequency>2<\/sy:updateFrequency>/);

    const back = await (await agent.get('/admin/settings/reading')).text();
    assert.match(back, /<option value="daily" selected>/, 'the period comes back chosen');
    assert.match(back, /name="feed_update_frequency"[^>]*value="2"/);
  });

  it('refuses a period the module has no name for, or a count that is not a whole one', async () => {
    const contentDir = await withPages();
    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);

    for (const fields of [
      { feed_update_period: 'fortnightly' },
      { feed_update_frequency: '0' },
      { feed_update_frequency: '1.5' },
      { feed_update_frequency: '' },
    ]) {
      const response = await saveSettings(agent, 'reading', fields);
      assert.equal(response.status, 400, JSON.stringify(fields));
    }

    const settings = await siteSettingsIn(contentDir);
    assert.equal(settings.feed_update_period, 'hourly', 'nothing was written');
    assert.equal(settings.feed_update_frequency, 1, 'nothing was written');
  });
});

describe('whether the site serves /llms.txt (TASK-149)', () => {
  it('is on by default, and clearing it takes the file away (AC #4)', async () => {
    const contentDir = await withPages();
    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);

    const html = await (await agent.get('/admin/settings/reading')).text();
    assert.match(html, /name="llms_txt" type="checkbox" value="1" checked/);
    assert.equal((await cms.app.request('/llms.txt')).status, 200);

    assert.equal((await saveSettings(agent, 'reading', { llms_txt: '' })).status, 303);
    assert.equal((await siteJson(contentDir))['llmsTxt'], false);
    assert.equal((await cms.app.request('/llms.txt')).status, 404);

    const back = await (await agent.get('/admin/settings/reading')).text();
    assert.doesNotMatch(back, /name="llms_txt" type="checkbox" value="1" checked/);
  });
});

describe('whether the site serves Gemini (TASK-483)', () => {
  it('is off by default and shows no certificate', async () => {
    const cms = await box.site({ contentDir: await withPages() });
    const agent = await signedIn(cms);

    const html = await (await agent.get('/admin/settings/reading')).text();

    assert.match(html, /name="gemini" type="checkbox" value="1"(?! checked)/);
    assert.doesNotMatch(html, /SHA-256 fingerprint/);
  });

  it('turning it on makes the certificate and shows its fingerprint', async () => {
    const contentDir = await withPages();
    const cms = await box.site({ contentDir, baseUrl: 'https://shll.me' });
    const agent = await signedIn(cms);

    assert.equal((await saveSettings(agent, 'reading', { gemini: '1' })).status, 303);

    assert.equal((await siteJson(contentDir))['gemini'], true);
    const certificate = await readGeminiCertificate(cms.config, 'shll.me');
    assert.ok(certificate.ok, certificate.ok ? '' : certificate.problem);
    const html = await (await agent.get('/admin/settings/reading')).text();
    assert.match(html, /name="gemini" type="checkbox" value="1" checked/);
    assert.ok(html.includes(certificate.certificate.fingerprint256), 'the fingerprint is shown');
  });

  it('shows what is wrong with an operator certificate', async () => {
    const contentDir = await withPages();
    const missing = path.join(contentDir, 'nowhere.crt');
    const cms = await box.site({ contentDir, geminiCert: missing, geminiKey: missing });
    const agent = await signedIn(cms);

    await saveSettings(agent, 'reading', { gemini: '1' });

    const html = await (await agent.get('/admin/settings/reading')).text();
    assert.ok(html.includes(missing), 'the problem names the file');
  });
});

for (const { setting, key, file, refusal } of [
  {
    setting: 'following_opml',
    key: 'followingOpml',
    file: 'following.json',
    refusal: /A subscription list is an absolute http/,
  },
  {
    setting: 'blogroll_opml',
    key: 'blogrollOpml',
    file: 'blogroll.json',
    refusal: /A blogroll is an absolute http/,
  },
] as const) {
  describe(`the OPML list ${setting} names`, () => {
    const SOURCE = 'https://public.example/index.opml';

    it('stores an http or https address and refuses anything else', async () => {
      const contentDir = await box.dir('geekity-settings-following-');
      const cms = await box.site({ contentDir });
      const agent = await signedIn(cms);

      assert.equal((await siteSettingsIn(contentDir))[setting], '', 'empty by default');
      const refused = await saveSettings(agent, 'reading', {
        [setting]: 'ftp://public.example/',
      });
      assert.equal(refused.status, 400);
      assert.match(await refused.text(), refusal);

      const saved = await saveSettings(agent, 'reading', { [setting]: ` ${SOURCE} ` });
      assert.equal(saved.status, 303);
      assert.equal((await siteJson(contentDir))[key], SOURCE);
    });

    it('shows when the list was last fetched, how many feeds it holds, and the last error', async () => {
      const contentDir = await box.dir('geekity-settings-following-');
      const dataDir = await box.dir('geekity-settings-following-data-');
      await mkdir(path.join(contentDir, '_data'), { recursive: true });
      await writeFile(
        path.join(contentDir, '_data', 'site.json'),
        JSON.stringify({ [key]: SOURCE }),
        'utf8',
      );
      const agent = await signedIn(await box.site({ contentDir, dataDir }));

      const unfetched = await (await agent.get('/admin/settings/reading')).text();
      assert.match(unfetched, /Not fetched yet\./);

      await writeFile(
        path.join(dataDir, file),
        JSON.stringify({
          source: SOURCE,
          list: {
            feeds: [
              { text: 'One', xmlUrl: 'https://one.example/feed' },
              { text: 'Two', xmlUrl: 'https://two.example/feed' },
            ],
            fetchedAt: '2026-11-16T20:00:00.000Z',
            changedAt: '2026-11-16T20:00:00.000Z',
            opmlUrl: SOURCE,
          },
          failure: { at: '2026-11-16T22:00:00.000Z', reason: `${SOURCE} answered 503` },
          cloud: {
            server: 'https://cloud.example/pleaseNotify',
            resource: SOURCE,
            at: '2026-11-16T20:00:01.000Z',
            ok: true,
          },
        }),
        'utf8',
      );
      const html = await (await agent.get('/admin/settings/reading')).text();
      assert.match(
        html,
        /Last fetched <time datetime="2026-11-16T20:00:00.000Z">[^<]+<\/time>,\s+2 feeds\./,
      );
      assert.match(
        html,
        /Last error, <time datetime="2026-11-16T22:00:00.000Z">[^<]+<\/time>: https:\/\/public\.example\/index\.opml answered 503/,
      );
      assert.match(
        html,
        /Notified of changes by https:\/\/cloud\.example\/pleaseNotify since <time datetime="2026-11-16T20:00:01.000Z">/,
      );
    });
  });
}

describe('refreshing an OPML list by hand', () => {
  const FOLLOWING = 'https://public.example/index.opml';
  const BLOGROLL = 'https://public.example/blogroll.opml';
  const original = globalThis.fetch;
  const upstream = new Map<string, () => Response>();

  before(() => {
    globalThis.fetch = ((input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      return Promise.resolve(upstream.get(url)?.() ?? new Response('missing', { status: 404 }));
    }) as typeof fetch;
  });
  after(() => {
    globalThis.fetch = original;
  });

  const opml =
    (...names: string[]) =>
    (): Response =>
      new Response(
        `<opml version="2.0"><body>${names
          .map(
            (name) => `<outline type="rss" text="${name}" xmlUrl="https://${name}.example/feed"/>`,
          )
          .join('')}</body></opml>`,
        { headers: { 'content-type': 'text/x-opml' } },
      );

  async function readingSite(settings: Record<string, string>) {
    const contentDir = await box.dir('geekity-settings-refresh-');
    await mkdir(path.join(contentDir, '_data'), { recursive: true });
    await writeFile(path.join(contentDir, '_data', 'site.json'), JSON.stringify(settings), 'utf8');
    const cms = await box.site({
      contentDir,
      hostLookup: () => Promise.resolve(['203.0.113.7']),
    });
    const agent = await signedIn(cms);
    const page = async () => (await agent.get('/admin/settings/reading')).text();
    const refresh = async (list: string) =>
      agent.post('/admin/settings/reading/refresh-list', {
        csrf_token: field(await page(), 'csrf_token') ?? '',
        list,
      });
    const served = async (file: string) =>
      (await cms.app.request(`/.well-known/${file}.opml`)).text();
    return { page, refresh, served };
  }

  it('fetches the list whose button was pressed, and only that one', async () => {
    const { page, refresh, served } = await readingSite({
      followingOpml: FOLLOWING,
      blogrollOpml: BLOGROLL,
    });
    upstream.set(FOLLOWING, opml('one'));
    upstream.set(BLOGROLL, opml('two'));
    assert.equal((await refresh('following')).status, 303);
    assert.match(await page(), /The following list is up to date, with 1 feed\./);

    upstream.set(FOLLOWING, opml('one', 'changed'));
    assert.equal((await refresh('blogroll')).status, 303);
    assert.match(await page(), /The blogroll is up to date, with 1 feed\./);
    assert.match(await served('recommendations'), /text="two"/);
    assert.doesNotMatch(await served('following'), /text="changed"/);

    await refresh('following');
    assert.match(await page(), /The following list is up to date, with 2 feeds\./);
    assert.match(await served('following'), /text="changed"/);
  });

  it('says why a fetch failed, and keeps serving the last good copy', async () => {
    const { page, refresh, served } = await readingSite({ blogrollOpml: BLOGROLL });
    upstream.set(BLOGROLL, opml('two'));
    await refresh('blogroll');
    await page();

    upstream.set(BLOGROLL, () => new Response('down', { status: 503 }));
    await refresh('blogroll');
    assert.match(
      await page(),
      /The blogroll was not fetched: \S+ answered 503\. The last good copy is still served\./,
    );
    assert.match(await served('recommendations'), /text="two"/);
  });

  it('offers a button only for a list with an address', async () => {
    const { page, refresh } = await readingSite({ followingOpml: FOLLOWING });
    const html = await page();
    assert.match(html, /<button[^>]*name="list" value="following" form="refresh-list"/);
    assert.doesNotMatch(html, /name="list" value="blogroll"/);
    assert.match(html, /<form id="refresh-list" method="post"/);

    await refresh('blogroll');
    assert.match(await page(), /The blogroll was not fetched\. Save an address for it first\./);
    assert.equal((await refresh('everything')).status, 404);
  });
});

describe('how many items a feed holds', () => {
  it('shows twenty when the site has not said', async () => {
    const cms = await box.site({ contentDir: await withPages() });
    const agent = await signedIn(cms);

    const html = await (await agent.get('/admin/settings/reading')).text();
    assert.match(html, /name="feed_size"[^>]*value="20"/);
  });

  it('writes feedSize to site.json and the feeds hold that many', async () => {
    const contentDir = await withPosts(2);
    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);

    const response = await saveSettings(agent, 'reading', { feed_size: ' 1 ' });
    assert.equal(response.status, 303);
    assert.equal((await siteJson(contentDir))['feedSize'], 1);

    const feed = await (await cms.app.request('/feed/')).text();
    assert.equal(feed.match(/<item>/g)?.length, 1);

    const back = await (await agent.get('/admin/settings/reading')).text();
    assert.match(back, /name="feed_size"[^>]*value="1"/);
  });

  it('refuses a size that is not a whole number of one or more', async () => {
    const contentDir = await withPages();
    const cms = await box.site({ contentDir });
    const agent = await signedIn(cms);

    for (const feed_size of ['0', '-3', '1.5', '']) {
      const response = await saveSettings(agent, 'reading', { feed_size });
      assert.equal(response.status, 400, feed_size);
    }
    assert.equal((await siteSettingsIn(contentDir)).feed_size, 20, 'nothing was written');
  });
});
