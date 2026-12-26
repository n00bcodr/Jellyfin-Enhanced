import { asHtml } from './dom';

/** A few words more ("Default: 2.", a "Full list" link) are not worth hiding. */
const WORTH_HIDING = 40;
/** The end of a sentence: the next one starts with a capital, or the text ends. */
const SENTENCE_END = /[.!?](?=\s+["(]?[A-Z]|\s*$)/g;
const ABBREVIATION = /(e\.g|i\.e|etc|vs|cf)\.$/i;

const hasText = (nodes: readonly ChildNode[]): boolean => nodes.some(node => (node.textContent ?? '').trim() !== '');

/** Where the text after the element's first sentence starts, or null when there is only one. */
function secondSentence(element: HTMLElement): ChildNode | null {
    const nodes = Array.from(element.childNodes);
    for (const [i, node] of nodes.entries()) {
        const after = nodes.slice(i + 1);
        if (node.nodeName === 'BR' || node.nodeName === 'UL') {
            return hasText(nodes.slice(0, i)) && hasText(nodes.slice(i)) ? node : null;
        }
        const words = node.textContent ?? '';
        if (node instanceof Text) {
            for (const stop of words.matchAll(SENTENCE_END)) {
                const end = stop.index + 1;
                if (ABBREVIATION.test(words.slice(0, end))) continue;
                if (words.slice(end).trim() === '' && !hasText(after)) return null;
                return node.splitText(end);
            }
        } else if (node.nodeName !== 'KBD' && node.nodeName !== 'CODE' && /[.!?]$/.test(words.trim()) && hasText(after)) {
            return after[0] ?? null;
        }
    }
    return null;
}

/** Show the first sentence, with a button for the rest. The text stays in the page, so search still finds it. */
function shorten(element: HTMLElement): void {
    if (element.dataset.jeShortened) return;
    element.dataset.jeShortened = '1';
    const start = secondSentence(element);
    if (!start) return;
    const nodes = Array.from(element.childNodes);
    const hidden = nodes.slice(nodes.indexOf(start));
    if (hidden.map(node => node.textContent ?? '').join('').trim().length < WORTH_HIDING) return;
    const rest = document.createElement('span');
    rest.className = 'je-more-rest';
    rest.append(...hidden);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'je-more';
    button.textContent = 'More';
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        const open = element.classList.toggle('je-more-open');
        button.textContent = open ? 'Less' : 'More';
        button.setAttribute('aria-expanded', String(open));
    });
    element.append(rest, button);
}

/** An icon in a card's title that shows that card's text while the Descriptions switch is off. */
function addCardInfo(card: HTMLElement): void {
    const legend = asHtml(card.querySelector(':scope > legend.sectionTitle'));
    if (!legend || legend.querySelector('.je-card-info') || !card.querySelector('.je-setting-description, .jea-note-info')) return;
    // The icon is drawn by CSS, so the legend's text stays the card's name.
    const info = document.createElement('button');
    info.type = 'button';
    info.className = 'je-card-info';
    info.title = 'Show descriptions for this card';
    info.setAttribute('aria-label', info.title);
    info.setAttribute('aria-pressed', 'false');
    info.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        info.setAttribute('aria-pressed', String(card.classList.toggle('je-desc-open')));
    });
    legend.append(info);
}

/**
 * The setting descriptions, card notes and intro of a tab show their first sentence with "More" for the rest. The
 * Descriptions switch decides whether they show at all. Warning notes are always shown whole.
 */
export function shortenDescriptions(tab: ParentNode): void {
    tab.querySelectorAll<HTMLElement>('.je-setting-description > .fieldDescription, .jea-note-info, .je-tab-intro > div, .je-overview-intro > div')
        .forEach(shorten);
    tab.querySelectorAll('fieldset').forEach(addCardInfo);
}
