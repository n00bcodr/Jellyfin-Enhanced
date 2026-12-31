import { drawRows } from './keyed-rows';

/** Names a row among its siblings, so that it keeps its element when rows come, go or change their order. */
const ROW = 'data-row';
/** A drawn piece of markup: the markup as it was parsed, to compare the next one with, and the element that shows it. */
export interface Drawn { readonly html: string; readonly parsed: Element; readonly live: Element }

/** Copied into this document: only there do images load and Jellyfin's own elements work. */
const adopt = <T extends Node>(node: T): T => document.importNode(node, true);
const kindOf = (element: Element): string => `${element.tagName}.${element.classList[0] ?? ''}`;

function patchAttributes(live: Element, before: Element, after: Element): void {
  for (const { name, value } of after.attributes) {
    if (before.getAttribute(name) === value) continue;
    if (name === 'class') {
      // Only what changed: Jellyfin and the page add classes of their own.
      for (const token of before.classList) if (!after.classList.contains(token)) live.classList.remove(token);
      live.classList.add(...after.classList);
    } else live.setAttribute(name, value);
    // An input the user has typed into no longer follows its attribute.
    if (name === 'value' && live instanceof HTMLInputElement && live.value !== value) live.value = value;
  }
  for (const { name } of [...before.attributes]) if (!after.hasAttribute(name)) live.removeAttribute(name);
}

/** Whether an element is a list of named rows; null when it holds no element at all. */
const holdsRows = (element: Element): boolean | null => element.firstElementChild?.hasAttribute(ROW) ?? null;

function patchRows(live: Element, before: Element, after: Element): void {
  const were = new Map<string, Element>(), drawn = new Map<string, HTMLElement>();
  [...before.children].forEach((row, index) => {
    const there = live.children[index], key = row.getAttribute(ROW) ?? '';
    if (there instanceof HTMLElement) { were.set(key, row); drawn.set(key, there); }
  });
  drawRows(live as HTMLElement, [...after.children].map(row => {
    const key = row.getAttribute(ROW) ?? '';
    return {
      key,
      make: () => adopt(row) as HTMLElement,
      touch: (there: HTMLElement) => { const was = were.get(key); if (was) patch(there, was, row); },
    };
  }), drawn);
}

/**
 * Changes `live`, which was made from `before`, into `after`. Only what differs between the two is touched, so images,
 * focus, typed text and what was filled in later (avatars, links appended to a slot) stay.
 * @returns The element that now stands in its place.
 */
function patch(live: Element, before: Element, after: Element): Element {
  if (before.isEqualNode(after)) return live;
  if (kindOf(before) !== kindOf(after) || after.tagName === 'IMG') {
    const next = adopt(after);
    live.replaceWith(next);
    return next;
  }
  patchAttributes(live, before, after);
  const had = holdsRows(before), has = holdsRows(after);
  // (Drawing rows drops the white space between them, so what follows rows is never compared node by node.)
  if (had && has === false) { live.replaceChildren(...[...after.childNodes].map(adopt)); return live; }
  if (had || (had === null && has)) { patchRows(live, before, after); return live; }
  const were = [...before.childNodes], now = [...after.childNodes], there = [...live.childNodes];
  now.forEach((node, index) => {
    const was = were[index], shown = there[index];
    if (!was || !shown) live.insertBefore(adopt(node), there[were.length] ?? null);
    else if (was instanceof Element && node instanceof Element && shown instanceof Element) patch(shown, was, node);
    else if (!was.isEqualNode(node)) shown.replaceWith(adopt(node));
  });
  for (const node of there.slice(now.length, were.length)) node.remove();
  return live;
}

/**
 * Draws a piece of markup with one root element.
 * @param html - The markup, and `content` what it was parsed to.
 * @param was - What this place shows now, to change into the new markup; without it a new element is made for the caller to insert.
 */
export function drawParsed(html: string, content: DocumentFragment, was?: Drawn): Drawn {
  const parsed = content.firstElementChild;
  if (!parsed) throw new Error('Nothing to draw');
  return { html, parsed, live: was ? patch(was.live, was.parsed, parsed) : adopt(parsed) };
}

/**
 * Draws a piece of markup of which nothing is on screen yet, or nothing worth keeping: in one piece, without the copy to
 * compare the next one with. That is made when there is a next one.
 * @param parse - Parses `html` into a new fragment.
 */
export function drawAnew(html: string, parse: () => DocumentFragment): Drawn {
  const root = (): Element => {
    const element = parse().firstElementChild;
    if (!element) throw new Error('Nothing to draw');
    return element;
  };
  let parsed: Element | undefined;
  return { html, live: document.adoptNode(root()), get parsed() { return parsed ??= root(); } };
}
