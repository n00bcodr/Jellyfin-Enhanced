import { asObject, shown, standsIn, text, type AdminConfig } from '../domain/config';
import { clientOrigin, startup } from '../../../host/admin-config-host';
import { sameWriteOrigin } from '../domain/write-scope';
import { copiesSaving } from '../page-copy';
import { settingDescriptions } from '../setting-descriptions';
import type { PageModules } from './modules';
import { postSettings } from './settings-post';
import { SEERR } from './auto-movie';
import { failureDescription } from '../domain/http';
import { shortcutEntries } from '../domain/shortcuts';
import { NOBODY_TICKED, maintenanceUserIds, shownMaintenanceUsers } from '../domain/config-values';
import { asControl, asInput, needControl, needHtml, needInput } from './dom';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type LoadDeps = Pick<PageModules, 'context' | 'arr' | 'autoMovie' | 'autosave' | 'blockedUsers' | 'dependencies' | 'displayCards' | 'gatedHelp' | 'locales' | 'maintenance' | 'misc' | 'plugins' | 'regions' | 'shortcuts' | 'spoiler' | 'trustedUsers'>;

/** Settings asked for longer ago than this, on a page that took so long to load, are asked for again. */
const EARLY_LIMIT_MS = 10_000;

/** What the startup script asked for, once, and only for the account that is still signed in. */
function takeEarlySettings(): Promise<AdminConfig> | null {
    const state = startup();
    const early = state?.settings;
    if (!state || !early) return null;
    state.settings = null;
    return performance.now() - early.at < EARLY_LIMIT_MS && sameWriteOrigin(early.origin, clientOrigin()) ? early.answer : null;
}

/** The server cannot read its settings file; the message is its own reason. */
class Unreadable extends Error {}

export function createLoad(m: LoadDeps) {
    const { ApiClient, Dashboard, JEAdmin, lifecycle, pluginId } = m.context;

    let loadSequence = 0;
    let analyticsConfigured = false;
    /**
     * Counts the previews of the usage report asked for (button, a switch, the first enabling, a new reading of the
     * settings): only the answer to the last one is shown, or it could contradict the switches.
     */
    let previewSeq = 0;
    const wired = new Set<string>();
    /** Handlers on the page's own controls: the page reloads its settings every time it is shown. */
    function wireOnce(key: string, wire: () => void): void {
        if (wired.has(key)) return;
        wired.add(key);
        wire();
    }

        /**
         * Fill the controls from the stored configuration.
         * @param names The settings that are stored with another value than the page last read; null when it is to be
         * filled as a whole. Only the lists that show one of them are drawn again: the others keep their place, their
         * open cards and whatever is ticked in them.
         */
        function fill(stored: AdminConfig, names: readonly string[] | null): void {
            const config = m.autosave.filling(stored);
            // A setting edited here keeps the edit, which its controls show already.
            const edited = new Set(names && m.autosave.carrying);
            const others = names && new Set(names.filter(name => !edited.has(name)));
            const redraw = (...settings: readonly string[]): boolean => !others || settings.some(name => others.has(name));
            if (redraw('Shortcuts')) {
                const storedShortcuts = shortcutEntries(config.Shortcuts);
                const savedShortcuts = storedShortcuts.length > 0 ? storedShortcuts : m.shortcuts.defaultShortcuts;
                m.shortcuts.shortcutOverrides = savedShortcuts.filter(saved => {
                    const def = m.shortcuts.defaultShortcuts.find(d => d.Name === saved.Name);
                    return !def || saved.Key !== def.Key;
                });
                m.shortcuts.renderOverrides();
            }
            JEAdmin.load(config, others);

            // Load all other settings
            needInput(document.querySelector('#maintenanceModeEnabled')).checked = !!config.MaintenanceModeEnabled;
            needHtml(document.querySelector('#maintenanceModeEnabled')).dataset.jeLoaded = String(stored.MaintenanceModeEnabled === true);
            needControl(document.querySelector('#maintenanceModeMessage')).value = shown(config.MaintenanceModeMessage || '');
            needControl(document.querySelector('#maintenanceModeNotificationMessage')).value = shown(config.MaintenanceModeNotificationMessage || '');
            needControl(document.querySelector('#maintenanceModeDurationMinutes')).value = shown(config.MaintenanceModeDurationMinutes || 0);
            needInput(document.querySelector('#maintenanceModeRemindOnPlayback')).checked = !!config.MaintenanceModeRemindOnPlayback;
            needInput(document.querySelector('#maintenanceScheduleEnabled')).checked = !!config.MaintenanceScheduleEnabled;
            needControl(document.querySelector('#maintenanceScheduleStart')).value = shown(config.MaintenanceScheduleStart || '00:00');
            needControl(document.querySelector('#maintenanceScheduleEnd')).value = shown(config.MaintenanceScheduleEnd || '08:00');
            m.maintenance.updateMaintenanceScheduleWarning();
            needControl(document.querySelector('#maintenanceScheduleMessage')).value = shown(config.MaintenanceScheduleMessage || '');
            needControl(document.querySelector('#maintenanceScheduleNotificationMessage')).value = shown(config.MaintenanceScheduleNotificationMessage || '');
            const savedSchedAction = config.MaintenanceScheduleAction || 'none';
            needInput(document.getElementById('mmSchedAction_accounts')).checked = savedSchedAction === 'disable_accounts' || savedSchedAction === 'both';
            needInput(document.getElementById('mmSchedAction_remote')).checked   = savedSchedAction === 'disable_remote'   || savedSchedAction === 'both';
            // Restore action checkboxes
            const savedAction = config.MaintenanceModeAction || 'disable_accounts';
            needInput(document.getElementById('mmAction_accounts')).checked = savedAction === 'disable_accounts' || savedAction === 'both';
            needInput(document.getElementById('mmAction_remote')).checked   = savedAction === 'disable_remote'   || savedAction === 'both';
            // Restore user selection radio + checkboxes
            if (redraw('MaintenanceModeAffectedUsers')) {
                const savedUsers = shownMaintenanceUsers(text(config.MaintenanceModeAffectedUsers));
                // An empty selection means every user to the server, so it is shown as that.
                needHtml(document.getElementById('je-mm-user-list')).dataset.preselect = '';
                if (!maintenanceUserIds(savedUsers).length && savedUsers !== NOBODY_TICKED) {
                    needInput(document.querySelector('#mmUsers_all')).checked = true;
                    needHtml(document.getElementById('je-mm-user-list')).style.display = 'none';
                } else {
                    needInput(document.querySelector('#mmUsers_select')).checked = true;
                    needHtml(document.getElementById('je-mm-user-list')).style.display = '';
                    // Preselected IDs will be applied after the user list loads
                    needHtml(document.getElementById('je-mm-user-list')).dataset.preselect = text(savedUsers);
                }
                m.maintenance.showMaintenance();
            }
            needControl(document.querySelector('#TMDB_API_KEY')).value = shown(config.TMDB_API_KEY);
            if (redraw('DEFAULT_REGION')) m.regions.populateRegionSelect(text(config.DEFAULT_REGION));
            needControl(document.querySelector('#jellyseerr_TMDB_API_KEY')).value = shown(config.TMDB_API_KEY);

            // Set up bidirectional sync between TMDB API key fields
            const tmdbKeyField = needControl(document.querySelector('#TMDB_API_KEY'));
            const jellyseerrTmdbKeyField = needControl(document.querySelector('#jellyseerr_TMDB_API_KEY'));

            wireOnce('tmdb-key-sync', () => {
                tmdbKeyField.addEventListener('input', function() {
                    jellyseerrTmdbKeyField.value = tmdbKeyField.value;
                });

                jellyseerrTmdbKeyField.addEventListener('input', function() {
                    tmdbKeyField.value = jellyseerrTmdbKeyField.value;
                });
            });
            // Media Tags settings live on the Media Tags tab.
            m.displayCards.noteMediaTagsConfig(config);
            needInput(document.querySelector('#mdblistRatingsEnabled')).checked = !!config.MdblistRatingsEnabled;
            needControl(document.querySelector('#mdblistApiKey')).value = shown(config.MdblistApiKey || '');
            needInput(document.querySelector('#mdblistRatingsShowOnItemDetails')).checked = config.MdblistRatingsShowOnItemDetails !== false;
            needInput(document.querySelector('#mdblistRatingsFetchEnabled')).checked = !!config.MdblistRatingsFetchEnabled;
            needControl(document.querySelector('#mdblistFetchReserve')).value = shown(config.MdblistFetchReserve || 400);
            needInput(document.querySelector('#mdblistRatingsAutoSyncEnabled')).checked = !!config.MdblistRatingsAutoSyncEnabled;
            needInput(document.querySelector('#mdblistRatingsOverwriteExisting')).checked = !!config.MdblistRatingsOverwriteExisting;
            needControl(document.querySelector('#mdblistCommunityRatingSource')).value = shown(config.MdblistCommunityRatingSource || 'tmdb');
            needControl(document.querySelector('#mdblistCriticRatingSource')).value = shown(config.MdblistCriticRatingSource || 'tomatoes');
            needControl(document.querySelector('#mdblistCommunityRatingFallbackSource')).value = shown(config.MdblistCommunityRatingFallbackSource || '');
            needControl(document.querySelector('#mdblistCriticRatingFallbackSource')).value = shown(config.MdblistCriticRatingFallbackSource || '');
            if (redraw('MdblistRatingsSources', 'MdblistRatingsSourceScales')) m.displayCards.renderMdblistSourcesAdmin(config);
            needInput(document.querySelector('#mdblistRatingsShowPercentSymbol')).checked = !!config.MdblistRatingsShowPercentSymbol;
            needControl(document.querySelector('#mdblistRatingsScale')).value = ['10', '5', 'source'].includes(shown(config.MdblistRatingsScale)) ? shown(config.MdblistRatingsScale) : '100';
            needInput(document.querySelector('#mdblistRatingsScaleOnPosters')).checked = !!config.MdblistRatingsScaleOnPosters;
            if (config.MdblistApiKey && redraw('MdblistApiKey')) m.misc.checkMdblistStatus();
            // What was refused is still in the box, as further down.
            if (redraw('JellyseerrUrls')) needControl(document.querySelector('#jellyseerrUrls')).value = shown(config.JellyseerrUrls);
            needControl(document.querySelector('#JellyseerrApiKey')).value = shown(config.JellyseerrApiKey);
            needControl(document.querySelector('#jellyseerrUrlMappings')).value = shown(config.JellyseerrUrlMappings || '');
            needControl(document.querySelector('#jellyseerr_TMDB_API_KEY')).value = shown(config.TMDB_API_KEY);
            if (redraw('AutoMovieRequestTriggerType')) {
                const triggerType = config.AutoMovieRequestTriggerType || 'OnMinutesWatched';
                needInput(document.querySelector('#autoMovieRequestTriggerOnStart')).checked = (triggerType === 'OnStart' || triggerType === 'Both');
                needInput(document.querySelector('#autoMovieRequestTriggerOnMinutesWatched')).checked = (triggerType === 'OnMinutesWatched' || triggerType === 'Both');
            }
            needControl(document.querySelector('#autoMovieRequestMinutesWatched')).value = shown(config.AutoMovieRequestMinutesWatched || 20);
            if (redraw('AutoMovieRequestQualityMode', 'AutoMovieRequestCustomServerId', 'AutoMovieRequestCustomProfileId', 'AutoMovieRequestCustomRootFolder', 'AutoMovieRequestCustomSeerr', ...SEERR)) {
                const custom = config.AutoMovieRequestQualityMode === 'custom';
                needHtml(document.querySelector('#autoMovieRequestCustomSettings')).style.display = custom ? 'block' : 'none';
                if (custom) m.autoMovie.loadAutoMovieRadarrServers(config);
            }
            if (redraw('JellyseerrImportBlockedUsers')) m.blockedUsers.show(text(config.JellyseerrImportBlockedUsers));
            if (redraw('TrustedUsers')) m.trustedUsers.show(text(config.TrustedUsers));
            needControl(document.querySelector('#watchlistMemoryRetentionDays')).value = shown(config.WatchlistMemoryRetentionDays || 365);
            needControl(document.querySelector('#seerrScanDebounceSeconds')).value = shown(config.SeerrScanDebounceSeconds || 60);
            needInput(document.querySelector('#bookmarksUsePluginPages')).checked = config.BookmarksUsePluginPages === true;
            needInput(document.querySelector('#bookmarksUseNativeTab')).checked = config.BookmarksUseNativeTab === true;
            needInput(document.querySelector('#bookmarksUseCustomTabs')).checked = config.BookmarksUseCustomTabs === true;
            var __bAuto = asInput(document.querySelector('#bookmarksAutoCreateCustomTab'));
            if (__bAuto) __bAuto.checked = config.BookmarksAutoCreateCustomTab === true;

            // Load multi-instance Sonarr/Radarr
            if (!edited.has('SonarrInstances') && redraw('SonarrInstances', 'SonarrUrl', 'SonarrApiKey', 'SonarrUrlMappings')) m.arr.loadArrInstances(config, 'sonarr');
            if (!edited.has('RadarrInstances') && redraw('RadarrInstances', 'RadarrUrl', 'RadarrApiKey', 'RadarrUrlMappings')) m.arr.loadArrInstances(config, 'radarr');
            m.locales.showDefaultLanguage(text(config.DefaultLanguage));
            // Tie icon display settings
            if (config.MetadataIconsEnabled) {
                // Force icon display where applicable
                const showLbText = asInput(document.querySelector('#showLetterboxdLinkAsText'));
                const showArrText = asInput(document.querySelector('#showArrLinksAsText'));
                if (showLbText) showLbText.checked = false;
                if (showArrText) showArrText.checked = false;
            }

            // Load extras settings

            // Usage Statistics (opt-in analytics)
            (function() {
                var masterEl = needInput(document.querySelector('#analyticsEnabled'));
                var subContainer = needHtml(document.getElementById('analyticsSubOptionsContainer'));
                var flagsEl = needInput(document.querySelector('#analyticsShareFeatureFlags'));
                var countsEl = needInput(document.querySelector('#analyticsShareUsageCounts'));
                var sizesEl = needInput(document.querySelector('#analyticsShareDataSizes'));
                var intervalEl = needControl(document.querySelector('#analyticsReportIntervalDays'));
                var previewBtn = needControl(document.getElementById('analyticsPreviewBtn'));
                var previewContainer = needHtml(document.getElementById('analyticsPreviewContainer'));
                var previewJson = needHtml(document.getElementById('analyticsPreviewJson'));
                var lastSentEl = needHtml(document.getElementById('analyticsLastSent'));

                analyticsConfigured = !!config.AnalyticsHasBeenConfigured;
                masterEl.checked = !!config.AnalyticsEnabled;
                if (analyticsConfigured && !stored.AnalyticsHasBeenConfigured) masterEl.dataset.jeTouched = '1';
                else delete masterEl.dataset.jeTouched;
                const selected = (): string => [flagsEl, countsEl, sizesEl].map(box => box.checked).join();
                const selectedBefore = selected();
                flagsEl.checked = config.AnalyticsShareFeatureFlags !== false;
                countsEl.checked = config.AnalyticsShareUsageCounts !== false;
                sizesEl.checked = config.AnalyticsShareDataSizes !== false;
                intervalEl.value = shown(config.AnalyticsReportIntervalDays || 15);
                subContainer.style.display = masterEl.checked ? '' : 'none';

                if (config.AnalyticsLastReportedAt) {
                    var d = new Date(text(config.AnalyticsLastReportedAt));
                    lastSentEl.textContent = 'Last report sent: ' + m.misc.formatDateTimeDMY(d);
                } else {
                    lastSentEl.textContent = 'No report has been sent yet.';
                }

                wireOnce('analytics-master', () => masterEl.addEventListener('change', function() {
                    subContainer.style.display = masterEl.checked ? '' : 'none';
                    // Once the admin has turned the master on this session,
                    // the save handler must persist AnalyticsHasBeenConfigured
                    // EVEN IF the master is off again at save time — otherwise
                    // an enable -> uncheck a category -> disable -> save
                    // sequence stores the unchecks with the flag still false,
                    // and the next session's enable re-cascades all three
                    // over a recorded opt-out. dataset (not a closure var)
                    // because the save handler lives outside this IIFE.
                    if (masterEl.checked) masterEl.dataset.jeTouched = '1';
                    // First time the admin ever turns this on, default every
                    // sub-category to shared; after that, leave their choices alone.
                    if (masterEl.checked && !analyticsConfigured) {
                        flagsEl.checked = true;
                        countsEl.checked = true;
                        sizesEl.checked = true;
                        // One-shot: mark configured on the page copy too, or an
                        // off/on toggle in the same session re-forces all three
                        // and silently reverts a deliberate uncheck (the server
                        // copy only updates on save, the closure never does).
                        analyticsConfigured = true;
                        // The programmatic .checked writes above fire no change
                        // events, so refresh an open preview by hand — it must
                        // never show less than what would now be sent.
                        if (previewed()) runPreview();
                    }
                }));

                /** Whether a preview is on screen, or on its way there: the button is off for that long. */
                var previewed = function(): boolean { return previewContainer.style.display !== 'none' || previewBtn.disabled; };
                async function runPreview() {
                    var seq = ++previewSeq;
                    previewBtn.disabled = true;
                    try {
                        var res = await ApiClient.ajax({
                            type: 'POST',
                            url: ApiClient.getUrl('/JellyfinEnhanced/usage/preview'),
                            data: JSON.stringify({
                                shareFeatureFlags: flagsEl.checked,
                                shareUsageCounts: countsEl.checked,
                                shareDataSizes: sizesEl.checked
                            }),
                            contentType: 'application/json',
                            dataType: 'json'
                        });
                        if (seq !== previewSeq) return; // superseded by a newer preview
                        previewJson.textContent = JSON.stringify(asObject(res).Payload, null, 2);
                        previewContainer.style.display = '';
                    } catch (err) {
                        if (seq !== previewSeq) return; // superseded by a newer preview
                        // ApiClient.ajax rejects with the fetch Response on a
                        // non-2xx (no .message), so build something readable
                        // instead of "[object Response]".
                        var reason = failureDescription(err, 'check server logs');
                        previewJson.textContent = 'Failed to build preview: ' + reason;
                        previewContainer.style.display = '';
                    } finally {
                        if (seq === previewSeq) previewBtn.disabled = false;
                    }
                }

                wireOnce('analytics-preview', () => {
                    previewBtn.addEventListener('click', runPreview);
                    // Re-run automatically once a preview has been shown, so toggling a
                    // sub-option updates it live instead of looking stuck until re-clicked.
                    [flagsEl, countsEl, sizesEl].forEach(function(el) {
                        el.addEventListener('change', function() {
                            if (previewed()) runPreview();
                        });
                    });
                });
                // Discarded here, or changed elsewhere.
                if (previewed() && selected() !== selectedBefore) runPreview();
            })();

            needInput(document.querySelector('#activityFeedUseNativeTab')).checked = config.ActivityFeedUseNativeTab === true;
            needInput(document.querySelector('#activityFeedUsePluginPages')).checked = config.ActivityFeedUsePluginPages === true;
            needInput(document.querySelector('#catchUpUsePluginPages')).checked = config.CatchUpUsePluginPages === true;
            needInput(document.querySelector('#catchUpUseNativeTab')).checked = config.CatchUpUseNativeTab === true;
            needInput(document.querySelector('#catchUpUseCustomTabs')).checked = config.CatchUpUseCustomTabs === true;
            var __cuAuto = asInput(document.querySelector('#catchUpAutoCreateCustomTab'));
            if (__cuAuto) __cuAuto.checked = config.CatchUpAutoCreateCustomTab === true;
            needInput(document.querySelector('#activityFeedUseCustomTabs')).checked = config.ActivityFeedUseCustomTabs === true;
            needInput(document.querySelector('#leavingSoonPageUseNativeTab')).checked = config.LeavingSoonPageUseNativeTab === true;
            needInput(document.querySelector('#leavingSoonPageUsePluginPages')).checked = config.LeavingSoonPageUsePluginPages === true;
            needInput(document.querySelector('#leavingSoonPageUseCustomTabs')).checked = config.LeavingSoonPageUseCustomTabs === true;
            var __lsAuto = asInput(document.querySelector('#leavingSoonPageAutoCreateCustomTab'));
            if (__lsAuto) __lsAuto.checked = config.LeavingSoonPageAutoCreateCustomTab === true;
            var __aAuto = asInput(document.querySelector('#activityFeedAutoCreateCustomTab'));
            if (__aAuto) __aAuto.checked = config.ActivityFeedAutoCreateCustomTab === true;

            // Requests Page settings
            needInput(document.querySelector('#downloadsUsePluginPages')).checked = config.DownloadsUsePluginPages !== false;
            needInput(document.querySelector('#downloadsUseNativeTab')).checked = config.DownloadsUseNativeTab === true;
            needInput(document.querySelector('#downloadsUseCustomTabs')).checked = config.DownloadsUseCustomTabs === true;
            var __dAuto = asInput(document.querySelector('#downloadsAutoCreateCustomTab'));
            if (__dAuto) __dAuto.checked = config.DownloadsAutoCreateCustomTab === true;

            // Calendar Page settings
            needInput(document.querySelector('#calendarUseCustomTabs')).checked = config.CalendarUseCustomTabs === true;
            needInput(document.querySelector('#calendarUseNativeTab')).checked = config.CalendarUseNativeTab === true;
            var __cAuto = asInput(document.querySelector('#calendarAutoCreateCustomTab'));
            if (__cAuto) __cAuto.checked = config.CalendarAutoCreateCustomTab === true;
            needInput(document.querySelector('#calendarUsePluginPages')).checked = config.CalendarUsePluginPages !== false;

            // Recommendations Page settings
            needInput(document.querySelector('#recommendationsUseNativeTab')).checked = config.RecommendationsUseNativeTab === true;
            needInput(document.querySelector('#recommendationsUsePluginPages')).checked = config.RecommendationsUsePluginPages === true;
            needInput(document.querySelector('#recommendationsUseCustomTabs')).checked = config.RecommendationsUseCustomTabs === true;
            var __rAuto = asInput(document.querySelector('#recommendationsAutoCreateCustomTab'));
            if (__rAuto) __rAuto.checked = config.RecommendationsAutoCreateCustomTab === true;

            // Hidden Content settings
            needInput(document.querySelector('#hiddenContentUsePluginPages')).checked = config.HiddenContentUsePluginPages === true;
            needInput(document.querySelector('#hiddenContentUseNativeTab')).checked = config.HiddenContentUseNativeTab === true;
            needInput(document.querySelector('#hiddenContentUseCustomTabs')).checked = config.HiddenContentUseCustomTabs === true;
            var __hAuto = asInput(document.querySelector('#hiddenContentAutoCreateCustomTab'));
            if (__hAuto) __hAuto.checked = config.HiddenContentAutoCreateCustomTab === true;

            // Spoiler Guard settings
            needInput(document.querySelector('#spoilerBlurEnabled')).checked = config.SpoilerBlurEnabled === true;
            var __sbSigma = asControl(document.querySelector('#spoilerBlurIntensity'));
            const blurIntensity = config.SpoilerBlurIntensity;
            if (__sbSigma) __sbSigma.value = (typeof blurIntensity === 'number' && blurIntensity >= 5 && blurIntensity <= 100) ? String(blurIntensity) : '40';
            var __sbMode = asControl(document.querySelector('#spoilerBlurMode'));
            if (__sbMode) __sbMode.value = (config.SpoilerBlurMode === 'blur') ? 'blur' : 'hide';
            // Field-strip toggles. Defaults match PluginConfiguration:
            // every hide toggle defaults ON (strictest sensible posture
            // when the admin enables Spoiler Guard); the artwork +
            // auto-enable toggles default OFF.
            const spoilerToggles: ReadonlyArray<readonly [string, string, boolean]> = [
                // A null value means this config predates the independent
                // Series switch. Mirror the old episode-overview value on
                // first load so upgrading does not silently change policy.
                ['spoilerStripSeriesOverview',  'SpoilerStripSeriesOverview',  config.SpoilerStripOverview !== false],
                ['spoilerStripOverview',        'SpoilerStripOverview',        true],
                ['spoilerStripTags',            'SpoilerStripTags',            true],
                ['spoilerStripChapters',        'SpoilerStripChapters',        true],
                ['spoilerStripTaglines',        'SpoilerStripTaglines',        true],
                ['spoilerStripRatings',         'SpoilerStripRatings',         true],
                ['spoilerStripPremiereDate',    'SpoilerStripPremiereDate',    true],
                ['spoilerReplaceTitle',         'SpoilerReplaceTitle',         true],
                ['spoilerStripCast',            'SpoilerStripCast',            true],
                ['spoilerStripReviews',         'SpoilerStripReviews',         true],
                ['spoilerBlurArtwork',          'SpoilerBlurArtwork',          false],
                ['spoilerAutoEnableOnFirstPlay','SpoilerAutoEnableOnFirstPlay',false],
                ['spoilerAutoEnableOnSeerrRequest','SpoilerAutoEnableOnSeerrRequest',false],
                ['spoilerAutoEnableOnLibraryAdd','SpoilerAutoEnableOnLibraryAdd',false],
                // Auto-enable scope defaults to everything so upgrading
                // doesn't narrow the existing first-play / Seerr modes.
                ['spoilerAutoEnableSeries',     'SpoilerAutoEnableSeries',     true],
                ['spoilerAutoEnableMovies',     'SpoilerAutoEnableMovies',     true],
                ['spoilerKeepMoviePosters',     'SpoilerKeepMoviePosters',     true],
                ['spoilerKeepSeasonPosters',    'SpoilerKeepSeasonPosters',    false],
                ['spoilerKeepEpisodeThumbnails', 'SpoilerKeepEpisodeThumbnails', false],
                ['spoilerBlurTrickplay',        'SpoilerBlurTrickplay',        true],
                // Advanced per-category reveals. The master switch is off
                // for existing installs; the category masks keep the
                // strictest posture except the next-episode title, which
                // is the reveal advanced mode exists for.
                ['spoilerAdvancedMode',              'SpoilerAdvancedMode',              false],
                ['spoilerNextEpisodeStripTitle',     'SpoilerNextEpisodeStripTitle',     false],
                ['spoilerNextEpisodeStripOverview',  'SpoilerNextEpisodeStripOverview',  true],
                ['spoilerNextEpisodeStripRatings',   'SpoilerNextEpisodeStripRatings',   true],
                ['spoilerNextEpisodeStripImage',     'SpoilerNextEpisodeStripImage',     true],
                ['spoilerCurrentSeasonStripTitle',   'SpoilerCurrentSeasonStripTitle',   true],
                ['spoilerCurrentSeasonStripOverview','SpoilerCurrentSeasonStripOverview',true],
                ['spoilerCurrentSeasonStripRatings', 'SpoilerCurrentSeasonStripRatings', true],
            ];
            spoilerToggles.forEach(function (t) {
                var el = asInput(document.querySelector('#' + t[0]));
                if (!el) return;
                var v = config[t[1]];
                el.checked = (v === undefined || v === null) ? t[2] : !!v;
            });
            var __sbCastMode = asControl(document.querySelector('#spoilerStripCastMode'));
            if (__sbCastMode) __sbCastMode.value = shown(config.SpoilerStripCastMode === 'All' ? 'All' : 'GuestStars');
            var __sbPlaceholder = asControl(document.querySelector('#spoilerOverviewPlaceholder'));
            if (__sbPlaceholder) __sbPlaceholder.value = shown(config.SpoilerOverviewPlaceholder || 'Spoiler Guard activated');
            if (redraw('SpoilerAutoEnableLibraryIds')) m.spoiler.renderSpoilerAutoEnableLibraries(text(config.SpoilerAutoEnableLibraryIds));


            // The two "don't re-add" rows follow the removal mode and the toggle (dependencies.ts);
            // updateAllDependencies below sets their initial state.
            wireOnce('watchlist-retention', () => {
                for (const id of ['#preventWatchlistReAddition', '#watchlistRemovalSync']) {
                    needHtml(document.querySelector(id)).addEventListener('change', () => m.dependencies.updateWatchlistMemoryVisibility(settingDescriptions()));
                }
            });

            // Update TMDB-dependent settings after config is loaded
            m.gatedHelp.updateAllDependencies();

            // Refresh the Requests Page requirements banner off freshly-
            // rendered instance cards and loaded Seerr fields.
            m.arr.updateRequestsRequirementsBanner();
        }

        /** Settings were stored elsewhere while the page is in use: show them, and keep every edit that is not saved. */
        function refill(stored: AdminConfig, names: readonly string[]): void {
            fill(stored, names);
            m.autosave.loaded();
        }

        /** The server cannot read its settings file. Who saves is told why, so nothing is saved to hear that. */
        async function readOnceMore(): Promise<AdminConfig> {
            const answer = await postSettings(ApiClient, {});
            // Being asked, the server has looked at the file again.
            const again = await ApiClient.getPluginConfiguration(pluginId);
            if (!standsIn(again)) return again;
            throw new Unreadable(answer.kind === 'refused' ? answer.reason : '');
        }

        /** Fill the controls from the stored configuration. Settles once they show it, or once they cannot. */
        function loadConfig(): Promise<void> {
            // A view set aside has no controls to fill: the ids are another copy's.
            if (lifecycle.disposed) return Promise.resolve();
            const sequence = ++loadSequence;
            // Nothing is saved while the controls are being filled, or from controls that could not be.
            m.autosave.loading();
            Dashboard.showLoadingMsg();
            m.plugins.checkInstalledPlugins();
            const read = (): Promise<AdminConfig> => ApiClient.getPluginConfiguration(pluginId);
            const saving = copiesSaving(() => { if (!lifecycle.disposed) m.autosave.readAgain(); });
            const early = takeEarlySettings();
            const show = (stored: AdminConfig): void | Promise<void> => {
                // A newer load owns the form; a dropped view has no form to fill.
                if (sequence !== loadSequence) return;
                if (lifecycle.disposed) { Dashboard.hideLoadingMsg(); return; }
                // Not what somebody has stored, so not to be shown as that.
                if (standsIn(stored)) return readOnceMore().then(show);
                fill(stored, null);
                m.plugins.setProbeWarning('config', null);
                Dashboard.hideLoadingMsg();
                // Lists still loading keep their stored values, so this is already what the page would save.
                m.autosave.loaded();
            };
            // What another copy is still saving is not in what was asked for early.
            return (saving ? saving.then(read) : early ? early.catch(read) : read()).then(show).catch((err) => {
                if (sequence !== loadSequence) return;
                Dashboard.hideLoadingMsg();
                console.error('🪼 Jellyfin Enhanced: could not read the plugin configuration', err);
                if (lifecycle.disposed) return;
                m.plugins.setProbeWarning('config', err instanceof Unreadable && err.message ? err.message : "Couldn't read the saved settings, so these controls may not show them and changes are not saved. Retry, or reload this page.");
                m.autosave.loadFailed();
            });
        }

    /** Runs this module's start-up work, in the page's original order. */
    function wire(): void {
        // An icon on every setting the usage report carries. The list is the server's own reporting rules (upstream
        // b0a8a963); without it the page simply shows no icons. Right after a reload the first read can fail before the
        // session is ready, so a failed read is tried once more two seconds later (upstream 1952fa31).
        const readReported = (retry: boolean): void => {
            ApiClient.ajax({ type: 'GET', url: ApiClient.getUrl('/JellyfinEnhanced/usage/fields'), dataType: 'json' }).then((names: unknown) => {
                if (lifecycle.disposed || !Array.isArray(names)) return;
                JEAdmin.markAnalytics(names.filter((name): name is string => typeof name === 'string'));
            }, () => {
                // The icons only point at the Usage Statistics card.
                if (retry) lifecycle.timeout(() => readReported(false), 2000);
            });
        };
        readReported(true);
    }

    return {
        wire,
        loadConfig,
        refill,
    };
}
