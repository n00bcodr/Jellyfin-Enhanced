/**
 * @file Settings-tab wiring: feature toggles, quality-tag categories, subtitle
 * styling/position controls and subtitle presets (the poster tag group
 * editor is ui-panel-tag-editor.js). The Media Tags section's settings
 * controls are wired apart (wireMediaTagsSettings), because that section
 * can arrive after the panel has opened (ui-panel.js).
 * Split from ui.js (code motion; bodies verbatim).
 */
(function(JE) {
    'use strict';

    JE.internals = JE.internals || {};
    const internal = JE.internals.enhancedUi = JE.internals.enhancedUi || {};

    const { showReleaseNotesNotification } = internal;

    // Position-tab preview text ("AaBbCcDd") mirrors the real font family, and
    // its size scaled relative to "Normal" so it stays legible in the small
    // preview box instead of rendering at the real on-video vw-based size.
    // Module-scoped (not inside wireSettingsListeners) since it's also called
    // from wireMiscSettingsControls' preset-click handlers, a separate closure.
    const updatePositionPreviewFont = (fontSizePreset, fontFamilyPreset) => {
        const posPreviewEl = document.getElementById('subtitlePositionPreview');
        if (!posPreviewEl || !fontSizePreset || !fontFamilyPreset) return;
        const normalSize = JE.fontSizePresets[2].size;
        const px = Math.max(8, Math.min(22, 13 * (fontSizePreset.size / normalSize)));
        posPreviewEl.style.fontSize = `${px}px`;
        posPreviewEl.style.fontFamily = fontFamilyPreset.family;
    };

    /**
     * Re-measure corner stacking on every card that still has tag overlays.
     * Called after a tag type's overlays are removed by its panel toggle, so
     * an overlay that was stacked above them (e.g. the age rating badge over
     * the rating chip) drops back into its corner instead of keeping a stale
     * translateY.
     */
    const restackTagCorners = () => {
        const restack = JE.core?.tagRenderer?.applyCornerStacking;
        if (typeof restack !== 'function') return;
        const hosts = new Set();
        document.querySelectorAll('[data-je-corner]').forEach(el => { if (el.parentElement) hosts.add(el.parentElement); });
        hosts.forEach(host => restack(host));
    };

    /**
     * Remove one tag group from every card after its toggle is switched off:
     * through the layout controller (which also drops its pill facts, dots
     * and hover copies), plus any wrapper it does not manage.
     * @param {string} group - Layout group id (e.g. 'ageRating').
     * @param {string} containerClass - The group's wrapper class.
     */
    const removeTagGroup = (group, containerClass) => {
        JE.core?.tagLayout?.removeGroupEverywhere(group);
        document.querySelectorAll(`.${containerClass}`).forEach(el => el.remove());
        restackTagCorners();
    };
    // An imported Media Tags document turns groups off the same way (ui-panel-tag-portable.js).
    internal.removeTagGroup = removeTagGroup;

    /**
     * @param {Iterable<object>} entries - Server tag-cache entries.
     * @returns {boolean} Whether any entry carries logos.
     */
    const anyEntryHasLogos = (entries) => {
        for (const entry of entries) {
            if (Array.isArray(entry?.Logos) && entry.Logos.length > 0) return true;
        }
        return false;
    };

    /**
     * The Logos group was switched on. When nobody showed it before, the
     * server only now looks the logos up and republishes every entry in the
     * background, so the cards on the page were drawn from entries without
     * them: once a delta brings entries with logos, redraw the group once.
     * Entries that already carry logos (someone else shows the group) need
     * no wait.
     */
    const redrawLogosWhenServerHasThem = () => {
        const pipeline = JE.tagPipeline;
        if (!pipeline?.waitForServerCache || anyEntryHasLogos(pipeline.serverEntries?.() || [])) return;
        pipeline.waitForServerCache(anyEntryHasLogos).then((ready) => {
            if (ready && JE.currentSettings?.logoTagsEnabled) JE.reinitializeLogoTags?.();
        }).catch(() => {});
    };

    /** Panel toggles of the poster tag groups the layout controller places. */
    const TAG_GROUP_TOGGLES = ['qualityTagsToggle', 'genreTagsToggle', 'languageTagsToggle', 'ratingTagsToggle', 'ageRatingTagsToggle', 'statusTagsToggle', 'awardsTagsToggle', 'logoTagsToggle', 'customTagsToggle'];

    /**
     * Binds one panel switch to its personal setting: save it, show the toast,
     * and start or remove a poster tag group the switch turns on or off.
     * Used by the panel's own sections and by its Media Tags section.
     * @param {object} ctx Shared panel context assembled in ui-panel.js.
     * @param {string} id - The switch's element id.
     * @param {string} settingKey - The JE.currentSettings key it writes.
     * @param {string} featureKey - Translation key of the feature's name, for the toast.
     * @param {boolean} [requiresRefresh] - Whether the toast asks for a page refresh.
     */
    const bindSettingToggle = (ctx, id, settingKey, featureKey, requiresRefresh = false) => {
        const { createToast, resetAutoCloseTimer } = ctx;
        document.getElementById(id).addEventListener('change', (e) => {
            JE.currentSettings[settingKey] = e.target.checked;
            // The layout settings depend on which tag types are on (caption
            // space is reserved only while a group can fill it).
            JE.core?.tagLayout?.invalidateSettings();
            JE.saveUserSettings('settings.json', JE.currentSettings);
            let toastMessage = createToast(featureKey, e.target.checked);

            // Handle tag features with dynamic re-initialization
            if (id === 'qualityTagsToggle') {
                if (e.target.checked) {
                    // Initialize for the first time if enabling
                    if (typeof JE.initializeQualityTags === 'function') {
                        JE.initializeQualityTags();
                    }
                } else {
                    // Remove all tags if disabling
                    removeTagGroup('quality', 'quality-overlay-container');
                }
                requiresRefresh = false; // No longer needs refresh
            } else if (id === 'genreTagsToggle') {
                if (e.target.checked) {
                    if (typeof JE.initializeGenreTags === 'function') {
                        JE.initializeGenreTags();
                    }
                } else {
                    removeTagGroup('genre', 'genre-overlay-container');
                }
                requiresRefresh = false;
            } else if (id === 'languageTagsToggle') {
                if (e.target.checked) {
                    if (typeof JE.initializeLanguageTags === 'function') {
                        JE.initializeLanguageTags();
                    }
                } else {
                    removeTagGroup('language', 'language-overlay-container');
                }
                requiresRefresh = false;
            } else if (id === 'ratingTagsToggle') {
                if (e.target.checked) {
                    if (typeof JE.initializeRatingTags === 'function') {
                        JE.initializeRatingTags();
                    }
                } else {
                    removeTagGroup('rating', 'rating-overlay-container');
                }
                requiresRefresh = false;
            } else if (id === 'ageRatingTagsToggle') {
                if (e.target.checked) {
                    if (typeof JE.initializeAgeRatingTags === 'function') {
                        JE.initializeAgeRatingTags();
                    }
                } else {
                    removeTagGroup('ageRating', 'age-rating-overlay-container');
                }
                requiresRefresh = false;
            } else if (id === 'logoTagsToggle') {
                if (e.target.checked) {
                    if (typeof JE.initializeLogoTags === 'function') {
                        JE.initializeLogoTags();
                    }
                    redrawLogosWhenServerHasThem();
                } else {
                    JE.tagPipeline?.stopWaitingForServerCache?.();
                    removeTagGroup('logos', 'logo-overlay-container');
                }
                requiresRefresh = false;
            } else if (id === 'statusTagsToggle') {
                if (e.target.checked) {
                    if (typeof JE.initializeStatusTags === 'function') {
                        JE.initializeStatusTags();
                    }
                } else {
                    removeTagGroup('status', 'status-overlay-container');
                }
                requiresRefresh = false;
            } else if (id === 'awardsTagsToggle') {
                if (e.target.checked) JE.initializeAwardsTags?.();
                else removeTagGroup('awards', 'awards-overlay-container');
                requiresRefresh = false;
            } else if (id === 'customTagsToggle') {
                if (e.target.checked) {
                    if (typeof JE.initializeCustomTags === 'function') {
                        JE.initializeCustomTags();
                    }
                } else {
                    removeTagGroup('custom', 'custom-overlay-container');
                }
                requiresRefresh = false;
            } else if (id === 'peopleTagsToggle') {
                if (e.target.checked) {
                    if (typeof JE.initializePeopleTags === 'function') {
                        JE.initializePeopleTags();
                    }
                } else {
                    document.querySelectorAll('.je-people-place-banner').forEach(el => el.remove());
                    document.querySelectorAll('.je-people-age-container').forEach(el => el.remove());
                    document.querySelectorAll('.je-deceased-poster').forEach(el => el.classList.remove('je-deceased-poster'));
                }
                requiresRefresh = false;
            }
            // Re-present every card for the new set of groups: caption space
            // is reserved on every card when a group that can fill it comes
            // on, and given back once none is left.
            if (TAG_GROUP_TOGGLES.includes(id)) JE.reinitializeTagLayout?.();

            if (requiresRefresh) {
                toastMessage += ".<br> Refresh page to apply.";
            }
            JE.toast(toastMessage);
            if (id === 'randomButtonToggle') JE.addRandomButton();
            if (id === 'showWatchProgressToggle' && !e.target.checked) document.querySelectorAll('.mediaInfoItem-watchProgress').forEach(el => el.remove());
            if (id === 'showFileSizesToggle' && !e.target.checked) document.querySelectorAll('.mediaInfoItem-fileSize').forEach(el => el.remove());
            if (id === 'showItemBitrateToggle' && !e.target.checked) document.querySelectorAll('.mediaInfoItem-bitrate').forEach(el => el.remove());
            if (id === 'showAudioLanguagesToggle' && !e.target.checked) document.querySelectorAll('.mediaInfoItem-audioLanguage').forEach(el => el.remove());
            resetAutoCloseTimer();
        });
    };

    /**
     * Wires the feature toggles, quality-tag category controls and subtitle
     * styling/position controls of the Settings tab. The Media Tags section's
     * controls (wireMediaTagsSettings) are wired with them unless that
     * section's code is still loading (ctx.mediaTagsPending).
     * @param {object} ctx Shared panel context assembled in ui-panel.js.
     */
    internal.wireSettingsListeners = function(ctx) {
        const { resetAutoCloseTimer } = ctx;

        // Detail-page languages belong to UI Settings, including search results.
        const unregisterAudioSearch = ctx.registerSearch?.({
            pane: 'ui',
            /** Find the moved detail-page preference by its visible label. */
            search(query) {
                const control = ctx.help?.querySelector('[data-pane="ui"] #showAudioLanguagesToggle');
                const label = JE.t('panel_settings_ui_audio_languages');
                return control && label.toLowerCase().includes(query) ? [{ label, path: JE.t('panel_settings_ui'),
                    run() { control.scrollIntoView?.({ block: 'center' }); control.focus({ preventScroll: true }); } }] : [];
            },
        });
        if (unregisterAudioSearch) ctx.onClose?.(unregisterAudioSearch);

        const addSettingToggleListener = (id, settingKey, featureKey, requiresRefresh) => bindSettingToggle(ctx, id, settingKey, featureKey, requiresRefresh);

        addSettingToggleListener('autoPauseToggle', 'autoPauseEnabled', 'feature_auto_pause');
        addSettingToggleListener('autoResumeToggle', 'autoResumeEnabled', 'feature_auto_resume');
        addSettingToggleListener('autoPipToggle', 'autoPipEnabled', 'feature_auto_pip');
        addSettingToggleListener('autoSkipIntroToggle', 'autoSkipIntro', 'feature_auto_skip_intro');
        addSettingToggleListener('autoSkipOutroToggle', 'autoSkipOutro', 'feature_auto_skip_outro');
        addSettingToggleListener('autoSkipRecapToggle', 'autoSkipRecap', 'panel_settings_auto_skip_recap');
        addSettingToggleListener('autoSkipPreviewToggle', 'autoSkipPreview', 'panel_settings_auto_skip_preview');
        addSettingToggleListener('autoSkipCommercialToggle', 'autoSkipCommercial', 'panel_settings_auto_skip_commercial');
        addSettingToggleListener('randomButtonToggle', 'randomButtonEnabled', 'feature_random_button');
        addSettingToggleListener('randomUnwatchedOnly', 'randomUnwatchedOnly', 'feature_unwatched_only');
        addSettingToggleListener('randomScopeCurrentContainer', 'randomScopeCurrentContainer', 'feature_random_scope_current');
        addSettingToggleListener('showWatchProgressToggle', 'showWatchProgress', 'feature_watch_progress_display');
                // Watch progress selects
                const modeSel = document.getElementById('watchProgressModeSelect');
                const fmtSel = document.getElementById('watchProgressTimeFormatSelect');
                if (modeSel) {
                    modeSel.addEventListener('change', (e) => {
                        JE.currentSettings.watchProgressMode = e.target.value;
                        JE.saveUserSettings('settings.json', JE.currentSettings);
                        resetAutoCloseTimer();
                    });
                }
                if (fmtSel) {
                    fmtSel.addEventListener('change', (e) => {
                        JE.currentSettings.watchProgressTimeFormat = e.target.value;
                        JE.saveUserSettings('settings.json', JE.currentSettings);
                        resetAutoCloseTimer();
                    });
                }
        addSettingToggleListener('showFileSizesToggle', 'showFileSizes', 'feature_file_size_display');
        addSettingToggleListener('showItemBitrateToggle', 'showItemBitrate', 'feature_bitrate_display');
        // Only built while the administrator offers the badge and there is a Requests tab for it.
        const requestUpdatesToggle = document.getElementById('requestsStatusBadgeToggle');
        if (requestUpdatesToggle) {
            addSettingToggleListener('requestsStatusBadgeToggle', 'requestsStatusBadgeEnabled', 'panel_settings_ui_request_updates');
            requestUpdatesToggle.addEventListener('change', () => JE.requestsTabBadge?.settingChanged?.());
        }
        addSettingToggleListener('showAudioLanguagesToggle', 'showAudioLanguages', 'feature_audio_language_display');
        addSettingToggleListener('removeContinueWatchingToggle', 'removeContinueWatchingEnabled', 'feature_remove_continue_watching');
        // The Media Tags section's controls (the hub, ui-panel-media-tags.js). While
        // its code is still loading the panel shows a placeholder, and ui-panel.js
        // wires them once the hub is built.
        if (!ctx.mediaTagsPending) internal.wireMediaTagsSettings(ctx);
        addSettingToggleListener('pauseScreenToggle', 'pauseScreenEnabled', 'feature_custom_pause_screen', true);

        const pauseScreenDelayInput = document.getElementById('pauseScreenDelayInput');
        if (pauseScreenDelayInput) {
            // Without this, digit keydowns bubble to the document and Jellyfin's
            // native player intercepts them as percent-seek shortcuts (0-9)
            // instead of letting them reach the input.
            pauseScreenDelayInput.addEventListener('keydown', (e) => e.stopPropagation());
            pauseScreenDelayInput.addEventListener('change', () => {
                const val = Math.max(1, Math.min(60, parseInt(pauseScreenDelayInput.value, 10) || 5));
                pauseScreenDelayInput.value = val;
                JE.currentSettings.pauseScreenDelaySeconds = val;
                JE.saveUserSettings('settings.json', JE.currentSettings);
                // Push the new delay into the already-running pause-screen
                // instance so it takes effect immediately, without a page reload.
                if (JE.pauseScreenInstance) {
                    JE.pauseScreenInstance.pauseScreenDelayMs = val * 1000;
                }
            });
        }
        addSettingToggleListener('disableCustomSubtitleStyles', 'disableCustomSubtitleStyles', 'feature_disable_custom_subtitle_styles', true);
        addSettingToggleListener('longPress2xEnabled', 'longPress2xEnabled', 'feature_long_press_2x_speed');
        addSettingToggleListener('subtitleSyncButtonEnabled', 'subtitleSyncButtonEnabled', 'feature_subtitle_sync_button');
        // Shows or removes the player button at once when the panel is opened from the player.
        document.getElementById('subtitleSyncButtonEnabled')?.addEventListener('change', () => JE.addSubtitleSyncButton?.());
        addSettingToggleListener('pipButtonEnabled', 'pipButtonEnabled', 'feature_pip_button');
        document.getElementById('pipButtonEnabled')?.addEventListener('change', () => JE.addPlayerButtons?.());
        addSettingToggleListener('jumpBackButtonEnabled', 'jumpBackButtonEnabled', 'feature_jump_back_button');
        document.getElementById('jumpBackButtonEnabled')?.addEventListener('change', () => JE.addPlayerButtons?.());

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

            // Read once, when the panel opens -- this setting doesn't change while
            // the panel is up, so there's no need to re-read localStorage on every
            // DOM mutation.
            if (positionNote) {
                let appearance = null;
                try {
                    const userId = ApiClient.getCurrentUserId?.();
                    const raw = userId && localStorage.getItem(`${userId}-localplayersubtitleappearance3`);
                    appearance = raw ? JSON.parse(raw) : null;
                } catch (e) { /* ignore, treat as not-custom */ }
                const isCustom = appearance?.subtitleStyling === 'Custom';

                const applyPositionNoteState = () => {
                    positionNote.style.display = (stylesEnabled() && !isCustom) ? 'flex' : 'none';
                };
                applyPositionNoteState();
                if (disableStylesCheckbox) disableStylesCheckbox.addEventListener('change', applyPositionNoteState);
            }

            // Bitmap/graphical subtitle formats (ASS/SSA, PGS, VobSub, DVB) never
            // pass through the styled .videoSubtitlesInner text node -- they either
            // render to their own canvas client-side, or get burned directly into
            // the video pixels by a server-side transcode when the client can't
            // render them (confirmed live: a PGS track here shows up as
            // TranscodeReasons: ["SubtitleCodecNotSupported", ...] with no DOM
            // element at all). Checked once against the live playback session
            // rather than polled, since it's a network call, not a cheap read.
            if (formatWarning) {
                const NON_TEXT_CODECS = new Set(['ass', 'ssa', 'pgssub', 'pgs', 'dvdsub', 'dvbsub', 'vobsub']);
                (async () => {
                    let isUnsupportedFormat = false;
                    try {
                        const userId = ApiClient.getCurrentUserId?.();
                        const sessions = userId ? await ApiClient.getSessions({ ControllableByUserId: userId }) : [];
                        const session = sessions.find(s => s.NowPlayingItem);
                        const streams = session?.NowPlayingItem?.MediaStreams || [];
                        const activeIndex = session?.PlayState?.SubtitleStreamIndex;
                        const activeStream = activeIndex != null
                            ? streams.find(s => s.Type === 'Subtitle' && s.Index === activeIndex)
                            : null;
                        isUnsupportedFormat = !!activeStream && NON_TEXT_CODECS.has((activeStream.Codec || '').toLowerCase());
                    } catch (e) { /* leave hidden on failure */ }

                    const applyFormatWarningState = () => {
                        formatWarning.style.display = (stylesEnabled() && isUnsupportedFormat) ? 'flex' : 'none';
                    };
                    applyFormatWarningState();
                    if (disableStylesCheckbox) disableStylesCheckbox.addEventListener('change', applyFormatWarningState);
                })();
            }
        })();

        // Keeps the two panel previews showing the same text effect as the video.
        const syncPreviewTextShadow = (bgColor) => {
            const shadow = JE.getSubtitleTextShadow(bgColor);
            ['subtitleColorPreview', 'subtitlePositionPreview'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.style.textShadow = shadow;
            });
        };
        internal.syncSubtitlePreviewTextShadow = syncPreviewTextShadow;

        // Inline custom subtitle color pickers
        const customTextColorPicker = document.getElementById('customSubtitleTextColorPicker');
        const customTextAlpha = document.getElementById('customSubtitleTextAlpha');
        const customBgColorPicker = document.getElementById('customSubtitleBgColorPicker');
        const customBgAlpha = document.getElementById('customSubtitleBgAlpha');

        const updateCustomSubtitleColors = () => {
            const textColor = customTextColorPicker.value + parseInt(customTextAlpha.value).toString(16).padStart(2, '0').toUpperCase();
            const bgColor = customBgColorPicker.value + parseInt(customBgAlpha.value).toString(16).padStart(2, '0').toUpperCase();

            JE.currentSettings.customSubtitleTextColor = textColor;
            JE.currentSettings.customSubtitleBgColor = bgColor;
            JE.currentSettings.usingCustomColors = true;

            // Remove border from all style presets
            const styleContainer = document.getElementById('subtitle-style-presets-container');
            if (styleContainer) {
                styleContainer.querySelectorAll('.preset-box').forEach(box => {
                    box.style.setProperty('border', '2px solid transparent', 'important');
                });
            }

            // Update live preview
            const preview = document.getElementById('subtitleColorPreview');
            if (preview) {
                preview.style.color = textColor;
                preview.style.backgroundColor = bgColor;
            }
            const posPreviewEl = document.getElementById('subtitlePositionPreview');
            if (posPreviewEl) {
                posPreviewEl.style.color = textColor;
                posPreviewEl.style.backgroundColor = bgColor;
            }
            syncPreviewTextShadow(bgColor);

            JE.saveUserSettings('settings.json', JE.currentSettings);
            JE.applySavedStylesWhenReady();
            resetAutoCloseTimer();
        };

        if (customTextColorPicker) customTextColorPicker.addEventListener('input', updateCustomSubtitleColors);
        if (customTextAlpha) customTextAlpha.addEventListener('input', updateCustomSubtitleColors);
        if (customBgColorPicker) customBgColorPicker.addEventListener('input', updateCustomSubtitleColors);
        if (customBgAlpha) customBgAlpha.addEventListener('input', updateCustomSubtitleColors);

        // --- Subtitle position drag grid ---
        const posGrid = document.getElementById('subtitlePositionGrid');
        const posPreview = document.getElementById('subtitlePositionPreview');
        const posResetBtn = document.getElementById('subtitlePositionReset');

        if (posGrid) {
            const updatePosition = (xPct, yPct) => {
                xPct = Math.max(2, Math.min(98, xPct));
                yPct = Math.max(2, Math.min(98, yPct));
                if (posPreview) {
                    posPreview.style.left = `${xPct}%`;
                    posPreview.style.top = 'auto';
                    posPreview.style.bottom = `${100 - yPct}%`;
                }
                JE.currentSettings.subtitleHorizontalPosition = Math.round(xPct);
                JE.currentSettings.subtitleVerticalPosition = Math.round(yPct);
                if (typeof JE.applySubtitlePosition === 'function') JE.applySubtitlePosition();
            };

            const getPctFromEvent = (e) => {
                const rect = posGrid.getBoundingClientRect();
                const clientX = e.touches ? e.touches[0].clientX : e.clientX;
                const clientY = e.touches ? e.touches[0].clientY : e.clientY;
                return {
                    x: ((clientX - rect.left) / rect.width) * 100,
                    y: ((clientY - rect.top) / rect.height) * 100
                };
            };

            let dragging = false;

            posGrid.addEventListener('mousedown', (e) => {
                const { x, y } = getPctFromEvent(e);
                updatePosition(x, y);
                dragging = true;
                e.preventDefault();
            });

            document.addEventListener('mousemove', (e) => {
                if (!dragging) return;
                const { x, y } = getPctFromEvent(e);
                updatePosition(x, y);
                resetAutoCloseTimer();
            });

            document.addEventListener('mouseup', () => {
                if (!dragging) return;
                dragging = false;
                JE.saveUserSettings('settings.json', JE.currentSettings);
            });

            posGrid.addEventListener('touchstart', (e) => {
                const { x, y } = getPctFromEvent(e);
                updatePosition(x, y);
                dragging = true;
                e.preventDefault();
            }, { passive: false });

            document.addEventListener('touchmove', (e) => {
                if (!dragging) return;
                const { x, y } = getPctFromEvent(e);
                updatePosition(x, y);
                resetAutoCloseTimer();
            }, { passive: true });

            document.addEventListener('touchend', () => {
                if (!dragging) return;
                dragging = false;
                JE.saveUserSettings('settings.json', JE.currentSettings);
            });
        }

        if (posResetBtn) {
            posResetBtn.addEventListener('click', () => {
                JE.currentSettings.subtitleHorizontalPosition = 50;
                JE.currentSettings.subtitleVerticalPosition = 95;
                if (posPreview) { posPreview.style.left = '50%'; posPreview.style.top = 'auto'; posPreview.style.bottom = '5%'; }
                if (typeof JE.applySubtitlePosition === 'function') JE.applySubtitlePosition();
                JE.saveUserSettings('settings.json', JE.currentSettings);
                resetAutoCloseTimer();
            });
        }
    };

    /**
     * Wires the Media Tags section's settings controls: the tag type switches,
     * the Quality, Rating and Status sub-settings, layout, density, size, gap and
     * edge choices, the colour preset and hide-on-hover. Runs from
     * wireSettingsListeners when the section is built with the panel, or from
     * ui-panel.js once the section's code has loaded and been built into it.
     * @param {object} ctx Shared panel context assembled in ui-panel.js.
     */
    internal.wireMediaTagsSettings = function(ctx) {
        const { resetAutoCloseTimer } = ctx;
        const addSettingToggleListener = (id, settingKey, featureKey, requiresRefresh) => bindSettingToggle(ctx, id, settingKey, featureKey, requiresRefresh);

        document.getElementById('nativePosterTagsToggle')?.addEventListener('change', (event) => {
            if (JE.pluginConfig?.NativePosterTagsEnabled !== true) return;
            const enabled = event.target.checked;
            // Record the explicit choice so saveUserSettings writes it (an untouched user stays unset = on).
            JE.userConfig = JE.userConfig || {};
            JE.userConfig.settings = JE.userConfig.settings || {};
            JE.userConfig.settings.useNativePosterTags = enabled;
            JE.currentSettings.useNativePosterTags = enabled;
            JE.saveUserSettings('settings.json', JE.currentSettings);
            JE.toast(JE.t('toast_native_poster_tags_saved'));
            resetAutoCloseTimer();
        });
        addSettingToggleListener('qualityTagsToggle', 'qualityTagsEnabled', 'feature_quality_tags', true);
        // Show or hide the nested category section when the master quality-tags toggle changes
        const qualityMasterToggle = document.getElementById('qualityTagsToggle');
        const qualitySubWrap = document.getElementById('qualityTagsSubWrap');
        const qualitySubGroup = document.getElementById('qualityTagsSubToggles');
        const qualitySubExpander = document.getElementById('qualityTagsSubToggleExpander');
        if (qualityMasterToggle && qualitySubWrap) {
            qualityMasterToggle.addEventListener('change', () => {
                qualitySubWrap.style.display = qualityMasterToggle.checked ? 'block' : 'none';
                // Collapse the category list when the feature is turned off so it
                // returns collapsed the next time the user enables it
                if (!qualityMasterToggle.checked && qualitySubGroup && qualitySubExpander) {
                    qualitySubGroup.style.display = 'none';
                    qualitySubExpander.setAttribute('aria-expanded', 'false');
                }
            });
        }
        // Expand or collapse the 6 category rows when the user clicks the chevron.
        // The chevron rotation is driven by CSS via the aria-expanded attribute.
        if (qualitySubExpander && qualitySubGroup) {
            qualitySubExpander.addEventListener('click', () => {
                const expanded = qualitySubExpander.getAttribute('aria-expanded') === 'true';
                qualitySubExpander.setAttribute('aria-expanded', expanded ? 'false' : 'true');
                qualitySubGroup.style.display = expanded ? 'none' : 'block';
            });
        }
        // Wire the per-category sub-toggle controls via event delegation
        if (qualitySubGroup) {
            // Persist sub-toggle state and re-render existing cards with the new filter
            qualitySubGroup.addEventListener('change', (e) => {
                const target = e.target;
                if (!(target instanceof HTMLInputElement) || target.type !== 'checkbox') return;
                const row = target.closest('.je-quality-cat-row');
                if (!row) return;
                const settingKey = row.dataset.catKey;
                if (!settingKey) return;
                // Any change is the user's own, even back to the administrator's value.
                JE.setSettingInherited?.(JE.currentSettings, settingKey, false);
                JE.currentSettings[settingKey] = target.checked;
                JE.saveUserSettings('settings.json', JE.currentSettings);
                if (typeof JE.reinitializeQualityTags === 'function' && JE.currentSettings.qualityTagsEnabled) {
                    JE.reinitializeQualityTags();
                }
                resetAutoCloseTimer();
            });
            // Handle ↑/↓ stack reorder buttons
            qualitySubGroup.addEventListener('click', (e) => {
                const btn = e.target.closest('.je-cat-up, .je-cat-down');
                if (!btn || btn.disabled) return;
                const row = btn.closest('.je-quality-cat-row');
                if (!row) return;
                const isUp = btn.classList.contains('je-cat-up');
                const sibling = isUp ? row.previousElementSibling : row.nextElementSibling;
                if (!sibling || !sibling.classList.contains('je-quality-cat-row')) return;

                // Move the row in the DOM so the user sees the change immediately
                if (isUp) {
                    sibling.parentNode.insertBefore(row, sibling);
                } else {
                    sibling.parentNode.insertBefore(sibling, row);
                }

                // Normalize order values to 1..N from visual position so any
                // pre-existing duplicates (e.g. admin set two rows to the same
                // value via XML) self-heal on the next user reorder. The whole
                // order is the user's now (none of it follows the admin's).
                const allRows = qualitySubGroup.querySelectorAll('.je-quality-cat-row');
                allRows.forEach((r, idx) => {
                    const orderKey = r.dataset.orderKey;
                    if (!orderKey) return;
                    JE.setSettingInherited?.(JE.currentSettings, orderKey, false);
                    JE.currentSettings[orderKey] = idx + 1;
                });
                JE.saveUserSettings('settings.json', JE.currentSettings);

                refreshQualityCatArrowStates(qualitySubGroup);
                if (typeof JE.reinitializeQualityTags === 'function' && JE.currentSettings.qualityTagsEnabled) {
                    JE.reinitializeQualityTags();
                }
                resetAutoCloseTimer();
            });
        }

        // Nullable display preferences retain live admin inheritance until explicitly chosen.
        document.querySelectorAll('[data-quality-display-key]').forEach(select => {
            select.addEventListener('change', () => {
                const key = select.dataset.qualityDisplayKey;
                const value = select.value;
                if (value === '') {
                    if (!JE.setSettingInherited?.(JE.currentSettings, key, true)) JE.currentSettings[key] = null;
                } else {
                    JE.setSettingInherited?.(JE.currentSettings, key, false);
                    JE.currentSettings[key] = key === 'qualityHideSdr' ? value === 'true' : value;
                }
                JE.saveUserSettings('settings.json', JE.currentSettings);
                JE.reinitializeQualityTags?.();
                JE.reinitializeTagLayout?.();
                resetAutoCloseTimer();
            });
        });

        // Low-quality sources are a gate within Source, separate from category ordering.
        const lowSourceToggle = document.getElementById('showLowQualitySourceTagToggle');
        if (lowSourceToggle) lowSourceToggle.addEventListener('change', () => {
            JE.setSettingInherited?.(JE.currentSettings, 'showLowQualitySourceTag', false);
            JE.currentSettings.showLowQualitySourceTag = lowSourceToggle.checked;
            JE.saveUserSettings('settings.json', JE.currentSettings);
            if (JE.currentSettings.qualityTagsEnabled) JE.reinitializeQualityTags?.();
            resetAutoCloseTimer();
        });

        // Preferred audio language for the sound tag (#433). The fixed choices
        // (server default / my Jellyfin audio language / none) are in the
        // template; the language list comes from Jellyfin's cultures endpoint,
        // like the display-language dropdown.
        // Series and seasons share a quality policy; the summary supports switching without refetching.
        // The empty option follows the administrator (saved as null); a named policy is the user's.
        const aggregationSelect = document.getElementById('seriesQualityAggregationSelect');
        if (aggregationSelect) {
            aggregationSelect.value = JE.isSettingInherited?.(JE.currentSettings, 'seriesQualityAggregation')
                ? '' : (JE.currentSettings.seriesQualityAggregation || 'representative');
            aggregationSelect.addEventListener('change', () => {
                const policy = aggregationSelect.value;
                if (!policy) {
                    if (!JE.setSettingInherited?.(JE.currentSettings, 'seriesQualityAggregation', true)) JE.currentSettings.seriesQualityAggregation = null;
                } else {
                    JE.setSettingInherited?.(JE.currentSettings, 'seriesQualityAggregation', false);
                    JE.currentSettings.seriesQualityAggregation = policy;
                }
                JE.saveUserSettings('settings.json', JE.currentSettings);
                JE.reinitializeQualityTags?.();
                resetAutoCloseTimer();
            });
        }

        // "Follow server settings": all nullable Quality switches, orders, display
        // preferences and the series policy follow the administrator again (saved as null).
        const qualityFollowServer = document.getElementById('qualityTagsFollowServer');
        if (qualityFollowServer) qualityFollowServer.addEventListener('click', () => {
            for (const key of JE.inheritedSettingKeys || []) {
                if (!JE.setSettingInherited?.(JE.currentSettings, key, true)) JE.currentSettings[key] = null;
            }
            JE.saveUserSettings('settings.json', JE.currentSettings);
            qualitySubGroup?.querySelectorAll('.je-quality-cat-row').forEach(row => {
                const input = row.querySelector('input[type="checkbox"]');
                const value = JE.currentSettings[row.dataset.catKey];
                if (input && typeof value === 'boolean') input.checked = value;
            });
            document.querySelectorAll('[data-quality-display-key]').forEach(select => { select.value = ''; });
            if (lowSourceToggle && typeof JE.currentSettings.showLowQualitySourceTag === 'boolean') lowSourceToggle.checked = JE.currentSettings.showLowQualitySourceTag;
            if (aggregationSelect) aggregationSelect.value = '';
            if (qualitySubGroup) {
                const orderOf = (r) => Number(JE.currentSettings[r.dataset.orderKey]) || Number(r.dataset.defaultOrder) || 0;
                const rows = Array.from(qualitySubGroup.querySelectorAll('.je-quality-cat-row'));
                rows.sort((a, b) => (orderOf(a) - orderOf(b)) || (Number(a.dataset.defaultOrder) - Number(b.dataset.defaultOrder)))
                    .forEach(r => qualitySubGroup.appendChild(r));
                refreshQualityCatArrowStates(qualitySubGroup);
            }
            if (JE.currentSettings.qualityTagsEnabled) JE.reinitializeQualityTags?.();
            JE.reinitializeTagLayout?.();
            JE.toast(JE.t('toast_quality_tags_follow_server'));
            resetAutoCloseTimer();
        });

        const audioLangSelect = document.getElementById('qualityTagsAudioLanguageSelect');
        if (audioLangSelect) {
            // The fixed choices exist already; a language is selected once the list loads.
            const initial = JE.currentSettings.qualityTagsPreferredAudioLanguage || '';
            if (Array.from(audioLangSelect.options).some(o => o.value === initial)) audioLangSelect.value = initial;
            (async () => {
                try {
                    const cultures = await ApiClient.ajax({ type: 'GET', url: ApiClient.getUrl('/Localization/Cultures'), dataType: 'json' });
                    const seen = new Set();
                    cultures
                        .map(c => ({ code: c.TwoLetterISOLanguageName || c.ThreeLetterISOLanguageName, name: c.DisplayName || c.Name }))
                        .filter(o => o.code && o.name && !seen.has(o.code) && seen.add(o.code))
                        .sort((a, b) => a.name.localeCompare(b.name))
                        .forEach(({ code, name }) => {
                            const option = document.createElement('option');
                            option.value = code;
                            option.textContent = name;
                            option.style.background = 'rgba(30,30,30,1)';
                            option.style.color = '#fff';
                            audioLangSelect.appendChild(option);
                        });
                } catch (err) {
                    console.warn('🪼 Jellyfin Enhanced: Failed to load audio language options:', err);
                }
                // Read the setting only now: the user may have picked one of the
                // fixed choices while the list was loading.
                const saved = JE.currentSettings.qualityTagsPreferredAudioLanguage || '';
                // A saved code the list doesn't offer (e.g. a hand-edited pt-BR) still shows as selected.
                if (saved && !Array.from(audioLangSelect.options).some(o => o.value === saved)) {
                    const option = document.createElement('option');
                    option.value = saved;
                    option.textContent = saved;
                    audioLangSelect.appendChild(option);
                }
                audioLangSelect.value = saved;
            })();
            audioLangSelect.addEventListener('change', (e) => {
                JE.currentSettings.qualityTagsPreferredAudioLanguage = e.target.value;
                JE.saveUserSettings('settings.json', JE.currentSettings);
                if (typeof JE.reinitializeQualityTags === 'function' && JE.currentSettings.qualityTagsEnabled) {
                    JE.reinitializeQualityTags();
                }
                resetAutoCloseTimer();
            });
        }

        /**
         * Updates ↑/↓ button enabled state to reflect each row's position in the list
         * @param {HTMLElement} group - The container holding the category rows
         */
        function refreshQualityCatArrowStates(group) {
            const rows = group.querySelectorAll('.je-quality-cat-row');
            rows.forEach((row, idx) => {
                const upBtn = row.querySelector('.je-cat-up');
                const downBtn = row.querySelector('.je-cat-down');
                const isFirst = idx === 0;
                const isLast = idx === rows.length - 1;
                if (upBtn) {
                    upBtn.disabled = isFirst;
                    upBtn.style.cursor = isFirst ? 'not-allowed' : 'pointer';
                    upBtn.style.opacity = isFirst ? '0.4' : '1';
                }
                if (downBtn) {
                    downBtn.disabled = isLast;
                    downBtn.style.cursor = isLast ? 'not-allowed' : 'pointer';
                    downBtn.style.opacity = isLast ? '0.4' : '1';
                }
            });
        }
        addSettingToggleListener('genreTagsToggle', 'genreTagsEnabled', 'feature_genre_tags', true);
        addSettingToggleListener('languageTagsToggle', 'languageTagsEnabled', 'feature_language_tags', true);
        addSettingToggleListener('ratingTagsToggle', 'ratingTagsEnabled', 'feature_rating_tags', true);
        addSettingToggleListener('ageRatingTagsToggle', 'ageRatingTagsEnabled', 'feature_age_rating_tags', true);
        addSettingToggleListener('statusTagsToggle', 'statusTagsEnabled', 'feature_status_tags', true);
        if (document.getElementById('awardsTagsToggle')) addSettingToggleListener('awardsTagsToggle', 'awardsTagsEnabled', 'feature_awards_tags', true);
        addSettingToggleListener('logoTagsToggle', 'logoTagsEnabled', 'feature_logo_tags', true);
        addSettingToggleListener('customTagsToggle', 'customTagsEnabled', 'feature_custom_tags', true);
        addSettingToggleListener('peopleTagsToggle', 'peopleTagsEnabled', 'feature_people_tags', true);
        addSettingToggleListener('tagsHideOnHoverToggle', 'tagsHideOnHover', 'feature_tags_hide_on_hover', false);
        // --- Tag layout, label density and edge spacing ---
        // Either choice promotes a document saved before layouts existed to the
        // normalized version (its corners, positions, arrival order, full labels
        // and limits carry over, so only the chosen value changes), then every
        // card is re-presented from the facts it already holds.
        const saveTagLayoutSetting = (key, value) => {
            JE.core?.tagLayout?.promoteLegacySettings(JE.currentSettings);
            JE.currentSettings[key] = value;
            JE.currentSettings.tagLayoutSettingsVersion = 1;
            JE.saveUserSettings('settings.json', JE.currentSettings);
            if (typeof JE.reinitializeTagLayout === 'function') JE.reinitializeTagLayout();
            JE.toast(JE.t('toast_tag_layout_updated'));
            resetAutoCloseTimer();
        };
        // The Media Tags hub's layout tiles and density pills (radio groups).
        document.getElementById('jeTagLayoutChoice')?.addEventListener('change', (e) => saveTagLayoutSetting('tagLayout', e.target.value));
        document.getElementById('jeTagDensityChoice')?.addEventListener('change', (e) => saveTagLayoutSetting('tagLabelDensity', e.target.value));
        document.getElementById('jeTagScaleChoice')?.addEventListener('change', (e) => saveTagLayoutSetting('tagScale', e.target.value));
        document.getElementById('jeTagGapChoice')?.addEventListener('change', (e) => saveTagLayoutSetting('tagGap', e.target.value));
        document.getElementById('jeTagEdgeChoice')?.addEventListener('change', (e) => saveTagLayoutSetting('tagEdgeSpacing', e.target.value));

        // --- Tag Styles: user presets ---
        // The empty choice stores null (follow the admin's preset); the web
        // stylesheet is re-fetched right away, native posters pick the change
        // up through the per-user settings digest.
        document.getElementById('jeTagPresetChoice')?.addEventListener('change', (e) => {
            JE.currentSettings.tagStylePreset = e.target.value || null;
            JE.saveUserSettings('settings.json', JE.currentSettings);
            if (typeof JE.initializeTagStyles === 'function') JE.initializeTagStyles();
            JE.toast(JE.t('toast_tag_style_preset_updated'));
            resetAutoCloseTimer();
        });

        // Live-toggle the body class so hover fade CSS applies immediately (no refresh needed)
        const hideOnHoverCheckbox = document.getElementById('tagsHideOnHoverToggle');
        if (hideOnHoverCheckbox) {
            hideOnHoverCheckbox.addEventListener('change', () => {
                document.body.classList.toggle('je-tags-hide-on-hover', hideOnHoverCheckbox.checked);
            });
        }
        // Rating tag scope (item types / home rows): nested under the master
        // toggle exactly like the quality-tag categories above.
        const ratingMasterToggle = document.getElementById('ratingTagsToggle');
        const ratingSubWrap = document.getElementById('ratingTagsSubWrap');
        const ratingSubGroup = document.getElementById('ratingTagsSubToggles');
        const ratingSubExpander = document.getElementById('ratingTagsSubToggleExpander');
        if (ratingMasterToggle && ratingSubWrap) {
            ratingMasterToggle.addEventListener('change', () => {
                ratingSubWrap.style.display = ratingMasterToggle.checked ? 'block' : 'none';
                if (!ratingMasterToggle.checked && ratingSubGroup && ratingSubExpander) {
                    ratingSubGroup.style.display = 'none';
                    ratingSubExpander.setAttribute('aria-expanded', 'false');
                }
            });
        }
        if (ratingSubExpander && ratingSubGroup) {
            ratingSubExpander.addEventListener('click', () => {
                const expanded = ratingSubExpander.getAttribute('aria-expanded') === 'true';
                ratingSubExpander.setAttribute('aria-expanded', expanded ? 'false' : 'true');
                ratingSubGroup.style.display = expanded ? 'none' : 'block';
            });
        }
        if (ratingSubGroup) {
            ratingSubGroup.addEventListener('change', (e) => {
                const target = e.target;
                if (!(target instanceof HTMLInputElement) || target.type !== 'checkbox') return;
                const settingKey = target.closest('.je-quality-cat-row')?.dataset.catKey;
                if (!settingKey) return;
                JE.currentSettings[settingKey] = target.checked;
                JE.saveUserSettings('settings.json', JE.currentSettings);
                if (typeof JE.reinitializeRatingTags === 'function' && JE.currentSettings.ratingTagsEnabled) {
                    JE.reinitializeRatingTags();
                }
                resetAutoCloseTimer();
            });
        }
        // Status tag badges (Trending / New / Just Added): same nested
        // sub-toggle pattern as the rating scope above.
        const statusMasterToggle = document.getElementById('statusTagsToggle');
        const statusSubWrap = document.getElementById('statusTagsSubWrap');
        const statusSubGroup = document.getElementById('statusTagsSubToggles');
        const statusSubExpander = document.getElementById('statusTagsSubToggleExpander');
        if (statusMasterToggle && statusSubWrap) {
            statusMasterToggle.addEventListener('change', () => {
                statusSubWrap.style.display = statusMasterToggle.checked ? 'block' : 'none';
                if (!statusMasterToggle.checked && statusSubGroup && statusSubExpander) {
                    statusSubGroup.style.display = 'none';
                    statusSubExpander.setAttribute('aria-expanded', 'false');
                }
            });
        }
        if (statusSubExpander && statusSubGroup) {
            statusSubExpander.addEventListener('click', () => {
                const expanded = statusSubExpander.getAttribute('aria-expanded') === 'true';
                statusSubExpander.setAttribute('aria-expanded', expanded ? 'false' : 'true');
                statusSubGroup.style.display = expanded ? 'none' : 'block';
            });
        }
        if (statusSubGroup) {
            statusSubGroup.addEventListener('change', (e) => {
                const target = e.target;
                if (!(target instanceof HTMLInputElement) || target.type !== 'checkbox') return;
                const settingKey = target.closest('.je-quality-cat-row')?.dataset.catKey;
                if (!settingKey) return;
                JE.currentSettings[settingKey] = target.checked;
                JE.saveUserSettings('settings.json', JE.currentSettings);
                if (typeof JE.reinitializeStatusTags === 'function' && JE.currentSettings.statusTagsEnabled) {
                    JE.reinitializeStatusTags();
                }
                resetAutoCloseTimer();
            });
        }
    };

    /**
     * Wires the remaining panel controls: random-button item types, the
     * release-notes button, tag position selectors and subtitle preset grids.
     * @param {object} ctx Shared panel context assembled in ui-panel.js.
     */
    internal.wireMiscSettingsControls = function(ctx) {
        const { primaryAccentColor, resetAutoCloseTimer } = ctx;

        document.getElementById('randomIncludeMovies').addEventListener('change', (e) => { if (!e.target.checked && !document.getElementById('randomIncludeShows').checked) { e.target.checked = true; JE.toast(JE.t('toast_at_least_one_item_type')); return; } JE.currentSettings.randomIncludeMovies = e.target.checked; JE.saveUserSettings('settings.json', JE.currentSettings); JE.toast(JE.t('toast_random_selection_status', { item_type: 'Movies', status: e.target.checked ? JE.t('selection_included') : JE.t('selection_excluded') })); resetAutoCloseTimer(); });
        document.getElementById('randomIncludeShows').addEventListener('change', (e) => { if (!e.target.checked && !document.getElementById('randomIncludeMovies').checked) { e.target.checked = true; JE.toast(JE.t('toast_at_least_one_item_type')); return; } JE.currentSettings.randomIncludeShows = e.target.checked; JE.saveUserSettings('settings.json', JE.currentSettings); JE.toast(JE.t('toast_random_selection_status', { item_type: 'Shows', status: e.target.checked ? JE.t('selection_included') : JE.t('selection_excluded') })); resetAutoCloseTimer(); });

        // Random source picker: lists the user's playlists and collections; '' = whole library.
        const sourceSelect = document.getElementById('randomSourceSelect');
        if (sourceSelect) {
            const savedId = JE.currentSettings.randomSourceId || '';
            const userId = ApiClient.getCurrentUserId();
            ApiClient.ajax({ type: 'GET', url: ApiClient.getUrl(`/Users/${userId}/Items?IncludeItemTypes=Playlist,BoxSet&Recursive=true&SortBy=SortName`), dataType: 'json' })
                .then(async response => {
                    if (!sourceSelect.isConnected) return; // panel closed before the list arrived
                    const groups = { Playlist: 'panel_settings_random_button_source_playlists', BoxSet: 'panel_settings_random_button_source_collections' };
                    for (const [type, labelKey] of Object.entries(groups)) {
                        const items = (response?.Items || []).filter(item => item.Type === type);
                        if (items.length === 0) continue;
                        const group = document.createElement('optgroup');
                        group.label = JE.t(labelKey);
                        items.forEach(item => group.appendChild(new Option(item.Name, item.Id, false, item.Id === savedId)));
                        sourceSelect.appendChild(group);
                    }
                    // A saved source missing from the list is either gone (show why picks fall back) or
                    // still readable but filtered out of lists, e.g. hidden with Hidden Content, in which
                    // case the button still draws from it, so show its real name.
                    if (savedId && sourceSelect.value !== savedId) {
                        const saved = await ApiClient.getItem(userId, savedId).catch(() => null);
                        if (!sourceSelect.isConnected || JE.currentSettings.randomSourceId !== savedId) return;
                        const label = saved && ['Playlist', 'BoxSet'].includes(saved.Type)
                            ? saved.Name
                            : JE.t('panel_settings_random_button_source_missing');
                        sourceSelect.appendChild(new Option(label, savedId, false, true));
                    }
                })
                .catch(err => console.warn('🪼 Jellyfin Enhanced: Could not list playlists for the random source picker', err));
            sourceSelect.addEventListener('change', (e) => {
                JE.currentSettings.randomSourceId = e.target.value;
                JE.saveUserSettings('settings.json', JE.currentSettings);
                JE.toast(JE.t('toast_random_source_set', { name: JE.escapeHtml(e.target.selectedOptions[0]?.textContent || '') }));
                resetAutoCloseTimer();
            });
        }

        document.getElementById('releaseNotesBtn').addEventListener('click', async () => {
            // Release this dialog's focus boundary before opening the secondary modal.
            ctx.closePanel();
            await showReleaseNotesNotification();
        });

        const setupPresetHandlers = (containerId, presets, type) => {
            const container = document.getElementById(containerId);
            if (!container) return;

            container.addEventListener('click', (e) => {
                const presetBox = e.target.closest(`.${type}-preset`);
                if (!presetBox) return;

                const presetIndex = parseInt(presetBox.dataset.presetIndex, 10);
                const selectedPreset = presets[presetIndex];

                if (selectedPreset) {
                    if (type === 'style') {
                        JE.currentSettings.selectedStylePresetIndex = presetIndex;
                        JE.currentSettings.usingCustomColors = false;
                        JE.currentSettings.customSubtitleTextColor = selectedPreset.textColor;
                        JE.currentSettings.customSubtitleBgColor = selectedPreset.bgColor;

                        // Update UI inputs
                        const textColorPicker = document.getElementById('customSubtitleTextColorPicker');
                        const textAlphaSlider = document.getElementById('customSubtitleTextAlpha');
                        const bgColorPicker = document.getElementById('customSubtitleBgColorPicker');
                        const bgAlphaSlider = document.getElementById('customSubtitleBgAlpha');
                        const preview = document.getElementById('subtitleColorPreview');

                        if (textColorPicker && textAlphaSlider) {
                            const decodedText = JE.decodeSubtitleColor(selectedPreset.textColor, { fallbackSwatch: '#FFFFFF', fallbackAlphaValue: 255 });
                            textColorPicker.value = decodedText.swatch;
                            textAlphaSlider.value = decodedText.alphaValue;
                        }
                        if (bgColorPicker && bgAlphaSlider) {
                            const decodedBg = JE.decodeSubtitleColor(selectedPreset.bgColor, { fallbackSwatch: '#000000', fallbackAlphaValue: 0 });
                            bgColorPicker.value = decodedBg.swatch;
                            bgAlphaSlider.value = decodedBg.alphaValue;
                        }
                        if (preview) {
                            preview.style.color = selectedPreset.textColor;
                            preview.style.backgroundColor = selectedPreset.bgColor;
                        }
                        const posPreviewEl = document.getElementById('subtitlePositionPreview');
                        if (posPreviewEl) {
                            posPreviewEl.style.color = selectedPreset.textColor;
                            posPreviewEl.style.backgroundColor = selectedPreset.bgColor;
                        }

                        const fontSizeIndex = JE.currentSettings.selectedFontSizePresetIndex ?? 2;
                        const fontFamilyIndex = JE.currentSettings.selectedFontFamilyPresetIndex ?? 0;
                        const fontSize = JE.fontSizePresets[fontSizeIndex].size;
                        const fontFamily = JE.fontFamilyPresets[fontFamilyIndex].family;
                        updatePositionPreviewFont(JE.fontSizePresets[fontSizeIndex], JE.fontFamilyPresets[fontFamilyIndex]);
                        internal.syncSubtitlePreviewTextShadow?.(selectedPreset.bgColor);
                        JE.applySubtitleStyles(selectedPreset.textColor, selectedPreset.bgColor, fontSize, fontFamily, JE.getSubtitleTextShadow(selectedPreset.bgColor));
                        JE.toast(JE.t('toast_subtitle_style', { style: selectedPreset.name }));
                    } else if (type === 'font-size') {
                        JE.currentSettings.selectedFontSizePresetIndex = presetIndex;
                        const fontFamilyIndex = JE.currentSettings.selectedFontFamilyPresetIndex ?? 0;
                        const fontFamily = JE.fontFamilyPresets[fontFamilyIndex].family;

                        // Use saved custom colors
                        const textColor = JE.currentSettings.customSubtitleTextColor || '#FFFFFFFF';
                        const bgColor = JE.currentSettings.customSubtitleBgColor || '#00000000';
                        const textShadow = JE.getSubtitleTextShadow(bgColor);

                        updatePositionPreviewFont(selectedPreset, JE.fontFamilyPresets[fontFamilyIndex]);
                        JE.applySubtitleStyles(textColor, bgColor, selectedPreset.size, fontFamily, textShadow);
                        JE.toast(JE.t('toast_subtitle_size', { size: selectedPreset.name }));
                    } else if (type === 'font-family') {
                        JE.currentSettings.selectedFontFamilyPresetIndex = presetIndex;
                        const fontSizeIndex = JE.currentSettings.selectedFontSizePresetIndex ?? 2;
                        const fontSize = JE.fontSizePresets[fontSizeIndex].size;

                        // Use saved custom colors
                        const textColor = JE.currentSettings.customSubtitleTextColor || '#FFFFFFFF';
                        const bgColor = JE.currentSettings.customSubtitleBgColor || '#00000000';
                        const textShadow = JE.getSubtitleTextShadow(bgColor);

                        updatePositionPreviewFont(JE.fontSizePresets[fontSizeIndex], selectedPreset);
                        JE.applySubtitleStyles(textColor, bgColor, fontSize, selectedPreset.family, textShadow);
                        JE.toast(JE.t('toast_subtitle_font', { font: selectedPreset.name }));
                    } else if (type === 'text-effect') {
                        JE.currentSettings.selectedTextEffectPresetIndex = presetIndex;
                        const fontSizeIndex = JE.currentSettings.selectedFontSizePresetIndex ?? 2;
                        const fontFamilyIndex = JE.currentSettings.selectedFontFamilyPresetIndex ?? 0;
                        const fontSize = JE.fontSizePresets[fontSizeIndex].size;
                        const fontFamily = JE.fontFamilyPresets[fontFamilyIndex].family;

                        // Use saved custom colors
                        const textColor = JE.currentSettings.customSubtitleTextColor || '#FFFFFFFF';
                        const bgColor = JE.currentSettings.customSubtitleBgColor || '#00000000';

                        internal.syncSubtitlePreviewTextShadow?.(bgColor);
                        JE.applySubtitleStyles(textColor, bgColor, fontSize, fontFamily, JE.getSubtitleTextShadow(bgColor, presetIndex));
                        JE.toast(JE.t('toast_subtitle_text_effect', { effect: selectedPreset.name }));
                    }

                    JE.saveUserSettings('settings.json', JE.currentSettings);
                    container.querySelectorAll('.preset-box').forEach(box => {
                        box.style.setProperty('border', '2px solid transparent', 'important');
                    });
                    presetBox.style.setProperty('border', `2px solid ${primaryAccentColor}`, 'important');
                    resetAutoCloseTimer();
                }
            });

            let currentIndex;
            if (type === 'style') {
                currentIndex = JE.currentSettings.selectedStylePresetIndex ?? 0;
                // Only highlight if not using custom colors
                if (!JE.currentSettings.usingCustomColors) {
                    const activeBox = container.querySelector(`[data-preset-index="${currentIndex}"]`);
                    if (activeBox) {
                        activeBox.style.setProperty('border', `2px solid ${primaryAccentColor}`, 'important');
                    }
                }
            } else if (type === 'font-size') {
                currentIndex = JE.currentSettings.selectedFontSizePresetIndex ?? 2;
                const activeBox = container.querySelector(`[data-preset-index="${currentIndex}"]`);
                if (activeBox) {
                    activeBox.style.setProperty('border', `2px solid ${primaryAccentColor}`, 'important');
                }
            } else if (type === 'font-family') {
                currentIndex = JE.currentSettings.selectedFontFamilyPresetIndex ?? 0;
                const activeBox = container.querySelector(`[data-preset-index="${currentIndex}"]`);
                if (activeBox) {
                    activeBox.style.setProperty('border', `2px solid ${primaryAccentColor}`, 'important');
                }
            } else if (type === 'text-effect') {
                currentIndex = JE.currentSettings.selectedTextEffectPresetIndex;
                // An unknown index renders as Auto (see JE.getSubtitleTextShadow), so highlight that.
                if (!Number.isInteger(currentIndex) || !JE.subtitleTextEffectPresets[currentIndex]) currentIndex = 0;
                const activeBox = container.querySelector(`[data-preset-index="${currentIndex}"]`);
                if (activeBox) {
                    activeBox.style.setProperty('border', `2px solid ${primaryAccentColor}`, 'important');
                }
            }
        };

        setupPresetHandlers('subtitle-style-presets-container', JE.subtitlePresets, 'style');
        setupPresetHandlers('font-size-presets-container', JE.fontSizePresets, 'font-size');
        setupPresetHandlers('font-family-presets-container', JE.fontFamilyPresets, 'font-family');
        setupPresetHandlers('text-effect-presets-container', JE.subtitleTextEffectPresets, 'text-effect');
    };

})(window.JellyfinEnhanced);
