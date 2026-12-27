/** `lastPath`: the address it stands at, as it knows it. */
interface Router { show?(path: string): unknown; showItem?(id: string): unknown; lastPath?: string }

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
 * The same for a title whose id alone is known: Jellyfin's router asks for it first and opens the page of its kind. When it
 * still stands at this title though the address is one of JE's pages, it is sent there with `#!`, as above.
 */
export function openItem(id: string): void {
    const host: Window & { Emby?: { Page?: Router } } = window, router = host.Emby?.Page, at = router?.lastPath ?? '';
    const still = at.startsWith('/details?') && new URLSearchParams(at.slice(9)).get('id') === id && at !== window.location.hash.slice(1);
    if (still) window.location.hash = `#!${at}`;
    else void router?.showItem?.(id);
}

/** Where the last press on one of the buttons below was. */
let pressed: EventTarget | null = null;

/**
 * A press on a link button of Jellyfin's (`emby-linkbutton`) to a title, `href` written with `#!`, for a listener that hears it before
 * the button. The button asks the router: only where that still stands at this very title is the address changed in its place, as
 * above. Any other press goes on, to the button and to what closes at a press beside it.
 */
export function followTitleButton(event: Event, href: string): void {
    const host: Window & { Emby?: { Page?: Router } } = window;
    // On a slow device the second click of a double click is here before the router has gone on.
    const second = event instanceof MouseEvent && event.detail > 1 && pressed === event.currentTarget;
    pressed = event.currentTarget;
    if (!second && host.Emby?.Page?.lastPath !== href.slice(2)) return;
    event.preventDefault();
    event.stopImmediatePropagation(); // (Chromium before 89 runs all listeners of the pressed element in the order they were added.)
    // The second click of a double click: the router stands there since the first.
    if (event instanceof MouseEvent && event.detail > 1) return;
    window.location.hash = href;
}

/**
 * A press on a plain link to a title, which the browser would follow by changing the address. (Not on one that is written with
 * `#!`, as in More Info: Jellyfin sends that on to the address without it, which opens the page anew. A link button of Jellyfin's
 * asks its router instead, whatever its address: see followTitleButton.)
 * Every part that draws such links listens on the document while it is there. The first of them takes the press.
 */
export function followTitleLink(event: Event): void {
    if (event.defaultPrevented || !(event instanceof MouseEvent) || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[href^="#/details?"]');
    if (!link || link.target || link.hash === window.location.hash) return;
    event.preventDefault();
    openTitle(link.hash);
}
