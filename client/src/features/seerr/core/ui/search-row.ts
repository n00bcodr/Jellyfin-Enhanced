import type { SeerrCoreHost } from '../../host-core';

const PRIMARY_CARD_TYPES = ['movie', 'series'];
/** How long the row of a new search waits for Jellyfin's own list before it shows alone (ms). */
const LONE_ROW_AFTER_MS = 1500;

/**
 * Where the Seerr row of the search page is: after Jellyfin's last Movies or Shows section, or after its
 * no-results message. Jellyfin takes its whole list out of the page while it loads the next one, and the
 * row inside it goes along; the row is put back beside the new list before that is painted. So a row
 * stands from one search to the next, and what is below it does not move when Seerr answers.
 */
export interface SearchRow {
    /** A search starts: the last row stays, marked as waiting. Without one, `build` gives a row that holds its place. */
    hold(build: () => HTMLElement): void;
    /** The row of `query`, in the place of the one before it. */
    show(section: HTMLElement, query: string): void;
    /** Takes the row away and gives back a native message it stood in for. */
    clear(): void;
}

export function createSearchRow({ JE, document, window }: SeerrCoreHost): SearchRow {
    let row: { readonly section: HTMLElement; readonly query: string; readonly waiting: boolean } | null = null;
    let watching: { readonly page: Element; readonly observer: MutationObserver } | null = null;
    // Whether the row may show while Jellyfin has no list. Not at first: it would be at the top and then move down.
    let alone = true;
    let aloneTimer: number | null = null;

    // Primary sections are identified by their cards' data-type, not the (localized) title.
    const isPrimarySection = (el: Element | null): boolean => {
        const typed = el?.classList.contains('verticalSection') ? el.querySelector<HTMLElement>('[data-type]') : null;
        return PRIMARY_CARD_TYPES.includes(typed?.dataset.type?.toLowerCase() ?? '');
    };
    /** Other search scripts keep a permanent .noItemsMessage and hide it while there are results. */
    const isMessageShown = (page: Element, el: HTMLElement): boolean => {
        if (el.style.display === 'none') return false;
        if (el.classList.contains('jellyseerr-native-message-hidden')) return true;
        // Look past the Seerr-only class to see what the page itself shows (the observer watches no attributes).
        const filtered = page.classList.contains('je-search-seerr');
        if (filtered) page.classList.remove('je-search-seerr');
        const shown = window.getComputedStyle(el).display !== 'none';
        if (filtered) page.classList.add('je-search-seerr');
        return shown;
    };
    function restoreMessage(root: ParentNode): void {
        root.querySelectorAll('.jellyseerr-no-results-message').forEach(el => el.remove());
        root.querySelectorAll('.jellyseerr-native-message-hidden').forEach(el => el.classList.remove('jellyseerr-native-message-hidden'));
    }
    /** React owns the native message (and reuses it): never touch its children, hide it and add our own. */
    function standInFor(message: HTMLElement, page: Element, query: string): Element {
        message.classList.add('jellyseerr-native-message-hidden');
        let own = page.querySelector('.jellyseerr-no-results-message');
        if (!own) {
            own = document.createElement('div');
            own.className = 'noItemsMessage centerMessage jellyseerr-no-results-message';
        }
        // Write only on change: the observer watches this subtree.
        const text = JE.t('jellyseerr_no_results_jellyfin', { query });
        if (own.textContent !== text) own.textContent = text;
        if (own.previousElementSibling !== message) message.after(own);
        return own;
    }

    /** Puts the row where it belongs now; changes nothing when it is there. */
    function place(page: Element): void {
        if (!row) return;
        const { section, query, waiting } = row;
        const put = (move: () => void): void => {
            // (Jellyfin's scroller adds its two arrows each time it enters the page.)
            section.querySelectorAll('.emby-scrollbuttons').forEach(arrows => arrows.remove());
            move();
        };
        const show = (shown: boolean): void => { if ((section.style.display !== 'none') !== shown) section.style.display = shown ? '' : 'none'; };

        const message = [...page.querySelectorAll<HTMLElement>('.noItemsMessage:not(.jellyseerr-no-results-message)')].find(el => isMessageShown(page, el));
        if (message) {
            const before = waiting ? message : standInFor(message, page, query);
            if (section.previousElementSibling !== before) put(() => before.after(section));
            show(true);
            return;
        }
        restoreMessage(page);
        const lastPrimary = [...page.querySelectorAll('.verticalSection:not(.jellyseerr-section)')].filter(isPrimarySection).pop();
        const list = page.querySelector('.searchResults, [class*="searchResults"], .padded-top.padded-bottom-page');
        if (lastPrimary) {
            // (Taken out with the old list, it still is beside that list's sections.)
            if (!section.isConnected || !isPrimarySection(section.previousElementSibling)) put(() => lastPrimary.after(section));
        } else if (list) {
            if (list.lastElementChild !== section) put(() => list.append(section));
        } else if (section.parentElement !== page) {
            put(() => page.append(section));
        }
        // Jellyfin is loading, or shows suggestions because there is no search: the row stays in the page, out of
        // sight, for what looks it up.
        show(!!lastPrimary || !!list || (alone && !waiting && !page.querySelector('.searchSuggestions')));
    }

    function stopWatching(): void {
        watching?.observer.disconnect();
        watching = null;
    }
    function watch(page: Element): void {
        if (watching?.page === page) return;
        stopWatching();
        const observer = new MutationObserver(records => {
            if (!page.isConnected) { stopWatching(); return; }
            // What changes inside a card, or inside the row, says nothing about where the row sits.
            const section = row?.section;
            if (section?.isConnected && records.every(({ target }) => section.contains(target) || (target instanceof Element && target.closest('.card')))) return;
            place(page);
        });
        observer.observe(page, { childList: true, subtree: true });
        watching = { page, observer };
    }
    /** A search has started: from now on its row waits for Jellyfin's list, for a while. */
    function waitForList(page: Element): void {
        stopWaiting();
        alone = false;
        aloneTimer = window.setTimeout(() => { stopWaiting(); place(page); }, LONE_ROW_AFTER_MS);
    }
    function stopWaiting(): void {
        if (aloneTimer !== null) window.clearTimeout(aloneTimer);
        aloneTimer = null;
        alone = true;
    }

    return {
        hold(build) {
            const page = document.querySelector('#searchPage');
            if (!page) return;
            const last = page.querySelector<HTMLElement>('.jellyseerr-section');
            const section = last?.querySelector('.card') ? last : build();
            if (section !== last) last?.remove();
            row = { section, query: '', waiting: true };
            section.classList.add('jellyseerr-row-waiting');
            section.setAttribute('aria-busy', 'true');
            restoreMessage(page);
            waitForList(page);
            place(page);
            watch(page);
        },
        show(section, query) {
            const page = document.querySelector('#searchPage');
            if (!page) return;
            const [last, ...others] = page.querySelectorAll('.jellyseerr-section');
            others.forEach(el => el.remove());
            // (An answer that was there at once: nothing was held for it.)
            if (!row?.waiting) waitForList(page);
            row = { section, query, waiting: false };
            if (last instanceof HTMLElement && last.style.display !== 'none') last.replaceWith(section);
            else last?.remove();
            place(page);
            watch(page);
        },
        clear() {
            row = null;
            stopWatching();
            stopWaiting();
            document.querySelectorAll('.jellyseerr-section').forEach(el => el.remove());
            restoreMessage(document);
        }
    };
}
