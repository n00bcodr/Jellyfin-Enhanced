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

  // client/src/features/seerr/host-discovery.ts
  function discoveryHost() {
    const host = window;
    const JE = host.JellyfinEnhanced ?? (host.JellyfinEnhanced = {});
    return { JE, api: () => host.ApiClient };
  }
  var discoveryContexts = /* @__PURE__ */ new WeakMap();
  function discoveryContext(JE) {
    let ctx = discoveryContexts.get(JE);
    if (!ctx) {
      ctx = featureContext("seerr", JE, {
        internalSlots: ["recommendationsPage"],
        internalsObject: () => JE.internals ?? (JE.internals = {})
      });
      discoveryContexts.set(JE, ctx);
    }
    return ctx;
  }
  function filterOf(JE) {
    if (!JE.discoveryFilter) throw new Error("Discovery filter utilities are not loaded");
    return JE.discoveryFilter;
  }
  function translate(JE, key, params) {
    return JE.t?.(key, params) ?? key;
  }
  function bindToSession(JE, controller) {
    const lease = JE.session?.createLease?.();
    if (!lease) return;
    if (lease.signal.aborted) {
      controller.abort();
      return;
    }
    lease.signal.addEventListener("abort", () => controller.abort(), { once: true, signal: controller.signal });
  }

  // client/src/features/seerr/discovery/domain.ts
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function isAbortError(error) {
    return isRecord(error) && error.name === "AbortError";
  }

  // client/src/features/seerr/recommendations/stage.ts
  var LOG_PREFIX = "🪼 Jellyfin Enhanced: Recommendations:";
  var PAGE_ID = "je-recommendations-page";
  var FILTER_MODULE = "recommendations";
  function nameTvList(list) {
    list.classList.toggle("itemsContainer-tv", document.documentElement.classList.contains("layout-tv"));
  }
  function recommendationsHost() {
    const { JE } = discoveryHost();
    const own = discoveryContext(JE).own;
    return { JE, P: own.recommendationsPage ?? (own.recommendationsPage = {}) };
  }
  function part(P, key) {
    const value = P[key];
    if (value === void 0 || value === null) throw new Error(`Recommendations module "${key}" is not loaded`);
    return value;
  }

  // client/src/features/shared/dom.ts
  function createCustomElement(tag, is) {
    const create = document.createElement;
    const element2 = create.call(document, tag, is);
    if (element2.getAttribute("is") !== is) element2.setAttribute("is", is);
    return element2;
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
  var isMoved = (row) => row.scrollLeft !== 0 || !!row.getScrollPosition?.();
  function hasArrows(row) {
    const pair = row.previousElementSibling;
    return !!pair?.classList.contains("emby-scrollbuttons") && pair.getClientRects().length > 0;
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
  function measureAgain(inside) {
    const row = inside?.closest(".emby-scroller");
    if (row?.getScrollEventName?.() !== "scrollanimate" || document.documentElement.classList.contains("layout-tv")) return;
    if (row.clientWidth > 0) row.scroller?.reload();
  }

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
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

  // client/src/features/shared/last-shown.ts
  function isAway(error) {
    const status = errorStatus(error);
    return status === null || status === 408 || status === 429 || status >= 500;
  }
  function outlasts(kept, error, at) {
    return at > 0 && isAway(error) && !(kept && at < kept.since);
  }
  var LINE = 'class="je-not-updated" role="status" style="margin: 0 0 1em; opacity: 0.8;"';
  var notUpdatedHtml = (text, again = "") => text === null ? `<p ${LINE} hidden></p>` : `<p ${LINE}>${escapeHtml(text)} ${again}</p>`;
  function notUpdatedLine(again) {
    const holder = document.createElement("div");
    holder.innerHTML = notUpdatedHtml(null);
    const line = holder.firstElementChild, sentence = document.createElement("span");
    line.append(sentence);
    if (again) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "emby-button raised";
      button.textContent = again.label;
      button.addEventListener("click", again.press);
      line.append(" ", button);
    }
    return { line, say(text) {
      if (sentence.textContent !== (text ?? "")) sentence.textContent = text ?? "";
      line.hidden = text === null;
    } };
  }

  // client/src/features/shared/page-chrome.ts
  var CSS_ID = "je-page-chrome-css";
  var CSS = `
.je-page-topbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; margin: 0 0 20px; }
.je-page-title { display: flex; align-items: center; gap: 10px; min-width: 0; min-height: 48px; margin: 0; font-size: 32px; font-weight: 700; line-height: 1.25; letter-spacing: normal; }
.je-page-title .material-icons.je-page-icon { font-size: 36px; opacity: 0.85; flex: none; }
.je-page-title img.je-page-icon { height: 40px; width: auto; flex: none; filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.4)); }
.je-page-name { min-width: 0; overflow-wrap: anywhere; }
.je-page-count { font-size: 17px; font-weight: 400; opacity: 0.6; }
.je-page-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; margin-inline-start: auto; }
.je-page-refresh { background: none; border: 0; cursor: pointer; color: inherit; opacity: 0.75; padding: 8px; border-radius: 50%; display: flex; align-items: center; justify-content: center; }
.je-page-refresh:hover:not([aria-disabled="true"]), .je-page-refresh:focus-visible { opacity: 1; background: color-mix(in srgb, currentColor 10%, transparent); }
.je-page-refresh[aria-disabled="true"] { cursor: default; }
.je-page-refresh .material-icons { font-size: 22px; }
.je-page-refresh.je-page-refresh-spin .material-icons { animation: je-page-spin 0.8s linear infinite; }
@keyframes je-page-spin { to { transform: rotate(360deg); } }
.je-page-state { text-align: center; padding: 32px 16px; font-size: 15px; opacity: 0.7; }
.je-page-state button { margin-top: 12px; background: none; color: inherit; border: 1px solid color-mix(in srgb, currentColor 30%, transparent); border-radius: 6px; padding: 6px 16px; cursor: pointer; font: inherit; }
.je-page-state button:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
@media (max-width: 600px) { .je-page-topbar { margin-bottom: 14px; } .je-page-title { font-size: 26px; min-height: 40px; } .je-page-title .material-icons.je-page-icon { font-size: 30px; } .je-page-title img.je-page-icon { height: 32px; } }
@media (prefers-reduced-motion: reduce) { .je-page-refresh.je-page-refresh-spin .material-icons { animation: none; } }
`;
  function ensurePageChromeCss() {
    if (document.getElementById(CSS_ID)) return;
    const style = document.createElement("style");
    style.id = CSS_ID;
    style.textContent = CSS;
    document.head.appendChild(style);
  }
  function titleHtml({ title, icon, image, count }) {
    ensurePageChromeCss();
    const picture = image ? `<img class="je-page-icon" alt="" src="${escapeHtml(image)}">` : icon ? `<span class="material-icons je-page-icon" aria-hidden="true">${escapeHtml(icon)}</span>` : "";
    const counted = count === void 0 ? "" : `<span class="je-page-count">${escapeHtml(count)}</span>`;
    return `<h1 class="je-page-title">${picture}<span class="je-page-name">${escapeHtml(title)}</span>${counted}</h1>`;
  }
  function elementOf(markup) {
    const template = document.createElement("template");
    template.innerHTML = markup;
    return template.content.firstElementChild;
  }
  var pageTitle = (title) => elementOf(titleHtml(title));

  // client/src/core/tmdb-image.ts
  var isSafeTmdbImagePath = (path) => typeof path === "string" && /^\/[\w.-]+\.(?:jpe?g|png|webp|avif|svg)$/i.test(path);
  function tmdbImage(size, path) {
    const file = isSafeTmdbImagePath(path) ? path : "";
    return file && `https://image.tmdb.org/t/p/${size}${file}`;
  }

  // client/src/features/seerr/recommendations/recommendations-render.ts
  var GENRE_COLORS = /* @__PURE__ */ new Map([
    ["Action", "#b91c1ccc"],
    ["Action & Adventure", "#b91c1ccc"],
    ["Adventure", "#7c3aedcc"],
    ["Animation", "#0891b2cc"],
    ["Comedy", "#d97706cc"],
    ["Crime", "#1d4ed8cc"],
    ["Documentary", "#059669cc"],
    ["Drama", "#db2777cc"],
    ["Family", "#65a30dcc"],
    ["Fantasy", "#9333eacc"],
    ["History", "#78716ccc"],
    ["Horror", "#27272acc"],
    ["Kids", "#f59e0bcc"],
    ["Music", "#e11d48cc"],
    ["Mystery", "#4c1d95cc"],
    ["News", "#334155cc"],
    ["Reality", "#c026d3cc"],
    ["Romance", "#ec4899cc"],
    ["Sci-Fi & Fantasy", "#2563ebcc"],
    ["Science Fiction", "#2563ebcc"],
    ["Soap", "#db2777cc"],
    ["Talk", "#0d9488cc"],
    ["Thriller", "#7f1d1dcc"],
    ["TV Movie", "#6b7280cc"],
    ["War", "#57534ecc"],
    ["War & Politics", "#57534ecc"],
    ["Western", "#b45309cc"]
  ]);
  var GENRE_COLOR_FALLBACK = "#4338ca";
  var FOCUSABLE = 'a, button:not([tabindex="-1"])';
  function element(tag, className, parent) {
    const node = document.createElement(tag);
    node.className = className;
    parent?.appendChild(node);
    return node;
  }
  function trackStickyBar(JE, bar) {
    let observedHeader = null;
    let resizeObserver = null;
    let frame = 0;
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    function stop() {
      document.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      resizeObserver?.disconnect();
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    }
    function measure() {
      frame = 0;
      if (!bar.isConnected || !bar.parentElement) {
        stop();
        return;
      }
      const header = JE.helpers?.getHeaderElement?.() ?? null;
      if (header !== observedHeader && typeof ResizeObserver !== "undefined") {
        resizeObserver?.disconnect();
        observedHeader = header;
        if (header) {
          resizeObserver = new ResizeObserver(schedule);
          resizeObserver.observe(header);
        }
      }
      const headerBottom = JE.helpers?.getHeaderBottom?.() ?? 0;
      bar.style.setProperty("--je-sticky-top", headerBottom ? `${headerBottom}px` : "");
      const padding = getComputedStyle(bar.parentElement);
      bar.style.setProperty("--je-bleed-l", padding.paddingLeft);
      bar.style.setProperty("--je-bleed-r", padding.paddingRight);
      const stickyTop = parseFloat(getComputedStyle(bar).top) || 0;
      if (!bar.closest(".hide")) bar.classList.toggle("je-stuck", bar.getBoundingClientRect().top <= stickyTop + 1);
    }
    document.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule);
    measure();
    return stop;
  }
  var measuring = /* @__PURE__ */ new Set();
  var measureFrame = 0;
  function measureSoon(measure) {
    measuring.add(measure);
    measureFrame || (measureFrame = requestAnimationFrame(() => {
      measureFrame = 0;
      const changes = [...measuring].map((row) => row());
      measuring.clear();
      for (const change of changes) change();
    }));
  }
  function enableRowScroll(section, scroller, owner) {
    const makeButton = (direction) => {
      const button = element("button", `je-scroll-btn ${direction}`, section);
      button.type = "button";
      button.tabIndex = -1;
      button.setAttribute("aria-hidden", "true");
      const icon = element("span", "je-msym-rounded", button);
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = `chevron_${direction}`;
      button.addEventListener("click", () => {
        scroller.scrollBy({ left: (direction === "left" ? -1 : 1) * scroller.clientWidth * 0.8, behavior: "smooth" });
      });
      return button;
    };
    const left = makeButton("left");
    const right = makeButton("right");
    let recounted = false;
    const measure = () => {
      if (recounted && scroller.clientWidth > 0) {
        recounted = false;
        measureAgain(scroller);
      }
      const rtl = document.documentElement.dir === "rtl", gone = Math.abs(scroller.scrollLeft);
      const back = gone > 4;
      const on = !hasArrows(scroller) && gone < scroller.scrollWidth - scroller.clientWidth - 4;
      const canLeft = rtl ? on : back, canRight = rtl ? back : on;
      const image = [...scroller.querySelectorAll(".cardScalable")].find((box) => box.getClientRects().length > 0)?.getBoundingClientRect();
      const middle = image ? image.top + image.height / 2 - section.getBoundingClientRect().top : null;
      return () => {
        scroller.classList.toggle("je-fade-l", canLeft);
        scroller.classList.toggle("je-fade-r", canRight);
        left.classList.toggle("show", canLeft);
        right.classList.toggle("show", canRight);
        if (middle !== null) left.style.top = right.style.top = `${Math.round(middle - 22)}px`;
      };
    };
    const update = () => measureSoon(measure);
    scroller.addEventListener("scroll", update, { passive: true });
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(update);
      observer.observe(scroller);
      if (scroller.firstElementChild) observer.observe(scroller.firstElementChild);
      owner?.disposers.push(() => observer.disconnect());
    }
    const changes = new MutationObserver((records) => {
      recounted || (recounted = records.some((record) => record.target !== section));
      update();
    });
    for (const box of [section, scroller.firstElementChild]) if (box) changes.observe(box, { childList: true });
    window.addEventListener("je-hidden-content-changed", update);
    owner?.disposers.push(() => {
      changes.disconnect();
      window.removeEventListener("je-hidden-content-changed", update);
    });
    update();
    owner?.disposers.push(() => {
      measuring.delete(measure);
    });
  }
  function createRowShell() {
    const section = element("div", "verticalSection emby-scroller-container je-recommendations-section");
    const scroller = createScroller();
    scroller.className = "padded-top-focusscale padded-bottom-focusscale emby-scroller je-pad-left je-pad-right";
    scroller.dataset.horizontal = "true";
    scroller.dataset.centerfocus = "card";
    const items = createCustomElement("div", "emby-itemscontainer");
    items.className = "focuscontainer-x itemsContainer scrollSlider";
    nameTvList(items);
    scroller.appendChild(items);
    return {
      section,
      scroller,
      items,
      finish(owner) {
        section.appendChild(scroller);
        enableRowScroll(section, scroller, owner);
        return section;
      }
    };
  }
  function preventTileDragClicks(scroller) {
    let press = null;
    let dragged = false;
    const moved = (event, from) => Math.hypot(event.clientX - from.x, event.clientY - from.y) > 8;
    scroller.addEventListener("pointerdown", (event) => {
      press = event.pointerType === "mouse" && event.button === 0 ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
      dragged = false;
    }, true);
    scroller.addEventListener("pointermove", (event) => {
      if (press && event.pointerId === press.id && moved(event, press)) dragged = true;
    }, true);
    scroller.addEventListener("pointercancel", () => {
      press = null;
    }, true);
    scroller.addEventListener("click", (event) => {
      const suppress = event.detail > 0 && press !== null && (dragged || moved(event, press));
      press = null;
      if (!suppress) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }
  function plainHeading(section, title) {
    const heading = element("h2", "sectionTitle sectionTitle-cards focuscontainer-x je-pad-left je-pad-right", section);
    heading.textContent = title;
  }
  function createTile(items, imageClass) {
    const tile = element("div", "card overflowBackdropCard card-hoverable card-withuserdata je-recommendations-tile", items);
    const box = element("div", "cardBox cardBox-bottompadded", tile);
    const scalable = element("div", "cardScalable", box);
    element("div", "cardPadder cardPadder-overflowBackdrop", scalable);
    const image = element("div", `cardImageContainer cardContent ${imageClass}`, scalable);
    image.style.cursor = "pointer";
    element("div", "cardOverlayContainer", scalable).style.pointerEvents = "none";
    return image;
  }
  function createRows(JE, P) {
    const showCategory = (categoryKey) => {
      part(P, "showCategoryPage")(categoryKey).catch((error) => console.error(`${LOG_PREFIX} Failed to open category`, error));
    };
    function makeTileFocusable(image, open) {
      const tile = image.closest(".card");
      if (!tile) return;
      if (JE.core?.ui?.isTvLayout?.()) tile.classList.add("focusable", "show-focus");
      tile.tabIndex = 0;
      tile.setAttribute("role", "link");
      tile.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        open();
      });
    }
    function createMediaRow(title, results, viewAllKey, owner) {
      const shell = createRowShell();
      if (viewAllKey) {
        const link = createCustomElement("a", "emby-linkbutton");
        link.classList.add("more", "button-flat", "button-flat-mini", "sectionTitleTextButton", "emby-button", "je-pad-left", "je-pad-right");
        shell.section.appendChild(link);
        link.href = "#";
        element("h2", "sectionTitle sectionTitle-cards", link).textContent = title;
        const chevron = element("span", "material-icons chevron_right", link);
        chevron.setAttribute("aria-hidden", "true");
        link.addEventListener("click", (event) => {
          event.preventDefault();
          showCategory(viewAllKey);
        });
      } else {
        plainHeading(shell.section, title);
      }
      shell.items.appendChild(filterOf(JE).createCardsFragment(results, { cardClass: "overflowPortraitCard" }));
      return shell.finish(owner);
    }
    function createTileRow(title, items, kind, owner) {
      const shell = createRowShell();
      preventTileDragClicks(shell.scroller);
      plainHeading(shell.section, title);
      for (const item of items) {
        const image = createTile(shell.items, "je-tile-image");
        image.style.backgroundColor = "#fff";
        const open = () => showCategory(`${kind}-${item.id}`);
        image.addEventListener("click", open);
        makeTileFocusable(image, open);
        const fallback = element("span", "je-tile-fallback-text", image);
        fallback.textContent = item.name;
        if (item.logo) {
          const logo = element("img", "je-tile-logo");
          logo.referrerPolicy = "no-referrer";
          logo.src = tmdbImage("w300", item.logo);
          logo.alt = item.name;
          logo.loading = "lazy";
          logo.style.cssText = "width: auto; height: auto; max-width: 90%; max-height: 90%; object-fit: contain;";
          logo.onerror = () => {
            image.replaceChildren(fallback);
          };
          image.replaceChildren(logo);
        }
      }
      return shell.finish(owner);
    }
    function createGenreTileRow(title, genres, mediaType, owner) {
      const shell = createRowShell();
      preventTileDragClicks(shell.scroller);
      plainHeading(shell.section, title);
      const usedBackdrops = /* @__PURE__ */ new Set();
      for (const genre of genres) {
        const backdrop = genre.backdrops.find((path) => !usedBackdrops.has(path)) ?? genre.backdrops[0];
        if (backdrop) usedBackdrops.add(backdrop);
        const image = createTile(shell.items, "je-genre-tile-image");
        image.style.backgroundColor = GENRE_COLOR_FALLBACK;
        image.style.backgroundColor = GENRE_COLORS.get(genre.name) ?? GENRE_COLOR_FALLBACK;
        const open = () => showCategory(`genre-${mediaType}-${genre.id}`);
        image.addEventListener("click", open);
        makeTileFocusable(image, open);
        if (backdrop) {
          const img = element("img", "je-genre-tile-backdrop", image);
          img.referrerPolicy = "no-referrer";
          img.src = tmdbImage("w500", backdrop);
          img.alt = "";
          img.loading = "lazy";
          img.onerror = () => img.remove();
        }
        element("span", "je-genre-tile-title", image).textContent = genre.name;
      }
      return shell.finish(owner);
    }
    return { createMediaRow, createTileRow, createGenreTileRow };
  }
  (function() {
    "use strict";
    const { JE, P } = recommendationsHost();
    const rows = createRows(JE, P);
    const text = (key) => translate(JE, key);
    const trackBar = (bar) => trackStickyBar(JE, bar);
    function beginRender(container) {
      const state = part(P, "state");
      part(P, "disposeRender")(container);
      part(P, "sweepRenders")();
      const controller = new AbortController();
      bindToSession(JE, controller);
      const owner = { container, controller, disposers: [] };
      state.renders.set(container, owner);
      if (container.closest(`#${PAGE_ID}`)) {
        state.currentAbortController?.abort();
        state.currentAbortController = controller;
      }
      return owner;
    }
    function appendHeading(owner) {
      const bar = element("div", "je-recommendations-title je-reco-header je-pad-left je-pad-right", owner.container);
      bar.append(pageTitle({ title: text("recommendations_title"), image: JE.cdn?.selfhst("svg/seerr.svg") ?? "" }));
      const tools = element("div", "je-reco-tools", bar);
      owner.disposers.push(trackBar(bar));
      return { bar, tools };
    }
    function appendRetry(box, signal, retry) {
      const row = element("div", "je-retry-row jellyseerr-section-message je-pad-left je-pad-right", box);
      const button = element("button", "raised emby-button jellyseerr-section-message-action", row);
      button.type = "button";
      button.textContent = text("discovery_retry");
      button.addEventListener("click", retry, { signal });
      return row;
    }
    const cameAs = /* @__PURE__ */ new WeakMap();
    function failedRow(title, signal, load) {
      const section = element("div", "verticalSection je-recommendations-section");
      plainHeading(section, title);
      let asking = false;
      const retry = async () => {
        if (asking) return;
        asking = true;
        section.setAttribute("aria-busy", "true");
        const spinner = element("span", "jellyseerr-button-spinner", row.querySelector("button") ?? row);
        try {
          const loaded = await load();
          if (signal.aborted) return;
          const keyed = section.contains(document.activeElement);
          const next = loaded ?? document.createComment("");
          section.replaceWith(next);
          cameAs.set(section, next);
          if (keyed) loaded?.querySelector('a, button:not([tabindex="-1"]), .focusable')?.focus({ preventScroll: true });
        } catch (error) {
          if (signal.aborted) return;
          console.warn(`${LOG_PREFIX} Failed to load a row again`, error);
          if (JE.t) JE.toast?.(JE.t("discovery_load_failed"), 4e3, { failed: true });
        } finally {
          asking = false;
          spinner.remove();
          section.removeAttribute("aria-busy");
        }
      };
      const row = appendRetry(section, signal, () => {
        void retry();
      });
      row.setAttribute("role", "status");
      const message = element("span", "");
      message.textContent = text("discovery_load_failed");
      row.prepend(message);
      return section;
    }
    function appendEmpty(owner, box, rowResults) {
      const empty = element("div", "je-recommendations-empty je-pad-left je-pad-right", box);
      const failed = rowResults.some((entry) => entry.failed);
      const noAccount = rowResults.some((entry) => entry.noAccount);
      empty.textContent = text(noAccount ? "jellyseerr_icon_no_user_tooltip" : failed ? "discovery_load_failed" : "recommendations_empty");
      if (failed) appendRetry(box, owner.controller.signal, () => {
        void renderInto(owner.container);
      });
    }
    function appendNothingMatches(box, onClear) {
      const note = JE.discoverySection?.buildMessageRow?.({
        message: text("discovery_filters_none"),
        actionLabel: text("discovery_filters_clear"),
        onAction: onClear
      });
      if (!note) return;
      note.classList.add("je-recommendations-empty", "je-reco-filters-none", "je-pad-left", "je-pad-right");
      box.appendChild(note);
    }
    function correctRow(section, results, anyway) {
      const scroller = section.querySelector(".emby-scroller"), items = section.querySelector(".itemsContainer");
      const keyed = section.contains(document.activeElement), inUse = keyed || section.matches(":hover") || !!scroller && isMoved(scroller);
      if (items) filterOf(JE).correctCards(items, results, { cardClass: "overflowPortraitCard", whole: anyway || !inUse });
      if (keyed && !section.contains(document.activeElement)) section.querySelector(FOCUSABLE)?.focus({ preventScroll: true });
      return section;
    }
    function drawRow({ row, results, failed }, signal, owner, onAgain) {
      const title = text(row.titleKey);
      const build = (titles) => titles.length > 0 ? rows.createMediaRow(title, titles, row.key, owner) : null;
      return build(results) ?? (failed ? failedRow(title, signal, async () => {
        const at = Date.now(), titles = await part(P, "fetchRowResults")(row, signal);
        onAgain(titles, at);
        return build(titles);
      }) : null);
    }
    function drawGenres(kind, list, signal, owner, onAgain) {
      const title = text(kind === "movie" ? "recommendations_movie_genres" : "recommendations_tv_genres");
      const build = (genres) => genres.length > 0 ? rows.createGenreTileRow(title, genres, kind, owner) : null;
      return list ? build(list) : failedRow(title, signal, async () => {
        const again = await part(P, "fetchGenreSlider")(kind, true);
        if (!again) throw new Error("The genres could not be read");
        if (signal.aborted) return null;
        P[kind === "movie" ? "MOVIE_GENRES" : "TV_GENRES"] = again;
        onAgain(again);
        return build(again);
      });
    }
    async function fillRows(owner, box, signal, onAsk, onClear, wasConnected) {
      const state = part(P, "state");
      const { container } = owner;
      const superseded = () => signal.aborted || state.renders.get(container) !== owner;
      const gone = () => superseded() || wasConnected && !container.isConnected;
      const filled = { ...owner, disposers: [] };
      signal.addEventListener("abort", () => {
        filled.disposers.splice(0).forEach((stop) => stop());
      }, { once: true });
      JE.jellyseerrUI?.releasePosters?.(box);
      box.replaceChildren();
      if (JE.pluginConfig?.JellyseerrEnabled === false) {
        appendEmpty(owner, box, []);
        return null;
      }
      const loading = element("div", "", box);
      loading.setAttribute("role", "status");
      loading.setAttribute("aria-label", text("recommendations_loading"));
      let titled = false, refused = false;
      const held = [];
      let drawFrame = 0;
      const draw = () => {
        cancelAnimationFrame(drawFrame);
        drawFrame = 0;
        if ((titled || refused) && !gone()) for (const show of held.splice(0)) show();
      };
      const drawSoon = () => {
        if (titled || refused) drawFrame || (drawFrame = requestAnimationFrame(draw));
      };
      const place = (title, tiles = false) => {
        const spot = JE.core?.ui?.createSkeletonRows([title], void 0, tiles) ?? element("div", "");
        spot.className = "je-pad-left je-pad-right";
        spot.removeAttribute("role");
        box.appendChild(spot);
        let there = spot;
        return (build) => {
          held.push(() => {
            there = cameAs.get(there) ?? there;
            let drawn = null;
            try {
              drawn = build(there instanceof HTMLElement && there !== spot ? there : null);
            } catch (error) {
              console.error(`${LOG_PREFIX} Failed to draw a row`, error);
            }
            const next = drawn ?? document.createComment("");
            if (next !== there) there.replaceWith(next);
            there = next;
          });
          drawSoon();
        };
      };
      const notUpdated = notUpdatedLine({ label: text("discovery_retry"), press: () => {
        const keyed = notUpdated.line.contains(document.activeElement);
        pressed = round + 1;
        void read(true, true);
        if (keyed) box.querySelector(".je-recommendations-section")?.querySelector(FOCUSABLE)?.focus({ preventScroll: true });
      } });
      notUpdated.line.classList.add("je-pad-left", "je-pad-right");
      box.appendChild(notUpdated.line);
      const shows = (kind) => part(P, "shownForType")(kind, filterOf(JE).getFilterMode(FILTER_MODULE));
      const places = new Map(part(P, "ROWS").filter((row) => shows(row.kind)).map((row) => [row, place(text(row.titleKey))]));
      const kinds = ["movie", "tv"].filter(shows);
      const genrePlaces = kinds.map((kind) => [kind, place(text(kind === "movie" ? "recommendations_movie_genres" : "recommendations_tv_genres"), true)]);
      if (shows("movie")) place(text("recommendations_studios"), true)(() => rows.createTileRow(text("recommendations_studios"), part(P, "STUDIOS"), "studio", filled));
      if (shows("tv")) place(text("recommendations_networks"), true)(() => rows.createTileRow(text("recommendations_networks"), part(P, "NETWORKS"), "network", filled));
      const last = /* @__PURE__ */ new Map(), genresDrawn = /* @__PURE__ */ new Map();
      let round = 0, renewing = false, unread = true;
      let pressed = 0;
      const sayAway = (asked) => {
        if (!gone() && asked === round && titled) notUpdated.say(text("discovery_load_failed"));
      };
      const onRow = (result, asked = round) => {
        if (gone() || asked !== round) return;
        const before = last.get(result.row);
        if (result.error && !renewing && before?.results.length && outlasts(JE.live?.kept, result.error, before.at)) {
          titled = true;
          sayAway(asked);
          return drawSoon();
        }
        last.set(result.row, result);
        refused || (refused = result.failed && !!before?.results.length);
        if (result.noAccount && (titled || refused)) {
          round++;
          titled = false;
          box.replaceChildren();
          appendEmpty(owner, box, [result]);
          return;
        }
        const anyway = renewing || asked === pressed;
        places.get(result.row)?.((drawn) => drawn?.querySelector(".itemsContainer") && result.results.length > 0 ? correctRow(drawn, result.results, anyway) : drawRow(result, signal, filled, (results, at) => {
          if (last.get(result.row) === result) last.set(result.row, { row: result.row, results, failed: false, at });
        }));
        titled || (titled = result.results.length > 0);
        drawSoon();
      };
      const readGenres = async (kind, asked) => {
        const list = await part(P, "fetchGenreSlider")(kind);
        if (gone() || asked !== round) return;
        P[kind === "movie" ? "MOVIE_GENRES" : "TV_GENRES"] = list ?? [];
        const read2 = JSON.stringify(list), anyway = renewing;
        genrePlaces.find(([of]) => of === kind)?.[1]((drawn) => {
          if (genresDrawn.get(kind) === read2 || !anyway && drawn?.querySelector(".itemsContainer")) return drawn;
          genresDrawn.set(kind, read2);
          return drawGenres(kind, list, signal, filled, (again) => {
            genresDrawn.set(kind, JSON.stringify(again));
          });
        });
      };
      const read = async (asks, quietly = false) => {
        const mine = ++round;
        renewing = mine > 1 && (renewing || !quietly);
        titled = refused = false;
        unread || (unread = asks);
        if (asks) notUpdated.say(null);
        try {
          if (asks || unread) {
            const reading = new AbortController(), end = () => {
              reading.abort();
            };
            signal.addEventListener("abort", end, { once: true, signal: reading.signal });
            onAsk(() => {
              if (mine === round && !renewing) {
                round++;
                end();
              }
            });
            await Promise.race([
              new Promise((resolve) => {
                reading.signal.addEventListener("abort", resolve, { once: true });
              }),
              Promise.all([part(P, "fetchAllRows")(reading.signal, (row) => onRow(row, mine), () => {
                sayAway(mine);
              }), readGenres("movie", mine), readGenres("tv", mine)])
            ]);
          } else for (const row of [...last.values()]) onRow(row);
        } catch (error) {
          if (isAbortError(error)) return false;
          console.error(`${LOG_PREFIX} Failed to load rows`, error);
        }
        if (superseded()) return false;
        if (mine !== round) return true;
        renewing = unread = false;
        if (gone()) {
          part(P, "disposeRender")(container);
          return false;
        }
        if (titled) {
          draw();
          loading.remove();
          return true;
        }
        const rowResults = [...last.values()];
        box.replaceChildren();
        if (part(P, "isNarrowed")() && !rowResults.some((entry) => entry.failed)) appendNothingMatches(box, onClear);
        else appendEmpty(owner, box, rowResults);
        return false;
      };
      return await read(true) ? read : null;
    }
    function toolbarControls(bar, place, onChange, profiles) {
      const facade = filterOf(JE);
      const type = facade.createFilterControl(FILTER_MODULE, () => onChange());
      const button = facade.createFiltersButton(bar, FILTER_MODULE, "feed", onChange, { place, ...profiles ? { profiles } : {} });
      return button ? [type, button] : [type];
    }
    const syncs = /* @__PURE__ */ new Map();
    const renewals = /* @__PURE__ */ new Map();
    const holds = /* @__PURE__ */ new Map();
    function renewRows({ answers, words }) {
      part(P, "sweepRenders")();
      for (const [container, renew] of [...renewals]) {
        (words ? renderInto(container) : renew(answers)).catch((error) => console.error(`${LOG_PREFIX} Failed to follow the settings`, error));
      }
    }
    function syncFilters() {
      for (const [container, sync] of [...syncs]) {
        if (container.isConnected) sync();
        else syncs.delete(container);
      }
    }
    async function renderInto(container) {
      const owner = beginRender(container);
      const { signal } = owner.controller;
      const wasConnected = container.isConnected;
      JE.jellyseerrUI?.releasePosters?.(container);
      container.replaceChildren();
      const address = JE.discoveryAddress;
      if (part(P, "addressHoldsFilters")()) address?.adopt(FILTER_MODULE, null, { withSort: false });
      const { bar, tools } = appendHeading(owner);
      const rowsBox = element("div", "je-reco-rows", container);
      rowsBox.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowUp" || !JE.core?.ui?.isTvLayout?.()) return;
        const first = rowsBox.querySelector(".je-recommendations-section");
        if (!(event.target instanceof Node) || !first?.contains(event.target)) return;
        const link = first.querySelector(".sectionTitleTextButton");
        const to = link && link !== event.target ? link : tools.querySelector(".emby-tab-button-active");
        if (!to) return;
        event.preventDefault();
        to.focus();
      });
      let filled = "";
      let rowsController = null;
      let renewal = null, coming = false, endRead = () => {
      };
      const fill = async () => {
        renewal = null;
        coming = true;
        rowsController?.abort();
        const controller = rowsController = new AbortController();
        signal.addEventListener("abort", () => controller.abort(), { once: true, signal: controller.signal });
        const there = await fillRows(owner, rowsBox, controller.signal, (end) => {
          filled = part(P, "filterSignature")();
          endRead = end;
        }, clear, wasConnected);
        if (rowsController !== controller) return;
        renewal = there;
        coming = false;
      };
      const stands = () => renewal !== null && !!rowsBox.querySelector(".je-recommendations-section");
      holds.set(container, () => {
        if (!rowsBox.querySelector(".je-recommendations-section .itemsContainer")) return false;
        endRead();
        return true;
      });
      renewals.set(container, async (asks, quietly) => {
        const renew = renewal, controller = rowsController;
        if (quietly && coming) return;
        if (!renew || !stands() || JE.pluginConfig?.JellyseerrEnabled === false) return fill();
        if (!await renew(asks, quietly) && rowsController === controller) renewal = null;
      });
      const refill = () => {
        fill().catch((error) => console.error(`${LOG_PREFIX} Failed to filter`, error));
      };
      const profiles = address ? {
        read: () => address.filterPairs(address.current(FILTER_MODULE, null), false).join("&"),
        apply(filters) {
          const wanted = address.filtersOf(filters, "feed");
          filterOf(JE).setFilterMode(FILTER_MODULE, wanted.mode);
          filterOf(JE).setFilters(FILTER_MODULE, wanted.selection);
          paintTools();
          changed();
        }
      } : void 0;
      function paintTools() {
        tools.replaceChildren(...toolbarControls(bar, () => container, changed, profiles));
      }
      function changed() {
        if (part(P, "addressHoldsFilters")()) address?.write(FILTER_MODULE, null, false);
        refill();
      }
      function clear() {
        const keyed = rowsBox.contains(document.activeElement);
        part(P, "clearFilters")();
        paintTools();
        changed();
        if (keyed) tools.querySelector(".jellyseerr-filters-btn")?.focus({ preventScroll: true });
      }
      syncs.set(container, () => {
        paintTools();
        if (part(P, "filterSignature")() !== filled) refill();
      });
      owner.disposers.push(() => {
        syncs.delete(container);
        renewals.delete(container);
        holds.delete(container);
        rowsController?.abort();
      });
      paintTools();
      await fill();
    }
    async function showRows(container) {
      const renew = renewals.get(container);
      if (!renew) return renderInto(container);
      if (part(P, "addressHoldsFilters")()) JE.discoveryAddress?.adopt(FILTER_MODULE, null, { withSort: false });
      syncFilters();
      await renew(true, true);
    }
    P.trackStickyBar = trackBar;
    P.createMediaRow = rows.createMediaRow;
    P.createTileRow = rows.createTileRow;
    P.createGenreTileRow = rows.createGenreTileRow;
    P.renderInto = renderInto;
    P.showRows = showRows;
    P.holdRows = (container) => holds.get(container)?.() ?? false;
    P.syncFilters = syncFilters;
    P.renewRows = renewRows;
    P.renderForCustomTab = (element2) => {
      if (!element2) return;
      renderInto(element2).catch((error) => console.error(`${LOG_PREFIX} Failed to render`, error));
    };
  })();
})();
})();
//# sourceMappingURL=recommendations-render.js.map
