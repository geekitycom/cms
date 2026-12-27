import type { Document } from '../document.ts';
import type { DocumentLookup } from '../store.ts';
import { SERVED_CLAUSE } from './clauses.ts';
import { nowKey, cachedStatement } from './database.ts';
import type { IndexDatabase, Row } from './database.ts';
import { hydrate, hydrateAll } from './documents.ts';

export const BY_PERMALINK_SQL =
  'SELECT * FROM documents WHERE permalink = ? ORDER BY trashed, path DESC LIMIT 1';

const BY_ADDRESS_SQL = `
  SELECT * FROM documents WHERE path IN (
    SELECT path FROM documents WHERE permalink = :url
    UNION
    SELECT path FROM document_redirects WHERE url = :url
    UNION
    SELECT path FROM document_aliases WHERE url = :url
  )
`;

export const BY_FORMER_PERMALINK_SQL = `
  SELECT documents.* FROM documents
  JOIN (
    SELECT path, url FROM document_redirects
    UNION ALL
    SELECT path, url FROM document_aliases
  ) AS former ON former.path = documents.path
  WHERE former.url = ?
    AND ${SERVED_CLAUSE}
  ORDER BY documents.updated DESC, documents.path DESC
  LIMIT 1
`;

const BY_STORED_OBJECT_ID_SQL = `SELECT * FROM documents WHERE json_extract(activitypub, '$.id') = ? ORDER BY trashed LIMIT 1`;

const BY_SLUG_SQL = `SELECT * FROM documents WHERE slug = ? ORDER BY date_sort DESC, path DESC`;

export function documentsByAddress(index: IndexDatabase, permalink: string): Document[] {
  return hydrateAll(index, cachedStatement(index, BY_ADDRESS_SQL).all({ url: permalink }) as Row[]);
}

export function documentLookup(index: IndexDatabase): DocumentLookup {
  const one = (sql: string, ...params: string[]) =>
    hydrate(index, cachedStatement(index, sql).get(...params) as Row | undefined);
  return {
    getByPath: (contentPath) => one('SELECT * FROM documents WHERE path = ?', contentPath),
    getByPermalink: (permalink) => one(BY_PERMALINK_SQL, permalink),
    listByAddress: (permalink) => documentsByAddress(index, permalink),
    // Another process that shares the file can index a document at the address.
    isDeletedForGood: (permalink) =>
      index.deletedForGood.has(permalink) && documentsByAddress(index, permalink).length === 0,
    getByStoredObjectId: (objectId) =>
      objectId === '' ? undefined : one(BY_STORED_OBJECT_ID_SQL, objectId),
    getByFormerPermalink: (permalink) => one(BY_FORMER_PERMALINK_SQL, permalink, nowKey(index)),
    getBySlug: (slug) => one(`${BY_SLUG_SQL} LIMIT 1`, slug),
    listBySlug: (slug) => hydrateAll(index, cachedStatement(index, BY_SLUG_SQL).all(slug) as Row[]),
  };
}
