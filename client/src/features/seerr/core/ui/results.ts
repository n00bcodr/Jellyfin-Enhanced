import type { SeerrCoreHost } from '../../host-core';
import type { SeerrSearchMode, SeerrUiFacade } from '../contract';
import { isRecord } from '../decode';
import { analyzeSeasonStatuses } from '../display';
import type { SeerrMediaItem } from '../types';
import { LOG_UI, firstInstall, groupInternals } from '../runtime';
import { installAskedMarks } from './asked-marks';
import { buildPlaceholderCards } from './placeholder-cards';
import { createSearchRow } from './search-row';
import { createCustomElement } from '../../../shared/dom';
import { createScroller } from '../../../shared/scroller';

/** Enough empty cards to fill the row of a wide window. */
const PLACEHOLDER_CARDS = 10;
const MODE_TOOLTIPS: Record<SeerrSearchMode, string> = {
    all: 'jellyseerr_icon_active_tooltip', seerr: 'jellyseerr_icon_seerr_only_tooltip', library: 'jellyseerr_icon_library_only_tooltip'
};

/** Search-page result rendering: the Seerr section, the header icon and in-place result updates. */
export function installResults(host: SeerrCoreHost): void {
    const { JE, document, window } = host;
    if (!firstInstall(JE, 'ui-results')) return;
    const ui: Partial<SeerrUiFacade> = JE.jellyseerrUI ||= {};
    const internals = groupInternals(JE);
    const state = internals.state;
    const searchRow = createSearchRow(host);

    installAskedMarks(host);

    // Library-only mode shows the admin's custom branding icon when one was uploaded, else the icon
    // pack's Jellyfin logo. The branding routes need the auth header: loaded once, shown from a blob URL.
    const BRANDING_ICON = 'icon-transparent.png';
    const jellyfinLogo = () => JE.cdn?.selfhst?.('svg/jellyfin.svg') ?? '';
    let libraryIconSrc: string | null = null;
    let libraryIconLoading = false;
    let libraryIconGeneration = 0;
    const releaseLibraryIcon = (src: string | null) => { if (src?.startsWith('blob:')) URL.revokeObjectURL(src); };
    // Another account may be on another server, with its own branding: load it again.
    JE.session?.onUserChange('jellyseerr-library-icon', () => {
        libraryIconGeneration++;
        releaseLibraryIcon(libraryIconSrc);
        libraryIconSrc = null;
        libraryIconLoading = false;
    });
    async function loadLibraryIcon(): Promise<string> {
        try {
            const status = await JE.core?.api?.plugin('/BrandingStatus', { skipRetry: true });
            const client = host.apiClient();
            if (!isRecord(status) || status[BRANDING_ICON] !== true || !client) return jellyfinLogo();
            const headers = { Authorization: `MediaBrowser Token="${String(client.accessToken?.() ?? '')}"` };
            const image = await window.fetch(client.getUrl('/JellyfinEnhanced/BrandingImage', { fileName: BRANDING_ICON }), { headers });
            return image.ok ? URL.createObjectURL(await image.blob()) : jellyfinLogo();
        } catch {
            return jellyfinLogo();
        }
    }

    // The icon's handlers read the latest state, so a later status (a new user) is honoured.
    let iconState: { active: boolean; userFound: boolean; onToggle: (() => void) | null } = { active: false, userFound: false, onToggle: null };
    function updateJellyseerrIcon(isJellyseerrActive: boolean, jellyseerrUserFound: boolean, searchMode: SeerrSearchMode, onToggleFilter: (() => void) | null): void {
        iconState = { active: isJellyseerrActive, userFound: jellyseerrUserFound, onToggle: onToggleFilter };
        const anchor = document.querySelector('.searchFields .inputContainer') || document.querySelector('#searchPage .searchFields') || document.querySelector('#searchPage');
        if (!anchor) return;
        let icon = document.getElementById('jellyseerr-search-icon');
        if (!(icon instanceof HTMLImageElement)) {
            const img = document.createElement('img');
            img.id = 'jellyseerr-search-icon';
            img.className = 'jellyseerr-icon focusable'; // for a TV remote, which stops only at these
            let tapCount = 0;
            let tapTimer: number | null = null;
            const toggle = (): (() => void) | null => iconState.active && iconState.userFound ? iconState.onToggle : null;
            const handleIconInteraction = () => {
                if (!toggle()) return;
                tapCount++;
                if (tapCount === 1) {
                    tapTimer = window.setTimeout(() => { tapCount = 0; }, 300);
                } else if (tapCount === 2) {
                    if (tapTimer !== null) window.clearTimeout(tapTimer);
                    tapCount = 0;
                    toggle()?.();
                }
            };
            img.addEventListener('click', handleIconInteraction);
            // A tap, not any touchend: a scroll starting on the icon is not a double-tap.
            JE.core?.ui?.addTouchTapListener?.(img, event => { event.preventDefault(); handleIconInteraction(); });
            img.setAttribute('tabindex', '0');
            img.addEventListener('keydown', event => {
                if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'GamepadA') return;
                event.preventDefault(); // or Jellyfin clicks as well for a game controller, and a click is half a double click
                toggle()?.();
            });
            anchor.appendChild(img);
            icon = img;
        }
        // Loaded once the modes can be cycled, so library-only mode shows it straight away.
        if (isJellyseerrActive && jellyseerrUserFound && !libraryIconLoading) {
            libraryIconLoading = true;
            const generation = libraryIconGeneration;
            void loadLibraryIcon().then(src => {
                if (generation !== libraryIconGeneration) { releaseLibraryIcon(src); return; }
                libraryIconSrc = src;
                const current = document.getElementById('jellyseerr-search-icon');
                if (current?.getAttribute('alt') === 'Jellyfin') current.setAttribute('src', src);
            });
        }
        const libraryOnly = searchMode === 'library';
        const source = libraryOnly ? libraryIconSrc ?? jellyfinLogo() : JE.cdn?.selfhst?.('svg/seerr.svg') ?? '';
        if (icon.getAttribute('src') !== source) icon.setAttribute('src', source);
        icon.setAttribute('alt', libraryOnly ? 'Jellyfin' : 'Seerr');
        icon.classList.remove('is-active', 'is-disabled', 'is-no-user', 'is-filter-active');
        if (isJellyseerrActive && jellyseerrUserFound) {
            icon.title = JE.t(MODE_TOOLTIPS[searchMode]);
            icon.classList.add('is-active');
            if (searchMode !== 'all') icon.classList.add('is-filter-active');
        } else if (isJellyseerrActive && !jellyseerrUserFound) {
            icon.title = JE.t('jellyseerr_icon_no_user_tooltip');
            icon.classList.add('is-no-user');
        } else {
            icon.title = JE.t('jellyseerr_icon_disabled_tooltip');
            icon.classList.add('is-disabled');
        }
    }

    /** Removes the plugin's nodes from the search page and restores a native message it hid. */
    function clearInjectedSearchResults(): void {
        searchRow.clear();
        ui.releasePosters?.();
    }

    function createJellyseerrSection(results: SeerrMediaItem[], isJellyseerrOnlyMode: boolean, isJellyseerrActive: boolean, jellyseerrUserFound: boolean): HTMLElement {
        const section = document.createElement('div');
        section.className = 'verticalSection emby-scroller-container jellyseerr-section';
        section.setAttribute('data-jellyseerr-section', 'true');
        const title = document.createElement('h2');
        title.className = 'sectionTitle sectionTitle-cards focuscontainer-x padded-left padded-right';
        title.textContent = isJellyseerrOnlyMode ? JE.t('jellyseerr_results_title') : JE.t('jellyseerr_discover_title');
        const refreshBtn = document.createElement('button');
        refreshBtn.className = 'jellyseerr-refresh-btn';
        refreshBtn.setAttribute('aria-label', JE.t('common_refresh'));
        Object.assign(refreshBtn.style, {
            marginLeft: '0.5em', verticalAlign: 'middle', background: 'none', border: 'none', cursor: 'pointer',
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '0'
        });
        const icon = document.createElement('span');
        icon.className = 'material-icons jellyseerr-refresh-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = 'refresh';
        icon.style.transition = 'transform 0.5s cubic-bezier(.4,2,.6,1)';
        refreshBtn.appendChild(icon);
        refreshBtn.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            icon.style.transform = 'rotate(360deg)';
            window.setTimeout(() => { icon.style.transform = ''; }, 500);
            document.dispatchEvent(new CustomEvent('jellyseerr-manual-refresh'));
        });
        title.appendChild(refreshBtn);
        if (!document.getElementById('jellyseerr-refresh-style')) {
            const style = document.createElement('style');
            style.id = 'jellyseerr-refresh-style';
            style.textContent = `
            .jellyseerr-refresh-btn:focus:not(:focus-visible) { outline: none; }
            .jellyseerr-refresh-icon { color: rgb(var(--jf-palette-text-primaryChannel, 255 255 255)); filter: opacity(0.6); }
            .jellyseerr-refresh-btn:hover .jellyseerr-refresh-icon { color: rgb(var(--jf-palette-text-primaryChannel, 255 255 255)); filter: opacity(0.9); }
        `;
            document.head.appendChild(style);
        }
        section.appendChild(title);
        const scroller = createScroller();
        scroller.className = 'padded-top-focusscale padded-bottom-focusscale emby-scroller';
        scroller.dataset.horizontal = 'true';
        scroller.dataset.centerfocus = 'card';
        const items = createCustomElement('div', 'emby-itemscontainer');
        items.className = 'focuscontainer-x itemsContainer scrollSlider';
        if (document.querySelector('.alphaPicker-tv') !== null) items.classList.add('itemsContainer-tv', 'animatedScrollX');
        for (const item of results) {
            const card = internals.createJellyseerrCard?.(item, isJellyseerrActive, jellyseerrUserFound);
            if (card) items.appendChild(card);
        }
        scroller.appendChild(items);
        section.appendChild(scroller);
        return section;
    }

    /** Renders the Seerr section after the last Movies/Shows section (or the no-results message). */
    function renderJellyseerrResults(results: SeerrMediaItem[], query: string, isJellyseerrOnlyMode: boolean, isJellyseerrActive: boolean, jellyseerrUserFound: boolean): void {
        console.log(`${LOG_UI} Rendering results for query: "${query}"`);
        if (!document.querySelector('#searchPage')) {
            console.warn(`${LOG_UI} #searchPage not found. Cannot render results.`);
            return;
        }
        searchRow.show(createJellyseerrSection(results, isJellyseerrOnlyMode, isJellyseerrActive, jellyseerrUserFound), query);
        ui.releasePosters?.();
    }
    /** A new search has no answer yet: the row of the one before stays, or empty cards hold the row's place. */
    function holdSearchRow(): void {
        searchRow.hold(() => {
            const section = createJellyseerrSection([], false, false, false);
            section.querySelector('.itemsContainer')?.append(buildPlaceholderCards(PLACEHOLDER_CARDS, 'overflowPortraitCard'));
            return section;
        });
    }

    /** Re-renders the buttons in `container` whose result changed (same id and media type). */
    function updateJellyseerrResults(newResults: readonly SeerrMediaItem[], isJellyseerrActive: boolean, jellyseerrUserFound: boolean, container: ParentNode = document): void {
        const buttons = container.querySelectorAll<HTMLButtonElement>('.jellyseerr-request-button[data-tmdb-id]');
        for (const button of buttons) {
            const tmdbId = button.dataset.tmdbId;
            const mediaType = button.dataset.mediaType;
            const newItem = newResults.find(item => String(item.id) === tmdbId && item.mediaType === mediaType);
            if (!newItem || !tmdbId) continue;
            const oldJson = button.dataset.searchResultItem;
            if (!oldJson) continue;
            let oldMediaInfo: unknown;
            try {
                const old: unknown = JSON.parse(oldJson);
                oldMediaInfo = isRecord(old) ? old.mediaInfo : undefined;
            } catch {
                continue;
            }
            if (JSON.stringify(oldMediaInfo) === JSON.stringify(newItem.mediaInfo)) continue;
            console.log(`${LOG_UI} Status change detected for TMDB ID ${tmdbId}. Updating button.`);
            const place = button.parentElement;
            internals.configureRequestButton?.(button, newItem, isJellyseerrActive, jellyseerrUserFound);
            if (place) internals.markDrawn?.(place, newItem);
            const popover = state.jellyseerrHoverPopover;
            if (popover?.classList.contains('show') && popover.dataset.tmdbId === tmdbId) {
                console.log(`${LOG_UI} Active popover found for TMDB ID ${tmdbId}. Refreshing content.`);
                const content = internals.fillHoverPopover?.(newItem);
                if (content) internals.positionHoverPopover?.(content, parseFloat(popover.dataset.clientX || ''), parseFloat(popover.dataset.clientY || ''));
                else ui.hideHoverPopover?.();
            }
        }
    }

    ui.updateJellyseerrIcon = updateJellyseerrIcon;
    ui.clearInjectedSearchResults = clearInjectedSearchResults;
    ui.renderJellyseerrResults = renderJellyseerrResults;
    ui.holdSearchRow = holdSearchRow;
    ui.updateJellyseerrResults = updateJellyseerrResults;
    internals.analyzeSeasonStatuses = seasons => analyzeSeasonStatuses(seasons, JE.t);
    internals.createJellyseerrSection = createJellyseerrSection;
}
