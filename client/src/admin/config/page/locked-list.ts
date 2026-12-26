import type { AdminEngine } from '../engine/api';
import { asHtml, materialIcon, setClass } from './dom';

/**
 * List the locked cards of a tab by name in one card, in their place. The cards stay in the page: search and the
 * sidebar still show them.
 * @param title The list's own title, saying what the cards wait for.
 * @param cards The cards the tab's dependency locks.
 */
export function updateLockedList(engine: Pick<AdminEngine, 'sectionTitle'>, title: string, tab: HTMLElement, cards: readonly HTMLElement[], isMet: boolean): void {
    cards.forEach(card => setClass(card, 'jea-listed', !isMet));
    const shown = asHtml(tab.querySelector(':scope > .je-locked-list'));
    const [first] = cards;
    if (isMet || !first) {
        shown?.remove();
        return;
    }
    if (shown) return;
    const list = document.createElement('div');
    list.className = 'je-locked-list je-fieldset-wide';
    const heading = document.createElement('div');
    heading.className = 'je-locked-list-title';
    heading.append(materialIcon('lock'), title);
    const names = document.createElement('ul');
    names.append(...cards.map(card => {
        const item = document.createElement('li');
        const own = card.querySelector(':scope > legend .je-legend-icon');
        item.append(materialIcon(own?.textContent ?? 'tune'), engine.sectionTitle(card));
        return item;
    }));
    list.append(heading, names);
    tab.insertBefore(list, first);
}
