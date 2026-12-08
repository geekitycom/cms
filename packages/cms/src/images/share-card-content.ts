import type { ShareCardKicker, ShareCardWords } from './share-card.ts';
import {
  CITATION_VERBS,
  citationsOf,
  citedPageIn,
  citedPageName,
  citeOf,
} from '../content/citation.ts';
import type { Citation } from '../content/citation.ts';
import type { Document } from '../content/document.ts';
import { feedExcerpt } from '../content/excerpt.ts';
import { imagesIn, uploadPath } from '../content/image-tags.ts';
import { photosOf } from '../content/photo.ts';
import { postLabel, postTypeOf, showsTitle } from '../content/post-type.ts';
import { REVIEW_KIND_WORDS, reviewOf } from '../content/review.ts';
import type { Review } from '../content/review.ts';
import { htmlToText } from '../content/search.ts';
import { UPLOAD_ASSET_PREFIX } from '../content/uploads.ts';

/** The parts of a post its share card is chosen from. */
export type ShareCardPost = Pick<
  Document,
  'title' | 'html' | 'description' | 'inReplyTo' | 'extra'
>;

/**
 * What a post's share card says and which picture it shows. The picture is a
 * site path under `/uploads/`, decoded to the file's name on disk, for the
 * caller to read; the card's site and colours are the caller's too.
 */
export interface ShareCardContent {
  readonly kicker?: ShareCardKicker;
  readonly words: ShareCardWords;
  readonly picture?: string;
}

/** How many words of a post's opening a card aims for when it quotes them. */
export const CARD_SENTENCE_WORDS = 30;

/** The most words whole sentences may run to before the card cuts at a word instead. */
const CARD_SENTENCE_WORDS_MOST = 40;

/**
 * The card a post is shared with: a review names its kind and stars over the
 * item; a repost, like or bookmark names its verb; a post with a title shows
 * it; anything else shows its first sentences, as a note does.
 */
export function shareCardContent(post: ShareCardPost): ShareCardContent {
  const picture = pictureOf(post);
  return { ...cardWords(post), ...(picture === undefined ? {} : { picture }) };
}

function cardWords(post: ShareCardPost): Pick<ShareCardContent, 'kicker' | 'words'> {
  const type = postTypeOf(post);
  const review = reviewOf(post.extra);
  if (type === 'review' && review !== undefined) return reviewWords(post, review);
  if (type === 'repost' || type === 'like' || type === 'bookmark') {
    const citation = citationsOf(post.extra).find(({ property }) => property === `${type}-of`);
    if (citation !== undefined) return citationWords(post, citation);
  }
  if (showsTitle(post)) return { words: titled(post.title, feedExcerpt(post)) };
  return { words: { kind: 'note', text: openingSentences(post) || postLabel(post) } };
}

function reviewWords(
  post: ShareCardPost,
  { item, rating }: Review,
): Pick<ShareCardContent, 'kicker' | 'words'> {
  const kind = item.kind === 'other' ? 'Review' : `${REVIEW_KIND_WORDS[item.kind].label} review`;
  return {
    kicker: rating === undefined ? { label: kind } : { label: kind, rating },
    words: titled(item.name, openingSentences(post)),
  };
}

function citationWords(
  post: ShareCardPost,
  citation: Citation,
): Pick<ShareCardContent, 'kicker' | 'words'> {
  const kicker = { label: CITATION_VERBS[citation.property] };
  if (showsTitle(post)) return { kicker, words: titled(post.title, feedExcerpt(post)) };
  if (citation.name !== undefined) {
    const text = feedExcerpt(post) || firstSentences(citation.text ?? '');
    return { kicker, words: titled(citation.name, text) };
  }
  const text = openingSentences(post);
  if (text !== '') return { kicker, words: { kind: 'note', text } };
  const context = citedPageIn(post, citation.url);
  const author = context?.author?.name;
  const name = citedPageName(citation.url, context);
  return { kicker, words: titled(author === undefined ? name : `${name} by ${author}`, '') };
}

function titled(title: string, text: string): ShareCardWords {
  return text === '' ? { kind: 'titled', title } : { kind: 'titled', title, text };
}

/** The first sentences of a post's body, else of its description. */
function openingSentences(post: ShareCardPost): string {
  return firstSentences(htmlToText(post.html)) || firstSentences(post.description ?? '');
}

/**
 * The opening of some text, cut at a sentence end once it holds about
 * {@link CARD_SENTENCE_WORDS} words, so a card quotes whole sentences. A first
 * sentence too long for that is cut at a word, with an ellipsis.
 */
function firstSentences(text: string): string {
  const plain = text.replace(/\s+/g, ' ').trim();
  if (plain === '') return '';

  const kept: string[] = [];
  let count = 0;
  for (const sentence of plain.split(/(?<=[.!?…]["'”’)\]]*) /u)) {
    const length = sentence.split(' ').length;
    if (count + length > CARD_SENTENCE_WORDS_MOST) break;
    kept.push(sentence);
    count += length;
    if (count >= CARD_SENTENCE_WORDS) break;
  }
  if (kept.length > 0) return kept.join(' ');

  const words = plain.split(' ').slice(0, CARD_SENTENCE_WORDS).join(' ');
  return `${words.replace(/[\s,;:.–—-]+$/u, '')}…`;
}

/**
 * The first picture on the site among, in order, the post's photos, the
 * reviewed item's photo, the pictures of the pages it cites, and the images in
 * its body. A picture elsewhere on the web is passed over: the card is drawn
 * from files the site already keeps.
 */
function pictureOf(post: ShareCardPost): string | undefined {
  const cites = [...citationsOf(post.extra), citeOf(post.inReplyTo)];
  const sources = [
    ...photosOf(post.extra).map((photo) => photo.url),
    reviewOf(post.extra)?.item.photo?.url,
    ...cites.map((cite) => cite?.photo?.url),
    ...imagesIn(post.html).map((image) => image.src),
  ];
  for (const source of sources) {
    const path = source === undefined ? undefined : uploadPath(source);
    if (path !== undefined) return `${UPLOAD_ASSET_PREFIX}${path}`;
  }
  return undefined;
}
