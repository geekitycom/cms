import type { MiddlewareHandler } from 'hono';

/** The methods a cross-origin reader may use on anything the site shares. */
const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD']);

/**
 * The request headers a reader may add. `If-None-Match` is the one that
 * matters: SocialSpec's example requests send it, and a browser asks first
 * before sending it to another origin.
 */
export const CORS_ALLOWED_HEADERS = 'Accept, Accept-Language, If-Modified-Since, If-None-Match';

/** The response headers a reader's script may see beyond the safelisted few. */
export const CORS_EXPOSED_HEADERS = 'ETag, Last-Modified, Link';

/** How long a browser may reuse a preflight answer, in seconds. */
const PREFLIGHT_MAX_AGE = '86400';

/**
 * Cross-origin reads of what the site shares with any origin.
 *
 * A preflight for a GET or HEAD is answered on every path. It only permits
 * the request to be sent: whether a script may read the answer is still
 * decided by the answer's own `Access-Control-Allow-Origin`, which only the
 * public files and feeds carry. A preflight for any other method falls
 * through to whatever answers that path.
 *
 * On the way out, an answer open to any origin also exposes its validators
 * and its `Link` header, so a reader can revalidate it and find its hub.
 */
export const crossOriginReads: MiddlewareHandler = async (c, next) => {
  const requested = c.req.header('access-control-request-method');
  if (c.req.method === 'OPTIONS' && requested !== undefined) {
    if (READ_METHODS.has(requested.toUpperCase())) {
      return new Response(null, {
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, HEAD',
          'access-control-allow-headers': CORS_ALLOWED_HEADERS,
          'access-control-max-age': PREFLIGHT_MAX_AGE,
        },
      });
    }
  }
  await next();
  const { headers } = c.res;
  if (
    headers.get('access-control-allow-origin') !== '*' ||
    headers.has('access-control-expose-headers')
  ) {
    return;
  }
  // `Response.redirect` and `fetch` hand back headers that cannot be changed.
  c.res = new Response(c.res.body, c.res);
  c.res.headers.set('access-control-expose-headers', CORS_EXPOSED_HEADERS);
};
