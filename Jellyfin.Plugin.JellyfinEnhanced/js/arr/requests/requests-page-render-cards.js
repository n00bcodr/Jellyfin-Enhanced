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

  // client/src/core/http-url.ts
  function parseHttpUrl(value, base) {
    try {
      const url = new URL(value, base);
      return url.protocol === "http:" || url.protocol === "https:" ? url : null;
    } catch {
      return null;
    }
  }

  // client/src/features/downloads/validation.ts
  function record(v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
  }
  function response(v) {
    if (!record(v)) throw new Error("Invalid downloads response");
    return v;
  }
  function text(v) {
    if (v == null) return void 0;
    if (typeof v !== "string") throw new Error("Invalid text");
    return v;
  }
  function readLinks(v) {
    const r = response(v);
    const result = {};
    for (const key of ["movies", "series"]) {
      if (r[key] == null) continue;
      const entries = response(r[key]);
      const out = {};
      for (const [id, v2] of Object.entries(entries)) {
        const entry = response(v2);
        out[id] = { matches: Array.isArray(entry.matches) ? entry.matches.map((m) => {
          const r2 = response(m);
          return { urlMappings: text(r2.urlMappings) || "", instanceUrl: text(r2.instanceUrl) || "", titleSlug: text(r2.titleSlug) || "" };
        }) : [] };
      }
      result[key] = out;
    }
    return result;
  }
  function safeUrl(value, base) {
    return value && parseHttpUrl(value, base)?.href || "";
  }
  function serviceUrl(value, path, base) {
    const validated = safeUrl(value, base);
    if (!validated) return "";
    const url = new URL(validated);
    url.pathname = url.pathname.replace(/\/+$/, "") + "/" + path;
    return url.href;
  }

  // client/generated-shared/stub/client/src/features/downloads/runtime.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/downloads/runtime");
  var export02 = /* @__PURE__ */ sharedExport(shared2, "runtime");

  // client/src/features/downloads/status.ts
  var ALL_TAB = "all";
  function statusKey(status) {
    const key = String(status || "unknown").toLowerCase();
    return key === ALL_TAB ? "status-all" : key;
  }
  var own = (values, key) => Object.prototype.hasOwnProperty.call(values, key) ? values[key] : void 0;
  function colorKey(colors, status) {
    const key = statusKey(status);
    return own(colors, key) === void 0 ? "unknown" : key;
  }
  function statusColor(STATUS_COLORS, status) {
    return STATUS_COLORS[colorKey(STATUS_COLORS, status)] ?? "";
  }

  // client/src/features/downloads/downloads-controls.ts
  function downloadsControlsHtml(deps) {
    const { JE, P } = deps;
    const state = P.state;
    const { translateStatus, getDownloadStatuses } = P;
    const escapeHtml2 = JE.escapeHtml;
    function tabHtml(status, label, count) {
      return `<button is="emby-button" type="button" class="je-downloads-tab emby-button ${state.downloadsActiveTab === status ? "active" : ""}" data-tab="${escapeHtml2(status)}">
            <span>${escapeHtml2(label)}</span>
            <span class="je-downloads-tab-count">${Number(count)}</span>
          </button>`;
    }
    function tabs() {
      const statuses = state.downloads.length > 0 ? getDownloadStatuses() : [];
      const picked = state.downloadsActiveTab;
      if (picked !== ALL_TAB && !statuses.some(([status]) => status === picked)) statuses.push([picked, 0]);
      return statuses;
    }
    function controlsHtml() {
      const statuses = tabs();
      const searching = state.downloadsSearchVisible;
      if (statuses.length === 0 && !searching) return "";
      const total = statuses.reduce((sum, [, count]) => sum + count, 0);
      const search = searching ? `<div class="je-downloads-search-container">
            <span class="material-icons je-downloads-search-icon" aria-hidden="true">search</span>
            <input type="text" class="je-downloads-search-input" aria-label="${escapeHtml2(JE.t("discovery_filter_search"))}" value="${escapeHtml2(state.downloadsSearchQuery)}" autofocus>
          </div>` : "";
      const toggle = state.downloads.length > 0 || searching ? `<button class="je-downloads-search-toggle ${searching ? "active" : ""}" data-action="search" aria-label="${escapeHtml2(JE.t("discovery_filter_search"))}" aria-expanded="${searching ? "true" : "false"}">
              <span class="material-icons" aria-hidden="true">search</span>
            </button>` : "";
      return `<div class="je-downloads-controls"><div class="je-downloads-tabs">${tabHtml(ALL_TAB, translateStatus("All"), total)}${statuses.map(([status, count]) => tabHtml(status, translateStatus(status), count)).join("")}${toggle}</div>${search}</div>`;
    }
    return `<h2><span class="je-msym-rounded je-section-icon" aria-hidden="true">download</span>${JE.t?.("requests_downloads") || "Downloads"}</h2>${controlsHtml()}`;
  }

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // client/src/features/shared/last-shown.ts
  var LINE = 'class="je-not-updated" role="status" style="margin: 0 0 1em; opacity: 0.8;"';
  var notUpdatedHtml = (text2, again = "") => text2 === null ? `<p ${LINE} hidden></p>` : `<p ${LINE}>${escapeHtml(text2)} ${again}</p>`;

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
  function errorStateHtml(text2, retryLabel, retryAttrs = "") {
    ensurePageChromeCss();
    const button = retryLabel ? `<div><button type="button" ${retryAttrs}>${escapeHtml(retryLabel)}</button></div>` : "";
    return `<div class="je-page-state" role="alert">${escapeHtml(text2)}${button}</div>`;
  }

  // client/src/features/downloads/section-html.ts
  var isUnread = ({ P }, section) => P.state[section].length === 0 && P.state.unread?.has(section) === true;
  var notUpdatedNote = ({ JE, P }, section, messageKey) => P.state.notUpdated?.has(section) ? notUpdatedHtml(JE.t(messageKey), `<button type="button" class="emby-button raised" data-action="retry">${JE.escapeHtml(JE.t("discovery_retry"))}</button>`) : notUpdatedHtml(null);
  var placeholdersHtml = ({ JE, P }, section) => JE.core.ui.skeletonGrid(section !== "downloads" && P.state.placeholders?.[section] || 6).innerHTML;
  var loadErrorHtml = ({ JE, P }, message) => errorStateHtml(P.state.signedOut ? JE.t("error_signed_out") : message, JE.t?.("discovery_retry") || "Try again", 'data-action="retry"');
  var emptyHtml = (text2) => `
        <div class="je-empty-state">
          <div>${text2}</div>
        </div>
      `;

  // client/src/features/shared/unchecked-titles.ts
  function uncheckedTitlesText(translate) {
    return translate?.("titles_unchecked") || "Some titles are hidden because they couldn't be checked against your parental limits.";
  }

  // client/src/features/downloads/answers.ts
  var KEEP_MS = 30 * 6e4;
  var RECENT_MS = 30 * 6e4;

  // client/src/features/shared/url-domain.ts
  function avatarSource(avatar) {
    const path = avatar?.split(/[?#]/, 1)[0] ?? "";
    if (!avatar || !/^\/(?:avatar|avatarproxy|api\/v1\/avatar)\//i.test(path)) return null;
    try {
      const decoded = decodeURIComponent(path);
      if (/\.\.|:\/\/|[\\@%\p{Cc}]/u.test(decoded) || decoded.split("/").length !== path.split("/").length) return null;
    } catch {
      return null;
    }
    return `/JellyfinEnhanced/proxy/avatar?path=${encodeURIComponent(avatar)}`;
  }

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
  function mappedUrl(mappings, defaultUrl, serverAddress) {
    if (!defaultUrl) return null;
    const currentUrl = serverAddress.replace(/\/+$/, "").toLowerCase();
    for (const mapping of mappings) {
      if (currentUrl === mapping.jellyfinUrl.replace(/\/+$/, "").toLowerCase()) return mapping.arrUrl.replace(/\/$/, "");
    }
    return defaultUrl;
  }

  // client/src/core/tmdb-image.ts
  var isSafeTmdbImagePath = (path) => typeof path === "string" && /^\/[\w.-]+\.(?:jpe?g|png|webp|avif|svg)$/i.test(path);
  function tmdbImage(size, path) {
    const file = isSafeTmdbImagePath(path) ? path : "";
    return file && `https://image.tmdb.org/t/p/${size}${file}`;
  }

  // client/src/features/downloads/render-cards.ts
  var UNTITLED = '<span class="je-skeleton-text je-issue-untitled" aria-hidden="true"></span>';
  function install(deps) {
    const { JE, P, host, ctx } = deps;
    const life = export02(deps);
    if (life.installed.has("render-cards")) return;
    life.installed.add("render-cards");
    const state = P.state;
    const getStatusColors = P.getStatusColors;
    const formatTimeRemaining = P.formatTimeRemaining;
    const formatRelativeDate = P.formatRelativeDate;
    const getReleaseDateLabel = P.getReleaseDateLabel;
    const formatDownloadStats = P.formatDownloadStats;
    const etaHtml = (left) => escapeHtml2(JE.t?.("requests_eta", { time: formatTimeRemaining(left) ?? "" }) || `ETA: ${formatTimeRemaining(left)}`);
    const resolveRequestStatus = P.resolveRequestStatus;
    const getIssueMediaType = P.getIssueMediaType;
    const getIssueTmdbId = P.getIssueTmdbId;
    const translateStatus = P.translateStatus;
    const escapeHtml2 = JE.escapeHtml;
    const SONARR_ICON_URL = JE.cdn.selfhst("svg/sonarr.svg");
    const RADARR_ICON_URL = JE.cdn.selfhst("svg/radarr-light-hybrid-light.svg");
    const SEERR_ICON_URL = JE.cdn.selfhst("svg/seerr.svg");
    const rowKey = (...parts) => `data-row="${escapeHtml2(parts.map((part) => part ?? "").join("|"))}"`;
    const itemKey = (item) => item.id != null && item.id !== "" ? rowKey(item.source, item.instanceId ?? item.instanceName, item.id) : rowKey(item.source, item.instanceId ?? item.instanceName, item.title, item.subtitle, item.date);
    function renderDownloadCard(item) {
      const badgeColor = statusColor(getStatusColors(), item.status);
      const sourceIcon = item.source === "Sonarr" ? SONARR_ICON_URL : RADARR_ICON_URL;
      const sourceLabel = escapeHtml2(item.instanceName || item.source);
      const posterHtml = item.posterUrl ? `<img referrerpolicy="no-referrer" class="je-download-poster" src="${escapeHtml2(item.posterUrl)}" alt="" loading="lazy" data-je-hide-broken>` : `<div class="je-download-poster placeholder"></div>`;
      const progressHtml = `
      <div class="je-download-progress-container">
        <div class="je-download-progress">
          <div class="je-download-progress-bar" style="width: ${Math.max(0, Math.min(100, item.progress || 0))}%; background: ${badgeColor}"></div>
        </div>
        <div class="je-download-stats">
          <span>${Math.max(0, Math.min(100, item.progress || 0))}%</span>
          ${item.timeRemaining ? `<span>${etaHtml(item.timeRemaining)}</span>` : ""}
          ${item.totalSize ? `<bdi dir="ltr">${formatDownloadStats(item.totalSize, item.sizeRemaining)}</bdi>` : ""}
        </div>
      </div>
    `;
      return `
      <div class="je-download-card" ${itemKey(item)} ${item.jellyfinMediaId ? `data-media-id="${escapeHtml2(item.jellyfinMediaId)}"` : ""}>
        <div class="je-download-card-content">
          ${posterHtml}
          <div class="je-download-info">
            <div class="je-download-title" title="${escapeHtml2(item.title || "")}">${escapeHtml2(item.title || JE.t?.("requests_unknown") || "Unknown")}</div>
            ${item.subtitle ? `<div class="je-download-subtitle" title="${escapeHtml2(item.subtitle)}">${escapeHtml2(item.subtitle)}</div>` : ""}
            <div class="je-download-meta">
                <span class="je-download-badge je-arr-badge" title="${sourceLabel}"><img src="${sourceIcon}" alt="${sourceLabel}" loading="lazy"></span>
              <span class="je-download-badge" style="background: ${badgeColor}">${escapeHtml2(translateStatus(item.status))}</span>
            </div>
          </div>
        </div>
        ${progressHtml}
      </div>
    `;
    }
    function renderRequestCard(item) {
      const status = resolveRequestStatus(item.mediaStatus, item);
      const releaseDateLabel = getReleaseDateLabel(item);
      let posterHtml = "";
      if (item.posterUrl) {
        posterHtml = `<img referrerpolicy="no-referrer" class="je-request-poster" src="${escapeHtml2(item.posterUrl)}" alt="" loading="lazy">`;
      } else {
        posterHtml = `<div class="je-request-poster placeholder"></div>`;
      }
      let avatarHtml = "";
      if (item.requestedByAvatar) {
        avatarHtml = `<img class="je-request-avatar" data-avatar-src="${escapeHtml2(item.requestedByAvatar)}" alt="" loading="lazy" style="display:none" data-je-hide-broken>`;
      }
      let watchButton = "";
      if (item.jellyfinMediaId && (item.mediaStatus === "Available" || item.mediaStatus === "Partially Available")) {
        const playLabel = JE.t?.("jellyseerr_btn_available") || "Available";
        const playIcon = '<span class="material-icons" aria-hidden="true">play_arrow</span>';
        watchButton = `<button class="je-request-watch-btn" title="${escapeHtml2(playLabel)}" aria-label="${escapeHtml2(playLabel)}" data-media-id="${escapeHtml2(item.jellyfinMediaId)}">${playIcon}</button>`;
      }
      let approvalButtons = "";
      const locked = state.requestsOlder === "live" ? ' aria-disabled="true" data-older' : state.requestsOlder || item.unsure ? " disabled data-older" : "";
      if (state.canApproveRequests && item.requestStatus === 1 && item.id) {
        const approveLabel = JE.t?.("requests_approve") || "Approve";
        const declineLabel = JE.t?.("requests_decline") || "Decline";
        const optionsLabel = JE.t?.("requests_approve_with_options") || "Approve with options";
        const optionsBtn = JE.pluginConfig?.JellyseerrEnabled !== false && item.type !== "collection" ? `<button class="je-request-options-btn"${locked} data-request-id="${escapeHtml2(String(item.id))}" data-request-title="${escapeHtml2(item.title || "")}" title="${escapeHtml2(optionsLabel)}" aria-label="${escapeHtml2(optionsLabel)}"><span class="material-icons" aria-hidden="true">tune</span></button>` : "";
        approvalButtons = `
        ${optionsBtn}
        <button class="je-request-approve-btn"${locked} data-request-id="${escapeHtml2(String(item.id))}" title="${escapeHtml2(approveLabel)}" aria-label="${escapeHtml2(approveLabel)}"><span class="material-icons" aria-hidden="true">check</span></button>
        <button class="je-request-decline-btn"${locked} data-request-id="${escapeHtml2(String(item.id))}" title="${escapeHtml2(declineLabel)}" aria-label="${escapeHtml2(declineLabel)}"><span class="material-icons" aria-hidden="true">close</span></button>
      `;
      }
      let removeButton = "";
      if (item.canRemove === true && item.id) {
        const removeLabel = JE.t?.("requests_remove_request") || "Remove request";
        removeButton = `<button class="je-request-remove-btn"${locked} data-request-id="${escapeHtml2(String(item.id))}" data-request-title="${escapeHtml2(item.title || "")}" title="${escapeHtml2(removeLabel)}" aria-label="${escapeHtml2(removeLabel)}"><span class="material-icons" aria-hidden="true">delete</span></button>`;
      }
      let releaseDateHtml = "";
      if (releaseDateLabel) {
        const dateText = typeof releaseDateLabel === "object" ? releaseDateLabel.label : releaseDateLabel;
        const icon = typeof releaseDateLabel === "object" && releaseDateLabel.icon ? `<span class="material-icons je-release-date-icon" aria-hidden="true">${escapeHtml2(releaseDateLabel.icon)}</span>` : "";
        releaseDateHtml = `<span class="je-release-date-chip">${icon}${typeof dateText === "object" ? dateText.text || "" : escapeHtml2(dateText)}</span>`;
      }
      let seerrLinkHtml = "";
      const seerrLinksEnabled = JE.pluginConfig?.JellyseerrEnabled !== false && JE.pluginConfig?.JellyseerrShowDetailPageLink !== false;
      const seerrBase = safeUrl(ctx.peer("jellyseerrAPI")?.resolveJellyseerrBaseUrl?.() || "", host.location.href);
      if (item.tmdbId && seerrLinksEnabled && seerrBase) {
        const mediaType = item.type === "tv" ? "tv" : "movie";
        const seerrLabel = JE.t?.("jellyseerr_card_view_on_jellyseerr") || "View on Seerr";
        seerrLinkHtml = `<a is="emby-linkbutton" class="je-request-external-link" href="${escapeHtml2(serviceUrl(seerrBase, `${mediaType}/${item.tmdbId}`, host.location.href))}" target="_blank" rel="noopener noreferrer" title="${escapeHtml2(seerrLabel)}" aria-label="${escapeHtml2(seerrLabel)}"><img src="${SEERR_ICON_URL}" alt="Seerr"></a>`;
      }
      let externalLinksHtml = "";
      if (item.tmdbId) {
        externalLinksHtml = `<div class="je-request-external-links" data-tmdb-id="${escapeHtml2(String(item.tmdbId))}" data-tvdb-id="${escapeHtml2(String(item.tvdbId || ""))}" data-media-type="${escapeHtml2(item.type || "")}">${seerrLinkHtml}</div>`;
      }
      const titleContent = item.untitled && !item.title ? UNTITLED : escapeHtml2(item.title || JE.t?.("requests_unknown") || "Unknown");
      const skipTitleStop = watchButton && JE.core?.ui?.isTvLayout?.() ? ' tabindex="-1"' : "";
      const titleHtml = item.jellyfinMediaId && !(item.untitled && !item.title) ? `<a class="je-request-title je-request-title-link" href="#/details?id=${encodeURIComponent(item.jellyfinMediaId)}" data-media-id="${escapeHtml2(item.jellyfinMediaId)}"${skipTitleStop}>${titleContent}</a>` : `<div class="je-request-title">${titleContent}</div>`;
      return `
            <div class="je-request-card${item.isOrphaned ? " je-request-card-orphaned" : ""}" ${itemKey(item)}${state.requestsDatabase ? ` data-seerr="${escapeHtml2(state.requestsDatabase)}"` : ""}>
                <div class="je-request-poster-col">
                    ${posterHtml}
                    ${externalLinksHtml}
                </div>
                <div class="je-request-info">
                    <div class="je-request-header">
                      <div>
                        <div class="je-request-title-row">
                          ${titleHtml}
                          ${item.year ? `<span class="je-request-year">(${escapeHtml2(item.year)})</span>` : ""}
                        </div>
                        <div class="je-request-chips"><span class="je-requests-status-chip ${escapeHtml2(status.className)}">${escapeHtml2(status.label)}</span>${item.is4k === true ? ' <span class="je-requests-status-chip je-chip-4k">4K</span>' : ""}${releaseDateHtml ? ` ${releaseDateHtml}` : ""}</div>
                      </div>
                    </div>
                    <div class="je-request-meta">
                      <div class="je-request-meta-left">
                        ${avatarHtml}
                        <span>${escapeHtml2(item.requestedBy || JE.t?.("requests_unknown") || "Unknown")}</span>
                        ${item.createdAt ? `<span>&#8226;</span><span>${escapeHtml2(formatRelativeDate(item.createdAt))}</span>` : ""}
                      </div>
                    </div>
                    ${watchButton || approvalButtons || removeButton ? `<div class="je-request-actions">${watchButton}${approvalButtons}${removeButton}</div>` : ""}
                </div>
            </div>
        `;
    }
    function getIssueTypeLabel(issueType) {
      const labels = {
        1: JE.t?.("jellyseerr_report_issue_type_video") || "Video",
        2: JE.t?.("jellyseerr_report_issue_type_audio") || "Audio",
        3: JE.t?.("jellyseerr_report_issue_type_subtitles") || "Subtitles",
        4: JE.t?.("jellyseerr_report_issue_type_other") || "Other"
      };
      return labels[issueType || 4] || labels[4];
    }
    function getIssueStatusLabel(status) {
      const normalized = String(status || "").toLowerCase();
      const labelResolved = JE.t?.("jellyseerr_issue_resolved") || "Resolved";
      const labelOpen = JE.t?.("jellyseerr_issue_open") || "Open";
      if (normalized === "2" || normalized === "resolved") {
        return { label: labelResolved, className: "je-issue-status-resolved" };
      }
      return { label: labelOpen, className: "je-issue-status-open" };
    }
    function getIssueMediaTitle(issue) {
      const media = issue?.media || {};
      return media.title || media.name || media.originalTitle || media.originalName || JE.t?.("requests_unknown") || "Unknown";
    }
    function getIssueMediaYear(issue) {
      const media = issue?.media || {};
      const dateStr = media.releaseDate || media.firstAirDate || "";
      if (!dateStr || dateStr.length < 4) return "";
      return dateStr.substring(0, 4);
    }
    function getIssuePosterUrl(issue) {
      const media = issue?.media || {};
      return tmdbImage("w300", media.mediaInfo?.posterPath || media.mediaInfo?.poster_path) || media.posterUrl || tmdbImage("w300", media.posterPath);
    }
    function getIssueJellyfinMediaId(issue) {
      const media = issue?.media || {};
      return media.jellyfinMediaId || media.mediaInfo?.jellyfinMediaId || media.mediaInfo?.jellyfinMediaId4k || media.mediaInfo?.jellyfinMediaId4K || null;
    }
    function getIssueReporter(issue) {
      const user = issue?.createdBy || {};
      return user.jellyfinUsername || user.displayName || user.username || user.email || JE.t?.("requests_unknown") || "Unknown";
    }
    function getIssueAvatarUrl(issue) {
      return avatarSource(issue?.createdBy?.avatar) ?? "";
    }
    function getIssueMessage(issue) {
      if (issue?.message) return issue.message;
      const firstComment = Array.isArray(issue?.comments) ? issue.comments[0] : null;
      return firstComment?.message || "";
    }
    function renderIssueCard(issue) {
      const posterUrl = getIssuePosterUrl(issue);
      const title = getIssueMediaTitle(issue);
      const year = getIssueMediaYear(issue);
      const typeLabel = getIssueTypeLabel(issue?.issueType || issue?.problemType);
      const status = getIssueStatusLabel(issue?.status);
      const reporter = getIssueReporter(issue);
      const avatarUrl = getIssueAvatarUrl(issue);
      const message = getIssueMessage(issue);
      const mediaType = getIssueMediaType(issue);
      const tmdbId = getIssueTmdbId(issue);
      const canView = !!(tmdbId && mediaType);
      const jellyfinMediaId = getIssueJellyfinMediaId(issue);
      const posterHtml = posterUrl ? `<img referrerpolicy="no-referrer" class="je-request-poster" src="${escapeHtml2(posterUrl)}" alt="" loading="lazy" data-je-hide-broken>` : `<div class="je-request-poster placeholder"></div>`;
      const avatarHtml = avatarUrl ? `<img class="je-request-avatar" data-avatar-src="${escapeHtml2(avatarUrl)}" alt="" loading="lazy" style="display:none" data-je-hide-broken>` : "";
      return `
      <div class="je-issue-card" ${rowKey(issue?.id)} ${jellyfinMediaId ? `data-media-id="${escapeHtml2(jellyfinMediaId)}"` : ""}>
        ${posterHtml}
        <div class="je-issue-info">
          <div class="je-issue-title-row">
            <div class="je-issue-title">${issue.untitled ? UNTITLED : escapeHtml2(title)}${year ? ` <span class="je-request-year">(${escapeHtml2(year)})</span>` : ""}</div>
            <span class="je-issue-status-chip ${status.className}">${escapeHtml2(status.label)}</span>
            <span class="je-issue-type-chip">${escapeHtml2(typeLabel)}</span>
          </div>
          ${message ? `<div class="je-issue-message">${escapeHtml2(message)}</div>` : ""}
          <div class="je-issue-summary">
            ${avatarHtml}
            <span>${escapeHtml2(reporter)}</span>
            ${issue?.createdAt ? `<span>&#8226;</span><span>${escapeHtml2(formatRelativeDate(issue.createdAt))}</span>` : ""}
            <button class="je-issue-view-btn ${canView ? "" : "is-disabled"}" type="button" aria-label="${escapeHtml2(JE.t?.("requests_view_issue") || "View issue")}" ${canView ? `data-issue-tmdb-id="${escapeHtml2(tmdbId)}" data-issue-media-type="${escapeHtml2(mediaType)}" data-issue-title="${escapeHtml2(title)}" data-issue-backdrop="${escapeHtml2(tmdbImage("w1280", issue?.media?.backdropPath))}"` : "disabled"}>
              <span class="material-icons" aria-hidden="true">visibility</span>
            </button>
          </div>
        </div>
      </div>
    `;
    }
    function renderHistoryCard(item) {
      const sourceIcon = item.source === "Sonarr" ? SONARR_ICON_URL : RADARR_ICON_URL;
      const sourceLabel = escapeHtml2(item.instanceName || item.source);
      const isPartial = item.eventType === "partial";
      const isImported = item.eventType === "imported";
      const statusLabel = isPartial ? JE.t?.("downloads_history_partial") || "Partially Imported" : isImported ? JE.t?.("downloads_history_imported") || "Imported" : JE.t?.("downloads_history_failed") || "Import Failed";
      const statusClass = isPartial ? "je-chip-partial" : isImported ? "je-chip-available" : "je-chip-declined";
      const episodeSummary = item.episodeCount ? (JE.t?.("downloads_history_partial_summary") || "{imported}/{total} episodes imported").replace("{imported}", String(item.importedCount ?? 0)).replace("{total}", String(item.episodeCount)) : null;
      const posterHtml = item.posterUrl ? `<img referrerpolicy="no-referrer" class="je-request-poster" src="${escapeHtml2(item.posterUrl)}" alt="" loading="lazy" data-je-hide-broken>` : `<div class="je-request-poster placeholder"></div>`;
      return `
      <div class="je-request-card" ${itemKey(item)}>
        ${posterHtml}
        <div class="je-request-info">
          <div class="je-request-header">
            <div>
              <div class="je-request-title-row">
                <div class="je-request-title">${escapeHtml2(item.title || JE.t?.("requests_unknown") || "Unknown")}</div>
                ${item.subtitle ? `<span class="je-request-year">${escapeHtml2(item.subtitle)}</span>` : ""}
              </div>
              <span class="je-requests-status-chip ${statusClass}">${escapeHtml2(statusLabel)}</span>
              ${episodeSummary ? `<span class="je-download-subtitle">${escapeHtml2(episodeSummary)}</span>` : ""}
            </div>
          </div>
          <div class="je-request-meta">
            <div class="je-request-meta-left">
              <span class="je-download-badge je-arr-badge" title="${sourceLabel}"><img src="${sourceIcon}" alt="${sourceLabel}" loading="lazy"></span>
              <span>${sourceLabel}</span>
              ${item.date ? `<span>&#8226;</span><span>${escapeHtml2(formatRelativeDate(item.date))}</span>` : ""}
            </div>
          </div>
        </div>
      </div>
    `;
    }
    function renderSeasonPackCard(group) {
      const item = group.item;
      const badgeColor = statusColor(getStatusColors(), item.status);
      const posterHtml = item.posterUrl ? `<img referrerpolicy="no-referrer" class="je-download-poster" src="${escapeHtml2(item.posterUrl)}" alt="" loading="lazy" data-je-hide-broken>` : `<div class="je-download-poster placeholder"></div>`;
      const firstSize = group.episodes[0]?.totalSize || 0;
      const firstRemaining = group.episodes[0]?.sizeRemaining || 0;
      const isSeasonPackDownload = group.episodes.every(
        (ep) => ep.totalSize === firstSize && ep.sizeRemaining === firstRemaining
      );
      const totalSize = isSeasonPackDownload ? firstSize : group.episodes.reduce((sum, ep) => sum + (ep.totalSize || 0), 0);
      const sizeRemaining = isSeasonPackDownload ? firstRemaining : group.episodes.reduce((sum, ep) => sum + (ep.sizeRemaining || 0), 0);
      const progressHtml = `
      <div class="je-download-progress-container">
        <div class="je-download-progress">
          <div class="je-download-progress-bar" style="width: ${Math.max(0, Math.min(100, item.progress || 0))}%; background: ${badgeColor}"></div>
        </div>
        <div class="je-download-stats">
          <span>${Math.max(0, Math.min(100, item.progress || 0))}%</span>
          ${item.timeRemaining ? `<span>${etaHtml(item.timeRemaining)}</span>` : ""}
          ${totalSize ? `<bdi dir="ltr">${formatDownloadStats(totalSize, sizeRemaining)}</bdi>` : ""}
        </div>
      </div>
    `;
      return `
      <div class="je-download-card je-season-pack" ${rowKey("pack", item.source, item.instanceId ?? item.instanceName, item.title, item.seasonNumber, item.status)} ${item.jellyfinMediaId ? `data-media-id="${escapeHtml2(item.jellyfinMediaId)}"` : ""}>
        <div class="je-download-card-content">
          ${posterHtml}
          <div class="je-download-info">
            <div class="je-download-title" title="${escapeHtml2(item.title || "")}">${escapeHtml2(item.title || JE.t?.("requests_unknown") || "Unknown")}</div>
            <div class="je-download-subtitle">${escapeHtml2(JE.t?.("requests_season") || "Season")} ${escapeHtml2(item.seasonNumber)} (${escapeHtml2(group.episodeCount)} ${escapeHtml2(JE.t?.("requests_episodes") || "episodes")})</div>
            <div class="je-download-meta">
              <span class="je-download-badge je-arr-badge" title="Sonarr"><img src="${SONARR_ICON_URL}" alt="Sonarr" loading="lazy"></span>
              <span class="je-download-badge" style="background: ${badgeColor}">${escapeHtml2(translateStatus(item.status))}</span>
              ${group.episodeRange ? `<span class="je-download-badge" style="background: rgba(128,128,128,0.4)">${escapeHtml2(group.episodeRange)}</span>` : ""}
            </div>
          </div>
        </div>
        ${progressHtml}
      </div>
    `;
    }
    const ARR_LINKS_BATCH_MAX_IDS = 100;
    const ARR_LINKS_FIRST_CHUNK = 6;
    let links = { owner: "", at: 0, known: /* @__PURE__ */ new Map(), asked: /* @__PURE__ */ new Set() };
    function currentLinks() {
      const owner = JSON.stringify([JE.session?.getEpoch(), host.ApiClient?.getCurrentUserId(), host.ApiClient?.serverAddress?.()]);
      if (links.owner !== owner || Date.now() - links.at > KEEP_MS) links = { owner, at: Date.now(), known: /* @__PURE__ */ new Map(), asked: /* @__PURE__ */ new Set() };
      return links;
    }
    function buildArrLinkButton(mediaType, tmdbId, data) {
      const match = (data?.matches || [])[0];
      const address = match ? mappedUrl(parseUrlMappings(match.urlMappings), match.instanceUrl, host.ApiClient?.serverAddress?.() || window.location.origin) : null;
      const url = safeUrl(address || "", host.location.href);
      if (mediaType === "movie") {
        if (!url) return null;
        return `<a is="emby-linkbutton" class="je-request-external-link" data-arr href="${escapeHtml2(serviceUrl(url, `movie/${encodeURIComponent(tmdbId)}`, host.location.href))}" target="_blank" rel="noopener noreferrer" title="${escapeHtml2(JE.t?.("requests_open_in_app", { app: "Radarr" }) || "Open in Radarr")}" aria-label="${escapeHtml2(JE.t?.("requests_open_in_app", { app: "Radarr" }) || "Open in Radarr")}"><img src="${RADARR_ICON_URL}" alt="Radarr"></a>`;
      }
      if (!url || !match?.titleSlug) return null;
      return `<a is="emby-linkbutton" class="je-request-external-link" data-arr href="${escapeHtml2(serviceUrl(url, `series/${encodeURIComponent(match.titleSlug)}`, host.location.href))}" target="_blank" rel="noopener noreferrer" title="${escapeHtml2(JE.t?.("requests_open_in_app", { app: "Sonarr" }) || "Open in Sonarr")}" aria-label="${escapeHtml2(JE.t?.("requests_open_in_app", { app: "Sonarr" }) || "Open in Sonarr")}"><img src="${SONARR_ICON_URL}" alt="Sonarr"></a>`;
    }
    const mayLink = () => JE.pluginConfig?.ArrLinksEnabled === true && JE.helpers.isAdmin();
    function fillLinks(container) {
      const { known, asked } = currentLinks();
      const open = { movie: /* @__PURE__ */ new Set(), tv: /* @__PURE__ */ new Set() };
      for (const slot of container.querySelectorAll(".je-request-external-links[data-tmdb-id]")) {
        if (filled.has(slot)) continue;
        const tmdbId = slot.getAttribute("data-tmdb-id");
        const mediaType = slot.getAttribute("data-media-type") === "tv" ? "tv" : "movie";
        const rawId = (mediaType === "movie" ? tmdbId : slot.getAttribute("data-tvdb-id") || "")?.trim() ?? "";
        if (!tmdbId || !/^\d+$/.test(rawId) || !(Number(rawId) > 0) || Number(rawId) > 2147483647) continue;
        const id = String(Number(rawId)), key = `${mediaType} ${id}`;
        const entry = known.get(key);
        if (entry === void 0) {
          if (!asked.has(key)) open[mediaType].add(id);
          continue;
        }
        filled.add(slot);
        const button = entry && buildArrLinkButton(mediaType, tmdbId, entry) || "";
        if (button === (linkOf.get(slot) ?? "")) continue;
        slot.querySelector("[data-arr]")?.remove();
        slot.insertAdjacentHTML("beforeend", button);
        linkOf.set(slot, button);
      }
      return { movie: [...open.movie], tv: [...open.tv] };
    }
    let filled = /* @__PURE__ */ new WeakSet();
    let linkOf = /* @__PURE__ */ new WeakMap();
    function renewLinks() {
      links.owner = "";
      filled = /* @__PURE__ */ new WeakSet();
      if (mayLink()) {
        for (const slot of document.querySelectorAll(".je-downloads-section")) void hydrateExternalLinks(slot);
        return;
      }
      linkOf = /* @__PURE__ */ new WeakMap();
      document.querySelectorAll(".je-request-external-link[data-arr]").forEach((link) => {
        link.remove();
      });
    }
    async function hydrateExternalLinks(container) {
      const lease = life.captureIdentity();
      if (!lease.current() || !mayLink()) return;
      const open = fillLinks(container);
      const mine = currentLinks();
      const lookUp = async (mediaType, ids) => {
        ids.forEach((id) => mine.asked.add(`${mediaType} ${id}`));
        try {
          const answer = readLinks(await JE.core.api.plugin(`/arr/links?${mediaType === "movie" ? "tmdbIds" : "tvdbIds"}=${ids.join(",")}`, { priority: "low" }));
          const entries = answer[mediaType === "movie" ? "movies" : "series"];
          for (const id of ids) mine.known.set(`${mediaType} ${id}`, entries && Object.prototype.hasOwnProperty.call(entries, id) ? entries[id] ?? null : null);
        } catch {
        } finally {
          ids.forEach((id) => mine.asked.delete(`${mediaType} ${id}`));
        }
        if (lease.current() && mine === currentLinks() && mayLink()) fillLinks(document.body);
      };
      const chunks = [];
      for (const mediaType of ["movie", "tv"]) {
        const ids = open[mediaType];
        if (ids.length) chunks.push(lookUp(mediaType, ids.slice(0, ARR_LINKS_FIRST_CHUNK)));
      }
      for (const mediaType of ["movie", "tv"]) {
        for (let i = ARR_LINKS_FIRST_CHUNK; i < open[mediaType].length; i += ARR_LINKS_BATCH_MAX_IDS) {
          chunks.push(lookUp(mediaType, open[mediaType].slice(i, i + ARR_LINKS_BATCH_MAX_IDS)));
        }
      }
      await Promise.all(chunks);
    }
    function buildDownloadsSection() {
      if (JE.pluginConfig?.ShowDownloadsInRequests === false) return "";
      let html = `<div class="je-downloads-section je-active-downloads-section">${downloadsControlsHtml(deps)}`;
      if (isUnread(deps, "downloads")) {
        html += placeholdersHtml(deps, "downloads");
      } else if (state.downloadsError) {
        html += loadErrorHtml(deps, JE.t?.("requests_downloads_load_failed") || "Unable to load downloads");
      } else if (state.downloads.length === 0 && state.downloadsUnchecked) {
        html += loadErrorHtml(deps, uncheckedTitlesText(JE.t));
      } else if (state.downloads.length === 0) {
        html += notUpdatedNote(deps, "downloads", "requests_downloads_load_failed") + emptyHtml(JE.t?.("requests_no_active_downloads") || "No active downloads");
      } else {
        html += notUpdatedNote(deps, "downloads", "requests_downloads_load_failed");
        const filteredDownloads = P.getFilteredDownloads();
        if (filteredDownloads.length === 0) {
          html += emptyHtml(JE.t?.("requests_no_downloads_found") || "No downloads found");
        } else {
          html += `<div class="je-downloads-grid">`;
          for (const group of P.groupDownloads(filteredDownloads)) {
            html += (group.type === "seasonPack" ? renderSeasonPackCard(group) : renderDownloadCard(group.item)).trim();
          }
          html += `</div>`;
        }
      }
      return html + `</div>`;
    }
    P.renderDownloadCard = renderDownloadCard;
    P.buildDownloadsSection = buildDownloadsSection;
    P.renderRequestCard = renderRequestCard;
    P.hydrateExternalLinks = hydrateExternalLinks;
    P.renewLinks = renewLinks;
    P.renderIssueCard = renderIssueCard;
    P.renderHistoryCard = renderHistoryCard;
    P.renderSeasonPackCard = renderSeasonPackCard;
  }

  // client/src/features/downloads/render-cards-entry.ts
  install(export0());
})();
})();
//# sourceMappingURL=requests-page-render-cards.js.map
