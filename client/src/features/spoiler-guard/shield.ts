/**
 * A guard that goes on counts from the press on, but only the server can leave out what it hides. Until its answer is drawn,
 * those parts of what is open cannot be made out (`[data-je-guarding]` in spoiler-guard.css).
 */
import type { Prefs, SpoilerHost } from './host';

const SHIELD = 'data-je-guarding';

const hides = (rule: boolean | undefined, wish: boolean | null | undefined): boolean => rule !== false && wish !== false;

/** What the server will leave out of a title's own page, by the same settings as SpoilerFieldStripFilter.cs. */
function hiddenParts(config: SpoilerHost['pluginConfig'], prefs: Prefs, series: boolean): string {
    const parts: Record<string, boolean> = {
        overview: series ? hides(config?.SpoilerStripSeriesOverview ?? config?.SpoilerStripOverview, prefs.HideSeriesDescriptions) : hides(config?.SpoilerStripOverview, prefs.HideEpisodeDescriptions),
        seasons: hides(config?.SpoilerStripOverview, prefs.HideEpisodeDescriptions),
        tagline: hides(config?.SpoilerStripTaglines, prefs.HideTaglines),
        ratings: hides(config?.SpoilerStripRatings, prefs.HideRatings),
        tags: hides(config?.SpoilerStripTags, prefs.HideTags),
        titles: hides(config?.SpoilerReplaceTitle, prefs.ReplaceEpisodeTitles),
        reviews: hides(config?.SpoilerStripReviews, prefs.HideReviews)
    };
    return Object.keys(parts).filter(part => parts[part]).join(' ');
}

/**
 * Covers a title's page or window. What has been watched stays as it is: the guard shows that. A card does not say that its
 * season is the first or was begun, nor that a chapter was reached: those are covered too, until the server has answered. A
 * collection is left out, as its own page is not guarded. So is what only the server's settings know: the regular cast and a
 * film's poster, where an administrator hides them.
 */
export function shield(root: Element, JE: SpoilerHost, prefs: Prefs, kind: string): void {
    if (kind !== 'series' && kind !== 'movie') return;
    if (kind === 'movie' && root.querySelector('.btnPlaystate[data-played="true"]')) return;
    const config = JE.pluginConfig, parts = hiddenParts(config, prefs, kind === 'series');
    root.setAttribute(SHIELD, parts);
    // Each card by itself: the lists of a page are drawn after its title.
    const cover = (cards: string, hidden: string): void => {
        if (hidden) for (const card of root.querySelectorAll(cards)) if (!card.querySelector('.playedIndicator')) card.setAttribute(SHIELD, hidden);
    };
    const episodePicture = config?.SpoilerKeepEpisodeThumbnails !== true && prefs.HideEpisodeThumbnails !== false;
    cover('.card[data-type="Episode"], .listItem[data-type="Episode"]', `${episodePicture ? 'picture ' : ''}${parts}`);
    const seasonPicture = config?.SpoilerKeepSeasonPosters !== true && prefs.HideSeasonPosters !== false;
    cover('.card[data-type="Season"], .listItem[data-type="Season"], .season-card', `${seasonPicture ? 'picture ' : ''}${parts}`);
    cover('.chapterCard', hides(config?.SpoilerStripChapters, prefs.HideChapterNames) ? 'picture titles' : 'picture');
    if (hides(config?.SpoilerStripCast, prefs.HideCast)) cover('#guestCastContent .card', 'picture titles');
}

/** Takes it off again: of everything, or (`own`) only of what comes with the title itself, as lists are drawn later. */
export function unshield(root: Element, own = false): void {
    root.removeAttribute(SHIELD);
    if (!own) for (const part of root.querySelectorAll(`[${SHIELD}]`)) part.removeAttribute(SHIELD);
}

export interface PageShield {
    /** The server has it: the next drawing of the title is from its answer, and is uncovered in the same frame. */
    saved(): void;
    /** Nothing is covered or uncovered from here on any more; what is covered stays so. */
    end(): void;
}

/** Covers a page, and what is drawn on it before the server has it: lists of an answer from before the press can still arrive. */
export function shieldPage(page: Element, JE: SpoilerHost, prefs: Prefs, kind: string): PageShield {
    const cover = (): void => { shield(page, JE, prefs, kind); };
    let saved = false;
    const observer = new MutationObserver(records => {
        if (!saved || !records.some(({ target }) => target instanceof Element && target.matches('.nameContainer'))) { cover(); return; }
        // (With the title come its chapters and guest stars, from the same answer.)
        observer.disconnect();
        unshield(page, true);
    });
    cover();
    if (page.hasAttribute(SHIELD)) observer.observe(page, { childList: true, subtree: true });
    return { saved() { saved = true; }, end() { observer.disconnect(); } };
}
