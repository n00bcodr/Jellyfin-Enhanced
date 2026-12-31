import type { MoreInfoModalElement, MoreInfoRegistry, SeerrDetailsBridge } from '../../host-details';
import { canOpenChildDialog, isActivateKey, openChildDialog } from './child-dialog';
import { qrcode } from './qr-code';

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
    if (!canOpenChildDialog(JE, internal, modal)) return;
    const url = tile.dataset.qr ?? '';
    const provider = internal.phoneProvider?.(url);
    if (!provider || tile.getAttribute('aria-label') !== internal.phoneLabel?.(provider)) return;
    const t = (key: string, fallback = ''): string => JE.t?.(key) || fallback;
    const panel = document.createElement('section');
    panel.className = 'je-phone';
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
    const dialog = openChildDialog(JE, {
        modal, panel, opener: tile,
        onKey(event) {
            event.preventDefault();
            if (!event.repeat && isActivateKey(event)) dialog.dismiss();
        },
    });
    close.addEventListener('click', () => dialog.dismiss());
    close.focus();
}
