/** A CSS colour's channels (r, g, b and alpha when given), or null. */
const parseColour = (value: string | null | undefined): number[] | null => {
    const m = String(value || '').match(/[\d.]+/g);
    return m && m.length >= 3 ? m.map(Number) : null;
};
const brightness = (c: readonly number[]): number => 0.299 * (c[0] ?? 0) + 0.587 * (c[1] ?? 0) + 0.114 * (c[2] ?? 0);

/** The first fully opaque background the control sits on (its ancestors, then the page's own backdrop), or null. */
function opaqueSurface(el: HTMLElement): number[] | null {
    const candidates: Element[] = [];
    for (let n = el.parentElement; n; n = n.parentElement) candidates.push(n);
    for (const sel of ['.backgroundContainer', '.skinBody']) { const n = document.querySelector(sel); if (n) candidates.push(n); }
    for (const n of candidates) {
        const c = parseColour(getComputedStyle(n).backgroundColor);
        if (c && (c.length === 3 || (c[3] ?? 0) >= 0.95)) return c;
    }
    return null;
}

/**
 * A native menu draws its own popup, which ignores a translucent background: the theme's light text on a default light popup
 * made the options vanish. Take what the theme gives the page (its text colour, and the opaque surface the control sits on) so
 * the popup matches it on any theme; only when those are missing or too close to read does a plain dark or light pair stand
 * in. The date picker's native popup is given the same light or dark scheme (upstream 1de354c0).
 */
export function paintPopups(select: HTMLSelectElement, dateInput: HTMLInputElement | null): void {
    const text = parseColour(getComputedStyle(select).color);
    const light = !!text && brightness(text) > 140;
    const surface = opaqueSurface(select);
    const readable = !!text && !!surface && Math.abs(brightness(text) - brightness(surface)) > 90;
    const bg = readable && surface ? `rgb(${surface[0]}, ${surface[1]}, ${surface[2]})` : (light ? '#2b2b2b' : '#ffffff');
    const fg = readable && text ? `rgb(${text[0]}, ${text[1]}, ${text[2]})` : (light ? '#f2f2f2' : '#1a1a1a');
    for (const el of [select, dateInput]) if (el) el.style.colorScheme = light ? 'dark' : 'light';
    for (const option of select.options) { option.style.backgroundColor = bg; option.style.color = fg; }
}
