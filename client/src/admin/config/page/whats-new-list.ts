import { materialIcon } from './dom';
import type { WhatsNewEntry, WhatsNewRelease } from './types';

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

/** The link to one release's notes. */
export function releaseNotesLink(version: string): HTMLElement {
    const link = document.createElement('a');
    link.href = 'https://github.com/n00bcodr/Jellyfin-Enhanced/releases/tag/' + encodeURIComponent(version);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.className = 'je-whats-new-release-link';
    link.append(materialIcon('open_in_new'), 'Release notes');
    return link;
}

export function releaseDate(date: string): HTMLElement {
    const when = document.createElement('span');
    when.className = 'je-whats-new-date';
    when.textContent = date;
    return when;
}

/** One release as a dropdown: its version, date and notes, and its rows. */
function dropdown(release: WhatsNewRelease, open: (entry: WhatsNewEntry) => void): HTMLDetailsElement {
    const box = document.createElement('details');
    box.className = 'je-whats-new-release';
    const summary = document.createElement('summary');
    const name = document.createElement('strong');
    name.textContent = release.version ? 'v' + release.version : 'Not released yet';
    summary.append(name);
    if (release.date) summary.append(releaseDate(release.date));
    if (release.version) summary.append(releaseNotesLink(release.version));
    box.append(summary, rows(release.entries, open));
    return box;
}

/**
 * What the What's New banner lists, with the button that collapses it and the line shown in its place then. One release's
 * settings are listed as they are, the banner's heading names it; several get a dropdown each, the first one open.
 */
export function whatsNewList(releases: readonly WhatsNewRelease[], pluginVersion: string, open: (entry: WhatsNewEntry) => void): { list: HTMLElement; summary: HTMLElement; toggle: HTMLElement } {
    const [first] = releases;
    const list = first && releases.length === 1 ? rows(first.entries, open) : document.createElement('div');
    list.className = 'je-whats-new-list';
    if (releases.length > 1) {
        list.append(...releases.map((release, index) => {
            const box = dropdown(release, open);
            box.open = index === 0;
            return box;
        }));
    }
    // A card that several releases added settings to is one area.
    const areas = new Set(releases.flatMap(release => release.entries.map(entry => `${entry.tabLabel}:${entry.title}`))).size;
    const summary = document.createElement('span');
    summary.className = 'je-whats-new-summary';
    summary.textContent = areas === 1 ? '1 area has new settings' : `${areas} areas have new settings`;
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'je-whats-new-toggle';
    const show = (collapsed: boolean): void => {
        list.hidden = collapsed;
        // Shown again it is as on the next visit, whose room is measured now (whats-new-room.ts).
        if (collapsed) list.querySelectorAll('details').forEach((box, index) => { box.open = index === 0; });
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
