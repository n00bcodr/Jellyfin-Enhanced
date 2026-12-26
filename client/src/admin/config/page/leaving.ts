import { hostDashboard } from '../../../host/admin-config-host';
import { dialogList } from '../domain/dialog-list';
import type { PageModules } from './modules';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type LeavingDeps = Pick<PageModules, 'context' | 'autosave' | 'settingLabels'>;

/** By then the next page is shown, unless it is this one again. */
const ELSEWHERE_AFTER_MS = 300;

/** The page of Jellyfin an address shows: its path, and the name of a plugin's page. */
function placeOf(hash: string): string {
    const [path = '', query] = hash.split('?');
    return `${path}?${new URLSearchParams(query).get('name') ?? ''}`;
}

/** Where a link leads when that is another page of Jellyfin; null for any other link. */
function leavesTo(link: HTMLAnchorElement): string | null {
    if ((link.target && link.target !== '_self') || link.origin !== location.origin || link.pathname !== location.pathname) return null;
    return link.hash.startsWith('#/') && placeOf(link.hash) !== placeOf(location.hash) ? link.hash : null;
}

/**
 * Going to another page of Jellyfin does not unload the document, so the browser asks nothing. A link is asked about
 * here. A button or Back cannot be: then what waits for Apply is kept, and the administrator is told so.
 */
export function createLeaving(m: LeavingDeps) {
    const { JEAdmin, lifecycle, page } = m.context;

    let asking = false;
    let following = false;

    async function ask(link: HTMLAnchorElement, hash: string, waiting: readonly string[]): Promise<void> {
        const lost = waiting.length ? 'Not applied yet:\n\n' + dialogList(m.settingLabels.labelsOf(waiting)) : '';
        const question = [m.autosave.problem, lost, 'Leaving discards this.'].filter(Boolean).join('\n\n');
        asking = true;
        try {
            if (!await JEAdmin.confirm(question, `Leave without ${waiting.length ? 'applying' : 'saving'}?`, true, { yes: 'Leave', no: 'Stay' })) return;
            m.autosave.abandon();
            following = true;
            // Jellyfin may have drawn its menu again while the question was open.
            if (link.isConnected) link.click();
            else location.hash = hash;
        } finally {
            asking = false;
            following = false;
        }
    }

    function onClick(event: MouseEvent): void {
        const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
        if (!(link instanceof HTMLAnchorElement) || following || !m.autosave.ready) return;
        if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const hash = page.classList.contains('hide') ? null : leavesTo(link);
        if (hash === null) return;
        const waiting = m.autosave.unapplied();
        if (!asking && !waiting.length && !m.autosave.problem) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!asking) void ask(link, hash, waiting);
    }

    function remind(): void {
        if (!m.autosave.held.length || document.querySelector('[data-je-config-page]:not(.hide)')) return;
        hostDashboard().alert?.('Jellyfin Enhanced: your changes are not applied yet. Open its settings again to apply or discard them.');
    }

    /** Runs this module's start-up work, in the page's original order. */
    function wire(): void {
        const { signal } = lifecycle;
        // Before Jellyfin's own listeners, which go to the page at once.
        JEAdmin.onDocument('click', onClick, signal, true);
        page.addEventListener('viewbeforehide', () => {
            m.autosave.leave();
            lifecycle.timeout(remind, ELSEWHERE_AFTER_MS);
        }, { signal });
    }

    return { wire };
}
