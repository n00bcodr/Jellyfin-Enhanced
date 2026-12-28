/**
 * Draws the menus of the two plugins that can show JE's pages anew on a page that is open (docs/rewrite/live.md): the links of Plugin
 * Pages in the drawer and the tabs of Custom Tabs on Home. The loader says when, and brings this with the first such change
 * (bootstrap/loader/plugin-menus.ts). Two changes close together are two calls: each compares with what is drawn once it has the list.
 */
import { hostClient } from './host';
import { customTabs, pluginPages, type CustomTab, type CustomTabsScript } from './plugin-menus-host';

interface MenusClient { getUrl(path: string): string; ajax(request: { type: 'GET'; url: string; dataType: 'json' }): Promise<unknown> }
/** The questions so far, and of each list the newest one that has its answer: what an earlier one is told after it has no say. */
let asked = 0;
const TABS = { path: 'CustomTabs/Config', answered: 0 }, LINKS = { path: 'PluginPages/User', answered: 0 };
async function read(list: typeof TABS): Promise<unknown> {
    const api = hostClient<MenusClient>(), question = ++asked;
    const answer = await api?.ajax({ type: 'GET', url: api.getUrl(list.path), dataType: 'json' });
    if (question < list.answered) return undefined;
    list.answered = question;
    return answer;
}

/** `placed`: whether any page of JE's is a tab of Custom Tabs; `leave` shows Jellyfin's own first tab to whoever looks at one that goes. */
export interface TabsToDraw { placed: boolean; leave(): void }

/** Which of its tabs somebody is looking at; -1: none. */
function openTab(plugin: CustomTabsScript): number {
    if (plugin.isModernLayout()) return plugin.getModernTabIndex() ?? -1;
    return parseInt(document.querySelector('[id^="customTab_"].is-active')?.id.slice('customTab_'.length) ?? '-1', 10);
}

/** The classic layout's tab strip and panels hold what `list` says; what is unchanged stays as it is. */
function drawClassic(plugin: CustomTabsScript, list: readonly CustomTab[], changed: (index: number) => boolean): void {
    const slider = /^(#!?\/?(home(\.html)?)?\/*([?#].*)?)?$/i.test(window.location.hash) ? document.querySelector('.emby-tabs-slider') : null;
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

async function drawLinks(): Promise<void> {
    if (!document.querySelector('.pluginMenuOptions')) return; // It has not drawn any yet.
    const list = await read(LINKS);
    const { Items: items } = Object(list) as { Items?: unknown };
    if (!Array.isArray(items)) return;
    const listed = new Set(items.map(item => String((Object(item) as { Url?: unknown }).Url))), drawn = [...document.querySelectorAll('a[data-plugin-pages]')];
    if (drawn.length === listed.size && drawn.every(link => listed.has(link.getAttribute('href')?.split('pageUrl=')[1] ?? ''))) return;
    if (listed.size) pluginPages()?.populateSidebar();
    else for (const element of document.querySelectorAll('[data-plugin-pages]')) element.remove(); // It draws nothing for an empty list.
}

/** The configuration page changes Custom Tabs' list after JE's own settings, and notes that it did: another change. */
async function drawTabs({ placed, leave }: TabsToDraw): Promise<void> {
    const plugin = customTabs();
    if (!plugin) return;
    const drawn = (): CustomTab[] => plugin.configs ?? Object.values(plugin.tabConfigs);
    if (!drawn().length && !placed) { TABS.answered = ++asked; return; } // None is to come any more.
    const list = await read(TABS);
    if (!Array.isArray(list)) return;
    const tabs = list as CustomTab[], before = drawn();
    const changed = (index: number): boolean => JSON.stringify(before[index]) !== JSON.stringify(tabs[index]);
    if (before.length === tabs.length && !tabs.some((_tab, index) => changed(index))) return;
    const open = openTab(plugin), modern = plugin.isModernLayout();
    if (open >= 0 && changed(open)) leave();
    if (modern) drawModern(plugin, tabs, changed);
    else drawClassic(plugin, tabs, changed);
}

export interface PluginMenusBridge { redrawPluginMenus?(tabs: TabsToDraw | null, links: boolean): void }
/** The tabs of Custom Tabs, or the links of Plugin Pages, or both. */
export function redrawPluginMenus(tabs: TabsToDraw | null, links: boolean): void {
    for (const work of [tabs && drawTabs(tabs), links && drawLinks()]) {
        if (work) work.catch((error: unknown) => { console.warn('🪼 Jellyfin Enhanced: Could not read again which pages another plugin shows.', error); });
    }
}
