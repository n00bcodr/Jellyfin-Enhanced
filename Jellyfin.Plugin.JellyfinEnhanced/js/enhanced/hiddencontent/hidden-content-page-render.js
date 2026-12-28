(() => {
"use strict";
(() => {
  // client/src/features/shared/tab-container.ts
  var isHomeAddress = (hash) => /^(?:#!?\/home(?:\.html)?(?:[?#].*)?)?$/.test(hash);
  var KEEP_MS = 30 * 6e4;

  // client/src/host/context.ts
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
  var export14 = /* @__PURE__ */ sharedExport(shared, "newestFirst");
  var export15 = /* @__PURE__ */ sharedExport(shared, "normalizeId");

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

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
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
  var pageHeaderHtml = (title, actions = "") => `<div class="je-page-topbar">${titleHtml(title)}<div class="je-page-actions">${actions}</div></div>`;
  function elementOf(markup) {
    const template = document.createElement("template");
    template.innerHTML = markup;
    return template.content.firstElementChild;
  }
  function pageHeader(title, ...actions) {
    const row = elementOf(pageHeaderHtml(title));
    row.lastElementChild?.append(...actions);
    return row;
  }
  function errorStateHtml(text, retryLabel, retryAttrs = "") {
    ensurePageChromeCss();
    const button = retryLabel ? `<div><button type="button" ${retryAttrs}>${escapeHtml(retryLabel)}</button></div>` : "";
    return `<div class="je-page-state" role="alert">${escapeHtml(text)}${button}</div>`;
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

  // client/src/features/shared/question.css
  var question_default = ".je-question {\n  position: fixed;\n  inset: 0;\n  z-index: 1000001; /* over Jellyfin's own windows (999999): a menu can still be open or closing */\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  background: rgba(0, 0, 0, .75);\n}\n.je-question-box {\n  box-sizing: border-box;\n  width: 90%;\n  max-width: 480px;\n  max-height: 85vh;\n  overflow-y: auto;\n  padding: 24px;\n  border-radius: 12px;\n  background: #181818;\n  color: #fff;\n  box-shadow: 0 8px 32px rgba(0, 0, 0, .8);\n}\n.je-question-title { margin: 0 0 12px; font-size: 20px; font-weight: 600; }\n.je-question-text { margin: 0; color: #ccc; line-height: 1.5; }\n.je-question-answers { display: flex; flex-wrap: wrap; gap: 12px; justify-content: flex-end; margin-top: 24px; }\n.je-question-answers button {\n  padding: 10px 20px;\n  border: 1px solid rgba(255, 255, 255, .2);\n  border-radius: 6px;\n  background: rgba(255, 255, 255, .08);\n  color: #fff;\n  font: inherit;\n  cursor: pointer;\n}\n.je-question-answers button:hover { background: rgba(255, 255, 255, .15); }\n.je-question-answers button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }\n.je-question-answers .je-question-yes { background: #b3261e; border-color: #b3261e; }\n.je-question-answers .je-question-yes:hover { background: #c9372e; }\n";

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

  // client/src/features/shared/damaged-list.ts
  async function offerAnew(JE, startAnew, hold = holdHere(JE), why = "") {
    if (!await ask(JE, { text: `${why} ${JE.t("start_anew_confirm")}`.trim(), accept: JE.t("start_anew") }, hold)) return false;
    const done = await startAnew();
    if (!done) JE.toast?.(JE.t("start_anew_failed"), 5e3, { failed: true });
    return done;
  }
  function damagedNotice(JE, text, startAnew, hold) {
    const notice = document.createElement("div");
    notice.className = "je-damaged-list";
    notice.innerHTML = errorStateHtml(text, JE.t("start_anew"));
    notice.querySelector("button")?.addEventListener("click", (event) => {
      void press(event.currentTarget);
    });
    async function press(button) {
      await offerAnew(JE, () => {
        setIdle(button, true);
        return startAnew();
      }, hold);
      setIdle(button, false);
    }
    return notice;
  }

  // client/src/features/hidden-content/page-model.ts
  var offeredUsers = ({ adminUsers, knownAdminUsers }) => adminUsers ?? knownAdminUsers ?? [];
  var asGuardedNow = (url, changedAt) => changedAt ? `${url}${url.includes("?") ? "&" : "?"}_sbcb=${changedAt}` : url;

  // client/src/features/hidden-content/hidden-content-page-render.ts
  (function() {
    if (!installOnce(host.JellyfinEnhanced, "hidden-content-page-render")) return;
    "use strict";
    const JE = host.JellyfinEnhanced;
    const internal = registry(JE, "hiddenContentPage");
    const hiddenList = registry(JE, "hiddenContent");
    const {
      state,
      scopeBadgeText,
      showUnhideConfirmation,
      handleUnhide,
      handleUnhideMany,
      maybeInitAdminFilter,
      onAdminUserChange,
      toOpaqueColor,
      applyAdminThemeVars,
      isCssColor,
      createAdminViewingBadge,
      openAdminAddModal,
      createGroupCard,
      setGroupOpen,
      createSection
    } = internal;
    const createPageContainer = (...args) => internal.createPageContainer(...args);
    function createToolbar() {
      const toolbar = document.createElement("div");
      toolbar.className = "je-hidden-content-toolbar";
      const searchInput = document.createElement("input");
      searchInput.type = "text";
      searchInput.className = "je-hidden-content-page-search";
      searchInput.placeholder = JE.t("hidden_content_manage_search") || "Search hidden items...";
      searchInput.value = state.searchQuery;
      toolbar.appendChild(searchInput);
      const scopedToggle = document.createElement("button");
      scopedToggle.className = "je-hidden-scoped-filter" + (state.scopedOnly ? " active" : "");
      scopedToggle.setAttribute("aria-pressed", String(state.scopedOnly));
      scopedToggle.textContent = JE.t("hidden_content_scope_filter_button");
      toolbar.appendChild(scopedToggle);
      const unhideAllBtn = document.createElement("button");
      unhideAllBtn.className = "je-hidden-content-page-unhide-all";
      unhideAllBtn.textContent = JE.t("hidden_content_clear_all");
      toolbar.appendChild(unhideAllBtn);
      placeAdminControls(toolbar);
      return { element: toolbar, searchInput, scopedToggle, unhideAllBtn };
    }
    function placeAdminControls(toolbar) {
      toolbar.querySelectorAll(".je-hidden-admin-user-filter, .je-hidden-admin-edit-toggle, .je-hidden-admin-add-btn").forEach((control) => {
        control.remove();
      });
      if (JE.pluginConfig?.HiddenContentAdmin === false || state.adminIsAdmin !== true || !offeredUsers(state).length) return;
      const selection = selectionLease(JE), controls = [];
      const users = document.createElement("select");
      users.className = "je-hidden-admin-user-filter";
      users.setAttribute("aria-label", JE.t("hidden_content_admin_select_user"));
      users.replaceChildren(...userOptions());
      users.addEventListener("change", () => {
        const { value } = users;
        try {
          users.blur();
        } catch (_) {
        }
        setTimeout(() => {
          if (selection.current()) onAdminUserChange(value);
        }, 0);
      });
      controls.push(users);
      if (state.selectedAdminUserId) {
        const edit = document.createElement("button");
        edit.className = "je-hidden-admin-edit-toggle" + (state.adminEditMode ? " active" : "");
        edit.textContent = JE.t(state.adminEditMode ? "hidden_content_admin_done" : "hidden_content_admin_edit");
        edit.addEventListener("click", () => {
          state.adminEditMode = !state.adminEditMode;
          renderPage();
        });
        controls.push(edit);
        if (state.adminEditMode) {
          const add = document.createElement("button");
          add.className = "je-hidden-admin-add-btn";
          add.textContent = JE.t("hidden_content_admin_add");
          add.addEventListener("click", () => openAdminAddModal());
          controls.push(add);
        }
      }
      toolbar.querySelector(".je-hidden-content-page-unhide-all")?.before(...controls);
    }
    function userOptions() {
      const tv = JE.themer?.getThemeVariables() ?? {};
      const color = isCssColor(tv.textColor) ? tv.textColor : "#ffffff", background = toOpaqueColor(tv.secondaryBg) || toOpaqueColor(tv.panelBg) || "#1f1f23";
      const option = (value, text) => {
        const made = document.createElement("option");
        made.value = value;
        made.textContent = text;
        made.selected = value === (state.selectedAdminUserId ?? "");
        Object.assign(made.style, { backgroundColor: background, color });
        return made;
      };
      return [
        option("", JE.t("hidden_content_admin_view_own")),
        ...offeredUsers(state).map((user) => option(user.userId, `${user.userName} (${user.unreadable ? "?" : user.count})`))
      ];
    }
    function offerUsers() {
      const container = shown?.container;
      if (!shown || !container?.isConnected || state.selectedAdminUserId || shown.list !== ownList()) {
        renderPage();
        return;
      }
      shown.users = state.adminUsers;
      const toolbar = container.querySelector(".je-hidden-content-toolbar"), users = toolbar?.querySelector(".je-hidden-admin-user-filter");
      if (!toolbar || users && document.activeElement === users) return;
      if (!users || !offeredUsers(state).length) {
        placeAdminControls(toolbar);
        return;
      }
      const said = [...users.options].map((each) => each.text).join("\n"), now = userOptions();
      if (now.map((each) => each.text).join("\n") !== said) users.replaceChildren(...now);
    }
    function partitionItems(filtered) {
      const movies = [];
      const seriesRelated = [];
      const scopedMovies = [];
      const castActors = [];
      for (const item of filtered) {
        if (item.type === "Person") {
          castActors.push(item);
        } else if (item.type === "Series" || item.type === "Episode" || item.type === "Season") {
          seriesRelated.push(item);
        } else if (item.hideScope && item.hideScope !== "global") {
          scopedMovies.push(item);
        } else {
          movies.push(item);
        }
      }
      return { movies, seriesRelated, scopedMovies, castActors };
    }
    let cards = { view: "", made: /* @__PURE__ */ new Map() };
    let stopGrids = [];
    const isReadOnly = () => !!state.selectedAdminUserId && !state.adminEditMode;
    function cardFor(key, make) {
      let card = cards.made.get(key);
      if (!card) {
        card = make();
        if (isReadOnly()) stripUnhideControls(card);
        if (state.guardChangedAt) for (const poster of card.querySelectorAll('img[src*="/Items/"]')) poster.src = asGuardedNow(poster.src, state.guardChangedAt);
        cards.made.set(key, card);
      }
      card.classList.remove("je-hidden-item-removing");
      for (const part of [card, ...card.querySelectorAll(".je-hidden-group-item")]) part.style.opacity = "";
      return card;
    }
    const itemKey = (item) => JSON.stringify(item);
    function addSection(list, name, entries, make, atLeast, expandAll) {
      if (entries.length === 0) return;
      const grid = document.createElement("div");
      grid.className = "je-hidden-content-page-grid";
      const section = createSection(name, grid, expandAll);
      section.dataset.section = name;
      const above = list.querySelectorAll('.je-hidden-content-page-grid > :not([aria-hidden="true"])').length;
      list.appendChild(section);
      stopGrids.push(growList(grid, entries, make, { step: 24, first: above < 24 ? 24 : 6, atLeast }));
    }
    function createMovieCard(item) {
      const card = JE.hiddenContent.createItemCard(item);
      if (item.hideScope && item.hideScope !== "global") {
        const infoDiv = card.querySelector(".je-hidden-item-meta");
        if (infoDiv) {
          const badge = document.createElement("span");
          badge.className = "je-hidden-scoped-badge";
          badge.style.marginLeft = "6px";
          badge.textContent = scopeBadgeText(item.hideScope);
          infoDiv.appendChild(badge);
        }
      }
      attachUnhideHandler(card, item);
      return card;
    }
    function showKey(item) {
      const isSeries = item.type === "Series";
      const id = export15(isSeries ? item.itemId : item.seriesId);
      if (id) return `id:${id}`;
      if (isSeries && item.tmdbId) return `tmdb:${item.tmdbId}`;
      return `name:${(isSeries ? "" : item.seriesName) || item.name || ""}`;
    }
    function groupByShow(seriesRelated) {
      const showGroups = /* @__PURE__ */ new Map();
      for (const item of seriesRelated) {
        const key = showKey(item), isSeries = item.type === "Series";
        let group = showGroups.get(key);
        if (!group) {
          group = {
            seriesName: (isSeries ? "" : item.seriesName) || item.name || JE.t("hidden_content_unknown_show"),
            seriesId: (isSeries ? item.itemId : item.seriesId) || "",
            items: []
          };
          showGroups.set(key, group);
        }
        group.items.push(item);
      }
      return [...showGroups];
    }
    function addShows(list, seriesRelated, atLeast) {
      const isOpen = (key) => state.openGroups.get(key) ?? state.groupsOpen;
      const drawn = /* @__PURE__ */ new Map();
      addSection(list, "hidden_content_group_series", groupByShow(seriesRelated), ([key, group]) => {
        const card = cardFor(JSON.stringify(group), () => createGroupCard(group, {
          open: isOpen(key),
          onToggle: (open) => {
            state.openGroups.set(key, open);
          },
          finish: (rows) => {
            if (isReadOnly()) stripUnhideControls(rows);
          }
        }));
        setGroupOpen(card, isOpen(key));
        drawn.set(key, card);
        return card;
      }, atLeast, {
        open: state.groupsOpen,
        toggle: (open) => {
          state.groupsOpen = open;
          state.openGroups.clear();
          for (const card of drawn.values()) setGroupOpen(card, open);
        }
      });
    }
    let shown = null;
    const ownList = () => hiddenList.getHiddenData().items;
    function showsNow(container) {
      return !!JE.hiddenContent && !!shown && shown.container === container && container.firstChild !== null && !state.selectedAdminUserId && JE.hiddenContent.isLoadOk() && shown.users === state.adminUsers && shown.token === state.adminLoadToken && shown.list === ownList();
    }
    let asking = null;
    function loadList(container) {
      const selection = selectionLease(JE);
      container.replaceChildren(JE.core.ui.skeletonGrid(4, { minWidth: "100%", height: "3em", label: JE.t("hidden_content_admin_loading") }));
      asking ?? (asking = JE.hiddenContent.refresh().finally(() => {
        asking = null;
      }));
      void asking.then(() => {
        if (!selection.current() || JE.hiddenContent.isLoadOk()) return;
        if (hiddenList.isDamaged()) {
          container.replaceChildren(damagedNotice(JE, JE.t("hidden_content_damaged"), hiddenList.startAnew));
          return;
        }
        container.innerHTML = errorStateHtml(JE.t("hidden_content_admin_load_error"), JE.t("discovery_retry"));
        container.querySelector("button")?.addEventListener("click", () => {
          loadList(container);
        });
      });
    }
    function renderPage(targetContainer) {
      let container;
      if (targetContainer) {
        state._customTabContainer = targetContainer;
        container = targetContainer;
      } else if (state._customTabContainer && document.contains(state._customTabContainer) && window.location.hash.indexOf("userpluginsettings") === -1) {
        container = state._customTabContainer;
      } else {
        state._customTabContainer = null;
        const page = createPageContainer();
        container = document.getElementById("je-hidden-content-container");
        if (!page || !container) return;
      }
      shown = null;
      if (!JE.hiddenContent) {
        container.replaceChildren();
        return;
      }
      if (!state.selectedAdminUserId && !JE.hiddenContent.isLoadOk()) {
        loadList(container);
        return;
      }
      applyAdminThemeVars(container);
      maybeInitAdminFilter();
      if (state.selectedAdminUserId && Array.isArray(state.adminUsers) && !state.adminUsers.some((u) => u.userId === state.selectedAdminUserId)) {
        if (state.selectedAdminUserId) state.adminLoadToken++;
        state.selectedAdminUserId = null;
        state.adminEditMode = false;
        state.adminItems = null;
        state.adminItemsUserId = null;
        state.adminUserName = "";
      }
      if (JE.pluginConfig && JE.pluginConfig.HiddenContentAdmin === false) {
        state.adminEditMode = false;
        if (state.selectedAdminUserId) state.adminLoadToken++;
        state.selectedAdminUserId = null;
        state.adminItems = null;
        state.adminItemsUserId = null;
        state.adminUserName = "";
        state.adminLoadError = false;
      }
      const viewingOther = !!state.selectedAdminUserId;
      const adminReady = viewingOther && state.adminItemsUserId === state.selectedAdminUserId;
      const allItems = viewingOther ? adminReady ? state.adminItems || [] : [] : JE.hiddenContent.getAllHiddenItems();
      const newest = export14([...allItems]);
      const view = JSON.stringify([JE.session?.getEpoch(), state.selectedAdminUserId, state.adminEditMode, state.adminLoadToken, state.guardChangedAt]);
      if (cards.view !== view) cards = { view, made: /* @__PURE__ */ new Map() };
      const typing = container.querySelector(".je-hidden-content-page-search");
      const selected = typing && document.activeElement === typing ? [typing.selectionStart, typing.selectionEnd] : null;
      const CONTROLS2 = "button, a[href]", place = [...container.querySelectorAll(CONTROLS2)].findIndex((control) => control === document.activeElement);
      const had = new Map([...container.querySelectorAll("[data-section]")].map((section) => [section.dataset.section, drawnCards(section.querySelector(".je-hidden-content-page-grid"))]));
      container.replaceChildren();
      container.appendChild(pageHeader(
        { title: JE.t("hidden_content_manage_title"), icon: "visibility_off", count: allItems.length },
        ...viewingOther ? [createAdminViewingBadge()] : []
      ));
      const toolbar = createToolbar();
      container.appendChild(toolbar.element);
      const list = document.createElement("div");
      container.appendChild(list);
      let listed = null;
      const drawList = (atLeast = /* @__PURE__ */ new Map()) => {
        const searchQuery = state.searchQuery.toLowerCase();
        const filtered = newest.filter((i) => (!searchQuery || i.name?.toLowerCase().includes(searchQuery) || i.seriesName?.toLowerCase().includes(searchQuery)) && (!state.scopedOnly || i.hideScope && i.hideScope !== "global"));
        if (listed?.length === filtered.length && filtered.every((item, index) => item === listed?.[index])) return;
        listed = filtered;
        stopGrids.forEach((stop) => stop());
        stopGrids = [];
        list.replaceChildren();
        if (filtered.length > 0) {
          const { movies, seriesRelated, scopedMovies, castActors } = partitionItems(filtered);
          const room = (name) => atLeast.get(name) ?? 0;
          addSection(list, "hidden_content_group_movies", [...movies, ...scopedMovies], (item) => cardFor(itemKey(item), () => createMovieCard(item)), room("hidden_content_group_movies"));
          addShows(list, seriesRelated, room("hidden_content_group_series"));
          addSection(list, "hidden_content_group_cast", castActors, (item) => cardFor(itemKey(item), () => {
            const card = JE.hiddenContent.createItemCard(item);
            attachUnhideHandler(card, item);
            return card;
          }), room("hidden_content_group_cast"));
          return;
        }
        if (viewingOther && state.adminLoadError) {
          list.innerHTML = errorStateHtml(JE.t("hidden_content_admin_load_error"), JE.t("discovery_retry"));
          list.querySelector("button")?.addEventListener("click", () => onAdminUserChange(state.selectedAdminUserId));
          return;
        }
        const emptyDiv = document.createElement("div");
        emptyDiv.className = "je-hidden-content-page-empty";
        if (viewingOther && !adminReady) {
          emptyDiv.append(JE.core.ui.skeletonGrid(4, { minWidth: "100%", height: "3em", label: JE.t("hidden_content_admin_loading") }));
        } else {
          emptyDiv.textContent = JE.t("hidden_content_manage_empty");
        }
        list.appendChild(emptyDiv);
      };
      drawList(had);
      let typed = 0;
      toolbar.searchInput.addEventListener("input", () => {
        state.searchQuery = toolbar.searchInput.value;
        const letter = ++typed, draw = () => {
          if (letter === typed && list.isConnected) drawList();
        };
        if (JE.core.dom) JE.core.dom.afterNextPaint(draw);
        else draw();
      });
      if (selected) {
        toolbar.searchInput.focus();
        toolbar.searchInput.setSelectionRange(...selected);
      } else if (place >= 0) {
        const controls = container.querySelectorAll(CONTROLS2);
        controls[Math.min(place, controls.length - 1)]?.focus({ preventScroll: true });
      }
      toolbar.scopedToggle.addEventListener("click", () => {
        state.scopedOnly = !state.scopedOnly;
        toolbar.scopedToggle.classList.toggle("active", state.scopedOnly);
        toolbar.scopedToggle.setAttribute("aria-pressed", String(state.scopedOnly));
        state.groupsOpen = state.scopedOnly;
        state.openGroups.clear();
        listed = null;
        drawList();
      });
      if (viewingOther && !state.adminEditMode) {
        toolbar.unhideAllBtn.style.display = "none";
      } else {
        toolbar.unhideAllBtn.addEventListener("click", () => {
          showUnhideConfirmation(JE.t("hidden_content_clear_confirm") || "Unhide all items?", () => {
            if (viewingOther) {
              handleUnhideMany((state.adminItems || []).map((it) => it._key || it.itemId || ""));
            } else {
              JE.hiddenContent.unhideAll();
            }
          });
        });
      }
      if (!viewingOther) shown = { container, list: ownList(), users: state.adminUsers, token: state.adminLoadToken };
    }
    function stripUnhideControls(container) {
      container.querySelectorAll(
        ".je-hidden-item-unhide, .je-hidden-group-unhide, .je-hidden-group-item-unhide, .je-hidden-group-unhide-all"
      ).forEach((btn) => btn.remove());
    }
    function attachUnhideHandler(card, item) {
      const selection = selectionLease(JE);
      const unhideBtn = card.querySelector(".je-hidden-item-unhide");
      if (unhideBtn) {
        unhideBtn.addEventListener("click", () => {
          showUnhideConfirmation(JE.t("hidden_content_unhide_confirm") || "Unhide this item?", () => {
            if (!selection.current()) return;
            card.classList.add("je-hidden-item-removing");
            handleUnhide(item._key || item.itemId || "");
          }, item.name || JE.t("hidden_content_item"));
        });
      }
    }
    function sayAgain(container) {
      cards = { view: "", made: /* @__PURE__ */ new Map() };
      if (container?.hasChildNodes()) renderPage(container);
    }
    Object.assign(internal, { renderPage, offerUsers, showsNow, sayAgain });
  })();
})();
})();
//# sourceMappingURL=hidden-content-page-render.js.map
