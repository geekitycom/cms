import type { Context } from 'hono';

/** Set a header on the response a handler gave, copying it first when its headers are immutable, as a response passed through from `fetch` has. */
export function setResponseHeader(c: Context, name: string, value: string): void {
  try {
    c.res.headers.set(name, value);
  } catch {
    c.res = new Response(c.res.body, c.res);
    c.res.headers.set(name, value);
  }
}
