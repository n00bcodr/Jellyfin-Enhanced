(() => {
"use strict";
(() => {
  // client/src/features/arr-progress/ids.ts
  var LIBRARY_ID = /^[0-9a-f]{32}$/;
  function norm(id) {
    return typeof id === "string" ? id.replace(/-/g, "").toLowerCase() : "";
  }
  function libraryId(id) {
    const normalised = norm(id);
    return LIBRARY_ID.test(normalised) ? normalised : null;
  }

  // client/src/features/arr-progress/wire.ts
  var MODES = /* @__PURE__ */ new Set(["pct", "busy", "almost", "delayed", "paused", "unavailable", "warning"]);
  var KINDS = /* @__PURE__ */ new Set(["movie", "series", "season", "episode"]);
  var isFields = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
  var isMode = (value) => typeof value === "string" && MODES.has(value);
  var isKind = (value) => typeof value === "string" && KINDS.has(value);
  var text = (value) => typeof value === "string" && value !== "" ? value : null;
  var count = (value) => typeof value === "number" && Number.isFinite(value) ? value : null;
  function decodeProgress(value) {
    if (!isFields(value) || !isMode(value.mode)) return null;
    return { mode: value.mode, pct: count(value.pct), upgrade: value.upgrade === true };
  }
  var decodeBatch = (body) => {
    if (!isFields(body) || !Array.isArray(body.items)) return null;
    const items = /* @__PURE__ */ new Map();
    for (const item of body.items) {
      const id = isFields(item) ? libraryId(item.id) : null;
      if (id) items.set(id, decodeProgress(item));
    }
    return { rev: text(body.rev), next: count(body.next), items };
  };
  var decodeRev = (body) => {
    const rev = isFields(body) ? text(body.rev) : null;
    return isFields(body) && rev !== null ? { rev, next: count(body.next) } : null;
  };
  var decodeItem = (body) => {
    if (!isFields(body)) return null;
    const { kind } = body;
    const rev = text(body.rev);
    if (rev === null || kind !== null && !isKind(kind)) return null;
    return {
      kind,
      key: text(body.key),
      parentId: text(body.parentId),
      ready: body.ready === true,
      versions: count(body.versions),
      fp: text(body.fp),
      readyEpisodes: count(body.readyEpisodes),
      progress: decodeProgress(body.progress),
      rev,
      next: count(body.next)
    };
  };
  var decodeArrival = (body) => {
    if (!isFields(body)) return null;
    const openItemId = libraryId(body.openItemId);
    return openItemId !== null || body.openItemId === null ? { openItemId } : null;
  };

  // client/src/features/arr-progress/api.ts
  var BATCH_MAX = 200;
  var failed = (outcome) => ({ outcome, data: null });
  function classify(error, signal) {
    if (signal?.aborted) return "aborted";
    const { status, responseJSON } = error ?? {};
    if (status === 404) return responseJSON?.code === "gone" ? "gone" : "disabled";
    return status === 403 ? "disabled" : "unavailable";
  }
  function createProgressApi({ JE: JE2, timing: timing2, gates: gates2, guard: guard2, noteRev }) {
    async function request(path, decode, options) {
      const api2 = JE2.core?.api;
      if (!api2) return failed("unavailable");
      try {
        const body = await api2.plugin(path, {
          method: options.method ?? "GET",
          ...options.body ? { body: options.body } : {},
          ...options.signal ? { signal: options.signal } : {},
          ...options.priority ? { priority: options.priority } : {},
          skipRetry: true,
          skipCache: true,
          timeoutMs: timing2.request
        });
        const data = decode(body);
        return data === null ? failed("unavailable") : { outcome: "ok", data };
      } catch (error) {
        return failed(classify(error, options.signal));
      }
    }
    async function sessionCall(path, decode, options, offWhenDisabled, revOf) {
      const current = guard2.responseGuard();
      const answer = await request(path, decode, options);
      if (!current()) return failed("aborted");
      if (answer.outcome === "disabled") gates2.markOff(offWhenDisabled);
      if (answer.outcome === "ok" && revOf) noteRev(revOf(answer.data));
      return answer;
    }
    return {
      /** R1: the progress of up to 200 cards. */
      fetchProgress: (ids) => sessionCall(
        "/arr/progress",
        decodeBatch,
        { method: "POST", body: { ids: ids.slice(0, BATCH_MAX) }, priority: "low" },
        { ring: true },
        (batch) => batch.rev
      ),
      /** R2: the server's `rev`, and when to ask again. The poller keeps its own record of the answer. */
      fetchRev: () => sessionCall("/arr/progress/rev", decodeRev, { priority: "low" }, { ring: true, arrival: true }),
      /** R3: one item's arrival facts and progress. */
      fetchItem: (id, signal) => sessionCall(
        `/arr/progress/item/${encodeURIComponent(id)}`,
        decodeItem,
        signal ? { signal } : {},
        { ring: true, arrival: true },
        (item) => item.rev
      ),
      /** R4: the item a page whose item is gone should show now. `parentId` and `key` are the last R3 read's. */
      fetchArrival(itemId, parentId, key) {
        const query = [`itemId=${encodeURIComponent(itemId)}`];
        if (parentId) query.push(`parentId=${encodeURIComponent(parentId)}`);
        if (key) query.push(`key=${encodeURIComponent(key)}`);
        return sessionCall(`/arr/progress/arrival?${query.join("&")}`, decodeArrival, {}, { arrival: true });
      }
    };
  }

  // client/src/features/arr-progress/gates.ts
  var LOG = "🪼 Jellyfin Enhanced [arr progress]:";
  function createGates(JE2) {
    const off = { ring: false, arrival: false };
    const listeners = /* @__PURE__ */ new Map();
    const isAdmin = () => JE2.helpers?.isAdmin?.() === true || JE2.currentSettings?.isAdmin === true;
    const ringOn = () => !off.ring && isAdmin() && JE2.pluginConfig?.ArrProgressActive === true;
    const arrivalOn = () => !off.arrival && isAdmin() && JE2.pluginConfig?.ArrArrivalActive === true;
    function markOff(which) {
      const ring2 = which.ring === true && !off.ring;
      const arrival = which.arrival === true && !off.arrival;
      if (!ring2 && !arrival) return;
      off.ring || (off.ring = ring2);
      off.arrival || (off.arrival = arrival);
      for (const listener of listeners.values()) {
        try {
          listener({ ...off });
        } catch (error) {
          console.warn(LOG, "a surface failed to stop:", error);
        }
      }
    }
    return {
      isAdmin,
      ringOn,
      arrivalOn,
      /** Either feature is on. */
      active: () => ringOn() || arrivalOn(),
      markOff,
      /** The switches changed: what is off now stops, and an earlier "disabled" of the server says nothing any more. */
      follow() {
        off.ring = off.arrival = false;
        markOff({ ring: JE2.pluginConfig?.ArrProgressActive !== true, arrival: JE2.pluginConfig?.ArrArrivalActive !== true });
      },
      /** Registers a surface to be told when a feature turns out to be off; the result unregisters it. */
      onOff(name, listener) {
        listeners.set(name, listener);
        return () => {
          if (listeners.get(name) === listener) listeners.delete(name);
        };
      },
      /** Another user or server: what the last one's server had off says nothing. */
      reset() {
        off.ring = off.arrival = false;
      }
    };
  }

  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }

  // client/src/features/arr-progress/host.ts
  function arrProgressHost() {
    const host = window;
    const JE2 = host.JellyfinEnhanced;
    if (!JE2) throw new Error("arr-progress loaded before Jellyfin Enhanced");
    const ctx2 = featureContext("arr-progress", JE2, {
      facades: ["arrProgress", "initializeArrProgress", "initializeArrProgressCards", "initializeArrProgressDetails"],
      internalSlots: ["arrProgressStyles", "arrProgressCards", "arrProgressDetails", "arrProgressArrival"],
      internalsObject: () => JE2.internals || (JE2.internals = {})
    });
    return { JE: JE2, ctx: ctx2, client: () => host.ApiClient };
  }

  // client/src/features/arr-progress/rev-poller.ts
  var LOG2 = "🪼 Jellyfin Enhanced [arr progress]:";
  function createRevPoller({ timing: timing2, gates: gates2, guard: guard2, fetchRev }) {
    const listeners = /* @__PURE__ */ new Map();
    let lastRev = null;
    let changes = 0;
    const drawnRevs = /* @__PURE__ */ new Set();
    let timer;
    let due = 0;
    let failures = 0;
    let pace = null;
    let reading = false;
    let hurryUntil = 0;
    let generation = 0;
    function nextMs(next) {
      if (typeof next !== "number" || !Number.isFinite(next) || next <= 0) return null;
      return Math.min(timing2.maxNext, Math.max(timing2.minNext, Math.round(next * 1e3)));
    }
    function wanted() {
      if (!gates2.active()) return false;
      return [...listeners.values()].some(follows);
    }
    function follows(listener) {
      try {
        return listener.wanted() || listener.busy?.() === true;
      } catch (error) {
        console.warn(LOG2, "a surface failed to say what it follows:", error);
        return false;
      }
    }
    function schedule(wait) {
      const at = Date.now() + Math.max(0, wait);
      if (timer !== void 0 && due <= at) return;
      clearTimeout(timer);
      due = at;
      timer = setTimeout(() => {
        timer = void 0;
        void readRev();
      }, Math.max(0, wait));
    }
    function announce(rev) {
      for (const listener of [...listeners.values()].filter(follows)) {
        try {
          listener.changed(rev);
        } catch (error) {
          console.warn(LOG2, "a surface failed to follow a change:", error);
        }
      }
    }
    function answered({ rev, next }) {
      failures = 0;
      const changed = lastRev !== null && (rev !== lastRev || [...drawnRevs].some((drawn) => drawn !== rev));
      lastRev = rev;
      drawnRevs.clear();
      pace = nextMs(next);
      if (changed) {
        changes++;
        announce(rev);
      }
      if (!wanted()) return;
      const wait = pace ?? timing2.fallbackNext;
      schedule(Date.now() < hurryUntil ? Math.min(wait, timing2.hurryNext) : wait);
    }
    async function readRev() {
      if (reading || document.hidden || !wanted()) return;
      reading = true;
      const at = generation;
      const current = guard2.responseGuard();
      let answer;
      try {
        answer = await fetchRev();
      } finally {
        if (at === generation) reading = false;
      }
      if (!current()) return;
      if (answer.outcome === "ok") {
        answered(answer.data);
        return;
      }
      if (answer.outcome !== "unavailable") return;
      failures++;
      const retry = timing2.revRetry[Math.min(failures, timing2.revRetry.length) - 1] ?? timing2.fallbackNext;
      if (wanted()) schedule(retry);
    }
    function kickRev(wait) {
      if (gates2.active()) schedule(wait ?? pace ?? timing2.fallbackNext);
    }
    return {
      nextMs,
      readRev,
      kickRev,
      lastRev: () => lastRev,
      changes: () => changes,
      /** Follows `rev` for a surface (one listener per name); the result ends it. */
      watchRev(name, listener) {
        listeners.set(name, listener);
        return () => {
          if (listeners.get(name) === listener) listeners.delete(name);
        };
      },
      /**
       * Notes the `rev` an R1/R3 answer was drawn at; the first one of a sign-in is held until R2 answers. Neither
       * the order requests were made in nor the order answers land in tells which of two `rev`s is newer (the API
       * client's lanes reorder requests, the server reads `rev` when it serves each, and `rev` is opaque). So the
       * next R2 answer is compared with every `rev` drawn since the last one: whichever was older, a surface drew
       * something that may differ from the server's state, and every surface reads again.
       */
      noteRev(rev) {
        if (!rev) return;
        lastRev ?? (lastRev = rev);
        drawnRevs.add(rev);
      },
      /** An item-menu write may have started a download: `rev` is asked every `hurryNext` ms for `hurryFor` ms. */
      hurry() {
        hurryUntil = Date.now() + timing2.hurryFor;
        kickRev(timing2.hurryNext);
      },
      /** The tab is shown again. */
      onVisible() {
        if (listeners.size) schedule(0);
      },
      /** Another user or server: nothing of the last one's counts, and nothing is asked until a surface follows. */
      reset() {
        generation++;
        lastRev = null;
        drawnRevs.clear();
        reading = false;
        failures = 0;
        pace = null;
        clearTimeout(timer);
        timer = void 0;
        due = 0;
        hurryUntil = 0;
      }
    };
  }

  // client/src/features/arr-progress/ring.ts
  var RADIUS = 15.5;
  var CIRCUMFERENCE = 2 * Math.PI * RADIUS;
  var SVG_NS = "http://www.w3.org/2000/svg";
  var ICONS = {
    busy: "download",
    almost: "hourglass_bottom",
    delayed: "schedule",
    paused: "pause",
    unavailable: "cloud_off",
    warning: "warning"
  };
  var LABEL_KEYS = {
    pct: "arr_progress_pct",
    busy: "arr_progress_busy",
    almost: "arr_progress_almost",
    delayed: "downloads_status_delayed",
    paused: "downloads_status_paused",
    unavailable: "downloads_status_client_unavailable",
    warning: "arr_progress_warning"
  };
  function artworkSpec(progress) {
    if (!progress) return null;
    const { mode, upgrade } = progress;
    if (mode !== "pct") return { mode, pct: null, upgrade };
    const pct = progress.pct === null ? null : Math.max(0, Math.min(100, Math.round(progress.pct)));
    return { mode: pct === null ? "busy" : "pct", pct, upgrade };
  }
  var signatureOf = ({ mode, pct, upgrade }) => `${mode === "pct" ? `pct:${pct}` : mode}${upgrade ? ":upgrade" : ""}`;
  var classOf = ({ mode, upgrade }) => `je-arr-art je-arr-art-${mode}${upgrade ? " je-arr-art-upgrade" : ""}`;
  function dashOf({ mode, pct }) {
    const value = mode === "pct" ? pct ?? 0 : mode === "busy" ? 25 : 100;
    return `${(CIRCUMFERENCE * value / 100).toFixed(1)} ${CIRCUMFERENCE.toFixed(1)}`;
  }
  function element(tag, className) {
    const node = document.createElement(tag);
    node.className = className;
    return node;
  }
  function iconOf(mode) {
    const icon = element("span", "material-icons je-arr-art-icon");
    icon.textContent = ICONS[mode];
    icon.setAttribute("aria-hidden", "true");
    return icon;
  }
  function circle(className) {
    const node = document.createElementNS(SVG_NS, "circle");
    node.setAttribute("class", className);
    node.setAttribute("cx", "18");
    node.setAttribute("cy", "18");
    node.setAttribute("r", String(RADIUS));
    return node;
  }
  function createRing(translate) {
    const labelOf = ({ mode, pct }) => mode === "pct" ? translate(LABEL_KEYS.pct, { pct: pct ?? 0 }) : translate(LABEL_KEYS[mode]);
    function build(spec) {
      const ring2 = element("div", classOf(spec));
      ring2.dataset.jeArrArt = signatureOf(spec);
      ring2.setAttribute("role", "img");
      ring2.setAttribute("aria-label", labelOf(spec));
      const svg = document.createElementNS(SVG_NS, "svg");
      svg.setAttribute("viewBox", "0 0 36 36");
      svg.setAttribute("aria-hidden", "true");
      const bar = circle("je-arr-art-bar");
      bar.setAttribute("stroke-dasharray", dashOf(spec));
      svg.append(circle("je-arr-art-track"), bar);
      const text2 = element("span", "je-arr-art-text");
      text2.setAttribute("aria-hidden", "true");
      if (spec.mode === "pct") text2.textContent = `${spec.pct}%`;
      else text2.appendChild(iconOf(spec.mode));
      const holder = element("div", "je-arr-art-ring");
      holder.append(svg, text2);
      ring2.appendChild(holder);
      return ring2;
    }
    function redraw(ring2, spec) {
      const priorMode = ring2.dataset.jeArrArt?.split(":")[0];
      ring2.className = classOf(spec);
      ring2.dataset.jeArrArt = signatureOf(spec);
      ring2.setAttribute("aria-label", labelOf(spec));
      ring2.querySelector(".je-arr-art-bar")?.setAttribute("stroke-dasharray", dashOf(spec));
      const text2 = ring2.querySelector(".je-arr-art-text");
      if (!text2) return;
      if (spec.mode === "pct") {
        const shown = `${spec.pct}%`;
        if (priorMode === "pct" && text2.firstChild?.nodeType === Node.TEXT_NODE) text2.firstChild.nodeValue = shown;
        else text2.textContent = shown;
      } else if (priorMode !== spec.mode) {
        text2.replaceChildren(iconOf(spec.mode));
      }
    }
    return {
      artworkSpec,
      /** The overlay for a progress answer (null when nothing is in flight). */
      buildArtworkProgress(progress) {
        const spec = artworkSpec(progress);
        return spec && build(spec);
      },
      /**
       * Draws, updates or removes the ring on an artwork host (which must be positioned).
       * @returns Whether the host shows a ring.
       */
      paintArtwork(host, progress) {
        const ring2 = host.querySelector(":scope > .je-arr-art");
        const spec = artworkSpec(progress);
        if (!spec) {
          ring2?.remove();
          return false;
        }
        if (!ring2) host.appendChild(build(spec));
        else if (ring2.dataset.jeArrArt !== signatureOf(spec)) redraw(ring2, spec);
        return true;
      }
    };
  }

  // client/src/features/arr-progress/session-guard.ts
  function createSessionGuard(JE2) {
    let generation = 0;
    return {
      /** A test of whether an answer asked for now still belongs to the page's session. */
      responseGuard() {
        const asked = generation;
        const epoch = JE2.session?.getEpoch();
        return () => asked === generation && (epoch === void 0 || JE2.session?.isCurrent(epoch) !== false);
      },
      /** Drops every answer still out. */
      reset() {
        generation++;
      }
    };
  }

  // client/src/features/arr-progress/core-entry.ts
  var { JE, ctx } = arrProgressHost();
  var timing = {
    request: 15e3,
    fallbackNext: 3e4,
    minNext: 2e3,
    maxNext: 3e5,
    revRetry: [5e3, 15e3, 6e4],
    hurryNext: 3e3,
    hurryFor: 6e4
  };
  var gates = createGates(JE);
  var guard = createSessionGuard(JE);
  var api = createProgressApi({ JE, timing, gates, guard, noteRev: (rev) => poller.noteRev(rev) });
  var poller = createRevPoller({ timing, gates, guard, fetchRev: api.fetchRev });
  var ring = createRing((key, params) => JE.t?.(key, params) ?? key);
  function reset() {
    guard.reset();
    gates.reset();
    poller.reset();
  }
  var lifetime = new AbortController();
  JE.core?.lifecycle?.register("arr-progress-core").track(lifetime);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) poller.onVisible();
  }, { signal: lifetime.signal });
  JE.session?.onUserChange("arr-progress-core", reset);
  ctx.own.arrProgress = {
    timing,
    norm,
    libraryId,
    isAdmin: gates.isAdmin,
    ringOn: gates.ringOn,
    arrivalOn: gates.arrivalOn,
    active: gates.active,
    onOff: gates.onOff,
    markOff: gates.markOff,
    follow: gates.follow,
    responseGuard: guard.responseGuard,
    ...api,
    nextMs: poller.nextMs,
    watchRev: poller.watchRev,
    kickRev: poller.kickRev,
    hurry: poller.hurry,
    readRev: poller.readRev,
    lastRev: poller.lastRev,
    changes: poller.changes,
    ...ring,
    reset
  };
})();
})();
//# sourceMappingURL=progress-core.js.map
