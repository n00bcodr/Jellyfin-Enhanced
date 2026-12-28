import { AUTO_MOVIE_CHOICE, serviceOf, waitsForApply } from '../domain/setting-policy';
import type { IncompleteInstance } from './arr';
import type { PageModules } from './modules';
import { NOBODY_TICKED, autoMovieTrigger, clampedInt, httpUrls, lines, maintenanceAction, maintenanceUserIds } from '../domain/config-values';
import { text } from '../domain/config';
import { shortcutsToJson } from '../domain/shortcuts';
import { parseHttpUrl } from '../../../core/http-url';
import { isPicked, ofAnotherSeerr } from './auto-movie';
import { asControl, asInput, needControl, needHtml, needInput } from './dom';
import type { AdminConfig } from '../domain/config';
import type { AlertOptions } from './types';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type FormValuesDeps = Pick<PageModules, 'context' | 'arr' | 'blockedUsers' | 'displayCards' | 'maintenance' | 'settingLabels' | 'shortcuts' | 'spoiler' | 'trustedUsers'>;

/** What reading the controls has to tell the administrator. */
export interface FormNotes {
    /**
     * What is not saved because nothing could work with it, or the server would read it as its opposite. The stored value
     * is kept, but an address counts as it was typed: it waits, goes and comes back together with the key typed for it.
     * So do the users chosen for maintenance mode. What is kept like this must wait for Apply, or it would be saved.
     */
    refused: Array<{ setting: string; reason: string }>;
    /** What is dropped from a setting that waits for Apply; shown when it is applied. */
    warnings: AlertOptions[];
    /** Sonarr and Radarr instances with something missing or wrong: a change of their list is not applied until they are complete. */
    incomplete: IncompleteInstance[];
}

/** The changed instances among these settings that have something missing or wrong. */
export function unfinished(names: readonly string[], found: FormNotes): IncompleteInstance[] {
    return found.incomplete.filter(({ setting }) => names.includes(setting));
}

/** Those of these settings that can be applied: a mistyped address holds back its key, and nothing of another service. */
export function appliable(names: readonly string[], found: FormNotes): string[] {
    const held = [...found.refused, ...unfinished(names, found)].map(({ setting }) => setting).filter(waitsForApply);
    const services = new Set(held.map(serviceOf));
    return names.filter(name => !services.has(serviceOf(name)));
}

/** Settings that are one address. Without http:// in front the server reaches nothing there, and a link to it leads nowhere. */
export const ADDRESSES = ['BazarrUrl', 'ShokoUrl', 'ReviewTranslationUrl'];

export function createFormValues(m: FormValuesDeps) {
    const { JEAdmin } = m.context;

        // "Nothing ticked" is stored the same as "everything", so such a choice is not saved: the administrator is told what
        // to change. The rating sources stay as they are stored; the users wait with nobody ticked, also when the page was
        // left, together with the other maintenance settings: those would otherwise be applied for everybody.

        // Until the user list has loaded there are no boxes to read, and "[]" would mean every non-admin user.
        function chosenMaintenanceUsers(stored: string, notes: FormNotes): string {
            const mode = (asControl(document.querySelector('input[name="maintenanceModeUsers"]:checked')) || {}).value || 'all';
            if (mode === 'all') return 'all';
            const refuse = (reason: string): string => {
                notes.refused.push({ setting: 'MaintenanceModeAffectedUsers', reason });
                return NOBODY_TICKED;
            };
            if (!m.maintenance.usersLoaded || !document.querySelector('.je-mm-user-cb')) {
                // The user list is still loading, failed or is empty: keep the selection it was to show, if there is one.
                const selection = needHtml(document.getElementById('je-mm-user-list')).dataset.preselect || stored;
                if (maintenanceUserIds(selection).length) return selection;
                return refuse(selection === NOBODY_TICKED ? 'No users are ticked for Maintenance Mode. Tick at least one once the list shows, or choose All users.' : 'Maintenance Mode is set to selected users, but there are none to tick: the list has not loaded, or there are no non-admin users. Choose All users, or try again once the list shows.');
            }
            const checked = Array.from(document.querySelectorAll<HTMLInputElement>('.je-mm-user-cb:checked')).map(cb => cb.value);
            return checked.length ? JSON.stringify(checked) : refuse('No users are ticked for Maintenance Mode. Tick at least one, or choose All users.');
        }

        function chosenRatingSources(stored: string, notes: FormNotes): string {
            if (!document.querySelector('#mdblistRatingsSourcesAdmin .je-mdblist-source-toggle')) return stored;
            const chosen = m.displayCards.computeMdblistRatingsSources();
            if (chosen) return chosen === m.displayCards.ALL_RATING_SOURCES ? '' : chosen;
            if (!m.displayCards.ratingsRowLacks()) notes.refused.push({ setting: 'MdblistRatingsSources', reason: 'No MDBList rating sources are ticked. Tick at least one, or turn MDBList Ratings off.' });
            return stored;
        }

        /** An address without http:// in front is none to the server, which would then have no Seerr at all. */
        function typedSeerrUrls(stored: string, notes: FormNotes): string {
            const typed = lines(needControl(document.querySelector('#jellyseerrUrls')).value);
            const { valid, invalid } = httpUrls(typed);
            const before = lines(stored);
            const mistyped = invalid.filter(line => !before.includes(line));
            if (mistyped.length) {
                notes.refused.push({ setting: 'JellyseerrUrls', reason: `Seerr URL(s) not saved: ${mistyped.join(', ')} is not an address that starts with http:// or https://.` });
                return typed.join('\n');
            }
            // Stored by an older version, and of no use since: gone with the next change of this setting.
            if (invalid.length) notes.warnings.push({ title: 'Invalid Seerr URL(s)', message: 'These lines were dropped because they are not addresses that start with http:// or https://:\n\n' + invalid.join('\n') });
            return valid.join('\n');
        }

        /**
         * The configuration the controls amount to, over the stored one. A control that does not show its setting yet (a
         * list still loading, or one that failed) leaves the stored value.
         */
        function readForm(stored: Readonly<AdminConfig>, notes: FormNotes) : AdminConfig {
            const config: AdminConfig = { ...stored };
            const affectedUsers = chosenMaintenanceUsers(text(config.MaintenanceModeAffectedUsers), notes);
            const ratingSources = chosenRatingSources(text(config.MdblistRatingsSources), notes);
            const seerrUrls = typedSeerrUrls(text(config.JellyseerrUrls), notes);
            const finalShortcuts = [...m.shortcuts.defaultShortcuts];
            m.shortcuts.shortcutOverrides.forEach(override => {
                const index = finalShortcuts.findIndex(s => s.Name === override.Name);
                if (index !== -1) finalShortcuts[index] = override;
            });
            config.Shortcuts = shortcutsToJson(finalShortcuts);
            JEAdmin.collect(config);
            for (const name of ADDRESSES) {
                const typed = text(config[name]).trim();
                if (!typed || parseHttpUrl(typed) || typed === text(stored[name]).trim()) continue;
                // Only linked to, so it can also be a path on Jellyfin's own address.
                if (name === 'BazarrUrl' && typed.startsWith('/')) continue;
                notes.refused.push({ setting: name, reason: `${m.settingLabels.labelOf(name)} not saved: ${typed} is not an address that starts with http:// or https://.` });
            }
            // A timed window switches maintenance off by itself (and another admin or the API can
            // flip it) while this page is open. When the toggle was not touched since it was loaded,
            // keep the server's current value so saving unrelated settings never quietly starts a
            // new window or ends someone else's.
            const mmToggle = needInput(document.querySelector('#maintenanceModeEnabled'));
            const mmServerEnabled = String(config.MaintenanceModeEnabled === true);
            if (String(mmToggle.checked) === mmToggle.dataset.jeLoaded && mmServerEnabled !== mmToggle.dataset.jeLoaded) {
                mmToggle.checked = config.MaintenanceModeEnabled === true;
                mmToggle.dataset.jeLoaded = mmServerEnabled;
            }
            config.MaintenanceModeEnabled = mmToggle.checked;
            config.MaintenanceModeMessage = needControl(document.querySelector('#maintenanceModeMessage')).value;
            config.MaintenanceModeNotificationMessage = needControl(document.querySelector('#maintenanceModeNotificationMessage')).value;
            // Clamped (0 .. one year): a value past int range would fail the whole config save.
            config.MaintenanceModeDurationMinutes = Math.min(525600, Math.max(0, parseInt(needControl(document.querySelector('#maintenanceModeDurationMinutes')).value, 10) || 0));
            config.MaintenanceModeRemindOnPlayback = needInput(document.querySelector('#maintenanceModeRemindOnPlayback')).checked;
            config.MaintenanceScheduleEnabled = needInput(document.querySelector('#maintenanceScheduleEnabled')).checked;
            config.MaintenanceScheduleStart = needControl(document.querySelector('#maintenanceScheduleStart')).value || '00:00';
            config.MaintenanceScheduleEnd = needControl(document.querySelector('#maintenanceScheduleEnd')).value || '08:00';
            config.MaintenanceScheduleMessage = needControl(document.querySelector('#maintenanceScheduleMessage')).value;
            config.MaintenanceScheduleNotificationMessage = needControl(document.querySelector('#maintenanceScheduleNotificationMessage')).value;
            const mmSchedAccounts = needInput(document.getElementById('mmSchedAction_accounts')).checked;
            const mmSchedRemote   = needInput(document.getElementById('mmSchedAction_remote')).checked;
            config.MaintenanceScheduleAction = maintenanceAction(mmSchedAccounts, mmSchedRemote);
            const mmAccounts = needInput(document.getElementById('mmAction_accounts')).checked;
            const mmRemote   = needInput(document.getElementById('mmAction_remote')).checked;
            config.MaintenanceModeAction = maintenanceAction(mmAccounts, mmRemote);
            config.MaintenanceModeAffectedUsers = affectedUsers;
            config.TMDB_API_KEY = needControl(document.querySelector('#TMDB_API_KEY')).value;
            config.DEFAULT_REGION = needControl(document.querySelector('#DEFAULT_REGION')).value;
            // Media Tags settings are saved by the Media Tags tab: they stay as they are in `stored`.
            config.MdblistRatingsEnabled = needInput(document.querySelector('#mdblistRatingsEnabled')).checked;
            config.MdblistApiKey = needControl(document.querySelector('#mdblistApiKey')).value.trim();
            config.MdblistRatingsShowOnItemDetails = needInput(document.querySelector('#mdblistRatingsShowOnItemDetails')).checked;
            config.MdblistRatingsFetchEnabled = needInput(document.querySelector('#mdblistRatingsFetchEnabled')).checked;
            config.MdblistFetchReserve = parseInt(needControl(document.querySelector('#mdblistFetchReserve')).value, 10) || 400;
            config.MdblistRatingsAutoSyncEnabled = needInput(document.querySelector('#mdblistRatingsAutoSyncEnabled')).checked;
            config.MdblistRatingsOverwriteExisting = needInput(document.querySelector('#mdblistRatingsOverwriteExisting')).checked;
            config.MdblistCommunityRatingSource = needControl(document.querySelector('#mdblistCommunityRatingSource')).value;
            config.MdblistCriticRatingSource = needControl(document.querySelector('#mdblistCriticRatingSource')).value;
            config.MdblistCommunityRatingFallbackSource = needControl(document.querySelector('#mdblistCommunityRatingFallbackSource')).value;
            config.MdblistCriticRatingFallbackSource = needControl(document.querySelector('#mdblistCriticRatingFallbackSource')).value;
            config.MdblistRatingsSources = ratingSources;
            config.MdblistRatingsSourceScales = m.displayCards.computeMdblistRatingsSourceScales();
            config.MdblistRatingsShowPercentSymbol = needInput(document.querySelector('#mdblistRatingsShowPercentSymbol')).checked;
            config.MdblistRatingsScale = needControl(document.querySelector('#mdblistRatingsScale')).value;
            config.MdblistRatingsScaleOnPosters = needInput(document.querySelector('#mdblistRatingsScaleOnPosters')).checked;
            config.JellyseerrUrls = seerrUrls;
            config.JellyseerrApiKey = (needControl(document.querySelector('#JellyseerrApiKey')).value || '').replace(/\s/g, '');
            config.JellyseerrUrlMappings = (needControl(document.querySelector('#jellyseerrUrlMappings')).value || '').split('\n').map(u => u.trim()).filter(Boolean).join('\n');
            config.TMDB_API_KEY = needControl(document.querySelector('#jellyseerr_TMDB_API_KEY')).value;
            const startSwitch = needInput(document.querySelector('#autoMovieRequestTriggerOnStart')), onStart = startSwitch.checked;
            const onMinutes = needInput(document.querySelector('#autoMovieRequestTriggerOnMinutesWatched')).checked;
            // Neither of them is stored as the second: movies would still be requested with both switches off. (While something
            // else is missing, as the TMDB key, none is requested, and nobody can turn on the switches the sentence names.)
            if (onStart || onMinutes) config.AutoMovieRequestTriggerType = autoMovieTrigger(onStart, onMinutes);
            else if (config.AutoMovieRequestEnabled === true && !startSwitch.disabled) notes.refused.push({ setting: 'AutoMovieRequestTriggerType', reason: 'Automatic movie requests need a trigger: turn on "When movie starts" or "After X minutes watched". To stop them, turn off "Enable Auto Movie Requests".' });
            config.AutoMovieRequestMinutesWatched = clampedInt(needControl(document.querySelector('#autoMovieRequestMinutesWatched')).value, 20, 1, 180);
            // These selects hold a placeholder until Seerr's list for them is in (Seerr down or slow, or the mode
            // not "Custom"): the stored values are then kept. The stored profile and folder
            // belong to the stored server, so for another server the selects' values are saved, and for one of another Seerr too.
            const serverSelect = needControl(document.querySelector('#autoMovieRequestServer'));
            const profileSelect = needControl(document.querySelector('#autoMovieRequestProfile'));
            const folderSelect = needControl(document.querySelector('#autoMovieRequestRootFolder'));
            if (serverSelect.dataset.jeLoaded) {
                const storedServerId = config.AutoMovieRequestCustomServerId;
                const former = ofAnotherSeerr(config, serverSelect.dataset.jeSeerr);
                var serverVal = parseInt(serverSelect.value);
                config.AutoMovieRequestCustomServerId = (!isNaN(serverVal) && serverVal >= 0) ? serverVal : -1;
                if (profileSelect.dataset.jeLoaded || former || config.AutoMovieRequestCustomServerId !== storedServerId) {
                    var profileVal = parseInt(profileSelect.value);
                    config.AutoMovieRequestCustomProfileId = (!isNaN(profileVal) && profileVal > 0) ? profileVal : 0;
                    config.AutoMovieRequestCustomRootFolder = folderSelect.value || '';
                }
                // The Seerr the lists came from, which another tab may have replaced since.
                if ([serverSelect, profileSelect, folderSelect].some(isPicked)) config[AUTO_MOVIE_CHOICE.madeIn] = serverSelect.dataset.jeSeerr ?? '';
            }
            config.JellyseerrImportBlockedUsers = m.blockedUsers.value();
            config.TrustedUsers = m.trustedUsers.value();
            const retentionDays = parseInt(needControl(document.querySelector('#watchlistMemoryRetentionDays')).value);
            config.WatchlistMemoryRetentionDays = isNaN(retentionDays) || retentionDays < 1 ? 365 : Math.min(retentionDays, 3650);
            const seerrScanDebounce = parseInt(needControl(document.querySelector('#seerrScanDebounceSeconds')).value);
            config.SeerrScanDebounceSeconds = isNaN(seerrScanDebounce) || seerrScanDebounce < 5 ? 60 : Math.min(seerrScanDebounce, 3600);
            config.BookmarksUsePluginPages = needInput(document.querySelector('#bookmarksUsePluginPages')).checked;
            config.BookmarksUseNativeTab = needInput(document.querySelector('#bookmarksUseNativeTab')).checked;
            config.BookmarksUseCustomTabs = needInput(document.querySelector('#bookmarksUseCustomTabs')).checked;
            var __bAutoSave = asInput(document.querySelector('#bookmarksAutoCreateCustomTab'));
            config.BookmarksAutoCreateCustomTab = !!(__bAutoSave && __bAutoSave.checked);


            // Save multi-instance Sonarr/Radarr
            const arr = m.arr.saveArrInstances(config);
            notes.incomplete.push(...arr.incomplete);
            for (const message of arr.warnings) notes.warnings.push({ title: '⚠ Check your Sonarr/Radarr instances', message });
            config.DefaultLanguage = needControl(document.querySelector('#DefaultLanguage')).value || '';
            config.MetadataIconsEnabled = !!needInput(document.querySelector('#metadataIconsEnabled')).checked;
            // If metadata icons are enabled, ensure icons are shown for Letterboxd and *arr links
            if (config.MetadataIconsEnabled) {
                config.ShowLetterboxdLinkAsText = false;
                config.ShowArrLinksAsText = false;
            }

            // Extras settings

            // Usage Statistics
            config.AnalyticsEnabled = needInput(document.querySelector('#analyticsEnabled')).checked;
            config.AnalyticsShareFeatureFlags = needInput(document.querySelector('#analyticsShareFeatureFlags')).checked;
            config.AnalyticsShareUsageCounts = needInput(document.querySelector('#analyticsShareUsageCounts')).checked;
            config.AnalyticsShareDataSizes = needInput(document.querySelector('#analyticsShareDataSizes')).checked;
            var analyticsIntervalRaw = parseInt(needControl(document.querySelector('#analyticsReportIntervalDays')).value, 10);
            config.AnalyticsReportIntervalDays = isNaN(analyticsIntervalRaw) ? 15 : Math.min(30, Math.max(7, analyticsIntervalRaw));
            // Persist "configured" when saving with the master ON, and also
            // when the admin turned it on at any point this session (dataset
            // flag set by the master toggle handler) even if it's off again
            // now — their sub-category choices from that interaction are being
            // saved and must not be re-cascaded over on the next enable.
            if (config.AnalyticsEnabled || needHtml(document.querySelector('#analyticsEnabled')).dataset.jeTouched === '1') {
                config.AnalyticsHasBeenConfigured = true;
            }

            config.ActivityFeedUseNativeTab = needInput(document.querySelector('#activityFeedUseNativeTab')).checked;
            config.ActivityFeedUsePluginPages = needInput(document.querySelector('#activityFeedUsePluginPages')).checked;
            config.CatchUpUsePluginPages = needInput(document.querySelector('#catchUpUsePluginPages')).checked;
            config.CatchUpUseNativeTab = needInput(document.querySelector('#catchUpUseNativeTab')).checked;
            config.CatchUpUseCustomTabs = needInput(document.querySelector('#catchUpUseCustomTabs')).checked;
            var __cuAutoSave = asInput(document.querySelector('#catchUpAutoCreateCustomTab'));
            config.CatchUpAutoCreateCustomTab = !!(__cuAutoSave && __cuAutoSave.checked);
            config.ActivityFeedUseCustomTabs = needInput(document.querySelector('#activityFeedUseCustomTabs')).checked;
            config.LeavingSoonPageUseNativeTab = needInput(document.querySelector('#leavingSoonPageUseNativeTab')).checked;
            config.LeavingSoonPageUsePluginPages = needInput(document.querySelector('#leavingSoonPageUsePluginPages')).checked;
            config.LeavingSoonPageUseCustomTabs = needInput(document.querySelector('#leavingSoonPageUseCustomTabs')).checked;
            var __lsAutoSave = asInput(document.querySelector('#leavingSoonPageAutoCreateCustomTab'));
            config.LeavingSoonPageAutoCreateCustomTab = !!(__lsAutoSave && __lsAutoSave.checked);
            var __aAutoSave = asInput(document.querySelector('#activityFeedAutoCreateCustomTab'));
            config.ActivityFeedAutoCreateCustomTab = !!(__aAutoSave && __aAutoSave.checked);

            // Requests Page settings
            config.DownloadsUsePluginPages = needInput(document.querySelector('#downloadsUsePluginPages')).checked;
            config.DownloadsUseCustomTabs = needInput(document.querySelector('#downloadsUseCustomTabs')).checked;
            config.DownloadsUseNativeTab = needInput(document.querySelector('#downloadsUseNativeTab')).checked;
            var __dAutoSave = asInput(document.querySelector('#downloadsAutoCreateCustomTab'));
            config.DownloadsAutoCreateCustomTab = !!(__dAutoSave && __dAutoSave.checked);

            // Calendar Page settings
            config.CalendarUseCustomTabs = needInput(document.querySelector('#calendarUseCustomTabs')).checked;
            config.CalendarUseNativeTab = needInput(document.querySelector('#calendarUseNativeTab')).checked;
            var __cAutoSave = asInput(document.querySelector('#calendarAutoCreateCustomTab'));
            config.CalendarAutoCreateCustomTab = !!(__cAutoSave && __cAutoSave.checked);
            config.CalendarUsePluginPages = needInput(document.querySelector('#calendarUsePluginPages')).checked;

            // Recommendations Page settings
            config.RecommendationsUseNativeTab = needInput(document.querySelector('#recommendationsUseNativeTab')).checked;
            config.RecommendationsUsePluginPages = needInput(document.querySelector('#recommendationsUsePluginPages')).checked;
            config.RecommendationsUseCustomTabs = needInput(document.querySelector('#recommendationsUseCustomTabs')).checked;
            var __rAutoSave = asInput(document.querySelector('#recommendationsAutoCreateCustomTab'));
            config.RecommendationsAutoCreateCustomTab = !!(__rAutoSave && __rAutoSave.checked);

            // Hidden Content settings
            config.HiddenContentUsePluginPages = needInput(document.querySelector('#hiddenContentUsePluginPages')).checked;
            config.HiddenContentUseNativeTab = needInput(document.querySelector('#hiddenContentUseNativeTab')).checked;
            config.HiddenContentUseCustomTabs = needInput(document.querySelector('#hiddenContentUseCustomTabs')).checked;
            var __hAutoSave = asInput(document.querySelector('#hiddenContentAutoCreateCustomTab'));
            config.HiddenContentAutoCreateCustomTab = !!(__hAutoSave && __hAutoSave.checked);

            // Spoiler Guard settings
            config.SpoilerBlurEnabled = needInput(document.querySelector('#spoilerBlurEnabled')).checked;
            var __sbSigmaSave = asControl(document.querySelector('#spoilerBlurIntensity'));
            if (__sbSigmaSave) {
                var __sbSigmaVal = parseInt(__sbSigmaSave.value, 10);
                // Emptied, it is the default of a new server, as the field's text says.
                config.SpoilerBlurIntensity = isNaN(__sbSigmaVal) ? 40 : Math.min(100, Math.max(5, __sbSigmaVal));
            }
            // Field-strip toggles
            [
                'spoilerStripSeriesOverview', 'spoilerStripOverview',
                'spoilerStripTags', 'spoilerStripChapters',
                'spoilerStripTaglines', 'spoilerStripRatings',
                'spoilerStripPremiereDate',
                'spoilerReplaceTitle', 'spoilerStripCast', 'spoilerStripReviews',
                'spoilerBlurArtwork', 'spoilerAutoEnableOnFirstPlay',
                'spoilerAutoEnableOnSeerrRequest', 'spoilerAutoEnableOnLibraryAdd',
                'spoilerAutoEnableSeries', 'spoilerAutoEnableMovies',
                'spoilerKeepMoviePosters',
                'spoilerKeepSeasonPosters',
                'spoilerKeepEpisodeThumbnails',
                'spoilerBlurTrickplay',
                'spoilerAdvancedMode',
                'spoilerNextEpisodeStripTitle', 'spoilerNextEpisodeStripOverview',
                'spoilerNextEpisodeStripRatings', 'spoilerNextEpisodeStripImage',
                'spoilerCurrentSeasonStripTitle', 'spoilerCurrentSeasonStripOverview',
                'spoilerCurrentSeasonStripRatings',
            ].forEach(function (id) {
                var el = asInput(document.querySelector('#' + id));
                if (!el) return;
                var pascal = id.charAt(0).toUpperCase() + id.slice(1);
                config[pascal] = !!el.checked;
            });
            config.SpoilerAutoEnableLibraryIds = m.spoiler.collectSpoilerAutoEnableLibraries();
            var __sbCastModeSave = asControl(document.querySelector('#spoilerStripCastMode'));
            config.SpoilerStripCastMode = (__sbCastModeSave && __sbCastModeSave.value === 'All') ? 'All' : 'GuestStars';
            var __sbModeSave = asControl(document.querySelector('#spoilerBlurMode'));
            config.SpoilerBlurMode = (__sbModeSave && __sbModeSave.value === 'blur') ? 'blur' : 'hide';
            var __sbPlaceholderSave = asControl(document.querySelector('#spoilerOverviewPlaceholder'));
            if (__sbPlaceholderSave) {
                // Remove every character that could open a tag, attribute or
                // template context so this stored placeholder can't become markup
                // in a JE consumer that uses innerHTML on Overview (the server
                // inserts it into BaseItemDto.Overview; defense-in-depth). A single
                // character-class strip is complete — unlike a tag-shaped regex it
                // can't be bypassed by nested or split tags.
                var __raw = (__sbPlaceholderSave.value || 'Spoiler Guard activated').slice(0, 200);
                __raw = __raw.replace(/[<>"'`]/g, '');
                config.SpoilerOverviewPlaceholder = __raw || 'Spoiler Guard activated';
            }
            return config;
        }

        /** Maintenance mode was saved this way: from now on the switch stands for that. */
        function maintenanceStored(on: boolean) : void {
            needHtml(document.querySelector('#maintenanceModeEnabled')).dataset.jeLoaded = String(on);
        }

    return {
        readForm,
        maintenanceStored,
    };
}
