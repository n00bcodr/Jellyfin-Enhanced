(() => {
"use strict";
(() => {
  // client/src/features/shared/live-feature.ts
  function liveFeature(JE2, feature) {
    let started = false;
    return JE2.live?.switched(feature) ?? (() => {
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
  async function openPage(JE2, group, resolveShow, at = () => false) {
    const shown = await JE2.loader?.openPage?.(group, resolveShow);
    const { hash, pathname } = window.location;
    if (shown === false && !resolveShow() && !(at({ hash: hash.replace(/\?.*/, ""), pathname }) && document.querySelector(".je-page-wait"))) JE2.toast?.(JE2.t?.("page_load_failed") ?? "", void 0, { failed: true });
  }
  function createPageEntry(JE2, page, resolveShow) {
    const at = (url) => page.ownsAddress(url.hash, url.pathname);
    const open = () => {
      void openPage(JE2, page.group, resolveShow, at);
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
        JE2.loader?.prefetch(page.group);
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
          arrival = page.forPluginPages() && typeof PluginPages !== "undefined" ? JE2.helpers?.onBodyMutation?.(`${page.watcher}-plugin-pages`, () => {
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
        undo(JE2.helpers?.onSidebarRebuilt?.(page.watcher, `.${page.link.className}`, place));
        place();
        if (at(window.location) && opensAtAddress(page) && !JE2.loader?.state()[page.group]) open();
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

  // client/src/features/seerr/host-discovery.ts
  function discoveryHost() {
    const host = window;
    const JE2 = host.JellyfinEnhanced ?? (host.JellyfinEnhanced = {});
    return { JE: JE2, api: () => host.ApiClient };
  }
  var discoveryContexts = /* @__PURE__ */ new WeakMap();
  function discoveryContext(JE2) {
    let ctx = discoveryContexts.get(JE2);
    if (!ctx) {
      ctx = featureContext("seerr", JE2, {
        internalSlots: ["recommendationsPage"],
        internalsObject: () => JE2.internals ?? (JE2.internals = {})
      });
      discoveryContexts.set(JE2, ctx);
    }
    return ctx;
  }
  function translate(JE2, key, params) {
    return JE2.t?.(key, params) ?? key;
  }

  // client/src/features/seerr/recommendations/stage.ts
  var LOG_PREFIX = "🪼 Jellyfin Enhanced: Recommendations:";
  var isPageHash = (hash) => /^#\/recommendations(?:\?[^#]*)?(?:#.*)?$/.test(String(hash || ""));
  function recommendationsHost() {
    const { JE: JE2 } = discoveryHost();
    const own = discoveryContext(JE2).own;
    return { JE: JE2, P: own.recommendationsPage ?? (own.recommendationsPage = {}) };
  }

  // client/src/features/seerr/recommendations/standalone.ts
  function recommendationsStandalone(JE2) {
    return {
      group: "recommendations",
      watcher: "recommendations",
      logPrefix: LOG_PREFIX,
      pluginPage: "RecommendationsPage",
      link: { className: "je-nav-recommendations-item", icon: "auto_awesome", title: () => translate(JE2, "recommendations_title") },
      enabled: () => !!JE2.pluginConfig?.RecommendationsPageEnabled,
      tabbed: () => !!(JE2.pluginConfig?.RecommendationsUseCustomTabs || JE2.pluginConfig?.RecommendationsUseNativeTab),
      // (The server does not tell pages: that plugin's own list says so.)
      forPluginPages: () => JE2.pluginConfig?.RecommendationsUsePluginPages !== false,
      opensBesideTab: true,
      ownsAddress: (hash) => isPageHash(hash)
    };
  }

  // client/src/features/seerr/recommendations/recommendations-entry.ts
  var { JE } = recommendationsHost();
  var start = liveFeature(JE, {
    name: "recommendations-address",
    config: ["RecommendationsPageEnabled", "RecommendationsUseCustomTabs", "RecommendationsUseNativeTab", "RecommendationsUsePluginPages"],
    ...createPageEntry(JE, recommendationsStandalone(JE), () => JE.recommendationsPage?.showPage)
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
})();
//# sourceMappingURL=recommendations-entry.js.map
