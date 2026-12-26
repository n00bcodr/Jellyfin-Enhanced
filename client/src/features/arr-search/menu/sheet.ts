import { createCustomElement } from '../../shared/dom';
import { addMenuRows } from '../../shared/item-menu';
import type { ArrSearchContext } from '../host';

/**
 * Jellyfin's action sheet, which its item menu is one of. jellyfin-web offers a plugin no way into the menu, so the
 * rows are added to the sheet once it is in the document: check this again when jellyfin-web's item menu changes.
 */

/** Rows only an item menu has: a sheet without one is another menu. */
const ITEM_ROWS = ['addtocollection', 'addtoplaylist', 'share', 'edit', 'editimages', 'editsubtitles', 'identify', 'moremediainfo', 'refresh',
    'delete', 'download', 'copy-stream', 'playallfromhere', 'queueallfromhere', 'resume', 'play', 'queue', 'shuffle', 'instantmix', 'multiSelect',
    'removefromcollection'].map(id => `[data-id="${id}"]`).join(', ');
/** JE's other rows, and Share: ours go before the first of them. */
const ANCHOR = '[data-id^="je-maintainerr-"], [data-id="je-media-tags"], [data-id="share"]';
const SHEET = '.actionSheet, .actionSheetScroller, .dialogContainer';
const MULTI_SELECT = '[data-id="selectall"]';

export const isItemMenu = (scroller: Element): boolean => scroller.querySelector(ITEM_ROWS) !== null;
/** The multi-select sheet has some of an item menu's rows, but is about several items. */
export const isMultiSelect = (scroller: Element): boolean => scroller.querySelector(MULTI_SELECT) !== null;
export const multiSelectOnScreen = (): boolean => document.querySelector(`.actionSheetScroller ${MULTI_SELECT}`) !== null;

/** The sheet on screen: the newest visible one. */
export function activeScroller(): HTMLElement | null {
    const scrollers = [...document.querySelectorAll<HTMLElement>('.actionSheetScroller')].reverse();
    return scrollers.find(scroller => scroller.offsetParent !== null || scroller.getClientRects().length > 0) ?? scrollers[0] ?? null;
}
/** Whether a batch of page changes touched a sheet. */
export function touchesSheet(mutations: readonly MutationRecord[]): boolean {
    return mutations.some(({ target, addedNodes }) => (target instanceof Element && target.closest(SHEET) !== null)
        || [...addedNodes].some(node => node instanceof Element && (node.matches(SHEET) || node.querySelector(SHEET) !== null)));
}

/** A row like the sheet's own: from the shared builder, or its markup when that is not loaded. */
export function buildRow(ctx: ArrSearchContext, scroller: HTMLElement, row: { dataId: string; icon: string; text: string }): HTMLElement {
    const shared = ctx.peer('homeRemoval')?.buildNativeActionSheetItem;
    if (shared) return shared(scroller, row);
    const button = createCustomElement('button', 'emby-button');
    button.type = 'button';
    const native = scroller.querySelector('.actionSheetMenuItem')?.getAttribute('class') ?? 'listItem listItem-button actionSheetMenuItem';
    button.classList.add(...native.split(/\s+/).filter(name => name && name !== 'selected'));
    button.dataset.id = row.dataId;
    const icon = document.createElement('span');
    icon.className = 'actionsheetMenuItemIcon listItemIcon listItemIcon-transparent material-icons';
    icon.classList.add(row.icon);
    icon.setAttribute('aria-hidden', 'true');
    const label = document.createElement('div');
    label.className = 'listItemBodyText actionSheetItemText';
    label.textContent = row.text;
    const body = document.createElement('div');
    body.className = 'listItemBody actionsheetListItemBody';
    body.append(label);
    button.append(icon, body);
    return button;
}

/** Add the rows in order, above JE's other rows. */
export function addRows(ctx: ArrSearchContext, scroller: HTMLElement, rows: readonly HTMLElement[]): void {
    addMenuRows(scroller, rows, scroller.querySelector(ANCHOR));
    const last = rows[rows.length - 1];
    if (last) ctx.peer('homeRemoval')?.fitRemoveItemToMenu?.(last, scroller);
}
