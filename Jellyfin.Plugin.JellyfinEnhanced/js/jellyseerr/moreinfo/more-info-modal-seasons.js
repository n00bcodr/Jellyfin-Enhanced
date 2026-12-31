(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared3 = core.core?.featureContext;
    if (typeof shared3 !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared3(feature, core, slots);
  }
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/src/features/seerr/origin.ts
  function text(read) {
    try {
      const value = read();
      return typeof value === "string" && value ? value : null;
    } catch {
      return null;
    }
  }
  function captureOrigin(host) {
    const session = host.JE.session;
    const epoch = session?.getEpoch?.() ?? null;
    const user = () => text(() => host.apiClient()?.getCurrentUserId?.());
    const server = () => text(() => {
      const client = host.apiClient();
      const id = client?.serverId;
      return typeof id === "function" ? Reflect.apply(id, client, []) : id;
    });
    const startClient = host.apiClient();
    const root = () => text(() => host.apiClient()?.getUrl("/"));
    const token = () => text(() => host.apiClient()?.accessToken?.());
    const startRoot = root();
    const startToken = token();
    const startUser = user();
    const startServer = server();
    return {
      epoch,
      current: () => host.apiClient() === startClient && root() === startRoot && token() === startToken && (epoch === null || session?.isCurrent?.(epoch) !== false) && user() === startUser && server() === startServer
    };
  }

  // client/src/features/seerr/host-details.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Seerr details loaded before Jellyfin Enhanced");
    return host.JellyfinEnhanced;
  }
  function apiClient() {
    const host = window;
    if (!host.ApiClient) throw new Error("Jellyfin ApiClient unavailable");
    return host.ApiClient;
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
  function translator(JE2) {
    return (key, fallback = "", params) => {
      const text2 = params ? JE2.t?.(key, params) : JE2.t?.(key);
      return text2 || fallback;
    };
  }
  function identityLease(JE2) {
    const host = window;
    return captureOrigin({ JE: JE2, apiClient: () => host.ApiClient }).current;
  }
  var SEERR_LOG = "🪼 Jellyfin Enhanced:";

  // client/src/features/seerr/details/domain/dates.ts
  var ISO_DATE = /^\d{4}-\d{2}-\d{2}/;
  function isIsoDate(value) {
    return ISO_DATE.test(value);
  }
  function calendarYear(value) {
    if (isIsoDate(value)) return Number(value.slice(0, 4));
    const year = new Date(value).getFullYear();
    return Number.isNaN(year) ? void 0 : year;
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
  function detailsHref(itemId) {
    return `#!/details?id=${encodeURIComponent(itemId)}`;
  }

  // client/generated-shared/stub/client/src/features/seerr/core/status.ts
  var shared = /* @__PURE__ */ sharedModule("features/seerr/core/status");
  var export1 = /* @__PURE__ */ sharedExport(shared, "MEDIA");
  var export2 = /* @__PURE__ */ sharedExport(shared, "REQUEST");
  var export4 = /* @__PURE__ */ sharedExport(shared, "effectiveMediaStatus");
  var export9 = /* @__PURE__ */ sharedExport(shared, "isRequestable");

  // client/src/features/seerr/core/season-statuses.ts
  function seasonStatuses(info, is4k, jellyfinSeasonMap2) {
    const statuses = /* @__PURE__ */ new Map();
    for (const season of info?.seasons ?? []) {
      const status = is4k ? season.status4k : season.status;
      if (typeof status === "number" && typeof season.seasonNumber === "number") statuses.set(
        season.seasonNumber,
        export4(status, (is4k ? info?.jellyfinMediaId4k : info?.jellyfinMediaId) || null, jellyfinSeasonMap2, season.seasonNumber)
      );
    }
    for (const request of info?.requests ?? []) {
      if (!!request.is4k !== is4k) continue;
      if (request.status === export2.DECLINED || request.status === export2.COMPLETED) continue;
      for (const season of request.seasons ?? []) {
        if (typeof season.seasonNumber !== "number") continue;
        const requestStatus = request.status ?? season.status;
        const active = requestStatus === export2.PENDING ? export1.PENDING : requestStatus === export2.APPROVED || requestStatus === export2.FAILED ? export1.PROCESSING : null;
        const media = statuses.get(season.seasonNumber);
        if (active !== null && (export9(media) || media === export1.PENDING && active === export1.PROCESSING)) statuses.set(season.seasonNumber, active);
      }
    }
    return statuses;
  }

  // client/generated-shared/stub/client/src/features/seerr/core/decode.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/seerr/core/decode");
  var export19 = /* @__PURE__ */ sharedExport(shared2, "isMediaInfo");

  // client/src/features/seerr/details/domain/seasons.ts
  function seasonNumberOf(season) {
    return num(season.seasonNumber);
  }
  function seasonStatus(details, seasonNumber) {
    if (!seasonNumber) return null;
    return records(record(record(details)?.mediaInfo)?.seasons).find((season) => Number(season.seasonNumber) === Number(seasonNumber)) ?? null;
  }
  function seasonJellyfinId(season, is4k = false) {
    if (!season) return null;
    return is4k ? filled(season.jellyfinMediaId4k) ?? filled(season.jellyfinSeasonId4k) ?? filled(season.jellyfinId4k) : filled(season.jellyfinMediaId) ?? filled(season.jellyfinSeasonId) ?? filled(season.jellyfinId);
  }
  function seasonDisplayName(season, specials, numbered) {
    const number = seasonNumberOf(season) ?? 0;
    const trimmed = (str(season.name) ?? "").trim();
    const numericOnly = trimmed === String(number) || /^0*\d+$/.test(trimmed);
    if (trimmed && !numericOnly) return trimmed;
    return number === 0 ? specials : numbered(number);
  }
  function seasonYear(season) {
    const guarded = idText(season.jeYear);
    if (guarded) return guarded;
    const date = str(season.airDate);
    return date && isIsoDate(date) ? date.slice(0, 4) : "";
  }
  function requestableSeasons(details) {
    const numbers = [];
    for (const season of records(details.seasons)) {
      const number = num(season.seasonNumber);
      if (number !== void 0 && number > 0 && (num(season.episodeCount) ?? 0) > 0) numbers.push(number);
    }
    return numbers;
  }
  function jellyfinSeasonMap(reply) {
    const map = {};
    for (const season of records(record(reply)?.Items)) {
      const number = Number(season.IndexNumber);
      const id = filled(season.Id);
      if (id && Number.isFinite(number) && number > 0) map[number] = { id, name: filled(season.Name) };
    }
    return map;
  }
  function seasonPresence(reply) {
    const presence = {};
    for (const season of list(record(reply)?.Items)) {
      const number = Number(record(season)?.IndexNumber);
      if (Number.isFinite(number) && number >= 0) presence[number] = true;
    }
    return presence;
  }

  // client/src/features/seerr/details/domain/request-more.ts
  function createSeasonQuestion(details) {
    const info = export19(details.mediaInfo) ? details.mediaInfo : null, seasons = requestableSeasons(details);
    const requestable = (presence) => {
      const statuses = seasonStatuses(info, false, presence);
      return seasons.some((number) => export9(statuses.get(number)));
    };
    const complete = (presence) => {
      const statuses = seasonStatuses(info, false, presence);
      return seasons.every((number) => statuses.get(number) === export1.AVAILABLE || statuses.get(number) === export1.PARTIALLY_AVAILABLE);
    };
    const jellyfinMediaId = info?.jellyfinMediaId || null;
    return {
      requestable,
      complete,
      /**
       * The show in Jellyfin when the answer depends on which of its seasons are there, else null. Seerr keeps a season
       * available after it left the library, and the show's id only tells when the whole show went.
       */
      decidedBy: jellyfinMediaId && requestable({}) !== requestable(Object.fromEntries(seasons.map((number) => [number, true]))) ? jellyfinMediaId : null
    };
  }

  // client/src/features/seerr/details/moreinfo/scope.ts
  function createModalScope() {
    const controller = new AbortController();
    const disposers = /* @__PURE__ */ new Set();
    return {
      signal: controller.signal,
      requests: 0,
      onDispose(callback) {
        if (controller.signal.aborted) callback();
        else disposers.add(callback);
      },
      dispose() {
        controller.abort();
        for (const dispose of [...disposers]) dispose();
        disposers.clear();
      }
    };
  }
  function isLive(state2, modal) {
    return modal !== null && state2.currentModal === modal && modal._isClosing !== true;
  }

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // client/src/features/shared/seerr-failure.ts
  function property(value, key) {
    if (typeof value !== "object" || value === null) return void 0;
    const found = Reflect.get(value, key);
    return found;
  }
  function errorStatus(error) {
    const status = property(error, "status");
    return typeof status === "number" ? status : null;
  }

  // client/src/features/shared/last-shown.ts
  function isAway(error) {
    const status = errorStatus(error);
    return status === null || status === 408 || status === 429 || status >= 500;
  }
  var ASK_AGAIN = [5e3, 3e4, 12e4];

  // client/src/features/seerr/details/moreinfo/seasons-entry.ts
  var JE = bridge();
  var internal = moreInfoRegistry(JE);
  var { state } = internal;
  var logPrefix = `${SEERR_LOG} Jellyseerr More Info:`;
  var t = translator(JE);
  var episodeCount = (season) => t("jellyseerr_modal_season_episodes", "{count} Episodes", { count: num(season.episodeCount) ?? 0 });
  async function lookupSeason(tmdbId, seasonNumber, options) {
    try {
      const detail = await JE.jellyseerrAPI?.fetchTvSeasonDetails?.(tmdbId, seasonNumber, options);
      const first = records(record(detail)?.episodes)[0];
      return { seasonNumber, firstEpDate: filled(first?.airDate) ?? "", firstEpYear: idText(first?.jeYear) ?? "", detail };
    } catch {
      return { seasonNumber, firstEpDate: "", firstEpYear: "", detail: void 0 };
    }
  }
  function backfillCard(card, season, details, tmdbSeason, own, episode) {
    const ownName = filled(own?.name);
    if (ownName && ownName !== season.name) {
      season.name = ownName;
      const nameEl = card.querySelector(".season-name");
      if (nameEl) nameEl.textContent = ownName;
    }
    if (!season.posterPath) {
      const candidate = filled(tmdbSeason?.poster_path) ?? filled(own?.posterPath);
      const fallback = isSafeTmdbImagePath(candidate) ? candidate : details.posterPath;
      if (isSafeTmdbImagePath(fallback)) {
        season.posterPath = fallback;
        const posterEl = card.querySelector(".season-poster");
        if (posterEl) {
          const source = tmdbImage("w185", fallback);
          const image = posterEl.querySelector("img") ?? document.createElement("img");
          image.referrerPolicy = "no-referrer";
          if (image.src !== source) image.src = source;
          if (!image.parentNode) {
            image.alt = card.querySelector(".season-name")?.textContent ?? "";
            posterEl.appendChild(image);
          }
        }
      }
    }
    const overview = filled(tmdbSeason?.overview) ?? filled(own?.overview);
    if (!season.overview && overview) {
      season.overview = overview;
      const infoEl = card.querySelector(".season-info");
      if (infoEl && !infoEl.querySelector(".season-overview")) {
        const overviewEl = document.createElement("div");
        overviewEl.className = "season-overview";
        overviewEl.textContent = overview;
        infoEl.appendChild(overviewEl);
      }
    }
    if (!season.airDate) {
      const episodeDate = episode?.firstEpDate && isIsoDate(episode.firstEpDate) ? episode.firstEpDate : "";
      const tmdbDate = filled(tmdbSeason?.air_date) ?? "";
      const best = episodeDate || (isIsoDate(tmdbDate) ? tmdbDate : "");
      const year = best ? calendarYear(best) : idText(season.jeYear) ?? (episode?.firstEpYear || idText(tmdbSeason?.jeYear));
      if (best) season.airDate = best;
      if (year) {
        const metaEl = card.querySelector(".season-meta");
        if (metaEl && !(metaEl.textContent ?? "").includes(String(year))) {
          metaEl.textContent = `${episodeCount(season)} • ${year}`;
        }
      }
    }
  }
  var backfills = 0;
  async function backfillSeasonMetadata(tmdbId, details) {
    const mine = ++backfills;
    try {
      const modal = state.currentModal;
      if (!modal || !isRecord(details) || !Array.isArray(details.seasons)) return;
      const api = JE.jellyseerrAPI;
      const followUp = api?.followUpOptions?.(details);
      const seasons = records(details.seasons);
      const missing = seasons.filter((season) => (num(season.episodeCount) ?? 0) > 0 && (!season.airDate || !season.posterPath || !season.overview));
      if (missing.length === 0) return;
      const tmdbLookup = JE.pluginConfig?.TmdbEnabled && api?.fetchTmdbTvDetails ? api.fetchTmdbTvDetails(tmdbId, followUp).catch(() => null) : Promise.resolve(null);
      const episodeLookups = api?.fetchTvSeasonDetails ? missing.map((season) => lookupSeason(tmdbId, seasonNumberOf(season) ?? 0, followUp)) : [];
      const [tmdbData, episodes] = await Promise.all([tmdbLookup, Promise.all(episodeLookups)]);
      if (mine !== backfills || state.currentModal !== modal || modal._isClosing || String(modal.dataset?.tmdbId) !== String(tmdbId)) return;
      const tmdbSeasons = /* @__PURE__ */ new Map();
      for (const season of records(record(tmdbData)?.seasons)) {
        const number = num(season.season_number);
        if (number !== void 0) tmdbSeasons.set(number, season);
      }
      const episodesBySeason = new Map(episodes.map((result) => [result.seasonNumber, result]));
      for (const season of seasons) {
        const number = seasonNumberOf(season);
        if (number === void 0) continue;
        const card = modal.querySelector(`.season-card[data-season-number="${CSS.escape(String(number))}"]`);
        if (!card) continue;
        const episode = episodesBySeason.get(number);
        backfillCard(card, season, details, tmdbSeasons.get(number), details.jeSpoilerGuard ? record(episode?.detail) : null, episode);
      }
    } catch (error) {
      console.debug(`${logPrefix} Failed to backfill season metadata:`, error);
    }
  }
  var isHiddenSeries = (details) => record(details.mediaInfo)?.jellyfinMediaIdHidden === true;
  function seasonChip(className, itemId, label) {
    if (!itemId) return `<span class="season-link-chip ${className}">${label}</span>`;
    return `<a is="emby-linkbutton" class="season-link-chip ${className}" href="${escapeHtml(detailsHref(itemId))}">${label}</a>`;
  }
  function buildSeasonAvailabilityLinks(season, seasonId = null, seasonId4k = null, hidden = false) {
    const media = JE.seerrStatus?.MEDIA;
    const status = num(season?.status);
    const status4k = num(season?.status4k);
    const available = status === media?.AVAILABLE && !!seasonId || status === media?.PARTIALLY_AVAILABLE || !status && !!seasonId;
    const available4k = status4k === media?.AVAILABLE && !!seasonId4k || status4k === media?.PARTIALLY_AVAILABLE || !status4k && !!seasonId4k;
    const pills = [];
    if (available) pills.push(seasonChip("available", hidden ? null : seasonId, escapeHtml(t("jellyseerr_btn_available", "Available"))));
    if (available4k) pills.push(seasonChip("available-4k", hidden ? null : seasonId4k ?? seasonId, `4K ${escapeHtml(t("jellyseerr_btn_available", "Available"))}`));
    return pills.length ? `<div class="season-links">${pills.join("")}</div>` : "";
  }
  async function fetchJellyfinSeasonMap(seriesId) {
    const client = apiClient();
    const userId = client.getCurrentUserId();
    if (!userId || !seriesId) return {};
    const reply = await client.ajax({
      type: "GET",
      dataType: "json",
      url: client.getUrl("/Items", { userId, ParentId: seriesId, IncludeItemTypes: "Season", Recursive: false, Fields: "ParentIndexNumber,IndexNumber,Name" })
    });
    return jellyfinSeasonMap(reply);
  }
  var seasonMaps = /* @__PURE__ */ new WeakMap();
  var seasonLinkLoads = /* @__PURE__ */ new WeakMap();
  function applySeasonLinks(modal, details, map) {
    modal.querySelectorAll("[data-season-number]").forEach((card) => {
      const number = Number(card.dataset.seasonNumber);
      const mount = card.querySelector("[data-season-links]");
      if (!mount || !Number.isFinite(number)) return;
      const season = seasonStatus(details, number);
      const entry = map[number];
      mount.innerHTML = buildSeasonAvailabilityLinks(season, entry?.id ?? seasonJellyfinId(season), seasonJellyfinId(season, true), isHiddenSeries(details));
      if (entry?.name) {
        const nameEl = card.querySelector(".season-name");
        if (nameEl) nameEl.textContent = entry.name;
      }
    });
  }
  async function enrichSeasonCardsWithJellyfinLinks(details, modal = state.currentModal, options = {}) {
    if (!modal) return;
    const target = modal;
    const previous = seasonLinkLoads.get(target);
    previous?.dispose();
    if (!isRecord(details) || details.mediaType === "movie") return;
    const data = details;
    const rawSeriesId = filled(record(data.mediaInfo)?.jellyfinMediaId);
    if (!rawSeriesId || !target.querySelector("[data-season-number]")) return;
    const seriesId = rawSeriesId;
    const titleId = target.dataset?.tmdbId;
    const expectedId = idText(data.id);
    const sameTitle = () => target.dataset?.tmdbId === titleId && (expectedId === null || titleId === void 0 || titleId === expectedId) && (target.dataset?.mediaType === void 0 || target.dataset.mediaType === "tv");
    if (!isLive(state, target) || !sameTitle()) return;
    const seasons = Array.isArray(data.seasons) ? data.seasons : data;
    if (options.refresh) seasonMaps.delete(seasons);
    const cached = seasonMaps.get(seasons);
    if (cached && cached.seriesId === seriesId) {
      applySeasonLinks(target, data, cached.map);
      return;
    }
    const client = apiClient();
    if (!client.getCurrentUserId() || typeof client.ajax !== "function") return;
    const loadScope = createModalScope();
    seasonLinkLoads.set(target, loadScope);
    if (!previous) target._scope?.onDispose(() => seasonLinkLoads.get(target)?.dispose());
    const sameAccount = identityLease(JE);
    const current = () => isLive(state, target) && !loadScope.signal.aborted && sameAccount() && sameTitle();
    let timer;
    loadScope.onDispose(() => clearTimeout(timer));
    async function load(times) {
      if (!current()) return;
      try {
        const map = await fetchJellyfinSeasonMap(seriesId);
        if (!current()) return;
        seasonMaps.set(seasons, { seriesId, map });
        applySeasonLinks(target, data, map);
      } catch (error) {
        if (!current()) return;
        console.debug(`${logPrefix} Could not load Jellyfin season links:`, error);
        if (times < ASK_AGAIN.length && isAway(error)) {
          timer = window.setTimeout(() => {
            void load(times + 1);
          }, ASK_AGAIN[times]);
        } else if (!isAway(error)) {
          seasonMaps.delete(seasons);
          applySeasonLinks(target, data, {});
        }
      }
    }
    await load(0);
  }
  async function fetchSeasonPresence(seriesId, signal, throwAway = false) {
    const client = apiClient();
    const userId = client.getCurrentUserId();
    if (!userId || !JE.core?.api) return null;
    try {
      return seasonPresence(await JE.core.api.fetch(client.getUrl("/Items", {
        userId,
        ParentId: seriesId,
        IncludeItemTypes: "Season",
        Recursive: false,
        Fields: "IndexNumber"
      }), { skipRetry: true, ...signal && { signal } }));
    } catch (error) {
      if (throwAway && isAway(error)) throw error;
      return null;
    }
  }
  async function checkForUnrequestedSeasons(details, signal, options) {
    if (!isRecord(details) || signal?.aborted) return false;
    let presence = null;
    const ask = async (of) => {
      const question = createSeasonQuestion(of);
      if (question.decidedBy) presence ?? (presence = await fetchSeasonPresence(question.decidedBy, signal, options?.throwOnError));
      return question;
    };
    try {
      let question = await ask(details);
      if (options?.anew && !signal?.aborted && !question.complete(presence)) {
        const now = await options.anew();
        if (!isRecord(now)) return false;
        question = await ask(now);
      }
      return !signal?.aborted && question.requestable(presence);
    } catch (error) {
      if (signal?.aborted) return false;
      if (options?.throwOnError) throw error;
      console.error("[More Info Modal] Error checking unrequested seasons:", error);
      return false;
    }
  }
  function buildSeasonCard(details, season) {
    const number = seasonNumberOf(season) ?? 0;
    const status = seasonStatus(details, number);
    const poster = filled(season.posterPath) ?? (isSafeTmdbImagePath(details.posterPath) ? details.posterPath : null);
    const posterUrl = poster ? tmdbImage("w185", poster) : "";
    const name = seasonDisplayName(season, t("jellyseerr_season_specials"), (value) => t("jellyseerr_season_name", "", { number: value }));
    const year = seasonYear(season);
    return `
                        <div class="season-card" data-season-number="${escapeHtml(String(number))}">
                            <div class="season-poster">
                                ${posterUrl ? `<img referrerpolicy="no-referrer" src="${escapeHtml(posterUrl)}" alt="${escapeHtml(name)}" />` : ""}
                            </div>
                            <div class="season-info">
                                <div class="season-name">${escapeHtml(name)}</div>
                                <div class="season-meta">
                                    ${escapeHtml(episodeCount(season))}
                                    ${year ? ` • ${escapeHtml(year)}` : ""}
                                </div>
                                <div data-season-links>${buildSeasonAvailabilityLinks(status, seasonJellyfinId(status), seasonJellyfinId(status, true), isHiddenSeries(details))}</div>
                                ${season.overview ? `<div class="season-overview">${escapeHtml(str(season.overview))}</div>` : ""}
                            </div>
                        </div>
                    `;
  }
  function buildSeasonsSection(details) {
    if (!isRecord(details)) return "";
    const seasons = records(details.seasons);
    if (!seasons.length) return "";
    return `
        <div class="seasons-section">
            <h3>${escapeHtml(t("panel_settings_ui_rating_tags_scope_seasons", "Seasons"))}</h3>
            <div class="seasons-grid">
                ${seasons.map((season) => buildSeasonCard(details, season)).join("")}
            </div>
        </div>
    `;
  }
  internal.backfillSeasonMetadata = backfillSeasonMetadata;
  internal.getSeasonStatusInfo = seasonStatus;
  internal.getSeasonJellyfinId = seasonJellyfinId;
  internal.buildSeasonAvailabilityLinks = buildSeasonAvailabilityLinks;
  internal.fetchJellyfinSeasonMap = fetchJellyfinSeasonMap;
  internal.enrichSeasonCardsWithJellyfinLinks = enrichSeasonCardsWithJellyfinLinks;
  internal.checkForUnrequestedSeasons = checkForUnrequestedSeasons;
  internal.buildSeasonsSection = buildSeasonsSection;
})();
})();
//# sourceMappingURL=more-info-modal-seasons.js.map
