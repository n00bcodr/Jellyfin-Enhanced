import { cdnUrl } from '../../../host/admin-config-host';
import type { PageModules } from './modules';
import { text } from '../domain/config';
import { asControl, asHtml, asInput, closestTo, needControl, needHtml, needInput, setDisabled, setStyle } from './dom';
import type { AdminConfig } from '../domain/config';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type DisplayCardsDeps = Pick<PageModules, 'context' | 'actions'>;

export function createDisplayCards(m: DisplayCardsDeps) {
    const { JEAdmin, lifecycle } = m.context;

        // ==================== End Multi-Instance Arr Management ====================

        // The last loaded configuration, kept up to date with what the Media
        // Tags tab saves: the Overview and the quick actions read it.
        var _jeMediaTagsConfig: AdminConfig | null = null;

        /** @param {Object} config - The plugin configuration. */
        function noteMediaTagsConfig(config: AdminConfig) : void {
            _jeMediaTagsConfig = config;
            m.actions.updateClearTagCachesQuickBtnVisibility();
        }

        /** The switch that keeps the MDBList ratings row from item pages, if one does. */
        function ratingsRowLacks() : string | undefined {
            if (!needInput(document.querySelector('#mdblistRatingsEnabled')).checked) return 'Enable MDBList Ratings';
            return needInput(document.querySelector('#mdblistRatingsShowOnItemDetails')).checked ? undefined : 'Show Ratings Row on Item Details';
        }

        // Updates the disabled/opacity styling on the up/down buttons so the
        // top row can't go up and the bottom row can't go down. While the ratings
        // row is not shown no button and no tick can be used: they are for it
        // alone. The scales are for poster tags too and stay free with those.
        // What a save says of a list without a tick is then said here.
        function refreshQualityCatAdminArrows(container: Element) : void {
            const missing = ratingsRowLacks();
            const held = !!missing;
            const scalesHeld = held && !needInput(document.querySelector('#mdblistRatingsScaleOnPosters')).checked;
            const hint = container.querySelector(':scope > .dep-hint-text');
            if (!held) hint?.remove();
            else {
                const wanted = (container.querySelector('.je-mdblist-source-toggle:checked') ? '' : 'No MDBList rating sources are ticked. This is not saved. ')
                    + 'Enable "' + missing + '" to configure';
                const shown = hint ?? document.createElement('div');
                if (shown.textContent !== wanted) shown.textContent = wanted;
                if (!hint) {
                    shown.className = 'dep-hint-text';
                    container.prepend(shown);
                }
            }
            var rows = container.querySelectorAll<HTMLElement>('.je-quality-cat-admin-row');
            rows.forEach(function (row, idx) {
                const tick = needInput(row.querySelector('.je-mdblist-source-toggle'));
                setDisabled(tick, held);
                setStyle(needHtml(tick.closest('.checkboxContainer')), 'opacity', held ? '0.5' : '');
                setDisabled(needControl(row.querySelector('.je-mdblist-source-scale')), scalesHeld);
                var up = asControl(row.querySelector('.je-cat-up'));
                var down = asControl(row.querySelector('.je-cat-down'));
                var first = held || idx === 0;
                var last = held || idx === rows.length - 1;
                if (up) {
                    setDisabled(up, first);
                    setStyle(up, 'opacity', first ? '0.4' : '1');
                    setStyle(up, 'cursor', first ? 'not-allowed' : 'pointer');
                }
                if (down) {
                    setDisabled(down, last);
                    setStyle(down, 'opacity', last ? '0.4' : '1');
                    setStyle(down, 'cursor', last ? 'not-allowed' : 'pointer');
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

        // The Services tab shows a linked copy of the MDBList card (engine/mirrors.ts). The engine copies plain
        // markup into a copy but would drop this list's ticks and arrow handling, so both lists are built here and
        // kept in step (syncMdblistSources). The card's list is the one Save reads.
        var MDBLIST_SOURCES_LIST_IDS = ['mdblistRatingsSourcesAdmin', 'mdblistRatingsSourcesAdmin--mirror'];
        // Each row also has a scale dropdown, saved as MdblistRatingsSourceScales ("imdb:10,trakt:5"; upstream b18e5a18).
        var MDBLIST_SCALE_OPTIONS = [['', 'Default'], ['100', '0-100'], ['10', '0-10'], ['5', '0-5']];

        // Builds the checkbox+logo+reorder row list from the saved
        // MdblistRatingsSources comma string; empty means every source is
        // checked, in MDBLIST_SOURCES' built-in order. Rebuilt fresh on every
        // load (unlike the quality-category rows, which reorder fixed static
        // HTML) since the row set itself doesn't otherwise exist in the DOM.
        function renderMdblistSourcesAdmin(config: AdminConfig) : void {
            MDBLIST_SOURCES_LIST_IDS.forEach(function (id) {
                const container = asHtml(document.getElementById(id));
                if (container) renderMdblistSourcesInto(container, config);
            });
        }

        function renderMdblistSourcesInto(container: HTMLElement, config: AdminConfig) : void {
            var configured = text(config.MdblistRatingsSources).split(',')
                .map(function (s) { return s.trim().toLowerCase(); }).filter(Boolean);
            var knownKeys = MDBLIST_SOURCES.map(function (s) { return s.key; });
            var order = configured.length
                ? configured.filter(function (k) { return knownKeys.indexOf(k) !== -1; })
                : knownKeys.slice();
            // Any known source the admin's saved list doesn't mention (e.g. added
            // to MDBLIST_SOURCES after they last saved) still shows, unchecked if
            // the admin has an explicit (non-empty) list, checked otherwise.
            knownKeys.forEach(function (k) { if (order.indexOf(k) === -1) order.push(k); });

            var scales: Record<string, string> = {};
            text(config.MdblistRatingsSourceScales).split(',').forEach(function (pair) {
                var parts = pair.split(':');
                if (parts.length === 2) scales[(parts[0] ?? '').trim().toLowerCase()] = (parts[1] ?? '').trim();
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
                img.setAttribute('loading', 'lazy'); // two lists of them, each on a tab few visits open
                img.src = cdnUrl('mdblist-logos/' + meta.logo);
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
                    option.value = o[0] ?? '';
                    option.textContent = o[1] ?? '';
                    scaleSelect.appendChild(option);
                });
                var savedScale = scales[key] ?? '';
                scaleSelect.value = ['100', '10', '5'].indexOf(savedScale) !== -1 ? savedScale : '';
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

        // Copies the order and ticks of one MDBList sources list onto the other (the card and its Services tab
        // copy), so an edit made in either one is what Save reads.
        function syncMdblistSources(from: Element) : void {
            MDBLIST_SOURCES_LIST_IDS.forEach(function (id) {
                const to = asHtml(document.getElementById(id));
                if (!to || to === from) return;
                Array.from(from.querySelectorAll<HTMLElement>('.je-quality-cat-admin-row')).forEach(function (row) {
                    const twin = Array.from(to.querySelectorAll<HTMLElement>('.je-quality-cat-admin-row'))
                        .filter(function (r) { return r.dataset.sourceKey === row.dataset.sourceKey; })[0];
                    if (!twin) return;
                    const source = asInput(row.querySelector('.je-mdblist-source-toggle'));
                    const target = asInput(twin.querySelector('.je-mdblist-source-toggle'));
                    if (source && target) target.checked = source.checked;
                    const sourceScale = row.querySelector<HTMLSelectElement>('.je-mdblist-source-scale');
                    const targetScale = twin.querySelector<HTMLSelectElement>('.je-mdblist-source-scale');
                    if (sourceScale && targetScale) targetScale.value = sourceScale.value;
                    to.appendChild(twin);
                });
                refreshQualityCatAdminArrows(to);
            });
        }

        /** Holds or frees both lists by whether the ratings row is shown. */
        function holdMdblistSources() : void {
            MDBLIST_SOURCES_LIST_IDS.forEach(function (id) {
                const list = asHtml(document.getElementById(id));
                if (list) refreshQualityCatAdminArrows(list);
            });
        }

        /** What computeMdblistRatingsSources reads with every source ticked in the built-in order; stored as '', which includes later sources. */
        const ALL_RATING_SOURCES = MDBLIST_SOURCES.map(function (s) { return s.key; }).join(',');

        // Reads the current row order + checked state back into the
        // comma-separated MdblistRatingsSources string at save time.
        function computeMdblistRatingsSources() : string {
            var container = asHtml(document.getElementById('mdblistRatingsSourcesAdmin'));
            if (!container) return '';
            var rows = Array.from(container.querySelectorAll<HTMLElement>('.je-quality-cat-admin-row'));
            return rows.filter(function (row) {
                var cb = asInput(row.querySelector('.je-mdblist-source-toggle'));
                return cb && cb.checked;
            }).map(function (row) { return row.dataset.sourceKey; }).join(',');
        }

        // Rows left on "Default" are not saved, so they keep following Rating Scale.
        function computeMdblistRatingsSourceScales() : string {
            var container = asHtml(document.getElementById('mdblistRatingsSourcesAdmin'));
            if (!container) return '';
            return Array.from(container.querySelectorAll<HTMLElement>('.je-quality-cat-admin-row')).map(function (row) {
                var scale = row.querySelector<HTMLSelectElement>('.je-mdblist-source-scale')?.value ?? '';
                return scale ? row.dataset.sourceKey + ':' + scale : '';
            }).filter(Boolean).join(',');
        }

    /** Runs this module's start-up work, in the page's original order. */
    function wire(): void {
        // Wire up/down arrow clicks for the MDBList sources list (delegated,
        // mirrors the quality-category handler above -- reuses the same
        // refreshQualityCatAdminArrows for the disabled-at-the-ends styling).
        (function () {
            var lists = MDBLIST_SOURCES_LIST_IDS.map(function (id) { return '#' + id; }).join(', ');
            var arrows = MDBLIST_SOURCES_LIST_IDS.map(function (id) {
                return '#' + id + ' .je-cat-up, #' + id + ' .je-cat-down';
            }).join(', ');
            JEAdmin.onDocument('change', function (e) {
                var box = e.target;
                if (!(box instanceof HTMLInputElement && box.classList.contains('je-mdblist-source-toggle'))
                    && !(box instanceof HTMLSelectElement && box.classList.contains('je-mdblist-source-scale'))) return;
                var list = box.closest(lists);
                if (list) syncMdblistSources(list);
            }, lifecycle.signal);
            JEAdmin.onDocument('click', function (e) {
                var btn = closestTo(e, arrows);
                if (!(btn instanceof HTMLButtonElement) || btn.disabled) return;
                e.preventDefault();
                var row = btn.closest('.je-quality-cat-admin-row');
                if (!row) return;
                var parent = row.parentNode;
                if (!parent) return;
                var isUp = btn.classList.contains('je-cat-up');
                var sibling = isUp ? row.previousElementSibling : row.nextElementSibling;
                if (!sibling || !sibling.classList.contains('je-quality-cat-admin-row')) return;
                if (isUp) { parent.insertBefore(row, sibling); } else { parent.insertBefore(sibling, row); }
                if (parent instanceof Element) {
                    refreshQualityCatAdminArrows(parent);
                    syncMdblistSources(parent);
                }
            }, lifecycle.signal);
        })();
    }

    return {
        wire,
        get _jeMediaTagsConfig() { return _jeMediaTagsConfig; },
        ALL_RATING_SOURCES,
        computeMdblistRatingsSources,
        computeMdblistRatingsSourceScales,
        renderMdblistSourcesAdmin,
        holdMdblistSources,
        ratingsRowLacks,
        noteMediaTagsConfig,
    };
}
