import path from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';
import type { OverlayOptions } from 'sharp';

import type { Rating } from '../content/review.ts';
import type { CardColours } from './card-colours.ts';

/**
 * Share cards: the 1200×630 PNG a post is shown with when it is shared.
 *
 * A card is drawn from a plain description of what it says and shows. The
 * words sit in a column on the left, over the site's avatar, name and host; a
 * picture, when there is one, fills a panel on the right with a slanted left
 * edge, and a portrait picture (a book's cover) is tilted on a tinted panel
 * instead of cropped.
 *
 * The fonts are files in the package, handed to sharp as `fontfile`, because
 * the Docker image has no system fonts and pango cannot read the WOFF2 files
 * the font store keeps.
 */

export const SHARE_CARD_WIDTH = 1200;
export const SHARE_CARD_HEIGHT = 630;

const FONTS = fileURLToPath(new URL('../../fonts/', import.meta.url));

export const SHARE_CARD_FONT_FILES = {
  regular: path.join(FONTS, 'source-serif-4', 'SourceSerif4-Regular.ttf'),
  bold: path.join(FONTS, 'source-serif-4', 'SourceSerif4-Bold.ttf'),
} as const;

const FAMILY = 'Source Serif 4';

/*
 * Without a configuration file fontconfig logs "Cannot load default config
 * file" the first time text is drawn, which is every time in the Docker image.
 * On macOS pango draws through Core Text unless told otherwise, and Core Text
 * does not see a font named as a file, so the cards would come out in a system
 * sans. Both are read once, when text is first drawn, so they are set before
 * any card is, and left alone when the environment already names them.
 */
process.env['FONTCONFIG_FILE'] ??= path.join(FONTS, 'fonts.conf');
process.env['PANGOCAIRO_BACKEND'] ??= 'fc';

/** The line above the words: a verb such as "Reposted", or a review's kind with its stars. */
export interface ShareCardKicker {
  readonly label: string;
  readonly rating?: Rating | undefined;
}

/**
 * What a card says. A note's text is drawn large beside an accent bar, the
 * way a post with no title reads; a titled card draws the title in bold with
 * its text under it in the muted colour.
 */
export type ShareCardWords =
  | { readonly kind: 'note'; readonly text: string }
  | { readonly kind: 'titled'; readonly title: string; readonly text?: string | undefined };

export interface ShareCardSite {
  readonly name: string;
  /** The host shown under the name, such as `example.com`. */
  readonly host: string;
  /** The avatar's bytes in any format sharp decodes, drawn as a circle. */
  readonly avatar?: Uint8Array | undefined;
}

export interface ShareCard {
  readonly kicker?: ShareCardKicker | undefined;
  readonly words: ShareCardWords;
  /** The picture's bytes in any format sharp decodes. A card whose picture does not decode is drawn without one. */
  readonly picture?: Uint8Array | undefined;
  readonly site: ShareCardSite;
  readonly colours: CardColours;
}

const W = SHARE_CARD_WIDTH;
const H = SHARE_CARD_HEIGHT;
const LEFT = 96;
const GUTTER = 80;
const PANEL = 470;
const SLANT = 90;
const TOP = 72;
const AVATAR = 64;
const FOOTER_TOP = H - AVATAR - 56;
/** The lowest the words may reach, leaving a gap above the footer. */
const WORDS_BOTTOM = FOOTER_TOP - 40;
const NOTE_INDENT = 40;
const BAR = 10;
const STAR = 20;
const STAR_GAP = 4;

/** Draw a card as a 1200×630 PNG. */
export async function drawShareCard(card: ShareCard): Promise<Buffer> {
  const { colours } = card;
  const panel = card.picture === undefined ? undefined : await picturePanel(card.picture, colours);
  const column = W - LEFT - GUTTER - (panel === undefined ? 0 : PANEL);

  const words = await wordLayers(card, column, panel !== undefined);
  const bottom = Math.max(TOP, ...words.map((layer) => layer.top + layer.height));
  const shift = Math.max(0, Math.round((WORDS_BOTTOM - bottom) / 2));

  const layers: OverlayOptions[] = [
    ...(panel === undefined ? [] : [{ input: panel, left: W - PANEL, top: 0 }]),
    ...words.map(({ input, left, top }) => ({ input, left, top: top + shift })),
    ...(await footer(card.site, column, colours)),
  ];

  return sharp({ create: { width: W, height: H, channels: 4, background: colours.body } })
    .composite(layers)
    .png()
    .toBuffer();
}

interface Placed {
  readonly input: Buffer;
  readonly left: number;
  readonly top: number;
  readonly height: number;
}

async function wordLayers(
  card: ShareCard,
  column: number,
  besidePicture: boolean,
): Promise<Placed[]> {
  const { colours, words } = card;
  const layers: Placed[] = [];
  let y = TOP;

  if (card.kicker !== undefined && card.kicker.label.trim() !== '') {
    const kicker = await kickerLayers(card.kicker, column, colours, y);
    layers.push(...kicker);
    y = Math.max(...kicker.map((layer) => layer.top + layer.height)) + 22;
  }

  if (words.kind === 'note') {
    const width = column - NOTE_INDENT;
    const text = await fitted(
      words.text,
      (size) => ({
        font: 'regular',
        size,
        width,
        colour: colours.text,
        spacing: Math.round(size * 0.2),
      }),
      [44, 40, 36, 32, 28],
      WORDS_BOTTOM - y,
    );
    if (text !== undefined) {
      layers.push({
        input: bar(text.height, colours.primary),
        left: LEFT,
        top: y + 4,
        height: text.height,
      });
      layers.push({ input: text.input, left: LEFT + NOTE_INDENT, top: y, height: text.height });
    }
    return layers;
  }

  const description = words.text?.trim() ?? '';
  const room = WORDS_BOTTOM - y;
  const title = await fitted(
    words.title,
    (size) => ({
      font: 'bold',
      size,
      width: column,
      colour: colours.text,
      spacing: Math.round(size * 0.04),
    }),
    besidePicture ? [60, 54, 48, 44, 40] : [76, 68, 60, 54, 48],
    description === '' ? room : Math.round(room * 0.62),
  );
  if (title !== undefined) {
    layers.push({ input: title.input, left: LEFT, top: y, height: title.height });
    y += title.height + 26;
  }

  if (description !== '') {
    const text = await fitted(
      description,
      (size) => ({
        font: 'regular',
        size,
        width: column,
        colour: colours.muted,
        spacing: Math.round(size * 0.12),
      }),
      [30, 28, 26, 24],
      WORDS_BOTTOM - y,
    );
    if (text !== undefined)
      layers.push({ input: text.input, left: LEFT, top: y, height: text.height });
  }
  return layers;
}

async function kickerLayers(
  kicker: ShareCardKicker,
  column: number,
  colours: CardColours,
  top: number,
): Promise<Placed[]> {
  const stars = kicker.rating === undefined ? 0 : 5 * (STAR + STAR_GAP) + 10;
  const label = await oneLine(kicker.label.toUpperCase(), {
    font: 'bold',
    size: 20,
    width: column - stars,
    colour: colours.primary,
    spacing: 0,
    letterSpacing: 3,
  });
  if (label === undefined) return [];
  const layers: Placed[] = [{ input: label.input, left: LEFT, top, height: label.height }];
  if (kicker.rating !== undefined) {
    layers.push({
      input: starRow(kicker.rating, colours),
      left: LEFT + label.width + 10,
      top: top + Math.round((label.height - STAR) / 2),
      height: STAR,
    });
  }
  return layers;
}

async function footer(
  site: ShareCardSite,
  column: number,
  colours: CardColours,
): Promise<OverlayOptions[]> {
  const avatar = site.avatar === undefined ? undefined : await circle(site.avatar, AVATAR);
  const left = avatar === undefined ? LEFT : LEFT + AVATAR + 20;
  const width = LEFT + column - left;
  const style = (font: Font, colour: string): TextStyle => ({
    font,
    size: 22,
    width,
    colour,
    spacing: 0,
  });
  const name = await oneLine(site.name, style('bold', colours.text));
  const host = await oneLine(site.host, style('regular', colours.muted));
  const lines = [name, host].filter((line) => line !== undefined);
  const gap = 4;
  const height = lines.reduce((sum, line) => sum + line.height, 0) + gap * (lines.length - 1);
  let top = FOOTER_TOP + Math.round((AVATAR - height) / 2);
  const layers: OverlayOptions[] = [];
  if (avatar !== undefined) layers.push({ input: avatar, left: LEFT, top: FOOTER_TOP });
  for (const line of lines) {
    layers.push({ input: line.input, left, top });
    top += line.height + gap;
  }
  return layers;
}

type Font = 'regular' | 'bold';

interface TextStyle {
  readonly font: Font;
  readonly size: number;
  readonly width: number;
  readonly colour: string;
  /** Extra space between lines, in pixels. */
  readonly spacing: number;
  /** Extra space between letters, in pixels. */
  readonly letterSpacing?: number;
}

interface Rendered {
  readonly input: Buffer;
  readonly width: number;
  readonly height: number;
}

async function render(text: string, style: TextStyle): Promise<Rendered> {
  const letters =
    style.letterSpacing === undefined
      ? ''
      : ` letter_spacing="${String(Math.round(style.letterSpacing * 1024))}"`;
  const markup = `<span foreground="${style.colour}"${letters}>${escapeMarkup(text)}</span>`;
  const { data, info } = await sharp({
    text: {
      text: markup,
      font: `${FAMILY}, ${style.font === 'bold' ? 'Bold ' : ''}${String(style.size)}`,
      fontfile: SHARE_CARD_FONT_FILES[style.font],
      width: style.width,
      dpi: 72,
      rgba: true,
      spacing: style.spacing,
      wrap: 'word-char',
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
  return { input: data, width: info.width, height: info.height };
}

/**
 * The text at the largest of `sizes` at which it is no taller than
 * `maxHeight`. Text too long even at the smallest size is cut after the most
 * words that fit, with an ellipsis; `undefined` when not even one word fits.
 */
async function fitted(
  text: string,
  style: (size: number) => TextStyle,
  sizes: readonly number[],
  maxHeight: number,
): Promise<Rendered | undefined> {
  const words = text
    .trim()
    .split(/\s+/)
    .filter((word) => word !== '');
  if (words.length === 0 || maxHeight <= 0) return undefined;
  const whole = words.join(' ');
  for (const size of sizes) {
    const drawn = await render(whole, style(size));
    if (drawn.height <= maxHeight) return drawn;
  }

  const smallest = style(sizes.at(-1) ?? 24);
  const cut = (count: number): string =>
    `${words
      .slice(0, count)
      .join(' ')
      .replace(/[\s,;:.–—-]+$/u, '')}…`;
  let fits: Rendered | undefined;
  let low = 1;
  let high = words.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const drawn = await render(cut(middle), smallest);
    if (drawn.height <= maxHeight) {
      fits = drawn;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return fits;
}

/** The text on one line, cut with an ellipsis when it would wrap. */
async function oneLine(text: string, style: TextStyle): Promise<Rendered | undefined> {
  const line = await render('Hg', style);
  return fitted(text, () => style, [style.size], Math.round(line.height * 1.5));
}

function escapeMarkup(text: string): string {
  return (
    text
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
  );
}

function bar(height: number, colour: string): Buffer {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(BAR)}" height="${String(height)}"><rect width="${String(BAR)}" height="${String(height)}" fill="${colour}"/></svg>`,
  );
}

/** Five stars, as many lit in the primary colour as the rating gives and the rest in the rule colour. */
function starRow(rating: Rating, colours: CardColours): Buffer {
  const outer = STAR / 2;
  const inner = outer * 0.42;
  const points = Array.from({ length: 10 }, (_, index) => {
    const radius = index % 2 === 0 ? outer : inner;
    const angle = (Math.PI / 5) * index - Math.PI / 2;
    return `${(outer + radius * Math.cos(angle)).toFixed(2)},${(outer + radius * Math.sin(angle)).toFixed(2)}`;
  }).join(' ');
  const width = 5 * STAR + 4 * STAR_GAP;
  const stars = Array.from(
    { length: 5 },
    (_, index) =>
      `<polygon transform="translate(${String(index * (STAR + STAR_GAP))} 0)" points="${points}" fill="${index < rating ? colours.primary : colours.rule}"/>`,
  ).join('');
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(STAR)}">${stars}</svg>`,
  );
}

async function circle(bytes: Uint8Array, size: number): Promise<Buffer | undefined> {
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(size)}" height="${String(size)}"><circle cx="${String(size / 2)}" cy="${String(size / 2)}" r="${String(size / 2)}"/></svg>`,
  );
  try {
    const square = await sharp(bytes)
      .rotate()
      .resize(size, size, { fit: 'cover' })
      .png()
      .toBuffer();
    return await sharp(square)
      .composite([{ input: mask, blend: 'dest-in' }])
      .png()
      .toBuffer();
  } catch {
    return undefined;
  }
}

/** The right-hand panel for a picture, or `undefined` when its bytes do not decode. */
async function picturePanel(bytes: Uint8Array, colours: CardColours): Promise<Buffer | undefined> {
  try {
    const { autoOrient } = await sharp(bytes).metadata();
    const portrait = autoOrient.height > autoOrient.width;
    return portrait ? await coverPanel(bytes, colours) : await croppedPanel(bytes);
  } catch {
    return undefined;
  }
}

/** A landscape picture cropped to the panel, its left edge cut on a slant. */
async function croppedPanel(bytes: Uint8Array): Promise<Buffer> {
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(PANEL)}" height="${String(H)}"><polygon points="${String(SLANT)},0 ${String(PANEL)},0 ${String(PANEL)},${String(H)} 0,${String(H)}"/></svg>`,
  );
  const cropped = await sharp(bytes)
    .rotate()
    .resize(PANEL, H, { fit: 'cover', position: 'attention' })
    .png()
    .toBuffer();
  return sharp(cropped)
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer();
}

const COVER_HEIGHT = 560;
const COVER_LEFT = 150;
const SHADOW_BLUR = 14;
const MARGIN = 600;

/** A portrait picture, tilted and shadowed on a tinted panel, running off the card's right edge. */
async function coverPanel(bytes: Uint8Array, colours: CardColours): Promise<Buffer> {
  const cover = await sharp(bytes)
    .rotate()
    .resize({ height: COVER_HEIGHT, width: PANEL, fit: 'inside' })
    .png()
    .toBuffer();
  const tilted = await sharp(cover)
    .rotate(-6, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer({ resolveWithObject: true });
  const shadow = await sharp(tilted.data)
    .ensureAlpha()
    .linear([0, 0, 0, 0.27], [0, 0, 0, 0])
    .extend({
      top: SHADOW_BLUR * 2,
      bottom: SHADOW_BLUR * 2,
      left: SHADOW_BLUR * 2,
      right: SHADOW_BLUR * 2,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .blur(SHADOW_BLUR)
    .png()
    .toBuffer();
  const back = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(PANEL)}" height="${String(H)}"><polygon points="${String(SLANT)},0 ${String(PANEL)},0 ${String(PANEL)},${String(H)} 0,${String(H)}" fill="${colours.base}"/></svg>`,
  );
  const top = Math.round((H - tilted.info.height) / 2);
  const scene = await sharp({
    create: {
      width: PANEL + MARGIN * 2,
      height: H + MARGIN * 2,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([
      { input: back, left: MARGIN, top: MARGIN },
      {
        input: shadow,
        left: MARGIN + COVER_LEFT + 10 - SHADOW_BLUR * 2,
        top: MARGIN + top + 16 - SHADOW_BLUR * 2,
      },
      { input: tilted.data, left: MARGIN + COVER_LEFT, top: MARGIN + top },
    ])
    .png()
    .toBuffer();
  const panel = await sharp(scene)
    .extract({ left: MARGIN, top: MARGIN, width: PANEL, height: H })
    .png()
    .toBuffer();
  return sharp(panel)
    .composite([{ input: back, blend: 'dest-in' }])
    .png()
    .toBuffer();
}
