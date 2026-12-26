import type { NavigationState } from './types';

// Which page was showing when a navigation started, and which one the router showed: what tells a section the page it
// belongs on from the old one, which stays visible for a moment. Every section keeps this record; discovery-entry.ts
// keeps one from the first Seerr page on, and a section that loads later starts from it.

const NAVIGATION_EVENTS = ['je:navigate', 'hashchange', 'popstate'] as const;

/** Cheap signature of what a list shows; React may reuse child nodes, so compare content, not identity. */
export function listSignature(page: Element | null): string {
    const container = page?.querySelector('.itemsContainer');
    if (!container) return '';
    const first = container.firstElementChild;
    const label = first?.getAttribute('data-id') || first?.getAttribute('data-index') ||
        first?.textContent?.trim().slice(0, 40) || '';
    return `${container.childElementCount}|${label}`;
}

/** @param pageHash The page's address without a section's own filters. @param from What an earlier record holds. */
export function createNavigationRecord(pageHash: () => string, from?: NavigationState) {
    const seen: { -readonly [K in keyof NavigationState]: NavigationState[K] } = from ? { ...from } : {
        visibleAtNavigation: null, visibleContentAtNavigation: '', snapshotHash: null, shownView: null, shownViewHash: null
    };

    /**
     * Records the page showing the moment a navigation is announced, on the raw events before the
     * router reacts: the deduplicated navigate callback can run after pages were already swapped.
     */
    function snapshotVisiblePage(): void {
        if (pageHash() === seen.snapshotHash) return; // Same navigation, second event.
        seen.snapshotHash = pageHash();
        seen.visibleAtNavigation = document.querySelector('.page:not(.hide)');
        seen.visibleContentAtNavigation = listSignature(seen.visibleAtNavigation);
    }
    /** The page the router showed. On Back it fires before popstate, so it is kept with the address it was shown for. */
    function showed(element: unknown): void {
        if (!(element instanceof HTMLElement)) return;
        seen.shownView = element;
        seen.shownViewHash = pageHash();
    }
    const onViewShow = (event: Event): void => showed(event.target);

    return {
        showed,
        state: (): NavigationState => ({ ...seen }),
        /** The view the router showed for the address as it is now, while it is still showing. */
        shownNow: (): HTMLElement | null => seen.shownView?.isConnected && !seen.shownView.classList.contains('hide')
            && seen.shownViewHash === pageHash() ? seen.shownView : null,
        /** Whether a page is still the one the navigation started from, holding what it held then. */
        isStale: (page: Element | null | undefined): boolean =>
            !!page && page === seen.visibleAtNavigation && listSignature(page) === seen.visibleContentAtNavigation,
        /** Starts recording; returns what stops it. */
        listen(): () => void {
            for (const type of NAVIGATION_EVENTS) window.addEventListener(type, snapshotVisiblePage, true);
            document.addEventListener('viewshow', onViewShow, true);
            return () => {
                for (const type of NAVIGATION_EVENTS) window.removeEventListener(type, snapshotVisiblePage, true);
                document.removeEventListener('viewshow', onViewShow, true);
            };
        }
    };
}
