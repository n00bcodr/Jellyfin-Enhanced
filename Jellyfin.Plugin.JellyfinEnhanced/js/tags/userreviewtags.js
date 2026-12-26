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

  // client/generated-shared/stub/client/src/features/media-tags/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/media-tags/host");
  var export5 = /* @__PURE__ */ sharedExport(shared, "tagRuntimeHost");

  // client/generated-shared/stub/client/src/features/media-tags/pipeline/dto.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/media-tags/pipeline/dto");
  var export52 = /* @__PURE__ */ sharedExport(shared2, "isRecord");
  var export11 = /* @__PURE__ */ sharedExport(shared2, "record");
  var export15 = /* @__PURE__ */ sharedExport(shared2, "tmdbIdOf");

  // client/src/features/media-tags/types/ratings/userreviewtags.ts
  function createUserReviewTags(JE) {
    const logPrefix = "🪼 Jellyfin Enhanced: User Review Tags:";
    const _reviewCache = /* @__PURE__ */ new Map();
    const _reviewCacheAt = /* @__PURE__ */ new Map();
    const _inFlight = /* @__PURE__ */ new Map();
    const _failedUntil = /* @__PURE__ */ new Map();
    const FAILURE_BACKOFF_MS = 60 * 1e3;
    const _staleInMap = /* @__PURE__ */ new Map();
    let _staleAllAt = -1;
    const BATCH_MAX_KEYS = 200;
    const BATCH_WINDOW_MS = 30;
    const TMDB_KEY_RE = /^\d+(:s\d+(:e\d+)?)?$/;
    const _queue = /* @__PURE__ */ new Map();
    let _flushTimer = null;
    const _batchControllers = /* @__PURE__ */ new Set();
    async function flushQueue() {
      if (_flushTimer !== null) {
        clearTimeout(_flushTimer);
        _flushTimer = null;
      }
      if (_queue.size === 0) return;
      const batch = Array.from(_queue.entries());
      _queue.clear();
      const epoch = JE.session ? JE.session.getEpoch() : 0;
      const isCurrent = () => !JE.session || JE.session.isCurrent(epoch);
      const controller = new AbortController();
      _batchControllers.add(controller);
      const requestedAt = performance.now();
      const settle = (cacheKey, entry, value, cacheable) => {
        if (isCurrent()) {
          if (cacheable && value !== void 0) {
            _reviewCache.set(cacheKey, value);
            _reviewCacheAt.set(cacheKey, requestedAt);
            _failedUntil.delete(cacheKey);
          }
          if (_inFlight.get(cacheKey) === entry.promise) _inFlight.delete(cacheKey);
        }
        entry.resolve(isCurrent() ? value : void 0);
      };
      try {
        const keys = batch.map(([cacheKey]) => cacheKey).join(",");
        const data = await JE.core.api.plugin(`/reviews/ratings?keys=${encodeURIComponent(keys)}`, {
          signal: controller.signal,
          priority: "low"
        });
        const ratings = export11(export11(data).ratings);
        for (const [cacheKey, entry] of batch) {
          const hit = export11(Object.prototype.hasOwnProperty.call(ratings, cacheKey) ? ratings[cacheKey] : null);
          const avg = typeof hit.average === "number" && Number.isFinite(hit.average) ? hit.average : null;
          settle(cacheKey, entry, avg, true);
        }
      } catch (e) {
        const aborted = export52(e) && e.name === "AbortError";
        if (!aborted) {
          console.warn(`${logPrefix} rating batch failed; retrying these ratings after ${FAILURE_BACKOFF_MS / 1e3}s.`, e);
          if (isCurrent()) {
            const until = Date.now() + FAILURE_BACKOFF_MS;
            for (const [cacheKey] of batch) _failedUntil.set(cacheKey, until);
          }
        }
        for (const [cacheKey, entry] of batch) settle(cacheKey, entry, aborted ? void 0 : null, false);
      } finally {
        _batchControllers.delete(controller);
      }
    }
    JE.session?.onUserChange("user-review-tags", () => {
      for (const controller of _batchControllers) controller.abort();
      _batchControllers.clear();
      if (_flushTimer !== null) {
        clearTimeout(_flushTimer);
        _flushTimer = null;
      }
      const orphaned = Array.from(_queue.values());
      _queue.clear();
      _reviewCache.clear();
      _reviewCacheAt.clear();
      _inFlight.clear();
      _failedUntil.clear();
      _staleInMap.clear();
      _staleAllAt = -1;
      for (const entry of orphaned) entry.resolve(void 0);
    });
    function hasFreshCached(cacheKey) {
      if (!_reviewCache.has(cacheKey)) return false;
      const pipeline = JE.tagPipeline;
      if (usableRatingMap(cacheKey) && typeof pipeline?.getReviewRatingsRequestedAt === "function" && pipeline.getReviewRatingsRequestedAt() > (_reviewCacheAt.get(cacheKey) ?? 0)) {
        _reviewCache.delete(cacheKey);
        _reviewCacheAt.delete(cacheKey);
        return false;
      }
      return true;
    }
    function usableRatingMap(cacheKey) {
      const pipeline = JE.tagPipeline;
      if (!pipeline || typeof pipeline.peekReviewRatings !== "function") return null;
      const map = pipeline.peekReviewRatings();
      if (!map) return null;
      const requestedAt = pipeline.getReviewRatingsRequestedAt();
      const staleAt = _staleInMap.get(cacheKey);
      if (requestedAt <= _staleAllAt || staleAt !== void 0 && requestedAt <= staleAt) return null;
      return map;
    }
    function peekUserRating(tmdbKey, mediaType) {
      if (!JE.pluginConfig?.ShowUserReviews) return null;
      const cacheKey = `${mediaType}:${tmdbKey}`;
      if (hasFreshCached(cacheKey)) return _reviewCache.get(cacheKey) ?? null;
      if (mediaType !== "movie" && mediaType !== "tv" || !TMDB_KEY_RE.test(tmdbKey)) return null;
      const map = usableRatingMap(cacheKey);
      if (map) return map.get(cacheKey) ?? null;
      return void 0;
    }
    async function fetchUserRating(tmdbKey, mediaType) {
      if (!JE.pluginConfig?.ShowUserReviews) return null;
      const cacheKey = `${mediaType}:${tmdbKey}`;
      if (hasFreshCached(cacheKey)) return _reviewCache.get(cacheKey) ?? null;
      if (_inFlight.has(cacheKey)) return _inFlight.get(cacheKey);
      const failedUntil = _failedUntil.get(cacheKey);
      if (failedUntil !== void 0) {
        if (Date.now() < failedUntil) return null;
        _failedUntil.delete(cacheKey);
      }
      if (mediaType !== "movie" && mediaType !== "tv" || !TMDB_KEY_RE.test(tmdbKey)) {
        _reviewCache.set(cacheKey, null);
        _reviewCacheAt.set(cacheKey, Infinity);
        return null;
      }
      if (typeof JE.tagPipeline?.getReviewRatings === "function") {
        const epoch = JE.session ? JE.session.getEpoch() : 0;
        try {
          await JE.tagPipeline.getReviewRatings();
        } catch {
        }
        if (JE.session && !JE.session.isCurrent(epoch)) return void 0;
        const map = usableRatingMap(cacheKey);
        if (map) return map.get(cacheKey) ?? null;
        if (hasFreshCached(cacheKey)) return _reviewCache.get(cacheKey) ?? null;
        if (_inFlight.has(cacheKey)) return _inFlight.get(cacheKey);
      }
      const entry = { promise: null, resolve: () => {
      } };
      _queue.set(cacheKey, entry);
      const pending = new Promise((resolve) => {
        entry.resolve = resolve;
      });
      entry.promise = pending;
      _inFlight.set(cacheKey, pending);
      if (_queue.size >= BATCH_MAX_KEYS) {
        flushQueue();
      } else if (_flushTimer === null) {
        _flushTimer = setTimeout(flushQueue, BATCH_WINDOW_MS);
      }
      return pending;
    }
    function chipText(rating) {
      if (rating === null) return "—";
      const raw = rating * 2;
      const number = Number.isInteger(raw) ? `${raw}` : `${raw.toFixed(1)}`;
      return JE.core?.mediaLanguage?.formatNumberText?.(number) ?? number;
    }
    function appendUserRatingChip(container, rating) {
      container.querySelector(".je-userreview-tag")?.remove();
      const showDash = JE.pluginConfig?.ShowUserRatingDash !== false;
      if (rating === null && !showDash) return;
      const tag = document.createElement("div");
      tag.className = "rating-tag rating-tag-userreview je-userreview-tag";
      const icon = document.createElement("span");
      icon.className = "je-userreview-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.setAttribute("translate", "no");
      icon.textContent = "person_heart";
      const text = document.createElement("span");
      text.className = "rating-text";
      text.textContent = chipText(rating);
      tag.appendChild(icon);
      tag.appendChild(text);
      container.appendChild(tag);
    }
    function applyChipToGroup(layout, target, rating) {
      const existing = layout.getGroup(target, "rating");
      const chip = existing?.querySelector(".je-userreview-tag");
      if (chip && chip.querySelector(".rating-text")?.textContent === chipText(rating)) return;
      if (rating === null && JE.pluginConfig?.ShowUserRatingDash === false) {
        const stale = existing?.querySelector(".je-userreview-tag");
        if (!existing || !stale) return;
        stale.remove();
        if (existing.childElementCount === 0) layout.removeGroup(target, "rating");
        else layout.commitGroup(target, "rating", existing);
        return;
      }
      let master = existing;
      if (!master) {
        master = document.createElement("div");
        master.className = "rating-overlay-container";
      }
      appendUserRatingChip(master, rating);
      layout.commitGroup(target, "rating", master);
    }
    function applyChip(containerOrEl, rating) {
      if (!containerOrEl.isConnected) return;
      const layout = JE.core?.tagLayout;
      if (layout && !containerOrEl.classList.contains("rating-overlay-container")) {
        applyChipToGroup(layout, containerOrEl, rating);
        return;
      }
      if (rating === null && JE.pluginConfig?.ShowUserRatingDash === false) {
        const stale = containerOrEl.classList.contains("je-userreview-tag") ? containerOrEl : containerOrEl.querySelector(".je-userreview-tag");
        if (!stale) return;
        const staleContainer = stale.closest(".rating-overlay-container");
        const host = staleContainer?.parentElement || null;
        stale.remove();
        if (staleContainer && staleContainer.childElementCount === 0) staleContainer.remove();
        JE.core?.tagRenderer?.scheduleCornerStacking?.(host);
        return;
      }
      let container = containerOrEl;
      if (!container.classList.contains("rating-overlay-container")) {
        container = containerOrEl.querySelector(".rating-overlay-container");
        if (!container) {
          container = document.createElement("div");
          container.className = "rating-overlay-container";
          const pos = JE.core?.tagRenderer?.resolvePosition?.("ratingTagsPosition", "RatingTagsPosition", "bottom-right");
          if (pos) container.dataset.jeCorner = pos.pos;
          containerOrEl.appendChild(container);
        }
      }
      appendUserRatingChip(container, rating);
      JE.core?.tagRenderer?.scheduleCornerStacking?.(container.parentElement);
    }
    const _renderGeneration = /* @__PURE__ */ new WeakMap();
    const _reviewKeyOwner = /* @__PURE__ */ new WeakMap();
    function cardIdentity(el) {
      const holder = el.closest("[data-id]") || el.closest("[data-itemid]");
      const raw = holder?.getAttribute("data-id") || holder?.getAttribute("data-itemid") || "";
      return raw.replace(/-/g, "").toLowerCase();
    }
    function reviewKeyBelongs(el) {
      return _reviewKeyOwner.get(el) === cardIdentity(el);
    }
    function resolveTmdbKey(item, extras) {
      const type = item.Type || "";
      const providers = export11(item.ProviderIds);
      if (type === "Movie") {
        const id = providers.Tmdb || providers.tmdb;
        return id ? { tmdbKey: String(id), mediaType: "movie" } : null;
      }
      if (type === "Series") {
        const id = providers.Tmdb || providers.tmdb;
        return id ? { tmdbKey: String(id), mediaType: "tv" } : null;
      }
      if (type === "Season" || type === "Episode") {
        const seriesTmdbId = export15(extras?.parentSeries) ?? export15({ ProviderIds: item.SeriesProviderIds });
        if (!seriesTmdbId) return null;
        if (type === "Season") {
          if (item.IndexNumber == null) return null;
          return { tmdbKey: `${seriesTmdbId}:s${String(item.IndexNumber)}`, mediaType: "tv" };
        } else {
          if (item.ParentIndexNumber == null || item.IndexNumber == null) return null;
          return { tmdbKey: `${seriesTmdbId}:s${String(item.ParentIndexNumber)}:e${String(item.IndexNumber)}`, mediaType: "tv" };
        }
      }
      return null;
    }
    JE.initializeUserReviewTags = function() {
      if (!JE.pluginConfig?.ShowUserReviews) {
        console.log(`${logPrefix} User reviews disabled, skipping.`);
        return;
      }
      if (!JE.pluginConfig?.ShowUserRatingOnPosters) {
        console.log(`${logPrefix} User rating on posters disabled, skipping.`);
        return;
      }
      if (!JE.currentSettings?.ratingTagsEnabled) {
        console.log(`${logPrefix} Rating tags disabled, skipping.`);
        return;
      }
      const css = `
            .je-userreview-tag { color: #e91e8c !important; }
            .je-userreview-icon {
                font-family: 'JE Material Symbols Rounded';
                font-size: calc(14px * var(--je-tag-scale, 1)) !important;
                font-weight: normal;
                font-style: normal;
                line-height: 1;
                letter-spacing: normal;
                text-transform: none;
                display: inline-block;
                /* The glyph's own width, also before the font is there. */
                width: 1em;
                overflow: hidden;
                white-space: nowrap;
                word-wrap: normal;
                direction: ltr;
                -webkit-font-feature-settings: 'liga';
                font-feature-settings: 'liga';
                -webkit-font-smoothing: antialiased;
                color: #e91e8c !important;
                vertical-align: middle;
            }
            /* The font is there (layout/fonts-refit.ts): nothing to clip. */
            html[data-je-glyphs~="rounded"] .je-tag-host .je-userreview-icon,
            html[data-je-glyphs~="rounded"] .je-tag-caption .je-userreview-icon { overflow: visible; }
        `;
      JE.core.ui.injectCss("je-userreview-tags-css", JE.core.tagLayout?.preserveLegacySizing?.(css) || css);
      if (!_listening && typeof JE.tagPipeline?.onReviewRatingsChanged === "function") {
        _listening = true;
        JE.tagPipeline.onReviewRatingsChanged(refreshChangedChips);
      }
      console.log(`${logPrefix} Initialized.`);
    };
    let _listening = false;
    function refreshChangedChips(changed) {
      if (!JE.pluginConfig?.ShowUserReviews || !JE.pluginConfig?.ShowUserRatingOnPosters || !JE.currentSettings?.ratingTagsEnabled) return;
      let keys = changed;
      if (keys) {
        for (const key of Array.from(_reviewCache.keys())) {
          if (!hasFreshCached(key)) keys.add(key);
        }
        if (keys.size === 0) return;
      }
      const hosts = document.querySelectorAll("[data-je-review-key]");
      for (const host of hosts) {
        const key = host.dataset.jeReviewKey;
        if (key === void 0 || keys && !keys.has(key)) continue;
        if (!reviewKeyBelongs(host)) {
          delete host.dataset.jeReviewKey;
          continue;
        }
        if (typeof JE.isRatingTagExcludedByScope === "function" && JE.isRatingTagExcludedByScope(host, null)) continue;
        const sep = key.indexOf(":");
        const [mediaType, tmdbKey] = [key.slice(0, sep), key.slice(sep + 1)];
        const rating = peekUserRating(tmdbKey, mediaType);
        if (rating !== void 0) applyChip(host, rating);
        else if (!changed) lookUpChip(host, tmdbKey, mediaType, true);
      }
    }
    function lookUpChip(el, tmdbKey, mediaType, drawn = false) {
      const reviewKey = `${mediaType}:${tmdbKey}`;
      const generation = _renderGeneration.get(el);
      fetchUserRating(tmdbKey, mediaType).then((rating) => {
        if (rating === void 0 || drawn && _failedUntil.has(reviewKey)) return;
        if (_renderGeneration.get(el) !== generation || el.dataset.jeReviewKey !== reviewKey || !reviewKeyBelongs(el)) return;
        const current = peekUserRating(tmdbKey, mediaType);
        applyChip(el, current !== void 0 ? current : rating);
      });
    }
    JE.appendUserRatingToContainer = function(containerOrEl, item, extras) {
      if (!JE.pluginConfig?.ShowUserReviews) return;
      if (!JE.pluginConfig?.ShowUserRatingOnPosters) return;
      if (!JE.currentSettings?.ratingTagsEnabled) return;
      _renderGeneration.set(containerOrEl, (_renderGeneration.get(containerOrEl) || 0) + 1);
      const resolved = resolveTmdbKey(item, extras);
      if (!resolved) {
        delete containerOrEl.dataset.jeReviewKey;
        return;
      }
      const { tmdbKey, mediaType } = resolved;
      const reviewKey = `${mediaType}:${tmdbKey}`;
      containerOrEl.dataset.jeReviewKey = reviewKey;
      _reviewKeyOwner.set(containerOrEl, cardIdentity(containerOrEl));
      const known = peekUserRating(tmdbKey, mediaType);
      if (known !== void 0) {
        applyChip(containerOrEl, known);
        return;
      }
      lookUpChip(containerOrEl, tmdbKey, mediaType);
    };
    JE.invalidateUserReviewTagCache = function(tmdbKey, mediaType) {
      const now = performance.now();
      if (!tmdbKey) {
        _reviewCache.clear();
        _reviewCacheAt.clear();
        _failedUntil.clear();
        _staleAllAt = now;
        return;
      }
      for (const type of mediaType ? [mediaType] : ["movie", "tv"]) {
        _reviewCache.delete(`${type}:${tmdbKey}`);
        _reviewCacheAt.delete(`${type}:${tmdbKey}`);
        _failedUntil.delete(`${type}:${tmdbKey}`);
        _staleInMap.set(`${type}:${tmdbKey}`, now);
      }
    };
  }

  // client/src/features/media-tags/types/ratings/userreviewtags-entry.ts
  createUserReviewTags(export5());
})();
})();
//# sourceMappingURL=userreviewtags.js.map
