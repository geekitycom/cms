import { escapeXml, rfc822 } from './feed-xml.ts';
import { oneLine } from './markdown-page.ts';

/** Where a Markdown browser looks for a site's table of contents. */
export const TOC_OPML_PATH = '/.well-known/toc.opml';

export const TOC_OPML_TYPE = 'text/x-opml; charset=utf-8';

/** One document the table of contents links. */
export interface TocEntry {
  readonly title: string;
  /** The absolute URL of its Markdown. */
  readonly url: string;
  /** A post's calendar day, `YYYY-MM-DD`. */
  readonly day?: string | undefined;
}

/** What the table of contents says. */
export interface TocIndex {
  readonly title: string;
  readonly locale: string;
  readonly changedAt: Date | undefined;
  /** Home, then the pages and wiki pages, each a line of its own. */
  readonly pages: readonly TocEntry[];
  /** Newest first. */
  readonly posts: readonly TocEntry[];
}

/**
 * The site's outline as OPML 2.0, in the shape BonBon reads: a line for each
 * page, then years holding months holding posts. Pages stay out of any group,
 * because BonBon's calendar takes a top-level group for a year.
 */
export function tocOpml(index: TocIndex): string {
  const undated = index.posts.filter((post) => post.day === undefined);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    `    <title>${escapeXml(oneLine(index.title))}</title>`,
    ...(index.changedAt === undefined
      ? []
      : [`    <dateModified>${rfc822(index.changedAt)}</dateModified>`]),
    '    <docs>http://opml.org/spec2.opml</docs>',
    '  </head>',
    '  <body>',
    ...index.pages.map((entry) => leaf(entry, '    ')),
    ...yearLines(index.posts, index.locale),
    ...undated.map((entry) => leaf(entry, '    ')),
    '  </body>',
    '</opml>',
    '',
  ].join('\n');
}

function yearLines(posts: readonly TocEntry[], locale: string): string[] {
  const monthName = new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return [...groupBy(posts, 4)].flatMap(([year, ofYear]) => [
    open('    ', { text: year, type: 'calendarYear', name: year }),
    ...[...groupBy(ofYear, 7)].flatMap(([month, ofMonth]) => [
      open('      ', {
        text: monthName.format(new Date(`${month}-01T00:00:00Z`)),
        type: 'calendarMonth',
        name: month.slice(5),
      }),
      ...ofMonth.map((entry) => leaf(entry, '        ')),
      '      </outline>',
    ]),
    '    </outline>',
  ]);
}

/** Dated entries by the first `length` characters of their day, in order. */
function groupBy(entries: readonly TocEntry[], length: number): Map<string, TocEntry[]> {
  const groups = new Map<string, TocEntry[]>();
  for (const entry of entries) {
    if (entry.day === undefined) continue;
    const key = entry.day.slice(0, length);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [entry]);
    else group.push(entry);
  }
  return groups;
}

function leaf(entry: TocEntry, indent: string): string {
  const written = attributes({
    text: oneLine(entry.title),
    type: 'link',
    ...(entry.day === undefined ? {} : { name: entry.day.slice(8) }),
    url: entry.url,
  });
  return `${indent}<outline${written}/>`;
}

function open(indent: string, values: Record<string, string>): string {
  return `${indent}<outline${attributes(values)}>`;
}

function attributes(values: Record<string, string>): string {
  return Object.entries(values)
    .map(([name, value]) => ` ${name}="${escapeXml(value)}"`)
    .join('');
}
