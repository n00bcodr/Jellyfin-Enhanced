// /js/jellyseerr/recommendations/recommendations-init.js
// Recommendations Page: navigation wiring, public surface and bootstrap (recommendations-entry.ts has the sidebar link).
import { isRecord } from '../discovery/domain';
import { liveFeature } from '../../shared/live-feature';
import { CATEGORY_PAGE_ID, isPageHash, PAGE_ID, part, recommendationsHost } from './stage';

(function () {
    'use strict';
    const { JE, P } = recommendationsHost();
    // The page's styles, after the Seerr group's (recommendations-styles.ts injected only its global icon rule).
    part(P, 'injectTileStyles')();
    const state = part(P, 'state');
    const showPage = () => part(P, 'showPage')();
    const hidePage = () => part(P, 'hidePage')();
    const hideCategoryPage = () => part(P, 'hideCategoryPage')();

    function handleNavigation(): void {
        part(P, 'sweepRenders')();
        // A category's own address (opened from the Home tab; Back and Forward between the tab and its
        // categories) is the category page's to follow.
        if (part(P, 'followUrl')()) return;
        // A pop that lands back on the open category's own entry is not a navigation away. The first
        // pop after a load is reported as one even on an unchanged URL, which closed the page here.
        if (state.categoryPageVisible && part(P, 'categoryOnOwnEntry')()) return;
        if (state.categoryPageVisible) hideCategoryPage();
        if (isPageHash(window.location.hash)) showPage();
        else if (state.pageVisible) hidePage();
        else P.dropRows?.();
    }
    function handleViewShow(event: Event): void {
        if (!(event.target instanceof Element)) return;
        const { id } = event.target;
        if (id === PAGE_ID || id === CATEGORY_PAGE_ID) return;
        if (state.pageVisible) hidePage();
        if (state.categoryPageVisible) hideCategoryPage();
        // The router showing Home (a reload, a link, Back from a title, Forward) at a category's address: that page
        // opens over it once the router is done. (Not the page a category gave back on closing, which no longer names one.)
        const detail = event instanceof CustomEvent && isRecord(event.detail) ? event.detail : {};
        const restored = detail.jeRestored === true;
        const address = JE.discoveryAddress;
        if (!restored && address?.isHomeHash(window.location.hash) && address.categoryOfHash(window.location.hash)) {
            requestAnimationFrame(() => { part(P, 'followUrl')(); });
        }
        // Jellyfin's router answers an in-app visit to the page's own address with "Page not found"; once that has shown,
        // the page shows over it, as on a full load of the address. (Not over the view its own closing gave back.)
        if (!restored && detail.isRestored !== true) queueMicrotask(() => { if (isPageHash(window.location.hash)) showPage(); });
    }
    const init = liveFeature(JE, {
        name: 'recommendations-page', config: ['RecommendationsPageEnabled'],
        enabled: () => !!JE.pluginConfig?.RecommendationsPageEnabled,
        start(undo) {
            document.addEventListener('viewshow', handleViewShow);
            undo(() => { document.removeEventListener('viewshow', handleViewShow); });
            undo(JE.helpers?.onNavigate?.(handleNavigation));
            undo(() => {
                if (state.pageVisible) hidePage();
                if (state.categoryPageVisible) hideCategoryPage();
                P.dropRows?.();
            });
            handleNavigation();
        }
    });
    P.handleNavigation = handleNavigation;
    P.handleViewShow = handleViewShow;
    JE.recommendationsPage = { renderForCustomTab: element => part(P, 'renderForCustomTab')(element), showPage, hidePage };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
})();
