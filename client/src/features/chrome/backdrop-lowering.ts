/**
 * Jellyfin's own backdrops while one of our pages shows (native-tabs.ts). A page opened by a reload finds the backdrop
 * Jellyfin painted for Home, whose z-index lifts it over the one borrowed for the page and over the page's dimming overlay:
 * it goes as low as ours until the page is left.
 */
export function createBackdropLowering(): (holder: Element, onOurPage: boolean) => void {
    /** Those that were lowered, with the z-index each had. */
    const lowered = new Map<HTMLElement, string>();
    return (holder, onOurPage) => {
        for (const [el, zIndex] of lowered) {
            if (onOurPage && el.isConnected) continue;
            el.style.zIndex = zIndex;
            lowered.delete(el);
        }
        if (!onOurPage) return;
        for (const el of holder.querySelectorAll<HTMLElement>('.backdropImage:not(.je-backdrop)')) {
            if (el.style.zIndex === 'auto') continue;
            lowered.set(el, el.style.zIndex);
            el.style.zIndex = 'auto';
        }
    };
}
