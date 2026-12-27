import type { MiddlewareHandler } from 'hono';

import { withBasePath } from '../util/url.ts';
import type { GeekityEnv } from './env.ts';

/** What `X-Redirect-By` says on every redirect the CMS sends. */
export const REDIRECT_BY = 'Geekity CMS';

/**
 * Stamp `X-Redirect-By` on every redirect the CMS answers with, whichever part
 * of it sent one, so somebody tracing a chain of redirects through a proxy can
 * tell this layer's from the others'.
 */
export const redirectBy: MiddlewareHandler<GeekityEnv> = async (c, next) => {
  await next();
  if (c.res.status >= 300 && c.res.status < 400 && c.res.headers.has('Location')) {
    c.res.headers.set('X-Redirect-By', REDIRECT_BY);
  }
};

/**
 * Put the base path in front of every redirect to a path on this site. A
 * handler names a target the way it reads a request, without the base path a
 * reverse proxy has taken off.
 */
export const redirectsUnderBasePath: MiddlewareHandler<GeekityEnv> = async (c, next) => {
  await next();
  if (c.res.status < 300 || c.res.status >= 400) return;
  const location = c.res.headers.get('Location');
  if (location === null || location.startsWith('//')) return;
  const target = withBasePath(location, c.var.config.baseUrl);
  if (target !== location) c.res.headers.set('Location', target);
};
