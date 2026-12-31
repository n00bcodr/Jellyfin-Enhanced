/**
 * How high in px the content of Jellyfin's own links on an item's page is now (IMDb, TMDB, Trakt), so that JE's links with
 * nothing but an icon (Letterboxd, Seerr, Sonarr, Radarr, Bazarr) match them; `fallback` while none is there. Measured,
 * for a fixed size fits one theme only, and as a box: some themes set a height and take the text's own size to zero.
 */
export function externalLinkIconSize(fallback = 18): number {
    const native = document.querySelector('#itemDetailPage:not(.hide) .itemExternalLinks')
        ?.querySelector('a:not(.letterboxd-link):not(.seerr-link):not(.arr-link):not(.arr-tag-link)');
    if (!native) return fallback;
    const { paddingTop, paddingBottom, borderTopWidth, borderBottomWidth } = getComputedStyle(native);
    const around = [paddingTop, paddingBottom, borderTopWidth, borderBottomWidth].reduce((sum, width) => sum + parseFloat(width), 0);
    const height = native.getBoundingClientRect().height - (Number.isFinite(around) ? around : 0);
    return Number.isFinite(height) && height > 0 ? height : fallback;
}
