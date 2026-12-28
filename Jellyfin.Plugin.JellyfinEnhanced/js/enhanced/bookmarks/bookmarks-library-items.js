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

  // client/generated-shared/stub/client/src/features/bookmarks/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/bookmarks/host");
  var export1 = /* @__PURE__ */ sharedExport(shared, "bookmarksHost");
  var export3 = /* @__PURE__ */ sharedExport(shared, "inTime");
  var export4 = /* @__PURE__ */ sharedExport(shared, "lease");
  var export7 = /* @__PURE__ */ sharedExport(shared, "readItem");
  var export8 = /* @__PURE__ */ sharedExport(shared, "readItems");
  var export9 = /* @__PURE__ */ sharedExport(shared, "readSessions");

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
      const text = JSON.stringify(value, writable), before = entries.get(question);
      entries.delete(question);
      if (text.length <= MOST_OF_ONE) entries.set(question, { question, owner, at: Date.now(), text });
      let size = [...entries.values()].reduce((sum, entry) => sum + entry.text.length, 0);
      for (const [oldest, entry] of entries) {
        if (entries.size <= MOST && size <= MOST_OF_ALL) break;
        entries.delete(oldest);
        unwritten.add(oldest);
        size -= entry.text.length;
      }
      unwritten.add(question);
      if (before?.text !== text) plan();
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
    const parsed2 = content.firstElementChild;
    if (!parsed2) throw new Error("Nothing to draw");
    return { html, parsed: parsed2, live: was ? patch(was.live, was.parsed, parsed2) : adopt(parsed2) };
  }

  // client/src/features/shared/open-title.ts
  function openTitle(hash) {
    const host = window, router = host.Emby?.Page;
    if (router?.show && router.lastPath !== hash.slice(1)) void router.show(hash);
    else window.location.hash = router?.show ? hash.replace("#/", "#!/") : hash;
  }
  function followTitleLink(event) {
    if (event.defaultPrevented || !(event instanceof MouseEvent) || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element && event.target.closest('a[href^="#/details?"]');
    if (!link || link.target || link.hash === window.location.hash) return;
    event.preventDefault();
    openTitle(link.hash);
  }

  // client/src/features/bookmarks/dom.ts
  function parsed(html) {
    const template = document.createElement("template");
    template.innerHTML = html;
    return template.content;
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

  // client/src/features/bookmarks/domain.ts
  function formatTimestamp(seconds) {
    const value = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    const h = Math.floor(value / 3600), m = Math.floor(value % 3600 / 60), s = Math.floor(value % 60);
    return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
  }
  function parseTimestampInput(value) {
    if (typeof value !== "string" && typeof value !== "number") return null;
    const text = String(value).trim();
    if (!/^\d+(?:\.\d+)?(?::\d+(?:\.\d+)?){0,2}$/.test(text)) return null;
    const parts = text.split(":").map(Number);
    const result = parts.reduce((sum, part) => sum * 60 + part, 0);
    return Number.isFinite(result) ? result : null;
  }
  function normalizeMediaType(mediaType) {
    const type = (mediaType || "").toLowerCase();
    if (type === "series" || type === "episode" || type === "tvshow" || type === "tv") return "tv";
    if (type === "movie" || type === "film") return "movie";
    return "other";
  }

  // client/src/features/bookmarks/growing-rows.ts
  var AHEAD = "1200px";
  function createGrowingRows(parent, { keyOf, make, touch, step }) {
    let items = [], rows = /* @__PURE__ */ new Map(), height = 0;
    const rest = document.createElement("div");
    rest.style.gridColumn = "1 / -1";
    rest.setAttribute("aria-hidden", "true");
    let observer = null;
    if (typeof window.IntersectionObserver === "function") observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) draw(rows.size + step);
    }, { rootMargin: `${AHEAD} 0px`, scrollMargin: `${AHEAD} 0px` });
    function draw(count) {
      const before = rows.size;
      rows = drawRows(parent, items.slice(0, count).map((item) => ({
        key: keyOf(item),
        make: () => make(item),
        touch: (row) => {
          touch(row, item);
        }
      })), rows);
      observer?.unobserve(rest);
      if (rows.size >= items.length) return;
      parent.appendChild(rest);
      if (rows.size !== before || !height) height = (rest.getBoundingClientRect().top - (parent.firstElementChild?.getBoundingClientRect().top ?? 0)) / rows.size;
      rest.style.height = `${Math.round(height * (items.length - rows.size))}px`;
      observer?.observe(rest);
    }
    return {
      show(now, atLeast = 0) {
        items = now;
        draw(observer ? Math.max(step, atLeast) : now.length);
      },
      count: () => rows.size,
      stop() {
        observer?.disconnect();
      }
    };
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
    const unlisted = [], isCurrent = export4(JE);
    const batches = Array.from({ length: Math.ceil(asked.length / BATCH) }, (_, i) => asked.slice(i * BATCH, (i + 1) * BATCH));
    await forEach(batches, async (batch) => {
      if (!isCurrent()) {
        for (const id of batch) answers.set(id, FAILED);
        return;
      }
      try {
        const found = new Map(export8(await export3(api.ajax({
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
        answers.set(id, { item: export7(await export3(JE.helpers?.getItemCached ? JE.helpers.getItemCached(id, { userId }) : api.getItem(userId, id))), orphaned: false, loadFailed: false });
      } catch (error) {
        console.warn(`Failed to fetch item ${id}:`, error);
        answers.set(id, isMissingItem(error) ? { item: null, orphaned: true, loadFailed: false } : { ...FAILED, error });
      }
    });
    return answers;
  }

  // client/src/features/bookmarks/duplicates.ts
  var episodeNumber = ({ seasonNumber, episodeNumber: episodeNumber2 }) => seasonNumber == null && episodeNumber2 == null ? "" : `S${seasonNumber ?? "?"}:E${episodeNumber2 ?? "?"}`;
  var bookmarkName = (bookmark, now, gone) => gone || normalizeMediaType(bookmark.mediaType) === "movie" ? bookmark.name || now || "" : now || episodeNumber(bookmark);

  // client/src/features/bookmarks/library-card.ts
  var cardName = (group, info) => bookmarkName(group.details, info?.item?.Name, info?.orphaned ?? false);
  function cardHtml(JE, api, key, group, info) {
    const { escapeHtml: escapeHtml2 } = JE, { item = null, orphaned = false, loadFailed = false } = info ?? {};
    const posterUrl = item ? api.getImageUrl(item.Id, { type: "Primary", maxWidth: 260, tag: item.ImageTags?.Primary }) : "";
    const { itemId } = group.details;
    let title = escapeHtml2(cardName(group, info) || (info ? JE.t("requests_unknown") : "…"));
    if (group.type === "tv" && item && item.Type === "Episode" && item.SeriesName) {
      title = `${escapeHtml2(item.SeriesName)}<br><small class="je-episode-title">${escapeHtml2(`S${item.ParentIndexNumber ?? "?"}:E${item.IndexNumber ?? "?"} ${item.Name || ""}`)}</small>`;
    }
    const poster = posterUrl ? `<img src="${escapeHtml2(posterUrl)}" loading="lazy" decoding="async" class="je-bookmark-item-poster" data-item-id="${escapeHtml2(itemId)}">` : `<div class="je-bookmark-item-placeholder">${info ? '<span class="material-icons" aria-hidden="true" style="font-size: 48px; opacity: 0.3;">image_not_supported</span>' : ""}</div>`;
    const note = orphaned ? JE.t("bookmark_orphaned") : loadFailed ? JE.t("bookmark_item_load_failed") : "";
    const action = orphaned ? ["btnFindReplacement je-btn-find-replacement", "bookmark_find_replacement", "find_replace"] : loadFailed ? ["btnRetryItem je-btn-find-replacement", "bookmark_item_retry", "refresh"] : null;
    const offset = !orphaned && group.bookmarks.some((bm) => bm.syncedFrom) ? ["btnAdjustOffset je-offset-icon", "bookmark_adjust_offset", "schedule"] : null;
    const button = ([className = "", words = "", icon = ""]) => `<button class="${escapeHtml2(className)}" title="${escapeHtml2(JE.t(words))}" aria-label="${escapeHtml2(JE.t(words))}"><span class="material-icons" aria-hidden="true">${escapeHtml2(icon)}</span></button>`;
    return `<div class="je-bookmark-item${orphaned ? " je-bookmark-item-orphaned" : ""}" data-group-key="${escapeHtml2(key)}">
    <div class="je-bookmark-item-header">
      ${poster}
      <div class="je-bookmark-item-info">
        <a href="#/details?id=${encodeURIComponent(itemId || "")}" class="je-bookmark-item-title">${title}</a>
        <div class="je-bookmark-item-meta">
          ${JE.t("bookmark_count").replace("{count}", String(Number(group.bookmarks.length)))}
          ${note && ` • <span style="color: #ff9800;">${note}</span>`}
        </div>
      </div>
      ${[action, offset].map((each) => each ? button(each) : "").join("")}
    </div>
    <div class="je-bookmarks-list">${group.bookmarks.map((bm) => rowHtml(JE, bm, orphaned)).join("")}</div>
  </div>`;
  }
  function rowHtml({ escapeHtml: escapeHtml2, t }, bm, orphaned) {
    const button = (className, words, icon) => `<button class="${escapeHtml2(className)}" title="${escapeHtml2(t(words))}" aria-label="${escapeHtml2(t(words))}" data-bookmark-id="${escapeHtml2(bm.id)}"><span class="material-icons" aria-hidden="true">${escapeHtml2(icon)}</span></button>`;
    return `<div class="je-bookmark-row" data-row="${escapeHtml2(bm.id)}">
    <div class="je-bookmark-main">
      <div class="je-bookmark-bar"></div>
      <div class="je-bookmark-info">
        ${bm.label ? `<div class="je-bookmark-label">${escapeHtml2(bm.label)}</div>` : ""}
        <div class="je-bm-time"><span>${bm.progress ? `${Number(bm.progress)}% • ` : ""}${escapeHtml2(formatTimestamp(bm.timestamp))}</span></div>
      </div>
      <div class="je-bookmark-actions">
        ${orphaned ? "" : button("btnPlayBookmark je-btn", "tv_clip_play", "play_arrow") + button("btnEditBookmark je-btn", "bookmark_edit_title", "edit")}
        ${button("btnDeleteBookmark je-btn je-btn-delete", "reviews_delete", "delete")}
      </div>
    </div>
  </div>`;
  }

  // client/src/core/jellyfin-modules.ts
  var isObject = (value) => value !== null && typeof value === "object";
  function createModuleFinder(name) {
    let modules;
    return (word, is) => {
      try {
        const host = window;
        if (!modules) host.webpackChunk?.push([[name], {}, (given) => {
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

  // client/src/features/shared/stream-url.ts
  function parseItemIdFromVideosSrc(src) {
    const m = (src || "").match(/\/[Vv]ideos\/([0-9a-fA-F-]{32,36})\b/);
    return m?.[1] ?? null;
  }

  // client/src/features/shared/host-playback.ts
  var isPlayback = (value) => isObject(value) && typeof value["seek"] === "function" && typeof value["unpause"] === "function";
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
      const host = manager(), player = host?.getCurrentPlayer?.();
      if (!host || !isObject(player) || player["isLocalPlayer"] !== true) return null;
      const item = host.currentItem?.(player), source = host.currentMediaSource?.(player);
      if (!isObject(item) || !isObject(source) || !host.setAudioStreamIndex || !host.setSubtitleStreamIndex) return null;
      if (shown && !isOf(item, shown)) return null;
      const transcoded = host.playMethod?.(player) === "Transcode", ownAudio = player["canSetAudioStreamIndex"];
      return {
        item,
        source,
        transcoded,
        itemId: plainId2(item["Id"]),
        audioIsInStream: transcoded || typeof ownAudio !== "function" || !ownAudio.call(player),
        track(kind) {
          const index = kind === "audio" ? host.getAudioStreamIndex?.(player) : host.getSubtitleStreamIndex?.(player);
          return typeof index === "number" ? index : -1;
        },
        choose(kind, index) {
          if (kind === "audio") host.setAudioStreamIndex?.(index, player);
          else host.setSubtitleStreamIndex?.(index, player);
        }
      };
    }
    return { manager, playing };
  }

  // client/src/features/bookmarks/library-play.ts
  var TICKS = 1e7;
  function createPlayer(JE, getApi2, current) {
    const logPrefix = "🪼 Jellyfin Enhanced: Bookmarks Library:";
    const playback = createHostPlayback("je-bookmarks-play");
    async function playHere(api, itemId, startPositionTicks) {
      const manager = playback.manager(), serverId = api.serverId?.();
      if (!manager?.play || !serverId) return false;
      await manager.play({ ids: [itemId], startPositionTicks, serverId });
      return true;
    }
    async function playThroughServer(api, itemId, startPositionTicks) {
      const isCurrent = current(), deviceId = api._deviceId || api.deviceId();
      const sessions = export9(await api.ajax({ type: "GET", url: api.getUrl("Sessions"), dataType: "json" }));
      if (!isCurrent()) return;
      const session = sessions.find(({ DeviceId }) => DeviceId === deviceId);
      if (!session) {
        console.warn(`${logPrefix} Could not find current session`);
        JE.toast(JE.t("toast_session_not_found"), 3e3, { failed: true });
        return;
      }
      await api.ajax({
        type: "POST",
        url: api.getUrl(`Sessions/${session.Id}/Playing?playCommand=PlayNow&itemIds=${encodeURIComponent(itemId)}&startPositionTicks=${startPositionTicks}`)
      });
    }
    return async (itemId, startTime) => {
      if (!itemId || !Number.isFinite(startTime)) return;
      const isCurrent = current(), ticks = Math.floor(startTime * TICKS);
      JE.toast(JE.t("toast_playing"), 2e3);
      try {
        const api = getApi2();
        if (!await playHere(api, itemId, ticks)) await playThroughServer(api, itemId, ticks);
      } catch (error) {
        console.error(`${logPrefix} Failed to play item:`, error);
        if (isCurrent()) JE.toast(JE.t("toast_playback_failed").replace("{error}", () => JE.escapeHtml(error instanceof Error ? error.message : JE.t("unknown_error"))), 3e3, { failed: true });
      }
    };
  }

  // client/generated-shared/stub/client/src/features/bookmarks/lifetime.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/bookmarks/lifetime");
  var export0 = /* @__PURE__ */ sharedExport(shared2, "createLifetime");

  // client/src/features/bookmarks/library-items.ts
  var { ctx, getApi } = export1();
  function install(JE) {
    const lifetime = export0(ctx, "library-items");
    keptPages(JE.live);
    const internal = ctx.own.bookmarksLibrary = ctx.own.bookmarksLibrary || {};
    if (!JE?.pluginConfig?.BookmarksEnabled) return;
    const findAndOfferReplacement = (...args) => {
      const fn = internal.findAndOfferReplacement;
      if (!fn) throw new Error("Missing bookmark module: findAndOfferReplacement");
      return fn(...args);
    };
    const showOffsetAdjustmentModal = (...args) => {
      const fn = internal.showOffsetAdjustmentModal;
      if (!fn) throw new Error("Missing bookmark module: showOffsetAdjustmentModal");
      return fn(...args);
    };
    const play = createPlayer(JE, getApi, lifetime.current);
    const KEEP_MS2 = 30 * 6e4;
    const FRESH_MS = 6e4;
    const KEEP_ITEMS = 2e3;
    let answers = /* @__PURE__ */ new Map();
    const KEPT = "bookmark items", MOST_KEPT = 72, KEPT_FOR_MS = 36 * 36e5;
    let recalled = false;
    const forgetAnswers = () => {
      answers = /* @__PURE__ */ new Map();
      recalled = true;
    };
    lifetime.keep(JE.session?.onUserChange("bookmarks-library-answers", forgetAnswers));
    lifetime.listen(window, "je:spoiler-state-changed", () => {
      forgetAnswers();
      if (list?.container.isConnected) for (const element of list.container.children) {
        const card = cards.get(element);
        if (card) void readCard(card);
      }
    });
    lifetime.listen(document, "click", followTitleLink);
    function recall() {
      if (recalled) return;
      recalled = true;
      const last = keptPages(JE.live)?.last(KEPT)?.value;
      if (Array.isArray(last)) for (const { item: value, said } of last) {
        if (!(Date.now() - said < KEPT_FOR_MS)) continue;
        try {
          const item = export7(value);
          if (!answers.has(item.Id)) answers.set(item.Id, { item, orphaned: false, loadFailed: false, at: Date.now(), said });
        } catch {
        }
      }
    }
    const answerOf = (itemId) => {
      recall();
      const answer = answers.get(itemId);
      return answer && Date.now() - answer.at < KEEP_MS2 ? answer : void 0;
    };
    const isFresh = (itemId) => {
      const answer = answers.get(itemId);
      return !!answer && !answer.said && Date.now() - answer.at < FRESH_MS;
    };
    async function readItemsOf(itemIds) {
      const isCurrent = lifetime.current(), kept = answers;
      const found = await askForItems(JE, getApi(), itemIds);
      if (isCurrent()) for (const [itemId, info] of found) {
        if (info.loadFailed) {
          const before = answerOf(itemId);
          if (before && kept === answers && outlasts(JE.live?.kept, info.error, before.said ?? before.at)) found.set(itemId, { ...info, item: before.item });
          continue;
        }
        kept.delete(itemId);
        kept.set(itemId, { ...info, at: Date.now() });
        for (const oldest of kept.keys()) {
          if (kept.size <= KEEP_ITEMS) break;
          kept.delete(oldest);
        }
      }
      return found;
    }
    let gathering = null;
    async function readInfo(itemId) {
      if (!gathering) {
        const ids = /* @__PURE__ */ new Set();
        gathering = { ids, found: Promise.resolve().then(() => {
          gathering = null;
          return readItemsOf(ids);
        }) };
      }
      gathering.ids.add(itemId);
      return (await gathering.found).get(itemId) ?? { item: null, orphaned: false, loadFailed: true };
    }
    function searchText(group) {
      const item = answerOf(group.details.itemId)?.item;
      return [group.details.name, item?.SeriesName, item?.Name, ...group.bookmarks.flatMap((bm) => [bm.label, formatTimestamp(bm.timestamp)])].filter(Boolean).join("\n").toLocaleLowerCase();
    }
    const cards = /* @__PURE__ */ new WeakMap();
    let list;
    lifetime.keep(() => {
      list?.rows.stop();
    });
    function drawnAs(key, group, info, was) {
      const html = cardHtml(JE, getApi(), key, group, info);
      return was?.html === html ? was : drawParsed(html, parsed(html), was);
    }
    function makeCard([key, group]) {
      const info = answerOf(group.details.itemId), drawn = drawnAs(key, group, info);
      const card = { key, element: drawn.live, group, info, drawn };
      cards.set(card.element, card);
      if (!isFresh(group.details.itemId)) list?.reads.push(readCard(card));
      return card.element;
    }
    async function readCard(card) {
      const isCurrent = lifetime.current(), of = list, kept = answers;
      const info = await readInfo(card.group.details.itemId);
      if (!isCurrent() || list !== of) return;
      if (answers !== kept) return readCard(card);
      card.info = info;
      card.drawn = drawnAs(card.key, card.group, info, card.drawn);
    }
    function listIn(container) {
      if (list?.container === container) return list;
      list?.rows.stop();
      container.addEventListener("click", pressed);
      return list = {
        container,
        asked: "",
        keys: "",
        reads: [],
        nothing: Object.assign(document.createElement("div"), { className: "je-bookmarks-empty" }),
        rows: createGrowingRows(container, {
          step: 24,
          keyOf: ([key]) => key,
          make: makeCard,
          touch(element, [, group]) {
            const card = cards.get(element);
            if (!card) return;
            card.group = group;
            card.drawn = drawnAs(card.key, group, card.info, card.drawn);
          }
        })
      };
    }
    let listing = 0;
    async function renderBookmarkItems(container, groupedByItem, currentTab, { query = "", again = false } = {}) {
      const isCurrent = lifetime.current(), mine = ++listing, now = listIn(container);
      const isAsked = () => isCurrent() && mine === listing;
      const reading = recalled ? void 0 : keptPages(JE.live)?.ready;
      if (reading) {
        await reading;
        if (!isAsked()) return;
      }
      const keep = keptPages(JE.live)?.asks(KEPT);
      const groups = Object.entries(groupedByItem).filter(([, group]) => group.type === currentTab);
      const text = query.trim().toLocaleLowerCase(), asked = JSON.stringify([currentTab, text]);
      now.reads = [];
      const draw = () => {
        const found = text ? groups.filter(([, group]) => searchText(group).includes(text)) : groups, keys = JSON.stringify(found.map(([key]) => key));
        if (now.of === groupedByItem && now.keys === keys && found.length && !again) {
          now.asked = asked;
          return;
        }
        const atLeast = now.asked === asked || now.keys === keys ? now.rows.count() : 0, there = again ? [...container.children] : [];
        Object.assign(now, { of: groupedByItem, asked, keys });
        keepingFocus(container, () => {
          now.rows.show(found, atLeast);
        });
        for (const element of there) {
          const card = element.isConnected && cards.get(element);
          if (card) now.reads.push(readCard(card));
        }
      };
      draw();
      now.nothing.remove();
      if (!groups.length) {
        const words = currentTab === "tv" ? "bookmark_empty_tv" : currentTab === "movie" ? "bookmark_empty_movie" : "bookmark_empty_other";
        now.nothing.innerHTML = `
        <div class="je-bookmarks-empty-icon material-icons" aria-hidden="true">bookmark_border</div>
        <div class="je-bookmarks-empty-title">${JE.t(words)}</div>
        <div class="je-bookmarks-empty-hint">${JE.t("bookmark_empty_hint")}</div>`;
        container.append(now.nothing);
        return;
      }
      if (text) await completeSearch(groups, isAsked, draw);
      await Promise.all(now.reads);
      if (isCurrent()) keep?.([...answers.values()].flatMap(({ item, said, at }) => item ? { item, said: said ?? at } : []).slice(-MOST_KEPT));
    }
    async function completeSearch(groups, isAsked, found) {
      const unread = groups.flatMap(([, group]) => group.type !== "movie" && group.details.itemId && !answerOf(group.details.itemId) ? group.details.itemId : []);
      while (unread.length && isAsked()) {
        await readItemsOf(unread.splice(0, 400));
        if (isAsked()) found();
      }
    }
    const ACTIONS = ["btnDeleteBookmark", "btnEditBookmark", "btnPlayBookmark"];
    function keepingFocus(container, redraw) {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement) || !container.contains(active)) {
        redraw();
        return;
      }
      const placeOf = (element) => element?.parentElement ? [...element.parentElement.children].indexOf(element) : 0;
      const card = active.closest(".je-bookmark-item"), cardAt = placeOf(card), rowAt = placeOf(active.closest(".je-bookmark-row"));
      const action = ACTIONS.find((name) => active.classList.contains(name)) ?? "btnEditBookmark";
      redraw();
      if (!active.isConnected) {
        const cardsNow = container.querySelectorAll(".je-bookmark-item"), stays = !!card?.isConnected;
        const rows = (stays ? card : cardsNow[Math.min(cardAt, cardsNow.length - 1)])?.querySelectorAll(".je-bookmark-row") ?? [];
        const row = rows[stays ? Math.min(rowAt, rows.length - 1) : 0];
        (row?.querySelector(`.${action}`) ?? row?.querySelector("button") ?? document.querySelector(".je-bookmark-tabs .active"))?.focus({ preventScroll: true });
      } else if (document.activeElement !== active) active.focus({ preventScroll: true });
    }
    function pressed(event) {
      const target = event.target instanceof Element ? event.target : null, element = target?.closest(".je-bookmark-item");
      const card = element && cards.get(element);
      if (!target || !card) return;
      const row = target.closest(".je-bookmark-row");
      const bookmark = row && card.group.bookmarks.find(({ id }) => id === row.dataset.row);
      const hit = (selector) => target.closest(selector);
      const retry = hit(".btnRetryItem");
      if (hit(".btnFindReplacement")) findAndOfferReplacement(card.group);
      else if (retry) {
        retry.disabled = true;
        void readCard(card).finally(() => {
          retry.disabled = false;
        });
      } else if (hit(".btnAdjustOffset")) showOffsetAdjustmentModal({ ...card.group, details: { ...card.group.details, name: cardName(card.group, card.info) } });
      else if (hit(".je-bookmark-item-poster")) openTitle(`#/details?id=${card.group.details.itemId}`);
      else if (!row || !bookmark) return;
      else if (hit(".btnPlayBookmark") || hit(".je-bm-time")) void play(bookmark.itemId, bookmark.timestamp);
      else if (hit(".btnEditBookmark")) {
        if (!closeForm(row)) openForm(row, bookmark).focus();
      } else if (hit(".btnDeleteBookmark")) void remove(bookmark.id);
    }
    const isOwnPress = createPressGuard();
    async function remove(id) {
      const isCurrent = lifetime.current();
      if (!isOwnPress()) return;
      pressOnce();
      if (await ctx.own.bookmarks.delete(id) && isCurrent()) JE.toast(JE.t("toast_bookmark_deleted"), 2e3);
    }
    function openForm(row, bookmark, typed = { time: formatTimestamp(bookmark.timestamp), label: bookmark.label || "" }) {
      const isCurrent = lifetime.current(), form = document.createElement("div");
      form.className = "je-btn-edit-row show";
      const field = (className, value, placeholder) => Object.assign(document.createElement("input"), { type: "text", className, value, placeholder: JE.t(placeholder) });
      const time = field("je-input", typed.time, "bookmark_time_placeholder"), label = field("je-input je-input-label", typed.label, "bookmark_label_placeholder");
      label.maxLength = 100;
      const button = (className, icon, words) => {
        const made = Object.assign(document.createElement("button"), { className, title: JE.t(words) });
        made.append(Object.assign(document.createElement("span"), { className: "material-icons", textContent: icon, ariaHidden: "true" }));
        made.setAttribute("aria-label", JE.t(words));
        return made;
      };
      const save = button("je-btn-action", "save", "bookmark_save"), cancel = button("je-btn-action je-btn-cancel", "close", "remove_confirm_cancel");
      form.append(time, label, save, cancel);
      cancel.addEventListener("click", () => {
        closeForm(row);
      });
      save.addEventListener("click", () => {
        void store();
      });
      async function store() {
        const parsedTime = parseTimestampInput(time.value), now = { time: time.value, label: label.value };
        if (parsedTime === null) {
          JE.toast(JE.t("bookmark_time_format_hint"), 3e3);
          return;
        }
        closeForm(row);
        const saved = await ctx.own.bookmarks.update(bookmark.id, {
          // The field shows whole seconds: send the time only when it was edited, or its fraction is lost.
          ...now.time.trim() !== formatTimestamp(bookmark.timestamp) ? { timestamp: parsedTime } : {},
          // Nor a name that was not: another device may have given it a newer one.
          ...now.label.trim() !== (bookmark.label || "").trim() ? { label: now.label.trim() } : {}
        });
        if (!isCurrent()) return;
        if (saved) JE.toast(JE.t("toast_bookmark_updated"), 2e3);
        else if (saved === null) JE.toast(JE.t("bookmark_gone"), 4e3, { failed: true });
        else {
          const again = row.isConnected ? row : [...document.querySelectorAll(".je-bookmark-row")].find(({ dataset }) => dataset.row === bookmark.id);
          if (again && !again.querySelector(".je-btn-edit-row")) openForm(again, bookmark, now);
        }
      }
      row.append(form);
      return time;
    }
    function closeForm(row) {
      const form = row.querySelector(".je-btn-edit-row");
      if (!form) return false;
      const hadFocus = form.contains(document.activeElement);
      form.remove();
      if (hadFocus) row.querySelector(".btnEditBookmark")?.focus({ preventScroll: true });
      return true;
    }
    Object.assign(internal, { renderBookmarkItems, knownItem: answerOf });
  }
  install(ctx.core);
})();
})();
//# sourceMappingURL=bookmarks-library-items.js.map
