import { isAltGr } from '../shared/alt-gr';

/** Jellyfin's own field; other pages have search fields too. */
const FIELD = '#searchPage:not(.hide) #searchTextInput';
const ADDRESS = /^#\/search\b/;
/** Its page is a script of its own: over a slow connection it comes late the first time. */
const WAIT_MS = 10_000;
/** Pressed for another key: on many keyboards the slash needs Shift. */
const MODIFIERS = new Set(['Shift', 'AltGraph', 'Control', 'Alt', 'Meta', 'CapsLock']);
export interface SearchKeyBridge {
    core?: { dom?: { waitForElement?(selector: string, options: { timeout: number; quiet: boolean; signal: AbortSignal }): Promise<Element | null> } };
}

/**
 * Opens Jellyfin's search. Its page takes a moment to come: letters typed until then are for its field, not shortcuts.
 * @param isTyping Whether a field on the page has the focus.
 */
export function createSearchKey(JE: SearchKeyBridge, isTyping: () => boolean) {
    /** The search on its way, and what was typed for it so far. */
    let coming: { typed: string; readonly wait: AbortController } | null = null;
    /** The press that asked for it, until another key goes down. */
    let held: { readonly code: string; readonly key: string } | null = null;

    /** Somebody does something else, or the page is there. */
    function stop(): void {
        document.removeEventListener('pointerdown', stop, true);
        window.removeEventListener('hashchange', wentBack);
        coming?.wait.abort();
        coming = null;
    }
    /**
     * The way back to another page. The router's own new addresses are not told as a hashchange: one may be a page that
     * was opened before the search and only now has loaded. Nor is a menu that closes, a step back at the same address.
     */
    function wentBack(): void { if (!ADDRESS.test(location.hash)) stop(); }
    function arrived(field: Element | null): void {
        const words = coming?.typed;
        stop();
        if (!(field instanceof HTMLInputElement)) return;
        field.focus();
        if (!words) return;
        // Jellyfin gives its field the focus before JE hears of the page: what is in it came after these words.
        // Past React's own setter, so that the event below is a change to it.
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, words + field.value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    /** Neither the field, nor Jellyfin's player, nor a list that jumps to a letter hears this key. */
    function keep(event: KeyboardEvent): true {
        event.preventDefault();
        event.stopImmediatePropagation();
        return true;
    }
    return {
        open(event: KeyboardEvent): void {
            held = { code: event.code, key: event.key };
            const button = document.querySelector<HTMLElement>('button.headerSearchButton');
            const waitForElement = JE.core?.dom?.waitForElement;
            button?.click();
            const field = document.querySelector(FIELD);
            if (field) { arrived(field); return; }
            if (!button || !waitForElement || coming) return;
            // A space or Enter in the words would press the card that has the focus.
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
            const mine = coming = { typed: '', wait: new AbortController() };
            document.addEventListener('pointerdown', stop, true);
            window.addEventListener('hashchange', wentBack);
            void waitForElement(FIELD, { timeout: WAIT_MS, quiet: true, signal: mine.wait.signal }).then(found => { if (coming === mine) arrived(found); });
        },
        opening: (): boolean => coming !== null,
        /** Asked for every key before anything else is. @returns Whether it was for the search, which has it then. */
        takes(event: KeyboardEvent): boolean {
            if (MODIFIERS.has(event.key)) return false;
            if (event.repeat && event.code === held?.code) return keep(event);
            // By its sign, too: where the slash is Shift+7, a 7 is one. (A key of a game controller has no code at all.)
            const again = held !== null && event.code === held.code && event.key === held.key;
            held = null;
            if (!coming) return false;
            const field = document.querySelector(FIELD);
            if (event.key === 'Escape' || (!field && isTyping())) { stop(); return false; }
            // On a Mac, Option writes letters (ł, ß); an Arabic or Hindi key can write two at once. Other keys have ASCII names.
            // AltGr reaches the browser as Ctrl+Alt or Alt, and still writes a sign.
            const written = event.key > '\x7f';
            const sign = written || event.key.length === 1;
            if (event.metaKey || ((event.ctrlKey || (event.altKey && !written)) && !(sign && isAltGr(event)))) return false;
            if (event.key === 'Backspace') coming.typed = coming.typed.slice(0, -1);
            else if (sign) {
                // The same key once more, because nothing seemed to happen. As a letter or a digit it may begin the words.
                const pressedAgain = again && !coming.typed && !/[\p{L}\p{N}]/u.test(event.key);
                if (!pressedAgain) coming.typed += event.key;
            } else if (event.key !== 'Enter') return false;
            if (field) arrived(field);
            return keep(event);
        },
    };
}
