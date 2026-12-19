/**
 * Reading: what a visitor is shown, and who is told when it changes.
 *
 * WordPress's Reading page is what the homepage displays and how many posts a
 * listing holds; this one adds the notify server, which is how a subscriber
 * hears that a feed moved on without waiting for their next poll. The site
 * menus have a screen of their own rather than living here: which menus there
 * are to edit comes from the active theme, which is not something
 * a page of fields can be.
 */

import type { Context, Hono } from 'hono';

import { postLabel } from '../content/post-type.ts';
import { isServed } from '../content/served.ts';
import { BLOGROLL, FOLLOWING, followingStatus } from '../following/list.ts';
import { readGeminiCertificate } from '../gemini/certificate.ts';
import { geminiHost } from '../gemini/site-certificate.ts';
import { stringOrEmpty } from '../util/forms.ts';
import type { GeekityEnv } from '../web/env.ts';
import { flashAndRedirect } from './flash.ts';
import { settingsPagePath } from './settings-page.ts';
import type { SettingsPage } from './settings-page.ts';
import { ADMIN_TEMPLATES } from './templates.ts';

/** One page the homepage or the posts page may be. */
export interface PageChoice {
  /** What the setting stores. */
  slug: string;
  /** What the option reads. */
  title: string;
}

/** The published pages, by label, as the two picks offer them. */
export function pageChoices(c: Context<GeekityEnv>): PageChoice[] {
  const now = c.var.store.now();

  return c.var.store
    .listAll({ type: 'page', draft: false, trashed: false, scheduled: false })
    .filter((document) => isServed(document, now))
    .map((document) => ({ slug: document.slug, title: postLabel(document) }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * The Reading settings page.
 *
 * The two picks are a select each rather than a text field, so what a site can
 * choose is what it actually has. A pick whose page has since been drafted,
 * trashed or deleted is not on the list any more: the setting keeps the slug —
 * putting the page back puts the front page back — and the page says which one
 * has gone, because a select that had quietly reset itself to "Your latest
 * posts" would be the screen lying about what is stored.
 */
export const READING_SETTINGS: SettingsPage = {
  child: 'reading',
  label: 'Reading',
  path: settingsPagePath('reading'),
  template: ADMIN_TEMPLATES.settingsReading,
  fields: [
    'homepage',
    'posts_page',
    'posts_per_page',
    'notify_server',
    'following_opml',
    'blogroll_opml',
    'feed_size',
    'feed_update_period',
    'feed_update_frequency',
    'ai_crawlers',
    'content_signal_search',
    'content_signal_ai_input',
    'content_signal_ai_train',
    'robots_rules',
    'llms_txt',
    'index_now',
    'gemini',
  ],

  panels: async (c, settings) => {
    const choices = pageChoices(c);
    const missing = (slug: string): boolean =>
      slug !== '' && !choices.some((choice) => choice.slug === slug);

    return {
      pageChoices: choices,
      homepageMissing: missing(settings.homepage),
      postsPageMissing: missing(settings.posts_page),
      following: followingStatus(c.var.config.dataDir, FOLLOWING, settings.following_opml),
      blogroll: followingStatus(c.var.config.dataDir, BLOGROLL, settings.blogroll_opml),
      refreshListUrl: REFRESH_LIST_PATH,
      geminiCertificate: settings.gemini
        ? await readGeminiCertificate(c.var.config, geminiHost(c.var.config, settings))
        : undefined,
    };
  },

  endpoints: mountRefreshList,
};

export const REFRESH_LIST_PATH = `${settingsPagePath('reading')}/refresh-list`;

const REFRESHED_LISTS = { following: 'following list', blogroll: 'blogroll' } as const;

function mountRefreshList(app: Hono<GeekityEnv>): void {
  app.post(REFRESH_LIST_PATH, async (c) => {
    const here = READING_SETTINGS.path;
    const list = stringOrEmpty((await c.req.parseBody())['list']);
    if (list !== 'following' && list !== 'blogroll') return c.notFound();

    const name = REFRESHED_LISTS[list];
    const record = await c.var[list].refresh();
    if (record === undefined) {
      return flashAndRedirect(
        c,
        'error',
        `The ${name} was not fetched. Save an address for it first.`,
        here,
      );
    }
    if (record.failure !== undefined) {
      const kept = record.list === undefined ? '' : ' The last good copy is still served.';
      return flashAndRedirect(
        c,
        'error',
        `The ${name} was not fetched: ${record.failure.reason}.${kept}`,
        here,
      );
    }
    const count = record.list?.feeds.length ?? 0;
    return flashAndRedirect(
      c,
      'notice',
      `The ${name} is up to date, with ${String(count)} ${count === 1 ? 'feed' : 'feeds'}.`,
      here,
    );
  });
}
