import { isAltGr } from '../shared/alt-gr';

/** How long after a letter the next one still belongs to the same word: a page that takes the focus stands still first. */
const PAUSE_MS = 10_000;
/** Keys that go on with a word without being a letter of it (Control precedes AltGraph on Windows). */
const WITHIN = new Set(['Backspace', 'Delete', 'Shift', 'CapsLock', 'Control', 'AltGraph', 'Dead', 'Process']);

/** A text field letters are typed into (a dropdown takes them too, but there they pick an option). */
function fieldInFocus(): HTMLElement | null {
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement)) return null;
    return ['INPUT', 'TEXTAREA'].includes(focused.tagName) || focused.isContentEditable ? focused : null;
}

/**
 * A word is finished in the field it was begun in. Jellyfin's list page moves the focus to its first card when its titles
 * have arrived, also when the viewer has gone on to the search meanwhile and is typing: the rest of the word went to that
 * card, and its next letter that is a shortcut of ours opened something, as R does a random title. A letter that follows
 * within a few seconds gets the field back. Not when the viewer left it (with the pointer, Tab, Enter, Escape or an arrow)
 * or a script only let it go, with nothing else in focus. Until the signal says stop.
 */
export function finishTypedWords(signal: AbortSignal): void {
    let word: { field: HTMLElement; at: number } | null = null;
    document.addEventListener('pointerdown', () => { word = null; }, { capture: true, passive: true, signal });
    document.addEventListener('keydown', event => {
        if (WITHIN.has(event.key) || (event.key === 'Alt' && isAltGr(event))) return;
        if (event.key.length !== 1 || event.metaKey || (!isAltGr(event) && (event.ctrlKey || event.altKey))) { word = null; return; }
        const now = event.timeStamp, field = fieldInFocus(); // When it was pressed, not when a busy page came to it.
        if (field) { word = { field, at: now }; return; }
        const taker = document.activeElement;
        if (!word || now - word.at > PAUSE_MS || !taker || taker === document.body || taker.tagName === 'SELECT') { word = null; return; }
        word.field.focus({ preventScroll: true }); // Does nothing when the field is gone or hidden.
        if (document.activeElement === word.field) word.at = now; else word = null;
    }, { capture: true, signal });
}
