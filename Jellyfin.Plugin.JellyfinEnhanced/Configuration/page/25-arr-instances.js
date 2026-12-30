// Auto movie request quality profile, Sonarr/Radarr instance cards and import from Seerr.
// Part of the configuration page script: see Configuration/page/README.md.

        // Auto Movie Request - Quality Profile Mode helpers
        function clearSelectOptions(selectEl) {
            while (selectEl.options.length > 0) {
                selectEl.remove(0);
            }
        }

        function addSelectOption(selectEl, value, text) {
            var opt = document.createElement('option');
            opt.value = value;
            opt.textContent = text;
            selectEl.appendChild(opt);
        }

        function resetSelectWithMessage(selectEl, value, message) {
            clearSelectOptions(selectEl);
            addSelectOption(selectEl, value, message);
        }

        // Select a saved value even when the list it comes from does not (or not yet) offer it: setting a select to a
        // value it has no option for leaves it empty, and Save would then erase what was stored.
        function selectStoredValue(selectEl, value, label) {
            var offered = Array.from(selectEl.options).some(function (o) { return o.value === String(value); });
            if (!offered) addSelectOption(selectEl, value, label || value);
            selectEl.value = value;
        }

        // The saved custom choice, and which of its lists are filled. Save only reads a select whose list arrived.
        var _autoMovieStored = {};
        var _autoMovieServersListed = false;
        var _autoMovieDetailsFor = null;
        // The latest request of each list: an older answer, success or failure, is ignored.
        var _autoMovieServersRequest = 0;
        var _autoMovieDetailsRequest = 0;

        function saveAutoMovieChoice(config) {
            // Not listed (default quality mode, still loading, failed): the configuration keeps what is stored.
            if (!_autoMovieServersListed) return;
            var picked = parseInt(document.querySelector('#autoMovieRequestServer').value, 10);
            var serverId = picked >= 0 ? picked : -1;
            var sameServer = serverId === config.AutoMovieRequestCustomServerId;
            config.AutoMovieRequestCustomServerId = serverId;
            if (_autoMovieDetailsFor === serverId) {
                var profile = parseInt(document.querySelector('#autoMovieRequestProfile').value, 10);
                config.AutoMovieRequestCustomProfileId = profile > 0 ? profile : 0;
                config.AutoMovieRequestCustomRootFolder = document.querySelector('#autoMovieRequestRootFolder').value || '';
            } else if (!sameServer) {
                config.AutoMovieRequestCustomProfileId = 0;
                config.AutoMovieRequestCustomRootFolder = '';
            }
            // Reloading the lists (switching the quality mode back and forth) selects this choice, not the one loaded.
            _autoMovieStored = config;
        }

        function initAutoMovieQualityMode() {
            var qualityModeSelect = document.querySelector('#autoMovieRequestQualityMode');
            var customSettingsDiv = document.querySelector('#autoMovieRequestCustomSettings');
            if (!qualityModeSelect || !customSettingsDiv) return;

            qualityModeSelect.addEventListener('change', function() {
                customSettingsDiv.style.display = (qualityModeSelect.value === 'custom') ? 'block' : 'none';
                if (qualityModeSelect.value === 'custom') {
                    loadAutoMovieRadarrServers();
                }
            });
        }

        var _autoMovieServerListenerAdded = false;
        function loadAutoMovieRadarrServers() {
            var serverSelect = document.querySelector('#autoMovieRequestServer');
            var profileSelect = document.querySelector('#autoMovieRequestProfile');
            var folderSelect = document.querySelector('#autoMovieRequestRootFolder');
            if (!serverSelect) return;

            var request = ++_autoMovieServersRequest;
            _autoMovieDetailsRequest++;
            _autoMovieDetailsFor = null;
            _autoMovieServersListed = false;
            resetSelectWithMessage(serverSelect, '-1', 'Loading...');

            ApiClient.ajax({
                type: 'GET',
                url: ApiClient.getUrl('/JellyfinEnhanced/jellyseerr/radarr'),
                dataType: 'json'
            }).then(function(servers) {
                if (request !== _autoMovieServersRequest) return;
                resetSelectWithMessage(serverSelect, '-1', 'Select Server...');
                var serverList = Array.isArray(servers) ? servers : [servers];
                serverList.forEach(function(server) {
                    if (server && typeof server.id === 'number') {
                        addSelectOption(serverSelect, server.id, (server.name || ('Server ' + server.id)) + (server.is4k ? ' (4K)' : ''));
                    }
                });

                _autoMovieServersListed = true;
                var savedServerId = _autoMovieStored.AutoMovieRequestCustomServerId;
                if (savedServerId >= 0) {
                    selectStoredValue(serverSelect, savedServerId, 'Server ' + savedServerId + ' (not found)');
                    loadAutoMovieServerDetails(savedServerId);
                }
            }).catch(function(err) {
                if (request !== _autoMovieServersRequest) return;
                resetSelectWithMessage(serverSelect, '-1', 'Failed to load servers');
                console.warn('[Auto-Movie-Request] Failed to load Radarr servers:', err);
            });

            if (!_autoMovieServerListenerAdded) {
                _autoMovieServerListenerAdded = true;
                serverSelect.addEventListener('change', function() {
                    var serverId = parseInt(serverSelect.value);
                    if (!isNaN(serverId) && serverId >= 0) {
                        loadAutoMovieServerDetails(serverId);
                    } else {
                        _autoMovieDetailsRequest++;
                        _autoMovieDetailsFor = null;
                        resetSelectWithMessage(profileSelect, '0', 'Select a server first...');
                        resetSelectWithMessage(folderSelect, '', 'Select a server first...');
                    }
                });
            }
        }

        function loadAutoMovieServerDetails(serverId) {
            var profileSelect = document.querySelector('#autoMovieRequestProfile');
            var folderSelect = document.querySelector('#autoMovieRequestRootFolder');
            if (!profileSelect || !folderSelect) return;

            var request = ++_autoMovieDetailsRequest;
            _autoMovieDetailsFor = null;
            resetSelectWithMessage(profileSelect, '0', 'Loading...');
            resetSelectWithMessage(folderSelect, '', 'Loading...');

            ApiClient.ajax({
                type: 'GET',
                url: ApiClient.getUrl('/JellyfinEnhanced/jellyseerr/radarr/' + serverId),
                dataType: 'json'
            }).then(function(details) {
                if (request !== _autoMovieDetailsRequest) return;
                resetSelectWithMessage(profileSelect, '0', 'Select Profile...');
                (details.profiles || []).forEach(function(profile) {
                    addSelectOption(profileSelect, profile.id, profile.name || ('Profile ' + profile.id));
                });

                resetSelectWithMessage(folderSelect, '', 'Select Folder...');
                (details.rootFolders || []).forEach(function(folder) {
                    addSelectOption(folderSelect, folder.path, folder.path);
                });

                if (serverId === _autoMovieStored.AutoMovieRequestCustomServerId) {
                    var savedProfileId = _autoMovieStored.AutoMovieRequestCustomProfileId || 0;
                    if (savedProfileId > 0) selectStoredValue(profileSelect, savedProfileId, 'Profile ' + savedProfileId + ' (not found)');
                    var savedRootFolder = _autoMovieStored.AutoMovieRequestCustomRootFolder || '';
                    if (savedRootFolder) selectStoredValue(folderSelect, savedRootFolder);
                }
                _autoMovieDetailsFor = serverId;
            }).catch(function(err) {
                if (request !== _autoMovieDetailsRequest) return;
                resetSelectWithMessage(profileSelect, '0', 'Failed to load');
                resetSelectWithMessage(folderSelect, '', 'Failed to load');
                console.warn('[Auto-Movie-Request] Failed to load server details:', err);
            });
        }

        // ==================== Multi-Instance Arr Management ====================

        function createEl(tag, attrs, children) {
            var el = document.createElement(tag);
            if (attrs) {
                Object.keys(attrs).forEach(function(k) {
                    if (k === 'textContent') el.textContent = attrs[k];
                    else if (k === 'style') el.setAttribute('style', attrs[k]);
                    else if (k === 'className') el.className = attrs[k];
                    else el.setAttribute(k, attrs[k]);
                });
            }
            if (children) {
                children.forEach(function(c) { if (c) el.appendChild(c); });
            }
            return el;
        }

        // A Sonarr/Radarr instance's Path Mappings (PathMappings, read by download progress and import pickup):
        // one "jellyfin_path|arr_path" per line, both sides absolute (/data/tv, D:\Media, \\server\share, \media\tv), with
        // no control character inside and no "." or ".." folder. These are the rules of the server's
        // ArrPathMapping.Parse and BridgePaths.IsAbsoluteSafe, applied to the line as it is saved. Returns one
        // message per line the server would ignore (blank lines are fine).
        function pathMappingProblems(text) {
            // What .NET's Trim() strips around each side (char.IsWhiteSpace): JavaScript's \s without U+FEFF, plus U+0085.
            var serverTrim = /^(?:[^\S\uFEFF]|\u0085)+|(?:[^\S\uFEFF]|\u0085)+$/g;
            var segmentsOf = function(side) { return side.replace(/\\/g, '/').split('/'); };
            var problems = [];
            String(text || '').split(/\r?\n/).forEach(function(raw, index) {
                var line = raw.trim();
                if (!line) return;
                var where = 'Line ' + (index + 1) + ' (' + line + ')';
                var parts = line.split('|');
                if (parts.length !== 2) {
                    problems.push(where + ': put exactly one | between the Jellyfin path and the Sonarr/Radarr path.');
                    return;
                }
                var sides = [parts[0].replace(serverTrim, ''), parts[1].replace(serverTrim, '')];
                if (!sides[0] || !sides[1]) {
                    problems.push(where + ': both paths are needed, jellyfin_path|arr_path.');
                    return;
                }
                // As the server: every "\" becomes "/" first, then a path starts with "/" (Unix, UNC, or root-relative
                // such as \media\tv) or with a drive letter, ":" and "/".
                if (sides.some(function(side) { return !/^(\/|[A-Za-z]:\/)/.test(side.replace(/\\/g, '/')); })) {
                    problems.push(where + ': both paths must be absolute, such as /data/tv or D:\\Media.');
                    return;
                }
                if (sides.some(function(side) { return /[\u0000-\u001F\u007F-\u009F]/.test(side); })) {
                    problems.push(where + ': a path may not contain control characters such as a tab.');
                    return;
                }
                if (sides.some(function(side) { return segmentsOf(side).indexOf('..') !== -1; })) {
                    problems.push(where + ': a path may not contain "..".');
                    return;
                }
                if (sides.some(function(side) { return segmentsOf(side).indexOf('.') !== -1; })) {
                    problems.push(where + ': a path may not contain "." as a folder name.');
                }
            });
            return problems;
        }

        // Path Mappings as saved: each line trimmed, blank lines dropped.
        function normalizePathMappings(text) {
            return String(text || '').split(/\r?\n/).map(function(line) { return line.trim(); }).filter(Boolean).join('\n');
        }

        function createInstanceCard(type, instance, startOpen) {
            var defaultName = type === 'sonarr' ? 'Sonarr' : 'Radarr';
            var namePlaceholder = type === 'sonarr' ? 'e.g., TV Shows, Anime' : 'e.g., Movies, 4K Movies';
            var urlPlaceholder = type === 'sonarr' ? 'e.g., http://192.168.1.100:8989' : 'e.g., http://192.168.1.100:7878';

            // Default Enabled to true when the stored JSON omits the field (backwards compat with
            // configs written before the Enabled flag existed).
            var initiallyEnabled = instance.Enabled !== false;

            // Enabled toggle lives in the summary row so admins can flip it without expanding
            // the card. stopPropagation on pointer events prevents the <details> from toggling
            // open/closed when the user clicks the checkbox itself.
            // Styled via .arr-instance-enabled CSS (see jeAdmin.css). We intentionally
            // do NOT use is="emby-checkbox" — that custom element expects a <label> wrapper
            // with a sibling <span>, which we can't provide inside a <details><summary> row
            // without breaking the flex layout of the name/URL/disabled chip.
            var ariaName = (instance.Name || '').trim() || defaultName;
            var enabledCheckbox = createEl('input', {
                type: 'checkbox',
                className: 'arr-instance-enabled',
                'aria-label': 'Enable ' + ariaName + ' instance',
                title: 'Uncheck to skip this instance in all fan-out paths (links, calendar, queue, tag sync) without deleting its URL/API key'
            });
            if (initiallyEnabled) enabledCheckbox.checked = true;
            ['click', 'mousedown', 'keydown'].forEach(function(evt) {
                enabledCheckbox.addEventListener(evt, function(e) { e.stopPropagation(); });
            });

            // Summary row (visible when collapsed). Order: [▶ disclosure] [☑ enabled] [name] [(disabled)] [url]
            var summaryDisabledSpan = createEl('span', {
                className: 'arr-instance-summary-disabled',
                textContent: '(disabled)',
                style: 'color: var(--je-warn-text); font-size: 0.85em; margin-right: 0.5em; display: ' + (initiallyEnabled ? 'none' : 'inline')
            });
            var summaryNameSpan = createEl('span', { className: 'arr-instance-summary-name', textContent: instance.Name || defaultName });
            var summaryUrlSpan = createEl('span', { className: 'arr-instance-summary-url', textContent: instance.Url || '' });
            var summaryEl = document.createElement('summary');
            summaryEl.appendChild(enabledCheckbox);
            summaryEl.appendChild(summaryNameSpan);
            summaryEl.appendChild(summaryDisabledSpan);
            summaryEl.appendChild(summaryUrlSpan);

            // Body header: [name input (flex:1)] [Remove]. The Enabled toggle used to live here
            // too, which crowded the row and left the name input pinched against it. Moved to
            // the summary above so this row has only the rename + remove affordances.
            var nameInput = createEl('input', { className: 'arr-instance-name jea-input', type: 'text', placeholder: namePlaceholder, value: instance.Name || '', style: 'flex:1' });
            var removeBtn = createEl('button', { className: 'arr-instance-remove', type: 'button', title: 'Remove instance', textContent: 'Remove' });
            var header = createEl('div', { className: 'arr-instance-header' }, [nameInput, removeBtn]);

            var urlLabel = createEl('label', { className: 'inputLabel inputLabelUnfocused', textContent: 'URL' });
            var urlInput = createEl('input', { className: 'arr-instance-url jea-input', type: 'text', placeholder: urlPlaceholder, value: instance.Url || '' });
            var defaultPort = type === 'sonarr' ? '8989' : '7878';
            var urlDesc = createEl('div', { className: 'fieldDescription', textContent: 'The Jellyfin server uses this URL to talk to ' + (type === 'sonarr' ? 'Sonarr' : 'Radarr') + ' directly. If your public URL sits behind an auth proxy (Authentik, Authelia, Cloudflare Access, etc.), put the INTERNAL address here (e.g. http://' + type + ':' + defaultPort + ' or http://192.168.x.y:' + defaultPort + ') and use the URL Mappings below to redirect user-facing links to the public URL.' });
            var urlContainer = createEl('div', { className: 'inputContainer', style: 'margin-top: 0.5em;' }, [urlLabel, urlInput, urlDesc]);

            var apiLabel = createEl('label', { className: 'inputLabel inputLabelUnfocused', textContent: 'API Key' });
            var apiInput = createEl('input', { className: 'arr-instance-apikey jea-input', type: 'text', autocomplete: 'off', placeholder: 'API key (find in Settings > General > Security)', value: instance.ApiKey || '' });
            var statusIcon = createEl('span', { className: 'material-icons arr-instance-status', style: 'transition: color 0.3s ease;' });
            var testBtn = createEl('button', { className: 'jea-btn arr-instance-test', type: 'button' });
            testBtn.appendChild(createEl('span', { textContent: 'Test' }));
            var apiRow = createEl('div', { style: 'display: flex; align-items: center; gap: 1em;' }, [apiInput, statusIcon, testBtn]);
            var apiDesc = createEl('div', { className: 'fieldDescription', textContent: 'Find this in ' + (type === 'sonarr' ? 'Sonarr' : 'Radarr') + ' under Settings > General > Security > API Key' });
            var apiContainer = createEl('div', { className: 'inputContainer', style: 'margin-top: 0.5em;' }, [apiLabel, apiRow, apiDesc]);

            // URL Mappings shown inline (no nested <details>) — the whole card already
            // expands behind its own <details>, so doubling up on collapses hides a
            // frequently-edited field one extra click deep.
            var mappingsLabel = createEl('label', { className: 'inputLabel inputLabelUnfocused', textContent: 'URL Mappings (optional)' });
            var mappingsTextarea = createEl('textarea', { className: 'arr-instance-urlmappings jea-input', style: 'display:block; min-height: 5em; margin-top: 0.25em;', placeholder: 'jellyfin_url|arr_url (one per line)' });
            mappingsTextarea.value = instance.UrlMappings || '';
            var mappingsDesc = createEl('div', { className: 'fieldDescription', textContent: 'Map Jellyfin access URLs to this instance\'s URL. Format: jellyfin_url|arr_url (one per line). Useful for reverse-proxy setups.' });
            var mappingsContainer = createEl('div', { className: 'inputContainer', style: 'margin-top: 0.5em;' }, [mappingsLabel, mappingsTextarea, mappingsDesc]);

            // Path Mappings: where Jellyfin sees this instance's media when its folders differ from the
            // instance's own (Docker volumes, a NAS share). Download progress and import pickup match files by path.
            var serviceName = type === 'sonarr' ? 'Sonarr' : 'Radarr';
            var pathMappingsLabel = createEl('label', { className: 'inputLabel inputLabelUnfocused', textContent: 'Path Mappings (optional)' });
            var pathMappingsTextarea = createEl('textarea', { className: 'arr-instance-pathmappings jea-input', style: 'display:block; min-height: 4em; margin-top: 0.25em;', placeholder: 'jellyfin_path|arr_path (one per line)', 'aria-label': serviceName + ' path mappings' });
            pathMappingsTextarea.value = instance.PathMappings || '';
            var pathMappingsDesc = createEl('div', { className: 'fieldDescription', textContent: 'Only needed when Jellyfin sees this instance\'s media under different folders than ' + serviceName + ' does. Format: jellyfin_path|arr_path, one per line, for example ' + (type === 'sonarr' ? '/media/tv|/data/tv' : '/media/movies|/data/movies') + '. Used by download progress and import pickup (Search & Manage).' });
            var pathMappingsError = createEl('div', { className: 'fieldDescription arr-instance-pathmappings-error', style: 'color: var(--je-warn-text); white-space: pre-line; display: none;', 'aria-live': 'polite' });
            var pathMappingsContainer = createEl('div', { className: 'inputContainer', style: 'margin-top: 0.5em;' }, [pathMappingsLabel, pathMappingsTextarea, pathMappingsDesc, pathMappingsError]);
            function showPathMappingProblems() {
                var problems = pathMappingProblems(pathMappingsTextarea.value);
                pathMappingsError.textContent = problems.join('\n');
                pathMappingsError.style.display = problems.length ? '' : 'none';
                if (problems.length) pathMappingsTextarea.setAttribute('aria-invalid', 'true');
                else pathMappingsTextarea.removeAttribute('aria-invalid');
            }
            pathMappingsTextarea.addEventListener('input', showPathMappingProblems);
            showPathMappingProblems();

            var body = createEl('div', { className: 'arr-instance-card-body' }, [header, urlContainer, apiContainer, mappingsContainer, pathMappingsContainer]);

            // The card is a <details> element
            var card = document.createElement('details');
            card.className = 'arr-instance-card';
            if (!initiallyEnabled) card.classList.add('arr-instance-disabled');
            card.dataset.type = type;
            if (startOpen) card.open = true;
            card.appendChild(summaryEl);
            card.appendChild(body);

            // Keep summary text in sync with name/url inputs
            nameInput.addEventListener('input', function() {
                var n = nameInput.value.trim() || defaultName;
                summaryNameSpan.textContent = n;
                enabledCheckbox.setAttribute('aria-label', 'Enable ' + n + ' instance');
            });
            urlInput.addEventListener('input', function() {
                summaryUrlSpan.textContent = urlInput.value.trim();
            });

            // Toggle visual dim state + summary "(disabled)" chip when the Enabled checkbox
            // changes. The backend is the authority — this is UI feedback only until Save.
            // Also re-renders the Overview Service Status card so a disabled instance
            // instantly shows as "Disabled" instead of a stale red/green badge.
            //
            // setBodyDisabled marks every form control inside the card body read-only when
            // the toggle is off so edits can't silently persist — collectInstancesFromDom
            // reads input values directly and respects the Enabled flag on save.
            function setBodyDisabled(disabled) {
                body.querySelectorAll('input, textarea, button, select').forEach(function(el) {
                    if (disabled) {
                        el.setAttribute('disabled', '');
                    } else {
                        el.removeAttribute('disabled');
                    }
                });
            }
            setBodyDisabled(!initiallyEnabled);
            enabledCheckbox.addEventListener('change', function() {
                var en = enabledCheckbox.checked;
                summaryDisabledSpan.style.display = en ? 'none' : 'inline';
                card.classList.toggle('arr-instance-disabled', !en);
                setBodyDisabled(!en);
                try { renderServiceStatusDashboard(); } catch (e) {
                    console.warn('[JE] renderServiceStatusDashboard threw from arr-instance enable-toggle:', e);
                }
            });

            // Confirm before removing
            removeBtn.addEventListener('click', function(e) {
                e.preventDefault();
                var instName = nameInput.value.trim() || defaultName;
                Dashboard.confirm('Remove "' + instName + '" from the instance list? The change takes effect when you click Save. If you leave the page without saving, the instance is kept.\n\nTip: If you just want to stop using it temporarily, uncheck Enabled instead; that preserves the URL and API key.', 'Remove Instance', function(confirmed) {
                    if (confirmed) {
                        card.remove();
                        updateAllDependencies();
                    }
                });
            });

            testBtn.addEventListener('click', function() { testInstanceConnection(card); });
            apiInput.style.flex = '1';
            return card;
        }

        // Tracks whether each instance-list JSON parsed cleanly on load.
        // When false, saveArrInstances refuses to overwrite the stored value and legacy fields
        // to avoid turning a read-side corruption into permanent data loss.
        var _arrParseOK = { sonarr: true, radarr: true };

        function tryParseInstanceList(raw, type, container) {
            if (!raw) { _arrParseOK[type] = true; return []; }
            try {
                var parsed = JSON.parse(raw);
                if (!Array.isArray(parsed)) throw new Error(type + 'Instances JSON is not an array');
                _arrParseOK[type] = true;
                return parsed;
            } catch (e) {
                _arrParseOK[type] = false;
                console.error('[JE Config] Failed to parse ' + type + 'Instances — refusing to overwrite on save:', e, raw);
                insertCorruptBanner(container, type);
                return [];
            }
        }

        function insertCorruptBanner(container, type) {
            var label = type === 'sonarr' ? 'Sonarr' : 'Radarr';
            var banner = document.createElement('div');
            banner.className = 'arr-corrupt-banner';
            banner.setAttribute('data-arr-corrupt', type);
            banner.style.cssText = 'padding: 0.8em 1em; margin-bottom: 1em; border: 1px solid #dc3545; background: rgba(220,53,69,0.15); border-radius: 4px;';

            var heading = document.createElement('strong');
            heading.textContent = '⚠ Stored ' + label + ' instance configuration is corrupted.';
            var detail = document.createElement('div');
            detail.style.marginTop = '0.3em';
            detail.textContent = 'The saved JSON could not be parsed. Saving this page will NOT overwrite the stored value or the legacy ' +
                label + ' URL/API key, so existing configuration is preserved. To recover: either fix the stored JSON directly in Jellyfin\'s plugin config, ' +
                'or click the button below to reset this list (destroys the unreadable value).';
            banner.appendChild(heading);
            banner.appendChild(detail);

            var resetBtn = document.createElement('button');
            resetBtn.className = 'jea-btn';
            resetBtn.style.marginTop = '0.6em';
            resetBtn.type = 'button';
            resetBtn.textContent = 'Reset ' + label + ' instances (clears stored value)';
            resetBtn.addEventListener('click', function() {
                Dashboard.confirm(
                    'Reset the corrupt ' + label + ' instance configuration? The stored JSON is unreadable so any instances it contained cannot be recovered. You will need to add them again. The reset takes effect when you click Save.',
                    'Reset Instances',
                    function(confirmed) {
                        if (!confirmed) return;
                        _arrParseOK[type] = true;
                        banner.remove();
                        // On next Save, the empty array will be written and legacy fields cleared normally.
                    }
                );
            });
            banner.appendChild(resetBtn);

            container.appendChild(banner);
        }

        function loadArrInstances(config) {
            var sonarrList = document.querySelector('#sonarrInstancesList');
            var radarrList = document.querySelector('#radarrInstancesList');
            sonarrList.textContent = '';
            radarrList.textContent = '';
            _arrParseOK = { sonarr: true, radarr: true };

            var sonarrInstances = tryParseInstanceList(config.SonarrInstances, 'sonarr', sonarrList);
            var radarrInstances = tryParseInstanceList(config.RadarrInstances, 'radarr', radarrList);

            // Migration: only when parse succeeded AND no instances but legacy fields are populated.
            // Skip migration when parse failed — the legacy fields may be stale or already migrated.
            if (_arrParseOK.sonarr && sonarrInstances.length === 0 && config.SonarrUrl && config.SonarrApiKey) {
                sonarrInstances.push({
                    Name: 'Sonarr',
                    Url: config.SonarrUrl,
                    ApiKey: config.SonarrApiKey,
                    UrlMappings: config.SonarrUrlMappings || ''
                });
            }
            if (_arrParseOK.radarr && radarrInstances.length === 0 && config.RadarrUrl && config.RadarrApiKey) {
                radarrInstances.push({
                    Name: 'Radarr',
                    Url: config.RadarrUrl,
                    ApiKey: config.RadarrApiKey,
                    UrlMappings: config.RadarrUrlMappings || ''
                });
            }

            sonarrInstances.forEach(function(inst) {
                sonarrList.appendChild(createInstanceCard('sonarr', inst));
            });
            radarrInstances.forEach(function(inst) {
                radarrList.appendChild(createInstanceCard('radarr', inst));
            });
        }

        // Requests Page requirements line — hides once at least one of Sonarr/Radarr
        // AND Seerr have URL + API key configured (Sonarr and Radarr are each optional
        // on their own — the backend just skips whichever one is unconfigured — but at
        // least one of the two is needed for the page to show anything). Shows a dynamic
        // list of what's still missing otherwise. The surrounding info banner itself
        // stays visible; only the "Requirements:" sentence toggles. Runs off the live DOM
        // so typing a URL/API key updates immediately without needing a save-and-reload.
        function updateRequestsRequirementsBanner() {
            var line = document.getElementById('requestsPageRequirementsLine');
            if (!line) return;
            var list = document.getElementById('requestsPageRequirementsList');

            function hasCompleteInstance(listId) {
                var root = document.getElementById(listId);
                if (!root) return false;
                // Walk each instance card (the <details class="arr-instance-card"> element
                // built by createInstanceCard). Matching on the real card wrapper avoids
                // closest() landing on the inner .inputContainer div, which only contains
                // the URL input and misses the API-key sibling.
                var cards = root.querySelectorAll('.arr-instance-card');
                for (var i = 0; i < cards.length; i++) {
                    var urlEl = cards[i].querySelector('.arr-instance-url');
                    var apiEl = cards[i].querySelector('.arr-instance-apikey');
                    var url = urlEl ? (urlEl.value || '').trim() : '';
                    var api = apiEl ? (apiEl.value || '').trim() : '';
                    if (url && api) return true;
                }
                return false;
            }

            var sonarrOK = hasCompleteInstance('sonarrInstancesList');
            var radarrOK = hasCompleteInstance('radarrInstancesList');
            var seerrUrlsEl = document.getElementById('jellyseerrUrls');
            var seerrKeyEl = document.getElementById('JellyseerrApiKey');
            var seerrOK = seerrUrlsEl && (seerrUrlsEl.value || '').trim().length > 0 &&
                          seerrKeyEl && (seerrKeyEl.value || '').trim().length > 0;

            if ((sonarrOK || radarrOK) && seerrOK) {
                line.style.display = 'none';
                return;
            }

            var missing = [];
            if (!sonarrOK && !radarrOK) missing.push('Sonarr or Radarr');
            if (!seerrOK) missing.push('Seerr');
            var missingText;
            if (missing.length === 1) {
                missingText = missing[0] + ' (URL and API key)';
            } else {
                missingText = missing.join(' and ') + ' (URL and API key each)';
            }
            if (list) list.textContent = 'Still to configure: ' + missingText + '.';
            line.style.display = '';
        }

        function collectInstancesFromDom(selector, defaultName) {
            var out = [];
            var incomplete = [];
            var pathProblems = [];
            // Saved as written (trimmed); a line the server would ignore is named to the admin.
            function pathMappingsOf(card, name) {
                var area = card.querySelector('.arr-instance-pathmappings');
                var text = area ? area.value : '';
                pathMappingProblems(text).forEach(function(problem) { pathProblems.push({ name: name, problem: problem }); });
                return normalizePathMappings(text);
            }
            document.querySelectorAll(selector).forEach(function(card) {
                var url = card.querySelector('.arr-instance-url').value.trim();
                var apiKey = card.querySelector('.arr-instance-apikey').value.trim();
                var name = card.querySelector('.arr-instance-name').value.trim() || defaultName;
                if (url && apiKey) {
                    var enabledCb = card.querySelector('.arr-instance-enabled');
                    out.push({
                        Name: name,
                        Url: url,
                        ApiKey: apiKey,
                        UrlMappings: card.querySelector('.arr-instance-urlmappings').value || '',
                        PathMappings: pathMappingsOf(card, name),
                        // Default to true when the checkbox is missing (shouldn't happen, but
                        // guards against DOM surgery from another script).
                        Enabled: enabledCb ? enabledCb.checked : true
                    });
                } else if (url && !apiKey) {
                    // Card has a URL but no API key — it would be silently dropped. Collect the
                    // name so we can warn the admin before the save commits.
                    incomplete.push(card.querySelector('.arr-instance-name').value.trim() || defaultName);
                }
            });
            return { instances: out, incomplete: incomplete, pathProblems: pathProblems };
        }

        function saveArrInstances(config) {
            // Only overwrite stored state when the load parse succeeded. Otherwise leave the stored
            // JSON AND legacy fields untouched so the admin can recover the original value.
            var incompleteWarnings = [];

            if (_arrParseOK.sonarr) {
                var sonarrResult = collectInstancesFromDom('#sonarrInstancesList .arr-instance-card', 'Sonarr');
                var sonarrInstances = sonarrResult.instances;
                sonarrResult.incomplete.forEach(function(name) {
                    incompleteWarnings.push('Sonarr instance "' + name + '" has a URL but no API key, so it was not saved.');
                });
                sonarrResult.pathProblems.forEach(function(p) {
                    incompleteWarnings.push('Sonarr instance "' + p.name + '", Path Mappings: ' + p.problem + ' Download progress and import pickup ignore that line until it is fixed.');
                });
                config.SonarrInstances = JSON.stringify(sonarrInstances);
                if (sonarrInstances.length > 0) {
                    config.SonarrUrl = sonarrInstances[0].Url;
                    config.SonarrApiKey = sonarrInstances[0].ApiKey;
                    config.SonarrUrlMappings = sonarrInstances[0].UrlMappings;
                } else {
                    config.SonarrUrl = '';
                    config.SonarrApiKey = '';
                    config.SonarrUrlMappings = '';
                }
            }

            if (_arrParseOK.radarr) {
                var radarrResult = collectInstancesFromDom('#radarrInstancesList .arr-instance-card', 'Radarr');
                var radarrInstances = radarrResult.instances;
                radarrResult.incomplete.forEach(function(name) {
                    incompleteWarnings.push('Radarr instance "' + name + '" has a URL but no API key, so it was not saved.');
                });
                radarrResult.pathProblems.forEach(function(p) {
                    incompleteWarnings.push('Radarr instance "' + p.name + '", Path Mappings: ' + p.problem + ' Download progress and import pickup ignore that line until it is fixed.');
                });
                config.RadarrInstances = JSON.stringify(radarrInstances);
                if (radarrInstances.length > 0) {
                    config.RadarrUrl = radarrInstances[0].Url;
                    config.RadarrApiKey = radarrInstances[0].ApiKey;
                    config.RadarrUrlMappings = radarrInstances[0].UrlMappings;
                } else {
                    config.RadarrUrl = '';
                    config.RadarrApiKey = '';
                    config.RadarrUrlMappings = '';
                }
            }

            return incompleteWarnings;
        }

        // Bind add-instance buttons
        document.querySelector('#addSonarrInstance').addEventListener('click', function() {
            document.querySelector('#sonarrInstancesList').appendChild(
                createInstanceCard('sonarr', { Name: '', Url: '', ApiKey: '', UrlMappings: '' }, true)
            );
            updateAllDependencies();
        });
        document.querySelector('#addRadarrInstance').addEventListener('click', function() {
            document.querySelector('#radarrInstancesList').appendChild(
                createInstanceCard('radarr', { Name: '', Url: '', ApiKey: '', UrlMappings: '' }, true)
            );
            updateAllDependencies();
        });

        /** Reconstructs a Sonarr/Radarr instance's own URL from Seerr's settings shape. */
        function buildArrUrlFromSeerrInstance(inst) {
            var scheme = inst.useSsl ? 'https://' : 'http://';
            var base = (inst.baseUrl || '').trim();
            if (base && base.charAt(0) !== '/') base = '/' + base;
            return scheme + inst.hostname + ':' + inst.port + base;
        }

        /**
         * Wires the "Import from Seerr" button for one *arr type: fetches
         * Seerr's own configured instances (admin-only endpoint, since the
         * response includes each instance's real API key) and shows an
         * inline checklist to import from, skipping ones already present by
         * matching on the reconstructed URL.
         */
        function wireSeerrArrImport(type) {
            var label = type === 'sonarr' ? 'Sonarr' : 'Radarr';
            var importBtn = document.getElementById('import' + label + 'FromSeerr');
            var picker = document.getElementById(type + 'SeerrImportPicker');
            var list = document.getElementById(type + 'InstancesList');
            if (!importBtn || !picker || !list) return;

            importBtn.addEventListener('click', function() {
                // Second click while open just closes it.
                if (picker.style.display !== 'none') {
                    picker.style.display = 'none';
                    picker.innerHTML = '';
                    return;
                }

                picker.innerHTML = '';
                picker.style.display = 'block';
                picker.appendChild(createEl('div', { className: 'fieldDescription', textContent: 'Fetching instances from Seerr...' }));

                Promise.all([
                    ApiClient.ajax({
                        type: 'GET',
                        url: ApiClient.getUrl('/JellyfinEnhanced/jellyseerr/settings/' + type),
                        dataType: 'json'
                    }),
                    ApiClient.ajax({
                        type: 'GET',
                        url: ApiClient.getUrl('/JellyfinEnhanced/jellyfin-urls'),
                        dataType: 'json'
                    }).catch(function() { return {}; }) // best-effort; falls back to an editable guess below
                ]).then(function(results) {
                    var instances = results[0];
                    var jellyfinExternalUrl = results[1] && results[1].externalUrl;
                    var jellyfinInternalUrl = results[1] && results[1].internalUrl;
                    picker.innerHTML = '';
                    if (!Array.isArray(instances) || instances.length === 0) {
                        picker.appendChild(createEl('div', { className: 'fieldDescription', textContent: 'Seerr has no ' + label + ' instances configured.' }));
                        return;
                    }

                    var existingUrls = Array.from(list.querySelectorAll('.arr-instance-url')).map(function(el) { return el.value.trim(); });
                    var rows = [];

                    instances.forEach(function(inst) {
                        var url = buildArrUrlFromSeerrInstance(inst);
                        var alreadyImported = existingUrls.indexOf(url) !== -1;

                        var checkbox = createEl('input', { type: 'checkbox' });
                        checkbox.checked = !alreadyImported;
                        checkbox.disabled = alreadyImported;

                        var title = (inst.name || label) + (inst.is4k ? ' (4K)' : '') + (alreadyImported ? ' (already imported)' : '');
                        var details = url + (inst.activeProfileName ? ' · ' + inst.activeProfileName : '');

                        var textChildren = [
                            createEl('div', { className: 'je-arr-seerr-import-row-title', textContent: title }),
                            createEl('div', { className: 'je-arr-seerr-import-row-summary', textContent: details })
                        ];
                        if (inst.externalUrl) {
                            textChildren.push(createEl('div', { className: 'je-arr-seerr-import-row-summary', textContent: 'public: ' + inst.externalUrl }));
                        }

                        // Seerr's settings endpoint gives us both sides of the arr instance
                        // (internal hostname/port/baseUrl AND externalUrl), so mirror that
                        // with both sides of the Jellyfin URL Mapping too: internal Jellyfin
                        // URL -> internal arr URL, external Jellyfin URL -> external arr URL.
                        // Both prefer values read from Jellyfin's own server-side network
                        // detection (LAN bind address / Published Server URIs) over guessing
                        // from the admin's current browser origin; still editable either way.
                        var jellyfinInternalInput = null;
                        var jellyfinExternalInput = null;
                        if (!alreadyImported) {
                            function mappingCell(defaultValue, placeholder) {
                                return createEl('input', { type: 'text', value: defaultValue, placeholder: placeholder });
                            }

                            jellyfinInternalInput = mappingCell(jellyfinInternalUrl || window.location.origin, 'Your Jellyfin internal/LAN URL');
                            var internalRow = createEl('tr', {}, [
                                createEl('td', { className: 'je-arr-seerr-mapping-row-label', textContent: 'Internal' }),
                                createEl('td', {}, [jellyfinInternalInput]),
                                createEl('td', { className: 'je-arr-seerr-mapping-target', textContent: url })
                            ]);

                            var tableRows = [internalRow];
                            if (inst.externalUrl) {
                                jellyfinExternalInput = mappingCell(jellyfinExternalUrl || window.location.origin, 'Your Jellyfin external/public URL');
                                tableRows.push(createEl('tr', {}, [
                                    createEl('td', { className: 'je-arr-seerr-mapping-row-label', textContent: 'External' }),
                                    createEl('td', {}, [jellyfinExternalInput]),
                                    createEl('td', { className: 'je-arr-seerr-mapping-target', textContent: inst.externalUrl })
                                ]));
                            }

                            var instanceName = inst.name || label;
                            var autoFilledSomething = (jellyfinInternalUrl ? 1 : 0) + (inst.externalUrl && jellyfinExternalUrl ? 1 : 0) > 0;
                            var mappingNote = autoFilledSomething
                                ? 'Auto-filled from Jellyfin\'s network config. Confirm before saving!'
                                : 'Could not auto-detect. Please confirm both URLs before saving.';

                            textChildren.push(createEl('table', { className: 'je-arr-seerr-mapping-table' }, [
                                createEl('thead', {}, [createEl('tr', {}, [
                                    createEl('th', {}),
                                    createEl('th', { textContent: 'Jellyfin' }),
                                    createEl('th', { textContent: instanceName })
                                ])]),
                                createEl('tbody', {}, tableRows)
                            ]));
                            textChildren.push(createEl('div', { className: 'je-arr-seerr-mapping-note', textContent: mappingNote }));
                            textChildren.push(createEl('div', { className: 'je-arr-seerr-mapping-note', textContent: 'You can add more or edit these even after importing.' }));
                        }

                        var rowLabel = createEl('label', {
                            className: 'je-arr-seerr-import-row',
                            style: alreadyImported ? 'opacity:0.55;cursor:default;' : 'cursor:pointer;'
                        }, [checkbox, createEl('div', { className: 'je-arr-seerr-import-row-text' }, textChildren)]);

                        rows.push({ checkbox: checkbox, inst: inst, url: url, jellyfinInternalInput: jellyfinInternalInput, jellyfinExternalInput: jellyfinExternalInput });
                        picker.appendChild(rowLabel);
                    });

                    var importSelectedBtn = createEl('button', { type: 'button', className: 'jea-btn', textContent: 'Import Selected' });
                    var cancelBtn = createEl('button', { type: 'button', className: 'jea-btn', textContent: 'Cancel' });
                    picker.appendChild(createEl('div', { style: 'display:flex;gap:0.75em;margin-top:0.75em;' }, [importSelectedBtn, cancelBtn]));

                    cancelBtn.addEventListener('click', function() {
                        picker.style.display = 'none';
                        picker.innerHTML = '';
                    });

                    importSelectedBtn.addEventListener('click', function() {
                        var imported = 0;
                        rows.forEach(function(row) {
                            if (row.checkbox.disabled || !row.checkbox.checked) return;
                            // One line per side the admin confirmed/edited: internal
                            // Jellyfin URL -> internal arr URL, external Jellyfin URL ->
                            // external arr URL. Mirrors the two sides Seerr's own settings
                            // endpoint gave us for the arr instance.
                            var mappingLines = [];
                            var jellyfinInternalUrl = row.jellyfinInternalInput ? row.jellyfinInternalInput.value.trim() : '';
                            if (jellyfinInternalUrl) mappingLines.push(jellyfinInternalUrl + '|' + row.url);
                            var jellyfinExternalUrl = row.jellyfinExternalInput ? row.jellyfinExternalInput.value.trim() : '';
                            if (row.inst.externalUrl && jellyfinExternalUrl) mappingLines.push(jellyfinExternalUrl + '|' + row.inst.externalUrl);
                            var urlMappings = mappingLines.join('\n');
                            list.appendChild(createInstanceCard(type, {
                                Name: row.inst.name || label,
                                Url: row.url,
                                ApiKey: row.inst.apiKey || '',
                                UrlMappings: urlMappings
                            }, false));
                            imported++;
                        });
                        picker.style.display = 'none';
                        picker.innerHTML = '';
                        updateAllDependencies();
                        if (imported > 0) {
                            try {
                                Dashboard.alert({ title: 'Imported', message: imported + ' instance(s) imported from Seerr. Review the URL/API key below, then click Save.' });
                            } catch (e) { /* Dashboard.alert unavailable, non-fatal */ }
                        }
                    });
                }).catch(function(err) {
                    // Same responseText-parsing convention as connectionErrorMessage()
                    // above -- ApiClient.ajax errors expose responseText, not responseJSON.
                    var message = 'Could not fetch instances from Seerr.';
                    try {
                        var txt = err && (err.responseText || (err.response && err.response.text)) || '';
                        if (typeof txt === 'string' && txt.trim().charAt(0) === '{') {
                            var body = JSON.parse(txt);
                            if (body && body.error) message = body.error;
                        }
                    } catch (parseErr) { /* not JSON, use default message */ }
                    picker.innerHTML = '';
                    picker.appendChild(createEl('div', { className: 'fieldDescription', style: 'color:var(--je-bad-text);', textContent: message }));
                    console.warn('[JE] Seerr ' + type + ' settings import failed:', err);
                });
            });
        }

        wireSeerrArrImport('sonarr');
        wireSeerrArrImport('radarr');

        // ==================== End Multi-Instance Arr Management ====================
