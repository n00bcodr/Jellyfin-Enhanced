import { installOnce } from './host';
import { host, registry, type HiddenHost } from './host';
import { liveFeature } from '../shared/live-feature';
import { isNamedByGuard } from './model';
/**
 * @file Hidden Content — initialization: wires the modules together and
 * exposes the frozen JE.initializeHiddenContent / JE.hiddenContent surface.
 * Split from hidden-content.js (code motion; body verbatim except the
 * two-line data reset, which moved into resetFromUserConfig() in
 * hidden-content-data.js where the hiddenData closure variable lives).
 * Loads last among the hidden-content-* modules.
 */
(function (JE: HiddenHost) {
    if(!installOnce(JE,'hidden-content-init'))return;
    'use strict';
    const internal = registry(JE, 'hiddenContent');

    const {
        injectCSS,
        setupNativeObserver,
        filterAllNativeCards,
        resetFromUserConfig,
        isHidden,
        isHiddenByTmdbId,
        isHiddenOnSurface,
        hideItem,
        unhideItem,
        unhideTitle,
        confirmAndHide,
        getSettings,
        updateSettings,
        getAllHiddenItems,
        getHiddenCount,
        filterJellyseerrResults,
        filterCalendarEvents,
        filterRequestItems,
        filterNativeCards,
        showUndoToast,
        clearConfirmationSuppression,
        showManagementPanel,
        createItemCard,
        unhideAll,
        addLibraryHideButtons,
        removeLibraryHideButtons,
        refresh,
        takeStored,
        refreshNativeCardVisibility,
        markScopedHidden,
        flushPendingSave,
        fetchHiddenContentUsers,
        fetchUserHiddenItemsForAdmin,
        adminUnhideForUser,
        adminHideForUser,
    } = internal;

    // ============================================================
    // Initialization
    // ============================================================

    /**
     * Loads the list, injects the CSS, filters the cards there are and those that come, and publishes the public API.
     * Hiding is privacy: a change of the switch or of the list counts before anything else is drawn.
     */
    function start(): void {
        resetFromUserConfig();
        injectCSS();
        setupNativeObserver();

        // The cards that were there before JE was: at once, every frame until then can show a hidden title.
        if (getHiddenCount() > 0) filterAllNativeCards();

        // Expose public API
        JE.hiddenContent = {
            isLoadOk:internal.isLoadOk,
            isHidden,
            isHiddenByTmdbId,
            isHiddenOnSurface,
            hideItem,
            unhideItem,
            unhideTitle,
            confirmAndHide,
            getSettings,
            updateSettings,
            getAllHiddenItems,
            getHiddenCount,
            filterJellyseerrResults,
            filterCalendarEvents,
            filterRequestItems,
            filterNativeCards,
            showUndoToast,
            clearConfirmationSuppression,
            showManagementPanel,
            createItemCard,
            unhideAll,
            addLibraryHideButtons,
            removeLibraryHideButtons,
            refresh,
            markScopedHidden,
            flushPendingSave,
            // Admin-only cross-user visibility + editing
            fetchHiddenContentUsers,
            fetchUserHiddenItemsForAdmin,
            adminUnhideForUser,
            adminHideForUser
        };

        console.log(`🪼 Jellyfin Enhanced: Hidden Content initialized (${getHiddenCount()} items hidden)`);
        internal.askIfMissing();
    }

    JE.initializeHiddenContent = liveFeature(JE, {
        name: 'hidden-content', config: ['HiddenContentEnabled'], documents: ['hiddenContent'], first: true,
        enabled: () => JE.pluginConfig?.HiddenContentEnabled !== false,
        start(undo) {
            start();
            undo(() => {
                // Without the API the other features show everything; the cards and buttons here go by getSettings().
                Reflect.deleteProperty(JE, 'hiddenContent');
                removeLibraryHideButtons();
                refreshNativeCardVisibility();
            });
            // The list is asked for again when the names in it may be others now.
            const guardChanged = () => { internal.guardChangedAt = Date.now(); if (getAllHiddenItems().some(isNamedByGuard)) void refresh(); };
            window.addEventListener('je:spoiler-state-changed', guardChanged);
            undo(() => { window.removeEventListener('je:spoiler-state-changed', guardChanged); });
            if (JE.initialized) { refreshNativeCardVisibility(); internal.addLibraryHideButtons(); }
            // Another user's list is read when their data has loaded (hidden-content-data.ts); null is a list that could not be read.
            return change => {
                if (change.user || !change.stored.hiddenContent) return;
                const buttons = JSON.stringify(getSettings());
                takeStored(change.stored.hiddenContent);
                if (JSON.stringify(getSettings()) === buttons) return;
                removeLibraryHideButtons();
                internal.addLibraryHideButtons();
            };
        }
    });
    // On its own: hiding is told first, before the words of another language have been read.
    JE.live?.feature({
        name: 'hidden-content-buttons-words', words: true,
        apply() { if (JE.hiddenContent) { removeLibraryHideButtons(); internal.addLibraryHideButtons(); } }
    });

})(host.JellyfinEnhanced);
