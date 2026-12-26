import type { CitedPageReader } from '../content/citation.ts';
import type { Document } from '../content/document.ts';
import { postLabel } from '../content/post-type.ts';
import type { CatalogReader, DocumentLookup, IndexClock } from '../content/store.ts';
import type { ObjectIdRecord } from '../federation/object-ids.ts';
import type { PostEngagement } from '../plugin.ts';
import type { AdminStore } from '../store/admin-store.ts';
import { documentEditorPath, POST_SCREENS } from './documents.ts';
import { localPosts } from './federation.ts';

type Kind = 'likes' | 'boosts' | 'replies' | 'webmentions' | 'comments';

const INBOX_KINDS = { like: 'likes', boost: 'boosts', reply: 'replies' } as const;

export interface EngagementSources {
  readonly store: DocumentLookup & CatalogReader & IndexClock;
  readonly admin: Pick<
    AdminStore,
    'countInteractionsSince' | 'countApprovedCommentsExceptImportedFediverseSince'
  >;
  readonly baseUrl: string;
  readonly objectIds: ObjectIdRecord;
  readonly cited: CitedPageReader;
  readonly threadOf: (url: string) => Document | undefined;
}

export function postEngagement(sources: EngagementSources, since: string): PostEngagement[] {
  const { store, admin, cited } = sources;
  const posts = new Map<string, PostEngagement>();

  const add = (document: Document, kind: Kind, count: number): void => {
    const known = posts.get(document.permalink) ?? {
      slug: document.slug,
      title: postLabel(document, cited),
      path: document.permalink,
      editUrl: documentEditorPath(POST_SCREENS, document),
      likes: 0,
      boosts: 0,
      replies: 0,
      webmentions: 0,
      comments: 0,
      total: 0,
    };
    posts.set(document.permalink, {
      ...known,
      [kind]: known[kind] + count,
      total: known.total + count,
    });
  };

  const post = localPosts(store, sources.baseUrl, sources.objectIds, cited, sources.threadOf);
  for (const { kind, about, count } of admin.countInteractionsSince(since)) {
    const found = post(about);
    const document = found === null ? undefined : store.getByPermalink(found.permalink);
    if (document !== undefined) add(document, INBOX_KINDS[kind], count);
  }
  for (const {
    permalink,
    source,
    count,
  } of admin.countApprovedCommentsExceptImportedFediverseSince(since)) {
    const document = store.getByPermalink(permalink);
    if (document?.type !== 'post') continue;
    add(document, source === 'webmention' ? 'webmentions' : 'comments', count);
  }

  return [...posts.values()].toSorted(
    (a, b) => b.total - a.total || a.title.localeCompare(b.title),
  );
}
