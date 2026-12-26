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

  // client/src/features/arr-progress/address.ts
  function addressParams() {
    return new URLSearchParams((window.location.hash || "").split("?")[1] ?? "");
  }
  function addressItem() {
    return /details/i.test(window.location.hash || "") ? libraryId(addressParams().get("id")) : null;
  }

  // client/src/features/arr-progress/details-views.ts
  var PAGE_ID = "itemDetailPage";
  var visiblePage = () => document.querySelector(`#${PAGE_ID}:not(.hide)`);
  function createViewItems() {
    const items = /* @__PURE__ */ new WeakMap();
    return {
      /** Records the item of a view from jellyfin-web's own announcement of it. */
      bind(event) {
        const view = event.target;
        if (!(view instanceof Element) || view.id !== PAGE_ID || !(event instanceof CustomEvent)) return;
        const id = libraryId(event.detail?.params?.id);
        if (id) items.set(view, id);
      },
      /** Records the item of a view shown before anyone listened: the first one read for its address. */
      assume(view, id) {
        if (!items.has(view)) items.set(view, id);
      },
      /** Whether a view may show an item: it was made for it, or nothing is known of it yet. */
      madeFor(view, id) {
        return (items.get(view) ?? id) === id;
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

  // client/src/features/arr-progress/poster.ts
  var SURFACE = "details";
  var BOX = ".detailImageContainer";
  function createPoster(core2, followed) {
    const wasStatic = /* @__PURE__ */ new WeakMap();
    let watched = null;
    const posters = (page) => [...page.querySelectorAll(BOX)].map((box) => box.querySelector(".cardImageContainer") ?? box.querySelector(".card")).filter((host) => host !== null);
    function unwatch() {
      watched?.observer.disconnect();
      watched = null;
    }
    function watch(page, progress) {
      if (watched?.page === page) {
        watched.progress = progress;
        return;
      }
      unwatch();
      const observer = new MutationObserver(() => {
        if (watched?.observer === observer && followed(page)) draw(page, watched.progress);
      });
      watched = { page, progress, observer };
      page.querySelectorAll(BOX).forEach((box) => observer.observe(box, { childList: true }));
    }
    function draw(page, progress) {
      const shown = core2.ringOn() ? progress : null;
      for (const host of posters(page)) {
        if (shown && !wasStatic.has(host)) wasStatic.set(host, getComputedStyle(host).position === "static");
        if (wasStatic.get(host) && host.style.position !== "relative") host.style.position = "relative";
        core2.paintArtwork(host, shown);
        const ring = host.querySelector(":scope > .je-arr-art");
        if (ring && ring.dataset.jeArrSurface !== SURFACE) ring.dataset.jeArrSurface = SURFACE;
      }
    }
    return {
      /** Draws, updates or removes the ring on the page's posters, and keeps it there while the page is followed. */
      paint(page, progress) {
        watch(page, progress);
        draw(page, progress);
      },
      unwatch,
      /** Removes this surface's rings. */
      clear(root = document) {
        root.querySelectorAll(`.je-arr-art[data-je-arr-surface="${SURFACE}"]`).forEach((ring) => ring.remove());
      }
    };
  }

  // client/src/features/arr-progress/touched.ts
  var TOUCHED_EVENT = "je-arr-touched";
  function touchedItem(event) {
    const detail = event instanceof CustomEvent ? event.detail : null;
    return typeof detail === "object" && detail !== null && "itemId" in detail ? detail.itemId : null;
  }

  // client/src/features/arr-progress/details.ts
  function createDetails({ JE: JE2, ctx: ctx2, client }, core2) {
    const timing = { retry: [5e3, 15e3, 6e4], startDelay: 400 };
    const views = createViewItems();
    const poster = createPoster(core2, (page) => current?.page === page && sameContext(current));
    let current = null;
    let lifetime2 = null;
    let resumeOnShow = false;
    const serverIdentity = () => JSON.stringify([addressParams().get("serverId"), client()?.serverId?.()]);
    function sameContext(read2) {
      return read2.page === visiblePage() && read2.id === addressItem() && views.madeFor(read2.page, read2.id) && read2.epoch === JE2.session?.getEpoch() && read2.userId === client()?.getCurrentUserId?.() && read2.serverId === serverIdentity();
    }
    function open(page, id, previous) {
      return {
        page,
        id,
        controller: new AbortController(),
        epoch: JE2.session?.getEpoch(),
        userId: client()?.getCurrentUserId?.(),
        serverId: serverIdentity(),
        loading: true,
        fetching: true,
        dirty: false,
        retries: previous?.retries ?? 0,
        timer: void 0,
        last: previous?.last ?? null,
        quiet: false
      };
    }
    function endReads() {
      current?.controller.abort();
      clearTimeout(current?.timer);
      current = null;
    }
    function stop() {
      ctx2.own.arrProgressArrival?.drop();
      resumeOnShow = false;
      poster.unwatch();
      endReads();
    }
    function readAgainIn(read2, ms) {
      clearTimeout(read2.timer);
      read2.timer = setTimeout(() => {
        read2.timer = void 0;
        if (current === read2) void update(true);
      }, ms);
    }
    function follow(read2, next) {
      const ms = core2.nextMs(next);
      if (ms === null) core2.kickRev();
      else readAgainIn(read2, ms);
    }
    function unanswered(read2) {
      const pause = timing.retry[read2.retries++];
      if (pause === void 0) follow(read2, read2.last?.next);
      else readAgainIn(read2, pause);
    }
    async function gone(read2) {
      poster.paint(read2.page, null);
      const arrival = core2.arrivalOn() ? ctx2.own.arrProgressArrival : void 0;
      const looking = await arrival?.vanished(read2.page, read2.id) === true;
      if (current === read2 && !looking) read2.quiet = true;
    }
    function answered(read2, item) {
      if (item.kind === null) {
        poster.paint(read2.page, null);
        read2.quiet = true;
        return;
      }
      read2.last = item;
      poster.paint(read2.page, item.progress);
      if (core2.arrivalOn()) ctx2.own.arrProgressArrival?.seen(read2.page, read2.id, item);
      if (current === read2) follow(read2, item.next);
    }
    async function settle(read2, answer) {
      if (answer.outcome !== "unavailable") views.assume(read2.page, read2.id);
      switch (answer.outcome) {
        case "aborted":
          return;
        case "disabled":
          stop();
          poster.clear();
          return;
        case "unavailable":
          unanswered(read2);
          return;
        case "gone":
          read2.retries = 0;
          await gone(read2);
          return;
        case "ok":
          read2.retries = 0;
          answered(read2, answer.data);
      }
    }
    async function read(page, id, previous) {
      const reading = current = open(page, id, previous);
      try {
        const answer = await core2.fetchItem(id, reading.controller.signal);
        reading.fetching = false;
        if (current === reading && answer.outcome !== "aborted" && sameContext(reading)) await settle(reading, answer);
      } finally {
        reading.loading = reading.fetching = false;
        if (current === reading) {
          if (!sameContext(reading)) stop();
          else if (reading.dirty) void update(true);
        }
      }
    }
    async function update(force = false) {
      if (!core2.active()) {
        stop();
        poster.clear();
        return;
      }
      const page = visiblePage();
      const id = addressItem();
      if (!page || !id) {
        stop();
        return;
      }
      if (current && !sameContext(current)) stop();
      if (!views.madeFor(page, id)) return;
      if (document.hidden) {
        resumeOnShow = true;
        return;
      }
      if (current?.loading) {
        current.dirty || (current.dirty = force);
        return;
      }
      if (current && !force) return;
      const previous = current;
      endReads();
      await read(page, id, previous);
    }
    function touched(itemId) {
      core2.hurry();
      if (current && libraryId(itemId) === current.id) void update(true);
    }
    function onVisible() {
      if (!resumeOnShow) return;
      resumeOnShow = false;
      void update(true);
    }
    function followNavigation(running) {
      const readyAt = Date.now() + timing.startDelay;
      let held;
      const look = () => {
        if (running.signal.aborted) return;
        const wait = readyAt - Date.now();
        if (wait <= 0) void update();
        else held ?? (held = setTimeout(() => {
          held = void 0;
          void update();
        }, wait));
      };
      const changed = () => {
        if (current && !sameContext(current)) stop();
        setTimeout(look, 0);
      };
      running.own(() => clearTimeout(held));
      running.own(JE2.core?.navigation?.onNavigate(changed));
      running.own(JE2.core?.navigation?.onViewPage(changed));
      setTimeout(look, timing.startDelay);
    }
    function initialize() {
      if (lifetime2 || !core2.active()) return;
      const running = lifetime2 = startLifetime(JE2, "arr-progress-details");
      followNavigation(running);
      running.own(core2.watchRev("details", {
        wanted: () => current !== null && current.timer === void 0 && !current.loading && !current.quiet && sameContext(current),
        // A change seen while the page's read is out marks it for one trailing read: that answer may predate it.
        busy: () => current !== null && current.fetching && sameContext(current),
        changed: () => {
          void update(true);
        }
      }));
      document.addEventListener(TOUCHED_EVENT, (event) => touched(touchedItem(event)), { signal: running.signal });
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) onVisible();
      }, { signal: running.signal });
    }
    function end() {
      stop();
      poster.clear();
      const ending = lifetime2;
      lifetime2 = null;
      ending?.end();
    }
    return {
      initialize,
      end,
      bindView: views.bind,
      details: {
        timing,
        update,
        stop,
        clear: poster.clear,
        repaint() {
          if (current?.last && sameContext(current)) poster.paint(current.page, current.last.progress);
        },
        state: () => current
      }
    };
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

  // client/src/features/arr-progress/details-entry.ts
  var dependencies = arrProgressHost();
  var { JE, ctx } = dependencies;
  var core = arrProgressCore(ctx);
  var surface = createDetails(dependencies, core);
  var lifetime = new AbortController();
  JE.core?.lifecycle?.register("arr-progress-views").track(lifetime);
  for (const type of ["viewbeforeshow", "viewshow"]) document.addEventListener(type, surface.bindView, { capture: true, signal: lifetime.signal });
  core.onOff("details", (off) => {
    if (off.ring) surface.details.clear();
    if (off.arrival) ctx.own.arrProgressArrival?.drop();
    if (off.ring && off.arrival) surface.end();
  });
  JE.session?.onUserChange("arr-progress-details", surface.end);
  ctx.own.arrProgressDetails = surface.details;
  ctx.own.initializeArrProgressDetails = surface.initialize;
})();
})();
//# sourceMappingURL=progress-details.js.map
