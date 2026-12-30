// Cached connection results, What's New and the Overview dashboards.
// Part of the configuration page script: see Configuration/page/README.md.

        // ==============================================================
        // Connection-test cache + Integration Health checklist (phase 4).
        // The checklist on Overview is a live health view of every
        // integration the admin has turned on. It renders rows purely
        // from (live config) + (cached test results), so it doesn't
        // hammer external services on every render. TTL keeps results
        // fresh without forcing probes on every click. The "Re-test all"
        // Quick Action clears the cache and re-invokes every test.
        // ==============================================================
        var CONNECTION_TEST_CACHE_TTL_MS = 5 * 60 * 1000;
        var _jeConnectionTestCache = new Map();

        // Generation counter for the cache. Every clear bumps it; any
        // write that was captured (via beginConnectionTest) at a prior
        // generation is dropped. Closes the race where a user clicks a
        // per-service Test button, then clicks Re-test-all, then the
        // original click's async result resolves and writes a stale
        // ok/error over the fresh result. See design review H2.
        var _jeCacheGeneration = 0;

        /**
         * Capture the current cache generation. Tests call this at START
         * and pass the returned token to setConnectionTestResult. A token
         * older than the current generation means the cache was cleared
         * mid-test and this write is stale — it gets dropped.
         */
        function beginConnectionTest() {
            return _jeCacheGeneration;
        }

        // When true, per-service tests skip their own Dashboard.alert
        // success/failure dialog. The Re-test-all Quick Action sets this
        // for the duration of a batch and shows a single aggregate dialog
        // at the end, instead of stacking 8+ modal prompts the admin has
        // to dismiss one by one.
        var _jeSuppressTestAlerts = false;

        /**
         * Dashboard.alert that respects the batch-mode suppression flag.
         * Use inside any per-service test function where a Dashboard.alert
         * is part of the individual-test UX but would spam the admin when
         * the test fires as part of a batch re-test.
         */
        function jeTestAlert(opts) {
            if (_jeSuppressTestAlerts) return;
            try { Dashboard.alert(opts); } catch (e) {
                console.warn('[JE] Dashboard.alert threw:', e);
            }
        }

        /**
         * Write a test result into the cache and refresh the checklist.
         * Safe to call multiple times; last write wins within the same
         * generation. Cache-refresh is guarded against exceptions so a
         * bug in renderChecklist can't cascade and break the actual
         * test flow.
         * @param {string} key  e.g. 'tmdb', 'seerr', 'sonarr:<normalizedUrl>'
         * @param {'ok'|'error'} status
         * @param {string} detail short human message shown in the row
         * @param {number} [token] optional generation token from
         *   beginConnectionTest; stale tokens are silently dropped.
         */
        function setConnectionTestResult(key, status, detail, token) {
            if (token !== undefined && token !== _jeCacheGeneration) {
                // Stale write from a test that was issued before the last
                // cache clear. Drop it so a fresher (in-flight) test's
                // result isn't overwritten by a stale ok/error.
                return;
            }
            var now = Date.now();
            _jeConnectionTestCache.set(key, {
                status: status,
                detail: detail || '',
                at: now
            });
            // Also persist to localStorage so the checklist can show "Last
            // tested <date>" after a page reload, instead of falling back
            // to "Configured — not yet verified" as if nothing was ever
            // checked. Wrapped in try/catch because localStorage is
            // best-effort (private mode, quota, disabled storage, etc.).
            try {
                localStorage.setItem('je_conn_test_' + key, JSON.stringify({
                    status: status,
                    detail: detail || '',
                    at: now
                }));
            } catch (e) { /* persistence is best-effort */ }
            try { renderChecklist(); } catch (e) {
                console.warn('[JE] renderChecklist threw after setConnectionTestResult:', e);
            }
        }

        /**
         * Read a previously-persisted test result for a connection key.
         * Returns null if no record, malformed JSON, or storage unavailable.
         * Unlike the in-memory cache there is NO TTL — the persisted entry
         * is meant to outlive page reloads so the admin always sees the
         * date of the most recent verification, however long ago it was.
         */
        function getPersistedTestResult(key) {
            var storageKey = 'je_conn_test_' + key;
            try {
                var raw = localStorage.getItem(storageKey);
                if (!raw) return null;
                var rec = JSON.parse(raw);
                if (!rec || typeof rec.at !== 'number' || typeof rec.status !== 'string') {
                    // Self-heal: drop the bad entry so subsequent renders don't keep
                    // re-parsing it and so the row falls cleanly back to "not tested".
                    try { localStorage.removeItem(storageKey); } catch (e) {}
                    return null;
                }
                return rec;
            } catch (e) {
                // Parse error → treat as corrupt and remove.
                try { localStorage.removeItem(storageKey); } catch (rmErr) {}
                return null;
            }
        }

        /**
         * Format a timestamp for the checklist's "Last tested" line:
         *   - same day  → "Last tested 3:45 PM"
         *   - other day → "Last tested Apr 20, 2026"
         */
        function formatLastTested(ts) {
            var d = new Date(ts);
            var now = new Date();
            if (d.toDateString() === now.toDateString()) {
                return 'Last tested ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
            }
            return 'Last tested ' + formatDateDMY(d);
        }

        /**
         * Build a checklist row from cached / persisted test data.
         *  - Fresh in-memory hit  → row reflects the live status + detail
         *  - Persisted-only hit   → row keeps the last known state but
         *    swaps the detail line for "Last tested <date>"
         *  - No data              → row stays 'pending' with the supplied
         *    fallback text
         */
        function checklistRowState(cacheKey, fallbackDetail) {
            var live = getConnectionTestResult(cacheKey);
            if (live) return { state: live.status, detail: live.detail };
            var persisted = getPersistedTestResult(cacheKey);
            if (persisted) return { state: persisted.status, detail: formatLastTested(persisted.at) };
            return { state: 'pending', detail: fallbackDetail };
        }

        /**
         * Read a test result from the cache. Returns null on miss OR on
         * expiry — callers render the row as "pending" in that case.
         */
        function getConnectionTestResult(key) {
            var entry = _jeConnectionTestCache.get(key);
            if (!entry) return null;
            if (Date.now() - entry.at > CONNECTION_TEST_CACHE_TTL_MS) {
                _jeConnectionTestCache.delete(key);
                return null;
            }
            return entry;
        }

        /**
         * Drop every cached result. Used by the Re-test-all Quick Action
         * so rows immediately show "pending" while tests fire.
         */
        function clearConnectionTestCache() {
            _jeConnectionTestCache.clear();
            _jeCacheGeneration++;
            // Also drop persisted entries; otherwise checklistRowState falls back
            // to the "Last tested <date>" line and rows stay green/red instead of
            // showing pending while the new tests fire.
            try {
                var doomed = [];
                for (var i = 0; i < localStorage.length; i++) {
                    var k = localStorage.key(i);
                    if (k && k.indexOf('je_conn_test_') === 0) doomed.push(k);
                }
                doomed.forEach(function(k) { localStorage.removeItem(k); });
            } catch (e) { /* private mode / quota — best-effort */ }
            try { renderChecklist(); } catch (e) {
                console.warn('[JE] renderChecklist threw after clearConnectionTestCache:', e);
            }
        }

        /**
         * Drop the persisted "Last tested <date>" entry for a given service when
         * the inputs that produced that test result change (new TMDB key, new Seerr
         * URL, etc.) — otherwise the checklist would keep claiming the old key
         * worked. Wired up in the load/change handlers for the relevant inputs.
         */
        function invalidatePersistedTest(key) {
            try { localStorage.removeItem('je_conn_test_' + key); } catch (e) {}
            // Clear in-memory copy too so the row immediately drops to pending.
            _jeConnectionTestCache.delete(key);
            try { renderChecklist(); } catch (e) {}
        }

        /**
         * Normalize an arr-instance URL into a cache key fragment.
         * Trim, lowercase, strip trailing slashes so minor differences
         * don't fork the cache.
         */
        function _jeNormalizeArrUrl(url) {
            return (url || '').trim().toLowerCase().replace(/\/+$/, '');
        }

        /**
         * Build the Integration Health checklist inside #je-checklist.
         *
         * Row rules:
         *   - Only render a row when the integration is enabled.
         *   - Row state: 'ok' (green), 'amber' (warn), 'error' (red),
         *     'pending' (grey — enabled + complete config but no cached
         *     test result within TTL).
         *   - Zero rows is a valid outcome — render the empty hint.
         *   - Clicking a row jumps to the target tab.
         *
         * No HTML is injected from runtime data — every row is built with
         * createElement + textContent so untrusted instance names / URLs
         * can never inject markup into the checklist.
         */
        function renderChecklist() {
            // Thin delegator: the Integration Health checklist was merged into
            // Service Status, but multiple callers still reference this name —
            // keep the symbol to avoid breaking them. The original per-row
            // construction (#je-checklist + .je-checklist-* classes) was
            // removed along with its DOM host and CSS.
            renderServiceStatusDashboard();
        }

        // What's New: settings the server detected as newly added, powered
        // by WhatsNewService.CheckForNewSettings on the backend.

        /** camelCase/PascalCase id -> "Camel Case Id" for display. */
        function jeHumanizeSettingId(id) {
            var spaced = id.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
            return spaced.charAt(0).toUpperCase() + spaced.slice(1);
        }

        // jeMediaTagsWhatsNewEntries: begin
        /**
         * New settings that live on the Media Tags tab (drawn only once it opens, so
         * the banner cannot point at their controls): one banner entry per section of
         * that tab, per group on Groups, opening it there.
         * @param {string[]} ids - The new setting ids to route.
         * @param {Object} locations - GET whats-new `mediaTags`: id -> {page, tab, group} (`tab`: one of the Media Tags tab's own tabs).
         * @returns {Array<{tab: string, tabLabel: string, title: string, href: string, mediaTags: {section: string, group: ?string}, ids: string[]}>}
         */
        function jeMediaTagsWhatsNewEntries(ids, locations) {
            // The page is plain English: no translation keys.
            var groupName = function(group) {
                return ({people:'People',quality:'Quality',rating:'Rating',ageRating:'Age Rating',language:'Language',genre:'Genre',status:'Status',awards:'Awards',logos:'Logos',custom:'Custom'})[group] || jeHumanizeSettingId(group);
            };
            var entries = {};
            var order = [];
            ids.forEach(function(id) {
                var at = locations[id];
                if (!at || !at.tab) return;
                var group = at.tab === 'groups' && at.group ? at.group : null;
                var key = at.tab + ':' + (group || '');
                if (!entries[key]) {
                    var tabName = ({overview:'Overview',layout:'Layout defaults',groups:'Groups',rules:'Rules',colours:'Colours and text',badges:'Status badges',server:'Server'})[at.tab] || jeHumanizeSettingId(at.tab);
                    entries[key] = {
                        tab: 'media-tags',
                        tabLabel: 'Media Tags',
                        title: group ? tabName + ' \u203a ' + groupName(group) : tabName,
                        href: '#/configurationpage?name=Jellyfin%20Enhanced&jeSection=media-tags&tab=' + encodeURIComponent(at.tab) + (group ? '&group=' + encodeURIComponent(group) : ''),
                        mediaTags: { section: at.tab, group: group },
                        ids: []
                    };
                    order.push(key);
                }
                entries[key].ids.push(id);
            });
            return order.map(function(key) { return entries[key]; });
        }
        // jeMediaTagsWhatsNewEntries: end

        // Warns when this build does not support the running Jellyfin or the file was replaced (GET host-compat).
        function checkHostCompat() {
            ApiClient.ajax({
                type: 'GET',
                url: ApiClient.getUrl('/JellyfinEnhanced/host-compat'),
                dataType: 'json'
            }).then(function(data) {
                var banner = document.getElementById('je-host-mismatch-warning');
                if (!banner) return;
                if (!data || (!data.unsupported && !data.stale)) {
                    banner.style.display = 'none';
                    return;
                }
                var unsupported = !!data.unsupported;
                document.getElementById('je-host-mismatch-title').textContent = data.stale
                    ? 'Plugin restart required'
                    : 'This Jellyfin version is not supported yet';
                document.getElementById('je-host-mismatch-msg').textContent = ' ' + (data.message || '');
                var hostMajor = parseInt(String(data.hostVersion || ''), 10);
                document.getElementById('je-host-unsupported-check').style.display = unsupported ? '' : 'none';
                document.getElementById('je-host-unsupported-line').textContent = isNaN(hostMajor) ? 'this Jellyfin version' : 'Jellyfin ' + hostMajor;
                banner.style.display = '';
            }).catch(function(err) {
                console.warn('[JE] host-compat check failed:', err);
            });
        }

        function checkWhatsNew() {
            ApiClient.ajax({
                type: 'GET',
                url: ApiClient.getUrl('/JellyfinEnhanced/whats-new'),
                dataType: 'json'
            }).then(function(data) {
                var pluginVersion = data && data.pluginVersion;
                if (!pluginVersion) return;

                // Drop ids that no longer exist in this build (renamed/removed).
                var newSettings = (data && data.newSettings) || {};
                var perSetting = Object.keys(newSettings).map(function(id) {
                    var el = document.getElementById(id);
                    var tabContent = el ? el.closest('.jellyfin-tab-content') : null;
                    // The Media Tags tab's controls (when it is already open) get its own entries below.
                    if (tabContent && tabContent.id === 'media-tags') return null;
                    return tabContent ? { id: id, tab: tabContent.id, selector: '#' + id, title: jeHumanizeSettingId(id), version: newSettings[id] } : null;
                }).filter(Boolean);

                // Settings on the Media Tags tab get entries opening it there.
                var mediaTags = (data && data.mediaTags) || {};
                var onMain = new Set(perSetting.map(function(f) { return f.id; }));
                var moved = Object.keys(newSettings).filter(function(id) { return !onMain.has(id) && mediaTags[id]; });
                var je = window.JellyfinEnhanced;

                // One group per release, newest first; '' is not released yet (a development build).
                var versions = Array.from(new Set(perSetting.concat(moved.map(function(id) { return { version: newSettings[id] }; }))
                    .map(function(f) { return f.version; }))).sort(jeCompareReleases);
                var dates = (data && data.releaseDates) || {};
                var releases = versions.map(function(version) {
                    var movedEntries = jeMediaTagsWhatsNewEntries(moved.filter(function(id) { return newSettings[id] === version; }), mediaTags);
                    return {
                        version: version,
                        date: dates[version] || '',
                        entries: groupWhatsNewByFieldset(perSetting.filter(function(f) { return f.version === version; })).concat(movedEntries)
                    };
                });

                renderWhatsNewBanner(releases, pluginVersion);
                renderWhatsNewBadges(perSetting);
                jeWatchMediaTagsBadges(newSettings);
            }).catch(function(err) {
                console.warn('[JE] whats-new check failed:', err);
            });
        }

        /** Sorts release versions newest first, with '' (not released yet) before all of them. */
        function jeCompareReleases(a, b) {
            if (!a || !b) return a ? 1 : (b ? -1 : 0);
            return b.localeCompare(a, 'en', { numeric: true });
        }

        /** "yyyy-mm-dd" -> "DD-MMM-YYYY", the same day in every time zone. */
        function jeReleaseDate(date) {
            var parts = String(date || '').split('-').map(Number);
            return parts.length === 3 && parts.every(Boolean) ? formatDateDMY(new Date(parts[0], parts[1] - 1, parts[2])) : '';
        }

        /** The release-notes link of one version, or of the full release list without one. */
        function jeReleaseNotesLink(version) {
            var link = document.createElement('a');
            link.href = 'https://github.com/n00bcodr/Jellyfin-Enhanced/releases' + (version ? '/tag/' + encodeURIComponent(version) : '');
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.className = 'je-whats-new-release-link';
            var icon = document.createElement('i');
            icon.className = 'material-icons';
            icon.setAttribute('aria-hidden', 'true');
            icon.textContent = 'open_in_new';
            link.appendChild(icon);
            link.appendChild(document.createTextNode('Release notes'));
            return link;
        }

        var _jeAutoFieldsetIdCounter = 0;

        /** Tab content id (e.g. "seerr") -> its visible nav label (e.g. "Seerr"), read straight off the tab button so it never drifts from what's on screen. */
        function jeTabLabel(tabId) {
            var btn = document.querySelector('.jellyfin-tab-button[data-tab="' + tabId + '"] h3');
            if (!btn) return tabId;
            var clone = btn.cloneNode(true);
            clone.querySelectorAll('i.material-icons, img').forEach(function(el) { el.remove(); });
            var text = clone.textContent.trim();
            return text || tabId;
        }

        /** Collapses new settings to one banner entry per fieldset, so a whole new feature reads as one line, not a wall of chips. */
        function groupWhatsNewByFieldset(perSetting) {
            var newIdSet = new Set(perSetting.map(function(f) { return f.id; }));
            var groups = {};
            var order = [];
            perSetting.forEach(function(f) {
                var fieldset = document.querySelector(f.selector).closest('fieldset');
                var legend = fieldset ? fieldset.querySelector(':scope > legend.sectionTitle') : null;
                var title = f.title;
                if (legend) {
                    var clone = legend.cloneNode(true);
                    clone.querySelectorAll('i.material-icons, img').forEach(function(el) { el.remove(); });
                    var legendText = clone.textContent.trim();
                    if (legendText) title = legendText;
                }
                var key = f.tab + ':' + title;
                if (!groups[key]) {
                    // Flash the whole fieldset only when every control in it is new;
                    // otherwise flash each new control individually.
                    var selector = f.selector;
                    var isWholeFieldset = false;
                    if (fieldset) {
                        var allIds = Array.from(fieldset.querySelectorAll('input[id], select[id], textarea[id], button[id]')).map(function(el) { return el.id; });
                        var allNew = allIds.length > 0 && allIds.every(function(id) { return newIdSet.has(id); });
                        if (allNew) {
                            if (!fieldset.id) fieldset.id = 'je-fieldset-auto-' + (++_jeAutoFieldsetIdCounter);
                            selector = '#' + fieldset.id;
                            isWholeFieldset = true;
                        }
                    }
                    groups[key] = {
                        tab: f.tab,
                        tabLabel: jeTabLabel(f.tab),
                        selector: selector,
                        title: title,
                        isWholeFieldset: isWholeFieldset,
                        flashSelectors: [isWholeFieldset ? selector : f.selector]
                    };
                    order.push(key);
                } else if (!groups[key].isWholeFieldset) {
                    groups[key].flashSelectors.push(f.selector);
                }
            });
            return order.map(function(key) { return groups[key]; });
        }

        function dismissWhatsNew() {
            ApiClient.ajax({ type: 'POST', url: ApiClient.getUrl('/JellyfinEnhanced/whats-new/dismiss') })
                .catch(function(err) { console.warn('[JE] whats-new dismiss failed:', err); });
            renderWhatsNewBanner([]);
            renderWhatsNewBadges([]);
        }

        /** One row per tab, each with a button per new settings group. */
        function jeWhatsNewRows(entries) {
            var box = document.createElement('div');
            var rows = new Map();
            entries.forEach(function(f) {
                var chips = rows.get(f.tabLabel);
                if (!chips) {
                    var row = document.createElement('div');
                    row.className = 'je-whats-new-row';
                    var name = document.createElement('span');
                    name.className = 'je-whats-new-tab';
                    name.textContent = f.tabLabel;
                    chips = document.createElement('div');
                    chips.className = 'je-whats-new-chips';
                    row.appendChild(name);
                    row.appendChild(chips);
                    box.appendChild(row);
                    rows.set(f.tabLabel, chips);
                }
                var chip = document.createElement('button');
                chip.type = 'button';
                chip.className = 'je-whats-new-chip';
                chip.textContent = f.title;
                chip.setAttribute('aria-label', f.tabLabel + ': ' + f.title);
                chip.addEventListener('click', function() {
                    // Settings on the Media Tags tab: open it at their section, in place.
                    if (f.mediaTags) jeOpenMediaTags(f.mediaTags.section, f.mediaTags.group, true);
                    else jeJumpToTab(f.tab, f.selector, f.flashSelectors);
                });
                chips.appendChild(chip);
            });
            return box;
        }

        /** One release as a dropdown: version, date and its rows. */
        function jeWhatsNewRelease(release, open) {
            var box = document.createElement('details');
            box.className = 'je-whats-new-release';
            box.open = open;
            var summary = document.createElement('summary');
            var name = document.createElement('strong');
            name.textContent = release.version ? 'v' + release.version : 'Not released yet';
            summary.appendChild(name);
            var date = jeReleaseDate(release.date);
            if (date) {
                var when = document.createElement('span');
                when.className = 'je-whats-new-date';
                when.textContent = date;
                summary.appendChild(when);
            }
            if (release.version) summary.appendChild(jeReleaseNotesLink(release.version));
            box.appendChild(summary);
            box.appendChild(jeWhatsNewRows(release.entries));
            return box;
        }

        /**
         * Draws the What's New notice on Overview.
         * @param {Array<{version: string, date: string, entries: Object[]}>} releases - Newest first; version '' is not released yet.
         * @param {string} [pluginVersion] - The running version; without one the notice is only removed.
         */
        function renderWhatsNewBanner(releases, pluginVersion) {
            // A card that several releases added settings to is one area.
            var areas = new Set([].concat.apply([], releases.map(function(release) {
                return release.entries.map(function(entry) { return entry.tabLabel + ':' + entry.title; });
            }))).size;
            var single = releases.length === 1 ? releases[0] : null;
            var existing = document.getElementById('je-whats-new-banner');
            if (existing) existing.remove();
            if (!pluginVersion) return;

            var banner = document.createElement('div');
            banner.id = 'je-whats-new-banner';
            banner.className = 'je-info-banner je-fieldset-wide je-whats-new-banner';

            var materialIcon = function(name) {
                var el = document.createElement('i');
                el.className = 'material-icons';
                el.setAttribute('aria-hidden', 'true');
                el.textContent = name;
                return el;
            };

            var closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'je-whats-new-close';
            closeBtn.title = 'Dismiss';
            closeBtn.setAttribute('aria-label', 'Dismiss');
            closeBtn.appendChild(materialIcon('close'));
            closeBtn.addEventListener('click', dismissWhatsNew);
            banner.appendChild(closeBtn);

            var icon = document.createElement('i');
            icon.className = 'material-icons je-info-icon';
            icon.setAttribute('aria-hidden', 'true');
            icon.textContent = 'auto_awesome';
            banner.appendChild(icon);

            var body = document.createElement('div');

            var headingRow = document.createElement('div');
            headingRow.className = 'je-whats-new-heading-row';
            // One release: name it here. Several: each gets its own dropdown below.
            var heading = document.createElement('strong');
            heading.textContent = !single
                ? (releases.length ? 'New since you last checked' : 'No new settings in v' + pluginVersion + '.')
                : (single.version ? 'New in v' + single.version : 'New, not released yet');
            headingRow.appendChild(heading);
            if (single && jeReleaseDate(single.date)) {
                var when = document.createElement('span');
                when.className = 'je-whats-new-date';
                when.textContent = jeReleaseDate(single.date);
                headingRow.appendChild(when);
            }
            if (!releases.length) headingRow.appendChild(jeReleaseNotesLink(pluginVersion));
            else if (single && single.version) headingRow.appendChild(jeReleaseNotesLink(single.version));
            body.appendChild(headingRow);

            if (areas > 0) {
                var list = single ? jeWhatsNewRows(single.entries) : document.createElement('div');
                list.className = 'je-whats-new-list';
                if (!single) releases.forEach(function(release, index) { list.appendChild(jeWhatsNewRelease(release, index === 0)); });

                // Collapsing lasts until the next plugin version.
                var summary = document.createElement('span');
                summary.className = 'je-whats-new-summary';
                summary.textContent = areas === 1 ? '1 area has new settings' : areas + ' areas have new settings';
                var toggle = document.createElement('button');
                toggle.type = 'button';
                toggle.className = 'je-whats-new-toggle';
                var show = function(collapsed) {
                    list.hidden = collapsed;
                    summary.hidden = !collapsed;
                    toggle.textContent = collapsed ? 'Show' : 'Hide';
                    toggle.appendChild(materialIcon(collapsed ? 'expand_more' : 'expand_less'));
                    toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
                };
                var collapsedFor = null;
                try { collapsedFor = localStorage.getItem('je-whats-new-collapsed'); } catch (e) { /* private mode */ }
                show(collapsedFor === pluginVersion);
                toggle.addEventListener('click', function() {
                    var collapsed = !list.hidden;
                    show(collapsed);
                    try {
                        if (collapsed) localStorage.setItem('je-whats-new-collapsed', pluginVersion);
                        else localStorage.removeItem('je-whats-new-collapsed');
                    } catch (e) { /* private mode: not remembered */ }
                });
                headingRow.insertBefore(summary, headingRow.children[1] || null);
                headingRow.appendChild(toggle);
                body.appendChild(list);
            }

            banner.appendChild(body);
            var overview = document.getElementById('overview');
            if (overview) overview.insertBefore(banner, overview.firstChild);
        }

        var _jeMtNewSettings = {};
        var _jeMtBadgeObserver = null;

        /** Badges the new settings whose controls are drawn on the Media Tags tab (re-run when the tab redraws a section or opens a group). */
        function jeBadgeMediaTags() {
            var tab = document.getElementById('media-tags');
            if (!tab) return;
            Object.keys(_jeMtNewSettings).forEach(function(id) {
                var row = tab.querySelector('[data-field-row="' + id + '"]');
                var host = row && row.querySelector('[data-je-label], .je-ta-switch-name');
                if (!host || host.querySelector(':scope > .je-new-badge')) return;
                jeAppendNewBadge(host, _jeMtNewSettings[id]);
            });
        }

        function jeWatchMediaTagsBadges(newSettings) {
            _jeMtNewSettings = newSettings || {};
            var tab = document.getElementById('media-tags');
            if (!tab) return;
            if (!_jeMtBadgeObserver) {
                var queued = false;
                _jeMtBadgeObserver = new MutationObserver(function() {
                    if (queued) return;
                    queued = true;
                    requestAnimationFrame(function() { queued = false; jeBadgeMediaTags(); });
                });
                _jeMtBadgeObserver.observe(tab, { childList: true, subtree: true });
            }
            jeBadgeMediaTags();
        }

        function jeAppendNewBadge(container, version) {
            if (!container) return;
            var badge = document.createElement('span');
            badge.className = 'je-new-badge';
            var badgeIcon = document.createElement('i');
            badgeIcon.className = 'material-icons';
            badgeIcon.setAttribute('aria-hidden', 'true');
            badgeIcon.textContent = 'auto_awesome';
            badge.appendChild(badgeIcon);
            badge.appendChild(document.createTextNode(version ? ('New in v' + version) : 'New, not released yet'));
            container.appendChild(badge);
        }

        /** When a whole fieldset (or expander) is new, badge just its legend (or summary) instead of every control inside it. Each badge names the release that added its own setting. */
        function renderWhatsNewBadges(perSetting) {
            document.querySelectorAll('.je-new-badge').forEach(function(b) { b.remove(); });
            jeBadgeMediaTags();
            var versionById = new Map(perSetting.map(function(f) { return [f.id, f.version]; }));

            var byFieldset = new Map();
            var noFieldset = [];
            perSetting.forEach(function(f) {
                var el = document.getElementById(f.id);
                if (!el) return;
                var fieldset = el.closest('fieldset');
                if (!fieldset) { noFieldset.push(el); return; }
                if (!byFieldset.has(fieldset)) byFieldset.set(fieldset, []);
                byFieldset.get(fieldset).push(el);
            });

            noFieldset.forEach(function(el) {
                jeAppendNewBadge(el.closest('label') || el.parentElement, versionById.get(el.id));
            });

            byFieldset.forEach(function(newEls, fieldset) {
                if (jeAllControlsNew(fieldset, versionById)) {
                    jeAppendNewBadge(fieldset.querySelector(':scope > legend.sectionTitle'), versionById.get(newEls[0].id));
                } else {
                    newEls.forEach(function(el) {
                        // Same rule one level down: an expander whose controls are all new gets
                        // one badge on its summary, and a tag row (Enable + Position) one on its label.
                        var details = el.closest('details');
                        var host = (details && jeAllControlsNew(details, versionById))
                            ? details.querySelector(':scope > summary')
                            : (el.closest('.je-tag-row') ? el.closest('.je-tag-row').querySelector('label') : (el.closest('label') || el.parentElement));
                        if (!host || host.querySelector(':scope > .je-new-badge')) return;
                        jeAppendNewBadge(host, versionById.get(el.id));
                    });
                }
            });
        }

        /** True when every control inside container is a setting the same release added. */
        function jeAllControlsNew(container, versionById) {
            var ids = Array.from(container.querySelectorAll('input[id], select[id], textarea[id], button[id]')).map(function(el) { return el.id; });
            return ids.length > 0 && ids.every(function(id) { return versionById.has(id) && versionById.get(id) === versionById.get(ids[0]); });
        }

        /**
         * Overview → Optional Dependencies
         * Renders a card per optional plugin with its detected state.
         * Sources the booleans populated by checkInstalledPlugins() —
         * `null` means the /Plugins probe hasn't completed (or failed),
         * rendered as "Checking…" rather than asserting missing.
         */
        var OPTIONAL_PLUGINS = [
            { key: 'fileTransformation', name: 'File Transformation', icon: 'transform',       url: 'https://github.com/IAmParadox27/jellyfin-plugin-file-transformation', purpose: 'Required by Custom Tabs, Plugin Pages, and other plugins that modify the web client.', getFlag: function(){ return hasFileTransformation; } },
            { key: 'pluginPages',        name: 'Plugin Pages',        icon: 'view_list',       url: 'https://github.com/IAmParadox27/jellyfin-plugin-pages',               purpose: 'Sidebar pages for Bookmarks, Hidden Content, Requests, Calendar.',                   getFlag: function(){ return hasPluginPages; } },
            { key: 'customTabs',         name: 'Custom Tabs',         icon: 'tab',             url: 'https://github.com/IAmParadox27/jellyfin-plugin-custom-tabs',         purpose: 'Home-page tab entries for Bookmarks, Hidden Content, Requests, Calendar.',          getFlag: function(){ return hasCustomTabs; } },
            { key: 'introSkipper',       name: 'Intro Skipper',       icon: 'skip_next',       url: 'https://github.com/intro-skipper/intro-skipper',                      purpose: 'Source of timestamps for Auto-skip. Either this or TheIntroDB is enough.',           getFlag: function(){ return hasIntroSkipper; } },
            { key: 'theIntroDb',         name: 'TheIntroDB',          icon: 'skip_next',       url: 'https://github.com/TheIntroDB/jellyfin-plugin',                      purpose: 'Source of timestamps for Auto-skip. Either this or Intro Skipper is enough.',         getFlag: function(){ return hasTheIntroDb; } },
            { key: 'inPlayerEpisodePreview', name: 'In-Player Episode Preview', icon: 'movie_filter', url: 'https://github.com/Namo2/InPlayerEpisodePreview',            purpose: 'Enables the in-player Episode Preview keyboard shortcut.',                           getFlag: function(){ return hasInPlayerEpisodePreview; } },
            { key: 'kefinTweaks',        name: 'KefinTweaks',         icon: 'bookmark_border', url: 'https://github.com/ranaldsgift/KefinTweaks',                          purpose: 'Renders the Watchlist UI in Jellyfin. Required to view watchlisted items from the Seerr Watchlist features. Installs as a web-mod (not a normal plugin), detected via its injected scripts.', getFlag: function(){ return hasKefinTweaks; } }
        ];
        function renderOptionalPluginsDashboard() {
            var root = document.getElementById('je-optional-plugins');
            if (!root) return;
            root.textContent = '';
            OPTIONAL_PLUGINS.forEach(function(dep) {
                var flag = dep.getFlag();
                var state, statusText;
                if (flag === true)       { state = 'installed'; statusText = 'Installed'; }
                else if (flag === false) { state = 'missing';   statusText = 'Not installed'; }
                else                     { state = 'unknown';   statusText = 'Checking…'; }

                // When the plugin is installed-but-disabled (status ≠ Active),
                // flip to an amber "disabled" state so the admin knows to
                // re-enable it rather than wonder why features don't work.
                if (flag === false && _jeDisabledPlugins[dep.key]) {
                    state = 'warn';
                    statusText = 'Installed but disabled in Dashboard > Plugins';
                }

                // Only surface a compat warning for Custom Tabs when we've
                // actually completed the probe — not while it's still pending
                // (customTabsCompatState === null). This avoids a transient
                // "incompatible" flash during the initial load.
                if (dep.key === 'customTabs' && flag === true) {
                    if (customTabsCompatState === 'incompatible') {
                        state = 'warn';
                        statusText = 'Installed, config shape not recognized (auto-create disabled)';
                    } else if (customTabsCompatState === 'probe-failed') {
                        state = 'warn';
                        statusText = "Installed, couldn't read config (auto-create disabled)";
                    } else if (customTabsCompatState === null) {
                        statusText = 'Installed, checking config…';
                    }
                }
                var card = document.createElement('div');
                card.className = 'je-optional-plugin-card je-state-' + state;
                var icon = document.createElement('i');
                icon.className = 'material-icons je-optional-plugin-icon';
                icon.setAttribute('aria-hidden', 'true');
                icon.textContent = state === 'installed' ? 'check_circle'
                                 : state === 'warn'      ? 'warning'
                                 : state === 'unknown'   ? 'help_outline'
                                 : 'radio_button_unchecked';
                card.appendChild(icon);
                var body = document.createElement('div');
                body.className = 'je-optional-plugin-body';
                var name = document.createElement('div');
                name.className = 'je-optional-plugin-name';
                name.textContent = dep.name;
                body.appendChild(name);
                var status = document.createElement('div');
                status.className = 'je-optional-plugin-status';
                status.textContent = statusText;
                body.appendChild(status);
                var purpose = document.createElement('div');
                purpose.className = 'je-optional-plugin-purpose';
                purpose.textContent = dep.purpose;
                body.appendChild(purpose);
                card.appendChild(body);

                // External link icon in the top-right — opens the plugin's
                // home repo in a new tab. noopener/noreferrer both for security
                // and so the opened page can't manipulate this window.
                if (dep.url) {
                    var link = document.createElement('a');
                    link.className = 'je-optional-plugin-link';
                    link.href = dep.url;
                    link.target = '_blank';
                    link.rel = 'noopener noreferrer';
                    link.title = 'Open ' + dep.name + ' on GitHub';
                    link.setAttribute('aria-label', 'Open ' + dep.name + ' on GitHub');
                    var linkIcon = document.createElement('i');
                    linkIcon.className = 'material-icons';
                    linkIcon.setAttribute('aria-hidden', 'true');
                    linkIcon.textContent = 'open_in_new';
                    link.appendChild(linkIcon);
                    card.appendChild(link);
                }

                root.appendChild(card);
            });
        }

        /**
         * Overview → Features
         * Renders a row per JE feature with one of three states:
         *   - on   (green)   : enabled and all required deps/config present
         *   - warn (amber)   : enabled but missing a dep or required config
         *   - off  (faded)   : disabled
         * Clicking a row jumps to the tab where the feature lives.
         *
         * Rules reference form inputs (live DOM) rather than a snapshot so this
         * updates correctly after every dependency re-evaluation.
         */
        function renderFeaturesDashboard() {
            var root = document.getElementById('je-features-dashboard');
            if (!root) return;

            function bool(id) {
                var el = document.getElementById(id);
                return !!(el && el.checked);
            }
            function val(id) {
                var el = document.getElementById(id);
                return el ? (el.value || '').trim() : '';
            }
            function anyArrConfigured(requireEnabled) {
                var cards = document.querySelectorAll('#sonarrInstancesList .arr-instance-card, #radarrInstancesList .arr-instance-card');
                for (var i = 0; i < cards.length; i++) {
                    var url = cards[i].querySelector('.arr-instance-url');
                    var key = cards[i].querySelector('.arr-instance-apikey');
                    var enabled = cards[i].querySelector('.arr-instance-enabled');
                    if (url && key && url.value.trim() && key.value.trim()
                        && (!requireEnabled || !enabled || enabled.checked)) return true;
                }
                return false;
            }
            function seerrConfigured() {
                return !!val('jellyseerrUrls') && !!val('JellyseerrApiKey');
            }

            var features = [];
            function feat(name, enabled, tab, detail, warn) {
                if (!enabled) { features.push({ name: name, state: 'off', tab: tab, detail: 'Disabled' }); return; }
                features.push({ name: name, state: warn ? 'warn' : 'on', tab: tab, detail: detail });
            }

            // Display
            feat('Remove from Continue Watching', bool('removeContinueWatchingEnabled'), 'display', 'Enabled');
            var tagCount = ['QualityTagsEnabled','GenreTagsEnabled','LanguageTagsEnabled','RatingTagsEnabled','AgeRatingTagsEnabled','StatusTagsEnabled','AwardsTagsEnabled','LogoTagsEnabled','CustomTagsEnabled','PeopleTagsEnabled'].filter(function (k) { return _jeMediaTagsConfig && _jeMediaTagsConfig[k] === true; }).length;
            feat('Media Tags', tagCount > 0, 'display', tagCount + ' tag type(s) enabled');
            feat('Random Button', bool('randomButtonEnabled'), 'display', 'Enabled');

            // Playback
            feat('Custom Pause Screen', bool('pauseScreenEnabled'), 'playback', 'Enabled');
            feat('Age Rating on Playback Start', bool('showPlaybackRatingBadge'), 'playback', 'Enabled');
            feat('Long press for 2x speed', bool('longPress2xEnabled'), 'playback', 'Enabled (touch devices)');
            feat('Subtitle sync button', bool('subtitleSyncButtonEnabled'), 'playback', 'Enabled');
            feat('Picture-in-Picture button', bool('pipButtonEnabled'), 'playback', 'Enabled');
            feat('Jump to last position button', bool('jumpBackButtonEnabled'), 'playback', 'Enabled');
            var autoSkip = ['Intro', 'Outro', 'Recap', 'Preview', 'Commercial'].some(function(t) { return bool('autoSkip' + t); });
            var autoSkipWarn = autoSkip && hasIntroSkipper !== true && hasTheIntroDb !== true;
            feat('Auto-skip segments', autoSkip, 'playback',
                autoSkipWarn ? 'Enabled but neither Intro Skipper nor TheIntroDB is installed' : 'Enabled',
                autoSkipWarn);
            var tabSwitch = bool('autoPauseEnabled') || bool('autoResumeEnabled') || bool('autoPipEnabled');
            feat('Tab-switch actions', tabSwitch, 'playback', 'Auto-pause / resume / PiP');

            // Pages
            var bookmarksWarn = bool('bookmarksEnabled') && (
                (bool('bookmarksUsePluginPages') && hasPluginPages !== true) ||
                (bool('bookmarksUseCustomTabs')  && hasCustomTabs  !== true)
            );
            feat('Bookmarks', bool('bookmarksEnabled'), 'pages',
                bookmarksWarn ? 'Missing required integration plugin' : 'Enabled',
                bookmarksWarn);
            var hcWarn = bool('hiddenContentEnabled') && (
                (bool('hiddenContentUsePluginPages') && hasPluginPages !== true) ||
                (bool('hiddenContentUseCustomTabs')  && hasCustomTabs  !== true)
            );
            feat('Hidden Content', bool('hiddenContentEnabled'), 'pages',
                hcWarn ? 'Missing required integration plugin' : 'Enabled',
                hcWarn);
            var reqWarn = bool('downloadsPageEnabled') && !seerrConfigured() && !anyArrConfigured();
            feat('Requests Page', bool('downloadsPageEnabled'), 'pages',
                reqWarn ? 'Enabled but neither Seerr nor *arr is configured' : 'Enabled',
                reqWarn);
            var calWarn = bool('calendarPageEnabled') && !anyArrConfigured();
            feat('Calendar Page', bool('calendarPageEnabled'), 'pages',
                calWarn ? 'Enabled but no *arr instance is configured' : 'Enabled',
                calWarn);

            // Custom splash screen / branding. Both the splash screen and the
            // branding image uploads (icons/favicon/logos) are handled by Jellyfin
            // Enhanced itself at request time, so no extra plugin is required.
            var splashOn = bool('enableCustomSplashScreen');
            feat('Custom splash / branding', splashOn, 'extras', 'Enabled', false);

            // Extras
            var elsewhereWarn = bool('elsewhereEnabled') && !val('TMDB_API_KEY') && !hasJellyseerrConfigured();
            feat('Elsewhere (streaming providers)', bool('elsewhereEnabled'), 'elsewhere',
                elsewhereWarn ? 'Enabled but neither a TMDB API key nor Seerr is configured' : 'Enabled',
                elsewhereWarn);

            // Seerr
            var seerrWarn = bool('jellyseerrEnabled') && !seerrConfigured();
            feat('Seerr integration', bool('jellyseerrEnabled'), 'seerr',
                seerrWarn ? 'Enabled but Seerr URL or API key missing' : 'Enabled',
                seerrWarn);

            var seerrLinkOn = bool('jellyseerrEnabled') && bool('jellyseerrShowDetailPageLink');
            var seerrLinkWarn = seerrLinkOn && !seerrConfigured();
            feat('Seerr detail-page link', seerrLinkOn, 'seerr',
                seerrLinkWarn ? 'Enabled but Seerr URL or API key missing' : 'Enabled',
                seerrLinkWarn);

            // Watchlist (Seerr tab). Sync and "add requested → watchlist" both
            // need KefinTweaks to actually render the watchlist UI in Jellyfin;
            // the feature writes the data either way, but the user can't see
            // it without KefinTweaks.
            var watchlistAny = bool('addRequestedMediaToWatchlist') || bool('syncJellyseerrWatchlist');
            var watchlistWarn = watchlistAny && hasKefinTweaks !== true;
            feat('Watchlist sync', watchlistAny, 'seerr',
                watchlistWarn ? 'Enabled but KefinTweaks plugin not installed (watchlist UI won\'t render)' : 'Enabled',
                watchlistWarn);

            // *arr
            var arrLinksWarn = bool('arrLinksEnabled') && !anyArrConfigured();
            feat('*arr detail-page links', bool('arrLinksEnabled'), 'arr',
                arrLinksWarn ? 'Enabled but no *arr instance is configured' : 'Enabled',
                arrLinksWarn);
            var arrSearchWarn = bool('arrSearchEnabled') && !anyArrConfigured(true);
            feat('*arr Search & Manage', bool('arrSearchEnabled'), 'arr',
                arrSearchWarn ? 'Enabled but no *arr instance is configured' : 'Enabled',
                arrSearchWarn);
            var tagsSyncWarn = bool('arrTagsSyncEnabled') && !anyArrConfigured();
            feat('*arr tags sync', bool('arrTagsSyncEnabled'), 'arr',
                tagsSyncWarn ? 'Enabled but no *arr instance is configured' : 'Enabled',
                tagsSyncWarn);

            // Stable ordering: warnings first, then on, then off
            features.sort(function(a, b) {
                var ord = { warn: 0, on: 1, off: 2 };
                return ord[a.state] - ord[b.state];
            });

            root.textContent = '';
            if (features.length === 0) {
                var empty = document.createElement('div');
                empty.className = 'je-checklist-empty';
                empty.textContent = 'No features configured yet.';
                root.appendChild(empty);
                return;
            }
            features.forEach(function(f) {
                var row = document.createElement('button');
                row.type = 'button';
                row.className = 'je-feature-row je-state-' + f.state;
                row.setAttribute('data-target', f.tab);
                var icon = document.createElement('i');
                icon.className = 'material-icons je-feature-icon';
                icon.setAttribute('aria-hidden', 'true');
                icon.textContent = f.state === 'on'   ? 'check_circle'
                                 : f.state === 'warn' ? 'warning'
                                 : 'radio_button_unchecked';
                row.appendChild(icon);
                var body = document.createElement('div');
                body.className = 'je-feature-body';
                var name = document.createElement('div');
                name.className = 'je-feature-name';
                name.textContent = f.name;
                body.appendChild(name);
                var detail = document.createElement('div');
                detail.className = 'je-feature-detail';
                detail.textContent = f.detail;
                body.appendChild(detail);
                row.appendChild(body);
                row.addEventListener('click', function() {
                    var targetTab = f.tab;
                    var tabBtn = document.querySelector('.jellyfin-tab-button[data-tab="' + targetTab + '"]');
                    if (tabBtn) tabBtn.click();
                });
                root.appendChild(row);
            });
        }
