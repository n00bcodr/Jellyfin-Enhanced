(() => {
"use strict";
(() => {
  // client/src/features/shared/panel-host.ts
  function panelHost() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new TypeError("Jellyfin Enhanced must load before the settings panel");
    return host.JellyfinEnhanced;
  }

  // client/src/features/hidden-content/settings/host.ts
  function registry(JE) {
    JE.internals = JE.internals || {};
    return JE.internals.enhancedUi = JE.internals.enhancedUi || {};
  }

  // client/src/features/shared/dom.ts
  function inputById(id) {
    const element = document.getElementById(id);
    return element instanceof HTMLInputElement ? element : null;
  }

  // client/src/features/hidden-content/settings/ui-panel-hidden-content.ts
  var HIDDEN_BUTTON_TOGGLES = [
    ["hiddenContentEnabledToggle", "enabled"],
    ["hiddenShowHideButtons", "showHideButtons"],
    ["hiddenShowButtonJellyseerr", "showButtonJellyseerr"],
    ["hiddenShowButtonLibrary", "showButtonLibrary"],
    ["hiddenShowButtonDetails", "showButtonDetails"],
    ["hiddenShowButtonCast", "showButtonCast"],
    ["hiddenExperimentalCollections", "experimentalHideCollections"]
  ];
  var HIDDEN_SURFACE_TOGGLES = [
    ["hiddenFilterLibrary", "filterLibrary"],
    ["hiddenFilterDiscovery", "filterDiscovery"],
    ["hiddenFilterSearch", "filterSearch"],
    ["hiddenFilterCalendar", "filterCalendar"],
    ["hiddenFilterUpcoming", "filterUpcoming"],
    ["hiddenFilterRecommendations", "filterRecommendations"],
    ["hiddenFilterRequests", "filterRequests"],
    ["hiddenFilterNextUp", "filterNextUp"],
    ["hiddenFilterContinueWatching", "filterContinueWatching"]
  ];
  function installUiPanelHiddenContent(JE) {
    const internal = registry(JE);
    internal.wireHiddenContentListeners = function(ctx) {
      const { resetAutoCloseTimer } = ctx;
      const hidden = JE.hiddenContent;
      if (!hidden) return;
      const boxes = [];
      const onToggle = (id, key, handler) => {
        const el = inputById(id);
        if (!el) return;
        boxes.push([el, key]);
        el.addEventListener("change", () => {
          try {
            hidden.updateSettings({ [key]: el.checked });
          } catch (error) {
            console.warn("🪼 Jellyfin Enhanced: Hidden Content setting not changed", error);
            el.checked = !el.checked;
            resetAutoCloseTimer();
            return;
          }
          handler();
        });
      };
      for (const [id, key] of HIDDEN_BUTTON_TOGGLES) {
        onToggle(id, key, () => {
          if (key !== "showButtonJellyseerr" && key !== "showButtonDetails") {
            hidden.removeLibraryHideButtons();
            hidden.addLibraryHideButtons();
          }
          resetAutoCloseTimer();
        });
      }
      for (const [id, key] of HIDDEN_SURFACE_TOGGLES) {
        onToggle(id, key, () => {
          resetAutoCloseTimer();
        });
      }
      onToggle("hiddenShowConfirmation", "showHideConfirmation", () => {
        hidden.clearConfirmationSuppression();
        resetAutoCloseTimer();
      });
      const manageBtn = document.getElementById("manageHiddenContentBtn");
      let known = hidden.isLoadOk?.() ? hidden.getSettings() : null;
      const follow = () => {
        if (!hidden.isLoadOk?.()) return;
        const stored = hidden.getSettings();
        for (const [box, key] of boxes) if (!known || stored[key] !== known[key]) box.checked = stored[key] === true;
        known = stored;
        if (manageBtn) manageBtn.textContent = `${JE.t("hidden_content_manage_button")} (${hidden.getHiddenCount()})`;
      };
      window.addEventListener("je-hidden-content-changed", follow);
      ctx.onClose?.(() => {
        window.removeEventListener("je-hidden-content-changed", follow);
      });
      if (manageBtn) {
        manageBtn.addEventListener("click", () => {
          ctx.closePanel();
          const pageShown = !!(JE.pluginConfig?.HiddenContentEnabled && JE.hiddenContentPage?.showPage());
          if (!pageShown) {
            hidden.showManagementPanel();
          }
        });
      }
    };
  }
  installUiPanelHiddenContent(panelHost());
})();
})();
//# sourceMappingURL=ui-panel-hidden-content.js.map
