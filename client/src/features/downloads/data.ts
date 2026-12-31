import type { Dependencies, Issue, Media, State, List, Page, Section } from "./types";
import { keptPages } from '../../core/kept-pages';
import type { LiveChange } from '../../core/live';
import { record, readItems, readIssues, readMedia, response, pages } from "./validation";
import { activeContainer } from './active-container';
import { runtime, type Lease } from './runtime';
import { createAnswers, KEEP_MS, type Question } from './answers';
import { createRequestActions } from './request-actions';
import { requestsUnder } from './known-requests';
import { createRequestsVisibility } from './requests-changed';
import { isUncheckedTitles, uncheckedTitlesText } from '../shared/unchecked-titles';
import { isUntoldFailure } from '../shared/untold-failures';
import { isAway, outlasts } from '../shared/last-shown';
import { errorBody, errorStatus } from '../shared/seerr-failure';
/**
 * A request card's button with this mark on it (written out: engines before Chrome 88 have no :is()). One of an older list
 * (data-older) holds nothing: it cannot be pressed.
 */
const buttonWith = (mark: string): string => ['approve', 'decline', 'remove', 'options']
  .map(name => `.je-request-${name}-btn:not([data-older])${mark}`).join(', ');
const POINTED_AT = buttonWith(':hover'), FOCUSED = buttonWith(':focus');
/** The queue moves: of what the browser kept only what the server would still show (ArrReads.Queue). */
const QUEUE_MS = 10 * 60_000;
const SECTIONS: readonly Section[] = ['downloads', 'requests', 'issues', 'history'];
/** How the questions of each section begin. */
const ASKED: Record<Section, string> = { downloads: '/arr/queue', requests: '/arr/requests', issues: 'issues ', history: '/arr/history' };
export function install(deps: Dependencies) {
  const {JE, P, host, getApi} = deps;
  const life = runtime(deps);
  if(life.installed.has('data'))return;
  life.installed.add('data');
  keptPages(JE.live);

  // requests-page-render.js loads after this module — resolve renderPage at call
  // time. Forwards arguments: renderPage(targetContainer) is used by custom-tab
  // mode to render into a container other than the standalone page.
  const renderPage = (...args: Parameters<Page["renderPage"]>) => P.renderPage(...args);

  const logPrefix = '🪼 Jellyfin Enhanced: Requests Page:';

  // State management
  /** The account the shown request list belongs to; a read that is under way changes nothing until it answers. */
  let requestsOwner: Lease | undefined;
  /** When the lists were last read completely. */
  let readAt = 0;
  /** The Spoiler Guard, or what the server answers, changed since then: the lists may name what is now hidden. */
  let outdated = false;
  /** Seerr refused this account the issues: they are not asked for again until something changed. */
  let issuesRefused = false;
  /** When the server gave what a section shows. */
  const givenAt: Record<Section, number> = { downloads: 0, requests: 0, issues: 0, history: 0 };
  /** Whether this account's remembered Requests and Issues filters were read (once per sign-in, upstream c930a60b). */
  let viewRestored = false;
  const state: State = {
    downloads: [], requests: [], requestsPage: 1, requestsTotalPages: 1, requestsFilter: "all", canApproveRequests: false,
    issues: [], issuesPage: 1, issuesTotalPages: 1, issuesError: false, issuesFilter: "open",
    history: [], historyVisible: true, historyPage: 1, historyTotalPages: 1,
    isLoading: false, pollTimer: null, pageVisible: false, previousPage: null,
    locationSignature: null, locationUnsubscribe: null,
    downloadsActiveTab: "all", downloadsSearchQuery: "", downloadsSearchVisible: false,
    _customTabContainer: null,
    unread: new Set(SECTIONS), notUpdated: new Set(), placeholders: {},
  };
  P.state = state;
  const answers = createAnswers(life.captureIdentity, () => keptPages(JE.live));

  /** A section waits for an answer. */
  function markUnread(section: Section): void {
    state[`${section}Error`] = false;
    state.notUpdated?.delete(section);
    state.unread?.add(section);
  }

  /** Empties the lists: they are another account's, or too old to be shown before they are read again. */
  function resetLists(): void {
    answers.forget();
    requestsOwner=undefined;
    visibility.reset();
    Object.assign(state, {
      downloads: [], requests: [], issues: [], history: [], canApproveRequests: false,
      requestsPage: 1, requestsTotalPages: 1, issuesPage: 1, issuesTotalPages: 1, historyPage: 1, historyTotalPages: 1,
      downloadsUnchecked: false, historyUnchecked: false,
      placeholders: {},
    });
    SECTIONS.forEach(markUnread);
  }

  // Requests/issues/history and the approve permission all belong to the
  // signed-in Seerr-linked user — wipe them on a user switch so the page
  // re-fetches as the new user instead of rendering the previous user's data.
  const unsubscribeSession=JE.session?.onUserChange('requests-page', () => {
    life.invalidate();
    forgetDecisions();
    issuesRefused = state.issuesPermissionDenied = state.requestsNoAccount = false; // the previous user's
    resetLists();
    _toastedDownloadsErrors.clear();
    forgetIssueMedia();
    // The Downloads filter and search were the previous account's choices.
    state.downloadsActiveTab = "all";
    state.downloadsSearchQuery = "";
    state.downloadsSearchVisible = false;
    // The Requests and Issues filters are per user too: the new user's are read on the next load.
    state.requestsFilter = "all";
    state.issuesFilter = "open";
    viewRestored = false;
    for(const node of document.querySelectorAll('#je-downloads-container, #je-downloads-container-tab'))node.replaceChildren();
    // Keep an existing poll lifetime: its next tick uses the new account.
    if(P.renderPage && (state.pageVisible || state._customTabMode || state._pluginPageVisible))P.renderPage();
  });

  if(typeof unsubscribeSession==='function')life.cleanup(()=>unsubscribeSession());
  life.listen(window, 'je:spoiler-state-changed', () => { outdated = true; answers.forget(); forgetIssueMedia(); });

  /** Titles and posters of issues. A new one once they are another account's or the Spoiler Guard changed: what is still on its way goes into the old. */
  let issueMediaCache = new Map<string, Media|null>();
  /** Those of the lists this browser kept: they stand until Seerr has said them again, or when it does not. */
  let issueMediaOfBefore = new Map<string, Media>();
  function forgetIssueMedia(): void { issueMediaCache = new Map(); issueMediaOfBefore = new Map(); }

  /** Whether this section is asked for: a list nobody sees is not. */
  function shows(section: Section): boolean {
    const config = JE.pluginConfig;
    const arr = config?.ShowDownloadsInRequests !== false;
    if (section === 'downloads') return arr;
    if (section === 'history') return arr && !!config?.DownloadsShowHistory;
    return !!config?.JellyseerrEnabled && (section === 'requests' || !!config.DownloadsPageShowIssues && !issuesRefused);
  }

  const get = (path: string): Question => ({
    key: path,
    read: anew => JE.core.api.plugin(path, anew ? { skipCache: true } : undefined),
    last: () => JE.core.api.plugin(`${path}${path.includes('?') ? '&' : '?'}last=true`),
  });
  /**
   * For a section nothing is on screen of yet: draws what the server was told last, until the current answer is there.
   * That one follows at once and replaces it, also when it is a failure.
   */
  function opening(section: Section, lease: Lease, put: (data: Record<string, unknown>) => void): ((older: unknown, at?: number) => void) | undefined {
    if (!state.unread?.has(section)) return undefined;
    return (older, at) => { if (lease.current()) { put(response(older)); said(section, at); show(lease, section); } };
  }
  /** The section shows what the server said then: just now, or before, when that is known. */
  function said(section: Section, at = Date.now()): void {
    givenAt[section] = at;
    state.notUpdated?.delete(section);
  }
  /** Whether what a section shows stays when it could not be read again. */
  function outlives(section: Section, error: unknown): boolean {
    if (state.unread?.has(section) || state[`${section}Error`] || (section === 'requests' && (state.requestsPartial || state.requestsNoAccount))) return false;
    return outlasts(JE.live?.kept, error, givenAt[section]);
  }
  /** Keeps what a section shows when it could not be read again; false when there is nothing, or it must not stay. */
  function stays(section: Section, error: unknown): boolean {
    // What was refused is not shown again either, as the page opens the next time.
    if (!isAway(error)) answers.refused(ASKED[section]);
    if (!outlives(section, error)) return false;
    (state.notUpdated ??= new Set()).add(section);
    return true;
  }
  /** What to ask the server for a section: the queue, or one page of a list under a filter (both as chosen now). */
  function question(section: Section, page?: number, filter?: string): Question {
    if (section === 'downloads') return { ...get('/arr/queue'), within: QUEUE_MS };
    const take = state[`${section}PageSize`] ?? getPageSize(section);
    const skip = ((page ?? state[`${section}Page`]) - 1) * take;
    if (section === 'history') return get(`/arr/history?${new URLSearchParams({ take: String(take), skip: String(skip) }).toString()}`);
    if (section === 'requests') {
      const chosen = filter ?? state.requestsFilter;
      return get(`/arr/requests?${new URLSearchParams({ take: String(take), skip: String(skip), filter: chosen === 'all' ? '' : chosen }).toString()}`);
    }
    const query = { take, skip, filter: filter ?? (state.issuesFilter || 'open'), sort: 'added' };
    return {
      key: `issues ${JSON.stringify(query)}`,
      completes: true, // with the titles, which Seerr's list lacks
      read: () => getApi().ajax({
        type: "GET",
        url: getApi().getUrl("/JellyfinEnhanced/jellyseerr/issue", query),
        dataType: "json",
        headers: { "X-Jellyfin-User-Id": getApi().getCurrentUserId() },
      }),
    };
  }

  /** A list could not be read. */
  function failed(list: string, error: unknown): void {
    console.error(`${logPrefix} Failed to fetch ${list}:`, error);
    state.signedOut = errorStatus(error) === 401;
  }

  /**
   * Fetch download queue from backend
   */
  async function fetchDownloads(done?: (lease: Lease) => void) {
    const lease=life.capture("downloads");
    if(!lease.current())return null;
    try {
      const data = response(await answers.take(question("downloads"), false, opening("downloads", lease, showDownloads)));
      if (!lease.current()) return null;
      showDownloads(data);
      said("downloads");
      // Surface per-instance queue errors so a 401 / timeout / SSRF-reject on one
      // instance doesn't silently produce a "looks empty" downloads page.
      surfaceDownloadsErrors(data.errors);
      return data;
    } catch (error) {
      failed("downloads", error);
      if (lease.current() && !stays("downloads", error)) {state.downloads = [];state.downloadsError=true;state.unread?.delete("downloads");}
      return null;
    } finally { done?.(lease); }
  }

  /** Puts an answer of arr/queue into the page's state. */
  function showDownloads(data: Record<string, unknown>): void {
    const errors=failures(data);
    state.signedOut = false;
    state.downloads = readItems(data.items);
    state.unread?.delete("downloads");
    state.downloadsUnchecked=errors.some(isUncheckedTitles);
    // As with the history: nothing to show while an instance failed is a failure, not an empty queue.
    state.downloadsError=state.downloads.length===0 && errors.length>0 && !state.downloadsUnchecked;
  }

  // Once-per-session dedup. Self-heals: when an error stops appearing in a subsequent fetch
  // the memo entry is dropped so future occurrences re-toast.
  const _toastedDownloadsErrors = new Set<string>();
  function surfaceDownloadsErrors(errors: unknown) {
    if (!Array.isArray(errors) || errors.length === 0) {
      _toastedDownloadsErrors.clear();
      return;
    }
    const seenThisTick = new Set<string>();
    errors.forEach(function(value: unknown) {
      const err = response(value);
      const key = (err.source || "") + "|" + (err.instanceName || "") + "|" + (err.reason || "");
      seenThisTick.add(key);
      if (_toastedDownloadsErrors.has(key)) return;
      _toastedDownloadsErrors.add(key);
      const sentence = isUncheckedTitles(value) ? uncheckedTitlesText(JE.t)
        : isUntoldFailure(value) ? JE.t?.("downloads_unavailable") || "Some downloads can't be shown right now. Your administrator can see why." : null;
      if (typeof JE?.toast === "function") {
        JE.toast(
          sentence !== null ? JE.escapeHtml(sentence) :
          JE.t("downloads_queue_failed", {
            source: JE.escapeHtml(err.source || "Arr"), name: JE.escapeHtml(err.instanceName || JE.t("requests_unknown")), reason: JE.escapeHtml(err.reason),
          }), undefined, { failed: true }
        );
      }
      console.warn(sentence !== null ? `${logPrefix} ${err.reason}` : `${logPrefix} ${err.source || "Arr"} queue "${err.instanceName}" error: ${err.reason}`);
    });
    Array.from(_toastedDownloadsErrors).forEach(function(k) {
      if (!seenThisTick.has(k)) _toastedDownloadsErrors.delete(k);
    });
  }

  // The three paged lists share one grid layout, so each page holds whole rows.
  // History's endpoint caps a page at 50 cards.
  const PAGED_LISTS = {
    requests: { grid: ".je-requests-grid", sizeKey: "requestsPageSize", max: 200 },
    issues: { grid: ".je-issues-grid", sizeKey: "issuesPageSize", max: 200 },
    history: { grid: ".je-history-grid", sizeKey: "historyPageSize", max: 48 },
  } as const;

  let seenColumns: { width: number; columns: number } | undefined;

  /**
   * Cards per page for a list: whole rows of its grid, so a wide window never
   * ends on a partial row. Uses the live column count when the grid is on
   * screen, or the last one seen at this window width (a page without cards has
   * no grid, and another size would start the list again at page 1), otherwise
   * estimates it from the viewport (340px columns, 1.1em gap).
   * @param {"requests"|"issues"|"history"} list
   * @returns {number}
   */
  function getPageSize(list: List) {
    const { grid: selector, max } = PAGED_LISTS[list];
    const grid = document.querySelector(selector);
    // A grid on a page that is hidden gives its rule instead of its columns.
    const tracks = grid ? getComputedStyle(grid).gridTemplateColumns : "none";
    if (tracks !== "none" && !tracks.includes("(")) seenColumns = { width: window.innerWidth, columns: tracks.split(" ").length };
    const columns = seenColumns?.width === window.innerWidth ? seenColumns.columns : Math.max(1, Math.floor((window.innerWidth * 0.94 + 16) / 356));
    const rows = Math.min(Math.max(4, Math.ceil(12 / columns)), Math.floor(max / columns));
    return Math.min(max, columns * Math.max(1, rows));
  }

  // The window can be resized across a column-count boundary: refetch with the
  // new page size so the last row stays full.
  const refetchers = { requests: () => fetchRequests(), issues: () => fetchIssues(), history: () => fetchHistory() };
  let pageSizeResizeTimer: number | undefined;
  life.cleanup(()=>clearTimeout(pageSizeResizeTimer));
  life.listen(window,"resize", () => {
    const resizeLease=life.capture();
    clearTimeout(pageSizeResizeTimer);
    pageSizeResizeTimer = setTimeout(() => {
      if(!resizeLease.current())return;
      const lease=resizeLease;
      const stale = (["requests", "issues", "history"] as const).filter((list) => {
        const { grid, sizeKey } = PAGED_LISTS[list];
        return state[sizeKey] && document.querySelector(grid) && getPageSize(list) !== state[sizeKey];
      });
      if (stale.length) Promise.all(stale.map((list) => refetchers[list]())).then(() => { stale.forEach((list) => show(lease, list)); });
    }, 250);
  });

  const visibility = createRequestsVisibility(state, (t, type, fn) => life.listen(t, type, fn), () => {
    const lease = life.capture();
    void fetchRequests().then(() => { show(lease, 'requests'); });
  });

  /** Pages hold whole rows: with another size than before, the list starts again at its first page. */
  function fitPage(list: List): void {
    const { sizeKey } = PAGED_LISTS[list];
    const pageSize = getPageSize(list);
    if (pageSize === state[sizeKey]) return;
    state[sizeKey] = pageSize;
    state[`${list}Page`] = 1;
  }

  /** Whether the page asked for is past the end (its last cards are gone). Moves to the last page: ask for that one. */
  function pastTheEnd(list: List, totalPages: number): boolean {
    const page = `${list}Page` as const;
    if (state[page] <= totalPages) return false;
    state[page] = totalPages;
    return true;
  }

  /**
   * Fetch requests from backend
   * @param read - `again`: asking for the last page after one past the end; not repeated. The list shrank: what was read ahead is outdated. `fresh`: see readAfterAction.
   */
  async function fetchRequests({ again = false, fresh = false } = {}, done?: (lease: Lease) => void): Promise<Record<string, unknown> | null> {
    const lease = life.capture('requests');
    if(!lease.current())return null;
    try {
      fitPage("requests");
      const seen = listAsked();
      const data = response(await answers.take(question("requests"), fresh || again, opening("requests", lease, showRequests)));
      if (!lease.current()) return null;
      if (pastTheEnd("requests", pages(data.totalPages)) && !again) return await fetchRequests({ again: true, fresh }, done);
      showRequests(data);
      said("requests");
      if (!state.requestsOlder) seen();
      // A read after an action has no news of its own: actionEnded has announced it.
      visibility.loaded(!fresh);

      return data;
    } catch (error) {
      const noAccount = errorStatus(error) === 404; // the one reason for this answer
      if (!noAccount) failed("requests", error);
      if (lease.current() && !stays("requests", error)) {requestsOwner=undefined;state.requests = [];state.requestsError=!noAccount;state.requestsNoAccount=noAccount;state.canApproveRequests=false;state.unread?.delete("requests");}
      return null;
    } finally { done?.(lease); }
  }

  /** Puts an answer of arr/requests for this account into the page's state. */
  function showRequests(data: Record<string, unknown>): void {
    state.requests = readItems(data.requests);state.requestsError=state.requestsNoAccount=false;
    state.requestsTotalPages = pages(data.totalPages);
    state.canApproveRequests = data.canApproveRequests === true;
    state.requestsDatabase = typeof data.seerrDatabase === 'string' ? data.seerrDatabase : undefined;
    // Somebody may have decided on a request since an older list was read: nobody acts on it before the current one is there.
    state.requestsOlder = data.older === true;
    state.requestsPartial = data.partial === true;
    requestsOwner=state.requestsOlder ? undefined : life.captureIdentity();
    state.unread?.delete("requests");
  }

  function getIssueMediaType(issue: Issue) {
    const media = issue?.media || {};
    return (media.mediaType || issue?.mediaType || issue?.type || "").toLowerCase();
  }

  function getIssueTmdbId(issue: Issue) {
    const media = issue?.media || {};
    return media.tmdbId || issue?.tmdbId || null;
  }

  function applyIssueMediaDetails(issue: Issue, details: Media|null|undefined, mediaType: string) {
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
      backdropPath: details.backdropPath || details.backdrop_path, // none in the answer: it may have been taken out
      releaseDate: releaseDate || issue.media?.releaseDate,
      firstAirDate: firstAirDate || issue.media?.firstAirDate,
      tmdbId: tmdbId || issue.media?.tmdbId,
      mediaType: mediaType || issue.media?.mediaType,
      mediaInfo: mediaInfo || issue.media?.mediaInfo,
    };

    return issue;
  }

  async function fetchIssueMediaDetails(mediaType: string, tmdbId: number|null) {
    if ((mediaType!=="tv" && mediaType!=="movie") || !tmdbId || !Number.isSafeInteger(tmdbId) || tmdbId<1) return null;
    const cacheKey = `${mediaType}:${tmdbId}`;
    if (issueMediaCache.has(cacheKey)) return issueMediaCache.get(cacheKey);

    const path = mediaType === "tv"
      ? `/JellyfinEnhanced/jellyseerr/tv/${tmdbId}`
      : `/JellyfinEnhanced/jellyseerr/movie/${tmdbId}`;

    // Seerr media details carry per-user request state — don't let a
    // response spanning a user switch repopulate the reset cache.
    const lease = life.capture(), cache = issueMediaCache;
    try {
      const data = response(await getApi().ajax({
        type: "GET",
        url: getApi().getUrl(path),
        dataType: "json",
        headers: { "X-Jellyfin-User-Id": getApi().getCurrentUserId() },
      }));
      const media = readMedia(data);
      if (lease.current()) {
        if(cache.size>=200){const oldest=cache.keys().next().value;if(oldest!==undefined)cache.delete(oldest);}
        cache.set(cacheKey, media);
      }
      return media;
    } catch (error) {
      // Not cached: a transient failure must not blank this issue's media until the cache clears,
      // and only answers count against the cache cap. The next load asks again.
      console.warn(`${logPrefix} Failed to fetch issue media details:`, error);
      return null;
    }
  }

  /**
   * Fetch issues from Jellyseerr
   * @param again - Asking for the last page after one past the end; not repeated.
   */
  async function fetchIssues(again = false, done?: (lease: Lease) => void): Promise<Record<string, unknown> | null> {
    const lease = life.capture('issues');
    if(!lease.current())return null;
    if (!JE.pluginConfig?.JellyseerrEnabled || !JE.pluginConfig?.DownloadsPageShowIssues) {
      state.issues = [];
      state.issuesTotalPages = 1;
      state.issuesError = false;
      return null;
    }
    if (issuesRefused) return null;

    try {
      fitPage("issues");
      const asked = question("issues"), keep = answers.keeper(asked);
      const data = response(await answers.take(asked, again, opening("issues", lease, showIssues)));
      if (!lease.current())return null;
      if (pastTheEnd("issues", issuePages(data)) && !again) return await fetchIssues(true, done);
      showIssues(data);
      said("issues");
      await fillIssues(lease);
      if (!lease.current()) return null;
      // (Nothing but what the page draws.)
      keep({ pageInfo: data.pageInfo, totalPages: data.totalPages, results: state.issues });
      return data;
    } catch (error) {
      // No right to view issues in Seerr, or no account there: the page then has no issues section.
      const refused = errorStatus(error) === 403 || errorBody(error).code === 'unlinked';
      if (!refused) failed("issues", error);
      if (!lease.current()) return null; // stale failure (incl. a refusal) belongs to the previous user
      if (stays("issues", error)) return null;
      state.issues = [];
      state.issuesTotalPages = 1;
      state.issuesError = !refused;
      state.unread?.delete("issues");
      if (refused) { issuesRefused = true; leaveOutIssues(true); }
      return null;
    } finally { done?.(lease); }
  }

  const issuePages = (data: Record<string, unknown>) => pages(record(data.pageInfo) ? data.pageInfo.pages : data.totalPages);

  const issueKey = (issue: Issue): string => `${getIssueMediaType(issue)}:${getIssueTmdbId(issue)}`;
  /** What of it is said at all. */
  const given = (media: Media | undefined): Media => Object.fromEntries(Object.entries(media ?? {}).filter(([, value]) => value !== undefined));

  /** Puts an answer of Seerr's issue list into the page's state. Titles that were read before are there at once. */
  function showIssues(data: Record<string, unknown>): void {
    state.issues = readIssues(data.results).map(issue => {
      const mediaType = getIssueMediaType(issue), key = issueKey(issue);
      if (issueMediaCache.has(key)) return applyIssueMediaDetails(issue, issueMediaCache.get(key), mediaType);
      // What the browser kept has its titles, and the list of now has none.
      if (data.older === true && issue.media?.title) issueMediaOfBefore.set(key, issue.media);
      const before = issueMediaOfBefore.get(key);
      return before ? { ...issue, media: { ...before, ...given(issue.media) } } : { ...issue, untitled: true };
    });
    state.issuesTotalPages = issuePages(data);
    state.issuesError = false;
    state.unread?.delete("issues");
    leaveOutIssues(false);
  }

  /** Seerr lists an issue without its title and poster: shows the list, then the titles as they arrive, those close together at once. */
  async function fillIssues(lease: Lease): Promise<void> {
    const open = state.issues.filter(issue => !issueMediaCache.has(issueKey(issue)));
    if (open.some(issue => issue.untitled)) show(lease, "issues");
    let drawing: number | undefined;
    await Promise.all(open.map(async issue => {
      const mediaType = getIssueMediaType(issue);
      const details = await fetchIssueMediaDetails(mediaType, getIssueTmdbId(issue));
      if (!lease.current()) return;
      delete issue.untitled;
      applyIssueMediaDetails(issue, details, mediaType);
      drawing ??= setTimeout(() => { drawing = undefined; show(lease, "issues"); }, 100);
    }));
    clearTimeout(drawing); // the caller draws the whole list
  }

  /**
   * Fetch bounded ARR download history (recently imported/failed items) from backend
   * @param again - Asking for the last page after one past the end; not repeated.
   */
  async function fetchHistory(again = false, done?: (lease: Lease) => void): Promise<Record<string, unknown> | null> {
    if (!JE.pluginConfig?.DownloadsShowHistory) {
      state.history = [];
      state.historyVisible = false;
      return null;
    }

    const lease = life.capture('history');
    if(!lease.current())return null;
    try {
      fitPage("history");
      const data = response(await answers.take(question("history"), again, opening("history", lease, showHistory)));
      if (!lease.current()) return null;
      if (pastTheEnd("history", historyPages(data)) && !again) return await fetchHistory(true, done);
      showHistory(data);
      said("history");
      return data;
    } catch (error) {
      failed("history", error);
      if (lease.current() && !stays("history", error)) {state.history = [];state.historyError=true;state.historyUnchecked=false;state.unread?.delete("history");}
      return null;
    } finally { done?.(lease); }
  }

  const failures = (data: Record<string, unknown>): unknown[] => Array.isArray(data.errors) ? data.errors : [];
  // While something could not be read the count is too small: the page asked for is not past the end, and is the
  // one to show again afterwards.
  const historyPages = (data: Record<string, unknown>) => Math.max(pages(data.totalPages), failures(data).length > 0 ? state.historyPage : 1);

  /** Puts an answer of arr/history into the page's state. */
  function showHistory(data: Record<string, unknown>): void {
    const errors = failures(data);
    state.signedOut = false;
    state.history = readItems(data.items);
    // Nothing to show while an instance failed is not "no history".
    state.historyError = state.history.length === 0 && errors.length > 0;
    state.historyUnchecked = errors.length > 0 && errors.every(isUncheckedTitles);
    state.historyVisible = data.visible !== false;
    state.historyTotalPages = historyPages(data);
    state.unread?.delete("history");
  }

  const showAnswer: Record<List, (data: Record<string, unknown>) => void> = { requests: showRequests, issues: showIssues, history: showHistory };

  /** What the unfiltered list tells about the filter and page of the requests chosen now. */
  const knownRequests = () => requestsUnder(state.requestsFilter, state.requestsPage, state.requestsPageSize ?? getPageSize("requests"),
    page => answers.last(question("requests", page, "all"))?.value);

  /**
   * A filter or page was chosen: shows what the server last said to it, or what the unfiltered requests tell about it, or
   * placeholders, until the list is read again.
   * @param newFilter - How many pages the list has under it is not known yet.
   */
  function showChosen(list: List, newFilter: boolean): void {
    const asked = question(list), all = list === "requests" ? knownRequests() : undefined, before = answers.before(asked);
    const known = answers.last(asked) ?? (all?.partial ? before : undefined) ?? (all && { value: all, at: undefined }) ?? before, were = state[list].length;
    if (known !== undefined) {
      showAnswer[list](response(known.value));
      said(list, known.at);
      if (list === "requests") (state.placeholders ??= {}).requests = Math.max(1, were - state.requests.length);
    }
    else {
      (state.placeholders ??= {})[list] = were;
      state[list] = [];
      if (newFilter) state[`${list}TotalPages`] = 1;
      markUnread(list);
    }
    P.renderSection(list);
  }

  /** The pointer rests on a filter or page button: asks for what it will show, unless that is known. */
  function prepareChoice(list: List, page: number, filter?: string, opening = true): void {
    const next = question(list, page, filter);
    if (answers.last(next) === undefined) answers.prepare(next, opening);
  }

  /** Lists are mostly read forwards: asks for the page after the one shown, unless that is known. */
  function prepareNext(...lists: List[]): void {
    for (const list of lists) {
      const next = state[`${list}Page`] + 1;
      if (shows(list) && next <= state[`${list}TotalPages`]) prepareChoice(list, next, undefined, false);
    }
  }

  const REQUEST_FILTERS = ["all", "pending", "processing", "comingsoon", "available"];
  const ISSUE_FILTERS = ["open", "resolved"];
  const viewKey = () => `je-requests-view:${host.ApiClient?.getCurrentUserId?.() || ""}`;

  const isOld = (): boolean => readAt > 0 && Date.now() - readAt > KEEP_MS;

  /** The page is about to be shown: with this account's filters, and without lists that are too old. */
  function beginVisit(): void {
    restoreView();
    if (!outdated && !isOld()) {
      // One that could not be read again since then is as old as it is, however lately the others were read.
      for (const section of state.notUpdated ?? []) if (Date.now() - givenAt[section] > KEEP_MS) { state[section] = []; markUnread(section); }
      return;
    }
    readAt = 0;
    outdated = false;
    resetLists();
  }

  /** The user is about to open the page: asks for everything it will show. */
  function prepare(): void {
    beginVisit();
    for (const section of SECTIONS) {
      if (!shows(section)) continue;
      if (section !== 'downloads') fitPage(section);
      answers.prepare(question(section), state.unread?.has(section) === true);
    }
  }

  /**
   * Restores the signed-in user's last Requests and Issues filter once per sign-in. The Downloads tab is not kept:
   * the queue changes too fast for last visit's status to still be there.
   */
  function restoreView() {
    if (viewRestored) return;
    viewRestored = true;
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(viewKey()) || "{}");
      if (!record(saved)) return;
      if (typeof saved.requestsFilter === "string" && REQUEST_FILTERS.includes(saved.requestsFilter)) state.requestsFilter = saved.requestsFilter;
      if (typeof saved.issuesFilter === "string" && ISSUE_FILTERS.includes(saved.issuesFilter)) state.issuesFilter = saved.issuesFilter;
      state.issuesPermissionDenied = saved.noIssues === true;
    } catch (_) { /* storage blocked or unreadable: keep the defaults */ }
  }

  /** Remembers the current Requests and Issues filter for the signed-in user, and whether they may view issues. */
  function saveView() {
    try {
      localStorage.setItem(viewKey(), JSON.stringify({ requestsFilter: state.requestsFilter, issuesFilter: state.issuesFilter, ...(state.issuesPermissionDenied ? { noIssues: true } : {}) }));
    } catch (_) { /* storage blocked: the filter just resets next visit */ }
  }

  /** Whether the page is drawn without issues, from now on also as it opens: whoever may not view them sees no trace of them. */
  function leaveOutIssues(out: boolean): void {
    if (!!state.issuesPermissionDenied === out) return;
    state.issuesPermissionDenied = out;
    saveView();
  }

  /** Whether the focus was moved with keys or a remote. A press leaves it on the button it hit long after the pointer has gone: nobody rests there. (Other keys, off a TV, leave it where it is.) */
  let usesKeys = true;
  /** When a finger was the last to touch the screen or to be over something. It leaves the mark of the pointer on a button, some until another is pressed: that counts for the press alone. */
  let touchedAt = 0;
  const isTouch = (event: Event): boolean => (event as PointerEvent).pointerType === 'touch';
  life.listen(host, 'pointerdown', event => { usesKeys = false; touchedAt = isTouch(event) ? Date.now() : 0; }, true);
  life.listen(host, 'pointermove', event => { if (!isTouch(event)) touchedAt = 0; }, true);
  life.listen(host, 'keydown', event => {
    const { key, ctrlKey, altKey, metaKey } = event as KeyboardEvent;
    if (key === 'Tab' && !ctrlKey && !altKey && !metaKey || JE.core.ui.isTvLayout()) usesKeys = true;
  }, true);
  const isLeftover = (): boolean => touchedAt > 0 && Date.now() - touchedAt > 2000;
  const isRestedOn = (): boolean => !!document.querySelector(POINTED_AT) && !isLeftover() || usesKeys && !!document.querySelector(FOCUSED);
  /** Ends the wait of a list for a button to be left; undefined when none waits. */
  let stopWaiting: (() => void) | undefined;
  life.cleanup(() => stopWaiting?.());
  /**
   * Draws the section that was read. A list that moved under a pointer or focus resting on Approve, Decline or Remove would take
   * the click to another request: the page then stays as it is until that button is left. That is looked at once a second for a
   * minute (a phone says nothing when it takes the mark off a button); whoever rests longer is waited for without looking,
   * until something is left or, on a phone, the screen is touched again.
   */
  function show(lease: Lease, section?: Section, tries = 60): void {
    // A read that a newer one replaced must not take the redraw that waits for the newer one with it.
    if (!lease.current()) return;
    const waited = !!stopWaiting;
    stopWaiting?.();
    stopWaiting = undefined;
    if (!isRestedOn()) {
      if (section && !waited) P.renderSection(section);
      else renderPage();
      return;
    }
    const lookIn = (left: number): void => {
      const timer = setTimeout(() => { show(lease, undefined, left); }, 1000);
      stopWaiting = () => { clearTimeout(timer); };
    };
    if (tries > 0) { lookIn(tries - 1); return; }
    const LEFT = ['mouseout', 'focusout', 'pointerdown'];
    const moved = (): void => { stopWaiting?.(); lookIn(60); };
    for (const event of LEFT) document.addEventListener(event, moved);
    stopWaiting = () => { for (const event of LEFT) document.removeEventListener(event, moved); };
  }

  /**
   * Reads everything the page shows, or only `sections` of it. Each is drawn as its answer arrives; what is on screen
   * stays until then.
   */
  async function loadAllData(sections: readonly Section[] = SECTIONS) {
    const lease=life.capture("load");
    if(!lease.current())return;
    // (One section was switched on, and the others are too old by now: they are read as well.)
    if (outdated || isOld()) sections = SECTIONS;
    // A page left open keeps its lists and the place in them, however old, unless they may name what is now hidden.
    if (outdated) beginVisit();
    else restoreView();
    state.isLoading = true;
    // An emptied list of requests (another account, or it may name what is now hidden) has nothing to hold still for. Nor has a
    // page with nothing in it yet: with its layout (the dashboard, an address with `#!`) Jellyfin takes the one before away.
    if (state.unread?.has('requests') || !activeContainer(state)?.hasChildNodes()) renderPage();
    else if (state.unread?.size) show(life.capture());

    const read: Record<Section, (done: (drawn: Lease) => void) => Promise<unknown>> = {
      downloads: fetchDownloads, requests: done => fetchRequests({}, done), issues: done => fetchIssues(false, done), history: done => fetchHistory(false, done),
    };
    await Promise.all(sections.filter(shows).map(section => read[section](drawn => { show(drawn, section); })));

    if(!lease.current())return;
    state.isLoading = false;
    readAt = Date.now();
    prepareNext('requests', 'issues', 'history');
  }

  /** What these change about the page is in the server's answers. */
  const IN_ANSWERS = ['DownloadsFilterByUserRequests', 'DownloadsHistoryAdminOnly', 'JellyseerrEnabled'];

  /** What is on screen stays, in the page and filter chosen, until the new answers are there. */
  function takeOver(change: LiveChange, shown: boolean): void {
    const anew = change.answers || IN_ANSWERS.some(name => change.config.has(name));
    if (anew) {
      issuesRefused = false; // asked for once more; until then the section stays out
      answers.forget();
      // (A list asked for before the change is not to arrive after it, nor may its buttons act before the new one is there.)
      life.invalidate();
      if (change.answers || change.config.has('DownloadsFilterByUserRequests') || change.config.has('JellyseerrEnabled')) { requestsOwner = undefined; state.requestsOlder = 'live'; }
      if (!shown) outdated = true;
    }
    // A section that is gone is read anew when it comes back.
    for (const section of SECTIONS) if (!shows(section)) { state[section] = []; markUnread(section); }
    if (change.answers || change.config.has('ArrLinksEnabled')) P.renewLinks();
    if (!shown) return;
    renderPage();
    const wanted = anew ? SECTIONS : SECTIONS.filter(section => shows(section) && state.unread?.has(section));
    if (wanted.length) void loadAllData(wanted);
  }

  /** Try again: the sections that failed show that they are being read. */
  function retry(): Promise<void> {
    for (const section of SECTIONS) {
      if (state[`${section}Error`]) markUnread(section);
    }
    return loadAllData();
  }

  const { forgetDecisions, listAsked, ...actions } = createRequestActions(deps, {
    owner: () => requestsOwner,
    outdated: () => { answers.acted(); },
    readAnew: () => fetchRequests({ fresh: true }),
    draw: lease => { show(lease, 'requests'); },
  });

  P.clearAvatarObjectUrlCache = JE.helpers.clearAvatarObjectUrlCache;
  P.hydrateAvatarImages = JE.helpers.hydrateAvatarImages;
  P.fetchRequests = fetchRequests;
  P.fetchIssues = fetchIssues;
  P.fetchHistory = fetchHistory;
  P.getIssueMediaType = getIssueMediaType;
  P.getIssueTmdbId = getIssueTmdbId;
  P.loadAllData = () => loadAllData();
  P.beginVisit = beginVisit;
  P.takeOver = takeOver;
  P.forget = resetLists;
  P.prepare = prepare;
  P.prepareChoice = prepareChoice;
  P.prepareNext = prepareNext;
  P.showChosen = showChosen;
  P.show = show;
  P.retry = retry;
  P.saveView = saveView;
  Object.assign(P, actions);

}
