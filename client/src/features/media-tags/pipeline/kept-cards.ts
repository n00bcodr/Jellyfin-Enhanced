import { playerOnPage } from './player-on-page';
import type { JsonRecord } from './dto';
import { type PipelineFns, type PipelineState, TAGGED_ATTRIBUTES } from './state';
import type { TagRuntimeBridge } from './tag-pipeline';

// ── Tags that outlive their page ───────────────────────────────────
//
// jellyfin-web builds a page anew each time it is opened: going back to Home makes new cards for the items it showed a
// moment ago. Their finished tags are taken off the old cards as those leave the page and put into the new ones when
// these are to be drawn (scan.ts drawCard: the ones on screen before the page shows, the ones near it in idle time),
// instead of being built, measured and fitted again.
//
// This module is the one owner of what is kept, KEPT_MAX hosts at most, the longest kept going first. Tags are put
// back only where drawing them now would give the same: the item's entry is the very one they were drawn from, held for
// this user and due to be drawn (held-entries.ts: a changed answer, a user switch or a Spoiler Guard change makes it
// another one, or none), the card stands at the same spot (spotOf), and the settings are the ones they were laid out
// under (layout/moved-cards.ts). A renderer that draws from more than that brings its own part up to date (`returned`).
// Everything goes when the cards are to be drawn anew (dropKept: resetCards, forgetDrawnTags).

/** About a Home page and two library pages of posters that were on or near the screen. */
const KEPT_MAX = 200;

interface Drawn { readonly itemId: string; readonly entry: JsonRecord; readonly spot: string; readonly image: HTMLElement }
interface Kept { readonly lifted: LiftedHost; readonly entry: JsonRecord; readonly marks: readonly string[] }
type LiftedHost = NonNullable<ReturnType<NonNullable<TagRuntimeBridge['core']['tagLayout']>['lift']>>;

/**
 * What tells one spot on the site from another for a card's tags: where they show and how they look can depend on the
 * page, the row, the card's kind and its link, on a video playing (the renderers' ignore rules, "Where to show", the page's CSS),
 * and on Jellyfin's layout, for a desktop, a phone or a TV, which a user can change without a page load.
 * @param holders - The paths found so far in one pass; a row's cards share theirs.
 */
function spotOf(card: Element, holders: Map<Element | null, string>): string {
    let path = holders.get(card.parentElement);
    if (path === undefined) {
        path = `${/\blayout-\w+/.exec(document.documentElement.className)?.[0] ?? ''}${playerOnPage() ? 'video' : ''}`;
        for (let at = card.parentElement; at && at !== document.body; at = at.parentElement) path += `>${at.id}.${at.getAttribute('class') ?? ''}`;
        holders.set(card.parentElement, path);
    }
    return `${path}|${card.getAttribute('class') ?? ''}|${card.getAttribute('data-type') ?? ''}|${card.querySelector('a[href]')?.getAttribute('href') ?? ''}`;
}

/**
 * Keeps the finished tags of cards that leave the page and puts them back.
 * @param s - The pipeline's shared mutable state (state.ts).
 * @param JE - The tag runtime bridge.
 * @param deps - The other pipeline modules' functions, filled in by createTagPipeline before any of them runs.
 */
export function createKeptCards(s: PipelineState, JE: TagRuntimeBridge, deps: PipelineFns) {
    /** `spot|item id` → the tags, the last kept at the end. */
    const kept = new Map<string, Kept>();
    /** Card image → its spot, as it was when the card was found. */
    const spots = new WeakMap<HTMLElement, string>();
    /** Tag host on the page → what it was drawn from. */
    const drawn = new WeakMap<HTMLElement, Drawn>();

    /** Note where newly found cards stand, before anything is done to them. */
    function noteSpots(images: readonly HTMLElement[]): void {
        if (!JE.core.tagLayout?.lift) return;
        const holders = new Map<Element | null, string>();
        for (const image of images) {
            const card = image.closest('.card');
            if (card) spots.set(image, spotOf(card, holders));
        }
    }

    /** A card was drawn from an entry: its tags can be kept when it leaves. */
    function noteDrawn(image: HTMLElement, host: HTMLElement, itemId: string, entry: JsonRecord): void {
        const spot = spots.get(image);
        if (spot !== undefined) drawn.set(host, { itemId, entry, spot, image });
    }

    /** Take the tags off the cards that left the page. */
    function keepLeaving(records: readonly MutationRecord[]): void {
        const layout = JE.core.tagLayout;
        if (!layout?.lift) return;
        for (const record of records) {
            for (const node of record.removedNodes) {
                // (A row that was only moved is on the page again.)
                if (!(node instanceof HTMLElement) || !node.firstElementChild || node.isConnected) continue;
                for (const host of node.querySelectorAll<HTMLElement>('.je-tag-host')) {
                    const was = drawn.get(host);
                    // Not one that is due to be drawn again, or whose item has another entry by now.
                    if (!was || !s.processedCards.has(was.image) || deps.heldEntry(was.itemId)?.entry !== was.entry) continue;
                    const card = host.closest('.card');
                    const marks = card ? TAGGED_ATTRIBUTES.filter((name) => card.hasAttribute(name)) : [];
                    const lifted = layout.lift(host);
                    if (!lifted) continue;
                    // The old card is bare now: coming back itself, it is a new card.
                    drawn.delete(host);
                    s.processedCards.delete(was.image);
                    const key = `${was.spot}|${was.itemId}`;
                    kept.delete(key);
                    kept.set(key, { lifted, entry: was.entry, marks });
                }
            }
        }
        for (const key of kept.keys()) {
            if (kept.size <= KEPT_MAX) break;
            kept.delete(key);
        }
    }

    /**
     * Put the tags kept for a card into it.
     * @returns Whether it has them now; otherwise it is to be drawn.
     */
    function putBack(image: HTMLElement, itemId: string): boolean {
        if (kept.size === 0) return false;
        const spot = spots.get(image), key = `${spot}|${itemId}`;
        const was = spot === undefined ? undefined : kept.get(key);
        if (!was || !deps.entriesServed()) return false;
        const entry = deps.drawableEntry(itemId);
        // The server has to be asked first: tried again when the card is drawn from the answer.
        if (entry === undefined) return false;
        kept.delete(key);
        const scalable = image.closest<HTMLElement>('.cardScalable');
        if (entry !== was.entry || !scalable || !JE.core.tagLayout?.land(was.lifted, scalable)) return false;
        const { host } = was.lifted, card = image.closest('.card');
        for (const name of was.marks) card?.setAttribute(name, '1');
        noteDrawn(image, host, itemId, entry);
        deps.drawWithRenderers((renderer) => renderer.returned?.(host, was.entry, itemId));
        return true;
    }

    /** Forget every host kept. */
    function dropKept(): void { kept.clear(); }

    return { noteSpots, noteDrawn, keepLeaving, putBack, dropKept };
}
