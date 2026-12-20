import type { PluginBlogroll } from '@geekity/cms/plugin';

import type { RiverWompSettings } from './settings.ts';

export function riverBlogroll(settings: RiverWompSettings, opmlUrl: string): PluginBlogroll {
  const files = `${settings.server.replace(/\/+$/, '')}/static/client`;
  return {
    element: { name: 'river-blogroll', attributes: { opml: opmlUrl } },
    headEnd: [
      { tag: 'link', attributes: { rel: 'stylesheet', href: `${files}/river.css` } },
      { tag: 'script', src: `${files}/river-blogroll.js`, attributes: { type: 'module' } },
    ],
  };
}
