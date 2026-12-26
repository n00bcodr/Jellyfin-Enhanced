/**
 * @file The settings controls of the panel's Media Tags section: the tag type switches, the Quality categories and
 * display preferences, the rating and status scopes, layout and preset choices. Wired with the rest of the panel when
 * the section is in it, or by media-tags-section.ts when the section arrives after the panel opened.
 */
import type { PanelContext } from './context';
import { apiClient, type PanelBridge, type SettingsPanelContext, type SettingsPanelPeers } from './host';
import type { EnhancedUi } from './registry';
import { closestTarget, controlChecked, controlValue, inputById, isDisabled, queryElements, queryInput, selectById, setDisabled } from '../shared/dom';
import { audioLanguageOptions, decodeCultures } from './language-options';
import { bindSettingToggle, saveAndSay, type ToggleContext } from './setting-toggles';

type Deps = Pick<PanelBridge, 'internals' | 'core' | 'currentSettings' | 'userConfig' | 'pluginConfig' | 'saveUserSettings' | 'toast' | 't'
    | 'setSettingInherited' | 'isSettingInherited' | 'inheritedSettingKeys'>;
/** The peers that start one tag type. */
type TagStarter = Extract<keyof SettingsPanelPeers, `initialize${string}Tags`>;

/** Whether any server tag-cache entry carries logos. */
const anyEntryHasLogos = (entries: Iterable<unknown>): boolean => {
    for (const entry of entries) {
        const logos: unknown = entry !== null && typeof entry === 'object' ? Reflect.get(entry, 'Logos') : undefined;
        if (Array.isArray(logos) && logos.length > 0) return true;
    }
    return false;
};

/** Publishes `wireMediaTagsSettings` and `switchTagType` on the panel registry. */
export function installMediaTagsSettings(JE: Deps, internal: EnhancedUi, featureCtx: SettingsPanelContext<Deps>): void {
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
        const hosts = new Set<Element>();
        document.querySelectorAll('[data-je-corner]').forEach(el => { if (el.parentElement) hosts.add(el.parentElement); });
        hosts.forEach(host => restack(host));
    };

    /**
     * Remove one tag group from every card after its toggle is switched off:
     * through the layout controller (which also drops its pill facts, dots
     * and hover copies), plus any wrapper it does not manage.
     * @param group - Layout group id (e.g. 'ageRating').
     * @param containerClass - The group's wrapper class.
     */
    const removeTagGroup = (group: string, containerClass: string) => {
        JE.core?.tagLayout?.removeGroupEverywhere(group);
        document.querySelectorAll(`.${containerClass}`).forEach(el => el.remove());
        restackTagCorners();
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
        const pipeline = featureCtx.peer('tagPipeline');
        if (!pipeline?.waitForServerCache || anyEntryHasLogos(pipeline.serverEntries?.() || [])) return;
        pipeline.waitForServerCache(anyEntryHasLogos).then((ready) => {
            if (ready && JE.currentSettings?.logoTagsEnabled) featureCtx.peer('reinitializeLogoTags')?.();
        }).catch(() => {});
    };

    /**
     * One poster tag type's switch: `on` brings the group back, `off` removes it from every card. Neither needs a
     * page refresh. `placed`: the layout controller places this group, so every card is presented again.
     */
    interface TagToggle { id: string; setting: string; feature: string; on(): void; off(): void; placed: boolean }
    /** Start a tag type through its owner's facade, when that is loaded. */
    const start = (name: TagStarter) => {
        const initialize = featureCtx.peer(name);
        if (typeof initialize === 'function') initialize();
    };
    const tagGroup = (id: string, setting: string, feature: string, initializer: TagStarter, group: string, containerClass: string): TagToggle =>
        ({ id, setting, feature, on: () => start(initializer), off: () => removeTagGroup(group, containerClass), placed: true });
    const logos = tagGroup('logoTagsToggle', 'logoTagsEnabled', 'feature_logo_tags', 'initializeLogoTags', 'logos', 'logo-overlay-container');
    const TAG_TOGGLES: readonly TagToggle[] = [
        tagGroup('qualityTagsToggle', 'qualityTagsEnabled', 'feature_quality_tags', 'initializeQualityTags', 'quality', 'quality-overlay-container'),
        tagGroup('genreTagsToggle', 'genreTagsEnabled', 'feature_genre_tags', 'initializeGenreTags', 'genre', 'genre-overlay-container'),
        tagGroup('languageTagsToggle', 'languageTagsEnabled', 'feature_language_tags', 'initializeLanguageTags', 'language', 'language-overlay-container'),
        tagGroup('ratingTagsToggle', 'ratingTagsEnabled', 'feature_rating_tags', 'initializeRatingTags', 'rating', 'rating-overlay-container'),
        tagGroup('ageRatingTagsToggle', 'ageRatingTagsEnabled', 'feature_age_rating_tags', 'initializeAgeRatingTags', 'ageRating', 'age-rating-overlay-container'),
        tagGroup('statusTagsToggle', 'statusTagsEnabled', 'feature_status_tags', 'initializeStatusTags', 'status', 'status-overlay-container'),
        tagGroup('awardsTagsToggle', 'awardsTagsEnabled', 'feature_awards_tags', 'initializeAwardsTags', 'awards', 'awards-overlay-container'),
        {
            ...logos,
            on: () => { logos.on(); redrawLogosWhenServerHasThem(); },
            off: () => { featureCtx.peer('tagPipeline')?.stopWaitingForServerCache?.(); logos.off(); }
        },
        tagGroup('customTagsToggle', 'customTagsEnabled', 'feature_custom_tags', 'initializeCustomTags', 'custom', 'custom-overlay-container'),
        {
            id: 'peopleTagsToggle', setting: 'peopleTagsEnabled', feature: 'feature_people_tags', placed: false,
            on: () => start('initializePeopleTags'),
            off: () => {
                document.querySelectorAll('.je-people-place-banner').forEach(el => el.remove());
                document.querySelectorAll('.je-people-age-container').forEach(el => el.remove());
                document.querySelectorAll('.je-deceased-poster').forEach(el => el.classList.remove('je-deceased-poster'));
            }
        },
    ];
    // An imported Media Tags document turns them on and off the same way (ui-panel-tag-portable.ts).
    internal.switchTagType = (setting, on) => {
        const type = TAG_TOGGLES.find(toggle => toggle.setting === setting);
        if (on) type?.on(); else type?.off();
    };

    /** What the cards do not show yet: how each tag type is drawn, by the settings as they are by then. */
    const waiting = new Map<string, () => unknown>();
    let placeAgain = false;
    /** The cards follow, in one go. Gives what to wait for until they have. */
    const drawWaiting = (): unknown => {
        const draws = [...waiting.values()], place = placeAgain;
        waiting.clear();
        placeAgain = false;
        for (const draw of draws) {
            try { draw(); } catch (error) { console.error('🪼 Jellyfin Enhanced: A tag type could not be drawn again:', error); }
        }
        // Re-present every card for the new set of groups: caption space is reserved on every card when a group that can
        // fill it comes on, and given back once none is left.
        return place ? featureCtx.peer('reinitializeTagLayout')?.() : null;
    };
    internal.drawWaitingTags = drawWaiting;
    /** The control is drawn first: a hundred cards, on a phone behind the panel that covers them, take a tenth of a second. */
    const cardsFollow = internal.cardsFollow = (type: string, draw: () => unknown, placed = false) => {
        const first = waiting.size === 0;
        waiting.set(type, draw);
        placeAgain ||= placed;
        if (typeof JE.core?.dom?.afterNextPaint !== 'function') drawWaiting();
        else if (first) JE.core.dom.afterNextPaint(drawWaiting);
    };
    const REDRAWS = { quality: 'reinitializeQualityTags', rating: 'reinitializeRatingTags', status: 'reinitializeStatusTags' } as const;
    /** Draw a tag type again, if it is on, after one of its own settings changed. */
    const redraw = (type: keyof typeof REDRAWS, placed = false) =>
        cardsFollow(type, () => { if (JE.currentSettings[`${type}TagsEnabled`]) featureCtx.peer(REDRAWS[type])?.(); }, placed);

    /**
     * Updates ↑/↓ button enabled state to reflect each row's position in the list
     * @param group - The container holding the category rows
     */
    function refreshQualityCatArrowStates(group: HTMLElement) {
        const rows = queryElements(group, '.je-quality-cat-row');
        rows.forEach((row, idx) => {
            const upBtn = row.querySelector('.je-cat-up');
            const downBtn = row.querySelector('.je-cat-down');
            const isFirst = idx === 0;
            const isLast = idx === rows.length - 1;
            if (upBtn instanceof HTMLElement) {
                setDisabled(upBtn, isFirst);
                upBtn.style.cursor = isFirst ? 'not-allowed' : 'pointer';
                upBtn.style.opacity = isFirst ? '0.4' : '1';
            }
            if (downBtn instanceof HTMLElement) {
                setDisabled(downBtn, isLast);
                downBtn.style.cursor = isLast ? 'not-allowed' : 'pointer';
                downBtn.style.opacity = isLast ? '0.4' : '1';
            }
        });
    }

    /** A nested sub-toggle list under a master toggle (expander, collapse when turned off). */
    const wireNestedList = (masterId: string, wrapId: string, groupId: string, expanderId: string) => {
        const master = inputById(masterId);
        const wrap = document.getElementById(wrapId);
        const group = document.getElementById(groupId);
        const expander = document.getElementById(expanderId);
        if (master && wrap) {
            master.addEventListener('change', () => {
                wrap.style.display = master.checked ? 'block' : 'none';
                // Collapse the list when the feature is turned off so it returns
                // collapsed the next time the user enables it.
                if (!master.checked && group && expander) {
                    group.style.display = 'none';
                    expander.setAttribute('aria-expanded', 'false');
                }
            });
        }
        // The chevron rotation is driven by CSS via the aria-expanded attribute.
        if (expander && group) {
            expander.addEventListener('click', () => {
                const expanded = expander.getAttribute('aria-expanded') === 'true';
                expander.setAttribute('aria-expanded', expanded ? 'false' : 'true');
                group.style.display = expanded ? 'none' : 'block';
            });
        }
        return group;
    };

    /**
     * Wires the Media Tags section's settings controls.
     * @param ctx Shared panel context assembled in ui-panel.ts.
     */
    internal.wireMediaTagsSettings = function(ctx: ToggleContext & Partial<Pick<PanelContext, 'incomplete'>>) {
        const { resetAutoCloseTimer } = ctx;

        document.getElementById('nativePosterTagsToggle')?.addEventListener('change', (event) => {
            if (JE.pluginConfig?.NativePosterTagsEnabled !== true) return;
            const enabled = controlChecked(event.target);
            // Record the explicit choice so saveUserSettings writes it (an untouched user stays unset = on).
            JE.userConfig = JE.userConfig || { shortcuts: { Shortcuts: [] } };
            JE.userConfig.settings = JE.userConfig.settings || {};
            JE.userConfig.settings.useNativePosterTags = enabled;
            JE.currentSettings.useNativePosterTags = enabled;
            saveAndSay(JE, JE.t('toast_native_poster_tags_saved'));
            resetAutoCloseTimer();
        });
        for (const toggle of TAG_TOGGLES) {
            const { id, setting, feature, placed } = toggle;
            const draw = () => { if (JE.currentSettings[setting] === true) toggle.on(); else toggle.off(); };
            // The one switch a page may leave out (admin and test markup without the Awards group).
            if (id === 'awardsTagsToggle' && !document.getElementById(id)) continue;
            bindSettingToggle(JE, ctx, { id, setting, feature, apply: () => cardsFollow(setting, draw, placed) });
        }
        bindSettingToggle(JE, ctx, { id: 'tagsHideOnHoverToggle', setting: 'tagsHideOnHover', feature: 'feature_tags_hide_on_hover' });
        // Show or hide the nested category section when the master quality-tags toggle changes
        const qualitySubGroup = wireNestedList('qualityTagsToggle', 'qualityTagsSubWrap', 'qualityTagsSubToggles', 'qualityTagsSubToggleExpander');
        // Wire the per-category sub-toggle controls via event delegation
        if (qualitySubGroup) {
            // Persist sub-toggle state and re-render existing cards with the new filter
            qualitySubGroup.addEventListener('change', (e) => {
                const target = e.target;
                if (!(target instanceof HTMLInputElement) || target.type !== 'checkbox') return;
                const row = target.closest('.je-quality-cat-row');
                if (!(row instanceof HTMLElement)) return;
                const settingKey = row.dataset.catKey;
                if (!settingKey) return;
                // Any change is the user's own, even back to the administrator's value.
                JE.setSettingInherited?.(JE.currentSettings, settingKey, false);
                JE.currentSettings[settingKey] = target.checked;
                JE.saveUserSettings('settings.json', JE.currentSettings);
                redraw('quality');
                resetAutoCloseTimer();
            });
            // Handle ↑/↓ stack reorder buttons
            qualitySubGroup.addEventListener('click', (e) => {
                const btn = closestTarget(e, '.je-cat-up, .je-cat-down');
                if (!btn || isDisabled(btn)) return;
                const row = btn.closest('.je-quality-cat-row');
                if (!row) return;
                const isUp = btn.classList.contains('je-cat-up');
                const sibling = isUp ? row.previousElementSibling : row.nextElementSibling;
                if (!sibling || !sibling.classList.contains('je-quality-cat-row')) return;
                const parent = sibling.parentNode;
                if (!parent) return;

                // Move the row in the DOM so the user sees the change immediately
                if (isUp) {
                    parent.insertBefore(row, sibling);
                } else {
                    parent.insertBefore(sibling, row);
                }

                // Normalize order values to 1..N from visual position so any
                // pre-existing duplicates (e.g. admin set two rows to the same
                // value via XML) self-heal on the next user reorder. The whole
                // order is the user's now (none of it follows the admin's).
                queryElements(qualitySubGroup, '.je-quality-cat-row').forEach((r, idx) => {
                    const orderKey = r.dataset.orderKey;
                    if (!orderKey) return;
                    JE.setSettingInherited?.(JE.currentSettings, orderKey, false);
                    JE.currentSettings[orderKey] = idx + 1;
                });
                JE.saveUserSettings('settings.json', JE.currentSettings);

                refreshQualityCatArrowStates(qualitySubGroup);
                redraw('quality');
                resetAutoCloseTimer();
            });
        }

        // Nullable display preferences retain live admin inheritance until explicitly chosen.
        queryElements(document, '[data-quality-display-key]').forEach(select => {
            select.addEventListener('change', () => {
                const key = select.dataset.qualityDisplayKey ?? '';
                const value = controlValue(select);
                if (value === '') {
                    if (!JE.setSettingInherited?.(JE.currentSettings, key, true)) JE.currentSettings[key] = null;
                } else {
                    JE.setSettingInherited?.(JE.currentSettings, key, false);
                    JE.currentSettings[key] = key === 'qualityHideSdr' ? value === 'true' : value;
                }
                JE.saveUserSettings('settings.json', JE.currentSettings);
                redraw('quality', true);
                resetAutoCloseTimer();
            });
        });

        // Low-quality sources are a gate within Source, separate from category ordering.
        const lowSourceToggle = inputById('showLowQualitySourceTagToggle');
        if (lowSourceToggle) lowSourceToggle.addEventListener('change', () => {
            JE.setSettingInherited?.(JE.currentSettings, 'showLowQualitySourceTag', false);
            JE.currentSettings.showLowQualitySourceTag = lowSourceToggle.checked;
            JE.saveUserSettings('settings.json', JE.currentSettings);
            redraw('quality');
            resetAutoCloseTimer();
        });

        // Series and seasons share a quality policy; the summary supports switching without refetching.
        // The empty option follows the administrator (saved as null); a named policy is the user's.
        const aggregationSelect = selectById('seriesQualityAggregationSelect');
        if (aggregationSelect) {
            const policy = JE.currentSettings.seriesQualityAggregation;
            aggregationSelect.value = JE.isSettingInherited?.(JE.currentSettings, 'seriesQualityAggregation')
                ? '' : String(policy || 'representative');
            aggregationSelect.addEventListener('change', () => {
                const chosen = aggregationSelect.value;
                if (!chosen) {
                    if (!JE.setSettingInherited?.(JE.currentSettings, 'seriesQualityAggregation', true)) JE.currentSettings.seriesQualityAggregation = null;
                } else {
                    JE.setSettingInherited?.(JE.currentSettings, 'seriesQualityAggregation', false);
                    JE.currentSettings.seriesQualityAggregation = chosen;
                }
                JE.saveUserSettings('settings.json', JE.currentSettings);
                redraw('quality');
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
            if (qualitySubGroup) queryElements(qualitySubGroup, '.je-quality-cat-row').forEach(row => {
                const input = queryInput(row, 'input[type="checkbox"]');
                const value = JE.currentSettings[row.dataset.catKey ?? ''];
                if (input && typeof value === 'boolean') input.checked = value;
            });
            queryElements(document, '[data-quality-display-key]').forEach(select => { if (select instanceof HTMLSelectElement) select.value = ''; });
            const lowSource = JE.currentSettings.showLowQualitySourceTag;
            if (lowSourceToggle && typeof lowSource === 'boolean') lowSourceToggle.checked = lowSource;
            if (aggregationSelect) aggregationSelect.value = '';
            if (qualitySubGroup) {
                const orderOf = (r: HTMLElement) => Number(JE.currentSettings[r.dataset.orderKey ?? '']) || Number(r.dataset.defaultOrder) || 0;
                const rows = queryElements(qualitySubGroup, '.je-quality-cat-row');
                rows.sort((a, b) => (orderOf(a) - orderOf(b)) || (Number(a.dataset.defaultOrder) - Number(b.dataset.defaultOrder)))
                    .forEach(r => qualitySubGroup.appendChild(r));
                refreshQualityCatArrowStates(qualitySubGroup);
            }
            redraw('quality', true);
            JE.toast(JE.t('toast_quality_tags_follow_server'));
            resetAutoCloseTimer();
        });

        // Preferred audio language for the sound tag (#433). The fixed choices
        // (server default / my Jellyfin audio language / none) are in the
        // template; the language list comes from Jellyfin's cultures endpoint,
        // like the display-language dropdown.
        const audioLangSelect = selectById('qualityTagsAudioLanguageSelect');
        if (audioLangSelect) {
            const savedLanguage = () => {
                const value = JE.currentSettings.qualityTagsPreferredAudioLanguage;
                return value ? String(value) : '';
            };
            // The fixed choices exist already; a language is selected once the list loads.
            const initial = savedLanguage();
            if (Array.from(audioLangSelect.options).some(o => o.value === initial)) audioLangSelect.value = initial;
            (async () => {
                try {
                    const client = apiClient();
                    const cultures = decodeCultures(await client.ajax({ type: 'GET', url: client.getUrl('/Localization/Cultures'), dataType: 'json' }));
                    // (An import may have chosen one while the list was loading: it is there already.)
                    Array.from(audioLangSelect.options).filter(o => !['', 'auto', 'none'].includes(o.value)).forEach(o => o.remove());
                    audioLanguageOptions(cultures).forEach(({ code, name }) => {
                        const option = document.createElement('option');
                        option.value = code;
                        option.textContent = name;
                        option.style.background = 'rgba(30,30,30,1)';
                        option.style.color = '#fff';
                        audioLangSelect.appendChild(option);
                    });
                } catch (err) {
                    console.warn('🪼 Jellyfin Enhanced: Failed to load audio language options:', err);
                    ctx.incomplete?.();
                }
                // Read the setting only now: the user may have picked one of the
                // fixed choices while the list was loading.
                const saved = savedLanguage();
                // A saved code the list doesn't offer (e.g. a hand-edited pt-BR) still shows as selected.
                if (saved && !Array.from(audioLangSelect.options).some(o => o.value === saved)) {
                    const option = document.createElement('option');
                    option.value = saved;
                    option.textContent = saved;
                    option.setAttribute('data-je-unlisted', '');
                    audioLangSelect.appendChild(option);
                }
                audioLangSelect.value = saved;
            })();
            audioLangSelect.addEventListener('change', () => {
                JE.currentSettings.qualityTagsPreferredAudioLanguage = audioLangSelect.value;
                JE.saveUserSettings('settings.json', JE.currentSettings);
                redraw('quality');
                resetAutoCloseTimer();
            });
        }
        // --- Tag layout, label density and edge spacing ---
        // Either choice promotes a document saved before layouts existed to the
        // normalized version (its corners, positions, arrival order, full labels
        // and limits carry over, so only the chosen value changes), then every
        // card is re-presented from the facts it already holds.
        const saveTagLayoutSetting = (key: string, value: string | undefined) => {
            JE.core?.tagLayout?.promoteLegacySettings(JE.currentSettings);
            JE.currentSettings[key] = value;
            JE.currentSettings.tagLayoutSettingsVersion = 1;
            JE.saveUserSettings('settings.json', JE.currentSettings);
            const peerFn = featureCtx.peer('reinitializeTagLayout'); if (typeof peerFn === 'function') peerFn();
            JE.toast(JE.t('toast_tag_layout_updated'));
            resetAutoCloseTimer();
        };
        // The Media Tags hub's layout tiles and density pills (radio groups).
        document.getElementById('jeTagLayoutChoice')?.addEventListener('change', (e) => saveTagLayoutSetting('tagLayout', controlValue(e.target)));
        document.getElementById('jeTagDensityChoice')?.addEventListener('change', (e) => saveTagLayoutSetting('tagLabelDensity', controlValue(e.target)));
        document.getElementById('jeTagScaleChoice')?.addEventListener('change', (e) => saveTagLayoutSetting('tagScale', controlValue(e.target)));
        document.getElementById('jeTagGapChoice')?.addEventListener('change', (e) => saveTagLayoutSetting('tagGap', controlValue(e.target)));
        document.getElementById('jeTagEdgeChoice')?.addEventListener('change', (e) => saveTagLayoutSetting('tagEdgeSpacing', controlValue(e.target)));

        // --- Tag Styles: user presets ---
        // The empty choice stores null (follow the admin's preset); the web
        // stylesheet is re-fetched right away, native posters pick the change
        // up through the per-user settings digest.
        document.getElementById('jeTagPresetChoice')?.addEventListener('change', (e) => {
            JE.currentSettings.tagStylePreset = controlValue(e.target) || null;
            JE.saveUserSettings('settings.json', JE.currentSettings);
            const peerFn = featureCtx.peer('initializeTagStyles'); if (typeof peerFn === 'function') peerFn();
            JE.toast(JE.t('toast_tag_style_preset_updated'));
            resetAutoCloseTimer();
        });

        // Live-toggle the body class so hover fade CSS applies immediately (no refresh needed)
        const hideOnHoverCheckbox = inputById('tagsHideOnHoverToggle');
        if (hideOnHoverCheckbox) {
            hideOnHoverCheckbox.addEventListener('change', () => {
                document.body.classList.toggle('je-tags-hide-on-hover', hideOnHoverCheckbox.checked);
            });
        }

        /** A delegated sub-toggle list whose rows carry their setting key (data-cat-key). */
        const wireCatKeyToggles = (group: HTMLElement | null, type: 'rating' | 'status') => {
            if (!group) return;
            group.addEventListener('change', (e) => {
                const target = e.target;
                if (!(target instanceof HTMLInputElement) || target.type !== 'checkbox') return;
                const row = target.closest('.je-quality-cat-row');
                const settingKey = row instanceof HTMLElement ? row.dataset.catKey : undefined;
                if (!settingKey) return;
                JE.currentSettings[settingKey] = target.checked;
                JE.saveUserSettings('settings.json', JE.currentSettings);
                redraw(type);
                resetAutoCloseTimer();
            });
        };
        // Rating tag scope (item types / home rows): nested under the master
        // toggle exactly like the quality-tag categories above.
        wireCatKeyToggles(wireNestedList('ratingTagsToggle', 'ratingTagsSubWrap', 'ratingTagsSubToggles', 'ratingTagsSubToggleExpander'),
            'rating');
        // Status tag badges (Trending / New / Just Added): same nested
        // sub-toggle pattern as the rating scope above.
        wireCatKeyToggles(wireNestedList('statusTagsToggle', 'statusTagsSubWrap', 'statusTagsSubToggles', 'statusTagsSubToggleExpander'),
            'status');
    };
}
