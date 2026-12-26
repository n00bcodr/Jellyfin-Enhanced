import type { StandalonePage } from '../shared/standalone-page';
import type { DownloadsHost } from './host';

/** The Requests page behind its own address. */
export function downloadsStandalone(JE: DownloadsHost): StandalonePage {
  const ownsAddress = (hash: string, path: string): boolean => hash === '#/downloads' || path === '/downloads';
  return {
    group: 'requests-page', watcher: 'downloads', logPrefix: '🪼 Jellyfin Enhanced: Requests Page:', pluginPage: 'DownloadsPage',
    link: { className: 'je-nav-downloads-item', icon: 'download', title: () => JE.t('requests_requests') || 'Requests' },
    enabled: () => !!JE.pluginConfig?.DownloadsPageEnabled,
    tabbed: () => !!(JE.pluginConfig?.DownloadsUseCustomTabs || JE.pluginConfig?.DownloadsUseNativeTab),
    forPluginPages: () => !!JE.pluginConfig?.DownloadsUsePluginPages,
    opensBesideTab: true,
    ownsAddress, intercepts: ownsAddress
  };
}
