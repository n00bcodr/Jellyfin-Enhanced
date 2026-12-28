// /js/arr/requests/requests-page-data.js
// Requests Page — state and data access (split from requests-page.js).
// JSON calls use JE.core.api.plugin; shared authenticated avatar handling
// lives in JE.helpers so the More Info modal can reuse the same blob cache.
(function () {
  "use strict";

  const JE = window.JellyfinEnhanced;
  JE.internals = JE.internals || {};
  const P = (JE.internals.requestsPage = JE.internals.requestsPage || {});

  // requests-page-render.js loads after this module — resolve renderPage at call
  // time. Forwards arguments: renderPage(targetContainer) is used by custom-tab
  // mode to render into a container other than the standalone page.
  const renderPage = (...args) => P.renderPage(...args);

  const logPrefix = '🪼 Jellyfin Enhanced: Requests Page:';

  // State management
  const state = {
    downloads: [],
    requests: [],
    requestsPage: 1,
    requestsTotalPages: 1,
    requestsFilter: "all",
    canApproveRequests: false,
    issues: [],
    issuesPage: 1,
    issuesTotalPages: 1,
    issuesError: false,
    // Set when a list failed to load, so the page shows an error with Try again instead of an empty list.
    downloadsError: false,
    requestsError: false,
    historyError: false,
    issuesFilter: "open",
    history: [],
    historyVisible: true,
    historyPage: 1,
    historyTotalPages: 1,
    isLoading: false,
    // A reload asked for with the title row's refresh button is running (drawn as a busy button).
    refreshing: false,
    pollTimer: null,
    pageVisible: false,
    previousPage: null,
    locationSignature: null,
    locationUnsubscribe: null,
    downloadsActiveTab: "all",
    downloadsSearchQuery: "",
    downloadsSearchVisible: false,
    searchDebounceTimer: null,
    _customTabContainer: null,
  };

  // Requests/issues/history and the approve permission all belong to the
  // signed-in Seerr-linked user — wipe them on a user switch so the page
  // re-fetches as the new user instead of rendering the previous user's data.
  JE.session?.onUserChange('requests-page', () => {
    state.downloads = [];
    state.requests = [];
    state.requestsPage = 1;
    state.requestsTotalPages = 1;
    state.canApproveRequests = false;
    state.issues = [];
    state.issuesPage = 1;
    state.issuesTotalPages = 1;
    state.issuesError = false;
    state.issuesPermissionDenied = false; // sticky 403 gate belongs to the previous user
    state.downloadsError = false;
    state.requestsError = false;
    state.historyError = false;
    state.history = [];
    state.historyPage = 1;
    state.historyTotalPages = 1;
    // The Downloads filter and search were the previous account's choices.
    state.downloadsActiveTab = "all";
    state.downloadsSearchQuery = "";
    state.downloadsSearchVisible = false;
    // The request and issue filters are per user too: read the new user's on the next load.
    state.requestsFilter = "all";
    state.issuesFilter = "open";
    state.viewRestored = false;
    issueMediaCache.clear();
  });

  const REQUEST_FILTERS = ["all", "pending", "processing", "comingsoon", "available"];
  const ISSUE_FILTERS = ["open", "resolved"];
  const viewKey = () => `je-requests-view:${window.ApiClient?.getCurrentUserId?.() || ""}`;

  /**
   * Restores the signed-in user's last Requests and Issues filter once per session.
   * The Downloads tab is not kept: the queue changes too fast for last visit's status to still exist.
   */
  function restoreView() {
    if (state.viewRestored) return;
    state.viewRestored = true;
    try {
      const saved = JSON.parse(localStorage.getItem(viewKey()) || "{}");
      if (REQUEST_FILTERS.includes(saved.requestsFilter)) state.requestsFilter = saved.requestsFilter;
      if (ISSUE_FILTERS.includes(saved.issuesFilter)) state.issuesFilter = saved.issuesFilter;
    } catch (_) { /* storage blocked or unreadable: keep the defaults */ }
  }

  /** Remembers the current Requests and Issues filter for the signed-in user. */
  function saveView() {
    try {
      localStorage.setItem(viewKey(), JSON.stringify({ requestsFilter: state.requestsFilter, issuesFilter: state.issuesFilter }));
    } catch (_) { /* storage blocked: the filter just resets next visit */ }
  }

  const issueMediaCache = new Map();

  /**
   * Fetch download queue from backend
   */
  async function fetchDownloads() {
    const epoch = JE.session ? JE.session.getEpoch() : 0;
    try {
      const data = await JE.core.api.plugin("/arr/queue");
      if (JE.session && !JE.session.isCurrent(epoch)) return null;
      state.downloads = data.items || [];
      state.downloadsError = false;
      // Surface per-instance queue errors so a 401 / timeout / SSRF-reject on one
      // instance doesn't silently produce a "looks empty" downloads page.
      surfaceDownloadsErrors(data.errors);
      return data;
    } catch (error) {
      console.error(`${logPrefix} Failed to fetch downloads:`, error);
      if (!JE.session || JE.session.isCurrent(epoch)) { state.downloads = []; state.downloadsError = true; }
      return null;
    }
  }

  // Once-per-session dedup. Self-heals: when an error stops appearing in a subsequent fetch
  // the memo entry is dropped so future occurrences re-toast.
  const _toastedDownloadsErrors = new Set();
  // Alias the shared HTML-escape helper (JE.toast uses innerHTML).
  // The inline fallback is a real escaper so XSS is blocked even if helpers.js
  // hasn't loaded yet (e.g. a load-order race on first init).
  const esc = (s) => {
    if (window.JellyfinEnhanced?.helpers?.escHtml) return window.JellyfinEnhanced.helpers.escHtml(s);
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  };
  function surfaceDownloadsErrors(errors) {
    if (!Array.isArray(errors) || errors.length === 0) {
      _toastedDownloadsErrors.clear();
      return;
    }
    const seenThisTick = new Set();
    errors.forEach(function(err) {
      const key = (err.source || "") + "|" + (err.instanceName || "") + "|" + (err.reason || "");
      seenThisTick.add(key);
      if (_toastedDownloadsErrors.has(key)) return;
      _toastedDownloadsErrors.add(key);
      if (typeof window.JellyfinEnhanced?.toast === "function") {
        window.JellyfinEnhanced.toast(
          "⚠ " + esc(err.source || "Arr") + " queue \"" +
          esc(err.instanceName || "unknown") + "\" failed: " + esc(err.reason)
        );
      }
      console.warn(`${logPrefix} ${err.source || "Arr"} queue "${err.instanceName}" error: ${err.reason}`);
    });
    Array.from(_toastedDownloadsErrors).forEach(function(k) {
      if (!seenThisTick.has(k)) _toastedDownloadsErrors.delete(k);
    });
  }

  /**
   * Epoch captured before a fetch: a response resolving after a user switch
   * must not write the previous user's data (or a stale 403 latch) into the
   * freshly reset state.
   * @returns {number}
   */
  const captureEpoch = () => (JE.session ? JE.session.getEpoch() : 0);
  const epochCurrent = (e) => !JE.session || JE.session.isCurrent(e);

  // The three paged lists share one grid layout, so each page holds whole rows.
  // History's endpoint caps a page at 50 cards.
  const PAGED_LISTS = {
    requests: { grid: ".je-requests-grid", sizeKey: "requestsPageSize", max: 200 },
    issues: { grid: ".je-issues-grid", sizeKey: "issuesPageSize", max: 200 },
    history: { grid: ".je-history-grid", sizeKey: "historyPageSize", max: 48 },
  };

  /**
   * Cards per page for a list: whole rows of its grid, so a wide window never
   * ends on a partial row. Uses the live column count when the grid is on
   * screen, otherwise estimates it from the viewport (340px columns, 1.1em gap).
   * @param {"requests"|"issues"|"history"} list
   * @returns {number}
   */
  function getPageSize(list) {
    const { grid: selector, max } = PAGED_LISTS[list];
    const grid = document.querySelector(selector);
    const columns = grid
      ? getComputedStyle(grid).gridTemplateColumns.split(" ").length
      : Math.max(1, Math.floor((window.innerWidth * 0.94 + 16) / 356));
    const rows = Math.min(Math.max(4, Math.ceil(12 / columns)), Math.floor(max / columns));
    return columns * Math.max(1, rows);
  }

  // The window can be resized across a column-count boundary: refetch with the
  // new page size so the last row stays full.
  const refetchers = { requests: () => fetchRequests(), issues: () => fetchIssues(), history: () => fetchHistory() };
  let pageSizeResizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(pageSizeResizeTimer);
    pageSizeResizeTimer = setTimeout(() => {
      const stale = Object.keys(PAGED_LISTS).filter((list) => {
        const { grid, sizeKey } = PAGED_LISTS[list];
        return state[sizeKey] && document.querySelector(grid) && getPageSize(list) !== state[sizeKey];
      });
      if (stale.length) Promise.all(stale.map((list) => refetchers[list]())).then(() => stale.forEach((list) => P.renderSection(list)));
    }, 250);
  });

  /** @returns {boolean} Whether the page is on screen, not behind another Home tab. */
  const pageShown = () => (P.activeContainer?.()?.getClientRects().length || 0) > 0;

  // A list that arrived while the browser tab was in the background was not seen, and without
  // auto-refresh nothing would load it again: do that once when the user comes back to it.
  let loadedInBackground = false;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || !loadedInBackground) return;
    loadedInBackground = false;
    if (pageShown()) fetchRequests().then(() => P.renderSection("requests"));
  });

  /**
   * Fetch requests from backend
   */
  async function fetchRequests() {
    const epoch = captureEpoch();
    try {
      const pageSize = getPageSize("requests");
      if (pageSize !== state.requestsPageSize) {
        state.requestsPageSize = pageSize;
        state.requestsPage = 1;
      }
      const skip = (state.requestsPage - 1) * pageSize;
      const filter = state.requestsFilter !== "all" ? state.requestsFilter : "";

      const query = new URLSearchParams({
        take: String(pageSize),
        skip: String(skip),
        filter: filter,
      });

      const data = await JE.core.api.plugin(`/arr/requests?${query.toString()}`);
      if (!epochCurrent(epoch)) return null;

      state.requests = data.requests || [];
      state.requestsTotalPages = data.totalPages || 1;
      state.canApproveRequests = data.canApproveRequests === true;
      state.requestsError = false;
      // The Requests tab badge recounts after any change here. A list on screen also means the user has now seen
      // their requests; one refetched behind another Home tab (a window resize) or arriving after they left
      // the page or the browser tab does not.
      const shown = !document.hidden && pageShown();
      loadedInBackground = document.hidden;
      document.dispatchEvent(new CustomEvent('je:requests-changed', { detail: { shown } }));

      return data;
    } catch (error) {
      console.error(`${logPrefix} Failed to fetch requests:`, error);
      if (epochCurrent(epoch)) { state.requests = []; state.requestsError = true; }
      return null;
    }
  }

  function getIssueMediaType(issue) {
    const media = issue?.media || {};
    return (media.mediaType || issue?.mediaType || issue?.type || "").toLowerCase();
  }

  function getIssueTmdbId(issue) {
    const media = issue?.media || {};
    return media.tmdbId || issue?.tmdbId || null;
  }

  function applyIssueMediaDetails(issue, details, mediaType) {
    if (!details || !issue) return issue;
    const title = details.title || details.name || details.originalTitle || details.originalName;
    const posterPath = details.posterPath || details.poster_path || null;
    const releaseDate = details.releaseDate || details.release_date || null;
    const firstAirDate = details.firstAirDate || details.first_air_date || null;
    const tmdbId = details.id || details.tmdbId || getIssueTmdbId(issue);
    const mediaInfo = details.mediaInfo || details.mediaInfo4k || details.mediaInfo4K || null;

    issue.media = {
      ...(issue.media || {}),
      title: title || issue.media?.title,
      name: details.name || issue.media?.name,
      originalTitle: details.originalTitle || issue.media?.originalTitle,
      originalName: details.originalName || issue.media?.originalName,
      posterPath: posterPath || issue.media?.posterPath,
      backdropPath: details.backdropPath || details.backdrop_path || issue.media?.backdropPath,
      releaseDate: releaseDate || issue.media?.releaseDate,
      firstAirDate: firstAirDate || issue.media?.firstAirDate,
      tmdbId: tmdbId || issue.media?.tmdbId,
      mediaType: mediaType || issue.media?.mediaType,
      mediaInfo: mediaInfo || issue.media?.mediaInfo,
    };

    return issue;
  }

  async function fetchIssueMediaDetails(mediaType, tmdbId) {
    if (!mediaType || !tmdbId) return null;
    const cacheKey = `${mediaType}:${tmdbId}`;
    if (issueMediaCache.has(cacheKey)) return issueMediaCache.get(cacheKey);

    const path = mediaType === "tv"
      ? `/JellyfinEnhanced/jellyseerr/tv/${tmdbId}`
      : `/JellyfinEnhanced/jellyseerr/movie/${tmdbId}`;

    // Seerr media details carry per-user request state — don't let a
    // response spanning a user switch repopulate the reset cache.
    const epoch = captureEpoch();
    try {
      const data = await ApiClient.ajax({
        type: "GET",
        url: ApiClient.getUrl(path),
        dataType: "json",
        headers: { "X-Jellyfin-User-Id": ApiClient.getCurrentUserId() },
      });
      if (epochCurrent(epoch)) issueMediaCache.set(cacheKey, data || null);
      return data || null;
    } catch (error) {
      if (epochCurrent(epoch)) issueMediaCache.set(cacheKey, null);
      return null;
    }
  }

  /**
   * Fetch issues from Jellyseerr
   */
  async function fetchIssues() {
    const epoch = captureEpoch();
    if (!JE.pluginConfig?.JellyseerrEnabled || !JE.pluginConfig?.DownloadsPageShowIssues) {
      state.issues = [];
      state.issuesTotalPages = 1;
      state.issuesError = false;
      return null;
    }
    // Stop trying if we already know the user lacks VIEW_ISSUES permission
    if (state.issuesPermissionDenied) return null;

    try {
      const pageSize = getPageSize("issues");
      if (pageSize !== state.issuesPageSize) {
        state.issuesPageSize = pageSize;
        state.issuesPage = 1;
      }
      const skip = (state.issuesPage - 1) * pageSize;
      const filter = state.issuesFilter || "open";
      const url = ApiClient.getUrl("/JellyfinEnhanced/jellyseerr/issue", {
        take: pageSize,
        skip: skip,
        filter: filter,
        sort: "added",
      });

      const data = await ApiClient.ajax({
        type: "GET",
        url: url,
        dataType: "json",
        headers: { "X-Jellyfin-User-Id": ApiClient.getCurrentUserId() },
      });

      let issues = data?.results || [];
      if (issues.length) {
        issues = await Promise.all(
          issues.map(async (issue) => {
            const mediaType = getIssueMediaType(issue);
            const tmdbId = getIssueTmdbId(issue);
            const details = await fetchIssueMediaDetails(mediaType, tmdbId);
            return applyIssueMediaDetails(issue, details, mediaType);
          })
        );
      }

      if (!epochCurrent(epoch)) return null;
      state.issues = issues;
      state.issuesTotalPages = data?.pageInfo?.pages || data?.totalPages || 1;
      state.issuesError = false;
      return data;
    } catch (error) {
      console.error(`${logPrefix} Failed to fetch issues:`, error);
      if (!epochCurrent(epoch)) return null; // stale failure (incl. 403) belongs to the previous user
      state.issues = [];
      state.issuesTotalPages = 1;
      state.issuesError = true;
      // 403 = no VIEW_ISSUES permission — surface once as a toast, then stop polling issues
      if (error?.status === 403) {
        state.issuesPermissionDenied = true;
        if (typeof JE?.toast === 'function') {
          JE.toast(JE.t?.('jellyseerr_err_no_issue_view_permission') || 'No permission to view issues', 4000);
        }
      }
      return null;
    }
  }

  /**
   * Fetch bounded ARR download history (recently imported/failed items) from backend
   */
  async function fetchHistory() {
    if (!JE.pluginConfig?.DownloadsShowHistory) {
      state.history = [];
      state.historyVisible = false;
      return null;
    }

    const epoch = captureEpoch();
    try {
      const pageSize = getPageSize("history");
      if (pageSize !== state.historyPageSize) {
        state.historyPageSize = pageSize;
        state.historyPage = 1;
      }
      const skip = (state.historyPage - 1) * pageSize;

      const query = new URLSearchParams({
        take: String(pageSize),
        skip: String(skip),
      });

      const data = await JE.core.api.plugin(`/arr/history?${query.toString()}`);
      if (!epochCurrent(epoch)) return null;

      state.history = data.items || [];
      state.historyVisible = data.visible !== false;
      state.historyTotalPages = data.totalPages || 1;
      state.historyError = false;
      return data;
    } catch (error) {
      console.error(`${logPrefix} Failed to fetch history:`, error);
      if (epochCurrent(epoch)) { state.history = []; state.historyError = true; }
      return null;
    }
  }

  /**
   * Load all data
   */
  async function loadAllData() {
    restoreView();
    state.isLoading = true;
    renderPage();

    await Promise.all([fetchDownloads(), fetchRequests(), fetchIssues(), fetchHistory()]);

    state.isLoading = false;
    renderPage();
  }

  async function handleRequestAction(btn, action) {
    const requestId = btn.getAttribute('data-request-id');
    if (!requestId) return;

    btn.disabled = true;
    const icon = btn.querySelector('.material-icons');
    if (icon) icon.textContent = 'hourglass_empty';

    try {
      // skipRetry: approving/declining is not idempotent — never auto-repeat it.
      await JE.core.api.plugin(`/arr/requests/${requestId}/${action}`, {
        method: 'POST',
        skipRetry: true,
      });
      await fetchRequests();
      renderPage();
    } catch (err) {
      console.error(`${logPrefix} Failed to ${action} request ${requestId}:`, err);
      JE.toast?.(JE.escapeHtml((action === 'approve' ? JE.t?.('requests_approve_failed') : JE.t?.('requests_decline_failed')) || 'Could not update the request'), 4000);
      btn.disabled = false;
      if (icon) icon.textContent = action === 'approve' ? 'check' : 'close';
    }
  }

  /**
   * Opens the request dialog's advanced options (server, quality profile, root folder, tags and, for
   * administrators, who the request is for) filled with what the request asks for now, then approves
   * with the choices made. The plugin edits the request in Seerr first, as Seerr's own "Edit request" does.
   * @param {HTMLButtonElement} btn - The clicked button (carries data-request-id and data-request-title).
   */
  async function handleApproveWithOptions(btn) {
    const requestId = btn.getAttribute('data-request-id');
    if (!requestId || btn.disabled || !JE.jellyseerrAPI) return;

    btn.disabled = true;
    try {
      // The dialogs are part of the Seerr group, which this page does not load: this loads it on first use.
      await JE.jellyseerrModal?.ensureLoaded?.();
      const { create, createAdvancedOptionsHTML, populateAdvancedOptions, readAdvancedOptions } = JE.jellyseerrModal;
      const requestItem = (state.requests || []).find(item => String(item.id) === String(requestId));
      const tvDetailsPromise = requestItem?.type === 'tv'
        && requestItem.tmdbId
        && typeof JE.jellyseerrAPI.fetchTvShowDetails === 'function'
        ? JE.jellyseerrAPI.fetchTvShowDetails(requestItem.tmdbId).catch(() => null)
        : Promise.resolve(null);
      const [current, tvDetails] = await Promise.all([
        JE.core.api.plugin(`/arr/requests/${requestId}/options`),
        tvDetailsPromise,
      ]);
      const mediaType = current.type === 'tv' ? 'tv' : 'movie';
      const isAnime = mediaType === 'tv' && JE.jellyseerrModal.isAnimeMedia?.(tvDetails) === true;
      await JE.jellyseerrAPI?.checkUserStatus?.().catch(() => null);
      const showUser = JE.jellyseerrAPI?.canSetRequestUser?.() ?? JE.helpers.isAdmin();
      const modalInstance = create({
        title: JE.t?.('requests_approve_with_options') || 'Approve with options',
        subtitle: btn.getAttribute('data-request-title') || '',
        bodyHtml: createAdvancedOptionsHTML('req', { showUser, isAnime }),
        buttonText: JE.t?.('requests_approve') || 'Approve',
        onSave: async (modalEl, saveBtn, closeFn) => {
          const settings = readAdvancedOptions(modalEl, 'req');
          if (!settings) {
            JE.toast?.(JE.t?.('jellyseerr_modal_toast_options_missing'), 3000);
            return;
          }
          saveBtn.disabled = true;
          try {
            // skipRetry: approving is not idempotent — never auto-repeat it.
            await JE.core.api.plugin(`/arr/requests/${requestId}/approve`, {
              method: 'POST',
              body: settings,
              skipRetry: true,
            });
            closeFn();
            await fetchRequests();
            renderPage();
          } catch (err) {
            console.error(`${logPrefix} Failed to approve request ${requestId} with options:`, err);
            saveBtn.disabled = false;
            JE.toast?.(JE.escapeHtml(err?.message || JE.t?.('jellyseerr_err_load_server_options') || 'Could not approve the request'), 4000);
          }
        },
      });
      modalInstance.show();
      const advanced = await JE.jellyseerrAPI.fetchAdvancedRequestData(mediaType);
      // /options normalizes missing Seerr tags to [], so treat an empty tag list as an explicit
      // override only when the pending request already carries advanced options.
      const hasExplicitTags = Array.isArray(current.tags)
        && (current.tags.length > 0 || current.serverId != null || current.profileId != null || Boolean(current.rootFolder));
      populateAdvancedOptions(modalInstance.modalElement, advanced, 'req', !!current.is4k, {
        serverId: current.serverId ?? undefined,
        profileId: current.profileId ?? undefined,
        rootFolder: current.rootFolder || undefined,
        tags: hasExplicitTags ? current.tags : undefined,
        userId: current.userId ?? undefined,
      }, { isAnime });
    } catch (err) {
      console.error(`${logPrefix} Could not open approve options for request ${requestId}:`, err);
      JE.toast?.(JE.escapeHtml(JE.t?.('jellyseerr_err_load_server_options') || 'Could not load the request options'), 4000);
    } finally {
      btn.disabled = false;
    }
  }

  /**
   * Asks for confirmation with Jellyfin's own dialog, falling back to window.confirm
   * on clients that do not expose Dashboard.confirm.
   * @param {string} text - The question.
   * @param {string} title - The dialog title.
   * @returns {Promise<boolean>} Whether the user confirmed.
   */
  function confirmRemoval(text, title) {
    return new Promise(resolve => {
      if (window.Dashboard && typeof window.Dashboard.confirm === 'function') {
        try {
          window.Dashboard.confirm(text, title, ok => resolve(!!ok));
          return;
        } catch (err) {
          console.warn(`${logPrefix} Dashboard.confirm threw, falling back:`, err);
        }
      }
      resolve(window.confirm(title ? `${title}\n\n${text}` : text));
    });
  }

  /**
   * Deletes a request in Seerr after the user confirms. The server checks that the caller
   * made the request or may manage requests; the media itself is never deleted.
   * @param {HTMLButtonElement} btn - The clicked remove button (carries data-request-id).
   * @returns {Promise<void>}
   */
  async function handleRemoveRequest(btn) {
    const requestId = btn.getAttribute('data-request-id');
    if (!requestId || btn.disabled) return;

    const title = btn.getAttribute('data-request-title') || '';
    const dialogTitle = JE.t?.('requests_remove_request') || 'Remove request';
    const question = (JE.t?.('requests_remove_request_confirm') || 'Remove the request for "{title}"? The media itself is not deleted.')
      .replace('{title}', () => title);
    if (!(await confirmRemoval(question, dialogTitle))) return;

    btn.disabled = true;
    const icon = btn.querySelector('.material-icons');
    if (icon) icon.textContent = 'hourglass_empty';

    try {
      // skipRetry: never repeat a delete on its own.
      await JE.core.api.plugin(`/arr/requests/${requestId}`, {
        method: 'DELETE',
        skipRetry: true,
      });
      JE.toast?.(JE.escapeHtml(JE.t?.('requests_remove_request_success') || 'Request removed'), 3000);
      await fetchRequests();
      renderPage();
    } catch (err) {
      console.error(`${logPrefix} Failed to remove request ${requestId}:`, err);
      JE.toast?.(JE.escapeHtml(JE.t?.('requests_remove_request_failed') || 'Could not remove the request'), 4000);
      btn.disabled = false;
      if (icon) icon.textContent = 'delete';
    }
  }

  P.state = state;
  P.clearAvatarObjectUrlCache = JE.helpers.clearAvatarObjectUrlCache;
  P.hydrateAvatarImages = JE.helpers.hydrateAvatarImages;
  P.fetchRequests = fetchRequests;
  P.fetchIssues = fetchIssues;
  P.fetchHistory = fetchHistory;
  P.getIssueMediaType = getIssueMediaType;
  P.getIssueTmdbId = getIssueTmdbId;
  P.loadAllData = loadAllData;
  P.saveView = saveView;
  P.handleRequestAction = handleRequestAction;
  P.handleApproveWithOptions = handleApproveWithOptions;
  P.handleRemoveRequest = handleRemoveRequest;
})();
