// The status tags that Jellyfin's played check decides ("New Episode"), so that they come and go with it. Jellyfin changes
// the check of a card that is on the page after a press, and when it hears of a mark made elsewhere.
import type { Dom } from '../../../../core/dom/runtime';
import { ownPlayedButton, watchedAll } from './status-facts';

/** JE's one watcher of the page, and its way to watch a single thing on it (core/dom/runtime.ts). */
type PageWatch = Pick<Dom, 'onBodyMutation' | 'createObserver'>;

/** Called before the check is painted, and after the pipeline has seen to the cards that Jellyfin made anew. */
const PRIORITY = 1;
/** All that Jellyfin changes when the button on a title's own page is pressed: no element comes or goes, so the page's watcher does not hear it. */
const PRESSED: MutationObserverInit = { attributes: true, attributeFilter: ['data-played'] };

/**
 * The page is listened to only while such a tag is on it.
 * @param page - JE's watcher; undefined where there is none.
 * @param changed - Picks the tags of these items again: a check of theirs came or went.
 */
export function createCheckWatch(page: () => PageWatch | undefined, changed: (itemIds: string[]) => void) {
    /** The cards whose tag went by the check, each with its item and what the check said. */
    const cards = new Map<HTMLElement, { itemId: string | null; before: boolean }>();
    let listening: { unsubscribe(): void } | null = null;
    let buttons: { observe(button: Node, what: MutationObserverInit): void; disconnect(): void } | null = null;

    function heard(): void {
        const others: string[] = [];
        for (const [el, card] of cards) {
            if (!el.isConnected) cards.delete(el);
            else if (watchedAll(el, card.itemId) !== card.before) {
                card.before = !card.before;
                if (card.itemId) others.push(card.itemId);
            }
        }
        if (cards.size === 0) stop();
        else if (others.length > 0) changed(others);
    }

    /** A card's tag is picked again: it is followed only if that asks for the check once more. */
    function picking(el: HTMLElement | null | undefined): void {
        if (el) cards.delete(el);
    }

    /** Whether the viewer has watched all of a card's item, for a tag that goes by it: the tag follows from now on. */
    function watched(el: HTMLElement | null | undefined, itemId: string | null): boolean {
        const now = watchedAll(el, itemId), button = ownPlayedButton(el, itemId);
        if (el) {
            cards.set(el, { itemId, before: now });
            listening ??= page()?.onBodyMutation('status-tags-check', heard, { priority: PRIORITY }) ?? null;
        }
        if (button && buttons) buttons.observe(button, PRESSED);
        else if (button) buttons = page()?.createObserver('status-tags-played-button', heard, button, PRESSED) ?? null;
        return now;
    }

    /** Follow no card any more. */
    function stop(): void {
        cards.clear();
        listening?.unsubscribe();
        buttons?.disconnect();
        listening = buttons = null;
    }

    return { picking, watched, stop };
}
