import type { LargeAwards, TagImages } from '../pipeline/tag-images';
import { childrenOf } from './state';

/** A card's height and its shorter side, in card widths (posters 2:3, landscape images 16:9). */
const CARD = {
    portrait: { height: 1.5, side: 1 },
    landscape: { height: 9 / 16, side: 9 / 16 },
} as const;

/** The share of the card's width for images side by side from the top left when Jellyfin's watched mark or count is at the top right. */
const BESIDE_MARK = 0.75;

/** The gap between two large images, in card widths (4px on a 200px card). */
const GAP = 0.02;

/** The class of a chip that becomes a large image, until liftLargeAwards takes it out of its group. */
const MARK = 'je-award-large-chip';

/**
 * Choose the award chips whose image is drawn large, in the corner the Awards tags are in: every one with an image
 * and a size, or only the first, which then leads the group. Each image fits a square of its award's share of the card's shorter side;
 * those that no longer fit the card's width (side by side) or nine tenths of its height (one above the other) stay with
 * the tags. Native posters: PosterTagResolver.ResolveAwards and PosterTagPlanner.PlanLargeAwards.
 * @param node - The Awards group's display copy, without its hidden chips.
 * @param images - The image lookup.
 * @param look - The administrator's sizes and arrangement.
 * @param shape - The card's shape.
 * @param mark - Whether images side by side would run into Jellyfin's watched mark or count.
 * @returns Whether only one is large, so that the others show their text.
 */
export function markLargeAwards(node: HTMLElement, images: TagImages, look: LargeAwards, shape: keyof typeof CARD, mark = false): boolean {
    const card = CARD[shape];
    const row = look.arrangement === 'row';
    const room = row ? (mark ? BESIDE_MARK : 1) : 0.9 * card.height;
    let used = 0;
    for (const chip of childrenOf(node)) {
        const image = images.of('awards', chip.dataset.jeAward);
        const size = look.sizes[chip.dataset.jeAward ?? ''];
        if (!image || !size) continue;
        const width = card.side * size / 100 * Math.min(1, image.width / image.height);
        const length = row ? width : width * image.height / image.width;
        const next = used + (used > 0 ? GAP : 0) + length;
        if (next > room + 0.0001) break;
        used = next;
        chip.classList.add(MARK);
        chip.style.setProperty('--je-award-width', `${Math.round(width * 1e4) / 100}%`);
        if (look.arrangement !== 'single') continue;
        node.prepend(chip);
        return true;
    }
    return false;
}

/** Whether a chip is going to be a large image. */
export const isLargeAward = (chip: Element): boolean => chip.classList.contains(MARK);

/**
 * Take the chosen chips out of the group as one element of large images, for the front of their corner's slot. They
 * carry no link: the card under them already is one, and Jellyfin's own buttons stay in reach.
 * @returns The element, or null when none is large.
 */
export function liftLargeAwards(node: HTMLElement, images: TagImages, look: LargeAwards): HTMLElement | null {
    const chips = childrenOf(node).filter(isLargeAward);
    if (!chips.length) return null;
    const box = node.ownerDocument.createElement('div');
    box.className = 'je-award-large';
    box.dataset.jeArrangement = look.arrangement === 'row' ? 'row' : 'stack';
    for (const chip of chips) {
        const image = images.of('awards', chip.dataset.jeAward);
        if (!image) continue;
        const item = node.ownerDocument.createElement('div');
        item.className = 'je-award-large-item';
        item.dataset.jeAward = chip.dataset.jeAward;
        item.style.width = chip.style.getPropertyValue('--je-award-width');
        item.setAttribute('role', 'img');
        item.setAttribute('aria-label', chip.title);
        const img = node.ownerDocument.createElement('img');
        img.width = image.width;
        img.height = image.height;
        img.alt = '';
        img.decoding = 'async';
        img.draggable = false;
        // An image that no longer loads (removed since this page read the configuration) gives the award's own chip back.
        img.onerror = () => {
            chip.classList.remove(MARK);
            chip.classList.add('je-award-large-own');
            item.replaceWith(chip);
        };
        img.src = image.src;
        item.append(img);
        box.append(item);
        chip.remove();
    }
    return box;
}
