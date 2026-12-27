import { mkdir, readFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';

import { assertWritable } from '../files/atomic.ts';
import { exists, isNotFound } from '../util/files.ts';
import type { Document, DocumentType } from './document.ts';
import { handleDirectory } from './handles.ts';
import { parseDocument } from './parser.ts';
import { withDocumentWrites } from './save.ts';
import { wikiBaseOf } from './slug.ts';
import { isTrashedPath, TRASH_DIRECTORY } from './store.ts';
import type { DocumentLookup, IndexWriter } from './store.ts';
import type { DocumentChange } from './sync.ts';

/** What moving a document's file needs from the site. */
export interface MoveSite {
  readonly store: DocumentLookup & IndexWriter;
  readonly contentDir: string;
  readonly announce: (change: DocumentChange) => Promise<void>;
}

/** What {@link moveDocumentFile} did. */
export type MoveOutcome =
  | { readonly outcome: 'moved'; readonly document: Document }
  | { readonly outcome: 'refused'; readonly reason: string };

/**
 * Move a document into `content/_trash/` or back out of it, the move behind
 * the editor's trash and restore and Micropub's delete and undelete.
 *
 * The trash mirrors the content tree — `posts/2026-03-04-x.md` becomes
 * `_trash/posts/2026-03-04-x.md` — so restoring is the same move backwards and
 * needs to remember nothing. The index is corrected as soon as the file has
 * landed rather than waiting for the watcher, so the public site stops or
 * starts serving the document with this request.
 *
 * A live document may take a trashed one's URL, and its file name with it.
 * So a restore that would land on either is refused, and a trashed
 * file already at the name is kept by numbering the newcomer: the permalink in
 * the front matter, not the file name, is what the document answers at.
 */
export async function moveDocumentFile(
  site: MoveSite,
  document: Document,
  action: 'trash' | 'restore',
): Promise<MoveOutcome> {
  const { store, contentDir } = site;
  let target: string;
  if (action === 'trash') {
    target = await freeTrashPath(contentDir, document.path);
  } else {
    target = restoredPath(document.path);
    const holder = store.getByPermalink(document.permalink);
    if (holder !== undefined && !isTrashedPath(holder.path)) {
      return refusedMove(
        `${holder.path} now holds ${document.permalink}, so this cannot go back there. ` +
          'Change one of their permalinks first.',
      );
    }
    if (await exists(path.join(contentDir, ...target.split('/')))) {
      return refusedMove(`${target} already exists, so this cannot go back there.`);
    }
  }

  const moved = await withDocumentWrites(contentDir, async () => {
    const from = path.join(contentDir, ...document.path.split('/'));
    const to = path.join(contentDir, ...target.split('/'));

    let source: string;
    try {
      source = await readFile(from, 'utf8');
      await mkdir(path.dirname(to), { recursive: true });
      await rename(from, to);
    } catch {
      return undefined;
    }

    const parsed = parseDocument(source, {
      path: target,
      type: document.type,
      handles: handleDirectory(contentDir),
      wikiBase: wikiBaseOf(document),
    });
    store.remove(document.path);
    store.upsert(parsed);
    return parsed;
  });
  if (moved === undefined) {
    return refusedMove(`Could not move ${document.path}. Is the file still there?`);
  }

  // Trashing takes a post off the public site and restoring puts it back, so
  // both are visibility changes a subscriber has to hear about.
  await site.announce({
    type: 'updated',
    path: target,
    previous: document,
    next: moved,
    origin: 'admin',
  });
  return { outcome: 'moved', document: moved };
}

export interface ShownDocument {
  readonly path: string;
  readonly hash: string;
}

export type DeleteOutcome =
  | { readonly outcome: 'deleted'; readonly document: Document }
  | { readonly outcome: 'gone' }
  | { readonly outcome: 'changed'; readonly document: Document };

/**
 * Delete a trashed document's file for good, if it is still what was shown.
 * `forget` drops the data kept beside the file and runs first, so when it
 * throws the document is still in the trash and the delete can be retried.
 */
export async function deleteTrashedDocument(
  site: MoveSite,
  type: DocumentType,
  shown: ShownDocument,
  forget: (document: Document) => Promise<void>,
): Promise<DeleteOutcome> {
  const { store, contentDir } = site;
  const result = await withDocumentWrites(contentDir, async (): Promise<DeleteOutcome> => {
    const document = store.getByPath(shown.path);
    if (document?.type !== type || !isTrashedPath(document.path)) return { outcome: 'gone' };

    const file = path.join(contentDir, ...document.path.split('/'));
    assertWritable(file);
    let source: string;
    try {
      source = await readFile(file, 'utf8');
    } catch (error) {
      if (isNotFound(error)) return { outcome: 'gone' };
      throw error;
    }
    if (hashOf(source, document) !== shown.hash) return { outcome: 'changed', document };

    await forget(document);
    await unlink(file);
    store.removeForGood(document);
    return { outcome: 'deleted', document };
  });
  if (result.outcome !== 'deleted') return result;

  await site.announce({
    type: 'deleted',
    path: result.document.path,
    previous: result.document,
    next: undefined,
    origin: 'admin',
  });
  return result;
}

/** The hash of what the file holds now, or `undefined` when it does not parse. */
function hashOf(source: string, document: Document): string | undefined {
  const { path, type } = document;
  try {
    return parseDocument(source, { path, type, wikiBase: wikiBaseOf(document) }).hash;
  } catch {
    return undefined;
  }
}

function refusedMove(reason: string): MoveOutcome {
  return { outcome: 'refused', reason };
}

/** Where a restore puts a trashed document. */
export function restoredPath(trashed: string): string {
  return trashed
    .split('/')
    .filter((segment) => segment !== TRASH_DIRECTORY)
    .join('/');
}

async function freeTrashPath(contentDir: string, relative: string): Promise<string> {
  const { dir, name, ext } = path.posix.parse(`${TRASH_DIRECTORY}/${relative}`);
  for (let suffix = 1; ; suffix += 1) {
    const candidate = `${dir}/${name}${suffix === 1 ? '' : `-${String(suffix)}`}${ext}`;
    if (!(await exists(path.join(contentDir, ...candidate.split('/'))))) return candidate;
  }
}
