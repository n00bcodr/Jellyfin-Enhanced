/**
 * @file Settings panel size: a resize grip in the bottom-right corner, grab
 * zone on the bottom edge, and Default / Large / Fill presets in
 * the header (with Reset size once a dragged size is in use).
 *
 * The chosen size is kept per user in localStorage (JE_panelSize_<userId>)
 * and clamped to the window on open and on every window resize; the stored
 * value is never shrunk by a smaller window, so a larger window gets it back.
 * Below 900px wide the panel keeps its built-in size (full screen on a phone)
 * and the controls are hidden. Only the panel's outer box changes: the header
 * and footer keep their height and the columns inside reflow.
 */
import { currentUserKey, panelHost, registry, type PanelBridge } from './host';
import type { PanelContext } from './context';
import { queryElement, queryElements } from '../shared/dom';
import { GUTTER, KEY_STEPS, PANEL_SIZE_PRESETS, STORE_PREFIX, clampSize as clampTo, isPreset, parseSize, resolveSize as resolveIn, sizeBounds as boundsIn, type Box, type PanelSize, type PanelSizePreset } from './panel-size';

type Deps = Pick<PanelBridge, 'internals' | 't' | 'escapeHtml' | 'core'>;

const DESKTOP_QUERY = '(min-width: 900px)';
const KEY_STEP = 16;
const KEY_STEP_LARGE = 64;
/** The built-in size (also the panel's inline style in ui-panel.ts): in two parts each, as no browser before Chromium 79 knows `min()`. */
const DEFAULT_STYLE = { width: '1040px', height: '720px', maxWidth: '94vw', maxHeight: '90vh', boxSizing: '' };

const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });
const sizeBounds = () => boundsIn(viewport());
const clampSize = (width: number, height: number) => clampTo(width, height, viewport());
const resolveSize = (size: PanelSize) => resolveIn(size, viewport());

/** The storage key for the signed-in user. */
const storeKey = () => `${STORE_PREFIX}${currentUserKey()}`;

/** Read the stored size for the identity captured when this panel opened. */
function readSize(key: string): PanelSize {
    let raw: string | null = null;
    try {
        raw = localStorage.getItem(key);
    } catch {
        return { preset: 'default' };
    }
    return parseSize(raw);
}

/** Store the size; Default removes the entry. */
function writeSize(size: PanelSize, key: string): void {
    try {
        if (size.preset === 'default') localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(size));
    } catch (err) {
        console.warn('🪼 Jellyfin Enhanced: could not save the panel size', err);
    }
}

interface Drag { handle: HTMLElement; pointerId: number; axis: string; x: number; y: number; width: number; height: number; centred: boolean; left: number; moved: boolean }

function installUiPanelResize(JE: Deps): void {
    const internal = registry(JE);
    const escapeHtml = (value: unknown) => JE.escapeHtml(value);

    /**
     * The header controls (presets and Reset size). Hidden until wired, so
     * nothing shows where the wiring does not run.
     * @returns HTML for the panel header.
     */
    internal.buildPanelSizeControlsHtml = function() {
        const names: Record<PanelSizePreset, string> = { default: JE.t('common_default'), large: JE.t('panel_size_large'), fill: JE.t('aspect_ratio_fill') };
        const preset = (name: PanelSizePreset) => `<button type="button" class="je-panel-size-btn" data-je-panel-size="${name}" aria-pressed="false">${escapeHtml(names[name])}</button>`;
        return `<div class="je-panel-size" role="group" aria-label="${escapeHtml(JE.t('panel_size_label'))}" hidden>`
            + PANEL_SIZE_PRESETS.map(preset).join('')
            + `<button type="button" class="je-panel-size-btn je-panel-size-reset" data-je-panel-size-reset hidden>${escapeHtml(JE.t('panel_size_reset'))}</button>`
            + '</div>';
    };

    /**
     * The grip and the bottom edge grab zone, placed last in the panel.
     * @returns HTML appended after the panel footer.
     */
    internal.buildPanelResizeHandlesHtml = function() {
        return '<div class="je-panel-edge je-panel-edge--y" data-je-resize="y" aria-hidden="true" hidden></div>'
            + `<button type="button" class="je-panel-grip" data-je-resize="both" aria-label="${escapeHtml(JE.t('panel_size_grip'))}" title="${escapeHtml(JE.t('panel_size_grip_hint'))}" aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight" aria-describedby="jePanelSizeStatus" hidden>`
            + '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path d="M15 5 5 15M15 9.5 9.5 15M15 13.5 13.5 15" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>'
            + '</button><span id="jePanelSizeStatus" class="je-panel-size-status" role="status" aria-live="polite" aria-atomic="true"></span>';
    };

    /**
     * The rules of the panel's content that stand in the head: the panel's own <style>, the sheets of its Media Tags
     * section and an administrator's Custom CSS come after them and win where they say something else. Not in the sheet
     * of ui-styles.ts: every page downloads that at its start.
     * - The content fits a narrow window by the window's width: not every client says .layout-mobile.
     * - Shortcuts: one column, without the 400px each of the two asks for inline.
     * - A window of 320px leaves some 220px inside a card: the delay's label shares the row or wraps it, and the subtitle
     *   preview stands below its colours.
     * - The key signs, and the rows of a tag group's categories (media-tags/settings), which can be put in another order.
     */
    const CONTENT_CSS = `
        .layout-mobile #jellyfin-enhanced-panel .shortcuts-container { flex-direction: column; }
        .layout-mobile #jellyfin-enhanced-panel .je-panel-main { padding: 4px 15px 20px 15px; }
        #jellyfin-enhanced-panel .je-pause-delay-row, #jellyfin-enhanced-panel .je-subtitle-color-layout,
        #jellyfin-enhanced-panel .je-subtitle-color-controls, #jellyfin-enhanced-panel .je-subtitle-color-control-row { min-width: 0; box-sizing: border-box; }
        #jellyfin-enhanced-panel .je-subtitle-color-control-row > input[type="range"] { min-width: 0; width: 100%; }
        @media (max-width: 768px) {
            #jellyfin-enhanced-panel .shortcuts-container { flex-direction: column; gap: 14px; }
            #jellyfin-enhanced-panel .shortcuts-container > div { min-width: 0 !important; flex: 1 1 auto !important; }
            #jellyfin-enhanced-panel .je-panel-main { padding: 4px 15px 20px 15px; }
        }
        @media (max-width: 420px) {
            #jellyfin-enhanced-panel .je-pause-delay-row { flex-wrap: wrap; padding-left: 0 !important; }
            #jellyfin-enhanced-panel .je-pause-delay-row > label { flex: 1 1 120px; min-width: 0; white-space: normal !important; }
            #jellyfin-enhanced-panel .je-pause-delay-row > input { flex: 0 0 60px; width: 60px !important; box-sizing: border-box; }
            #jellyfin-enhanced-panel .je-subtitle-color-layout { flex-direction: column; }
            #jellyfin-enhanced-panel .je-subtitle-color-controls, #jellyfin-enhanced-panel #subtitleColorPreview { width: 100%; max-width: 100%; }
            #jellyfin-enhanced-panel #subtitleColorPreview { flex: 0 0 auto !important; align-self: stretch !important; box-sizing: border-box; }
        }
        #jellyfin-enhanced-panel kbd { background-color: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.2); border-radius: 4px; padding: 2px 6px; font-size: 0.9em; font-family: inherit; box-shadow: 0 1px 1px rgba(0,0,0,0.2); }
        #jellyfin-enhanced-panel .je-quality-cat-list { margin: 6px 0 0 30px; padding: 8px 10px; background: rgba(0,0,0,0.18); border: 1px solid rgba(255,255,255,0.08); border-radius: 6px; }
        #jellyfin-enhanced-panel .je-quality-cat-row { display: flex; align-items: center; gap: 8px; padding: 4px 2px; }
        #jellyfin-enhanced-panel .je-quality-cat-row + .je-quality-cat-row { border-top: 1px solid rgba(255,255,255,0.06); }
        #jellyfin-enhanced-panel .je-quality-cat-label-wrap { flex: 1; display: flex; align-items: center; gap: 8px; cursor: pointer; min-width: 0; }
        #jellyfin-enhanced-panel .je-quality-cat-label-wrap input[type="checkbox"] { width: 16px; height: 16px; flex-shrink: 0; cursor: pointer; }
        #jellyfin-enhanced-panel .je-quality-cat-label { font-size: 13px; }
        #jellyfin-enhanced-panel .je-cat-btn { background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.15); color: rgba(255,255,255,0.85); border-radius: 4px; padding: 3px 6px; cursor: pointer; line-height: 1; display: inline-flex; align-items: center; justify-content: center; transition: background 0.15s, border-color 0.15s, color 0.15s; }
        #jellyfin-enhanced-panel .je-cat-btn .material-icons { font-size: 16px !important; }
        #jellyfin-enhanced-panel .je-cat-btn:not([disabled]):hover { background: rgba(255,255,255,0.1); border-color: var(--primary-accent-color, rgba(255,255,255,0.35)); color: #fff; }
        #jellyfin-enhanced-panel .je-cat-btn[disabled] { opacity: 0.35; cursor: not-allowed; }
    `;

    /** The panel-scoped stylesheet for the controls and the grip. */
    const RESIZE_CSS = `
        #jellyfin-enhanced-panel .je-panel-size-status { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
        #jellyfin-enhanced-panel .je-panel-size { display: inline-flex; align-self: center; margin: 0 40px 0 auto; padding: 2px; gap: 2px; border-radius: 8px; background: rgba(255,255,255,0.08); }
        #jellyfin-enhanced-panel .je-panel-size[hidden] { display: none; }
        #jellyfin-enhanced-panel .je-panel-size-btn { min-height: 26px; padding: 3px 10px; border: 0; border-radius: 6px; background: transparent; color: rgba(255,255,255,0.75); font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap; }
        #jellyfin-enhanced-panel .je-panel-size-btn:hover { background: rgba(255,255,255,0.1); color: #fff; }
        #jellyfin-enhanced-panel .je-panel-size-btn[aria-pressed="true"] { background: rgba(255,255,255,0.2); color: #fff; }
        @media (forced-colors: active) { #jellyfin-enhanced-panel .je-panel-size-btn[aria-pressed="true"] { forced-color-adjust: none; background: Highlight; color: HighlightText; } }
        #jellyfin-enhanced-panel .je-panel-size-btn[hidden] { display: none; }
        #jellyfin-enhanced-panel .je-panel-size-reset { margin-left: 4px; border: 1px dashed rgba(255,255,255,0.35); }
        #jellyfin-enhanced-panel .je-panel-size-btn:focus-visible, #jellyfin-enhanced-panel .je-panel-grip:focus-visible { outline: 2px solid #fff; outline-offset: 1px; }
        #jellyfin-enhanced-panel .je-panel-edge { position: absolute; z-index: 5; touch-action: none; }
        #jellyfin-enhanced-panel .je-panel-edge--y { left: 0; right: 24px; bottom: 0; height: 5px; cursor: ns-resize; }
        #jellyfin-enhanced-panel .je-panel-grip { position: absolute; z-index: 6; right: 4px; bottom: 4px; width: 16px; height: 16px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: rgba(255,255,255,0.55); cursor: nwse-resize; touch-action: none; display: flex; }
        #jellyfin-enhanced-panel .je-panel-grip:hover, #jellyfin-enhanced-panel.je-panel-resizing .je-panel-grip { color: #fff; }
        #jellyfin-enhanced-panel :is(.je-panel-edge, .je-panel-grip)[hidden] { display: none; }
        #jellyfin-enhanced-panel.je-panel-resizing, #jellyfin-enhanced-panel.je-panel-resizing * { user-select: none; -webkit-user-select: none; }
        #jellyfin-enhanced-panel.je-panel-resizing[data-je-resize-axis="both"] * { cursor: nwse-resize !important; }
        #jellyfin-enhanced-panel.je-panel-resizing[data-je-resize-axis="y"] * { cursor: ns-resize !important; }
    `;

    /**
     * Wire the size controls of an open panel. Every listener outside the
     * panel element is dropped through ctx.onClose.
     */
    internal.wirePanelResize = function(ctx: Pick<PanelContext, 'help' | 'resetAutoCloseTimer' | 'closePanel' | 'onClose' | 'onShowAgain'>) {
        const { help } = ctx;
        const controls = queryElement(help, '.je-panel-size');
        const reset = queryElement(help, '[data-je-panel-size-reset]');
        const presetButtons = queryElements(help, '[data-je-panel-size]');
        const handles = queryElements(help, '[data-je-resize]');
        const grip = handles.find((handle) => handle.dataset.jeResize === 'both');
        JE.core.ui?.injectCss?.('je-panel-content', CONTENT_CSS);
        if (!controls && !handles.length) return;
        JE.core.ui?.injectCss?.('je-panel-resize', RESIZE_CSS);

        const desktop = window.matchMedia(DESKTOP_QUERY);
        const key = storeKey();
        let closed = false;
        let size = readSize(key);
        /** Close the old user's panel through the shared teardown. */
        const identityChanged = () => { if (!closed) ctx.closePanel(); };
        /** Reject stale input even before the session event has been delivered. */
        const sameIdentity = () => {
            if (closed) return false;
            if (storeKey() === key) return true;
            identityChanged();
            return false;
        };
        document.addEventListener('je:user-changed', identityChanged);
        let drag: Drag | null = null;

        const status = help.querySelector('#jePanelSizeStatus');
        let announcementTimer: ReturnType<typeof setTimeout> | null = null;
        let pendingAnnouncement = '';
        /** Announce the latest size, coalescing pointer updates to one per 250ms. */
        const announce = (box: Box, maximum = false, coalesce = false) => {
            pendingAnnouncement = JE.t('panel_size_status', { width: String(Math.round(box.width)), height: String(Math.round(box.height)) })
                + (maximum ? `. ${JE.t('panel_size_maximum')}` : '');
            const publish = () => {
                announcementTimer = null;
                if (status) status.textContent = pendingAnnouncement;
            };
            if (coalesce) {
                if (!announcementTimer) announcementTimer = setTimeout(publish, 250);
            } else {
                if (announcementTimer) clearTimeout(announcementTimer);
                publish();
            }
        };

        /** The panel was moved by its header (no longer centred). */
        const isMoved = () => help.style.transform === 'none';

        /** Put a panel moved by its header back inside the window gutter. */
        const keepInView = (width: number, height: number) => {
            if (!isMoved()) return;
            const rect = help.getBoundingClientRect();
            const left = Math.max(GUTTER, Math.min(rect.left, window.innerWidth - GUTTER - width));
            const top = Math.max(GUTTER, Math.min(rect.top, window.innerHeight - GUTTER - height));
            help.style.left = `${Math.round(left)}px`;
            help.style.top = `${Math.round(top)}px`;
        };

        /** Set the panel's box to a pixel size (already clamped). */
        const setBox = (box: Box) => {
            Object.assign(help.style, {
                // The measured box includes the border, so the set size must too,
                // or every stored or keyed size would drift by the border width.
                boxSizing: 'border-box',
                width: `${box.width}px`,
                height: `${box.height}px`,
                maxWidth: `calc(100vw - ${GUTTER * 2}px)`,
                maxHeight: `calc(100vh - ${GUTTER * 2}px)`
            });
            keepInView(box.width, box.height);
        };

        /** Show the current choice on the controls. */
        const syncControls = () => {
            presetButtons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.jePanelSize === size.preset)));
            if (reset) reset.hidden = size.preset !== 'custom';
        };

        /** Apply the stored choice to the current window (no write); `apply` says the size it came to as well. */
        const fit = () => {
            const wide = desktop.matches;
            // The arrows change the size there: a remote, which has nothing else to go on with, would never leave it again.
            if (grip) grip.tabIndex = JE.core.ui?.isTvLayout?.() ? -1 : 0;
            if (controls) controls.hidden = !wide;
            handles.forEach((handle) => { handle.hidden = !wide; });
            if (!wide || size.preset === 'default') {
                Object.assign(help.style, DEFAULT_STYLE);
                if (!wide) Object.assign(help.style, { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' });
                if (wide && isMoved()) {
                    const rect = help.getBoundingClientRect();
                    keepInView(rect.width, rect.height);
                }
            } else {
                setBox(resolveSize(size));
            }
            syncControls();
        };
        const apply = () => {
            fit();
            announce(help.getBoundingClientRect());
        };

        /** Choose and store a size. */
        const choose = (next: PanelSize) => {
            if (!sameIdentity()) return;
            size = next;
            writeSize(size, key);
            apply();
            ctx.resetAutoCloseTimer();
        };

        presetButtons.forEach((button) => {
            button.addEventListener('click', () => {
                const preset = button.dataset.jePanelSize;
                // Only the three named presets are offered; a foreign value is ignored.
                if (!isPreset(preset)) return;
                // A preset centres a panel moved by its header again.
                if (isMoved()) Object.assign(help.style, { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' });
                choose({ preset });
            });
        });
        reset?.addEventListener('click', () => {
            choose({ preset: 'default' });
            // The button hides itself; keep keyboard focus in the group.
            presetButtons.find((b) => b.dataset.jePanelSize === 'default')?.focus();
        });

        /** End a drag; a drag that changed the size stores it. */
        const endDrag = (save = true) => {
            if (!drag) return;
            const { moved, handle, pointerId } = drag;
            drag = null;
            try { if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId); } catch { /* already released */ }
            help.classList.remove('je-panel-resizing');
            help.removeAttribute('data-je-resize-axis');
            if (moved && save) {
                const rect = help.getBoundingClientRect();
                choose({ preset: 'custom', width: Math.round(rect.width), height: Math.round(rect.height) });
            }
        };

        handles.forEach((handle) => {
            handle.addEventListener('pointerdown', (e) => {
                if (!sameIdentity() || drag || e.button !== 0 || !desktop.matches) return;
                e.preventDefault();
                e.stopPropagation();
                const rect = help.getBoundingClientRect();
                drag = {
                    handle, pointerId: e.pointerId, axis: handle.dataset.jeResize || 'both',
                    x: e.clientX, y: e.clientY, width: rect.width, height: rect.height,
                    // A centred panel grows on both sides, so the edge follows the
                    // pointer at twice the pointer's distance.
                    centred: !isMoved(), left: rect.left, moved: false
                };
                try { handle.setPointerCapture?.(e.pointerId); } catch { /* capture is a nicety */ }
                help.classList.add('je-panel-resizing');
                help.dataset.jeResizeAxis = drag.axis;
                ctx.resetAutoCloseTimer();
            });
            handle.addEventListener('pointermove', (e) => {
                if (!sameIdentity() || !desktop.matches || !drag || e.pointerId !== drag.pointerId) return;
                const factor = drag.centred ? 2 : 1;
                let width = drag.axis === 'y' ? drag.width : drag.width + (e.clientX - drag.x) * factor;
                const height = drag.axis === 'x' ? drag.height : drag.height + (e.clientY - drag.y) * factor;
                // A moved panel is anchored top-left: its right edge stops at the gutter.
                if (!drag.centred) width = Math.min(width, window.innerWidth - GUTTER - drag.left);
                drag.moved = true;
                const box = clampSize(width, height);
                setBox(box);
                announce(box, width > box.width || height > box.height, true);
            });
            /** Only the pointer that owns the drag may finish it. */
            const endOwnedDrag = (e: PointerEvent) => { if (drag && e.pointerId === drag.pointerId) endDrag(); };
            handle.addEventListener('pointerup', endOwnedDrag);
            handle.addEventListener('pointercancel', endOwnedDrag);
            handle.addEventListener('lostpointercapture', endOwnedDrag);
        });

        // Arrow keys on the grip: Left/Right change the width, Up/Down the
        // height (Shift for bigger steps). Other keys (Escape, Tab) pass.
        grip?.addEventListener('keydown', (e) => {
            const steps = Object.prototype.hasOwnProperty.call(KEY_STEPS, e.key) ? KEY_STEPS[e.key] : undefined;
            if (!sameIdentity() || !steps || !desktop.matches || grip.tabIndex < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
            e.preventDefault();
            e.stopPropagation();
            const step = e.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
            const rect = help.getBoundingClientRect();
            const box = clampSize(rect.width + steps[0] * step, rect.height + steps[1] * step);
            choose({ preset: 'custom', width: box.width, height: box.height });
            const bounds = sizeBounds();
            announce(box, (steps[0] > 0 && box.width === bounds.maxWidth) || (steps[1] > 0 && box.height === bounds.maxHeight));
        });

        // Selecting text while the pointer is captured would highlight the page.
        const blockSelection = (e: Event) => { if (drag) e.preventDefault(); };
        document.addEventListener('selectstart', blockSelection);
        const handleWindowResize = () => { endDrag(false); if (help.isConnected) apply(); };
        window.addEventListener('resize', handleWindowResize);
        desktop.addEventListener('change', handleWindowResize);
        ctx.onClose(() => {
            closed = true;
            if (announcementTimer) clearTimeout(announcementTimer);
            document.removeEventListener('je:user-changed', identityChanged);
            document.removeEventListener('selectstart', blockSelection);
            window.removeEventListener('resize', handleWindowResize);
            desktop.removeEventListener('change', handleWindowResize);
            endDrag(false);
        });

        fit();
        // Measured once the panel has been painted: before, it would be laid out for this alone.
        const announceFirst = () => { if (!closed && !pendingAnnouncement) announce(help.getBoundingClientRect()); };
        if (typeof JE.core.dom?.afterNextPaint === 'function') JE.core.dom.afterNextPaint(announceFirst);
        else announceFirst();
        // The window may have another size now.
        ctx.onShowAgain?.(fit);
    };
}

installUiPanelResize(panelHost());
