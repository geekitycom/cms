import type { PluginSettingField, PluginSettingValues } from '@geekity/cms/plugin';

export const SETTINGS = [
  {
    type: 'url',
    key: 'server',
    label: 'RiverWomp server',
    hint: 'Where RiverWomp runs. Someone must follow your blogroll’s OPML address there, written exactly as it is on Settings > Reading, or the page keeps the plain list.',
    default: 'https://river.wompland.com',
  },
] as const satisfies readonly PluginSettingField[];

export type RiverWompSettings = PluginSettingValues<typeof SETTINGS>;
