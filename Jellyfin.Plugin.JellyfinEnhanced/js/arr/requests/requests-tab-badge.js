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

  // client/src/features/downloads/host.ts
  function downloadsHost() {
    var _a;
    const host = window;
    const JE = host.JellyfinEnhanced;
    if (!JE) throw new Error("Downloads loaded before Jellyfin Enhanced");
    const ctx = featureContext("downloads", JE, {
      facades: ["downloadsPage", "initializeDownloadsPage", "requestsTabBadge"],
      internalSlots: ["requestsPage"],
      internalsObject: () => JE.internals || (JE.internals = {})
    });
    const P = (_a = ctx.own).requestsPage || (_a.requestsPage = {});
    return { JE, P, host, ctx, getApi: () => {
      if (!host.ApiClient) throw new Error("API client unavailable");
      return host.ApiClient;
    } };
  }

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE, feature) {
    let started = false;
    return JE.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/src/features/downloads/validation.ts
  function record(v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
  }

  // client/src/features/downloads/pending-count.ts
  var LOG = "🪼 Jellyfin Enhanced: [requests-tab-badge]";
  var MOST_UNKNOWN = 3;
  var SEEN_CHANNEL = "je-requests-seen";
  var makeSource = (path, key, enabled) => ({ path, key, enabled, allowed: null, count: null, unknown: 0 });
  function readAnswer(value, key) {
    const obj = record(value) ? value : {};
    const flag = obj[key], count = obj.count;
    return {
      flag: typeof flag === "boolean" ? flag : null,
      count: typeof count === "number" && Number.isInteger(count) && count >= 0 ? count : null
    };
  }
  function openSeenChannel(onSeen) {
    if (typeof BroadcastChannel !== "function") return null;
    try {
      const channel = new BroadcastChannel(SEEN_CHANNEL);
      channel.onmessage = ({ data }) => {
        if (record(data) && typeof data.session === "string" && data.session) onSeen(data.session);
      };
      return {
        broadcast: (session) => {
          if (session) channel.postMessage({ session });
        },
        close: () => channel.close()
      };
    } catch {
      return null;
    }
  }
  function createBadgeCounts(JE, host, hasPlace, changed) {
    const pending = makeSource("/arr/requests/pending-count", "canApprove", () => JE.pluginConfig?.DownloadsTabBadgeEnabled === true);
    const updates = makeSource(
      "/arr/requests/status-changes",
      "tracked",
      () => JE.pluginConfig?.DownloadsStatusBadgeEnabled === true && JE.currentSettings?.requestsStatusBadgeEnabled !== false
    );
    let decided = 0;
    let settled = 0;
    let mayAsk = true;
    let timer;
    let reading;
    let visiting;
    let seenQueued = false;
    let seenExpires = 0;
    let seenSeq = 0;
    let answersGen = 0;
    const pollMs = () => Math.min(300, Math.max(15, Number(JE.pluginConfig?.DownloadsPollIntervalSeconds) || 30)) * 1e3;
    const applies = (s) => s.enabled() && s.allowed !== false;
    const isApprover = () => applies(pending) && pending.allowed === true;
    const statusOffered = () => JE.pluginConfig?.DownloadsStatusBadgeEnabled === true;
    function currentSession() {
      const api = host.ApiClient, user = api?.getCurrentUserId?.();
      if (!api || !user) return "";
      try {
        return `${api.getUrl("/")}|${user}`;
      } catch {
        return "";
      }
    }
    const seenChannel = openSeenChannel((session) => {
      if (session !== currentSession()) return;
      seenSeq++;
      updates.count = 0;
      changed();
    });
    const stopTimer = () => {
      clearInterval(timer);
      timer = void 0;
    };
    const stopIfIdle = () => {
      if (!applies(pending) && !applies(updates)) stopTimer();
    };
    const stop = () => {
      stopTimer();
      reading?.abort();
      reading = void 0;
    };
    const resetSource = (s) => {
      s.allowed = null;
      s.count = null;
      s.unknown = 0;
      if (s === pending) decided = settled = 0;
    };
    const visitDue = () => {
      if (seenQueued && Date.now() > seenExpires) seenQueued = false;
      return seenQueued && statusOffered() && updates.allowed !== false;
    };
    function accept(s, answer, knownSettled) {
      if (answer.flag === null) {
        if (s.allowed !== true && ++s.unknown >= MOST_UNKNOWN) s.allowed = false;
        return s.allowed === false;
      }
      s.unknown = 0;
      s.allowed = answer.flag;
      if (!s.allowed) {
        s.count = null;
        return true;
      }
      if (answer.count === null) return false;
      s.count = answer.count;
      if (s === pending) settled -= knownSettled;
      return true;
    }
    async function tryGet(s, mine, knownSettled, seenAtStart) {
      try {
        const value = await JE.core.api.plugin(s.path, { skipRetry: true, skipCache: true, givesWay: true, signal: mine.signal });
        if (reading !== mine || s === updates && seenAtStart !== seenSeq) return;
        accept(s, readAnswer(value, s.key), knownSettled);
      } catch (error) {
        if (reading === mine) console.debug(`${LOG} count unavailable:`, error);
      }
    }
    async function read(force = false, skipUpdates = false) {
      if (!mayAsk || document.hidden || !hasPlace()) return;
      const askPending = applies(pending);
      const askUpdates = !skipUpdates && !visiting && !visitDue() && !isApprover() && applies(updates);
      if (!askPending && !askUpdates) return;
      if (reading) {
        if (!force) return;
        reading.abort();
      }
      const mine = reading = new AbortController(), seenAtStart = seenSeq;
      if (askPending) await tryGet(pending, mine, settled, seenAtStart);
      if (reading === mine && !skipUpdates && !visiting && !visitDue() && !isApprover() && applies(updates)) {
        await tryGet(updates, mine, 0, seenAtStart);
      }
      if (reading !== mine) return;
      reading = void 0;
      if (pending.allowed === true && hasPlace()) startTimer();
      changed();
      stopIfIdle();
    }
    async function sendVisit() {
      if (!mayAsk || document.hidden || visiting || !visitDue()) return;
      seenQueued = false;
      const mine = visiting = new AbortController(), gen = answersGen;
      let recorded = false;
      try {
        const value = await JE.core.api.plugin(`${updates.path}/seen`, { method: "POST", skipRetry: true, skipCache: true, signal: mine.signal });
        if (visiting !== mine) return;
        if (gen === answersGen) recorded = accept(updates, readAnswer(value, updates.key), 0);
      } catch (error) {
        if (visiting === mine) console.debug(`${LOG} count unavailable:`, error);
      }
      if (visiting !== mine) return;
      visiting = void 0;
      if (gen !== answersGen) {
        if (visitDue()) return sendVisit();
        return;
      }
      if (recorded) {
        if (updates.allowed === true) {
          seenSeq++;
          updates.count = 0;
          seenChannel?.broadcast(currentSession());
        }
      } else if (statusOffered() && updates.allowed !== false && Date.now() <= seenExpires) {
        seenQueued = true;
      }
      if (updates.allowed === true && hasPlace()) startTimer();
      changed();
      stopIfIdle();
      if (recorded && visitDue()) return sendVisit();
    }
    function poll() {
      if (document.hidden) return;
      if (visitDue()) void sendVisit();
      if (timer !== void 0 && !reading) void read(false);
    }
    function startTimer() {
      if (!mayAsk || timer !== void 0 || !applies(pending) && !applies(updates)) return false;
      timer = window.setInterval(poll, pollMs());
      return true;
    }
    function start2() {
      if (startTimer()) void read(false);
    }
    async function recount() {
      if (visitDue()) {
        await Promise.all([hasPlace() && applies(pending) ? read(true, true) : void 0, sendVisit()]);
        return;
      }
      await read(true);
    }
    function applyChange(c = {}) {
      if (c.pendingSwitched || c.answersChanged) resetSource(pending);
      if (c.updatesSwitched || c.answersChanged) {
        resetSource(updates);
        if (!statusOffered()) seenQueued = false;
      }
      if (c.answersChanged) answersGen++;
      if (c.pendingSwitched || c.updatesSwitched || c.intervalChanged || c.answersChanged) stop();
      changed();
      if (!applies(pending) && !applies(updates)) {
        stop();
        return;
      }
      if (!hasPlace()) return;
      if (timer === void 0) start2();
      else if (c.settingChanged && applies(updates) && !isApprover()) void read(true);
    }
    return {
      current() {
        if (isApprover()) {
          const count = pending.count === null ? null : Math.max(0, pending.count - decided - settled);
          return count !== null && count > 0 ? { kind: "pending", count } : null;
        }
        return applies(updates) && updates.allowed === true && updates.count !== null && updates.count > 0 ? { kind: "updates", count: updates.count } : null;
      },
      decision(step) {
        if (step === "decided") decided++;
        else if (decided > 0) {
          decided--;
          if (step === "settled") settled++;
        }
        changed();
      },
      start: start2,
      stop,
      poll,
      recount,
      applyChange,
      requestsChanged(shown) {
        if (!shown) return recount();
        if (pending.unknown >= MOST_UNKNOWN) resetSource(pending);
        if (updates.unknown >= MOST_UNKNOWN) resetSource(updates);
        seenQueued = true;
        seenExpires = Date.now() + pollMs() * 1.5;
        const pendingRead = hasPlace() && applies(pending) ? read(true, true) : void 0;
        return Promise.all([pendingRead, sendVisit()]).then(() => void 0);
      },
      forget() {
        mayAsk = false;
        stop();
        visiting?.abort();
        visiting = void 0;
        seenQueued = false;
        resetSource(pending);
        resetSource(updates);
      },
      begin() {
        mayAsk = true;
      },
      dispose() {
        seenChannel?.close();
      }
    };
  }

  // client/src/features/downloads/requests-changed.ts
  var REQUESTS_CHANGED = "je:requests-changed";
  var WAITING_CHANGED = "je:requests-waiting";

  // client/src/features/shared/tab-container.ts
  var isHomeAddress = (hash) => /^(?:#!?\/home(?:\.html)?(?:[?#].*)?)?$/.test(hash);
  var KEEP_MS = 30 * 6e4;

  // client/src/features/downloads/tab-badge.css
  var tab_badge_default = ".emby-tab-button.je-requests-tab-accent .emby-button-foreground,\n#je-native-tab-link-requests.je-requests-tab-accent {\n  color: var(--je-requests-badge-accent);\n}\n.je-requests-tab-badge {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  min-width: 1.35em;\n  height: 1.35em;\n  padding: 0 0.4em;\n  margin-inline-start: 0.5em;\n  border-radius: 0.7em;\n  box-sizing: border-box;\n  background: var(--je-requests-badge-accent);\n  color: #fff;\n  font-size: 0.75em;\n  font-weight: 600;\n  line-height: 1;\n}\n.je-requests-tab-badge.je-requests-tab-badge-link {\n  position: absolute;\n  top: 0;\n  right: 0;\n  margin: 0;\n  font-size: 0.65em;\n  pointer-events: none;\n}\n/* The header link is a round button that clips its corners, so the badge sits inside the circle. */\n#je-native-tab-link-requests { position: relative; }\n#je-native-tab-link-requests > .je-requests-tab-badge.je-requests-tab-badge-link { top: 6px; right: 6px; }\n/* The More menu shows a copy of the link, badge included. */\n.je-launcher-icon:has(.je-requests-tab-badge-link) { position: relative; }\n/* The link is folded into the More menu: a dot on the More button says that there is a count inside. */\n.je-header-actions-host:has(#je-native-tab-link-requests.je-header-overflowed .je-requests-tab-badge) #je-header-launcher { position: relative; }\n.je-header-actions-host:has(#je-native-tab-link-requests.je-header-overflowed .je-requests-tab-badge) #je-header-launcher::after {\n  content: '';\n  position: absolute;\n  top: 8px;\n  right: 8px;\n  width: 0.6em;\n  height: 0.6em;\n  border-radius: 50%;\n  background: var(--je-requests-badge-accent);\n}\n";

  // client/src/features/downloads/tab-badge-view.ts
  var BADGE_CLASS = "je-requests-tab-badge";
  var LINK_BADGE_CLASS = "je-requests-tab-badge-link";
  var ACCENT_CLASS = "je-requests-tab-accent";
  var STYLE_ID = "je-requests-tab-badge-css";
  var ACCENT_PROPERTY = "--je-requests-badge-accent";
  var LINK_ID = "je-native-tab-link-requests";
  var TAB_BUTTONS = ".emby-tabs-slider .emby-tab-button";
  function tabButtons() {
    if (!window.document || !isHomeAddress(window.location.hash)) return [];
    const indexes = new Set([...document.querySelectorAll(".jellyfinenhanced.requests")].map((placeholder) => placeholder.closest(".tabContent")?.getAttribute("data-index")));
    return [...document.querySelectorAll(TAB_BUTTONS)].filter((button) => {
      const index = button.getAttribute("data-index");
      return index !== null && indexes.has(index);
    });
  }
  function badgeTargets() {
    if (!window.document) return [];
    const link = document.getElementById(LINK_ID);
    return link ? [...tabButtons(), link] : tabButtons();
  }
  var badgeHasPlace = () => badgeTargets().length > 0;
  function createBadgeView(JE) {
    function applyStyles() {
      const accent = JE.themer?.getThemeVariables?.().primaryAccent || "#00a4dc";
      const root = document.documentElement.style;
      if (root.getPropertyValue(ACCENT_PROPERTY) !== accent) root.setProperty(ACCENT_PROPERTY, accent);
      if (!document.getElementById(STYLE_ID)) JE.core.ui.injectCss(STYLE_ID, tab_badge_default);
    }
    function labelFor(kind, count) {
      const text = kind === "updates" ? count === 1 ? JE.t("requests_updates_badge_label_one") || "{count} request update" : JE.t("requests_updates_badge_label") || "{count} request updates" : count === 1 ? JE.t("requests_pending_badge_label_one") || "{count} pending request" : JE.t("requests_pending_badge_label") || "{count} pending requests";
      return text.replace("{count}", () => String(count));
    }
    function accentEnabled(kind) {
      return kind === "updates" ? JE.pluginConfig?.DownloadsStatusBadgeAccent === true : JE.pluginConfig?.DownloadsTabBadgeAccent === true;
    }
    function drawOn(target, shown) {
      let badge = target.querySelector(`.${BADGE_CLASS}`);
      if (!badge) {
        badge = document.createElement("span");
        const isLink = target.id === LINK_ID;
        badge.className = isLink ? `${BADGE_CLASS} ${LINK_BADGE_CLASS}` : BADGE_CLASS;
        (isLink ? target : target.querySelector(".emby-button-foreground") ?? target).appendChild(badge);
      }
      const label = labelFor(shown.kind, shown.count);
      const text = shown.count > 99 ? "99+" : String(shown.count);
      if (badge.title === label && badge.textContent === text) return;
      badge.textContent = text;
      badge.title = label;
      badge.setAttribute("aria-label", label);
    }
    const drawnOn = /* @__PURE__ */ new Set();
    let isSwept = false;
    function takeOff(target) {
      target.querySelector(`.${BADGE_CLASS}`)?.remove();
      target.classList.remove(ACCENT_CLASS);
      drawnOn.delete(target);
    }
    return {
      /** @param badge - Null: not known, zero, or not for this user. Nothing is shown then. */
      draw(badge) {
        if (!window.document) return;
        const shown = badge !== null && badge.count > 0 ? badge : null;
        const targets = shown === null ? [] : badgeTargets();
        drawnOn.forEach((target) => {
          if (!targets.includes(target)) takeOff(target);
        });
        if (!targets.length && isSwept) return;
        isSwept = true;
        const accented = shown !== null && accentEnabled(shown.kind) ? targets : [];
        document.querySelectorAll(`.emby-tabs-slider .${BADGE_CLASS}, #${LINK_ID} .${BADGE_CLASS}`).forEach((el) => {
          if (!targets.some((target) => target.contains(el))) el.remove();
        });
        document.querySelectorAll(`.${ACCENT_CLASS}`).forEach((element) => {
          if (!accented.includes(element)) element.classList.remove(ACCENT_CLASS);
        });
        if (shown === null || !targets.length) return;
        applyStyles();
        targets.forEach((target) => {
          drawOn(target, shown);
          drawnOn.add(target);
        });
        accented.forEach((target) => {
          if (!target.classList.contains(ACCENT_CLASS)) target.classList.add(ACCENT_CLASS);
        });
      }
    };
  }

  // client/src/features/downloads/tab-badge.ts
  function install({ JE, ctx, host }) {
    if (ctx.own.requestsTabBadge) return;
    liveFeature(JE, {
      name: "requests-tab-badge",
      answers: true,
      words: true,
      config: [
        "DownloadsPageEnabled",
        "DownloadsTabBadgeEnabled",
        "DownloadsTabBadgeAccent",
        "DownloadsStatusBadgeEnabled",
        "DownloadsStatusBadgeAccent",
        "DownloadsUseNativeTab",
        "DownloadsUseCustomTabs",
        "DownloadsPollIntervalSeconds"
      ],
      settings: ["requestsStatusBadgeEnabled"],
      enabled: () => {
        const config = JE.pluginConfig;
        return !!(config?.DownloadsPageEnabled && (config.DownloadsTabBadgeEnabled || config.DownloadsStatusBadgeEnabled) && (config.DownloadsUseNativeTab || config.DownloadsUseCustomTabs));
      },
      start: (undo) => start(JE, ctx, host, undo)
    })();
  }
  function start(JE, ctx, host, undo) {
    const view = createBadgeView(JE);
    const draw = () => view.draw(counts.current());
    const counts = createBadgeCounts(JE, host, badgeHasPlace, draw);
    function update() {
      if (badgeHasPlace()) counts.start();
      else counts.stop();
      draw();
    }
    function forgetUser() {
      counts.forget();
      draw();
    }
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const lifecycle = JE.core.lifecycle?.register("requests-tab-badge-count");
    lifecycle?.track(lifetime);
    undo(() => {
      lifecycle?.untrack(lifetime);
      lifetime.abort();
    });
    const unsubscribe = [JE.session?.onUserChange("requests-tab-badge", forgetUser), JE.core.navigation.onNavigate(update)];
    signal.addEventListener("abort", () => {
      unsubscribe.forEach((end) => {
        if (typeof end === "function") end();
      });
      Object.assign(ctx.own, { requestsTabBadge: void 0 });
      counts.dispose();
      forgetUser();
    }, { once: true });
    document.addEventListener("je:user-data-loaded", () => {
      forgetUser();
      counts.begin();
      update();
    }, { signal });
    document.addEventListener("visibilitychange", () => counts.poll(), { signal });
    document.addEventListener(REQUESTS_CHANGED, (event) => {
      void counts.requestsChanged(event.detail?.shown);
    }, { signal });
    document.addEventListener(WAITING_CHANGED, (event) => counts.decision(event.detail), { signal });
    undo(JE.helpers.observeTabContainers("requests-tab-badge", ".jellyfinenhanced.requests", () => {
      if (!signal.aborted) update();
    }));
    ctx.own.requestsTabBadge = {
      refresh: () => counts.recount(),
      settingChanged: () => counts.applyChange({ settingChanged: true })
    };
    update();
    return (change) => {
      if (change.user) return;
      counts.applyChange({
        pendingSwitched: change.config.has("DownloadsTabBadgeEnabled"),
        updatesSwitched: change.config.has("DownloadsStatusBadgeEnabled"),
        intervalChanged: change.config.has("DownloadsPollIntervalSeconds"),
        answersChanged: change.answers,
        settingChanged: change.settings.has("requestsStatusBadgeEnabled")
      });
    };
  }

  // client/src/features/downloads/tab-badge-entry.ts
  install(downloadsHost());
})();
})();
//# sourceMappingURL=requests-tab-badge.js.map
