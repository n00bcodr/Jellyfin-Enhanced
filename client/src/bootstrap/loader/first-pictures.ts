/** Jellyfin keeps the address of a poster's picture in `data-src` until the picture is on the poster. */
const WITHOUT_PICTURE = '.cardImageContainer.lazy[data-src]';
/** Jellyfin's own class: on a poster while its loader has the picture on its way, and on what stands in for one that has come. */
const HIDDEN = 'lazy-hidden';

function isOnScreen(element: Element): boolean {
    const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
    return width > 0 && height > 0 && right > 0 && bottom > 0 && left < innerWidth && top < innerHeight;
}

/** Hide what stands in for a picture that has come, as Jellyfin does after fading one in: the blurred one and the icon show through a picture with clear parts. */
function hideStandIns(poster: HTMLElement): void {
    const box = poster.parentElement;
    if (!box) return;
    const hideBlur = (): boolean => {
        const blur = poster.previousElementSibling;
        if (blur?.localName !== 'canvas') return false;
        // Without its picture again (scrolled away): the blurred one is wanted.
        if (!poster.dataset.src) blur.classList.add(HIDDEN);
        return true;
    };
    box.querySelector('.cardPadder')?.classList.add('lazy-hidden-children');
    // A worker of Jellyfin's makes it, asked together with the box: it may come after the picture.
    if (!hideBlur() && poster.dataset.blurhash) new MutationObserver((_, watch) => { if (hideBlur()) watch.disconnect(); }).observe(box, { childList: true });
}

/**
 * The pictures of the posters on the first screen, on the posters in the very frame that shows these. Jellyfin draws the empty posters, looks
 * a frame later which of them are on the screen, loads their pictures and then fades each in for half a second. Its loader finds nothing to do
 * on the posters handled here, and has them as usual once they are scrolled away. One it has begun with stays its own.
 */
export function createFirstPictures(pages: Element, onLoaded: () => void) {
    const known = new WeakSet<HTMLElement>(), loading = new Set<HTMLElement>();

    function load(poster: HTMLElement, address: string): void {
        const picture = new Image(), ours = !poster.classList.contains(HIDDEN);
        const done = (settle: () => void) => (): void => {
            if (ours) settle();
            loading.delete(poster);
            if (!loading.size) onLoaded();
        };
        known.add(poster);
        loading.add(poster);
        picture.onload = done(() => { hideStandIns(poster); });
        // As Jellyfin leaves one that could not be loaded: it is tried again when the poster is scrolled back.
        picture.onerror = done(() => {
            poster.style.backgroundImage = '';
            poster.dataset.src = address;
            poster.classList.add(HIDDEN);
        });
        picture.fetchPriority = 'high';
        picture.src = address;
        if (!ours) return;
        poster.style.backgroundImage = `url('${address}')`;
        poster.removeAttribute('data-src');
    }

    return {
        /** Take in the posters drawn since. In a frame's callback the layout this reads is the one of that frame, and Jellyfin has not looked yet. */
        take(): void {
            const posters = [...pages.querySelectorAll<HTMLElement>(WITHOUT_PICTURE)].filter(poster => !known.has(poster) && isOnScreen(poster));
            for (const poster of posters) load(poster, poster.dataset.src ?? '');
        },
        loading: (): boolean => loading.size > 0
    };
}
