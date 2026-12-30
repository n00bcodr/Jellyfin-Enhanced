// Header behaviour and which settings depend on which.
// Part of the configuration page script: see Configuration/page/README.md.

        // Live-update the Requests Page requirements banner AND the dependency
        // gates as the admin types into Seerr fields or adds/edits/removes/
        // toggles *arr instances. Without this, the *arr UI Links / Tags Sync
        // gate banners would stay up until the next form save + reload even
        // though hasAnyArrService() is already true.
        (function wireRequestsBannerReactive() {
            var formEl = document.getElementById('JellyfinEnhancedForm');
            if (!formEl) {
                console.error('[JE] #JellyfinEnhancedForm missing — reactive dep updates disabled');
                return;
            }
            function relevant(target) {
                if (!target) return false;
                if (target.id === 'jellyseerrUrls' || target.id === 'JellyseerrApiKey') return true;
                if (!target.classList) return false;
                return target.classList.contains('arr-instance-url')
                    || target.classList.contains('arr-instance-apikey')
                    || target.classList.contains('arr-instance-enabled');
            }
            function refresh() {
                try {
                    updateRequestsRequirementsBanner();
                    debouncedUpdateDeps();
                } catch (err) {
                    // Observer + listener callbacks must never throw — a throw
                    // here would leave gate banners frozen in their last state
                    // and keep firing on every subsequent mutation.
                    console.error('[JE] dep refresh failed', err);
                }
            }
            // `input` covers all relevant cases: per-keystroke for text/api-key
            // fields, and bubbled-from-checkbox for `.arr-instance-enabled`
            // clicks/keyboard toggles. We deliberately skip a parallel `change`
            // listener — native checkboxes fire BOTH events per toggle, which
            // would double-fire refresh() (debouncedUpdateDeps collapses it,
            // but the synchronous updateRequestsRequirementsBanner pass would
            // run twice).
            formEl.addEventListener('input', function(e) {
                if (relevant(e.target)) refresh();
            });
            // Instance add/remove happens via button clicks that mutate
            // #sonarrInstancesList / #radarrInstancesList. Observe both so the
            // banner updates immediately on remove (no input event fires).
            ['sonarrInstancesList', 'radarrInstancesList'].forEach(function(id) {
                var root = document.getElementById(id);
                if (!root) return;
                new MutationObserver(refresh).observe(root, { childList: true, subtree: true });
            });
        })();

        // Apply the blurred background to .je-sticky-header only when the
        // surrounding scroll container has actually scrolled — at scrollTop=0
        // the header stays transparent so it doesn't cover the Jellyfin top
        // bar / user avatar. We don't know ahead of time which element
        // actually scrolls (Jellyfin's layout has several candidates: the
        // page view wrapper, body, and window — and Jellyfin's `.scrollY`
        // utility class decorates some non-scrolling nodes), so we attach
        // scroll listeners to every reasonable candidate (matching ancestor
        // + window) and read whichever reports a non-zero scroll position.
        // This IIFE runs once at script parse; the listeners persist across
        // SPA navigation since Jellyfin keeps the config page DOM alive.
        (function wireStickyHeaderScroll() {
            var header = document.querySelector('.je-sticky-header');
            if (!header) return;
            // Collect all overflow-y:auto|scroll ancestors as scroll-candidate
            // nodes. We don't trust scrollHeight>clientHeight at bind time
            // (async content hasn't landed yet); we don't pick just the
            // first match (Jellyfin's .scrollY utility flags decorative
            // containers that don't actually scroll). Listening on all
            // matches plus window means whichever actually scrolls drives
            // the class toggle.
            function findScrollCandidates(el) {
                var nodes = [];
                var node = el && el.parentNode;
                while (node && node !== document.body && node.nodeType === 1) {
                    var oy = getComputedStyle(node).overflowY;
                    if (oy === 'auto' || oy === 'scroll') nodes.push(node);
                    node = node.parentNode;
                }
                return nodes;
            }
            // Filled in the first frame (below): getComputedStyle on every
            // ancestor here, in the middle of the page's insertion, forced a
            // style pass over the whole page.
            var candidates = [];
            var ticking = false;
            function currentScrollTop() {
                var winTop = window.pageYOffset || document.documentElement.scrollTop || document.body.scrollTop || 0;
                var contTop = 0;
                for (var i = 0; i < candidates.length; i++) {
                    var n = candidates[i];
                    // Skip detached nodes: their scrollTop freezes at the last
                    // value, which would incorrectly pin `.je-is-scrolled` on
                    // after the live scroller returns to top.
                    if (!n.isConnected) continue;
                    var t = n.scrollTop || 0;
                    if (t > contTop) contTop = t;
                }
                return winTop > contTop ? winTop : contTop;
            }
            function read() {
                try {
                    header.classList.toggle('je-is-scrolled', currentScrollTop() > 4);
                } catch (e) {
                    console.warn('[JE] sticky-header read failed:', e);
                } finally {
                    // Guarantees the rAF pipeline doesn't wedge on `ticking` if read() throws.
                    ticking = false;
                }
            }
            function onScroll() {
                if (ticking) return;
                ticking = true;
                requestAnimationFrame(read);
            }
            // Always listen on window (document-scrolling layouts) and on
            // each overflow-declared ancestor (mid-tree scrollers).
            window.addEventListener('scroll', onScroll, { passive: true });
            // The ancestors and the first read in the next frame, before it
            // paints (so the header's first frame is already right): reading
            // scrollTop here forced a full layout of the settings page (~0.5 s
            // on first open) that its first paint then does anyway.
            requestAnimationFrame(function() {
                candidates = findScrollCandidates(header);
                if (candidates.length === 0) {
                    console.warn('[JE] sticky-header: no overflow:auto|scroll ancestors found; relying on window scroll only.');
                }
                candidates.forEach(function(n) {
                    n.addEventListener('scroll', onScroll, { passive: true });
                });
                read();
            });
        })();

        // ================================
        // SETTING DEPENDENCY SYSTEM
        // ================================

        /**
         * Checks whether a TMDB API key is configured in either input field.
         * @returns {boolean} True if a non-empty TMDB key exists
         */
        function hasTmdbKey() {
            return document.querySelector('#TMDB_API_KEY').value.trim().length > 0
                || document.querySelector('#jellyseerr_TMDB_API_KEY').value.trim().length > 0;
        }

        /**
         * Elsewhere and the poster provider icons can use either a TMDB key or
         * the Seerr integration (Seerr exposes the same watch-provider data).
         * @returns {boolean} True if a TMDB key or a fully configured Seerr exists
         */
        function hasTmdbOrSeerr() {
            return hasTmdbKey() || hasJellyseerrConfigured();
        }

        function isMetadataIconsEnabled() {
            var el = document.getElementById('metadataIconsEnabled');
            return !!(el && el.checked);
        }

        /**
         * Returns true iff at least one configured Seerr URL parses as an
         * http(s) URL. A non-empty textarea full of garbage like "seerr.local"
         * (no scheme) used to evaluate truthy here, so the dependency banner
         * would hide and Seerr feature toggles would unlock — features that
         * could never actually work.          */
        function hasAtLeastOneValidSeerrUrl(value) {
            if (!value) return false;
            const lines = String(value).split('\n').map(s => s.trim()).filter(Boolean);
            for (const line of lines) {
                try {
                    const u = new URL(line);
                    if (u.protocol === 'http:' || u.protocol === 'https:') {
                        return true;
                    }
                } catch (_) {
                    // not a valid URL — try next line
                }
            }
            return false;
        }

        /**
         * Checks whether Jellyseerr is enabled with both a URL and API key configured.
         * @returns {boolean} True if Jellyseerr is fully configured
         */
        function hasJellyseerrConfigured() {
            return document.querySelector('#jellyseerrEnabled').checked
                && hasAtLeastOneValidSeerrUrl(document.querySelector('#jellyseerrUrls').value)
                && document.querySelector('#JellyseerrApiKey').value.trim().length > 0;
        }

        /**
         * Checks whether at least one ENABLED arr service (Sonarr or Radarr) has a URL and API key.
         * Disabled instances are skipped — they're stored config but the fan-out callers
         * (controller endpoints, scheduled tag sync) skip them, so gating dependent
         * features behind a disabled-only set would be misleading.
         * @returns {boolean} True if any enabled arr service is fully configured
         */
        function hasAnyArrService() {
            var cards = document.querySelectorAll('#sonarrInstancesList .arr-instance-card, #radarrInstancesList .arr-instance-card');
            for (var i = 0; i < cards.length; i++) {
                var url = cards[i].querySelector('.arr-instance-url');
                var key = cards[i].querySelector('.arr-instance-apikey');
                var enabled = cards[i].querySelector('.arr-instance-enabled');
                // Treat missing checkbox as enabled (defensive — every card should have one)
                if (enabled && !enabled.checked) continue;
                if (url && url.value.trim() && key && key.value.trim()) return true;
            }
            return false;
        }

        // Setup fieldsets that hold the connection inputs are tagged with
        // `data-dep-setup` directly in the HTML — `updateSectionDep` walks
        // every fieldset and gates only the ones WITHOUT that marker, so
        // admins can always edit Sonarr/Radarr/Bazarr/Seerr setup boxes
        // regardless of what else is configured.
        var SECTION_DEPS = [
            {
                tabSelector: '#seerr',
                checkFn: hasJellyseerrConfigured,
                bannerIcon: 'link_off',
                bannerTitle: 'Connect Seerr to use these settings',
                bannerHint: 'In Seerr Connection Setup, turn on "Enable Seerr integration", then enter a Seerr URL and API key.',
                lockHint: 'Needs Seerr',
                lockedList: 'Available once Seerr is connected',
                bannerId: 'dep-banner-jellyseerr'
            },
            {
                tabSelector: '#arr',
                checkFn: hasAnyArrService,
                bannerIcon: 'link_off',
                bannerTitle: 'Enable a *arr service to configure',
                bannerHint: 'Add a URL and API key to a Sonarr or Radarr instance to use these features.',
                lockHint: 'Needs a *arr service',
                bannerId: 'dep-banner-arr'
            }
        ];

        var INDIVIDUAL_DEPS = [
            { id: 'elsewhereEnabled',         checkFn: hasTmdbOrSeerr, hint: 'Add a TMDB API Key or enable Seerr to use', icon: 'key' },
            { id: 'ElsewhereUseSeerrRegion',  checkFn: hasJellyseerrConfigured, hint: 'Enable Seerr to use', icon: 'link' },
            { id: 'ElsewhereSeasonProviders', checkFn: hasTmdbKey, hint: 'Add a TMDB API Key to enable', icon: 'key' },
            { id: 'showReviews',              checkFn: hasTmdbKey, hint: 'Add a TMDB API Key to enable', icon: 'key' },
            { id: 'showReleaseDate',          checkFn: hasTmdbKey, hint: 'Add a TMDB API Key to enable', icon: 'key' },
            { id: 'showElsewhereOnJellyseerr', checkFn: hasTmdbOrSeerr, hint: 'Add a TMDB API Key or enable Seerr to use', icon: 'key' },
            { id: 'autoMovieRequestEnabled',   checkFn: hasTmdbKey, hint: 'Add a TMDB API Key to enable', icon: 'key' },
            { id: 'autoSkipIntro',                 checkFn: function() { return hasIntroSkipper !== false || hasTheIntroDb !== false; }, hint: 'Install Intro Skipper or TheIntroDB plugin to enable', icon: 'extension' },
            { id: 'autoSkipOutro',                 checkFn: function() { return hasIntroSkipper !== false || hasTheIntroDb !== false; }, hint: 'Install Intro Skipper or TheIntroDB plugin to enable', icon: 'extension' },
            { id: 'autoSkipRecap',                 checkFn: function() { return hasIntroSkipper !== false || hasTheIntroDb !== false; }, hint: 'Install Intro Skipper or TheIntroDB plugin to enable', icon: 'extension' },
            { id: 'autoSkipPreview',                 checkFn: function() { return hasIntroSkipper !== false || hasTheIntroDb !== false; }, hint: 'Install Intro Skipper or TheIntroDB plugin to enable', icon: 'extension' },
            { id: 'autoSkipCommercial',                 checkFn: function() { return hasIntroSkipper !== false || hasTheIntroDb !== false; }, hint: 'Install Intro Skipper or TheIntroDB plugin to enable', icon: 'extension' },
            { id: 'bookmarksUsePluginPages',       checkFn: function() { return hasPluginPages !== false; }, hint: 'Install Plugin Pages plugin to enable', icon: 'extension' },
            { id: 'hiddenContentUsePluginPages',   checkFn: function() { return hasPluginPages !== false; }, hint: 'Install Plugin Pages plugin to enable', icon: 'extension' },
            { id: 'downloadsUsePluginPages',       checkFn: function() { return hasPluginPages !== false; }, hint: 'Install Plugin Pages plugin to enable', icon: 'extension' },
            { id: 'calendarUsePluginPages',        checkFn: function() { return hasPluginPages !== false; }, hint: 'Install Plugin Pages plugin to enable', icon: 'extension' },
            { id: 'recommendationsUsePluginPages', checkFn: function() { return hasPluginPages !== false; }, hint: 'Install Plugin Pages plugin to enable', icon: 'extension' },
            { id: 'activityFeedUsePluginPages',    checkFn: function() { return hasPluginPages !== false; }, hint: 'Install Plugin Pages plugin to enable', icon: 'extension' },
            { id: 'leavingSoonPageUsePluginPages',    checkFn: function() { return hasPluginPages !== false; }, hint: 'Install Plugin Pages plugin to enable', icon: 'extension' },
            { id: 'catchUpUsePluginPages',           checkFn: function() { return hasPluginPages !== false; }, hint: 'Install Plugin Pages plugin to enable', icon: 'extension' },
            { id: 'bookmarksUseCustomTabs',        checkFn: function() { return hasCustomTabs !== false; }, hint: 'Install Custom Tabs plugin to enable', icon: 'extension' },
            { id: 'hiddenContentUseCustomTabs',    checkFn: function() { return hasCustomTabs !== false; }, hint: 'Install Custom Tabs plugin to enable', icon: 'extension' },
            { id: 'downloadsUseCustomTabs',        checkFn: function() { return hasCustomTabs !== false; }, hint: 'Install Custom Tabs plugin to enable', icon: 'extension' },
            { id: 'calendarUseCustomTabs',         checkFn: function() { return hasCustomTabs !== false; }, hint: 'Install Custom Tabs plugin to enable', icon: 'extension' },
            { id: 'recommendationsUseCustomTabs',  checkFn: function() { return hasCustomTabs !== false; }, hint: 'Install Custom Tabs plugin to enable', icon: 'extension' },
            { id: 'activityFeedUseCustomTabs',     checkFn: function() { return hasCustomTabs !== false; }, hint: 'Install Custom Tabs plugin to enable', icon: 'extension' },
            { id: 'leavingSoonPageUseCustomTabs',     checkFn: function() { return hasCustomTabs !== false; }, hint: 'Install Custom Tabs plugin to enable', icon: 'extension' },
            { id: 'catchUpUseCustomTabs',          checkFn: function() { return hasCustomTabs !== false; }, hint: 'Install Custom Tabs plugin to enable', icon: 'extension' },
            { id: 'showLetterboxdLinkAsText', checkFn: function() { return !isMetadataIconsEnabled(); }, hint: 'Forced to icon mode while Metadata Icons (Druidblack) is enabled', icon: 'block' },
            { id: 'showArrLinksAsText',       checkFn: function() { return !isMetadataIconsEnabled(); }, hint: 'Forced to icon mode while Metadata Icons (Druidblack) is enabled', icon: 'block' }
        ];

        // Informational only (unlike INDIVIDUAL_DEPS) — Native Tab is more
        // reliable than Custom Tabs on Jellyfin 12, but Custom Tabs still works.
        var CUSTOM_TABS_V12_HINTS = [
            { customId: 'bookmarksUseCustomTabs',       nativeId: 'bookmarksUseNativeTab',       bannerId: 'je-v12-hint-bookmarks' },
            { customId: 'hiddenContentUseCustomTabs',   nativeId: 'hiddenContentUseNativeTab',   bannerId: 'je-v12-hint-hiddenContent' },
            { customId: 'downloadsUseCustomTabs',       nativeId: 'downloadsUseNativeTab',       bannerId: 'je-v12-hint-downloads' },
            { customId: 'calendarUseCustomTabs',        nativeId: 'calendarUseNativeTab',        bannerId: 'je-v12-hint-calendar' },
            { customId: 'recommendationsUseCustomTabs', nativeId: 'recommendationsUseNativeTab', bannerId: 'je-v12-hint-recommendations' },
            { customId: 'activityFeedUseCustomTabs',    nativeId: 'activityFeedUseNativeTab',     bannerId: 'je-v12-hint-activityFeed' },
            { customId: 'leavingSoonPageUseCustomTabs',  nativeId: 'leavingSoonPageUseNativeTab',  bannerId: 'je-v12-hint-leavingSoonPage' },
            { customId: 'catchUpUseCustomTabs',         nativeId: 'catchUpUseNativeTab',         bannerId: 'je-v12-hint-catchUp' }
        ];

        /**
         * Shows the `je-note-banner` under a `*UseCustomTabs` checkbox
         * when it's checked and its Native Tab counterpart isn't.
         * @param {Object} dep - Entry from CUSTOM_TABS_V12_HINTS
         */
        function updateCustomTabsV12Hint(dep) {
            var checkbox = document.getElementById(dep.customId);
            var banner = document.getElementById(dep.bannerId);
            if (!checkbox || !banner) return;
            var nativeCheckbox = document.getElementById(dep.nativeId);
            var shouldWarn = checkbox.checked && !(nativeCheckbox && nativeCheckbox.checked);
            banner.style.display = shouldWarn ? '' : 'none';
        }

        /**
         * Shows the warning under "Exclude search items already in library"
         * only while that checkbox is checked.
         */
        function updateSearchExcludeLibraryWarning() {
            var checkbox = document.getElementById('jellyseerrSearchExcludeLibraryItems');
            var banner = document.getElementById('je-search-exclude-library-warning');
            if (!checkbox || !banner) return;
            banner.style.display = checkbox.checked ? '' : 'none';
        }

        var elsewhereIconCheckSeq = 0;
        var elsewhereIconCheckTimer = null;
        var elsewhereIconLastChecked = null;
        // null until the branding status is known, so the first check can't flash a
        // warning for a URL an uploaded icon already replaces.
        var elsewhereIconUploaded = null;

        /**
         * Records whether an Elsewhere icon is uploaded (the URL setting is then unused)
         * and re-checks the URL warning when that changes.
         * @param {Object} config - The branding upload slot config.
         * @param {boolean} uploaded - Whether the slot now holds an image.
         */
        function setElsewhereIconUploaded(config, uploaded) {
            if (!config || config.fileName !== 'elsewhere-icon.png' || elsewhereIconUploaded === uploaded) return;
            elsewhereIconUploaded = uploaded;
            elsewhereIconLastChecked = null;
            scheduleElsewhereIconWarning();
        }

        /**
         * Test-loads the Elsewhere Custom Branding Icon URL in the admin's browser
         * (the same way viewers' browsers load it) and shows a warning under the
         * field when it can't be loaded, e.g. because a server file path was entered.
         */
        function updateElsewhereIconWarning() {
            var input = document.getElementById('ElsewhereCustomBrandingImageUrl');
            var banner = document.getElementById('je-elsewhere-icon-warning');
            if (!input || !banner) return;
            var url = (input.value || '').trim();
            if (elsewhereIconUploaded === null) return;
            // An uploaded icon replaces the URL, and with Elsewhere off or no message
            // the icon isn't shown, so none of those cases needs a warning.
            var enabledBox = document.getElementById('elsewhereEnabled');
            var messageInput = document.getElementById('ElsewhereCustomBrandingText');
            var noMessage = messageInput && !(messageInput.value || '').trim();
            var key = (elsewhereIconUploaded || (enabledBox && !enabledBox.checked) || noMessage) ? '' : url;
            // Unrelated dependency updates call this too; don't re-fetch or flicker.
            if (key === elsewhereIconLastChecked) return;
            elsewhereIconLastChecked = key;
            var seq = ++elsewhereIconCheckSeq;
            if (!key) {
                banner.style.display = 'none';
                banner.textContent = '';
                return;
            }
            var looksLikeFilePath = /^(file:|[a-z]:[\\/]|\\\\)/i.test(url)
                || /^\/(config|data|mnt|media|usr|home|srv|opt|var|volume\d*|share)\//i.test(url);
            var img = new Image();
            img.onload = function() {
                if (seq !== elsewhereIconCheckSeq) return;
                banner.style.display = 'none';
            };
            img.onerror = function() {
                if (seq !== elsewhereIconCheckSeq) return;
                var strong = document.createElement('strong');
                strong.textContent = 'This icon can\'t be loaded. ';
                banner.textContent = '';
                banner.appendChild(strong);
                banner.appendChild(document.createTextNode(
                    (looksLikeFilePath ? 'It looks like a file path on the server. ' : '')
                    + 'Viewers\' browsers load the icon over the web, so it has to be an address a browser can open, such as https://example.com/logo.png, or a path Jellyfin serves, such as /web/favicons/touchicon.png. Files elsewhere on the server can\'t be used; upload the image below instead.'));
                banner.style.display = '';
            };
            img.src = resolveElsewhereIconUrl(url);
        }

        /**
         * Resolves root-relative paths to Jellyfin's own routes (/web/…,
         * /JellyfinEnhanced/…) through ApiClient so they work under a base path,
         * exactly as the client does. Keep in step with resolveBrandingIconUrl in
         * js/elsewhere/elsewhere.js.
         * @param {string} url - The trimmed Custom Branding Icon URL.
         * @returns {string} The URL a viewer's browser would load.
         */
        function resolveElsewhereIconUrl(url) {
            if (/^\/(web|JellyfinEnhanced)\//i.test(url) && window.ApiClient && typeof ApiClient.getUrl === 'function') {
                try { return ApiClient.getUrl(url); } catch (e) { return url; }
            }
            return url;
        }

        /**
         * Debounced wrapper so typing in the icon URL field doesn't fire a request per key.
         */
        function scheduleElsewhereIconWarning() {
            clearTimeout(elsewhereIconCheckTimer);
            elsewhereIconCheckTimer = setTimeout(updateElsewhereIconWarning, 400);
        }

        /**
         * Adds a dependency tag to an element's comma-separated data-dep-disabled attribute.
         * @param {HTMLElement} el - The element to tag
         * @param {string} tag - The dependency tag to add
         */
        function addDepTag(el, tag) {
            var existing = (el.getAttribute('data-dep-disabled') || '').split(',').filter(Boolean);
            if (existing.indexOf(tag) === -1) existing.push(tag);
            el.setAttribute('data-dep-disabled', existing.join(','));
        }

        /**
         * Removes a dependency tag from an element; returns true if all tags are cleared.
         * @param {HTMLElement} el - The element to update
         * @param {string} tag - The dependency tag to remove
         * @returns {boolean} True if no dependency tags remain on the element
         */
        function removeDepTag(el, tag) {
            var existing = (el.getAttribute('data-dep-disabled') || '').split(',').filter(Boolean);
            var filtered = existing.filter(function(t) { return t !== tag; });
            if (filtered.length) {
                el.setAttribute('data-dep-disabled', filtered.join(','));
                return false;
            }
            el.removeAttribute('data-dep-disabled');
            return true;
        }

        /**
         * Creates an orange warning banner DOM element for a missing section dependency.
         * @param {Object} dep - Dependency rule with bannerIcon, bannerTitle, and bannerHint
         * @returns {HTMLElement} The constructed banner element
         */
        function createDepBanner(dep) {
            var banner = document.createElement('div');
            banner.id = dep.bannerId;
            banner.className = 'je-dep-banner';
            var icon = document.createElement('i');
            icon.className = 'material-icons je-dep-banner-icon';
            icon.textContent = dep.bannerIcon;
            var textDiv = document.createElement('div');
            textDiv.className = 'je-dep-banner-text';
            var strong = document.createElement('strong');
            strong.textContent = dep.bannerTitle;
            var br = document.createElement('br');
            var span = document.createElement('span');
            span.className = 'je-dep-banner-hint';
            span.textContent = dep.bannerHint;
            textDiv.appendChild(strong);
            textDiv.appendChild(br);
            textDiv.appendChild(span);
            banner.appendChild(icon);
            banner.appendChild(textDiv);
            return banner;
        }

        /**
         * Lists the locked cards by name in one card, in their place. The cards stay in the
         * page: search and the sidebar still show them.
         * @param {Object} dep - Section dependency rule with lockedList
         * @param {HTMLElement} tab - The tab holding the cards
         * @param {HTMLElement[]} cards - The cards the rule locks
         * @param {boolean} isMet - Whether the dependency is met
         */
        function updateLockedList(dep, tab, cards, isMet) {
            cards.forEach(function(card) { card.classList.toggle('jea-listed', !isMet); });
            var list = tab.querySelector(':scope > .je-locked-list');
            if (isMet || !cards.length) {
                if (list) list.remove();
                return;
            }
            if (list) return;
            var icon = function(name) {
                var el = document.createElement('i');
                el.className = 'material-icons';
                el.setAttribute('aria-hidden', 'true');
                el.textContent = name;
                return el;
            };
            list = document.createElement('div');
            list.className = 'je-locked-list je-fieldset-wide';
            var title = document.createElement('div');
            title.className = 'je-locked-list-title';
            title.appendChild(icon('lock'));
            title.appendChild(document.createTextNode(dep.lockedList));
            list.appendChild(title);
            var names = document.createElement('ul');
            cards.forEach(function(card) {
                var item = document.createElement('li');
                var own = card.querySelector(':scope > legend .je-legend-icon');
                item.appendChild(icon(own ? own.textContent : 'tune'));
                item.appendChild(document.createTextNode(JEAdmin.sectionTitle(card)));
                names.appendChild(item);
            });
            list.appendChild(names);
            tab.insertBefore(list, cards[0]);
        }

        /**
         * Evaluates one section-level dependency rule, showing/hiding banners and disabling inputs.
         * @param {Object} dep - Section dependency rule with checkFn, tabSelector, and banner config
         */
        function updateSectionDep(dep) {
            var isMet = dep.checkFn();
            var tab = document.querySelector(dep.tabSelector);
            if (!tab) return;
            // Setup cards (Sonarr/Radarr/Bazarr/Shoko config, Seerr connection) stay editable: they carry data-dep-setup in the HTML.
            var targets = Array.prototype.filter.call(tab.querySelectorAll(':scope > fieldset'), function(f) { return !f.hasAttribute('data-dep-setup'); });

            // One banner for the whole tab instead of one per card; unavailable cards collapse to their title.
            var tabBannerId = dep.bannerId + '-tab';
            var banner = document.getElementById(tabBannerId);
            if (!isMet) {
                if (!banner) {
                    banner = createDepBanner(dep);
                    banner.id = tabBannerId;
                    var intro = tab.querySelector(':scope > .je-info-banner');
                    if (intro) { intro.after(banner); } else { tab.prepend(banner); }
                }
                banner.classList.remove('je-hidden');
                banner.classList.add('je-dep-banner');
            } else if (banner) {
                banner.classList.add('je-hidden');
            }

            if (dep.lockedList) updateLockedList(dep, tab, targets, isMet);

            targets.forEach(function(fieldset) {
                fieldset.classList.toggle('jea-locked', !isMet);
                var legend = fieldset.querySelector(':scope > legend');
                if (legend) {
                    if (!isMet) { legend.setAttribute('data-lock', dep.lockHint || 'Not set up'); } else { legend.removeAttribute('data-lock'); }
                }
                if (!isMet) {
                    fieldset.querySelectorAll('input, select, textarea, button').forEach(function(el) {
                        el.disabled = true;
                        addDepTag(el, dep.bannerId);
                    });
                } else {
                    fieldset.querySelectorAll('[data-dep-disabled]').forEach(function(el) {
                        var allClear = removeDepTag(el, dep.bannerId);
                        if (allClear && typeof el.disabled !== 'undefined' && el.tagName !== 'LABEL' && el.tagName !== 'DIV') {
                            el.disabled = false;
                        }
                    });
                }
            });
        }

        /**
         * Evaluates one individual setting dependency, disabling checkbox and showing hint when unmet.
         * @param {Object} dep - Individual dependency rule with id, checkFn, hint, and icon
         */
        function updateIndividualDep(dep) {
            var checkbox = document.getElementById(dep.id);
            if (!checkbox) return;
            var label = checkbox.closest('label');
            if (!label) return;
            var isMet = dep.checkFn();
            var tag = 'ind-' + dep.id;

            if (!isMet) {
                checkbox.disabled = true;
                addDepTag(checkbox, tag);
                label.style.opacity = '0.5';
                label.style.cursor = 'not-allowed';
                label.title = dep.hint;
                addDepTag(label, tag);
                var span = label.querySelector('span');
                if (span && !label.querySelector('.dep-required-icon')) {
                    var icon = document.createElement('i');
                    icon.className = 'material-icons dep-required-icon';
                    icon.textContent = dep.icon || 'key';
                    icon.style.cssText = 'font-size: 16px; vertical-align: middle; margin-left: 8px; color: #ff9800;';
                    icon.title = dep.hint;
                    span.appendChild(icon);
                }
                if (span && !label.querySelector('.dep-hint-text')) {
                    var hintEl = document.createElement('span');
                    hintEl.className = 'dep-hint-text';
                    hintEl.textContent = dep.hint;
                    span.appendChild(hintEl);
                }
            } else {
                var allClear = removeDepTag(checkbox, tag);
                if (allClear) checkbox.disabled = false;
                var labelClear = removeDepTag(label, tag);
                if (labelClear) {
                    label.style.opacity = '';
                    label.style.cursor = '';
                    label.title = '';
                }
                var reqIcon = label.querySelector('.dep-required-icon');
                if (reqIcon) reqIcon.remove();
                var hintText = label.querySelector('.dep-hint-text');
                if (hintText) hintText.remove();
            }
        }

        var PARENT_DEPS = [
            { parent: 'elsewhereEnabled', label: 'Enable Elsewhere', children: ['DEFAULT_PROVIDERS', 'IGNORE_PROVIDERS', 'ElsewhereUseSeerrRegion', 'ElsewhereSeasonProviders', 'ElsewhereCustomBrandingText', 'ElsewhereCustomBrandingImageUrl', 'showReviews'] },
            { parent: 'doesTheDogDieEnabled', label: 'Show Content Warnings', children: ['doesTheDogDieApiKey'] },
            { parent: 'mdblistRatingsEnabled', label: 'Enable MDBList Ratings', children: ['mdblistApiKey', 'mdblistRatingsShowOnItemDetails', 'mdblistRatingsFetchEnabled', 'mdblistFetchReserve', 'mdblistRatingsAutoSyncEnabled', 'mdblistCommunityRatingSource', 'mdblistCommunityRatingFallbackSource', 'mdblistCriticRatingSource', 'mdblistCriticRatingFallbackSource', 'mdblistRatingsOverwriteExisting', 'mdblistRatingsShowPercentSymbol', 'mdblistRatingsScale', 'mdblistRatingsScaleOnPosters'] },
            { parent: 'showReviews', anyOf: ['showReviews', 'showUserReviews', 'showAnilistReviews'], label: 'Show TMDB Reviews" / "Enable User Written Reviews" / "Show AniList Reviews', children: ['reviewsExpandedByDefault'] },
            { parent: 'reviewTranslationEnabled', label: 'Enable Review Translation', children: ['reviewTranslationUrl', 'reviewTranslationApiKey'] },
            { parent: 'showUserReviews', label: 'Enable User Reviews', children: ['hideReviewsFromHiddenUsers', 'hideReviewsFromDisabledUsers', 'mirrorReviewRatingsToJellyfin', 'showUserRatingDash', 'showUserRatingOnPosters'] },
            { parent: 'randomButtonEnabled', label: 'Enable Random Button', children: ['randomUnwatchedOnly', 'randomIncludeMovies', 'randomIncludeShows', 'randomScopeCurrentContainer'] },
            { parent: 'showWatchProgress', label: 'Show watch progress', children: ['watchProgressDefaultMode', 'watchProgressTimeFormat'] },
            { parent: 'useIcons', label: 'Use Icons', children: ['iconStyle'] },
            { parent: 'letterboxdEnabled', label: 'Enable Letterboxd', children: ['showLetterboxdLinkAsText'] },
            { parent: 'enableCustomSplashScreen', label: 'Enable Custom Splash Screen', children: ['splashScreenImageUrl'] },
            { parent: 'jellyseerrShowSearchResults', label: 'Show Seerr Results in Search', children: ['showCollectionsInSearch'] },
            { parent: 'jellyseerrShowReportButton', label: 'Show Report Issue button', children: ['jellyseerrShowIssueIndicator'] },
            { parent: 'jellyseerrShowDetailPageLink', label: 'Show Seerr link on item detail pages', children: ['jellyseerrShowDetailPageLinkAsText'] },
            { parent: 'downloadsPageEnabled', label: 'Enable Requests Page', children: ['showDownloadsInRequests', 'downloadsPageShowIssues', 'downloadsShowHistory', 'downloadsUsePluginPages', 'downloadsUseNativeTab', 'downloadsUseCustomTabs', 'downloadsTabBadgeEnabled', 'downloadsStatusBadgeEnabled', 'downloadsPagePollingEnabled'] },
            { parent: 'downloadsTabBadgeEnabled', label: 'Show Pending Count on the Requests Tab', children: ['downloadsTabBadgeAccent'] },
            { parent: 'downloadsStatusBadgeEnabled', label: 'Show Request Updates on the Requests Tab', children: ['downloadsStatusBadgeAccent'] },
            { parent: 'showDownloadsInRequests', label: 'Show Downloads in Requests Page', children: ['downloadsFilterByUserRequests'] },
            { parent: 'downloadsShowHistory', label: 'Show Download History Section', children: ['downloadsHistoryAdminOnly'] },
            { parent: 'arrLinksEnabled', label: 'Enable *arr Links', children: ['showArrLinksAsText', 'arrLinksShowStatusSingle'] },
            { parent: 'arrSearchEnabled', label: 'Enable Search in the item menu', children: ['arrSearchManageEnabled', 'arrStatusArtworkProgressEnabled', 'arrArrivalEnabled'] },
            { parent: 'arrTagsSyncEnabled', label: 'Enable *arr Tags Sync', children: ['arrTagsPrefix', 'arrTagsClearOldTags', 'arrTagsShowAsLinks', 'arrTagsSyncFilter'] },
            { parent: 'arrTagsShowAsLinks', label: 'Show synced tags as links', children: ['arrTagsLinksFilter', 'arrTagsLinksHideFilter'] },
            { parent: 'audioLanguageTagSyncEnabled', label: 'Enable Audio Language Tags Sync', children: ['audioLanguageTagPrefix', 'audioLanguageTagShowAsLinks'] },
            { parent: 'calendarPageEnabled', label: 'Enable Calendar Page', children: ['calendarUsePluginPages', 'calendarUseNativeTab', 'calendarUseCustomTabs', 'calendarFirstDayOfWeek', 'calendarTimeFormat', 'calendarHighlightFavorites', 'calendarHighlightWatchedSeries', 'calendarFilterByLibraryAccess', 'calendarShowOnlyRequested', 'calendarForceOnlyRequested'] },
            { parent: 'recommendationsPageEnabled', label: 'Enable Recommendations Page', children: ['recommendationsUseNativeTab', 'recommendationsUsePluginPages', 'recommendationsUseCustomTabs', 'recommendationsAutoCreateCustomTab'] },
            { parent: 'activityFeedEnabled', label: 'Enable Activity Feed', children: ['activityFeedShowWatched', 'activityFeedShowFavorited', 'activityFeedShowReviewed', 'activityFeedOwnOnlyForNonAdmins', 'activityFeedShowActiveStreams', 'activityFeedUseNativeTab', 'activityFeedUsePluginPages', 'activityFeedUseCustomTabs', 'activityFeedAutoCreateCustomTab'] },
            { parent: 'leavingSoonPageEnabled', label: 'Enable the Leaving Soon page', children: ['leavingSoonPageUseNativeTab', 'leavingSoonPageUsePluginPages', 'leavingSoonPageUseCustomTabs', 'leavingSoonPageAutoCreateCustomTab'] },
            { parent: 'catchUpEnabled', label: 'Enable Catch Up', children: ['catchUpLogEnabled', 'catchUpUseNativeTab', 'catchUpUsePluginPages', 'catchUpUseCustomTabs', 'catchUpAutoCreateCustomTab'] },
            { parent: 'autoMovieRequestEnabled', label: 'Enable Automatic Movie Requests', children: ['autoMovieRequestTriggerOnStart', 'autoMovieRequestTriggerOnMinutesWatched', 'autoMovieRequestMinutesWatched', 'autoMovieRequestCheckReleaseDate', 'autoMovieRequestQualityMode', 'autoMovieRequestFallbackOn4k', 'autoMovieRequestSkipIf4k'] },
            { parent: 'autoSeasonRequestEnabled', label: 'Enable Automatic Season Requests', children: ['autoSeasonRequestRequireAllWatched', 'autoSeasonRequestThresholdValue'] },
            { parent: 'preventWatchlistReAddition', label: 'Prevent re-adding removed items', children: ['watchlistMemoryRetentionDays'] },
            { parent: 'triggerSeerrScanOnItemAdded', label: 'Trigger Seerr scan on item added', children: ['seerrScanDebounceSeconds'] },
            { parent: 'bookmarksEnabled', label: 'Enable Bookmarks', children: ['bookmarksUsePluginPages', 'bookmarksUseNativeTab', 'bookmarksUseCustomTabs'] },
            { parent: 'hiddenContentEnabled', label: 'Enable Hidden Content', children: ['hiddenContentUsePluginPages', 'hiddenContentUseNativeTab', 'hiddenContentUseCustomTabs'] },
            { parent: 'spoilerBlurEnabled', label: 'Enable Spoiler Guard', children: ['spoilerBlurIntensity', 'spoilerBlurArtwork', 'spoilerStripSeriesOverview', 'spoilerStripOverview', 'spoilerOverviewPlaceholder', 'spoilerStripTags', 'spoilerStripChapters', 'spoilerStripTaglines', 'spoilerStripRatings', 'spoilerStripPremiereDate', 'spoilerReplaceTitle', 'spoilerStripCast', 'spoilerAutoEnableOnFirstPlay', 'spoilerAutoEnableOnSeerrRequest', 'spoilerAutoEnableOnLibraryAdd', 'spoilerAutoEnableSeries', 'spoilerAutoEnableMovies', 'spoilerBlurStrictRefresh', 'spoilerKeepMoviePosters', 'spoilerKeepSeasonPosters', 'spoilerKeepEpisodeThumbnails', 'spoilerBlurTrickplay', 'spoilerAdvancedMode'] },
            { parent: 'spoilerStripCast',     label: 'Hide cast on unwatched episodes', children: ['spoilerStripCastMode'] },
            { parent: 'spoilerAdvancedMode',  label: 'Enable advanced per-category reveals', children: ['spoilerNextEpisodeStripTitle', 'spoilerNextEpisodeStripOverview', 'spoilerNextEpisodeStripRatings', 'spoilerNextEpisodeStripImage', 'spoilerCurrentSeasonStripTitle', 'spoilerCurrentSeasonStripOverview', 'spoilerCurrentSeasonStripRatings'] }
        ];

        /**
         * Evaluates one parent-child dependency, disabling children when the parent is unchecked.
         * @param {Object} dep - Parent dependency rule with parent id, label, and children ids
         */
        // Hide (not just dim) a dependent setting and its description while its parent is off. Search mode shows them again via CSS.
        function jeaSetDepHidden(container, childId, hide) {
            container.classList.toggle('jea-dep-hidden', hide);
            var d = document.querySelector('.je-setting-description[data-desc-for="' + childId + '"]');
            if (d) d.classList.toggle('jea-dep-hidden', hide);
        }

        function updateParentDep(dep) {
            var parent = document.getElementById(dep.parent);
            if (!parent) return;
            var isEnabled = (dep.anyOf || [dep.parent]).some(function(id) {
                var el = document.getElementById(id);
                return !!(el && el.checked);
            });
            var tag = 'parent-' + dep.parent;
            var hintClass = 'parent-hint-' + dep.parent;

            dep.children.forEach(function(childId) {
                var child = document.getElementById(childId);
                if (!child) return;
                var container = child.closest('.checkboxContainer, .inputContainer, .selectContainer')
                             || child.closest('label');

                if (!isEnabled) {
                    child.disabled = true;
                    addDepTag(child, tag);
                    if (container) {
                        container.style.opacity = '0.5';
                        container.style.cursor = 'not-allowed';
                        addDepTag(container, tag);
                        jeaSetDepHidden(container, childId, true);
                        // Add hint unless the dependency opted out (e.g. tag-position
                        // dropdowns, where the disabled styling next to the parent
                        // checkbox already makes the relationship obvious).
                        if (!dep.noHint && !container.querySelector('.' + hintClass)) {
                            var hint = document.createElement('div');
                            hint.className = 'dep-hint-text ' + hintClass;
                            hint.textContent = 'Enable "' + dep.label + '" to configure';
                            container.appendChild(hint);
                        }
                    }
                } else {
                    var allClear = removeDepTag(child, tag);
                    if (allClear) child.disabled = false;
                    if (container) {
                        var cc = removeDepTag(container, tag);
                        if (cc) { container.style.opacity = ''; container.style.cursor = ''; jeaSetDepHidden(container, childId, false); }
                        // Remove hint
                        var hint = container.querySelector('.' + hintClass);
                        if (hint) hint.remove();
                    }
                }
            });
        }
