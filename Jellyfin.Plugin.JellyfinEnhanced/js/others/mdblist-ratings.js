(() => {
"use strict";
(() => {
  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // client/src/host/context.ts
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/generated-shared/stub/client/src/features/details-providers/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/details-providers/host");
  var export1 = /* @__PURE__ */ sharedExport(shared, "bridge");
  var export3 = /* @__PURE__ */ sharedExport(shared, "currentUserId");
  var export5 = /* @__PURE__ */ sharedExport(shared, "detailsContext");

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE2, feature) {
    let started = false;
    return JE2.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/generated-shared/stub/client/src/features/details-providers/page.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/details-providers/page");
  var export0 = /* @__PURE__ */ sharedExport(shared2, "detailsLease");
  var export12 = /* @__PURE__ */ sharedExport(shared2, "hashItemId");
  var export2 = /* @__PURE__ */ sharedExport(shared2, "lookupDetailsItem");
  var export4 = /* @__PURE__ */ sharedExport(shared2, "removeFirst");
  var export6 = /* @__PURE__ */ sharedExport(shared2, "visibleDetailPage");

  // client/generated-shared/stub/client/src/features/details-providers/wire.ts
  var shared3 = /* @__PURE__ */ sharedModule("features/details-providers/wire");
  var export52 = /* @__PURE__ */ sharedExport(shared3, "field");
  var export62 = /* @__PURE__ */ sharedExport(shared3, "int");
  var export7 = /* @__PURE__ */ sharedExport(shared3, "isRecord");
  var export9 = /* @__PURE__ */ sharedExport(shared3, "num");
  var export11 = /* @__PURE__ */ sharedExport(shared3, "str");
  var export13 = /* @__PURE__ */ sharedExport(shared3, "text");

  // client/src/features/details-providers/series-ids.ts
  async function lookupSeriesIds(helpers, itemId, seriesId, userId) {
    const Tmdb = export11(await export5(export1("Details page")).own.features?.knownAhead?.(itemId, "seriesTmdb"));
    return Tmdb ? { ProviderIds: { Tmdb } } : export2(helpers, seriesId, true, userId);
  }

  // client/generated-shared/stub/client/src/features/shared/details-drawn.ts
  var shared4 = /* @__PURE__ */ sharedModule("features/shared/details-drawn");
  var export02 = /* @__PURE__ */ sharedExport(shared4, "holdPlace");
  var export22 = /* @__PURE__ */ sharedExport(shared4, "onDetailsDrawn");

  // client/generated-shared/stub/client/src/features/details-providers/links.ts
  var shared5 = /* @__PURE__ */ sharedModule("features/details-providers/links");
  var export03 = /* @__PURE__ */ sharedExport(shared5, "externalLink");
  var export23 = /* @__PURE__ */ sharedExport(shared5, "pathSegment");

  // client/src/core/http-url.ts
  function parseHttpUrl(value, base) {
    try {
      const url = new URL(value, base);
      return url.protocol === "http:" || url.protocol === "https:" ? url : null;
    } catch {
      return null;
    }
  }
  function addressOn(site, value) {
    const url = typeof value === "string" ? parseHttpUrl(value) : null;
    return url && (url.hostname === site || url.hostname.endsWith(`.${site}`)) ? value : null;
  }

  // client/src/features/details-providers/provider-domain.ts
  async function resolveProviderTarget(item, allowPerson, seriesLookup) {
    const type = item?.Type;
    if (!item) return { target: null, unsupported: true };
    if (type === "Movie") return { target: wrap(item.ProviderIds.Tmdb, "movie"), unsupported: false };
    if (type === "Person" && allowPerson) return { target: wrap(item.ProviderIds.Tmdb, "person"), unsupported: false };
    if (type === "Series" || type === "Season" || type === "Episode") {
      let tmdbId;
      if (type === "Series") tmdbId = item.ProviderIds.Tmdb;
      else if (item.SeriesId) {
        try {
          tmdbId = (await seriesLookup(item.SeriesId))?.ProviderIds.Tmdb;
        } catch {
        }
      }
      return { target: wrap(tmdbId, "tv"), unsupported: false };
    }
    return { target: null, unsupported: true };
  }
  function wrap(tmdbId, mediaType) {
    return tmdbId ? { tmdbId, mediaType } : null;
  }
  function isUnconfirmed(value) {
    return export52(value, "Confirmed") === false;
  }
  function decodeMdblistEntry(value) {
    if (!export7(value) || !value.Found || !Array.isArray(value.Ratings) || value.Ratings.length === 0) return null;
    const ids = {};
    if (export7(value.Ids)) {
      for (const [key, id] of Object.entries(value.Ids)) {
        const decoded = typeof id === "number" && Number.isFinite(id) ? String(id) : export13(id);
        if (decoded !== void 0) ids[key] = decoded;
      }
    }
    return {
      Found: true,
      Ids: ids,
      Ratings: value.Ratings.filter(export7).map((rating) => ({
        Source: export11(rating.Source) ?? "",
        // Rendered into markup: only finite numbers are scores.
        Value: export9(rating.Value) ?? null,
        Score: export9(rating.Score) ?? null,
        Votes: export9(rating.Votes) ?? null,
        Url: export11(rating.Url) ?? null,
        Fresh: export62(rating.Fresh) ?? null
      }))
    };
  }
  var MDBLIST_LABELS = {
    master: "Master",
    imdb: "IMDb",
    tmdb: "TMDB",
    trakt: "Trakt",
    letterboxd: "Letterboxd",
    tomatoes: "RT Critic",
    popcorn: "RT Audience",
    metacritic: "Metascore",
    metacriticuser: "Metacritic User",
    rogerebert: "Roger Ebert",
    myanimelist: "MAL"
  };
  var MDBLIST_LOGOS = {
    master: "master.png",
    imdb: "imdb.png",
    tmdb: "tmdb.png",
    trakt: "trakt.png",
    letterboxd: "letterboxd.png",
    tomatoes: "rottentomatoes.png",
    popcorn: "rottentomatoes_audience.png",
    metacritic: "metacritic.png",
    metacriticuser: "metacritic_audience.png",
    rogerebert: "rogerebert.png",
    myanimelist: "myanimelist.png"
  };
  var TOMATOES_STATUS_LOGOS = { 1: "rottentomatoes_fresh.png", 0: "rottentomatoes_rotten.png" };
  var MDBLIST_DEFAULT_ORDER = ["tmdb", "tomatoes", "popcorn", "imdb", "trakt", "metacritic"];
  var own = (map, key) => Object.prototype.hasOwnProperty.call(map, key) ? map[key] : void 0;
  var RATING_SITES = {
    imdb: "imdb.com",
    tmdb: "themoviedb.org",
    trakt: "trakt.tv",
    letterboxd: "letterboxd.com",
    metacritic: "metacritic.com",
    tomatoes: "rottentomatoes.com",
    popcorn: "rottentomatoes.com",
    myanimelist: "myanimelist.net"
  };
  var localSlug = (value) => (value || "").toLowerCase().replace(/'/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  function mdblistLink(sourceKey, ids, apiUrl, mediaType, title) {
    const received = String(apiUrl || "");
    const whole = received.startsWith("http") && sourceKey !== "metacriticuser" && sourceKey !== "rogerebert";
    const direct = whole ? addressOn(own(RATING_SITES, sourceKey) ?? "", received) : null;
    if (direct) return direct;
    const sLink = whole ? "" : received;
    const safeTitle = encodeURIComponent(title || "");
    const safeType = mediaType === "tv" ? "tv" : "movie";
    const id = (key) => own(ids, key);
    const path = (value) => encodeURIComponent(value);
    switch (sourceKey) {
      case "imdb": {
        const v = id("imdb");
        return v ? `https://www.imdb.com/title/${path(v)}/` : null;
      }
      case "tmdb": {
        const v = id("tmdb");
        return v ? `https://www.themoviedb.org/${safeType}/${path(v)}` : null;
      }
      case "trakt": {
        const v = id("trakt");
        return v ? `https://trakt.tv/${safeType === "tv" ? "shows" : "movies"}/${path(v)}` : null;
      }
      case "letterboxd": {
        if (sLink.includes("/film/") || sLink.includes("/slug/")) return `https://letterboxd.com${sLink.startsWith("/") ? "" : "/"}${sLink}`;
        const v = whole && safeType === "movie" && id("imdb");
        return v ? `https://letterboxd.com/imdb/${path(v)}` : null;
      }
      case "metacritic":
      case "metacriticuser":
        return title ? `https://www.metacritic.com/${safeType}/${localSlug(title)}` : null;
      case "tomatoes":
      case "popcorn":
        if (sLink.startsWith("/")) return `https://www.rottentomatoes.com${sLink}`;
        return sLink.length > 2 ? `https://www.rottentomatoes.com/m/${sLink}` : null;
      case "myanimelist": {
        const v = id("mal");
        return v ? `https://myanimelist.net/anime/${path(v)}` : title ? `https://myanimelist.net/anime.php?q=${safeTitle}` : null;
      }
      case "rogerebert":
        return sLink.length > 2 ? `https://www.rogerebert.com/reviews/${sLink}` : title ? `https://duckduckgo.com/?q=!ducky+site:rogerebert.com/reviews+${safeTitle}` : null;
      default:
        return null;
    }
  }
  function configuredSources(raw) {
    return (raw || "").split(",").map((source) => source.trim().toLowerCase()).filter(Boolean);
  }
  var NATIVE_SCALES = { imdb: 10, metacriticuser: 10, myanimelist: 10, letterboxd: 5 };
  function mdblistScale(scale, sourceScales) {
    const perSource = {};
    for (const pair of (sourceScales || "").split(",")) {
      const [key = "", value = ""] = pair.split(":").map((part) => part.trim().toLowerCase());
      if (key && (value === "100" || value === "10" || value === "5")) perSource[key] = Number(value);
    }
    return { scale, perSource };
  }
  function scaleMaxFor(settings, sourceKey) {
    const override = own(settings.perSource, sourceKey);
    if (override) return override;
    if (settings.scale === "source") return own(NATIVE_SCALES, sourceKey) ?? 100;
    return settings.scale === "10" ? 10 : settings.scale === "5" ? 5 : 100;
  }
  function mdblistBadges(entry, mediaType, title, sources, showPercent, scale = { scale: void 0, perSource: {} }) {
    const order = sources.length ? sources : MDBLIST_DEFAULT_ORDER;
    const rank = (rating) => {
      const index = order.indexOf(rating.Source.toLowerCase());
      return index === -1 ? order.length : index;
    };
    return entry.Ratings.filter((rating) => rating.Score !== null || rating.Value !== null).filter((rating) => sources.length === 0 || sources.includes(rating.Source.toLowerCase())).sort((a, b) => rank(a) - rank(b)).map((rating) => {
      const sourceKey = rating.Source.toLowerCase();
      const override = own(scale.perSource, sourceKey);
      const normalized = rating.Score ?? (override && sourceKey === "rogerebert" && rating.Value !== null ? rating.Value * 25 : null);
      const score = normalized ?? rating.Value ?? 0;
      const scaleMax = scaleMaxFor(scale, sourceKey);
      const label = own(MDBLIST_LABELS, sourceKey) || rating.Source;
      const freshState = normalized !== null ? normalized >= 60 ? 1 : 0 : rating.Fresh;
      const freshLogo = sourceKey === "tomatoes" && freshState !== null ? own(TOMATOES_STATUS_LOGOS, String(freshState)) : void 0;
      return {
        label,
        logo: freshLogo || own(MDBLIST_LOGOS, sourceKey),
        link: mdblistLink(sourceKey, entry.Ids, rating.Url, mediaType, title),
        // A raw fallback Value keeps its precision and scale (rogerebert's 3.5 stays 3.5);
        // a Score on 0-10 or 0-5 shows one decimal and no "%".
        scoreText: normalized === null ? String(score) : scaleMax === 100 ? Math.round(normalized) + (showPercent ? "%" : "") : (normalized * scaleMax / 100).toFixed(1),
        score,
        votes: rating.Votes
      };
    });
  }
  var RUNTIME_PATTERN = /^\d+\s*(?:h(?:ours?)?)?\s*\d*\s*m(?:inutes?)?$/i;

  // client/src/features/details-providers/mdblist-ratings.ts
  var JE = export1("MDBList ratings");
  function initializeMdblistRatingsScript(undo) {
    const logPrefix = "🪼 Jellyfin Enhanced: MDBList Ratings:";
    const sectionClass = "je-mdblist-ratings-section";
    let revision = 0;
    function injectCss() {
      const styleId = "je-mdblist-ratings-styles";
      if (document.getElementById(styleId)) return;
      const style = document.createElement("style");
      style.id = styleId;
      style.textContent = `
                .${sectionClass} {
                    display: flex;
                    flex-wrap: wrap;
                    align-items: center;
                    gap: 5px;
                    margin: 1em 0;
                    font-size: 1.05em;
                }
                .${sectionClass} .je-mdblist-badge {
                    display: inline-flex;
                    align-items: center;
                    gap: 6px;
                    text-decoration: none;
                    color: inherit;
                    font-size: inherit;
                }
                .${sectionClass} a.je-mdblist-badge {
                    cursor: pointer;
                }
                .${sectionClass} a.je-mdblist-badge:hover {
                    text-decoration: underline;
                }
                .${sectionClass} .je-mdblist-badge .je-mdblist-source {
                    opacity: 0.7;
                    font-size: 0.9em;
                }
                .${sectionClass} .je-mdblist-badge .je-mdblist-logo {
                    height: 22px;
                    width: auto;
                    object-fit: contain;
                    /* Its width before it has loaded, so that the badges stay where they are. */
                    aspect-ratio: auto 1;
                }
                .${sectionClass} .je-mdblist-logo[src*="/imdb."] { aspect-ratio: auto 3 / 2; }
                .${sectionClass} .je-mdblist-logo[src*="/tmdb."] { aspect-ratio: auto 69 / 50; }
                .${sectionClass} .je-mdblist-logo[src*="/rottentomatoes_audience."] { aspect-ratio: auto 60 / 79; }
            `;
      document.head.appendChild(style);
      undo(() => {
        style.remove();
      });
    }
    function removeSection(page) {
      try {
        export4(page, `.${sectionClass}`);
      } catch (e) {
        console.warn(`${logPrefix} removeSection failed:`, e);
      }
    }
    function buildSection(entry, mediaType, title) {
      const wrap2 = document.createElement("div");
      wrap2.className = sectionClass;
      const badges = mdblistBadges(
        entry,
        mediaType,
        title,
        configuredSources(JE.pluginConfig?.MdblistRatingsSources),
        !!JE.pluginConfig?.MdblistRatingsShowPercentSymbol,
        mdblistScale(JE.pluginConfig?.MdblistRatingsScale, JE.pluginConfig?.MdblistRatingsSourceScales)
      );
      for (const badge of badges) {
        const votesText = badge.votes ? ` (${JE.t("mdblist_ratings_votes", { count: badge.votes })})` : "";
        const badgeTitle = `${badge.label}: ${badge.score}${votesText}`;
        const iconHtml = badge.logo ? `<img class="je-mdblist-logo" src="${escapeHtml(JE.cdn.url("mdblist-logos", badge.logo))}" alt="${escapeHtml(badge.label)}" loading="lazy">` : `<span class="je-mdblist-source">${escapeHtml(badge.label)}</span>`;
        const badgeHtml = `${iconHtml}<span>${escapeHtml(badge.scoreText)}</span>`;
        const element = badge.link ? export03(JE.helpers, badge.link, { className: "je-mdblist-badge", title: badgeTitle, resetStyle: true, setup: (anchor) => {
          anchor.innerHTML = badgeHtml;
        } }) : Object.assign(document.createElement("span"), { className: "je-mdblist-badge", title: badgeTitle, innerHTML: badgeHtml });
        wrap2.appendChild(element);
      }
      return wrap2;
    }
    function unanswered() {
      const sources = configuredSources(JE.pluginConfig?.MdblistRatingsSources).filter((source) => source !== "myanimelist" && source !== "anilist");
      return { Found: true, Ids: { tmdb: "0", imdb: "0", trakt: "0" }, Ratings: (sources.length ? sources : MDBLIST_DEFAULT_ORDER).map((Source) => ({ Source, Score: 50, Value: null, Votes: null, Url: null, Fresh: null })) };
    }
    function findInsertionTarget(contextPage) {
      const official = contextPage.querySelector("div.mediaInfoItem.mediaInfoOfficialRating");
      if (official) return official;
      for (const element of contextPage.querySelectorAll("div.mediaInfoItem")) {
        if (RUNTIME_PATTERN.test((element.textContent ?? "").trim())) return element;
      }
      return null;
    }
    function insertSection(contextPage, section) {
      removeSection(contextPage);
      const target = findInsertionTarget(contextPage);
      const scope = target && (target.closest(".detailRibbon") || target.closest(".mainDetailButtons") || target.closest(".itemMiscInfo")) || target?.parentNode;
      const extLinks = (scope && "querySelector" in scope ? scope.querySelector(".itemExternalLinks") : null) || contextPage.querySelector(".itemExternalLinks");
      if (extLinks?.parentNode) {
        extLinks.insertAdjacentElement("beforebegin", section);
        return;
      }
      if (target?.parentNode) {
        target.insertAdjacentElement("afterend", section);
        return;
      }
      const afterAnchor = contextPage.querySelector(".je-awards-section") || contextPage.querySelector(".tmdb-reviews-section") || contextPage.querySelector(".streaming-lookup-container") || contextPage.querySelector(".tagline");
      if (afterAnchor?.parentNode) {
        afterAnchor.parentNode.insertBefore(section, afterAnchor.nextSibling);
        return;
      }
      const beforeAnchor = contextPage.querySelector("#similarCollapsible");
      if (beforeAnchor?.parentNode) {
        beforeAnchor.parentNode.insertBefore(section, beforeAnchor);
        return;
      }
      console.warn(`${logPrefix} Could not find a suitable anchor to insert the ratings row.`);
    }
    async function fetchRatings(tmdbId, apiMediaType) {
      try {
        const cacheKey = `mdblist-ratings:/${apiMediaType}/${tmdbId}`;
        const data = await JE.core.api.plugin(`/mdblist-ratings/${apiMediaType}/${export23(tmdbId)}`, { cacheKey });
        if (isUnconfirmed(data)) JE.core.api.manager.clearCacheMatching(cacheKey);
        return decodeMdblistEntry(data);
      } catch (e) {
        console.warn(`${logPrefix} Failed to fetch ratings.`, e);
        return null;
      }
    }
    async function processPage(visiblePage, opening = false) {
      try {
        const itemId = export12();
        const userId = export3();
        if (!itemId || !userId) return;
        const lease = export0(JE.session, itemId, visiblePage), asked = revision;
        const current = () => lease.current() && revision === asked;
        const item = await export2(JE.helpers, itemId, true, userId);
        const { target } = await resolveProviderTarget(item, false, (seriesId) => lookupSeriesIds(JE.helpers, itemId, seriesId, userId));
        if (!current()) return;
        if (!target) {
          removeSection(visiblePage);
          return;
        }
        const type = item?.Type;
        const title = type === "Season" || type === "Episode" ? item?.SeriesName || item?.Name : item?.Name;
        const insert = (section2) => insertSection(visiblePage, section2);
        const none = export02(visiblePage, `.${sectionClass}`, () => buildSection(unanswered(), target.mediaType, title), insert, opening);
        const entry = await fetchRatings(target.tmdbId, target.mediaType);
        if (!current()) return;
        const section = entry && buildSection(entry, target.mediaType, title);
        if (section?.children.length) insert(section);
        else none();
      } catch (error) {
        console.error(`${logPrefix} Error processing page:`, error);
      }
    }
    injectCss();
    const guardChanges = new AbortController();
    undo(() => {
      guardChanges.abort();
    });
    window.addEventListener("je:spoiler-state-changed", () => {
      removeAll();
      again();
    }, { signal: guardChanges.signal });
    const removeAll = () => {
      document.querySelectorAll(`.${sectionClass}`).forEach((section) => section.remove());
    };
    function again() {
      revision++;
      const page = export6();
      if (page) void processPage(page);
    }
    undo(export22(JE.helpers, (page, opening) => {
      void processPage(page, opening);
    }));
    undo(() => {
      revision++;
      removeAll();
    });
    return again;
  }
  JE.initializeMdblistRatingsScript = liveFeature(JE, {
    name: "mdblist-ratings",
    answers: true,
    words: true,
    config: ["MdblistRatingsEnabled", "MdblistRatingsShowOnItemDetails", "MdblistRatingsSources", "MdblistRatingsShowPercentSymbol", "MdblistRatingsScale", "MdblistRatingsSourceScales"],
    enabled: () => !!JE.pluginConfig?.MdblistRatingsEnabled && !!JE.pluginConfig.MdblistRatingsShowOnItemDetails,
    start: initializeMdblistRatingsScript
  });
})();
})();
//# sourceMappingURL=mdblist-ratings.js.map
