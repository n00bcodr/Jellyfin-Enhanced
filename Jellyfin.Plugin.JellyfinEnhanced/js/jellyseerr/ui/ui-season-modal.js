(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared3 = core.core?.featureContext;
    if (typeof shared3 !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared3(feature, core, slots);
  }
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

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

  // client/src/features/seerr/host-core.ts
  var coreContexts = /* @__PURE__ */ new WeakMap();
  function seerrCoreContext(JE) {
    let ctx = coreContexts.get(JE);
    if (!ctx) {
      ctx = featureContext("seerr", JE, {
        internalSlots: ["jellyseerrUi", "seerrAsked"],
        internalsObject: () => JE.internals || (JE.internals = {})
      });
      coreContexts.set(JE, ctx);
    }
    return ctx;
  }
  var askPage = (host) => ({ JE: host.JE, own: seerrCoreContext(host.JE).own, lease: () => captureOrigin(host) });
  function seerrCoreHost() {
    const host = window;
    const JE = host.JellyfinEnhanced;
    if (!JE) throw new Error("Jellyfin Enhanced must be initialized before the Seerr core group");
    return { JE, window: host, document, apiClient: () => host.ApiClient, liveBridge: () => host.JellyfinEnhanced };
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
    function forget() {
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
        const { press } = entry, saved = press.own ? stillSaving(forget) : void 0;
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
        const running = lines.get(press.key), line = running ?? [];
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
          if (!running) lines.delete(press.key);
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
        if (!running) void send(press.key, line);
      },
      unconfirmed: (key) => lines.get(key)?.filter(givesState).pop()?.press.state,
      busy: () => lines.size > 0 || Date.now() < told,
      forget
    };
  }
  function answerFirst(JE) {
    const core = JE.core ?? (JE.core = {});
    if (core.answerFirst) return core.answerFirst;
    const { press, forget, ...rest } = createAnswerFirst(
      (text3) => {
        JE.toast?.(escapeHtml(text3), FAILURE_MS, { failed: true });
      },
      (error) => {
        console.error("🪼 Jellyfin Enhanced: after a press:", error);
      },
      (callOff) => JE.stillSaving?.(callOff)
    );
    JE.session?.onUserChange?.("answer-first", forget);
    return core.answerFirst = {
      ...rest,
      press(what) {
        JE.session?.checkNow?.("answer-first");
        press(what);
      }
    };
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

  // client/src/features/seerr/core/runtime.ts
  var LOG_UI = "🪼 Jellyfin Enhanced: Seerr UI:";
  function groupInternals(JE) {
    const own = seerrCoreContext(JE).own;
    return own.jellyseerrUi || (own.jellyseerrUi = { state: { jellyseerrHoverPopover: null, jellyseerrHoverLock: false, active4KPopup: null } });
  }
  function firstInstall(JE, name) {
    const internals = groupInternals(JE);
    const installed = internals.installed || (internals.installed = /* @__PURE__ */ new Set());
    if (installed.has(name)) return false;
    installed.add(name);
    return true;
  }
  function translated(JE, key, fallback, params) {
    const text3 = params ? JE.t(key, params) : JE.t(key);
    return text3 && text3 !== key ? text3 : fallback;
  }
  function dialogTurn(JE) {
    const internals = groupInternals(JE);
    const turn = internals.dialogTurns = (internals.dialogTurns ?? 0) + 1;
    const page = window.location.hash;
    return () => internals.dialogTurns === turn && window.location.hash === page;
  }
  function thrownProperty(error, key) {
    if (typeof error !== "object" || error === null) return void 0;
    const value = Reflect.get(error, key);
    return value;
  }
  var RequestNotSentError = class extends Error {
    /** `unread`: what had to be known first could not be read; `status`: the answer to that. */
    constructor(reason, detail, status = null) {
      super(detail);
      this.reason = reason;
      this.status = status;
      this.name = "SeerrRequestNotSent";
    }
  };
  function isIdentityChange(error) {
    return thrownProperty(error, "name") === "SeerrRequestNotSent" && thrownProperty(error, "reason") === "identity-changed";
  }
  function classifyFailure(error, quotaEnabled) {
    if (error instanceof RequestNotSentError || error instanceof Error && error.name === "SeerrRequestNotSent") return "not-sent";
    const status = errorStatus(error);
    const { message, requestOutcome } = errorBody(error);
    if (requestOutcome === "not_sent") return "not-sent";
    if (mayHaveGoneThrough(error)) return "uncertain";
    if (status === 403 && quotaEnabled && /quota\s+exceeded/i.test(message || "")) return "quota";
    if (status === 404) return "user-not-found";
    if (status === 403) return "permission";
    return "rejected";
  }
  var REQUEST_ERROR_CODES = ["request_as_unknown", "folder_unknown", "no_request_permission", "no_issue_permission", "no_issue_view_permission"];
  function requestErrorText(JE, error) {
    const status = errorStatus(error);
    if (status === 404) return JE.t("jellyseerr_btn_user_not_found");
    const { code, message } = errorBody(error);
    if (code && REQUEST_ERROR_CODES.includes(code)) return JE.t(`jellyseerr_err_${code}`);
    if (message) return message;
    return status === 403 ? JE.t("jellyseerr_err_no_request_permission") : JE.t("jellyseerr_btn_error");
  }
  function hasRequestReason(error) {
    const status = errorStatus(error);
    const { code, message } = errorBody(error);
    return status === 404 || status === 403 || !!message || !!code && REQUEST_ERROR_CODES.includes(code);
  }
  function uncertainMessage(JE) {
    return translated(JE, "jellyseerr_request_outcome_unknown", "Request status unknown. Check Seerr before requesting again.");
  }

  // client/generated-shared/stub/client/src/features/seerr/core/status.ts
  var shared = /* @__PURE__ */ sharedModule("features/seerr/core/status");
  var export1 = /* @__PURE__ */ sharedExport(shared, "MEDIA");
  var export2 = /* @__PURE__ */ sharedExport(shared, "REQUEST");
  var export4 = /* @__PURE__ */ sharedExport(shared, "effectiveMediaStatus");
  var export8 = /* @__PURE__ */ sharedExport(shared, "getDisplayInfo");
  var export9 = /* @__PURE__ */ sharedExport(shared, "isRequestable");

  // client/src/features/seerr/core/ask.ts
  var MEDIA_ASKED = "jellyseerr-media-asked";
  function statusAfter(answer, is4k) {
    const { status, media } = answer ?? {};
    if (status === export2.PENDING) return export1.PENDING;
    if (status === export2.APPROVED) return export1.PROCESSING;
    return Number(is4k ? media?.status4k : media?.status) || export1.PROCESSING;
  }
  var isUnsure = (error) => classifyFailure(error, true) === "uncertain";
  function tell(asked, step, status) {
    const { mediaType, tmdbId, is4k } = asked;
    document.dispatchEvent(new CustomEvent(MEDIA_ASKED, { detail: { mediaType, tmdbId, is4k, step, status } }));
  }
  function sentence({ JE }, { title, mediaType, is4k }, error) {
    const t = JE.t ?? ((key) => key);
    const name = is4k ? `${title} (4K)` : title;
    if (JE.jellyseerrUI?.isQuotaError?.(error)) {
      void JE.jellyseerrUI.showQuotaErrorDialog?.(error, mediaType);
      return null;
    }
    if (isUnsure(error)) return `${name}: ${uncertainMessage({ t })}`;
    const what = t("jellyseerr_not_requested", { title: name });
    return hasRequestReason(error) ? `${what} ${requestErrorText({ t }, error)}` : what;
  }
  function follow({ JE, own }) {
    const all = own.seerrAsked = [];
    JE.session?.onUserChange?.("seerr-asked", () => {
      for (const former of all.splice(0)) tell(former, "undone");
    });
    return all;
  }
  function askAtOnce(page, ask) {
    const { JE, own } = page;
    const { mediaType, is4k } = ask, tmdbId = String(ask.tmdbId);
    const asked = { mediaType, tmdbId, is4k, waits: !!ask.turn };
    const account = page.lease();
    const all = own.seerrAsked ?? follow(page);
    const over = () => {
      const at = all.indexOf(asked);
      if (at >= 0) all.splice(at, 1);
    };
    const end = (step, status) => {
      over();
      tell(asked, step, status);
    };
    pressOnce();
    answerFirst(JE).press({
      key: `seerr:${mediaType}:${tmdbId}:${is4k ? "4k" : "hd"}`,
      // (A film is asked for once; of a show each press can mean other seasons.)
      ...mediaType === "movie" && { state: true },
      show() {
        all.push(asked);
        tell(asked, "asked");
        return () => {
          if (all.includes(asked)) end("undone");
        };
      },
      send: () => ask.send(),
      done(answer) {
        if (!account.current()) {
          end("undone");
          return;
        }
        const status = statusAfter(answer, is4k);
        end("made", status);
        ask.done?.(status, answer);
        ask.settled?.(true);
      },
      failed(error) {
        if (!account.current() || isIdentityChange(error)) return null;
        ask.settled?.(false);
        if (isUnsure(error)) tell(asked, "unsure");
        if (!ask.failed) return sentence(page, ask, error);
        ask.failed(error);
        return null;
      }
    });
    void ask.turn?.then(() => {
      asked.waits = false;
      if (all.includes(asked)) tell(asked, "sent");
    });
  }

  // client/generated-shared/stub/client/src/features/seerr/core/decode.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/seerr/core/decode");
  var export17 = /* @__PURE__ */ sharedExport(shared2, "decodeTvDetails");
  var export22 = /* @__PURE__ */ sharedExport(shared2, "isNumber");
  var export23 = /* @__PURE__ */ sharedExport(shared2, "isRecord");
  var export24 = /* @__PURE__ */ sharedExport(shared2, "isString");

  // client/src/features/seerr/core/season-statuses.ts
  function seasonStatuses(info, is4k, jellyfinSeasonMap) {
    const statuses = /* @__PURE__ */ new Map();
    for (const season of info?.seasons ?? []) {
      const status = is4k ? season.status4k : season.status;
      if (typeof status === "number" && typeof season.seasonNumber === "number") statuses.set(
        season.seasonNumber,
        export4(status, (is4k ? info?.jellyfinMediaId4k : info?.jellyfinMediaId) || null, jellyfinSeasonMap, season.seasonNumber)
      );
    }
    for (const request of info?.requests ?? []) {
      if (!!request.is4k !== is4k) continue;
      if (request.status === export2.DECLINED || request.status === export2.COMPLETED) continue;
      for (const season of request.seasons ?? []) {
        if (typeof season.seasonNumber !== "number") continue;
        const requestStatus = request.status ?? season.status;
        const active = requestStatus === export2.PENDING ? export1.PENDING : requestStatus === export2.APPROVED || requestStatus === export2.FAILED ? export1.PROCESSING : null;
        const media = statuses.get(season.seasonNumber);
        if (active !== null && (export9(media) || media === export1.PENDING && active === export1.PROCESSING)) statuses.set(season.seasonNumber, active);
      }
    }
    return statuses;
  }

  // client/src/features/seerr/core/anime-defaults.ts
  var ANIME_KEYWORD_ID = 210024;
  function isAnimeMedia(details) {
    if (!export23(details)) return false;
    const keywords = Array.isArray(details.jeRuleKeywords) ? details.jeRuleKeywords : details.keywords;
    return Array.isArray(keywords) && keywords.some((keyword) => export23(keyword) && Number(keyword.id) === ANIME_KEYWORD_ID);
  }

  // client/src/features/seerr/core/advanced-options.ts
  var field = (root, id) => {
    const element = root.querySelector(`#${id}`);
    return element instanceof HTMLSelectElement || element instanceof HTMLInputElement ? element.value : "";
  };
  var UNREAD_SERVER = "unread";
  var YOURSELF = "yourself";
  function requester(root, idPrefix) {
    const chosen = root.querySelector(`#${idPrefix}-user option:checked`);
    const userId = chosen && !chosen.dataset[YOURSELF] ? parseInt(chosen.value, 10) : NaN;
    if (!chosen || !Number.isInteger(userId)) return {};
    const { account, seerr } = chosen.dataset;
    return account === void 0 ? { userId } : { userId, requestedFor: { jellyfinUserId: account || null, name: chosen.textContent ?? "", ...seerr ? { seerr } : {} } };
  }
  var chosenServer = (root, idPrefix) => serverOption(root, idPrefix)?.dataset.which;
  var serverOption = (root, idPrefix) => root.querySelector(`#${idPrefix}-server option:checked`);
  function readAdvancedOptions(root, idPrefix) {
    if (!/^[A-Za-z0-9_-]+$/.test(idPrefix)) return null;
    if (!root.querySelector(`#${idPrefix}-server`)) return {};
    const server = field(root, `${idPrefix}-server`);
    const quality = field(root, `${idPrefix}-quality`);
    const folder = field(root, `${idPrefix}-folder`);
    const { seerr, [UNREAD_SERVER]: unread } = serverOption(root, idPrefix)?.dataset ?? {};
    const rest = { ...requester(root, idPrefix), ...seerr ? { seerr } : {} };
    if (unread) return { ...server ? { serverId: parseInt(server, 10) } : {}, ...rest };
    if (!server || !quality || !folder) return null;
    const tags = Array.from(root.querySelectorAll(`#${idPrefix}-tags .jellyseerr-tag-chip.selected`)).map((chip) => parseInt(chip.dataset.tagId || "", 10)).filter((id) => Number.isInteger(id));
    return { serverId: parseInt(server, 10), profileId: parseInt(quality, 10), rootFolder: folder, tags, ...rest };
  }
  function autoApproveNotice(JE, escapeHtml2, mediaType, is4k) {
    if (!JE.jellyseerrAPI?.willAutoApprove?.(mediaType, !!is4k)) return "";
    return `<div class="jellyseerr-auto-approve"><span class="material-icons" aria-hidden="true">check_circle</span><span>${escapeHtml2(JE.t("jellyseerr_auto_approve_notice"))}</span></div>`;
  }

  // client/src/core/http-url.ts
  function parseHttpUrl(value, base) {
    try {
      const url = new URL(value, base);
      return url.protocol === "http:" || url.protocol === "https:" ? url : null;
    } catch {
      return null;
    }
  }

  // client/src/features/seerr/core/ui/season-modal.ts
  var isValidDate = (value) => export24(value) && /^\d{4}-\d{2}-\d{2}/.test(value);
  function readManualTvdbId(root) {
    const input = root.querySelector("#jellyseerr-tvdb-id");
    const raw = String(input instanceof HTMLInputElement ? input.value : "").trim();
    if (!/^\d+$/.test(raw)) return null;
    const id = parseInt(raw, 10);
    return id > 0 && id <= 2147483647 ? id : null;
  }
  function seasonDisplayName(season, t) {
    const trimmed = (season.name || "").trim();
    const numericOnly = trimmed === String(season.seasonNumber) || /^0*\d+$/.test(trimmed);
    if (trimmed && !numericOnly) return trimmed;
    return season.seasonNumber === 0 ? t("jellyseerr_season_specials") : t("jellyseerr_season_name", { number: season.seasonNumber });
  }
  function installSeasonModal(host) {
    const { JE, document: document2, window: window2 } = host;
    if (!firstInstall(JE, "ui-season-modal")) return;
    const ui = JE.jellyseerrUI || (JE.jellyseerrUI = {});
    const internals = groupInternals(JE);
    function letGoOfFocus(from) {
      if (from.contains(document2.activeElement)) from.closest(".jellyseerr-season-modal")?.querySelector(".jellyseerr-modal-button")?.focus();
    }
    function updateSeasonList(seasonListElement, value, partialRequestsEnabled = true, enableSpecialEpisodes = false, is4kMode = false, jellyfinSeasonMap = null) {
      const details = isTvView(value) ? value : export17(value);
      if (!seasonListElement || !details) return;
      const statusBySeason = seasonStatuses(details.mediaInfo, is4kMode, jellyfinSeasonMap);
      const seasons = details.seasons.filter((s) => !!s.episodeCount && s.episodeCount > 0).filter((s) => s.seasonNumber !== 0 || enableSpecialEpisodes).slice().sort((a, b) => (a.seasonNumber || 0) - (b.seasonNumber || 0));
      const specials = enableSpecialEpisodes ? null : seasonListElement.querySelector('[data-season-number="0"]');
      if (specials) {
        letGoOfFocus(specials);
        specials.remove();
      }
      const downloads = (is4kMode ? details.mediaInfo?.downloadStatus4k : details.mediaInfo?.downloadStatus) || [];
      for (const season of seasons) {
        const seasonNumber = season.seasonNumber;
        let item = seasonListElement.querySelector(`.jellyseerr-season-item[data-season-number="${seasonNumber}"]`);
        if (!(item instanceof HTMLElement)) {
          const created = document2.createElement("div");
          created.className = "jellyseerr-season-item";
          created.dataset.seasonNumber = String(seasonNumber);
          seasonListElement.appendChild(created);
          item = created;
        }
        const seasonItem = item;
        const effective = statusBySeason.get(seasonNumber) ?? export1.UNKNOWN;
        const canRequest = export9(effective);
        const seasonDownloads = downloads.filter((download) => download.episode?.seasonNumber === seasonNumber);
        const { labelKey, cssClass } = export8(effective, seasonDownloads.length > 0);
        const disabled = !partialRequestsEnabled || !canRequest;
        const episodes = season.episodeCount || 0;
        let checkbox = seasonItem.querySelector(".jellyseerr-season-checkbox");
        if (!(checkbox instanceof HTMLInputElement)) {
          seasonItem.innerHTML = `<input type="checkbox" class="jellyseerr-season-checkbox" id="jellyseerr-season-${escapeHtml(seasonNumber)}" data-season-number="${escapeHtml(seasonNumber)}">`;
          checkbox = seasonItem.firstElementChild;
        }
        if (!(checkbox instanceof HTMLInputElement)) continue;
        if (disabled) letGoOfFocus(checkbox);
        checkbox.disabled = disabled;
        if (disabled) checkbox.checked = false;
        while (checkbox.nextSibling) checkbox.nextSibling.remove();
        checkbox.insertAdjacentHTML("afterend", `
                <label class="jellyseerr-season-info" for="jellyseerr-season-${escapeHtml(seasonNumber)}">
                    <span class="jellyseerr-season-name">${escapeHtml(seasonDisplayName(season, JE.t))}</span>
                    <span class="jellyseerr-season-meta">${escapeHtml((season.airDate || season.jeYear || "").substring(0, 4))}<span class="jellyseerr-meta-eps"> &middot; ${escapeHtml(JE.t("jellyseerr_season_episode_count", { count: episodes }))}</span></span>
                </label>
                <div class="jellyseerr-season-episodes">${escapeHtml(JE.t("jellyseerr_season_episode_count", { count: episodes }))}</div>
                <div class="jellyseerr-season-status jellyseerr-season-status-${escapeHtml(cssClass)}">${escapeHtml(JE.t(labelKey))}</div>
            `);
        seasonItem.classList.toggle("disabled", !canRequest);
        if (seasonDownloads.length > 0) {
          const size = seasonDownloads.reduce((sum, d) => sum + (d.size || 0), 0);
          const sizeLeft = seasonDownloads.reduce((sum, d) => sum + (d.sizeLeft || 0), 0);
          if (size > 0) {
            const progress = internals.createInlineProgress?.({ size, sizeLeft, status: JE.t("jellyseerr_season_episodes_downloading", { count: seasonDownloads.length }) });
            if (progress) seasonItem.appendChild(progress);
          }
        }
      }
    }
    function isTvView(value) {
      return export23(value) && Array.isArray(value.seasons) && "externalTvdbId" in value && "mediaInfo" in value;
    }
    function buildTvdbMatchHTML() {
      return `
            <div class="jellyseerr-tvdb-match">
                <div class="jellyseerr-tvdb-match-notice">${JE.t("jellyseerr_tvdb_match_notice")}</div>
                <div class="jellyseerr-tvdb-match-results"><div class="jellyseerr-tvdb-match-hint">${JE.t("jellyseerr_tvdb_match_searching")}</div></div>
                <div class="jellyseerr-form-group">
                    <label for="jellyseerr-tvdb-id">${JE.t("jellyseerr_tvdb_id_label")}</label>
                    <input type="number" id="jellyseerr-tvdb-id" inputmode="numeric" min="1" step="1" autocomplete="off" placeholder="${escapeHtml(JE.t("jellyseerr_tvdb_id_placeholder"))}">
                </div>
            </div>`;
    }
    async function populateTvdbMatches(modalEl, tmdbId) {
      const resultsEl = modalEl.querySelector(".jellyseerr-tvdb-match-results");
      const input = modalEl.querySelector("#jellyseerr-tvdb-id");
      const api = JE.jellyseerrAPI;
      if (!(resultsEl instanceof HTMLElement) || !(input instanceof HTMLInputElement) || !api) return;
      let candidates = [];
      let hintKey = "jellyseerr_tvdb_match_none";
      try {
        candidates = (await api.fetchSonarrLookup(tmdbId)).filter((c) => Number.isInteger(c.tvdbId) && c.tvdbId > 0).slice(0, 6);
      } catch (error) {
        if (errorStatus(error) !== 404) {
          hintKey = "jellyseerr_tvdb_match_failed";
          console.warn(`${LOG_UI} Sonarr lookup failed for TMDB ID ${tmdbId}:`, error);
        }
      }
      if (!document2.body.contains(modalEl)) return;
      if (candidates.length === 0) {
        resultsEl.innerHTML = `<div class="jellyseerr-tvdb-match-hint">${JE.t(hintKey)}</div>`;
        return;
      }
      const fallbackPoster = JE.cdn?.url?.("ibb", "fdbkXQdP/jellyseerr-poster-not-found.png") ?? "";
      resultsEl.innerHTML = candidates.map((c) => {
        const poster = c.remotePoster && parseHttpUrl(c.remotePoster) ? c.remotePoster : fallbackPoster;
        const year = c.year ?? "";
        return `
                <button type="button" class="jellyseerr-tvdb-match-row" data-tvdb-id="${escapeHtml(c.tvdbId)}">
                    <img referrerpolicy="no-referrer" src="${escapeHtml(poster)}" alt="" loading="lazy">
                    <div>
                        <div class="title">${escapeHtml(c.title || "")}</div>
                        <div class="meta">${escapeHtml(year)}${year ? " · " : ""}TVDB ${escapeHtml(c.tvdbId)}</div>
                        ${c.overview ? `<div class="overview">${escapeHtml(c.overview)}</div>` : ""}
                    </div>
                </button>`;
      }).join("");
      for (const img of resultsEl.querySelectorAll("img")) {
        img.addEventListener("error", () => {
          if (img.getAttribute("src") !== fallbackPoster) img.src = fallbackPoster;
        }, { once: true });
      }
      const syncSelection = () => {
        const current = String(input.value || "").trim();
        for (const row of resultsEl.querySelectorAll(".jellyseerr-tvdb-match-row")) row.classList.toggle("selected", row.dataset.tvdbId === current);
      };
      resultsEl.addEventListener("click", (event) => {
        const row = event.target instanceof Element ? event.target.closest(".jellyseerr-tvdb-match-row") : null;
        if (!(row instanceof HTMLElement)) return;
        input.value = row.dataset.tvdbId || "";
        syncSelection();
      });
      input.addEventListener("input", syncSelection);
      syncSelection();
    }
    async function jellyfinSeasons(seriesId) {
      const client = host.apiClient();
      const userId = client?.getCurrentUserId?.();
      if (!client?.ajax || !export24(userId) || !userId) return null;
      try {
        const response = await client.ajax({
          type: "GET",
          url: client.getUrl("/Items", { userId, ParentId: seriesId, IncludeItemTypes: "Season", Recursive: false, Fields: "IndexNumber" }),
          dataType: "json"
        });
        const map = {};
        const items = export23(response) && Array.isArray(response.Items) ? response.Items : [];
        for (const season of items) {
          const index = export23(season) ? Number(season.IndexNumber) : NaN;
          if (Number.isFinite(index) && index >= 0) map[index] = true;
        }
        return map;
      } catch {
        return null;
      }
    }
    const refused = /* @__PURE__ */ new Map();
    JE.session?.onUserChange?.("seerr-refused-seasons", () => {
      refused.clear();
    });
    async function showSeasonSelectionModal(tmdbId, mediaType, showTitle, searchResultItem = null, is4k = false, onScreen = false) {
      if (mediaType !== "tv") return;
      const modal = JE.jellyseerrModal;
      const api = JE.jellyseerrAPI;
      if (!modal || !api) return;
      if (api.mayRequest?.("tv", is4k) === false) {
        JE.toast?.(JE.t("jellyseerr_err_no_request_permission"), 4e3, { failed: true });
        return;
      }
      const origin = captureOrigin(host), show = `${tmdbId}:${is4k}`;
      const myTurn = dialogTurn(JE);
      let closed = false;
      const wanted = () => !closed && myTurn() && origin.current();
      let refreshInterval;
      const filling = new AbortController();
      const stopPolling = () => {
        window2.clearInterval(refreshInterval);
        filling.abort();
      };
      const normalizedTitle = String(showTitle || "").trim();
      const genericTitle = ["this show", "this movie", "this collection"].includes(normalizedTitle.toLowerCase());
      const fromItem = (key) => export23(searchResultItem) && export24(searchResultItem[key]) && searchResultItem[key] ? String(searchResultItem[key]) : null;
      const itemTitle = () => fromItem("name") || fromItem("title") || fromItem("originalName") || fromItem("originalTitle") || normalizedTitle;
      const dialogTitle = is4k ? `${JE.t("jellyseerr_modal_title")} - 4K` : JE.t("jellyseerr_modal_title");
      const buttonText = is4k ? JE.t("jellyseerr_btn_request_4k") || "Request in 4K" : void 0;
      const heldSettings = onScreen && export17(searchResultItem)?.seasons.length ? api.knownRequestSettings() : null;
      const standIn = heldSettings ? void 0 : modal.create({
        title: dialogTitle,
        subtitle: !genericTitle && normalizedTitle || itemTitle(),
        bodyHtml: "",
        buttonText,
        loading: true,
        onSave() {
        },
        onClose: () => {
          closed = true;
        }
      });
      standIn?.show();
      const showAdvanced = api.shouldShowAdvanced();
      const advancedData = showAdvanced ? api.fetchAdvancedRequestData("tv") : null;
      advancedData?.catch(() => void 0);
      if (!is4k) api.readRequestDefaults?.("tv");
      const knownInfo = export23(searchResultItem) && export23(searchResultItem.mediaInfo) ? searchResultItem.mediaInfo : null;
      const knownSeriesId = knownInfo?.[is4k ? "jellyfinMediaId4k" : "jellyfinMediaId"];
      const knownSeasons = export24(knownSeriesId) && knownSeriesId ? jellyfinSeasons(knownSeriesId) : null;
      const asking = Promise.all([
        // (Settings that cannot be read: whole-show requests.)
        api.fetchRequestSettings().catch(() => ({ partialRequestsEnabled: false, enableSpecialEpisodes: false })),
        // Uncached, as in More Info, so the requests that follow carry a current Spoiler Guard verdict.
        api.fetchTvShowDetails(tmdbId, { skipCache: true }).catch(() => null)
      ]);
      const [settings, rawDetails] = heldSettings ? [heldSettings, searchResultItem] : await asking;
      let { partialRequestsEnabled, enableSpecialEpisodes } = settings;
      const singleSeasonOnly = JE.pluginConfig?.JellyseerrSingleSeasonRequestOnly === true;
      const tvDetails = export17(rawDetails);
      const ruleSource = export23(searchResultItem) && export23(rawDetails) ? { ...searchResultItem, keywords: rawDetails.jeRuleKeywords || rawDetails.keywords } : searchResultItem;
      if (!wanted()) {
        standIn?.close?.();
        return;
      }
      if (!tvDetails) {
        standIn?.close?.();
        JE.toast?.(JE.t("jellyseerr_toast_no_season_info"), 4e3, { failed: true });
        return;
      }
      const seriesId = (is4k ? tvDetails.mediaInfo?.jellyfinMediaId4k : tvDetails.mediaInfo?.jellyfinMediaId) || null;
      const inLibrary = seriesId ? seriesId === knownSeriesId && knownSeasons || jellyfinSeasons(seriesId) : null;
      let jellyfinSeasonMap = heldSettings ? null : await inLibrary;
      if (!wanted()) {
        standIn?.close?.();
        return;
      }
      const resolvedShowTitle = !genericTitle && normalizedTitle || tvDetails.name || tvDetails.title || itemTitle() || JE.t("hidden_content_unknown_show");
      const isAnime = isAnimeMedia(rawDetails);
      const storedTvdbId = export22(tvDetails.mediaInfo?.tvdbId) && Number.isInteger(tvDetails.mediaInfo.tvdbId) && tvDetails.mediaInfo.tvdbId > 0 ? tvDetails.mediaInfo.tvdbId : null;
      const needsTvdbMatch = !tvDetails.externalTvdbId && !storedTvdbId;
      const bodyHtml = `${autoApproveNotice(JE, escapeHtml, "tv", is4k)}${needsTvdbMatch ? buildTvdbMatchHTML() : ""}<div class="jellyseerr-season-list">
            ${!singleSeasonOnly ? '<div class="jellyseerr-season-header-row"><input type="checkbox" class="jellyseerr-season-checkbox" id="jellyseerr-select-all-seasons"><label class="jellyseerr-season-header-label" for="jellyseerr-select-all-seasons">' + JE.t("jellyseerr_select_all_seasons") + "</label><div></div><div></div></div>" : ""}
        </div>${showAdvanced ? modal.createAdvancedOptionsHTML("tv", { showUser: !!api.canSetRequestUser?.(), isAnime }) : ""}`;
      let latestDetails = tvDetails;
      const instance = modal.create({
        title: dialogTitle,
        subtitle: resolvedShowTitle,
        bodyHtml,
        backdropPath: tvDetails.backdropPath,
        buttonText,
        onClose: stopPolling,
        onSave: (modalEl, _button, closeFn) => {
          if (!origin.current()) {
            closeFn();
            return;
          }
          let manualTvdbId = tvDetails.externalTvdbId ? null : storedTvdbId;
          if (needsTvdbMatch) {
            manualTvdbId = readManualTvdbId(modalEl);
            if (!manualTvdbId) {
              JE.toast?.(JE.t("jellyseerr_modal_toast_tvdb_required"), 4e3);
              modalEl.querySelector("#jellyseerr-tvdb-id")?.focus();
              return;
            }
          }
          const chosen = readAdvancedOptions(modalEl, "tv");
          if (!chosen) {
            JE.toast?.(JE.t("jellyseerr_modal_toast_options_missing"), 3e3);
            return;
          }
          let seasons;
          if (partialRequestsEnabled) {
            seasons = [...new Set(Array.from(modalEl.querySelectorAll(".jellyseerr-season-item .jellyseerr-season-checkbox:checked:not(:disabled)")).map((checkbox) => parseInt(checkbox.dataset.seasonNumber || "", 10)))];
            if (seasons.length === 0) {
              JE.toast?.(JE.t("jellyseerr_modal_toast_select_season"), 3e3);
              return;
            }
          } else {
            const regular = tvDetails.seasons.filter((s) => Number.isFinite(s.seasonNumber) && s.seasonNumber > 0);
            const out = regular.filter((s) => (s.episodeCount ?? 0) > 0);
            seasons = (out.length ? out : regular).map((s) => s.seasonNumber);
          }
          const settings2 = showAdvanced ? { ...chosen, server: chosenServer(modalEl, "tv") } : null;
          closeFn();
          refused.delete(show);
          askAtOnce(askPage(host), {
            mediaType: "tv",
            tmdbId,
            is4k,
            title: resolvedShowTitle,
            send: () => seasons.length > 0 ? api.requestTvSeasons(tmdbId, seasons, chosen, ruleSource, is4k, manualTvdbId) : api.requestMedia(tmdbId, "tv", chosen, is4k, ruleSource, manualTvdbId),
            done() {
              JE.toast?.(JE.t("jellyseerr_modal_toast_request_success", {
                count: partialRequestsEnabled ? seasons.length : "all",
                title: escapeHtml(resolvedShowTitle)
              }), 4e3);
            },
            settled(made) {
              if (!made) refused.set(show, { seasons, settings: settings2, tvdbId: manualTvdbId });
            }
          });
        }
      });
      const seasonList = instance.modalElement.querySelector(".jellyseerr-season-list");
      const allRow = seasonList?.querySelector(".jellyseerr-season-header-row");
      if (!partialRequestsEnabled) allRow?.remove();
      updateSeasonList(seasonList, tvDetails, partialRequestsEnabled, enableSpecialEpisodes, is4k, jellyfinSeasonMap);
      const former = refused.get(show);
      if (partialRequestsEnabled) for (const box of seasonList?.querySelectorAll(".jellyseerr-season-checkbox:not(:disabled)") ?? []) {
        if (former?.seasons.includes(Number(box.dataset.seasonNumber))) box.checked = true;
      }
      instance.show(standIn);
      if (!showAdvanced && former?.settings?.requestedFor) modal.sayOwnRequest?.(former.settings.requestedFor.name);
      if (needsTvdbMatch) {
        const match = instance.modalElement.querySelector("#jellyseerr-tvdb-id");
        if (match && former?.tvdbId) match.value = String(former.tvdbId);
        void populateTvdbMatches(instance.modalElement, tmdbId);
      }
      const body = instance.modalElement.querySelector(".jellyseerr-modal-body");
      if (body instanceof HTMLElement) void internals.showQuotaLine?.(body, "tv", () => true);
      const airDateCache = /* @__PURE__ */ new Map();
      const seasonNameCache = /* @__PURE__ */ new Map();
      const applyBackfill = (details) => ({
        ...details,
        seasons: details.seasons.map((s) => ({
          ...s,
          airDate: s.airDate || airDateCache.get(s.seasonNumber) || null,
          // Only while protected: without a guard the details carry the real name.
          name: details.jeSpoilerGuard && seasonNameCache.get(s.seasonNumber) || s.name || null
        }))
      });
      const render = (details) => {
        if (!origin.current() || !seasonList?.isConnected) return;
        updateSeasonList(seasonList, applyBackfill(details), partialRequestsEnabled, enableSpecialEpisodes, is4k, jellyfinSeasonMap);
      };
      const fillDates = (raw, details) => {
        const followUp = { ...api.followUpOptions(raw), signal: filling.signal };
        const needingDates = details.seasons.filter((s) => (s.episodeCount ?? 0) > 0 && (!s.airDate && !s.jeYear || details.jeSpoilerGuard && s.seasonNumber > 1));
        if (!needingDates.length) return;
        const seasonFetches = needingDates.map((season) => api.fetchTvSeasonDetails(tmdbId, season.seasonNumber, followUp).then((detail) => {
          const first = export23(detail) && Array.isArray(detail.episodes) ? detail.episodes[0] : void 0;
          const date = export23(first) ? isValidDate(first.airDate) ? first.airDate : export24(first.jeYear) ? first.jeYear : null : null;
          if (date) airDateCache.set(season.seasonNumber, date);
          if (details.jeSpoilerGuard && export23(detail) && export24(detail.name) && detail.name) seasonNameCache.set(season.seasonNumber, detail.name);
        }).catch(() => void 0));
        const tmdbFetch = JE.pluginConfig?.TmdbEnabled ? api.fetchTmdbTvDetails(tmdbId, followUp).then((tmdb) => {
          if (!export23(tmdb) || !Array.isArray(tmdb.seasons)) return;
          for (const s of tmdb.seasons) {
            if (!export23(s) || !export22(s.season_number)) continue;
            const date = isValidDate(s.air_date) ? s.air_date : export24(s.jeYear) ? s.jeYear : null;
            if (date && !airDateCache.has(s.season_number)) airDateCache.set(s.season_number, date);
          }
        }).catch(() => void 0) : Promise.resolve();
        void Promise.all([...seasonFetches, tmdbFetch]).then(() => render(latestDetails));
      };
      seasonList?.addEventListener("keydown", (event) => {
        const { key, repeat, target } = event;
        if (key !== "Enter" || !(target instanceof HTMLInputElement) || !target.classList.contains("jellyseerr-season-checkbox")) return;
        event.preventDefault();
        if (!repeat) target.click();
      });
      if (singleSeasonOnly && seasonList) {
        const only = (kept) => {
          for (const box of seasonList.querySelectorAll(".jellyseerr-season-checkbox:checked")) if (box !== kept) box.checked = false;
        };
        only(seasonList.querySelector(".jellyseerr-season-checkbox:checked"));
        seasonList.addEventListener("change", (event) => {
          const target = event.target;
          if (!(target instanceof HTMLInputElement) || !target.classList.contains("jellyseerr-season-checkbox") || !target.checked) return;
          only(target);
        });
      }
      let updateSelectAllState = null;
      const selectAll = allRow?.querySelector("#jellyseerr-select-all-seasons");
      if (seasonList && selectAll instanceof HTMLInputElement) {
        const regular = '.jellyseerr-season-item:not([data-season-number="0"]) .jellyseerr-season-checkbox:not(:disabled)';
        const update = () => {
          const all = seasonList.querySelectorAll(regular).length;
          const checked = seasonList.querySelectorAll(`${regular}:checked`).length;
          selectAll.checked = checked > 0 && checked === all;
          selectAll.indeterminate = checked > 0 && checked < all;
        };
        selectAll.addEventListener("change", () => {
          for (const box of seasonList.querySelectorAll(regular)) box.checked = selectAll.checked;
        });
        seasonList.addEventListener("change", (event) => {
          const target = event.target;
          if (target instanceof HTMLElement && target.classList.contains("jellyseerr-season-checkbox") && target.id !== "jellyseerr-select-all-seasons") update();
        });
        update();
        updateSelectAllState = update;
      }
      let refreshing = false;
      refreshInterval = window2.setInterval(async () => {
        if (!origin.current()) {
          stopPolling();
          instance.close?.();
          return;
        }
        if (refreshing) return;
        refreshing = true;
        const fresh = export17(await api.fetchTvShowDetails(tmdbId, { skipCache: true }).finally(() => {
          refreshing = false;
        }));
        if (!fresh || !origin.current()) return;
        latestDetails = fresh;
        render(fresh);
        updateSelectAllState?.();
      }, 1e4);
      if (heldSettings) void Promise.all([asking, inLibrary]).then(([[now, raw], map]) => {
        const fresh = export17(raw);
        if (filling.signal.aborted || !origin.current()) return;
        if (now.partialRequestsEnabled !== partialRequestsEnabled) {
          if (now.partialRequestsEnabled) {
            if (allRow) seasonList?.prepend(allRow);
          } else if (allRow) {
            letGoOfFocus(allRow);
            allRow.remove();
          }
        }
        ({ partialRequestsEnabled, enableSpecialEpisodes } = now);
        jellyfinSeasonMap = map;
        if (fresh) latestDetails = fresh;
        render(latestDetails);
        updateSelectAllState?.();
        if (fresh) fillDates(raw, fresh);
      });
      else fillDates(rawDetails, tvDetails);
      if (advancedData) {
        const data = await advancedData.catch((error) => {
          console.error(`${LOG_UI} Failed to load TV advanced options:`, error);
          if (origin.current()) JE.toast?.(JE.t("jellyseerr_err_load_server_options"), 3e3, { failed: true });
          return null;
        });
        if (origin.current()) modal.populateAdvancedOptions(instance.modalElement, data, "tv", is4k, former?.settings ?? null, { isAnime });
      }
    }
    ui.showSeasonSelectionModal = showSeasonSelectionModal;
    internals.updateSeasonList = updateSeasonList;
  }

  // client/src/features/seerr/core/ui/season-modal-entry.ts
  installSeasonModal(seerrCoreHost());
})();
})();
//# sourceMappingURL=ui-season-modal.js.map
