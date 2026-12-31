// /js/jellyseerr/discovery/discovery-filter-utils.js
// Shared utilities for the discovery sections, published as JE.discoveryFilter, and the sections' parts
// every discovery entry reads at call time, published in upstream's load order around it:
// JE.discoveryStyles, JE.discoveryBusy, JE.discoveryMenu, JE.discoveryRoles, JE.discoverySection and
// JE.discoveryFilters (one copy each: their state lives only here). Loads after discovery-entry.js, whose fetches
// it passes on, and after the scroll engine, whose card batches it uses.
import { discoveryHost, entryOf, type SeerrDiscoveryHost } from '../host-discovery';
import { createDiscoveryBusy } from './busy';
import { createCardRendering } from './card-rendering';
import { injectDiscoveryStyles } from './discovery-styles';
import { createFilterPanel } from './filter-panel';
import { createDiscoveryMenu } from './menu';
import { createDiscoveryRoles } from './roles';
import { createSay } from './say';
import { createDiscoverySection } from './section';
import { applyFilterVisibility, createControls, injectFilterStyles } from './controls';
import {
    filterByMediaType, FILTER_MODES, hasBothTypes, interleaveArrays, resultHasBothTypes, SORT_OPTIONS
} from './domain';
import { createPageReady } from './page-ready';
import { createSessionCacheFactory } from './session-cache';
import type { DiscoveryFilterFacade } from './types';

/** Assembles the facade from its explicit parts. */
function createDiscoveryFilter(JE: SeerrDiscoveryHost): DiscoveryFilterFacade {
    const storage = () => window.sessionStorage;
    const now = () => Date.now();
    const { fetchWithManagedRequest, fetchTmdbGenreList } = entryOf(JE);
    return {
        MODES: FILTER_MODES, SORT_OPTIONS,
        ...createControls(JE),
        interleaveArrays, filterByMediaType,
        hasBothTypes, resultHasBothTypes,
        fetchWithManagedRequest, fetchTmdbGenreList,
        createSessionCache: createSessionCacheFactory({
            storage, now, userId: () => JE.session?.getUserId?.(), serverId: () => JE.session?.getServerId?.()
        }),
        ...createCardRendering(JE),
        waitForPageReady: createPageReady(JE),
        setupInfiniteScroll(state, selector, loadMore, hasMore, isLoading, options) {
            JE.seamlessScroll?.setupInfiniteScroll(state, selector, loadMore, hasMore, isLoading, options);
        },
        cleanupScrollObserver(state) { JE.seamlessScroll?.cleanupInfiniteScroll(state); },
        applyFilterVisibility
    };
}

(function () {
    'use strict';
    const { JE, api } = discoveryHost();
    const label = createSay(JE);
    injectDiscoveryStyles();
    JE.discoveryStyles = { inject: injectDiscoveryStyles };
    JE.discoveryBusy = createDiscoveryBusy();
    JE.discoveryMenu = createDiscoveryMenu(JE);
    JE.discoveryRoles = createDiscoveryRoles(label);
    JE.discoverySection = createDiscoverySection(JE);
    JE.discoveryFilters = createFilterPanel(JE, label, api);
    injectFilterStyles();
    JE.discoveryFilter = createDiscoveryFilter(JE);
})();
