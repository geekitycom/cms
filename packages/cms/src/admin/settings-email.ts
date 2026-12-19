/**
 * Email: how the site sends mail, and where a message written to it goes.
 *
 * The settings are here and the credentials are not: an API key and an SMTP
 * connection are the `mail` settings namespace, kept in `data/mail.json` at
 * mode 0600 or set by `GEEKITY_MAIL__*`, never in the public `site.json`, and
 * they are their own pair of forms so a credential typed wrong cannot lose an
 * edit to the From line beside it.
 */

import type { Hono } from 'hono';

import type { GeekityEnv } from '../web/env.ts';
import { MAIL_PROVIDERS } from '../mail/provider.ts';
import { MAIL } from '../settings/mail.ts';
import type { SettingsRegistry } from '../settings/types.ts';
import { EMAIL_PATTERN } from '../site/setting-values.ts';
import type { SiteSettings } from '../site/settings.ts';
import { stringOrEmpty } from '../util/forms.ts';
import { flash } from './flash.ts';
import { forgetStored, setElsewhere } from './setting-overrides.ts';
import { SETTINGS_PATH } from './settings.ts';
import { settingsPagePath } from './settings-page.ts';
import type { MountSettingsOptions, SettingsPage } from './settings-page.ts';
import { ADMIN_TEMPLATES } from './templates.ts';

/**
 * Where the mail credential's form and its Remove button post.
 *
 * Its own endpoint for the reason the Akismet key has one: an API key and an
 * SMTP password are credentials, they are the `mail` namespace rather than
 * `content/_data/site.json`, and a credential typed wrong must not lose an edit
 * to the From line. Which provider is in use and who mail is from are settings
 * and stay on the Email form.
 */
export const MAIL_PATH = `${SETTINGS_PATH}/mail`;

/** The fields the credential form and its Remove button submit. */
export const MAIL_FIELDS = {
  brevoApiKey: 'brevo_api_key',
  smtpHost: 'smtp_host',
  smtpPort: 'smtp_port',
  smtpSecure: 'smtp_secure',
  smtpUser: 'smtp_user',
  smtpPassword: 'smtp_password',
  action: 'action',
} as const;

/** The {@link MAIL_FIELDS.action} that forgets every mail credential. */
export const MAIL_REMOVE = 'remove';

/** Where the Send test email button posts. */
export const MAIL_TEST_PATH = `${SETTINGS_PATH}/mail/test`;

/** The field that form submits: where to send the test message. */
export const MAIL_TEST_FIELDS = { to: 'to' } as const;

/** The message the Send test email button sends, as the theme names it. */
export const MAIL_TEST_TEMPLATE = 'test';

/** The Email settings page. */
export const EMAIL_SETTINGS: SettingsPage = {
  child: 'email',
  label: 'Email',
  path: settingsPagePath('email'),
  template: ADMIN_TEMPLATES.settingsEmail,
  fields: [
    'mail_provider',
    'mail_from_name',
    'mail_from_address',
    'mail_reply_to',
    'daily_digest_time',
    'contact_email',
    'security_contacts',
    'security_policy',
    'security_languages',
  ],

  panels: (c, settings) => mailPanel(c.var.settings, settings),

  endpoints: mountMail,
};

/** The mail credential's endpoints: save it, forget it, and prove it works. */
function mountMail(app: Hono<GeekityEnv>, _options: MountSettingsOptions): void {
  const here = EMAIL_SETTINGS.path;

  /**
   * The mail credential: one form saves it, a second forgets it.
   *
   * It keeps both providers' credentials at once, so a site trying SMTP after
   * Brevo can switch the provider back without pasting the key in again.
   *
   * A blank secret keeps the stored one. The form cannot render a password back
   * into a page, so a blank field has to mean "unchanged" or nobody could ever
   * edit the SMTP port without retyping the password.
   */
  app.post(MAIL_PATH, async (c) => {
    const body = await c.req.parseBody();
    const { settings } = c.var;

    if (stringOrEmpty(body[MAIL_FIELDS.action]) === MAIL_REMOVE) {
      const forgotten = await forgetStored(settings, MAIL, 'admin');
      if (!forgotten.ok) {
        flash(c, 'error', `${Object.values(forgotten.problems).join(' ')} Nothing was removed.`);
        return c.redirect(here, 303);
      }
      const elsewhere = Object.entries(await setElsewhere(settings, MAIL));
      flash(
        c,
        'notice',
        elsewhere.length === 0
          ? 'The mail credentials are gone. No email is sent any more.'
          : `The stored mail credentials are gone. ${elsewhere
              .map(([key, source]) => `${source} still sets mail.${key}.`)
              .join(' ')}`,
      );
      return c.redirect(here, 303);
    }

    const result = await settings.set('mail', await submittedCredentials(settings, body), 'admin');
    if (!result.ok) {
      flash(c, 'error', `${Object.values(result.problems).join(' ')} Nothing was saved.`);
      return c.redirect(here, 303);
    }

    flash(
      c,
      'notice',
      c.var.siteAtRequestStart.mail_provider === 'none'
        ? 'Saved. Choose a provider above and save the settings to start sending.'
        : 'Saved. Send a test message to prove it reaches you.',
    );
    return c.redirect(here, 303);
  });

  /**
   * Send test email: the one button that proves the whole chain.
   *
   * It goes through the same mail service every feature will, so what it proves
   * is not "these credentials parse" but "a message from this site arrives" —
   * the template, the From line, the provider and the retry included. Whatever
   * the provider said comes back on the flash, its own words and all, because a
   * refusal names the field to fix and a summary of one never does.
   */
  app.post(MAIL_TEST_PATH, async (c) => {
    const body = await c.req.parseBody();
    const to = stringOrEmpty(body[MAIL_TEST_FIELDS.to]).trim();

    if (!EMAIL_PATTERN.test(to)) {
      flash(c, 'error', 'Type the address to send the test message to.');
      return c.redirect(here, 303);
    }

    const result = await c.var.mail.send({ to, template: MAIL_TEST_TEMPLATE });

    if (result.held) {
      flash(c, 'warning', `Dev mode is on, so the test message to ${to} was held, not sent.`);
      return c.redirect(here, 303);
    }
    flash(
      c,
      result.ok && !result.skipped ? 'notice' : 'error',
      result.skipped
        ? 'No mail is configured, so nothing was sent. Choose a provider and save a credential first.'
        : result.ok
          ? `A test message was sent to ${to} via ${result.provider}${
              result.messageId === undefined ? '' : ` (${result.messageId})`
            }. If it does not arrive, look in the spam folder and at the provider's own log.`
          : `${result.provider} would not send to ${to} after ${String(result.attempts)} ${
              result.attempts === 1 ? 'attempt' : 'attempts'
            }: ${result.error ?? 'no reason given'}`,
    );
    return c.redirect(here, 303);
  });
}

async function submittedCredentials(
  settings: SettingsRegistry,
  body: Record<string, unknown>,
): Promise<Map<string, unknown>> {
  const elsewhere = await setElsewhere(settings, MAIL);
  const changes = new Map<string, unknown>();
  const typed = (field: string): string => stringOrEmpty(body[field]);

  const apiKey = typed(MAIL_FIELDS.brevoApiKey).trim();
  if (apiKey !== '') changes.set('brevo_api_key', apiKey);

  const host = typed(MAIL_FIELDS.smtpHost).trim();
  if (host === '' && elsewhere['smtp_host'] === undefined) return changes;

  const portText = typed(MAIL_FIELDS.smtpPort).trim();
  const portNumber = Number(portText);
  const connection: [string, unknown][] = [
    ['smtp_host', host],
    ['smtp_port', portText === '' || Number.isNaN(portNumber) ? portText : portNumber],
    ['smtp_secure', typed(MAIL_FIELDS.smtpSecure) !== ''],
    ['smtp_user', typed(MAIL_FIELDS.smtpUser).trim()],
  ];
  for (const [key, value] of connection) {
    if (elsewhere[key] === undefined) changes.set(key, value);
  }

  const password = typed(MAIL_FIELDS.smtpPassword);
  if (password !== '') changes.set('smtp_password', password);
  return changes;
}

/**
 * What the page says about email: which provider is chosen, whether the
 * credential it needs is there, and enough of it to recognise which one.
 *
 * Nothing here ever prints a key or a password. A settings screen that echoed
 * one would put a credential in every browser cache, every screenshot and every
 * `view-source`; the last four characters of a stored API key and the host and
 * user of an SMTP connection are enough for somebody to tell what is stored
 * without being handed the means to use it. A secret the environment sets is
 * named by its variable and not even that.
 */
export async function mailPanel(
  registry: SettingsRegistry,
  settings: SiteSettings,
): Promise<Record<string, unknown>> {
  const mail = await registry.values(MAIL);
  const setBy = await setElsewhere(registry, MAIL);
  const brevoPresent = mail.brevo_api_key !== '';
  const smtpPresent = mail.smtp_host !== '';
  const present = settings.mail_provider === 'brevo' ? brevoPresent : smtpPresent;

  return {
    siteTimezone: settings.timezone,
    mailUrl: MAIL_PATH,
    mailFields: MAIL_FIELDS,
    mailRemove: MAIL_REMOVE,
    mailTestUrl: MAIL_TEST_PATH,
    mailTestFields: MAIL_TEST_FIELDS,
    mailProviders: MAIL_PROVIDERS,
    mailProvider: settings.mail_provider,
    mailSetBy: setBy,
    // Whether the chosen provider has what it needs. A key stored for the
    // provider that is not chosen is not "configured": nothing would use it.
    mailConfigured: settings.mail_provider !== 'none' && present,
    mailBrevoPresent: brevoPresent,
    mailSmtpPresent: smtpPresent,
    ...(brevoPresent && setBy['brevo_api_key'] === undefined
      ? { mailBrevoKeyHint: `…${mail.brevo_api_key.slice(-4)}` }
      : {}),
    ...(smtpPresent
      ? {
          mailSmtp: {
            host: mail.smtp_host,
            port: mail.smtp_port,
            secure: mail.smtp_secure,
            user: mail.smtp_user,
            hasPassword: mail.smtp_password !== '',
          },
        }
      : {}),
    mailHint:
      settings.mail_provider === 'none'
        ? 'This site sends no email. Password resets, moderation notices and contact messages are still recorded; they are simply not sent.'
        : present
          ? 'Mail is configured. Send a test message to prove it reaches you.'
          : settings.mail_provider === 'brevo'
            ? 'Brevo is chosen but there is no API key, so nothing is sent.'
            : 'SMTP is chosen but there is no server, so nothing is sent.',
  };
}
