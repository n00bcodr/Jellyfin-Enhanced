import { escapeHtml } from '../../core/ui/escape-html';
import { keptPages } from '../../core/kept-pages';
import { lease, invalidate, preferenceKey } from './lifetime';
import { releaseDate, calendarResponse, requestsResponse, savedFilters, record } from './domain';
import { calendarHost } from './host';
import type { CalendarEvent, CalendarState, InstanceError } from './types';
import { createMonths, lastMoment, monthsOf, type CalendarMonth, type HowToRead } from './calendar-months';
import { isUncheckedTitles, uncheckedTitlesText } from '../shared/unchecked-titles';
import { isUntoldFailure } from '../shared/untold-failures';
import { isAway, outlasts } from '../shared/last-shown';
import { errorStatus } from '../shared/seerr-failure';
// /js/arr/calendar/calendar-page-data.js
// Calendar Page — state, settings and data access (split from calendar-page.js).
// The former raw fetch() calls with hand-built auth headers are routed through
// JE.core.api.plugin (same /JellyfinEnhanced/arr endpoints, core auth headers).
(function () {
  "use strict";

  const { JE, ctx, P } = calendarHost();

  if (P.state) return; // Exactly one data owner across repeated entry evaluation.
  keptPages(JE.live);

  // calendar-page-render-views.js loads after this module — resolve renderPage at
  // call time. Forwards arguments: renderPage(targetContainer) is used by
  // custom-tab mode to render into a container other than the standalone page.
  const renderPage = (target?: HTMLElement) => P.renderPage(target);

  const logPrefix = '🪼 Jellyfin Enhanced: Calendar Page:';
  const STORAGE_KEYS = {
    showUnmonitored: "je.calendar.showUnmonitored",
    filters: "je.calendar.filters",
    collapse: "je.calendar.collapseEpisodes",
  };

  /**
   * Per-user storage key for the show-unmonitored toggle. The unscoped legacy
   * key leaked the preference across SPA user switches; its value is adopted
   * into the current user's scoped key once (preserving the pre-upgrade
   * choice), then removed so it can't shadow the scoped value.
   * @returns {string}
   */
  function showUnmonitoredKey() { return preferenceKey(JE, window.localStorage, STORAGE_KEYS.showUnmonitored); }

  function getStoredShowUnmonitored() {
    try {
      const stored = window.localStorage?.getItem(showUnmonitoredKey());
      if (stored === null) return null;
      return stored === "true";
    } catch (error) {
      return null;
    }
  }

  function setStoredShowUnmonitored(value: boolean) {
    try {
      window.localStorage?.setItem(showUnmonitoredKey(), String(!!value));
    } catch (error) {
    }
  }

  function collapseKey() { return preferenceKey(JE, window.localStorage, STORAGE_KEYS.collapse); }

  // Collapsing same-day episodes is on unless the user turned it off.
  function getStoredCollapse() {
    try {
      return window.localStorage?.getItem(collapseKey()) !== "false";
    } catch (error) {
      return true;
    }
  }

  function setStoredCollapse(value: boolean) {
    try {
      window.localStorage?.setItem(collapseKey(), String(!!value));
    } catch (error) {
    }
  }

  function filtersKey() { return preferenceKey(JE, window.localStorage, STORAGE_KEYS.filters); }

  /** Whether the administrator's settings offer a filter: only then it has a button (renderLegend), and only then it counts. */
  function offersFilter(type: string): boolean {
    if (type === "Requests") return !!JE.pluginConfig?.JellyseerrEnabled && !state.settings.forceOnlyRequested;
    if (type === "Watchlist") return state.settings.highlightFavorites;
    if (type === "Watched") return state.settings.highlightWatchedSeries;
    return type !== "Anime" || !!JE.pluginConfig?.ShokoConfigured;
  }

  /** The user's filters that are not offered now. They stay saved, and are on again once they are offered. */
  let setAside: string[] = [];
  /** Whether the user has filters of their own: some were saved, or one was pressed. */
  let ownFilters = false;

  // Filter chips, match mode and invert persist per user, like show-unmonitored.
  function saveFilters() {
    ownFilters = true;
    try {
      window.localStorage?.setItem(filtersKey(), JSON.stringify({
        filters: [...state.activeFilters, ...setAside],
        mode: state.filterMatchMode,
        invert: state.filterInvert,
      }));
    } catch (error) {
    }
  }

  /** Restores this user's saved filters. Whether they saved any: having none active is a choice too. */
  function restoreFilters(): boolean {
    try {
      const saved = savedFilters(JSON.parse(window.localStorage?.getItem(filtersKey()) || "null"));
      if (!saved) return false;
      state.activeFilters = new Set(Array.isArray(saved.filters) ? saved.filters : []);
      state.filterMatchMode = saved.mode === "all" ? "all" : "any";
      state.filterInvert = !!saved.invert;
      return true;
    } catch (error) {
      return false;
    }
  }

  /**
   * Get default view mode from settings, defaults to agenda
   */
  function getDefaultViewMode() {
    JE.currentSettings = JE.currentSettings || JE.loadSettings?.() || {};
    const configuredDefault = (JE.currentSettings.calendarDefaultViewMode || "agenda").toLowerCase();
    if (configuredDefault === "month" || configuredDefault === "week" || configuredDefault === "agenda" || configuredDefault === "day"){
      return configuredDefault;
    }

    // Default to agenda if no valid setting
    return "agenda";
  }

  // State management
  const state: CalendarState = {
    events: [],
    isLoading: false,
    pageVisible: false,
    previousPage: null,
    currentDate: new Date(),
    viewMode: getDefaultViewMode(),
    rangeStart: null,
    rangeEnd: null,
    sidebarCollapsed: null,
    settings: {
      firstDayOfWeek: "Monday",
      timeFormat: "5pm/5:30pm",
      highlightFavorites: false,
      highlightWatchedSeries: false,
      showUnmonitored: false,
      showOnlyRequested: false,
      forceOnlyRequested: false,
    },
    userDataMap: new Map(),
    activeFilters: new Set(), // Track active filters
    expandedGroups: new Set(), // Collapsed-episode groups the user expanded
    filterMatchMode: "any",
    filterInvert: false,
    requestedItems: new Set(),
    requestedLoaded: false,
    requestedLoading: false,
    locationSignature: null,
    locationUnsubscribe: null,
    _customTabContainer: null,
  };

  // Events (filtered server-side by library access), watched state, favorites
  // and requested-item highlighting are per-user — clear them on a user switch
  // so the calendar re-derives everything for the new user on its next render.
  JE.session?.onUserChange('calendar-page', () => {
    invalidate(ctx);
    state.activeFilters.clear(); state.expandedGroups.clear(); state.filtersRestored = false;
    state.filterMatchMode = 'any'; state.filterInvert = false; state.error = null; state.requestError = null;
    state.notUpdated = null;
    state._customTabContainer?.replaceChildren();
    document.getElementById('je-calendar-container')?.replaceChildren();
    _toastedCalendarErrors.clear();
    months.clear();
    state.events = [];
    state.userDataMap = new Map();
    state.requestedItems.clear();
    state.requestedLoaded = false;
    state.requestedLoading = false;
    state.requestsNotUpdated = false;
  });


  // Status color mapping
  const STATUS_COLORS = {
    CinemaRelease: "#2196f3",
    DigitalRelease: "#9c27b0",
    PhysicalRelease: "#ff5722",
    Episode: "#4caf50",
    Anime: "#e91e63",
  };

  // Load calendar settings from plugin config
  function loadSettings() {
    state.viewMode = getDefaultViewMode();
    const config = JE.pluginConfig || {};
    JE.currentSettings = JE.currentSettings || JE.loadSettings?.() || {};
    const storedShowUnmonitored = getStoredShowUnmonitored();
    const forceOnlyRequested = config.CalendarForceOnlyRequested || false;
    state.settings = {
      firstDayOfWeek: config.CalendarFirstDayOfWeek || "Monday",
      timeFormat: config.CalendarTimeFormat || "5pm/5:30pm",
      highlightFavorites: config.CalendarHighlightFavorites || false,
      highlightWatchedSeries: config.CalendarHighlightWatchedSeries || false,
      showUnmonitored: storedShowUnmonitored ?? false,
      collapseEpisodes: getStoredCollapse(),
      displayMode: JE.currentSettings.calendarDisplayMode || "list",
      filterByLibraryAccess: config.CalendarFilterByLibraryAccess !== false,
      showOnlyRequested: config.CalendarShowOnlyRequested || false,
      forceOnlyRequested,
    };

    if (!state.filtersRestored) {
      state.filtersRestored = true;
      setAside = [];
      ownFilters = restoreFilters();
    }
    // "Show Requested Only (Default)" is where someone without filters of their own starts. Nobody chose it: it is never set aside.
    if (!ownFilters) state.activeFilters = new Set(state.settings.showOnlyRequested ? ["Requests"] : []);

    // Each time, as the administrator can take a filter away and give it back while the page is open.
    const chosen = [...state.activeFilters, ...setAside];
    state.activeFilters = new Set(chosen.filter(offersFilter));
    setAside = ownFilters ? chosen.filter((type) => !offersFilter(type)) : [];
  }

  /**
   * Radarr's release dates are calendar days stamped at midnight UTC. Read as instants they fall on the day before,
   * west of UTC, so each keeps its day as local midnight, and days outside the range asked for are left out
   * (upstream e550fe19). `start`: local midnight of the first day shown; `end`: the last moment of the last day.
   */
  function onOwnDays<E extends { source?: unknown; releaseDate: string }>(events: readonly E[], start: Date, end: Date): E[] {
    return events.flatMap((event) => {
      if (event.source !== 'Radarr') return [event];
      const releaseDate = `${event.releaseDate.slice(0, 10)}T00:00:00`;
      const day = new Date(releaseDate);
      return day >= start && day <= end ? [{ ...event, releaseDate }] : [];
    });
  }

  /**
   * Reads one month: its events and, for the highlighting, what the user did with them. `afresh`: from Sonarr and Radarr themselves, not what
   * they told the server up to a minute ago. `opening`: what they told it last will do.
   */
  async function readMonth(month: Date, { afresh, background, opening }: HowToRead): Promise<CalendarMonth> {
    const end = lastMoment(month);
    const query = new URLSearchParams({ start: month.toISOString(), end: end.toISOString(), ...(afresh ? { anew: "true" } : {}), ...(opening ? { last: "true" } : {}),
      ...(state.settings.highlightFavorites || state.settings.highlightWatchedSeries ? { states: "true" } : {}) });
    // (`skipCache`: months joins equal reads itself, and one that began before a title was added must not answer for this one.)
    const data = calendarResponse(await JE.core.api.plugin(`/arr/calendar?${query.toString()}`, { skipCache: true, ...(background && { priority: "low" }) }));
    const events = onOwnDays(data.events, month, end);
    const shown = new Set(events.map(({ id }) => id));
    const userData = new Map(data.userData.flatMap(({ id, isFavorite, isWatched }) => (shown.has(id) ? [[id, { isFavorite, isWatched }] as const] : [])));
    return { events, errors: data.errors, older: data.older, settling: data.settling, userData };
  }
  const months = createMonths(readMonth, () => keptPages(JE.live), () => JE.live?.kept);

  /** Shows what is known about a range of days. False while a month of it is still to be read. */
  function showRange(start: Date, end: Date): boolean {
    if (months.missing(start, end).length) return false;
    const data = months.between(start, end);
    state.events = data.events;
    state.userDataMap = data.userData;
    state.notUpdated = null;
    state.error = !data.errors.length ? null : data.errors.every(isUncheckedTitles) ? uncheckedTitlesText(JE.t)
      : JE.t(data.errors.some(isUntoldFailure) ? "calendar_unavailable" : "calendar_sources_failed");
    // Surface per-instance errors from the backend envelope so a misconfigured or
    // unreachable arr instance doesn't silently leave the calendar looking fine.
    surfaceCalendarErrors(data.errors);
    return true;
  }

  /**
   * Reads the months of a range and shows them: `missing` only those not known, `stale` those due to be read again
   * (`look`: the same, to see whether more has come), otherwise all of them. `again`: the second try, after what was read had to be dropped.
   * @returns Whether they say something new; null when they could not be read or are no longer this page's or user's.
   */
  async function fetchCalendarEvents(start: Date, end: Date, only?: "missing" | "stale" | "look", again = false): Promise<boolean | null> {
    // The backend filters events by the signed-in user's library access — a
    // response (or failure) resolving after a user switch must not replace the
    // new user's events or toast the previous user's instance errors.
    const current = lease(ctx, "events");
    try {
      const look = only === "look", wanted = only ? months[look ? "stale" : only](start, end) : monthsOf(start, end);
      const changed = await Promise.all(wanted.map((month) => months.load(month, { afresh: !only, look })));
      if (!current()) return null;
      // Dropped while they were read, by a change of the Spoiler Guard: what is on screen may name what it hides now.
      if (!showRange(start, end) && !again) return await fetchCalendarEvents(start, end, "missing", true);
      return again || changed.some(Boolean);
    } catch (error) {
      (error instanceof TypeError ? console.warn : console.error)(`${logPrefix} Failed to fetch calendar events:`, error);
      if (!current()) return null;
      // (A look for more that nobody answered is no news: the next one follows, or the next read says so.)
      if (only === "look" && isAway(error)) return false;
      // What is on screen stays, under the notice; a range that was never read says so instead of looking empty.
      if (!isAway(error)) months.refused();
      if (months.stays(start, end) && showRange(start, end)) state.notUpdated = JE.t("calendar_load_failed");
      else { state.events = []; state.error = JE.t(errorStatus(error) === 401 ? "error_signed_out" : "calendar_load_failed"); }
      return null;
    }
  }

  // Once-per-session dedup so a permanently-misconfigured instance doesn't toast on every
  // calendar refresh. Self-heals: when an error stops appearing the memo entry is dropped
  // so a future reoccurrence re-toasts.
  const _toastedCalendarErrors = new Set();
  function surfaceCalendarErrors(errors: InstanceError[] | undefined) {
    if (!Array.isArray(errors) || errors.length === 0) {
      // All previously-failing instances have recovered — drop the memo so future errors re-toast.
      _toastedCalendarErrors.clear();
      return;
    }
    const seenThisTick = new Set();
    errors.forEach(function(err) {
      const key = [err.source, err.instanceName, err.reason].join("|");
      seenThisTick.add(key);
      if (_toastedCalendarErrors.has(key)) return;
      _toastedCalendarErrors.add(key);
      if (typeof JE?.toast === "function") {
        JE.toast(isUncheckedTitles(err) ? escapeHtml(uncheckedTitlesText(JE.t)) : isUntoldFailure(err) ? escapeHtml(JE.t("calendar_unavailable")) : JE.t("calendar_instance_failed", {
          source: escapeHtml(err.source || "Arr"), name: escapeHtml(err.instanceName || JE.t("requests_unknown")), reason: escapeHtml(err.reason),
        }), undefined, { failed: true });
      }
      console.warn(err.code ? `${logPrefix} ${err.reason}` : `${logPrefix} ${err.source || "Arr"} instance "${err.instanceName}" error: ${err.reason}`);
    });
    // Drop memo entries for errors that didn't reappear — lets future occurrences re-toast.
    Array.from(_toastedCalendarErrors).forEach(function(k) {
      if (!seenThisTick.has(k)) _toastedCalendarErrors.delete(k);
    });
  }

  /** How long the caller's requests count as fresh: going through the months does not read them each time. */
  const REQUESTS_FRESH_MS = 10_000;
  let requestsReadAt = 0;
  /** When the server said which titles these are. */
  let requestsSaidAt = 0;
  /** The name of the requested titles among what the browser keeps. */
  const REQUESTED = "calendar requested";

  async function fetchUserRequests() {
    if (!JE.pluginConfig?.JellyseerrEnabled) {
      state.requestedItems = new Set();
      state.requestedLoaded = true;
      state.requestedLoading = false;
      return;
    }

    state.requestedLoading = true;
    // Same per-user guard: the finally below must not install the previous
    // user's requested-set (or mark it loaded) after a switch.
    const current = lease(ctx, "requests", true), keep = keptPages(JE.live)?.asks(REQUESTED);
    let succeeded = false, noAccount = false, stay = false;
    const requested = new Set<string>();
    const pageSize = 200;
    let page = 1;
    let totalPages = 1;

    try {
      while (page <= totalPages) {
        const skip = (page - 1) * pageSize;
        const query = new URLSearchParams({
          take: String(pageSize),
          skip: String(skip),
          userOnly: "true",
          // Only the type and TMDB id of each request are read below.
          fields: "keys",
        });

        const data = requestsResponse(await JE.core.api.plugin(`/arr/requests?${query.toString()}`));
        if (!current()) return;
        totalPages = data.totalPages || 1;
        (data.requests || []).forEach((req) => {
          const tmdbId = req?.tmdbId;
          const type = (req?.type || "").toLowerCase();
          if (!tmdbId || !type) return;
          requested.add(`${type}:${tmdbId}`);
        });

        page += 1;
      }
      succeeded = true;
    } catch (error) {
      noAccount = errorStatus(error) === 404; // the user has none at Seerr: the one reason for this answer
      if (!noAccount) console.warn(`${logPrefix} Failed to fetch user requests:`, error);
      stay = outlasts(JE.live?.kept, error, requestsSaidAt);
      if (!isAway(error) && current()) keptPages(JE.live)?.forget(REQUESTED);
    } finally {
      if (current()) {
        const refreshed = state.requestedLoaded, known = state.requestedItems, before = state.requestsNotUpdated;
        state.requestsNotUpdated = false;
        state.requestedLoading = false;
        if (succeeded) {
          requestsReadAt = requestsSaidAt = Date.now();
          keep?.([...requested]);
          state.requestedItems = requested;
          state.requestedLoaded = true;
          state.requestError = null;
        } else if (refreshed && stay) {
          state.requestsNotUpdated = true;
        } else {
          state.requestedItems = new Set();
          state.requestedLoaded = false;
          state.requestError = JE.t(noAccount ? "jellyseerr_icon_no_user_tooltip" : "requests_requests_load_failed");
          state.requestsNoAccount = noAccount;
        }
        // A refresh that brought nothing new leaves the page alone.
        const unchanged = refreshed && state.requestedLoaded && before === state.requestsNotUpdated && known.size === state.requestedItems.size && [...state.requestedItems].every((key) => known.has(key));
        if (!unchanged && (state.pageVisible || state._customTabContainer)) {
          renderPage();
        }
      }
      // Stale run: leave the state alone entirely — the reset already
      // cleared the latch, and the current user's own fetch owns it now.
    }
  }

  /** What the user had requested at the last visit counts until it has been read again. */
  function takeRequestedOfBefore() {
    const last = state.requestedLoaded ? undefined : keptPages(JE.live)?.last(REQUESTED);
    if (!last || !Array.isArray(last.value)) return;
    state.requestedItems = new Set(last.value.map(String));
    state.requestedLoaded = true;
    requestsSaidAt = last.at;
  }

  /** The read under way, so the page can wait for the one `prepare` began. */
  let requestsRun: Promise<void> | null = null;
  async function ensureRequestData() {
    if (state.requestedLoaded) return;
    if (!state.requestedLoading) requestsRun = fetchUserRequests();
    await requestsRun;
  }

  /**
   * Has the caller's requests at hand: waits for them the first time, and later reads them again behind the page,
   * which shows the known ones until then.
   */
  async function refreshRequestData() {
    takeRequestedOfBefore();
    if (!state.requestedLoaded) return ensureRequestData();
    if (state.requestedLoading || Date.now() - requestsReadAt < REQUESTS_FRESH_MS) return;
    void fetchUserRequests();
  }

  /** What was read may be wrong now. `shown`: it stays on screen until the calendar has read it again (openRange). */
  function outdate(shown: boolean) {
    requestsReadAt = 0;
    if (shown) months.outdate();
    else months.clear();
  }

  /**
   * Filter events based on active filters
   */
  function filterEvents(events: CalendarEvent[]) {
    // First, filter by monitored status if showUnmonitored is false
    let filteredEvents = events;
    if (!state.settings.showUnmonitored) {
      filteredEvents = events.filter((event) => {
        // Filter out unmonitored items from both Sonarr and Radarr
        return event.monitored !== false;
      });
    }

    // Defense-in-depth: hide events the user cannot access.
    // If user-data was fetched, events with an itemId but no user-data
    // entry are from inaccessible libraries. (Primary filtering is server-side.)
    if (state.settings.filterByLibraryAccess && state.userDataMap && state.userDataMap.size > 0) {
      const checkedEventIds = new Set(state.userDataMap.keys());
      filteredEvents = filteredEvents.filter(
        (event) => !event.itemId || checkedEventIds.has(event.id),
      );
    }

    const getRequestKey = (event: CalendarEvent) => {
      const tmdbId = event?.tmdbId;
      if (!tmdbId) return null;
      const type = event.type === "Series" ? "tv" : "movie";
      return `${type}:${tmdbId}`;
    };

    const isRequestedEvent = (event: CalendarEvent) => {
      const key = getRequestKey(event);
      return key ? state.requestedItems.has(key) : false;
    };

    // Hard-enforced mode: always scope to requested items regardless of interactive filters.
    if (state.settings.forceOnlyRequested) {
      filteredEvents = filteredEvents.filter((event) => isRequestedEvent(event));
    }

    // Then apply user-selected filters
    if (state.activeFilters.size == 0) return filteredEvents;

    const filters = Array.from(state.activeFilters);

      return filteredEvents.filter((event) => {
        const userData = state.userDataMap?.get(event.id);
        const matchesFilter = (filterType: string) => {
          if (filterType === 'Watchlist') return !!userData?.isFavorite;
          if (filterType === 'Watched') return !!userData?.isWatched;
          if (filterType === 'Available') return !!event.hasFile;
          if (filterType === 'Requests') return isRequestedEvent(event);
          return event.releaseType === filterType;
        };

      const matched = state.filterMatchMode === 'all'
        ? filters.every(matchesFilter)
        : filters.some(matchesFilter);

      return state.filterInvert ? !matched : matched;
    });
  }

  /**
   * Group events by date
   */
  function groupEventsByDate(events: CalendarEvent[]) {
    const grouped: Record<string, CalendarEvent[]> = {};

    events.forEach((event) => {
      if (!event.releaseDate) {
        return;
      }
      // Convert UTC timestamp to user's local date
      const date = releaseDate(event.releaseDate);
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      const dateKey = `${year}-${month}-${day}`;

      if (!grouped[dateKey]) {
        grouped[dateKey] = [];
      }

      grouped[dateKey].push(event);
    });

    return grouped;
  }

  /**
   * Search for an item by provider IDs using the server endpoint.
   * @param {Object} event - Calendar event with provider IDs
   * @returns {Promise<string|null>} Item ID or null if not found
   */
  async function searchFromProviders(event: CalendarEvent, options: {preferSeries?: boolean} = {}) {
    const current = lease(ctx);
    const preferSeries = !!options.preferSeries;
    const episodeProviders: Record<string, string> = {};
    const seriesProviders: Record<string, string> = {};
    if (event.episodeImdbId) episodeProviders.Imdb = event.episodeImdbId;
    if (event.episodeTvdbId) episodeProviders.Tvdb = String(event.episodeTvdbId);
    if (event.shokoEpisodeId) episodeProviders["Shoko Episode"] = String(event.shokoEpisodeId);
    if (event.imdbId) seriesProviders.Imdb = event.imdbId;
    if (event.tvdbId) seriesProviders.Tvdb = String(event.tvdbId);
    if (event.tmdbId) seriesProviders.Tmdb = String(event.tmdbId);
    if (event.shokoSeriesId) seriesProviders["Shoko Series"] = String(event.shokoSeriesId);

    const hasEpisodeProviders = Object.keys(episodeProviders).length > 0;
    const hasSeriesProviders = Object.keys(seriesProviders).length > 0;
    if (!hasEpisodeProviders && !hasSeriesProviders) return null;

    try {
      const lookup = async (providers: Record<string, string>, types: string) => {
        const params = new URLSearchParams();
        Object.entries(providers).forEach(([key, value]) => {
          params.append(`providers[${key}]`, value);
        });
        if (types) params.append('types', types);

        try {
          const itemId = await JE.core.api.plugin(`/items/by-providers?${params.toString()}`);
          if (!current()) return null;
          if (itemId == null || itemId === "") return null;
          if (typeof itemId !== "string") throw new Error("Invalid provider lookup response");
          return itemId;
        } catch (error) {
          // "Not found" (the route answers 400 when nothing matches) falls through to the
          // next provider lookup, matching the pre-core `!response.ok` path.
          if (record(error) && (error.status === 400 || error.status === 404)) return null;
          throw error;
        }
      };

      // Constrain each lookup to the item kind it's meant to match, since a
      // provider ID can resolve to more than one item.
      if (hasEpisodeProviders && !preferSeries) {
        const episodeItemId = await lookup(episodeProviders, 'Episode');
        if (episodeItemId) return episodeItemId;
      }

      if (!current()) return null;
      if (hasSeriesProviders) {
        return await lookup(seriesProviders, event.type === 'Movie' ? 'Movie' : 'Series');
      }

      return null;
    } catch (error) {
      console.error(`${logPrefix} Provider search failed:`, error);
      return null;
    }
  }

  P.state = state;
  P.STATUS_COLORS = STATUS_COLORS;
  P.offersFilter = offersFilter;
  P.saveFilters = saveFilters;
  P.setStoredCollapse = setStoredCollapse;
  P.setStoredShowUnmonitored = setStoredShowUnmonitored;
  P.loadSettings = loadSettings;
  P.fetchCalendarEvents = fetchCalendarEvents;
  P.showRange = showRange;
  P.months = months;
  P.ensureRequestData = ensureRequestData;
  P.refreshRequestData = refreshRequestData;
  P.outdate = outdate;
  P.filterEvents = filterEvents;
  P.groupEventsByDate = groupEventsByDate;
  P.searchFromProviders = searchFromProviders;
})();
