import type { Context, MiddlewareHandler } from 'hono';

import { BLOGROLL, servedFollowing } from '../following/list.ts';
import type { PluginPageTagsContext } from '../plugin.ts';
import { drawBlogroll, drawPageTags, joinedTags, NO_PAGE_TAGS } from '../plugins/page-tags.ts';
import type { DrawnBlogroll, DrawnPageTags } from '../plugins/page-tags.ts';
import type { RegisteredPlugin } from '../plugins/registry.ts';
import { ADMIN_PREFIX } from '../site/admin-paths.ts';
import { messageOf } from '../util/errors.ts';
import type { GeekityEnv } from './env.ts';
import { drawnWithPluginMarkup } from './render-scope.ts';
import { requestPath } from './request.ts';

export const pluginPageTags: MiddlewareHandler<GeekityEnv> = async (c, next) => {
  const pathname = requestPath(c);
  const active = [...c.var.activePlugins].flatMap((name) => c.var.plugins.find(name) ?? []);
  if (
    active.every((plugin) => plugin.pageTags === undefined && plugin.blogroll === undefined) ||
    pathname === ADMIN_PREFIX ||
    pathname.startsWith(`${ADMIN_PREFIX}/`)
  ) {
    c.set('pageTags', NO_PAGE_TAGS);
    return await next();
  }

  const reader = { signedIn: c.var.signedIn !== undefined, devMode: c.var.devMode };
  const tags = await drawnTags(active, reader);
  c.set('pageTags', tags);
  const blogroll = await drawnBlogroll(c, active, reader);
  await drawnWithPluginMarkup({ tags, blogroll }, next);
};

async function drawnTags(
  active: readonly RegisteredPlugin[],
  reader: PluginPageTagsContext,
): Promise<DrawnPageTags> {
  const drawn: DrawnPageTags[] = [];
  for (const { plugin, pageTags } of active) {
    if (pageTags === undefined) continue;
    try {
      drawn.push(drawPageTags(await pageTags(reader)));
    } catch (error) {
      console.warn(`The ${plugin.name} plugin's page tags were left out: ${messageOf(error)}`);
    }
  }
  if (drawn.length === 0) return NO_PAGE_TAGS;
  return {
    headEnd: joinedTags(drawn.map((entry) => entry.headEnd)),
    bodyEnd: joinedTags(drawn.map((entry) => entry.bodyEnd)),
  };
}

async function drawnBlogroll(
  c: Context<GeekityEnv>,
  active: readonly RegisteredPlugin[],
  reader: PluginPageTagsContext,
): Promise<DrawnBlogroll | undefined> {
  const offering = active.filter((plugin) => plugin.blogroll !== undefined);
  if (offering.length === 0) return undefined;
  const list = servedFollowing(
    c.var.config.dataDir,
    BLOGROLL,
    c.var.siteAtRequestStart.blogroll_opml,
  );
  if (list === undefined) return undefined;

  for (const { plugin, blogroll } of offering) {
    try {
      const offered = await blogroll?.({ ...reader, opmlUrl: list.opmlUrl });
      if (offered !== undefined) return drawBlogroll(offered);
    } catch (error) {
      console.warn(
        `The ${plugin.name} plugin's blogroll element was left out: ${messageOf(error)}`,
      );
    }
  }
  return undefined;
}
