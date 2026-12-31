import { CARD_IMAGE_SELECTOR } from './state';

// What the page says of a card image (scan.ts): whether it is new, which item it is of, and where its tags go.

/** Past this many added roots the whole page is looked through instead (one pass then costs less than a query per root). */
const ADDED_ROOTS_MAX = 256;
/**
 * What JE itself adds to a card when it draws its tags: the tag host (resolveRenderTarget, layout ensureHost)
 * and the caption strip under the image (layout ensureOutlet), with the chips in them.
 */
const OWN_TAG_NODES = '.je-tag-host, .je-tag-caption';

/** Whether a mutation record only added JE's own tag nodes: each is a tag host or caption strip, or the record is inside one. */
function addsOnlyOwnTagNodes(record: MutationRecord): boolean {
    for (const node of record.addedNodes) {
        if (node instanceof Element && node.matches(OWN_TAG_NODES)) continue;
        return record.target instanceof Element && !!record.target.closest(OWN_TAG_NODES);
    }
    return true;
}

/** The card images in what a batch added to the page, each once; null when it added too many pieces to look into one by one. */
export function addedCardImages(records: readonly MutationRecord[]): Set<HTMLElement> | null {
    const images = new Set<HTMLElement>();
    let roots = 0;
    for (const record of records) {
        if (record.addedNodes.length === 0 || addsOnlyOwnTagNodes(record)) continue;
        for (const node of record.addedNodes) {
            if (!(node instanceof HTMLElement) || !node.isConnected) continue;
            if (++roots > ADDED_ROOTS_MAX) return null;
            if (node.matches(CARD_IMAGE_SELECTOR)) images.add(node);
            if (node.firstElementChild) for (const image of node.querySelectorAll<HTMLElement>(CARD_IMAGE_SELECTOR)) images.add(image);
        }
    }
    return images;
}

/** Whether a card image is in a card or list row hidden by Hidden Content. */
export function isHiddenCard(el: HTMLElement): boolean {
    return !!el.closest('.card')?.classList.contains('je-hidden')
        || !!el.closest('.listItem')?.classList.contains('je-hidden');
}
/** The part of a card that holds its image and its tags. */
export const ownerOf = (el: HTMLElement): HTMLElement => el.closest<HTMLElement>('.cardScalable') || el;
export const hasTagHost = (el: HTMLElement): boolean => Array.from(ownerOf(el).children).some((c) => c.classList.contains('je-tag-host'));

/** The item id in an image URL (".../Items/<id>/Images/..."), or ''. */
export function imageItemId(style: string | null | undefined): string {
    const match = style ? /Items\/([a-f0-9]{32})\//i.exec(style) : null;
    return match?.[1] ? match[1].toLowerCase() : '';
}

/** The Jellyfin item id of a card image, or null when nothing names it. */
export function getItemId(el: HTMLElement): string | null {
    // The card identifies the item; an episode can borrow a season or
    // series poster. Keep that identity stable as lazy artwork loads.
    const parent = el.closest('[data-id]') || el.closest('[data-itemid]');
    const attrId = parent?.getAttribute('data-id') || parent?.getAttribute('data-itemid');
    const itemId = attrId ? attrId.replace(/-/g, '').toLowerCase() : null;
    if (itemId && /^[a-f0-9]{32}$/.test(itemId)) return itemId;
    // Cards without a valid item attribute can still identify their artwork.
    return imageItemId(el.style?.backgroundImage) || itemId;
}

/** The item type of a card image, from its card's data-type. */
export function getItemType(el: HTMLElement): string | null {
    return el.closest('[data-type]')?.getAttribute('data-type') || null;
}
