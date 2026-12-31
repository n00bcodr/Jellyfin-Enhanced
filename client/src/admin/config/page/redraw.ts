/**
 * Draws a box of the Overview only when what it shows changes. The dependencies are looked at again after every switch
 * and several times while the page opens, mostly with the same outcome; drawing it anew made the browser lay the page
 * out each time, and took the keyboard focus from a card.
 */
export function createRedraw(): (box: HTMLElement, content: unknown, draw: () => void) => void {
    const drawn = new WeakMap<HTMLElement, { content: string; first: ChildNode | null }>();
    return (box, content, draw) => {
        const now = JSON.stringify(content), last = drawn.get(box);
        // Something else can have been put into the box since.
        if (last?.first && last.first === box.firstChild && last.content === now) return;
        box.textContent = '';
        draw();
        drawn.set(box, { content: now, first: box.firstChild });
    };
}
