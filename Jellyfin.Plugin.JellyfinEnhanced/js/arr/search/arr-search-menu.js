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
  function showsAnother(page, itemId) {
    return !!page.querySelector(".btnPlaystate[data-id]") && !pageItemType(page, itemId);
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

  // client/src/features/shared/host.ts
  function client() {
    const host = window;
    if (!host.ApiClient) throw new Error("Jellyfin ApiClient unavailable");
    return host.ApiClient;
  }

  // client/src/features/shared/menu-turns.ts
  var ANSWER_MS = 3e4;
  function createMenuTurns() {
    let presses = [], pressing = null;
    let tap = null;
    const sure = /* @__PURE__ */ new WeakMap();
    const inPress = () => pressing?.event.eventPhase ? pressing.press : null;
    const waiting = () => presses = presses.filter(({ until }) => until === null || until > Date.now());
    function hear(client2) {
      if (tap?.client === client2) return;
      hearNoMore();
      const ask = client2.getItem, own = Object.getOwnPropertyDescriptor(client2, "getItem");
      const pass = (userId, itemId) => {
        const answer = ask.call(client2, userId, itemId), press = inPress();
        if (press && (pressing?.page || press.title === itemId.replace(/-/g, "").toLowerCase())) {
          if (!press.reads++) press.until = null;
          press.open++;
          answer.then(
            () => {
              press.open--;
              press.until ?? (press.until = Date.now() + ANSWER_MS);
            },
            () => {
              press.open--;
              if (!--press.reads && press.until === null) presses = presses.filter((other) => other !== press);
            }
          );
        }
        return answer;
      };
      client2.getItem = pass;
      tap = { client: client2, own, pass };
    }
    function hearNoMore() {
      if (tap?.client.getItem !== tap?.pass) return;
      if (tap?.own) Object.defineProperty(tap.client, "getItem", tap.own);
      else if (tap) Reflect.deleteProperty(tap.client, "getItem");
      tap = null;
    }
    return {
      /** A click or a menu command, and what it was on: noted when a menu comes of it. */
      heard(event, on) {
        const { target } = event, page = target instanceof Element && !!target.closest(".btnMoreCommands");
        if (event.type === "command" ? !on || page : event.type !== "click" || !(target instanceof Element) || !!target.closest(".card")?.querySelector(".itemSelectionPanel") || on === void 0 && !target.closest(".btnToggleContextMenu")) return;
        const press = { title: on?.itemId ?? "", until: Date.now() + ANSWER_MS, reads: 0, open: page || on?.opener?.closest('[data-playlistid], [data-type="Playlist"]') ? 1 : 0 };
        waiting().push(press);
        pressing = on || page ? { press, event, page } : null;
        if (pressing) hear(client());
      },
      /** Whether a menu, or the one of `title`, may still come. */
      waits(title) {
        return waiting().some((press) => title === void 0 || press.title === title);
      },
      /** This menu is here: whether it is known to be the one of `title`, the one pressed last. */
      came(menu, title) {
        let known = sure.get(menu);
        if (known === void 0) {
          const all = waiting(), ready = all.filter(({ until }) => until !== null);
          known = ready.length ? ready.every((press) => press.title !== null && press.title === title) : !all.length;
          sure.set(menu, known);
          const mixed = ready.some((press) => press.title !== ready[0]?.title), done = mixed ? ready.pop() : ready.shift();
          presses = all.filter((press) => press !== done && (!press.reads || press.open));
          if (mixed) for (const press of ready) press.title = null;
        }
        return known;
      },
      /** Nothing is waited for any more, and nothing listened to. */
      forget() {
        presses = [];
        pressing = null;
        hearNoMore();
      }
    };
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
        if (!itemId2 || showsAnother(page, itemId2)) return null;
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
    const turns = createMenuTurns();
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
      const menu = isItemMenu(scroller), sure = !menu || turns.came(scroller, waiting?.itemId);
      if (!sure && !(waiting && turns.waits(waiting.itemId))) waiting = null;
      const press = sure ? waiting : null;
      if (!press) return;
      if (Date.now() - press.at > PRESS_TTL_MS || !presses.isCurrent(press)) {
        waiting = null;
        return;
      }
      for (const row of rows()) if (row.dataset.jeItemId !== press.itemId) row.remove();
      if (!menu) return;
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
      if (!type || !presses.isCurrent(press)) return;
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
          turns.forget();
          dropRows(() => true);
        });
        for (const type of ["click", "contextmenu", "command"]) {
          lifecycle.addListener(document, type, (event) => {
            const press = presses.capture(event);
            if (allowed("search")) turns.heard(event, press);
            if (press !== void 0) waiting = press;
            else if (leavesHeld(event, waiting?.opener)) waiting = null;
          }, true);
        }
        lifecycle.addListener(document, "beforetabchange", () => {
          presses.forget();
          waiting = null;
        }, true);
        const sheets = JE2.core.dom?.onBodyMutation?.("arr-search-item-menu", (mutations) => {
          if (!scheduled && touchesSheet(mutations) && (waiting || turns.waits() || multiSelectOnScreen())) schedule();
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
      turns.forget();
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
