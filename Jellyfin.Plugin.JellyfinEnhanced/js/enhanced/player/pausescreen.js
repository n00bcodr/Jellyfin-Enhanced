(() => {
"use strict";
(() => {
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

  // client/src/features/shared/host.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize first");
    return host.JellyfinEnhanced;
  }

  // client/src/features/shared/date-locale.ts
  var dateLocale = () => bridge().core?.mediaLanguage?.dateLocale?.();

  // client/src/features/player/pause-view.ts
  function followEnd(draw) {
    draw();
    const timer = setInterval(draw, 3e4), choices = ["ratechange", "seeked"];
    for (const choice of choices) document.addEventListener(choice, draw, true);
    return () => {
      clearInterval(timer);
      for (const choice of choices) document.removeEventListener(choice, draw, true);
    };
  }
  function renderPauseProgress(progressBar, progressMeta, current, duration, speed, t) {
    const fill = progressBar.firstElementChild;
    const pct = duration > 0 ? Math.max(0, Math.min(100, current / duration * 100)) : 0;
    if (fill instanceof HTMLElement) fill.style.width = `${pct}%`;
    const timeEl = progressMeta.querySelector(".progress-time");
    const endsAtEl = progressMeta.querySelector(".progress-ends-at");
    const percentageEl = progressMeta.querySelector(".progress-percentage");
    if (timeEl) {
      timeEl.textContent = `${formatClock(current)} / ${formatClock(duration)}`;
    }
    if (percentageEl) {
      percentageEl.textContent = t("pausescreen_watched_percent", { percent: Math.round(pct) });
    }
    if (endsAtEl) {
      if (duration > 0 && current < duration) {
        const remainingSeconds = (duration - current) / (speed || 1);
        const endTime = new Date(Date.now() + remainingSeconds * 1e3);
        const formattedEndTime = endTime.toLocaleTimeString(dateLocale(), { hour: "numeric", minute: "2-digit" });
        endsAtEl.textContent = t("pausescreen_ends_at", { time: formattedEndTime });
      } else {
        endsAtEl.textContent = "";
      }
    }
  }
  function formatRuntime(runTimeTicks) {
    if (!runTimeTicks) return "";
    const totalMinutes = Math.floor(runTimeTicks / 6e8);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
  }
  var worthRetrying = (status) => status >= 500 || status === 408 || status === 429;
  function formatClock(sec) {
    if (!isFinite(sec) || sec <= 0) return "0:00";
    const s = Math.floor(sec % 60).toString().padStart(2, "0");
    const m = Math.floor(sec / 60 % 60).toString().padStart(2, "0");
    const h = Math.floor(sec / 3600);
    return h > 0 ? `${h}:${m}:${s}` : `${Number(m)}:${s}`;
  }
  function continuesPlayback(JE2, video) {
    return !!video?.isConnected && !!JE2.isVideoPage?.();
  }
  var WINDOWS = '[data-je-own-keys], #jellyfin-enhanced-panel, .je-bm-player-modal-overlay, .dialogContainer .dialog, .dialog.opened, .actionSheet, .MuiModal-root, [role="dialog"]:not(#pause-screen-overlay)';
  var inWindow = (target) => target instanceof Element && !!target.closest(WINDOWS);
  var isPress = (event) => event.key === "Enter" || event.key === " " || event.code === "Space" || event.keyCode === 13;
  var windowOpen = () => [...document.querySelectorAll(WINDOWS)].some((element) => {
    const { display, visibility } = getComputedStyle(element);
    return display !== "none" && visibility !== "hidden" && !element.closest('.hide, [hidden], [aria-hidden="true"]');
  });
  function pauseImageUrls(kind, item, domain, itemId) {
    const of = (id, tag2) => id ? [`${domain}/Items/${encodeURIComponent(id)}/Images/${kind}${tag2 ? `?tag=${encodeURIComponent(tag2)}` : ""}`] : [];
    const own = kind === "Backdrop" ? item.BackdropImageTags?.[0] : item.ImageTags?.[kind];
    if (own) return of(itemId, own);
    if (kind === "Disc") return [...of(item.ParentId), ...of(item.SeriesId)];
    const [parent, tag] = kind === "Logo" ? [item.ParentLogoItemId, item.ParentLogoImageTag] : [item.ParentBackdropItemId, item.ParentBackdropImageTags?.[0]];
    return tag ? of(parent, tag) : [];
  }

  // client/src/features/player/pause-extensions.ts
  var FIELD = 'input, select, textarea, [contenteditable]:not([contenteditable="false"])';
  var CONTROL = 'button, a[href], summary, [role="button"]';
  function createPauseExtensions(overlay, disc) {
    const slot = document.createElement("div");
    slot.id = "pause-screen-extensions";
    disc.before(slot);
    const filled = new MutationObserver(() => overlay.classList.toggle("pause-screen-extended", !slot.matches(":empty")));
    filled.observe(slot, { childList: true });
    let shown = null;
    const waiting = [];
    function tell(name, itemId) {
      waiting.push(new CustomEvent(`je:pause-screen-${name}`, { detail: { itemId, container: slot } }));
      if (waiting.length > 1) return;
      while (waiting[0]) {
        document.dispatchEvent(waiting[0]);
        waiting.shift();
      }
    }
    function ownsKey(event) {
      if (!(event.target instanceof Node && slot.contains(event.target))) return false;
      const target = event.composedPath()[0];
      return target instanceof Element && (!!target.closest(FIELD) || isPress(event) && !!target.closest(CONTROL));
    }
    slot.addEventListener("wheel", (event) => event.stopPropagation(), { passive: true });
    slot.addEventListener("keydown", (event) => {
      if (ownsKey(event)) event.stopPropagation();
    });
    const pressFirst = (event) => {
      if (!(event.target instanceof Node && slot.contains(event.target))) return;
      for (const type of ["pointerdown", "pointerup"]) {
        slot.addEventListener(type, (press) => press.stopPropagation(), { capture: true, once: true });
        event.target.dispatchEvent(new Event(type, { bubbles: true }));
      }
    };
    window.addEventListener("click", pressFirst, true);
    function close() {
      if (!shown) return;
      const { itemId } = shown;
      shown = null;
      tell("hidden", itemId);
    }
    return {
      ownsKey,
      /** The pause screen describes this title. Each opening starts with an empty slot, in its place whatever a plugin did with it. */
      open(itemId) {
        if (shown?.itemId === itemId) return;
        close();
        slot.replaceChildren();
        disc.before(slot);
        shown = { itemId };
        tell("shown", itemId);
      },
      /** It has closed. Nothing happens when it was not open. */
      close,
      destroy() {
        filled.disconnect();
        window.removeEventListener("click", pressFirst, true);
      }
    };
  }

  // client/src/host/context.ts
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/generated-shared/stub/client/src/features/player/lifetime.ts
  var shared = /* @__PURE__ */ sharedModule("features/player/lifetime");
  var export0 = /* @__PURE__ */ sharedExport(shared, "createPlayerLifetime");

  // client/src/features/player/pause-screen.css
  var pause_screen_default = `
            :root {
              --pause-screen-overlay-bg: rgba(0,0,0,.78);
              --pause-screen-blur: 50px;
              --pause-screen-logo-max-w: 45vw;
              --pause-screen-logo-max-h: 20vh;
              --pause-screen-logo-top: 20vh;
              --pause-screen-logo-left: 8vw;

              --pause-screen-details-top: 45vh;
              --pause-screen-details-left: 8vw;
              --pause-screen-details-gap: 2rem;
              --pause-screen-text-size: 1.2rem;

              --pause-screen-plot-top: 55vh;
              --pause-screen-plot-left: 8vw;
              --pause-screen-plot-max-w: 50vw;
              --pause-screen-plot-font: 1.25rem;

              --pause-screen-progress-top: 85vh;
              --pause-screen-progress-width: 48vw;
              --pause-screen-progress-height: 6px;
              --pause-screen-progress-radius: 999px;

              --pause-screen-disc-w: 26vw;
              --pause-screen-disc-right: 5vw;
              --pause-screen-disc-rot-sec: 60s;
            }

            #pause-screen-overlay {
              position: fixed; inset: 0;
              display: none;
              z-index: 99;
              color: #fff;
              font-family: inherit;
              background: var(--pause-screen-overlay-bg);
            }
            #pause-screen-overlay[aria-hidden="false"] { display: flex; }

            .pause-screen-active .videoOsdBottom { opacity: 0 !important; pointer-events: none !important; }

            /* To show back button when paused */
            .pause-screen-active .skinHeader.osdHeader {
                z-index: 100 !important;
                opacity: 0.9 !important;
                visibility: visible !important;
                background: transparent !important;
                width: 10vw !important;

            }
            .pause-screen-active .skinHeader.osdHeader .headerRight {
                display: none !important;
            }

            .pause-screen-active .skinHeader.osdHeader {
                visibility: hidden !important;
            }

            .pause-screen-active .headerBackButton,
            .pause-screen-active .skinHeader.osdHeader .videoOsd-appBar > button:first-child {
                visibility: visible !important;
            }

            #pause-screen-content {
              position: relative;
              width: 100%; height: 100%;
              backdrop-filter: blur(var(--pause-screen-blur)) brightness(0.5);
              outline: none;
            }

            /* Backdrop image (under everything) */
            #pause-screen-backdrop {
              position: absolute; inset: 0;
              background-position: center;
              background-size: cover;
              opacity: .28;
              pointer-events: none;
            }

            #pause-screen-logo {
              position: absolute;
              max-width: var(--pause-screen-logo-max-w);
              max-height: var(--pause-screen-logo-max-h);
              width: auto; height: auto;
              top: var(--pause-screen-logo-top);
              left: var(--pause-screen-logo-left);
              display: block;
              object-fit: contain;
            }

            #pause-screen-details {
              position: absolute;
              top: var(--pause-screen-details-top);
              left: var(--pause-screen-details-left);
              display: flex; gap: var(--pause-screen-details-gap); align-items: center;
              font-size: var(--pause-screen-text-size);
            }

            #pause-screen-plot {
              position: absolute;
              top: var(--pause-screen-plot-top);
              left: var(--pause-screen-plot-left);
              max-width: var(--pause-screen-plot-max-w);
              height: 25vh; /* Adjusted height */
              display: block;
              font-size: var(--pause-screen-plot-font);
              line-height: 1.6;
              overflow-y: auto;
              text-align: left;
            }

            #pause-screen-disc {
              position: absolute;
              top: calc(50vh - (var(--pause-screen-disc-w) / 2));
              right: var(--pause-screen-disc-right);
              width: var(--pause-screen-disc-w);
              height: auto;
              display: block;
              animation: pause-screen-spin var(--pause-screen-disc-rot-sec) linear infinite;
              z-index: 1;
              filter: brightness(80%);
            }

            /* The slot for other plugins (pause-extensions.ts): in the disc's place while it holds anything */
            #pause-screen-extensions {
              position: absolute;
              top: 50vh;
              right: var(--pause-screen-disc-right);
              transform: translateY(-50%);
              box-sizing: border-box;
              width: var(--pause-screen-disc-w);
              max-height: 70vh;
              overflow-y: auto;
              font-size: var(--pause-screen-text-size);
              z-index: 1;
            }
            #pause-screen-extensions:empty { display: none; }
            #pause-screen-extensions:not(:empty) ~ #pause-screen-disc { display: none; }

            @keyframes pause-screen-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }

            /* Progress UI */
            #pause-screen-progress-wrap {
              position: absolute;
              top: var(--pause-screen-progress-top);
              left: var(--pause-screen-details-left);
              width: var(--pause-screen-progress-width);
              user-select: none;
            }
            #pause-screen-progress-bar {
              width: 100%;
              height: var(--pause-screen-progress-height);
              border-radius: var(--pause-screen-progress-radius);
              background: rgba(255,255,255,.18);
              overflow: hidden;
              position: relative;
            }
            #pause-screen-progress-bar > span {
              display: block;
              height: 100%;
              width: 0%;
              background: rgba(255,255,255,.9);
              forced-color-adjust: none;
            }
            #pause-screen-progress-meta {
              margin-top: .5rem;
              font-size: 0.9rem;
              opacity: .9;
              display: flex;
            }
            #pause-screen-progress-meta span::before {
              content: '•';
              margin: 1em;
            }
            #pause-screen-progress-meta .progress-ends-at::after {
              content: '•';
              margin: 1em;
            }
            #pause-screen-close-btn {
              position: absolute;
              top: 20px;
              right: 20px;
              background: rgba(0,0,0,0.1);
              border: 1px solid rgba(255,255,255,0.2);
              color: white;
              width: 1.5em;
              height: 1.5em;
              border-radius: 50%;
              font-size: 1.5em;
              display: flex;
              align-items: center;
              justify-content: center;
              cursor: pointer;
              z-index: 2;
              transition: background 0.2s;
            }
            #pause-screen-close-btn:hover {
              background: rgba(0,0,0,0.8);
            }
            #pause-screen-close-btn:focus-visible {
              background: rgba(0,0,0,0.8);
              outline: 2px solid #fff;
              outline-offset: 2px;
            }
            .layout-tv #pause-screen-close-btn:focus {
              background: rgba(0,0,0,0.8);
              outline: 2px solid #fff;
              outline-offset: 2px;
            }
            /* Accessibility helpers */
            #pause-screen-focus-start, #pause-screen-focus-end {
              position: fixed; width:1px; height:1px; overflow:hidden; clip: rect(0 0 0 0);
            }
            /* Make this selector more specific to override other plugins */
            #pause-screen-progress-meta .progress-percentage {
                font-size: inherit !important;
                font-weight: normal !important;
                color: inherit !important;
                min-width: auto !important;
                text-align: left !important;
            }

            /* Tablet */
            @media (max-width: 1400px) {
              :root {
                --pause-screen-logo-max-w: 40vw;
                --pause-screen-logo-top: 18vh;
                --pause-screen-logo-left: 6vw;
                --pause-screen-details-top: 42vh;
                --pause-screen-details-left: 6vw;
                --pause-screen-plot-top: 50vh;
                --pause-screen-plot-left: 6vw;
                --pause-screen-plot-max-w: 48vw;
                --pause-screen-disc-w: 24vw;
                --pause-screen-disc-right: 4vw;
                --pause-screen-progress-width: 44vw;
              }
            }

            /* Narrow / Portrait Mobile - Hides Disc */
            @media (max-width: 768px) {
              :root {
                --pause-screen-logo-max-w: 70vw;
                --pause-screen-logo-top: 12vh;
                --pause-screen-logo-left: 50%;
                --pause-screen-progress-width: 80vw;
                --pause-screen-progress-top: 88vh;
              }
              #pause-screen-logo { transform: translateX(-50%); }
              #pause-screen-details {
                left: 50%; transform: translateX(-50%);
                top: 32vh; font-size: 14px; justify-content: center;
              }
              #pause-screen-plot {
                top: 40vh; left: 50%; transform: translateX(-50%);
                max-width: 85vw; text-align: center; font-size: 15px; height: 45vh;
              }
              #pause-screen-disc {
                display: none; /* Hide disc on mobile layouts */
              }
              #pause-screen-extensions { display: none; } /* no room beside the centred text */
              /* Three times side by side with room for their dots do not fit: each keeps to one line, apart without dots */
              #pause-screen-progress-meta { flex-wrap: wrap; justify-content: space-between; column-gap: 1em; }
              #pause-screen-progress-meta span { white-space: nowrap; }
              #pause-screen-progress-meta span::before, #pause-screen-progress-meta .progress-ends-at::after { content: none; }
            }

            /* Mobile Landscape */
            @media (max-height: 500px) and (orientation: landscape) {
              :root {
                --pause-screen-logo-max-h: 18vh;
                --pause-screen-logo-top: 8vh;
                --pause-screen-details-top: 30vh;
                --pause-screen-plot-top: 40vh;
                --pause-screen-plot-max-w: 45vw;
                --pause-screen-plot-font: 14px;
                --pause-screen-progress-top: 78vh;
                --pause-screen-disc-w: 22vw;
              }
              #pause-screen-plot { height: 35vh; }
              #pause-screen-disc { display: block; } /* Show disc again in landscape */
              #pause-screen-extensions { display: block; font-size: .85rem; }
            }

            /* A small phone held sideways: what is centred in the window would reach under a filled slot. It is centred beside it. */
            @media (max-width: 768px) and (max-height: 500px) and (orientation: landscape) {
              .pause-screen-extended #pause-screen-logo,
              .pause-screen-extended #pause-screen-details,
              .pause-screen-extended #pause-screen-plot { left: 38vw; max-width: 64vw; }
              .pause-screen-extended #pause-screen-progress-wrap { width: 64vw; }
            }

            /* Reduced motion: stop spin */
            @media (prefers-reduced-motion: reduce) {
              #pause-screen-disc { animation: none !important; }
            }

            /* Hide absent images */
            #pause-screen-logo:not([src]), #pause-screen-disc:not([src]) { display: none; }

          `;

  // client/src/features/player/pause-styles.ts
  var pauseStyles = pause_screen_default;

  // client/generated-shared/stub/client/src/features/player/host.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/player/host");
  var export02 = /* @__PURE__ */ sharedExport(shared2, "playerHost");

  // client/generated-shared/stub/client/src/features/player/wire.ts
  var shared3 = /* @__PURE__ */ sharedModule("features/player/wire");
  var export03 = /* @__PURE__ */ sharedExport(shared3, "decodeItem");

  // client/src/features/player/pausescreen.ts
  var { JE, ApiClient, ctx } = export02();
  var lifetime = export0(JE, "pause-screen");
  var DOUBLE_CLICK_MS = 500;
  var MAX_KEPT_IMAGES = 6;
  JE.initializePauseScreen = function() {
    if (!JE.currentSettings.pauseScreenEnabled) {
      JE.pauseScreenInstance?.destroy();
      console.log("🪼 Jellyfin Enhanced: Custom Pause Screen is disabled.");
      return;
    }
    const delayMs = (JE.currentSettings.pauseScreenDelaySeconds ?? 5) * 1e3;
    if (JE.pauseScreenInstance?.overlay?.isConnected) {
      JE.pauseScreenInstance.setDelay(delayMs);
      return;
    }
    JE.pauseScreenInstance?.destroy();
    const nowPlaying = () => ctx.own.nowPlaying;
    class JellyfinPauseScreen {
      constructor() {
        this.generation = 0;
        this.destroyed = false;
        this.currentVideo = null;
        this.currentItemId = null;
        this.readyItemId = null;
        this.failedItemId = null;
        // could not be loaded in this pause: shown as an error, asked for again at the next pause
        this.askAgain = false;
        // nobody knew what plays when the pause began: asked once more before the screen would come
        this.syncing = 0;
        this.pictureMissed = false;
        // one did not come in time: asked for again at the next pause
        this.cleanupListeners = null;
        this.imgBlobCache = /* @__PURE__ */ new Map();
        this.itemCache = /* @__PURE__ */ new Map();
        this.fetchAbort = null;
        this.observer = null;
        this.prevFocused = null;
        this.pauseScreenDelayMs = delayMs;
        this.pauseScreenTimer = null;
        this.lastUserInteractionAt = performance.now();
        this.interactionListeners = null;
        this._dismissedThisPause = false;
        this.overlay = document.createElement("div");
        this.overlayContent = document.createElement("div");
        this.overlayLogo = document.createElement("img");
        this.overlayPlot = document.createElement("div");
        this.overlayDetails = document.createElement("div");
        this.overlayDisc = document.createElement("img");
        this.overlayBackdrop = document.createElement("div");
        this.progressWrap = document.createElement("div");
        this.progressBar = document.createElement("div");
        this.progressMeta = document.createElement("div");
        this.focusStart = document.createElement("div");
        this.focusEnd = document.createElement("div");
        this.closeButton = document.createElement("button");
        this.extensions = null;
        this.keyboardListener = null;
        this.imageRequests = /* @__PURE__ */ new Set();
        this.init();
      }
      init() {
        this.releaseReset = lifetime.onReset(() => {
          if (!this.destroyed && !continuesPlayback(JE, this.currentVideo)) this.clearState();
        });
        this.releaseUser = JE.session?.onUserChange("pause-screen", () => {
          if (this.destroyed) return;
          this.clearState();
          for (const url of this.imgBlobCache.values()) URL.revokeObjectURL(url);
          this.imgBlobCache.clear();
          this.itemCache.clear();
        });
        this.injectStyles();
        this.createOverlay();
        this.setupKeyboardAccessibility();
        this.setupVideoObserver();
      }
      /** Whose session it is now: jellyfin-web's store has no token of a user who does not want to be remembered. */
      authorization() {
        return { "Authorization": `MediaBrowser Token="${ApiClient.accessToken()}"` };
      }
      injectStyles() {
        const style = document.createElement("style");
        style.id = "pause-screen-style";
        style.textContent = pauseStyles;
        document.head.appendChild(style);
      }
      createOverlay() {
        this.overlay = document.createElement("div");
        this.overlay.id = "pause-screen-overlay";
        this.overlay.setAttribute("role", "dialog");
        this.overlay.setAttribute("aria-hidden", "true");
        this.overlay.setAttribute("aria-modal", "true");
        this.focusStart = document.createElement("div");
        this.focusStart.id = "pause-screen-focus-start";
        this.focusStart.tabIndex = 0;
        this.focusEnd = document.createElement("div");
        this.focusEnd.id = "pause-screen-focus-end";
        this.focusEnd.tabIndex = 0;
        this.overlayContent = document.createElement("div");
        this.overlayContent.id = "pause-screen-content";
        this.overlayContent.tabIndex = -1;
        this.overlayBackdrop = document.createElement("div");
        this.overlayBackdrop.id = "pause-screen-backdrop";
        this.overlayLogo = document.createElement("img");
        this.overlayLogo.id = "pause-screen-logo";
        this.overlayDetails = document.createElement("div");
        this.overlayDetails.id = "pause-screen-details";
        this.overlayPlot = document.createElement("div");
        this.overlayPlot.id = "pause-screen-plot";
        this.progressWrap = document.createElement("div");
        this.progressWrap.id = "pause-screen-progress-wrap";
        this.progressBar = document.createElement("div");
        this.progressBar.id = "pause-screen-progress-bar";
        const fill = document.createElement("span");
        this.progressBar.appendChild(fill);
        this.progressMeta = document.createElement("div");
        this.progressMeta.id = "pause-screen-progress-meta";
        this.progressMeta.innerHTML = `
              <span class="progress-time"></span>
              <span class="progress-percentage"></span>
              <span class="progress-ends-at"></span>
          `;
        this.progressWrap.appendChild(this.progressBar);
        this.progressWrap.appendChild(this.progressMeta);
        this.overlayDisc = document.createElement("img");
        this.overlayDisc.id = "pause-screen-disc";
        const closeButton = document.createElement("button");
        closeButton.id = "pause-screen-close-btn";
        closeButton.innerHTML = "&times;";
        closeButton.onclick = () => {
          this.hideOverlay(true);
          this.keepSecondPress();
        };
        this.closeButton = closeButton;
        this.overlayContent.appendChild(this.overlayBackdrop);
        this.overlayContent.appendChild(this.overlayLogo);
        this.overlayContent.appendChild(this.overlayDetails);
        this.overlayContent.appendChild(this.overlayPlot);
        this.overlayContent.appendChild(this.progressWrap);
        this.overlayContent.appendChild(closeButton);
        this.overlay.appendChild(this.focusStart);
        this.overlay.appendChild(this.overlayContent);
        this.overlay.appendChild(this.overlayDisc);
        this.extensions = createPauseExtensions(this.overlay, this.overlayDisc);
        this.overlay.appendChild(this.focusEnd);
        document.body.appendChild(this.overlay);
        this.overlay.addEventListener("click", (event) => {
          if (event.target !== this.overlay && event.target !== this.overlayContent) return;
          this.hideOverlay();
          this.resume();
          this.keepSecondPress();
        });
        const trap = (e) => {
          if (this.overlay.getAttribute("aria-hidden") === "false") {
            if (e.target === this.focusStart) this.overlayContent.focus();
            if (e.target === this.focusEnd) this.overlayContent.focus();
          }
        };
        this.focusStart.addEventListener("focus", trap);
        this.focusEnd.addEventListener("focus", trap);
      }
      /**
       * The second press of a double click belongs to the pause screen as the first did. The player behind would pause
       * again and switch fullscreen on or off.
       */
      keepSecondPress() {
        const types = ["pointerdown", "pointerup", "pointercancel", "click", "dblclick", "keydown"];
        let ours = false;
        const take = (event) => {
          if (event.type === "keydown") {
            end();
            return;
          }
          clearTimeout(timer);
          if (event.type === "pointerdown") ours = true;
          else timer = setTimeout(end, DOUBLE_CLICK_MS);
          if (event.type === "pointerup" || event.type === "pointercancel") return;
          if (ours || event.type === "dblclick") event.stopImmediatePropagation();
          if (event.type === "dblclick") end();
          if (event.type === "click") setTimeout(() => {
            ours = false;
          });
        };
        const end = () => {
          for (const type of types) window.removeEventListener(type, take, true);
        };
        let timer = setTimeout(end, DOUBLE_CLICK_MS);
        for (const type of types) window.addEventListener(type, take, true);
      }
      /** Plays on. In a SyncPlay group everybody does: the server takes back what one player does by itself. */
      resume() {
        if (!this.currentVideo?.paused || ctx.own.player?.group?.play()) return;
        this.currentVideo.play().catch((err) => console.warn("🪼 Jellyfin Enhanced: Play() blocked:", err));
      }
      /**
       * D-pad handling for TV layouts: the arrows stay on the overlay instead of
       * reaching the player behind it, and Back closes only the overlay.
       * @param {KeyboardEvent} e
       * @returns {boolean} True when the event was consumed.
       */
      handleRemoteKey(e) {
        const swallow = () => {
          e.preventDefault();
          e.stopImmediatePropagation();
        };
        if (e.key === "ArrowUp" || e.key === "ArrowRight") {
          swallow();
          this.closeButton.focus();
          return true;
        }
        if (e.key === "ArrowDown" || e.key === "ArrowLeft") {
          swallow();
          this.overlayContent.focus();
          return true;
        }
        if (isTvBackKey(e)) {
          swallow();
          this.hideOverlay(true);
          return true;
        }
        return false;
      }
      setupKeyboardAccessibility() {
        this.keyboardListener = (e) => {
          if (inWindow(e.target)) return;
          if (this.overlay.getAttribute("aria-hidden") === "false") {
            if (JE.core.ui.isTvLayout() && this.handleRemoteKey(e)) return;
            if (this.extensions?.ownsKey(e)) return;
            if (isPress(e)) {
              e.preventDefault();
              e.stopPropagation();
              const dismissed = document.activeElement === this.closeButton;
              this.hideOverlay(dismissed);
              if (!dismissed) this.resume();
            }
            if (e.code === "Tab") {
              if (!this.overlay.contains(document.activeElement)) {
                this.overlayContent.focus();
                e.preventDefault();
              }
            }
          }
        };
        document.addEventListener("keydown", this.keyboardListener, { capture: true });
      }
      setupVideoObserver() {
        this.observer = JE.helpers.onBodyMutation("pausescreen", () => this.checkForVideoChanges(), { outsideCards: true });
        this.checkForVideoChanges();
      }
      resetPauseScreenTimer() {
        this.lastUserInteractionAt = performance.now();
        this.schedulePauseOverlayDelay();
      }
      /** Another delay: it counts from now, unless the overlay is shown already. */
      setDelay(ms) {
        this.pauseScreenDelayMs = ms;
        if (this.overlay.getAttribute("aria-hidden") !== "false") this.schedulePauseOverlayDelay();
      }
      /** Switched on while a video is paused: nothing says "pause" again, which is what finds out what plays. */
      joinPause() {
        const video = this.currentVideo;
        if (!video?.paused || video.ended) return;
        this.lookUp(video);
      }
      /** Finds out what is paused; the delay counts from then. A server that has just heard of this device again may not know it yet. */
      lookUp(video) {
        this.askAgain = true;
        void this.syncItem(video).then((itemId) => {
          if ((itemId || !this.currentItemId) && video === this.currentVideo && video.paused) this.schedulePauseOverlayDelay();
        });
      }
      nameCross() {
        this.closeButton.setAttribute("aria-label", JE.t("awards_close"));
      }
      /** The interface has another language. */
      sayAgain() {
        this.nameCross();
        if (!this.currentItemId || !this.currentVideo) return;
        this.readyItemId = null;
        void this.syncItem(this.currentVideo);
      }
      schedulePauseOverlayDelay() {
        if (this.pauseScreenTimer) {
          clearTimeout(this.pauseScreenTimer);
          this.pauseScreenTimer = null;
        }
        if (!this.currentVideo || !this.currentVideo.paused || this.currentVideo.ended) {
          return;
        }
        if (this._dismissedThisPause) {
          return;
        }
        const tryShowWhenIdle = () => {
          const video = this.currentVideo;
          if (!video || !video.paused || video.ended || this._dismissedThisPause) {
            this.pauseScreenTimer = null;
            return;
          }
          if (windowOpen()) {
            this.lastUserInteractionAt = performance.now();
            this.pauseScreenTimer = setTimeout(tryShowWhenIdle, 500);
            return;
          }
          const idleFor = performance.now() - this.lastUserInteractionAt;
          if (idleFor >= this.pauseScreenDelayMs) {
            if (this.syncing) {
              this.pauseScreenTimer = setTimeout(tryShowWhenIdle, 250);
              return;
            }
            this.pauseScreenTimer = null;
            const sourceId = nowPlaying().itemIdFromSource(video);
            const shownId = this.readyItemId ?? this.failedItemId;
            if (sourceId && sourceId !== this.readyItemId && sourceId !== this.failedItemId) {
              this.syncItem(video).then(() => this.schedulePauseOverlayDelay());
              return;
            }
            if (!shownId && this.askAgain) {
              this.askAgain = false;
              this.syncItem(video).then(() => {
                if (this.pauseScreenTimer === null) tryShowWhenIdle();
              });
              return;
            }
            if (shownId && shownId === this.currentItemId) this.showOverlay();
            return;
          }
          const remainingDelay = Math.max(100, this.pauseScreenDelayMs - idleFor);
          this.pauseScreenTimer = setTimeout(tryShowWhenIdle, remainingDelay);
        };
        this.pauseScreenTimer = setTimeout(tryShowWhenIdle, this.pauseScreenDelayMs);
      }
      /** Listen for the interaction that postpones the overlay while there is a video (handleVideoChange to clearState). */
      setupInteractionListeners() {
        if (this.interactionListeners) return;
        let lastMouseX = null;
        let lastMouseY = null;
        const MOUSE_MOVE_THRESHOLD = 15;
        const resetTimer = () => this.resetPauseScreenTimer();
        const resetEvents = ["mousedown", "click", "touchstart", "touchmove", "keydown", "wheel"];
        this.interactionListeners = resetEvents.map((event) => {
          const listener = resetTimer;
          document.addEventListener(event, listener, { passive: true });
          return { event, listener };
        });
        const handleMouseMove = (e) => {
          if (!(e instanceof MouseEvent)) return;
          const currentX = e.clientX;
          const currentY = e.clientY;
          if (lastMouseX !== null && lastMouseY !== null) {
            const distanceMoved = Math.sqrt(
              Math.pow(currentX - lastMouseX, 2) + Math.pow(currentY - lastMouseY, 2)
            );
            if (distanceMoved > MOUSE_MOVE_THRESHOLD) {
              resetTimer();
            }
          } else {
            lastMouseX = currentX;
            lastMouseY = currentY;
          }
          lastMouseX = currentX;
          lastMouseY = currentY;
        };
        document.addEventListener("mousemove", handleMouseMove, { passive: true });
        this.interactionListeners.push({ event: "mousemove", listener: handleMouseMove });
      }
      /** Stop listening for interaction (no video, or teardown). */
      removeInteractionListeners() {
        this.interactionListeners?.forEach(({ event, listener }) => document.removeEventListener(event, listener));
        this.interactionListeners = null;
      }
      checkForVideoChanges() {
        const video = document.querySelector(".videoPlayerContainer video");
        if (video && video !== this.currentVideo) {
          this.handleVideoChange(video);
        } else if (!video && this.currentVideo) {
          this.clearState();
        }
      }
      async handleVideoChange(video) {
        this.clearState();
        this.currentVideo = video;
        this.cleanupListeners = this.attachVideoListeners(video);
        this.lastUserInteractionAt = performance.now();
        this.setupInteractionListeners();
        this.itemCache.clear();
        const np = nowPlaying();
        const itemId = np.itemIdFromSource(video) || np.itemIdFromRoute();
        if (itemId) {
          this.currentItemId = itemId;
          await this.fetchItemInfo(itemId);
        }
      }
      /** Clears the current item and its details after a source change. */
      invalidateIdentity() {
        this.generation++;
        for (const request of this.imageRequests) request.abort();
        this.imageRequests.clear();
        if (this.overlay.getAttribute("aria-hidden") === "false") this.hideOverlay();
        this.clearDisplayData();
        if (this.pauseScreenTimer) {
          clearTimeout(this.pauseScreenTimer);
          this.pauseScreenTimer = null;
        }
        if (this.fetchAbort) {
          this.fetchAbort.abort();
          this.fetchAbort = null;
        }
        this.currentItemId = null;
        this.readyItemId = this.failedItemId = null;
      }
      /** Identifies the playing item and loads its details; null when it can't be identified. */
      async syncItem(video) {
        const source = video.currentSrc;
        const generation = this.generation;
        this.syncing++;
        try {
          const itemId = await nowPlaying().resolveItemId(video);
          if (this.destroyed || generation !== this.generation || video !== this.currentVideo || video.currentSrc !== source) return null;
          if (!itemId) {
            this.invalidateIdentity();
            return null;
          }
          if (itemId !== this.currentItemId || itemId !== this.readyItemId) {
            this.currentItemId = itemId;
            this.readyItemId = null;
            if (this.overlay.getAttribute("aria-hidden") === "false") this.extensions?.open(itemId);
            await this.fetchItemInfo(itemId);
          } else if (this.pictureMissed) {
            const record = this.itemCache.get(itemId);
            if (record) void this.showPictures(record.item, record.domain, itemId);
          }
          return this.readyItemId === itemId ? itemId : null;
        } finally {
          this.syncing--;
        }
      }
      attachVideoListeners(video) {
        const handlePause = () => {
          if (video === this.currentVideo && !video.ended) {
            this.failedItemId = null;
            this.lookUp(video);
            this.updateProgressStatic();
            if (this.pauseScreenTimer) {
              clearTimeout(this.pauseScreenTimer);
              this.pauseScreenTimer = null;
            }
            const resumeRatingsPolling = ctx.peer("resumeRatingsPolling");
            if (typeof resumeRatingsPolling === "function") {
              resumeRatingsPolling();
            }
            this._dismissedThisPause = false;
            this.lastUserInteractionAt = performance.now();
            this.resetPauseScreenTimer();
          }
        };
        const handlePlay = () => {
          if (video === this.currentVideo) {
            if (this.pauseScreenTimer) {
              clearTimeout(this.pauseScreenTimer);
              this.pauseScreenTimer = null;
            }
            const pauseRatingsPolling = ctx.peer("pauseRatingsPolling");
            if (typeof pauseRatingsPolling === "function") {
              pauseRatingsPolling();
            }
            this.hideOverlay();
          }
        };
        const handleSourceChange = () => {
          if (video === this.currentVideo) this.invalidateIdentity();
        };
        video.addEventListener("pause", handlePause);
        video.addEventListener("play", handlePlay);
        video.addEventListener("loadstart", handleSourceChange);
        video.addEventListener("emptied", handleSourceChange);
        return () => {
          video.removeEventListener("pause", handlePause);
          video.removeEventListener("play", handlePlay);
          video.removeEventListener("loadstart", handleSourceChange);
          video.removeEventListener("emptied", handleSourceChange);
        };
      }
      showOverlay() {
        if (this.overlay.getAttribute("aria-hidden") === "false") return;
        this.stopEnd = followEnd(() => this.updateProgressStatic());
        if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          this.overlayDisc.style.animation = "none";
        } else {
          this.overlayDisc.style.animation = "";
        }
        this.prevFocused = document.activeElement;
        document.documentElement.classList.add("pause-screen-active");
        this.nameCross();
        this.overlay.setAttribute("aria-hidden", "false");
        this.leaveStep = JE.core?.ui?.windowStep?.(this.overlay, () => this.hideOverlay(true));
        this.overlayContent.focus();
        this.extensions?.open(this.currentItemId);
      }
      hideOverlay(dismissed = false) {
        this.stopEnd?.();
        const restoreFocus = this.overlay.getAttribute("aria-hidden") === "false" ? this.prevFocused : null;
        this.prevFocused = null;
        document.documentElement.classList.remove("pause-screen-active");
        this.overlay.setAttribute("aria-hidden", "true");
        this.leaveStep?.();
        if (dismissed) this._dismissedThisPause = true;
        if (restoreFocus instanceof HTMLElement && document.contains(restoreFocus)) {
          pressOnce();
          restoreFocus.focus();
        }
        this.extensions?.close();
      }
      clearDisplayData() {
        this.overlayPlot.textContent = "";
        this.overlayDetails.innerHTML = "";
        this.overlayLogo.removeAttribute("src");
        this.overlayDisc.removeAttribute("src");
        this.overlayBackdrop.style.backgroundImage = "";
        this.setProgress(0, 0);
      }
      async fetchItemInfo(itemId) {
        const generation = ++this.generation;
        this.clearDisplayData();
        this.fetchAbort?.abort();
        this.fetchAbort = new AbortController();
        try {
          let record = this.itemCache.get(itemId);
          if (!record) {
            const itemResp = await this.fetchWithRetry(ApiClient.getUrl(`/Items/${itemId}`), {
              headers: { ...this.authorization(), "Accept": "application/json" },
              signal: this.fetchAbort.signal
            });
            if (this.destroyed || generation !== this.generation) return;
            if (!itemResp) throw new Error("Empty item response");
            record = { item: itemResp, domain: ApiClient.serverAddress() };
            this.itemCache.set(itemId, record);
          }
          this.displayItemInfo(record.item);
          void this.showPictures(record.item, record.domain, itemId);
          this.readyItemId = itemId;
        } catch (err) {
          if (this.destroyed || generation !== this.generation) return;
          if (!(err instanceof Error && err.name === "AbortError")) {
            console.error("🪼 Jellyfin Enhanced: Error fetching item info:", err);
            this.failedItemId = itemId;
            this.overlayPlot.textContent = JE.t("pausescreen_fetch_error");
            this.updateProgressStatic();
          }
        }
      }
      async fetchWithRetry(url, options, maxRetries = 2) {
        for (let i = 0; i <= maxRetries; i++) {
          let refused = false;
          try {
            const response = await fetch(url, options);
            refused = !response.ok && !worthRetrying(response.status);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return export03(await response.json());
          } catch (error) {
            if (refused || i === maxRetries || options.signal?.aborted) throw error;
            const signal = options.signal ?? lifetime.lease().signal;
            await lifetime.sleep(1e3 * (i + 1), signal);
            if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
          }
        }
      }
      displayItemInfo(item) {
        const year = item.ProductionYear || "";
        const rating = item.OfficialRating || "";
        const runtime = formatRuntime(item.RunTimeTicks);
        this.overlayDetails.replaceChildren();
        for (const [value, isRating] of [[year, false], [rating, true], [runtime, false]]) {
          if (!value) continue;
          const span = document.createElement("span");
          span.textContent = String(value);
          if (isRating) {
            span.className = "mediaInfoOfficialRating";
            span.setAttribute("rating", String(value));
          }
          this.overlayDetails.appendChild(span);
        }
        this.overlayPlot.textContent = item.Overview || JE.t("pausescreen_no_description");
        this.updateProgressStatic();
      }
      /** The pictures come behind the words, each when it is there. */
      async showPictures(item, domain, itemId) {
        const generation = this.generation;
        this.pictureMissed = false;
        const fit = (urls) => urls.map((url) => `${url}${url.includes("?") ? "&" : "?"}maxWidth=${Math.round((window.screen.width || 1920) * (window.devicePixelRatio || 1))}`);
        const show = {
          Logo: (url) => {
            this.overlayLogo.src = url;
          },
          Disc: (url) => {
            this.overlayDisc.src = url;
          },
          Backdrop: (url) => {
            this.overlayBackdrop.style.backgroundImage = `url("${url}")`;
          }
        };
        await Promise.all(["Logo", "Disc", "Backdrop"].map(async (kind) => {
          const url = await this.firstAvailableBlobURL(fit(pauseImageUrls(kind, item, domain, itemId)));
          if (url && !this.destroyed && generation === this.generation) show[kind](url);
        }));
      }
      // ------- Progress UI -------
      updateProgressStatic() {
        const { currentTime = 0, duration = 0, playbackRate } = this.currentVideo ?? {};
        this.setProgress(Number.isFinite(currentTime) ? currentTime : 0, Number.isFinite(duration) ? duration : 0, playbackRate);
      }
      setProgress(current, duration, speed = 1) {
        renderPauseProgress(this.progressBar, this.progressMeta, current, duration, speed, (key, params) => JE.t(key, params));
      }
      // ------- Image helpers (blob cache, the most recently used kept) -------
      async firstAvailableBlobURL(urls) {
        const generation = this.generation;
        for (const url of urls) {
          if (this.destroyed || generation !== this.generation) return null;
          if (!url) continue;
          const blobURL = await this.toBlobURL(url);
          if (this.destroyed || generation !== this.generation) return null;
          if (blobURL) return blobURL;
        }
        return null;
      }
      async toBlobURL(url, timeoutMs = 5e3) {
        const generation = this.generation;
        if (this.destroyed) return null;
        const kept = this.imgBlobCache.get(url);
        if (kept) {
          this.imgBlobCache.delete(url);
          this.imgBlobCache.set(url, kept);
          return kept;
        }
        const ctl = new AbortController();
        this.imageRequests.add(ctl);
        const t = window.setTimeout(() => ctl.abort(), timeoutMs);
        try {
          const res = await fetch(url, {
            headers: this.authorization(),
            signal: ctl.signal
          });
          if (this.destroyed || generation !== this.generation) return null;
          if (!res.ok) {
            this.pictureMissed || (this.pictureMissed = worthRetrying(res.status));
            return null;
          }
          const blob = await res.blob();
          if (this.destroyed || generation !== this.generation) return null;
          const obj = URL.createObjectURL(blob);
          this.imgBlobCache.set(url, obj);
          for (const [key, old] of this.imgBlobCache) if (this.imgBlobCache.size > MAX_KEPT_IMAGES) {
            URL.revokeObjectURL(old);
            this.imgBlobCache.delete(key);
          }
          return obj;
        } catch {
          if (generation === this.generation) this.pictureMissed = true;
          return null;
        } finally {
          clearTimeout(t);
          this.imageRequests.delete(ctl);
        }
      }
      clearState() {
        this.generation++;
        for (const request of this.imageRequests) request.abort();
        this.imageRequests.clear();
        this.hideOverlay();
        this.clearDisplayData();
        if (this.pauseScreenTimer) {
          clearTimeout(this.pauseScreenTimer);
          this.pauseScreenTimer = null;
        }
        if (this.cleanupListeners) {
          this.cleanupListeners();
          this.cleanupListeners = null;
        }
        if (this.fetchAbort) {
          this.fetchAbort.abort();
          this.fetchAbort = null;
        }
        this.currentItemId = null;
        this.readyItemId = this.failedItemId = null;
        this.currentVideo = null;
        this.removeInteractionListeners();
      }
      destroy() {
        this.destroyed = true;
        if (typeof this.releaseReset === "function") this.releaseReset();
        if (typeof this.releaseUser === "function") this.releaseUser();
        if (this.keyboardListener) {
          document.removeEventListener("keydown", this.keyboardListener, { capture: true });
          this.keyboardListener = null;
        }
        if (this.overlay) this.clearState();
        this.extensions?.destroy();
        if (this.observer) {
          this.observer.unsubscribe();
          this.observer = null;
        }
        this.removeInteractionListeners();
        for (const url of this.imgBlobCache.values()) URL.revokeObjectURL(url);
        this.imgBlobCache.clear();
        this.itemCache.clear();
        if (this.overlay?.parentNode) this.overlay.parentNode.removeChild(this.overlay);
        const css = document.getElementById("pause-screen-style");
        if (css) css.remove();
      }
    }
    JE.pauseScreenInstance = new JellyfinPauseScreen();
    console.log("🪼 Jellyfin Enhanced: Custom Pause Screen initialized.");
  };
  JE.live?.feature({
    name: "pause-screen",
    settings: ["pauseScreenEnabled", "pauseScreenDelaySeconds"],
    words: true,
    apply({ settings, words }) {
      if (settings.size) {
        JE.initializePauseScreen();
        if (settings.has("pauseScreenEnabled") && JE.currentSettings.pauseScreenEnabled) JE.pauseScreenInstance?.joinPause();
      }
      if (words) JE.pauseScreenInstance?.sayAgain();
    }
  });
})();
})();
//# sourceMappingURL=pausescreen.js.map
