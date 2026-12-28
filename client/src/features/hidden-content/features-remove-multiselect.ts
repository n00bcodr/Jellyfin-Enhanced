import { installOnce, onDispose } from './host';
import { lease } from './host';
import type { RemoveTarget } from './home-model';
import { host, registry, type HiddenHost } from './host';
import { createCustomElement } from '../shared/dom';
import { isPressKey, pressOnce } from '../../core/ui/held-key';
/**
 * @file Remove option for Jellyfin's multi-select / long-press menu, including the
 * bulk-remove confirmation dialog.
 * Split from features.js (code motion; bodies verbatim).
 */
(function(JE: HiddenHost) {
    if(!installOnce(JE,'features-remove-multiselect'))return;
    'use strict';
    const internal = registry(JE, 'features');

    const { showNotification, REMOVE_SURFACES, buildNativeActionSheetItem,
            fitRemoveItemToMenu, removeFromHomeSurface,
            getActiveActionSheetScroller } = internal;

    // ── Multi-select / long-press menu ───────────────────────────────────────────
    // Touch devices have no per-item "…" button; a long-press opens Jellyfin's multi-select
    // menu (Select All, Mark played, …) acting on the selected cards. We add a Remove option
    // there for any selected cards that live in Continue Watching / Next Up.

    /**
     * Collects the currently selected cards that sit in a removable home surface.
     * @returns {Array<{itemId: string, surface: string, card: Element, name: string}>}
     */
    function collectSelectedRemovableCards() {
        const out: RemoveTarget[] = [];
        const seen = new Set();
        document.querySelectorAll<HTMLInputElement>('.chkItemSelect').forEach(chk => {
            if (!chk.checked) return;
            const card = chk.closest<HTMLElement>('.card[data-id]') || chk.closest<HTMLElement>('[data-id]');
            const itemId = card && card.getAttribute('data-id');
            if (!card || !itemId || seen.has(itemId)) return;
            const surface = JE.detectCardSurface(card);
            if (surface === 'continuewatching' || surface === 'nextup') {
                seen.add(itemId);
                const name = (card.querySelector('.cardText-first, .cardText')?.textContent || '').trim();
                out.push({ itemId, surface, card, name });
            }
        });
        return out;
    }

    /** Leaves Jellyfin's multi-select mode by clicking its close control (best-effort). */
    function exitSelectionMode() {
        try { document.querySelector<HTMLElement>('.btnCloseSelectionPanel')?.click(); }
        catch (e) { /* best-effort */ }
    }

    // Close handler of the currently-open bulk-remove confirm dialog (if any), so a second
    // open can resolve/clean up the first instead of orphaning its Promise + keydown listener.
    let activeConfirmClose: ((confirmed:boolean)=>void) | null = null;

    /**
     * Self-contained confirmation dialog for a bulk Remove. Lists each item and which home
     * surface it will be removed from. Inline-styled so it works even when the Hidden Content
     * module (and its dialog CSS) isn't active. Resolves true to proceed, false to cancel.
     * @param {Array<{name: string, surface: string}>} targets
     * @returns {Promise<boolean>}
     */
    function confirmMultiRemove(targets: RemoveTarget[]) {
        const token=lease(JE,true);
        return new Promise<boolean>((resolve) => {
            // Cleanly tear down any confirm still open (resolve its promise + drop its listener)
            // before opening a new one, so we never orphan a pending Promise / keydown handler.
            if (activeConfirmClose) activeConfirmClose(false);

            const overlay = document.createElement('div');
            overlay.className = 'je-remove-confirm-overlay';
            // Above Jellyfin's action sheet / dialog (z-index 999999) so it's never behind a closing menu.
            overlay.style.cssText = 'position:fixed;top:0;right:0;bottom:0;left:0;z-index:1000001;background:rgba(0,0,0,0.75);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:16px;';

            const dialog = document.createElement('div');
            dialog.style.cssText = 'background:linear-gradient(135deg,rgba(30,30,35,0.98),rgba(20,20,25,0.98));border:1px solid rgba(255,255,255,0.12);border-radius:12px;padding:24px;max-width:460px;width:100%;color:#fff;max-height:80vh;display:flex;flex-direction:column;';

            const title = document.createElement('h3');
            title.textContent = JE.t('remove_confirm_title');
            title.style.cssText = 'margin:0 0 16px 0;font-size:18px;font-weight:600;';
            dialog.appendChild(title);

            const list = document.createElement('div');
            list.style.cssText = 'display:flex;flex-direction:column;gap:8px;margin:0 0 20px 0;overflow-y:auto;';
            targets.forEach(t => {
                const row = document.createElement('div');
                row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:12px;font-size:14px;padding:8px 12px;background:rgba(255,255,255,0.05);border-radius:6px;';
                const name = document.createElement('span');
                name.textContent = t.name || '';
                name.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
                const from = document.createElement('span');
                from.textContent = JE.t(REMOVE_SURFACES[t.surface].nameKey);
                from.style.cssText = 'flex:0 0 auto;font-size:12px;color:rgba(255,255,255,0.65);background:rgba(255,255,255,0.08);padding:3px 9px;border-radius:10px;white-space:nowrap;';
                row.appendChild(name);
                row.appendChild(from);
                list.appendChild(row);
            });
            dialog.appendChild(list);

            const buttons = document.createElement('div');
            buttons.style.cssText = 'display:flex;justify-content:flex-end;gap:10px;';
            const cancel = createCustomElement('button', 'emby-button');
            cancel.type = 'button';
            cancel.textContent = JE.t('remove_confirm_cancel');
            cancel.style.cssText = 'background:rgba(255,255,255,0.1);border:1px solid rgba(255,255,255,0.15);color:#fff;padding:8px 20px;border-radius:6px;cursor:pointer;font-size:14px;font-weight:500;';
            const ok = createCustomElement('button', 'emby-button');
            ok.type = 'button';
            ok.textContent = JE.t('remove_button_text');
            ok.style.cssText = 'background:rgba(220,50,50,0.65);border:1px solid rgba(220,50,50,0.7);color:#fff;padding:8px 20px;border-radius:6px;cursor:pointer;font-size:14px;font-weight:600;';
            buttons.appendChild(cancel);
            buttons.appendChild(ok);
            dialog.appendChild(buttons);

            const close = (result: boolean) => {
                if (activeConfirmClose === close) activeConfirmClose = null;
                document.removeEventListener('keydown', onKey, true);
                window.removeEventListener('popstate', onLeave);
                leaveStep?.();
                overlay.remove();
                release();
                pressOnce();
                giveFocusBack?.();
                resolve(result && token.current());
            };
            const release=onDispose(JE,()=>close(false));
            activeConfirmClose = close;
            // A dialog of two buttons, in the script every page loads: its own few keys instead of the shared modal-focus.
            const giveFocusBack = JE.core.ui.rememberFocus?.(), onLeave = () => close(false);
            const onKey = (event: KeyboardEvent) => {
                if (event.key === 'Tab') (document.activeElement === ok ? cancel : ok).focus();
                else if (JE.core.ui.isTvBackKey?.(event) ?? event.key === 'Escape') { close(false); JE.core.ui.swallowTvBack?.(); }
                // The key that opened it, held too long, is no yes.
                else if (!event.repeat || !isPressKey(event)) return;
                event.preventDefault();
                event.stopImmediatePropagation();
            };
            document.addEventListener('keydown', onKey, true);
            window.addEventListener('popstate', onLeave);
            dialog.className = 'focuscontainer';
            dialog.setAttribute('role', 'dialog');
            dialog.setAttribute('aria-modal', 'true');
            dialog.setAttribute('aria-label', JE.t('remove_confirm_title'));
            dialog.setAttribute('data-je-own-keys', '');
            cancel.addEventListener('click', () => close(false));
            ok.addEventListener('click', () => close(true));
            overlay.addEventListener('click', (e) => { if (e.target === overlay) close(false); });

            overlay.appendChild(dialog);
            document.body.appendChild(overlay);
            const leaveStep = JE.core.ui.windowStep?.(overlay, onLeave);
            ok.focus();
        });
    }

    /**
     * Removes every target from its surface: all cards and the selection are gone in the press, the server is told of one
     * after the other. Those it refuses come back, with one sentence for all.
     * @param {Array<{itemId: string, surface: string, card: Element}>} targets
     * @returns {Promise<number>} how many were removed.
     */
    async function performMultiRemove(targets: RemoveTarget[]) {
        const token=lease(JE,true), told={failure:false};
        const removals=targets.map(t => removeFromHomeSurface(t.itemId, t.surface, t.card, told));
        exitSelectionMode();
        const removed=(await Promise.all(removals)).filter(Boolean).length;
        if (removed > 0 && token.current()) showNotification(JE.t('remove_items_success'), 'success');
        return removed;
    }

    /**
     * Label for the multi-select Remove item: the specific "Remove from …" wording when every
     * selected removable card shares one surface, or the generic "Remove" when the selection
     * mixes Continue Watching and Next Up.
     * @param {Array<{surface: string}>} targets
     * @returns {string}
     */
    function multiSelectRemoveLabel(targets: RemoveTarget[]) {
        const surfaces = new Set(targets.map(t => t.surface));
        if (surfaces.size === 1 && targets[0]) {
            return JE.t(REMOVE_SURFACES[targets[0].surface].labelKey);
        }
        return JE.t('remove_button_text');
    }

    /**
     * Builds the Remove menu item for the multi-select menu, matching the menu's native items.
     * Removes every selected Continue Watching / Next Up card from its own surface.
     * @param {HTMLElement} scroller The multi-select menu's scroller.
     * @param {Array<{itemId: string, surface: string, card: Element}>} targets
     * @returns {HTMLElement}
     */
    function createMultiSelectRemoveButton(scroller: HTMLElement, targets: RemoveTarget[]) {
        const button = buildNativeActionSheetItem(scroller, {
            dataId: 'je-multiselect-remove',
            icon: 'visibility_off',
            text: multiSelectRemoveLabel(targets)
        });

        button.addEventListener('click', async () => {
            // Recollect the selection at click time, not from the build-time closure: if the
            // sheet was reused after the selection changed, act on the CURRENT selection.
            const current = collectSelectedRemovableCards();
            if (!current.length) { exitSelectionMode(); return; }

            // Bulk removal (more than one item): confirm first, listing each item and the surface
            // it'll be removed from, so the action is never a surprise. Not before jellyfin-web has
            // closed its menu: that takes a step back in the history, which would close the question.
            if (current.length > 1) {
                await new Promise(closed => { button.closest('.actionSheet')?.addEventListener('close', closed, { once: true }); });
                const confirmed = await confirmMultiRemove(current);
                if (!confirmed) return; // selection kept so the user can adjust
                await performMultiRemove(current);
                return;
            }

            // Single item: let the click bubble so jellyfin-web closes the sheet natively.
            await performMultiRemove(current);
        });

        return button;
    }

    /**
     * Adds the Remove option to the multi-select / long-press menu when it is open and at
     * least one selected card is in Continue Watching or Next Up. Idempotent per menu.
     */
    JE.addMultiSelectRemoveButton = () => {
        if (!JE.currentSettings.removeContinueWatchingEnabled) return;

        const scroller = getActiveActionSheetScroller();
        if (!scroller) return;
        // "Select All" is unique to Jellyfin's multi-select menu — use it as the marker.
        if (!scroller.querySelector('[data-id="selectall"]')) return;
        if (scroller.querySelector('[data-id="je-multiselect-remove"]')) return;

        const targets = collectSelectedRemovableCards();
        if (!targets.length) return;

        const removeButton = createMultiSelectRemoveButton(scroller, targets);
        const anchor = scroller.querySelector('[data-id="refresh"]')
            || scroller.querySelector('[data-id="markunplayed"]')
            || scroller.querySelector('[data-id="markplayed"]');
        if (anchor) {
            anchor.after(removeButton);
        } else {
            scroller.appendChild(removeButton);
        }
        fitRemoveItemToMenu(removeButton, scroller);
    };
})(host.JellyfinEnhanced);
