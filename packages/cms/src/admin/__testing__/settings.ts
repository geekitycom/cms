import assert from 'node:assert/strict';

import { csrfField } from './harness.ts';
import type { Browser } from './harness.ts';
import { ALL_SETTINGS_PAGES } from '../settings-pages.ts';
import type { SettingsPage } from '../settings-page.ts';

/**
 * Saving one settings page the way a browser would.
 *
 * The settings are eight pages now, each posting its own fields to its own URL,
 * so a test says which page it is saving and names only what it cares about.
 * Everything else on that page comes from the defaults below — which is what a
 * browser would send, having rendered the form and had nothing touched.
 *
 * A checkbox is the one thing to watch: a clear one submits nothing at all, so
 * a default here that is missing is a setting turned off.
 */
export const SETTINGS_PAGE_FORMS: Record<string, Record<string, string>> = {
  general: {
    title: 'A Site',
    tagline: 'A tagline',
    author: '',
    base_url: 'http://localhost:3000',
    timezone: 'UTC',
    language: 'en',
    locale: '',
    icon: '',
    header_icon: '',
    page_titles_alone: '',
    license: '',
    license_url: '',
    license_name: '',
  },
  reading: {
    homepage: '',
    posts_page: '',
    about_page: '',
    posts_per_page: '10',
    notify_server: 'https://rpc.rsscloud.io',
    following_opml: '',
    blogroll_opml: '',
    feed_size: '20',
    feed_update_period: 'hourly',
    feed_update_frequency: '1',
    ai_crawlers: 'allow',
    content_signal_search: '',
    content_signal_ai_input: '',
    content_signal_ai_train: '',
    robots_rules: '',
    llms_txt: '1',
    index_now: '',
    gemini: '',
  },
  permalinks: {
    tag_base: 'tag',
    category_base: 'category',
    wiki_base: 'wiki',
  },
  discussion: {
    comments: '1',
    comments_on_posts: '1',
    comments_on_pages: '',
    comments_close_after_days: '14',
    webmentions_send: '1',
    webmentions_receive: '1',
    fediverse_replies: 'known',
    comment_email_retention_days: '0',
    address_hash_retention_days: '0',
    contact_message_retention_days: '0',
  },
  email: {
    mail_provider: 'none',
    mail_from_name: '',
    mail_from_address: '',
    mail_reply_to: '',
    daily_digest_time: '08:00',
    contact_email: '',
    security_contacts: '',
    security_policy: '',
    security_languages: '',
  },
  notifications: {
    events: 'comments',
    notify_comments: '1',
    mode_comments: 'immediately',
  },
  privacy: {
    location_sharing: 'none',
  },
  federation: {
    actor_handle: 'blog',
    actor_type: 'Person',
    relays: '',
  },
};

/**
 * What a test calls one settings page: the child it is under Settings, or the
 * section it belongs to when it is filed somewhere else.
 *
 * Federation's page is a child called Settings, under the Federation section
 * (TASK-109). A test still asks for 'federation', because that is what the
 * page is about and what the form it submits is.
 */
function pageName(page: SettingsPage): string {
  return page.section ?? page.child;
}

/** Where one settings page lives, by the name it is known by here. */
export function settingsPageUrl(page: string): string {
  const found = ALL_SETTINGS_PAGES.find((one) => pageName(one) === page);
  assert.ok(found !== undefined, `${page} is a settings page`);
  return found.path;
}

/** The CSRF token on one settings page, as a browser would carry it. */
export async function settingsToken(agent: Browser, page: string): Promise<string> {
  const token = csrfField(await (await agent.get(settingsPageUrl(page))).text());
  assert.ok(token !== undefined, `the ${page} settings form carried a CSRF token`);
  return token;
}

/** Submit one settings page, filling in whatever the caller did not name. */
export async function saveSettings(
  agent: Browser,
  page: string,
  fields: Record<string, string> = {},
): Promise<Response> {
  return agent.post(settingsPageUrl(page), {
    csrf_token: await settingsToken(agent, page),
    ...SETTINGS_PAGE_FORMS[page],
    ...fields,
  });
}
