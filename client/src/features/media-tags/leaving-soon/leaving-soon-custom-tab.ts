import { liveFeature } from '../../shared/live-feature';
import { watchTabPage } from '../../shared/tab-container';
import type { TagRuntimeBridge } from '../host';

/**
 * Leaving Soon Custom Tab (upstream da0ea773, extras/leavingsoon-custom-tab.js). Creates
 * <div class="jellyfinenhanced leavingsoon"></div>, either inside a tab panel managed by the external Custom Tabs plugin
 * (LeavingSoonPageUseCustomTabs), or inside a panel JE creates itself via the shared native-tabs registry
 * (LeavingSoonPageUseNativeTab). The rest of this file doesn't care which one created the wrapping panel. watchTabPage
 * mounts it whenever its tab is shown, also after Jellyfin has rebuilt the home page.
 */
export function mountLeavingSoonTab(JE: TagRuntimeBridge): void {
    liveFeature(JE, {
        name: 'leaving-soon-tab', words: true, config: ['LeavingSoonPageEnabled', 'LeavingSoonPageUseCustomTabs', 'LeavingSoonPageUseNativeTab'],
        enabled: () => JE.pluginConfig?.LeavingSoonPageEnabled === true
            && (JE.pluginConfig.LeavingSoonPageUseCustomTabs === true || JE.pluginConfig.LeavingSoonPageUseNativeTab === true),
        start(undo) {
            // The loader takes the tab away again (bootstrap/loader/group-triggers.ts).
            if (JE.pluginConfig?.LeavingSoonPageUseNativeTab === true) {
                JE.nativeTabs?.register('leavingsoon', JE.t('leavingsoon_title') || 'Leaving Soon', (panel) => {
                    const marker = document.createElement('div');
                    marker.className = 'jellyfinenhanced leavingsoon';
                    panel.appendChild(marker);
                }, 'auto_delete');
            }

            // (Matches nothing while the tab is away.)
            JE.core.ui?.injectCss?.('je-leavingsoon-tab', [
                '.backgroundContainer.withBackdrop:has(~ div #indexPage .tabContent.is-active .jellyfinenhanced.leavingsoon) {',
                '  background: rgba(var(--jf-palette-common-backgroundChannel, 0 0 0) / 0.7) !important;',
                '  opacity: 1 !important;',
                '}',
            ].join('\n'));

            const page = watchTabPage(JE, {
                id: 'leavingsoon-custom-tab', selector: '.jellyfinenhanced.leavingsoon', childId: 'je-leavingsoon-container-tab',
                show: (child, again) => { JE.leavingSoonPage?.renderForCustomTab(child, again); },
                hide: () => { JE.leavingSoonPage?.stopPolling(); },
            });
            undo(page);
            // Another of the two tabs: the page is drawn into whichever is on screen.
            return change => { if (change.words) page.update(true); };
        },
    })();
}
