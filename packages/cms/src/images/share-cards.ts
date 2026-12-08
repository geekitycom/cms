import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import type { Document } from '../content/document.ts';
import { uploadPath } from '../content/image-tags.ts';
import { isServed } from '../content/served.ts';
import { UPLOAD_ASSET_PREFIX } from '../content/uploads.ts';
import { writeFileAtomically } from '../files/atomic.ts';
import { SHARE_CARDS, dataPath } from '../files/data-files.ts';
import type { StaticAsset } from '../files/static-files.ts';
import { ownManifest } from '../init.ts';
import { encodePath } from '../util/url.ts';
import { cardColours } from './card-colours.ts';
import type { CardColours } from './card-colours.ts';
import { findDerivedFile } from './derived-sets.ts';
import type { DerivedKind } from './derived-sets.ts';
import { locateUpload } from './paths.ts';
import type { ImageConfig, Upload } from './paths.ts';
import {
  drawShareCard,
  SHARE_CARD_FONT_FILES,
  SHARE_CARD_HEIGHT,
  SHARE_CARD_WIDTH,
} from './share-card.ts';
import type { ShareCardKicker, ShareCardWords } from './share-card.ts';
import { shareCardContent } from './share-card-content.ts';

/**
 * A published post's share card: where it is served, what version of it the
 * head names, and everything it is drawn from.
 *
 * The card is served at {@link SHARE_CARD_NAME} under the post's permalink and
 * cached under `data/share-cards/`, one folder per post, redrawn in place when
 * its version changes. The version is a hash of everything drawn: the words,
 * the picture and the avatar (by path, size and modification time), the site's
 * name and host, the colours, the bundled fonts and the package's version, so
 * the card is drawn again whenever any of them changes and never otherwise.
 */
export interface PostShareCard {
  /** Where the card is served, the post's permalink, percent-encoded, followed by {@link SHARE_CARD_NAME}. */
  readonly path: string;
  /** {@link PostShareCard.path} with the version in `v`, the URL the head names. */
  readonly href: string;
  readonly version: string;
  /** What the card says, for `og:image:alt`. */
  readonly alt: string;
  readonly width: number;
  readonly height: number;
  readonly drawing: CardDrawing;
}

/** What a card is drawn from, with its picture and avatar still files on disk. */
interface CardDrawing {
  readonly folder: string;
  readonly kicker?: ShareCardKicker | undefined;
  readonly words: ShareCardWords;
  readonly picture?: string | undefined;
  readonly site: {
    readonly name: string;
    readonly host: string;
    readonly avatar?: string | undefined;
  };
  readonly colours: CardColours;
}

/** The file name a post's card is served at, under its permalink. */
export const SHARE_CARD_NAME = 'share-card.png';

const CARD_FILE = 'card.png';

/** A file a card draws, as the version knows it. */
interface FileStamp {
  readonly file: string;
  readonly size: number;
  readonly modified: number;
}

/** Everything a card's version is a hash of. */
export interface ShareCardVersionParts {
  readonly kicker?: ShareCardKicker | undefined;
  readonly words: ShareCardWords;
  readonly picture?: FileStamp | undefined;
  readonly site: {
    readonly name: string;
    readonly host: string;
    readonly avatar?: FileStamp | undefined;
  };
  readonly colours: CardColours;
  /** The bundled fonts' hash and the package's version, which together stand for how a card is drawn. */
  readonly drawing: { readonly fonts: string; readonly code: string };
}

/** A short hash of everything a card shows, which changes when any of it does. */
export function shareCardVersion(parts: ShareCardVersionParts): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 12);
}

/** The part of the site a card names: its title, and its avatar as `site.json` writes it. */
export interface ShareCardSite {
  readonly title: string;
  readonly avatar?: unknown;
}

/**
 * The card a post is shared with, or `undefined` when it is shared with
 * something else: a page, a post that is not served, and a post whose front
 * matter names its own `image`.
 */
export function postShareCard(input: {
  config: ImageConfig & { readonly baseUrl: string };
  post: Document;
  now: Date;
  site: ShareCardSite;
  /** The site's colour scheme's light-mode tokens, or `undefined` for the fallback colours. */
  tokens: ReadonlyMap<string, string> | undefined;
}): PostShareCard | undefined {
  const { config, post, now, site } = input;
  if (post.type !== 'post' || !isServed(post, now) || hasOwnImage(post)) return undefined;

  const content = shareCardContent(post);
  const picture = uploadFile(config, content.picture);
  const avatar =
    typeof site.avatar === 'string'
      ? uploadFile(config, uploadPath(site.avatar.trim()))
      : undefined;
  const pictureStamp = stamp(picture);
  const avatarStamp = stamp(avatar);
  const name = site.title;
  const host = new URL(config.baseUrl).host;
  const colours = cardColours(input.tokens);

  const version = shareCardVersion({
    kicker: content.kicker,
    words: content.words,
    picture: pictureStamp,
    site: { name, host, avatar: avatarStamp },
    colours,
    drawing: drawingVersion(),
  });
  const served = `${encodePath(post.permalink)}${SHARE_CARD_NAME}`;
  return {
    path: served,
    href: `${served}?v=${version}`,
    version,
    alt: cardAlt(content.kicker, content.words),
    width: SHARE_CARD_WIDTH,
    height: SHARE_CARD_HEIGHT,
    drawing: {
      folder: dataPath(config.dataDir, SHARE_CARDS, folderOf(post.permalink)),
      kicker: content.kicker,
      words: content.words,
      picture: pictureStamp?.file,
      site: { name, host, avatar: avatarStamp?.file },
      colours,
    },
  };
}

/**
 * The card's file, drawn first when the cached one is of another version or
 * is missing. Two requests at once share one drawing.
 */
export function shareCardFile(card: PostShareCard): Promise<StaticAsset | undefined> {
  const folder: Upload = { source: card.path, file: card.path, directory: card.drawing.folder };
  return findDerivedFile(cardKind(card.drawing), folder, card.version, CARD_FILE);
}

function cardKind(drawing: CardDrawing): DerivedKind<true> {
  return {
    sidecar: 'card.json',
    parse: (value) => (value === true ? true : undefined),
    async derive(folder) {
      const png = await drawShareCard({
        kicker: drawing.kicker,
        words: drawing.words,
        picture: await bytesOf(drawing.picture),
        site: {
          name: drawing.site.name,
          host: drawing.site.host,
          avatar: await bytesOf(drawing.site.avatar),
        },
        colours: drawing.colours,
      });
      await mkdir(folder.directory, { recursive: true });
      await writeFileAtomically(path.join(folder.directory, CARD_FILE), png);
      return true;
    },
    offers: (_folder, name) => Promise.resolve(name === CARD_FILE),
    holds: (_set, name) => name === CARD_FILE,
  };
}

function hasOwnImage(post: Document): boolean {
  const image = post.extra['image'];
  return typeof image === 'string' && image.trim() !== '';
}

/** The file an upload path names, given with or without {@link UPLOAD_ASSET_PREFIX}. */
function uploadFile(config: ImageConfig, picture: string | undefined): string | undefined {
  if (picture === undefined) return undefined;
  const source = picture.startsWith(UPLOAD_ASSET_PREFIX)
    ? picture.slice(UPLOAD_ASSET_PREFIX.length)
    : picture;
  return locateUpload(config, source)?.file;
}

function stamp(file: string | undefined): FileStamp | undefined {
  if (file === undefined) return undefined;
  try {
    const stats = statSync(file);
    return stats.isFile() ? { file, size: stats.size, modified: stats.mtimeMs } : undefined;
  } catch {
    return undefined;
  }
}

async function bytesOf(file: string | undefined): Promise<Uint8Array | undefined> {
  if (file === undefined) return undefined;
  try {
    return await readFile(file);
  } catch {
    return undefined;
  }
}

/** One folder per post, named by a hash of its permalink so any permalink makes a safe name. */
function folderOf(permalink: string): string {
  return createHash('sha256').update(permalink).digest('hex').slice(0, 24);
}

let drawn: { readonly fonts: string; readonly code: string } | undefined;

function drawingVersion(): { readonly fonts: string; readonly code: string } {
  if (drawn !== undefined) return drawn;
  const fonts = createHash('sha256');
  for (const file of Object.values(SHARE_CARD_FONT_FILES)) fonts.update(readFileSync(file));
  drawn = { fonts: fonts.digest('hex').slice(0, 12), code: ownManifest().version };
  return drawn;
}

function cardAlt(kicker: ShareCardKicker | undefined, words: ShareCardWords): string {
  const said =
    words.kind === 'note'
      ? words.text
      : [words.title, words.text].filter((part) => part !== undefined && part !== '').join('. ');
  if (kicker === undefined) return said;
  const rating = kicker.rating === undefined ? '' : `, ${String(kicker.rating)} of 5 stars`;
  return `${kicker.label}${rating}: ${said}`;
}
