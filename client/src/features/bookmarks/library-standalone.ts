import { type StandalonePage } from '../shared/standalone-page';
import type { BookmarkHost } from './host';

/** The Bookmarks library behind its own address. */
export function libraryStandalone(JE: BookmarkHost): StandalonePage {
  const ownsAddress = (hash: string, path: string): boolean => hash.startsWith('#/bookmarks') || path === '/bookmarks';
  return {
    group: 'bookmarks-library', watcher: 'bookmarks', logPrefix: '🪼 Jellyfin Enhanced: Bookmarks Library:', pluginPage: 'BookmarksPage',
    link: {
      className: 'je-nav-bookmarks-item', icon: 'bookmarks', title: () => JE.t('bookmarks_library_title'),
      after: ['je-nav-hidden-content-item', 'je-nav-calendar-item']
    },
    enabled: () => !!JE.pluginConfig?.BookmarksEnabled,
    tabbed: () => !!(JE.pluginConfig?.BookmarksUseCustomTabs || JE.pluginConfig?.BookmarksUseNativeTab),
    forPluginPages: () => !!JE.pluginConfig?.BookmarksUsePluginPages,
    ownsAddress, intercepts: ownsAddress
  };
}
