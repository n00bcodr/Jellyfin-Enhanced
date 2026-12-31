// A discovery controller's section: built around its header, put in its place on the page, and the row
// that says a lookup failed. The parts come from JE.discoverySection, read at call time: the controller
// is bundled apart from it.
import { filterOf, sectionOf, type SeerrDiscoveryHost } from '../host-discovery';
import { createSay } from './say';
import type { FilterChange, SectionPage, SortChange } from './types';

/** How long a list section is put back after the list page drops it while it settles. */
const KEEP_ATTACHED_MS = 6000;

export interface ChassisOptions {
    readonly key: string;
    readonly page: SectionPage;
    /** The client-paged machine (a person's titles), whose further filters differ from a feed's. */
    readonly personScope: boolean;
}

export function createSectionChassis(JE: SeerrDiscoveryHost, { key, page, personScope }: ChassisOptions) {
    const label = createSay(JE);
    let keepAttachedSequence = 0;

    /** The section with its header (the title, then a row with the filter and sort controls). `name`: the name the title is about. */
    function createSectionContainer(title: string, showFilter: boolean, onFilterChange: FilterChange, onSortChange: SortChange,
        name?: string): HTMLElement {
        const header = filterOf(JE).createSectionHeader(title, key, showFilter, onFilterChange, onSortChange, name,
            personScope ? 'person' : 'feed');
        return sectionOf(JE).buildSection({ key, page, header });
    }

    /** The header made again, over the list as it is: its words, and what it says of the list, are those of now. */
    function renewHeader(section: HTMLElement, title: string, onFilterChange: FilterChange, onSortChange: SortChange, name?: string): void {
        const former = section.querySelector('.jellyseerr-discovery-header');
        const header = createSectionContainer(title, !!former?.hasAttribute('data-has-filter'), onFilterChange, onSortChange, name).firstElementChild;
        if (!former || !header) return;
        const kinds = former.getAttribute('data-je-kinds');
        if (kinds !== null) header.setAttribute('data-je-kinds', kinds);
        const keyed = [...former.querySelectorAll('button')].findIndex(button => button === document.activeElement);
        former.replaceWith(header);
        if (keyed >= 0) header.querySelectorAll('button')[keyed]?.focus();
        sectionOf(JE).attachJoin(section, page === 'list');
    }

    /** Puts the section in its place on the page (see JE.discoverySection.placeSection). */
    function placeInPage(anchor: HTMLElement, section: HTMLElement): boolean {
        return sectionOf(JE).placeSection(anchor, section, page);
    }

    /** Places the section; its header keeps to the top of the screen, just under Jellyfin's own, while it is read. */
    function place(anchor: HTMLElement, section: HTMLElement): boolean {
        if (!placeInPage(anchor, section)) return false;
        section.style.setProperty('--jellyseerr-sticky-top', `${Math.max(0, Math.round(JE.helpers?.getHeaderBottom?.() ?? 0))}px`);
        return true;
    }

    /** A section that says Seerr did not answer, with a button to try again. */
    function buildRetrySection(onAction: () => void): HTMLElement {
        return sectionOf(JE).buildRetrySection(key, label('discovery_load_failed', 'Seerr did not answer.'),
            label('discovery_retry', 'Try again'), onAction);
    }

    /** The cards that hold a list section's place until its first page lands. */
    function placeholders(cardClass: string): DocumentFragment {
        const parts = sectionOf(JE);
        return parts.buildPlaceholderCards(parts.PLACEHOLDER_CARDS, cardClass);
    }

    /**
     * The list page may still be settling when the section goes in (as soon as it has titles of its own). If a re-render drops the section in the first seconds, put it back (`shownView`: the page the router showed).
     */
    function keepAttached(section: HTMLElement, listPage: HTMLElement, signal: AbortSignal, shownView: () => HTMLElement | null): void {
        // Unique id per call: a stale handle unsubscribing a shared id would drop the successor's.
        const handle = JE.helpers?.onBodyMutation?.(`jellyseerr-${key}-discovery-keepattached-${++keepAttachedSequence}`, () => {
            // (Taken out with nothing in it, it is no longer wanted.)
            if (signal.aborted || !(section.matches('.je-retry-row') || section.querySelector('.card, .jellyseerr-filters-none'))) return;
            const detached = !section.isConnected;
            if (!detached && !section.closest('.page.hide')) return;
            // (Not the section's own list: the page's.)
            const own = (lists: Iterable<HTMLElement> = []) => [...lists].find(list => !list.closest('.jellyseerr-discovery-section'));
            const container = own(shownView()?.querySelectorAll<HTMLElement>('.itemsContainer')) ??
                own(document.querySelectorAll<HTMLElement>('.page:not(.hide) .itemsContainer')) ??
                own(document.querySelectorAll<HTMLElement>('.libraryPage:not(.hide) .itemsContainer')) ?? listPage;
            if (!container.closest('.page, .libraryPage')?.contains(section)) placeInPage(container, section);
        });
        if (!handle) return;
        const stop = () => { clearTimeout(timer); signal.removeEventListener('abort', stop); handle.unsubscribe(); };
        const timer = setTimeout(stop, KEEP_ATTACHED_MS);
        signal.addEventListener('abort', stop, { once: true });
    }

    return { createSectionContainer, renewHeader, placeInPage, place, buildRetrySection, placeholders, keepAttached };
}
