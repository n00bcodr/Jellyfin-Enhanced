(() => {
"use strict";
(() => {
  // client/src/features/settings-panel/back-step.ts
  var MARK = "jeSettings";
  var stateNow = () => {
    const state = window.history.state;
    return typeof state === "object" && state !== null ? state : {};
  };
  var depth = () => Number(Reflect.get(stateNow(), MARK)) || 0;
  var leaveSteps = (more = 0) => {
    if (depth() + more) window.history.go(-depth() - more);
  };

  // client/src/features/shared/panel-host.ts
  function panelHost() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new TypeError("Jellyfin Enhanced must load before the settings panel");
    return host.JellyfinEnhanced;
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

  // client/src/features/shared/dom.ts
  function createCustomElement(tag, is) {
    const create = document.createElement;
    const element = create.call(document, tag, is);
    if (element.getAttribute("is") !== is) element.setAttribute("is", is);
    return element;
  }

  // client/src/features/shared/open-settings.ts
  function openSettings(JE2) {
    const open = JE2.showEnhancedPanel;
    if (!open || open.jeAsked) return;
    open.jeAsked = !!open.jeLazyGroup;
    void Promise.resolve(JE2.showEnhancedPanel?.()).finally(() => {
      open.jeAsked = false;
    });
  }

  // client/src/features/shared/osd-playback.ts
  function activeOsdPage() {
    return Array.from(document.querySelectorAll("#videoOsdPage")).find((page) => !page.classList.contains("hide")) || null;
  }
  function osdElement(selector) {
    const page = activeOsdPage();
    if (page) return page.querySelector(selector);
    return document.getElementById("videoOsdPage") ? null : document.querySelector(selector);
  }

  // client/src/features/settings-panel/ui-entry-points.ts
  var openPanel = (JE2) => {
    pressOnce();
    clearTimeout(opening);
    opening = setTimeout(() => {
      openSettings(JE2);
    });
  };
  var opening;
  function installUiEntryPoints(JE2) {
    JE2.isVideoPage = () => window.location.hash.startsWith("#/video");
    JE2.isDetailsPage = () => window.location.hash.includes("/details?id=");
    JE2.addPluginMenuButton = () => {
      const addMenuButton = (sidebar) => {
        let jellyfinEnhancedSection = sidebar.querySelector(".jellyfinEnhancedSection");
        if (!jellyfinEnhancedSection) {
          jellyfinEnhancedSection = document.createElement("div");
          jellyfinEnhancedSection.className = "jellyfinEnhancedSection";
          jellyfinEnhancedSection.innerHTML = '<h3 class="sidebarHeader">Jellyfin Enhanced</h3>';
          const mediaSection = sidebar.querySelector(".libraryMenuOptions");
          if (mediaSection) {
            sidebar.insertBefore(jellyfinEnhancedSection, mediaSection);
          } else {
            sidebar.appendChild(jellyfinEnhancedSection);
          }
        }
        if (!jellyfinEnhancedSection.querySelector("#jellyfinEnhancedSettingsLink")) {
          const jellyfinEnhancedLink = createCustomElement("a", "emby-linkbutton");
          jellyfinEnhancedLink.classList.add("lnkMediaFolder", "navMenuOption", "emby-button");
          jellyfinEnhancedLink.href = "#";
          jellyfinEnhancedLink.id = "jellyfinEnhancedSettingsLink";
          jellyfinEnhancedLink.innerHTML = `
                    <span class="material-icons navMenuOptionIcon" aria-hidden="true">tune</span>
                    <span class="sectionName navMenuOptionText">${escapeHtml(JE2.t("panel_menu_link"))}</span>
                `;
          jellyfinEnhancedLink.addEventListener("click", (e) => {
            e.preventDefault();
            openPanel(JE2);
          });
          jellyfinEnhancedSection.appendChild(jellyfinEnhancedLink);
        }
      };
      const addMenuButtonDebounced = JE2.helpers.debounce(() => {
        if (document.getElementById("jellyfinEnhancedSettingsLink")) return;
        const sidebar = JE2.helpers.getSidebarContainer();
        if (sidebar && !sidebar.querySelector("#jellyfinEnhancedSettingsLink")) {
          addMenuButton(sidebar);
        }
      }, 300);
      let menuLink = null;
      JE2.helpers.onBodyMutation("ui-menu-button", () => {
        if (menuLink && menuLink.isConnected) return;
        menuLink = document.getElementById("jellyfinEnhancedSettingsLink");
        if (menuLink) return;
        addMenuButtonDebounced();
      }, { outsideCards: true });
    };
    JE2.addOsdSettingsButton = () => {
      if (osdElement("#enhancedSettingsBtn")) return;
      const controlsContainer = osdElement(".videoOsdBottom .buttons.focuscontainer-x");
      if (!controlsContainer) return;
      const nativeSettingsButton = controlsContainer.querySelector(".btnVideoOsdSettings");
      if (!nativeSettingsButton) return;
      const enhancedSettingsBtn = createCustomElement("button", "paper-icon-button-light");
      enhancedSettingsBtn.id = "enhancedSettingsBtn";
      enhancedSettingsBtn.classList.add("autoSize", "paper-icon-button-light");
      enhancedSettingsBtn.title = "Jellyfin Enhanced";
      enhancedSettingsBtn.innerHTML = '<span class="largePaperIconButton material-icons" aria-hidden="true">tune</span>';
      enhancedSettingsBtn.onclick = (e) => {
        e.stopPropagation();
        openPanel(JE2);
      };
      const parent = nativeSettingsButton.parentElement;
      if (!parent) throw new TypeError("The OSD settings button has no parent");
      parent.insertBefore(enhancedSettingsBtn, nativeSettingsButton);
    };
    JE2.addUserMenuLink = () => {
      const inject = () => {
        if (document.getElementById("jellyfinEnhancedUserMenuLink")) return;
        const settingsLink = document.querySelector('#app-user-menu a[href="#/mypreferencesmenu"]');
        if (!(settingsLink instanceof HTMLAnchorElement)) return;
        const link = settingsLink.cloneNode(true);
        if (!(link instanceof HTMLAnchorElement)) return;
        link.classList.remove("Mui-focusVisible");
        link.addEventListener("focus", () => {
          link.classList.add("Mui-focusVisible");
        });
        link.addEventListener("blur", () => {
          link.classList.remove("Mui-focusVisible");
        });
        link.id = "jellyfinEnhancedUserMenuLink";
        link.href = "#";
        const icon = link.querySelector("svg");
        if (icon) {
          const replacement = document.createElement("span");
          replacement.className = "material-icons";
          replacement.setAttribute("aria-hidden", "true");
          replacement.textContent = "tune";
          icon.replaceWith(replacement);
        }
        const text = link.querySelector(".MuiListItemText-primary");
        if (text) text.textContent = "Jellyfin Enhanced";
        link.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const backdrop = document.getElementById("app-user-menu")?.querySelector(":scope > .MuiBackdrop-root");
          if (backdrop instanceof HTMLElement) backdrop.click();
          openPanel(JE2);
        });
        settingsLink.insertAdjacentElement("afterend", link);
      };
      inject();
      JE2.helpers.onBodyMutation("user-menu-link", inject, { outsideCards: true });
    };
    let userPrefsViewHookInstalled = false;
    JE2.addUserPreferencesLink = () => {
      const addLinkToMenu = () => {
        const menuContainer = document.querySelector("#myPreferencesMenuPage:not(.hide) .verticalSection");
        if (!menuContainer) return false;
        if (document.querySelector("#jellyfinEnhancedUserPrefsLink")) return true;
        const enhancedLink = createCustomElement("a", "emby-linkbutton");
        enhancedLink.id = "jellyfinEnhancedUserPrefsLink";
        enhancedLink.setAttribute("data-ripple", "false");
        enhancedLink.href = "#";
        enhancedLink.classList.add("listItem-border", "emby-button");
        if (menuContainer.closest(".layout-tv")) enhancedLink.classList.add("show-focus");
        enhancedLink.style.display = "block";
        enhancedLink.style.padding = "0";
        enhancedLink.style.margin = "0";
        enhancedLink.innerHTML = `
                <div class="listItem">
                    <span class="material-icons listItemIcon listItemIcon-transparent tune" aria-hidden="true"></span>
                    <div class="listItemBody">
                        <div class="listItemBodyText">${escapeHtml(JE2.t("panel_menu_link_user_settings"))}</div>
                    </div>
                </div>
            `;
        enhancedLink.addEventListener("click", (e) => {
          e.preventDefault();
          openPanel(JE2);
        });
        menuContainer.appendChild(enhancedLink);
        return true;
      };
      if (addLinkToMenu()) return;
      if (userPrefsViewHookInstalled) return;
      userPrefsViewHookInstalled = true;
      JE2.core.navigation.onViewPage(() => {
        if (!addLinkToMenu()) JE2.core.dom.afterNextPaint(addLinkToMenu);
      });
    };
    const rename = (selector, key) => {
      for (const text of document.querySelectorAll(selector)) text.textContent = JE2.t(key);
    };
    JE2.live?.feature({
      name: "settings-menu-links",
      words: true,
      apply() {
        rename("#jellyfinEnhancedSettingsLink .navMenuOptionText", "panel_menu_link");
        rename("#jellyfinEnhancedUserPrefsLink .listItemBodyText", "panel_menu_link_user_settings");
      }
    });
  }
  var skipSteps = () => {
    if (!document.getElementById("jellyfin-enhanced-panel")) leaveSteps();
  };
  var JE = panelHost();
  skipSteps();
  JE.core.lifecycle?.register("settings-step").addListener(window, "popstate", skipSteps, true);
  installUiEntryPoints(JE);
})();
})();
//# sourceMappingURL=ui-entry-points.js.map
