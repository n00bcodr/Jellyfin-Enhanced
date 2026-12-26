import { discoveryContext, type SeerrDiscoveryHost } from '../host-discovery';
import { openableItemId } from '../core/library-item';
import { mediaInfoOf, resultKey, selectCardResults } from './domain';
import type { AppendCardsOptions, CorrectCardsOptions, SeerrResult } from './types';

/** What of a result its card shows, to tell whether two answers draw the same card: not how popular it is, which changes by the day. */
const looksOf = (item: SeerrResult): string =>
    JSON.stringify({ ...item, popularity: 0, voteCount: 0, voteAverage: Number(item.voteAverage || 0).toFixed(1) });

export function createCardRendering(JE: SeerrDiscoveryHost) {
    const scroll = JE.seamlessScroll;
    if (!scroll?.appendInSlices || !scroll.cardsInView) throw new Error('The Seerr scroll engine is not loaded');
    // The scroll engine's (details/scroll/card-batches.ts), which Seerr search uses too, so they load with every Seerr page.
    const { appendInSlices, cardsInView } = scroll;

    /** The results a batch renders cards for: hidden, duplicate and excluded items are dropped. */
    function filterCardResults(results: SeerrResult[]): SeerrResult[] {
        const hiddenContent = discoveryContext(JE).peer('hiddenContent');
        const visible = hiddenContent ? hiddenContent.filterJellyseerrResults(results, 'discovery') : results;
        return selectCardResults(visible, {
            excludeLibrary: JE.pluginConfig?.JellyseerrExcludeLibraryItems === true,
            excludeBlocklisted: JE.pluginConfig?.JellyseerrExcludeBlocklistedItems === true,
            blockedStatus: JE.seerrStatus?.MEDIA.BLOCKED
        });
    }
    // What each card was made from.
    const drawnFrom = new WeakMap<Element, SeerrResult>();
    /** The shared Seerr card with the section's class, media type and in-library title link. */
    function createDiscoveryCard(item: SeerrResult, cardClass: string): HTMLElement | null {
        const card = JE.jellyseerrUI?.createJellyseerrCard?.(item, true, true);
        if (!card) return null;
        drawnFrom.set(card, item);
        card.classList.remove('portraitCard', 'overflowPortraitCard');
        card.classList.add(cardClass);
        card.setAttribute('data-media-type', String(item.mediaType));
        // On a person's titles: what the person did in this one, on a line of its own under the title.
        JE.discoveryRoles?.decorateCard?.(card, item);
        const id = openableItemId(mediaInfoOf(item));
        if (id) {
            card.setAttribute('data-library-item', 'true');
            card.setAttribute('data-jellyfin-media-id', id);
            card.classList.add('jellyseerr-card-in-library');
            const titleLink = card.querySelector<HTMLAnchorElement>('.cardText-first a');
            if (titleLink) {
                const name = String(item.title || item.name || '');
                titleLink.textContent = name;
                titleLink.title = name;
                titleLink.href = `#!/details?id=${encodeURIComponent(id)}`;
                titleLink.removeAttribute('target');
                titleLink.removeAttribute('rel');
            }
        }
        return card;
    }
    function createCardsFragment(results: SeerrResult[], options: { readonly cardClass?: string } = {}): DocumentFragment {
        const { cardClass = 'portraitCard' } = options;
        const fragment = document.createDocumentFragment();
        for (const item of filterCardResults(results)) {
            const card = createDiscoveryCard(item, cardClass);
            if (card) fragment.appendChild(card);
        }
        return fragment;
    }
    /** The same cards as createCardsFragment, with the ones in view appended at once. */
    function appendCards(container: HTMLElement, results: SeerrResult[], options: AppendCardsOptions = {}): Promise<number> {
        const { cardClass = 'portraitCard', isCurrent } = options;
        const items = filterCardResults(results);
        if (items.length === 0) return Promise.resolve(0);
        return appendInSlices(container, items, item => createDiscoveryCard(item, cardClass), {
            syncCount: cardsInView(container), isCurrent
        });
    }
    /** A new card in the place of one that reads differently now. One in use (its overview is open, the keys are in it) stays, and shows the new state the next time it is opened. */
    function redraw(card: Element, item: SeerrResult, cardClass: string): Element {
        const inUse = card.contains(document.activeElement) || !!card.querySelector('.jellyseerr-overview');
        const next = inUse ? null : createDiscoveryCard(item, cardClass);
        if (!next) { Object.assign(drawnFrom.get(card) ?? {}, item); return card; }
        card.replaceWith(next);
        return next;
    }
    /** Brings the cards of an older answer in line with a newer one. A title that reads the same keeps its card, and one that may not be shown any more loses it. */
    function correctCards(container: HTMLElement, results: SeerrResult[], options: CorrectCardsOptions = {}): void {
        const { cardClass = 'portraitCard', whole = false } = options;
        const answered = new Set(results.map(resultKey));
        const wanted = new Map(filterCardResults(results).map(item => [resultKey(item), item]));
        const cards = new Map<string, Element>();
        for (const card of Array.from(container.children)) {
            const drawn = drawnFrom.get(card);
            if (!drawn) continue;
            const key = resultKey(drawn), item = wanted.get(key);
            if (item) cards.set(key, looksOf(drawn) === looksOf(item) ? card : redraw(card, item, cardClass));
            else if (whole || answered.has(key)) card.remove();
        }
        let place = container.firstElementChild;
        for (const [key, item] of whole ? wanted : []) {
            const card = cards.get(key) ?? createDiscoveryCard(item, cardClass);
            if (card && card === place) place = place.nextElementSibling;
            else if (card) container.insertBefore(card, place);
        }
        // (Without a root: every poster that is no longer in the page.)
        JE.jellyseerrUI?.releasePosters?.();
    }
    return { createCardsFragment, appendCards, correctCards, appendInSlices, cardsInView };
}
