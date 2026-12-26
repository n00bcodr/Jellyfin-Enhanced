function hide(event: Event): void {
    if (event.target instanceof HTMLImageElement && event.target.hasAttribute('data-je-hide-broken')) event.target.style.display = 'none';
}

/**
 * A picture below `root` that does not come leaves no broken sign behind, when its markup says `data-je-hide-broken`.
 * Before the pictures are put there. (An error does not bubble: it is caught on its way down.)
 */
export const hideBrokenPictures = (root: Element): void => { root.addEventListener('error', hide, true); };
