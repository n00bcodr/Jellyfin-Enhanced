// Gated help, tab exclusivity and the service status dashboard.
// Part of the configuration page script: see Configuration/page/README.md.

        // ==============================================================
        // Gated help (phase 5). Any setup-instruction block that only
        // applies when a specific toggle is on lives under a
        // [data-gated-by="<checkbox-id>"] attribute. Hidden when the
        // toggle is off; visible when on. Transitions from off→on also
        // auto-open the accordion so the admin doesn't have to hunt
        // for the freshly-revealed help.
        //
        // Declarative tag + generic dispatcher = no per-section wiring.
        // Adding a new gated help block means: drop data-gated-by on
        // the element + add the checkbox id below to GATED_HELP_IDS.
        // ==============================================================

        // Track prior checked state per gated-help parent so we can
        // detect an off→on transition in the change listener and
        // auto-expand the just-revealed accordion.
        var _jeGatedHelpState = Object.create(null);

        /**
         * Syncs visibility of every [data-gated-by] element to its
         * parent checkbox's checked state. If autoExpandOnRise is true
         * AND a parent just went from unchecked to checked, the gated
         * `<details>` is auto-opened.
         */
        function applyGatedHelp(autoExpandOnRise) {
            var gated = document.querySelectorAll('[data-gated-by]');
            gated.forEach(function(el) {
                var parentAttr = el.getAttribute('data-gated-by');
                if (!parentAttr) return;
                // Allow comma-separated IDs: ALL listed parents must be checked
                // for the gated element to show. Used by Custom Tabs auto-manage
                // toggles which depend on BOTH `*UseCustomTabs` AND the master
                // `*Enabled` toggle for the feature.
                var parentIds = parentAttr.split(',').map(function(s) { return s.trim(); }).filter(Boolean);
                var allOn = true;
                var anyRise = false;
                parentIds.forEach(function(parentId) {
                    var parent = document.getElementById(parentId);
                    if (!parent) { allOn = false; return; }
                    var thisOn = !!parent.checked;
                    if (!thisOn) allOn = false;
                    var wasOn = _jeGatedHelpState[parentId] === true;
                    if (thisOn && !wasOn) anyRise = true;
                    _jeGatedHelpState[parentId] = thisOn;
                });
                el.hidden = !allOn;
                if (autoExpandOnRise && allOn && anyRise && el.tagName === 'DETAILS') {
                    el.open = true;
                }
            });
        }

        // Wire one change listener per unique parent id referenced by
        // [data-gated-by]. A single bulk dispatch refreshes every gated
        // element regardless of which parent fired.
        //
        // We also prime `_jeGatedHelpState` with each parent's current
        // checked value at wire time. Without priming, the first user
        // click on a gated parent that was already checked (e.g. after a
        // config load flipped the DOM state out of band) would be read
        // as `wasOn === undefined (falsy) → isOn === true`, i.e. a rise,
        // and auto-expand when it shouldn't. Priming closes that hole
        // for the initial render AND for any parent the config loader
        // set programmatically (programmatic `.checked = true` does NOT
        // fire a change event, so the listener wouldn't see it).
        (function wireGatedHelp() {
            var gated = document.querySelectorAll('[data-gated-by]');
            var uniqueParents = Object.create(null);
            gated.forEach(function(el) {
                var attr = el.getAttribute('data-gated-by');
                if (!attr) return;
                attr.split(',').map(function(s) { return s.trim(); }).filter(Boolean).forEach(function(id) {
                    uniqueParents[id] = true;
                });
            });
            Object.keys(uniqueParents).forEach(function(id) {
                var parent = document.getElementById(id);
                if (!parent) {
                    console.warn('[JE] gated-help: parent checkbox #' + id + ' not found — help will stay hidden');
                    return;
                }
                _jeGatedHelpState[id] = !!parent.checked;
                parent.addEventListener('change', function() {
                    try { applyGatedHelp(true); } catch (e) {
                        console.warn('[JE] applyGatedHelp threw in change handler:', e);
                    }
                });
            });
            // Reflect initial visibility once so the DOM matches the primed
            // state immediately (no flicker when loadConfig eventually
            // triggers updateAllDependencies → applyGatedHelp(false)).
            try { applyGatedHelp(false); } catch (e) {
                console.warn('[JE] applyGatedHelp threw during init:', e);
            }
        })();

        // A page can use the native Home tab or Custom Tabs, never both: the two
        // would register competing tabs for the same page.
        var TAB_EXCLUSIVE_PAIRS = ['bookmarks', 'hiddenContent', 'downloads', 'calendar', 'recommendations', 'activityFeed', 'catchUp', 'leavingSoonPage'].map(function(p) {
            return { native: p + 'UseNativeTab', custom: p + 'UseCustomTabs' };
        });

        function enforceTabExclusivity(changedId) {
            TAB_EXCLUSIVE_PAIRS.forEach(function(pair) {
                var nativeBox = document.getElementById(pair.native);
                var customBox = document.getElementById(pair.custom);
                if (!nativeBox || !customBox || !nativeBox.checked || !customBox.checked) return;
                // The box the admin just ticked wins; on load/save the native tab wins.
                var loser = changedId === pair.native ? customBox : changedId === pair.custom ? nativeBox : customBox;
                loser.checked = false;
                loser.dispatchEvent(new Event('change', { bubbles: true }));
            });
        }

        TAB_EXCLUSIVE_PAIRS.forEach(function(pair) {
            [pair.native, pair.custom].forEach(function(id) {
                var box = document.getElementById(id);
                if (box) box.addEventListener('change', function() { enforceTabExclusivity(id); });
            });
        });

        /**
         * Shows the info note under Default Region when Seerr is enabled and no
         * TMDB key is set (providers then follow each user's Seerr streaming region).
         */
        function updateRegionSourceNote() {
            var seerrMode = !hasTmdbKey() && hasJellyseerrConfigured();
            document.querySelectorAll('.je-region-source-note').forEach(function(el) { el.style.display = seerrMode ? 'flex' : 'none'; });
        }

        /**
         * Orchestrator: evaluates all section, individual, and parent dependency rules.
         * Each step is isolated so a throw in the status dashboard (which reads a lot
         * of field values) can't cascade and break dependency updates.
         */
        function updateAllDependencies() {
            enforceTabExclusivity();
            SECTION_DEPS.forEach(updateSectionDep);
            INDIVIDUAL_DEPS.forEach(updateIndividualDep);
            CUSTOM_TABS_V12_HINTS.forEach(updateCustomTabsV12Hint);
            updateSearchExcludeLibraryWarning();
            scheduleElsewhereIconWarning();
            PARENT_DEPS.forEach(updateParentDep);
            updateRegionSourceNote();
            updateClearTagCachesQuickBtnVisibility();
            // `updateStatusDashboard` and the legacy `renderChecklist` both
            // now delegate to `renderServiceStatusDashboard`. Calling both
            // here would rebuild the service grid TWICE per dependency tick
            // (~30 times during a TMDB key rotation). One call is enough.
            try {
                renderServiceStatusDashboard();
            } catch (e) {
                console.warn('[JE] renderServiceStatusDashboard threw; dashboard may be stale:', e);
            }
            try {
                renderOptionalPluginsDashboard();
            } catch (e) {
                console.warn('[JE] renderOptionalPluginsDashboard threw:', e);
            }
            try {
                renderFeaturesDashboard();
            } catch (e) {
                console.warn('[JE] renderFeaturesDashboard threw:', e);
            }
            try {
                // Re-sync banner parent gating. loadConfig sets .checked
                // programmatically, which DOESN'T fire the change event our
                // banner listener uses — so we need an explicit refresh here.
                if (typeof syncAllBannerParents === 'function') syncAllBannerParents();
            } catch (e) {
                console.warn('[JE] syncAllBannerParents threw:', e);
            }
            try {
                // Don't auto-expand when triggered by a bulk dep sync —
                // that would fire `open = true` on every tick the parent
                // is checked, which is noisy. Real off→on transitions
                // go through the dedicated change listener above.
                applyGatedHelp(false);
            } catch (e) {
                console.warn('[JE] applyGatedHelp threw; gated help may be stale:', e);
            }
        }

        /**
         * Reads `.value` from a selector, returning '' if the element is missing.
         * Logs once per missing selector so DOM/JS mismatches surface in devtools
         * instead of throwing silently through a querySelector chain.
         * @param {string} sel - CSS selector
         * @returns {string} Trimmed value, or '' if element not found
         */
        var _jeMissingSelectorsWarned = Object.create(null);
        function readFieldValue(sel) {
            var el = document.querySelector(sel);
            if (!el) {
                if (!_jeMissingSelectorsWarned[sel]) {
                    _jeMissingSelectorsWarned[sel] = true;
                    console.warn('[JE] status dashboard: selector "' + sel + '" not found');
                }
                return '';
            }
            return (el.value || '').trim();
        }

        /**
         * Merged Service Status renderer.
         *
         * Replaces the legacy status-card grid + Integration Health checklist
         * with a single card list that sources:
         *   - config state from the live form (key/URL/API-key presence, *arr
         *     instance counts, Seerr URL list),
         *   - test-result state from the connection-test cache (so a green
         *     "connected" or red "failed" card reflects the latest probe).
         *
         * Card states (drive the left-border accent and icon):
         *   - 'ok'      green    — configured; latest test passed (or no test
         *                           run yet but no negative signal)
         *   - 'warn'    amber    — configured partially (e.g. Seerr URL but no
         *                           API key) OR connection-test returned
         *                           amber (reachable but not healthy)
         *   - 'error'   red      — connection-test returned error
         *   - 'pending' grey dot — enabled + complete config, no cached result
         *   - 'off'     faded    — disabled / no config entered yet
         *
         * Each card is a <button> that jumps to the relevant settings tab.
         */
        // Maintainerr's card on the dashboard follows the server's last read of it (the Maintainerr card loads it).
        if (window.JEAdmin && JEAdmin.maintainerr) JEAdmin.maintainerr.onStatus = function () { try { renderServiceStatusDashboard(); } catch (e) { /* dashboard not mounted */ } };
        // Remaining request budget per service, read from the server (MDBList account status, DoesTheDogDie rate-limit headers).
        var _jeUsage = {};
        var _jeUsageAt = {};
        function jeLoadServiceUsage(id) {
            var now = Date.now();
            if (_jeUsageAt[id] && now - _jeUsageAt[id] < 60000) return;
            _jeUsageAt[id] = now;
            var done = function(v) { _jeUsage[id] = v; try { renderServiceStatusDashboard(); } catch (e) { /* dashboard not mounted */ } };
            if (id === 'mdblist') {
                ApiClient.ajax({ type: 'GET', url: ApiClient.getUrl('/JellyfinEnhanced/mdblist-ratings/account-status'), dataType: 'json' }).then(function(st) {
                    var secs = st && st.RateLimitResetUnixSeconds;
                    var hours = secs ? Math.max(0, Math.round((secs * 1000 - Date.now()) / 3600000)) : null;
                    done({ remaining: st && st.RateLimitRemaining != null ? st.RateLimitRemaining : null, limit: st && st.RateLimit ? st.RateLimit : null,
                           extra: ((st && st.Plan) ? st.Plan + ' plan' : '') + (hours != null ? ' · resets in ' + hours + 'h' : '') });
                }).catch(function(e) {
                    done({ error: (e && e.status === 502) ? 'Could not reach MDBList (key may be invalid)' : 'Could not read MDBList usage' });
                });
            } else if (id === 'ddd') {
                var read = function(refresh) {
                    return ApiClient.ajax({ type: 'GET', url: ApiClient.getUrl('/JellyfinEnhanced/ddd/usage', refresh ? { refresh: true } : {}), dataType: 'json' });
                };
                read(false).then(function(u) {
                    // Unknown after a restart: spend one request to measure it, once per page.
                    if (u && u.RemainingMonth == null && !_jeUsage.dddMeasured) { _jeUsage.dddMeasured = true; return read(true); }
                    return u;
                }).then(function(u) {
                    done({ remaining: u && u.RemainingMonth != null ? u.RemainingMonth : null, limit: u && u.LimitMonth ? u.LimitMonth : 5000 });
                }).catch(function() { done({ error: 'Could not read DoesTheDogDie usage' }); });
            }
        }

        function renderServiceStatusDashboard() {
            var root = document.getElementById('je-service-dashboard');
            if (!root) return;

            var cards = [];
            function pushCard(opts) { cards.push(opts); }

            // TMDB — no dedicated test endpoint; presence-based state only.
            var tmdbKey = readFieldValue('#TMDB_API_KEY');
            pushCard({
                id: 'tmdb',
                name: 'TMDB',
                tab: 'services',
                scrollTo: '#TMDB_API_KEY',
                state: tmdbKey ? 'ok' : 'off',
                detail: tmdbKey ? 'API key set' : 'No API key',
                icon: 'vpn_key'
            });

            // Seerr
            var seerrEnabled = document.getElementById('jellyseerrEnabled');
            var seerrUrls = readFieldValue('#jellyseerrUrls');
            var seerrKey = readFieldValue('#JellyseerrApiKey');
            if (seerrEnabled && seerrEnabled.checked) {
                if (seerrUrls && seerrKey) {
                    var r = checklistRowState('seerr', 'Configured, not yet verified');
                    var urlCount = seerrUrls.split(/\r?\n/).filter(function(u) { return u.trim(); }).length;
                    pushCard({
                        id: 'seerr', name: 'Seerr', tab: 'seerr', icon: 'bolt',
                        state: r.state === 'amber' ? 'warn' : r.state === 'pending' ? 'pending' : r.state,
                        detail: r.detail + (urlCount > 1 ? ' · ' + urlCount + ' URLs' : '')
                    });
                } else {
                    pushCard({
                        id: 'seerr', name: 'Seerr', tab: 'seerr', icon: 'bolt', state: 'warn',
                        detail: !seerrUrls && !seerrKey ? 'Enabled but URL and API key missing'
                            : !seerrUrls ? 'URL missing' : 'API key missing'
                    });
                }
            } else if (seerrUrls || seerrKey) {
                pushCard({
                    id: 'seerr', name: 'Seerr', tab: 'seerr', icon: 'bolt', state: 'off',
                    detail: 'Configured but integration disabled'
                });
            }

            // Sonarr / Radarr — one card per instance, reusing test-cache keys
            ['sonarr', 'radarr'].forEach(function(type) {
                var list = document.getElementById(type + 'InstancesList');
                if (!list) return;
                var arrCards = list.querySelectorAll('.arr-instance-card');
                arrCards.forEach(function(card) {
                    var urlEl = card.querySelector('.arr-instance-url');
                    var keyEl = card.querySelector('.arr-instance-apikey');
                    var nameEl = card.querySelector('.arr-instance-name');
                    if (!urlEl || !keyEl) return;
                    var urlVal = (urlEl.value || '').trim();
                    var keyVal = (keyEl.value || '').trim();
                    if (!urlVal && !keyVal) return;
                    var nameVal = (nameEl && nameEl.value ? nameEl.value.trim() : '')
                                  || (type === 'sonarr' ? 'Sonarr' : 'Radarr');
                    var cacheKey = type + ':' + _jeNormalizeArrUrl(urlVal);
                    var icon = type === 'sonarr' ? 'tv' : 'movie';

                    // Disabled instances (Enabled checkbox unchecked) render as
                    // a grayed-out "Disabled" card regardless of test-cache
                    // state — a stale red/green badge on a disabled entry is
                    // misleading because the instance isn't being used.
                    var enCb = card.querySelector('.arr-instance-enabled');
                    var isDisabled = enCb && !enCb.checked;
                    if (isDisabled) {
                        pushCard({
                            id: cacheKey, name: nameVal, tab: 'arr', icon: icon, state: 'off',
                            detail: 'Disabled'
                        });
                        return;
                    }

                    if (!urlVal || !keyVal) {
                        pushCard({
                            id: cacheKey, name: nameVal, tab: 'arr', icon: icon, state: 'warn',
                            detail: !urlVal ? 'URL missing' : 'API key missing'
                        });
                        return;
                    }
                    var r = checklistRowState(cacheKey, 'Configured, not yet verified');
                    pushCard({
                        id: cacheKey, name: nameVal, tab: 'arr', icon: icon,
                        state: r.state === 'amber' ? 'warn' : r.state === 'pending' ? 'pending' : r.state,
                        detail: r.detail
                    });
                });
            });

            // Bazarr — no test endpoint; URL presence is the best signal
            var bazarrUrl = readFieldValue('#bazarrUrl');
            var bazarrMappings = readFieldValue('#bazarrUrlMappings');
            if (bazarrUrl || bazarrMappings) {
                pushCard({
                    id: 'bazarr', name: 'Bazarr', tab: 'arr', icon: 'subtitles',
                    state: bazarrUrl ? 'ok' : 'warn',
                    detail: bazarrUrl ? 'URL configured' : 'Only URL mappings set'
                });
            }

            // Shoko — no test endpoint; URL + API key presence is the best signal
            var shokoUrl = readFieldValue('#shokoUrl');
            var shokoApiKey = readFieldValue('#shokoApiKey');
            if (shokoUrl || shokoApiKey) {
                pushCard({
                    id: 'shoko', name: 'Shoko', tab: 'arr', icon: 'live_tv',
                    state: (shokoUrl && shokoApiKey) ? 'ok' : 'warn',
                    detail: (shokoUrl && shokoApiKey) ? 'URL and API key configured' : (!shokoUrl ? 'URL missing' : 'API key missing')
                });
            }

            // Maintainerr: always listed. With an address, the server's last read of it (admin/leaving-soon) is the state.
            // The card follows the removal tool that is on (Reclaimerr or Maintainerr); neither on is "not set up".
            var reclaimerrOn = !!(document.querySelector('#ReclaimerrEnabled') || {}).checked;
            var maintainerrOn = !reclaimerrOn && !!(document.querySelector('#LeavingSoonMaintainerrEnabled') || {}).checked;
            var maintainerrUrl = reclaimerrOn ? readFieldValue('#ReclaimerrUrl') : (maintainerrOn ? readFieldValue('#LeavingSoonMaintainerrUrl') : '');
            var maintainerrCard = { id: 'maintainerr', name: reclaimerrOn ? 'Reclaimerr' : 'Maintainerr', tab: 'arr', icon: 'auto_delete', scrollTo: reclaimerrOn ? '#ReclaimerrUrl' : '#LeavingSoonMaintainerrUrl' };
            if (!maintainerrUrl) {
                maintainerrCard.state = 'off';
                maintainerrCard.detail = 'Not set up';
            } else {
                var ms = window.JEAdmin && JEAdmin.maintainerr ? JEAdmin.maintainerr.status() : null;
                if (!ms) {
                    maintainerrCard.state = 'pending';
                    maintainerrCard.detail = 'Checking...';
                    if (window.JEAdmin && JEAdmin.maintainerr) JEAdmin.maintainerr.load(false);
                } else if (ms.failed || !ms.Maintainerr) {
                    maintainerrCard.state = 'warn';
                    maintainerrCard.detail = ms.failed ? 'Status unavailable' : 'Address not saved yet';
                } else if (ms.LastError) {
                    maintainerrCard.state = 'error';
                    maintainerrCard.detail = 'Last read failed: ' + ms.LastError;
                } else if (ms.LastSuccess) {
                    maintainerrCard.state = 'ok';
                    maintainerrCard.detail = (ms.Items || 0) + ' item(s) leaving';
                } else {
                    maintainerrCard.state = 'pending';
                    maintainerrCard.detail = 'Configured, not yet read';
                }
            }
            pushCard(maintainerrCard);

            // MDBList and DoesTheDogDie: always listed, with the remaining request budget once it has been read.
            [
                { id: 'mdblist', name: 'MDBList', icon: 'star_rate', on: '#mdblistRatingsEnabled', key: '#mdblistApiKey', period: 'today' },
                { id: 'ddd', name: 'DoesTheDogDie', icon: 'pets', on: '#doesTheDogDieEnabled', key: '#doesTheDogDieApiKey', period: 'this month' }
            ].forEach(function(s) {
                var enabled = !!(document.querySelector(s.on) || {}).checked;
                var hasKey = !!readFieldValue(s.key);
                if (!hasKey && !enabled) {
                    pushCard({ id: s.id, name: s.name, tab: 'services', icon: s.icon, state: 'off', detail: 'Not set up' });
                    return;
                }
                if (!hasKey) {
                    pushCard({ id: s.id, name: s.name, tab: 'services', icon: s.icon, state: 'warn', detail: 'Enabled but API key missing' });
                    return;
                }
                jeLoadServiceUsage(s.id);
                var u = _jeUsage[s.id];
                var card = { id: s.id, name: s.name, tab: 'services', icon: s.icon, scrollTo: s.key };
                if (!u) {
                    card.state = enabled ? 'pending' : 'off';
                    card.detail = enabled ? 'Checking usage...' : 'Disabled';
                } else if (u.error) {
                    card.state = 'error';
                    card.detail = u.error;
                } else if (u.remaining == null) {
                    card.state = enabled ? 'ok' : 'off';
                    card.detail = (enabled ? 'Key set' : 'Disabled') + ' · usage not measured yet';
                } else {
                    var ratio = u.limit ? u.remaining / u.limit : null;
                    card.state = !enabled ? 'off' : (ratio != null && ratio < 0.1 ? 'warn' : 'ok');
                    card.ratio = ratio;
                    card.detail = u.remaining.toLocaleString() + (u.limit ? ' / ' + u.limit.toLocaleString() : '') + ' left ' + s.period + (u.extra ? ' · ' + u.extra : '') + (enabled ? '' : ' · disabled');
                }
                pushCard(card);
            });

            // Services that only need a key or a toggle: state comes from the form, no network call.
            [
                { id: 'anilist', name: 'AniList', icon: 'reviews', on: '#showAnilistReviews', tab: 'services', okMsg: 'Reviews enabled, no key needed' },
                { id: 'translate', name: 'Review translation', icon: 'translate', on: '#reviewTranslationEnabled', key: '#reviewTranslationUrl', tab: 'elsewhere', keyMsg: 'Server URL missing', okMsg: 'Server URL set' }
            ].forEach(function(s) {
                var onEl = document.querySelector(s.on);
                if (!onEl || !onEl.checked) return;
                var hasKey = s.key ? !!readFieldValue(s.key) : true;
                pushCard({
                    id: s.id, name: s.name, tab: s.tab, icon: s.icon,
                    state: hasKey ? 'ok' : 'warn',
                    detail: hasKey ? (s.okMsg || 'API key set') : s.keyMsg
                });
            });

            root.textContent = '';
            if (cards.length === 0) {
                var empty = document.createElement('div');
                empty.className = 'je-checklist-empty';
                empty.textContent = 'Configure TMDB, Seerr, or an *arr instance to see its status here.';
                root.appendChild(empty);
                return;
            }

            // Order: warn/error first, then pending, then ok, then off (faded)
            var ord = { error: 0, warn: 1, pending: 2, ok: 3, off: 4 };
            cards.sort(function(a, b) { return (ord[a.state] || 99) - (ord[b.state] || 99); });

            cards.forEach(function(c) {
                var btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'je-service-card je-state-' + c.state;
                btn.setAttribute('data-target', c.tab);
                btn.setAttribute('data-status-id', c.id);
                var iconEl = document.createElement('i');
                iconEl.className = 'material-icons je-service-icon';
                iconEl.setAttribute('aria-hidden', 'true');
                iconEl.textContent = c.state === 'ok'      ? 'check_circle'
                                   : c.state === 'warn'    ? 'warning'
                                   : c.state === 'error'   ? 'error'
                                   : c.state === 'pending' ? 'hourglass_empty'
                                   : (c.icon || 'radio_button_unchecked');
                btn.appendChild(iconEl);
                var body = document.createElement('div');
                body.className = 'je-service-body';
                var nameEl = document.createElement('div');
                nameEl.className = 'je-service-name';
                nameEl.textContent = c.name;
                body.appendChild(nameEl);
                var detail = document.createElement('div');
                detail.className = 'je-service-detail';
                detail.textContent = c.detail;
                body.appendChild(detail);
                if (c.ratio != null) {
                    var bar = document.createElement('div');
                    bar.className = 'je-service-bar';
                    var fill = document.createElement('span');
                    fill.style.width = Math.max(2, Math.min(100, Math.round(c.ratio * 100))) + '%';
                    bar.appendChild(fill);
                    body.appendChild(bar);
                }
                btn.appendChild(body);
                btn.addEventListener('click', function() {
                    jeJumpToTab(c.tab, c.scrollTo);
                });
                root.appendChild(btn);
            });
        }

        // Back-compat: older code paths still call these by name. Delegate both
        // to the unified renderer instead of maintaining dead duplicates.
        function updateStatusDashboard() { renderServiceStatusDashboard(); }

        // Reactive dependency updates (debounced for text inputs, immediate for checkboxes)
        var depDebounce;
        /** Debounced wrapper that delays updateAllDependencies by 150ms. */
        function debouncedUpdateDeps() {
            clearTimeout(depDebounce);
            depDebounce = setTimeout(updateAllDependencies, 150);
        }
        ['#TMDB_API_KEY', '#jellyseerr_TMDB_API_KEY'].forEach(function(sel) {
            document.querySelector(sel).addEventListener('input', debouncedUpdateDeps);
        });
        document.querySelector('#jellyseerrEnabled').addEventListener('change', updateAllDependencies);
        document.querySelector('#metadataIconsEnabled').addEventListener('change', updateAllDependencies);
        ['#jellyseerrUrls', '#JellyseerrApiKey'].forEach(function(sel) {
            document.querySelector(sel).addEventListener('input', debouncedUpdateDeps);
        });

        // Drop persisted "Last tested <date>" entries when the inputs that produced
        // those tests change — otherwise an admin who rotated their TMDB API key or
        // changed Seerr URLs would keep seeing a green checkmark from the previous
        // credentials. The next test (or page render) re-establishes the row.
        function _wireInvalidate(sel, key) {
            var el = document.querySelector(sel);
            if (!el) return;
            var lastValue = el.value;
            // Use 'change' (fires on blur/commit) rather than 'input' (fires per
            // keystroke). Input-per-keystroke would invalidate + rebuild the
            // service-status grid 30+ times during a TMDB key rotation, causing
            // visible lag on slower machines. Change-on-commit gets the same
            // correctness outcome without the churn.
            el.addEventListener('change', function() {
                if (el.value !== lastValue) {
                    invalidatePersistedTest(key);
                    lastValue = el.value;
                }
            });
        }
        _wireInvalidate('#TMDB_API_KEY',         'tmdb');
        _wireInvalidate('#jellyseerr_TMDB_API_KEY', 'tmdb');
        _wireInvalidate('#jellyseerrUrls',       'seerr');
        _wireInvalidate('#JellyseerrApiKey',     'seerr');

        // Parent checkbox change listeners
        var parentIds = {};
        PARENT_DEPS.forEach(function(dep) {
            (dep.anyOf || [dep.parent]).forEach(function(id) { parentIds[id] = true; });
        });
        Object.keys(parentIds).forEach(function(id) {
            var el = document.getElementById(id);
            if (el) el.addEventListener('change', updateAllDependencies);
        });
        CUSTOM_TABS_V12_HINTS.forEach(function(dep) {
            [dep.customId, dep.nativeId].forEach(function(id) {
                var el = document.getElementById(id);
                if (el) el.addEventListener('change', function() { updateCustomTabsV12Hint(dep); });
            });
        });
        var searchExcludeLibraryCheckbox = document.getElementById('jellyseerrSearchExcludeLibraryItems');
        if (searchExcludeLibraryCheckbox) searchExcludeLibraryCheckbox.addEventListener('change', updateSearchExcludeLibraryWarning);
        var elsewhereIconInput = document.getElementById('ElsewhereCustomBrandingImageUrl');
        if (elsewhereIconInput) elsewhereIconInput.addEventListener('input', scheduleElsewhereIconWarning);
        var elsewhereMessageInput = document.getElementById('ElsewhereCustomBrandingText');
        if (elsewhereMessageInput) elsewhereMessageInput.addEventListener('input', scheduleElsewhereIconWarning);

        var originalTestTmdb = testTmdbConnection;
        testTmdbConnection = async function(event) {
            await originalTestTmdb(event);
            updateAllDependencies();
        };
