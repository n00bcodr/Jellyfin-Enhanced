// /js/jellyseerr/moreinfo/more-info-modal-render.js
// Static HTML builders for the more-info modal body (header, panels,
// crew/cast, trailers, keywords, collection card).
(function(JE) {
    'use strict';

    JE.internals = JE.internals || {};
    // Shared state is seeded by more-info-modal-data.js, which loads with the
    // seerr group, before this one (seerr-more-info).
    const internal = JE.internals.moreInfoModal;
    const escapeHtml = JE.escapeHtml;

    // Kept out of more-info-modal-styles.js, which every Seerr page loads before the modal is opened.
    JE.core?.ui?.injectCss?.('je-more-info-facts-styles', `
        /* Rows that can hold several lines: the label sits level with the first one. */
        .je-more-info-stat-row-list {
            align-items: baseline;
        }

        .je-more-info-release-icon {
            font-family: 'JE Material Symbols Rounded';
            font-weight: normal;
            font-style: normal;
            font-size: 1.2em;
            line-height: 1;
            letter-spacing: normal;
            text-transform: none;
            display: inline-block;
            white-space: nowrap;
            word-wrap: normal;
            direction: ltr;
            -webkit-font-feature-settings: 'liga';
            font-feature-settings: 'liga';
            vertical-align: middle;
            margin-inline-end: 6px;
            opacity: 0.7;
        }

        .je-more-info-studios-toggle {
            background: none;
            border: 0;
            padding: 2px 0;
            color: inherit;
            font: inherit;
            font-weight: 600;
            cursor: pointer;
        }

        .je-more-info-studios-toggle:hover,
        .je-more-info-studios-toggle:focus-visible {
            text-decoration: underline;
        }

        html.layout-tv .je-more-info-studios-toggle:focus {
            outline: 3px solid currentColor;
            outline-offset: 3px;
        }
    `);

/**
 * Build the modal content HTML
 */
function buildModalContent(data, mediaType) {
    const title = mediaType === 'movie' ? data.title : data.name;
    const releaseDate = mediaType === 'movie' ? data.releaseDate : data.firstAirDate;
    const formatRuntime = (min) => `${min >= 60 ? `${Math.floor(min / 60)}h ` : ''}${min % 60 ? `${min % 60}m` : ''}`.trim();
    const runtime = mediaType === 'movie'
        ? (data.runtime ? formatRuntime(data.runtime) : 'N/A')
        : data.episodeRunTime?.length ? `${data.episodeRunTime[0]} min episodes` : 'N/A';

    // With Colored Ratings on, mark the badge so css/ratings.css (and its
    // observer) colour it like the details-page rating box.
    const contentRating = internal.getContentRating(data, mediaType);
    const colorRating = JE.pluginConfig?.ColoredRatingsEnabled && contentRating && contentRating !== 'N/A';
    const ratingBadge = colorRating
        ? `<span class="rating-badge mediaInfoOfficialRating" rating="${escapeHtml(JE.normalizeOfficialRating?.(contentRating) || contentRating)}">${escapeHtml(contentRating)}</span>`
        : `<span class="rating-badge">${escapeHtml(contentRating)}</span>`;

    // Spoiler Guard can hide the dates while the year stays visible, as on the item itself.
    const year = data.jeYear || (releaseDate ? String(releaseDate).slice(0, 4) : 'N/A');
    const budget = data.budget ? internal.formatCurrency(data.budget) : null;
    const revenue = data.revenue ? internal.formatCurrency(data.revenue) : null;

    const backdropUrl = data.backdropPath
        ? `https://image.tmdb.org/t/p/original${data.backdropPath}`
        : '';

    const posterUrl = data.posterPath
        ? `https://image.tmdb.org/t/p/w500${data.posterPath}`
        : '';

    return `
        <div class="modal-overlay">
            <div class="modal-container">
                <button class="modal-refresh" aria-label="Refresh" title="Refresh status">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="23 4 23 10 17 10"></polyline>
                        <polyline points="1 20 1 14 7 14"></polyline>
                        <path d="M3.51 9a9 9 0 0 1 14.85-3.36M20.49 15a9 9 0 0 1-14.85 3.36"></path>
                    </svg>
                </button>
                <button class="modal-close" aria-label="Close">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                </button>

                <div class="modal-backdrop" style="background-image: url('${backdropUrl}');">
                    <div class="je-modal-backdrop-overlay"></div>
                </div>

                <div class="modal-content">
                    <div class="modal-main">
                        <div class="modal-left">
                            <div class="header-section">
                                <div class="header-poster">
                                    ${posterUrl ? `<img src="${posterUrl}" alt="${title}" />` : ''}
                                </div>
                                <div class="header-info">
                                    <div class="title-row">
                                    <h1 class="title">${escapeHtml(title)} ${year ? `<span class="year">(${year})</span>` : ''}</h1>
                                    <div class="title-chip" data-mount="je-status-chip"></div>
                                    </div>
                                    <div class="meta-info">
                                        ${ratingBadge}
                                        <span class="runtime">${runtime}</span>
                                        <span class="genres">${data.genres?.map(g => escapeHtml(g.name)).join(', ') || 'N/A'}</span>
                                    </div>
                                    ${data.tagline ? `<p class="tagline">${escapeHtml(data.tagline)}</p>` : ''}
                                    <div class="je-requested-by" data-mount="je-requested-by"></div>
                                    <div class="je-downloads" data-mount="je-downloads"></div>
                                    <div class="je-more-info-actions" data-mount="je-actions"></div>
                                    <div class="je-more-info-secondary-actions" data-mount="je-secondary-actions"></div>
                                </div>
                            </div>

                            ${data.overview ? `
                                <div class="overview-section">
                                    <h3>${JE.t('jellyseerr_modal_overview') || 'Overview'}</h3>
                                    <p>${escapeHtml(data.overview)}</p>
                                </div>
                            ` : ''}

                            ${buildCrewSection(data, mediaType)}

                            ${buildCastSection(data)}

                            ${buildTrailersSection(data)}

                            ${buildKeywordsSection(data)}
                        </div>

                        <div class="modal-right">
                            ${buildRightPanel(data, mediaType, { budget, revenue, tmdbId: data.id })}
                        </div>
                    </div>

                    ${mediaType === 'tv' ? internal.buildSeasonsSection(data) : ''}
                </div>
            </div>
        </div>
    `;
}

/**
 * Format a TMDB date for the facts panel in the user's UI language (UTC, so the day never shifts).
 * @param {string} value ISO date string
 * @returns {string}
 */
function formatFactDate(value) {
    const date = new Date(value);
    const options = { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' };
    try {
        return date.toLocaleDateString(JE.core?.mediaLanguage?.uiLocale?.() || undefined, options);
    } catch {
        return date.toLocaleDateString('en-US', options);
    }
}

/**
 * The country whose dates and streaming services the user sees: their Seerr streaming
 * region when the admin follows it, else their Elsewhere region, else the admin default.
 * @returns {string} Two-letter country code
 */
function viewerRegion() {
    const adminDefault = String(JE?.pluginConfig?.DEFAULT_REGION || 'US').toUpperCase();
    const followSeerr = !!JE?.pluginConfig?.ElsewhereUseSeerrRegion && !!JE?.pluginConfig?.JellyseerrEnabled;
    const seerrRegion = followSeerr ? (JE?.jellyseerrAPI?.streamingRegion || null) : null;
    return seerrRegion || String(JE?.userConfig?.elsewhere?.Region || '').toUpperCase() || adminDefault;
}

// TMDB release types in order of preference. Premieres (1) are left out: they are mostly
// festival screenings, and a limited run (2) only counts when there is no wide one (3).
const MOVIE_RELEASE_KINDS = [
    { types: [3, 2], icon: 'local_movies', titleKey: 'calendar_cinema_release' },
    { types: [4], icon: 'cloud', titleKey: 'calendar_digital_release' },
    { types: [5], icon: 'album', titleKey: 'calendar_physical_release' },
];

// Series have one kind of date, named by the row's own label.
const AIR_DATE_ICON = '<span class="je-more-info-release-icon" aria-hidden="true">tv</span>';

/**
 * A movie's cinema, digital and physical dates, each from the user's country, else the US.
 * Spoiler Guard removes the dates from the data, which leaves this empty.
 * @param {Object} data Seerr movie details
 * @returns {{date: string, icon?: string, title?: string}[]} In date order
 */
function getMovieReleaseDates(data) {
    const results = Array.isArray(data.releases?.results) ? data.releases.results : [];
    const found = [];
    for (const kind of MOVIE_RELEASE_KINDS) {
        pick: for (const region of new Set([viewerRegion(), 'US'])) {
            const entries = results.find(r => r?.iso_3166_1 === region)?.release_dates;
            if (!Array.isArray(entries)) continue;
            for (const type of kind.types) {
                const dates = entries.filter(d => d?.type === type && d.release_date).map(d => String(d.release_date)).sort();
                if (!dates.length) continue;
                found.push({ date: dates[0], icon: kind.icon, title: `${JE.t(kind.titleKey)} (${region})` });
                break pick;
            }
        }
    }
    found.sort((a, b) => a.date.localeCompare(b.date));
    // TMDB's own release date still counts when neither country has a cinema date.
    const hasCinema = found.some(entry => entry.icon === 'local_movies');
    if (data.releaseDate && !hasCinema && !(found[0]?.date.slice(0, 10) <= data.releaseDate)) {
        found.unshift({ date: data.releaseDate });
    }
    return found;
}

/**
 * Build the release date row of a movie
 */
function buildReleaseDates(data) {
    const dates = getMovieReleaseDates(data);
    if (!dates.length) return '';
    return `
        <div class="je-more-info-stat-row je-more-info-stat-row-list">
            <div class="je-more-info-stat-label">${JE.t('jellyseerr_modal_release_date')}</div>
            <div class="je-more-info-stat-value">${dates.map(({ date, icon, title }) => `<div${title ? ` title="${escapeHtml(title)}"` : ''}>${icon
                ? `<span class="je-more-info-release-icon" role="img" aria-label="${escapeHtml(title)}">${icon}</span>` : ''}${formatFactDate(date)}</div>`).join('')}</div>
        </div>
    `;
}

/**
 * Name a TMDB language code in the user's UI language ("English" for "en").
 * @param {Object} data Seerr details
 * @returns {string}
 */
function originalLanguageName(data) {
    const code = String(data.originalLanguage);
    const name = JE.core?.mediaLanguage?.localName?.(code);
    // The browser repeats codes it cannot name; TMDB has a few of its own ("cn", "xx").
    if (name && name.toLowerCase() !== code.toLowerCase()) return name.charAt(0).toUpperCase() + name.slice(1);
    return data.spokenLanguages?.find?.(l => l?.iso_639_1 === code)?.english_name || code.toUpperCase();
}

const STUDIOS_SHOWN = 3;

/**
 * Build the studios row; studios past the first few wait behind a Read More button.
 */
function buildStudios(data) {
    const studios = data.productionCompanies;
    if (!studios?.length) return '';
    return `
        <div class="je-more-info-stat-row je-more-info-stat-row-list">
            <div class="je-more-info-stat-label">${JE.t('jellyseerr_modal_studios')}</div>
            <div class="je-more-info-stat-value">${studios.map((c, i) => `<div${i >= STUDIOS_SHOWN ? ' data-extra-studio hidden' : ''}>${escapeHtml(c.name)}</div>`).join('')}${studios.length > STUDIOS_SHOWN
                ? `<button type="button" class="je-more-info-studios-toggle" aria-expanded="false">${escapeHtml(JE.t('reviews_read_more'))}</button>` : ''}</div>
        </div>
    `;
}

/**
 * Show or hide the studios past the first few
 * @param {HTMLElement} button The row's Read More button
 */
function toggleStudios(button) {
    const open = button.getAttribute('aria-expanded') !== 'true';
    button.parentElement.querySelectorAll('[data-extra-studio]').forEach(el => { el.hidden = !open; });
    button.setAttribute('aria-expanded', String(open));
    button.textContent = JE.t(open ? 'reviews_read_less' : 'reviews_read_more');
}

/**
 * Build right panel with ratings and stats
 */
function buildRightPanel(data, mediaType, { budget, revenue, tmdbId }) {
    return `
        <div class="je-more-info-right-panel">
            <div class="je-more-info-media-ratings" data-mount="ratings">
                ${data.ratings ? internal.buildRatingLogos(data.ratings, data, mediaType, tmdbId) : `
                    <div class="je-more-info-ratings-skeleton">
                        <span class="je-skel-badge"></span>
                        <span class="je-skel-badge" style="width:72px"></span>
                    </div>
                `}
            </div>
            ${mediaType === 'movie' && data.collection ? buildCollectionCard(data.collection) : ''}
            <div class="je-more-info-stats-panel">
                <div class="je-more-info-stat-row">
                    <div class="je-more-info-stat-label">${JE.t('jellyseerr_modal_status')}</div>
                    <div class="je-more-info-stat-value">${escapeHtml(data.status || 'N/A')}</div>
                </div>

                ${mediaType === 'tv' ? `
                    ${data.firstAirDate ? `
                        <div class="je-more-info-stat-row">
                            <div class="je-more-info-stat-label">${JE.t('jellyseerr_modal_first_air_date')}</div>
                            <div class="je-more-info-stat-value">${AIR_DATE_ICON}${formatFactDate(data.firstAirDate)}</div>
                        </div>
                    ` : ''}
                    ${data.lastAirDate ? `
                        <div class="je-more-info-stat-row">
                            <div class="je-more-info-stat-label">${JE.t('jellyseerr_modal_last_air_date')}</div>
                            <div class="je-more-info-stat-value">${AIR_DATE_ICON}${formatFactDate(data.lastAirDate)}</div>
                        </div>
                    ` : ''}
                ` : buildReleaseDates(data)}

                ${revenue ? `
                    <div class="je-more-info-stat-row">
                        <div class="je-more-info-stat-label">${JE.t('jellyseerr_modal_revenue')}</div>
                        <div class="je-more-info-stat-value">${revenue}</div>
                    </div>
                ` : ''}

                ${budget ? `
                    <div class="je-more-info-stat-row">
                        <div class="je-more-info-stat-label">${JE.t('jellyseerr_modal_budget')}</div>
                        <div class="je-more-info-stat-value">${budget}</div>
                    </div>
                ` : ''}

                ${data.originalLanguage ? `
                    <div class="je-more-info-stat-row">
                        <div class="je-more-info-stat-label">${JE.t('jellyseerr_modal_original_language')}</div>
                        <div class="je-more-info-stat-value">${escapeHtml(originalLanguageName(data))}</div>
                    </div>
                ` : ''}

                ${data.productionCountries?.length ? `
                    <div class="je-more-info-stat-row je-more-info-stat-row-list">
                        <div class="je-more-info-stat-label">${JE.t('jellyseerr_modal_production_country')}</div>
                        <div class="je-more-info-stat-value">${data.productionCountries.map(c => {
                            const disp = c?.name === 'United States of America' ? 'United States' : (c?.name || '');
                            const code = (c?.iso_3166_1 || '').toLowerCase();
                            return `<div><img src="${JE.cdn.flagPng(code)}" alt="${escapeHtml(disp)}" title="${escapeHtml(disp)}" style="margin-right: 6px; vertical-align: middle;" /> ${escapeHtml(disp)}</div>`;
                        }).join('')}</div>
                    </div>
                ` : ''}

                ${buildStudios(data)}

                ${buildStreamingProviders(data)}
            </div>
            ${internal.buildMediaFacts(data, mediaType, tmdbId)}
        </div>
    `;
}

/**
 * Build streaming providers section
 */
function buildStreamingProviders(data) {
    // watchProviders comes from Seerr's own title detail, so no TMDB key is needed.
    if (!Array.isArray(data.watchProviders)) return '';

    const region = viewerRegion();

    let regionNode = data.watchProviders.find(r => r.iso_3166_1 === region);
    // With TMDB the row falls back to another region's list; on Seerr data it
    // shows only the user's region, as Seerr does.
    if (JE?.pluginConfig?.TmdbEnabled) {
        if (!regionNode) regionNode = data.watchProviders.find(r => r.iso_3166_1 === 'US');
        if (!regionNode && data.watchProviders.length > 0) regionNode = data.watchProviders[0];
    }

    if (!regionNode || !regionNode.flatrate?.length) return '';

    // Only flatrate providers, unique by ID, limit to 6
    const uniqueProviders = [];
    const seenIds = new Set();
    for (const p of regionNode.flatrate) {
        if (!seenIds.has(p.id)) {
            seenIds.add(p.id);
            uniqueProviders.push(p);
            if (uniqueProviders.length >= 6) break;
        }
    }

    if (!uniqueProviders.length) return '';

    return `
        <div class="je-more-info-stat-row">
            <div class="je-more-info-stat-label">${JE.t('jellyseerr_modal_streaming')}</div>
            <div class="je-more-info-providers-list" title="${escapeHtml(regionNode.iso_3166_1 || region)}">
                ${uniqueProviders.map(p => `<img src="https://image.tmdb.org/t/p/w92${p.logoPath}" alt="${escapeHtml(p.name)}" title="${escapeHtml(p.name)}" />`).join('')}
            </div>
        </div>
    `;
}

/**
 * Build collection card (Jellyseerr-style)
 */
function buildCollectionCard(collection) {
    if (!collection) return '';

    const backdropUrl = collection.backdropPath
        ? `https://image.tmdb.org/t/p/w1440_and_h320_multi_faces/${collection.backdropPath}`
        : 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22400%22 height=%22200%22%3E%3Crect fill=%22%23374151%22 width=%22400%22 height=%22200%22/%3E%3C/svg%3E';

    return `
        <div class="je-collection-card">
            <div class="je-collection-card-backdrop">
                <img src="${escapeHtml(backdropUrl)}" alt="${escapeHtml(collection.name)}" loading="lazy" />
                <div class="je-collection-card-overlay"></div>
            </div>
            <div class="je-collection-card-content">
                <div class="je-collection-card-title">${escapeHtml(collection.name)}</div>
                <button class="je-collection-card-button" data-collection-id="${collection.id}" data-collection-name="${escapeHtml(collection.name)}">
                    ${JE.t('jellyseerr_btn_view_collection') || 'View'}
                </button>
            </div>
        </div>
    `;
}

/**
 * Build keywords section
 */
function buildKeywordsSection(data) {
    if (!data.keywords?.length) return '';

    return `
        <div class="keywords-section">
            <h3>${JE.t('jellyseerr_modal_keywords') || 'Keywords'}</h3>
            <div class="keywords-grid">
                ${data.keywords.slice(0, 20).map(k => `<span class="keyword">${escapeHtml(k.name)}</span>`).join('')}
            </div>
        </div>
    `;
}

/**
 * Build crew section (director, writers, etc.)
 */
function buildCrewSection(data, mediaType) {
    if (mediaType === 'tv' && data.createdBy?.length) {
        return `
            <div class="creators">
                <h4>${JE.t('jellyseerr_modal_created_by') || 'Created By'}</h4>
                <p>${data.createdBy.map(c => escapeHtml(c.name)).join(', ')}</p>
            </div>
        `;
    }

    if (data.credits?.crew) {
        const director = data.credits.crew.find(c => c.job === 'Director');
        const writers = data.credits.crew.filter(c =>
            c.job === 'Screenplay' || c.job === 'Writer' || c.job === 'Story'
        ).slice(0, 3);

        let html = '';
        if (director) {
            html += `
                <div class="crew-item">
                    <h4>${JE.t('jellyseerr_modal_director') || 'Director'}</h4>
                    <p>${escapeHtml(director.name)}</p>
                </div>
            `;
        }
        if (writers.length) {
            html += `
                <div class="crew-item">
                    <h4>${JE.t('jellyseerr_modal_writers') || 'Writers'}</h4>
                    <p>${writers.map(w => escapeHtml(w.name)).join(', ')}</p>
                </div>
            `;
        }
        return html ? `<div class="crew-section">${html}</div>` : '';
    }

    return '';
}

/** Validate external navigation without rewriting signed paths, queries or fragments. */
function isExternalTrailerUrl(value) {
    if (typeof value !== 'string' || !/^https?:\/\/[^/?#]+/i.test(value)
        || /[\s\x00-\x1f\x7f\\<>"`]|%(?![\da-f]{2})/i.test(value)) return false;
    const authority = value.split(/[/?#]/)[2];
    if (/[@%]|:$/.test(authority)) return false;
    try {
        const {hostname} = new URL(value);
        // External provider DNS names only, not literal addresses or local aliases.
        return hostname.length <= 253 && !/\.(?:localhost|local|internal|lan|\d+)$/.test(hostname)
            && hostname.includes('.') && hostname.split('.').every(label =>
                /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
    } catch (_) {
        return false;
    }
}

/**
 * Build trailers section
 */
function buildTrailersSection(data) {
    if (!Array.isArray(data.relatedVideos) || !data.relatedVideos.length) return '';

    const trailers = data.relatedVideos
        .filter(v => v?.type === 'Trailer' || v?.type === 'Teaser')
        .slice(0, 6);

    if (!trailers.length) return '';

    return `
        <div class="trailers-section">
            <h3>${JE.t('jellyseerr_modal_trailers')}</h3>
            <div class="trailers-grid">
                ${trailers.map(trailer => {
                    const tv = JE.core?.ui?.isTvLayout?.();
                    const validKey = trailer.site === 'YouTube' && typeof trailer.key === 'string'
                        && /^[A-Za-z0-9_-]{11}$/.test(trailer.key);
                    // Only the TV player needs a key. Reject any conflicting URL on TV.
                    const supported = tv
                        ? validKey && (trailer.url === undefined || trailer.url === `https://www.youtube.com/watch?v=${trailer.key}`)
                        : isExternalTrailerUrl(trailer.url);
                    if (!supported) {
                        return `<span class="je-clip-unavailable">${escapeHtml(trailer.name)} — ${escapeHtml(JE.t('tv_clip_unavailable'))}</span>`;
                    }
                    const tag = tv ? 'button' : 'a';
                    const attrs = tv ? `type="button" data-video="${trailer.key}"`
                        : `is="emby-linkbutton" ${internal.externalLinkAttrs(trailer.url)}`;
                    const thumbnailUrl = validKey
                        ? `https://img.youtube.com/vi/${trailer.key}/mqdefault.jpg`
                        : '';
                    const youtubeIcon = trailer.site === 'YouTube' ? `<img src="${JE.cdn.selfhst('png/youtube.png')}" alt="YouTube" class="trailer-youtube-icon" />` : '';

                    return `
                        <${tag} ${attrs} title="${escapeHtml(trailer.name)}" class="trailer-item">
                            <div class="trailer-thumbnail">
                                ${thumbnailUrl ? `<img src="${thumbnailUrl}" alt="${escapeHtml(trailer.name)}" />` : ''}
                                <div class="je-modal-play-button">
                                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
                                        <path d="M8 5v14l11-7z"/>
                                    </svg>
                                </div>
                                ${youtubeIcon}
                            </div>
                            <div class="trailer-info">
                                <div class="trailer-name">${escapeHtml(trailer.name)}</div>
                                <div class="trailer-type">${escapeHtml(trailer.type)}</div>
                            </div>
                        </${tag}>
                    `;
                }).join('')}
            </div>
        </div>
    `;
}

/**
 * Build cast section (horizontal scrollable)
 */
function buildCastSection(data) {
    if (!data.credits?.cast || !data.credits.cast.length) return '';

    const cast = data.credits.cast.slice(0, 20);

    return `
        <div class="cast-section">
            <h3>${JE.t('jellyseerr_modal_cast')}</h3>
            <div class="cast-scroll">
                ${cast.map(person => {
                    const imageUrl = person.profilePath
                        ? `https://image.tmdb.org/t/p/w185${person.profilePath}`
                        : '';

                    return `
                        <div class="cast-member">
                            <div class="person-avatar">
                                ${imageUrl ? `<img src="${imageUrl}" alt="${escapeHtml(person.name)}" />` : buildPersonPlaceholder()}
                            </div>
                            <div class="person-name" title="${escapeHtml(person.name)}">${escapeHtml(person.name)}</div>
                            <div class="person-character" title="${escapeHtml(person.character || '')}">${escapeHtml(person.character || '')}</div>
                        </div>
                    `;
                }).join('')}
            </div>
        </div>
    `;
}

/**
 * Build person placeholder SVG
 */
function buildPersonPlaceholder() {
    return `
        <svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
            <rect width="100" height="100" fill="#2a2a2a"/>
            <circle cx="50" cy="40" r="15" fill="#555"/>
            <path d="M 25 75 Q 25 60, 50 60 Q 75 60, 75 75 L 75 100 L 25 100 Z" fill="#555"/>
        </svg>
    `;
}
    internal.buildModalContent = buildModalContent;
    internal.buildRightPanel = buildRightPanel;
    internal.toggleStudios = toggleStudios;
    internal.buildStreamingProviders = buildStreamingProviders;
    internal.buildCollectionCard = buildCollectionCard;
    internal.buildKeywordsSection = buildKeywordsSection;
    internal.buildCrewSection = buildCrewSection;
    internal.buildTrailersSection = buildTrailersSection;
    internal.buildCastSection = buildCastSection;
    internal.buildPersonPlaceholder = buildPersonPlaceholder;

})(window.JellyfinEnhanced);