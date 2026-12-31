import { settingsSaves } from '../../host/admin-config-host';

/** A copy of this page, holding its content aside while another copy is the live one. */
export type PageCopy = HTMLElement & { jeParked?: DocumentFragment | null };

/** Sent to a copy of the page just before its content is set aside: its controls can still be read. */
export const PAGE_PARKING = 'je-page-parking';

/** Sent to a copy of the page when its content is set aside, so it can stop: ids now name another copy's controls. */
export const PAGE_PARKED = 'je-page-parked';

/** How long a copy waits for what another one is still saving; a server that does not answer must not keep it empty. */
const SAVING_LIMIT_MS = 5000;

/** A copy that is set aside or left saves what was changed on it last: settings read before that has ended lack it. */
export function savingLast(saving: Promise<void>): void {
    const saves = settingsSaves();
    saves.add(saving);
    void saving.finally(() => saves.delete(saving));
}

/** Whether a copy of the page is saving what was changed on it just before it was set aside or left. */
export const isCopySaving = (): boolean => settingsSaves().size > 0;

/**
 * Wait for what other copies are still saving, so that the settings read next include it. Null when there is nothing.
 * @param late Called when they finish only after the limit: what was read by then may be out of date.
 */
export function copiesSaving(late: () => void): Promise<void> | null {
    const saving = [...settingsSaves()];
    if (!saving.length) return null;
    return new Promise(resolve => {
        let waiting = true;
        const timer = window.setTimeout(() => {
            waiting = false;
            resolve();
        }, SAVING_LIMIT_MS);
        void Promise.all(saving).finally(() => {
            window.clearTimeout(timer);
            if (waiting) resolve();
            else late();
        });
    });
}
