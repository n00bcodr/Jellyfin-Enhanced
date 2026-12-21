import type { Dependencies, Group, List } from "./types";

import { runtime } from './runtime';
import { errorStateHtml } from '../shared/page-chrome';
export function install(deps: Dependencies) {
  const {JE, P, host, ctx, getApi} = deps;
  const life = runtime(deps);
  if(life.installed.has('render'))return;
  life.installed.add('render');

  



  const state = P.state;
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
   * Runs a data-action control (upstream c930a60b: these replaced inline onclick handlers). Resolved at click time:
   * the handlers live on P, set by later modules.
   * @returns Whether it was one of this page's actions.
   */
  function runAction(action: string, value: string | undefined): boolean {
    const handlers: Record<string, () => unknown> = {
      "requests-filter": () => P.filterRequests(value || "all"),
      "issues-filter": () => P.filterIssues(value || ""),
      "requests-prev": () => P.prevPage(),
      "requests-next": () => P.nextPage(),
      "issues-prev": () => P.prevIssuesPage(),
      "issues-next": () => P.nextIssuesPage(),
      "history-prev": () => P.prevHistoryPage(),
      "history-next": () => P.nextHistoryPage(),
      "retry": () => loadAllData(),
    };
    const handler = Object.prototype.hasOwnProperty.call(handlers, action) ? handlers[action] : undefined;
    if (!handler) return false;
    handler();
    return true;
  }

  // Shown in place of a list's empty state when that list failed to load, with Try again (upstream 87c20b8c): the
  // shared error state, whose button follows the text colour and runs from the delegated data-action handler
  // (upstream c930a60b, which replaced 8859de47's tab-button look).
  function loadErrorHtml(message: string): string {
    return errorStateHtml(message, JE.t?.("discovery_retry") || "Try again", 'data-action="retry"');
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
        html += loadErrorHtml(JE.t?.("requests_requests_load_failed") || "Unable to load requests");
      } else if (state.requests.length === 0) {
        html += `
                    <div class="je-empty-state">
                        <div>${JE.t?.("requests_no_requests_found") || "No requests found"}</div>
                    </div>
                `;
      } else {
        // Apply client-side filtering only for Processing tab (exclude Partially Available)
        let filteredRequests = state.requests;
        const hiddenContent = ctx.peer('hiddenContent');
        if (hiddenContent) filteredRequests = hiddenContent.filterRequestItems(filteredRequests);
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
        html += loadErrorHtml(JE.t?.("requests_history_load_failed") || "Unable to load history");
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
   * Render the full page.
   * @param {HTMLElement} [targetContainer] - Optional container to render into
   *   (used by custom-tab mode to avoid duplicate-ID conflicts).
   */
  /** What the last rebuild wrote, and where. */
  let shown: { container: HTMLElement; html: string; first: ChildNode | null } | null = null;
  const FOCUSABLE = 'button, a[href], input, select';
  /** What a control is: its tag, classes and the data-, aria-label, href and title attributes that name its request. */
  const focusKey = (el: Element) => el.tagName + '|' + el.className + '|' + [...el.attributes]
    .filter((a) => /^(data-|aria-label$|href$|title$)/.test(a.name)).map((a) => a.name + '=' + a.value).join('&');
  function renderPage(targetContainer?: HTMLElement) {
    let container: HTMLElement|null;
    if (targetContainer) {
      state._customTabContainer = targetContainer;
      container = targetContainer;
    } else if (state._customTabContainer && document.contains(state._customTabContainer)
      && window.location.hash.indexOf('userpluginsettings') === -1) {
      // Re-use stored custom tab container, but not on Plugin Pages route
      container = state._customTabContainer;
    } else {
      state._customTabContainer = null;
      container = document.getElementById("je-downloads-container");
      if (!container) return;
    }

    let html = "";

    // Active Downloads Section - only shows if ShowDownloadsInRequests is enabled
    const showDownloads = JE.pluginConfig?.ShowDownloadsInRequests !== false;

    if (showDownloads) {
      html += `<div class="je-downloads-section je-active-downloads-section" style="margin-top: 2em;">`;
      const labelActiveDownloads = (JE.t && JE.t('requests_downloads')) || 'Downloads';

    html += `
      <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 1em;">
        <h2 style="margin: 0.5em 0 0 0;"><span class="je-msym-rounded je-section-icon" aria-hidden="true">download</span>${labelActiveDownloads}</h2>
        <button class="je-refresh-btn emby-button" style="background: transparent; border: 1px solid rgba(255,255,255,0.3); color: inherit; padding: 0.5em; border-radius: 10px; cursor: pointer; display: flex; align-items: center; gap: 0.5em; opacity: 0.8; transition: all 0.2s;">
          <span class="material-icons" style="font-size: 18px;">refresh</span>
        </button>
      </div>
    `;

    if (state.isLoading && state.downloads.length === 0) {
      html += JE.core.ui.skeletonGridHtml(6);
    } else if (state.downloadsError) {
      html += loadErrorHtml(JE.t?.("requests_downloads_load_failed") || "Unable to load downloads");
    } else if (state.downloads.length === 0) {
      const labelNoActiveDownloads = (JE.t && JE.t('requests_no_active_downloads')) || 'No active downloads';
      html += `
        <div class="je-empty-state">
          <div>${labelNoActiveDownloads}</div>
        </div>
      `;
    } else {
      // Get statuses and pagination info
      const statuses = getDownloadStatuses();
      const showSearchBar = state.downloads.length > 0; // Show search when there are any downloads

      // Render tabs and search
      if (statuses.length > 1 || showSearchBar) {
        html += `<div class="je-downloads-controls">`;

        // Render tabs if there are multiple statuses
        if (statuses.length > 0) {
          // Calculate total count from grouped downloads
          const totalGroupedCount = statuses.reduce((sum, [_, count]) => sum + count, 0);

          html += `<div class="je-downloads-tabs">`;
          html += `<button is="emby-button" type="button" class="je-downloads-tab emby-button ${state.downloadsActiveTab === "all" ? "active" : ""}" data-tab="all">
            <span>${translateStatus("All")}</span>
            <span class="je-downloads-tab-count">${totalGroupedCount}</span>
          </button>`;

          for (const [status, count] of statuses) {
            html += `<button is="emby-button" type="button" class="je-downloads-tab emby-button ${state.downloadsActiveTab === status ? "active" : ""}" data-tab="${JE.escapeHtml(status)}">
              <span>${JE.escapeHtml(translateStatus(status))}</span>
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
            <input type="text" class="je-downloads-search-input" value="${JE.escapeHtml(state.downloadsSearchQuery)}" autofocus>
          </div>`;
        }

        html += `</div>`;
      }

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

    // Unchanged data leaves the page as it is: a rebuild drops focus, typed text and the element under the pointer.
    if (shown && shown.container === container && shown.html === html && shown.first && container.firstChild === shown.first) return;
    const active = document.activeElement;
    const caret = active instanceof HTMLInputElement && active.classList.contains('je-downloads-search-input') && container.contains(active)
      ? [active.selectionStart, active.selectionEnd] as const : null;
    // Rebuilding drops keyboard focus: remember which control had it so it can be put back (upstream c930a60b). A
    // control is found again by what it is (its tag, classes and data-/aria- attributes, which carry the request id),
    // never by its position: a download appearing above would otherwise hand focus to another request's Approve or
    // Decline. If it is gone, focus stays where the browser leaves it.
    const focusedKey = !caret && active instanceof HTMLElement && container.contains(active) && active.matches(FOCUSABLE) ? focusKey(active) : null;
    clearAvatarObjectUrlCache();
    container.innerHTML = html; // existing pattern from upstream — html built from escapeHtml'd values
    shown = { container, html, first: container.firstChild };
    hydrateAvatarImages(container);
    hydrateExternalLinks(container);
    // The search box was rebuilt under the user's typing: give it back its focus and caret.
    const search = caret ? container.querySelector<HTMLInputElement>('.je-downloads-search-input') : null;
    if (search && caret) { search.focus(); search.setSelectionRange(caret[0], caret[1]); }
    if (focusedKey) {
      const next = [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].find((el) => focusKey(el) === focusedKey);
      if (next) next.focus({ preventScroll: true });
    }

    // Add event listener for refresh button
    const refreshBtn = container.querySelector('.je-refresh-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', (e) => {
        e.preventDefault();

        // Add visual feedback
        const icon = refreshBtn.querySelector<HTMLElement>('.material-icons');
        if (icon) {
          icon.style.animation = 'spin 1s linear';
          setTimeout(() => {
            icon.style.animation = '';
          }, 1000);
        }

        loadAllData();
      });
    }

    // Add event listeners for download tabs
    const downloadTabs = container.querySelectorAll('.je-downloads-tab');
    downloadTabs.forEach(tab => {
      tab.addEventListener('click', (e) => {
        e.preventDefault();
        const tabName = tab.getAttribute('data-tab');
        state.downloadsActiveTab = tabName || "all";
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
    const searchInput = container.querySelector<HTMLInputElement>('.je-downloads-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        const lease=life.capture();
        const query = searchInput.value;
        state.downloadsSearchQuery = query;

        // Clear existing timer
        if (state.searchDebounceTimer) {
          clearTimeout(state.searchDebounceTimer);
        }

        // Debounce rendering; renderPage keeps the search box's focus and caret.
        state.searchDebounceTimer = setTimeout(() => {
          if(!lease.current())return;
          renderPage();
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
    if (!container.dataset.jeRequestsActionsBound) {
      container.dataset.jeRequestsActionsBound = "true";
      container.addEventListener('click', (e) => {
      if (!(e.target instanceof Element)) return;
      // Filter tabs, pagination and Try again carry data-action instead of an inline onclick.
      const actionBtn = e.target.closest<HTMLElement>('[data-action]');
      if (actionBtn && container.contains(actionBtn) && runAction(actionBtn.dataset.action || '', actionBtn.dataset.value)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      // Handle play/watch button clicks
      const playBtn = e.target.closest('.je-request-watch-btn');
      if (playBtn) {
        e.preventDefault();
        e.stopPropagation();
        const mediaId = playBtn.getAttribute('data-media-id');
        if (mediaId && host.Emby?.Page?.showItem) {
          host.Emby.Page.showItem(mediaId);
        }
        return;
      }

      const approveBtn = e.target.closest<HTMLButtonElement>('.je-request-approve-btn');
      if (approveBtn) {
        e.preventDefault();
        e.stopPropagation();
        handleRequestAction(approveBtn, 'approve');
        return;
      }

      const declineBtn = e.target.closest<HTMLButtonElement>('.je-request-decline-btn');
      if (declineBtn) {
        e.preventDefault();
        e.stopPropagation();
        handleRequestAction(declineBtn, 'decline');
        return;
      }

      const removeBtn = e.target.closest<HTMLButtonElement>('.je-request-remove-btn');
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
        const issueReporter = ctx.peer('jellyseerrIssueReporter');
        if (tmdbId && mediaType && issueReporter?.showReportModal) {
          issueReporter.showReportModal(tmdbId, title, mediaType, null, null);
        }
        return;
      }

      // Handle card clicks to navigate to item
      const card = e.target.closest('.je-download-card, .je-request-card, .je-issue-card');
      if (card) {
        const mediaId = card.getAttribute('data-media-id');
        if (mediaId && host.Emby?.Page?.showItem) {
          host.Emby.Page.showItem(mediaId);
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
  function renderSection(name: List) {
    const container = state._customTabContainer && document.contains(state._customTabContainer)
      && window.location.hash.indexOf('userpluginsettings') === -1
      ? state._customTabContainer
      : document.getElementById("je-downloads-container");
    const current = container?.querySelector(SECTIONS[name].selector);
    if (!current) {
      renderPage();
      return;
    }

    // The page no longer matches the last full render: the next one rebuilds.
    shown = null;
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
  P.renderSection = renderSection;
  P.createPageContainer = createPageContainer;

}
