// ── Where a card lies ──────────────────────────────────────────────
//
// Cards on screen get their tags in the step that found them, those a scroll or a swipe away in the idle time after
// it, and the rest when they come near (scan.ts watches them). A card is on screen when it is inside the screen and
// inside the scrolling row that holds it, which clips the cards scrolled out of it. A card just above the screen
// counts as on it: a caption strip reserved on it makes it taller, and drawn later it would push the visible cards
// down after they were drawn. One just below is not seen yet, but while a page builds up, what is above it still moves
// it: it is drawn right after the frame that shows the others, which its tags would only hold up.

/** Where a card lies against the screen; `below`: just under it. */
export type CardPlace = 'screen' | 'below' | 'near' | 'far';
export interface ScreenSize { readonly width: number; readonly height: number }

/** How far around the screen a card is near it, in screens on each side. */
export const AROUND = 1;

/**
 * More cards than this in one go, and only this many boxes are read; the others count as far, and the observer that
 * watches those reads them without holding up the page. That many come in one go in a library list with paging off.
 */
export const MEASURED_CARDS_MAX = 200;
/**
 * jellyfin-web's scrolling rows (Home sections, a details page's rows, in both layouts): each clips the cards
 * in it to its own box, natively scrolled or slid by a transform.
 */
const ROW_SELECTOR = '.emby-scroller';
/** How far below the screen a card counts as just below it, in screen heights: about a row. */
const BELOW_SCREEN = 0.25;

/** Row boxes read so far in one pass; one read per row, null when it cannot be measured. */
type RowBoxes = Map<Element, DOMRect | null>;

function boxOf(el: Element): DOMRect | null {
    try { return el.getBoundingClientRect(); } catch { return null; }
}
/** A cached view and an inactive tab are not laid out (display: none). */
function isLaidOut(box: DOMRect | null): box is DOMRect {
    return !!box && !(box.width === 0 && box.height === 0);
}

/**
 * Whether a card image lies wholly to one side of the scrolling row that
 * holds it, which clips it away. A row narrower than the screen (a
 * details page's rows start at the page's left padding; a theme can
 * inset any row) leaves room on the screen for cards scrolled out of it:
 * such a card is a swipe away, not on screen.
 * @param el - A card image inside the screen.
 * @param box - Its box.
 */
function besideRow(el: Element, box: DOMRect, rows: RowBoxes): boolean {
    const row = el.closest(ROW_SELECTOR);
    if (!row) return false;
    let clip = rows.get(row);
    if (clip === undefined) {
        clip = boxOf(row);
        rows.set(row, clip);
    }
    return isLaidOut(clip) && (box.right <= clip.left || box.left >= clip.right);
}

/**
 * How large the screen is, out of the area an observer looks at that reaches AROUND it. A phone's browser answers
 * `window.innerHeight` by laying the page out first, which a page that is still building up then does once more.
 */
export function screenOf({ rootBounds: area }: IntersectionObserverEntry): ScreenSize {
    if (!area) return { width: window.innerWidth, height: window.innerHeight };
    const screens = 1 + 2 * AROUND;
    return { width: area.width / screens, height: area.height / screens };
}

/** Whether a box reaches into the screen, or lies above or just below it. */
export function isInView(box: DOMRectReadOnly, { width, height }: ScreenSize): boolean {
    return box.top < height * (1 + BELOW_SCREEN) && box.right > 0 && box.left < width;
}

/**
 * Where each card image lies. The boxes are read in one go, before anything is written.
 * @param cards - Card images in document order.
 */
export function placeCards(cards: readonly HTMLElement[]): Map<HTMLElement, CardPlace> {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rows: RowBoxes = new Map();
    return new Map(cards.map((el, i): [HTMLElement, CardPlace] => {
        // Without a viewport to measure against (or a box: not a browser) every card is drawn.
        if (!(vw > 0 && vh > 0)) return [el, 'screen'];
        const box = i < MEASURED_CARDS_MAX ? boxOf(el) : null;
        if (!isLaidOut(box) || box.bottom < -vh || box.top >= 2 * vh || box.right <= -vw || box.left >= 2 * vw) return [el, 'far'];
        if (!isInView(box, { width: vw, height: vh }) || besideRow(el, box, rows)) return [el, 'near'];
        return [el, box.top < vh ? 'screen' : 'below'];
    }));
}

/** Cards of a page noted at least before those that left it are looked for (dropGone). */
export const NOTED_CARDS = 200;
/**
 * Let go of the cards that left the page: a search replaces its results with every letter, and the page stays.
 * @param cards - Item id → its card image.
 * @param limit - How many of them there may be before each is looked at.
 * @returns The next limit: twice what is left, so a page of thousands of cards that fills up looks at each a few times at most.
 */
export function dropGone(cards: Map<string, HTMLElement>, limit: number): number {
    if (cards.size <= limit) return limit;
    for (const [itemId, el] of cards) if (!el.isConnected) cards.delete(itemId);
    return Math.max(NOTED_CARDS, 2 * cards.size);
}
