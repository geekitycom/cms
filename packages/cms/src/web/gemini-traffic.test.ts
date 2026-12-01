import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';

import { sandbox } from '../admin/__testing__/harness.ts';
import { gemini } from '../gemini/__testing__/client.ts';
import type { Cms } from '../index.ts';

const box = sandbox();
after(() => box.cleanup());

// 11 pm on 19 October in Chicago, already the 20th in UTC.
const NOW = new Date('2026-10-20T04:00:00.000Z');
const DAY = '2026-10-19';

let cms: Cms;
let httpPort: number;
let geminiPort: number;

before(async () => {
  const contentDir = await box.dir('geekity-gemini-traffic-content-');
  const files: Record<string, string> = {
    '_data/site.json': JSON.stringify({
      title: 'Field Notes',
      timezone: 'America/Chicago',
      gemini: true,
    }),
    'posts/2026-10-01-one.md':
      "---\ntitle: Post one\ndate: '2026-10-01T09:00:00Z'\npermalink: /2026/10/one/\n---\n\nWords.\n",
  };
  for (const [relative, contents] of Object.entries(files)) {
    const file = path.join(contentDir, ...relative.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents, 'utf8');
  }
  cms = await box.site({
    contentDir,
    baseUrl: 'https://example.com',
    port: 0,
    geminiPort: 0,
    now: () => NOW,
  });
  const served = await cms.serve();
  httpPort = served.port;
  assert.ok(served.geminiPort !== undefined, 'serve() started Gemini');
  geminiPort = served.geminiPort;
});

beforeEach(() => {
  cms.admin.setReadOnly(false);
});

function counted(): { transport: string; path: string; hits: number }[] {
  return cms.admin
    .listGeminiTraffic('2026-01-01', '2026-12-31')
    .map(({ day, transport, path: page, hits }) => {
      assert.equal(day, DAY, 'counted on the day in the site’s time zone');
      return { transport, path: page, hits };
    });
}

function countOf(transport: string, page: string): number {
  return counted().find((row) => row.transport === transport && row.path === page)?.hits ?? 0;
}

async function overHttp(pathname: string, accept?: string): Promise<Response> {
  const response = await fetch(`http://127.0.0.1:${String(httpPort)}${pathname}`, {
    ...(accept === undefined ? {} : { headers: { accept } }),
  });
  await response.arrayBuffer();
  return response;
}

describe('counting Gemini traffic', () => {
  it('counts a page served over gemini:// under gemini, at its directory', async () => {
    const before = countOf('gemini', '/2026/10/one/');

    assert.equal((await gemini(geminiPort, '/2026/10/one/')).status, 20);
    assert.equal((await gemini(geminiPort, '/2026/10/one/index.gmi')).status, 20);

    assert.equal(countOf('gemini', '/2026/10/one/'), before + 2);
    assert.equal(countOf('gemini', '/2026/10/one/index.gmi'), 0);
  });

  it('counts a .gmi page over HTTP under http, without its query string', async () => {
    const before = countOf('http', '/2026/10/one/');

    assert.equal((await overHttp('/2026/10/one/index.gmi?ref=elsewhere')).status, 200);
    assert.equal((await overHttp('/2026/10/one/', 'text/gemini')).status, 200);

    assert.equal(countOf('http', '/2026/10/one/'), before + 2);
    assert.ok(counted().every((row) => !row.path.includes('?')));
  });

  it('keeps no search query, from a Gemini prompt or a q= link', async () => {
    assert.equal((await gemini(geminiPort, '/search/?otters')).status, 20);
    assert.equal((await overHttp('/search/index.gmi?q=otters')).status, 200);

    assert.ok(countOf('gemini', '/search/') >= 1);
    assert.ok(countOf('http', '/search/') >= 1);
    assert.ok(counted().every((row) => !row.path.includes('otters')));
  });

  it('counts nothing that was not served as a gemtext page', async () => {
    const before = counted();

    assert.equal((await gemini(geminiPort, '/missing/')).status, 51);
    assert.equal((await overHttp('/missing/index.gmi')).status, 404);
    assert.equal((await overHttp('/2026/10/one/')).status, 200);
    assert.equal((await overHttp('/2026/10/one/index.md')).status, 200);

    assert.deepEqual(counted(), before);
  });

  it('serves the page and warns when the count cannot be written', async (t) => {
    const warn = t.mock.method(console, 'warn', () => undefined);
    cms.admin.setReadOnly(true);

    const answer = await gemini(geminiPort, '/2026/10/one/');
    const response = await overHttp('/2026/10/one/index.gmi');

    assert.equal(answer.status, 20);
    assert.match(answer.body.toString('utf8'), /Post one/);
    assert.equal(response.status, 200);
    const warned = warn.mock.calls.map((call) => String(call.arguments[0]));
    assert.ok(
      warned.some((line) => line.startsWith('A Gemini request was not counted')),
      warned.join('\n'),
    );
  });
});
