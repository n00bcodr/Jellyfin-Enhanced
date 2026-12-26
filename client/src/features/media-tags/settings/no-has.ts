/**
 * The Media Tags hub and its group editor in a browser without :has() (Chrome before 105, Firefox before 121): their
 * styles find the chosen tile, pill, colour set and badge, and the open row, by the input or button inside, and such a
 * browser drops those rules. There, and only there, script marks the same elements and these rules read the marks.
 */
const P = '#jellyfin-enhanced-panel .je-no-has ';
const NO_HAS_CSS = `
    ${P}.je-mth-tile.je-checked { border: 2px solid var(--je-mth-accent); padding: 9px 3px 7px; background: rgba(0,164,220,0.16); background: color-mix(in srgb, var(--je-mth-accent) 16%, transparent); }
    ${P}.je-mth-pill.je-checked { background: var(--je-mth-sel); border-color: var(--je-mth-sel); color: #fff; font-weight: 600; }
    ${P}.je-mth-preset.je-checked { border: 2px solid var(--je-mth-accent); padding: 9px; }
    ${P}.je-mth-badge:not(.je-checked) .je-mth-badge-sample { opacity: 0.35; filter: grayscale(1); }
    ${P}.je-tge-row.je-open { border-color: rgba(255,255,255,0.2); background: rgba(255,255,255,0.03); }
    ${P}.je-tge-toggle-pill.je-checked { background: var(--je-tge-sel); border-color: var(--je-tge-sel); color: #fff; font-weight: 600; }
    ${P}.je-tge-cats .je-tge-toggle-pill.je-checked { flex: 1 1 auto; min-width: 0; justify-content: flex-start; gap: 10px; border: 0; border-radius: 6px; padding: 4px 8px; background: transparent; color: #fff; font-weight: 400; }
    ${P}.je-tge-cats .je-tge-toggle-pill:not(.je-checked) > span { color: rgba(255,255,255,0.68); }
    ${P}.je-mth-tile:focus-within, ${P}.je-mth-pill:focus-within, ${P}.je-mth-preset:focus-within { outline: 2px solid #fff; outline-offset: 2px; }
    ${P}.je-tge-toggle-pill:focus-within { outline: 2px solid #fff; outline-offset: 2px; }
    ${P}.je-tge-enable-hit:focus-within { outline: 2px solid #fff; outline-offset: -2px; }
    ${P}.je-tge-cats .je-tge-toggle-pill:focus-within { outline: none; }
`;
const CHOICES = '.je-mth-tile, .je-mth-pill, .je-mth-preset, .je-mth-badge, .je-tge-toggle-pill';

/**
 * Mark what is chosen and open in the hub, now and after every change: a choice made, settings applied from elsewhere
 * (which check inputs from script), and parts drawn again.
 * @returns Stops it. Nothing is done where the browser has :has().
 */
export function markWithoutHas(hub: HTMLElement, injectCss: ((id: string, css: string) => void) | undefined): () => void {
    if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('selector(:has(*))')) return () => {};
    injectCss?.('je-media-tags-no-has', NO_HAS_CSS);
    hub.classList.add('je-no-has');
    const mark = () => {
        hub.querySelectorAll(CHOICES).forEach(el => el.classList.toggle('je-checked', !!el.querySelector('input:checked')));
        hub.querySelectorAll('.je-tge-row').forEach(el => el.classList.toggle('je-open', !!el.querySelector('.je-tge-expand[aria-expanded="true"]')));
    };
    mark();
    const redrawn = new MutationObserver(mark);
    redrawn.observe(hub, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-expanded'] });
    hub.addEventListener('change', mark);
    document.addEventListener('je:tag-layout-changed', mark);
    return () => {
        redrawn.disconnect();
        hub.removeEventListener('change', mark);
        document.removeEventListener('je:tag-layout-changed', mark);
    };
}
