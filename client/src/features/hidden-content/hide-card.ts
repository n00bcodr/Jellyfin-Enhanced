import { host } from './host';
import { keepMeasured, stepPastHidden } from '../shared/scroller';

const ROWS_STYLE_ID = 'je-hidden-rows-style';
const ROWS = ['.verticalSection', '.section', '.homeSection'];
/** On a row whose every card is hidden, where the browser has no :has(). */
const EMPTY_ROW = 'je-hidden-row';
const hasHas = (): boolean => typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('selector(:has(*))');
/** A page somebody left that Jellyfin keeps in the document (up to three), as it was, for the way back. */
const LEFT_PAGE = '.mainAnimatedPage.hide';
/** Ends the look at each page shown (cardsShown); there while one is needed. */
let unwatch: (() => void) | void;

const watched = new WeakSet<Element>();

/** Marks the rows a card is in while all their cards are hidden: now, and whenever a card comes, goes or changes. */
function followRows(card: Element): void {
    for (let row = card.closest(ROWS.join()); row; row = row.parentElement?.closest(ROWS.join()) ?? null) {
        if (watched.has(row)) continue;
        watched.add(row);
        const followed = row;
        const mark = () => {
            const hidden = followed.querySelector('.card.je-hidden');
            const empty = !!hidden && !followed.querySelector('.card:not(.je-hidden)');
            // (Asked first: an engine that wrote the same class again would call this again, without end.)
            if (followed.classList.contains(EMPTY_ROW) !== empty) followed.classList.toggle(EMPTY_ROW);
            if (hidden) return;
            // Nothing is hidden here any more. The next card that is starts it again.
            watcher.disconnect();
            watched.delete(followed);
        };
        const watcher = new MutationObserver(mark);
        watcher.observe(row, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
        mark();
    }
}

/** A style sheet of ours in the page's head, unless it is there. */
export function putStyle(id: string, css: string): void {
    if (!document.getElementById(id)) document.head.append(Object.assign(document.createElement('style'), { id, textContent: css }));
}

/**
 * On a TV whoever closes a menu or a window gives the focus back to the card it was opened from. One that is hidden by
 * then cannot have it, and the remote would start again at the top of the page. So the first that takes it has it: the
 * card itself, the next ones of its row, those before it, and then the same on the page. (One on a tab that is not open,
 * as Favorites beside Home, does not take it, nor does a card of another plugin's that is no control.)
 */
function passFocusOn(card: HTMLElement): void {
    if (!host.JellyfinEnhanced.core?.ui?.isTvLayout?.()) return;
    card.focus = (options) => {
        [ROWS.join(), '.page'].flatMap((area) => {
            const cards = [...card.closest(area)?.querySelectorAll<HTMLElement>('.card') ?? []], at = cards.indexOf(card);
            return [...cards.slice(at), ...cards.slice(0, at).reverse()];
        }).some((other) => {
            // (One that was hidden just now is still the focused one until the next frame.)
            if (!other.getClientRects().length) return false;
            HTMLElement.prototype.focus.call(other, options);
            return other === document.activeElement;
        });
    };
    if (card.contains(document.activeElement)) card.focus();
}

/**
 * Takes a card of Jellyfin's off the page. A row whose every card is hidden goes with its heading (#1096), and is back
 * with its next card; a row without cards is still loading. Without :has() (Chrome before 105, Firefox before 121) script
 * marks such a row.
 *
 * The rule for the rows comes with the first hidden card, not with the page: a `:not()` inside a `:has()` makes Chromium
 * check every `:has()` of the page again for each element that comes or goes, so each poster image that arrived had all
 * the tags of its poster styled again, for people who hide nothing too. It goes with the last one: shown again, or gone
 * with its page or row (cardsShown).
 */
export function hideCard(card: Element): void {
    card.classList.add('je-hidden');
    // (An episode in a list is no card: no row goes with it.)
    if (!card.classList.contains('card')) return;
    document.addEventListener('click', stepPastHidden, true);
    // Jellyfin does not see that a card goes or comes back: the row kept its arrows beside a rest that fits.
    keepMeasured(card);
    passFocusOn(card as HTMLElement);
    if (!hasHas()) followRows(card);
    if (document.getElementById(ROWS_STYLE_ID)) return;
    // Leaving a page tells nothing of its cards: looked at when the next one is shown.
    unwatch ??= host.JellyfinEnhanced.helpers?.onViewPage?.(cardsShown);
    cardsShown();
}

/**
 * After cards were hidden or shown again, or a page was left or come back to: the rule for the rows is there while a page
 * that can be seen has a hidden card. One on a page Jellyfin keeps needs none until that page is shown again, with its
 * cards as they were; so the pages are looked at until no hidden card is left at all.
 */
export function cardsShown(): void {
    const hidden = Array.from(document.querySelectorAll('.card.je-hidden'));
    if (hidden.every((card) => card.closest(LEFT_PAGE))) document.getElementById(ROWS_STYLE_ID)?.remove();
    else putStyle(ROWS_STYLE_ID, (hasHas() ? ROWS.map((row) => `${row}:has(.card.je-hidden):not(:has(.card:not(.je-hidden)))`).join() : `.${EMPTY_ROW}`) + '{display:none!important}');
    if (hidden.length) return;
    document.removeEventListener('click', stepPastHidden, true);
    unwatch?.();
    unwatch = undefined;
}
