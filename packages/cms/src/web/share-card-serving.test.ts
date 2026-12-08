import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import sharp from 'sharp';

import { sandbox, signedIn } from '../admin/__testing__/harness.ts';
import type { Cms } from '../index.ts';
import { addUser } from '../admin/__testing__/users.ts';
import { shareCardVersion } from '../images/share-cards.ts';
import { setUserProfile } from '../site/users.ts';
import type { ShareCardVersionParts } from '../images/share-cards.ts';

const box = sandbox();
after(() => box.cleanup());

const NOW = '2026-09-13T12:00:00Z';
const BASE = 'https://example.com';
const AVATAR = '/uploads/2026/09/avatar.png';
const HERO = '/uploads/2026/09/hero.png';
const CARD = '/2026/09/hello/share-card.png';

const CONTENT: Record<string, string> = {
  'posts/hello.md':
    "---\ntitle: Hello\ndate: '2026-09-02T09:00:00Z'\npermalink: /2026/09/hello/\n---\n\nBody of the post.\n",
  'posts/photo.md': `---\ntitle: A photo\ndate: '2026-09-03T09:00:00Z'\npermalink: /2026/09/photo/\nimage: ${HERO}\n---\n\nLook at it.\n`,
  'posts/draft.md':
    "---\ntitle: Secret\ndate: '2026-09-05T09:00:00Z'\npermalink: /2026/09/secret/\ndraft: true\n---\n\nNot yet.\n",
  'pages/about.md': '---\ntitle: About\npermalink: /about/\n---\n\nAbout us.\n',
  'pages/odd.md':
    '---\ntitle: Odd\npermalink: /odd/\nshareImage: not a picture\n---\n\nA key of the same name.\n',
};

async function png(width: number, height: number, r = 179): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r, g: 57, b: 0 } } })
    .png()
    .toBuffer();
}

async function writeTree(root: string, files: Record<string, string | Buffer>): Promise<void> {
  for (const [relative, contents] of Object.entries(files)) {
    const file = path.join(root, ...relative.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents);
  }
}

async function site(settings: Record<string, unknown> = {}): Promise<Cms> {
  const contentDir = await box.dir('geekity-card-content-');
  const dataDir = await box.dir('geekity-card-data-');
  await writeTree(contentDir, {
    ...CONTENT,
    '_data/site.json': JSON.stringify({ title: 'A Site', avatar: AVATAR, ...settings }),
    [AVATAR.slice(1)]: await png(240, 240),
    [HERO.slice(1)]: await png(1600, 900, 40),
  });
  return box.open({ contentDir, dataDir, baseUrl: BASE, now: () => new Date(NOW) });
}

async function html(cms: Cms, pathname: string): Promise<string> {
  const response = await cms.app.request(pathname);
  assert.equal(response.status, 200, `GET ${pathname} answered ${String(response.status)}`);
  return response.text();
}

function meta(page: string, key: string): string | undefined {
  return new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)">`).exec(page)?.[1];
}

function graphImage(page: string): unknown {
  const script = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(page)?.[1];
  assert.ok(script !== undefined, 'the page has no JSON-LD');
  const nodes = (JSON.parse(script) as { '@graph': Record<string, unknown>[] })['@graph'];
  return nodes.find((node) => node['@type'] === 'BlogPosting')?.['image'];
}

async function cardHref(cms: Cms, pathname: string): Promise<string> {
  const image = meta(await html(cms, pathname), 'og:image');
  assert.ok(image !== undefined, `${pathname} names no image`);
  return image.slice(BASE.length);
}

async function editFile(cms: Cms, relative: string, from: string, to: string): Promise<void> {
  const file = path.join(cms.config.contentDir, ...relative.split('/'));
  await writeFile(file, (await readFile(file, 'utf8')).replace(from, to));
}

async function footerAvatar(cms: Cms): Promise<number[]> {
  const response = await cms.app.request(await cardHref(cms, '/2026/09/hello/'));
  const { data, info } = await sharp(Buffer.from(await response.arrayBuffer()))
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const at = ((510 + 32) * info.width + 96 + 32) * info.channels;
  return [...data.subarray(at, at + 3)];
}

function cardFiles(cms: Cms): string[] {
  const root = path.join(cms.config.dataDir, 'share-cards');
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.png'))
    .map((name) => path.join(root, name));
}

describe('the head names a post’s share card', () => {
  it('as og:image, twitter:image and the JSON-LD image, large, with its size and alt', async () => {
    const cms = await site();
    const page = await html(cms, '/2026/09/hello/');

    const image = meta(page, 'og:image');
    assert.match(
      image ?? '',
      /^https:\/\/example\.com\/2026\/09\/hello\/share-card\.png\?v=[0-9a-f]{12}$/,
    );
    assert.equal(meta(page, 'twitter:image'), image);
    assert.equal(meta(page, 'og:image:width'), '1200');
    assert.equal(meta(page, 'og:image:height'), '630');
    assert.equal(meta(page, 'twitter:card'), 'summary_large_image');
    assert.match(meta(page, 'og:image:alt') ?? '', /Hello/);
    assert.equal(meta(page, 'twitter:image:alt'), meta(page, 'og:image:alt'));
    assert.equal(graphImage(page), image);
  });

  it('keeps a post’s own image, and the fallback on pages, listings and drafts', async () => {
    const cms = await site();

    const photo = await html(cms, '/2026/09/photo/');
    assert.equal(meta(photo, 'og:image'), `${BASE}${HERO}`);
    assert.equal(graphImage(photo), `${BASE}${HERO}`);

    for (const pathname of ['/about/', '/', '/odd/']) {
      assert.equal(meta(await html(cms, pathname), 'og:image'), `${BASE}${AVATAR}`, pathname);
    }

    const admin = await signedIn(cms);
    const preview = await admin.get('/2026/09/secret/');
    assert.equal(preview.status, 200);
    assert.equal(meta(await preview.text(), 'og:image'), `${BASE}${AVATAR}`, 'a draft got a card');
  });
});

describe('the share card route', () => {
  it('serves the card as a 1200×630 PNG, pinned for a year at its version', async () => {
    const cms = await site();
    const href = await cardHref(cms, '/2026/09/hello/');

    const pinned = await cms.app.request(href);
    assert.equal(pinned.status, 200);
    assert.equal(pinned.headers.get('content-type'), 'image/png');
    assert.match(pinned.headers.get('cache-control') ?? '', /max-age=31536000.*immutable/);
    const etag = pinned.headers.get('etag');
    assert.ok(etag !== null, 'no etag');
    const drawn = await sharp(Buffer.from(await pinned.arrayBuffer())).metadata();
    assert.deepEqual([drawn.format, drawn.width, drawn.height], ['png', 1200, 630]);

    const plain = await cms.app.request(CARD);
    assert.equal(plain.status, 200);
    assert.doesNotMatch(plain.headers.get('cache-control') ?? '', /immutable/);
    assert.match(plain.headers.get('cache-control') ?? '', /max-age=3600/);

    const again = await cms.app.request(CARD, { headers: { 'if-none-match': etag } });
    assert.equal(again.status, 304);
  });

  it('answers 404 for anything that is not a carded post', async () => {
    const cms = await site();
    for (const pathname of [
      '/2026/09/photo/share-card.png',
      '/about/share-card.png',
      '/2026/09/secret/share-card.png',
      '/2026/09/nothing/share-card.png',
    ]) {
      assert.equal((await cms.app.request(pathname)).status, 404, pathname);
    }
  });
});

describe('the share card cache', () => {
  it('draws a card once into the data directory', async () => {
    const cms = await site();
    await cms.app.request(CARD);
    const [file, ...others] = cardFiles(cms);
    assert.ok(file !== undefined, 'nothing was cached');
    assert.deepEqual(others, []);
    const drawnAt = statSync(file).mtimeMs;

    await cms.app.request(CARD);
    assert.equal(statSync(file).mtimeMs, drawnAt, 'the card was drawn twice');
  });

  it('shows the author’s photo in the footer, else the site icon', async () => {
    const iconed = await site({ avatar: '', icon: AVATAR });
    assert.deepEqual(await footerAvatar(iconed), [179, 57, 0]);

    const authored = await site({ avatar: '', icon: AVATAR, author: 'Ada' });
    await writeFile(
      path.join(authored.config.contentDir, 'uploads', 'ada.png'),
      await png(240, 240, 90),
    );
    const user = addUser({
      dataDir: authored.config.dataDir,
      username: 'ada',
      password: 'a password of hers',
    });
    await setUserProfile({
      dataDir: authored.config.dataDir,
      userId: user.id,
      profile: { displayName: 'Ada', avatar: '/uploads/ada.png' },
    });
    assert.deepEqual(await footerAvatar(authored), [90, 57, 0]);
  });

  it('draws again when the post, the site’s name, its avatar or its colours change', async () => {
    const cms = await site();
    const seen = new Set<string>();
    const bytes = new Set<string>();

    async function look(change: string): Promise<void> {
      const href = await cardHref(cms, '/2026/09/hello/');
      assert.ok(!seen.has(href), `the card URL did not change after ${change}`);
      seen.add(href);
      const response = await cms.app.request(href);
      assert.equal(response.status, 200);
      bytes.add(Buffer.from(await response.arrayBuffer()).toString('base64'));
      assert.equal(bytes.size, seen.size, `the card was not drawn again after ${change}`);
      assert.equal(cardFiles(cms).length, 1, 'an old card was left behind');
    }

    await look('nothing');
    await editFile(cms, 'posts/hello.md', 'title: Hello', 'title: Hello again');
    await cms.sync();
    await look('the title');
    await editFile(cms, '_data/site.json', '"A Site"', '"Another Site"');
    await look('the site name');
    await writeFile(
      path.join(cms.config.contentDir, ...AVATAR.slice(1).split('/')),
      await png(240, 240, 20),
    );
    await look('the avatar');
    await editFile(cms, '_data/site.json', '"title"', '"colorScheme":"ink","title"');
    await look('the colour scheme');
  });

  it('versions a card by the fonts and the drawing code too', () => {
    const parts: ShareCardVersionParts = {
      words: { kind: 'note', text: 'Words.' },
      site: { name: 'A Site', host: 'example.com' },
      colours: {
        body: '#ffffff',
        text: '#000000',
        muted: '#555555',
        primary: '#aa0000',
        base: '#eeeeee',
        rule: '#dddddd',
      },
      drawing: { fonts: 'one', code: '1.0.0' },
    };
    const versions = new Set([
      shareCardVersion(parts),
      shareCardVersion({ ...parts, drawing: { fonts: 'two', code: '1.0.0' } }),
      shareCardVersion({ ...parts, drawing: { fonts: 'one', code: '1.0.1' } }),
    ]);
    assert.equal(versions.size, 3);
  });
});

describe('the oEmbed thumbnail of a post', () => {
  it('is its card, at its size', async () => {
    const cms = await site();
    const href = await cardHref(cms, '/2026/09/hello/');
    const query = new URLSearchParams({ url: `${BASE}/2026/09/hello/` }).toString();
    const answer = (await (await cms.app.request(`/_geekity/oembed?${query}`)).json()) as Record<
      string,
      unknown
    >;
    assert.equal(answer['thumbnail_url'], `${BASE}${href}`);
    assert.equal(answer['thumbnail_width'], 1200);
    assert.equal(answer['thumbnail_height'], 630);

    const small = new URLSearchParams({ url: `${BASE}/2026/09/hello/`, maxwidth: '600' });
    const narrow = (await (
      await cms.app.request(`/_geekity/oembed?${small.toString()}`)
    ).json()) as Record<string, unknown>;
    assert.equal(narrow['thumbnail_url'], undefined, 'a card wider than maxwidth was offered');
  });
});
