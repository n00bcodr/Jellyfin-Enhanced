import type { PageModules } from './modules';
import { compareReleases, humanizeSettingId, mediaTagsLocations, mediaTagsWhatsNewEntries, releaseDay } from '../domain/whats-new';
import { asObject, shown, text } from '../domain/config';
import { asHtml, materialIcon, needHtml, plainLabel } from './dom';
import { releaseDate, releaseNotesLink, whatsNewList } from './whats-new-list';
import { ROOM, rememberRoom } from '../whats-new-room';
import type { WhatsNewEntry, WhatsNewRelease, WhatsNewSetting } from './types';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type WhatsNewDeps = Pick<PageModules, 'context' | 'mediaTagsTab' | 'misc' | 'serviceStatus' | 'tabs'>;

export function createWhatsNew(m: WhatsNewDeps) {
    const { ApiClient, lifecycle, page } = m.context;
    const cardShown = rememberRoom(lifecycle);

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
        function renderChecklist() : void {
            // Thin delegator: the Integration Health checklist was merged into
            // Service Status, but multiple callers still reference this name —
            // keep the symbol to avoid breaking them. The original per-row
            // construction (#je-checklist + .je-checklist-* classes) was
            // removed along with its DOM host and CSS.
            m.serviceStatus.renderServiceStatusDashboard();
        }

        // What's New: settings the server detected as newly added, powered
        // by WhatsNewService.CheckForNewSettings on the backend.

        /** camelCase/PascalCase id -> "Camel Case Id" for display. */
        /**
         * New settings that live on the Media Tags tab (drawn only once it opens, so
         * the banner cannot point at their controls): one banner entry per section of
         * that tab, per group on Groups, opening it there.
         * @param {string[]} ids - The new setting ids to route.
         * @param {Object} locations - GET whats-new `mediaTags`: id -> {page, tab, group} (`tab`: one of the Media Tags tab's own tabs).
         * @returns {Array<{tab: string, tabLabel: string, title: string, href: string, mediaTags: {section: string, group: ?string}, ids: string[]}>}
         */

        // Warns when this build does not support the running Jellyfin or the file was replaced (GET host-compat).
        function checkHostCompat() : void {
            ApiClient.ajax({
                type: 'GET',
                url: ApiClient.getUrl('/JellyfinEnhanced/host-compat'),
                dataType: 'json'
            }).then(function(response) {
                const data = asObject(response);
                var banner = asHtml(document.getElementById('je-host-mismatch-warning'));
                if (!banner) return;
                if (!data.unsupported && !data.stale) {
                    banner.style.display = 'none';
                    return;
                }
                var unsupported = !!data.unsupported;
                needHtml(document.getElementById('je-host-mismatch-title')).textContent = data.stale
                    ? 'Plugin restart required'
                    : 'This Jellyfin version is not supported yet';
                needHtml(document.getElementById('je-host-mismatch-msg')).textContent = ' ' + text(data.message);
                var hostMajor = parseInt(String(data.hostVersion || ''), 10);
                needHtml(document.getElementById('je-host-unsupported-check')).style.display = unsupported ? '' : 'none';
                needHtml(document.getElementById('je-host-unsupported-line')).textContent = isNaN(hostMajor) ? 'this Jellyfin version' : 'Jellyfin ' + hostMajor;
                banner.style.display = '';
            }).catch(function(err) {
                console.warn('[JE] host-compat check failed:', err);
            });
        }

        /** Counts the questions, and Dismiss: an answer from before either is out of date. */
        let asked = 0;

        function checkWhatsNew() : void {
            const question = ++asked;
            ApiClient.ajax({
                type: 'GET',
                url: ApiClient.getUrl('/JellyfinEnhanced/whats-new'),
                dataType: 'json'
            }).then(function(response) {
                // Another copy of the page may be open by now, with cards and badges of its own.
                if (question !== asked || lifecycle.disposed) return;
                const data = asObject(response);
                var pluginVersion = text(data.pluginVersion);
                // Nothing is new, or it was dismissed, perhaps on another device since this page was opened.
                if (!pluginVersion) { showNoNews(); return; }

                // Drop ids that no longer exist in this build (renamed/removed).
                const newSettings = asObject(data.newSettings);
                var perSetting = Object.keys(newSettings).flatMap(function(id): WhatsNewSetting[] {
                    var el = asHtml(document.getElementById(id));
                    var tabContent = el ? el.closest('.jellyfin-tab-content') : null;
                    // The Media Tags tab's controls (when it is already open) get its own entries below.
                    if (tabContent && tabContent.id === 'media-tags') return [];
                    return tabContent ? [{ id: id, tab: tabContent.id, selector: '#' + id, title: humanizeSettingId(id), version: shown(newSettings[id]) }] : [];
                });

                // Settings on the Media Tags tab get entries opening it there.
                const mediaTags = mediaTagsLocations(data.mediaTags);
                var onMain = new Set(perSetting.map(function(f) { return f.id; }));
                var moved = Object.keys(newSettings).filter(function(id) { return !onMain.has(id) && mediaTags[id]; });

                // One group per release, newest first; '' is not released yet (a development build).
                const versions = [...new Set([...perSetting.map(f => f.version), ...moved.map(id => shown(newSettings[id]))])].sort(compareReleases);
                const dates = asObject(data.releaseDates);
                const releases = versions.map((version): WhatsNewRelease => {
                    const day = releaseDay(dates[version]);
                    return {
                        version,
                        date: day ? m.misc.formatDateDMY(day) : '',
                        entries: [
                            ...groupWhatsNewByFieldset(perSetting.filter(f => f.version === version)),
                            ...mediaTagsWhatsNewEntries(moved.filter(id => shown(newSettings[id]) === version), mediaTags),
                        ],
                    };
                });

                renderWhatsNewBanner(releases, pluginVersion);
                renderWhatsNewBadges(perSetting);
                jeWatchMediaTagsBadges(new Map(Object.keys(newSettings).map(function(id) { return [id, shown(newSettings[id])]; })));
            }).catch(function(err) {
                console.warn('[JE] whats-new check failed:', err);
                if (question === asked && !lifecycle.disposed) dropRoom();
            });
        }

        var _jeAutoFieldsetIdCounter = 0;

        /** Tab content id (e.g. "seerr") -> its visible nav label (e.g. "Seerr"), read straight off the tab button so it never drifts from what's on screen. */
        function jeTabLabel(tabId: string) : string {
            var btn = asHtml(document.querySelector('.jellyfin-tab-button[data-tab="' + tabId + '"] h3'));
            if (!btn) return tabId;
            return plainLabel(btn) || tabId;
        }

        /** Collapses new settings to one banner entry per fieldset, so a whole new feature reads as one line, not a wall of chips. */
        function groupWhatsNewByFieldset(perSetting: readonly WhatsNewSetting[]) : WhatsNewEntry[] {
            var newIdSet = new Set(perSetting.map(function(f) { return f.id; }));
            var groups: Record<string, WhatsNewEntry & { flashSelectors: string[] }> = {};
            var order: string[] = [];
            perSetting.forEach(function(f) {
                const fieldset = needHtml(document.querySelector(f.selector)).closest('fieldset');
                var legend = fieldset ? asHtml(fieldset.querySelector(':scope > legend.sectionTitle')) : null;
                var title = f.title;
                if (legend) {
                    var legendText = plainLabel(legend);
                    if (legendText) title = legendText;
                }
                var key = f.tab + ':' + title;
                const group = groups[key];
                if (!group) {
                    // Flash the whole fieldset only when every control in it is new;
                    // otherwise flash each new control individually.
                    var selector = f.selector;
                    var isWholeFieldset = false;
                    if (fieldset) {
                        var allIds = Array.from(fieldset.querySelectorAll<HTMLElement>('input[id], select[id], textarea[id], button[id]')).map(function(el) { return el.id; });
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
                } else if (!group.isWholeFieldset) {
                    group.flashSelectors.push(f.selector);
                }
            });
            return order.flatMap(function(key) { const group = groups[key]; return group ? [group] : []; });
        }

        function dismissWhatsNew() : void {
            asked++;
            ApiClient.ajax({ type: 'POST', url: ApiClient.getUrl('/JellyfinEnhanced/whats-new/dismiss') })
                .catch(function(err) { console.warn('[JE] whats-new dismiss failed:', err); });
            showNoNews();
        }

        function showNoNews() : void {
            renderWhatsNewBanner([], '');
            // Acknowledged: the Media Tags tab's badges go with the form's, and a later redraw does not bring them back.
            _jeMtNewSettings = new Map();
            renderWhatsNewBadges([]);
        }

        /** The empty card the page came with goes: the real one takes its place, or nothing is known of what is new. */
        function dropRoom() : void {
            page.querySelector(ROOM)?.remove();
        }

        /** Draws the What's New notice on Overview: the releases newest first. Without a running version it is only removed. */
        function renderWhatsNewBanner(releases: readonly WhatsNewRelease[], pluginVersion: string) : void {
            const single = releases.length === 1 ? releases[0] : undefined;
            var existing = asHtml(document.getElementById('je-whats-new-banner'));
            if (existing) existing.remove();
            dropRoom();
            if (!pluginVersion) { cardShown(null); return; }

            var banner = document.createElement('div');
            banner.id = 'je-whats-new-banner';
            banner.className = 'je-info-banner je-fieldset-wide je-whats-new-banner';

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
            if (single?.date) headingRow.appendChild(releaseDate(single.date));
            const notes = single ? single.version : (releases.length ? '' : pluginVersion);
            if (notes) headingRow.appendChild(releaseNotesLink(notes));
            body.appendChild(headingRow);

            if (releases.length) {
                const { list, summary, toggle } = whatsNewList(releases, pluginVersion, entry => {
                    // Settings on the Media Tags tab: open it at their section, in place.
                    if (entry.mediaTags) m.mediaTagsTab.jeOpenMediaTags(entry.mediaTags.section, entry.mediaTags.group, true);
                    else m.tabs.jeJumpToTab(entry.tab, entry.selector, entry.flashSelectors);
                });
                heading.after(summary);
                headingRow.appendChild(toggle);
                body.appendChild(list);
            }

            banner.appendChild(body);
            var overview = asHtml(document.getElementById('overview'));
            if (overview) overview.insertBefore(banner, overview.firstChild);
            cardShown(banner);
        }

        /** New settings (id -> the release that added them, '' for none yet); the ones drawn on the Media Tags tab are badged from it. */
        var _jeMtNewSettings: ReadonlyMap<string, string> = new Map();

        var _jeMtBadgeObserver: MutationObserver | null = null;

        /** Badges the new settings whose controls are drawn on the Media Tags tab (re-run when the tab redraws a section or opens a group). */
        function jeBadgeMediaTags() : void {
            var tab = asHtml(document.getElementById('media-tags'));
            if (!tab || _jeMtNewSettings.size === 0) return;
            var badged = new Set<string>();
            tab.querySelectorAll<HTMLElement>('[data-field-row]').forEach(function(row) {
                var id = row.dataset.fieldRow ?? '';
                var version = _jeMtNewSettings.get(id);
                // The first row of a setting, as a lookup by id would find it.
                if (version === undefined || badged.has(id)) return;
                badged.add(id);
                var host = row.querySelector('[data-je-label], .je-ta-switch-name');
                if (!host || host.querySelector(':scope > .je-new-badge')) return;
                jeAppendNewBadge(host, version);
            });
        }

        function jeWatchMediaTagsBadges(newSettings: ReadonlyMap<string, string>) : void {
            _jeMtNewSettings = newSettings;
            var tab = asHtml(document.getElementById('media-tags'));
            if (!tab) return;
            // Watched only once there is something to badge; the view's lifecycle disconnects it.
            if (!_jeMtBadgeObserver && newSettings.size > 0) {
                var queued = false;
                _jeMtBadgeObserver = lifecycle.track(new MutationObserver(function() {
                    if (queued) return;
                    queued = true;
                    lifecycle.frame(function() { queued = false; jeBadgeMediaTags(); });
                }));
                _jeMtBadgeObserver.observe(tab, { childList: true, subtree: true });
            }
            jeBadgeMediaTags();
        }

        function jeAppendNewBadge(container: Element, version: string) : void {
            if (!container) return;
            var badge = document.createElement('span');
            badge.className = 'je-new-badge';
            badge.appendChild(materialIcon('auto_awesome'));
            badge.appendChild(document.createTextNode(version ? ('New in v' + version) : 'New, not released yet'));
            container.appendChild(badge);
        }

        /** When a whole fieldset (or expander) is new, badge just its legend (or summary) instead of every control inside it. Each badge names the release that added its own setting. */
        function renderWhatsNewBadges(perSetting: readonly WhatsNewSetting[]) : void {
            document.querySelectorAll<HTMLElement>('.je-new-badge').forEach(function(b) { b.remove(); });
            jeBadgeMediaTags();
            var versionById = new Map(perSetting.map(function(f) { return [f.id, f.version]; }));

            var byFieldset = new Map<HTMLElement, HTMLElement[]>();
            var noFieldset: HTMLElement[] = [];
            perSetting.forEach(function(f) {
                var el = asHtml(document.getElementById(f.id));
                if (!el) return;
                var fieldset = el.closest('fieldset');
                if (!fieldset) { noFieldset.push(el); return; }
                const inFieldset = byFieldset.get(fieldset) ?? [];
                inFieldset.push(el);
                byFieldset.set(fieldset, inFieldset);
            });

            noFieldset.forEach(function(el) {
                const host = el.closest('label') || el.parentElement;
                if (host) jeAppendNewBadge(host, versionById.get(el.id) ?? '');
            });

            byFieldset.forEach(function(newEls, fieldset) {
                if (jeAllControlsNew(fieldset, versionById)) {
                    const legend = fieldset.querySelector(':scope > legend.sectionTitle');
                    const first = newEls[0];
                    if (legend && first) jeAppendNewBadge(legend, versionById.get(first.id) ?? '');
                } else {
                    newEls.forEach(function(el) {
                        // Same rule one level down: an expander whose controls are all new gets
                        // one badge on its summary, and a tag row (Enable + Position) one on its label.
                        var details = el.closest('details');
                        var host = (details && jeAllControlsNew(details, versionById))
                            ? asHtml(details.querySelector(':scope > summary'))
                            : (el.closest('.je-tag-row') ? asHtml(el.closest('.je-tag-row')?.querySelector('label') ?? null) : (el.closest('label') || el.parentElement));
                        if (!host || asHtml(host.querySelector(':scope > .je-new-badge'))) return;
                        jeAppendNewBadge(host, versionById.get(el.id) ?? '');
                    });
                }
            });
        }

        /** True when every control inside container is a setting the same release added. */
        function jeAllControlsNew(container: Element, versionById: ReadonlyMap<string, string>) : boolean {
            var ids = Array.from(container.querySelectorAll<HTMLElement>('input[id], select[id], textarea[id], button[id]')).map(function(el) { return el.id; });
            return ids.length > 0 && ids.every(function(id) { return versionById.has(id) && versionById.get(id) === versionById.get(ids[0] ?? ''); });
        }

    return {
        checkHostCompat,
        checkWhatsNew,
        renderChecklist,
    };
}
