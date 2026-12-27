import type { SeerrApiClient, SeerrCoreBridge } from '../host-core';
import type { ChosenAdvancedOptions } from './contract';
import type { AdvancedRequestData, RequestableUser, RequestedFor, ServiceTag } from './types';
import { pressOnce } from '../../../core/ui/held-key';
import { isTvBackKey } from '../../../core/ui/tv-back';

/**
 * The parts of the request dialogs' advanced options beyond the server, quality profile and root folder selects:
 * the Tags field, the "Request as" list, reading the form back, and the auto-approve note (upstream a66d70c5).
 */

const field = (root: ParentNode, id: string): string => {
    const element = root.querySelector(`#${id}`);
    return element instanceof HTMLSelectElement || element instanceof HTMLInputElement ? element.value : '';
};

/** Marks the choice of a server that could not be read (AdvancedServer.unread), or of none where no server could: by itself it is a whole one. */
export const UNREAD_SERVER = 'unread';
/** Marks yourself in the "Request as" list of a request dialog. */
export const YOURSELF = 'yourself';

/**
 * Who a request is made for in the "Request as" list; nobody without a choice. In a request dialog the number goes with
 * who that is (RequestedFor), and yourself is nobody: a request that names nobody is your own in every Seerr.
 */
export function requester(root: ParentNode, idPrefix: string): { userId?: number; requestedFor?: RequestedFor } {
    const chosen = root.querySelector<HTMLOptionElement>(`#${idPrefix}-user option:checked`);
    const userId = chosen && !chosen.dataset[YOURSELF] ? parseInt(chosen.value, 10) : NaN;
    if (!chosen || !Number.isInteger(userId)) return {};
    const { account, seerr } = chosen.dataset;
    return account === undefined ? { userId } : { userId, requestedFor: { jellyfinUserId: account || null, name: chosen.textContent ?? '', ...(seerr ? { seerr } : {}) } };
}

/** Somebody in the list of a Seerr by their Jellyfin account: a number is only good within one Seerr, and names repeat. */
export function byAccount(jellyfinUserId: unknown, users: readonly RequestableUser[]): RequestableUser | undefined {
    const plain = (id: unknown) => typeof id === 'string' ? id.replace(/-/g, '').toLowerCase() : '';
    const account = plain(jellyfinUserId);
    return account ? users.find(user => plain(user.jellyfinUserId) === account) : undefined;
}
/** The one who was chosen, in the list of now. Who has no Jellyfin account is the same person only with number and name alike. */
export function samePerson({ jellyfinUserId, name }: RequestedFor, userId: number | undefined, users: readonly RequestableUser[]): RequestableUser | undefined {
    return jellyfinUserId ? byAccount(jellyfinUserId, users)
        : users.find(user => user.id === userId && !user.jellyfinUserId && userLabel(user) === name);
}

/**
 * Which server a number stands for, to be compared: another Seerr, or this one later on, has another server with that
 * number. `key` is for who does not read the names. Undefined for one that cannot be told from another.
 */
export function whichServer({ servers, seerr }: AdvancedRequestData, serverId: number | undefined): string | undefined {
    const server = servers.find(({ id }) => id === serverId), name = server?.key ?? server?.name;
    return name ? JSON.stringify([seerr, serverId, name]) : undefined;
}
/** The server that is chosen, to be kept with the choice (AdvancedPreset.server). */
export const chosenServer = (root: ParentNode, idPrefix: string): string | undefined => serverOption(root, idPrefix)?.dataset.which;
const serverOption = (root: ParentNode, idPrefix: string) => root.querySelector<HTMLElement>(`#${idPrefix}-server option:checked`);

/**
 * The advanced options a dialog submits, or null while the server, quality profile or root folder is unset; nothing where it has none. Tags are
 * the chosen chips of the Tags field; userId is there only when the form has a "Request as" list (requester).
 */
export function readAdvancedOptions(root: ParentNode, idPrefix: string): ChosenAdvancedOptions | null {
    if (!/^[A-Za-z0-9_-]+$/.test(idPrefix)) return null;
    if (!root.querySelector(`#${idPrefix}-server`)) return {};
    const server = field(root, `${idPrefix}-server`);
    const quality = field(root, `${idPrefix}-quality`);
    const folder = field(root, `${idPrefix}-folder`);
    const { seerr, [UNREAD_SERVER]: unread } = serverOption(root, idPrefix)?.dataset ?? {};
    const rest = { ...requester(root, idPrefix), ...(seerr ? { seerr } : {}) };
    if (unread) return { ...(server ? { serverId: parseInt(server, 10) } : {}), ...rest };
    if (!server || !quality || !folder) return null;
    const tags = Array.from(root.querySelectorAll<HTMLElement>(`#${idPrefix}-tags .jellyseerr-tag-chip.selected`))
        .map(chip => parseInt(chip.dataset.tagId || '', 10)).filter(id => Number.isInteger(id));
    return { serverId: parseInt(server, 10), profileId: parseInt(quality, 10), rootFolder: folder, tags, ...rest };
}

/**
 * The note a request dialog shows when Seerr approves the request on its own, as Seerr's own dialog does. Nothing
 * otherwise: a request waiting for approval is what people expect.
 */
export function autoApproveNotice(JE: SeerrCoreBridge, escapeHtml: (value: unknown) => string, mediaType: string, is4k?: boolean): string {
    if (!JE.jellyseerrAPI?.willAutoApprove?.(mediaType, !!is4k)) return '';
    return `<div class="jellyseerr-auto-approve"><span class="material-icons" aria-hidden="true">check_circle</span><span>${escapeHtml(JE.t('jellyseerr_auto_approve_notice'))}</span></div>`;
}

/** Escape or a remote's Back closes the dialog: the first one, with a list open, closes only that list. */
function spendBack(JE: SeerrCoreBridge, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    JE.core?.ui?.swallowTvBack?.();
}

/**
 * A typeable multi-select for tags, like Seerr's: the chosen tags sit in the field as removable chips, typing narrows
 * the list below, Enter or a click adds one, Backspace in an empty box removes the last. The chosen chips carry
 * `.selected` and `data-tag-id`, which readAdvancedOptions reads.
 */
export function buildTagPicker(document: Document, JE: SeerrCoreBridge, box: HTMLElement, tags: readonly ServiceTag[], selectedIds: readonly number[]): void {
    const { t } = JE;
    box.textContent = '';
    box.classList.add('jellyseerr-tag-picker');
    const chosen = new Set(selectedIds.filter(id => tags.some(tag => tag.id === id)));
    const fieldEl = document.createElement('div');
    fieldEl.className = 'jellyseerr-tag-field';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'jellyseerr-tag-input';
    input.placeholder = t('jellyseerr_tags_placeholder');
    input.setAttribute('aria-label', t('jellyseerr_tags_select'));
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-expanded', 'false');
    input.autocomplete = 'off';
    const list = document.createElement('div');
    list.className = 'jellyseerr-tag-options';
    list.setAttribute('role', 'listbox');
    list.hidden = true;
    let active = 0;

    const available = () => {
        const query = input.value.trim().toLowerCase();
        return tags.filter(tag => !chosen.has(tag.id) && (!query || tag.label.toLowerCase().includes(query)));
    };
    const closeList = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); };
    const renderChips = () => {
        for (const chip of Array.from(fieldEl.querySelectorAll('.jellyseerr-tag-chip'))) chip.remove();
        for (const tag of tags.filter(entry => chosen.has(entry.id))) {
            const chip = document.createElement('span');
            chip.className = 'jellyseerr-tag-chip selected';
            chip.dataset.tagId = String(tag.id);
            chip.append(document.createTextNode(tag.label));
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'jellyseerr-tag-remove';
            remove.setAttribute('aria-label', `${t('jellyseerr_tags_remove')} ${tag.label}`);
            remove.textContent = '×';
            remove.addEventListener('click', event => { event.stopPropagation(); chosen.delete(tag.id); renderChips(); renderList(); });
            chip.appendChild(remove);
            fieldEl.insertBefore(chip, input);
        }
    };
    const add = (tag: ServiceTag) => { chosen.add(tag.id); input.value = ''; active = 0; renderChips(); renderList(); input.focus(); };
    const renderList = () => {
        list.textContent = '';
        const items = available();
        if (!items.length) { closeList(); return; }
        active = Math.min(active, items.length - 1);
        items.forEach((tag, index) => {
            const option = document.createElement('div');
            option.className = 'jellyseerr-tag-option' + (index === active ? ' active' : '');
            option.setAttribute('role', 'option');
            option.textContent = tag.label;
            // mousedown, so the input keeps focus and the list does not close first.
            option.addEventListener('mousedown', event => { event.preventDefault(); add(tag); });
            list.appendChild(option);
        });
        list.hidden = false;
        input.setAttribute('aria-expanded', 'true');
        list.scrollIntoView?.({ block: 'nearest' });
    };

    input.addEventListener('input', () => { active = 0; renderList(); });
    input.addEventListener('focus', renderList);
    input.addEventListener('blur', closeList);
    input.addEventListener('keydown', event => {
        const items = available();
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (list.hidden) { renderList(); return; }
            if (!items.length) return;
            active = (active + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
            renderList();
            list.querySelector('.active')?.scrollIntoView?.({ block: 'nearest' });
        } else if (event.key === 'Enter') {
            const item = items[active];
            if (!list.hidden && item) { event.preventDefault(); event.stopPropagation(); add(item); }
        } else if (isTvBackKey(event) && !list.hidden) {
            spendBack(JE, event);
            closeList();
        } else if (event.key === 'Backspace' && !input.value && chosen.size) {
            chosen.delete([...chosen].pop() ?? NaN);
            renderChips();
            renderList();
        }
    });
    fieldEl.addEventListener('click', () => input.focus());
    fieldEl.appendChild(input);
    box.append(fieldEl, list);
    renderChips();
}

export function userLabel(user: RequestableUser): string {
    return user.displayName || user.username || `User ${user.id}`;
}

/**
 * A round avatar: the user's Jellyfin picture, or their initial when there is none. Seerr's own avatar is not
 * loaded: it would be a request from the browser to the Seerr host.
 */
function userAvatar(document: Document, apiClient: SeerrApiClient | undefined, user: RequestableUser): HTMLElement {
    const wrap = document.createElement('span');
    wrap.className = 'jellyseerr-user-avatar';
    wrap.textContent = userLabel(user).trim().charAt(0).toUpperCase();
    const id = user.jellyfinUserId;
    if (id && /^[0-9a-f]{32}$|^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) && apiClient) {
        const image = document.createElement('img');
        image.alt = '';
        // Over the initial from the start: a list can have thousands of people, and only the pictures near the screen are asked for.
        image.loading = 'lazy';
        image.addEventListener('error', () => image.remove(), { once: true });
        image.addEventListener('load', () => { wrap.textContent = ''; wrap.appendChild(image); }, { once: true });
        image.src = apiClient.getUrl('UserImage', { userId: id });
        wrap.appendChild(image);
    }
    return wrap;
}

/**
 * Replaces the "Request as" select with a list that shows each person's picture next to their name. The select
 * stays, hidden, as the value the form reads. The returned function takes the people of its options, in their order (a row is only
 * drawn when another person is there, and none is taken away), shows who is chosen now, and sets what is said under the list.
 */
export function buildUserPicker(document: Document, JE: SeerrCoreBridge, apiClient: SeerrApiClient | undefined, select: HTMLSelectElement): (people: readonly RequestableUser[], text: string) => void {
    select.style.display = 'none';
    const former = select.parentElement?.querySelector('.jellyseerr-user-picker');
    const focused = !!former?.contains(document.activeElement);
    former?.remove();
    const picker = document.createElement('div');
    picker.className = 'jellyseerr-user-picker';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'jellyseerr-user-toggle';
    toggle.setAttribute('aria-haspopup', 'listbox');
    toggle.setAttribute('aria-expanded', 'false');
    const label = select.closest('.jellyseerr-form-group')?.querySelector('label')?.textContent;
    if (label) toggle.setAttribute('aria-label', label);
    const list = document.createElement('div');
    list.className = 'jellyseerr-user-list';
    list.setAttribute('role', 'listbox');
    list.hidden = true;
    const note = document.createElement('p');
    note.className = 'jellyseerr-user-note';
    note.setAttribute('role', 'status');

    // By their place and not by their number: who is chosen can still have the one of another Seerr, which is somebody else's here.
    const drawn: RequestableUser[] = [];
    const close = () => { list.hidden = true; toggle.setAttribute('aria-expanded', 'false'); };
    const pictureAndName = (user: RequestableUser) => {
        const name = document.createElement('span');
        name.textContent = userLabel(user);
        return [userAvatar(document, apiClient, user), name];
    };
    const renderToggle = () => {
        toggle.textContent = '';
        const user = drawn[select.selectedIndex];
        if (user) toggle.append(...pictureAndName(user));
    };
    const addRow = (at: number) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'jellyseerr-user-item';
        item.setAttribute('role', 'option');
        item.addEventListener('click', () => {
            select.selectedIndex = at;
            select.dispatchEvent(new Event('change', { bubbles: true }));
            renderToggle();
            close();
            pressOnce();
            toggle.focus();
        });
        return list.appendChild(item);
    };
    toggle.addEventListener('click', () => {
        list.hidden = !list.hidden;
        toggle.setAttribute('aria-expanded', String(!list.hidden));
        if (list.hidden) return;
        const current = list.children[select.selectedIndex];
        pressOnce(); // The key that opened the list must not choose from it.
        (current instanceof HTMLElement ? current : list.firstElementChild instanceof HTMLElement ? list.firstElementChild : null)?.focus();
        (note.textContent ? note : list).scrollIntoView?.({ block: 'nearest' });
    });
    picker.addEventListener('keydown', event => {
        if (isTvBackKey(event) && !list.hidden) { spendBack(JE, event); close(); toggle.focus(); }
    });
    picker.append(toggle, list, note);
    select.after(picker);
    // Drawn again under the keyboard or the remote, it keeps its place there.
    if (focused) toggle.focus();
    return (people, text) => {
        people.forEach((user, at) => {
            if (user === drawn[at]) return;
            const row = (drawn[at] && list.children[at]) || addRow(at);
            row.replaceChildren(...pictureAndName(user));
            drawn[at] = user;
        });
        renderToggle();
        note.textContent = text;
    };
}
