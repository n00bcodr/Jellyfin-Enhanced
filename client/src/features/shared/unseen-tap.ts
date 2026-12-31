/**
 * Whether a click on a button that a card shows only while the pointer is over it came from a finger that could not
 * see it: a phone has no pointer to show it with, so its place looks like the rest of the poster. (Touching the card
 * shows it from then on. A key or a screen reader has no `detail` and means what it presses.)
 */
export function isUnseenTap(event: MouseEvent, button: Element): boolean {
    return event.detail > 0 && window.matchMedia?.('(hover: none)').matches === true && Number(getComputedStyle(button).opacity) < 0.5;
}
