import { drawAnew, drawParsed, type Drawn } from '../shared/patch-html';
import { growList } from '../shared/grow-list';
import { drawRows } from '../shared/keyed-rows';

/** A piece of the page with one root element: how it reads, and that parsed. */
export interface Markup { readonly html: string; parse(): DocumentFragment }
/** One day of a view, or the empty places before the first one. */
export interface Day {
 readonly key: string;
 /** How many entries it lists. */
 readonly entries: number;
 /** One element. Written when the day is drawn, not before. */
 write(): Markup;
}
/** A view: its markup without the days, and the days that go into the element `list` finds in it. */
export interface CalendarView { readonly html: string; readonly list?: string; readonly days?: readonly Day[] }

/** Days drawn in one go as somebody scrolls down to them. */
const STEP = 4;
/** What the page's own heading and buttons take of a phone's screen, and what a day's name and one entry take at least. */
const ABOVE_PX = 200, NAME_PX = 40, ENTRY_PX = { list: 56, cards: 180 };

/** How many of the days can be on the screen when the first of them begins at `top`: rather a few more than one too few. */
function onScreen(days: readonly Day[], columns: number, cards: boolean, top = ABOVE_PX): number {
 let count = 0;
 for (; count < days.length && top < window.innerHeight; count += columns)
  top += NAME_PX + Math.max(...days.slice(count, count + columns).map(day => day.entries)) * ENTRY_PX[cards ? 'cards' : 'list'];
 return count + 1; // (The empty places before the first day are one of them.)
}

export const day = (key: string, entries: number, write: () => Markup): Day => ({ key, entries, write });
/** @param html Every value in it is escaped by its builder. */
export function markup(html: string): Markup {
 return { html, parse() {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content;
 } };
}
/** What is there already when it reads the same, else changed into the new markup, or made. */
export function drawMarkup({ html, parse }: Markup, was?: Drawn): Drawn {
 return was?.html === html ? was : was ? drawParsed(html, parse(), was) : drawAnew(html, parse);
}

/**
 * The days of the view on screen. Only those on and near the screen are made; the others follow as somebody scrolls down to them
 * (shared/grow-list.ts). A day that is there already changes only where it differs, and in its place: its pictures, the focus and what
 * is being read stay. When days below the screen would change, they are taken out and follow anew: a filter costs the same however far
 * somebody has scrolled before.
 */
export function createDays() {
 let list: HTMLElement | null = null, look = '';
 let days = new Map<string, Day>();
 const drawn = new Map<string, Drawn>();
 let stop = (): void => {};
 function draw({ key, write }: Day): HTMLElement {
  const now = drawMarkup(write(), drawn.get(key));
  drawn.set(key, now);
  return now.live as HTMLElement;
 }
 /** Nothing of what was shown is kept, and nothing more of it is drawn. */
 function clear(): void { stop(); stop = () => {}; list = null; days = new Map(); drawn.clear(); }
 return {
  clear,
  /** @param columns How many days stand beside each other, at most. @param as How their entries look: another look starts anew. */
  show(into: HTMLElement, next: readonly Day[], columns: number, as: string): void {
   if (into !== list || as !== look) clear();
   const were = [...days.keys()], cards = as === 'cards', there = list ? [...into.children].filter(each => !each.hasAttribute('aria-hidden')) : [];
   const same = next.length === were.length && were.every((key, index) => key === next[index]?.key);
   list = into; look = as;
   days = new Map(next.map(day => [day.key, day]));
   for (const key of drawn.keys()) if (!days.has(key)) drawn.delete(key);
   // (A day that is made later is made from what is known by then.)
   const make = ({ key }: Day): HTMLElement => draw(days.get(key) as Day);
   if (!there.length) { stop(); stop = growList(into, next, make, { step: STEP, first: onScreen(next, columns, cards) }); return; }

   const places = there.map(each => each.getBoundingClientRect()), now = new Map(next.map(({ key }, index) => [key, index + 1]));
   /** How many of the days now go up to and with the last of these. */
   const upTo = (keys: readonly string[]): number => Math.max(0, ...keys.map(key => now.get(key) ?? 0));
   const above = upTo(were.slice(0, places.findIndex(({ bottom }) => bottom > 0) + 1)), first = Math.max(0, above - 1);
   const top = (first ? places[were.indexOf(next[first]?.key ?? '')] : into.getBoundingClientRect())?.top;
   // Those above the screen, those on it, and as many as come onto it when these get shorter.
   let count = Math.min(next.length, Math.max(upTo(were.filter((_, index) => (places[index]?.top ?? Infinity) < window.innerHeight)),
    first + onScreen(next.slice(first), columns, cards, top)));
   // What follows stays as long as it reads the same.
   const stays = ({ key, write }: Day): boolean => { const was = drawn.get(key); return was?.live.parentNode === into && was.html === write().html; };
   for (let day = next[count]; day && stays(day); day = next[count]) count++;
   if (same && count === there.length) { next.slice(0, count).forEach(draw); return; }
   stop();
   drawRows(into, next.slice(0, count).map(day => ({ key: day.key, make: () => draw(day), touch: () => { draw(day); } })),
    new Map([...drawn].map(([key, { live }]) => [key, live as HTMLElement])));
   stop = growList(into, next, make, { step: STEP, there: count });
  },
 };
}
