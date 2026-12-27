(() => {
"use strict";
(() => {
  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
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

  // client/generated-shared/stub/client/src/features/details-providers/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/details-providers/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "api");
  var export1 = /* @__PURE__ */ sharedExport(shared, "bridge");
  var export7 = /* @__PURE__ */ sharedExport(shared, "hasApi");

  // client/generated-shared/stub/client/src/features/details-providers/page.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/details-providers/page");
  var export12 = /* @__PURE__ */ sharedExport(shared2, "hashItemId");
  var export2 = /* @__PURE__ */ sharedExport(shared2, "lookupDetailsItem");
  var export5 = /* @__PURE__ */ sharedExport(shared2, "sessionLease");
  var export6 = /* @__PURE__ */ sharedExport(shared2, "visibleDetailPage");

  // client/src/features/shared/host.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize first");
    return host.JellyfinEnhanced;
  }

  // client/src/features/shared/details-drawn.ts
  function visibleDetailPage() {
    return document.querySelector("#itemDetailPage:not(.hide)");
  }
  function isDrawn(page) {
    const title = page.querySelector(".nameContainer");
    return !title || title.childElementCount > 0;
  }
  function whenDrawn(page) {
    const title = page.querySelector(".nameContainer");
    if (!title || isDrawn(page)) return Promise.resolve();
    return new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        if (!isDrawn(page)) return;
        observer.disconnect();
        resolve();
      });
      observer.observe(title, { childList: true });
    });
  }
  function onDetailsDrawn(helpers, place, enabled = () => true, ended = () => {
  }) {
    let unregister;
    const stop = () => unregister?.();
    const shown = async (opening = true) => {
      if (!enabled()) {
        stop();
        ended();
        return;
      }
      const page = visibleDetailPage();
      if (!page) return;
      await whenDrawn(page);
      if (visibleDetailPage() === page) place(page, opening);
    };
    let late = bridge().initialized === true;
    unregister = helpers.onViewPage(() => {
      void shown(!late);
    }, { pages: null, fetchItem: false, immediate: true });
    late = false;
    return stop;
  }
  function onDetailsRedrawn(helpers, name, redrawn) {
    let listening = null;
    const follow = () => {
      if (/^#!?\/?details(?:[/?]|$)/i.test(window.location.hash) === !!listening) return;
      if (listening) {
        listening();
        listening = null;
        return;
      }
      const subscription = helpers.onBodyMutation?.(name, redrawn, { outsideCards: true });
      listening = () => {
        subscription?.unsubscribe();
      };
    };
    const unfollow = helpers.onNavigate?.(follow);
    follow();
    return () => {
      unfollow?.();
      listening?.();
      listening = null;
    };
  }

  // client/src/features/shared/external-link-size.ts
  function externalLinkIconSize(fallback = 18) {
    const native = document.querySelector("#itemDetailPage:not(.hide) .itemExternalLinks")?.querySelector("a:not(.letterboxd-link):not(.seerr-link):not(.arr-link):not(.arr-tag-link)");
    if (!native) return fallback;
    const { paddingTop, paddingBottom, borderTopWidth, borderBottomWidth } = getComputedStyle(native);
    const around = [paddingTop, paddingBottom, borderTopWidth, borderBottomWidth].reduce((sum, width) => sum + parseFloat(width), 0);
    const height = native.getBoundingClientRect().height - (Number.isFinite(around) ? around : 0);
    return Number.isFinite(height) && height > 0 ? height : fallback;
  }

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

  // client/src/features/shared/url-domain.ts
  function safeExternalUrl(value, base) {
    try {
      const url = new URL(value, base);
      return ["http:", "https:", "mailto:", "tel:", "ftp:", "blob:"].includes(url.protocol) ? value : "#";
    } catch {
      return "#";
    }
  }

  // client/src/features/shared/dom.ts
  function createCustomElement(tag, is) {
    const create = document.createElement;
    const element = create.call(document, tag, is);
    if (element.getAttribute("is") !== is) element.setAttribute("is", is);
    return element;
  }

  // client/src/features/details-providers/links.ts
  function safeHref(url) {
    return safeExternalUrl(url, window.location.href);
  }
  function externalLink(helpers, url, options = {}) {
    const shared4 = helpers?.createExternalLink;
    if (shared4) return shared4(url, options);
    const anchor = createCustomElement("a", "emby-linkbutton");
    anchor.href = safeHref(url);
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    if (options.title) anchor.title = options.title;
    if (options.className) anchor.className = [anchor.className, options.className].filter(Boolean).join(" ");
    if (options.text) anchor.textContent = options.text;
    if (options.resetStyle) anchor.style.cssText = "padding:0;background:none;border-radius:0;min-width:0;";
    if (typeof options.setup === "function") options.setup(anchor);
    return anchor;
  }
  function removeLinks(selector, within = document) {
    within.querySelectorAll(selector).forEach((link) => {
      if (link.previousSibling?.nodeType === Node.TEXT_NODE) link.previousSibling.remove();
      link.remove();
    });
  }
  function placeLinks(row, selector, links) {
    const first = row.querySelector(selector), space = first?.previousSibling;
    if (!first && !links.hasChildNodes()) return;
    const spot = document.createComment("");
    row.insertBefore(spot, space?.nodeType === Node.TEXT_NODE ? space : first);
    removeLinks(selector, row);
    spot.replaceWith(links);
  }

  // client/generated-shared/stub/client/src/features/details-providers/wire.ts
  var shared3 = /* @__PURE__ */ sharedModule("features/details-providers/wire");
  var export52 = /* @__PURE__ */ sharedExport(shared3, "field");
  var export62 = /* @__PURE__ */ sharedExport(shared3, "int");
  var export72 = /* @__PURE__ */ sharedExport(shared3, "isRecord");
  var export8 = /* @__PURE__ */ sharedExport(shared3, "list");
  var export9 = /* @__PURE__ */ sharedExport(shared3, "num");
  var export11 = /* @__PURE__ */ sharedExport(shared3, "str");

  // client/src/features/shared/arr-url-mappings.ts
  function parseUrlMappings(mappingsString) {
    const mappings = [];
    if (!mappingsString) return mappings;
    for (const line of mappingsString.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split("|").map((part) => part.trim());
      const [jellyfinUrl, arrUrl] = parts;
      if (parts.length === 2 && jellyfinUrl && arrUrl) mappings.push({ jellyfinUrl, arrUrl });
    }
    return mappings;
  }
  function mappedUrl(mappings, defaultUrl, serverAddress2) {
    if (!defaultUrl) return null;
    const currentUrl = serverAddress2.replace(/\/+$/, "").toLowerCase();
    for (const mapping of mappings) {
      if (currentUrl === mapping.jellyfinUrl.replace(/\/+$/, "").toLowerCase()) return mapping.arrUrl.replace(/\/$/, "");
    }
    return defaultUrl;
  }

  // client/src/features/details-providers/arr-domain.ts
  function enabledInstances(instances, fallbackName, serverAddress2) {
    return (instances || []).filter((instance) => !!instance && instance.Enabled !== false).map((instance) => ({ name: instance.Name || fallbackName, url: mappedUrl(parseUrlMappings(instance.UrlMappings || ""), instance.Url, serverAddress2) })).filter((instance) => !!instance.url);
  }
  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "";
    if (bytes < 1073741824) return (bytes / 1048576).toFixed(0) + " MB";
    return (bytes / 1073741824).toFixed(1) + " GB";
  }
  var episodesText = (match, t) => t("arr_links_episodes", { have: match.episodeFileCount, total: match.episodeCount });
  var fileText = (match, t) => t(match.hasFile ? "arr_search_has_file" : "arr_links_missing");
  function episodeStatus(episodeFileCount, episodeCount) {
    if (episodeFileCount === 0) return "missing";
    if (episodeFileCount >= episodeCount) return "complete";
    return "partial";
  }
  var serverOf = (value) => JSON.stringify([export11(export52(value, "instanceName")), export11(export52(value, "instanceUrl"))]);
  function decodeInstanceErrors(value) {
    const errors = export52(value, "errors");
    if (!Array.isArray(errors)) return void 0;
    return errors.map((error) => ({ server: serverOf(error), instanceName: export11(export52(error, "instanceName")), reason: export11(export52(error, "reason")) }));
  }
  function decodeSonarrMatches(value, serverAddress2) {
    return export8(export52(value, "matches")).filter(export72).map((match) => ({
      server: serverOf(match),
      instanceName: export11(match.instanceName),
      instanceUrl: mappedUrl(parseUrlMappings(export11(match.urlMappings) || ""), export11(match.instanceUrl), serverAddress2),
      titleSlug: export11(match.titleSlug) ?? "",
      episodeFileCount: export62(match.episodeFileCount) || 0,
      episodeCount: export62(match.episodeCount) || 0,
      sizeOnDisk: export9(match.sizeOnDisk) || 0,
      rootFolderPath: export11(match.rootFolderPath) || ""
    }));
  }
  function decodeRadarrMatches(value, serverAddress2) {
    return export8(export52(value, "matches")).filter(export72).map((match) => ({
      server: serverOf(match),
      name: export11(match.instanceName),
      url: mappedUrl(parseUrlMappings(export11(match.urlMappings) || ""), export11(match.instanceUrl), serverAddress2),
      hasFile: match.hasFile === true,
      sizeOnDisk: export9(match.sizeOnDisk) || 0,
      rootFolderPath: export11(match.rootFolderPath) || ""
    }));
  }
  var trimSlash = (url) => url.replace(/\/$/, "");
  function sonarrSeriesUrl(match) {
    return `${trimSlash(match.instanceUrl)}/series/${match.titleSlug}`;
  }
  function radarrMovieUrl(match, tmdbId) {
    return `${trimSlash(match.url)}/movie/${tmdbId}`;
  }
  function singleSonarrLink(match, showStatusOnSingle, t) {
    const haveStats = match.episodeFileCount >= 0;
    const size = formatBytes(match.sizeOnDisk);
    const tipParts = [match.instanceName ?? ""];
    if (haveStats) tipParts.push(episodesText(match, t));
    if (size) tipParts.push(size);
    if (match.rootFolderPath) tipParts.push(match.rootFolderPath);
    return {
      url: sonarrSeriesUrl(match),
      status: showStatusOnSingle && haveStats ? episodeStatus(match.episodeFileCount, match.episodeCount) : null,
      badge: showStatusOnSingle && haveStats ? `${match.episodeFileCount}/${match.episodeCount}` : "",
      tip: tipParts.join("\n")
    };
  }
  function sonarrDropdownItems(matches, t) {
    return matches.map((match) => {
      const status = match.episodeFileCount < 0 ? null : episodeStatus(match.episodeFileCount, match.episodeCount);
      const badge = match.episodeFileCount < 0 ? "" : `${match.episodeFileCount}/${match.episodeCount}`;
      const size = formatBytes(match.sizeOnDisk);
      const tip = [badge ? episodesText(match, t) : null, size, match.rootFolderPath].filter(Boolean).join(" • ");
      return { name: match.instanceName ?? "", url: sonarrSeriesUrl(match), status, badge, size, tip };
    });
  }
  function singleRadarrLink(match, tmdbId, showStatusOnSingle, t) {
    const statusValue = match.hasFile ? "complete" : "missing";
    const badgeValue = fileText(match, t);
    return {
      url: radarrMovieUrl(match, tmdbId),
      status: showStatusOnSingle ? statusValue : null,
      badge: showStatusOnSingle ? badgeValue : "",
      // The tooltip keeps the detail even when the visible badge is hidden.
      tip: [match.name, badgeValue, formatBytes(match.sizeOnDisk), match.rootFolderPath].filter(Boolean).join("\n")
    };
  }
  function radarrDropdownItems(matches, tmdbId, t) {
    return matches.map((match) => {
      const status = match.hasFile ? "complete" : "missing";
      const badge = fileText(match, t);
      const size = formatBytes(match.sizeOnDisk);
      return { name: match.name ?? "", url: radarrMovieUrl(match, tmdbId), status, badge, size, tip: [badge, size, match.rootFolderPath].filter(Boolean).join(" • ") };
    });
  }
  function externalTmdbIds(hrefs) {
    const ids = { tmdb: null, hasTmdbLink: false };
    for (const href of hrefs) {
      if (href.includes("themoviedb.org/movie/")) {
        ids.tmdb = href.match(/\/movie\/(\d+)/)?.[1] ?? null;
        ids.hasTmdbLink = true;
      } else if (href.includes("themoviedb.org/tv/")) {
        ids.tmdb = href.match(/\/tv\/(\d+)/)?.[1] ?? null;
        ids.hasTmdbLink = true;
      }
    }
    return ids;
  }

  // client/src/features/details-providers/arr-links.ts
  var JE = export1("Arr links");
  var logPrefix = "🪼 Jellyfin Enhanced: Arr Links:";
  var LINKS = ".arr-dropdown, .arr-link";
  var IN_USE = ".arr-dropdown.open, .arr-link:focus, .arr-dropdown-item:focus";
  var KEPT_MS = 5 * 60 * 1e3;
  var serverAddress = () => export7() && typeof export0().serverAddress === "function" ? export0().serverAddress?.() ?? window.location.origin : window.location.origin;
  function readServers() {
    const config = JE.pluginConfig, address = serverAddress();
    const sonarr = enabledInstances(config.SonarrInstances, "Sonarr", address);
    const radarr = enabledInstances(config.RadarrInstances, "Radarr", address);
    if (sonarr.length === 0 && config.SonarrUrl) {
      const legacyUrl = mappedUrl(parseUrlMappings(config.SonarrUrlMappings || ""), config.SonarrUrl, address);
      if (legacyUrl) sonarr.push({ name: "Sonarr", url: legacyUrl });
    }
    if (radarr.length === 0 && config.RadarrUrl) {
      const legacyUrl = mappedUrl(parseUrlMappings(config.RadarrUrlMappings || ""), config.RadarrUrl, address);
      if (legacyUrl) radarr.push({ name: "Radarr", url: legacyUrl });
    }
    return { sonarr, radarr, bazarr: mappedUrl(parseUrlMappings(config.BazarrUrlMappings || ""), config.BazarrUrl, address) };
  }
  function initializeArrLinksScript(undo) {
    const reported = /* @__PURE__ */ new Set();
    function reportCorruption() {
      for (const kind of ["Sonarr", "Radarr"]) {
        if (!JE.pluginConfig[`${kind}InstancesCorrupt`]) {
          reported.delete(kind);
          continue;
        }
        if (reported.has(kind)) continue;
        reported.add(kind);
        JE.toast?.(JE.t("arr_links_config_corrupt", { source: kind }), void 0, { failed: true });
        console.error(`${logPrefix} ${kind}Instances stored JSON is corrupt.`);
      }
    }
    reportCorruption();
    let running = null;
    let rescan = false;
    let debounceTimer = null;
    let stopped = false;
    let revision = 0;
    let outdated = false;
    let servers = readServers();
    const sonarr = { kind: "Sonarr", path: "/arr/series-slugs?tvdbId=", answers: /* @__PURE__ */ new Map(), first: /* @__PURE__ */ new Map(), decode: decodeSonarrMatches, addressOf: (match) => match.instanceUrl };
    const radarr = { kind: "Radarr", path: "/arr/movie-instances?tmdbId=", answers: /* @__PURE__ */ new Map(), first: /* @__PURE__ */ new Map(), decode: decodeRadarrMatches, addressOf: (match) => match.url };
    const builtFrom = /* @__PURE__ */ new WeakMap();
    let aged = false;
    let givenBack = null;
    const SONARR_ICON_URL = JE.cdn.selfhst("svg/sonarr.svg");
    const RADARR_ICON_URL = JE.cdn.selfhst("svg/radarr-light-hybrid-light.svg");
    const BAZARR_ICON_URL = JE.cdn.selfhst("svg/bazarr.svg");
    const styleId = "arr-links-styles";
    if (!document.getElementById(styleId)) {
      const style = document.createElement("style");
      style.id = styleId;
      style.textContent = ARR_LINKS_CSS;
      document.head.appendChild(style);
      undo(() => {
        style.remove();
      });
    }
    const toastedGlobalFailure = { sonarr: false, radarr: false };
    const toastedInstanceErrors = /* @__PURE__ */ new Set();
    function surfaceInstanceErrors(kind, errors) {
      if (!errors || errors.length === 0) {
        for (const key of [...toastedInstanceErrors]) if (key.startsWith(kind + "|")) toastedInstanceErrors.delete(key);
        return;
      }
      const seenThisTick = /* @__PURE__ */ new Set();
      for (const err of errors) {
        const key = `${kind}|${err.instanceName}|${err.reason}`;
        seenThisTick.add(key);
        if (toastedInstanceErrors.has(key)) continue;
        toastedInstanceErrors.add(key);
        if (typeof JE.toast === "function") {
          JE.toast(JE.t("arr_links_instance_failed", { source: escapeHtml(kind), name: escapeHtml(err.instanceName || JE.t("requests_unknown")), reason: escapeHtml(err.reason) }), void 0, { failed: true });
        }
        console.warn(`${logPrefix} ${kind} instance "${err.instanceName}" error: ${err.reason}`);
      }
      for (const key of [...toastedInstanceErrors]) if (key.startsWith(kind + "|") && !seenThisTick.has(key)) toastedInstanceErrors.delete(key);
    }
    function surfaceGlobalFailure(kind, detail) {
      const flag = kind === "Sonarr" ? "sonarr" : "radarr";
      if (toastedGlobalFailure[flag]) return;
      toastedGlobalFailure[flag] = true;
      if (typeof JE.toast === "function") JE.toast(JE.t("arr_links_lookup_failed", { source: escapeHtml(kind) }), void 0, { failed: true });
      console.warn(`${logPrefix} ${kind} lookup backend failed:`, detail);
    }
    async function ask({ kind, path, answers, decode, addressOf }, id, answer) {
      const asked = revision, order = (kind === "Sonarr" ? servers.sonarr : servers.radarr).map((server) => server.url);
      const place = (match) => order.indexOf(addressOf(match) ?? "");
      try {
        const data = await JE.core.api.plugin(path + encodeURIComponent(id));
        if (revision !== asked) return answer;
        toastedGlobalFailure[kind === "Sonarr" ? "sonarr" : "radarr"] = false;
        const errors = decodeInstanceErrors(data) ?? [];
        surfaceInstanceErrors(kind, errors);
        const said = decode(data, serverAddress());
        const kept = answer.matches.filter(({ server }) => errors.some((error) => error.server === server) && !said.some((match) => match.server === server));
        const matches = [...said, ...kept];
        if (kept.length) matches.sort((a, b) => place(a) - place(b));
        if (JSON.stringify(matches) !== JSON.stringify(answer.matches)) answer.matches = matches;
        answer.until = errors.length ? 0 : Date.now() + KEPT_MS;
      } catch (e) {
        if (revision !== asked) return answer;
        surfaceGlobalFailure(kind, e);
      }
      answer.state = "counts";
      answers.set(id, answer);
      return answer;
    }
    async function lookUp(source, id) {
      const known = source.answers.get(id);
      if (!known) {
        const first = source.first.get(id) ?? ask(source, id, { matches: [], until: 0, state: "counts" });
        source.first.set(id, first);
        return first;
      }
      if (known.state === "ended") {
        const { matches } = known, asked = revision;
        known.state = "asking";
        void ask(source, id, known).then(() => {
          if (known.matches === matches || revision !== asked) return;
          aged = true;
          noLinks = null;
          scheduleArrLinks();
        });
      }
      return known;
    }
    const ICON_URLS = {
      "arr-link-sonarr": SONARR_ICON_URL,
      "arr-link-radarr": RADARR_ICON_URL,
      "arr-link-bazarr": BAZARR_ICON_URL
    };
    const asText = () => !!JE.pluginConfig.ShowArrLinksAsText;
    function iconImage(iconClass, alt) {
      const iconUrl = Object.prototype.hasOwnProperty.call(ICON_URLS, iconClass) ? ICON_URLS[iconClass] : void 0;
      if (!iconUrl) return null;
      const img = document.createElement("img");
      img.src = iconUrl;
      img.alt = alt;
      img.className = "arr-link-img";
      const iconSize = externalLinkIconSize();
      img.style.width = `${iconSize}px`;
      img.style.height = `${iconSize}px`;
      return img;
    }
    function createLinkButton(label, url, iconClass, status = null, badge = "", tooltip = "") {
      const statusClass = status ? ` arr-link--${status}` : "";
      const button = externalLink(JE.helpers, url, { title: tooltip || label, className: `button-link emby-button arr-link${statusClass}` });
      if (asText()) {
        button.textContent = label;
        if (badge) {
          const badgeEl = document.createElement("span");
          badgeEl.className = `arr-badge arr-badge--${status || "missing"}`;
          badgeEl.textContent = badge;
          button.appendChild(badgeEl);
        }
      } else {
        const img = iconImage(iconClass, label);
        if (img) button.appendChild(img);
      }
      return button;
    }
    function createDropdown(label, iconClass, items) {
      const wrapper = document.createElement("span");
      wrapper.className = "arr-dropdown";
      const ink = (alpha) => `rgba(var(--jf-palette-text-primaryChannel, 255 255 255) / ${alpha})`;
      const themeVars = JE.themer?.getThemeVariables?.() || {};
      wrapper.style.setProperty("--arr-menu-bg", themeVars.secondaryBg || "rgba(20,20,28,0.98)");
      wrapper.style.setProperty("--arr-menu-text", JE.themer?.activeTheme?.key !== "default" && themeVars.textColor || ink(1));
      wrapper.style.setProperty("--arr-menu-border", ink(0.2));
      wrapper.style.setProperty("--arr-menu-hover", ink(0.1));
      wrapper.style.setProperty("--arr-menu-muted", ink(0.55));
      const toggle = createCustomElement("a", "emby-linkbutton");
      toggle.className = "button-link emby-button arr-link";
      toggle.href = "#";
      toggle.title = JE.t("arr_links_instances", { source: label, count: items.length });
      if (asText()) {
        toggle.textContent = label;
      } else {
        const img = iconImage(iconClass, label);
        if (img) toggle.appendChild(img);
      }
      const arrow = document.createElement("span");
      arrow.textContent = "▾";
      arrow.style.cssText = "font-family:sans-serif; font-size:0.8em; opacity:0.8; margin-left:2px; line-height:1; vertical-align:middle; color: " + ink(1);
      toggle.appendChild(arrow);
      toggle.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        document.querySelectorAll(".arr-dropdown.open").forEach((dropdown) => {
          if (dropdown !== wrapper) dropdown.classList.remove("open");
        });
        wrapper.classList.toggle("open");
      });
      const menu = document.createElement("div");
      menu.className = "arr-dropdown-menu";
      for (const item of items) {
        const link = externalLink(JE.helpers, item.url, { title: item.tip || item.name, className: "arr-dropdown-item" });
        const dot = document.createElement("span");
        dot.className = `arr-dropdown-dot arr-dropdown-dot--${item.status || "missing"}`;
        link.appendChild(dot);
        const nameSpan = document.createElement("span");
        nameSpan.className = "arr-dropdown-item-name";
        nameSpan.textContent = item.name;
        link.appendChild(nameSpan);
        if (item.badge) {
          const badgeSpan = document.createElement("span");
          badgeSpan.className = `arr-badge arr-badge--${item.status || "missing"}`;
          badgeSpan.textContent = item.badge;
          link.appendChild(badgeSpan);
        }
        if (item.size) {
          const sizeSpan = document.createElement("span");
          sizeSpan.className = "arr-dropdown-item-stats";
          sizeSpan.textContent = item.size;
          link.appendChild(sizeSpan);
        }
        menu.appendChild(link);
      }
      wrapper.append(toggle, menu);
      return wrapper;
    }
    let noTitle = null;
    let noLinks = null;
    async function addArrLinks() {
      if (running?.()) {
        rescan = true;
        return;
      }
      const visiblePage = export6();
      if (!visiblePage || !JE.helpers.isAdmin()) return;
      const anchorElement = visiblePage.querySelector(".itemExternalLinks");
      removeLinks("#itemDetailPage.hide .arr-dropdown, #itemDetailPage.hide .arr-link");
      if (!anchorElement) return;
      const shown = !!anchorElement.querySelector(".arr-link");
      if (shown && !outdated && !aged) return;
      const hashAtStart = window.location.hash, asked = revision, session = export5(JE.session);
      const isStillValidTarget = () => running === isStillValidTarget && document.contains(anchorElement) && !anchorElement.closest("#itemDetailPage.hide") && window.location.hash === hashAtStart && !stopped && revision === asked && session();
      const row = document.createDocumentFragment();
      const add = (link) => {
        row.append(asText() ? ", " : " ", link);
      };
      running = isStillValidTarget;
      rescan = false;
      try {
        const itemId = export12();
        const linksShown = () => [...visiblePage.querySelectorAll(".itemExternalLinks a:not(.arr-link):not(.arr-dropdown-item), .externalIdLinks a")].map((link) => link.href);
        const idsShown = () => externalTmdbIds(linksShown());
        const looked = [itemId, ...linksShown()].join(" ");
        if (!itemId || itemId === noTitle || looked === noLinks || !idsShown().hasTmdbLink) return;
        const item = await export2(JE.helpers, itemId, false);
        if (!isStillValidTarget()) return;
        if (item?.Type !== "Movie" && item?.Type !== "Series") {
          if (item) noTitle = itemId;
          return;
        }
        const ids = idsShown();
        if (!ids.hasTmdbLink) return;
        const showStatusOnSingle = JE.pluginConfig.ArrLinksShowStatusSingle === true;
        let answer = null;
        if (item.Type === "Series" && item.Name && servers.sonarr.length > 0) {
          const tvdbId = item.ProviderIds.Tvdb, slugs = answer = tvdbId ? await lookUp(sonarr, tvdbId) : null;
          if (!isStillValidTarget()) return;
          const valid = (slugs?.matches ?? []).filter((match) => !!match.instanceUrl);
          const [single] = valid;
          if (valid.length === 1 && single) {
            const link = singleSonarrLink(single, showStatusOnSingle, JE.t);
            add(createLinkButton("Sonarr", link.url, "arr-link-sonarr", link.status, link.badge, link.tip));
          } else if (valid.length > 1) {
            add(createDropdown("Sonarr", "arr-link-sonarr", sonarrDropdownItems(valid, JE.t)));
          }
        }
        const tmdbId = ids.tmdb;
        if (item.Type === "Movie" && tmdbId && servers.radarr.length > 0) {
          const instances = answer = await lookUp(radarr, tmdbId);
          if (!isStillValidTarget()) return;
          const valid = instances.matches.filter((match) => !!match.url);
          const [single] = valid;
          if (valid.length === 1 && single) {
            const link = singleRadarrLink(single, tmdbId, showStatusOnSingle, JE.t);
            add(createLinkButton("Radarr", link.url, "arr-link-radarr", link.status, link.badge, link.tip));
          } else if (valid.length > 1) {
            add(createDropdown("Radarr", "arr-link-radarr", radarrDropdownItems(valid, tmdbId, JE.t)));
          }
        }
        if (servers.bazarr && (item.Type === "Series" || item.Type === "Movie")) {
          add(createLinkButton("Bazarr", `${servers.bazarr}/${item.Type === "Series" ? "series" : "movies"}/`, "arr-link-bazarr"));
        }
        aged = false;
        const inUse = anchorElement.querySelector(IN_USE);
        if (shown && !outdated && (answer?.matches === builtFrom.get(anchorElement)?.matches || inUse && inUse !== givenBack)) return;
        if (!row.hasChildNodes()) noLinks = looked;
        const linksOf = () => [...anchorElement.querySelectorAll(".arr-link")].reverse(), focused = linksOf().findIndex((link) => link === document.activeElement);
        placeLinks(anchorElement, LINKS, row);
        if (focused >= 0) (linksOf()[focused] ?? linksOf()[0])?.focus({ preventScroll: true });
        if (answer) builtFrom.set(anchorElement, { answer, matches: answer.matches });
        else builtFrom.delete(anchorElement);
        outdated = false;
      } finally {
        if (running === isStillValidTarget) {
          running = null;
          if (rescan) scheduleArrLinks();
        }
      }
    }
    const closeDropdowns = (event) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".arr-dropdown")) return;
      document.querySelectorAll(".arr-dropdown.open").forEach((dropdown) => dropdown.classList.remove("open"));
    };
    document.addEventListener("click", closeDropdowns);
    undo(() => {
      document.removeEventListener("click", closeDropdowns);
    });
    function scheduleArrLinks() {
      if (stopped) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void addArrLinks();
      }, 100);
    }
    function forget() {
      revision++;
      noLinks = null;
      for (const { answers, first } of [sonarr, radarr]) {
        answers.clear();
        first.clear();
      }
    }
    undo(JE.session?.onUserChange("arr-links", () => {
      forget();
      removeLinks(LINKS);
    }));
    undo(onDetailsRedrawn(JE.helpers, "arr-links", scheduleArrLinks));
    undo(onDetailsDrawn(JE.helpers, (page) => {
      const now = Date.now(), row = page.querySelector(".itemExternalLinks");
      for (const answer of [...sonarr.answers.values(), ...radarr.answers.values()]) if (answer.state === "counts" && answer.until <= now) answer.state = "ended";
      noLinks = null;
      const built = row && builtFrom.get(row);
      row?.querySelectorAll(".arr-dropdown.open").forEach((dropdown) => {
        if (dropdown.contains(document.activeElement)) dropdown.querySelector(".arr-link")?.focus({ preventScroll: true });
        dropdown.classList.remove("open");
      });
      givenBack = document.activeElement;
      aged = !!built && (built.answer.until <= now || built.answer.matches !== built.matches);
      void addArrLinks();
    }));
    undo(() => {
      stopped = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      removeLinks(LINKS);
    });
    return () => {
      forget();
      reportCorruption();
      servers = readServers();
      outdated = true;
      void addArrLinks();
    };
  }
  JE.initializeArrLinksScript = liveFeature(JE, {
    name: "arr-links",
    config: ["ArrLinksEnabled", "ArrLinksShowStatusSingle", "ShowArrLinksAsText", "Sonarr*", "Radarr*", "Bazarr*"],
    answers: true,
    words: true,
    // The shared admin check (helpers), the same source every admin-gated module reads.
    enabled: () => !!JE.pluginConfig.ArrLinksEnabled && !!JE.helpers.isAdmin(),
    // A dropdown is open.
    busy: () => !!document.querySelector(".arr-dropdown.open"),
    start: initializeArrLinksScript
  });
  document.addEventListener("je:user-data-loaded", () => {
    JE.initializeArrLinksScript?.();
  });
  var ARR_LINKS_CSS = `
                    ${flatLink(".arr-link")}

                    /* Status colors on the link button border */
                    .arr-link--complete { border-left: 3px solid #52b54b !important; }
                    .arr-link--partial  { border-left: 3px solid #e5a00d !important; }
                    .arr-link--missing  { border-left: 3px solid #666 !important; opacity: 0.7; }

                    /* Icon image inside the button */
                    .arr-link-img {
                        width: 25px;
                        height: 25px;
                        display: block;
                        object-fit: contain;
                    }

                    /* Status badge (text-mode only) */
                    .arr-badge {
                        font-size: 0.75em;
                        padding: 1px 5px;
                        border-radius: 3px;
                        margin-left: 6px;
                        vertical-align: middle;
                        font-weight: 600;
                    }
                    .arr-badge--complete { background: rgba(82,181,75,0.2); color: #52b54b; }
                    .arr-badge--partial  { background: rgba(229,160,13,0.2); color: #e5a00d; }
                    .arr-badge--missing  { background: rgba(102,102,102,0.2); color: #999; }

                    /* Dropdown wrapper — sits inline with sibling link buttons */
                    .arr-dropdown {
                        position: relative;
                        display: inline-block;
                    }

                    /* Dropdown menu — colours injected as CSS vars at render time */
                    .arr-dropdown-menu {
                        display: none;
                        position: absolute;
                        top: calc(100% + 6px);
                        left: 0;
                        z-index: 9999;
                        min-width: 240px;
                        background: var(--arr-menu-bg, rgba(20,20,28,0.98));
                        color: var(--arr-menu-text, #fff);
                        border: 1px solid var(--arr-menu-border, rgba(255,255,255,0.2));
                        border-radius: 8px;
                        box-shadow: 0 12px 32px rgba(0,0,0,0.6);
                        padding: 4px 0;
                        backdrop-filter: blur(12px);
                        -webkit-backdrop-filter: blur(12px);
                    }
                    .arr-dropdown.open .arr-dropdown-menu { display: block; }

                    .arr-dropdown-item {
                        display: flex;
                        align-items: center;
                        gap: 10px;
                        padding: 9px 14px;
                        color: var(--arr-menu-text, #fff);
                        text-decoration: none;
                        font-size: 0.9em;
                        white-space: nowrap;
                        transition: background 0.12s;
                    }
                    .arr-dropdown-item:hover {
                        background: var(--arr-menu-hover, rgba(255,255,255,0.1));
                        color: var(--arr-menu-text, #fff);
                    }
                    .arr-dropdown-item-name { flex: 1; font-weight: 500; }
                    .arr-dropdown-item-stats {
                        color: var(--arr-menu-muted, rgba(255,255,255,0.55));
                        font-size: 0.85em;
                    }
                    .arr-dropdown-dot {
                        width: 8px;
                        height: 8px;
                        border-radius: 50%;
                        flex-shrink: 0;
                    }
                    .arr-dropdown-dot--complete { background: #52b54b; }
                    .arr-dropdown-dot--partial  { background: #e5a00d; }
                    .arr-dropdown-dot--missing  { background: #888; }
                `;
})();
})();
//# sourceMappingURL=arr-links.js.map
