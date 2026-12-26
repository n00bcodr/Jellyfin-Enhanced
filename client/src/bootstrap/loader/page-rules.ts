import type { JsonRecord, LoaderNamespace } from '../../host/bootstrap-pages-host';
import { isRecord } from './keys';
import { isHomeRoute, safeDecode, type Route } from './route';

/**
 * JE's own pages. Each can be delivered as a tab on Home (JE's own tab, or one the Custom Tabs plugin
 * provides), by the Plugin Pages plugin, or, for the pages with `routes`, standalone behind a sidebar
 * link at its own address. `tab` is the Home tab JE registers for the page ([id, title key, fallback
 * title, icon]: exactly what the page's own custom-tab module registers), `marker` the class of the
 * placeholder a tab holds for it, `pluginPage` the page's Plugin Pages address (lower case). `entry` is the
 * group that stands in for a page with `routes` delivered standalone until it is opened (isEntryDelivered).
 * `anyPlaceholder`: the page renders into its placeholder whatever the delivery (a Custom Tabs tab made by
 * hand, without the page's Custom Tabs setting). `prepare` names the page's own function that starts reading what
 * it shows, called when the user is about to open it. `cardless`: none of Jellyfin's cards are on the page, so what
 * decorates those (their tags) can wait while it opens. `besideTab`: its address opens it also while it is a Home tab
 * (`opensBesideTab` of its entry, features/shared/standalone-page.ts). The order is the order the tabs are registered in, which is
 * the order they appear in: the order the pages' own modules register them in the single bundle.
 */
export interface FeaturePage {
    group: string; flag: string; delivery: string;
    tab: readonly [id: string, titleKey: string | null, fallbackTitle: string | undefined, icon: string];
    marker: string; routes?: readonly string[]; pluginPage: string; entry?: string; anyPlaceholder?: boolean; prepare?: string; cardless?: boolean; besideTab?: boolean;
}
export const FEATURE_PAGES = ([
    { group: 'hidden-content-page', flag: 'HiddenContentEnabled', delivery: 'HiddenContent', cardless: true, tab: ['hidden-content', 'hidden_content_manage_title', 'Hidden Content', 'remove_red_eye'], routes: ['hidden-content'], pluginPage: 'hiddencontentpage', entry: 'hidden-content-page-entry' },
    { group: 'catchup', flag: 'CatchUpEnabled', delivery: 'CatchUp', cardless: true, tab: ['catchup', 'catchup_title', 'Catch Up', 'style'], pluginPage: 'catchuppage', prepare: 'catchUpPage.prepare' },
    { group: 'recommendations', flag: 'RecommendationsPageEnabled', delivery: 'Recommendations', besideTab: true, tab: ['recommendations', 'recommendations_title', undefined, 'auto_awesome'], routes: ['recommendations'], pluginPage: 'recommendationspage', entry: 'recommendations-entry' },
    { group: 'requests-page', flag: 'DownloadsPageEnabled', delivery: 'Downloads', cardless: true, besideTab: true, tab: ['requests', 'requests_requests', 'Requests', 'download'], routes: ['downloads'], pluginPage: 'downloadspage', entry: 'requests-page-entry', prepare: 'downloadsPage.prepare' },
    { group: 'calendar-page', flag: 'CalendarPageEnabled', delivery: 'Calendar', cardless: true, besideTab: true, tab: ['calendar', 'calendar_title', 'Calendar', 'calendar_month'], routes: ['calendar'], pluginPage: 'calendarpage', entry: 'calendar-page-entry', prepare: 'calendarPage.prepare' },
    { group: 'activity-page', flag: 'ActivityFeedEnabled', delivery: 'ActivityFeed', cardless: true, tab: ['activity', 'activity_title', 'Activity', 'history'], pluginPage: 'activitypage', prepare: 'activityPage.prepare' },
    { group: 'leavingsoon-page', flag: 'LeavingSoonPageEnabled', delivery: 'LeavingSoonPage', tab: ['leavingsoon', 'leavingsoon_title', 'Leaving Soon', 'auto_delete'], pluginPage: 'leavingsoonpage', prepare: 'leavingSoonPage.prepare' },
    // Last: the Bookmarks library registers its tab from a timer once its data is ready, after the others.
    { group: 'bookmarks-library', flag: 'BookmarksEnabled', delivery: 'Bookmarks', tab: ['bookmarks', 'bookmarks_library_title', 'Bookmarks', 'location_on'], marker: 'sections bookmarks', routes: ['bookmarks'], pluginPage: 'bookmarkspage', entry: 'bookmarks-library-entry', anyPlaceholder: true }
] as const).map((page): FeaturePage => ({ marker: `jellyfinenhanced ${page.tab[0]}`, ...page }));
/** Whether a Home address names the page's tab. */
export const namesTab = (page: FeaturePage, route: Route): boolean => isHomeRoute(route) && new RegExp(`(^|[?&#])jeTab=${page.tab[0]}(&|#|$)`).test(safeDecode(route.query));
/** Whether an address opens the page, whichever way it is delivered. */
export const isAddressOf = (page: FeaturePage, route: Route): boolean => !!page.routes?.includes(route.path) || namesTab(page, route)
    || (route.path.startsWith('userpluginsettings') && safeDecode(route.query).toLowerCase().includes(`jellyfinenhanced/${page.pluginPage}`));
export const markerSelector = (page: FeaturePage): string => `.${page.marker.split(' ').join('.')}`;

/**
 * The markers of `pages` the Home tab watcher (group-triggers.ts) has just queried, handed down the
 * synchronous pass it starts. Without them, or for a page they do not cover, the page's marker is queried.
 */
export interface TabPlaceholders { readonly pages: readonly FeaturePage[]; readonly elements: NodeListOf<Element> }

/** Which of JE's pages are needed, over the live namespace. `pluginPagesInstalled()`: null while the boot could not tell. */
export function createPageRules(JE: LoaderNamespace, pluginPagesInstalled: () => boolean | null) {
    const config = (): JsonRecord => JE.pluginConfig || {};
    const pagesOf = (group: string): FeaturePage[] => FEATURE_PAGES.filter(page => page.group === group);

    /** Whether a page is delivered as a Home tab (JE's own or the Custom Tabs plugin's). */
    const isTabbedPage = (page: FeaturePage): boolean => !!(config()[`${page.delivery}UseNativeTab`] || config()[`${page.delivery}UseCustomTabs`]);

    /**
     * Whether a page with its own address is delivered standalone, behind its sidebar link: no Home tab and
     * not Plugin Pages. Its entry group then stands in for it from boot (the sidebar link, and taking over the
     * page's address, at the moment the page's own start-up did) and the page loads when the user opens it.
     * The server does not send Recommendations' Plugin Pages setting, so while the Plugin Pages plugin is (or
     * may be) installed, Recommendations may be one of its pages and loads at boot as it always has.
     */
    function isEntryDelivered(page: FeaturePage): boolean {
        if (!page.entry || !config()[page.flag] || isTabbedPage(page)) return false;
        if (page.group === 'recommendations') return pluginPagesInstalled() === false;
        return !config()[`${page.delivery}UsePluginPages`];
    }

    /** Whether the page is on and opens at its own address, as far as is known before it has loaded (`opensAtAddress` of standalone-page.ts). */
    const opensAtAddress = (page: FeaturePage): boolean => !!config()[page.flag] && (page.besideTab === true || !isTabbedPage(page))
        && !(config()[`${page.delivery}UsePluginPages`] && pluginPagesInstalled());

    /** Whether the active tab holds the page's placeholder. */
    function hasActivePlaceholder(page: FeaturePage, placeholders?: TabPlaceholders | null): boolean {
        const isActive = JE.helpers?.isActiveTabContainer;
        if (typeof isActive !== 'function') return false;
        const selector = markerSelector(page);
        const markers = placeholders?.pages.includes(page)
            ? Array.from(placeholders.elements).filter(element => element.matches(selector))
            : Array.from(document.querySelectorAll(selector));
        return markers.some(element => isActive(element));
    }

    /** Whether somebody looks at the place of a page: its address, or the active tab that holds it. */
    const lookedAt = (page: FeaturePage, route: Route, placeholders?: TabPlaceholders | null): boolean => isAddressOf(page, route)
        // A Recommendations category opens over Home whichever tab is shown.
        || (isHomeRoute(route) && page.group === 'recommendations' && /(^|[?&#])jeCategory=/.test(safeDecode(route.query)))
        || (!route.path.startsWith('userpluginsettings') && hasActivePlaceholder(page, placeholders));

    /**
     * Whether one of JE's pages has to be loaded now: it is enabled and either it has its own address and is
     * delivered by Plugin Pages (its own start-up works out at load time whether the Plugin Pages link is
     * there, and acts standalone when it is not, so it loads at boot as it always has), or the address is the
     * page's own, or its Plugin Pages address, or somebody looks at it (lookedAt). Delivered standalone, a page loads when
     * it is opened (isEntryDelivered).
     */
    function pageNeeded(page: FeaturePage, route: Route, placeholders?: TabPlaceholders | null): boolean {
        if (!config()[page.flag]) return false;
        if (page.routes && !isTabbedPage(page) && !isEntryDelivered(page)) return true;
        if (lookedAt(page, route, placeholders)) return true;
        if (route.path.startsWith('userpluginsettings')) {
            // Plugin Pages shows the page at an address that carries its URL (/JellyfinEnhanced/calendarPage). An
            // address that names none of JE's pages is one this code does not know how to read: load them all, except
            // the pages delivered standalone, which Plugin Pages does not show.
            return !safeDecode(route.query).toLowerCase().includes('jellyfinenhanced/') && !isEntryDelivered(page);
        }
        return false;
    }

    // A standalone Bookmarks library used to load bookmarks.js at boot, and its start-up fills in the season and
    // episode numbers of TV bookmarks saved before they were kept. The library now loads when it is opened;
    // bookmarks.js still loads at boot when the signed-in user has such a bookmark, so that fix-up runs when it
    // always has. Decided once, for the user signed in once the boot has recovered from a user switch during it.
    let bookmarkBackfill: boolean | null = null;

    /** Whether bookmarks.js has to load at boot for its legacy TV bookmark fix-up (the same test as its own). */
    function bookmarkBackfillWanted(): boolean {
        if (bookmarkBackfill === null) {
            const stored = JE.userConfig?.bookmark;
            const bookmarks = isRecord(stored) ? stored.bookmarks : null;
            bookmarkBackfill = pagesOf('bookmarks-library').some(isEntryDelivered) && isRecord(bookmarks)
                && Object.values(bookmarks).some(bookmark => isRecord(bookmark) && bookmark.mediaType === 'tv' && !!bookmark.itemId
                    && (bookmark.episodeNumber === null || bookmark.episodeNumber === undefined));
        }
        return bookmarkBackfill;
    }

    return {
        isTabbedPage, isEntryDelivered, opensAtAddress, hasActivePlaceholder, bookmarkBackfillWanted,
        /** The user changed while the boot ran: the next plan decides the Bookmarks fix-up for the user signed in now. */
        forgetBookmarkPlan(): void { bookmarkBackfill = null; },
        /** Whether somebody looks at the place of a group's page. */
        lookedAt: (group: string, route: Route, placeholders?: TabPlaceholders | null): boolean =>
            pagesOf(group).some(page => lookedAt(page, route, placeholders)),
        /** A page group's rule. */
        pageRule: (group: string) => (route: Route, placeholders?: TabPlaceholders | null): boolean =>
            pagesOf(group).some(page => pageNeeded(page, route, placeholders)),
        /** A page's entry group: needed while the page is delivered standalone (its page group loads it too, by "after"). */
        entryRule: (group: string) => (): boolean => pagesOf(group).some(isEntryDelivered)
    };
}
