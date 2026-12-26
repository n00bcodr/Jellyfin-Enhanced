import type { StandalonePage } from '../shared/standalone-page';
import type { CalendarHost } from './host';

/** The Calendar page behind its own address. */
export function calendarStandalone(JE: CalendarHost): StandalonePage {
  return {
    group: 'calendar-page', watcher: 'calendar', logPrefix: '🪼 Jellyfin Enhanced: Calendar Page:', pluginPage: 'CalendarPage',
    link: { className: 'je-nav-calendar-item', icon: 'calendar_today', title: () => JE.t('calendar_title') },
    enabled: () => !!JE.pluginConfig?.CalendarPageEnabled,
    tabbed: () => !!(JE.pluginConfig?.CalendarUseCustomTabs || JE.pluginConfig?.CalendarUseNativeTab),
    forPluginPages: () => !!JE.pluginConfig?.CalendarUsePluginPages,
    opensBesideTab: true,
    ownsAddress: (hash, path) => hash === '#/calendar' || path === '/calendar',
    intercepts: (hash, path) => hash.startsWith('#/calendar') || path === '/calendar'
  };
}
