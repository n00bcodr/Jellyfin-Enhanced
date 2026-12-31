import type { LiveChange, Undo } from '../../core/live';
import { createCustomElement } from './dom';

// JE's pages with an address of their own (Requests, Calendar, Hidden Content, Recommendations, Bookmarks): behind a link
// in the sidebar while they are neither a Home tab nor one of the Plugin Pages plugin. The page's modules load when it is
// opened; its small entry module has the link and takes the address over from Jellyfin's router, before and after that.

/** What an entry uses of the component loader (`JE.loader`, client/src/bootstrap/loader/page-opener.ts). */
export interface PageLoader {
    state(): Record<string, string>;
    openPage(id: string, resolveShow: () => (() => unknown) | null | undefined): Promise<boolean | null>;
    prefetch(id: string): void;
}
/** What opening a page takes of JE. */
export interface PageOpeningHost {
    t?(key: string): string;
    toast?(message: string, duration?: number, options?: { failed?: boolean }): unknown;
    loader?: Partial<Pick<PageLoader, 'openPage'>>;
}
export interface StandaloneHost extends PageOpeningHost {
    loader?: PageLoader;
    helpers?: {
        onSidebarRebuilt?(id: string, selector: string, inject: () => void): unknown;
        onBodyMutation?(id: string, callback: () => void, options?: { outsideCards?: boolean }): { unsubscribe(): void } | void;
    };
}

export interface StandalonePage {
    /** The page's component group (js/component-groups.json). */
    readonly group: string;
    /** The id its sidebar watcher registers under. */
    readonly watcher: string;
    readonly logPrefix: string;
    readonly link: {
        readonly className: string;
        readonly icon: string;
        /** The link's label, in the user's language. */
        title(): string;
        /** Classes of the links it goes after, the first one present; at the end when none is. */
        readonly after?: readonly string[];
    };
    /** The page's item in the Plugin Pages menu, named after the plugin's namespace: "CalendarPage". */
    readonly pluginPage: string;
    /** Whether the page is on. All of these are asked again each time: an open page follows the settings. */
    enabled(): boolean;
    /** Whether the page is a Home tab, JE's own or the Custom Tabs plugin's. */
    tabbed(): boolean;
    /** Whether the settings give the page to Plugin Pages. It is there once that plugin lists it (onPluginPages). */
    forPluginPages(): boolean;
    /** Whether the page's address opens it also while it is a tab. */
    readonly opensBesideTab?: boolean;
    /** Whether an address is the page's own. */
    ownsAddress(hash: string, path: string): boolean;
    /** Which address changes the entry answers itself; omitted: none (the loader's address rule opens the page). */
    intercepts?(hash: string, path: string): boolean;
}

/** Where a page notes the view behind it, and that view's name for `LibraryMenu.setTitle` (`null`: default logo). */
const BEHIND = Symbol.for('jellyfin-enhanced.view-behind');
const TITLE = Symbol.for('jellyfin-enhanced.view-title');
interface LibraryMenuHost { LibraryMenu?: { setTitle(title: string | null): void } }
type Covering<T extends Element> = Element & { [BEHIND]?: T; [TITLE]?: string | null };

const pageHeading = (): HTMLElement | null => document.querySelector<HTMLElement>('.headerLeft .pageTitle');

/** Whether `name` still stands on the browser's tab and in the header (not replaced by another page). */
const showsTitle = (name: string | null | undefined, heading: Element | null = pageHeading()): boolean =>
    !!name && document.title === name && (!heading || heading.textContent === name);

/** Jellyfin's "Page not found": the view of its router at an address it does not know, for as long as the address is one of those. */
const NOT_FOUND = 'fallbackPage';
/** The views on the screen. (The Display settings of the modern layout are Jellyfin's one view without the class.) */
const SHOWN = '.mainAnimatedPage:not(.hide), #displayPreferencesPage:not(.hide)';

/**
 * The view on the screen that a page of JE's covers as it opens, or that shows already as it closes: Jellyfin's or another page
 * of JE's, but none of `own`, by id.
 */
export function shownView(...own: readonly string[]): HTMLElement | null {
    return [...document.querySelectorAll<HTMLElement>(SHOWN)].find(view => !own.includes(view.id)) ?? null;
}

/**
 * What a page that opens over `covered` gives back when it closes: that view, or, when it is another of JE's pages,
 * Jellyfin's view behind it. A JE page that has been left is not to come back: Jellyfin does not know it, so nothing
 * would take it off the screen again. Also notes the Jellyfin view's current header name (`null` for the default logo).
 *
 * Jellyfin can have two views on the screen: one it was still bringing when the address changed comes beside that of the new
 * address. Both go. While its "Page not found" is there, that is its view of this address, and the other one is not given back.
 */
export function viewBehind<T extends Element>(page: Element, covered: T): T {
    for (const view of document.querySelectorAll(SHOWN)) if (view !== page && view !== covered) view.classList.add('hide');
    const behind = document.querySelector<T>(`#${NOT_FOUND}`) ?? (covered as Covering<T>)[BEHIND] ?? covered;
    if (behind === covered) {
        const heading = pageHeading();
        (behind as Covering<T>)[TITLE] = heading?.classList.contains('pageTitleWithLogo') ? null : heading?.textContent ?? '';
    }
    return (page as Covering<T>)[BEHIND] = behind;
}

/**
 * Shows the Jellyfin view behind a closing JE page again and restores its header and browser tab name via `LibraryMenu.setTitle`
 * (no `pageshow`, which makes Jellyfin and plugin pages fetch their data again and still leaves views without `data-title`
 * such as Home carrying JE's name), provided the closing page's own name still stands there.
 */
export function restoreView(previous: Element, closing: Element | null, detail?: Record<string, unknown>): void {
    previous.classList.remove('hide');
    const saved = previous.id === NOT_FOUND ? previous.getAttribute('data-title') : (previous as Covering<Element>)[TITLE];
    if (saved !== undefined && showsTitle(closing?.getAttribute('data-title'))) {
        (window as Window & LibraryMenuHost).LibraryMenu?.setTitle(saved);
    }
    previous.dispatchEvent(new CustomEvent('viewshow', { bubbles: true, detail: { type: 'interior', isRestored: true, ...detail } }));
}

/** Plugin Pages' script, which draws its links: a classic script's `const`, so it is no property of window. */
declare const PluginPages: unknown;
const DRAWER = '.mainDrawer-scrollContainer';
const pluginPageLink = (page: string): string => `a[is="emby-linkbutton"][data-itemid="Jellyfin.Plugin.JellyfinEnhanced.${page}"]`;

/** The link Plugin Pages has put in the drawer for a page ("CalendarPage"), as the drawer is now. */
export const findPluginPageLink = (pluginPage: string): HTMLElement | null =>
    document.querySelector(DRAWER)?.querySelector<HTMLElement>(pluginPageLink(pluginPage)) ?? null;

function buildLink(page: StandalonePage, open: () => void): HTMLAnchorElement {
    const item = createCustomElement('a', 'emby-linkbutton');
    item.classList.add('navMenuOption', 'lnkMediaFolder', 'emby-button', page.link.className);
    item.href = '#';
    const icon = document.createElement('span');
    icon.className = 'navMenuOptionIcon material-icons';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = page.link.icon;
    const label = document.createElement('span');
    label.className = 'sectionName navMenuOptionText';
    label.textContent = page.link.title();
    item.append(icon, label);
    item.addEventListener('click', event => {
        event.preventDefault();
        open();
    });
    return item;
}

/**
 * A page's name in another language: on its element, where Jellyfin reads the title of a page it shows, and in the header
 * and the browser's tab if it stands there now.
 */
export function retitle(view: Element | null, title: string): void {
    const before = view?.getAttribute('data-title');
    if (!view || !before || before === title) return;
    view.setAttribute('data-title', title);
    const heading = pageHeading();
    if (!showsTitle(before, heading)) return;
    document.title = title;
    if (heading) heading.textContent = title;
}

/** Whether Plugin Pages has a link for the page in either layout's menu: the drawer, or the menu of the user's picture. */
const listed = (page: StandalonePage): boolean => page.forPluginPages()
    && (!!findPluginPageLink(page.pluginPage) || !!document.querySelector(`a[data-plugin-pages][href$="/JellyfinEnhanced/${page.pluginPage}" i]`));

/** Whether Plugin Pages shows the page: the settings say so and the plugin has its link in the drawer. */
export const onPluginPages = (page: StandalonePage): boolean => page.forPluginPages() && !!findPluginPageLink(page.pluginPage);

/** Whether the page is on and has its own address. */
const hasAddress = (page: StandalonePage): boolean => page.enabled() && (page.opensBesideTab === true || !page.tabbed());
/** Whether the page opens at its own address now. */
export const opensAtAddress = (page: StandalonePage): boolean => hasAddress(page) && !onPluginPages(page);

/**
 * Shows one of these pages, loading it first if it has not loaded. A load that brought nothing is said, not left silent: here,
 * unless the page's own address says it already (client/src/bootstrap/loader/page-wait.ts). At another page's address that
 * sentence is about the other one. `resolveShow` returns the page's own show function once its modules have run; `at`: whether
 * an address is the page's own, for a caller that may be there.
 */
export async function openPage(JE: PageOpeningHost, group: string, resolveShow: () => (() => unknown) | null | undefined,
    at: (url: { hash: string; pathname: string }) => boolean = () => false): Promise<void> {
    const shown = await JE.loader?.openPage?.(group, resolveShow);
    const { hash, pathname } = window.location; // ownsAddress knows some pages without a query only
    if (shown === false && !resolveShow() && !(at({ hash: hash.replace(/\?.*/, ''), pathname }) && document.querySelector('.je-page-wait'))) JE.toast?.(JE.t?.('page_load_failed') ?? '', undefined, { failed: true });
}

/**
 * The page's sidebar link and its address, for as long as the page is on: what its entry module declares as a live feature
 * (with the settings that decide it, `config`). `resolveShow` returns the page's own show function once its modules have
 * run; until then the link and the address load them first.
 */
export function createPageEntry(JE: StandaloneHost, page: StandalonePage, resolveShow: () => (() => unknown) | null | undefined) {
    const at = (url: { hash: string; pathname: string }): boolean => page.ownsAddress(url.hash, url.pathname);

    const open = (): void => { void openPage(JE, page.group, resolveShow, at); };
    /**
     * Hash and popstate changes to the page's address. Jellyfin's router was there first and hears them too: its own Back (the
     * header's arrow, a remote's) ends with that step, and all it is asked for next waits for it. So not in the capture phase,
     * which Firefox and Safari call before it. Nobody who came later hears them, so a step in the history is told as
     * 'je:popstate', and as 'je:hashchange' when it came from another page: Back closes a window over the page, and passes over
     * the step that one has left.
     */
    function interceptNavigation(event: Event): void {
        const url = event instanceof HashChangeEvent && event.newURL ? new URL(event.newURL) : window.location;
        if (!page.intercepts?.(url.hash, url.pathname) || !opensAtAddress(page)) return;
        event.stopImmediatePropagation();
        event.preventDefault();
        window.dispatchEvent(event instanceof PopStateEvent ? new PopStateEvent('je:popstate', { state: event.state }) : new Event('je:hashchange'));
        open();
    }
    const ownLink = (): Element | null => document.querySelector(`.${page.link.className}`);
    const ownView = (): Element | null => [...document.querySelectorAll('.page[data-url][data-title]')].find(view => page.ownsAddress(view.getAttribute('data-url') ?? '', '')) ?? null;
    function placeLink(): void {
        if (!page.enabled() || page.tabbed() || listed(page)) { ownLink()?.remove(); return; }
        if (ownLink()) return;
        const section = document.querySelector('.jellyfinEnhancedSection');
        if (!section) return; // The sidebar watcher waits for it.
        const item = buildLink(page, open);
        const approach = (): void => { JE.loader?.prefetch(page.group); };
        item.addEventListener('pointerenter', approach);
        item.addEventListener('focus', approach);
        const previous = (page.link.after ?? []).map(name => section.querySelector(`.${name}`)).find(Boolean);
        section.insertBefore(item, previous?.nextSibling ?? null);
    }
    /** Whoever has the page open when it is switched off, or becomes a tab, is taken to Home. */
    const leave = (): void => { if (at(window.location)) window.location.hash = '#/home'; };

    return {
        words: true,
        enabled: () => hasAddress(page),
        start(undo: Undo): (change: LiveChange) => void {
            undo(leave);
            undo(() => { ownLink()?.remove(); });
            if (page.intercepts) for (const type of ['hashchange', 'popstate']) {
                window.addEventListener(type, interceptNavigation);
                undo(() => { window.removeEventListener(type, interceptNavigation); });
            }
            /** Plugin Pages draws its links later than this: ours goes when the page's is there. */
            let arrival: { unsubscribe(): void } | void;
            const awaitPluginPages = (): void => {
                arrival?.unsubscribe();
                arrival = page.forPluginPages() && typeof PluginPages !== 'undefined' ? JE.helpers?.onBodyMutation?.(`${page.watcher}-plugin-pages`, () => {
                    if (!listed(page)) return;
                    arrival?.unsubscribe();
                    placeLink();
                }, { outsideCards: true }) : undefined;
            };
            undo(() => { arrival?.unsubscribe(); });
            const place = (): void => { placeLink(); awaitPluginPages(); };
            // Runs only when the link is gone and the section exists.
            undo(JE.helpers?.onSidebarRebuilt?.(page.watcher, `.${page.link.className}`, place));
            place();
            // (Modules that are there or on their way show the page as they start.)
            if (at(window.location) && opensAtAddress(page) && !JE.loader?.state()[page.group]) open();
            return change => {
                if (change.words) {
                    ownLink()?.remove();
                    retitle(ownView(), page.link.title());
                }
                place();
            };
        }
    };
}
