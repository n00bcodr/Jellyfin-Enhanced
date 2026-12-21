import type { MoreInfoModalElement, MoreInfoRegistry, SeerrDetailsBridge } from '../../host-details';
import { isTvBackKey } from '../../../../core/ui/tv-back';
import { focusFirstAction } from './focus';
import { qrcode } from './qr-code';

/** A dialog drawn over the More Info modal (the TV layout's QR code). One at a time owns dismissal and focus. */
export interface ChildDialog { dismiss(focus?: HTMLElement | null): void }

let activeChild: ChildDialog | null = null;

/** Closes the open child dialog, if any. `null` leaves focus where it is (the modal is closing or being replaced). */
export function dismissChildDialog(focus?: HTMLElement | null): boolean {
    if (!activeChild) return false;
    if (focus === undefined) activeChild.dismiss();
    else activeChild.dismiss(focus);
    return true;
}

const QUIET_ZONE = 4;

/** Draws a URL as a QR code with its four-module quiet zone, sized to the screen. */
function drawCode(url: string, label: string): HTMLCanvasElement {
    const code = qrcode(0, 'M');
    code.addData(url, 'Byte');
    code.make();
    const count = code.getModuleCount();
    const limit = Math.min(446, window.innerWidth - 64, window.innerHeight * 0.62);
    const step = Math.max(1, Math.floor(limit / (count + QUIET_ZONE * 2)));
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = (count + QUIET_ZONE * 2) * step;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No 2D canvas');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#000';
    for (let y = 0; y < count; y++) {
        for (let x = 0; x < count; x++) {
            if (code.isDark(y, x)) context.fillRect((x + QUIET_ZONE) * step, (y + QUIET_ZONE) * step, step, step);
        }
    }
    canvas.setAttribute('aria-label', label);
    return canvas;
}

/**
 * On the TV layout, shows the link of a fact or rating button as a QR code to scan with a phone. The link is checked
 * again here, so a button whose target or label no longer matches a known public page opens nothing.
 */
export function showPhone(JE: SeerrDetailsBridge, internal: MoreInfoRegistry, modal: MoreInfoModalElement, tile: HTMLElement): void {
    const ui = JE.core?.ui;
    if (activeChild || internal.state.currentModal !== modal || modal._isClosing || ui?.isTvLayout?.() !== true
        || document.body.classList.contains('jellyseerr-modal-is-open')) return;
    const url = tile.dataset.qr ?? '';
    const provider = internal.phoneProvider?.(url);
    if (!provider || tile.getAttribute('aria-label') !== internal.phoneLabel?.(provider)) return;
    const t = (key: string, fallback = ''): string => JE.t?.(key) || fallback;
    const overlay = modal.querySelector<HTMLElement>('.modal-overlay');
    const panel = document.createElement('section');
    panel.className = 'je-phone';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', provider);
    const add = <K extends keyof HTMLElementTagNameMap>(tag: K, text: string): HTMLElementTagNameMap[K] => {
        const node = document.createElement(tag);
        node.textContent = text;
        panel.appendChild(node);
        return node;
    };
    add('strong', provider);
    const hint = add('div', t('tv_phone_scan'));
    try {
        panel.appendChild(drawCode(url, t('tv_phone_code').replace('{provider}', provider)));
    } catch {
        hint.textContent = t('tv_phone_unavailable');
    }
    add('small', new URL(url).hostname);
    const close = add('button', t('awards_close', 'Close'));
    close.type = 'button';
    const display = overlay?.style.display ?? '';

    const owner: ChildDialog = { dismiss };
    activeChild = owner;
    function dismiss(focus: HTMLElement | null = tile): void {
        if (activeChild !== owner) return;
        activeChild = null;
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('pagehide', leave);
        window.removeEventListener('hashchange', leave);
        panel.remove();
        if (overlay) overlay.style.display = display;
        if (focus?.isConnected) focus.focus({ preventScroll: true });
        else if (focus) focusFirstAction(modal);
    }
    function leave(): void {
        dismiss(null);
    }
    // Capture on window: the dialog owns every key while it is open, so the modal and the page never see one.
    function onKey(event: KeyboardEvent): void {
        event.stopImmediatePropagation();
        event.preventDefault();
        if (isTvBackKey(event)) {
            ui?.swallowTvBack?.();
            dismiss();
        } else if (!event.repeat && (event.key === 'Enter' || event.key === ' ' || event.keyCode === 13)) {
            dismiss();
        }
    }
    close.addEventListener('click', () => dismiss());
    if (overlay) overlay.style.display = 'none';
    modal.appendChild(panel);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pagehide', leave);
    window.addEventListener('hashchange', leave);
    close.focus();
}
