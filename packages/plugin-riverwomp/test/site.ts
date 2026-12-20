import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createCms } from '@geekity/cms';
import type { Cms, Plugin } from '@geekity/cms';

export const RIVERWOMP = '@geekity/plugin-riverwomp';
export const ROLL = 'https://example.com/blogroll.opml?who=me&all=1';

const opened: Cms[] = [];
const dirs: string[] = [];

export async function closeSites(): Promise<void> {
  for (const cms of opened) await cms.close();
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
}

export async function riverSite(plugin: Plugin, server?: string): Promise<Cms> {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'geekity-riverwomp-data-'));
  const contentDir = await mkdtemp(path.join(tmpdir(), 'geekity-riverwomp-content-'));
  dirs.push(dataDir, contentDir);
  mkdirSync(path.join(contentDir, '_data'), { recursive: true });
  mkdirSync(path.join(contentDir, 'pages'), { recursive: true });
  writeFileSync(
    path.join(contentDir, '_data', 'site.json'),
    JSON.stringify({
      title: 'Geekity',
      notifyServer: '',
      blogrollOpml: ROLL,
      plugins: { [RIVERWOMP]: { enabled: true } },
    }),
  );
  writeFileSync(
    path.join(contentDir, 'pages', 'blogroll.md'),
    '---\ntitle: Blogroll\npermalink: /blogroll/\nblogroll: true\n---\n\nBlogs I read.\n',
  );
  writeFileSync(
    path.join(contentDir, 'pages', 'about.md'),
    '---\ntitle: About\npermalink: /about/\n---\n\nAbout us.\n',
  );
  writeFileSync(
    path.join(dataDir, 'blogroll.json'),
    JSON.stringify({
      source: ROLL,
      list: {
        feeds: [
          { text: 'Brine', xmlUrl: 'https://brine.example/rss', htmlUrl: 'https://brine.example/' },
        ],
        fetchedAt: '2026-12-19T20:00:00.000Z',
        changedAt: '2026-12-19T18:00:00.000Z',
        opmlUrl: ROLL,
      },
    }),
  );
  if (server !== undefined) {
    const folder = path.join(dataDir, 'plugins', RIVERWOMP);
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'settings.json'), JSON.stringify({ server }));
  }
  const cms = createCms({
    dataDir,
    contentDir,
    watch: false,
    plugins: [plugin],
    hostLookup: (hostname) => Promise.reject(new Error(`a test resolves no names: ${hostname}`)),
  });
  opened.push(cms);
  await cms.sync();
  return cms;
}

export async function page(cms: Cms, pathname: string): Promise<string> {
  return await (await cms.app.request(pathname)).text();
}

export function headOf(html: string): string {
  return html.slice(html.indexOf('<head>'), html.indexOf('</head>'));
}
