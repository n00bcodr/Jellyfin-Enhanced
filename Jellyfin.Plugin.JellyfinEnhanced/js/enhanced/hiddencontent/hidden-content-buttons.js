(() => {
"use strict";
(() => {
  // client/src/features/shared/tab-container.ts
  var KEEP_MS = 30 * 6e4;

  // client/src/host/context.ts
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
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

  // client/generated-shared/stub/client/src/features/hidden-content/model.ts
  var shared = /* @__PURE__ */ sharedModule("features/hidden-content/model");
  var export3 = /* @__PURE__ */ sharedExport(shared, "decodeLibraryItem");
  var export15 = /* @__PURE__ */ sharedExport(shared, "normalizeId");
  var export21 = /* @__PURE__ */ sharedExport(shared, "tmdbKinds");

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

  // client/src/features/hidden-content/home-model.ts
  var hidingKey = (surface, itemId) => `home-hide:${surface}:${export15(itemId)}`;

  // client/src/features/shared/unseen-tap.ts
  function isUnseenTap(event, button) {
    return event.detail > 0 && window.matchMedia?.("(hover: none)").matches === true && Number(getComputedStyle(button).opacity) < 0.5;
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

  // client/src/features/hidden-content/hidden-content-buttons.ts
  (function(JE) {
    if (!installOnce(JE, "hidden-content-buttons")) return;
    "use strict";
    const internal = registry(JE, "hiddenContent");
    const { hiddenIdSet, getSettings, hideItem, unhideTitle, getCardSurface, getCardItemId, getCardShow, askForCardShow, onShowsLearnt, confirmAndHide } = internal;
    const syncs = /* @__PURE__ */ new WeakMap();
    const syncAll = (ask) => {
      for (const btn of document.querySelectorAll(".je-hide-btn")) syncs.get(btn)?.(ask);
    };
    window.addEventListener("je-hidden-content-changed", () => {
      syncAll(true);
    });
    function createLibraryHideButton(cardBox, card, itemId, isPerson) {
      cardBox.style.position = "relative";
      const btn = document.createElement("button");
      const hideLabel = JE.t("hidden_content_hide_button") !== "hidden_content_hide_button" ? JE.t("hidden_content_hide_button") : "Hide";
      const hiddenLabel = JE.t("hidden_content_already_hidden") !== "hidden_content_already_hidden" ? JE.t("hidden_content_already_hidden") : "Hidden";
      const unhideLabel = JE.t("hidden_content_unhide") !== "hidden_content_unhide" ? JE.t("hidden_content_unhide") : "Unhide";
      function renderIcon(iconName) {
        btn.replaceChildren();
        const icon = document.createElement("span");
        icon.className = "material-icons";
        icon.setAttribute("aria-hidden", "true");
        icon.textContent = iconName || "visibility";
        btn.appendChild(icon);
      }
      function openedInstead(event) {
        event.preventDefault();
        event.stopPropagation();
        const unseen = isUnseenTap(event, btn);
        if (unseen) card.querySelector(".cardImageContainer")?.click();
        return unseen;
      }
      function setHiddenState(hiddenId) {
        btn.className = "je-hide-btn je-already-hidden";
        btn.title = hiddenLabel;
        renderIcon("visibility_off");
        btn.onmouseenter = () => {
          btn.title = unhideLabel;
        };
        btn.onmouseleave = () => {
          btn.title = hiddenLabel;
        };
        btn.onclick = (e) => {
          if (openedInstead(e)) return;
          unhideTitle({ itemId: hiddenId });
        };
      }
      function setHideState() {
        btn.className = "je-hide-btn";
        btn.title = hideLabel;
        renderIcon("visibility");
        btn.onmouseenter = null;
        btn.onmouseleave = null;
        btn.onclick = (e) => {
          if (openedInstead(e)) return;
          const surface = getCardSurface(card);
          handleCardHide(card, itemId, isPerson, surface === "nextup" || surface === "continuewatching" ? surface : null);
        };
      }
      let hiddenAs;
      const sync = (ask) => {
        const show = getCardShow(card, itemId);
        if (show === void 0 && ask) askForCardShow(card, itemId);
        const now = [itemId, show].find((id) => id && hiddenIdSet.has(id)) ?? null;
        if (now === hiddenAs) return;
        hiddenAs = now;
        if (now) setHiddenState(now);
        else setHideState();
      };
      sync(true);
      syncs.set(btn, sync);
      cardBox.appendChild(btn);
    }
    async function readItem(itemId) {
      const api = lease(JE).api, userId = api.getCurrentUserId();
      return export3(await withTimeout(JE.helpers?.getItemCached ? JE.helpers.getItemCached(itemId, { userId }) : api.getItem(userId, itemId)));
    }
    function handleCardHide(card, itemId, isPerson, surface) {
      const cardName = card.querySelector(".cardText")?.textContent || "", cardType = card.dataset.type || (isPerson ? "Person" : "");
      const ofShow = surface !== null && (cardType === "Episode" || cardType === "Season");
      const reading = readItem(itemId);
      void reading.catch(() => void 0);
      const item = () => reading.catch(() => readItem(itemId));
      const title = () => item().then((read) => ({
        itemId,
        type: read.Type || cardType,
        name: read.Name || cardName,
        seriesId: read.SeriesId || "",
        seriesName: read.SeriesName || "",
        seasonNumber: read.ParentIndexNumber ?? null,
        episodeNumber: read.IndexNumber ?? null,
        // (A number that could be a film's or a show's would hide both in Discover: a collection has one of its own.)
        tmdbId: export21(read.Type).length > 1 ? "" : read.ProviderIds?.Tmdb || ""
      }), (err) => {
        console.warn("🪼 Jellyfin Enhanced: Failed to fetch item data for a hide", err);
        const names = ofShow ? { seriesName: cardName, name: card.querySelectorAll(".cardText")[1]?.textContent || "" } : { name: cardName };
        return { itemId, ...cardType && { type: cardType }, ...names };
      });
      const show = async () => {
        const { SeriesId, SeriesName } = await item();
        if (!SeriesId) throw new Error("No show is known of the item");
        const read = await readItem(SeriesId).catch(() => readItem(SeriesId));
        internal.rememberShow(itemId, SeriesId);
        return { itemId: SeriesId, name: SeriesName || read.Name || cardName, type: "Series", tmdbId: read.ProviderIds?.Tmdb || "" };
      };
      const hide = (choice, entry) => {
        const token = lease(JE);
        answerFirst(JE).press({
          // The filter keeps the card away meanwhile, also when the row is drawn anew.
          key: hidingKey(surface ?? "library", itemId),
          state: choice,
          own: true,
          show() {
            hideCard(card);
            return () => {
              card.classList.remove("je-hidden");
              internal.refreshNativeCardVisibility();
            };
          },
          async send() {
            const known = await entry();
            if (token.current()) hideItem(known);
          },
          failed: () => JE.t("discovery_filter_profile_error")
        });
      };
      confirmAndHide({ itemId, name: cardName }, void 0, {
        onChooseEverywhere() {
          hide("everywhere", title);
        },
        ...surface !== null && {
          surface,
          showEpisodeChoice: ofShow,
          // Bound to the row the user clicked.
          onChooseScoped() {
            hide("row", async () => ({ ...await title(), hideScope: surface }));
          },
          onChooseShow() {
            hide("show", show);
          }
        }
      });
    }
    const CARD_BOXES = ".card[data-id] .cardBox, .card[data-itemid] .cardBox";
    const IDLE_CARDS = 10;
    const IDLE_WAIT_MS = 1e3;
    const REACHING = ["pointerover", "focusin"];
    function wantsButtons() {
      const s = getSettings();
      return s.enabled && s.showHideButtons && (s.showButtonLibrary || s.showButtonCast);
    }
    function addHideButton(cardBox) {
      const s = getSettings();
      if (cardBox.querySelector(".je-hide-btn")) return;
      const card = cardBox.closest(".card");
      if (!card) return;
      if (card.hasAttribute("data-imagetype") || card.closest(".formDialog, .editPageInnerContent")) return;
      if (card.closest("#itemDetailPage") && card.querySelector(".chapterCardImageContainer")) return;
      const itemId = getCardItemId(card);
      if (!itemId) return;
      const cardType = (card.dataset.type || "").toLowerCase();
      const isPerson = cardType === "person" || card.classList.contains("personCard");
      if (isPerson && !s.showButtonCast) return;
      if (!isPerson && !s.showButtonLibrary) return;
      if (!s.experimentalHideCollections && !isPerson) {
        if (cardType === "collectionfolder" || cardType === "userview" || cardType === "boxset" || cardType === "playlist" || cardType === "channel") return;
        const section = card.closest(".section, .verticalSection, .homeSection");
        if (section) {
          const sTitle = (section.querySelector(".sectionTitle, h2, .headerText, .sectionTitle-sectionTitle")?.textContent || "").toLowerCase();
          if (sTitle.includes("my media") || sTitle.includes("collections")) return;
        }
      }
      createLibraryHideButton(cardBox, card, itemId, isPerson);
    }
    function addLibraryHideButtons() {
      if (!wantsButtons()) return;
      for (const cardBox of document.querySelectorAll(CARD_BOXES)) addHideButton(cardBox);
    }
    let cameSince = false;
    let building = false;
    function addLibraryHideButtonsSoon() {
      if (!wantsButtons()) return;
      cameSince = true;
      if (building) return;
      building = true;
      for (const type of REACHING) document.addEventListener(type, reached, { capture: true, passive: true });
      let boxes = [], next = 0;
      const step = (deadline) => {
        if (cameSince) {
          cameSince = false;
          boxes = [...document.querySelectorAll(CARD_BOXES)];
          next = 0;
        }
        const wanted = wantsButtons();
        for (let looked = 0; wanted && next < boxes.length; looked++) {
          if (looked >= IDLE_CARDS && (deadline?.timeRemaining() ?? 0) < 1) break;
          const box = boxes[next++];
          if (box?.isConnected) addHideButton(box);
        }
        if (wanted && (next < boxes.length || cameSince)) whenIdle(step);
        else {
          building = false;
          for (const type of REACHING) document.removeEventListener(type, reached, { capture: true });
        }
      };
      whenIdle(step);
    }
    function whenIdle(run) {
      if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: IDLE_WAIT_MS });
      else setTimeout(run, 50);
    }
    function reached(event) {
      if (event.pointerType === "touch") return;
      const card = event.target instanceof Element ? event.target.closest(".card") : null;
      if (!card || !wantsButtons()) return;
      for (const near of [card, card.previousElementSibling, card.nextElementSibling]) {
        const box = near?.querySelector(".cardBox");
        if (box?.matches(CARD_BOXES)) addHideButton(box);
      }
    }
    function removeLibraryHideButtons() {
      const btns = document.querySelectorAll(".card[data-id] .je-hide-btn, .card[data-itemid] .je-hide-btn");
      for (const btn of btns) {
        btn.remove();
      }
    }
    Object.assign(internal, { addLibraryHideButtons, addLibraryHideButtonsSoon, removeLibraryHideButtons });
    onShowsLearnt(() => {
      syncAll(false);
    });
  })(host.JellyfinEnhanced);
})();
})();
//# sourceMappingURL=hidden-content-buttons.js.map
