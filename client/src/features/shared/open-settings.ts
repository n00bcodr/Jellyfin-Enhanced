/** `jeLazyGroup` marks the loader's stand-in, which is there until the code of the settings is (bootstrap/loader/group-triggers.ts). */
type Open = (() => Promise<unknown> | void) & { readonly jeLazyGroup?: string; jeAsked?: boolean };

/**
 * Opens JE's settings. The stand-in makes every call it got, and each call opens or closes them in turn: a second press
 * while the code is on its way would close them again. If the code does not come, the next press asks for it anew.
 * That it has been asked is written on the stand-in: this file is built into several others, which would not know of each other.
 */
export function openSettings(JE: { showEnhancedPanel?: Open }): void {
    const open = JE.showEnhancedPanel;
    if (!open || open.jeAsked) return;
    open.jeAsked = !!open.jeLazyGroup;
    void Promise.resolve(JE.showEnhancedPanel?.()).finally(() => { open.jeAsked = false; });
}
