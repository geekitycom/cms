import type { Context, DocumentLoader } from '@fedify/fedify';
import { FetchError } from '@fedify/fedify';
import { Article, Note, Object as ActivityObject, Page, Question } from '@fedify/vocab';

import { namesPublic } from '../store/inbox-replies.ts';
import type { FederationContextData } from './federation.ts';
import { siteLoaders } from './site-loaders.ts';

const NOTE_TIMEOUT_MS = 30 * 1000;

/** A public note read from its own server, ready to log. */
export interface FetchedNote {
  readonly id: string;
  /** Who wrote it, on the note's own server. */
  readonly actorId: string;
  /** The note as compacted JSON-LD. */
  readonly object: unknown;
}

/**
 * An object as a note the site may show, or `undefined`.
 *
 * Its author has to be on the note's own server, so that a server cannot attribute a
 * note to an account elsewhere. It has to be public, because the site republishes it.
 */
export async function publicNoteOf(
  item: unknown,
  contextLoader: DocumentLoader,
): Promise<FetchedNote | undefined> {
  if (
    !(item instanceof Note) &&
    !(item instanceof Article) &&
    !(item instanceof Page) &&
    !(item instanceof Question)
  ) {
    return undefined;
  }
  const id = item.id;
  const author = item.attributionId;
  if (id === null || author === null || author.origin !== id.origin) return undefined;
  const audience = [...item.toIds, ...item.ccIds].map((address) => address.href);
  if (!namesPublic(audience, id.href)) return undefined;

  return {
    id: id.href,
    actorId: author.href,
    object: await item.toJsonLd({ format: 'compact', contextLoader }),
  };
}

/**
 * Read the note with this id from its server. `absent` means that the server refused
 * the request. `unusable` means that it served another object or a note the site may
 * not show. Any other failure throws, so that the activity is tried again.
 */
export async function readPublicNote(
  context: Context<FederationContextData>,
  id: URL,
): Promise<FetchedNote | 'absent' | 'unusable'> {
  const loaders = await siteLoaders(context, AbortSignal.timeout(NOTE_TIMEOUT_MS));
  let remote;
  try {
    remote = await loaders.documentLoader(id.href);
  } catch (thrown) {
    if (isRefusal(statusOf(thrown))) return 'absent';
    throw thrown;
  }
  const servedFrom = new URL(remote.documentUrl);
  if (servedFrom.origin !== id.origin) return 'unusable';
  const found = await ActivityObject.fromJsonLd(remote.document, {
    ...loaders,
    baseUrl: servedFrom,
  });
  const note = await publicNoteOf(found, loaders.contextLoader);
  return note?.id === id.href ? note : 'unusable';
}

export function statusOf(thrown: unknown): number | undefined {
  return thrown instanceof FetchError ? thrown.response?.status : undefined;
}

/** Whether a status is a final refusal. 408 and 429 allow another try. */
function isRefusal(status: number | undefined): boolean {
  return status !== undefined && status >= 400 && status < 500 && ![408, 429].includes(status);
}
