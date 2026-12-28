(() => {
"use strict";
(() => {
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

  // client/src/core/ui/message-line.ts
  function messageLine(document2, quiet = false) {
    let line = document2.getElementById("je-messages");
    if (!line) {
      line = document2.createElement("div");
      line.id = "je-messages";
      line.setAttribute("aria-live", "polite");
      document2.body.append(line);
    }
    if (!quiet) for (const box of document2.querySelectorAll("#je-messages>*,.jellyfin-enhanced-toast,.je-tie-toast")) {
      const layer = +box.style.zIndex || 99999;
      if (layer < 1e5) box.style.zIndex = `${layer - 1}`;
    }
    return line;
  }

  // client/src/core/ui/tap-tracker.ts
  function createTapTracker(element, onTap, host) {
    const TAP_MOVE_THRESHOLD_PX = 10;
    const SCROLL_QUIET_WINDOW_MS = 100;
    let trackedTouchId = null;
    let startX = 0;
    let startY = 0;
    let moved = false;
    let stoppedFling = false;
    const exceedsThreshold = (touch) => Math.abs(touch.clientX - startX) > TAP_MOVE_THRESHOLD_PX || Math.abs(touch.clientY - startY) > TAP_MOVE_THRESHOLD_PX;
    return {
      start(e) {
        if (trackedTouchId !== null || e.targetTouches.length > 1) {
          trackedTouchId = null;
          return;
        }
        const touch = Array.from(e.changedTouches).find((t) => host.contains(element, t.target)) || e.changedTouches[0];
        if (!touch) return;
        trackedTouchId = touch.identifier;
        moved = false;
        stoppedFling = host.scrolledRecentlyWithin(element, SCROLL_QUIET_WINDOW_MS);
        startX = touch.clientX;
        startY = touch.clientY;
      },
      move(e) {
        if (moved || trackedTouchId === null) return;
        const touch = Array.from(e.touches).find((t) => t.identifier === trackedTouchId);
        if (touch && exceedsThreshold(touch)) {
          moved = true;
        }
      },
      // System gestures (e.g. iOS edge swipes) cancel the touch without a touchend.
      cancel() {
        trackedTouchId = null;
      },
      end(e) {
        const touch = Array.from(e.changedTouches).find((t) => t.identifier === trackedTouchId);
        if (!touch) return;
        trackedTouchId = null;
        if (moved || stoppedFling || e.targetTouches.length > 0 || exceedsThreshold(touch)) {
          e.preventDefault();
          return;
        }
        onTap(e);
      }
    };
  }

  // client/src/core/ui/tv-back.ts
  function isTvBackKey(event) {
    const key = "key" in event ? event.key : void 0;
    const code = "keyCode" in event ? event.keyCode : void 0;
    return code !== 229 && (key === "Escape" || key === "BrowserBack" || key === "GoBack" || code === 27 || code === 10009 || code === 461);
  }

  // client/src/core/ui/player-over.ts
  var PLAYERS = [["#/video", () => !document.querySelector(".videoPlayerContainer, .youtubePlayerContainer")], ["#/queue", () => !!document.querySelector(".mediaPlayerAudio:not([src]):empty")]];
  var isOver = () => PLAYERS.some(([page, over]) => window.location.hash.startsWith(page) && over());

  // client/src/core/ui/window-step.ts
  var MARK = "jeWindows";
  var SETTINGS = "jellyfin-enhanced-panel";
  var SURELY_BACK_MS = 1e3;
  var isRecord = (value) => typeof value === "object" && value !== null;
  var isMark = (value) => isRecord(value) && Array.isArray(value.ids);
  var stateNow = () => {
    const state = history.state;
    return isRecord(state) ? state : {};
  };
  var beside = () => JSON.stringify([location.href, { ...stateNow(), [MARK]: void 0 }]);
  function markNow() {
    const mark = stateNow()[MARK], known = isMark(mark);
    return known && mark.beside === beside() ? mark : { ids: known ? mark.ids : [], steps: 0 };
  }
  function write(mark, how = "replaceState") {
    const { [MARK]: before, ...others } = stateNow();
    history[how](mark.ids.length || mark.still ? { ...others, [MARK]: { ...mark, beside: beside() } } : others, "", location.href);
  }
  var dialogsNow = () => {
    const { usr } = stateNow();
    return isRecord(usr) && Array.isArray(usr.dialogs) ? usr.dialogs.length : 0;
  };
  var settingsLeave = () => !!stateNow().jeSettings && !document.getElementById(SETTINGS);
  function createWindowSteps(host) {
    const open = [];
    let count = 0, ours = false;
    const isOpen = (id) => open.some((one) => one.id === id);
    function left() {
      const { ids, steps } = markNow();
      let closed = 0;
      while (closed < steps && !isOpen(ids[ids.length - 1 - closed])) closed++;
      return closed;
    }
    function place() {
      for (const one of open) {
        const mark = markNow(), { ids, steps } = mark;
        if (one.placed || mark.leaving || settingsLeave() || one.address !== location.href || dialogsNow() > one.dialogs) continue;
        one.placed = true;
        if (left()) {
          write({ ids: [...ids.slice(0, -1), one.id], steps });
          continue;
        }
        const still = mark.still || history.scrollRestoration === "auto";
        if (still) {
          write({ ...mark, still });
          history.scrollRestoration = "manual";
        }
        write({ ids: [...ids, one.id], steps: steps + 1 }, "pushState");
        if (still) history.scrollRestoration = "auto";
      }
    }
    const leavePlayer = () => {
      if (isOver()) history.back();
    };
    function giveBack() {
      const steps = left(), mark = markNow();
      if (!steps || mark.leaving || settingsLeave() || isOver()) return;
      ours = true;
      write({ ...mark, leaving: true });
      history.go(-steps);
    }
    function letScroll() {
      history.scrollRestoration = "auto";
      const mark = markNow();
      if (mark.still) write({ ...mark, still: false });
    }
    function heard(event) {
      if (event.type.endsWith("hashchange")) {
        giveBack();
        return;
      }
      const mark = markNow(), gone = open.filter(({ id, placed }) => placed && !mark.ids.includes(id)).reverse(), theirs = !ours;
      ours = false;
      if (mark.leaving) write({ ...mark, leaving: false });
      if (mark.still) setTimeout(letScroll);
      for (const one of gone) one.close();
      if (!(gone.length || mark.still) || !isOver()) {
        place();
        return;
      }
      if (theirs) leavePlayer();
      else setTimeout(leavePlayer, SURELY_BACK_MS);
    }
    host.onHistoryStep(heard);
    return {
      windowStep(element, close) {
        if (!/\blayout-(?:tv|mobile)\b/.test(document.documentElement.className) || element.closest(`#${SETTINGS}`)) return () => {
        };
        const own = {
          id: `${Date.now()}:${++count}`,
          address: location.href,
          close,
          placed: false,
          // A menu it was opened from closes a moment later, with a step back of its own.
          dialogs: Math.max(0, dialogsNow() - (document.querySelector(".actionSheet") ? 1 : 0))
        };
        open.push(own);
        place();
        return (goesOn) => {
          const at = open.indexOf(own);
          if (at < 0) return;
          open.splice(at, 1);
          if (goesOn !== true) setTimeout(giveBack);
        };
      },
      /** Whether Back closes a window now: one of this page, not one that still stands there from another. */
      onWindowStep: () => markNow().ids.some(isOpen)
    };
  }

  // client/src/core/ui/runtime.ts
  var SCROLL_REST_MS = 250;
  function createUi(host) {
    const document2 = host.document;
    if (document2.body) messageLine(document2);
    function injectCss(id, css) {
      document2.getElementById(id)?.remove();
      const style = document2.createElement("style");
      style.id = id;
      style.textContent = css;
      document2.head.appendChild(style);
    }
    function removeCss(id) {
      const existing = document2.getElementById(id);
      existing?.remove();
      return !!existing;
    }
    let lastToast = null;
    function toast(html, duration, options) {
      const configured = host.toastDuration();
      if (configured === 0 && !options?.unseen) return null;
      const action = options?.action;
      const ms = Math.max(duration ?? configured ?? 1500, action ? 6e3 : 0);
      const themeVars = host.themeVariables();
      const toastBg = themeVars.secondaryBg || "linear-gradient(135deg, rgba(0,0,0,0.9), rgba(40,40,40,0.9))";
      const toastBorder = `1px solid ${themeVars.primaryAccent || "rgba(255,255,255,0.1)"}`;
      const blurValue = themeVars.blur || "30px";
      const until = host.monotonicNow() + ms, covered = !action && !options?.unseen && lastToast?.isOpen() && lastToast.until <= until ? lastToast : null;
      const t = document2.createElement("div");
      t.className = "jellyfin-enhanced-toast";
      Object.assign(t.style, {
        position: "fixed",
        bottom: "20px",
        right: "20px",
        transform: covered ? "translateX(0)" : "translateX(100%)",
        background: toastBg,
        color: "#fff",
        padding: "10px 14px",
        borderRadius: "8px",
        zIndex: 99999,
        fontSize: "clamp(13px, 2vw, 16px)",
        textShadow: "-1px -1px 10px black",
        fontWeight: "500",
        boxShadow: "0 4px 20px rgba(0,0,0,0.3)",
        backdropFilter: `blur(${blurValue})`,
        border: toastBorder,
        transition: "transform 0.3s ease-out",
        maxWidth: "clamp(280px, 80vw, 350px)"
      });
      if (options?.failed) t.setAttribute("role", "alert");
      (options?.failed ? document2.body : messageLine(document2, options?.unseen)).appendChild(t);
      if (options?.unseen) t.style.clipPath = "inset(50%)";
      t.innerHTML = html;
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        t.style.transform = "translateX(100%)";
        host.setTimeout(() => t.remove(), 300);
      };
      if (action) {
        Object.assign(t.style, { display: "flex", alignItems: "center", gap: "12px" });
        const button = document2.createElement("button");
        button.type = "button";
        button.className = "jellyfin-enhanced-toast-action";
        button.textContent = action.label;
        Object.assign(button.style, {
          background: "transparent",
          border: "none",
          color: themeVars.primaryAccent || "#00a4dc",
          cursor: "pointer",
          font: "inherit",
          fontWeight: "700",
          textTransform: "uppercase",
          padding: "4px 6px",
          marginLeft: "auto"
        });
        button.addEventListener("click", () => {
          close();
          action.onClick();
        });
        t.appendChild(button);
      }
      covered?.element.remove();
      if (!options?.unseen) lastToast = action ? null : { element: t, until, isOpen: () => !closed && t.isConnected };
      if (!covered) host.setTimeout(() => t.style.transform = "translateX(0)", 10);
      host.setTimeout(close, ms);
      return t;
    }
    let lastScrollTs = 0;
    let lastScrollTarget = null;
    let scrollingUntil = 0;
    document2.addEventListener("scroll", (event) => {
      lastScrollTs = host.now();
      lastScrollTarget = event.target;
      scrollingUntil = host.monotonicNow() + SCROLL_REST_MS;
    }, { capture: true, passive: true });
    function isScrolling() {
      return host.monotonicNow() < scrollingUntil;
    }
    const tapHost = {
      contains: host.contains,
      scrolledRecentlyWithin: (element, quietWindow) => host.now() - lastScrollTs < quietWindow && host.contains(lastScrollTarget, element)
    };
    function addTouchTapListener(element, onTap) {
      const tracker = createTapTracker(element, onTap, tapHost);
      element.addEventListener("touchstart", tracker.start, { passive: true });
      element.addEventListener("touchmove", tracker.move, { passive: true });
      element.addEventListener("touchcancel", tracker.cancel, { passive: true });
      element.addEventListener("touchend", tracker.end, { passive: false });
    }
    function addDelegatedTouchTapListener(root, resolveElement, onTap) {
      const trackers = /* @__PURE__ */ new WeakMap();
      const trackerFor = (e, create) => {
        const target = e.target;
        const element = host.isElement(target) ? resolveElement(target) : null;
        if (!element) return null;
        let tracker = trackers.get(element);
        if (!tracker && create) {
          tracker = createTapTracker(element, (event) => onTap(event, element), tapHost);
          trackers.set(element, tracker);
        }
        return tracker || null;
      };
      root.addEventListener("touchstart", (e) => {
        trackerFor(e, true)?.start(e);
      }, { passive: true });
      root.addEventListener("touchmove", (e) => {
        trackerFor(e, false)?.move(e);
      }, { passive: true });
      root.addEventListener("touchcancel", (e) => {
        trackerFor(e, false)?.cancel();
      }, { passive: true });
      root.addEventListener("touchend", (e) => {
        trackerFor(e, false)?.end(e);
      }, { passive: false });
    }
    function isTvLayout() {
      return document2.documentElement.classList.contains("layout-tv");
    }
    let swallowBackUntil = 0;
    function swallowTvBack() {
      if (isTvLayout()) swallowBackUntil = host.monotonicNow() + 500;
    }
    function rememberFocus(fallback) {
      const opener = document2.activeElement;
      return () => {
        if (!opener || opener === document2.body) return;
        const disabled = "disabled" in opener && opener.disabled === true;
        const target = disabled ? fallback?.(opener) : opener;
        if (!(target instanceof HTMLElement)) return;
        if (isTvLayout()) {
          pressOnce();
          target.focus();
        } else if (!target.matches("input, textarea")) {
          pressOnce();
          target.focus({ preventScroll: true });
        }
      };
    }
    host.onKeydownCapture((event) => {
      if (!swallowBackUntil || !isTvBackKey(event)) return;
      if (!event.repeat && host.monotonicNow() > swallowBackUntil) {
        swallowBackUntil = 0;
        return;
      }
      if (event.repeat) swallowTvBack();
      event.preventDefault();
      event.stopImmediatePropagation();
    });
    function ensureSkeletonCss() {
      if (document2.getElementById("je-skeleton-css")) return;
      injectCss("je-skeleton-css", `
            .je-skeleton-row { overflow: hidden; }
            .je-skeleton-bar { width: 12em; height: 1.4em; border-radius: 6px; margin-bottom: 0.5em; }
            .je-skeleton-cards { display: flex; }
            .je-skeleton-cards > .card { flex: 0 0 auto; }
            .je-skeleton-cards > .card > .cardBox { margin-inline-start: 0; margin-inline-end: 1.2em; }
            .je-skeleton-card { border-radius: 8px; }
            .je-skeleton-text { height: 1.2em; width: 70%; margin: 0.4em auto 0; border-radius: 4px; }
            .je-skeleton-grid { display: grid; gap: 1em; grid-template-columns: repeat(auto-fill, minmax(min(var(--je-skeleton-min, 340px), 100%), 1fr)); }
            .je-skeleton-block { height: var(--je-skeleton-height, 7em); border-radius: 6px; }
            .je-skeleton-bar, .je-skeleton-card, .je-skeleton-text, .je-skeleton-block {
                background: linear-gradient(90deg, rgba(255,255,255,0.06) 25%, rgba(255,255,255,0.14) 50%, rgba(255,255,255,0.06) 75%);
                background-size: 200% 100%;
                animation: je-skeleton-shimmer 1.4s ease-in-out infinite;
            }
            @keyframes je-skeleton-shimmer {
                from { background-position: 200% 0; }
                to { background-position: -200% 0; }
            }
            @media (prefers-reduced-motion: reduce) {
                .je-skeleton-bar, .je-skeleton-card, .je-skeleton-text, .je-skeleton-block { animation: none; }
            }
        `);
    }
    function createSkeletonRows(titles, cards = 10, tiles = false) {
      ensureSkeletonCss();
      const el = document2.createElement("div");
      el.setAttribute("role", "status");
      const shape = tiles ? "overflowBackdrop" : "overflowPortrait";
      const card = `<div class="card ${shape}Card"><div class="cardBox cardBox-bottompadded"><div class="cardScalable"><div class="cardPadder cardPadder-${shape} je-skeleton-card"></div></div>` + (tiles ? "" : '<div class="je-skeleton-text"></div><div class="je-skeleton-text" style="width:45%"></div>') + "</div></div>";
      const heading = (title) => {
        const words = `<h2 class="sectionTitle sectionTitle-cards">${escapeHtml(title)}</h2>`;
        return tiles ? words : `<span class="sectionTitleTextButton">${words}</span>`;
      };
      el.innerHTML = titles.map(
        (title) => '<div class="verticalSection je-skeleton-row">' + (title ? heading(title) : '<div class="je-skeleton-bar"></div>') + `<div class="je-skeleton-cards${isTvLayout() ? " itemsContainer-tv" : ""}">` + card.repeat(cards) + "</div></div>"
      ).join("");
      return el;
    }
    function skeletonGridHtml(count, opts = {}) {
      ensureSkeletonCss();
      const { minWidth = "340px", height = "7em", label = "" } = opts;
      return `<div class="je-skeleton-grid" role="status" aria-label="${escapeHtml(label)}" style="--je-skeleton-min:${minWidth};--je-skeleton-height:${height}">` + '<div class="je-skeleton-block"></div>'.repeat(count) + "</div>";
    }
    function skeletonGrid(...options) {
      const el = document2.createElement("div");
      el.innerHTML = skeletonGridHtml(...options);
      return el;
    }
    return {
      escapeHtml,
      toast,
      injectCss,
      removeCss,
      createSkeletonRows,
      skeletonGridHtml,
      skeletonGrid,
      isScrolling,
      addTouchTapListener,
      addDelegatedTouchTapListener,
      isTvLayout,
      isTvBackKey,
      swallowTvBack,
      rememberFocus,
      ...createWindowSteps(host)
    };
  }

  // client/src/host/context.ts
  function createFeatureContext(feature, core2, slots) {
    const own = {};
    const bind = (keys, target) => {
      for (const key of keys) {
        Object.defineProperty(own, key, {
          enumerable: true,
          get: () => target()[key],
          set: (value) => {
            target()[key] = value;
          }
        });
      }
    };
    bind(slots.facades ?? [], () => core2);
    const internalsObject = slots.internalsObject;
    if (slots.internalSlots?.length) {
      if (!internalsObject) throw new Error(`${feature}: internal slots need the host's internalsObject accessor`);
      bind(slots.internalSlots, internalsObject);
    }
    return {
      feature,
      core: core2,
      own,
      peer: (name) => core2[name]
    };
  }
  function publishFeatureContext(core2) {
    if (typeof core2.featureContext === "function") return;
    Object.defineProperty(core2, "featureContext", { value: createFeatureContext, configurable: true, writable: true, enumerable: false });
  }

  // client/src/host/ui-host.ts
  var STEPS = ["popstate", "je:popstate", "hashchange", "je:hashchange"];
  function uiBridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must be initialized before UI core");
    return host.JellyfinEnhanced;
  }
  function browserUiHost(bridge2) {
    return {
      document,
      now: () => Date.now(),
      monotonicNow: () => window.performance.now(),
      setTimeout: (callback, delay) => window.setTimeout(callback, delay),
      onKeydownCapture: (listener) => {
        window.addEventListener("keydown", listener, true);
        return () => window.removeEventListener("keydown", listener, true);
      },
      onHistoryStep: (listener) => {
        for (const step of STEPS) window.addEventListener(step, listener);
        return () => {
          for (const step of STEPS) window.removeEventListener(step, listener);
        };
      },
      toastDuration: () => bridge2.CONFIG?.TOAST_DURATION,
      themeVariables: () => bridge2.themer?.getThemeVariables() ?? {},
      contains: (parent, child) => parent instanceof Node && child instanceof Node && parent.contains(child),
      isElement: (target) => target instanceof Element
    };
  }

  // client/src/core/ui/entry.ts
  var bridge = uiBridge();
  var core = bridge.core ?? (bridge.core = {});
  publishFeatureContext(core);
  var ui = core.ui ?? (core.ui = createUi(browserUiHost(bridge)));
  bridge.escapeHtml = ui.escapeHtml;
  bridge.toast = ui.toast;
})();
})();
//# sourceMappingURL=ui-kit.js.map
