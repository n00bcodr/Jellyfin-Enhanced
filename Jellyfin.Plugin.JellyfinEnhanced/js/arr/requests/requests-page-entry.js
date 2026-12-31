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
  var pluginPageLink = (page2) => `a[is="emby-linkbutton"][data-itemid="Jellyfin.Plugin.JellyfinEnhanced.${page2}"]`;
  var findPluginPageLink = (pluginPage) => document.querySelector(DRAWER)?.querySelector(pluginPageLink(pluginPage)) ?? null;
  function buildLink(page2, open) {
    const item = createCustomElement("a", "emby-linkbutton");
    item.classList.add("navMenuOption", "lnkMediaFolder", "emby-button", page2.link.className);
    item.href = "#";
    const icon = document.createElement("span");
    icon.className = "navMenuOptionIcon material-icons";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = page2.link.icon;
    const label = document.createElement("span");
    label.className = "sectionName navMenuOptionText";
    label.textContent = page2.link.title();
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
  var listed = (page2) => page2.forPluginPages() && (!!findPluginPageLink(page2.pluginPage) || !!document.querySelector(`a[data-plugin-pages][href$="/JellyfinEnhanced/${page2.pluginPage}" i]`));
  var onPluginPages = (page2) => page2.forPluginPages() && !!findPluginPageLink(page2.pluginPage);
  var hasAddress = (page2) => page2.enabled() && (page2.opensBesideTab === true || !page2.tabbed());
  var opensAtAddress = (page2) => hasAddress(page2) && !onPluginPages(page2);
  async function openPage(JE2, group, resolveShow, at = () => false) {
    const shown = await JE2.loader?.openPage?.(group, resolveShow);
    const { hash, pathname } = window.location;
    if (shown === false && !resolveShow() && !(at({ hash: hash.replace(/\?.*/, ""), pathname }) && document.querySelector(".je-page-wait"))) JE2.toast?.(JE2.t?.("page_load_failed") ?? "", void 0, { failed: true });
  }
  function createPageEntry(JE2, page2, resolveShow) {
    const at = (url) => page2.ownsAddress(url.hash, url.pathname);
    const open = () => {
      void openPage(JE2, page2.group, resolveShow, at);
    };
    function interceptNavigation(event) {
      const url = event instanceof HashChangeEvent && event.newURL ? new URL(event.newURL) : window.location;
      if (!page2.intercepts?.(url.hash, url.pathname) || !opensAtAddress(page2)) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      window.dispatchEvent(event instanceof PopStateEvent ? new PopStateEvent("je:popstate", { state: event.state }) : new Event("je:hashchange"));
      open();
    }
    const ownLink = () => document.querySelector(`.${page2.link.className}`);
    const ownView = () => [...document.querySelectorAll(".page[data-url][data-title]")].find((view) => page2.ownsAddress(view.getAttribute("data-url") ?? "", "")) ?? null;
    function placeLink() {
      if (!page2.enabled() || page2.tabbed() || listed(page2)) {
        ownLink()?.remove();
        return;
      }
      if (ownLink()) return;
      const section = document.querySelector(".jellyfinEnhancedSection");
      if (!section) return;
      const item = buildLink(page2, open);
      const approach = () => {
        JE2.loader?.prefetch(page2.group);
      };
      item.addEventListener("pointerenter", approach);
      item.addEventListener("focus", approach);
      const previous = (page2.link.after ?? []).map((name) => section.querySelector(`.${name}`)).find(Boolean);
      section.insertBefore(item, previous?.nextSibling ?? null);
    }
    const leave = () => {
      if (at(window.location)) window.location.hash = "#/home";
    };
    return {
      words: true,
      enabled: () => hasAddress(page2),
      start(undo) {
        undo(leave);
        undo(() => {
          ownLink()?.remove();
        });
        if (page2.intercepts) for (const type of ["hashchange", "popstate"]) {
          window.addEventListener(type, interceptNavigation);
          undo(() => {
            window.removeEventListener(type, interceptNavigation);
          });
        }
        let arrival;
        const awaitPluginPages = () => {
          arrival?.unsubscribe();
          arrival = page2.forPluginPages() && typeof PluginPages !== "undefined" ? JE2.helpers?.onBodyMutation?.(`${page2.watcher}-plugin-pages`, () => {
            if (!listed(page2)) return;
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
        undo(JE2.helpers?.onSidebarRebuilt?.(page2.watcher, `.${page2.link.className}`, place));
        place();
        if (at(window.location) && opensAtAddress(page2) && !JE2.loader?.state()[page2.group]) open();
        return (change) => {
          if (change.words) {
            ownLink()?.remove();
            retitle(ownView(), page2.link.title());
          }
          place();
        };
      }
    };
  }

  // client/src/host/context.ts
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/generated-shared/stub/client/src/features/downloads/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/downloads/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "downloadsHost");

  // client/src/features/downloads/standalone.ts
  function downloadsStandalone(JE2) {
    const ownsAddress = (hash, path) => hash === "#/downloads" || path === "/downloads";
    return {
      group: "requests-page",
      watcher: "downloads",
      logPrefix: "🪼 Jellyfin Enhanced: Requests Page:",
      pluginPage: "DownloadsPage",
      link: { className: "je-nav-downloads-item", icon: "download", title: () => JE2.t("requests_requests") || "Requests" },
      enabled: () => !!JE2.pluginConfig?.DownloadsPageEnabled,
      tabbed: () => !!(JE2.pluginConfig?.DownloadsUseCustomTabs || JE2.pluginConfig?.DownloadsUseNativeTab),
      forPluginPages: () => !!JE2.pluginConfig?.DownloadsUsePluginPages,
      opensBesideTab: true,
      ownsAddress,
      intercepts: ownsAddress
    };
  }

  // client/src/features/downloads/page-entry.ts
  var { JE, P, ctx } = export0();
  var page = downloadsStandalone(JE);
  var start = liveFeature(JE, {
    name: "requests-address",
    config: ["DownloadsPageEnabled", "DownloadsUseCustomTabs", "DownloadsUseNativeTab", "DownloadsUsePluginPages"],
    ...createPageEntry(JE, page, () => ctx.own.downloadsPage?.showPage)
  });
  P.initializeEntry = () => {
    if (!page.enabled()) return;
    P.injectStyles(false);
    start();
  };
})();
})();
//# sourceMappingURL=requests-page-entry.js.map
