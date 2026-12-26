import { lease, cancelNavigation } from './lifetime';
import { calendarHost } from './host';
import type { LiveChange } from '../../core/live';
import type { CalendarEvent } from './types';
import { openTitle } from '../shared/open-title';
// /js/arr/calendar/calendar-page-actions.js
// Calendar Page — user actions: data refresh, view/display mode switching,
// filter toggles and event-click navigation (split from calendar-page.js).
(function () {
  "use strict";

  const { JE, ctx, P } = calendarHost();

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

  const logPrefix = '🪼 Jellyfin Enhanced: Calendar Page:';
  /** How long after an addition somebody who stays on the page gets the first look again. */
  const LOOK_AGAIN_MS = 5_000;
  /** The longest pause before another look: with the ones before it that is longer than the server expects anything (two minutes). */
  const LAST_LOOK_MS = 80_000;

  /** Whether the calendar is on screen: at its address, in its tab or in Plugin Pages. */
  function isShown(): boolean {
    const container = state._customTabContainer ?? document.getElementById("je-calendar-container");
    return state.pageVisible || !!container?.isConnected && !!container.hasChildNodes() && JE.helpers.isActiveTabContainer(container);
  }

  const wantsRequests = () => state.activeFilters.has("Requests") || state.settings.forceOnlyRequested;

  /**
   * Shows the days of the current view. What the browser has read of them already is drawn at once and, when it is a
   * minute old, read again behind the page, which is then drawn anew only if something changed. `afresh` (Try again)
   * asks the server for all of it.
   */
  async function load(afresh: boolean) {
    cancelNavigation(ctx);
    const current = lease(ctx, "refresh");
    if (!current()) return;
    P.loadSettings();
    const { start, end } = getRangeForView(state.currentDate, state.viewMode);
    state.rangeStart = start;
    state.rangeEnd = end;

    // The first time the caller's requests decide what is shown, so the page waits for them too.
    const requests = wantsRequests() ? refreshRequestData() : null;
    const known = !afresh && P.showRange(start, end) && (!requests || state.requestedLoaded);
    state.isLoading = !known;
    renderPage();
    /** Reads again what is due, and draws what is new, or that it could not be read. */
    const correct = async (only: "stale" | "look" = "stale") => {
      const before = state.notUpdated, changed = await fetchCalendarEvents(start, end, only);
      if ((changed !== false || state.notUpdated !== before) && current()) renderPage();
    };
    if (known) {
      await correct();
    } else {
      await Promise.all([fetchCalendarEvents(start, end, afresh ? undefined : "missing"), requests]);
      if (!current()) return;
      state.isLoading = false;
      renderPage();
      if (P.months.older(start, end)) await correct();
    }
    if (!current()) return;
    P.months.readNeighbours(start, end);
    // Sonarr is still reading in the episodes of what was just added: whoever stays on the page sees them once they are there.
    // (Ever longer pauses, until the server no longer expects anything: what came can be the first of several, or a part.)
    const lookAgain = (pause: number): void => {
      if (pause <= LAST_LOOK_MS && P.months.settling(start, end)) setTimeout(() => { void (async () => {
        if (!current() || !P.isShown()) return;
        await correct("look");
        if (current()) lookAgain(2 * pause);
      })(); }, pause);
    };
    lookAgain(LOOK_AGAIN_MS);
  }
  const loadAllData = () => load(true);
  const openRange = () => load(false);

  /** What these change about the calendar is in the server's answers, or is asked for with them. */
  const IN_ANSWERS = ['CalendarFilterByLibraryAccess', 'CalendarHighlightFavorites', 'CalendarHighlightWatchedSeries', 'JellyseerrEnabled'];

  /**
   * The settings or what the server answers changed. `shown`: the calendar is on screen; it then keeps what it shows until
   * the new answers are there, and the days, filters and place in the page the user is at.
   */
  function takeOver(change: LiveChange, shown: boolean) {
    const anew = change.answers || IN_ANSWERS.some((name) => change.config.has(name));
    // Where someone without filters of their own starts.
    if (change.config.has('CalendarShowOnlyRequested')) { state.filtersRestored = false; state.activeFilters.clear(); }
    if (anew) P.outdate(shown);
    if (shown) void openRange();
  }

  /** The user is about to open the page: reads what it will show. */
  function prepare() {
    P.loadSettings();
    const { start, end } = getRangeForView(state.currentDate, state.viewMode);
    for (const month of P.months.missing(start, end)) P.months.load(month).catch(() => { /* asked for again when the page opens */ });
    if (wantsRequests()) void refreshRequestData();
  }

  // Switch between month/week/agenda views
  function setViewMode(mode: string) {
    const current = lease(ctx);
    if (state.viewMode === mode) return;
    state.viewMode = mode;
    syncPageModeClasses();

    JE.currentSettings = JE.currentSettings || JE.loadSettings?.() || {};
    JE.currentSettings.calendarDefaultViewMode = mode;
    if (typeof JE.saveUserSettings === 'function') {
      Promise.resolve(JE.saveUserSettings('settings.json', JE.currentSettings)).catch(() => {
        if (current()) JE.toast?.(JE.t('calendar_preference_failed'), undefined, { failed: true });
      });
    }

    void openRange();
  }

  function setDisplayMode(mode: string) {
    const current = lease(ctx);
    if (!mode || state.settings.displayMode === mode) return;
    cancelNavigation(ctx);
    state.settings.displayMode = mode;
    syncPageModeClasses();
    JE.currentSettings = JE.currentSettings || JE.loadSettings?.() || {};
    JE.currentSettings.calendarDisplayMode = mode;
    if (typeof JE.saveUserSettings === 'function') {
      Promise.resolve(JE.saveUserSettings('settings.json', JE.currentSettings)).catch(() => {
        if (current()) JE.toast?.(JE.t('calendar_preference_failed'), undefined, { failed: true });
      });
    }

    if (state.viewMode === "agenda") {
      updateDisplayModeButtons();
      return;
    }

    renderPage();
  }

  // Navigate forward or backward
  function shiftPeriod(direction: string) {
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

  // Jump to today's date
  function goToday() {
    state.currentDate = new Date();
    void openRange();
  }

  // Toggle filter on/off
  function toggleFilter(filterType: string) {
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

  function setFilterMatchMode(mode: string) {
    if (!mode || (mode !== 'any' && mode !== 'all')) return;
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

  // Toggle show unmonitored series on/off
  function toggleShowUnmonitored() {
    cancelNavigation(ctx);
    state.settings.showUnmonitored = !state.settings.showUnmonitored;
    setStoredShowUnmonitored(state.settings.showUnmonitored);
    renderPage();
  }

  /**
   * Navigate to Jellyfin item by provider IDs
   */
  async function navigateToJellyfinItem(event: CalendarEvent, options: {preferSeries?: boolean} = {}) {
    const current = lease(ctx, "navigation");
    if (!current()) return;
    const preferSeries = !!options.preferSeries;
    const isMovie = event.type === "Movie";

    if (!event.hasFile && (!preferSeries || isMovie)) return;

    const itemId = (preferSeries || isMovie)
      ? event.itemId
      : event.itemEpisodeId;

    // No need to search if itemId is already provided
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

  /**
   * Handle click on calendar event
   */
  function handleEventClick(e: Event) {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const sidebarToggle = target.closest<HTMLElement>(".je-calendar-sidebar-toggle");
    if (sidebarToggle) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      toggleSidebarCollapsed();
      return;
    }

    const filterModeBtn = target.closest<HTMLElement>(".je-calendar-filter-btn");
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

    const filterInvertBtn = target.closest<HTMLElement>(".je-calendar-filter-invert");
    if (filterInvertBtn) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      toggleFilterInvert();
      return;
    }

    const modeBtn = target.closest<HTMLElement>(".je-calendar-mode-btn");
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

    const groupBtn = target.closest<HTMLElement>(".je-calendar-group-toggle");
    if (groupBtn) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      const key = groupBtn.dataset.groupKey;
      if (!key) return;
      cancelNavigation(ctx);
      if (!state.expandedGroups.delete(key)) state.expandedGroups.add(key);
      renderPage();
      // Pressed with a key: the arrow has moved below the episodes, or back above them, and keeps the focus. The page follows it.
      if ("detail" in e && e.detail === 0) document.activeElement?.scrollIntoView?.({ block: "nearest" });
      return;
    }

    const playBtn = target.closest<HTMLElement>(".je-calendar-play-btn");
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

    const timePill = target.closest<HTMLElement>(".je-calendar-card-time");
    if (timePill) {
      const cardEl = timePill.closest<HTMLElement>(".je-calendar-card");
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

    const eventEl = target.closest<HTMLElement>(".je-calendar-event, .je-calendar-agenda-event, .je-calendar-card");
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
