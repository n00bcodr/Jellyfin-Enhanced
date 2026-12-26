/** Adds a stylesheet to the page once, under its id. */
export function injectStyleOnce(id: string, css: string): void {
    if (typeof document === 'undefined' || !document.head || document.getElementById(id)) return;
    const style = document.createElement('style');
    style.id = id;
    style.textContent = css;
    document.head.appendChild(style);
}
