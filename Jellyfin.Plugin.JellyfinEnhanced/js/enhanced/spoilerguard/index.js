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

  // client/src/features/spoiler-guard/index.ts
  var { JE: JE2, internal: internal2, ctx } = export0();
  var logPrefix = "🪼 Jellyfin Enhanced [SpoilerGuard]:";
  var init = liveFeature(JE2, {
    name: "spoiler-guard",
    first: true,
    documents: ["spoilerGuard"],
    answers: true,
    config: [
      "SpoilerBlurEnabled",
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
      internal2.setIdentityCookie();
      internal2.injectStyles();
      undo(() => {
        document.getElementById("je-spoiler-guard-styles")?.remove();
        document.querySelectorAll(".je-spoiler-blur-btn, .je-spoiler-pending-btn").forEach((button) => {
          button.remove();
        });
      });
      undo(internal2.endState);
      try {
        undo(internal2.installWatchedRefresh());
      } catch (e) {
        console.warn(`${logPrefix} watched-state integration failed:`, e);
      }
      const read = internal2.startState(open);
      if (open) void read.then(internal2.showOnOpenPage);
      return (change) => {
        if (change.user) internal2.installWatchedRefresh();
        const listed = change.documents.has("spoilerGuard") || change.user;
        if (listed) internal2.takeState(change.stored.spoilerGuard);
        if (change.config.size || change.answers && !listed) internal2.rulesChanged();
      };
    }
  });
  ctx.own.spoilerBlur = {
    init,
    addSpoilerBlurButton: internal2.addSpoilerBlurButton,
    isEnabledFor: internal2.isEnabledFor,
    isMovieEnabledFor: internal2.isMovieEnabledFor,
    isMovieInScope: internal2.isMovieInScope,
    isCollectionEnabledFor: internal2.isCollectionEnabledFor,
    enableForSeries: internal2.enableForSeries,
    disableForSeries: internal2.disableForSeries,
    enableForMovie: internal2.enableForMovie,
    disableForMovie: internal2.disableForMovie,
    enableForCollection: internal2.enableForCollection,
    disableForCollection: internal2.disableForCollection,
    isTmdbEnabled: internal2.isTmdbEnabled,
    enableForTmdb: internal2.enableForTmdb,
    disableForTmdb: internal2.disableForTmdb,
    hasAnyState: internal2.hasAnyState,
    whenLoaded: internal2.whenLoaded,
    isLoadOk: internal2.isLoadOk,
    isLoaded: internal2.isLoaded,
    confirmDisableSpoiler: internal2.confirmDisableSpoiler,
    getUserPrefs: internal2.getUserPrefs,
    setUserPrefs: internal2.setUserPrefs,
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
