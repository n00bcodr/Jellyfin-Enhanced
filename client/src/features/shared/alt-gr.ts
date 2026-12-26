/**
 * Whether AltGr is active on this key press: on Windows it reaches the browser as Ctrl and Alt together,
 * on other systems as Alt, while still typing a sign.
 */
export const isAltGr = (event: KeyboardEvent): boolean => event.getModifierState?.('AltGraph') === true;
