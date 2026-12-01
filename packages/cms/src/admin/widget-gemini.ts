import type { PluginBlock } from '../plugin.ts';
import type { GeminiTraffic, GeminiTransport } from '../store/admin-store.ts';
import { daysEndingToday } from './widgets.ts';
import type { CoreWidget } from './widgets.ts';

const TOP_GEMINI_PATHS = 5;

const SERIES: readonly { transport: GeminiTransport; name: string }[] = [
  { transport: 'gemini', name: 'gemini:// requests' },
  { transport: 'http', name: '.gmi over HTTP' },
];

const TURNED_OFF =
  'Gemini is turned off, so the site answers no gemini:// requests. Turn it on with Serve over Gemini on Settings > Reading.';

function hitsBy(rows: readonly GeminiTraffic[], keyOf: (row: GeminiTraffic) => string) {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(keyOf(row), (totals.get(keyOf(row)) ?? 0) + row.hits);
  return totals;
}

function trafficBlocks(
  rows: readonly GeminiTraffic[],
  days: readonly string[],
  period: number,
): PluginBlock[] {
  const previousDays = days.slice(0, period);
  const shownDays = days.slice(period);
  const firstShown = shownDays[0] ?? '';
  const shown = rows.filter((row) => row.day >= firstShown);
  if (shown.length === 0) {
    return [{ paragraph: ['No Gemini requests were recorded in this period.'] }];
  }

  const perDay = hitsBy(rows, (row) => `${row.transport} ${row.day}`);
  const valuesOf = (transport: GeminiTransport, over: readonly string[]): number[] =>
    over.map((day) => perDay.get(`${transport} ${day}`) ?? 0);
  const total = (values: readonly number[]): number => values.reduce((sum, n) => sum + n, 0);
  const paths = [...hitsBy(shown, (row) => row.path)]
    .sort(([a, aHits], [b, bHits]) => bHits - aHits || a.localeCompare(b))
    .slice(0, TOP_GEMINI_PATHS);

  return [
    {
      stats: SERIES.map(({ transport, name }) => ({
        label: name,
        value: total(valuesOf(transport, shownDays)),
        previous: total(valuesOf(transport, previousDays)),
      })),
    },
    {
      timeSeries: {
        caption: 'Gemtext pages served per day',
        days: shownDays,
        series: SERIES.map(({ transport, name }) => ({
          name,
          values: valuesOf(transport, shownDays),
        })),
      },
    },
    {
      ranked: {
        caption: `The most requested gemtext pages over ${String(period)} days`,
        items: paths.map(([path, hits]) => ({ label: path, value: hits })),
      },
    },
  ];
}

/**
 * The gemtext pages the site served, which the page-view tracker cannot
 * count: a Gemini client runs no JavaScript.
 */
export const GEMINI_WIDGET: CoreWidget = {
  id: 'gemini-traffic',
  title: 'Gemini traffic',
  width: 'half',
  refreshSeconds: 300,
  load(vars, period) {
    const days = daysEndingToday(vars, 2 * period);
    const rows = vars.admin.listGeminiTraffic(days[0] ?? '', days.at(-1) ?? '');
    const blocks = trafficBlocks(rows, days, period);
    return vars.siteAtRequestStart.gemini ? blocks : [{ paragraph: [TURNED_OFF] }, ...blocks];
  },
};
