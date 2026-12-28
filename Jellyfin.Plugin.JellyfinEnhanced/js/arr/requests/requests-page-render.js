// /js/arr/requests/requests-page-render.js
// Requests Page — full page rendering (downloads/requests/issues sections)
// and the page container shell (split from requests-page.js).
(function () {
  "use strict";

  const JE = window.JellyfinEnhanced;
  JE.internals = JE.internals || {};
  const P = (JE.internals.requestsPage = JE.internals.requestsPage || {});

  const state = P.state;
  const escapeHtml = JE.escapeHtml;
  const translateStatus = P.translateStatus;
  const getDownloadStatuses = P.getDownloadStatuses;
  const getFilteredDownloads = P.getFilteredDownloads;
  const groupDownloads = P.groupDownloads;
  const renderDownloadCard = P.renderDownloadCard;
  const renderRequestCard = P.renderRequestCard;
  const renderIssueCard = P.renderIssueCard;
  const renderHistoryCard = P.renderHistoryCard;
  const renderSeasonPackCard = P.renderSeasonPackCard;
  const clearAvatarObjectUrlCache = P.clearAvatarObjectUrlCache;
  const hydrateAvatarImages = P.hydrateAvatarImages;
  const hydrateExternalLinks = P.hydrateExternalLinks;
  const loadAllData = P.loadAllData;
  const handleRequestAction = P.handleRequestAction;
  const handleRemoveRequest = P.handleRemoveRequest;

  /**
   * Runs a data-action control. Resolved at click time: the handlers live on P, set by later modules.
   * @param {string} action
   * @param {string} [value]
   * @returns {boolean} Whether it was one of this page's actions.
   */
  function runAction(action, value) {
    const handlers = {
      "requests-filter": () => P.filterRequests(value),
      "issues-filter": () => P.filterIssues(value),
      "requests-prev": () => P.prevPage(),
      "requests-next": () => P.nextPage(),
      "issues-prev": () => P.prevIssuesPage(),
      "issues-next": () => P.nextIssuesPage(),
      "history-prev": () => P.prevHistoryPage(),
      "history-next": () => P.nextHistoryPage(),
      "retry": () => loadAllData(),
    };
    if (!Object.hasOwn(handlers, action)) return false;
    handlers[action]();
    return true;
  }

  // Shown in place of a list's empty state when that list failed to load.
  function loadErrorHtml() {
    return JE.core.ui.errorStateHtml(
      JE.t?.("page_load_failed") || "Could not load this. Check the connection and try again.",
      JE.t?.("discovery_retry") || "Try again",
      'data-action="retry"');
  }

  function buildRequestsSection() {
    let html = "";
    // Requests Section
    if (JE.pluginConfig?.JellyseerrEnabled) {
      html += `<div class="je-downloads-section je-requests-section">`;
      const labelRequests = (JE.t && JE.t('requests_requests')) || 'Requests';
      html += `<h2><span class="je-msym-rounded je-section-icon" aria-hidden="true">playlist_add_check</span>${labelRequests}</h2>`;

        // Filter tabs
        const labelAll = (JE.t && JE.t('jellyseerr_discover_all')) || 'All';
        const labelPending = (JE.t && JE.t('jellyseerr_btn_pending')) || 'Pending Approval';
        const labelProcessing = (JE.t && JE.t('jellyseerr_btn_processing')) || 'Processing';
        const labelAvailable = (JE.t && JE.t('jellyseerr_btn_available')) || 'Available';
        const labelComingSoon = (JE.t && JE.t('requests_coming_soon')) || 'Coming Soon';

        html += `
            <div class="je-requests-tabs">
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${state.requestsFilter === "all" ? "active" : ""}" data-action="requests-filter" data-value="all">${labelAll}</button>
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${state.requestsFilter === "pending" ? "active" : ""}" data-action="requests-filter" data-value="pending">${labelPending}</button>
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${state.requestsFilter === "processing" ? "active" : ""}" data-action="requests-filter" data-value="processing">${labelProcessing}</button>
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${state.requestsFilter === "comingsoon" ? "active" : ""}" data-action="requests-filter" data-value="comingsoon">${labelComingSoon}</button>
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${state.requestsFilter === "available" ? "active" : ""}" data-action="requests-filter" data-value="available">${labelAvailable}</button>
            </div>
          `;

      if (state.isLoading && state.requests.length === 0) {
        html += JE.core.ui.skeletonGridHtml(6);
      } else if (state.requestsError) {
        html += loadErrorHtml();
      } else if (state.requests.length === 0) {
        html += `
                    <div class="je-empty-state">
                        <div>${JE.t?.("requests_no_requests_found") || "No requests found"}</div>
                    </div>
                `;
      } else {
        // Apply client-side filtering only for Processing tab (exclude Partially Available)
        let filteredRequests = state.requests;
        if (JE.hiddenContent) filteredRequests = JE.hiddenContent.filterRequestItems(filteredRequests);
        if (state.requestsFilter === "processing") {
          // Exclude "Partially Available" items from Processing tab
          filteredRequests = filteredRequests.filter(item => {
            return item.mediaStatus !== "Partially Available";
          });
        }

        if (filteredRequests.length === 0) {
          html += `
                    <div class="je-empty-state">
                        <div>${JE.t?.("requests_no_requests_found") || "No requests found"}</div>
                    </div>
                `;
        } else {
          html += `<div class="je-downloads-grid je-requests-grid">`;
          filteredRequests.forEach((item) => {
            html += renderRequestCard(item);
          });
          html += `</div>`;

          // Pagination
          if (state.requestsTotalPages > 1) {
            html += `
                        <div class="je-pagination">
                            <button is="emby-button" type="button" class="emby-button" data-action="requests-prev" ${state.requestsPage <= 1 ? "disabled" : ""}><span class="material-icons">chevron_left</span></button>
                            <span>${state.requestsPage} / ${state.requestsTotalPages}</span>
                            <button is="emby-button" type="button" class="emby-button" data-action="requests-next" ${state.requestsPage >= state.requestsTotalPages ? "disabled" : ""}><span class="material-icons">chevron_right</span></button>
                        </div>
                    `;
          }
        }
      }
      html += `</div>`;
    }
    return html;
  }

  function buildIssuesSection() {
    let html = "";
    if (JE.pluginConfig?.JellyseerrEnabled && JE.pluginConfig?.DownloadsPageShowIssues) {
      html += `<div class="je-downloads-section je-issues-section">`;
      const labelIssues = (JE.t && JE.t('jellyseerr_existing_issues')) || 'Issues';
      html += `<h2><span class="je-msym-rounded je-section-icon" aria-hidden="true">warning</span>${labelIssues}</h2>`;

      const labelOpen = (JE.t && JE.t('jellyseerr_issue_open')) || 'Open';
      const labelResolved = (JE.t && JE.t('jellyseerr_issue_resolved')) || 'Resolved';
      html += `
        <div class="je-issues-tabs">
          <button is="emby-button" type="button" class="je-issues-tab emby-button ${state.issuesFilter === "open" ? "active" : ""}" data-action="issues-filter" data-value="open">${labelOpen}</button>
          <button is="emby-button" type="button" class="je-issues-tab emby-button ${state.issuesFilter === "resolved" ? "active" : ""}" data-action="issues-filter" data-value="resolved">${labelResolved}</button>
        </div>
      `;

      if (state.isLoading && state.issues.length === 0) {
        html += JE.core.ui.skeletonGridHtml(6);
      } else if (state.issuesError) {
        html += `
          <div class="je-empty-state">
            <div>${JE.t?.("jellyseerr_load_issues_error") || "Unable to load issues"}</div>
          </div>
        `;
      } else if (state.issues.length === 0) {
        html += `
          <div class="je-empty-state">
            <div>${JE.t?.("jellyseerr_no_issues_yet") || "No issues found"}</div>
          </div>
        `;
      } else {
        html += `<div class="je-downloads-grid je-issues-grid">`;
        state.issues.forEach((issue) => {
          html += renderIssueCard(issue);
        });
        html += `</div>`;

        if (state.issuesTotalPages > 1) {
          html += `
            <div class="je-pagination">
              <button is="emby-button" type="button" class="emby-button" data-action="issues-prev" ${state.issuesPage <= 1 ? "disabled" : ""}><span class="material-icons">chevron_left</span></button>
              <span>${state.issuesPage} / ${state.issuesTotalPages}</span>
              <button is="emby-button" type="button" class="emby-button" data-action="issues-next" ${state.issuesPage >= state.issuesTotalPages ? "disabled" : ""}><span class="material-icons">chevron_right</span></button>
            </div>
          `;
        }
      }

      html += `</div>`;
    }
    return html;
  }

  function buildHistorySection() {
    let html = "";
    // History Section - only shows if enabled and visible to the current user
    if (JE.pluginConfig?.ShowDownloadsInRequests !== false
      && JE.pluginConfig?.DownloadsShowHistory !== false
      && state.historyVisible !== false) {
      html += `<div class="je-downloads-section je-history-section">`;
      const labelHistory = (JE.t && JE.t('requests_history')) || 'History';
      html += `<h2><span class="je-msym-rounded je-section-icon" aria-hidden="true">history</span>${labelHistory}</h2>`;

      if (state.isLoading && state.history.length === 0) {
        html += JE.core.ui.skeletonGridHtml(6);
      } else if (state.historyError) {
        html += loadErrorHtml();
      } else if (state.history.length === 0) {
        const labelNoHistory = (JE.t && JE.t('requests_no_history_found')) || 'No history found';
        html += `
          <div class="je-empty-state">
            <div>${labelNoHistory}</div>
          </div>
        `;
      } else {
        html += `<div class="je-downloads-grid je-history-grid">`;
        state.history.forEach((item) => {
          html += renderHistoryCard(item);
        });
        html += `</div>`;

        if (state.historyTotalPages > 1) {
          html += `
            <div class="je-pagination">
              <button is="emby-button" type="button" class="emby-button" data-action="history-prev" ${state.historyPage <= 1 ? "disabled" : ""}><span class="material-icons">chevron_left</span></button>
              <span>${state.historyPage} / ${state.historyTotalPages}</span>
              <button is="emby-button" type="button" class="emby-button" data-action="history-next" ${state.historyPage >= state.historyTotalPages ? "disabled" : ""}><span class="material-icons">chevron_right</span></button>
            </div>
          `;
        }
      }

      html += `</div>`;
    }
    return html;
  }

  /**
   * The container a render without an explicit target goes to, picked by the
   * surface on screen: the standalone #/downloads page when it is showing (its
   * own #je-downloads-container, never the copy a cached Plugin Pages view may
   * hold); else the Home or Custom Tabs tab container while it is still in the
   * document (Jellyfin keeps the Home view cached and hidden after leaving it,
   * so being connected alone does not mean visible), except on the Plugin
   * Pages route; else the default #je-downloads-container. The tab container
   * is kept while the standalone page shows, so the tab can render into it
   * again; the tab's own remount passes its container explicitly anyway.
   * @returns {HTMLElement|null}
   */
  function activeContainer() {
    if (state.pageVisible) {
      const page = document.getElementById("je-downloads-page");
      const own = page && !page.classList.contains("hide") ? page.querySelector("#je-downloads-container") : null;
      if (own) return own;
    }
    if (state._customTabContainer && document.contains(state._customTabContainer)
      && window.location.hash.indexOf('userpluginsettings') === -1) {
      return state._customTabContainer;
    }
    state._customTabContainer = null;
    return document.getElementById("je-downloads-container");
  }

  /**
   * Render the full page.
   * @param {HTMLElement} [targetContainer] - Optional container to render into
   *   (used by custom-tab mode to avoid duplicate-ID conflicts). Without one,
   *   the surface on screen decides (activeContainer).
   */
  function renderPage(targetContainer) {
    let container;
    if (targetContainer) {
      state._customTabContainer = targetContainer;
      container = targetContainer;
    } else {
      container = activeContainer();
      if (!container) return;
    }

    // The page's title row, the same on every JE page; its refresh reloads every section.
    let html = JE.core.ui.pageHeaderHtml({
      title: JE.t?.("requests_requests") || "Requests",
      icon: "download",
      // Busy comes from state, not the button: a reload re-renders the page and replaces the button.
      actionsHtml: JE.core.ui.refreshButtonHtml(JE.t?.("common_refresh") || "Refresh",
        state.refreshing ? 'aria-busy="true"' : ''),
    });

    // Active Downloads Section - only shows if ShowDownloadsInRequests is enabled
    const showDownloads = JE.pluginConfig?.ShowDownloadsInRequests !== false;

    if (showDownloads) {
      html += `<div class="je-downloads-section je-active-downloads-section">`;
      const labelActiveDownloads = (JE.t && JE.t('requests_downloads')) || 'Downloads';

    html += `<h2><span class="je-msym-rounded je-section-icon" aria-hidden="true">download</span>${labelActiveDownloads}</h2>`;

    // Controls first, whatever the queue looks like: a picked status keeps All and its own tab on screen
    // (also while loading or empty), and an open search keeps its toggle so it can be closed.
    const picked = state.downloadsActiveTab !== "all";
    const statuses = state.downloads.length > 0 ? getDownloadStatuses() : [];
    // A refresh can empty the selected status (its rows moved on, or that instance failed this time).
    // Keep the selection, and its tab with a count of 0; nothing here changes what the user picked.
    if (picked && !statuses.some(([status]) => status === state.downloadsActiveTab)) {
      statuses.push([state.downloadsActiveTab, 0]);
    }
    const showSearchBar = state.downloads.length > 0 || state.downloadsSearchVisible;
    const showTabs = statuses.length > 1 || picked || state.downloadsSearchVisible;

    if (showTabs || (showSearchBar && state.downloadsSearchVisible)) {
      html += `<div class="je-downloads-controls">`;

      if (showTabs) {
        // Calculate total count from grouped downloads
        const totalGroupedCount = statuses.reduce((sum, [_, count]) => sum + count, 0);

        html += `<div class="je-downloads-tabs">`;
        html += `<button is="emby-button" type="button" class="je-downloads-tab emby-button ${picked ? "" : "active"}" data-tab="all">
          <span>${escapeHtml(translateStatus("All"))}</span>
          <span class="je-downloads-tab-count">${totalGroupedCount}</span>
        </button>`;

        for (const [status, count] of statuses) {
          html += `<button is="emby-button" type="button" class="je-downloads-tab emby-button ${state.downloadsActiveTab === status ? "active" : ""}" data-tab="${escapeHtml(status)}">
            <span>${escapeHtml(translateStatus(status))}</span>
            <span class="je-downloads-tab-count">${count}</span>
          </button>`;
        }

        // Add search icon button after tabs
        if (showSearchBar) {
          html += `<button class="je-downloads-search-toggle ${state.downloadsSearchVisible ? 'active' : ''}">
            <span class="material-icons">search</span>
          </button>`;
        }

        html += `</div>`;
      }

      // Render search input if visible
      if (showSearchBar && state.downloadsSearchVisible) {
        html += `<div class="je-downloads-search-container">
          <span class="material-icons je-downloads-search-icon">search</span>
          <input type="text" class="je-downloads-search-input" value="${escapeHtml(state.downloadsSearchQuery)}" autofocus>
        </div>`;
      }

      html += `</div>`;
    }

    if (state.isLoading && state.downloads.length === 0) {
      html += JE.core.ui.skeletonGridHtml(6);
    } else if (state.downloadsError) {
      html += loadErrorHtml();
    } else if (state.downloads.length === 0) {
      const labelNoActiveDownloads = (JE.t && JE.t('requests_no_active_downloads')) || 'No active downloads';
      html += `
        <div class="je-empty-state">
          <div>${labelNoActiveDownloads}</div>
        </div>
      `;
    } else {
      // Get filtered downloads
      const filteredDownloads = getFilteredDownloads();

      if (filteredDownloads.length === 0) {
        const labelNoMatches = (JE.t && JE.t('requests_no_downloads_found')) || 'No downloads found';
        html += `
          <div class="je-empty-state">
            <div>${labelNoMatches}</div>
          </div>
        `;
      } else {
        // Group downloads (collapse season packs)
        const groupedDownloads = groupDownloads(filteredDownloads);

        html += `<div class="je-downloads-grid">`;
        for (const group of groupedDownloads) {
          if (group.type === "seasonPack") {
            html += renderSeasonPackCard(group);
          } else {
            html += renderDownloadCard(group.item);
          }
        }
        html += `</div>`;
      }
    }

    html += `</div>`;
    }

    html += buildRequestsSection();
    html += buildIssuesSection();
    html += buildHistorySection();

    // A poll that found nothing new builds the same markup: keep the DOM (and its focus, hover,
    // loaded images and hydrated avatars) instead of tearing it down and rebuilding it.
    if (container._jeLastHtml === html && container.firstElementChild) return;
    container._jeLastHtml = html;

    // Rebuilding drops keyboard focus; remember which control had it so it can be put back. A control is
    // found again by what it is (its tag, classes and data-/aria- attributes, which carry the request id),
    // never by its position: a download appearing above would otherwise hand focus to another request's
    // Approve or Decline. If it is gone, focus stays where the browser leaves it.
    const focusables = 'button, a[href], input, select';
    // Classes that only show a passing state (the refresh spinner) are left out of the key.
    const keyOf = (el) => el.tagName + '|' + el.className.replace(/\bje-page-refresh-spin\b/, '').trim() + '|' + [...el.attributes]
      .filter((a) => /^(data-|aria-label$|href$|title$)/.test(a.name)).map((a) => a.name + '=' + a.value).join('&');
    const focusedKey = container.contains(document.activeElement) && document.activeElement.matches(focusables)
      ? keyOf(document.activeElement) : null;

    clearAvatarObjectUrlCache();
    container.innerHTML = html; // existing pattern from upstream — html built from escapeHtml'd values
    hydrateAvatarImages(container);
    hydrateExternalLinks(container);

    if (focusedKey) {
      const next = [...container.querySelectorAll(focusables)].find((el) => keyOf(el) === focusedKey);
      if (next && !next.matches('.je-downloads-search-input')) next.focus({ preventScroll: true });
    }

    // The title row's refresh button: busy (aria-busy, spinning) until the reload settles. The state
    // lives in state.refreshing, so every render on the way draws it, and the button is never disabled,
    // so keyboard focus stays on it. Clicks while busy do nothing.
    const refreshBtn = container.querySelector('.je-page-topbar .je-page-refresh');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', (e) => {
        e.preventDefault();
        if (state.refreshing) return;
        state.refreshing = true;
        Promise.resolve(loadAllData()).catch(() => { /* each section shows its own error */ }).finally(() => {
          state.refreshing = false;
          renderPage();
        });
      });
    }

    // Add event listeners for download tabs
    const downloadTabs = container.querySelectorAll('.je-downloads-tab');
    downloadTabs.forEach(tab => {
      tab.addEventListener('click', (e) => {
        e.preventDefault();
        const tabName = tab.getAttribute('data-tab');
        state.downloadsActiveTab = tabName;
        renderPage();
      });
    });

    // Add event listener for search toggle button
    const searchToggle = container.querySelector('.je-downloads-search-toggle');
    if (searchToggle) {
      searchToggle.addEventListener('click', (e) => {
        e.preventDefault();
        state.downloadsSearchVisible = !state.downloadsSearchVisible;
        if (!state.downloadsSearchVisible) {
          state.downloadsSearchQuery = "";
        }
        renderPage();
      });
    }

    // Add event listener for search input with debouncing
    const searchInput = container.querySelector('.je-downloads-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        const query = e.target.value;
        state.downloadsSearchQuery = query;

        // Clear existing timer
        if (state.searchDebounceTimer) {
          clearTimeout(state.searchDebounceTimer);
        }

        // Debounce rendering to avoid losing focus
        state.searchDebounceTimer = setTimeout(() => {
          const currentInput = activeContainer()?.querySelector('.je-downloads-search-input');
          const cursorPosition = currentInput ? currentInput.selectionStart : 0;

          renderPage();

          // Restore focus and cursor position (in the surface on screen, not a cached hidden tab)
          const newInput = activeContainer()?.querySelector('.je-downloads-search-input');
          if (newInput) {
            newInput.focus();
            newInput.setSelectionRange(cursorPosition, cursorPosition);
          }
        }, 300);
      });
    }

    // Add click handlers for cards and watch buttons.
    // This delegated listener is attached to `container`, which persists across
    // renders (see custom-tab reuse of state._customTabContainer and the
    // container.innerHTML rebuild above). renderPage() runs on initial load, on
    // every poll cycle, on tab switches and on search input, so binding here
    // unconditionally stacks a new listener every render. A single Approve/Decline
    // click would then fire once per accumulated listener, firing N approve POSTs
    // (N duplicate Seerr "Request Approved" notifications) and ultimately failing
    // the request. Bind exactly once per container element instead.
    if (!container._jeRequestsActionsBound) {
      container._jeRequestsActionsBound = true;
      container.addEventListener('click', (e) => {
      // Filter tabs, pagination and Try again carry data-action instead of an inline onclick.
      const actionBtn = e.target.closest('[data-action]');
      if (actionBtn && container.contains(actionBtn)) {
        if (runAction(actionBtn.dataset.action, actionBtn.dataset.value)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
      }

      // Handle play/watch button and title clicks. The page-level listener in
      // requests-page-init.js only runs on the standalone page, so a Home or
      // Custom Tabs mount relies on this one.
      const playBtn = e.target.closest('.je-request-watch-btn, .je-request-title-link');
      if (playBtn) {
        e.preventDefault();
        e.stopPropagation();
        const mediaId = playBtn.getAttribute('data-media-id');
        if (mediaId && window.Emby?.Page?.showItem) {
          window.Emby.Page.showItem(mediaId);
        }
        return;
      }

      const approveBtn = e.target.closest('.je-request-approve-btn');
      if (approveBtn) {
        e.preventDefault();
        e.stopPropagation();
        handleRequestAction(approveBtn, 'approve');
        return;
      }

      const optionsBtn = e.target.closest('.je-request-options-btn');
      if (optionsBtn) {
        e.preventDefault();
        e.stopPropagation();
        P.handleApproveWithOptions(optionsBtn);
        return;
      }

      const declineBtn = e.target.closest('.je-request-decline-btn');
      if (declineBtn) {
        e.preventDefault();
        e.stopPropagation();
        handleRequestAction(declineBtn, 'decline');
        return;
      }

      const removeBtn = e.target.closest('.je-request-remove-btn');
      if (removeBtn) {
        e.preventDefault();
        e.stopPropagation();
        handleRemoveRequest(removeBtn);
        return;
      }

      const viewIssueBtn = e.target.closest('.je-issue-view-btn');
      if (viewIssueBtn && !viewIssueBtn.classList.contains('is-disabled')) {
        e.preventDefault();
        e.stopPropagation();
        const tmdbId = viewIssueBtn.getAttribute('data-issue-tmdb-id');
        const mediaType = viewIssueBtn.getAttribute('data-issue-media-type');
        const title = viewIssueBtn.getAttribute('data-issue-title') || '';
        const backdropUrl = viewIssueBtn.getAttribute('data-issue-backdrop') || null;
        if (tmdbId && mediaType && JE.jellyseerrIssueReporter?.showReportModal) {
          JE.jellyseerrIssueReporter.showReportModal(tmdbId, title, mediaType, backdropUrl, null);
        }
        return;
      }

      // Handle card clicks to navigate to item
      const card = e.target.closest('.je-download-card, .je-request-card, .je-issue-card');
      if (card) {
        const mediaId = card.getAttribute('data-media-id');
        if (mediaId && window.Emby?.Page?.showItem) {
          window.Emby.Page.showItem(mediaId);
        }
      }
      });
    }
  }

  /**
   * Create the downloads page container with proper Jellyfin page structure
   */
  function createPageContainer() {
    let page = document.getElementById("je-downloads-page");
    if (!page) {
      page = document.createElement("div");
      page.id = "je-downloads-page";
      // Use Jellyfin's page classes for proper integration
      page.className = "page type-interior mainAnimatedPage hide";
      // Data attributes for header/back button integration
      page.setAttribute("data-title", JE.t?.("requests_requests") || "Requests");
      page.setAttribute("data-backbutton", "true");
      page.setAttribute("data-url", "#/downloads");
      page.setAttribute("data-type", "custom");
      page.innerHTML = `
        <div data-role="content">
          <div class="content-primary je-downloads-page">
            <div id="je-downloads-container" style="padding-top: 5em;"></div>
          </div>
        </div>
      `;

      const mainContent = document.querySelector(".mainAnimatedPages");
      if (mainContent) {
        mainContent.appendChild(page);
      } else {
        document.body.appendChild(page);
      }
    }
    return page;
  }

  const SECTIONS = {
    requests: { selector: ".je-requests-section", build: buildRequestsSection },
    issues: { selector: ".je-issues-section", build: buildIssuesSection },
    history: { selector: ".je-history-section", build: buildHistorySection },
  };

  /**
   * Re-render one list in place (after its filter or page changed), leaving the
   * rest of the page, with its loaded images, untouched.
   * @param {"requests"|"issues"|"history"} name
   */
  function renderSection(name) {
    const container = activeContainer();
    const current = container?.querySelector(SECTIONS[name].selector);
    if (!current) {
      renderPage();
      return;
    }

    // The page no longer matches the last full render.
    container._jeLastHtml = null;
    const template = document.createElement("template");
    template.innerHTML = SECTIONS[name].build();
    const next = template.content.firstElementChild;
    if (!next) {
      current.remove();
      return;
    }
    current.replaceWith(next);
    hydrateAvatarImages(next);
    hydrateExternalLinks(next);
  }

  P.renderPage = renderPage;
  P.activeContainer = activeContainer;
  P.renderSection = renderSection;
  P.createPageContainer = createPageContainer;
})();
