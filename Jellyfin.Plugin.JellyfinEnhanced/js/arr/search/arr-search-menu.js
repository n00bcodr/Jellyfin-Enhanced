(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }

  // client/src/features/arr-search/host.ts
  function arrSearchHost() {
    var _a;
    const JE2 = window.JellyfinEnhanced;
    if (!JE2) throw new Error("arr Search loaded before Jellyfin Enhanced");
    const ctx2 = featureContext("arr-search", JE2, {
      internalSlots: ["arrSearch"],
      internalsObject: () => JE2.internals ?? (JE2.internals = {})
    });
    return { JE: JE2, ctx: ctx2, registry: (_a = ctx2.own).arrSearch ?? (_a.arrSearch = {}) };
  }
  function arrSearchRuntime() {
    const access = arrSearchHost();
    if (!hasCore(access.registry)) throw new Error("arr Search: arr-search-core.js must load first");
    return { ...access, runtime: access.registry };
  }
  var hasCore = (registry) => typeof registry.openDialog === "function";
  var LOG = "🪼 Jellyfin Enhanced [arr Search]:";

  // client/src/features/shared/about-to-press.ts
  var REST_MS = { pointer: 60, focus: 200 };
  function aboutToPress(row, ask) {
    let resting;
    let still = null;
    const at = (event) => `${event.clientX},${event.clientY}`;
    const rest = (ms) => {
      window.clearTimeout(resting);
      resting = window.setTimeout(ask, ms);
    };
    const leave = () => {
      window.clearTimeout(resting);
      still = null;
    };
    row.addEventListener("pointerenter", (event) => {
      still = at(event);
    });
    row.addEventListener("pointermove", (event) => {
      if (still === null || still === at(event) && !event.movementX && !event.movementY) return;
      still = null;
      rest(REST_MS.pointer);
    });
    row.addEventListener("focus", () => {
      rest(REST_MS.focus);
    });
    row.addEventListener("pointerdown", () => {
      leave();
      ask();
    });
    row.addEventListener("pointerleave", leave);
    row.addEventListener("blur", leave);
  }

  // client/src/features/shared/item-menu.ts
  var plainId = (id) => String(id ?? "").replace(/-/g, "").toLowerCase();
  function pageItemType(page, itemId) {
    const button = page?.querySelector(".btnPlaystate[data-id][data-type]");
    if (!page || !button) return null;
    const shown = plainId(button.dataset.id);
    const versions = () => [...page.querySelectorAll("select.selectSource option")].map((option) => plainId(option.value));
    return shown === itemId || versions().includes(itemId) && versions().includes(shown) ? button.dataset.type || null : null;
  }
  function leavesHeld(event, opener) {
    const { target } = event;
    if (event.type !== "click" || !opener || !(target instanceof Element)) return false;
    return !!target.closest(".btnToggleContextMenu") || !opener.matches('[data-action="menu"], .btnMoreCommands') && !opener.contains(target) && !target.closest(".actionSheet, .dialogContainer");
  }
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
  function addMenuRows(scroller, rows, anchor) {
    const sheet = sheetOf(scroller);
    if (sheet?.dataset[ON_SCREEN]) {
      const top = parseFloat(sheet.style.top), height = sheet.offsetHeight;
      sheet.style.maxHeight = `${Math.max(height, Number.isFinite(top) ? lowest() - top : 0)}px`;
      sheet.style.width = `${sheet.offsetWidth}px`;
      if (!Number.isFinite(top)) scroller.style.maxHeight = `${scroller.offsetHeight}px`;
      scroller.append(...rows);
      return;
    }
    if (anchor) anchor.before(...rows);
    else scroller.append(...rows);
    fitMenu(scroller);
  }

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE2, feature) {
    let started = false;
    return JE2.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/src/features/arr-search/core/item-id.ts
  function normalizeItemId(id) {
    const clean = String(id ?? "").replace(/-/g, "").toLowerCase();
    return /^[0-9a-f]{32}$/.test(clean) ? clean : null;
  }

  // client/src/features/arr-search/menu/item-press.ts
  function routeItemId() {
    const query = window.location.hash.split("?")[1] ?? window.location.search.slice(1);
    return normalizeItemId(new URLSearchParams(query).get("id"));
  }
  var versionId = (page) => normalizeItemId(page.querySelector(".selectSource")?.value) ?? routeItemId();
  function createPressTracker(ctx2, runtime2) {
    const JE2 = ctx2.core;
    let latest = null;
    const routeNow = () => runtime2.routeKey(window.location.href);
    async function readType(itemId) {
      try {
        const item = await JE2.helpers?.getItemCached?.(itemId);
        return typeof item === "object" && item !== null && "Type" in item && typeof item.Type === "string" ? item.Type : null;
      } catch {
        return null;
      }
    }
    function pressOf(event) {
      if (event.type === "command" && !(event instanceof CustomEvent && event.detail?.command === "menu")) return void 0;
      const { target } = event;
      if (!(target instanceof Element) || target.closest(".actionSheet, .dialogContainer, .je-as-backdrop")) return void 0;
      const common = { at: Date.now(), epoch: runtime2.epoch(), route: routeNow() };
      const more = target.closest(".btnMoreCommands");
      const page = more?.closest("#itemDetailPage");
      if (more && page) {
        const itemId2 = versionId(page);
        if (!itemId2) return null;
        const type = pageItemType(page, itemId2);
        const item = !type && runtime2.searchEnabled() && runtime2.isAdmin() ? readType(itemId2) : null;
        return { ...common, itemId: itemId2, type, item, opener: more, page };
      }
      const byClick = event.type === "click";
      const trigger = byClick ? target.closest('button[data-action="menu"]') : target;
      if (!trigger) return void 0;
      const card = trigger.closest(".card[data-id], .listItem[data-id], [data-id][data-type]");
      const itemId = normalizeItemId(card?.dataset.id);
      if (!card || !itemId) return byClick ? null : void 0;
      return { ...common, itemId, type: card.dataset.type ?? null, item: null, opener: byClick && trigger instanceof HTMLElement ? trigger : card, page: null };
    }
    const sameVersion = (press) => !press.page || press.page.isConnected && versionId(press.page) === press.itemId;
    return {
      routeNow,
      sameVersion,
      /** Take note of an event; the press it made, null when it was on an item of no use, undefined when it was no press. */
      capture(event) {
        const press = pressOf(event);
        if (press !== void 0) latest = press;
        return press;
      },
      /**
       * Whether an action still belongs to what the user did: no newer press, the same page and version, and the same
       * user signed in.
       */
      isCurrent: (press) => press === latest && routeNow() === press.route && sameVersion(press) && runtime2.isCurrent(press.epoch),
      /**
       * Drop the press: another Home or library tab is shown (the address does not change for that), so a row action
       * still waiting for the dialogs came from a card that is gone.
       */
      forget() {
        latest = null;
      }
    };
  }

  // client/src/features/shared/dom.ts
  function createCustomElement(tag, is) {
    const create = document.createElement;
    const element = create.call(document, tag, is);
    if (element.getAttribute("is") !== is) element.setAttribute("is", is);
    return element;
  }

  // client/src/features/arr-search/menu/sheet.ts
  var ITEM_ROWS = [
    "addtocollection",
    "addtoplaylist",
    "share",
    "edit",
    "editimages",
    "editsubtitles",
    "identify",
    "moremediainfo",
    "refresh",
    "delete",
    "download",
    "copy-stream",
    "playallfromhere",
    "queueallfromhere",
    "resume",
    "play",
    "queue",
    "shuffle",
    "instantmix",
    "multiSelect",
    "removefromcollection"
  ].map((id) => `[data-id="${id}"]`).join(", ");
  var ANCHOR = '[data-id^="je-maintainerr-"], [data-id="je-media-tags"], [data-id="share"]';
  var SHEET = ".actionSheet, .actionSheetScroller, .dialogContainer";
  var MULTI_SELECT = '[data-id="selectall"]';
  var isItemMenu = (scroller) => scroller.querySelector(ITEM_ROWS) !== null;
  var isMultiSelect = (scroller) => scroller.querySelector(MULTI_SELECT) !== null;
  var multiSelectOnScreen = () => document.querySelector(`.actionSheetScroller ${MULTI_SELECT}`) !== null;
  function activeScroller() {
    const scrollers = [...document.querySelectorAll(".actionSheetScroller")].reverse();
    return scrollers.find((scroller) => scroller.offsetParent !== null || scroller.getClientRects().length > 0) ?? scrollers[0] ?? null;
  }
  function touchesSheet(mutations) {
    return mutations.some(({ target, addedNodes }) => target instanceof Element && target.closest(SHEET) !== null || [...addedNodes].some((node) => node instanceof Element && (node.matches(SHEET) || node.querySelector(SHEET) !== null)));
  }
  function buildRow(ctx2, scroller, row) {
    const shared = ctx2.peer("homeRemoval")?.buildNativeActionSheetItem;
    if (shared) return shared(scroller, row);
    const button = createCustomElement("button", "emby-button");
    button.type = "button";
    const native = scroller.querySelector(".actionSheetMenuItem")?.getAttribute("class") ?? "listItem listItem-button actionSheetMenuItem";
    button.classList.add(...native.split(/\s+/).filter((name) => name && name !== "selected"));
    button.dataset.id = row.dataId;
    const icon = document.createElement("span");
    icon.className = "actionsheetMenuItemIcon listItemIcon listItemIcon-transparent material-icons";
    icon.classList.add(row.icon);
    icon.setAttribute("aria-hidden", "true");
    const label = document.createElement("div");
    label.className = "listItemBodyText actionSheetItemText";
    label.textContent = row.text;
    const body = document.createElement("div");
    body.className = "listItemBody actionsheetListItemBody";
    body.append(label);
    button.append(icon, body);
    return button;
  }
  function addRows(ctx2, scroller, rows) {
    addMenuRows(scroller, rows, scroller.querySelector(ANCHOR));
    const last = rows[rows.length - 1];
    if (last) ctx2.peer("homeRemoval")?.fitRemoveItemToMenu?.(last, scroller);
  }

  // client/src/features/arr-search/menu/menu.ts
  var ROWS = Object.freeze({ search: "je-arr-search", interactive: "je-arr-interactive", manage: "je-arr-manage" });
  var ROW_SELECTOR = Object.values(ROWS).map((id) => `[data-id="${id}"]`).join(", ");
  var PRESS_TTL_MS = 5e3;
  function createMenu(ctx2, runtime2) {
    const JE2 = ctx2.core;
    const presses = createPressTracker(ctx2, runtime2);
    let waiting = null;
    const pressOfRow = /* @__PURE__ */ new WeakMap();
    let scheduled = false;
    const allowed = (kind) => runtime2.isAdmin() && (kind === "manage" ? runtime2.manageEnabled() : runtime2.searchEnabled());
    async function openDialog(kind, itemId, opener, stillWanted = () => true) {
      const epoch = runtime2.epoch();
      const route = presses.routeNow();
      const wanted = () => runtime2.isCurrent(epoch) && presses.routeNow() === route && allowed(kind) && stillWanted();
      if (!wanted()) return false;
      try {
        await JE2.loader?.ensure?.(["arr-search-dialogs"]);
      } catch (error) {
        console.warn(LOG, "could not load the dialogs:", error);
        if (runtime2.isCurrent(epoch)) runtime2.toast(JE2.t("unknown_error"), "error", { fallback: true });
        return false;
      }
      if (!wanted()) return false;
      const open = kind === "manage" ? runtime2.openManage : runtime2.openInteractive;
      if (!open) {
        console.warn(LOG, `the ${kind} dialog is not available`);
        runtime2.toast(JE2.t("unknown_error"), "error", { fallback: true });
        return false;
      }
      void open(itemId, opener?.isConnected ? opener : null);
      return true;
    }
    function onRowClick(row, kind) {
      const press = pressOfRow.get(row);
      if (!press || !row.isConnected || !presses.isCurrent(press)) return;
      window.setTimeout(() => {
        if (!presses.isCurrent(press) || !allowed(kind)) return;
        if (kind === "search") void runtime2.runAutoSearch(press.itemId);
        else void openDialog(kind, press.itemId, press.opener, () => presses.isCurrent(press));
      }, 0);
    }
    function askAhead(row, kind) {
      const press = pressOfRow.get(row);
      if (!press || !row.isConnected || !presses.isCurrent(press) || !allowed(kind)) return;
      JE2.loader?.ensure?.(["arr-search-dialogs"]).catch(() => {
      });
      runtime2.aboutToOpen(press.itemId, kind === "manage");
    }
    function planRows(type) {
      const service = runtime2.serviceForType(type);
      if (!service || !runtime2.serviceConfigured(service)) return [];
      const name = { service: runtime2.serviceLabel(service) };
      const rows = [{ kind: "search", icon: "search", text: JE2.t("arr_search_action_search", name) }];
      if (runtime2.supportsInteractive(type)) rows.push({ kind: "interactive", icon: "travel_explore", text: JE2.t("arr_search_action_interactive") });
      if (runtime2.manageEnabled()) rows.push({ kind: "manage", icon: "dns", text: JE2.t("arr_search_action_manage", name) });
      return rows;
    }
    async function inject() {
      const scroller = activeScroller();
      if (!scroller) return;
      noteMenu(scroller);
      const rows = () => [...scroller.querySelectorAll(ROW_SELECTOR)];
      if (isMultiSelect(scroller)) {
        for (const row of rows()) row.remove();
        return;
      }
      const press = waiting;
      if (!press) return;
      if (Date.now() - press.at > PRESS_TTL_MS || !runtime2.isCurrent(press.epoch)) {
        waiting = null;
        return;
      }
      for (const row of rows()) if (row.dataset.jeItemId !== press.itemId) row.remove();
      if (!isItemMenu(scroller)) return;
      const existing = rows();
      if (existing.length || !allowed("search")) {
        for (const row of existing) pressOfRow.set(row, press);
        waiting = null;
        return;
      }
      const type = press.type ?? await press.item;
      if (waiting !== press) return;
      if (!scroller.isConnected || !runtime2.isCurrent(press.epoch)) return;
      waiting = null;
      if (!type || !presses.sameVersion(press)) return;
      addRows(ctx2, scroller, planRows(type).map(({ kind, icon, text }) => {
        const row = buildRow(ctx2, scroller, { dataId: ROWS[kind], icon, text });
        row.dataset.jeItemId = press.itemId;
        pressOfRow.set(row, press);
        row.addEventListener("click", () => {
          onRowClick(row, kind);
        });
        if (kind !== "search") aboutToPress(row, () => {
          askAhead(row, kind);
        });
        return row;
      }));
    }
    function schedule() {
      if (scheduled) return;
      scheduled = true;
      window.requestAnimationFrame(() => {
        scheduled = false;
        inject().catch((error) => {
          console.warn(LOG, "could not add the rows to the item menu:", error);
        });
      });
    }
    const dropRows = (gone) => {
      for (const kind of Object.keys(ROWS)) if (gone(kind)) document.querySelectorAll(`[data-id="${ROWS[kind]}"]`).forEach((row) => {
        row.remove();
      });
    };
    const lifecycle = JE2.core.lifecycle.register("arr-search-item-menu");
    liveFeature(JE2, {
      name: "arr-search-menu",
      config: ["ArrSearchEnabled", "ArrSearchManageEnabled"],
      enabled: runtime2.searchEnabled,
      start(undo) {
        lifecycle.teardown();
        undo(lifecycle);
        undo(() => {
          waiting = null;
          dropRows(() => true);
        });
        for (const type of ["click", "contextmenu", "command"]) {
          lifecycle.addListener(document, type, (event) => {
            const press = presses.capture(event);
            if (press !== void 0) waiting = press;
            else if (leavesHeld(event, waiting?.opener)) waiting = null;
          }, true);
        }
        lifecycle.addListener(document, "beforetabchange", () => {
          presses.forget();
          waiting = null;
        }, true);
        const sheets = JE2.core.dom?.onBodyMutation?.("arr-search-item-menu", (mutations) => {
          if (!scheduled && touchesSheet(mutations) && (waiting || multiSelectOnScreen())) schedule();
        }, { priority: 1, outsideCards: true });
        undo(() => {
          sheets?.unsubscribe();
        });
        return () => {
          dropRows((kind) => !allowed(kind));
        };
      }
    })();
    JE2.session?.onUserChange("arr-search-item-menu", () => {
      waiting = null;
    });
    return {
      inject,
      ROWS,
      runAutoSearch: (itemId) => runtime2.runAutoSearch(itemId),
      openInteractive: (itemId, opener = null) => openDialog("interactive", itemId, opener),
      openManage: (itemId, opener = null) => openDialog("manage", itemId, opener)
    };
  }

  // client/src/features/arr-search/menu/menu-entry.ts
  var { JE, ctx, runtime } = arrSearchRuntime();
  JE.arrSearch = createMenu(ctx, runtime);
})();
})();
//# sourceMappingURL=arr-search-menu.js.map
