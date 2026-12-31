// How the Leaving soon page fills its lists anew: what still says the same stays, with its picture, focus and half-filled form.

/** A card on the page and what it says. */
export interface DrawnCard { readonly says: string; readonly card: HTMLElement }

/** The card already drawn for `key` when it says the same (or `asIs`: whatever it says), else a new one. */
export function cardFor(drawn: Map<string, DrawnCard>, key: string, says: string, make: () => HTMLElement, asIs = false): HTMLElement {
    const before = drawn.get(key);
    if (before && (asIs || before.says === says)) return before.card;
    const card = make();
    card.dataset.key = key;
    drawn.set(key, { says, card });
    return card;
}

const cardsIn = (area: HTMLElement): HTMLElement[] => [...area.querySelectorAll<HTMLElement>('[data-key]')];

/**
 * The way back to `at`, a control in `area`, for whatever takes the focus from it for a while. When it is gone by then, the
 * same button of the card for the same title gets the focus, or of the one that took its place; `otherwise` when nothing
 * there can have it. A remote or a keyboard does not start again at the top of the page.
 */
export function wayBack(area: HTMLElement, at: HTMLElement, otherwise: () => void): { focus(): void } {
    const card = at.closest<HTMLElement>('[data-key]'), place = card ? cardsIn(area).indexOf(card) : -1;
    return {
        focus() {
            if (at.isConnected) { at.focus({ preventScroll: true }); return; }
            const now = cardsIn(area), same = now.find(other => other.dataset.key === card?.dataset.key);
            // A card can have nothing to focus: a decided request for a title that is not here.
            for (const next of [...same ? [same] : [], ...now.slice(place), ...now.slice(0, place).reverse()]) {
                const stops = [...next.querySelectorAll<HTMLElement>('button, [tabindex]')];
                const stop = stops.find(other => other.className === at.className) ?? stops[0];
                if (stop) { stop.focus({ preventScroll: true }); return; }
            }
            otherwise();
        },
    };
}

/** Fills `area` anew and gives the focus back to what had it (wayBack). */
export function keepingFocus(area: HTMLElement, fill: () => void, otherwise: () => void): void {
    const at = area.contains(document.activeElement) ? document.activeElement as HTMLElement : null, back = at && wayBack(area, at, otherwise);
    fill();
    if (document.activeElement !== at) back?.focus();
}
