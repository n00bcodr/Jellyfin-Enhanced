/**
 * @file Hidden Content section wiring inside the settings panel (toggles,
 * surface filters, experimental options, manage button).
 * Strict TypeScript replacement of the module split from ui.js (same markup, ids and behaviour).
 */
import { panelHost, registry, type HiddenContentSettingKey, type PanelBridge } from './host';
import type { PanelContext } from '../../settings-panel/public-api';
import { inputById } from '../../shared/dom';

type Deps = Pick<PanelBridge, 'internals' | 'hiddenContent' | 'hiddenContentPage' | 'pluginConfig' | 't'>;

/** What decides where there is a hide button. */
const HIDDEN_BUTTON_TOGGLES: ReadonlyArray<readonly [string, HiddenContentSettingKey]> = [
    ['hiddenContentEnabledToggle', 'enabled'],
    ['hiddenShowHideButtons', 'showHideButtons'],
    ['hiddenShowButtonJellyseerr', 'showButtonJellyseerr'],
    ['hiddenShowButtonLibrary', 'showButtonLibrary'],
    ['hiddenShowButtonDetails', 'showButtonDetails'],
    ['hiddenShowButtonCast', 'showButtonCast'],
    ['hiddenExperimentalCollections', 'experimentalHideCollections']
];
const HIDDEN_SURFACE_TOGGLES: ReadonlyArray<readonly [string, HiddenContentSettingKey]> = [
    ['hiddenFilterLibrary', 'filterLibrary'],
    ['hiddenFilterDiscovery', 'filterDiscovery'],
    ['hiddenFilterSearch', 'filterSearch'],
    ['hiddenFilterCalendar', 'filterCalendar'],
    ['hiddenFilterUpcoming', 'filterUpcoming'],
    ['hiddenFilterRecommendations', 'filterRecommendations'],
    ['hiddenFilterRequests', 'filterRequests'],
    ['hiddenFilterNextUp', 'filterNextUp'],
    ['hiddenFilterContinueWatching', 'filterContinueWatching']
];

function installUiPanelHiddenContent(JE: Deps): void {
    const internal = registry(JE);

    /**
     * Wires the Hidden Content settings-panel listeners: master enable,
     * button visibility, surface filters, confirmation dialog, experimental
     * collections, and the "Manage Hidden Content" button.
     * @param ctx Shared panel context assembled in ui-panel.ts.
     */
    internal.wireHiddenContentListeners = function(ctx: Pick<PanelContext, 'resetAutoCloseTimer' | 'closePanel'> & Partial<Pick<PanelContext, 'onClose'>>) {
        const { resetAutoCloseTimer } = ctx;
        // Read at wiring time; the Hidden Content module owns the surface.
        const hidden = JE.hiddenContent;
        if (!hidden) return;
        const boxes: Array<readonly [HTMLInputElement, HiddenContentSettingKey]> = [];

        /**
         * Bind a Hidden Content setting's checkbox (absent controls are skipped). The change is saved first; while the
         * hidden list is not loaded updateSettings refuses it (and says why), and the switch then goes back to the
         * stored value and the handler's other effects do not run.
         */
        const onToggle = (id: string, key: HiddenContentSettingKey, handler: () => void) => {
            const el = inputById(id);
            if (!el) return;
            boxes.push([el, key]);
            el.addEventListener('change', () => {
                try {
                    hidden.updateSettings({ [key]: el.checked });
                } catch (error) {
                    console.warn('🪼 Jellyfin Enhanced: Hidden Content setting not changed', error);
                    el.checked = !el.checked;
                    resetAutoCloseTimer();
                    return;
                }
                handler();
            });
        };

        for (const [id, key] of HIDDEN_BUTTON_TOGGLES) {
            onToggle(id, key, () => {
                // The cards on screen, as the settings are now. (Seerr's cards and the page of a title follow by themselves.)
                if (key !== 'showButtonJellyseerr' && key !== 'showButtonDetails') {
                    hidden.removeLibraryHideButtons();
                    hidden.addLibraryHideButtons();
                }
                resetAutoCloseTimer();
            });
        }
        for (const [id, key] of HIDDEN_SURFACE_TOGGLES) {
            onToggle(id, key, () => {
                resetAutoCloseTimer();
            });
        }
        onToggle('hiddenShowConfirmation', 'showHideConfirmation', () => {
            hidden.clearConfirmationSuppression();
            resetAutoCloseTimer();
        });
        const manageBtn = document.getElementById('manageHiddenContentBtn');
        // Another tab or device can change them while the panel is open. While the list is missing they show the defaults, and
        // a press is refused: its arrival sets them all.
        let known = hidden.isLoadOk?.() ? hidden.getSettings() : null;
        const follow = () => {
            if (!hidden.isLoadOk?.()) return;
            const stored = hidden.getSettings();
            for (const [box, key] of boxes) if (!known || stored[key] !== known[key]) box.checked = stored[key] === true;
            known = stored;
            if (manageBtn) manageBtn.textContent = `${JE.t('hidden_content_manage_button')} (${hidden.getHiddenCount()})`;
        };
        window.addEventListener('je-hidden-content-changed', follow);
        ctx.onClose?.(() => { window.removeEventListener('je-hidden-content-changed', follow); });
        if (manageBtn) {
            manageBtn.addEventListener('click', () => {
                // Both the page and fallback modal take over from this dialog.
                ctx.closePanel();
                // Placed as a tab or Plugin Page, the page never opens over the current view: manage here instead.
                const pageShown = !!(JE.pluginConfig?.HiddenContentEnabled && JE.hiddenContentPage?.showPage());
                if (!pageShown) {
                    hidden.showManagementPanel();
                }
            });
        }
    };
}

installUiPanelHiddenContent(panelHost());
