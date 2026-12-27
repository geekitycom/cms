/** `value` with every trailing slash removed, so `https://h/v1//` and `https://h/v1` agree. */
export function withoutTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

/** `value` ending in exactly one slash, ready to resolve a relative path against. */
export function withTrailingSlash(value: string): string {
  return `${withoutTrailingSlash(value)}/`;
}

/** `/blog`, or `''` for a site at the root of its host. */
export function basePathOf(baseUrl: string): string {
  return withoutTrailingSlash(new URL(withTrailingSlash(baseUrl)).pathname);
}

export function withBasePath(pathname: string, baseUrl: string): string {
  return pathname.startsWith('/') ? `${basePathOf(baseUrl)}${pathname}` : pathname;
}

/**
 * A base URL carrying a path — a site served from a subdirectory — puts that
 * path in front of a root-relative one; `new URL('/x', 'https://h/blog/')`
 * would drop `/blog`.
 */
export function absoluteUrl(pathname: string, baseUrl: string): string {
  const resolved = withBasePath(pathname, baseUrl);
  return URL.parse(resolved, withTrailingSlash(baseUrl))?.toString() ?? pathname;
}

/**
 * A URL path percent-decoded, because permalinks are stored decoded. A path
 * whose escapes are malformed comes back as it was, which names nothing.
 */
export function decodedPath(pathname: string): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

/** A decoded path with each segment percent-encoded, so `#`, `?`, `%` and spaces name the file rather than end the path. */
export function encodePath(pathname: string): string {
  return pathname
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/**
 * A decoded relative path, or `undefined` when a segment is empty, `.` or `..`
 * or it holds a NUL, so each file has one spelling and no path resolves
 * somewhere its text does not say.
 */
export function plainRelativePath(decoded: string): string | undefined {
  if (decoded.includes('\0')) return undefined;
  const plain = decoded.split('/').every((segment) => !['', '.', '..'].includes(segment));
  return plain ? decoded : undefined;
}

/** A relative URL path decoded segment by segment, then held to {@link plainRelativePath}. */
export function decodedRelativePath(encoded: string): string | undefined {
  try {
    return plainRelativePath(encoded.split('/').map(decodeURIComponent).join('/'));
  } catch {
    return undefined;
  }
}

/**
 * Whether a URL is on the site at `site`, by either of http and https and with
 * or without `www.` in front of the host: an old link or an imported post
 * names the site the way it was spelled then.
 */
export function isOnSite(url: URL, site: URL): boolean {
  return url.port === site.port && bareHost(url.hostname) === bareHost(site.hostname);
}

export function bareHost(hostname: string): string {
  return hostname.startsWith('www.') ? hostname.slice(4) : hostname;
}
