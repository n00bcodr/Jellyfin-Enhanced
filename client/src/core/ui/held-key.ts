/**
 * Whether a key presses the control that has the focus: Enter or OK and the space bar, on whatever keyboard, and A of a gamepad. It
 * comes with Enter's number only (jellyfin-web's gamepadtokey.js), and in Jellyfin's Xbox app with one of its own (keyboardNavigation.js).
 */
export const isPressKey = (event: KeyboardEvent): boolean => event.key === 'Enter' || event.key === ' ' || event.code === 'Space' || event.keyCode === 13 || event.keyCode === 195;

/**
 * A press that moves the focus on: when its key (OK on a remote, Enter) is held down a moment too long, the browser sends it
 * again and again, and would press what has the focus by now. After `pressOnce()` it presses nothing until it is let go.
 */
export function pressOnce(): void {
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', letGo, true);
}
function letGo(): void {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', letGo, true);
}
function onKey(event: KeyboardEvent): void {
    // Another press: the one before is over. (Its end can have gone to a frame or another window.)
    if (!event.repeat) { letGo(); return; }
    if (!isPressKey(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
}
