import { bridge, moreInfoRegistry, seerrDetailsContext, sibling, translator, type MediaType, type TmdbId } from '../../host-details';
import { longDate } from '../domain/dates';
import { filled, idText, isRecord, record, records, str, type JsonRecord } from '../domain/json';
import { externalLinkAttrs, isExternalTrailerUrl, isYouTubeVideoId, tmdbImage } from '../domain/links';
import { crewSummary, headerYear, runtimeText, streamingProviders, titleOf } from '../domain/media';
import { movieReleases } from '../domain/releases';
import { escapeHtml } from '../../../../core/ui/escape-html';
import factsCss from './facts.css';

const JE = bridge();
const seerr = seerrDetailsContext(JE);
const internal = moreInfoRegistry(JE);
const t = translator(JE);
const label = (key: string, fallback = ''): string => escapeHtml(t(key, fallback));
/** A value for the page; what Seerr does not know reads "N/A" in the user's language. */
const shown = (value: string | number): string => value === 'N/A' ? label('common_not_available', 'N/A') : escapeHtml(value);

// Here and not in more-info.css, which every page with Seerr on it loads before anybody opens the window.
JE.core?.ui?.injectCss?.('je-more-info-facts-styles', factsCss);

/** TMDB's names for where a title stands. One that is not listed stays as it is. */
const STATUS_KEYS: Readonly<Record<string, string>> = {
    Rumored: 'jellyseerr_modal_status_rumored', Planned: 'jellyseerr_modal_status_planned', Pilot: 'jellyseerr_modal_status_pilot',
    'In Production': 'jellyseerr_modal_status_in_production', 'Post Production': 'jellyseerr_modal_status_post_production',
    Released: 'discovery_filter_released', 'Returning Series': 'jellyseerr_modal_status_returning', Ended: 'status_tag_ended', Canceled: 'status_tag_cancelled'
};
function titleStatus(status: string | null): string {
    const key = status && STATUS_KEYS[status];
    return key ? label(key, status) : shown(status ?? 'N/A');
}

/** `lines`: the value can have several, and the title stands beside the first. `dates`: they are dates, which stay whole. */
function statRow(title: string, value: string, lines = false, dates = false): string {
    return `
                <div class="je-more-info-stat-row${lines ? ' je-more-info-stat-row-list' : ''}${dates ? ' je-more-info-stat-row-dates' : ''}">
                    <div class="je-more-info-stat-label">${title}</div>
                    <div class="je-more-info-stat-value">${value}</div>
                </div>
            `;
}

/** In the UI language, like the rest of the panel. */
const writtenDate = (value: string): string | undefined => longDate(value, JE.core?.mediaLanguage?.dateLocale?.());

/** The class je-msym-rounded gives an icon its box (settings-panel/ui-styles.ts), facts.css the rest. `name`: what it says, where no words beside it do. */
const factIcon = (icon: string, name = ''): string =>
    `<span class="je-msym-rounded je-more-info-release-icon" ${name ? `role="img" aria-label="${escapeHtml(name)}"` : 'aria-hidden="true"'}>${escapeHtml(icon)}</span>`;

/** A day a series was on. */
function airDateRow(key: string, value: unknown): string {
    const text = filled(value), date = text ? writtenDate(text) : undefined;
    return date ? statRow(label(key), factIcon('tv') + escapeHtml(date), false, true) : '';
}

/** The country whose dates and streaming services are shown: the user's Seerr streaming region when the admin option is on, else their Elsewhere country, else the admin default. */
function viewerRegion(): string {
    const config = JE.pluginConfig;
    const seerrRegion = config?.ElsewhereUseSeerrRegion && config.JellyseerrEnabled ? JE.jellyseerrAPI?.streamingRegion : null;
    return seerrRegion || String(JE.userConfig?.elsewhere?.Region || '').toUpperCase() || String(config?.DEFAULT_REGION || 'US').toUpperCase();
}

/** A film's dates for cinemas, online and discs, a line each. */
function releaseRow(details: JsonRecord): string {
    const lines = movieReleases(details, viewerRegion()).map(({ day, kind, country }) => {
        const date = escapeHtml(writtenDate(day));
        if (!kind) return `<div>${date}</div>`;
        const name = `${t(kind.titleKey)} (${country})`;
        return `<div title="${escapeHtml(name)}">${factIcon(kind.icon, name)}${date}</div>`;
    });
    return lines.length ? statRow(label('jellyseerr_modal_release_date'), lines.join(''), true, true) : '';
}

/** A language of TMDB by its name in the UI language: "English" for `en`. */
function languageName(details: JsonRecord, code: string): string {
    const media = JE.core?.mediaLanguage;
    // Two codes are TMDB's own: Cantonese, and no language at all.
    const known = code === 'cn' ? 'yue' : code === 'xx' ? 'zxx' : code;
    const name = media?.localName?.(known);
    // (A browser says a code that it has no name for again.)
    if (name && name.toLowerCase() !== known.toLowerCase()) return name.charAt(0).toLocaleUpperCase(media?.uiLocale?.()) + name.slice(1);
    // (Seerr passes a film's on as TMDB has it, and writes a series' its own way.)
    const spoken = records(details.spokenLanguages).find(language => language.iso_639_1 === code);
    return filled(spoken?.english_name) ?? filled(spoken?.englishName) ?? code.toUpperCase();
}

const STUDIOS_SHOWN = 3;
/** The studios, a line each; those past the first few wait behind Read More. */
function studiosRow(details: JsonRecord): string {
    const names = records(details.productionCompanies).flatMap(company => filled(company.name) ?? []);
    if (!names.length) return '';
    const lines = names.map((name, index) => `<div${index < STUDIOS_SHOWN ? '' : ' data-extra-studio hidden'}>${escapeHtml(name)}</div>`).join('');
    const more = names.length > STUDIOS_SHOWN ? `<button type="button" class="je-more-info-studios-toggle" aria-expanded="false">${label('reviews_read_more')}</button>` : '';
    return statRow(label('jellyseerr_modal_studios'), lines + more, true);
}

/** Shows the studios past the first few, or hides them again. */
function toggleStudios(button: HTMLElement): void {
    const open = button.getAttribute('aria-expanded') !== 'true';
    button.parentElement?.querySelectorAll<HTMLElement>('[data-extra-studio]').forEach(studio => { studio.hidden = !open; });
    button.setAttribute('aria-expanded', String(open));
    button.textContent = t(open ? 'reviews_read_less' : 'reviews_read_more');
}

/** The certification badge; coloured like the details-page box with Colored Ratings on. */
function ratingBadge(details: JsonRecord, mediaType: MediaType): string {
    const rating = sibling(internal, 'getContentRating')(details, mediaType);
    if (JE.pluginConfig?.ColoredRatingsEnabled && rating && rating !== 'N/A') {
        return `<span class="rating-badge mediaInfoOfficialRating" rating="${escapeHtml(seerr.peer('normalizeOfficialRating')?.(rating) || rating)}">${escapeHtml(rating)}</span>`;
    }
    return `<span class="rating-badge">${shown(rating)}</span>`;
}

function buildRightPanel(rawDetails: unknown, mediaType: MediaType, { budget, revenue, tmdbId }: { budget: string | null; revenue: string | null; tmdbId: TmdbId }): string {
    const details = record(rawDetails) ?? {};
    const countries = records(details.productionCountries);
    const language = filled(details.originalLanguage);
    // (None at all is an answer too: the TMDB score stands alone then.)
    const ratings = details.ratings !== undefined
        ? sibling(internal, 'buildRatingLogos')(details.ratings, details, mediaType, tmdbId)
        : `
                    <div class="je-more-info-ratings-skeleton">
                        <span class="je-skel-badge"></span>
                        <span class="je-skel-badge" style="width:72px"></span>
                    </div>
                `;
    return `
        <div class="je-more-info-right-panel">
            <div class="je-more-info-media-ratings" data-mount="ratings">
                ${ratings}
            </div>
            ${mediaType === 'movie' && details.collection ? buildCollectionCard(details.collection) : ''}
            <div class="je-more-info-stats-panel">
                ${statRow(label('jellyseerr_modal_status'), titleStatus(filled(details.status)))}
                ${mediaType === 'tv'
                    ? `${airDateRow('jellyseerr_modal_first_air_date', details.firstAirDate)}${airDateRow('jellyseerr_modal_last_air_date', details.lastAirDate)}`
                    : releaseRow(details)}
                ${revenue ? statRow(label('jellyseerr_modal_revenue'), escapeHtml(revenue)) : ''}
                ${budget ? statRow(label('jellyseerr_modal_budget'), escapeHtml(budget)) : ''}
                ${language ? statRow(label('jellyseerr_modal_original_language'), escapeHtml(languageName(details, language))) : ''}
                ${countries.length ? statRow(label('jellyseerr_modal_production_country'), countries.map(country => {
                    const name = str(country.name) ?? '';
                    const shown = name === 'United States of America' ? 'United States' : name;
                    const flag = JE.cdn?.flagPng((str(country.iso_3166_1) ?? '').toLowerCase()) ?? '';
                    return `<div><img src="${escapeHtml(flag)}" alt="${escapeHtml(shown)}" title="${escapeHtml(shown)}" style="margin-right: 6px; vertical-align: middle;" /> ${escapeHtml(shown)}</div>`;
                }).join(''), true) : ''}
                ${studiosRow(details)}
                ${buildStreamingProviders(details)}
            </div>
            ${sibling(internal, 'buildMediaFacts')(details, mediaType, tmdbId)}
        </div>
    `;
}

/** The streaming row, from Seerr's own detail (watchProviders), so it needs no TMDB key. */
function buildStreamingProviders(rawDetails: unknown): string {
    if (!isRecord(rawDetails)) return '';
    // With TMDB the row falls back to another region's list; on Seerr data alone it shows only the user's region, as Seerr does.
    const { region: shown, providers } = streamingProviders(rawDetails, viewerRegion(), !!JE.pluginConfig?.TmdbEnabled);
    if (!providers.length) return '';
    return `
        <div class="je-more-info-stat-row">
            <div class="je-more-info-stat-label">${label('jellyseerr_modal_streaming')}</div>
            <div class="je-more-info-providers-list" title="${escapeHtml(shown)}">
                ${providers.map(provider => {
                    const name = escapeHtml(str(provider.name));
                    return `<img referrerpolicy="no-referrer" src="${escapeHtml(tmdbImage('w92', provider.logoPath))}" alt="${name}" title="${name}" />`;
                }).join('')}
            </div>
        </div>
    `;
}

/** A movie's collection, styled after Seerr's own card. */
function buildCollectionCard(raw: unknown): string {
    const collection = record(raw);
    if (!collection) return '';
    const name = escapeHtml(str(collection.name));
    const backdrop = filled(collection.backdropPath);
    const image = tmdbImage('w1440_and_h320_multi_faces', backdrop)
        || 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22400%22 height=%22200%22%3E%3Crect fill=%22%23374151%22 width=%22400%22 height=%22200%22/%3E%3C/svg%3E';
    return `
        <div class="je-collection-card">
            <div class="je-collection-card-backdrop">
                <img referrerpolicy="no-referrer" src="${escapeHtml(image)}" alt="${name}" loading="lazy" />
                <div class="je-collection-card-overlay"></div>
            </div>
            <div class="je-collection-card-content">
                <div class="je-collection-card-title">${name}</div>
                <button class="je-collection-card-button" data-collection-id="${escapeHtml(idText(collection.id))}" data-collection-name="${name}">
                    ${label('jellyseerr_btn_view_collection', 'View')}
                </button>
            </div>
        </div>
    `;
}

function buildKeywordsSection(rawDetails: unknown): string {
    const keywords = records(record(rawDetails)?.keywords);
    if (!keywords.length) return '';
    return `
        <div class="keywords-section">
            <h3>${label('jellyseerr_modal_keywords', 'Keywords')}</h3>
            <div class="keywords-grid">
                ${keywords.slice(0, 20).map(keyword => `<span class="keyword">${escapeHtml(str(keyword.name))}</span>`).join('')}
            </div>
        </div>
    `;
}

function crewItem(title: string, names: string): string {
    return `
                <div class="crew-item">
                    <h4>${title}</h4>
                    <p>${names}</p>
                </div>
            `;
}

/** Creators of a show, otherwise the director and writers. */
function buildCrewSection(rawDetails: unknown, mediaType: MediaType): string {
    const details = record(rawDetails) ?? {};
    const creators = records(details.createdBy);
    if (mediaType === 'tv' && creators.length) {
        return `
            <div class="creators">
                <h4>${label('jellyseerr_modal_created_by', 'Created By')}</h4>
                <p>${creators.map(creator => escapeHtml(str(creator.name))).join(', ')}</p>
            </div>
        `;
    }
    const crew = crewSummary(details);
    if (!crew) return '';
    const parts = [
        crew.director ? crewItem(label('jellyseerr_modal_director', 'Director'), escapeHtml(str(crew.director.name))) : '',
        crew.writers.length ? crewItem(label('jellyseerr_modal_writers', 'Writers'), crew.writers.map(writer => escapeHtml(str(writer.name))).join(', ')) : '',
    ].join('');
    return parts ? `<div class="crew-section">${parts}</div>` : '';
}

/**
 * How a trailer opens: a link to its page, or on the TV layout a button that plays it in More Info (trailer-player.ts).
 * Null when it cannot: the TV player needs a YouTube video id, and a page URL that disagrees with it is not trusted.
 */
function trailerTag({ site, key, url }: JsonRecord): 'a' | 'button' | null {
    if (JE.core?.ui?.isTvLayout?.() !== true) return isExternalTrailerUrl(url) ? 'a' : null;
    return site === 'YouTube' && isYouTubeVideoId(key) && (url === undefined || url === `https://www.youtube.com/watch?v=${key}`) ? 'button' : null;
}

function trailerAttrs(tag: 'a' | 'button', trailer: JsonRecord): string {
    return tag === 'a' ? `is="emby-linkbutton" ${externalLinkAttrs(str(trailer.url) ?? '', escapeHtml)}`
        : `type="button" data-video="${escapeHtml(str(trailer.key))}"`;
}

function buildTrailerCard(trailer: JsonRecord): string {
    const name = escapeHtml(str(trailer.name));
    const tag = trailerTag(trailer);
    if (!tag) return `<span class="je-clip-unavailable">${name} — ${label('tv_clip_unavailable')}</span>`;
    const youtube = trailer.site === 'YouTube';
    const thumbnail = youtube && isYouTubeVideoId(trailer.key) ? `https://img.youtube.com/vi/${trailer.key}/mqdefault.jpg` : '';
    const icon = youtube ? `<img src="${escapeHtml(JE.cdn?.selfhst('png/youtube.png'))}" alt="YouTube" class="trailer-youtube-icon" />` : '';
    return `
                        <${tag} ${trailerAttrs(tag, trailer)} title="${name}" class="trailer-item">
                            <div class="trailer-thumbnail">
                                ${thumbnail ? `<img referrerpolicy="no-referrer" src="${escapeHtml(thumbnail)}" alt="${name}" />` : ''}
                                <div class="je-modal-play-button">
                                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
                                        <path d="M8 5v14l11-7z"/>
                                    </svg>
                                </div>
                                ${icon}
                            </div>
                            <div class="trailer-info">
                                <div class="trailer-name">${name}</div>
                                <div class="trailer-type">${escapeHtml(str(trailer.type))}</div>
                            </div>
                        </${tag}>
                    `;
}

function buildTrailersSection(rawDetails: unknown): string {
    const cards = records(record(rawDetails)?.relatedVideos)
        .filter(video => video.type === 'Trailer' || video.type === 'Teaser')
        .slice(0, 6)
        .map(buildTrailerCard);
    if (!cards.length) return '';
    return `
        <div class="trailers-section">
            <h3>${label('jellyseerr_modal_trailers')}</h3>
            <div class="trailers-grid">
                ${cards.join('')}
            </div>
        </div>
    `;
}

function buildPersonPlaceholder(): string {
    return `
        <svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
            <rect width="100" height="100" fill="#2a2a2a"/>
            <circle cx="50" cy="40" r="15" fill="#555"/>
            <path d="M 25 75 Q 25 60, 50 60 Q 75 60, 75 75 L 75 100 L 25 100 Z" fill="#555"/>
        </svg>
    `;
}

function buildCastSection(rawDetails: unknown): string {
    const cast = records(record(record(rawDetails)?.credits)?.cast);
    if (!cast.length) return '';
    return `
        <div class="cast-section">
            <h3>${label('jellyseerr_modal_cast')}</h3>
            <div class="cast-scroll">
                ${cast.slice(0, 20).map(person => {
                    const name = escapeHtml(str(person.name));
                    const character = escapeHtml(str(person.character) ?? '');
                    const image = tmdbImage('w185', person.profilePath);
                    return `
                        <div class="cast-member">
                            <div class="person-avatar">
                                ${image ? `<img referrerpolicy="no-referrer" src="${escapeHtml(image)}" alt="${name}" />` : buildPersonPlaceholder()}
                            </div>
                            <div class="person-name" title="${name}">${name}</div>
                            <div class="person-character" title="${character}">${character}</div>
                        </div>
                    `;
                }).join('')}
            </div>
        </div>
    `;
}

const skeleton = (width: string, height: string): string => `<span class="je-skel-badge" style="width:${width};height:${height};max-width:100%"></span>`;

/**
 * The modal's whole body; the action mounts stay empty until it is attached. `opening`: only what a card knows of the
 * title is there yet, so what its details will say has a place that shimmers, not an "N/A".
 */
function buildModalContent(rawDetails: unknown, mediaType: MediaType, opening = false): string {
    const details = record(rawDetails) ?? {};
    const title = titleOf(details, mediaType);
    const releaseDate = str(mediaType === 'movie' ? details.releaseDate : details.firstAirDate);
    const year = headerYear(details, releaseDate);
    const currency = sibling(internal, 'formatCurrency');
    const budget = details.budget ? currency(details.budget) : null;
    const revenue = details.revenue ? currency(details.revenue) : null;
    const backdrop = tmdbImage('original', details.backdropPath);
    const poster = tmdbImage('w500', details.posterPath);
    const genres = records(details.genres).map(genre => escapeHtml(str(genre.name))).join(', ') || shown('N/A');
    const tagline = filled(details.tagline);
    const overview = filled(details.overview);
    const tmdbId = idText(details.id) ?? '';
    return `
        <div class="modal-overlay">
            <div class="modal-container">
                <button class="modal-refresh" aria-label="${label('common_refresh')}" title="${label('common_refresh')}">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="23 4 23 10 17 10"></polyline>
                        <polyline points="1 20 1 14 7 14"></polyline>
                        <path d="M3.51 9a9 9 0 0 1 14.85-3.36M20.49 15a9 9 0 0 1-14.85 3.36"></path>
                    </svg>
                </button>
                <button class="modal-close" aria-label="${label('awards_close')}">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                </button>

                <div class="modal-backdrop" style="background-image: url('${escapeHtml(backdrop)}');">
                    <div class="je-modal-backdrop-overlay"></div>
                </div>

                <div class="modal-content">
                    <div class="modal-main">
                        <div class="modal-left">
                            <div class="header-section">
                                <div class="header-poster">
                                    ${poster ? `<img referrerpolicy="no-referrer" src="${escapeHtml(poster)}" alt="${escapeHtml(title)}" />` : ''}
                                </div>
                                <div class="header-info">
                                    <div class="title-row">
                                    <h1 class="title">${escapeHtml(title)} ${year ? `<span class="year">(${shown(year)})</span>` : ''}</h1>
                                    <div class="title-chip" data-mount="je-status-chip"></div>
                                    </div>
                                    <div class="meta-info">
                                        ${opening ? skeleton('16em', '1.4em') : `${ratingBadge(details, mediaType)}
                                        <span class="runtime">${shown(runtimeText(details, mediaType, t))}</span>
                                        <span class="genres">${genres}</span>`}
                                    </div>
                                    ${tagline ? `<p class="tagline">${escapeHtml(tagline)}</p>` : ''}
                                    <div class="je-requested-by" data-mount="je-requested-by"></div>
                                    <div class="je-downloads" data-mount="je-downloads"></div>
                                    <div class="je-more-info-actions" data-mount="je-actions"></div>
                                    <div class="je-more-info-secondary-actions" data-mount="je-secondary-actions"></div>
                                </div>
                            </div>

                            ${opening ? `<div class="overview-section">${skeleton('100%', '5em')}</div>` : ''}
                            ${overview ? `
                                <div class="overview-section">
                                    <h3>${label('jellyseerr_modal_overview', 'Overview')}</h3>
                                    <p>${escapeHtml(overview)}</p>
                                </div>
                            ` : ''}

                            ${buildCrewSection(details, mediaType)}

                            ${buildCastSection(details)}

                            ${buildTrailersSection(details)}

                            ${buildKeywordsSection(details)}
                        </div>

                        <div class="modal-right">
                            ${opening ? `<div class="je-more-info-right-panel">${skeleton('100%', '14em')}</div>` : buildRightPanel(details, mediaType, { budget, revenue, tmdbId })}
                        </div>
                    </div>

                    ${mediaType === 'tv' ? sibling(internal, 'buildSeasonsSection')(details) : ''}
                </div>
            </div>
        </div>
    `;
}

internal.buildModalContent = buildModalContent;
internal.buildRightPanel = buildRightPanel;
internal.buildStreamingProviders = buildStreamingProviders;
internal.buildCollectionCard = buildCollectionCard;
internal.buildKeywordsSection = buildKeywordsSection;
internal.buildCrewSection = buildCrewSection;
internal.buildTrailersSection = buildTrailersSection;
internal.buildCastSection = buildCastSection;
internal.buildPersonPlaceholder = buildPersonPlaceholder;
internal.toggleStudios = toggleStudios;
