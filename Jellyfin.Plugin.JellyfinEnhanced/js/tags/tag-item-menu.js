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

  // client/generated-shared/stub/client/src/features/media-tags/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/media-tags/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "apiClient");
  var export2 = /* @__PURE__ */ sharedExport(shared, "mediaTagsContext");
  var export5 = /* @__PURE__ */ sharedExport(shared, "tagRuntimeHost");

  // client/generated-shared/stub/client/src/features/media-tags/pipeline/dto.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/media-tags/pipeline/dto");
  var export52 = /* @__PURE__ */ sharedExport(shared2, "isRecord");
  var export14 = /* @__PURE__ */ sharedExport(shared2, "text");

  // client/src/features/media-tags/pipeline/state.ts
  var MEDIA_TYPES = /* @__PURE__ */ new Set(["Movie", "Episode", "Series", "Season", "BoxSet", "Video"]);
  var TAG_SETTING_KEYS = ["qualityTagsEnabled", "genreTagsEnabled", "ratingTagsEnabled", "ageRatingTagsEnabled", "statusTagsEnabled", "languageTagsEnabled", "awardsTagsEnabled", "logoTagsEnabled", "customTagsEnabled"];
  var isMediaType = (type) => typeof type === "string" && MEDIA_TYPES.has(type);
  var OVERLAYS = ["quality", "rating", "genre", "language", "age-rating", "status", "awards", "logo", "custom"];
  var TAGGED_ATTRIBUTES = OVERLAYS.map((name) => `data-je-${name}-tagged`);

  // client/src/features/shared/dom.ts
  function createCustomElement(tag, is) {
    const create = document.createElement;
    const element = create.call(document, tag, is);
    if (element.getAttribute("is") !== is) element.setAttribute("is", is);
    return element;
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

  // client/src/features/media-tags/editor/tag-item-menu.ts
  function createItemMenu(JE, alsoCapture) {
    const DATA_ID = "je-media-tags";
    const CONTEXT_TTL_MS = 5e3;
    const ITEM_ROWS = ["addtocollection", "addtoplaylist", "share", "edit", "editimages", "editsubtitles", "identify", "moremediainfo", "refresh", "delete", "download", "copy-stream", "playallfromhere", "queueallfromhere", "resume", "play", "queue", "shuffle", "instantmix", "multiSelect", "removefromcollection"];
    const ITEM_ROW_SELECTOR = ITEM_ROWS.map((id) => `[data-id="${id}"]`).join(", ");
    const featureCtx = export2(JE);
    let context = null;
    function detailItemId() {
      const query = window.location.hash.split("?")[1] || window.location.search.slice(1) || "";
      const id = new URLSearchParams(query).get("id");
      return id ? JE.core.tagLook?.normalizeId(id) || null : null;
    }
    async function readItem(itemId) {
      try {
        return await (JE.helpers?.getItemCached?.(itemId) ?? export0().getItem(export0().getCurrentUserId(), itemId));
      } catch {
        return null;
      }
    }
    function capture(e) {
      alsoCapture?.(e);
      if (leavesHeld(e, context?.opener)) context = null;
      const el = e.target instanceof Element ? e.target : null;
      if (!el || el.closest(".actionSheet, .dialogContainer, .je-tie-backdrop")) return;
      const more = el.closest(".btnMoreCommands");
      if (more && more.closest("#itemDetailPage")) {
        const itemId2 = detailItemId();
        if (!itemId2) {
          context = null;
          return;
        }
        const type = pageItemType(more.closest("#itemDetailPage"), itemId2);
        context = { itemId: itemId2, type, item: type ? null : readItem(itemId2), opener: more, ts: Date.now() };
        return;
      }
      const button = e.type === "contextmenu" ? el : el.closest('button[data-action="menu"]');
      if (!button) return;
      const card = button.closest(".card[data-id], .listItem[data-id], [data-id][data-type]");
      const itemId = card ? JE.core.tagLook?.normalizeId(card.dataset.id || "") : null;
      if (!itemId) {
        if (e.type !== "contextmenu") context = null;
        return;
      }
      context = { itemId, type: card?.dataset.type || null, item: null, opener: e.type !== "contextmenu" && button instanceof HTMLElement ? button : card, ts: Date.now() };
    }
    function activeScroller() {
      const scrollers = document.querySelectorAll(".actionSheetScroller");
      for (let i = scrollers.length - 1; i >= 0; i--) {
        const el = scrollers[i];
        if (el && (el.offsetParent !== null || el.getClientRects().length)) return el;
      }
      return scrollers[scrollers.length - 1] || null;
    }
    function buildRow(scroller) {
      const shared3 = featureCtx.peer("homeRemoval")?.buildNativeActionSheetItem;
      if (typeof shared3 === "function") return shared3(scroller, { dataId: DATA_ID, icon: "local_offer", text: JE.t("common_media_tags") });
      const ref = scroller.querySelector(".actionSheetMenuItem");
      const button = createCustomElement("button", "emby-button");
      button.type = "button";
      button.className = (ref?.getAttribute("class") || "listItem listItem-button actionSheetMenuItem").replace(/\bselected\b/g, "").replace(/\s+/g, " ").trim();
      button.dataset.id = DATA_ID;
      const icon = document.createElement("span");
      icon.className = "actionsheetMenuItemIcon listItemIcon listItemIcon-transparent material-icons local_offer";
      icon.setAttribute("aria-hidden", "true");
      const body = document.createElement("div");
      body.className = "listItemBody actionsheetListItemBody";
      const text = document.createElement("div");
      text.className = "listItemBodyText actionSheetItemText";
      text.textContent = JE.t("common_media_tags");
      body.appendChild(text);
      button.append(icon, body);
      return button;
    }
    function fetchAhead(group) {
      if (navigator.connection?.saveData) return;
      JE.loader?.ensure([group], { pace: "background", prefetch: true }).catch(() => void 0);
    }
    async function openEditor(itemId, options) {
      const epoch = JE.session?.getEpoch(), page = window.location.href;
      try {
        await JE.loader?.ensure(["tag-item-editor"]);
        if (epoch !== JE.session?.getEpoch() || page !== window.location.href) return;
        if (!JE.tagItemEditor) throw new Error("its code did not arrive");
        await JE.tagItemEditor.open(itemId, options);
      } catch (err) {
        console.warn("🪼 Jellyfin Enhanced [TagLook]: could not open the item editor:", err);
        JE.toast?.(JE.t("panel_media_tags_load_failed"), void 0, { failed: true });
      }
    }
    async function inject() {
      const scroller = activeScroller();
      if (!scroller) return;
      noteMenu(scroller);
      const existing = scroller.querySelector(`[data-id="${DATA_ID}"]`);
      if (scroller.querySelector('[data-id="selectall"]')) context = null;
      const ctx = context;
      if (!scroller.querySelector(ITEM_ROW_SELECTOR) || !ctx || Date.now() - ctx.ts > CONTEXT_TTL_MS) {
        if (existing && (!ctx || existing.dataset.jeItemId !== ctx.itemId)) existing.remove();
        return;
      }
      if (existing?.dataset.jeItemId === ctx.itemId) return;
      existing?.remove();
      let type = ctx.type;
      let item = null;
      if (!type && ctx.item) {
        const read = await ctx.item;
        item = export52(read) ? read : null;
        type = export14(item?.Type);
        if (context !== ctx || !scroller.isConnected) return;
      }
      context = null;
      if (!isMediaType(type) || !TAG_SETTING_KEYS.some((key) => JE.currentSettings?.[key] === true)) return;
      if (scroller.querySelector(`[data-id="${DATA_ID}"]`)) return;
      const row = buildRow(scroller);
      row.dataset.jeItemId = ctx.itemId;
      const opener = ctx.opener;
      const itemId = ctx.itemId;
      row.addEventListener("click", () => {
        setTimeout(() => {
          void openEditor(itemId, { opener, ...item ? { item } : {} });
        }, 0);
      });
      for (const near2 of ["pointerenter", "pointerdown", "focus"]) row.addEventListener(near2, () => {
        fetchAhead("settings-media-tags");
      }, { once: true, passive: true });
      addMenuRows(scroller, [row], scroller.querySelector('[data-id="share"]'));
      fetchAhead("tag-item-editor");
    }
    let scheduled = false;
    const SHEET_SELECTOR = ".actionSheet, .actionSheetScroller, .dialogContainer";
    function touchesSheet(mutations) {
      for (const m of mutations) {
        if (m.target instanceof Element && m.target.closest(SHEET_SELECTOR)) return true;
        for (const node of m.addedNodes) {
          if (node instanceof Element && (node.matches(SHEET_SELECTOR) || node.querySelector(SHEET_SELECTOR))) return true;
        }
      }
      return false;
    }
    document.addEventListener("click", capture, true);
    document.addEventListener("contextmenu", capture, true);
    JE.core.dom?.onBodyMutation?.("tag-item-menu", (mutations) => {
      if (scheduled || !context || !touchesSheet(mutations)) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        inject().catch((err) => console.warn("🪼 Jellyfin Enhanced [TagLook]: could not add Media Tags to the item menu:", err));
      });
    }, { priority: 1, outsideCards: true });
    JE.session?.onUserChange?.("tag-item-menu", () => {
      context = null;
    });
    JE.tagItemMenu = { inject, DATA_ID };
  }

  // client/src/features/media-tags/second-press.ts
  var DOUBLE_MS = 500;
  var NEAR_PX = 40;
  var KEYS = /* @__PURE__ */ new Set(["Enter", " ", "GamepadA"]);
  var XBOX_A = 195;
  var LONGEST_DOUBLE_MS = 1e3;
  var near = (a, b) => Math.abs(a.x - b.x) < NEAR_PX && Math.abs(a.y - b.y) < NEAR_PX;
  var drop = (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  function holdKeys(root, soon) {
    let dropped = "";
    root.addEventListener("keydown", (event) => {
      const { key, repeat, target } = event;
      dropped = "";
      if (!(KEYS.has(key) || event.keyCode === XBOX_A) || key === " " && target instanceof Element && target.matches("input, textarea, select")) return;
      if (!soon() && !(repeat && key !== " ")) return;
      dropped = key;
      drop(event);
    }, true);
    root.addEventListener("keyup", (event) => {
      if (event.key === dropped) drop(event);
    }, true);
  }
  function dropSecondHalf(at) {
    const pressed = Date.now();
    const onClick = (event) => {
      if (event.detail > 0 && near(at, { x: event.clientX, y: event.clientY }) && (event.detail > 1 || Date.now() - pressed < DOUBLE_MS)) drop(event);
    };
    window.addEventListener("click", onClick, true);
    setTimeout(() => {
      window.removeEventListener("click", onClick, true);
    }, LONGEST_DOUBLE_MS);
  }
  function guardWindow(root) {
    const opened = Date.now(), soon = () => Date.now() - opened < DOUBLE_MS;
    let click = null;
    holdKeys(root, soon);
    root.addEventListener("click", (event) => {
      if (event.detail > 0 && soon()) {
        drop(event);
        return;
      }
      click = event;
      setTimeout(() => {
        if (click === event) click = null;
      });
    }, true);
    return () => {
      if (click && click.detail > 0) dropSecondHalf({ x: click.clientX, y: click.clientY });
    };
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
    return key === "Escape" || key === "BrowserBack" || key === "GoBack" || code === 27 || code === 10009 || code === 461;
  }

  // client/src/features/shared/focus-keeper.ts
  var TIMES = 100;
  var WITHIN_MS = 1e3;
  function focusKeeper(takeBack) {
    let taking = false, since = -Infinity, times = 0;
    return {
      get taking() {
        return taking;
      },
      take() {
        if (taking) return;
        const now = performance.now();
        if (now - since > WITHIN_MS) {
          since = now;
          times = 0;
        }
        if (++times > TIMES) return;
        taking = true;
        try {
          takeBack();
        } finally {
          taking = false;
        }
      }
    };
  }

  // client/src/features/media-tags/editor/dialog-focus.ts
  function closeOnBack(event, close, ui) {
    if (!isTvBackKey(event)) return;
    event.preventDefault();
    event.stopPropagation();
    close();
    ui?.swallowTvBack?.();
  }
  function holdFocus(backdrop, dialog, focusables, ui) {
    dialog.classList.add("focuscontainer");
    pressOnce();
    const focus = focusKeeper(() => {
      ((ui?.isTvLayout?.() ? focusables()[0] : null) ?? dialog).focus({ preventScroll: true });
    });
    const onFocusIn = (e) => {
      if (backdrop.isConnected && !(e.target instanceof Node && backdrop.contains(e.target))) focus.take();
    };
    const onKeydown = (e) => {
      if (e.key !== "Tab") return;
      const list = focusables();
      if (!list.length) return;
      e.stopPropagation();
      const focused = document.activeElement;
      const at = focused instanceof HTMLElement ? list.indexOf(focused) : -1;
      const outside = !dialog.contains(focused);
      if (e.shiftKey ? at > 0 : at !== list.length - 1 && !outside) return;
      e.preventDefault();
      list[e.shiftKey ? list.length - 1 : 0]?.focus();
    };
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("keydown", onKeydown, true);
    return () => {
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("keydown", onKeydown, true);
    };
  }

  // client/src/features/media-tags/editor/maintainerr-item-menu.css
  var maintainerr_item_menu_default = ".je-mt-backdrop{position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,.6);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;padding:16px;animation:je-mt-fade .15s ease}\n@keyframes je-mt-fade{from{opacity:0}to{opacity:1}}\n.je-mt-dialog{--je-mt-accent:#00a4dc;background:linear-gradient(180deg,#252a2f,#1b1f23);color:#fff;border:1px solid rgba(255,255,255,.08);border-radius:16px;padding:20px 22px 18px;max-width:460px;width:100%;box-shadow:0 18px 60px rgba(0,0,0,.65);font-size:15px;animation:je-mt-pop .18s ease}\n@keyframes je-mt-pop{from{transform:translateY(8px) scale(.98);opacity:0}to{transform:none;opacity:1}}\n.je-mt-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px}\n.je-mt-title{margin:0;font-size:1.3em;font-weight:600;display:flex;align-items:center;gap:12px}\n.je-mt-logo{width:34px;height:34px;object-fit:contain;flex:none}\n.je-mt-x{background:none;border:none;color:inherit;opacity:.65;cursor:pointer;border-radius:50%;width:34px;height:34px;display:flex;align-items:center;justify-content:center;padding:0}\n.je-mt-x:hover,.je-mt-x:focus-visible{opacity:1;background:rgba(255,255,255,.1);outline:none}\n.je-mt-current{display:flex;align-items:center;gap:12px;padding:12px 14px;border-radius:12px;background:rgba(255,255,255,.06);margin-bottom:16px}\n.je-mt-current .material-icons{color:var(--je-mt-accent);font-size:26px}\n.je-mt-hint{margin:0;font-weight:600}\n.je-mt-when{opacity:.7;font-size:.9em;margin-top:2px}\n.je-mt-section{margin-bottom:16px}\n.je-mt-quick{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}\n.je-mt-button{border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.07);color:inherit;border-radius:10px;padding:9px 12px;cursor:pointer;font:inherit;display:inline-flex;align-items:center;justify-content:center;gap:6px;transition:background .15s,border-color .15s,transform .1s}\n.je-mt-button:hover,.je-mt-button:focus-visible{background:rgba(255,255,255,.16);outline:none}\n.je-mt-button:active{transform:scale(.97)}\n.je-mt-day{border-radius:999px;padding:9px 6px;font-weight:600;background:color-mix(in srgb,var(--je-mt-accent) 18%,transparent);border-color:color-mix(in srgb,var(--je-mt-accent) 45%,transparent)}\n.je-mt-day:hover,.je-mt-day:focus-visible{background:color-mix(in srgb,var(--je-mt-accent) 38%,transparent)}\n.je-mt-primary{background:var(--je-mt-accent);border-color:transparent;color:var(--je-mt-on-accent,#fff);font-weight:600;padding:9px 16px}\n.je-mt-primary:hover,.je-mt-primary:focus-visible{filter:brightness(1.12);background:var(--je-mt-accent)}\n.je-mt-custom{display:flex;align-items:flex-end;gap:10px}\n.je-mt-custom label,.je-mt-copylabel{display:flex;flex-direction:column;gap:5px;flex:1}\n.je-mt-label,.je-mt-datelabel,.je-mt-copytext{font-size:.8em;opacity:.7;text-transform:uppercase;letter-spacing:.04em}\n.je-mt-input,.je-mt-date,.je-mt-copy{background:rgba(0,0,0,.28);color:inherit;border:1px solid rgba(255,255,255,.14);border-radius:10px;padding:9px 11px;font:inherit;width:100%;box-sizing:border-box;color-scheme:dark}\n.je-mt-input:focus,.je-mt-date:focus,.je-mt-copy:focus{border-color:var(--je-mt-accent);outline:none}\n.je-mt-preview{min-height:1.4em;margin:-4px 0 12px;text-align:center;font-size:.9em;color:var(--je-mt-accent);font-weight:600}\n@media (max-width:420px){.je-mt-quick{grid-template-columns:repeat(2,1fr)}}\n";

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

  // client/src/features/shared/host.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize first");
    return host.JellyfinEnhanced;
  }

  // client/src/features/shared/date-locale.ts
  var dateLocale = () => bridge().core?.mediaLanguage?.dateLocale?.();
  var shortDate = (date) => date.toLocaleDateString(dateLocale(), { day: "numeric", month: "short", year: "numeric" });

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE, feature) {
    let started = false;
    return JE.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/src/features/media-tags/editor/removal-states.ts
  var KEPT_MS = 6e4;
  var KEPT_AT_MOST = 50;
  function createRemovalStates(ask, source) {
    const kept = /* @__PURE__ */ new Map();
    let from = "";
    return {
      read(itemId) {
        if (source() !== from) {
          kept.clear();
          from = source();
        }
        const known = kept.get(itemId);
        if (known && Date.now() - known.at < KEPT_MS) return known.state;
        if (kept.size >= KEPT_AT_MOST) kept.clear();
        const entry = { at: Date.now(), state: ask(itemId) };
        kept.set(itemId, entry);
        entry.state.catch(() => {
          if (kept.get(itemId) === entry) kept.delete(itemId);
        });
        return entry.state;
      },
      /** What an action's answer says about the item now; null: not known, so it is asked again. */
      put(itemId, state) {
        if (state?.Supported) kept.set(itemId, { at: Date.now(), state: Promise.resolve(state) });
        else kept.delete(itemId);
      },
      forget() {
        kept.clear();
      }
    };
  }

  // client/src/features/media-tags/editor/maintainerr-item-menu.ts
  var RequestError = class extends Error {
    constructor(message, status, code = null) {
      super(message);
      this.status = status;
      this.code = code;
    }
  };
  var UNTOLD = { removal_request_failed: "reclaimerr_request_failed", removal_request_refused: "reclaimerr_request_refused" };
  function createMaintainerrMenu(JE) {
    const ROWS = Object.freeze({ mark: "je-maintainerr-mark", keep: "je-maintainerr-keep", postpone: "je-maintainerr-postpone", request: "je-maintainerr-request" });
    const ROW_SELECTOR = Object.values(ROWS).map((id) => `[data-id="${id}"]`).join(", ");
    const TYPES = /* @__PURE__ */ new Set(["Movie", "Series", "Season"]);
    const CONTEXT_TTL_MS = 5e3;
    const DAY_MS = 864e5;
    const QUICK_DAYS = [7, 14, 30, 90];
    const MAX_DAYS = 3650;
    const ITEM_ROWS = ["addtocollection", "addtoplaylist", "share", "edit", "editimages", "editsubtitles", "identify", "moremediainfo", "refresh", "delete", "download", "copy-stream", "playallfromhere", "queueallfromhere", "resume", "play", "queue", "shuffle", "instantmix", "multiSelect", "removefromcollection"];
    const ITEM_ROW_SELECTOR = ITEM_ROWS.map((id) => `[data-id="${id}"]`).join(", ");
    const LOG = "🪼 Jellyfin Enhanced [Maintainerr]:";
    const featureCtx = export2(JE);
    let context = null;
    let adminCheck = null;
    let closeChooser = null;
    function enabled() {
      return JE.pluginConfig?.MaintainerrActionsAvailable === true || JE.pluginConfig?.RemovalRequestsAvailable === true;
    }
    function exactDates() {
      return JE.pluginConfig?.LeavingSoonProvider === "reclaimerr";
    }
    function dayToIso(day) {
      const d = /* @__PURE__ */ new Date(`${day}T12:00:00`);
      return Number.isFinite(d.getTime()) ? d.toISOString() : null;
    }
    function localDay(ms, days) {
      const d = new Date(ms);
      d.setDate(d.getDate() + days);
      return `${String(d.getFullYear()).padStart(4, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }
    function isAdmin() {
      adminCheck ?? (adminCheck = Promise.resolve().then(() => export0().getCurrentUser()).then((user) => export52(user) && export52(user.Policy) && user.Policy.IsAdministrator === true).catch(() => {
        adminCheck = null;
        return false;
      }));
      return adminCheck;
    }
    function normalizeId(id) {
      const clean = String(id || "").replace(/-/g, "").toLowerCase();
      return /^[0-9a-f]{32}$/.test(clean) ? clean : null;
    }
    function detailItemId() {
      const query = window.location.hash.split("?")[1] || window.location.search.slice(1) || "";
      const id = new URLSearchParams(query).get("id");
      return id ? normalizeId(id) : null;
    }
    async function readType(itemId) {
      const item = await (JE.helpers?.getItemCached?.(itemId) ?? export0().getItem(export0().getCurrentUserId(), itemId));
      return export52(item) ? export14(item.Type) : null;
    }
    const states = createRemovalStates(
      async (itemId) => stateOf(await request("GET", `item/${itemId}`)),
      () => `${exactDates()}|${String(JE.pluginConfig?.MaintainerrActionsAvailable)}|${String(JE.pluginConfig?.RemovalRequestsAvailable)}`
    );
    async function readFacts(itemId, shownType) {
      if (!enabled() || shownType && !TYPES.has(shownType)) return null;
      const type = shownType ?? await readType(itemId);
      if (!type || !TYPES.has(type)) return null;
      const admin = await isAdmin();
      if (!admin && JE.pluginConfig?.RemovalRequestsAvailable !== true) return null;
      const state = await states.read(itemId);
      return state ? { type, admin, state } : null;
    }
    function pressed(el, anywhere) {
      if (el.closest(".actionSheet, .dialogContainer, .je-mt-backdrop")) return void 0;
      const more = el.closest(".btnMoreCommands"), page = more?.closest("#itemDetailPage");
      if (more && page) {
        const itemId2 = detailItemId();
        return itemId2 ? { itemId: itemId2, type: pageItemType(page, itemId2), opener: more } : null;
      }
      const button = anywhere ? el : el.closest('button[data-action="menu"]');
      if (!button) return void 0;
      const card = button.closest(".card[data-id], .listItem[data-id], [data-id][data-type]");
      const itemId = card ? normalizeId(card.dataset.id || "") : null;
      if (!card || !itemId) return anywhere ? void 0 : null;
      return { itemId, type: card.dataset.type || null, opener: !anywhere && button instanceof HTMLElement ? button : card };
    }
    function capture(e) {
      if (leavesHeld(e, context?.opener)) context = null;
      const press = e.target instanceof Element ? pressed(e.target, e.type === "contextmenu") : void 0;
      if (press === void 0) return;
      if (!press) {
        context = null;
        return;
      }
      const facts = readFacts(press.itemId, press.type);
      facts.catch(() => {
      });
      context = { itemId: press.itemId, opener: press.opener, facts, ts: Date.now() };
    }
    function approach(e) {
      if (!enabled() || !(e.target instanceof Element)) return;
      const near2 = pressed(e.target, false);
      if (near2?.type) readFacts(near2.itemId, near2.type).catch(() => {
      });
    }
    liveFeature(JE, {
      // (Whether the tool can be used is something the server works out.)
      name: "removal-menu",
      answers: true,
      enabled,
      start(undo) {
        const life = new AbortController(), { signal } = life;
        undo(() => {
          life.abort();
        });
        document.addEventListener("pointerover", approach, { capture: true, passive: true, signal });
        document.addEventListener("focusin", approach, { capture: true, signal });
        window.addEventListener("je-leaving-soon-changed", () => {
          states.forget();
        }, { signal });
        return () => {
          states.forget();
        };
      }
    })();
    function activeScroller() {
      const scrollers = document.querySelectorAll(".actionSheetScroller");
      for (let i = scrollers.length - 1; i >= 0; i--) {
        const el = scrollers[i];
        if (el && (el.offsetParent !== null || el.getClientRects().length)) return el;
      }
      return scrollers[scrollers.length - 1] || null;
    }
    function pickedVersion(opener) {
      const page = opener?.matches(".btnMoreCommands") ? opener.closest("#itemDetailPage") : null;
      const value = page?.querySelector("select.selectSource")?.value;
      return value ? { mediaSourceId: value } : {};
    }
    function buildRow(scroller, dataId, icon, label) {
      const shared3 = featureCtx.peer("homeRemoval")?.buildNativeActionSheetItem;
      if (typeof shared3 === "function") return shared3(scroller, { dataId, icon, text: label });
      const ref = scroller.querySelector(".actionSheetMenuItem");
      const button = createCustomElement("button", "emby-button");
      button.type = "button";
      button.className = (ref?.getAttribute("class") || "listItem listItem-button actionSheetMenuItem").replace(/\bselected\b/g, "").replace(/\s+/g, " ").trim();
      button.dataset.id = dataId;
      const iconEl = document.createElement("span");
      iconEl.className = `actionsheetMenuItemIcon listItemIcon listItemIcon-transparent material-icons ${icon}`;
      iconEl.setAttribute("aria-hidden", "true");
      const body = document.createElement("div");
      body.className = "listItemBody actionsheetListItemBody";
      const textEl = document.createElement("div");
      textEl.className = "listItemBodyText actionSheetItemText";
      textEl.textContent = label;
      body.appendChild(textEl);
      button.append(iconEl, body);
      return button;
    }
    async function request(method, path, body) {
      const client = export0();
      try {
        return await client.ajax({
          type: method,
          // Each tool has its own routes: JellyfinEnhanced/reclaimerr/... or JellyfinEnhanced/maintainerr/..., whichever is in use.
          url: client.getUrl(`JellyfinEnhanced/${exactDates() ? "reclaimerr" : "maintainerr"}/${path}`),
          dataType: "json",
          ...body ? { data: JSON.stringify(body), contentType: "application/json" } : {}
        });
      } catch (err) {
        const failure = export52(err) ? err : {};
        let reason = null, code = null;
        try {
          const answer = typeof failure.json === "function" ? await failure.json() : null;
          if (export52(answer)) {
            reason = export14(answer.error);
            code = export14(answer.code);
          }
        } catch {
        }
        const status = typeof failure.status === "number" ? failure.status : void 0;
        const message = reason || (status ? `HTTP ${status}` : String(export14(failure.message) ?? err));
        throw new RequestError(message, status, code);
      }
    }
    function stateOf(value) {
      return export52(value) ? value : null;
    }
    function copiesOf(value) {
      if (!export52(value) || !Array.isArray(value.copies)) return null;
      const copies = value.copies.flatMap((c) => export52(c) && typeof c.id === "number" && typeof c.name === "string" ? [{ id: c.id, name: c.name }] : []);
      return { copies, guess: typeof value.guess === "number" ? value.guess : null };
    }
    function daysLeft(deleteAt) {
      if (typeof deleteAt !== "number" || !Number.isFinite(deleteAt)) return null;
      const day = (ms) => {
        const d = new Date(ms);
        return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
      };
      return day(deleteAt) - day(Date.now());
    }
    function withDays(key, state) {
      const days = daysLeft(state?.DeleteAt);
      return JE.escapeHtml(days === null ? JE.t(key) : JE.t(`${key}_days`, { days }));
    }
    async function act(path, body, doneKey, undo) {
      const lease = JE.session?.createLease?.();
      try {
        const state = stateOf(await request("POST", path, body));
        const itemId = export14(body.itemId);
        if (lease && !lease.isCurrent()) return state;
        const waiting = state?.AlreadyRequested;
        if (waiting) {
          JE.toast?.(JE.escapeHtml(JE.t(waiting === "mine" ? "maintainerr_already_requested_mine" : "maintainerr_already_requested")));
          return state;
        }
        try {
          window.dispatchEvent(new CustomEvent("je-leaving-soon-changed"));
        } catch {
        }
        if (itemId) states.put(itemId, path === "request" ? null : state);
        JE.toast?.(withDays(doneKey, state), void 0, undo ? {
          action: {
            label: JE.t("maintainerr_undo"),
            onClick: () => {
              void act(undo.path, undo.body, undo.doneKey, null);
            }
          }
        } : void 0);
        return state;
      } catch (err) {
        console.warn(LOG, path, "failed:", err);
        states.forget();
        if (lease && !lease.isCurrent()) return null;
        const untold = err instanceof RequestError && err.code ? UNTOLD[err.code] : void 0;
        JE.toast?.(JE.escapeHtml(untold ? JE.t(untold) : JE.t("maintainerr_failed", { error: err instanceof Error ? err.message : "" })), 6e3, { failed: true });
        return null;
      }
    }
    function onAccent(accent) {
      const probe = document.createElement("span");
      probe.style.color = accent;
      document.body.appendChild(probe);
      const rgb = getComputedStyle(probe).color.match(/\d+(\.\d+)?/g)?.map(Number);
      probe.remove();
      if (!rgb || rgb.length < 3) return null;
      const [r = 0, g = 0, b = 0] = rgb;
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.55 ? "#10151a" : "#fff";
    }
    function postpone(itemId, state, opener, mode = "postpone", mediaSourceId, copyInfo = null, chosen = (_, send) => {
      void send();
    }) {
      closeChooser?.();
      JE.core.ui?.injectCss?.("je-maintainerr-menu", maintainerr_item_menu_default);
      const backdrop = document.createElement("div");
      backdrop.className = "je-mt-backdrop";
      backdrop.id = "je-mt-dialog";
      const dialog = document.createElement("div");
      dialog.className = "je-mt-dialog";
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      dialog.tabIndex = -1;
      dialog.setAttribute("aria-labelledby", "je-mt-title");
      const days = daysLeft(state.DeleteAt);
      const exact = exactDates();
      const tool = exact ? "reclaimerr" : "maintainerr";
      dialog.innerHTML = '<div class="je-mt-head"><h2 id="je-mt-title" class="je-mt-title"><img class="je-mt-logo" alt="" width="34" height="34" /><span class="je-mt-titletext"></span></h2><button type="button" class="je-mt-x" aria-label="' + JE.escapeHtml(JE.t("awards_close")) + '"><i class="material-icons" aria-hidden="true">close</i></button></div>' + (mode === "mark" && (copyInfo?.copies.length ?? 0) > 1 ? '<div class="je-mt-section"><label class="je-mt-copylabel"><span class="je-mt-copytext"></span><select class="je-mt-copy"></select></label></div>' : "") + `<div class="je-mt-current"><i class="material-icons" aria-hidden="true">event</i><div><p class="je-mt-hint"></p><div class="je-mt-when"></div></div></div><div class="je-mt-section"><div class="je-mt-quick"></div></div><div class="je-mt-section"><div class="je-mt-custom"><label><span class="je-mt-label"></span><input type="number" min="1" max="${MAX_DAYS}" step="1" inputmode="numeric" class="je-mt-input" /></label><button type="button" class="je-mt-button je-mt-primary je-mt-apply"></button></div></div>` + (exact ? '<div class="je-mt-section"><div class="je-mt-custom"><label><span class="je-mt-datelabel"></span><input type="date" class="je-mt-date" /></label><button type="button" class="je-mt-button je-mt-primary je-mt-applydate"></button></div></div>' : "") + '<div class="je-mt-preview" aria-live="polite"></div>';
      const setText = (selector, value) => {
        const el = dialog.querySelector(selector);
        if (el) el.textContent = value;
      };
      const logo = dialog.querySelector(".je-mt-logo");
      if (logo) {
        try {
          logo.src = JE.cdn.url("selfhst", `svg/${tool}.svg`);
          logo.title = exact ? "Reclaimerr" : "Maintainerr";
        } catch {
          logo.remove();
        }
      }
      setText(".je-mt-titletext", JE.t(mode === "mark" ? "reclaimerr_schedule_title" : exact ? "reclaimerr_change_date" : "maintainerr_postpone_title"));
      setText(".je-mt-datelabel", JE.t("reclaimerr_pick_date"));
      setText(".je-mt-applydate", JE.t("reclaimerr_apply_date"));
      if (days === null) dialog.querySelector(".je-mt-hint")?.remove();
      else setText(".je-mt-hint", JE.t("maintainerr_postpone_hint", { days }));
      setText(".je-mt-label", JE.t("maintainerr_postpone_days_label"));
      setText(".je-mt-apply", JE.t("maintainerr_postpone_apply"));
      try {
        const accent = JE.themer?.getThemeVariables?.()?.primaryAccent;
        if (accent) {
          dialog.style.setProperty("--je-mt-accent", accent);
          const text = onAccent(accent);
          if (text) dialog.style.setProperty("--je-mt-on-accent", text);
        }
      } catch {
      }
      const copySelect = dialog.querySelector(".je-mt-copy");
      if (copySelect && copyInfo) {
        setText(".je-mt-copytext", JE.t("reclaimerr_copy_label"));
        const add = (value, label) => {
          const o = document.createElement("option");
          o.value = value;
          o.textContent = label;
          copySelect.appendChild(o);
        };
        if (copyInfo.guess == null) add("", JE.t("reclaimerr_copy_choose"));
        for (const c of copyInfo.copies) add(String(c.id), c.name);
        add("all", JE.t("reclaimerr_copy_all"));
        copySelect.value = copyInfo.guess == null ? "" : String(copyInfo.guess);
      }
      const copyPart = () => !copySelect ? {} : copySelect.value === "all" ? { allCopies: true } : { copyIds: [Number(copySelect.value)] };
      const copyMissing = () => {
        if (copySelect && copySelect.value === "") {
          copySelect.focus();
          return true;
        }
        return false;
      };
      const quick = dialog.querySelector(".je-mt-quick");
      const input = dialog.querySelector(".je-mt-input");
      const dayOf = (ms) => shortDate(new Date(ms));
      const known = typeof state.DeleteAt === "number" && Number.isFinite(state.DeleteAt);
      const base = known ? state.DeleteAt : Date.now();
      const whenEl = dialog.querySelector(".je-mt-when");
      if (whenEl) {
        if (known) whenEl.textContent = dayOf(base);
        else whenEl.remove();
      }
      let armed = false;
      const previewEl = dialog.querySelector(".je-mt-preview");
      const preview = (ms) => {
        if (previewEl) previewEl.textContent = ms === null ? "" : JE.t("reclaimerr_new_date", { date: dayOf(ms) });
      };
      const releaseFocus = holdFocus(backdrop, dialog, () => Array.from(dialog.querySelectorAll("button, input, select")), JE.core.ui);
      const onKey2 = (e) => {
        closeOnBack(e, close, JE.core.ui);
      };
      const closing = guardWindow(backdrop);
      const close = () => {
        closing();
        releaseFocus();
        backdrop.remove();
        document.removeEventListener("keydown", onKey2, true);
        window.removeEventListener("hashchange", close);
        closeChooser = null;
        pressOnce();
        try {
          opener?.focus?.();
        } catch {
        }
      };
      const markUndo = { path: "unmark", body: { itemId }, doneKey: "maintainerr_kept" };
      const version = mediaSourceId ? { mediaSourceId } : {};
      const run = (count) => {
        if (mode === "mark" && copyMissing()) return;
        close();
        if (mode === "mark") {
          const at = new Date(Date.now() + (count ?? 30) * DAY_MS).toISOString();
          void act("mark", exact ? { itemId, date: at, ...version, ...copyPart() } : { itemId, ...version }, "maintainerr_marked", markUndo);
          return;
        }
        if (count === null) void act("postpone", { itemId }, "maintainerr_reset", null);
        else chosen(base + count * DAY_MS, () => act("postpone", { itemId, days: count }, "maintainerr_postponed", null));
      };
      const runDate = (day) => {
        const iso = dayToIso(day);
        if (!iso) return;
        if (mode === "mark" && copyMissing()) return;
        close();
        if (mode === "mark") void act("mark", { itemId, date: iso, ...version, ...copyPart() }, "maintainerr_marked", markUndo);
        else chosen(new Date(iso).getTime(), () => act("postpone", { itemId, date: iso }, "maintainerr_postponed", null));
      };
      for (const count of QUICK_DAYS) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "je-mt-button je-mt-day";
        b.textContent = JE.t("maintainerr_postpone_plus_days", { days: count });
        b.addEventListener("click", () => run(count));
        b.addEventListener("mouseenter", () => preview(base + count * DAY_MS));
        b.addEventListener("mouseleave", () => preview(null));
        b.addEventListener("focus", () => {
          if (armed) preview(base + count * DAY_MS);
        });
        b.addEventListener("blur", () => preview(null));
        quick?.appendChild(b);
      }
      const apply = () => {
        if (!input) return;
        const n = Math.floor(Number(input.value));
        if (!Number.isFinite(n) || n < 1 || n > MAX_DAYS) {
          input.focus();
          input.select?.();
          return;
        }
        run(n);
      };
      dialog.querySelector(".je-mt-apply")?.addEventListener("click", apply);
      input?.addEventListener("input", () => {
        const n = Math.floor(Number(input.value));
        preview(Number.isFinite(n) && n >= 1 && n <= MAX_DAYS ? base + n * DAY_MS : null);
      });
      input?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          apply();
        }
      });
      const dateInput = dialog.querySelector(".je-mt-date");
      if (dateInput) {
        dateInput.min = localDay((state.CollectionId ?? 0) > 0 && state.DeleteAt ? Math.max(Date.now(), state.DeleteAt) : Date.now(), 1);
        const intended = localDay(Date.now(), mode === "mark" || days === null ? 30 : days);
        dateInput.value = intended > dateInput.min ? intended : dateInput.min;
        dialog.querySelector(".je-mt-applydate")?.addEventListener("click", () => {
          if (!dateInput.value) dateInput.focus();
          else if (dateInput.reportValidity()) runDate(dateInput.value);
        });
        dateInput.addEventListener("input", () => {
          const iso = dayToIso(dateInput.value);
          preview(iso ? new Date(iso).getTime() : null);
        });
      }
      dialog.querySelector(".je-mt-x")?.addEventListener("click", close);
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) close();
      });
      document.addEventListener("keydown", onKey2, true);
      window.addEventListener("hashchange", close);
      closeChooser = close;
      backdrop.appendChild(dialog);
      document.body.appendChild(backdrop);
      const first = quick?.firstElementChild;
      if (first instanceof HTMLElement) first.focus();
      setTimeout(() => {
        armed = true;
      }, 0);
    }
    async function inject() {
      const scroller = activeScroller();
      if (!scroller) return;
      noteMenu(scroller);
      const existing = Array.from(scroller.querySelectorAll(ROW_SELECTOR));
      if (scroller.querySelector('[data-id="selectall"]')) context = null;
      const ctx = context;
      if (!scroller.querySelector(ITEM_ROW_SELECTOR) || !ctx || Date.now() - ctx.ts > CONTEXT_TTL_MS) {
        for (const row of existing) if (!ctx || row.dataset.jeItemId !== ctx.itemId) row.remove();
        return;
      }
      if (existing.some((row) => row.dataset.jeItemId === ctx.itemId)) return;
      for (const row of existing) row.remove();
      context = null;
      const lease = JE.session?.createLease?.();
      let facts = null;
      try {
        facts = await ctx.facts;
      } catch (err) {
        if (!(err instanceof RequestError && err.status === 404)) console.warn(LOG, "could not read the item state:", err);
        return;
      }
      if (lease && !lease.isCurrent()) return;
      if (!facts || !facts.state.Supported || !scroller.isConnected || scroller.querySelector(ROW_SELECTOR)) return;
      const { type, admin, state: current } = facts;
      const itemId = ctx.itemId;
      const opener = ctx.opener;
      const rows = [];
      const exact = exactDates();
      if (!admin) {
        if (current.Marked || current.canRequest !== true) return;
        const ask = buildRow(scroller, ROWS.request, "delete_sweep", JE.t("reclaimerr_request"));
        ask.addEventListener("click", () => {
          setTimeout(() => {
            void act("request", { itemId }, "reclaimerr_requested", null);
          }, 0);
        });
        rows.push(ask);
      } else if (current.Marked) {
        const keep = buildRow(scroller, ROWS.keep, "restore", JE.t("maintainerr_keep"));
        keep.addEventListener("click", () => {
          setTimeout(() => {
            void act("unmark", { itemId }, "maintainerr_kept", exact ? null : { path: "mark", body: { itemId, ...pickedVersion(opener) }, doneKey: "maintainerr_marked" });
          }, 0);
        });
        const later = buildRow(scroller, ROWS.postpone, exact ? "event" : "more_time", JE.t(exact ? "reclaimerr_change_date" : "maintainerr_postpone"));
        later.addEventListener("click", () => {
          setTimeout(() => postpone(itemId, current, opener), 0);
        });
        rows.push(keep, later);
      } else {
        const mark = buildRow(scroller, ROWS.mark, "auto_delete", JE.t("maintainerr_mark"));
        let copies = null;
        const readCopies = () => copies ?? (copies = request("GET", `item/${itemId}/copies`).then(copiesOf, (err) => {
          console.warn(LOG, "could not read the copies:", err);
          copies = null;
          return null;
        }));
        const hasCopies = exact && (type === "Series" || type === "Season");
        if (hasCopies) aboutToPress(mark, () => {
          void readCopies();
        });
        mark.addEventListener("click", () => {
          setTimeout(() => {
            void (async () => {
              const version = pickedVersion(opener);
              const copyInfo = hasCopies ? await readCopies() : null;
              if (exact) postpone(itemId, current, opener, "mark", version.mediaSourceId, copyInfo);
              else void act("mark", { itemId, ...version }, "maintainerr_marked", { path: "unmark", body: { itemId }, doneKey: "maintainerr_kept" });
            })();
          }, 0);
        });
        rows.push(mark);
      }
      for (const row of rows) row.dataset.jeItemId = itemId;
      addMenuRows(scroller, rows, scroller.querySelector('[data-id="je-media-tags"], [data-id="share"]'));
    }
    let scheduled = false;
    const SHEET_SELECTOR = ".actionSheet, .actionSheetScroller, .dialogContainer";
    function touchesSheet(mutations) {
      for (const m of mutations) {
        if (m.target instanceof Element && m.target.closest(SHEET_SELECTOR)) return true;
        for (const node of m.addedNodes) {
          if (node instanceof Element && (node.matches(SHEET_SELECTOR) || node.querySelector(SHEET_SELECTOR))) return true;
        }
      }
      return false;
    }
    JE.core.dom?.onBodyMutation?.("maintainerr-item-menu", (mutations) => {
      if (scheduled || !context || !touchesSheet(mutations)) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        inject().catch((err) => console.warn(LOG, "could not add the Maintainerr rows to the item menu:", err));
      });
    }, { priority: 1, outsideCards: true });
    JE.session?.onUserChange?.("maintainerr-item-menu", () => {
      closeChooser?.();
      context = null;
      adminCheck = null;
      states.forget();
    });
    const menu = { inject, postpone, act, ROWS };
    JE.removalMenu = menu;
    JE.maintainerrMenu = menu;
    return { menu, capture };
  }

  // client/src/features/media-tags/editor/tag-item-menu-entry.ts
  var maintainerr = createMaintainerrMenu(export5());
  createItemMenu(export5(), maintainerr.capture);
})();
})();
//# sourceMappingURL=tag-item-menu.js.map
