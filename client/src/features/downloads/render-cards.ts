import type { Dependencies, Item, Issue, SeasonGroup, LinkEntry } from "./types";
import { readLinks, safeUrl, serviceUrl } from "./validation";
import { runtime } from './runtime';
import { statusColor } from './status';
import { downloadsControlsHtml } from './downloads-controls';
import { emptyHtml, isUnread, loadErrorHtml, notUpdatedNote, placeholdersHtml } from './section-html';
import { uncheckedTitlesText } from '../shared/unchecked-titles';
import { KEEP_MS } from './answers';
import { avatarSource } from '../shared/url-domain';
import { mappedUrl, parseUrlMappings } from '../shared/arr-url-mappings';
import { tmdbImage } from '../../core/tmdb-image';

/** In the place of a title that is still being asked for. */
const UNTITLED = '<span class="je-skeleton-text je-issue-untitled" aria-hidden="true"></span>';

export function install(deps: Dependencies) {
  const {JE, P, host, ctx} = deps;
  const life = runtime(deps);
  if(life.installed.has('render-cards'))return;
  life.installed.add('render-cards');

  



  const state = P.state;
  const getStatusColors = P.getStatusColors;
  const formatTimeRemaining = P.formatTimeRemaining;
  const formatRelativeDate = P.formatRelativeDate;
  const getReleaseDateLabel = P.getReleaseDateLabel;
  const formatDownloadStats = P.formatDownloadStats;
  const etaHtml = (left: string) => escapeHtml(JE.t?.('requests_eta', { time: formatTimeRemaining(left) ?? '' }) || `ETA: ${formatTimeRemaining(left)}`);
  const resolveRequestStatus = P.resolveRequestStatus;
  const getIssueMediaType = P.getIssueMediaType;
  const getIssueTmdbId = P.getIssueTmdbId;
  const translateStatus = P.translateStatus;

  const escapeHtml = JE.escapeHtml;

  const SONARR_ICON_URL = JE.cdn.selfhst('svg/sonarr.svg');
  const RADARR_ICON_URL = JE.cdn.selfhst('svg/radarr-light-hybrid-light.svg');
  const SEERR_ICON_URL = JE.cdn.selfhst('svg/seerr.svg');

  /**
   * Names a card among its list's (shared/patch-html.ts), so a refresh changes it in place. Rows without an id are told
   * apart by what they are.
   */
  const rowKey = (...parts: unknown[]): string => `data-row="${escapeHtml(parts.map(part => part ?? '').join('|'))}"`;
  const itemKey = (item: Item): string => item.id != null && item.id !== '' ? rowKey(item.source, item.instanceId ?? item.instanceName, item.id)
    : rowKey(item.source, item.instanceId ?? item.instanceName, item.title, item.subtitle, item.date);

  /**
   * Render a download card
   */
  function renderDownloadCard(item: Item) {
    const badgeColor = statusColor(getStatusColors(), item.status);
    const sourceIcon = item.source === "Sonarr" ? SONARR_ICON_URL : RADARR_ICON_URL;
    const sourceLabel = escapeHtml(item.instanceName || item.source);

    const posterHtml = item.posterUrl
      ? `<img referrerpolicy="no-referrer" class="je-download-poster" src="${escapeHtml(item.posterUrl)}" alt="" loading="lazy" data-je-hide-broken>`
      : `<div class="je-download-poster placeholder"></div>`;

    const progressHtml = `
      <div class="je-download-progress-container">
        <div class="je-download-progress">
          <div class="je-download-progress-bar" style="width: ${Math.max(0,Math.min(100,item.progress || 0))}%; background: ${badgeColor}"></div>
        </div>
        <div class="je-download-stats">
          <span>${Math.max(0,Math.min(100,item.progress || 0))}%</span>
          ${item.timeRemaining ? `<span>${etaHtml(item.timeRemaining)}</span>` : ""}
          ${item.totalSize ? `<bdi dir="ltr">${formatDownloadStats(item.totalSize, item.sizeRemaining)}</bdi>` : ""}
        </div>
      </div>
    `;

    return `
      <div class="je-download-card" ${itemKey(item)} ${item.jellyfinMediaId ? `data-media-id="${escapeHtml(item.jellyfinMediaId)}"` : ''}>
        <div class="je-download-card-content">
          ${posterHtml}
          <div class="je-download-info">
            <div class="je-download-title" title="${escapeHtml(item.title || "")}">${escapeHtml(item.title || JE.t?.("requests_unknown") || "Unknown")}</div>
            ${item.subtitle ? `<div class="je-download-subtitle" title="${escapeHtml(item.subtitle)}">${escapeHtml(item.subtitle)}</div>` : ""}
            <div class="je-download-meta">
                <span class="je-download-badge je-arr-badge" title="${sourceLabel}"><img src="${sourceIcon}" alt="${sourceLabel}" loading="lazy"></span>
              <span class="je-download-badge" style="background: ${badgeColor}">${escapeHtml(translateStatus(item.status))}</span>
            </div>
          </div>
        </div>
        ${progressHtml}
      </div>
    `;
  }

  /**
   * Render a request card
   */
  function renderRequestCard(item: Item) {
    const status = resolveRequestStatus(item.mediaStatus, item);
    const releaseDateLabel = getReleaseDateLabel(item);

    let posterHtml = "";
    if (item.posterUrl) {
      posterHtml = `<img referrerpolicy="no-referrer" class="je-request-poster" src="${escapeHtml(item.posterUrl)}" alt="" loading="lazy">`;
    } else {
      posterHtml = `<div class="je-request-poster placeholder"></div>`;
    }

    let avatarHtml = "";
    if (item.requestedByAvatar) {
      avatarHtml = `<img class="je-request-avatar" data-avatar-src="${escapeHtml(item.requestedByAvatar)}" alt="" loading="lazy" style="display:none" data-je-hide-broken>`;
    }

    let watchButton = "";
    if (item.jellyfinMediaId && (item.mediaStatus === "Available" || item.mediaStatus === "Partially Available")) {
      const playLabel = JE.t?.("jellyseerr_btn_available") || "Available";
      const playIcon = '<span class="material-icons" aria-hidden="true">play_arrow</span>';
      watchButton = `<button class="je-request-watch-btn" title="${escapeHtml(playLabel)}" aria-label="${escapeHtml(playLabel)}" data-media-id="${escapeHtml(item.jellyfinMediaId)}">${playIcon}</button>`;
    }

    let approvalButtons = "";
    // Gate on the request's own status (1 = Pending), NOT item.mediaStatus.
    // mediaStatus collapses to the media's availability, so a pending request
    // for a new season of an already-(partially-)available show reports
    // "Partially Available"/"Available" and would otherwise hide the buttons,
    // making the request impossible to approve from the UI.
    // See showRequests in data.ts.
    const locked = state.requestsOlder === 'live' ? ' aria-disabled="true" data-older'
      : state.requestsOlder || item.unsure ? " disabled data-older" : "";
    if (state.canApproveRequests && item.requestStatus === 1 && item.id) {
      const approveLabel = JE.t?.("requests_approve") || "Approve";
      const declineLabel = JE.t?.("requests_decline") || "Decline";
      // Approve with options: the request dialog's advanced options, filled with what the request asks for.
      const optionsLabel = JE.t?.("requests_approve_with_options") || "Approve with options";
      const optionsBtn = JE.pluginConfig?.JellyseerrEnabled !== false && item.type !== 'collection'
        ? `<button class="je-request-options-btn"${locked} data-request-id="${escapeHtml(String(item.id))}" data-request-title="${escapeHtml(item.title || "")}" title="${escapeHtml(optionsLabel)}" aria-label="${escapeHtml(optionsLabel)}"><span class="material-icons" aria-hidden="true">tune</span></button>`
        : "";
      approvalButtons = `
        ${optionsBtn}
        <button class="je-request-approve-btn"${locked} data-request-id="${escapeHtml(String(item.id))}" title="${escapeHtml(approveLabel)}" aria-label="${escapeHtml(approveLabel)}"><span class="material-icons" aria-hidden="true">check</span></button>
        <button class="je-request-decline-btn"${locked} data-request-id="${escapeHtml(String(item.id))}" title="${escapeHtml(declineLabel)}" aria-label="${escapeHtml(declineLabel)}"><span class="material-icons" aria-hidden="true">close</span></button>
      `;
    }

    // Remove (delete) the request in Seerr. The server decides who may: the requester
    // for their own requests in any status, managers and admins for every request.
    let removeButton = "";
    if (item.canRemove === true && item.id) {
      const removeLabel = JE.t?.("requests_remove_request") || "Remove request";
      removeButton = `<button class="je-request-remove-btn"${locked} data-request-id="${escapeHtml(String(item.id))}" data-request-title="${escapeHtml(item.title || "")}" title="${escapeHtml(removeLabel)}" aria-label="${escapeHtml(removeLabel)}"><span class="material-icons" aria-hidden="true">delete</span></button>`;
    }

    // Handle release date label - check if it contains HTML
    let releaseDateHtml = "";
    if (releaseDateLabel) {
      const dateText = typeof releaseDateLabel === 'object' ? releaseDateLabel.label : releaseDateLabel;
      const icon = typeof releaseDateLabel === 'object' && releaseDateLabel.icon
        ? `<span class="material-icons je-release-date-icon" aria-hidden="true">${escapeHtml(releaseDateLabel.icon)}</span>`
        : '';
      releaseDateHtml = `<span class="je-release-date-chip">${icon}${typeof dateText === 'object' ? dateText.text || '' : escapeHtml(dateText)}</span>`;
    }

    // Seerr renders immediately (no lookup needed); Radarr/Sonarr is filled
    // in asynchronously by hydrateExternalLinks() once the card is mounted.
    let seerrLinkHtml = "";
    const seerrLinksEnabled = JE.pluginConfig?.JellyseerrEnabled !== false
      && JE.pluginConfig?.JellyseerrShowDetailPageLink !== false;
    const seerrBase = safeUrl(ctx.peer('jellyseerrAPI')?.resolveJellyseerrBaseUrl?.() || '',host.location.href);
    if (item.tmdbId && seerrLinksEnabled && seerrBase) {
      const mediaType = item.type === 'tv' ? 'tv' : 'movie';
      const seerrLabel = JE.t?.('jellyseerr_card_view_on_jellyseerr') || 'View on Seerr';
      seerrLinkHtml = `<a is="emby-linkbutton" class="je-request-external-link" href="${escapeHtml(serviceUrl(seerrBase, `${mediaType}/${item.tmdbId}`,host.location.href))}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(seerrLabel)}" aria-label="${escapeHtml(seerrLabel)}"><img src="${SEERR_ICON_URL}" alt="Seerr"></a>`;
    }

    let externalLinksHtml = "";
    if (item.tmdbId) {
      externalLinksHtml = `<div class="je-request-external-links" data-tmdb-id="${escapeHtml(String(item.tmdbId))}" data-tvdb-id="${escapeHtml(String(item.tvdbId || ""))}" data-media-type="${escapeHtml(item.type || "")}">${seerrLinkHtml}</div>`;
    }

    const titleContent = item.untitled && !item.title ? UNTITLED : escapeHtml(item.title || JE.t?.("requests_unknown") || "Unknown");
    // TV: the play button opens the same item, so keep the title out of the remote's arrow path when it is there
    // (jellyfin-web's focus manager skips tabindex -1).
    const skipTitleStop = watchButton && JE.core?.ui?.isTvLayout?.() ? ' tabindex="-1"' : '';
    const titleHtml = item.jellyfinMediaId && !(item.untitled && !item.title)
      ? `<a class="je-request-title je-request-title-link" href="#/details?id=${encodeURIComponent(item.jellyfinMediaId)}" data-media-id="${escapeHtml(item.jellyfinMediaId)}"${skipTitleStop}>${titleContent}</a>`
      : `<div class="je-request-title">${titleContent}</div>`;

    return `
            <div class="je-request-card${item.isOrphaned ? ' je-request-card-orphaned' : ''}" ${itemKey(item)}${state.requestsDatabase ? ` data-seerr="${escapeHtml(state.requestsDatabase)}"` : ''}>
                <div class="je-request-poster-col">
                    ${posterHtml}
                    ${externalLinksHtml}
                </div>
                <div class="je-request-info">
                    <div class="je-request-header">
                      <div>
                        <div class="je-request-title-row">
                          ${titleHtml}
                          ${item.year ? `<span class="je-request-year">(${escapeHtml(item.year)})</span>` : ""}
                        </div>
                        <div class="je-request-chips"><span class="je-requests-status-chip ${escapeHtml(status.className)}">${escapeHtml(status.label)}</span>${item.is4k === true ? ' <span class="je-requests-status-chip je-chip-4k">4K</span>' : ''}${releaseDateHtml ? ` ${releaseDateHtml}` : ''}</div>
                      </div>
                    </div>
                    <div class="je-request-meta">
                      <div class="je-request-meta-left">
                        ${avatarHtml}
                        <span>${escapeHtml(item.requestedBy || JE.t?.("requests_unknown") || "Unknown")}</span>
                        ${item.createdAt ? `<span>&#8226;</span><span>${escapeHtml(formatRelativeDate(item.createdAt))}</span>` : ""}
                      </div>
                    </div>
                    ${(watchButton || approvalButtons || removeButton) ? `<div class="je-request-actions">${watchButton}${approvalButtons}${removeButton}</div>` : ""}
                </div>
            </div>
        `;
  }

  function getIssueTypeLabel(issueType: number|undefined) {
    const labels: Record<number,string> = {
      1: JE.t?.("jellyseerr_report_issue_type_video") || "Video",
      2: JE.t?.("jellyseerr_report_issue_type_audio") || "Audio",
      3: JE.t?.("jellyseerr_report_issue_type_subtitles") || "Subtitles",
      4: JE.t?.("jellyseerr_report_issue_type_other") || "Other",
    };
    return labels[issueType || 4] || labels[4];
  }

  function getIssueStatusLabel(status: string|number|undefined) {
    const normalized = String(status || "").toLowerCase();
    const labelResolved = JE.t?.("jellyseerr_issue_resolved") || "Resolved";
    const labelOpen = JE.t?.("jellyseerr_issue_open") || "Open";
    if (normalized === "2" || normalized === "resolved") {
      return { label: labelResolved, className: "je-issue-status-resolved" };
    }
    return { label: labelOpen, className: "je-issue-status-open" };
  }

  function getIssueMediaTitle(issue: Issue) {
    const media = issue?.media || {};
    return media.title || media.name || media.originalTitle || media.originalName || JE.t?.("requests_unknown") || "Unknown";
  }

  function getIssueMediaYear(issue: Issue) {
    const media = issue?.media || {};
    const dateStr = media.releaseDate || media.firstAirDate || "";
    if (!dateStr || dateStr.length < 4) return "";
    return dateStr.substring(0, 4);
  }

  function getIssuePosterUrl(issue: Issue) {
    const media = issue?.media || {};
    return tmdbImage("w300", media.mediaInfo?.posterPath || media.mediaInfo?.poster_path) || media.posterUrl || tmdbImage("w300", media.posterPath);
  }

  function getIssueJellyfinMediaId(issue: Issue) {
    const media = issue?.media || {};
    return media.jellyfinMediaId
      || media.mediaInfo?.jellyfinMediaId
      || media.mediaInfo?.jellyfinMediaId4k
      || media.mediaInfo?.jellyfinMediaId4K
      || null;
  }

  function getIssueReporter(issue: Issue) {
    const user = issue?.createdBy || {};
    return user.jellyfinUsername || user.displayName || user.username || user.email || JE.t?.("requests_unknown") || "Unknown";
  }

  function getIssueAvatarUrl(issue: Issue) {
    return avatarSource(issue?.createdBy?.avatar) ?? "";
  }

  function getIssueMessage(issue: Issue) {
    if (issue?.message) return issue.message;
    const firstComment = Array.isArray(issue?.comments) ? issue.comments[0] : null;
    return firstComment?.message || "";
  }

  function renderIssueCard(issue: Issue) {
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

    const posterHtml = posterUrl
      ? `<img referrerpolicy="no-referrer" class="je-request-poster" src="${escapeHtml(posterUrl)}" alt="" loading="lazy" data-je-hide-broken>`
      : `<div class="je-request-poster placeholder"></div>`;

    const avatarHtml = avatarUrl
      ? `<img class="je-request-avatar" data-avatar-src="${escapeHtml(avatarUrl)}" alt="" loading="lazy" style="display:none" data-je-hide-broken>`
      : "";

    return `
      <div class="je-issue-card" ${rowKey(issue?.id)} ${jellyfinMediaId ? `data-media-id="${escapeHtml(jellyfinMediaId)}"` : ""}>
        ${posterHtml}
        <div class="je-issue-info">
          <div class="je-issue-title-row">
            <div class="je-issue-title">${issue.untitled ? UNTITLED : escapeHtml(title)}${year ? ` <span class="je-request-year">(${escapeHtml(year)})</span>` : ""}</div>
            <span class="je-issue-status-chip ${status.className}">${escapeHtml(status.label)}</span>
            <span class="je-issue-type-chip">${escapeHtml(typeLabel)}</span>
          </div>
          ${message ? `<div class="je-issue-message">${escapeHtml(message)}</div>` : ""}
          <div class="je-issue-summary">
            ${avatarHtml}
            <span>${escapeHtml(reporter)}</span>
            ${issue?.createdAt ? `<span>&#8226;</span><span>${escapeHtml(formatRelativeDate(issue.createdAt))}</span>` : ""}
            <button class="je-issue-view-btn ${canView ? "" : "is-disabled"}" type="button" aria-label="${escapeHtml(JE.t?.("requests_view_issue") || "View issue")}" ${canView ? `data-issue-tmdb-id="${escapeHtml(tmdbId)}" data-issue-media-type="${escapeHtml(mediaType)}" data-issue-title="${escapeHtml(title)}" data-issue-backdrop="${escapeHtml(tmdbImage("w1280", issue?.media?.backdropPath))}"` : "disabled"}>
              <span class="material-icons" aria-hidden="true">visibility</span>
            </button>
          </div>
        </div>
      </div>
    `;
  }

  /**
   * Render a history card (a recently imported or failed-to-import ARR event)
   */
  function renderHistoryCard(item: Item) {
    const sourceIcon = item.source === "Sonarr" ? SONARR_ICON_URL : RADARR_ICON_URL;
    const sourceLabel = escapeHtml(item.instanceName || item.source);
    const isPartial = item.eventType === "partial";
    const isImported = item.eventType === "imported";
    const statusLabel = isPartial
      ? (JE.t?.("downloads_history_partial") || "Partially Imported")
      : isImported
        ? (JE.t?.("downloads_history_imported") || "Imported")
        : (JE.t?.("downloads_history_failed") || "Import Failed");
    const statusClass = isPartial ? "je-chip-partial" : (isImported ? "je-chip-available" : "je-chip-declined");

    const episodeSummary = item.episodeCount
      ? (JE.t?.("downloads_history_partial_summary") || "{imported}/{total} episodes imported")
          .replace("{imported}", String(item.importedCount ?? 0))
          .replace("{total}", String(item.episodeCount))
      : null;

    const posterHtml = item.posterUrl
      ? `<img referrerpolicy="no-referrer" class="je-request-poster" src="${escapeHtml(item.posterUrl)}" alt="" loading="lazy" data-je-hide-broken>`
      : `<div class="je-request-poster placeholder"></div>`;

    return `
      <div class="je-request-card" ${itemKey(item)}>
        ${posterHtml}
        <div class="je-request-info">
          <div class="je-request-header">
            <div>
              <div class="je-request-title-row">
                <div class="je-request-title">${escapeHtml(item.title || JE.t?.("requests_unknown") || "Unknown")}</div>
                ${item.subtitle ? `<span class="je-request-year">${escapeHtml(item.subtitle)}</span>` : ""}
              </div>
              <span class="je-requests-status-chip ${statusClass}">${escapeHtml(statusLabel)}</span>
              ${episodeSummary ? `<span class="je-download-subtitle">${escapeHtml(episodeSummary)}</span>` : ""}
            </div>
          </div>
          <div class="je-request-meta">
            <div class="je-request-meta-left">
              <span class="je-download-badge je-arr-badge" title="${sourceLabel}"><img src="${sourceIcon}" alt="${sourceLabel}" loading="lazy"></span>
              <span>${sourceLabel}</span>
              ${item.date ? `<span>&#8226;</span><span>${escapeHtml(formatRelativeDate(item.date))}</span>` : ""}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  /**
   * Render a season pack card (collapsed view of multiple episodes)
   */
  function renderSeasonPackCard(group: SeasonGroup) {
    const item = group.item;
    const badgeColor = statusColor(getStatusColors(), item.status);

    const posterHtml = item.posterUrl
      ? `<img referrerpolicy="no-referrer" class="je-download-poster" src="${escapeHtml(item.posterUrl)}" alt="" loading="lazy" data-je-hide-broken>`
      : `<div class="je-download-poster placeholder"></div>`;

    // Calculate total size for the pack
    // Check if all episodes have identical sizes (season pack download)
    const firstSize = group.episodes[0]?.totalSize || 0;
    const firstRemaining = group.episodes[0]?.sizeRemaining || 0;
    const isSeasonPackDownload = group.episodes.every(
      (ep) => ep.totalSize === firstSize && ep.sizeRemaining === firstRemaining
    );

    // If it's a season pack download (same size for all), use the size once
    // Otherwise, sum individual episode sizes
    const totalSize = isSeasonPackDownload
      ? firstSize
      : group.episodes.reduce((sum, ep) => sum + (ep.totalSize || 0), 0);
    const sizeRemaining = isSeasonPackDownload
      ? firstRemaining
      : group.episodes.reduce((sum, ep) => sum + (ep.sizeRemaining || 0), 0);

    const progressHtml = `
      <div class="je-download-progress-container">
        <div class="je-download-progress">
          <div class="je-download-progress-bar" style="width: ${Math.max(0,Math.min(100,item.progress || 0))}%; background: ${badgeColor}"></div>
        </div>
        <div class="je-download-stats">
          <span>${Math.max(0,Math.min(100,item.progress || 0))}%</span>
          ${item.timeRemaining ? `<span>${etaHtml(item.timeRemaining)}</span>` : ""}
          ${totalSize ? `<bdi dir="ltr">${formatDownloadStats(totalSize, sizeRemaining)}</bdi>` : ""}
        </div>
      </div>
    `;

    return `
      <div class="je-download-card je-season-pack" ${rowKey('pack', item.source, item.instanceId ?? item.instanceName, item.title, item.seasonNumber, item.status)} ${item.jellyfinMediaId ? `data-media-id="${escapeHtml(item.jellyfinMediaId)}"` : ''}>
        <div class="je-download-card-content">
          ${posterHtml}
          <div class="je-download-info">
            <div class="je-download-title" title="${escapeHtml(item.title || "")}">${escapeHtml(item.title || JE.t?.("requests_unknown") || "Unknown")}</div>
            <div class="je-download-subtitle">${escapeHtml(JE.t?.("requests_season") || "Season")} ${escapeHtml(item.seasonNumber)} (${escapeHtml(group.episodeCount)} ${escapeHtml(JE.t?.("requests_episodes") || "episodes")})</div>
            <div class="je-download-meta">
              <span class="je-download-badge je-arr-badge" title="Sonarr"><img src="${SONARR_ICON_URL}" alt="Sonarr" loading="lazy"></span>
              <span class="je-download-badge" style="background: ${badgeColor}">${escapeHtml(translateStatus(item.status))}</span>
              ${group.episodeRange ? `<span class="je-download-badge" style="background: rgba(128,128,128,0.4)">${escapeHtml(group.episodeRange)}</span>` : ""}
            </div>
          </div>
        </div>
        ${progressHtml}
      </div>
    `;
  }

  // Must match ArrLinksBatchMaxIds in JeDetailsProvidersController.Arr.cs (arr/links).
  const ARR_LINKS_BATCH_MAX_IDS = 100;
  // Ids per service looked up in the first (on-screen cards) request.
  const ARR_LINKS_FIRST_CHUNK = 6;

  /** What arr/links answered for this account, by service and id (null: no link), and the ids being looked up. */
  let links = { owner: '', at: 0, known: new Map<string, LinkEntry|null>(), asked: new Set<string>() };

  /** The answers of the account signed in now; another account's, and those older than half an hour, are dropped. */
  function currentLinks() {
    const owner = JSON.stringify([JE.session?.getEpoch(), host.ApiClient?.getCurrentUserId(), host.ApiClient?.serverAddress?.()]);
    if (links.owner !== owner || Date.now() - links.at > KEEP_MS) links = { owner, at: Date.now(), known: new Map(), asked: new Set() };
    return links;
  }

  /**
   * Radarr/Sonarr link markup for one request card from its arr/links entry
   * (same shape as arr/movie-instances / arr/series-slugs), or null.
   */
  function buildArrLinkButton(mediaType: string, tmdbId: string, data: LinkEntry|undefined) {
    const match = (data?.matches || [])[0];
    const address = match ? mappedUrl(parseUrlMappings(match.urlMappings), match.instanceUrl, host.ApiClient?.serverAddress?.() || window.location.origin) : null;
    const url=safeUrl(address || "",host.location.href);
    if (mediaType === 'movie') {
      if (!url) return null;
      return `<a is="emby-linkbutton" class="je-request-external-link" data-arr href="${escapeHtml(serviceUrl(url, `movie/${encodeURIComponent(tmdbId)}`,host.location.href))}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(JE.t?.("requests_open_in_app", { app: "Radarr" }) || "Open in Radarr")}" aria-label="${escapeHtml(JE.t?.("requests_open_in_app", { app: "Radarr" }) || "Open in Radarr")}"><img src="${RADARR_ICON_URL}" alt="Radarr"></a>`;
    }
    if (!url || !match?.titleSlug) return null;
    return `<a is="emby-linkbutton" class="je-request-external-link" data-arr href="${escapeHtml(serviceUrl(url, `series/${encodeURIComponent(match.titleSlug)}`,host.location.href))}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(JE.t?.("requests_open_in_app", { app: "Sonarr" }) || "Open in Sonarr")}" aria-label="${escapeHtml(JE.t?.("requests_open_in_app", { app: "Sonarr" }) || "Open in Sonarr")}"><img src="${SONARR_ICON_URL}" alt="Sonarr"></a>`;
  }

  const mayLink = () => JE.pluginConfig?.ArrLinksEnabled === true && JE.helpers.isAdmin();

  /**
   * Puts the links that are known into the cards that lack them.
   * @returns The ids still to be looked up, per service in page order.
   */
  function fillLinks(container: Element): { movie: string[]; tv: string[] } {
    const { known, asked } = currentLinks();
    const open = { movie: new Set<string>(), tv: new Set<string>() };
    for (const slot of container.querySelectorAll('.je-request-external-links[data-tmdb-id]')) {
      if (filled.has(slot)) continue;
      const tmdbId = slot.getAttribute('data-tmdb-id');
      const mediaType = slot.getAttribute('data-media-type') === 'tv' ? 'tv' : 'movie';
      const rawId = (mediaType === 'movie' ? tmdbId : slot.getAttribute('data-tvdb-id') || '')?.trim() ?? '';
      // Only positive integers can match (the server ignores anything else);
      // normalised so the id matches the server's response key.
      if (!tmdbId || !/^\d+$/.test(rawId) || !(Number(rawId) > 0) || Number(rawId) > 2147483647) continue;
      const id = String(Number(rawId)), key = `${mediaType} ${id}`;
      const entry = known.get(key);
      if (entry === undefined) {
        if (!asked.has(key)) open[mediaType].add(id);
        continue;
      }
      filled.add(slot);
      const button = entry && buildArrLinkButton(mediaType, tmdbId, entry) || '';
      if (button === (linkOf.get(slot) ?? '')) continue;
      slot.querySelector('[data-arr]')?.remove();
      slot.insertAdjacentHTML('beforeend', button);
      linkOf.set(slot, button);
    }
    return { movie: [...open.movie], tv: [...open.tv] };
  }
  /** Cards whose link has been put in, or that have none. */
  let filled = new WeakSet<Element>();
  /** The link each card shows. */
  let linkOf = new WeakMap<Element, string>();

  function renewLinks(): void {
    links.owner = '';
    filled = new WeakSet();
    if (mayLink()) {
      for (const slot of document.querySelectorAll('.je-downloads-section')) void hydrateExternalLinks(slot);
      return;
    }
    linkOf = new WeakMap();
    document.querySelectorAll('.je-request-external-link[data-arr]').forEach(link => { link.remove(); });
  }

  /**
   * Fills in the "Open in Radarr or Sonarr" link for request cards, once
   * they're in the DOM. (The Seerr link needs no lookup and is already
   * rendered synchronously by renderRequestCard - this only appends the arr
   * link once it is known, it never overwrites the slot.)
   * Ids not known yet are looked up with arr/links batch requests per service (movies via
   * Radarr, series via Sonarr) instead of one request per card: a small one
   * for the first cards and one for the rest (chunked at the server cap), all
   * side by side and each filling its cards as it arrives, so a slow Radarr
   * does not hold back the Sonarr links or the first cards' links.
   * Only attempted for admins with ArrLinksEnabled - matching the same gate
   * arr-links.js uses on item-details pages. The backend endpoints also
   * enforce admin-only regardless.
   * @param {HTMLElement} container
   */
  async function hydrateExternalLinks(container: Element) {
    const lease=life.captureIdentity();
    if(!lease.current() || !mayLink())return;
    const open = fillLinks(container);
    const mine = currentLinks();
    const lookUp = async (mediaType: 'movie'|'tv', ids: string[]) => {
      ids.forEach(id => mine.asked.add(`${mediaType} ${id}`));
      try {
        const answer = readLinks(await JE.core.api.plugin(`/arr/links?${mediaType === 'movie' ? 'tmdbIds' : 'tvdbIds'}=${ids.join(',')}`, { priority: 'low' }));
        const entries = answer[mediaType === 'movie' ? 'movies' : 'series'];
        for (const id of ids) mine.known.set(`${mediaType} ${id}`, entries && Object.prototype.hasOwnProperty.call(entries, id) ? entries[id] ?? null : null);
      } catch {
        // No link is an acceptable fallback - instance unreachable, etc. Silent, same as arr-links.js's own
        // per-item misses; the next draw that changes the list asks again.
      } finally {
        ids.forEach(id => mine.asked.delete(`${mediaType} ${id}`));
      }
      if (lease.current() && mine === currentLinks() && mayLink()) fillLinks(document.body);
    };
    const chunks: Promise<void>[] = [];
    for (const mediaType of ['movie', 'tv'] as const) {
      const ids = open[mediaType];
      if (ids.length) chunks.push(lookUp(mediaType, ids.slice(0, ARR_LINKS_FIRST_CHUNK)));
    }
    for (const mediaType of ['movie', 'tv'] as const) {
      for (let i = ARR_LINKS_FIRST_CHUNK; i < open[mediaType].length; i += ARR_LINKS_BATCH_MAX_IDS) {
        chunks.push(lookUp(mediaType, open[mediaType].slice(i, i + ARR_LINKS_BATCH_MAX_IDS)));
      }
    }
    await Promise.all(chunks);
  }

  function buildDownloadsSection() {
    // Active Downloads Section - only shows if ShowDownloadsInRequests is enabled
    if (JE.pluginConfig?.ShowDownloadsInRequests === false) return "";
    let html = `<div class="je-downloads-section je-active-downloads-section">${downloadsControlsHtml(deps)}`;
    if (isUnread(deps, "downloads")) {
      html += placeholdersHtml(deps, "downloads");
    } else if (state.downloadsError) {
      html += loadErrorHtml(deps, JE.t?.("requests_downloads_load_failed") || "Unable to load downloads");
    } else if (state.downloads.length === 0 && state.downloadsUnchecked) {
      html += loadErrorHtml(deps, uncheckedTitlesText(JE.t));
    } else if (state.downloads.length === 0) {
      html += notUpdatedNote(deps, "downloads", "requests_downloads_load_failed") + emptyHtml(JE.t?.('requests_no_active_downloads') || 'No active downloads');
    } else {
      html += notUpdatedNote(deps, "downloads", "requests_downloads_load_failed");
      const filteredDownloads = P.getFilteredDownloads();
      if (filteredDownloads.length === 0) {
        html += emptyHtml(JE.t?.('requests_no_downloads_found') || 'No downloads found');
      } else {
        html += `<div class="je-downloads-grid">`;
        // Group downloads (collapse season packs)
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
