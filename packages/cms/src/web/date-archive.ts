import { calendarDayIn, toUtcInstant } from '../content/time.ts';
import type { DateRange } from '../content/store.ts';

/** A year, or one month of it: `2026` or `2026` and `12`, as a URL spells them. */
export interface Period {
  readonly year: string;
  readonly month?: string | undefined;
}

/** `/2026/` or `/2026/12/`. */
export function periodHref({ year, month }: Period): string {
  return month === undefined ? `/${year}/` : `/${year}/${month}/`;
}

/** A period's name in a locale: `2026`, or `December 2026`. */
export function periodLabel({ year, month }: Period, locale: string): string {
  if (month === undefined) return year;
  return new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${year}-${month}-01T00:00:00Z`));
}

/** The instants a period spans in a zone, or `undefined` past the last year a date can name. */
export function periodRange({ year, month }: Period, timezone: string): DateRange | undefined {
  const next =
    month === undefined || month === '12'
      ? `${String(Number(year) + 1).padStart(4, '0')}-01-01`
      : `${year}-${String(Number(month) + 1).padStart(2, '0')}-01`;
  const from = toUtcInstant(`${year}-${month ?? '01'}-01`, timezone);
  const until = toUtcInstant(next, timezone);
  return from === undefined || until === undefined ? undefined : { from, until };
}

/** A path's leading segments as a period, and what is left of them. */
export function parsePeriod(
  segments: readonly string[],
): { period: Period; rest: readonly string[] } | undefined {
  const [year, month] = segments;
  if (year === undefined || !/^\d{4}$/.test(year)) return undefined;
  if (month !== undefined && /^(0[1-9]|1[0-2])$/.test(month)) {
    return { period: { year, month }, rest: segments.slice(2) };
  }
  return { period: { year }, rest: segments.slice(1) };
}

/** The years and months some dates fall in, in the order of the dates, each year before its months. */
export function periodsOf(dates: readonly (string | undefined)[], timezone: string): Period[] {
  const periods = new Map<string, Period>();
  for (const date of dates) {
    const day = date === undefined ? undefined : calendarDayIn(date, timezone);
    if (day === undefined) continue;
    const [year = '', month = ''] = day.split('-');
    for (const period of [{ year }, { year, month }]) {
      const href = periodHref(period);
      if (!periods.has(href)) periods.set(href, period);
    }
  }
  return [...periods.values()];
}
