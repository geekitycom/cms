import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { siteRecords } from '../cms/site-records.ts';
import { resolveConfig } from '../config.ts';
import { citationsOf, citeOf } from './citation.ts';
import type { Document } from './document.ts';
import { CITATION_FIELDS, formFor } from './document-form.ts';
import type { EditorForm } from './document-form.ts';
import { POST_KIND } from './document-kind.ts';
import { parseDocument } from './parser.ts';
import { postTypeOf, replyTarget } from './post-type.ts';
import { openContentStore } from './sqlite/open.ts';
import type { ContentStore } from './store.ts';
import { writeDocument } from './write.ts';
import type { DocumentSite } from './write.ts';
import { serializeDocument } from './writer.ts';

const temporaryDirs: string[] = [];
const stores: ContentStore[] = [];

after(async () => {
  for (const store of stores) store.close();
  await Promise.all(temporaryDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const NOW = new Date('2026-09-02T10:00:00.000Z');
const CITED = 'https://example.org/a-post/';
const PATH = 'posts/2026-09-01-cited.md';

const KEYS = [
  { key: 'in-reply-to', type: 'reply', field: 'inReplyTo' },
  { key: 'like-of', type: 'like', field: CITATION_FIELDS['like-of'] },
  { key: 'repost-of', type: 'repost', field: CITATION_FIELDS['repost-of'] },
  { key: 'bookmark-of', type: 'bookmark', field: CITATION_FIELDS['bookmark-of'] },
] as const;

function source(key: string, value: string): string {
  return `---\ntitle: ''\ndate: 2026-09-01T09:00:00Z\npermalink: /2026/09/cited/\n${key}:${value}\n---\n\nSo true.\n`;
}

const MAP = `
  url: ${CITED}
  name: A post
  author:
    name: Grace
    url: https://example.org/grace/
  site: Example
  published: '2026-08-30T12:00:00Z'
  text: What it said.
  photo:
    url: https://example.org/a.jpg
    alt: A cat
  feed:
    url: https://example.org/feed.xml
    title: Example feed
  mood: kept`;

function parsed(key: string, value: string): Document {
  return parseDocument(source(key, value), { path: PATH });
}

function citedUrl(document: Document, key: string): string | undefined {
  if (key === 'in-reply-to') return replyTarget(document);
  return citationsOf(document.extra).find((citation) => citation.property === key)?.url;
}

function frontMatterValue(document: Document, key: string): unknown {
  return key === 'in-reply-to' ? document.inReplyTo : document.extra[key];
}

describe('a citing key read as a map of the cited page', () => {
  for (const { key, type } of KEYS) {
    it(`reads ${key} as a bare URL or a map alike`, () => {
      const bare = parsed(key, ` ${CITED}`);
      const map = parsed(key, MAP);
      assert.equal(citedUrl(bare, key), CITED);
      assert.equal(citedUrl(map, key), CITED);
      assert.equal(postTypeOf(bare), type);
      assert.equal(postTypeOf(map), type);
    });

    it(`ignores a ${key} map with no http or https url`, () => {
      for (const value of ['\n  name: A post', '\n  url: ftp://example.org/\n  name: A post']) {
        const document = parsed(key, value);
        assert.equal(citedUrl(document, key), undefined);
        assert.equal(postTypeOf(document), 'note');
      }
    });
  }

  it('reads the fields of the map, a bare author name as its name', () => {
    assert.deepEqual(citeOf(parsed('in-reply-to', MAP).inReplyTo), {
      url: CITED,
      name: 'A post',
      author: { name: 'Grace', url: 'https://example.org/grace/' },
      site: 'Example',
      published: '2026-08-30T12:00:00Z',
      text: 'What it said.',
      photo: { url: 'https://example.org/a.jpg', alt: 'A cat' },
      feed: { url: 'https://example.org/feed.xml', title: 'Example feed' },
    });
    assert.deepEqual(
      citeOf({ url: CITED, author: 'Grace', start: '2026-10-01', location: 'Hall' }),
      {
        url: CITED,
        author: { name: 'Grace' },
        start: '2026-10-01',
        location: 'Hall',
      },
    );
    assert.deepEqual(citeOf(CITED), { url: CITED });
    assert.deepEqual(
      citationsOf(parsed('like-of', MAP).extra).map(({ property, name }) => [property, name]),
      [['like-of', 'A post']],
    );
  });
});

describe('a citing key written back', () => {
  for (const { key } of KEYS) {
    it(`writes ${key} bare when the map holds only url, and the map otherwise`, () => {
      const onlyUrl = parsed(key, `\n  url: ${CITED}`);
      assert.match(serializeDocument(onlyUrl), new RegExp(`^${key}: ${CITED}$`, 'm'));

      const written = serializeDocument(parsed(key, MAP));
      const again = parseDocument(written, { path: PATH });
      assert.deepEqual(frontMatterValue(again, key), frontMatterValue(parsed(key, MAP), key));
      assert.match(written, /^ {2}mood: kept$/m);
    });
  }
});

async function scratch() {
  const contentDir = await mkdtemp(path.join(tmpdir(), 'geekity-cited-map-content-'));
  const dataDir = await mkdtemp(path.join(tmpdir(), 'geekity-cited-map-data-'));
  temporaryDirs.push(contentDir, dataDir);
  const store = openContentStore({ dataDir, now: () => NOW });
  stores.push(store);
  const config = resolveConfig({ contentDir, dataDir, baseUrl: 'https://example.com' });
  const site: DocumentSite = {
    ...siteRecords(config),
    store,
    config,
    announce: () => Promise.resolve(),
    writer: undefined,
    timezone: 'UTC',
    citedContext: () => Promise.resolve(undefined),
    storedContext: () => undefined,
    citedMap: () => undefined,
    learnHandles: () => Promise.resolve(),
  };
  return { site, store, contentDir };
}

/** A hand-written file, indexed, and the document the admin reads back from the index. */
async function handWritten(
  scratchSite: Awaited<ReturnType<typeof scratch>>,
  text: string,
): Promise<Document> {
  const file = path.join(scratchSite.contentDir, ...PATH.split('/'));
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text, 'utf8');
  const document = parseDocument(text, { path: PATH });
  scratchSite.store.upsert(document);
  const stored = scratchSite.store.getByPath(PATH);
  assert.deepEqual(stored, document);
  return stored!;
}

async function save(site: DocumentSite, document: Document, form: EditorForm) {
  return writeDocument(site, { kind: POST_KIND, document, form, draft: false });
}

describe('a citing map through the admin editor', () => {
  for (const { key, field } of KEYS) {
    it(`keeps the ${key} map while its URL stands and drops it when the URL changes`, async () => {
      const scratchSite = await scratch();
      const document = await handWritten(scratchSite, source(key, MAP));
      const form = formFor(POST_KIND, document, 'UTC', undefined);
      assert.equal(form[field], CITED);

      const kept = await save(scratchSite.site, document, form);
      assert.equal(kept.outcome, 'saved', JSON.stringify(kept));
      assert.deepEqual(frontMatterValue(kept.saved, key), frontMatterValue(document, key));
      const file = path.join(scratchSite.contentDir, ...kept.saved.path.split('/'));
      assert.match(await readFile(file, 'utf8'), /^ {2}mood: kept$/m);

      const moved = 'https://example.org/another-post/';
      const changed = await save(scratchSite.site, kept.saved, {
        ...formFor(POST_KIND, kept.saved, 'UTC', undefined),
        [field]: moved,
      });
      assert.equal(changed.outcome, 'saved', JSON.stringify(changed));
      assert.equal(frontMatterValue(changed.saved, key), moved);
      assert.match(
        await readFile(path.join(scratchSite.contentDir, ...changed.saved.path.split('/')), 'utf8'),
        new RegExp(`^${key}: ${moved}$`, 'm'),
      );
    });

    it(`refuses to save a ${key} map with no http or https url`, async () => {
      const scratchSite = await scratch();
      const document = await handWritten(scratchSite, source(key, '\n  name: A post'));
      const form = formFor(POST_KIND, document, 'UTC', undefined);
      assert.notEqual(form[field], '');

      const written = await save(scratchSite.site, document, form);
      assert.equal(written.outcome, 'refused', JSON.stringify(written));
    });
  }
});
