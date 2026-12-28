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

  // client/generated-shared/stub/client/src/features/downloads/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/downloads/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "downloadsHost");

  // client/src/core/ui/broken-pictures.ts
  function hide(event) {
    if (event.target instanceof HTMLImageElement && event.target.hasAttribute("data-je-hide-broken")) event.target.style.display = "none";
  }
  var hideBrokenPictures = (root) => {
    root.addEventListener("error", hide, true);
  };

  // client/generated-shared/stub/client/src/features/downloads/runtime.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/downloads/runtime");
  var export02 = /* @__PURE__ */ sharedExport(shared2, "runtime");

  // client/src/features/shared/unchecked-titles.ts
  function uncheckedTitlesText(translate) {
    return translate?.("titles_unchecked") || "Some titles are hidden because they couldn't be checked against your parental limits.";
  }

  // client/src/features/downloads/active-container.ts
  var CONTAINER_ID = "je-downloads-container";
  function standaloneContainer(state) {
    if (!state.pageVisible) return null;
    const page = document.getElementById("je-downloads-page");
    return page && !page.classList.contains("hide") ? page.querySelector(`#${CONTAINER_ID}`) : null;
  }
  function tabContainer(state) {
    const tab = state._customTabContainer;
    return tab && document.contains(tab) && !window.location.hash.includes("userpluginsettings") ? tab : null;
  }
  function activeContainer(state) {
    return standaloneContainer(state) ?? tabContainer(state) ?? document.getElementById(CONTAINER_ID);
  }
  function claimContainer(state) {
    const container = activeContainer(state);
    if (container !== state._customTabContainer && !standaloneContainer(state)) state._customTabContainer = null;
    return container;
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
  var refreshButtonHtml = (label, attributes = "") => `<button type="button" class="je-page-refresh" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" ${attributes}><i class="material-icons" aria-hidden="true">refresh</i></button>`;
  var pageHeaderHtml = (title, actions = "") => `<div class="je-page-topbar">${titleHtml(title)}<div class="je-page-actions">${actions}</div></div>`;
  var SPIN = "je-page-refresh-spin";
  var TURN_MS = 800;
  var turning = /* @__PURE__ */ new WeakMap();
  function turnWhile(button, reading) {
    const since = Date.now();
    const mine = {};
    turning.set(button, mine);
    button.classList.add(SPIN);
    const done = () => {
      setTimeout(() => {
        if (turning.get(button) === mine) button.classList.remove(SPIN);
      }, TURN_MS - (Date.now() - since) % TURN_MS);
    };
    reading.then(done, done);
  }
  function pressRefresh(button, read) {
    if (isIdle(button)) return;
    setIdle(button, true);
    const reading = read(), done = () => {
      setIdle(button, false);
    };
    turnWhile(button, reading);
    reading.then(done, done);
  }
  function errorStateHtml(text, retryLabel, retryAttrs = "") {
    ensurePageChromeCss();
    const button = retryLabel ? `<div><button type="button" ${retryAttrs}>${escapeHtml(retryLabel)}</button></div>` : "";
    return `<div class="je-page-state" role="alert">${escapeHtml(text)}${button}</div>`;
  }

  // client/src/features/shared/open-title.ts
  function openItem(id) {
    const host = window, router = host.Emby?.Page, at = router?.lastPath ?? "";
    const still = at.startsWith("/details?") && new URLSearchParams(at.slice(9)).get("id") === id && at !== window.location.hash.slice(1);
    if (still) window.location.hash = `#!${at}`;
    else void router?.showItem?.(id);
  }

  // client/src/features/shared/keyed-rows.ts
  function drawRows(parent, rows, drawn = /* @__PURE__ */ new Map()) {
    const now = /* @__PURE__ */ new Map();
    for (const row of rows) {
      let key = row.key;
      while (now.has(key)) key += "+";
      const kept = drawn.get(key);
      if (kept) row.touch?.(kept);
      now.set(key, kept ?? row.make());
    }
    const wanted = new Set(now.values());
    for (const child of [...parent.childNodes]) if (!wanted.has(child)) child.remove();
    let next = parent.firstChild;
    for (const row of wanted) {
      if (row === next) next = next.nextSibling;
      else parent.insertBefore(row, next);
    }
    return now;
  }

  // client/src/features/shared/patch-html.ts
  var ROW = "data-row";
  var adopt = (node) => document.importNode(node, true);
  var kindOf = (element) => `${element.tagName}.${element.classList[0] ?? ""}`;
  function patchAttributes(live, before, after) {
    for (const { name, value } of after.attributes) {
      if (before.getAttribute(name) === value) continue;
      if (name === "class") {
        for (const token of before.classList) if (!after.classList.contains(token)) live.classList.remove(token);
        live.classList.add(...after.classList);
      } else live.setAttribute(name, value);
      if (name === "value" && live instanceof HTMLInputElement && live.value !== value) live.value = value;
    }
    for (const { name } of [...before.attributes]) if (!after.hasAttribute(name)) live.removeAttribute(name);
  }
  var holdsRows = (element) => element.firstElementChild?.hasAttribute(ROW) ?? null;
  function patchRows(live, before, after) {
    const were = /* @__PURE__ */ new Map(), drawn = /* @__PURE__ */ new Map();
    [...before.children].forEach((row, index) => {
      const there = live.children[index], key = row.getAttribute(ROW) ?? "";
      if (there instanceof HTMLElement) {
        were.set(key, row);
        drawn.set(key, there);
      }
    });
    drawRows(live, [...after.children].map((row) => {
      const key = row.getAttribute(ROW) ?? "";
      return {
        key,
        make: () => adopt(row),
        touch: (there) => {
          const was = were.get(key);
          if (was) patch(there, was, row);
        }
      };
    }), drawn);
  }
  function patch(live, before, after) {
    if (before.isEqualNode(after)) return live;
    if (kindOf(before) !== kindOf(after) || after.tagName === "IMG") {
      const next = adopt(after);
      live.replaceWith(next);
      return next;
    }
    patchAttributes(live, before, after);
    const had = holdsRows(before), has = holdsRows(after);
    if (had && has === false) {
      live.replaceChildren(...[...after.childNodes].map(adopt));
      return live;
    }
    if (had || had === null && has) {
      patchRows(live, before, after);
      return live;
    }
    const were = [...before.childNodes], now = [...after.childNodes], there = [...live.childNodes];
    now.forEach((node, index) => {
      const was = were[index], shown = there[index];
      if (!was || !shown) live.insertBefore(adopt(node), there[were.length] ?? null);
      else if (was instanceof Element && node instanceof Element && shown instanceof Element) patch(shown, was, node);
      else if (!was.isEqualNode(node)) shown.replaceWith(adopt(node));
    });
    for (const node of there.slice(now.length, were.length)) node.remove();
    return live;
  }
  function drawParsed(html, content, was) {
    const parsed = content.firstElementChild;
    if (!parsed) throw new Error("Nothing to draw");
    return { html, parsed, live: was ? patch(was.live, was.parsed, parsed) : adopt(parsed) };
  }

  // client/src/features/downloads/decisions.ts
  var NEXT_STATUS = { approve: "Approved", decline: "Declined" };
  function decided(item, decision) {
    if (decision === "unsure") return { ...item, unsure: true };
    return { ...item, requestStatus: decision === "approve" ? 2 : 3, mediaStatus: item.mediaStatus === "Pending" ? NEXT_STATUS[decision] : item.mediaStatus };
  }
  function withDecisions(items, decisions) {
    if (!decisions?.size) return items;
    return items.flatMap((item) => {
      const made = decisions.get(String(item.id)) ?? [];
      if (made.some(({ decision }) => decision === "remove")) return [];
      return [made.reduce((now, { decision }) => decided(now, decision), item)];
    });
  }

  // client/src/features/shared/last-shown.ts
  var LINE = 'class="je-not-updated" role="status" style="margin: 0 0 1em; opacity: 0.8;"';
  var notUpdatedHtml = (text, again = "") => text === null ? `<p ${LINE} hidden></p>` : `<p ${LINE}>${escapeHtml(text)} ${again}</p>`;

  // client/src/features/downloads/section-html.ts
  var isUnread = ({ P }, section) => P.state[section].length === 0 && P.state.unread?.has(section) === true;
  var notUpdatedNote = ({ JE, P }, section, messageKey) => P.state.notUpdated?.has(section) ? notUpdatedHtml(JE.t(messageKey), `<button type="button" class="emby-button raised" data-action="retry">${JE.escapeHtml(JE.t("discovery_retry"))}</button>`) : notUpdatedHtml(null);
  var placeholdersHtml = ({ JE, P }, section) => JE.core.ui.skeletonGrid(section !== "downloads" && P.state.placeholders?.[section] || 6).innerHTML;
  var loadErrorHtml = ({ JE, P }, message) => errorStateHtml(P.state.signedOut ? JE.t("error_signed_out") : message, JE.t?.("discovery_retry") || "Try again", 'data-action="retry"');
  var emptyHtml = (text) => `
        <div class="je-empty-state">
          <div>${text}</div>
        </div>
      `;

  // client/src/features/downloads/render.ts
  var REST_MS = 80;
  function install(deps) {
    const { JE, P, host, ctx } = deps;
    const life = export02(deps);
    if (life.installed.has("render")) return;
    life.installed.add("render");
    const state = P.state;
    const renderRequestCard = P.renderRequestCard;
    const renderIssueCard = P.renderIssueCard;
    const renderHistoryCard = P.renderHistoryCard;
    const hydrateAvatarImages = P.hydrateAvatarImages;
    const hydrateExternalLinks = P.hydrateExternalLinks;
    const handleRequestAction = P.handleRequestAction;
    const handleApproveWithOptions = P.handleApproveWithOptions;
    const handleRemoveRequest = P.handleRemoveRequest;
    function runAction(action, value) {
      const handlers = {
        "requests-filter": () => P.filterRequests(value || "all"),
        "issues-filter": () => P.filterIssues(value || ""),
        "requests-prev": () => P.prevPage(),
        "requests-next": () => P.nextPage(),
        "issues-prev": () => P.prevIssuesPage(),
        "issues-next": () => P.nextIssuesPage(),
        "history-prev": () => P.prevHistoryPage(),
        "history-next": () => P.nextHistoryPage(),
        "retry": () => P.retry(),
        "refresh": () => {
          const button = claimContainer(state)?.querySelector(".je-page-refresh");
          if (button) pressRefresh(button, () => P.loadAllData());
        },
        "search": () => {
          state.downloadsSearchVisible = !state.downloadsSearchVisible;
          state.downloadsSearchQuery = "";
          renderSection("downloads");
        }
      };
      const handler = Object.prototype.hasOwnProperty.call(handlers, action) ? handlers[action] : void 0;
      if (!handler) return false;
      handler();
      return true;
    }
    function prepareAction(action, value) {
      const [list, kind] = action.split("-");
      if (list !== "requests" && list !== "issues" && list !== "history") return;
      if (kind === "filter") P.prepareChoice(list, 1, value);
      else P.prepareChoice(list, state[`${list}Page`] + (kind === "next" ? 1 : -1));
    }
    function pagerHtml(list, page, totalPages) {
      if (totalPages <= 1) return "";
      const button = (action, name, icon, disabled) => `<button is="emby-button" type="button" class="emby-button" data-action="${list}-${action}" aria-label="${JE.escapeHtml(name)}" ${disabled ? "disabled" : ""}><span class="material-icons" aria-hidden="true">${icon}</span></button>`;
      return `
          <div class="je-pagination">
            ${button("prev", JE.t?.("header_previous_page") || "Previous page", "chevron_left", page <= 1)}
            <span>${Number(page)} / ${Number(totalPages)}</span>
            ${button("next", JE.t?.("header_next_page") || "Next page", "chevron_right", page >= totalPages)}
          </div>
        `;
    }
    function buildRequestsSection() {
      let html = "";
      if (JE.pluginConfig?.JellyseerrEnabled) {
        html += `<div class="je-downloads-section je-requests-section">`;
        const labelRequests = JE.t && JE.t("requests_requests") || "Requests";
        html += `<h2><span class="je-msym-rounded je-section-icon" aria-hidden="true">playlist_add_check</span>${labelRequests}</h2>`;
        const labelAll = JE.t && JE.t("jellyseerr_discover_all") || "All";
        const labelPending = JE.t && JE.t("jellyseerr_btn_pending") || "Pending Approval";
        const labelProcessing = JE.t && JE.t("jellyseerr_btn_processing") || "Processing";
        const labelAvailable = JE.t && JE.t("jellyseerr_btn_available") || "Available";
        const labelComingSoon = JE.t && JE.t("requests_coming_soon") || "Coming Soon";
        const noAccount = state.requestsNoAccount && !isUnread(deps, "requests");
        if (!noAccount) html += `
            <div class="je-requests-tabs">
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${state.requestsFilter === "all" ? "active" : ""}" data-action="requests-filter" data-value="all">${labelAll}</button>
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${state.requestsFilter === "pending" ? "active" : ""}" data-action="requests-filter" data-value="pending">${labelPending}</button>
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${state.requestsFilter === "processing" ? "active" : ""}" data-action="requests-filter" data-value="processing">${labelProcessing}</button>
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${state.requestsFilter === "comingsoon" ? "active" : ""}" data-action="requests-filter" data-value="comingsoon">${labelComingSoon}</button>
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${state.requestsFilter === "available" ? "active" : ""}" data-action="requests-filter" data-value="available">${labelAvailable}</button>
            </div>
          `;
        if (noAccount) {
          html += emptyHtml(JE.t?.("jellyseerr_icon_no_user_tooltip") || "User not found on Seerr");
        } else if (isUnread(deps, "requests")) {
          html += placeholdersHtml(deps, "requests");
          html += pagerHtml("requests", state.requestsPage, state.requestsTotalPages);
        } else if (state.requestsError) {
          html += loadErrorHtml(deps, JE.t?.("requests_requests_load_failed") || "Unable to load requests");
        } else {
          html += notUpdatedNote(deps, "requests", "requests_requests_load_failed");
          let filteredRequests = withDecisions(state.requests, state.decisions);
          const hiddenContent = ctx.peer("hiddenContent");
          if (hiddenContent) filteredRequests = hiddenContent.filterRequestItems(filteredRequests);
          if (state.requestsFilter === "processing") {
            filteredRequests = filteredRequests.filter((item) => {
              return item.mediaStatus !== "Partially Available";
            });
          }
          if (filteredRequests.length === 0) {
            if (!state.requestsPartial) html += `
                    <div class="je-empty-state">
                        <div>${JE.t?.("requests_no_requests_found") || "No requests found"}</div>
                    </div>
                `;
          } else {
            html += `<div class="je-downloads-grid je-requests-grid">`;
            filteredRequests.forEach((item) => {
              html += renderRequestCard(item).trim();
            });
            html += `</div>`;
          }
          if (state.requestsPartial) html += `<div class="je-requests-more">${placeholdersHtml(deps, "requests")}</div>`;
          html += pagerHtml("requests", state.requestsPage, state.requestsTotalPages);
        }
        html += `</div>`;
      }
      return html;
    }
    function buildIssuesSection() {
      let html = "";
      if (JE.pluginConfig?.JellyseerrEnabled && JE.pluginConfig?.DownloadsPageShowIssues && !state.issuesPermissionDenied) {
        html += `<div class="je-downloads-section je-issues-section">`;
        const labelIssues = JE.t && JE.t("jellyseerr_existing_issues") || "Issues";
        html += `<h2><span class="je-msym-rounded je-section-icon" aria-hidden="true">warning</span>${labelIssues}</h2>`;
        const labelOpen = JE.t && JE.t("jellyseerr_issue_open") || "Open";
        const labelResolved = JE.t && JE.t("jellyseerr_issue_resolved") || "Resolved";
        html += `
        <div class="je-issues-tabs">
          <button is="emby-button" type="button" class="je-issues-tab emby-button ${state.issuesFilter === "open" ? "active" : ""}" data-action="issues-filter" data-value="open">${labelOpen}</button>
          <button is="emby-button" type="button" class="je-issues-tab emby-button ${state.issuesFilter === "resolved" ? "active" : ""}" data-action="issues-filter" data-value="resolved">${labelResolved}</button>
        </div>
      `;
        if (isUnread(deps, "issues")) {
          html += placeholdersHtml(deps, "issues");
          html += pagerHtml("issues", state.issuesPage, state.issuesTotalPages);
        } else if (state.issuesError) {
          html += loadErrorHtml(deps, JE.t?.("jellyseerr_load_issues_error") || "Unable to load issues");
        } else {
          html += notUpdatedNote(deps, "issues", "jellyseerr_load_issues_error");
          if (state.issues.length === 0) {
            html += emptyHtml(JE.t?.("jellyseerr_no_issues_yet") || "No issues found");
          } else {
            html += `<div class="je-downloads-grid je-issues-grid">`;
            state.issues.forEach((issue) => {
              html += renderIssueCard(issue).trim();
            });
            html += `</div>`;
          }
          html += pagerHtml("issues", state.issuesPage, state.issuesTotalPages);
        }
        html += `</div>`;
      }
      return html;
    }
    function buildHistorySection() {
      let html = "";
      if (JE.pluginConfig?.ShowDownloadsInRequests !== false && JE.pluginConfig?.DownloadsShowHistory !== false && state.historyVisible !== false) {
        html += `<div class="je-downloads-section je-history-section">`;
        const labelHistory = JE.t && JE.t("requests_history") || "History";
        html += `<h2><span class="je-msym-rounded je-section-icon" aria-hidden="true">history</span>${labelHistory}</h2>`;
        if (isUnread(deps, "history")) {
          html += placeholdersHtml(deps, "history");
          html += pagerHtml("history", state.historyPage, state.historyTotalPages);
        } else if (state.historyError) {
          html += loadErrorHtml(deps, state.historyUnchecked ? uncheckedTitlesText(JE.t) : JE.t?.("requests_history_load_failed") || "Unable to load history");
          html += pagerHtml("history", state.historyPage, state.historyTotalPages);
        } else {
          html += notUpdatedNote(deps, "history", "requests_history_load_failed");
          if (state.history.length === 0) {
            html += emptyHtml(JE.t?.("requests_no_history_found") || "No history found");
          } else {
            html += `<div class="je-downloads-grid je-history-grid">`;
            state.history.forEach((item) => {
              html += renderHistoryCard(item).trim();
            });
            html += `</div>`;
          }
          html += pagerHtml("history", state.historyPage, state.historyTotalPages);
        }
        html += `</div>`;
      }
      return html;
    }
    const buildTitle = () => pageHeaderHtml(
      { title: JE.t?.("requests_requests") || "Requests", icon: "download" },
      refreshButtonHtml(JE.t?.("common_refresh") || "Refresh", 'data-action="refresh"')
    );
    const PARTS = {
      title: buildTitle,
      downloads: P.buildDownloadsSection,
      requests: buildRequestsSection,
      issues: buildIssuesSection,
      history: buildHistorySection
    };
    const ORDER = Object.keys(PARTS);
    const surfaces = /* @__PURE__ */ new WeakMap();
    function renderPage(targetContainer) {
      if (targetContainer) state._customTabContainer = targetContainer;
      const container = targetContainer ?? claimContainer(state);
      if (!container) return;
      if (!surfaces.has(container)) {
        surfaces.set(container, /* @__PURE__ */ new Map());
        container.replaceChildren();
      }
      for (const section of ORDER) renderSection(section, container);
      if (targetContainer) {
        hydrateAvatarImages(container);
        void hydrateExternalLinks(container);
      }
    }
    function renderSection(section, container = claimContainer(state)) {
      if (!container) return;
      const surface = surfaces.get(container);
      if (!surface) {
        renderPage();
        return;
      }
      listen(container);
      for (const [name, { live }] of surface) if (live.parentNode !== container) surface.delete(name);
      const was = surface.get(section), html = PARTS[section]();
      if (html === (was?.html ?? "")) return;
      if (!html) {
        was?.live.remove();
        surface.delete(section);
        return;
      }
      const active = document.activeElement, template = document.createElement("template");
      template.innerHTML = html;
      const now = drawParsed(html, template.content, was);
      surface.set(section, now);
      if (!was) {
        const before = ORDER.slice(0, ORDER.indexOf(section)).map((name) => surface.get(name)?.live).filter(Boolean).pop();
        container.insertBefore(now.live, before ? before.nextSibling : container.firstChild);
      }
      hydrateAvatarImages(now.live);
      hydrateExternalLinks(now.live);
      if (section === "requests") for (const button of now.live.querySelectorAll('button[data-older][aria-disabled="true"]')) setIdle(button, true);
      if (active instanceof HTMLElement && active !== document.activeElement && container.contains(active)) active.focus({ preventScroll: true });
    }
    function readyOptions(event) {
      if (event.target instanceof Element && event.target.closest(".je-request-options-btn")) P.prepareOptions();
    }
    function listen(container) {
      if (container.dataset.jeRequestsActionsBound) return;
      container.dataset.jeRequestsActionsBound = "true";
      hideBrokenPictures(container);
      container.addEventListener("input", (e) => {
        if (!(e.target instanceof HTMLInputElement) || !e.target.matches(".je-downloads-search-input")) return;
        state.downloadsSearchQuery = e.target.value;
        renderSection("downloads");
      });
      let resting;
      container.addEventListener("pointerover", (e) => {
        clearTimeout(resting);
        const button = e.target instanceof Element ? e.target.closest("[data-action]") : null;
        if (button) resting = setTimeout(() => {
          prepareAction(button.dataset.action || "", button.dataset.value);
        }, REST_MS);
        else readyOptions(e);
      });
      container.addEventListener("focusin", readyOptions);
      container.addEventListener("pointerleave", () => {
        clearTimeout(resting);
      });
      container.addEventListener("click", (e) => {
        if (!(e.target instanceof Element)) return;
        const actionBtn = e.target.closest("[data-action]");
        if (actionBtn && container.contains(actionBtn) && runAction(actionBtn.dataset.action || "", actionBtn.dataset.value)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        const statusTab = e.target.closest(".je-downloads-tab");
        if (statusTab) {
          e.preventDefault();
          state.downloadsActiveTab = statusTab.getAttribute("data-tab") || "all";
          renderSection("downloads");
          return;
        }
        if (e.detail > 1) {
          if (e.target.closest("a.je-request-title-link")) e.preventDefault();
          return;
        }
        const playBtn = e.target.closest(".je-request-watch-btn, .je-request-title-link");
        if (playBtn) {
          if (playBtn.matches("a[href]") && (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) return;
          const mediaId = playBtn.getAttribute("data-media-id");
          if (mediaId && host.Emby?.Page?.showItem) {
            e.preventDefault();
            e.stopPropagation();
            host.Emby.Page.showItem(mediaId);
          } else if (!playBtn.matches("a[href]")) {
            e.preventDefault();
            e.stopPropagation();
          }
          return;
        }
        const approveBtn = e.target.closest(".je-request-approve-btn");
        if (approveBtn) {
          e.preventDefault();
          e.stopPropagation();
          handleRequestAction(approveBtn, "approve");
          return;
        }
        const optionsBtn = e.target.closest(".je-request-options-btn");
        if (optionsBtn) {
          e.preventDefault();
          e.stopPropagation();
          void handleApproveWithOptions(optionsBtn);
          return;
        }
        const declineBtn = e.target.closest(".je-request-decline-btn");
        if (declineBtn) {
          e.preventDefault();
          e.stopPropagation();
          handleRequestAction(declineBtn, "decline");
          return;
        }
        const removeBtn = e.target.closest(".je-request-remove-btn");
        if (removeBtn) {
          e.preventDefault();
          e.stopPropagation();
          handleRemoveRequest(removeBtn);
          return;
        }
        const viewIssueBtn = e.target.closest(".je-issue-view-btn");
        if (viewIssueBtn && !viewIssueBtn.classList.contains("is-disabled")) {
          e.preventDefault();
          e.stopPropagation();
          const tmdbId = viewIssueBtn.getAttribute("data-issue-tmdb-id");
          const mediaType = viewIssueBtn.getAttribute("data-issue-media-type");
          const title = viewIssueBtn.getAttribute("data-issue-title") || "";
          const backdropUrl = viewIssueBtn.getAttribute("data-issue-backdrop") || null;
          const issueReporter = ctx.peer("jellyseerrIssueReporter");
          if (tmdbId && mediaType && issueReporter?.showReportModal) {
            issueReporter.showReportModal(tmdbId, title, mediaType, backdropUrl, null);
          }
          return;
        }
        const card = e.target.closest(".je-download-card, .je-request-card, .je-issue-card");
        if (card) {
          const mediaId = card.getAttribute("data-media-id");
          if (mediaId && host.Emby?.Page?.showItem) {
            openItem(mediaId);
          }
        }
      });
    }
    function createPageContainer() {
      let page = document.getElementById("je-downloads-page");
      if (!page) {
        page = document.createElement("div");
        page.id = "je-downloads-page";
        page.className = "page type-interior mainAnimatedPage hide";
        page.setAttribute("data-title", JE.t?.("requests_requests") || "Requests");
        page.setAttribute("data-backbutton", "true");
        page.setAttribute("data-url", "#/downloads");
        page.setAttribute("data-type", "custom");
        page.innerHTML = `
        <div data-role="content">
          <div class="content-primary je-downloads-page">
            <div id="je-downloads-container" style="padding-top: 5em;"></div>
          </div>
        </div>
      `;
        const mainContent = document.querySelector(".mainAnimatedPages");
        if (mainContent) {
          mainContent.appendChild(page);
        } else {
          document.body.appendChild(page);
        }
      }
      return page;
    }
    P.renderPage = renderPage;
    P.renderSection = renderSection;
    P.createPageContainer = createPageContainer;
  }

  // client/src/features/downloads/render-entry.ts
  install(export0());
})();
})();
//# sourceMappingURL=requests-page-render.js.map
