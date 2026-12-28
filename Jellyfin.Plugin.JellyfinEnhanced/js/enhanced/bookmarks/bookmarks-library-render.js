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
  var export5 = /* @__PURE__ */ sharedExport(shared, "loadBookmarks");

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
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

  // client/src/features/shared/page-chrome.ts
  var CSS_ID = "je-page-chrome-css";
  var CSS = `
.je-page-topbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; margin: 0 0 20px; }
.je-page-title { display: flex; align-items: center; gap: 10px; min-width: 0; min-height: 48px; margin: 0; font-size: 32px; font-weight: 700; line-height: 1.25; letter-spacing: normal; }
.je-page-title .material-icons.je-page-icon { font-size: 36px; opacity: 0.85; flex: none; }
.je-page-title img.je-page-icon { height: 40px; width: auto; flex: none; filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.4)); }
.je-page-name { min-width: 0; overflow-wrap: anywhere; }
.je-page-count { font-size: 17px; font-weight: 400; opacity: 0.6; }
.je-page-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; margin-inline-start: auto; }
.je-page-refresh { background: none; border: 0; cursor: pointer; color: inherit; opacity: 0.75; padding: 8px; border-radius: 50%; display: flex; align-items: center; justify-content: center; }
.je-page-refresh:hover:not([aria-disabled="true"]), .je-page-refresh:focus-visible { opacity: 1; background: color-mix(in srgb, currentColor 10%, transparent); }
.je-page-refresh[aria-disabled="true"] { cursor: default; }
.je-page-refresh .material-icons { font-size: 22px; }
.je-page-refresh.je-page-refresh-spin .material-icons { animation: je-page-spin 0.8s linear infinite; }
@keyframes je-page-spin { to { transform: rotate(360deg); } }
.je-page-state { text-align: center; padding: 32px 16px; font-size: 15px; opacity: 0.7; }
.je-page-state button { margin-top: 12px; background: none; color: inherit; border: 1px solid color-mix(in srgb, currentColor 30%, transparent); border-radius: 6px; padding: 6px 16px; cursor: pointer; font: inherit; }
.je-page-state button:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
@media (max-width: 600px) { .je-page-topbar { margin-bottom: 14px; } .je-page-title { font-size: 26px; min-height: 40px; } .je-page-title .material-icons.je-page-icon { font-size: 30px; } .je-page-title img.je-page-icon { height: 32px; } }
@media (prefers-reduced-motion: reduce) { .je-page-refresh.je-page-refresh-spin .material-icons { animation: none; } }
`;
  function ensurePageChromeCss() {
    if (document.getElementById(CSS_ID)) return;
    const style = document.createElement("style");
    style.id = CSS_ID;
    style.textContent = CSS;
    document.head.appendChild(style);
  }
  function titleHtml({ title, icon, image, count }) {
    ensurePageChromeCss();
    const picture = image ? `<img class="je-page-icon" alt="" src="${escapeHtml(image)}">` : icon ? `<span class="material-icons je-page-icon" aria-hidden="true">${escapeHtml(icon)}</span>` : "";
    const counted = count === void 0 ? "" : `<span class="je-page-count">${escapeHtml(count)}</span>`;
    return `<h1 class="je-page-title">${picture}<span class="je-page-name">${escapeHtml(title)}</span>${counted}</h1>`;
  }
  var pageHeaderHtml = (title, actions = "") => `<div class="je-page-topbar">${titleHtml(title)}<div class="je-page-actions">${actions}</div></div>`;
  function errorStateHtml(text, retryLabel, retryAttrs = "") {
    ensurePageChromeCss();
    const button = retryLabel ? `<div><button type="button" ${retryAttrs}>${escapeHtml(retryLabel)}</button></div>` : "";
    return `<div class="je-page-state" role="alert">${escapeHtml(text)}${button}</div>`;
  }

  // client/src/features/shared/tab-container.ts
  function findActiveTabContainer(helpers, selector, matches) {
    const all = matches ?? document.querySelectorAll(selector);
    for (let i = all.length - 1; i >= 0; i--) {
      const element = all[i];
      if (element instanceof HTMLElement && helpers?.isActiveTabContainer?.(element)) return element;
    }
    return null;
  }
  var KEEP_MS = 30 * 6e4;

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

  // client/src/features/shared/question.css
  var question_default = ".je-question {\n  position: fixed;\n  inset: 0;\n  z-index: 1000001; /* over Jellyfin's own windows (999999): a menu can still be open or closing */\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  background: rgba(0, 0, 0, .75);\n}\n.je-question-box {\n  box-sizing: border-box;\n  width: 90%;\n  max-width: 480px;\n  max-height: 85vh;\n  overflow-y: auto;\n  padding: 24px;\n  border-radius: 12px;\n  background: #181818;\n  color: #fff;\n  box-shadow: 0 8px 32px rgba(0, 0, 0, .8);\n}\n.je-question-title { margin: 0 0 12px; font-size: 20px; font-weight: 600; }\n.je-question-text { margin: 0; color: #ccc; line-height: 1.5; }\n.je-question-answers { display: flex; flex-wrap: wrap; gap: 12px; justify-content: flex-end; margin-top: 24px; }\n.je-question-answers button {\n  padding: 10px 20px;\n  border: 1px solid rgba(255, 255, 255, .2);\n  border-radius: 6px;\n  background: rgba(255, 255, 255, .08);\n  color: #fff;\n  font: inherit;\n  cursor: pointer;\n}\n.je-question-answers button:hover { background: rgba(255, 255, 255, .15); }\n.je-question-answers button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }\n.je-question-answers .je-question-yes { background: #b3261e; border-color: #b3261e; }\n.je-question-answers .je-question-yes:hover { background: #c9372e; }\n";

  // client/src/features/shared/question.ts
  var holdHere = (JE) => (element, closed) => {
    const close = () => {
      if (!element.isConnected) return;
      element.remove();
      release();
      closed();
    };
    const release = holdFocus(JE, element, close);
    element.querySelector("button")?.focus();
    return close;
  };
  function ask(JE, { text, accept }, hold = holdHere(JE)) {
    return new Promise((resolve) => {
      const element = document.createElement("div"), box = document.createElement("div");
      element.className = "je-question";
      box.className = "je-question-box";
      const make = (tag, className, words) => Object.assign(document.createElement(tag), { className, textContent: words });
      const answers = make("div", "je-question-answers", "");
      const no = make("button", "je-question-no", JE.t("remove_confirm_cancel")), yes = make("button", "je-question-yes", accept);
      no.type = yes.type = "button";
      answers.append(no, yes);
      box.append(make("h2", "je-question-title", accept), make("p", "je-question-text", text), answers);
      element.append(make("style", "", question_default), box);
      document.body.appendChild(element);
      let answer = false;
      const close = hold(element, () => {
        resolve(answer);
      });
      no.addEventListener("click", close);
      const isAnswer = (event) => event.detail < 2;
      yes.addEventListener("click", (event) => {
        if (isAnswer(event)) {
          answer = true;
          close();
        }
      });
      element.addEventListener("click", (event) => {
        if (event.target === element && isAnswer(event)) close();
      });
    });
  }

  // client/src/features/bookmarks/dom.ts
  function required(root, selector) {
    const element = root.querySelector(selector);
    if (!element) throw new Error("Missing bookmark control: " + selector);
    return element;
  }

  // client/src/features/bookmarks/domain.ts
  function displayBookmarks(input) {
    return Object.fromEntries(Object.entries(input ?? {}).filter((entry) => {
      const value = entry[1];
      return typeof value === "object" && value !== null && "itemId" in value && typeof value.itemId === "string" && ["name", "mediaType", "label", "tmdbId", "tvdbId", "syncedFrom"].every((key) => !Object.prototype.hasOwnProperty.call(value, key) || Reflect.get(value, key) == null || typeof Reflect.get(value, key) === "string") && "timestamp" in value && typeof value.timestamp === "number" && Number.isFinite(value.timestamp) && value.timestamp >= 0;
    }));
  }
  function normalizeMediaType(mediaType) {
    const type = (mediaType || "").toLowerCase();
    if (type === "series" || type === "episode" || type === "tvshow" || type === "tv") return "tv";
    if (type === "movie" || type === "film") return "movie";
    return "other";
  }
  function groupByItem(bookmarks) {
    const groups = /* @__PURE__ */ Object.create(null);
    for (const [id, bookmark] of Object.entries(bookmarks)) {
      const key = bookmark.itemId || bookmark.tmdbId || bookmark.tvdbId || "unknown";
      (groups[key] ?? (groups[key] = { details: bookmark, bookmarks: [], type: normalizeMediaType(bookmark.mediaType) })).bookmarks.push({ ...bookmark, id });
    }
    for (const group of Object.values(groups)) group.bookmarks.sort((a, b) => a.timestamp - b.timestamp);
    return groups;
  }

  // client/generated-shared/stub/client/src/features/bookmarks/lifetime.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/bookmarks/lifetime");
  var export0 = /* @__PURE__ */ sharedExport(shared2, "createLifetime");

  // client/src/features/bookmarks/library-render.ts
  var { ctx, getApi } = export1();
  function install(JE) {
    const lifetime = export0(ctx, "library-render");
    const internal = ctx.own.bookmarksLibrary = ctx.own.bookmarksLibrary || {};
    if (!JE?.pluginConfig?.BookmarksEnabled) return;
    const renderBookmarkItems = (...args) => {
      const fn = internal.renderBookmarkItems;
      if (!fn) throw new Error("Missing bookmark module: renderBookmarkItems");
      return fn(...args);
    };
    const showDuplicatesSyncModal = (...args) => {
      const fn = internal.showDuplicatesSyncModal;
      if (!fn) throw new Error("Missing bookmark module: showDuplicatesSyncModal");
      return fn(...args);
    };
    const logPrefix = "🪼 Jellyfin Enhanced: Bookmarks Library:";
    let rendering = null;
    let lastMountedContainer = null;
    let drawnAt = 0;
    const REDRAW_MS = 6e4;
    lifetime.keep(JE.session?.onUserChange("bookmarks-library-render-state", () => {
      rendering = asking = null;
      forget();
    }));
    let view = null;
    function forget() {
      lastMountedContainer = null;
      view = null;
    }
    function redraw() {
      const typed = view?.search.value ?? "", container = view?.container;
      forget();
      renderIfSectionExists();
      const there = view;
      if (typed && there && there.container === container) {
        there.search.value = typed;
        void there.update();
      }
    }
    lifetime.listen(document, "je:user-data-loaded", () => {
      forget();
      renderIfSectionExists();
    });
    lifetime.listen(document, "je-bookmarks-updated", () => {
      if (isDrawn(view)) void view.update();
      else {
        lastMountedContainer = null;
        renderIfSectionExists();
      }
    });
    const isDrawn = (there) => !!there && there.container.isConnected && there.container.contains(there.frame);
    let outdated = false;
    const emptyBut = (onScreen) => {
      for (const section of document.querySelectorAll(".sections.bookmarks")) if (section !== onScreen) section.replaceChildren();
    };
    lifetime.listen(window, "je:spoiler-state-changed", () => {
      const onScreen = findActiveBookmarksContainer();
      if (!isDrawn(view) || view.container !== onScreen) forget();
      outdated = onScreen !== null;
      emptyBut(onScreen);
    });
    function renderIfSectionExists(matches) {
      if (rendering || !JE.pluginConfig?.BookmarksEnabled) return;
      const container = findActiveBookmarksContainer(matches);
      if (!container) {
        if (outdated) {
          outdated = false;
          emptyBut(null);
        }
        if (Date.now() - drawnAt >= REDRAW_MS) lastMountedContainer = null;
        return;
      }
      const shouldRender = container !== lastMountedContainer || !container.hasChildNodes() || lastMountedContainer && !document.contains(lastMountedContainer);
      if (shouldRender) {
        revealSection(container);
        const mine = rendering = {};
        outdated = false;
        lastMountedContainer = container;
        drawnAt = Date.now();
        let completed = false;
        renderBookmarksLibrary(container).then(() => {
          completed = true;
        }).catch((error) => {
          console.error(`${logPrefix} Failed to render bookmarks:`, error);
        }).finally(() => {
          if (rendering !== mine) return;
          rendering = null;
          if (lastMountedContainer !== container || findActiveBookmarksContainer() !== container || completed && !container.hasChildNodes()) {
            renderIfSectionExists();
          }
        });
      }
    }
    const findActiveBookmarksContainer = (matches) => findActiveTabContainer(JE.helpers, ".sections.bookmarks", matches);
    function clear() {
      forget();
      for (const name of ["library-items", "library-modals", "library-replacements", "library-render"]) ctx.own.bookmarkLifetimes?.[name]?.cancelPending?.();
      document.querySelectorAll(".sections.bookmarks").forEach((section) => {
        section.replaceChildren();
      });
    }
    function hookViewEvents() {
      lifetime.keep(JE.core.navigation.onViewPage((_view, _element, _hash, _itemPromise, rawEvent) => {
        const e = rawEvent;
        if (!e) return;
        if (rendering) return;
        renderIfSectionExists();
      }));
    }
    function revealSection(container) {
      container.classList.remove("hide");
      container.style.removeProperty("display");
      container.style.removeProperty("visibility");
    }
    let asking = null;
    async function loadStored(container) {
      const isCurrent = lifetime.current();
      const mine = asking ?? (asking = export5(JE, getApi).finally(() => {
        if (asking === mine) asking = null;
      }));
      const loaded = await mine;
      if (!isCurrent()) return;
      if (loaded) return renderBookmarksLibrary(container);
      container.innerHTML = errorStateHtml(JE.t("page_load_failed"), JE.t("bookmark_item_retry"));
      container.querySelector("button")?.addEventListener("click", () => {
        void renderBookmarksLibrary(container);
      }, { once: true });
    }
    async function renderBookmarksLibrary(container) {
      if (JE.userConfig?.bookmarkRevision === null) {
        await loadStored(container);
        return;
      }
      const isNew = !isDrawn(view) || view.container !== container;
      if (isNew) view = createView(container);
      await view?.update(!isNew);
    }
    function createView(container) {
      const isCurrent = lifetime.current();
      const groupsNow = () => groupByItem(displayBookmarks(JE.userConfig?.bookmark?.bookmarks));
      const has = (groups2, tab) => Object.values(groups2).some((group) => group.type === tab);
      const first = groupsNow(), tabs = ["movie", "tv", "other"];
      let currentTab = normalizeMediaType(container.dataset.currentTab || "movie");
      if (!has(first, currentTab)) currentTab = tabs.find((tab) => has(first, tab)) ?? currentTab;
      const names = { movie: "bookmarks_library_tab_movies", tv: "bookmarks_library_tab_series", other: "bookmarks_library_tab_others" };
      const button = (className, icon, words) => `
      <button class="${JE.escapeHtml(className)} je-btn-footer">
        <span class="material-icons" aria-hidden="true">${JE.escapeHtml(icon)}</span>
        <span>${JE.t(words)}</span>
      </button>`;
      container.innerHTML = `
      <div class="je-bookmarks-wrapper">
        ${pageHeaderHtml({ title: JE.t("bookmarks_library_title"), icon: "bookmark", count: 0 })}
        <input type="search" class="je-bookmark-search je-input" aria-label="${JE.escapeHtml(JE.t("bookmark_search"))}" placeholder="${JE.escapeHtml(JE.t("bookmark_search"))}">
        <div class="je-bookmark-tabs">
          ${tabs.map((tab) => `<button class="je-tab" data-tab="${JE.escapeHtml(tab)}">${JE.t(names[tab])}</button>`).join("")}
        </div>
        <div class="bookmarks-container">
          <div class="je-bookmarks-empty">
            <div class="je-bookmarks-empty-icon material-icons" aria-hidden="true">bookmark_border</div>
            <div class="je-bookmarks-empty-title">${JE.t("bookmarks_library_empty_title")}</div>
            <div class="je-bookmarks-empty-hint">${JE.t("bookmarks_library_empty_hint")}</div>
          </div>
          <div class="je-bookmarks-grid" id="bookmarks-items-container"></div>
          <div class="je-bookmark-actions-footer">
            ${button("btnFindDuplicates", "merge", "bookmarks_library_button_find_duplicates")}
            ${button("btnCleanupBookmarks", "cleaning_services", "bookmarks_library_button_cleanup")}
            ${button("btnDeleteAllBookmarks je-btn-footer-delete", "delete", "bookmarks_library_button_delete_all")}
          </div>
        </div>
      </div>
    `;
      const frame = required(container, ".je-bookmarks-wrapper"), search = required(frame, ".je-bookmark-search");
      const body = required(frame, ".bookmarks-container"), grid = required(body, ".je-bookmarks-grid");
      const count = required(frame, ".je-page-count");
      const empty = required(body, ".je-bookmarks-empty"), full = [grid, required(body, ".je-bookmark-actions-footer")];
      let groups = first, isEmpty;
      const drawItems = (again = false) => renderBookmarkItems(grid, groups, currentTab, { query: search.value, again });
      function drawTab(tab) {
        currentTab = container.dataset.currentTab = tab;
        for (const button2 of frame.querySelectorAll(".je-tab")) button2.classList.toggle("active", button2.dataset.tab === tab);
      }
      drawTab(currentTab);
      search.addEventListener("input", () => {
        if (isCurrent()) void drawItems();
      });
      for (const button2 of frame.querySelectorAll(".je-tab")) button2.addEventListener("click", () => {
        if (!isCurrent()) return;
        drawTab(normalizeMediaType(button2.dataset.tab));
        void drawItems();
      });
      required(frame, ".btnFindDuplicates").addEventListener("click", () => {
        if (isCurrent()) void showDuplicatesSyncModal(displayBookmarks(JE.userConfig?.bookmark?.bookmarks));
      });
      const cleanup = required(frame, ".btnCleanupBookmarks");
      cleanup.addEventListener("click", () => {
        if (isCurrent()) void cleanUp(cleanup);
      });
      required(frame, ".btnDeleteAllBookmarks").addEventListener("click", () => {
        if (isCurrent()) void deleteAll();
      });
      return {
        container,
        frame,
        search,
        async update(again) {
          groups = groupsNow();
          count.textContent = String(Object.values(groups).reduce((sum, group) => sum + group.bookmarks.length, 0));
          const isEmptyNow = Object.keys(groups).length === 0;
          if (isEmptyNow !== isEmpty) body.replaceChildren(...isEmptyNow ? [empty] : full);
          isEmpty = isEmptyNow;
          await drawItems(again);
        }
      };
    }
    async function cleanUp(button) {
      const isCurrent = lifetime.current(), label = required(button, "span:last-child"), words = label.textContent;
      button.disabled = true;
      label.innerHTML = '<span class="material-icons" aria-hidden="true" style="animation: spin 1s linear infinite;">refresh</span>';
      try {
        const { cleaned, errors, told } = await ctx.own.bookmarks.cleanupOrphaned();
        if (isCurrent() && !told) {
          const words2 = !errors ? "bookmark_cleanup_complete" : cleaned ? "bookmark_cleanup_partly" : "bookmark_cleanup_failed";
          JE.toast(JE.t(words2, { count: Number(cleaned) }), 4e3, { failed: errors > 0 });
        }
      } catch (error) {
        console.error("Cleanup failed:", error);
        if (isCurrent()) JE.toast(JE.t("bookmark_cleanup_failed"), 3e3, { failed: true });
      } finally {
        button.disabled = false;
        label.textContent = words;
      }
    }
    async function deleteAll() {
      const isCurrent = lifetime.current();
      if (!await ask(JE, { text: JE.t("bookmark_delete_all_confirm"), accept: JE.t("bookmarks_library_button_delete_all") }, lifetime.modal) || !isCurrent()) return;
      if (await ctx.own.bookmarks.deleteAll().catch(() => false) && isCurrent()) JE.toast(JE.t("bookmark_deleted_all"), 3e3);
    }
    Object.assign(internal, {
      renderIfSectionExists,
      redraw,
      clear,
      hookViewEvents,
      renderBookmarksLibrary
    });
  }
  install(ctx.core);
})();
})();
//# sourceMappingURL=bookmarks-library-render.js.map
