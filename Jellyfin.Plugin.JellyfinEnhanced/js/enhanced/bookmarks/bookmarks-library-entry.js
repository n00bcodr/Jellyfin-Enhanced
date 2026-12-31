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

  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }

  // client/src/features/bookmarks/host.ts
  function bookmarksHost() {
    const host = window;
    const JE = host.JellyfinEnhanced;
    if (!JE) throw new Error("Bookmarks loaded before Jellyfin Enhanced");
    const ctx2 = featureContext("bookmarks", JE, {
      facades: ["bookmarks", "initializeBookmarks", "cleanupBookmarks"],
      internalSlots: ["bookmarksLibrary", "bookmarkLifetimes"],
      internalsObject: () => JE.internals ?? (JE.internals = {})
    });
    const getApi = () => {
      const api = host.ApiClient || host.ConnectionManager?.currentApiClient();
      if (!api) throw new Error("API client not available");
      return api;
    };
    return { ctx: ctx2, host, getApi };
  }

  // client/src/features/bookmarks/library-standalone.ts
  function libraryStandalone(JE) {
    const ownsAddress = (hash, path) => hash.startsWith("#/bookmarks") || path === "/bookmarks";
    return {
      group: "bookmarks-library",
      watcher: "bookmarks",
      logPrefix: "🪼 Jellyfin Enhanced: Bookmarks Library:",
      pluginPage: "BookmarksPage",
      link: {
        className: "je-nav-bookmarks-item",
        icon: "bookmarks",
        title: () => JE.t("bookmarks_library_title"),
        after: ["je-nav-hidden-content-item", "je-nav-calendar-item"]
      },
      enabled: () => !!JE.pluginConfig?.BookmarksEnabled,
      tabbed: () => !!(JE.pluginConfig?.BookmarksUseCustomTabs || JE.pluginConfig?.BookmarksUseNativeTab),
      forPluginPages: () => !!JE.pluginConfig?.BookmarksUsePluginPages,
      ownsAddress,
      intercepts: ownsAddress
    };
  }

  // client/src/features/bookmarks/library-entry.ts
  var READY_CHECK_MS = 100;
  function install(JE, own) {
    const start = liveFeature(JE, {
      name: "bookmarks-address",
      config: ["BookmarksEnabled", "BookmarksUseCustomTabs", "BookmarksUseNativeTab", "BookmarksUsePluginPages"],
      ...createPageEntry(JE, libraryStandalone(JE), () => own.bookmarksLibrary?.showPage)
    });
    function check() {
      if (!JE.userConfig) return false;
      start();
      return true;
    }
    function recommendationsDeferred() {
      const state = JE.loader?.state() ?? {};
      return !!state["recommendations-entry"] && !state.recommendations;
    }
    function init() {
      if (recommendationsDeferred() && check()) return;
      const timer = window.setInterval(() => {
        if (check()) window.clearInterval(timer);
      }, READY_CHECK_MS);
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
    else init();
  }
  var { ctx } = bookmarksHost();
  install(ctx.core, ctx.own);
})();
})();
//# sourceMappingURL=bookmarks-library-entry.js.map
