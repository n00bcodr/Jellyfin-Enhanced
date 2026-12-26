/** The scripts of the two plugins that can show JE's pages, for client/src/bootstrap/loader/plugin-menus.ts. */

/** Plugin Pages (its inject.js): a classic script's `const`, so it is no property of window. */
export interface PluginPagesScript {
    /** Reads its list again and draws its links anew. */
    populateSidebar(): void;
}
declare const PluginPages: PluginPagesScript | undefined;
export const pluginPages = (): PluginPagesScript | undefined => typeof PluginPages === 'undefined' ? undefined : PluginPages;

export interface CustomTab { Title: string; ContentHtml: string }
/** Custom Tabs (its inject.js). The modern layout keeps the list in `configs`, the classic one what it has drawn in `tabConfigs`. */
export interface CustomTabsScript {
    configs: CustomTab[] | null;
    configPromise: Promise<CustomTab[]> | null;
    tabConfigs: Record<string, CustomTab>;
    renderedTabs: WeakSet<Element>;
    isModernLayout(): boolean;
    /** Which of its tabs the modern layout shows; null: none. */
    getModernTabIndex(): number | null;
    init(): void;
    removeInjectedTabs(): void;
    renderTabContent(): void;
}
export const customTabs = (): CustomTabsScript | undefined => (window as Window & { customTabsPlugin?: CustomTabsScript }).customTabsPlugin;
