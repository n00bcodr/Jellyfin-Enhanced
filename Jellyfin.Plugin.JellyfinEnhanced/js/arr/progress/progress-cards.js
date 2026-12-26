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

  // client/src/features/arr-progress/card-dom.ts
  var CARD = ".card[data-id]";
  var HIDDEN = ".page.hide, .view.hide, [hidden]";
  var POSTER = ".detailImageContainer";
  var CARD_TYPES = /* @__PURE__ */ new Set(["Movie", "Series", "Season", "Episode"]);
  var isHidden = (element) => element.closest(HIDDEN) !== null;
  var cardId = (card) => libraryId(card.getAttribute("data-id"));
  var canDownload = (card) => CARD_TYPES.has(card.getAttribute("data-type") ?? "");
  var ringHost = (card) => card.querySelector(".cardImageContainer") ?? card.querySelector(".cardScalable");
  var ringOf = (card) => ringHost(card)?.querySelector(":scope > .je-arr-art") ?? null;
  function visibleCards() {
    const pages = [...document.querySelectorAll(".page:not(.hide)")];
    const roots = pages.length ? pages : [document];
    return roots.flatMap((root) => [...root.querySelectorAll(CARD)]).filter((card) => !isHidden(card) && !card.closest(POSTER));
  }
  function addedCard(records) {
    return records.some(({ target, addedNodes }) => !(target instanceof Element && isHidden(target)) && [...addedNodes].some((node) => node instanceof Element && (node.matches(CARD) || node.querySelector(CARD) !== null)));
  }

  // client/src/features/arr-progress/card-reader.ts
  function createCardReader({ core: core2, timing, idsShown, idsOnPage, idsToRead, paint }) {
    const cache = /* @__PURE__ */ new Map();
    const queued = /* @__PURE__ */ new Set();
    const inFlight = /* @__PURE__ */ new Map();
    const revisions = /* @__PURE__ */ new Map();
    const retryIds = /* @__PURE__ */ new Set();
    let flushTimer;
    let retryTimer;
    let failures = 0;
    let scrolledTo = null;
    let restAround = null;
    let restFailed = false;
    let visit = 0;
    let generation = 0;
    const revision = (id) => revisions.get(id) ?? 0;
    const answerDue = (id) => inFlight.get(id)?.revision === revision(id);
    function arm() {
      if (queued.size) flushTimer ?? (flushTimer = setTimeout(() => {
        void flush();
      }, timing.flush));
    }
    function forget(id) {
      revisions.set(id, revision(id) + 1);
      cache.delete(id);
    }
    function fresh(id) {
      const entry = cache.get(id);
      return entry && entry.changes === core2.changes() && Date.now() - entry.at < timing.ttl ? entry : null;
    }
    function take(ids, most = timing.batch) {
      const batch = ids.filter((id) => !inFlight.has(id)).slice(0, most);
      for (const id of batch) {
        queued.delete(id);
        inFlight.set(id, { revision: revision(id), changes: core2.changes() });
      }
      return batch;
    }
    function restOf(around) {
      const page = [...idsToRead()];
      const from = page.indexOf(around);
      const away = new Map(page.map((id, at) => [id, Math.abs(at - from)]));
      return page.filter((id) => !fresh(id) && !retryIds.has(id)).sort((x, y) => (away.get(x) ?? 0) - (away.get(y) ?? 0));
    }
    function takeBatch() {
      const around = restFailed || restAround === null ? null : scrolledTo ?? restAround;
      restAround = around === null ? scrolledTo : null;
      scrolledTo = null;
      const waiting = take([...queued]);
      const rest = around === null ? [] : take(restOf(around), timing.batch - waiting.length);
      return { ids: [...waiting, ...rest], rest: rest.length > 0 };
    }
    async function flush() {
      clearTimeout(flushTimer);
      flushTimer = void 0;
      const asked = generation;
      const current = core2.responseGuard();
      while (core2.ringOn() && !document.hidden) {
        const { ids: batch, rest } = takeBatch();
        if (!batch.length) {
          prune();
          return;
        }
        const changes = core2.changes(), page = visit;
        const answer = await core2.fetchProgress(batch);
        if (!current() || asked !== generation) return;
        const valid = batch.filter(answerDue);
        for (const id of batch) inFlight.delete(id);
        arm();
        if (answer.outcome === "disabled") return;
        if (answer.outcome !== "ok") {
          restFailed || (restFailed = rest && page === visit);
          restAround = null;
          retryLater(valid);
          continue;
        }
        failures = 0;
        const at = Date.now();
        for (const id of valid) cache.set(id, { progress: answer.data.items.get(id) ?? null, at, changes });
        const shown = rest ? idsShown() : null;
        paint(new Set(shown ? valid.filter((id) => shown.has(id)) : valid));
        core2.kickRev(core2.nextMs(answer.data.next));
      }
    }
    function retryLater(ids) {
      failures++;
      for (const id of ids) retryIds.add(id);
      retryTimer ?? (retryTimer = setTimeout(() => {
        retryTimer = void 0;
        const shown = idsShown();
        for (const id of retryIds) if (shown.has(id)) read(id);
        retryIds.clear();
      }, timing.retry[Math.min(failures, timing.retry.length) - 1] ?? timing.ttl));
    }
    function read(id) {
      forget(id);
      queued.add(id);
      arm();
    }
    function prune() {
      const present = idsOnPage();
      const now = Date.now();
      for (const [id, entry] of cache) if (!present.has(id) || now - entry.at >= timing.ttl) cache.delete(id);
      for (const id of revisions.keys()) if (!present.has(id) && !inFlight.has(id) && !queued.has(id)) revisions.delete(id);
    }
    return {
      cache,
      flush,
      forget,
      read,
      fresh,
      prune,
      /**
       * Reads the item of a card that came near and has no answer that counts; one on its way that will count is enough.
       * @param scrolled - The card was on the page and out of view before: one that has just been added is no scroll.
       */
      want(id, scrolled) {
        if (answerDue(id) && inFlight.get(id)?.changes === core2.changes()) return;
        if (scrolled) scrolledTo = id;
        read(id);
      },
      /** Another page is opened. */
      leave() {
        visit++;
        scrolledTo = restAround = null;
        restFailed = false;
        prune();
      },
      /** The tab is shown again: what waited is asked. */
      resume: arm,
      /** Drops every answer, question and timer. */
      clear() {
        generation++;
        clearTimeout(flushTimer);
        clearTimeout(retryTimer);
        flushTimer = retryTimer = void 0;
        for (const kept of [cache, queued, inFlight, revisions, retryIds]) kept.clear();
        failures = 0;
        scrolledTo = restAround = null;
        restFailed = false;
      }
    };
  }

  // client/src/features/arr-progress/lifetime.ts
  function startLifetime(JE2, name) {
    const controller = new AbortController();
    const handle = JE2.core?.lifecycle?.register(name);
    handle?.track(controller);
    return {
      signal: controller.signal,
      own(dispose) {
        if (dispose) controller.signal.addEventListener("abort", dispose, { once: true });
      },
      end() {
        handle?.teardown();
        controller.abort();
      }
    };
  }

  // client/src/features/arr-progress/touched.ts
  var TOUCHED_EVENT = "je-arr-touched";
  function touchedItem(event) {
    const detail = event instanceof CustomEvent ? event.detail : null;
    return typeof detail === "object" && detail !== null && "itemId" in detail ? detail.itemId : null;
  }

  // client/src/features/arr-progress/cards.ts
  var MARGIN = "600px 0px";
  var LOOK_EVERY = 100;
  var SCAN_WAIT = 150;
  var PAUSED = "data-je-arr-paused";
  function createCards(JE2, core2) {
    const timing = { start: 400, flush: 300, batch: 200, ttl: 6e4, retry: [5e3, 15e3, 6e4] };
    const shown = /* @__PURE__ */ new Set();
    let seen = /* @__PURE__ */ new WeakSet();
    let away = /* @__PURE__ */ new WeakSet();
    let observer = null;
    let lifetime = null;
    const reader = createCardReader({ core: core2, timing, idsShown, idsOnPage, idsToRead, paint: paintAll });
    function idsShown() {
      const ids = /* @__PURE__ */ new Set();
      for (const card of shown) {
        const id = card.isConnected && !isHidden(card) ? cardId(card) : null;
        if (id) ids.add(id);
        else shown.delete(card);
      }
      return ids;
    }
    function idsOnPage() {
      return new Set(visibleCards().map(cardId).filter((id) => id !== null));
    }
    function idsToRead() {
      return new Set(visibleCards().filter(canDownload).map(cardId).filter((id) => id !== null));
    }
    function paint(card, progress) {
      const host = ringHost(card);
      if (!host) return;
      core2.paintArtwork(host, progress);
      ringOf(card)?.toggleAttribute(PAUSED, !shown.has(card));
    }
    function paintAll(ids) {
      for (const card of visibleCards()) {
        const id = cardId(card);
        if (id && ids.has(id)) paint(card, reader.cache.get(id)?.progress ?? null);
      }
    }
    function appeared(card) {
      shown.add(card);
      ringOf(card)?.removeAttribute(PAUSED);
      const id = cardId(card);
      if (!id) return;
      const entry = reader.fresh(id);
      if (!entry) {
        reader.want(id, away.has(card));
        return;
      }
      paint(card, entry.progress);
      core2.kickRev();
    }
    function onIntersect(entries) {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting && !isHidden(target)) {
          appeared(target);
          continue;
        }
        shown.delete(target);
        if (!isIntersecting) away.add(target);
        ringOf(target)?.setAttribute(PAUSED, "");
      }
    }
    function scan() {
      if (!observer) return;
      for (const card of visibleCards()) {
        if (seen.has(card)) continue;
        seen.add(card);
        if (canDownload(card)) observer.observe(card);
      }
    }
    function refreshShown() {
      for (const id of idsShown()) reader.read(id);
    }
    function touched(itemId) {
      const id = libraryId(itemId);
      if (!lifetime || !id) return;
      if (idsShown().has(id)) reader.read(id);
      else reader.forget(id);
      core2.hurry();
    }
    function unwatch() {
      shown.clear();
      observer?.disconnect();
      seen = /* @__PURE__ */ new WeakSet();
      away = /* @__PURE__ */ new WeakSet();
    }
    function stop() {
      unwatch();
      reader.clear();
      observer = null;
      document.querySelectorAll(".card .je-arr-art:not([data-je-arr-surface])").forEach((ring) => ring.remove());
      const ending = lifetime;
      lifetime = null;
      ending?.end();
    }
    function initialize2() {
      if (lifetime || !core2.ringOn() || typeof IntersectionObserver !== "function") return;
      const running = lifetime = startLifetime(JE2, "arr-progress-cards");
      observer = new IntersectionObserver(onIntersect, { rootMargin: MARGIN, delay: LOOK_EVERY });
      running.own(() => observer?.disconnect());
      const scanSoon = JE2.helpers?.debounce?.(scan, SCAN_WAIT) ?? (() => {
        setTimeout(scan, SCAN_WAIT);
      });
      const subscription = JE2.core?.dom?.onBodyMutation("arr-progress-cards", (records) => {
        if (addedCard(records)) scanSoon();
      });
      running.own(() => subscription?.unsubscribe());
      running.own(JE2.core?.navigation?.onNavigate(() => {
        unwatch();
        reader.leave();
        scanSoon();
      }));
      document.addEventListener(TOUCHED_EVENT, (event) => touched(touchedItem(event)), { signal: running.signal });
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) reader.resume();
      }, { signal: running.signal });
      running.own(core2.watchRev("cards", { wanted: () => core2.ringOn() && idsShown().size > 0, changed: refreshShown }));
      setTimeout(scan, timing.start);
    }
    return { timing, scan, flush: reader.flush, paint, touched, refreshShown, prune: reader.prune, cache: reader.cache, shown, stop, initialize: initialize2 };
  }

  // client/src/host/context.ts
  function featureContext(feature, core2, slots) {
    const shared = core2.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core2, slots);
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
  function arrProgressCore(ctx2) {
    const core2 = ctx2.own.arrProgress;
    if (!core2) throw new Error("arr-progress: progress-core.js must load before the surfaces");
    return core2;
  }

  // client/src/features/arr-progress/cards-entry.ts
  var { JE, ctx } = arrProgressHost();
  var core = arrProgressCore(ctx);
  var { initialize, ...cards } = createCards(JE, core);
  core.onOff("cards", (off) => {
    if (off.ring) cards.stop();
  });
  JE.session?.onUserChange("arr-progress-cards", cards.stop);
  ctx.own.arrProgressCards = cards;
  ctx.own.initializeArrProgressCards = initialize;
})();
})();
//# sourceMappingURL=progress-cards.js.map
