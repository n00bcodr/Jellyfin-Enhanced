import {
    assetVersion, clientOrigin, mediaTagsModulesKey, mediaTagsSurface, publishMediaTagsModulesKey,
} from '../../../host/admin-config-host';
import { broughtIntoOldPage } from '../../../host/component-groups-host';
import { fetchPastKept } from '../../../core/past-kept';
import { escapeHtml } from '../../../core/ui/escape-html';
import type { PageModules } from './modules';
import { isAbortError } from '../domain/http';
import { createWriteScope, type WriteScope } from '../domain/write-scope';
import { asHtml, eventDetail, isTextBox, needHtml } from './dom';
import type { MediaTagsTabContext } from './types';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type MediaTagsTabDeps = Pick<PageModules, 'context' | 'displayCards'>;

/** How long after its start the page is taken to be at rest. */
const FETCH_AHEAD_MS = 1000;

export function createMediaTagsTab(m: MediaTagsTabDeps) {
    const { ApiClient, JEAdmin, lifecycle, page } = m.context;

            // === Media Tags tab (#media-tags) ===
            // js/enhanced/admintags/ draws it the first time it opens (JE.adminTags.mountTab) and saves each change
            // itself, one field at a time. It sits after the form: this page's own saves and search never read its
            // controls, and they run inside JE.adminTags.holdSaves (jeHoldMediaTags) so the two never overtake each other.
            // Declared with var: activateTab may run before this block (no temporal dead zone).
            var JE_MT_TAB = 'media-tags';
            /** The component group with the settings panel's preview and editors, which the tab draws with. */
            var JE_MT_GROUP = 'settings-media-tags';

            /** The tab's sections (JE.adminTags.TABS): id and its name. */
            var JE_MT_SECTIONS: ReadonlyArray<readonly [string, string]> = [
                ['overview', 'Overview'], ['layout', 'Layout defaults'],
                ['groups', 'Groups'], ['rules', 'Rules'], ['colours', 'Colours and text'],
                ['badges', 'Status badges'], ['server', 'Server']
            ];

            var _jeMtLoaded: Promise<unknown> | null = null;
            var JE_MT_STALE = 'Jellyfin Enhanced was updated since this browser tab was opened';

            var _jeMtMounting: Promise<MediaTagsTabContext | null> | null = null;

            /** @returns {boolean} Whether the JE client bundle the tab runs on (JE.t, the layout controller, the hub's preview) is loaded. */
            function jeMediaTagsReady() : boolean {
                var je = mediaTagsSurface();
                return !!(je && typeof je.t === 'function' && je.core && je.core.tagLayout && je.mediaTagsSettingsUi && je.mediaTagsSettingsUi.registry);
            }

            function jeAskForPanelCode() : Promise<void> | undefined {
                return mediaTagsSurface()?.loader?.ensure?.([JE_MT_GROUP]);
            }

            /**
             * Whether nothing of the settings panel's Media Tags code ran although the loader is done with it: it did not arrive
             * (the loader's ensure resolves all the same), or the server runs another build by now. Drawn without it, the tab has
             * no preview, and buttons that do nothing.
             */
            function jePanelCodeMissing() : boolean {
                const surface = mediaTagsSurface();
                const states = surface?.loader?.state?.(), ui = surface?.mediaTagsSettingsUi?.registry;
                if (!states || ui?.createTagPreview || ui?.tagPortable) return false;
                return states[JE_MT_GROUP] !== 'ready' || !!broughtIntoOldPage();
            }

            /**
             * Load what the tab needs, once: wait for the JE client bundle (up to 10 s), then the tab's stylesheet
             * and admin-tags.js (which loads its section modules).
             * @returns {Promise<void>}
             */
            function jeLoadMediaTags() : Promise<unknown> {
                if (_jeMtLoaded) return _jeMtLoaded;
                // The tab's modules stay in memory for the life of the browser tab. Ones loaded before an update cannot
                // be replaced in place, so only a reload gets the new editor.
                var je0 = mediaTagsSurface();
                if (je0 && je0.adminTags && je0.adminTags.mountTab && mediaTagsModulesKey() !== assetVersion()) {
                    return Promise.reject(new Error(JE_MT_STALE));
                }
                const version = assetVersion();
                var started = Date.now();
                _jeMtLoaded = new Promise<void>(function (resolve, reject) {
                    (function wait() {
                        if (jeMediaTagsReady()) return resolve();
                        if (Date.now() - started > 10000) return reject(new Error('the Jellyfin Enhanced client has not loaded'));
                        setTimeout(wait, 150);
                    })();
                }).then(function () {
                    // The preview and editors are the settings panel's Media Tags code, a component group of its own:
                    // wait until it has run, or was left for another time (jePanelCodeMissing).
                    return jeAskForPanelCode();
                }).then(function () {
                    /** A file's address. Again, it is one nobody has asked for: a store between here and the server may keep a wrong answer too. */
                    const address = (path: string, again: boolean): string => ApiClient.getUrl(path,
                        { ...(version && { v: version }), ...(again && { again: Date.now() }) });
                    /** The stylesheet. Without it the tab still draws (unstyled beats empty); it is asked for again with the scripts. */
                    const style = (again: boolean): Promise<void> => new Promise(function (resolve) {
                        const css = document.createElement('link');
                        css.id = 'jeTagAdminCss';
                        css.rel = 'stylesheet';
                        css.href = address('/JellyfinEnhanced/js/enhanced/admintags/admin-tags.css', again);
                        css.onload = function () { resolve(); };
                        css.onerror = function () {
                            css.remove();
                            // A proxy's own page in its place may be one that the browser has kept: past that copy, once.
                            if (again) resolve(); else fetchPastKept([css.href]).then(() => style(true)).then(resolve, () => { resolve(); });
                        };
                        setTimeout(resolve, 3000); // It may never report.
                        document.head.appendChild(css);
                    });
                    const script = (again: boolean): Promise<void> => new Promise(function (resolve, reject) {
                        const sc = document.createElement('script');
                        sc.src = address('/JellyfinEnhanced/js/enhanced/admintags/admin-tags.js', again);
                        // Refused (such a page may forbid to be run as a script), or something else came with success: such a page, or what
                        // an updated server sends for old files.
                        sc.onload = sc.onerror = function () {
                            if (mediaTagsSurface()?.adminTags?.mountTab) {
                                publishMediaTagsModulesKey(assetVersion());
                                resolve();
                            } else if (again || broughtIntoOldPage()) reject(new Error('admin-tags.js did not define the tab'));
                            else fetchPastKept([sc.src]).then(() => script(true)).then(resolve, reject);
                        };
                        document.head.appendChild(sc);
                    });
                    const styled = document.getElementById('jeTagAdminCss') ? undefined : style(false);
                    const scripted = mediaTagsSurface()?.adminTags?.mountTab ? undefined : script(false);
                    return Promise.all([styled, scripted]);
                });
                // Tried again the next time the tab opens.
                _jeMtLoaded.catch(function () { _jeMtLoaded = null; });
                return _jeMtLoaded;
            }

            /** Fetch all that the tab runs on, for whoever opens it next. What fails is asked for again then, and told then. */
            function jeFetchMediaTags(): void {
                jeLoadMediaTags().then(() => mediaTagsSurface()?.adminTags?.loadSections?.(assetVersion() || '')).catch(() => undefined);
            }

            /** The tab could not be drawn: say so in it, with Retry, or with Reload when its loaded modules are outdated. */
            function jeMediaTagsUnavailable(stale: boolean) : void {
                var root = page && asHtml(page.querySelector('#' + JE_MT_TAB + ' > .je-tag-admin'));
                if (!root) return;
                root.innerHTML = '<div class="je-ta-wait" role="alert">'
                    + escapeHtml(stale ? JE_MT_STALE + '. Reload the page to see the Media Tags settings.'
                    : 'Jellyfin Enhanced has not finished loading in this browser, so the Media Tags settings cannot be shown. '
                    + 'Retry, and if this stays, check that the plugin is active and see the browser console.')
                    + ' <button type="button" class="jea-btn" data-je-mt-retry>' + escapeHtml(stale ? 'Reload' : 'Retry') + '</button></div>';
                needHtml(root.querySelector('[data-je-mt-retry]')).addEventListener('click', function () {
                    if (stale) window.location.reload();
                    else jeMountMediaTags();
                }, { once: true });
            }

            /**
             * Draw the tab (first time) or reload its settings (again). Calls made while one runs share it.
             * @returns {Promise<Object|null>} The tab's context (JE.adminTags), or null when it could not be drawn.
             */
            function jeMountMediaTags() : Promise<MediaTagsTabContext | null> {
                if (_jeMtMounting) return _jeMtMounting;
                var tab = page && asHtml(page.querySelector('#' + JE_MT_TAB));
                if (!tab) return Promise.resolve(null);
            const tabElement = tab;
                var wait = asHtml(tab.querySelector('.je-tag-admin > .je-ta-wait:not([role=alert])'));
                if (wait) wait.textContent = wait.textContent;
                // Asked for before, by the search or a first try: what did not arrive then is asked for again.
                const again = !!_jeMtLoaded;
                _jeMtMounting = jeLoadMediaTags().then(function () {
                    return again && jePanelCodeMissing() ? jeAskForPanelCode() : undefined;
                }).then(function () {
                    if (jePanelCodeMissing()) throw new Error('the Media Tags code did not arrive');
                    const mountTab = mediaTagsSurface()?.adminTags?.mountTab;
                if (!mountTab) throw new Error('the Media Tags tab did not load');
                return mountTab(tabElement, assetVersion() || '');
                }).catch(function (err) {
                    console.error('🪼 Jellyfin Enhanced: the Media Tags tab failed to load', err);
                    // Once the server runs another build, the files of this page's do not come any more, however often it asks.
                    jeMediaTagsUnavailable(!!broughtIntoOldPage() || (err instanceof Error && err.message === JE_MT_STALE));
                    return null;
                }).then(function (ctx) {
                    _jeMtMounting = null;
                    return ctx;
                });
                return _jeMtMounting;
            }

            /**
             * Load what declares the tab's sections and settings, for the page's search: the tab itself is not drawn and
             * no configuration is read for that.
             * @returns {Promise<boolean>} Whether they are declared.
             */
            function jeDeclareMediaTags() : Promise<boolean> {
                return jeLoadMediaTags().then(function () {
                    const load = mediaTagsSurface()?.adminTags?.loadSections;
                    if (!load) throw new Error('the Media Tags sections did not load');
                    return load(assetVersion() || '');
                }).then(function () { return true; }, function (err) {
                    console.error('🪼 Jellyfin Enhanced: could not load the Media Tags settings for the search', err);
                    return false;
                });
            }

            /** Whether the page has switched to the tab (activateTab). */
            function jeMediaTagsShown(): boolean {
                return page.classList.contains('je-mt-active');
            }

            /**
             * Open the Media Tags tab, optionally at one of its sections and a group (or anchor) there.
             * @param {?string} [section] - One of JE_MT_SECTIONS.
             * @param {?string} [group]
             * @param {boolean} [focus] - Move keyboard focus to the section (a link the administrator followed).
             * @returns {Promise<Object|null>}
             */
            function jeOpenMediaTags(section?: string | null, group?: string | null, focus?: boolean) : Promise<MediaTagsTabContext | null> {
                var btn = page && asHtml(page.querySelector('.jellyfin-tab-button[data-tab="' + JE_MT_TAB + '"]'));
                // A click, as jeJumpToTab does: the tab, its saved choice, the sidebar label and the phone menu follow.
                // The page's first picture marks the entry of the tab an address names before anything has switched to it (boot.ts).
                if (btn && !jeMediaTagsShown()) btn.click();
                return jeMountMediaTags().then(function (ctx) {
                    var known = JE_MT_SECTIONS.some(function (x) { return x[0] === section; });
                    if (ctx && known && section) ctx.openTab(section, { group: group || null, focus: !!focus });
                    return ctx;
                });
            }

            /**
             * Run one of this page's settings writes in the Media Tags tab's own turn, so a Media Tags change made before
             * it is saved first and one made meanwhile waits: JE.adminTags.holdSaves when the tab was opened.
             * @param {function(): Promise<*>} fn
             * @returns {Promise<*>}
             */
            function jeHoldMediaTags<T>(fn: (scope: WriteScope) => Promise<T>): Promise<T> {
                // Read now, not when the queue reaches it: queued work keeps the account that asked for it.
                const origin = clientOrigin();
                const run = (held?: WriteScope): Promise<T> => {
                    const scope = createWriteScope(origin, clientOrigin, held);
                    return fn(scope).finally(() => scope.finish());
                };
                var mt = mediaTagsSurface()?.adminTags;
                return mt && mt.holdSaves ? mt.holdSaves(run) : run();
            }

            /** Read the tab's settings again when it is the one shown; opening it reads them anyway. */
            function jeRefreshMediaTags(): void {
                const tab = page && asHtml(page.querySelector('#' + JE_MT_TAB));
                if (tab?.classList.contains('active')) void jeMountMediaTags();
            }

            /** Whether somebody is typing in a box of the tab, which reading its settings again could draw anew. */
            function jeTypingMediaTags(): boolean {
                const active = document.activeElement;
                return isTextBox(active) && active.closest('#' + JE_MT_TAB) !== null;
            }

            /** A scope for work outside the save queue, such as what follows a finished save. */
            function jeWriteOrigin(): WriteScope {
                return createWriteScope(clientOrigin(), clientOrigin);
            }

            /**
             * A settings write started from a control. Work that stopped because the account changed
             * (AbortError) ends here without a word: whoever is signed in now did not ask for it.
             * @param {function(WriteScope): Promise<*>} fn
             * @returns {Promise<void>}
             */
            function jeRunHeldWrite(fn: (scope: WriteScope) => Promise<unknown>): Promise<void> {
                return jeHoldMediaTags(fn).then(() => undefined, (err: unknown) => {
                    if (!isAbortError(err)) throw err;
                });
            }

    /** Runs this module's start-up work, in the page's original order. */
    function wire(): void {
            // Twenty files: fetched once the page has come to rest, or as soon as somebody goes for the tab.
            const entry = page?.querySelector('.jellyfin-tab-button[data-tab="' + JE_MT_TAB + '"]');
            for (const type of ['pointerover', 'pointerdown', 'focusin']) entry?.addEventListener(type, jeFetchMediaTags, { once: true, signal: lifecycle.signal });
            lifecycle.timeout(() => {
                if (typeof requestIdleCallback === 'function') requestIdleCallback(() => { if (!lifecycle.disposed) jeFetchMediaTags(); }, { timeout: 2000 });
                else jeFetchMediaTags();
            }, FETCH_AHEAD_MS);

            // Sidebar: the tab's sections under its entry (as every other tab lists its cards); the one shown is marked.
            (function jeBuildMediaTagsTree() {
                var btn = page && asHtml(page.querySelector('.jea-nav .jellyfin-tab-button[data-tab="' + JE_MT_TAB + '"]'));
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
                btn.parentElement?.addEventListener('click', function (e) {
                    if (jeMediaTagsShown() && btn && e.target instanceof Node && btn.contains(e.target)) void jeOpenMediaTags('overview');
                }, { capture: true, signal: lifecycle.signal });
                JEAdmin.onDocument('je-media-tags-section', function (e) {
                    // The section was drawn, perhaps for the first time: its reported settings get their analytics icon.
                    JEAdmin.markAnalytics();
                    var id = eventDetail(e).section;
                    tree.querySelectorAll<HTMLElement>('.jea-nav-leaf').forEach(function (a) {
                        var on = a.dataset.jeMtSection === id;
                        a.classList.toggle('on', on);
                        if (on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
                    });
                }, lifecycle.signal);
            })();

            // A Media Tags change that is not saved (refused, failed, changed by another administrator) marks the tab's
            // sidebar entry, so it is seen from any tab.
            JEAdmin.onDocument('je-media-tags-store', function (e) {
                var d = eventDetail(e);
                var btn = page && asHtml(page.querySelector('.jellyfin-tab-button[data-tab="' + JE_MT_TAB + '"]'));
                if (btn) {
                    var bad = d.state === 'error' || d.state === 'conflict';
                    if (bad) btn.setAttribute('data-je-mt-state', String(d.state)); else btn.removeAttribute('data-je-mt-state');
                    var note = asHtml(btn.querySelector('.je-mt-state-text'));
                    if (bad && !note) {
                        note = document.createElement('span');
                        note.className = 'je-mt-state-text je-sr-only';
                        needHtml(btn.querySelector('h3')).appendChild(note);
                    }
                    if (note) note.textContent = bad ? (d.state === 'conflict' ? ' (changed by someone else, not saved)' : ' (not saved)') : '';
                }
                if (d.type === 'saved' && d.values && m.displayCards._jeMediaTagsConfig) m.displayCards.noteMediaTagsConfig(Object.assign({}, m.displayCards._jeMediaTagsConfig, d.values));
            }, lifecycle.signal);
    }

    return {
        wire,
        JE_MT_TAB,
        JE_MT_SECTIONS,
        jeHoldMediaTags,
        jeRunHeldWrite,
        jeWriteOrigin,
        jeDeclareMediaTags,
        jeMountMediaTags,
        jeRefreshMediaTags,
        jeTypingMediaTags,
        jeOpenMediaTags,
    };
}
