/**
 * Posts are dated and syndicated; pages are standing content; wiki pages are
 * linked notes whose URL is the wiki base and their file name.
 */
export type DocumentType = 'post' | 'page' | 'wiki';

export const DOCUMENT_TYPES: readonly DocumentType[] = ['post', 'page', 'wiki'];

export function isDocumentType(value: unknown): value is DocumentType {
  return DOCUMENT_TYPES.includes(value as DocumentType);
}

/**
 * Everything about how a post federates, whether its author wrote it or the
 * CMS wrote it back after a delivery. Eleventy ignores the whole block, which
 * is right: a theme has no business branching on the wire format.
 */
export interface ActivityPubMetadata {
  /** The ActivityStreams object id, kept when a post brought one with it. */
  id?: string | undefined;
  /** When the object was first delivered, ISO 8601. The only key the CMS writes. */
  published?: string | undefined;
  /**
   * The author's choice of ActivityStreams object type, over the one Post Type
   * Discovery derives. Kept verbatim, recognised or not: federation decides
   * what it means, and a save never rewrites what an author wrote.
   */
  type?: string | undefined;
}

/**
 * A citing key (`in-reply-to`, `like-of`, `repost-of`, `bookmark-of`) as the
 * file holds it: the bare URL, or a map of the cited page with the URL under
 * `url`. `citeOf` in citation.ts is its typed reading.
 */
export type CitationValue = string | Readonly<Record<string, unknown>>;

/**
 * One Markdown file, parsed.
 *
 * The file on disk is the source of truth; a Document is what the rest of the
 * CMS reads. Every front-matter key the CMS does not model survives in
 * {@link Document.extra}, so hand-added data is not lost by an admin save.
 *
 * Optional fields are absent rather than `undefined`, so two Documents parsed
 * from equivalent files compare equal.
 */
export interface Document {
  /** Whether the file lives under `posts/`, `pages/` or `wiki/`. */
  type: DocumentType;
  /** Path relative to the content directory, with `/` separators. */
  path: string;
  /** Last segment of the permalink; the handle the admin UI edits. */
  slug: string;
  /** Output URL, always explicit so Eleventy and the CMS agree. Ends in `/`. */
  permalink: string;
  /**
   * The URLs this document used to live at, from the `redirect_from` front
   * matter key (the name Jekyll's plugin gave the same list). Each one answers
   * with a permanent redirect to {@link Document.permalink} while nothing else
   * lives there. Written by the editor when a published document moves, so the
   * record survives the index. Absent when there are none.
   */
  redirectFrom?: string[] | undefined;
  /** Display title. */
  title: string;
  /** Publish date, ISO 8601 with offset. Required for posts. */
  date?: string | undefined;
  /** Last modified date, ISO 8601. Written on every admin save. */
  updated?: string | undefined;
  /** Taxonomy. The `post` tag comes from `posts.json`, not from the file. */
  tags: string[];
  /**
   * The second taxonomy: what the document is filed under, as WordPress files
   * a post under a category. Eleventy reads it as an ordinary data key.
   */
  categories: string[];
  /** `true` hides the document from the public site and the feeds. */
  draft: boolean;
  /** Meta description and excerpt fallback. */
  description?: string | undefined;
  /** User login, resolved to a display name at render time. */
  author?: string | undefined;
  /**
   * The post this one answers, from the mf2 `in-reply-to` front matter key:
   * its URL, or a map of the page with the URL under `url`, kept verbatim.
   * Only a valid URL makes it a reply; see `replyTarget`.
   */
  inReplyTo?: CitationValue | undefined;
  /** Federation identity, present once the document has been delivered. */
  activitypub?: ActivityPubMetadata | undefined;
  /** Front-matter keys the CMS does not model, preserved verbatim. */
  extra: Record<string, unknown>;
  /** Markdown body, without the front matter, trimmed. */
  body: string;
  /** {@link Document.body} rendered to HTML. */
  html: string;
  /**
   * SHA-256 of the document's canonical file text (what
   * `serializeDocument` would write). Two files that differ only in
   * formatting hash the same, so a rewrite that changes nothing is a no-op.
   */
  hash: string;
}

/** The part of a {@link Document} that a file is written from. */
export type DocumentContent = Pick<
  Document,
  | 'title'
  | 'date'
  | 'updated'
  | 'permalink'
  | 'redirectFrom'
  | 'tags'
  | 'categories'
  | 'draft'
  | 'description'
  | 'author'
  | 'inReplyTo'
  | 'activitypub'
  | 'extra'
  | 'body'
>;

/** Front-matter keys the CMS models. Everything else lands in `extra`. */
export const KNOWN_FRONT_MATTER_KEYS = [
  'title',
  'date',
  'updated',
  'permalink',
  'redirect_from',
  'tags',
  'categories',
  'draft',
  'description',
  'author',
  'in-reply-to',
  'activitypub',
] as const;
