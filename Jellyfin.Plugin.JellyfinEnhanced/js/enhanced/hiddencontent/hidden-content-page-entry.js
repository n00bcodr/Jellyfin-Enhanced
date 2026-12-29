(() => {
"use strict";
(() => {
  // client/src/features/shared/live-feature.ts
  function liveFeature(JE, feature) {
    let started = false;
    return JE.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/src/features/shared/dom.ts
  function createCustomElement(tag, is) {
    const create = document.createElement;
    const element = create.call(document, tag, is);
    if (element.getAttribute("is") !== is) element.setAttribute("is", is);
    return element;
  }

  // client/src/features/shared/standalone-page.ts
  var pageHeading = () => document.querySelector(".headerLeft .pageTitle");
  var showsTitle = (name, heading = pageHeading()) => !!name && document.title === name && (!heading || heading.textContent === name);
  var DRAWER = ".mainDrawer-scrollContainer";
  var pluginPageLink = (page) => `a[is="emby-linkbutton"][data-itemid="Jellyfin.Plugin.JellyfinEnhanced.${page}"]`;
  var findPluginPageLink = (pluginPage) => document.querySelector(DRAWER)?.querySelector(pluginPageLink(pluginPage)) ?? null;
  function buildLink(page, open) {
    const item = createCustomElement("a", "emby-linkbutton");
    item.classList.add("navMenuOption", "lnkMediaFolder", "emby-button", page.link.className);
    item.href = "#";
    const icon = document.createElement("span");
    icon.className = "navMenuOptionIcon material-icons";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = page.link.icon;
    const label = document.createElement("span");
    label.className = "sectionName navMenuOptionText";
    label.textContent = page.link.title();
    item.append(icon, label);
    item.addEventListener("click", (event) => {
      event.preventDefault();
      open();
    });
    return item;
  }
  function retitle(view, title) {
    const before = view?.getAttribute("data-title");
    if (!view || !before || before === title) return;
    view.setAttribute("data-title", title);
    const heading = pageHeading();
    if (!showsTitle(before, heading)) return;
    document.title = title;
    if (heading) heading.textContent = title;
  }
  var listed = (page) => page.forPluginPages() && (!!findPluginPageLink(page.pluginPage) || !!document.querySelector(`a[data-plugin-pages][href$="/JellyfinEnhanced/${page.pluginPage}" i]`));
  var onPluginPages = (page) => page.forPluginPages() && !!findPluginPageLink(page.pluginPage);
  var hasAddress = (page) => page.enabled() && (page.opensBesideTab === true || !page.tabbed());
  var opensAtAddress = (page) => hasAddress(page) && !onPluginPages(page);
  async function openPage(JE, group, resolveShow, at = () => false) {
    const shown = await JE.loader?.openPage?.(group, resolveShow);
    const { hash, pathname } = window.location;
    if (shown === false && !resolveShow() && !(at({ hash: hash.replace(/\?.*/, ""), pathname }) && document.querySelector(".je-page-wait"))) JE.toast?.(JE.t?.("page_load_failed") ?? "", void 0, { failed: true });
  }
  function createPageEntry(JE, page, resolveShow) {
    const at = (url) => page.ownsAddress(url.hash, url.pathname);
    const open = () => {
      void openPage(JE, page.group, resolveShow, at);
    };
    function interceptNavigation(event) {
      const url = event instanceof HashChangeEvent && event.newURL ? new URL(event.newURL) : window.location;
      if (!page.intercepts?.(url.hash, url.pathname) || !opensAtAddress(page)) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      window.dispatchEvent(event instanceof PopStateEvent ? new PopStateEvent("je:popstate", { state: event.state }) : new Event("je:hashchange"));
      open();
    }
    const ownLink = () => document.querySelector(`.${page.link.className}`);
    const ownView = () => [...document.querySelectorAll(".page[data-url][data-title]")].find((view) => page.ownsAddress(view.getAttribute("data-url") ?? "", "")) ?? null;
    function placeLink() {
      if (!page.enabled() || page.tabbed() || listed(page)) {
        ownLink()?.remove();
        return;
      }
      if (ownLink()) return;
      const section = document.querySelector(".jellyfinEnhancedSection");
      if (!section) return;
      const item = buildLink(page, open);
      const approach = () => {
        JE.loader?.prefetch(page.group);
      };
      item.addEventListener("pointerenter", approach);
      item.addEventListener("focus", approach);
      const previous = (page.link.after ?? []).map((name) => section.querySelector(`.${name}`)).find(Boolean);
      section.insertBefore(item, previous?.nextSibling ?? null);
    }
    const leave = () => {
      if (at(window.location)) window.location.hash = "#/home";
    };
    return {
      words: true,
      enabled: () => hasAddress(page),
      start(undo) {
        undo(leave);
        undo(() => {
          ownLink()?.remove();
        });
        if (page.intercepts) for (const type of ["hashchange", "popstate"]) {
          window.addEventListener(type, interceptNavigation);
          undo(() => {
            window.removeEventListener(type, interceptNavigation);
          });
        }
        let arrival;
        const awaitPluginPages = () => {
          arrival?.unsubscribe();
          arrival = page.forPluginPages() && typeof PluginPages !== "undefined" ? JE.helpers?.onBodyMutation?.(`${page.watcher}-plugin-pages`, () => {
            if (!listed(page)) return;
            arrival?.unsubscribe();
            placeLink();
          }, { outsideCards: true }) : void 0;
        };
        undo(() => {
          arrival?.unsubscribe();
        });
        const place = () => {
          placeLink();
          awaitPluginPages();
        };
        undo(JE.helpers?.onSidebarRebuilt?.(page.watcher, `.${page.link.className}`, place));
        place();
        if (at(window.location) && opensAtAddress(page) && !JE.loader?.state()[page.group]) open();
        return (change) => {
          if (change.words) {
            ownLink()?.remove();
            retitle(ownView(), page.link.title());
          }
          place();
        };
      }
    };
  }

  // client/src/features/shared/tab-container.ts
  var KEEP_MS = 30 * 6e4;

  // client/src/features/hidden-content/host.ts
  var browser = window;
  if (!browser.JellyfinEnhanced || !browser.ApiClient) throw new Error("Hidden Content host unavailable");
  var host = { JellyfinEnhanced: browser.JellyfinEnhanced, Dashboard: browser.Dashboard };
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

  // client/src/features/hidden-content/standalone.ts
  function hiddenContentStandalone(JE) {
    const ownsAddress = (hash, path) => hash.startsWith("#/hidden-content") || path === "/hidden-content";
    return {
      group: "hidden-content-page",
      watcher: "hidden-content",
      logPrefix: "🪼 Jellyfin Enhanced: Hidden Content Page:",
      pluginPage: "HiddenContentPage",
      link: {
        className: "je-nav-hidden-content-item",
        icon: "visibility_off",
        title: () => JE.t("hidden_content_manage_title"),
        after: ["je-nav-calendar-item"]
      },
      // Switched off server-wide there is no JE.hiddenContent: the page has nothing to show then.
      enabled: () => !!JE.pluginConfig?.HiddenContentEnabled && !!JE.hiddenContent,
      tabbed: () => !!(JE.pluginConfig?.HiddenContentUseCustomTabs || JE.pluginConfig?.HiddenContentUseNativeTab),
      forPluginPages: () => !!JE.pluginConfig?.HiddenContentUsePluginPages,
      ownsAddress,
      intercepts: ownsAddress
    };
  }

  // client/src/features/hidden-content/hidden-content-page-entry.ts
  (function() {
    if (!installOnce(host.JellyfinEnhanced, "hidden-content-page-entry")) return;
    const JE = host.JellyfinEnhanced;
    const surface = registry(JE, "hiddenContentPage");
    const page = hiddenContentStandalone(JE);
    const start = liveFeature(JE, {
      name: "hidden-content-address",
      config: ["HiddenContentEnabled", "HiddenContentUseCustomTabs", "HiddenContentUseNativeTab", "HiddenContentUsePluginPages"],
      ...createPageEntry(JE, page, () => JE.hiddenContentPage?.showPage)
    });
    surface.initializeEntry = () => {
      if (!page.enabled()) return;
      surface.injectStyles();
      start();
    };
  })();
})();
})();
//# sourceMappingURL=hidden-content-page-entry.js.map
