/**
 * @file The usage report's icon on the Media Tags tab: on every setting the report sends, as on the configuration
 * page's other tabs.
 */
import { all, find } from './dom';
import type { SectionDef } from './types';

const MARK = '.jea-analytics';

/** After a label's text, once. */
function mark(label: Element | null | undefined, badge: () => Element): void {
    if (label && !label.querySelector(MARK)) label.append(badge());
}

/** Beside a row's control, once. */
function beside(row: Element | null | undefined, control: Element | null, where: InsertPosition, badge: () => Element): void {
    if (row && control && !row.querySelector(`:scope > ${MARK}`)) control.insertAdjacentElement(where, badge());
}

function markSection(s: SectionDef, card: Element, reported: ReadonlySet<string>, badge: () => Element): void {
    const own = (s.fields || []).filter((f) => reported.has(f.key));
    for (const f of own) {
        if (f.type === 'enable') {
            beside(find(card, '.je-ta-grow-head'), find(card, '.je-ta-grow-check'), 'beforebegin', badge);
            continue;
        }
        const control = find(card, `[data-je-setting-id="${f.id}"]`);
        if (!control || f.type === 'custom') continue;
        // A switch row lays its checkbox, first in the markup, out on the right: what follows it stands on its left.
        if (f.type === 'switch') beside(control.closest('.je-ta-switch'), control, 'afterend', badge);
        else mark(control.closest('[data-field-row], li')?.querySelector('[data-je-label]'), badge);
    }
    // "Where to show" switches that write a field of their own.
    for (const control of all(card, '.je-ta-scopes [data-je-field]')) {
        if (reported.has(control.dataset.jeField ?? '')) beside(control.closest('.je-ta-switch'), control, 'afterend', badge);
    }
    // What a section draws itself has no label here (the positions): its title is marked, unless its row is already.
    if (find(card, `.je-ta-grow-head > ${MARK}`)) return;
    if (own.some((f) => f.type === 'custom') || (s.writes || []).some((key) => reported.has(key))) mark(find(card, '.je-ta-card-title, .je-ta-grow-name'), badge);
}

/**
 * Mark what is drawn now. Again after more was drawn: what has its icon keeps the one.
 * @param sections
 * @param reported - The reported PluginConfiguration properties (GET usage/fields).
 * @param badge - Makes the icon (the settings engine's own).
 */
export function markAnalytics(sections: readonly SectionDef[], reported: ReadonlySet<string>, badge: () => Element): void {
    for (const root of all(document, '.je-tag-admin')) {
        for (const s of sections) {
            const card = find(root, `[data-section="${s.id}"]`);
            if (card) markSection(s, card, reported, badge);
        }
    }
}
