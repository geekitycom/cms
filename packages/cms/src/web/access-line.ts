/**
 * Marks a request whose access line is written by whatever handed it to the
 * app, such as the Gemini listener, so the HTTP access log leaves it out.
 */
export const LOGGED_ELSEWHERE = Symbol('logged elsewhere');

export function loggedElsewhere(env: unknown): boolean {
  return typeof env === 'object' && env !== null && LOGGED_ELSEWHERE in env;
}

export function accessLine(
  method: string,
  target: string,
  status: number,
  started: number,
  address: string | undefined,
): string {
  const elapsed = (performance.now() - started).toFixed(1);
  const line = `${method} ${target} ${String(status)} ${elapsed}ms`;
  return address === undefined ? line : `${line} ${address}`;
}
