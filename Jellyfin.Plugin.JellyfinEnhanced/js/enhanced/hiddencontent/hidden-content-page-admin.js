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
    const state = { modules: /* @__PURE__ */ new Set(), arrived() {
      counted = location.href;
    }, view: 0, policy: 0, queues: /* @__PURE__ */ new Map(), cleanups: /* @__PURE__ */ new Set(), identityCleanups: /* @__PURE__ */ new Set() };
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
    const { arrived, cleanups } = runtime(JE);
    arrived();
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
  function pageLease(JE) {
    const token = lease(JE), place = () => isHomeAddress(browser.location.hash) ? "home" : browser.location.hash, there = place();
    return { ...token, current: () => token.current() && place() === there };
  }
  function selectionLease(JE, checkEditing = true) {
    const token = pageLease(JE), state = registry(JE, "hiddenContentPage").state;
    const version = state.adminLoadToken, uid = state.selectedAdminUserId, editing = state.adminEditMode;
    return { current: () => token.current() && state.adminLoadToken === version && state.selectedAdminUserId === uid && (!checkEditing || state.adminEditMode === editing) };
  }

  // client/generated-shared/stub/client/src/features/hidden-content/model.ts
  var shared = /* @__PURE__ */ sharedModule("features/hidden-content/model");
  var export3 = /* @__PURE__ */ sharedExport(shared, "decodeLibraryItem");
  var export5 = /* @__PURE__ */ sharedExport(shared, "decodeSeerrSearch");
  var export8 = /* @__PURE__ */ sharedExport(shared, "isGlobalHide");
  var export10 = /* @__PURE__ */ sharedExport(shared, "isSameItem");
  var export11 = /* @__PURE__ */ sharedExport(shared, "isSameTmdbTitle");
  var export12 = /* @__PURE__ */ sharedExport(shared, "kindText");
  var export17 = /* @__PURE__ */ sharedExport(shared, "record");
  var export20 = /* @__PURE__ */ sharedExport(shared, "tmdbKey");

  // client/src/features/hidden-content/page-model.ts
  var offeredUsers = ({ adminUsers, knownAdminUsers }) => adminUsers ?? knownAdminUsers ?? [];
  var asGuardedNow = (url, changedAt) => changedAt ? `${url}${url.includes("?") ? "&" : "?"}_sbcb=${changedAt}` : url;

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

  // client/src/features/shared/idle-control.ts
  var isIdle = (control) => control.getAttribute("aria-disabled") === "true";
  function swallow(event) {
    if (!isIdle(event.currentTarget)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function setIdle(control, off) {
    control.addEventListener("click", swallow, true);
    if (off) {
      control.setAttribute("aria-disabled", "true");
      pressOnce();
    } else control.removeAttribute("aria-disabled");
  }

  // client/src/core/ui/tv-back.ts
  function isTvBackKey(event) {
    const key = "key" in event ? event.key : void 0;
    const code = "keyCode" in event ? event.keyCode : void 0;
    return code !== 229 && (key === "Escape" || key === "BrowserBack" || key === "GoBack" || code === 27 || code === 10009 || code === 461);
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
        if (document.activeElement?.matches('[role="combobox"][aria-expanded="true"]')) return;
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
    const leaveStep = ui?.windowStep?.(dialog, close);
    focusWindow(JE, dialog);
    return (goesOn) => {
      document.removeEventListener("keydown", onKey2, true);
      window.removeEventListener("popstate", onLeave);
      leaveStep?.(goesOn);
      dialog.removeAttribute("data-je-window");
      const active = document.activeElement;
      if (active && active !== document.body && !dialog.contains(active)) return;
      const back = before instanceof HTMLElement && before !== document.body && before.isConnected ? before : opener?.();
      if (!back) return;
      pressOnce();
      back.focus({ preventScroll: true });
    };
  }

  // client/src/core/tmdb-image.ts
  var isSafeTmdbImagePath = (path) => typeof path === "string" && /^\/[\w.-]+\.(?:jpe?g|png|webp|avif|svg)$/i.test(path);
  function tmdbImage(size, path) {
    const file = isSafeTmdbImagePath(path) ? path : "";
    return file && `https://image.tmdb.org/t/p/${size}${file}`;
  }

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // client/src/features/hidden-content/hidden-content-page-admin.ts
  (function() {
    if (!installOnce(host.JellyfinEnhanced, "hidden-content-page-admin")) return;
    "use strict";
    const JE = host.JellyfinEnhanced;
    const internal = registry(JE, "hiddenContentPage");
    const seerr = seerrPeers(JE, hiddenContentContext(JE));
    const { state, POSTER_MAX_WIDTH } = internal;
    const renderPage = (...args) => internal.renderPage(...args);
    const logPrefix = "🪼 Jellyfin Enhanced: Hidden Content Page:";
    function resolveIsAdmin() {
      if (state.adminIsAdmin === null) {
        state.adminIsAdmin = JE.helpers.isAdmin();
      }
      return state.adminIsAdmin;
    }
    async function maybeInitAdminFilter() {
      const view = pageLease(JE);
      if (JE.pluginConfig && JE.pluginConfig.HiddenContentAdmin === false) return;
      if (state.adminUsers !== null || state.adminUsersLoading) return;
      const reading = state.adminUsersLoading = {};
      try {
        const isAdmin = resolveIsAdmin();
        if (!isAdmin) return;
        const list = await JE.hiddenContent.fetchHiddenContentUsers();
        if (list === null) return;
        if (!view.current() || state.adminUsersLoading !== reading) return;
        state.adminUsers = state.knownAdminUsers = list;
        internal.offerUsers();
      } catch (e) {
        console.warn(`${logPrefix} admin filter init failed`, e);
      } finally {
        if (state.adminUsersLoading === reading) state.adminUsersLoading = null;
      }
    }
    async function onAdminUserChange(value) {
      const view = pageLease(JE);
      const token = ++state.adminLoadToken;
      state.searchQuery = "";
      state.scopedOnly = false;
      state.adminEditMode = false;
      state.adminLoadError = false;
      if (!value) {
        state.selectedAdminUserId = null;
        state.adminItems = null;
        state.adminItemsUserId = null;
        state.adminUserName = "";
        renderPage();
        return;
      }
      state.selectedAdminUserId = value;
      const match = offeredUsers(state).find((u) => u.userId === value);
      state.adminUserName = match ? match.userName : value;
      state.adminItems = null;
      state.adminItemsUserId = null;
      renderPage();
      const items = await JE.hiddenContent.fetchUserHiddenItemsForAdmin(value);
      if (token !== state.adminLoadToken) return;
      if (!view.current()) {
        state.selectedAdminUserId = null;
        state.adminUserName = "";
        return;
      }
      if (items === null) {
        state.adminLoadError = true;
      } else {
        state.adminItems = items;
        state.adminItemsUserId = value;
      }
      renderPage();
    }
    function toOpaqueColor(c) {
      if (typeof c !== "string") return null;
      const s = c.trim();
      const m = s.match(/^rgba?\(([^)]+)\)$/i);
      if (m) {
        const parts = m[1]?.split(/[,\s/]+/).filter(Boolean) || [];
        if (parts.length >= 3) return `rgb(${parts[0]}, ${parts[1]}, ${parts[2]})`;
      }
      if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s)) return s;
      if (/^#([0-9a-f]{8})$/i.test(s)) return "#" + s.slice(1, 7);
      return null;
    }
    function applyAdminThemeVars(container) {
      if (!container || !(JE.themer && JE.themer.getThemeVariables)) return;
      let tv;
      try {
        tv = JE.themer.getThemeVariables() || {};
      } catch (e) {
        return;
      }
      if (isCssColor(tv.primaryAccent)) container.style.setProperty("--je-hc-accent", tv.primaryAccent);
      if (JE.themer.activeTheme?.key !== "default" && isCssColor(tv.textColor)) container.style.setProperty("--je-hc-text", tv.textColor);
    }
    function isCssColor(v) {
      if (typeof v !== "string" || v.trim() === "") return false;
      if (typeof CSS === "undefined" || typeof CSS.supports !== "function") return true;
      return CSS.supports("color", v.trim());
    }
    function createAdminViewingBadge() {
      const editing = state.adminEditMode;
      const chip = document.createElement("div");
      chip.className = "je-hidden-admin-viewing-badge" + (editing ? " je-hidden-admin-editing" : "");
      if (!editing) chip.title = JE.t("hidden_content_admin_readonly_note");
      const icon = document.createElement("span");
      icon.className = "material-icons je-hidden-admin-viewing-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = editing ? "edit" : "visibility";
      chip.appendChild(icon);
      const who = document.createElement("span");
      who.className = "je-hidden-admin-viewing-user";
      const displayName = state.adminUserName || state.selectedAdminUserId || "";
      who.textContent = JE.t(editing ? "hidden_content_admin_editing_user" : "hidden_content_admin_viewing_user", { userName: displayName });
      chip.appendChild(who);
      return chip;
    }
    function handleUnhide(key) {
      if (state.selectedAdminUserId) {
        if (state.adminEditMode) adminUnhide([key]);
        return;
      }
      JE.hiddenContent.unhideItem(key);
    }
    function handleUnhideMany(keys) {
      if (!Array.isArray(keys) || keys.length === 0) return;
      if (state.selectedAdminUserId) {
        if (state.adminEditMode) adminUnhide(keys);
        return;
      }
      keys.forEach((k) => JE.hiddenContent.unhideItem(k));
    }
    async function readListAgain(uid, token) {
      const before = state.adminItems;
      const items = await JE.hiddenContent.fetchUserHiddenItemsForAdmin(uid);
      if (!items || !token.current() || state.adminItems !== before) return;
      state.adminItems = items;
      if (Array.isArray(state.adminUsers)) state.adminUsers = state.adminUsers.map((x) => x.userId === uid ? { ...x, count: items.length } : x);
      renderPage();
    }
    function sayFailed(key, userName) {
      const said = JE.toast?.(JE.t(key, { userName: escapeHtml(userName) }), 5e3, { failed: true });
      if (said) said.style.zIndex = "100002";
    }
    async function adminUnhide(keys) {
      const token = selectionLease(JE, false), account = lease(JE);
      const uid = state.selectedAdminUserId;
      if (!uid) return;
      const userName = state.adminUserName || uid;
      const ok = await JE.hiddenContent.adminUnhideForUser(uid, keys);
      if (!ok && account.current()) sayFailed("hidden_content_admin_unhide_failed", userName);
      if (!token.current()) return;
      if (!ok) {
        renderPage();
        await readListAgain(uid, token);
        return;
      }
      const removed = new Set(keys);
      if (Array.isArray(state.adminItems)) {
        state.adminItems = state.adminItems.filter((it) => !removed.has(it._key));
      }
      if (Array.isArray(state.adminUsers)) {
        state.adminUsers = state.adminUsers.map((x) => x.userId === uid ? { ...x, count: Math.max(0, (x.count || 0) - removed.size) } : x);
      }
      renderPage();
    }
    JE.live?.feature({
      name: "hidden-content-admin",
      config: ["HiddenContentAdmin"],
      first: true,
      apply() {
        document.querySelector(".je-hidden-admin-add-overlay .je-hidden-management-close")?.click();
        state.adminUsers = state.knownAdminUsers = null;
        const container = state._customTabContainer || document.getElementById("je-hidden-content-container");
        if (container?.isConnected && (state.selectedAdminUserId || !container.closest(".hide, .tabContent:not(.is-active)"))) {
          renderPage(container);
          return;
        }
        state.adminLoadToken++;
        state.adminUsersLoading = null;
      }
    });
    const standsFor = (item, result) => result.itemId ? export10(item, result.itemId) : export11(item, result.tmdbId, result.type);
    async function adminAddItem(targetUserId, result) {
      const token = selectionLease(JE, false), account = lease(JE);
      if (state.selectedAdminUserId !== targetUserId || !state.adminEditMode) return false;
      const userName = state.adminUserName || targetUserId;
      const item = {
        itemId: result.itemId || "",
        name: result.name || "",
        type: result.type || "",
        tmdbId: result.tmdbId ? String(result.tmdbId) : "",
        // Store the TMDB poster path for Seerr-sourced items (not in the library) so the hidden card
        // can render a poster; library items render from their Jellyfin image, so leave it blank.
        posterPath: result.source === "seerr" ? result.posterPath || "" : "",
        seriesId: "",
        seriesName: "",
        seasonNumber: null,
        episodeNumber: null,
        hideScope: "global",
        hiddenAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      const added = await JE.hiddenContent.adminHideForUser(targetUserId, [item]);
      if (added === false && account.current()) sayFailed("hidden_content_admin_hide_failed", userName);
      if (!added) {
        void readListAgain(targetUserId, token);
        return added === 0 ? "already" : false;
      }
      if (!token.current()) return "added";
      const listed = state.adminItems || [];
      if (listed.some((stored) => standsFor(stored, result))) {
        state.adminItems = listed.map((stored) => standsFor(stored, result) ? { ...stored, hideScope: "global" } : stored);
      } else {
        const key = item.itemId || export20(Object.fromEntries(listed.map((stored) => [stored._key, stored])), item.tmdbId, item.type);
        state.adminItems = listed.concat([{ ...item, _key: key }]);
        if (Array.isArray(state.adminUsers)) state.adminUsers = state.adminUsers.map((x) => x.userId === targetUserId ? { ...x, count: (x.count || 0) + 1 } : x);
      }
      renderPage();
      return "added";
    }
    function openAdminAddModal() {
      const selection = selectionLease(JE);
      const uid = state.selectedAdminUserId;
      if (!uid) return;
      const userName = state.adminUserName || uid;
      const hadStaleOverlay = !!document.querySelector(".je-hidden-admin-add-overlay");
      document.querySelector(".je-hidden-admin-add-overlay")?.remove();
      const overlay = document.createElement("div");
      overlay.className = "je-hidden-management-overlay je-hidden-admin-add-overlay";
      const panel = document.createElement("div");
      panel.className = "je-hidden-management-panel";
      const header = document.createElement("div");
      header.className = "je-hidden-management-header";
      const h2 = document.createElement("h2");
      h2.textContent = JE.t("hidden_content_admin_add_title", { userName });
      const closeBtn = document.createElement("button");
      closeBtn.className = "je-hidden-management-close";
      closeBtn.textContent = "×";
      closeBtn.setAttribute("aria-label", JE.t("awards_close"));
      header.appendChild(h2);
      header.appendChild(closeBtn);
      panel.appendChild(header);
      const toolbar = document.createElement("div");
      toolbar.className = "je-hidden-management-toolbar";
      const searchInput = document.createElement("input");
      searchInput.type = "text";
      searchInput.className = "je-hidden-management-search";
      searchInput.placeholder = JE.t("hidden_content_admin_add_search");
      toolbar.appendChild(searchInput);
      panel.appendChild(toolbar);
      const grid = document.createElement("div");
      grid.className = "je-hidden-management-grid";
      const hint = document.createElement("div");
      hint.className = "je-hidden-management-empty";
      hint.textContent = JE.t("hidden_content_admin_add_hint");
      grid.appendChild(hint);
      panel.appendChild(grid);
      overlay.appendChild(panel);
      const prevBodyOverflow = hadStaleOverlay ? "" : document.body.style.overflow;
      const prevHtmlOverflow = hadStaleOverlay ? "" : document.documentElement.style.overflow;
      const close = () => {
        release();
        if (searchTimer) clearTimeout(searchTimer);
        searchToken++;
        overlay.remove();
        releaseFocus();
        document.body.style.overflow = prevBodyOverflow;
        document.documentElement.style.overflow = prevHtmlOverflow;
      };
      closeBtn.addEventListener("click", close);
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) close();
      });
      const buildResultCard = (n) => {
        const alreadyHidden = (state.adminItems || []).some((i) => export8(i) && standsFor(i, n));
        const card = document.createElement("div");
        card.className = "je-hidden-item-card";
        const posterWrap = document.createElement("div");
        posterWrap.className = "je-hidden-item-poster-link";
        const img = document.createElement("img");
        img.referrerPolicy = "no-referrer";
        img.className = "je-hidden-item-poster";
        img.loading = "lazy";
        img.alt = "";
        const tmdbPoster = tmdbImage(`w${POSTER_MAX_WIDTH}`, n.posterPath);
        if (n.itemId) {
          img.src = asGuardedNow(getApi().getUrl("/Items/" + n.itemId + "/Images/Primary", { maxWidth: POSTER_MAX_WIDTH }), state.guardChangedAt);
          img.onerror = tmdbPoster ? function() {
            img.onerror = function() {
              img.style.display = "none";
            };
            img.src = tmdbPoster;
          } : function() {
            img.style.display = "none";
          };
        } else if (tmdbPoster) {
          img.src = tmdbPoster;
          img.onerror = function() {
            img.style.display = "none";
          };
        } else {
          img.style.display = "none";
        }
        posterWrap.appendChild(img);
        card.appendChild(posterWrap);
        const info = document.createElement("div");
        info.className = "je-hidden-item-info";
        const name = document.createElement("div");
        name.className = "je-hidden-item-name";
        name.title = n.name || "";
        name.textContent = n.name || JE.t("requests_unknown");
        const meta = document.createElement("div");
        meta.className = "je-hidden-item-meta";
        const sourceLabel = n.source === "seerr" ? JE.t("hidden_content_admin_add_source_seerr") : JE.t("hidden_content_admin_add_source_library");
        meta.textContent = [export12(JE.t, n.type), n.year, sourceLabel].filter(Boolean).join(" · ");
        const btn = document.createElement("button");
        btn.className = "je-hidden-item-unhide";
        if (alreadyHidden) {
          btn.textContent = JE.t("hidden_content_admin_add_already");
          btn.disabled = true;
        } else {
          btn.textContent = JE.t("hidden_content_admin_add_hide");
          btn.addEventListener("click", async () => {
            if (isIdle(btn)) return;
            setIdle(btn, true);
            btn.textContent = JE.t("hidden_content_admin_add_hiding");
            if (!selection.current() || !overlay.isConnected) return;
            const outcome = await adminAddItem(uid, n);
            if (!selection.current() || !overlay.isConnected) return;
            btn.textContent = JE.t(outcome ? `hidden_content_admin_add_${outcome}` : "hidden_content_admin_add_hide");
            if (!outcome) setIdle(btn, false);
          });
        }
        info.appendChild(name);
        info.appendChild(meta);
        info.appendChild(btn);
        card.appendChild(info);
        return card;
      };
      let searchTimer = null;
      let searchToken = 0;
      const showMessage = (text) => {
        const m = document.createElement("div");
        m.className = "je-hidden-management-empty";
        m.textContent = text;
        grid.replaceChildren(m);
      };
      const doSearch = async (q) => {
        const token = ++searchToken;
        const term = (q || "").trim();
        if (term.length < 2) {
          grid.replaceChildren(hint);
          return;
        }
        showMessage(JE.t("hidden_content_admin_add_searching"));
        const searchFailed = (source) => (error) => {
          console.warn(`${logPrefix} Admin add search (${source}) failed:`, error);
          return null;
        };
        const libP = JE.core.api.fetch(getApi().getUrl("/Items", {
          userId: getApi().getCurrentUserId(),
          searchTerm: term,
          IncludeItemTypes: "Movie,Series",
          Recursive: true,
          Limit: 24,
          EnableTotalRecordCount: false,
          Fields: "ProviderIds",
          ImageTypeLimit: 1,
          EnableImageTypes: "Primary"
        })).then((res) => {
          const items = export17(res).Items;
          if (!Array.isArray(items)) throw new Error("Invalid item list");
          return items.map(export3);
        }).catch(searchFailed("library"));
        const seerrApi = seerr.api;
        const seerrP = seerrApi && seerrApi.search ? seerrApi.search(term, 1, { throwOnError: true }).then(export5).then((res) => res.results).catch(searchFailed("Seerr")) : Promise.resolve([]);
        const libResult = await libP;
        if (token !== searchToken || !selection.current() || !overlay.isConnected) return;
        const libItems = libResult ?? [];
        const normalized = [];
        const listed = (itemId) => normalized.some((n) => export10(n, itemId));
        for (const r of libItems) {
          const tmdb = r.ProviderIds && (r.ProviderIds.Tmdb || r.ProviderIds.tmdb) || "";
          normalized.push({
            source: "library",
            itemId: r.Id || "",
            name: r.Name || "",
            type: r.Type || "",
            tmdbId: tmdb ? String(tmdb) : "",
            posterPath: "",
            year: r.ProductionYear || ""
          });
        }
        for (const own of JE.hiddenContent.getAllHiddenItems()) {
          const { itemId = "", name = "", type = "" } = own;
          if (!itemId || !["movie", "series"].includes(type.toLowerCase()) || !name.toLowerCase().includes(term.toLowerCase()) || listed(itemId)) continue;
          normalized.push({ source: "library", itemId, name, type, tmdbId: String(own.tmdbId ?? ""), posterPath: "", year: "" });
        }
        const failure = (text) => Object.assign(document.createElement("div"), { className: "je-hidden-management-empty", textContent: text });
        const missing = libResult ? [] : [failure(JE.t("hidden_content_admin_add_failed"))];
        const fromLibrary = normalized.length;
        if (missing.length || fromLibrary) grid.replaceChildren(...missing, ...normalized.map(buildResultCard));
        const seerrResult = await seerrP;
        if (token !== searchToken || !selection.current() || !overlay.isConnected) return;
        if (!seerrResult) missing.push(failure(JE.t("hidden_content_admin_add_seerr_failed")));
        for (const r of seerrResult ?? []) {
          if (r.mediaType !== "movie" && r.mediaType !== "tv") continue;
          const tmdbId = String(r.id), type = r.mediaType === "tv" ? "Series" : "Movie";
          const itemId = r.jellyfinMediaId || "";
          if (!libResult && !itemId) continue;
          if (listed(itemId) || normalized.some((n) => export11(n, tmdbId, type))) continue;
          normalized.push({
            source: itemId ? "library" : "seerr",
            itemId,
            name: r.title || r.name || "",
            type,
            tmdbId,
            posterPath: r.posterPath || r.poster_path || "",
            year: ((r.releaseDate || r.firstAirDate || "") + "").slice(0, 4)
          });
        }
        if (!normalized.length) {
          showMessage(missing.length ? missing.map((each) => each.textContent).join(" ") : JE.t("hidden_content_admin_add_none"));
          return;
        }
        if (!fromLibrary) grid.replaceChildren(...missing);
        else if (!seerrResult) grid.append(...missing.slice(-1));
        grid.append(...normalized.slice(fromLibrary).map(buildResultCard));
      };
      searchInput.addEventListener("input", () => {
        if (searchTimer) clearTimeout(searchTimer);
        searchTimer = setTimeout(() => doSearch(searchInput.value), 300);
      });
      const release = onDispose(JE, close);
      document.body.style.overflow = "hidden";
      document.documentElement.style.overflow = "hidden";
      document.body.appendChild(overlay);
      const releaseFocus = holdFocus(JE, panel, close);
      searchInput.focus();
    }
    Object.assign(internal, {
      maybeInitAdminFilter,
      onAdminUserChange,
      toOpaqueColor,
      applyAdminThemeVars,
      isCssColor,
      createAdminViewingBadge,
      handleUnhide,
      handleUnhideMany,
      openAdminAddModal
    });
  })();
})();
})();
//# sourceMappingURL=hidden-content-page-admin.js.map
