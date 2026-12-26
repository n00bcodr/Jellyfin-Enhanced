// /js/jellyseerr/moreinfo/more-info-entry.js
// What every Seerr page needs of More Info before the modal's own modules have loaded. The modal (badges, render,
// actions-tv, actions, init) is a component group of its own, seerr-more-info: a details, search or list page draws
// without it, and it loads in idle time once the page has settled, so it is there for a click.
//
// Publishes JE.jellyseerrMoreInfo { open, checkForUnrequestedSeasons } until init-entry.ts replaces open and adds
// close. Cards decide at draw time from it whether a poster opens the modal, and the Series page's Request More button
// (item-details-entry.ts) uses the check of seasons-entry.ts, which loads with this module.
import { bridge, moreInfoRegistry, type MoreInfoFacade } from '../../host-details';

const GROUP = 'seerr-more-info';
const IDLE_TIMEOUT_MS = 2000;

(function () {
    'use strict';
    const JE = bridge();
    JE.jellyseerrMoreInfo ??= {};
    const moreInfo: MoreInfoFacade = JE.jellyseerrMoreInfo;
    const { checkForUnrequestedSeasons } = moreInfoRegistry(JE);
    if (checkForUnrequestedSeasons) moreInfo.checkForUnrequestedSeasons = checkForUnrequestedSeasons;

    // Counts the calls, view changes and user switches: a call made before the modal's modules arrived goes ahead only
    // while it is the latest of them. The real open() and close() keep the same rule once they are there.
    let latest = 0;

    /** The modal's own open(), once init-entry.ts has put it in place. */
    const realOpen = (): MoreInfoFacade['open'] =>
        moreInfo.open === open || moreInfo.open?.jeLazyGroup ? undefined : moreInfo.open;

    /** Loads the modal and then opens it, unless another call, a view change or a user switch came first. */
    async function open(...title: Parameters<NonNullable<MoreInfoFacade['open']>>): Promise<void> {
        const own = ++latest;
        await JE.loader?.ensure([GROUP]);
        if (own !== latest) return;
        const real = realOpen();
        if (real) return real.call(moreInfo, ...title);
        console.error(`🪼 Jellyfin Enhanced: 'jellyseerrMoreInfo.open' is not available (component group '${GROUP}' did not load).`);
        JE.toast?.(JE.t?.('page_load_failed') ?? '', undefined, { failed: true });
    }

    // The loader's own stand-in, there while the seerr group had not loaded, gives way; the real open() never does.
    if (!realOpen()) moreInfo.open = open;
    const drop = (): void => { latest++; };
    const waiting = new AbortController();
    document.addEventListener('viewshow', drop, { signal: waiting.signal });
    JE.session?.onUserChange?.('jellyseerr-more-info-pending', drop);

    /** A prefetch runs beside the loader's queue: a page the viewer goes to meanwhile does not wait for it. */
    async function prefetchWhenIdle(): Promise<void> {
        const { loader } = JE;
        if (!loader) return;
        await loader.settled();
        await new Promise<void>(resolve => {
            if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: IDLE_TIMEOUT_MS });
            else setTimeout(resolve, 0);
        });
        await loader.ensure([GROUP], { pace: 'boot', prefetch: true });
        if (realOpen()) waiting.abort();
    }
    void prefetchWhenIdle();
})();
