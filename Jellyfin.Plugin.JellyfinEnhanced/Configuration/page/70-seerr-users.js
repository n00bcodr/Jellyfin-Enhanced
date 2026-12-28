// Seerr user import, blocked users and the permission audit.
// Part of the configuration page script: see Configuration/page/README.md.

        /**
         * Quick Action: clear every client's tag caches (the same signal as
         * the Media Tags tab's Server section sends).
         */
        var clearTagCachesQuickBtn = document.getElementById('clearTagCachesQuickBtn');
        if (clearTagCachesQuickBtn) {
            clearTagCachesQuickBtn.addEventListener('click', jeClearClientTagCaches);
        }

        /**
         * Syncs the "Clear all client tag caches" quick-action button visibility
         * with the server-mode toggle — it's only relevant when server-side cache
         * is disabled.
         */
        function updateClearTagCachesQuickBtnVisibility() {
            if (!clearTagCachesQuickBtn || !_jeMediaTagsConfig) return;
            clearTagCachesQuickBtn.style.display = _jeMediaTagsConfig.TagCacheServerMode !== false ? 'none' : '';
        }

        /**
         * Updates the blocked users count badge in the collapsible summary.
         */
        function updateBlockedUsersCount() {
            const total = document.querySelectorAll('.blockedUserCheckbox:checked').length;
            const countEl = document.getElementById('blockedUsersCount');
            if (countEl) {
                countEl.textContent = total > 0 ? '(' + total + ' blocked)' : '(none)';
            }
        }

        /**
         * Loads all Jellyfin users and renders a checkbox list for the blocklist.
         * Pre-checks users whose IDs appear in the saved blocklist config.
         * @param {string} blockedIdsString - Comma-separated dashless user IDs to pre-select.
         */
        // Tracks whether the most recent loadBlockedUsersList successfully rendered
        // checkboxes. If /Users API fails, syncBlockedUsersToHiddenInput must not
        // run — otherwise it would wipe the entire blocklist on save.
        let _blockedUsersLoaded = false;

        async function loadBlockedUsersList(blockedIdsString) {
            const container = document.getElementById('blockedUsersContainer');
            const blockedSet = new Set(
                (blockedIdsString || '').split(/[,\r\n]+/).map(id => id.trim().replace(/-/g, '').toLowerCase()).filter(Boolean)
            );

            _blockedUsersLoaded = false;
            try {
                const users = await ApiClient.getUsers();
                container.textContent = '';
                users.sort((a, b) => a.Name.localeCompare(b.Name));
                users.forEach(user => {
                    const normalizedId = user.Id.replace(/-/g, '').toLowerCase();
                    const div = document.createElement('div');
                    div.className = 'checkboxContainer';
                    div.style.marginBottom = '0.3em';

                    const label = document.createElement('label');
                    const checkbox = document.createElement('input');
                    checkbox.type = 'checkbox';
                    checkbox.className = 'blockedUserCheckbox jea-switch';
                    label.className = 'jea-toggle';
                    checkbox.dataset.userid = normalizedId;
                    checkbox.checked = blockedSet.has(normalizedId);
                    checkbox.addEventListener('change', updateBlockedUsersCount);

                    const span = document.createElement('span');
                    span.textContent = user.Name;

                    label.appendChild(checkbox);
                    label.appendChild(span);
                    div.appendChild(label);
                    container.appendChild(div);
                });
                updateBlockedUsersCount();
                _blockedUsersLoaded = users.length > 0;
                jeListArrived('JellyseerrImportBlockedUsers');

                // Show scroll hint if content overflows, hide it once user scrolls to bottom
                const scrollHint = document.getElementById('blockedUsersScrollHint');
                if (scrollHint) {
                    const updateHint = () => {
                        const atBottom = container.scrollHeight - container.scrollTop <= container.clientHeight + 4;
                        scrollHint.style.display = (container.scrollHeight > container.clientHeight && !atBottom) ? 'block' : 'none';
                    };
                    // Check after render
                    requestAnimationFrame(updateHint);
                    container.addEventListener('scroll', updateHint);
                }
            } catch (e) {
                container.textContent = 'Could not load users.';
                console.error('Failed to load users for blocklist:', e);
                _blockedUsersLoaded = false;
            }
        }

        /**
         * Syncs checked blocked-user checkboxes into the hidden input for config save.
         * Skipped if loadBlockedUsersList failed — otherwise we'd wipe the whole
         * blocklist on save.
         */
        function syncBlockedUsersToHiddenInput() {
            if (!_blockedUsersLoaded) {
                console.warn('Jellyfin Enhanced: skipping blocklist sync — user list failed to load. Existing config preserved.');
                return;
            }
            const checkboxes = document.querySelectorAll('.blockedUserCheckbox:checked');
            const ids = Array.from(checkboxes).map(cb => cb.dataset.userid);
            document.querySelector('#jellyseerrImportBlockedUsers').value = ids.join(',');
        }

        document.getElementById('btnImportJellyseerrUsers').addEventListener('click', async () => {
            const btn = document.getElementById('btnImportJellyseerrUsers');
            const resultDiv = document.getElementById('importUsersResult');
            btn.disabled = true;
            btn.textContent = 'Saving config...';
            resultDiv.style.display = 'none';

            try {
                // Save config first so the server uses the current blocklist
                await jeSaveNow();
                if (_jeHeld.length) throw new Error('changes are waiting for Apply');
            } catch (e) {
                resultDiv.style.display = 'block';
                resultDiv.textContent = _jeHeld.length ? 'Apply or discard the waiting changes first. Import was not attempted.' : 'Could not save config. Import was not attempted.';
                resultDiv.style.color = '#f44336';
                console.error('Config save failed before import:', e);
                btn.disabled = false;
                btn.textContent = 'Import Users Now';
                return;
            }

            try {
                btn.textContent = 'Importing...';
                const response = await ApiClient.fetch({
                    url: ApiClient.getUrl('JellyfinEnhanced/jellyseerr/import-users'),
                    type: 'POST',
                    dataType: 'json'
                });

                // Handle different response shapes defensively (object, wrapped object, or JSON string)
                let payload = response;
                if (typeof payload === 'string') {
                    try {
                        payload = JSON.parse(payload);
                    } catch (_) {
                        payload = {};
                    }
                }
                if (payload && payload.data && typeof payload.data === 'object') {
                    payload = payload.data;
                }

                const usersImported = Number(payload && payload.usersImported);
                const totalUsers = Number(payload && payload.totalUsers);
                const importedCount = Number.isFinite(usersImported) ? usersImported : 0;
                const totalCount = Number.isFinite(totalUsers) ? totalUsers : 0;
                const errors = Array.isArray(payload && payload.errors) ? payload.errors : [];

                resultDiv.style.display = 'block';
                // surface backend errors[] so the admin sees WHY
                // partial imports failed (email collision, 401, etc.) instead
                // of a flat "Imported 0 new users" with no diagnosis.
                while (resultDiv.firstChild) resultDiv.removeChild(resultDiv.firstChild);
                const summary = document.createElement('div');
                summary.textContent = 'Imported ' + importedCount + ' new user(s) out of ' + totalCount + ' total.';
                summary.style.color = errors.length > 0 ? '#ff9800' : '#4caf50';
                resultDiv.appendChild(summary);
                if (errors.length > 0) {
                    const list = document.createElement('ul');
                    list.style.marginTop = '6px';
                    list.style.color = '#f44336';
                    list.style.fontSize = '0.9em';
                    for (const err of errors) {
                        const li = document.createElement('li');
                        li.textContent = String(err);
                        list.appendChild(li);
                    }
                    resultDiv.appendChild(list);
                }
            } catch (e) {
                resultDiv.style.display = 'block';
                while (resultDiv.firstChild) resultDiv.removeChild(resultDiv.firstChild);
                // ApiClient.fetch rejects with the Response itself, so the server's reasons are in its body: errors[]
                // when Seerr refused the import or could not be reached, error for everything else.
                let body = null;
                if (e && typeof e.json === 'function') {
                    try { body = await e.clone().json(); } catch (_) { /* not JSON */ }
                }
                const listed = body && Array.isArray(body.errors) ? body.errors : [];
                const detailErrors = listed.length > 0 ? listed : (body && body.error ? [body.error] : []);
                const msg = document.createElement('div');
                msg.textContent = detailErrors.length > 0
                    ? 'Import failed:'
                    : 'Import failed. Check Seerr configuration and API key permissions.';
                msg.style.color = '#f44336';
                resultDiv.appendChild(msg);
                if (detailErrors.length > 0) {
                    const list = document.createElement('ul');
                    list.style.marginTop = '6px';
                    list.style.color = '#f44336';
                    list.style.fontSize = '0.9em';
                    for (const err of detailErrors) {
                        const li = document.createElement('li');
                        li.textContent = String(err);
                        list.appendChild(li);
                    }
                    resultDiv.appendChild(list);
                }
                console.error('User import failed:', e);
            } finally {
                btn.disabled = false;
                btn.textContent = 'Import Users Now';
            }
        });

        // Permission Audit — admin scans every Jellyfin user for missing Seerr
        // permissions required by the features the admin has currently enabled.
        // GETs /JellyfinEnhanced/jellyseerr/permission-audit which returns
        // [{ jellyfinUsername, linked, issues:[...] }]. We render a summary
        // line + a table of users with gaps (warnings/unlinked first, then
        // a collapsed "OK" group). Errors surface inline in the result div
        // and are also logged to console.error so the admin can debug.
        (function wirePermissionAudit() {
            var btn = document.getElementById('btnPermissionAudit');
            if (!btn) return;
            // Resilient label setter (mirrors the validate-mapping fix): some
            // emby-button markup wraps text in a <span>, some places it bare.
            function setBtnLabel(text) {
                var span = btn.querySelector('span');
                if (span) span.textContent = text;
                else btn.textContent = text;
            }
            btn.addEventListener('click', async function() {
                var resultDiv = document.getElementById('permissionAuditResult');
                btn.disabled = true;
                setBtnLabel('Running…');
                resultDiv.style.display = 'none';
                resultDiv.innerHTML = '';
                try {
                    var data = await ApiClient.ajax({
                        type: 'GET',
                        url: ApiClient.getUrl('/JellyfinEnhanced/jellyseerr/permission-audit'),
                        dataType: 'json'
                    });
                    var withIssues = data.filter(function(u) { return u.linked && u.issues && u.issues.length > 0; });
                    var ok         = data.filter(function(u) { return u.linked && (!u.issues || u.issues.length === 0); });
                    var unlinked   = data.filter(function(u) { return !u.linked; });

                    // Summary panel with a title line and chip-based counts
                    var summaryEl = document.createElement('div');
                    summaryEl.className = 'je-audit-summary';
                    var summaryTitle = document.createElement('div');
                    summaryTitle.className = 'je-audit-summary-title';
                    if (withIssues.length === 0 && unlinked.length === 0) {
                        summaryTitle.textContent = '✅ All ' + ok.length + ' linked user(s) have the required permissions.';
                        summaryEl.appendChild(summaryTitle);
                    } else {
                        summaryTitle.textContent = 'Audit complete, review the users below.';
                        summaryEl.appendChild(summaryTitle);
                        var chips = document.createElement('div');
                        chips.className = 'je-audit-summary-chips';
                        function chip(kind, icon, count, label) {
                            if (!count) return;
                            var c = document.createElement('span');
                            c.className = 'je-audit-chip je-audit-chip-' + kind;
                            var i = document.createElement('i');
                            i.className = 'material-icons';
                            i.setAttribute('aria-hidden', 'true');
                            i.textContent = icon;
                            c.appendChild(i);
                            c.appendChild(document.createTextNode(count + ' ' + label));
                            chips.appendChild(c);
                        }
                        chip('warn',     'warning',        withIssues.length, withIssues.length === 1 ? 'with gaps' : 'with gaps');
                        chip('unlinked', 'link_off',       unlinked.length,   'not linked');
                        chip('ok',       'check_circle',   ok.length,         'OK');
                        summaryEl.appendChild(chips);
                    }
                    resultDiv.appendChild(summaryEl);

                    // Build one card per user with issues or unlinked status
                    if (withIssues.length > 0 || unlinked.length > 0) {
                        var cards = document.createElement('div');
                        cards.className = 'je-audit-cards';
                        function buildCard(u) {
                            var card = document.createElement('div');
                            card.className = 'je-audit-card ' + (u.linked ? 'je-audit-card-warn' : 'je-audit-card-unlinked');
                            var header = document.createElement('div');
                            header.className = 'je-audit-card-header';
                            var userEl = document.createElement('span');
                            userEl.className = 'je-audit-card-user';
                            var userIcon = document.createElement('i');
                            userIcon.className = 'material-icons';
                            userIcon.setAttribute('aria-hidden', 'true');
                            userIcon.textContent = u.linked ? 'person' : 'person_off';
                            userEl.appendChild(userIcon);
                            userEl.appendChild(document.createTextNode(u.jellyfinUsername));
                            header.appendChild(userEl);
                            var statusChip = document.createElement('span');
                            statusChip.className = 'je-audit-chip ' + (u.linked ? 'je-audit-chip-warn' : 'je-audit-chip-unlinked');
                            var statusIcon = document.createElement('i');
                            statusIcon.className = 'material-icons';
                            statusIcon.setAttribute('aria-hidden', 'true');
                            statusIcon.textContent = u.linked ? 'warning' : 'link_off';
                            statusChip.appendChild(statusIcon);
                            statusChip.appendChild(document.createTextNode(u.linked ? 'Permissions Missing' : 'Not linked'));
                            header.appendChild(statusChip);
                            card.appendChild(header);
                            if (u.issues && u.issues.length > 0) {
                                var ul = document.createElement('ul');
                                ul.className = 'je-audit-card-issues';
                                u.issues.forEach(function(issue) {
                                    var li = document.createElement('li');
                                    li.textContent = issue;
                                    ul.appendChild(li);
                                });
                                card.appendChild(ul);
                            }
                            return card;
                        }
                        withIssues.forEach(function(u) { cards.appendChild(buildCard(u)); });
                        unlinked.forEach(function(u) { cards.appendChild(buildCard(u)); });
                        resultDiv.appendChild(cards);
                    }

                    // Collapsed list of OK users rendered as name pills so many names
                    // wrap naturally instead of pushing the table layout wide
                    if (ok.length > 0 && (withIssues.length > 0 || unlinked.length > 0)) {
                        var details = document.createElement('details');
                        details.className = 'je-audit-ok-section';
                        var summary = document.createElement('summary');
                        summary.textContent = 'Show ' + ok.length + ' user(s) with no issues';
                        details.appendChild(summary);
                        var nameList = document.createElement('ul');
                        nameList.className = 'je-audit-ok-names';
                        ok.forEach(function(u) {
                            var li = document.createElement('li');
                            li.textContent = u.jellyfinUsername;
                            nameList.appendChild(li);
                        });
                        details.appendChild(nameList);
                        resultDiv.appendChild(details);
                    }
                    resultDiv.style.display = 'block';
                } catch (err) {
                    // Build the error node with createElement + textContent so any
                    // server-supplied message can't smuggle HTML into the page.
                    var errEl = document.createElement('div');
                    errEl.className = 'je-audit-error';
                    errEl.textContent = 'Audit failed: ' + ((err && err.message) || 'Check server logs.');
                    resultDiv.appendChild(errEl);
                    resultDiv.style.display = 'block';
                    console.error('[JE] Permission ', err);
                } finally {
                    btn.disabled = false;
                    setBtnLabel('Run Audit');
                }
            });
        })();

        // ── Trusted users checklist ──────────────────────────────

        // True once the checklist rendered. If the user list failed to load, saving must keep the stored list.
        let _trustedUsersLoaded = false;

        /** Updates the count shown in the Trusted users summary. */
        function updateTrustedUsersCount() {
            const total = document.querySelectorAll('.trustedUserCheckbox:checked').length;
            const countEl = document.getElementById('trustedUsersCount');
            if (countEl) countEl.textContent = total > 0 ? '(' + total + ' allowed)' : '(none)';
        }

        /**
         * Renders one checkbox per non-admin user, ticking the ones in the saved list.
         * @param {string} idsString - Comma-separated dashless user IDs to pre-select.
         */
        async function loadTrustedUsersList(idsString) {
            const container = document.getElementById('trustedUsersContainer');
            if (!container) return;
            const allowed = new Set(
                (idsString || '').split(/[,\r\n]+/).map(id => id.trim().replace(/-/g, '').toLowerCase()).filter(Boolean)
            );
            _trustedUsersLoaded = false;
            try {
                const users = (await ApiClient.getUsers()).filter(u => !(u.Policy && u.Policy.IsAdministrator));
                container.textContent = '';
                users.sort((a, b) => a.Name.localeCompare(b.Name));
                if (!users.length) {
                    container.textContent = 'No non-admin users found.';
                }
                users.forEach(user => {
                    const normalizedId = user.Id.replace(/-/g, '').toLowerCase();
                    const div = document.createElement('div');
                    div.className = 'checkboxContainer';
                    const label = document.createElement('label');
                    label.className = 'jea-toggle';
                    const checkbox = document.createElement('input');
                    checkbox.type = 'checkbox';
                    checkbox.className = 'trustedUserCheckbox jea-switch';
                    checkbox.dataset.userid = normalizedId;
                    checkbox.checked = allowed.has(normalizedId);
                    checkbox.addEventListener('change', updateTrustedUsersCount);
                    const span = document.createElement('span');
                    span.textContent = user.Name;
                    label.appendChild(checkbox);
                    label.appendChild(span);
                    div.appendChild(label);
                    container.appendChild(div);
                });
                updateTrustedUsersCount();
                _trustedUsersLoaded = users.length > 0;
                jeListArrived('TrustedUsers');
            } catch (e) {
                container.textContent = 'Could not load users.';
                console.error('Failed to load users for trusted users:', e);
                _trustedUsersLoaded = false;
            }
        }

        /** Copies the ticked users into the hidden input the save reads; kept as stored when the list never loaded. */
        function syncTrustedUsersToHiddenInput() {
            if (!_trustedUsersLoaded) return;
            const ids = Array.from(document.querySelectorAll('.trustedUserCheckbox:checked')).map(cb => cb.dataset.userid);
            document.querySelector('#trustedUsers').value = ids.join(',');
        }
