/**
 * @file Settings-tab wiring: feature toggles, subtitle styling/position
 * controls and subtitle presets. The Media Tags section's settings controls
 * are wired apart (media-tags-settings.ts), because that section can arrive
 * after the panel has opened (media-tags-section.ts).
 * Strict TypeScript replacement of the module split from ui.js (same markup, ids and behaviour).
 */
import type { JsonValue } from '../../contracts/generated';
import { apiClient, optionalApiClient, panelHost, registry, settingsPanelContext, type FontFamilyPreset, type FontSizePreset, type PanelBridge } from './host';
import type { PanelContext } from './context';
import { isPressKey } from '../../core/ui/held-key';
import { isTvBackKey } from '../../core/ui/tv-back';
import { closestTarget, controlChecked, controlValue, inputById, queryElements, requireId, selectById } from '../shared/dom';
import { entryAt, isSafeCssColor, knownColor } from '../shared/settings-values';
import { installMediaTagsSettings } from './media-tags-settings';
import { bindSettingToggle } from './setting-toggles';
import { activeSubtitleIsBitmap, clampPauseDelay, clampPosition, colorWithAlpha } from './subtitle-format';

type Deps = Pick<PanelBridge, 'internals' | 'core' | 'currentSettings' | 'userConfig' | 'pluginConfig' | 'saveUserSettings' | 'toast' | 't'
    | 'escapeHtml' | 'setSettingInherited' | 'isSettingInherited' | 'inheritedSettingKeys'
    | 'addRandomButton' | 'getSubtitleTextShadow' | 'applySavedStylesWhenReady' | 'applySubtitlePosition'
    | 'applySubtitleStyles' | 'decodeSubtitleColor' | 'subtitlePresets' | 'fontSizePresets' | 'fontFamilyPresets' | 'subtitleTextEffectPresets'>;
type SettingsContext = Pick<PanelContext, 'resetAutoCloseTimer'> & Partial<Pick<PanelContext, 'help' | 'registerSearch' | 'onClose' | 'onHide' | 'whenWanted' | 'saveLater' | 'mediaTagsPending'>>;
type MiscContext = Pick<PanelContext, 'primaryAccentColor' | 'resetAutoCloseTimer' | 'closePanel'> & Partial<Pick<PanelContext, 'whenWanted'>>;
type PresetType = 'style' | 'font-size' | 'font-family' | 'text-effect';

type Way = readonly [right: number, down: number];
const LEFT: Way = [-1, 0], UP: Way = [0, -1], RIGHT: Way = [1, 0], DOWN: Way = [0, 1];
/**
 * The way each arrow key goes. By number, as jellyfin-web knows them (keyboardNavigation.js): what a gamepad and an old TV send has
 * another name, or none. Then the arrows of some remotes, and in the Xbox app the cross and the left stick.
 */
const ARROWS: Readonly<Record<number, Way>> = {
    37: LEFT, 38: UP, 39: RIGHT, 40: DOWN,
    138: UP, 139: DOWN, 140: LEFT, 141: RIGHT,
    203: UP, 204: DOWN, 205: LEFT, 206: RIGHT,
    211: UP, 212: DOWN, 213: RIGHT, 214: LEFT,
};

/** Marks the chosen one of a group of subtitle looks, or none: by its border, and in words for a screen reader. */
const markChosen = (group: Element, chosen: Element | null, colour = 'transparent') => {
    queryElements(group, '.preset-box').forEach(box => {
        box.style.setProperty('border', `2px solid ${box === chosen ? colour : 'transparent'}`, 'important');
        box.setAttribute('aria-pressed', String(box === chosen));
    });
};

/** A random-source list item from /Items (untrusted). */
interface SourceItem { id: string; name: string; type: unknown }
const sourceItems = (response: unknown): SourceItem[] => {
    const items: unknown = response !== null && typeof response === 'object' ? Reflect.get(response, 'Items') : undefined;
    if (!Array.isArray(items)) return [];
    return items.filter((item): item is object => item !== null && typeof item === 'object').map((item) => {
        const id: unknown = Reflect.get(item, 'Id');
        const name: unknown = Reflect.get(item, 'Name');
        return { id: typeof id === 'string' ? id : String(id), name: typeof name === 'string' ? name : '', type: Reflect.get(item, 'Type') };
    });
};

function installUiPanelSettings(JE: Deps, featureCtx = settingsPanelContext(JE)): void {
    const internal = registry(JE);
    installMediaTagsSettings(JE, internal, featureCtx);

    const { showReleaseNotesNotification } = internal;

    /** The subtitle size preset a stored index selects; an index the presets lack shows Normal, as the template does. */
    const fontSizeAt = (value: JsonValue | undefined): FontSizePreset | undefined => entryAt(JE.fontSizePresets, value, 2) || JE.fontSizePresets[2];
    /** The subtitle font preset a stored index selects; an index the presets lack shows the first. */
    const fontFamilyAt = (value: JsonValue | undefined): FontFamilyPreset | undefined => entryAt(JE.fontFamilyPresets, value, 0) || JE.fontFamilyPresets[0];
    const requirePreset = <T>(preset: T | undefined, what: string): T => {
        if (preset === undefined) throw new TypeError(`Missing subtitle ${what} preset`);
        return preset;
    };

    // Position-tab preview text ("AaBbCcDd") mirrors the real font family, and
    // its size scaled relative to "Normal" so it stays legible in the small
    // preview box instead of rendering at the real on-video vw-based size.
    // Module-scoped (not inside wireSettingsListeners) since it's also called
    // from wireMiscSettingsControls' preset-click handlers, a separate closure.
    const updatePositionPreviewFont = (fontSizePreset: FontSizePreset | undefined, fontFamilyPreset: FontFamilyPreset | undefined) => {
        const posPreviewEl = document.getElementById('subtitlePositionPreview');
        const normal = JE.fontSizePresets[2];
        if (!posPreviewEl || !fontSizePreset || !fontFamilyPreset || !normal) return;
        const px = Math.max(8, Math.min(22, 13 * (fontSizePreset.size / normal.size)));
        posPreviewEl.style.fontSize = `${px}px`;
        posPreviewEl.style.fontFamily = fontFamilyPreset.family;
    };

    /**
     * Wires the feature toggles and subtitle styling/position controls of the
     * Settings tab. The Media Tags section's controls are wired with them
     * unless that section's code is still loading (ctx.mediaTagsPending).
     * @param ctx Shared panel context assembled in ui-panel.ts.
     */
    internal.wireSettingsListeners = function(ctx: SettingsContext) {
        const { resetAutoCloseTimer } = ctx;

        // Detail-page languages belong to UI Settings, including search results.
        const unregisterAudioSearch = ctx.registerSearch?.({
            pane: 'ui',
            /** Find the moved detail-page preference by its visible label. */
            search(query) {
                const control = ctx.help?.querySelector('[data-pane="ui"] #showAudioLanguagesToggle');
                const label = JE.t('panel_settings_ui_audio_languages');
                return control instanceof HTMLElement && label.toLowerCase().includes(query) ? [{ label, path: JE.t('panel_settings_ui'),
                    run() { control.scrollIntoView?.({ block: 'center' }); control.focus({ preventScroll: true }); } }] : [];
            },
        });
        if (unregisterAudioSearch) ctx.onClose?.(unregisterAudioSearch);

        const addSettingToggleListener = (id: string, setting: string, feature: string, apply?: (checked: boolean) => void) =>
            bindSettingToggle(JE, ctx, { id, setting, feature, ...(apply && { apply }) });
        /** A details-page chip's switch: switched off, the chip leaves the page. */
        const addDetailChipToggle = (id: string, setting: string, feature: string, chip: string) => addSettingToggleListener(id, setting, feature, (checked) => {
            if (!checked) document.querySelectorAll(`.mediaInfoItem-${chip}`).forEach(el => el.remove());
        });

        /** A select that stores its value under one setting key. */
        const addSelectListener = (id: string, settingKey: string) => {
            const select = document.getElementById(id);
            if (!select) return;
            select.addEventListener('change', (e) => {
                JE.currentSettings[settingKey] = controlValue(e.target);
                JE.saveUserSettings('settings.json', JE.currentSettings);
                resetAutoCloseTimer();
            });
        };

        addSettingToggleListener('autoPauseToggle', 'autoPauseEnabled', 'feature_auto_pause');
        addSettingToggleListener('autoResumeToggle', 'autoResumeEnabled', 'feature_auto_resume');
        addSettingToggleListener('autoPipToggle', 'autoPipEnabled', 'feature_auto_pip');
        for (const [type, feature] of [['Intro', 'feature_auto_skip_intro'], ['Outro', 'feature_auto_skip_outro'], ['Recap', 'panel_settings_auto_skip_recap'], ['Preview', 'panel_settings_auto_skip_preview'], ['Commercial', 'panel_settings_auto_skip_commercial']] as const) addSettingToggleListener(`autoSkip${type}Toggle`, `autoSkip${type}`, feature);
        addSettingToggleListener('randomButtonToggle', 'randomButtonEnabled', 'feature_random_button', () => JE.addRandomButton());
        addSettingToggleListener('randomUnwatchedOnly', 'randomUnwatchedOnly', 'feature_unwatched_only');
        addSettingToggleListener('randomScopeCurrentContainer', 'randomScopeCurrentContainer', 'feature_random_scope_current');
        addDetailChipToggle('showWatchProgressToggle', 'showWatchProgress', 'feature_watch_progress_display', 'watchProgress');
        // Watch progress selects
        addSelectListener('watchProgressModeSelect', 'watchProgressMode');
        addSelectListener('watchProgressTimeFormatSelect', 'watchProgressTimeFormat');
        addDetailChipToggle('showFileSizesToggle', 'showFileSizes', 'feature_file_size_display', 'fileSize');
        addDetailChipToggle('showItemBitrateToggle', 'showItemBitrate', 'feature_bitrate_display', 'bitrate');
        // Only built while the administrator offers the badge and there is a Requests tab for it.
        if (document.getElementById('requestsStatusBadgeToggle')) {
            addSettingToggleListener('requestsStatusBadgeToggle', 'requestsStatusBadgeEnabled', 'panel_settings_ui_request_updates', () => {
                featureCtx.peer('requestsTabBadge')?.settingChanged?.();
            });
        }
        addDetailChipToggle('showAudioLanguagesToggle', 'showAudioLanguages', 'feature_audio_language_display', 'audioLanguage');
        addSettingToggleListener('removeContinueWatchingToggle', 'removeContinueWatchingEnabled', 'feature_remove_continue_watching');
        addSettingToggleListener('pauseScreenToggle', 'pauseScreenEnabled', 'feature_custom_pause_screen', () => featureCtx.peer('initializePauseScreen')?.());

        const pauseScreenDelayInput = document.getElementById('pauseScreenDelayInput');
        if (pauseScreenDelayInput instanceof HTMLInputElement) {
            // Without this, digit keydowns bubble to the document and Jellyfin's
            // native player intercepts them as percent-seek shortcuts (0-9)
            // instead of letting them reach the input.
            pauseScreenDelayInput.addEventListener('keydown', (e) => { if (!isTvBackKey(e)) e.stopPropagation(); });
            pauseScreenDelayInput.addEventListener('change', () => {
                const val = clampPauseDelay(pauseScreenDelayInput.value);
                pauseScreenDelayInput.value = String(val);
                JE.currentSettings.pauseScreenDelaySeconds = val;
                JE.saveUserSettings('settings.json', JE.currentSettings);
                // The running pause screen takes the new delay over.
                featureCtx.peer('initializePauseScreen')?.();
            });
        }
        addSettingToggleListener('disableCustomSubtitleStyles', 'disableCustomSubtitleStyles', 'feature_disable_custom_subtitle_styles', () => JE.applySavedStylesWhenReady());
        addSettingToggleListener('longPress2xEnabled', 'longPress2xEnabled', 'feature_long_press_2x_speed');
        addSettingToggleListener('subtitleSyncButtonEnabled', 'subtitleSyncButtonEnabled', 'feature_subtitle_sync_button', () => featureCtx.peer('addSubtitleSyncButton')?.());
        const redrawPlayerButtons = () => featureCtx.peer('addPlayerButtons')?.();
        addSettingToggleListener('pipButtonEnabled', 'pipButtonEnabled', 'feature_pip_button', redrawPlayerButtons);
        addSettingToggleListener('jumpBackButtonEnabled', 'jumpBackButtonEnabled', 'feature_jump_back_button', redrawPlayerButtons);

        // --- Dynamic subtitle-styling warnings ---
        // Both warnings only matter when JE's custom subtitle styling is actually
        // in play (disableCustomSubtitleStyles off) -- otherwise nothing is being
        // applied and flagging why it "wouldn't work" is just noise.
        // Position only takes effect when Jellyfin's own subtitle appearance is set
        // to "Custom" (native player settings write that choice to localStorage
        // per-user) -- non-Custom mode renders native browser ::cue captions instead
        // of the repositionable .videoSubtitles container. Color/font/size still
        // apply either way (JE styles both .videoSubtitlesInner and ::cue), so only
        // the position note needs to flag the missing setting.
        (function wireSubtitleStylingWarnings() {
            const positionNote = document.getElementById('je-subtitle-position-note');
            const formatWarning = document.getElementById('je-subtitle-format-warning');
            if (!positionNote && !formatWarning) return;

            const disableStylesCheckbox = document.getElementById('disableCustomSubtitleStyles');
            const stylesEnabled = () => !JE.currentSettings.disableCustomSubtitleStyles;

            const asked = (look: () => void) => { if (ctx.whenWanted) ctx.whenWanted('subtitles', look); else look(); };
            // Read once in each opening of the section -- this setting doesn't change while
            // the panel is up, so there's no need to re-read localStorage on every
            // DOM mutation.
            if (positionNote) {
                let isCustom = false;
                const readAppearance = () => { try {
                    const userId = optionalApiClient()?.getCurrentUserId?.();
                    const raw = userId && localStorage.getItem(`${userId}-localplayersubtitleappearance3`);
                    const appearance: unknown = raw ? JSON.parse(raw) : null;
                    isCustom = appearance !== null && typeof appearance === 'object' && Reflect.get(appearance, 'subtitleStyling') === 'Custom';
                } catch { isCustom = false; } };

                const applyPositionNoteState = () => {
                    positionNote.style.display = (stylesEnabled() && !isCustom) ? 'flex' : 'none';
                };
                asked(() => { readAppearance(); applyPositionNoteState(); });
                if (disableStylesCheckbox) disableStylesCheckbox.addEventListener('change', applyPositionNoteState);
            }

            // Bitmap/graphical subtitle formats (ASS/SSA, PGS, VobSub, DVB) never
            // pass through the styled .videoSubtitlesInner text node -- they either
            // render to their own canvas client-side, or get burned directly into
            // the video pixels by a server-side transcode when the client can't
            // render them (confirmed live: a PGS track here shows up as
            // TranscodeReasons: ["SubtitleCodecNotSupported", ...] with no DOM
            // element at all). Checked once against the live playback session, as the
            // section opens, rather than polled: it's a network call, not a cheap read.
            if (formatWarning) {
                let isUnsupportedFormat = false;
                const applyFormatWarningState = () => {
                    formatWarning.style.display = (stylesEnabled() && isUnsupportedFormat) ? 'flex' : 'none';
                };
                if (disableStylesCheckbox) disableStylesCheckbox.addEventListener('change', applyFormatWarningState);
                asked(async () => {
                    try {
                        const client = apiClient(), device = client.deviceId?.();
                        const sessions = device ? await client.getSessions({ DeviceId: device }) : [];
                        isUnsupportedFormat = activeSubtitleIsBitmap(sessions);
                    } catch { isUnsupportedFormat = false; }
                    applyFormatWarningState();
                });
            }
        })();

        // Keeps the two panel previews showing the same text effect as the video.
        const syncPreviewTextShadow = (bgColor: string) => {
            const shadow = JE.getSubtitleTextShadow(bgColor);
            ['subtitleColorPreview', 'subtitlePositionPreview'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.style.textShadow = shadow;
            });
        };
        internal.syncSubtitlePreviewTextShadow = syncPreviewTextShadow;

        // Inline custom subtitle color pickers
        const customTextColorPicker = inputById('customSubtitleTextColorPicker');
        const customTextAlpha = inputById('customSubtitleTextAlpha');
        const customBgColorPicker = inputById('customSubtitleBgColorPicker');
        const customBgAlpha = inputById('customSubtitleBgAlpha');

        const updateCustomSubtitleColors = (moved: Element) => {
            if (!customTextColorPicker || !customTextAlpha || !customBgColorPicker || !customBgAlpha) {
                throw new TypeError('The custom subtitle colour controls are incomplete');
            }
            // Only the colour that was moved: another device may have changed the other one, which this panel does not show yet.
            const { customSubtitleTextColor: text, customSubtitleBgColor: background } = JE.currentSettings;
            const isText = moved === customTextColorPicker || moved === customTextAlpha;
            const textColor = !isText && isSafeCssColor(text) ? text : colorWithAlpha(customTextColorPicker.value, customTextAlpha.value);
            const bgColor = isText && isSafeCssColor(background) ? background : colorWithAlpha(customBgColorPicker.value, customBgAlpha.value);

            JE.currentSettings.customSubtitleTextColor = textColor;
            JE.currentSettings.customSubtitleBgColor = bgColor;
            JE.currentSettings.usingCustomColors = true;

            // None of the styles is the chosen one now
            const styleContainer = document.getElementById('subtitle-style-presets-container');
            if (styleContainer) markChosen(styleContainer, null);

            // Update live preview
            const preview = document.getElementById('subtitleColorPreview');
            if (preview) {
                preview.style.color = knownColor(textColor);
                preview.style.backgroundColor = knownColor(bgColor);
            }
            const posPreviewEl = document.getElementById('subtitlePositionPreview');
            if (posPreviewEl) {
                posPreviewEl.style.color = knownColor(textColor);
                posPreviewEl.style.backgroundColor = knownColor(bgColor);
            }
            syncPreviewTextShadow(bgColor);

            JE.applySavedStylesWhenReady();
            resetAutoCloseTimer();
        };

        // Every step of a drag shows at once; it is saved when the control is let go of. A panel that closes with the
        // colours still open saves them too.
        for (const control of [customTextColorPicker, customTextAlpha, customBgColorPicker, customBgAlpha]) {
            control?.addEventListener('input', () => { updateCustomSubtitleColors(control); ctx.saveLater?.(); });
            control?.addEventListener('change', () => { updateCustomSubtitleColors(control); JE.saveUserSettings('settings.json', JE.currentSettings); });
        }

        // --- Subtitle position drag grid ---
        const posGrid = document.getElementById('subtitlePositionGrid');
        const posPreview = document.getElementById('subtitlePositionPreview');
        const posResetBtn = document.getElementById('subtitlePositionReset');

        /** Where the subtitles are, for a screen reader. */
        const sayPosition = () => {
            const { subtitleHorizontalPosition: x = 50, subtitleVerticalPosition: y = 95 } = JE.currentSettings;
            posGrid?.setAttribute('aria-valuenow', String(x));
            posGrid?.setAttribute('aria-valuetext', `${String(x)}%, ${String(y)}%`);
        };
        sayPosition();

        if (posGrid) {
            const updatePosition = (rawX: number, rawY: number) => {
                const xPct = clampPosition(rawX);
                const yPct = clampPosition(rawY);
                if (posPreview) {
                    posPreview.style.left = `${xPct}%`;
                    posPreview.style.top = 'auto';
                    posPreview.style.bottom = `${100 - yPct}%`;
                }
                JE.currentSettings.subtitleHorizontalPosition = Math.round(xPct);
                JE.currentSettings.subtitleVerticalPosition = Math.round(yPct);
                sayPosition();
                if (typeof JE.applySubtitlePosition === 'function') JE.applySubtitlePosition();
            };

            const pctFrom = (clientX: number, clientY: number) => {
                const rect = posGrid.getBoundingClientRect();
                return {
                    x: ((clientX - rect.left) / rect.width) * 100,
                    y: ((clientY - rect.top) / rect.height) * 100
                };
            };
            const pctFromTouch = (e: TouchEvent) => {
                const touch = e.touches[0];
                return touch ? pctFrom(touch.clientX, touch.clientY) : null;
            };

            let dragging = false;

            posGrid.addEventListener('mousedown', (e) => {
                const { x, y } = pctFrom(e.clientX, e.clientY);
                updatePosition(x, y);
                dragging = true;
                e.preventDefault();
            });

            const onMouseMove = (e: MouseEvent) => {
                if (!dragging) return;
                const { x, y } = pctFrom(e.clientX, e.clientY);
                updatePosition(x, y);
                resetAutoCloseTimer();
            };
            const endDrag = () => {
                if (!dragging) return;
                dragging = false;
                JE.saveUserSettings('settings.json', JE.currentSettings);
            };

            posGrid.addEventListener('touchstart', (e) => {
                const at = pctFromTouch(e);
                if (at) updatePosition(at.x, at.y);
                dragging = true;
                e.preventDefault();
            }, { passive: false });

            const onTouchMove = (e: TouchEvent) => {
                if (!dragging) return;
                const at = pctFromTouch(e);
                if (at) updatePosition(at.x, at.y);
                resetAutoCloseTimer();
            };

            // The arrow keys move it too. With a remote they are the only way on to the next control as well: there OK takes
            // hold of the position first, and OK again, or leaving it, lets go.
            let moved = false;
            posGrid.addEventListener('keydown', (e) => {
                const tv = !!JE.core?.ui?.isTvLayout?.();
                if (tv && isPressKey(e)) {
                    e.preventDefault();
                    if (!e.repeat) posGrid.classList.toggle('je-held');
                    return;
                }
                const way = ARROWS[e.keyCode];
                if (!way || e.altKey || e.ctrlKey || e.metaKey || (tv && !posGrid.classList.contains('je-held'))) return;
                e.preventDefault();
                e.stopPropagation();
                const step = e.shiftKey ? 10 : e.repeat ? 2 : 1;
                updatePosition(Number(JE.currentSettings.subtitleHorizontalPosition ?? 50) + way[0] * step, Number(JE.currentSettings.subtitleVerticalPosition ?? 95) + way[1] * step);
                moved = true;
                ctx.saveLater?.();
                resetAutoCloseTimer();
            });
            posGrid.addEventListener('keyup', () => {
                if (!moved) return;
                moved = false;
                JE.saveUserSettings('settings.json', JE.currentSettings);
            });
            const letGo = () => { posGrid.classList.remove('je-held'); };
            posGrid.addEventListener('blur', letGo);
            // (Firefox sends no "blur" for what leaves the page with the panel, which is shown again as it was.)
            ctx.onHide?.(letGo);

            // The drag follows the pointer anywhere on the page; these document
            // listeners go with the panel (they used to outlive every closed one).
            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', endDrag);
            document.addEventListener('touchmove', onTouchMove, { passive: true });
            document.addEventListener('touchend', endDrag);
            ctx.onHide?.(endDrag);
            ctx.onClose?.(() => {
                document.removeEventListener('mousemove', onMouseMove);
                document.removeEventListener('mouseup', endDrag);
                document.removeEventListener('touchmove', onTouchMove);
                document.removeEventListener('touchend', endDrag);
                // A drag still held when the panel closes keeps its last position.
                endDrag();
            });
        }

        if (posResetBtn) {
            posResetBtn.addEventListener('click', () => {
                JE.currentSettings.subtitleHorizontalPosition = 50;
                JE.currentSettings.subtitleVerticalPosition = 95;
                if (posPreview) { posPreview.style.left = '50%'; posPreview.style.top = 'auto'; posPreview.style.bottom = '5%'; }
                sayPosition();
                if (typeof JE.applySubtitlePosition === 'function') JE.applySubtitlePosition();
                JE.saveUserSettings('settings.json', JE.currentSettings);
                resetAutoCloseTimer();
            });
        }
        if (!ctx.mediaTagsPending) internal.wireMediaTagsSettings?.(ctx);
    };

    /**
     * Wires the remaining panel controls: random-button item types, the
     * release-notes button, tag position selectors and subtitle preset grids.
     * @param ctx Shared panel context assembled in ui-panel.ts.
     */
    internal.wireMiscSettingsControls = function(ctx: MiscContext) {
        const { primaryAccentColor, resetAutoCloseTimer } = ctx;

        const includeMovies = requireId('randomIncludeMovies');
        const includeShows = requireId('randomIncludeShows');
        const wireItemType = (own: HTMLElement, other: HTMLElement, key: string, itemType: string) => {
            own.addEventListener('change', (e) => {
                const target = e.target;
                if (!controlChecked(target) && !controlChecked(other)) {
                    if (target instanceof HTMLInputElement) target.checked = true;
                    JE.toast(JE.t('toast_at_least_one_item_type'));
                    return;
                }
                const checked = controlChecked(target);
                JE.currentSettings[key] = checked;
                JE.saveUserSettings('settings.json', JE.currentSettings);
                JE.toast(JE.t('toast_random_selection_status', { item_type: itemType, status: checked ? JE.t('selection_included') : JE.t('selection_excluded') }));
                resetAutoCloseTimer();
            });
        };
        wireItemType(includeMovies, includeShows, 'randomIncludeMovies', 'Movies');
        wireItemType(includeShows, includeMovies, 'randomIncludeShows', 'Shows');

        // Random source picker: lists the user's playlists and collections; '' = whole library.
        const sourceSelect = selectById('randomSourceSelect');
        if (sourceSelect) {
            const listSources = () => {
                const savedId = String(JE.currentSettings.randomSourceId || '');
                const client = apiClient();
                const userId = client.getCurrentUserId() ?? '';
                // Never "the whole library" for a source whose name is still on its way.
                if (savedId && sourceSelect.value !== savedId) sourceSelect.appendChild(new Option('…', savedId, false, true));
                client.ajax({ type: 'GET', url: client.getUrl('/Items', { userId, IncludeItemTypes: 'Playlist,BoxSet', Recursive: true, SortBy: 'SortName' }), dataType: 'json' })
                    .then(async response => {
                        if (!sourceSelect.isConnected) return; // panel closed before the list arrived
                        const chosen = sourceSelect.value;
                        for (const listed of Array.from(sourceSelect.children).slice(1)) listed.remove();
                        const groups = { Playlist: 'panel_settings_random_button_source_playlists', BoxSet: 'panel_settings_random_button_source_collections' };
                        const all = sourceItems(response);
                        for (const [type, labelKey] of Object.entries(groups)) {
                            const items = all.filter(item => item.type === type);
                            if (items.length === 0) continue;
                            const group = document.createElement('optgroup');
                            group.label = JE.t(labelKey);
                            items.forEach(item => group.appendChild(new Option(item.name, item.id, false, item.id === chosen)));
                            sourceSelect.appendChild(group);
                        }
                        // A saved source missing from the list is either gone (show why picks fall back) or
                        // still readable but filtered out of lists, e.g. hidden with Hidden Content, in which
                        // case the button still draws from it, so show its real name.
                        if (savedId && chosen === savedId && sourceSelect.value !== savedId) {
                            const saved: unknown = await apiClient().getItem(userId, savedId).catch(() => null);
                            if (!sourceSelect.isConnected || JE.currentSettings.randomSourceId !== savedId) return;
                            const type: unknown = saved !== null && typeof saved === 'object' ? Reflect.get(saved, 'Type') : undefined;
                            const name: unknown = saved !== null && typeof saved === 'object' ? Reflect.get(saved, 'Name') : undefined;
                            const label = (type === 'Playlist' || type === 'BoxSet') && typeof name === 'string'
                                ? name
                                : JE.t('panel_settings_random_button_source_missing');
                            sourceSelect.appendChild(new Option(label, savedId, false, true));
                        }
                    })
                    .catch(err => console.warn('🪼 Jellyfin Enhanced: Could not list playlists for the random source picker', err));
            };
            if (ctx.whenWanted) ctx.whenWanted('random-button', listSources);
            else listSources();
            sourceSelect.addEventListener('change', () => {
                JE.currentSettings.randomSourceId = sourceSelect.value;
                JE.saveUserSettings('settings.json', JE.currentSettings);
                JE.toast(JE.t('toast_random_source_set', { name: JE.escapeHtml(sourceSelect.selectedOptions[0]?.textContent || '') }));
                resetAutoCloseTimer();
            });
        }

        requireId('releaseNotesBtn').addEventListener('click', async () => {
            // Release this dialog's focus boundary before opening the secondary modal.
            ctx.closePanel();
            if (!showReleaseNotesNotification) throw new TypeError('Release notes are unavailable');
            await showReleaseNotesNotification();
        });

        /** The colours the size/font/effect presets apply with (the saved custom colours). */
        const savedColors = () => ({
            textColor: String(JE.currentSettings.customSubtitleTextColor || '#FFFFFFFF'),
            bgColor: String(JE.currentSettings.customSubtitleBgColor || '#00000000')
        });

        /** Apply one preset of its kind; returns the toast to show. */
        const applyPreset = (type: PresetType, presetIndex: number): string | null => {
            if (type === 'style') {
                const selectedPreset = JE.subtitlePresets[presetIndex];
                if (!selectedPreset) return null;
                JE.currentSettings.selectedStylePresetIndex = presetIndex;
                JE.currentSettings.usingCustomColors = false;
                JE.currentSettings.customSubtitleTextColor = selectedPreset.textColor;
                JE.currentSettings.customSubtitleBgColor = selectedPreset.bgColor;

                // Update UI inputs
                const textColorPicker = inputById('customSubtitleTextColorPicker');
                const textAlphaSlider = inputById('customSubtitleTextAlpha');
                const bgColorPicker = inputById('customSubtitleBgColorPicker');
                const bgAlphaSlider = inputById('customSubtitleBgAlpha');
                const preview = document.getElementById('subtitleColorPreview');

                if (textColorPicker && textAlphaSlider) {
                    const decodedText = JE.decodeSubtitleColor(selectedPreset.textColor, { fallbackSwatch: '#FFFFFF', fallbackAlphaValue: 255 });
                    textColorPicker.value = decodedText.swatch;
                    textAlphaSlider.value = String(decodedText.alphaValue);
                }
                if (bgColorPicker && bgAlphaSlider) {
                    const decodedBg = JE.decodeSubtitleColor(selectedPreset.bgColor, { fallbackSwatch: '#000000', fallbackAlphaValue: 0 });
                    bgColorPicker.value = decodedBg.swatch;
                    bgAlphaSlider.value = String(decodedBg.alphaValue);
                }
                if (preview) {
                    preview.style.color = knownColor(selectedPreset.textColor);
                    preview.style.backgroundColor = knownColor(selectedPreset.bgColor);
                }
                const posPreviewEl = document.getElementById('subtitlePositionPreview');
                if (posPreviewEl) {
                    posPreviewEl.style.color = knownColor(selectedPreset.textColor);
                    posPreviewEl.style.backgroundColor = knownColor(selectedPreset.bgColor);
                }

                const fontSize = requirePreset(fontSizeAt(JE.currentSettings.selectedFontSizePresetIndex), 'size');
                const fontFamily = requirePreset(fontFamilyAt(JE.currentSettings.selectedFontFamilyPresetIndex), 'font');
                updatePositionPreviewFont(fontSize, fontFamily);
                internal.syncSubtitlePreviewTextShadow?.(selectedPreset.bgColor);
                JE.applySubtitleStyles(selectedPreset.textColor, selectedPreset.bgColor, fontSize.size, fontFamily.family, JE.getSubtitleTextShadow(selectedPreset.bgColor));
                return JE.t('toast_subtitle_style', { style: selectedPreset.name });
            }
            if (type === 'font-size') {
                const selectedPreset = JE.fontSizePresets[presetIndex];
                if (!selectedPreset) return null;
                JE.currentSettings.selectedFontSizePresetIndex = presetIndex;
                const fontFamily = requirePreset(fontFamilyAt(JE.currentSettings.selectedFontFamilyPresetIndex), 'font');
                // Use saved custom colors
                const { textColor, bgColor } = savedColors();
                const textShadow = JE.getSubtitleTextShadow(bgColor);
                updatePositionPreviewFont(selectedPreset, fontFamily);
                JE.applySubtitleStyles(textColor, bgColor, selectedPreset.size, fontFamily.family, textShadow);
                return JE.t('toast_subtitle_size', { size: selectedPreset.name });
            }
            if (type === 'font-family') {
                const selectedPreset = JE.fontFamilyPresets[presetIndex];
                if (!selectedPreset) return null;
                JE.currentSettings.selectedFontFamilyPresetIndex = presetIndex;
                const fontSize = requirePreset(fontSizeAt(JE.currentSettings.selectedFontSizePresetIndex), 'size');
                // Use saved custom colors
                const { textColor, bgColor } = savedColors();
                const textShadow = JE.getSubtitleTextShadow(bgColor);
                updatePositionPreviewFont(fontSize, selectedPreset);
                JE.applySubtitleStyles(textColor, bgColor, fontSize.size, selectedPreset.family, textShadow);
                return JE.t('toast_subtitle_font', { font: selectedPreset.name });
            }
            const selectedPreset = JE.subtitleTextEffectPresets[presetIndex];
            if (!selectedPreset) return null;
            JE.currentSettings.selectedTextEffectPresetIndex = presetIndex;
            const fontSize = requirePreset(fontSizeAt(JE.currentSettings.selectedFontSizePresetIndex), 'size');
            const fontFamily = requirePreset(fontFamilyAt(JE.currentSettings.selectedFontFamilyPresetIndex), 'font');
            // Use saved custom colors
            const { textColor, bgColor } = savedColors();
            internal.syncSubtitlePreviewTextShadow?.(bgColor);
            JE.applySubtitleStyles(textColor, bgColor, fontSize.size, fontFamily.family, JE.getSubtitleTextShadow(bgColor, presetIndex));
            return JE.t('toast_subtitle_text_effect', { effect: selectedPreset.name });
        };

        /** The preset index the saved settings select for highlighting, or null when none shows. */
        const currentIndexFor = (type: PresetType): JsonValue | undefined => {
            if (type === 'style') {
                // Only highlight if not using custom colors
                return JE.currentSettings.usingCustomColors ? undefined : (JE.currentSettings.selectedStylePresetIndex ?? 0);
            }
            if (type === 'font-size') return JE.currentSettings.selectedFontSizePresetIndex ?? 2;
            if (type === 'font-family') return JE.currentSettings.selectedFontFamilyPresetIndex ?? 0;
            const effect = JE.currentSettings.selectedTextEffectPresetIndex;
            // An unknown index renders as Auto (see JE.getSubtitleTextShadow), so highlight that.
            return typeof effect === 'number' && Number.isInteger(effect) && JE.subtitleTextEffectPresets[effect] ? effect : 0;
        };

        const setupPresetHandlers = (containerId: string, type: PresetType) => {
            const container = document.getElementById(containerId);
            if (!container) return;

            container.addEventListener('click', (e) => {
                const presetBox = closestTarget(e, `.${type}-preset`);
                if (!presetBox) return;

                const presetIndex = parseInt(presetBox.dataset.presetIndex ?? '', 10);
                const toast = applyPreset(type, presetIndex);
                if (toast === null) return;
                JE.toast(toast);

                JE.saveUserSettings('settings.json', JE.currentSettings);
                markChosen(container, presetBox, primaryAccentColor);
                resetAutoCloseTimer();
            });

            const currentIndex = currentIndexFor(type);
            if (currentIndex !== undefined) markChosen(container, container.querySelector(`[data-preset-index="${String(currentIndex)}"]`), primaryAccentColor);
        };

        setupPresetHandlers('subtitle-style-presets-container', 'style');
        setupPresetHandlers('font-size-presets-container', 'font-size');
        setupPresetHandlers('font-family-presets-container', 'font-family');
        setupPresetHandlers('text-effect-presets-container', 'text-effect');
    };

}

installUiPanelSettings(panelHost());
