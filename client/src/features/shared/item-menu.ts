/**
 * What JE's rows in Jellyfin's item menu (the ⋮ action sheet) have in common: which type of item a press is about, known
 * without asking the server, and how rows join an open menu without moving what is already under the pointer.
 */

const plainId = (id: string | null | undefined): string => String(id ?? '').replace(/-/g, '').toLowerCase();

/**
 * The type of the item a detail page's ⋮ is for, or null when the page does not tell. jellyfin-web stamps the page's
 * "Mark played" button with the id and the type of the item it shows; another version of it has the same type.
 */
export function pageItemType(page: Element | null | undefined, itemId: string): string | null {
    const button = page?.querySelector<HTMLElement>('.btnPlaystate[data-id][data-type]');
    if (!page || !button) return null;
    const shown = plainId(button.dataset.id);
    const versions = (): string[] => [...page.querySelectorAll<HTMLOptionElement>('select.selectSource option')].map(option => plainId(option.value));
    return shown === itemId || (versions().includes(itemId) && versions().includes(shown)) ? button.dataset.type || null : null;
}

/** Whether a detail page shows another item than the address names, which can be ahead of it: its ⋮ still opens the menu of the one that is leaving. */
export function showsAnother(page: Element, itemId: string): boolean {
    return !!page.querySelector('.btnPlaystate[data-id]') && !pageItemType(page, itemId);
}

/**
 * Whether a press says that the next menu is not about the item remembered from the press before. That of the song that is
 * playing (its button in the player bar and on the queue page) never is, also while a ⋮ pressed before still waits for its
 * menu. And holding a poster on a touch screen brings no menu: Jellyfin begins its selection, so any press elsewhere ends
 * it. Not a press inside a menu, nor one on the poster itself (a click held with Ctrl on a Mac arrives as both).
 * @param opener What the item was remembered from: its ⋮ button, or the poster that was held.
 */
export function leavesHeld(event: Event, opener: Element | null | undefined): boolean {
    const { target } = event;
    if (event.type !== 'click' || !opener || !(target instanceof Element)) return false;
    return !!target.closest('.btnToggleContextMenu') || (!opener.matches('[data-action="menu"], .btnMoreCommands')
        && !opener.contains(target) && !target.closest('.actionSheet, .dialogContainer'));
}

/** On the menu's own element, as each feature's script has a copy of this module. Jellyfin makes a new one for each menu. */
const ON_SCREEN = 'jeMenuOnScreen';
const sheetOf = (scroller: Element): HTMLElement | null => scroller.closest<HTMLElement>('.actionSheet, .dialog');
const lowest = (): number => (document.documentElement.clientHeight || window.innerHeight || 0) - 10;

/** From its first frame on, people aim at a menu's rows. Called when a menu is met, whether or not rows are ready for it. */
export function noteMenu(scroller: HTMLElement): void {
    const sheet = sheetOf(scroller);
    if (sheet && !sheet.dataset[ON_SCREEN]) window.requestAnimationFrame(() => { sheet.dataset[ON_SCREEN] = '1'; });
}

/** Move a menu that was placed at its button up by what no longer fits below. Only before its first frame. */
export function fitMenu(scroller: HTMLElement): void {
    const sheet = sheetOf(scroller), top = parseFloat(sheet?.style.top ?? '');
    if (!sheet || !Number.isFinite(top) || sheet.dataset[ON_SCREEN]) return;
    const overflow = top + sheet.offsetHeight - lowest();
    if (overflow > 0) sheet.style.top = `${Math.max(10, top - overflow)}px`;
}

/**
 * Put rows into an open menu: before its first frame in front of `anchor` (else at the end). Later nothing in it may
 * move, so they go to the end, and what does not fit below is reached by scrolling.
 */
export function addMenuRows(scroller: HTMLElement, rows: readonly HTMLElement[], anchor: Element | null): void {
    const sheet = sheetOf(scroller);
    if (sheet?.dataset[ON_SCREEN]) {
        // A menu placed at its button may grow downwards; any other is centred and would grow both ways.
        const top = parseFloat(sheet.style.top), height = sheet.offsetHeight;
        sheet.style.maxHeight = `${Math.max(height, Number.isFinite(top) ? lowest() - top : 0)}px`;
        sheet.style.width = `${sheet.offsetWidth}px`;
        // On a TV the list is centred in a sheet as high as the screen.
        if (!Number.isFinite(top)) scroller.style.maxHeight = `${scroller.offsetHeight}px`;
        scroller.append(...rows);
        return;
    }
    if (anchor) anchor.before(...rows); else scroller.append(...rows);
    fitMenu(scroller);
}
