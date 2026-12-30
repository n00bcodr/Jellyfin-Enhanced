/**
 * The menus of the two plugins that can show JE's pages (docs/rewrite/live.md). Both read their list once per page load:
 * Plugin Pages for its links in the drawer, Custom Tabs for its tabs on Home. A page that is open follows the
 * administrator's changes: where one of JE's pages is not to be, it is gone, and where it is new, it comes. Drawing them anew is
 * in features/chrome/plugin-menus.ts, whose component group comes with the first such change (group-rules.ts `exports`).
 */
import type { LoaderNamespace } from '../../host/bootstrap-pages-host';
import { FEATURE_PAGES, type FeaturePage } from './page-rules';

// (Before Chrome 49 the i costs the whole rule. Every menu that is known writes the address in these letters.)
const linkOf = (page: FeaturePage): string => `[data-plugin-pages][href$="/JellyfinEnhanced/${page.pluginPage}"${import.meta.oldEngine ? '' : ' i'}]`;
/** Leave a tab that is about to go for Jellyfin's own first tab, as a new page would show. The address no longer names it either, nor does Back: another tab may get its number. */
export function showHomeTab(): void {
    document.querySelector<HTMLElement>('.emby-tabs-slider .emby-tab-button[data-index="0"]')?.click();
    if (/^#!?\/home(\.html)?\?/.test(window.location.hash)) window.location.replace(window.location.href.replace(/#.*/, '#/home'));
}

/** `pluginPagesInstalled()`: null while the boot could not tell. `outdated()`: the server runs another build, whose scripts are not for this page. */
export function followPluginMenus(JE: LoaderNamespace, pluginPagesInstalled: () => boolean | null, outdated: () => boolean): void {
    let style: HTMLStyleElement | undefined;
    const delivery = (page: FeaturePage): unknown => JE.pluginConfig[`${page.delivery}UsePluginPages`];
    /** The server does not tell pages for each one whether it is given to Plugin Pages: then that plugin's own list says so. */
    const told = (page: FeaturePage): boolean => delivery(page) !== undefined;

    /** What is known not to be given to Plugin Pages is hidden in the same task, also while an old version of it still lists it. */
    function hideLinks(): void {
        if (!pluginPagesInstalled()) return;
        style ??= document.head.appendChild(document.createElement('style'));
        style.textContent = `${FEATURE_PAGES.filter(page => !JE.pluginConfig[page.flag] || delivery(page) === false).map(linkOf).join()} { display: none !important; }`;
    }

    hideLinks();
    JE.live?.feature({
        name: 'plugin-menus', answers: true,
        config: ['ActivityFeedEnabled', 'ActivityFeedUse*', 'BookmarksEnabled', 'BookmarksUse*', 'CalendarPageEnabled', 'CalendarUse*', 'CatchUpEnabled', 'CatchUpUse*',
            'DownloadsPageEnabled', 'DownloadsUse*', 'HiddenContentEnabled', 'HiddenContentUse*', 'LeavingSoonPageEnabled', 'LeavingSoonPageUse*',
            'RecommendationsPageEnabled', 'RecommendationsUse*'],
        apply({ config, answers, user }) {
            hideLinks();
            // An outdated page has its menus right when it loads itself again, as nobody notices (page-update.ts).
            if (user || outdated()) return;
            const links = !!pluginPagesInstalled() && (config.size > 0 || !!answers && FEATURE_PAGES.some(page => JE.pluginConfig[page.flag] && !told(page)));
            const tabs = JE.hasCustomTabs ? { placed: FEATURE_PAGES.some(page => JE.pluginConfig[`${page.delivery}UseCustomTabs`]), leave: showHomeTab } : null;
            if (links || tabs) JE.redrawPluginMenus?.(tabs, links);
        }
    });
}
