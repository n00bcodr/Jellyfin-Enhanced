/** The reviews section's place on a title's page, and what the section that takes another's place keeps of it. */

/** Puts `section` where the reviews are, in place of the section that is there; else below what JE shows of the title. */
export function placeReviews(contextPage: Element, section: HTMLDetailsElement, logPrefix: string): void {
    const place = contextPage.querySelector<HTMLDetailsElement>('.tmdb-reviews-section');
    // The title is there before the reviews: whoever opened it meanwhile finds them open, with the focus still on it.
    if (place?.open) section.setAttribute('open', '');
    const held = place?.contains(document.activeElement) ? document.activeElement : null, at = place && held ? like(place, held).indexOf(held) : -1;
    const above = place || contextPage.querySelector('.je-ddd-section') || contextPage.querySelector('.streaming-lookup-container') || contextPage.querySelector('.itemExternalLinks') || contextPage.querySelector('.tagline');
    if (above) above.after(section);
    else console.error(`${logPrefix} Could not find a suitable anchor to insert reviews.`);
    place?.remove();
    const same = held && like(section, held)[at];
    if (same instanceof HTMLElement) same.focus({ preventScroll: true }); else if (held) focusReviews(section);
}
/** The controls in `root` of the same kind as `control`; of a link those to the same page. */
const like = (root: Element, control: Element): Element[] => [...root.querySelectorAll(control.tagName)].filter(other => other.className === control.className && other.getAttribute('href') === control.getAttribute('href'));

/** Gives the focus to what somebody goes on with: the form, their own review, the button to write one, or the title. */
export function focusReviews(section: Element | null): void {
    for (const control of ['.je-review-submit-btn', '.je-review-edit-btn', '.je-review-write-btn', 'summary']) {
        const found = section?.querySelector<HTMLElement>(control);
        if (found) { found.focus({ preventScroll: true }); return; }
    }
}
/** To be called before `section` changes, and what it returns after: when the control with the focus has gone, a TV remote would go on at the top of the page. */
export function holdPlace(section: Element): () => void {
    const held = document.activeElement;
    return held && section.contains(held) ? () => { if (!held.isConnected) focusReviews(section); } : () => {};
}
