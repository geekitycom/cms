import type { MiddlewareHandler } from 'hono';

import { calendarDayIn } from '../content/time.ts';
import type { GeminiTransport } from '../store/admin-store.ts';
import { messageOf } from '../util/errors.ts';
import { LOGGED_ELSEWHERE } from './access-line.ts';
import type { GeekityEnv } from './env.ts';

const VIA_GEMINI = Symbol('via gemini');

/**
 * The env the Gemini listener hands every request to the app with: the
 * listener writes its own access line, and its requests count as `gemini`.
 */
export const GEMINI_LISTENER_ENV: Readonly<Record<symbol, true>> = Object.freeze({
  [LOGGED_ELSEWHERE]: true,
  [VIA_GEMINI]: true,
});

function transportOf(env: unknown): GeminiTransport {
  return typeof env === 'object' && env !== null && VIA_GEMINI in env ? 'gemini' : 'http';
}

/** `/notes/index.gmi` is `/notes/`, so a page counts as one whichever way it was asked for. */
function countedPath(pathname: string): string {
  return pathname.endsWith('/index.gmi') ? pathname.slice(0, -'index.gmi'.length) : pathname;
}

/**
 * Counts every gemtext page the site serves, per day, path and transport.
 *
 * Gemini clients run no JavaScript, so no tracker in a theme ever sees them.
 * Only a GET answered 200 with `text/gemini` counts: the listener tries
 * `index.gmi` before the path it was asked for, and only a 2xx reaches the
 * client as a page. The client's address and the query string are never read.
 */
export const geminiTraffic: MiddlewareHandler<GeekityEnv> = async (c, next) => {
  await next();
  if (c.req.method !== 'GET' || c.res.status !== 200) return;
  if (c.res.headers.get('content-type')?.startsWith('text/gemini') !== true) return;
  try {
    const day = calendarDayIn(c.var.config.now(), c.var.siteAtRequestStart.timezone);
    if (day === undefined) throw new Error('The clock does not read as a date.');
    c.var.admin.recordGeminiHit({
      day,
      transport: transportOf(c.env),
      path: countedPath(c.req.path),
    });
  } catch (error) {
    console.warn(`A Gemini request was not counted: ${messageOf(error)}`);
  }
};
