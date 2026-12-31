import { LOG, type ArrSearchContext } from '../host';
import type { ArrSearchRuntime } from '../runtime';
import { aboutToPress } from '../../shared/about-to-press';
import { leavesHeld, noteMenu } from '../../shared/item-menu';
import { liveFeature } from '../../shared/live-feature';
import { createMenuTurns } from '../../shared/menu-turns';
import type { ArrSearchFacade } from './facade';
import { createPressTracker, type ItemPress } from './item-press';
import { activeScroller, addRows, buildRow, isItemMenu, isMultiSelect, multiSelectOnScreen, touchesSheet } from './sheet';

const ROWS = Object.freeze({ search: 'je-arr-search', interactive: 'je-arr-interactive', manage: 'je-arr-manage' });
type RowKind = keyof typeof ROWS;
type WindowKind = Exclude<RowKind, 'search'>;
const ROW_SELECTOR = Object.values(ROWS).map(id => `[data-id="${id}"]`).join(', ');
/** How long after a press its menu may still appear. */
const PRESS_TTL_MS = 5000;

/**
 * An administrator's "Search", "Interactive Search" and "Manage" rows in the item menu of a movie, series, season or
 * episode. They are there whether or not an instance has the item, and everything that decides about them is known
 * already, so opening a menu never asks the server; only a row about to be pressed does. A row's data-id means nothing
 * to jellyfin-web: a click just closes the menu, and the row acts right after.
 */
export function createMenu(ctx: ArrSearchContext, runtime: ArrSearchRuntime): ArrSearchFacade {
    const JE = ctx.core;
    const presses = createPressTracker(ctx, runtime);
    /** The press whose menu has not appeared yet. */
    let waiting: ItemPress | null = null;
    const turns = createMenuTurns();
    /** The press each row acts for: pressing the same item again keeps its rows and binds them to the new press. */
    const pressOfRow = new WeakMap<HTMLElement, ItemPress>();
    let scheduled = false;

    const allowed = (kind: RowKind): boolean => runtime.isAdmin() && (kind === 'manage' ? runtime.manageEnabled() : runtime.searchEnabled());

    /** Load the dialogs once and open one, unless the user, the page, the switches or `stillWanted` say no by then. */
    async function openDialog(kind: WindowKind, itemId: string, opener: HTMLElement | null, stillWanted = (): boolean => true): Promise<boolean> {
        const epoch = runtime.epoch();
        const route = presses.routeNow();
        const wanted = (): boolean => runtime.isCurrent(epoch) && presses.routeNow() === route && allowed(kind) && stillWanted();
        if (!wanted()) return false;
        try {
            await JE.loader?.ensure?.(['arr-search-dialogs']);
        } catch (error) {
            console.warn(LOG, 'could not load the dialogs:', error);
            if (runtime.isCurrent(epoch)) runtime.toast(JE.t('unknown_error'), 'error', { fallback: true });
            return false;
        }
        if (!wanted()) return false;
        const open = kind === 'manage' ? runtime.openManage : runtime.openInteractive;
        if (!open) {
            console.warn(LOG, `the ${kind} dialog is not available`);
            runtime.toast(JE.t('unknown_error'), 'error', { fallback: true });
            return false;
        }
        // Manage returns its handle at once, Interactive Search a promise of it: the dialog is on screen either way.
        void open(itemId, opener?.isConnected ? opener : null);
        return true;
    }

    /** Act on a row for the press it is bound to at the click, once the menu has closed. */
    function onRowClick(row: HTMLElement, kind: RowKind): void {
        const press = pressOfRow.get(row);
        if (!press || !row.isConnected || !presses.isCurrent(press)) return;
        window.setTimeout(() => {
            if (!presses.isCurrent(press) || !allowed(kind)) return;
            if (kind === 'search') void runtime.runAutoSearch(press.itemId);
            else void openDialog(kind, press.itemId, press.opener, () => presses.isCurrent(press));
        }, 0);
    }
    /** The window's code and its first answers are asked for while its row is about to be pressed. */
    function askAhead(row: HTMLElement, kind: WindowKind): void {
        const press = pressOfRow.get(row);
        if (!press || !row.isConnected || !presses.isCurrent(press) || !allowed(kind)) return;
        JE.loader?.ensure?.(['arr-search-dialogs']).catch(() => { /* the click says so */ });
        runtime.aboutToOpen(press.itemId, kind === 'manage');
    }
    function planRows(type: string): { kind: RowKind; icon: string; text: string }[] {
        const service = runtime.serviceForType(type);
        if (!service || !runtime.serviceConfigured(service)) return [];
        const name = { service: runtime.serviceLabel(service) };
        const rows: { kind: RowKind; icon: string; text: string }[] = [{ kind: 'search', icon: 'search', text: JE.t('arr_search_action_search', name) }];
        if (runtime.supportsInteractive(type)) rows.push({ kind: 'interactive', icon: 'travel_explore', text: JE.t('arr_search_action_interactive') });
        if (runtime.manageEnabled()) rows.push({ kind: 'manage', icon: 'dns', text: JE.t('arr_search_action_manage', name) });
        return rows;
    }

    async function inject(): Promise<void> {
        const scroller = activeScroller();
        if (!scroller) return;
        noteMenu(scroller);
        const rows = (): HTMLElement[] => [...scroller.querySelectorAll<HTMLElement>(ROW_SELECTOR)];
        // A sheet can be used again for another menu, with our rows still in it.
        if (isMultiSelect(scroller)) { for (const row of rows()) row.remove(); return; }
        const menu = isItemMenu(scroller), sure = !menu || turns.came(scroller, waiting?.itemId);
        // Not the menu of the title pressed last: that one's can still come, unless nobody can tell them apart.
        if (!sure && !(waiting && turns.waits(waiting.itemId))) waiting = null;
        const press = sure ? waiting : null;
        if (!press) return;
        // (Jellyfin opens a late menu over the page of another title too.)
        if (Date.now() - press.at > PRESS_TTL_MS || !presses.isCurrent(press)) { waiting = null; return; }
        for (const row of rows()) if (row.dataset.jeItemId !== press.itemId) row.remove();
        // The sheet's own rows may still be on their way.
        if (!menu) return;
        const existing = rows();
        if (existing.length || !allowed('search')) {
            for (const row of existing) pressOfRow.set(row, press);
            waiting = null;
            return;
        }
        const type = press.type ?? await press.item;
        // Meanwhile another item's menu was asked for, this one closed, or another version was selected.
        if (waiting !== press) return;
        if (!scroller.isConnected || !runtime.isCurrent(press.epoch)) return;
        // One press, one menu: a sheet that opens later is not about this item.
        waiting = null;
        if (!type || !presses.isCurrent(press)) return;
        addRows(ctx, scroller, planRows(type).map(({ kind, icon, text }) => {
            const row = buildRow(ctx, scroller, { dataId: ROWS[kind], icon, text });
            row.dataset.jeItemId = press.itemId;
            pressOfRow.set(row, press);
            row.addEventListener('click', () => { onRowClick(row, kind); });
            if (kind !== 'search') aboutToPress(row, () => { askAhead(row, kind); });
            return row;
        }));
    }
    /** Run inject once in the next frame. */
    function schedule(): void {
        if (scheduled) return;
        scheduled = true;
        window.requestAnimationFrame(() => {
            scheduled = false;
            inject().catch((error: unknown) => { console.warn(LOG, 'could not add the rows to the item menu:', error); });
        });
    }

    /** Rows of an open menu that the settings do not give any more. */
    const dropRows = (gone: (kind: RowKind) => boolean): void => {
        for (const kind of Object.keys(ROWS) as RowKind[]) if (gone(kind)) document.querySelectorAll(`[data-id="${ROWS[kind]}"]`).forEach(row => { row.remove(); });
    };
    const lifecycle = JE.core.lifecycle.register('arr-search-item-menu');
    liveFeature(JE, {
        name: 'arr-search-menu', config: ['ArrSearchEnabled', 'ArrSearchManageEnabled'],
        enabled: runtime.searchEnabled,
        start(undo) {
            lifecycle.teardown();
            undo(lifecycle);
            undo(() => { waiting = null; turns.forget(); dropRows(() => true); });
            for (const type of ['click', 'contextmenu', 'command']) {
                lifecycle.addListener(document, type, event => {
                    const press = presses.capture(event);
                    if (allowed('search')) turns.heard(event, press);
                    if (press !== undefined) waiting = press;
                    else if (leavesHeld(event, waiting?.opener)) waiting = null;
                }, true);
            }
            // jellyfin-web's tab strip dispatches it before switching, however the tab was chosen; it does not bubble.
            lifecycle.addListener(document, 'beforetabchange', () => { presses.forget(); waiting = null; }, true);
            const sheets = JE.core.dom?.onBodyMutation?.('arr-search-item-menu', mutations => {
                // Without a press, only a multi-select sheet that still holds our rows needs work.
                if (!scheduled && touchesSheet(mutations) && (waiting || turns.waits() || multiSelectOnScreen())) schedule();
            }, { priority: 1, outsideCards: true });
            undo(() => { sheets?.unsubscribe(); });
            return () => { dropRows(kind => !allowed(kind)); };
        }
    })();
    JE.session?.onUserChange('arr-search-item-menu', () => { waiting = null; turns.forget(); });

    return {
        inject, ROWS,
        runAutoSearch: itemId => runtime.runAutoSearch(itemId),
        openInteractive: (itemId, opener = null) => openDialog('interactive', itemId, opener),
        openManage: (itemId, opener = null) => openDialog('manage', itemId, opener),
    };
}
