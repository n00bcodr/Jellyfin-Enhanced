import { pickerShows } from './arrival-picker';
import { differs, hasMore, isSame } from './arrival-signature';
import type { ArrivalPage, Signature } from './arrival-types';

interface VersionDependencies {
    /** Redraws tried per change. */
    tries(): number;
    /** Plans a redraw with a change. */
    plan(page: ArrivalPage, base: Signature): void;
    /** Records what the page is drawn with. */
    drew(page: ArrivalPage): void;
}

/**
 * The versions of a movie or episode page: a redraw counts only once Jellyfin's version picker reflects it, is tried
 * again a few times when it doesn't, and is then given up on until the title changes again.
 */
export function createVersions({ tries, plan, drew }: VersionDependencies) {
    /** The page shows `base` now. */
    function commit(page: ArrivalPage, base: Signature): void {
        page.base = base;
        page.failures = null;
        page.abandoned = null;
        drew(page);
    }

    /** A removal left one version: the page starts over as freshly drawn with it. */
    function startOver(page: ArrivalPage, now: Signature): void {
        commit(page, now);
        page.drawing = null;
        page.refreshed = false;
        if (page.pending?.kind === 'reload') page.pending = null;
    }

    return {
        /** The page's newest read: a change waiting for its redraw (or given up on) follows it. */
        track(page: ArrivalPage, now: Signature): void {
            page.latest = now;
            const { base } = page;
            if (!base) return;
            if (now.versions === 1 && (base.versions ?? 0) > 1) {
                startOver(page, now);
                return;
            }
            if (!page.refreshed) return;
            if (page.abandoned && !isSame(now, page.abandoned)) {
                page.abandoned = null;
                page.failures = null;
            }
            if (page.abandoned && differs(now, base) && pickerShows(page, now) === true) commit(page, now);
            const { pending } = page;
            if (pending?.kind !== 'reload' || !page.base) return;
            if (!differs(now, page.base)) page.pending = null;
            else if (!hasMore(now, pending.base)) pending.base = now;
        },
        /** Whether a change planned after a redraw already shows; it then counts as drawn. */
        alreadyShown(page: ArrivalPage, base: Signature): boolean {
            if (!page.refreshed || !page.base || !differs(base, page.base) || pickerShows(page, base) !== true) return false;
            commit(page, base);
            return true;
        },
        /** After a redraw settles: drawn if Jellyfin's picker reflects it, otherwise planned again. */
        settled(page: ArrivalPage, base: Signature): void {
            page.drawing = null;
            const latest = page.latest ?? base;
            const target = hasMore(base, latest) ? latest : base;
            if (pickerShows(page, target) !== false) {
                commit(page, target);
                return;
            }
            const failed = page.failures && isSame(target, page.failures.base) ? page.failures.tries + 1 : 1;
            page.failures = { base: target, tries: failed };
            if (failed >= tries()) page.abandoned = target;
            else if (page.base && differs(latest, page.base)) plan(page, latest);
        },
    };
}
