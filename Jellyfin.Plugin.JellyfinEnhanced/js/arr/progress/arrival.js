(() => {
"use strict";
(() => {
  // client/src/core/ui/keep-place.ts
  var DIALOGS = '.dialogContainer .dialog, .dialog.opened, [role="dialog"], [aria-modal="true"], .actionSheet, #jellyfin-enhanced-panel';
  var MOVES = ["wheel", "touchmove", "keydown", "mousedown"];
  var FOCUS_ONLY = ["pointerdown", "touchstart", "pointermove", "mousemove", "pointerover", "mouseover"];
  var FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
  var ROW = "[data-id], [data-index]";
  var roleOf = (element) => JSON.stringify([element.tagName, element.getAttribute("data-action"), element.classList[0] ?? ""]);
  var alike = (root, tag, role) => [...root.querySelectorAll(tag)].filter((element) => roleOf(element) === role);
  function rowOf(view, element) {
    const row = element.closest(ROW);
    if (!row || !view.contains(row)) return null;
    const containers = [];
    for (let node = row.parentElement; node && node !== view; node = node.parentElement) containers.push(node);
    return { row, containers };
  }
  function rememberControl(view, control) {
    const tag = control.tagName;
    const role = roleOf(control);
    const place = alike(view, tag, role).indexOf(control);
    const held = rowOf(view, control);
    const id = held?.row.getAttribute("data-id") ?? null;
    const index = held?.row.getAttribute("data-index") ?? null;
    function findRow(containers) {
      const rows = [...view.querySelectorAll(ROW)].filter((row) => id !== null ? row.getAttribute("data-id") === id : !row.hasAttribute("data-id") && row.getAttribute("data-index") === index);
      const kept = containers.find((node) => node.isConnected && view.contains(node));
      const inList = kept ? rows.filter((row) => kept.contains(row)) : rows;
      return inList.find((row) => row.getAttribute("data-index") === index) ?? inList[0] ?? null;
    }
    return () => {
      if (control.isConnected && view.contains(control)) return control;
      if (!held) return alike(view, tag, role)[place] ?? null;
      const row = findRow(held.containers);
      if (!row || held.row === control) return row;
      return alike(row, tag, role)[0] ?? (row.matches(FOCUSABLE) ? row : row.querySelector(FOCUSABLE));
    };
  }
  function keepPlace(view, signal) {
    const scroller = document.scrollingElement ?? document.documentElement;
    const top = scroller.scrollTop;
    const focused = document.activeElement;
    const control = focused instanceof HTMLElement && focused !== document.body && view.contains(focused) ? rememberControl(view, focused) : null;
    let moved = false;
    let acted = false;
    const options = { capture: true, passive: true, signal };
    for (const type of MOVES) window.addEventListener(type, () => {
      moved = acted = true;
    }, options);
    for (const type of FOCUS_ONLY) window.addEventListener(type, () => {
      acted = true;
    }, options);
    return () => {
      if (!moved && scroller.scrollTop !== top) scroller.scrollTop = top;
      const target = control?.();
      const active = document.activeElement;
      if (!target || target === active) return;
      const lost = !active || active === document.body;
      if (lost || !acted && !active.closest(DIALOGS)) target.focus({ preventScroll: true });
    };
  }

  // client/src/features/arr-progress/ids.ts
  var LIBRARY_ID = /^[0-9a-f]{32}$/;
  function norm(id) {
    return typeof id === "string" ? id.replace(/-/g, "").toLowerCase() : "";
  }
  function libraryId(id) {
    const normalised = norm(id);
    return LIBRARY_ID.test(normalised) ? normalised : null;
  }

  // client/src/features/arr-progress/address.ts
  function addressParams() {
    return new URLSearchParams((window.location.hash || "").split("?")[1] ?? "");
  }
  function addressItem() {
    return /details/i.test(window.location.hash || "") ? libraryId(addressParams().get("id")) : null;
  }
  function replaceAddressItem(id, serverId) {
    const params = addressParams();
    params.set("id", id);
    if (!params.get("serverId") && serverId) params.set("serverId", serverId);
    const route = (window.location.hash || "").split("?")[0] || "#/details";
    window.location.replace(`${route}?${params.toString()}`);
  }

  // client/src/features/arr-progress/arrival-busy.ts
  var QUIET = 350;
  var NOT_TYPING = /* @__PURE__ */ new Set(["button", "checkbox", "radio", "submit", "reset", "range", "color", "file", "image", "hidden"]);
  function isVisible(element) {
    if (!element.isConnected || element.closest('.hide, [hidden], [aria-hidden="true"]')) return false;
    const { display, visibility } = window.getComputedStyle(element);
    if (display === "none" || visibility === "hidden") return false;
    return document.body.getClientRects().length === 0 || element.getClientRects().length > 0;
  }
  var anyVisible = (selector) => [...document.querySelectorAll(selector)].some(isVisible);
  function isTyping() {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || active === document.body) return false;
    return active.isContentEditable || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement || active instanceof HTMLInputElement && !NOT_TYPING.has(active.type.toLowerCase());
  }
  function isPlaying() {
    const bar = document.querySelector(".nowPlayingBar");
    return bar !== null && !bar.classList.contains("nowPlayingBar-hidden") && isVisible(bar) || anyVisible(".videoPlayerContainer, #videoOsdPage");
  }
  function createBusyWatch() {
    const pressed = /* @__PURE__ */ new Set();
    let touching = false;
    let quietUntil = 0;
    let listening = null;
    const quiet = () => {
      quietUntil = Date.now() + QUIET;
    };
    function released(what) {
      pressed.delete(what);
      quiet();
    }
    function touchEnded(event) {
      touching = (event.touches?.length ?? 0) > 0;
      quiet();
    }
    function forget() {
      pressed.clear();
      touching = false;
    }
    return {
      start() {
        if (listening) return;
        listening = new AbortController();
        const options = { capture: true, passive: true, signal: listening.signal };
        window.addEventListener("pointerdown", (event) => {
          pressed.add(event.pointerId);
        }, options);
        window.addEventListener("pointerup", (event) => released(event.pointerId), options);
        window.addEventListener("pointercancel", (event) => released(event.pointerId), options);
        window.addEventListener("touchstart", () => {
          touching = true;
        }, options);
        window.addEventListener("touchend", touchEnded, options);
        window.addEventListener("touchcancel", touchEnded, options);
        window.addEventListener("mousedown", () => {
          pressed.add("mouse");
        }, options);
        window.addEventListener("mouseup", () => released("mouse"), options);
        window.addEventListener("scroll", quiet, options);
        window.addEventListener("wheel", quiet, options);
        window.addEventListener("blur", (event) => {
          if (event.target !== window) return;
          forget();
          quiet();
        }, options);
      },
      stop() {
        listening?.abort();
        listening = null;
        forget();
        quietUntil = 0;
      },
      busy() {
        if (pressed.size > 0 || touching || Date.now() < quietUntil) return "interaction";
        if (isTyping()) return "typing";
        if (anyVisible(DIALOGS)) return "dialog";
        return isPlaying() ? "playing" : null;
      }
    };
  }

  // client/src/features/arr-progress/arrival-library.ts
  var FIELDS = ["ItemsAdded", "ItemsUpdated", "ItemsRemoved", "FoldersAddedTo", "FoldersRemovedFrom"];
  function readChange(data) {
    if (typeof data !== "object" || data === null) return null;
    const fields = data;
    const listed = (field) => {
      const ids = fields[field];
      return Array.isArray(ids) ? ids.map(norm).filter((id) => id !== "") : [];
    };
    const removed = new Set(listed("ItemsRemoved"));
    return { ids: new Set(FIELDS.flatMap(listed)), removedFrom: new Set(listed("FoldersRemovedFrom").filter((id) => !removed.has(id))) };
  }
  function createLibraryWatch(client, changed) {
    let subscription = null;
    function end() {
      const ending = subscription;
      subscription = null;
      if (typeof ending?.off !== "function") return;
      try {
        ending.off();
      } catch {
      }
    }
    return {
      end,
      start() {
        const now = client();
        if (!now?.subscribe || subscription?.client === now) return;
        end();
        let off = null;
        try {
          off = now.subscribe(["LibraryChanged"], (message) => {
            const change = readChange(message?.Data);
            if (change) changed(change);
          });
        } catch (error) {
          console.warn("🪼 Jellyfin Enhanced [arr progress]: no library messages; rev alone is followed:", error);
        }
        subscription = { client: now, off };
      }
    };
  }

  // client/src/features/arr-progress/arrival-memory.ts
  var KEPT = 50;
  function setRecent(map, key, value) {
    map.delete(key);
    map.set(key, value);
    const oldest = map.size > KEPT ? map.keys().next().value : void 0;
    if (oldest !== void 0) map.delete(oldest);
  }
  function createArrivalMemory() {
    const keys = /* @__PURE__ */ new Map();
    let drawn = /* @__PURE__ */ new WeakMap();
    const removals = /* @__PURE__ */ new Map();
    let removalCount = 0;
    return {
      keyOf: (id) => keys.get(id) ?? null,
      rememberKey({ id, key, parent }) {
        if (key) setRecent(keys, id, { key, parent });
      },
      noteRemoval(folder) {
        setRecent(removals, folder, ++removalCount);
      },
      /** Records what a page is drawn with now, with the last removal from its item it shows. */
      drew({ view, id, base, reloadedAt }) {
        drawn.set(view, { id, base, reloadedAt, removed: removals.get(id) ?? 0 });
      },
      /** What a view was drawn with before for the same item, and whether a row of it was removed since. */
      lastDrawn(view, id) {
        const last = drawn.get(view);
        return last?.id === id ? { base: last.base, reloadedAt: last.reloadedAt, removedSince: (removals.get(id) ?? 0) > last.removed } : null;
      },
      clear() {
        keys.clear();
        removals.clear();
        drawn = /* @__PURE__ */ new WeakMap();
      }
    };
  }

  // client/src/features/arr-progress/arrival-picker.ts
  var pickerOf = (page) => page.view.querySelector("select.selectSource");
  function notePicker(page) {
    if (pickerOf(page)) page.pickerSeen = true;
  }
  function sourceIds(item) {
    const sources = typeof item === "object" && item !== null && "MediaSources" in item ? item.MediaSources : null;
    if (!Array.isArray(sources)) return null;
    const ids = sources.map((source) => norm(source?.Id)).filter((id) => id !== "").sort();
    return ids.length ? ids : null;
  }
  function pickerShows(page, base) {
    if (base.versions === null || base.versions <= 1) return null;
    const picker = pickerOf(page);
    if (!picker) return page.pickerSeen || (page.base?.versions ?? 0) > 1 ? false : null;
    if (!picker.options.length && picker.closest(".trackSelections.hide")) return null;
    page.pickerSeen = true;
    if (picker.options.length < base.versions) return false;
    const drawn = page.base?.set ?? null;
    if (base.set === null || drawn === null || base.set === drawn) return true;
    const listed = [...picker.options].map((option) => norm(option.value)).sort();
    return page.truth !== null && page.truth.at >= base.at && listed.join("|") === page.truth.ids.join("|");
  }

  // client/src/features/arr-progress/arrival-signature.ts
  var isList = (kind) => kind === "season" || kind === "series";
  function signatureOf(read) {
    const at = Date.now();
    if (isList(read.kind)) return { ready: false, count: read.readyEpisodes, versions: null, set: null, at };
    const versions = read.ready ? read.versions : null;
    return { ready: read.ready, count: null, versions, set: versions === null ? null : read.fp, at };
  }
  var exceeds = (now, before) => now !== null && before !== null && now > before;
  var otherSet = (now, before) => now.versions !== null && now.versions === before.versions && now.set !== null && before.set !== null && now.set !== before.set;
  var hasMore = (now, before) => now.ready && !before.ready || exceeds(now.count, before.count) || exceeds(now.versions, before.versions);
  var differs = (now, before) => hasMore(now, before) || otherSet(now, before);
  var isSame = (a, b) => a.ready === b.ready && a.count === b.count && a.versions === b.versions && !otherSet(a, b);
  var larger = (a, b) => a === null ? b : b === null ? a : Math.max(a, b);
  function highest(a, b) {
    const { set, at } = (b.versions ?? -1) >= (a.versions ?? -1) ? b : a;
    return { ready: a.ready || b.ready, count: larger(a.count, b.count), versions: larger(a.versions, b.versions), set, at };
  }

  // client/src/features/arr-progress/arrival-versions.ts
  function createVersions({ tries, plan, drew }) {
    function commit(page, base) {
      page.base = base;
      page.failures = null;
      page.abandoned = null;
      drew(page);
    }
    function startOver(page, now) {
      commit(page, now);
      page.drawing = null;
      page.refreshed = false;
      if (page.pending?.kind === "reload") page.pending = null;
    }
    return {
      /** The page's newest read: a change waiting for its redraw (or given up on) follows it. */
      track(page, now) {
        page.latest = now;
        const { base } = page;
        if (!base) return;
        if (now.versions === 1 && (base.versions ?? 0) > 1) {
          startOver(page, now);
          return;
        }
        if (!page.refreshed) return;
        if (page.abandoned && !isSame(now, page.abandoned)) {
          page.abandoned = null;
          page.failures = null;
        }
        if (page.abandoned && differs(now, base) && pickerShows(page, now) === true) commit(page, now);
        const { pending } = page;
        if (pending?.kind !== "reload" || !page.base) return;
        if (!differs(now, page.base)) page.pending = null;
        else if (!hasMore(now, pending.base)) pending.base = now;
      },
      /** Whether a change planned after a redraw already shows; it then counts as drawn. */
      alreadyShown(page, base) {
        if (!page.refreshed || !page.base || !differs(base, page.base) || pickerShows(page, base) !== true) return false;
        commit(page, base);
        return true;
      },
      /** After a redraw settles: drawn if Jellyfin's picker reflects it, otherwise planned again. */
      settled(page, base) {
        page.drawing = null;
        const latest = page.latest ?? base;
        const target = hasMore(base, latest) ? latest : base;
        if (pickerShows(page, target) !== false) {
          commit(page, target);
          return;
        }
        const failed = page.failures && isSame(target, page.failures.base) ? page.failures.tries + 1 : 1;
        page.failures = { base: target, tries: failed };
        if (failed >= tries()) page.abandoned = target;
        else if (page.base && differs(latest, page.base)) plan(page, latest);
      }
    };
  }

  // client/src/features/arr-progress/arrival.ts
  var showsMissing = (view) => [...view.querySelectorAll(".detailPagePrimaryContainer .missingIndicator, .itemMiscInfo-primary .missingIndicator")].some(isVisible);
  function createArrival({ JE: JE2, ctx: ctx2, client }, core) {
    const timing = {
      probe: 1200,
      recheck: 1e3,
      settle: 1500,
      gap: 15e3,
      redrawTries: 3,
      batch: 6e3,
      batchMax: 3e4,
      lost: [1500, 4e3, 1e4, 3e4]
    };
    const memory = createArrivalMemory();
    const viewer = createBusyWatch();
    const library = createLibraryWatch(client, onLibrary);
    const versions = createVersions({ tries: () => timing.redrawTries, plan: planRedraw, drew: memory.drew });
    let current = null;
    const readAgain = () => {
      void ctx2.own.arrProgressDetails?.update(true);
    };
    const isAddressed = (page) => addressItem() === page.id && page.epoch === JE2.session?.getEpoch();
    const isShown = (page) => page.view.isConnected && !page.view.classList.contains("hide") && isAddressed(page);
    function drop() {
      const page = current;
      if (!page) return;
      current = null;
      for (const timer of [page.timer, page.probeTimer, page.lostTimer, page.settleTimer]) clearTimeout(timer);
      page.lifetime.abort();
      viewer.stop();
    }
    function follow(view, id) {
      if (current?.view === view && current.id === id) return current;
      drop();
      const known = memory.keyOf(id);
      const last = memory.lastDrawn(view, id);
      const page = {
        view,
        id,
        key: known?.key ?? null,
        parent: known?.parent ?? null,
        kind: null,
        base: last?.base ?? null,
        drawing: null,
        pending: null,
        timer: void 0,
        probeTimer: void 0,
        lostTimer: void 0,
        settleTimer: void 0,
        lostTries: 0,
        libraryDue: false,
        checking: false,
        reloadedAt: last?.reloadedAt ?? 0,
        tried: /* @__PURE__ */ new Set(),
        parents: /* @__PURE__ */ new Set([id]),
        refreshed: false,
        truth: null,
        failures: null,
        abandoned: null,
        latest: null,
        pickerSeen: false,
        refreshing: false,
        epoch: JE2.session?.getEpoch(),
        removedSince: last?.removedSince ?? false,
        lifetime: new AbortController()
      };
      current = page;
      viewer.start();
      view.addEventListener("viewbeforehide", () => {
        if (current === page && !page.refreshing) drop();
      }, { signal: page.lifetime.signal });
      library.start();
      void learnParents(page);
      return page;
    }
    async function learnParents(page) {
      try {
        const item = await JE2.helpers?.getItemCached?.(page.id);
        for (const id of [item?.SeriesId, item?.SeasonId, item?.ParentId].map(norm)) if (id) page.parents.add(id);
      } catch {
      }
    }
    function schedule(page, wait) {
      clearTimeout(page.timer);
      page.timer = setTimeout(() => {
        page.timer = void 0;
        run(page);
      }, Math.max(0, wait));
    }
    function planMove(page, target) {
      if (page.tried.has(target) || page.pending?.kind === "replace" && page.pending.target === target) return;
      page.pending = { kind: "replace", target };
      schedule(page, 0);
    }
    function planRedraw(page, base, rowRemoved = false) {
      if (current !== page || page.abandoned && isSame(base, page.abandoned)) return;
      const list = isList(page.kind);
      if (list && page.refreshed) {
        page.base = page.base ? highest(page.base, base) : base;
        return;
      }
      const waiting = page.pending;
      if (waiting?.kind === "replace") return;
      const now = Date.now();
      const next = { kind: "reload", base: waiting && list ? highest(waiting.base, base) : base, since: waiting?.since ?? now };
      page.pending = next;
      if (!list && !page.refreshed) {
        schedule(page, 0);
        return;
      }
      const unchanged = waiting !== null && !rowRemoved && !differs(next.base, waiting.base);
      if (unchanged && (page.timer !== void 0 || page.checking)) return;
      schedule(page, Math.min(timing.batch, next.since + timing.batchMax - now));
    }
    function run(page) {
      const { pending } = page;
      if (current !== page || !pending) return;
      if (!isAddressed(page)) {
        drop();
        return;
      }
      if (page.checking || !isShown(page) || viewer.busy()) {
        schedule(page, timing.recheck);
        return;
      }
      if (pending.kind === "replace") {
        void move(page, pending.target);
        return;
      }
      const wait = page.reloadedAt ? page.reloadedAt + timing.gap - Date.now() : 0;
      if (wait > 0) {
        schedule(page, wait);
        return;
      }
      page.pending = null;
      if (isList(page.kind) || !versions.alreadyShown(page, pending.base)) redraw(page, pending.base);
    }
    async function canOpen(target) {
      const api = client();
      const userId = api?.getCurrentUserId?.();
      if (!userId || !api?.getItem) return false;
      try {
        const item = await api.getItem(userId, target);
        return norm(item?.Id) === target;
      } catch {
        return false;
      }
    }
    async function move(page, target) {
      const action = page.pending;
      page.checking = true;
      const allowed = await canOpen(target);
      page.checking = false;
      if (current !== page) return;
      if (!isAddressed(page)) {
        drop();
        return;
      }
      if (page.pending !== action) return;
      if (!allowed) {
        page.pending = null;
        return;
      }
      if (!isShown(page) || viewer.busy()) {
        schedule(page, timing.recheck);
        return;
      }
      page.tried.add(target);
      drop();
      replaceAddressItem(target, client()?.serverId?.());
    }
    async function refreshItem(page) {
      const at = Date.now();
      try {
        const ids = sourceIds(await JE2.helpers?.getItemCached?.(page.id, { forceRefresh: true }));
        if (ids && (!page.truth || page.truth.at <= at)) page.truth = { ids, at };
      } catch {
      }
    }
    function showAgain(page) {
      const detail = { type: page.view.getAttribute("data-type"), isRestored: false, params: Object.fromEntries(addressParams()) };
      page.refreshing = true;
      try {
        for (const type of ["viewbeforehide", "viewshow"]) page.view.dispatchEvent(new CustomEvent(type, { detail }));
      } finally {
        page.refreshing = false;
      }
    }
    function redraw(page, base) {
      const list = isList(page.kind);
      page.refreshed = true;
      page.reloadedAt = Date.now();
      if (list) {
        page.base = base;
        memory.drew(page);
      } else {
        page.drawing = base;
        notePicker(page);
      }
      const watching = new AbortController();
      page.lifetime.signal.addEventListener("abort", () => watching.abort(), { once: true });
      const putBack = keepPlace(page.view, watching.signal);
      void refreshItem(page);
      showAgain(page);
      page.settleTimer = setTimeout(() => {
        page.settleTimer = void 0;
        watching.abort();
        if (current !== page) return;
        if (!isShown(page)) {
          page.drawing = null;
          return;
        }
        putBack();
        if (!list) versions.settled(page, base);
        ctx2.own.arrProgressDetails?.repaint();
        JE2.core?.navigation?.replayViewShow?.(page.view);
      }, timing.settle);
    }
    function onLibrary({ ids, removedFrom }) {
      if (!core.arrivalOn()) return;
      for (const folder of removedFrom) memory.noteRemoval(folder);
      const page = current;
      if (!page) return;
      if (removedFrom.has(page.id) && page.base && isList(page.kind)) planRedraw(page, page.base, true);
      if (page.probeTimer !== void 0 || ![...page.parents].some((id) => ids.has(id))) return;
      page.probeTimer = setTimeout(() => {
        page.probeTimer = void 0;
        if (current !== page) return;
        page.libraryDue = true;
        readAgain();
      }, timing.probe);
    }
    function learn(page, read) {
      page.kind = read.kind ?? page.kind;
      page.key = read.key ?? page.key;
      const parent = norm(read.parentId);
      if (parent) {
        page.parent = parent;
        page.parents.add(parent);
      }
      memory.rememberKey(page);
    }
    function seen(view, id, read) {
      if (!core.arrivalOn()) return;
      const page = follow(view, id);
      page.libraryDue = false;
      learn(page, read);
      const now = signatureOf(read);
      const list = isList(page.kind);
      if (!list) notePicker(page);
      if (!page.base) {
        page.base = now;
        memory.drew(page);
        if (now.ready && page.kind === "episode" && showsMissing(view)) planRedraw(page, now);
        return;
      }
      if (!list) versions.track(page, now);
      if (page.removedSince && list) planRedraw(page, page.base, true);
      page.removedSince = false;
      const expected = page.drawing ? highest(page.base, page.drawing) : page.base;
      if (differs(now, expected)) planRedraw(page, now);
    }
    async function vanished(view, id) {
      if (!core.arrivalOn()) return false;
      const followed = current?.view === view && current.id === id;
      if (!followed && !memory.keyOf(id)) return false;
      const page = follow(view, id);
      if (!page.key) return false;
      const announced = page.libraryDue;
      page.libraryDue = false;
      if (page.lostTries > timing.lost.length && !announced) return false;
      const answer = await core.fetchArrival(page.id, page.parent, page.key);
      if (current !== page || answer.outcome === "disabled" || answer.outcome === "aborted") return false;
      const target = answer.outcome === "ok" ? libraryId(answer.data.openItemId) : null;
      if (target && target !== page.id) {
        planMove(page, target);
        return true;
      }
      return page.lostTimer !== void 0 || lookAgain(page);
    }
    function lookAgain(page) {
      const pause = timing.lost[page.lostTries];
      page.lostTries = pause === void 0 ? timing.lost.length + 1 : page.lostTries + 1;
      if (pause === void 0) return false;
      page.lostTimer = setTimeout(() => {
        page.lostTimer = void 0;
        if (current === page) readAgain();
      }, pause);
      return true;
    }
    return {
      arrival: { timing, seen, vanished, busy: viewer.busy, drop, state: () => current },
      navigated() {
        if (current && !isShown(current)) drop();
      },
      reset() {
        drop();
        library.end();
        memory.clear();
      }
    };
  }

  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }

  // client/src/features/arr-progress/host.ts
  function arrProgressHost() {
    const host = window;
    const JE2 = host.JellyfinEnhanced;
    if (!JE2) throw new Error("arr-progress loaded before Jellyfin Enhanced");
    const ctx2 = featureContext("arr-progress", JE2, {
      facades: ["arrProgress", "initializeArrProgress", "initializeArrProgressCards", "initializeArrProgressDetails"],
      internalSlots: ["arrProgressStyles", "arrProgressCards", "arrProgressDetails", "arrProgressArrival"],
      internalsObject: () => JE2.internals || (JE2.internals = {})
    });
    return { JE: JE2, ctx: ctx2, client: () => host.ApiClient };
  }
  function arrProgressCore(ctx2) {
    const core = ctx2.own.arrProgress;
    if (!core) throw new Error("arr-progress: progress-core.js must load before the surfaces");
    return core;
  }

  // client/src/features/arr-progress/arrival-entry.ts
  var dependencies = arrProgressHost();
  var { JE, ctx } = dependencies;
  var surface = createArrival(dependencies, arrProgressCore(ctx));
  var stopFollowing = JE.core?.navigation?.onNavigate(surface.navigated);
  if (stopFollowing) JE.core?.lifecycle?.register("arr-progress-arrival").track(stopFollowing);
  JE.session?.onUserChange("arr-progress-arrival", surface.reset);
  ctx.own.arrProgressArrival = surface.arrival;
})();
})();
//# sourceMappingURL=arrival.js.map
