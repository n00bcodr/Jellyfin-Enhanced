/**
 * The menus of the two plugins that can show JE's pages (docs/rewrite/live.md). Both read their list once per page load:
 * Plugin Pages for its links in the drawer, Custom Tabs for its tabs on Home. A page that is open follows the
 * administrator's changes: where one of JE's pages is not to be, it is gone, and where it is new, it comes.
 */
import { read, type LoaderNamespace } from '../../host/bootstrap-pages-host';
import { customTabs, pluginPages, type CustomTab, type CustomTabsScript } from '../../host/plugin-menus-host';
import { FEATURE_PAGES, type FeaturePage } from './page-rules';
import { currentRoute, isHomeRoute } from './route';
import { isRecord } from './keys';

const linkOf = (page: FeaturePage): string => `[data-plugin-pages][href$="/JellyfinEnhanced/${page.pluginPage}" i]`;
/** Leave a tab that is about to go for Jellyfin's own first tab, as a new page would show. The address no longer names it either, nor does Back: another tab may get its number. */
export function showHomeTab(): void {
    document.querySelector<HTMLElement>('.emby-tabs-slider .emby-tab-button[data-index="0"]')?.click();
    if (/^#!?\/home(\.html)?\?/.test(window.location.hash)) window.location.replace(window.location.href.replace(/#.*/, '#/home'));
}

/** Which of its tabs somebody is looking at; -1: none. */
function openTab(plugin: CustomTabsScript): number {
    if (plugin.isModernLayout()) return plugin.getModernTabIndex() ?? -1;
    return parseInt(document.querySelector('[id^="customTab_"].is-active')?.id.slice('customTab_'.length) ?? '-1', 10);
}

/** The classic layout's tab strip and panels hold what `list` says; what is unchanged stays as it is. */
function drawClassic(plugin: CustomTabsScript, list: readonly CustomTab[], changed: (index: number) => boolean): void {
    const slider = isHomeRoute(currentRoute()) ? document.querySelector('.emby-tabs-slider') : null;
    for (const element of document.querySelectorAll('[id^="customTabButton_"], [id^="customTab_"]')) if (parseInt(element.id.replace(/\D+/, ''), 10) >= list.length) element.remove();
    let previous = document.getElementById('favoritesTab');
    list.forEach((tab, index) => {
        let button = document.getElementById(`customTabButton_${index}`);
        if (!button && slider) {
            button = Object.assign(document.createElement('button'), { type: 'button', id: `customTabButton_${index}`, className: 'emby-tab-button emby-button' });
            button.setAttribute('data-index', String(index + 2));
            button.append(Object.assign(document.createElement('div'), { className: 'emby-button-foreground' }));
            slider.append(button);
        }
        const label = button?.querySelector('.emby-button-foreground');
        if (label && label.textContent !== tab.Title) label.textContent = tab.Title;
        let panel = document.getElementById(`customTab_${index}`);
        if (!panel && previous) {
            panel = Object.assign(document.createElement('div'), { id: `customTab_${index}`, className: 'tabContent pageTabContent' });
            panel.setAttribute('data-index', String(index + 2));
            previous.after(panel);
        } else if (panel && changed(index)) plugin.renderedTabs.delete(panel);
        previous = panel ?? previous;
    });
    plugin.tabConfigs = Object.fromEntries(list.map((tab, index) => [`customTab_${index}`, tab]));
    plugin.renderTabContent();
}

function drawModern(plugin: CustomTabsScript, list: CustomTab[], changed: (index: number) => boolean): void {
    for (const element of document.querySelectorAll('[id^="customTab"]')) {
        const index = /_(\d+)$/.exec(element.id)?.[1];
        if (index && changed(Number(index))) (element.closest('li') ?? element).remove();
    }
    plugin.configs = list;
    plugin.configPromise = Promise.resolve(list);
    if (!list.length) plugin.removeInjectedTabs();
    plugin.init();
}

/** `pluginPagesInstalled()`: null while the boot could not tell. */
export function followPluginMenus(JE: LoaderNamespace, pluginPagesInstalled: () => boolean | null): void {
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
    async function drawLinks(): Promise<void> {
        if (!pluginPagesInstalled() || !document.querySelector('.pluginMenuOptions')) return; // It has not drawn any yet.
        const list = await read('PluginPages/User');
        const items = isRecord(list) && Array.isArray(list.Items) ? list.Items.filter(isRecord) : null;
        if (!items) return;
        const listed = new Set(items.map(item => String(item.Url))), drawn = [...document.querySelectorAll('a[data-plugin-pages]')];
        if (drawn.length === listed.size && drawn.every(link => listed.has(link.getAttribute('href')?.split('pageUrl=')[1] ?? ''))) return;
        if (listed.size) pluginPages()?.populateSidebar();
        else for (const element of document.querySelectorAll('[data-plugin-pages]')) element.remove(); // It draws nothing for an empty list.
    }

    /** The configuration page changes Custom Tabs' list after JE's own settings, and notes that it did: another change. */
    async function drawTabs(): Promise<void> {
        const plugin = customTabs();
        if (!plugin || !JE.hasCustomTabs) return;
        const before = plugin.configs ?? Object.values(plugin.tabConfigs);
        if (!before.length && !FEATURE_PAGES.some(page => JE.pluginConfig[`${page.delivery}UseCustomTabs`])) return;
        const list = await read('CustomTabs/Config');
        if (!Array.isArray(list)) return;
        const tabs = list as CustomTab[];
        const changed = (index: number): boolean => JSON.stringify(before[index]) !== JSON.stringify(tabs[index]);
        if (before.length === tabs.length && !tabs.some((_tab, index) => changed(index))) return;
        const open = openTab(plugin), modern = plugin.isModernLayout();
        if (open >= 0 && changed(open)) showHomeTab();
        if (modern) drawModern(plugin, tabs, changed);
        else drawClassic(plugin, tabs, changed);
    }

    hideLinks();
    JE.live?.feature({
        name: 'plugin-menus', answers: true,
        config: ['ActivityFeedEnabled', 'ActivityFeedUse*', 'BookmarksEnabled', 'BookmarksUse*', 'CalendarPageEnabled', 'CalendarUse*', 'CatchUpEnabled', 'CatchUpUse*',
            'DownloadsPageEnabled', 'DownloadsUse*', 'HiddenContentEnabled', 'HiddenContentUse*', 'LeavingSoonPageEnabled', 'LeavingSoonPageUse*',
            'RecommendationsPageEnabled', 'RecommendationsUse*'],
        apply({ config, answers, user }) {
            hideLinks();
            if (user) return;
            const work = [drawTabs()];
            if (config.size || answers && FEATURE_PAGES.some(page => JE.pluginConfig[page.flag] && !told(page))) work.push(drawLinks());
            for (const each of work) each.catch((error: unknown) => { console.warn('🪼 Jellyfin Enhanced: Could not read again which pages another plugin shows.', error); });
        }
    });
}
