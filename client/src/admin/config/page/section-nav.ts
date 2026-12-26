import { asHtml, needHtml, plainLabel } from './dom';
import type { PageModules } from './modules';
import { ROOM } from '../whats-new-room';

/** What a card is scrolled to stand below. */
type Bars = Pick<PageModules['pinnedBars'], 'pinnedHeight'>;

const MIN_SECTIONS = 4;

/** Scrolls a fieldset's top just below .je-sticky-header (sticky title/search/tab bar). */
export function scrollToCard(fieldset: HTMLElement, bars: Bars): void {
    const offset = bars.pinnedHeight() + 12;
    const targetY = window.scrollY + fieldset.getBoundingClientRect().top - offset;
    window.scrollTo({ top: Math.max(0, targetY), behavior: 'smooth' });
}

/** In-tab section quick-nav: a pill row built from the tab's own <legend> text, for a tab with many fieldsets. Drawn once. */
export function addSectionNav(tab: Element, bars: Bars): void {
    if (tab.querySelector(':scope > .je-section-nav')) return;
    const fieldsets = Array.from(tab.querySelectorAll<HTMLElement>(':scope > fieldset'))
        .filter(fieldset => asHtml(fieldset.querySelector(':scope > legend.sectionTitle')));
    if (fieldsets.length < MIN_SECTIONS) return;

    const nav = document.createElement('div');
    nav.className = 'je-section-nav';
    fieldsets.forEach((fieldset, i) => {
        const label = plainLabel(needHtml(fieldset.querySelector(':scope > legend.sectionTitle')));
        if (!label) return;
        if (!fieldset.id) fieldset.id = tab.id + '-section-' + i;

        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'je-section-nav-chip';
        chip.textContent = label;
        chip.addEventListener('click', () => {
            scrollToCard(fieldset, bars);
            fieldset.classList.add('je-jump-flash-nav');
            setTimeout(() => fieldset.classList.remove('je-jump-flash-nav'), 3000);
        });
        nav.appendChild(chip);
    });
    if (nav.children.length < 2) return;

    // Land after the tab's own intro banner when present, otherwise at the top.
    const intro = asHtml(tab.querySelector(`:scope > .je-info-banner:not(${ROOM})`));
    if (intro) intro.insertAdjacentElement('afterend', nav);
    else tab.insertBefore(nav, tab.firstChild);
}
