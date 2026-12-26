import type { StandalonePage } from '../shared/standalone-page';
import type { HiddenHost } from './host';

/** The Hidden Content page behind its own address. */
export function hiddenContentStandalone(JE: HiddenHost): StandalonePage {
  const ownsAddress = (hash: string, path: string): boolean => hash.startsWith('#/hidden-content') || path === '/hidden-content';
  return {
    group: 'hidden-content-page', watcher: 'hidden-content', logPrefix: '🪼 Jellyfin Enhanced: Hidden Content Page:', pluginPage: 'HiddenContentPage',
    link: {
      className: 'je-nav-hidden-content-item', icon: 'visibility_off', title: () => JE.t('hidden_content_manage_title'),
      after: ['je-nav-calendar-item']
    },
    // Switched off server-wide there is no JE.hiddenContent: the page has nothing to show then.
    enabled: () => !!JE.pluginConfig?.HiddenContentEnabled && !!JE.hiddenContent,
    tabbed: () => !!(JE.pluginConfig?.HiddenContentUseCustomTabs || JE.pluginConfig?.HiddenContentUseNativeTab),
    forPluginPages: () => !!JE.pluginConfig?.HiddenContentUsePluginPages,
    ownsAddress, intercepts: ownsAddress
  };
}
