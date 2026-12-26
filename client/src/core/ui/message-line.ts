/**
 * The place JE's short messages go to: a line that stays on the page. A screen reader reads what is added to a line it
 * knows already; of a box that comes with its text in it, several say nothing. (Something that failed is an "alert":
 * that they read wherever it comes up, and at once.)
 * @param quiet For something that is only said: what is on the screen stays as it is.
 */
export function messageLine(document: Document, quiet = false): HTMLElement {
    let line = document.getElementById('je-messages');
    if (!line) {
        line = document.createElement('div');
        line.id = 'je-messages';
        line.setAttribute('aria-live', 'polite');
        document.body.append(line);
    }
    // The newest message lies on top of those that are still there, also of an alert, which stands after the line: each goes
    // one layer down, so they keep the order they came in. (One that was lifted over a dialog stays there.)
    if (!quiet) for (const box of document.querySelectorAll<HTMLElement>('#je-messages>*,.jellyfin-enhanced-toast,.je-tie-toast')) {
        const layer = +box.style.zIndex || 99999;
        if (layer < 1e5) box.style.zIndex = `${layer - 1}`;
    }
    return line;
}
