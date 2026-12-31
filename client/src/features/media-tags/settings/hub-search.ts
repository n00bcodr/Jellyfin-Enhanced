/** @file The Media Tags hub in the panel's settings search: every control by its visible label. */
import type { SearchProvider } from '../../settings-panel/public-api';
import { queryElements } from '../../shared/dom';

/**
 * The visible label of a hub control, for the settings search: its aria-label, the [data-je-label] part of its own label
 * (a tile's or a switch's name, not its description), its aria-labelledby text, or its text. `labels`: the first label of
 * each control, read once for all of them (a control's own `labels` walks the whole page).
 */
function controlLabel(el: HTMLElement, labels: ReadonlyMap<Element | null, HTMLLabelElement>): string {
    const text = (node: Element | null | undefined) => (node?.textContent || '').replace(/\s+/g, ' ').trim();
    const ownLabel = el.getAttribute('aria-label');
    if (ownLabel) return ownLabel.trim();
    const named = el.querySelector?.('[data-je-label]');
    if (named) return text(named);
    const label = labels.get(el);
    if (label) return text(label.querySelector('[data-je-label]') || label);
    const by = el.getAttribute('aria-labelledby');
    if (by) return by.split(/\s+/).map((id) => text(document.getElementById(id))).join(' ').trim();
    return text(el);
}

export interface HubSearchEntry { label: string; path: string; el: HTMLElement }

/** The hub's search entries: each control in a tab panel with its label and where it sits ("Groups › Language"). */
export function hubSearchIndex(hub: HTMLElement, section: string, tabNameOf: (tab: string) => string): HubSearchEntry[] {
    const out: HubSearchEntry[] = [];
    const seen = new Set<string>();
    const labels = new Map([...hub.querySelectorAll('label')].reverse().map((label) => [label.control, label] as const));
    for (const panel of queryElements(hub, '[role="tabpanel"]')) {
        const tabName = tabNameOf(`${panel.dataset.tab}`);
        const controls = queryElements(panel, 'input:not([type="hidden"]), select, button, a[href], [role="group"][aria-labelledby], [role="radiogroup"][aria-labelledby]');
        for (const el of controls) {
            if (el.closest('datalist, [data-je-cap-control][hidden]')) continue;
            const label = controlLabel(el, labels);
            if (!label) continue;
            const row = el.closest('.je-tge-row');
            const group = row ? (row.querySelector('.je-tge-name')?.textContent || '').trim() : '';
            const path = [section, tabName, group].filter(Boolean).join(' › ');
            const key = `${path}|${label}`;
            if (seen.has(key)) continue;
            seen.add(key);
            out.push({ label, path, el });
        }
    }
    return out;
}

/** `read` gives the entries there are now; they are read once for the letters typed in one go. */
export function hubSearchProvider(read: () => HubSearchEntry[], reveal: (el: HTMLElement) => void): SearchProvider {
    let index: HubSearchEntry[] | null = null;
    return {
        pane: 'media-tags',
        begin() { index = read(); },
        end() { index = null; },
        /** `query` is lower-case and trimmed. */
        search(query) {
            const words = query.split(/\s+/).filter(Boolean);
            if (!words.length) return [];
            const scored: Array<{ score: number; entry: HubSearchEntry }> = [];
            for (const entry of index ?? read()) {
                const label = entry.label.toLowerCase();
                const hay = `${entry.path} ${entry.label}`.toLowerCase();
                if (!words.every((w) => hay.includes(w))) continue;
                const score = label.startsWith(query) ? 0 : label.includes(query) ? 1 : 2;
                scored.push({ score, entry });
            }
            scored.sort((a, b) => a.score - b.score);
            return scored.map(({ entry }) => ({ label: entry.label, path: entry.path, run: () => reveal(entry.el) }));
        },
    };
}
