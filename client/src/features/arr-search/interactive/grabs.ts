import { setIdle } from '../../shared/idle-control';
import { LOG, type ArrSearchHost } from '../host';
import type { ArrSearchRuntime } from '../runtime';
import type { ArrRelease, DialogAction, DialogHandle } from '../types';
import { releaseTitle } from './release-details';

/** One answer of an instance's indexers. A new load makes a new listing, so a late result lands on the one it is about. */
export interface Listing {
    readonly instance: string;
    readonly releases: readonly ArrRelease[];
    readonly truncated: boolean;
    /** The server no longer knows the listing's keys. */
    expired: boolean;
    /** Every release that was grabbed or may have been. */
    readonly grabs: Map<string, 'pending' | 'done' | 'unknown'>;
}
export interface GrabOptions {
    itemId: string;
    /** The listing on screen, or null while one loads. */
    current(): Listing | null;
    searchAgain(): void;
}

/** The Grab buttons of a listing, and what their presses came to. */
export function createGrabs(JE: ArrSearchHost, runtime: ArrSearchRuntime, handle: DialogHandle, options: GrabOptions) {
    let buttons = new Map<HTMLButtonElement, { release: ArrRelease; listing: Listing }>();

    /** A release that was grabbed, or may have been, keeps its button off: a second press could download it twice. */
    function paint(button: HTMLButtonElement, release: ArrRelease, listing: Listing): void {
        const state = listing.grabs.get(release.key);
        for (const [name, on] of [['je-as-pending', 'pending'], ['je-as-grabbed', 'done'], ['je-as-unknown', 'unknown']] as const) button.classList.toggle(name, state === on);
        button.disabled = !release.key;
        setIdle(button, state !== undefined || listing.expired);
        if (state === 'pending') button.setAttribute('aria-busy', 'true'); else button.removeAttribute('aria-busy');
        const icon = button.querySelector('.material-icons');
        if (icon) icon.textContent = state === 'pending' ? 'hourglass_empty' : state === 'done' ? 'check' : state === 'unknown' ? 'help_outline' : 'download';
        button.title = state === 'done' ? JE.t('arr_search_grabbed')
            : state === 'unknown' ? JE.t('arr_search_grab_unknown')
                : listing.expired ? JE.t('arr_search_grab_expired') : JE.t('arr_search_grab');
    }
    function repaint(): void {
        for (const [button, { release, listing }] of buttons) paint(button, release, listing);
    }
    const viewDownloads = (): DialogAction | null => (runtime.downloadsAvailable()
        ? { label: JE.t('arr_search_view_downloads'), icon: 'download', className: 'je-as-to-downloads', onClick: () => { void runtime.openDownloads(handle); } } : null);
    /** A result about a listing that is no longer shown names its instance, so it is not read as news about this one. */
    const scoped = (listing: Listing, text: string): string => (listing === options.current() ? text
        : JE.t('arr_search_result_on', { instance: listing.instance, message: text }));

    async function grab(release: ArrRelease, listing: Listing): Promise<void> {
        const { key } = release;
        if (!handle.isActive() || listing !== options.current() || !key || listing.expired || listing.grabs.has(key)) return;
        listing.grabs.set(key, 'pending');
        repaint();
        try {
            await runtime.grab(options.itemId, key);
            listing.grabs.set(key, 'done');
            repaint();
            const text = runtime.downloadsAvailable() ? JE.t('arr_search_grab_sent_downloads') : JE.t('arr_search_grab_sent');
            runtime.report(handle, scoped(listing, text), 'success', { action: viewDownloads() });
        } catch (error) {
            const failure = runtime.describeWriteError(error);
            if (failure.unknown) listing.grabs.set(key, 'unknown'); else listing.grabs.delete(key);
            if (failure.expired) listing.expired = true;
            repaint();
            console.warn(LOG, 'grab failed:', failure.unknown ? 'outcome unknown' : runtime.failureKind(error));
            // Searching again is offered for the listing on screen only: it would sweep the indexers of the instance shown now.
            const again = failure.expired && listing === options.current()
                ? { label: JE.t('arr_search_search_again'), icon: 'refresh', onClick: () => { if (listing === options.current()) options.searchAgain(); } } : null;
            runtime.report(handle, scoped(listing, failure.text), failure.tone, { action: failure.unknown ? viewDownloads() : again });
        }
    }
    return {
        /** A new list is drawn: its buttons are the only ones left to repaint. */
        clear(): void { buttons = new Map(); },
        button(release: ArrRelease, listing: Listing): HTMLButtonElement {
            const button = runtime.button({
                text: '', icon: 'download', className: 'je-as-grab', ariaLabel: JE.t('arr_search_grab_release', { title: releaseTitle(release) }),
                onClick: () => { void grab(release, listing); },
            });
            paint(button, release, listing);
            buttons.set(button, { release, listing });
            return button;
        },
    };
}
