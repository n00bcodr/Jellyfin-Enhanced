import { libraryId } from './ids';

/** Library cards as jellyfin-web draws them. */

const CARD = '.card[data-id]';
/** Jellyfin keeps hidden pages in the document for Back. */
const HIDDEN = '.page.hide, .view.hide, [hidden]';
/** The details page's poster is a card too; its ring is the details surface's. */
const POSTER = '.detailImageContainer';
const CARD_TYPES: ReadonlySet<string> = new Set(['Movie', 'Series', 'Season', 'Episode']);

export const isHidden = (element: Element): boolean => element.closest(HIDDEN) !== null;

/** A card's item id, or null. */
export const cardId = (card: Element): string | null => libraryId(card.getAttribute('data-id'));

/** Whether titles of a card's type can have a download. */
export const canDownload = (card: Element): boolean => CARD_TYPES.has(card.getAttribute('data-type') ?? '');

/** The element the ring is drawn over: the card's image box. */
export const ringHost = (card: Element): Element | null =>
    card.querySelector('.cardImageContainer') ?? card.querySelector('.cardScalable');

/** A card's ring, if it has one. */
export const ringOf = (card: Element): Element | null => ringHost(card)?.querySelector(':scope > .je-arr-art') ?? null;

/** The library cards of the shown views. */
export function visibleCards(): Element[] {
    const pages = [...document.querySelectorAll('.page:not(.hide)')];
    const roots: readonly ParentNode[] = pages.length ? pages : [document];
    return roots.flatMap(root => [...root.querySelectorAll(CARD)]).filter(card => !isHidden(card) && !card.closest(POSTER));
}

/** Whether DOM changes added a card to a shown view. */
export function addedCard(records: readonly MutationRecord[]): boolean {
    return records.some(({ target, addedNodes }) => !(target instanceof Element && isHidden(target))
        && [...addedNodes].some(node => node instanceof Element && (node.matches(CARD) || node.querySelector(CARD) !== null)));
}
