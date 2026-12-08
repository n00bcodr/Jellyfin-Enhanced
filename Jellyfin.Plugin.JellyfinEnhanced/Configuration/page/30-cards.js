// Cards with their own lists: MDBList rating sources, regions, Spoiler Guard libraries.
// Part of the configuration page script: see Configuration/page/README.md.

        // Cache of the four "JE owns this Custom Tabs entry" booleans from the
        // most recently loaded config. Sync uses these to decide whether a
        // matching CT entry was created by JE (safe to delete) or by the admin
        // (must not touch). saveConfig writes the updated values back as part
        // of its single config write.
        var _jeCustomTabOwnedCache = Object.create(null);

        // The last loaded configuration, for the Media Tags card and the
        // Overview (Media Tags settings are edited on the Media Tags tab).
        var _jeMediaTagsConfig = null;

        /**
         * Fill the Display tab's Media Tags card: tag types on for new users,
         * the default look and the server tag cache state.
         * @param {Object} config - The plugin configuration.
         */
        function renderMediaTagsCard(config) {
            _jeMediaTagsConfig = config;
            var facts = document.getElementById('jeMediaTagsCardFacts');
            if (!facts) return;
            var names = { QualityTagsEnabled: 'Quality', GenreTagsEnabled: 'Genre', LanguageTagsEnabled: 'Language', RatingTagsEnabled: 'Rating', AgeRatingTagsEnabled: 'Age rating', StatusTagsEnabled: 'Status', AwardsTagsEnabled: 'Awards', LogoTagsEnabled: 'Logos', CustomTagsEnabled: 'Custom', PeopleTagsEnabled: 'People' };
            var on = Object.keys(names).filter(function (k) { return config[k] === true; }).map(function (k) { return names[k]; });
            var layout = String(config.TagLayout || 'corners').toLowerCase();
            var rows = [
                ['On for new users', on.length ? on.join(', ') : 'None'],
                ['Default look', layout.charAt(0).toUpperCase() + layout.slice(1) + ', ' + (String(config.TagLabelDensity || '').toLowerCase() === 'compact' ? 'compact' : 'full') + ' labels'],
                ['Server tag cache', config.TagCacheServerMode !== false ? 'On' : 'Off'],
                ['Native poster tags', config.NativePosterTagsEnabled === true ? 'On' : 'Off']
            ];
            facts.textContent = '';
            rows.forEach(function (row) {
                var dt = document.createElement('dt');
                dt.textContent = row[0];
                var dd = document.createElement('dd');
                dd.textContent = row[1];
                facts.appendChild(dt);
                facts.appendChild(dd);
            });
            updateClearTagCachesQuickBtnVisibility();
        }

        // Updates the disabled/opacity styling on the up/down buttons so the
        // top row can't go up and the bottom row can't go down.
        function refreshQualityCatAdminArrows(container) {
            var rows = container.querySelectorAll('.je-quality-cat-admin-row');
            rows.forEach(function (row, idx) {
                var up = row.querySelector('.je-cat-up');
                var down = row.querySelector('.je-cat-down');
                var first = idx === 0;
                var last = idx === rows.length - 1;
                if (up) {
                    up.disabled = first;
                    up.style.opacity = first ? '0.4' : '1';
                    up.style.cursor = first ? 'not-allowed' : 'pointer';
                }
                if (down) {
                    down.disabled = last;
                    down.style.opacity = last ? '0.4' : '1';
                    down.style.cursor = last ? 'not-allowed' : 'pointer';
                }
            });
        }

        // MDBList rating sources: key (matches the API's source string), display
        // label, and logo filename (served via the "mdblist-logos" CDN source,
        // see CdnAssetService.cs).
        var MDBLIST_SOURCES = [
            { key: 'tmdb', label: 'TMDB', logo: 'tmdb.png' },
            { key: 'tomatoes', label: 'RT Critic', logo: 'rottentomatoes.png' },
            { key: 'popcorn', label: 'RT Audience', logo: 'rottentomatoes_audience.png' },
            { key: 'imdb', label: 'IMDb', logo: 'imdb.png' },
            { key: 'trakt', label: 'Trakt', logo: 'trakt.png' },
            { key: 'metacritic', label: 'Metascore', logo: 'metacritic.png' },
            { key: 'metacriticuser', label: 'Metacritic User', logo: 'metacritic_audience.png' },
            { key: 'letterboxd', label: 'Letterboxd', logo: 'letterboxd.png' },
            { key: 'rogerebert', label: 'Roger Ebert', logo: 'rogerebert.png' },
            { key: 'myanimelist', label: 'MAL', logo: 'myanimelist.png' },
            { key: 'master', label: 'Master', logo: 'master.png' },
        ];

        // Builds the checkbox+logo+reorder row list from the saved
        // MdblistRatingsSources comma string; empty means every source is
        // checked, in MDBLIST_SOURCES' built-in order. Rebuilt fresh on every
        // load (unlike the quality-category rows, which reorder fixed static
        // HTML) since the row set itself doesn't otherwise exist in the DOM.
        // The Services tab shows a linked copy of the MDBList card (see jeAdmin.js, mirrorOf). The
        // admin script copies plain markup into a mirror but would drop the ticks and arrow
        // handling of this list, so both lists are built here and kept in step (syncMdblistSources).
        // Each row also has a scale dropdown, saved as MdblistRatingsSourceScales ("imdb:10,trakt:5").
        var MDBLIST_SCALE_OPTIONS = [['', 'Default'], ['100', '0-100'], ['10', '0-10'], ['5', '0-5']];
        var MDBLIST_SOURCES_LIST_IDS = ['mdblistRatingsSourcesAdmin', 'mdblistRatingsSourcesAdmin--mirror'];

        function renderMdblistSourcesAdmin(config) {
            MDBLIST_SOURCES_LIST_IDS.forEach(function (id) {
                var container = document.getElementById(id);
                if (container) renderMdblistSourcesInto(container, config);
            });
        }

        function renderMdblistSourcesInto(container, config) {
            var configured = (config.MdblistRatingsSources || '').split(',')
                .map(function (s) { return s.trim().toLowerCase(); }).filter(Boolean);
            var knownKeys = MDBLIST_SOURCES.map(function (s) { return s.key; });
            var order = configured.length
                ? configured.filter(function (k) { return knownKeys.indexOf(k) !== -1; })
                : knownKeys.slice();
            // Any known source the admin's saved list doesn't mention (e.g. added
            // to MDBLIST_SOURCES after they last saved) still shows, unchecked if
            // the admin has an explicit (non-empty) list, checked otherwise.
            knownKeys.forEach(function (k) { if (order.indexOf(k) === -1) order.push(k); });

            var scales = {};
            (config.MdblistRatingsSourceScales || '').split(',').forEach(function (pair) {
                var parts = pair.split(':');
                if (parts.length === 2) scales[parts[0].trim().toLowerCase()] = parts[1].trim();
            });

            container.innerHTML = '';
            order.forEach(function (key) {
                var meta = MDBLIST_SOURCES.filter(function (s) { return s.key === key; })[0];
                if (!meta) return;
                var checked = configured.length === 0 || configured.indexOf(key) !== -1;

                var row = document.createElement('div');
                row.className = 'je-quality-cat-admin-row';
                row.dataset.sourceKey = key;

                var checkboxContainer = document.createElement('div');
                checkboxContainer.className = 'checkboxContainer';
                var label = document.createElement('label');
                var checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.className = 'je-mdblist-source-toggle';
                checkbox.checked = checked;
                var img = document.createElement('img');
                img.src = jeCdnUrl('mdblist-logos/' + meta.logo);
                img.alt = '';
                img.style.cssText = 'height:16px;vertical-align:middle;margin:0 8px;';
                var span = document.createElement('span');
                span.textContent = meta.label;
                label.appendChild(checkbox);
                label.appendChild(img);
                label.appendChild(span);
                checkboxContainer.appendChild(label);
                row.appendChild(checkboxContainer);

                var scaleSelect = document.createElement('select');
                scaleSelect.className = 'jea-input je-mdblist-source-scale';
                scaleSelect.setAttribute('aria-label', meta.label + ' scale');
                MDBLIST_SCALE_OPTIONS.forEach(function (o) {
                    var option = document.createElement('option');
                    option.value = o[0];
                    option.textContent = o[1];
                    scaleSelect.appendChild(option);
                });
                scaleSelect.value = ['100', '10', '5'].indexOf(scales[key]) !== -1 ? scales[key] : '';
                row.appendChild(scaleSelect);

                var upBtn = document.createElement('button');
                upBtn.type = 'button';
                upBtn.className = 'jea-btn je-cat-up';
                upBtn.setAttribute('aria-label', 'Move up');
                upBtn.innerHTML = '<i class="material-icons" aria-hidden="true">arrow_upward</i>';
                var downBtn = document.createElement('button');
                downBtn.type = 'button';
                downBtn.className = 'jea-btn je-cat-down';
                downBtn.setAttribute('aria-label', 'Move down');
                downBtn.innerHTML = '<i class="material-icons" aria-hidden="true">arrow_downward</i>';
                row.appendChild(upBtn);
                row.appendChild(downBtn);

                container.appendChild(row);
            });
            refreshQualityCatAdminArrows(container);
        }

        // Rows left on "Default" are not saved, so they keep following Rating Scale.
        function computeMdblistRatingsSourceScales() {
            var container = document.getElementById('mdblistRatingsSourcesAdmin');
            if (!container) return '';
            return Array.from(container.querySelectorAll('.je-quality-cat-admin-row')).map(function (row) {
                var scale = row.querySelector('.je-mdblist-source-scale').value;
                return scale ? row.dataset.sourceKey + ':' + scale : '';
            }).filter(Boolean).join(',');
        }

        // Reads the current row order + checked state back into the
        // comma-separated MdblistRatingsSources string at save time.
        function computeMdblistRatingsSources() {
            var container = document.getElementById('mdblistRatingsSourcesAdmin');
            if (!container) return '';
            var rows = Array.from(container.querySelectorAll('.je-quality-cat-admin-row'));
            return rows.filter(function (row) {
                var cb = row.querySelector('.je-mdblist-source-toggle');
                return cb && cb.checked;
            }).map(function (row) { return row.dataset.sourceKey; }).join(',');
        }

        // Wire up/down arrow clicks for the MDBList sources list (delegated,
        // mirrors the quality-category handler above -- reuses the same
        // refreshQualityCatAdminArrows for the disabled-at-the-ends styling).
        // Copies the order and ticks of one MDBList sources list onto the other (the card and its
        // Services-tab copy), so an edit made in either one is what Save reads.
        function syncMdblistSources(from) {
            MDBLIST_SOURCES_LIST_IDS.forEach(function (id) {
                var to = document.getElementById(id);
                if (!to || to === from) return;
                Array.from(from.querySelectorAll('.je-quality-cat-admin-row')).forEach(function (row) {
                    var twin = to.querySelector('.je-quality-cat-admin-row[data-source-key="' + row.dataset.sourceKey + '"]');
                    if (!twin) return;
                    twin.querySelector('.je-mdblist-source-toggle').checked = row.querySelector('.je-mdblist-source-toggle').checked;
                    twin.querySelector('.je-mdblist-source-scale').value = row.querySelector('.je-mdblist-source-scale').value;
                    to.appendChild(twin);
                });
                refreshQualityCatAdminArrows(to);
            });
        }

        (function () {
            JEAdmin.onDocument('change', function (e) {
                var cb = e.target;
                if (!cb || !cb.classList || !(cb.classList.contains('je-mdblist-source-toggle') || cb.classList.contains('je-mdblist-source-scale'))) return;
                var list = cb.closest('#mdblistRatingsSourcesAdmin, #mdblistRatingsSourcesAdmin--mirror');
                if (list) syncMdblistSources(list);
            });
            JEAdmin.onDocument('click', function (e) {
                var arrows = MDBLIST_SOURCES_LIST_IDS.map(function (id) {
                    return '#' + id + ' .je-cat-up, #' + id + ' .je-cat-down';
                }).join(', ');
                var btn = e.target.closest && e.target.closest(arrows);
                if (!btn || btn.disabled) return;
                e.preventDefault();
                var row = btn.closest('.je-quality-cat-admin-row');
                if (!row) return;
                var parent = row.parentNode;
                if (!parent) return;
                var isUp = btn.classList.contains('je-cat-up');
                var sibling = isUp ? row.previousElementSibling : row.nextElementSibling;
                if (!sibling || !sibling.classList.contains('je-quality-cat-admin-row')) return;
                if (isUp) { parent.insertBefore(row, sibling); } else { parent.insertBefore(sibling, row); }
                refreshQualityCatAdminArrows(parent);
                syncMdblistSources(parent);
            });
        })();

        // Fallback used only if the CDN regions.txt fetch fails - mirrors js/elsewhere/elsewhere.js's fallback list.
        var JE_FALLBACK_REGIONS = {
            'US': 'United States', 'GB': 'United Kingdom', 'IN': 'India', 'CA': 'Canada',
            'DE': 'Germany', 'FR': 'France', 'JP': 'Japan', 'AU': 'Australia',
            'BR': 'Brazil', 'MX': 'Mexico', 'IE': 'Ireland', 'IT': 'Italy',
            'ES': 'Spain', 'NL': 'Netherlands', 'SE': 'Sweden', 'NO': 'Norway',
            'DK': 'Denmark', 'FI': 'Finland'
        };

        // Renders the Default Region <select> from a {code: name} map, preserving whichever
        // code should end up selected. Only falls back to 'US' when there was no existing
        // selection to preserve - an existing valid-but-uncommon code (e.g. one missing from
        // the small hardcoded fallback list, or if the CDN regions.txt is unreachable) is kept
        // as a synthetic option rather than silently swapped for 'US' and lost on next Save.
        function renderRegionOptions(regionsMap, selectedCode) {
            const select = document.querySelector('#DEFAULT_REGION');
            if (!select) return;
            const wanted = selectedCode ? selectedCode.toUpperCase() : 'US';
            const map = regionsMap[wanted] ? regionsMap : { ...regionsMap, [wanted]: wanted };
            while (select.firstChild) select.removeChild(select.firstChild);
            Object.entries(map)
                .sort((a, b) => a[1].localeCompare(b[1]))
                .forEach(([code, name]) => {
                    const option = document.createElement('option');
                    option.value = code;
                    option.textContent = name;
                    select.appendChild(option);
                });
            select.value = wanted;
        }

        // Populates the Default Region dropdown from the same CDN resource js/elsewhere/elsewhere.js
        // uses for its per-item region picker, so admins can only ever pick a code that TMDB's
        // watch/providers response is actually keyed by - no more free-text region typos.
        function populateRegionSelect(selectedCode) {
            renderRegionOptions(JE_FALLBACK_REGIONS, selectedCode);
            fetch(jeCdnUrl('elsewhere-res/regions.txt'))
                .then(response => response.ok ? response.text() : Promise.reject())
                .then(text => {
                    const regionsMap = {};
                    text.trim().split('\n').forEach(line => {
                        if (line.startsWith('#')) return;
                        const [code, name] = line.split('\t');
                        if (code && name) regionsMap[code] = name;
                    });
                    renderRegionOptions(regionsMap, selectedCode);
                })
                .catch(() => {
                    // Already rendered with JE_FALLBACK_REGIONS above.
                });
        }

        // SpoilerAutoEnableLibraryIds as loaded, and whether the checkbox
        // list has been rendered from it yet. Until it has (VirtualFolders
        // still loading, or failed) a save round-trips the stored value
        // untouched instead of silently resetting it to "every library".
        var _spoilerAutoEnableLibrariesRaw = '';
        var _spoilerAutoEnableLibrariesRendered = false;
        var _spoilerAutoEnableLibrariesRequest = 0;

        /**
         * Renders the Spoiler Guard auto-enable library allow-list as one
         * checkbox per movie / TV / mixed library, pre-ticking the ids stored
         * in SpoilerAutoEnableLibraryIds (comma-separated). Ids that no longer
         * resolve to a library are flagged and dropped on the next save.
         * @param {string} selectedRaw - Stored comma-separated library ids
         */
        function renderSpoilerAutoEnableLibraries(selectedRaw) {
            var host = document.getElementById('spoilerAutoEnableLibraryList');
            if (!host) return;
            _spoilerAutoEnableLibrariesRaw = String(selectedRaw || '');
            _spoilerAutoEnableLibrariesRendered = false;
            var request = ++_spoilerAutoEnableLibrariesRequest;
            var selected = _spoilerAutoEnableLibrariesRaw.split(',').map(function (s) { return s.trim().toLowerCase(); }).filter(Boolean);
            ApiClient.getJSON(ApiClient.getUrl('Library/VirtualFolders')).then(function (folders) {
                if (request !== _spoilerAutoEnableLibrariesRequest) return;
                host.innerHTML = '';
                var eligible = (folders || []).filter(function (f) {
                    var t = (f.CollectionType || '').toLowerCase();
                    // Untyped ("mixed") libraries can hold both shows and movies.
                    return f.ItemId && (t === 'tvshows' || t === 'movies' || t === '');
                });
                var known = {};
                eligible.forEach(function (f) {
                    var id = String(f.ItemId).replace(/-/g, '').toLowerCase();
                    known[id] = true;
                    var wrap = document.createElement('div');
                    wrap.className = 'checkboxContainer';
                    var label = document.createElement('label');
                    var input = document.createElement('input');
                    input.type = 'checkbox';
                    input.className = 'spoilerAutoEnableLibrary jea-switch';
                    label.className = 'jea-toggle';
                    input.setAttribute('data-library-id', f.ItemId);
                    input.checked = selected.indexOf(id) !== -1;
                    var span = document.createElement('span');
                    var type = (f.CollectionType || '').toLowerCase();
                    span.textContent = f.Name + (type === 'tvshows' ? ' (TV shows)' : type === 'movies' ? ' (Movies)' : ' (Mixed)');
                    label.appendChild(input);
                    label.appendChild(span);
                    wrap.appendChild(label);
                    host.appendChild(wrap);
                });
                if (!eligible.length) {
                    // Left unrendered: an empty answer must not save as "every library".
                    host.innerHTML = '<div class="fieldDescription">No movie or TV libraries found. Saving keeps the current selection.</div>';
                    return;
                }
                // Ids saved earlier whose library has since been deleted: the
                // server can't match them (so, if they were the only ones,
                // nothing auto-enables) until the admin saves again.
                var stale = selected.filter(function (id) { return !known[id]; });
                var allStale = stale.length > 0 && stale.length === selected.length;
                if (allStale) {
                    var gone = document.createElement('div');
                    gone.className = 'fieldDescription';
                    gone.textContent = 'None of the previously selected libraries exist any more, so nothing is switched on automatically. Tick libraries to change that.';
                    host.appendChild(gone);
                    // Nothing ticked is stored as "every library", so the stored value stays until a box is changed.
                    host.querySelectorAll('input.spoilerAutoEnableLibrary').forEach(function (box) {
                        box.addEventListener('change', function () { _spoilerAutoEnableLibrariesRendered = true; });
                    });
                    return;
                }
                if (stale.length) {
                    var note = document.createElement('div');
                    note.className = 'fieldDescription';
                    note.textContent = stale.length === 1
                        ? '1 previously selected library no longer exists and will be dropped when you save.'
                        : stale.length + ' previously selected libraries no longer exist and will be dropped when you save.';
                    host.appendChild(note);
                }
                _spoilerAutoEnableLibrariesRendered = true;
            }).catch(function () {
                if (request !== _spoilerAutoEnableLibrariesRequest) return;
                host.innerHTML = '<div class="fieldDescription">Could not load the library list. Saving keeps the current selection.</div>';
            });
        }

        /**
         * Collects the ticked auto-enable libraries back into the stored
         * comma-separated form (dashless lowercase ids, matching Jellyfin's
         * VirtualFolders ItemId format). Empty string = every library. If the
         * list hasn't rendered, returns the stored value unchanged.
         * @returns {string}
         */
        function collectSpoilerAutoEnableLibraries() {
            if (!_spoilerAutoEnableLibrariesRendered) return _spoilerAutoEnableLibrariesRaw;
            var ids = [];
            document.querySelectorAll('#spoilerAutoEnableLibraryList input.spoilerAutoEnableLibrary').forEach(function (el) {
                if (el.checked) ids.push(String(el.getAttribute('data-library-id') || '').replace(/-/g, '').toLowerCase());
            });
            return ids.filter(Boolean).join(',');
        }

        /**
         * Plain-text summary of an "apply to existing titles" run from the
         * server (SpoilerExistingTitlesApplier.Summary, PascalCase like the
         * rest of Jellyfin's JSON).
         * @param {Object} s - Run summary
         * @returns {string}
         */
        function describeSpoilerApplyExistingRun(s) {
            var armed = (s.SeriesArmed || 0) + (s.MoviesArmed || 0);
            var parts = [armed + ' Spoiler Guard entr' + (armed === 1 ? 'y' : 'ies') + ' added (' + (s.SeriesArmed || 0) + ' series, ' + (s.MoviesArmed || 0) + ' movies) for ' + (s.UsersAffected || 0) + ' user' + (s.UsersAffected === 1 ? '' : 's')];
            parts.push((s.AlreadyArmed || 0) + ' already guarded');
            parts.push((s.SkippedWatched || 0) + ' fully watched');
            if (s.SkipStarted) parts.push((s.SkippedStarted || 0) + ' started');
            var text = parts.join(', ') + ' skipped.';
            if (s.UsersFailed) text += ' ' + s.UsersFailed + ' user' + (s.UsersFailed === 1 ? '' : 's') + ' could not be updated (see the server log).';
            return text;
        }

        /**
         * Joins plain-text lines into the HTML body Jellyfin's alert/confirm
         * dialogs render (they treat the message as sanitized HTML, so plain
         * newlines collapse). Each line is escaped; user names come from the server.
         * @param {string[]} lines - Plain-text lines ('' = blank line)
         * @returns {string}
         */
        function spoilerApplyExistingLinesHtml(lines) {
            var div = document.createElement('div');
            return lines.map(function (line) {
                div.textContent = line;
                return div.innerHTML;
            }).join('<br>');
        }

        /**
         * Resolves to the `message` of a failed JellyfinEnhanced API call
         * (ApiClient rejects with the fetch Response), or null.
         * @param {*} err - Rejection value from ApiClient.getJSON / ajax
         * @returns {Promise<string|null>}
         */
        function spoilerApplyExistingErrorMessage(err) {
            if (!err || typeof err.json !== 'function') return Promise.resolve(null);
            return err.json().then(function (body) { return (body && body.message) || null; }, function () { return null; });
        }

        /**
         * Polls the apply-to-existing-titles status until the run started by
         * this page has finished, mirroring progress and then the result into
         * the status line under the button.
         * @param {number} completedRunsBefore - Server's finished-run counter just before this run started
         */
        function pollSpoilerApplyExisting(completedRunsBefore) {
            var statusEl = document.getElementById('spoilerApplyExistingStatus');
            var btn = document.getElementById('spoilerApplyExistingBtn');
            var idleTicks = 0;
            var tick = function () {
                ApiClient.getJSON(ApiClient.getUrl('JellyfinEnhanced/spoiler-blur/apply-existing/status')).then(function (st) {
                    var finished = st.completedRuns > completedRunsBefore && st.lastRun;
                    if (!finished) {
                        // Idle without a new result for a while: the task
                        // never ran (or the server restarted); stop polling.
                        idleTicks = st.state === 'Idle' ? idleTicks + 1 : 0;
                        if (idleTicks > 10) {
                            btn.disabled = false;
                            statusEl.textContent = 'The run did not report back; check Dashboard > Scheduled Tasks and the server log.';
                            return;
                        }
                        statusEl.textContent = 'Applying… ' + (typeof st.progress === 'number' ? Math.round(st.progress) + '%' : '');
                        setTimeout(tick, 1000);
                        return;
                    }
                    var last = st.lastRun;
                    btn.disabled = false;
                    if (last.Error) {
                        statusEl.textContent = 'Apply failed: ' + last.Error;
                    } else if (last.Cancelled) {
                        statusEl.textContent = 'Cancelled. Users processed before the cancel keep their new entries; run it again to finish (nothing is added twice).';
                    } else {
                        statusEl.textContent = 'Done in ' + (last.ElapsedMs / 1000).toFixed(1) + ' s. ' + describeSpoilerApplyExistingRun(last);
                    }
                }).catch(function () {
                    btn.disabled = false;
                    statusEl.textContent = 'Lost track of the run; check Dashboard > Scheduled Tasks and the server log.';
                });
            };
            tick();
        }

        /**
         * "Apply to existing titles now…": dry-runs the saved auto-enable
         * scope, shows what would be armed, and on confirmation starts the
         * "Spoiler Guard: apply to existing titles" scheduled task.
         */
        (function wireSpoilerApplyExisting() {
            var btn = document.getElementById('spoilerApplyExistingBtn');
            var statusEl = document.getElementById('spoilerApplyExistingStatus');
            if (!btn || !statusEl) return;
            btn.addEventListener('click', function () {
                if (document.querySelector('.je-save-dock.je-dirty')) {
                    Dashboard.alert({ title: 'Save first', message: 'This uses the saved auto-enable settings. Save your changes, then try again.' });
                    return;
                }
                var skipStarted = !!(document.getElementById('spoilerApplyExistingSkipStarted') || {}).checked;
                btn.disabled = true;
                statusEl.textContent = 'Counting titles…';
                var previewUrl = ApiClient.getUrl('JellyfinEnhanced/spoiler-blur/apply-existing/preview', { skipStarted: skipStarted });
                ApiClient.getJSON(previewUrl).then(function (p) {
                    statusEl.textContent = '';
                    var armed = (p.SeriesArmed || 0) + (p.MoviesArmed || 0);
                    var scope = 'In the saved scope: ' + p.SeriesInScope + ' series and ' + p.MoviesInScope + ' movies.';
                    var skipped = 'Skipped: ' + (p.AlreadyArmed || 0) + ' already guarded, ' + (p.SkippedWatched || 0) + ' fully watched' + (p.SkipStarted ? ', ' + (p.SkippedStarted || 0) + ' started' : '') + '.'
                        + (p.UsersFailed ? ' ' + p.UsersFailed + ' user' + (p.UsersFailed === 1 ? '' : 's') + ' could not be read (see the server log).' : '');
                    if (armed === 0) {
                        btn.disabled = false;
                        Dashboard.alert({ title: 'Nothing to apply', message: spoilerApplyExistingLinesHtml([scope, '', 'Every user who can see them already has them guarded or has watched them.', skipped]) });
                        return;
                    }
                    var lines = [
                        scope,
                        '',
                        'This adds ' + armed + ' Spoiler Guard entr' + (armed === 1 ? 'y' : 'ies') + ', one per title per user (' + p.SeriesArmed + ' series, ' + p.MoviesArmed + ' movies), for ' + p.UsersAffected + ' user' + (p.UsersAffected === 1 ? '' : 's') + ':'
                    ];
                    (p.PerUser || []).forEach(function (u) {
                        var n = u.Series + u.Movies;
                        if (n > 0) lines.push('• ' + u.UserName + (u.IsDisabled ? ' (disabled)' : '') + ': ' + n + ' (' + u.Series + ' series, ' + u.Movies + ' movies)');
                    });
                    lines.push('');
                    lines.push(skipped);
                    lines.push('Users can switch it off again per title. Running this again later re-arms titles they switched off, unless they have watched them.');
                    Dashboard.confirm(spoilerApplyExistingLinesHtml(lines), 'Apply Spoiler Guard to existing titles?', function (confirmed) {
                        if (!confirmed) { btn.disabled = false; return; }
                        statusEl.textContent = 'Starting…';
                        ApiClient.ajax({
                            type: 'POST',
                            url: ApiClient.getUrl('JellyfinEnhanced/spoiler-blur/apply-existing', { skipStarted: skipStarted }),
                            dataType: 'json'
                        }).then(function (res) {
                            if (res && typeof res.completedRuns === 'number') {
                                pollSpoilerApplyExisting(res.completedRuns);
                            } else {
                                btn.disabled = false;
                                statusEl.textContent = 'Started. Follow it in Dashboard > Scheduled Tasks.';
                            }
                        }).catch(function (err) {
                            spoilerApplyExistingErrorMessage(err).then(function (msg) {
                                btn.disabled = false;
                                statusEl.textContent = 'Could not start the run: ' + (msg || 'see Dashboard > Scheduled Tasks and the server log.');
                            });
                        });
                    });
                }).catch(function (err) {
                    spoilerApplyExistingErrorMessage(err).then(function (msg) {
                        btn.disabled = false;
                        statusEl.textContent = 'Could not count titles: ' + (msg || 'check the server log.');
                    });
                });
            });
        })();
