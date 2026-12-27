/**
 * What the pause screen offers other plugins: an element they may fill, and two events on `document` that say when. The
 * element's id, the names of the events and their `detail` are a contract with plugins we do not know, upstream's as much
 * as ours: docs/advanced/pause-screen-extensions.md.
 */
import { isPress } from './pause-view';

const FIELD = 'input, select, textarea, [contenteditable]:not([contenteditable="false"])';
const CONTROL = 'button, a[href], summary, [role="button"]';

/** @param disc The slot stands before it on the overlay: while the slot holds anything, the disc makes room (pause-screen.css). */
export function createPauseExtensions(overlay: HTMLElement, disc: HTMLElement) {
    const slot = document.createElement('div');
    slot.id = 'pause-screen-extensions';
    disc.before(slot);
    // On a small phone held sideways the texts make room, too. (Not by a `:has()`: with a `:not()` in it every page would pay for it.)
    const filled = new MutationObserver(() => overlay.classList.toggle('pause-screen-extended', !slot.matches(':empty')));
    filled.observe(slot, { childList: true });
    let shown: { itemId: string | null } | null = null;
    const waiting: CustomEvent[] = [];

    /** An error of a listener ends in the console, not here: that is how dispatchEvent works. */
    function tell(name: 'shown' | 'hidden', itemId: string | null) {
        // A plugin that closes the pause screen as it opens: the others hear of the one before they hear of the other.
        waiting.push(new CustomEvent(`je:pause-screen-${name}`, { detail: { itemId, container: slot } }));
        if (waiting.length > 1) return;
        while (waiting[0]) { document.dispatchEvent(waiting[0]); waiting.shift(); }
    }

    /** Whether a key on a control in the slot belongs to that control: every key in a field, Space and Enter on what can be pressed. */
    function ownsKey(event: KeyboardEvent): boolean {
        if (!(event.target instanceof Node && slot.contains(event.target))) return false;
        const target = event.composedPath()[0]; // the control itself, also in an open shadow root
        return target instanceof Element
            && (!!target.closest(FIELD) || (isPress(event) && !!target.closest(CONTROL)));
    }

    // Jellyfin's player listens on document: Space plays, letters are shortcuts, the wheel is the volume.
    slot.addEventListener('wheel', event => event.stopPropagation(), { passive: true });
    slot.addEventListener('keydown', event => { if (ownsKey(event)) event.stopPropagation(); });

    /**
     * In Firefox the player drops a click unless it saw a press on its target before, and a key, a label and a form make none.
     * It is shown one, on window; the sections never get it.
     */
    const pressFirst = (event: MouseEvent) => {
        if (!(event.target instanceof Node && slot.contains(event.target))) return;
        for (const type of ['pointerdown', 'pointerup']) {
            slot.addEventListener(type, press => press.stopPropagation(), { capture: true, once: true });
            event.target.dispatchEvent(new Event(type, { bubbles: true }));
        }
    };
    window.addEventListener('click', pressFirst, true);

    function close() {
        if (!shown) return;
        const { itemId } = shown;
        shown = null;
        tell('hidden', itemId);
    }
    return {
        ownsKey,
        /** The pause screen describes this title. Each opening starts with an empty slot, in its place whatever a plugin did with it. */
        open(itemId: string | null) {
            if (shown?.itemId === itemId) return;
            close();
            slot.replaceChildren();
            disc.before(slot);
            shown = { itemId };
            tell('shown', itemId);
        },
        /** It has closed. Nothing happens when it was not open. */
        close,
        destroy() { filled.disconnect(); window.removeEventListener('click', pressFirst, true); },
    };
}
