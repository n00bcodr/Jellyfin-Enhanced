/** Details-page release/air-date chips resolved from TMDB via the plugin proxy. */
import { api, bridge, currentUserId, detailsContext } from './host';
import type { DetailsFeatures, ReleaseBridge } from './host';
import { lookupDetailsItem, sessionLease } from './page';
import { lookupSeriesIds } from './series-ids';
import { field, num } from './wire';
import type { DetailsItem } from './wire';
import { pathSegment } from './links';
import {
    episodeInfo, episodeReleaseInfo, formatReleaseDate, movieReleaseInfo, premiereDate,
    seasonReleaseInfo, seriesReleaseInfo, todayIso
} from './release-domain';
import type { ReleaseInfo } from './release-domain';

const JE = bridge<ReleaseBridge>('Release dates');
const ctx = detailsContext(JE);
const internal: DetailsFeatures = ctx.own.features ??= {};

const RELEASEDATE_CACHE_TTL = 60 * 60 * 1000; // 1 hour
// With guards on, an answer also depends on what this user has played, and not
// every change to that is heard of. Long enough to dedupe repeat calls.
const RELEASEDATE_GUARDED_CACHE_TTL = 30 * 1000;
const cacheTtl = () => (ctx.peer('spoilerBlur')?.hasAnyState?.() ? RELEASEDATE_GUARDED_CACHE_TTL : RELEASEDATE_CACHE_TTL);
const releaseDateCache = new Map<string, { infos: ReleaseInfo[]; ts: number }>();
// Spoiler Guard shapes these answers per user and per title; a lookup started
// before a guard change compares this before it caches or draws anything.
let guardRevision = 0;
let releaseOwner: (() => boolean) | null = null;
function resetReleaseOwner(): void {
    guardRevision++;
    releaseOwner = null;
    releaseDateCache.clear();
    document.querySelectorAll('.mediaInfoItem-releaseDate').forEach(chip => chip.remove());
}
function currentReleaseOwner(): () => boolean {
    if (!releaseOwner || !releaseOwner()) {
        resetReleaseOwner();
        releaseOwner = sessionLease(JE.session);
    }
    return releaseOwner;
}

/** Drops every answer on screen, cached or in flight: a guard changed. */
function forgetReleaseDates(): void {
    guardRevision++;
    releaseDateCache.clear();
    document.querySelectorAll('.mediaInfoItem-releaseDate').forEach(chip => chip.remove());
}
window.addEventListener('je:spoiler-state-changed', forgetReleaseDates);
// A guarded title was watched, or not any more: its page is drawn again and asks anew.
let watchedRevision = 0;
JE.core.lifecycle?.register('release-dates').addListener(window, 'je:spoiler-watched-changed', () => { watchedRevision++; releaseDateCache.clear(); });
// A country the signed-in user picks in Elsewhere: listened for while that user is signed in.
let regionListener: AbortController | null = null;
function listenForRegionChange(): void {
    regionListener?.abort();
    regionListener = new AbortController();
    window.addEventListener('je:elsewhere-region-changed', refreshReleaseDates, { signal: regionListener.signal });
}
listenForRegionChange();
JE.session?.onUserChange('release-dates', () => { resetReleaseOwner(); listenForRegionChange(); });

const countryCode = (value: unknown): string => {
    const code = String(value ?? '').trim().toUpperCase();
    return /^[A-Z]{2}$/.test(code) ? code : '';
};
/**
 * The country whose release dates the user sees, in the same order as their streaming providers (the server's
 * ResolveReleaseRegionAsync does this for the Requests page): their Seerr streaming region when the admin follows it,
 * else their Elsewhere country, else the admin's Default Region, else US (upstream e550fe19).
 */
async function releaseRegion(): Promise<string> {
    const config = JE.pluginConfig;
    const seerr = config?.ElsewhereUseSeerrRegion && config.JellyseerrEnabled
        ? await detailsContext(JE).peer('jellyseerrAPI')?.getStreamingRegion?.()
        : null;
    const picked = JE.userConfig?.elsewhere as { Region?: unknown } | undefined;
    return countryCode(seerr) || countryCode(picked?.Region) || countryCode(config?.DEFAULT_REGION) || 'US';
}

/** A TMDB request that failed, already logged: unknown, so never kept as "no dates". */
class TmdbFailure extends Error {}
/** TMDB data, null when TMDB has no such title; rejects with a TmdbFailure when the request failed. */
function tmdbGet(path: string): Promise<unknown> {
    return JE.core.api.fetch(api().getUrl(`/JellyfinEnhanced/tmdb${path}`), { skipRetry: true }).catch((error: unknown) => {
        if (num(field(error, 'status')) === 404) return null;
        console.error(`🪼 Jellyfin Enhanced: Release Date: TMDB request failed for ${path}`, error);
        throw new TmdbFailure(String(error));
    });
}

async function resolveReleaseInfo(itemId: string, item: DetailsItem | null, userId: string | null): Promise<ReleaseInfo[]> {
    const mediaType = item?.Type;
    if (!item) return [];
    if (mediaType === 'Movie') {
        const tmdbId = item.ProviderIds.Tmdb;
        return tmdbId ? movieReleaseInfo(await tmdbGet(`/movie/${pathSegment(tmdbId)}/release_dates`), await releaseRegion()) : [];
    }
    if (mediaType === 'Series') {
        const tmdbId = item.ProviderIds.Tmdb;
        return tmdbId ? seriesReleaseInfo(await tmdbGet(`/tv/${pathSegment(tmdbId)}`)) : [];
    }
    if (mediaType === 'Season' || mediaType === 'Episode') {
        // The show's TMDB id lives on the parent Series; the shared item cache
        // hands every module on the page the same fetch.
        // A series that could not be read rejects: unknown is not "no dates".
        const seriesTmdbId = item.SeriesId ? (await lookupSeriesIds(JE.helpers, itemId, item.SeriesId, userId))?.ProviderIds.Tmdb : undefined;
        if (!seriesTmdbId) return [];
        const show = pathSegment(seriesTmdbId);
        if (mediaType === 'Season') {
            return item.IndexNumber != null
                ? seasonReleaseInfo(await tmdbGet(`/tv/${show}/season/${item.IndexNumber}`), todayIso(new Date()))
                : [];
        }
        // An episode's own PremiereDate wins; TMDB only when it has none.
        const premiere = premiereDate(item.PremiereDate);
        if (premiere) return [episodeInfo(premiere)];
        return (item.ParentIndexNumber != null && item.IndexNumber != null)
            ? episodeReleaseInfo(await tmdbGet(`/tv/${show}/season/${item.ParentIndexNumber}/episode/${item.IndexNumber}`))
            : [];
    }
    return [];
}

/**
 * No dates is a valid outcome (most back-catalog items lack digital/physical
 * dates), so no chip is rendered rather than a dash. The hidden placeholder is
 * inserted synchronously so repeated observer calls dedupe against it. It also
 * stays after a failed lookup: taking it out would be the change that makes the
 * details page place its chips, and so ask, again.
 */
const RETRY_AFTER_FAILURE = 60 * 1000;
const failedLookups = new WeakMap<Element, number>();
async function displayReleaseDate(itemId: string, container: HTMLElement): Promise<void> {
    const owner = currentReleaseOwner();
    const existing = container.querySelectorAll<HTMLElement>('.mediaInfoItem-releaseDate');
    if (existing.length > 0) {
        const first = existing[0], failedAt = first && failedLookups.get(first);
        // A page that is kept and shown again later may ask again after a failure.
        if (first?.dataset.itemId === itemId && (failedAt === undefined || Date.now() - failedAt < RETRY_AFTER_FAILURE)) return;
        existing.forEach(element => element.remove());
    }

    const now = Date.now();
    const cached = releaseDateCache.get(itemId);
    if (cached && (now - cached.ts) < cacheTtl()) {
        container.append(...releaseDateChips(itemId, cached.infos));
        return;
    }

    const placeholder = document.createElement('div');
    placeholder.className = 'mediaInfoItem mediaInfoItem-releaseDate';
    placeholder.dataset.itemId = itemId;
    placeholder.style.display = 'none';
    container.appendChild(placeholder);

    const performFetch = async () => {
        const revision = guardRevision, watchedThen = watchedRevision, room = [placeholder];
        let painted = false;
        try {
            const userId = currentUserId();
            const item = await lookupDetailsItem(JE.helpers, itemId, true, userId);
            // TMDB can take its time: room for the dates such an item has as a rule, two for a film, so that they do not wrap the row when they come.
            placeholder.style.cssText = 'visibility: hidden; min-width: 7em;';
            placeholder.textContent = '\u00a0';
            if (item?.Type === 'Movie') {
                const second = placeholder.cloneNode(true) as HTMLDivElement;
                placeholder.after(second);
                room.push(second);
            }
            requestAnimationFrame(() => { painted = true; });
            const infos = await resolveReleaseInfo(itemId, item, userId);
            if (!owner() || revision !== guardRevision) { room.forEach(chip => { chip.remove(); }); return; }
            if (watchedThen === watchedRevision) releaseDateCache.set(itemId, { infos, ts: now });
            if (!placeholder.isConnected) return; // navigated away while fetching
            fillReleaseDateChips(room, infos);
            if (!painted) room.slice(infos.length).forEach(chip => { chip.remove(); });
        } catch (error) {
            if (!owner() || revision !== guardRevision) { room.forEach(chip => { chip.remove(); }); return; }
            if (!painted) room.forEach(chip => { chip.style.display = 'none'; });
            // Not cached: the next visit asks again.
            failedLookups.set(placeholder, Date.now());
            if (!(error instanceof TmdbFailure)) console.error(`🪼 Jellyfin Enhanced: Release Date: Error fetching release info for ${itemId}:`, error);
        }
    };
    void performFetch();
}

let releaseDateIconFontInjected = false;
function ensureReleaseDateIconFont(): void {
    if (releaseDateIconFontInjected) return;
    const addCSS = JE.helpers?.addCSS;
    if (!addCSS) throw new Error('Jellyfin Enhanced helpers unavailable');
    releaseDateIconFontInjected = true;
    addCSS('je-release-date-symbols', `
            .je-release-date-icon {
                font-family: 'JE Material Symbols Rounded';
                font-weight: normal;
                font-style: normal;
                line-height: 1;
                letter-spacing: normal;
                text-transform: none;
                display: inline-block;
                white-space: nowrap;
                word-wrap: normal;
                direction: ltr;
                -webkit-font-feature-settings: 'liga';
                -moz-font-feature-settings: 'liga';
                font-feature-settings: 'liga';
                -webkit-font-smoothing: antialiased;
            }
        `);
}

function fillReleaseDateChip(chip: HTMLElement, info: ReleaseInfo): void {
    ensureReleaseDateIconFont();
    chip.classList.add(`je-release-date-${info.type}`);
    chip.title = JE.t(info.titleKey);
    chip.style.cssText = 'display: inline-flex; align-items: center; gap: 0.3em; white-space: nowrap;';
    const icon = document.createElement('span');
    icon.className = 'je-release-date-icon';
    icon.style.fontSize = 'inherit';
    icon.textContent = info.icon;
    const date = document.createElement('span');
    date.textContent = formatReleaseDate(info.date);
    chip.replaceChildren(icon, date);
}
// Each date is its own flex sibling (like every other stat chip in this row),
// so the row's flex-wrap breaks lines between whole chips.
function fillReleaseDateChips(room: readonly HTMLElement[], infos: readonly ReleaseInfo[]): void {
    let last = room[0];
    infos.forEach((info, index) => {
        const chip = room[index] ?? last?.cloneNode() as HTMLElement;
        fillReleaseDateChip(chip, info);
        if (!chip.parentNode) last?.after(chip);
        last = chip;
    });
}
/** Where there's no placeholder to fill: the answer is known. */
function releaseDateChips(itemId: string, infos: ReleaseInfo[]): HTMLElement[] {
    return infos.map(info => {
        const chip = document.createElement('div');
        chip.className = 'mediaInfoItem mediaInfoItem-releaseDate';
        chip.dataset.itemId = itemId;
        fillReleaseDateChip(chip, info);
        return chip;
    });
}

/**
 * Asks again for what is on screen, for the country that counts now. The dates there stay until the new ones are known; what
 * could not be asked goes, and the details page tries it once more.
 */
function refreshReleaseDates(): void {
    guardRevision++;
    releaseDateCache.clear();
    const first = document.querySelector<HTMLElement>('#itemDetailPage:not(.hide) .mediaInfoItem-releaseDate');
    const row = first?.parentElement, itemId = first?.dataset.itemId;
    const shown = () => [...row?.querySelectorAll<HTMLElement>('.mediaInfoItem-releaseDate') ?? []].filter(chip => chip.dataset.itemId === itemId);
    document.querySelectorAll('.mediaInfoItem-releaseDate').forEach(chip => { if (!row?.contains(chip)) chip.remove(); });
    if (!itemId) return;
    const owner = currentReleaseOwner(), revision = guardRevision, userId = currentUserId(), now = Date.now();
    const show = (infos: ReleaseInfo[]) => {
        const before = shown();
        if (!owner() || revision !== guardRevision || !before.length) return;
        before[0]?.before(...releaseDateChips(itemId, infos));
        before.forEach(chip => { chip.remove(); });
    };
    void lookupDetailsItem(JE.helpers, itemId, true, userId)
        .then(item => resolveReleaseInfo(itemId, item, userId))
        .then(infos => {
            if (owner() && revision === guardRevision) releaseDateCache.set(itemId, { infos, ts: now });
            show(infos);
        }, () => { show([]); });
}
internal.displayReleaseDate = displayReleaseDate;
internal.refreshReleaseDates = refreshReleaseDates;
