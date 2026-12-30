// The Media Tags tab loader, links to this page and tab restore.
// Part of the configuration page script: see Configuration/page/README.md.

            // === Media Tags tab (#media-tags) ===
            // js/enhanced/admintags/ draws it the first time it opens (JE.adminTags.mountTab) and saves each change
            // itself, one field at a time. It sits after the form: this page's Save, unsaved-changes badge and search
            // never read its controls, and the page's own whole-configuration writes run inside JE.adminTags.holdSaves
            // (jeHoldMediaTags) so they never put an older Media Tags value back.
            // Declared with var: activateTab may run before this block (no temporal dead zone).
            var JE_MT_TAB = 'media-tags';
            /** The tab's sections (JE.adminTags.TABS): id and its name. */
            var JE_MT_SECTIONS = [
                ['overview', 'Overview'], ['layout', 'Layout defaults'],
                ['groups', 'Groups'], ['rules', 'Rules'], ['colours', 'Colours and text'],
                ['badges', 'Status badges'], ['server', 'Server']
            ];
            var _jeMtLoaded = null;
            var JE_MT_STALE = 'Jellyfin Enhanced was updated since this browser tab was opened';
            var _jeMtMounting = null;

            /** @returns {boolean} Whether the JE client bundle the tab runs on (JE.t, the layout controller, the hub's preview) is loaded. */
            function jeMediaTagsReady() {
                var je = window.JellyfinEnhanced;
                return !!(je && typeof je.t === 'function' && je.core && je.core.tagLayout && je.internals && je.internals.enhancedUi);
            }

            /**
             * Load what the tab needs, once: wait for the JE client bundle (up to 10 s), then the tab's stylesheet
             * and admin-tags.js (which loads its section modules).
             * @returns {Promise<void>}
             */
            function jeLoadMediaTags() {
                if (_jeMtLoaded) return _jeMtLoaded;
                // The tab's modules stay in memory for the life of the browser tab. Ones loaded before an update cannot
                // be replaced in place, so only a reload gets the new editor.
                var je0 = window.JellyfinEnhanced;
                if (je0 && je0.adminTags && je0.adminTags.mountTab && window.jeAdminTagsKey !== window.jeCssVersion) {
                    return Promise.reject(new Error(JE_MT_STALE));
                }
                var query = window.jeCssVersion ? { v: window.jeCssVersion } : undefined;
                var started = Date.now();
                _jeMtLoaded = new Promise(function (resolve, reject) {
                    (function wait() {
                        if (jeMediaTagsReady()) return resolve();
                        if (Date.now() - started > 10000) return reject(new Error('the Jellyfin Enhanced client has not loaded'));
                        setTimeout(wait, 150);
                    })();
                }).then(function () {
                    // The preview and editors are the settings panel's Media Tags code, a component group of its own:
                    // wait until it has run (the loader's ensure resolves once it has, and never rejects).
                    var loader = window.JellyfinEnhanced.loader;
                    return loader && typeof loader.ensure === 'function' ? loader.ensure(['settings-media-tags']) : null;
                }).then(function () {
                    var css = document.getElementById('jeTagAdminCss');
                    var styled = css ? Promise.resolve() : new Promise(function (resolve) {
                        css = document.createElement('link');
                        css.id = 'jeTagAdminCss';
                        css.rel = 'stylesheet';
                        css.href = ApiClient.getUrl('/JellyfinEnhanced/js/enhanced/admintags/admin-tags.css', query);
                        // A stylesheet that fails (or never reports) still lets the tab draw (unstyled beats empty).
                        css.onload = css.onerror = function () { resolve(); };
                        setTimeout(resolve, 3000);
                        document.head.appendChild(css);
                    });
                    var je = window.JellyfinEnhanced;
                    var scripted = je.adminTags && je.adminTags.mountTab ? Promise.resolve() : new Promise(function (resolve, reject) {
                        var sc = document.createElement('script');
                        sc.src = ApiClient.getUrl('/JellyfinEnhanced/js/enhanced/admintags/admin-tags.js', query);
                        sc.onload = function () { window.jeAdminTagsKey = window.jeCssVersion; resolve(); };
                        sc.onerror = function () { reject(new Error('could not load admin-tags.js')); };
                        document.head.appendChild(sc);
                    });
                    return Promise.all([styled, scripted]);
                });
                // Tried again the next time the tab opens.
                _jeMtLoaded.catch(function () { _jeMtLoaded = null; });
                return _jeMtLoaded;
            }

            function jeMtEsc(text) {
                return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
            }

            /**
             * The tab could not be drawn: say so in it, with Retry, or with Reload when its loaded modules are outdated.
             * @param {boolean} stale
             */
            function jeMediaTagsUnavailable(stale) {
                var root = page && page.querySelector('#' + JE_MT_TAB + ' > .je-tag-admin');
                if (!root) return;
                root.innerHTML = '<div class="je-ta-wait" role="alert">'
                    + jeMtEsc(stale ? JE_MT_STALE + '. Reload the page to see the Media Tags settings.'
                    : 'Jellyfin Enhanced has not finished loading in this browser, so the Media Tags settings cannot be shown. '
                    + 'Retry, and if this stays, check that the plugin is active and see the browser console.')
                    + ' <button type="button" class="jea-btn" data-je-mt-retry>' + jeMtEsc(stale ? 'Reload' : 'Retry') + '</button></div>';
                root.querySelector('[data-je-mt-retry]').addEventListener('click', function () {
                    if (stale) window.location.reload();
                    else jeMountMediaTags();
                }, { once: true });
            }

            /**
             * Draw the tab (first time) or reload its settings (again). Calls made while one runs share it.
             * @returns {Promise<Object|null>} The tab's context (JE.adminTags), or null when it could not be drawn.
             */
            function jeMountMediaTags() {
                if (_jeMtMounting) return _jeMtMounting;
                var tab = page && page.querySelector('#' + JE_MT_TAB);
                if (!tab) return Promise.resolve(null);
                var wait = tab.querySelector('.je-tag-admin > .je-ta-wait:not([role=alert])');
                if (wait) wait.textContent = wait.textContent;
                _jeMtMounting = jeLoadMediaTags().then(function () {
                    return window.JellyfinEnhanced.adminTags.mountTab(tab, window.jeCssVersion || '');
                }).catch(function (err) {
                    console.error('🪼 Jellyfin Enhanced: the Media Tags tab failed to load', err);
                    jeMediaTagsUnavailable(err && err.message === JE_MT_STALE);
                    return null;
                }).then(function (ctx) {
                    _jeMtMounting = null;
                    return ctx;
                });
                return _jeMtMounting;
            }

            /**
             * Open the Media Tags tab, optionally at one of its sections and a group (or anchor) there.
             * @param {?string} [section] - One of JE_MT_SECTIONS.
             * @param {?string} [group]
             * @param {boolean} [focus] - Move keyboard focus to the section (a link the administrator followed).
             * @returns {Promise<Object|null>}
             */
            function jeOpenMediaTags(section, group, focus) {
                var btn = page && page.querySelector('.jellyfin-tab-button[data-tab="' + JE_MT_TAB + '"]');
                // A click, as jeJumpToTab does: the tab, its saved choice, the sidebar label and the phone menu follow.
                if (btn && !btn.classList.contains('active')) btn.click();
                return jeMountMediaTags().then(function (ctx) {
                    var known = JE_MT_SECTIONS.some(function (x) { return x[0] === section; });
                    if (ctx && known) ctx.openTab(section, { group: group || null, focus: !!focus });
                    return ctx;
                });
            }

            // Sidebar: the tab's sections under its entry (as every other tab lists its cards); the one shown is marked.
            (function jeBuildMediaTagsTree() {
                var btn = page && page.querySelector('.jea-nav .jellyfin-tab-button[data-tab="' + JE_MT_TAB + '"]');
                if (!btn || (btn.nextElementSibling && btn.nextElementSibling.classList.contains('jea-nav-tree'))) return;
                var tree = document.createElement('div');
                tree.className = 'jea-nav-tree';
                tree.setAttribute('data-je-mt-tree', '');
                JE_MT_SECTIONS.forEach(function (sec) {
                    var a = document.createElement('a');
                    a.className = 'jea-nav-leaf';
                    a.href = '#/configurationpage?name=Jellyfin%20Enhanced&jeSection=' + JE_MT_TAB + '&tab=' + sec[0];
                    a.dataset.jeMtSection = sec[0];
                    a.textContent = sec[1];
                    tree.appendChild(a);
                });
                btn.after(tree);
                // The entry itself, clicked while the tab is already open, goes back to its Overview. Heard on the way
                // down, before the click makes the tab the active one.
                btn.parentElement.addEventListener('click', function (e) {
                    if (btn.contains(e.target) && btn.classList.contains('active')) jeOpenMediaTags('overview');
                }, true);
                JEAdmin.onDocument('je-media-tags-section', function (e) {
                    // Drawn (or drawn again): its reported settings get their analytics icon.
                    JEAdmin.markAnalytics();
                    var id = e.detail && e.detail.section;
                    tree.querySelectorAll('.jea-nav-leaf').forEach(function (a) {
                        var on = a.dataset.jeMtSection === id;
                        a.classList.toggle('on', on);
                        if (on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
                    });
                });
            })();

            // A Media Tags change that is not saved (refused, failed, changed by another administrator) marks the tab's
            // sidebar entry, so it is seen from any tab.
            JEAdmin.onDocument('je-media-tags-store', function (e) {
                var d = e.detail || {};
                var btn = page && page.querySelector('.jellyfin-tab-button[data-tab="' + JE_MT_TAB + '"]');
                if (btn) {
                    var bad = d.state === 'error' || d.state === 'conflict';
                    if (bad) btn.setAttribute('data-je-mt-state', d.state); else btn.removeAttribute('data-je-mt-state');
                    var note = btn.querySelector('.je-mt-state-text');
                    if (bad && !note) {
                        note = document.createElement('span');
                        note.className = 'je-mt-state-text je-sr-only';
                        btn.querySelector('h3').appendChild(note);
                    }
                    if (note) note.textContent = bad ? (d.state === 'conflict' ? ' (changed by someone else, not saved)' : ' (not saved)') : '';
                }
                if (d.type === 'saved' && d.values && _jeMediaTagsConfig) noteMediaTagsConfig(Object.assign({}, _jeMediaTagsConfig, d.values));
            });

            /**
             * Run one of this page's whole-configuration writes (Save, Apply to all users, the cache quick action)
             * so a Media Tags field saved meanwhile is not put back: JE.adminTags.holdSaves when the tab was opened.
             * @param {function(): Promise<*>} fn
             * @returns {Promise<*>}
             */
            function jeHoldMediaTags(fn) {
                var mt = window.JellyfinEnhanced && window.JellyfinEnhanced.adminTags;
                return mt && typeof mt.holdSaves === 'function' ? mt.holdSaves(fn) : fn();
            }

            /**
             * Open what a link to this page asks for, in place: `jeSection=media-tags` (with `tab`/`group`, one of the
             * Media Tags tab's own tabs), `jeSection=<id>` (a setting card), the old Media Tags page's `tab`/`group`,
             * or `tab=<tab>` alone (one of this page's tabs).
             * @param {URLSearchParams} params
             * @param {boolean} [focus]
             * @returns {boolean} Whether the link asked for something here.
             */
            function jeOpenLinkTarget(params, focus) {
                var name = params.get('name');
                if (name === 'JellyfinEnhancedMediaTags') { jeOpenMediaTags(params.get('tab'), params.get('group'), focus); return true; }
                var id = params.get('jeSection');
                if (id === JE_MT_TAB) { jeOpenMediaTags(params.get('tab'), params.get('group'), focus); return true; }
                if (id && Object.prototype.hasOwnProperty.call(JE_MEDIA_TAGS_SECTIONS, id)) {
                    jeOpenMediaTags(JE_MEDIA_TAGS_SECTIONS[id][0], JE_MEDIA_TAGS_SECTIONS[id][1], focus);
                    return true;
                }
                if (id && JE_SECTION_LINKS.includes(id)) {
                    var target = page.querySelector('#' + id);
                    var holder = target && target.closest('.jellyfin-tab-content');
                    if (holder) jeJumpToTab(holder.id, '#' + id);
                    return true;
                }
                var tabId = id ? null : params.get('tab');
                var tabBtn = tabId ? Array.from(page.querySelectorAll('.jellyfin-tab-button')).find(function (b) { return b.dataset.tab === tabId; }) : null;
                if (tabBtn) { tabBtn.click(); JEAdmin.openCard(params.get('card')); return true; }
                return false;
            }

            // Links to this page itself (the sidebar, the Media Tags tab's own links, What's New, the Enhanced panel's
            // pointers to the Media Tags tab) open in place: navigating would rebuild the whole page (leaving an older view
            // behind) and drop unsaved changes on its other tabs. Only while this view is the one shown.
            JEAdmin.onDocument('click', function (e) {
                if (!page || !page.isConnected || page.classList.contains('hide')) return;
                var inPage = e.target.closest && e.target.closest('[data-role="page"]');
                if (inPage && inPage !== page) return;
                if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                var a = e.target.closest && e.target.closest('a[href*="configurationpage?"]');
                if (!a || a.target === '_blank') return;
                var href = a.getAttribute('href') || '';
                var params;
                try { params = new URLSearchParams(href.slice(href.indexOf('?') + 1)); } catch (err) { return; }
                var name = params.get('name');
                if (name !== 'Jellyfin Enhanced' && name !== 'JellyfinEnhancedMediaTags') return;
                e.preventDefault();
                if (!jeOpenLinkTarget(params, true)) jeOpenMediaTags(null, null, true);
            });

            // Map legacy tab IDs (pre-redesign) to the closest new tab, so users with
            // a saved sessionStorage value from the old layout don't land on a missing tab.
            const LEGACY_TAB_MAP = {
                'enhanced': 'display',
                'jellyseerr': 'seerr',
                'arr-links': 'arr'
            };

            // Restore tab from sessionStorage on page load
            try {
                let savedTab = sessionStorage.getItem('jellyfinEnhancedActiveTab');
                if (savedTab && LEGACY_TAB_MAP[savedTab]) {
                    savedTab = LEGACY_TAB_MAP[savedTab];
                    sessionStorage.setItem('jellyfinEnhancedActiveTab', savedTab);
                }
                if (savedTab && document.getElementById(savedTab)) {
                    activateTab(savedTab);
                } else if (savedTab) {
                    // Saved tab doesn't match any current tab and isn't a legacy key —
                    // probably a tab that was later renamed or a stray value. Clear it
                    // so the user stops silently getting ignored on every page load.
                    console.info('[JE] discarding unknown saved tab: ' + savedTab);
                    sessionStorage.removeItem('jellyfinEnhancedActiveTab');
                }
            } catch (e) {
                // sessionStorage unavailable (private mode / quota / security) — skip restore.
            }

            // Deep links (#/configurationpage?name=…&jeSection=<id>; jeSection=media-tags&tab=…&group=… for the Media
            // Tags tab; &tab=<tab> alone for any tab): open the tab that holds the section and scroll to it. Only these jeSection ids are accepted. The Media Tags ids older
            // links (settings panel, bookmarks) used open the matching section of the Media Tags tab. Each address is
            // followed once: showing the page again keeps the tab the administrator moved to since.
            const JE_SECTION_LINKS = ['mdblistRatingsEnabled', 'TMDB_API_KEY'];
            const JE_MEDIA_TAGS_SECTIONS = { tagLayoutAdminDetails: ['layout'], tagScale: ['layout'], tagGap: ['layout'], tagEdgeSpacing: ['layout'], awardsTagsAdminDetails: ['groups', 'awards'], logoTagsAdminDetails: ['groups', 'logos'], customTagsAdminDetails: ['groups', 'custom'], statusTagsAdminDetails: ['badges'], tagStylesEnabled: ['colours'], tagCacheServerMode: ['server'], nativePosterTagsEnabled: ['server'] };
            JEAdmin.onDocument('je-media-tags-section', function (e) { JEAdmin.setHash('tab', e.detail.section); });
            let _jeOpenedAddress = null;
            function jeOpenRequestedSection() {
                let params;
                try { params = new URLSearchParams(window.location.hash.split('?')[1] || ''); } catch (e) { return; }
                if (window.location.hash === _jeOpenedAddress) {
                    // The same address shown again: the Media Tags tab, if it is the one open, reloads its settings.
                    if (page && page.classList.contains('je-mt-active')) jeMountMediaTags();
                    return;
                }
                _jeOpenedAddress = window.location.hash;
                jeOpenLinkTarget(params, false);
            }
            jeOpenRequestedSection();
            page.addEventListener('pageshow', jeOpenRequestedSection);
