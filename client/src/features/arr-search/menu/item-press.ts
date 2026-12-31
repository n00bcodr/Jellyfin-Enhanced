import { pageItemType, showsAnother } from '../../shared/item-menu';
import type { ArrSearchContext } from '../host';
import { normalizeItemId } from '../core/item-id';
import type { ArrSearchRuntime } from '../runtime';

/** A press that opens an item's menu, and what it was on. */
export interface ItemPress {
    readonly itemId: string;
    /** The item's type, as its card or detail page says it; null while it is being read. */
    readonly type: string | null;
    readonly item: Promise<string | null> | null;
    /** Focus returns here when a dialog opened from the menu closes. */
    readonly opener: HTMLElement | null;
    readonly at: number;
    /** The sign-in and the page it was made in. */
    readonly epoch: number;
    readonly route: string;
    /** The detail page whose own button it was: its version selector decides the item. */
    readonly page: Element | null;
}

/** The item the shown detail page's address names. */
function routeItemId(): string | null {
    const query = window.location.hash.split('?')[1] ?? window.location.search.slice(1);
    return normalizeItemId(new URLSearchParams(query).get('id'));
}
/**
 * The item a detail page's menu button is for, as jellyfin-web picks it: the version selected on that very page
 * (several cached detail pages can be in the document), else the address's item.
 */
const versionId = (page: Element): string | null =>
    normalizeItemId(page.querySelector<HTMLSelectElement>('.selectSource')?.value) ?? routeItemId();

/**
 * Follows the presses that open an item menu: a card's or list row's menu button (also by keyboard), a right-click or
 * long press on one, a TV remote's menu command, and the detail page's own button.
 */
export function createPressTracker(ctx: ArrSearchContext, runtime: ArrSearchRuntime) {
    const JE = ctx.core;
    /** The newest press; null after one on nothing we know, and after a tab switch. A row acts for this press only. */
    let latest: ItemPress | null = null;
    const routeNow = (): string => runtime.routeKey(window.location.href);

    /** The type of an item, or null when it could not be read: the menu then stays as Jellyfin made it. */
    async function readType(itemId: string): Promise<string | null> {
        try {
            const item: unknown = await JE.helpers?.getItemCached?.(itemId);
            return typeof item === 'object' && item !== null && 'Type' in item && typeof item.Type === 'string' ? item.Type : null;
        } catch { return null; }
    }
    function pressOf(event: Event): ItemPress | null | undefined {
        if (event.type === 'command' && !(event instanceof CustomEvent && (event.detail as { command?: unknown } | null)?.command === 'menu')) return undefined;
        const { target } = event;
        if (!(target instanceof Element) || target.closest('.actionSheet, .dialogContainer, .je-as-backdrop')) return undefined;
        const common = { at: Date.now(), epoch: runtime.epoch(), route: routeNow() };
        const more = target.closest<HTMLElement>('.btnMoreCommands');
        const page = more?.closest('#itemDetailPage');
        if (more && page) {
            const itemId = versionId(page);
            if (!itemId || showsAnother(page, itemId)) return null;
            const type = pageItemType(page, itemId);
            // Only an administrator's menu needs the item's type.
            const item = !type && runtime.searchEnabled() && runtime.isAdmin() ? readType(itemId) : null;
            return { ...common, itemId, type, item, opener: more, page };
        }
        const byClick = event.type === 'click';
        const trigger = byClick ? target.closest<HTMLElement>('button[data-action="menu"]') : target;
        if (!trigger) return undefined;
        const card = trigger.closest<HTMLElement>('.card[data-id], .listItem[data-id], [data-id][data-type]');
        const itemId = normalizeItemId(card?.dataset.id);
        if (!card || !itemId) return byClick ? null : undefined;
        return { ...common, itemId, type: card.dataset.type ?? null, item: null, opener: byClick && trigger instanceof HTMLElement ? trigger : card, page: null };
    }
    /** Whether a detail page still has the version selected that the press was for. */
    const sameVersion = (press: ItemPress): boolean => !press.page || (press.page.isConnected && versionId(press.page) === press.itemId);

    return {
        routeNow, sameVersion,
        /** Take note of an event; the press it made, null when it was on an item of no use, undefined when it was no press. */
        capture(event: Event): ItemPress | null | undefined {
            const press = pressOf(event);
            if (press !== undefined) latest = press;
            return press;
        },
        /**
         * Whether an action still belongs to what the user did: no newer press, the same page and version, and the same
         * user signed in.
         */
        isCurrent: (press: ItemPress): boolean =>
            press === latest && routeNow() === press.route && sameVersion(press) && runtime.isCurrent(press.epoch),
        /**
         * Drop the press: another Home or library tab is shown (the address does not change for that), so a row action
         * still waiting for the dialogs came from a card that is gone.
         */
        forget(): void { latest = null; },
    };
}
