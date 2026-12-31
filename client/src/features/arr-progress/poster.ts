import type { ArrProgressApi, Progress } from './types';

/** Marks the details page's rings, so the cards surface leaves them alone. */
const SURFACE = 'details';
const BOX = '.detailImageContainer';

/**
 * The ring on a details page's posters. jellyfin-web draws two (desktop/TV and phone, each hidden in the other layout),
 * so both get it. It writes the poster boxes (innerHTML) when it renders the item, which can be after the page's read
 * answered, or again later: a box written again gets the ring drawn again from the last paint; nothing is read for it.
 * @param followed Whether a page is still the one followed, for the same user, item and server.
 */
export function createPoster(core: ArrProgressApi, followed: (page: HTMLElement) => boolean) {
    /** Whether a poster host was statically positioned before the ring needed it relative. */
    const wasStatic = new WeakMap<HTMLElement, boolean>();
    /** The page whose poster boxes are watched, and what its posters were last painted with. */
    let watched: { readonly page: HTMLElement; progress: Progress | null; readonly observer: MutationObserver } | null = null;

    /** The posters drawn. A box not drawn yet has none: positioning the box itself would move a poster a theme places absolutely. */
    const posters = (page: HTMLElement): HTMLElement[] => [...page.querySelectorAll(BOX)]
        .map(box => box.querySelector<HTMLElement>('.cardImageContainer') ?? box.querySelector<HTMLElement>('.card'))
        .filter(host => host !== null);

    function unwatch(): void {
        watched?.observer.disconnect();
        watched = null;
    }

    function watch(page: HTMLElement, progress: Progress | null): void {
        if (watched?.page === page) {
            watched.progress = progress;
            return;
        }
        unwatch();
        const observer = new MutationObserver(() => {
            if (watched?.observer === observer && followed(page)) draw(page, watched.progress);
        });
        watched = { page, progress, observer };
        page.querySelectorAll(BOX).forEach(box => observer.observe(box, { childList: true }));
    }

    /** Only what differs is written: a repaint of the same ring changes nothing in the page. */
    function draw(page: HTMLElement, progress: Progress | null): void {
        const shown = core.ringOn() ? progress : null;
        for (const host of posters(page)) {
            if (shown && !wasStatic.has(host)) wasStatic.set(host, getComputedStyle(host).position === 'static');
            if (wasStatic.get(host) && host.style.position !== 'relative') host.style.position = 'relative';
            core.paintArtwork(host, shown);
            const ring = host.querySelector<HTMLElement>(':scope > .je-arr-art');
            if (ring && ring.dataset.jeArrSurface !== SURFACE) ring.dataset.jeArrSurface = SURFACE;
        }
    }

    return {
        /** Draws, updates or removes the ring on the page's posters, and keeps it there while the page is followed. */
        paint(page: HTMLElement, progress: Progress | null): void {
            watch(page, progress);
            draw(page, progress);
        },
        unwatch,
        /** Removes this surface's rings. */
        clear(root: ParentNode = document): void {
            root.querySelectorAll(`.je-arr-art[data-je-arr-surface="${SURFACE}"]`).forEach(ring => ring.remove());
        },
    };
}
