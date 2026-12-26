export function required<T extends HTMLElement>(root: ParentNode, selector: string): T {
 const element = root.querySelector<T>(selector);
 if (!element) throw new Error('Missing bookmark control: ' + selector);
 return element;
}
/** An element from markup whose every value is escaped by its builder. */
export function parsed(html: string): DocumentFragment {
 const template = document.createElement('template');
 template.innerHTML = html;
 return template.content;
}
const QUICK_MS = 400;
/**
 * Tells a press of its own from the second click of a double click, or a key that is held down: when a row goes at once, the
 * next one is where the first was.
 */
export function createPressGuard(): () => boolean {
 let last = -Infinity;
 return () => {
  const now = performance.now(), isOwn = now - last >= QUICK_MS;
  last = now;
  return isOwn;
 };
}
