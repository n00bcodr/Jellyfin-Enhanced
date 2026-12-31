(() => {
"use strict";
(() => {
  // client/src/features/shared/tab-container.ts
  var isHomeAddress = (hash) => /^(?:#!?\/home(?:\.html)?(?:[?#].*)?)?$/.test(hash);
  var KEEP_MS = 30 * 6e4;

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

  // client/src/features/hidden-content/hidden-content-page-state.ts
  (function() {
    if (!installOnce(host.JellyfinEnhanced, "hidden-content-page-state")) return;
    "use strict";
    const JE = host.JellyfinEnhanced;
    const internal = registry(JE, "hiddenContentPage");
    const state = {
      pageVisible: false,
      previousPage: null,
      searchQuery: "",
      scopedOnly: false,
      groupsOpen: false,
      openGroups: /* @__PURE__ */ new Map(),
      locationSignature: null,
      locationTimer: null,
      _customTabContainer: null,
      // Admin cross-user view: an admin can view another user's hidden content
      // read-only via a toolbar dropdown. All of these stay inert/empty for non-admins.
      adminIsAdmin: null,
      // tri-state: null = not yet resolved, then true/false (false only when authoritative)
      adminUsers: null,
      // cached dropdown list: [{ userId, userName, count }]; null = needs (re)fetch
      knownAdminUsers: null,
      adminUsersLoading: null,
      // guards against concurrent user-list fetches
      selectedAdminUserId: null,
      // null = viewing own list; otherwise the target user's N-id
      adminEditMode: false,
      // when viewing another user, allow editing (unhiding) their items
      adminUserName: "",
      // display name of the selected user (for the header badge)
      adminItems: null,
      // cached hidden items for the selected user
      adminItemsUserId: null,
      // which user adminItems belongs to (guards against showing stale items)
      adminLoadError: false,
      // true when the selected user's items failed to load (vs genuinely empty)
      adminLoadToken: 0,
      // increments per fetch so stale responses are ignored
      guardChangedAt: null
    };
    host.JellyfinEnhanced.session?.onUserChange("hidden-content-page", () => {
      state._customTabContainer?.replaceChildren();
      document.querySelectorAll("#je-hidden-content-container,#je-hidden-content-container-tab").forEach((el) => el.replaceChildren());
      state.searchQuery = "";
      state.scopedOnly = false;
      state.groupsOpen = false;
      state.openGroups.clear();
      state.adminIsAdmin = null;
      state.adminUsers = null;
      state.knownAdminUsers = null;
      state.adminUsersLoading = null;
      state.selectedAdminUserId = null;
      state.adminEditMode = false;
      state.adminUserName = "";
      state.adminItems = null;
      state.adminItemsUserId = null;
      state.adminLoadError = false;
      state.adminLoadToken++;
    });
    function scopeBadgeText(scope) {
      const s = (scope || "").toLowerCase();
      if (s === "continuewatching") return JE.t("hidden_content_scope_cw_label");
      if (s === "nextup") return JE.t("hidden_content_scope_nextup_label");
      if (s === "homesections") return JE.t("hidden_content_scope_homesections_label");
      return "";
    }
    function scopeUnhideText(scope) {
      if ((scope || "").toLowerCase() === "continuewatching") {
        return JE.t("hidden_content_add_back_to_cw");
      }
      return JE.t("hidden_content_unhide");
    }
    const POSTER_MAX_WIDTH = 300;
    function showUnhideConfirmation(message, onConfirm, itemName) {
      const token = selectionLease(JE);
      const originalConfirm = onConfirm;
      onConfirm = () => {
        if (token.current()) originalConfirm();
      };
      document.querySelector(".je-hide-confirm-overlay")?.remove();
      const overlay = document.createElement("div");
      overlay.className = "je-hide-confirm-overlay";
      const dialog = document.createElement("div");
      dialog.className = "je-hide-confirm-dialog";
      const title = document.createElement("h3");
      title.textContent = message;
      dialog.appendChild(title);
      if (itemName) {
        const body = document.createElement("p");
        body.textContent = itemName;
        dialog.appendChild(body);
      }
      const closeDialog = () => {
        release();
        overlay.remove();
        releaseFocus();
      };
      const buttons = document.createElement("div");
      buttons.className = "je-hide-confirm-buttons";
      const cancelBtn = document.createElement("button");
      cancelBtn.className = "je-hide-confirm-cancel";
      cancelBtn.textContent = JE.t("hidden_content_confirm_cancel") || "Cancel";
      cancelBtn.addEventListener("click", closeDialog);
      buttons.appendChild(cancelBtn);
      const confirmBtn = document.createElement("button");
      confirmBtn.className = "je-hide-confirm-hide";
      confirmBtn.textContent = JE.t("hidden_content_unhide") || "Unhide";
      confirmBtn.addEventListener("click", () => {
        closeDialog();
        onConfirm();
      });
      buttons.appendChild(confirmBtn);
      dialog.appendChild(buttons);
      overlay.appendChild(dialog);
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) closeDialog();
      });
      const release = onDispose(JE, closeDialog);
      document.body.appendChild(overlay);
      const releaseFocus = holdFocus(JE, dialog, closeDialog);
    }
    Object.assign(internal, {
      state,
      scopeBadgeText,
      scopeUnhideText,
      POSTER_MAX_WIDTH,
      showUnhideConfirmation
    });
  })();
})();
})();
//# sourceMappingURL=hidden-content-page-state.js.map
