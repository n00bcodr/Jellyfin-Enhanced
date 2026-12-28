/** The reviews section's place on a title's page, what the section that takes another's place keeps of it, and the place of whoever reads a review. */
import { pressOnce } from '../../core/ui/held-key';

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

/** Gives the focus to what somebody goes on with: the newer review to read first, the form, their own review, the button to write one, or the title. */
export function focusReviews(section: Element | null): void {
    for (const control of ['.je-review-newer', '.je-review-submit-btn', '.je-review-edit-btn', '.je-review-write-btn', 'summary']) {
        const found = section?.querySelector<HTMLElement>(control);
        if (found) { found.focus({ preventScroll: true }); return; }
    }
}
/** To be called before `section` changes, and what it returns after: when the control with the focus has gone, a TV remote would go on at the top of the page. */
export function holdPlace(section: Element): () => void {
    const held = document.activeElement;
    return held && section.contains(held) ? () => { if (!held.isConnected) focusReviews(section); } : () => {};
}

/** Writes a review's text. Its button is a new one then, which has the focus when the text had it. */
export function writeText(text: Element, html: string): void {
    const isHeld = text.contains(document.activeElement);
    text.innerHTML = html;
    if (!isHeld) return;
    pressOnce();
    // An opened text is read from its start; a closed one is higher up than its button was. A translation can be too short for that button.
    (text.querySelector<HTMLElement>('.tmdb-review-toggle') ?? text.parentElement?.querySelector<HTMLElement>('.je-review-translate'))?.focus({ preventScroll: text.classList.contains('expanded') });
}
/** Up (-1) and Down (1) by the codes Jellyfin takes for them: the arrows, which a game controller sends with names of its own, and those of the Xbox app. */
const WAYS: Readonly<Record<number, number>> = { 38: -1, 40: 1, 138: -1, 139: 1, 203: -1, 204: 1, 211: -1, 212: 1 };
/** On a TV an opened text scrolls above its button: Up and Down read it to its end before they move the focus on. */
export function readOn(event: KeyboardEvent): void {
    const text = event.target instanceof Element ? event.target.closest('.layout-tv .tmdb-review-text.expanded')?.firstElementChild : null;
    const way = WAYS[event.keyCode] ?? (event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0);
    if (!text || !way) return;
    const before = text.scrollTop;
    text.scrollTop += way * text.clientHeight * 0.75;
    if (text.scrollTop !== before) event.preventDefault();
}
