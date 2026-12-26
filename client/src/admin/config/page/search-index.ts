import type { MountLifecycle } from '../engine/lifecycle';

/** What a search finds a card by: its texts, and the ids, names, texts and icons its controls are marked with. */
export interface CardWords {
    readonly all: string;
    readonly boxes: ReadonlyArray<{ readonly detail: HTMLDetailsElement; readonly all: string }>;
}

/** A text of a card, and how the search reads it. */
export interface CardText { readonly node: Text; readonly lower: string }

const MARKED = '[id], [name], [data-text], [data-icon]';
/** How long cards are read ahead at a time: letters come through in between. */
const READ_MS = 8;

/** All of an element that can be searched for, in small letters. */
function wordsOf(element: Element): string {
    const words = [element.textContent ?? ''];
    element.querySelectorAll<HTMLElement>(MARKED).forEach(({ id, dataset, attributes }) => {
        for (const word of [id, attributes.getNamedItem('name')?.value, dataset.text, dataset.icon]) if (word) words.push(word);
    });
    return words.join(' ').toLowerCase();
}

function textsOf(card: Element): CardText[] {
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    const texts: CardText[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node instanceof Text) texts.push({ node, lower: node.data.toLowerCase() });
    return texts;
}

/**
 * The words of the form's cards. Read once per card, not once per letter: a card is read again when something in it
 * changed, a list that loaded late as well as a row that was added.
 */
export function createSearchIndex(form: HTMLElement, lifecycle: MountLifecycle) {
    const words = new WeakMap<Element, CardWords>();
    const texts = new WeakMap<Element, CardText[]>();

    function forget(records: readonly MutationRecord[], known: ReadonlyArray<WeakMap<Element, unknown>>): void {
        for (const target of new Set(records.map(record => record.target))) {
            for (let element = target instanceof Element ? target : target.parentElement; element && element !== form; element = element.parentElement) {
                for (const map of known) map.delete(element);
            }
        }
    }

    const all = [words, texts];
    const observer = lifecycle.track(new MutationObserver(records => forget(records, all)));
    let watching = false;

    /** Take in what changed up to now: the browser tells of it only after the running task. */
    function upToDate(): void {
        if (watching) {
            forget(observer.takeRecords(), all);
            return;
        }
        watching = true;
        observer.observe(form, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['id', 'name', 'data-text', 'data-icon'] });
    }

    function readWords(card: Element): CardWords {
        let known = words.get(card);
        if (!known) {
            known = { all: wordsOf(card), boxes: Array.from(card.querySelectorAll('details'), detail => ({ detail, all: wordsOf(detail) })) };
            words.set(card, known);
        }
        return known;
    }

    function readTexts(card: Element): readonly CardText[] {
        let known = texts.get(card);
        if (!known) texts.set(card, known = textsOf(card));
        return known;
    }

    return {
        upToDate,
        words: readWords,
        texts: readTexts,
        /** Somebody goes for the search: read what the first one would have to read at once, a few cards at a time. */
        readAhead(cards: readonly Element[]): void {
            upToDate();
            const waiting = [...cards];
            const read = (): void => {
                const until = performance.now() + READ_MS;
                for (let card = waiting.shift(); card; card = performance.now() < until ? waiting.shift() : undefined) {
                    readWords(card);
                    readTexts(card);
                }
                if (waiting.length) lifecycle.timeout(read, 0);
            };
            lifecycle.timeout(read, 0);
        },
        /** The search marks what it found, or takes its marks away: the words stay the same, only the texts are other nodes. */
        marking(write: () => void): void {
            upToDate();
            write();
            forget(observer.takeRecords(), [texts]);
        },
    };
}
