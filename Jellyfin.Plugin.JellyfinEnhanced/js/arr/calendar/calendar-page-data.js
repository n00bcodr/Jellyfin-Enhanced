(() => {
"use strict";
(() => {
  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // client/src/core/live.ts
  var KEEP_MS = 36 * 36e5;
  var PAGES = "JE_pages";

  // client/src/core/kept-pages.ts
  var MOST_OF_ONE = 3e5;
  var MOST_OF_ALL = 12e5;
  var MOST = 40;
  var WRITE_MS = 3e4;
  var PATIENCE_MS = 1e3;
  var INTERNAL = /^(?:path|\w*folder|\w*token|apiKey|profileName|settings|executionError|requestsError)$/i;
  var ADDRESS = /:\/\/|\S@\S+\.\S/;
  var PICTURE = /^(?:poster|backdrop)Url$/;
  var writable = (key, value) => INTERNAL.test(key) || typeof value === "string" && (PICTURE.test(key) ? !value.startsWith("https://") : ADDRESS.test(value)) ? void 0 : value;
  var isEntry = (value) => typeof value === "object" && value !== null && typeof value.question === "string" && typeof value.owner === "string" && typeof value.at === "number" && typeof value.text === "string";
  function noted() {
    try {
      const [whose = "", , ...forgotten] = localStorage.getItem(PAGES)?.split("\n") ?? [];
      return { whose, forgotten };
    } catch {
      return { whose: "", forgotten: [] };
    }
  }
  function createKnown(live, { owner }) {
    const entries = /* @__PURE__ */ new Map();
    const unwritten = /* @__PURE__ */ new Set();
    const written = /* @__PURE__ */ new Set();
    let turn = 0;
    const stale = [];
    let over = !owner || !window.indexedDB;
    let opened = false;
    let timer, database, ready;
    const counts = () => !over && live.kept.known === known;
    const use = (mode, work) => (database ?? (database = new Promise((resolve, reject) => {
      const request = window.indexedDB.open(PAGES, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("answers", { keyPath: "question" });
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          database = void 0;
          request.result.close();
        };
        resolve(request.result);
      };
      request.onerror = () => {
        reject(request.error);
      };
    }))).then((db) => new Promise((resolve, reject) => {
      const transaction = db.transaction("answers", mode);
      work(transaction.objectStore("answers"));
      transaction.oncomplete = () => {
        resolve();
      };
      transaction.onabort = () => {
        reject(transaction.error);
      };
    })).catch((error) => {
      database = void 0;
      console.debug("🪼 Jellyfin Enhanced: This browser does not keep what pages showed:", error);
    });
    function note(forgotten = []) {
      try {
        localStorage.setItem(PAGES, [owner, Date.now(), ...forgotten].join("\n"));
      } catch {
        over = true;
      }
    }
    const startingWith = (beginning) => window.IDBKeyRange.bound(beginning, `${beginning}￿`);
    function heed(forgotten) {
      for (const beginning of forgotten) for (const question of [...entries.keys()]) if (question.startsWith(beginning)) {
        entries.delete(question);
        unwritten.add(question);
      }
    }
    function write() {
      clearTimeout(timer);
      timer = void 0;
      if (!unwritten.size || !counts()) return;
      const { whose, forgotten } = noted();
      if (whose !== owner) over = true;
      else {
        heed(forgotten);
        note();
      }
      if (over) {
        entries.clear();
        return;
      }
      const questions = [...unwritten], held = questions.map((question) => entries.get(question));
      unwritten.clear();
      void use("readwrite", (store) => {
        questions.forEach((question, index) => {
          const entry = held[index];
          if (entry) store.put(entry);
          else store.delete(question);
        });
      });
      questions.forEach((question, index) => {
        if (held[index]) written.add(question);
        else written.delete(question);
      });
    }
    function plan() {
      const soon = [...unwritten].some((question) => !written.has(question));
      if (timer !== void 0 && !soon) return;
      clearTimeout(timer);
      timer = setTimeout(write, soon ? 500 : WRITE_MS);
    }
    function keep(question, value) {
      const text2 = JSON.stringify(value, writable), before = entries.get(question);
      entries.delete(question);
      if (text2.length <= MOST_OF_ONE) entries.set(question, { question, owner, at: Date.now(), text: text2 });
      let size = [...entries.values()].reduce((sum, entry) => sum + entry.text.length, 0);
      for (const [oldest, entry] of entries) {
        if (entries.size <= MOST && size <= MOST_OF_ALL) break;
        entries.delete(oldest);
        unwritten.add(oldest);
        size -= entry.text.length;
      }
      unwritten.add(question);
      if (before?.text !== text2) plan();
    }
    function join(found) {
      const isKept = (entry) => isEntry(entry) && entry.owner === owner && entry.at <= Date.now() && Date.now() - entry.at < KEEP_MS;
      const newer = [...entries.values()];
      entries.clear();
      for (const entry of found.filter(isKept).sort((a, b) => a.at - b.at)) entries.set(entry.question, entry);
      heed(stale);
      for (const entry of newer) {
        entries.delete(entry.question);
        entries.set(entry.question, entry);
      }
      for (const value of found) if (isEntry(value)) {
        written.add(value.question);
        if (!entries.has(value.question)) unwritten.add(value.question);
      }
      if (unwritten.size) plan();
    }
    function open() {
      if (opened || !counts()) return;
      opened = true;
      document.addEventListener("visibilitychange", left);
      const { whose, forgotten } = noted();
      note(whose === owner ? forgotten : []);
      if (over) return;
      if (whose !== owner) {
        window.indexedDB.deleteDatabase(PAGES);
        return;
      }
      const reading = use(forgotten.length ? "readwrite" : "readonly", (store) => {
        for (const beginning of forgotten) store.delete(startingWith(beginning));
        const all = store.getAll();
        all.onsuccess = () => {
          if (counts()) join(all.result);
        };
      }).then(() => {
        const now = noted();
        if (forgotten.length && counts() && now.whose === owner) note(now.forgotten.filter((beginning) => !forgotten.includes(beginning)));
      });
      ready = Promise.race([reading, new Promise((resolve) => {
        setTimeout(resolve, PATIENCE_MS);
      })]).then(() => {
        ready = void 0;
      });
    }
    function left() {
      if (live.kept.known !== known) document.removeEventListener("visibilitychange", left);
      if (document.visibilityState !== "hidden") return;
      write();
      void database?.then((db) => {
        db.close();
      }).catch(() => {
      });
      database = void 0;
    }
    const known = {
      get ready() {
        open();
        return ready;
      },
      last(question, within = KEEP_MS) {
        open();
        const entry = counts() ? entries.get(question) : void 0;
        if (!entry || Date.now() - entry.at >= Math.min(within, KEEP_MS)) return void 0;
        return { value: JSON.parse(entry.text), at: entry.at };
      },
      asks(question) {
        open();
        const asked = turn;
        return (value) => {
          if (asked === turn && counts()) keep(question, value);
        };
      },
      forget(beginning) {
        turn++;
        stale.push(beginning);
        for (const question of [...entries.keys(), ...written]) if (question.startsWith(beginning)) {
          entries.delete(question);
          written.delete(question);
        }
        if (!counts() || noted().whose !== owner) return;
        void use("readwrite", (store) => {
          store.delete(startingWith(beginning));
        });
      }
    };
    if (noted().whose === owner) (window.requestIdleCallback ?? setTimeout)(open);
    return known;
  }
  function keptPages(live) {
    var _a;
    return live && ((_a = live.kept).known ?? (_a.known = createKnown(live, live.kept)));
  }

  // client/src/features/calendar/lifetime.ts
  function lifetime(ctx) {
    var _a;
    return (_a = ctx.own).calendarLifetime || (_a.calendarLifetime = { view: 0, navigation: 0, refresh: 0, events: 0, requests: 0, initialized: false, disposers: /* @__PURE__ */ new Map() });
  }
  function lease(ctx, channel, anyView = false) {
    const JE = ctx.core, owner = lifetime(ctx), view = owner.view, epoch = JE.session?.getEpoch(), session = JE.session?.createLease?.();
    const serial = channel ? ++owner[channel] : 0;
    const container = ctx.own.calendarPage?.state?._customTabContainer;
    return () => (anyView || owner.view === view) && (!channel || owner[channel] === serial) && (epoch === void 0 || JE.session?.isCurrent(epoch) === true) && (!session || session.isCurrent()) && (anyView || !container || container.isConnected && JE.helpers.isActiveTabContainer(container));
  }
  function invalidate(ctx) {
    const owner = lifetime(ctx);
    owner.view++;
    const state = ctx.own.calendarPage?.state;
    if (state) state.isLoading = false;
  }
  function preferenceKey(JE, storage, base) {
    const legacyUser = JE.session?.userScopedKey(base) ?? `${base}:anonymous`;
    const server = JE.session?.getServerId?.();
    const scoped = server ? `${legacyUser}:server:${encodeURIComponent(server)}` : legacyUser;
    for (const old of [.../* @__PURE__ */ new Set([legacyUser, base])]) {
      if (old === scoped) continue;
      try {
        const value = storage.getItem(old);
        if (value === null) continue;
        if (storage.getItem(scoped) === null) storage.setItem(scoped, value);
        storage.removeItem(old);
      } catch {
      }
    }
    return scoped;
  }

  // client/src/features/calendar/domain.ts
  function record(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function text(row, key) {
    const value = row[key];
    if (value == null) return void 0;
    if (typeof value !== "string") throw new TypeError(`Invalid calendar ${key}`);
    return value;
  }
  function number(row, key) {
    const value = row[key];
    if (value == null) return void 0;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new TypeError(`Invalid calendar ${key}`);
    return value;
  }
  function boolean(row, key) {
    const value = row[key];
    if (value == null) return void 0;
    if (typeof value !== "boolean") throw new TypeError(`Invalid calendar ${key}`);
    return value;
  }
  function releaseDate(value) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const [y = 0, m = 0, d = 0] = value.split("-").map(Number);
      const result = new Date(y, m - 1, d);
      if (result.getFullYear() !== y || result.getMonth() !== m - 1 || result.getDate() !== d) return /* @__PURE__ */ new Date(NaN);
      return result;
    }
    return new Date(value);
  }
  function calendarResponse(value) {
    if (!record(value) || !Array.isArray(value.events) && !Array.isArray(value.errors)) throw new TypeError("Invalid calendar response");
    if (value.events !== void 0 && !Array.isArray(value.events)) throw new TypeError("Invalid calendar events");
    if (value.errors !== void 0 && !Array.isArray(value.errors)) throw new TypeError("Invalid calendar errors");
    const events = [];
    for (const row of Array.isArray(value.events) ? value.events : []) {
      if (row === null || record(row) && row.releaseDate == null) continue;
      if (!record(row)) throw new TypeError("Invalid calendar event");
      const date = text(row, "releaseDate"), id = text(row, "id");
      if (!date || !id || !Number.isFinite(releaseDate(date).getTime())) throw new TypeError("Invalid calendar event identity/date");
      const also = row.alsoInInstances;
      if (also != null && (!Array.isArray(also) || !also.every((v) => typeof v === "string"))) throw new TypeError("Invalid calendar instances");
      events.push({
        id,
        releaseDate: date,
        title: text(row, "title") ?? "",
        type: text(row, "type") ?? "",
        releaseType: text(row, "releaseType") ?? "",
        source: text(row, "source") ?? "",
        subtitle: text(row, "subtitle"),
        instanceName: text(row, "instanceName"),
        alsoInInstances: Array.isArray(also) ? also.filter((v) => typeof v === "string") : void 0,
        itemId: text(row, "itemId"),
        itemEpisodeId: text(row, "itemEpisodeId"),
        imdbId: text(row, "imdbId"),
        episodeImdbId: text(row, "episodeImdbId"),
        tvdbId: number(row, "tvdbId"),
        tmdbId: number(row, "tmdbId"),
        episodeTvdbId: number(row, "episodeTvdbId"),
        shokoSeriesId: number(row, "shokoSeriesId"),
        shokoEpisodeId: number(row, "shokoEpisodeId"),
        seasonNumber: number(row, "seasonNumber"),
        episodeNumber: number(row, "episodeNumber"),
        monitored: boolean(row, "monitored"),
        hasFile: boolean(row, "hasFile"),
        posterUrl: text(row, "posterUrl"),
        backdropUrl: text(row, "backdropUrl"),
        finaleType: text(row, "finaleType")
      });
    }
    const errors = (Array.isArray(value.errors) ? value.errors : []).map((row) => {
      if (!record(row)) throw new TypeError("Invalid calendar instance error");
      return { source: text(row, "source"), instanceName: text(row, "instanceName"), reason: text(row, "reason"), code: text(row, "code") };
    });
    return { events, errors, older: value.older === true, settling: value.settling === true, userData: value.userData === void 0 ? [] : userData(value.userData) };
  }
  function userData(value) {
    if (!Array.isArray(value)) throw new TypeError("Invalid calendar user data");
    return value.map((row) => {
      if (!record(row) || typeof row.id !== "string") throw new TypeError("Invalid calendar user data item");
      return { id: row.id, isFavorite: boolean(row, "isFavorite") ?? false, isWatched: boolean(row, "isWatched") ?? false };
    });
  }
  function requestsResponse(value) {
    if (!record(value) || !Array.isArray(value.requests)) throw new TypeError("Invalid calendar requests");
    const totalPages = number(value, "totalPages") ?? 1;
    if (totalPages > 1e4) throw new TypeError("Invalid calendar request pagination");
    const requests = value.requests.map((row) => {
      if (!record(row)) throw new TypeError("Invalid calendar request");
      return { type: text(row, "type") ?? "", tmdbId: number(row, "tmdbId") };
    });
    return { requests, totalPages };
  }
  function savedFilters(value) {
    if (!record(value)) return null;
    return { filters: Array.isArray(value.filters) ? value.filters.filter((v) => typeof v === "string") : [], mode: value.mode === "all" ? "all" : "any", invert: value.invert === true };
  }

  // client/src/host/context.ts
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/generated-shared/stub/client/src/features/calendar/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/calendar/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "calendarHost");

  // client/src/features/shared/seerr-failure.ts
  function property(value, key) {
    if (typeof value !== "object" || value === null) return void 0;
    const found = Reflect.get(value, key);
    return found;
  }
  function errorStatus(error) {
    const status = property(error, "status");
    return typeof status === "number" ? status : null;
  }

  // client/src/features/shared/last-shown.ts
  function isAway(error) {
    const status = errorStatus(error);
    return status === null || status === 408 || status === 429 || status >= 500;
  }
  function outlasts(kept, error, at) {
    return at > 0 && isAway(error) && !(kept && at < kept.since);
  }

  // client/src/features/calendar/calendar-months.ts
  var FRESH_MS = 6e4;
  var SETTLING_MS = 4500;
  var KEEP_MS2 = 30 * 6e4;
  var MONTHS_KEPT = 12;
  var PAGE = "calendar ";
  var textOf = (events, errors, userData2) => JSON.stringify([events, errors, userData2]);
  var keyOf = (date) => `${date.getFullYear()}-${date.getMonth()}`;
  var monthAt = (date, offset) => new Date(date.getFullYear(), date.getMonth() + offset, 1);
  var lastMoment = (month) => new Date(month.getFullYear(), month.getMonth() + 1, 0, 23, 59, 59, 999);
  function monthsOf(start, end) {
    const months = [];
    for (let month = monthAt(start, 0); month <= end; month = monthAt(month, 1)) months.push(month);
    return months;
  }
  function createMonths(read, browser = () => void 0, now = () => void 0) {
    const kept = /* @__PURE__ */ new Map();
    const reading = /* @__PURE__ */ new Map();
    const known = (month) => {
      const key = keyOf(month), entry = kept.get(key);
      if (entry && Date.now() - entry.at < KEEP_MS2) return entry;
      const last = browser()?.last(PAGE + key);
      if (!last) return void 0;
      const { events, userData: userData2 } = last.value;
      const before = { month: { events, errors: [], older: true, settling: false, userData: new Map(userData2) }, at: Date.now(), text: textOf(events, [], userData2), said: last.at };
      kept.set(key, before);
      return before;
    };
    const holds = (entry) => outlasts(now(), null, entry.said ?? entry.at);
    function load(month, { afresh = false, background = false, look = false } = {}) {
      const key = keyOf(month), under = reading.get(key), keep = browser()?.asks(PAGE + key);
      if (under && !afresh) return under;
      const mine = read(month, { afresh, background, opening: !afresh && !background && !known(month) }).then((answer) => {
        if (reading.get(key) !== mine || look && answer.errors.length && known(month)?.month.errors.length === 0) return false;
        answer = { ...answer, events: answer.events.filter((event) => keyOf(releaseDate(event.releaseDate)) === key) };
        const text2 = textOf(answer.events, answer.errors, [...answer.userData]);
        const changed = kept.get(key)?.text !== text2;
        kept.delete(key);
        kept.set(key, { month: answer, at: Date.now(), text: text2 });
        for (const oldest of kept.keys()) {
          if (kept.size <= MONTHS_KEPT) break;
          kept.delete(oldest);
        }
        if (!answer.older && !answer.errors.length) keep?.({ events: answer.events, userData: [...answer.userData] });
        return changed;
      }).finally(() => {
        if (reading.get(key) === mine) reading.delete(key);
      });
      reading.set(key, mine);
      return mine;
    }
    return {
      load,
      /** The months of a range that cannot be shown yet. */
      missing: (start, end) => monthsOf(start, end).filter((month) => !known(month)),
      /** The months of a range that are shown but should be read again. */
      stale: (start, end) => monthsOf(start, end).filter((month) => {
        const entry = known(month);
        return !!entry && (entry.month.older || Date.now() - entry.at >= (entry.month.settling ? SETTLING_MS : FRESH_MS));
      }),
      /** Whether the days of a range are shown as they were some hours ago. */
      older: (start, end) => monthsOf(start, end).some((month) => known(month)?.month.older === true),
      /** Whether the days of a range may lack what was just added. */
      settling: (start, end) => monthsOf(start, end).some((month) => known(month)?.month.settling === true),
      /** Reads the months before and after a range, which the arrows lead to, when they are not known as they are now. */
      readNeighbours(start, end) {
        for (const month of [monthAt(start, -1), monthAt(end, 1)]) if (known(month)?.month.older !== false) load(month, { background: true }).catch(() => {
        });
      },
      /** What the known months say about a range of days. */
      between(start, end) {
        const months = monthsOf(start, end).flatMap((month) => known(month)?.month ?? []);
        return {
          older: months.some((month) => month.older),
          settling: months.some((month) => month.settling),
          events: months.flatMap((month) => month.events).filter((event) => {
            const day = releaseDate(event.releaseDate);
            return day >= start && day <= end;
          }),
          errors: months.flatMap((month) => month.errors),
          userData: new Map(months.flatMap((month) => [...month.userData]))
        };
      },
      /** What is known may be wrong now: it is shown until it has been read again or could not be, and what is on its way does not count. */
      outdate() {
        for (const entry of kept.values()) entry.at = Math.min(entry.at, Date.now() - FRESH_MS);
        reading.clear();
      },
      /** A range could not be read: whether what is known of it may stay on the screen. */
      stays(start, end) {
        for (const month of monthsOf(start, end)) {
          const entry = known(month);
          if (entry && !holds(entry)) kept.delete(keyOf(month));
        }
        return monthsOf(start, end).every((month) => known(month));
      },
      /** The server refused: nothing of before is shown again. */
      refused() {
        kept.clear();
        reading.clear();
        browser()?.forget(PAGE);
      },
      clear() {
        kept.clear();
        reading.clear();
      }
    };
  }

  // client/src/features/shared/unchecked-titles.ts
  function isUncheckedTitles(error) {
    return typeof error === "object" && error !== null && "code" in error && error.code === "titles_unchecked";
  }
  function uncheckedTitlesText(translate) {
    return translate?.("titles_unchecked") || "Some titles are hidden because they couldn't be checked against your parental limits.";
  }

  // client/src/features/shared/untold-failures.ts
  function isUntoldFailure(error) {
    return typeof error === "object" && error !== null && "code" in error && error.code === "sources_unavailable";
  }

  // client/src/features/calendar/calendar-page-data.ts
  (function() {
    "use strict";
    const { JE, ctx, P } = export0();
    if (P.state) return;
    keptPages(JE.live);
    const renderPage = (target) => P.renderPage(target);
    const logPrefix = "🪼 Jellyfin Enhanced: Calendar Page:";
    const STORAGE_KEYS = {
      showUnmonitored: "je.calendar.showUnmonitored",
      filters: "je.calendar.filters",
      collapse: "je.calendar.collapseEpisodes"
    };
    function showUnmonitoredKey() {
      return preferenceKey(JE, window.localStorage, STORAGE_KEYS.showUnmonitored);
    }
    function getStoredShowUnmonitored() {
      try {
        const stored = window.localStorage?.getItem(showUnmonitoredKey());
        if (stored === null) return null;
        return stored === "true";
      } catch (error) {
        return null;
      }
    }
    function setStoredShowUnmonitored(value) {
      try {
        window.localStorage?.setItem(showUnmonitoredKey(), String(!!value));
      } catch (error) {
      }
    }
    function collapseKey() {
      return preferenceKey(JE, window.localStorage, STORAGE_KEYS.collapse);
    }
    function getStoredCollapse() {
      try {
        return window.localStorage?.getItem(collapseKey()) !== "false";
      } catch (error) {
        return true;
      }
    }
    function setStoredCollapse(value) {
      try {
        window.localStorage?.setItem(collapseKey(), String(!!value));
      } catch (error) {
      }
    }
    function filtersKey() {
      return preferenceKey(JE, window.localStorage, STORAGE_KEYS.filters);
    }
    function offersFilter(type) {
      if (type === "Requests") return !!JE.pluginConfig?.JellyseerrEnabled && !state.settings.forceOnlyRequested;
      if (type === "Watchlist") return state.settings.highlightFavorites;
      if (type === "Watched") return state.settings.highlightWatchedSeries;
      return type !== "Anime" || !!JE.pluginConfig?.ShokoConfigured;
    }
    let setAside = [];
    let ownFilters = false;
    function saveFilters() {
      ownFilters = true;
      try {
        window.localStorage?.setItem(filtersKey(), JSON.stringify({
          filters: [...state.activeFilters, ...setAside],
          mode: state.filterMatchMode,
          invert: state.filterInvert
        }));
      } catch (error) {
      }
    }
    function restoreFilters() {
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
    function getDefaultViewMode() {
      JE.currentSettings = JE.currentSettings || JE.loadSettings?.() || {};
      const configuredDefault = (JE.currentSettings.calendarDefaultViewMode || "agenda").toLowerCase();
      if (configuredDefault === "month" || configuredDefault === "week" || configuredDefault === "agenda" || configuredDefault === "day") {
        return configuredDefault;
      }
      return "agenda";
    }
    const state = {
      events: [],
      isLoading: false,
      pageVisible: false,
      previousPage: null,
      currentDate: /* @__PURE__ */ new Date(),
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
        forceOnlyRequested: false
      },
      userDataMap: /* @__PURE__ */ new Map(),
      activeFilters: /* @__PURE__ */ new Set(),
      // Track active filters
      expandedGroups: /* @__PURE__ */ new Set(),
      // Collapsed-episode groups the user expanded
      filterMatchMode: "any",
      filterInvert: false,
      requestedItems: /* @__PURE__ */ new Set(),
      requestedLoaded: false,
      requestedLoading: false,
      locationSignature: null,
      locationUnsubscribe: null,
      _customTabContainer: null
    };
    JE.session?.onUserChange("calendar-page", () => {
      invalidate(ctx);
      state.activeFilters.clear();
      state.expandedGroups.clear();
      state.filtersRestored = false;
      state.filterMatchMode = "any";
      state.filterInvert = false;
      state.error = null;
      state.requestError = null;
      state.notUpdated = null;
      state._customTabContainer?.replaceChildren();
      document.getElementById("je-calendar-container")?.replaceChildren();
      _toastedCalendarErrors.clear();
      months.clear();
      state.events = [];
      state.userDataMap = /* @__PURE__ */ new Map();
      state.requestedItems.clear();
      state.requestedLoaded = false;
      state.requestedLoading = false;
      state.requestsNotUpdated = false;
    });
    const STATUS_COLORS = {
      CinemaRelease: "#2196f3",
      DigitalRelease: "#9c27b0",
      PhysicalRelease: "#ff5722",
      Episode: "#4caf50",
      Anime: "#e91e63"
    };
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
        forceOnlyRequested
      };
      if (!state.filtersRestored) {
        state.filtersRestored = true;
        setAside = [];
        ownFilters = restoreFilters();
      }
      if (!ownFilters) state.activeFilters = new Set(state.settings.showOnlyRequested ? ["Requests"] : []);
      const chosen = [...state.activeFilters, ...setAside];
      state.activeFilters = new Set(chosen.filter(offersFilter));
      setAside = ownFilters ? chosen.filter((type) => !offersFilter(type)) : [];
    }
    function onOwnDays(events, start, end) {
      return events.flatMap((event) => {
        if (event.source !== "Radarr") return [event];
        const releaseDate2 = `${event.releaseDate.slice(0, 10)}T00:00:00`;
        const day = new Date(releaseDate2);
        return day >= start && day <= end ? [{ ...event, releaseDate: releaseDate2 }] : [];
      });
    }
    async function readMonth(month, { afresh, background, opening }) {
      const end = lastMoment(month);
      const query = new URLSearchParams({
        start: month.toISOString(),
        end: end.toISOString(),
        ...afresh ? { anew: "true" } : {},
        ...opening ? { last: "true" } : {},
        ...state.settings.highlightFavorites || state.settings.highlightWatchedSeries ? { states: "true" } : {}
      });
      const data = calendarResponse(await JE.core.api.plugin(`/arr/calendar?${query.toString()}`, { skipCache: true, ...background && { priority: "low" } }));
      const events = onOwnDays(data.events, month, end);
      const shown = new Set(events.map(({ id }) => id));
      const userData2 = new Map(data.userData.flatMap(({ id, isFavorite, isWatched }) => shown.has(id) ? [[id, { isFavorite, isWatched }]] : []));
      return { events, errors: data.errors, older: data.older, settling: data.settling, userData: userData2 };
    }
    const months = createMonths(readMonth, () => keptPages(JE.live), () => JE.live?.kept);
    function showRange(start, end) {
      if (months.missing(start, end).length) return false;
      const data = months.between(start, end);
      state.events = data.events;
      state.userDataMap = data.userData;
      state.notUpdated = null;
      state.error = !data.errors.length ? null : data.errors.every(isUncheckedTitles) ? uncheckedTitlesText(JE.t) : JE.t(data.errors.some(isUntoldFailure) ? "calendar_unavailable" : "calendar_sources_failed");
      surfaceCalendarErrors(data.errors);
      return true;
    }
    async function fetchCalendarEvents(start, end, only, again = false) {
      const current = lease(ctx, "events");
      try {
        const look = only === "look", wanted = only ? months[look ? "stale" : only](start, end) : monthsOf(start, end);
        const changed = await Promise.all(wanted.map((month) => months.load(month, { afresh: !only, look })));
        if (!current()) return null;
        if (!showRange(start, end) && !again) return await fetchCalendarEvents(start, end, "missing", true);
        return again || changed.some(Boolean);
      } catch (error) {
        (error instanceof TypeError ? console.warn : console.error)(`${logPrefix} Failed to fetch calendar events:`, error);
        if (!current()) return null;
        if (only === "look" && isAway(error)) return false;
        if (!isAway(error)) months.refused();
        if (months.stays(start, end) && showRange(start, end)) state.notUpdated = JE.t("calendar_load_failed");
        else {
          state.events = [];
          state.error = JE.t(errorStatus(error) === 401 ? "error_signed_out" : "calendar_load_failed");
        }
        return null;
      }
    }
    const _toastedCalendarErrors = /* @__PURE__ */ new Set();
    function surfaceCalendarErrors(errors) {
      if (!Array.isArray(errors) || errors.length === 0) {
        _toastedCalendarErrors.clear();
        return;
      }
      const seenThisTick = /* @__PURE__ */ new Set();
      errors.forEach(function(err) {
        const key = [err.source, err.instanceName, err.reason].join("|");
        seenThisTick.add(key);
        if (_toastedCalendarErrors.has(key)) return;
        _toastedCalendarErrors.add(key);
        if (typeof JE?.toast === "function") {
          JE.toast(isUncheckedTitles(err) ? escapeHtml(uncheckedTitlesText(JE.t)) : isUntoldFailure(err) ? escapeHtml(JE.t("calendar_unavailable")) : JE.t("calendar_instance_failed", {
            source: escapeHtml(err.source || "Arr"),
            name: escapeHtml(err.instanceName || JE.t("requests_unknown")),
            reason: escapeHtml(err.reason)
          }), void 0, { failed: true });
        }
        console.warn(err.code ? `${logPrefix} ${err.reason}` : `${logPrefix} ${err.source || "Arr"} instance "${err.instanceName}" error: ${err.reason}`);
      });
      Array.from(_toastedCalendarErrors).forEach(function(k) {
        if (!seenThisTick.has(k)) _toastedCalendarErrors.delete(k);
      });
    }
    const REQUESTS_FRESH_MS = 1e4;
    let requestsReadAt = 0;
    let requestsSaidAt = 0;
    const REQUESTED = "calendar requested";
    async function fetchUserRequests() {
      if (!JE.pluginConfig?.JellyseerrEnabled) {
        state.requestedItems = /* @__PURE__ */ new Set();
        state.requestedLoaded = true;
        state.requestedLoading = false;
        return;
      }
      state.requestedLoading = true;
      const current = lease(ctx, "requests", true), keep = keptPages(JE.live)?.asks(REQUESTED);
      let succeeded = false, noAccount = false, stay = false;
      const requested = /* @__PURE__ */ new Set();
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
            fields: "keys"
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
        noAccount = errorStatus(error) === 404;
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
            state.requestedItems = /* @__PURE__ */ new Set();
            state.requestedLoaded = false;
            state.requestError = JE.t(noAccount ? "jellyseerr_icon_no_user_tooltip" : "requests_requests_load_failed");
            state.requestsNoAccount = noAccount;
          }
          const unchanged = refreshed && state.requestedLoaded && before === state.requestsNotUpdated && known.size === state.requestedItems.size && [...state.requestedItems].every((key) => known.has(key));
          if (!unchanged && (state.pageVisible || state._customTabContainer)) {
            renderPage();
          }
        }
      }
    }
    function takeRequestedOfBefore() {
      const last = state.requestedLoaded ? void 0 : keptPages(JE.live)?.last(REQUESTED);
      if (!last || !Array.isArray(last.value)) return;
      state.requestedItems = new Set(last.value.map(String));
      state.requestedLoaded = true;
      requestsSaidAt = last.at;
    }
    let requestsRun = null;
    async function ensureRequestData() {
      if (state.requestedLoaded) return;
      if (!state.requestedLoading) requestsRun = fetchUserRequests();
      await requestsRun;
    }
    async function refreshRequestData() {
      takeRequestedOfBefore();
      if (!state.requestedLoaded) return ensureRequestData();
      if (state.requestedLoading || Date.now() - requestsReadAt < REQUESTS_FRESH_MS) return;
      void fetchUserRequests();
    }
    function outdate(shown) {
      requestsReadAt = 0;
      if (shown) months.outdate();
      else months.clear();
    }
    function filterEvents(events) {
      let filteredEvents = events;
      if (!state.settings.showUnmonitored) {
        filteredEvents = events.filter((event) => {
          return event.monitored !== false;
        });
      }
      if (state.settings.filterByLibraryAccess && state.userDataMap && state.userDataMap.size > 0) {
        const checkedEventIds = new Set(state.userDataMap.keys());
        filteredEvents = filteredEvents.filter(
          (event) => !event.itemId || checkedEventIds.has(event.id)
        );
      }
      const getRequestKey = (event) => {
        const tmdbId = event?.tmdbId;
        if (!tmdbId) return null;
        const type = event.type === "Series" ? "tv" : "movie";
        return `${type}:${tmdbId}`;
      };
      const isRequestedEvent = (event) => {
        const key = getRequestKey(event);
        return key ? state.requestedItems.has(key) : false;
      };
      if (state.settings.forceOnlyRequested) {
        filteredEvents = filteredEvents.filter((event) => isRequestedEvent(event));
      }
      if (state.activeFilters.size == 0) return filteredEvents;
      const filters = Array.from(state.activeFilters);
      return filteredEvents.filter((event) => {
        const userData2 = state.userDataMap?.get(event.id);
        const matchesFilter = (filterType) => {
          if (filterType === "Watchlist") return !!userData2?.isFavorite;
          if (filterType === "Watched") return !!userData2?.isWatched;
          if (filterType === "Available") return !!event.hasFile;
          if (filterType === "Requests") return isRequestedEvent(event);
          return event.releaseType === filterType;
        };
        const matched = state.filterMatchMode === "all" ? filters.every(matchesFilter) : filters.some(matchesFilter);
        return state.filterInvert ? !matched : matched;
      });
    }
    function groupEventsByDate(events) {
      const grouped = {};
      events.forEach((event) => {
        if (!event.releaseDate) {
          return;
        }
        const date = releaseDate(event.releaseDate);
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, "0");
        const day = String(date.getDate()).padStart(2, "0");
        const dateKey = `${year}-${month}-${day}`;
        if (!grouped[dateKey]) {
          grouped[dateKey] = [];
        }
        grouped[dateKey].push(event);
      });
      return grouped;
    }
    async function searchFromProviders(event, options = {}) {
      const current = lease(ctx);
      const preferSeries = !!options.preferSeries;
      const episodeProviders = {};
      const seriesProviders = {};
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
        const lookup = async (providers, types) => {
          const params = new URLSearchParams();
          Object.entries(providers).forEach(([key, value]) => {
            params.append(`providers[${key}]`, value);
          });
          if (types) params.append("types", types);
          try {
            const itemId = await JE.core.api.plugin(`/items/by-providers?${params.toString()}`);
            if (!current()) return null;
            if (itemId == null || itemId === "") return null;
            if (typeof itemId !== "string") throw new Error("Invalid provider lookup response");
            return itemId;
          } catch (error) {
            if (record(error) && (error.status === 400 || error.status === 404)) return null;
            throw error;
          }
        };
        if (hasEpisodeProviders && !preferSeries) {
          const episodeItemId = await lookup(episodeProviders, "Episode");
          if (episodeItemId) return episodeItemId;
        }
        if (!current()) return null;
        if (hasSeriesProviders) {
          return await lookup(seriesProviders, event.type === "Movie" ? "Movie" : "Series");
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
})();
})();
//# sourceMappingURL=calendar-page-data.js.map
