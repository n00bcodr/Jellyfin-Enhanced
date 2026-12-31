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

  // client/src/features/seerr/origin.ts
  function text(read) {
    try {
      const value = read();
      return typeof value === "string" && value ? value : null;
    } catch {
      return null;
    }
  }
  function captureOrigin(host) {
    const session = host.JE.session;
    const epoch = session?.getEpoch?.() ?? null;
    const user = () => text(() => host.apiClient()?.getCurrentUserId?.());
    const server = () => text(() => {
      const client = host.apiClient();
      const id = client?.serverId;
      return typeof id === "function" ? Reflect.apply(id, client, []) : id;
    });
    const startClient = host.apiClient();
    const root = () => text(() => host.apiClient()?.getUrl("/"));
    const token = () => text(() => host.apiClient()?.accessToken?.());
    const startRoot = root();
    const startToken = token();
    const startUser = user();
    const startServer = server();
    return {
      epoch,
      current: () => host.apiClient() === startClient && root() === startRoot && token() === startToken && (epoch === null || session?.isCurrent?.(epoch) !== false) && user() === startUser && server() === startServer
    };
  }

  // client/src/features/seerr/host-details.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Seerr details loaded before Jellyfin Enhanced");
    return host.JellyfinEnhanced;
  }
  function apiClient() {
    const host = window;
    if (!host.ApiClient) throw new Error("Jellyfin ApiClient unavailable");
    return host.ApiClient;
  }
  function taskScheduler() {
    const host = window;
    return typeof host.scheduler?.postTask === "function" ? host.scheduler : null;
  }
  var detailsContexts = /* @__PURE__ */ new WeakMap();
  function seerrDetailsContext(JE2) {
    let ctx = detailsContexts.get(JE2);
    if (!ctx) {
      ctx = featureContext("seerr", JE2, {
        internalSlots: ["moreInfoModal", "seerrAsked"],
        internalsObject: () => JE2.internals ?? (JE2.internals = {})
      });
      detailsContexts.set(JE2, ctx);
    }
    return ctx;
  }
  function translator(JE2) {
    return (key, fallback = "", params) => {
      const text2 = params ? JE2.t?.(key, params) : JE2.t?.(key);
      return text2 || fallback;
    };
  }
  function identityLease(JE2) {
    const host = window;
    return captureOrigin({ JE: JE2, apiClient: () => host.ApiClient }).current;
  }
  var SEERR_LOG = "🪼 Jellyfin Enhanced:";

  // client/src/features/seerr/details/domain/json.ts
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function record(value) {
    return isRecord(value) ? value : null;
  }
  function str(value) {
    return typeof value === "string" ? value : void 0;
  }
  function filled(value) {
    return typeof value === "string" && value.length > 0 ? value : null;
  }
  function num(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : void 0;
  }
  function list(value) {
    return Array.isArray(value) ? value : [];
  }
  function records(value) {
    return list(value).filter(isRecord);
  }
  function idText(value) {
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    return filled(value);
  }
  function detailOf(event) {
    return event instanceof CustomEvent ? record(event.detail) : null;
  }

  // client/src/features/seerr/core/library-item.ts
  function openableItemId(info, is4k = false) {
    const id = is4k ? info?.jellyfinMediaId4k : info?.jellyfinMediaId;
    const hidden = is4k ? info?.jellyfinMediaId4kHidden : info?.jellyfinMediaIdHidden;
    return typeof id === "string" && id !== "" && hidden !== true ? id : null;
  }

  // client/src/features/seerr/details/domain/media.ts
  function tmdbIdOf(details) {
    return num(details.id) ?? idText(details.id) ?? "";
  }
  function anyTitle(details) {
    return filled(details.title) ?? filled(details.name) ?? "";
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

  // client/src/features/shared/seerr-failure.ts
  function property(value, key) {
    if (typeof value !== "object" || value === null) return void 0;
    const found = Reflect.get(value, key);
    return found;
  }
  function errorStatus(error) {
    const status = property(error, "status");
    return typeof status === "number" ? status : null;
  }

  // client/src/features/seerr/core/ask.ts
  var MEDIA_ASKED = "jellyseerr-media-asked";

  // client/src/features/seerr/details/domain/links.ts
  function detailsHref(itemId) {
    return `#!/details?id=${encodeURIComponent(itemId)}`;
  }

  // client/src/features/shared/dom.ts
  function createCustomElement(tag, is) {
    const create = document.createElement;
    const element = create.call(document, tag, is);
    if (element.getAttribute("is") !== is) element.setAttribute("is", is);
    return element;
  }

  // client/src/features/shared/scroller.ts
  function createScroller() {
    const row = createCustomElement("div", "emby-scroller");
    const insert = row.insertAdjacentHTML;
    const pair = () => row.previousElementSibling?.classList.contains("emby-scrollbuttons") ? row.previousElementSibling : null;
    row.insertAdjacentHTML = (position, html) => {
      const former = position === "beforebegin" ? pair() : null;
      if (former?.childElementCount === 0) return;
      former?.remove();
      insert.call(row, position, html);
      const arrows = position === "beforebegin" ? pair() : null;
      if (!arrows) return;
      arrows.addEventListener("click", stepPastHidden, true);
      let look = Reflect.get(arrows, "scrollHandler");
      Object.defineProperty(arrows, "scrollHandler", { get: () => look ?? (() => {
      }), set: (handler) => {
        look = handler;
      } });
    };
    return row;
  }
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

  // client/src/features/seerr/details/details-page/rows.ts
  var logPrefix = `${SEERR_LOG} Seerr Item Details:`;
  var PENDING_ROWS_CLASS = "je-seerr-rows-pending";
  var SECTION = ".jellyseerr-details-section";
  var NAME_WAIT_MS = 5e3;
  var PREBUILD_SLICE_MS = 8;
  var NON_RENDERED_TAGS = /* @__PURE__ */ new Set(["SCRIPT", "STYLE", "TEMPLATE", "LINK", "META"]);
  function findDetailPage() {
    const activePage = document.querySelector(".libraryPage:not(.hide)");
    if (!activePage) return null;
    const detailPageContent = activePage.querySelector(".detailPageSecondaryContainer") ?? activePage;
    const moreLikeThisSection = detailPageContent.querySelector("#similarCollapsible");
    return moreLikeThisSection ? { detailPageContent, moreLikeThisSection } : null;
  }
  function detailsItemIdFromHash() {
    const hash = window.location.hash;
    if (!hash.includes("/details?id=")) return null;
    return new URLSearchParams(hash.split("?")[1]).get("id");
  }
  var jellyfinMediaIdOf = (item) => filled(record(record(item)?.mediaInfo)?.jellyfinMediaId);
  function sameItems(first, second) {
    return first.length === second.length && first.every((item, index) => item === second[index]);
  }
  function afterPaint(fn) {
    let waiting = true;
    let frame = null;
    let timer;
    const stop = () => {
      waiting = false;
      document.removeEventListener("visibilitychange", onHidden);
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
    };
    const queue = () => {
      if (!waiting) return;
      stop();
      timer = window.setTimeout(fn, 0);
    };
    const onHidden = () => {
      if (document.hidden) queue();
    };
    if (document.hidden) {
      queue();
    } else {
      document.addEventListener("visibilitychange", onHidden);
      frame = requestAnimationFrame(() => {
        frame = null;
        queue();
      });
    }
    return () => {
      stop();
      clearTimeout(timer);
    };
  }
  function whenIdle(fn) {
    const sliced = () => {
      const end = performance.now() + PREBUILD_SLICE_MS;
      fn({ timeRemaining: () => Math.max(0, end - performance.now()) });
    };
    const scheduler = taskScheduler();
    if (scheduler) {
      const controller = new AbortController();
      scheduler.postTask(sliced, { priority: "background", signal: controller.signal }).catch(() => {
      });
      return () => controller.abort();
    }
    if (typeof requestIdleCallback === "function") {
      const id2 = requestIdleCallback(fn);
      return () => cancelIdleCallback(id2);
    }
    const id = window.setTimeout(sliced, 0);
    return () => clearTimeout(id);
  }
  function createDetailRows(JE2, processedItems2, schedule) {
    const t2 = translator(JE2);
    let waitingRows = null;
    const viewItems = /* @__PURE__ */ new WeakMap();
    const leftMarkers = /* @__PURE__ */ new WeakSet();
    const contents = /* @__PURE__ */ new WeakMap();
    function sectionResults(results) {
      if (results.length === 0) return [];
      let filtered = results;
      if (JE2.pluginConfig?.JellyseerrExcludeLibraryItems === true) filtered = results.filter((item) => !jellyfinMediaIdOf(item));
      const hiddenContent = seerrDetailsContext(JE2).peer("hiddenContent");
      if (hiddenContent) filtered = hiddenContent.filterJellyseerrResults(filtered, "recommendations");
      return filtered;
    }
    function createSectionShell(title) {
      const section = document.createElement("div");
      section.className = "verticalSection emby-scroller-container jellyseerr-details-section";
      section.setAttribute("data-jellyseerr-section", "true");
      const titleElement = document.createElement("h2");
      titleElement.className = "sectionTitle sectionTitle-cards focuscontainer-x padded-right";
      titleElement.textContent = title;
      section.appendChild(titleElement);
      const scroller = createScroller();
      scroller.className = "padded-top-focusscale padded-bottom-focusscale no-padding emby-scroller";
      scroller.dataset.horizontal = "true";
      scroller.dataset.centerfocus = "card";
      scroller.dataset.scrollModeX = "custom";
      scroller.style.scrollSnapType = "none";
      scroller.style.touchAction = "auto";
      scroller.style.overscrollBehaviorX = "contain";
      scroller.style.overscrollBehaviorY = "auto";
      scroller.style.setProperty("-webkit-overflow-scrolling", "touch");
      const itemsContainer = createCustomElement("div", "emby-itemscontainer");
      itemsContainer.className = "focuscontainer-x itemsContainer scrollSlider animatedScrollX";
      itemsContainer.style.whiteSpace = "nowrap";
      scroller.appendChild(itemsContainer);
      section.appendChild(scroller);
      return { section, itemsContainer };
    }
    function createSectionCard(item) {
      const card = JE2.jellyseerrUI?.createJellyseerrCard ? JE2.jellyseerrUI.createJellyseerrCard(item, true, true) : null;
      if (!card) return card;
      const titleLink = card.querySelector(".cardText-first a");
      const jellyfinMediaId = openableItemId(record(record(item)?.mediaInfo));
      if (jellyfinMediaId) {
        card.setAttribute("data-library-item", "true");
        card.setAttribute("data-jellyfin-media-id", jellyfinMediaId);
        card.classList.add("jellyseerr-card-in-library");
        if (titleLink) {
          const media = record(item);
          const name = str(media?.title) || str(media?.name) || "";
          titleLink.textContent = name;
          titleLink.title = name;
          titleLink.href = detailsHref(jellyfinMediaId);
          titleLink.removeAttribute("target");
          titleLink.removeAttribute("rel");
        }
      }
      return card;
    }
    function createJellyseerrSection(results, title) {
      const filtered = sectionResults(results);
      if (filtered.length === 0) return null;
      const { section, itemsContainer } = createSectionShell(title);
      const fragment = document.createDocumentFragment();
      for (const item of filtered) {
        const card = createSectionCard(item);
        if (card) fragment.appendChild(card);
      }
      itemsContainer.appendChild(fragment);
      return section;
    }
    const jellyfinRendered = (page) => !!page.querySelector(".nameContainer .itemName");
    function nothingFollows(anchor, page) {
      for (let node = anchor; node !== page; node = node.parentElement) {
        if (!node) return false;
        for (let next = node.nextElementSibling; next; next = next.nextElementSibling) {
          if (next.classList.contains(PENDING_ROWS_CLASS)) continue;
          if (node === anchor && next.tagName === "DIV") return false;
          if (NON_RENDERED_TAGS.has(next.tagName) || next instanceof HTMLElement && next.hidden || next.classList.contains("hide")) continue;
          return false;
        }
      }
      return true;
    }
    function releaseClaim({ itemId, signal }) {
      if (!signal.aborted) processedItems2.delete(itemId);
    }
    function noteViewItem(rawEvent) {
      if (!(rawEvent instanceof CustomEvent)) return;
      const view = rawEvent.target;
      const itemId = filled(record(record(rawEvent.detail)?.params)?.id);
      if (itemId && view instanceof Element) viewItems.set(view, itemId);
    }
    function shownForOther(page, itemId) {
      const shownFor = page ? viewItems.get(page) : void 0;
      return shownFor !== void 0 && shownFor !== itemId;
    }
    function canDeferRows(run) {
      const { page, detailPageContent, anchor } = run;
      if (!page || !page.isConnected || page.classList.contains("hide") || !page.querySelector(".nameContainer")) return false;
      if (detailPageContent.querySelector(".jellyseerr-details-section")) return false;
      if (jellyfinRendered(page)) return false;
      return nothingFollows(anchor, page);
    }
    function commitRows(run, marker) {
      const { itemId, signal, sameAccount, page, anchor } = run;
      if (signal.aborted) return false;
      if (detailsItemIdFromHash() !== itemId) return false;
      if (!sameAccount()) {
        releaseClaim(run);
        return false;
      }
      if (page ? !page.isConnected || page.classList.contains("hide") : !anchor.isConnected) {
        const shown = findDetailPage();
        const shownPage = shown ? shown.moreLikeThisSection.closest(".libraryPage") : null;
        if (shown && shownPage && shownPage !== page) {
          if (placeRows({ ...run, page: shownPage, detailPageContent: shown.detailPageContent, anchor: shown.moreLikeThisSection })) return true;
          releaseClaim(run);
          return false;
        }
        releaseClaim(run);
        const visible = document.querySelector(".libraryPage:not(.hide)");
        if (visible && visible !== page) schedule(itemId);
        return false;
      }
      insertRows(run, marker);
      return true;
    }
    function removeMarkers(page, root, itemId, keep = null) {
      const own = !!page && viewItems.get(page) === itemId;
      root.querySelectorAll(`.${PENDING_ROWS_CLASS}`).forEach((element) => {
        if (element === keep) return;
        if (element.dataset.itemId === itemId || own && leftMarkers.has(element)) element.remove();
      });
    }
    function commitLeftRows(run, marker) {
      if (!run.page.isConnected || !marker.isConnected || !run.sameAccount()) return;
      if (shownForOther(run.page, run.itemId)) return;
      insertRows(run, marker);
    }
    const titleOf = (name) => name === "Recommended" ? t2("jellyseerr_recommended_title", "Recommended") : t2("jellyseerr_similar_title", "Similar");
    function rowSpecs({ recommended, similar }) {
      const rows2 = [];
      if (recommended.length > 0) rows2.push({ name: "Recommended", results: recommended.slice(0, 20), title: titleOf("Recommended"), total: recommended.length });
      if (similar.length > 0) rows2.push({ name: "Similar", results: similar.slice(0, 20), title: titleOf("Similar"), total: similar.length });
      return rows2;
    }
    function rowSection(run, row) {
      const prebuilt = run.prebuilt?.take(row);
      return prebuilt ? prebuilt.section : createJellyseerrSection(row.results, row.title);
    }
    function insertRows(run, marker) {
      const { itemId, page, detailPageContent, anchor } = run;
      removeMarkers(page, detailPageContent, itemId, marker);
      JE2.jellyseerrUI?.releasePosters?.(detailPageContent);
      detailPageContent.querySelectorAll(".jellyseerr-details-section").forEach((element) => element.remove());
      const before = marker?.isConnected ? marker : null;
      for (const row of rowSpecs(run)) {
        const section = rowSection(run, row);
        if (!section) continue;
        contents.set(section, { name: row.name, results: sectionResults(row.results) });
        if (before) {
          before.before(section);
        } else if (row.name === "Similar") {
          const last = detailPageContent.querySelector(".jellyseerr-details-section:last-of-type");
          if (last) last.after(section);
          else anchor.after(section);
        } else {
          anchor.after(section);
        }
        console.debug(`${logPrefix} Added ${row.name} section with ${row.total} items`);
      }
    }
    function takeAway(section) {
      JE2.jellyseerrUI?.releasePosters?.(section);
      section.remove();
    }
    function renewRows(run) {
      const { detailPageContent, anchor } = run;
      const specs = rowSpecs(run);
      const there = [...detailPageContent.querySelectorAll(SECTION)];
      let previous = anchor;
      const formerOf = (name) => there.find((section) => contents.get(section)?.name === name);
      const names = run.late && !formerOf("Recommended") ? ["Similar", "Recommended"] : ["Recommended", "Similar"];
      for (const name of names) {
        const former = formerOf(name);
        const row = specs.find((spec) => spec.name === name);
        const results = row ? sectionResults(row.results) : [];
        if (former && (run.late || JSON.stringify(results) === JSON.stringify(contents.get(former)?.results))) {
          previous = former;
          continue;
        }
        const section = row && createJellyseerrSection(results, row.title);
        if (section) {
          contents.set(section, { name, results });
          const focused = former?.contains(document.activeElement);
          previous.after(section);
          previous = section;
          if (focused) section.querySelector("a, button")?.focus();
        }
        if (former) takeAway(former);
      }
    }
    function prebuildRows(run) {
      if (typeof IntersectionObserver !== "function") return null;
      const holder = document.createDocumentFragment();
      const rows2 = rowSpecs(run).map((row) => ({ ...row, filtered: null, key: void 0, section: null, itemsContainer: null, built: 0, taken: false }));
      const inputsKey = (items) => JE2.jellyseerrUI?.cardInputsKey?.(items);
      let usable = true;
      let next = 0;
      let cancelStep = null;
      const release = () => {
        usable = false;
        cancelStep?.();
        cancelStep = null;
        if (!holder.firstChild) return;
        JE2.jellyseerrUI?.releasePosters?.(holder);
        holder.replaceChildren();
      };
      const buildCard = (row) => {
        const item = row.filtered?.[row.built++];
        const card = createSectionCard(item);
        if (card) row.itemsContainer?.appendChild(card);
      };
      const buildNext = () => {
        const row = rows2[next];
        if (!row) return false;
        if (!row.filtered) {
          row.filtered = sectionResults(row.results);
          row.key = inputsKey(row.filtered);
          if (row.filtered.length > 0) {
            const shell = createSectionShell(row.title);
            row.section = shell.section;
            row.itemsContainer = shell.itemsContainer;
            holder.appendChild(shell.section);
          }
        } else {
          buildCard(row);
        }
        if (row.built === row.filtered.length) next++;
        return true;
      };
      const step = (deadline) => {
        cancelStep = null;
        if (!usable) return;
        try {
          if (!run.sameAccount() || rows2.some((row) => row.filtered && inputsKey(row.filtered) !== row.key)) {
            release();
            return;
          }
          do {
            if (!buildNext()) return;
          } while (deadline.timeRemaining() > 0);
        } catch {
          release();
          return;
        }
        cancelStep = whenIdle(step);
      };
      const take = (spec) => {
        const row = usable ? rows2.find((entry) => entry.name === spec.name) : void 0;
        if (!row || row.taken || !row.filtered || row.title !== spec.title || !sameItems(row.results, spec.results)) return null;
        const filtered = sectionResults(spec.results);
        if (!sameItems(row.filtered, filtered) || inputsKey(filtered) !== row.key) return null;
        while (row.built < row.filtered.length) buildCard(row);
        row.taken = true;
        const { section } = row;
        section?.remove();
        return { section };
      };
      cancelStep = whenIdle(step);
      return { take, release };
    }
    function deferRows(run) {
      const { itemId, signal, page, anchor } = run;
      const marker = document.createElement("div");
      marker.className = PENDING_ROWS_CLASS;
      marker.dataset.itemId = itemId;
      marker.setAttribute("aria-hidden", "true");
      let done = false;
      let left = false;
      let nameObserver = null;
      let nameTimer;
      let cancelPaint = null;
      let prebuilt = null;
      const movedOn = () => !left && (!page.isConnected || page.classList.contains("hide")) && detailsItemIdFromHash() === itemId && !!findDetailPage();
      const waiting = { itemId, retarget: () => {
        if (movedOn()) buildNow();
      } };
      const detach = () => {
        signal.removeEventListener("abort", onAbort);
        if (waitingRows === waiting) waitingRows = null;
      };
      const dispose = () => {
        done = true;
        nameObserver?.disconnect();
        clearTimeout(nameTimer);
        cancelPaint?.();
        window.removeEventListener("beforeprint", buildNow);
        detach();
      };
      const drop = () => {
        dispose();
        marker.remove();
        prebuilt?.release();
      };
      function onAbort() {
        if (page.isConnected && run.sameAccount() && !shownForOther(page, itemId)) {
          left = true;
          leftMarkers.add(marker);
          detach();
          return;
        }
        drop();
      }
      function buildNow() {
        if (done) return;
        dispose();
        try {
          if (left) commitLeftRows(run, marker);
          else commitRows(run, marker);
        } catch (error) {
          releaseClaim(run);
          console.error(`${logPrefix} Error rendering similar and recommended sections:`, error);
        } finally {
          marker.remove();
          prebuilt?.release();
        }
      }
      try {
        removeMarkers(page, page, itemId);
        anchor.after(marker);
        signal.addEventListener("abort", onAbort, { once: true });
        window.addEventListener("beforeprint", buildNow);
        const observer = new MutationObserver(() => {
          if (!jellyfinRendered(page) && !movedOn()) return;
          observer.disconnect();
          cancelPaint = afterPaint(buildNow);
        });
        nameObserver = observer;
        const nameContainer = page.querySelector(".nameContainer");
        if (!nameContainer) throw new Error("Name container gone");
        observer.observe(nameContainer, { childList: true, subtree: true });
        observer.observe(page, { attributes: true, attributeFilter: ["class"] });
        nameTimer = window.setTimeout(buildNow, NAME_WAIT_MS);
        waitingRows = waiting;
      } catch {
        drop();
        let placed = false;
        try {
          placed = commitRows(run, null);
        } finally {
          if (!placed) releaseClaim(run);
        }
        return placed;
      }
      try {
        prebuilt = prebuildRows(run);
      } catch {
      }
      run.prebuilt = prebuilt;
      return true;
    }
    function placeRows(run, renew = false) {
      if (renew && run.page && !run.page.classList.contains("hide") && run.sameAccount() && run.detailPageContent.querySelector(SECTION)) {
        renewRows(run);
        processedItems2.add(run.itemId);
        return true;
      }
      if (canDeferRows(run)) {
        processedItems2.add(run.itemId);
        return deferRows(run);
      }
      const placed = commitRows(run, null);
      if (placed) processedItems2.add(run.itemId);
      return placed;
    }
    return {
      placeRows,
      noteViewItem,
      shownForOther,
      /** Builds still waiting come to nothing: a build whose marker is gone inserts no rows (commitLeftRows). */
      dropWaiting() {
        document.querySelectorAll(`.${PENDING_ROWS_CLASS}`).forEach((marker) => {
          marker.remove();
        });
      },
      /** Takes the rows off every details page, or only off those kept in the background. */
      removeRows({ hidden = false } = {}) {
        document.querySelectorAll(`${hidden ? ".libraryPage.hide " : ""}${SECTION}`).forEach(takeAway);
      },
      /** The rows' titles in the language of now; their cards see to themselves. */
      retitle() {
        for (const section of document.querySelectorAll(SECTION)) {
          const title = section.querySelector("h2"), name = contents.get(section)?.name;
          if (title && name) title.textContent = titleOf(name);
        }
      },
      /** Rows still waiting on a view Jellyfin has left go to the shown one now. */
      retargetWaiting(itemId) {
        if (waitingRows?.itemId === itemId) waitingRows.retarget();
      },
      newRun(itemId, signal, found) {
        const { detailPageContent, moreLikeThisSection } = found.page;
        return {
          itemId,
          signal,
          sameAccount: found.sameAccount,
          page: moreLikeThisSection.closest(".libraryPage"),
          detailPageContent,
          anchor: moreLikeThisSection,
          recommended: found.recommended,
          similar: found.similar,
          late: found.late
        };
      }
    };
  }

  // client/src/features/shared/last-shown.ts
  function isAway(error) {
    const status = errorStatus(error);
    return status === null || status === 408 || status === 429 || status >= 500;
  }
  var ASK_AGAIN = [5e3, 3e4, 12e4];

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE2, feature) {
    let started = false;
    return JE2.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/src/features/seerr/details/details-page/item-details-entry.ts
  var JE = bridge();
  var t = translator(JE);
  var logPrefix2 = `${SEERR_LOG} Seerr Item Details:`;
  var requestMoreLogPrefix = `${SEERR_LOG} Series Request More:`;
  var REQUEST_MORE_BTN_CLASS = "je-series-request-more-btn";
  var REQUEST_MORE_HEADING_CLASS = "je-series-request-more-heading";
  var REQUEST_MORE_STYLE = "je-series-request-more-styles";
  var running = false;
  var processedItems = /* @__PURE__ */ new Set();
  var processedRequestMoreItems = /* @__PURE__ */ new Set();
  var requestMoreInFlight = /* @__PURE__ */ new Map();
  var requestMoreShow = null;
  var currentAbortController = null;
  var requestMoreAbortController = null;
  var loadingItemId = null;
  var rowsAgain = createAsker((itemId) => {
    processedItems.delete(itemId);
    void renderSimilarAndRecommended(itemId, true);
  });
  var requestMoreAgain = createAsker((itemId) => {
    void renderSeriesRequestMoreButton(itemId);
  });
  var known = null;
  var rows = createDetailRows(JE, processedItems, scheduleSimilarAndRecommended);
  function abortError() {
    return new DOMException("Aborted", "AbortError");
  }
  function isAbort(error) {
    return record(error)?.name === "AbortError" || error instanceof DOMException && error.name === "AbortError";
  }
  async function getParentSeries(item, userId) {
    const seriesId = idText(item.SeriesId) ?? (item.Type === "Season" ? idText(item.ParentId) : null);
    if (!seriesId) return null;
    try {
      const client = apiClient();
      const series = record(JE.helpers?.getItemCached ? await JE.helpers.getItemCached(seriesId, { userId }) : await client.getItem(userId, seriesId));
      return series?.Type === "Series" ? series : null;
    } catch (error) {
      if (isAway(error)) throw error;
      console.debug(`${logPrefix2} Could not load series ${seriesId} for ${str(item.Name) ?? ""}:`, error);
      return null;
    }
  }
  async function getTmdbIdFromItem(itemId, signal, { viaSeries = false } = {}) {
    const none = { tmdbId: null, type: null };
    try {
      if (signal.aborted) throw abortError();
      const client = apiClient();
      const userId = client.getCurrentUserId() ?? "";
      const item = record(JE.helpers?.getItemCached ? await JE.helpers.getItemCached(itemId, { userId }) : await client.getItem(userId, itemId));
      if (signal.aborted) throw abortError();
      if (!item) {
        console.warn(`${logPrefix2} Item not found:`, itemId);
        return none;
      }
      let source = item;
      if (viaSeries && (item.Type === "Season" || item.Type === "Episode")) {
        source = await getParentSeries(item, userId);
        if (signal.aborted) throw abortError();
        if (!source) return none;
      }
      if (source.Type !== "Movie" && source.Type !== "Series") return none;
      const tmdbId = idText(record(source.ProviderIds)?.Tmdb);
      if (!tmdbId) {
        console.warn(`${logPrefix2} No TMDB ID found for item:`, str(source.Name));
        return none;
      }
      return { tmdbId: parseInt(tmdbId, 10), type: source.Type === "Movie" ? "movie" : "tv" };
    } catch (error) {
      if (isAbort(error)) throw error;
      console.error(`${logPrefix2} Error getting TMDB ID:`, error);
      return { ...none, unanswered: isAway(error) };
    }
  }
  function waitForDetailPageReady(signal) {
    return new Promise((resolve) => {
      if (signal.aborted) {
        resolve(null);
        return;
      }
      const immediate = findDetailPage();
      if (immediate) {
        resolve(immediate);
        return;
      }
      let subscription = null;
      let timer;
      const cleanup2 = () => {
        subscription?.unsubscribe();
        subscription = null;
        clearTimeout(timer);
      };
      signal.addEventListener("abort", () => {
        cleanup2();
        resolve(null);
      }, { once: true });
      subscription = JE.helpers?.onBodyMutation?.("jellyseerr-item-details-page-detect", () => {
        const found = findDetailPage();
        if (found) {
          cleanup2();
          resolve(found);
        }
      });
      timer = window.setTimeout(() => {
        cleanup2();
        resolve(findDetailPage());
      }, 3e3);
    });
  }
  function scheduleSimilarAndRecommended(itemId) {
    requestAnimationFrame(() => {
      if (running && detailsItemIdFromHash() === itemId) void renderSimilarAndRecommended(itemId);
    });
  }
  function createAsker(ask) {
    let times = 0, timer;
    return {
      /** Whether this visit has asked again already. */
      asked: () => times > 0,
      later(itemId) {
        const wait = ASK_AGAIN[times];
        if (wait === void 0) return;
        clearTimeout(timer);
        timer = window.setTimeout(() => {
          if (!running || detailsItemIdFromHash() !== itemId) return;
          times++;
          ask(itemId);
        }, wait);
      },
      stop() {
        clearTimeout(timer);
        times = 0;
      }
    };
  }
  async function renderSimilarAndRecommended(itemId, renew = false) {
    if (processedItems.has(itemId)) {
      rows.retargetWaiting(itemId);
      return;
    }
    if (loadingItemId === itemId) return;
    currentAbortController?.abort();
    const controller = new AbortController();
    currentAbortController = controller;
    loadingItemId = itemId;
    const { signal } = controller;
    const sameAccount = identityLease(JE);
    const metrics = JE.requestManager;
    if (metrics?.metrics?.enabled) metrics.startMeasurement?.("similar-recommended");
    let placed = false;
    let toGo = renew && !rowsAgain.asked();
    try {
      const showSimilar = JE.pluginConfig?.JellyseerrShowSimilar === true;
      const showRecommended = JE.pluginConfig?.JellyseerrShowRecommended === true;
      if (!showSimilar && !showRecommended) {
        console.debug(`${logPrefix2} Both similar and recommended sections are disabled in settings`);
        return;
      }
      const api = JE.jellyseerrAPI;
      if (!api) return;
      const status = record(await api.checkUserStatus({ again: rowsAgain.asked() }));
      if (signal.aborted) return;
      if (!status?.active || status.userFound === false) {
        console.debug(`${logPrefix2} Jellyseerr is not active, or has no such account, skipping`);
        if (status?.reason === "unreachable") rowsAgain.later(itemId);
        else toGo = renew;
        return;
      }
      const former = known?.itemId === itemId && known.sameAccount() ? known : null;
      const { tmdbId, type, unanswered } = former ? { ...former, unanswered: false } : await getTmdbIdFromItem(itemId, signal, { viaSeries: true });
      if (signal.aborted) return;
      if (!tmdbId || !type) {
        console.debug(`${logPrefix2} No valid TMDB ID found for item, skipping`);
        if (unanswered) rowsAgain.later(itemId);
        return;
      }
      const about = known = former ?? { itemId, sameAccount, tmdbId, type };
      console.debug(`${logPrefix2} Fetching similar and recommended content for TMDB ID ${tmdbId} (${type})`);
      const options = { signal, throwOnError: true };
      let missing = false;
      const list2 = async (name, wanted, films, shows) => {
        if (!wanted) return null;
        try {
          return about[name] ?? (about[name] = await (type === "movie" ? films : shows)(tmdbId, options));
        } catch (error) {
          if (isAbort(error)) throw error;
          console.warn(`${logPrefix2} Similar or recommended titles could not be read:`, error);
          missing || (missing = isAway(error));
          return null;
        }
      };
      const [similarData, recommendedData, pageReady] = await Promise.all([
        list2("similar", showSimilar, api.fetchSimilarMovies, api.fetchSimilarTvShows),
        list2("recommended", showRecommended, api.fetchRecommendedMovies, api.fetchRecommendedTvShows),
        waitForDetailPageReady(signal)
      ]);
      if (signal.aborted) return;
      if (missing) rowsAgain.later(itemId);
      const similarResults = records(record(similarData)?.results);
      const recommendedResults = records(record(recommendedData)?.results);
      if (similarResults.length === 0 && recommendedResults.length === 0) {
        console.debug(`${logPrefix2} No similar or recommended content to display`);
        return;
      }
      if (!pageReady) {
        console.warn(`${logPrefix2} Page not ready for insertion`);
        return;
      }
      const excludeLibrary = JE.pluginConfig?.JellyseerrExcludeLibraryItems === true;
      const excludeBlocklisted = JE.pluginConfig?.JellyseerrExcludeBlocklistedItems === true;
      const blocked = JE.seerrStatus?.MEDIA.BLOCKED;
      const keep = (item) => {
        const info = record(record(item)?.mediaInfo);
        if (excludeLibrary && filled(info?.jellyfinMediaId)) return false;
        return !(excludeBlocklisted && blocked !== void 0 && info?.status === blocked);
      };
      const similar = similarResults.filter(keep);
      const recommended = recommendedResults.filter(keep);
      if (similar.length === 0 && recommended.length === 0) {
        console.debug(`${logPrefix2} No content to display after filtering library items`);
        return;
      }
      if (signal.aborted) return;
      placed = rows.placeRows(rows.newRun(itemId, signal, { page: pageReady, recommended, similar, sameAccount, late: rowsAgain.asked() }), renew);
      if (placed && metrics?.metrics?.enabled) metrics.endMeasurement?.("similar-recommended");
    } catch (error) {
      if (isAbort(error)) {
        console.debug(`${logPrefix2} Request aborted for item ${itemId}`);
        return;
      }
      console.error(`${logPrefix2} Error rendering similar and recommended sections:`, error);
    } finally {
      if (currentAbortController === controller) loadingItemId = null;
      if (toGo && !placed && !signal.aborted) rows.removeRows();
    }
  }
  function pollUntil(predicate, signal, intervalMs, timeoutMs) {
    return new Promise((resolve) => {
      if (signal.aborted) {
        resolve(null);
        return;
      }
      const immediate = predicate();
      if (immediate) {
        resolve(immediate);
        return;
      }
      const deadline = Date.now() + timeoutMs;
      let timer;
      const finish = (value) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      };
      const onAbort = () => finish(null);
      signal.addEventListener("abort", onAbort, { once: true });
      const tick = () => {
        if (signal.aborted) {
          finish(null);
          return;
        }
        const result = predicate();
        if (result) {
          finish(result);
          return;
        }
        if (Date.now() >= deadline) {
          finish(null);
          return;
        }
        timer = window.setTimeout(tick, intervalMs);
      };
      timer = window.setTimeout(tick, intervalMs);
    });
  }
  function waitForSeasonsHeading(itemId, signal) {
    return pollUntil(() => {
      const activePage = document.querySelector(".libraryPage:not(.hide)");
      if (!activePage || rows.shownForOther(activePage, itemId)) return null;
      const collapsible = activePage.querySelector("#listChildrenCollapsible");
      if (!collapsible || collapsible.classList.contains("hide")) return null;
      const heading = collapsible.querySelector("h2.sectionTitle.sectionTitle-cards");
      if (!heading || heading.classList.contains("hide")) return null;
      return heading.querySelector("span")?.textContent?.trim() ? heading : null;
    }, signal, 100, 5e3);
  }
  function waitForChecker(signal) {
    return pollUntil(() => {
      const check = JE.jellyseerrMoreInfo?.checkForUnrequestedSeasons;
      return typeof check === "function" ? check : null;
    }, signal, 50, 3e3);
  }
  function buildSeriesRequestMoreButton(itemId, tvDetails, stale) {
    const label = t("jellyseerr_btn_request_more", "Request More");
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.series = itemId;
    button.className = `jellyseerr-request-button jellyseerr-button-request ${REQUEST_MORE_BTN_CLASS}`;
    button.title = label;
    button.style.display = "inline-flex";
    button.style.alignItems = "center";
    button.style.verticalAlign = "middle";
    button.style.fontSize = "0.85rem";
    button.style.padding = "0.4em 0.9em";
    button.style.marginLeft = "1em";
    const icon = document.createElement("span");
    icon.className = "material-icons";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "download";
    icon.style.marginRight = "0.4em";
    icon.style.fontSize = "1.1em";
    const text2 = document.createElement("span");
    text2.textContent = label;
    button.appendChild(icon);
    button.appendChild(text2);
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (stale()) return;
      JE.jellyseerrUI?.showSeasonSelectionModal?.(tmdbIdOf(tvDetails), "tv", filled(tvDetails.name) ?? anyTitle(tvDetails), tvDetails);
    });
    return button;
  }
  function removeRequestMoreButtons(itemId) {
    document.querySelectorAll(`.${REQUEST_MORE_BTN_CLASS}`).forEach((button) => {
      if (itemId !== void 0 && button.dataset.series !== itemId) return;
      const heading = button.parentElement, held = button === document.activeElement;
      heading?.classList.remove(REQUEST_MORE_HEADING_CLASS);
      button.remove();
      button.focus = (options) => heading?.parentElement?.querySelector(".itemsContainer button, .itemsContainer a[href]")?.focus(options);
      if (!held) return;
      pressOnce();
      button.focus({ preventScroll: true });
    });
  }
  async function runSeriesRequestMoreCheck(itemId, renew = false) {
    requestMoreAbortController?.abort();
    const controller = new AbortController();
    requestMoreAbortController = controller;
    const { signal } = controller;
    const sameAccount = identityLease(JE);
    const stale = () => signal.aborted || !sameAccount();
    let placed = false;
    try {
      if (!JE.pluginConfig?.JellyseerrEnabled || JE.pluginConfig.JellyseerrShowRequestMoreOnSeries === false) return;
      const api = JE.jellyseerrAPI;
      if (!api) return;
      const status = record(await api.checkUserStatus({ again: requestMoreAgain.asked() }));
      if (stale()) return;
      if (!status?.active) {
        if (status?.reason === "unreachable") requestMoreAgain.later(itemId);
        return;
      }
      if (api.mayRequest?.("tv") === false) return;
      const { tmdbId, type, unanswered } = await getTmdbIdFromItem(itemId, signal);
      if (stale()) return;
      if (unanswered) requestMoreAgain.later(itemId);
      if (!tmdbId || type !== "tv") return;
      requestMoreShow = { itemId, tmdbId: String(tmdbId) };
      let tvDetails = await api.fetchTvShowDetails(tmdbId, { skipCache: false, throwOnError: true });
      if (stale() || !isRecord(tvDetails)) return;
      const checker = await waitForChecker(signal);
      if (stale()) return;
      if (!checker) {
        console.warn(`${requestMoreLogPrefix} checkForUnrequestedSeasons unavailable after 3s, skipping`);
        return;
      }
      const hasUnrequested = await checker(tvDetails, signal, {
        throwOnError: true,
        // The browser keeps the details for half an hour; the window behind the button does not go by those either.
        anew: async () => tvDetails = await api.fetchTvShowDetails(tmdbId, { skipCache: true, throwOnError: true })
      });
      if (stale() || !isRecord(tvDetails)) return;
      const name = filled(tvDetails.name) ?? anyTitle(tvDetails);
      if (!hasUnrequested) {
        processedRequestMoreItems.add(itemId);
        removeRequestMoreButtons(itemId);
        console.debug(`${requestMoreLogPrefix} No unrequested seasons for "${name}"`);
        return;
      }
      const heading = await waitForSeasonsHeading(itemId, signal);
      if (stale()) return;
      if (!heading) {
        console.debug(`${requestMoreLogPrefix} Seasons heading not found, skipping`);
        requestMoreAgain.later(itemId);
        return;
      }
      processedRequestMoreItems.add(itemId);
      placed = true;
      const former = heading.querySelector(`.${REQUEST_MORE_BTN_CLASS}`);
      if (former && !renew) return;
      const button = buildSeriesRequestMoreButton(itemId, tvDetails, () => !sameAccount());
      if (former) {
        const focused = document.activeElement === former;
        former.replaceWith(button);
        if (focused) button.focus();
        return;
      }
      heading.classList.add(REQUEST_MORE_HEADING_CLASS);
      heading.appendChild(button);
      console.debug(`${requestMoreLogPrefix} Added Request More button for "${name}"`);
    } catch (error) {
      if (isAbort(error)) {
        console.debug(`${requestMoreLogPrefix} Aborted for item ${itemId}`);
        return;
      }
      console.error(`${requestMoreLogPrefix} Error rendering button:`, error);
      if (!stale() && isAway(error)) requestMoreAgain.later(itemId);
    } finally {
      if (renew && !placed && !stale()) removeRequestMoreButtons();
    }
  }
  function renderSeriesRequestMoreButton(itemId, renew = false) {
    if (processedRequestMoreItems.has(itemId)) return Promise.resolve();
    const inFlight = requestMoreInFlight.get(itemId);
    if (inFlight) return inFlight;
    const run = runSeriesRequestMoreCheck(itemId, renew).finally(() => {
      if (requestMoreInFlight.get(itemId) === run) requestMoreInFlight.delete(itemId);
    });
    requestMoreInFlight.set(itemId, run);
    return run;
  }
  function followRequest(event) {
    const detail = detailOf(event), itemId = detailsItemIdFromHash();
    if (!detail || detail.mediaType !== "tv" || detail.is4k || (detail.step ?? "unsure") !== "unsure") return;
    if (!itemId || requestMoreShow?.itemId !== itemId || requestMoreShow.tmdbId !== detail.tmdbId) return;
    stopRequestMore();
    void renderSeriesRequestMoreButton(itemId);
  }
  function handleItemDetailsPage() {
    const itemId = detailsItemIdFromHash();
    if (!itemId) return;
    requestAnimationFrame(() => {
      if (!running || detailsItemIdFromHash() !== itemId) return;
      void renderSimilarAndRecommended(itemId);
      void renderSeriesRequestMoreButton(itemId);
    });
  }
  function stopRows() {
    currentAbortController?.abort();
    currentAbortController = null;
    loadingItemId = null;
    rowsAgain.stop();
    known = null;
    processedItems.clear();
  }
  function stopRequestMore() {
    requestMoreAgain.stop();
    requestMoreAbortController?.abort();
    requestMoreAbortController = null;
    processedRequestMoreItems.clear();
    requestMoreInFlight.clear();
  }
  function cleanup() {
    stopRows();
    stopRequestMore();
  }
  function removeAll() {
    rows.dropWaiting();
    cleanup();
    rows.removeRows();
    removeRequestMoreButtons();
  }
  function injectRequestMoreStyles() {
    if (document.getElementById(REQUEST_MORE_STYLE)) return;
    const style = document.createElement("style");
    style.id = REQUEST_MORE_STYLE;
    style.textContent = `
            h2.sectionTitle.sectionTitle-cards.${REQUEST_MORE_HEADING_CLASS} {
                display: flex;
                align-items: center;
                flex-wrap: wrap;
            }
        `;
    document.head.appendChild(style);
  }
  var ROW_SETTINGS = ["JellyseerrShowSimilar", "JellyseerrShowRecommended", "JellyseerrExcludeLibraryItems", "JellyseerrExcludeBlocklistedItems"];
  function refresh(change) {
    const itemId = detailsItemIdFromHash();
    if (change.answers || ROW_SETTINGS.some((name) => change.config.has(name))) {
      rows.dropWaiting();
      stopRows();
      rows.removeRows({ hidden: true });
      if (itemId) void renderSimilarAndRecommended(itemId, true);
    } else if (change.words) {
      rows.retitle();
    }
    if (change.answers || change.words || change.config.has("JellyseerrShowRequestMoreOnSeries")) {
      stopRequestMore();
      if (itemId) void renderSeriesRequestMoreButton(itemId, true);
    }
  }
  var lifecycle = JE.core?.lifecycle?.register("jellyseerr-item-details");
  lifecycle?.onTeardown(cleanup);
  JE.session?.onUserChange?.("jellyseerr-item-details", removeAll);
  function start(undo) {
    console.debug(`${logPrefix2} Initializing Recommendations and Similar sections`);
    const navigation = JE.core?.navigation;
    if (!lifecycle || !navigation) return;
    running = true;
    undo(() => {
      running = false;
      removeAll();
      document.getElementById(REQUEST_MORE_STYLE)?.remove();
    });
    injectRequestMoreStyles();
    for (const type of ["jellyseerr-tv-requested", MEDIA_ASKED]) {
      document.addEventListener(type, followRequest);
      undo(() => document.removeEventListener(type, followRequest));
    }
    undo(lifecycle.teardownOn("navigate"));
    undo(navigation.onNavigate(() => handleItemDetailsPage()));
    handleItemDetailsPage();
    undo(navigation.onViewPage((_view, _element, _hash, _item, rawEvent) => {
      rows.noteViewItem(rawEvent);
      handleItemDetailsPage();
    }));
    return refresh;
  }
  var initialize = liveFeature(JE, {
    name: "seerr-details-rows",
    answers: true,
    words: true,
    config: ["JellyseerrEnabled", "JellyseerrShowSimilar", "JellyseerrShowRecommended", "JellyseerrExcludeLibraryItems", "JellyseerrExcludeBlocklistedItems", "JellyseerrShowRequestMoreOnSeries"],
    enabled: () => !!JE.pluginConfig?.JellyseerrEnabled,
    start
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, { once: true });
  else initialize();
})();
})();
//# sourceMappingURL=item-details.js.map
