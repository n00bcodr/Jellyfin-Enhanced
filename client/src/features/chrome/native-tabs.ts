import { captureIdentity, isSameIdentity, type ChromeSession, type IdentityClient, type IdentitySnapshot } from './host';
import { createCustomElement } from '../shared/dom';
import { createBackdropLowering } from './backdrop-lowering';
import { headerButton, type HeaderButtons } from '../shared/header-button';
import { isTvBackKey } from '../../core/ui/tv-back';

/**
 * Shared registry for self-contained tabs on the Home page's native tab strip.
 *
 * Jellyfin's tab mechanism (maintabsmanager + emby-tabs) is positional: a button in
 * `.emby-tabs-slider` with `data-index="N"` and a `.tabContent.pageTabContent` panel at
 * position N is all it takes; Jellyfin wires click-to-switch and `.is-active` itself.
 * On the 12.x modern layout the button sits inside the hidden `.skinHeader`, but the
 * panel stays reachable through `#/home?tab=N`, so a header-tray fallback link is added.
 *
 * Sharing the strip with other plugins (Custom Tabs claims `?tab=2..`) is reconciled
 * against the live page on every pass: our tabs are kept at the position their index
 * names, our indices start after every foreign claim (buttons, panels, Home deep links,
 * the Custom Tabs count), and our links carry a stable `jeTab=<id>` next to `tab=N`.
 */
export interface NativeTabEntry {
    id: string; title: string; onMount: (panel: HTMLElement) => void; icon: string | undefined; index: number | null; prepare: PreparePage | undefined;
}
/** Gets a tab's page ready: `opened` when its link was pressed, otherwise the pointer or focus is on the link. */
export type PreparePage = (opened: boolean) => void;
export interface NativeTabsFacade {
    register(id: string, title: string, onMount: (panel: HTMLElement) => void, icon?: string, prepare?: PreparePage): void;
    unregister(id: string): void;
}
export interface NativeTabsBridge extends HeaderButtons {
    hasCustomTabs?: boolean;
    session?: ChromeSession;
    helpers: {
        isActiveTabContainer(element: HTMLElement): boolean;
        getHeaderButtonTray?(): HTMLElement | null;
        observeTabContainers(id: string, selector: string, callback: () => void): unknown;
    };
    core: {
        dom: { afterNextPaint(callback: () => void): unknown };
        navigation: { onNavigate(callback: () => void): unknown; onViewPage(callback: () => void, options: { fetchItem: boolean }): unknown };
        ui?: { isTvLayout?(): boolean; onWindowStep?(): boolean; swallowTvBack?(): void; skeletonGrid?(count: number): HTMLElement };
        lifecycle?: { register(name: string): { track<T>(resource: T): T } };
    };
    nativeTabs?: NativeTabsFacade;
}
export interface NativeTabsClient extends IdentityClient {
    getUrl(path: string): string;
    fetch(request: { url: string; type: string; dataType: string; headers: Record<string, string> }): Promise<unknown>;
    getCurrentUserId(): string;
    getItems(userId: string, query: Record<string, string | number | boolean>): Promise<unknown>;
    getImageUrl(id: string, options: { type: string; tag: string; maxWidth: number; quality: number }): string;
}
/** emby-tabs custom element members used for positional selection. */
interface TabsElement extends HTMLElement {
    selectedTabIndex?: number;
    selectedIndex?(index?: number): number | undefined;
    refresh?(): void;
}
interface AppliedDeepLink { hash: string; root: HTMLElement; panel: HTMLElement; tabs: TabsElement; btn: Element | null }
interface NativeWindow extends Window {
    /** Injected by the Jellyfin Android app only: its Back button calls goBack(). */
    NavigationHelper?: { goBack?: AppBack };
    Emby?: { Page?: { canGoBack?(): boolean } };
}
type AppBack = ((this: unknown, ...args: unknown[]) => unknown) & { jeTabsBack?: boolean };

const OWN_ID_PREFIX = 'je-native-tab-';
const RESERVED_ID_PREFIX = 'je-native-tab-reserved-';
const DEEP_LINK_PARAM = 'jeTab';
/** Windows with a history entry at the page's address, which close on popstate: Seerr's More Info and, on a TV or a phone, JE's settings. (The smaller ones: window-step.ts.) */
const ON_POPSTATE = '.je-more-info-modal, .layout-tv #jellyfin-enhanced-panel, .layout-mobile #jellyfin-enhanced-panel';
/** The open Recommendations category page's back arrow. */
const CATEGORY_BACK = '#je-recommendations-category-page:not(.hide) #je-recommendations-category-back';
/** Windows that take a TV remote's Back themselves (ours, Jellyfin's dialogs; Seerr's modals mark the body instead). */
const BACK_TAKERS = '.je-more-info-modal, .dialogContainer, #jellyfin-enhanced-panel, .je-hide-confirm-overlay, .je-catchup:not(.docked) .je-catchup-activity.open';
const APP_BACK_POLL_MS = 500;
const APP_BACK_MAX_POLLS = 40;
const LOG = '🪼 Jellyfin Enhanced: [native-tabs]';

function isHomeHash(hash: string): boolean {
    return hash === '' || hash === '#/home' || hash === '#/home.html' || hash.includes('#/home?') || hash.includes('#/home.html?')
        // (Or only the Recommendations filters' fragment after it: see discovery/address.ts.)
        || hash.indexOf('#/home#') === 0 || hash.indexOf('#/home.html#') === 0;
}
/**
 * A Home address without the fragment the Recommendations filters may add after its query (discovery/address.ts):
 * what a deep link is. Dialogs push the address without it, and the filters change it in place, neither of which
 * is a new link to follow.
 */
function linkOf(hash: string): string {
    const mark = String(hash || '').indexOf('#', 1);
    return mark < 0 ? String(hash || '') : String(hash).slice(0, mark);
}
/** A hash-route query value, decoded when valid; null when absent. */
function hashParam(hash: string, name: string): string | null {
    // (The query ends where the Recommendations filters' fragment starts, see discovery/address.ts.)
    const match = new RegExp('[?&]' + name + '=([^&#]*)').exec(hash);
    if (!match) return null;
    const raw = match[1] ?? '';
    try { return decodeURIComponent(raw); } catch { return raw; }
}
/** The current Home route (`#/home` or `#/home.html`) without its query. */
function homeRoute(hash: string): string {
    return hash.indexOf('#/home') === 0 ? '#' + (hash.slice(1).split(/[?#]/)[0] ?? '/home') : '#/home';
}
function deepLinkHash(hash: string, index: number, id: string): string {
    return homeRoute(hash) + '?tab=' + index + '&' + DEEP_LINK_PARAM + '=' + encodeURIComponent(id);
}
/** Highest `tab=N` named by a Home deep link (Custom Tabs' only trace on the modern layout). */
function linkedTabIndex(href: string): number | null {
    const match = /^#\/home(?:\.html)?\?(?:[^#]*&)?tab=(\d+)/.exec(href);
    return match ? parseInt(match[1] ?? '', 10) : null;
}

/** The first title of an answer with its backdrop, if it has one. */
function readBackdrop(response: unknown): { id: string; tag: string } | null {
    const items = typeof response === 'object' && response !== null && 'Items' in response ? response.Items : null;
    const item: unknown = Array.isArray(items) ? items[0] : null;
    if (typeof item !== 'object' || item === null || !('Id' in item) || typeof item.Id !== 'string') return null;
    const tags = 'BackdropImageTags' in item ? item.BackdropImageTags : null;
    const tag: unknown = Array.isArray(tags) ? tags[0] : null;
    return typeof tag === 'string' && tag ? { id: item.Id, tag } : null;
}

/** How long a library without a backdrop is not searched again. */
const BACKDROP_RETRY = 5 * 60 * 1000;

const isOwnSlot = (element: Element): boolean => element.id.indexOf(OWN_ID_PREFIX) === 0;
const slotIndex = (element: Element): number => parseInt(element.getAttribute('data-index') ?? '', 10);
const isTabs = (element: Element | null): element is TabsElement => element instanceof HTMLElement;

export function createNativeTabs(JE: NativeTabsBridge, readClient: () => NativeTabsClient | undefined) {
    const host: NativeWindow = window;
    let entries: NativeTabEntry[] = [];
    let injectPending = false;
    let appliedDeepLink: AppliedDeepLink | null = null;
    /** URL we just rewrote ourselves; its navigation event is not a new deep link. */
    let rewrittenHash: string | null = null;
    /** URL whose deep link the user overrode by picking another tab. */
    let userPickedHash: string | null = null;
    /** True while we select a tab ourselves. */
    let selectingTab = false;
    let watchedTabs: TabsElement | null = null;
    let lastTabStripInput = 0;
    /** Custom Tabs count, or null before the first answer; scoped to one identity (CHR-TABS-1). */
    let customTabCount: number | null = null;
    let customTabsFetching = false;
    let checkedSlider: Element | null = null;
    let visibilityCache: Record<string, { btn: Element; ts: number; visible: boolean }> = {};
    /** Whether the strip is out of sight, so that the header has links in its place. Null until Home has been drawn. */
    let stripHidden: boolean | null = null;
    /** A borrowed library backdrop, valid only for the identity whose library it came from (CHR-TABS-1). */
    let backdrop: { owner: IdentitySnapshot; url: string } | null = null;
    let backdropLoading = false;
    /** When this identity's library last had no backdrop to give, or could not be asked. */
    let backdropMissedAt: number | null = null;
    const lowerBackdrops = createBackdropLowering();
    const watchedBackgrounds = new WeakSet<Element>();
    let scope: IdentitySnapshot = captureIdentity(JE.session, readClient());

    const hash = (): string => window.location.hash;
    const ownerNow = (): IdentitySnapshot => captureIdentity(JE.session, readClient());

    /** Identity-scoped caches start over when the signed-in account or server changes. */
    function syncScope(): void {
        const now = ownerNow();
        if (isSameIdentity(scope, now)) return;
        scope = now;
        customTabCount = null;
        customTabsFetching = false;
        checkedSlider = null;
        backdrop = null;
        backdropMissedAt = null;
        backdropLoading = false;
        removeBorrowedBackdrop();
    }

    function getTabsRoot(): HTMLElement | null {
        // Jellyfin can retain old Home pages while loading a replacement: never attach
        // to a cached hidden page just because its IDs still exist.
        const panels = document.querySelectorAll('.tabContent.pageTabContent[data-index="0"]');
        for (let i = panels.length - 1; i >= 0; i--) {
            const root = panels[i]?.parentElement;
            if (root && JE.helpers.isActiveTabContainer(root)) return root;
        }
        return null;
    }

    function setCustomTabCount(count: number): void {
        if (count === customTabCount) return;
        customTabCount = count;
        scheduleInject();
    }

    /**
     * Re-read the Custom Tabs count on first use and whenever Home's strip is rebuilt.
     * Only a hint for tabs that plugin has not drawn yet: a failed read cannot collide,
     * at most relabel later. Never waits on Custom Tabs' script.
     */
    function refreshCustomTabCount(): void {
        if (customTabsFetching) return;
        // Only a definite "not installed" skips: /Plugins leaves the flag unset for non-admins.
        if (JE.hasCustomTabs === false) { setCustomTabCount(0); return; }
        const client = readClient();
        if (!client) return;
        const owner = scope;
        customTabsFetching = true;
        const request = (async () => client.fetch({
            url: client.getUrl('CustomTabs/Config'), type: 'GET', dataType: 'json', headers: { accept: 'application/json' }
        }))();
        request.then(configs => Array.isArray(configs) ? configs.length : 0, () => customTabCount || 0).then(count => {
            // A reply for a previous account/server cannot place this one's tabs.
            if (owner !== scope) return;
            customTabsFetching = false;
            setCustomTabCount(count);
        });
    }

    function highestForeignIndex(slider: Element, root: Element): number {
        let max = Math.max(1, (customTabCount || 0) + 1);
        const consider = (index: number | null): void => { if (index !== null && !isNaN(index) && index > max) max = index; };
        slider.querySelectorAll('.emby-tab-button').forEach(el => { if (!isOwnSlot(el)) consider(slotIndex(el)); });
        root.querySelectorAll('.tabContent').forEach(el => { if (!isOwnSlot(el)) consider(slotIndex(el)); });
        document.querySelectorAll('a[href*="#/home?"], a[href*="#/home.html?"]').forEach(el => {
            if (el.closest(`[id^="${OWN_ID_PREFIX}"]`)) return;
            consider(linkedTabIndex(el.getAttribute('href') || ''));
        });
        return max;
    }

    /** Relabel a placed tab in place (content and listeners survive); Jellyfin's selection record follows. */
    function relabel(entry: NativeTabEntry, index: number): void {
        const previous = entry.index;
        entry.index = index;
        const btn = document.getElementById(OWN_ID_PREFIX + 'btn-' + entry.id);
        const panel = document.getElementById(OWN_ID_PREFIX + 'panel-' + entry.id);
        btn?.setAttribute('data-index', String(index));
        panel?.setAttribute('data-index', String(index));
        if (previous == null) return;
        const tabs = document.querySelector('[is="emby-tabs"]');
        if (isTabs(tabs) && btn?.classList.contains('emby-tab-button-active') && tabs.selectedTabIndex === previous) tabs.selectedTabIndex = index;
        console.log(`${LOG} "${entry.title}" moved from index ${previous} to ${index} (another tab now uses ${previous})`);
    }

    /** The tab's name in place: its button and its link keep their focus and their place. */
    function rename(entry: NativeTabEntry, title: string): void {
        if (entry.title === title) return;
        entry.title = title;
        const label = document.querySelector(`#${OWN_ID_PREFIX}btn-${entry.id} > .emby-button-foreground`);
        if (label) label.textContent = title;
        const link = headerButton(JE, OWN_ID_PREFIX + 'link-' + entry.id);
        if (link) link.title = title;
    }

    function createReservedSlot(kind: 'btn' | 'panel', index: number): HTMLElement {
        let el: HTMLElement;
        if (kind === 'btn') {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'emby-tab-button hide';
            button.tabIndex = -1;
            button.setAttribute('aria-hidden', 'true');
            el = button;
        } else {
            el = document.createElement('div');
            el.className = 'tabContent pageTabContent';
        }
        el.id = RESERVED_ID_PREFIX + kind + '-' + index;
        el.setAttribute('data-index', String(index));
        return el;
    }

    /**
     * Make positions match indices in one list. Unfilled indices below ours get a hidden
     * placeholder; placeholders something real now fills are dropped; tabs from index 2
     * up are kept in index order after Favorites. Home(0)/Favorites(1) never move.
     * Idempotent. Returns whether anything changed.
     */
    function alignSlots(container: HTMLElement, kind: 'btn' | 'panel', lastIndex: number): boolean {
        const selector = kind === 'btn' ? '.emby-tab-button' : '.tabContent';
        const items = (): Element[] => [...container.querySelectorAll(selector)].filter(el => el.parentElement === container);
        let changed = false;
        const claimed = new Set<number>();
        for (const el of items()) if (!isOwnSlot(el)) claimed.add(slotIndex(el));
        for (const entry of entries) if (entry.index != null) claimed.add(entry.index);
        for (const el of items()) {
            if (el.id.indexOf(RESERVED_ID_PREFIX) !== 0) continue;
            const index = slotIndex(el);
            if (claimed.has(index) || index >= lastIndex) { el.remove(); changed = true; }
        }
        for (let i = 2; i < lastIndex; i++) {
            if (claimed.has(i)) continue;
            // A slot left behind in a cached Home page moves over, like our panels do.
            const slot = document.getElementById(RESERVED_ID_PREFIX + kind + '-' + i);
            if (slot && slot.parentElement === container) continue;
            container.appendChild(slot || createReservedSlot(kind, i));
            changed = true;
        }
        const all = items();
        if (all.some(el => isNaN(slotIndex(el)))) return changed;
        const head = all.filter(el => slotIndex(el) < 2);
        const tabs = all.filter(el => slotIndex(el) >= 2);
        const sorted = tabs.slice().sort((x, y) => slotIndex(x) - slotIndex(y) || tabs.indexOf(x) - tabs.indexOf(y));
        let ref: Element | null = head[head.length - 1] ?? null;
        for (const el of sorted) {
            const target: Element | null = ref ? ref.nextElementSibling : container.firstElementChild;
            if (target !== el) { container.insertBefore(el, target); changed = true; }
            ref = el;
        }
        return changed;
    }

    function mount(entry: NativeTabEntry, panel: HTMLElement): void {
        try { entry.onMount(panel); }
        catch (error) { console.error(`${LOG} "${entry.title}" failed to mount:`, error); }
    }

    /** What opens a tab has its page made ready: as the pointer or the focus reaches it, and at the press. */
    function opens(opener: HTMLElement, entry: NativeTabEntry): void {
        for (const type of ['pointerenter', 'pointerdown', 'focus', 'click']) opener.addEventListener(type, () => entry.prepare?.(type === 'click'));
    }

    function ensureInjected(): void {
        if (entries.length === 0) return;
        if (!isHomeHash(hash())) {
            linkFromElsewhere();
            return;
        }
        syncScope();
        const slider = document.querySelector<HTMLElement>('.emby-tabs-slider');
        const root = getTabsRoot();
        if (!slider || !root) return;
        if (slider !== checkedSlider) {
            checkedSlider = slider;
            refreshCustomTabCount();
        }
        const tabsElement = slider.closest('[is="emby-tabs"]');
        watchUserTabChanges(isTabs(tabsElement) ? tabsElement : null);
        // Optional config is only a hint. Place from live foreign claims now;
        // a late count or added foreign tab triggers relabeling below.
        // A hung optional request must never block JE's own navigation.

        let addedTabButton = false;
        let nextIndex = highestForeignIndex(slider, root) + 1;
        for (const entry of entries) {
            // Contiguous from the first free index, in registration order.
            const index = nextIndex++;
            if (entry.index !== index) relabel(entry, index);
            if (!document.getElementById(OWN_ID_PREFIX + 'btn-' + entry.id)) {
                const btn = createCustomElement('button', 'emby-button');
                btn.type = 'button';
                btn.id = OWN_ID_PREFIX + 'btn-' + entry.id;
                btn.classList.add('emby-tab-button');
                btn.setAttribute('data-index', String(entry.index));
                const label = document.createElement('div');
                label.className = 'emby-button-foreground';
                label.textContent = entry.title;
                btn.appendChild(label);
                opens(btn, entry);
                slider.appendChild(btn);
                addedTabButton = true;
                console.log(`${LOG} added tab button "${entry.title}" at data-index=${entry.index}`);
            }
            const existing = document.getElementById(OWN_ID_PREFIX + 'panel-' + entry.id);
            if (!existing) {
                const panel = document.createElement('div');
                panel.id = OWN_ID_PREFIX + 'panel-' + entry.id;
                panel.className = 'tabContent pageTabContent';
                panel.setAttribute('data-index', String(entry.index));
                root.appendChild(panel);
                mount(entry, panel);
            } else if (existing.parentElement !== root) {
                existing.classList.remove('is-active');
                root.appendChild(existing);
            }
        }
        const lastIndex = entries[entries.length - 1]?.index ?? 0;
        if (alignSlots(slider, 'btn', lastIndex)) addedTabButton = true;
        alignSlots(root, 'panel', lastIndex);
        // Read all visibilities first so the reads share one layout.
        for (const entry of entries) {
            const btn = document.getElementById(OWN_ID_PREFIX + 'btn-' + entry.id);
            if (btn) isTabButtonVisible(btn, entry.id);
        }
        entries.forEach(ensureDiscoverable);
        // emby-tabs' scroller caches tab geometry at init; recompute after adding buttons.
        if (addedTabButton) {
            const tabs = document.querySelector('[is="emby-tabs"]');
            if (isTabs(tabs)) tabs.refresh?.();
        }
        syncDeepLink(slider, root);
    }

    /** Header-tray group of fallback links plus a trailing separator; `order: -1` renders it first. */
    function getOrCreateGroup(headerRight: HTMLElement): HTMLElement {
        const existing = document.getElementById('je-native-tabs-group');
        if (existing) return existing;
        const group = document.createElement('div');
        group.id = 'je-native-tabs-group';
        group.style.cssText = 'display:flex;align-items:center;order:-1;';
        const separator = document.createElement('span');
        separator.id = 'je-native-tabs-separator';
        separator.setAttribute('aria-hidden', 'true');
        separator.style.cssText = 'display:inline-block;width:1px;height:1.4em;margin:0 0.5em;background:rgba(255,255,255,0.3);';
        group.appendChild(separator);
        headerRight.appendChild(group);
        return group;
    }
    function removeGroupIfEmpty(): void {
        const group = headerButton(JE, 'je-native-tabs-group');
        if (group && group.children.length <= 1) group.remove();
    }

    /** offsetParent forces layout; reuse a recent answer across mutation bursts. */
    function isTabButtonVisible(btn: HTMLElement, id: string): boolean {
        const cached = visibilityCache[id];
        const now = Date.now();
        if (cached && cached.btn === btn && now - cached.ts < 1000) return cached.visible;
        const visible = btn.offsetParent !== null;
        visibilityCache[id] = { btn, ts: now, visible };
        return visible;
    }

    /** The links on a page opened by its address, where no Home was drawn yet that adds them. Only the modern layout has links: its header is Material UI's, as the dashboard's is in every layout. */
    function linkFromElsewhere(): void {
        if (stripHidden === false || entries.every(entry => document.getElementById(OWN_ID_PREFIX + 'link-' + entry.id))) return;
        // (The dashboard's class comes after its header and goes after its address.)
        if (document.querySelector('.MuiToolbar-root') && !document.body.classList.contains('dashboardDocument') && !/^#\/(dashboard|metadata|configurationpage)/.test(hash())) entries.forEach(ensureDiscoverable);
    }

    /** A header-tray deep link when the strip's button is hidden (12.x modern layout); none when it is visible. */
    function ensureDiscoverable(entry: NativeTabEntry): void {
        const btn = document.getElementById(OWN_ID_PREFIX + 'btn-' + entry.id);
        const linkId = OWN_ID_PREFIX + 'link-' + entry.id;
        if (btn) stripHidden = !isTabButtonVisible(btn, entry.id);
        if (btn && !stripHidden) {
            document.getElementById(linkId)?.remove();
            removeGroupIfEmpty();
            return;
        }
        if (document.getElementById(linkId)) return;
        const headerRight = JE.helpers.getHeaderButtonTray?.();
        if (!headerRight) return;
        // getHeaderButtonTray can reconnect existing links after React replaces its toolbar.
        if (document.getElementById(linkId)) return;
        const group = getOrCreateGroup(headerRight);
        const separator = document.getElementById('je-native-tabs-separator');
        const link = createCustomElement('button', 'paper-icon-button-light');
        link.id = linkId;
        link.type = 'button';
        link.classList.add('headerButton', 'headerButtonRight', 'paper-icon-button-light');
        link.title = entry.title;
        const icon = document.createElement('i');
        icon.className = 'material-icons';
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = entry.icon || 'tab';
        link.appendChild(icon);
        opens(link, entry);
        link.addEventListener('click', () => { openTab(entry); });
        group.insertBefore(link, separator);
        console.log(`${LOG} tab button for "${entry.title}" is hidden (experimental layout), added header-tray fallback link`);
    }

    /**
     * Opens a tab from its header link. On Home the tab is there already: it is selected at once and the address
     * follows after that frame, because Jellyfin's router first draws its header anew. The router has to be told:
     * jellyfin-web's dialogs push the address it knows.
     */
    function openTab(entry: NativeTabEntry): void {
        // Before Home was drawn the place is not known: one that no other plugin's tab has. Home corrects it by the tab's id.
        const index = entry.index ?? entries.indexOf(entry) + 100;
        const target = deepLinkHash(hash(), index, entry.id);
        const root = isHomeHash(hash()) ? getTabsRoot() : null;
        if (!root || !selectTab(index, root)) { window.location.hash = target; return; }
        const from = hash();
        JE.core.dom.afterNextPaint(() => { if (hash() === from) window.location.hash = target; });
    }

    /** Selects one of our tabs. Whether position `index` holds it. */
    function selectTab(index: number, root: HTMLElement): boolean {
        const tabs = document.querySelector('[is="emby-tabs"]');
        if (!isTabs(tabs) || !tabs.selectedIndex) return false;
        const btn = tabs.querySelectorAll('.emby-tab-button')[index];
        const panel = root.querySelectorAll<HTMLElement>('.tabContent')[index];
        if (!btn || !panel || slotIndex(btn) !== index || slotIndex(panel) !== index) return false;
        selectingTab = true;
        try { tabs.selectedIndex(index); }
        finally { selectingTab = false; }
        return true;
    }

    /**
     * A user's own tab pick (click, key, swipe) spends the URL's deep link, even when it
     * was never fully applied. Jellyfin's own selection picks the URL's tab without input;
     * ours are flagged. Whoever picks one of ours, it shows blocks where its page will be until that has been drawn.
     */
    function watchUserTabChanges(tabs: TabsElement | null): void {
        if (!tabs || tabs === watchedTabs) return;
        watchedTabs = tabs;
        tabs.addEventListener('beforetabchange', event => {
            const picked = parseInt(String(event instanceof CustomEvent ? event.detail?.selectedTabIndex : undefined), 10);
            const place = document.querySelector(`#${OWN_ID_PREFIX}panel-${entries.find(entry => entry.index === picked)?.id} > :empty:first-child`);
            const blocks = place && JE.core.ui?.skeletonGrid?.(12);
            if (blocks) place.append(blocks);
            if (selectingTab) return;
            const urlIndex = parseInt(hashParam(hash(), 'tab') ?? '', 10);
            if (picked !== (isNaN(urlIndex) ? 0 : urlIndex) || Date.now() - lastTabStripInput < 1000) userPickedHash = linkOf(hash());
        });
        // tabchange fires once the index is recorded; the highlight may follow in the same task.
        tabs.addEventListener('tabchange', event => {
            const picked = parseInt(String(event instanceof CustomEvent ? event.detail?.selectedTabIndex : undefined), 10);
            setTimeout(() => { clearStraySelection(tabs, picked); syncBackdrop(); }, 0);
        });
    }

    /** Jellyfin only deactivates the previous tab; keep exactly the selected button and panel active. */
    function clearStraySelection(tabs: TabsElement, index: number): void {
        const root = getTabsRoot();
        if (!root || isNaN(index) || tabs.selectedIndex?.() !== index) return;
        const btn = tabs.querySelectorAll('.emby-tab-button')[index];
        const panel = root.querySelectorAll('.tabContent')[index];
        if (!btn || !panel || slotIndex(btn) !== index || slotIndex(panel) !== index) return;
        if (!btn.classList.contains('emby-tab-button-active') || !panel.classList.contains('is-active')) return;
        root.querySelectorAll('.tabContent.is-active').forEach(el => { if (el !== panel) el.classList.remove('is-active'); });
        tabs.querySelectorAll('.emby-tab-button-active').forEach(el => { if (el !== btn) el.classList.remove('emby-tab-button-active'); });
    }

    /**
     * Finish what a `?tab=N` link asks for. `jeTab=<id>` wins over a stale `tab=N`, which
     * is rewritten in place first. Jellyfin selects N before injected buttons exist and
     * stops half way; any N >= 2 is completed once position N really is tab N.
     */
    function syncDeepLink(slider: HTMLElement, root: HTMLElement): void {
        const wantedId = hashParam(hash(), DEEP_LINK_PARAM);
        let wantedIndex = parseInt(hashParam(hash(), 'tab') ?? '', 10);
        // Our links always carry tab=N (N >= 2) beside jeTab. Without it the user is on Home or Favorites and
        // a header script (KefinTweaks' header tabs) kept the old jeTab in the URL: following it would pull
        // them back to the tab they just left.
        const linkedToOwnTab = !isNaN(wantedIndex) && wantedIndex >= 2;
        const entry = wantedId != null && linkedToOwnTab ? entries.find(e => e.id === wantedId) : undefined;
        if (entry && entry.index != null && entry.index !== wantedIndex) {
            // Rewrite rather than navigate: a router navigation builds a new Home page.
            const staleHash = hash();
            // Only the tab's own pairs are corrected: the others (the Recommendations category open on it, its
            // filters) stay, the filters' fragment after the query too (discovery/address.ts).
            const mark = staleHash.indexOf('#', 1);
            const fragment = mark < 0 ? '' : staleHash.slice(mark);
            const query = mark < 0 ? staleHash : staleHash.slice(0, mark);
            const others = (query.split('?')[1] || '').split('&').filter(pair => pair !== '' && !/^(?:tab|jeTab)=/.test(pair));
            // replaceState notifies JE navigation synchronously; ours clears rewrittenHash once seen.
            const freshHash = deepLinkHash(staleHash, entry.index, entry.id) + others.map(pair => '&' + pair).join('') + fragment;
            rewrittenHash = linkOf(freshHash);
            history.replaceState(history.state, '', window.location.pathname + window.location.search + freshHash);
            wantedIndex = entry.index;
            if (userPickedHash === linkOf(staleHash)) userPickedHash = linkOf(freshHash);
            // Our tab moved after the link was already followed: only the URL needed updating.
            const ownPanel = document.getElementById(OWN_ID_PREFIX + 'panel-' + entry.id);
            if (appliedDeepLink && appliedDeepLink.hash === linkOf(staleHash) && appliedDeepLink.panel === ownPanel) {
                appliedDeepLink.hash = linkOf(hash());
                appliedDeepLink.btn = document.getElementById(OWN_ID_PREFIX + 'btn-' + entry.id);
            }
        }
        // Home(0) and Favorites(1) exist before Jellyfin selects, so they always complete.
        if (isNaN(wantedIndex) || wantedIndex < 2) return;
        if (userPickedHash === linkOf(hash())) return;
        const found = slider.closest('[is="emby-tabs"]') || document.querySelector('[is="emby-tabs"]');
        const tabs = isTabs(found) ? found : null;
        const btn = tabs?.querySelectorAll('.emby-tab-button')[wantedIndex];
        const panel = root.querySelectorAll<HTMLElement>('.tabContent')[wantedIndex];
        const select = tabs?.selectedIndex?.bind(tabs);
        if (!tabs || !select || !btn || !panel || slotIndex(btn) !== wantedIndex || slotIndex(panel) !== wantedIndex) return;
        const current = linkOf(hash());
        // Consume a deep link once per page/header; reapplying it would undo a later click.
        if (appliedDeepLink && appliedDeepLink.hash === current && appliedDeepLink.root === root &&
            appliedDeepLink.panel === panel && appliedDeepLink.tabs === tabs) {
            // A different button at the position only needs its highlight finished, while
            // that tab is still selected. selectedIndex() lags a click by 120 ms.
            const stillSelected = select() === wantedIndex && panel.classList.contains('is-active') &&
                ![...tabs.querySelectorAll('.emby-tab-button-active')].some(el => el !== btn);
            if (appliedDeepLink.btn === btn || !stillSelected) {
                appliedDeepLink.btn = btn;
                return;
            }
        }
        // Jellyfin's same-index path leaves the old highlight and panel; a second highlight
        // would make the next click on it a no-op.
        const strays = (): Element[] => [...root.querySelectorAll('.tabContent.is-active')].filter(el => el !== panel)
            .concat([...tabs.querySelectorAll('.emby-tab-button-active')].filter(el => el !== btn));
        const isApplied = (): boolean => select() === wantedIndex && panel.classList.contains('is-active') &&
            btn.classList.contains('emby-tab-button-active') && strays().length === 0;
        if (!isApplied()) {
            selectTab(wantedIndex, root);
            strays().forEach(el => el.classList.remove('is-active', 'emby-tab-button-active'));
        }
        if (isApplied()) appliedDeepLink = { hash: current, root, panel, tabs, btn };
    }

    function removeBorrowedBackdrop(): void {
        const bg = document.querySelector('.backgroundContainer');
        const holder = document.querySelector('.backdropContainer');
        const mine = holder?.querySelector('.je-backdrop');
        if (!bg || !holder || !mine) return;
        mine.remove();
        // Only drop the class if no Jellyfin backdrop took over meanwhile.
        const other = [...holder.querySelectorAll<HTMLElement>('.backdropImage')].some(el => el.style.backgroundImage);
        if (!other) bg.classList.remove('withBackdrop');
    }

    /**
     * Jellyfin only paints a backdrop for tabs it knows. While one of our pages is the
     * active tab, borrow a random library backdrop of the signed-in user; take it away
     * once it no longer is.
     */
    function syncBackdrop(): void {
        const bg = document.querySelector('.backgroundContainer');
        const holder = document.querySelector('.backdropContainer');
        if (!bg || !holder) return;
        syncScope();
        // Off Home the answer is not needed, and the query would walk the hidden Home page jellyfin-web keeps, on every DOM change there.
        const onOurPage = isHomeHash(hash())
            && !!document.querySelector('#indexPage .tabContent.is-active .jellyfinenhanced, #indexPage .tabContent.is-active .sections.bookmarks');
        lowerBackdrops(holder, onOurPage);
        if (!onOurPage) { removeBorrowedBackdrop(); return; }
        // Jellyfin clears the backdrop on every tab change, so withBackdrop says whether it shows.
        if (!watchedBackgrounds.has(bg)) {
            watchedBackgrounds.add(bg);
            const observer = new MutationObserver(syncBackdrop);
            observer.observe(bg, { attributes: true, attributeFilter: ['class'] });
            observer.observe(holder, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
        }
        if (bg.classList.contains('withBackdrop')) return;
        const borrowed = backdrop;
        if (borrowed && isSameIdentity(borrowed.owner, scope)) {
            holder.querySelector('.je-backdrop')?.remove();
            const el = document.createElement('div');
            el.className = 'backdropImage displayingBackdropImage je-backdrop';
            // displayingBackdropImage's z-index would lift it over the page's dimming overlay.
            el.style.zIndex = 'auto';
            el.style.backgroundImage = `url("${borrowed.url}")`;
            holder.appendChild(el);
            bg.classList.add('withBackdrop');
            return;
        }
        if (backdropLoading || (backdropMissedAt !== null && Date.now() - backdropMissedAt < BACKDROP_RETRY)) return;
        const client = readClient();
        if (!client) return;
        const owner = scope;
        backdropLoading = true;
        // Without a backdrop now, none was found: this runs again on every change of the page.
        const finish = (): void => {
            if (owner !== scope) return;
            backdropLoading = false;
            backdropMissedAt = backdrop ? null : Date.now();
        };
        const stale = (): boolean => owner !== scope || !isSameIdentity(owner, ownerNow());
        (async () => {
            // One kind at a time and without the count: asked for both, Jellyfin goes through the whole library, for
            // seconds in a large one and just as the page asks for its own data.
            for (const kind of Math.random() < 0.5 ? ['Movie', 'Series'] : ['Series', 'Movie']) {
                const found = readBackdrop(await client.getItems(client.getCurrentUserId(), {
                    SortBy: 'Random', Limit: 1, Recursive: true, IncludeItemTypes: kind, ImageTypes: 'Backdrop', EnableTotalRecordCount: false
                }));
                if (found || stale()) return found;
            }
            return null;
        })().then(found => {
            // Another account's library must never decorate this one's page.
            if (!found || stale()) return;
            backdrop = { owner, url: client.getImageUrl(found.id, { type: 'Backdrop', tag: found.tag, maxWidth: 1920, quality: 70 }) };
            finish();
            syncBackdrop();
        }).catch(() => { /* a backdrop is decoration only */ }).then(finish);
    }

    function scheduleInject(): void {
        if (injectPending) return;
        injectPending = true;
        JE.core.dom.afterNextPaint(() => {
            injectPending = false;
            ensureInjected();
            syncBackdrop();
        });
    }

    const facade: NativeTabsFacade = {
        /** Register a self-contained Home tab. Registered again it stays as it is, but for its title: that may be in another language now. */
        register(id, title, onMount, icon, prepare) {
            const known = entries.find(e => e.id === id);
            if (known) { rename(known, title); return; }
            entries.push({ id, title, onMount, icon, index: null, prepare });
            scheduleInject();
        },
        unregister(id) {
            entries = entries.filter(e => e.id !== id);
            delete visibilityCache[id];
            document.getElementById(OWN_ID_PREFIX + 'btn-' + id)?.remove();
            document.getElementById(OWN_ID_PREFIX + 'panel-' + id)?.remove();
            headerButton(JE, OWN_ID_PREFIX + 'link-' + id)?.remove();
            removeGroupIfEmpty();
        }
    };

    /**
     * Jellyfin treats every Home URL (`?tab=N` included) as the start page, so Back on one of our tabs exits the
     * app. When the router cannot go back, Back closes our window or selects the Home tab instead, and the app
     * exits as usual from there. Whether Back was handled here.
     */
    function backWithinJe(): boolean {
        const router = host.Emby?.Page;
        if (typeof router?.canGoBack === 'function' && router.canGoBack()) return false;
        // They close on popstate, but this Back never reaches history on a Home URL.
        if (JE.core.ui?.onWindowStep?.() || document.querySelector(ON_POPSTATE)) { history.back(); return true; }
        // The category page closes by its own back arrow, which returns to the tab on a page its address opened.
        const category = document.querySelector<HTMLElement>(CATEGORY_BACK);
        if (category) { category.click(); return true; }
        const active = isHomeHash(hash()) ? getTabsRoot()?.querySelector('.tabContent.pageTabContent.is-active') : null;
        const home = document.querySelector<HTMLElement>('.emby-tabs-slider .emby-tab-button[data-index="0"]');
        if (!active || !home || !isOwnSlot(active)) return false;
        // The URL still says ?tab=N. Spend that deep link now: Jellyfin reports the tab change
        // only ~120 ms after the click, and syncDeepLink would select N again.
        userPickedHash = linkOf(hash());
        home.click();
        return true;
    }
    /**
     * The Android app's Back calls NavigationHelper.goBack(), which exits by itself when the router cannot go
     * back. The app injects NavigationHelper; no other client has it.
     */
    function wrapAppBack(): boolean {
        const nav = host.NavigationHelper;
        const original = nav?.goBack;
        if (!nav || typeof original !== 'function') return false;
        if (original.jeTabsBack) return true;
        const back: AppBack = function (this: unknown, ...args: unknown[]): unknown {
            if (backWithinJe()) return undefined;
            return original.apply(this, args);
        };
        back.jeTabsBack = true;
        nav.goBack = back;
        return true;
    }
    /** The app may define NavigationHelper after its page scripts: no event announces it, so look again for a bounded while. */
    function watchAppBack(attempt = 0): void {
        if (wrapAppBack()) return;
        if (attempt < APP_BACK_MAX_POLLS) setTimeout(() => watchAppBack(attempt + 1), APP_BACK_POLL_MS);
    }

    /**
     * A TV remote's Back is a key that exits the app on Home. This bubble listener runs before Jellyfin's, which
     * skips default-prevented keys. Left alone while a window is open: they handle it.
     */
    function onTvBack(event: KeyboardEvent): void {
        if (event.defaultPrevented || !JE.core.ui?.isTvLayout?.() || !isTvBackKey(event)) return;
        if (document.querySelector(BACK_TAKERS) || document.body.classList.contains('jellyseerr-modal-is-open')) return;
        if (!backWithinJe()) return;
        event.preventDefault();
        JE.core.ui.swallowTvBack?.();
    }

    function noteTabStripInput(event: Event): void {
        if (event.isTrusted && event.target instanceof Element && event.target.closest('[is="emby-tabs"]')) lastTabStripInput = Date.now();
    }

    function start(): void {
        document.addEventListener('pointerdown', noteTabStripInput, { capture: true, passive: true });
        document.addEventListener('keydown', noteTabStripInput, { capture: true, passive: true });
        watchAppBack();
        // Tracked with its own lifetime (observeTabContainers tears 'native-tabs' down), so teardownAll() can remove it.
        const tvBack = new AbortController();
        JE.core.lifecycle?.register('native-tabs-tv-back').track(tvBack);
        document.addEventListener('keydown', onTvBack, { signal: tvBack.signal });
        // A replacement Home root can arrive hidden and be revealed after the view event.
        JE.helpers.observeTabContainers('native-tabs', '.tabContent.pageTabContent[data-index="0"]', scheduleInject);
        // Every navigation (hashchange, popstate and pushState).
        JE.core.navigation.onNavigate(() => {
            if (linkOf(hash()) !== rewrittenHash) {
                appliedDeepLink = null;
                userPickedHash = null;
            }
            rewrittenHash = null;
            scheduleInject();
        });
        JE.core.navigation.onViewPage(scheduleInject, { fetchItem: false });
        JE.session?.onUserChange('native-tabs', () => {
            appliedDeepLink = null;
            userPickedHash = null;
            visibilityCache = {};
            syncScope();
            scheduleInject();
        });
    }

    return { facade, start };
}
