// Timing previews, info banners, custom plugin links, dates and copy buttons.
// Part of the configuration page script: see Configuration/page/README.md.

        // Shortcuts Panel & Toast timing previews — lets admins see how long
        // their chosen durations feel without leaving the settings page. Both
        // previews read the CURRENT (unsaved) input value so you can tweak the
        // number, click preview, and immediately see the result.
        //   - Shortcuts panel preview: full-screen overlay with a live countdown
        //     that self-dismisses at the configured delay (Esc / click-outside /
        //     Close-now also dismiss).
        //   - Toast preview: replicates the in-app toast styling at bottom-center
        //     and fades out at the configured duration.
        (function wireTimingPreviews() {
            var panelBtn = document.getElementById('jeTestShortcutsPanel');
            var toastBtn = document.getElementById('jeTestToast');
            var panelInput = document.getElementById('HelpPanelAutocloseDelay');
            var toastInput = document.getElementById('ToastDuration');

            // Clamp to a sane window: at least 200 ms (anything shorter is a flash
            // that the user can't see), at most 120 s (prevents stuck overlays
            // from fat-fingered values). Fallback if the field is blank/invalid.
            function readMs(input, fallback) {
                var raw = parseInt(input && input.value, 10);
                if (!Number.isFinite(raw) || raw < 200) return fallback;
                return Math.min(raw, 120000);
            }

            function fmtSeconds(ms) {
                return (ms / 1000).toFixed(1) + 's';
            }

            // Active-preview cleanup tracking — otherwise repeated clicks leak
            // setIntervals, setTimeouts, and document-level keydown listeners
            // because simply removing the prior overlay's DOM node never calls
            // its enclosing cleanup() closure.
            var _activePanelPreviewCleanup = null;

            if (panelBtn && panelInput && !panelBtn.dataset.jeWired) {
                panelBtn.dataset.jeWired = '1';
                panelBtn.addEventListener('click', function() {
                    // Dismiss any previous preview FULLY — cleanup clears the
                    // interval/timeout/keydown handler in addition to removing
                    // the DOM node.
                    if (_activePanelPreviewCleanup) _activePanelPreviewCleanup();

                    var ms = readMs(panelInput, 15000);
                    var overlay = document.createElement('div');
                    overlay.className = 'je-preview-panel-overlay';

                    var card = document.createElement('div');
                    card.className = 'je-preview-panel-card';

                    var title = document.createElement('div');
                    title.className = 'je-preview-panel-title';
                    title.innerHTML = '<i class="material-icons" aria-hidden="true">keyboard</i>Shortcuts Panel preview';
                    card.appendChild(title);

                    var body = document.createElement('div');
                    body.className = 'je-preview-panel-body';
                    var countdown = document.createElement('span');
                    countdown.className = 'je-preview-panel-countdown';
                    countdown.textContent = fmtSeconds(ms);
                    body.appendChild(document.createTextNode('This is how long the real shortcuts/settings panel (opened with the '));
                    var kbd = document.createElement('kbd');
                    kbd.textContent = '?';
                    body.appendChild(kbd);
                    body.appendChild(document.createTextNode(' key in the main Jellyfin UI) will stay open without interaction. Auto-closes in '));
                    body.appendChild(countdown);
                    body.appendChild(document.createTextNode('.'));
                    card.appendChild(body);

                    var actions = document.createElement('div');
                    actions.className = 'je-preview-panel-actions';
                    var closeBtn = document.createElement('button');
                    closeBtn.type = 'button';
                    closeBtn.className = 'jea-btn';
                    closeBtn.textContent = 'Close now';
                    actions.appendChild(closeBtn);
                    card.appendChild(actions);

                    // Minimal dialog-style a11y: screen readers announce as dialog,
                    // title serves as accessible name, closeBtn gets initial focus.
                    overlay.setAttribute('role', 'dialog');
                    overlay.setAttribute('aria-modal', 'true');
                    title.id = 'je-preview-panel-title';
                    overlay.setAttribute('aria-labelledby', 'je-preview-panel-title');
                    overlay.appendChild(card);
                    document.body.appendChild(overlay);
                    try { closeBtn.focus(); } catch (e) { /* focus may fail in rare host conditions */ }

                    var startTs = Date.now();
                    var isActive = true;
                    var intervalId = setInterval(function() {
                        if (!isActive) return;
                        var remaining = Math.max(0, ms - (Date.now() - startTs));
                        countdown.textContent = fmtSeconds(remaining);
                        if (remaining <= 0) cleanup();
                    }, 100);
                    var timeoutId = setTimeout(cleanup, ms);

                    function cleanup() {
                        if (!isActive) return;
                        isActive = false;
                        clearInterval(intervalId);
                        clearTimeout(timeoutId);
                        if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
                        document.removeEventListener('keydown', onKey);
                        if (_activePanelPreviewCleanup === cleanup) _activePanelPreviewCleanup = null;
                    }
                    function onKey(e) {
                        if (e.key === 'Escape') {
                            e.stopPropagation();
                            cleanup();
                        }
                    }
                    closeBtn.addEventListener('click', cleanup);
                    overlay.addEventListener('click', function(e) {
                        if (e.target === overlay) cleanup();
                    });
                    document.addEventListener('keydown', onKey);
                    _activePanelPreviewCleanup = cleanup;
                });
            }

            if (toastBtn && toastInput && !toastBtn.dataset.jeWired) {
                toastBtn.dataset.jeWired = '1';
                toastBtn.addEventListener('click', function() {
                    // Clear any prior preview toasts AND their still-pending timers
                    // (otherwise rapid-fire clicks leave detached toasts with pending
                    // slide-in/out/remove setTimeouts that would fire against removed
                    // DOM — harmless but wasteful).
                    document.querySelectorAll('.je-preview-toast').forEach(function(el) {
                        if (el._jeShowTimer)   clearTimeout(el._jeShowTimer);
                        if (el._jeHideTimer)   clearTimeout(el._jeHideTimer);
                        if (el._jeRemoveTimer) clearTimeout(el._jeRemoveTimer);
                        el.remove();
                    });
                    // Same rule as the real toast: 0 means toasts are off, any other value is used as typed.
                    var rawToastMs = parseInt(toastInput.value, 10);
                    var toastMs = Number.isFinite(rawToastMs) && rawToastMs >= 0 ? Math.min(rawToastMs, 120000) : 3000;
                    var toastOff = toastMs === 0;
                    var ms = toastOff ? 3000 : toastMs;
                    var toast = document.createElement('div');
                    toast.className = 'je-preview-toast';
                    toast.setAttribute('role', 'status');
                    toast.setAttribute('aria-live', 'polite');
                    toast.textContent = toastOff ? 'Toasts are turned off (0 ms). Nothing will pop up.' : 'Example toast, disappears in ' + fmtSeconds(ms);
                    document.body.appendChild(toast);
                    // Mirror real JE.toast(): slide in from the right after a tick,
                    // stay for `ms`, then slide back out by removing the .je-shown class.
                    toast._jeShowTimer = setTimeout(function() { toast.classList.add('je-shown'); }, 10);
                    toast._jeHideTimer = setTimeout(function() {
                        toast.classList.remove('je-shown');
                        toast._jeRemoveTimer = setTimeout(function() {
                            if (toast && toast.parentNode) toast.parentNode.removeChild(toast);
                        }, 350);
                    }, ms);
                });
            }
        })();

        // Collapsible info banners
        //
        // When the "Descriptions" toggle is off, every inline info banner is
        // folded into a small (i) icon next to its anchor (fieldset legend, or
        // the parent container of the checkbox the banner describes). Clicking
        // the icon toggles the banner(s) open in place; clicking outside closes
        // them. Multiple banners sharing an anchor toggle together under a
        // single icon.
        //
        // Anchor detection:
        //  - Banner inside a <div class="je-setting-description" data-desc-for="id">
        //    → anchor is the nearest .checkboxContainer / .inputContainer that
        //      contains the input with that id. We attach to the container (as a
        //      sibling of the <label>) so clicking the trigger can't forward to
        //      the checkbox via the label's click behavior.
        //  - Otherwise → anchor is the nearest <legend class="sectionTitle">
        //    inside the same <fieldset>.
        //
        // All banners matching are marked .je-banner-managed; the CSS in
        // jeAdmin.css handles visibility keyed off body.je-hide-descriptions
        // and the .je-banner-open toggle.
        // Tracks every wired banner group so we can re-sync the parent-
        // checkbox gating (see below) when loadConfig runs AFTER wiring.
        var _jeBannerGroups = [];

        /**
         * Re-syncs every gated banner group's parent-off state. Called from
         * updateAllDependencies so programmatic `checkbox.checked = x` applied
         * during loadConfig picks up correctly (a direct assignment doesn't
         * fire the 'change' event we listen to otherwise).
         */
        function syncAllBannerParents() {
            _jeBannerGroups.forEach(function(group) {
                if (!group.parentCheckbox) return;
                _jeSyncBannerParent(group);
            });
        }

        function _jeSyncBannerParent(group) {
            var off = !group.parentCheckbox.checked;
            group.banners.forEach(function(b) {
                b.classList.toggle('je-banner-parent-off', off);
                if (off) b.classList.remove('je-banner-open');
            });
            group.trigger.classList.toggle('je-banner-parent-off', off);
            if (off) group.trigger.setAttribute('aria-expanded', 'false');
        }

        (function wireCollapsibleBanners() {
            var banners = document.querySelectorAll('.je-info-banner-inline, .je-info-banner-inline-center');
            if (!banners.length) return;

            function findAnchor(banner) {
                // Explicit overrides on the banner itself:
                //   data-banner-anchor="legend"       → force fieldset legend
                //   data-banner-anchor="#elementId"   → force arbitrary element
                // Used for banners that live inside one setting's description
                // wrapper but are semantically about the whole fieldset (e.g.
                // "How to Use Bookmarks:" under bookmarksUseCustomTabs).
                var override = banner.getAttribute('data-banner-anchor');
                if (override === 'legend') {
                    var fsOverride = banner.closest('fieldset');
                    if (fsOverride) {
                        var legendOverride = fsOverride.querySelector('legend.sectionTitle');
                        if (legendOverride) return legendOverride;
                    }
                } else if (override && override.charAt(0) === '#') {
                    var el = document.querySelector(override);
                    if (el) return el;
                }

                var descWrapper = banner.closest('.je-setting-description[data-desc-for]');
                if (descWrapper) {
                    var targetId = descWrapper.getAttribute('data-desc-for');
                    var target = document.getElementById(targetId);
                    if (target) {
                        var container = target.closest('.checkboxContainer, .inputContainer');
                        if (container) return container;
                    }
                }
                var fieldset = banner.closest('fieldset');
                if (fieldset) {
                    var legend = fieldset.querySelector('legend.sectionTitle');
                    if (legend) return legend;
                }
                return null;
            }

            // Find the parent checkbox whose "checked" state gates this banner
            // (auto-detect via nearest .je-setting-description[data-desc-for="X"]
            // where #X is a checkbox). Explicit opt-out: data-banner-no-gate="true"
            // on the banner disables the gating for that specific banner.
            function findParentCheckbox(banner) {
                if (banner.getAttribute('data-banner-no-gate') === 'true') return null;
                var descWrapper = banner.closest('.je-setting-description[data-desc-for]');
                if (!descWrapper) return null;
                var targetId = descWrapper.getAttribute('data-desc-for');
                var target = document.getElementById(targetId);
                if (target && target.type === 'checkbox') return target;
                return null;
            }

            // Group banners by anchor; also capture the shared parent checkbox
            // (we assume all banners under one anchor share the same gate —
            // currently true because they live in the same .je-setting-description).
            var anchorMap = new Map();
            banners.forEach(function(banner, idx) {
                banner.classList.add('je-banner-managed');
                if (!banner.id) banner.id = 'je-banner-' + idx + '-' + Math.random().toString(36).slice(2, 8);
                var anchor = findAnchor(banner);
                if (!anchor) {
                    // Future contributors adding a banner outside a fieldset / outside
                    // any .je-setting-description[data-desc-for] will end up here —
                    // the banner gets `je-banner-managed` (so CSS hides it when
                    // descriptions-off) but no trigger icon. Without a log, the
                    // banner would just disappear when the admin toggles
                    // descriptions off with no way to get it back.
                    console.warn('[JE] banner has no anchor — collapse trigger will not be wired:', banner.id || banner);
                    return;
                }
                if (!anchorMap.has(anchor)) {
                    anchorMap.set(anchor, { banners: [], parentCheckbox: findParentCheckbox(banner) });
                }
                anchorMap.get(anchor).banners.push(banner);
            });

            anchorMap.forEach(function(data, anchor) {
                if (anchor.dataset.jeBannerWired === '1') return;
                anchor.dataset.jeBannerWired = '1';

                var trigger = document.createElement('button');
                trigger.type = 'button';
                trigger.className = 'je-banner-trigger';
                trigger.setAttribute('aria-expanded', 'false');
                var labelText = data.banners.length > 1 ? 'Show ' + data.banners.length + ' info panels' : 'Show info';
                trigger.setAttribute('aria-label', labelText);
                trigger.title = labelText;
                var icon = document.createElement('i');
                icon.className = 'material-icons';
                icon.setAttribute('aria-hidden', 'true');
                icon.textContent = 'info';
                trigger.appendChild(icon);
                anchor.appendChild(trigger);

                var group = { banners: data.banners, trigger: trigger, parentCheckbox: data.parentCheckbox };
                _jeBannerGroups.push(group);

                trigger.addEventListener('click', function(e) {
                    e.preventDefault();
                    e.stopPropagation();
                    var nextOpen = trigger.getAttribute('aria-expanded') !== 'true';
                    trigger.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
                    data.banners.forEach(function(b) {
                        b.classList.toggle('je-banner-open', nextOpen);
                    });
                });

                // Gate on the parent checkbox: when unchecked, hide banners
                // and surface the trigger icon (same UX as descriptions-off
                // mode). Initial sync runs here; syncAllBannerParents() is
                // also called from updateAllDependencies so loadConfig's
                // programmatic .checked assignments pick up correctly.
                if (data.parentCheckbox) {
                    _jeSyncBannerParent(group);
                    data.parentCheckbox.addEventListener('change', function() {
                        _jeSyncBannerParent(group);
                    });
                }
            });

            // Outside-click closes every open banner. Clicks inside an open
            // banner (e.g. code copy button, links) don't close it.
            document.addEventListener('click', function(e) {
                if (!e.target) return;
                if (e.target.closest('.je-banner-trigger, .je-banner-managed')) return;
                document.querySelectorAll('.je-banner-trigger[aria-expanded="true"]').forEach(function(t) {
                    t.setAttribute('aria-expanded', 'false');
                });
                document.querySelectorAll('.je-banner-managed.je-banner-open').forEach(function(b) {
                    b.classList.remove('je-banner-open');
                });
            });
        })();

        // Custom Plugin Links functionality
        const testCustomPluginLinksBtn = document.getElementById('testCustomPluginLinksBtn');
        const customPluginLinksTextarea = document.getElementById('customPluginLinks');

        if (testCustomPluginLinksBtn) {
            testCustomPluginLinksBtn.addEventListener('click', async () => {
                const linksText = customPluginLinksTextarea.value.trim();
                if (!linksText) {
                    Dashboard.alert({
                        title: 'No Links',
                        message: 'Please add some custom plugin links first.'
                    });
                    return;
                }

                // Parse and validate the links
                const lines = linksText.split('\n');
                const validLinks = [];
                const invalidLines = [];

                lines.forEach((line, index) => {
                    const trimmedLine = line.trim();
                    if (!trimmedLine) return;

                    const parts = trimmedLine.split('|').map(part => part.trim());
                    if (parts.length >= 2 && parts[0] && parts[1]) {
                        validLinks.push({ name: parts[0], icon: parts[1] });
                    } else {
                        invalidLines.push(`Line ${index + 1}: "${trimmedLine}"`);
                    }
                });

                if (invalidLines.length > 0) {
                    Dashboard.alert({
                        title: 'Invalid Format',
                        message: `The following lines have invalid format:\n\n${invalidLines.join('\n')}\n\nPlease use the format: Configuration Page Name | icon_name`
                    });
                    return;
                }

                if (validLinks.length === 0) {
                    Dashboard.alert({
                        title: 'No Valid Links',
                        message: 'No valid plugin links found. Please check the format.'
                    });
                    return;
                }

                // Test the links by temporarily adding them to the sidebar
                // Trigger the plugin icons script to refresh with test data
                if (window.JellyfinEnhanced && window.JellyfinEnhanced.customPlugins) {
                    // Temporarily store test data
                    window.testCustomPluginLinks = validLinks;
                    window.JellyfinEnhanced.customPlugins.refresh();
                }
            });
        }

        // click handlers to all TMDB test buttons
        document.querySelectorAll('.testTmdbBtn').forEach(btn => {
            btn.addEventListener('click', testTmdbConnection);
        });

        // Shared date formatting for the whole config page, explicit instead
        // of toLocaleString()/toLocaleDateString() so display doesn't vary by
        // the admin's browser locale. Function declarations hoist through this
        // file's single top-level IIFE, so these are callable from anywhere in
        // it regardless of where they're defined relative to the call site.
        var JE_DATE_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

        /** Formats a Date as "DD-MMM-YYYY" (e.g. "28-Aug-2026"). */
        function formatDateDMY(d) {
            var day = String(d.getDate()).padStart(2, '0');
            var month = JE_DATE_MONTHS[d.getMonth()];
            return day + '-' + month + '-' + d.getFullYear();
        }

        /** Formats a Date as "DD-MMM-YYYY, HH:MM AM/PM" (e.g. "28-Aug-2026, 12:02 AM"). */
        function formatDateTimeDMY(d) {
            var hours24 = d.getHours();
            var ampm = hours24 >= 12 ? 'PM' : 'AM';
            var hours12 = hours24 % 12 || 12;
            var minutes = String(d.getMinutes()).padStart(2, '0');
            return formatDateDMY(d) + ', ' + hours12 + ':' + minutes + ' ' + ampm;
        }

        /**
         * Fetches and displays live MDBList account/quota status. Tests
         * whatever's currently typed in the API key field (even if unsaved),
         * mirroring testTmdbConnection -- lets the admin verify a key before
         * hitting Save. Falls back to the saved key if the field is empty.
         */
        async function checkMdblistStatus() {
            const statusLine = document.getElementById('mdblistStatusLine');
            const statusIndicator = document.getElementById('mdblistStatusIndicator');
            const apiKey = (document.querySelector('#mdblistApiKey')?.value || '').trim();

            if (statusIndicator) {
                statusIndicator.textContent = 'sync';
                statusIndicator.classList.add('status-check');
                statusIndicator.style.color = 'var(--primary-accent-color, #00a4dc)';
            }
            if (statusLine) statusLine.textContent = 'Checking...';

            try {
                const url = ApiClient.getUrl('/JellyfinEnhanced/mdblist-ratings/account-status', apiKey ? { apiKey: apiKey } : {});
                const status = await ApiClient.ajax({ type: 'GET', url: url, dataType: 'json' });

                if (statusIndicator) {
                    statusIndicator.textContent = 'check_circle';
                    statusIndicator.style.color = '#52b54b';
                }
                if (statusLine) {
                    var remaining = (status && status.RateLimitRemaining != null) ? status.RateLimitRemaining : '?';
                    var limit = (status && status.RateLimit != null) ? status.RateLimit : '?';
                    var plan = (status && status.Plan) ? status.Plan : 'Free';
                    var resetSeconds = (status && status.RateLimitResetUnixSeconds) ? status.RateLimitResetUnixSeconds : 0;
                    var resetDate = new Date(resetSeconds * 1000);
                    var resetText = (isFinite(resetDate.getTime()) && resetSeconds > 0) ? formatDateTimeDMY(resetDate) : 'unknown';
                    statusLine.textContent = remaining + ' / ' + limit + ' requests remaining today (' + plan + ' plan) · resets ' + resetText;
                }
            } catch (e) {
                if (statusIndicator) {
                    statusIndicator.textContent = 'error';
                    statusIndicator.style.color = '#dc3545';
                }
                if (statusLine) {
                    statusLine.textContent = (e && e.status === 503)
                        ? 'Enter an API key to check status.'
                        : (e && e.status === 502)
                            ? 'Could not reach MDBList - key may be invalid.'
                            : 'Could not check MDBList account status.';
                }
            } finally {
                if (statusIndicator) statusIndicator.classList.remove('status-check');
            }
        }

        document.getElementById('checkMdblistStatusBtn')?.addEventListener('click', checkMdblistStatus);

        // Copy button handler for HTML code snippets
        document.querySelectorAll('.je-copy-html-btn').forEach(function(btn) {
            btn.addEventListener('click', function(e) {
                e.preventDefault();
                e.stopPropagation();

                const htmlCode = this.getAttribute('data-copy-text');
                const btnText = this.querySelector('.copy-btn-text');

                // Try clipboard API first
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(htmlCode).then(function() {
                        btnText.textContent = 'Copied!';
                        btn.style.color = '#4CAF50';
                        setTimeout(function() {
                            btnText.textContent = 'Copy';
                            btn.style.color = '';
                        }, 2000);
                    }).catch(function(err) {
                        console.error('Clipboard API failed: ', err);
                        fallbackCopy(htmlCode, btn, btnText);
                    });
                } else {
                    // Fallback for older browsers
                    fallbackCopy(htmlCode, btn, btnText);
                }
            });
        });

        // Fallback copy method
        function fallbackCopy(text, btn, btnText) {
            const textarea = document.createElement('textarea');
            textarea.value = text;
            textarea.style.position = 'fixed';
            textarea.style.opacity = '0';
            document.body.appendChild(textarea);
            textarea.select();
            try {
                document.execCommand('copy');
                btnText.textContent = 'Copied!';
                btn.style.color = '#4CAF50';
                setTimeout(function() {
                    btnText.textContent = 'Copy';
                    btn.style.color = '';
                }, 2000);
            } catch (err) {
                console.error('Fallback copy failed: ', err);
                alert('Failed to copy to clipboard');
            }
            document.body.removeChild(textarea);
        }
