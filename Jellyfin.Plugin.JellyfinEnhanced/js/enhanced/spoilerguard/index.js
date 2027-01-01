(() => {
"use strict";
(() => {
  // client/src/features/shared/live-feature.ts
  function liveFeature(JE3, feature) {
    let started = false;
    return JE3.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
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

  // client/generated-shared/stub/client/src/features/spoiler-guard/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/spoiler-guard/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "spoilerHost");

  // client/src/features/shared/details-drawn.ts
  function visibleDetailPage() {
    return document.querySelector("#itemDetailPage:not(.hide)");
  }

  // client/src/features/spoiler-guard/ids-logic.ts
  var MADE_FOR_GUARD = "sb-";

  // client/src/features/spoiler-guard/page-follow.ts
  var { JE, internal } = export0();
  var pageItem = () => /details/i.test(window.location.hash) ? internal.normalizeId(new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("id")) : "";
  async function readItem(page, id) {
    const item = await JE.helpers?.getItemCached?.(id).catch(() => null);
    return item && visibleDetailPage() === page && pageItem() === id ? item : null;
  }
  internal.followOnPage = function(titles, rules) {
    const guarded = (id2) => internal.isEnabledFor(id2) || internal.isMovieEnabledFor(id2) || internal.isCollectionEnabledFor(id2);
    const concerned = (id2) => ["s:", "m:", "c:"].some((kind) => titles.has(kind + id2)) || rules && guarded(id2);
    const page = visibleDetailPage(), id = pageItem();
    const redraw = () => {
      JE.live?.redrawDetails();
    };
    if (page && id && concerned(id)) redraw();
    else if (page && id) {
      void readItem(page, id).then(async (item) => {
        if (!item) return;
        const collections = [...titles].some((title) => title.startsWith("c:"));
        if (concerned(internal.normalizeId(item.SeriesId)) || item.Type === "Movie" && collections) {
          redraw();
          return;
        }
        if (item.Type === "Movie" && rules && await internal.isMovieInScope(id).catch(() => false) && visibleDetailPage() === page) redraw();
      });
    }
    internal.refreshSpoilerableImages((image, tag) => concerned(image) || !tag || rules && tag.startsWith(MADE_FOR_GUARD), (image) => !rules && !guarded(image));
  };
  internal.showOnOpenPage = function() {
    internal.followOnPage(/* @__PURE__ */ new Set(), true);
    const page = visibleDetailPage(), id = pageItem();
    if (!page || !id) return;
    void readItem(page, id).then((item) => {
      if (item?.Type !== "Series" && item?.Type !== "Movie" && item?.Type !== "BoxSet") return;
      internal.addSpoilerBlurButton(id, page, item.Type, (item.MediaSources ?? []).flatMap((source) => typeof source.Id === "string" ? source.Id : []));
    });
  };

  // client/src/features/spoiler-guard/seek-previews.ts
  var { internal: internal2, host } = export0();
  var sheet = /\bVideos\/[^/?]+\/Trickplay\//i;
  var marked = /* @__PURE__ */ new WeakSet();
  internal2.markSeekPreviews = function() {
    const client = host.ApiClient, address = client?.getUrl;
    if (!client || !address || marked.has(client)) return;
    marked.add(client);
    client.getUrl = function(name, params, ...rest) {
      const list = sheet.test(name) ? internal2.listName() : "";
      return address.call(this, name, list ? { ...params, jeGuarded: list } : params, ...rest);
    };
  };

  // client/src/features/spoiler-guard/index.ts
  var { JE: JE2, internal: internal3, ctx } = export0();
  var logPrefix = "🪼 Jellyfin Enhanced [SpoilerGuard]:";
  var init = liveFeature(JE2, {
    name: "spoiler-guard",
    first: true,
    documents: ["spoilerGuard"],
    answers: true,
    config: [
      "SpoilerBlurEnabled",
      "SpoilerAutoEnableOnFirstPlay",
      "SpoilerBlurMode",
      "SpoilerBlurIntensity",
      "SpoilerBlurArtwork",
      "SpoilerBlurTrickplay",
      "SpoilerKeep*",
      "SpoilerStrip*",
      "SpoilerReplaceTitle",
      "SpoilerOverviewPlaceholder",
      "SpoilerAdvancedMode",
      "SpoilerCurrentSeason*",
      "SpoilerNextEpisode*"
    ],
    enabled: () => JE2.pluginConfig?.SpoilerBlurEnabled === true,
    start(undo) {
      const open = JE2.initialized === true;
      internal3.setIdentityCookie();
      internal3.injectStyles();
      undo(() => {
        document.getElementById("je-spoiler-guard-styles")?.remove();
        document.querySelectorAll(".je-spoiler-blur-btn, .je-spoiler-pending-btn").forEach((button) => {
          button.remove();
        });
      });
      undo(internal3.endState);
      try {
        undo(internal3.installWatchedRefresh());
      } catch (e) {
        console.warn(`${logPrefix} watched-state integration failed:`, e);
      }
      internal3.markSeekPreviews();
      const read = internal3.startState(open);
      let paused = false;
      void read.then(() => {
        paused = internal3.getUserPrefs().Enabled === false;
        if (open) internal3.showOnOpenPage();
      });
      internal3.syncPause = () => {
        const off = internal3.getUserPrefs().Enabled === false;
        if (off === paused) return;
        paused = off;
        if (off) document.querySelectorAll(".je-spoiler-blur-btn, .je-spoiler-pending-btn").forEach((button) => button.remove());
        else internal3.showOnOpenPage();
      };
      return (change) => {
        if (change.user) {
          internal3.installWatchedRefresh();
          internal3.markSeekPreviews();
        }
        const listed = change.documents.has("spoilerGuard") || change.user;
        if (listed) internal3.takeState(change.stored.spoilerGuard);
        internal3.syncPause?.();
        if (change.config.has("SpoilerAutoEnableOnFirstPlay")) internal3.paintPrefs?.();
        if (change.config.size || change.answers && !listed) internal3.rulesChanged();
      };
    }
  });
  ctx.own.spoilerBlur = {
    init,
    addSpoilerBlurButton: internal3.addSpoilerBlurButton,
    isEnabledFor: internal3.isEnabledFor,
    isMovieEnabledFor: internal3.isMovieEnabledFor,
    isMovieInScope: internal3.isMovieInScope,
    isMovieWatched: internal3.isMovieWatched,
    isCollectionEnabledFor: internal3.isCollectionEnabledFor,
    enableForSeries: internal3.enableForSeries,
    disableForSeries: internal3.disableForSeries,
    enableForMovie: internal3.enableForMovie,
    disableForMovie: internal3.disableForMovie,
    enableForCollection: internal3.enableForCollection,
    disableForCollection: internal3.disableForCollection,
    isTmdbEnabled: internal3.isTmdbEnabled,
    enableForTmdb: internal3.enableForTmdb,
    disableForTmdb: internal3.disableForTmdb,
    hasAnyState: internal3.hasAnyState,
    whenLoaded: internal3.whenLoaded,
    isLoadOk: internal3.isLoadOk,
    isLoaded: internal3.isLoaded,
    confirmDisableSpoiler: internal3.confirmDisableSpoiler,
    getUserPrefs: internal3.getUserPrefs,
    setUserPrefs: internal3.setUserPrefs,
    // For seerr's more-info modal and the settings panel (step C4). Read from the registry on each access, as
    // their `JE.internals.spoilerGuard?.<member>` reads did.
    get appendSeerrToggle() {
      return ctx.own.spoilerGuard?.appendSeerrToggle;
    },
    get buildSettingsHtml() {
      return ctx.own.spoilerGuard?.buildSettingsHtml;
    },
    get wireSettings() {
      return ctx.own.spoilerGuard?.wireSettings;
    }
  };
  init();
})();
})();
//# sourceMappingURL=index.js.map
