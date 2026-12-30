(() => {
"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };

  // client/src/host/context.ts
  function publishSharedModules(modules) {
    const JE2 = window.JellyfinEnhanced;
    if (!JE2) return;
    const core = JE2.core ?? (JE2.core = {});
    let registry = core.sharedModules;
    if (!registry) {
      registry = /* @__PURE__ */ Object.create(null);
      Object.defineProperty(core, "sharedModules", { value: registry, configurable: true, writable: true, enumerable: false });
    }
    for (const [id, namespace] of Object.entries(modules)) registry[id] ?? (registry[id] = namespace);
  }
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/src/features/shared/details-drawn.ts
  var details_drawn_exports = {};
  __export(details_drawn_exports, {
    asRoom: () => asRoom,
    holdPlace: () => holdPlace,
    isDrawn: () => isDrawn,
    onDetailsDrawn: () => onDetailsDrawn,
    onDetailsRedrawn: () => onDetailsRedrawn,
    visibleDetailPage: () => visibleDetailPage,
    whenDrawn: () => whenDrawn
  });

  // client/src/features/shared/host.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize first");
    return host.JellyfinEnhanced;
  }

  // client/src/features/shared/details-drawn.ts
  function visibleDetailPage() {
    return document.querySelector("#itemDetailPage:not(.hide)");
  }
  function isDrawn(page) {
    const title = page.querySelector(".nameContainer");
    return !title || title.childElementCount > 0;
  }
  function whenDrawn(page) {
    const title = page.querySelector(".nameContainer");
    if (!title || isDrawn(page)) return Promise.resolve();
    return new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        if (!isDrawn(page)) return;
        observer.disconnect();
        resolve();
      });
      observer.observe(title, { childList: true });
    });
  }
  function onDetailsDrawn(helpers, place, enabled = () => true, ended = () => {
  }) {
    let unregister;
    const stop = () => unregister?.();
    const shown = async (opening = true) => {
      if (!enabled()) {
        stop();
        ended();
        return;
      }
      const page = visibleDetailPage();
      if (!page) return;
      await whenDrawn(page);
      if (visibleDetailPage() === page) place(page, opening);
    };
    let late = bridge().initialized === true;
    unregister = helpers.onViewPage(() => {
      void shown(!late);
    }, { pages: null, fetchItem: false, immediate: true });
    late = false;
    return stop;
  }
  function onDetailsRedrawn(helpers, name, redrawn) {
    let listening = null;
    const follow = () => {
      if (/^#!?\/?details(?:[/?]|$)/i.test(window.location.hash) === !!listening) return;
      if (listening) {
        listening();
        listening = null;
        return;
      }
      const subscription = helpers.onBodyMutation?.(name, redrawn, { outsideCards: true });
      listening = () => {
        subscription?.unsubscribe();
      };
    };
    const unfollow = helpers.onNavigate?.(follow);
    follow();
    return () => {
      unfollow?.();
      listening?.();
      listening = null;
    };
  }
  function unpressable(part) {
    for (const stop of [part, ...part.querySelectorAll("a, button, input, select, .focusable")]) {
      stop.removeAttribute("href");
      stop.classList.remove("focusable");
      stop.tabIndex = -1;
    }
    return part;
  }
  function asRoom(part) {
    part.style.visibility = "hidden";
    return unpressable(part);
  }
  function holdPlace(page, selector, build, insert, opening = true, seen = false) {
    const nothing = (part) => {
      if (part.style.visibility !== "hidden" || part.dataset.unpainted) part.remove();
    };
    const shown = page.querySelector(selector);
    if (shown) return () => {
      nothing(shown);
    };
    if (!opening) return () => {
    };
    const place = seen ? unpressable(build()) : asRoom(build());
    place.toggleAttribute("inert", seen);
    place.dataset.unpainted = "true";
    insert(place);
    requestAnimationFrame(() => {
      delete place.dataset.unpainted;
    });
    return () => {
      nothing(place);
    };
  }

  // client/generated-shared/publish/js/enhanced/itemdetails/features-details-page.js.ts
  publishSharedModules({ "features/shared/details-drawn": details_drawn_exports });

  // client/generated-shared/stub/client/src/features/details-providers/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/details-providers/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "api");
  var export1 = /* @__PURE__ */ sharedExport(shared, "bridge");
  var export3 = /* @__PURE__ */ sharedExport(shared, "currentUserId");
  var export5 = /* @__PURE__ */ sharedExport(shared, "detailsContext");

  // client/generated-shared/stub/client/src/features/details-providers/page.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/details-providers/page");
  var export02 = /* @__PURE__ */ sharedExport(shared2, "detailsLease");
  var export12 = /* @__PURE__ */ sharedExport(shared2, "hashItemId");
  var export2 = /* @__PURE__ */ sharedExport(shared2, "lookupDetailsItem");
  var export32 = /* @__PURE__ */ sharedExport(shared2, "lookupItem");
  var export6 = /* @__PURE__ */ sharedExport(shared2, "visibleDetailPage");

  // client/generated-shared/stub/client/src/features/details-providers/wire.ts
  var shared3 = /* @__PURE__ */ sharedModule("features/details-providers/wire");
  var export13 = /* @__PURE__ */ sharedExport(shared3, "decodeDetailsItem");

  // client/src/features/shared/dom.ts
  function createCustomElement(tag, is) {
    const create = document.createElement;
    const element = create.call(document, tag, is);
    if (element.getAttribute("is") !== is) element.setAttribute("is", is);
    return element;
  }

  // client/src/features/details-providers/details-page.ts
  var JE = export1("Details page features");
  var ctx = export5(JE);
  void ctx.own.features;
  var features = () => {
    var _a;
    return (_a = ctx.own).features ?? (_a.features = {});
  };
  var lastDetailsItemId = null;
  var lastDetailsLease = null;
  var lastDetailsItemType = null;
  var lastDetailsSeriesId = null;
  var lastDetailsDefaultSourceId = null;
  var lastDetailsVersionIds = [];
  var itemTypeFetch = null;
  var FEATURES_SUPPORTED_TYPES = ["Episode", "Season", "Series", "Movie", "BoxSet", "Playlist"];
  var AUDIO_LANGUAGES_SUPPORTED_TYPES = ["Episode", "Season", "Series", "Movie"];
  var BITRATE_SUPPORTED_TYPES = ["Episode", "Movie"];
  var HIDE_SUPPORTED_TYPES = ["Movie", "Series", "Episode", "Season"];
  var CHIPS = ["watchProgress", "fileSize", "bitrate", "audioLanguage", "releaseDate"];
  var ANY_CHIP = CHIPS.map((name) => `.mediaInfoItem-${name}`).join();
  function label(key, fallback) {
    const value = JE.t(key);
    return value !== key ? value : fallback;
  }
  function singleSourceId(item) {
    const sources = item?.MediaSources;
    return sources?.length === 1 ? sources[0]?.Id || null : null;
  }
  var syncHideButton = null;
  var hiddenContentChanges = null;
  function followHiddenContent() {
    hiddenContentChanges?.abort();
    hiddenContentChanges = new AbortController();
    syncHideButton = null;
    window.addEventListener("je-hidden-content-changed", () => {
      syncHideButton?.();
      runItemDetails();
    }, { signal: hiddenContentChanges.signal });
  }
  function offersHide(hidden, itemType) {
    const settings = hidden?.getSettings();
    if (!settings?.enabled || !settings.showHideButtons) return false;
    if (itemType === "Person") return !!settings.showButtonCast;
    return settings.showButtonDetails !== false && !!itemType && HIDE_SUPPORTED_TYPES.includes(itemType);
  }
  function addHideContentButton(hidden, itemId, showId, visiblePage, itemType) {
    if (visiblePage.querySelector(".je-detail-hide-btn")) {
      syncHideButton?.();
      return;
    }
    let buttonContainer = null;
    for (const selector of [".detailButtons", ".itemActionsBottom", ".mainDetailButtons", ".detailButtonsContainer"]) {
      buttonContainer = visiblePage.querySelector(selector);
      if (buttonContainer) break;
    }
    if (!buttonContainer) return;
    const buttonLease = export02(JE.session, itemId, visiblePage);
    const button = createCustomElement("button", "emby-button");
    button.classList.add("button-flat", "detailButton", "emby-button", "je-detail-hide-btn");
    button.type = "button";
    const hideLabel = label("hidden_content_hide_button", "Hide");
    const hiddenLabel = label("hidden_content_already_hidden", "Hidden");
    const unhideLabel = label("hidden_content_unhide", "Unhide");
    const content = document.createElement("div");
    content.className = "detailButton-content";
    button.appendChild(content);
    const renderContent = (text, iconName) => {
      content.replaceChildren();
      const icon = document.createElement("span");
      icon.className = "material-icons detailButton-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = iconName || "visibility";
      content.appendChild(icon);
      if (text) {
        const textSpan = document.createElement("span");
        textSpan.className = "detailButton-icon-text";
        textSpan.textContent = text;
        content.appendChild(textSpan);
      }
    };
    let hiddenAs = null;
    const setHiddenState = (hiddenId) => {
      hiddenAs = hiddenId;
      button.classList.add("je-already-hidden");
      button.setAttribute("aria-label", hiddenLabel);
      button.title = hiddenLabel;
      renderContent("", "visibility_off");
      button.onmouseenter = () => {
        button.title = unhideLabel;
      };
      button.onmouseleave = () => {
        button.title = hiddenLabel;
      };
      button.onclick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!buttonLease.current()) return;
        hidden.unhideTitle({ itemId: hiddenId });
        showState();
      };
    };
    const setHideState = () => {
      hiddenAs = null;
      button.classList.remove("je-already-hidden");
      button.setAttribute("aria-label", hideLabel);
      button.title = hideLabel;
      renderContent("", "visibility");
      button.onmouseenter = null;
      button.onmouseleave = null;
      button.onclick = async (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!buttonLease.current()) return;
        const clickLease = export02(JE.session, itemId, visiblePage);
        const nameEl = visiblePage.querySelector(".itemName") ?? visiblePage.querySelector('h1, h2, [class*="itemName"]');
        let itemName = nameEl?.textContent?.trim() ?? "";
        let tmdbId = "", seriesId = "", seriesName = "";
        let seasonNumber = null, episodeNumber = null;
        try {
          const item = await export2(JE.helpers, itemId, true);
          itemName = item?.Name || itemName;
          tmdbId = item?.ProviderIds.Tmdb || "";
          seriesId = item?.SeriesId || "";
          seriesName = item?.SeriesName || "";
          seasonNumber = item?.ParentIndexNumber ?? null;
          episodeNumber = item?.IndexNumber ?? null;
        } catch (err) {
          console.warn("🪼 Jellyfin Enhanced: Could not fetch item metadata for hide button", err);
        }
        if (!clickLease.current()) return;
        const baseItemData = {
          itemId,
          name: itemName,
          type: itemType ?? "",
          tmdbId,
          seriesId,
          seriesName,
          seasonNumber,
          episodeNumber
        };
        if (itemType === "Episode" && seriesId) {
          hidden.confirmAndHide(baseItemData, () => {
            if (clickLease.current()) setHiddenState(itemId);
          }, {
            showEpisodeChoice: true,
            onChooseShow: async () => {
              if (!clickLease.current()) return;
              let seriesTmdbId = "";
              try {
                const series = export13(await export0().getItem(export3(), seriesId));
                seriesTmdbId = series?.ProviderIds.Tmdb || "";
              } catch (err) {
                console.warn("🪼 Jellyfin Enhanced: Could not fetch series metadata for hide-show action", err);
              }
              if (!clickLease.current()) return;
              hidden.hideItem({ itemId: seriesId, name: seriesName || itemName, type: "Series", tmdbId: seriesTmdbId, posterPath: "" });
              setHiddenState(seriesId);
            }
          });
        } else {
          hidden.confirmAndHide(baseItemData, () => {
            if (clickLease.current()) setHiddenState(itemId);
          });
        }
      };
    };
    const nowHiddenAs = () => [itemId, showId].find((id) => id && hidden.isHidden(id)) ?? null;
    const showState = () => {
      const now = nowHiddenAs();
      if (now) setHiddenState(now);
      else setHideState();
    };
    showState();
    syncHideButton = () => {
      if (button.isConnected && buttonLease.current() && nowHiddenAs() !== hiddenAs) showState();
    };
    buttonContainer.insertBefore(button, buttonContainer.querySelector(".je-report-room, .jellyseerr-report-issue-icon, .jellyseerr-report-unavailable-icon, .btnMoreCommands"));
  }
  function putChipsInOrder(row) {
    const chips = [...row.querySelectorAll(ANY_CHIP)];
    const place = (chip) => CHIPS.findIndex((name) => chip.classList.contains(`mediaInfoItem-${name}`));
    const ordered = [...chips].sort((a, b) => place(a) - place(b));
    if (ordered.every((chip, index) => chip === chips[index])) return;
    const behind = chips[chips.length - 1]?.nextSibling ?? null;
    ordered.forEach((chip) => {
      row.insertBefore(chip, behind);
    });
  }
  function runItemDetails() {
    const visiblePage = export6();
    if (!visiblePage || !isDrawn(visiblePage)) return;
    const container = visiblePage.querySelector(".itemMiscInfo.itemMiscInfo-primary");
    if (!container) return;
    try {
      const itemId = export12();
      if (!itemId) return;
      if (lastDetailsItemId !== itemId || !lastDetailsLease?.current()) {
        visiblePage.querySelectorAll(".je-detail-hide-btn").forEach((button) => button.remove());
        lastDetailsLease = export02(JE.session, itemId, visiblePage);
        lastDetailsItemId = itemId;
        lastDetailsItemType = null;
        lastDetailsSeriesId = null;
        lastDetailsDefaultSourceId = null;
        followHiddenContent();
      }
      if (!lastDetailsItemType) {
        if (itemTypeFetch?.itemId !== itemId || !itemTypeFetch.current()) {
          const lease = export02(JE.session, itemId, visiblePage);
          const lookup = { itemId, current: lease.current };
          itemTypeFetch = lookup;
          export32(JE.helpers, itemId, true).then((raw) => {
            if (itemTypeFetch === lookup) itemTypeFetch = null;
            if (lastDetailsItemId !== itemId || !lease.current()) return;
            const item = export13(raw);
            if (!item?.Type) return;
            lastDetailsItemType = item?.Type || null;
            lastDetailsSeriesId = item.SeriesId || null;
            lastDetailsDefaultSourceId = singleSourceId(item);
            lastDetailsVersionIds = (item.MediaSources ?? []).flatMap((source) => source.Id ?? []);
            askForPeople(itemId, raw, visiblePage);
            runItemDetails();
          }).catch(() => {
            if (itemTypeFetch === lookup) itemTypeFetch = null;
          });
        }
        return;
      }
      const itemType = lastDetailsItemType;
      const hiddenContent = ctx.peer("hiddenContent");
      if (offersHide(hiddenContent, itemType)) addHideContentButton(hiddenContent, itemId, lastDetailsSeriesId, visiblePage, itemType);
      else visiblePage.querySelectorAll(".je-detail-hide-btn").forEach((button) => {
        button.remove();
      });
      const spoilerBlur = ctx.peer("spoilerBlur");
      const addSpoilerButton = spoilerBlur?.addSpoilerBlurButton;
      if ((itemType === "Series" || itemType === "Movie" || itemType === "BoxSet") && typeof addSpoilerButton === "function") {
        addSpoilerButton.call(spoilerBlur, itemId, visiblePage, itemType, lastDetailsVersionIds);
      }
      if (!FEATURES_SUPPORTED_TYPES.includes(itemType)) return;
      const sourceSelect = visiblePage.querySelector(".selectSource");
      const selectedSourceId = sourceSelect?.value || (sourceSelect && sourceSelect.options.length === 0 ? lastDetailsDefaultSourceId : null);
      const settings = JE.currentSettings ?? {}, config = JE.pluginConfig ?? {};
      const chips = features();
      const has = (types) => types.includes(itemType);
      const wanted = {
        watchProgress: settings.showWatchProgress && (() => chips.displayWatchProgress?.(itemId, container, selectedSourceId)),
        fileSize: settings.showFileSizes && (() => chips.displayItemSize?.(itemId, container, selectedSourceId)),
        bitrate: settings.showItemBitrate && has(BITRATE_SUPPORTED_TYPES) && (() => chips.displayItemBitrate?.(itemId, container, selectedSourceId)),
        audioLanguage: settings.showAudioLanguages && has(AUDIO_LANGUAGES_SUPPORTED_TYPES) && (() => chips.displayAudioLanguages?.(itemId, container, selectedSourceId)),
        releaseDate: config.ShowReleaseDates && config.TmdbEnabled && has(AUDIO_LANGUAGES_SUPPORTED_TYPES) && (() => chips.displayReleaseDate?.(itemId, container))
      };
      for (const name of CHIPS) {
        const show = wanted[name];
        if (show) show();
        else container.querySelectorAll(`.mediaInfoItem-${name}`).forEach((chip) => {
          chip.remove();
        });
      }
      putChipsInOrder(container);
    } catch (e) {
      console.warn("🪼 Jellyfin Enhanced: Error in item details handler", e);
    }
  }
  var peopleOf = null;
  function leavePeople() {
    if (peopleOf) ctx.peer("peopleTags")?.leave?.(peopleOf);
    peopleOf = null;
  }
  function askForPeople(itemId, item, page) {
    if (peopleOf === itemId || !JE.currentSettings?.peopleTagsEnabled) return;
    leavePeople();
    peopleOf = itemId;
    ctx.peer("peopleTags")?.prefetch?.(itemId, item, page, JE.session ? JE.session.getEpoch() : 0);
  }
  JE.core.navigation.onNavigate(() => {
    if (export12() !== peopleOf) leavePeople();
  });
  JE.session?.onUserChange("details-page", () => {
    hiddenContentChanges?.abort();
    leavePeople();
    lastDetailsItemId = null;
    lastDetailsLease = null;
    lastDetailsItemType = null;
    lastDetailsSeriesId = null;
    lastDetailsDefaultSourceId = null;
    itemTypeFetch = null;
    document.querySelectorAll(".je-detail-hide-btn").forEach((button) => button.remove());
  });
  onDetailsDrawn(JE.helpers, runItemDetails);
  var placeAgain = JE.helpers.debounce(runItemDetails, 100);
  onDetailsRedrawn(JE.helpers, "item-details-info", () => placeAgain());
  JE.live?.feature({
    name: "details-page",
    config: ["ShowReleaseDates", "DEFAULT_REGION", "ElsewhereUseSeerrRegion", "JellyseerrEnabled", "HiddenContentEnabled", "AudioLanguageTagShowAsLinks", "AudioLanguageTagSyncEnabled"],
    settings: ["showWatchProgress", "watchProgressMode", "watchProgressTimeFormat", "showFileSizes", "showItemBitrate", "itemBitrateMode", "showAudioLanguages"],
    answers: true,
    words: true,
    apply(change) {
      const chips = features(), { config, answers } = change;
      if (change.words) {
        chips.forgetLanguageNames?.();
        document.querySelectorAll(`${ANY_CHIP}, .je-detail-hide-btn`).forEach((part) => {
          part.remove();
        });
      }
      if (answers || config.has("AudioLanguageTagShowAsLinks") || config.has("AudioLanguageTagSyncEnabled")) chips.refreshLanguageLinks?.();
      if (answers || config.has("DEFAULT_REGION") || config.has("ElsewhereUseSeerrRegion") || config.has("JellyseerrEnabled")) chips.refreshReleaseDates?.();
      runItemDetails();
    }
  });
})();
})();
//# sourceMappingURL=features-details-page.js.map
