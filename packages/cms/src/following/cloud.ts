import { messageOf } from '../util/errors.ts';
import { isPrivateHost } from '../util/public-address.ts';
import type { HostLookup } from '../util/public-address.ts';
import { readWithin, requestPublic } from '../webmention/fetch-public.ts';

/** Where an rssCloud server tells this site that a list it follows changed. */
export const RSSCLOUD_CALLBACK_PATH = '/_geekity/rsscloud';

/** How long an rssCloud server keeps a registration before it forgets it. */
export const RSSCLOUD_EXPIRY_MS = 25 * 60 * 60 * 1000;

const REGISTER_TIMEOUT_MS = 15_000;

const RESULT_MAX_BYTES = 16_384;

/** The callback a registration names, from the site's own base URL. */
export interface CloudCallback {
  readonly domain: string;
  readonly port: string;
  readonly path: string;
  readonly protocol: 'http-post' | 'https-post';
}

export type CloudAnswer = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/**
 * The callback for a site at `baseUrl`, or `undefined` when no rssCloud server
 * could reach it: not http(s), or a host only this network can see.
 */
export function cloudCallback(baseUrl: string): CloudCallback | undefined {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  if (isPrivateHost(url.hostname)) return undefined;
  const secure = url.protocol === 'https:';
  return {
    domain: url.hostname,
    port: url.port === '' ? (secure ? '443' : '80') : url.port,
    path: RSSCLOUD_CALLBACK_PATH,
    protocol: secure ? 'https-post' : 'http-post',
  };
}

/**
 * Ask the server at `pleaseNotify` to tell `callback` when `resource` changes,
 * over the rssCloud REST interface. Naming the domain makes the server confirm
 * with a challenge to the callback before it answers.
 */
export async function registerWithCloud(input: {
  readonly pleaseNotify: string;
  readonly resource: string;
  readonly callback: CloudCallback;
  readonly lookup: HostLookup;
}): Promise<CloudAnswer> {
  const { callback } = input;
  const answered = await requestPublic(input.pleaseNotify, {
    lookup: input.lookup,
    signal: AbortSignal.timeout(REGISTER_TIMEOUT_MS),
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json, text/xml;q=0.9',
    },
    body: new URLSearchParams({
      domain: callback.domain,
      port: callback.port,
      path: callback.path,
      protocol: callback.protocol,
      url1: input.resource,
    }).toString(),
  });
  if (!answered.ok) return { ok: false, reason: answered.reason };
  const { response } = answered;
  try {
    const read = await readWithin(response, RESULT_MAX_BYTES, 'truncate');
    const text = new TextDecoder().decode(read?.body ?? new Uint8Array());
    if (!response.ok) {
      return { ok: false, reason: `${input.pleaseNotify} answered ${String(response.status)}` };
    }
    return resultOf(text, input.pleaseNotify);
  } catch (thrown) {
    return { ok: false, reason: messageOf(thrown) };
  }
}

/** The server's `{ success, msg }`, as JSON or as `<notifyResult success msg/>`. */
function resultOf(text: string, server: string): CloudAnswer {
  let success: boolean | undefined;
  let message: string | undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === 'object' && parsed !== null) {
      const { success: said, msg } = parsed as Record<string, unknown>;
      if (typeof said === 'boolean') success = said;
      if (typeof msg === 'string') message = msg;
    }
  } catch {
    const tag = /<notifyResult\b([^>]*)>/i.exec(text)?.[1] ?? '';
    const said = /\bsuccess\s*=\s*"([^"]*)"/i.exec(tag)?.[1];
    if (said !== undefined) success = said.toLowerCase() === 'true';
    message = /\bmsg\s*=\s*"([^"]*)"/i.exec(tag)?.[1];
  }
  if (success === true) return { ok: true };
  if (success === false) return { ok: false, reason: message ?? `${server} refused` };
  return { ok: false, reason: `${server} gave no rssCloud result` };
}
