/** An IntersectionObserver for lists that draw their cards as the user scrolls (features/shared/grow-list.ts). */
export function scrolling() {
  const observers = new Set();
  class IntersectionObserver {
    constructor(callback) { this.callback = callback; this.targets = new Set(); observers.add(this); }
    observe(target) { this.targets.add(target); }
    unobserve(target) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); observers.delete(this); }
  }
  return {
    IntersectionObserver,
    /** The end of every drawn list comes near the screen, once. */
    scroll() {
      for (const observer of [...observers]) {
        const entries = [...observer.targets].filter(target => target.isConnected).map(target => ({ target, isIntersecting: true }));
        if (entries.length) observer.callback(entries, observer);
      }
    },
    /** Lists that still have cards to draw. */
    get watching() { return [...observers].filter(observer => observer.targets.size > 0).length; },
  };
}

/** A session whose user can change. */
export function people() {
  let epoch = 0; const listeners = new Map();
  return { session: { getEpoch: () => epoch, isCurrent: value => value === epoch, userScopedKey: key => `${key}:user-${epoch}`,
    onUserChange: (id, callback) => { listeners.set(id, callback); return () => listeners.delete(id); } },
  change() { epoch++; for (const callback of [...listeners.values()]) callback(); } };
}
/** Records every change below a node. */
export function changesIn(h, node) {
  const seen = [];
  new h.window.MutationObserver(records => seen.push(...records)).observe(node, { childList: true, subtree: true, attributes: true, characterData: true });
  return seen;
}
