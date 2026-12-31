/**
 * @file The panel's switches: one personal setting each, saved with a toast. The panel's own sections
 * (ui-panel-settings.ts) and its Media Tags section (media-tags-settings.ts) bind theirs through this.
 */
import type { PanelBridge } from './host';
import type { PanelContext } from './context';
import { controlChecked, requireId } from '../shared/dom';

type Deps = Pick<PanelBridge, 'core' | 'currentSettings' | 'saveUserSettings' | 'session' | 't' | 'toast'>;
export type ToggleContext = Pick<PanelContext, 'resetAutoCloseTimer'>;

export interface SettingToggle {
    /** The switch's element id. */
    id: string;
    /** The JE.currentSettings key it writes. */
    setting: string;
    /** Translation key of the feature's name, for the toast. */
    feature: string;
    /** What the change does to the page, at once. */
    apply?(checked: boolean): void;
}

/** A missing translation shows its key, and a toast is HTML, so only a plain key may name the feature. */
const isSafeTranslationKey = (key: string): boolean => /^\w+$/.test(key);

/**
 * Save the settings and say so with this toast once they are stored; a save that fails has its own (settings/save.ts).
 * Nobody is told when somebody else is there by then: the save also resolves when it was given up for that.
 */
export function saveAndSay(JE: Pick<Deps, 'currentSettings' | 'saveUserSettings' | 'session' | 'toast'>, message: string): void {
    const epoch = JE.session?.getEpoch();
    JE.saveUserSettings('settings.json', JE.currentSettings, { throwOnError: true })
        .then(() => { if (epoch === JE.session?.getEpoch()) JE.toast(message); }, (error: unknown) => console.error('🪼 Jellyfin Enhanced: Failed to save settings.json:', error));
}

/** Bind one switch: save its setting, apply it to the page, say so when it is saved. A missing switch throws (requireId). */
export function bindSettingToggle(JE: Deps, ctx: ToggleContext, { id, setting, feature, apply }: SettingToggle): void {
    requireId(id).addEventListener('change', (e) => {
        const checked = controlChecked(e.target);
        JE.currentSettings[setting] = checked;
        // The layout settings depend on which tag types are on (caption
        // space is reserved only while a group can fill it).
        JE.core?.tagLayout?.invalidateSettings();
        saveAndSay(JE, JE.t('toast_feature_status', {
            feature: JE.t(isSafeTranslationKey(feature) ? feature : ''),
            status: JE.t(checked === true ? 'status_enabled' : 'status_disabled')
        }));
        apply?.(checked === true);
        ctx.resetAutoCloseTimer();
    });
}
