(() => {
"use strict";
(() => {
  // client/src/features/calendar/lifetime.ts
  function lifetime(ctx) {
    var _a;
    return (_a = ctx.own).calendarLifetime || (_a.calendarLifetime = { view: 0, navigation: 0, refresh: 0, events: 0, requests: 0, initialized: false, disposers: /* @__PURE__ */ new Map() });
  }
  function invalidate(ctx) {
    const owner = lifetime(ctx);
    owner.view++;
    const state = ctx.own.calendarPage?.state;
    if (state) state.isLoading = false;
  }
  function disposeCalendar(ctx) {
    invalidate(ctx);
    const owner = lifetime(ctx);
    for (const dispose of owner.disposers.values()) dispose();
    owner.disposers.clear();
    owner.initialized = false;
    const state = ctx.own.calendarPage?.state;
    if (state) {
      state._customTabContainer = null;
      state.pageVisible = false;
      state.locationUnsubscribe = null;
    }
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

  // client/generated-shared/stub/client/src/features/calendar/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/calendar/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "calendarHost");

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE, feature) {
    let started = false;
    return JE.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/src/features/shared/standalone-page.ts
  var BEHIND = /* @__PURE__ */ Symbol.for("jellyfin-enhanced.view-behind");
  var TITLE = /* @__PURE__ */ Symbol.for("jellyfin-enhanced.view-title");
  var pageHeading = () => document.querySelector(".headerLeft .pageTitle");
  var showsTitle = (name, heading = pageHeading()) => !!name && document.title === name && (!heading || heading.textContent === name);
  var NOT_FOUND = "fallbackPage";
  var SHOWN = ".mainAnimatedPage:not(.hide), #displayPreferencesPage:not(.hide)";
  function shownView(...own) {
    return [...document.querySelectorAll(SHOWN)].find((view) => !own.includes(view.id)) ?? null;
  }
  function viewBehind(page, covered) {
    for (const view of document.querySelectorAll(SHOWN)) if (view !== page && view !== covered) view.classList.add("hide");
    const behind = document.querySelector(`#${NOT_FOUND}`) ?? covered[BEHIND] ?? covered;
    if (behind === covered) {
      const heading = pageHeading();
      behind[TITLE] = heading?.classList.contains("pageTitleWithLogo") ? null : heading?.textContent ?? "";
    }
    return page[BEHIND] = behind;
  }
  function restoreView(previous, closing, detail) {
    previous.classList.remove("hide");
    const saved = previous.id === NOT_FOUND ? previous.getAttribute("data-title") : previous[TITLE];
    if (saved !== void 0 && showsTitle(closing?.getAttribute("data-title"))) {
      window.LibraryMenu?.setTitle(saved);
    }
    previous.dispatchEvent(new CustomEvent("viewshow", { bubbles: true, detail: { type: "interior", isRestored: true, ...detail } }));
  }
  var DRAWER = ".mainDrawer-scrollContainer";
  var pluginPageLink = (page) => `a[is="emby-linkbutton"][data-itemid="Jellyfin.Plugin.JellyfinEnhanced.${page}"]`;
  var findPluginPageLink = (pluginPage) => document.querySelector(DRAWER)?.querySelector(pluginPageLink(pluginPage)) ?? null;
  var onPluginPages = (page) => page.forPluginPages() && !!findPluginPageLink(page.pluginPage);
  var hasAddress = (page) => page.enabled() && (page.opensBesideTab === true || !page.tabbed());
  var opensAtAddress = (page) => hasAddress(page) && !onPluginPages(page);

  // client/src/features/calendar/standalone.ts
  function calendarStandalone(JE) {
    return {
      group: "calendar-page",
      watcher: "calendar",
      logPrefix: "🪼 Jellyfin Enhanced: Calendar Page:",
      pluginPage: "CalendarPage",
      link: { className: "je-nav-calendar-item", icon: "calendar_today", title: () => JE.t("calendar_title") },
      enabled: () => !!JE.pluginConfig?.CalendarPageEnabled,
      tabbed: () => !!(JE.pluginConfig?.CalendarUseCustomTabs || JE.pluginConfig?.CalendarUseNativeTab),
      forPluginPages: () => !!JE.pluginConfig?.CalendarUsePluginPages,
      opensBesideTab: true,
      ownsAddress: (hash, path) => hash === "#/calendar" || path === "/calendar",
      intercepts: (hash, path) => hash.startsWith("#/calendar") || path === "/calendar"
    };
  }

  // client/src/features/calendar/calendar-page-init.ts
  (function() {
    "use strict";
    const { JE, ctx, P } = export0();
    const state = P.state;
    const injectStyles = P.injectStyles;
    const loadSettings = P.loadSettings;
    const createPageContainer = P.createPageContainer;
    const renderPage = P.renderPage;
    const loadAllData = P.loadAllData;
    const openRange = P.openRange;
    const isShown = P.isShown;
    const handleEventClick = P.handleEventClick;
    const lifecycle = JE.core.lifecycle.register("arr-calendar-page");
    const page = calendarStandalone(JE);
    const REQUESTS = ["JellyseerrEnabled"];
    const logPrefix = "🪼 Jellyfin Enhanced: Calendar Page:";
    const initialize = liveFeature(JE, {
      name: "calendar-page",
      answers: true,
      words: true,
      config: [
        "CalendarPageEnabled",
        "CalendarFirstDayOfWeek",
        "CalendarTimeFormat",
        "CalendarHighlightFavorites",
        "CalendarHighlightWatchedSeries",
        "CalendarFilterByLibraryAccess",
        "CalendarShowOnlyRequested",
        "CalendarForceOnlyRequested",
        "Shoko*",
        ...REQUESTS
      ],
      settings: ["calendarDefaultViewMode", "calendarDisplayMode"],
      enabled: page.enabled,
      start(undo) {
        lifetime(ctx).initialized = true;
        undo(lifecycle);
        lifecycle.track(() => {
          disposeCalendar(ctx);
        });
        undo(hidePage);
        injectStyles(false);
        loadSettings();
        lifecycle.addListener(window, "je:spoiler-state-changed", () => {
          P.months.clear();
        });
        lifecycle.addListener(document, "je-arr-touched", (event) => {
          if (event instanceof CustomEvent && /^(?:auto|grab)$/.test(String(event.detail?.write))) return;
          P.months.outdate();
          if (isShown()) void openRange();
        });
        lifecycle.addListener(document, "viewshow", handleViewShow);
        lifecycle.addListener(document, "click", handleNavClick);
        lifecycle.addListener(document, "click", handleEventClick);
        startLocationWatcher();
        handleNavigation();
        console.log(`${logPrefix} Calendar page module initialized`);
        return (change) => {
          P.takeOver(change, isShown());
        };
      }
    });
    function startLocationWatcher() {
      if (state.locationUnsubscribe) return;
      state.locationSignature = `${window.location.pathname}${window.location.hash}`;
      const check = () => {
        const signature = `${window.location.pathname}${window.location.hash}`;
        if (signature !== state.locationSignature) {
          state.locationSignature = signature;
          handleNavigation();
        }
      };
      state.locationUnsubscribe = lifecycle.track(
        JE.helpers?.onNavigate ? JE.helpers.onNavigate(check) : (() => {
          const t = setInterval(check, 150);
          return () => clearInterval(t);
        })()
      );
    }
    function stopLocationWatcher() {
      if (state.locationUnsubscribe) {
        lifecycle.untrack(state.locationUnsubscribe);
        state.locationUnsubscribe();
        state.locationUnsubscribe = null;
      }
    }
    function showPage() {
      if (state.pageVisible) return;
      if (!opensAtAddress(page)) return;
      invalidate(ctx);
      state._customTabContainer = null;
      state.pageVisible = true;
      loadSettings();
      startLocationWatcher();
      injectStyles();
      const view = createPageContainer();
      if (window.location.hash !== "#/calendar") {
        history.pushState({ page: "calendar" }, "Calendar", "#/calendar");
      }
      const activePage = shownView("je-calendar-page");
      if (activePage) {
        state.previousPage = viewBehind(view, activePage);
        activePage.classList.add("hide");
        activePage.dispatchEvent(
          new CustomEvent("viewhide", {
            bubbles: true,
            detail: { type: "interior" }
          })
        );
      }
      view.classList.remove("hide");
      view.dispatchEvent(
        new CustomEvent("viewshow", {
          bubbles: true,
          detail: {
            type: "custom",
            isRestored: false,
            options: {}
          }
        })
      );
      view.dispatchEvent(
        new CustomEvent("pageshow", {
          bubbles: true,
          detail: {}
        })
      );
      if (!state.isLoading) {
        void openRange();
      }
    }
    function hidePage() {
      if (!state.pageVisible) return;
      invalidate(ctx);
      const page2 = document.getElementById("je-calendar-page");
      if (page2) {
        page2.classList.add("hide");
        page2.dispatchEvent(
          new CustomEvent("viewhide", {
            bubbles: true,
            detail: { type: "custom" }
          })
        );
      }
      if (state.previousPage && !shownView("je-calendar-page")) {
        restoreView(state.previousPage, page2);
      }
      state.pageVisible = false;
      state.previousPage = null;
      stopLocationWatcher();
    }
    function handleNavigation() {
      const hash = window.location.hash;
      const path = window.location.pathname;
      if (hash === "#/calendar" || path === "/calendar") {
        showPage();
      } else if (state.pageVisible) {
        hidePage();
      }
    }
    function handleViewShow(e) {
      const targetPage = e.target instanceof Element ? e.target : null;
      if (!targetPage || targetPage.id === "je-calendar-page") return;
      if (state.pageVisible) hidePage();
      queueMicrotask(handleNavigation);
    }
    function handleNavClick(e) {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (!state.pageVisible) return;
      const btn = target.closest(".headerTabs button, .navMenuOption, .headerButton");
      if (btn && !btn.classList.contains("je-nav-calendar-item")) {
        hidePage();
      }
    }
    function renderForCustomTab(targetContainer, again = false) {
      if (state._customTabContainer !== targetContainer) invalidate(ctx);
      injectStyles();
      if (!targetContainer || !again) targetContainer?.replaceChildren();
      state._customTabContainer = targetContainer ?? null;
      void openRange();
    }
    JE.calendarPage = {
      initialize,
      showPage,
      hidePage,
      refresh: loadAllData,
      setViewMode: P.setViewMode,
      shiftPeriod: P.shiftPeriod,
      goToday: P.goToday,
      toggleFilter: P.toggleFilter,
      toggleShowUnmonitored: P.toggleShowUnmonitored,
      toggleCollapseEpisodes: P.toggleCollapseEpisodes,
      renderPage,
      renderForCustomTab,
      injectStyles,
      loadSettings,
      handleEventClick,
      prepare: P.prepare,
      setDisplayMode: P.setDisplayMode
    };
    ctx.own.initializeCalendarPage = initialize;
  })();
})();
})();
//# sourceMappingURL=calendar-page-init.js.map
