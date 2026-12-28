import { assetVersion, pluginVersion } from '../../../host/admin-config-host';
import { setHash, slugOf } from './address';
import { trapTab } from './focus';
import type { MountLifecycle } from './lifecycle';
import { syncMirrors } from './mirrors';

/** Sidebar groups. Tabs not listed (e.g. ones added by Custom Tabs) stay at the end, ungrouped. */
const NAV_GROUPS: ReadonlyArray<readonly [string, readonly string[]]> = [
    ['Appearance', ['display', 'media-tags', 'elsewhere']],
    ['Behaviour', ['playback', 'pages', 'extras', 'keyboard']],
    ['Connections', ['services', 'seerr', 'arr']],
    ['Server', ['admin']],
    ['About', ['about', 'docs']],
];

const textOf = (element: Element): string => Array.from(element.childNodes).filter(node => node.nodeType === 3).map(node => node.textContent).join('').trim();

export function sectionTitle(fieldset: Element): string {
    const legend = fieldset.querySelector(':scope > legend');
    return legend ? textOf(legend) : '';
}

/** Focus mode: picking a card (or a group inside it) in the sidebar shows only that on screen; picking the tab itself shows everything. */
function showAll(tab: Element | null): void {
    if (!tab) return;
    const button = document.querySelector('.jellyfin-tab-button[data-tab="' + tab.id + '"]');
    // Media Tags marks its open section itself.
    if (button?.nextElementSibling && !button.nextElementSibling.hasAttribute('data-je-mt-tree')) button.nextElementSibling.querySelectorAll('.jea-nav-leaf.on').forEach(leaf => leaf.classList.remove('on'));
    tab.classList.remove('jea-focused');
    setHash('card', null);
    tab.querySelectorAll(':scope > fieldset.jea-focus').forEach(fieldset => fieldset.classList.remove('jea-focus'));
}

function focusCard(tab: Element, card: Element, group?: HTMLDetailsElement): void {
    tab.classList.add('jea-focused');
    tab.querySelectorAll(':scope > fieldset').forEach(fieldset => fieldset.classList.toggle('jea-focus', fieldset === card));
    if (group) {
        card.querySelectorAll<HTMLDetailsElement>('.jea-group').forEach(other => { other.open = other === group; });
        group.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }
}

/** Each sidebar group link of the last mount with the group it opens, so it can follow whether its card shows the group. */
let groupLinks: Array<{ readonly link: HTMLElement; readonly group: HTMLDetailsElement }> = [];

/**
 * Hide the sidebar link of a group its card hides: inside a showIf condition that is false, or after the main toggle
 * of a card that is off (upstream 1952fa31). Search mode shows every group but hides the sidebar, so it needs nothing.
 */
export function syncTree(): void {
    groupLinks.forEach(({ link, group }) => {
        const hidden = !!group.closest('.jea-dep-hidden') || !!(group.closest('.jea-off') && group.closest('.jea-sub'));
        if (link.hidden !== hidden) link.hidden = hidden;
    });
}

function topGroups(card: Element): HTMLDetailsElement[] {
    return Array.from(card.querySelectorAll<HTMLDetailsElement>('.jea-group')).filter(group => !group.parentElement?.closest('.jea-group'));
}

/**
 * Sidebar tree: under the active tab, one link per card on that tab. Clicking jumps to the card; the one in view is
 * highlighted. Returns what adds a tab's tree, once its cards are drawn.
 */
function createTrees(bar: Element, lifecycle: MountLifecycle): (tab: HTMLElement) => void {
    const { signal } = lifecycle;
    const links: typeof groupLinks = [];
    groupLinks = links;
    lifecycle.onDispose(() => { if (groupLinks === links) groupLinks = []; });
    const search = document.getElementById('settingsSearchInput');
    if (search instanceof HTMLInputElement) {
        search.addEventListener('input', () => {
            if (search.value) document.querySelectorAll('.jellyfin-tab-content.jea-focused').forEach(showAll);
        }, { signal });
    }
    return tab => {
        const button = Array.from(bar.querySelectorAll<HTMLElement>('.jellyfin-tab-button')).find(each => each.dataset.tab === tab.id);
        if (!button) return;
        button.addEventListener('click', () => showAll(tab), { signal });
        const cards = Array.from(tab.querySelectorAll(':scope > fieldset')).filter(card => sectionTitle(card));
        if (cards.length < 2) return;
        const tree = document.createElement('div');
        tree.className = 'jea-nav-tree';
        const open = (action: () => void): void => {
            if (button.classList.contains('active')) action();
            else { button.click(); lifecycle.timeout(action, 350); }
        };
        const mark = (leaf: Element, sub?: Element): void => {
            tree.querySelectorAll('.jea-nav-leaf').forEach(other => other.classList.toggle('on', other === leaf || other === sub));
        };
        cards.forEach(card => {
            const link = document.createElement('a');
            link.href = '#';
            link.className = 'jea-nav-leaf';
            link.textContent = sectionTitle(card);
            link.addEventListener('click', event => {
                event.preventDefault();
                open(() => { focusCard(tab, card); mark(link); setHash('card', slugOf(link.textContent)); });
            }, { signal });
            tree.appendChild(link);
            const groups = topGroups(card);
            if (groups.length >= 2) {
                const sub = document.createElement('div');
                sub.className = 'jea-nav-subtree';
                groups.forEach(group => {
                    const subLink = document.createElement('a');
                    subLink.href = '#';
                    subLink.className = 'jea-nav-leaf jea-nav-sub';
                    subLink.textContent = (group.querySelector(':scope > summary')?.textContent ?? '').trim();
                    links.push({ link: subLink, group });
                    subLink.addEventListener('click', event => {
                        event.preventDefault();
                        open(() => { focusCard(tab, card, group); mark(link, subLink); setHash('card', slugOf(link.textContent)); });
                    }, { signal });
                    sub.appendChild(subLink);
                });
                tree.appendChild(sub);
            }
        });
        button.after(tree);
    };
}

/**
 * Show the card an address names (by slugOf its title) on the tab of the given sidebar button, as its sidebar entry
 * does. Only that tab's cards are looked at, so a card named for another tab opens nothing.
 */
export function openCard(button: Element | null | undefined, slug: string | null | undefined): void {
    const tree = button?.nextElementSibling;
    if (!slug || !tree || !tree.classList.contains('jea-nav-tree')) return;
    Array.from(tree.querySelectorAll<HTMLElement>(':scope > .jea-nav-leaf')).find(leaf => slugOf(leaf.textContent) === slug)?.click();
}

/**
 * Turn the horizontal tab strip into a grouped sidebar (a menu on phones). Moves existing nodes, so the
 * page's own tab, drag and search handlers keep working; they all look elements up by selector.
 * @returns What adds the sidebar entries of a tab's cards, once they are drawn.
 */
export function mountShell(lifecycle: MountLifecycle): (tab: HTMLElement) => void {
    const { signal } = lifecycle;
    const bar = document.querySelector<HTMLElement>('.je-tab-bar');
    const header = document.querySelector('.je-sticky-header');
    const form = document.getElementById('JellyfinEnhancedForm');
    const parent = header?.parentNode;
    if (!bar || !header || !parent || !form || document.querySelector('.jea-layout')) return () => {};
    const layout = document.createElement('div');
    layout.className = 'jea-layout';
    const nav = document.createElement('nav');
    nav.className = 'jea-nav';
    nav.setAttribute('aria-label', 'Settings sections');
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'jea-nav-toggle';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.innerHTML = '<i class="material-icons" aria-hidden="true">menu</i><span class="jea-nav-current"></span>';
    const main = document.createElement('div');
    main.className = 'jea-main';
    // The page's cache key is the running build's; the script tag may be from before an update.
    const version = assetVersion() || pluginVersion();
    const title = header.querySelector('h2.sectionTitle');
    if (version && version.includes('.') && title && !title.querySelector('.jea-ver')) {
        const chip = document.createElement('span');
        chip.className = 'jea-ver';
        chip.textContent = 'v' + version.split('-')[0];
        title.appendChild(chip);
    }
    parent.insertBefore(layout, header.nextSibling);
    layout.append(nav, main);
    nav.append(toggle, bar);
    while (layout.nextSibling) main.appendChild(layout.nextSibling);

    // Insert a heading before each group's first tab and gather the group's other tabs after it, in listed order.
    NAV_GROUPS.forEach(([name, ids]) => {
        const buttons = ids.flatMap(id => {
            const button = bar.querySelector('[data-tab="' + id + '"]');
            return button ? [button] : [];
        });
        if (!buttons.length) return;
        const heading = document.createElement('div');
        heading.className = 'jea-nav-group';
        heading.textContent = name;
        bar.appendChild(heading);
        buttons.forEach(button => bar.appendChild(button));
    });
    // Overview (and anything unlisted) goes first.
    const grouped = new Set(NAV_GROUPS.flatMap(group => group[1]));
    Array.from(bar.querySelectorAll<HTMLElement>('.jellyfin-tab-button')).reverse().forEach(button => {
        if (!grouped.has(button.dataset.tab ?? '')) bar.prepend(button);
    });

    // Phone drawer: dimmed backdrop, a header with a close button, and the page behind is locked while it is open.
    const backdrop = document.createElement('div');
    backdrop.className = 'jea-nav-backdrop';
    nav.appendChild(backdrop);
    const head = document.createElement('div');
    head.className = 'jea-drawer-head';
    head.innerHTML = '<span>Settings</span><button type="button" class="jea-drawer-close" aria-label="Close menu"><i class="material-icons" aria-hidden="true">close</i></button>';
    bar.prepend(head);

    const locked: Array<{ element: HTMLElement; previous: string }> = [];
    const scrollParent = (): Element | null => {
        for (let node = nav.parentElement; node; node = node.parentElement) {
            const overflow = getComputedStyle(node).overflowY;
            if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight) return node;
        }
        return document.scrollingElement;
    };
    const lock = (on: boolean): void => {
        if (on) {
            [scrollParent(), document.documentElement, document.body].forEach(element => {
                if (element instanceof HTMLElement && !locked.some(entry => entry.element === element)) {
                    locked.push({ element, previous: element.style.overflow });
                    element.style.overflow = 'hidden';
                }
            });
        } else {
            for (let entry = locked.pop(); entry; entry = locked.pop()) entry.element.style.overflow = entry.previous;
        }
    };
    const isOpen = (): boolean => nav.classList.contains('jea-open');
    const setOpen = (open: boolean): void => {
        const changes = open !== isOpen();
        const focusInside = bar.contains(document.activeElement);
        nav.classList.toggle('jea-open', open);
        toggle.setAttribute('aria-expanded', String(open));
        lock(open);
        if (!changes) return;
        if (open) (bar.querySelector<HTMLElement>('.jellyfin-tab-button.active') ?? head.querySelector('button'))?.focus();
        // The menu is hidden now, which would leave the keyboard nowhere.
        else if (focusInside) toggle.focus({ preventScroll: true });
    };
    // A view dropped with the drawer open must not leave the document scroll-locked.
    lifecycle.onDispose(() => lock(false));
    backdrop.addEventListener('click', () => setOpen(false), { signal });
    head.querySelector('.jea-drawer-close')?.addEventListener('click', () => setOpen(false), { signal });
    document.addEventListener('keydown', event => {
        // A dialog over the menu has the keyboard.
        if (!isOpen() || document.querySelector('.jea-dialog')) return;
        if (event.key === 'Escape') setOpen(false);
        else trapTab(event, bar);
    }, { signal });
    // Leaving the phone layout (rotate, resize) must not leave the page locked.
    window.addEventListener('resize', () => {
        if (window.innerWidth > 900 && isOpen()) setOpen(false);
    }, { signal });

    const label = (): void => {
        const active = bar.querySelector('.jellyfin-tab-button.active h3');
        const current = toggle.querySelector('.jea-nav-current');
        if (current) current.textContent = active ? textOf(active) : 'Settings';
    };
    label();
    // A tab shown without a click (restored from the session, opened by an address or a link) relabels the phone menu too.
    lifecycle.track(new MutationObserver(label)).observe(bar, { subtree: true, attributes: true, attributeFilter: ['class'] });
    toggle.addEventListener('click', () => setOpen(!isOpen()), { signal });
    // Tab clicks are handled by the page; close the phone menu after the active class has moved.
    bar.addEventListener('click', event => {
        if (event.target instanceof Element && event.target.closest('.jea-drawer-head')) return;
        lifecycle.timeout(() => { label(); setOpen(false); syncMirrors(); }, 0);
    }, { signal });
    return createTrees(bar, lifecycle);
}
