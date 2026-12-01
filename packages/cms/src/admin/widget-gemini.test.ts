import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import type { Cms } from '../index.ts';
import type { GeminiTransport } from '../store/admin-store.ts';
import { TEN_AM_20_OCTOBER_IN_CHICAGO } from './__testing__/chicago-clock.ts';
import { sandbox, signedIn, waitedDashboardUrl } from './__testing__/harness.ts';
import type { Browser } from './__testing__/harness.ts';
import { screenOf, text } from './__testing__/markup.ts';

const box = sandbox();
after(() => box.cleanup());

const NO_REQUESTS = /No Gemini requests were recorded in this period\./;
const TURNED_OFF = /Gemini is turned off, so the site answers no gemini:\/\/ requests\./;

async function site(gemini: boolean): Promise<{ cms: Cms; agent: Browser }> {
  const contentDir = await box.dir('geekity-gemini-widget-content-');
  await mkdir(path.join(contentDir, '_data'), { recursive: true });
  await writeFile(
    path.join(contentDir, '_data', 'site.json'),
    JSON.stringify({ title: 'A Site', timezone: 'America/Chicago', gemini }),
    'utf8',
  );
  const cms = await box.site({ contentDir, now: () => TEN_AM_20_OCTOBER_IN_CHICAGO });
  return { cms, agent: await signedIn(cms) };
}

function hits(cms: Cms, day: string, transport: GeminiTransport, page: string, times: number) {
  for (let n = 0; n < times; n += 1) cms.admin.recordGeminiHit({ day, transport, path: page });
}

async function dashboard(agent: Browser): Promise<string> {
  const response = await agent.get(waitedDashboardUrl());
  assert.equal(response.status, 200);
  return text(screenOf(await response.text()));
}

describe('the Gemini traffic widget', () => {
  it('says plainly when no Gemini request was recorded in the period', async () => {
    const { cms, agent } = await site(true);
    hits(cms, '2026-10-13', 'gemini', '/', 4);

    const words = await dashboard(agent);

    assert.match(words, /Gemini traffic/);
    assert.match(words, NO_REQUESTS);
    assert.doesNotMatch(words, TURNED_OFF);
  });

  it('counts each transport against the period before, per day, and ranks the pages', async () => {
    const { cms, agent } = await site(true);
    hits(cms, '2026-10-13', 'gemini', '/', 1);
    hits(cms, '2026-10-14', 'gemini', '/', 2);
    hits(cms, '2026-10-20', 'gemini', '/notes/', 3);
    hits(cms, '2026-10-20', 'http', '/notes/', 1);
    hits(cms, '2026-10-18', 'http', '/about/', 2);

    const words = await dashboard(agent);

    assert.match(words, /gemini:\/\/ requests 5 ▲ \+400%, up from 1/);
    assert.match(words, /\.gmi over HTTP 3 ▲ Up from 0/);
    assert.match(words, /Day gemini:\/\/ requests \.gmi over HTTP/);
    assert.match(words, /14 Oct 2026 2 0/);
    assert.match(words, /18 Oct 2026 0 2/);
    assert.match(words, /20 Oct 2026 3 1/);
    assert.doesNotMatch(words, /13 Oct 2026/);
    assert.match(words, /20 Oct 2026 3 1 \/notes\/ 4 \/ 2 \/about\/ 2/);
    assert.doesNotMatch(words, NO_REQUESTS);
  });

  it('says Gemini is turned off, and still shows .gmi pages served over HTTP', async () => {
    const quiet = await site(false);
    const quietWords = await dashboard(quiet.agent);
    assert.match(quietWords, TURNED_OFF);
    assert.match(quietWords, NO_REQUESTS);

    const { cms, agent } = await site(false);
    hits(cms, '2026-10-19', 'http', '/notes/', 2);
    const words = await dashboard(agent);
    assert.match(words, TURNED_OFF);
    assert.match(words, /\.gmi over HTTP 2 ▲ Up from 0/);
    assert.doesNotMatch(words, NO_REQUESTS);
  });
});
