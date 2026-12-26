/** `lastPath`: the address it stands at, as it knows it. */
interface Router { show?(path: string): unknown; lastPath?: string }

/**
 * Opens a title's page the way Jellyfin's own cards do. An address that changes by itself is Back to Jellyfin: it shows the
 * page as it was left, and its buttons say what was true then ("Mark played" for a film that was marked just before leaving).
 */
export function openTitle(hash: string): void {
    const host: Window & { Emby?: { Page?: Router } } = window, router = host.Emby?.Page;
    // JE's pages at their own addresses are unknown to it: over one of them it can stand at this very title still (opened from
    // there and left again in Firefox, or the page was opened over it) and would load nothing. An address with `#!` it does.
    if (router?.show && router.lastPath !== hash.slice(1)) void router.show(hash);
    else window.location.hash = router?.show ? hash.replace('#/', '#!/') : hash;
}

/**
 * A press on a plain link to a title, which the browser would follow by changing the address. (Not on one that is written with
 * `#!`, as in More Info: Jellyfin sends that on to the address without it, which opens the page anew.)
 * Every part that draws such links listens on the document while it is there. The first of them takes the press.
 */
export function followTitleLink(event: Event): void {
    if (event.defaultPrevented || !(event instanceof MouseEvent) || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[href^="#/details?"]');
    if (!link || link.target || link.hash === window.location.hash) return;
    event.preventDefault();
    openTitle(link.hash);
}
