import { definePlugin } from '@geekity/cms/plugin';

import { riverBlogroll } from './blogroll.ts';
import { SETTINGS } from './settings.ts';
import { VERSION } from './version.ts';

export default definePlugin({
  name: '@geekity/plugin-riverwomp',
  version: VERSION,
  label: 'RiverWomp',
  description:
    'Shows the blogroll as a live RiverWomp blogroll, with the newest posts first. ' +
    'Readers without JavaScript keep the plain list of links.',
  hostApi: 5,
  register(host) {
    const settings = host.settings(SETTINGS);
    host.blogroll(async ({ opmlUrl }) => riverBlogroll(await settings.current(), opmlUrl));
  },
});
