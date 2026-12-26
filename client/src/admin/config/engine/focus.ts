/** What Tab stops at inside an element, in its order. */
function tabStops(root: Element): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]'))
        .filter(element => !element.matches(':disabled') && element.tabIndex >= 0
            && (typeof element.checkVisibility !== 'function' || element.checkVisibility({ visibilityProperty: true })));
}

/** Keep Tab inside `root` while it covers the page: past its last stop comes the first one again. */
export function trapTab(event: KeyboardEvent, root: Element): void {
    if (event.key !== 'Tab') return;
    const stops = tabStops(root);
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (!first || !last) return;
    const { activeElement } = document;
    if (activeElement !== (event.shiftKey ? first : last) && root.contains(activeElement)) return;
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
}
