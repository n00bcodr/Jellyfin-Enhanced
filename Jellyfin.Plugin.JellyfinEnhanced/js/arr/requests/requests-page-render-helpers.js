// /js/arr/requests/requests-page-render-helpers.js
// Requests Page — status colors, formatting, filtering and download grouping
// helpers shared by the card and page renderers (split from requests-page.js).
(function () {
  "use strict";

  const JE = window.JellyfinEnhanced;
  JE.internals = JE.internals || {};
  const P = (JE.internals.requestsPage = JE.internals.requestsPage || {});

  const state = P.state;

  // Status color mapping - using theme-aware colors
  const getStatusColors = () => {
    const themeVars = JE.themer?.getThemeVariables() || {};
    const primaryAccent = themeVars.primaryAccent || '#00a4dc';
    return {
      downloading: primaryAccent,
      importing: "#4caf50",
      queued: "rgba(128,128,128,0.6)",
      paused: "#ff9800",
      delayed: "#ff9800",
      warning: "#ff9800", // Stalled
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
      delay: "#ff9800"
    };
  };

  /**
   * Translate download status to localized label
   */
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
      "unknown": JE.t?.("downloads_status_unknown") || "Unknown"
    };
    return translations[status] || status;
  }

  /**
   * Get unique statuses from downloads
   * Counts season packs as 1 download instead of counting each episode
   */
  function getDownloadStatuses() {
    const statuses = new Map();
    const statusOrder = ["Downloading", "Queued", "Paused", "Importing", "Completed", "Warning", "Failed", "Unknown"];

    // Group downloads first so season packs are counted as 1
    const groupedDownloads = groupDownloads(state.downloads);

    for (const group of groupedDownloads) {
      const item = group.type === "seasonPack" ? group.item : group.item;
      const status = item.status || "Unknown";
      if (!statuses.has(status)) {
        statuses.set(status, 0);
      }
      statuses.set(status, statuses.get(status) + 1);
    }

    // Sort by defined order (case-insensitive comparison)
    const sorted = Array.from(statuses.entries()).sort((a, b) => {
      const indexA = statusOrder.findIndex(s => s.toLowerCase() === a[0].toLowerCase());
      const indexB = statusOrder.findIndex(s => s.toLowerCase() === b[0].toLowerCase());
      return (indexA === -1 ? statusOrder.length : indexA) - (indexB === -1 ? statusOrder.length : indexB);
    });

    return sorted;
  }

  /**
   * Filter downloads based on active tab and search query
   */
  function getFilteredDownloads() {
    let filtered = state.downloads;

    // Filter hidden content
    if (JE.hiddenContent) filtered = JE.hiddenContent.filterRequestItems(filtered);

    // Filter by status tab
    if (state.downloadsActiveTab !== "all") {
      filtered = filtered.filter(d => d.status === state.downloadsActiveTab);
    }

    // Filter by search query
    if (state.downloadsSearchQuery.trim()) {
      const query = state.downloadsSearchQuery.toLowerCase();
      filtered = filtered.filter(d =>
        (d.title && d.title.toLowerCase().includes(query)) ||
        (d.subtitle && d.subtitle.toLowerCase().includes(query)) ||
        (d.instanceName && d.instanceName.toLowerCase().includes(query))
      );
    }

    return filtered;
  }


  /**
   * Format bytes to human readable
   */
  function formatBytes(bytes) {
    if (!bytes || bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
  }

  /**
   * Format time remaining
   */
  function formatTimeRemaining(timeStr) {
    if (!timeStr) return "";

    // Handle HH:MM:SS format
    const match = timeStr.match(/^(\d+):(\d+):(\d+)$/);
    if (match) {
      const hours = parseInt(match[1]);
      const minutes = parseInt(match[2]);
      const seconds = parseInt(match[3]);

      if (hours > 0) {
        return `${hours}h ${minutes}m ${seconds}s`;
      } else if (minutes > 0) {
        return `${minutes}m ${seconds}s`;
      } else {
        return `${seconds}s`;
      }
    }

    // Handle day format like 1.02:30:45
    const dayMatch = timeStr.match(/^(\d+)\.(\d+):(\d+):(\d+)$/);
    if (dayMatch) {
      const days = parseInt(dayMatch[1]);
      const hours = parseInt(dayMatch[2]);
      const minutes = parseInt(dayMatch[3]);
      const seconds = parseInt(dayMatch[4]);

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

  /**
   * Format relative date (e.g., "2m ago", "5h ago", "3d ago")
   */
  function formatRelativeDate(dateStr) {
    if (!dateStr) return "";

    const date = new Date(dateStr);

    // Check if date parsing failed
    if (isNaN(date.getTime())) {
      return "";
    }

    const now = new Date();
    const diff = now - date;

    // Handle negative diff (future dates) or invalid dates
    if (diff < 0) return "";

    const minutes = Math.floor(diff / 60000);
    const hours = Math.floor(diff / 3600000);
    const days = Math.floor(diff / 86400000);

    if (minutes < 1) return JE.t?.("requests_just_now") || "just now";
    if (minutes < 60) return JE.t?.("requests_minutes_ago")?.replace("{minutes}", minutes) || `${minutes}m ago`;
    if (hours < 24) return JE.t?.("requests_hours_ago")?.replace("{hours}", hours) || `${hours}h ago`;
    if (days < 30) return JE.t?.("requests_days_ago")?.replace("{days}", days) || `${days}d ago`;

    // For older dates, show the date in "DD MMM YYYY" format
    return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  const BARE_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
  // TMDB lists air dates as US-Eastern calendar dates, and a show airing
  // Sunday 9PM ET is listed as that Sunday. Viewers east of US Eastern
  // (e.g. NZ, UTC+12) see the episode on the Monday, so a bare date has to be
  // resolved through the US-Eastern evening before it is compared to "today".
  const TMDB_SOURCE_TIME_ZONE = 'America/New_York';
  const TMDB_SOURCE_AIR_HOUR = 21;

  /**
   * Resolve a bare TMDB date to the viewer's local calendar day.
   * Returns null when the value is not a bare date or cannot be resolved.
   * @param {string} dateStr
   * @param {string} [viewerTimeZone] - IANA zone of the viewer; defaults to the local zone.
   * @returns {{y: number, m: number, d: number}|null}
   */
  function resolveBareTmdbDate(dateStr, viewerTimeZone) {
    if (typeof dateStr !== 'string') return null;
    const match = BARE_DATE_PATTERN.exec(dateStr.trim());
    if (!match) return null;

    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);

    // Offset of `timeZone` at the given instant, in ms east of UTC.
    const zoneOffsetMs = (instant, timeZone) => {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
      }).formatToParts(instant);
      const get = (type) => Number(parts.find(p => p.type === type).value);
      const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'),
        get('hour') % 24, get('minute'), get('second'));
      return asUtc - instant.getTime();
    };

    let instant;
    try {
      // The bare date is the US-Eastern calendar day on which the show airs.
      // Anchor it at the source evening, then convert to the real instant.
      const guess = Date.UTC(y, m - 1, d, TMDB_SOURCE_AIR_HOUR);
      const sourceOffset = zoneOffsetMs(new Date(guess), TMDB_SOURCE_TIME_ZONE);
      instant = new Date(guess - sourceOffset);
    } catch {
      return null;
    }

    // Read the instant back in the viewer's zone to get the day they see.
    let viewerParts;
    try {
      viewerParts = new Intl.DateTimeFormat('en-CA', viewerTimeZone
        ? { timeZone: viewerTimeZone, year: 'numeric', month: '2-digit', day: '2-digit' }
        : { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(instant);
    } catch {
      return null;
    }
    const viewer = (type) => Number(viewerParts.find(p => p.type === type).value);
    const vy = viewer('year');
    const vm = viewer('month');
    const vd = viewer('day');
    if ([vy, vm, vd].some(v => Number.isNaN(v))) return null;
    return { y: vy, m: vm, d: vd };
  }

  /**
   * Format future release date as relative time
   * Examples: "today", "tomorrow", "in 7 days", "on 14th February"
   * @param {string} dateStr
   * @param {string} [viewerTimeZone] - IANA zone of the viewer; defaults to the local zone.
   */
  function formatFutureReleaseDate(dateStr, viewerTimeZone) {
    if (!dateStr) return null;

    // Bare TMDB dates need source-timezone resolution before they can be
    // compared to the viewer's "today"; everything else parses as-is.
    const bare = resolveBareTmdbDate(dateStr, viewerTimeZone);
    const date = bare
      ? new Date(bare.y, bare.m - 1, bare.d)
      : new Date(dateStr);
    if (isNaN(date.getTime())) return null;

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const releaseDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());

    const diffMs = releaseDay - today;
    const diffDays = Math.ceil(diffMs / 86400000);

    if (diffDays < 0) return null;

    const labelTomorrow = JE.t?.("requests_tomorrow") || "tomorrow";
    const labelInDays = JE.t?.("requests_in_days") || "in {days} days";
    const labelOn = JE.t?.("requests_on_date") || "on {date}";

    if (diffDays === 0) {
      return JE.t?.("requests_today") || "today";
    } else if (diffDays === 1) {
      return labelTomorrow;
    } else if (diffDays <= 14) {
      return labelInDays.replace("{days}", diffDays);
    } else {
      const day = date.getDate();
      const month = date.toLocaleString('default', { month: 'long' });
      const suffix = getOrdinalSuffix(day);
      return {
        isHtml: true,
        text: labelOn.replace("{date}", `${day}${suffix} ${month}`)
      };
    }
  }

  /**
   * Get ordinal suffix for day number as superscript (1st, 2nd, etc.)
   * Returns plain text suffix without HTML tags
   */
  function getOrdinalSuffix(day) {
    if (day > 3 && day < 21) return '<sup>th</sup>';
    switch (day % 10) {
      case 1: return '<sup>st</sup>';
      case 2: return '<sup>nd</sup>';
      case 3: return '<sup>rd</sup>';
      default: return '<sup>th</sup>';
    }
  }

  /**
   * Check if an item has a future release date
   */
  function hasFutureReleaseDate(item) {
    const releaseDate = item.type === 'tv'
      ? item.nextAirDate
      : (item.digitalReleaseDate || item.theatricalReleaseDate);
    if (!releaseDate) return false;

    const date = new Date(releaseDate);
    if (isNaN(date.getTime())) return false;

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const releaseDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());

    return releaseDay > today;
  }

  /**
   * Get release date label for display
   */
  function getReleaseDateLabel(item) {
    if (item.type === 'tv') {
      const label = formatFutureReleaseDate(item.nextAirDate);
      return label ? { label, icon: 'tv', isHtml: false } : null;
    }
    if (item.digitalReleaseDate) {
      const label = formatFutureReleaseDate(item.digitalReleaseDate);
      return label ? { label, icon: 'cloud', isHtml: false } : null;
    }
    if (item.theatricalReleaseDate) {
      const label = formatFutureReleaseDate(item.theatricalReleaseDate);
      return label ? { label, icon: 'local_movies', isHtml: false } : null;
    }
    return null;
  }

  /**
   * Format downloaded/total stats with clamping
   */
  function formatDownloadStats(totalSize, sizeRemaining) {
    if (!totalSize || totalSize <= 0) return "";
    const remaining = Math.max(0, Math.min(totalSize, sizeRemaining || 0));
    const downloaded = Math.max(0, Math.min(totalSize, totalSize - remaining));
    return `${formatBytes(downloaded)} / ${formatBytes(totalSize)}`;
  }

  /**
   * Jellyseerr like chips
   */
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

    // Check for "Coming Soon" status - items with future release dates
    // For TV shows: can be approved, processing, or partially available with upcoming episodes
    // For movies: only approved or processing
    if (item && hasFutureReleaseDate(item)) {
      const isTV = item.type === 'tv';
      const allowedStatuses = isTV
        ? ['approved', 'processing', 'partially available']
        : ['approved', 'processing'];
      if (allowedStatuses.includes(normalized)) {
        return { label: labelComingSoon, className: "je-chip-coming-soon" };
      }
    }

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

  /**
   * Group downloads by season pack (same show + season + same progress indicates season pack)
   * Returns array of items where season packs are collapsed into single entries
   */
  function groupDownloads(downloads) {
    const grouped = [];
    const seasonPackMap = new Map(); // key: "title|season|progress" -> episodes[]

    for (const item of downloads) {
      // Only group sonarr items with season numbers
      if (item.source === "Sonarr" && item.seasonNumber != null) {
        // Group by show title + season + progress (same progress = likely season pack)
        const key = `${item.title}|${item.seasonNumber}|${item.progress}|${item.instanceName || ''}`;

        if (!seasonPackMap.has(key)) {
          seasonPackMap.set(key, []);
        }
        seasonPackMap.get(key).push(item);
      } else {
        // Movies or items without season info - add directly
        grouped.push({ type: "single", item });
      }
    }

    // Process season groups
    for (const [, episodes] of seasonPackMap) {
      if (episodes.length >= 3) {
        // 3+ episodes with same progress = season pack, collapse them
        const first = episodes[0];
        const episodeNums = episodes
          .map((e) => e.episodeNumber)
          .sort((a, b) => a - b);
        const minEp = episodeNums[0];
        const maxEp = episodeNums[episodeNums.length - 1];

        grouped.push({
          type: "seasonPack",
          item: first,
          episodes: episodes,
          episodeRange: `E${String(minEp).padStart(2, "0")}-E${String(maxEp).padStart(2, "0")}`,
          episodeCount: episodes.length,
        });
      } else {
        // Few episodes - show individually
        for (const ep of episodes) {
          grouped.push({ type: "single", item: ep });
        }
      }
    }

    return grouped;
  }

  P.getStatusColors = getStatusColors;
  P.translateStatus = translateStatus;
  P.getDownloadStatuses = getDownloadStatuses;
  P.getFilteredDownloads = getFilteredDownloads;
  P.formatTimeRemaining = formatTimeRemaining;
  P.formatRelativeDate = formatRelativeDate;
  P.formatFutureReleaseDate = formatFutureReleaseDate;
  P.resolveBareTmdbDate = resolveBareTmdbDate;
  P.getReleaseDateLabel = getReleaseDateLabel;
  P.formatDownloadStats = formatDownloadStats;
  P.resolveRequestStatus = resolveRequestStatus;
  P.groupDownloads = groupDownloads;
})();
