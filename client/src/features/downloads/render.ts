import type { Dependencies, List, Section } from "./types";

import { hideBrokenPictures } from '../../core/ui/broken-pictures';
import { runtime } from './runtime';
import { uncheckedTitlesText } from '../shared/unchecked-titles';
import { claimContainer } from './active-container';
import { pageHeaderHtml, pressRefresh, refreshButtonHtml } from '../shared/page-chrome';
import { openItem } from '../shared/open-title';
import { drawParsed, type Drawn } from '../shared/patch-html';
import { withDecisions } from './decisions';
import { emptyHtml, isUnread, loadErrorHtml, notUpdatedNote, placeholdersHtml } from './section-html';
import { setIdle } from '../shared/idle-control';
/** How long the pointer rests on a filter or page button before what it will show is asked for. */
const REST_MS = 80;
export function install(deps: Dependencies) {
  const {JE, P, host, ctx} = deps;
  const life = runtime(deps);
  if(life.installed.has('render'))return;
  life.installed.add('render');

  



  const state = P.state;
  const renderRequestCard = P.renderRequestCard;
  const renderIssueCard = P.renderIssueCard;
  const renderHistoryCard = P.renderHistoryCard;
  const hydrateAvatarImages = P.hydrateAvatarImages;
  const hydrateExternalLinks = P.hydrateExternalLinks;
  const handleRequestAction = P.handleRequestAction;
  const handleApproveWithOptions = P.handleApproveWithOptions;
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
      "retry": () => P.retry(),
      "refresh": () => {
        const button = claimContainer(state)?.querySelector<HTMLButtonElement>('.je-page-refresh');
        if (button) pressRefresh(button, () => P.loadAllData());
      },
      "search": () => {
        state.downloadsSearchVisible = !state.downloadsSearchVisible;
        state.downloadsSearchQuery = "";
        renderSection("downloads");
      },
    };
    const handler = Object.prototype.hasOwnProperty.call(handlers, action) ? handlers[action] : undefined;
    if (!handler) return false;
    handler();
    return true;
  }

  /** Asks for what a filter or page button will show, before it is pressed. */
  function prepareAction(action: string, value: string | undefined): void {
    const [list, kind] = action.split("-");
    if (list !== "requests" && list !== "issues" && list !== "history") return;
    if (kind === "filter") P.prepareChoice(list, 1, value);
    else P.prepareChoice(list, state[`${list}Page`] + (kind === "next" ? 1 : -1));
  }

  /** A list's page buttons. Drawn under an empty page too: the next one can have cards. */
  function pagerHtml(list: List, page: number, totalPages: number): string {
    if (totalPages <= 1) return "";
    const button = (action: string, name: string, icon: string, disabled: boolean) =>
      `<button is="emby-button" type="button" class="emby-button" data-action="${list}-${action}" aria-label="${JE.escapeHtml(name)}" ${disabled ? "disabled" : ""}><span class="material-icons" aria-hidden="true">${icon}</span></button>`;
    return `
          <div class="je-pagination">
            ${button("prev", JE.t?.("header_previous_page") || "Previous page", "chevron_left", page <= 1)}
            <span>${Number(page)} / ${Number(totalPages)}</span>
            ${button("next", JE.t?.("header_next_page") || "Next page", "chevron_right", page >= totalPages)}
          </div>
        `;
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

        const noAccount = state.requestsNoAccount && !isUnread(deps, "requests");
        if (!noAccount) html += `
            <div class="je-requests-tabs">
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${state.requestsFilter === "all" ? "active" : ""}" data-action="requests-filter" data-value="all">${labelAll}</button>
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${state.requestsFilter === "pending" ? "active" : ""}" data-action="requests-filter" data-value="pending">${labelPending}</button>
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${state.requestsFilter === "processing" ? "active" : ""}" data-action="requests-filter" data-value="processing">${labelProcessing}</button>
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${state.requestsFilter === "comingsoon" ? "active" : ""}" data-action="requests-filter" data-value="comingsoon">${labelComingSoon}</button>
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${state.requestsFilter === "available" ? "active" : ""}" data-action="requests-filter" data-value="available">${labelAvailable}</button>
            </div>
          `;

      if (noAccount) {
        html += emptyHtml(JE.t?.("jellyseerr_icon_no_user_tooltip") || "User not found on Seerr");
      } else if (isUnread(deps, "requests")) {
        html += placeholdersHtml(deps, "requests");
        html += pagerHtml("requests", state.requestsPage, state.requestsTotalPages);
      } else if (state.requestsError) {
        html += loadErrorHtml(deps, JE.t?.("requests_requests_load_failed") || "Unable to load requests");
      } else {
        html += notUpdatedNote(deps, "requests", "requests_requests_load_failed");
        // Apply client-side filtering only for Processing tab (exclude Partially Available)
        let filteredRequests = withDecisions(state.requests, state.decisions);
        const hiddenContent = ctx.peer('hiddenContent');
        if (hiddenContent) filteredRequests = hiddenContent.filterRequestItems(filteredRequests);
        if (state.requestsFilter === "processing") {
          // Exclude "Partially Available" items from Processing tab
          filteredRequests = filteredRequests.filter(item => {
            return item.mediaStatus !== "Partially Available";
          });
        }

        if (filteredRequests.length === 0) {
          // (The beginning of a list says nothing about the rest of it.)
          if (!state.requestsPartial) html += `
                    <div class="je-empty-state">
                        <div>${JE.t?.("requests_no_requests_found") || "No requests found"}</div>
                    </div>
                `;
        } else {
          html += `<div class="je-downloads-grid je-requests-grid">`;
          filteredRequests.forEach((item) => {
            html += renderRequestCard(item).trim();
          });
          html += `</div>`;
        }
        if (state.requestsPartial) html += `<div class="je-requests-more">${placeholdersHtml(deps, "requests")}</div>`;
        html += pagerHtml("requests", state.requestsPage, state.requestsTotalPages);
      }
      html += `</div>`;
    }
    return html;
  }

  function buildIssuesSection() {
    let html = "";
    if (JE.pluginConfig?.JellyseerrEnabled && JE.pluginConfig?.DownloadsPageShowIssues && !state.issuesPermissionDenied) {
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

      if (isUnread(deps, "issues")) {
        html += placeholdersHtml(deps, "issues");
        html += pagerHtml("issues", state.issuesPage, state.issuesTotalPages);
      } else if (state.issuesError) {
        html += loadErrorHtml(deps, JE.t?.("jellyseerr_load_issues_error") || "Unable to load issues");
      } else {
        html += notUpdatedNote(deps, "issues", "jellyseerr_load_issues_error");
        if (state.issues.length === 0) {
          html += emptyHtml(JE.t?.("jellyseerr_no_issues_yet") || "No issues found");
        } else {
          html += `<div class="je-downloads-grid je-issues-grid">`;
          state.issues.forEach((issue) => {
            html += renderIssueCard(issue).trim();
          });
          html += `</div>`;
        }
        html += pagerHtml("issues", state.issuesPage, state.issuesTotalPages);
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

      if (isUnread(deps, "history")) {
        html += placeholdersHtml(deps, "history");
        html += pagerHtml("history", state.historyPage, state.historyTotalPages);
      } else if (state.historyError) {
        html += loadErrorHtml(deps, state.historyUnchecked ? uncheckedTitlesText(JE.t) : JE.t?.("requests_history_load_failed") || "Unable to load history");
        html += pagerHtml("history", state.historyPage, state.historyTotalPages);
      } else {
        html += notUpdatedNote(deps, "history", "requests_history_load_failed");
        if (state.history.length === 0) {
          html += emptyHtml(JE.t?.('requests_no_history_found') || 'No history found');
        } else {
          html += `<div class="je-downloads-grid je-history-grid">`;
          state.history.forEach((item) => {
            html += renderHistoryCard(item).trim();
          });
          html += `</div>`;
        }
        html += pagerHtml("history", state.historyPage, state.historyTotalPages);
      }

      html += `</div>`;
    }
    return html;
  }

  /** The title row; its refresh reads every section again. */
  const buildTitle = (): string => pageHeaderHtml({ title: JE.t?.("requests_requests") || "Requests", icon: "download" },
    refreshButtonHtml(JE.t?.("common_refresh") || "Refresh", 'data-action="refresh"'));

  type Part = 'title' | Section;
  /** The page's parts in their order. A section that is switched off has no markup. */
  const PARTS: Readonly<Record<Part, () => string>> = {
    title: buildTitle, downloads: P.buildDownloadsSection, requests: buildRequestsSection, issues: buildIssuesSection, history: buildHistorySection,
  };
  const ORDER = Object.keys(PARTS) as Part[];
  /** What each container shows: the standalone page and a tab can both be in the document. */
  const surfaces = new WeakMap<HTMLElement, Map<Part, Drawn>>();

  /**
   * Render the full page.
   * @param {HTMLElement} [targetContainer] - Optional container to render into
   *   (used by custom-tab mode to avoid duplicate-ID conflicts). Without one,
   *   the surface on screen decides (claimContainer).
   */
  function renderPage(targetContainer?: HTMLElement) {
    if (targetContainer) state._customTabContainer = targetContainer;
    const container = targetContainer ?? claimContainer(state);
    if (!container) return;
    if (!surfaces.has(container)) {
      surfaces.set(container, new Map());
      container.replaceChildren();
    }
    for (const section of ORDER) renderSection(section, container);
    // Coming back to a page that was left before its avatars and links had arrived.
    if (targetContainer) { hydrateAvatarImages(container); void hydrateExternalLinks(container); }
  }

  /** Draws one part in place. What is there already stays, down to the single card. */
  function renderSection(section: Part, container = claimContainer(state)): void {
    if (!container) return;
    const surface = surfaces.get(container);
    if (!surface) { renderPage(); return; }
    listen(container);
    for (const [name, { live }] of surface) if (live.parentNode !== container) surface.delete(name);
    const was = surface.get(section), html = PARTS[section]();
    if (html === (was?.html ?? '')) return;
    if (!html) {
      was?.live.remove();
      surface.delete(section);
      return;
    }
    const active = document.activeElement, template = document.createElement('template');
    template.innerHTML = html; // every value in it is escaped by its builder
    const now = drawParsed(html, template.content, was);
    surface.set(section, now);
    if (!was) {
      const before = ORDER.slice(0, ORDER.indexOf(section)).map(name => surface.get(name)?.live).filter(Boolean).pop();
      container.insertBefore(now.live, before ? before.nextSibling : container.firstChild);
    }
    hydrateAvatarImages(now.live);
    hydrateExternalLinks(now.live);
    if (section === 'requests') for (const button of now.live.querySelectorAll<HTMLButtonElement>('button[data-older][aria-disabled="true"]')) setIdle(button, true);
    // A control that moved with its card loses the focus.
    if (active instanceof HTMLElement && active !== document.activeElement && container.contains(active)) active.focus({ preventScroll: true });
  }

  /** Approve with options is about to be pressed: its dialog belongs to a group this page does not load. */
  function readyOptions(event: Event): void {
    if (event.target instanceof Element && event.target.closest('.je-request-options-btn')) P.prepareOptions();
  }

  /** The page's handlers: on the container, which outlives what is drawn into it. */
  function listen(container: HTMLElement): void {
    // Exactly once per container element: with more, one click on Approve would send as many approvals.
    if (container.dataset.jeRequestsActionsBound) return;
    container.dataset.jeRequestsActionsBound = "true";
    hideBrokenPictures(container);
    container.addEventListener('input', (e) => {
      if (!(e.target instanceof HTMLInputElement) || !e.target.matches('.je-downloads-search-input')) return;
      state.downloadsSearchQuery = e.target.value;
      renderSection("downloads");
    });
    let resting: number | undefined;
    container.addEventListener('pointerover', (e) => {
      clearTimeout(resting);
      const button = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-action]') : null;
      if (button) resting = setTimeout(() => { prepareAction(button.dataset.action || '', button.dataset.value); }, REST_MS);
      else readyOptions(e);
    });
    container.addEventListener('focusin', readyOptions);
    container.addEventListener('pointerleave', () => { clearTimeout(resting); });
    container.addEventListener('click', (e) => {
      if (!(e.target instanceof Element)) return;
      // Filter tabs, pagination and Try again carry data-action instead of an inline onclick.
      const actionBtn = e.target.closest<HTMLElement>('[data-action]');
      if (actionBtn && container.contains(actionBtn) && runAction(actionBtn.dataset.action || '', actionBtn.dataset.value)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const statusTab = e.target.closest('.je-downloads-tab');
      if (statusTab) {
        e.preventDefault();
        state.downloadsActiveTab = statusTab.getAttribute('data-tab') || "all";
        renderSection("downloads");
        return;
      }
      // The second click of a double click: what was pressed first may be gone by now, and something else be in its place.
      if (e.detail > 1) {
        if (e.target.closest('a.je-request-title-link')) e.preventDefault();
        return;
      }
      // Handle play/watch button and title clicks. The page-level listener in
      // init.ts only runs on the standalone page, so a Home or Custom Tabs mount relies on this one.
      const playBtn = e.target.closest('.je-request-watch-btn, .je-request-title-link');
      if (playBtn) {
        // Modified clicks on the title anchor belong to the browser (e.g. open in a new tab).
        if (playBtn.matches('a[href]') && (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) return;
        const mediaId = playBtn.getAttribute('data-media-id');
        if (mediaId && host.Emby?.Page?.showItem) {
          e.preventDefault();
          e.stopPropagation();
          host.Emby.Page.showItem(mediaId);
        } else if (!playBtn.matches('a[href]')) {
          e.preventDefault();
          e.stopPropagation();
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

      const optionsBtn = e.target.closest<HTMLButtonElement>('.je-request-options-btn');
      if (optionsBtn) {
        e.preventDefault();
        e.stopPropagation();
        void handleApproveWithOptions(optionsBtn);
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
        const backdropUrl = viewIssueBtn.getAttribute('data-issue-backdrop') || null;
        const issueReporter = ctx.peer('jellyseerrIssueReporter');
        if (tmdbId && mediaType && issueReporter?.showReportModal) {
          issueReporter.showReportModal(tmdbId, title, mediaType, backdropUrl, null);
        }
        return;
      }

      // Handle card clicks to navigate to item
      const card = e.target.closest('.je-download-card, .je-request-card, .je-issue-card');
      if (card) {
        const mediaId = card.getAttribute('data-media-id');
        if (mediaId && host.Emby?.Page?.showItem) {
          openItem(mediaId);
        }
      }
    });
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

  P.renderPage = renderPage;
  P.renderSection = renderSection;
  P.createPageContainer = createPageContainer;

}
