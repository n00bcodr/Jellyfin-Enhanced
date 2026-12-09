// *arr connection tests, URL mapping validation and Overview actions.
// Part of the configuration page script: see Configuration/page/README.md.

        // === Arr Service Test Buttons ===

        /**
         * Produces a user-friendly error message from a connection test failure.
         * @param {Object} error - The ajax error object with a status property
         * @param {string} serviceName - Display name of the service
         * @param {string} url - The URL that was tested
         * @returns {string} Human-readable error message
         */
        function connectionErrorMessage(error, serviceName, url) {
            // surface backend's typed code/cf-ray so admins
            // see actionable messages (HtmlResponse, Cloudflare5xx, etc.)
            // instead of "API key rejected" for everything.
            // Jellyfin's ApiClient.ajax errors don't expose responseJSON;
            // they expose responseText. Parse it ourselves.
            var body = error && (error.responseJSON || (function () {
                try {
                    var txt = error.responseText || (error.response && error.response.text) || '';
                    if (typeof txt === 'string' && txt.length > 0 && txt.trim().charAt(0) === '{') {
                        return JSON.parse(txt);
                    }
                } catch (_) { /* not JSON, fall through */ }
                return null;
            })());
            if (body && body.code && body.message) {
                var prefix = body.cfRay ? '[' + serviceName + ' cf-ray=' + body.cfRay + '] ' : '';
                return prefix + body.message;
            }
            if (error.status === 502) return 'Could not reach ' + url + '. Check the URL is correct and ' + serviceName + ' is running.';
            if (error.status === 504) return 'Connection timed out. The server may be unreachable.';
            if (error.status === 401) return 'The API key was rejected. Check the key is correct.';
            if (error.status === 403) return 'Permission denied. Check the API key has the correct permissions, or that CSRF protection is not enabled in ' + serviceName + '.';
            if (error.status === 400) return 'Missing URL or API key.';
            if (error.status === 404) return 'The URL responded but did not look like a valid ' + serviceName + ' instance (HTTP 404 on /api/v1/user). It may be a reverse-proxy auth challenge.';
            return 'Connection to ' + serviceName + ' failed (error ' + (error.status || 'unknown') + ').';
        }

        async function testInstanceConnection(card) {
            var type = card.dataset.type;
            var urlVal = (card.querySelector('.arr-instance-url').value || '').trim();
            var apiKeyVal = (card.querySelector('.arr-instance-apikey').value || '').trim();
            var nameVal = card.querySelector('.arr-instance-name').value.trim() || (type === 'sonarr' ? 'Sonarr' : 'Radarr');
            var btn = card.querySelector('.arr-instance-test');
            var indicator = card.querySelector('.arr-instance-status');

            if (!urlVal || !apiKeyVal) {
                Dashboard.alert({ title: 'Missing Information', message: 'Please provide both a URL and API key to test the connection.' });
                return;
            }

            var _testToken = (typeof beginConnectionTest === 'function') ? beginConnectionTest() : undefined;
            btn.disabled = true;
            indicator.textContent = 'sync';
            // Don't wipe the indicator's class wholesale with `className = ...` —
            // that drops `arr-instance-status`, the identifier used to re-query
            // this element on subsequent Test clicks. classList.add leaves the
            // identifier class intact so repeated tests on the same card work.
            indicator.classList.add('status-check');
            indicator.style.color = 'var(--primary-accent-color, #00a4dc)';

            var arrCacheKey = type + ':' + _jeNormalizeArrUrl(urlVal);
            try {
                var endpoint = type === 'sonarr' ? 'sonarr' : 'radarr';
                var validationUrl = ApiClient.getUrl('/JellyfinEnhanced/arr/validate/' + endpoint, { url: urlVal });
                await ApiClient.ajax({ type: 'GET', url: validationUrl, dataType: 'json', headers: { 'X-Arr-ApiKey': apiKeyVal } });

                indicator.textContent = 'check_circle';
                indicator.style.color = '#52b54b';
                indicator.classList.remove('status-check');
                try { setConnectionTestResult(arrCacheKey, 'ok', 'Connected', _testToken); } catch (err) { /* cache is best-effort */ }
                jeTestAlert({ title: 'Success', message: 'Successfully connected to ' + nameVal + '!' });
            } catch (e) {
                indicator.classList.remove('status-check');
                indicator.textContent = 'error';
                indicator.style.color = '#dc3545';

                var msg = connectionErrorMessage(e, nameVal, urlVal);
                try {
                    var shortArrDetail = e && e.status === 401 ? 'API key rejected'
                        : e && (e.status === 500 || e.status === 0 || !e.status) ? 'Unreachable'
                        : 'Error ' + (e && e.status ? e.status : '?');
                    setConnectionTestResult(arrCacheKey, 'error', shortArrDetail, _testToken);
                } catch (err) { /* cache is best-effort */ }
                jeTestAlert({ title: 'Connection Failed', message: msg });
            } finally {
                btn.disabled = false;
            }

            updateAllDependencies();
        }

        // === URL Mapping Validation ===
        /**
         * Appends an issue message div to a validation result container.
         * @param {HTMLElement} container - The container element to append to
         * @param {string} text - The issue message text
         */
        function addIssue(container, text) {
            var div = document.createElement('div');
            div.style.cssText = 'margin-bottom: 0.5em;';
            div.textContent = text;
            container.appendChild(div);
        }

        /**
         * Validates URL mapping entries for syntactic correctness.
         * @param {Array<Object>} mappingDefs - Array of mapping definitions with inputId and expectedService
         * @param {string} btnId - DOM id of the validate button
         * @param {string} resultDivId - DOM id of the results container
         */
        async function validateMappingSet(mappingDefs, btnId, resultDivId) {
            var btn = document.getElementById(btnId);
            var resultDiv = document.getElementById(resultDivId);
            // Update button label safely whether the markup wraps the text
            // in a <span> (legacy emby-button pattern) or has bare text content.
            // The previous implementation assumed a <span> always existed and
            // threw `Cannot set properties of null` when it didn't, which silently
            // killed the rest of validation (button stayed disabled, result div
            // stayed empty, no error surfaced to the admin).
            function setBtnLabel(text) {
                var span = btn.querySelector('span');
                if (span) span.textContent = text;
                else btn.textContent = text;
            }
            btn.disabled = true;
            setBtnLabel('Validating...');
            resultDiv.textContent = '';
            resultDiv.style.display = 'block';
            resultDiv.style.backgroundColor = 'color-mix(in srgb, var(--primary-accent-color, #00a4dc) 10%, transparent)';
            resultDiv.style.borderLeft = '4px solid var(--primary-accent-color, #00a4dc)';
            resultDiv.textContent = 'Testing URLs...';

            // Collect all pairs with basic format validation first
            var pairs = [];
            var formatIssues = [];

            mappingDefs.forEach(function(m) {
                var textarea = document.getElementById(m.id);
                if (!textarea) return;
                textarea.value.split('\n').forEach(function(line, idx) {
                    var trimmed = line.trim();
                    if (!trimmed) return;
                    var lineLabel = m.service + ' line ' + (idx + 1);
                    var parts = trimmed.split('|');
                    if (parts.length !== 2) {
                        formatIssues.push(lineLabel + ': Invalid format. Use jellyfin_url|' + m.service.toLowerCase() + '_url separated by a pipe (|).');
                        return;
                    }
                    var left = parts[0].trim();
                    var right = parts[1].trim();
                    if (!left || !right) {
                        formatIssues.push(lineLabel + ': Both sides of the pipe must have a URL.');
                        return;
                    }
                    if (!left.match(/^https?:\/\//i)) {
                        formatIssues.push(lineLabel + ': Left side (' + left + ') should start with http:// or https://.');
                        return;
                    }
                    if (!right.match(/^https?:\/\//i)) {
                        formatIssues.push(lineLabel + ': Right side (' + right + ') should start with http:// or https://.');
                        return;
                    }
                    pairs.push({ left: left, right: right, service: m.service, label: lineLabel });
                });
            });

            if (formatIssues.length > 0 && pairs.length === 0) {
                resultDiv.textContent = '';
                resultDiv.style.backgroundColor = 'rgba(220, 53, 69, 0.15)';
                resultDiv.style.borderLeft = '4px solid #dc3545';
                formatIssues.forEach(function(i) { addIssue(resultDiv, i); });
                btn.disabled = false;
                setBtnLabel('Validate Mappings');
                return;
            }

            if (pairs.length === 0 && formatIssues.length === 0) {
                resultDiv.style.display = 'none';
                btn.disabled = false;
                setBtnLabel('Validate Mappings');
                return;
            }

            // Syntax-only validation: ensure each URL parses as a valid URL
            // and that the two sides of a mapping aren't identical. We used to
            // probe each URL server-side (and fall back to a browser probe) and
            // identify whether the far end was actually Sonarr/Radarr/Jellyfin/…
            // but mappings are only used to rewrite link hrefs, so "is this
            // URL parseable and distinct from its pair" is the only thing that
            // actually needs to hold. Probing breaks for anyone behind an auth
            // proxy (Authentik, Authelia, Cloudflare Access, …) because the
            // backend never reaches the service to identify it.
            var issues = formatIssues.slice();
            var warnings = [];
            var good = 0;

            pairs.forEach(function(p) {
                var leftTrim  = p.left.replace(/\/+$/, '');
                var rightTrim = p.right.replace(/\/+$/, '');

                function urlOk(u) {
                    try { var parsed = new URL(u); return !!parsed.host; }
                    catch (e) { return false; }
                }

                if (!urlOk(p.left)) {
                    issues.push(p.label + ': Left side (' + p.left + ') is not a valid URL.');
                    return;
                }
                if (!urlOk(p.right)) {
                    issues.push(p.label + ': Right side (' + p.right + ') is not a valid URL.');
                    return;
                }
                if (leftTrim.toLowerCase() === rightTrim.toLowerCase()) {
                    issues.push(p.label + ': Both sides are the same URL. Left should be Jellyfin, right should be ' + p.service + '.');
                    return;
                }

                good++;
            });

            // Display results
            resultDiv.textContent = '';
            if (issues.length === 0 && warnings.length === 0) {
                resultDiv.style.backgroundColor = 'rgba(82, 181, 75, 0.15)';
                resultDiv.style.borderLeft = '4px solid #52b54b';
                var icon = document.createElement('i');
                icon.className = 'material-icons';
                icon.style.cssText = 'vertical-align: middle; color: #52b54b; margin-right: 0.5em;';
                icon.textContent = 'check_circle';
                resultDiv.appendChild(icon);
                resultDiv.appendChild(document.createTextNode(good + ' mapping' + (good !== 1 ? 's' : '') + ' verified.'));
            } else {
                if (issues.length > 0) {
                    resultDiv.style.backgroundColor = 'rgba(220, 53, 69, 0.15)';
                    resultDiv.style.borderLeft = '4px solid #dc3545';
                    issues.forEach(function(i) { addIssue(resultDiv, i); });
                } else {
                    resultDiv.style.backgroundColor = 'rgba(255, 193, 7, 0.15)';
                    resultDiv.style.borderLeft = '4px solid #ffc107';
                }
                warnings.forEach(function(w) { addIssue(resultDiv, w); });
                if (good > 0) {
                    addIssue(resultDiv, good + ' other mapping' + (good !== 1 ? 's' : '') + ' verified.');
                }
            }

            btn.disabled = false;
            setBtnLabel('Validate Mappings');
        }

        // Per-service mapping validation helpers. Each service's Validate button
        // collects only its own instances' mappings (plus Bazarr's single field),
        // feeds them through validateMappingSet, and cleans up any temp textareas
        // it creates. Split from the old "validate everything" button so results
        // land next to the service being tested.
        function _jeValidateInstanceMappings(type, btnId, resultId, displayName) {
            var mappingDefs = [];
            var createdTempIds = [];
            // Wipe orphan temp textareas from a prior run (lets us also accept
            // those leftover from a previous failed validation with the same
            // prefix).
            document.querySelectorAll('textarea[data-arr-validate-temp-' + type + '="true"]').forEach(function(el) { el.remove(); });

            var listId = type + 'InstancesList';
            document.querySelectorAll('#' + listId + ' .arr-instance-card').forEach(function(card, idx) {
                var name = card.querySelector('.arr-instance-name').value.trim() || (displayName + ' ' + (idx + 1));
                var textarea = card.querySelector('.arr-instance-urlmappings');
                if (textarea && textarea.value.trim()) {
                    var tempId = 'arr-validate-' + type + '-' + idx;
                    var temp = document.createElement('textarea');
                    temp.id = tempId;
                    temp.value = textarea.value;
                    temp.style.display = 'none';
                    temp.setAttribute('data-arr-validate-temp-' + type, 'true');
                    document.body.appendChild(temp);
                    createdTempIds.push(tempId);
                    mappingDefs.push({ id: tempId, service: name });
                }
            });

            if (mappingDefs.length === 0) {
                Dashboard.alert({ title: 'No Mappings', message: 'No URL mappings configured for ' + displayName + '. Expand an instance card and fill in the URL Mappings field to validate.' });
                return;
            }
            var cleanup = function() {
                createdTempIds.forEach(function(id) {
                    var el = document.getElementById(id);
                    if (el) el.remove();
                });
            };
            validateMappingSet(mappingDefs, btnId, resultId)
                .finally(cleanup)
                .catch(function(err) {
                    // Without an explicit .catch, a thrown rejection (missing btn
                    // node, pre-await TypeError, failed Promise.all inside the
                    // validator) would leave the Validate button stuck on its
                    // disabled/"Validating..." state and the admin with no visible
                    // signal beyond an Uncaught (in promise) message in devtools.
                    console.error('[JE] mapping validation crashed:', err);
                    var btn = document.getElementById(btnId);
                    if (btn) {
                        btn.disabled = false;
                        var span = btn.querySelector('span');
                        if (span) span.textContent = 'Validate Mappings';
                        else btn.textContent = 'Validate Mappings';
                    }
                    try {
                        Dashboard.alert({ title: 'Validation error', message: 'Mapping validation crashed unexpectedly, check the browser console for details.' });
                    } catch (alertErr) {
                        console.warn('[JE] Dashboard.alert threw during validation-error notify:', alertErr);
                        try { window.alert('Validation error: ' + ((err && err.message) || err)); } catch (_) { /* last-resort notify — if alert() itself throws we've given up */ }
                    }
                });
        }

        var validateSonarrMappingsBtn = document.getElementById('validateSonarrMappingsBtn');
        if (validateSonarrMappingsBtn) {
            validateSonarrMappingsBtn.addEventListener('click', function() {
                _jeValidateInstanceMappings('sonarr', 'validateSonarrMappingsBtn', 'sonarrMappingsValidationResult', 'Sonarr');
            });
        }
        var validateRadarrMappingsBtn = document.getElementById('validateRadarrMappingsBtn');
        if (validateRadarrMappingsBtn) {
            validateRadarrMappingsBtn.addEventListener('click', function() {
                _jeValidateInstanceMappings('radarr', 'validateRadarrMappingsBtn', 'radarrMappingsValidationResult', 'Radarr');
            });
        }
        // Safety-net wrapper used by the three mapping-validate buttons.
        // Mirrors the .catch + button-reset handler inside _jeValidateInstanceMappings
        // so Bazarr/Seerr direct callers get the same treatment. Without this,
        // a rejected validateMappingSet() promise would leave the button stuck on
        // "Validating..." with only an Uncaught (in promise) in devtools.
        function _jeRunMappingValidation(mappingDefs, btnId, resultId) {
            validateMappingSet(mappingDefs, btnId, resultId).catch(function(err) {
                console.error('[JE] mapping validation crashed:', err);
                var b = document.getElementById(btnId);
                if (b) {
                    b.disabled = false;
                    var span = b.querySelector('span');
                    if (span) span.textContent = 'Validate Mappings';
                    else b.textContent = 'Validate Mappings';
                }
                try {
                    Dashboard.alert({ title: 'Validation error', message: 'Mapping validation crashed unexpectedly, check the browser console for details.' });
                } catch (alertErr) {
                    console.warn('[JE] Dashboard.alert threw during validation-error notify:', alertErr);
                    try { window.alert('Validation error: ' + ((err && err.message) || err)); } catch (_) { /* last-resort notify — if alert() itself throws we've given up */ }
                }
            });
        }

        var validateBazarrMappingsBtn = document.getElementById('validateBazarrMappingsBtn');
        if (validateBazarrMappingsBtn) {
            validateBazarrMappingsBtn.addEventListener('click', function() {
                var mappings = document.getElementById('bazarrUrlMappings');
                if (!mappings || !mappings.value.trim()) {
                    Dashboard.alert({ title: 'No Mappings', message: 'No Bazarr URL mappings configured. Fill in the Bazarr URL Mappings field above to validate.' });
                    return;
                }
                _jeRunMappingValidation(
                    [{ id: 'bazarrUrlMappings', service: 'Bazarr' }],
                    'validateBazarrMappingsBtn', 'bazarrMappingsValidationResult'
                );
            });
        }

        var validateShokoMappingsBtn = document.getElementById('validateShokoMappingsBtn');
        if (validateShokoMappingsBtn) {
            validateShokoMappingsBtn.addEventListener('click', function() {
                var mappings = document.getElementById('shokoUrlMappings');
                if (!mappings || !mappings.value.trim()) {
                    Dashboard.alert({ title: 'No Mappings', message: 'No Shoko URL mappings configured. Fill in the Shoko URL Mappings field above to validate.' });
                    return;
                }
                _jeRunMappingValidation(
                    [{ id: 'shokoUrlMappings', service: 'Shoko' }],
                    'validateShokoMappingsBtn', 'shokoMappingsValidationResult'
                );
            });
        }

        var validateSeerrMappingsBtn = document.getElementById('validateSeerrMappingsBtn');
        if (validateSeerrMappingsBtn) {
            validateSeerrMappingsBtn.addEventListener('click', function() {
                _jeRunMappingValidation(
                    [{ id: 'jellyseerrUrlMappings', service: 'Seerr' }],
                    'validateSeerrMappingsBtn', 'seerrMappingsValidationResult'
                );
            });
        }

        /** Ask every client to drop its tag caches on its next load (Overview quick action), inside jeHoldMediaTags as Save. */
        function jeClearClientTagCaches() {
            return jeHoldMediaTags(jeClearClientTagCachesNow);
        }

        async function jeClearClientTagCachesNow() {
            if (await JEAdmin.confirm("Clear all client caches?\n\nThis will force all clients to clear their quality and genre tag caches on next page load.")) {
                Dashboard.showLoadingMsg();
                try {
                    // Only this setting, so a change being saved at the same time is not put back.
                    await ApiClient.ajax({
                        type: 'POST',
                        url: ApiClient.getUrl('/JellyfinEnhanced/admin/settings'),
                        contentType: 'application/json',
                        dataType: 'json',
                        data: JSON.stringify({ Changes: { ClearLocalStorageTimestamp: Date.now() } })
                    });
                    Dashboard.hideLoadingMsg();
                    Dashboard.alert({
                        title: 'Success',
                        message: 'Cache clear signal sent. All clients will clear their caches on next page load.'
                    });
                } catch (e) {
                    Dashboard.hideLoadingMsg();
                    console.error('Failed to set cache clear timestamp:', e);
                    Dashboard.alert({
                        title: 'Error',
                        message: 'Failed to set cache clear timestamp. Check server logs for details.'
                    });
                }
            }
        }

        testJellyseerrBtn.addEventListener('click', testJellyseerrConnection);

        async function triggerSeerrScanNow() {
            const urls = (document.querySelector('#jellyseerrUrls').value || '').split('\n').map(u => u.trim()).filter(Boolean);
            const apiKey = (document.querySelector('#JellyseerrApiKey').value || '').trim();
            const btn = document.querySelector('#triggerSeerrScanNowBtn');
            const status = document.querySelector('#triggerSeerrScanNowStatus');

            if (!urls.length || !apiKey) {
                Dashboard.alert({ title: 'Missing Information', message: 'Please provide at least one Seerr URL and an API key in Seerr Connection Setup.' });
                return;
            }

            btn.disabled = true;
            status.textContent = 'sync';
            status.className = 'material-icons status-check';
            status.style.color = '#00a4dc';

            let triggered = false;
            let lastError = '';
            for (const url of urls) {
                try {
                    const triggerUrl = ApiClient.getUrl('/JellyfinEnhanced/jellyseerr/trigger-recently-added-scan', { url: url });
                    const res = await ApiClient.ajax({ type: 'POST', url: triggerUrl, dataType: 'json', headers: { 'X-Arr-ApiKey': apiKey } });
                    if (res && res.ok) {
                        triggered = true;
                        break;
                    }
                } catch (e) {
                    console.error('Seerr scan trigger failed for ' + url + ':', e);
                    lastError = connectionErrorMessage(e, 'Seerr', url);
                }
            }

            btn.disabled = false;
            status.classList.remove('status-check');

            if (triggered) {
                status.textContent = 'check_circle';
                status.style.color = '#52b54b';
                Dashboard.alert({ title: 'Scan Triggered', message: 'Triggered "Jellyfin Recently Added Scan" in Seerr' });
            } else {
                status.textContent = 'error';
                status.style.color = '#dc3545';
                Dashboard.alert({ title: 'Trigger Failed', message: lastError || 'Could not trigger a scan against any provided URL.' });
            }
        }

        document.querySelector('#triggerSeerrScanNowBtn').addEventListener('click', triggerSeerrScanNow);

        /**
         * Quick Action: re-test every external-service connection by proxying
         * clicks to the existing per-service test buttons. Preserves the per-
         * button UX (spinners, toasts, status-card updates) without duplicating
         * logic. Does NOT fabricate a cache — Phase 4 layers a real test cache
         * on top.
         *
         * Services invoked:
         *   - TMDB: one `.testTmdbBtn` click (multiple copies exist across tabs
         *     but any one test updates the shared status card)
         *   - Seerr: `#testJellyseerrBtn` when Seerr is enabled + URL + key set
         *   - Sonarr / Radarr: every `.arr-instance-test` inside the instance
         *     lists that has a URL + API key populated
         *
         * Skipping an unconfigured service is intentional — clicking a test
         * button with empty fields would pop a Dashboard.alert per service,
         * which is noisy for a "one-shot retest" action.
         */
        // Client-side throttle + in-flight lock for the Re-test-all batch.
        // The button is disabled for the full cooldown window so rapid
        // clicks can't fire ~8 parallel external-API tests per click. This
        // is NOT a security boundary — a determined user could still spam
        // via devtools — it's a guardrail against well-intentioned double-
        // clicks and page-reload retries.
        // Minimum time the Re-test-all button stays disabled even if every
        // test finishes instantly. Acts as the rate-limit floor so rapid
        // re-clicks can't fire dozens of external API tests per second.
        var RETEST_ALL_MIN_COOLDOWN_MS = 4 * 1000;
        // Hard upper bound for the polling loop. If a test still hasn't
        // resolved after this long, we force-release anyway so the UI
        // doesn't sit "Retesting…" forever on a hung connection.
        var RETEST_ALL_MAX_WAIT_MS = 25 * 1000;
        var _jeRetestAllCooldownUntil = 0;
        var _jeRetestAllReenableTimer = null;
        var _jeRetestAllPollTimer = null;

        function _setRetestAllButtonLabel(btn, text) {
            if (!btn) return;
            var labelEl = btn.querySelector('.je-quick-action-title');
            if (labelEl) labelEl.textContent = text;
        }

        var retestAllConnectionsBtn = document.getElementById('retestAllConnectionsBtn');
        if (retestAllConnectionsBtn) {
            var _retestAllOriginalLabel = retestAllConnectionsBtn.querySelector('.je-quick-action-title');
            _retestAllOriginalLabel = _retestAllOriginalLabel ? _retestAllOriginalLabel.textContent : 'Re-test all service connections';

            retestAllConnectionsBtn.addEventListener('click', function() {
                // Throttle: block rapid re-clicks within the cooldown window.
                var now = Date.now();
                if (now < _jeRetestAllCooldownUntil) {
                    var remainSec = Math.ceil((_jeRetestAllCooldownUntil - now) / 1000);
                    try {
                        Dashboard.alert({
                            title: 'Please wait',
                            message: 'Re-test is rate-limited. Try again in ' + remainSec + ' s.'
                        });
                    } catch (e) { /* ignore */ }
                    return;
                }

                // Invalidate the cache up front so every checklist row flips
                // to "pending" immediately; the individual test handlers will
                // repopulate it as they finish.
                try { clearConnectionTestCache(); } catch (e) { /* renderChecklist logs */ }

                // Suppress per-test Dashboard.alert dialogs for the duration
                // of this batch — per-service indicators + the Integration
                // Health rows already communicate results.
                _jeSuppressTestAlerts = true;
                _jeRetestAllCooldownUntil = now + RETEST_ALL_MIN_COOLDOWN_MS;
                retestAllConnectionsBtn.disabled = true;
                _setRetestAllButtonLabel(retestAllConnectionsBtn, 'Retesting…');

                var tested = 0;

                // TMDB — one click is enough; pages share the same backing key
                var tmdbBtn = document.querySelector('.testTmdbBtn');
                if (tmdbBtn && !tmdbBtn.disabled) { tmdbBtn.click(); tested++; }

                // Seerr — only if enabled with a URL + key (otherwise button
                // would show a "missing info" toast, which is noisy for a
                // batch re-test action).
                var seerrEnabled = document.querySelector('#jellyseerrEnabled');
                var seerrUrls = document.querySelector('#jellyseerrUrls');
                var seerrKey = document.querySelector('#JellyseerrApiKey');
                if (seerrEnabled && seerrEnabled.checked
                    && seerrUrls && seerrUrls.value.trim()
                    && seerrKey && seerrKey.value.trim()
                    && testJellyseerrBtn && !testJellyseerrBtn.disabled) {
                    testJellyseerrBtn.click();
                    tested++;
                }

                // Sonarr / Radarr — per-instance tests. The per-instance test
                // function itself guards against empty URL/API-key, so we
                // don't need to re-check here; we just skip already-disabled
                // buttons (mid-flight tests).
                var arrBtns = document.querySelectorAll('.arr-instance-test');
                arrBtns.forEach(function(btn) {
                    var card = btn.closest('.arr-instance-card');
                    if (!card) return;
                    var urlEl = card.querySelector('.arr-instance-url');
                    var keyEl = card.querySelector('.arr-instance-apikey');
                    if (!urlEl || !keyEl) return;
                    if (!urlEl.value.trim() || !keyEl.value.trim()) return;
                    if (btn.disabled) return;
                    btn.click();
                    tested++;
                });

                // Always refresh the dashboard dots so the user sees feedback
                // even when no service was re-tested.
                try { updateStatusDashboard(); } catch (e) { /* logged inside */ }

                if (tested === 0) {
                    _jeSuppressTestAlerts = false;
                    retestAllConnectionsBtn.disabled = false;
                    _setRetestAllButtonLabel(retestAllConnectionsBtn, _retestAllOriginalLabel);
                    _jeRetestAllCooldownUntil = 0; // reset cooldown — nothing fired
                    try {
                        Dashboard.alert({
                            title: 'Nothing to re-test',
                            message: 'Enable and configure at least one service (TMDB, Seerr, Sonarr, or Radarr) before running a re-test.'
                        });
                    } catch (e) { /* ignore */ }
                    return;
                }

                // The individual test functions don't return promises
                // (they're event handlers fired via .click()), so we poll
                // the DOM for the "in-flight" signal each test sets on
                // start: the `.status-check` class on its status indicator.
                // When no indicators still carry that class, every test
                // has resolved — release the button immediately. Falls
                // back to a hard max-wait so a hung request doesn't leave
                // the button stuck on "Retesting…".
                clearTimeout(_jeRetestAllReenableTimer);
                clearInterval(_jeRetestAllPollTimer);
                var batchStartedAt = Date.now();
                function releaseRetestBatch() {
                    clearInterval(_jeRetestAllPollTimer);
                    clearTimeout(_jeRetestAllReenableTimer);
                    _jeSuppressTestAlerts = false;
                    retestAllConnectionsBtn.disabled = false;
                    _setRetestAllButtonLabel(retestAllConnectionsBtn, _retestAllOriginalLabel);
                    try { renderChecklist(); } catch (e) { /* logged */ }
                }
                _jeRetestAllPollTimer = setInterval(function() {
                    var elapsed = Date.now() - batchStartedAt;
                    // `.status-check` is applied on test START and removed on
                    // test RESOLVE (success or failure), so it's an accurate
                    // "in-flight" signal for the three test functions.
                    var inFlight = document.querySelectorAll('.status-check').length;
                    // Release when BOTH:
                    //  - no tests still in flight (UI has caught up), and
                    //  - the min-cooldown floor has elapsed (rate limit).
                    // The floor ensures a user who hits retest-all with zero
                    // real tests configured still has the button disabled long
                    // enough to prevent double-run, and covers the first-tick
                    // race where indicators haven't swapped to 'sync' yet.
                    if (inFlight === 0 && elapsed >= RETEST_ALL_MIN_COOLDOWN_MS) {
                        releaseRetestBatch();
                    } else if (elapsed >= RETEST_ALL_MAX_WAIT_MS) {
                        console.warn('[JE] retest-all: giving up on ' + inFlight + ' in-flight test(s) after ' + elapsed + 'ms');
                        releaseRetestBatch();
                    }
                }, 300);
                // Hard-stop safety net in case setInterval is suspended
                // (backgrounded tab, browser throttling, etc.).
                _jeRetestAllReenableTimer = setTimeout(releaseRetestBatch, RETEST_ALL_MAX_WAIT_MS + 500);
            });
        }
