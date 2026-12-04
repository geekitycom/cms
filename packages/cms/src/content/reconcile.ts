import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { messageOf } from '../util/errors.ts';
import { exists, isNotFound } from '../util/files.ts';
import type { Document } from './document.ts';
import { handleDirectory } from './handles.ts';
import {
  ORIGINAL_FRONT_MATTER_KEY,
  ORIGINAL_NAME_FRONT_MATTER_KEY,
  originalOf,
} from './original.ts';
import { ignoredWikiKeys, parseDocument } from './parser.ts';
import { citationText } from './citation.ts';
import { replyTarget } from './post-type.ts';
import { withDocumentWrites } from './save.ts';
import { DuplicatePermalinkError } from './store.ts';
import type { DocumentLookup, IndexWriter } from './store.ts';
import type { ChangeOrigin, DocumentChange, SyncLogger } from './sync.ts';

export type ReconcileOutcome = 'created' | 'updated' | 'deleted' | 'unchanged' | 'skipped';

export function changedIndex(outcome: ReconcileOutcome): boolean {
  return outcome === 'created' || outcome === 'updated' || outcome === 'deleted';
}

export interface Reconciler {
  reconcile(relativePath: string, origin: ChangeOrigin): Promise<ReconcileOutcome>;
  /**
   * As `reconcile`, except that an indexed file found gone keeps its row and
   * answers `gone`. The watcher decides what a gone file means only when its
   * burst of events is over, because a rename may still be arriving. The
   * answer comes from the same read as the row, so a rename that lands
   * between a check and the read cannot delete the post.
   */
  reconcileUnlessGone(
    relativePath: string,
    origin: ChangeOrigin,
  ): Promise<ReconcileOutcome | 'gone'>;
}

export interface CreateReconcilerOptions {
  store: DocumentLookup & IndexWriter;
  contentDir: string;
  logger: SyncLogger;
  emit: (change: DocumentChange) => Promise<void>;
  wikiBase?: (() => string) | undefined;
}

export function createReconciler(options: CreateReconcilerOptions): Reconciler {
  const { store, contentDir, logger, emit, wikiBase } = options;
  const handles = handleDirectory(contentDir);

  async function indexOverStaleRow(document: Document): Promise<Document | undefined> {
    try {
      store.upsert(document);
      return undefined;
    } catch (error) {
      const stalePath = await conflictingPathWhoseFileIsGone(error);
      if (stalePath === undefined) throw error;
      const stale = store.getByPath(stalePath);
      store.remove(stalePath);
      store.upsert(document);
      return stale;
    }
  }

  async function conflictingPathWhoseFileIsGone(error: unknown): Promise<string | undefined> {
    if (!(error instanceof DuplicatePermalinkError)) return undefined;
    const conflicting = error.conflictingPath;
    if (conflicting === undefined) return undefined;
    if (await exists(path.join(contentDir, conflicting))) return undefined;
    return conflicting;
  }

  async function remove(
    relativePath: string,
    previous: Document | undefined,
    origin: ChangeOrigin,
  ): Promise<ReconcileOutcome> {
    if (previous === undefined) return 'unchanged';
    store.remove(relativePath);
    await emit({ type: 'deleted', path: relativePath, previous, next: undefined, origin });
    return 'deleted';
  }

  async function reconcile(
    relativePath: string,
    origin: ChangeOrigin,
    keepGone = false,
  ): Promise<ReconcileOutcome | 'gone'> {
    // The file and its row are read as one step against the admin's save and
    // the federation's stamp, which write the file and then the row: read on
    // either side of one, the stamp would look like an edit.
    const { source, previous } = await withDocumentWrites(contentDir, async () => {
      const read = await readSource(path.join(contentDir, relativePath));
      return { source: read, previous: store.getByPath(relativePath) };
    });
    if (source === undefined) {
      if (keepGone && previous !== undefined) return 'gone';
      return await remove(relativePath, previous, origin);
    }

    let document: Document;
    try {
      document = parseDocument(source, { path: relativePath, handles, wikiBase: wikiBase?.() });
    } catch (error) {
      logger.warn(`Skipping ${relativePath}: ${messageOf(error)}`);
      return 'skipped';
    }

    if (previous !== undefined && indexedRowStillCurrent(previous, document)) {
      return 'unchanged';
    }

    warnAboutIgnoredFields(relativePath, document, logger);
    if (document.type === 'wiki') warnAboutIgnoredWikiKeys(relativePath, source, logger);

    let movedFrom: Document | undefined;
    try {
      movedFrom = await indexOverStaleRow(document);
    } catch (error) {
      logger.warn(`Could not index ${relativePath}: ${messageOf(error)}`);
      return 'skipped';
    }

    // A row displaced from a file that is gone is the same document under a
    // new path, so subscribers see it change rather than vanish and reappear.
    const was = previous ?? movedFrom;
    const type = was === undefined ? 'created' : 'updated';
    await emit({ type, path: relativePath, previous: was, next: document, origin });
    return type;
  }

  return {
    reconcile: (relativePath, origin) =>
      reconcile(relativePath, origin) as Promise<ReconcileOutcome>,
    reconcileUnlessGone: (relativePath, origin) => reconcile(relativePath, origin, true),
  };
}

function warnAboutIgnoredFields(
  relativePath: string,
  document: Document,
  logger: SyncLogger,
): void {
  if (document.inReplyTo !== undefined && replyTarget(document) === undefined) {
    logger.warn(
      `${relativePath} names in-reply-to "${citationText(document.inReplyTo)}", which is not an http or https URL, so it is not a reply.`,
    );
  }
  if (originalOf(document.extra) !== undefined) return;
  const original = document.extra[ORIGINAL_FRONT_MATTER_KEY];
  if (original !== undefined) {
    logger.warn(
      `${relativePath} names ${ORIGINAL_FRONT_MATTER_KEY} ${JSON.stringify(original)}, which is not an absolute http or https URL, so the page stays its own canonical URL.`,
    );
  }
  const name = document.extra[ORIGINAL_NAME_FRONT_MATTER_KEY];
  if (name !== undefined) {
    logger.warn(
      `${relativePath} names ${ORIGINAL_NAME_FRONT_MATTER_KEY} ${JSON.stringify(name)} with no absolute http or https ${ORIGINAL_FRONT_MATTER_KEY}, so it names nothing.`,
    );
  }
}

function warnAboutIgnoredWikiKeys(relativePath: string, source: string, logger: SyncLogger): void {
  const ignored = ignoredWikiKeys(source);
  if (ignored.length === 0) return;
  logger.warn(
    `${relativePath} names ${ignored.join(', ')}, which a wiki page does not read. Its URL is the wiki base and its file name, and it has no date, tags, categories or reply target. The next save drops them.`,
  );
}

function indexedRowStillCurrent(previous: Document, next: Document): boolean {
  return (
    previous.hash === next.hash &&
    previous.permalink === next.permalink &&
    !wikiLinkHtmlStale(previous, next)
  );
}

function wikiLinkHtmlStale(previous: Document, next: Document): boolean {
  return next.body.includes('[[') && previous.html !== next.html;
}

async function readSource(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
}
