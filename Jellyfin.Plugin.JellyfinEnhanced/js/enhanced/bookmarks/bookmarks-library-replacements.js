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

  // client/generated-shared/stub/client/src/features/bookmarks/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/bookmarks/host");
  var export1 = /* @__PURE__ */ sharedExport(shared, "bookmarksHost");
  var export8 = /* @__PURE__ */ sharedExport(shared, "readItems");

  // client/src/features/bookmarks/dom.ts
  function required(root, selector) {
    const element = root.querySelector(selector);
    if (!element) throw new Error("Missing bookmark control: " + selector);
    return element;
  }

  // client/generated-shared/stub/client/src/features/bookmarks/lifetime.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/bookmarks/lifetime");
  var export0 = /* @__PURE__ */ sharedExport(shared2, "createLifetime");

  // client/src/features/bookmarks/library-replacements.ts
  var { ctx, getApi } = export1();
  function install(JE) {
    const lifetime = export0(ctx, "library-replacements");
    lifetime.listen(document, "viewshow", lifetime.cancelPending, true);
    const internal = ctx.own.bookmarksLibrary = ctx.own.bookmarksLibrary || {};
    if (!JE?.pluginConfig?.BookmarksEnabled) return;
    const escapeHtml = JE.escapeHtml;
    const logPrefix = "🪼 Jellyfin Enhanced: Bookmarks Library:";
    const PICKABLE_TYPES = "Movie,Series,Episode,Video,MusicVideo";
    const PAGE = 500;
    const isReal = (item) => item.LocationType !== "Virtual";
    async function fetchItems(path, params) {
      const apiClient = getApi();
      const query = new URLSearchParams({ userId: apiClient.getCurrentUserId() || "", ...params }).toString();
      return export8(await JE.core.api.fetch(apiClient.getUrl(`${path}?${query}`)));
    }
    async function queryLibrary(params) {
      const items = [];
      const seen = /* @__PURE__ */ new Set();
      for (let start = 0; ; start += PAGE) {
        const batch = await fetchItems("Items", { Recursive: "true", Fields: "ProviderIds", SortBy: "DateCreated", SortOrder: "Descending", ...params, Limit: String(PAGE), EnableTotalRecordCount: "false", StartIndex: String(start) });
        const unseen = batch.filter((item) => !seen.has(item.Id));
        for (const item of unseen) {
          seen.add(item.Id);
          items.push(item);
        }
        if (batch.length < PAGE || unseen.length === 0) break;
      }
      return items.filter(isReal);
    }
    const getEpisodes = async (seriesId) => (await fetchItems(`Shows/${encodeURIComponent(seriesId)}/Episodes`, { Fields: "ProviderIds" })).filter(isReal);
    async function searchForReplacementItem({ name, tmdbId, tvdbId, mediaType, seasonNumber = null, episodeNumber = null }) {
      if (!tmdbId && !tvdbId) return [];
      const matchesIds = (item) => !!tmdbId && item.ProviderIds?.Tmdb === String(tmdbId) || !!tvdbId && item.ProviderIds?.Tvdb === String(tvdbId);
      const search = async (types2, params = {}) => (await queryLibrary({ IncludeItemTypes: types2, ...params })).filter(matchesIds);
      const isEpisode = mediaType === "tv" && episodeNumber != null;
      const isSameEpisode = (item) => item.ParentIndexNumber === seasonNumber && item.IndexNumber === episodeNumber;
      const types = isEpisode ? "Episode" : mediaType === "tv" ? "Series" : mediaType === "movie" ? "Movie" : PICKABLE_TYPES;
      if (name) {
        const named = (await fetchItems("Items", { Recursive: "true", Fields: "ProviderIds", SearchTerm: name, IncludeItemTypes: types, Limit: "50", EnableTotalRecordCount: "false" })).filter((item) => isReal(item) && matchesIds(item) && (!isEpisode || isSameEpisode(item)));
        if (named.length) return named;
      }
      if (mediaType !== "tv") return search(types);
      const shows = await search("Series");
      if (!isEpisode) return shows;
      const matches = [];
      for (const show of shows) {
        matches.push(...(await getEpisodes(show.Id)).filter(isSameEpisode));
      }
      if (matches.length > 0 || !tvdbId) return matches;
      const position = seasonNumber != null ? { ParentIndexNumber: String(seasonNumber), IndexNumber: String(episodeNumber) } : {};
      return (await search("Episode", position)).filter(isSameEpisode);
    }
    function findAndOfferReplacement(oldGroup) {
      const currentView = lifetime.current();
      const apiClient = getApi();
      if (!apiClient) return;
      const modal = document.createElement("div");
      const isCurrent = () => currentView() && modal.isConnected;
      modal.className = "je-bm-library-modal-overlay";
      modal.innerHTML = `
      <div class="je-bm-library-modal-container je-replacement-modal-container">
        <button class="je-bm-library-modal-close" aria-label="${JE.escapeHtml(JE.t("awards_close"))}">×</button>
        <div class="je-bm-library-modal-content" style="padding: 28px;">
          <div class="je-bookmarks-modal-header">
            <span class="material-icons" aria-hidden="true" style="font-size: 48px; color: #4caf50; flex-shrink: 0;">find_replace</span>
            <div style="flex: 1;">
              <h2 class="je-modal-title">${JE.t("bookmark_find_replacement")}</h2>
              <p class="je-modal-subtitle">${JE.escapeHtml(JE.t("bookmark_migrate_subtitle", { count: oldGroup.bookmarks.length }))}</p>
            </div>
          </div>

          <div class="je-modal-warning-box">
            <div class="je-modal-warning-label">${JE.escapeHtml(JE.t("bookmark_old_item"))}</div>
            <div class="je-modal-item-name">${escapeHtml(oldGroup.details.name || JE.t("requests_unknown"))}</div>
            <div class="je-modal-item-meta">TMDB: ${escapeHtml(oldGroup.details.tmdbId || "–")} • ${escapeHtml(JE.t("bookmark_item_id"))}: ${escapeHtml(oldGroup.details.itemId.substring(0, 16))}...</div>
          </div>

          <form class="je-replacement-search">
            <input type="search" class="je-input" placeholder="${JE.t("bookmark_search_library")}" aria-label="${JE.t("bookmark_search_library")}">
            <button type="submit" class="je-btn-action" title="${JE.t("bookmark_search_library")}">
              <span class="material-icons" aria-hidden="true" style="font-size: 18px;">search</span>
            </button>
          </form>

          <div class="je-replacement-section-title">${JE.escapeHtml(JE.t("bookmark_select_replacement"))}</div>
          <div class="je-replacement-options"></div>
        </div>
        <div class="je-modal-actions-padded">
          <button class="je-modal-btn-cancel-alt je-bookmark-btn-cancel">
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">close</span>
            <span>${JE.escapeHtml(JE.t("remove_confirm_cancel"))}</span>
          </button>
          <button class="je-modal-btn-submit je-bookmark-btn-submit" disabled>
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">swap_horiz</span>
            <span>${JE.t("bookmark_migrate")}</span>
          </button>
        </div>
      </div>
    `;
      document.body.appendChild(modal);
      const options = required(modal, ".je-replacement-options");
      const submitBtn = required(modal, ".je-bookmark-btn-submit");
      const searchInput = required(modal, ".je-replacement-search input");
      searchInput.value = oldGroup.details.name || "";
      let shownItems = [];
      let selectedItem = null;
      let latestRequest = 0;
      function renderOptions(items) {
        shownItems = items ?? [];
        selectedItem = null;
        submitBtn.disabled = true;
        if (!items || items.length === 0) {
          options.innerHTML = `<div class="replacement-option-meta">${JE.t(items ? "bookmark_no_replacement" : "bookmark_search_failed")}</div>`;
          return;
        }
        options.innerHTML = items.map((item, idx) => {
          const posterUrl = apiClient.getImageUrl(item.Id, {
            type: "Primary",
            maxWidth: 120,
            tag: item.ImageTags?.Primary
          });
          const episode = item.Type === "Episode" ? `${item.SeriesName || ""} S${item.ParentIndexNumber ?? "?"}:E${item.IndexNumber ?? "?"}` : "";
          const meta = [episode, item.ProductionYear].filter(Boolean).join(" • ");
          return `
          <button type="button" class="replacement-option" data-item-index="${Number(idx)}">
            ${posterUrl ? `<img src="${escapeHtml(posterUrl)}" alt="">` : '<div class="replacement-option-placeholder"></div>'}
            <div class="replacement-option-info">
              <div class="replacement-option-name">${escapeHtml(item.Name)}</div>
              <div class="replacement-option-meta">${escapeHtml(meta)}</div>
              <div class="replacement-option-meta">${escapeHtml(JE.t("bookmark_item_id"))}: ${escapeHtml(item.Id.substring(0, 16))}...</div>
            </div>
            <span class="material-icons replacement-option-check" aria-hidden="true">${item.Type === "Series" ? "chevron_right" : "check_circle"}</span>
          </button>
        `;
        }).join("");
      }
      async function showResults(load) {
        const request = ++latestRequest;
        renderOptions([]);
        options.textContent = "…";
        let items;
        try {
          items = await load();
        } catch (e) {
          console.error(`${logPrefix} Failed to search the library:`, e);
          items = null;
        }
        if (request === latestRequest && isCurrent()) renderOptions(items);
      }
      void showResults(() => searchForReplacementItem(oldGroup.details));
      const closeDialog = lifetime.modal(modal);
      required(modal, ".je-bm-library-modal-close").addEventListener("click", closeDialog);
      required(modal, ".je-bookmark-btn-cancel").addEventListener("click", closeDialog);
      required(modal, ".je-replacement-search").addEventListener("submit", (e) => {
        e.preventDefault();
        if (!isCurrent()) return;
        const term = searchInput.value.trim();
        if (!term) return;
        void showResults(async () => (await fetchItems("Items", { Recursive: "true", SearchTerm: term, IncludeItemTypes: PICKABLE_TYPES, Limit: "50", EnableTotalRecordCount: "false" })).filter(isReal));
      });
      options.addEventListener("click", (e) => {
        if (!isCurrent()) return;
        const option = e.target instanceof Element ? e.target.closest(".replacement-option") : null;
        if (!option) return;
        const item = shownItems[Number(option.dataset.itemIndex)];
        if (!item) return;
        if (item.Type === "Series") {
          const { seasonNumber, episodeNumber } = oldGroup.details;
          const isSameEpisode = (ep) => ep.ParentIndexNumber === seasonNumber && ep.IndexNumber === episodeNumber;
          void showResults(async () => (await getEpisodes(item.Id)).sort((a, b) => Number(isSameEpisode(b)) - Number(isSameEpisode(a))));
          return;
        }
        selectedItem = item;
        options.querySelectorAll(".replacement-option").forEach((opt) => {
          opt.classList.toggle("selected", opt === option);
          opt.setAttribute("aria-pressed", String(opt === option));
        });
        submitBtn.disabled = false;
      });
      submitBtn.addEventListener("click", () => {
        if (isCurrent() && selectedItem) void migrate(selectedItem);
      });
      async function migrate(item) {
        const { tmdbId = null, tvdbId = null } = oldGroup.details, isEpisode = item.Type === "Episode";
        let name = item.Name || "";
        closeDialog();
        try {
          const synced = await ctx.own.bookmarks.syncBookmarks(oldGroup.bookmarks, {
            itemId: item.Id,
            tmdbId,
            tvdbId,
            name,
            mediaType: item.Type === "Movie" ? "movie" : isEpisode ? "tv" : (item.Type || "").toLowerCase(),
            seasonNumber: isEpisode ? item.ParentIndexNumber ?? null : null,
            episodeNumber: isEpisode ? item.IndexNumber ?? null : null
          }, 0, {
            replaceOriginals: true,
            failure: "bookmark_migration_failed",
            // The same item fields a new bookmark on that file would get.
            async complete() {
              const details = await ctx.own.bookmarks.itemDetails(item.Id);
              if (!details) throw new Error("Could not load the selected item");
              name = details.name || "";
              return { ...details, tmdbId: details.tmdbId || tmdbId, tvdbId: details.tvdbId || tvdbId };
            }
          });
          if (currentView()) JE.toast(JE.t("bookmark_migrated").replace("{count}", String(synced.length)).replace("{name}", () => escapeHtml(name || JE.t("requests_unknown"))), 4e3);
        } catch (e) {
          console.error("Migration failed:", e);
        }
      }
    }
    Object.assign(internal, { findAndOfferReplacement });
  }
  install(ctx.core);
})();
})();
//# sourceMappingURL=bookmarks-library-replacements.js.map
