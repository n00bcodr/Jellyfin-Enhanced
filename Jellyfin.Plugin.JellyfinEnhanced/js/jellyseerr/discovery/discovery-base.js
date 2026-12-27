(() => {
"use strict";
(() => {
  // client/src/features/seerr/host-discovery.ts
  function discoveryHost() {
    const host = window;
    const JE = host.JellyfinEnhanced ?? (host.JellyfinEnhanced = {});
    return { JE, api: () => host.ApiClient };
  }
  function filterOf(JE) {
    if (!JE.discoveryFilter) throw new Error("Discovery filter utilities are not loaded");
    return JE.discoveryFilter;
  }
  function sectionOf(JE) {
    if (!JE.discoverySection) throw new Error("Discovery section parts are not loaded");
    return JE.discoverySection;
  }
  function entryOf(JE) {
    if (!JE.discoveryEntry) throw new Error("Discovery entry is not loaded");
    return JE.discoveryEntry;
  }
  function bindToSession(JE, controller) {
    const lease = JE.session?.createLease?.();
    if (!lease) return;
    if (lease.signal.aborted) {
      controller.abort();
      return;
    }
    lease.signal.addEventListener("abort", () => controller.abort(), { once: true, signal: controller.signal });
  }

  // client/src/features/seerr/discovery/domain.ts
  var TMDB_MAX_PAGE = 500;
  var FEED_PAGE_SIZE = 20;
  var MAX_PAGES_PER_FEED = 4;
  var MAX_PAGES_PER_FEED_ESCALATED = 8;
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function isSeerrResult(value) {
    return isRecord(value);
  }
  function isAbortError(error) {
    return isRecord(error) && error.name === "AbortError";
  }
  function abortError(message = "Aborted") {
    const error = new Error(message);
    error.name = "AbortError";
    return error;
  }
  function throwIfAborted(signal) {
    if (signal?.aborted) throw abortError();
  }
  function decodeError(what) {
    const error = new Error(`Unexpected ${what} response`);
    error.name = "DecodeError";
    return error;
  }
  var text = (value) => typeof value === "string" ? value : "";
  var dateOf = (item) => text(item.releaseDate) || text(item.firstAirDate);
  var ratingOf = (item) => Number(item.jeSortRating) || Number(item.voteAverage) || 0;
  var votesOf = (item) => Number(item.jeSortVotes || item.voteCount) || 0;
  function sortResults(results, sortBy) {
    if (!sortBy) return results;
    const sorted = [...results];
    if (sortBy === "vote_average.desc") {
      sorted.sort((a, b) => ratingOf(b) - ratingOf(a));
    } else if (sortBy === "vote_count.desc") {
      sorted.sort((a, b) => votesOf(b) - votesOf(a));
    } else if (sortBy === "release_date.desc") {
      sorted.sort((a, b) => dateOf(b).localeCompare(dateOf(a)));
    } else if (sortBy === "release_date.asc") {
      sorted.sort((a, b) => dateOf(a).localeCompare(dateOf(b)));
    }
    return sorted;
  }
  function clampPages(totalPages) {
    return Math.min(Number(totalPages) || 1, TMDB_MAX_PAGE);
  }
  function pageRange(start, count, total) {
    const pages = [];
    for (let page = start; page < start + count && page <= total; page++) pages.push(page);
    return pages;
  }
  function estimateYield(stats, cold, floor) {
    if (stats.fetched < 20) return cold;
    return Math.min(1, Math.max(floor, stats.rendered / stats.fetched));
  }
  var PLACES = 4;
  function pagesAtOnce(feedCount) {
    return Math.max(1, Math.floor(PLACES / feedCount));
  }
  function planPagesPerFeed(input) {
    const { wantCards, feedCount, yieldRatio, lastBatchRendered, lastBatchPages, pageBudget } = input;
    const expectedPerPage = Math.max(1, FEED_PAGE_SIZE * feedCount * yieldRatio);
    let pages = Math.min(MAX_PAGES_PER_FEED, pagesAtOnce(feedCount), Math.max(1, Math.ceil(wantCards / expectedPerPage)));
    if (lastBatchRendered === 0 && lastBatchPages > 0) {
      pages = Math.min(MAX_PAGES_PER_FEED_ESCALATED, Math.max(pages, MAX_PAGES_PER_FEED, lastBatchPages * 2));
    }
    return Math.max(1, Math.min(pages, Math.floor(pageBudget / feedCount)));
  }
  var resultKey = (item) => `${String(item.mediaType)}-${String(item.id)}`;
  function unseenResults(results, shown) {
    const batch = /* @__PURE__ */ new Set();
    return results.filter((item) => {
      const key = resultKey(item);
      if (shown.has(key) || batch.has(key)) return false;
      batch.add(key);
      return true;
    });
  }
  function decodeFeedPage(value) {
    if (value === null || value === void 0) return { results: [] };
    if (!isRecord(value)) throw decodeError("feed page");
    const rows = value.results;
    if (rows !== null && !Array.isArray(rows)) throw decodeError("feed page");
    const results = rows?.filter(isSeerrResult) ?? [];
    const total = Number(value.totalPages);
    return total > 0 ? { results, totalPages: total } : { results };
  }
  function isStatusUnknown(status) {
    return isRecord(status) && !status.active && status.reason === "unreachable";
  }
  function isUserActive(status) {
    if (isStatusUnknown(status)) throw new Error("Seerr did not say whether this is one of its accounts");
    return isRecord(status) && !!status.active && status.userFound !== false;
  }

  // client/src/features/seerr/discovery/client-list.ts
  function createClientList(JE, { key, pageSize, cardClass }) {
    const filter = () => filterOf(JE);
    let all = null;
    let withRequests = null;
    let current = [];
    let drawn = 0;
    let epoch = 0;
    const latest = () => all ? withRequests ? withRequests({ results: all }).results : all : [];
    function results(mode) {
      const facade = filter();
      const sorted = sortResults(facade.keepByFilters(key, latest()), facade.getSortMode(key));
      if (mode === "movies" || mode === "tv") return facade.filterByMediaType(sorted, mode);
      return facade.interleaveArrays(
        sorted.filter((item) => item.mediaType === "tv"),
        sorted.filter((item) => item.mediaType === "movie")
      );
    }
    function resultsForMode(mode) {
      const found = results(mode);
      return found.length === 0 && all && all.length > 0 && !filter().hasMoreFilters(key) ? latest() : found;
    }
    const more = () => drawn < current.length;
    return {
      fetched: () => all !== null,
      epoch: () => epoch,
      drawn: () => drawn,
      /** Takes a fetched list. What is drawn of it says `restart`, `append` or `align`. */
      take(items, fromNow = JE.jellyseerrAPI?.answerFromNow?.()) {
        all = items;
        withRequests = fromNow ?? null;
      },
      clear() {
        all = null;
        withRequests = null;
        current = [];
        drawn = 0;
      },
      /**
       * The first chunk that yields a card: a run of owned or hidden titles at the top of a filmography is not an empty
       * filmography. The scroll engine loads the rest. Returns whether there is more.
       */
      start(mode) {
        current = resultsForMode(mode);
        drawn = 0;
        let fragment = document.createDocumentFragment();
        while (fragment.childNodes.length === 0 && more()) {
          const chunk = current.slice(drawn, drawn + pageSize);
          fragment = filter().createCardsFragment(chunk, { cardClass });
          drawn += chunk.length;
        }
        return { fragment, more: more() };
      },
      /** Rebuilds the list from the top for a filter or sort change; returns whether there is more. */
      restart(container, mode) {
        epoch++;
        JE.jellyseerrUI?.releasePosters?.(container);
        container.replaceChildren();
        current = resultsForMode(mode);
        const chunk = current.slice(0, pageSize);
        const fragment = filter().createCardsFragment(chunk, { cardClass });
        if (fragment.childNodes.length > 0) container.appendChild(fragment);
        drawn = chunk.length;
        return more();
      },
      /** As much of the list as is drawn, as it reads now, card by card in place; returns whether there is more. */
      align(container, mode) {
        epoch++;
        current = resultsForMode(mode);
        drawn = Math.min(Math.max(drawn, pageSize), current.length);
        filter().correctCards(container, current.slice(0, drawn), { cardClass, whole: true });
        return more();
      },
      /**
       * The next chunk, the cards in view at once and the rest in slices. The chunk counts as consumed
       * only once it is in: a card that fails to build takes the chunk out again and the retry renders
       * the same chunk instead of skipping it. Returns whether there is more; null when it was given up.
       */
      async append(container, mode, size, signal) {
        if (!container) return null;
        current = resultsForMode(mode);
        const chunk = current.slice(drawn, drawn + size);
        if (chunk.length === 0) return false;
        const mine = epoch;
        const isCurrent = () => mine === epoch && !signal?.aborted;
        await filter().appendCards(container, chunk, { cardClass, isCurrent });
        if (!isCurrent()) return null;
        drawn += chunk.length;
        return more();
      }
    };
  }

  // client/src/features/seerr/discovery/first-page.ts
  var newCursor = () => ({ page: 1, hasMore: true, total: Infinity });
  function startCursor(cursor, page) {
    if (page.failed) {
      cursor.page = 0;
      cursor.hasMore = true;
      return;
    }
    cursor.total = clampPages(page.totalPages);
    cursor.hasMore = 1 < cursor.total;
  }
  function createOpening(correct) {
    const waiting = [];
    let isDrawn = false;
    return {
      corrected(answer) {
        if (isDrawn) correct(answer);
        else waiting.push(answer);
      },
      drawn() {
        isDrawn = true;
        waiting.splice(0).forEach(correct);
      }
    };
  }

  // client/src/features/seerr/discovery/navigation-record.ts
  var NAVIGATION_EVENTS = ["je:navigate", "hashchange", "popstate"];
  function listSignature(page) {
    const container = page?.querySelector(".itemsContainer");
    if (!container) return "";
    const first = container.firstElementChild;
    const label = first?.getAttribute("data-id") || first?.getAttribute("data-index") || first?.textContent?.trim().slice(0, 40) || "";
    return `${container.childElementCount}|${label}`;
  }
  function createNavigationRecord(pageHash, from) {
    const seen = from ? { ...from } : {
      visibleAtNavigation: null,
      visibleContentAtNavigation: "",
      snapshotHash: null,
      shownView: null,
      shownViewHash: null
    };
    function snapshotVisiblePage() {
      if (pageHash() === seen.snapshotHash) return;
      seen.snapshotHash = pageHash();
      seen.visibleAtNavigation = document.querySelector(".page:not(.hide)");
      seen.visibleContentAtNavigation = listSignature(seen.visibleAtNavigation);
    }
    function showed(element) {
      if (!(element instanceof HTMLElement)) return;
      seen.shownView = element;
      seen.shownViewHash = pageHash();
    }
    const onViewShow = (event) => showed(event.target);
    return {
      showed,
      state: () => ({ ...seen }),
      /** The view the router showed for the address as it is now, while it is still showing. */
      shownNow: () => seen.shownView?.isConnected && !seen.shownView.classList.contains("hide") && seen.shownViewHash === pageHash() ? seen.shownView : null,
      /** Whether a page is still the one the navigation started from, holding what it held then. */
      isStale: (page) => !!page && page === seen.visibleAtNavigation && listSignature(page) === seen.visibleContentAtNavigation,
      /** Starts recording; returns what stops it. */
      listen() {
        for (const type of NAVIGATION_EVENTS) window.addEventListener(type, snapshotVisiblePage, true);
        document.addEventListener("viewshow", onViewShow, true);
        return () => {
          for (const type of NAVIGATION_EVENTS) window.removeEventListener(type, snapshotVisiblePage, true);
          document.removeEventListener("viewshow", onViewShow, true);
        };
      }
    };
  }

  // client/src/features/seerr/discovery/reread.ts
  var MAX_REREAD = 8;
  async function rereadPages(cursor, read, signal) {
    const answers = await Promise.all(pageRange(1, Math.min(MAX_REREAD, Math.max(1, cursor.page)), cursor.total).map(read));
    throwIfAborted(signal);
    const failed = answers.findIndex((answer) => answer.failed);
    const pages = failed < 0 ? answers : answers.slice(0, failed);
    Object.assign(cursor, newCursor(), { page: pages.length });
    const last = pages[pages.length - 1];
    if (last) cursor.total = clampPages(last.totalPages);
    cursor.hasMore = cursor.page < cursor.total;
    return pages.flatMap((page) => page.results);
  }
  function inShownOrder(shown, results) {
    const now = new Map(results.map((item) => [resultKey(item), item]));
    return [...[...shown.keys()].flatMap((key) => now.get(key) ?? []), ...unseenResults(results, shown)];
  }

  // client/src/features/seerr/discovery/section-address.ts
  function createSectionAddress(JE, spec, isClientPaged) {
    const { key } = spec;
    return {
      /** The page's address without the section's filter pairs (they change in place): which page this is. */
      pageHash: () => JE.discoveryAddress?.withoutOwn?.(window.location.hash) ?? window.location.hash,
      /**
       * A section starts with what its page's address says (a link, a reload, Back to it), and with nothing narrowing it
       * where the address says nothing. `offersType`: both kinds can be shown, so All / Movies / Series is offered.
       */
      start(offersType) {
        JE.discoveryFilter?.resetFilterMode?.(key);
        JE.discoveryFilter?.resetSortMode?.(key);
        JE.discoveryAddress?.adopt?.(key, key, { withType: offersType, withSort: true, scope: isClientPaged ? "person" : "feed" });
      },
      /** What the section's controls are set to goes into its page's address (its entry is replaced). */
      write() {
        if (spec.getIdFromUrl()) JE.discoveryAddress?.write?.(key, key, true);
      },
      /**
       * A feed page's request after its base path: the page, the order, then the further filters, asked (and kept here)
       * as routeFeed says where the route names a list itself. `keep` narrows the decoded answer: a copy, never the cached one.
       */
      feed(base, page, kind) {
        const query = JE.discoveryFilter?.feedQuery?.(key, kind) ?? "";
        const routed = JE.discoveryFilters?.routeFeed?.(base, kind, JE.discoveryFilters.selectionOf?.(key) ?? {}, query) ?? { query, keep: null };
        const kept = routed.keep;
        return {
          path: `${base}?page=${page}${routed.query}`,
          keep: (answer) => kept ? { ...answer, results: answer.results.filter(kept) } : answer
        };
      }
    };
  }

  // client/src/features/seerr/discovery/say.ts
  function createSay(JE) {
    return (key, fallback, values) => {
      const text2 = typeof JE.t === "function" ? JE.t(key, values) : "";
      let said = text2 && text2 !== key ? text2 : fallback;
      for (const [name, value] of Object.entries(values ?? {})) said = said.replace(`{${name}}`, () => String(value));
      return said;
    };
  }

  // client/src/features/seerr/discovery/section-chassis.ts
  var KEEP_ATTACHED_MS = 6e3;
  function createSectionChassis(JE, { key, page, personScope }) {
    const label = createSay(JE);
    let keepAttachedSequence = 0;
    function createSectionContainer(title, showFilter, onFilterChange, onSortChange, name) {
      const header = filterOf(JE).createSectionHeader(
        title,
        key,
        showFilter,
        onFilterChange,
        onSortChange,
        name,
        personScope ? "person" : "feed"
      );
      return sectionOf(JE).buildSection({ key, page, header });
    }
    function renewHeader(section, title, onFilterChange, onSortChange, name) {
      const former = section.querySelector(".jellyseerr-discovery-header");
      const header = createSectionContainer(title, !!former?.hasAttribute("data-has-filter"), onFilterChange, onSortChange, name).firstElementChild;
      if (!former || !header) return;
      const kinds = former.getAttribute("data-je-kinds");
      if (kinds !== null) header.setAttribute("data-je-kinds", kinds);
      const keyed = [...former.querySelectorAll("button")].findIndex((button) => button === document.activeElement);
      former.replaceWith(header);
      if (keyed >= 0) header.querySelectorAll("button")[keyed]?.focus();
      sectionOf(JE).attachJoin(section, page === "list");
    }
    function placeInPage(anchor, section) {
      return sectionOf(JE).placeSection(anchor, section, page);
    }
    function place(anchor, section) {
      if (!placeInPage(anchor, section)) return false;
      section.style.setProperty("--jellyseerr-sticky-top", `${Math.max(0, Math.round(JE.helpers?.getHeaderBottom?.() ?? 0))}px`);
      return true;
    }
    function buildRetrySection(onAction) {
      return sectionOf(JE).buildRetrySection(
        key,
        label("discovery_load_failed", "Seerr did not answer."),
        label("discovery_retry", "Try again"),
        onAction
      );
    }
    function placeholders(cardClass) {
      const parts = sectionOf(JE);
      return parts.buildPlaceholderCards(parts.PLACEHOLDER_CARDS, cardClass);
    }
    function keepAttached(section, listPage, signal, shownView) {
      const handle = JE.helpers?.onBodyMutation?.(`jellyseerr-${key}-discovery-keepattached-${++keepAttachedSequence}`, () => {
        if (signal.aborted || !(section.matches(".je-retry-row") || section.querySelector(".card, .jellyseerr-filters-none"))) return;
        const detached = !section.isConnected;
        if (!detached && !section.closest(".page.hide")) return;
        const own = (lists = []) => [...lists].find((list) => !list.closest(".jellyseerr-discovery-section"));
        const container = own(shownView()?.querySelectorAll(".itemsContainer")) ?? own(document.querySelectorAll(".page:not(.hide) .itemsContainer")) ?? own(document.querySelectorAll(".libraryPage:not(.hide) .itemsContainer")) ?? listPage;
        if (!container.closest(".page, .libraryPage")?.contains(section)) placeInPage(container, section);
      });
      if (!handle) return;
      const stop = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
        handle.unsubscribe();
      };
      const timer = setTimeout(stop, KEEP_ATTACHED_MS);
      signal.addEventListener("abort", stop, { once: true });
    }
    return { createSectionContainer, renewHeader, placeInPage, place, buildRetrySection, placeholders, keepAttached };
  }

  // client/src/features/seerr/discovery/section-loader.ts
  function sectionEnabled(config, key, byDefault = true) {
    if (config?.JellyseerrEnabled === false) return false;
    const value = config?.[key];
    return byDefault ? value !== false : !!value;
  }

  // client/src/features/seerr/discovery/controller.ts
  var MAX_PREFETCH_PER_FEED = 3;
  var LOAD_YIELD_COLD = 0.8;
  var LOAD_YIELD_FLOOR = 0.05;
  function createDiscoveryController(spec, JE) {
    const { key } = spec;
    const logPrefix = `🪼 Jellyfin Enhanced: ${spec.logLabel}:`;
    const sectionSelector = `.jellyseerr-${key}-discovery-section`;
    const isDualFeed = spec.mode === "dual-feed";
    const isClientPaged = spec.mode === "client-paged";
    const cardClass = isDualFeed ? "portraitCard" : "overflowPortraitCard";
    const pageSize = spec.mode === "client-paged" && spec.pageSize || 40;
    const filter = () => filterOf(JE);
    const chassis = createSectionChassis(JE, { key, page: isDualFeed ? "list" : "detail", personScope: isClientPaged });
    const address = createSectionAddress(JE, spec, isClientPaged);
    const processedPages = /* @__PURE__ */ new Set();
    const navigation = createNavigationRecord(address.pageHash, entryOf(JE).navigationState());
    let currentAbortController = null;
    let currentRenderingPageKey = null;
    let initialized = false;
    let disposed = false;
    let pendingFrame = 0;
    let heading = { title: "" };
    const disposers = [];
    let isLoading = false;
    let hasMorePages = true;
    const scrollState = { activeScrollObserver: null };
    const cursors = { tv: newCursor(), movie: newCursor() };
    const yieldStats = { fetched: 0, rendered: 0 };
    let lastBatchPages = 0;
    let lastBatchRendered = -1;
    let loadGeneration = 0;
    let loadingOwner = 0;
    const takeLoading = () => {
      isLoading = true;
      return ++loadingOwner;
    };
    const releaseLoading = (owner) => {
      if (loadingOwner === owner) isLoading = false;
    };
    let currentFeeds = null;
    let cachedTvResults = [];
    let cachedMovieResults = [];
    const shownResults = /* @__PURE__ */ new Map();
    const clientList = createClientList(JE, { key, pageSize, cardClass });
    const managed = (path, options) => filter().fetchWithManagedRequest(path, key, options);
    const itemsContainerNow = () => document.querySelector(`${sectionSelector} .itemsContainer`);
    const isEnabled = () => sectionEnabled(JE.pluginConfig, spec.configKey, spec.defaultEnabled !== false);
    function resetPagination() {
      Object.assign(cursors.tv, newCursor());
      Object.assign(cursors.movie, newCursor());
      yieldStats.fetched = 0;
      yieldStats.rendered = 0;
      lastBatchPages = 0;
      lastBatchRendered = -1;
    }
    function endMeasurement() {
      if (JE.requestManager?.metrics?.enabled) JE.requestManager.endMeasurement?.(`${key}-discovery`);
    }
    function markProcessed(pageKey) {
      processedPages.add(pageKey);
      endMeasurement();
    }
    async function fetchFeedPage(kind, feedId, page, signal, tolerant = false, onFresh) {
      try {
        throwIfAborted(signal);
        if (spec.mode !== "dual-feed" || !currentFeeds) throw abortError();
        const request = address.feed(spec.buildDiscoverPath(kind, feedId, currentFeeds), page, kind);
        const read = (response2) => request.keep(decodeFeedPage(response2));
        const response = await managed(request.path, { signal, check: decodeFeedPage, onFresh: onFresh && ((fresh) => onFresh(read(fresh))) });
        throwIfAborted(signal);
        return read(response);
      } catch (error) {
        if (isAbortError(error) || !tolerant) throw error;
        return { results: [], failed: true };
      }
    }
    function prefetchAhead(filterMode, pagesPerFeed, signal) {
      const feeds = currentFeeds;
      if (!feeds) return;
      const count = Math.max(1, Math.min(MAX_PREFETCH_PER_FEED, pagesPerFeed));
      const warm = (kind, id, ahead) => {
        for (const page of pageRange(cursors[kind].page + ahead, 1, cursors[kind].total)) {
          void fetchFeedPage(kind, id, page, signal).catch(() => {
          });
        }
      };
      for (let ahead = 1; ahead <= count; ahead++) {
        if (feeds.tvId && (filterMode === "mixed" || filterMode === "tv") && cursors.tv.hasMore) warm("tv", feeds.tvId, ahead);
        if (feeds.movieId && (filterMode === "mixed" || filterMode === "movies") && cursors.movie.hasMore) warm("movie", feeds.movieId, ahead);
      }
    }
    function updateHasMorePages(mode) {
      if (mode === "tv") hasMorePages = cursors.tv.hasMore;
      else if (mode === "movies") hasMorePages = cursors.movie.hasMore;
      else hasMorePages = cursors.tv.hasMore || cursors.movie.hasMore;
    }
    const interleavedResults = () => filter().interleaveArrays(cachedTvResults, cachedMovieResults);
    function pageOneFetches(feeds, signal) {
      const opening = createOpening(({ results }) => {
        const itemsContainer = itemsContainerNow();
        if (signal.aborted || !itemsContainer) return;
        filter().correctCards(itemsContainer, results, { cardClass });
        const unseen = unseenResults(results, shownResults);
        itemsContainer.appendChild(createCardsFragment(unseen));
        markShown(unseen);
      });
      const withRequests = JE.jellyseerrAPI?.answerFromNow?.(), open = (kind, id) => id ? [fetchFeedPage(kind, id, 1, signal, true, opening.corrected).then((data) => ({ kind, data }))] : [];
      return { fetches: [...open("tv", feeds.tvId), ...open("movie", feeds.movieId)], drawn: opening.drawn, current: (pages) => withRequests ? pages.map((page) => ({ ...page, data: withRequests(page.data) })) : [...pages] };
    }
    function commitPageOne(pages) {
      for (const { kind, data } of pages) {
        if (kind === "tv") cachedTvResults = data.results;
        else cachedMovieResults = data.results;
        startCursor(cursors[kind], data);
      }
      return pages.some(({ data }) => data.failed);
    }
    const createCardsFragment = (results) => filter().createCardsFragment(results, { cardClass });
    function markShown(results) {
      for (const item of results) shownResults.set(resultKey(item), item);
    }
    async function loadMoreClientPaged(hint) {
      if (isLoading || !hasMorePages || !clientList.fetched()) return void 0;
      isLoading = true;
      const epoch = clientList.epoch();
      try {
        const itemsContainer = itemsContainerNow();
        const chunk = Math.max(pageSize, JE.seamlessScroll?.cardsNeeded?.(itemsContainer, hint, pageSize) || pageSize);
        const before = clientList.drawn();
        hasMorePages = await clientList.append(itemsContainer, filter().getFilterMode(key), chunk, currentAbortController?.signal) ?? hasMorePages;
        return { pages: 1, rendered: clientList.drawn() - before };
      } catch (error) {
        if (isAbortError(error)) return void 0;
        console.error(`${logPrefix} Error loading more items:`, error);
        throw error;
      } finally {
        isLoading = false;
        if (epoch !== clientList.epoch()) scrollState.fill?.();
      }
    }
    function clearHeld(itemsContainer) {
      if (itemsContainer) JE.discoverySection?.clearPlaceholders?.(itemsContainer);
    }
    function sayIfEmpty(itemsContainer) {
      if (!itemsContainer) return;
      if (!hasMorePages) clearHeld(itemsContainer);
      filter().noteIfEmpty(key, itemsContainer, hasMorePages);
    }
    async function loadMoreDualFeed(hint) {
      var _a, _b;
      const feeds = currentFeeds;
      if (isLoading || !hasMorePages || !feeds || !feeds.tvId && !feeds.movieId) return void 0;
      const filterMode = filter().getFilterMode(key);
      const generation = loadGeneration;
      const owner = takeLoading();
      const previous = {
        tv: { ...cursors.tv },
        movie: { ...cursors.movie },
        tvResults: cachedTvResults,
        movieResults: cachedMovieResults
      };
      try {
        const signal = currentAbortController?.signal;
        const itemsContainer = itemsContainerNow();
        const needTv = !!feeds.tvId && (filterMode === "mixed" || filterMode === "tv") && cursors.tv.hasMore;
        let needMovies = !!feeds.movieId && (filterMode === "mixed" || filterMode === "movies") && cursors.movie.hasMore;
        const pageBudget = Number.isFinite(hint?.pageBudget) ? Math.max(0, hint?.pageBudget ?? 0) : Infinity;
        if (needTv && needMovies && pageBudget < 2) needMovies = false;
        const feedCount = (needTv ? 1 : 0) + (needMovies ? 1 : 0);
        if (feedCount === 0) {
          hasMorePages = false;
          sayIfEmpty(itemsContainer);
          return void 0;
        }
        const wantCards = JE.seamlessScroll?.cardsNeeded?.(itemsContainer, hint, 40) || 40;
        const yieldRatio = estimateYield(yieldStats, LOAD_YIELD_COLD, LOAD_YIELD_FLOOR);
        const pagesPerFeed = planPagesPerFeed({ wantCards, feedCount, yieldRatio, lastBatchRendered, lastBatchPages, pageBudget });
        console.debug(`${logPrefix} load: deficit=${Math.round(hint?.deficitPx || 0)}px want=${wantCards} yield=${yieldRatio.toFixed(2)} pagesPerFeed=${pagesPerFeed} budget=${pageBudget}`);
        const tvPages = needTv ? pageRange(cursors.tv.page + 1, pagesPerFeed, cursors.tv.total) : [];
        const moviePages = needMovies ? pageRange(cursors.movie.page + 1, pagesPerFeed, cursors.movie.total) : [];
        if (tvPages.length === 0 && moviePages.length === 0) {
          (_a = cursors.tv).hasMore && (_a.hasMore = cursors.tv.page < cursors.tv.total);
          (_b = cursors.movie).hasMore && (_b.hasMore = cursors.movie.page < cursors.movie.total);
          updateHasMorePages(filterMode);
          if (!hasMorePages) sayIfEmpty(itemsContainer);
          return { pages: 0, rendered: 0 };
        }
        const pagesFetched = tvPages.length + moviePages.length, withRequests = JE.jellyseerrAPI?.answerFromNow?.();
        const fetchAll = (kind, id, pages) => Promise.allSettled(id ? pages.map((page) => fetchFeedPage(kind, id, page, signal)) : []);
        const [tvSettled, movieSettled] = await Promise.all([fetchAll("tv", feeds.tvId, tvPages), fetchAll("movie", feeds.movieId, moviePages)]);
        if (signal?.aborted) return void 0;
        if (generation !== loadGeneration) return void 0;
        const failures = [];
        let committedPages = 0;
        const commit = (kind, settled, pages) => {
          const rows = [];
          const cursor = cursors[kind];
          for (const [index, outcome] of settled.entries()) {
            if (outcome.status !== "fulfilled") {
              if (isAbortError(outcome.reason)) throw outcome.reason;
              failures.push(outcome.reason);
              break;
            }
            rows.push(...(withRequests ? withRequests(outcome.value) : outcome.value).results);
            cursor.total = clampPages(outcome.value.totalPages);
            cursor.page = pages[index] ?? cursor.page;
            cursor.hasMore = cursor.page < cursor.total;
            committedPages++;
          }
          return rows;
        };
        const newTvResults = commit("tv", tvSettled, tvPages);
        if (newTvResults.length > 0) cachedTvResults = [...cachedTvResults, ...newTvResults];
        const newMovieResults = commit("movie", movieSettled, moviePages);
        if (newMovieResults.length > 0) cachedMovieResults = [...cachedMovieResults, ...newMovieResults];
        if (failures.length > 0) {
          if (committedPages === 0) throw failures[0];
          console.debug(`${logPrefix} ${committedPages} of ${pagesFetched} page(s) arrived; the rest will be retried on the next load`, failures[0]);
        }
        updateHasMorePages(filterMode);
        lastBatchPages = pagesPerFeed;
        let itemsToAdd = filterMode === "tv" ? newTvResults : filterMode === "movies" ? newMovieResults : filter().interleaveArrays(newTvResults, newMovieResults);
        yieldStats.fetched += itemsToAdd.length;
        lastBatchRendered = 0;
        itemsToAdd = unseenResults(itemsToAdd, shownResults);
        if (itemsToAdd.length > 0 || failures.length === 0) clearHeld(itemsContainer);
        if (itemsContainer && itemsToAdd.length > 0) {
          const rendering = filter().appendCards(itemsContainer, itemsToAdd, {
            cardClass,
            isCurrent: () => !signal?.aborted
          });
          ensureFilterControl(itemsContainer);
          const rendered = await rendering;
          if (signal?.aborted) return void 0;
          markShown(itemsToAdd);
          if (generation !== loadGeneration) return { pages: committedPages, rendered };
          yieldStats.rendered += rendered;
          lastBatchRendered = rendered;
        }
        if (!hasMorePages) sayIfEmpty(itemsContainer);
        const remainingBudget = pageBudget === Infinity ? Infinity : Math.max(0, pageBudget - pagesFetched);
        const prefetchPerFeed = lastBatchRendered > 0 ? pagesPerFeed * 2 : Math.min(pagesPerFeed, Math.floor(remainingBudget / feedCount));
        if (prefetchPerFeed > 0) prefetchAhead(filterMode, prefetchPerFeed, signal);
        return { pages: committedPages, rendered: lastBatchRendered };
      } catch (error) {
        if (generation === loadGeneration) {
          Object.assign(cursors.tv, previous.tv);
          Object.assign(cursors.movie, previous.movie);
          cachedTvResults = previous.tvResults;
          cachedMovieResults = previous.movieResults;
          updateHasMorePages(filterMode);
        }
        if (isAbortError(error)) return void 0;
        console.error(`${logPrefix} Error loading more items:`, error);
        throw error;
      } finally {
        releaseLoading(owner);
        if (generation !== loadGeneration) scrollState.fill?.();
      }
    }
    const loadMoreItems = (hint) => isClientPaged ? loadMoreClientPaged(hint) : loadMoreDualFeed(hint);
    function setupInfiniteScroll() {
      filter().setupInfiniteScroll(scrollState, sectionSelector, loadMoreItems, () => hasMorePages, () => isLoading, {
        onGiveUp: () => clearHeld(itemsContainerNow())
      });
    }
    function cleanupScrollObserver() {
      filter().cleanupScrollObserver(scrollState);
    }
    const createSectionContainer = (about, showFilter) => {
      heading = about;
      return chassis.createSectionContainer(about.title, showFilter, handleFilterChange, () => {
        void handleSortChange();
      }, about.name);
    };
    function takeOver() {
      currentAbortController?.abort();
      const controller = new AbortController();
      bindToSession(JE, controller);
      currentAbortController = controller;
      return controller;
    }
    function redrawClientPaged(itemsContainer, mode) {
      hasMorePages = clientList.restart(itemsContainer, mode);
      cleanupScrollObserver();
      if (hasMorePages) setupInfiniteScroll();
      filter().noteIfEmpty(key, itemsContainer, hasMorePages);
    }
    function replacing(list, on) {
      if (on) list.setAttribute("aria-busy", "true");
      else list.removeAttribute("aria-busy");
      list.inert = on;
      JE.discoveryBusy?.show?.();
    }
    async function handleSortChange() {
      address.write();
      const itemsContainer = itemsContainerNow();
      if (isClientPaged) return itemsContainer ? redrawClientPaged(itemsContainer, filter().getFilterMode(key)) : void 0;
      const feeds = currentFeeds;
      if (!itemsContainer || !feeds || !feeds.tvId && !feeds.movieId) return;
      const empty = () => {
        JE.jellyseerrUI?.releasePosters?.(itemsContainer);
        itemsContainer.replaceChildren();
      };
      replacing(itemsContainer, true);
      cleanupScrollObserver();
      loadGeneration++;
      resetPagination();
      const generation = loadGeneration;
      let owner = 0;
      cachedTvResults = [];
      cachedMovieResults = [];
      shownResults.clear();
      const controller = takeOver();
      const { signal } = controller;
      const { fetches, drawn, current } = pageOneFetches(feeds, signal);
      try {
        owner = takeLoading();
        const results = await Promise.all(fetches);
        if (signal.aborted) return;
        empty();
        const filterMode = filter().getFilterMode(key);
        commitPageOne(current(results));
        updateHasMorePages(filterMode);
        const displayResults = interleavedResults();
        if (displayResults.length > 0) {
          const fragment = createCardsFragment(displayResults);
          yieldStats.fetched += displayResults.length;
          yieldStats.rendered += fragment.childNodes.length;
          itemsContainer.appendChild(fragment);
          markShown(displayResults);
        }
        drawn();
        filter().applyFilterVisibility(itemsContainer, filterMode);
        if (hasMorePages) setupInfiniteScroll();
        filter().noteIfEmpty(key, itemsContainer, hasMorePages);
      } catch (error) {
        if (!isAbortError(error)) {
          empty();
          console.error(`${logPrefix} Sort change error:`, error);
        }
      } finally {
        if (currentAbortController === controller || !currentAbortController) {
          replacing(itemsContainer, false);
        }
        releaseLoading(owner);
        if (generation !== loadGeneration) scrollState.fill?.();
      }
    }
    function handleFilterChange(newMode) {
      address.write();
      const itemsContainer = itemsContainerNow();
      if (!itemsContainer) return;
      if (isClientPaged) return redrawClientPaged(itemsContainer, newMode);
      filter().applyFilterVisibility(itemsContainer, newMode);
      loadGeneration++;
      yieldStats.fetched = 0;
      yieldStats.rendered = 0;
      lastBatchPages = 0;
      lastBatchRendered = -1;
      updateHasMorePages(newMode);
      if (hasMorePages) setupInfiniteScroll();
      if (itemsContainer.getAttribute("aria-busy") !== "true") sayIfEmpty(itemsContainer);
    }
    function waitForPageReady(signal) {
      return filter().waitForPageReady(signal, {
        type: isDualFeed ? "list" : "detail",
        getView: navigation.shownNow,
        isStalePage: navigation.isStale
      });
    }
    function ensureFilterControl(itemsContainer) {
      if (!isDualFeed) return;
      const header = itemsContainer.closest(sectionSelector)?.querySelector(".jellyseerr-discovery-header");
      const typed = filter().getFilterMode(key) !== "mixed" && !!currentFeeds?.tvId && !!currentFeeds.movieId;
      if (!header || !(typed || filter().hasBothTypes(cachedTvResults, cachedMovieResults))) return;
      filter().addFilterControl(header, key, handleFilterChange);
    }
    async function renderDualFeed(id, signal, pageKey) {
      if (spec.mode !== "dual-feed") return;
      const pageReadyAbort = new AbortController();
      const stopPageWait = () => pageReadyAbort.abort();
      signal.addEventListener("abort", stopPageWait, { once: true });
      const pageReadyPromise = waitForPageReady(pageReadyAbort.signal);
      const resolved = await spec.resolveFeeds({ id, signal }).catch((error) => {
        stopPageWait();
        throw error;
      });
      if (signal.aborted) return;
      if (!resolved || !resolved.tvId && !resolved.movieId) {
        stopPageWait();
        return;
      }
      resetPagination();
      isLoading = false;
      hasMorePages = true;
      loadGeneration++;
      const feeds = { ...resolved, tvId: resolved.tvId || null, movieId: resolved.movieId || null };
      currentFeeds = feeds;
      cachedTvResults = [];
      cachedMovieResults = [];
      shownResults.clear();
      address.start(!!(feeds.tvId && feeds.movieId));
      const { fetches, drawn, current } = pageOneFetches(feeds, signal);
      fetches.forEach((fetch) => {
        fetch.catch(() => {
        });
      });
      const listPage = await pageReadyPromise;
      signal.removeEventListener("abort", stopPageWait);
      if (signal.aborted) return;
      let section = null;
      let itemsContainer = null;
      if (listPage) {
        document.querySelector(sectionSelector)?.remove();
        const built = createSectionContainer(resolved, false);
        built.querySelector(".jellyseerr-discovery-header")?.setAttribute("data-je-kinds", [feeds.movieId ? "movie" : "", feeds.tvId ? "tv" : ""].filter(Boolean).join(","));
        if (chassis.place(listPage, built)) {
          section = built;
          itemsContainer = built.querySelector(".itemsContainer");
          itemsContainer?.appendChild(chassis.placeholders(cardClass));
          chassis.keepAttached(built, listPage, signal, navigation.shownNow);
        }
      }
      let fetchResults;
      try {
        fetchResults = await Promise.all(fetches);
      } catch (error) {
        if (!signal.aborted) section?.remove();
        throw error;
      }
      if (signal.aborted) return;
      const anyFailed = commitPageOne(current(fetchResults));
      const filterMode = filter().getFilterMode(key);
      updateHasMorePages(filterMode);
      const displayResults = interleavedResults();
      if (!section || !itemsContainer) return;
      if (filterMode !== "mixed") filter().applyFilterVisibility(itemsContainer, filterMode);
      const fragment = createCardsFragment(displayResults);
      const narrowed = filter().hasMoreFilters(key);
      const inSight = fragment.querySelector(filterMode === "mixed" ? ".card" : `.card[data-media-type="${filterMode === "tv" ? "tv" : "movie"}"]`);
      if (!anyFailed || inSight) clearHeld(itemsContainer);
      if (fragment.childNodes.length === 0 && !anyFailed && !hasMorePages && !narrowed) {
        section.remove();
        return;
      }
      ensureFilterControl(itemsContainer);
      yieldStats.fetched += displayResults.length;
      yieldStats.rendered += fragment.childNodes.length;
      itemsContainer.appendChild(fragment);
      markShown(displayResults);
      drawn();
      if (hasMorePages) setupInfiniteScroll();
      if (narrowed) filter().noteIfEmpty(key, itemsContainer, hasMorePages);
      markProcessed(pageKey);
    }
    async function renderClientPaged(id, signal, pageKey) {
      if (spec.mode !== "client-paged") return;
      const withRequests = JE.jellyseerrAPI?.answerFromNow?.(), resolved = await spec.resolveItems({ id, signal });
      if (signal.aborted) return;
      if (!resolved || resolved.items.length === 0) return;
      clientList.take(resolved.items, withRequests);
      const hasBoth = filter().resultHasBothTypes(resolved.items);
      address.start(hasBoth);
      const narrowed = filter().hasMoreFilters(key);
      const detailSection = await waitForPageReady(signal);
      if (signal.aborted) return;
      if (!detailSection) {
        console.debug(`${logPrefix} Could not find detail section to insert into`);
        return;
      }
      document.querySelector(sectionSelector)?.remove();
      const section = createSectionContainer(resolved, hasBoth);
      const itemsContainer = section.querySelector(".itemsContainer");
      const { fragment, more } = clientList.start(filter().getFilterMode(key));
      if (!itemsContainer || fragment.childNodes.length === 0 && !narrowed) {
        console.debug(`${logPrefix} No cards created from results`);
        return;
      }
      const cardCount = fragment.childNodes.length;
      itemsContainer.appendChild(fragment);
      hasMorePages = more;
      chassis.place(detailSection, section);
      console.debug(`${logPrefix} Section added with ${cardCount} cards`);
      if (hasMorePages) setupInfiniteScroll();
      if (narrowed) filter().noteIfEmpty(key, itemsContainer, hasMorePages);
      markProcessed(pageKey);
    }
    async function showRetry(signal) {
      const status = await JE.jellyseerrAPI?.checkUserStatus?.(), pageReady = isStatusUnknown(status) || isUserActive(status) ? await waitForPageReady(signal) : null;
      if (signal.aborted || !pageReady) return;
      document.querySelector(sectionSelector)?.remove();
      let retrying = false;
      const section = chassis.buildRetrySection(() => {
        if (signal.aborted || retrying) return;
        retrying = true;
        void JE.jellyseerrAPI?.checkUserStatus?.({ again: true });
        void render().finally(() => section.remove());
      });
      if (chassis.placeInPage(pageReady, section) && spec.mode === "dual-feed") chassis.keepAttached(section, pageReady, signal, navigation.shownNow);
      signal.addEventListener("abort", () => section.remove(), { once: true });
    }
    async function render() {
      const id = disposed ? null : spec.getIdFromUrl();
      if (!id) return;
      const pageKey = spec.pageKey ? spec.pageKey(id) : `${key}-${id}-${address.pageHash()}`;
      if (processedPages.has(pageKey)) return;
      if (currentRenderingPageKey === pageKey) return;
      if (!isEnabled()) return;
      currentRenderingPageKey = pageKey;
      const controller = takeOver();
      const { signal } = controller;
      if (JE.requestManager?.metrics?.enabled) JE.requestManager.startMeasurement?.(`${key}-discovery`);
      try {
        if (spec.mode === "dual-feed") {
          await renderDualFeed(id, signal, pageKey);
        } else if (spec.mode === "client-paged") {
          await renderClientPaged(id, signal, pageKey);
        } else {
          const rendered = await spec.renderOneShot({ id, pageKey, signal, waitForPageReady });
          if (signal.aborted) return;
          if (rendered) markProcessed(pageKey);
        }
      } catch (error) {
        if (isAbortError(error)) {
          console.debug(`${logPrefix} Request aborted`);
          return;
        }
        console.error(`${logPrefix} Error rendering ${key} discovery:`, error);
        if (!signal.aborted) await showRetry(signal);
      } finally {
        if (currentAbortController === controller) {
          currentRenderingPageKey = null;
          if (signal.aborted) cleanup();
        }
      }
    }
    async function rereadFeeds(feeds, signal) {
      const withRequests = JE.jellyseerrAPI?.answerFromNow?.(), read = (kind, id) => id ? rereadPages(cursors[kind], (page) => fetchFeedPage(kind, id, page, signal, true), signal) : [];
      const [tv, movie] = await Promise.all([read("tv", feeds.tvId), read("movie", feeds.movieId)]);
      [cachedTvResults, cachedMovieResults] = withRequests ? [withRequests({ results: tv }).results, withRequests({ results: movie }).results] : [tv, movie];
      const now = inShownOrder(shownResults, interleavedResults());
      shownResults.clear();
      markShown(now);
    }
    async function reread(id, signal, answers) {
      if (spec.mode === "client-paged") {
        const withRequests = JE.jellyseerrAPI?.answerFromNow?.(), resolved = await spec.resolveItems({ id, signal });
        if (!resolved?.items.length) return false;
        clientList.take(resolved.items, withRequests);
        heading = resolved;
      } else if (spec.mode === "dual-feed") {
        const resolved = await spec.resolveFeeds({ id, signal });
        const feeds = currentFeeds;
        if (!resolved || !feeds || (resolved.tvId || null) !== feeds.tvId || (resolved.movieId || null) !== feeds.movieId || resolved.tvSource !== feeds.tvSource) return false;
        heading = resolved;
        if (answers) await rereadFeeds(feeds, signal);
      }
      return true;
    }
    async function follow(change) {
      if (!initialized || disposed) return;
      const section = document.querySelector(sectionSelector);
      const itemsContainer = section?.querySelector(".itemsContainer");
      const id = spec.getIdFromUrl();
      if (!isEnabled() || !id || !section || !itemsContainer || processedPages.size === 0) {
        cleanup();
        return render();
      }
      if (spec.mode === "one-shot") {
        processedPages.clear();
        spec.onCleanup?.();
        await render();
        if (section.isConnected && processedPages.size === 0 && currentRenderingPageKey === null) cleanup();
        return;
      }
      const answers = change.answers || itemsContainer.getAttribute("aria-busy") === "true";
      loadGeneration++;
      cleanupScrollObserver();
      const { signal } = takeOver();
      const owner = takeLoading();
      let known = true;
      try {
        if (answers || change.words) known = await reread(id, signal, answers);
      } catch (error) {
        if (!isAbortError(error)) console.error(`${logPrefix} Error after a change of the settings:`, error);
        known = false;
      } finally {
        releaseLoading(owner);
      }
      if (signal.aborted) return;
      if (!known) {
        cleanup();
        return render();
      }
      replacing(itemsContainer, false);
      const mode = filter().getFilterMode(key);
      if (isClientPaged) hasMorePages = clientList.align(itemsContainer, mode);
      else {
        filter().correctCards(itemsContainer, [...shownResults.values()], { cardClass, whole: true });
        updateHasMorePages(mode);
      }
      if (!hasMorePages && !filter().hasMoreFilters(key) && !itemsContainer.querySelector(".card")) {
        cleanup();
        return;
      }
      chassis.renewHeader(section, heading.title, handleFilterChange, () => {
        void handleSortChange();
      }, heading.name);
      ensureFilterControl(itemsContainer);
      if (hasMorePages) setupInfiniteScroll();
      filter().noteIfEmpty(key, itemsContainer, hasMorePages);
    }
    function cleanup() {
      loadGeneration++;
      document.querySelectorAll(sectionSelector).forEach((element) => element.remove());
      JE.discoveryMenu?.closeOrphan?.();
      currentAbortController?.abort();
      currentAbortController = null;
      JE.jellyseerrUI?.releasePosters?.();
      if (spec.mode !== "one-shot") cleanupScrollObserver();
      processedPages.clear();
      isLoading = false;
      hasMorePages = true;
      resetPagination();
      currentFeeds = null;
      clientList.clear();
      currentRenderingPageKey = null;
      cachedTvResults = [];
      cachedMovieResults = [];
      shownResults.clear();
      if (spec.mode !== "one-shot") {
        filter().resetFilterMode(key);
        filter().resetSortMode(key);
      }
      spec.onCleanup?.();
    }
    function handlePageNavigation(_view, element) {
      if (disposed || !spec.getIdFromUrl()) return;
      navigation.showed(element);
      pendingFrame = requestAnimationFrame(() => {
        void render();
      });
    }
    function initialize() {
      if (initialized || disposed) return;
      const core = JE.core;
      if (!core?.lifecycle || !core.navigation) throw new Error("Discovery needs the core lifecycle and navigation");
      initialized = true;
      const lifecycle = core.lifecycle.register(`jellyseerr-${key}-discovery`);
      lifecycle.onTeardown(cleanup);
      disposers.push(lifecycle.teardownOn("navigate"));
      disposers.push(navigation.listen());
      const navigated = () => handlePageNavigation();
      disposers.push(core.navigation.onNavigate(navigated));
      handlePageNavigation();
      disposers.push(core.navigation.onViewPage(handlePageNavigation));
    }
    function start() {
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, { once: true });
      else initialize();
    }
    function dispose() {
      if (disposed) return;
      disposed = true;
      document.removeEventListener("DOMContentLoaded", initialize);
      cancelAnimationFrame(pendingFrame);
      disposers.splice(0).forEach((stop) => stop());
      cleanup();
    }
    const stopSession = JE.session?.onUserChange(`discovery-${key}`, cleanup);
    if (stopSession) disposers.push(stopSession);
    return { configKey: spec.configKey, follow, initialize, cleanup, render, handlePageNavigation, start, dispose };
  }

  // client/src/features/seerr/discovery/discovery-base.ts
  (function() {
    "use strict";
    const { JE } = discoveryHost();
    const entry = entryOf(JE);
    const sections = /* @__PURE__ */ new Set();
    JE.discoveryBase = {
      createDiscovery(spec) {
        const section = createDiscoveryController(spec, JE);
        sections.add(section);
        return { ...section, dispose() {
          sections.delete(section);
          section.dispose();
        } };
      },
      // The address parsers are discovery-entry.js's, which decides from them whether a page needs the sections.
      idFromDetailUrl: entry.idFromDetailUrl,
      idFromListParam: entry.idFromListParam
    };
    JE.live?.feature({
      name: "seerr-discovery",
      answers: true,
      words: true,
      config: [
        "JellyseerrEnabled",
        "JellyseerrShowGenreDiscovery",
        "JellyseerrShowNetworkDiscovery",
        "JellyseerrShowTagDiscovery",
        "JellyseerrShowPersonDiscovery",
        "JellyseerrShowCollectionDiscovery",
        "JellyseerrExcludeLibraryItems",
        "JellyseerrExcludeBlocklistedItems"
      ],
      // The menu of the filters or the order hangs from the header, which is made again.
      busy: () => JE.pluginConfig?.JellyseerrEnabled !== false && !!document.querySelector('.jellyseerr-discovery-header [aria-expanded="true"]'),
      apply(change) {
        const all = change.answers || change.words || [...change.config].some((name) => !name.startsWith("JellyseerrShow"));
        for (const section of sections) if (all || change.config.has(section.configKey)) void section.follow(change);
      }
    });
  })();
})();
})();
//# sourceMappingURL=discovery-base.js.map
