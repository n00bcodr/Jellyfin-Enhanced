// The list of the 'client-paged' machine: one fetched list (a person's titles), filtered and sorted here and drawn chunk
// by chunk.
import { filterOf, type SeerrDiscoveryHost } from '../host-discovery';
import { sortResults } from './domain';
import type { SeerrResult } from './types';

export interface ClientListOptions { readonly key: string; readonly pageSize: number; readonly cardClass: string }

export function createClientList(JE: SeerrDiscoveryHost, { key, pageSize, cardClass }: ClientListOptions) {
    const filter = () => filterOf(JE);
    /** Null: nothing has been fetched for this page. */
    let all: SeerrResult[] | null = null;
    let withRequests: (<T>(answer: T) => T) | null = null;
    let current: SeerrResult[] = [];
    let drawn = 0;
    // Bumped when the list is drawn from the top: a chunk being built is dropped.
    let epoch = 0;

    const latest = (): SeerrResult[] => (all ? (withRequests ? withRequests({ results: all }).results : all) : []);
    function results(mode: string): SeerrResult[] {
        const facade = filter();
        // A person's titles are filtered here, by the section's further filters.
        const sorted = sortResults(facade.keepByFilters(key, latest()), facade.getSortMode(key));
        if (mode === 'movies' || mode === 'tv') return facade.filterByMediaType(sorted, mode);
        // Mixed mode interleaves TV and movies for a balanced display.
        return facade.interleaveArrays(sorted.filter(item => item.mediaType === 'tv'),
            sorted.filter(item => item.mediaType === 'movie'));
    }
    /** The result set for a mode, falling back to everything when the mode has nothing (not where the further filters leave nothing: the section then says so). */
    function resultsForMode(mode: string): SeerrResult[] {
        const found = results(mode);
        return found.length === 0 && all && all.length > 0 && !filter().hasMoreFilters(key) ? latest() : found;
    }
    const more = (): boolean => drawn < current.length;

    return {
        fetched: (): boolean => all !== null,
        epoch: (): number => epoch,
        drawn: (): number => drawn,
        /** Takes a fetched list. What is drawn of it says `restart`, `append` or `align`. */
        take(items: SeerrResult[], fromNow = JE.jellyseerrAPI?.answerFromNow?.()): void { all = items; withRequests = fromNow ?? null; },
        clear(): void { all = null; withRequests = null; current = []; drawn = 0; },
        /**
         * The first chunk that yields a card: a run of owned or hidden titles at the top of a filmography is not an empty
         * filmography. The scroll engine loads the rest. Returns whether there is more.
         */
        start(mode: string): { readonly fragment: DocumentFragment; readonly more: boolean } {
            current = resultsForMode(mode);
            drawn = 0;
            let fragment = document.createDocumentFragment();
            while (fragment.childNodes.length === 0 && more()) {
                const chunk = current.slice(drawn, drawn + pageSize);
                fragment = filter().createCardsFragment(chunk, { cardClass });
                drawn += chunk.length;
            }
            return { fragment, more: more() };
        },
        /** Rebuilds the list from the top for a filter or sort change; returns whether there is more. */
        restart(container: HTMLElement, mode: string): boolean {
            epoch++;
            JE.jellyseerrUI?.releasePosters?.(container);
            container.replaceChildren();
            current = resultsForMode(mode);
            const chunk = current.slice(0, pageSize);
            const fragment = filter().createCardsFragment(chunk, { cardClass });
            if (fragment.childNodes.length > 0) container.appendChild(fragment);
            drawn = chunk.length;
            return more();
        },
        /** As much of the list as is drawn, as it reads now, card by card in place; returns whether there is more. */
        align(container: HTMLElement, mode: string): boolean {
            epoch++;
            current = resultsForMode(mode);
            drawn = Math.min(Math.max(drawn, pageSize), current.length);
            filter().correctCards(container, current.slice(0, drawn), { cardClass, whole: true });
            return more();
        },
        /**
         * The next chunk, the cards in view at once and the rest in slices. The chunk counts as consumed
         * only once it is in: a card that fails to build takes the chunk out again and the retry renders
         * the same chunk instead of skipping it. Returns whether there is more; null when it was given up.
         */
        async append(container: HTMLElement | null, mode: string, size: number, signal: AbortSignal | undefined): Promise<boolean | null> {
            if (!container) return null;
            current = resultsForMode(mode);
            const chunk = current.slice(drawn, drawn + size);
            if (chunk.length === 0) return false;
            const mine = epoch;
            const isCurrent = () => mine === epoch && !signal?.aborted;
            await filter().appendCards(container, chunk, { cardClass, isCurrent });
            // A reset or navigation during the build owns the pagination state now.
            if (!isCurrent()) return null;
            drawn += chunk.length;
            return more();
        }
    };
}
