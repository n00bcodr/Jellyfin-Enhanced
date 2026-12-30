// /js/jellyseerr/recommendations/recommendations-render.js
// Recommendations Page: media rows, studio/network/genre tile rows and the content renderer shared
// by the standalone page, Plugin Pages and the custom/native tabs.
import { bindToSession, filterOf, translate, type SeerrDiscoveryHost } from '../host-discovery';
import { isAbortError } from '../discovery/domain';
import type { FeedKind, GenreSliderEntry, ProfilesHost, SeerrResult } from '../discovery/types';
import { FILTER_MODULE, LOG_PREFIX, nameTvList, PAGE_ID, part, recommendationsHost } from './stage';
import type { LiveChange } from '../../../core/live';
import type { CatalogEntry, RecommendationsStage, RenderOwner, RowDefinition, RowResult } from './types';
import { createCustomElement } from '../../shared/dom';
import { createScroller, hasArrows, isMoved, measureAgain } from '../../shared/scroller';
import { notUpdatedLine, outlasts } from '../../shared/last-shown';
import { pageTitle } from '../../shared/page-chrome';
import { tmdbImage } from '../../../core/tmdb-image';

type RowsRenewal = (asks: boolean, quietly?: boolean) => Promise<boolean>;

// Tile colour by genre name, shared across movie/TV since names overlap.
const GENRE_COLORS: ReadonlyMap<string, string> = new Map([
    ['Action', '#b91c1ccc'], ['Action & Adventure', '#b91c1ccc'], ['Adventure', '#7c3aedcc'], ['Animation', '#0891b2cc'],
    ['Comedy', '#d97706cc'], ['Crime', '#1d4ed8cc'], ['Documentary', '#059669cc'], ['Drama', '#db2777cc'],
    ['Family', '#65a30dcc'], ['Fantasy', '#9333eacc'], ['History', '#78716ccc'], ['Horror', '#27272acc'],
    ['Kids', '#f59e0bcc'], ['Music', '#e11d48cc'], ['Mystery', '#4c1d95cc'], ['News', '#334155cc'],
    ['Reality', '#c026d3cc'], ['Romance', '#ec4899cc'], ['Sci-Fi & Fantasy', '#2563ebcc'], ['Science Fiction', '#2563ebcc'],
    ['Soap', '#db2777cc'], ['Talk', '#0d9488cc'], ['Thriller', '#7f1d1dcc'], ['TV Movie', '#6b7280cc'],
    ['War', '#57534ecc'], ['War & Politics', '#57534ecc'], ['Western', '#b45309cc']
]);
const GENRE_COLOR_FALLBACK = '#4338ca';
/** What takes the keys in a row. */
const FOCUSABLE = 'a, button:not([tabindex="-1"])';

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent?: Element): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    node.className = className;
    parent?.appendChild(node);
    return node;
}

/**
 * Keeps a position:sticky bar flush under Jellyfin's header. The header's height differs per layout
 * and theme, so it is measured and re-read on scroll/resize. Also sets --je-bleed-l/-r (the parent's
 * side padding, for a full-width backdrop) and toggles .je-stuck while pinned. Stops itself once the
 * bar leaves the document.
 */
function trackStickyBar(JE: SeerrDiscoveryHost, bar: HTMLElement): () => void {
    let observedHeader: Element | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let frame = 0;
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    function stop(): void {
        document.removeEventListener('scroll', schedule, { capture: true });
        window.removeEventListener('resize', schedule);
        resizeObserver?.disconnect();
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
    }
    function measure(): void {
        frame = 0;
        if (!bar.isConnected || !bar.parentElement) { stop(); return; }
        const header = JE.helpers?.getHeaderElement?.() ?? null;
        if (header !== observedHeader && typeof ResizeObserver !== 'undefined') {
            resizeObserver?.disconnect();
            observedHeader = header;
            if (header) {
                resizeObserver = new ResizeObserver(schedule);
                resizeObserver.observe(header);
            }
        }
        const headerBottom = JE.helpers?.getHeaderBottom?.() ?? 0;
        bar.style.setProperty('--je-sticky-top', headerBottom ? `${headerBottom}px` : '');
        const padding = getComputedStyle(bar.parentElement);
        bar.style.setProperty('--je-bleed-l', padding.paddingLeft);
        bar.style.setProperty('--je-bleed-r', padding.paddingRight);
        const stickyTop = parseFloat(getComputedStyle(bar).top) || 0;
        // (Hidden behind a category it stands nowhere, and is shown again where it stood.)
        if (!bar.closest('.hide')) bar.classList.toggle('je-stuck', bar.getBoundingClientRect().top <= stickyTop + 1);
    }
    // Capture: the scrolling element differs between Jellyfin layouts.
    document.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    measure();
    return stop;
}

// Rows waiting for their arrows: in the next frame all of them are measured, and only then changed. The page is laid out
// once for that, not once for every row.
const measuring = new Set<() => () => void>();
let measureFrame = 0;
function measureSoon(measure: () => () => void): void {
    measuring.add(measure);
    measureFrame ||= requestAnimationFrame(() => {
        measureFrame = 0;
        const changes = [...measuring].map(row => row());
        measuring.clear();
        for (const change of changes) change();
    });
}
/**
 * Hover scroll arrows and edge fades for a horizontal row. Purely a mouse convenience: the row stays
 * natively scrollable (keyboard, touch, trackpad), so the buttons are hidden from AT and Tab.
 */
function enableRowScroll(section: HTMLElement, scroller: HTMLElement, owner?: RenderOwner): void {
    const makeButton = (direction: 'left' | 'right') => {
        const button = element('button', `je-scroll-btn ${direction}`, section);
        button.type = 'button';
        button.tabIndex = -1;
        button.setAttribute('aria-hidden', 'true');
        const icon = element('span', 'je-msym-rounded', button);
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = `chevron_${direction}`;
        button.addEventListener('click', () => {
            scroller.scrollBy({ left: (direction === 'left' ? -1 : 1) * scroller.clientWidth * 0.8, behavior: 'smooth' });
        });
        return button;
    };
    const left = makeButton('left');
    const right = makeButton('right');
    let recounted = false;
    const measure = () => {
        // (A hidden row has no width: it is measured when it shows.)
        if (recounted && scroller.clientWidth > 0) { recounted = false; measureAgain(scroller); }
        // (From right to left a row begins at its right edge, and scrollLeft counts down from 0.)
        const rtl = document.documentElement.dir === 'rtl', gone = Math.abs(scroller.scrollLeft);
        const back = gone > 4;
        // Where Jellyfin's own pair can be seen the row needs no second one: it moves the row without scrolling it, and this arrow and fade would stay at the end.
        const on = !hasArrows(scroller) && gone < scroller.scrollWidth - scroller.clientWidth - 4;
        const canLeft = rtl ? on : back, canRight = rtl ? back : on;
        // Centre the arrows on the card images rather than the whole row. (A hidden title has no place.)
        const image = [...scroller.querySelectorAll('.cardScalable')].find(box => box.getClientRects().length > 0)?.getBoundingClientRect();
        const middle = image ? image.top + image.height / 2 - section.getBoundingClientRect().top : null;
        return () => {
            scroller.classList.toggle('je-fade-l', canLeft);
            scroller.classList.toggle('je-fade-r', canRight);
            left.classList.toggle('show', canLeft);
            right.classList.toggle('show', canRight);
            if (middle !== null) left.style.top = right.style.top = `${Math.round(middle - 22)}px`;
        };
    };
    const update = () => measureSoon(measure);
    scroller.addEventListener('scroll', update, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
        // Cards arrive after the row is built, so watch the content size too.
        const observer = new ResizeObserver(update);
        observer.observe(scroller);
        if (scroller.firstElementChild) observer.observe(scroller.firstElementChild);
        owner?.disposers.push(() => observer.disconnect());
    }
    // Cards that a newer answer brings or takes, which change no size here, and Jellyfin's arrows, which come when their file is there.
    const changes = new MutationObserver(records => {
        recounted ||= records.some(record => record.target !== section);
        update();
    });
    for (const box of [section, scroller.firstElementChild]) if (box) changes.observe(box, { childList: true });
    // A title hidden or shown again stays in the row.
    window.addEventListener('je-hidden-content-changed', update);
    owner?.disposers.push(() => { changes.disconnect(); window.removeEventListener('je-hidden-content-changed', update); });
    update();
    owner?.disposers.push(() => { measuring.delete(measure); });
}
interface RowShell { section: HTMLElement; scroller: HTMLElement; items: HTMLElement; finish(owner?: RenderOwner): HTMLElement }
/** The horizontal row layout of the Seerr search-results row, with its scroller still to fill. */
function createRowShell(): RowShell {
    const section = element('div', 'verticalSection emby-scroller-container je-recommendations-section');
    const scroller = createScroller();
    scroller.className = 'padded-top-focusscale padded-bottom-focusscale emby-scroller je-pad-left je-pad-right';
    scroller.dataset.horizontal = 'true';
    scroller.dataset.centerfocus = 'card';
    const items = createCustomElement('div', 'emby-itemscontainer');
    items.className = 'focuscontainer-x itemsContainer scrollSlider';
    nameTvList(items);
    scroller.appendChild(items);
    return {
        section, scroller, items,
        finish(owner) {
            section.appendChild(scroller);
            enableRowScroll(section, scroller, owner);
            return section;
        }
    };
}
/**
 * Keeps a mouse drag of a tile row from opening the tile under the cursor on release: a click is dropped once
 * the pointer has moved more than 8px since the press, even if it came back. Keyboard and touch are untouched.
 */
function preventTileDragClicks(scroller: HTMLElement): void {
    let press: { id: number; x: number; y: number } | null = null;
    let dragged = false;
    const moved = (event: MouseEvent, from: { x: number; y: number }) => Math.hypot(event.clientX - from.x, event.clientY - from.y) > 8;
    scroller.addEventListener('pointerdown', event => {
        press = event.pointerType === 'mouse' && event.button === 0 ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
        dragged = false;
    }, true);
    scroller.addEventListener('pointermove', event => {
        if (press && event.pointerId === press.id && moved(event, press)) dragged = true;
    }, true);
    scroller.addEventListener('pointercancel', () => { press = null; }, true);
    scroller.addEventListener('click', event => {
        // detail is 0 for a keyboard activation.
        const suppress = event.detail > 0 && press !== null && (dragged || moved(event, press));
        press = null;
        if (!suppress) return;
        event.preventDefault();
        // Capture runs before the tile's own category handler.
        event.stopImmediatePropagation();
    }, true);
}
function plainHeading(section: HTMLElement, title: string): void {
    const heading = element('h2', 'sectionTitle sectionTitle-cards focuscontainer-x je-pad-left je-pad-right', section);
    heading.textContent = title;
}
/** A tile's card markup. The overlay is disabled so Jellyfin's click delegation leaves it alone. */
function createTile(items: HTMLElement, imageClass: string): HTMLElement {
    const tile = element('div', 'card overflowBackdropCard card-hoverable card-withuserdata je-recommendations-tile', items);
    const box = element('div', 'cardBox cardBox-bottompadded', tile);
    const scalable = element('div', 'cardScalable', box);
    element('div', 'cardPadder cardPadder-overflowBackdrop', scalable);
    const image = element('div', `cardImageContainer cardContent ${imageClass}`, scalable);
    image.style.cursor = 'pointer';
    element('div', 'cardOverlayContainer', scalable).style.pointerEvents = 'none';
    return image;
}

function createRows(JE: SeerrDiscoveryHost, P: RecommendationsStage) {
    const showCategory = (categoryKey: string) => {
        part(P, 'showCategoryPage')(categoryKey).catch(error => console.error(`${LOG_PREFIX} Failed to open category`, error));
    };
    /**
     * Makes a category tile reachable with Tab, opened by Enter as by a click. Jellyfin's remote navigation
     * only lands on links, buttons, form fields and `.focusable`; `show-focus` gives the tile Jellyfin's own
     * card focus ring, as Jellyfin's cards have on a TV.
     */
    function makeTileFocusable(image: HTMLElement, open: () => void): void {
        const tile = image.closest<HTMLElement>('.card');
        if (!tile) return;
        if (JE.core?.ui?.isTvLayout?.()) tile.classList.add('focusable', 'show-focus');
        tile.tabIndex = 0;
        tile.setAttribute('role', 'link');
        tile.addEventListener('keydown', event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            open();
        });
    }

    function createMediaRow(title: string, results: SeerrResult[], viewAllKey?: string, owner?: RenderOwner): HTMLElement {
        const shell = createRowShell();
        if (viewAllKey) {
            // href is intentionally "#", not a real path: emby-linkbutton navigates on its href
            // regardless of preventDefault, and a real path 404s against jellyfin-web's router.
            const link = createCustomElement('a', 'emby-linkbutton');
            link.classList.add('more', 'button-flat', 'button-flat-mini', 'sectionTitleTextButton', 'emby-button', 'je-pad-left', 'je-pad-right');
            shell.section.appendChild(link);
            link.href = '#';
            element('h2', 'sectionTitle sectionTitle-cards', link).textContent = title;
            const chevron = element('span', 'material-icons chevron_right', link);
            chevron.setAttribute('aria-hidden', 'true');
            link.addEventListener('click', event => {
                event.preventDefault();
                showCategory(viewAllKey);
            });
        } else {
            plainHeading(shell.section, title);
        }
        shell.items.appendChild(filterOf(JE).createCardsFragment(results, { cardClass: 'overflowPortraitCard' }));
        return shell.finish(owner);
    }
    /** Studio/network tiles: the entry's TMDB logo, or a plain text tile if the image fails. */
    function createTileRow(title: string, items: readonly CatalogEntry[], kind: 'studio' | 'network', owner?: RenderOwner): HTMLElement {
        const shell = createRowShell();
        preventTileDragClicks(shell.scroller);
        plainHeading(shell.section, title);
        for (const item of items) {
            const image = createTile(shell.items, 'je-tile-image');
            image.style.backgroundColor = '#fff';
            const open = () => showCategory(`${kind}-${item.id}`);
            image.addEventListener('click', open);
            makeTileFocusable(image, open);
            const fallback = element('span', 'je-tile-fallback-text', image);
            fallback.textContent = item.name;
            if (item.logo) {
                const logo = element('img', 'je-tile-logo');
                logo.referrerPolicy = 'no-referrer';
                logo.src = tmdbImage('w300', item.logo);
                logo.alt = item.name;
                logo.loading = 'lazy';
                logo.style.cssText = 'width: auto; height: auto; max-width: 90%; max-height: 90%; object-fit: contain;';
                logo.onerror = () => { image.replaceChildren(fallback); };
                image.replaceChildren(logo);
            }
        }
        return shell.finish(owner);
    }
    /** Genre tiles: a colour-tinted backdrop with the name overlaid, no backdrop repeated in the row. */
    function createGenreTileRow(title: string, genres: readonly GenreSliderEntry[], mediaType: FeedKind, owner?: RenderOwner): HTMLElement {
        const shell = createRowShell();
        preventTileDragClicks(shell.scroller);
        plainHeading(shell.section, title);
        const usedBackdrops = new Set<string>();
        for (const genre of genres) {
            const backdrop = genre.backdrops.find(path => !usedBackdrops.has(path)) ?? genre.backdrops[0];
            if (backdrop) usedBackdrops.add(backdrop);
            const image = createTile(shell.items, 'je-genre-tile-image');
            image.style.backgroundColor = GENRE_COLOR_FALLBACK;   // (which a browser from before Chrome 62 keeps)
            image.style.backgroundColor = GENRE_COLORS.get(genre.name) ?? GENRE_COLOR_FALLBACK;
            const open = () => showCategory(`genre-${mediaType}-${genre.id}`);
            image.addEventListener('click', open);
            makeTileFocusable(image, open);
            if (backdrop) {
                const img = element('img', 'je-genre-tile-backdrop', image);
                img.referrerPolicy = 'no-referrer';
                img.src = tmdbImage('w500', backdrop);
                img.alt = '';
                img.loading = 'lazy';
                img.onerror = () => img.remove();
            }
            element('span', 'je-genre-tile-title', image).textContent = genre.name;
        }
        return shell.finish(owner);
    }
    return { createMediaRow, createTileRow, createGenreTileRow };
}

(function () {
    'use strict';
    const { JE, P } = recommendationsHost();
    const rows = createRows(JE, P);
    const text = (key: string) => translate(JE, key);
    const trackBar = (bar: HTMLElement) => trackStickyBar(JE, bar);

    /** Ends the container's previous render and any render whose container has gone. */
    function beginRender(container: HTMLElement): RenderOwner {
        const state = part(P, 'state');
        part(P, 'disposeRender')(container);
        part(P, 'sweepRenders')();
        const controller = new AbortController();
        bindToSession(JE, controller);
        const owner: RenderOwner = { container, controller, disposers: [] };
        state.renders.set(container, owner);
        if (container.closest(`#${PAGE_ID}`)) {
            state.currentAbortController?.abort();
            state.currentAbortController = controller;
        }
        return owner;
    }
    /** The page's title bar: its heading, and at its end the page's filters (see toolbarControls). */
    function appendHeading(owner: RenderOwner): { bar: HTMLElement; tools: HTMLElement } {
        const bar = element('div', 'je-recommendations-title je-reco-header je-pad-left je-pad-right', owner.container);
        bar.append(pageTitle({ title: text('recommendations_title'), image: JE.cdn?.selfhst('svg/seerr.svg') ?? '' }));
        const tools = element('div', 'je-reco-tools', bar);
        owner.disposers.push(trackBar(bar));
        return { bar, tools };
    }
    function appendRetry(box: HTMLElement, signal: AbortSignal, retry: () => void): HTMLElement {
        const row = element('div', 'je-retry-row jellyseerr-section-message je-pad-left je-pad-right', box);
        const button = element('button', 'raised emby-button jellyseerr-section-message-action', row);
        button.type = 'button';
        button.textContent = text('discovery_retry');
        button.addEventListener('click', retry, { signal });
        return row;
    }
    // What came in the place of a row that had failed.
    const cameAs = new WeakMap<Node, HTMLElement | Comment>();
    /**
     * A row that could not be loaded: its heading, and a button that asks for that row alone. `load` gives the row (null:
     * nothing is in it) or rejects.
     */
    function failedRow(title: string, signal: AbortSignal, load: () => Promise<HTMLElement | null>): HTMLElement {
        const section = element('div', 'verticalSection je-recommendations-section');
        plainHeading(section, title);
        let asking = false;
        const retry = async (): Promise<void> => {
            if (asking) return;
            asking = true;
            section.setAttribute('aria-busy', 'true');
            // (Not disabled: a remote's focus would be lost.)
            const spinner = element('span', 'jellyseerr-button-spinner', row.querySelector('button') ?? row);
            try {
                const loaded = await load();
                if (signal.aborted) return;
                const keyed = section.contains(document.activeElement);
                const next = loaded ?? document.createComment('');
                section.replaceWith(next);
                cameAs.set(section, next);
                // (The button went with the row it asked for: the keys go to what came in its place.)
                if (keyed) loaded?.querySelector<HTMLElement>('a, button:not([tabindex="-1"]), .focusable')?.focus({ preventScroll: true });
            } catch (error) {
                if (signal.aborted) return;
                console.warn(`${LOG_PREFIX} Failed to load a row again`, error);
                if (JE.t) JE.toast?.(JE.t('discovery_load_failed'), 4000, { failed: true });
            } finally {
                asking = false;
                spinner.remove();
                section.removeAttribute('aria-busy');
            }
        };
        const row = appendRetry(section, signal, () => { void retry(); });
        row.setAttribute('role', 'status');
        const message = element('span', '');
        message.textContent = text('discovery_load_failed');
        row.prepend(message);
        return section;
    }
    function appendEmpty(owner: RenderOwner, box: HTMLElement, rowResults: readonly RowResult[]): void {
        const empty = element('div', 'je-recommendations-empty je-pad-left je-pad-right', box);
        // A failed load is not an empty catalogue, and this container won't be rendered again by itself.
        const failed = rowResults.some(entry => entry.failed);
        const noAccount = rowResults.some(entry => entry.noAccount);
        empty.textContent = text(noAccount ? 'jellyseerr_icon_no_user_tooltip' : failed ? 'discovery_load_failed' : 'recommendations_empty');
        if (failed) appendRetry(box, owner.controller.signal, () => { void renderInto(owner.container); });
    }
    /** Says that the filters leave the page nothing, with the way back to everything (`onClear`). */
    function appendNothingMatches(box: HTMLElement, onClear: () => void): void {
        const note = JE.discoverySection?.buildMessageRow?.({
            message: text('discovery_filters_none'), actionLabel: text('discovery_filters_clear'), onAction: onClear
        });
        if (!note) return;
        note.classList.add('je-recommendations-empty', 'je-reco-filters-none', 'je-pad-left', 'je-pad-right');
        box.appendChild(note);
    }
    /**
     * Brings a row drawn from an earlier visit's answer up to date where it is. One under the pointer, holding the keys or
     * scrolled keeps its titles where they are and only shows their state anew (unless `anyway`: the settings changed, or the
     * user asked for it). The keys stay in the row.
     */
    function correctRow(section: HTMLElement, results: SeerrResult[], anyway: boolean): HTMLElement {
        const scroller = section.querySelector('.emby-scroller'), items = section.querySelector<HTMLElement>('.itemsContainer');
        const keyed = section.contains(document.activeElement), inUse = keyed || section.matches(':hover') || (!!scroller && isMoved(scroller));
        if (items) filterOf(JE).correctCards(items, results, { cardClass: 'overflowPortraitCard', whole: anyway || !inUse });
        if (keyed && !section.contains(document.activeElement)) section.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true });
        return section;
    }
    /** A media row's answer as the page shows it: its titles, a retry of its own when it failed (`onAgain`: what that brought), nothing when it is empty. */
    function drawRow({ row, results, failed }: RowResult, signal: AbortSignal, owner: RenderOwner, onAgain: (results: SeerrResult[], at: number) => void): HTMLElement | null {
        const title = text(row.titleKey);
        const build = (titles: SeerrResult[]) => titles.length > 0 ? rows.createMediaRow(title, titles, row.key, owner) : null;
        return build(results) ?? (failed ? failedRow(title, signal, async () => {
            const at = Date.now(), titles = await part(P, 'fetchRowResults')(row, signal);
            onAgain(titles, at);
            return build(titles);
        }) : null);
    }
    /** The genre tiles of a kind (`list` null: they could not be read; `onAgain`: what the row's own retry brought). */
    function drawGenres(kind: FeedKind, list: GenreSliderEntry[] | null, signal: AbortSignal, owner: RenderOwner, onAgain: (list: GenreSliderEntry[]) => void): HTMLElement | null {
        const title = text(kind === 'movie' ? 'recommendations_movie_genres' : 'recommendations_tv_genres');
        const build = (genres: GenreSliderEntry[]) => genres.length > 0 ? rows.createGenreTileRow(title, genres, kind, owner) : null;
        return list ? build(list) : failedRow(title, signal, async () => {
            const again = await part(P, 'fetchGenreSlider')(kind, true);
            if (!again) throw new Error('The genres could not be read');
            if (signal.aborted) return null;
            P[kind === 'movie' ? 'MOVIE_GENRES' : 'TV_GENRES'] = again;
            onAgain(again);
            return build(again);
        });
    }
    /**
     * Fills the rows box under the page's filters: the rows of the kinds All | Movies | Series shows, each asked with the
     * filters, then the tiles of those kinds. Each row has its place from the start and is drawn there when its own answer
     * comes. `signal` ends with the next fill and with the page's render; `onClear`: Clear filters, from the note when they
     * leave nothing. Resolves with what brings the rows up to date where they are, when there are any: `asks` for the
     * answers of now; false when nothing is left of them. `onAsk`: the rows are asked for under the filters of this moment;
     * `end` ends that, whatever has no answer yet, and leaves what is there.
     */
    async function fillRows(owner: RenderOwner, box: HTMLElement, signal: AbortSignal, onAsk: (end: () => void) => void, onClear: () => void, wasConnected: boolean): Promise<RowsRenewal | null> {
        const state = part(P, 'state');
        const { container } = owner;
        const superseded = () => signal.aborted || state.renders.get(container) !== owner;
        const gone = () => superseded() || (wasConnected && !container.isConnected);
        // What watches these rows ends when the next fill takes them away, not only with the page's render.
        const filled: RenderOwner = { ...owner, disposers: [] };
        signal.addEventListener('abort', () => { filled.disposers.splice(0).forEach(stop => stop()); }, { once: true });
        JE.jellyseerrUI?.releasePosters?.(box);
        box.replaceChildren();
        if (JE.pluginConfig?.JellyseerrEnabled === false) { appendEmpty(owner, box, []); return null; }
        const loading = element('div', '', box);
        loading.setAttribute('role', 'status');
        loading.setAttribute('aria-label', text('recommendations_loading'));
        // A page without a single title says so instead of its rows, so what is not titles waits for the first of them.
        // (`refused`: titles that are up must go. That waits for nothing.)
        let titled = false, refused = false;
        const held: Array<() => void> = [];
        // Rows whose answers come together are drawn together: Jellyfin measures each row as it comes into the page, and
        // the page is laid out once for all of them then, not once for every row.
        let drawFrame = 0;
        const draw = () => {
            cancelAnimationFrame(drawFrame);
            drawFrame = 0;
            if ((titled || refused) && !gone()) for (const show of held.splice(0)) show();
        };
        const drawSoon = () => { if (titled || refused) drawFrame ||= requestAnimationFrame(draw); };
        /** Keeps the next place on the page, shimmering under its title, for what the returned function draws; it can draw again. */
        const place = (title: string, tiles = false) => {
            const spot = JE.core?.ui?.createSkeletonRows([title], undefined, tiles) ?? element('div', '');
            spot.className = 'je-pad-left je-pad-right';
            spot.removeAttribute('role');
            box.appendChild(spot);
            let there: HTMLElement | Comment = spot;
            return (build: (drawn: HTMLElement | null) => HTMLElement | null) => {
                held.push(() => {
                    there = cameAs.get(there) ?? there;
                    let drawn: HTMLElement | null = null;
                    try { drawn = build(there instanceof HTMLElement && there !== spot ? there : null); } catch (error) { console.error(`${LOG_PREFIX} Failed to draw a row`, error); }
                    const next = drawn ?? document.createComment('');
                    if (next !== there) there.replaceWith(next);
                    there = next;
                });
                drawSoon();
            };
        };
        const notUpdated = notUpdatedLine({ label: text('discovery_retry'), press: () => {
            const keyed = notUpdated.line.contains(document.activeElement);
            pressed = round + 1;
            void read(true, true);
            // (The line goes until Seerr has failed again: the keys go to the first row.)
            if (keyed) box.querySelector('.je-recommendations-section')?.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true });
        } });
        notUpdated.line.classList.add('je-pad-left', 'je-pad-right');
        box.appendChild(notUpdated.line);
        const shows = (kind: FeedKind | undefined) => part(P, 'shownForType')(kind, filterOf(JE).getFilterMode(FILTER_MODULE));
        const places = new Map(part(P, 'ROWS').filter(row => shows(row.kind)).map(row => [row, place(text(row.titleKey))]));
        const kinds = (['movie', 'tv'] as const).filter(shows);
        const genrePlaces = kinds.map(kind => [kind, place(text(kind === 'movie' ? 'recommendations_movie_genres' : 'recommendations_tv_genres'), true)] as const);
        if (shows('movie')) place(text('recommendations_studios'), true)(() => rows.createTileRow(text('recommendations_studios'), part(P, 'STUDIOS'), 'studio', filled));
        if (shows('tv')) place(text('recommendations_networks'), true)(() => rows.createTileRow(text('recommendations_networks'), part(P, 'NETWORKS'), 'network', filled));
        const last = new Map<RowDefinition, RowResult>(), genresDrawn = new Map<FeedKind, string>();
        // (Only the latest read counts: an answer asked before the settings changed can come after those of now.)
        let round = 0, renewing = false, unread = true;
        /** The read the user asked for with Try again: its answers count for a row in use, too. */
        let pressed = 0;
        /** Over the rows of an earlier visit while Seerr does not say what they are now. */
        const sayAway = (asked: number): void => { if (!gone() && asked === round && titled) notUpdated.say(text('discovery_load_failed')); };
        const onRow = (result: RowResult, asked = round) => {
            if (gone() || asked !== round) return;
            const before = last.get(result.row);
            // Only read again behind titles that are there: a read that fails takes none of them away, and the page says so.
            if (result.error && !renewing && before?.results.length && outlasts(JE.live?.kept, result.error, before.at)) {
                titled = true;
                sayAway(asked);
                return drawSoon();
            }
            last.set(result.row, result);
            refused ||= result.failed && !!before?.results.length;
            // The rows of before are up, and the account they were for is not linked any more: nothing of them stays.
            if (result.noAccount && (titled || refused)) { round++; titled = false; box.replaceChildren(); appendEmpty(owner, box, [result]); return; }
            const anyway = renewing || asked === pressed;
            places.get(result.row)?.(drawn => drawn?.querySelector('.itemsContainer') && result.results.length > 0
                ? correctRow(drawn, result.results, anyway) : drawRow(result, signal, filled, (results, at) => {
                    if (last.get(result.row) === result) last.set(result.row, { row: result.row, results, failed: false, at });
                }));
            titled ||= result.results.length > 0;
            drawSoon();
        };
        const readGenres = async (kind: FeedKind, asked: number): Promise<void> => {
            const list = await part(P, 'fetchGenreSlider')(kind);
            if (gone() || asked !== round) return;
            P[kind === 'movie' ? 'MOVIE_GENRES' : 'TV_GENRES'] = list ?? [];
            const read = JSON.stringify(list), anyway = renewing;
            genrePlaces.find(([of]) => of === kind)?.[1](drawn => {
                // (Only read again behind tiles that are there, those stay: they lead to the same genres.)
                if (genresDrawn.get(kind) === read || (!anyway && drawn?.querySelector('.itemsContainer'))) return drawn;
                genresDrawn.set(kind, read);
                return drawGenres(kind, list, signal, filled, again => { genresDrawn.set(kind, JSON.stringify(again)); });
            });
        };
        const read = async (asks: boolean, quietly = false): Promise<boolean> => {
            const mine = ++round;
            renewing = mine > 1 && (renewing || !quietly); // (Asked again before the new settings were answered.)
            titled = refused = false;
            unread ||= asks;
            if (asks) notUpdated.say(null);
            try {
                if (asks || unread) {
                    const reading = new AbortController(), end = () => { reading.abort(); };
                    signal.addEventListener('abort', end, { once: true, signal: reading.signal });
                    // (Not a read of what counts since a change of the settings: that goes on, or Back shows what was before it.)
                    onAsk(() => { if (mine === round && !renewing) { round++; end(); } });
                    // (The genres do not hear of the end, and may never answer: nothing waits for them then.)
                    await Promise.race([new Promise(resolve => { reading.signal.addEventListener('abort', resolve, { once: true }); }),
                        Promise.all([part(P, 'fetchAllRows')(reading.signal, row => onRow(row, mine), () => { sayAway(mine); }), readGenres('movie', mine), readGenres('tv', mine)])]);
                } else for (const row of [...last.values()]) onRow(row);
            } catch (error) {
                if (isAbortError(error)) return false;
                console.error(`${LOG_PREFIX} Failed to load rows`, error);
            }
            if (superseded()) return false;
            if (mine !== round) return true;
            renewing = unread = false;
            if (gone()) { part(P, 'disposeRender')(container); return false; }
            if (titled) { draw(); loading.remove(); return true; }
            const rowResults = [...last.values()];
            box.replaceChildren();
            // (Filters that leave nothing are said so, with the way back; a row that failed is not "nothing", it has its retry.)
            if (part(P, 'isNarrowed')() && !rowResults.some(entry => entry.failed)) appendNothingMatches(box, onClear);
            else appendEmpty(owner, box, rowResults);
            return false;
        };
        return await read(true) ? read : null;
    }
    /** The page's filters at the end of its title bar: All | Movies | Series, then the Filters button with its menu. */
    function toolbarControls(bar: HTMLElement, place: () => HTMLElement | null, onChange: () => void, profiles?: ProfilesHost): HTMLElement[] {
        const facade = filterOf(JE);
        const type = facade.createFilterControl(FILTER_MODULE, () => onChange());
        const button = facade.createFiltersButton(bar, FILTER_MODULE, 'feed', onChange, { place, ...(profiles ? { profiles } : {}) });
        return button ? [type, button] : [type];
    }
    // Per rendered page: redraws its filters and, when they changed since its rows were filled, fills them again (the
    // filters are the category pages' too, which can change them).
    const syncs = new Map<HTMLElement, () => void>();
    // Per rendered page: brings its rows up to date where they are, or fills them again where there are none.
    const renewals = new Map<HTMLElement, (asks: boolean, quietly?: boolean) => Promise<void>>();
    // Per rendered page: keeps its rows as they are for Back, when there are any.
    const holds = new Map<HTMLElement, () => boolean>();
    function renewRows({ answers, words }: LiveChange): void {
        part(P, 'sweepRenders')();
        for (const [container, renew] of [...renewals]) {
            (words ? renderInto(container) : renew(answers)).catch(error => console.error(`${LOG_PREFIX} Failed to follow the settings`, error));
        }
    }
    /** After the filters changed elsewhere (a category page): every page shows them, with rows to match. */
    function syncFilters(): void {
        for (const [container, sync] of [...syncs]) {
            if (container.isConnected) sync(); else syncs.delete(container);
        }
    }
    /**
     * Renders the title bar with the page's filters, then the rows, in a box of their own that fills again whenever the
     * filters change. Each container owns its render, so one host can't end another's.
     */
    async function renderInto(container: HTMLElement): Promise<void> {
        const owner = beginRender(container);
        const { signal } = owner.controller;
        const wasConnected = container.isConnected;

        // Cards leaving the document must be unobserved first (lazy posters).
        JE.jellyseerrUI?.releasePosters?.(container);
        container.replaceChildren();
        // Where the address holds the filters (Home's tab, the page of its own), a link, a reload or Back opens the page
        // with what it says.
        const address = JE.discoveryAddress;
        if (part(P, 'addressHoldsFilters')()) address?.adopt(FILTER_MODULE, null, { withSort: false });
        const { bar, tools } = appendHeading(owner);
        const rowsBox = element('div', 'je-reco-rows', container);
        // On a TV, Up from the first row goes to its View All link, and from there to the filters: Jellyfin's own
        // navigation picks the header tab instead (from the link, and from any card not under it), which is nearer
        // the middle of the screen than the filters at the end of the title bar.
        rowsBox.addEventListener('keydown', event => {
            if (event.key !== 'ArrowUp' || !JE.core?.ui?.isTvLayout?.()) return;
            const first = rowsBox.querySelector('.je-recommendations-section');
            if (!(event.target instanceof Node) || !first?.contains(event.target)) return;
            const link = first.querySelector<HTMLElement>('.sectionTitleTextButton');
            const to = link && link !== event.target ? link : tools.querySelector<HTMLElement>('.emby-tab-button-active');
            if (!to) return;
            event.preventDefault();
            to.focus();
        });
        let filled = '';
        let rowsController: AbortController | null = null;
        // (Null while the rows are on their way, or where there are none.)
        let renewal: RowsRenewal | null = null, coming = false, endRead = () => {};
        const fill = async (): Promise<void> => {
            renewal = null;
            coming = true;
            rowsController?.abort();
            const controller = rowsController = new AbortController();
            signal.addEventListener('abort', () => controller.abort(), { once: true, signal: controller.signal });
            const there = await fillRows(owner, rowsBox, controller.signal, end => { filled = part(P, 'filterSignature')(); endRead = end; }, clear, wasConnected);
            if (rowsController !== controller) return;
            renewal = there;
            coming = false;
        };
        // (An account that is not linked any more takes the rows away: nothing is left to keep, or to bring up to date.)
        const stands = () => renewal !== null && !!rowsBox.querySelector('.je-recommendations-section');
        // What is still on its way ends: the category goes first, and Back asks for it again. One slow row costs no other.
        holds.set(container, () => {
            if (!rowsBox.querySelector('.je-recommendations-section .itemsContainer')) return false;
            endRead();
            return true;
        });
        renewals.set(container, async (asks, quietly) => {
            const renew = renewal, controller = rowsController;
            if (quietly && coming) return; // (Filled again just now, for other filters.)
            if (!renew || !stands() || JE.pluginConfig?.JellyseerrEnabled === false) return fill();
            if (!await renew(asks, quietly) && rowsController === controller) renewal = null;
        });
        const refill = () => { fill().catch(error => console.error(`${LOG_PREFIX} Failed to filter`, error)); };
        // The saved filters: what is set now (no order on this page), and a profile's applied as the address would be.
        const profiles: ProfilesHost | undefined = address ? {
            read: () => address.filterPairs(address.current(FILTER_MODULE, null), false).join('&'),
            apply(filters) {
                const wanted = address.filtersOf(filters, 'feed');
                filterOf(JE).setFilterMode(FILTER_MODULE, wanted.mode);
                filterOf(JE).setFilters(FILTER_MODULE, wanted.selection);
                paintTools();
                changed();
            }
        } : undefined;
        function paintTools(): void { tools.replaceChildren(...toolbarControls(bar, () => container, changed, profiles)); }
        // A change made here: the address says it first (a reload or a link shows the same), then the rows follow.
        function changed(): void {
            if (part(P, 'addressHoldsFilters')()) address?.write(FILTER_MODULE, null, false);
            refill();
        }
        // Clear filters, from the note that they leave nothing: the controls are drawn again with them.
        function clear(): void {
            const keyed = rowsBox.contains(document.activeElement);
            part(P, 'clearFilters')();
            paintTools();
            changed();
            // (The note goes with the rows: the keys go to the Filters button, which the bar keeps.)
            if (keyed) tools.querySelector<HTMLElement>('.jellyseerr-filters-btn')?.focus({ preventScroll: true });
        }
        syncs.set(container, () => {
            paintTools();
            if (part(P, 'filterSignature')() !== filled) refill();
        });
        owner.disposers.push(() => { syncs.delete(container); renewals.delete(container); holds.delete(container); rowsController?.abort(); });
        paintTools();
        await fill();
    }
    /**
     * The page coming back from a category it opened: its rows are there already, and are read again behind that when their
     * answers are no longer fresh.
     */
    async function showRows(container: HTMLElement): Promise<void> {
        const renew = renewals.get(container);
        if (!renew) return renderInto(container);
        // The filters are those of this page's address, not of the category it comes back from.
        if (part(P, 'addressHoldsFilters')()) JE.discoveryAddress?.adopt(FILTER_MODULE, null, { withSort: false });
        syncFilters();
        await renew(true, true);
    }
    P.trackStickyBar = trackBar;
    P.createMediaRow = rows.createMediaRow;
    P.createTileRow = rows.createTileRow;
    P.createGenreTileRow = rows.createGenreTileRow;
    P.renderInto = renderInto;
    P.showRows = showRows;
    P.holdRows = container => holds.get(container)?.() ?? false;
    P.syncFilters = syncFilters;
    P.renewRows = renewRows;
    P.renderForCustomTab = element => {
        if (!element) return;
        renderInto(element).catch(error => console.error(`${LOG_PREFIX} Failed to render`, error));
    };
})();
