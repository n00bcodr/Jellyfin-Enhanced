import { liveFeature } from '../shared/live-feature';
import { spoilerHost } from './host';
import './page-follow';
import './seek-previews';
const { JE, internal, ctx } = spoilerHost();
    const logPrefix = '🪼 Jellyfin Enhanced [SpoilerGuard]:';

    /**
     * Privacy: what gets stricter counts before anything is drawn (`first`). Jellyfin's cards and lists follow by
     * themselves (docs/rewrite/live.md, What Jellyfin keeps); page-follow.ts does the rest of the page.
     */
    const init = liveFeature(JE, {
        name: 'spoiler-guard', first: true, documents: ['spoilerGuard'], answers: true,
        config: ['SpoilerBlurEnabled', 'SpoilerAutoEnableOnFirstPlay', 'SpoilerBlurMode', 'SpoilerBlurIntensity', 'SpoilerBlurArtwork', 'SpoilerBlurTrickplay', 'SpoilerKeep*', 'SpoilerStrip*',
            'SpoilerReplaceTitle', 'SpoilerOverviewPlaceholder', 'SpoilerAdvancedMode', 'SpoilerCurrentSeason*', 'SpoilerNextEpisode*'],
        enabled: () => JE.pluginConfig?.SpoilerBlurEnabled === true,
        start(undo) {
            const open = JE.initialized === true;
            internal.setIdentityCookie();
            internal.injectStyles();
            undo(() => {
                document.getElementById('je-spoiler-guard-styles')?.remove();
                document.querySelectorAll('.je-spoiler-blur-btn, .je-spoiler-pending-btn').forEach(button => { button.remove(); });
            });
            // Nothing is guarded any more, and every reader is told so.
            undo(internal.endState);
            try { undo(internal.installWatchedRefresh()); }
            catch (e) { console.warn(`${logPrefix} watched-state integration failed:`, e); }
            internal.markSeekPreviews();
            const read = internal.startState(open);
            let paused = false;
            void read.then(() => {
                paused = internal.getUserPrefs().Enabled === false;
                if (open) internal.showOnOpenPage();
            });
            // The buttons follow the pause, whether it came from another tab (live) or from this one (its own save).
            internal.syncPause = () => {
                const off = internal.getUserPrefs().Enabled === false;
                if (off === paused) return;
                paused = off;
                if (off) document.querySelectorAll('.je-spoiler-blur-btn, .je-spoiler-pending-btn').forEach(button => button.remove());
                else internal.showOnOpenPage();
            };
            return change => {
                if (change.user) {
                    internal.installWatchedRefresh();
                    internal.markSeekPreviews();
                }
                const listed = change.documents.has('spoilerGuard') || change.user;
                if (listed) internal.takeState(change.stored.spoilerGuard);
                internal.syncPause?.();
                // A list that was saved counts as an answer that may be different, too.
                if (change.config.has('SpoilerAutoEnableOnFirstPlay')) internal.paintPrefs?.();
                if (change.config.size || (change.answers && !listed)) internal.rulesChanged();
            };
        }
    });

    ctx.own.spoilerBlur = {
        init,
        addSpoilerBlurButton: internal.addSpoilerBlurButton,
        isEnabledFor: internal.isEnabledFor,
        isMovieEnabledFor: internal.isMovieEnabledFor,
        isMovieInScope: internal.isMovieInScope,
        isMovieWatched: internal.isMovieWatched,
        isCollectionEnabledFor: internal.isCollectionEnabledFor,
        enableForSeries: internal.enableForSeries,
        disableForSeries: internal.disableForSeries,
        enableForMovie: internal.enableForMovie,
        disableForMovie: internal.disableForMovie,
        enableForCollection: internal.enableForCollection,
        disableForCollection: internal.disableForCollection,
        isTmdbEnabled: internal.isTmdbEnabled,
        enableForTmdb: internal.enableForTmdb,
        disableForTmdb: internal.disableForTmdb,
        hasAnyState: internal.hasAnyState,
        whenLoaded: internal.whenLoaded,
        isLoadOk: internal.isLoadOk,
        isLoaded: internal.isLoaded,
        confirmDisableSpoiler: internal.confirmDisableSpoiler,
        getUserPrefs: internal.getUserPrefs,
        setUserPrefs: internal.setUserPrefs,
        // For seerr's more-info modal and the settings panel (step C4). Read from the registry on each access, as
        // their `JE.internals.spoilerGuard?.<member>` reads did.
        get appendSeerrToggle() { return ctx.own.spoilerGuard?.appendSeerrToggle; },
        get buildSettingsHtml() { return ctx.own.spoilerGuard?.buildSettingsHtml; },
        get wireSettings() { return ctx.own.spoilerGuard?.wireSettings; },
    };

    // pluginConfig is already available when component scripts execute. Starting
    // here makes the state request race alongside later component evaluation;
    // plugin.js calls init again after setup, which then does nothing.
    init();
