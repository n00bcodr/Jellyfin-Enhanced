(() => {
"use strict";
(() => {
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
  var export0 = /* @__PURE__ */ sharedExport(shared, "api");
  var export1 = /* @__PURE__ */ sharedExport(shared, "bridge");
  var export3 = /* @__PURE__ */ sharedExport(shared, "currentUserId");
  var export5 = /* @__PURE__ */ sharedExport(shared, "detailsContext");

  // client/generated-shared/stub/client/src/features/details-providers/page.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/details-providers/page");
  var export2 = /* @__PURE__ */ sharedExport(shared2, "lookupDetailsItem");
  var export52 = /* @__PURE__ */ sharedExport(shared2, "sessionLease");

  // client/generated-shared/stub/client/src/features/details-providers/wire.ts
  var shared3 = /* @__PURE__ */ sharedModule("features/details-providers/wire");
  var export53 = /* @__PURE__ */ sharedExport(shared3, "field");
  var export6 = /* @__PURE__ */ sharedExport(shared3, "int");
  var export8 = /* @__PURE__ */ sharedExport(shared3, "list");
  var export9 = /* @__PURE__ */ sharedExport(shared3, "num");
  var export11 = /* @__PURE__ */ sharedExport(shared3, "str");

  // client/src/features/details-providers/series-ids.ts
  async function lookupSeriesIds(helpers, itemId, seriesId, userId) {
    const Tmdb = export11(await export5(export1("Details page")).own.features?.knownAhead?.(itemId, "seriesTmdb"));
    return Tmdb ? { ProviderIds: { Tmdb } } : export2(helpers, seriesId, true, userId);
  }

  // client/generated-shared/stub/client/src/features/details-providers/links.ts
  var shared4 = /* @__PURE__ */ sharedModule("features/details-providers/links");
  var export22 = /* @__PURE__ */ sharedExport(shared4, "pathSegment");

  // client/src/features/shared/host.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize first");
    return host.JellyfinEnhanced;
  }

  // client/src/features/shared/date-locale.ts
  var dateLocale = () => bridge().core?.mediaLanguage?.dateLocale?.();
  var shortDate = (date) => date.toLocaleDateString(dateLocale(), { day: "numeric", month: "short", year: "numeric" });

  // client/src/features/details-providers/release-domain.ts
  function todayIso(now) {
    const pad = (value) => String(value).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }
  function formatReleaseDate(dateStr) {
    const parts = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(String(dateStr));
    let d;
    if (parts) {
      const year = Number(parts[1]), month = Number(parts[2]) - 1, day = Number(parts[3]);
      d = new Date(year, month, day);
      if (d.getFullYear() !== year || d.getMonth() !== month || d.getDate() !== day) return dateStr;
    } else {
      d = new Date(dateStr);
    }
    if (isNaN(d.getTime())) return dateStr;
    return shortDate(d);
  }
  var MOVIE_RELEASE_BUCKETS = [
    { types: [1, 2, 3], icon: "local_movies", titleKey: "calendar_cinema_release", type: "cinema" },
    { types: [4], icon: "ondemand_video", titleKey: "calendar_digital_release", type: "digital" },
    { types: [5], icon: "album", titleKey: "calendar_physical_release", type: "physical" }
  ];
  function decodeCountries(value) {
    return export8(export53(value, "results")).map((entry) => ({
      iso: export11(export53(entry, "iso_3166_1")),
      dates: export8(export53(entry, "release_dates")).flatMap((date) => {
        const type = export6(export53(date, "type")), releaseDate = export11(export53(date, "release_date"));
        return type !== void 0 && releaseDate ? [{ type, release_date: releaseDate }] : [];
      })
    }));
  }
  function earliestOfBucket(dates, bucket) {
    const matches = dates.filter((date) => bucket.types.includes(date.type) && date.release_date);
    if (matches.length === 0) return null;
    return matches.reduce((a, b) => a.release_date < b.release_date ? a : b);
  }
  function movieReleaseInfo(data, configuredRegion) {
    const results = decodeCountries(data);
    if (results.length === 0) return [];
    const region = (configuredRegion || "US").toUpperCase();
    const preferredOrder = [region, "US"].filter((iso, i, arr) => iso && arr.indexOf(iso) === i);
    const infos = [];
    for (const bucket of MOVIE_RELEASE_BUCKETS) {
      let earliest = null;
      for (const iso of preferredOrder) {
        const entry = results.find((result) => result.iso === iso);
        earliest = entry ? earliestOfBucket(entry.dates, bucket) : null;
        if (earliest) break;
      }
      if (!earliest) {
        for (const entry of results) {
          earliest = earliestOfBucket(entry.dates, bucket);
          if (earliest) break;
        }
      }
      if (earliest) infos.push({ date: earliest.release_date, icon: bucket.icon, titleKey: bucket.titleKey, type: bucket.type });
    }
    return infos;
  }
  function episodeInfo(date) {
    return { date, icon: "tv_guide", titleKey: "calendar_episode", type: "episode" };
  }
  function seriesReleaseInfo(data) {
    const date = export11(export53(export53(data, "next_episode_to_air"), "air_date")) || export11(export53(export53(data, "last_episode_to_air"), "air_date"));
    return date ? [episodeInfo(date)] : [];
  }
  function seasonReleaseInfo(data, today) {
    const episodes = export53(data, "episodes");
    if (!Array.isArray(episodes) || episodes.length === 0) return [];
    const withDates = episodes.map((episode) => export11(export53(episode, "air_date"))).filter((date2) => !!date2);
    if (withDates.length === 0) return [];
    const upcoming = withDates.find((date2) => date2 >= today);
    const date = upcoming ?? withDates[withDates.length - 1];
    return date ? [episodeInfo(date)] : [];
  }
  function episodeReleaseInfo(data) {
    const date = export11(export53(data, "air_date"));
    return date ? [episodeInfo(date)] : [];
  }
  function premiereDate(value) {
    const premiere = typeof value === "string" ? value.slice(0, 10) : "";
    return /^\d{4}-\d{2}-\d{2}$/.test(premiere) ? premiere : null;
  }

  // client/src/features/details-providers/release-dates.ts
  var JE = export1("Release dates");
  var ctx = export5(JE);
  var _a;
  var internal = (_a = ctx.own).features ?? (_a.features = {});
  var RELEASEDATE_CACHE_TTL = 60 * 60 * 1e3;
  var RELEASEDATE_GUARDED_CACHE_TTL = 30 * 1e3;
  var cacheTtl = () => ctx.peer("spoilerBlur")?.hasAnyState?.() ? RELEASEDATE_GUARDED_CACHE_TTL : RELEASEDATE_CACHE_TTL;
  var releaseDateCache = /* @__PURE__ */ new Map();
  var guardRevision = 0;
  var releaseOwner = null;
  function resetReleaseOwner() {
    guardRevision++;
    releaseOwner = null;
    releaseDateCache.clear();
    document.querySelectorAll(".mediaInfoItem-releaseDate").forEach((chip) => chip.remove());
  }
  function currentReleaseOwner() {
    if (!releaseOwner || !releaseOwner()) {
      resetReleaseOwner();
      releaseOwner = export52(JE.session);
    }
    return releaseOwner;
  }
  function forgetReleaseDates() {
    guardRevision++;
    releaseDateCache.clear();
    document.querySelectorAll(".mediaInfoItem-releaseDate").forEach((chip) => chip.remove());
  }
  window.addEventListener("je:spoiler-state-changed", forgetReleaseDates);
  var watchedRevision = 0;
  JE.core.lifecycle?.register("release-dates").addListener(window, "je:spoiler-watched-changed", () => {
    watchedRevision++;
    releaseDateCache.clear();
  });
  var regionListener = null;
  function listenForRegionChange() {
    regionListener?.abort();
    regionListener = new AbortController();
    window.addEventListener("je:elsewhere-region-changed", refreshReleaseDates, { signal: regionListener.signal });
  }
  listenForRegionChange();
  JE.session?.onUserChange("release-dates", () => {
    resetReleaseOwner();
    listenForRegionChange();
  });
  var countryCode = (value) => {
    const code = String(value ?? "").trim().toUpperCase();
    return /^[A-Z]{2}$/.test(code) ? code : "";
  };
  async function releaseRegion() {
    const config = JE.pluginConfig;
    const seerr = config?.ElsewhereUseSeerrRegion && config.JellyseerrEnabled ? await export5(JE).peer("jellyseerrAPI")?.getStreamingRegion?.() : null;
    const picked = JE.userConfig?.elsewhere;
    return countryCode(seerr) || countryCode(picked?.Region) || countryCode(config?.DEFAULT_REGION) || "US";
  }
  var TmdbFailure = class extends Error {
  };
  function tmdbGet(path) {
    return JE.core.api.fetch(export0().getUrl(`/JellyfinEnhanced/tmdb${path}`), { skipRetry: true }).catch((error) => {
      if (export9(export53(error, "status")) === 404) return null;
      console.error(`🪼 Jellyfin Enhanced: Release Date: TMDB request failed for ${path}`, error);
      throw new TmdbFailure(String(error));
    });
  }
  async function resolveReleaseInfo(itemId, item, userId) {
    const mediaType = item?.Type;
    if (!item) return [];
    if (mediaType === "Movie") {
      const tmdbId = item.ProviderIds.Tmdb;
      return tmdbId ? movieReleaseInfo(await tmdbGet(`/movie/${export22(tmdbId)}/release_dates`), await releaseRegion()) : [];
    }
    if (mediaType === "Series") {
      const tmdbId = item.ProviderIds.Tmdb;
      return tmdbId ? seriesReleaseInfo(await tmdbGet(`/tv/${export22(tmdbId)}`)) : [];
    }
    if (mediaType === "Season" || mediaType === "Episode") {
      const seriesTmdbId = item.SeriesId ? (await lookupSeriesIds(JE.helpers, itemId, item.SeriesId, userId))?.ProviderIds.Tmdb : void 0;
      if (!seriesTmdbId) return [];
      const show = export22(seriesTmdbId);
      if (mediaType === "Season") {
        return item.IndexNumber != null ? seasonReleaseInfo(await tmdbGet(`/tv/${show}/season/${item.IndexNumber}`), todayIso(/* @__PURE__ */ new Date())) : [];
      }
      const premiere = premiereDate(item.PremiereDate);
      if (premiere) return [episodeInfo(premiere)];
      return item.ParentIndexNumber != null && item.IndexNumber != null ? episodeReleaseInfo(await tmdbGet(`/tv/${show}/season/${item.ParentIndexNumber}/episode/${item.IndexNumber}`)) : [];
    }
    return [];
  }
  var RETRY_AFTER_FAILURE = 60 * 1e3;
  var failedLookups = /* @__PURE__ */ new WeakMap();
  async function displayReleaseDate(itemId, container) {
    const owner = currentReleaseOwner();
    const existing = container.querySelectorAll(".mediaInfoItem-releaseDate");
    if (existing.length > 0) {
      const first = existing[0], failedAt = first && failedLookups.get(first);
      if (first?.dataset.itemId === itemId && (failedAt === void 0 || Date.now() - failedAt < RETRY_AFTER_FAILURE)) return;
      existing.forEach((element) => element.remove());
    }
    const now = Date.now();
    const cached = releaseDateCache.get(itemId);
    if (cached && now - cached.ts < cacheTtl()) {
      container.append(...releaseDateChips(itemId, cached.infos));
      return;
    }
    const placeholder = document.createElement("div");
    placeholder.className = "mediaInfoItem mediaInfoItem-releaseDate";
    placeholder.dataset.itemId = itemId;
    placeholder.style.display = "none";
    container.appendChild(placeholder);
    const performFetch = async () => {
      const revision = guardRevision, watchedThen = watchedRevision, room = [placeholder];
      let painted = false;
      try {
        const userId = export3();
        const item = await export2(JE.helpers, itemId, true, userId);
        placeholder.style.cssText = "visibility: hidden; min-width: 7em;";
        placeholder.textContent = " ";
        if (item?.Type === "Movie") {
          const second = placeholder.cloneNode(true);
          placeholder.after(second);
          room.push(second);
        }
        requestAnimationFrame(() => {
          painted = true;
        });
        const infos = await resolveReleaseInfo(itemId, item, userId);
        if (!owner() || revision !== guardRevision) {
          room.forEach((chip) => {
            chip.remove();
          });
          return;
        }
        if (watchedThen === watchedRevision) releaseDateCache.set(itemId, { infos, ts: now });
        if (!placeholder.isConnected) return;
        fillReleaseDateChips(room, infos);
        if (!painted) room.slice(infos.length).forEach((chip) => {
          chip.remove();
        });
      } catch (error) {
        if (!owner() || revision !== guardRevision) {
          room.forEach((chip) => {
            chip.remove();
          });
          return;
        }
        if (!painted) room.forEach((chip) => {
          chip.style.display = "none";
        });
        failedLookups.set(placeholder, Date.now());
        if (!(error instanceof TmdbFailure)) console.error(`🪼 Jellyfin Enhanced: Release Date: Error fetching release info for ${itemId}:`, error);
      }
    };
    void performFetch();
  }
  var releaseDateIconFontInjected = false;
  function ensureReleaseDateIconFont() {
    if (releaseDateIconFontInjected) return;
    const addCSS = JE.helpers?.addCSS;
    if (!addCSS) throw new Error("Jellyfin Enhanced helpers unavailable");
    releaseDateIconFontInjected = true;
    addCSS("je-release-date-symbols", `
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
  function fillReleaseDateChip(chip, info) {
    ensureReleaseDateIconFont();
    chip.classList.add(`je-release-date-${info.type}`);
    chip.title = JE.t(info.titleKey);
    chip.style.cssText = "display: inline-flex; align-items: center; gap: 0.3em; white-space: nowrap;";
    const icon = document.createElement("span");
    icon.className = "je-release-date-icon";
    icon.style.fontSize = "inherit";
    icon.textContent = info.icon;
    const date = document.createElement("span");
    date.textContent = formatReleaseDate(info.date);
    chip.replaceChildren(icon, date);
  }
  function fillReleaseDateChips(room, infos) {
    let last = room[0];
    infos.forEach((info, index) => {
      const chip = room[index] ?? last?.cloneNode();
      fillReleaseDateChip(chip, info);
      if (!chip.parentNode) last?.after(chip);
      last = chip;
    });
  }
  function releaseDateChips(itemId, infos) {
    return infos.map((info) => {
      const chip = document.createElement("div");
      chip.className = "mediaInfoItem mediaInfoItem-releaseDate";
      chip.dataset.itemId = itemId;
      fillReleaseDateChip(chip, info);
      return chip;
    });
  }
  function refreshReleaseDates() {
    guardRevision++;
    releaseDateCache.clear();
    const first = document.querySelector("#itemDetailPage:not(.hide) .mediaInfoItem-releaseDate");
    const row = first?.parentElement, itemId = first?.dataset.itemId;
    const shown = () => [...row?.querySelectorAll(".mediaInfoItem-releaseDate") ?? []].filter((chip) => chip.dataset.itemId === itemId);
    document.querySelectorAll(".mediaInfoItem-releaseDate").forEach((chip) => {
      if (!row?.contains(chip)) chip.remove();
    });
    if (!itemId) return;
    const owner = currentReleaseOwner(), revision = guardRevision, userId = export3(), now = Date.now();
    const show = (infos) => {
      const before = shown();
      if (!owner() || revision !== guardRevision || !before.length) return;
      before[0]?.before(...releaseDateChips(itemId, infos));
      before.forEach((chip) => {
        chip.remove();
      });
    };
    void export2(JE.helpers, itemId, true, userId).then((item) => resolveReleaseInfo(itemId, item, userId)).then((infos) => {
      if (owner() && revision === guardRevision) releaseDateCache.set(itemId, { infos, ts: now });
      show(infos);
    }, () => {
      show([]);
    });
  }
  internal.displayReleaseDate = displayReleaseDate;
  internal.refreshReleaseDates = refreshReleaseDates;
})();
})();
//# sourceMappingURL=features-release-dates.js.map
