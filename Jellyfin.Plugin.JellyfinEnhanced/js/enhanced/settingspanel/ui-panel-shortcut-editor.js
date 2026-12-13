/**
 * @file Click-to-rebind editor for the shortcut keys shown in the panel's
 * Shortcuts tab (rebind, conflict shake, Backspace-to-reset).
 * Split from ui.js (code motion; bodies verbatim).
 */
(function(JE) {
    'use strict';

    JE.internals = JE.internals || {};
    const internal = JE.internals.enhancedUi = JE.internals.enhancedUi || {};

    /**
     * Wires the shortcut-key rebinding behaviour inside the open panel.
     * @param {object} ctx Shared panel context assembled in ui-panel.js.
     */
    // Actions that only fire on the video player page (see JE.keyListener).
    const PLAYER_ACTIONS = new Set([
        'BookmarkCurrentTime', 'CycleAspectRatio', 'ShowPlaybackInfo', 'SubtitleMenu', 'AudioMenu',
        'CycleSubtitleTracks', 'TurnSubtitlesOff', 'CycleAudioTracks', 'ResetPlaybackSpeed', 'IncreasePlaybackSpeed',
        'DecreasePlaybackSpeed', 'OpenEpisodePreview', 'SkipIntroOutro', 'FrameStepBack',
        'FrameStepForward', 'DecreaseSubtitleOffset', 'IncreaseSubtitleOffset', 'JumpToLastPosition',
        'SubtitleSync'
    ]);

    // Keys Jellyfin's built-in player handles natively (combo format matches JE.keyListener).
    const JELLYFIN_PLAYER_KEYS = new Set([
        ' ', 'Enter', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
        'PageUp', 'PageDown', 'Home', 'End', 'K', 'J', 'L', 'M', 'F', 'Shift+N', 'Shift+P'
    ]);

    internal.wireShortcutEditor = function(ctx) {
        const { help, pluginShortcuts, primaryAccentColor, kbdBackground } = ctx;

        // --- Shortcut Key Binding Logic ---
        // Overrides that failed to load (null) are unknown: every change saves the
        // whole list, so a rebind would replace all of them. Keys stay read-only.
        if (!JE.pluginConfig.DisableAllShortcuts && JE.userConfig?.shortcuts) {
            const displayKey = (key) => key || JE.t('panel_shortcuts_disabled') || 'Disabled';

            const applyDisabledVisuals = (action) => {
                const keyElement = help.querySelector(`.shortcut-key[data-action="${action}"]`);
                if (!keyElement) return;
                const isDisabled = JE.state.activeShortcuts[action] === '';
                const row = keyElement.closest('div[style*="justify-content: space-between"]');
                if (row) row.style.opacity = isDisabled ? '0.5' : '';
            };

            const setShortcutDisabled = (action, disabled) => {
                const shortcutIndex = JE.userConfig.shortcuts.Shortcuts.findIndex(s => s.Name === action);

                if (disabled) {
                    if (shortcutIndex > -1) {
                        JE.userConfig.shortcuts.Shortcuts[shortcutIndex].Key = '';
                    } else {
                        const defaultConfig = pluginShortcuts.find(s => s.Name === action);
                        JE.userConfig.shortcuts.Shortcuts.push({ ...defaultConfig, Key: '' });
                    }
                    JE.state.activeShortcuts[action] = '';
                } else {
                    const defaultConfig = pluginShortcuts.find(s => s.Name === action);
                    const defaultKey = defaultConfig ? defaultConfig.Key : '';
                    if (shortcutIndex > -1) {
                        JE.userConfig.shortcuts.Shortcuts.splice(shortcutIndex, 1);
                    }
                    JE.state.activeShortcuts[action] = defaultKey;
                }

                JE.saveUserSettings('shortcuts.json', JE.userConfig.shortcuts);

                const keyElement = help.querySelector(`.shortcut-key[data-action="${action}"]`);
                if (keyElement && document.activeElement !== keyElement) {
                    keyElement.textContent = displayKey(JE.state.activeShortcuts[action]);
                }

                const labelWrapper = keyElement ? keyElement.parentElement.nextElementSibling : null;
                const indicator = labelWrapper ? labelWrapper.querySelector('.modified-indicator') : null;
                if (disabled) {
                    if (labelWrapper && !indicator) {
                        const newIndicator = document.createElement('span');
                        newIndicator.className = 'modified-indicator';
                        newIndicator.title = 'Modified by user';
                        newIndicator.style.cssText = `color:${primaryAccentColor}; font-size: 20px; line-height: 1;`;
                        newIndicator.textContent = '•';
                        labelWrapper.prepend(newIndicator);
                    }
                } else if (indicator) {
                    indicator.remove();
                }

                applyDisabledVisuals(action);
            };

            const shortcutKeys = help.querySelectorAll('.shortcut-key:not([data-readonly])');
            shortcutKeys.forEach(keyElement => {
                const getOriginalKey = () => JE.state.activeShortcuts[keyElement.dataset.action];

                keyElement.addEventListener('click', () => keyElement.focus());

                // Leaves "Waiting" by handing focus to the panel. A plain blur() goes to nothing, and the
                // panel's focus guard (ui-panel.js) then puts focus back on this key, which reads Waiting again.
                const leaveEditMode = () => {
                    if (help.isConnected) help.focus({ preventScroll: true });
                    if (document.activeElement === keyElement) keyElement.blur();
                };

                keyElement.addEventListener('focus', () => {
                    keyElement.textContent = JE.t('panel_shortcuts_listening');
                    keyElement.style.borderColor = primaryAccentColor;
                    keyElement.style.width = '100px';
                });

                keyElement.addEventListener('blur', () => {
                    keyElement.textContent = displayKey(getOriginalKey());
                    keyElement.style.borderColor = 'transparent';
                    keyElement.style.width = 'auto';
                });

                keyElement.addEventListener('keydown', (e) => {
                    e.preventDefault();
                    e.stopPropagation();

                    const action = keyElement.dataset.action;

                    if (e.key === 'Backspace') {
                        setShortcutDisabled(action, false);
                        leaveEditMode();
                        return;
                    }

                    if (e.key === 'Delete') {
                        setShortcutDisabled(action, true);
                        leaveEditMode();
                        return;
                    }

                    if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) {
                        return; // Don't allow setting only a modifier key
                    }

                    const labelWrapper = keyElement.parentElement.nextElementSibling;
                    const combo = JE.keyCombo(e);
                    // Stored bindings may list their modifiers in any order ("Shift+Ctrl+S");
                    // compare them the way the key listener does (events.js).
                    const canonical = JE.internals.canonicalCombo || (value => value);
                    const existingAction = Object.keys(JE.state.activeShortcuts).find(name => canonical(JE.state.activeShortcuts[name]) === combo);
                    // Player actions can't take keys Jellyfin's own player already handles,
                    // otherwise both would fire on one press.
                    const isReservedPlayerKey = PLAYER_ACTIONS.has(action) && JELLYFIN_PLAYER_KEYS.has(combo);
                    // '?' (with or without modifiers) opens this panel (events.js), so it can never be bound.
                    const isPanelKey = e.key === '?';
                    if (isPanelKey || isReservedPlayerKey || (existingAction && existingAction !== action)) {
                        keyElement.style.background = 'rgb(255 0 0 / 60%)';
                        keyElement.classList.add('shake-error');
                        setTimeout(() => {
                            keyElement.classList.remove('shake-error');
                            if (document.activeElement === keyElement) {
                                keyElement.style.background = kbdBackground;
                            }
                        }, 500);
                            // Reject the new keybinding and stop the function
                        return;
                    }

                    // Update or add the shortcut override
                    let userShortcut = JE.userConfig.shortcuts.Shortcuts.find(s => s.Name === action);
                    if (userShortcut) {
                        userShortcut.Key = combo;
                    } else {
                        const defaultConfig = pluginShortcuts.find(s => s.Name === action);
                        JE.userConfig.shortcuts.Shortcuts.push({ ...defaultConfig, Key: combo });
                    }
                    JE.saveUserSettings('shortcuts.json', JE.userConfig.shortcuts);

                    // Update active shortcuts
                    JE.state.activeShortcuts[action] = combo;

                    // Update the UI and exit edit mode
                    keyElement.textContent = combo;
                    if (labelWrapper && !labelWrapper.querySelector('.modified-indicator')) {
                        const indicator = document.createElement('span');
                        indicator.className = 'modified-indicator';
                        indicator.title = 'Modified by user';
                        indicator.style.cssText = `color:${primaryAccentColor}; font-size: 20px; line-height: 1;`;
                        indicator.textContent = '•';
                        labelWrapper.prepend(indicator);
                    }
                    applyDisabledVisuals(action);
                    leaveEditMode();
                });
            });

            help.querySelectorAll('.shortcut-toggle').forEach(toggleButton => {
                toggleButton.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const action = toggleButton.dataset.action;
                    const isDisabled = JE.state.activeShortcuts[action] === '';
                    setShortcutDisabled(action, !isDisabled);
                });
            });
        }
    };

})(window.JellyfinEnhanced);
