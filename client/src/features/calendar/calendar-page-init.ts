import { invalidate, lifetime, disposeCalendar } from './lifetime';
import { calendarHost } from './host';
import { liveFeature } from '../shared/live-feature';
import { opensAtAddress, restoreView, shownView, viewBehind } from '../shared/standalone-page';
import { calendarStandalone } from './standalone';
// /js/arr/calendar/calendar-page-init.js
// Calendar Page — initialization, page show/hide
// and the public JE.calendarPage surface (split from calendar-page.js).
// The navigation-watcher fallback interval is tracked with JE.core.lifecycle.
(function () {
  "use strict";

  const { JE, ctx, P } = calendarHost();

  const state = P.state;
  const injectStyles = P.injectStyles;
  const loadSettings = P.loadSettings;
  const createPageContainer = P.createPageContainer;
  const renderPage = P.renderPage;
  const loadAllData = P.loadAllData;
  const openRange = P.openRange;
  const isShown = P.isShown;
  const handleEventClick = P.handleEventClick;

  // Feature-scoped resource registry (interval fallback, unsubscribe fns).
  const lifecycle = JE.core.lifecycle.register('arr-calendar-page');

  const page = calendarStandalone(JE);
  /** Another feature's setting: whether there are requests to mark. */
  const REQUESTS = ['JellyseerrEnabled'];

  const logPrefix = '🪼 Jellyfin Enhanced: Calendar Page:';

  /** The calendar's modules follow its settings for as long as it is on (calendar-page-entry.ts has the link and the address). */
  const initialize = liveFeature(JE, {
    name: 'calendar-page', answers: true, words: true,
    config: ['CalendarPageEnabled', 'CalendarFirstDayOfWeek', 'CalendarTimeFormat', 'CalendarHighlightFavorites', 'CalendarHighlightWatchedSeries',
      'CalendarFilterByLibraryAccess', 'CalendarShowOnlyRequested', 'CalendarForceOnlyRequested', 'ShokoUrl', 'ShokoUrlMappings', ...REQUESTS],
    settings: ['calendarDefaultViewMode', 'calendarDisplayMode'],
    enabled: page.enabled,
    start(undo) {
      lifetime(ctx).initialized = true;
      undo(lifecycle);
      lifecycle.track(() => { disposeCalendar(ctx); });
      undo(hidePage);
      injectStyles(false);
      loadSettings();
      // Months read before the guard changed may name what it now hides.
      lifecycle.addListener(window, 'je:spoiler-state-changed', () => { P.months.clear(); });
      // Arr Search added a title or changed what is monitored: what is known of the months may lack it.
      lifecycle.addListener(document, 'je-arr-touched', (event) => {
        if (event instanceof CustomEvent && /^(?:auto|grab)$/.test(String(event.detail?.write))) return; // (A search or a download changes no date.)
        P.months.outdate();
        if (isShown()) void openRange();
      });
      lifecycle.addListener(document, "viewshow", handleViewShow);
      lifecycle.addListener(document, "click", handleNavClick);
      lifecycle.addListener(document, "click", handleEventClick);
      startLocationWatcher();
      // Check location on init
      handleNavigation();
      console.log(`${logPrefix} Calendar page module initialized`);
      return change => { P.takeOver(change, isShown()); };
    }
  });

  // Use event-based navigation detection (pushState/hashchange/popstate via je:navigate)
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

    // Tracked with the feature lifecycle so teardownAll() can dispose it.
    state.locationUnsubscribe = lifecycle.track(
      JE.helpers?.onNavigate
        ? JE.helpers.onNavigate(check)
        : (() => {
            const t = setInterval(check, 150);
            return () => clearInterval(t);
          })(),
    );
  }

  function stopLocationWatcher() {
    if (state.locationUnsubscribe) {
      lifecycle.untrack(state.locationUnsubscribe);
      state.locationUnsubscribe();
      state.locationUnsubscribe = null;
    }
  }

  /**
   * Show page
   */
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
          detail: { type: "interior" },
        }),
      );
    }

    view.classList.remove("hide");

    view.dispatchEvent(
      new CustomEvent("viewshow", {
        bubbles: true,
        detail: {
          type: "custom",
          isRestored: false,
          options: {},
        },
      }),
    );

    view.dispatchEvent(
      new CustomEvent("pageshow", {
        bubbles: true,
        detail: {},
      }),
    );

    // Only load data once (guard against showPage retries)
    if (!state.isLoading) {
      void openRange();
    }
  }

  /**
   * Hide page
   */
  function hidePage() {
    if (!state.pageVisible) return;
    invalidate(ctx);

    const page = document.getElementById("je-calendar-page");
    if (page) {
      page.classList.add("hide");
      page.dispatchEvent(
        new CustomEvent("viewhide", {
          bubbles: true,
          detail: { type: "custom" },
        }),
      );
    }

    // Restore the previous page if Jellyfin's router hasn't already shown another page
    if (state.previousPage && !shownView("je-calendar-page")) {
      restoreView(state.previousPage, page);
    }

    state.pageVisible = false;
    state.previousPage = null;
    stopLocationWatcher();
  }

  /**
   * Handle navigation
   */
  function handleNavigation() {
    const hash = window.location.hash;
    const path = window.location.pathname;
    if (hash === "#/calendar" || path === "/calendar") {
      showPage();
    } else if (state.pageVisible) {
      hidePage();
    }
  }

  /**
   * Handle viewshow events
   */
  function handleViewShow(e: Event) {
    const targetPage = e.target instanceof Element ? e.target : null;
    if (!targetPage || targetPage.id === "je-calendar-page") return;
    if (state.pageVisible) hidePage();
    // Jellyfin's router answers an in-app visit to our route with "Page not found"; once that has shown, show ours over it as a full load does.
    queueMicrotask(handleNavigation);
  }

  /**
   * Handle nav click
   */
  function handleNavClick(e: Event) {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (!state.pageVisible) return;

    const btn = target.closest<HTMLElement>(".headerTabs button, .navMenuOption, .headerButton");
    if (btn && !btn.classList.contains("je-nav-calendar-item")) {
      hidePage();
    }
  }

  /**
   * Render content for custom tabs (without page state management).
   * @param {HTMLElement} [targetContainer] - Optional container element to
   *   render into, avoiding global getElementById lookups.
   * @param again The container still holds what an earlier visit drew, which is then only corrected.
   */
  function renderForCustomTab(targetContainer?: HTMLElement, again = false) {
    if (state._customTabContainer !== targetContainer) invalidate(ctx);
    injectStyles();
    if (!targetContainer || !again) targetContainer?.replaceChildren();
    state._customTabContainer = targetContainer ?? null;
    void openRange();
  }

  // Export to JE namespace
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
