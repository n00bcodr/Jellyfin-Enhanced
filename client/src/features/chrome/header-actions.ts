import type { Live } from '../../core/live';
import type { BodyMutationCallback, ChromeSession } from './host';
import { parseHttpUrl } from '../../core/http-url';
import { pressOnce } from '../../core/ui/held-key';
import { isTvBackKey } from '../../core/ui/tv-back';
import type { WindowStep } from '../../core/ui/window-step';
import { createCustomElement } from '../shared/dom';
import { isIdle } from '../shared/idle-control';
import { isQuestionMark } from '../shared/latin-combo';
import { createPageHold } from '../shared/page-hold';

/**
 * Keeps Random handy and collapses the remaining JE actions into a More menu
 * when the complete header row will not fit. Original buttons stay mounted,
 * preserving feature listeners and state; the labeled menu activates those
 * originals. No scrolling is used.
 */
export interface HeaderActionsBridge {
    t(key: string): string;
    session: ChromeSession;
    live?: Live;
    core?: { ui?: { swallowTvBack?(): void; windowStep?: WindowStep }; navigation?: { onNavigate(callback: () => void): unknown } };
    helpers: {
        getHeaderRightContainer(): HTMLElement | null;
        addCSS(id: string, css: string): unknown;
        onBodyMutation(id: string, callback: BodyMutationCallback, options?: { outsideCards?: boolean }): unknown;
    };
    headerActions?: { getTray(): HTMLElement | null; find(id: string): HTMLElement | null };
    /** The component-group loader (js/plugin.js): what to wait for while the features of the boot are starting. */
    loader?: { starting?(): Promise<void> | null };
}

const number = (value: string): number => parseFloat(value) || 0;
const SOURCE_SELECTOR = '.headerButton:not(.je-header-launcher)';
type Side = 'left' | 'right' | 'top' | 'bottom';
const sum = (css: CSSStyleDeclaration, properties: string[]): number =>
    properties.reduce((total, property) => total + number(css.getPropertyValue(property)), 0);
const sides = (prefix: string, which: Side[], suffix = ''): string[] => which.map(side => `${prefix}-${side}${suffix}`);

/** Includes margins: themes may add spacing outside the clickable surface. */
function outerWidth(element: Element): number {
    const css = getComputedStyle(element);
    return element.getBoundingClientRect().width + number(css.marginLeft) + number(css.marginRight);
}
function contentWidth(element: Element): number {
    const css = getComputedStyle(element);
    return element.clientWidth - number(css.paddingLeft) - number(css.paddingRight);
}
const rendered = (element: Element): boolean => element.getClientRects().length > 0;
const inFlow = (element: Element): boolean => getComputedStyle(element).position !== 'absolute';
/** Ignore unused flex-grow space, especially the legacy .headerLeft. */
function occupiedWidth(element: Element): number {
    const css = getComputedStyle(element);
    const children = [...element.children].filter(child => rendered(child) && inFlow(child));
    if (number(css.flexGrow) > 0) {
        const chrome = number(css.paddingLeft) + number(css.paddingRight) + number(css.marginLeft) + number(css.marginRight);
        if (!children.length) return Math.min(outerWidth(element), chrome);
        if (css.display.includes('flex') && css.flexDirection.startsWith('row')) {
            const content = children.reduce((width, child) => width + outerWidth(child), 0);
            return Math.min(outerWidth(element), content + chrome + number(css.columnGap) * (children.length - 1));
        }
    }
    return outerWidth(element);
}
const isFocusable = (element: Element | null): element is HTMLElement => element instanceof HTMLElement;
const isButton = (element: Element | null): element is HTMLButtonElement => element instanceof HTMLButtonElement;
/** Whether a source is off, for good or while it works; non-button sources (links) are never disabled. */
const isDisabled = (element: Element): boolean => isButton(element) && (element.disabled || isIdle(element));

/** Pages of the More menu: greedy fill at natural row heights; never divides by a fixed row height. */
function paginate(heights: number[], gap: number, budget: number): number[][] {
    const pages: number[][] = [[]];
    let used = 0;
    heights.forEach((height, index) => {
        let current = pages[pages.length - 1] ?? [];
        if (current.length && used + gap + height > budget) {
            current = [];
            pages.push(current);
            used = 0;
        }
        used += (current.length ? gap : 0) + height;
        current.push(index);
    });
    return pages;
}

// (Every page loads this text and the one below: they go without indentation.)
const CSS = `
.je-header-actions-row, .je-header-actions-host { flex-wrap: nowrap !important; }
.je-header-actions-host { min-width: 0; }
.je-header-buttons-tray { display: flex; align-items: center; flex: 0 0 auto; position: relative; }
.je-header-buttons-tray > #randomItemButtonContainer,
.je-header-buttons-tray > #je-native-tabs-group { display: contents !important; }
.je-header-buttons-tray #je-native-tabs-separator { display: none !important; }
.je-header-buttons-tray .headerButton { flex-shrink: 0; }
#je-header-buttons-group .headerButton[hidden] { display: none !important; }
.je-header-actions-host > .je-header-overflowed,
.je-header-buttons-tray .je-header-overflowed,
.je-header-buttons-tray:not([data-ready]) .headerButton {
position: absolute !important; visibility: hidden !important;
pointer-events: none !important; inset-inline-start: 0; top: 0;
}
.je-launcher-tight .headerLeft .pageTitle { display: none !important; }
.je-header-launcher > .material-icons { font-size: 24px; width: 24px; height: 24px; }
.je-header-launcher[aria-expanded="true"] { background: rgba(128,128,128,.2); }
.je-launcher-panel {
position: fixed !important; margin: 0 !important; padding: 12px !important;
box-sizing: border-box; max-width: none !important; max-height: none !important;
min-width: 0 !important; border: 1px solid rgba(128,128,128,.25); border-radius: 8px;
background: var(--je-launcher-surface, var(--jf-palette-background-paper, #292929));
color: var(--je-launcher-text, var(--jf-palette-text-primary, #fff));
box-shadow: 0 8px 32px rgba(0,0,0,.45); transform: none !important; z-index: 999999 !important;
overflow: visible !important; opacity: 1 !important;
}
.je-launcher-panel:not([open]) { display: none !important; }
.je-launcher-panel[open] { display: block !important; }
#je-launcher-sheet { background: rgba(0,0,0,.35); }
.je-launcher-heading { display: flex; align-items: center; justify-content: space-between; min-height: 40px; }
.je-launcher-heading h2 { font-size: 1rem; font-weight: 500; margin: 0 4px; }
.je-launcher-close { display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px; flex-shrink: 0; padding: 0; }
.je-launcher-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0; }
.je-launcher-action.emby-button {
display: flex; align-items: center; justify-content: flex-start;
gap: 16px; min-height: 48px; min-width: 0; box-sizing: border-box; margin: 0; padding: 6px 12px;
border: 0; border-radius: 4px; color: inherit; background: transparent;
text-transform: none; font: inherit; cursor: pointer;
}
.je-launcher-action.emby-button:hover { background: rgba(128,128,128,.25); }
.je-launcher-action:disabled { opacity: .45; cursor: default; }
.je-launcher-panel button:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
.layout-tv .je-launcher-panel button:focus { outline: 2px solid currentColor; outline-offset: -2px; }
.je-launcher-action[hidden], .je-launcher-pager[hidden] { display: none !important; }
.je-launcher-icon { display: inline-flex; align-items: center; justify-content: center; min-height: 24px; flex-shrink: 0; }
.je-launcher-icon .material-icons, .je-launcher-icon svg { font-size: 24px; width: 24px; height: 24px; }
.je-launcher-icon .je-as-sup { margin-inline-start: 4px; font-size: .7em; }
.je-launcher-label { font-size: .875rem; line-height: 1.2; text-align: start; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.je-launcher-pager { display: flex; align-items: center; justify-content: space-between; height: 36px; margin-top: 8px; }
.je-launcher-pager button { display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 36px; padding: 0; }
.je-launcher-pager [role="status"] { font-size: .8rem; }`;

// Below its `md` width Jellyfin 12 puts the libraries into its menu, but offers that menu only on addresses of its own.
// On JE's pages a phone therefore gets the row of library links meant for a wide screen, and everything after it
// (search, More, the user menu) is off the screen. There the server's name stays, the way Home; the links do not.
// While Jellyfin signs in, the name stands there alone, on every page, and stays as it is: changed, it would move the page.
// Only one too long for the row gives way, in one line: else the header is two rows high until the buttons of JE or the menu are there.
const PHONE_BAR = '.MuiAppBar-root .MuiToolbar-root';
const PHONE_NAME = '> .MuiStack-root > a[href="#/"]:first-child';
const SHORT = '{ display: block; max-width: 38vw; }';
// Somebody is signed in once the user menu with its picture is there; the links come later. An older browser drops each rule with :has and
// waits for the links. (No attribute inside :has: it would have the tags of a poster styled again with each picture, tag-styles-indexed.test.mjs.)
const USER_MENU = ':has(.MuiAvatar-root)';
const SIGNING_IN = `${PHONE_BAR}:has(> .MuiStack-root > a:first-child:last-child):not(${USER_MENU})`;
const PHONE_CSS = `
@media (max-width: 899.95px) {
${PHONE_BAR} > .MuiStack-root { min-width: 0; }
${PHONE_BAR} ${PHONE_NAME} { min-width: 0; justify-content: flex-start; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
${PHONE_BAR} ${PHONE_NAME} > .MuiButton-startIcon { display: inline-flex; vertical-align: middle; }
${PHONE_BAR}${USER_MENU} ${PHONE_NAME} ${SHORT}
${PHONE_BAR} ${PHONE_NAME}:not(:last-child) ${SHORT}
${PHONE_BAR} ${PHONE_NAME} ~ * { display: none !important; }
${SIGNING_IN} { flex-wrap: nowrap; }
${SIGNING_IN} > [data-je-header-fallback] { flex-shrink: 0; }
}`;

/** What Chrome tells of Android's Back, which would go back a page. lib.dom does not know it yet. */
interface BackWatcher { onclose: (() => void) | null; destroy(): void }
declare global { interface Window { CloseWatcher?: new () => BackWatcher } }

interface Launcher {
    launcher: HTMLButtonElement; panel: HTMLDialogElement; grid: HTMLElement; pager: HTMLElement;
    heading: HTMLElement; headingBlock: HTMLElement; close: HTMLButtonElement;
    previous: HTMLButtonElement; next: HTMLButtonElement; status: HTMLElement;
    /** The menu is closed, or about to be: the page behind it is there again. (`true` when what was chosen may open a page.) */
    release(goesOn?: unknown): void;
}

export function createHeaderActions(JE: HeaderActionsBridge) {
    let tray: HTMLElement | null = null;
    let header: HTMLElement | null = null;
    let row: HTMLElement | null = null;
    let ui: Launcher | null = null;
    let frame = 0;
    let started = false;
    let pageIndex = 0;
    let compactMode = false;
    let overflowNative: HTMLElement[] = [];
    const mirrors = new Map<HTMLElement, HTMLButtonElement>();
    const observed = new Set<Element>();
    /** More's width as last measured. */
    let moreWidth = 0;
    /**
     * How wide the first button was then (none: undefined): a theme that resizes More resizes it too, a page's title does
     * not. NaN, which equals nothing: More is to be measured, as after anything else that can resize it.
     */
    let firstWidth: number | undefined = NaN;
    /** Measure More again on the next pass (sizes, fonts or the header itself changed). */
    function remeasure(): void {
        firstWidth = NaN;
        schedule();
    }
    const resizeObserver = new ResizeObserver(schedule);
    const sourceObserver = new MutationObserver(records => {
        // The launcher's own display is managed here; observing that write would loop.
        if (records.some(record => record.target !== ui?.launcher)) schedule();
    });

    /**
     * Lay the tray out in the next frame. While the features of a page load are starting it waits for the last of them, and shows
     * all their buttons together: button by button, each would push the ones before it aside and measure the header anew.
     */
    function schedule(): void {
        if (frame) return;
        const starting = JE.loader?.starting?.();
        frame = -1;
        const layOut = (): void => { frame = requestAnimationFrame(update); };
        if (starting) void starting.then(layOut, layOut);
        else layOut();
    }

    function onBodyMutation(records: MutationRecord[]): void {
        // Poster rows, tab contents and our own menu mirrors cannot change the header
        // budget (ResizeObserver covers measured sizes). Still discover a remounted header.
        const currentRow = row;
        if (!tray?.isConnected || !currentRow?.isConnected || records.some(record =>
            currentRow.contains(record.target) || [...record.addedNodes].some(node =>
                node instanceof Element && (node.matches('.headerRight, .MuiToolbar-root') ||
                    !!node.querySelector('.headerRight, .MuiToolbar-root'))))) schedule();
    }

    /**
     * Use the parent row's budget, never the already-overflowing tray's width.
     * Walk up through intermediate wrappers to account for native navigation,
     * logo, hamburger, avatar, gaps and theme padding exactly once.
     */
    function availableWidth(currentRow: HTMLElement, currentHeader: HTMLElement, excludedNative: HTMLElement[] = []): number {
        let available = contentWidth(currentRow);
        const path: HTMLElement[] = [];
        for (let element: HTMLElement | null = currentHeader; element && element !== currentRow; element = element.parentElement) path.unshift(element);
        let parent: HTMLElement = currentRow;
        for (const element of path) {
            // A sibling wrapped onto its own line (e.g. KefinTweaks breadcrumbs, upstream #1132) takes no width here.
            const line = element.getBoundingClientRect();
            const siblings = [...parent.children].filter(child => {
                if (child === element || !inFlow(child) || !rendered(child)) return false;
                const box = child.getBoundingClientRect();
                return !(line.height > 0 && (box.top >= line.bottom || box.bottom <= line.top));
            });
            available -= siblings.reduce((width, sibling) => width + occupiedWidth(sibling), 0);
            available -= number(getComputedStyle(parent).columnGap) * siblings.length;
            const css = getComputedStyle(element);
            // Margins skipped: `margin-left: auto` resolves to the free space itself.
            available -= number(css.paddingLeft) + number(css.paddingRight);
            parent = element;
        }
        // Count native actions hidden by our overflow too, so resize can restore them.
        const native = [...currentHeader.children].filter((child): child is HTMLElement => child instanceof HTMLElement && child !== tray &&
            !excludedNative.includes(child) && (inFlow(child) || overflowNative.includes(child)) && rendered(child));
        available -= native.reduce((width, child) => width + outerWidth(child), 0);
        available -= number(getComputedStyle(currentHeader).columnGap) * native.length;
        return Math.max(0, available - 2); // Allow for fractional CSS-pixel rounding.
    }

    /** Translate plain-text labels, including with older cached locale files. */
    function label(key: string, fallback: string): string {
        const value = JE.t(key);
        return value && value !== key ? value : fallback;
    }

    /** Keep DOM/tab order identical to the visible order, including late arrivals. */
    function orderSources(currentTray: HTMLElement): void {
        const rank = (element: Element): number => element.id === 'je-native-tabs-group' ? 0 :
            element.id === 'randomItemButtonContainer' ? 1 : element === ui?.launcher ? 3 : 2;
        const children = [...currentTray.children].sort((a, b) => rank(a) - rank(b));
        let anchor: Element | null = null;
        for (const child of children.reverse()) {
            if (child.nextSibling !== anchor) currentTray.insertBefore(child, anchor);
            anchor = child;
        }
    }

    /** Refresh text after account/language changes without inserting locale HTML. */
    function updateLabels(view: Launcher): void {
        // Skip unchanged writes: on TVs even a no-op attribute set costs a style recalc.
        const setAttr = (element: Element, name: string, value: string): void => {
            if (element.getAttribute(name) !== value) element.setAttribute(name, value);
        };
        const title = label('header_more_actions', 'More from Jellyfin Enhanced');
        if (view.launcher.title !== title) view.launcher.title = title;
        setAttr(view.launcher, 'aria-label', title);
        const text = label('header_more_title', 'More from JE');
        if (view.heading.textContent !== text) view.heading.textContent = text;
        setAttr(view.close, 'aria-label', label('awards_close', 'Close'));
        setAttr(view.previous, 'aria-label', label('header_previous_page', 'Previous page'));
        setAttr(view.next, 'aria-label', label('header_next_page', 'Next page'));
    }

    /** @param goesOn What was chosen in it may open a page. */
    function closeLauncher(goesOn?: unknown): void {
        if (!ui?.panel.open) return;
        const { launcher, panel } = ui, focused = panel.contains(document.activeElement);
        ui.release(goesOn);
        panel.close();
        if (focused) { pressOnce(); launcher.focus({ preventScroll: true }); }
    }

    function changePage(view: Launcher, delta: number): void {
        pressOnce(); // (An action of that page gets the focus.)
        pageIndex += delta;
        layoutPanel();
        [...view.grid.children].find((button): button is HTMLButtonElement => isButton(button) && !button.hidden && !button.disabled)?.focus();
    }

    /** Position against the visible viewport, including phone browser chrome. */
    function layoutPanel(): void {
        const view = ui;
        if (!view?.panel.open) return;
        const { panel, grid, pager, launcher } = view;
        const viewport = window.visualViewport;
        const viewportWidth = viewport?.width || window.innerWidth;
        const viewportHeight = viewport?.height || window.innerHeight;
        const offsetLeft = viewport?.offsetLeft || 0;
        const offsetTop = viewport?.offsetTop || 0;
        const width = Math.min(viewportWidth - 24, 320);
        const anchor = launcher.getBoundingClientRect();
        const edge = getComputedStyle(launcher).direction === 'rtl' ? anchor.left : anchor.right - width;
        const left = Math.max(offsetLeft + 12, Math.min(edge, offsetLeft + viewportWidth - width - 12));
        panel.style.left = left + 'px';
        panel.style.width = width + 'px';
        const focused = document.activeElement;
        const buttons = [...grid.children].filter(isButton);
        // Measure natural row heights at the final width; translations and large text can
        // exceed the 48px touch target. These temporary visibility changes complete before paint.
        buttons.forEach(button => { button.hidden = false; });
        pager.hidden = false;
        const panelCSS = getComputedStyle(panel);
        const chrome = sum(panelCSS, [...sides('padding', ['top', 'bottom']), ...sides('border', ['top', 'bottom'], '-width')]) +
            view.headingBlock.getBoundingClientRect().height;
        const pagerHeight = pager.getBoundingClientRect().height + number(getComputedStyle(pager).marginTop);
        const gap = number(getComputedStyle(grid).rowGap);
        const heights = buttons.map(button => button.getBoundingClientRect().height);
        const minimumHeight = chrome + pagerHeight + Math.max(48, ...heights);
        const top = Math.max(offsetTop + 12, Math.min(anchor.bottom + 8, offsetTop + viewportHeight - minimumHeight - 12));
        panel.style.top = top + 'px';
        const available = offsetTop + viewportHeight - top - 12 - chrome;
        const totalHeight = heights.reduce((total, height) => total + height, 0) + gap * Math.max(0, buttons.length - 1);
        const paged = totalHeight > available;
        const pages = paginate(heights, gap, available - (paged ? pagerHeight : 0));
        pageIndex = Math.max(0, Math.min(pageIndex, pages.length - 1));
        const visible = new Set(pages[pageIndex] ?? []);
        buttons.forEach((button, index) => { button.hidden = !visible.has(index); });
        pager.hidden = pages.length === 1;
        view.previous.disabled = pageIndex === 0;
        view.next.disabled = pageIndex === pages.length - 1;
        const text = `${pageIndex + 1} / ${pages.length}`;
        if (view.status.textContent !== text) view.status.textContent = text;
        if ((isFocusable(focused) && focused.parentElement === grid && focused.hidden) ||
            (focused && pager.contains(focused) && (pager.hidden || isDisabled(focused)))) {
            (buttons.find(button => !button.hidden && !button.disabled) || view.close).focus();
        }
    }

    function createLauncher(currentTray: HTMLElement): Launcher {
        const launcher = createCustomElement('button', 'paper-icon-button-light');
        launcher.type = 'button';
        launcher.id = 'je-header-launcher';
        launcher.classList.add('headerButton', 'headerButtonRight', 'paper-icon-button-light', 'je-header-launcher');
        launcher.setAttribute('aria-haspopup', 'dialog');
        launcher.setAttribute('aria-controls', 'je-header-launcher-panel');
        launcher.setAttribute('aria-expanded', 'false');
        launcher.innerHTML = '<span class="material-icons" aria-hidden="true">more_horiz</span>';
        currentTray.appendChild(launcher);

        // Jellyfin's dialog class lets installed themes apply. Opened without showModal() (see createPageHold), it gets
        // from here what a modal dialog has by itself: Escape, Tab, and a page behind it that is out of reach.
        const panel = document.createElement('dialog');
        panel.id = 'je-header-launcher-panel';
        panel.className = 'dialog je-launcher-panel';
        panel.setAttribute('aria-labelledby', 'je-launcher-title');
        panel.setAttribute('aria-modal', 'true');
        panel.tabIndex = -1;
        panel.innerHTML = `
            <div class="je-launcher-heading">
                <h2 id="je-launcher-title"></h2>
                <button type="button" class="paper-icon-button-light je-launcher-close" autofocus><span class="material-icons" aria-hidden="true">close</span></button>
            </div>
            <div class="je-launcher-grid"></div>
            <div class="je-launcher-pager" hidden>
                <button type="button" class="paper-icon-button-light" data-previous><span class="material-icons" aria-hidden="true">chevron_left</span></button>
                <span role="status" aria-live="polite"></span>
                <button type="button" class="paper-icon-button-light" data-next><span class="material-icons" aria-hidden="true">chevron_right</span></button>
            </div>`;
        const pick = <T extends Element>(selector: string, guard: (element: Element | null) => element is T): T => {
            const element = panel.querySelector(selector);
            if (!guard(element)) throw new Error(`Header launcher template is missing ${selector}`);
            return element;
        };
        const html = (element: Element | null): element is HTMLElement => element instanceof HTMLElement;
        const page = createPageHold(panel, 'je-launcher-sheet', closeLauncher);
        let back: BackWatcher | undefined, leaveStep: ReturnType<WindowStep> | undefined;
        const view: Launcher = {
            launcher, panel,
            release(goesOn) {
                launcher.setAttribute('aria-expanded', 'false');
                page.release();
                back?.destroy();
                back = undefined;
                leaveStep?.(goesOn);
            },
            grid: pick('.je-launcher-grid', html), pager: pick('.je-launcher-pager', html),
            heading: pick('h2', html), headingBlock: pick('.je-launcher-heading', html),
            close: pick('.je-launcher-close', isButton), previous: pick('[data-previous]', isButton),
            next: pick('[data-next]', isButton), status: pick('[role="status"]', html)
        };
        updateLabels(view);
        document.body.appendChild(panel);
        view.close.addEventListener('click', closeLauncher);
        view.previous.addEventListener('click', () => changePage(view, -1));
        view.next.addEventListener('click', () => changePage(view, 1));
        // Somebody else may close it. The event comes later: the menu can be open again by then.
        panel.addEventListener('close', () => { if (!panel.open) view.release(); });
        panel.addEventListener('keydown', event => {
            if (isTvBackKey(event)) {
                event.preventDefault();
                event.stopPropagation();
                closeLauncher();
                JE.core?.ui?.swallowTvBack?.();
            } else if (isQuestionMark(event.key)) {
                closeLauncher(); // The settings open over the page, not over the menu: two dialogs cannot both hold it.
            } else if (event.key === 'Tab') {
                const stops = [...panel.querySelectorAll('button')].filter(button => !button.disabled && rendered(button));
                if (event.shiftKey) stops.reverse();
                if (document.activeElement !== stops[stops.length - 1]) return;
                event.preventDefault();
                stops[0]?.focus();
            }
        });
        view.grid.addEventListener('keydown', event => {
            const buttons = [...view.grid.children].filter((button): button is HTMLButtonElement => isButton(button) && !button.hidden && !button.disabled);
            const active = document.activeElement;
            const index = isButton(active) ? buttons.indexOf(active) : -1;
            if (index < 0) return;
            const rtl = getComputedStyle(view.grid).direction === 'rtl';
            const steps: Record<string, number> = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1, ArrowDown: 1, ArrowUp: -1 };
            let next: number;
            const step = steps[event.key];
            // A remote has no Tab key: past the ends of the list Jellyfin's own step leads on, to Close and to the pages.
            if ((event.key === 'ArrowUp' && index === 0 || event.key === 'ArrowDown' && index === buttons.length - 1)
                && document.documentElement.classList.contains('layout-tv')) return;
            if (event.key === 'Home') next = 0;
            else if (event.key === 'End') next = buttons.length - 1;
            else if (step !== undefined) next = Math.max(0, Math.min(buttons.length - 1, index + step));
            else return;
            event.preventDefault();
            event.stopPropagation();
            buttons[next]?.focus();
        });
        launcher.addEventListener('click', () => {
            if (panel.open) { closeLauncher(); return; }
            pageIndex = 0;
            // Native theme colors are available even while the MUI drawer is closed.
            const paper = document.querySelector('.MuiDrawer-paper');
            if (paper) {
                const theme = getComputedStyle(paper);
                panel.style.setProperty('--je-launcher-surface', theme.backgroundColor);
                panel.style.setProperty('--je-launcher-text', theme.color);
            }
            pressOnce(); // (Close gets the focus.)
            panel.show();
            page.hold();
            if (window.CloseWatcher) {
                back = new window.CloseWatcher();
                back.onclose = closeLauncher;
            }
            leaveStep = JE.core?.ui?.windowStep?.(panel, closeLauncher); // (For the others.)
            launcher.setAttribute('aria-expanded', 'true');
            layoutPanel();
        });
        return view;
    }

    function updateMirror(source: HTMLElement): HTMLButtonElement {
        let button = mirrors.get(source);
        if (!button) {
            const created = document.createElement('button');
            created.type = 'button';
            created.className = 'emby-button je-launcher-action';
            created.dataset.jeHeaderAction = source.id;
            created.innerHTML = '<span class="je-launcher-icon" aria-hidden="true"></span><span class="je-launcher-label"></span>';
            created.addEventListener('click', event => {
                // Do not let this click reach the outside-click listener of a feature
                // panel that the forwarded action is about to open.
                event.preventDefault();
                event.stopPropagation();
                if (isDisabled(source) || !source.isConnected) return;
                closeLauncher(true); // First: the action may open a window of its own.
                source.click();
            });
            // What a link prepares when it is approached, it prepares for its button here too.
            for (const type of ['pointerenter', 'pointerdown', 'focus']) created.addEventListener(type, () => source.dispatchEvent(new Event(type)));
            mirrors.set(source, created);
            button = created;
        }
        const text = source.dataset.headerLabel || source.title || source.getAttribute('aria-label') || '';
        const labelElement = button.querySelector('.je-launcher-label');
        if (labelElement && labelElement.textContent !== text) labelElement.textContent = text;
        if (button.title !== source.title) button.title = source.title;
        button.disabled = isDisabled(source);
        const icon = button.querySelector<HTMLElement>('.je-launcher-icon');
        if (icon && icon.dataset.sourceMarkup !== source.innerHTML) {
            icon.dataset.sourceMarkup = source.innerHTML;
            icon.replaceChildren(...[...source.childNodes].map(child => child.cloneNode(true)));
            icon.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'));
        }
        return button;
    }

    function attachTray(currentTray: HTMLElement, current: HTMLElement): void {
        if (current === header && currentTray.isConnected) return;
        closeLauncher();
        header?.classList.remove('je-header-actions-host');
        row?.classList.remove('je-header-actions-row', 'je-launcher-tight');
        header = current;
        row = current.closest<HTMLElement>('.MuiToolbar-root, .headerTop') || current.parentElement;
        current.classList.add('je-header-actions-host');
        row?.classList.add('je-header-actions-row');
        current.prepend(currentTray);
        firstWidth = NaN;
        // Drop stand-ins helpers.js created while the native tray was missing, including one left empty by a user switch.
        document.querySelectorAll('[data-je-header-fallback]').forEach(stale => {
            if (stale !== current && !stale.children.length) stale.remove();
        });
        schedule();
    }

    function borrowableNative(source: Element, previousNative: HTMLElement[]): source is HTMLElement {
        if (!(source instanceof HTMLElement) || !source.matches('a[href]:not([aria-haspopup]):not([aria-controls])')) return false;
        const href = (source.getAttribute('href') ?? '').trim();
        return !!href && href !== '#' && !!parseHttpUrl(href, window.location.href) && !source.hidden && rendered(source) &&
            getComputedStyle(source).display !== 'none' &&
            (inFlow(source) || previousNative.includes(source)) &&
            (source.getAttribute('aria-hidden') !== 'true' || previousNative.includes(source));
    }

    function update(): void {
        frame = 0;
        const currentTray = tray;
        const view = ui;
        if (!currentTray || !view || !JE.session.getUserId()) return;
        const current = JE.helpers.getHeaderRightContainer();
        if (!current) { closeLauncher(); return; }
        attachTray(currentTray, current);
        const currentRow = row;
        const currentHeader = header;
        if (!currentRow || !currentHeader || !currentRow.getClientRects().length) { closeLauncher(); return; }
        const { launcher, panel, grid, close } = view;
        orderSources(currentTray);
        updateLabels(view);
        const sources = [...currentTray.querySelectorAll<HTMLElement>(SOURCE_SELECTOR)];
        const visibleSources = sources.filter(source => !source.hidden && rendered(source) && getComputedStyle(source).display !== 'none');
        const previousNative = overflowNative;
        const trayCSS = getComputedStyle(currentTray);
        const gap = number(trayCSS.columnGap);
        const nativeGap = number(getComputedStyle(currentHeader).columnGap);
        const chrome = sum(trayCSS, [...sides('margin', ['left', 'right']), ...sides('padding', ['left', 'right']), ...sides('border', ['left', 'right'], '-width')]);
        // Always measure with the ordinary title restored, so a previously collapsed
        // launcher cannot keep itself stuck in the wrong state.
        if (currentRow.classList.contains('je-launcher-tight')) currentRow.classList.remove('je-launcher-tight');
        const room = (excluded?: HTMLElement[]): number => Math.max(0, availableWidth(currentRow, currentHeader, excluded) - chrome);
        let available = room();
        const widths = visibleSources.map(outerWidth);
        let fullWidth = widths.reduce((width, one) => width + one, gap * Math.max(0, widths.length - 1));
        // Measure More before allocating space. This is resolved before paint. Showing a hidden
        // More to measure it costs two layouts (one to read its width, one after it is hidden
        // again), on every pass. When every action fits with at least twice the last measured
        // More width to spare, its exact width decides nothing below (nothing collapses, no
        // native action is borrowed), so that pass reuses the measurement.
        if (widths[0] !== firstWidth || launcher.style.display !== 'none'
            || (widths.length && (fullWidth > available || available < moreWidth * 2))) {
            launcher.style.setProperty('display', 'inline-flex', 'important');
            moreWidth = outerWidth(launcher);
            firstWidth = widths[0];
        }
        // Hide the legacy title only when even More would otherwise overflow.
        if (visibleSources.length && fullWidth > available && available < moreWidth) {
            currentRow.classList.add('je-launcher-tight');
            available = room();
        }
        // Extra MUI header links can leave less room than even More needs. Share the
        // overflow with navigation links then; popup controls keep their geometry (menu anchors).
        overflowNative = available < moreWidth && visibleSources.length && currentHeader.matches('.MuiBox-root')
            ? [...currentHeader.children].filter((source): source is HTMLElement => borrowableNative(source, previousNative))
            : [];
        if (overflowNative.length) {
            available = room(overflowNative);
            fullWidth += overflowNative.reduce((width, source) => width + outerWidth(source) + nativeGap, 0);
            visibleSources.unshift(...overflowNative);
            sources.push(...overflowNative);
        }
        for (const source of previousNative) {
            if (!overflowNative.includes(source)) {
                source.classList.remove('je-header-overflowed');
                source.removeAttribute('aria-hidden');
            }
        }
        // Small hysteresis prevents swaps at a fractional-width boundary.
        const expansionSpace = compactMode ? 8 : 0;
        const collapsed = visibleSources.length > 0 && fullWidth + expansionSpace > available;
        const pinned = ['randomItemButton', 'je-active-streams']
            .map(id => visibleSources.find(source => source.id === id))
            .filter((source): source is HTMLElement => !!source);
        const inline = new Set<HTMLElement>();
        if (collapsed) {
            let remaining = Math.max(0, available - moreWidth);
            const priority = [...overflowNative, ...pinned,
                ...visibleSources.filter(source => !pinned.includes(source) && !overflowNative.includes(source))];
            for (const source of priority) {
                const width = outerWidth(source);
                const sourceGap = overflowNative.includes(source) ? nativeGap : gap;
                const margin = source.classList.contains('je-header-overflowed') ? 8 : 0;
                if (width + sourceGap + margin > remaining) break;
                inline.add(source);
                remaining -= width + sourceGap;
            }
        } else {
            visibleSources.forEach(source => inline.add(source));
        }
        compactMode = collapsed;
        const display = collapsed ? 'inline-flex' : 'none';
        if (launcher.style.display !== display) launcher.style.setProperty('display', display, 'important');
        const overflowSources = visibleSources.filter(source => !inline.has(source));
        for (const source of sources) {
            const overflowed = collapsed && !inline.has(source);
            if (overflowed && document.activeElement && source.contains(document.activeElement)) launcher.focus();
            if (source.classList.contains('je-header-overflowed') !== overflowed) source.classList.toggle('je-header-overflowed', overflowed);
            if (overflowed && source.getAttribute('aria-hidden') !== 'true') source.setAttribute('aria-hidden', 'true');
            else if (!overflowed && source.hasAttribute('aria-hidden')) source.removeAttribute('aria-hidden');
        }
        if (!currentTray.dataset.ready) currentTray.dataset.ready = 'true';
        if (!collapsed) {
            const focused = document.activeElement;
            const target = [...mirrors].find(([, button]) => button === focused)?.[0] || visibleSources[0];
            const restoreFocus = panel.open || focused === launcher;
            closeLauncher();
            if (restoreFocus) (target || currentHeader.querySelector<HTMLElement>(':scope > button, :scope > a'))?.focus();
        }
        const included = new Set(overflowSources);
        for (const [source, button] of mirrors) {
            if (!included.has(source)) {
                if (button === document.activeElement) close.focus();
                button.remove();
                mirrors.delete(source);
            }
        }
        let anchor: Element | null = null;
        for (const source of [...overflowSources].reverse()) {
            const button = updateMirror(source);
            if (button.parentElement !== grid || button.nextSibling !== anchor) grid.insertBefore(button, anchor);
            anchor = button;
        }
        if (panel.open) layoutPanel();
        const nextObserved = new Set<Element>([currentRow, currentHeader, ...currentRow.children,
            ...[...currentRow.children].flatMap(child => [...child.children]), ...currentHeader.children, ...sources]);
        for (const element of observed) {
            if (!nextObserved.has(element)) { resizeObserver.unobserve(element); observed.delete(element); }
        }
        for (const element of nextObserved) {
            if (!observed.has(element)) { resizeObserver.observe(element); observed.add(element); }
        }
    }

    /** The shared adaptive tray for the signed-in user, or null before sign-in or a header. */
    function getTray(): HTMLElement | null {
        if (!JE.session.getUserId()) return null;
        const current = JE.helpers.getHeaderRightContainer();
        if (!current) return null;
        let currentTray = tray;
        if (!currentTray) {
            currentTray = document.createElement('div');
            currentTray.id = 'je-header-buttons-group';
            currentTray.className = 'je-header-buttons-tray';
            tray = currentTray;
            ui = createLauncher(currentTray);
        }
        if (!started) {
            started = true;
            JE.helpers.onBodyMutation('je-header-actions', onBodyMutation, { outsideCards: true });
            sourceObserver.observe(currentTray, { subtree: true, childList: true, attributes: true,
                attributeFilter: ['title', 'aria-label', 'data-header-label', 'disabled', 'aria-disabled', 'hidden', 'style'] });
            window.addEventListener('resize', remeasure);
            window.visualViewport?.addEventListener('resize', remeasure);
            window.visualViewport?.addEventListener('scroll', layoutPanel);
            JE.core?.navigation?.onNavigate(closeLauncher);
            document.fonts?.addEventListener('loadingdone', remeasure);
        }
        // Reconnect synchronously so callers find existing button IDs, but measure only
        // in the next frame after all features insert theirs.
        attachTray(currentTray, current);
        return currentTray;
    }

    /** What the tray holds under this id, on the page or off it. */
    const find = (id: string): HTMLElement | null => [...tray?.querySelectorAll<HTMLElement>('[id]') ?? []].find(element => element.id === id) ?? null;

    /** A user/server change discards every action of the previous account; the next one starts with only More. */
    function resetForIdentity(): void {
        closeLauncher();
        for (const source of overflowNative) {
            source.classList.remove('je-header-overflowed');
            source.removeAttribute('aria-hidden');
        }
        overflowNative = [];
        mirrors.forEach(button => button.remove());
        mirrors.clear();
        if (tray && ui) tray.replaceChildren(ui.launcher);
        tray?.remove();
        header?.classList.remove('je-header-actions-host');
        row?.classList.remove('je-header-actions-row', 'je-launcher-tight');
        header = row = null;
        firstWidth = NaN;
        compactMode = false;
        resizeObserver.disconnect();
        observed.clear();
    }

    JE.live?.feature({ name: 'header-actions', words: true, apply: remeasure });
    // Without the tray too: a page of JE's needs no header button to be on.
    JE.helpers.addCSS('je-header-actions-css', CSS + PHONE_CSS);

    return { getTray, find, resetForIdentity };
}
