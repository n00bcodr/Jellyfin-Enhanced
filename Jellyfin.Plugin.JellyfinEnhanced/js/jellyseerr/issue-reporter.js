(() => {
"use strict";
(() => {
  // client/src/features/seerr/origin.ts
  function text(read) {
    try {
      const value = read();
      return typeof value === "string" && value ? value : null;
    } catch {
      return null;
    }
  }
  function captureOrigin(host) {
    const session = host.JE.session;
    const epoch = session?.getEpoch?.() ?? null;
    const user = () => text(() => host.apiClient()?.getCurrentUserId?.());
    const server = () => text(() => {
      const client = host.apiClient();
      const id = client?.serverId;
      return typeof id === "function" ? Reflect.apply(id, client, []) : id;
    });
    const startClient = host.apiClient();
    const root = () => text(() => host.apiClient()?.getUrl("/"));
    const token = () => text(() => host.apiClient()?.accessToken?.());
    const startRoot = root();
    const startToken = token();
    const startUser = user();
    const startServer = server();
    return {
      epoch,
      current: () => host.apiClient() === startClient && root() === startRoot && token() === startToken && (epoch === null || session?.isCurrent?.(epoch) !== false) && user() === startUser && server() === startServer
    };
  }

  // client/src/features/seerr/host-details.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Seerr details loaded before Jellyfin Enhanced");
    return host.JellyfinEnhanced;
  }
  function apiClient() {
    const host = window;
    if (!host.ApiClient) throw new Error("Jellyfin ApiClient unavailable");
    return host.ApiClient;
  }
  function translator(JE6) {
    return (key, fallback = "", params) => {
      const text3 = params ? JE6.t?.(key, params) : JE6.t?.(key);
      return text3 || fallback;
    };
  }
  function identityLease(JE6) {
    const host = window;
    return captureOrigin({ JE: JE6, apiClient: () => host.ApiClient }).current;
  }
  var SEERR_LOG = "🪼 Jellyfin Enhanced:";

  // client/src/features/seerr/details/domain/json.ts
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function record(value) {
    return isRecord(value) ? value : null;
  }
  function str(value) {
    return typeof value === "string" ? value : void 0;
  }
  function filled(value) {
    return typeof value === "string" && value.length > 0 ? value : null;
  }
  function num(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : void 0;
  }
  function list(value) {
    return Array.isArray(value) ? value : [];
  }
  function records(value) {
    return list(value).filter(isRecord);
  }
  function idText(value) {
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    return filled(value);
  }

  // client/src/features/shared/host.ts
  function bridge2() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize first");
    return host.JellyfinEnhanced;
  }

  // client/src/features/shared/date-locale.ts
  var dateLocale = () => bridge2().core?.mediaLanguage?.dateLocale?.();
  var months;
  function dayMonthYear(date) {
    const language = dateLocale();
    if (!months || months.language !== language) months = { language, name: new Intl.DateTimeFormat(language, { month: "short", timeZone: "UTC" }) };
    const name = months.name.format(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    return `${String(date.getDate()).padStart(2, "0")}-${name.replace(/\.$/, "")}-${date.getFullYear()}`;
  }

  // client/src/features/seerr/details/issues/issue-model.ts
  function firstInt(...values) {
    const value = values.find(Boolean);
    return parseInt(String(value ?? 0), 10) || 0;
  }
  function isSeasonOrEpisode(item) {
    return item?.Type === "Season" || item?.Type === "Episode";
  }
  function seriesIdOf(item) {
    return filled(item.SeriesId) ?? filled(record(item.Series)?.Id) ?? (item.Type === "Season" ? filled(item.ParentId) : null);
  }
  function isSpecial(item) {
    if (item.Type === "Season") return firstInt(item.IndexNumber, item.SeasonNumber, item.Index) === 0;
    if (item.Type === "Episode") return firstInt(item.ParentIndexNumber, item.SeasonIndex, item.ParentIndex, item.SeasonNumber) === 0;
    return false;
  }
  function currentPosition(item) {
    if (item?.Type === "Season") return { season: firstInt(item.IndexNumber, item.SeasonNumber) || null, episode: null };
    if (item?.Type === "Episode") {
      return {
        season: firstInt(item.ParentIndexNumber, item.SeasonIndex, item.ParentIndex, item.SeasonNumber) || null,
        episode: firstInt(item.IndexNumber, item.EpisodeNumber) || null
      };
    }
    return { season: null, episode: null };
  }
  function reportSeasons(reply) {
    return records(record(reply)?.Items).map((season) => ({ seasonNumber: firstInt(season.IndexNumber, season.SeasonNumber, season.ParentIndexNumber), id: filled(season.Id) })).filter((season) => season.seasonNumber > 0);
  }
  function reportEpisodes(reply) {
    return records(record(reply)?.Items).map((episode) => ({
      episodeNumber: firstInt(episode.IndexNumber, episode.Index),
      title: filled(episode.Name) ?? filled(episode.Title) ?? ""
    })).filter((episode) => episode.episodeNumber > 0);
  }
  function inferredSeasons(item) {
    const count = num(item?.SeasonCount) || list(item?.Seasons).length;
    return Array.from({ length: count }, (_, index) => ({ seasonNumber: index + 1, id: null }));
  }
  function backdropSource(item) {
    const own = filled(list(item.BackdropImageTags)[0]);
    const id = filled(item.Id);
    if (own && id) return { itemId: id, tag: own };
    const inherited = filled(list(item.ParentBackdropImageTags)[0]);
    const parent = filled(item.ParentBackdropItemId) ?? filled(item.ParentId) ?? filled(item.SeriesId);
    return inherited && parent ? { itemId: parent, tag: inherited } : null;
  }
  var typeKey = (issue) => {
    const key = String(issue.issueType || issue.problemType || "unknown");
    return ["1", "2", "3", "4"].includes(key) ? key : "unknown";
  };
  function groupIssues(issues) {
    const time = (issue) => new Date(str(issue.createdAt) ?? 0).getTime() || 0;
    return ["1", "2", "3", "4", "unknown"].map((key) => ({
      key,
      issues: issues.filter((issue) => typeKey(issue) === key).sort((a, b) => time(b) - time(a))
    })).filter((group) => group.issues.length > 0);
  }
  function isResolved(status) {
    return String(status) === "2" || String(status).toLowerCase() === "resolved";
  }
  function personName(person) {
    const user = record(person);
    return filled(user?.jellyfinUsername) ?? filled(user?.displayName) ?? filled(user?.username) ?? "";
  }
  function issueDate(value) {
    const text3 = filled(value);
    if (!text3) return "";
    const date = new Date(text3);
    if (Number.isNaN(date.getTime())) return "";
    const time = date.toLocaleTimeString(dateLocale(), { hour: "numeric", minute: "2-digit" });
    return `${dayMonthYear(date)} ${time}`;
  }
  function tmdbIdFromExternalUrls(urls) {
    const entries = Array.isArray(urls) ? urls : Object.values(record(urls) ?? {});
    for (const entry of entries) {
      let url = null;
      if (typeof entry === "string") {
        url = entry;
      } else if (isRecord(entry)) {
        url = filled(entry.Url) ?? filled(entry.url) ?? filled(entry.Value) ?? filled(entry.value) ?? filled(entry.Href) ?? filled(entry.href) ?? filled(entry.Link) ?? filled(entry.link) ?? filled(entry.Path) ?? filled(entry.path) ?? filled(Object.values(entry).find((value) => typeof value === "string" && value.includes("tmdb")));
      }
      if (url?.includes("tmdb")) {
        const match = /\/(\d+)/.exec(url);
        if (match?.[1]) return match[1];
      }
    }
    return null;
  }
  var matchesType = (result, mediaType) => result.mediaType === mediaType || !result.mediaType;
  function matchFromImdbSearch(results, mediaType) {
    return idText(results.find((result) => result.id && result.mediaType === mediaType)?.id) ?? idText(results.find((result) => result.id && matchesType(result, mediaType))?.id);
  }
  function matchFromTitleSearch(results, mediaType, title, year) {
    const wanted = title.toLowerCase();
    const exact = results.find((result) => {
      const name = (filled(result.title) ?? filled(result.name) ?? "").toLowerCase();
      const released = (filled(result.releaseDate) ?? filled(result.firstAirDate) ?? "").slice(0, 4);
      return result.id && matchesType(result, mediaType) && name === wanted && (year === "" || released === "" || released === year);
    });
    return idText(exact?.id) ?? idText(results.find((result) => result.id && matchesType(result, mediaType))?.id);
  }
  function itemYear(item) {
    return idText(item.ProductionYear) ?? filled(item.PremiereDate)?.slice(0, 4) ?? "";
  }

  // client/src/features/seerr/details/issues/report-markup.ts
  var REPORT_STYLES = `
            <style>
                .jellyseerr-issues-container { margin-top: 12px; }
                .jellyseerr-issues-header { font-weight: 700; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.5px; font-size: 12px; color: #888; }
                .jellyseerr-issue-section { margin-bottom: 14px; }
                .jellyseerr-issue-section-title { display: inline-block; padding: 4px 12px; border-radius: 999px; background: rgba(100, 100, 255, 0.2); color: #b0b0ff; font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.4px; margin: 0 0 10px; }
                .jellyseerr-issue-card { border: 1px solid rgba(255,255,255,0.08); background: rgba(255,255,255,0.03); border-radius: 8px; padding: 10px 12px; margin-bottom: 10px; }
                .jellyseerr-issue-summary { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-weight: 600; color: #e6e6e6; }
                .jellyseerr-issue-reporter { color: #9aa; font-weight: 500; }
                .jellyseerr-issue-date { color: #9aa; font-size: 12px; }
                .jellyseerr-pill { display: inline-block; padding: 2px 8px; border-radius: 999px; background: rgba(0, 150, 255, 0.15); color: #8fd1ff; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.3px; }
                .pill-number-open { background: rgba(0, 150, 255, 0.15); color: #8fd1ff; }
                .pill-status-open { background: rgba(255, 200, 0, 0.18); color: #ffd666; }
                .pill-number-resolved, .pill-status-resolved { background: rgba(0, 180, 60, 0.18); color: #8dffb0; }
                .jellyseerr-issue-message { margin-top: 6px; color: #ddd; white-space: pre-wrap; }
                .jellyseerr-issue-comments { margin-top: 8px; border-top: 1px solid rgba(255,255,255,0.05); padding-top: 10px; display: grid; gap: 10px; }
                .jellyseerr-issue-comment { display: flex; align-items: flex-start; gap: 12px; }
                .jellyseerr-issue-avatar { position: relative; flex: none; width: 36px; height: 36px; border-radius: 50%; overflow: hidden; display: inline-flex; align-items: center; justify-content: center; background: rgba(148,163,184,0.3); color: #e2e8f0; font-weight: 700; }
                .jellyseerr-issue-avatar img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
                .jellyseerr-issue-summary .jellyseerr-issue-avatar { width: 22px; height: 22px; font-size: 11px; }
                .jellyseerr-issue-comment-main { flex: 1; min-width: 0; }
                .jellyseerr-issue-comment-body { position: relative; padding: 10px 14px; border-radius: 6px; background: rgba(30,41,59,0.9); border: 1px solid rgba(148,163,184,0.4); color: #eaeaea; font-size: 14px; white-space: pre-wrap; overflow-wrap: anywhere; }
                .jellyseerr-issue-comment-body::before { content: ''; position: absolute; left: -6px; top: 12px; width: 10px; height: 10px; transform: rotate(45deg); background: rgb(30,41,59); border-left: 1px solid rgba(148,163,184,0.4); border-bottom: 1px solid rgba(148,163,184,0.4); }
                .jellyseerr-issue-comment-meta { font-size: 12px; color: #9aa; margin-top: 4px; text-align: right; }
                .jellyseerr-issue-reply { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 12px; }
                .jellyseerr-issue-reply .jellyseerr-modal-button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 9px 16px; }
                .jellyseerr-issue-reply .jellyseerr-modal-button .material-icons { font-size: 18px; }
                .jellyseerr-modal-button-danger { background: #b91c1c; color: #fff; border: 1px solid #ef4444; }
                .jellyseerr-issues-empty, .jellyseerr-issues-unchecked { color: #9aa; padding: 8px 0; }
            </style>`;
  function reportFormHtml(types, labels) {
    return `${REPORT_STYLES}
            <div class="jellyseerr-issue-form">
                <div class="jellyseerr-form-group">
                    <label>${labels.type}</label>
                    <div class="jellyseerr-issue-radio-group">
                        ${types.map((type) => `
                            <label class="jellyseerr-radio-label">
                                <input type="radio" name="issue-type" value="${type.value}" class="jellyseerr-radio-input" required>
                                <span class="jellyseerr-radio-option">${type.icon} ${type.label}</span>
                            </label>
                        `).join("")}
                    </div>
                </div>
                <div class="jellyseerr-form-group">
                    <label for="issue-message">${labels.message}</label>
                    <textarea
                        id="issue-message"
                        class="jellyseerr-issue-textarea"
                        placeholder="${labels.placeholder}"
                        rows="4"
                    ></textarea>
                </div>
                <div id="jellyseerr-tv-controls-placeholder"></div>
                <div class="jellyseerr-issues-container" id="jellyseerr-issues-container">
                    <div class="jellyseerr-issues-header">${labels.existing}</div>
                    <div class="jellyseerr-issues-body" id="jellyseerr-issues-body">
                        <div class="jellyseerr-issues-loading" id="jellyseerr-issues-loading">${labels.loading}</div>
                    </div>
                </div>
            </div>
        `;
  }
  function tvControlsHtml(season, episode) {
    return `
                        <div class="jellyseerr-form-group">
                            <label for="issue-season">${season}</label>
                            <select id="issue-season" class="jellyseerr-select"></select>
                        </div>
                        <div class="jellyseerr-form-group">
                            <label for="issue-episode">${episode}</label>
                            <select id="issue-episode" class="jellyseerr-select"></select>
                        </div>
                    `;
  }
  function detailButtonContent(icon, iconClass = "") {
    return `
            <div class="detailButton-content">
                <span class="material-icons detailButton-icon${iconClass}" aria-hidden="true">${icon}</span>
            </div>
        `;
  }
  var INDICATOR_CSS = `
                    .jellyseerr-report-issue-icon.has-open-issues .detailButton-icon { color: #f97316 !important; }
                    .jellyseerr-report-issue-icon { position: relative; }
                    .jellyseerr-issue-count-badge {
                        position: absolute; top: 2px; right: 2px;
                        background: #f97316; color: #fff;
                        font-size: 10px; font-weight: 700;
                        border-radius: 999px; min-width: 16px; height: 16px;
                        display: flex; align-items: center; justify-content: center;
                        padding: 0 3px; pointer-events: none; line-height: 1;
                        box-shadow: 0 1px 3px rgba(0,0,0,0.5); z-index: 10;
                    }
                `;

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

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // client/src/core/answer-first.ts
  var FAILURE_MS = 6e3;
  function createAnswerFirst(say, report, stillSaving = () => void 0) {
    const lines = /* @__PURE__ */ new Map();
    let told = 0;
    function attempt(step) {
      try {
        step();
      } catch (error) {
        report(error);
      }
    }
    const givesState = ({ press }) => press.state !== void 0;
    function both({ takeBack: later }, { takeBack: earlier }) {
      return () => {
        attempt(later);
        attempt(earlier);
      };
    }
    function forget3() {
      lines.clear();
      told = 0;
    }
    async function send(key, line) {
      while (lines.get(key) === line) {
        const [entry] = line;
        if (!entry) {
          lines.delete(key);
          return;
        }
        const { press } = entry, saved = press.own ? stillSaving(forget3) : void 0;
        try {
          const answer = await press.send();
          if (lines.get(key) !== line) return;
          line.shift();
          attempt(() => {
            press.done?.(answer);
          });
          saved?.();
        } catch (error) {
          if (lines.get(key) !== line) return;
          line.shift();
          const next = givesState(entry) && line.find(givesState);
          if (next) {
            next.takeBack = both(next, entry);
            saved?.();
            continue;
          }
          told = Date.now() + FAILURE_MS;
          attempt(entry.takeBack);
          attempt(() => {
            const text3 = press.failed(error);
            if (text3 !== "") saved?.(Object(error));
            if (text3) say(text3);
          });
          saved?.();
        }
      }
    }
    return {
      press(press) {
        const running2 = lines.get(press.key), line = running2 ?? [];
        const before = line.filter(givesState).pop();
        if (before && before.press.state === press.state) return;
        const entry = { press, takeBack() {
        } };
        line.push(entry);
        lines.set(press.key, line);
        try {
          entry.takeBack = press.show();
        } catch (error) {
          line.pop();
          if (!running2) lines.delete(press.key);
          throw error;
        }
        if (givesState(entry) && before && before !== line[0] && before === line[line.length - 2]) {
          line.splice(-2, 1);
          entry.takeBack = both(entry, before);
          const sent = line.slice(0, -1).filter(givesState).pop();
          if (sent && sent.press.state === press.state) {
            line.pop();
            sent.takeBack = both(entry, sent);
          }
        }
        if (!running2) void send(press.key, line);
      },
      unconfirmed: (key) => lines.get(key)?.filter(givesState).pop()?.press.state,
      busy: () => lines.size > 0 || Date.now() < told,
      forget: forget3
    };
  }
  function answerFirst(JE6) {
    const core = JE6.core ?? (JE6.core = {});
    if (core.answerFirst) return core.answerFirst;
    const { press, forget: forget3, ...rest } = createAnswerFirst(
      (text3) => {
        JE6.toast?.(escapeHtml(text3), FAILURE_MS, { failed: true });
      },
      (error) => {
        console.error("🪼 Jellyfin Enhanced: after a press:", error);
      },
      (callOff) => JE6.stillSaving?.(callOff)
    );
    JE6.session?.onUserChange?.("answer-first", forget3);
    return core.answerFirst = {
      ...rest,
      press(what) {
        JE6.session?.checkNow?.("answer-first");
        press(what);
      }
    };
  }

  // client/src/features/shared/seerr-failure.ts
  function property(value, key) {
    if (typeof value !== "object" || value === null) return void 0;
    const found = Reflect.get(value, key);
    return found;
  }
  var text2 = (value) => typeof value === "string" && value ? value : null;
  function errorStatus(error) {
    const status = property(error, "status");
    return typeof status === "number" ? status : null;
  }
  function errorBody(error) {
    const body = property(error, "responseJSON");
    const outcome = property(body, "requestOutcome");
    return {
      message: text2(property(body, "message")),
      code: text2(property(body, "code")),
      requestOutcome: outcome === "unknown" || outcome === "rejected" || outcome === "not_sent" ? outcome : null
    };
  }
  function mayHaveGoneThrough(error) {
    const { requestOutcome } = errorBody(error);
    if (requestOutcome !== null) return requestOutcome === "unknown";
    const status = errorStatus(error);
    return status === null || status >= 500;
  }
  var seerrHasChanged = (error) => errorBody(error).code === "seerr_changed";

  // client/src/core/ui/broken-pictures.ts
  function hide(event) {
    if (event.target instanceof HTMLImageElement && event.target.hasAttribute("data-je-hide-broken")) event.target.style.display = "none";
  }
  var hideBrokenPictures = (root) => {
    root.addEventListener("error", hide, true);
  };

  // client/src/features/shared/alt-gr.ts
  var isAltGr = (event) => event.getModifierState?.("AltGraph") === true;

  // client/src/features/seerr/details/issues/issue-thread.ts
  var JE = bridge();
  var t = translator(JE);
  var logPrefix = `${SEERR_LOG} Issue Reporter:`;
  var FAILURE_MS2 = 6e3;
  var userName = (user) => personName(user) || t("jellyseerr_issue_someone", "Someone");
  function avatarHtml(user) {
    const source = avatarSource(str(record(user)?.avatar));
    const image = source ? `<img class="je-request-avatar" data-avatar-src="${escapeHtml(source)}" alt="" style="display:none" data-je-hide-broken>` : "";
    return `<span class="jellyseerr-issue-avatar" aria-hidden="true">${escapeHtml(userName(user).charAt(0).toUpperCase())}${image}</span>`;
  }
  var UNITS = [["year", 31536e3], ["month", 2592e3], ["day", 86400], ["hour", 3600], ["minute", 60]];
  var relative = null;
  function timeAgo(value, now = Date.now()) {
    const seconds = (new Date(String(value ?? "")).getTime() - now) / 1e3;
    if (!Number.isFinite(seconds)) return "";
    const [unit, size] = UNITS.find(([, length]) => Math.abs(seconds) >= length) ?? ["second", 1];
    relative ?? (relative = new Intl.RelativeTimeFormat(dateLocale(), { numeric: "always" }));
    return relative.format(Math.round(seconds / size), unit);
  }
  function commentHtml(comment) {
    const [before = "", after = ""] = t("jellyseerr_issue_posted", "", { time: timeAgo(comment.createdAt), name: "%NAME%" }).split("%NAME%");
    return `
                    <div class="jellyseerr-issue-comment">
                        ${avatarHtml(comment.user)}
                        <div class="jellyseerr-issue-comment-main">
                            <div class="jellyseerr-issue-comment-body">${escapeHtml(str(comment.message) ?? "")}</div>
                            <div class="jellyseerr-issue-comment-meta" title="${escapeHtml(issueDate(comment.createdAt))}">${escapeHtml(before)}<strong>${escapeHtml(userName(comment.user))}</strong>${escapeHtml(after)}</div>
                        </div>
                    </div>`;
  }
  function statusButtonLabel(next, withComment) {
    return t(next === "resolved" ? withComment ? "jellyseerr_issue_close_comment" : "jellyseerr_issue_close" : withComment ? "jellyseerr_issue_reopen_comment" : "jellyseerr_issue_reopen");
  }
  function buttonHtml(style, icon, label2, action) {
    const data = action === "comment" ? "data-comment disabled" : `data-status="${action}"`;
    return `<button type="button" class="jellyseerr-modal-button jellyseerr-modal-button-${style}" ${data}><span class="material-icons" aria-hidden="true">${icon}</span><span class="jellyseerr-issue-button-label">${escapeHtml(label2)}</span></button>`;
  }
  function issueCardHtml(issue, canSetStatus) {
    const statusLabels = { 1: t("jellyseerr_issue_open", "Open"), 2: t("jellyseerr_issue_resolved", "Resolved") };
    const createdAt = issueDate(issue.createdAt);
    const [first, ...rest] = records(issue.comments);
    const comments2 = rest.map(commentHtml).join("");
    const message = escapeHtml(filled(issue.message) ?? filled(first?.message) ?? t("jellyseerr_issue_no_description"));
    const resolved = isResolved(issue.status);
    const statusText = statusLabels[String(issue.status)] || statusLabels[resolved ? 2 : 1] || "";
    const suffix = resolved ? "resolved" : "open";
    const id = escapeHtml(idText(issue.id));
    const summary = `<span class="jellyseerr-pill pill-number-${suffix}">#${id}</span><span class="jellyseerr-pill pill-status-${suffix}">${escapeHtml(statusText)}</span>${createdAt ? ` <span class="jellyseerr-issue-date">${escapeHtml(createdAt)}</span>` : ""}`;
    const statusButton = !canSetStatus ? "" : resolved ? buttonHtml("secondary", "refresh", statusButtonLabel("open", false), "open") : buttonHtml("danger", "check_circle_outline", statusButtonLabel("resolved", false), "resolved");
    const placeholder = escapeHtml(t("jellyseerr_issue_add_comment"));
    const reply = issue.canComment === true ? `
                        <div class="jellyseerr-issue-reply">
                            <textarea class="jellyseerr-issue-textarea" rows="3" placeholder="${placeholder}" aria-label="${placeholder} #${id}"></textarea>
                            ${statusButton}
                            ${buttonHtml("primary", "chat_bubble_outline", t("jellyseerr_issue_comment"), "comment")}
                        </div>` : "";
    return `
                                    <div class="jellyseerr-issue-card" data-issue-id="${id}" data-issue-key="${escapeHtml(issueKey(issue))}">
                                        <div class="jellyseerr-issue-summary">${summary}${avatarHtml(issue.createdBy)}<span class="jellyseerr-issue-reporter">${escapeHtml(userName(issue.createdBy))}</span></div>
                                        <div class="jellyseerr-issue-message">${message}</div>
                                        ${comments2 ? `<div class="jellyseerr-issue-comments">${comments2}</div>` : ""}
                                        ${reply}
                                    </div>
                                `;
  }
  var issueKey = (issue) => [idText(issue.id) ?? "", str(issue.seerrDatabase)].filter(Boolean).join("@");
  var numberIn = (id) => Number(id.split("@")[0]);
  var databaseIn = (id) => id.split("@")[1];
  var sending = /* @__PURE__ */ new Map();
  var comments = 0;
  var unsent = /* @__PURE__ */ new Map();
  var leftOver = /* @__PURE__ */ new Map();
  var unsure = /* @__PURE__ */ new Map();
  var confirmed = /* @__PURE__ */ new Map();
  var answered = /* @__PURE__ */ new Map();
  JE.session?.onUserChange?.("issue-thread", () => {
    sending.clear();
    unsent.clear();
    leftOver.clear();
    unsure.clear();
    confirmed.clear();
    answered.clear();
  });
  var answersTo = (id) => answered.get(id) ?? 0;
  var hasAnswered = (id) => {
    answered.set(numberIn(id), answersTo(numberIn(id)) + 1);
  };
  var lineOf = (id) => `seerr-issue:${id}`;
  var cardsOf = (id) => document.querySelectorAll(`.jellyseerr-issue-card[data-issue-key="${id}"]`);
  var keyOf = (card) => card.dataset.issueKey ?? "";
  function elementsOf(html) {
    const template = document.createElement("template");
    template.innerHTML = html;
    return [...template.content.children];
  }
  function syncReply(card) {
    const hasText = !!card.querySelector("textarea")?.value.trim();
    const comment = card.querySelector("[data-comment]");
    if (comment) {
      const keeps = !hasText && comment === document.activeElement;
      comment.disabled = !hasText && !keeps;
      if (keeps) comment.setAttribute("aria-disabled", "true");
      else comment.removeAttribute("aria-disabled");
    }
    const statusButton = card.querySelector("[data-status]");
    const label2 = statusButton?.querySelector(".jellyseerr-issue-button-label");
    if (label2) label2.textContent = statusButtonLabel(statusButton?.dataset.status, hasText);
  }
  function showStatus(card, status) {
    const resolved = status === "resolved", former = resolved ? "open" : "resolved";
    for (const pill of card.querySelectorAll(`.pill-number-${former}, .pill-status-${former}`)) {
      const isStatus = pill.classList.contains(`pill-status-${former}`);
      pill.className = `jellyseerr-pill pill-${isStatus ? "status" : "number"}-${status}`;
      if (isStatus) pill.textContent = resolved ? t("jellyseerr_issue_resolved", "Resolved") : t("jellyseerr_issue_open", "Open");
    }
    const button = card.querySelector("[data-status]");
    if (!button) return;
    button.dataset.status = former;
    button.classList.toggle("jellyseerr-modal-button-secondary", resolved);
    button.classList.toggle("jellyseerr-modal-button-danger", !resolved);
    const icon = button.querySelector(".material-icons");
    if (icon) icon.textContent = resolved ? "refresh" : "check_circle_outline";
    syncReply(card);
  }
  var saysOf = (comment) => ["-body", "-meta strong"].map((part) => comment?.querySelector(`.jellyseerr-issue-comment${part}`)?.textContent ?? "").join("\n");
  function showComments(card, issue) {
    let thread = card.querySelector(".jellyseerr-issue-comments");
    const own = thread ? [...thread.querySelectorAll("[data-sending]")] : [];
    const waiting = (sending.get(keyOf(card)) ?? []).flatMap(({ key, text: text3 }) => {
      const drawn = elementsOf(commentHtml(text3));
      for (const comment of drawn) comment.setAttribute("data-sending", key);
      return drawn;
    });
    if (!thread && (waiting.length || issue)) {
      thread = document.createElement("div");
      thread.className = "jellyseerr-issue-comments";
      card.insertBefore(thread, card.querySelector(".jellyseerr-issue-reply"));
    }
    if (issue) {
      const there = thread ? [...thread.children].filter((comment) => !own.includes(comment)) : [];
      elementsOf(records(issue.comments).slice(1).map(commentHtml).join("")).forEach((comment, index) => {
        const former = there[index];
        if (former && !former.hasAttribute("data-sent") && saysOf(former) === saysOf(comment)) return;
        if (former) former.replaceWith(comment);
        else thread?.insertBefore(comment, own[0] ?? null);
      });
      for (const gone of there.slice(Math.max(0, records(issue.comments).length - 1))) gone.remove();
    }
    for (const former of own) former.remove();
    thread?.append(...waiting);
    if (!thread?.childElementCount) thread?.remove();
    JE.helpers?.hydrateAvatarImages?.(card);
  }
  function giveBack(card, text3) {
    const input = card.querySelector("textarea");
    if (!input) return;
    input.value = input.value.trim() ? `${text3}

${input.value}` : text3;
    syncReply(card);
  }
  function without(text3, message) {
    const at = `

${text3}

`.indexOf(`

${message}

`);
    return at < 0 ? text3 : [text3.slice(0, Math.max(0, at - 2)), text3.slice(at + message.length + 2)].filter(Boolean).join("\n\n");
  }
  function clearTaken(id, issue) {
    const has = records(issue.comments).slice(1), all = unsure.get(id) ?? [];
    const taken = all.filter(({ message, before }) => has.filter((comment) => comment.message === message).length > before);
    if (!taken.length) return;
    if (taken.length < all.length) unsure.set(id, all.filter((comment) => !taken.includes(comment)));
    else unsure.delete(id);
    const rest = (text3) => taken.reduce((left, { message }) => without(left, message), text3);
    const kept = rest(unsent.get(id) ?? "");
    if (kept) unsent.set(id, kept);
    else unsent.delete(id);
    for (const card of cardsOf(id)) {
      const input = card.querySelector("textarea");
      if (input) input.value = rest(input.value);
      syncReply(card);
    }
  }
  function issueCard(issue, canSetStatus) {
    const card = elementsOf(issueCardHtml(issue, canSetStatus))[0], id = keyOf(card);
    clearTaken(id, issue);
    const status = answerFirst(JE).unconfirmed(lineOf(id)), text3 = unsent.get(id);
    if (status === "open" || status === "resolved") showStatus(card, status);
    if (sending.has(id)) showComments(card);
    if (text3) giveBack(card, text3);
    return card;
  }
  var withText = (issues) => issues.filter((issue) => unsent.has(issueKey(issue)));
  function leaveOver(title, issues) {
    leftOver.set(title, withText(issues));
  }
  function takeLeftOver(title) {
    const issues = withText(leftOver.get(title) ?? []);
    leftOver.delete(title);
    return issues;
  }
  async function readAgain(id, sameAccount) {
    if (!cardsOf(id).length) return;
    const number = numberIn(id), answers2 = answersTo(number), issue = record(await JE.jellyseerrAPI?.fetchIssueById(number));
    if (!sameAccount()) return;
    if (answers2 !== answersTo(number)) return readAgain(id, sameAccount);
    const mine = databaseIn(id), its = str(issue?.seerrDatabase);
    if (!issue || mine && its && mine !== its) return;
    const settled = answerFirst(JE).unconfirmed(lineOf(id)) === void 0;
    for (const card of cardsOf(id)) {
      if (settled) showStatus(card, isResolved(issue.status) ? "resolved" : "open");
      showComments(card, issue);
    }
    clearTaken(id, issue);
  }
  function catchUp(id, answers2, sameAccount) {
    if (answers2 !== answersTo(numberIn(id))) void readAgain(id, sameAccount);
  }
  function countStatus(id, count, now) {
    const isOpen = (status) => status === "open" ? 1 : 0;
    const before = confirmed.get(id), wanted = answerFirst(JE).unconfirmed(lineOf(id)), has = now ?? before;
    if (wanted === void 0) confirmed.delete(id);
    else if (now) confirmed.set(id, now);
    count(`issue:${id}`, wanted === void 0 ? 0 : isOpen(wanted) - isOpen(has), now && isOpen(now) - isOpen(before));
  }
  function notChanged(id, { sameAccount, renew }, error) {
    if (!sameAccount()) return null;
    console.error(`${logPrefix} Failed to update issue ${numberIn(id)}:`, error);
    const unknown = mayHaveGoneThrough(error), changed = seerrHasChanged(error);
    JE.toast?.(t(changed ? "seerr_changed" : unknown ? "requests_action_outcome_unknown" : "jellyseerr_issue_update_error"), FAILURE_MS2, { failed: true });
    if (changed) renew();
    if (unknown) void readAgain(id, sameAccount);
    return null;
  }
  function sendComment(id, message, last, thread) {
    const { sameAccount, me } = thread;
    const outcome = { refused: false }, api = JE.jellyseerrAPI;
    const before = [...cardsOf(id)[0]?.querySelectorAll(".jellyseerr-issue-comment-body") ?? []].filter((body) => body.textContent === message).length;
    const comment = { key: String(++comments), text: { message, createdAt: new Date(Date.now() - 1e3).toISOString(), user: { displayName: me() } } };
    const over = () => {
      const left = (sending.get(id) ?? []).filter((other) => other !== comment);
      if (left.length) sending.set(id, left);
      else sending.delete(id);
    };
    answerFirst(JE).press({
      key: lineOf(id),
      show() {
        unsent.delete(id);
        unsure.delete(id);
        sending.set(id, [...sending.get(id) ?? [], comment]);
        for (const card of cardsOf(id)) showComments(card);
        return () => {
          over();
          unsent.set(id, [message, unsent.get(id)].filter(Boolean).join("\n\n"));
          for (const card of cardsOf(id)) {
            showComments(card);
            giveBack(card, message);
          }
        };
      },
      send: () => api ? api.replyToIssue(numberIn(id), message, databaseIn(id)) : Promise.reject(new Error("Seerr is not available")),
      done() {
        hasAnswered(id);
        over();
        for (const card of cardsOf(id)) {
          const drawn = card.querySelector(`[data-sending="${comment.key}"]`);
          drawn?.removeAttribute("data-sending");
          drawn?.setAttribute("data-sent", "");
        }
        if (last && sameAccount()) void readAgain(id, sameAccount);
      },
      failed(error) {
        hasAnswered(id);
        outcome.refused = true;
        if (mayHaveGoneThrough(error)) unsure.set(id, [...unsure.get(id) ?? [], { message, before }]);
        return notChanged(id, thread, error);
      }
    });
    return outcome;
  }
  var isTv = () => JE.core?.ui?.isTvLayout?.() === true;
  var typesOnScreen = () => isTv() || window.matchMedia?.("(pointer: coarse)").matches === true;
  function changeIssue(button, thread) {
    const card = button.closest(".jellyseerr-issue-card");
    const input = card?.querySelector("textarea");
    const api = JE.jellyseerrAPI;
    const { sameAccount, countOpen } = thread;
    if (!card || !input || !api || !sameAccount()) return;
    const wanted = button.dataset.status;
    const status = wanted === "open" || wanted === "resolved" ? wanted : null;
    const message = input.value.trim();
    if (!status && !message) return;
    const id = keyOf(card);
    let comment = null;
    if (message) {
      if (!status) (typesOnScreen() ? button : input).focus();
      input.value = "";
      syncReply(card);
      comment = sendComment(id, message, !status, thread);
    }
    if (!status) return;
    answerFirst(JE).press({
      key: lineOf(id),
      state: status,
      show() {
        const former = status === "open" ? "resolved" : "open";
        for (const each of cardsOf(id)) showStatus(each, status);
        if (!confirmed.has(id)) confirmed.set(id, former);
        countStatus(id, countOpen);
        return () => {
          for (const each of cardsOf(id)) showStatus(each, former);
        };
      },
      send: () => comment?.refused || !sameAccount() ? Promise.reject(new Error("Not sent")) : api.setIssueStatus(numberIn(id), status, databaseIn(id)),
      done() {
        hasAnswered(id);
        countStatus(id, countOpen, status);
        if (comment && sameAccount()) void readAgain(id, sameAccount);
      },
      failed(error) {
        hasAnswered(id);
        countStatus(id, countOpen, confirmed.get(id));
        if (comment?.refused) return null;
        if (comment && sameAccount() && !mayHaveGoneThrough(error)) void readAgain(id, sameAccount);
        return notChanged(id, thread, error);
      }
    });
  }
  function wireIssueThread(body, sameAccount, countOpen, renew) {
    hideBrokenPictures(body);
    let name = "";
    apiClient().getCurrentUser?.().then((user) => {
      name = str(record(user)?.Name) ?? "";
    }).catch(() => {
    });
    const thread = { sameAccount, countOpen, renew, me: () => name };
    const replyButton = (event) => event.target instanceof Element ? event.target.closest(".jellyseerr-issue-reply button") : null;
    body.addEventListener("input", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const card = target?.closest(".jellyseerr-issue-reply") ? target.closest(".jellyseerr-issue-card") : null;
      if (!card) return;
      unsent.delete(keyOf(card));
      syncReply(card);
    });
    body.addEventListener("click", (event) => {
      const button = replyButton(event);
      if (button && event.detail < 2) changeIssue(button, thread);
    });
    (body.closest('[role="dialog"]') ?? body).setAttribute("data-je-own-keys", "");
    body.addEventListener("keydown", (event) => {
      const keyEvent = event;
      const { repeat, key, ctrlKey, altKey, metaKey } = keyEvent;
      const button = replyButton(event);
      if (repeat && (key === "Enter" || key === " ") && button) event.preventDefault();
      const typed = key.length === 1 && key !== " " && !metaKey && (isAltGr(keyEvent) || !ctrlKey && !altKey) && !(isTv() && /\d/.test(key));
      if (typed && button?.matches("[data-comment]")) button.closest(".jellyseerr-issue-card")?.querySelector("textarea")?.focus();
    });
  }

  // client/src/features/seerr/details/issues/issue-list.ts
  var JE2 = bridge();
  var t2 = translator(JE2);
  var logPrefix2 = `${SEERR_LOG} Issue Reporter:`;
  var ISSUES_PER_READ = 50;
  var ISSUE_READS = 5;
  async function maySeeIssues() {
    const status = record(await JE2.jellyseerrAPI?.checkUserStatus());
    return status?.userFound !== false && status?.canViewIssues !== false;
  }
  async function findIssues(tmdbId, mediaType, open, found) {
    const read = async (page) => record(await JE2.jellyseerrAPI?.fetchIssuesForMedia(tmdbId, mediaType, { take: ISSUES_PER_READ, ...page ? { skip: page * ISSUES_PER_READ } : {}, filter: "all" }));
    let last = await read(0), checked = 1;
    found(records(last?.results));
    while (last?.hasMore === true && checked < ISSUE_READS && open()) {
      const pages = Math.min(ISSUE_READS, num(record(last.pageInfo)?.pages) ?? checked + 1);
      const replies = Array.from({ length: Math.max(1, pages - checked) }, (_, index) => read(checked + index));
      for (const reply of replies) reply.catch(() => {
      });
      for (const reply of replies) {
        try {
          last = await reply;
        } catch (error) {
          if (open()) console.error(`${logPrefix2} Failed to load existing issues:`, error);
          return checked * ISSUES_PER_READ;
        }
        checked++;
        found(records(last?.results));
      }
    }
    return last?.hasMore === true ? checked * ISSUES_PER_READ : 0;
  }
  function fill(parent, wanted, there, keyOf2, make, end) {
    let next = end;
    for (const item of [...wanted].reverse()) {
      const element = there.get(keyOf2(item)) ?? parent.insertBefore(make(item), next);
      there.set(keyOf2(item), element);
      next = element;
    }
  }
  function sectionOf(type) {
    const labels = {
      1: t2("jellyseerr_report_issue_type_video", "Video"),
      2: t2("jellyseerr_report_issue_type_audio", "Audio"),
      3: t2("jellyseerr_report_issue_type_subtitles", "Subtitles"),
      4: t2("jellyseerr_report_issue_type_other", "Other")
    };
    const section = document.createElement("div"), title = document.createElement("div");
    section.className = "jellyseerr-issue-section";
    title.className = "jellyseerr-issue-section-title";
    title.textContent = labels[type] ?? labels[4] ?? "";
    section.append(title);
    return section;
  }
  var maySetStatus = () => !!JE2.helpers?.isAdmin?.();
  var showLeftOver = () => {
  };
  async function loadExistingIssues(modal, tmdbId, mediaType, open, sameAccount, countOpen, seen) {
    const body = modal.querySelector("#jellyseerr-issues-body"), loading = body?.querySelector("#jellyseerr-issues-loading");
    if (!body || !loading) return;
    let turn = 0;
    const title = `${mediaType}:${tmdbId}`, shown = /* @__PURE__ */ new Map();
    const read = (last) => {
      const mine = ++turn;
      return listIssues(body, last, tmdbId, mediaType, () => open() && mine === turn, sameAccount, (issue) => {
        shown.set(issueKey(issue), issue);
        seen(issue);
      });
    };
    wireIssueThread(body, sameAccount, countOpen, () => {
      if (!open()) {
        leaveOver(title, [...shown.values()]);
        return showLeftOver();
      }
      const held = body.contains(document.activeElement);
      for (const card of body.querySelectorAll(".jellyseerr-issue-card")) {
        if (card.querySelector("textarea")?.value.trim()) continue;
        card.remove();
        shown.delete(card.dataset.issueKey ?? "");
      }
      for (const part of [...body.children]) if (!part.querySelector(".jellyseerr-issue-card")) part.remove();
      if (held && !body.contains(document.activeElement)) {
        body.tabIndex = -1;
        body.focus({ preventScroll: true });
      }
      const last = document.createElement("div");
      last.className = "jellyseerr-issues-loading";
      last.textContent = t2("jellyseerr_loading_issues");
      body.append(last);
      void read(last);
    });
    await read(loading);
    if (!open()) return;
    showLeftOver = () => {
      if (open()) {
        for (const issue of takeLeftOver(title)) if (!body.querySelector(`[data-issue-key="${issueKey(issue)}"]`)) {
          shown.set(issueKey(issue), issue);
          const section = sectionOf(String(issue.issueType));
          section.append(issueCard(issue, maySetStatus()));
          body.prepend(section);
          JE2.helpers?.hydrateAvatarImages?.(section);
        }
      }
    };
    showLeftOver();
  }
  async function listIssues(body, last, tmdbId, mediaType, open, sameAccount, seen) {
    const say = (className, message) => {
      last.removeAttribute("id");
      last.className = className;
      last.textContent = message;
    };
    const canSetStatus = maySetStatus();
    const issues = [];
    let listed = [];
    const sections = /* @__PURE__ */ new Map(), cards = /* @__PURE__ */ new Map();
    const draw = () => {
      const groups = groupIssues(issues);
      fill(body, groups, sections, (group) => group.key, (group) => sectionOf(group.key), last);
      for (const group of groups) {
        const section = sections.get(group.key);
        if (section) fill(section, group.issues, cards, (issue) => issue, (issue) => issueCard(issue, canSetStatus), null);
      }
      JE2.helpers?.hydrateAvatarImages?.(body);
    };
    let drawn = Promise.resolve();
    const found = (page) => {
      if (!open()) return;
      const fresh = page.filter(({ id }) => !idText(id) || !listed.some((other) => idText(other.id) === idText(id)));
      if (!fresh.length) return;
      listed = [...listed, ...fresh];
      const full = Promise.all(fresh.map(async (issue) => {
        const id = Number(issue.id), answers2 = answersTo(id);
        try {
          return { answers: answers2, issue, whole: record(await JE2.jellyseerrAPI?.fetchIssueById(issue.id)) };
        } catch {
          return { answers: answers2, issue, whole: null };
        }
      }));
      drawn = drawn.then(async () => {
        const read = await full;
        for (const { issue, whole } of read) issues.push(whole ?? issue);
        if (!open()) return;
        draw();
        for (const { answers: answers2, issue, whole } of read) {
          if (whole) seen(whole);
          catchUp(issueKey(whole ?? issue), answers2, sameAccount);
        }
      });
    };
    try {
      if (!await maySeeIssues()) {
        if (open()) say("jellyseerr-issues-empty", t2("jellyseerr_err_no_issue_view_permission"));
        return;
      }
      const unchecked = await findIssues(tmdbId, mediaType, open, found);
      await drawn;
      if (!open()) return;
      if (unchecked) say("jellyseerr-issues-unchecked", t2("jellyseerr_issues_not_all_checked", "", { count: unchecked }));
      else if (issues.length) last.remove();
      else say("jellyseerr-issues-empty", t2("jellyseerr_no_issues_yet"));
    } catch (error) {
      console.error(`${logPrefix2} Failed to load existing issues:`, error);
      if (open()) say("jellyseerr-issues-empty", t2("jellyseerr_load_issues_error"));
    }
  }

  // client/src/features/seerr/details/issues/open-issues.ts
  var JE3 = bridge();
  var t3 = translator(JE3);
  var INDICATOR_STYLE = "je-issue-indicator-style";
  var said = /* @__PURE__ */ new WeakMap();
  var onTheWay = /* @__PURE__ */ new Map();
  var answers = 0;
  JE3.session?.onUserChange?.("open-issues", () => {
    onTheWay.clear();
    answers++;
  });
  var titleKey = (tmdbId, mediaType) => `${mediaType}:${tmdbId}`;
  var buttonsOf = (title) => [...document.querySelectorAll(".jellyseerr-report-issue-icon")].filter((button) => button.dataset.issuesOf === title);
  async function readOpenIssues(tmdbId, mediaType) {
    if (!JE3.pluginConfig?.JellyseerrShowIssueIndicator) return null;
    const sameAccount = identityLease(JE3), before = answers;
    try {
      if (!await maySeeIssues()) return null;
      const reply = record(await JE3.jellyseerrAPI?.fetchIssuesForMedia(tmdbId, mediaType, { take: ISSUES_PER_READ, filter: "open" }));
      if (!reply || !sameAccount()) return null;
      if (before !== answers) return await readOpenIssues(tmdbId, mediaType);
      return { count: list(reply.results).length, more: reply.hasMore === true };
    } catch (error) {
      console.debug(`${SEERR_LOG} Issue Reporter: Could not read the open issues:`, error);
      return null;
    }
  }
  function markOpenIssues(button, read) {
    if (read) said.set(button, read);
    const known = said.get(button);
    if (!known || !JE3.pluginConfig?.JellyseerrShowIssueIndicator) return;
    let count = known.count;
    for (const change of onTheWay.get(button.dataset.issuesOf ?? "")?.values() ?? []) count += change;
    button.querySelector(".jellyseerr-issue-count-badge")?.remove();
    button.classList.toggle("has-open-issues", count > 0);
    let tooltip = t3("jellyseerr_report_issue_button");
    if (count > 0) {
      if (!document.getElementById(INDICATOR_STYLE)) {
        const style = document.createElement("style");
        style.id = INDICATOR_STYLE;
        style.textContent = INDICATOR_CSS;
        document.head.appendChild(style);
      }
      const badge = document.createElement("span"), number = `${count}${known.more ? "+" : ""}`;
      badge.className = "jellyseerr-issue-count-badge";
      badge.textContent = count > 9 ? "9+" : number;
      button.appendChild(badge);
      tooltip = `${number} ${t3("jellyseerr_issue_open", "Open")} ${t3("jellyseerr_existing_issues", "Issues")} - ${t3("jellyseerr_report_issue_button", "Report issue")}`;
    }
    button.title = tooltip;
    button.setAttribute("aria-label", tooltip);
  }
  function openIssueCount(tmdbId, mediaType) {
    const title = titleKey(tmdbId, mediaType);
    return (change, waiting, made) => {
      const changes = onTheWay.get(title) ?? /* @__PURE__ */ new Map();
      if (waiting) changes.set(change, waiting);
      else changes.delete(change);
      if (changes.size) onTheWay.set(title, changes);
      else onTheWay.delete(title);
      const buttons = buttonsOf(title);
      for (const button of buttons) {
        const known = said.get(button);
        markOpenIssues(button, known && made ? { ...known, count: known.count + made } : null);
      }
      if (made === void 0) return;
      answers++;
      if (buttons.length) void readOpenIssues(tmdbId, mediaType).then((issues) => {
        for (const button of buttonsOf(title)) markOpenIssues(button, issues);
      });
    };
  }

  // client/src/features/seerr/details/issues/report-form.ts
  var JE4 = bridge();
  var t4 = translator(JE4);
  var logPrefix3 = `${SEERR_LOG} Issue Reporter:`;
  var lists = /* @__PURE__ */ new Map();
  var forget = () => {
    lists = /* @__PURE__ */ new Map();
  };
  JE4.session?.onUserChange?.("issue-reporter-lists", forget);
  JE4.core?.lifecycle?.register("issue-reporter-lists").addListener(window, "je:spoiler-state-changed", forget);
  JE4.live?.feature({ name: "issue-reporter-lists", first: true, answers: true, apply: forget });
  function namesFromNow() {
    const then = lists;
    return () => then === lists;
  }
  async function readList(parentId, type, fields, parse, open, show) {
    const key = `${type}:${parentId}`, before = lists.get(key), current = namesFromNow();
    if (before) show(before);
    const client = apiClient();
    const items = parse(await client.ajax({
      type: "GET",
      dataType: "json",
      url: client.getUrl("/Items", { ParentId: parentId, IncludeItemTypes: type, SortBy: "IndexNumber", SortOrder: "Ascending", Fields: fields, userId: client.getCurrentUserId() ?? "" })
    }));
    if (!open()) return;
    if (!current()) return readList(parentId, type, fields, parse, open, show);
    lists.set(key, items);
    if (JSON.stringify(items) !== JSON.stringify(before)) show(items);
  }
  function setOptions(select, options, value = 0) {
    select.replaceChildren(...options.map((option) => {
      const element = document.createElement("option");
      element.value = String(option.value);
      element.textContent = option.label;
      return element;
    }));
    if (options.some((option) => option.value === value)) select.value = String(value);
  }
  function selectedNumber(modal, selector) {
    return parseInt(modal.querySelector(selector)?.value ?? "", 10) || 0;
  }
  function buildTvControls(modal, item, open, wanted) {
    const placeholder = modal.querySelector("#jellyseerr-tv-controls-placeholder");
    if (!placeholder) return;
    placeholder.innerHTML = tvControlsHtml(escapeHtml(t4("jellyseerr_report_issue_season")), escapeHtml(t4("jellyseerr_report_issue_episode")));
    const seasonSelect = modal.querySelector("#issue-season");
    const episodeSelect = modal.querySelector("#issue-episode");
    if (!seasonSelect || !episodeSelect) return;
    const allSeasons = { value: 0, label: t4("jellyseerr_select_all_seasons", "All seasons") };
    const allEpisodes = { value: 0, label: t4("jellyseerr_select_all_episodes", "All episodes") };
    const seasonOption = (season) => ({ value: season, label: `${t4("jellyseerr_report_issue_season", "Season")} ${season}` });
    const episodeOption = ({ episodeNumber, title }) => ({ value: episodeNumber, label: `${t4("jellyseerr_report_issue_episode", "Episode")} ${episodeNumber}${title ? ` — ${title}` : ""}` });
    setOptions(seasonSelect, [allSeasons]);
    setOptions(episodeSelect, [allEpisodes]);
    seasonSelect.disabled = true;
    episodeSelect.disabled = true;
    const position = currentPosition(item);
    if (item?.Type === "Episode" && position.season && position.episode) {
      setOptions(seasonSelect, [seasonOption(position.season)]);
      setOptions(episodeSelect, [episodeOption({ episodeNumber: position.episode, title: filled(item.Name) ?? "" })]);
      return;
    }
    let seasons = [];
    const showEpisodes = (episode = 0) => {
      const chosen = seasonSelect.value, season = seasons.find((entry) => String(entry.seasonNumber) === chosen);
      const still = () => open() && seasonSelect.value === chosen;
      setOptions(episodeSelect, [allEpisodes]);
      episodeSelect.disabled = !season || !!season.id;
      if (!season?.id) return;
      readList(season.id, "Episode", "IndexNumber,Name", reportEpisodes, still, (episodes) => {
        setOptions(episodeSelect, [allEpisodes, ...episodes.map(episodeOption)], Number(episodeSelect.value) || episode);
        episodeSelect.disabled = false;
      }).catch((error) => {
        console.debug(`${logPrefix3} Failed to fetch episodes for season ${chosen}:`, error);
        if (still()) episodeSelect.disabled = false;
      });
    };
    seasonSelect.addEventListener("change", () => {
      showEpisodes();
    });
    if (item?.Type === "Season" && position.season) {
      seasons = [{ seasonNumber: position.season, id: filled(item.Id) }];
      setOptions(seasonSelect, [seasonOption(position.season)]);
      showEpisodes(wanted?.episode);
      return;
    }
    const showSeasons = (found) => {
      if (!found.length) return;
      seasons = found;
      const before = seasonSelect.value;
      setOptions(
        seasonSelect,
        [...seasons.length > 1 ? [allSeasons] : [], ...seasons.map((season) => seasonOption(season.seasonNumber))],
        Number(before) || position.season || wanted?.season
      );
      seasonSelect.disabled = false;
      if (seasonSelect.value !== before) showEpisodes(wanted?.episode);
    };
    const seriesId = item?.Type === "Series" ? filled(item.Id) : item && isSeasonOrEpisode(item) ? seriesIdOf(item) : null;
    if (!seriesId) {
      showSeasons(inferredSeasons(item));
      return;
    }
    readList(seriesId, "Season", "IndexNumber,SeasonNumber", reportSeasons, open, (found) => {
      showSeasons(found.length ? found : inferredSeasons(item));
    }).catch((error) => {
      console.debug(`${logPrefix3} Error fetching seasons from Jellyfin:`, error);
      if (open() && !seasons.length) showSeasons(inferredSeasons(item));
    });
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
  function onDetailsDrawn(helpers, place, enabled2 = () => true, ended = () => {
  }) {
    let unregister;
    const stop = () => unregister?.();
    const shown = async (opening = true) => {
      if (!enabled2()) {
        stop();
        ended();
        return;
      }
      const page = visibleDetailPage();
      if (!page) return;
      await whenDrawn(page);
      if (visibleDetailPage() === page) place(page, opening);
    };
    let late = bridge2().initialized === true;
    unregister = helpers.onViewPage(() => {
      void shown(!late);
    }, { pages: null, fetchItem: false, immediate: true });
    late = false;
    return stop;
  }
  function unpressable(part) {
    for (const stop of [part, ...part.querySelectorAll("a, button, input, select, .focusable")]) {
      stop.removeAttribute("href");
      stop.classList.remove("focusable");
      stop.tabIndex = -1;
    }
    return part;
  }
  function asRoom(part) {
    part.style.visibility = "hidden";
    return unpressable(part);
  }

  // client/src/features/shared/dom.ts
  function createCustomElement(tag, is) {
    const create = document.createElement;
    const element = create.call(document, tag, is);
    if (element.getAttribute("is") !== is) element.setAttribute("is", is);
    return element;
  }

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE6, feature) {
    let started = false;
    return JE6.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/src/features/seerr/details/issues/issue-reporter-entry.ts
  var JE5 = bridge();
  var logPrefix4 = `${SEERR_LOG} Issue Reporter:`;
  var t5 = translator(JE5);
  var label = (key, fallback = "") => escapeHtml(t5(key, fallback));
  var toast = (message, duration, failed = false) => JE5.toast?.(message, duration, { failed });
  var FAILURE_MS3 = 6e3;
  var BUTTON_CONTAINERS = [".detailButtons", ".itemActionsBottom", '[class*="ActionButtons"]', ".mainDetailButtons", ".detailButtonsContainer", '[class*="primaryActions"]', ".topBarSecondaryMenus + *"];
  var BUTTONS = ".jellyseerr-report-issue-icon, .jellyseerr-report-unavailable-icon";
  var UNAVAILABLE_REASONS = {
    "no-tmdb": "jellyseerr_report_unavailable_toast",
    "no-jellyseerr": "jellyseerr_not_available",
    "no-both": "jellyseerr_not_available",
    "no-permissions": "jellyseerr_err_no_issue_permission"
  };
  var STATUS_RETRY_MS = 6e4;
  var asked = null;
  function seerrActive(prefetched) {
    if (!asked || Date.now() - asked.at >= STATUS_RETRY_MS) {
      const client = apiClient();
      const reply = Promise.resolve(prefetched || client.ajax({ type: "GET", url: client.getUrl("/JellyfinEnhanced/jellyseerr/status"), dataType: "json" }));
      const mine = { at: Date.now(), active: reply.then((status) => record(status)?.active === true) };
      asked = mine;
      mine.active.catch(() => {
        if (asked === mine) asked = null;
      });
    }
    return asked.active;
  }
  var openReports = /* @__PURE__ */ new Set();
  JE5.session?.onUserChange?.("issue-reporter", () => {
    asked = null;
    refused.clear();
    for (const close of [...openReports]) close();
    document.querySelectorAll(BUTTONS).forEach((button) => {
      button.remove();
    });
  });
  function issueTypes() {
    const icon = (name) => {
      const key = JE5.IconName?.[name];
      return key ? JE5.icon?.(key) ?? "" : "";
    };
    return [
      { value: "1", label: label("jellyseerr_report_issue_type_video"), icon: icon("VIDEO") },
      { value: "2", label: label("jellyseerr_report_issue_type_audio"), icon: icon("AUDIO") },
      { value: "3", label: label("jellyseerr_report_issue_type_subtitles"), icon: icon("SUBTITLES") },
      { value: "4", label: label("jellyseerr_report_issue_type_other"), icon: icon("QUESTION") }
    ];
  }
  function fetchItem(id, userId) {
    return JE5.helpers?.getItemCached ? JE5.helpers.getItemCached(id, { userId }) : apiClient().getItem(userId, id);
  }
  async function getTmdbSourceItem(item) {
    if (!item || !isSeasonOrEpisode(item)) return item;
    const seriesId = seriesIdOf(item);
    const userId = apiClient().getCurrentUserId();
    if (!seriesId || !userId) return null;
    try {
      return record(await fetchItem(seriesId, userId));
    } catch (error) {
      console.debug(`${logPrefix4} Could not load series ${seriesId} for ${str(item.Name)}:`, error);
      return null;
    }
  }
  function tmdbOf(item) {
    return idText(record(item?.ProviderIds)?.Tmdb);
  }
  async function checkReportingAvailability(item) {
    try {
      const active = await seerrActive();
      const hasTmdb = !!tmdbOf(await getTmdbSourceItem(record(item)));
      if (!hasTmdb) return active ? "no-tmdb" : "no-both";
      return active ? "available" : "no-jellyseerr";
    } catch (error) {
      console.debug(`${logPrefix4} Error checking reporting availability:`, error);
      return "available";
    }
  }
  var refused = /* @__PURE__ */ new Map();
  function keep(place, written) {
    refused.set(place, [...refused.get(place) ?? [], written]);
  }
  function forget2(place, written) {
    const left = (refused.get(place) ?? []).filter((other) => other !== written);
    if (left.length) refused.set(place, left);
    else refused.delete(place);
  }
  var isReport = (issue, { issueType, message, season, episode }) => !isResolved(issue.status) && String(issue.issueType) === issueType && (filled(issue.message) ?? str(records(issue.comments)[0]?.message) ?? "").trim() === message.trim() && (num(issue.problemSeason) ?? 0) === season && (num(issue.problemEpisode) ?? 0) === episode;
  function reportFailed(error) {
    const failure = record(error);
    const status = failure?.status;
    const text3 = (filled(failure?.message) ?? String(error ?? "")).toLowerCase();
    const sure = failure?.name === "SeerrRequestNotSent" || !mayHaveGoneThrough(error);
    if (!sure) toast(t5("requests_action_outcome_unknown"), FAILURE_MS3, true);
    else if (seerrHasChanged(error)) toast(t5("seerr_changed"), FAILURE_MS3, true);
    else if (status === 403) toast(t5("jellyseerr_err_no_issue_permission"), FAILURE_MS3, true);
    else if (text3.includes("jellyseerr") || text3.includes("unavailable") || status === 503 || status === 0) toast(t5("jellyseerr_not_available", "Seerr is not available"), FAILURE_MS3, true);
    else toast(t5("jellyseerr_report_issue_error"), FAILURE_MS3, true);
    return sure;
  }
  function showReportModal(tmdbId, itemName, mediaType, backdropUrl = null, rawItem = null) {
    const modalApi = JE5.jellyseerrModal;
    const api = JE5.jellyseerrAPI;
    if (!modalApi || !api) return;
    const item = record(rawItem), place = `${titleKey(tmdbId, mediaType)}:${idText(item?.Id) ?? ""}`;
    const before = refused.get(place)?.[0] ?? null;
    const sameAccount = identityLease(JE5);
    let closed = false;
    const open = () => !closed && sameAccount();
    const leave = () => {
      closed = true;
      openReports.delete(leave);
      handle.close?.();
    };
    const handle = modalApi.create({
      title: t5("jellyseerr_report_issue_title"),
      subtitle: itemName,
      bodyHtml: reportFormHtml(issueTypes(), {
        type: label("jellyseerr_report_issue_type_label"),
        message: label("jellyseerr_report_issue_message"),
        placeholder: label("jellyseerr_report_issue_message_placeholder"),
        existing: label("jellyseerr_existing_issues"),
        loading: label("jellyseerr_loading_issues")
      }),
      backdropUrl,
      buttonText: t5("jellyseerr_report_issue_submit"),
      onClose() {
        closed = true;
        openReports.delete(leave);
      },
      onSave(modal2, _button, closeModal) {
        if (!open()) return;
        const issueType = modal2.querySelector('input[name="issue-type"]:checked')?.value;
        if (!issueType) {
          toast(t5("jellyseerr_report_issue_type_required", "Choose an issue type"), 3e3);
          return;
        }
        const message2 = modal2.querySelector("#issue-message")?.value ?? "";
        const written = { issueType, message: message2, season: selectedNumber(modal2, "#issue-season"), episode: selectedNumber(modal2, "#issue-episode") };
        closeModal();
        if (before) forget2(place, before);
        sendReport(tmdbId, itemName, mediaType, written, place, sameAccount);
      }
    });
    openReports.add(leave);
    handle.show();
    const modal = handle.modalElement, message = modal.querySelector("#issue-message");
    const type = before && modal.querySelector(`input[name="issue-type"][value="${before.issueType}"]`);
    if (type) type.checked = true;
    if (before && message) message.value = before.message;
    if (mediaType === "tv") buildTvControls(modal, item, open, before);
    void loadExistingIssues(modal, tmdbId, mediaType, open, sameAccount, openIssueCount(tmdbId, mediaType), (issue) => {
      if (!before?.unsure || !isReport(issue, before)) return;
      forget2(place, before);
      if (type?.checked && message?.value === before.message) {
        type.checked = false;
        message.value = "";
      }
    });
  }
  var reports = 0;
  function sendReport(tmdbId, itemName, mediaType, written, place, sameAccount) {
    const { issueType, message, season, episode } = written;
    const count = openIssueCount(tmdbId, mediaType), change = `report:${++reports}`;
    answerFirst(JE5).press({
      key: `seerr-report:${titleKey(tmdbId, mediaType)}`,
      show() {
        count(change, 1);
        return () => {
          count(change, 0, 0);
        };
      },
      async send() {
        const result = await JE5.jellyseerrAPI?.reportIssue(tmdbId, mediaType, issueType, message, season, episode);
        if (!result) throw new Error("No response from API");
      },
      done() {
        if (!sameAccount()) return;
        count(change, 0, 1);
        toast(t5("jellyseerr_report_issue_success"), 3e3);
        console.log(`${logPrefix4} Issue successfully reported for ${itemName}`);
      },
      failed(error) {
        if (!sameAccount()) return null;
        console.error(`${logPrefix4} Error reporting issue:`, error);
        keep(place, { ...written, unsure: !reportFailed(error) });
        return null;
      }
    });
  }
  function createReportButton(container, tmdbId, itemName, mediaType, backdropUrl = null, item = null) {
    if (!container) {
      console.warn(`${logPrefix4} Container not found for report button`);
      return null;
    }
    const button = createCustomElement("button", "emby-button");
    button.classList.add("button-flat", "detailButton", "emby-button", "jellyseerr-report-issue-icon");
    button.type = "button";
    button.dataset.issuesOf = titleKey(tmdbId, mediaType);
    const title = t5("jellyseerr_report_issue_button");
    button.setAttribute("aria-label", title);
    button.title = title;
    button.innerHTML = detailButtonContent("", " warning");
    const about = record(item), named = namesFromNow();
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (about && isSeasonOrEpisode(about) && !named()) showReportModal(tmdbId, str(about.SeriesName) ?? "", mediaType, backdropUrl, { ...about, Name: null });
      else showReportModal(tmdbId, itemName, mediaType, backdropUrl, item);
    });
    return button;
  }
  function createUnavailableButton(container, _itemName, _mediaType, reason = "unavailable") {
    if (!container) return null;
    const why = t5(UNAVAILABLE_REASONS[reason] ?? "jellyseerr_report_unavailable_toast");
    const button = createCustomElement("button", "emby-button");
    button.classList.add("button-flat", "detailButton", "emby-button", "jellyseerr-report-unavailable-icon");
    button.type = "button";
    button.setAttribute("aria-label", why);
    button.title = why;
    button.setAttribute("aria-disabled", "true");
    button.style.opacity = "0.5";
    button.style.cursor = "not-allowed";
    button.innerHTML = detailButtonContent("warning_off");
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      toast(why, 4e3);
    });
    return button;
  }
  async function getTmdbIdFallback(itemName, mediaType, rawItem) {
    try {
      const item = record(rawItem);
      if (!item) return null;
      console.debug(`${logPrefix4} Attempting fallback TMDB lookup for ${itemName}`);
      const fromLinks = tmdbIdFromExternalUrls(item.ExternalUrls);
      if (fromLinks) return fromLinks;
      const search = JE5.jellyseerrAPI?.search;
      if (typeof search !== "function") return null;
      try {
        const imdbId = filled(record(item.ProviderIds)?.Imdb);
        if (imdbId) {
          console.debug(`${logPrefix4} Trying Jellyseerr search by IMDB ID: ${imdbId}`);
          const match2 = matchFromImdbSearch(records(record(await search.call(JE5.jellyseerrAPI, imdbId))?.results), mediaType);
          if (match2) {
            console.log(`${logPrefix4} Found TMDB ID via Jellyseerr search (IMDB): ${match2}`);
            return match2;
          }
        }
        const year = itemYear(item);
        const name = str(item.Name) ?? "";
        const query = `${name}${year ? ` ${year}` : ""}`;
        console.debug(`${logPrefix4} Trying Jellyseerr search by title: "${query}"`);
        const match = matchFromTitleSearch(records(record(await search.call(JE5.jellyseerrAPI, query))?.results), mediaType, name, year);
        if (match) console.log(`${logPrefix4} Found TMDB ID via Jellyseerr search (title): ${match}`);
        return match;
      } catch (error) {
        console.debug(`${logPrefix4} Jellyseerr search fallback failed:`, error);
        return null;
      }
    } catch (error) {
      console.debug(`${logPrefix4} Fallback lookup failed:`, error);
      return null;
    }
  }
  async function applyIssueIndicator(button, tmdbId, mediaType) {
    const issues = await readOpenIssues(tmdbId, mediaType);
    if (button.isConnected) markOpenIssues(button, issues);
  }
  function findButtonContainer(page) {
    for (const selector of BUTTON_CONTAINERS) {
      const found = page.querySelector(selector);
      if (found) return found;
    }
    const buttons = page.querySelectorAll("button");
    return buttons[buttons.length - 1]?.parentElement ?? null;
  }
  function placeButton(container, button, former) {
    if (former) {
      const focused = document.activeElement === former;
      former.replaceWith(button);
      if (focused) button.focus();
      return;
    }
    const next = container.querySelector(".je-spoiler-blur-btn, .btnMoreCommands");
    if (next) container.insertBefore(button, next);
    else container.appendChild(button);
  }
  function itemIdFromHash() {
    return new URLSearchParams(window.location.hash.split("?")[1]).get("id");
  }
  var buttonOf = (page) => page.querySelector(BUTTONS);
  var generation = 0;
  function backdropUrlOf(item) {
    const source = backdropSource(item);
    return source ? apiClient().getUrl(`Items/${source.itemId}/Images/Backdrop`, { tag: source.tag, quality: 40 }) : null;
  }
  function holdButtonPlace(page) {
    const container = findButtonContainer(page);
    if (!container) return null;
    const room = createCustomElement("button", "emby-button");
    room.classList.add("je-report-room", "button-flat", "detailButton", "emby-button");
    room.innerHTML = detailButtonContent("warning");
    placeButton(container, asRoom(room));
    return room;
  }
  async function addButton(page, itemId, userId, renew) {
    const sameAccount = identityLease(JE5), mine = generation;
    const stillWanted = () => mine === generation && sameAccount() && page.isConnected && !page.classList.contains("hide") && itemIdFromHash() === itemId && (renew || !buttonOf(page));
    const item = record(await fetchItem(itemId, userId));
    if (!item) {
      console.debug(`${logPrefix4} Could not fetch item data`);
      return false;
    }
    if (!stillWanted()) return false;
    const isTvLike = item.Type === "Series" || item.Type === "Season" || item.Type === "Episode";
    if (!isTvLike && item.Type !== "Movie") {
      console.debug(`${logPrefix4} Skipping ${str(item.Name)}: unsupported item type (${str(item.Type)}) — not a Movie/Series/Season/Episode`);
      return false;
    }
    if (isSpecial(item)) {
      console.debug(`${logPrefix4} Skipping ${str(item.Name)}: special (season 0)`);
      return false;
    }
    const room = buttonOf(page) ? null : holdButtonPlace(page);
    try {
      return await addCheckedButton(page, item, isTvLike ? "tv" : "movie", stillWanted);
    } finally {
      room?.remove();
    }
  }
  async function addCheckedButton(page, item, mediaType, stillWanted) {
    const availability = await checkReportingAvailability(item);
    if (!stillWanted()) return false;
    if (availability === "no-tmdb" || availability === "no-both") {
      console.debug(`${logPrefix4} Skipping ${str(item.Name)}: no TMDB ID available, nothing to report against`);
      return false;
    }
    if (availability !== "available") {
      console.debug(`${logPrefix4} Reporting not available: ${availability}`);
      const container2 = findButtonContainer(page);
      const unavailable = createUnavailableButton(container2, "", "", availability);
      if (!container2 || !unavailable) return false;
      placeButton(container2, unavailable, buttonOf(page));
      console.log(`${logPrefix4} Added unavailable report button (${availability})`);
      return true;
    }
    const tmdbItem = await getTmdbSourceItem(item);
    if (!stillWanted()) return false;
    let tmdbId = tmdbOf(tmdbItem);
    console.debug(`${logPrefix4} Checking item: ${str(item.Name)} (type=${str(item.Type)}, mediaType=${mediaType}, TMDB: ${tmdbId})`);
    if (!tmdbId) {
      tmdbId = tmdbItem ? await issueReporter.getTmdbIdFallback(str(tmdbItem.Name) ?? "", mediaType, tmdbItem) : null;
      if (!tmdbId) {
        console.debug(`${logPrefix4} No TMDB ID could be resolved for ${str(item.Name)} (fallback also failed), skipping button`);
        return false;
      }
      console.log(`${logPrefix4} Found TMDB ID via fallback: ${tmdbId}`);
      if (!stillWanted()) return false;
    }
    const container = findButtonContainer(page);
    if (!container) {
      console.debug(`${logPrefix4} Could not find button container for ${str(item.Name)}`);
      return false;
    }
    const name = str(item.Name) ?? "";
    const button = createReportButton(container, tmdbId, name, mediaType, backdropUrlOf(item), item);
    if (!button) return false;
    if (buttonOf(page)) {
      markOpenIssues(button, await readOpenIssues(tmdbId, mediaType));
      if (!stillWanted()) return false;
      placeButton(container, button, buttonOf(page));
      return true;
    }
    placeButton(container, button);
    console.log(`${logPrefix4} ✓ Report issue button added to ${name} (${mediaType}, TMDB: ${tmdbId})`);
    void applyIssueIndicator(button, tmdbId, mediaType);
    return true;
  }
  var running = /* @__PURE__ */ new WeakMap();
  var enabled = () => !!JE5.pluginConfig?.JellyseerrEnabled && !!JE5.pluginConfig.JellyseerrShowReportButton;
  async function tryAddButton(renew = false) {
    const page = document.querySelector("#itemDetailPage:not(.hide)");
    if (!page) return false;
    if (!enabled()) {
      console.debug(`${logPrefix4} Jellyseerr integration or report button disabled, skipping`);
      return false;
    }
    if (!renew && buttonOf(page)) {
      console.debug(`${logPrefix4} Report button already exists`);
      return true;
    }
    try {
      const itemId = itemIdFromHash();
      if (!itemId) {
        console.debug(`${logPrefix4} No item ID in URL`);
        return false;
      }
      const userId = apiClient().getCurrentUserId();
      if (!userId) {
        console.debug(`${logPrefix4} No user ID found`);
        return false;
      }
      const active = running.get(page);
      if (active?.itemId === itemId) return await active.run;
      const run = addButton(page, itemId, userId, renew).finally(() => {
        if (running.get(page)?.run === run) running.delete(page);
      });
      running.set(page, { itemId, run });
      return await run;
    } catch (error) {
      console.warn(`${logPrefix4} Error adding button:`, error);
      return false;
    }
  }
  async function renewButtons() {
    const mine = ++generation;
    document.querySelectorAll(BUTTONS).forEach((button) => {
      if (button.closest("#itemDetailPage.hide")) button.remove();
    });
    if (!JE5.pluginConfig?.JellyseerrShowIssueIndicator) document.getElementById(INDICATOR_STYLE)?.remove();
    const page = visibleDetailPage();
    if (!page || !isDrawn(page)) return;
    running.delete(page);
    if (!await tryAddButton(true) && mine === generation) buttonOf(page)?.remove();
  }
  function start(undo) {
    let stopped = false;
    let watching = false;
    let lastStatusCheck = 0;
    const watch = () => {
      watching = true;
      document.removeEventListener("viewshow", retryOnView);
      if (!JE5.core?.navigation) return;
      undo(JE5.core.navigation.onNavigate(() => {
        if (itemIdFromHash()) seerrActive().catch(() => {
        });
      }));
      undo(onDetailsDrawn(JE5.core.navigation, () => {
        void issueReporter.tryAddButton();
      }));
      console.log(`${logPrefix4} ✓ Initialized issue reporter`);
    };
    const check = async (prefetched) => {
      lastStatusCheck = Date.now();
      let active = false;
      try {
        active = await seerrActive(prefetched);
        if (!active) console.debug(`${logPrefix4} Jellyseerr status check returned inactive, asking again on a later page view`);
      } catch (error) {
        console.warn(`${logPrefix4} Failed to verify Jellyseerr status, asking again on a later page view:`, error);
      }
      if (active && !stopped && !watching) watch();
    };
    const retryOnView = () => {
      if (Date.now() - lastStatusCheck >= STATUS_RETRY_MS) void check();
    };
    undo(() => {
      stopped = true;
      generation++;
      document.removeEventListener("viewshow", retryOnView);
      document.querySelectorAll(BUTTONS).forEach((button) => {
        button.remove();
      });
      document.getElementById(INDICATOR_STYLE)?.remove();
    });
    JE5.jellyseerrUI?.addMainStyles?.();
    document.addEventListener("viewshow", retryOnView);
    console.log(`${logPrefix4} Initializing... (verifying Jellyseerr status)`);
    void check(JE5.takePrefetched?.("SeerrStatus"));
    return (change) => {
      if (change.answers) asked = null;
      if (watching) void renewButtons();
      else if (change.answers) void check();
    };
  }
  var initialize = liveFeature(JE5, {
    name: "seerr-report-button",
    answers: true,
    words: true,
    config: ["JellyseerrEnabled", "JellyseerrShowReportButton", "JellyseerrShowIssueIndicator"],
    // A report being written keeps its dialog and its text.
    busy: () => openReports.size > 0,
    enabled,
    start
  });
  var issueReporter = {
    checkReportingAvailability,
    showReportModal,
    createReportButton,
    createUnavailableButton,
    getTmdbIdFallback,
    applyIssueIndicator,
    tryAddButton,
    initialize
  };
  JE5.jellyseerrIssueReporter = issueReporter;
})();
})();
//# sourceMappingURL=issue-reporter.js.map
