(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/generated-shared/stub/client/src/features/downloads/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/downloads/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "downloadsHost");

  // client/generated-shared/stub/client/src/features/downloads/runtime.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/downloads/runtime");
  var export02 = /* @__PURE__ */ sharedExport(shared2, "runtime");

  // client/src/features/shared/page-chrome.ts
  var CSS_ID = "je-page-chrome-css";
  var CSS = `
.je-page-topbar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 20px; }
.je-page-title { font-size: 24px; font-weight: 700; }
.je-page-refresh { background: none; border: 0; cursor: pointer; color: inherit; opacity: 0.75; padding: 8px; border-radius: 50%; display: flex; align-items: center; justify-content: center; }
.je-page-refresh:hover:not(:disabled), .je-page-refresh:focus-visible { opacity: 1; background: color-mix(in srgb, currentColor 10%, transparent); }
.je-page-refresh:disabled { cursor: default; }
.je-page-refresh .material-icons { font-size: 22px; }
.je-page-refresh.je-page-refresh-spin .material-icons { animation: je-page-spin 0.8s linear infinite; }
@keyframes je-page-spin { to { transform: rotate(360deg); } }
.je-page-state { text-align: center; padding: 32px 16px; font-size: 15px; opacity: 0.7; }
.je-page-state button { margin-top: 12px; background: none; color: inherit; border: 1px solid color-mix(in srgb, currentColor 30%, transparent); border-radius: 6px; padding: 6px 16px; cursor: pointer; font: inherit; }
.je-page-state button:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
@media (max-width: 600px) { .je-page-topbar { margin-bottom: 14px; } .je-page-title { font-size: 20px; } }
@media (prefers-reduced-motion: reduce) { .je-page-refresh.je-page-refresh-spin .material-icons { animation: none; } }
`;
  function escapeText(value) {
    return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }
  function ensurePageChromeCss() {
    if (document.getElementById(CSS_ID)) return;
    const style = document.createElement("style");
    style.id = CSS_ID;
    style.textContent = CSS;
    document.head.appendChild(style);
  }
  function errorStateHtml(text, retryLabel, retryAttrs = "") {
    ensurePageChromeCss();
    const button = retryLabel ? `<div><button type="button" ${retryAttrs}>${escapeText(retryLabel)}</button></div>` : "";
    return `<div class="je-page-state" role="alert">${escapeText(text)}${button}</div>`;
  }

  // client/src/features/downloads/render.ts
  function install(deps) {
    const { JE, P, host, ctx, getApi } = deps;
    const life = export02(deps);
    if (life.installed.has("render")) return;
    life.installed.add("render");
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
    function runAction(action, value) {
      const handlers = {
        "requests-filter": () => P.filterRequests(value || "all"),
        "issues-filter": () => P.filterIssues(value || ""),
        "requests-prev": () => P.prevPage(),
        "requests-next": () => P.nextPage(),
        "issues-prev": () => P.prevIssuesPage(),
        "issues-next": () => P.nextIssuesPage(),
        "history-prev": () => P.prevHistoryPage(),
        "history-next": () => P.nextHistoryPage(),
        "retry": () => loadAllData()
      };
      const handler = Object.prototype.hasOwnProperty.call(handlers, action) ? handlers[action] : void 0;
      if (!handler) return false;
      handler();
      return true;
    }
    function loadErrorHtml(message) {
      return errorStateHtml(message, JE.t?.("discovery_retry") || "Try again", 'data-action="retry"');
    }
    function buildRequestsSection() {
      let html = "";
      if (JE.pluginConfig?.JellyseerrEnabled) {
        html += `<div class="je-downloads-section je-requests-section">`;
        const labelRequests = JE.t && JE.t("requests_requests") || "Requests";
        html += `<h2><span class="je-msym-rounded je-section-icon" aria-hidden="true">playlist_add_check</span>${labelRequests}</h2>`;
        const labelAll = JE.t && JE.t("jellyseerr_discover_all") || "All";
        const labelPending = JE.t && JE.t("jellyseerr_btn_pending") || "Pending Approval";
        const labelProcessing = JE.t && JE.t("jellyseerr_btn_processing") || "Processing";
        const labelAvailable = JE.t && JE.t("jellyseerr_btn_available") || "Available";
        const labelComingSoon = JE.t && JE.t("requests_coming_soon") || "Coming Soon";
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
          let filteredRequests = state.requests;
          const hiddenContent = ctx.peer("hiddenContent");
          if (hiddenContent) filteredRequests = hiddenContent.filterRequestItems(filteredRequests);
          if (state.requestsFilter === "processing") {
            filteredRequests = filteredRequests.filter((item) => {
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
        const labelIssues = JE.t && JE.t("jellyseerr_existing_issues") || "Issues";
        html += `<h2><span class="je-msym-rounded je-section-icon" aria-hidden="true">warning</span>${labelIssues}</h2>`;
        const labelOpen = JE.t && JE.t("jellyseerr_issue_open") || "Open";
        const labelResolved = JE.t && JE.t("jellyseerr_issue_resolved") || "Resolved";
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
      if (JE.pluginConfig?.ShowDownloadsInRequests !== false && JE.pluginConfig?.DownloadsShowHistory !== false && state.historyVisible !== false) {
        html += `<div class="je-downloads-section je-history-section">`;
        const labelHistory = JE.t && JE.t("requests_history") || "History";
        html += `<h2><span class="je-msym-rounded je-section-icon" aria-hidden="true">history</span>${labelHistory}</h2>`;
        if (state.isLoading && state.history.length === 0) {
          html += JE.core.ui.skeletonGridHtml(6);
        } else if (state.historyError) {
          html += loadErrorHtml(JE.t?.("requests_history_load_failed") || "Unable to load history");
        } else if (state.history.length === 0) {
          const labelNoHistory = JE.t && JE.t("requests_no_history_found") || "No history found";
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
    let shown = null;
    const FOCUSABLE = "button, a[href], input, select";
    const focusKey = (el) => el.tagName + "|" + el.className + "|" + [...el.attributes].filter((a) => /^(data-|aria-label$|href$|title$)/.test(a.name)).map((a) => a.name + "=" + a.value).join("&");
    function renderPage(targetContainer) {
      let container;
      if (targetContainer) {
        state._customTabContainer = targetContainer;
        container = targetContainer;
      } else if (state._customTabContainer && document.contains(state._customTabContainer) && window.location.hash.indexOf("userpluginsettings") === -1) {
        container = state._customTabContainer;
      } else {
        state._customTabContainer = null;
        container = document.getElementById("je-downloads-container");
        if (!container) return;
      }
      let html = "";
      const showDownloads = JE.pluginConfig?.ShowDownloadsInRequests !== false;
      if (showDownloads) {
        html += `<div class="je-downloads-section je-active-downloads-section" style="margin-top: 2em;">`;
        const labelActiveDownloads = JE.t && JE.t("requests_downloads") || "Downloads";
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
          const labelNoActiveDownloads = JE.t && JE.t("requests_no_active_downloads") || "No active downloads";
          html += `
        <div class="je-empty-state">
          <div>${labelNoActiveDownloads}</div>
        </div>
      `;
        } else {
          const statuses = getDownloadStatuses();
          const showSearchBar = state.downloads.length > 0;
          if (statuses.length > 1 || showSearchBar) {
            html += `<div class="je-downloads-controls">`;
            if (statuses.length > 0) {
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
              if (showSearchBar) {
                html += `<button class="je-downloads-search-toggle ${state.downloadsSearchVisible ? "active" : ""}">
              <span class="material-icons">search</span>
            </button>`;
              }
              html += `</div>`;
            }
            if (showSearchBar && state.downloadsSearchVisible) {
              html += `<div class="je-downloads-search-container">
            <span class="material-icons je-downloads-search-icon">search</span>
            <input type="text" class="je-downloads-search-input" value="${JE.escapeHtml(state.downloadsSearchQuery)}" autofocus>
          </div>`;
            }
            html += `</div>`;
          }
          const filteredDownloads = getFilteredDownloads();
          if (filteredDownloads.length === 0) {
            const labelNoMatches = JE.t && JE.t("requests_no_downloads_found") || "No downloads found";
            html += `
          <div class="je-empty-state">
            <div>${labelNoMatches}</div>
          </div>
        `;
          } else {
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
      if (shown && shown.container === container && shown.html === html && shown.first && container.firstChild === shown.first) return;
      const active = document.activeElement;
      const caret = active instanceof HTMLInputElement && active.classList.contains("je-downloads-search-input") && container.contains(active) ? [active.selectionStart, active.selectionEnd] : null;
      const focusedKey = !caret && active instanceof HTMLElement && container.contains(active) && active.matches(FOCUSABLE) ? focusKey(active) : null;
      clearAvatarObjectUrlCache();
      container.innerHTML = html;
      shown = { container, html, first: container.firstChild };
      hydrateAvatarImages(container);
      hydrateExternalLinks(container);
      const search = caret ? container.querySelector(".je-downloads-search-input") : null;
      if (search && caret) {
        search.focus();
        search.setSelectionRange(caret[0], caret[1]);
      }
      if (focusedKey) {
        const next = [...container.querySelectorAll(FOCUSABLE)].find((el) => focusKey(el) === focusedKey);
        if (next) next.focus({ preventScroll: true });
      }
      const refreshBtn = container.querySelector(".je-refresh-btn");
      if (refreshBtn) {
        refreshBtn.addEventListener("click", (e) => {
          e.preventDefault();
          const icon = refreshBtn.querySelector(".material-icons");
          if (icon) {
            icon.style.animation = "spin 1s linear";
            setTimeout(() => {
              icon.style.animation = "";
            }, 1e3);
          }
          loadAllData();
        });
      }
      const downloadTabs = container.querySelectorAll(".je-downloads-tab");
      downloadTabs.forEach((tab) => {
        tab.addEventListener("click", (e) => {
          e.preventDefault();
          const tabName = tab.getAttribute("data-tab");
          state.downloadsActiveTab = tabName || "all";
          renderPage();
        });
      });
      const searchToggle = container.querySelector(".je-downloads-search-toggle");
      if (searchToggle) {
        searchToggle.addEventListener("click", (e) => {
          e.preventDefault();
          state.downloadsSearchVisible = !state.downloadsSearchVisible;
          if (!state.downloadsSearchVisible) {
            state.downloadsSearchQuery = "";
          }
          renderPage();
        });
      }
      const searchInput = container.querySelector(".je-downloads-search-input");
      if (searchInput) {
        searchInput.addEventListener("input", (e) => {
          const lease = life.capture();
          const query = searchInput.value;
          state.downloadsSearchQuery = query;
          if (state.searchDebounceTimer) {
            clearTimeout(state.searchDebounceTimer);
          }
          state.searchDebounceTimer = setTimeout(() => {
            if (!lease.current()) return;
            renderPage();
          }, 300);
        });
      }
      if (!container.dataset.jeRequestsActionsBound) {
        container.dataset.jeRequestsActionsBound = "true";
        container.addEventListener("click", (e) => {
          if (!(e.target instanceof Element)) return;
          const actionBtn = e.target.closest("[data-action]");
          if (actionBtn && container.contains(actionBtn) && runAction(actionBtn.dataset.action || "", actionBtn.dataset.value)) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          const playBtn = e.target.closest(".je-request-watch-btn");
          if (playBtn) {
            e.preventDefault();
            e.stopPropagation();
            const mediaId = playBtn.getAttribute("data-media-id");
            if (mediaId && host.Emby?.Page?.showItem) {
              host.Emby.Page.showItem(mediaId);
            }
            return;
          }
          const approveBtn = e.target.closest(".je-request-approve-btn");
          if (approveBtn) {
            e.preventDefault();
            e.stopPropagation();
            handleRequestAction(approveBtn, "approve");
            return;
          }
          const declineBtn = e.target.closest(".je-request-decline-btn");
          if (declineBtn) {
            e.preventDefault();
            e.stopPropagation();
            handleRequestAction(declineBtn, "decline");
            return;
          }
          const removeBtn = e.target.closest(".je-request-remove-btn");
          if (removeBtn) {
            e.preventDefault();
            e.stopPropagation();
            handleRemoveRequest(removeBtn);
            return;
          }
          const viewIssueBtn = e.target.closest(".je-issue-view-btn");
          if (viewIssueBtn && !viewIssueBtn.classList.contains("is-disabled")) {
            e.preventDefault();
            e.stopPropagation();
            const tmdbId = viewIssueBtn.getAttribute("data-issue-tmdb-id");
            const mediaType = viewIssueBtn.getAttribute("data-issue-media-type");
            const title = viewIssueBtn.getAttribute("data-issue-title") || "";
            const issueReporter = ctx.peer("jellyseerrIssueReporter");
            if (tmdbId && mediaType && issueReporter?.showReportModal) {
              issueReporter.showReportModal(tmdbId, title, mediaType, null, null);
            }
            return;
          }
          const card = e.target.closest(".je-download-card, .je-request-card, .je-issue-card");
          if (card) {
            const mediaId = card.getAttribute("data-media-id");
            if (mediaId && host.Emby?.Page?.showItem) {
              host.Emby.Page.showItem(mediaId);
            }
          }
        });
      }
    }
    function createPageContainer() {
      let page = document.getElementById("je-downloads-page");
      if (!page) {
        page = document.createElement("div");
        page.id = "je-downloads-page";
        page.className = "page type-interior mainAnimatedPage hide";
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
      history: { selector: ".je-history-section", build: buildHistorySection }
    };
    function renderSection(name) {
      const container = state._customTabContainer && document.contains(state._customTabContainer) && window.location.hash.indexOf("userpluginsettings") === -1 ? state._customTabContainer : document.getElementById("je-downloads-container");
      const current = container?.querySelector(SECTIONS[name].selector);
      if (!current) {
        renderPage();
        return;
      }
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

  // client/src/features/downloads/render-entry.ts
  install(export0());
})();
})();
//# sourceMappingURL=requests-page-render.js.map
