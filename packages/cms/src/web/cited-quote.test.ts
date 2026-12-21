import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { sandbox } from '../admin/__testing__/harness.ts';
import type { Cms } from '../index.ts';
import { child, childrenNamed, parseXml } from './__testing__/xml.ts';

const box = sandbox();
after(() => box.cleanup());

const BASE = 'https://blog.example';
const WORDS = 'What *they* said <b> & why.';
const HTML_WORDS = 'What \\*they\\* said &lt;b(?:&gt;|>) &amp; why\\.';
const MARKDOWN_QUOTE = '> What \\*they\\* said \\<b\\> & why.';
const GEMINI_QUOTE = '> What *they* said <b> & why.';

const KINDS = [
  { slug: 'reposted', lines: ['repost-of:'], quoted: true },
  { slug: 'replied', lines: ['in-reply-to:'], quoted: true },
  { slug: 'rsvped', lines: ['rsvp: yes', 'in-reply-to:'], quoted: true },
  { slug: 'liked', lines: ['like-of:'], quoted: false },
  { slug: 'bookmarked', lines: ['bookmark-of:'], quoted: false },
] as const;

const pathOf = (slug: string): string => `/2026/09/${slug}/`;

let cms: Cms;

before(async () => {
  const contentDir = await box.dir('geekity-cited-quote-content-');
  const dataDir = await box.dir('geekity-cited-quote-data-');
  await mkdir(path.join(contentDir, 'posts'), { recursive: true });
  for (const { slug, lines } of KINDS) {
    const source = [
      '---',
      "date: '2026-09-10T09:00:00Z'",
      `permalink: ${pathOf(slug)}`,
      ...lines,
      `  url: https://them.example/${slug}/`,
      '  name: Their post',
      `  text: ${JSON.stringify(WORDS)}`,
      '---',
      '',
      'My own words.',
      '',
    ].join('\n');
    await writeFile(path.join(contentDir, 'posts', `2026-09-10-${slug}.md`), source);
  }
  cms = await box.open({ contentDir, dataDir, baseUrl: BASE });
});

async function get(pathname: string): Promise<string> {
  const response = await cms.app.request(pathname);
  assert.equal(response.status, 200, `GET ${pathname} answered ${String(response.status)}`);
  return response.text();
}

async function rssItem(slug: string, element: string): Promise<string> {
  const channel = child(parseXml(await get('/feed/')), 'channel');
  const item = childrenNamed(channel, 'item').find(
    (each) => child(each, 'link').text === `${BASE}${pathOf(slug)}`,
  );
  assert.ok(item !== undefined, `the feed has ${slug}`);
  return child(item, element).text;
}

async function atomEntry(slug: string): Promise<string> {
  const entry = childrenNamed(parseXml(await get('/feed/atom/')), 'entry').find(
    (each) => child(each, 'id').text === `${BASE}${pathOf(slug)}`,
  );
  assert.ok(entry !== undefined, `the Atom feed has ${slug}`);
  return child(entry, 'content').text;
}

async function jsonItem(slug: string): Promise<string> {
  const { items } = JSON.parse(await get('/feed/json/')) as {
    items: { url: string; content_html: string }[];
  };
  const item = items.find(({ url }) => url === `${BASE}${pathOf(slug)}`);
  assert.ok(item !== undefined, `the JSON Feed has ${slug}`);
  return item.content_html;
}

const htmlQuote = new RegExp(`<blockquote[^>]*>(?:<p>)?${HTML_WORDS}(?:</p>)?</blockquote>`);
const lineOf = (words: string): RegExp =>
  new RegExp(`^${words.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}$`, 'm');

const OUTPUTS: Record<string, { read: (slug: string) => Promise<string>; quote: RegExp }> = {
  'the HTML page': { read: (slug) => get(pathOf(slug)), quote: htmlQuote },
  'RSS content:encoded': { read: (slug) => rssItem(slug, 'content:encoded'), quote: htmlQuote },
  'RSS source:markdown': {
    read: (slug) => rssItem(slug, 'source:markdown'),
    quote: lineOf(MARKDOWN_QUOTE),
  },
  Atom: { read: atomEntry, quote: htmlQuote },
  'JSON Feed': { read: jsonItem, quote: htmlQuote },
  'the Markdown page': {
    read: async (slug) =>
      (await get(`${pathOf(slug)}index.md`)).replace(/^---\n[\s\S]*?\n---\n/, ''),
    quote: lineOf(MARKDOWN_QUOTE),
  },
  'the Gemini page': {
    read: (slug) => get(`${pathOf(slug)}index.gmi`),
    quote: lineOf(GEMINI_QUOTE),
  },
};

describe('the excerpt of a cited page', () => {
  for (const [output, { read, quote }] of Object.entries(OUTPUTS)) {
    for (const { slug, quoted } of KINDS) {
      it(`${quoted ? 'is quoted' : 'is left out'} on a ${slug} post in ${output}`, async () => {
        const text = await read(slug);
        assert.ok(text.includes('My own words.'));
        if (!quoted) {
          assert.doesNotMatch(text, /What .{0,2}they.{0,2} said/);
          return;
        }
        const at = text.search(quote);
        assert.notEqual(at, -1, `no quote in:\n${text}`);
        assert.ok(
          at < text.lastIndexOf('My own words.'),
          'the quote comes before the post’s words',
        );
      });
    }
  }
});
