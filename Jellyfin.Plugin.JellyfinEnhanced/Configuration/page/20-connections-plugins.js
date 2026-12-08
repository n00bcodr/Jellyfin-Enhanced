// Seerr and TMDB connection tests, plugin detection and Custom Tabs entries.
// Part of the configuration page script: see Configuration/page/README.md.

        async function testJellyseerrConnection() {
            const urls = (document.querySelector('#jellyseerrUrls').value || '').split('\n').map(u => u.trim()).filter(Boolean);
            const apiKey = (document.querySelector('#JellyseerrApiKey').value || '').trim();

            if (!urls.length || !apiKey) {
                Dashboard.alert({ title: 'Missing Information', message: 'Please provide at least one Seerr URL and an API key to test the connection.' });
                return;
            }

            const _testToken = (typeof beginConnectionTest === 'function') ? beginConnectionTest() : undefined;
            testJellyseerrBtn.disabled = true;
            jellyseerrStatusIndicator.textContent = 'sync';
            jellyseerrStatusIndicator.classList.add('status-check');
            jellyseerrStatusIndicator.style.color = 'var(--primary-accent-color, #00a4dc)';

            let validated = false;
            let lastError = '';
            for (const url of urls) {
                try {
                    const validationUrl = ApiClient.getUrl(`/JellyfinEnhanced/jellyseerr/validate`, {
                        url: url
                    });

                    const res = await ApiClient.ajax({ type: 'GET', url: validationUrl, dataType: 'json', headers: { 'X-Arr-ApiKey': apiKey } });

                    if (res && res.ok) {
                        validated = true;
                        break;
                    }
                } catch (e) {
                    console.error(`Seerr validation failed for ${url}:`, e);
                    // Jellyfin's ApiClient.ajax rejects with the Response object
                    // (modern fetch), which doesn't expose responseText/responseJSON.
                    // Read the body asynchronously so connectionErrorMessage can
                    // surface the typed code/cfRay/message envelope.
                    if (e && typeof e.json === 'function') {
                        try { e.responseJSON = await e.clone().json(); } catch (_) { /* not JSON */ }
                    }
                    lastError = connectionErrorMessage(e, 'Seerr', url);
                }
            }

            testJellyseerrBtn.disabled = false;
            jellyseerrStatusIndicator.classList.remove('status-check');

            if (validated) {
                jellyseerrStatusIndicator.textContent = 'check_circle';
                jellyseerrStatusIndicator.style.color = '#52b54b';
                try { setConnectionTestResult('seerr', 'ok', 'Connected', _testToken); } catch (e) { /* cache is best-effort */ }
                jeTestAlert({ title: 'Success', message: 'Successfully connected to Seerr!' });
            } else {
                jellyseerrStatusIndicator.textContent = 'error';
                jellyseerrStatusIndicator.style.color = '#dc3545';
                try { setConnectionTestResult('seerr', 'error', (lastError && lastError.length < 80) ? lastError : 'Connection failed', _testToken); } catch (e) { /* cache is best-effort */ }
                jeTestAlert({ title: 'Connection Failed', message: lastError || 'Could not connect to any provided URL.' });
            }
        }

        async function testTmdbConnection(event) {
            const apiKey = (document.querySelector('#TMDB_API_KEY').value || '').trim();

            if (!apiKey) {
                Dashboard.alert({ title: 'Missing Information', message: 'Please provide a TMDB API key to test the connection.' });
                return;
            }

            const _testToken = (typeof beginConnectionTest === 'function') ? beginConnectionTest() : undefined;

            // Determine which status indicator to update based on button context
            const button = event.target.closest('button');
            const statusIndicator = button.parentElement.querySelector('.material-icons') || tmdbStatusIndicator;

            // Disable all test buttons during the test
            const allTestButtons = document.querySelectorAll('.testTmdbBtn');
            allTestButtons.forEach(btn => btn.disabled = true);

            statusIndicator.textContent = 'sync';
            statusIndicator.classList.add('status-check');
            statusIndicator.style.color = 'var(--primary-accent-color, #00a4dc)';

            try {
                const validationUrl = ApiClient.getUrl(`/JellyfinEnhanced/tmdb/validate`, { apiKey: apiKey });
                await ApiClient.ajax({ type: 'GET', url: validationUrl });

                statusIndicator.textContent = 'check_circle';
                statusIndicator.style.color = '#52b54b';
                try { setConnectionTestResult('tmdb', 'ok', 'API key valid', _testToken); } catch (err) { /* cache is best-effort */ }
                jeTestAlert({ title: 'Success', message: 'Successfully connected to TMDB!' });

            } catch (e) {
                console.error('TMDB validation failed:', e);
                var errorMessage;
                if (e.status === 401) {
                    errorMessage = 'The API key is invalid. Check that you copied it correctly.';
                } else if (e.status === 500 || e.status === 0 || !e.status) {
                    errorMessage = 'Could not reach TMDB servers. Check your network connection.';
                } else {
                    errorMessage = 'Connection failed (error ' + e.status + '). Check the key and your network.';
                }

                statusIndicator.textContent = 'error';
                statusIndicator.style.color = '#dc3545';
                try {
                    var shortDetail = e.status === 401 ? 'API key rejected'
                        : (e.status === 500 || e.status === 0 || !e.status) ? 'Unreachable'
                        : 'Error ' + e.status;
                    setConnectionTestResult('tmdb', 'error', shortDetail, _testToken);
                } catch (err) { /* cache is best-effort */ }
                jeTestAlert({ title: 'Connection Failed', message: errorMessage });
            } finally {
                allTestButtons.forEach(btn => btn.disabled = false);
                if (statusIndicator) {
                    statusIndicator.classList.remove('status-check');
                }
            }
        }

        // Plugin detection state.
        //
        // Each `hasX` is tri-state: `null` (not yet probed or probe failed),
        // `true` (installed AND Status === "Active"), `false` (not installed
        // OR installed but disabled). When the plugin is installed-but-
        // disabled, we additionally record it in `_jeDisabledPlugins` so the
        // Optional Dependencies card can surface "Installed (disabled)"
        // instead of the blunt "Not installed".
        var hasPluginPages = null;
        var hasCustomTabs = null;
        var isJellyfin12 = (function() {
            try {
                var version = typeof ApiClient !== 'undefined' && ApiClient.serverVersion && ApiClient.serverVersion();
                return parseInt((version || '').split('.')[0], 10) >= 12;
            } catch (e) {
                return false;
            }
        })();
        var hasIntroSkipper = null;
        var hasTheIntroDb = null;
        var hasInPlayerEpisodePreview = null;
        var hasFileTransformation = null;
        var hasKefinTweaks = null;
        var _jeCurrentPluginVersion = null;
        var _jeDisabledPlugins = {}; // key -> true when installed but Status !== 'Active'
        // Tri-state compat probe result for Custom Tabs:
        //   null           — not yet probed (or Custom Tabs not installed)
        //   'ok'           — /Plugins/.../Configuration returned the expected shape
        //   'incompatible' — config read but shape doesn't match { Tabs:[{Title,ContentHtml}] }
        //   'probe-failed' — HTTP/JSON/auth error reading the config
        var customTabsCompatState = null;

        /**
         * Checks installed plugins (Plugin Pages, Custom Tabs, etc.) and updates
         * dependency state for Plugin Pages / Custom Tabs dependent settings.
         * Called during loadConfig() on page load.
         */
        function checkInstalledPlugins() {
            ApiClient.ajax({
                type: 'GET',
                url: ApiClient.getUrl('/Plugins'),
                dataType: 'json'
            }).then(function(plugins) {
                setProbeWarning('plugins', null);
                // Status-aware plugin lookup. Returns tri-state:
                //   true  → installed AND active
                //   false → either not installed OR disabled
                // When disabled, also records it in _jeDisabledPlugins[key] so
                // the Optional Dependencies card can show "Installed (disabled)".
                _jeDisabledPlugins = {};
                function probe(key, names) {
                    var match = null;
                    var lowered = names.map(function(n) { return n.toLowerCase(); });
                    for (var i = 0; i < plugins.length; i++) {
                        var nm = (plugins[i].Name || '').toLowerCase();
                        if (lowered.indexOf(nm) !== -1) { match = plugins[i]; break; }
                    }
                    if (!match) return false;
                    // Jellyfin returns Status as one of: Active, Disabled, Restart,
                    // NotSupported, Malfunctioned, Superseded. Anything else → log
                    // once and treat as disabled so the dashboard surfaces a warning
                    // rather than silently passing through. Old builds that omit
                    // Status entirely are caught here too — better to see "Installed
                    // but status unknown" than misreport as Active.
                    //
                    // Rendering note: `_jeDisabledPlugins[key]` captures the raw
                    // Status string. The Optional Dependencies dashboard renders
                    // "Installed but disabled in Dashboard > Plugins" for any
                    // non-Active value. That copy is accurate for Disabled but
                    // slightly misleading for Restart ("waiting for server restart")
                    // and Superseded ("replaced by newer version, probably still
                    // usable"). Callers wanting distinct copy per status should
                    // branch on the raw value.
                    var status = match.Status;
                    var active = status === 'Active';
                    if (!active) {
                        _jeDisabledPlugins[key] = status || 'Status unknown';
                        if (status && ['Disabled', 'Restart', 'NotSupported', 'Malfunctioned', 'Superseded'].indexOf(status) === -1) {
                            console.warn('[JE] plugin ' + match.Name + ' has unexpected Status value: ' + JSON.stringify(status));
                        }
                    }
                    return active;
                }
                hasFileTransformation = probe('fileTransformation', ['File Transformation']);
                hasPluginPages        = probe('pluginPages',        ['Plugin Pages']);
                hasCustomTabs         = probe('customTabs',         ['Custom Tabs']);
                hasIntroSkipper       = probe('introSkipper',       ['Intro Skipper', 'SkipIntro']);
                hasTheIntroDb         = probe('theIntroDb',         ['TheIntroDB']);
                hasInPlayerEpisodePreview = probe('inPlayerEpisodePreview', ['In Player Episode Preview', 'In-Player Episode Preview', 'InPlayerEpisodePreview']);

                var self = plugins.find(function(p) { return (p.Name || '').toLowerCase() === 'jellyfin enhanced'; });
                if (self && self.Version) _jeCurrentPluginVersion = self.Version;

                // KefinTweaks installs as a web-mod (files in /config/KefinTweaks/
                // injected via File Transformation into index.html), NOT as a
                // .NET plugin — so it never appears in /Plugins. Detect it at
                // runtime instead: the injector sets `window.KefinTweaksConfig`
                // and adds script tags whose src contains "KefinTweaks".
                try {
                    hasKefinTweaks = !!(window.KefinTweaksConfig ||
                        document.querySelector('script[src*="KefinTweaks"]'));
                } catch (e) {
                    // Extremely unlikely (the selector is literal and the window
                    // read is same-origin), but a future isolation/CSP quirk could
                    // throw — log so we can distinguish "detection bug" from
                    // "legitimately not installed" in bug reports.
                    console.warn('[JE] KefinTweaks detection threw; treating as absent:', e);
                    hasKefinTweaks = false;
                }

                // Toggle body classes so descriptions hide install-only content
                // (e.g., "Install the Custom Tabs plugin...") and surface a positive
                // "detected" badge when an integration plugin is already present.
                document.body.classList.toggle('je-has-customtabs',        hasCustomTabs         === true);
                document.body.classList.toggle('je-has-pluginpages',       hasPluginPages        === true);
                document.body.classList.toggle('je-has-introskipper',      hasIntroSkipper       === true);
                document.body.classList.toggle('je-has-inplayerepisodepreview', hasInPlayerEpisodePreview === true);
                document.body.classList.toggle('je-has-kefintweaks',       hasKefinTweaks        === true);

                // If Custom Tabs is present, probe its config to decide whether the
                // schema matches what we know how to write. Only on success do we
                // reveal the "Add the Custom Tabs entry for me" toggles.
                if (hasCustomTabs === true) {
                    customTabsCompatState = null; // re-probing
                    checkCustomTabsConfigCompat();
                } else {
                    document.body.classList.remove('je-has-customtabs-compat');
                    customTabsCompatState = null;
                }

                // Re-run dependencies now that plugin info is available
                updateAllDependencies();
                checkHostCompat();
                checkWhatsNew();
            }).catch(function(err) {
                // Plugin list request failed (network, auth expiry, server offline, ...).
                // Leave hasPluginPages/hasIntroSkipper at null so individual deps show
                // "unknown" rather than incorrectly disabling toggles. Still refresh
                // the dashboard so cards don't sit stuck on "Checking..." forever.
                console.warn('[JE] plugin detection failed; resetting detection state to avoid stale UI:', err);
                // Reset detection state so prior-success flags don't contradict
                // the visible "couldn't reach /Plugins" warning. Body classes,
                // module flags, and dep gates all flip back to "unknown" so the
                // UI is internally consistent after a failed retry.
                hasPluginPages = null;
                hasCustomTabs = null;
                hasIntroSkipper = null;
                hasTheIntroDb = null;
                hasInPlayerEpisodePreview = null;
                hasFileTransformation = null;
                hasKefinTweaks = null;
                customTabsCompatState = null;
                document.body.classList.remove('je-has-customtabs', 'je-has-pluginpages', 'je-has-introskipper', 'je-has-inplayerepisodepreview', 'je-has-customtabs-compat', 'je-has-kefintweaks');
                setProbeWarning('plugins', "Couldn't reach the Jellyfin /Plugins endpoint to verify which integrations are installed (auth expiry, network, or server issue). Dependency hints and \"plugin detected\" badges are now hidden until you retry.");
                try { updateAllDependencies(); } catch (e) {
                    console.warn('[JE] updateAllDependencies threw during plugin-detect fallback:', e);
                }
                try {
                    updateStatusDashboard();
                } catch (e) {
                    console.warn('[JE] updateStatusDashboard threw during plugin-detect fallback:', e);
                }
            });
            // Probe-warning retry — re-runs plugin detection (which also re-runs
            // the Custom Tabs config probe inside its .then). One handler only;
            // checkInstalledPlugins is idempotent.
            var probeRetry = document.getElementById('je-probe-retry-btn');
            if (probeRetry && !probeRetry.dataset.jeWired) {
                probeRetry.dataset.jeWired = '1';
                probeRetry.onclick = function() {
                    setProbeWarning('plugins', null);
                    setProbeWarning('customtabs', null);
                    checkInstalledPlugins();
                };
            }
        }

        // ---------------------------------------------------------------------
        // Custom Tabs auto-management
        //
        // The Custom Tabs plugin (https://github.com/IAmParadox27/jellyfin-plugin-custom-tabs)
        // stores its tab list at /Plugins/{guid}/Configuration as
        // `{ "Tabs": [{ "Title": "...", "ContentHtml": "..." }, ...] }`.
        // We can manage individual entries on the user's behalf, but only when
        // the schema we observe matches that shape exactly. If the schema has
        // changed in a future release, every code path here bails out silently
        // and the related UI ("Add the Custom Tabs entry for me" toggles) stays
        // hidden — the user falls back to manual setup with no error noise.
        // ---------------------------------------------------------------------
        var CUSTOM_TABS_PLUGIN_ID = 'fbacd0b6fd464a05b0a42045d6a135b0';

        // Per managed Custom Tabs entry: which JE config flags drive it
        // (parent + auto-create), what Title to write, and the exact
        // ContentHtml snippet that JE's matching front-end module looks for.
        // ContentHtml strings are the SOURCE OF TRUTH for "this tab is ours" —
        // the sync logic identifies our entries by exact-string match.
        // `masterKey` is the top-level feature toggle (Enable Bookmarks / Enable
        // Hidden Content / Enable Requests Page / Enable Calendar Page). Sync
        // requires ALL THREE — masterKey, parentKey, autoKey — to be true for
        // the entry to exist. Without masterKey in the predicate, disabling the
        // master feature would leave an orphan Custom Tabs entry that opens to
        // broken/empty content (the JE module behind it is off).
        var CUSTOM_TAB_MANAGED_ENTRIES = [
            { masterKey: 'BookmarksEnabled',      parentKey: 'BookmarksUseCustomTabs',     autoKey: 'BookmarksAutoCreateCustomTab',     ownedKey: 'BookmarksCustomTabJeOwned',     title: 'Bookmarks',      html: '<div class="sections bookmarks"></div>' },
            { masterKey: 'HiddenContentEnabled',  parentKey: 'HiddenContentUseCustomTabs', autoKey: 'HiddenContentAutoCreateCustomTab', ownedKey: 'HiddenContentCustomTabJeOwned', title: 'Hidden Content', html: '<div class="jellyfinenhanced hidden-content"></div>' },
            { masterKey: 'DownloadsPageEnabled',  parentKey: 'DownloadsUseCustomTabs',     autoKey: 'DownloadsAutoCreateCustomTab',     ownedKey: 'DownloadsCustomTabJeOwned',     title: 'Requests',       html: '<div class="jellyfinenhanced requests"></div>' },
            { masterKey: 'CalendarPageEnabled',   parentKey: 'CalendarUseCustomTabs',      autoKey: 'CalendarAutoCreateCustomTab',      ownedKey: 'CalendarCustomTabJeOwned',      title: 'Calendar',       html: '<div class="jellyfinenhanced calendar"></div>' },
            { masterKey: 'RecommendationsPageEnabled', parentKey: 'RecommendationsUseCustomTabs', autoKey: 'RecommendationsAutoCreateCustomTab', ownedKey: 'RecommendationsCustomTabJeOwned', title: 'Recommendations', html: '<div class="jellyfinenhanced recommendations"></div>' },
            { masterKey: 'ActivityFeedEnabled',   parentKey: 'ActivityFeedUseCustomTabs',   autoKey: 'ActivityFeedAutoCreateCustomTab',   ownedKey: 'ActivityFeedCustomTabJeOwned',  title: 'Activity',       html: '<div class="jellyfinenhanced activity"></div>' },
            { masterKey: 'LeavingSoonPageEnabled', parentKey: 'LeavingSoonPageUseCustomTabs', autoKey: 'LeavingSoonPageAutoCreateCustomTab', ownedKey: 'LeavingSoonPageCustomTabJeOwned', title: 'Leaving Soon', html: '<div class="jellyfinenhanced leavingsoon"></div>' },
            { masterKey: 'CatchUpEnabled',      parentKey: 'CatchUpUseCustomTabs',        autoKey: 'CatchUpAutoCreateCustomTab',        ownedKey: 'CatchUpCustomTabJeOwned',       title: 'Catch Up',       html: '<div class="jellyfinenhanced catchup"></div>' }
        ];

        function isCustomTabsConfigShapeOk(cfg) {
            if (!cfg || typeof cfg !== 'object') {
                console.warn('[JE] Custom Tabs compat: config is not an object:', cfg);
                return false;
            }
            if (!Array.isArray(cfg.Tabs)) {
                console.warn('[JE] Custom Tabs compat: cfg.Tabs is not an array. Keys present:', Object.keys(cfg));
                return false;
            }
            for (var i = 0; i < cfg.Tabs.length; i++) {
                var t = cfg.Tabs[i];
                if (!t || typeof t !== 'object') {
                    console.warn('[JE] Custom Tabs compat: tab[' + i + '] is not an object:', t);
                    return false;
                }
                if (typeof t.Title !== 'string' || typeof t.ContentHtml !== 'string') {
                    console.warn('[JE] Custom Tabs compat: tab[' + i + '] missing expected fields. Got keys:', Object.keys(t));
                    return false;
                }
            }
            return true;
        }

        // Surfaces a single probe-failure banner above the form. Multiple probes
        // (plugin list, Custom Tabs config schema) can fail independently — the
        // banner aggregates them so the admin sees one actionable message instead
        // of nothing. Pass an empty/null msg to clear the banner for that source.
        var _jeProbeWarnings = Object.create(null);
        function setProbeWarning(source, msg) {
            if (msg) _jeProbeWarnings[source] = msg;
            else delete _jeProbeWarnings[source];
            var banner = document.getElementById('je-probe-warning');
            var msgEl = document.getElementById('je-probe-warning-msg');
            if (!banner || !msgEl) return;
            var keys = Object.keys(_jeProbeWarnings);
            if (keys.length === 0) {
                banner.style.display = 'none';
                msgEl.textContent = '';
            } else {
                msgEl.textContent = ': ' + keys.map(function(k) { return _jeProbeWarnings[k]; }).join(' / ');
                banner.style.display = '';
            }
        }

        function checkCustomTabsConfigCompat() {
            ApiClient.ajax({
                type: 'GET',
                url: ApiClient.getUrl('/Plugins/' + CUSTOM_TABS_PLUGIN_ID + '/Configuration'),
                dataType: 'json'
            }).then(function(cfg) {
                var ok = isCustomTabsConfigShapeOk(cfg);
                document.body.classList.toggle('je-has-customtabs-compat', ok);
                customTabsCompatState = ok ? 'ok' : 'incompatible';
                if (!ok) {
                    console.warn('[JE] Custom Tabs config schema not recognized; auto-manage toggles hidden.');
                    setProbeWarning('customtabs', "Custom Tabs config has an unrecognized shape. Auto-create toggles disabled until Jellyfin Enhanced supports the new schema.");
                } else {
                    setProbeWarning('customtabs', null);
                }
                try { renderOptionalPluginsDashboard(); } catch (e) {
                    console.warn('[JE] renderOptionalPluginsDashboard threw from checkCustomTabsConfigCompat (then):', e);
                }
            }).catch(function(err) {
                document.body.classList.remove('je-has-customtabs-compat');
                customTabsCompatState = 'probe-failed';
                console.warn('[JE] Custom Tabs config probe failed; auto-manage toggles hidden:', err);
                setProbeWarning('customtabs', "Couldn't read Custom Tabs config (check Jellyfin logs). Auto-create toggles disabled until the probe succeeds.");
                try { renderOptionalPluginsDashboard(); } catch (e) {
                    console.warn('[JE] renderOptionalPluginsDashboard threw from checkCustomTabsConfigCompat (catch):', e);
                }
            });
        }

        /**
         * Plan + apply Custom Tabs sync for every managed entry.
         *
         * Returns a promise resolving to `{ ok, status, detail, ownedUpdates }`:
         *  - `ok: true` → sync ran cleanly (or was a clean no-op)
         *  - `ok: false` → something failed; `detail` describes it (admin-visible)
         *  - `status: 'noop' | 'ok' | 'skipped' | 'failed'`
         *  - `ownedUpdates: [{ ownedKey, value }]` — *JE-side* flag updates the caller
         *    must persist alongside the rest of the JE config so future syncs know
         *    which entries we created vs. which the admin added manually.
         *
         * Sync rules per managed entry (uses `ownedKey` to gate destructive deletes):
         *  - shouldExist (auto+parent both on) AND no matching CT entry → ADD; owned=true
         *  - shouldExist AND a matching CT entry exists → leave entry alone; preserve owned
         *  - !shouldExist AND a matching CT entry exists AND we own it → REMOVE; owned=false
         *  - !shouldExist AND a matching CT entry exists but we don't own it → leave it
         *    (it's the admin's manually-created tab); owned stays false
         *  - !shouldExist AND no matching entry → no-op; owned=false
         *
         * The single GET → mutate → single POST sequence avoids the race where
         * multiple per-entry round-trips would clobber each other.
         */
        function syncAllManagedCustomTabs(savedConfig) {
            if (!document.body.classList.contains('je-has-customtabs-compat')) {
                // Bail early. If the admin has auto-create intent stored but we
                // can't act on it (compat probe failed / detection unknown),
                // return ok:false so the save-flow alert gate fires — otherwise
                // the green "Saved!" toast masks the dropped intent.
                // Mirror `shouldExist`: intent requires all three flags —
                // master + parent + auto. A disabled-at-master feature with
                // auto+parent still checked wouldn't have a real sync action
                // anyway, so shouldn't trigger the cosmetic "saved but CT
                // dropped your auto-create" alert.
                var anyIntent = CUSTOM_TAB_MANAGED_ENTRIES.some(function(e) {
                    return savedConfig[e.autoKey] === true
                        && savedConfig[e.parentKey] === true
                        && savedConfig[e.masterKey] === true;
                });
                // Custom Tabs definitely absent (not installed, or installed
                // but disabled): there is nothing to sync and nothing the admin
                // can fix from here, so skip cleanly. Typical after a 10.11 →
                // 12 upgrade where Custom Tabs was dropped in favour of the
                // native home tabs; the stored intent is deliberately kept so
                // the entries sync again if the plugin is reinstalled. The
                // auto-create toggles are hidden in this state, so an ok:false
                // here would re-alert on every save with no way out.
                if (hasCustomTabs === false) {
                    return Promise.resolve({
                        ok: true,
                        status: 'skipped',
                        detail: 'Custom Tabs not installed; nothing to sync.',
                        ownedUpdates: []
                    });
                }
                return Promise.resolve({
                    ok: !anyIntent, // only "skipped cleanly" when there was nothing to do
                    status: 'skipped',
                    detail: anyIntent
                        ? (hasCustomTabs === true
                            ? 'Custom Tabs is installed, but its config could not be read or has an unrecognized shape, so the auto-create entry was skipped.'
                            : 'Plugin detection did not complete, so the auto-create entry was skipped.')
                          + ' Use the Retry button on the "Plugin detection issue" banner at the top of this page (or reload the page), then save again.'
                        : 'Custom Tabs compat probe not passed; nothing to sync.',
                    ownedUpdates: []
                });
            }
            return ApiClient.ajax({
                type: 'GET',
                url: ApiClient.getUrl('/Plugins/' + CUSTOM_TABS_PLUGIN_ID + '/Configuration'),
                dataType: 'json'
            }).then(function(cfg) {
                if (!isCustomTabsConfigShapeOk(cfg)) {
                    return {
                        ok: false,
                        status: 'failed',
                        detail: 'Custom Tabs configuration shape no longer matches what Jellyfin Enhanced knows how to write; auto-manage skipped to avoid corrupting it.',
                        ownedUpdates: []
                    };
                }
                var changed = false;
                var ownedUpdates = [];
                CUSTOM_TAB_MANAGED_ENTRIES.forEach(function(entry) {
                    // ALL three gates must be on: the master feature, the
                    // Use-Custom-Tabs child toggle, and the Auto-Create
                    // opt-in. Missing the master-flag check here meant
                    // disabling the top-level feature still left an orphan
                    // CT entry that opened to broken content.
                    var shouldExist =
                        savedConfig[entry.autoKey] === true &&
                        savedConfig[entry.parentKey] === true &&
                        savedConfig[entry.masterKey] === true;
                    var isOwned = savedConfig[entry.ownedKey] === true;
                    var idx = -1;
                    for (var i = 0; i < cfg.Tabs.length; i++) {
                        if (cfg.Tabs[i].ContentHtml === entry.html) { idx = i; break; }
                    }
                    if (shouldExist && idx === -1) {
                        cfg.Tabs.push({ Title: entry.title, ContentHtml: entry.html });
                        changed = true;
                        ownedUpdates.push({ ownedKey: entry.ownedKey, value: true });
                    } else if (shouldExist /* && idx !== -1 */) {
                        // Entry already exists — preserve current owned flag. Do NOT
                        // claim ownership of an existing entry that we didn't add,
                        // so that the admin can manage it manually if they later
                        // turn auto-create off.
                        ownedUpdates.push({ ownedKey: entry.ownedKey, value: isOwned });
                    } else if (!shouldExist && idx !== -1 && isOwned) {
                        // We created this; safe to remove.
                        cfg.Tabs.splice(idx, 1);
                        changed = true;
                        ownedUpdates.push({ ownedKey: entry.ownedKey, value: false });
                    } else {
                        // !shouldExist + (no entry, OR entry but not ours) → leave alone.
                        ownedUpdates.push({ ownedKey: entry.ownedKey, value: false });
                    }
                });
                if (!changed) {
                    return { ok: true, status: 'noop', detail: 'Custom Tabs already in sync.', ownedUpdates: ownedUpdates };
                }
                return ApiClient.ajax({
                    type: 'POST',
                    url: ApiClient.getUrl('/Plugins/' + CUSTOM_TABS_PLUGIN_ID + '/Configuration'),
                    contentType: 'application/json',
                    data: JSON.stringify(cfg)
                }).then(function() {
                    return { ok: true, status: 'ok', detail: 'Custom Tabs updated.', ownedUpdates: ownedUpdates };
                }).catch(function(err) {
                    return {
                        ok: false,
                        status: 'failed',
                        detail: 'Custom Tabs update failed: ' + ((err && err.message) || 'see console'),
                        ownedUpdates: []  // do NOT persist owned flags if the POST didn't land
                    };
                });
            }).catch(function(err) {
                return {
                    ok: false,
                    status: 'failed',
                    detail: 'Could not read Custom Tabs configuration: ' + ((err && err.message) || 'see console'),
                    ownedUpdates: []
                };
            });
        }
