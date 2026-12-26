import { releaseDate } from './domain';
import { calendarHost } from './host';
import { notUpdatedHtml } from '../shared/last-shown';
import { pageHeader, refreshButton } from '../shared/page-chrome';
import type { Drawn } from '../shared/patch-html';
import { createDays, day, drawMarkup, markup, type CalendarView, type Day } from './calendar-days';
import type { CalendarEvent } from './types';
// /js/arr/calendar/calendar-page-render-views.js
// Calendar Page — month/week/day/agenda view rendering, legend, sidebar
// collapse and the full page shell (split from calendar-page.js).
(function () {
  "use strict";

  const { JE, ctx, P } = calendarHost();

  const state = P.state;
  const STATUS_COLORS = P.STATUS_COLORS;
  const filterEvents = P.filterEvents;
  const groupEventsByDate = P.groupEventsByDate;
  const getRangeForView = P.getRangeForView;
  const getDaysInMonth = P.getDaysInMonth;
  const getFirstDayOfMonth = P.getFirstDayOfMonth;
  const isTodayDate = P.isTodayDate;
  const formatRangeLabel = P.formatRangeLabel;
  const formatHourLabel = P.formatHourLabel;
  const locale = P.locale;
  /** The weekdays' short names in the language chosen in Jellyfin Enhanced, Sunday first (1 Feb 2026 was one). */
  const weekdayNames = () => {
    const name = new Intl.DateTimeFormat(locale(), { weekday: 'short' });
    return Array.from({ length: 7 }, (_, index) => name.format(new Date(2026, 1, 1 + index)));
  };
  const renderEvent = P.renderEvent;
  const renderAgendaEvent = P.renderAgendaEvent;
  const renderCardItems = P.renderCardItems;
  const compareEventsWithinDay = P.compareEventsWithinDay;
  const collapseEpisodes = P.collapseEpisodes;

  function getDefaultSidebarCollapsed() {
    if (window.matchMedia) {
      return window.matchMedia("(max-width: 768px)").matches;
    }

    return false;
  }

  function applySidebarCollapsedState() {
    const sidebar = document.querySelector<HTMLElement>(".je-calendar-sidebar");
    const toggle = document.querySelector<HTMLElement>(".je-calendar-sidebar-toggle");
    if (!sidebar || !toggle) return;

    sidebar.classList.toggle("is-collapsed", !!state.sidebarCollapsed);
    toggle.setAttribute("aria-expanded", state.sidebarCollapsed ? "false" : "true");
  }

  function setSidebarCollapsed(collapsed: boolean) {
    state.sidebarCollapsed = !!collapsed;
    applySidebarCollapsedState();
  }

  function toggleSidebarCollapsed() {
    if (typeof state.sidebarCollapsed !== "boolean") {
      state.sidebarCollapsed = getDefaultSidebarCollapsed();
    }
    setSidebarCollapsed(!state.sidebarCollapsed);
  }

  function updateDisplayModeButtons() {
    const buttons = document.querySelectorAll<HTMLElement>(".je-calendar-mode-btn");
    buttons.forEach((btn) => {
      const mode = btn.dataset.mode;
      btn.classList.toggle("active", mode === state.settings.displayMode);
      btn.setAttribute("aria-pressed", String(mode === state.settings.displayMode));
    });
  }

  const empty = (): CalendarView => ({ html: `<div class="je-calendar-empty">${JE.t("calendar_no_releases")}</div>` });

  // Render month grid view
  function renderMonthView(): CalendarView {
    const anchor = new Date(state.currentDate);
    anchor.setHours(0, 0, 0, 0);
    anchor.setDate(1);

    const daysInMonth = getDaysInMonth(anchor);
    const firstDay = getFirstDayOfMonth(anchor);
    let filteredEvents = filterEvents(state.events);
    const hiddenContent = ctx.peer('hiddenContent');
    if (hiddenContent) filteredEvents = hiddenContent.filterCalendarEvents(filteredEvents);
    const groupedEvents = groupEventsByDate(filteredEvents);
    if (filteredEvents.length === 0) {
      return empty();
    }

    const daysOfWeek = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const firstDayOfWeekIndex = daysOfWeek.indexOf(state.settings.firstDayOfWeek);
    const orderedDaysOfWeek = [...daysOfWeek.slice(firstDayOfWeekIndex), ...daysOfWeek.slice(0, firstDayOfWeekIndex)];

    const names = weekdayNames();
    let html = '<div class="je-calendar-month">';
    html += '<div class="je-calendar-weekdays">';
    orderedDaysOfWeek.forEach((day) => {
      html += `<div class="je-calendar-weekday">${JE.escapeHtml(names[daysOfWeek.indexOf(day)] ?? '')}</div>`;
    });
    html += '</div>';
    html += '<div class="je-calendar-month-grid"></div></div>';

    const days: Day[] = [];
    // The empty places before the 1st count as one, for a narrow screen shows none of them.
    if (firstDay) {
      const place = '<div class="je-calendar-day je-calendar-day-placeholder" style="opacity: 0.3;"></div>';
      days.push(day(`before ${anchor.getFullYear()}-${anchor.getMonth()}`, 0, () => markup(`<div style="display: contents">${place.repeat(firstDay)}</div>`)));
    }

    for (let date = 1; date <= daysInMonth; date++) {
      const year = anchor.getFullYear();
      const month = String(anchor.getMonth() + 1).padStart(2, '0');
      const dayStr = String(date).padStart(2, '0');
      const dateStr = `${year}-${month}-${dayStr}`;

      let dayEvents = groupedEvents[dateStr] || [];
      dayEvents.sort(compareEventsWithinDay);
      dayEvents = collapseEpisodes(dayEvents);

      const dayDate = new Date(year, anchor.getMonth(), date);
      const todayClass = isTodayDate(dayDate) ? " je-calendar-today" : "";
      const weekdayLabel = JE.escapeHtml(names[dayDate.getDay()] ?? '');
      days.push(day(dateStr, dayEvents.length, () => markup(`
        <div class="je-calendar-day${todayClass}">
          <div class="je-calendar-day-header">
            <span class="je-calendar-day-number">${date}</span>
            <span class="je-calendar-month-day-name">${weekdayLabel}</span>
          </div>
          <div class="${state.settings.displayMode === 'cards' ? 'je-calendar-day-cards' : 'je-calendar-events-list'}">
            ${state.settings.displayMode === 'cards' ? renderCardItems(dayEvents) : dayEvents.map((event) => renderEvent(event)).join("")}
          </div>
        </div>
      `)));
    }

    return { html, list: '.je-calendar-month-grid', days };
  }

  // Render week grid view
  function renderWeekView(): CalendarView {
    const { start } = getRangeForView(state.currentDate, "week");
    let filteredEvents = filterEvents(state.events);
    const hiddenContent = ctx.peer('hiddenContent');
    if (hiddenContent) filteredEvents = hiddenContent.filterCalendarEvents(filteredEvents);
    const groupedEvents = groupEventsByDate(filteredEvents);
    if (filteredEvents.length === 0) {
      return empty();
    }

    const names = weekdayNames();
    const days: Day[] = [];

    for (let i = 0; i < 7; i++) {
      const date = new Date(start);
      date.setDate(start.getDate() + i);
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const dayNum = String(date.getDate()).padStart(2, '0');
      const dateKey = `${year}-${month}-${dayNum}`;
      let dayEvents = groupedEvents[dateKey] || [];
      dayEvents.sort(compareEventsWithinDay);
      dayEvents = collapseEpisodes(dayEvents);

      const todayClass = isTodayDate(date) ? " je-calendar-today" : "";
      days.push(day(dateKey, dayEvents.length, () => markup(`
        <div class="je-calendar-day${todayClass}">
          <div class="je-calendar-day-header">
            <span class="je-calendar-day-number">${date.getDate()}</span>
            <span class="je-calendar-day-name">${JE.escapeHtml(names[date.getDay()] ?? '')}</span>
          </div>
          <div class="${state.settings.displayMode === 'cards' ? 'je-calendar-day-cards' : 'je-calendar-events-list'}">
            ${state.settings.displayMode === 'cards' ? renderCardItems(dayEvents) : dayEvents.map((event) => renderEvent(event)).join("")}
          </div>
        </div>
      `)));
    }

    return { html: '<div class="je-calendar-grid"></div>', list: '.je-calendar-grid', days };
  }

  // Render agenda list view
  function renderAgendaView(): CalendarView {
    let filteredEvents = filterEvents(state.events);
    const hiddenContent = ctx.peer('hiddenContent');
    if (hiddenContent) filteredEvents = hiddenContent.filterCalendarEvents(filteredEvents);
    const groupedEvents = groupEventsByDate(filteredEvents);
    const dates = Object.keys(groupedEvents).sort();

    if (dates.length === 0) {
      return empty();
    }

    const days = dates.map((dateKey): Day => {
      const [year = '0', month = '1', date = '1'] = dateKey.split('-');
      const dateObj = new Date(parseInt(year), parseInt(month) - 1, parseInt(date));
      const dateLabel = (options: Intl.DateTimeFormatOptions) => dateObj.toLocaleDateString(locale(), options);

      let dayEvents = groupedEvents[dateKey] || [];
      dayEvents.sort(compareEventsWithinDay);
      dayEvents = collapseEpisodes(dayEvents);

      return day(dateKey, dayEvents.length, () => markup(`
        <div class="je-calendar-agenda-row">
          <div class="je-calendar-agenda-date">
            <div>${dateLabel({ weekday: 'short' })}, ${dateLabel({ month: 'short', day: 'numeric' })}</div>
          </div>
          <div class="je-calendar-agenda-events">
            ${dayEvents.map((event) => renderAgendaEvent(event)).join("")}
          </div>
        </div>
      `));
    });

    return { html: '<div class="je-calendar-agenda"></div>', list: '.je-calendar-agenda', days };
  }

  function renderDayView(): CalendarView {
    let filteredEvents = filterEvents(state.events);
    const hiddenContent = ctx.peer('hiddenContent');
    if (hiddenContent) filteredEvents = hiddenContent.filterCalendarEvents(filteredEvents);
    const groupedEvents = groupEventsByDate(filteredEvents);
    const current = new Date(state.currentDate);
    const dateKey = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, '0')}-${String(current.getDate()).padStart(2, '0')}`;
    let dayEvents = groupedEvents[dateKey] || [];
    dayEvents.sort(compareEventsWithinDay);
      dayEvents = collapseEpisodes(dayEvents);

    if (dayEvents.length === 0) {
      return empty();
    }

    if (state.settings.displayMode === "cards") {
      return { html: `
        <div class="je-calendar-dayline je-calendar-day-cards">
          ${renderCardItems(dayEvents)}
        </div>
      ` };
    }

    const groups = { allDay: [] as CalendarEvent[], hours: new Map<number, CalendarEvent[]>() };
    dayEvents.forEach((event) => {
      const date = releaseDate(event.releaseDate);
      if (Number.isNaN(date.getTime())) {
        groups.allDay.push(event);
        return;
      }
      const hasTime = !(date.getHours() === 0 && date.getMinutes() === 0);
      if (!hasTime) {
        groups.allDay.push(event);
        return;
      }
      const hour = date.getHours();
      if (!groups.hours.has(hour)) groups.hours.set(hour, []);
      groups.hours.get(hour)?.push(event);
    });

    let html = '<div class="je-calendar-day-hours">';

    for (let hour = 0; hour < 24; hour += 1) {
      const hourEvents = groups.hours.get(hour);
      if (!hourEvents || hourEvents.length === 0) continue;
      const hourClass = state.settings.displayMode === 'cards'
        ? 'je-calendar-hour-events je-calendar-day-cards'
        : 'je-calendar-hour-events';
      html += `
        <div class="je-calendar-hour-row">
          <div class="je-calendar-hour-label">${formatHourLabel(hour)}</div>
          <div class="${hourClass}">
            ${state.settings.displayMode === 'cards' ? renderCardItems(hourEvents) : hourEvents.map((event) => renderEvent(event)).join("")}
          </div>
        </div>
      `;
    }

    // Rendered after the timed hour rows — date-only events (anime) sort after
    // time-stamped events landing on the same day.
    const allDayLabel = JE.t?.("calendar_all_day") || "All day";
    if (groups.allDay.length) {
      const allDayEvents = groups.allDay;
      const allDayClass = state.settings.displayMode === 'cards'
        ? 'je-calendar-hour-events je-calendar-day-cards'
        : 'je-calendar-hour-events';
      html += `
        <div class="je-calendar-hour-row">
          <div class="je-calendar-hour-label">${allDayLabel}</div>
          <div class="${allDayClass}">
            ${state.settings.displayMode === 'cards' ? renderCardItems(allDayEvents) : allDayEvents.map((event) => renderEvent(event)).join("")}
          </div>
        </div>
      `;
    }

    html += "</div>";
    return { html };
  }

  const retryButton = () => `<button type="button" class="je-calendar-nav-btn je-calendar-nav-today" onclick="window.JellyfinEnhanced.calendarPage.refresh(); event.stopPropagation();">${JE.t("calendar_retry")}</button>`;

  /** Whether the caller's requests decide what is shown. */
  const byRequests = () => state.settings.forceOnlyRequested || state.activeFilters.has("Requests");
  /** What stands over the days when they, or the requests they are picked by, could not be read again. */
  function notUpdated(): string | null {
    if (state.isLoading || (!state.events.length && state.error) || (byRequests() && state.requestError)) return null;
    return state.notUpdated ?? (byRequests() && state.requestsNotUpdated ? JE.t("requests_requests_load_failed") : null);
  }

  // Render calendar based on current view mode
  function renderCalendar(): CalendarView {
    if ((state.error && !state.events.length) || (state.requestError && byRequests())) {
      const retry = !state.error && state.requestsNoAccount ? "" : retryButton();
      return { html: `<div class="je-calendar-error" role="alert">${JE.escapeHtml(state.error || state.requestError || "")}${retry}</div>` };
    }
    if (state.viewMode === "week") return renderWeekView();
    if (state.viewMode === "agenda") return renderAgendaView();
    if (state.viewMode === "day") return renderDayView();
    return renderMonthView();
  }

  // Render color legend
  function renderLegend() {

    const hasActiveFilters = state.activeFilters.size > 0;
    const toggle = (look: string, pressed: boolean, call: string, color: string, icon: string, label: string) =>
      `<button type="button" class="je-calendar-legend-item ${look}" aria-pressed="${pressed}" onclick="window.JellyfinEnhanced.calendarPage.${call}; event.stopPropagation();">
          <span class="je-msym-rounded" aria-hidden="true" style="${color ? `color: ${color}; ` : ''}font-size: 18px;">${icon}</span>
          <span>${label}</span>
        </button>`;
    const filter = (type: string, color: string, icon: string, label: string) => {
      const on = state.activeFilters.has(type);
      return toggle(on ? 'active' : hasActiveFilters ? 'inactive' : '', on, `toggleFilter('${type}')`, color, icon, label);
    };

    const showRequestsFilter = !!JE.pluginConfig?.JellyseerrEnabled && !state.settings.forceOnlyRequested;
    const requestsLegend = showRequestsFilter ? filter('Requests', '#6f63f2', 'download', JE.t?.("requests_requests") || "Requests") : "";
    const watchlistLegend = state.settings.highlightFavorites
      ? filter('Watchlist', "#ffd700; font-variation-settings: 'FILL' 1", 'bookmark', JE.t("calendar_watchlist")) : "";
    const watchedLegend = state.settings.highlightWatchedSeries ? filter('Watched', '#64b5f6', 'visibility', JE.t("calendar_watched")) : "";

    const hasTwoFilters = state.activeFilters.size >= 2;
    const { showUnmonitored, collapseEpisodes } = state.settings;
    const unmonitoredLegend = toggle(`je-calendar-unmonitored-toggle ${showUnmonitored ? 'active' : hasActiveFilters ? 'inactive' : ''}`, !!showUnmonitored,
      'toggleShowUnmonitored()', '#ff9800', showUnmonitored ? 'visibility' : 'visibility_off', JE.t?.("calendar_include_unmonitored") || "Unmonitored");
    const collapseLegend = toggle(collapseEpisodes ? 'active' : '', !!collapseEpisodes,
      'toggleCollapseEpisodes()', '', collapseEpisodes ? 'unfold_less' : 'unfold_more', JE.t("calendar_collapse_episodes"));
    const modeButton = (mode: string, label: string) =>
      `<button type="button" class="je-calendar-filter-btn ${state.filterMatchMode === mode ? 'active' : ''}" aria-pressed="${state.filterMatchMode === mode}" data-filter-mode="${mode}" ${hasTwoFilters ? '' : 'disabled aria-disabled="true"'}>${label}</button>`;
    const filterControls = `
      <div class="je-calendar-filter-controls">
        <div class="je-calendar-filter-toggle ${hasTwoFilters ? '' : 'is-disabled'}" role="group" aria-label="${JE.escapeHtml(JE.t("calendar_filter_mode"))}">
          ${modeButton('any', JE.t("calendar_filter_any"))}
          ${modeButton('all', JE.t("calendar_filter_all"))}
        </div>
        <button type="button" class="je-calendar-filter-invert ${state.filterInvert ? 'active' : ''} ${hasActiveFilters ? '' : 'is-disabled'}" aria-pressed="${!!state.filterInvert}" data-filter-invert="true" ${hasActiveFilters ? '' : 'disabled aria-disabled="true"'}>${JE.t("calendar_filter_not")}</button>
      </div>`;

    return `
      <div class="je-calendar-legend">
        ${filterControls}
        ${filter('CinemaRelease', STATUS_COLORS.CinemaRelease, 'local_movies', JE.t("calendar_cinema_release"))}
        ${filter('DigitalRelease', STATUS_COLORS.DigitalRelease, 'ondemand_video', JE.t("calendar_digital_release"))}
        ${filter('PhysicalRelease', STATUS_COLORS.PhysicalRelease, 'album', JE.t("calendar_physical_release"))}
        ${filter('Episode', STATUS_COLORS.Episode, 'tv_guide', JE.t("calendar_episode"))}
        ${JE.pluginConfig?.ShokoConfigured ? filter('Anime', STATUS_COLORS.Anime, 'animation', JE.t("calendar_anime")) : ""}
        ${filter('Available', '#4caf50', 'check_circle', JE.t?.("jellyseerr_btn_available") || "Available")}
        ${requestsLegend}
        ${watchlistLegend}
        ${watchedLegend}
        ${unmonitoredLegend}
        ${collapseLegend}
      </div>
    `;
  }

  // Create or get page container element
  function createPageContainer() {
    let page = document.getElementById("je-calendar-page");
    if (!page) {
      page = document.createElement("div");
      page.id = "je-calendar-page";
      page.className = "page type-interior mainAnimatedPage hide";
      page.setAttribute("data-title", JE.t("calendar_title"));
      page.setAttribute("data-backbutton", "true");
      page.setAttribute("data-url", "#/calendar");
      page.setAttribute("data-type", "custom");
      page.innerHTML = `
        <div data-role="content">
          <div class="content-primary je-calendar-page">
            <div id="je-calendar-container" style="padding-top: 5em; padding-left: 0.5em; padding-right: 0.5em;"></div>
          </div>
        </div>
      `;

      const mainContent = document.querySelector<HTMLElement>(".mainAnimatedPages");
      if (mainContent) {
        mainContent.appendChild(page);
      } else {
        document.body.appendChild(page);
      }
    }

    return page;
  }

  /** The loading blocks in the shape of the view that is coming: up to seven days beside each other, or a list. */
  function loadingBlocks(): [number, { minWidth: string; height: string; label: string }] {
    const label = JE.t("calendar_loading");
    if (state.viewMode === "month" || state.viewMode === "week") {
      return [state.viewMode === "month" ? 35 : 7, { minWidth: "max(150px, 12%)", height: "20em", label }];
    }
    return [8, { minWidth: "100%", height: "6em", label }];
  }

  /** The page's name and Refresh, which stay for as long as the page is in the same place and language. */
  let titleRow: { text: string; row: HTMLElement } | null = null;
  function drawTitle(anew: boolean): HTMLElement {
    const text = JE.t("calendar_title");
    if (!anew && titleRow?.text === text) return titleRow.row;
    const row = pageHeader({ title: text, icon: "calendar_today" }, refreshButton(JE.t("common_refresh"), () => P.loadAllData()));
    if (!anew) titleRow?.row.replaceWith(row);
    titleRow = { text, row };
    return row;
  }
  /** What the page shows below that, and where: its head with the buttons, then the place of the days with the filters beside it. */
  let drawn: { container: HTMLElement; parts: Drawn[] } | null = null;
  const daysShown = createDays();
  // The page has been emptied (calendar-page-data.ts): nothing of the user before is kept or drawn later.
  JE.session?.onUserChange('calendar-page-days', () => { drawn = null; daysShown.clear(); });
  /** How many days stand beside each other, at most (calendar-page.css). */
  const columns = () => (state.viewMode === "agenda" ? 1 : window.innerWidth > 1340 ? 7 : Math.max(1, Math.floor(window.innerWidth / 158)));
  /** What a control does, or which title it belongs to: the same in the next drawing of the page. */
  const controlKey = (el: HTMLElement) => [el.getAttribute("onclick") ?? el.classList[0],
    // (The arrow of a group stands in its first episode when it is folded, in its last one when it is not.)
    el.dataset.groupKey ?? el.closest<HTMLElement>("[data-event-id]")?.dataset.eventId, el.dataset.mode, el.dataset.filterMode].join("|");

  /** When a control of the page has the focus: gives it to the same control of the new drawing, or else to "Today". */
  function focusedControl(container: HTMLElement) {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || active === container || !container.contains(active)) return null;
    const key = controlKey(active);
    return () => {
      const controls = [...container.querySelectorAll<HTMLElement>("button, a[href], [tabindex]")];
      const same = controls.find((el) => controlKey(el) === key) ?? controls.find((el) => el.classList.contains("je-calendar-nav-today"));
      same?.focus({ preventScroll: true });
    };
  }

  /**
   * Render the full page.
   * @param {HTMLElement} [targetContainer] - Optional container to render into
   *   (used by custom-tab mode to avoid duplicate-ID conflicts).
   * What is on screen already is left alone: its pictures, scroll position and focus stay.
   */
  function renderPage(targetContainer?: HTMLElement) {
    syncPageModeClasses();
    let container;
    if (targetContainer) {
      state._customTabContainer = targetContainer;
      container = targetContainer;
    } else if (state._customTabContainer && document.contains(state._customTabContainer)
      && window.location.hash.indexOf('userpluginsettings') === -1) {
      // Re-use stored custom tab container, but not on Plugin Pages route
      container = state._customTabContainer;
    } else {
      state._customTabContainer = null;
      const page = createPageContainer();
      container = document.getElementById("je-calendar-container");
      if (!page || !container) return;
    }

    if (typeof state.sidebarCollapsed !== "boolean") {
      state.sidebarCollapsed = getDefaultSidebarCollapsed();
    }

    const head = `
      <div class="je-calendar-header">
        <h2 class="je-calendar-title">${formatRangeLabel()}</h2>
        <div class="je-calendar-actions je-calendar-actions-center">
          <div class="je-calendar-nav">
            <div class="je-calendar-nav-group">
              <button class="je-calendar-nav-btn" onclick="window.JellyfinEnhanced.calendarPage.shiftPeriod('prev'); event.stopPropagation();" aria-label="${JE.escapeHtml(JE.t("header_previous_page"))}">‹</button>
              <button class="je-calendar-nav-btn je-calendar-nav-today" onclick="window.JellyfinEnhanced.calendarPage.goToday(); event.stopPropagation();">${JE.t("calendar_today")}</button>
              <button class="je-calendar-nav-btn" onclick="window.JellyfinEnhanced.calendarPage.shiftPeriod('next'); event.stopPropagation();" aria-label="${JE.escapeHtml(JE.t("header_next_page"))}">›</button>
            </div>
          </div>
        </div>
        <div class="je-calendar-actions je-calendar-actions-right">
          <div class="je-calendar-nav">
            <button class="je-calendar-view-btn ${state.viewMode === 'day' ? 'active' : ''}" aria-pressed="${state.viewMode === 'day'}" onclick="window.JellyfinEnhanced.calendarPage.setViewMode('day'); event.stopPropagation();">${JE.t?.("calendar_day") || "Day"}</button>
            <button class="je-calendar-view-btn ${state.viewMode === 'week' ? 'active' : ''}" aria-pressed="${state.viewMode === 'week'}" onclick="window.JellyfinEnhanced.calendarPage.setViewMode('week'); event.stopPropagation();">${JE.t("calendar_week")}</button>
            <button class="je-calendar-view-btn ${state.viewMode === 'month' ? 'active' : ''}" aria-pressed="${state.viewMode === 'month'}" onclick="window.JellyfinEnhanced.calendarPage.setViewMode('month'); event.stopPropagation();">${JE.t("calendar_month")}</button>
            <button class="je-calendar-view-btn ${state.viewMode === 'agenda' ? 'active' : ''}" aria-pressed="${state.viewMode === 'agenda'}" onclick="window.JellyfinEnhanced.calendarPage.setViewMode('agenda'); event.stopPropagation();">${JE.t("calendar_agenda")}</button>
            <div class="je-calendar-mode-toggle ${state.viewMode === 'agenda' ? 'is-disabled' : ''}" role="group" aria-label="${JE.escapeHtml(JE.t("calendar_display_mode"))}">
              <button type="button" class="je-calendar-mode-btn ${state.settings.displayMode === 'list' ? 'active' : ''}" title="${JE.escapeHtml(JE.t("calendar_display_list"))}" aria-label="${JE.escapeHtml(JE.t("calendar_display_list"))}" data-mode="list" aria-pressed="${state.settings.displayMode === 'list'}" ${state.viewMode === 'agenda' ? 'disabled aria-disabled="true"' : ''}>
                <span class="material-icons" aria-hidden="true">view_list</span>
              </button>
              <button type="button" class="je-calendar-mode-btn ${state.settings.displayMode === 'backdrop' ? 'active' : ''}" title="${JE.escapeHtml(JE.t("calendar_display_backdrop"))}" aria-label="${JE.escapeHtml(JE.t("calendar_display_backdrop"))}" data-mode="backdrop" aria-pressed="${state.settings.displayMode === 'backdrop'}" ${state.viewMode === 'agenda' ? 'disabled aria-disabled="true"' : ''}>
                <span class="material-icons" aria-hidden="true">image</span>
              </button>
              <button type="button" class="je-calendar-mode-btn ${state.settings.displayMode === 'cards' ? 'active' : ''}" title="${JE.escapeHtml(JE.t("calendar_display_cards"))}" aria-label="${JE.escapeHtml(JE.t("calendar_display_cards"))}" data-mode="cards" aria-pressed="${state.settings.displayMode === 'cards'}" ${state.viewMode === 'agenda' ? 'disabled aria-disabled="true"' : ''}>
                <span class="material-icons" aria-hidden="true">view_module</span>
              </button>
            </div>
          </div>
        </div>
      </div>`;
    const view: CalendarView = state.isLoading ? { html: JE.core.ui.skeletonGridHtml(...loadingBlocks()) } : renderCalendar();
    const body = `
        <div class="je-calendar-layout">
          <div class="je-calendar-main">
            ${notUpdatedHtml(notUpdated(), retryButton())}${view.html}
          </div>
          <aside class="je-calendar-sidebar${state.sidebarCollapsed ? " is-collapsed" : ""}">
            <button type="button" class="je-calendar-sidebar-toggle" aria-expanded="${state.sidebarCollapsed ? "false" : "true"}" aria-controls="je-calendar-sidebar-content" aria-label="${JE.escapeHtml(JE.t("discovery_filters"))}">
              <span class="material-icons je-calendar-sidebar-toggle-icon" aria-hidden="true">expand_more</span>
            </button>
            <div class="je-calendar-sidebar-content" id="je-calendar-sidebar-content">
              ${renderLegend().replace('je-calendar-legend"', 'je-calendar-legend je-calendar-legend-vertical"')}
            </div>
          </aside>
        </div>`;
    const was = drawn?.container === container && drawn.parts.every(({ live }) => live.parentNode === container) ? drawn.parts : [];
    const again = focusedControl(container);
    const parts = [markup(head), markup(body)].map((part, index) => drawMarkup(part, was[index]));
    drawn = { container, parts };
    const title = drawTitle(!was.length);
    if (!was.length) container.replaceChildren(title, ...parts.map(({ live }) => live));
    const list = view.list && container.querySelector<HTMLElement>(view.list);
    if (list && view.days) daysShown.show(list, view.days, columns(), state.viewMode === "agenda" ? "list" : state.settings.displayMode || "list");
    else daysShown.clear();
    // (What stays keeps the focus. A control that went, or moved with its day, has lost it.)
    if (!container.contains(document.activeElement)) again?.();

    if (parts[1] !== was[1]) applySidebarCollapsedState();
  }

  function syncPageModeClasses() {
    const nodes = document.querySelectorAll<HTMLElement>(".je-calendar-page, .content-primary.je-calendar-page");
    if (!nodes.length) return;
    nodes.forEach((node) => {
      node.classList.remove("je-view-day", "je-view-week", "je-view-month", "je-view-agenda");
      node.classList.remove("je-display-list", "je-display-backdrop", "je-display-cards");
      if (state.viewMode) {
        node.classList.add(`je-view-${state.viewMode}`);
      }
      if (state.settings.displayMode) {
        node.classList.add(`je-display-${state.settings.displayMode}`);
      }
    });
  }

  P.updateDisplayModeButtons = updateDisplayModeButtons;
  P.toggleSidebarCollapsed = toggleSidebarCollapsed;
  P.renderPage = renderPage;
  P.syncPageModeClasses = syncPageModeClasses;
  P.createPageContainer = createPageContainer;
})();
