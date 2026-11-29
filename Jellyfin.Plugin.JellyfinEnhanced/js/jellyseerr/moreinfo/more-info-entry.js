// /js/jellyseerr/moreinfo/more-info-entry.js
// The More Info parts every Seerr page needs before the modal's own modules have
// loaded. The modal (more-info-modal-badges/-render/-actions-tv/-actions/-init)
// is its own component group, 'seerr-more-info': a details, search or list page
// draws without it, and it loads in idle time once the page has settled, so it is
// there for a click as it was when it loaded with the rest of Seerr. That load is
// a prefetch (plugin.js ensureGroups): groups a later page asks for do not wait
// for it.
//
// - JE.jellyseerrMoreInfo exists from here on, so code that decides at draw time
//   whether a poster opens the modal (ui-cards.js) decides as before.
// - checkForUnrequestedSeasons (more-info-modal-seasons.js, which loads with this
//   module) is published here for the Series page's Request More button
//   (item-details.js); more-info-modal-init.js publishes the same function again.
// - open() until the modal's modules arrive: it loads them and then makes the
//   call. Like the real open(), the latest call wins, and a view change or a user
//   switch in between drops it (the real one's close() does that from then on).
//   This holds once seerr has loaded; a call made before that (Home Screen
//   Sections, Hidden Content) goes through the loader's stand-in, which loads
//   both groups and makes the call, as it did when the modal was part of seerr.
//
// Public surface: JE.jellyseerrMoreInfo { open, checkForUnrequestedSeasons } until
// more-info-modal-init.js replaces open and adds close.
(function(JE) {
    'use strict';

    const GROUP = 'seerr-more-info';
    JE.jellyseerrMoreInfo = JE.jellyseerrMoreInfo || {};
    const moreInfo = JE.jellyseerrMoreInfo;
    const internal = JE.internals && JE.internals.moreInfoModal;

    if (internal && typeof internal.checkForUnrequestedSeasons === 'function') {
        moreInfo.checkForUnrequestedSeasons = internal.checkForUnrequestedSeasons;
    }

    // Bumped by every call, view change and user switch: a call made before the
    // modal's modules arrived goes ahead only while it is still the latest thing
    // that happened.
    let pending = 0;

    /**
     * Loads the modal's modules (the 'seerr-more-info' group) and then opens the
     * modal, unless another call, a view change or a user switch came first.
     * @param {number} tmdbId - The TMDB ID
     * @param {string} mediaType - 'movie' or 'tv'
     * @returns {Promise<any>} What the real open() returns, or undefined when dropped.
     */
    function open(tmdbId, mediaType) {
        const generation = ++pending;
        const loading = JE.loader && typeof JE.loader.ensure === 'function' ? JE.loader.ensure([GROUP]) : Promise.resolve();
        return loading.then(() => {
            if (generation !== pending) return undefined;
            const real = moreInfo.open;
            if (typeof real === 'function' && real !== open && !real.jeLazyGroup) return real.call(moreInfo, tmdbId, mediaType);
            console.error(`🪼 Jellyfin Enhanced: 'jellyseerrMoreInfo.open' is not available (component group '${GROUP}' did not load).`);
            return undefined;
        });
    }

    // The loader's own stand-in (installed while the seerr group was not loaded)
    // gives way; the real open() is never replaced.
    if (typeof moreInfo.open !== 'function' || moreInfo.open.jeLazyGroup) moreInfo.open = open;

    document.addEventListener('viewshow', () => { pending++; });
    JE.session?.onUserChange?.('jellyseerr-more-info-pending', () => { pending++; });

    // Once the page's groups have settled, load the modal in idle time, so it is
    // ready for the first click as it always was. As a prefetch it runs beside the
    // loader's queue: a page the viewer goes to meanwhile does not wait for it, and
    // a click that comes first makes its modules run without idle-time waits.
    if (JE.loader && typeof JE.loader.settled === 'function') {
        JE.loader.settled().then(() => new Promise((resolve) => {
            if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 2000 });
            else setTimeout(resolve, 0);
        })).then(() => JE.loader.ensure([GROUP], { pace: 'boot', prefetch: true }));
    }

})(window.JellyfinEnhanced);
