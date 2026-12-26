import { releaseDate, releaseDate as parseReleaseDate, dateKey } from './domain';
import { calendarHost } from './host';
import type { CalendarEvent } from './types';
import { parseHttpUrl } from '../../core/http-url';
import { mappedUrl, parseUrlMappings } from '../shared/arr-url-mappings';
import { dateLocale } from '../shared/date-locale';
// /js/arr/calendar/calendar-page-render-events.js
// Calendar Page — date-range helpers, event formatting and single-event /
// agenda-event / card rendering (split from calendar-page.js).
(function () {
  "use strict";

  const { JE, host, P } = calendarHost();


  const state = P.state;
  const STATUS_COLORS = P.STATUS_COLORS;

  const escapeHtml = JE.escapeHtml;
  /** The language chosen in Jellyfin Enhanced, for dates and times (the browser's when none is known). */
  const locale = dateLocale;

  const SONARR_ICON_URL = JE.cdn.selfhst('svg/sonarr.svg');
  const RADARR_ICON_URL = JE.cdn.selfhst('svg/radarr-light-hybrid-light.svg');
  const SHOKO_ICON_URL = JE.cdn.selfhst('svg/shoko-server.svg');

  // Get start and end dates for current view
  function getRangeForView(anchorDate: Date, viewMode: string) {
    const start = new Date(
      anchorDate.getFullYear(),
      anchorDate.getMonth(),
      anchorDate.getDate(),
      0, 0, 0, 0
    );

    if (viewMode === "month") {
      start.setDate(1);
      const end = new Date(
        start.getFullYear(),
        start.getMonth() + 1,
        0,
        23, 59, 59, 999
      );
      return { start, end };
    }

    if (viewMode === "week") {
      const daysOfWeek = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
      const firstDayIndex = daysOfWeek.indexOf(state.settings.firstDayOfWeek);
      const currentDayIndex = start.getDay();
      const diff = (currentDayIndex - firstDayIndex + 7) % 7;
      start.setDate(start.getDate() - diff);

      const end = new Date(start);
      end.setDate(start.getDate() + 6);
      end.setHours(23, 59, 59, 999);
      return { start, end };
    }

    if (viewMode === "day") {
      const endDay = new Date(start);
      endDay.setHours(23, 59, 59, 999);
      return { start, end: endDay };
    }

    const endAgenda = new Date(start);
    endAgenda.setDate(start.getDate() + 29);
    endAgenda.setHours(23, 59, 59, 999);
    return { start, end: endAgenda };
  }

  /**
   * Get days in month
   */
  function getDaysInMonth(date: Date) {
    return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  }

  /**
   * Get first day of month
   */
  function getFirstDayOfMonth(date: Date) {
    const firstDay = new Date(date.getFullYear(), date.getMonth(), 1);
    const dayOfWeek = firstDay.getDay();

    // Convert based on first day of week setting
    const daysOfWeek = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const firstDayOfWeek = daysOfWeek.indexOf(state.settings.firstDayOfWeek);

    return (dayOfWeek - firstDayOfWeek + 7) % 7;
  }

  function isTodayDate(date: Date) {
    const now = new Date();
    return date.getFullYear() === now.getFullYear()
      && date.getMonth() === now.getMonth()
      && date.getDate() === now.getDate();
  }

  /**
   * Get event color
   */
  function getEventColor(event: CalendarEvent) {
    const map: Record<string, string> = {
      CinemaRelease: STATUS_COLORS.CinemaRelease,
      DigitalRelease: STATUS_COLORS.DigitalRelease,
      PhysicalRelease: STATUS_COLORS.PhysicalRelease,
      Episode: STATUS_COLORS.Episode,
      Anime: STATUS_COLORS.Anime,
    };

    const themeVars = JE.themer?.getThemeVariables() || {};
    const primaryAccent = themeVars.primaryAccent || '#00a4dc';
    return map[event.releaseType] || primaryAccent;
  }

  // Get translated release type label
  function formatReleaseLabel(event: CalendarEvent) {

    if (event.releaseType === "CinemaRelease") return JE.t("calendar_cinema_release");
    if (event.releaseType === "DigitalRelease") return JE.t("calendar_digital_release");
    if (event.releaseType === "PhysicalRelease") return JE.t("calendar_physical_release");
    if (event.releaseType === "Episode") return JE.t("calendar_episode");
    if (event.releaseType === "Anime") return JE.t("calendar_anime");
    return JE.t("calendar_release");
  }

  // Format event time for display
  function formatEventTime(releaseDate: string | undefined) {
    if (!releaseDate) return null;
    const date = parseReleaseDate(releaseDate);
    if (Number.isNaN(date.getTime())) return null;

    if (date.getHours() === 0 && date.getMinutes() === 0) return null;
    return clock().format(date);
  }

  let clockNow: Intl.DateTimeFormat | undefined;
  /** Writes a time of day. A month has hundreds of them and making a formatter is slow: one serves the whole drawing. */
  function clock(): Intl.DateTimeFormat {
    if (!clockNow) {
      clockNow = new Intl.DateTimeFormat(locale(), { hour: "numeric", minute: "2-digit", hour12: state.settings.timeFormat === "5pm/5:30pm" });
      // The language and the format may be others at the next drawing.
      queueMicrotask(() => { clockNow = undefined; });
    }
    return clockNow;
  }

  /** The header's label for the days shown, as HTML. */
  function formatRangeLabel() {
    if (!state.rangeStart || !state.rangeEnd) {
      return new Date(state.currentDate).toLocaleDateString(locale(), { month: "long", year: "numeric" });
    }

    if (state.viewMode === "month") {
      return new Date(state.currentDate).toLocaleDateString(locale(), { month: "long", year: "numeric" });
    }

    const startLabel = state.rangeStart.toLocaleDateString(locale(), { month: "short", day: "numeric" });
    const endLabel = state.rangeEnd.toLocaleDateString(locale(), { month: "short", day: "numeric" });

    if (state.viewMode === "week") {
      return `${startLabel} - ${endLabel}`;
    }

    if (state.viewMode === "day") {
      const dayLabel = JE.t?.("calendar_day") || "Day";
      const relativeLabel = getRelativeDayLabel(state.rangeStart);
      return `${dayLabel} • ${relativeLabel}`;
    }

    return `${JE.t("calendar_agenda")} • ${startLabel} <span class="je-calendar-to">${document.documentElement.dir === "rtl" ? "←" : "→"}</span> ${endLabel}`;
  }

  function getRelativeDayLabel(date: Date) {
    const d = new Date(date);
    const today = new Date();
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const diffDays = Math.round((targetStart.getTime() - todayStart.getTime()) / 86400000);

    if (diffDays === 0) return JE.t?.("calendar_today");
    if (diffDays === -1) return JE.t?.("calendar_yesterday");
    if (diffDays === 1) return JE.t?.("calendar_tomorrow");
    return targetStart.toLocaleDateString(locale(), { month: "short", day: "numeric" });
  }

  function formatHourLabel(hour: number) {
    return clock().format(new Date(2000, 0, 1, hour));
  }

  /**
   * Build tooltip text for calendar event
   */
  function buildEventTooltip(event: CalendarEvent) {
    let tooltip = event.title;

    // Add episode info for series (e.g., "S01E05 - Episode Title")
    if (event.type === "Series" && event.subtitle) {
      tooltip += ` ${event.subtitle}`;
    }

    return tooltip;
  }

  function renderStatusIcons(event: CalendarEvent) {
    const userData = state.userDataMap?.get(event.id);
    const watchlistLabel = JE.t?.("calendar_watchlist") || "Watchlist";
    const watchedLabel = JE.t?.("calendar_watched") || "Watched";
    const icons = [];

    if (state.settings.highlightFavorites && userData?.isFavorite) {
      icons.push(`<span class="je-calendar-status-icon je-status-watchlist je-msym-rounded" role="img" title="${watchlistLabel}" aria-label="${watchlistLabel}">bookmark</span>`);
    }
    if (state.settings.highlightWatchedSeries && userData?.isWatched) {
      icons.push(`<span class="je-calendar-status-icon je-status-watched je-msym-rounded" role="img" title="${watchedLabel}" aria-label="${watchedLabel}">visibility</span>`);
    }

    if (!icons.length) return "";
    return `<span class="je-calendar-status-icons">${icons.join("")}</span>`;
  }

  /**
   * Build the display label for the instance badge on a calendar event.
   * Join all instances so the badge reads e.g. "Radarr, Radarr4K" instead of just "Radarr".
   */
  function buildInstanceLabel(event: CalendarEvent) {
    const primary = event.instanceName || event.source;
    if (!Array.isArray(event.alsoInInstances) || event.alsoInInstances.length === 0) {
      return primary;
    }
    const all = [primary, ...event.alsoInInstances];
    return all.join(", ");
  }

  function buildTimePill(event: CalendarEvent) {
    const timeLabel = formatEventTime(event.releaseDate);
    if (!timeLabel) return "";

    const eventDate = event.releaseDate ? releaseDate(event.releaseDate) : null;
    const releaseTime = eventDate && !Number.isNaN(eventDate.getTime()) ? eventDate.getTime() : null;
    const nowTime = Date.now();
    const isPast = releaseTime !== null && releaseTime <= nowTime;
    const isLate = releaseTime !== null && (nowTime - releaseTime) >= 24 * 60 * 60 * 1000;
    const timePillClass = event.hasFile
      ? "je-calendar-card-time is-available"
      : (isLate ? "je-calendar-card-time is-late is-unavailable" : (isPast ? "je-calendar-card-time is-past is-unavailable" : "je-calendar-card-time is-unavailable"));

    const labelHtml = timeLabel ? `<span class="je-calendar-card-time-label">${escapeHtml(timeLabel)}</span>` : "";
    return `<div class="${timePillClass}">${labelHtml}</div>`;
  }

  function formatTimeText(event: CalendarEvent) {
    const timeLabel = formatEventTime(event.releaseDate);
    return timeLabel ? `<span style="opacity: 0.85; font-size: 1em;">${escapeHtml(timeLabel)}</span>` : "";
  }

  /** An image address as an attribute's text or inside a style attribute's url('…'), or '' when it is no web address. */
  function normalizeImageUrl(url: string) {
    if (!url) return ""; // (it would resolve to this page's own address)
    const address = parseHttpUrl(url, window.location.href);
    return address ? escapeHtml(address.href.replace(/'/g, "%27").replace(/\\/g, "%5C")) : "";
  }

  // Deep link to a Shoko-sourced event's series page in Shoko's own web UI.
  function getShokoWebUiUrl(event: CalendarEvent) {
    if (event.source !== "Shoko" || !event.shokoSeriesId) return null;
    const ApiClient = host.ApiClient;
    const baseUrl = mappedUrl(
      parseUrlMappings(JE.pluginConfig?.ShokoUrlMappings),
      JE.pluginConfig?.ShokoUrl?.replace(/\/$/, ''),
      ApiClient?.serverAddress ? ApiClient.serverAddress() : window.location.origin
    );
    // Only an absolute address: a bare host would open below this page.
    if (!baseUrl || !parseHttpUrl(baseUrl)) return null;
    return `${baseUrl}/webui/collection/series/${event.shokoSeriesId}`;
  }

  // Type icon, wrapped in a link to Shoko when one is resolvable.
  function renderTypeIconHtml(event: CalendarEvent, typeIcon: string, iconClass: string) {
    const img = `<img src="${typeIcon}" alt="${escapeHtml(event.type)}" class="${iconClass}" />`;
    const shokoUrl = getShokoWebUiUrl(event);
    if (!shokoUrl) return img;
    const label = JE.t?.("calendar_open_in_shoko") || "Open in Shoko";
    return `<a href="${escapeHtml(shokoUrl)}" target="_blank" rel="noopener noreferrer" class="je-calendar-shoko-link" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" onclick="event.stopPropagation();">${img}</a>`;
  }

  // Shoko never sends image URLs to the client (no Shoko-authenticated URLs are exposed) — once
  // matched to a Jellyfin item, its poster comes from Jellyfin's own image API instead.
  function getShokoPosterUrl(event: CalendarEvent) {
    const ApiClient = host.ApiClient;
    if (event.source !== "Shoko" || typeof ApiClient === "undefined") return null;
    const matchedItemId = event.itemId || event.itemEpisodeId;
    if (!matchedItemId) return null;
    return ApiClient.getImageUrl(matchedItemId, { type: "Primary", quality: 90 });
  }

  function getEventPosterUrl(event: CalendarEvent) {
    return normalizeImageUrl(event.posterUrl || event.backdropUrl || getShokoPosterUrl(event) || "");
  }

  // AniDB only has date-level granularity, so anime events never carry a time-of-day; sort them
  // after time-stamped events landing on the same day instead of at the (misleadingly early)
  // midnight position a plain date sort would give them.
  function eventHasTime(event: CalendarEvent) {
    const date = parseReleaseDate(event.releaseDate);
    return !Number.isNaN(date.getTime()) && (date.getHours() !== 0 || date.getMinutes() !== 0);
  }

  function compareEventsWithinDay(a: CalendarEvent, b: CalendarEvent) {
    const aHasTime = eventHasTime(a);
    const bHasTime = eventHasTime(b);
    if (aHasTime !== bHasTime) return aHasTime ? -1 : 1;
    return releaseDate(a.releaseDate).getTime() - releaseDate(b.releaseDate).getTime();
  }

  function getEventBackgroundStyle(event: CalendarEvent, color: string) {
    if (state.settings.displayMode !== "backdrop") {
      return `background: ${color}20;`;
    }
    const safeUrl = normalizeImageUrl(event.backdropUrl || getShokoPosterUrl(event) || event.posterUrl || "");
    if (!safeUrl) {
      return `background: ${color}20;`;
    }

    const overlay = "rgba(0, 0, 0, 0.6)";
    return `background-image: linear-gradient(${overlay}, ${overlay}), url('${safeUrl}'); background-size: cover; background-position: center; background-repeat: no-repeat;`;
  }

  // Several episodes of one series+season on the same day collapse into one
  // entry (S01E01-07) with an expand chevron, like Sonarr's own calendar.
  function collapseEpisodes(events: CalendarEvent[]) {
    if (!state.settings.collapseEpisodes) return events;
    const keyOf = (e: CalendarEvent) => (e.type === "Series" && e.seasonNumber != null && e.episodeNumber != null)
      ? `${e.title}|${e.seasonNumber}|${dateKey(e.releaseDate)}` : null;
    const buckets = new Map<string, CalendarEvent[]>();
    events.forEach((e) => {
      const k = keyOf(e);
      if (k) buckets.set(k, [...(buckets.get(k) || []), e]);
    });
    const out: CalendarEvent[] = [];
    const done = new Set();
    events.forEach((e) => {
      const k = keyOf(e);
      const members = k && buckets.get(k);
      if (!members || members.length < 2) { out.push(e); return; }
      if (done.has(k)) return;
      done.add(k);
      const sorted = [...members].sort((a, b) => (a.episodeNumber ?? 0) - (b.episodeNumber ?? 0));
      if (state.expandedGroups.has(k)) {
        sorted.forEach((m, i) => out.push(i === sorted.length - 1 ? { ...m, groupKey: k, groupExpanded: true } : m));
      } else {
        const representative = sorted[0];
        if (representative) out.push({ ...representative, groupKey: k, groupMembers: sorted });
      }
    });
    return out;
  }

  function isFinale(event: CalendarEvent) {
    const hit = (e: CalendarEvent) => e.finaleType === "season" || e.finaleType === "series";
    return hit(event) || !!event.groupMembers?.some(hit);
  }

  // Subtitle with a trailing finale marker when the episode closes a season/series.
  function withFinale(event: CalendarEvent, text: string | undefined) {
    if (!isFinale(event)) return text;
    const label = JE.t("calendar_finale");
    return text ? `${text} \u2022 ${label}` : label;
  }

  function groupSubtitle(event: CalendarEvent) {
    const m = event.groupMembers;
    if (!m?.length) return event.subtitle || "";
    const pad = (n: number | undefined) => String(n).padStart(2, "0");
    return `S${pad(event.seasonNumber)}E${pad(m[0]?.episodeNumber)}-${pad(m[m.length - 1]?.episodeNumber)}`;
  }

  /** The title is the way to the event without a mouse: its click is the event's (`focusable`: the TV remote stops there). */
  const TITLE_LINK = `focusable" role="link" tabindex="0" onkeydown="if (event.key === 'Enter') { event.preventDefault(); this.click(); }"`;

  function groupToggleHtml(event: CalendarEvent) {
    if (!event.groupKey) return "";
    const expanded = !!event.groupExpanded;
    return `<button class="je-calendar-group-toggle" data-group-key="${escapeHtml(event.groupKey)}" aria-expanded="${expanded}" aria-label="${escapeHtml(`${event.title} ${groupSubtitle(event)}`)}"><span class="material-icons" aria-hidden="true">${expanded ? "expand_less" : "expand_more"}</span></button>`;
  }

  /** Says which title an entry is of, and names it among its day's: it keeps its element and picture when the page is drawn again. */
  function rowOf(event: CalendarEvent) {
    const id = escapeHtml(event.id);
    return `data-event-id="${id}" data-row="${id}"`;
  }

  /**
   * Render calendar event
   */
  function renderEvent(event: CalendarEvent) {
    const color = getEventColor(event);
    const releaseTypeLabel = formatReleaseLabel(event);
    const typeIcon = event.source === "Shoko" ? SHOKO_ICON_URL : (event.type === "Series" ? SONARR_ICON_URL : RADARR_ICON_URL);
    const sourceLabelRaw = buildInstanceLabel(event);
    const sourceLabel = escapeHtml(sourceLabelRaw);
    const iconClass = event.source === "Sonarr" ? "je-calendar-sonarr-icon" : (event.source === "Shoko" ? "je-calendar-shoko-icon" : "je-calendar-radarr-icon");
    const subText = withFinale(event, event.groupMembers ? groupSubtitle(event) : event.subtitle);
    const subtitle = subText ? `<span class="je-calendar-event-subtitle">${escapeHtml(subText)}</span>` : "";
    const hasFileClass = event.hasFile ? " je-has-file" : "";
    const tooltip = buildEventTooltip(event);
    const hasBackdropClass = (state.settings.displayMode === "backdrop" && getEventPosterUrl(event)) ? " je-has-backdrop" : "";
    const statusIcons = renderStatusIcons(event);
    const statusTop = statusIcons ? `<div class="je-calendar-event-status-top">${statusIcons}</div>` : "";
    const timeText = formatTimeText(event);
    const playButton = event.hasFile && !event.groupMembers ? `<button class="je-calendar-play-btn" title="${JE.t?.("jellyseerr_btn_available")}" aria-label="${JE.t?.("jellyseerr_btn_available")}" data-event-id="${escapeHtml(event.id)}"><span class="material-icons" aria-hidden="true">play_arrow</span></button>` : "";
    const backgroundStyle = getEventBackgroundStyle(event, color);

    return `
      <div class="je-calendar-event${hasFileClass}${hasBackdropClass}" style="border-left-color: ${color}; ${backgroundStyle}" title="${escapeHtml(tooltip)}" ${rowOf(event)}>
        ${statusTop}
        <span class="je-calendar-event-title ${TITLE_LINK}>${escapeHtml(event.title)}</span>
        ${subtitle}
        <div class="je-calendar-event-type">
          ${renderTypeIconHtml(event, typeIcon, iconClass)}
          <span>${releaseTypeLabel} • <span class="je-arr-badge" title="${sourceLabel}">${sourceLabel}</span></span>
          ${timeText ? ` • ${timeText}` : ""}${playButton}
        </div>
        ${groupToggleHtml(event)}
      </div>
    `;
  }

  // Render single event in agenda view
  function renderAgendaEvent(event: CalendarEvent) {
    const color = getEventColor(event);
    const releaseTypeLabel = formatReleaseLabel(event);
    const typeIcon = event.source === "Shoko" ? SHOKO_ICON_URL : (event.type === "Series" ? SONARR_ICON_URL : RADARR_ICON_URL);
    const sourceLabelRaw = buildInstanceLabel(event);
    const sourceLabel = escapeHtml(sourceLabelRaw);
    const iconClass = event.source === "Sonarr" ? "je-sonarr-icon" : (event.source === "Shoko" ? "je-shoko-icon" : "je-radarr-icon");
    const subtitle = withFinale(event, event.groupMembers ? groupSubtitle(event) : (event.subtitle || ""));
    const timeLabel = formatEventTime(event.releaseDate);
    const hasFileClass = event.hasFile ? " je-has-file" : "";

    // Build indicators array (only add if they exist)
    const indicators = [];
    if (event.hasFile && !event.groupMembers) {
      indicators.push(`<button class="je-calendar-play-btn" title="${JE.t("jellyseerr_btn_available")}" aria-label="${JE.t("jellyseerr_btn_available")}" data-event-id="${escapeHtml(event.id)}"><span class="material-icons" aria-hidden="true">play_arrow</span></button>`);
    }
    const statusIcons = renderStatusIcons(event);
    if (statusIcons) {
      indicators.push(statusIcons);
    }

    // Get material icon based on release type
    let materialIcon = "movie";
    if (event.releaseType === "CinemaRelease") materialIcon = "local_movies";
    else if (event.releaseType === "DigitalRelease") materialIcon = "ondemand_video";
    else if (event.releaseType === "PhysicalRelease") materialIcon = "album";
    else if (event.releaseType === "Episode") materialIcon = "tv_guide";
    else if (event.releaseType === "Anime") materialIcon = "animation";

    const subtitleHtml = subtitle
      ? `<span class="je-calendar-agenda-subtitle">${escapeHtml(subtitle)}</span>`
      : "";

    return `
      <div class="je-calendar-agenda-event${hasFileClass}" ${rowOf(event)}>
        <div class="je-calendar-agenda-indicators">
          ${indicators.join('')}
        </div>
        <span class="je-msym-rounded" aria-hidden="true" style="font-size: 20px;">${materialIcon}</span>
        <div class="je-calendar-agenda-event-marker" style="background: ${color};"></div>
        <div class="je-calendar-agenda-event-content">
          <div class="je-calendar-agenda-event-title">
            <span class="je-calendar-agenda-title-text ${TITLE_LINK}>${escapeHtml(event.title)}</span>
            ${subtitleHtml}
          </div>
          <div class="je-calendar-agenda-event-meta">
            ${renderTypeIconHtml(event, typeIcon, iconClass)}
            <span>${releaseTypeLabel}</span>
            <span>•</span>
            <span class="je-arr-badge" title="${sourceLabel}">${sourceLabel}</span>
            ${timeLabel ? `<span>• ${escapeHtml(timeLabel)}</span>` : ""}
          </div>
        </div>
        ${groupToggleHtml(event)}
      </div>
    `;
  }

  function renderCardItems(events: CalendarEvent[]) {
    if (!events.length) return "";

    return events.map((event) => {
      const safePoster = getEventPosterUrl(event);
      const releaseTypeLabel = formatReleaseLabel(event);
      const typeIcon = event.source === "Shoko" ? SHOKO_ICON_URL : (event.type === "Series" ? SONARR_ICON_URL : RADARR_ICON_URL);
      const sourceLabelRaw = buildInstanceLabel(event);
      const sourceLabel = escapeHtml(sourceLabelRaw);
      const iconClass = event.source === "Sonarr" ? "je-calendar-sonarr-icon" : (event.source === "Shoko" ? "je-calendar-shoko-icon" : "je-calendar-radarr-icon");
      const statusIcons = renderStatusIcons(event);
      const timePill = buildTimePill(event);
      const playButton = event.hasFile && !event.groupMembers ? `<button class="je-calendar-play-btn je-calendar-play-btn-card" title="${JE.t?.("jellyseerr_btn_available")}" aria-label="${JE.t?.("jellyseerr_btn_available")}" data-event-id="${escapeHtml(event.id)}"><span class="material-icons" aria-hidden="true">play_arrow</span></button>` : "";
      const timeRow = timePill || playButton ? `<div class="je-calendar-card-time-row">${timePill}${playButton}</div>` : "";
      const statusTop = statusIcons ? `<div class="je-calendar-card-status-top">${statusIcons}</div>` : "";
      const color = getEventColor(event);
      const cardSubtitle = withFinale(event, event.groupMembers ? groupSubtitle(event) : event.subtitle);
      const toggle = groupToggleHtml(event);
      if (safePoster) {
        return `
          <div class="je-calendar-card" ${rowOf(event)} style="border-bottom-color: ${color};">
            <div class="je-calendar-card-image-wrap">
              <img referrerpolicy="no-referrer" src="${safePoster}" alt="" class="je-calendar-card-image" loading="lazy" decoding="async">
              ${statusTop}
              ${toggle}
              <div class="je-calendar-card-overlay">
                ${timeRow}
                <div class="je-calendar-card-title">
                  <span class="je-calendar-card-title-text ${TITLE_LINK}>${escapeHtml(event.title)}</span>
                </div>
                ${cardSubtitle ? `<div class="je-calendar-card-subtitle">${escapeHtml(cardSubtitle)}</div>` : `<div class="je-calendar-card-subtitle"></div>`}
                <div class="je-calendar-card-meta">
                  ${renderTypeIconHtml(event, typeIcon, iconClass)}
                  <span>${releaseTypeLabel}</span>
                  <span>•</span>
                  <span class="je-arr-badge" title="${sourceLabel}">${sourceLabel}</span>
                </div>
              </div>
            </div>
          </div>
        `;
      }

      return `
        <div class="je-calendar-card" ${rowOf(event)} style="border-bottom-color: ${color};">
          ${statusTop}
          ${toggle}
          ${timeRow}
          <div class="je-calendar-card-title">
            <span class="je-calendar-card-title-text ${TITLE_LINK}>${escapeHtml(event.title)}</span>
          </div>
          ${cardSubtitle ? `<div class="je-calendar-card-subtitle">${escapeHtml(cardSubtitle)}</div>` : `<div class="je-calendar-card-subtitle"></div>`}
          <div class="je-calendar-card-meta">
            ${renderTypeIconHtml(event, typeIcon, iconClass)}
            <span>${releaseTypeLabel}</span>
            <span>•</span>
            <span class="je-arr-badge" title="${sourceLabel}">${sourceLabel}</span>
          </div>
        </div>
      `;
    }).join("");
  }

  P.getRangeForView = getRangeForView;
  P.getDaysInMonth = getDaysInMonth;
  P.getFirstDayOfMonth = getFirstDayOfMonth;
  P.isTodayDate = isTodayDate;
  P.formatRangeLabel = formatRangeLabel;
  P.formatHourLabel = formatHourLabel;
  P.locale = locale;
  P.renderEvent = renderEvent;
  P.renderAgendaEvent = renderAgendaEvent;
  P.renderCardItems = renderCardItems;
  P.collapseEpisodes = collapseEpisodes;
  P.eventHasTime = eventHasTime;
  P.compareEventsWithinDay = compareEventsWithinDay;
})();
