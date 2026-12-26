import { errorStateHtml } from '../../shared/page-chrome';
import { errorStatus } from '../../shared/seerr-failure';

/** What the Leaving soon page shows when nothing could be read: why, with a way to try again. */
export function unreadPage(t: (key: string) => string, again: (host: HTMLElement) => void) {
    let shown: { element: Element | null; why: string } | null = null;
    /** "Try again" went away with the focus on it. */
    let focusWaits = false;
    /** What is drawn next takes that focus, so a remote goes on from there. */
    function keepFocus(give: () => void): void {
        if (focusWaits && document.activeElement === document.body) give();
        focusWaits = false;
    }
    return {
        keepFocus,
        draw(host: HTMLElement, error: unknown): void {
            const why = t(errorStatus(error) === 401 ? 'error_signed_out' : 'leavingsoon_unavailable');
            // The same is not drawn, and read out, again.
            if (host.firstElementChild && host.firstElementChild === shown?.element && shown.why === why) return;
            host.innerHTML = errorStateHtml(why);
            const element = host.firstElementChild, row = document.createElement('div'), retry = document.createElement('button');
            retry.type = 'button';
            retry.textContent = t('discovery_retry');
            retry.addEventListener('click', () => {
                focusWaits = document.activeElement === retry;
                again(host);
            });
            row.append(retry);
            element?.append(row);
            shown = { element, why };
            keepFocus(() => { retry.focus(); });
        },
    };
}
