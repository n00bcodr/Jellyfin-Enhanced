(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }

  // client/src/features/seerr/host-details.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Seerr details loaded before Jellyfin Enhanced");
    return host.JellyfinEnhanced;
  }
  var detailsContexts = /* @__PURE__ */ new WeakMap();
  function seerrDetailsContext(JE2) {
    let ctx = detailsContexts.get(JE2);
    if (!ctx) {
      ctx = featureContext("seerr", JE2, {
        internalSlots: ["moreInfoModal", "seerrAsked"],
        internalsObject: () => JE2.internals ?? (JE2.internals = {})
      });
      detailsContexts.set(JE2, ctx);
    }
    return ctx;
  }
  function moreInfoRegistry(JE2) {
    const own = seerrDetailsContext(JE2).own;
    return own.moreInfoModal ?? (own.moreInfoModal = { state: { currentModal: null } });
  }
  function sibling(registry, key) {
    const value = registry[key];
    if (value === void 0) throw new Error(`More Info loader dependency missing: ${key}`);
    return value;
  }
  function translator(JE2) {
    return (key, fallback = "", params) => {
      const text = params ? JE2.t?.(key, params) : JE2.t?.(key);
      return text || fallback;
    };
  }

  // client/src/features/seerr/details/domain/dates.ts
  var ISO_DATE = /^\d{4}-\d{2}-\d{2}/;
  var LONG_DATE = { year: "numeric", month: "long", day: "numeric" };
  function isIsoDate(value) {
    return ISO_DATE.test(value);
  }
  function calendarYear(value) {
    if (isIsoDate(value)) return Number(value.slice(0, 4));
    const year = new Date(value).getFullYear();
    return Number.isNaN(year) ? void 0 : year;
  }
  function longDate(value, locale) {
    const iso = isIsoDate(value);
    const date = new Date(iso ? `${value.slice(0, 10)}T00:00:00Z` : value);
    if (Number.isNaN(date.getTime())) return void 0;
    const options = iso ? { ...LONG_DATE, timeZone: "UTC" } : LONG_DATE;
    try {
      return date.toLocaleDateString(locale, options);
    } catch {
      return date.toLocaleDateString("en-US", options);
    }
  }

  // client/src/features/seerr/details/domain/json.ts
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function record(value) {
    return isRecord(value) ? value : null;
  }
  function str(value) {
    return typeof value === "string" ? value : void 0;
  }
  function filled(value) {
    return typeof value === "string" && value.length > 0 ? value : null;
  }
  function num(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : void 0;
  }
  function list(value) {
    return Array.isArray(value) ? value : [];
  }
  function records(value) {
    return list(value).filter(isRecord);
  }
  function idText(value) {
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    return filled(value);
  }

  // client/src/core/tmdb-image.ts
  var isSafeTmdbImagePath = (path) => typeof path === "string" && /^\/[\w.-]+\.(?:jpe?g|png|webp|avif|svg)$/i.test(path);
  function tmdbImage(size, path) {
    const file = isSafeTmdbImagePath(path) ? path : "";
    return file && `https://image.tmdb.org/t/p/${size}${file}`;
  }

  // client/src/features/seerr/details/domain/links.ts
  function isExternalTrailerUrl(value) {
    if (typeof value !== "string" || !/^https?:\/\/[^/?#]+/i.test(value) || /[\s\x00-\x1f\x7f\\<>"`]|%(?![\da-f]{2})/i.test(value)) return false;
    const authority = value.split(/[/?#]/)[2] ?? "";
    if (/[@%]|:$/.test(authority)) return false;
    try {
      const { hostname } = new URL(value);
      return hostname.length <= 253 && !/\.(?:localhost|local|internal|lan|\d+)$/.test(hostname) && hostname.includes(".") && hostname.split(".").every((label2) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label2));
    } catch {
      return false;
    }
  }
  function isYouTubeVideoId(value) {
    return typeof value === "string" && /^[A-Za-z0-9_-]{11}$/.test(value);
  }
  function externalLinkAttrs(href, escapeHtml2) {
    return `href="${escapeHtml2(href)}" target="_blank" rel="noopener noreferrer"`;
  }

  // client/src/features/seerr/details/domain/media.ts
  function titleOf(details, mediaType) {
    return str(mediaType === "movie" ? details.title : details.name) ?? "";
  }
  function pickByRegion(entries, region) {
    return entries.find((entry) => entry.iso_3166_1 === region) ?? entries.find((entry) => entry.iso_3166_1 === "US") ?? entries[0];
  }
  function streamingProviders(details, region, fallback = true) {
    const entries = records(details.watchProviders);
    const entry = fallback ? pickByRegion(entries, region) : entries.find((candidate) => candidate.iso_3166_1 === region);
    const unique = [];
    const seen = /* @__PURE__ */ new Set();
    for (const provider of records(entry?.flatrate)) {
      if (seen.has(provider.id)) continue;
      seen.add(provider.id);
      unique.push(provider);
      if (unique.length >= 6) break;
    }
    return { region: str(entry?.iso_3166_1) || region, providers: unique };
  }
  function formatRuntime(minutes) {
    return `${minutes >= 60 ? `${Math.floor(minutes / 60)}h ` : ""}${minutes % 60 ? `${minutes % 60}m` : ""}`.trim();
  }
  function runtimeText(details, mediaType, t2) {
    if (mediaType === "movie") {
      const runtime = num(details.runtime);
      return runtime ? formatRuntime(runtime) : "N/A";
    }
    const first = Array.isArray(details.episodeRunTime) ? num(details.episodeRunTime[0]) : void 0;
    return first !== void 0 ? t2("jellyseerr_modal_episode_minutes", "", { minutes: first }) : "N/A";
  }
  function headerYear(details, releaseDate) {
    return idText(details.jeYear) ?? (releaseDate ? calendarYear(releaseDate) ?? "N/A" : "N/A");
  }
  function crewSummary(details) {
    const credits = record(details.credits);
    if (!credits || !Array.isArray(credits.crew)) return null;
    const crew = records(credits.crew);
    return {
      director: crew.find((person) => person.job === "Director"),
      writers: crew.filter((person) => person.job === "Screenplay" || person.job === "Writer" || person.job === "Story").slice(0, 3)
    };
  }

  // client/src/features/seerr/details/domain/releases.ts
  var KINDS = [
    { types: [3, 2], icon: "local_movies", titleKey: "calendar_cinema_release" },
    { types: [4], icon: "cloud", titleKey: "calendar_digital_release" },
    { types: [5], icon: "album", titleKey: "calendar_physical_release" }
  ];
  function dayOf(value) {
    const text = filled(value), day = text && isIsoDate(text) ? text.slice(0, 10) : void 0;
    return day && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) ? day : void 0;
  }
  function firstOf(countries, country, kind) {
    const dates = records(countries.find((entry) => entry.iso_3166_1 === country)?.release_dates);
    for (const type of kind.types) {
      const [first] = dates.filter((date) => date.type === type).flatMap((date) => dayOf(date.release_date) ?? []).sort();
      if (first) return first;
    }
    return void 0;
  }
  function movieReleases(details, region) {
    const countries = records(record(details.releases)?.results);
    const found = [];
    for (const kind of KINDS) {
      for (const country of [region, "US"]) {
        const day = firstOf(countries, country, kind);
        if (!day) continue;
        found.push({ day, kind, country });
        break;
      }
    }
    found.sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : 0);
    const own = dayOf(details.releaseDate);
    if (own && !found.some((release) => release.kind === KINDS[0]) && !(found[0] && found[0].day <= own)) found.unshift({ day: own });
    return found;
  }

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // client/src/features/seerr/details/moreinfo/facts.css
  var facts_default = `
        /* Rows that can hold several lines: the label sits level with the first one. */
        .je-more-info-stat-row.je-more-info-stat-row-list {
            align-items: baseline;
        }

        /* A date stays whole: where the name leaves it no room (one long word in German), it stands below. On a TV every value does. */
        html:not(.layout-tv) .je-more-info-stat-row-dates {
            display: flex;
            flex-wrap: wrap;
            gap: .25rem 1rem;
        }

        html:not(.layout-tv) .je-more-info-stat-row-dates > .je-more-info-stat-value {
            flex: 1 1 auto;
        }

        /* Its box, one square however long the icon's name is: ui-styles.ts, .je-msym-rounded. */
        .je-more-info-modal .je-more-info-release-icon {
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
            margin-right: 6px;
            opacity: 0.7;
        }

        /* (An inline margin would go by the icon's own direction, which is that of its name.) */
        html[dir="rtl"] .je-more-info-modal .je-more-info-release-icon {
            margin-right: 0;
            margin-left: 6px;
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
`;

  // client/src/features/seerr/details/moreinfo/render-entry.ts
  var JE = bridge();
  var seerr = seerrDetailsContext(JE);
  var internal = moreInfoRegistry(JE);
  var t = translator(JE);
  var label = (key, fallback = "") => escapeHtml(t(key, fallback));
  var shown = (value) => value === "N/A" ? label("common_not_available", "N/A") : escapeHtml(value);
  JE.core?.ui?.injectCss?.("je-more-info-facts-styles", facts_default);
  var STATUS_KEYS = {
    Rumored: "jellyseerr_modal_status_rumored",
    Planned: "jellyseerr_modal_status_planned",
    Pilot: "jellyseerr_modal_status_pilot",
    "In Production": "jellyseerr_modal_status_in_production",
    "Post Production": "jellyseerr_modal_status_post_production",
    Released: "discovery_filter_released",
    "Returning Series": "jellyseerr_modal_status_returning",
    Ended: "status_tag_ended",
    Canceled: "status_tag_cancelled"
  };
  function titleStatus(status) {
    const key = status && STATUS_KEYS[status];
    return key ? label(key, status) : shown(status ?? "N/A");
  }
  function statRow(title, value, lines = false, dates = false) {
    return `
                <div class="je-more-info-stat-row${lines ? " je-more-info-stat-row-list" : ""}${dates ? " je-more-info-stat-row-dates" : ""}">
                    <div class="je-more-info-stat-label">${title}</div>
                    <div class="je-more-info-stat-value">${value}</div>
                </div>
            `;
  }
  var writtenDate = (value) => longDate(value, JE.core?.mediaLanguage?.dateLocale?.());
  var factIcon = (icon, name = "") => `<span class="je-msym-rounded je-more-info-release-icon" ${name ? `role="img" aria-label="${escapeHtml(name)}"` : 'aria-hidden="true"'}>${escapeHtml(icon)}</span>`;
  function airDateRow(key, value) {
    const text = filled(value), date = text ? writtenDate(text) : void 0;
    return date ? statRow(label(key), factIcon("tv") + escapeHtml(date), false, true) : "";
  }
  function viewerRegion() {
    const config = JE.pluginConfig;
    const seerrRegion = config?.ElsewhereUseSeerrRegion && config.JellyseerrEnabled ? JE.jellyseerrAPI?.streamingRegion : null;
    return seerrRegion || String(JE.userConfig?.elsewhere?.Region || "").toUpperCase() || String(config?.DEFAULT_REGION || "US").toUpperCase();
  }
  function releaseRow(details) {
    const lines = movieReleases(details, viewerRegion()).map(({ day, kind, country }) => {
      const date = escapeHtml(writtenDate(day));
      if (!kind) return `<div>${date}</div>`;
      const name = `${t(kind.titleKey)} (${country})`;
      return `<div title="${escapeHtml(name)}">${factIcon(kind.icon, name)}${date}</div>`;
    });
    return lines.length ? statRow(label("jellyseerr_modal_release_date"), lines.join(""), true, true) : "";
  }
  function languageName(details, code) {
    const media = JE.core?.mediaLanguage;
    const known = code === "cn" ? "yue" : code === "xx" ? "zxx" : code;
    const name = media?.localName?.(known);
    if (name && name.toLowerCase() !== known.toLowerCase()) return name.charAt(0).toLocaleUpperCase(media?.uiLocale?.()) + name.slice(1);
    const spoken = records(details.spokenLanguages).find((language) => language.iso_639_1 === code);
    return filled(spoken?.english_name) ?? filled(spoken?.englishName) ?? code.toUpperCase();
  }
  var STUDIOS_SHOWN = 3;
  function studiosRow(details) {
    const names = records(details.productionCompanies).flatMap((company) => filled(company.name) ?? []);
    if (!names.length) return "";
    const lines = names.map((name, index) => `<div${index < STUDIOS_SHOWN ? "" : " data-extra-studio hidden"}>${escapeHtml(name)}</div>`).join("");
    const more = names.length > STUDIOS_SHOWN ? `<button type="button" class="je-more-info-studios-toggle" aria-expanded="false">${label("reviews_read_more")}</button>` : "";
    return statRow(label("jellyseerr_modal_studios"), lines + more, true);
  }
  function toggleStudios(button) {
    const open = button.getAttribute("aria-expanded") !== "true";
    button.parentElement?.querySelectorAll("[data-extra-studio]").forEach((studio) => {
      studio.hidden = !open;
    });
    button.setAttribute("aria-expanded", String(open));
    button.textContent = t(open ? "reviews_read_less" : "reviews_read_more");
  }
  function ratingBadge(details, mediaType) {
    const rating = sibling(internal, "getContentRating")(details, mediaType);
    if (JE.pluginConfig?.ColoredRatingsEnabled && rating && rating !== "N/A") {
      return `<span class="rating-badge mediaInfoOfficialRating" rating="${escapeHtml(seerr.peer("normalizeOfficialRating")?.(rating) || rating)}">${escapeHtml(rating)}</span>`;
    }
    return `<span class="rating-badge">${shown(rating)}</span>`;
  }
  function buildRightPanel(rawDetails, mediaType, { budget, revenue, tmdbId }) {
    const details = record(rawDetails) ?? {};
    const countries = records(details.productionCountries);
    const language = filled(details.originalLanguage);
    const ratings = details.ratings !== void 0 ? sibling(internal, "buildRatingLogos")(details.ratings, details, mediaType, tmdbId) : `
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
            ${mediaType === "movie" && details.collection ? buildCollectionCard(details.collection) : ""}
            <div class="je-more-info-stats-panel">
                ${statRow(label("jellyseerr_modal_status"), titleStatus(filled(details.status)))}
                ${mediaType === "tv" ? `${airDateRow("jellyseerr_modal_first_air_date", details.firstAirDate)}${airDateRow("jellyseerr_modal_last_air_date", details.lastAirDate)}` : releaseRow(details)}
                ${revenue ? statRow(label("jellyseerr_modal_revenue"), escapeHtml(revenue)) : ""}
                ${budget ? statRow(label("jellyseerr_modal_budget"), escapeHtml(budget)) : ""}
                ${language ? statRow(label("jellyseerr_modal_original_language"), escapeHtml(languageName(details, language))) : ""}
                ${countries.length ? statRow(label("jellyseerr_modal_production_country"), countries.map((country) => {
      const name = str(country.name) ?? "";
      const shown2 = name === "United States of America" ? "United States" : name;
      const flag = JE.cdn?.flagPng((str(country.iso_3166_1) ?? "").toLowerCase()) ?? "";
      return `<div><img src="${escapeHtml(flag)}" alt="${escapeHtml(shown2)}" title="${escapeHtml(shown2)}" style="margin-right: 6px; vertical-align: middle;" /> ${escapeHtml(shown2)}</div>`;
    }).join(""), true) : ""}
                ${studiosRow(details)}
                ${buildStreamingProviders(details)}
            </div>
            ${sibling(internal, "buildMediaFacts")(details, mediaType, tmdbId)}
        </div>
    `;
  }
  function buildStreamingProviders(rawDetails) {
    if (!isRecord(rawDetails)) return "";
    const { region: shown2, providers } = streamingProviders(rawDetails, viewerRegion(), !!JE.pluginConfig?.TmdbEnabled);
    if (!providers.length) return "";
    return `
        <div class="je-more-info-stat-row">
            <div class="je-more-info-stat-label">${label("jellyseerr_modal_streaming")}</div>
            <div class="je-more-info-providers-list" title="${escapeHtml(shown2)}">
                ${providers.map((provider) => {
      const name = escapeHtml(str(provider.name));
      return `<img referrerpolicy="no-referrer" src="${escapeHtml(tmdbImage("w92", provider.logoPath))}" alt="${name}" title="${name}" />`;
    }).join("")}
            </div>
        </div>
    `;
  }
  function buildCollectionCard(raw) {
    const collection = record(raw);
    if (!collection) return "";
    const name = escapeHtml(str(collection.name));
    const backdrop = filled(collection.backdropPath);
    const image = tmdbImage("w1440_and_h320_multi_faces", backdrop) || "data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22400%22 height=%22200%22%3E%3Crect fill=%22%23374151%22 width=%22400%22 height=%22200%22/%3E%3C/svg%3E";
    return `
        <div class="je-collection-card">
            <div class="je-collection-card-backdrop">
                <img referrerpolicy="no-referrer" src="${escapeHtml(image)}" alt="${name}" loading="lazy" />
                <div class="je-collection-card-overlay"></div>
            </div>
            <div class="je-collection-card-content">
                <div class="je-collection-card-title">${name}</div>
                <button class="je-collection-card-button" data-collection-id="${escapeHtml(idText(collection.id))}" data-collection-name="${name}">
                    ${label("jellyseerr_btn_view_collection", "View")}
                </button>
            </div>
        </div>
    `;
  }
  function buildKeywordsSection(rawDetails) {
    const keywords = records(record(rawDetails)?.keywords);
    if (!keywords.length) return "";
    return `
        <div class="keywords-section">
            <h3>${label("jellyseerr_modal_keywords", "Keywords")}</h3>
            <div class="keywords-grid">
                ${keywords.slice(0, 20).map((keyword) => `<span class="keyword">${escapeHtml(str(keyword.name))}</span>`).join("")}
            </div>
        </div>
    `;
  }
  function crewItem(title, names) {
    return `
                <div class="crew-item">
                    <h4>${title}</h4>
                    <p>${names}</p>
                </div>
            `;
  }
  function buildCrewSection(rawDetails, mediaType) {
    const details = record(rawDetails) ?? {};
    const creators = records(details.createdBy);
    if (mediaType === "tv" && creators.length) {
      return `
            <div class="creators">
                <h4>${label("jellyseerr_modal_created_by", "Created By")}</h4>
                <p>${creators.map((creator) => escapeHtml(str(creator.name))).join(", ")}</p>
            </div>
        `;
    }
    const crew = crewSummary(details);
    if (!crew) return "";
    const parts = [
      crew.director ? crewItem(label("jellyseerr_modal_director", "Director"), escapeHtml(str(crew.director.name))) : "",
      crew.writers.length ? crewItem(label("jellyseerr_modal_writers", "Writers"), crew.writers.map((writer) => escapeHtml(str(writer.name))).join(", ")) : ""
    ].join("");
    return parts ? `<div class="crew-section">${parts}</div>` : "";
  }
  function trailerTag({ site, key, url }) {
    if (JE.core?.ui?.isTvLayout?.() !== true) return isExternalTrailerUrl(url) ? "a" : null;
    return site === "YouTube" && isYouTubeVideoId(key) && (url === void 0 || url === `https://www.youtube.com/watch?v=${key}`) ? "button" : null;
  }
  function trailerAttrs(tag, trailer) {
    return tag === "a" ? `is="emby-linkbutton" ${externalLinkAttrs(str(trailer.url) ?? "", escapeHtml)}` : `type="button" data-video="${escapeHtml(str(trailer.key))}"`;
  }
  function buildTrailerCard(trailer) {
    const name = escapeHtml(str(trailer.name));
    const tag = trailerTag(trailer);
    if (!tag) return `<span class="je-clip-unavailable">${name} — ${label("tv_clip_unavailable")}</span>`;
    const youtube = trailer.site === "YouTube";
    const thumbnail = youtube && isYouTubeVideoId(trailer.key) ? `https://img.youtube.com/vi/${trailer.key}/mqdefault.jpg` : "";
    const icon = youtube ? `<img src="${escapeHtml(JE.cdn?.selfhst("png/youtube.png"))}" alt="YouTube" class="trailer-youtube-icon" />` : "";
    return `
                        <${tag} ${trailerAttrs(tag, trailer)} title="${name}" class="trailer-item">
                            <div class="trailer-thumbnail">
                                ${thumbnail ? `<img referrerpolicy="no-referrer" src="${escapeHtml(thumbnail)}" alt="${name}" />` : ""}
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
  function buildTrailersSection(rawDetails) {
    const cards = records(record(rawDetails)?.relatedVideos).filter((video) => video.type === "Trailer" || video.type === "Teaser").slice(0, 6).map(buildTrailerCard);
    if (!cards.length) return "";
    return `
        <div class="trailers-section">
            <h3>${label("jellyseerr_modal_trailers")}</h3>
            <div class="trailers-grid">
                ${cards.join("")}
            </div>
        </div>
    `;
  }
  function buildPersonPlaceholder() {
    return `
        <svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
            <rect width="100" height="100" fill="#2a2a2a"/>
            <circle cx="50" cy="40" r="15" fill="#555"/>
            <path d="M 25 75 Q 25 60, 50 60 Q 75 60, 75 75 L 75 100 L 25 100 Z" fill="#555"/>
        </svg>
    `;
  }
  function buildCastSection(rawDetails) {
    const cast = records(record(record(rawDetails)?.credits)?.cast);
    if (!cast.length) return "";
    return `
        <div class="cast-section">
            <h3>${label("jellyseerr_modal_cast")}</h3>
            <div class="cast-scroll">
                ${cast.slice(0, 20).map((person) => {
      const name = escapeHtml(str(person.name));
      const character = escapeHtml(str(person.character) ?? "");
      const image = tmdbImage("w185", person.profilePath);
      return `
                        <div class="cast-member">
                            <div class="person-avatar">
                                ${image ? `<img referrerpolicy="no-referrer" src="${escapeHtml(image)}" alt="${name}" />` : buildPersonPlaceholder()}
                            </div>
                            <div class="person-name" title="${name}">${name}</div>
                            <div class="person-character" title="${character}">${character}</div>
                        </div>
                    `;
    }).join("")}
            </div>
        </div>
    `;
  }
  var skeleton = (width, height) => `<span class="je-skel-badge" style="width:${width};height:${height};max-width:100%"></span>`;
  function buildModalContent(rawDetails, mediaType, opening = false) {
    const details = record(rawDetails) ?? {};
    const title = titleOf(details, mediaType);
    const releaseDate = str(mediaType === "movie" ? details.releaseDate : details.firstAirDate);
    const year = headerYear(details, releaseDate);
    const currency = sibling(internal, "formatCurrency");
    const budget = details.budget ? currency(details.budget) : null;
    const revenue = details.revenue ? currency(details.revenue) : null;
    const backdrop = tmdbImage("original", details.backdropPath);
    const poster = tmdbImage("w500", details.posterPath);
    const genres = records(details.genres).map((genre) => escapeHtml(str(genre.name))).join(", ") || shown("N/A");
    const tagline = filled(details.tagline);
    const overview = filled(details.overview);
    const tmdbId = idText(details.id) ?? "";
    return `
        <div class="modal-overlay">
            <div class="modal-container">
                <button class="modal-refresh" aria-label="${label("common_refresh")}" title="${label("common_refresh")}">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="23 4 23 10 17 10"></polyline>
                        <polyline points="1 20 1 14 7 14"></polyline>
                        <path d="M3.51 9a9 9 0 0 1 14.85-3.36M20.49 15a9 9 0 0 1-14.85 3.36"></path>
                    </svg>
                </button>
                <button class="modal-close" aria-label="${label("awards_close")}">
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
                                    ${poster ? `<img referrerpolicy="no-referrer" src="${escapeHtml(poster)}" alt="${escapeHtml(title)}" />` : ""}
                                </div>
                                <div class="header-info">
                                    <div class="title-row">
                                    <h1 class="title">${escapeHtml(title)} ${year ? `<span class="year">(${shown(year)})</span>` : ""}</h1>
                                    <div class="title-chip" data-mount="je-status-chip"></div>
                                    </div>
                                    <div class="meta-info">
                                        ${opening ? skeleton("16em", "1.4em") : `${ratingBadge(details, mediaType)}
                                        <span class="runtime">${shown(runtimeText(details, mediaType, t))}</span>
                                        <span class="genres">${genres}</span>`}
                                    </div>
                                    ${tagline ? `<p class="tagline">${escapeHtml(tagline)}</p>` : ""}
                                    <div class="je-requested-by" data-mount="je-requested-by"></div>
                                    <div class="je-downloads" data-mount="je-downloads"></div>
                                    <div class="je-more-info-actions" data-mount="je-actions"></div>
                                    <div class="je-more-info-secondary-actions" data-mount="je-secondary-actions"></div>
                                </div>
                            </div>

                            ${opening ? `<div class="overview-section">${skeleton("100%", "5em")}</div>` : ""}
                            ${overview ? `
                                <div class="overview-section">
                                    <h3>${label("jellyseerr_modal_overview", "Overview")}</h3>
                                    <p>${escapeHtml(overview)}</p>
                                </div>
                            ` : ""}

                            ${buildCrewSection(details, mediaType)}

                            ${buildCastSection(details)}

                            ${buildTrailersSection(details)}

                            ${buildKeywordsSection(details)}
                        </div>

                        <div class="modal-right">
                            ${opening ? `<div class="je-more-info-right-panel">${skeleton("100%", "14em")}</div>` : buildRightPanel(details, mediaType, { budget, revenue, tmdbId })}
                        </div>
                    </div>

                    ${mediaType === "tv" ? sibling(internal, "buildSeasonsSection")(details) : ""}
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
})();
})();
//# sourceMappingURL=more-info-modal-render.js.map
