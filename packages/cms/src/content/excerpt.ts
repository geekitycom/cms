import { decodeEntities } from '../util/html.ts';
import { citedHost, citeOf } from './citation.ts';
import type { Document } from './document.ts';

/**
 * How many words of the rendered text an excerpt keeps when a post carries no
 * `description`. WordPress's own excerpt length, so a migrated site's feed
 * reads the same.
 */
export const EXCERPT_WORDS = 55;

/**
 * The plain-text summary a feed carries for a post.
 *
 * The `description` front matter when the post has one — it is what the author
 * wrote for exactly this — and otherwise the first paragraph of the rendered
 * body, stripped to text and cut where WordPress cuts an excerpt. Never the
 * whole post: the content element is where the whole post goes, and a reader
 * that shows both should have something to choose between.
 */
export function feedExcerpt(document: Pick<Document, 'description' | 'html'>): string {
  if (document.description !== undefined) return document.description;
  return excerptFromHtml(document.html);
}

/**
 * The first paragraph of some HTML that has words in it, as plain text, cut
 * where WordPress cuts an excerpt. What a post falls back to when it carries
 * no `description`, and what a comment — which never carries one — always
 * uses. A paragraph holding only a picture is passed over, and so is anything
 * before the first paragraph, such as a code block. HTML with no paragraph
 * gives the start of all its text.
 */
export function excerptFromHtml(html: string): string {
  let found = false;
  for (const paragraph of paragraphsOf(html)) {
    found = true;
    const text = plainText(paragraph);
    if (text !== '') return cutWords(text);
  }
  return found ? '' : cutWords(plainText(html));
}

/** The markup inside each paragraph, read in one pass: a post or a remote reply can be long. */
function* paragraphsOf(html: string): Generator<string> {
  const opening = /<p(?=[\s/>])/gi;
  const closing = /<\/p>/gi;
  while (opening.exec(html) !== null) {
    const tagEnd = html.indexOf('>', opening.lastIndex);
    if (tagEnd === -1) return;
    closing.lastIndex = tagEnd + 1;
    const end = closing.exec(html);
    yield html.slice(tagEnd + 1, end?.index);
    if (end === null) return;
    opening.lastIndex = closing.lastIndex;
  }
}

export function repostExcerpt(extra: Readonly<Record<string, unknown>>): string {
  const cite = citeOf(extra['repost-of']);
  if (cite === undefined) return '';
  const author = cite.author?.name;
  const name = cite.name ?? (author === undefined ? `a page on ${citedHost(cite.url)}` : 'a post');
  const heading = `Reposted: ${name}${author === undefined ? '' : ` by ${author}`}.`;
  const text = cutWords((cite.text ?? '').replace(/\s+/g, ' ').trim());
  return text === '' ? heading : `${heading} ${text}`;
}

function plainText(html: string): string {
  // Tags are dropped rather than replaced by a space: the markup inside a
  // paragraph is inline, and "now</span>," is one word followed by a comma.
  // What separates the words is the whitespace the renderer already put
  // between its block tags, which the collapse below turns into single spaces.
  return decodeEntities(html.replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

function cutWords(text: string): string {
  const words = text.split(' ');
  return words.length <= EXCERPT_WORDS ? text : `${words.slice(0, EXCERPT_WORDS).join(' ')} …`;
}
