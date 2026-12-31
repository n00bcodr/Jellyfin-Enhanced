(() => {
"use strict";
(() => {
  // client/src/features/shared/tab-container.ts
  var KEEP_MS = 30 * 6e4;

  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }

  // client/src/features/hidden-content/host.ts
  var browser = window;
  if (!browser.JellyfinEnhanced || !browser.ApiClient) throw new Error("Hidden Content host unavailable");
  var host = { JellyfinEnhanced: browser.JellyfinEnhanced, Dashboard: browser.Dashboard };
  function getApi() {
    const api = browser.ApiClient;
    if (!api) throw new Error("Hidden Content API unavailable");
    return api;
  }
  function registry(JE, name) {
    const internals = JE.internals ?? (JE.internals = {});
    if (name === "features") return internals.features ?? (internals.features = {});
    if (name === "hiddenContentPage") return internals.hiddenContentPage ?? (internals.hiddenContentPage = {});
    const surface = internals.hiddenContent ?? (internals.hiddenContent = {});
    return new Proxy(surface, { get(target, key) {
      if (typeof key !== "string") return Reflect.get(target, key);
      const value = Reflect.get(target, key);
      if (value === void 0) throw new Error(`Missing hidden-content loader dependency: ${key}`);
      return value;
    } });
  }
  function hiddenContentContext(JE) {
    return featureContext("hidden-content", JE, {
      internalSlots: ["hiddenContent", "hiddenContentPage", "hiddenContentRuntime", "features"],
      // Same expression as registry() and runtime() below.
      internalsObject: () => JE.internals ?? (JE.internals = {})
    });
  }
  function homeRemovalFacade(JE) {
    return {
      get buildNativeActionSheetItem() {
        return JE.internals?.features?.buildNativeActionSheetItem;
      },
      get fitRemoveItemToMenu() {
        return JE.internals?.features?.fitRemoveItemToMenu;
      },
      get showNotification() {
        return JE.internals?.features?.showNotification;
      }
    };
  }
  function runtime(JE) {
    const internals = JE.internals ?? (JE.internals = {});
    if (internals.hiddenContentRuntime) return internals.hiddenContentRuntime;
    const state = { modules: /* @__PURE__ */ new Set(), arrived() {
      counted = location.href;
    }, view: 0, policy: 0, queues: /* @__PURE__ */ new Map(), cleanups: /* @__PURE__ */ new Set(), identityCleanups: /* @__PURE__ */ new Set() };
    internals.hiddenContentRuntime = state;
    let counted = location.href;
    const invalidate = () => {
      counted = location.href;
      state.view++;
      for (const cleanup of [...state.cleanups]) cleanup();
    };
    const navigated = () => {
      if (location.href !== counted) invalidate();
    };
    window.addEventListener("hashchange", navigated);
    window.addEventListener("popstate", navigated);
    document.addEventListener("viewhide", invalidate);
    const invalidateIdentity = () => {
      invalidate();
      for (const cleanup of [...state.identityCleanups]) cleanup();
    };
    window.addEventListener("pagehide", (event) => {
      if ((event.target === window || event.target === document) && !event.persisted) invalidateIdentity();
    });
    JE.session?.onUserChange("hidden-content-runtime", invalidateIdentity);
    return state;
  }
  function installOnce(JE, name) {
    const modules = runtime(JE).modules;
    if (modules.has(name)) return false;
    modules.add(name);
    return true;
  }
  function lease(JE, view = false) {
    JE.session?.checkNow?.("hidden-content-operation");
    const state = runtime(JE), version = state.view, api = getApi();
    const epoch = JE.session?.getEpoch(), userId = api.getCurrentUserId(), root = api.getUrl("/"), token = api.accessToken?.(), route = location.hash;
    return { api, destination: JSON.stringify([root, userId]), current: () => {
      try {
        return !!browser.document && browser.ApiClient === api && (epoch === void 0 || JE.session?.isCurrent(epoch) === true) && api.getCurrentUserId() === userId && api.getUrl("/") === root && api.accessToken?.() === token && (!view || state.view === version && browser.location.hash === route);
      } catch {
        return false;
      }
    } };
  }
  var REQUEST_TIMEOUT_MS = 3e4;
  async function withTimeout(request) {
    let timer;
    const timedOut = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("hidden-content request timed out")), REQUEST_TIMEOUT_MS);
    });
    try {
      return await Promise.race([request, timedOut]);
    } finally {
      clearTimeout(timer);
    }
  }
  function enqueueWrite(JE, operation) {
    const token = lease(JE), queues = runtime(JE).queues;
    const previous = queues.get(token.destination) ?? Promise.resolve();
    const next = previous.catch(() => void 0).then(() => {
      if (!token.current()) throw new Error("Stale hidden-content write");
      return operation(token.api);
    });
    queues.set(token.destination, next);
    const release = () => {
      if (queues.get(token.destination) === next) queues.delete(token.destination);
    };
    void next.then(release, release);
    return next;
  }

  // client/src/features/shared/saved-answer.ts
  var isWhole = (answer) => !!answer && typeof answer === "object" && "headers" in answer && "json" in answer && typeof answer.json === "function";
  async function readSaved(answer) {
    return isWhole(answer) ? { body: await answer.json(), stamp: answer.headers.get("X-JE-Live") } : { body: answer, stamp: null };
  }

  // client/src/features/hidden-content/model.ts
  function record(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid hidden-content object");
    return value;
  }
  function normalizeId(id) {
    if (typeof id === "number" || typeof id === "bigint") return String(id).replace(/-/g, "");
    return typeof id === "string" ? (id.includes("-") ? id.replace(/-/g, "") : id).toLowerCase() : "";
  }
  var itemStrings = ["itemId", "name", "type", "posterPath", "seriesId", "seriesName", "hiddenAt", "hideScope"];
  var owns = (source, key) => Object.prototype.hasOwnProperty.call(source, key);
  var STORED_AS = {
    itemId: "ItemId",
    name: "Name",
    type: "Type",
    posterPath: "PosterPath",
    seriesId: "SeriesId",
    seriesName: "SeriesName",
    hiddenAt: "HiddenAt",
    hideScope: "HideScope",
    tmdbId: "TmdbId",
    seasonNumber: "SeasonNumber",
    episodeNumber: "EpisodeNumber",
    ItemId: "ItemId",
    Name: "Name",
    Type: "Type",
    PosterPath: "PosterPath",
    SeriesId: "SeriesId",
    SeriesName: "SeriesName",
    HiddenAt: "HiddenAt",
    HideScope: "HideScope",
    TmdbId: "TmdbId",
    SeasonNumber: "SeasonNumber",
    EpisodeNumber: "EpisodeNumber"
  };
  function decodeItem(value) {
    const raw = record(value);
    const read = (key) => raw[key] !== void 0 || owns(raw, key) ? raw[key] : raw[STORED_AS[key]];
    const item = Object.keys(raw).every((key) => owns(STORED_AS, key)) ? {} : Object.fromEntries(Object.entries(raw).filter(([key]) => !owns(STORED_AS, key)));
    for (const key of itemStrings) {
      const v = read(key);
      if (v !== void 0 && v !== null) {
        if (typeof v !== "string") throw new Error(`Invalid ${key}`);
        item[key] = v;
      }
    }
    const tmdb = read("tmdbId");
    if (tmdb !== void 0 && tmdb !== null) {
      if (typeof tmdb !== "string" && (typeof tmdb !== "number" || !Number.isFinite(tmdb))) throw new Error("Invalid tmdbId");
      item.tmdbId = tmdb;
    }
    for (const key of ["seasonNumber", "episodeNumber"]) {
      const v = read(key);
      if (v !== void 0) {
        if (v !== null && (typeof v !== "number" || !Number.isFinite(v))) throw new Error(`Invalid ${key}`);
        item[key] = v;
      }
    }
    return item;
  }

  // client/src/features/hidden-content/home-model.ts
  function isHomeSurface(value) {
    return value === "continuewatching" || value === "nextup";
  }
  var removalKey = (surface, itemId) => `home-row:${surface}:${normalizeId(itemId)}`;
  var REMOVED_FROM = "data-je-removed-from";
  function errorMessage(error, fallback) {
    if (!error || typeof error !== "object") return fallback;
    if ("responseJSON" in error && error.responseJSON && typeof error.responseJSON === "object") {
      const r = error.responseJSON;
      if ("message" in r && typeof r.message === "string") return r.message;
      if ("Message" in r && typeof r.Message === "string") return r.Message;
    }
    return "statusText" in error && typeof error.statusText === "string" ? error.statusText : fallback;
  }

  // client/src/core/ui/held-key.ts
  var isPressKey = (event) => event.key === "Enter" || event.key === " " || event.code === "Space" || event.keyCode === 13 || event.keyCode === 195;
  function pressOnce() {
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", letGo, true);
  }
  function letGo() {
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("keyup", letGo, true);
  }
  function onKey(event) {
    if (!event.repeat) {
      letGo();
      return;
    }
    if (!isPressKey(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // client/src/features/shared/damaged-list.ts
  var saysDamaged = (body) => typeof body === "object" && body !== null && "damaged" in body && body.damaged === true;
  async function refusalBody(error) {
    const refusal = Object(error);
    if (typeof refusal.json !== "function") return refusal.responseJSON;
    try {
      return await (refusal.clone?.() ?? refusal).json();
    } catch {
      return void 0;
    }
  }

  // client/src/core/answer-first.ts
  var FAILURE_MS = 6e3;
  function createAnswerFirst(say, report, stillSaving = () => void 0) {
    const lines = /* @__PURE__ */ new Map();
    let told = 0;
    function attempt(step) {
      try {
        step();
      } catch (error) {
        report(error);
      }
    }
    const givesState = ({ press }) => press.state !== void 0;
    function both({ takeBack: later }, { takeBack: earlier }) {
      return () => {
        attempt(later);
        attempt(earlier);
      };
    }
    function forget() {
      lines.clear();
      told = 0;
    }
    async function send(key, line) {
      while (lines.get(key) === line) {
        const [entry] = line;
        if (!entry) {
          lines.delete(key);
          return;
        }
        const { press } = entry, saved = press.own ? stillSaving(forget) : void 0;
        try {
          const answer = await press.send();
          if (lines.get(key) !== line) return;
          line.shift();
          attempt(() => {
            press.done?.(answer);
          });
          saved?.();
        } catch (error) {
          if (lines.get(key) !== line) return;
          line.shift();
          const next = givesState(entry) && line.find(givesState);
          if (next) {
            next.takeBack = both(next, entry);
            saved?.();
            continue;
          }
          told = Date.now() + FAILURE_MS;
          attempt(entry.takeBack);
          attempt(() => {
            const text = press.failed(error);
            if (text !== "") saved?.(Object(error));
            if (text) say(text);
          });
          saved?.();
        }
      }
    }
    return {
      press(press) {
        const running = lines.get(press.key), line = running ?? [];
        const before = line.filter(givesState).pop();
        if (before && before.press.state === press.state) return;
        const entry = { press, takeBack() {
        } };
        line.push(entry);
        lines.set(press.key, line);
        try {
          entry.takeBack = press.show();
        } catch (error) {
          line.pop();
          if (!running) lines.delete(press.key);
          throw error;
        }
        if (givesState(entry) && before && before !== line[0] && before === line[line.length - 2]) {
          line.splice(-2, 1);
          entry.takeBack = both(entry, before);
          const sent = line.slice(0, -1).filter(givesState).pop();
          if (sent && sent.press.state === press.state) {
            line.pop();
            sent.takeBack = both(entry, sent);
          }
        }
        if (!running) void send(press.key, line);
      },
      unconfirmed: (key) => lines.get(key)?.filter(givesState).pop()?.press.state,
      busy: () => lines.size > 0 || Date.now() < told,
      forget
    };
  }
  function answerFirst(JE) {
    const core = JE.core ?? (JE.core = {});
    if (core.answerFirst) return core.answerFirst;
    const { press, forget, ...rest } = createAnswerFirst(
      (text) => {
        JE.toast?.(escapeHtml(text), FAILURE_MS, { failed: true });
      },
      (error) => {
        console.error("🪼 Jellyfin Enhanced: after a press:", error);
      },
      (callOff) => JE.stillSaving?.(callOff)
    );
    JE.session?.onUserChange?.("answer-first", forget);
    return core.answerFirst = {
      ...rest,
      press(what) {
        JE.session?.checkNow?.("answer-first");
        press(what);
      }
    };
  }

  // client/src/features/shared/item-menu.ts
  var ON_SCREEN = "jeMenuOnScreen";
  var sheetOf = (scroller) => scroller.closest(".actionSheet, .dialog");
  var lowest = () => (document.documentElement.clientHeight || window.innerHeight || 0) - 10;
  function noteMenu(scroller) {
    const sheet = sheetOf(scroller);
    if (sheet && !sheet.dataset[ON_SCREEN]) window.requestAnimationFrame(() => {
      sheet.dataset[ON_SCREEN] = "1";
    });
  }
  function fitMenu(scroller) {
    const sheet = sheetOf(scroller), top = parseFloat(sheet?.style.top ?? "");
    if (!sheet || !Number.isFinite(top) || sheet.dataset[ON_SCREEN]) return;
    const overflow = top + sheet.offsetHeight - lowest();
    if (overflow > 0) sheet.style.top = `${Math.max(10, top - overflow)}px`;
  }

  // client/src/features/shared/scroller.ts
  function stepPastHidden(event) {
    const button = event.target instanceof Element ? event.target.closest(".emby-scrollbuttons-button") : null;
    const row = button?.parentElement?.nextElementSibling;
    const widths = Array.from(row?.querySelectorAll(".scrollSlider > *") ?? [], (card) => card.offsetWidth);
    if (!button || !row?.scrollToPosition || !widths.includes(0)) return;
    event.stopImmediatePropagation();
    button.parentElement?.dispatchEvent(new MouseEvent("click", event));
    const width = widths.find(Boolean), direction = document.documentElement.dir === "rtl" ? -1 : 1;
    if (!width) return;
    const at = (row.getScrollPosition?.() ?? 0) * direction, seen = row.offsetWidth;
    const to = button.getAttribute("data-direction") === "left" ? at - Math.floor(seen / width) * width : at + seen;
    row.scrollToPosition(Math.floor(to / width) * width * direction);
  }
  function measureAgain(inside) {
    const row = inside?.closest(".emby-scroller");
    if (row?.getScrollEventName?.() !== "scrollanimate" || document.documentElement.classList.contains("layout-tv")) return;
    if (row.clientWidth > 0) row.scroller?.reload();
  }
  function keepMeasured(inside) {
    const row = inside.closest(".emby-scroller");
    if (!row || row.jeKept || typeof ResizeObserver !== "function") return;
    row.jeKept = true;
    const sizes = new ResizeObserver(() => {
      const cards = row.querySelector(".scrollSlider");
      if (cards && row.getScrollSize?.() !== Math.max(cards.offsetWidth, cards.scrollWidth)) measureAgain(row);
      if (row.isConnected) return;
      sizes.disconnect();
      changes.disconnect();
      row.jeKept = false;
    });
    const look = () => {
      sizes.unobserve(row);
      sizes.observe(row);
    };
    const changes = new MutationObserver(look);
    changes.observe(row, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
    look();
  }

  // client/src/features/hidden-content/hide-card.ts
  var ROWS_STYLE_ID = "je-hidden-rows-style";
  var ROWS = [".verticalSection", ".section", ".homeSection"];
  var EMPTY_ROW = "je-hidden-row";
  var hasHas = () => typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("selector(:has(*))");
  var LEFT_PAGE = ".mainAnimatedPage.hide";
  var unwatch;
  var watched = /* @__PURE__ */ new WeakSet();
  function followRows(card) {
    for (let row = card.closest(ROWS.join()); row; row = row.parentElement?.closest(ROWS.join()) ?? null) {
      if (watched.has(row)) continue;
      watched.add(row);
      const followed = row;
      const mark = () => {
        const hidden = followed.querySelector(".card.je-hidden");
        const empty = !!hidden && !followed.querySelector(".card:not(.je-hidden)");
        if (followed.classList.contains(EMPTY_ROW) !== empty) followed.classList.toggle(EMPTY_ROW);
        if (hidden) return;
        watcher.disconnect();
        watched.delete(followed);
      };
      const watcher = new MutationObserver(mark);
      watcher.observe(row, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
      mark();
    }
  }
  function putStyle(id, css) {
    if (!document.getElementById(id)) document.head.append(Object.assign(document.createElement("style"), { id, textContent: css }));
  }
  function passFocusOn(card) {
    if (!host.JellyfinEnhanced.core?.ui?.isTvLayout?.()) return;
    card.focus = (options) => {
      [ROWS.join(), ".page"].flatMap((area) => {
        const cards = [...card.closest(area)?.querySelectorAll(".card") ?? []], at = cards.indexOf(card);
        return [...cards.slice(at), ...cards.slice(0, at).reverse()];
      }).some((other) => {
        if (!other.getClientRects().length) return false;
        HTMLElement.prototype.focus.call(other, options);
        return other === document.activeElement;
      });
    };
    if (card.contains(document.activeElement)) card.focus();
  }
  function hideCard(card) {
    card.classList.add("je-hidden");
    if (!card.classList.contains("card")) return;
    document.addEventListener("click", stepPastHidden, true);
    keepMeasured(card);
    passFocusOn(card);
    if (!hasHas()) followRows(card);
    if (document.getElementById(ROWS_STYLE_ID)) return;
    unwatch ?? (unwatch = host.JellyfinEnhanced.helpers?.onViewPage?.(cardsShown));
    cardsShown();
  }
  function cardsShown() {
    const hidden = Array.from(document.querySelectorAll(".card.je-hidden"));
    if (hidden.every((card) => card.closest(LEFT_PAGE))) document.getElementById(ROWS_STYLE_ID)?.remove();
    else putStyle(ROWS_STYLE_ID, (hasHas() ? ROWS.map((row) => `${row}:has(.card.je-hidden):not(:has(.card:not(.je-hidden)))`).join() : `.${EMPTY_ROW}`) + "{display:none!important}");
    if (hidden.length) return;
    document.removeEventListener("click", stepPastHidden, true);
    unwatch?.();
    unwatch = void 0;
  }

  // client/src/features/hidden-content/features-remove-home.ts
  (function(JE) {
    if (!installOnce(JE, "features-remove-home")) return;
    "use strict";
    const internal = registry(JE, "features");
    const featureCtx = hiddenContentContext(JE);
    const showNotification = (message, type = "info") => {
      try {
        JE.toast?.(JE.escapeHtml(message), 3e3, { failed: type === "error", unseen: true });
        host.Dashboard?.alert(message);
      } catch (e) {
        console.error("🪼 Jellyfin Enhanced: Failed to show notification", e);
      }
    };
    const REMOVE_SURFACES = {
      continuewatching: { path: "continue-watching", labelKey: "remove_from_continue_watching", nameKey: "remove_surface_continue_watching", successKey: "remove_continue_watching_success" },
      nextup: { path: "next-up", labelKey: "remove_from_next_up", nameKey: "remove_surface_next_up", successKey: "remove_next_up_success" }
    };
    function buildNativeActionSheetItem(scroller, opts) {
      const ref = scroller.querySelector(".actionSheetMenuItem");
      const itemClass = (ref ? ref.getAttribute("class") || "" : "listItem listItem-button actionSheetMenuItem").replace(/\bselected\b/g, "").replace(/\s+/g, " ").trim();
      const tmp = document.createElement("div");
      tmp.innerHTML = `<button is="emby-button" type="button" class="${itemClass}" data-id="${opts.dataId}"><span class="actionsheetMenuItemIcon listItemIcon listItemIcon-transparent material-icons ${opts.icon}" aria-hidden="true"></span><div class="listItemBody actionsheetListItemBody"><div class="listItemBodyText actionSheetItemText"></div></div></button>`;
      const button = tmp.firstElementChild;
      if (!(button instanceof HTMLButtonElement)) throw new Error("Invalid action sheet button");
      button.querySelector(".actionSheetItemText").textContent = opts.text;
      return button;
    }
    function fitRemoveItemToMenu(button, scroller) {
      try {
        const dlg = scroller.closest(".dialog, .actionSheet");
        const viewportW = document.documentElement.clientWidth || window.innerWidth || 0;
        if (!dlg || !viewportW) return;
        const left = parseFloat(dlg.style.left);
        if (!Number.isFinite(left)) return;
        const width = dlg.offsetWidth;
        if (width <= viewportW - 20) {
          if (left + width > viewportW - 10) {
            dlg.style.left = Math.max(10, viewportW - width - 10) + "px";
          }
        } else {
          dlg.style.left = "10px";
          button.style.maxWidth = viewportW - 24 + "px";
          const text = button.querySelector(".actionSheetItemText");
          if (text) text.style.whiteSpace = "normal";
        }
      } catch (e) {
      }
    }
    const REMOVE_CONTEXT_TTL_MS = 5e3;
    const ITEM_MENU_ROW = '[data-id="playallfromhere"], [data-id="resume"], [data-id="play"], [data-id="multiSelect"]';
    putStyle("je-home-hidden-style", ".je-hidden{display:none!important}");
    let sectionSurfaceCache = /* @__PURE__ */ new WeakMap();
    const HSS_ROW_CLASS_SURFACE = {
      continuewatching: "continuewatching",
      nextup: "nextup",
      continuewatchingnextup: "both"
    };
    const HOME_SECTION_DEFAULTS = Object.freeze([
      "smalllibrarytiles",
      "resume",
      "resumeaudio",
      "resumebook",
      "livetv",
      "nextup",
      "latestmedia",
      "none"
    ]);
    const HOME_SECTION_SLOTS = 10;
    const RESUME_SECTION_TYPES = /* @__PURE__ */ new Set(["resume", "resumeaudio", "resumebook"]);
    let homeSectionPrefs = null;
    let homeSectionPrefsUserId = null;
    let homeSectionPrefsInFlight = false;
    let configuredSectionsCache = /* @__PURE__ */ new WeakMap();
    function primeHomeSectionPrefs() {
      const token = lease(JE), api = token.api;
      let userId = null;
      try {
        userId = api.getCurrentUserId() || null;
      } catch (e) {
        return;
      }
      if (!userId) return;
      if (homeSectionPrefsUserId === userId && (homeSectionPrefs || homeSectionPrefsInFlight)) return;
      homeSectionPrefsUserId = userId;
      homeSectionPrefs = null;
      homeSectionPrefsInFlight = true;
      configuredSectionsCache = /* @__PURE__ */ new WeakMap();
      Promise.resolve().then(() => {
        if (!token.current()) throw new Error("Stale home preference request");
        return api.getDisplayPreferences("usersettings", userId, "emby");
      }).then((prefs) => {
        if (!token.current() || homeSectionPrefsUserId !== userId) return;
        homeSectionPrefs = record(record(prefs).CustomPrefs);
        configuredSectionsCache = /* @__PURE__ */ new WeakMap();
        sectionSurfaceCache = /* @__PURE__ */ new WeakMap();
      }).catch((e) => {
        console.warn("🪼 Jellyfin Enhanced: home-section preferences unavailable, falling back to row markup", e);
      }).then(() => {
        if (token.current() && homeSectionPrefsUserId === userId) homeSectionPrefsInFlight = false;
      });
    }
    function sectionSlotIndex(section) {
      for (const cls of section.classList) {
        const match = /^section(\d+)$/.exec(cls);
        if (match) return Number.parseInt(match[1] || "", 10);
      }
      return null;
    }
    function configuredSectionTypes(container) {
      if (!homeSectionPrefs) return null;
      const cached = configuredSectionsCache.get(container);
      if (cached) return cached;
      const types = [];
      for (let i = 0; i < HOME_SECTION_SLOTS; i++) {
        let type = homeSectionPrefs[`homesection${i}`] || HOME_SECTION_DEFAULTS[i] || "";
        if (type === "folders") type = HOME_SECTION_DEFAULTS[0] || "";
        types.push(String(type).toLowerCase());
      }
      if (container.querySelector(":scope > .section10") && !types.includes("smalllibrarytiles") && !types.includes("librarybuttons")) {
        types.unshift("smalllibrarytiles");
      }
      const frozen = Object.freeze(types);
      configuredSectionsCache.set(container, frozen);
      return frozen;
    }
    function nativeRowKindFromPreferences(section) {
      const container = section.closest(".homeSectionsContainer");
      if (!container) return null;
      const index = sectionSlotIndex(section);
      if (index === null) return null;
      primeHomeSectionPrefs();
      const types = configuredSectionTypes(container);
      const type = types ? types[index] : null;
      if (!type || type === "none") return null;
      if (RESUME_SECTION_TYPES.has(type)) return "continuewatching";
      if (type === "nextup") return "nextup";
      return "other";
    }
    function classifyRow(section) {
      for (const cls of section.classList) {
        const hit = HSS_ROW_CLASS_SURFACE[cls.toLowerCase()];
        if (hit) return hit;
      }
      if (section.hasAttribute("data-page")) return null;
      const configured = nativeRowKindFromPreferences(section);
      if (configured === "continuewatching" || configured === "nextup") return configured;
      if (configured === "other") return null;
      if (section.querySelector('a[href*="type=nextup"]')) return "nextup";
      const monitored = section.querySelector(".itemsContainer[data-monitor]");
      if (monitored && /playback/i.test(monitored.getAttribute("data-monitor") || "")) return "both";
      const title = (section.querySelector(".sectionTitle, h2, .headerText, .sectionTitle-sectionTitle")?.textContent || "").toLowerCase().trim();
      if (title.includes("next up")) return "nextup";
      if (title.includes("continue watching")) return "continuewatching";
      return null;
    }
    const cardOf = (el) => el.closest(".card") ?? el;
    const isBegun = (el) => [cardOf(el), el].some((each) => each.getAttribute("data-positionticks"));
    JE.detectCardRowSurface = function(el) {
      if (!el) return null;
      const section = cardOf(el).closest(".section, .verticalSection, .homeSection");
      if (!section) return null;
      let kind;
      if (sectionSurfaceCache.has(section)) {
        kind = sectionSurfaceCache.get(section);
      } else {
        kind = classifyRow(section);
        sectionSurfaceCache.set(section, kind);
      }
      if (!kind) return null;
      if (kind !== "both") return kind;
      return isBegun(el) ? "continuewatching" : "nextup";
    };
    JE.detectCardSurface = function(el) {
      if (!el) return null;
      return JE.detectCardRowSurface(el) ?? (isBegun(el) ? "continuewatching" : null);
    };
    function hideRemovedCard(itemId, surface, card) {
      const cards = card?.isConnected ? [card] : [...document.querySelectorAll(".card[data-id]")].filter((each) => normalizeId(each.dataset.id) === normalizeId(itemId) && JE.detectCardSurface(each) === surface);
      for (const each of cards) {
        hideCard(each);
        each.setAttribute("data-je-hidden-direct", "1");
        each.setAttribute(REMOVED_FROM, surface);
      }
      return () => {
        for (const each of cards) {
          each.classList.remove("je-hidden");
          each.removeAttribute("data-je-hidden-direct");
          each.removeAttribute(REMOVED_FROM);
        }
        if (JE.hiddenContent && JE.hiddenContent.getSettings?.().enabled !== false) featureCtx.own.hiddenContent?.refreshNativeCardVisibility?.();
      };
    }
    const NOT_SENT = new Error("Removal no longer wanted");
    async function sendRemoval(itemId, surface, path) {
      const token = lease(JE), intent = featureCtx.own.hiddenContent?.captureItemIntent?.(itemId);
      await JE.hiddenContent?.flushPendingSave?.();
      if (!token.current()) throw NOT_SENT;
      const tell = async (api) => {
        if (intent?.current() === false) throw NOT_SENT;
        const answer = await withTimeout(readSaved(await withTimeout(api.ajax({
          type: "POST",
          url: api.getUrl(`/JellyfinEnhanced/${path}/hide/${itemId}`),
          data: "{}",
          contentType: "application/json",
          headers: { "Content-Type": "application/json" }
        }))));
        const response = record(answer.body);
        if (response.success !== true) throw new Error("Invalid scoped hide response");
        if (!token.current()) return false;
        const newerLocalIntent = intent?.current() === false;
        try {
          const { entry } = response;
          JE.hiddenContent?.markScopedHidden?.(itemId, surface, newerLocalIntent, entry == null ? void 0 : decodeItem(entry));
          const written = JE.hiddenContent && featureCtx.own.hiddenContent?.storedList?.();
          if (written) JE.live?.saved({ document: "hiddenContent", written, stamp: answer.stamp, onlyHides: true });
        } catch (e) {
          console.warn("🪼 Jellyfin Enhanced: markScopedHidden mirror failed", e);
        }
        return newerLocalIntent;
      };
      const write = enqueueWrite(JE, async (api) => {
        try {
          return { changed: await tell(api) };
        } catch (error) {
          return { error };
        }
      });
      const outcome = await (JE.live?.wrote(write) ?? write);
      if ("error" in outcome) throw outcome.error;
      const { changed } = outcome;
      if (token.current() && featureCtx.own.hiddenContent?.shouldFilterSurface?.(surface) === false) void JE.hiddenContent?.refresh();
      return changed;
    }
    let offer = null;
    async function startedAnew(error, told) {
      if (!saysDamaged(await refusalBody(error))) return false;
      const token = lease(JE);
      const ask2 = async () => {
        await JE.loader?.ensure(["hidden-content"]);
        return token.current() ? featureCtx.own.hiddenContent?.offerAnew?.(JE.t("removed_list_damaged")) : void 0;
      };
      const anew = await (told.anew ?? (told.anew = offer ?? (offer = ask2().catch(() => void 0).finally(() => {
        offer = null;
      }))));
      if (anew === false) told.failure = true;
      return !!anew && token.current();
    }
    const removals = /* @__PURE__ */ new Map();
    function removeFromHomeSurface(itemId, surface, card, told = { failure: false }) {
      const config = isHomeSurface(surface) ? REMOVE_SURFACES[surface] : void 0;
      if (!lease(JE).api.getCurrentUserId() || !itemId || !config) {
        showNotification(JE.t("remove_continue_watching_error"), "error");
        return Promise.resolve(false);
      }
      const key = removalKey(surface, itemId), running = removals.get(key);
      if (running) return running;
      const removal = new Promise((resolve) => {
        answerFirst(JE).press({
          key,
          state: true,
          own: true,
          show: () => hideRemovedCard(itemId, surface, card),
          send() {
            const send = () => sendRemoval(itemId, surface, config.path);
            const sent = send().catch(async (error) => {
              if (!await startedAnew(error, told)) throw error;
              return send();
            });
            sent.then(() => {
              resolve(true);
            }, () => {
              resolve(false);
            });
            return sent;
          },
          done(changed) {
            if (changed) featureCtx.own.hiddenContent?.refreshNativeCardVisibility?.();
          },
          failed(error) {
            if (error === NOT_SENT) return "";
            if (told.failure) return null;
            told.failure = true;
            return JE.t("remove_continue_watching_error_api", { error: errorMessage(error, JE.t("unknown_error")) });
          }
        });
      });
      removals.set(key, removal);
      const ended = () => {
        if (removals.get(key) === removal) removals.delete(key);
      };
      void removal.then(ended);
      return removal;
    }
    const newestShown = (selector) => {
      const all = [...document.querySelectorAll(selector)].reverse();
      return all.find((each) => each.offsetParent !== null) ?? all[0] ?? null;
    };
    function createRemoveButton(scroller, itemId, surface, card) {
      const config = REMOVE_SURFACES[surface] || REMOVE_SURFACES.continuewatching;
      const button = buildNativeActionSheetItem(scroller, {
        dataId: "remove-continue-watching",
        icon: "visibility_off",
        text: JE.t(config.labelKey)
      });
      button.dataset.jeItemId = itemId;
      button.dataset.jeSurface = surface;
      const buttonToken = lease(JE, true);
      button.addEventListener("click", async () => {
        if (!buttonToken.current()) return;
        pressOnce();
        const success = await removeFromHomeSurface(itemId, surface, card);
        if (success && buttonToken.current()) {
          showNotification(JE.t(config.successKey), "success");
        }
      });
      return button;
    }
    const getActiveActionSheetScroller = () => newestShown(".actionSheetScroller");
    const menusCame = /* @__PURE__ */ new WeakSet();
    const isMenuOf = (itemId) => {
      const now = Date.now();
      let presses = (JE.state.removePresses ?? []).filter(({ ts }) => now - ts < 3e4), known = true;
      for (const menu of document.querySelectorAll(".actionSheetScroller")) {
        if (menusCame.has(menu) || !menu.querySelector(ITEM_MENU_ROW)) continue;
        menusCame.add(menu);
        const ready = presses.filter(({ ts }) => ts <= now);
        known && (known = ready.length ? ready.every((press) => press.itemId === itemId) : !presses.length);
        const done = ready.pop();
        if (!known) for (const press of ready) press.itemId = null;
        presses = presses.filter((press) => press !== done && !press.read);
      }
      JE.state.removePresses = presses;
      return known;
    };
    JE.addRemoveButton = () => {
      if (!JE.currentSettings.removeContinueWatchingEnabled) return;
      const scroller = getActiveActionSheetScroller();
      if (!scroller) return;
      noteMenu(scroller);
      const ctx = JE.state.removeContext;
      if (!isMenuOf(ctx?.itemId) && ctx) ctx.surface = null;
      const existing = scroller.querySelector('[data-id="remove-continue-watching"]');
      const insertionPoint = scroller.querySelector('[data-id="playallfromhere"]') || scroller.querySelector('[data-id="resume"]') || scroller.querySelector('[data-id="play"]');
      if (!insertionPoint) {
        if (existing) existing.remove();
        return;
      }
      if (!ctx || !ctx.itemId || Date.now() - (ctx.ts || 0) > REMOVE_CONTEXT_TTL_MS) return;
      const wantSurface = isHomeSurface(ctx.surface) ? ctx.surface : null;
      if (existing) {
        if (wantSurface && existing.dataset.jeItemId === ctx.itemId && existing.dataset.jeSurface === wantSurface) {
          JE.state.removeContext = null;
          return;
        }
        existing.remove();
      }
      if (!wantSurface) {
        JE.state.removeContext = null;
        return;
      }
      const removeButton = createRemoveButton(scroller, ctx.itemId, wantSurface, ctx.card);
      insertionPoint.after(removeButton);
      fitRemoveItemToMenu(removeButton, scroller);
      fitMenu(scroller);
      JE.state.removeContext = null;
    };
    JE.session?.onUserChange("hidden-content-home", () => {
      homeSectionPrefs = null;
      homeSectionPrefsUserId = null;
      homeSectionPrefsInFlight = false;
      configuredSectionsCache = /* @__PURE__ */ new WeakMap();
      sectionSurfaceCache = /* @__PURE__ */ new WeakMap();
      if (JE.state) JE.state.removeContext = null;
      document.querySelectorAll('[data-id="remove-continue-watching"],[data-id="je-multiselect-remove"]').forEach((el) => el.remove());
    });
    internal.showNotification = showNotification;
    internal.REMOVE_SURFACES = REMOVE_SURFACES;
    internal.buildNativeActionSheetItem = buildNativeActionSheetItem;
    JE.homeRemoval = homeRemovalFacade(JE);
    internal.fitRemoveItemToMenu = fitRemoveItemToMenu;
    internal.removeFromHomeSurface = removeFromHomeSurface;
    internal.getActiveActionSheetScroller = getActiveActionSheetScroller;
  })(host.JellyfinEnhanced);
})();
})();
//# sourceMappingURL=features-remove-home.js.map
