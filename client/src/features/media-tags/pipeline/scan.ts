import type { JsonRecord } from './dto';
import { createAfterLayout } from './after-layout';
import { addedCardImages, getItemId, getItemType, hasTagHost, imageItemId, isHiddenCard, ownerOf } from './card-images';
import { BATCH_IDS } from './held-entries';
import { AROUND, type CardPlace, dropGone, isInView, MEASURED_CARDS_MAX, NOTED_CARDS, placeCards, type ScreenSize, screenOf } from './scan-order';
import { CARD_IMAGE_SELECTOR, type CardWait, isMediaType, logPrefix, type PipelineFns, type PipelineState, type ScannedCard } from './state';
import type { TagRuntimeBridge } from './tag-pipeline';

// ── From a card on the page to its tags ────────────────────────────
//
// Cards are found the moment they are added to the page, before it is painted. One on screen whose item's entry is
// held (held-entries.ts) gets its tags then and there, in the frame the poster appears in, and one just below the screen
// as soon as that frame is painted; the others on or near the
// screen are asked for together and drawn when the answer comes. Cards further off cost nothing until they come near
// the screen, which one IntersectionObserver tells: it watches every card, so a card coming back later is also where
// its entry is checked again. A browser without that observer draws every card.

/**
 * How long, and at least how many, cards are drawn in one go. On screen: a screenful, a slow phone's too. While a page
 * builds up, the next frame is often a second away, and the tags left to it would come that long after their posters.
 */
const SCREEN_SLICE = { ms: 200, cards: 12 };
/** The same for cards near the screen, drawn in idle time. */
const IDLE_SLICE = { ms: 8, cards: 4 };
/** Idle time comes at the latest after this long: a card near the screen is a flick away. */
const IDLE_TIMEOUT_MS = 100;
/** How often the browser works out which cards came near while the page scrolls: they are a screen away then, so that is soon enough. */
const LOOK_EVERY_MS = 50;
/** A page still draws itself anew for this long after it opens (Home's rows on the way back): no sign yet that an item was edited there. */
const OPENING_MS = 3_000;
/** How the identity observer watches one scanned card image: its artwork (the inline style), with the old value. */
const ARTWORK_WATCH: MutationObserverInit = { attributes: true, attributeFilter: ['style'], attributeOldValue: true };

/**
 * Finding cards, drawing their tags, and card identity.
 * @param s - The pipeline's shared mutable state (state.ts).
 * @param JE - The tag runtime bridge.
 * @param deps - The other pipeline modules' functions, filled in by createTagPipeline before any of them runs.
 */
export function createScan(s: PipelineState, JE: TagRuntimeBridge, deps: PipelineFns) {
    /** The page's card identity observer (see releaseReusedCards); set by adoptIdentityObserver. */
    let identityObserver: MutationObserver | null = null;
    /** Card images the identity observer watches the artwork of. */
    let artworkWatched = new WeakSet<HTMLElement>();
    /** Card images nothing names the item of yet: an item id or artwork arriving brings them back (releaseReusedCards). */
    const awaitingIdentity = new WeakSet<HTMLElement>();

    /** Tells which cards are near the screen; made with the first card. Null where the browser has none. */
    let nearObserver: IntersectionObserver | null | undefined;
    /** Card images near the screen: as they were found, then as the observer last said. */
    const near = new Set<HTMLElement>();
    /** Card images found since the browser last laid the page out: where they lie is read when it has (place). */
    const unplaced = new Set<HTMLElement>();
    const afterLayout = createAfterLayout();
    /** Card images without tags that are far from the screen, in document order. */
    const far = new Set<HTMLElement>();
    /** Card images on or near the screen whose item's entry was asked for, and whether they are on screen. */
    const waiting = new Map<HTMLElement, boolean>();
    /** Card images to draw: on screen, just below it, and near it. */
    const onScreen = new Set<HTMLElement>();
    const below = new Set<HTMLElement>();
    const soon = new Set<HTMLElement>();
    /** Card images with tags to be drawn again: all of them (null: the item's entry is another one), or what these renderers show. */
    const outdated = new WeakMap<HTMLElement, ReadonlySet<string> | null>();
    /** The renderers `redraw` was asked for in this task. */
    let redrawing: Set<string> | null = null;
    /** Items whose card came back while their entry was too new to ask again, and when it no longer is (askWhenDue). */
    const rechecks = new Map<string, number>();
    let recheckTimer: ReturnType<typeof setTimeout> | null = null;
    /** When a card image was found, and when the page shown was opened (performance.now()). */
    const foundAt = new WeakMap<HTMLElement, number>();
    let pageAt = 0;
    /** Items with a card since the page was opened, and the one found last: a new card, or one jellyfin-web kept with the page and shows again. */
    const cardOnPage = new Map<string, HTMLElement>();
    let notedCards = NOTED_CARDS;
    /** Card image → its item, and the entry its tags were drawn from last. The cards of an item on one page share it: another answer has them all drawn again. */
    let shows = new WeakMap<HTMLElement, { readonly itemId: string; entry?: JsonRecord | null }>();
    /** The part of a card that holds its tags → the entry these were drawn from, or the tag data if Spoiler Guard can hide it later (noteMadeFrom); null: any other tag data, or no tags. It stands until they are drawn again or taken off, whatever happens to the card meanwhile. */
    const madeFrom = new WeakMap<HTMLElement, JsonRecord | null>();
    const noteMadeFrom = (el: HTMLElement, item: JsonRecord | null): void => { outdated.delete(el); madeFrom.set(ownerOf(el), item); };
    let sliceScheduled = false, belowScheduled = false;
    /** While Jellyfin's first posters of a page load are not on the screen yet (holdDrawing). */
    let drawingHeld = false;
    let scanScheduled = false;

    const scheduleIdle = typeof requestIdleCallback === 'function'
        ? (fn: () => void) => requestIdleCallback(fn, { timeout: IDLE_TIMEOUT_MS })
        : (fn: () => void) => setTimeout(fn, 16);
    const nextFrame = typeof requestAnimationFrame === 'function'
        ? (fn: () => void) => requestAnimationFrame(fn)
        : (fn: () => void) => setTimeout(fn, 16);
    /** While cards are placed between the layout and the paint of a frame (place). */
    let paintIsNext = false;
    const afterPaint = (fn: () => void) => { if (paintIsNext) setTimeout(fn, 0); else if (JE.core.dom?.afterNextPaint) JE.core.dom.afterNextPaint(fn); else nextFrame(() => setTimeout(fn, 0)); };

    /** Resolves in the next idle slot: breaks up long loops, such as a large batch answer. */
    function idleYield(): Promise<void> {
        return new Promise((resolve) => scheduleIdle(resolve));
    }

    // ── Finding cards ──────────────────────────────────────────────────

    /** Look through the whole page in the next idle moment (several tag groups register or redraw together). */
    function scheduleScan(): void {
        if (scanScheduled) return;
        scanScheduled = true;
        scheduleIdle(scanIfDue);
    }

    /** Look through the whole page now, if that was to be done in the next idle moment; draw again what a setting changed. */
    function scanIfDue(): void {
        redrawNow();
        if (!scanScheduled) return;
        scanScheduled = false;
        scanPage();
    }

    /** The body mutation subscriber, called before the page paints what was added. */
    function onPageAdditions(mutations: readonly MutationRecord[]): void {
        deps.keepLeaving(mutations);
        const images = addedCardImages(mutations);
        if (!images) scanPage();
        else if (images.size > 0) scan(images);
    }

    /**
     * Only ask for tags until then, and draw them right after: at a page load Jellyfin has the browser busy as it is, and
     * drawn in the frame that shows its first posters, the tags would hold all of these up.
     */
    function holdDrawing(shown: Promise<void>): void {
        drawingHeld = true;
        void shown.then(() => {
            drawingHeld = false;
            scanPage();
        });
    }

    /** Look at every card on the page. */
    function scanPage(): void {
        for (const el of far) if (!el.isConnected) far.delete(el);
        scan(document.querySelectorAll<HTMLElement>(CARD_IMAGE_SELECTOR));
    }

    /**
     * Take in card images: resume the ones that have tags (a card that was off the page while it was drawn), and
     * draw, ask for or watch the ones that have none.
     * @param images - In document order.
     */
    function scan(images: Iterable<HTMLElement>): void {
        if (!deps.hasAnyEnabledRenderer() || !deps.hasApiClient()) return;
        if (drawingHeld) {
            const cards = [...images].filter((el) => !isHiddenCard(el));
            if (cards.length <= BATCH_IDS) askDue(cards);
            return;
        }
        const found: HTMLElement[] = [];
        for (const el of images) {
            if (s.processedCards.has(el)) JE.core.tagLayout?.resumePresentation?.(ownerOf(el));
            else if (!isQueued(el) && identify(el)) found.push(el);
            else continue;
            watch(el);
        }
        const now = performance.now();
        for (const el of found) {
            foundAt.set(el, now);
            noteCard(el);
        }
        notedCards = dropGone(cardOnPage, notedCards);
        // A pageful is asked for before its cards are measured: the answer is on its way while the browser lays them out.
        if (found.length <= BATCH_IDS) askDue(found);
        deps.noteSpots(found);
        if (found.length === 0) return;
        const asked = unplaced.size > 0;
        for (const el of found) unplaced.add(el);
        if (!asked) afterLayout(place);
    }

    /**
     * Draw, ask for or watch the cards found, each by where it lies. A page builds up in many steps: read at each of
     * them, the boxes of its cards would have the browser lay the page out again every time. Read when it has done so for
     * the frame that shows them, they cost nothing, and the tags still come with that frame. Its callbacks have run by
     * then: the tags are fitted, and the rest of a slow device's screen drawn, without waiting for those of the next.
     */
    function place(beforePaint: boolean): void {
        // Not all of so many are read: then the first ones of the page, also when these were added last. (One look through the page: sorted by comparing them, thousands would take a second.)
        const found = unplaced.size > MEASURED_CARDS_MAX ? [...document.querySelectorAll<HTMLElement>(CARD_IMAGE_SELECTOR)].filter((el) => unplaced.has(el)) : [...unplaced].filter((el) => el.isConnected);
        unplaced.clear();
        const places = placeCards(found);
        const close: HTMLElement[] = [];
        for (const el of found) {
            if (nearObserver && places.get(el) === 'far') {
                far.add(el);
                continue;
            }
            // Until the observer speaks: an answer coming first corrects these at once.
            near.add(el);
            close.push(el);
        }
        paintIsNext = beforePaint;
        if (paintIsNext) afterPaint(() => { JE.core.tagLayout?.flushFit?.(); });
        take(close, (el) => places.get(el) ?? 'near');
        if (paintIsNext) drawSlice(onScreen, SCREEN_SLICE);
        paintIsNext = false;
    }

    /**
     * A card in place of one that is gone, on a page that stayed open: jellyfin-web read the item again. It does so on the
     * item's own page and in lists once "Edit metadata" was saved, so what is held of its tags may be from before that.
     */
    function noteCard(el: HTMLElement): void {
        const itemId = taggedItemId(el);
        if (!itemId) return;
        const before = cardOnPage.get(itemId);
        if (before && before !== el && !before.isConnected && performance.now() - pageAt >= OPENING_MS) deps.itemReadAgain(itemId);
        cardOnPage.set(itemId, el);
        const shared = before && shows.get(before);
        shows.set(el, shared?.itemId === itemId ? shared : { itemId });
    }

    /** The item of a card image that can have tags; null for any other. */
    function taggedItemId(el: HTMLElement): string | null {
        const itemType = getItemType(el);
        return deps.shouldSkipElement(el) || (itemType && !isMediaType(itemType)) ? null : getItemId(el);
    }

    /**
     * What a card image shows: null for one that gets no tags. A card that can never get any is settled here;
     * one that is hidden or not named yet is looked at again when that changes.
     */
    function identify(el: HTMLElement): ScannedCard | null {
        if (isHiddenCard(el)) {
            watch(el);
            return null;
        }
        const itemId = taggedItemId(el);
        if (itemId) return { el, itemId, itemType: getItemType(el), reuse: s.cardReuse.get(el) || 0 };
        if (deps.shouldSkipElement(el) || getItemId(el)) markProcessed(el);
        else {
            awaitingIdentity.add(el);
            watchArtwork(el);
        }
        return null;
    }

    /**
     * Another page opens: what was still to do for the old one's cards waits until the observer finds them near the
     * screen again (a view jellyfin-web keeps comes back so).
     * @param cancelled - Cards whose tag-data request was given up.
     */
    function pageLeft(cancelled: readonly HTMLElement[]): void {
        for (const el of cancelled) s.processedCards.delete(el);
        pageAt = performance.now();
        cardOnPage.clear(); notedCards = NOTED_CARDS;
        forgetRechecks();
        const left = new Set([...far, ...waiting.keys(), ...onScreen, ...below, ...soon, ...cancelled]);
        for (const cards of [far, waiting, onScreen, below, soon]) cards.clear();
        for (const el of left) {
            if (!el.isConnected) continue;
            far.add(el);
            watch(el);
        }
        // No observer to bring them back.
        if (!nearObserver) take([...far], () => 'near');
    }

    /** Have the observer say where a card image is now, and whenever it comes near the screen or leaves it. */
    function watch(el: HTMLElement): void {
        if (nearObserver === undefined) {
            nearObserver = null;
            // scrollMargin (not in every browser, nor in the DOM types yet) also reaches into the scrolling rows. delay
            // (Chromium only, same): while the page scrolls the browser would work out every card's place in every frame.
            const options: IntersectionObserverInit & { scrollMargin?: string; delay?: number } = { rootMargin: `${AROUND * 100}%`, scrollMargin: '0px 100%', delay: LOOK_EVERY_MS };
            if (typeof IntersectionObserver === 'function') nearObserver = new IntersectionObserver(onNearChange, options);
        }
        // Observing anew has it report the card even when it saw it before.
        nearObserver?.unobserve(el);
        nearObserver?.observe(el);
    }

    function onNearChange(changes: readonly IntersectionObserverEntry[]): void {
        const arrived: HTMLElement[] = [];
        /** In view already: a page filled while it was hidden and then shown, or a jump past what was near. */
        const inView = new Set<HTMLElement>();
        let screen: ScreenSize | undefined;
        for (const change of changes) {
            const { target } = change;
            if (!(target instanceof HTMLElement)) continue;
            if (!change.isIntersecting) near.delete(target);
            else {
                near.add(target);
                arrived.push(target);
                if (isInView(change.boundingClientRect, screen ??= screenOf(change))) inView.add(target);
            }
        }
        take(arrived, (el) => (inView.has(el) ? 'screen' : 'near'));
    }

    /** Ask for the entries of these cards' items that are due. */
    function askDue(cards: readonly HTMLElement[]): void {
        const due = new Set(cards.flatMap((el) => taggedItemId(el) ?? []).filter((id) => deps.entryDue(id)));
        if (due.size > 0) void deps.askEntries(due);
    }

    /**
     * Take in cards on or near the screen: ask for the entries that are due, queue the cards that can be drawn, and
     * leave the others waiting for the answer.
     * @param placeOf - On screen: drawn now. Just below: once this frame is painted. Otherwise in idle time.
     */
    function take(cards: readonly HTMLElement[], placeOf: (el: HTMLElement) => CardPlace): void {
        const due = new Set<string>();
        /** The last card asked for that has no tags yet, unless one on screen waits: that answer is not to be held up. */
        let last: HTMLElement | null = null;
        let onScreenWaits = false, unanswered = false;
        for (const el of cards) {
            const drawn = s.processedCards.has(el);
            const itemId = drawn ? taggedItemId(el) : identify(el)?.itemId;
            if (!itemId) continue;
            if (drawn && !cardOnPage.has(itemId)) cardOnPage.set(itemId, el);
            // Asked for as it comes near, whether or not something is drawn already.
            if (deps.entryDue(itemId)) {
                due.add(itemId);
                if (!drawn) last = el;
            } else {
                const dueAt = deps.entryDueAt(itemId), known = dueAt < Infinity ? deps.heldEntry(itemId) : undefined;
                if (known?.unanswered) unanswered = true;
                else if (dueAt < Infinity && (known?.at ?? 0) < Math.max(foundAt.get(el) ?? 0, pageAt)) rechecks.set(itemId, dueAt);
            }
            if (drawn) {
                // Hidden by now, perhaps: asked for again behind the tags it has, if that is not under way (or put off, askLater).
                const from = outdated.has(el) ? null : madeFrom.get(ownerOf(el)), card = from && deps.isTagDataPast(from) && identify(el);
                if (card) askBehind(card, from);
            }
            if (drawn || isQueued(el)) continue;
            far.delete(el);
            if (deps.entriesServed() && deps.drawableEntry(itemId) === undefined) {
                const place = placeOf(el), visible = place === 'screen' || place === 'below';
                waiting.set(el, visible);
                onScreenWaits ||= visible;
                // Caption layout: reserve the strip below the image now, before the tag data arrives.
                JE.core.tagLayout?.prepareCard(ownerOf(el));
            } else queueFor(placeOf(el)).add(el);
        }
        if (last && !onScreenWaits) addFollowing(due, last);
        if (due.size > 0) void deps.askEntries(due);
        askWhenDue();
        if (unanswered) deps.planQuestion();
        deps.scheduleFetch();
        drawOnScreen();
    }

    /**
     * What the server could not be asked is asked again (ask-again.ts), as if the cards near the screen had just come there.
     * @param cards - The ones that wait for tag data; those that are not near are asked for as they come.
     * @param now - What is due by then is asked for.
     */
    function lookAgain(cards: ReadonlySet<HTMLElement>, now: number): void {
        for (const el of cards) s.processedCards.delete(el);
        take([...cardsNearScreen()].filter((el) => el.isConnected && (cards.has(el) || deps.unansweredDueAt(taggedItemId(el) ?? '') <= now)), () => 'near');
    }

    /**
     * A card that comes back within seconds, from the page where its item was edited perhaps, is drawn from what was
     * answered before that. Its entry is asked for once more when it is due, if the card is still near the screen: nothing
     * else would, as long as the user stays on the page. One timer for the page.
     */
    function askWhenDue(): void {
        if (recheckTimer || rechecks.size === 0) return;
        recheckTimer = setTimeout(() => {
            recheckTimer = null;
            const now = performance.now(), near = new Set(idsNearScreen()), due: string[] = [];
            for (const [id, at] of rechecks) {
                if (at > now) continue;
                rechecks.delete(id);
                if (near.has(id) && deps.entryDue(id)) due.push(id);
            }
            if (due.length > 0) void deps.askEntries(due);
            askWhenDue();
        }, Math.max(0, Math.ceil(Math.min(...rechecks.values()) - performance.now())));
    }

    function forgetRechecks(): void {
        rechecks.clear();
        if (recheckTimer) clearTimeout(recheckTimer);
        recheckTimer = null;
    }

    /** Fill a request up with the cards that come next: scrolling on finds them ready, with one request for many rows. */
    function addFollowing(due: Set<string>, last: HTMLElement): void {
        const following = [...far];
        for (const el of following.slice(following.findIndex((card) => !!(last.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING)))) {
            if (due.size >= BATCH_IDS) return;
            const itemId = getItemId(el);
            if (itemId && deps.entryDue(itemId)) due.add(itemId);
        }
    }

    const cardsNearScreen = (): Iterable<HTMLElement> => (nearObserver ? near : document.querySelectorAll<HTMLElement>(CARD_IMAGE_SELECTOR));
    /** The item ids of the cards near the screen. */
    function idsNearScreen(): string[] {
        return [...new Set([...cardsNearScreen()].flatMap((el) => taggedItemId(el) ?? []))];
    }

    /** What the tags of an item's cards on the page were drawn from, if one has any by now. */
    function drawnFrom(itemId: string): { readonly entry: JsonRecord | null } | undefined {
        const el = cardOnPage.get(itemId), was = el && shows.get(el);
        return was?.itemId === itemId && was.entry !== undefined ? { entry: was.entry } : undefined;
    }

    // ── Drawing cards ──────────────────────────────────────────────────

    /**
     * Entries were answered: draw the cards that waited for them, and draw again the ones that show something else now.
     * @param changed - Items whose entry is not what it was.
     * @param tagData - Tag data was answered, `changed` are the items Spoiler Guard can hide later: for their other cards.
     * @param own - The cards it was asked for.
     */
    function entriesArrived(changed: readonly string[] = [], tagData?: ReadonlyMap<string, JsonRecord>, own?: ReadonlySet<HTMLElement>): void {
        const again: HTMLElement[] = [];
        for (const [el, visible] of waiting) {
            const itemId = getItemId(el);
            if (itemId && deps.entriesServed() && deps.drawableEntry(itemId) === undefined) again.push(el);
            else if (waiting.delete(el)) (visible ? onScreen : soon).add(el);
        }
        // Answered too slowly to be drawn; those still being asked for are not due.
        askDue(again);
        if (changed.length > 0) {
            const ids = new Set(changed);
            for (const el of document.querySelectorAll<HTMLElement>(CARD_IMAGE_SELECTOR)) {
                // (As it was noted: out of sight, the poster of a details page is without the artwork that names its item.)
                const itemId = shows.get(el)?.itemId;
                if (!itemId || !ids.has(itemId) || own?.has(el)) continue;
                const drawn = s.processedCards.has(el), owner = ownerOf(el), from = madeFrom.get(owner), close = near.has(el) || !nearObserver;
                if (!drawn && from === undefined) continue;
                const item = tagData?.get(itemId);
                if (deps.isOlderTagData(item, from)) continue;
                if (tagData && deps.sameTagData(from, item)) {
                    if (from && item) madeFrom.set(owner, item);
                    continue;
                }
                outdated.set(el, null);
                // Not drawn in a moment (on a page kept out of sight, or to be asked for once more): what is over goes now.
                if (!close || deps.drawableEntry(itemId) === undefined) wipe(el);
                if (!drawn) continue;
                // An older tag-data answer still on its way is not for this card any more.
                release(el);
                (close ? onScreen : far).add(el);
            }
        }
        drawOnScreen();
    }

    /** See PipelineApi.redraw. Several in one task (a user's settings from another device) draw each card once. */
    function redraw(renderers: readonly string[]): void {
        // (Behind a layout asked for in this task too: it has these drawn before it looks at the cards, scanIfDue.)
        if (!redrawing) queueMicrotask(() => queueMicrotask(redrawNow));
        redrawing = new Set([...(redrawing ?? []), ...renderers]);
    }

    function redrawNow(): void {
        const renderers = redrawing;
        redrawing = null;
        if (!renderers || !s.pipelineStarted) return;
        deps.dropKept();
        const again: HTMLElement[] = [];
        for (const el of document.querySelectorAll<HTMLElement>(CARD_IMAGE_SELECTOR)) {
            const drawn = s.processedCards.has(el);
            // (One that waits for a scan keeps its tags until then, too.) Out of sight, the poster of a details page is without
            // its artwork, the only thing that names it: it is drawn when that is back (awaitingIdentity).
            if (!(drawn || hasTagHost(el)) || !(taggedItemId(el) || (hasTagHost(el) && !getItemId(el) && !deps.shouldSkipElement(el)))) continue;
            const before = outdated.get(el);
            if (before !== null) outdated.set(el, before ? new Set([...before, ...renderers]) : renderers);
            if (drawn) again.push(el);
        }
        const places = placeCards(nearObserver ? again.filter((el) => near.has(el)) : again);
        for (const el of again) {
            release(el);
            const place = places.get(el);
            // Far away, and to be asked for before it can be drawn: when it comes near.
            if (!place && deps.entriesServed() && deps.drawableEntry(getItemId(el) ?? '') === undefined) far.add(el);
            // (Those just below too: one step for all that a small scroll shows.)
            else (place === 'screen' || place === 'below' ? onScreen : soon).add(el);
        }
        drawOnScreen();
    }

    /** What every drawn card shows came from somewhere else than its tags do now: the next scan has each drawn anew. */
    function outdateAll(): void {
        for (const el of document.querySelectorAll<HTMLElement>(CARD_IMAGE_SELECTOR)) {
            if (!s.processedCards.has(el) && !hasTagHost(el)) continue;
            release(el);
            outdated.set(el, null);
        }
    }

    const isQueued = (el: HTMLElement): boolean => unplaced.has(el) || waiting.has(el) || onScreen.has(el) || below.has(el) || soon.has(el);
    const queueFor = (place: CardPlace): Set<HTMLElement> => (place === 'screen' ? onScreen : place === 'below' ? below : soon);

    /** Draw the cards on screen, then have those just below drawn once that is painted, and those near it in idle time. */
    function drawOnScreen(): void {
        drawSlice(onScreen, SCREEN_SLICE);
        if (below.size > 0 && !belowScheduled) {
            belowScheduled = true;
            afterPaint(() => {
                belowScheduled = false;
                for (const el of below) onScreen.add(el);
                below.clear();
                drawOnScreen();
            });
        }
        if (sliceScheduled || onScreen.size + soon.size === 0) return;
        sliceScheduled = true;
        const next = onScreen.size > 0 ? nextFrame : scheduleIdle;
        next(() => {
            sliceScheduled = false;
            if (onScreen.size === 0) drawSlice(soon, IDLE_SLICE);
            drawOnScreen();
        });
    }

    function drawSlice(cards: Set<HTMLElement>, slice: { ms: number, cards: number }): void {
        if (cards.size === 0) return;
        const started = performance.now();
        let drawn = 0;
        for (const el of cards) {
            cards.delete(el);
            try { drawCard(el); } catch (err) { console.warn(`${logPrefix} Could not draw a card's tags:`, err); }
            if (++drawn >= slice.cards && performance.now() - started >= slice.ms) break;
        }
        deps.scheduleFetch();
    }

    /** Draw one card, from what is held of its item by now. */
    function drawCard(el: HTMLElement): void {
        // Off the page: coming back, it is added again.
        if (!el.isConnected || s.processedCards.has(el)) return;
        const card = identify(el);
        if (!card) return;
        const entry = deps.entriesServed() ? deps.drawableEntry(card.itemId) : null;
        if (entry === undefined) {
            waiting.set(el, near.has(el));
            if (deps.entryDue(card.itemId)) void deps.askEntries([card.itemId]);
            return;
        }
        // (Not noted when it was found: Hidden Content hid it, or it was given another item while it waited.)
        if (shows.get(el)?.itemId !== card.itemId) noteCard(el);
        const note = shows.get(el), owner = ownerOf(el), from = madeFrom.get(owner);
        // The server says something else of the item than what its tags are from, Spoiler Guard hides some by now perhaps:
        // all of them go, also when it is drawn again for one setting, or for a tag type that was switched on.
        const again = from !== undefined && from !== entry ? null : outdated.get(el);
        // In one step with drawing it again, so the old tags never leave a gap. (Without an entry they go at once if they are
        // from one: the user may not see the item any more. Otherwise that says nothing, and they stay until its tag data is there.)
        if (again === null && entry === null && !deps.isEntryGone(card.itemId, from)) {
            markProcessed(el);
            askBehind(card);
            return;
        }
        if (note) note.entry = entry;
        madeFrom.set(owner, entry);
        // Its tags from an earlier page, if they are what would be drawn.
        if (deps.putBack(el, card.itemId)) {
            markProcessed(el);
            return;
        }
        outdated.delete(el);
        if (again === null) JE.core.tagLayout?.clearCard(owner);
        markProcessed(el);
        renderCard(card, entry, again ?? null);
    }

    /** Take the tags off a card, and keep their place. */
    function wipe(el: HTMLElement): void {
        const owner = ownerOf(el);
        JE.core.tagLayout?.clearCard(owner);
        JE.core.tagLayout?.prepareCard(owner);
        madeFrom.set(owner, null);
    }

    /**
     * Ask for the tag data of a card that has tags: they stay until the server said what it shows (queue.ts).
     * @param was - What they are from, when they are drawn again only if that is not the same any more.
     */
    function askBehind(card: ScannedCard, was?: JsonRecord | null): void {
        const renderTarget = resolveRenderTarget(card.el);
        outdated.set(card.el, null);
        s.requestQueue.push({ ...card, renderTarget, cardId: JE.core.tagLayout?.cardIdentity?.(renderTarget) ?? '', awaiting: false, queuedAt: performance.now(),
            was: was ?? undefined, clear: () => { wipe(card.el); } });
    }

    /**
     * Render one card from its server entry, or from the local caches with a tag-data request for what they lack.
     * @param again - It has tags: the renderers whose part is to be drawn again, and whatever has no place there any more.
     */
    function renderCard(card: ScannedCard, serverEntry: JsonRecord | null, again: ReadonlySet<string> | null): void {
        const { el, itemId, itemType } = card;
        const renderTarget = resolveRenderTarget(el);
        const layout = JE.core.tagLayout;
        // Tag look rules match on the item data (library, genres, age
        // rating, series): the server entry, else what an earlier fetch
        // said. Without either, a card a rule or lock could restyle waits
        // for the batch fetch below before showing its tags.
        const cardId = layout?.cardIdentity?.(renderTarget) ?? '';
        const remembered = deps.lookFactsMap().get(itemId);
        const known = serverEntry || (!deps.needsLibraryFacts() || deps.enrichedLookFacts(remembered) ? remembered : null);
        let awaiting: CardWait = false;
        if (known) layout?.setCardContext?.(renderTarget, known, itemId, cardId);
        else awaiting = layout?.awaitCardContext?.(renderTarget, cardId, itemType);
        // Caption layout: reserve the strip below the image now, before the
        // tag data (possibly a batch fetch away) arrives.
        layout?.prepareCard(renderTarget);

        if (serverEntry) {
            deps.drawWithRenderers((renderer, name) => {
                if (again) renderer.undraw?.(renderTarget, again.has(name));
                renderer.renderFromServerCache?.(renderTarget, serverEntry, itemId);
            });
            deps.noteDrawn(el, renderTarget, itemId, serverEntry);
            return;
        }

        // Fall back to localStorage/hot cache, then batch fetch for misses
        let asked = 0;
        let drawn = 0;
        deps.drawWithRenderers((renderer, name) => {
            asked++;
            if (again) renderer.undraw?.(renderTarget, again.has(name));
            if (renderer.renderFromCache?.(renderTarget, itemId)) drawn++;
        });
        if (drawn < asked || awaiting) {
            s.requestQueue.push({ el, renderTarget, itemId, itemType, cardId, awaiting, queuedAt: performance.now(), reuse: card.reuse });
        }
    }

    /**
     * Resolves the element tags should render into for a given card: a
     * `.je-tag-host` div inserted before the card's hover-overlay container
     * (so Jellyfin's own overlay naturally covers tags in DOM order), or at the
     * end of `.cardScalable` where a card has none (on phones and TVs). What is
     * noted of the tags is noted under that element, and goes with it to the
     * item's next card (kept-cards.ts). A card without a `.cardScalable`, a list
     * row, is its own target. Never render into `.cardImageContainer` directly —
     * it triggers Jellyfin's lazy-load to reset opacity:0, breaking the image.
     * Cheap (a couple of DOM queries) and idempotent, so it's safe to call
     * again later to re-resolve a card whose subtree Jellyfin rebuilt.
     * @param el - Card image container element.
     * @returns The element to render tags into.
     */
    function resolveRenderTarget(el: HTMLElement): HTMLElement {
        const scalable = el.closest<HTMLElement>('.cardScalable');
        if (!scalable) return el;
        let tagHost = scalable.querySelector<HTMLElement>('.je-tag-host');
        if (!tagHost) {
            tagHost = document.createElement('div');
            tagHost.className = 'je-tag-host';
            scalable.insertBefore(tagHost, scalable.querySelector('.cardOverlayContainer'));
        }
        return tagHost;
    }

    /** Mark a card image scanned and watch its artwork. */
    function markProcessed(el: HTMLElement): void {
        s.processedCards.add(el);
        watchArtwork(el);
    }

    /** Have a card drawn again: whatever is still on its way for it is not for this card any more. */
    function release(el: HTMLElement): void {
        s.processedCards.delete(el);
        s.failed.delete(el);
        s.cardReuse.set(el, (s.cardReuse.get(el) || 0) + 1);
    }

    /** Take every card as new: the next scan looks at each of them again. */
    function resetCards(): void {
        s.processedCards = new WeakSet();
        shows = new WeakMap();
        deps.dropKept();
        for (const cards of [unplaced, near, far, waiting, onScreen, below, soon]) cards.clear();
        forgetRechecks();
        nearObserver?.disconnect();
    }

    // ── Card identity ──────────────────────────────────────────────────

    /**
     * Whether a scanned or queued card still belongs to the item and metadata
     * it was scanned for (neither reuse nor an answer invalidated it).
     * */
    function stillShows(card: {el: HTMLElement, reuse: number}): boolean {
        return (s.cardReuse.get(card.el) || 0) === card.reuse;
    }

    /**
     * Watch a scanned card image's artwork for a reuse in place. Only scanned images are
     * watched, each on its own: a page-wide watch of `style` also heard every other inline
     * style write on the page, such as a scroller moving its row on each wheel event and
     * each animation frame.
     */
    function watchArtwork(el: HTMLElement): void {
        if (!identityObserver || artworkWatched.has(el)) return;
        artworkWatched.add(el);
        identityObserver.observe(el, ARTWORK_WATCH);
    }

    /**
     * Take the page's card identity observer, which hears the item id attributes page-wide,
     * and register the artwork of the card images scanned before it existed, and of ones a
     * reset released that still hold tags.
     */
    function adoptIdentityObserver(observer: MutationObserver): void {
        identityObserver = observer;
        artworkWatched = new WeakSet();
        for (const el of document.querySelectorAll<HTMLElement>(CARD_IMAGE_SELECTOR)) {
            if (s.processedCards.has(el) || awaitingIdentity.has(el) || hasTagHost(el)) watchArtwork(el);
        }
    }

    /**
     * Whether an attribute record says a card now shows another item: its
     * data-id / data-itemid changed, or the artwork of a card image or list
     * row image (a list row can be reused with only its artwork rewritten)
     * moved from one item's image to another's. The artwork's first load
     * (from no image) is not a change: the scan may have read the id from
     * data-id before it, and the artwork can name the series of an episode
     * card.
     * */
    function isIdentityChange(record: MutationRecord): boolean {
        const target = record.target;
        if (!(target instanceof Element) || !record.attributeName) return false;
        if (record.attributeName === 'style') {
            if (!target.matches(CARD_IMAGE_SELECTOR)) return false;
            const before = imageItemId(record.oldValue);
            const after = imageItemId(target.getAttribute('style'));
            return !!before && !!after && before !== after;
        }
        const norm = (value: string | null) => (value || '').replace(/-/g, '').toLowerCase();
        return norm(target.getAttribute(record.attributeName)) !== norm(record.oldValue);
    }

    /**
     * A virtualised list reuses a card for another item by rewriting it in
     * place: no node is added, so the body subscriber never hears of it and
     * the card stays processed with the previous item's tags. Release every
     * scanned card under a changed identity (its layout controller, slots,
     * caption outlet and review key go with it, and lookups still in flight
     * for it are dropped by stillShows), then take it in again for the new
     * item. The records are data-id / data-itemid changes anywhere on the
     * page and artwork changes of the scanned card images (watchArtwork). A
     * card image scanned before anything named its item (awaitingIdentity) is
     * taken in when its id or artwork arrives.
     * @param mutations - Attribute records with old values.
     */
    function releaseReusedCards(mutations: MutationRecord[]) {
        const released = new Set<HTMLElement>();
        for (const record of mutations) {
            const target = record.target;
            if (!(target instanceof HTMLElement)) continue;
            // To isIdentityChange a first artwork is no change, rightly so for a card that had an id.
            const named = record.attributeName === 'style' && awaitingIdentity.has(target);
            if (!named && !isIdentityChange(record)) continue;
            const images = target.matches(CARD_IMAGE_SELECTOR)
                ? [target]
                : Array.from(target.querySelectorAll<HTMLElement>(CARD_IMAGE_SELECTOR));
            for (const el of images) {
                if (awaitingIdentity.has(el) && getItemId(el)) awaitingIdentity.delete(el);
                else if (!s.processedCards.has(el) && !hasTagHost(el)) continue;
                else {
                    release(el);
                    JE.core.tagLayout?.clearCard(ownerOf(el));
                }
                released.add(el);
            }
        }
        if (released.size > 0) scan(released);
    }

    return { idleYield, scheduleScan, scanIfDue, scanPage, holdDrawing, onPageAdditions, pageLeft, lookAgain, drawnFrom, entriesArrived, noteMadeFrom, wipe, redraw, outdateAll, idsNearScreen, resolveRenderTarget, stillShows, releaseReusedCards, resetCards, adoptIdentityObserver };
}
