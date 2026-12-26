import type { Context } from 'hono';

import { AKISMET } from '../settings/akismet.ts';
import { HCAPTCHA, isRefusingForms } from '../settings/hcaptcha.ts';
import { editUserPath } from '../site/admin-paths.ts';
import type { User } from '../site/users.ts';
import type { GeekityEnv } from '../web/env.ts';
import { settingsPagePath } from './settings-page.ts';

export interface SetupWarning {
  readonly text: string;
  readonly href: string;
  readonly linkLabel: string;
}

export async function setupWarnings(
  c: Context<GeekityEnv>,
  user: User | undefined,
): Promise<SetupWarning[]> {
  const { settings, siteAtRequestStart: site } = c.var;
  const [akismet, hcaptcha] = await Promise.all([
    settings.values(AKISMET),
    settings.values(HCAPTCHA),
  ]);
  const warnings: SetupWarning[] = [];

  if (!c.var.mailConfigured) {
    warnings.push({
      text:
        site.mail_provider === 'none'
          ? 'No mail provider is chosen, so this site cannot email anybody about comments, mentions or contact messages, or reset a password.'
          : 'The mail provider has no credential, so no email is sent.',
      href: settingsPagePath('email'),
      linkLabel: 'Set up email',
    });
  } else if (user !== undefined && (user.email ?? '') === '') {
    warnings.push({
      text: 'Your account has no email address, so this site cannot email you about comments, mentions or followers, or help you reset your password.',
      href: editUserPath(user.id),
      linkLabel: 'Add your address',
    });
  }

  if ((hcaptcha.site_key === '') !== (hcaptcha.secret === '')) {
    warnings.push({
      text: 'hCaptcha has only one of its site key and secret, so no form is challenged.',
      href: settingsPagePath('discussion'),
      linkLabel: 'Finish setting up hCaptcha',
    });
  }
  if (hcaptcha.site_key !== '' && hcaptcha.secret !== '' && hcaptcha.status === 'invalid') {
    warnings.push({
      text: 'hCaptcha refused the stored site key or secret, so no form is challenged.',
      href: settingsPagePath('discussion'),
      linkLabel: 'Correct the hCaptcha keys',
    });
  }
  if (hcaptcha.site_key !== '' && hcaptcha.secret !== '' && isRefusingForms(hcaptcha)) {
    warnings.push({
      text: 'hCaptcha refused to check a visitor’s form, and none has passed since. Forms it refuses are filed as spam. The site key or the secret may be wrong.',
      href: settingsPagePath('discussion'),
      linkLabel: 'Check the hCaptcha keys',
    });
  }
  if (akismet.key !== '' && akismet.status === 'invalid') {
    warnings.push({
      text: 'Akismet does not recognise the stored key, so comments are not checked for spam.',
      href: settingsPagePath('discussion'),
      linkLabel: 'Replace the Akismet key',
    });
  }
  return warnings;
}
