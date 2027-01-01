import { own } from './ownership';
import { spoilerHost } from './host';
import type { Prefs } from './host';
import { answerFirst } from '../../core/answer-first';
import { escapeHtml } from '../../core/ui/escape-html';
import { pressOnce } from '../../core/ui/held-key';
import { damagedNotice } from '../shared/damaged-list';
import { holdHere, type HoldWindow } from '../shared/question';
const { JE, internal } = spoilerHost();
// Not let go of at a page change: the panel closes then, and may be shown again as it is. It lets go when it is dropped.
const owner = own(JE, 'settings-tab', false);
    const logPrefix = '🪼 Jellyfin Enhanced [SpoilerGuard]:';

    /** Changed here and not saved yet: the boxes show it, the guard follows once the server has it. */
    let wanted: Prefs = {};
    JE.session?.onUserChange('spoilerguard-wanted-prefs', () => { wanted = {}; });
    const saves = own(JE, 'settings-saves', false);

    function defaultFor(key: string): boolean {
        return key === 'AutoEnableOnFirstPlay' ? JE.pluginConfig?.SpoilerAutoEnableOnFirstPlay === true : key !== 'SkipDisableConfirm';
    }

    function paint(box: HTMLInputElement) {
        const key = box.dataset.pref;
        if (!key) return;
        const value = { ...internal.getUserPrefs(), ...wanted }[key];
        box.checked = value ?? defaultFor(key);
    }

    internal.paintPrefs = () => { document.querySelectorAll<HTMLInputElement>('input[id^="sbPref"][data-pref]').forEach(paint); };

    /** Every box answers at once and stays free; of several quick changes the last says it all. A closed panel saves too. */
    function save(box: HTMLInputElement) {
        const key = box.dataset.pref;
        if (!key) return;
        const value = key !== 'SkipDisableConfirm' && box.checked === defaultFor(key) ? null : box.checked;
        const token = saves.lease(), answers = answerFirst(JE);
        answers.press({
            key: 'spoiler-prefs',
            own: true,
            state: JSON.stringify(Object.entries({ ...internal.getUserPrefs(), ...wanted, [key]: value }).sort()),
            show() {
                const had = key in wanted, before = wanted[key];
                wanted[key] = value;
                return () => {
                    if (had) wanted[key] = before; else delete wanted[key];
                    // Nothing is on its way any more: what the server has counts, also for what an earlier press saved.
                    if (answers.unconfirmed('spoiler-prefs') === undefined) wanted = {};
                    // The panel can have been opened anew.
                    document.querySelectorAll<HTMLInputElement>(`input[id^="sbPref"][data-pref="${key}"]`).forEach(paint);
                };
            },
            async send() {
                if (!internal.isStateLoaded()) await internal.whenLoaded();
                token.check();
                if (!internal.isLoadOk()) throw new Error('Initial Spoiler Guard load failed; refusing to overwrite preferences.');
                await internal.setUserPrefs({ ...internal.getUserPrefs(), ...wanted });
            },
            done() { if (answers.unconfirmed('spoiler-prefs') === undefined) wanted = {}; },
            failed(error) {
                console.error(`${logPrefix} preference save failed:`, error);
                return JE.t('spoiler_blur_error_toast');
            }
        });
    }

    internal.buildSettingsHtml = function(ctx) {
        if (JE.pluginConfig?.SpoilerBlurEnabled !== true) return '';
        const prefs = { ...internal.getUserPrefs(), ...wanted };
        const adminOn = {
            seriesOverview: JE.pluginConfig.SpoilerStripSeriesOverview !== false,
            overview: JE.pluginConfig.SpoilerStripOverview !== false,
            tags: JE.pluginConfig.SpoilerStripTags !== false,
            chapters: JE.pluginConfig.SpoilerStripChapters !== false,
            taglines: JE.pluginConfig.SpoilerStripTaglines !== false,
            ratings: JE.pluginConfig.SpoilerStripRatings !== false,
            premiereDate: JE.pluginConfig.SpoilerStripPremiereDate !== false,
            replaceTitle: JE.pluginConfig.SpoilerReplaceTitle !== false,
            cast: JE.pluginConfig.SpoilerStripCast !== false,
            reviews: JE.pluginConfig.SpoilerStripReviews !== false,
            // Trickplay seek previews (admin SpoilerBlurTrickplay, default on).
            trickplay: JE.pluginConfig.SpoilerBlurTrickplay !== false,
            // Season posters are protected unless the admin keeps them visible.
            seasonPosters: JE.pluginConfig.SpoilerKeepSeasonPosters !== true,
            // Advanced per-category reveals. Gated on the admin having
            // explicitly ENABLED advanced mode (not "not disabled" like the
            // strip categories above) — there is nothing to opt out of while
            // the uniform strip is in force. The row also runs the opposite
            // direction of effect from its neighbours: the same checkbox
            // mechanics (checked => null/inherit, unchecked => false) make
            // this user's Spoiler Guard STRICTER when unchecked, restoring
            // the uniform full strip instead of the admin's reveals.
            advanced: JE.pluginConfig.SpoilerAdvancedMode === true,
        };
        const row = (id: string, pref: string, label: string, description: string, gate: boolean) => gate ? `
            <div style="margin-bottom:8px;padding:12px;background:${ctx.presetBoxBackground};border-radius:6px;border-left:3px solid rgba(255,255,255,0.15);">
                <label style="display:flex;align-items:center;gap:12px;cursor:pointer;">
                    <input type="checkbox" id="${id}" ${(prefs[pref] ?? defaultFor(pref)) ? 'checked' : ''} data-pref="${pref}" style="width:16px;height:16px;accent-color:${ctx.toggleAccentColor};cursor:pointer;">
                    <div><div style="font-weight:500;font-size:13px;">${escapeHtml(JE.t(label))}</div><div style="font-size:11px;color:rgba(255,255,255,0.5);margin-top:1px;">${escapeHtml(JE.t(description))}</div></div>
                </label>
            </div>` : '';

        return `
            <section class="je-pane" data-pane="spoiler-guard">
                <h3 class="je-pane-title">${JE.icon(JE.IconName.BLUR_ON)} ${escapeHtml(JE.t('panel_settings_spoiler_guard'))}</h3>
                <div style="padding:0 16px 16px 16px;">
                    ${row('sbPrefEnabled', 'Enabled', 'panel_settings_spoiler_guard_enabled', 'panel_settings_spoiler_guard_enabled_desc', true)}
                    ${row('sbPrefAutoEnableOnFirstPlay', 'AutoEnableOnFirstPlay', 'panel_settings_spoiler_guard_first_play', 'panel_settings_spoiler_guard_first_play_desc', JE.pluginConfig.SpoilerAutoEnableSeries !== false)}
                    <div style="font-weight:500;font-size:13px;color:rgba(255,255,255,0.7);margin-bottom:8px;padding-left:4px;">${escapeHtml(JE.t('panel_settings_spoiler_guard_overrides_section'))}</div>
                    ${row('sbPrefHideSeriesOverview', 'HideSeriesDescriptions', 'panel_settings_spoiler_guard_override_series_overview', 'panel_settings_spoiler_guard_override_series_overview_desc', adminOn.seriesOverview)}
                    ${row('sbPrefHideOverview', 'HideEpisodeDescriptions', 'panel_settings_spoiler_guard_override_overview', 'panel_settings_spoiler_guard_override_overview_desc', adminOn.overview)}
                    ${row('sbPrefReplaceTitle', 'ReplaceEpisodeTitles', 'panel_settings_spoiler_guard_override_titles', 'panel_settings_spoiler_guard_override_titles_desc', adminOn.replaceTitle)}
                    ${row('sbPrefHideChapters', 'HideChapterNames', 'panel_settings_spoiler_guard_override_chapters', 'panel_settings_spoiler_guard_override_chapters_desc', adminOn.chapters)}
                    ${row('sbPrefHideCast', 'HideCast', 'panel_settings_spoiler_guard_override_cast', 'panel_settings_spoiler_guard_override_cast_desc', adminOn.cast)}
                    ${row('sbPrefHideRatings', 'HideRatings', 'panel_settings_spoiler_guard_override_ratings', 'panel_settings_spoiler_guard_override_ratings_desc', adminOn.ratings)}
                    ${row('sbPrefHideAirDate', 'HideAirDate', 'panel_settings_spoiler_guard_override_air_date', 'panel_settings_spoiler_guard_override_air_date_desc', adminOn.premiereDate)}
                    ${row('sbPrefHideTaglines', 'HideTaglines', 'panel_settings_spoiler_guard_override_taglines', 'panel_settings_spoiler_guard_override_taglines_desc', adminOn.taglines)}
                    ${row('sbPrefHideEpisodeThumbnails', 'HideEpisodeThumbnails', 'panel_settings_spoiler_guard_override_episode_thumbnails', 'panel_settings_spoiler_guard_override_episode_thumbnails_desc', JE.pluginConfig.SpoilerKeepEpisodeThumbnails !== true)}
                    ${row('sbPrefHideTags', 'HideTags', 'panel_settings_spoiler_guard_override_tags', 'panel_settings_spoiler_guard_override_tags_desc', adminOn.tags)}
                    ${row('sbPrefHideSeasonPosters', 'HideSeasonPosters', 'panel_settings_spoiler_guard_override_season_posters', 'panel_settings_spoiler_guard_override_season_posters_desc', adminOn.seasonPosters)}
                    ${row('sbPrefHideReviews', 'HideReviews', 'panel_settings_spoiler_guard_override_reviews', 'panel_settings_spoiler_guard_override_reviews_desc', adminOn.reviews)}
                    ${row('sbPrefHideTrickplay', 'HideTrickplay', 'panel_settings_spoiler_guard_override_trickplay', 'panel_settings_spoiler_guard_override_trickplay_desc', adminOn.trickplay)}
                    ${row('sbPrefUseAdvancedCategories', 'UseAdvancedCategories', 'panel_settings_spoiler_guard_override_advanced', 'panel_settings_spoiler_guard_override_advanced_desc', adminOn.advanced)}
                    <div style="margin-top:12px;padding:12px;background:${ctx.presetBoxBackground};border-radius:6px;border-left:3px solid ${ctx.toggleAccentColor};">
                        <label style="display:flex;align-items:center;gap:12px;cursor:pointer;">
                            <input type="checkbox" id="sbPrefSkipDisableConfirm" ${prefs.SkipDisableConfirm ? 'checked' : ''} data-pref="SkipDisableConfirm" style="width:16px;height:16px;accent-color:${ctx.toggleAccentColor};cursor:pointer;">
                            <div><div style="font-weight:500;font-size:13px;">${escapeHtml(JE.t('panel_settings_spoiler_guard_skip_confirm'))}</div><div style="font-size:11px;color:rgba(255,255,255,0.5);margin-top:1px;">${escapeHtml(JE.t('panel_settings_spoiler_guard_skip_confirm_desc'))}</div></div>
                        </label>
                    </div>
                </div>
            </section>`;
    };

    internal.wireSettings = function(ctx) {
        owner.reset();
        if (JE.pluginConfig?.SpoilerBlurEnabled !== true) return;
        const token = owner.lease();
        const current = () => token.current() && ctx.help.isConnected;
        const boxes = Array.from(ctx.help.querySelectorAll<HTMLInputElement>('input[type="checkbox"][id^="sbPref"][data-pref]'));
        if (boxes.length === 0) return;
        let closeQuestion: (() => void) | undefined;
        // In the panel, which refuses every press and the focus beside itself; and gone with it.
        const holdQuestion: HoldWindow = (element, closed) => {
            ctx.help.append(element);
            return closeQuestion = holdHere(JE)(element, closed);
        };
        const setDisabled = (disabled: boolean) => {
            boxes.forEach(box => { box.disabled = disabled; });
            // Above the switches, while the list is damaged: what is wrong, and the way out.
            const title = ctx.help.querySelector('[data-pane="spoiler-guard"] .je-pane-title'), said = ctx.help.querySelector('.je-damaged-list');
            if (!disabled || !internal.isDamaged()) said?.remove();
            else if (!said) title?.after(damagedNotice(JE, JE.t('spoiler_guard_damaged'), internal.startAnew, holdQuestion));
        };
        let stopWaiting: (() => void) | null = null;
        const unwatch = () => { stopWaiting?.(); stopWaiting = null; };
        const watch = () => {
            if (stopWaiting) return;
            stopWaiting = owner.listen(window, 'je:spoiler-state-changed', () => {
                if (!current() || JE.pluginConfig?.SpoilerBlurEnabled !== true) { unwatch(); return; }
                if (!internal.isLoadOk()) return;
                unwatch();
                boxes.forEach(paint);
                setDisabled(false);
            });
        };
        let syncs = 0;
        const sync = () => {
            const run = ++syncs;
            unwatch();
            void (async function() {
                try {
                    await internal.whenLoaded();
                    if (!current() || run !== syncs) return;
                    if (!internal.isLoadOk()) { setDisabled(true); watch(); return; }
                    boxes.forEach(paint);
                    setDisabled(false);
                } catch (e) {
                    if (!current() || run !== syncs) return;
                    console.warn(`${logPrefix} preference sync failed:`, e);
                    setDisabled(true);
                    watch();
                }
            })();
        };
        ctx.onClose?.(() => { if (token.current()) { stopWaiting = null; owner.reset(); } });
        ctx.onHide?.(() => { closeQuestion?.(); if (token.current()) { syncs++; unwatch(); } });
        ctx.onShowAgain?.(() => { if (token.current()) sync(); });

        boxes.forEach(function(box) {
            owner.listen(box, 'change', function() {
                pressOnce();
                save(box);
                ctx.resetAutoCloseTimer();
            });
        });

        sync();
    };
