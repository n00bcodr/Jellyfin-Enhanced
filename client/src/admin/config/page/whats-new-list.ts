import { materialIcon } from './dom';
import type { WhatsNewEntry } from './types';

/** The plugin version whose list was collapsed: a newer version opens it again. */
const COLLAPSED_KEY = 'je-whats-new-collapsed';

function collapsedVersion(): string | null {
    try {
        return localStorage.getItem(COLLAPSED_KEY);
    } catch {
        return null; // private mode
    }
}

function rememberCollapsed(version: string | null): void {
    try {
        if (version === null) localStorage.removeItem(COLLAPSED_KEY);
        else localStorage.setItem(COLLAPSED_KEY, version);
    } catch { /* private mode: not remembered */ }
}

function chip(entry: WhatsNewEntry, open: (entry: WhatsNewEntry) => void): HTMLElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'je-whats-new-chip';
    button.textContent = entry.title;
    button.setAttribute('aria-label', `${entry.tabLabel}: ${entry.title}`);
    button.addEventListener('click', () => open(entry));
    return button;
}

/** The new settings as chips, one row per tab. */
function rows(entries: readonly WhatsNewEntry[], open: (entry: WhatsNewEntry) => void): HTMLElement {
    const list = document.createElement('div');
    list.className = 'je-whats-new-list';
    const chipsOf = new Map<string, HTMLElement>();
    for (const entry of entries) {
        let chips = chipsOf.get(entry.tabLabel);
        if (!chips) {
            const row = document.createElement('div');
            row.className = 'je-whats-new-row';
            const name = document.createElement('span');
            name.className = 'je-whats-new-tab';
            name.textContent = entry.tabLabel;
            chips = document.createElement('div');
            chips.className = 'je-whats-new-chips';
            row.append(name, chips);
            list.append(row);
            chipsOf.set(entry.tabLabel, chips);
        }
        chips.append(chip(entry, open));
    }
    return list;
}

/** What the What's New banner lists, with the button that collapses it and the line shown in its place then. */
export function whatsNewList(entries: readonly WhatsNewEntry[], pluginVersion: string, open: (entry: WhatsNewEntry) => void): { list: HTMLElement; summary: HTMLElement; toggle: HTMLElement } {
    const list = rows(entries, open);
    const summary = document.createElement('span');
    summary.className = 'je-whats-new-summary';
    summary.textContent = entries.length === 1 ? '1 area has new settings' : `${entries.length} areas have new settings`;
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'je-whats-new-toggle';
    const show = (collapsed: boolean): void => {
        list.hidden = collapsed;
        summary.hidden = !collapsed;
        toggle.replaceChildren(collapsed ? 'Show' : 'Hide', materialIcon(collapsed ? 'expand_more' : 'expand_less'));
        toggle.setAttribute('aria-expanded', String(!collapsed));
    };
    show(collapsedVersion() === pluginVersion);
    toggle.addEventListener('click', () => {
        const collapsed = !list.hidden;
        show(collapsed);
        rememberCollapsed(collapsed ? pluginVersion : null);
    });
    return { list, summary, toggle };
}
