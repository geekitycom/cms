import { isElement, parseHtml } from '../util/html-tree.ts';
import type { HtmlElement, HtmlNode } from '../util/html-tree.ts';

export const MENTION_EXCERPT_CHARACTERS = 280;
export const RESPONSE_EXCERPT_CHARACTERS = 500;

const MIN_WORDS_BESIDE_LINK = 4;
const LONGEST_WORD_KEPT_WHOLE = 40;
const ONLY_HASHTAGS = /^\s*#\S+(?:\s+#\S+)*\s*$/u;
const WORDS = new Intl.Segmenter(undefined, { granularity: 'word' });

const BLOCKS: ReadonlySet<string> = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'dd',
  'div',
  'dl',
  'dt',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'td',
  'th',
  'tr',
  'ul',
]);

interface Passage {
  text: string;
  postLinkStart?: number;
  textOutsidePostLinks: string;
}

export function mentionExcerpt(
  html: string,
  linksToPost: (href: string) => boolean,
): string | undefined {
  const passages = passagesIn(parseHtml(html), linksToPost);
  const ownWords = passages.filter(
    (one) => one.postLinkStart === undefined || saysEnough(one.textOutsidePostLinks),
  );
  const linking = ownWords.find((one) => one.postLinkStart !== undefined);
  if (linking !== undefined) {
    const cut = cutAround(linking.text, linking.postLinkStart ?? 0, MENTION_EXCERPT_CHARACTERS);
    return ownWords.length === 1 ? cut : endingInEllipsis(cut);
  }
  if (ownWords.length === 0) return undefined;
  return cutAround(
    ownWords.map((one) => one.text.trim()).join(' '),
    0,
    RESPONSE_EXCERPT_CHARACTERS,
  );
}

function endingInEllipsis(text: string): string {
  return text.endsWith(' …') ? text : `${text} …`;
}

function passagesIn(root: HtmlElement, linksToPost: (href: string) => boolean): Passage[] {
  const passages: Passage[] = [];
  let current: Passage = { text: '', textOutsidePostLinks: '' };

  const finish = (): void => {
    if (/[\p{L}\p{N}]/u.test(current.text) && !ONLY_HASHTAGS.test(current.text))
      passages.push(current);
    current = { text: '', textOutsidePostLinks: '' };
  };
  const add = (written: string, linked: boolean): void => {
    const spaced = written.replace(/\s+/g, ' ');
    const text = /(^|\s)$/.test(current.text) ? spaced.trimStart() : spaced;
    if (linked && text !== '') current.postLinkStart ??= current.text.length;
    current.text += text;
    if (!linked) current.textOutsidePostLinks += spaced;
  };
  const read = (node: HtmlNode, linked: boolean): void => {
    if (!isElement(node)) {
      add(node.text, linked);
    } else if (node.name === 'br') {
      add(' ', false);
    } else if (BLOCKS.has(node.name)) {
      finish();
      if (node.name === 'blockquote') return;
      for (const child of node.children) read(child, linked);
      finish();
    } else {
      const href = node.name === 'a' ? node.attributes['href'] : undefined;
      const opensPostLink = href !== undefined && linksToPost(href);
      if (opensPostLink) current.postLinkStart ??= current.text.length;
      for (const child of node.children) read(child, linked || opensPostLink);
    }
  };

  for (const node of root.children) read(node, false);
  finish();
  return passages;
}

function saysEnough(text: string): boolean {
  let words = 0;
  for (const segment of WORDS.segment(text)) {
    if (segment.isWordLike === true) words += 1;
    if (words === MIN_WORDS_BESIDE_LINK) return true;
  }
  return false;
}

function cutAround(text: string, linkStart: number, limit: number): string {
  const whole = text.trim();
  if (whole.length <= limit) return whole;

  const half = limit / 2;
  const from = linkStart <= half ? 0 : Math.min(linkStart - half, whole.length - limit);
  const start = from === 0 ? 0 : wordStartAfter(whole, from);
  const room = start + limit;
  const end = room >= whole.length ? whole.length : wordEndBefore(whole, room, start);
  const cut = whole
    .slice(start, end)
    .replace(/\p{Surrogate}/gu, '')
    .trim();
  return `${start > 0 ? '… ' : ''}${cut}${end < whole.length ? ' …' : ''}`;
}

function wordStartAfter(text: string, at: number): number {
  const space = text.indexOf(' ', at);
  return space < 0 || space - at > LONGEST_WORD_KEPT_WHOLE ? at : space + 1;
}

function wordEndBefore(text: string, at: number, start: number): number {
  const space = text.lastIndexOf(' ', at);
  return space <= start || at - space > LONGEST_WORD_KEPT_WHOLE ? at : space;
}
