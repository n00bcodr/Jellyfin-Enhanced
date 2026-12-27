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

  // client/src/features/shared/panel-host.ts
  function panelHost() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new TypeError("Jellyfin Enhanced must load before the settings panel");
    return host.JellyfinEnhanced;
  }
  function apiClient() {
    const client = optionalApiClient();
    if (!client) throw new ReferenceError("ApiClient is not defined");
    return client;
  }
  function optionalApiClient() {
    const host = window;
    return host.ApiClient;
  }
  function currentUserKey() {
    return optionalApiClient()?.getCurrentUserId?.() || "";
  }

  // client/src/features/settings-panel/host.ts
  function settingsPanelContext(JE) {
    return featureContext("settings-panel", JE, {
      internalSlots: ["enhancedUi"],
      internalsObject: () => JE.internals = JE.internals || {}
    });
  }
  function registry(JE) {
    JE.internals = JE.internals || {};
    return JE.internals.enhancedUi = JE.internals.enhancedUi || {};
  }

  // client/src/features/shared/latin-combo.ts
  var isQuestionMark = (key) => /^[?\u061f\uff1f]$/.test(key);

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

  // client/src/features/shared/dom.ts
  function targetElement(event) {
    return event.target instanceof Element ? event.target : null;
  }
  function closestTarget(event, selector) {
    const found = targetElement(event)?.closest(selector);
    return found instanceof HTMLElement ? found : null;
  }
  function queryElement(root, selector) {
    const found = root.querySelector(selector);
    return found instanceof HTMLElement ? found : null;
  }
  function queryInput(root, selector) {
    const found = root.querySelector(selector);
    return found instanceof HTMLInputElement ? found : null;
  }
  function querySelect(root, selector) {
    const found = root.querySelector(selector);
    return found instanceof HTMLSelectElement ? found : null;
  }
  function queryButton(root, selector) {
    const found = root.querySelector(selector);
    return found instanceof HTMLButtonElement ? found : null;
  }
  function queryElements(root, selector) {
    return Array.from(root.querySelectorAll(selector)).filter((node) => node instanceof HTMLElement);
  }

  // client/src/features/shared/modal-focus.ts
  var CONTROLS = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]';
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

  // client/src/features/shared/page-hold.ts
  var POINTER_EVENTS = ["pointerdown", "mousedown", "click"];
  function createPageHold(help, sheetId, pressed) {
    const sheet = document.createElement("div");
    sheet.id = sheetId;
    sheet.style.cssText = "position:fixed;top:0;right:0;bottom:0;left:0;z-index:999998";
    if (pressed) sheet.addEventListener("click", () => {
    });
    const hiddenBackground = [];
    let lastFocusInside = null;
    const isInside = (target) => target instanceof Node && help.contains(target);
    const focus = focusKeeper(() => {
      if (!help.isConnected || isInside(document.activeElement)) return;
      if (isInside(lastFocusInside)) lastFocusInside?.focus({ preventScroll: true });
      if (!isInside(document.activeElement)) help.focus({ preventScroll: true });
    });
    const trackFocusInside = (e) => {
      if (e.target instanceof HTMLElement) lastFocusInside = e.target;
    };
    const guardFocus = (e) => {
      if (!isInside(e.target)) focus.take();
    };
    const guardBlur = (e) => {
      if (!focus.taking && !isInside(e.relatedTarget)) queueMicrotask(focus.take);
    };
    const guardPointer = (e) => {
      if (isInside(e.target) || !e.isTrusted && e.target !== sheet && e.target !== document.body) return;
      e.preventDefault();
      e.stopPropagation();
      focus.take();
      if (e.type === "click") pressed?.();
    };
    return {
      hold() {
        help.before(sheet);
        help.addEventListener("focusin", trackFocusInside);
        help.addEventListener("focusout", guardBlur);
        document.addEventListener("focusin", guardFocus, true);
        for (const type of POINTER_EVENTS) document.addEventListener(type, guardPointer, true);
        const active = document.activeElement;
        if (active instanceof HTMLElement && isInside(active)) lastFocusInside = active;
        else help.focus({ preventScroll: true });
        for (const node of Array.from(document.body.children)) {
          if (node === help || node === sheet || node.id === "je-messages" || node.hasAttribute("aria-hidden")) continue;
          node.setAttribute("aria-hidden", "true");
          hiddenBackground.push(node);
        }
      },
      release() {
        sheet.remove();
        lastFocusInside = null;
        for (const node of hiddenBackground.splice(0)) node.removeAttribute("aria-hidden");
        help.removeEventListener("focusin", trackFocusInside);
        help.removeEventListener("focusout", guardBlur);
        document.removeEventListener("focusin", guardFocus, true);
        for (const type of POINTER_EVENTS) document.removeEventListener(type, guardPointer, true);
      }
    };
  }

  // client/src/features/settings-panel/back-step.ts
  var MARK = "jeSettings";
  var STEPS = ["popstate", "je:popstate"];
  var OPENS = ["focusin", "input"];
  var PLAYERS = [["#/video", () => !document.querySelector(".videoPlayerContainer, .youtubePlayerContainer")], ["#/queue", () => !!document.querySelector(".mediaPlayerAudio:not([src]):empty")]];
  var isOver = () => PLAYERS.some(([page, over]) => window.location.hash.startsWith(page) && over());
  var stateNow = () => {
    const state = window.history.state;
    return typeof state === "object" && state !== null ? state : {};
  };
  var depth = () => Number(Reflect.get(stateNow(), MARK)) || 0;
  var leaveSteps = (more = 0) => {
    if (depth() + more) window.history.go(-depth() - more);
  };
  function createBackStep() {
    let back = null;
    let levels = () => 1;
    let address = "";
    let at = 0;
    let returning = false;
    let timer;
    const closeTop = (left) => {
      back?.(left);
    };
    const grow = () => {
      if (!back || returning || window.location.href !== address || depth() !== at) return;
      while (at < levels()) window.history.pushState({ ...stateNow(), [MARK]: ++at }, "", address);
    };
    const settle = () => {
      clearTimeout(timer);
      if (back || returning) return;
      if (depth()) {
        returning = true;
        leaveSteps();
      } else {
        for (const step of STEPS) window.removeEventListener(step, heard);
        for (const type of OPENS) window.removeEventListener(type, grow, true);
      }
    };
    function heard() {
      if (returning) returning = false;
      else if (back && window.location.href === address) {
        if (depth() < at && isOver()) {
          back = null;
          leaveSteps(1);
          return;
        }
        for (; at > depth(); at--) closeTop(at - 1);
      }
      at = depth();
      settle();
    }
    return {
      open(answer, count) {
        for (const step of STEPS) window.addEventListener(step, heard);
        for (const type of OPENS) window.addEventListener(type, grow, true);
        back = answer;
        levels = count;
        address = window.location.href;
        at = depth();
        grow();
      },
      // Not at once: the press that closed them may open a page next, and must not be taken back from it.
      close() {
        if (!back) return;
        back = null;
        clearTimeout(timer);
        timer = setTimeout(settle);
      }
    };
  }

  // client/src/features/settings-panel/panel-refresh.ts
  function shouldApplyRefresh(startRevision, currentRevision, responseRevision) {
    return responseRevision !== (startRevision ?? null) && (currentRevision ?? null) === (startRevision ?? null);
  }
  function isTextEntryType(tag, type, editable) {
    if (editable) return true;
    if (tag === "TEXTAREA" || tag === "SELECT") return true;
    return tag === "INPUT" && !["checkbox", "radio", "button", "range", "color"].includes(type);
  }
  var paneSlug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  function focusedControl(panel) {
    const control = document.activeElement;
    return control instanceof HTMLElement && control !== panel && panel.contains(control) ? { id: control.id, tab: control.dataset.tab } : null;
  }
  function focusAgain(panel, control) {
    const { id, tab } = control ?? {};
    const found = id ? document.getElementById(id) : tab ? queryElements(panel, ".je-panel-nav-items [data-tab]").find((item) => item.dataset.tab === tab) : null;
    if (found && panel.contains(found)) found.focus({ preventScroll: true });
  }

  // client/src/features/settings-panel/panel-in-use.ts
  var isEditableKeyboardTarget = (target) => target instanceof HTMLElement && isTextEntryType(target.tagName, target instanceof HTMLInputElement ? target.type : "", target.isContentEditable);
  var isPicker = (target) => target instanceof HTMLSelectElement || target instanceof HTMLInputElement && target.type === "color";
  var opensPicker = ({ key, altKey }) => ["Enter", " ", "F4"].includes(key) || altKey && ["ArrowDown", "ArrowUp"].includes(key);
  function watchUse(panel, search, keysCanBeSet) {
    let held = null;
    const staysOpen = (target) => isEditableKeyboardTarget(target) || isPicker(target);
    const hold = (e) => {
      if (e.target !== search() && (e.type === "pointerdown" || staysOpen(e.target))) held = e.target;
    };
    const letGo2 = (e) => {
      if (e.target === held && !(e.type === "focusout" && document.activeElement === held)) held = null;
    };
    const pressed = (e) => {
      if (!(e instanceof KeyboardEvent) || !isPicker(e.target)) return;
      if (e.key === "Escape") held = null;
      else if (opensPicker(e)) held = e.target;
    };
    const pointerGone = () => {
      if (!staysOpen(held)) held = null;
    };
    for (const type of ["pointerdown", "input"]) panel.addEventListener(type, hold, true);
    for (const type of ["change", "focusout"]) panel.addEventListener(type, letGo2, true);
    panel.addEventListener("keydown", pressed, true);
    return {
      inUse: () => held instanceof Node && panel.contains(held) || keysCanBeSet && !!document.activeElement?.matches(".shortcut-key") || queryElements(panel, '[aria-modal="true"]').some((dialog) => dialog.getClientRects().length > 0),
      /** While the panel is on the screen. */
      watch() {
        for (const type of ["pointerup", "pointercancel"]) document.addEventListener(type, pointerGone, true);
      },
      stop() {
        for (const type of ["pointerup", "pointercancel"]) document.removeEventListener(type, pointerGone, true);
      }
    };
  }

  // client/src/features/settings-panel/media-tags-section.ts
  var MEDIA_TAGS_GROUP = "settings-media-tags";
  var MEDIA_TAGS_PANE = "media-tags";
  var PHONE_WIDTH = 760;
  var PHONE_QUERY = `(max-width: ${PHONE_WIDTH}px)`;
  function focusQuietly(target) {
    if (!target) return;
    if (!target.matches("button")) target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }
  var sectionOf = (ctx) => queryElement(ctx.help, `.je-pane[data-pane="${MEDIA_TAGS_PANE}"]`);
  function createMediaTagsSection(JE, internal) {
    const hub = () => {
      const { buildMediaTagsHub: build, wireMediaTagsHub: wire } = internal;
      return build && wire ? { build, wire } : null;
    };
    const load = async () => {
      try {
        await JE.loader?.ensure([MEDIA_TAGS_GROUP]);
      } catch (err) {
        console.error("🪼 Jellyfin Enhanced: Could not load the Media Tags settings:", err);
      }
    };
    const tagsInUse = () => JE.loader?.state?.().tags === "ready" && Object.entries(JE.currentSettings).some(([name, on]) => on === true && /^(?!people).*TagsEnabled$/.test(name));
    const fetchAhead = () => {
      if (!tagsInUse() || navigator.connection?.saveData) return;
      JE.loader?.ensure([MEDIA_TAGS_GROUP], { pace: "background", prefetch: true }).catch(() => void 0);
    };
    const buildSection = (ctx) => {
      try {
        return hub()?.build(ctx) ?? null;
      } catch (err) {
        console.error("🪼 Jellyfin Enhanced: Could not build the Media Tags settings:", err);
        return null;
      }
    };
    const showLoadFailed = (ctx, section, tryAgain) => {
      console.warn("🪼 Jellyfin Enhanced: The Media Tags settings did not load.");
      const status = queryElement(section, ".je-pane-loading");
      if (!status) return;
      const hadFocus = section.contains(document.activeElement);
      const loadingText = status.textContent;
      const retryable = JE.loader?.state?.()[MEDIA_TAGS_GROUP] !== "ready";
      section.removeAttribute("aria-busy");
      status.textContent = JE.t(retryable ? "panel_media_tags_load_failed" : "panel_media_tags_load_failed_reload");
      if (!retryable) return;
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "je-pane-loading-retry";
      retry.textContent = JE.t("panel_media_tags_retry");
      retry.addEventListener("click", () => {
        if (section.contains(document.activeElement)) focusQuietly(queryElement(section, ".je-pane-title"));
        retry.remove();
        status.textContent = loadingText;
        section.setAttribute("aria-busy", "true");
        ctx.resetAutoCloseTimer();
        tryAgain();
      });
      section.appendChild(retry);
      if (hadFocus) retry.focus({ preventScroll: true });
    };
    function* attach(ctx, tryAgain) {
      const section = sectionOf(ctx);
      if (!section) return;
      const built = buildSection(ctx);
      if (!built) {
        showLoadFailed(ctx, section, tryAgain);
        return;
      }
      ctx.mediaTagsPending = false;
      yield;
      const hadFocus = section.contains(document.activeElement);
      section.removeAttribute("aria-busy");
      section.replaceChildren(...built.childNodes);
      internal.wireMediaTagsSettings?.(ctx);
      yield;
      internal.wireTagLooks?.(ctx);
      yield;
      internal.wireTagGroupEditor?.(ctx);
      yield;
      internal.wireMediaTagsHub?.(ctx);
      ctx.refreshSearch();
      if (hadFocus) focusQuietly(queryElement(section, '[role="tab"][aria-selected="true"]') ?? queryElement(section, ".je-pane-title"));
    }
    return {
      pending: () => typeof JE.loader?.ensure === "function",
      buildWhenWanted(ctx, isCurrent) {
        let asked = false, atOnce = false, soon = false;
        let steps = null;
        const whenIdle = (run) => JE.core.dom.afterNextPaint(() => {
          if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 500 });
          else run();
        });
        const goOn = () => {
          while (steps && (atOnce || isCurrent())) {
            if (steps.next().done) steps = null;
            else if (!atOnce) {
              whenIdle(goOn);
              return;
            }
          }
        };
        const build = () => {
          steps = attach(ctx, loadAndBuild);
          goOn();
        };
        const loadAndBuild = () => {
          load().then(() => {
            if (isCurrent()) build();
          }).catch((err) => console.error("🪼 Jellyfin Enhanced: Could not show the Media Tags settings:", err));
        };
        const ask = () => {
          asked = true;
          if (hub()) build();
          else loadAndBuild();
        };
        const want = () => {
          atOnce = true;
          if (asked) goOn();
          else ask();
        };
        const wantSoon = () => {
          if (asked || soon) return;
          soon = true;
          whenIdle(() => {
            soon = false;
            if (!asked && isCurrent()) ask();
          });
        };
        const pointers = `.je-panel-nav-items [data-tab="${MEDIA_TAGS_PANE}"], [data-je-open-pane="${MEDIA_TAGS_PANE}"]`;
        for (const type of ["pointerover", "pointerdown", "focusin", "input"]) {
          ctx.help.addEventListener(type, ({ target }) => {
            if (!(target instanceof Element)) return;
            if (target.closest(pointers)) want();
            else if (target.closest("#jePanelSearch")) wantSoon();
          }, { passive: true });
        }
        ctx.mediaTagsShown = want;
        if (!hub()) JE.core.dom.afterNextPaint(() => {
          if (!asked && isCurrent()) fetchAhead();
        });
        return () => asked && (ctx.mediaTagsPending || !!steps) && !!sectionOf(ctx);
      }
    };
  }

  // client/src/features/settings-panel/section-nav.ts
  var MAX_RESULTS = 8;
  var QUIET_MS = 100;
  var wordsOf = (title) => Array.from(title?.childNodes ?? []).filter((part) => part.nodeType === Node.TEXT_NODE).map((part) => part.nodeValue).join("").trim();
  function buildSectionNav({ ctx, providers, wanted, remember }) {
    const { help, resetAutoCloseTimer } = ctx;
    const navHost = queryElement(help, ".je-panel-nav-items");
    const body = queryElement(help, ".je-panel-body");
    const panes = queryElements(help, ".je-pane");
    if (!navHost || !body || panes.length === 0) return null;
    const items = [];
    const navColumn = queryElement(help, ".je-panel-nav");
    const mainColumn = queryElement(help, ".je-panel-main");
    const phoneMedia = window.matchMedia(PHONE_QUERY);
    const dock = queryElement(help, ".je-panel-dock");
    const sectionSelect = querySelect(help, "#jePanelSection");
    const search = queryInput(help, "#jePanelSearch");
    const results = queryElement(help, "#jePanelSearchResults");
    const syncLayerFocus = (moveFocus) => {
      if (!navColumn || !mainColumn) return;
      const searchHost = phoneMedia.matches ? dock : navColumn;
      if (dock && searchHost && search && results && search.parentElement !== searchHost) {
        if (searchHost === dock) dock.append(search, results);
        else searchHost.prepend(search, results);
      }
      if (phoneMedia.matches) {
        const detailOpen = body.classList.contains("je-pane-open");
        navColumn.inert = detailOpen;
        mainColumn.inert = !detailOpen;
        if (moveFocus) {
          const target = detailOpen ? queryElement(help, "#jePanelBack") : items.find((b) => b.classList.contains("active")) || items[0];
          if (target) target.focus();
        }
      } else {
        navColumn.inert = false;
        mainColumn.inert = false;
      }
    };
    const coversList = () => phoneMedia.matches && body.classList.contains("je-pane-open");
    const handlePhoneMediaChange = () => syncLayerFocus(false);
    phoneMedia.addEventListener("change", handlePhoneMediaChange);
    const activate = (pane, chosen) => {
      const slug = pane.dataset.pane ?? "";
      panes.forEach((p) => p.classList.toggle("active", p === pane));
      items.forEach((b) => b.classList.toggle("active", b.dataset.tab === slug));
      if (sectionSelect) sectionSelect.value = slug;
      body.classList.add("je-pane-open");
      wanted(slug);
      if (slug === MEDIA_TAGS_PANE) ctx.mediaTagsShown?.();
      syncLayerFocus(chosen);
      if (chosen) remember(slug);
      resetAutoCloseTimer();
    };
    panes.forEach((pane, index) => {
      var _a;
      const title = pane.querySelector(".je-pane-title");
      const label = (pane.dataset.paneLabel || title && title.textContent || "").trim();
      const slug = (_a = pane.dataset).pane || (_a.pane = paneSlug(label) || `pane-${index}`);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "tab-button";
      button.dataset.tab = slug;
      if (title) {
        button.innerHTML = title.innerHTML;
      } else {
        button.textContent = label;
      }
      button.addEventListener("click", () => activate(pane, true));
      for (const type of ["pointerover", "pointerdown", "focusin"]) button.addEventListener(type, () => wanted(slug), { passive: true });
      navHost.appendChild(button);
      items.push(button);
      if (sectionSelect) {
        const option = document.createElement("option");
        option.value = slug;
        option.textContent = pane.dataset.paneLabel || wordsOf(title);
        sectionSelect.appendChild(option);
      }
    });
    sectionSelect?.addEventListener("change", () => ctx.openPane(sectionSelect.value));
    ctx.openPane = (slug) => {
      const pane = panes.find((p) => p.dataset.pane === slug);
      if (pane) activate(pane, true);
      return !!pane;
    };
    help.addEventListener("click", (e) => {
      const pointer = closestTarget(e, "[data-je-open-pane]");
      if (!pointer) return;
      const slug = pointer.dataset.jeOpenPane ?? "";
      ctx.openPane(slug);
      const pane = panes.find((p) => p.dataset.pane === slug);
      const heading = pane && (queryElement(pane, '[role="tab"][aria-selected="true"]') || queryElement(pane, ".je-pane-title")) || null;
      if (heading) {
        if (!heading.matches("button")) heading.tabIndex = -1;
        heading.focus();
      }
    });
    const showList = () => {
      body.classList.remove("je-pane-open");
      syncLayerFocus(true);
      resetAutoCloseTimer();
    };
    help.querySelector("#jePanelBack")?.addEventListener("click", showList);
    let texts = null;
    const readTexts = () => {
      providers.forEach((provider) => provider.begin?.());
      return new Map(panes.map((pane) => [pane.dataset.pane ?? "", (pane.textContent || "").toLowerCase()]));
    };
    let quiet;
    const late = new MutationObserver(() => {
      clearTimeout(quiet);
      quiet = setTimeout(() => {
        ctx.refreshSearch();
      }, QUIET_MS);
    });
    const forgetTexts = () => {
      late.disconnect();
      clearTimeout(quiet);
      if (texts) providers.forEach((provider) => provider.end?.());
      texts = null;
    };
    const renderResults = (query) => {
      if (!results) return;
      const found = [];
      if (query) {
        for (const provider of providers) {
          try {
            for (const hit of provider.search(query) || []) found.push({ label: hit.label, path: hit.path, run: () => hit.run(), pane: provider.pane });
          } catch (err) {
            console.warn("🪼 Jellyfin Enhanced: settings search provider failed", err);
          }
        }
      }
      const shown = found.slice(0, MAX_RESULTS);
      results.replaceChildren(...shown.map((hit) => {
        const li = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "je-panel-search-result";
        button.textContent = hit.label;
        const where = document.createElement("span");
        where.textContent = hit.path;
        button.appendChild(where);
        button.addEventListener("click", () => {
          if (hit.pane) ctx.openPane(hit.pane);
          hit.run();
          resetAutoCloseTimer();
        });
        li.appendChild(button);
        return li;
      }));
      results.hidden = shown.length === 0;
    };
    const wantEvery = () => {
      for (const pane of panes) wanted(pane.dataset.pane ?? "");
    };
    const applySearch = () => {
      const query = search?.value.trim().toLowerCase() ?? "";
      if (query) wantEvery();
      else forgetTexts();
      if (query && !texts) {
        texts = readTexts();
        for (const pane of panes) late.observe(pane, { subtree: true, childList: true, characterData: true, attributeFilter: ["aria-label", "hidden"] });
      }
      items.forEach((button) => {
        const hit = !query || !!texts?.get(button.dataset.tab ?? "")?.includes(query);
        button.style.display = hit ? "" : "none";
      });
      renderResults(query);
    };
    if (search) {
      search.addEventListener("input", () => {
        applySearch();
        resetAutoCloseTimer();
      });
      search.addEventListener("focus", wantEvery);
      ctx.onHide?.(forgetTexts);
      ctx.refreshSearch = () => {
        forgetTexts();
        if (!search.value.trim()) return;
        const resultButtons = () => results ? queryElements(results, "button") : [];
        const at = resultButtons().findIndex((button) => button === document.activeElement);
        applySearch();
        if (at < 0) return;
        const buttons = resultButtons();
        (buttons[Math.min(at, buttons.length - 1)] ?? search).focus();
      };
      search.addEventListener("keydown", (e) => {
        const first = results ? queryButton(results, "button") : null;
        if (!first) return;
        if (e.key === "Enter") {
          e.preventDefault();
          first.click();
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          first.focus();
        }
      });
      results?.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        const buttons = queryElements(results, "button");
        const at = buttons.findIndex((button) => button === document.activeElement);
        if (at < 0) return;
        e.preventDefault();
        const next = at + (e.key === "ArrowDown" ? 1 : -1);
        (next < 0 ? search : buttons[Math.min(next, buttons.length - 1)])?.focus();
      });
    }
    return {
      start(section, paneOpen) {
        const initial = panes.find((p) => p.dataset.pane === section) || panes[0];
        if (phoneMedia.matches && !paneOpen) {
          panes.forEach((p) => p.classList.remove("active"));
          body.classList.remove("je-pane-open");
          if (sectionSelect) sectionSelect.selectedIndex = 0;
          syncLayerFocus(false);
        } else if (initial) {
          activate(initial, false);
        }
      },
      clearSearch() {
        forgetTexts();
        if (!search?.value) return;
        search.value = "";
        applySearch();
      },
      leaveSearch() {
        if (!search?.value) return false;
        const listed = results?.contains(document.activeElement);
        search.value = "";
        applySearch();
        if (listed) (items.find((b) => b.classList.contains("active")) ?? search).focus();
        return true;
      },
      leaveSection() {
        if (!coversList()) return false;
        showList();
        return true;
      },
      levels: () => Number(!!search?.value) + Number(coversList() || body.classList.contains("je-pane-open") && document.documentElement.classList.contains("layout-mobile") && Math.min(window.screen.width, window.screen.height) <= PHONE_WIDTH),
      // The panel goes by removal, so the media listener has to be dropped with it or it outlives every one.
      dispose() {
        forgetTexts();
        phoneMedia.removeEventListener("change", handlePhoneMediaChange);
      }
    };
  }

  // client/src/features/shared/settings-contract.ts
  function settingsDocumentContract() {
    const host = window;
    const contract = host.__JE_BOOTSTRAP_CONTRACT__;
    const parse = contract?.parseSettingsDocument;
    if (!contract || typeof parse !== "function") return void 0;
    return {
      parseSettingsDocument(value, isAdmin) {
        const result = Reflect.apply(parse, contract, [value, isAdmin]);
        if (!isRevisioned(result)) throw new TypeError("Settings validator returned an unexpected value");
        return result;
      }
    };
  }
  function isRevisioned(value) {
    if (value === null || typeof value !== "object") return false;
    const settings = Reflect.get(value, "Settings");
    return typeof Reflect.get(value, "Revision") === "string" && settings !== null && typeof settings === "object";
  }

  // client/src/features/settings-panel/settings-refresh.ts
  var revisionOf = (document2) => document2 !== null && typeof document2 === "object" ? Reflect.get(document2, "Revision") : void 0;
  function createSettingsRefresh(JE) {
    async function hostAdministrator(client) {
      const flagOf = (user) => {
        const policy = user !== null && typeof user === "object" ? Reflect.get(user, "Policy") : void 0;
        const flag2 = policy !== null && typeof policy === "object" ? Reflect.get(policy, "IsAdministrator") : void 0;
        return typeof flag2 === "boolean" ? flag2 : void 0;
      };
      if (typeof client.getCurrentUser === "function") {
        const flag2 = flagOf(await client.getCurrentUser());
        if (flag2 !== void 0) return flag2;
      }
      const loadedFlag = JE.userConfig?.settings?.isAdmin;
      if (JE.userConfig?.settingsRevision && typeof loadedFlag === "boolean") return loadedFlag;
      const flag = flagOf(await client.ajax({ type: "GET", url: client.getUrl("/Users/Me"), dataType: "json" }));
      if (flag === void 0) throw new Error("Current user policy unavailable. Please reopen settings to retry.");
      return flag;
    }
    async function refresh(currentUserId, sameOpeningIdentity, saving) {
      const client = apiClient();
      const startRevision = JE.userConfig?.settingsRevision;
      const startedSettings = JE.currentSettings;
      const startedDocument = JE.userConfig;
      const response = await client.ajax({
        type: "GET",
        url: client.getUrl(`/JellyfinEnhanced/user-settings/${currentUserId}/settings-document?_=${Date.now()}`),
        dataType: "json"
      });
      if (!sameOpeningIdentity()) return "left";
      if (!response) {
        if (!startRevision) throw new Error("Settings document unavailable. Please reopen settings to retry.");
        return "kept";
      }
      if (startRevision && revisionOf(response) === startRevision) return "kept";
      const contract = settingsDocumentContract();
      if (!contract) throw new Error("Settings validator unavailable");
      const isAdmin = await hostAdministrator(client);
      if (!sameOpeningIdentity()) return "left";
      const snapshot = contract.parseSettingsDocument(response, isAdmin);
      if (JE.currentSettings !== startedSettings || JE.userConfig !== startedDocument || saving()) return "kept";
      if (!shouldApplyRefresh(startRevision, JE.userConfig?.settingsRevision, snapshot.Revision)) return "kept";
      const settings = JE.toCamelCase(snapshot.Settings);
      if (settings === null || typeof settings !== "object" || Array.isArray(settings)) throw new TypeError("Settings document is not an object");
      JE.userConfig = JE.userConfig || { shortcuts: { Shortcuts: [] } };
      const changed = JE.adoptSettings?.({ settings, settingsRevision: snapshot.Revision });
      if (changed) void JE.live?.changed(changed);
      return "newer";
    }
    return async (currentUserId, sameOpeningIdentity) => {
      if (JE.getSettingsSaveState?.().pending) return "kept";
      const reading = refresh(currentUserId, sameOpeningIdentity, () => !held?.() && !!JE.getSettingsSaveState?.().pending);
      const held = JE.holdSettingsSaves?.(reading);
      return reading;
    };
  }

  // client/src/features/settings-panel/shortcut-rules.ts
  function pluginShortcutList(value) {
    if (!Array.isArray(value)) return [];
    const list = [];
    for (const entry of value) {
      if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
      const name = entry.Name;
      if (typeof name !== "string") continue;
      const key = entry.Key;
      list.push({ ...entry, Name: name, Key: typeof key === "string" ? key : "" });
    }
    return list;
  }

  // client/src/features/settings-panel/ui-panel.ts
  var PANEL_ID = "jellyfin-enhanced-panel";
  var KEEP_MS = 10 * 60 * 1e3;
  var OLDEST_MS = 60 * 60 * 1e3;
  var EVERY = ["*"];
  var IN_USE_PAUSE_MS = 500;
  function installUiPanel(JE, featureCtx = settingsPanelContext(JE)) {
    const internal = registry(JE);
    const mediaTags = createMediaTagsSection(JE, internal);
    const refreshSettings = createSettingsRefresh(JE);
    const backStep = createBackStep();
    let closeOpenPanel = null;
    let cancelOpening = null;
    let shown = null;
    let kept = null;
    let unsaved = false;
    const saveNow = () => {
      if (!unsaved) return;
      unsaved = false;
      void JE.saveUserSettings("settings.json", JE.currentSettings);
    };
    const takeKept = () => {
      const was = kept;
      if (was) clearTimeout(was.timer);
      kept = null;
      return was;
    };
    const dropKept = () => takeKept()?.panel.dispose();
    const keep = (panel, shows) => {
      dropKept();
      kept = { panel, shows, timer: setTimeout(dropKept, KEEP_MS) };
    };
    JE.session?.onUserChange?.("settings-panel", dropKept);
    JE.live?.feature({
      name: "settings-panel-keys",
      documents: ["shortcuts"],
      apply(change) {
        if (change.documents.has("shortcuts")) takeShortcuts(change.stored.shortcuts);
      }
    });
    JE.live?.feature({
      name: "settings-panel",
      config: EVERY,
      settings: EVERY,
      documents: ["shortcuts"],
      words: true,
      busy: () => !!shown?.inUse(),
      apply(change) {
        dropKept();
        if (shown?.isOpen() && shown.outdated(change)) shown.again();
      }
    });
    function takeShortcuts(stored) {
      const list = stored !== null && typeof stored === "object" ? Reflect.get(stored, "Shortcuts") : void 0;
      if (!Array.isArray(list)) return;
      JE.userConfig.shortcuts = Object.assign(JE.userConfig.shortcuts ?? {}, { Shortcuts: structuredClone(list) });
      for (const action of Object.keys(JE.state.activeShortcuts)) delete JE.state.activeShortcuts[action];
      JE.initializeShortcuts?.();
    }
    async function askForShortcuts(userId, isCurrent) {
      const opened = shown, client = apiClient();
      if (JE.userConfig.shortcuts || !opened) return;
      try {
        const stored = await client.ajax({ type: "GET", url: client.getUrl(`/JellyfinEnhanced/user-settings/${userId}/shortcuts.json?_=${Date.now()}`), dataType: "json" });
        if (!isCurrent() || JE.userConfig.shortcuts) return;
        takeShortcuts(stored);
        dropKept();
        if (shown?.isOpen()) shown.renew();
      } catch (e) {
        console.warn("🪼 Jellyfin Enhanced: The keyboard shortcuts could not be loaded:", e);
      }
    }
    JE.showEnhancedPanel = async () => {
      if (cancelOpening) {
        cancelOpening();
        return;
      }
      if (document.getElementById(PANEL_ID)) {
        if (closeOpenPanel) closeOpenPanel();
        else document.getElementById(PANEL_ID)?.remove();
        return;
      }
      const client = apiClient();
      const currentUserId = client.getCurrentUserId();
      const openingEpoch = JE.session?.getEpoch();
      const serverId = () => {
        const c = apiClient();
        return typeof c.serverId === "function" ? c.serverId() : c.serverId;
      };
      const openingServerId = serverId();
      const openingUrl = client.getUrl("/");
      const openingToken = client.accessToken?.();
      const openingHash = window.location.hash;
      let cancelled = false;
      let stopOpeningNavigation;
      const releaseOpening = () => {
        stopOpeningNavigation?.();
        stopOpeningNavigation = void 0;
        window.removeEventListener("hashchange", cancel);
        window.removeEventListener("popstate", cancel);
        window.removeEventListener("pagehide", cancelOnUnload);
        if (cancelOpening === cancel) cancelOpening = null;
      };
      const cancel = () => {
        cancelled = true;
        releaseOpening();
      };
      const cancelOnUnload = (event) => {
        if ((event.target === window || event.target === document) && !event.persisted) cancel();
      };
      cancelOpening = cancel;
      stopOpeningNavigation = JE.core?.navigation?.onNavigate(cancel);
      window.addEventListener("hashchange", cancel);
      window.addEventListener("popstate", cancel);
      window.addEventListener("pagehide", cancelOnUnload);
      const sameOpeningIdentity = () => !cancelled && apiClient() === client && client.getCurrentUserId() === currentUserId && client.getUrl("/") === openingUrl && client.accessToken?.() === openingToken && window.location.hash === openingHash && serverId() === openingServerId && JE.session?.getEpoch() === openingEpoch;
      if (currentUserId && JE.userConfig?.settingsRevision && JE.getSettingsSaveState?.().current) {
        releaseOpening();
        const opened = openPanel(sameOpeningIdentity);
        const stillShown = () => opened.isOpen() && sameOpeningIdentity();
        void askForShortcuts(currentUserId, sameOpeningIdentity);
        try {
          if (await refreshSettings(currentUserId, stillShown) !== "newer" || !stillShown()) return;
        } catch (e) {
          if (stillShown()) console.warn("🪼 Jellyfin Enhanced: Could not refresh settings for panel display:", e);
          return;
        }
        opened.renew();
        return;
      }
      try {
        try {
          if (currentUserId && await refreshSettings(currentUserId, sameOpeningIdentity) === "left") return;
        } catch (e) {
          if (!sameOpeningIdentity()) return;
          console.warn("🪼 Jellyfin Enhanced: Could not refresh settings for panel display:", e);
          if (!JE.userConfig?.settingsRevision) {
            const key = "toast_settings_load_failed";
            const translated = JE.t(key);
            JE.toast?.(translated && translated !== key ? translated : "Settings could not be loaded. Please try opening the panel again.", void 0, { failed: true });
            return;
          }
        }
      } finally {
        releaseOpening();
      }
      if (!sameOpeningIdentity()) return;
      const existing = document.getElementById(PANEL_ID);
      if (existing) {
        if (closeOpenPanel) closeOpenPanel();
        else existing.remove();
        return;
      }
      openPanel(sameOpeningIdentity);
      if (currentUserId) void askForShortcuts(currentUserId, sameOpeningIdentity);
    };
    function openPanel(sameOpeningIdentity, at) {
      JE.initializeShortcuts?.();
      const last = takeKept();
      const fits = !at && !!last && last.panel.shows() === last.shows;
      if (!fits) last?.panel.dispose();
      shown = fits ? last.panel : showEnhancedPanel();
      shown.show(sameOpeningIdentity, at);
      return shown;
    }
    function readTheme() {
      const themeVars = JE.themer.getThemeVariables();
      const primaryAccentColor = themeVars.primaryAccent;
      return {
        panelBgColor: themeVars.panelBg,
        headerFooterBg: themeVars.secondaryBg,
        detailsBackground: themeVars.secondaryBg,
        primaryAccentColor,
        toggleAccentColor: primaryAccentColor,
        kbdBackground: themeVars.altAccent,
        presetBoxBackground: themeVars.altAccent,
        githubButtonBg: `rgba(102, 179, 255, 0.1)`,
        releaseNotesBg: primaryAccentColor,
        checkUpdatesBorder: `1px solid ${primaryAccentColor}`,
        releaseNotesTextColor: themeVars.textColor,
        logoUrl: themeVars.logo,
        blur: themeVars.blur
      };
    }
    function showEnhancedPanel() {
      const { blur, ...theme } = readTheme();
      let sameOpeningIdentity = () => false;
      let opener = null;
      const help = document.createElement("div");
      help.id = PANEL_ID;
      help.setAttribute("role", "dialog");
      help.setAttribute("aria-modal", "true");
      help.setAttribute("aria-labelledby", "jePanelTitle");
      help.className = "focuscontainer";
      help.tabIndex = -1;
      help.addEventListener("focusin", (e) => {
        if (e.target === help) focusWindow(JE, help);
      });
      Object.assign(help.style, {
        position: "fixed",
        top: "50%",
        left: "50%",
        transform: "translate(-50%, -50%)",
        background: "rgb(24, 24, 24)",
        color: "#fff",
        padding: "0",
        borderRadius: "16px",
        zIndex: 999999,
        fontSize: "14px",
        backdropFilter: `blur(${blur})`,
        // Two-column (nav rail + one open section) layout needs a stable
        // canvas, so the panel takes a fixed size instead of hugging its
        // content. The <=760px media query in the panel stylesheet drops
        // this to a full-screen sheet.
        width: "min(1040px, 94vw)",
        height: "min(720px, 90vh)",
        minWidth: "350px",
        maxWidth: "94vw",
        maxHeight: "90vh",
        boxShadow: "0 10px 30px rgba(0,0,0,0.7)",
        border: "1px solid rgba(255,255,255,0.1)",
        // The dialog clips its rounded frame but must never become an
        // extra scroll container when a focused control is re-presented.
        overflow: "clip",
        display: "none",
        // until it is shown
        fontFamily: "inherit",
        flexDirection: "column"
      });
      if (!JE.state.activeShortcuts || Object.keys(JE.state.activeShortcuts).length === 0) {
        console.warn("🪼 Jellyfin Enhanced: activeShortcuts not initialized, initializing now...");
        if (typeof JE.initializeShortcuts === "function") {
          JE.initializeShortcuts();
        }
      }
      let isDragging = false;
      let offset = { x: 0, y: 0 };
      let autoCloseTimer = null;
      let isMouseInside = false;
      const panelMediaCleanups = [];
      const runPanelCleanups = () => {
        if (shown === self) shown = null;
        for (let cleanup = panelMediaCleanups.pop(); cleanup; cleanup = panelMediaCleanups.pop()) cleanup();
      };
      const page = createPageHold(help, "jePanelSheet");
      let open = false;
      let incomplete = false;
      const hiding = [], showingAgain = [];
      const wishes = /* @__PURE__ */ new Map(), wantedPanes = /* @__PURE__ */ new Set();
      const wanted = (slug) => {
        if (!open || wantedPanes.has(slug)) return;
        wantedPanes.add(slug);
        wishes.get(slug)?.forEach((fn) => fn());
      };
      const saveWhenLeft = () => {
        if (document.visibilityState === "hidden") saveNow();
      };
      const dispose = () => {
        closePanel(false);
        runPanelCleanups();
      };
      const closePanel = (keepIt = true) => {
        if (!open) return;
        const asSet = keepIt && !!JE.live && !use.inUse() && !help.querySelector('[aria-modal="true"]') && !mediaTagsMissing() && !JE.getSettingsSaveState?.().pending && !incomplete && Date.now() - builtAt < OLDEST_MS;
        open = false;
        if (autoCloseTimer) clearTimeout(autoCloseTimer);
        if (closeOpenPanel === closePanel) closeOpenPanel = null;
        for (const fn of hiding) fn();
        if (keepIt) saveNow();
        stopNavigation?.();
        backStep.close();
        help.remove();
        page.release();
        if (opener && opener.isConnected) {
          pressOnce();
          opener.focus({ preventScroll: true });
        }
        document.removeEventListener("keydown", closeHelp);
        document.removeEventListener("mousemove", handleMouseMove);
        document.removeEventListener("mouseup", handleMouseUp);
        document.removeEventListener("visibilitychange", saveWhenLeft);
        use.stop();
        document.addEventListener("keydown", JE.keyListener, true);
        const markup = asSet && JE.getSettingsSaveState?.().current ? markupNow() : "";
        if (markup && asStored(markup)) keep(self, self.shows(markup));
        else if (keepIt) runPanelCleanups();
      };
      const resetAutoCloseTimer = () => {
        if (!open) return;
        if (autoCloseTimer) clearTimeout(autoCloseTimer);
        autoCloseTimer = setTimeout(() => {
          if (!isMouseInside && document.getElementById(PANEL_ID)) closePanel();
        }, Number(JE.CONFIG.HELP_PANEL_AUTOCLOSE_DELAY));
      };
      const setHeaderCursor = (cursor) => {
        const header = queryElement(help, ".panel-header");
        if (header) header.style.cursor = cursor;
      };
      const handleMouseDown = (e) => {
        if (!closestTarget(e, ".panel-header")) return;
        if (closestTarget(e, ".preset-box, button, a, input, select")) return;
        isDragging = true;
        offset = { x: e.clientX - help.getBoundingClientRect().left, y: e.clientY - help.getBoundingClientRect().top };
        setHeaderCursor("grabbing");
        e.preventDefault();
        resetAutoCloseTimer();
      };
      const handleMouseMove = (e) => {
        if (isDragging) {
          help.style.left = `${e.clientX - offset.x}px`;
          help.style.top = `${e.clientY - offset.y}px`;
          help.style.transform = "none";
        }
        resetAutoCloseTimer();
      };
      const handleMouseUp = () => {
        isDragging = false;
        setHeaderCursor("grab");
        resetAutoCloseTimer();
      };
      help.addEventListener("mousedown", handleMouseDown);
      help.addEventListener("mouseenter", () => {
        isMouseInside = true;
        if (autoCloseTimer) clearTimeout(autoCloseTimer);
      });
      help.addEventListener("mouseleave", () => {
        isMouseInside = false;
        resetAutoCloseTimer();
      });
      help.addEventListener("click", resetAutoCloseTimer);
      help.addEventListener("wheel", (e) => {
        e.stopPropagation();
        resetAutoCloseTimer();
      });
      for (const type of ["keydown", "focusin", "touchstart"]) help.addEventListener(type, resetAutoCloseTimer, { capture: true, passive: true });
      const searchProviders = [];
      const ctx = {
        help,
        pluginShortcuts: pluginShortcutList(JE.pluginConfig.Shortcuts),
        resetAutoCloseTimer,
        onClose: (fn) => {
          panelMediaCleanups.push(fn);
        },
        onHide: (fn) => {
          hiding.push(fn);
        },
        onShowAgain: (fn) => {
          showingAgain.push(fn);
        },
        whenWanted: (pane, fn) => {
          wishes.set(pane, [...wishes.get(pane) ?? [], fn]);
        },
        saveLater: () => {
          unsaved = true;
        },
        incomplete: () => {
          incomplete = true;
          if (kept?.panel === self) dropKept();
        },
        closePanel: () => closePanel(),
        /**
         * Let the settings search find a section's controls. Choosing a
         * result opens the provider's pane first, then runs the result.
         * Returns a function that unregisters it.
         */
        registerSearch: (provider) => {
          searchProviders.push(provider);
          return () => {
            const i = searchProviders.indexOf(provider);
            if (i >= 0) searchProviders.splice(i, 1);
          };
        },
        /** Show a pane by its data-pane slug (set by the section nav below). */
        openPane: () => false,
        /** Search again after a section arrived late (set by the section nav below). */
        refreshSearch: () => {
        },
        mediaTagsPending: mediaTags.pending(),
        ...theme
      };
      const placeholder = ctx.mediaTagsPending;
      const partsNow = (colours = theme) => ({ ...ctx, ...colours, pluginShortcuts: pluginShortcutList(JE.pluginConfig.Shortcuts), mediaTagsPending: placeholder });
      const builtHtml = internal.buildPanelHtml?.(partsNow()) ?? "", builtSettings = JSON.stringify(JE.currentSettings);
      help.innerHTML = builtHtml;
      const coloursNow = () => {
        const { blur: _, ...now } = readTheme();
        return now;
      };
      const markupNow = () => internal.buildPanelHtml?.(partsNow(coloursNow())) ?? "";
      help.style.setProperty("--je-panel-box", ctx.presetBoxBackground ?? null);
      help.style.setProperty("--je-panel-toggle-accent", ctx.toggleAccentColor ?? null);
      document.body.appendChild(help);
      let stopNavigation;
      const builtAt = Date.now();
      const wiredTo = () => [apiClient(), apiClient().accessToken?.(), JE.userConfig, JE.currentSettings];
      const wired = wiredTo();
      const words = (markup) => markup.replace(/<[^>]*>/g, ""), builtWords = words(builtHtml);
      const asStored = (markup) => {
        const tags = markup.match(/<input type="checkbox"[^>]*>/g) ?? [];
        const now = new Map(tags.map((tag) => [/ id="([^"]+)"/.exec(tag)?.[1], tag]));
        return words(markup) === builtWords && queryElements(help, 'input[type="checkbox"][id]').every((box) => {
          const tag = now.get(box.id);
          return !tag || !(box instanceof HTMLInputElement) || box.checked === / checked\b/.test(tag) && box.disabled === / disabled\b/.test(tag);
        });
      };
      const tabbables = () => {
        const checkedGroups = new Set(queryElements(help, 'input[type="radio"]:checked').map((r) => r instanceof HTMLInputElement ? r.name : ""));
        return queryElements(help, 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])').filter((el) => el.tabIndex >= 0 && !el.closest("[inert], [hidden]") && el.getClientRects().length > 0 && !(el instanceof HTMLInputElement && el.type === "radio" && !el.checked && checkedGroups.has(el.name)));
      };
      help.addEventListener("keydown", (e) => {
        if (e.key !== "Tab") return;
        const list = tabbables();
        const first = list[0];
        const last = list[list.length - 1];
        if (!first || !last) return;
        const active = document.activeElement;
        if (e.shiftKey && (active === first || active === help)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      });
      internal.wirePanelResize?.(ctx);
      internal.wireShortcutEditor?.(ctx);
      const nav = buildSectionNav({
        ctx,
        providers: searchProviders,
        wanted,
        // Remembered for the next opening.
        remember(slug) {
          JE.currentSettings.lastOpenedTab = slug;
          unsaved = true;
        }
      });
      if (nav) panelMediaCleanups.push(nav.dispose);
      const sendBack = (to) => {
        to.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      };
      const windowOver = () => queryElements(help, '[aria-modal="true"]').pop();
      const closeHelp = (ev) => {
        const isBack = ev.type === "keydown" && isTvBackKey(ev);
        const isQuestion = ev instanceof KeyboardEvent && ev.type === "keydown" && isQuestionMark(ev.key) && !isEditableKeyboardTarget(ev.target);
        if (isBack) ev.preventDefault();
        const over = isBack && windowOver();
        if (over && !(ev.target instanceof Node && over.contains(ev.target))) {
          ev.stopPropagation();
          sendBack(over);
          return;
        }
        if (isBack) JE.core?.ui?.swallowTvBack?.();
        if (isBack && (nav?.leaveSearch() || stepping && nav?.leaveSection())) {
          ev.stopPropagation();
          return;
        }
        if (isBack || isQuestion || ev.type === "click" && ev.target instanceof Element && ev.target.id === "closeSettingsPanel") {
          ev.stopPropagation();
          closePanel();
        }
      };
      let stepping = false;
      const stepBack = (left) => {
        const active = document.activeElement;
        stepping = true;
        sendBack(help.contains(active) && active || help);
        stepping = false;
        if (!left) closePanel();
      };
      const levels = () => 1 + (nav?.levels() ?? 0) + Number(!!windowOver() || !!queryElement(help, ".shortcut-key:focus"));
      help.addEventListener("keydown", (ev) => {
        if (ev.key.length !== 1) return;
        if (isQuestionMark(ev.key) && !isEditableKeyboardTarget(ev.target)) return;
        ev.stopPropagation();
      });
      const closeButton = document.getElementById("closeSettingsPanel");
      if (!closeButton) throw new TypeError("Missing panel control #closeSettingsPanel");
      closeButton.addEventListener("click", closeHelp);
      internal.wireSettingsListeners?.(ctx);
      if (!ctx.mediaTagsPending) internal.wireTagLooks?.(ctx);
      internal.wireHiddenContentListeners?.(ctx);
      featureCtx.peer("spoilerBlur")?.wireSettings?.(ctx);
      internal.wireMiscSettingsControls?.(ctx);
      if (!ctx.mediaTagsPending) internal.wireTagGroupEditor?.(ctx);
      internal.wireLanguageControls?.(ctx);
      let mediaTagsMissing = () => false;
      if (ctx.mediaTagsPending) mediaTagsMissing = mediaTags.buildWhenWanted(ctx, () => open && help.isConnected && sameOpeningIdentity());
      else internal.wireMediaTagsHub?.(ctx);
      const search = () => queryInput(help, "#jePanelSearch");
      const use = watchUse(help, search, !!JE.userConfig.shortcuts);
      const main = () => queryElement(help, ".je-panel-main");
      const goTo = (at) => {
        const box = search();
        if (box && at.query) {
          box.value = at.query;
          box.focus();
          box.dispatchEvent(new Event("input", { bubbles: true }));
        }
        const column = main();
        if (column) column.scrollTop = at.scroll;
        focusAgain(help, at.focused);
      };
      help.remove();
      let shownBefore = false;
      const self = {
        isOpen: () => open && help.isConnected,
        shows: (markup = markupNow()) => [currentUserKey(), wiredTo().every((part, i) => part === wired[i]), JSON.stringify(coloursNow()), JSON.stringify(JE.currentSettings), markup].join("\n"),
        show(same, at) {
          sameOpeningIdentity = same;
          opener = at?.opener ?? (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null);
          open = true;
          isMouseInside = at?.mouseInside ?? false;
          closeOpenPanel = closePanel;
          wantedPanes.clear();
          nav?.clearSearch();
          Object.assign(help.style, { top: "50%", left: "50%", transform: "translate(-50%, -50%)" }, at?.moved && { ...at.moved, transform: "none" });
          help.style.display = "flex";
          document.body.appendChild(help);
          stopNavigation = JE.core?.navigation?.onNavigate(() => closePanel());
          document.addEventListener("mousemove", handleMouseMove);
          document.addEventListener("mouseup", handleMouseUp);
          document.addEventListener("keydown", closeHelp);
          document.addEventListener("visibilitychange", saveWhenLeft);
          use.watch();
          document.removeEventListener("keydown", JE.keyListener, true);
          if (shownBefore) for (const fn of showingAgain) fn();
          shownBefore = true;
          nav?.start(at?.pane ?? JE.currentSettings.lastOpenedTab, !!at?.paneOpen);
          if (/\blayout-(?:tv|mobile)\b/.test(document.documentElement.className)) backStep.open(stepBack, levels);
          resetAutoCloseTimer();
          const column = main();
          if (column?.scrollTop) column.scrollTop = 0;
          page.hold();
          if (at) goTo(at);
        },
        dispose,
        inUse: () => open && help.isConnected && (!!JE.getSettingsSaveState?.().pending || use.inUse()),
        outdated: ({ config, settings, documents, words: words2 }) => words2 || documents.size > 0 || [...settings].some((name) => name !== "lastOpenedTab") && builtSettings !== JSON.stringify(JE.currentSettings) || config.size > 0 && (!ctx.mediaTagsPending || builtHtml !== internal.buildPanelHtml?.(partsNow())),
        again() {
          const place = this.place();
          dispose();
          openPanel(sameOpeningIdentity, place);
        },
        // (A change on its way is no reason to wait: it is saved over what has arrived.)
        renew() {
          if (!use.inUse()) {
            this.again();
            return;
          }
          incomplete = true;
          const look = setInterval(() => {
            if (!use.inUse()) this.again();
          }, IN_USE_PAUSE_MS);
          panelMediaCleanups.push(() => {
            clearInterval(look);
          });
        },
        place: () => ({
          pane: queryElement(help, ".je-pane.active")?.dataset.pane,
          paneOpen: !!queryElement(help, ".je-panel-body")?.classList.contains("je-pane-open"),
          query: search()?.value ?? "",
          scroll: main()?.scrollTop ?? 0,
          focused: focusedControl(help),
          opener,
          moved: help.style.transform === "none" ? { left: help.style.left, top: help.style.top } : null,
          mouseInside: isMouseInside
        })
      };
      return self;
    }
  }
  installUiPanel(panelHost());
})();
})();
//# sourceMappingURL=ui-panel.js.map
