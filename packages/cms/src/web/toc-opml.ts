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
  readonly changedAt: Date | undefined;
  readonly home: TocEntry;
  /** Newest first. */
  readonly posts: readonly TocEntry[];
  /** The archive of each year and month with posts, by its path: `/2026/`, `/2026/12/`. */
  readonly periods: ReadonlyMap<string, TocEntry>;
  readonly pages: readonly TocEntry[];
  /** The wiki index and its pages, absent on a site with no wiki. */
  readonly wiki: (TocEntry & { readonly entries: readonly TocEntry[] }) | undefined;
}

/**
 * The site's outline as OPML 2.0, in the shape BonBon reads: home, a group for
 * the pages and one for the wiki, then years holding months holding posts. A
 * closed group is one line, so the pages do not push the posts down.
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
    leaf(index.home, '    '),
    ...group({ text: 'Pages' }, index.pages),
    ...(index.wiki === undefined
      ? []
      : group({ text: index.wiki.title, type: 'link', url: index.wiki.url }, index.wiki.entries)),
    ...yearLines(index),
    ...undated.map((entry) => leaf(entry, '    ')),
    '  </body>',
    '</opml>',
    '',
  ].join('\n');
}

function group(values: Record<string, string>, entries: readonly TocEntry[]): string[] {
  if (entries.length === 0) return [];
  return [open('    ', values), ...entries.map((entry) => leaf(entry, '      ')), '    </outline>'];
}

function yearLines({ posts, periods }: TocIndex): string[] {
  const period = (type: string, name: string, href: string): Record<string, string> => {
    const archive = periods.get(href);
    return {
      text: archive?.title ?? name,
      type,
      name,
      ...(archive === undefined ? {} : { url: archive.url }),
    };
  };
  return [...groupBy(posts, 4)].flatMap(([year, ofYear]) => [
    open('    ', period('calendarYear', year, `/${year}/`)),
    ...[...groupBy(ofYear, 7)].flatMap(([key, ofMonth]) => {
      const month = key.slice(5);
      return [
        open('      ', period('calendarMonth', month, `/${year}/${month}/`)),
        ...ofMonth.map((entry) => leaf(entry, '        ')),
        '      </outline>',
      ];
    }),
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
