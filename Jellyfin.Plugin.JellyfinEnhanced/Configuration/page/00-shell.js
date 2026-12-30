// Page setup, theme, the tab bar, section quick-nav and jumping to a setting.
// Part of the configuration page script: see Configuration/page/README.md.

            const pluginId = 'f69e946a-4b3c-4e9a-8f0a-8d7c1b2c4d9b';
            // Our dialogs instead of Jellyfin's: alert/confirm go through JEAdmin, everything else on Dashboard passes through.
            const Dashboard = JEAdmin.dashboardShim(window.Dashboard);

            JEAdmin.mount(document);
            // Icon on every setting the usage report sends; the list is read from the server's own reporting code.
            // One retry: right after a reload the first call can fail before the session is ready, which used to leave the page without icons.
            const loadAnalytics = (retry) => ApiClient.ajax({ type: 'GET', url: ApiClient.getUrl('/JellyfinEnhanced/usage/fields'), dataType: 'json' })
                .then((names) => JEAdmin.markAnalytics(names))
                .catch(() => { if (retry) setTimeout(() => loadAnalytics(false), 2000); });
            loadAnalytics(true);

            const page = document.querySelector('#JellyfinEnhancedPage');
            const form = document.querySelector('#JellyfinEnhancedForm');

            // Point every CDN-backed image on this page at the local plugin CDN route.
            // Images carry a data-je-cdn="<source>/<path>" attribute instead of a hardcoded
            // external src, so the browser never contacts an external CDN. jeCdnUrl is
            // defined in the head <script> above and is base-path-safe.
            try {
                document.querySelectorAll('img[data-je-cdn]').forEach((img) => {
                    img.src = jeCdnUrl(img.getAttribute('data-je-cdn'));
                });
            } catch (e) {
                console.warn('[JE] Failed to rewrite CDN image sources', e);
            }

            // Theme detector: Jellyfin's themes hard-swap theme.css (no CSS
            // variable contract) so we infer dark vs. light from the computed
            // background-color of <html>. Dark themes return something like
            // rgb(16,16,16) (sum ~48); the Light theme returns rgb(242,242,242)
            // (sum 726). Threshold at 450 bins every shipped theme correctly.
            // We also re-run on `load` in case the theme sheet hadn't applied
            // by the time our initial check ran, and once more after ~600 ms
            // to catch late Jellyfin theme swaps during dashboard navigation.
            function _jeDetectTheme() {
                if (!page) return;
                // Wrap the read in try/catch — during SPA detach getComputedStyle
                // can throw InvalidAccessError. If anything goes wrong we fall
                // back to dark (matches the plugin's previous default) so the
                // rest of the IIFE's listener wiring isn't aborted by a throw
                // from this purely cosmetic detector.
                try {
                    var bg = getComputedStyle(document.documentElement).backgroundColor;
                    var m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
                    if (!m) {
                        // Named colors (`black`), `transparent`, or `initial`: can't
                        // tell light vs. dark reliably. Log once so a future broken
                        // theme is diagnosable rather than silently dark.
                        console.warn('[JE] theme detector: document background is unparseable (' + bg + '); defaulting to dark');
                        page.classList.remove('je-light-theme');
                        page.classList.add('je-dark-theme');
                        return;
                    }
                    var sum = (+m[1]) + (+m[2]) + (+m[3]);
                    var isLight = sum > 450;
                    page.classList.toggle('je-light-theme', isLight);
                    page.classList.toggle('je-dark-theme',  !isLight);
                } catch (e) {
                    console.warn('[JE] theme detection failed, defaulting to dark:', e);
                    page.classList.remove('je-light-theme');
                    page.classList.add('je-dark-theme');
                }
            }
            // Dialogs, the history and the phone menu need a solid colour, but themes often give their menu a translucent
            // one: lay it over the page's background. Not every theme names its accent as Jellyfin does either.
            // A phone's menu is not docked, and themes may leave it Jellyfin's grey: there the page's own colour (--jea-page), a little lighter, is the panel.
            function _jeFollowTheme() {
                _jeDetectTheme();
                try {
                    const root = getComputedStyle(document.documentElement);
                    const own = root.getPropertyValue('--primary-accent-color').trim();
                    const accent = ['--accentColor', '--jf-palette-primary-main'].find((name) => root.getPropertyValue(name).trim());
                    if (!own && accent) page.style.setProperty('--primary-accent-color', 'var(' + accent + ')');
                    else page.style.removeProperty('--primary-accent-color');

                    const rgba = (color) => { const n = (color.match(/^rgba?\(([^)]+)\)/) || ['', ''])[1].split(/[ ,/]+/).map(Number); return n.length >= 3 && n.every(Number.isFinite) ? n : null; };
                    const colourOf = (selector) => { const el = document.querySelector(selector); return el && rgba(getComputedStyle(el).backgroundColor); };
                    const layOver = (over, under) => {
                        const alpha = over[3] === undefined ? 1 : over[3];
                        return [0, 1, 2].map((i) => Math.round(over[i] * alpha + under[i] * (1 - alpha)));
                    };
                    // Only when the text stays readable on it.
                    const setSolid = (name, solid) => {
                        const sum = solid[0] + solid[1] + solid[2];
                        if (page.classList.contains('je-light-theme') ? sum > 600 : sum < 240) page.style.setProperty(name, 'rgb(' + solid.join(', ') + ')');
                    };
                    const under = rgba(root.backgroundColor);
                    page.style.removeProperty('--jea-panel');
                    page.style.removeProperty('--jea-page');
                    if (!under || under[3] === 0) return;
                    const tint = colourOf('.backgroundContainer');
                    const ground = tint ? layOver(tint, under) : under.slice(0, 3);
                    setSolid('--jea-page', ground);
                    const over = colourOf('.MuiDrawer-paperAnchorDockedLeft');
                    if (over && over[3] !== 0) setSolid('--jea-panel', layOver(over, under));
                    else setSolid('--jea-panel', layOver([255, 255, 255, 0.05], ground));
                } catch (e) {
                    console.warn('[JE] could not read the theme colours:', e);
                }
            }

            // Where Jellyfin's fixed app bar ends and how tall this page's own header is: what sticks goes below them.
            function _jeFollowBars() {
                if (!page || !page.isConnected || page.classList.contains('hide')) return;
                let bottom = 0;
                document.querySelectorAll('.skinHeader, .MuiAppBar-root').forEach((bar) => {
                    const box = bar.getBoundingClientRect();
                    if (/fixed|sticky/.test(getComputedStyle(bar).position) && box.height > 0 && box.top <= 0) bottom = Math.max(bottom, Math.round(box.bottom));
                });
                const header = page.querySelector('.je-sticky-header');
                page.style.setProperty('--jea-bar', bottom + 'px');
                if (!header) return;
                const box = header.getBoundingClientRect();
                page.style.setProperty('--jea-head', Math.round(box.height) + 'px');
                // From the header to Jellyfin's menu on one side and the window's edge on the other.
                const menu = Array.from(document.querySelectorAll('.MuiDrawer-paper')).map((el) => el.getBoundingClientRect())
                    .find((el) => el.width > 0 && el.left <= 0 && el.right > 0 && el.right <= box.left + 1);
                page.style.setProperty('--jea-edge-left', Math.max(0, box.left - (menu ? menu.right : 0)) + 'px');
                page.style.setProperty('--jea-edge-right', Math.max(0, document.documentElement.clientWidth - box.right) + 'px');
            }
            window.addEventListener('resize', _jeFollowBars);
            page.addEventListener('pageshow', () => { _jeFollowTheme(); _jeFollowBars(); });

            // Next frame, before it paints (the page's first frame already has
            // the right theme classes): reading the computed background here, in
            // the middle of the page's insertion, forced an extra style pass.
            requestAnimationFrame(() => { _jeFollowTheme(); _jeFollowBars(); });
            window.addEventListener('load', _jeFollowTheme);
            setTimeout(() => { _jeFollowTheme(); _jeFollowBars(); }, 600);
            const resetAllUserSettingsBtn = document.querySelector('#resetAllUserSettingsBtn');

            const shortcutGrid = document.getElementById('shortcut-grid');
            const shortcutErrorComment = document.getElementById('shortcut-error-comment');

            const testJellyseerrBtn = document.getElementById('testJellyseerrBtn');
            const jellyseerrStatusIndicator = document.getElementById('jellyseerrStatusIndicator');

            const tmdbStatusIndicator = document.getElementById('tmdbStatusIndicator');

            let shortcutOverrides = [];

            const tabs = document.querySelectorAll('.jellyfin-tab-button');
            const tabContents = document.querySelectorAll('.jellyfin-tab-content');

            // Drag-to-scroll on the tab bar so mouse users can pan the tab strip
            // the same way touch users do on mobile (the overflow-x auto strip
            // has no visible scrollbar). Threshold at 5 px before we consider it
            // a drag, so a normal click through to a tab still registers.
            (function wireTabBarDrag() {
                const bar = document.querySelector('.je-tab-bar');
                if (!bar) return;
                let isDown = false;
                let startX = 0;
                let startScroll = 0;
                let dragged = false;

                // Edge fade: signals there are more tabs to scroll to, since the strip's scrollbar is hidden.
                function updateScrollFade() {
                    const maxScroll = bar.scrollWidth - bar.clientWidth;
                    bar.classList.toggle('je-scroll-fade-left', bar.scrollLeft > 1);
                    bar.classList.toggle('je-scroll-fade-right', bar.scrollLeft < maxScroll - 1);
                }
                bar.addEventListener('scroll', updateScrollFade, { passive: true });
                window.addEventListener('resize', updateScrollFade);
                // First check in the next frame, before it paints: run here, in
                // the middle of jellyfin-web inserting the page, it forced a full
                // layout of the whole settings page (~0.5 s on first open) that
                // the page's first paint then does anyway.
                requestAnimationFrame(updateScrollFade);
                setTimeout(updateScrollFade, 300); // re-verify after late-loading fonts/icons can change scrollWidth

                bar.addEventListener('mousedown', (e) => {
                    if (e.button !== 0) return;
                    isDown = true;
                    dragged = false;
                    startX = e.pageX;
                    startScroll = bar.scrollLeft;
                });
                bar.addEventListener('mousemove', (e) => {
                    if (!isDown) return;
                    const dx = e.pageX - startX;
                    if (!dragged && Math.abs(dx) > 5) {
                        dragged = true;
                        bar.classList.add('je-dragging');
                    }
                    if (dragged) {
                        bar.scrollLeft = startScroll - dx;
                        e.preventDefault();
                    }
                });
                const end = () => {
                    if (!isDown) return;
                    isDown = false;
                    // Keep `dragged` set briefly so the synthesized click that
                    // follows a drag-end can be suppressed by the capture-phase
                    // click listener below. Cleared on next mousedown.
                    bar.classList.remove('je-dragging');
                };
                bar.addEventListener('mouseup', end);
                bar.addEventListener('mouseleave', end);

                // Capture-phase click listener cancels the click that mouseup
                // would otherwise fire on the tab button at the cursor's final
                // position — prevents accidental tab activation at drag-end.
                bar.addEventListener('click', (e) => {
                    if (dragged) {
                        e.preventDefault();
                        e.stopPropagation();
                        dragged = false;
                    }
                }, true);
            })();

            // Docs iframe URL — kept in JS rather than hardcoded in the
            // <iframe src> attribute so we can lazy-load on first Docs
            // activation (saves the GitHub Pages fetch for admins who
            // never open this tab).
            const DOCS_URL = 'https://n00bcodr.github.io/Jellyfin-Enhanced/';

            // Per-tab scroll memory. When the admin switches tabs we save the
            // current scrollY under the outgoing tab's id, and when they come
            // back to a tab we restore whatever they were reading. Defaults to
            // scroll-to-top on first visit to a tab so the Overview / long
            // sections always start at the tab's own header.
            const _jeTabScroll = Object.create(null);
            let _jePrevTabId = null;
            function _jeGetScrollTop() {
                return window.scrollY
                    || document.documentElement.scrollTop
                    || document.body.scrollTop
                    || 0;
            }
            function _jeSetScrollTop(y) {
                try { window.scrollTo({ top: y, behavior: 'instant' }); }
                catch (e) {
                    // Old Safari missing behavior:'instant' or iframe contexts.
                    window.scrollTo(0, y);
                }
            }

            function activateTab(tabId) {
                // Media Tags keeps its own sections in `tab` (jeSection names the outer tab), so the two must not share the key.
                // An address already naming Media Tags keeps its tab/group (they are read once the tab mounts).
                var _jeAtMediaTags = new URLSearchParams((location.hash.split('?')[1] || '')).get('jeSection') === 'media-tags';
                if (!(tabId === 'media-tags' && _jeAtMediaTags)) JEAdmin.setHash('tab', tabId === 'media-tags' ? null : tabId);
                JEAdmin.setHash('jeSection', tabId === 'media-tags' ? tabId : null);
                if (_jePrevTabId && _jePrevTabId !== tabId) {
                    _jeTabScroll[_jePrevTabId] = _jeGetScrollTop();
                }
                tabs.forEach(t => {
                    const isActive = t.dataset.tab === tabId;
                    if (isActive) {
                        t.classList.add('active');
                        // Override with the live accent color — CSS fallback covers initial render
                        t.style.color = 'var(--primary-accent-color, #fff)';
                        t.style.borderBottomColor = 'var(--primary-accent-color, #fff)';
                    } else {
                        t.classList.remove('active');
                        t.style.color = '';
                        t.style.borderBottomColor = '';
                    }
                });
                tabContents.forEach(content => {
                    const isActive = content.id === tabId;
                    content.classList.toggle('active', isActive);
                });
                // Restore (or reset) the scroll position after the new tab's
                // content is in the DOM. rAF waits for the layout pass so the
                // saved scrollY actually addresses the right document height.
                // NOTE: load-bearing for the service-status card deep-link at
                // renderServiceStatusDashboard (scrollTo handler uses a
                // double-rAF to run after this restore). If this rAF goes
                // away or gains an extra frame, update that handler to match.
                const saved = _jeTabScroll[tabId];
                requestAnimationFrame(() => _jeSetScrollTop(saved || 0));
                _jePrevTabId = tabId;
                // The Media Tags tab draws itself the first time it opens, and reloads its settings when it opens again.
                if (page) page.classList.toggle('je-mt-active', tabId === JE_MT_TAB);
                if (tabId === JE_MT_TAB) jeMountMediaTags();
                // Lazy-load the Docs iframe the first time the user opens
                // the Docs tab. Using `about:blank` as the initial src
                // prevents the GitHub Pages fetch for admins who never
                // click into it. We set the real src once and never
                // reset it, so subsequent tab switches re-reveal the
                // already-loaded page (keeps the admin's scroll position
                // and any in-page nav state).
                if (tabId === 'docs') {
                    try {
                        var f = document.getElementById('docsFrame');
                        if (f && (!f.src || f.src === 'about:blank' || /about:blank/.test(f.src))) {
                            // Set up a load-timeout fallback before assigning src so
                            // a silently-blank iframe (DNS/CSP/X-Frame-Options/CDN
                            // outage) becomes a visible "couldn't load — open in
                            // new tab" message instead of an empty gray box.
                            var loaded = false;
                            f.addEventListener('load', function onLoad() {
                                loaded = true;
                                f.removeEventListener('load', onLoad);
                            });
                            setTimeout(function() {
                                if (loaded) return;
                                var parent = f.parentNode;
                                if (!parent) return;
                                var fb = document.createElement('div');
                                fb.className = 'je-docs-fallback';
                                fb.style.cssText = 'padding: 24px; text-align: center; font-size: 0.95em;';
                                var msg = document.createElement('div');
                                msg.textContent = "Couldn't load the embedded documentation. Open it in a new tab instead:";
                                msg.style.marginBottom = '12px';
                                var link = document.createElement('a');
                                link.href = DOCS_URL;
                                link.target = '_blank';
                                link.rel = 'noopener';
                                link.textContent = DOCS_URL;
                                link.style.color = 'var(--primary-accent-color, #00a4dc)';
                                fb.appendChild(msg);
                                fb.appendChild(link);
                                parent.replaceChild(fb, f);
                            }, 8000);
                            f.src = DOCS_URL;
                        }
                    } catch (e) {
                        console.warn('[JE] docs iframe lazy-load failed:', e);
                    }
                }
            }

            tabs.forEach(tab => {
                tab.addEventListener('click', () => {
                    const tabId = tab.dataset.tab;
                    activateTab(tabId);
                    // Store active tab in sessionStorage to persist across refreshes
                    try {
                        sessionStorage.setItem('jellyfinEnhancedActiveTab', tabId);
                    } catch (e) {
                        // Ignore if sessionStorage is not available
                    }
                });
            });

            // In-tab section quick-nav: a pill row built from each tab's own <legend> text, for tabs with many fieldsets.
            (function buildSectionNavs() {
                const MIN_SECTIONS = 4;
                tabContents.forEach(tabContent => {
                    const fieldsets = Array.from(tabContent.querySelectorAll(':scope > fieldset'))
                        .filter(fs => fs.querySelector(':scope > legend.sectionTitle'));
                    if (fieldsets.length < MIN_SECTIONS) return;

                    const nav = document.createElement('div');
                    nav.className = 'je-section-nav';
                    fieldsets.forEach((fieldset, i) => {
                        const legend = fieldset.querySelector(':scope > legend.sectionTitle');
                        const clone = legend.cloneNode(true);
                        clone.querySelectorAll('i.material-icons, img').forEach(el => el.remove());
                        const label = clone.textContent.trim();
                        if (!label) return;
                        if (!fieldset.id) fieldset.id = tabContent.id + '-section-' + i;

                        const chip = document.createElement('button');
                        chip.type = 'button';
                        chip.className = 'je-section-nav-chip';
                        chip.textContent = label;
                        chip.addEventListener('click', () => {
                            jeScrollFieldsetIntoView(fieldset);
                            fieldset.classList.add('je-jump-flash-nav');
                            setTimeout(() => fieldset.classList.remove('je-jump-flash-nav'), 3000);
                        });
                        nav.appendChild(chip);
                    });
                    if (nav.children.length < 2) return;

                    // Land after the tab's own intro banner when present, otherwise at the top.
                    const intro = tabContent.querySelector(':scope > .je-info-banner');
                    if (intro) {
                        intro.insertAdjacentElement('afterend', nav);
                    } else {
                        tabContent.insertBefore(nav, tabContent.firstChild);
                    }
                });
            })();

            /** Scrolls a fieldset's top just below .je-sticky-header (sticky title/search/tab bar). */
            function jeScrollFieldsetIntoView(fieldset) {
                const headerEl = document.querySelector('.je-sticky-header');
                // Desktop: the header is pinned below Jellyfin's app bar. On phones it scrolls away.
                const pinned = headerEl && getComputedStyle(headerEl).position === 'sticky' ? parseFloat(getComputedStyle(headerEl).top) || 0 : 0;
                const offset = pinned + (headerEl ? headerEl.offsetHeight : 0) + 12;
                const targetY = window.scrollY + fieldset.getBoundingClientRect().top - offset;
                window.scrollTo({ top: Math.max(0, targetY), behavior: 'smooth' });
            }

            /** Flash the rounded card wrapping a control, not the bare control itself. */
            function jeResolveFlashTarget(rawEl) {
                const listed = rawEl && rawEl.closest('fieldset.jea-listed:not(.jea-focus)');
                if (listed) return listed.parentElement.querySelector(':scope > .je-locked-list') || listed;
                return (rawEl && rawEl.tagName !== 'FIELDSET')
                    ? (rawEl.closest('.checkboxContainer, .inputContainer, .selectContainer') || rawEl)
                    : rawEl;
            }

            function jeFlashElement(el) {
                el.classList.add('je-jump-flash');
                setTimeout(() => el.classList.remove('je-jump-flash'), 3000);
            }

            /** Switches to tabId, scrolls to selector, and flashes it plus every element in extraSelectors. */
            function jeJumpToTab(tabId, selector, extraSelectors) {
                const tabBtn = document.querySelector('.jellyfin-tab-button[data-tab="' + tabId + '"]');
                if (tabBtn) tabBtn.click();
                if (!selector) return;
                // Double rAF: lands after activateTab's own scroll-memory restore.
                requestAnimationFrame(() => {
                    requestAnimationFrame(() => {
                        // Open any collapsed expander hiding a target so it can be scrolled to and flashed.
                        const openAncestors = (el) => {
                            for (let d = el && el.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
                        };
                        const rawTarget = document.querySelector(selector);
                        openAncestors(rawTarget);
                        const target = jeResolveFlashTarget(rawTarget);
                        if (target) {
                            if (target.tagName === 'FIELDSET' || target.classList.contains('je-locked-list')) {
                                jeScrollFieldsetIntoView(target);
                            } else {
                                target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            }
                            jeFlashElement(target);
                        } else {
                            console.warn('[JE] jeJumpToTab: target not found:', selector);
                        }
                        (extraSelectors || []).forEach((extraSelector) => {
                            if (extraSelector === selector) return;
                            const rawExtra = document.querySelector(extraSelector);
                            openAncestors(rawExtra);
                            const extraTarget = jeResolveFlashTarget(rawExtra);
                            if (extraTarget && extraTarget !== target) jeFlashElement(extraTarget);
                        });
                    });
                });
            }

            // Cross-tab "jump to X" links inside banners, delegated so future ones need no extra wiring.
            form.addEventListener('click', (e) => {
                const link = e.target.closest('.je-jump-link');
                if (!link) return;
                e.preventDefault();
                jeJumpToTab(link.dataset.jumpTab, link.dataset.jumpTarget);
            });
