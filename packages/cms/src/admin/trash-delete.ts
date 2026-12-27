import type { Context, Hono } from 'hono';

import { autosaveCopies } from '../autosave/index.ts';
import { deletePostComments } from '../comments/records.ts';
import type { Document } from '../content/document.ts';
import { keptProperties } from '../content/kept-properties.ts';
import { postLocations } from '../content/locations.ts';
import { postLabel } from '../content/post-type.ts';
import { withDocumentWrites, withWholeIndex } from '../content/save.ts';
import { isTrashedPath } from '../content/store.ts';
import type { DocumentLookup } from '../content/store.ts';
import { deleteTrashedDocument, restoredPath } from '../content/trash.ts';
import type { ShownDocument } from '../content/trash.ts';
import { wasAnnounced } from '../federation/delivery-plan.ts';
import { forgetShareCard } from '../images/share-cards.ts';
import { returnPath } from '../site/admin-paths.ts';
import { messageOf } from '../util/errors.ts';
import { stringOrEmpty } from '../util/forms.ts';
import { absoluteUrl } from '../util/url.ts';
import type { GeekityEnv } from '../web/env.ts';
import { deleteTrashedPath, documentEditorPath, listingUrl, PLURAL_NOUNS } from './documents.ts';
import type { DocumentScreens, MountDocumentScreensOptions } from './documents.ts';
import { flash, flashAndRedirect } from './flash.ts';
import { ADMIN_TEMPLATES } from './templates.ts';

const ITEM_FIELD = 'item';

const TITLES_SHOWN = 10;

const PROBLEMS_SHOWN = 5;

/**
 * The form carries every document the confirmation showed, so one trashed,
 * edited or restored afterwards is not deleted.
 */
export function mountTrashDelete(
  app: Hono<GeekityEnv>,
  { kind, render }: MountDocumentScreensOptions,
): void {
  const url = deleteTrashedPath(kind);
  const trashUrl = listingUrl(kind, 'trash');

  app.get(url, (c) => {
    const returnTo = returnPath(c.req.query('return'));
    const path = c.req.query('path');
    const one = path === undefined ? undefined : c.var.store.getByPath(path);
    if (path !== undefined && (one?.type !== kind.type || !isTrashedPath(one.path))) {
      return c.notFound();
    }
    const documents =
      one === undefined ? c.var.store.listAll({ type: kind.type, trashed: true }) : [one];
    if (documents.length === 0) {
      return flashAndRedirect(c, 'notice', 'The trash is empty.', returnTo ?? trashUrl);
    }

    const titles = documents.slice(0, TITLES_SHOWN).map((document) => labelOf(c, document));
    return render(c, ADMIN_TEMPLATES.documentDelete, {
      section: kind.section,
      child: 'all',
      heading:
        one === undefined
          ? `Empty the trash: ${counted(kind, documents.length)}`
          : `Delete permanently: ${labelOf(c, one)}`,
      titles: one === undefined ? titles : [],
      moreCount: documents.length - titles.length,
      lines: whatIsLost(c, kind, documents),
      itemField: ITEM_FIELD,
      items: documents.map(itemOf),
      postUrl: url,
      returnTo,
      cancelUrl: returnTo ?? (one === undefined ? trashUrl : documentEditorPath(kind, one)),
      buttonLabel:
        one === undefined
          ? `Delete ${counted(kind, documents.length)} permanently`
          : 'Delete permanently',
    });
  });

  app.post(url, async (c) => {
    const body = await c.req.parseBody({ all: true });
    const deleted: string[] = [];
    const problems: string[] = [];
    const items = new Set([body[ITEM_FIELD]].flat());
    for (const shown of [...items].flatMap(shownDocument)) {
      const result = await withWholeIndex(c.var.config.contentDir, () => deleteOne(c, kind, shown));
      if ('deleted' in result) deleted.push(result.deleted);
      else problems.push(result.problem);
    }

    const [only] = deleted;
    if (only !== undefined) {
      const what = deleted.length === 1 ? only : counted(kind, deleted.length);
      flash(c, 'notice', `Deleted permanently: ${what}`);
    }
    if (problems.length > 0) flash(c, 'error', problemMessage(kind, problems));
    if (deleted.length + problems.length === 0) {
      flash(c, 'error', 'That form named nothing to delete.');
    }
    return c.redirect(returnPath(stringOrEmpty(body['return'])) ?? trashUrl, 303);
  });
}

function itemOf({ hash, path }: Document): string {
  return `${hash} ${path}`;
}

function shownDocument(item: unknown): ShownDocument[] {
  if (typeof item !== 'string') return [];
  const space = item.indexOf(' ');
  return space === -1 ? [] : [{ hash: item.slice(0, space), path: item.slice(space + 1) }];
}

async function deleteOne(
  c: Context<GeekityEnv>,
  kind: DocumentScreens,
  shown: ShownDocument,
): Promise<{ deleted: string } | { problem: string }> {
  const { store, config, announce } = c.var;
  const document = store.getByPath(shown.path);
  const label = document === undefined ? shown.path : labelOf(c, document);
  try {
    const { outcome } = await deleteTrashedDocument(
      { store, contentDir: config.contentDir, announce },
      kind.type,
      shown,
      (found) => forgetStoredData(c, found),
    );
    if (outcome === 'deleted') {
      if (document !== undefined) {
        await withDocumentWrites(config.contentDir, () => forgetComments(c, document));
      }
      return { deleted: label };
    }
    return {
      problem:
        outcome === 'gone'
          ? `“${label}” is no longer in the trash.`
          : `“${label}” has changed since the confirmation was shown, so it was not deleted.`,
    };
  } catch (error) {
    const reason = messageOf(error);
    return {
      problem:
        store.getByPath(shown.path) === undefined
          ? `“${label}” was deleted, but not everything stored for it: ${reason}`
          : `“${label}” is still in the trash because deleting it failed: ${reason} ` +
            'Its comments and other stored data may already be gone.',
    };
  }
}

/**
 * What is stored under an address stays while another document, live or
 * trashed, has it or used to have it.
 */
function addressesOnlyOf(store: DocumentLookup, documents: readonly Document[]): string[] {
  const paths = new Set(documents.map(({ path }) => path));
  const addresses = documents.flatMap(({ permalink, redirectFrom }) => [
    permalink,
    ...(redirectFrom ?? []),
  ]);
  return [...new Set(addresses)].filter((address) =>
    store.listByAddress(address).every(({ path }) => paths.has(path)),
  );
}

async function forgetStoredData(c: Context<GeekityEnv>, document: Document): Promise<void> {
  const { config, store, webmentions } = c.var;
  const { dataDir, baseUrl } = config;

  await forgetComments(c, document);
  for (const address of addressesOnlyOf(store, [document])) {
    await postLocations(dataDir).set(address, undefined);
    await keptProperties(dataDir).set(address, undefined);
    webmentions.forget({ slug: document.slug, source: absoluteUrl(address, baseUrl) });
    await forgetShareCard(config, address);
  }

  const autosaves = autosaveCopies(dataDir);
  autosaves.discardForEveryUser(document.path);
  const livePath = restoredPath(document.path);
  if (store.getByPath(livePath) === undefined) autosaves.discardForEveryUser(livePath);
}

/**
 * Called again once the document is out of the index, for a comment stored
 * while the rest was being deleted. None is stored after that.
 */
async function forgetComments(c: Context<GeekityEnv>, document: Document): Promise<void> {
  const { admin, config, store } = c.var;
  const { contentDir, dataDir } = config;
  for (const address of addressesOnlyOf(store, [document])) {
    await deletePostComments({ admin, contentDir, dataDir }, address);
  }
}

function whatIsLost(
  c: Context<GeekityEnv>,
  kind: DocumentScreens,
  documents: readonly Document[],
): string[] {
  const { admin, store } = c.var;
  const one = documents.length === 1;
  const lost = new Set(addressesOnlyOf(store, documents));
  const comments = [...lost].reduce(
    (sum, address) => sum + admin.listCommentsFor(address).length,
    0,
  );
  const sharing = documents.filter(({ permalink }) => !lost.has(permalink)).length;
  const sent = documents.filter(
    (document) => document.type === 'post' && wasAnnounced(document),
  ).length;

  const lines = [
    one
      ? `This ${kind.singular} cannot be restored after this.`
      : `These ${PLURAL_NOUNS[kind.type]} cannot be restored after this.`,
  ];
  if (comments > 0) {
    lines.push(
      `${String(comments)} ${comments === 1 ? 'comment or webmention is' : 'comments and webmentions are'} deleted too.`,
    );
  }
  if (sharing > 0) {
    lines.push(
      `Another document has, or used to have, the same URL as ${one ? 'this one' : `${String(sharing)} of these`}, ` +
        'so the comments and other data stored for that URL are kept.',
    );
  }
  if (sent > 0) {
    lines.push(
      `${one ? 'This post was' : `${counted(kind, sent)} ${sent === 1 ? 'was' : 'were'}`} sent to the fediverse. ` +
        'A server that still has a copy can no longer be asked to remove it.',
    );
  }
  lines.push('Uploaded files stay in the media library.');
  return lines;
}

function counted(kind: DocumentScreens, count: number): string {
  return `${String(count)} ${count === 1 ? kind.singular : PLURAL_NOUNS[kind.type]}`;
}

function problemMessage(kind: DocumentScreens, problems: readonly string[]): string {
  const shown = problems.slice(0, PROBLEMS_SHOWN).join(' ');
  const more = problems.length - PROBLEMS_SHOWN;
  if (more <= 0) return shown;
  const noun = more === 1 ? kind.singular : PLURAL_NOUNS[kind.type];
  return `${shown} ${String(more)} more ${noun} had a problem too.`;
}

function labelOf(c: Context<GeekityEnv>, document: Document): string {
  return postLabel(document, (url) => c.var.replyContexts.held(url, c.var.siteAtRequestStart));
}
