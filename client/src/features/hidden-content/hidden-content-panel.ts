import { getApi } from './host';
import { installOnce, onDispose } from './host';
import { lease, pageLease } from './host';
import { posterFallback } from './poster-fallback';
import { kindText, newestFirst, tmdbKinds, type HiddenItem } from './model';
import { drawnCards, growList } from '../shared/grow-list';
import { hiddenContentContext, host, registry, seerrPeers, type HiddenHost } from './host';
import { focusKeeper } from '../shared/focus-keeper';
import { focusWindow, holdFocus } from '../shared/modal-focus';
import { ask, holdHere, type HoldWindow } from '../shared/question';
import { damagedNotice, offerAnew } from '../shared/damaged-list';
import { dateLocale } from '../shared/date-locale';
import { pressOnce } from '../../core/ui/held-key';
import { tmdbImage } from '../../core/tmdb-image';
import { followTitleLink } from '../shared/open-title';
import { asGuardedNow } from './page-model';
/**
 * @file Hidden Content — management panel overlay (searchable grid of hidden
 * items with unhide actions) and the shared hidden-item card factory.
 * Split from hidden-content.js (code motion; bodies verbatim).
 */
(function (JE: HiddenHost) {
    if(!installOnce(JE,'hidden-content-panel'))return;
    'use strict';
    JE.core.lifecycle?.register('hidden-content-links').addListener(document, 'click', followTitleLink);
    const internal = registry(JE, 'hiddenContent');
    const seerr = seerrPeers(JE, hiddenContentContext(JE));

    const { getAllHiddenItems, getHiddenCount, unhideItem, unhideAll } = internal;

    /** Max poster width when loading images from TMDB / Jellyfin. */
    const POSTER_MAX_WIDTH = 300;

    // ============================================================
    // Management panel (overlay)
    // ============================================================

    /**
     * Creates the header bar for the management panel overlay.
     * @param {number} count Current number of hidden items.
     * @returns {HTMLElement} The header element with title and close button.
     */
    function createManagementHeader(count: number) {
        const header = document.createElement('div');
        header.className = 'je-hidden-management-header';
        const h2 = document.createElement('h2');
        h2.textContent = `${JE.t('hidden_content_manage_title')} (${count})`;
        header.appendChild(h2);
        const closeBtn = document.createElement('button');
        closeBtn.className = 'je-hidden-management-close';
        closeBtn.setAttribute('aria-label', JE.t('awards_close'));
        closeBtn.textContent = '\u00D7';
        header.appendChild(closeBtn);
        return header;
    }

    /**
     * Creates a card element for a single hidden item in the management panel.
     * Includes poster, name link, type/date metadata, and an Unhide button.
     * @param {Object} item Hidden item data object.
     * @param {Function} [onNavigate] Callback when the user clicks to navigate (closes the panel).
     * @returns {HTMLElement} The card element.
     */
    function createItemCard(item: HiddenItem, onNavigate?: () => void) {
        const imageToken=pageLease(JE);
        const card = document.createElement('div');
        card.className = 'je-hidden-item-card';
        card.dataset.itemId = item.itemId || "";

        const hasJellyfinId = !!item.itemId;
        // Only a film's or a show's: the TMDB id of an episode, a season or a person is some other title's.
        const tmdbId = tmdbKinds(item.type).length ? String(item.tmdbId || '') : '';
        const hasTmdbId = !!tmdbId;
        const ofShow = item.type === 'Episode' || item.type === 'Season';
        const mediaType = item.type === 'Series' || ofShow ? 'tv' : 'movie';
        // What Seerr can find when the TMDB id is not known. An episode has a name of its own, so only its show's will do.
        const searchName = item.type === 'Person' ? '' : (ofShow ? item.seriesName : item.name) || '';

        // Clickable poster area that navigates to item detail
        const posterLink = document.createElement('a');
        posterLink.className = 'je-hidden-item-poster-link';
        if (hasJellyfinId) {
            posterLink.href = `#/details?id=${item.itemId}`;
        } else if (hasTmdbId) {
            posterLink.href = '#';
            posterLink.dataset.tmdbId = tmdbId;
            posterLink.dataset.mediaType = mediaType;
        }

        if (item.posterPath) {
            const img = document.createElement('img');
            img.className = 'je-hidden-item-poster';
            img.referrerPolicy = 'no-referrer';
            img.src = tmdbImage(`w${POSTER_MAX_WIDTH}`, item.posterPath);
            img.alt = '';
            img.loading = 'lazy';
            posterLink.appendChild(img);
        } else if (hasJellyfinId) {
            const img = document.createElement('img');
            img.className = 'je-hidden-item-poster';
            img.src = `${getApi().getUrl('/Items/' + item.itemId + '/Images/Primary', { maxWidth: POSTER_MAX_WIDTH })}`;
            img.alt = '';
            img.loading = 'lazy';
            img.onerror = () => posterFallback(imageToken, seerr, img, card, { itemId: item.itemId || '', tmdbId, mediaType, searchName }, POSTER_MAX_WIDTH);
            posterLink.appendChild(img);
        } else {
            const placeholder = document.createElement('div');
            placeholder.className = 'je-hidden-item-poster';
            posterLink.appendChild(placeholder);
        }
        card.appendChild(posterLink);

        const info = document.createElement('div');
        info.className = 'je-hidden-item-info';

        const nameLink = document.createElement('a');
        nameLink.className = 'je-hidden-item-name';
        nameLink.title = item.name || '';
        nameLink.textContent = item.name || JE.t('requests_unknown');
        if (hasJellyfinId) {
            nameLink.href = `#/details?id=${item.itemId}`;
        } else if (hasTmdbId) {
            nameLink.href = '#';
            nameLink.dataset.tmdbId = tmdbId;
            nameLink.dataset.mediaType = mediaType;
        }
        info.appendChild(nameLink);

        // Attach navigation click handlers
        const navigableLinks = [posterLink, nameLink];
        for (const link of navigableLinks) {
            link.addEventListener('click', (e) => {
                // If item was removed from Jellyfin, fall back to the Seerr modal — using the
                // stored TMDB id, or one found by its name (posterFallback).
                const removedId = (card.dataset.jellyfinRemoved === '1')
                    ? (tmdbId || card.dataset.resolvedTmdbId)
                    : '';
                if (hasJellyfinId && removedId && seerr.moreInfo) {
                    e.preventDefault();
                    seerr.moreInfo.open(parseInt(String(removedId), 10), mediaType);
                    if (onNavigate) onNavigate();
                } else if (hasJellyfinId) {
                    if (onNavigate) onNavigate();
                } else if (hasTmdbId && seerr.moreInfo) {
                    e.preventDefault();
                    seerr.moreInfo.open(parseInt(tmdbId, 10), mediaType);
                    if (onNavigate) onNavigate();
                } else if (!hasJellyfinId) {
                    e.preventDefault();
                }
            });
        }

        const metaDiv = document.createElement('div');
        metaDiv.className = 'je-hidden-item-meta';
        const hiddenDate = item.hiddenAt ? new Date(item.hiddenAt).toLocaleDateString(dateLocale()) : '';
        const _scope = (item.hideScope || 'global').toLowerCase();
        const _scopeText =
            _scope === 'continuewatching' ? JE.t('hidden_content_scope_cw_label') :
            _scope === 'nextup'           ? JE.t('hidden_content_scope_nextup_label') :
            _scope === 'homesections'     ? JE.t('hidden_content_scope_homesections_label') :
            '';
        metaDiv.textContent = [ofShow && item.seriesName, kindText(JE.t, item.type), _scopeText, hiddenDate].filter(Boolean).join(' \u00B7 ');
        info.appendChild(metaDiv);

        const unhideBtn = document.createElement('button');
        unhideBtn.className = 'je-hidden-item-unhide';
        unhideBtn.textContent = _scope === 'continuewatching'
            ? JE.t('hidden_content_add_back_to_cw')
            : JE.t('hidden_content_unhide');
        info.appendChild(unhideBtn);

        card.appendChild(info);
        return card;
    }

    /**
     * Creates and displays the management panel overlay.
     * Shows all hidden items in a searchable grid with unhide actions.
     */
    function showManagementPanel() {
        const token=lease(JE,true);
        document.querySelector('.je-hidden-management-overlay')?.remove();

        const overlay = document.createElement('div');
        overlay.className = 'je-hidden-management-overlay';

        const panel = document.createElement('div');
        panel.className = 'je-hidden-management-panel';

        const header = createManagementHeader(getHiddenCount());
        let closeQuestion: (() => void) | undefined;
        // It goes with the panel, when somebody else signs in too.
        const holdQuestion: HoldWindow = (element, closed) => closeQuestion = holdHere(JE)(element, closed);
        /** @param goesOn A title was pressed: its page opens. */
        const closeOverlay = (goesOn?: unknown) => {
            closeQuestion?.();
            release();
            window.removeEventListener('je-hidden-content-changed', redraw);
            stopGrid();
            overlay.remove();
            releaseFocus(goesOn);
        };
        header.querySelector('.je-hidden-management-close')?.addEventListener('click', closeOverlay);
        panel.appendChild(header);

        const toolbar = createManagementToolbar();
        panel.appendChild(toolbar.element);

        const gridContainer = document.createElement('div');
        panel.appendChild(gridContainer);

        const keys = new WeakMap<Element, string>();
        const drawn = () => [...gridContainer.querySelectorAll('.je-hidden-item-card')];
        const controls = (card: Element) => [...card.querySelectorAll<HTMLElement>('a, button')];
        /** The list changed: here, on another device, or by what the Spoiler Guard lets it name. */
        const redraw = () => {
            if (!token.current() || !overlay.isConnected) return;
            const active = document.activeElement, before = drawn(), place = before.findIndex(card => card.contains(active)), had = before[place];
            const focused = gridContainer.contains(active);
            renderGrid(drawnCards(gridContainer.firstElementChild));
            if (!focused) return;
            pressOnce();
            const cards = drawn(), same = had && cards.find(card => keys.get(card) === keys.get(had));
            if (same) controls(same)[controls(had).findIndex(control => control === active)]?.focus({ preventScroll: true });
            // The card is gone: the one in its place, or the last one, has the focus now.
            else cards[Math.min(place, cards.length - 1)]?.querySelector<HTMLElement>('.je-hidden-item-unhide')?.focus();
            focusWindow(JE, panel);
        };

        let stopGrid = () => {};
        /**
         * Draws the count and the entries that match the search text, from the list as it is now.
         * @param atLeast How many cards to draw at once: those that were there, when one has just gone.
         */
        function renderGrid(atLeast = 0) {
            const filter = toolbar.searchInput.value.toLowerCase(), items = getAllHiddenItems();
            const filtered = newestFirst(items.filter(i => !filter || i.name?.toLowerCase().includes(filter) || i.seriesName?.toLowerCase().includes(filter)));
            header.querySelector('h2')!.textContent = `${JE.t('hidden_content_manage_title')} (${items.length})`;
            stopGrid();
            const damaged = internal.isDamaged();
            toolbar.element.style.display = damaged ? 'none' : '';
            if (damaged) {
                const startAnew = async () => {
                    const done = await internal.startAnew();
                    // The button that had the focus goes with the notice.
                    if (done && token.current() && overlay.isConnected) { renderGrid(); focusWindow(JE, panel); }
                    return done;
                };
                gridContainer.replaceChildren(damagedNotice(JE, JE.t('hidden_content_damaged'), startAnew, holdQuestion));
                return;
            }

            if (filtered.length === 0) {
                const emptyDiv = document.createElement('div');
                emptyDiv.className = 'je-hidden-management-empty';
                emptyDiv.textContent = JE.t(items.length ? 'hidden_content_admin_add_none' : 'hidden_content_manage_empty');
                gridContainer.replaceChildren(emptyDiv);
                return;
            }

            const grid = document.createElement('div');
            grid.className = 'je-hidden-management-grid';
            gridContainer.replaceChildren(grid);
            stopGrid = growList(grid, filtered, item => {
                const card = createItemCard(item, () => closeOverlay(true));
                keys.set(card, item._key);
                for (const picture of card.querySelectorAll<HTMLImageElement>('img[src*="/Items/"]')) picture.src = asGuardedNow(picture.src, internal.guardChangedAt);
                card.querySelector('.je-hidden-item-unhide')?.addEventListener('click', () => { if (token.current() && overlay.isConnected) unhideItem(item._key); });
                return card;
            }, { atLeast });
        }

        renderGrid();
        window.addEventListener('je-hidden-content-changed', redraw);

        toolbar.searchInput.addEventListener('input', () => { renderGrid(); });

        toolbar.unhideAllBtn.addEventListener('click', () => { void unhideEverything(); });
        async function unhideEverything(): Promise<void> {
            if (!token.current()) return;
            const question = { text: JE.t('hidden_content_clear_confirm'), accept: JE.t('hidden_content_clear_all') };
            if (!await ask(JE, question, holdQuestion) || !token.current()) return;
            unhideAll();
        }

        overlay.appendChild(panel);

        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closeOverlay();
        });

        const release=onDispose(JE,closeOverlay);
        document.body.appendChild(overlay);
        const releaseFocus = holdFocus(JE, panel, closeOverlay);
    }

    /**
     * Creates the toolbar (search + unhide-all button) for the management panel.
     * @returns {{ element: HTMLElement, searchInput: HTMLInputElement, unhideAllBtn: HTMLButtonElement }}
     */
    function createManagementToolbar() {
        const toolbar = document.createElement('div');
        toolbar.className = 'je-hidden-management-toolbar';

        const searchInput = document.createElement('input');
        searchInput.type = 'text';
        searchInput.className = 'je-hidden-management-search';
        searchInput.placeholder = JE.t('hidden_content_manage_search') || 'Search hidden items...';
        toolbar.appendChild(searchInput);

        const unhideAllBtn = document.createElement('button');
        unhideAllBtn.className = 'je-hidden-management-unhide-all';
        unhideAllBtn.textContent = JE.t('hidden_content_clear_all');
        toolbar.appendChild(unhideAllBtn);

        return { element: toolbar, searchInput, unhideAllBtn };
    }

    JE.session?.onUserChange('hidden-content-panel',()=>{document.querySelectorAll('.je-hidden-management-overlay').forEach(el=>el.remove());});
    /** The question over whatever the person is looking at. It goes when they leave or somebody else signs in. */
    function offerHere(why: string): Promise<boolean> {
        return offerAnew(JE, () => internal.startAnew(), (element, closed) => {
            let next: HTMLElement | undefined;
            const focus = focusKeeper(() => { focusWindow(JE, element); });
            // On a TV Jellyfin's menu gives the focus back when it has gone, which can be now: whoever gets it has it afterwards.
            const stay = ({ target }: FocusEvent) => {
                if (!element.isConnected || !(target instanceof HTMLElement) || element.contains(target)) return;
                next = target;
                queueMicrotask(() => { focus.take(); }); // (A hidden card passes it on until one keeps it.)
            };
            const close = holdHere(JE)(element, () => {
                release();
                document.removeEventListener('focusin', stay);
                if (next) { pressOnce(); next.focus({ preventScroll: true }); }
                closed();
            });
            const release = onDispose(JE, close);
            document.addEventListener('focusin', stay);
            return close;
        }, why);
    }

    Object.assign(internal, { createItemCard, showManagementPanel, offerAnew: offerHere });

})(host.JellyfinEnhanced);
