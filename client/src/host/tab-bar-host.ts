/** Jellyfin's tab bar: gives the selected tab without an index, selects one with it (its elements/emby-tabs). */
export interface TabBar extends Element {
    selectedTabIndex?: number;
    selectedIndex?(this: TabBar, index?: number | null, ...rest: unknown[]): unknown;
}
/**
 * The part of Jellyfin's custom elements library that turns new markup into elements at once. `attached`: it is on the page. Only then
 * does an element begin to work, and nothing begins it later: a list hears neither its cards nor their menu buttons.
 */
interface ElementUpgrades { upgradeSubtree?(root: Element, attached?: boolean): void }

export function elementUpgrades(): ElementUpgrades | undefined {
    const host: Window & { CustomElements?: ElementUpgrades } = window;
    return host.CustomElements;
}
