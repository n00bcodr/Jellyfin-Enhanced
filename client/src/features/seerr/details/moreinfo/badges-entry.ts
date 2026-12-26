import { bridge, moreInfoRegistry, translator, type MediaType, type TmdbId } from '../../host-details';
import { openableItemId } from '../../core/library-item';
import { filled, num, record, str, type JsonRecord } from '../domain/json';
import { addressOn } from '../../../../core/http-url';
import { detailsHref, externalLinkAttrs, seerrPage } from '../domain/links';
import { downloadPercent, tmdbIdOf, uniqueDownloads } from '../domain/media';
import { FRESH_SVG, IMDB_BADGE_SVG, IMDB_FACT_SVG, JELLYFIN_4K_SVG, JELLYFIN_SVG, LETTERBOXD_SVG, POPCORN_FULL_SVG, POPCORN_SPILLED_SVG, ROTTEN_SVG, RT_SVG, SEERR_SVG, SIMKL_SVG, TMDB_FACT_SVG, tmdbSvg, TRAKT_SVG, TVDB_SVG } from './badge-icons';
import { escapeHtml } from '../../../../core/ui/escape-html';

const JE = bridge();
const internal = moreInfoRegistry(JE);
const t = translator(JE);
const isTv = (): boolean => JE.core?.ui?.isTvLayout?.() === true;

// A TV app has one window, so an external link opens as a QR code for a phone instead. Only the literal
// public routes built here qualify.
const PHONE_ROUTES: ReadonlyArray<readonly [string, RegExp]> = [
    ['IMDb', /^https:\/\/www\.imdb\.com\/title\/tt[0-9]{7,10}\/?$/],
    ['SIMKL', /^https:\/\/api\.simkl\.com\/redirect\?to=Simkl&imdb=tt[0-9]{7,10}$/],
    ['TMDB', /^https:\/\/www\.themoviedb\.org\/(movie|tv)\/[1-9]\d{0,9}(?:\?language=en)?$/],
    ['TheTVDB', /^https:\/\/www\.thetvdb\.com\/\?tab=series&id=[1-9]\d{0,9}$/],
    ['Rotten Tomatoes', /^https:\/\/www\.rottentomatoes\.com\/(?:m\/[a-z0-9_-]+|tv\/[a-z0-9_-]+(?:\/s\d{1,3})?)\/?$/i],
    ['Trakt', /^https:\/\/trakt\.tv\/search\/tmdb\/[1-9]\d{0,9}\?id_type=(movie|show)$/],
    ['Letterboxd', /^https:\/\/letterboxd\.com\/tmdb\/[1-9]\d{0,9}$/],
];

/** The site a phone link opens, or null when the URL is not one of PHONE_ROUTES in its canonical form. */
function phoneProvider(url: unknown): string | null {
    if (typeof url !== 'string' || url.length > 256 || /[^!-~]/.test(url)) return null;
    const route = PHONE_ROUTES.find(([, pattern]) => pattern.test(url));
    if (!route) return null;
    try {
        return new URL(url).href === url ? route[0] : null;
    } catch {
        return null;
    }
}

const phoneLabel = (provider: string): string => t('tv_phone_open').replace('{provider}', provider);

type LinkTag = 'a' | 'button' | 'span';

/**
 * The element of a link out of the app: a link to a new window, or on the TV layout a button that shows the page as
 * a QR code, and plain text when the page is not one PHONE_ROUTES knows.
 */
function externalTag(provider: string | undefined, url: string | null): LinkTag {
    if (!isTv()) return 'a';
    return provider && phoneProvider(url) === provider ? 'button' : 'span';
}

function externalAttrs(tag: LinkTag, provider: string | undefined, url: string | null): string {
    if (tag === 'a') return `is="emby-linkbutton" ${externalLinkAttrs(url ?? '', escapeHtml)}`;
    if (tag === 'span' || !provider) return '';
    return `type="button" data-qr="${escapeHtml(url ?? '')}" aria-label="${escapeHtml(phoneLabel(provider))}"`;
}

function badge(provider: string, href: string | null, title: string, iconClass: string, icon: string, valueClass: string, value: string): string {
    const tag = externalTag(provider, href);
    return `
                <${tag} ${externalAttrs(tag, provider, href)} class="je-more-info-rating-badge-item" title="${escapeHtml(title)}">
                    <span class="je-more-info-rating-icon ${iconClass}">${icon}</span>
                    <span class="${valueClass}">${escapeHtml(value)}</span>
                </${tag}>
            `;
}

/** Rotten Tomatoes' page for a title. Both reply shapes keep it on the RT record. */
function rottenTomatoesUrl(ratings: JsonRecord | null): string | null {
    return addressOn('rottentomatoes.com', record(ratings?.rt)?.url) ?? addressOn('rottentomatoes.com', ratings?.url);
}

/** Rating logos for the right panel: RT critics and audience, IMDb, then the TMDB user score. */
function buildRatingLogos(rawRatings: unknown, details: unknown, mediaType: MediaType, tmdbId: TmdbId): string {
    const logos: string[] = [];
    const ratings = record(rawRatings);
    const rt = record(ratings?.rt);
    const critics = num(rt?.criticsScore);
    if (critics !== undefined) {
        const criticState = filled(rt?.criticsRating)?.toLowerCase();
        const fresh = criticState ? criticState.includes('fresh') : critics >= 60;
        const link = rottenTomatoesUrl(ratings) ?? 'https://www.rottentomatoes.com';
        logos.push(badge('Rotten Tomatoes', link, 'Rotten Tomatoes Tomatometer', 'je-more-info-rt', fresh ? FRESH_SVG : ROTTEN_SVG, 'je-more-info-rating-percent', `${critics}%`));
        const audience = num(rt?.audienceScore);
        if (audience !== undefined) {
            const audienceState = filled(rt?.audienceRating)?.toLowerCase();
            const upright = audienceState ? audienceState.includes('upright') : audience >= 60;
            logos.push(badge('Rotten Tomatoes', link, 'Rotten Tomatoes Audience Score', 'je-more-info-popcorn', upright ? POPCORN_FULL_SVG : POPCORN_SPILLED_SVG, 'je-more-info-rating-percent', `${audience}%`));
        }
    }

    const media = record(details);
    const imdb = record(ratings?.imdb);
    const imdbScore = num(imdb?.criticsScore);
    if (imdbScore) {
        // A browser follows only an IMDb title page; a phone link may fall back to the title's IMDb ID.
        const imdbUrl = filled(imdb?.url);
        const imdbId = filled(record(media?.externalIds)?.imdbId) ?? filled(media?.imdbId);
        const link = isTv()
            ? imdbUrl ?? (imdbId ? `https://www.imdb.com/title/${imdbId}` : null)
            : imdbUrl && /^https:\/\/www\.imdb\.com\/title\/tt[0-9]+\/?$/.test(imdbUrl) ? imdbUrl : 'https://www.imdb.com';
        logos.push(badge('IMDb', link, 'IMDb Rating', 'je-more-info-imdb', IMDB_BADGE_SVG, 'je-more-info-rating-score', imdbScore.toFixed(1)));
    }

    const average = num(media?.voteAverage);
    if (average && tmdbId && mediaType) {
        const votes = num(media?.voteCount);
        const score = t('jellyseerr_modal_user_score');
        const title = votes !== undefined ? `${score} (${t('mdblist_ratings_votes', '', { count: votes.toLocaleString(JE.core?.mediaLanguage?.dateLocale?.()) })})` : score;
        const icon = tmdbSvg(escapeHtml(`tmdb_grad_${String(tmdbId).replace(/[^0-9]/g, '')}`));
        logos.push(badge('TMDB', `https://www.themoviedb.org/${mediaType}/${tmdbId}`, title, 'je-more-info-tmdb', icon, 'je-more-info-rating-percent', `${Math.round(average * 10)}%`));
    }
    return logos.length ? `<div class="je-more-info-ratings-row">${logos.join('')}</div>` : '';
}

const viewOn = (site: string): string => t('jellyseerr_view_on', site, { site });

interface FactLink { href: string; title: string; className: string; svg: string; internal?: boolean; provider?: string }

/** The links to this title elsewhere. Each appears only when the title has that target. */
function buildMediaFacts(rawDetails: unknown, mediaType: MediaType, tmdbId: TmdbId): string {
    if (!tmdbId) return '';
    const details = record(rawDetails) ?? {};
    const externalIds = record(details.externalIds);
    const info = record(details.mediaInfo);
    const ratings = record(details.ratings);

    const imdbId = filled(externalIds?.imdbId) ?? filled(details.imdbId);
    const tvdbId = mediaType === 'tv' ? num(externalIds?.tvdbId) ?? filled(externalIds?.tvdbId) : null;
    const seerrBase = JE.jellyseerrAPI?.resolveJellyseerrBaseUrl?.() ?? '';
    const rtLink = rottenTomatoesUrl(ratings);

    // A 4K deep link needs genuine 4K availability and a library item of its own.
    const jellyfinId = openableItemId(info);
    const candidate4k = info?.status4k === JE.seerrStatus?.MEDIA.AVAILABLE ? openableItemId(info, true) : null;
    const jellyfinId4k = candidate4k && candidate4k !== jellyfinId ? candidate4k : null;

    const links: Array<FactLink | null> = [
        jellyfinId ? { href: detailsHref(jellyfinId), title: t('requests_open_in_app', '', { app: 'Jellyfin' }), className: 'je-more-info-fact jellyfin', svg: JELLYFIN_SVG, internal: true } : null,
        jellyfinId4k ? { href: detailsHref(jellyfinId4k), title: t('jellyseerr_open_4k_in_app', '', { app: 'Jellyfin' }), className: 'je-more-info-fact jellyfin jellyfin-4k', svg: JELLYFIN_4K_SVG, internal: true } : null,
        seerrBase ? { href: seerrPage(seerrBase, mediaType, tmdbId), title: viewOn('Seerr'), className: 'je-more-info-fact jellyseerr', svg: SEERR_SVG } : null,
        { href: `https://www.themoviedb.org/${mediaType}/${tmdbId}?language=en`, title: viewOn('TMDB'), provider: 'TMDB', className: 'je-more-info-fact tmdb', svg: TMDB_FACT_SVG },
        tvdbId ? { href: `https://www.thetvdb.com/?tab=series&id=${tvdbId}`, title: viewOn('TheTVDB'), provider: 'TheTVDB', className: 'je-more-info-fact tvdb', svg: TVDB_SVG } : null,
        imdbId && /^tt[0-9]+$/.test(imdbId) ? { href: `https://www.imdb.com/title/${imdbId}`, title: viewOn('IMDb'), provider: 'IMDb', className: 'je-more-info-fact imdb', svg: IMDB_FACT_SVG } : null,
        rtLink ? { href: rtLink, title: viewOn('Rotten Tomatoes'), provider: 'Rotten Tomatoes', className: 'je-more-info-fact rt', svg: RT_SVG } : null,
        { href: `https://trakt.tv/search/tmdb/${tmdbId}?id_type=${mediaType === 'movie' ? 'movie' : 'show'}`, title: viewOn('Trakt'), provider: 'Trakt', className: 'je-more-info-fact trakt', svg: TRAKT_SVG },
        mediaType === 'movie' ? { href: `https://letterboxd.com/tmdb/${tmdbId}`, title: viewOn('Letterboxd'), provider: 'Letterboxd', className: 'je-more-info-fact letterboxd', svg: LETTERBOXD_SVG } : null,
        imdbId ? { href: `https://api.simkl.com/redirect?to=Simkl&imdb=${encodeURIComponent(imdbId)}`, title: viewOn('SIMKL'), provider: 'SIMKL', className: 'je-more-info-fact simkl', svg: SIMKL_SVG } : null,
    ];
    const shown = links.filter((link): link is FactLink => link !== null);
    return `
        <div class="je-more-info-media-facts" aria-label="${escapeHtml(t('jellyseerr_modal_links'))}">
            <div class="je-more-info-media-facts-row">
                ${shown.map(link => {
                    const tag = link.internal ? 'a' : externalTag(link.provider, link.href);
                    const attrs = link.internal ? `is="emby-linkbutton" href="${escapeHtml(link.href)}"` : externalAttrs(tag, link.provider, link.href);
                    return `
                    <${tag} class="${link.className}" ${attrs} title="${escapeHtml(link.title)}">
                        ${link.svg}
                    </${tag}>
                `;
                }).join('')}
            </div>
        </div>
    `;
}

/** Fills in the ratings, which come after the rest. Nothing else of the window is drawn for them. */
function placeRatings(modal: HTMLElement, data: JsonRecord, mediaType: MediaType, ratings: unknown): void {
    const tmdbId = tmdbIdOf(data), mount = modal.querySelector('[data-mount="ratings"]');
    data.ratings = ratings;
    if (mount) mount.innerHTML = buildRatingLogos(ratings, data, mediaType, tmdbId);
    // The facts panel links to Rotten Tomatoes once its page is known.
    const facts = modal.querySelector('.je-more-info-media-facts');
    if (facts && ratings) facts.outerHTML = buildMediaFacts(data, mediaType, tmdbId);
}

function resolveStatusLabel(status: number, status4k: number, downloads: readonly unknown[] = [], downloads4k: readonly unknown[] = [], is4kChip = false) {
    const seerrStatus = JE.seerrStatus;
    if (!seerrStatus) throw new Error('Seerr status unavailable');
    const active = (is4kChip ? downloads4k : downloads).length > 0;
    const { labelKey, cssClass } = seerrStatus.getChipConfig(seerrStatus.resolveDisplayStatus(is4kChip ? status4k : status, active));
    const text = t(labelKey, labelKey);
    return { text: is4kChip ? `4K ${text}` : text, className: cssClass };
}

function buildStatusChip(status: number, status4k: number, downloads: readonly unknown[] = [], downloads4k: readonly unknown[] = [],
    jellyfinId: string | null = null, jellyfinId4k: string | null = null, is4kChip = false): HTMLElement {
    const chip = document.createElement('div');
    chip.className = 'je-status-chip';
    const { text, className } = resolveStatusLabel(status, status4k, downloads, downloads4k, is4kChip);
    // In the user's library, the chip links to the item.
    const itemId = is4kChip ? jellyfinId4k : jellyfinId;
    if (itemId) {
        const link = document.createElement('a');
        link.href = detailsHref(itemId);
        link.textContent = text;
        link.style.cssText = 'color: inherit; text-decoration: none; cursor: pointer;';
        chip.appendChild(link);
    } else {
        chip.textContent = text;
    }
    chip.classList.add(className);
    return chip;
}

/** Seerr passes on what Sonarr or Radarr calls it; one that JE does not know stays as it is. */
function statusText(status: string): string {
    const name = status.toLowerCase(), key = `downloads_status_${name === 'delay' ? 'delayed' : name === 'downloadclientunavailable' ? 'client_unavailable' : name}`;
    const text = t(key);
    return text === key ? status : text;
}
function buildDownloadBars(downloads: readonly unknown[] = [], downloads4k: readonly unknown[] = []): HTMLElement | null {
    const all = uniqueDownloads(downloads, downloads4k);
    if (!all.length) return null;
    const wrapper = document.createElement('div');
    wrapper.className = 'je-download-bars';
    for (const download of all) {
        const percent = downloadPercent(download);
        if (percent === null) continue;
        const eta = JE.jellyseerrUI?.formatEtaText?.(download);
        const row = document.createElement('div');
        row.className = 'je-download-row';
        row.innerHTML = `
            <div class="je-download-title">${escapeHtml(str(download.title) || t('jellyseerr_popover_downloading'))}</div>
            <div class="je-download-progress"><div class="fill" style="width:${percent}%"></div></div>
            <div class="je-download-meta">
                <span>${percent}%</span>
                <span>${escapeHtml(statusText(str(download.status) || 'downloading'))}</span>
                ${eta ? `<span class="je-download-eta">${escapeHtml(eta)}</span>` : ''}
            </div>
        `;
        wrapper.appendChild(row);
    }
    return wrapper;
}

internal.buildRatingLogos = buildRatingLogos;
internal.buildMediaFacts = buildMediaFacts;
internal.placeRatings = placeRatings;
internal.phoneProvider = phoneProvider;
internal.phoneLabel = phoneLabel;
internal.buildStatusChip = buildStatusChip;
internal.resolveStatusLabel = resolveStatusLabel;
internal.buildDownloadBars = buildDownloadBars;
