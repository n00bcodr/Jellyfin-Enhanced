import { lease, type BookmarksContext } from './host';
import { holdFocus } from '../shared/modal-focus';
export function createLifetime(ctx: BookmarksContext, name: string) {
 const JE = ctx.core, own = ctx.own;
 own.bookmarkLifetimes ??= {};
 own.bookmarkLifetimes[name]?.dispose();
 const cleanup = new Set<() => void>();
 const dialogs = new Set<() => void>();
 let disposed = false;
 let generation = 0;
 const keep = (value: unknown) => {
  if (typeof value === 'function') cleanup.add(() => value());
  else if (typeof value === 'object' && value !== null && 'unsubscribe' in value && typeof value.unsubscribe === 'function') {
   const unsubscribe = value.unsubscribe.bind(value); cleanup.add(() => unsubscribe());
  }
 };
 const keepTeardown = (value: unknown) => {
  if (typeof value === 'object' && value !== null && 'teardown' in value && typeof value.teardown === 'function') {
   const teardown = value.teardown.bind(value); cleanup.add(() => teardown());
  } else keep(value);
 };
 const listen = (target: EventTarget, event: string, callback: EventListener, capture = false) => {
  target.addEventListener(event, callback, capture);
  cleanup.add(() => target.removeEventListener(event, callback, capture));
 };
 const interval = (callback: () => void, delay: number) => {
  const id = window.setInterval(() => {if (!disposed) callback();}, delay);
  cleanup.add(() => window.clearInterval(id)); return id;
 };
 /**
  * Makes a window that is on the page a dialog, with the focus in it, in the task that opened it.
  * @param closed Called once when it closes, however it does.
  */
 const modal = (element: HTMLElement, closed?: () => void) => {
  const close = () => {
   if (!dialogs.delete(close)) return;
   element.remove(); cleanup.delete(close);
   document.removeEventListener('viewshow', close);
   releaseFocus();
   closed?.();
  };
  cleanup.add(close); dialogs.add(close);
  document.addEventListener('viewshow', close);
  const releaseFocus = holdFocus(JE, element, close);
  // Beside the window: but the second click of the double click that opened it is not meant for it.
  element.addEventListener('click', event => { if (event.target === element && event.detail < 2) close(); });
  (element.querySelector<HTMLElement>('input') || element.querySelector<HTMLElement>('button') || element).focus();
  return close;
 };
 const cancelPending = () => {
  generation++;
  for (const close of dialogs) close();
 };
 const dispose = () => {
  if (disposed) return;
  disposed = true;
  cancelPending();
  for (const release of cleanup) release();
  cleanup.clear();
 };
 const result = {dispose, cancelPending, keep: keepTeardown, listen, interval, modal, current: () => {
  const current = lease(JE), version = generation; return () => !disposed && generation === version && current();
 }};
 own.bookmarkLifetimes[name] = result;
 keep(JE.session?.onUserChange('bookmarks-' + name, () => {
  for (const close of dialogs) close();
  document.querySelectorAll('.je-bm-player-modal-overlay, .je-bm-library-modal-overlay, .je-bookmark-marker').forEach(el => el.remove());
  document.querySelectorAll('.sections.bookmarks').forEach(el => el.replaceChildren());
 }));
 // Only the document's own unload disposes: jellyfin-web dispatches a bubbling legacy `pagehide` on the view it
 // hides (it reaches window with that element as target), and a back/forward-cache hide (persisted) may be shown again.
 listen(window, 'pagehide', event => {if (event.target === window && !(event as PageTransitionEvent).persisted) dispose();});
 return result;
}
