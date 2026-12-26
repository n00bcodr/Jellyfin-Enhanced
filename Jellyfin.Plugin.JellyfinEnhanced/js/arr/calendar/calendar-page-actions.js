(() => {
"use strict";
(() => {
  // client/src/features/calendar/lifetime.ts
  function lifetime(ctx) {
    var _a;
    return (_a = ctx.own).calendarLifetime || (_a.calendarLifetime = { view: 0, navigation: 0, refresh: 0, events: 0, requests: 0, initialized: false, disposers: /* @__PURE__ */ new Map() });
  }
  function lease(ctx, channel, anyView = false) {
    const JE = ctx.core, owner = lifetime(ctx), view = owner.view, epoch = JE.session?.getEpoch(), session = JE.session?.createLease?.();
    const serial = channel ? ++owner[channel] : 0;
    const container = ctx.own.calendarPage?.state?._customTabContainer;
    return () => (anyView || owner.view === view) && (!channel || owner[channel] === serial) && (epoch === void 0 || JE.session?.isCurrent(epoch) === true) && (!session || session.isCurrent()) && (anyView || !container || container.isConnected && JE.helpers.isActiveTabContainer(container));
  }
  function cancelNavigation(ctx) {
    lifetime(ctx).navigation++;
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

  // client/src/features/shared/open-title.ts
  function openTitle(hash) {
    const host = window, router = host.Emby?.Page;
    if (router?.show && router.lastPath !== hash.slice(1)) void router.show(hash);
    else window.location.hash = router?.show ? hash.replace("#/", "#!/") : hash;
  }

  // client/src/features/calendar/calendar-page-actions.ts
  (function() {
    "use strict";
    const { JE, ctx, P } = export0();
    const state = P.state;
    const renderPage = P.renderPage;
    const getRangeForView = P.getRangeForView;
    const fetchCalendarEvents = P.fetchCalendarEvents;
    const refreshRequestData = P.refreshRequestData;
    const setStoredShowUnmonitored = P.setStoredShowUnmonitored;
    const saveFilters = P.saveFilters;
    const setStoredCollapse = P.setStoredCollapse;
    const searchFromProviders = P.searchFromProviders;
    const toggleSidebarCollapsed = P.toggleSidebarCollapsed;
    const syncPageModeClasses = P.syncPageModeClasses;
    const updateDisplayModeButtons = P.updateDisplayModeButtons;
    const logPrefix = "🪼 Jellyfin Enhanced: Calendar Page:";
    const LOOK_AGAIN_MS = 5e3;
    const LAST_LOOK_MS = 8e4;
    function isShown() {
      const container = state._customTabContainer ?? document.getElementById("je-calendar-container");
      return state.pageVisible || !!container?.isConnected && !!container.hasChildNodes() && JE.helpers.isActiveTabContainer(container);
    }
    const wantsRequests = () => state.activeFilters.has("Requests") || state.settings.forceOnlyRequested;
    async function load(afresh) {
      cancelNavigation(ctx);
      const current = lease(ctx, "refresh");
      if (!current()) return;
      P.loadSettings();
      const { start, end } = getRangeForView(state.currentDate, state.viewMode);
      state.rangeStart = start;
      state.rangeEnd = end;
      const requests = wantsRequests() ? refreshRequestData() : null;
      const known = !afresh && P.showRange(start, end) && (!requests || state.requestedLoaded);
      state.isLoading = !known;
      renderPage();
      const correct = async (only = "stale") => {
        const before = state.notUpdated, changed = await fetchCalendarEvents(start, end, only);
        if ((changed !== false || state.notUpdated !== before) && current()) renderPage();
      };
      if (known) {
        await correct();
      } else {
        await Promise.all([fetchCalendarEvents(start, end, afresh ? void 0 : "missing"), requests]);
        if (!current()) return;
        state.isLoading = false;
        renderPage();
        if (P.months.older(start, end)) await correct();
      }
      if (!current()) return;
      P.months.readNeighbours(start, end);
      const lookAgain = (pause) => {
        if (pause <= LAST_LOOK_MS && P.months.settling(start, end)) setTimeout(() => {
          void (async () => {
            if (!current() || !P.isShown()) return;
            await correct("look");
            if (current()) lookAgain(2 * pause);
          })();
        }, pause);
      };
      lookAgain(LOOK_AGAIN_MS);
    }
    const loadAllData = () => load(true);
    const openRange = () => load(false);
    const IN_ANSWERS = ["CalendarFilterByLibraryAccess", "CalendarHighlightFavorites", "CalendarHighlightWatchedSeries", "JellyseerrEnabled"];
    function takeOver(change, shown) {
      const anew = change.answers || IN_ANSWERS.some((name) => change.config.has(name));
      if (change.config.has("CalendarShowOnlyRequested")) {
        state.filtersRestored = false;
        state.activeFilters.clear();
      }
      if (anew) P.outdate(shown);
      if (shown) void openRange();
    }
    function prepare() {
      P.loadSettings();
      const { start, end } = getRangeForView(state.currentDate, state.viewMode);
      for (const month of P.months.missing(start, end)) P.months.load(month).catch(() => {
      });
      if (wantsRequests()) void refreshRequestData();
    }
    function setViewMode(mode) {
      const current = lease(ctx);
      if (state.viewMode === mode) return;
      state.viewMode = mode;
      syncPageModeClasses();
      JE.currentSettings = JE.currentSettings || JE.loadSettings?.() || {};
      JE.currentSettings.calendarDefaultViewMode = mode;
      if (typeof JE.saveUserSettings === "function") {
        Promise.resolve(JE.saveUserSettings("settings.json", JE.currentSettings)).catch(() => {
          if (current()) JE.toast?.(JE.t("calendar_preference_failed"), void 0, { failed: true });
        });
      }
      void openRange();
    }
    function setDisplayMode(mode) {
      const current = lease(ctx);
      if (!mode || state.settings.displayMode === mode) return;
      cancelNavigation(ctx);
      state.settings.displayMode = mode;
      syncPageModeClasses();
      JE.currentSettings = JE.currentSettings || JE.loadSettings?.() || {};
      JE.currentSettings.calendarDisplayMode = mode;
      if (typeof JE.saveUserSettings === "function") {
        Promise.resolve(JE.saveUserSettings("settings.json", JE.currentSettings)).catch(() => {
          if (current()) JE.toast?.(JE.t("calendar_preference_failed"), void 0, { failed: true });
        });
      }
      if (state.viewMode === "agenda") {
        updateDisplayModeButtons();
        return;
      }
      renderPage();
    }
    function shiftPeriod(direction) {
      const delta = direction === "next" ? 1 : -1;
      const current = new Date(state.currentDate);
      if (state.viewMode === "month") {
        current.setDate(1);
        current.setMonth(current.getMonth() + delta);
      } else if (state.viewMode === "week") {
        current.setDate(current.getDate() + delta * 7);
      } else if (state.viewMode === "day") {
        current.setDate(current.getDate() + delta);
      } else {
        current.setDate(current.getDate() + delta * 30);
      }
      state.currentDate = current;
      void openRange();
    }
    function goToday() {
      state.currentDate = /* @__PURE__ */ new Date();
      void openRange();
    }
    function toggleFilter(filterType) {
      if (state.settings.forceOnlyRequested && filterType === "Requests") {
        return;
      }
      cancelNavigation(ctx);
      if (state.activeFilters.has(filterType)) {
        state.activeFilters.delete(filterType);
      } else {
        state.activeFilters.add(filterType);
        if (filterType === "Requests") {
          void refreshRequestData();
        }
      }
      saveFilters();
      renderPage();
    }
    function setFilterMatchMode(mode) {
      if (!mode || mode !== "any" && mode !== "all") return;
      if (state.activeFilters.size < 2) return;
      if (state.filterMatchMode === mode) return;
      cancelNavigation(ctx);
      state.filterMatchMode = mode;
      saveFilters();
      renderPage();
    }
    function toggleFilterInvert() {
      if (state.activeFilters.size === 0) return;
      cancelNavigation(ctx);
      state.filterInvert = !state.filterInvert;
      saveFilters();
      renderPage();
    }
    function toggleCollapseEpisodes() {
      cancelNavigation(ctx);
      state.settings.collapseEpisodes = !state.settings.collapseEpisodes;
      setStoredCollapse(state.settings.collapseEpisodes);
      renderPage();
    }
    function toggleShowUnmonitored() {
      cancelNavigation(ctx);
      state.settings.showUnmonitored = !state.settings.showUnmonitored;
      setStoredShowUnmonitored(state.settings.showUnmonitored);
      renderPage();
    }
    async function navigateToJellyfinItem(event, options = {}) {
      const current = lease(ctx, "navigation");
      if (!current()) return;
      const preferSeries = !!options.preferSeries;
      const isMovie = event.type === "Movie";
      if (!event.hasFile && (!preferSeries || isMovie)) return;
      const itemId = preferSeries || isMovie ? event.itemId : event.itemEpisodeId;
      if (itemId) {
        openTitle(`#/details?id=${itemId}`);
        return;
      }
      if (event.itemEpisodeId && !preferSeries) {
        openTitle(`#/details?id=${event.itemEpisodeId}`);
        return;
      }
      try {
        const providerItemId = await searchFromProviders(event, { preferSeries });
        if (!current()) return;
        if (providerItemId) {
          openTitle(`#/details?id=${providerItemId}`);
          return;
        }
      } catch (error) {
        console.error(`${logPrefix} Navigation failed:`, error);
      }
    }
    function handleEventClick(e) {
      const target = e.target;
      if (!(target instanceof Element)) return;
      const sidebarToggle = target.closest(".je-calendar-sidebar-toggle");
      if (sidebarToggle) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        toggleSidebarCollapsed();
        return;
      }
      const filterModeBtn = target.closest(".je-calendar-filter-btn");
      if (filterModeBtn) {
        const mode = filterModeBtn.dataset.filterMode;
        if (mode) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          setFilterMatchMode(mode);
        }
        return;
      }
      const filterInvertBtn = target.closest(".je-calendar-filter-invert");
      if (filterInvertBtn) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        toggleFilterInvert();
        return;
      }
      const modeBtn = target.closest(".je-calendar-mode-btn");
      if (modeBtn) {
        const mode = modeBtn.dataset.mode;
        if (mode) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          setDisplayMode(mode);
        }
        return;
      }
      const groupBtn = target.closest(".je-calendar-group-toggle");
      if (groupBtn) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        const key = groupBtn.dataset.groupKey;
        if (!key) return;
        cancelNavigation(ctx);
        if (!state.expandedGroups.delete(key)) state.expandedGroups.add(key);
        renderPage();
        if ("detail" in e && e.detail === 0) document.activeElement?.scrollIntoView?.({ block: "nearest" });
        return;
      }
      const playBtn = target.closest(".je-calendar-play-btn");
      if (playBtn) {
        const playEventId = playBtn.dataset.eventId;
        const playEvent = state.events.find((ev) => ev.id === playEventId);
        if (!playEvent) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        navigateToJellyfinItem(playEvent, { preferSeries: false });
        return;
      }
      const timePill = target.closest(".je-calendar-card-time");
      if (timePill) {
        const cardEl = timePill.closest(".je-calendar-card");
        const timeEventId = cardEl?.dataset.eventId;
        const timeEvent = timeEventId ? state.events.find((ev) => ev.id === timeEventId) : null;
        if (timeEvent?.hasFile) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          navigateToJellyfinItem(timeEvent, { preferSeries: false });
          return;
        }
      }
      const eventEl = target.closest(".je-calendar-event, .je-calendar-agenda-event, .je-calendar-card");
      if (!eventEl) return;
      const eventId = eventEl.dataset.eventId;
      if (!eventId) return;
      const event = state.events.find((ev) => ev.id === eventId);
      if (!event) return;
      e.preventDefault();
      e.stopPropagation();
      navigateToJellyfinItem(event, { preferSeries: true });
    }
    P.loadAllData = loadAllData;
    P.openRange = openRange;
    P.isShown = isShown;
    P.prepare = prepare;
    P.takeOver = takeOver;
    P.setViewMode = setViewMode;
    P.setDisplayMode = setDisplayMode;
    P.shiftPeriod = shiftPeriod;
    P.goToday = goToday;
    P.toggleFilter = toggleFilter;
    P.toggleShowUnmonitored = toggleShowUnmonitored;
    P.toggleCollapseEpisodes = toggleCollapseEpisodes;
    P.handleEventClick = handleEventClick;
  })();
})();
})();
//# sourceMappingURL=calendar-page-actions.js.map
