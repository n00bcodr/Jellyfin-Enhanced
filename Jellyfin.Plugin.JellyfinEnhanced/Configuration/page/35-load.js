// Load the configuration into the page.
// Part of the configuration page script: see Configuration/page/README.md.

        function loadConfig() {
            Dashboard.showLoadingMsg();
            // Nothing is saved while the controls are being filled.
            clearTimeout(_jeSaveTimer);
            _jeSaveTimer = null;
            _jeShown = null;
            checkInstalledPlugins();
            return ApiClient.getPluginConfiguration(pluginId).then(async (stored) => {
                // Changes left waiting for Apply are shown over what is stored.
                const kept = jeKept();
                const config = kept ? { ...stored, ...kept.values } : stored;
                CUSTOM_TAB_MANAGED_ENTRIES.forEach(function(entry) {
                    _jeCustomTabOwnedCache[entry.ownedKey] = config[entry.ownedKey] === true;
                });
                const savedShortcuts = (config.Shortcuts && config.Shortcuts.length > 0) ? config.Shortcuts : defaultShortcuts;
                shortcutOverrides = savedShortcuts.filter(saved => {
                    const def = defaultShortcuts.find(d => d.Name === saved.Name);
                    return !def || saved.Key !== def.Key;
                });

                renderOverrides();
                JEAdmin.load(config);

                // Load all other settings
                document.querySelector('#maintenanceModeEnabled').checked = config.MaintenanceModeEnabled || false;
                document.querySelector('#maintenanceModeEnabled').dataset.jeLoaded = String(stored.MaintenanceModeEnabled === true);
                document.querySelector('#maintenanceModeMessage').value = config.MaintenanceModeMessage || '';
                document.querySelector('#maintenanceModeNotificationMessage').value = config.MaintenanceModeNotificationMessage || '';
                document.querySelector('#maintenanceModeDurationMinutes').value = config.MaintenanceModeDurationMinutes || 0;
                document.querySelector('#maintenanceModeRemindOnPlayback').checked = config.MaintenanceModeRemindOnPlayback || false;
                document.querySelector('#maintenanceScheduleEnabled').checked = config.MaintenanceScheduleEnabled || false;
                document.querySelector('#maintenanceScheduleEnabled').closest('fieldset').dispatchEvent(new Event('change')); // let JEAdmin re-sync the collapse
                document.querySelector('#maintenanceScheduleStart').value = config.MaintenanceScheduleStart || '00:00';
                document.querySelector('#maintenanceScheduleEnd').value = config.MaintenanceScheduleEnd || '08:00';
                updateMaintenanceScheduleWarning();
                refreshMaintenanceServerTime();
                document.querySelector('#maintenanceScheduleMessage').value = config.MaintenanceScheduleMessage || '';
                document.querySelector('#maintenanceScheduleNotificationMessage').value = config.MaintenanceScheduleNotificationMessage || '';
                const savedSchedAction = config.MaintenanceScheduleAction || 'none';
                document.getElementById('mmSchedAction_accounts').checked = savedSchedAction === 'disable_accounts' || savedSchedAction === 'both';
                document.getElementById('mmSchedAction_remote').checked   = savedSchedAction === 'disable_remote'   || savedSchedAction === 'both';
                // Restore action checkboxes
                const savedAction = config.MaintenanceModeAction || 'disable_accounts';
                document.getElementById('mmAction_accounts').checked = savedAction === 'disable_accounts' || savedAction === 'both';
                document.getElementById('mmAction_remote').checked   = savedAction === 'disable_remote'   || savedAction === 'both';
                // Restore user selection radio + checkboxes
                const savedUsers = config.MaintenanceModeAffectedUsers || 'all';
                // An empty selection means every user to the server, so it is shown as that.
                const savedUserIds = maintenanceUserIds(savedUsers);
                document.getElementById('je-mm-user-list').dataset.preselect = '';
                if (!savedUserIds.length) {
                    document.querySelector('#mmUsers_all').checked = true;
                    document.getElementById('je-mm-user-list').style.display = 'none';
                } else {
                    document.querySelector('#mmUsers_select').checked = true;
                    document.getElementById('je-mm-user-list').style.display = '';
                    // Preselected IDs will be applied after the user list loads
                    document.getElementById('je-mm-user-list').dataset.preselect = savedUsers;
                }
                loadMaintenanceUsers();
                document.querySelector('#TMDB_API_KEY').value = config.TMDB_API_KEY;
                populateRegionSelect(config.DEFAULT_REGION);
                document.querySelector('#jellyseerr_TMDB_API_KEY').value = config.TMDB_API_KEY;

                // Set up bidirectional sync between TMDB API key fields
                const tmdbKeyField = document.querySelector('#TMDB_API_KEY');
                const jellyseerrTmdbKeyField = document.querySelector('#jellyseerr_TMDB_API_KEY');

                tmdbKeyField.oninput = function() {
                    jellyseerrTmdbKeyField.value = this.value;
                };

                jellyseerrTmdbKeyField.oninput = function() {
                    tmdbKeyField.value = this.value;
                };
                // Media Tags settings live on the Media Tags tab.
                noteMediaTagsConfig(config);
                document.querySelector('#mdblistRatingsEnabled').checked = !!config.MdblistRatingsEnabled;
                document.querySelector('#mdblistApiKey').value = config.MdblistApiKey || '';
                document.querySelector('#mdblistRatingsShowOnItemDetails').checked = config.MdblistRatingsShowOnItemDetails !== false;
                document.querySelector('#mdblistRatingsFetchEnabled').checked = !!config.MdblistRatingsFetchEnabled;
                document.querySelector('#mdblistFetchReserve').value = config.MdblistFetchReserve || 400;
                document.querySelector('#mdblistRatingsAutoSyncEnabled').checked = !!config.MdblistRatingsAutoSyncEnabled;
                document.querySelector('#mdblistRatingsOverwriteExisting').checked = !!config.MdblistRatingsOverwriteExisting;
                document.querySelector('#mdblistCommunityRatingSource').value = config.MdblistCommunityRatingSource || 'tmdb';
                document.querySelector('#mdblistCriticRatingSource').value = config.MdblistCriticRatingSource || 'tomatoes';
                document.querySelector('#mdblistCommunityRatingFallbackSource').value = config.MdblistCommunityRatingFallbackSource || '';
                document.querySelector('#mdblistCriticRatingFallbackSource').value = config.MdblistCriticRatingFallbackSource || '';
                if (typeof renderMdblistSourcesAdmin === 'function') renderMdblistSourcesAdmin(config);
                document.querySelector('#mdblistRatingsShowPercentSymbol').checked = !!config.MdblistRatingsShowPercentSymbol;
                document.querySelector('#mdblistRatingsScaleOnPosters').checked = !!config.MdblistRatingsScaleOnPosters;
                document.querySelector('#mdblistRatingsScale').value = ['10', '5', 'source'].includes(config.MdblistRatingsScale) ? config.MdblistRatingsScale : '100';
                if (config.MdblistApiKey && typeof checkMdblistStatus === 'function') checkMdblistStatus();
                document.querySelector('#jellyseerrUrls').value = config.JellyseerrUrls;
                document.querySelector('#JellyseerrApiKey').value = config.JellyseerrApiKey;
                document.querySelector('#jellyseerrUrlMappings').value = config.JellyseerrUrlMappings || '';
                document.querySelector('#jellyseerr_TMDB_API_KEY').value = config.TMDB_API_KEY;
                const triggerType = config.AutoMovieRequestTriggerType || 'OnMinutesWatched';
                document.querySelector('#autoMovieRequestTriggerOnStart').checked = (triggerType === 'OnStart' || triggerType === 'Both');
                document.querySelector('#autoMovieRequestTriggerOnMinutesWatched').checked = (triggerType === 'OnMinutesWatched' || triggerType === 'Both');
                document.querySelector('#autoMovieRequestMinutesWatched').value = config.AutoMovieRequestMinutesWatched || 20;
                _autoMovieStored = config;
                if ((config.AutoMovieRequestQualityMode || 'default') === 'custom') {
                    document.querySelector('#autoMovieRequestCustomSettings').style.display = 'block';
                    loadAutoMovieRadarrServers();
                }
                document.querySelector('#jellyseerrImportBlockedUsers').value = config.JellyseerrImportBlockedUsers || '';
                loadBlockedUsersList(config.JellyseerrImportBlockedUsers || '');
                document.querySelector('#trustedUsers').value = config.TrustedUsers || '';
                loadTrustedUsersList(config.TrustedUsers || '');
                document.querySelector('#watchlistMemoryRetentionDays').value = config.WatchlistMemoryRetentionDays || 365;
                document.querySelector('#seerrScanDebounceSeconds').value = config.SeerrScanDebounceSeconds || 60;
                document.querySelector('#bookmarksUsePluginPages').checked = config.BookmarksUsePluginPages === true;
                document.querySelector('#bookmarksUseNativeTab').checked = config.BookmarksUseNativeTab === true;
                document.querySelector('#bookmarksUseCustomTabs').checked = config.BookmarksUseCustomTabs === true;
                var __bAuto = document.querySelector('#bookmarksAutoCreateCustomTab');
                if (__bAuto) __bAuto.checked = config.BookmarksAutoCreateCustomTab === true;

                // Load multi-instance Sonarr/Radarr
                loadArrInstances(config);
                selectStoredValue(document.querySelector('#DefaultLanguage'), config.DefaultLanguage || '');
                // Tie icon display settings
                if (config.MetadataIconsEnabled) {
                    // Force icon display where applicable
                    const showLbText = document.querySelector('#showLetterboxdLinkAsText');
                    const showArrText = document.querySelector('#showArrLinksAsText');
                    if (showLbText) showLbText.checked = false;
                    if (showArrText) showArrText.checked = false;
                }

                // Load extras settings

                // Usage Statistics (opt-in analytics)
                (function() {
                    var masterEl = document.querySelector('#analyticsEnabled');
                    var subContainer = document.getElementById('analyticsSubOptionsContainer');
                    var flagsEl = document.querySelector('#analyticsShareFeatureFlags');
                    var countsEl = document.querySelector('#analyticsShareUsageCounts');
                    var sizesEl = document.querySelector('#analyticsShareDataSizes');
                    var intervalEl = document.querySelector('#analyticsReportIntervalDays');
                    var previewBtn = document.getElementById('analyticsPreviewBtn');
                    var previewContainer = document.getElementById('analyticsPreviewContainer');
                    var previewJson = document.getElementById('analyticsPreviewJson');
                    var lastSentEl = document.getElementById('analyticsLastSent');

                    masterEl.checked = config.AnalyticsEnabled || false;
                    masterEl.closest('fieldset').dispatchEvent(new Event('change')); // let JEAdmin re-sync the collapse
                    flagsEl.checked = config.AnalyticsShareFeatureFlags !== false;
                    countsEl.checked = config.AnalyticsShareUsageCounts !== false;
                    sizesEl.checked = config.AnalyticsShareDataSizes !== false;
                    intervalEl.value = config.AnalyticsReportIntervalDays || 15;
                    subContainer.style.display = masterEl.checked ? '' : 'none';

                    if (config.AnalyticsLastReportedAt) {
                        var d = new Date(config.AnalyticsLastReportedAt);
                        lastSentEl.textContent = 'Last report sent: ' + formatDateTimeDMY(d);
                    } else {
                        lastSentEl.textContent = 'No report has been sent yet.';
                    }

                    masterEl.onchange = function() {
                        subContainer.style.display = this.checked ? '' : 'none';
                        // Once the admin has turned the master on this session,
                        // the save handler must persist AnalyticsHasBeenConfigured
                        // EVEN IF the master is off again at save time — otherwise
                        // an enable -> uncheck a category -> disable -> save
                        // sequence stores the unchecks with the flag still false,
                        // and the next session's enable re-cascades all three
                        // over a recorded opt-out. dataset (not a closure var)
                        // because the save handler lives outside this IIFE.
                        if (this.checked) masterEl.dataset.jeTouched = '1';
                        // First time the admin ever turns this on, default every
                        // sub-category to shared; after that, leave their choices alone.
                        if (this.checked && !config.AnalyticsHasBeenConfigured) {
                            flagsEl.checked = true;
                            countsEl.checked = true;
                            sizesEl.checked = true;
                            // One-shot: mark configured on the page copy too, or an
                            // off/on toggle in the same session re-forces all three
                            // and silently reverts a deliberate uncheck (the server
                            // copy only updates on save, the closure never does).
                            config.AnalyticsHasBeenConfigured = true;
                            // The programmatic .checked writes above fire no change
                            // events, so refresh an open preview by hand — it must
                            // never show less than what would now be sent.
                            if (previewContainer.style.display !== 'none') runPreview();
                        }
                    };

                    // Monotonic token: runPreview has several auto-triggers
                    // (button, sub-toggle changes, the first-enable cascade),
                    // and overlapping responses would otherwise race
                    // last-write-wins — the preview could show a payload
                    // contradicting the current checkboxes.
                    var previewSeq = 0;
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
                            previewJson.textContent = JSON.stringify(res.Payload, null, 2);
                            previewContainer.style.display = '';
                        } catch (err) {
                            if (seq !== previewSeq) return; // superseded by a newer preview
                            // ApiClient.ajax rejects with the fetch Response on a
                            // non-2xx (no .message), so build something readable
                            // instead of "[object Response]".
                            var reason = (err && err.message)
                                || (err && err.status ? 'HTTP ' + err.status + (err.statusText ? ' ' + err.statusText : '') : 'check server logs');
                            previewJson.textContent = 'Failed to build preview: ' + reason;
                            previewContainer.style.display = '';
                        } finally {
                            if (seq === previewSeq) previewBtn.disabled = false;
                        }
                    }

                    previewBtn.onclick = runPreview;
                    // Re-run automatically once a preview has been shown, so toggling a
                    // sub-option updates it live instead of looking stuck until re-clicked.
                    [flagsEl, countsEl, sizesEl].forEach(function(el) {
                        el.onchange = function() {
                            if (previewContainer.style.display !== 'none') runPreview();
                        };
                    });
                })();

                document.querySelector('#activityFeedUseNativeTab').checked = config.ActivityFeedUseNativeTab === true;
                document.querySelector('#activityFeedUsePluginPages').checked = config.ActivityFeedUsePluginPages === true;
                document.querySelector('#catchUpUsePluginPages').checked = config.CatchUpUsePluginPages === true;
                document.querySelector('#catchUpUseNativeTab').checked = config.CatchUpUseNativeTab === true;
                document.querySelector('#catchUpUseCustomTabs').checked = config.CatchUpUseCustomTabs === true;
                var __cuAuto = document.querySelector('#catchUpAutoCreateCustomTab');
                if (__cuAuto) __cuAuto.checked = config.CatchUpAutoCreateCustomTab === true;
                document.querySelector('#activityFeedUseCustomTabs').checked = config.ActivityFeedUseCustomTabs === true;
                document.querySelector('#leavingSoonPageEnabled').checked = config.LeavingSoonPageEnabled === true;
                document.querySelector('#leavingSoonPageUseNativeTab').checked = config.LeavingSoonPageUseNativeTab === true;
                document.querySelector('#leavingSoonPageUsePluginPages').checked = config.LeavingSoonPageUsePluginPages === true;
                document.querySelector('#leavingSoonPageUseCustomTabs').checked = config.LeavingSoonPageUseCustomTabs === true;
                var __lsAuto = document.querySelector('#leavingSoonPageAutoCreateCustomTab');
                if (__lsAuto) __lsAuto.checked = config.LeavingSoonPageAutoCreateCustomTab === true;
                var __aAuto = document.querySelector('#activityFeedAutoCreateCustomTab');
                if (__aAuto) __aAuto.checked = config.ActivityFeedAutoCreateCustomTab === true;

                // Requests Page settings
                document.querySelector('#downloadsUsePluginPages').checked = config.DownloadsUsePluginPages !== false;
                document.querySelector('#downloadsUseNativeTab').checked = config.DownloadsUseNativeTab === true;
                document.querySelector('#downloadsUseCustomTabs').checked = config.DownloadsUseCustomTabs === true;
                var __dAuto = document.querySelector('#downloadsAutoCreateCustomTab');
                if (__dAuto) __dAuto.checked = config.DownloadsAutoCreateCustomTab === true;

                // Calendar Page settings
                document.querySelector('#calendarUseCustomTabs').checked = config.CalendarUseCustomTabs === true;
                document.querySelector('#calendarUseNativeTab').checked = config.CalendarUseNativeTab === true;
                var __cAuto = document.querySelector('#calendarAutoCreateCustomTab');
                if (__cAuto) __cAuto.checked = config.CalendarAutoCreateCustomTab === true;
                document.querySelector('#calendarUsePluginPages').checked = config.CalendarUsePluginPages !== false;

                // Recommendations Page settings
                document.querySelector('#recommendationsUseNativeTab').checked = config.RecommendationsUseNativeTab === true;
                document.querySelector('#recommendationsUsePluginPages').checked = config.RecommendationsUsePluginPages === true;
                document.querySelector('#recommendationsUseCustomTabs').checked = config.RecommendationsUseCustomTabs === true;
                var __rAuto = document.querySelector('#recommendationsAutoCreateCustomTab');
                if (__rAuto) __rAuto.checked = config.RecommendationsAutoCreateCustomTab === true;

                // Hidden Content settings
                document.querySelector('#hiddenContentUsePluginPages').checked = config.HiddenContentUsePluginPages === true;
                document.querySelector('#hiddenContentUseNativeTab').checked = config.HiddenContentUseNativeTab === true;
                document.querySelector('#hiddenContentUseCustomTabs').checked = config.HiddenContentUseCustomTabs === true;
                var __hAuto = document.querySelector('#hiddenContentAutoCreateCustomTab');
                if (__hAuto) __hAuto.checked = config.HiddenContentAutoCreateCustomTab === true;

                // Spoiler Guard settings
                document.querySelector('#spoilerBlurEnabled').checked = config.SpoilerBlurEnabled === true;
                var __sbSigma = document.querySelector('#spoilerBlurIntensity');
                if (__sbSigma) __sbSigma.value = (config.SpoilerBlurIntensity >= 5 && config.SpoilerBlurIntensity <= 100) ? config.SpoilerBlurIntensity : 40;
                var __sbMode = document.querySelector('#spoilerBlurMode');
                if (__sbMode) __sbMode.value = (config.SpoilerBlurMode === 'blur') ? 'blur' : 'hide';
                // Field-strip toggles. Defaults match PluginConfiguration:
                // every hide toggle defaults ON (strictest sensible posture
                // when the admin enables Spoiler Guard); the artwork +
                // auto-enable toggles default OFF.
                [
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
                    ['spoilerBlurStrictRefresh',    'SpoilerBlurStrictRefresh',    false],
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
                ].forEach(function (t) {
                    var el = document.querySelector('#' + t[0]);
                    if (!el) return;
                    var v = config[t[1]];
                    el.checked = (v === undefined || v === null) ? t[2] : !!v;
                });
                var __sbCastMode = document.querySelector('#spoilerStripCastMode');
                if (__sbCastMode) __sbCastMode.value = config.SpoilerStripCastMode === 'All' ? 'All' : 'GuestStars';
                var __sbPlaceholder = document.querySelector('#spoilerOverviewPlaceholder');
                if (__sbPlaceholder) __sbPlaceholder.value = config.SpoilerOverviewPlaceholder || 'Spoiler Guard activated';
                renderSpoilerAutoEnableLibraries(config.SpoilerAutoEnableLibraryIds || '');


                // "Don't re-add removed items" (and its retention days) only matter when removals are set to
                // "Seerr decides" or "Never". With "Jellyfin decides" or "Both", a removal in Jellyfin also removes the
                // item from Seerr, so there is nothing left to re-add and both rows are hidden.
                function updateWatchlistMemoryVisibility() {
                    var modeEl = document.querySelector('#watchlistRemovalSync');
                    var toggle = document.querySelector('#preventWatchlistReAddition');
                    var days = document.querySelector('#watchlistMemoryRetentionDays');
                    if (!modeEl || !toggle || !days) return;
                    var applies = modeEl.value === 'seerr' || modeEl.value === 'off';
                    var toggleRow = toggle.closest('.checkboxContainer, .inputContainer, .selectContainer') || toggle.closest('label');
                    var daysRow = days.closest('.inputContainer');
                    if (toggleRow) jeaSetDepHidden(toggleRow, 'preventWatchlistReAddition', !applies);
                    var showDays = applies && toggle.checked;
                    if (daysRow) {
                        daysRow.style.display = showDays ? '' : 'none';
                        jeaSetDepHidden(daysRow, 'watchlistMemoryRetentionDays', !showDays);
                    }
                }

                // Update TMDB-dependent settings after config is loaded
                updateAllDependencies();
                // After the generic dependency pass, so these two rows follow the removal mode as well.
                updateWatchlistMemoryVisibility();
                document.querySelector('#preventWatchlistReAddition').onchange = updateWatchlistMemoryVisibility;
                document.querySelector('#watchlistRemovalSync').onchange = updateWatchlistMemoryVisibility;

                // Refresh the Requests Page requirements banner off freshly-
                // rendered instance cards and loaded Seerr fields.
                updateRequestsRequirementsBanner();

                Dashboard.hideLoadingMsg();
                // Lists still loading keep their stored values, so this is already what the page would save.
                await jeBaseline(stored, kept);
            }).catch((err) => {
                console.error('[JE] Could not load the settings:', err);
                Dashboard.hideLoadingMsg();
                _jeProblem = 'The settings did not load, so changes are not saved. Reload the page.';
                jeRenderChanges();
            });
        }
