import type { PageModules } from './modules';
import { asObjects, text } from '../domain/config';
import { asHtml, needControl, needHtml } from './dom';
import { whenSeen } from './when-seen';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type UserChecklistDeps = Pick<PageModules, 'context' | 'autosave'>;

/** A user a list offers. */
export interface ListedUser { id: string; name: string }

/** A setting that names Jellyfin users, edited by ticking them. */
export interface UserChecklistOptions {
    /** The setting: user ids separated by commas. */
    setting: string;
    /** Ids of the hidden input a save reads, the list, and the count beside its heading. */
    inputId: string;
    listId: string;
    countId: string;
    /** Marks this list's checkboxes. */
    boxClass: string;
    /** What a ticked user is, for the count: "(2 blocked)". */
    ticked: string;
    /** Reads the users who can be chosen; fails when the answer is no list. */
    users(): Promise<ListedUser[]>;
    /** Shown when no user can be chosen. */
    emptyText: string;
    /** Called once the list is drawn. */
    drawn?(): void;
}

/** The users in an answer; `name` is the field that names one. */
export function listedUsers(answer: unknown, name: string): ListedUser[] {
    if (!Array.isArray(answer)) throw new Error('The answer is not a list of users.');
    return asObjects(answer).map(user => ({ id: text(user.Id), name: text(user[name]) }));
}

/** A user id as the lists store it. */
const normalizedId = (id: string): string => id.trim().replace(/-/g, '').toLowerCase();

export function createUserChecklist(m: UserChecklistDeps, options: UserChecklistOptions) {
    const { lifecycle } = m.context;
    const boxes = (): HTMLInputElement[] => Array.from(document.querySelectorAll<HTMLInputElement>(`.${options.boxClass}:checked`));

    /** Whether the boxes on screen say who is chosen: only then may a save read them. */
    let loaded = false;
    let loads = 0;
    /** Ends the wait for the list to come on screen. */
    let stopWaiting: (() => void) | null = null;

    function updateCount(): void {
        const count = asHtml(document.getElementById(options.countId));
        const total = boxes().length;
        if (count) count.textContent = total > 0 ? `(${total} ${options.ticked})` : '(none)';
    }

    function userRow(user: ListedUser, chosen: ReadonlySet<string>): HTMLElement {
        const id = normalizedId(user.id);
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.className = `${options.boxClass} jea-switch`;
        box.dataset.userid = id;
        box.checked = chosen.has(id);
        box.addEventListener('change', updateCount);
        const name = document.createElement('span');
        name.textContent = user.name;
        const label = document.createElement('label');
        label.className = 'jea-toggle';
        label.append(box, name);
        const row = document.createElement('div');
        row.className = 'checkboxContainer';
        row.append(label);
        return row;
    }

    /** Draw a checkbox for every user on offer, ticking those the stored setting names. */
    async function load(list: HTMLElement, stored: string, current: number): Promise<void> {
        const chosen = new Set(stored.split(/[,\r\n]+/).map(normalizedId).filter(Boolean));
        try {
            const users = await options.users();
            // A newer load owns the list: this one's ticks are of a setting read before.
            if (current !== loads) return;
            users.sort((a, b) => a.name.localeCompare(b.name));
            list.replaceChildren(...users.map(user => userRow(user, chosen)));
            if (!users.length) list.textContent = options.emptyText;
            updateCount();
            // An empty list leaves nothing to read: a save keeps what is stored.
            loaded = users.length > 0;
            m.autosave.listArrived(options.setting);
            options.drawn?.();
        } catch (error) {
            if (current !== loads) return;
            loaded = false;
            list.textContent = 'Could not load users.';
            console.error(`Failed to load users for ${options.setting}:`, error);
        }
    }

    /** What a save stores: the ticked users, or the setting as it was read while the list does not show them. */
    function value(): string {
        const input = needControl(document.getElementById(options.inputId));
        if (loaded) input.value = boxes().map(box => box.dataset.userid ?? '').join(',');
        return input.value;
    }

    /**
     * Fill the hidden input for a setting that was read, and draw the list when the administrator comes to it, or to the
     * closed group it is in: then it is there when they open that. A save before that keeps what is stored.
     */
    function show(stored: string): void {
        needControl(document.getElementById(options.inputId)).value = stored;
        const list = needHtml(document.getElementById(options.listId));
        const current = ++loads;
        loaded = false;
        // A box ticked while the users are read again would be lost.
        list.textContent = 'Loading users...';
        stopWaiting?.();
        stopWaiting = whenSeen(list.closest('details') ?? list, lifecycle, () => { void load(list, stored, current); });
    }

    return { show, value };
}
