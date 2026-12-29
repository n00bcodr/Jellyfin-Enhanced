(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/generated-shared/stub/client/src/features/details-providers/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/details-providers/host");
  var export1 = /* @__PURE__ */ sharedExport(shared, "bridge");
  var export8 = /* @__PURE__ */ sharedExport(shared, "serverId");

  // client/src/features/shared/flat-link.ts
  var flatLink = (link) => `[data-je-metadata-icons] .itemExternalLinks > ${link} { background: none !important; padding: 0 !important; border-radius: 0 !important; }`;

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE2, feature) {
    let started = false;
    return JE2.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/generated-shared/stub/client/src/features/details-providers/page.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/details-providers/page");
  var export12 = /* @__PURE__ */ sharedExport(shared2, "hashItemId");
  var export2 = /* @__PURE__ */ sharedExport(shared2, "lookupDetailsItem");
  var export5 = /* @__PURE__ */ sharedExport(shared2, "sessionLease");
  var export6 = /* @__PURE__ */ sharedExport(shared2, "visibleDetailPage");

  // client/generated-shared/stub/client/src/features/shared/details-drawn.ts
  var shared3 = /* @__PURE__ */ sharedModule("features/shared/details-drawn");
  var export3 = /* @__PURE__ */ sharedExport(shared3, "onDetailsDrawn");
  var export4 = /* @__PURE__ */ sharedExport(shared3, "onDetailsRedrawn");

  // client/generated-shared/stub/client/src/features/details-providers/links.ts
  var shared4 = /* @__PURE__ */ sharedModule("features/details-providers/links");
  var export13 = /* @__PURE__ */ sharedExport(shared4, "navigateRoute");
  var export32 = /* @__PURE__ */ sharedExport(shared4, "placeLinks");
  var export42 = /* @__PURE__ */ sharedExport(shared4, "removeLinks");
  var export62 = /* @__PURE__ */ sharedExport(shared4, "tagListRoute");

  // client/src/features/details-providers/arr-domain.ts
  function slugifyTagName(name) {
    try {
      return name.toString().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, "-").replace(/[^a-z0-9-_]/g, "-").replace(/--+/g, "-").replace(/^-+|-+$/g, "");
    } catch {
      return name;
    }
  }
  var lines = (raw, prefix) => raw.split("\n").map((line) => line.trim()).filter((line) => line.length > 0).map((line) => `${prefix}${line}`);
  function relevantArrTags(tags, prefix, allowRaw, hideRaw) {
    const allowed = lines(allowRaw, prefix).map((tag) => tag.toLowerCase());
    const hidden = lines(hideRaw, prefix).map((tag) => tag.toLowerCase());
    let relevant = tags.filter((tag) => tag.startsWith(prefix));
    if (hidden.length > 0) relevant = relevant.filter((tag) => !hidden.includes(tag.toLowerCase()));
    if (allowed.length > 0) relevant = relevant.filter((tag) => allowed.includes(tag.toLowerCase()));
    return relevant;
  }

  // client/src/features/shared/dom.ts
  function createCustomElement(tag, is) {
    const create = document.createElement;
    const element = create.call(document, tag, is);
    if (element.getAttribute("is") !== is) element.setAttribute("is", is);
    return element;
  }

  // client/src/features/details-providers/arr-tag-links.ts
  var JE = export1("Arr tag links");
  var LINKS = ".arr-tag-link";
  function initializeArrTagLinksScript(undo) {
    const logPrefix = "🪼 Jellyfin Enhanced: Arr Tag Links:";
    let stopped = false;
    let outdated = false;
    let isAddingLinks = false;
    let rescan = false;
    const withoutTags = /* @__PURE__ */ new Set();
    undo(JE.session?.onUserChange("arr-tag-links", () => withoutTags.clear()));
    const style = document.head.appendChild(Object.assign(document.createElement("style"), { textContent: flatLink(LINKS) }));
    undo(() => {
      style.remove();
    });
    async function addTagLinks(itemId, externalLinksContainer) {
      if (isAddingLinks) {
        rescan = true;
        return;
      }
      const existing = externalLinksContainer.querySelector(LINKS);
      if (existing && existing.dataset.itemId === itemId && !outdated) return;
      if (existing?.dataset.itemId !== itemId) export42(LINKS, externalLinksContainer);
      if (withoutTags.has(itemId)) return;
      isAddingLinks = true;
      const session = export5(JE.session);
      const stillValid = () => !stopped && session() && export12() === itemId && externalLinksContainer.isConnected && export6()?.contains(externalLinksContainer) === true;
      try {
        const item = await export2(JE.helpers, itemId, false);
        if (!stillValid()) return;
        const tags = item?.Tags ?? [];
        const tagPrefix = JE.pluginConfig?.ArrTagsPrefix || "JE Arr Tag: ";
        const relevantTags = tags.length === 0 ? [] : relevantArrTags(
          tags,
          tagPrefix,
          JE.pluginConfig?.ArrTagsLinksFilter || "",
          JE.pluginConfig?.ArrTagsLinksHideFilter || ""
        );
        if (relevantTags.length === 0) withoutTags.add(itemId);
        const server = export8(), row = document.createDocumentFragment();
        for (const tag of relevantTags) {
          const tagName = tag.slice(tagPrefix.length).trim();
          const slug = slugifyTagName(tagName);
          const route = export62(tag, server);
          const link = createCustomElement("a", "emby-linkbutton");
          link.classList.add("button-link", "emby-button", "arr-tag-link");
          link.href = `#!/${route}`;
          link.title = JE.t("arr_tag_links_tooltip", { tag });
          link.addEventListener("click", (event) => {
            event.preventDefault();
            export13(route);
          });
          link.dataset.itemId = itemId;
          link.dataset.id = slug;
          link.dataset.tag = tag;
          link.dataset.tagName = tagName;
          link.dataset.tagPrefix = tagPrefix;
          const icon = document.createElement("span");
          icon.className = "arr-tag-link-icon";
          icon.setAttribute("aria-hidden", "true");
          icon.innerHTML = JE.icon(JE.IconName.TAG);
          icon.style.marginRight = "5px";
          const label = document.createElement("span");
          label.className = "arr-tag-link-text";
          label.dataset.id = slug;
          label.dataset.tag = tag;
          label.dataset.tagName = tagName;
          label.dataset.tagPrefix = tagPrefix;
          label.textContent = tag;
          link.append(icon, label);
          row.append(" ", link);
        }
        export32(externalLinksContainer, LINKS, row);
        outdated = false;
      } catch (err) {
        console.error(`${logPrefix} Error adding tag links:`, err);
      } finally {
        isAddingLinks = false;
        if (rescan) {
          rescan = false;
          scheduleCheck();
        }
      }
    }
    function checkAndAddLinks() {
      const externalLinksContainer = stopped ? null : export6()?.querySelector(".itemExternalLinks");
      if (!externalLinksContainer) return;
      const itemId = export12();
      if (itemId) void addTagLinks(itemId, externalLinksContainer);
    }
    const scheduleCheck = JE.helpers.debounce(checkAndAddLinks, 100);
    undo(export4(JE.helpers, "arr-tag-links", scheduleCheck));
    undo(JE.core.navigation.onNavigate(scheduleCheck));
    undo(export3(JE.core.navigation, checkAndAddLinks));
    undo(() => {
      stopped = true;
      export42(LINKS);
    });
    return () => {
      withoutTags.clear();
      outdated = true;
      export42(`#itemDetailPage.hide ${LINKS}`);
      checkAndAddLinks();
    };
  }
  JE.initializeArrTagLinksScript = liveFeature(JE, {
    name: "arr-tag-links",
    config: ["ArrTagsShowAsLinks", "ArrTagsPrefix", "ArrTagsLinksFilter", "ArrTagsLinksHideFilter"],
    words: true,
    enabled: () => !!JE.pluginConfig?.ArrTagsShowAsLinks,
    start: initializeArrTagLinksScript
  });
})();
})();
//# sourceMappingURL=arr-tag-links.js.map
