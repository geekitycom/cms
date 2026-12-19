import { AsyncLocalStorage } from 'node:async_hooks';

import nunjucks from 'nunjucks';

import type { ChallengeWidget } from '../forms/challenge.ts';
import { joinedTags, NO_PAGE_TAGS } from '../plugins/page-tags.ts';
import type { DrawnBlogroll, DrawnPageTags } from '../plugins/page-tags.ts';
import { DEFAULT_SITE_SETTINGS } from '../site/settings.ts';
import type { SiteSettings } from '../site/settings.ts';

const signedInReader = new AsyncLocalStorage<true>();

export function drawnForSignedInReader<T>(draw: () => T): T {
  return signedInReader.run(true, draw);
}

export interface RequestInputs {
  readonly devMode: boolean;
  readonly mailConfigured: boolean;
  readonly site: SiteSettings;
  readonly challenge?: ChallengeWidget | undefined;
}

const requestInputs = new AsyncLocalStorage<RequestInputs>();

export function drawnWith<T>(inputs: RequestInputs, draw: () => T): T {
  return requestInputs.run(inputs, draw);
}

export interface PluginMarkup {
  readonly tags: DrawnPageTags;
  readonly blogroll?: DrawnBlogroll | undefined;
}

const pluginMarkup = new AsyncLocalStorage<PluginMarkup>();

export function drawnWithPluginMarkup<T>(markup: PluginMarkup, draw: () => T): T {
  return pluginMarkup.run(markup, draw);
}

export function pluginTagsContext(
  showsBlogroll: boolean,
): Record<'headEnd' | 'bodyEnd' | 'blogrollStart' | 'blogrollEnd', nunjucks.runtime.SafeString> {
  const { tags, blogroll } = pluginMarkup.getStore() ?? { tags: NO_PAGE_TAGS };
  const shown = showsBlogroll ? blogroll : undefined;
  const safe = (markup: string): nunjucks.runtime.SafeString =>
    new nunjucks.runtime.SafeString(markup);
  return {
    headEnd: safe(joinedTags([tags.headEnd, shown?.headEnd])),
    bodyEnd: safe(joinedTags([tags.bodyEnd, shown?.bodyEnd])),
    blogrollStart: safe(shown?.start ?? ''),
    blogrollEnd: safe(shown?.end ?? ''),
  };
}

export function requestSite(): SiteSettings {
  return requestInputs.getStore()?.site ?? DEFAULT_SITE_SETTINGS;
}

export function requestDevMode(): boolean {
  return requestInputs.getStore()?.devMode === true;
}

export function requestMailConfigured(): boolean {
  return requestInputs.getStore()?.mailConfigured === true;
}

export function requestChallenge(): ChallengeWidget | undefined {
  return requestInputs.getStore()?.challenge;
}

export function requestSignedIn(): boolean {
  return signedInReader.getStore() === true;
}
