/** Jellyfin's own dialogs for the reviews. */
import { dashboard } from './host';

/** Jellyfin's confirm dialog, else window.confirm with the title prepended. */
export function jeConfirm(logPrefix: string, message: string, title: string): Promise<boolean> {
    return new Promise(resolve => {
        const host = dashboard();
        if (host && typeof host.confirm === 'function') {
            try {
                host.confirm(message, title, resolve);
                return;
            } catch (err) {
                console.warn(`${logPrefix} Dashboard.confirm threw, falling back:`, err);
            }
        }
        resolve(window.confirm(title ? `${title}\n\n${message}` : message));
    });
}
/** The same for a message. `closed`: when it has been read. */
export function jeAlert(logPrefix: string, message: string, title: string, closed: () => void): void {
    const host = dashboard();
    if (host && typeof host.alert === 'function') {
        try {
            host.alert({ title: title || '', message: message || '', callback: closed });
            return;
        } catch (err) {
            console.warn(`${logPrefix} Dashboard.alert threw, falling back:`, err);
        }
    }
    window.alert(title ? `${title}\n\n${message}` : message);
    closed();
}
