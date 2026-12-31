/** Jellyfin's older pages (Home, lists, details) draw an answer once and keep it on the page: they are brought up to date here. */
import { keepPlace } from '../../core/ui/keep-place';
import type { LoaderNamespace } from '../../host/bootstrap-pages-host';
import { detailsViews, drawRow, itemRows, showFresh, type ItemRow } from '../../host/jellyfin-pages-host';
import { after } from './page-update';

const PICTURES = '.cardImageContainer, .listItemImage';

const plain = (text: unknown): string => String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

type Item = { Id?: unknown; Name?: unknown } | null | undefined;
/** Whether a card shows the item as the server describes it now: its name, and each picture by the tag in its address. */
function shows(card: HTMLElement, item: Item): boolean {
    const text = plain(card.textContent), all = JSON.stringify(item);
    return card.dataset.id === item?.Id && (!text || text.includes(plain(item?.Name))) && [...card.querySelectorAll<HTMLElement>(PICTURES)].every(picture =>
        [...`${picture.dataset.src ?? ''} ${picture.getAttribute('style') ?? ''}`.matchAll(/[?&]tag=([^&"')\s]+)/g)].every(([, tag = '']) => all.includes(JSON.stringify(decodeURIComponent(tag)))));
}

/** Whether drawing the row again would change it. Cards that JE hides are on the page, but not in the answer. */
export function isCurrent(row: HTMLElement, items: readonly Item[]): boolean {
    const shown: HTMLElement[] = [], hidden = new Set<unknown>();
    for (const card of row.querySelectorAll<HTMLElement>('.card[data-id], .listItem[data-id]')) {
        if (getComputedStyle(card).display === 'none') hidden.add(card.dataset.id);
        else shown.push(card);
    }
    const wanted = items.filter(item => !hidden.has(item?.Id));
    return (hidden.size ? shown.length <= wanted.length : shown.length === wanted.length) && shown.every((card, index) => shows(card, wanted[index]));
}

async function refreshRow(row: ItemRow): Promise<void> {
    // One out of sight asks by itself once it is shown.
    if (!row.childElementCount && row.paused !== false) { row.needsRefresh = true; return; }
    const answer = await row.fetchData();
    const items = (answer as { Items?: unknown } | null | undefined)?.Items ?? answer;
    const top = scrollY;
    if (Array.isArray(items) && row.isConnected && !isCurrent(row, items as Item[])) await drawRow(row, answer);
    // A list that is not drawn has to hear that its answer came all the same, or it goes on loading.
    else row.afterRefresh?.(answer);
    // It takes the page to its top, which may be another page by now.
    if (row.afterRefresh) scrollTo(0, top);
}

const isTyping = (view: HTMLElement): boolean => {
    const active = document.activeElement;
    return active instanceof HTMLElement && view.contains(active) && (active.isContentEditable || active.matches('textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"])'));
};

export function createOpenPages(JE: LoaderNamespace) {
    /** What a details page draws last (its episodes, similar titles) is there by then, or does not come. */
    const SETTLED_MS = 4000;
    const TYPING_MS = 1000;
    /** The page somebody goes to has come first. */
    const LEFT_MS = 2000;
    /** Details pages out of sight that were drawn before the last change. */
    const old = new WeakSet<Element>();
    /** Rows that may be out of date, though nobody can see it. */
    let rowsLater: boolean | undefined;

    /**
     * Has a details page ask for its item and draw it again. Everything stays in its place until its new content is there;
     * `cover`: unseen until then.
     */
    function drawAgain(view: HTMLElement, cover: boolean): void {
        const lifetime = new AbortController(), putBack = keepPlace(view, lifetime.signal);
        const drawn = new Set<Node>(), covered = new Set<HTMLElement>();
        const unseen = (part: HTMLElement): void => { part.style.opacity = '0'; covered.add(part); };
        const seen = (part: HTMLElement): void => { if (covered.delete(part)) part.style.removeProperty('opacity'); };
        const title = view.querySelector('.nameContainer');
        let titled = false;
        const observer = new MutationObserver(records => {
            for (const { target } of records) drawn.add(target);
            for (const part of covered) if (drawn.has(part)) seen(part);
            if (titled || !title || !drawn.has(title)) return;
            titled = true;
            if (cover) {
                // The title comes with everything the item says itself; its lists follow one by one.
                for (const list of view.querySelectorAll<HTMLElement>('.itemsContainer')) if (list.childElementCount && !drawn.has(list)) unseen(list);
                seen(view);
            }
            JE.core.navigation?.replayViewShow?.(view);
            putBack();
        });
        observer.observe(view, { childList: true, subtree: true });
        if (cover) unseen(view);
        showFresh(view);
        after(SETTLED_MS, () => {
            observer.disconnect();
            for (const part of covered) seen(part);
            if (!view.classList.contains('hide')) putBack();
            lifetime.abort();
        });
    }

    function redrawDetails(concerned?: (page: HTMLElement) => boolean): void {
        for (const view of detailsViews(true)) {
            if (concerned && !concerned(view)) continue;
            // Somebody writes there (a review): when they are done.
            if (isTyping(view)) after(TYPING_MS, () => { redrawDetails(concerned); });
            else drawAgain(view, false);
        }
        if (concerned) markOld(concerned);
    }

    function markOld(concerned?: (page: HTMLElement) => boolean): void {
        for (const view of detailsViews(false)) {
            if (old.has(view) || (concerned && !concerned(view))) continue;
            old.add(view);
            // Jellyfin's own handler comes first: it was there before.
            view.addEventListener('viewshow', event => {
                old.delete(view);
                if ((event as CustomEvent<{ isRestored?: boolean } | null>).detail?.isRestored) drawAgain(view, true);
            }, { once: true });
        }
    }

    function askRows(onlyEmpty?: boolean): void {
        rowsLater = onlyEmpty;
        for (const row of itemRows()) if (!onlyEmpty || !row.childElementCount) refreshRow(row).catch(() => undefined);
    }

    return {
        /**
         * `onceLeft`: what the rows hold too much is hidden on the page, so they can wait until somebody goes elsewhere. Not one without cards: it may
         * wait for a request that was given up for a new one, and Jellyfin's library tells it of that only once (`drop`).
         */
        askAgain(onceLeft?: boolean): void {
            askRows(onceLeft);
            markOld();
        },
        left(): void { if (rowsLater) after(LEFT_MS, () => { if (rowsLater) askRows(); }); },
        redrawDetails
    };
}
