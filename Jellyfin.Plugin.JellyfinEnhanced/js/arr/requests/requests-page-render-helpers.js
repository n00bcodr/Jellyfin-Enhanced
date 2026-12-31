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

  // client/src/features/downloads/status.ts
  var ALL_TAB = "all";
  var STATUS_ORDER = ["downloading", "queued", "paused", "importing", "completed", "warning", "failed", "unknown"];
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
  function statusLabel(labels, status) {
    const sent = String(status || "unknown");
    return own(labels, sent) ?? own(labels, sent.toLowerCase()) ?? sent;
  }
  function compareStatus(a, b) {
    const rank = (key) => {
      const at = STATUS_ORDER.indexOf(key);
      return at === -1 ? STATUS_ORDER.length : at;
    };
    return rank(a) - rank(b);
  }

  // client/src/features/downloads/domain.ts
  function formatEpisodeRanges(numbers) {
    const sorted = distinctEpisodes(numbers);
    const label = (episode) => `E${String(episode).padStart(2, "0")}`;
    const parts = [];
    let start, end;
    const close = () => {
      if (start === void 0 || end === void 0) return;
      parts.push(start === end ? label(start) : `${label(start)}-${label(end)}`);
    };
    for (const episode of sorted) {
      if (end !== void 0 && episode === end + 1) {
        end = episode;
        continue;
      }
      close();
      start = end = episode;
    }
    close();
    return parts.join(", ");
  }
  function distinctEpisodes(numbers) {
    return [...new Set(numbers.filter((n) => Number.isFinite(n)))].sort((a, b) => a - b);
  }
  function groupDownloads(downloads) {
    const grouped = [];
    const seasonPackMap = /* @__PURE__ */ new Map();
    for (const item of downloads) {
      if (item.source === "Sonarr" && item.seasonNumber != null) {
        const key = JSON.stringify([item.source, item.instanceId ?? item.instanceName, item.title, item.seasonNumber, item.progress, statusKey(item.status)]);
        if (!seasonPackMap.has(key)) {
          seasonPackMap.set(key, []);
        }
        const bucket = seasonPackMap.get(key);
        if (bucket) bucket.push(item);
      } else {
        grouped.push({ type: "single", item });
      }
    }
    for (const [, episodes] of seasonPackMap) {
      if (episodes.length >= 3) {
        const first = episodes[0];
        if (!first) continue;
        const numbers = episodes.map((e) => e.episodeNumber);
        grouped.push({
          type: "seasonPack",
          item: first,
          episodes,
          episodeRange: formatEpisodeRanges(numbers),
          // Distinct episodes, the same numbers the range label lists (a queue can repeat one). Rows without numbers count as rows.
          episodeCount: distinctEpisodes(numbers).length || episodes.length
        });
      } else {
        for (const ep of episodes) {
          grouped.push({ type: "single", item: ep });
        }
      }
    }
    return grouped;
  }

  // client/generated-shared/stub/client/src/features/downloads/runtime.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/downloads/runtime");
  var export02 = /* @__PURE__ */ sharedExport(shared2, "runtime");

  // client/src/features/shared/host.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize first");
    return host.JellyfinEnhanced;
  }

  // client/src/features/shared/date-locale.ts
  var dateLocale = () => bridge().core?.mediaLanguage?.dateLocale?.();
  var shortDate = (date) => date.toLocaleDateString(dateLocale(), { day: "numeric", month: "short", year: "numeric" });

  // client/src/features/downloads/render-helpers.ts
  function install(deps) {
    const { JE, P, ctx } = deps;
    const life = export02(deps);
    if (life.installed.has("render-helpers")) return;
    life.installed.add("render-helpers");
    const state = P.state;
    const getStatusColors = () => {
      const themeVars = JE.themer?.getThemeVariables() || {};
      const primaryAccent = themeVars.primaryAccent || "#00a4dc";
      return {
        downloading: primaryAccent,
        importing: "#4caf50",
        queued: "rgba(128,128,128,0.6)",
        paused: "#ff9800",
        delayed: "#ff9800",
        warning: "#ff9800",
        // Stalled
        failed: "#f44336",
        completed: "#4caf50",
        unknown: "rgba(128,128,128,0.5)",
        pending: "#ff9800",
        processing: primaryAccent,
        available: "#4caf50",
        approved: "#4caf50",
        declined: "#f44336",
        downloadclientunavailable: "#f44336",
        fallbackmode: "#ff9800",
        fallback: "#ff9800",
        delay: "#ff9800"
      };
    };
    function translateStatus(status) {
      const translations = {
        "All": JE.t?.("jellyseerr_discover_all") || "All",
        "downloading": JE.t?.("downloads_status_downloading") || "Downloading",
        "queued": JE.t?.("downloads_status_queued") || "Queued",
        "paused": JE.t?.("downloads_status_paused") || "Paused",
        "importing": JE.t?.("downloads_status_importing") || "Importing",
        "completed": JE.t?.("downloads_status_completed") || "Completed",
        "warning": JE.t?.("downloads_status_warning") || "Warning",
        "failed": JE.t?.("downloads_status_failed") || "Failed",
        "unknown": JE.t?.("downloads_status_unknown") || "Unknown",
        "delay": JE.t?.("downloads_status_delayed") || "Delayed",
        "downloadclientunavailable": JE.t?.("downloads_status_client_unavailable") || "Download client unavailable",
        "fallback": JE.t?.("downloads_status_fallback") || "Fallback"
      };
      return statusLabel(translations, status);
    }
    function getDownloadStatuses() {
      const statuses = /* @__PURE__ */ new Map();
      for (const group of groupDownloads(withoutHidden(state.downloads))) {
        const status = statusKey(group.item.status);
        statuses.set(status, (statuses.get(status) || 0) + 1);
      }
      return Array.from(statuses.entries()).sort((a, b) => compareStatus(a[0], b[0]));
    }
    function withoutHidden(items) {
      const hiddenContent = ctx.peer("hiddenContent");
      return hiddenContent ? hiddenContent.filterRequestItems(items.map((item) => ({ ...item, type: item.source === "Sonarr" ? "tv" : "movie" }))) : items;
    }
    function getFilteredDownloads() {
      let filtered = withoutHidden(state.downloads);
      if (state.downloadsActiveTab !== ALL_TAB) {
        filtered = filtered.filter((d) => statusKey(d.status) === state.downloadsActiveTab);
      }
      if (state.downloadsSearchQuery.trim()) {
        const query = state.downloadsSearchQuery.toLowerCase();
        filtered = filtered.filter(
          (d) => d.title && d.title.toLowerCase().includes(query) || d.subtitle && d.subtitle.toLowerCase().includes(query) || (d.instanceName || d.source || "").toLowerCase().includes(query)
        );
      }
      return filtered;
    }
    function formatBytes(bytes) {
      if (!bytes || bytes === 0) return "0 B";
      const k = 1024;
      const sizes = ["B", "KB", "MB", "GB", "TB"];
      const i = Math.floor(Math.log(bytes) / Math.log(k));
      return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
    }
    function formatTimeRemaining(timeStr) {
      if (!timeStr) return "";
      const match = timeStr.match(/^(\d+):(\d+):(\d+)$/);
      if (match) {
        const hours = parseInt(match[1] || "0");
        const minutes = parseInt(match[2] || "0");
        const seconds = parseInt(match[3] || "0");
        if (hours > 0) {
          return `${hours}h ${minutes}m ${seconds}s`;
        } else if (minutes > 0) {
          return `${minutes}m ${seconds}s`;
        } else {
          return `${seconds}s`;
        }
      }
      const dayMatch = timeStr.match(/^(\d+)\.(\d+):(\d+):(\d+)$/);
      if (dayMatch) {
        const days = parseInt(dayMatch[1] || "0");
        const hours = parseInt(dayMatch[2] || "0");
        const minutes = parseInt(dayMatch[3] || "0");
        const seconds = parseInt(dayMatch[4] || "0");
        if (days > 0) {
          return `${days}d ${hours}h ${minutes}m`;
        } else if (hours > 0) {
          return `${hours}h ${minutes}m ${seconds}s`;
        } else if (minutes > 0) {
          return `${minutes}m ${seconds}s`;
        } else {
          return `${seconds}s`;
        }
      }
      return timeStr;
    }
    function formatRelativeDate(dateStr) {
      if (!dateStr) return "";
      const date = new Date(dateStr);
      if (isNaN(date.getTime())) {
        return "";
      }
      const now = /* @__PURE__ */ new Date();
      const diff = now.getTime() - date.getTime();
      if (diff < 0) return "";
      const minutes = Math.floor(diff / 6e4);
      const hours = Math.floor(diff / 36e5);
      const days = Math.floor(diff / 864e5);
      if (minutes < 1) return JE.t?.("requests_just_now") || "just now";
      if (minutes < 60) return JE.t?.("requests_minutes_ago")?.replace("{minutes}", String(minutes)) || `${minutes}m ago`;
      if (hours < 24) return JE.t?.("requests_hours_ago")?.replace("{hours}", String(hours)) || `${hours}h ago`;
      if (days < 30) return JE.t?.("requests_days_ago")?.replace("{days}", String(days)) || `${days}d ago`;
      return shortDate(date);
    }
    const calendarDate = (value) => new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
    function formatFutureReleaseDate(dateStr) {
      if (!dateStr) return null;
      const date = calendarDate(dateStr);
      if (isNaN(date.getTime())) return null;
      const now = /* @__PURE__ */ new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const releaseDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());
      const diffMs = releaseDay.getTime() - today.getTime();
      const diffDays = Math.round(diffMs / 864e5);
      if (diffDays < 0) return null;
      const labelTomorrow = JE.t?.("requests_tomorrow") || "tomorrow";
      const labelInDays = JE.t?.("requests_in_days") || "in {days} days";
      const labelOn = JE.t?.("requests_on_date") || "on {date}";
      if (diffDays === 0) {
        return JE.t?.("requests_today") || "today";
      } else if (diffDays === 1) {
        return labelTomorrow;
      } else if (diffDays <= 14) {
        return labelInDays.replace("{days}", String(diffDays));
      } else {
        const locale = dateLocale() ?? navigator.language;
        const day = date.getDate();
        const text = /^en\b/i.test(locale) ? `${day}${getOrdinalSuffix(day)} ${date.toLocaleString(locale, { month: "long" })}` : date.toLocaleDateString(locale, { day: "numeric", month: "long" });
        return { text: labelOn.replace("{date}", () => text) };
      }
    }
    function getOrdinalSuffix(day) {
      if (day > 3 && day < 21) return "<sup>th</sup>";
      switch (day % 10) {
        case 1:
          return "<sup>st</sup>";
        case 2:
          return "<sup>nd</sup>";
        case 3:
          return "<sup>rd</sup>";
        default:
          return "<sup>th</sup>";
      }
    }
    function getReleaseDateLabel(item) {
      if (item.type === "tv") {
        const label = formatFutureReleaseDate(item.nextAirDate);
        return label ? { label, icon: "tv" } : null;
      }
      if (item.digitalReleaseDate) {
        const label = formatFutureReleaseDate(item.digitalReleaseDate);
        return label ? { label, icon: "cloud" } : null;
      }
      if (item.theatricalReleaseDate) {
        const label = formatFutureReleaseDate(item.theatricalReleaseDate);
        return label ? { label, icon: "local_movies" } : null;
      }
      return null;
    }
    function formatDownloadStats(totalSize, sizeRemaining) {
      if (!totalSize || totalSize <= 0) return "";
      const remaining = Math.max(0, Math.min(totalSize, sizeRemaining || 0));
      const downloaded = Math.max(0, Math.min(totalSize, totalSize - remaining));
      return `${formatBytes(downloaded)} / ${formatBytes(totalSize)}`;
    }
    function resolveRequestStatus(status, item = null) {
      const normalized = (status || "").toLowerCase();
      const labelAvailable = JE.t?.("jellyseerr_btn_available") || "Available";
      const labelPartial = JE.t?.("jellyseerr_btn_partially_available") || "Partially Available";
      const labelProcessing = JE.t?.("jellyseerr_btn_processing") || "Processing";
      const labelPending = JE.t?.("jellyseerr_btn_pending") || "Pending Approval";
      const labelRequested = JE.t?.("jellyseerr_btn_requested") || "Requested";
      const labelDeclined = JE.t?.("jellyseerr_btn_declined") || "Declined";
      const labelBlocklisted = JE.t?.("jellyseerr_btn_blocklisted") || "Blocklisted";
      const labelDeleted = JE.t?.("jellyseerr_btn_deleted") || "Deleted";
      const labelComingSoon = JE.t?.("requests_coming_soon") || "Coming Soon";
      const labelOrphaned = JE.t?.("requests_orphaned") || "Orphaned";
      if (item?.isOrphaned) return { label: labelOrphaned, className: "je-chip-orphaned" };
      if (item?.isComingSoon) return { label: labelComingSoon, className: "je-chip-coming-soon" };
      switch (normalized) {
        case "available":
          return { label: labelAvailable, className: "je-chip-available" };
        case "partially available":
          return { label: labelPartial, className: "je-chip-partial" };
        case "processing":
          return { label: labelProcessing, className: "je-chip-processing" };
        case "approved":
          return { label: labelRequested, className: "je-chip-requested" };
        case "pending":
          return { label: labelPending, className: "je-chip-pending" };
        case "declined":
          return { label: labelDeclined, className: "je-chip-declined" };
        case "blocklisted":
          return { label: labelBlocklisted, className: "je-chip-blocklisted" };
        case "deleted":
          return { label: labelDeleted, className: "je-chip-deleted" };
        default:
          return { label: status || labelRequested, className: "je-chip-requested" };
      }
    }
    P.getStatusColors = getStatusColors;
    P.translateStatus = translateStatus;
    P.statusColor = statusColor;
    P.statusKey = statusKey;
    P.formatEpisodeRanges = formatEpisodeRanges;
    P.getDownloadStatuses = getDownloadStatuses;
    P.getFilteredDownloads = getFilteredDownloads;
    P.formatTimeRemaining = formatTimeRemaining;
    P.formatRelativeDate = formatRelativeDate;
    P.getReleaseDateLabel = getReleaseDateLabel;
    P.formatDownloadStats = formatDownloadStats;
    P.resolveRequestStatus = resolveRequestStatus;
    P.groupDownloads = groupDownloads;
  }

  // client/src/features/downloads/render-helpers-entry.ts
  install(export0());
})();
})();
//# sourceMappingURL=requests-page-render-helpers.js.map
