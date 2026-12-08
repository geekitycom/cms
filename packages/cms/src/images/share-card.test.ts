import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

import { FALLBACK_CARD_COLOURS } from './card-colours.ts';
import {
  SHARE_CARD_FONT_FILES,
  SHARE_CARD_HEIGHT,
  SHARE_CARD_WIDTH,
  drawShareCard,
} from './share-card.ts';
import type { ShareCard } from './share-card.ts';

const colours = FALLBACK_CARD_COLOURS;

const COLUMN_END = 730;
const FOOTER_TOP = 510;

const GREEN = { r: 0, g: 200, b: 0 };
const BLUE = { r: 0, g: 0, b: 220 };

let landscape: Buffer;
let portrait: Buffer;
let avatar: Buffer;

before(async () => {
  landscape = await solid(1600, 900, GREEN);
  portrait = await solid(400, 600, BLUE);
  avatar = await solid(200, 200, { r: 200, g: 0, b: 200 });
});

function solid(width: number, height: number, background: typeof GREEN): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background } })
    .jpeg()
    .toBuffer();
}

function card(overrides: Partial<ShareCard> = {}): ShareCard {
  return {
    words: {
      kind: 'titled',
      title: 'Dave Winer on Intelligent Machines',
      text: 'Dave Winer joins Leo Laporte on the Intelligent Machines podcast.',
    },
    site: { name: "Andrew Shell's Weblog", host: 'andrewshell.org', avatar },
    colours,
    ...overrides,
  };
}

interface Drawn {
  readonly width: number;
  readonly height: number;
  pixel(x: number, y: number): readonly [number, number, number];
}

async function draw(description: ShareCard, name?: string): Promise<Drawn> {
  const png = await drawShareCard(description);
  if (name !== undefined && process.env['SHARE_CARD_SAMPLES'] !== undefined) {
    mkdirSync(process.env['SHARE_CARD_SAMPLES'], { recursive: true });
    writeFileSync(path.join(process.env['SHARE_CARD_SAMPLES'], `${name}.png`), png);
  }
  const meta = await sharp(png).metadata();
  assert.equal(meta.format, 'png');
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return {
    width: info.width,
    height: info.height,
    pixel(x, y) {
      const at = (y * info.width + x) * 3;
      return [data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0];
    },
  };
}

function rgb(hex: string): readonly [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function near(
  actual: readonly [number, number, number],
  expected: readonly [number, number, number],
  tolerance = 24,
): boolean {
  return actual.every((channel, index) => Math.abs(channel - (expected[index] ?? 0)) <= tolerance);
}

function inked(drawn: Drawn, x0: number, y0: number, x1: number, y1: number): boolean {
  const body = rgb(colours.body);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if (!near(drawn.pixel(x, y), body, 40)) return true;
    }
  }
  return false;
}

function inkRows(drawn: Drawn, x0: number, x1: number, y0: number, y1: number): [number, number] {
  let first = -1;
  let last = -1;
  for (let y = y0; y < y1; y += 1) {
    if (inked(drawn, x0, y, x1, y + 1)) {
      if (first === -1) first = y;
      last = y;
    }
  }
  return [first, last];
}

function count(
  drawn: Drawn,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  colour: readonly [number, number, number],
  tolerance = 24,
): number {
  let found = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) if (near(drawn.pixel(x, y), colour, tolerance)) found += 1;
  }
  return found;
}

const LONG =
  'An uncommonly long run of words that goes on and on about nothing in particular, ' +
  'repeating itself so that no size the card tries could ever hold all of it, ' +
  'and then going on some more for good measure, past where any reader would stop. ';

describe('a share card', () => {
  it('is a 1200x630 PNG in the site colours', async () => {
    const drawn = await draw(card());
    assert.equal(drawn.width, SHARE_CARD_WIDTH);
    assert.equal(drawn.height, SHARE_CARD_HEIGHT);
    assert.equal(drawn.width, 1200);
    assert.equal(drawn.height, 630);
    assert.ok(near(drawn.pixel(10, 10), rgb(colours.body), 2));
  });

  it('puts its words on the left and a landscape picture in the panel on the right', async () => {
    const drawn = await draw(
      card({ kicker: { label: 'Reposted' }, picture: landscape }),
      'repost-landscape',
    );
    assert.ok(near(drawn.pixel(1100, 315), [GREEN.r, GREEN.g, GREEN.b]));
    assert.ok(near(drawn.pixel(1190, 10), [GREEN.r, GREEN.g, GREEN.b]));
    assert.ok(near(drawn.pixel(740, 620), [GREEN.r, GREEN.g, GREEN.b]));
    assert.equal(count(drawn, 0, 0, COLUMN_END, 630, [GREEN.r, GREEN.g, GREEN.b]), 0);
    assert.ok(inked(drawn, 96, 60, COLUMN_END - 80, FOOTER_TOP - 30), 'the words are drawn');
    assert.ok(count(drawn, 96, 60, COLUMN_END - 80, FOOTER_TOP, rgb(colours.text)) > 500);
    assert.ok(count(drawn, 96, 60, COLUMN_END - 80, FOOTER_TOP, rgb(colours.primary)) > 50);
  });

  it('tilts a portrait picture on a tinted panel', async () => {
    const drawn = await draw(
      card({
        kicker: { label: 'Book review', rating: 4 },
        words: {
          kind: 'titled',
          title: 'Midnight in Siberia',
          text: "For whatever reason, I've always been fascinated with Siberia.",
        },
        picture: portrait,
      }),
      'review-portrait',
    );
    assert.ok(near(drawn.pixel(1050, 315), [BLUE.r, BLUE.g, BLUE.b]), 'the cover is drawn');
    assert.ok(near(drawn.pixel(745, 625), rgb(colours.base), 4), 'the panel is tinted');
    assert.equal(count(drawn, 0, 0, COLUMN_END, 630, [BLUE.r, BLUE.g, BLUE.b]), 0);
    assert.ok(
      count(drawn, 96, 0, COLUMN_END - 80, FOOTER_TOP, rgb(colours.rule), 4) > 40,
      'an unlit star',
    );
  });

  it('draws a note large beside an accent bar', async () => {
    const drawn = await draw(
      card({
        words: {
          kind: 'note',
          text: 'This article does a good job at articulating why I hate the phrase "AI Slop" so much.',
        },
        picture: landscape,
      }),
      'note',
    );
    const [top, bottom] = inkRows(drawn, 96, 106, 40, FOOTER_TOP - 10);
    assert.ok(top > 0 && bottom - top > 100, 'the bar runs beside the text');
    assert.ok(near(drawn.pixel(100, Math.round((top + bottom) / 2)), rgb(colours.primary), 4));
    assert.ok(count(drawn, 136, top, COLUMN_END - 40, bottom, rgb(colours.text)) > 500);
  });

  it('runs its words the full width, centred above the footer, when there is no picture', async () => {
    const drawn = await draw(
      card({
        words: {
          kind: 'titled',
          title: 'Bear Blog Discovery Feed and Everything Else',
          text: 'A feed of what Bear Blog writers are publishing, so the posts reach a reader without a trip to the discovery page.',
        },
      }),
      'no-picture',
    );
    assert.ok(
      inked(drawn, 800, 60, 1120, FOOTER_TOP - 30),
      'words reach past where a panel would be',
    );
    assert.equal(inked(drawn, 1140, 0, 1200, 630), false);
    const [top, bottom] = inkRows(drawn, 96, 1120, 0, FOOTER_TOP);
    const above = top;
    const below = FOOTER_TOP - bottom;
    assert.ok(
      Math.abs(above - below) < 70,
      `centred: ${String(above)} above, ${String(below)} below`,
    );
  });

  it('shrinks and cuts long words so nothing reaches the footer or leaves the column', async () => {
    for (const [name, picture] of [
      ['long-picture', landscape],
      ['long-no-picture', undefined],
    ] as const) {
      const drawn = await draw(
        card({
          kicker: { label: 'Bookmarked' },
          words: { kind: 'titled', title: LONG, text: LONG.repeat(3) },
          ...(picture === undefined ? {} : { picture }),
        }),
        name,
      );
      const right = picture === undefined ? 1200 : COLUMN_END;
      assert.equal(
        inked(drawn, 0, FOOTER_TOP - 24, right, FOOTER_TOP),
        false,
        `${name} above the footer`,
      );
      assert.equal(inked(drawn, 0, 0, 90, 630), false, `${name} left margin`);
      if (picture !== undefined) {
        assert.equal(count(drawn, 0, 0, COLUMN_END, 630, [GREEN.r, GREEN.g, GREEN.b]), 0);
        assert.equal(
          inked(drawn, COLUMN_END - 70, 0, COLUMN_END, FOOTER_TOP),
          false,
          `${name} column`,
        );
      }
    }
    const note = await draw(card({ words: { kind: 'note', text: LONG.repeat(4) } }), 'long-note');
    assert.equal(inked(note, 0, FOOTER_TOP - 24, 1200, FOOTER_TOP), false, 'a long note');
  });

  it('closes with the avatar, the site name and the host', async () => {
    const drawn = await draw(card());
    assert.ok(near(drawn.pixel(96 + 32, FOOTER_TOP + 32), [200, 0, 200]), 'the avatar');
    assert.ok(near(drawn.pixel(97, FOOTER_TOP + 1), rgb(colours.body), 8), 'the avatar is round');
    assert.ok(count(drawn, 180, FOOTER_TOP, 700, FOOTER_TOP + 64, rgb(colours.text)) > 50);
  });

  it('is drawn without the picture when the picture cannot be decoded', async () => {
    const broken = await draw(
      card({ picture: Buffer.from('not an image at all') }),
      'broken-picture',
    );
    const none = await draw(card());
    assert.ok(near(broken.pixel(1100, 315), rgb(colours.body), 2));
    assert.ok(inked(broken, 800, 60, 1120, FOOTER_TOP), 'the words run the full width');
    for (const [x, y] of [
      [1100, 315],
      [300, 200],
      [900, 150],
    ] as const) {
      assert.deepEqual(broken.pixel(x, y), none.pixel(x, y));
    }
  });

  it('is drawn without a picture too small to fill the panel without blurring', async () => {
    const none = await draw(card());
    for (const small of [await solid(124, 120, GREEN), await solid(120, 200, BLUE)]) {
      const drawn = await draw(card({ picture: small }));
      assert.deepEqual(drawn.pixel(1100, 315), none.pixel(1100, 315));
      assert.ok(inked(drawn, 800, 60, 1120, FOOTER_TOP), 'the words run the full width');
    }
  });

  it('keeps a video still of the size a cited page offers', async () => {
    const drawn = await draw(card({ picture: await solid(480, 360, GREEN) }));
    assert.ok(near(drawn.pixel(1100, 315), [GREEN.r, GREEN.g, GREEN.b]));
  });

  it('is drawn without an avatar that cannot be decoded', async () => {
    const drawn = await draw(
      card({ site: { name: 'A site', host: 'example.com', avatar: Buffer.from('nope') } }),
    );
    assert.ok(near(drawn.pixel(96 + 32, FOOTER_TOP + 32), rgb(colours.body), 40));
    assert.ok(inked(drawn, 96, FOOTER_TOP, 300, FOOTER_TOP + 64), 'the site name');
  });
});

describe('the share card fonts', () => {
  it('ship in the package, with their licence', () => {
    const fonts = fileURLToPath(new URL('../../fonts/', import.meta.url));
    for (const file of Object.values(SHARE_CARD_FONT_FILES)) {
      assert.ok(statSync(file).size > 100_000, file);
      assert.ok(file.startsWith(fonts), file);
      assert.match(
        readFileSync(path.join(path.dirname(file), 'LICENSE.md'), 'utf8'),
        /SIL Open Font License, Version 1\.1/,
      );
    }
    const manifest = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    ) as { files: string[] };
    assert.ok(manifest.files.includes('fonts'));
  });

  it('draw with no fontconfig warning', () => {
    const script = [
      `import { drawShareCard } from ${JSON.stringify(new URL('./share-card.ts', import.meta.url).href)};`,
      `import { FALLBACK_CARD_COLOURS } from ${JSON.stringify(new URL('./card-colours.ts', import.meta.url).href)};`,
      `const png = await drawShareCard({ words: { kind: 'note', text: 'Hello' }, site: { name: 'A', host: 'a.example' }, colours: FALLBACK_CARD_COLOURS });`,
      `process.stdout.write(String(png.length));`,
    ].join('\n');
    const env = { ...process.env };
    delete env['FONTCONFIG_FILE'];
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
      env,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(Number(result.stdout) > 1000);
    assert.doesNotMatch(result.stderr, /fontconfig/i);
  });
});
