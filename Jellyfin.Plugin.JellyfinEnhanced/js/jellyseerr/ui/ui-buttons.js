(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared5 = core.core?.featureContext;
    if (typeof shared5 !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared5(feature, core, slots);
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

  // client/generated-shared/stub/client/src/features/seerr/core/decode.ts
  var shared = /* @__PURE__ */ sharedModule("features/seerr/core/decode");
  var export20 = /* @__PURE__ */ sharedExport(shared, "isMediaItem");

  // client/generated-shared/stub/client/src/features/seerr/core/display.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/seerr/core/display");
  var export0 = /* @__PURE__ */ sharedExport(shared2, "analyzeSeasonStatuses");
  var export5 = /* @__PURE__ */ sharedExport(shared2, "hasDownloads");
  var export7 = /* @__PURE__ */ sharedExport(shared2, "showStatus");

  // client/generated-shared/stub/client/src/features/seerr/core/status.ts
  var shared3 = /* @__PURE__ */ sharedModule("features/seerr/core/status");
  var export02 = /* @__PURE__ */ sharedExport(shared3, "DISPLAY");
  var export1 = /* @__PURE__ */ sharedExport(shared3, "MEDIA");
  var export2 = /* @__PURE__ */ sharedExport(shared3, "REQUEST");
  var export6 = /* @__PURE__ */ sharedExport(shared3, "getButtonConfig");
  var export10 = /* @__PURE__ */ sharedExport(shared3, "resolve4kDisplayStatus");
  var export11 = /* @__PURE__ */ sharedExport(shared3, "resolveDisplayStatus");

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
  function bindViewOrigin(host, element) {
    const internals = groupInternals(host.JE);
    const owners = internals.viewOrigins || (internals.viewOrigins = /* @__PURE__ */ new WeakMap());
    owners.set(element, captureOrigin(host));
  }
  function isViewCurrent(host, element) {
    const owners = groupInternals(host.JE).viewOrigins;
    for (let node = element; node; node = node.parentElement) {
      if (owners?.get(node)?.current() === false) return false;
    }
    return true;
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

  // client/generated-shared/stub/client/src/features/seerr/core/ui/icon-markup.ts
  var shared4 = /* @__PURE__ */ sharedModule("features/seerr/core/ui/icon-markup");
  var export03 = /* @__PURE__ */ sharedExport(shared4, "ICONS");

  // client/src/features/seerr/core/ui/buttons.ts
  var ARROW_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor"><path fill-rule="evenodd" d="M12.53 16.28a.75.75 0 01-1.06 0l-7.5-7.5a.75.75 0 011.06-1.06L12 14.69l6.97-6.97a.75.75 0 111.06 1.06l-7.5 7.5z" clip-rule="evenodd" /></svg>';
  function installButtons(host) {
    const { JE, document: document2 } = host;
    if (!firstInstall(JE, "ui-buttons")) return;
    const ui = JE.jellyseerrUI || (JE.jellyseerrUI = {});
    const internals = groupInternals(JE);
    const state = internals.state;
    const icons = () => internals.icons ?? export03;
    const requestHandlers = /* @__PURE__ */ new WeakMap();
    function keepFocus(button) {
      if (document2.activeElement === button && JE.core?.ui?.isTvLayout?.()) {
        button.closest(".jellyseerr-card")?.querySelector(".jellyseerr-poster-image")?.focus();
      }
    }
    const may = (mediaType, is4k) => JE.jellyseerrAPI?.mayRequest?.(mediaType, is4k) !== false;
    function said4k(item) {
      const display = export10(item.mediaInfo);
      if (display === export02.AVAILABLE) return "jellyseerr_btn_available_4k";
      return display === export02.PENDING || display === export02.REQUESTED || display === export02.PROCESSING ? "jellyseerr_btn_requested_4k" : "";
    }
    const showsArrow = (item) => may(item.mediaType, true) || !!said4k(item);
    function offer4kOnly(button, item, enabled) {
      if (!enabled || !may(item.mediaType, true) || export10(item.mediaInfo) === export02.BLOCKED) {
        button.remove();
        return;
      }
      const said = said4k(item), available = said === "jellyseerr_btn_available_4k";
      button.dataset.action = "request4k";
      button.innerHTML = `${said ? icons()[available ? "available" : "requested"] : icons().request}<span>${JE.t(said || "jellyseerr_btn_request_4k")}</span>`;
      button.className = `jellyseerr-request-button jellyseerr-button-${available ? "available" : said ? "pending" : "request"}`;
      button.disabled = !!said;
    }
    function configureRequestButton(button, value, isJellyseerrActive, jellyseerrUserFound) {
      const previous = requestHandlers.get(button);
      if (previous) {
        button.removeEventListener("click", previous);
        requestHandlers.delete(button);
      }
      internals.clearDownloadProgressHover?.(button);
      delete button.dataset.action;
      if (!isJellyseerrActive) {
        button.innerHTML = `<span>${JE.t("jellyseerr_btn_offline")}</span>${icons().cloud_off}`;
        button.disabled = true;
        button.classList.add("jellyseerr-button-offline");
        return;
      }
      if (!jellyseerrUserFound) {
        button.innerHTML = `<span>${JE.t("jellyseerr_btn_user_not_found")}</span>${icons().person_off}`;
        button.disabled = true;
        button.classList.add("jellyseerr-button-no-user");
        return;
      }
      if (!export20(value)) {
        button.innerHTML = `<span>${JE.t("jellyseerr_btn_error")}</span>${icons().error}`;
        button.disabled = true;
        return;
      }
      const item = value;
      if (item.mediaType === "collection") {
        configureCollectionButton(button, item);
      } else if (item.mediaType === "tv") {
        button.dataset.searchResultItem = JSON.stringify(item);
        button.classList.add("jellyseerr-button-tv");
        if (item.mediaInfo) button.dataset.mediaInfo = JSON.stringify(item.mediaInfo);
        const analysis = item.mediaInfo?.seasons ? export0(item.mediaInfo.seasons, JE.t) : null;
        const more = analysis?.overallStatus === export1.DELETED && !!analysis.availableCount;
        configureTvShowButton(button, more ? export1.DELETED : export7(item.mediaInfo, analysis), analysis, item);
      } else {
        configureMovieButton(button, item);
      }
    }
    function configureCollectionButton(button, item) {
      if (!may("movie")) {
        button.remove();
        return;
      }
      bindViewOrigin(host, button);
      button.dataset.searchResultItem = JSON.stringify(item);
      button.dataset.mediaType = "collection";
      button.dataset.collectionId = String(item.id);
      button.innerHTML = `${icons().request}<span>${JE.t("jellyseerr_modal_request_collection")}</span>`;
      button.className = "jellyseerr-request-button jellyseerr-button-request jellyseerr-button-collection";
      button.disabled = false;
    }
    function decorateArrow(arrow, item) {
      const display4k = export10(item.mediaInfo);
      if (display4k === export02.AVAILABLE) {
        arrow.disabled = true;
        arrow.classList.add("jellyseerr-split-arrow-disabled", "jellyseerr-4k-available");
        arrow.title = JE.t("jellyseerr_btn_available_4k");
      } else if (display4k === export02.PENDING || display4k === export02.REQUESTED || display4k === export02.PROCESSING) {
        arrow.classList.add("jellyseerr-4k-pending");
        arrow.title = JE.t("jellyseerr_btn_requested_4k");
      } else {
        arrow.title = JE.t("jellyseerr_btn_request_4k");
      }
    }
    function arrowButton(item, group) {
      const arrow = document2.createElement("button");
      bindViewOrigin(host, arrow);
      arrow.className = "jellyseerr-split-arrow";
      arrow.innerHTML = ARROW_SVG;
      arrow.dataset.tmdbId = String(item.id);
      arrow.dataset.toggle4k = "true";
      decorateArrow(arrow, item);
      arrow.addEventListener("click", (event) => {
        event.stopPropagation();
        if (!isViewCurrent(host, arrow)) return;
        if (state.active4KPopup && internals.fourKSources?.get(state.active4KPopup)?.group === group) internals.hide4KPopup?.();
        else internals.show4KPopup?.(group, item);
      });
      return arrow;
    }
    function configureTvShowButton(button, overallStatus, seasonAnalysis, item) {
      bindViewOrigin(host, button);
      const mayRequest = may("tv"), says = overallStatus === export1.PENDING || overallStatus === export1.AVAILABLE || overallStatus === export1.BLOCKED;
      if (!mayRequest && !says) {
        offer4kOnly(button, item, JE.pluginConfig?.JellyseerrEnable4KTvRequests);
        return;
      }
      const setButton = (text3, icon, className, disabled = false, summary = seasonAnalysis?.statusSummary) => {
        button.innerHTML = `${icon || ""}<span>${text3}</span>`;
        if (summary) button.innerHTML += `<div class="jellyseerr-season-summary">${summary}</div>`;
        button.disabled = disabled;
        button.className = `jellyseerr-request-button jellyseerr-button-tv ${className}`;
      };
      const total = seasonAnalysis?.total ?? 0;
      switch (overallStatus) {
        case export1.PENDING:
          setButton(JE.t("jellyseerr_btn_pending"), icons().pending, "jellyseerr-button-pending", !mayRequest);
          break;
        case export1.PROCESSING:
          setButton(JE.t("jellyseerr_btn_request"), icons().request, "jellyseerr-button-request");
          break;
        case export1.DELETED:
          setButton(JE.t((seasonAnalysis?.availableCount ?? 0) > 0 ? "jellyseerr_btn_request_more" : "jellyseerr_btn_request"), icons().request, "jellyseerr-button-request");
          break;
        case export1.PARTIALLY_AVAILABLE:
          setButton(JE.t("jellyseerr_btn_request_missing"), icons().request, "jellyseerr-button-partially-available");
          if (export5(item)) internals.addDownloadProgressHover?.(button, item);
          break;
        case export1.AVAILABLE:
          setButton(
            JE.t("jellyseerr_btn_available"),
            icons().available,
            "jellyseerr-button-available",
            true,
            total > 1 ? JE.t("jellyseerr_all_seasons", { count: total }) : null
          );
          break;
        case export1.BLOCKED:
          setButton(JE.t("jellyseerr_btn_blocklisted"), icons().cancel, "jellyseerr-button-blocklisted", true);
          break;
        default:
          setButton(
            JE.t("jellyseerr_btn_request"),
            icons().request,
            "jellyseerr-button-request",
            false,
            total > 1 ? JE.t("jellyseerr_seasons_available", { count: total }) : null
          );
      }
      if (JE.pluginConfig?.JellyseerrEnable4KTvRequests && showsArrow(item) && !button.closest(".jellyseerr-button-group")) {
        const group = document2.createElement("div");
        group.className = "jellyseerr-button-group";
        const main = button.cloneNode(true);
        if (!(main instanceof HTMLButtonElement)) return;
        bindViewOrigin(host, main);
        main.classList.add("jellyseerr-split-main");
        main.dataset.tmdbId = String(item.id);
        main.dataset.mediaType = "tv";
        main.dataset.searchResultItem = JSON.stringify(item);
        group.appendChild(main);
        group.appendChild(arrowButton(item, group));
        button.replaceWith(group);
      }
    }
    function movieRequestHandler(target, item, preventDefault) {
      JE.jellyseerrAPI?.readRequestDefaults?.("movie");
      return (event) => {
        if (preventDefault) event.preventDefault();
        event.stopPropagation();
        const api = JE.jellyseerrAPI;
        if (!api || !isViewCurrent(host, target)) return;
        const title = item.title || item.name || "";
        if (api.shouldShowAdvanced()) {
          void ui.showMovieRequestModal?.(item.id, title, item, false);
          return;
        }
        keepFocus(target);
        askAtOnce(askPage(host), {
          mediaType: "movie",
          tmdbId: item.id,
          is4k: false,
          title,
          send: () => api.requestMedia(item.id, "movie", {}, false, item),
          // The cached result itself records the request, so a rebuilt card shows it.
          done(status) {
            item.mediaInfo = { ...item.mediaInfo, status };
          }
        });
      };
    }
    function configureMovieButton(button, item) {
      bindViewOrigin(host, button);
      button.dataset.searchResultItem = JSON.stringify(item);
      button.dataset.tmdbId = String(item.id);
      button.dataset.mediaType = "movie";
      const status = item.mediaInfo ? item.mediaInfo.status : 1;
      const downloads = status === export1.DELETED ? (item.mediaInfo?.downloadStatus?.length ?? 0) > 0 : export5(item);
      const config = export6(export11(status, downloads));
      if (!config.disabled && !may("movie")) {
        offer4kOnly(button, item, JE.pluginConfig?.JellyseerrEnable4KRequests);
        return;
      }
      if (JE.pluginConfig?.JellyseerrEnable4KRequests && showsArrow(item) && !button.closest(".jellyseerr-button-group")) {
        const group = document2.createElement("div");
        group.className = "jellyseerr-button-group";
        const main = document2.createElement("button");
        bindViewOrigin(host, main);
        main.className = `jellyseerr-request-button jellyseerr-split-main ${config.cssClass}`;
        main.disabled = config.disabled;
        main.innerHTML = `${config.iconKey ? icons()[config.iconKey] : ""}<span>${JE.t(config.labelKey)}</span>${config.showSpinner ? '<span class="jellyseerr-button-spinner"></span>' : ""}`;
        main.dataset.tmdbId = String(item.id);
        main.dataset.mediaType = "movie";
        main.dataset.searchResultItem = JSON.stringify(item);
        if (downloads && config.disabled) internals.addDownloadProgressHover?.(main, item);
        group.appendChild(main);
        group.appendChild(arrowButton(item, group));
        button.replaceWith(group);
        if (!config.disabled) {
          const handler = movieRequestHandler(main, item, false);
          requestHandlers.set(main, handler);
          main.addEventListener("click", handler);
        }
        return;
      }
      const icon = config.iconKey ? icons()[config.iconKey] : "";
      if (config.showSpinner) {
        button.innerHTML = `${icon}<span>${JE.t(config.labelKey)}</span><span class="jellyseerr-button-spinner"></span>`;
        button.disabled = true;
        button.className = `jellyseerr-request-button ${config.cssClass}`;
        if (downloads) internals.addDownloadProgressHover?.(button, item);
      } else {
        button.innerHTML = `${icon}<span>${JE.t(config.labelKey)}</span>`;
        button.disabled = config.disabled;
        button.className = `jellyseerr-request-button ${config.cssClass}`;
      }
      if (!button.disabled && !button.closest(".jellyseerr-button-group")) {
        const handler = movieRequestHandler(button, item, true);
        requestHandlers.set(button, handler);
        button.addEventListener("click", handler);
      }
    }
    ui.configureRequestButton = configureRequestButton;
    internals.configureRequestButton = configureRequestButton;
    internals.configureCollectionButton = configureCollectionButton;
    internals.configureTvShowButton = configureTvShowButton;
    internals.configureMovieButton = configureMovieButton;
  }

  // client/src/features/seerr/core/ui/buttons-entry.ts
  installButtons(seerrCoreHost());
})();
})();
//# sourceMappingURL=ui-buttons.js.map
