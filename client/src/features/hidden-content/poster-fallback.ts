import { isMissingItem } from '../shared/item-domain';
import { withTimeout, type lease, type seerrPeers } from './host';
import { decodeSeerrItem, decodeSeerrSearch } from './model';
import { tmdbImage } from '../../core/tmdb-image';

/** The title a card stands for, as far as another picture and Seerr's window for it need to know. */
export interface PosterTitle {
    itemId: string;
    /** Empty when it is not known. */
    tmdbId: string;
    mediaType: 'movie' | 'tv';
    /** TMDB's path of its poster, when the list stores one. */
    posterPath?: string | undefined;
    /** What Seerr can find it by when the TMDB id is not known, or empty. */
    searchName: string;
}

/**
 * What a card does when the Jellyfin poster of its title does not load: show other artwork, and ask Jellyfin whether the
 * title is still there. Only that answer sets `jellyfinRemoved` on `flags`, which sends clicks to Seerr: a picture also
 * fails for a title without one, and when the network or the server does. A TMDB id found by name is left in
 * `resolvedTmdbId`. `token` is the lease of the view the card was drawn for.
 */
export function posterFallback(token: ReturnType<typeof lease>, seerr: ReturnType<typeof seerrPeers>, img: HTMLImageElement, flags: HTMLElement, title: PosterTitle, maxWidth: number): void {
    const { tmdbId, mediaType, posterPath, searchName } = title;
    const hide = () => { img.style.display = 'none'; };
    const show = (path: string) => {
        img.onerror = hide;
        img.referrerPolicy = 'no-referrer';
        img.src = tmdbImage(`w${maxWidth}`, path);
        img.style.display = '';
    };
    const drawn = () => token.current() && img.isConnected;

    if (seerr.moreInfo && (tmdbId || searchName)) {
        withTimeout(token.api.getItem(token.api.getCurrentUserId(), title.itemId)).catch((error: unknown) => {
            if (isMissingItem(error) && drawn()) flags.dataset.jellyfinRemoved = '1';
        });
    }

    if (tmdbId && posterPath) {
        show(posterPath);
    } else if (tmdbId && seerr.api) {
        const details = mediaType === 'tv' ? seerr.api.fetchTvShowDetails : seerr.api.fetchMovieDetails;
        details(parseInt(tmdbId, 10)).then(decodeSeerrItem).then(found => {
            if (!drawn()) return;
            const path = found && (found.posterPath || found.poster_path);
            if (path) show(path); else hide();
        }).catch(hide);
    } else {
        hide();
        if (!searchName || !seerr.api || !seerr.moreInfo) return;
        seerr.api.search(searchName).then(decodeSeerrSearch).then(found => {
            if (!drawn()) return;
            const hit = found?.results?.find(result => result.mediaType === mediaType);
            if (!hit?.id) return;
            flags.dataset.resolvedTmdbId = String(hit.id);
            const path = hit.posterPath || hit.poster_path;
            if (path) show(path);
        }).catch(() => {});
    }
}
