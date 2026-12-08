// Build the configuration from the page, save it and apply it to users.
// Part of the configuration page script: see Configuration/page/README.md.

        // A choice the server would read as its opposite ("nothing ticked" is stored the same as "everything") is not
        // saved: the administrator is told what to change.
        function refuseSave(message) {
            throw Object.assign(new Error(message), { jeRefusal: message });
        }

        function maintenanceUserIds(stored) {
            if (!stored || stored === 'all') return [];
            try {
                const ids = JSON.parse(stored);
                return Array.isArray(ids) ? ids : [];
            } catch (e) {
                return [];
            }
        }

        function chosenMaintenanceUsers(stored) {
            const mode = (document.querySelector('input[name="maintenanceModeUsers"]:checked') || {}).value || 'all';
            if (mode === 'all') return 'all';
            if (!document.querySelector('.je-mm-user-cb')) {
                // The user list is still loading or failed: keep the stored selection, if there is one.
                if (maintenanceUserIds(stored).length) return stored;
                refuseSave('Maintenance Mode is set to selected users, but there are none to tick: the list has not loaded, or there are no non-admin users. Choose All users, or try again once the list shows.');
            }
            const checked = Array.from(document.querySelectorAll('.je-mm-user-cb:checked')).map(cb => cb.value);
            if (!checked.length) refuseSave('No users are ticked for Maintenance Mode. Tick at least one, or choose All users, then save again.');
            return JSON.stringify(checked);
        }

        function chosenRatingSources(stored) {
            if (!document.querySelector('#mdblistRatingsSourcesAdmin .je-mdblist-source-toggle')) return stored || '';
            const chosen = computeMdblistRatingsSources();
            if (chosen) return chosen;
            if (document.querySelector('#mdblistRatingsEnabled').checked) refuseSave('No MDBList rating sources are ticked. Tick at least one, or turn MDBList Ratings off, then save again.');
            return stored || '';
        }

        async function buildConfigFromForm() {
            const config = await ApiClient.getPluginConfiguration(pluginId);
            // Checked before anything is changed, so a refused save leaves the page as it was.
            const affectedUsers = chosenMaintenanceUsers(config.MaintenanceModeAffectedUsers);
            const ratingSources = chosenRatingSources(config.MdblistRatingsSources);
            const finalShortcuts = [...defaultShortcuts];
            shortcutOverrides.forEach(override => {
                const index = finalShortcuts.findIndex(s => s.Name === override.Name);
                if (index !== -1) finalShortcuts[index] = override;
            });
            config.Shortcuts = finalShortcuts;
            JEAdmin.collect(config);
            // A timed window switches maintenance off by itself (and another admin or the API can
            // flip it) while this page is open. When the toggle was not touched since it was loaded,
            // keep the server's current value so saving unrelated settings never quietly starts a
            // new window or ends someone else's.
            const mmToggle = document.querySelector('#maintenanceModeEnabled');
            const mmServerEnabled = String(config.MaintenanceModeEnabled === true);
            if (String(mmToggle.checked) === mmToggle.dataset.jeLoaded && mmServerEnabled !== mmToggle.dataset.jeLoaded) {
                mmToggle.checked = config.MaintenanceModeEnabled === true;
            }
            mmToggle.dataset.jeLoaded = String(mmToggle.checked);
            config.MaintenanceModeEnabled = mmToggle.checked;
            config.MaintenanceModeMessage = document.querySelector('#maintenanceModeMessage').value;
            config.MaintenanceModeNotificationMessage = document.querySelector('#maintenanceModeNotificationMessage').value;
            // Clamped (0 .. one year): a value past int range would fail the whole config save.
            config.MaintenanceModeDurationMinutes = Math.min(525600, Math.max(0, parseInt(document.querySelector('#maintenanceModeDurationMinutes').value, 10) || 0));
            config.MaintenanceModeRemindOnPlayback = document.querySelector('#maintenanceModeRemindOnPlayback').checked;
            config.MaintenanceScheduleEnabled = document.querySelector('#maintenanceScheduleEnabled').checked;
            config.MaintenanceScheduleStart = document.querySelector('#maintenanceScheduleStart').value || '00:00';
            config.MaintenanceScheduleEnd = document.querySelector('#maintenanceScheduleEnd').value || '08:00';
            config.MaintenanceScheduleMessage = document.querySelector('#maintenanceScheduleMessage').value;
            config.MaintenanceScheduleNotificationMessage = document.querySelector('#maintenanceScheduleNotificationMessage').value;
            const mmSchedAccounts = document.getElementById('mmSchedAction_accounts').checked;
            const mmSchedRemote   = document.getElementById('mmSchedAction_remote').checked;
            config.MaintenanceScheduleAction = (mmSchedAccounts && mmSchedRemote) ? 'both'
                                             : mmSchedAccounts                    ? 'disable_accounts'
                                             : mmSchedRemote                      ? 'disable_remote'
                                             :                                      'none';
            const mmAccounts = document.getElementById('mmAction_accounts').checked;
            const mmRemote   = document.getElementById('mmAction_remote').checked;
            config.MaintenanceModeAction = (mmAccounts && mmRemote) ? 'both'
                                         : mmAccounts               ? 'disable_accounts'
                                         : mmRemote                 ? 'disable_remote'
                                         :                            'none';
            config.MaintenanceModeAffectedUsers = affectedUsers;
            config.TMDB_API_KEY = document.querySelector('#TMDB_API_KEY').value;
            config.DEFAULT_REGION = document.querySelector('#DEFAULT_REGION').value;
            // Media Tags settings are saved by the Media Tags tab, one field at a time: the
            // fresh configuration read above keeps them as they are.
            config.MdblistRatingsEnabled = document.querySelector('#mdblistRatingsEnabled').checked;
            config.MdblistApiKey = document.querySelector('#mdblistApiKey').value.trim();
            config.MdblistRatingsShowOnItemDetails = document.querySelector('#mdblistRatingsShowOnItemDetails').checked;
            config.MdblistRatingsFetchEnabled = document.querySelector('#mdblistRatingsFetchEnabled').checked;
            config.MdblistFetchReserve = parseInt(document.querySelector('#mdblistFetchReserve').value, 10) || 400;
            config.MdblistRatingsAutoSyncEnabled = document.querySelector('#mdblistRatingsAutoSyncEnabled').checked;
            config.MdblistRatingsOverwriteExisting = document.querySelector('#mdblistRatingsOverwriteExisting').checked;
            config.MdblistCommunityRatingSource = document.querySelector('#mdblistCommunityRatingSource').value;
            config.MdblistCriticRatingSource = document.querySelector('#mdblistCriticRatingSource').value;
            config.MdblistCommunityRatingFallbackSource = document.querySelector('#mdblistCommunityRatingFallbackSource').value;
            config.MdblistCriticRatingFallbackSource = document.querySelector('#mdblistCriticRatingFallbackSource').value;
            config.MdblistRatingsSources = ratingSources;
            config.MdblistRatingsSourceScales = (typeof computeMdblistRatingsSourceScales === 'function') ? computeMdblistRatingsSourceScales() : '';
            config.MdblistRatingsShowPercentSymbol = document.querySelector('#mdblistRatingsShowPercentSymbol').checked;
            config.MdblistRatingsScaleOnPosters = document.querySelector('#mdblistRatingsScaleOnPosters').checked;
            config.MdblistRatingsScale = document.querySelector('#mdblistRatingsScale').value;
            // validate scheme on save. Lines that don't parse as
            // http(s) are dropped with a warning so we never persist garbage
            // like "seerr.local" (no scheme) — which downstream string-concats
            // produce malformed URIs and a confusing UriFormatException buried
            // in logs. Empty textarea remains valid (Seerr can be disabled).
            (function () {
                const raw = (document.querySelector('#jellyseerrUrls').value || '').split('\n').map(u => u.trim()).filter(Boolean);
                const valid = [];
                const invalid = [];
                for (const line of raw) {
                    try {
                        const u = new URL(line);
                        if (u.protocol === 'http:' || u.protocol === 'https:') {
                            valid.push(line);
                        } else {
                            invalid.push(line);
                        }
                    } catch (_) {
                        invalid.push(line);
                    }
                }
                if (invalid.length > 0) {
                    console.warn('Jellyfin Enhanced: dropping invalid Seerr URL(s) on save (must start with http:// or https://):', invalid);
                    if (typeof Dashboard !== 'undefined' && Dashboard.alert) {
                        Dashboard.alert({
                            title: 'Invalid Seerr URL(s)',
                            message: 'These lines were dropped because they do not start with http:// or https://:\n\n' + invalid.join('\n')
                        });
                    }
                }
                config.JellyseerrUrls = valid.join('\n');
            })();
            config.JellyseerrApiKey = (document.querySelector('#JellyseerrApiKey').value || '').replace(/\s/g, '');
            config.JellyseerrUrlMappings = (document.querySelector('#jellyseerrUrlMappings').value || '').split('\n').map(u => u.trim()).filter(Boolean).join('\n');
            config.TMDB_API_KEY = document.querySelector('#jellyseerr_TMDB_API_KEY').value;
            const onStart = document.querySelector('#autoMovieRequestTriggerOnStart').checked;
            const onMinutes = document.querySelector('#autoMovieRequestTriggerOnMinutesWatched').checked;
            if (onStart && onMinutes) {
                config.AutoMovieRequestTriggerType = 'Both';
            } else if (onStart) {
                config.AutoMovieRequestTriggerType = 'OnStart';
            } else if (onMinutes) {
                config.AutoMovieRequestTriggerType = 'OnMinutesWatched';
            } else {
                config.AutoMovieRequestTriggerType = 'OnMinutesWatched'; // Default to minutes watched if nothing selected
            }
            const minutesValue = parseInt(document.querySelector('#autoMovieRequestMinutesWatched').value, 10);
            config.AutoMovieRequestMinutesWatched = isNaN(minutesValue) || minutesValue < 1 ? 20 : Math.min(minutesValue, 180);
            saveAutoMovieChoice(config);
            syncBlockedUsersToHiddenInput();
            config.JellyseerrImportBlockedUsers = document.querySelector('#jellyseerrImportBlockedUsers').value || '';
            const retentionDays = parseInt(document.querySelector('#watchlistMemoryRetentionDays').value);
            config.WatchlistMemoryRetentionDays = isNaN(retentionDays) || retentionDays < 1 ? 365 : Math.min(retentionDays, 3650);
            const seerrScanDebounce = parseInt(document.querySelector('#seerrScanDebounceSeconds').value);
            config.SeerrScanDebounceSeconds = isNaN(seerrScanDebounce) || seerrScanDebounce < 5 ? 60 : Math.min(seerrScanDebounce, 3600);
            config.BookmarksUsePluginPages = document.querySelector('#bookmarksUsePluginPages').checked;
            config.BookmarksUseNativeTab = document.querySelector('#bookmarksUseNativeTab').checked;
            config.BookmarksUseCustomTabs = document.querySelector('#bookmarksUseCustomTabs').checked;
            var __bAutoSave = document.querySelector('#bookmarksAutoCreateCustomTab');
            config.BookmarksAutoCreateCustomTab = !!(__bAutoSave && __bAutoSave.checked);


            // Save multi-instance Sonarr/Radarr
            var arrIncompleteWarnings = saveArrInstances(config);
            if (arrIncompleteWarnings.length > 0) {
                // Surface each incomplete-card or path-mapping warning to the admin before the save completes.
                arrIncompleteWarnings.forEach(function(msg) {
                    Dashboard.alert({ title: '⚠ Check your Sonarr/Radarr instances', message: msg });
                });
            }
            config.DefaultLanguage = document.querySelector('#DefaultLanguage').value || '';
            config.MetadataIconsEnabled = !!document.querySelector('#metadataIconsEnabled').checked;
            // If metadata icons are enabled, ensure icons are shown for Letterboxd and *arr links
            if (config.MetadataIconsEnabled) {
                config.ShowLetterboxdLinkAsText = false;
                config.ShowArrLinksAsText = false;
            }

            // Extras settings

            // Usage Statistics
            config.AnalyticsEnabled = document.querySelector('#analyticsEnabled').checked;
            config.AnalyticsShareFeatureFlags = document.querySelector('#analyticsShareFeatureFlags').checked;
            config.AnalyticsShareUsageCounts = document.querySelector('#analyticsShareUsageCounts').checked;
            config.AnalyticsShareDataSizes = document.querySelector('#analyticsShareDataSizes').checked;
            var analyticsIntervalRaw = parseInt(document.querySelector('#analyticsReportIntervalDays').value, 10);
            config.AnalyticsReportIntervalDays = isNaN(analyticsIntervalRaw) ? 15 : Math.min(30, Math.max(7, analyticsIntervalRaw));
            // Persist "configured" when saving with the master ON, and also
            // when the admin turned it on at any point this session (dataset
            // flag set by the master toggle handler) even if it's off again
            // now — their sub-category choices from that interaction are being
            // saved and must not be re-cascaded over on the next enable.
            if (config.AnalyticsEnabled || document.querySelector('#analyticsEnabled').dataset.jeTouched === '1') {
                config.AnalyticsHasBeenConfigured = true;
            }

            config.ActivityFeedUseNativeTab = document.querySelector('#activityFeedUseNativeTab').checked;
            config.ActivityFeedUsePluginPages = document.querySelector('#activityFeedUsePluginPages').checked;
            config.CatchUpUsePluginPages = document.querySelector('#catchUpUsePluginPages').checked;
            config.CatchUpUseNativeTab = document.querySelector('#catchUpUseNativeTab').checked;
            config.CatchUpUseCustomTabs = document.querySelector('#catchUpUseCustomTabs').checked;
            var __cuAutoSave = document.querySelector('#catchUpAutoCreateCustomTab');
            config.CatchUpAutoCreateCustomTab = !!(__cuAutoSave && __cuAutoSave.checked);
            config.ActivityFeedUseCustomTabs = document.querySelector('#activityFeedUseCustomTabs').checked;
            config.LeavingSoonPageEnabled = document.querySelector('#leavingSoonPageEnabled').checked;
            config.LeavingSoonPageUseNativeTab = document.querySelector('#leavingSoonPageUseNativeTab').checked;
            config.LeavingSoonPageUsePluginPages = document.querySelector('#leavingSoonPageUsePluginPages').checked;
            config.LeavingSoonPageUseCustomTabs = document.querySelector('#leavingSoonPageUseCustomTabs').checked;
            var __lsAutoSave = document.querySelector('#leavingSoonPageAutoCreateCustomTab');
            config.LeavingSoonPageAutoCreateCustomTab = !!(__lsAutoSave && __lsAutoSave.checked);
            var __aAutoSave = document.querySelector('#activityFeedAutoCreateCustomTab');
            config.ActivityFeedAutoCreateCustomTab = !!(__aAutoSave && __aAutoSave.checked);

            // Requests Page settings
            config.DownloadsUsePluginPages = document.querySelector('#downloadsUsePluginPages').checked;
            config.DownloadsUseCustomTabs = document.querySelector('#downloadsUseCustomTabs').checked;
            config.DownloadsUseNativeTab = document.querySelector('#downloadsUseNativeTab').checked;
            var __dAutoSave = document.querySelector('#downloadsAutoCreateCustomTab');
            config.DownloadsAutoCreateCustomTab = !!(__dAutoSave && __dAutoSave.checked);

            // Calendar Page settings
            config.CalendarUseCustomTabs = document.querySelector('#calendarUseCustomTabs').checked;
            config.CalendarUseNativeTab = document.querySelector('#calendarUseNativeTab').checked;
            var __cAutoSave = document.querySelector('#calendarAutoCreateCustomTab');
            config.CalendarAutoCreateCustomTab = !!(__cAutoSave && __cAutoSave.checked);
            config.CalendarUsePluginPages = document.querySelector('#calendarUsePluginPages').checked;

            // Recommendations Page settings
            config.RecommendationsUseNativeTab = document.querySelector('#recommendationsUseNativeTab').checked;
            config.RecommendationsUsePluginPages = document.querySelector('#recommendationsUsePluginPages').checked;
            config.RecommendationsUseCustomTabs = document.querySelector('#recommendationsUseCustomTabs').checked;
            var __rAutoSave = document.querySelector('#recommendationsAutoCreateCustomTab');
            config.RecommendationsAutoCreateCustomTab = !!(__rAutoSave && __rAutoSave.checked);

            // Hidden Content settings
            config.HiddenContentUsePluginPages = document.querySelector('#hiddenContentUsePluginPages').checked;
            config.HiddenContentUseNativeTab = document.querySelector('#hiddenContentUseNativeTab').checked;
            config.HiddenContentUseCustomTabs = document.querySelector('#hiddenContentUseCustomTabs').checked;
            var __hAutoSave = document.querySelector('#hiddenContentAutoCreateCustomTab');
            config.HiddenContentAutoCreateCustomTab = !!(__hAutoSave && __hAutoSave.checked);

            // Spoiler Guard settings
            config.SpoilerBlurEnabled = document.querySelector('#spoilerBlurEnabled').checked;
            var __sbSigmaSave = document.querySelector('#spoilerBlurIntensity');
            if (__sbSigmaSave) {
                var __sbSigmaVal = parseInt(__sbSigmaSave.value, 10);
                if (!isFinite(__sbSigmaVal) || __sbSigmaVal < 5) __sbSigmaVal = 5;
                if (__sbSigmaVal > 100) __sbSigmaVal = 100;
                config.SpoilerBlurIntensity = __sbSigmaVal;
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
                'spoilerBlurStrictRefresh',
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
                var el = document.querySelector('#' + id);
                if (!el) return;
                var pascal = id.charAt(0).toUpperCase() + id.slice(1);
                config[pascal] = !!el.checked;
            });
            config.SpoilerAutoEnableLibraryIds = collectSpoilerAutoEnableLibraries();
            var __sbCastModeSave = document.querySelector('#spoilerStripCastMode');
            config.SpoilerStripCastMode = (__sbCastModeSave && __sbCastModeSave.value === 'All') ? 'All' : 'GuestStars';
            var __sbModeSave = document.querySelector('#spoilerBlurMode');
            config.SpoilerBlurMode = (__sbModeSave && __sbModeSave.value === 'blur') ? 'blur' : 'hide';
            var __sbPlaceholderSave = document.querySelector('#spoilerOverviewPlaceholder');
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


            // Carry the cached "JE owns this Custom Tabs entry" flags through any
            // round-trip; sync may overwrite specific keys after computing actions.
            CUSTOM_TAB_MANAGED_ENTRIES.forEach(function(entry) {
                config[entry.ownedKey] = _jeCustomTabOwnedCache[entry.ownedKey] === true;
            });

            return config;
        }

        /**
         * Run sync, then if any owned-flag updates were produced, persist them
         * back to JE config in a second write so future saves see the new state.
         * Returns the (possibly downgraded) sync result so the caller can surface
         * any failure to the admin.
         *
         * Cache discipline: `_jeCustomTabOwnedCache` is mutated ONLY after the
         * server confirms the owned-flag write. On failure we re-read the live
         * config and restore the cache to ground truth — otherwise a partial
         * write would leave the in-memory cache disagreeing with what the next
         * page-load will see, causing JE to silently orphan its own tabs on
         * future cleanup. The downgraded result tells `saveConfig` to surface
         * the partial-success to the admin.
         */
        async function runCustomTabsSync(config) {
            const syncResult = await syncAllManagedCustomTabs(config);
            if (!syncResult || !Array.isArray(syncResult.ownedUpdates) || syncResult.ownedUpdates.length === 0) {
                return syncResult;
            }
            // Detect changes against the cache, but DO NOT mutate the cache yet.
            const pendingUpdates = syncResult.ownedUpdates.filter(function(u) {
                return _jeCustomTabOwnedCache[u.ownedKey] !== u.value;
            });
            if (pendingUpdates.length === 0) {
                return syncResult;
            }
            // Narrow second-write: fetch the latest config from the server first,
            // then apply ONLY the owned-flag delta. This minimizes the race window
            // where an interleaving save (double-click, "Apply to all users", or
            // a concurrent admin in another browser tab) would otherwise be lost
            // if we replayed the form's stale snapshot on top. Any unrelated
            // fields the other save wrote are preserved because we only mutate
            // the `*CustomTabJeOwned` keys on the fresh copy.
            let fresh;
            try {
                fresh = await ApiClient.getPluginConfiguration(pluginId);
            } catch (fetchErr) {
                console.error('[JE] Could not re-fetch config for owned-flag persist:', fetchErr);
                fresh = null;
            }
            const target = fresh || config; // fall back to form state if fetch fails
            pendingUpdates.forEach(function(u) { target[u.ownedKey] = u.value; });
            try {
                await ApiClient.updatePluginConfiguration(pluginId, target);
                // Server confirmed — commit cache.
                pendingUpdates.forEach(function(u) {
                    _jeCustomTabOwnedCache[u.ownedKey] = u.value;
                });
                return syncResult;
            } catch (persistErr) {
                console.error('[JE] Failed to persist Custom Tabs owned-flag updates:', persistErr);
                // Roll cache back to ground truth so the next save's plan
                // computes against the actual server state, not a poisoned cache.
                try {
                    const fresh = await ApiClient.getPluginConfiguration(pluginId);
                    CUSTOM_TAB_MANAGED_ENTRIES.forEach(function(entry) {
                        _jeCustomTabOwnedCache[entry.ownedKey] = fresh[entry.ownedKey] === true;
                    });
                } catch (reloadErr) {
                    console.error('[JE] Cache rollback after owned-flag persist failure also failed:', reloadErr);
                }
                // Downgrade the result so saveConfig's check surfaces the partial.
                // The recovery message has to be specific because the trivial "re-save"
                // path does not actually repair the state: post-rollback the cache and
                // server agree on owned=false, the CT entry exists, and the next sync's
                // shouldExist+entry-exists branch will preserve owned=false (no second
                // write fires). Real recovery is to delete the CT entry from the
                // Custom Tabs plugin UI and then re-save here so the next sync ADDs
                // a fresh entry and stamps it owned=true.
                return Object.assign({}, syncResult, {
                    ok: false,
                    status: 'partial',
                    detail: (syncResult.detail ? syncResult.detail + ': ' : '') +
                            "Custom Tabs has the new entry, but Jellyfin Enhanced could not save its ownership record. " +
                            "JE will not be able to clean this entry up on a later toggle change. " +
                            "To restore JE management: open the Custom Tabs plugin, delete the JE-managed entry there, then save this page again; JE will recreate it and record ownership properly."
                });
            }
        }

        // Re-entrancy guard. `Dashboard.showLoadingMsg()` provides only a visual
        // overlay, not an input block, so two rapid Enter presses or a second
        // click on the save dock can still fire saveConfig in parallel — the
        // second one's `buildConfigFromForm` reads a server state that the
        // first one has already mutated, and Save#1's deferred owned-flag write
        // (step 2) can land after Save#2 and silently revert the admin's
        // between-save form changes. Treat saves as serial.
        var _jeSaveInFlight = false;

        /**
         * Save the form (submit, the save dock, Seerr's user import). Inside jeHoldMediaTags: Media Tags
         * changes not saved yet go first, and the ones made meanwhile wait until this write is done.
         * @param {Event} e
         * @returns {Promise<boolean>}
         */
        function saveConfig(e) {
            e.preventDefault();
            return jeHoldMediaTags(() => saveConfigNow(e));
        }

        async function saveConfigNow(e) {
            e.preventDefault();
            if (_jeSaveInFlight) return false;
            _jeSaveInFlight = true;
            let saved = false;
            enforceTabExclusivity();
            Dashboard.showLoadingMsg();
            var saveBtns = document.querySelectorAll('.je-save-dock-btn');
            saveBtns.forEach(function(b) { b.disabled = true; });

            try {
                const config = await buildConfigFromForm();
                const result = await ApiClient.updatePluginConfiguration(pluginId, config);
                saved = true;
                // After JE config is persisted, sync any managed Custom Tabs entries.
                // We surface non-OK results to the admin via Dashboard.alert so a
                // partial failure doesn't hide behind the green "saved" toast.
                const syncResult = await runCustomTabsSync(config);

                // Apply maintenance mode: enable/disable users to match the toggle
                try {
                    if (config.MaintenanceModeEnabled) {
                        const affectedIds = config.MaintenanceModeAffectedUsers === 'all'
                            ? []
                            : JSON.parse(config.MaintenanceModeAffectedUsers || '[]');
                        await ApiClient.ajax({
                            type: 'POST',
                            url: ApiClient.getUrl('/JellyfinEnhanced/MaintenanceMode/Enable'),
                            contentType: 'application/json',
                            data: JSON.stringify({
                                message: config.MaintenanceModeMessage || '',
                                notificationMessage: config.MaintenanceModeNotificationMessage || '',
                                durationMinutes: config.MaintenanceModeDurationMinutes || 0,
                                action: config.MaintenanceModeAction || 'disable_accounts',
                                affectedUserIds: affectedIds
                            })
                        });
                        // Broadcast a native Jellyfin message to all active sessions
                        // (reaches non-web clients like TV apps too — works regardless of Active Streams setting)
                        const mmMsg = (config.MaintenanceModeNotificationMessage || '').trim()
                            || (config.MaintenanceModeMessage || '').trim()
                            || 'Server maintenance is starting. Please finish up and try again later.';
                        try {
                            await ApiClient.ajax({
                                type: 'POST',
                                url: ApiClient.getUrl('/JellyfinEnhanced/MaintenanceMode/Broadcast'),
                                contentType: 'application/json',
                                data: JSON.stringify({
                                    header: 'Server Maintenance',
                                    text: mmMsg,
                                    timeoutMs: 30000
                                })
                            });
                        } catch (bcErr) {
                            console.warn('[JE] Maintenance broadcast failed (no active sessions?):', bcErr);
                        }
                    } else {
                        // With the daily schedule on, "manual off" must leave a scheduled window running;
                        // with it off, nothing should be active, so end a scheduled window right away too.
                        await ApiClient.ajax({
                            type: 'POST',
                            url: ApiClient.getUrl('/JellyfinEnhanced/MaintenanceMode/Disable', {
                                includeScheduled: !config.MaintenanceScheduleEnabled
                            })
                        });
                    }
                } catch (mmErr) {
                    console.warn('[JE] Maintenance mode apply failed:', mmErr);
                }

                Dashboard.processPluginConfigurationUpdateResult(result);
                // The form now is the just-saved state, so re-snapshot immediately.
                jeMarkSaved();
                if (syncResult && syncResult.ok === false) {
                    try {
                        Dashboard.alert({
                            title: 'Custom Tabs sync issue',
                            message: 'Your Jellyfin Enhanced settings were saved, but the Custom Tabs entry could not be updated.\n\n' +
                                     (syncResult.detail || 'See browser console for details.')
                        });
                    } catch (alertErr) { console.warn('[JE] Dashboard.alert threw:', alertErr); }
                }
            } catch (saveErr) {
                Dashboard.hideLoadingMsg();
                console.error('[JE] saveConfig failed:', saveErr);
                try {
                    Dashboard.alert({
                        title: 'Save failed',
                        message: saveErr.jeRefusal || 'Could not save Jellyfin Enhanced settings. Check the browser console and server logs, then try again.'
                    });
                } catch (alertErr) { console.warn('[JE] Dashboard.alert threw:', alertErr); }
            } finally {
                _jeSaveInFlight = false;
                saveBtns.forEach(function(b) { b.disabled = false; });
            }
            return saved;
        }

        // Apply only the changed per-user settings to every user (backend copies just those properties).
        JEAdmin.onDocument('jea-apply-selected', (e) => jeHoldMediaTags(async () => {
            const props = (e.detail && e.detail.props) || [];
            const labels = (e.detail && e.detail.labels) || [];
            if (!props.length) return;
            const ok = await JEAdmin.confirm('Apply these settings to every user?\n\n<ul>' + labels.map((l) => '<li>' + l.replace(/</g, '&lt;') + '</li>').join('') + '</ul>\nThis saves your configuration first. Only these settings change; every other personal setting stays as it is.', 'Apply to all users');
            if (!ok) return;
            Dashboard.showLoadingMsg();
            try {
                const config = await buildConfigFromForm();
                await ApiClient.updatePluginConfiguration(pluginId, config);
                jeMarkSaved();
                await runCustomTabsSync(config);
                const r = await ApiClient.ajax({
                    type: 'POST',
                    url: ApiClient.getUrl('/JellyfinEnhanced/apply-user-settings'),
                    contentType: 'application/json',
                    dataType: 'json',
                    data: JSON.stringify({ properties: props })
                });
                Dashboard.hideLoadingMsg();
                JEAdmin.markApplied();
                let msg = 'Applied ' + r.applied + ' setting(s) to ' + r.userCount + ' user(s). Users see the change after they refresh.';
                if (r.unsupported && r.unsupported.length) msg += '\n\nNot applied (no personal copy exists): ' + r.unsupported.join(', ');
                Dashboard.alert({ title: 'Applied', message: msg });
            } catch (err) {
                Dashboard.hideLoadingMsg();
                console.error('[JE] apply-user-settings failed:', err);
                Dashboard.alert({ title: 'Error', message: err.jeRefusal || 'Could not apply the settings to all users. Check the server logs for details.' });
            }
        }));

        // Saves current config and applies it to all users (inside jeHoldMediaTags, as Save).
        function resetAllUserSettings() {
            return jeHoldMediaTags(resetAllUserSettingsNow);
        }

        async function resetAllUserSettingsNow() {
            if (await JEAdmin.confirm("Are you sure?\n\nThis saves the current configuration, then copies these Display/Playback/etc. values into every user's Enhanced Panel settings, replacing anything they've customized for themselves. This cannot be undone per-user; each user would have to re-apply their own preferences afterward.")) {
                Dashboard.showLoadingMsg();
                try {
                    // First, save the current configuration
                    const config = await buildConfigFromForm();
                    await ApiClient.updatePluginConfiguration(pluginId, config);
                    jeMarkSaved();

                    // Sync managed Custom Tabs entries — same flow as a normal save,
                    // so "Apply to all users" doesn't silently skip the side-effect.
                    const syncResult = await runCustomTabsSync(config);

                    // Then reset all user settings to match the saved config
                    await ApiClient.ajax({
                        type: 'POST',
                        url: ApiClient.getUrl('/JellyfinEnhanced/reset-all-users-settings'),
                        dataType: 'json'
                    });

                    JEAdmin.markApplied();
                    Dashboard.hideLoadingMsg();
                    let msg = 'Configuration saved and applied to all users successfully!\n\nSettings will take effect after users refresh their browsers.';
                    if (syncResult && syncResult.ok === false) {
                        msg += '\n\n(Custom Tabs sync did not complete: ' + (syncResult.detail || 'see console') + ')';
                    }
                    Dashboard.alert({ title: 'Success', message: msg });
                } catch (e) {
                    Dashboard.hideLoadingMsg();
                    console.error('Failed to save and apply settings:', e);
                    Dashboard.alert({
                        title: 'Error',
                        message: e.jeRefusal || 'Failed to save and apply settings to all users. Check server logs for details.'
                    });
                }
            }
        }
