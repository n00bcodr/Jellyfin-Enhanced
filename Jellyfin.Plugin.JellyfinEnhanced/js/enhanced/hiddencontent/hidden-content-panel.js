(() => {
"use strict";
(() => {
  // client/src/features/shared/tab-container.ts
  var isHomeAddress = (hash) => /^(?:#!?\/home(?:\.html)?(?:[?#].*)?)?$/.test(hash);
  var KEEP_MS = 30 * 6e4;

  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared2 = core.core?.featureContext;
    if (typeof shared2 !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared2(feature, core, slots);
  }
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
  function hiddenContentContext(JE) {
    return featureContext("hidden-content", JE, {
      internalSlots: ["hiddenContent", "hiddenContentPage", "hiddenContentRuntime", "features"],
      // Same expression as registry() and runtime() below.
      internalsObject: () => JE.internals ?? (JE.internals = {})
    });
  }
  function seerrPeers(JE, ctx) {
    const on = () => JE.pluginConfig?.JellyseerrEnabled === true;
    return {
      get api() {
        return on() ? ctx.peer("jellyseerrAPI") : void 0;
      },
      get moreInfo() {
        return on() ? ctx.peer("jellyseerrMoreInfo") : void 0;
      }
    };
  }
  function runtime(JE) {
    const internals = JE.internals ?? (JE.internals = {});
    if (internals.hiddenContentRuntime) return internals.hiddenContentRuntime;
    const state = { modules: /* @__PURE__ */ new Set(), view: 0, policy: 0, queues: /* @__PURE__ */ new Map(), cleanups: /* @__PURE__ */ new Set(), identityCleanups: /* @__PURE__ */ new Set() };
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
  function onDispose(JE, cleanup) {
    const cleanups = runtime(JE).cleanups;
    cleanups.add(cleanup);
    return () => cleanups.delete(cleanup);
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
  function pageLease(JE) {
    const token = lease(JE), place = () => isHomeAddress(browser.location.hash) ? "home" : browser.location.hash, there = place();
    return { ...token, current: () => token.current() && place() === there };
  }

  // client/src/features/shared/item-domain.ts
  function isMissingItem(error) {
    if (typeof error !== "object" || error === null) return false;
    return "status" in error && error.status === 404 || "statusCode" in error && error.statusCode === 404 || "message" in error && typeof error.message === "string" && /^404(?:\b|$)/.test(error.message);
  }

  // client/generated-shared/stub/client/src/features/hidden-content/model.ts
  var shared = /* @__PURE__ */ sharedModule("features/hidden-content/model");
  var export4 = /* @__PURE__ */ sharedExport(shared, "decodeSeerrItem");
  var export5 = /* @__PURE__ */ sharedExport(shared, "decodeSeerrSearch");
  var export13 = /* @__PURE__ */ sharedExport(shared, "newestFirst");
  var export20 = /* @__PURE__ */ sharedExport(shared, "tmdbKinds");

  // client/src/core/tmdb-image.ts
  var isSafeTmdbImagePath = (path) => typeof path === "string" && /^\/[\w.-]+\.(?:jpe?g|png|webp|avif|svg)$/i.test(path);
  function tmdbImage(size, path) {
    const file = isSafeTmdbImagePath(path) ? path : "";
    return file && `https://image.tmdb.org/t/p/${size}${file}`;
  }

  // client/src/features/hidden-content/poster-fallback.ts
  function posterFallback(token, seerr, img, flags, title, maxWidth) {
    const { tmdbId, mediaType, posterPath, searchName } = title;
    const hide = () => {
      img.style.display = "none";
    };
    const show = (path) => {
      img.onerror = hide;
      img.referrerPolicy = "no-referrer";
      img.src = tmdbImage(`w${maxWidth}`, path);
      img.style.display = "";
    };
    const drawn = () => token.current() && img.isConnected;
    if (seerr.moreInfo && (tmdbId || searchName)) {
      withTimeout(token.api.getItem(token.api.getCurrentUserId(), title.itemId)).catch((error) => {
        if (isMissingItem(error) && drawn()) flags.dataset.jellyfinRemoved = "1";
      });
    }
    if (tmdbId && posterPath) {
      show(posterPath);
    } else if (tmdbId && seerr.api) {
      const details = mediaType === "tv" ? seerr.api.fetchTvShowDetails : seerr.api.fetchMovieDetails;
      details(parseInt(tmdbId, 10)).then(export4).then((found) => {
        if (!drawn()) return;
        const path = found && (found.posterPath || found.poster_path);
        if (path) show(path);
        else hide();
      }).catch(hide);
    } else {
      hide();
      if (!searchName || !seerr.api || !seerr.moreInfo) return;
      seerr.api.search(searchName).then(export5).then((found) => {
        if (!drawn()) return;
        const hit = found?.results?.find((result) => result.mediaType === mediaType);
        if (!hit?.id) return;
        flags.dataset.resolvedTmdbId = String(hit.id);
        const path = hit.posterPath || hit.poster_path;
        if (path) show(path);
      }).catch(() => {
      });
    }
  }

  // client/src/features/shared/grow-list.ts
  var AHEAD = "1200px";
  var drawnCards = (grid) => [...grid?.children ?? []].filter((card) => card.getAttribute("aria-hidden") !== "true").length;
  function growList(grid, items, make, { step = 48, first = step, atLeast = 0, there = 0 } = {}) {
    let drawn = there;
    const draw = (count) => {
      const cards = document.createDocumentFragment();
      for (const item of items.slice(drawn, drawn + count)) cards.appendChild(make(item));
      drawn = Math.min(items.length, drawn + count);
      return cards;
    };
    const watches = typeof window.IntersectionObserver === "function";
    if (there) {
      while (grid.children.length > there) grid.lastElementChild?.remove();
      if (!watches) grid.append(draw(items.length));
    } else grid.replaceChildren(draw(watches ? Math.max(first, atLeast) : items.length));
    if (drawn >= items.length) return () => {
    };
    const rest = document.createElement("div");
    rest.style.gridColumn = "1 / -1";
    rest.setAttribute("aria-hidden", "true");
    rest.style.setProperty("overflow-anchor", "none");
    rest.style.height = "1000000px";
    grid.appendChild(rest);
    const keepSpace = () => {
      const top = grid.getBoundingClientRect().top - grid.scrollTop;
      rest.style.height = `${Math.round((rest.getBoundingClientRect().top - top) / drawn * (items.length - drawn))}px`;
    };
    let stopped = false;
    const observer = new IntersectionObserver((entries) => {
      if (stopped || !entries.some((entry) => entry.isIntersecting)) return;
      rest.before(draw(step));
      observer.unobserve(rest);
      if (drawn >= items.length) {
        rest.remove();
        return;
      }
      keepSpace();
      observer.observe(rest);
    }, { rootMargin: `${AHEAD} 0px`, scrollMargin: `${AHEAD} 0px` });
    keepSpace();
    observer.observe(rest);
    return () => {
      stopped = true;
      observer.disconnect();
    };
  }

  // client/src/core/ui/held-key.ts
  var isPressKey = (event) => event.key === "Enter" || event.key === " " || event.keyCode === 195;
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

  // client/src/features/shared/modal-focus.ts
  var CONTROLS = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]';
  var OPEN = "[data-je-window]";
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
  function holdFocus(JE, dialog, close, opener) {
    const before = document.activeElement, ui = JE.core?.ui, address = window.location.href;
    const heading = dialog.querySelector("h1, h2, h3");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("data-je-window", "");
    dialog.setAttribute("data-je-own-keys", "");
    if (heading && !dialog.hasAttribute("aria-label")) {
      heading.id || (heading.id = `je-window-title-${Math.random().toString(36).slice(2)}`);
      dialog.setAttribute("aria-labelledby", heading.id);
    }
    dialog.classList.add("focuscontainer");
    dialog.tabIndex = -1;
    dialog.style.outline = "none";
    const onKey2 = (event) => {
      if ([...document.querySelectorAll(OPEN)].pop() !== dialog) return;
      if (isTvBackKey(event)) {
        if (event.key === "Escape" && document.activeElement?.matches('[role="combobox"][aria-expanded="true"]')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
        ui?.swallowTvBack?.();
        return;
      }
      if (event.key !== "Tab") return;
      const controls = controlsOf(dialog), first = controls[0] ?? dialog, last = controls[controls.length - 1] ?? dialog;
      const active = document.activeElement, outside = !dialog.contains(active);
      const target = event.shiftKey ? active === first || active === dialog || outside ? last : null : active === last || outside ? first : null;
      if (!target) return;
      event.preventDefault();
      target.focus();
    };
    const onLeave = () => {
      if (window.location.href !== address) close();
    };
    document.addEventListener("keydown", onKey2, true);
    window.addEventListener("popstate", onLeave);
    focusWindow(JE, dialog);
    return () => {
      document.removeEventListener("keydown", onKey2, true);
      window.removeEventListener("popstate", onLeave);
      dialog.removeAttribute("data-je-window");
      const active = document.activeElement;
      if (active && active !== document.body && !dialog.contains(active)) return;
      const back = before instanceof HTMLElement && before !== document.body && before.isConnected ? before : opener?.();
      if (!back) return;
      pressOnce();
      back.focus({ preventScroll: true });
    };
  }

  // client/src/features/shared/question.css
  var question_default = ".je-question {\n  position: fixed;\n  inset: 0;\n  z-index: 100010;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  background: rgba(0, 0, 0, .75);\n}\n.je-question-box {\n  box-sizing: border-box;\n  width: 90%;\n  max-width: 480px;\n  max-height: 85vh;\n  overflow-y: auto;\n  padding: 24px;\n  border-radius: 12px;\n  background: #181818;\n  color: #fff;\n  box-shadow: 0 8px 32px rgba(0, 0, 0, .8);\n}\n.je-question-title { margin: 0 0 12px; font-size: 20px; font-weight: 600; }\n.je-question-text { margin: 0; color: #ccc; line-height: 1.5; }\n.je-question-answers { display: flex; flex-wrap: wrap; gap: 12px; justify-content: flex-end; margin-top: 24px; }\n.je-question-answers button {\n  padding: 10px 20px;\n  border: 1px solid rgba(255, 255, 255, .2);\n  border-radius: 6px;\n  background: rgba(255, 255, 255, .08);\n  color: #fff;\n  font: inherit;\n  cursor: pointer;\n}\n.je-question-answers button:hover { background: rgba(255, 255, 255, .15); }\n.je-question-answers button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }\n.je-question-answers .je-question-yes { background: #b3261e; border-color: #b3261e; }\n.je-question-answers .je-question-yes:hover { background: #c9372e; }\n";

  // client/src/features/shared/question.ts
  var holdHere = (JE) => (element, closed) => {
    const close = () => {
      if (!element.isConnected) return;
      element.remove();
      release();
      closed();
    };
    const release = holdFocus(JE, element, close);
    element.querySelector("button")?.focus();
    return close;
  };
  function ask(JE, { text, accept }, hold = holdHere(JE)) {
    return new Promise((resolve) => {
      const element = document.createElement("div"), box = document.createElement("div");
      element.className = "je-question";
      box.className = "je-question-box";
      const make = (tag, className, words) => Object.assign(document.createElement(tag), { className, textContent: words });
      const answers = make("div", "je-question-answers", "");
      const no = make("button", "je-question-no", JE.t("remove_confirm_cancel")), yes = make("button", "je-question-yes", accept);
      no.type = yes.type = "button";
      answers.append(no, yes);
      box.append(make("h2", "je-question-title", accept), make("p", "je-question-text", text), answers);
      element.append(make("style", "", question_default), box);
      document.body.appendChild(element);
      let answer = false;
      const close = hold(element, () => {
        resolve(answer);
      });
      no.addEventListener("click", close);
      const isAnswer = (event) => event.detail < 2;
      yes.addEventListener("click", (event) => {
        if (isAnswer(event)) {
          answer = true;
          close();
        }
      });
      element.addEventListener("click", (event) => {
        if (event.target === element && isAnswer(event)) close();
      });
    });
  }

  // client/src/features/shared/host.ts
  function bridge() {
    const host2 = window;
    if (!host2.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize first");
    return host2.JellyfinEnhanced;
  }

  // client/src/features/shared/date-locale.ts
  var dateLocale = () => bridge().core?.mediaLanguage?.dateLocale?.();

  // client/src/features/shared/open-title.ts
  function openTitle(hash) {
    const host2 = window, router = host2.Emby?.Page;
    if (router?.show && router.lastPath !== hash.slice(1)) void router.show(hash);
    else window.location.hash = router?.show ? hash.replace("#/", "#!/") : hash;
  }
  function followTitleLink(event) {
    if (event.defaultPrevented || !(event instanceof MouseEvent) || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element && event.target.closest('a[href^="#/details?"]');
    if (!link || link.target || link.hash === window.location.hash) return;
    event.preventDefault();
    openTitle(link.hash);
  }

  // client/src/features/hidden-content/hidden-content-panel.ts
  (function(JE) {
    if (!installOnce(JE, "hidden-content-panel")) return;
    "use strict";
    JE.core.lifecycle?.register("hidden-content-links").addListener(document, "click", followTitleLink);
    const internal = registry(JE, "hiddenContent");
    const seerr = seerrPeers(JE, hiddenContentContext(JE));
    const { getAllHiddenItems, getHiddenCount, unhideItem, unhideAll } = internal;
    const POSTER_MAX_WIDTH = 300;
    function createManagementHeader(count) {
      const header = document.createElement("div");
      header.className = "je-hidden-management-header";
      const h2 = document.createElement("h2");
      h2.textContent = `${JE.t("hidden_content_manage_title")} (${count})`;
      header.appendChild(h2);
      const closeBtn = document.createElement("button");
      closeBtn.className = "je-hidden-management-close";
      closeBtn.setAttribute("aria-label", JE.t("awards_close"));
      closeBtn.textContent = "×";
      header.appendChild(closeBtn);
      return header;
    }
    function createItemCard(item, onNavigate) {
      const imageToken = pageLease(JE);
      const card = document.createElement("div");
      card.className = "je-hidden-item-card";
      card.dataset.itemId = item.itemId || "";
      const hasJellyfinId = !!item.itemId;
      const tmdbId = export20(item.type).length ? String(item.tmdbId || "") : "";
      const hasTmdbId = !!tmdbId;
      const ofShow = item.type === "Episode" || item.type === "Season";
      const mediaType = item.type === "Series" || ofShow ? "tv" : "movie";
      const searchName = item.type === "Person" ? "" : (ofShow ? item.seriesName : item.name) || "";
      const posterLink = document.createElement("a");
      posterLink.className = "je-hidden-item-poster-link";
      if (hasJellyfinId) {
        posterLink.href = `#/details?id=${item.itemId}`;
      } else if (hasTmdbId) {
        posterLink.href = "#";
        posterLink.dataset.tmdbId = tmdbId;
        posterLink.dataset.mediaType = mediaType;
      }
      if (item.posterPath) {
        const img = document.createElement("img");
        img.className = "je-hidden-item-poster";
        img.referrerPolicy = "no-referrer";
        img.src = tmdbImage(`w${POSTER_MAX_WIDTH}`, item.posterPath);
        img.alt = "";
        img.loading = "lazy";
        posterLink.appendChild(img);
      } else if (hasJellyfinId) {
        const img = document.createElement("img");
        img.className = "je-hidden-item-poster";
        img.src = `${getApi().getUrl("/Items/" + item.itemId + "/Images/Primary", { maxWidth: POSTER_MAX_WIDTH })}`;
        img.alt = "";
        img.loading = "lazy";
        img.onerror = () => posterFallback(imageToken, seerr, img, card, { itemId: item.itemId || "", tmdbId, mediaType, searchName }, POSTER_MAX_WIDTH);
        posterLink.appendChild(img);
      } else {
        const placeholder = document.createElement("div");
        placeholder.className = "je-hidden-item-poster";
        posterLink.appendChild(placeholder);
      }
      card.appendChild(posterLink);
      const info = document.createElement("div");
      info.className = "je-hidden-item-info";
      const nameLink = document.createElement("a");
      nameLink.className = "je-hidden-item-name";
      nameLink.title = item.name || "";
      nameLink.textContent = item.name || JE.t("requests_unknown");
      if (hasJellyfinId) {
        nameLink.href = `#/details?id=${item.itemId}`;
      } else if (hasTmdbId) {
        nameLink.href = "#";
        nameLink.dataset.tmdbId = tmdbId;
        nameLink.dataset.mediaType = mediaType;
      }
      info.appendChild(nameLink);
      const navigableLinks = [posterLink, nameLink];
      for (const link of navigableLinks) {
        link.addEventListener("click", (e) => {
          const removedId = card.dataset.jellyfinRemoved === "1" ? tmdbId || card.dataset.resolvedTmdbId : "";
          if (hasJellyfinId && removedId && seerr.moreInfo) {
            e.preventDefault();
            seerr.moreInfo.open(parseInt(String(removedId), 10), mediaType);
            if (onNavigate) onNavigate();
          } else if (hasJellyfinId) {
            if (onNavigate) onNavigate();
          } else if (hasTmdbId && seerr.moreInfo) {
            e.preventDefault();
            seerr.moreInfo.open(parseInt(tmdbId, 10), mediaType);
            if (onNavigate) onNavigate();
          } else if (!hasJellyfinId) {
            e.preventDefault();
          }
        });
      }
      const metaDiv = document.createElement("div");
      metaDiv.className = "je-hidden-item-meta";
      const hiddenDate = item.hiddenAt ? new Date(item.hiddenAt).toLocaleDateString(dateLocale()) : "";
      const _scope = (item.hideScope || "global").toLowerCase();
      const _scopeText = _scope === "continuewatching" ? JE.t("hidden_content_scope_cw_label") : _scope === "nextup" ? JE.t("hidden_content_scope_nextup_label") : _scope === "homesections" ? JE.t("hidden_content_scope_homesections_label") : "";
      metaDiv.textContent = [item.type, _scopeText, hiddenDate].filter(Boolean).join(" · ");
      info.appendChild(metaDiv);
      const unhideBtn = document.createElement("button");
      unhideBtn.className = "je-hidden-item-unhide";
      unhideBtn.textContent = _scope === "continuewatching" ? JE.t("hidden_content_add_back_to_cw") : JE.t("hidden_content_unhide");
      info.appendChild(unhideBtn);
      card.appendChild(info);
      return card;
    }
    function showManagementPanel() {
      const token = lease(JE, true);
      document.querySelector(".je-hidden-management-overlay")?.remove();
      const overlay = document.createElement("div");
      overlay.className = "je-hidden-management-overlay";
      const panel = document.createElement("div");
      panel.className = "je-hidden-management-panel";
      const header = createManagementHeader(getHiddenCount());
      let closeQuestion;
      const closeOverlay = () => {
        closeQuestion?.();
        release();
        stopGrid();
        overlay.remove();
        releaseFocus();
      };
      header.querySelector(".je-hidden-management-close")?.addEventListener("click", closeOverlay);
      panel.appendChild(header);
      const toolbar = createManagementToolbar();
      panel.appendChild(toolbar.element);
      const gridContainer = document.createElement("div");
      panel.appendChild(gridContainer);
      const unhide = (card, key) => {
        if (!token.current() || !overlay.isConnected) return;
        const place = [...card.parentElement?.children ?? []].indexOf(card), focused = card.contains(document.activeElement);
        unhideItem(key);
        renderGrid(drawnCards(gridContainer.firstElementChild));
        if (!focused) return;
        const cards = gridContainer.querySelectorAll(".je-hidden-item-card");
        cards[Math.min(place, cards.length - 1)]?.querySelector(".je-hidden-item-unhide")?.focus();
        focusWindow(JE, panel);
      };
      let stopGrid = () => {
      };
      function renderGrid(atLeast = 0) {
        const filter = toolbar.searchInput.value.toLowerCase(), items = getAllHiddenItems();
        const filtered = export13(items.filter((i) => !filter || i.name?.toLowerCase().includes(filter)));
        header.querySelector("h2").textContent = `${JE.t("hidden_content_manage_title")} (${items.length})`;
        stopGrid();
        if (filtered.length === 0) {
          const emptyDiv = document.createElement("div");
          emptyDiv.className = "je-hidden-management-empty";
          emptyDiv.textContent = JE.t(items.length ? "hidden_content_admin_add_none" : "hidden_content_manage_empty");
          gridContainer.replaceChildren(emptyDiv);
          return;
        }
        const grid = document.createElement("div");
        grid.className = "je-hidden-management-grid";
        gridContainer.replaceChildren(grid);
        stopGrid = growList(grid, filtered, (item) => {
          const card = createItemCard(item, closeOverlay);
          card.querySelector(".je-hidden-item-unhide")?.addEventListener("click", () => unhide(card, item._key));
          return card;
        }, { atLeast });
      }
      renderGrid();
      toolbar.searchInput.addEventListener("input", () => {
        renderGrid();
      });
      toolbar.unhideAllBtn.addEventListener("click", () => {
        void unhideEverything();
      });
      async function unhideEverything() {
        if (!token.current()) return;
        const question = { text: JE.t("hidden_content_clear_confirm"), accept: JE.t("hidden_content_clear_all") };
        if (!await ask(JE, question, (element, closed) => closeQuestion = holdHere(JE)(element, closed)) || !token.current()) return;
        unhideAll();
        renderGrid();
      }
      overlay.appendChild(panel);
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) closeOverlay();
      });
      const release = onDispose(JE, closeOverlay);
      document.body.appendChild(overlay);
      const releaseFocus = holdFocus(JE, panel, closeOverlay);
    }
    function createManagementToolbar() {
      const toolbar = document.createElement("div");
      toolbar.className = "je-hidden-management-toolbar";
      const searchInput = document.createElement("input");
      searchInput.type = "text";
      searchInput.className = "je-hidden-management-search";
      searchInput.placeholder = JE.t("hidden_content_manage_search") || "Search hidden items...";
      toolbar.appendChild(searchInput);
      const unhideAllBtn = document.createElement("button");
      unhideAllBtn.className = "je-hidden-management-unhide-all";
      unhideAllBtn.textContent = JE.t("hidden_content_clear_all");
      toolbar.appendChild(unhideAllBtn);
      return { element: toolbar, searchInput, unhideAllBtn };
    }
    JE.session?.onUserChange("hidden-content-panel", () => {
      document.querySelectorAll(".je-hidden-management-overlay").forEach((el) => el.remove());
    });
    Object.assign(internal, { createItemCard, showManagementPanel });
  })(host.JellyfinEnhanced);
})();
})();
//# sourceMappingURL=hidden-content-panel.js.map
