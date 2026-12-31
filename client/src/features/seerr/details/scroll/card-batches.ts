import { cardsNeeded, reach } from './seamless-scroll';

// A load can bring 80-160 cards, and building them in one go was one long task. The cards that
// land where the viewer can see them (or within half a screen) are built and appended at once.
// The rest, which the scroll engine renders well below the fold, is built off-document in slices
// with the browser free in between, then appended in one go: every frame changing the page costs a
// share proportional to the whole page, and appending slice by slice would pay that once per slice.
const BUILD_SLICE_MS = 8;

/** What the batches use of the Seerr cards, read at call time. */
export interface CardBatchHost {
    jellyseerrUI?: { releasePosters?(root?: ParentNode): void } | undefined;
}
export interface AppendSliceOptions {
    /** Cards that must be appended at once: the ones in view (see cardsInView). */
    readonly syncCount?: number;
    /** False once the batch is superseded (a navigation, another sort): the cards not appended yet are dropped. */
    readonly isCurrent?: (() => boolean) | undefined;
}

/** Task-queue yield (no timer clamping, no throttling in hidden tabs). */
function createYield(): () => Promise<void> {
    if (typeof MessageChannel === 'undefined') return () => new Promise(resolve => setTimeout(resolve, 0));
    const channel = new MessageChannel();
    const waiters: Array<() => void> = [];
    channel.port1.onmessage = () => waiters.shift()?.();
    return () => new Promise(resolve => { waiters.push(resolve); channel.port2.postMessage(null); });
}
function firstSizedBox(elements: Array<Element | null>): DOMRect | null {
    for (const element of elements) {
        const box = element?.getBoundingClientRect();
        if (box && box.width > 0 && box.height > 0) return box;
    }
    return null;
}

export function createCardBatches(JE: CardBatchHost) {
    const yieldToBrowser = createYield();

    /**
     * How many cards appended to `container` would land within half a screen of view, which must
     * go in at once so nothing pops in where the viewer is looking. May be Infinity: a container in
     * view holding no card to measure takes the whole batch.
     */
    function cardsInView(container: HTMLElement, options: { readonly horizontal?: boolean } = {}): number {
        if (!container.isConnected) return 0;
        const rect = container.getBoundingClientRect();
        if (options.horizontal) {
            // An empty track measures zero high while its row is on screen: judge the row instead.
            const row = firstSizedBox([container, container.closest('.emby-scroller'), container.closest('.verticalSection')]);
            if (!row || row.bottom <= 0 || row.top >= window.innerHeight) return 0;
            let last = container.lastElementChild;
            while (last && !last.classList.contains('card')) last = last.previousElementSibling;
            const end = last ? reach(last.getBoundingClientRect()).to : reach(rect).from;
            const gapPx = window.innerWidth * 1.5 - end;
            return gapPx > 0 ? cardsNeeded(container, { deficitPx: gapPx, horizontal: true }, Infinity) : 0;
        }
        const gapPx = window.innerHeight * 1.5 - rect.bottom;
        return gapPx > 0 ? cardsNeeded(container, { deficitPx: gapPx }, Infinity) : 0;
    }
    /**
     * Appends cards: the first `syncCount` at once, the rest built in slices and appended together.
     * The promise settles once every card is in, so a caller reporting to the scroll engine measures
     * the whole batch. A card that fails to build rejects with the batch taken out again; a dropped
     * batch keeps the cards already appended. Either way posters of cards left out are released.
     */
    async function appendInSlices<T>(container: HTMLElement, items: readonly T[], createCard: (item: T) => HTMLElement | null,
        options: AppendSliceOptions = {}): Promise<number> {
        const { syncCount = 0, isCurrent = () => true } = options;
        const iterator = items[Symbol.iterator]();
        let next = iterator.next();
        const build = (fragment: DocumentFragment, minCount: number, budgetMs: number): number => {
            const start = performance.now();
            let count = 0;
            while (!next.done && (count < minCount || performance.now() - start < budgetMs)) {
                const card = createCard(next.value);
                next = iterator.next();
                if (card) { fragment.appendChild(card); count++; }
            }
            return count;
        };
        let pending = document.createDocumentFragment();
        let syncCards: Element[] = [];
        let settled = false;
        try {
            let appended = 0;
            if (syncCount > 0) {
                appended = build(pending, syncCount, 0);
                if (appended > 0) {
                    syncCards = Array.from(pending.children);
                    container.appendChild(pending);
                }
                pending = document.createDocumentFragment();
            }
            let built = build(pending, 0, BUILD_SLICE_MS);
            while (!next.done) {
                await yieldToBrowser();
                if (!isCurrent()) {
                    settled = true;
                    return appended;
                }
                built += build(pending, 1, BUILD_SLICE_MS);
            }
            if (built > 0) container.appendChild(pending);
            settled = true;
            return appended + built;
        } finally {
            // Stop watching the posters of cards that never made it in.
            if (pending.firstChild) JE.jellyseerrUI?.releasePosters?.(pending);
            if (!settled && syncCards.length > 0) {
                syncCards.forEach(card => card.remove());
                JE.jellyseerrUI?.releasePosters?.();
            }
        }
    }
    return { cardsInView, appendInSlices };
}
export type CardBatches = ReturnType<typeof createCardBatches>;
