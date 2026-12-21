import type { Context, Hono } from 'hono';

import { LOGIN_PATH, editUserPath } from '../site/admin-paths.ts';
import { signedInAccount } from './signed-in.ts';
import type { GeekityEnv } from './env.ts';
import { CONTENT_TYPES } from './negotiate.ts';
import { effectiveBaseUrl } from '../site/settings.ts';
import type { SiteSettings } from '../site/settings.ts';
import {
  ABOUT_MD_PATH,
  aboutMarkdown,
  CONTACT_VCF_PATH,
  contactPhoto,
  contactVcard,
  HYPERTEXTING_ABOUT_MD_PATH,
  HYPERTEXTING_CONTACT_VCF_PATH,
  profileFileResponse,
  siteProfileOf,
} from './social-profile.ts';
import { BLOGROLL, FOLLOWING, servedFollowing } from '../following/list.ts';
import type { SubscriptionList } from '../following/list.ts';
import {
  BLOGROLL_OPML_PATH,
  blogrollTitle,
  FOLLOWING_OPML_PATH,
  FOLLOWING_OPML_TYPE,
  followingOpml,
  followingTitle,
} from './following-opml.ts';

/** RFC 9116's location for a site's vulnerability disclosure contacts. */
export const SECURITY_TXT_PATH = '/.well-known/security.txt';

/** Where a password manager looks for a site's change-password form. */
export const CHANGE_PASSWORD_WELL_KNOWN_PATH = '/.well-known/change-password';

/** The fragment of the change-password form on a user's own page. */
export const CHANGE_PASSWORD_FRAGMENT = 'change-password';

/**
 * How far ahead `Expires` points. RFC 9116 asks for less than a year; the file
 * is rebuilt on every request, so a short horizon costs nothing and makes a
 * copy somebody saved stop vouching for the contacts soon after it was taken.
 */
const SECURITY_TXT_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The security.txt a site's settings describe, or `undefined` when they name
 * no contact, which RFC 9116 requires at least one of.
 */
export function securityTxt(input: {
  settings: SiteSettings;
  now: Date;
  canonical: string;
}): string | undefined {
  const { settings } = input;
  if (settings.security_contacts.length === 0) return undefined;

  const lines = [
    ...settings.security_contacts.map((contact) => `Contact: ${contact}`),
    `Expires: ${new Date(input.now.getTime() + SECURITY_TXT_LIFETIME_MS).toISOString()}`,
    ...(settings.security_policy === '' ? [] : [`Policy: ${settings.security_policy}`]),
    ...(settings.security_languages === ''
      ? []
      : [`Preferred-Languages: ${settings.security_languages}`]),
    `Canonical: ${input.canonical}`,
  ];
  return `${lines.join('\n')}\n`;
}

export function mountWellKnown(app: Hono<GeekityEnv>): void {
  app.get(SECURITY_TXT_PATH, (c) => {
    const config = c.var.config;
    const settings = c.var.siteAtRequestStart;
    const body = securityTxt({
      settings,
      now: config.now(),
      canonical: `${effectiveBaseUrl(config, settings)}${SECURITY_TXT_PATH}`,
    });
    if (body === undefined) return c.notFound();
    return c.body(body, 200, { 'content-type': 'text/plain; charset=utf-8' });
  });

  for (const path of [ABOUT_MD_PATH, HYPERTEXTING_ABOUT_MD_PATH]) {
    app.get(path, (c) =>
      profileFileResponse(c, aboutMarkdown(siteProfileOf(c)), CONTENT_TYPES.markdown),
    );
  }
  for (const path of [CONTACT_VCF_PATH, HYPERTEXTING_CONTACT_VCF_PATH]) {
    app.get(path, async (c) => {
      const profile = siteProfileOf(c);
      const photo = await contactPhoto(c.var.config, profile.avatarPath);
      return profileFileResponse(c, contactVcard(profile, photo), 'text/vcard; charset=utf-8');
    });
  }

  app.get(FOLLOWING_OPML_PATH, (c) => {
    const { following_opml, title } = c.var.siteAtRequestStart;
    return listResponse(c, FOLLOWING, following_opml, followingTitle(title));
  });
  app.get(BLOGROLL_OPML_PATH, (c) => {
    const { blogroll_opml, title } = c.var.siteAtRequestStart;
    return listResponse(c, BLOGROLL, blogroll_opml, blogrollTitle(title));
  });

  // Where it lands depends on the cookie, so no cache may keep one answer.
  app.get(CHANGE_PASSWORD_WELL_KNOWN_PATH, (c) => {
    const userId = signedInAccount(c)?.user.id;
    c.header('Cache-Control', 'no-store');
    return c.redirect(
      userId === undefined ? LOGIN_PATH : `${editUserPath(userId)}#${CHANGE_PASSWORD_FRAGMENT}`,
      302,
    );
  });
}

function listResponse(
  c: Context<GeekityEnv>,
  which: SubscriptionList,
  source: string,
  title: string,
): Response | Promise<Response> {
  const list = servedFollowing(c.var.config.dataDir, which, source);
  if (list === undefined) return c.notFound();
  const body = followingOpml({ title, changedAt: new Date(list.changedAt), feeds: list.feeds });
  return profileFileResponse(c, body, FOLLOWING_OPML_TYPE);
}
