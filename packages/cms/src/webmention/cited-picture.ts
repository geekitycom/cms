import { createHash } from 'node:crypto';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import sharp from 'sharp';

import type { ResolvedConfig } from '../config.ts';
import { citedImageAlt, citesAnImage, shownInFull } from '../content/citation.ts';
import type { Document } from '../content/document.ts';
import { matchesSignature, UPLOAD_MEDIA_TYPES } from '../files/upload-types.ts';
import { stripMetadata } from '../content/metadata/index.ts';
import { UPLOAD_ASSET_PREFIX, UPLOAD_DIRECTORY } from '../content/uploads.ts';
import { generateImageVariants, removeImageVariants } from '../images/variants.ts';
import type { ImageConfig } from '../images/variants.ts';
import { decodable } from '../images/paths.ts';
import { messageOf } from '../util/errors.ts';
import { fetchPublic } from './fetch-public.ts';
import type { HostLookup } from '../util/public-address.ts';
import type { ReplyContext } from './reply-context.ts';

/** `photo` when the cited page is the picture (an oEmbed photo), else a `thumbnail` of it. */
export type CitedPictureKind = 'photo' | 'thumbnail';

export interface PictureSource {
  readonly url: string;
  readonly kind: CitedPictureKind;
  readonly video?: true;
  /**
   * A larger copy of the picture to try before `url`. It is kept only when it
   * is at least `width` pixels wide, because a host may answer a small
   * placeholder for a copy it does not have.
   */
  readonly larger?: { readonly url: string; readonly width: number };
}

/**
 * An image a cited page names: its picture, or its author's photo. A fetched
 * one is copied under {@link CITED_PICTURE_PREFIX} and measured; one a person
 * wrote into a post may be anywhere and come without its size.
 */
export interface CitedImage {
  readonly src: string;
  readonly width?: number;
  readonly height?: number;
}

/** A cited page's picture. */
export interface CitedPicture extends CitedImage {
  readonly kind: CitedPictureKind;
  /** Whether it is a video's thumbnail, which a theme marks with a play sign. */
  readonly video?: true;
}

export const CITED_PICTURE_DIRECTORY = 'cited';

export const CITED_PICTURE_PREFIX = `${UPLOAD_ASSET_PREFIX}${CITED_PICTURE_DIRECTORY}/`;

export const CITED_PICTURE_TIMEOUT_MS = 10_000;

export type CitedPictureConfig = ImageConfig & Pick<ResolvedConfig, 'uploadMaxBytes'>;

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.gif', '.webp', '.avif'] as const;

interface CopyOptions {
  readonly lookup: HostLookup;
  readonly config: CitedPictureConfig;
  readonly timeoutMs?: number | undefined;
  /** An image narrower than this is turned down before it is stored. */
  readonly minWidth?: number | undefined;
}

export async function copyCitedPicture(
  source: PictureSource,
  options: CopyOptions,
): Promise<CitedPicture | undefined> {
  const { larger } = source;
  const image =
    (larger === undefined
      ? undefined
      : await copyCitedImage(larger.url, { ...options, minWidth: larger.width })) ??
    (await copyCitedImage(source.url, options));
  if (image === undefined) return undefined;
  return { ...image, kind: source.kind, ...(source.video === true ? { video: true } : {}) };
}

export async function copyCitedImage(
  url: string,
  options: CopyOptions,
): Promise<Required<CitedImage> | undefined> {
  const fetched = await fetchPublic(url, {
    lookup: options.lookup,
    signal: AbortSignal.timeout(options.timeoutMs ?? CITED_PICTURE_TIMEOUT_MS),
    maxBytes: options.config.uploadMaxBytes,
    accept: 'image/avif, image/webp, image/png, image/gif, image/jpeg;q=0.9',
    contentType: { pattern: /^\s*image\//i, name: 'an image' },
  });
  if (!fetched.ok) return undefined;

  const extension = imageExtensionOf(fetched.body);
  if (extension === undefined) return undefined;

  let bytes: Uint8Array;
  let size: { width: number; height: number } | undefined;
  try {
    bytes = stripMetadata(extension, fetched.body).bytes;
    size = await uprightSize(bytes);
  } catch {
    return undefined;
  }
  if (size === undefined || !decodable(size)) return undefined;
  if (size.width < (options.minWidth ?? 0)) return undefined;

  const name = `${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}${extension}`;
  const directory = path.join(options.config.contentDir, UPLOAD_DIRECTORY, CITED_PICTURE_DIRECTORY);
  await mkdir(directory, { recursive: true });
  try {
    await writeFile(path.join(directory, name), bytes, { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }

  try {
    await generateImageVariants(options.config, `${CITED_PICTURE_DIRECTORY}/${name}`);
  } catch (error) {
    const message = messageOf(error);
    console.warn(`Copied ${name} but could not derive its variants: ${message}`);
  }

  return { src: `${CITED_PICTURE_PREFIX}${name}`, ...size };
}

export function imageExtensionOf(bytes: Uint8Array): string | undefined {
  return IMAGE_EXTENSIONS.find((candidate) => {
    const media = UPLOAD_MEDIA_TYPES.get(candidate);
    return media !== undefined && matchesSignature(media, bytes);
  });
}

/** The size a reader sees: orientations 5 to 8 turn the picture on its side. */
async function uprightSize(
  bytes: Uint8Array,
): Promise<{ width: number; height: number } | undefined> {
  const metadata = await sharp(bytes).metadata();
  const width = metadata.width;
  const height = metadata.pageHeight ?? metadata.height;
  if (width === undefined || height === undefined) return undefined;
  return (metadata.orientation ?? 1) >= 5 ? { width: height, height: width } : { width, height };
}

export async function sweepCitedPictures(
  config: ImageConfig,
  kept: ReadonlySet<string>,
): Promise<void> {
  const directory = path.join(config.contentDir, UPLOAD_DIRECTORY, CITED_PICTURE_DIRECTORY);
  let names: string[];
  try {
    names = await readdir(directory);
  } catch {
    return;
  }
  for (const name of names) {
    if (kept.has(`${CITED_PICTURE_PREFIX}${name}`)) continue;
    const source = `${CITED_PICTURE_DIRECTORY}/${name}`;
    await removeImageVariants(config, source);
    await rm(path.join(directory, name), { force: true });
  }
}

export function citedPictureAlt(
  property: string,
  context: ReplyContext,
  document: Pick<Document, 'extra' | 'title'>,
): string {
  if (context.picture === undefined || !shownInFull(property, context.picture)) return '';
  return citesAnImage(context) ? citedImageAlt(document) : (context.name ?? '');
}

/** An image's `width` and `height` attributes, or none when its size is not known. */
export function sizeAttributes(image: CitedImage): string {
  const { width, height } = image;
  return width === undefined || height === undefined
    ? ''
    : ` width="${String(width)}" height="${String(height)}"`;
}
