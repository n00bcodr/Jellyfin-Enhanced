// /js/jellyseerr/recommendations/recommendations-custom-tab.js
// Mounts into <div class="jellyfinenhanced recommendations"></div>, inside a tab panel managed by the
// external Custom Tabs plugin (RecommendationsUseCustomTabs) or one JE creates through the shared
// native-tabs registry (RecommendationsUseNativeTab). Nothing below depends on which created it.
// The watcher remounts whenever the home page DOM is rebuilt. A mount that is only hidden (another Home
// tab, or the category page over #indexPage) keeps its rows, so coming back does not reload them; one
// whose page is gone or left is disposed: it holds no requests, observers or cards after that.
import { liveFeature } from '../../shared/live-feature';
import { translate } from '../host-discovery';
import { findActiveTabContainer } from '../../shared/tab-container';
import { part, recommendationsHost } from './stage';

const CONTAINER_SELECTOR = '.jellyfinenhanced.recommendations';

(function () {
    'use strict';
    const { JE, P } = recommendationsHost();
    /** The tab's wrapper and the child rendered into it, which is what the render owns. */
    let mounted: { readonly container: HTMLElement; readonly child: HTMLElement } | null = null;
    /** The Spoiler Guard changed since the rows were drawn: they may show what it hides now. */
    let outdated = false;
    function unmount(): void {
        outdated = false;
        if (!mounted) return;
        part(P, 'disposeRender')(mounted.child);
        mounted.container.replaceChildren();
        mounted = null;
    }
    // (Or only the filters' fragment after it: see discovery/address.ts.)
    const isOnHomePage = () => /^(?:#\/home(?:\.html)?(?:[?#].*)?)?$/.test(window.location.hash);
    /** @param matches The tab watcher's query of the placeholders; without it they are queried here. */
    function reconcile(matches?: NodeListOf<Element>): void {
        if (!isOnHomePage()) { unmount(); return; }
        const container = findActiveTabContainer(JE.helpers, CONTAINER_SELECTOR, matches);
        if (!container) {
            if (outdated || !mounted?.container.isConnected) unmount();
            return;
        }
        if (container === mounted?.container && mounted.child.isConnected) return;
        unmount();
        container.classList.remove('hide');
        container.style.display = '';
        const child = document.createElement('div');
        child.id = 'je-recommendations-container-tab';
        container.replaceChildren(child);
        mounted = { container, child };
        JE.recommendationsPage?.renderForCustomTab(child);
    }
    /** Mounts from now on; returns what ends that. */
    function watch(): () => void {
        reconcile();
        const watcher = JE.helpers?.observeTabContainers?.('recommendations-custom-tab', CONTAINER_SELECTOR, reconcile, { passMatches: true });
        // A mount made before the identity changed is not the new user's: remount on the next pass.
        const stopListening = JE.session?.onUserChange('recommendations-custom-tab', unmount);
        // Rows on screen stay until the tab is left: they are not taken away under the settings.
        const guardChanged = () => { outdated = true; if (!findActiveTabContainer(JE.helpers, CONTAINER_SELECTOR)) unmount(); };
        window.addEventListener('je:spoiler-state-changed', guardChanged);
        return () => {
            watcher?.teardown();
            stopListening?.();
            window.removeEventListener('je:spoiler-state-changed', guardChanged);
            unmount();
        };
    }
    liveFeature(JE, {
        name: 'recommendations-tab', config: ['RecommendationsPageEnabled', 'RecommendationsUseCustomTabs', 'RecommendationsUseNativeTab'],
        enabled: () => !!JE.pluginConfig?.RecommendationsPageEnabled && !!(JE.pluginConfig.RecommendationsUseCustomTabs || JE.pluginConfig.RecommendationsUseNativeTab),
        start(undo) {
            // The loader takes the tab away again (bootstrap/loader/group-triggers.ts).
            if (JE.pluginConfig?.RecommendationsUseNativeTab) {
                JE.nativeTabs?.register('recommendations', translate(JE, 'recommendations_title'), panel => {
                    const marker = document.createElement('div');
                    marker.className = 'jellyfinenhanced recommendations';
                    panel.appendChild(marker);
                }, 'auto_awesome');
            }
            const style = document.createElement('style');
            style.textContent = [
                '.backgroundContainer.withBackdrop:has(~ div #indexPage .tabContent.is-active .jellyfinenhanced.recommendations) {',
                '  background: rgba(var(--jf-palette-common-backgroundChannel, 0 0 0) / 0.7) !important;',
                '  opacity: 1 !important;',
                '}'
            ].join('\n');
            document.head.appendChild(style);
            undo(() => { style.remove(); });
            // recommendations-init.ts, which publishes the page, runs before this module (js/component-groups.json).
            undo(watch());
            // Another of the two tabs: the page is drawn into whichever is on screen.
            return () => undefined;
        }
    })();
})();
