import type {
  ChallengeAttempt,
  ChallengeVerdict,
  ChallengeWidget,
  FormChallenge,
} from '../forms/challenge.ts';
import { HCAPTCHA } from '../settings/hcaptcha.ts';
import type { HcaptchaPairStatus } from '../settings/hcaptcha.ts';
import type { ChangedBy, SettingsRegistry } from '../settings/types.ts';
import { messageOf } from '../util/errors.ts';
import { isRecord } from '../util/guards.ts';
import { isPrivateHost } from '../util/public-address.ts';
import { bareHost } from '../util/url.ts';

export const HCAPTCHA_VERIFY_URL = 'https://api.hcaptcha.com/siteverify';

export const HCAPTCHA_TIMEOUT_MS = 10_000;

/** hCaptcha documents no length for a token, so this is a generous guess. */
export const HCAPTCHA_MAX_TOKEN_LENGTH = 16_384;

/** The secret hCaptcha publishes for testing, whose answers name a made-up host. */
const TEST_SECRET = '0x0000000000000000000000000000000000000000';

/** What `hostname` holds when the site's challenge traffic is unusually high. */
const HOSTNAME_NOT_PROVIDED = 'not-provided';

/** hCaptcha's widget names this field itself; a theme cannot choose it. */
export const HCAPTCHA_RESPONSE_FIELD = 'h-captcha-response';

export const HCAPTCHA_SCRIPT_URL = 'https://js.hcaptcha.com/1/api.js';

/** hCaptcha refuses this token; the pair check reads the other codes it sends back. */
const PLACEHOLDER_TOKEN = 'geekity-pair-check';

/**
 * hCaptcha reads the token first and stops there for most mistakes, so a
 * secret that is wrong but well formed usually comes back as nothing more
 * than `invalid-input-response`. A malformed site key it does name, and the
 * others are here for the day it names them too.
 */
const PAIR_ERRORS: ReadonlySet<string> = new Set([
  'invalid-sitekey',
  'invalid-input-secret',
  'missing-input-secret',
  'sitekey-secret-mismatch',
]);

export interface VerifyHcaptchaPairOptions {
  settings: SettingsRegistry;
  at: Date;
  by: ChangedBy;
  fetch?: typeof fetch | undefined;
  timeoutMs?: number | undefined;
}

export async function verifyHcaptchaPair(
  options: VerifyHcaptchaPairOptions,
): Promise<HcaptchaPairStatus | undefined> {
  const { site_key: siteKey, secret } = await options.settings.values(HCAPTCHA);
  if (siteKey === '' || secret === '') return undefined;

  const status = await askAboutPair(siteKey, secret, options);
  await options.settings.set(
    'hcaptcha',
    new Map<string, unknown>([
      ['status', status],
      ['checked_at', options.at.toISOString()],
    ]),
    options.by,
  );
  return status;
}

async function askAboutPair(
  siteKey: string,
  secret: string,
  options: VerifyHcaptchaPairOptions,
): Promise<HcaptchaPairStatus> {
  const answer = await siteverify(
    { secret, response: PLACEHOLDER_TOKEN, sitekey: siteKey },
    options.fetch,
    options.timeoutMs,
  );
  if (answer.kind !== 'answered') return 'unchecked';
  return namesThePair(answer.codes) ? 'invalid' : 'valid';
}

export interface HcaptchaChallengeOptions {
  settings: SettingsRegistry;
  baseUrl: () => Promise<string>;
  now: () => Date;
  fetch?: typeof fetch | undefined;
  timeoutMs?: number | undefined;
  logger?: { warn(message: string): void } | undefined;
}

export function createHcaptchaChallenge(options: HcaptchaChallengeOptions): FormChallenge {
  const warn = (message: string): void => {
    (options.logger ?? console).warn(message);
  };

  async function usablePair(): Promise<UsablePair | undefined> {
    const { site_key: siteKey, secret, status } = await options.settings.values(HCAPTCHA);
    if (siteKey === '' || secret === '' || status === 'invalid') return undefined;
    return { siteKey, secret, status };
  }

  /**
   * hCaptcha does not name a wrong secret in a check of the pair, so what it
   * says about a visitor's token is kept for the admin. The settings are read
   * again because the pair can be replaced while hCaptcha is answering.
   */
  async function storeRefusing(refusing: boolean, asked: UsablePair): Promise<void> {
    try {
      const held = await options.settings.values(HCAPTCHA);
      if (held.site_key !== asked.siteKey || held.secret !== asked.secret) return;
      if ((held.refused_since !== '') === refusing) return;
      const since = refusing ? options.now().toISOString() : undefined;
      await options.settings.set('hcaptcha', new Map([['refused_since', since]]), 'boot');
    } catch (error) {
      warn(`Whether hCaptcha is refusing forms could not be stored: ${messageOf(error)}`);
    }
  }

  async function solvedHere(hostname: string | undefined, secret: string): Promise<boolean> {
    if (hostname === undefined || secret === TEST_SECRET) return true;
    const host = new URL(await options.baseUrl()).hostname;
    if (isPrivateHost(host)) return true;
    const solvedOn = URL.parse(`http://${hostname}`)?.hostname;
    if (solvedOn !== undefined && bareHost(solvedOn) === bareHost(host)) return true;
    warn(`An hCaptcha token was solved on ${solvedOn ?? 'an unreadable host'}, not on ${host}`);
    return false;
  }

  return {
    field: HCAPTCHA_RESPONSE_FIELD,

    async widget(): Promise<ChallengeWidget | undefined> {
      const held = await usablePair();
      if (held === undefined) return undefined;
      return {
        provider: 'hcaptcha',
        siteKey: held.siteKey,
        scriptUrl: HCAPTCHA_SCRIPT_URL,
        field: HCAPTCHA_RESPONSE_FIELD,
      };
    },

    async verify(attempt: ChallengeAttempt): Promise<ChallengeVerdict> {
      const held = await usablePair();
      if (held === undefined) return 'unknown';

      const token = attempt.token.trim();
      if (token === '' || token.length > HCAPTCHA_MAX_TOKEN_LENGTH) return 'fail';

      const answer = await siteverify(
        {
          secret: held.secret,
          response: token,
          sitekey: held.siteKey,
          ...(attempt.address === undefined ? {} : { remoteip: attempt.address }),
        },
        options.fetch,
        options.timeoutMs,
      );

      if (answer.kind === 'unanswered') {
        warn(`hCaptcha could not check a token: ${answer.reason}`);
        return 'unknown';
      }
      if (answer.kind === 'answered' && answer.success) {
        await storeRefusing(false, held);
        return (await solvedHere(answer.hostname, held.secret)) ? 'pass' : 'fail';
      }
      if (answer.kind === 'answered' && !namesThePair(answer.codes)) return 'fail';

      if (answer.kind === 'refused') {
        warn(`hCaptcha refused to check a token: HTTP ${String(answer.status)}`);
      } else {
        warn(`hCaptcha refused the site key or the secret: ${answer.codes.join(', ')}`);
        if (held.status !== 'valid') return 'unknown';
      }
      await storeRefusing(true, held);
      return 'fail';
    },
  };
}

interface UsablePair {
  siteKey: string;
  secret: string;
  status: HcaptchaPairStatus;
}

type SiteverifyAnswer =
  | { kind: 'answered'; success: boolean; codes: string[]; hostname: string | undefined }
  | { kind: 'refused'; status: number }
  | { kind: 'unanswered'; reason: string };

async function siteverify(
  fields: Record<string, string>,
  fetcher: typeof fetch | undefined,
  timeoutMs: number | undefined,
): Promise<SiteverifyAnswer> {
  let answer: unknown;
  try {
    const response = await (fetcher ?? globalThis.fetch)(HCAPTCHA_VERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' },
      body: new URLSearchParams(fields).toString(),
      signal: AbortSignal.timeout(timeoutMs ?? HCAPTCHA_TIMEOUT_MS),
    });
    // A 408 or a 429 is about the request, not about the token or the pair.
    if (response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status)) {
      return { kind: 'refused', status: response.status };
    }
    if (!response.ok) return { kind: 'unanswered', reason: `HTTP ${String(response.status)}` };
    answer = await response.json();
  } catch (error) {
    return { kind: 'unanswered', reason: messageOf(error) };
  }

  if (!isRecord(answer)) return { kind: 'unanswered', reason: 'an answer that is not an object' };
  const codes = answer['error-codes'];
  return {
    kind: 'answered',
    success: answer['success'] === true,
    codes: Array.isArray(codes) ? codes.map(String) : [],
    hostname: statedHostname(answer['hostname']),
  };
}

function statedHostname(value: unknown): string | undefined {
  if (typeof value !== 'string' || value === HOSTNAME_NOT_PROVIDED) return undefined;
  return value === '' ? undefined : value;
}

function namesThePair(codes: readonly string[]): boolean {
  return codes.some((code) => PAIR_ERRORS.has(code));
}
