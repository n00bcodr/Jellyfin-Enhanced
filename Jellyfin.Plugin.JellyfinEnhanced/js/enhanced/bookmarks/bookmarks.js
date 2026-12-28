(() => {
"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };

  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }
  function publishSharedModules(modules) {
    const JE = window.JellyfinEnhanced;
    if (!JE) return;
    const core = JE.core ?? (JE.core = {});
    let registry = core.sharedModules;
    if (!registry) {
      registry = /* @__PURE__ */ Object.create(null);
      Object.defineProperty(core, "sharedModules", { value: registry, configurable: true, writable: true, enumerable: false });
    }
    for (const [id, namespace] of Object.entries(modules)) registry[id] ?? (registry[id] = namespace);
  }

  // client/src/features/bookmarks/lifetime.ts
  var lifetime_exports = {};
  __export(lifetime_exports, {
    createLifetime: () => createLifetime
  });

  // client/src/features/bookmarks/host.ts
  var host_exports = {};
  __export(host_exports, {
    bookmarkOperation: () => bookmarkOperation,
    bookmarksHost: () => bookmarksHost,
    findBridge: () => findBridge,
    inTime: () => inTime,
    lease: () => lease,
    loadBookmarks: () => loadBookmarks,
    persistBookmarks: () => persistBookmarks,
    readItem: () => readItem,
    readItems: () => readItems,
    readSessions: () => readSessions
  });

  // client/src/core/bookmark-document.ts
  var isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
  var BOOKMARK_FIELDS = ["itemId", "tmdbId", "tvdbId", "mediaType", "name", "timestamp", "label", "createdAt", "updatedAt", "syncedFrom", "seasonNumber", "episodeNumber", "progress"];
  function decodeBookmarkDocument(text) {
    const document2 = JSON.parse(text);
    const fields = isObject(document2) ? document2 : {};
    const records = Object.entries(fields).find(([key]) => key.toLowerCase() === "bookmarks")?.[1] ?? {};
    if (!isObject(records)) throw new Error("Invalid bookmarks");
    return {
      ...fields,
      bookmarks: Object.fromEntries(Object.entries(records).map(([id, record2]) => [id, isObject(record2) ? Object.fromEntries(Object.entries(record2).map(([key, value]) => [
        BOOKMARK_FIELDS.find((f) => f.toLowerCase() === key.toLowerCase() && (key.slice(1) === f.slice(1) || !(f in record2 || f.charAt(0).toUpperCase() + f.slice(1) in record2))) ?? key,
        value
      ])) : record2]))
    };
  }

  // client/src/features/bookmarks/host.ts
  function bookmarksHost() {
    const host2 = window;
    const JE = host2.JellyfinEnhanced;
    if (!JE) throw new Error("Bookmarks loaded before Jellyfin Enhanced");
    const ctx2 = featureContext("bookmarks", JE, {
      facades: ["bookmarks", "initializeBookmarks", "cleanupBookmarks"],
      internalSlots: ["bookmarksLibrary", "bookmarkLifetimes"],
      internalsObject: () => JE.internals ?? (JE.internals = {})
    });
    const getApi2 = () => {
      const api = host2.ApiClient || host2.ConnectionManager?.currentApiClient();
      if (!api) throw new Error("API client not available");
      return api;
    };
    return { ctx: ctx2, host: host2, getApi: getApi2 };
  }
  function findBridge(host2) {
    if (host2.JE) return host2.JE;
    if (host2.JellyfinEnhanced) return host2.JellyfinEnhanced;
    for (const frame of [window.parent, window.top]) {
      try {
        const parent = frame;
        const candidate = parent?.JE || parent?.JellyfinEnhanced;
        if (candidate) return candidate;
      } catch {
      }
    }
    return null;
  }
  function record(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function readItem(value) {
    if (!record(value) || typeof value.Id !== "string") throw new Error("Invalid item response");
    const text = (key) => typeof value[key] === "string" ? value[key] : void 0;
    const number = (key) => typeof value[key] === "number" && Number.isFinite(value[key]) ? value[key] : void 0;
    const providers = record(value.ProviderIds) ? value.ProviderIds : {};
    const tags = record(value.ImageTags) ? value.ImageTags : {};
    const user = record(value.UserData) ? value.UserData : {};
    return {
      Id: value.Id,
      Name: text("Name"),
      Type: text("Type"),
      LocationType: text("LocationType"),
      SeriesId: text("SeriesId"),
      SeriesName: text("SeriesName"),
      ProductionYear: number("ProductionYear"),
      ParentIndexNumber: number("ParentIndexNumber"),
      IndexNumber: number("IndexNumber"),
      ProviderIds: { Tmdb: typeof providers.Tmdb === "string" ? providers.Tmdb : void 0, Tvdb: typeof providers.Tvdb === "string" ? providers.Tvdb : void 0 },
      ImageTags: { Primary: typeof tags.Primary === "string" ? tags.Primary : void 0 },
      UserData: { Key: typeof user.Key === "string" ? user.Key : void 0 }
    };
  }
  function readItems(value) {
    if (typeof value === "string") return readItems(JSON.parse(value));
    if (!record(value) || !Array.isArray(value.Items)) throw new Error("Invalid items response");
    return value.Items.map(readItem);
  }
  function readSessions(value) {
    if (!Array.isArray(value)) throw new Error("Invalid sessions response");
    return value.flatMap((entry) => record(entry) && typeof entry.Id === "string" && typeof entry.DeviceId === "string" ? [{ Id: entry.Id, DeviceId: entry.DeviceId }] : []);
  }
  function lease(JE) {
    const owner = JE.userConfig, epoch = JE.session?.getEpoch();
    return () => JE.userConfig === owner && (epoch === void 0 || JE.session?.isCurrent(epoch) === true);
  }
  function jsonValue(value) {
    if (value === null || typeof value === "string" || typeof value === "boolean") return value;
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (Array.isArray(value)) return value.map(jsonValue);
    if (record(value)) return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== void 0).map(([k, v]) => [k, jsonValue(v)]));
    throw new Error("Invalid bookmark edit value");
  }
  function bookmarkOperation(Kind, Id, fields, ExpectedItemId) {
    return { Kind, Id: Id ?? null, SourceId: null, ExpectedItemId: ExpectedItemId ?? null, Offset: null, Fields: fields ? jsonValue(fields) : null };
  }
  function isTexts(value, ...fields) {
    return record(value) && Object.keys(value).length === fields.length && fields.every((field) => typeof value[field] === "string");
  }
  var isReceipt = (value) => isTexts(value, "Revision");
  var isDocument = (value) => isTexts(value, "Document", "Revision");
  var ANSWER_MS = 15e3;
  async function inTime(request) {
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(Object.assign(new Error("No answer from Jellyfin"), { name: "TimeoutError" }));
      }, ANSWER_MS);
    });
    try {
      return await Promise.race([request, late]);
    } finally {
      clearTimeout(timer);
    }
  }
  function persistBookmarks(JE, getApi2, owner, change) {
    const save = persist(JE, getApi2, owner, change);
    return JE.live?.wrote(save) ?? save;
  }
  async function persist(JE, getApi2, owner, change) {
    const api = getApi2(), userId = api.getCurrentUserId(), token = api.accessToken?.(), baseUrl = api.getUrl("/"), current = lease(JE);
    const same = () => current() && getApi2() === api && api.getCurrentUserId() === userId && api.accessToken?.() === token && api.getUrl("/") === baseUrl;
    let problem = owner.bookmarkRevision ? void 0 : "bookmark_not_loaded_retry";
    try {
      if (!current() || JE.userConfig !== owner || !userId) throw new Error("Bookmark owner changed before saving");
      const binding = owner.bookmarkBinding;
      if (binding && (binding.client !== api || binding.userId !== userId || binding.token !== token || binding.baseUrl !== baseUrl)) throw new Error("Bookmark identity changed before saving");
      const url = api.getUrl(`/JellyfinEnhanced/user-settings/${userId}/bookmark-document`);
      const has = (revision) => {
        owner.bookmarkRevision = revision;
        owner.bookmarkBinding ?? (owner.bookmarkBinding = { client: api, userId, token, baseUrl });
      };
      const save = async (Revision) => {
        const Operations = change.operations();
        if (!Operations.length) return;
        let response;
        try {
          response = await inTime(api.ajax({ type: "POST", url, contentType: "application/json", dataType: "json", data: JSON.stringify({ Revision, Operations }) }));
        } catch (error) {
          if (!record(error) || error.name !== "TimeoutError") throw error;
          if (change.arrived(await readStored())) return;
          throw error;
        }
        if (!isReceipt(response) || !response.Revision) throw new Error("Invalid bookmark save receipt");
        has(response.Revision);
      };
      const readStored = async () => {
        const { document: document2, revision } = await storedBookmarks(api, userId);
        if (!same()) throw new Error("Bookmark owner changed before saving");
        has(revision);
        return document2;
      };
      const saveOnStored = async () => {
        change.stored(await readStored());
        await save(owner.bookmarkRevision ?? "");
      };
      try {
        await (owner.bookmarkRevision ? save(owner.bookmarkRevision) : saveOnStored());
      } catch (error) {
        const conflicted = record(error) && (error.status === 409 || error.statusCode === 409);
        if (conflicted) problem = "bookmark_changed_elsewhere";
        if (!conflicted || !same()) throw error;
        await saveOnStored();
      }
    } catch (error) {
      if (record(error) && error.status === 413) problem = "save_too_large";
      change.explain({ ...problem ? { problem } : {}, sameUser: same() });
      throw error;
    }
  }
  async function storedBookmarks(api, userId) {
    const stored = await inTime(api.ajax({ type: "GET", url: api.getUrl(`/JellyfinEnhanced/user-settings/${userId}/bookmark-document?_=${Date.now()}`), dataType: "json" }));
    if (!isDocument(stored)) throw new Error("Invalid bookmark document");
    return { document: decodeBookmarkDocument(stored.Document), revision: stored.Revision };
  }
  async function loadBookmarks(JE, getApi2) {
    const api = getApi2(), userId = api.getCurrentUserId(), token = api.accessToken?.(), baseUrl = api.getUrl("/"), owner = JE.userConfig, current = lease(JE);
    if (!userId) return false;
    try {
      const { document: document2, revision } = await storedBookmarks(api, userId);
      if (current() && !owner.bookmarkRevision) Object.assign(owner, { bookmark: document2, bookmarkRevision: revision, bookmarkBinding: { client: api, userId, token, baseUrl } });
    } catch (error) {
      console.warn("🪼 Jellyfin Enhanced: The bookmarks could not be loaded:", error);
    }
    return current() && !!owner.bookmarkRevision;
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

  // client/src/core/ui/tv-back.ts
  function isTvBackKey(event) {
    const key = "key" in event ? event.key : void 0;
    const code = "keyCode" in event ? event.keyCode : void 0;
    return code !== 229 && (key === "Escape" || key === "BrowserBack" || key === "GoBack" || code === 27 || code === 10009 || code === 461);
  }

  // client/src/features/shared/modal-focus.ts
  var CONTROLS = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]';
  var OPEN = "[data-je-window]";
  function controlsOf(root) {
    const laidOut = document.body.getClientRects().length > 0;
    return [...root.querySelectorAll(CONTROLS)].filter((control) => control.tabIndex >= 0 && (!laidOut || control.getClientRects().length > 0));
  }
  function focusWindow(JE, dialog) {
    const active = document.activeElement, first = JE.core?.ui?.isTvLayout?.() ? controlsOf(dialog)[0] : void 0;
    if (active !== dialog && dialog.contains(active) || active === dialog && !first) return;
    pressOnce();
    (first ?? dialog).focus({ preventScroll: true });
  }
  function holdFocus(JE, dialog, close, opener) {
    const before = document.activeElement, ui = JE.core?.ui, address = window.location.href;
    const heading = dialog.querySelector("h1, h2, h3");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("data-je-window", "");
    dialog.setAttribute("data-je-own-keys", "");
    if (heading && !dialog.hasAttribute("aria-label")) {
      heading.id || (heading.id = `je-window-title-${Math.random().toString(36).slice(2)}`);
      dialog.setAttribute("aria-labelledby", heading.id);
    }
    dialog.classList.add("focuscontainer");
    dialog.tabIndex = -1;
    dialog.style.outline = "none";
    const onKey2 = (event) => {
      if ([...document.querySelectorAll(OPEN)].pop() !== dialog) return;
      if (isTvBackKey(event)) {
        if (document.activeElement?.matches('[role="combobox"][aria-expanded="true"]')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
        ui?.swallowTvBack?.();
        return;
      }
      if (event.key !== "Tab") return;
      const controls = controlsOf(dialog), first = controls[0] ?? dialog, last = controls[controls.length - 1] ?? dialog;
      const active = document.activeElement, outside = !dialog.contains(active);
      const target = event.shiftKey ? active === first || active === dialog || outside ? last : null : active === last || outside ? first : null;
      if (!target) return;
      event.preventDefault();
      target.focus();
    };
    const onLeave = () => {
      if (window.location.href !== address) close();
    };
    document.addEventListener("keydown", onKey2, true);
    window.addEventListener("popstate", onLeave);
    const leaveStep = ui?.windowStep?.(dialog, close);
    focusWindow(JE, dialog);
    return (goesOn) => {
      document.removeEventListener("keydown", onKey2, true);
      window.removeEventListener("popstate", onLeave);
      leaveStep?.(goesOn);
      dialog.removeAttribute("data-je-window");
      const active = document.activeElement;
      if (active && active !== document.body && !dialog.contains(active)) return;
      const back = before instanceof HTMLElement && before !== document.body && before.isConnected ? before : opener?.();
      if (!back) return;
      pressOnce();
      back.focus({ preventScroll: true });
    };
  }

  // client/src/features/bookmarks/lifetime.ts
  function createLifetime(ctx2, name) {
    const JE = ctx2.core, own = ctx2.own;
    own.bookmarkLifetimes ?? (own.bookmarkLifetimes = {});
    own.bookmarkLifetimes[name]?.dispose();
    const cleanup = /* @__PURE__ */ new Set();
    const dialogs = /* @__PURE__ */ new Set();
    let disposed = false;
    let generation = 0;
    const keep = (value) => {
      if (typeof value === "function") cleanup.add(() => value());
      else if (typeof value === "object" && value !== null && "unsubscribe" in value && typeof value.unsubscribe === "function") {
        const unsubscribe = value.unsubscribe.bind(value);
        cleanup.add(() => unsubscribe());
      }
    };
    const keepTeardown = (value) => {
      if (typeof value === "object" && value !== null && "teardown" in value && typeof value.teardown === "function") {
        const teardown = value.teardown.bind(value);
        cleanup.add(() => teardown());
      } else keep(value);
    };
    const listen = (target, event, callback, capture = false) => {
      target.addEventListener(event, callback, capture);
      cleanup.add(() => target.removeEventListener(event, callback, capture));
    };
    const interval = (callback, delay) => {
      const id = window.setInterval(() => {
        if (!disposed) callback();
      }, delay);
      cleanup.add(() => window.clearInterval(id));
      return id;
    };
    const modal = (element, closed) => {
      const close = () => {
        if (!dialogs.delete(close)) return;
        element.remove();
        cleanup.delete(close);
        document.removeEventListener("viewshow", close);
        releaseFocus();
        closed?.();
      };
      cleanup.add(close);
      dialogs.add(close);
      document.addEventListener("viewshow", close);
      const releaseFocus = holdFocus(JE, element, close);
      element.addEventListener("click", (event) => {
        if (event.target === element && event.detail < 2) close();
      });
      (element.querySelector("input") || element.querySelector("button") || element).focus();
      return close;
    };
    const cancelPending = () => {
      generation++;
      for (const close of dialogs) close();
    };
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      cancelPending();
      for (const release of cleanup) release();
      cleanup.clear();
    };
    const result = { dispose, cancelPending, keep: keepTeardown, listen, interval, modal, current: () => {
      const current = lease(JE), version = generation;
      return () => !disposed && generation === version && current();
    } };
    own.bookmarkLifetimes[name] = result;
    keep(JE.session?.onUserChange("bookmarks-" + name, () => {
      for (const close of dialogs) close();
      document.querySelectorAll(".je-bm-player-modal-overlay, .je-bm-library-modal-overlay, .je-bookmark-marker").forEach((el) => el.remove());
      document.querySelectorAll(".sections.bookmarks").forEach((el) => el.replaceChildren());
    }));
    listen(window, "pagehide", (event) => {
      if (event.target === window && !event.persisted) dispose();
    });
    return result;
  }

  // client/generated-shared/publish/js/enhanced/bookmarks/bookmarks.js.ts
  publishSharedModules({ "features/bookmarks/lifetime": lifetime_exports, "features/bookmarks/host": host_exports });

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE, feature) {
    let started = false;
    return JE.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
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

  // client/src/features/bookmarks/operations.ts
  function moved(record2, offset) {
    return { ...record2, timestamp: Math.max(0, Number(record2.timestamp) + offset) };
  }
  function fieldsOf(op) {
    return typeof op.Fields === "object" && op.Fields !== null && !Array.isArray(op.Fields) ? op.Fields : {};
  }
  function applyBookmarkOperations(stored, operations) {
    let records = { ...stored };
    const now = (/* @__PURE__ */ new Date()).toISOString();
    for (const op of operations) {
      if (op.Kind === "delete-all") {
        records = {};
        continue;
      }
      if (!op.Id) continue;
      if (op.Kind === "create") {
        records[op.Id] = { itemId: "", timestamp: 0, ...fieldsOf(op), updatedAt: now };
        continue;
      }
      const copies = op.Kind === "copy" || op.Kind === "replace", sourceId = copies ? op.SourceId : op.Id;
      const source = sourceId ? records[sourceId] : void 0;
      if (!sourceId || !source) continue;
      if (op.Kind === "delete" || op.Kind === "replace") delete records[sourceId];
      if (copies) records[op.Id] = { ...moved(source, op.Offset ?? 0), createdAt: source.createdAt || now, syncedFrom: source.itemId, ...fieldsOf(op), updatedAt: now };
      else if (op.Kind === "edit") records[op.Id] = { ...source, ...fieldsOf(op), updatedAt: now };
      else if (op.Kind === "offset") records[op.Id] = { ...moved(source, op.Offset ?? 0), syncedFrom: "", updatedAt: now };
      else if (op.Kind === "backfill" && source.episodeNumber == null) records[op.Id] = { ...source, ...fieldsOf(op) };
    }
    return records;
  }

  // client/src/features/bookmarks/changes.ts
  var FAILURE_MS2 = 6e3;
  var isSafeTextKey = (name) => /^[a-z_]+$/.test(name);
  var isSame = (a, b) => a && b ? ["itemId", "timestamp", "label", "seasonNumber", "episodeNumber"].every((field) => (a[field] || null) === (b[field] || null)) : a === b;
  function createChanges(JE, getApi2, keep) {
    const lines = /* @__PURE__ */ new WeakMap();
    const busy = /* @__PURE__ */ new Set();
    function announce(reason) {
      if (reason) document.dispatchEvent(new CustomEvent("je-bookmarks-updated", { detail: { reason } }));
    }
    function lineOf(owner) {
      var _a;
      const there = (_a = owner.bookmark ?? (owner.bookmark = { bookmarks: {} })).bookmarks ?? (_a.bookmarks = {});
      let line = lines.get(owner);
      if (!line) lines.set(owner, line = { owner, stored: there, shown: there, waiting: [] });
      else if (takeOver(line)) show(line);
      return line;
    }
    function takeOver(line) {
      const there = line.owner.bookmark?.bookmarks;
      if (!there || there === line.shown) return false;
      line.stored = there;
      return true;
    }
    function show(line) {
      line.shown = line.waiting.reduce((records, entry) => {
        try {
          return applied(records, entry.operations(records));
        } catch {
          return records;
        }
      }, line.stored);
      if (line.owner.bookmark) line.owner.bookmark.bookmarks = line.shown;
      if (line.waiting.length) busy.add(line);
      else busy.delete(line);
    }
    const applied = (records, operations) => operations?.length ? applyBookmarkOperations(records, operations) : records;
    function remove(line, entry) {
      const at = line.waiting.indexOf(entry);
      if (at >= 0) line.waiting.splice(at, 1);
      takeOver(line);
      show(line);
      return at >= 0;
    }
    const onUpdated = () => {
      const line = lines.get(JE.userConfig);
      if (line && takeOver(line)) show(line);
    };
    window.addEventListener("je-bookmarks-updated", onUpdated, true);
    keep(() => {
      window.removeEventListener("je-bookmarks-updated", onUpdated, true);
    });
    keep(JE.session?.onUserChange("bookmarks-changes", () => {
      for (const line of [...busy]) {
        const unsent = line.waiting.filter((entry) => !entry.sending);
        line.waiting.length = 0;
        show(line);
        for (const entry of unsent) entry.giveUp();
      }
    }));
    return function change({ operations, before, result, nothing, reason, failure }) {
      const owner = JE.userConfig, isCurrent = lease(JE), line = lineOf(owner);
      let why = null;
      return new Promise((resolve, reject) => {
        const giveUp = (left) => {
          try {
            resolve(nothing(left));
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        };
        const say = () => {
          const named = why?.problem ?? failure?.();
          const sentence = named && isSafeTextKey(named) ? named : "";
          if (sentence && failure && (why ? why.sameUser : isCurrent())) JE.toast(JE.t(sentence), FAILURE_MS2, { failed: true });
        };
        try {
          if (!operations(line.shown)?.length) {
            giveUp(false);
            return;
          }
        } catch (error) {
          say();
          throw error;
        }
        const entry = { operations, sending: false, giveUp: () => {
          giveUp(true);
        } };
        async function send() {
          if (!isCurrent()) {
            remove(line, entry);
            giveUp(true);
            return;
          }
          entry.sending = true;
          await before?.();
          if (!isCurrent()) {
            remove(line, entry);
            giveUp(true);
            return;
          }
          if (takeOver(line)) show(line);
          let sent = [], isThere = false;
          const stored = (document2) => {
            owner.bookmark = document2;
            line.stored = document2.bookmarks;
            show(line);
            announce("elsewhere");
          };
          await persistBookmarks(JE, getApi2, owner, {
            operations: () => sent = operations(line.stored) ?? [],
            stored,
            arrived(document2) {
              const had = line.stored, wanted = applied(had, sent);
              isThere = Object.keys({ ...had, ...wanted }).every((id) => wanted[id] === had[id] || isSame(document2.bookmarks[id], wanted[id]));
              if (isThere) line.waiting.splice(line.waiting.indexOf(entry), 1);
              stored(document2);
              return isThere;
            },
            explain(problem) {
              why = problem;
            }
          });
          if (!isThere) line.stored = applied(line.stored, sent);
          const wasShown = remove(line, entry);
          if ((sent.length ? before : wasShown) && isCurrent()) announce(reason);
          if (sent.length) resolve(result(line.stored, sent));
          else giveUp(false);
        }
        answerFirst(JE).press({
          key: "bookmarks",
          own: !!failure,
          show() {
            line.waiting.push(entry);
            show(line);
            announce(reason);
            return () => {
            };
          },
          send: () => send().catch((error) => {
            if (remove(line, entry) && isCurrent()) announce(reason && "restored");
            reject(error);
            throw error;
          }),
          failed() {
            say();
            return null;
          }
        });
      });
    };
  }

  // client/src/features/bookmarks/domain.ts
  function formatTimestamp(seconds) {
    const value = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    const h = Math.floor(value / 3600), m = Math.floor(value % 3600 / 60), s = Math.floor(value % 60);
    return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
  }
  function normalizeMediaType(mediaType) {
    const type = (mediaType || "").toLowerCase();
    if (type === "series" || type === "episode" || type === "tvshow" || type === "tv") return "tv";
    if (type === "movie" || type === "film") return "movie";
    return "other";
  }

  // client/src/features/shared/item-domain.ts
  function isMissingItem(error) {
    if (typeof error !== "object" || error === null) return false;
    return "status" in error && error.status === 404 || "statusCode" in error && error.statusCode === 404 || "message" in error && typeof error.message === "string" && /^404(?:\b|$)/.test(error.message);
  }

  // client/src/features/bookmarks/item-answers.ts
  var BATCH = 50;
  var REQUESTS_AT_ONCE = 4;
  var plainId = (id) => id.replace(/-/g, "").toLowerCase();
  var FAILED = { item: null, orphaned: false, loadFailed: true };
  async function forEach(things, work) {
    let next = 0;
    const worker = async () => {
      for (let thing = things[next++]; thing !== void 0; thing = things[next++]) await work(thing);
    };
    await Promise.all(Array.from({ length: Math.min(REQUESTS_AT_ONCE, things.length) }, worker));
  }
  async function askForItems(JE, api, itemIds) {
    const answers = /* @__PURE__ */ new Map(), userId = api.getCurrentUserId(), ids = [...new Set(itemIds)];
    if (!userId) return new Map(ids.map((id) => [id, FAILED]));
    const asked = ids.filter((id) => {
      if (!id) answers.set(id, { item: null, orphaned: true, loadFailed: false });
      return !!id;
    });
    const unlisted = [], isCurrent = lease(JE);
    const batches = Array.from({ length: Math.ceil(asked.length / BATCH) }, (_, i) => asked.slice(i * BATCH, (i + 1) * BATCH));
    await forEach(batches, async (batch) => {
      if (!isCurrent()) {
        for (const id of batch) answers.set(id, FAILED);
        return;
      }
      try {
        const found = new Map(readItems(await inTime(api.ajax({
          type: "GET",
          url: api.getUrl("/Items", { userId, Ids: batch.join(",") }),
          dataType: "json"
        }))).map((item) => [plainId(item.Id), item]));
        for (const id of batch) {
          const item = found.get(plainId(id));
          if (item) answers.set(id, { item, orphaned: false, loadFailed: false });
          else unlisted.push(id);
        }
      } catch (error) {
        console.warn(`Failed to fetch ${batch.length} items:`, error);
        for (const id of batch) answers.set(id, { ...FAILED, error });
      }
    });
    await forEach(unlisted, async (id) => {
      if (!isCurrent()) {
        answers.set(id, FAILED);
        return;
      }
      try {
        answers.set(id, { item: readItem(await inTime(JE.helpers?.getItemCached ? JE.helpers.getItemCached(id, { userId }) : api.getItem(userId, id))), orphaned: false, loadFailed: false });
      } catch (error) {
        console.warn(`Failed to fetch item ${id}:`, error);
        answers.set(id, isMissingItem(error) ? { item: null, orphaned: true, loadFailed: false } : { ...FAILED, error });
      }
    });
    return answers;
  }

  // client/src/features/bookmarks/state.ts
  function createBookmarkState(JE, getApi2, getCurrentItemData, keep) {
    const logPrefix = "🪼 Jellyfin Enhanced: Bookmarks:";
    const change = createChanges(JE, getApi2, keep);
    const recordsNow = () => JE.userConfig?.bookmark?.bookmarks ?? {};
    let itemDetailsCache = null;
    const forgetItemDetails = () => {
      itemDetailsCache = null;
    };
    function knownDetails(itemId) {
      const cache = itemDetailsCache;
      return cache && cache.itemId === itemId && cache.owner === JE.userConfig && cache.epoch === (JE.session?.getEpoch() ?? 0) ? cache.data : null;
    }
    async function fetchItemDetails(itemId) {
      const owner = JE.userConfig;
      const epoch = JE.session ? JE.session.getEpoch() : 0;
      if (!itemDetailsCache || itemDetailsCache.owner !== owner || itemDetailsCache.epoch !== epoch || itemDetailsCache.itemId !== itemId) {
        itemDetailsCache = { owner, epoch, itemId, data: null, pending: null };
      }
      const cache = itemDetailsCache;
      if (cache.itemId === itemId && cache.data) {
        return cache.data;
      }
      if (cache.pending && cache.itemId === itemId) {
        return cache.pending;
      }
      const fetchPromise = (async () => {
        try {
          const userId = getApi2().getCurrentUserId?.();
          if (!userId) return null;
          const result = readItems(await inTime(getApi2().ajax({
            type: "GET",
            url: getApi2().getUrl("/Items", {
              userId,
              Ids: itemId,
              Fields: "ProviderIds,Type,Name,SeriesId,ParentIndexNumber,IndexNumber"
            }),
            dataType: "json"
          })));
          if (JE.userConfig !== owner || JE.session && !JE.session.isCurrent(epoch)) return null;
          const item = result[0];
          if (!item) return null;
          let sourceItem = item;
          if ((item.Type === "Season" || item.Type === "Episode") && item.SeriesId) {
            try {
              const seriesResult = readItems(await inTime(getApi2().ajax({
                type: "GET",
                url: getApi2().getUrl("/Items", {
                  userId,
                  Ids: item.SeriesId,
                  Fields: "ProviderIds,Type,Name"
                }),
                dataType: "json"
              })));
              const seriesItem = seriesResult[0];
              if (seriesItem) {
                sourceItem = {
                  ...item,
                  ProviderIds: {
                    ...item.ProviderIds || {},
                    Tmdb: seriesItem.ProviderIds?.Tmdb || item.ProviderIds?.Tmdb,
                    Tvdb: item.ProviderIds?.Tvdb || seriesItem.ProviderIds?.Tvdb
                  }
                };
              }
            } catch (e) {
              console.warn(`${logPrefix} Failed to fetch series info:`, e);
            }
          }
          const tmdbId = sourceItem.ProviderIds?.Tmdb || null;
          const tvdbId = sourceItem.ProviderIds?.Tvdb || null;
          const mediaType = item.Type === "Movie" ? "movie" : item.Type === "Series" || item.Type === "Episode" || item.Type === "Season" ? "tv" : (item.Type || "").toString().toLowerCase();
          const seasonNumber = item.Type === "Episode" ? item.ParentIndexNumber ?? null : null;
          const episodeNumber = item.Type === "Episode" ? item.IndexNumber ?? null : null;
          const details = {
            itemId: item.Id,
            tmdbId,
            tvdbId,
            mediaType,
            name: item.Name || "",
            type: item.Type,
            seasonNumber,
            episodeNumber
          };
          if (JE.userConfig !== owner || JE.session && !JE.session.isCurrent(epoch)) return null;
          cache.data = details;
          return details;
        } catch (e) {
          console.warn(`${logPrefix} Error fetching item details:`, e);
          return null;
        } finally {
          cache.pending = null;
        }
      })();
      cache.itemId = itemId;
      cache.pending = fetchPromise;
      return fetchPromise;
    }
    function generateBookmarkId() {
      return `bm_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    }
    function findBookmarksForItem(itemId, tmdbId, tvdbId, seasonNumber = null, episodeNumber = null, mediaType = null) {
      const allBookmarks = recordsNow();
      const exactMatches = [];
      const providerMatches = [];
      const isEpisode = episodeNumber !== null;
      for (const [bookmarkId, bookmark] of Object.entries(allBookmarks)) {
        if (typeof bookmark !== "object" || bookmark === null) continue;
        if (bookmark.itemId === itemId) {
          exactMatches.push({ ...bookmark, id: bookmarkId, exactMatch: true });
          continue;
        }
        if (mediaType && bookmark.mediaType && normalizeMediaType(bookmark.mediaType) !== normalizeMediaType(mediaType)) continue;
        if (isEpisode && bookmark.episodeNumber != null) {
          const bookmarkIsSameEpisode = bookmark.episodeNumber === episodeNumber && (bookmark.seasonNumber ?? null) === (seasonNumber ?? null);
          if (!bookmarkIsSameEpisode) continue;
        }
        if (tmdbId && bookmark.tmdbId === tmdbId) {
          providerMatches.push({ ...bookmark, id: bookmarkId, exactMatch: false });
          continue;
        }
        if (tvdbId && bookmark.tvdbId === tvdbId) {
          providerMatches.push({ ...bookmark, id: bookmarkId, exactMatch: false });
        }
      }
      const isCopied = (old) => exactMatches.some((own) => (old.createdAt ? own.createdAt === old.createdAt : !!own.syncedFrom && own.syncedFrom === old.itemId && (own.label || "") === (old.label || "")) || own.timestamp === old.timestamp && (own.label || "") === (old.label || ""));
      const bookmarks = [...exactMatches, ...providerMatches.filter((old) => !isCopied(old))];
      const hasIdMismatch = exactMatches.length === 0 && providerMatches.length > 0;
      return { bookmarks, hasIdMismatch, exactMatches, providerMatches };
    }
    async function addBookmark(timestamp, label = "", itemId = getCurrentItemData()?.itemId ?? null) {
      if (!Number.isFinite(timestamp) || timestamp < 0) throw new Error("Invalid bookmark timestamp");
      if (!itemId) {
        JE.toast(JE.t("toast_bookmark_no_item"), 3e3, { failed: true });
        return null;
      }
      const id = generateBookmarkId(), now = (/* @__PURE__ */ new Date()).toISOString();
      let details = knownDetails(itemId);
      try {
        return await change({
          reason: "add",
          operations: () => [bookmarkOperation("create", id, {
            itemId: details?.itemId || itemId,
            tmdbId: details?.tmdbId || "",
            tvdbId: details?.tvdbId || "",
            mediaType: details?.mediaType || "",
            name: details?.name || "",
            timestamp,
            label: label || "",
            createdAt: now,
            updatedAt: now,
            syncedFrom: "",
            seasonNumber: details?.seasonNumber ?? null,
            episodeNumber: details?.episodeNumber ?? null
          })],
          before: details ? void 0 : async () => {
            details = await fetchItemDetails(itemId);
            if (!details) throw new Error("No details of the item");
          },
          result: (records) => identified(records, id),
          nothing: () => null,
          failure: () => details ? "toast_bookmark_save_failed" : "toast_bookmark_fetch_failed"
        });
      } catch (e) {
        if (!details) return null;
        console.error(`${logPrefix} Failed to save bookmark:`, e);
        throw e;
      }
    }
    function identified(records, id) {
      const record2 = records[id];
      return record2 ? { ...record2, id } : null;
    }
    async function updateBookmark(bookmarkId, updates) {
      if (updates.timestamp !== void 0 && (!Number.isFinite(updates.timestamp) || updates.timestamp < 0)) return false;
      try {
        return await change({
          reason: "update",
          operations: (records) => {
            const original = records[bookmarkId];
            return original ? [bookmarkOperation("edit", bookmarkId, updates, original.itemId)] : null;
          },
          result: () => true,
          nothing: () => {
            console.warn(`${logPrefix} Bookmark not found:`, bookmarkId);
            return null;
          },
          failure: () => "toast_bookmark_save_failed"
        });
      } catch (e) {
        console.error(`${logPrefix} Failed to update bookmark:`, e);
        return false;
      }
    }
    async function deleteBookmark(bookmarkId) {
      try {
        return await change({
          reason: "delete",
          operations: (records) => {
            const original = records[bookmarkId];
            return original ? [bookmarkOperation("delete", bookmarkId, void 0, original.itemId)] : null;
          },
          result: () => true,
          nothing: () => {
            console.warn(`${logPrefix} Bookmark not found:`, bookmarkId);
            return null;
          },
          failure: () => "toast_bookmark_delete_failed"
        });
      } catch (e) {
        console.error(`${logPrefix} Failed to delete bookmark:`, e);
        return false;
      }
    }
    async function deleteAllBookmarks() {
      try {
        return await change({
          reason: "delete-all",
          operations: () => [bookmarkOperation("delete-all")],
          result: () => true,
          nothing: () => false,
          failure: () => "bookmark_delete_failed"
        });
      } catch (e) {
        console.error(`${logPrefix} Failed to delete all bookmarks:`, e);
        throw e;
      }
    }
    async function syncBookmarks(oldBookmarks, newItemDetails, timeOffset = 0, { replaceOriginals = false, complete, failure = "bookmark_merge_failed" } = {}) {
      if (!Number.isFinite(timeOffset)) throw new Error("Invalid bookmark offset");
      if (oldBookmarks.some((bookmark) => !bookmark.id)) throw new Error("Stored bookmark identity required for copying");
      const selection = oldBookmarks.map(({ id, itemId }) => ({ id, itemId, copyId: generateBookmarkId() }));
      let target = newItemDetails;
      try {
        return await change({
          reason: "sync",
          operations: (records) => selection.map(({ id, itemId, copyId }) => {
            const current = records[id];
            if (!current || current.itemId !== itemId) throw new Error("Bookmark selection changed before sync");
            if (!Number.isFinite(current.timestamp) || !Number.isFinite(current.timestamp + timeOffset)) throw new Error("Invalid bookmark offset");
            return { ...bookmarkOperation(replaceOriginals ? "replace" : "copy", copyId, {
              itemId: target.itemId,
              tmdbId: target.tmdbId ?? null,
              tvdbId: target.tvdbId ?? null,
              mediaType: target.mediaType ?? "",
              name: target.name ?? "",
              seasonNumber: target.seasonNumber ?? null,
              episodeNumber: target.episodeNumber ?? null
            }, itemId), SourceId: id, Offset: timeOffset };
          }),
          before: complete && (async () => {
            target = await complete();
          }),
          // After a conflict the copies were made from newer records than the ones this page had.
          result: (records) => selection.flatMap(({ copyId }) => identified(records, copyId) ?? []),
          nothing: (left) => {
            if (left) throw new Error("Bookmark owner changed before sync");
            return [];
          },
          failure: () => failure
        });
      } catch (e) {
        console.error(`${logPrefix} Failed to sync bookmarks:`, e);
        throw e;
      }
    }
    async function adjustOffsets(selected, offset) {
      if (!Number.isFinite(offset)) throw new Error("Invalid offset");
      const wanted = selected.map(({ id, itemId }) => ({ id, itemId }));
      return change({
        reason: "offset",
        operations: (records) => wanted.flatMap(({ id, itemId }) => {
          const original = records[id];
          if (!original || original.itemId !== itemId || !Number.isFinite(original.timestamp)) return [];
          if (!Number.isFinite(original.timestamp + offset)) throw new Error("Invalid bookmark offset");
          return [{ ...bookmarkOperation("offset", id, void 0, itemId), Offset: offset }];
        }),
        result: (_records, moved2) => moved2.length,
        nothing: (left) => {
          if (left) throw new Error("Bookmark owner changed before offset adjustment");
          return 0;
        },
        failure: () => "bookmark_offset_failed"
      });
    }
    async function backfillEpisodeMetadata() {
      const owner = JE.userConfig;
      const isCurrentOwner = lease(JE);
      const allBookmarks = owner?.bookmark?.bookmarks || {};
      const candidates = Object.entries(allBookmarks).filter(
        ([, bm]) => bm?.mediaType === "tv" && bm.itemId && bm.episodeNumber == null
      );
      if (candidates.length === 0) return;
      const found = [];
      for (const [id, bm] of candidates) {
        if (!isCurrentOwner()) return;
        try {
          const details = await fetchItemDetails(bm.itemId);
          if (!isCurrentOwner()) return;
          if (details?.episodeNumber != null) found.push([id, bm.itemId, details]);
        } catch (e) {
        }
      }
      if (found.length === 0) return;
      try {
        const count = await change({
          // An earlier change may have deleted, replaced or already filled the record.
          operations: (records) => found.flatMap(([id, itemId, details]) => {
            const original = records[id];
            return original && original.itemId === itemId && original.episodeNumber == null ? [bookmarkOperation("backfill", id, {
              seasonNumber: details.seasonNumber,
              episodeNumber: details.episodeNumber,
              ...details.tvdbId ? { tvdbId: details.tvdbId } : {}
            }, itemId)] : [];
          }),
          result: (_records, filled) => filled.length,
          nothing: () => 0
        });
        if (count) console.log(`${logPrefix} Backfilled episode metadata for ${count} bookmark(s)`);
      } catch (e) {
        console.warn(`${logPrefix} Failed to save backfilled episode metadata:`, e);
      }
    }
    async function cleanupOrphanedBookmarks() {
      const isCurrentOwner = lease(JE);
      const itemIds = new Set(Object.values(recordsNow()).flatMap((bookmark) => bookmark?.itemId || []));
      if (!getApi2().getCurrentUserId?.()) return { cleaned: 0, errors: 0 };
      const answers = await askForItems(JE, getApi2(), itemIds);
      if (!isCurrentOwner()) return { cleaned: 0, errors: 0 };
      let errors = [...answers.values()].filter((answer) => answer.loadFailed).length;
      const isGone = (itemId) => !!itemId && answers.get(itemId)?.orphaned === true;
      const gone = Object.entries(recordsNow()).flatMap(([id, bookmark]) => isGone(bookmark?.itemId) ? [id] : []);
      let cleaned = 0, told = false;
      try {
        cleaned = await change({
          reason: "delete",
          // One that another change gave an item that is there stays.
          operations: (records) => gone.flatMap((id) => {
            const itemId = records[id]?.itemId;
            return isGone(itemId) ? [bookmarkOperation("delete", id, void 0, itemId)] : [];
          }),
          result: (_records, deleted) => deleted.length,
          nothing: () => 0,
          failure: () => "bookmark_cleanup_failed"
        });
      } catch (e) {
        console.error(`${logPrefix} Failed to delete bookmarks of missing items:`, e);
        errors += gone.length;
        told = true;
      }
      console.log(`${logPrefix} Cleanup: ${cleaned} orphaned bookmarks removed, ${errors} errors`);
      return { cleaned, errors, ...told ? { told } : {} };
    }
    return { addBookmark, updateBookmark, deleteBookmark, deleteAllBookmarks, syncBookmarks, backfillEpisodeMetadata, cleanupOrphanedBookmarks, findBookmarksForItem, fetchItemDetails, forgetItemDetails, knownDetails, formatTimestamp, adjustOffsets };
  }

  // client/src/features/shared/osd-playback.ts
  function activeOsdPage() {
    return Array.from(document.querySelectorAll("#videoOsdPage")).find((page) => !page.classList.contains("hide")) || null;
  }
  function osdElement(selector) {
    const page = activeOsdPage();
    if (page) return page.querySelector(selector);
    return document.getElementById("videoOsdPage") ? null : document.querySelector(selector);
  }
  function addsControls(records) {
    const settings = ".btnVideoOsdSettings";
    return records.some((record2) => Array.from(record2.addedNodes).some((node) => node instanceof Element && (node.matches(settings) || !!node.querySelector(settings))));
  }
  var osdItemId = () => osdElement(".videoOsdBottom .btnUserRating[data-id]")?.dataset.id || null;
  var latinDigits = (text) => text.replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0) ?? 0;
    let first = code;
    while (/\p{Nd}/u.test(String.fromCodePoint(first - 1))) first--;
    return String((code - first) % 10);
  });
  function parseRunningTime(text) {
    const s = latinDigits(String(text == null ? "" : text)).replace(/\s+/g, "");
    const match = /^(-)?(\d+(?::\d{1,2}){1,2})$/.exec(s);
    if (!match || !match[2]) return null;
    const seconds = match[2].split(":").reduce((total, part) => total * 60 + Number(part), 0);
    return match[1] ? -seconds : seconds;
  }
  function positionSeconds() {
    const el = osdElement(".osdPositionText");
    if (!el || el.classList.contains("hide")) return null;
    const seconds = parseRunningTime(el.textContent);
    return seconds !== null && seconds >= 0 ? seconds : null;
  }
  function durationSeconds() {
    const el = osdElement(".osdDurationText");
    if (!el || el.classList.contains("hide")) return null;
    const shown = parseRunningTime(el.textContent);
    if (shown === null) return null;
    if (shown >= 0) return shown > 0 ? shown : null;
    const position = positionSeconds();
    return position === null ? null : position - shown;
  }
  function itemKey() {
    if (durationSeconds() === null) return null;
    const btn = osdElement(".btnUserRating[data-id]");
    return btn && btn.getAttribute("data-id") || "";
  }
  function sameItem(a, b) {
    return !!a && !!b && a.key === b.key && Math.abs(a.duration - b.duration) <= 3;
  }
  function isPaused() {
    const icon = osdElement(".btnPause .material-icons");
    if (!icon) return null;
    if (icon.classList.contains("play_arrow")) return true;
    if (icon.classList.contains("pause")) return false;
    return null;
  }
  function seekToPercent(percent) {
    const slider = osdElement(".osdPositionSlider");
    if (!slider || slider.disabled || !Number.isFinite(percent) || durationSeconds() === null) return false;
    slider.value = String(Math.min(100, Math.max(0, percent)));
    slider.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }
  function seekTo(seconds) {
    const slider = osdElement(".osdPositionSlider");
    const duration = durationSeconds();
    if (!slider || slider.disabled || !duration || !Number.isFinite(seconds)) return false;
    return seekToPercent(Math.max(0, seconds) / duration * 100);
  }
  var osdPlayback = { activeOsdPage, parseRunningTime, positionSeconds, durationSeconds, itemKey, sameItem, isPaused, seekTo, seekToPercent };

  // client/src/features/shared/stream-url.ts
  function parseItemIdFromVideosSrc(src) {
    const m = (src || "").match(/\/[Vv]ideos\/([0-9a-fA-F-]{32,36})\b/);
    return m?.[1] ?? null;
  }
  function parseTranscodeOffsetTicksFromSrc(src) {
    try {
      const q = src.indexOf("?");
      if (q === -1) return 0;
      if (src.substring(0, q).toLowerCase().endsWith(".m3u8")) return 0;
      let startTimeTicks = 0;
      for (const [name, value] of new URLSearchParams(src.substring(q + 1))) {
        const lower = name.toLowerCase();
        if ((lower === "static" || lower === "copytimestamps") && String(value).toLowerCase() === "true") {
          return 0;
        }
        if (lower === "starttimeticks") {
          const n = parseInt(value, 10);
          if (Number.isFinite(n) && n > 0) startTimeTicks = n;
        }
      }
      return startTimeTicks;
    } catch (err) {
      console.warn("🪼 Jellyfin Enhanced: auto-skip offset parse failed", err);
      return 0;
    }
  }

  // client/src/features/shared/group-playback.ts
  var TICKS_PER_SECOND = 1e7;
  function createGroupPlayback({ manager }) {
    function group2() {
      const playback = manager();
      return playback?.syncPlayEnabled === true ? playback : null;
    }
    return {
      active: () => group2() !== null,
      seek(video, seconds) {
        const members = group2();
        members?.seek(Math.round(seconds * TICKS_PER_SECOND) + parseTranscodeOffsetTicksFromSrc(video.currentSrc || video.src || ""));
        return members !== null;
      },
      play() {
        const members = group2();
        members?.unpause();
        return members !== null;
      }
    };
  }

  // client/src/core/jellyfin-modules.ts
  var isObject2 = (value) => value !== null && typeof value === "object";
  function createModuleFinder(name) {
    let modules;
    return (word, is) => {
      try {
        const host2 = window;
        if (!modules) host2.webpackChunk?.push([[name], {}, (given) => {
          modules = given;
        }]);
        for (const [id, module] of Object.entries(modules?.m ?? {})) {
          if (!String(module).includes(word)) continue;
          const found = Object.values(modules?.(id) ?? {}).find(is);
          if (found) return found;
        }
      } catch {
      }
      return null;
    };
  }

  // client/src/features/shared/host-playback.ts
  var isPlayback = (value) => isObject2(value) && typeof value["seek"] === "function" && typeof value["unpause"] === "function";
  var RUNTIME_SLACK_SECONDS = 2;
  function isOf(item, { duration, currentSrc, src }) {
    const named = parseItemIdFromVideosSrc(currentSrc || src || "");
    if (named) return plainId2(named) === plainId2(item["Id"]);
    const ticks = item["RunTimeTicks"];
    return typeof ticks !== "number" || !ticks || !Number.isFinite(duration) || Math.abs(ticks / 1e7 - duration) <= RUNTIME_SLACK_SECONDS;
  }
  var plainId2 = (id) => String(id).replace(/-/g, "").toLowerCase();
  function createHostPlayback(name) {
    const hostModule = createModuleFinder(name);
    let found;
    function manager() {
      if (found === void 0) found = hostModule("seekRelative=", isPlayback);
      return found;
    }
    function playing(shown) {
      const host2 = manager(), player = host2?.getCurrentPlayer?.();
      if (!host2 || !isObject2(player) || player["isLocalPlayer"] !== true) return null;
      const item = host2.currentItem?.(player), source = host2.currentMediaSource?.(player);
      if (!isObject2(item) || !isObject2(source) || !host2.setAudioStreamIndex || !host2.setSubtitleStreamIndex) return null;
      if (shown && !isOf(item, shown)) return null;
      const transcoded = host2.playMethod?.(player) === "Transcode", ownAudio = player["canSetAudioStreamIndex"];
      return {
        item,
        source,
        transcoded,
        itemId: plainId2(item["Id"]),
        audioIsInStream: transcoded || typeof ownAudio !== "function" || !ownAudio.call(player),
        track(kind) {
          const index = kind === "audio" ? host2.getAudioStreamIndex?.(player) : host2.getSubtitleStreamIndex?.(player);
          return typeof index === "number" ? index : -1;
        },
        choose(kind, index) {
          if (kind === "audio") host2.setAudioStreamIndex?.(index, player);
          else host2.setSubtitleStreamIndex?.(index, player);
        }
      };
    }
    return { manager, playing };
  }

  // client/src/features/bookmarks/player-surface.ts
  var host = createHostPlayback("je-bookmarks-group");
  var group = createGroupPlayback(host);
  var playerVideo = () => document.querySelector(".videoPlayerContainer video");
  function playingItemId() {
    const video = playerVideo();
    const streamed = parseItemIdFromVideosSrc(video?.currentSrc || video?.src || "");
    return streamed ? streamed.replace(/-/g, "").toLowerCase() : osdItemId();
  }
  function playerPositionSeconds(video) {
    return video ? video.currentTime || 0 : osdPlayback.positionSeconds();
  }
  function playerDurationSeconds(video) {
    return video ? video.duration : osdPlayback.durationSeconds();
  }
  function seekPlayer(video, seconds) {
    if (!video) return osdPlayback.seekTo(seconds);
    if (!group.seek(video, seconds)) video.currentTime = seconds;
    return true;
  }
  function osdKey() {
    const video = playerVideo();
    if (video) return `${video.currentSrc || video.src || window.location.href}|${playingItemId() ?? ""}`;
    const osdItem = osdPlayback.itemKey();
    return osdItem === null ? null : `${window.location.href}|${osdItem}`;
  }

  // client/src/features/bookmarks/player-markers.ts
  var MARKER_RETRY_MS = 3e4;
  var clearBookmarkMarkers = () => document.querySelectorAll(".je-bookmark-marker").forEach((el) => el.remove());
  function sliderContainer() {
    const slider = osdElement(".videoOsdBottom")?.querySelector('.osdPositionSlider, .sliderBubble, .mdl-slider, input[type="range"]');
    return slider?.closest(".osdPositionSliderContainer, .sliderContainer") || slider?.parentElement || null;
  }
  function knownDuration(video) {
    const duration = playerDurationSeconds(video);
    return duration && Number.isFinite(duration) ? duration : null;
  }
  function createMarkers(JE, lifetime) {
    return function createBookmarkMarkers(video, bookmarksList) {
      const isCurrent = lifetime.current();
      const container = sliderContainer(), duration = knownDuration(video);
      if (!container || duration === null) return false;
      if (window.getComputedStyle(container).position === "static") container.style.position = "relative";
      container.querySelectorAll(".je-bookmark-marker").forEach((el) => el.remove());
      bookmarksList.forEach((bookmark) => {
        if (!Number.isFinite(bookmark.timestamp) || bookmark.timestamp < 0) return;
        const percent = bookmark.timestamp / duration * 100;
        const markerColor = bookmark.exactMatch ? "#00d4ff" : "#ffa500";
        const marker = document.createElement("div");
        marker.className = "je-bookmark-marker";
        marker.style.cssText = `
        position: absolute;
        left: ${percent}%;
        bottom: 0%;
        transform: translate(-50%, -50%);
        z-index: 1000;
        pointer-events: all;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
      `;
        const icon = document.createElement("span");
        icon.className = "material-icons";
        icon.setAttribute("aria-hidden", "true");
        icon.textContent = "location_pin";
        icon.style.cssText = `
        font-size: 24px;
        color: ${markerColor};
        filter: drop-shadow(0 2px 4px rgba(0,0,0,0.8));
        pointer-events: none;
      `;
        marker.appendChild(icon);
        const labelText = bookmark.label || JE.t("bookmark_no_label");
        const versionNote = !bookmark.exactMatch ? ` ${JE.t("bookmark_file_changed")}` : "";
        marker.title = `${labelText} - ${formatTimestamp(bookmark.timestamp)}${versionNote}`;
        marker.addEventListener("click", (e) => {
          if (!isCurrent() || video && !video.isConnected) return;
          e.stopPropagation();
          if (!seekPlayer(playerVideo() || video, bookmark.timestamp)) return;
          JE.toast(`${JE.t("toast_jumped_to_bookmark")}: ${formatTimestamp(bookmark.timestamp)}`, 2e3);
        });
        container.appendChild(marker);
      });
      return true;
    };
  }
  function createMarkerInjection(update, retryLater) {
    let key = null, state = "waiting", retryAt = 0;
    const reset = () => {
      key = null;
      state = "waiting";
      retryAt = 0;
    };
    function inject() {
      const current = osdKey();
      if (current !== key) {
        if (key !== null) clearBookmarkMarkers();
        reset();
        key = current;
      }
      if (key === null || state !== "waiting" || performance.now() < retryAt) return;
      if (!playingItemId() || !sliderContainer() || knownDuration(playerVideo()) === null) return;
      state = "drawing";
      const drawingKey = key;
      void update().catch(() => false).then((drawn) => {
        if (key !== drawingKey || state !== "drawing") return;
        state = drawn ? "drawn" : "waiting";
        if (drawn) return;
        retryAt = performance.now() + MARKER_RETRY_MS;
        retryLater();
      });
    }
    return { inject, reset };
  }

  // client/src/features/shared/keyed-rows.ts
  function drawRows(parent, rows, drawn = /* @__PURE__ */ new Map()) {
    const now = /* @__PURE__ */ new Map();
    for (const row of rows) {
      let key = row.key;
      while (now.has(key)) key += "+";
      const kept = drawn.get(key);
      if (kept) row.touch?.(kept);
      now.set(key, kept ?? row.make());
    }
    const wanted = new Set(now.values());
    for (const child of [...parent.childNodes]) if (!wanted.has(child)) child.remove();
    let next = parent.firstChild;
    for (const row of wanted) {
      if (row === next) next = next.nextSibling;
      else parent.insertBefore(row, next);
    }
    return now;
  }

  // client/src/features/shared/patch-html.ts
  var ROW = "data-row";
  var adopt = (node) => document.importNode(node, true);
  var kindOf = (element) => `${element.tagName}.${element.classList[0] ?? ""}`;
  function patchAttributes(live, before, after) {
    for (const { name, value } of after.attributes) {
      if (before.getAttribute(name) === value) continue;
      if (name === "class") {
        for (const token of before.classList) if (!after.classList.contains(token)) live.classList.remove(token);
        live.classList.add(...after.classList);
      } else live.setAttribute(name, value);
      if (name === "value" && live instanceof HTMLInputElement && live.value !== value) live.value = value;
    }
    for (const { name } of [...before.attributes]) if (!after.hasAttribute(name)) live.removeAttribute(name);
  }
  var holdsRows = (element) => element.firstElementChild?.hasAttribute(ROW) ?? null;
  function patchRows(live, before, after) {
    const were = /* @__PURE__ */ new Map(), drawn = /* @__PURE__ */ new Map();
    [...before.children].forEach((row, index) => {
      const there = live.children[index], key = row.getAttribute(ROW) ?? "";
      if (there instanceof HTMLElement) {
        were.set(key, row);
        drawn.set(key, there);
      }
    });
    drawRows(live, [...after.children].map((row) => {
      const key = row.getAttribute(ROW) ?? "";
      return {
        key,
        make: () => adopt(row),
        touch: (there) => {
          const was = were.get(key);
          if (was) patch(there, was, row);
        }
      };
    }), drawn);
  }
  function patch(live, before, after) {
    if (before.isEqualNode(after)) return live;
    if (kindOf(before) !== kindOf(after) || after.tagName === "IMG") {
      const next = adopt(after);
      live.replaceWith(next);
      return next;
    }
    patchAttributes(live, before, after);
    const had = holdsRows(before), has = holdsRows(after);
    if (had && has === false) {
      live.replaceChildren(...[...after.childNodes].map(adopt));
      return live;
    }
    if (had || had === null && has) {
      patchRows(live, before, after);
      return live;
    }
    const were = [...before.childNodes], now = [...after.childNodes], there = [...live.childNodes];
    now.forEach((node, index) => {
      const was = were[index], shown = there[index];
      if (!was || !shown) live.insertBefore(adopt(node), there[were.length] ?? null);
      else if (was instanceof Element && node instanceof Element && shown instanceof Element) patch(shown, was, node);
      else if (!was.isEqualNode(node)) shown.replaceWith(adopt(node));
    });
    for (const node of there.slice(now.length, were.length)) node.remove();
    return live;
  }
  function drawParsed(html, content, was) {
    const parsed = content.firstElementChild;
    if (!parsed) throw new Error("Nothing to draw");
    return { html, parsed, live: was ? patch(was.live, was.parsed, parsed) : adopt(parsed) };
  }

  // client/src/features/bookmarks/dom.ts
  function required(root, selector) {
    const element = root.querySelector(selector);
    if (!element) throw new Error("Missing bookmark control: " + selector);
    return element;
  }
  var QUICK_MS = 400;
  function createPressGuard() {
    let last = -Infinity;
    return () => {
      const now = performance.now(), isOwn = now - last >= QUICK_MS;
      last = now;
      return isOwn;
    };
  }

  // client/src/features/bookmarks/player-dialog.css
  var player_dialog_default = ".je-bm-player-modal-overlay {\n  position: fixed;\n  top: 0;\n  left: 0;\n  right: 0;\n  bottom: 0;\n  background: rgba(0,0,0,0.85);\n  z-index: 9999;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n}\n.je-bm-player-modal-container {\n  background: #181818;\n  border-radius: 12px;\n  max-width: 700px;\n  width: 90%;\n  max-height: 85vh;\n  padding: 24px;\n  position: relative;\n  box-shadow: 0 8px 32px rgba(0,0,0,0.8);\n  display: flex;\n  flex-direction: column;\n  overflow: hidden;\n}\n@media (max-width: 600px) {\n  .je-bm-player-modal-container {\n    padding: 16px;\n    max-height: 90vh;\n    width: 95%;\n  }\n}\n.je-bookmark-modal-close {\n  position: absolute;\n  top: 16px;\n  right: 16px;\n  background: transparent;\n  border: none;\n  color: #fff;\n  font-size: 32px;\n  cursor: pointer;\n  width: 40px;\n  height: 40px;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  border-radius: 50%;\n  transition: background 0.2s;\n}\n.je-bookmark-modal-close:hover {\n  background: rgba(255,255,255,0.1);\n}\n.layout-tv .je-bm-player-modal-container button:focus { outline: 3px solid #fff; outline-offset: 2px; }\n.je-bookmark-modal-actions {\n  display: flex;\n  gap: 12px;\n  margin-top: 16px;\n  padding-top: 16px;\n  border-top: 1px solid rgba(255,255,255,0.08);\n  justify-content: flex-end;\n  flex-shrink: 0;\n}\n.je-bookmark-btn-submit,\n.je-bookmark-btn-cancel {\n  padding: 12px 24px;\n  border: none;\n  border-radius: 6px;\n  font-size: 15px;\n  font-weight: 600;\n  cursor: pointer;\n  transition: all 0.2s;\n}\n.je-bookmark-btn-submit {\n  background: #00a86b;\n  color: #fff;\n}\n.je-bookmark-btn-submit:hover {\n  background: #00c47a;\n}\n.je-bookmark-btn-cancel {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  background: rgba(255,255,255,0.1);\n  color: #fff;\n}\n.je-bookmark-btn-cancel:hover {\n  background: rgba(255,255,255,0.15);\n}\n.je-bookmark-modal {\n  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, sans-serif;\n  flex: 1;\n  overflow-y: auto;\n  min-height: 0;\n}\n.je-bookmark-hero { padding: 0 0 20px 0; border-bottom: 1px solid rgba(255,255,255,0.1); margin-bottom: 20px; }\n.je-bookmark-hero-title { font-size: 20px; font-weight: 600; color: #fff; margin: 0 0 6px 0; }\n.je-bookmark-hero-subtitle { font-size: 14px; color: #888; margin: 0; min-height: 1.5em; }\n\n.je-bookmark-form-grid { display: grid; gap: 20px; }\n.je-bookmark-input-group { position: relative; }\n.je-bookmark-input-group label {\n  display: block;\n  margin-bottom: 8px;\n  font-weight: 600;\n  color: #e0e0e0;\n  font-size: 13px;\n  text-transform: uppercase;\n  letter-spacing: 0.5px;\n}\n.je-bookmark-input, .je-bookmark-textarea {\n  width: 100%;\n  padding: 12px 16px;\n  border: 1px solid rgba(255,255,255,0.15);\n  border-radius: 6px;\n  background: rgba(255,255,255,0.05);\n  color: #fff;\n  font-family: inherit;\n  font-size: 15px;\n  transition: all 0.2s;\n  box-sizing: border-box;\n}\n.je-bookmark-input:focus, .je-bookmark-textarea:focus {\n  outline: none;\n  border-color: rgba(255,255,255,0.3);\n  background: rgba(255,255,255,0.08);\n}\n.je-bookmark-input[readonly] {\n  background: rgba(0,0,0,0.2);\n  cursor: not-allowed;\n  border-color: rgba(255,255,255,0.1);\n}\n.je-bookmark-textarea {\n  resize: vertical;\n  min-height: 80px;\n  font-family: inherit;\n}\n\n.je-bookmark-list {\n  margin-top: 28px;\n  max-height: 300px;\n  overflow-y: auto;\n  padding-right: 8px;\n}\n@media (max-width: 600px) {\n  .je-bookmark-list {\n    max-height: 150px;\n    margin-top: 16px;\n  }\n}\n.je-bookmark-list::-webkit-scrollbar {\n  width: 8px;\n}\n.je-bookmark-list::-webkit-scrollbar-track {\n  background: rgba(255,255,255,0.05);\n  border-radius: 4px;\n}\n.je-bookmark-list::-webkit-scrollbar-thumb {\n  background: rgba(255,255,255,0.2);\n  border-radius: 4px;\n}\n.je-bookmark-list::-webkit-scrollbar-thumb:hover {\n  background: rgba(255,255,255,0.3);\n}\n.je-bookmark-list-header {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  margin-bottom: 12px;\n  padding-bottom: 8px;\n  border-bottom: 1px solid rgba(255,255,255,0.1);\n}\n.je-bookmark-list-title {\n  font-size: 13px;\n  font-weight: 600;\n  color: #aaa;\n  text-transform: uppercase;\n  letter-spacing: 0.5px;\n}\n.je-bookmark-list-count {\n  background: rgba(255,255,255,0.1);\n  color: #fff;\n  padding: 4px 12px;\n  border-radius: 12px;\n  font-size: 12px;\n  font-weight: 600;\n}\n\n.je-bookmark-item {\n    display: flex;\n    gap: 12px;\n    padding: 14px 16px;\n    background: rgba(255,255,255,0.05);\n    border: 1px solid rgba(255,255,255,0.1);\n    border-radius: 8px;\n    margin-bottom: 10px;\n    transition: all 0.2s;\n    flex-wrap: wrap;\n    flex-direction: row;\n    align-items: center;\n    box-shadow: 0 6px 12px rgba(0,0,0,0.35);\n    overflow: hidden;\n}\n\n.je-bookmark-item:hover {\n  background: rgba(255,255,255,0.08);\n  border-color: rgba(255,255,255,0.2);\n}\n.je-bookmark-item-marker {\n  width: 3px;\n  background: rgba(255,255,255,0.3);\n  border-radius: 2px;\n  flex-shrink: 0;\n}\n.je-bookmark-item-content { flex: 1; min-width: 0; }\n.je-bookmark-item-time {\n  font-weight: 600;\n  color: #fff;\n  font-size: 15px;\n  margin-bottom: 4px;\n}\n.je-bookmark-item-label {\n  font-size: 14px;\n  color: #ccc;\n  margin-top: 4px;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n.je-bookmark-item-warning {\n  color: #ffa500;\n  font-size: 12px;\n  margin-top: 6px;\n  display: flex;\n  align-items: center;\n  gap: 4px;\n}\n.je-bookmark-item-actions {\n  display: flex;\n  gap: 8px;\n  flex-shrink: 0;\n}\n.je-bookmark-btn {\n  padding: 8px;\n  font-size: 20px;\n  border-radius: 50%;\n  cursor: pointer;\n  border: none;\n  transition: all 0.2s;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  width: 36px;\n  height: 36px;\n}\n.je-bookmark-btn:hover {\n  opacity: 0.9;\n  color: #fff;\n}\n.je-bookmark-btn-jump:hover {\n  background: #00a86b;\n}\n.je-bookmark-btn-delete:hover {\n  background: #b60505;\n}\n\n.je-bookmark-empty {\n  text-align: center;\n  padding: 40px 20px;\n  color: #888;\n  font-size: 14px;\n}\n.je-bookmark-empty-icon {\n  font-size: 48px;\n  margin-bottom: 12px;\n  opacity: 0.5;\n}\n";

  // client/src/features/bookmarks/player-dialog.ts
  var ARROWS = ["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"];
  function createPlayerDialog(JE, lifetime, state, playingItem) {
    const { escapeHtml: escapeHtml2 } = JE, isOwnPress = createPressGuard();
    let open = null;
    async function showBookmarkModal(mode = "add", existingBookmark = null) {
      show(mode, existingBookmark, null);
    }
    function show(mode, existingBookmark, draft) {
      const edited = mode === "edit" ? existingBookmark : null;
      if (open?.element.isConnected) {
        if (open.edits === (edited?.id ?? null)) {
          required(open.element, "#bookmark-label").focus();
          return;
        }
        open.close();
      }
      const isCurrent = lifetime.current();
      const video = playerVideo(), currentTime = draft?.timestamp ?? playerPositionSeconds(video);
      if (mode === "add" && currentTime === null) {
        JE.toast(JE.t("toast_player_unsupported"), 3e3);
        return;
      }
      const itemId = playingItem()?.itemId;
      if (!itemId) {
        JE.toast(JE.t("toast_bookmark_no_item"), 3e3, { failed: true });
        return;
      }
      const timestamp = edited ? edited.timestamp : currentTime ?? 0;
      const title = edited ? JE.t("bookmark_edit_title") : JE.t(mode === "view" ? "bookmark_existing_title" : "bookmark_add_title");
      const modal = document.createElement("div");
      modal.className = "je-bm-player-modal-overlay";
      modal.innerHTML = `
      <div class="je-bm-player-modal-container">
        <button class="je-bookmark-modal-close" aria-label="${escapeHtml2(JE.t("awards_close"))}">×</button>
        <div class="je-bookmark-modal">
          <div class="je-bookmark-hero">
            <div class="je-bookmark-hero-title" role="heading" aria-level="2">
              <span>${escapeHtml2(title)}</span>
            </div>
            <div class="je-bookmark-hero-subtitle"></div>
          </div>
          <div class="je-bookmark-form-grid">
            <div class="je-bookmark-input-group">
              <label for="bookmark-time">${JE.t("bookmark_time_label")}</label>
              <input
                type="text"
                id="bookmark-time"
                class="je-bookmark-input"
                value="${escapeHtml2(state.formatTimestamp(timestamp))}"
                readonly>
            </div>
            <div class="je-bookmark-input-group">
              <label for="bookmark-label">${JE.t("bookmark_label_label")}</label>
              <input
                type="text"
                id="bookmark-label"
                class="je-bookmark-input"
                placeholder="${escapeHtml2(JE.t("bookmark_label_placeholder"))}"
                value="${escapeHtml2(draft?.label ?? edited?.label)}"
                maxlength="100">
            </div>
          </div>
        </div>
        <div class="je-bookmark-modal-actions">
          <button class="je-bookmark-btn-submit">${edited ? JE.t("bookmark_save") : JE.t("bookmark_add")}</button>
          <button class="je-bookmark-btn-cancel">
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">close</span>
            <span>${escapeHtml2(JE.t("remove_confirm_cancel"))}</span>
          </button>
        </div>
      </div>
    `;
      modal.setAttribute("aria-label", title);
      const style = document.createElement("style");
      style.textContent = player_dialog_default;
      modal.prepend(style);
      for (const type of ["keydown", "keyup", "keypress", "wheel", "command"]) modal.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
      modal.addEventListener("keydown", (e) => {
        const key = ARROWS[e.keyCode - 37];
        if (!key || !JE.core?.ui?.isTvLayout?.()) return;
        const passed = new KeyboardEvent("keydown", { key, code: key, cancelable: true });
        window.dispatchEvent(passed);
        if (passed.defaultPrevented) e.preventDefault();
      });
      const body = required(modal, ".je-bookmark-modal"), labelInput = required(modal, "#bookmark-label");
      let shown = [], drawn;
      function draw() {
        const details = state.knownDetails(itemId ?? "");
        required(modal, ".je-bookmark-hero-subtitle").textContent = details ? details.name || JE.t("requests_unknown") : "";
        const { bookmarks } = details ? state.findBookmarksForItem(details.itemId, details.tmdbId, details.tvdbId, details.seasonNumber, details.episodeNumber, details.mediaType) : state.findBookmarksForItem(itemId ?? "");
        shown = bookmarks.sort((a, b) => a.timestamp - b.timestamp);
        const template = document.createElement("template"), html = listHtml(shown), hadFocus = modal.contains(document.activeElement);
        template.innerHTML = html;
        drawn = drawParsed(html, template.content, drawn);
        if (drawn.live.parentElement !== body) body.appendChild(drawn.live);
        if (hadFocus && !modal.contains(document.activeElement)) labelInput.focus();
      }
      draw();
      document.body.appendChild(modal);
      const changed = () => {
        if (edited && !JE.userConfig?.bookmark?.bookmarks[edited.id]) {
          close();
          return;
        }
        draw();
        complete();
      };
      document.addEventListener("je-bookmarks-updated", changed);
      const close = lifetime.modal(modal, () => {
        document.removeEventListener("je-bookmarks-updated", changed);
        if (open?.element === modal) open = null;
      });
      open = { element: modal, close, edits: edited?.id ?? null };
      const isOpen = () => isCurrent() && open?.element === modal;
      const complete = () => {
        if (!state.knownDetails(itemId)) void state.fetchItemDetails(itemId).then((details) => {
          if (details && isOpen()) draw();
        });
      };
      labelInput.focus();
      complete();
      required(modal, ".je-bookmark-modal-close").addEventListener("click", close);
      required(modal, ".je-bookmark-btn-cancel").addEventListener("click", close);
      required(modal, ".je-bookmark-btn-submit").addEventListener("click", () => {
        if (!isOpen()) return;
        void save({ itemId, timestamp, label: labelInput.value.trim() });
      });
      async function save(draft2) {
        close();
        const saved = await (edited ? state.updateBookmark(edited.id, { label: draft2.label }) : state.addBookmark(draft2.timestamp, draft2.label, draft2.itemId).catch(() => null));
        if (!isCurrent()) return;
        if (saved) {
          JE.toast(JE.t("toast_bookmark_updated"), 2e3);
          return;
        }
        if (edited && (saved === null || !JE.userConfig?.bookmark?.bookmarks[edited.id])) {
          JE.toast(JE.t("bookmark_gone"), 4e3, { failed: true });
          return;
        }
        if (!document.querySelector("[data-je-window]") && playingItem()?.itemId === draft2.itemId) show(mode, existingBookmark, draft2);
      }
      body.addEventListener("click", (event) => {
        const button = event.target instanceof Element ? event.target.closest(".je-bookmark-btn[data-bookmark-id]") : null;
        const bookmark = button && shown.find((each) => each.id === button.dataset.bookmarkId);
        if (!bookmark || !isOpen()) return;
        if (button.classList.contains("je-bookmark-btn-delete")) {
          if (!isOwnPress()) return;
          void state.deleteBookmark(bookmark.id).then((deleted) => {
            if (deleted && isCurrent()) JE.toast(JE.t("toast_bookmark_deleted"), 2e3);
          });
        } else if (seekPlayer(playerVideo() || video, bookmark.timestamp)) {
          JE.toast(`${JE.t("toast_jumped_to_bookmark")}: ${escapeHtml2(state.formatTimestamp(bookmark.timestamp))}`, 2e3);
          close();
        }
      });
    }
    function listHtml(bookmarks) {
      if (!bookmarks.length) return `<div class="je-bookmark-empty"><div>${JE.t("bookmark_none")}</div></div>`;
      return `<div class="je-bookmark-list">
      <div class="je-bookmark-list-header">
        <div class="je-bookmark-list-title">${JE.t("bookmark_existing_title")}</div>
        <div class="je-bookmark-list-count">${Number(bookmarks.length)}</div>
      </div>
      <div>${bookmarks.map((bm) => `
        <div class="je-bookmark-item" data-row="${escapeHtml2(bm.id)}">
          <div class="je-bookmark-item-marker"></div>
          <div class="je-bookmark-item-content">
            <div class="je-bookmark-item-time">${escapeHtml2(state.formatTimestamp(bm.timestamp))}</div>
            ${bm.label ? `<div class="je-bookmark-item-label">${escapeHtml2(bm.label)}</div>` : ""}
            ${!bm.exactMatch ? `<div class="je-bookmark-item-warning">${JE.t("bookmark_file_changed")}</div>` : ""}
          </div>
          <div class="je-bookmark-item-actions">
            <button class="je-bookmark-btn je-bookmark-btn-jump" data-bookmark-id="${escapeHtml2(bm.id)}" title="${escapeHtml2(JE.t("bookmark_jump"))}">
              <span class="material-icons" aria-hidden="true">forward</span>
            </button>
            <button class="je-bookmark-btn je-bookmark-btn-delete" data-bookmark-id="${escapeHtml2(bm.id)}" title="${escapeHtml2(JE.t("bookmark_delete_confirm"))}">
              <span class="material-icons" aria-hidden="true">delete</span>
            </button>
          </div>
        </div>`).join("")}</div>
    </div>`;
    }
    return showBookmarkModal;
  }

  // client/src/features/shared/dom.ts
  function createCustomElement(tag, is) {
    const create = document.createElement;
    const element = create.call(document, tag, is);
    if (element.getAttribute("is") !== is) element.setAttribute("is", is);
    return element;
  }

  // client/src/features/bookmarks/bookmarks.ts
  var { ctx, getApi } = bookmarksHost();
  function install(JE) {
    const lifetime = createLifetime(ctx, "bookmarks");
    if (!JE.pluginConfig?.BookmarksEnabled) {
      console.log("🪼 Jellyfin Enhanced: Bookmarks feature is disabled");
      return;
    }
    const logPrefix = "🪼 Jellyfin Enhanced: Bookmarks:";
    function getCurrentItemData() {
      const itemId = playingItemId();
      if (!itemId) console.debug(`${logPrefix} No item ID found`);
      return itemId ? { itemId } : null;
    }
    const state = createBookmarkState(JE, getApi, getCurrentItemData, lifetime.keep);
    const { addBookmark, updateBookmark, deleteBookmark, deleteAllBookmarks, syncBookmarks, backfillEpisodeMetadata, cleanupOrphanedBookmarks, findBookmarksForItem, fetchItemDetails, formatTimestamp: formatTimestamp2, adjustOffsets } = state;
    lifetime.listen(window, "je:spoiler-state-changed", state.forgetItemDetails);
    const showBookmarkModal = createPlayerDialog(JE, lifetime, state, getCurrentItemData);
    const createBookmarkMarkers = createMarkers(JE, lifetime);
    async function updateBookmarkMarkersForCurrentVideo() {
      const isCurrent = lifetime.current();
      const video = playerVideo();
      if (!video && playerDurationSeconds(null) === null) return false;
      const itemData = getCurrentItemData();
      if (!itemData) return false;
      const details = await fetchItemDetails(itemData.itemId);
      if (!isCurrent() || getCurrentItemData()?.itemId !== itemData.itemId) return false;
      if (!details) {
        console.log(`${logPrefix} Failed to fetch item details`);
        return false;
      }
      const { bookmarks: bookmarksList } = findBookmarksForItem(
        details.itemId,
        details.tmdbId,
        details.tvdbId,
        details.seasonNumber,
        details.episodeNumber,
        details.mediaType
      );
      if (document.querySelector(".videoPlayerContainer video") !== video) return false;
      return createBookmarkMarkers(video, bookmarksList);
    }
    lifetime.listen(document, "je-bookmarks-updated", () => {
      void updateBookmarkMarkersForCurrentVideo();
    });
    ctx.own.bookmarks = {
      add: addBookmark,
      update: updateBookmark,
      delete: deleteBookmark,
      deleteAll: deleteAllBookmarks,
      findForItem: findBookmarksForItem,
      showModal: showBookmarkModal,
      updateMarkers: updateBookmarkMarkersForCurrentVideo,
      formatTimestamp: formatTimestamp2,
      syncBookmarks,
      itemDetails: fetchItemDetails,
      cleanupOrphaned: cleanupOrphanedBookmarks,
      backfillEpisodeMetadata,
      adjustOffsets
    };
    function addOsdBookmarkButton() {
      if (osdElement("#jeBookmarkBtn")) return;
      const controlsContainer = osdElement(".videoOsdBottom .buttons.focuscontainer-x");
      if (!controlsContainer) return;
      const nativeSettingsButton = controlsContainer.querySelector(".btnVideoOsdSettings");
      if (!nativeSettingsButton) return;
      const bookmarkBtn = createCustomElement("button", "paper-icon-button-light");
      bookmarkBtn.id = "jeBookmarkBtn";
      bookmarkBtn.classList.add("autoSize", "paper-icon-button-light");
      bookmarkBtn.title = JE.t("shortcut_BookmarkCurrentTime");
      bookmarkBtn.innerHTML = '<span class="largePaperIconButton material-icons" aria-hidden="true">bookmark_add</span>';
      bookmarkBtn.onclick = (e) => {
        e.stopPropagation();
        showBookmarkModal("add");
      };
      nativeSettingsButton.parentElement?.insertBefore(bookmarkBtn, nativeSettingsButton);
      console.log(`${logPrefix} ✓ Added OSD bookmark button`);
    }
    ctx.own.initializeBookmarks = (function() {
      let initialized = false;
      let cleanupFunctions = [];
      return liveFeature(JE, {
        name: "bookmarks-player",
        config: ["BookmarksEnabled"],
        words: true,
        enabled: () => !!JE.pluginConfig?.BookmarksEnabled,
        start(undo) {
          initialize();
          undo(() => {
            ctx.own.cleanupBookmarks?.();
          });
          return (change) => {
            const button = change.words && osdElement("#jeBookmarkBtn");
            if (button) button.title = JE.t("shortcut_BookmarkCurrentTime");
          };
        }
      });
      function initialize() {
        if (initialized) {
          console.log(`${logPrefix} Already initialized, skipping...`);
          return;
        }
        initialized = true;
        console.log(`${logPrefix} Initializing enhanced bookmarks...`);
        let backfilled = null;
        const backfill = () => {
          if (backfilled === JE.userConfig) return;
          backfilled = JE.userConfig;
          const there = JE.userConfig?.bookmarkRevision !== null ? Promise.resolve() : loadBookmarks(JE, getApi).then((loaded) => {
            if (loaded) document.dispatchEvent(new CustomEvent("je-bookmarks-updated", { detail: { reason: "elsewhere" } }));
          });
          there.then(backfillEpisodeMetadata).catch((e) => console.warn(`${logPrefix} Backfill failed:`, e));
        };
        backfill();
        document.addEventListener("je:user-data-loaded", backfill);
        cleanupFunctions.push(() => document.removeEventListener("je:user-data-loaded", backfill));
        const markers = createMarkerInjection(updateBookmarkMarkersForCurrentVideo, () => retryMarkers());
        const osdObserverId = "je-bookmarks-osd";
        function debounce(callback, delay) {
          let timer;
          const cancel = () => {
            if (timer !== void 0) window.clearTimeout(timer);
            timer = void 0;
          };
          cleanupFunctions.push(cancel);
          return (...args) => {
            cancel();
            const current = lifetime.current();
            timer = window.setTimeout(() => {
              timer = void 0;
              if (initialized && current()) callback(...args);
            }, delay);
          };
        }
        const debouncedOsdInjection = debounce(() => {
          if (!JE.isVideoPage() || !osdElement(".videoOsdBottom")) return;
          addOsdBookmarkButton();
          markers.inject();
        }, 200);
        const retryMarkers = debounce(debouncedOsdInjection, MARKER_RETRY_MS);
        const withControls = JE.helpers.onBodyMutation("je-bookmarks-button", (records) => {
          if (JE.isVideoPage() && addsControls(records)) addOsdBookmarkButton();
        }, { priority: 1, outsideCards: true });
        cleanupFunctions.push(() => withControls.unsubscribe());
        function ensureOsdObserver() {
          if (!JE.isVideoPage()) {
            JE.helpers.disconnectObserver(osdObserverId);
            return;
          }
          JE.helpers.createObserver(
            osdObserverId,
            debouncedOsdInjection,
            document.body,
            { childList: true, subtree: true }
          );
        }
        const handlePlayingEvent = debounce((e) => {
          if (e.target instanceof HTMLVideoElement && JE.isVideoPage()) {
            debouncedOsdInjection();
          }
        }, 300);
        const handleMetadataEvent = debounce((e) => {
          if (e.target instanceof HTMLVideoElement && JE.isVideoPage()) {
            debouncedOsdInjection();
          }
        }, 300);
        const handleViewShow = () => {
          if (JE.isVideoPage()) {
            markers.reset();
            ensureOsdObserver();
            debouncedOsdInjection();
          } else {
            markers.reset();
            JE.helpers.disconnectObserver(osdObserverId);
          }
        };
        document.addEventListener("playing", handlePlayingEvent, true);
        cleanupFunctions.push(() => document.removeEventListener("playing", handlePlayingEvent, true));
        document.addEventListener("loadedmetadata", handleMetadataEvent, true);
        cleanupFunctions.push(() => document.removeEventListener("loadedmetadata", handleMetadataEvent, true));
        document.addEventListener("viewshow", handleViewShow);
        cleanupFunctions.push(() => document.removeEventListener("viewshow", handleViewShow));
        if (JE.isVideoPage()) {
          ensureOsdObserver();
          debouncedOsdInjection();
        }
        ctx.own.cleanupBookmarks = function() {
          lifetime.cancelPending();
          cleanupFunctions.forEach((fn) => fn());
          clearBookmarkMarkers();
          document.querySelectorAll("#jeBookmarkBtn, .je-bm-player-modal-overlay").forEach((el) => el.remove());
          cleanupFunctions = [];
          JE.helpers.disconnectObserver(osdObserverId);
          initialized = false;
          console.log(`${logPrefix} Cleaned up`);
        };
        lifetime.keep(ctx.own.cleanupBookmarks);
        console.log(`${logPrefix} ✓ Initialized`);
      }
    })();
  }
  install(ctx.core);
})();
})();
//# sourceMappingURL=bookmarks.js.map
