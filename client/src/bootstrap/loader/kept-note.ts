/**
 * What JE's own pages showed last is kept in this browser between two page loads (docs/rewrite/live.md). Every page load needs
 * only this of it: whose it is, and deleting it once that is over. The rest comes with the pages (core/kept-pages.ts).
 */
import { KEEP_MS, PAGES, type Live } from '../../core/live';

/**
 * To be called with the server's mark of the user and of everything that decides what they may see (`Live.Kept`), empty when it
 * cannot tell or nobody is signed in, and before anybody is told: pages may draw at once. What was kept under another one is
 * deleted, and so is what is all too old.
 * @param mark None: the user has hidden or unhidden titles here, and the server's mark for that comes with the next start.
 */
export function keptFor(live: Live, mark?: string): void {
    const { owner, since } = live.kept;
    // Nothing said before a change outlasts a failure. (A server that cannot tell says each time that it may be another one.)
    if (!mark || owner !== mark) live.kept = { owner: mark ?? owner, since: since || owner || !mark ? Date.now() : 0 };
    try {
        // Nobody who never opened such a page has a note, or the store.
        const [whose, at] = localStorage.getItem(PAGES)?.split('\n') ?? [];
        if (whose && (whose !== mark || Date.now() - +at! >= KEEP_MS)) {
            localStorage.removeItem(PAGES);
            indexedDB.deleteDatabase(PAGES);
        }
    } catch { /* No store: nothing was kept. */ }
}
