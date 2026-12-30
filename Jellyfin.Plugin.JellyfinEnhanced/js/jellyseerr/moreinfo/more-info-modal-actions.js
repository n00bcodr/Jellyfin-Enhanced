(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared2 = core.core?.featureContext;
    if (typeof shared2 !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared2(feature, core, slots);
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

  // client/src/features/seerr/host-details.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Seerr details loaded before Jellyfin Enhanced");
    return host.JellyfinEnhanced;
  }
  var detailsContexts = /* @__PURE__ */ new WeakMap();
  function seerrDetailsContext(JE2) {
    let ctx = detailsContexts.get(JE2);
    if (!ctx) {
      ctx = featureContext("seerr", JE2, {
        internalSlots: ["moreInfoModal", "seerrAsked"],
        internalsObject: () => JE2.internals ?? (JE2.internals = {})
      });
      detailsContexts.set(JE2, ctx);
    }
    return ctx;
  }
  function moreInfoRegistry(JE2) {
    const own = seerrDetailsContext(JE2).own;
    return own.moreInfoModal ?? (own.moreInfoModal = { state: { currentModal: null } });
  }
  function sibling(registry, key) {
    const value = registry[key];
    if (value === void 0) throw new Error(`More Info loader dependency missing: ${key}`);
    return value;
  }
  function translator(JE2) {
    return (key, fallback = "", params) => {
      const text3 = params ? JE2.t?.(key, params) : JE2.t?.(key);
      return text3 || fallback;
    };
  }
  function identityLease(JE2) {
    const host = window;
    return captureOrigin({ JE: JE2, apiClient: () => host.ApiClient }).current;
  }
  var askPage = (JE2) => ({ JE: JE2, own: seerrDetailsContext(JE2).own, lease: () => ({ current: identityLease(JE2) }) });

  // client/src/features/seerr/details/domain/json.ts
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function record(value) {
    return isRecord(value) ? value : null;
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

  // client/src/features/seerr/core/library-item.ts
  function openableItemId(info, is4k = false) {
    const id = is4k ? info?.jellyfinMediaId4k : info?.jellyfinMediaId;
    const hidden = is4k ? info?.jellyfinMediaId4kHidden : info?.jellyfinMediaIdHidden;
    return typeof id === "string" && id !== "" && hidden !== true ? id : null;
  }

  // client/src/features/seerr/details/domain/media.ts
  function tmdbIdOf(details) {
    return num(details.id) ?? idText(details.id) ?? "";
  }
  function anyTitle(details) {
    return filled(details.title) ?? filled(details.name) ?? "";
  }
  function mediaState(details) {
    const info = record(details.mediaInfo) ?? {};
    return {
      status: num(info.status) ?? 1,
      status4k: num(info.status4k) ?? 1,
      downloads: Array.isArray(info.downloadStatus) ? info.downloadStatus : [],
      downloads4k: Array.isArray(info.downloadStatus4k) ? info.downloadStatus4k : [],
      jellyfinId: filled(info.jellyfinMediaId),
      jellyfinId4k: filled(info.jellyfinMediaId4k),
      openId: openableItemId(info),
      openId4k: openableItemId(info, true)
    };
  }
  function requesters(info) {
    const seen = /* @__PURE__ */ new Set();
    const entries = [];
    for (const request of records(record(info)?.requests)) {
      const user = record(request.requestedBy);
      const name = filled(user?.displayName) ?? filled(user?.username);
      if (!name) continue;
      const label = request.is4k ? `${name} (4K)` : name;
      if (seen.has(label)) continue;
      seen.add(label);
      entries.push({ label, avatar: filled(user?.avatar) });
    }
    return entries;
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
  function answerFirst(JE2) {
    const core = JE2.core ?? (JE2.core = {});
    if (core.answerFirst) return core.answerFirst;
    const { press, forget, ...rest } = createAnswerFirst(
      (text3) => {
        JE2.toast?.(escapeHtml(text3), FAILURE_MS, { failed: true });
      },
      (error) => {
        console.error("🪼 Jellyfin Enhanced: after a press:", error);
      },
      (callOff) => JE2.stillSaving?.(callOff)
    );
    JE2.session?.onUserChange?.("answer-first", forget);
    return core.answerFirst = {
      ...rest,
      press(what) {
        JE2.session?.checkNow?.("answer-first");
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
  function translated(JE2, key, fallback, params) {
    const text3 = params ? JE2.t(key, params) : JE2.t(key);
    return text3 && text3 !== key ? text3 : fallback;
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
  function requestErrorText(JE2, error) {
    const status = errorStatus(error);
    if (status === 404) return JE2.t("jellyseerr_btn_user_not_found");
    const { code, message } = errorBody(error);
    if (code && REQUEST_ERROR_CODES.includes(code)) return JE2.t(`jellyseerr_err_${code}`);
    if (message) return message;
    return status === 403 ? JE2.t("jellyseerr_err_no_request_permission") : JE2.t("jellyseerr_btn_error");
  }
  function hasRequestReason(error) {
    const status = errorStatus(error);
    const { code, message } = errorBody(error);
    return status === 404 || status === 403 || !!message || !!code && REQUEST_ERROR_CODES.includes(code);
  }
  function uncertainMessage(JE2) {
    return translated(JE2, "jellyseerr_request_outcome_unknown", "Request status unknown. Check Seerr before requesting again.");
  }

  // client/generated-shared/stub/client/src/features/seerr/core/status.ts
  var shared = /* @__PURE__ */ sharedModule("features/seerr/core/status");
  var export1 = /* @__PURE__ */ sharedExport(shared, "MEDIA");
  var export2 = /* @__PURE__ */ sharedExport(shared, "REQUEST");
  var export4 = /* @__PURE__ */ sharedExport(shared, "effectiveMediaStatus");
  var export9 = /* @__PURE__ */ sharedExport(shared, "isRequestable");

  // client/src/features/seerr/core/ask.ts
  var MEDIA_ASKED = "jellyseerr-media-asked";
  function statusAfter(answer, is4k) {
    const { status, media } = answer ?? {};
    if (status === export2.PENDING) return export1.PENDING;
    if (status === export2.APPROVED) return export1.PROCESSING;
    return Number(is4k ? media?.status4k : media?.status) || export1.PROCESSING;
  }
  var askedOf = (own, mediaType, tmdbId, is4k) => own.seerrAsked?.find((asked) => asked.mediaType === mediaType && asked.is4k === is4k && asked.tmdbId === String(tmdbId));
  var isAsked = (...title) => !!askedOf(...title);
  var isWaiting = (...title) => askedOf(...title)?.waits === true;
  var isUnsure = (error) => classifyFailure(error, true) === "uncertain";
  function tell(asked, step, status) {
    const { mediaType, tmdbId, is4k } = asked;
    document.dispatchEvent(new CustomEvent(MEDIA_ASKED, { detail: { mediaType, tmdbId, is4k, step, status } }));
  }
  function sentence({ JE: JE2 }, { title, mediaType, is4k }, error) {
    const t2 = JE2.t ?? ((key) => key);
    const name = is4k ? `${title} (4K)` : title;
    if (JE2.jellyseerrUI?.isQuotaError?.(error)) {
      void JE2.jellyseerrUI.showQuotaErrorDialog?.(error, mediaType);
      return null;
    }
    if (isUnsure(error)) return `${name}: ${uncertainMessage({ t: t2 })}`;
    const what = t2("jellyseerr_not_requested", { title: name });
    return hasRequestReason(error) ? `${what} ${requestErrorText({ t: t2 }, error)}` : what;
  }
  function follow({ JE: JE2, own }) {
    const all = own.seerrAsked = [];
    JE2.session?.onUserChange?.("seerr-asked", () => {
      for (const former of all.splice(0)) tell(former, "undone");
    });
    return all;
  }
  function askAtOnce(page, ask) {
    const { JE: JE2, own } = page;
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
    answerFirst(JE2).press({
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

  // client/src/core/tmdb-image.ts
  var isSafeTmdbImagePath = (path) => typeof path === "string" && /^\/[\w.-]+\.(?:jpe?g|png|webp|avif|svg)$/i.test(path);
  function tmdbImage(size, path) {
    const file = isSafeTmdbImagePath(path) ? path : "";
    return file && `https://image.tmdb.org/t/p/${size}${file}`;
  }

  // client/src/core/ui/tv-back.ts
  function isTvBackKey(event) {
    const key = "key" in event ? event.key : void 0;
    const code = "keyCode" in event ? event.keyCode : void 0;
    return code !== 229 && (key === "Escape" || key === "BrowserBack" || key === "GoBack" || code === 27 || code === 10009 || code === 461);
  }

  // client/src/features/seerr/details/moreinfo/four-k-popup.ts
  var SPLIT_ARROW_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor"><path fill-rule="evenodd" d="M12.53 16.28a.75.75 0 01-1.06 0l-7.5-7.5a.75.75 0 011.06-1.06L12 14.69l6.97-6.97a.75.75 0 111.06 1.06l-7.5 7.5z" clip-rule="evenodd" /></svg>';
  function silent(event) {
    event.preventDefault();
    event.stopPropagation();
  }
  function attachFourKPopup(arrow, context, fill) {
    let menu = null;
    const close = () => {
      if (!menu) return;
      const focused = menu.contains(document.activeElement);
      menu.remove();
      menu = null;
      document.removeEventListener("click", onDocumentClick, true);
      document.removeEventListener("keydown", onBack, true);
      if (focused) {
        pressOnce();
        arrow.focus();
      }
    };
    const onBack = (event) => {
      if (!isTvBackKey(event)) return;
      const holder = context.modal ?? document.body;
      if (event.target instanceof Node && event.target !== document.body && !holder.contains(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      bridge().core?.ui?.swallowTvBack?.();
      close();
    };
    const onDocumentClick = (event) => {
      if (!menu || !(event.target instanceof Node)) return;
      if (!menu.contains(event.target) && !arrow.contains(event.target)) close();
    };
    context.onDispose(close);
    arrow.addEventListener("click", (event) => {
      silent(event);
      if (!context.current()) return;
      if (menu) {
        close();
        return;
      }
      const opened = document.createElement("div");
      opened.className = "je-4k-popup";
      const option = document.createElement("button");
      option.className = "je-4k-popup-item";
      fill(option, close);
      opened.appendChild(option);
      (context.modal ?? document.body).appendChild(opened);
      const rect = arrow.getBoundingClientRect();
      opened.style.position = "fixed";
      opened.style.left = `${rect.left}px`;
      opened.style.top = `${rect.bottom + 6}px`;
      requestAnimationFrame(() => {
        if (menu === opened) opened.classList.add("show");
      });
      menu = opened;
      document.addEventListener("click", onDocumentClick, true);
      document.addEventListener("keydown", onBack, true);
      pressOnce();
      if (!option.disabled) option.focus();
    });
  }
  function splitButton(label, icon, tmdbId, mediaType, arrowTitle, marked = true) {
    const group = document.createElement("div");
    group.className = "jellyseerr-button-group je-more-info-button-group";
    const main = document.createElement("button");
    main.className = "jellyseerr-request-button jellyseerr-split-main jellyseerr-button-request";
    main.innerHTML = `${icon}<span>${label}</span>`;
    main.dataset.tmdbId = tmdbId;
    main.dataset.mediaType = mediaType;
    const arrow = document.createElement("button");
    arrow.className = "jellyseerr-split-arrow";
    arrow.innerHTML = SPLIT_ARROW_SVG;
    arrow.title = arrowTitle;
    if (marked) {
      arrow.dataset.tmdbId = tmdbId;
      arrow.dataset.toggle4k = "true";
    }
    group.appendChild(main);
    group.appendChild(arrow);
    return { group, main, arrow };
  }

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

  // client/src/features/shared/last-shown.ts
  function isAway(error) {
    const status = errorStatus(error);
    return status === null || status === 408 || status === 429 || status >= 500;
  }
  var ASK_AGAIN = [5e3, 3e4, 12e4];

  // client/src/features/seerr/details/moreinfo/scope.ts
  function createModalScope() {
    const controller = new AbortController();
    const disposers = /* @__PURE__ */ new Set();
    return {
      signal: controller.signal,
      requests: 0,
      onDispose(callback) {
        if (controller.signal.aborted) callback();
        else disposers.add(callback);
      },
      dispose() {
        controller.abort();
        for (const dispose of [...disposers]) dispose();
        disposers.clear();
      }
    };
  }
  function isLive(state2, modal) {
    return modal !== null && state2.currentModal === modal && modal._isClosing !== true;
  }
  function detachedContext() {
    return { live: () => true, current: () => true, signal: new AbortController().signal, onDispose() {
    }, scope: null, modal: null };
  }

  // client/src/features/seerr/details/moreinfo/focus.ts
  var FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
  function focusFirstAction(modal) {
    if (modal.querySelector(".je-phone, .je-tv-clip")) return;
    (modal.querySelector(".je-more-info-actions button:not([disabled])") ?? modal.querySelector(".modal-close"))?.focus();
  }
  function leaveFocus(modal) {
    if (modal.querySelector(".je-phone, .je-tv-clip")) return;
    const close = bridge().core?.ui?.isTvLayout?.() ? modal.querySelector(".modal-close") : null;
    (close ?? modal).focus({ preventScroll: true });
  }
  var kindOf = (control) => `${control.classList[0] ?? ""} ${control.dataset.request4k ?? ""}`;
  function holdFocus(modal) {
    const held = document.activeElement;
    if (!(held instanceof HTMLElement) || held === modal || !modal.contains(held)) return () => false;
    const kind = kindOf(held);
    const alike = () => Array.from(modal.querySelectorAll(FOCUSABLE)).filter((control) => kindOf(control) === kind);
    const nth = alike().indexOf(held);
    return () => {
      if (document.activeElement === held) return true;
      const again = alike()[nth];
      if (again) again.focus({ preventScroll: true });
      else leaveFocus(modal);
      return true;
    };
  }

  // client/src/features/seerr/details/moreinfo/actions-entry.ts
  var JE = bridge();
  var internal = moreInfoRegistry(JE);
  var { state } = internal;
  var t = translator(JE);
  var DOWNLOAD_ICON = '<span class="material-icons" aria-hidden="true">download</span>';
  var requestIcon = () => JE.jellyseerrUI?.icons?.request || DOWNLOAD_ICON;
  var FOUR_K_LABEL = "Request in 4K";
  var may = (mediaType, is4k = false) => JE.jellyseerrAPI?.mayRequest?.(mediaType, is4k) !== false;
  var fourKOn = (mediaType) => !!(mediaType === "tv" ? JE.pluginConfig?.JellyseerrEnable4KTvRequests : JE.pluginConfig?.JellyseerrEnable4KRequests);
  function requestMovie(details, is4k, context) {
    const api = JE.jellyseerrAPI;
    const id = tmdbIdOf(details), title = anyTitle(details);
    if (!context.current() || !api || isAsked(seerrDetailsContext(JE).own, "movie", id, is4k)) return;
    if (api.shouldShowAdvanced()) {
      JE.jellyseerrUI?.showMovieRequestModal?.(id, title, details, is4k);
      return;
    }
    const { scope } = context;
    if (scope) scope.requests++;
    askAtOnce(askPage(JE), {
      mediaType: "movie",
      tmdbId: id,
      is4k,
      title,
      send: () => api.requestMedia(id, "movie", {}, is4k, details),
      settled() {
        if (scope) scope.requests--;
      }
    });
  }
  function movieRequestButton(details, label, is4k, context, existing) {
    const button = existing ?? document.createElement("button");
    if (!existing) {
      button.className = "jellyseerr-request-button jellyseerr-button-request";
      button.innerHTML = `${requestIcon()}<span>${escapeHtml(label)}</span>`;
    }
    if (isWaiting(seerrDetailsContext(JE).own, "movie", tmdbIdOf(details), is4k)) {
      button.disabled = true;
      button.innerHTML = `<span>${escapeHtml(t("jellyseerr_btn_requesting"))}</span><span class="jellyseerr-button-spinner"></span>`;
    }
    button.addEventListener("click", (event) => {
      silent(event);
      requestMovie(details, is4k, context);
    });
    return button;
  }
  function buildSingle4kButton(rawDetails, context = detachedContext()) {
    const button = movieRequestButton(record(rawDetails) ?? {}, t("jellyseerr_btn_request_4k", FOUR_K_LABEL), true, context);
    button.dataset.request4k = "true";
    return button;
  }
  function fillMovie4kOption(option, details, context, close) {
    const seerrStatus = JE.seerrStatus;
    if (!seerrStatus) return;
    const display = seerrStatus.resolve4kDisplayStatus(record(details.mediaInfo));
    const { AVAILABLE, PENDING, PROCESSING, REQUESTED, BLOCKED } = seerrStatus.DISPLAY;
    const requestLabel = t("jellyseerr_btn_request_4k", FOUR_K_LABEL);
    option.textContent = requestLabel;
    if (display === AVAILABLE) {
      option.textContent = `4K ${t("jellyseerr_btn_available", "Available")}`;
      option.disabled = true;
      option.classList.add("je-4k-available");
    } else if (display === PENDING || display === REQUESTED || display === PROCESSING) {
      option.textContent = `4K ${display === PROCESSING ? t("jellyseerr_btn_processing", "Processing") : t("jellyseerr_btn_requested", "Requested")}`;
      option.disabled = true;
      option.classList.add(display === PROCESSING ? "je-4k-processing" : "je-4k-pending");
    } else if (display === BLOCKED) {
      option.textContent = t("jellyseerr_btn_blocklisted", "Blocklisted");
      option.disabled = true;
      option.classList.add("je-4k-blocklisted");
    } else {
      option.classList.add("je-4k-request");
      option.addEventListener("click", (event) => {
        silent(event);
        close();
        requestMovie(details, true, context);
      });
    }
  }
  function buildMovieActions(rawDetails, show4k, context = detachedContext()) {
    const details = record(rawDetails) ?? {};
    const media = mediaState(details);
    const seerrStatus = JE.seerrStatus;
    if (!seerrStatus?.isRequestable(seerrStatus.effectiveMediaStatus(media.status, media.jellyfinId), media.downloads.length > 0)) return null;
    const container = document.createElement("div");
    container.className = "je-more-info-actions-row";
    const label = t("jellyseerr_btn_request");
    if (!show4k) {
      container.appendChild(movieRequestButton(details, label, false, context));
      return container;
    }
    const { group, main, arrow } = splitButton(escapeHtml(label), requestIcon(), idText(details.id) ?? "", "movie", t("jellyseerr_btn_request_4k", FOUR_K_LABEL));
    movieRequestButton(details, label, false, context, main);
    attachFourKPopup(arrow, context, (option, close) => fillMovie4kOption(option, details, context, close));
    container.appendChild(group);
    return container;
  }
  function withAsked(details, mediaType) {
    const { own } = seerrDetailsContext(JE), changed = {}, info = record(details.mediaInfo);
    for (const is4k of [false, true]) {
      const copy = is4k ? "status4k" : "status";
      const status = export4(num(info?.[copy]), info?.[is4k ? "jellyfinMediaId4k" : "jellyfinMediaId"]);
      if (isAsked(own, mediaType, tmdbIdOf(details), is4k) && !isWaiting(own, mediaType, tmdbIdOf(details), is4k) && export9(status)) changed[copy] = export1.PROCESSING;
    }
    return Object.keys(changed).length ? { ...details, mediaInfo: { ...info, ...changed } } : details;
  }
  var quotaRenderToken = 0;
  async function maybeRenderMoreInfoQuotaChip(mount, mediaType, context = detachedContext()) {
    if (!mount) return;
    const token = String(++quotaRenderToken);
    mount.dataset.quotaRenderToken = token;
    await JE.jellyseerrUI?.showQuotaLine?.(mount, mediaType, () => context.current() && mount.dataset.quotaRenderToken === token, "je-more-info-quota-chip");
  }
  function renderRequestedBy(mount, info) {
    if (!mount) return;
    const entries = requesters(info);
    if (entries.length === 0) return;
    const wrapper = document.createElement("div");
    wrapper.className = "je-requested-by-row";
    const label = document.createElement("span");
    label.className = "je-requested-by-label";
    label.textContent = t("jellyseerr_modal_requested_by", "Requested by");
    wrapper.appendChild(label);
    for (const entry of entries) {
      const item = document.createElement("span");
      item.className = "je-requested-by-item";
      const source = avatarSource(entry.avatar);
      if (source) {
        const image = document.createElement("img");
        image.className = "je-request-avatar";
        image.setAttribute("data-avatar-src", source);
        image.alt = "";
        image.loading = "lazy";
        image.style.display = "none";
        image.addEventListener("error", () => {
          image.style.display = "none";
        });
        item.appendChild(image);
      }
      const name = document.createElement("span");
      name.className = "je-requested-by-name";
      name.textContent = entry.label;
      item.appendChild(name);
      wrapper.appendChild(item);
    }
    mount.appendChild(wrapper);
    JE.helpers?.hydrateAvatarImages?.(mount);
  }
  function renderChips(mount, media) {
    const seerrStatus = JE.seerrStatus;
    if (!mount || !seerrStatus) return;
    const chip = (is4k) => sibling(internal, "buildStatusChip")(media.status, media.status4k, media.downloads, media.downloads4k, media.openId, media.openId4k, is4k);
    const normal = seerrStatus.hasStatus(media.status);
    if (normal) mount.appendChild(chip(false));
    if (seerrStatus.hasStatus(media.status4k)) {
      const chip4k = chip(true);
      if (normal) chip4k.style.marginLeft = "0.5em";
      mount.appendChild(chip4k);
    }
  }
  var renders = /* @__PURE__ */ new WeakMap();
  function beginRender(modal) {
    const previous = renders.get(modal);
    previous?.dispose();
    const render = createModalScope();
    renders.set(modal, render);
    const scope = modal._scope ?? null;
    if (!previous) scope?.onDispose(() => renders.get(modal)?.dispose());
    const sameAccount = identityLease(JE);
    const live = () => isLive(state, modal) && sameAccount();
    return {
      live,
      current: () => live() && !render.signal.aborted,
      signal: render.signal,
      onDispose: render.onDispose,
      scope,
      modal
    };
  }
  function renderMovieActions(details, media, mount, context) {
    const seerrStatus = JE.seerrStatus;
    if (!seerrStatus) return;
    const canRequest = may("movie") && seerrStatus.isRequestable(seerrStatus.effectiveMediaStatus(media.status, media.jellyfinId), media.downloads.length > 0);
    const free4k = seerrStatus.isRequestable(seerrStatus.effectiveMediaStatus(media.status4k, media.jellyfinId4k), media.downloads4k.length > 0);
    const show4k = fourKOn("movie") && (may("movie", true) || !free4k);
    if (!canRequest) {
      if (show4k && free4k && mount) {
        mount.appendChild(buildSingle4kButton(details, context));
        void maybeRenderMoreInfoQuotaChip(mount, "movie", context);
      }
      return;
    }
    const actions = buildMovieActions(details, show4k, context);
    if (actions && mount) mount.appendChild(actions);
    void maybeRenderMoreInfoQuotaChip(mount, "movie", context);
  }
  function renderTvActions(details, media, mount, context) {
    const seerrStatus = JE.seerrStatus;
    if (!seerrStatus) return;
    const effective = seerrStatus.effectiveMediaStatus(media.status, media.jellyfinId);
    const effective4k = seerrStatus.effectiveMediaStatus(media.status4k, media.jellyfinId4k);
    const canRequest4k = seerrStatus.isRequestable(effective4k, media.downloads4k.length > 0);
    const show4k = fourKOn("tv") && (may("tv", true) || !canRequest4k);
    const append = (actions) => {
      if (actions && mount) mount.appendChild(actions);
      void maybeRenderMoreInfoQuotaChip(mount, "tv", context);
    };
    if (!may("tv")) {
      if (show4k && canRequest4k) append(sibling(internal, "buildSingleTv4kButton")(details, context));
      return;
    }
    if (seerrStatus.isRequestable(effective, media.downloads.length > 0)) {
      append(sibling(internal, "buildTvActions")(details, show4k, context));
      return;
    }
    if (!seerrStatus.hasStatus(media.status) && !seerrStatus.hasStatus(media.status4k)) {
      append(sibling(internal, "buildTvActions")(details, false, context));
      return;
    }
    if (!mount) return;
    const target = mount;
    let timer;
    let fallback4k = false;
    context.onDispose(() => clearTimeout(timer));
    const showFallback4k = () => {
      if (!show4k || !canRequest4k || fallback4k) return;
      fallback4k = true;
      append(sibling(internal, "buildSingleTv4kButton")(details, context));
    };
    async function checkSeasons(times) {
      if (!context.current()) return;
      try {
        const unrequested = await sibling(internal, "checkForUnrequestedSeasons")(details, context.signal, { throwOnError: true });
        if (!context.current()) return;
        if (unrequested) {
          const focused = fallback4k && target.contains(document.activeElement);
          if (fallback4k) target.innerHTML = "";
          append(sibling(internal, "buildTvRequestMoreButton")(details, show4k, canRequest4k, context));
          if (focused) target.querySelector("button")?.focus();
        } else {
          showFallback4k();
        }
      } catch (error) {
        if (!context.current()) return;
        console.error("[More Info Modal] Error checking unrequested seasons:", error);
        showFallback4k();
        if (times < ASK_AGAIN.length && isAway(error)) {
          timer = window.setTimeout(() => {
            void checkSeasons(times + 1);
          }, ASK_AGAIN[times]);
        }
      }
    }
    void checkSeasons(0);
  }
  function renderActions(rawDetails, mediaType, modal = state.currentModal, giveBack) {
    if (!isLive(state, modal) || !modal || !isRecord(rawDetails)) return;
    const nowhere = !giveBack && document.activeElement === document.body, back = giveBack ?? holdFocus(modal);
    drawActions(rawDetails, mediaType, modal);
    if (!back() && nowhere && JE.core?.ui?.isTvLayout?.()) leaveFocus(modal);
  }
  function showAsked(details, mediaType, modal) {
    renders.get(modal)?.dispose();
    const chips = modal.querySelector('[data-mount="je-status-chip"]');
    if (chips) chips.innerHTML = "";
    renderChips(chips, mediaState(withAsked(details, mediaType)));
    const active = document.activeElement;
    let held = active === document.body;
    for (const button of modal.querySelectorAll('[data-mount="je-actions"] button')) {
      held || (held = button === active);
      button.disabled = true;
    }
    if (held && JE.core?.ui?.isTvLayout?.()) focusFirstAction(modal);
  }
  function drawActions(own, mediaType, modal) {
    const rawDetails = withAsked(own, mediaType);
    const mountOf = (name) => modal.querySelector(`[data-mount="${name}"]`);
    const actions = mountOf("je-actions");
    const chips = mountOf("je-status-chip");
    const downloads = mountOf("je-downloads");
    const secondary = mountOf("je-secondary-actions");
    const requestedBy = mountOf("je-requested-by");
    for (const mount of [actions, chips, downloads, secondary, requestedBy]) if (mount) mount.innerHTML = "";
    const context = beginRender(modal);
    renderRequestedBy(requestedBy, rawDetails.mediaInfo);
    seerrDetailsContext(JE).peer("spoilerBlur")?.appendSeerrToggle?.(secondary, rawDetails, mediaType, context.onDispose);
    const media = mediaState(rawDetails);
    renderChips(chips, media);
    const bars = sibling(internal, "buildDownloadBars")(media.downloads, media.downloads4k);
    if (bars && downloads) downloads.appendChild(bars);
    if (mediaType === "movie") renderMovieActions(rawDetails, media, actions, context);
    else renderTvActions(rawDetails, media, actions, context);
  }
  function renderOpening(details, modal) {
    renderChips(modal.querySelector('[data-mount="je-status-chip"]'), mediaState(details));
    const poster = modal.querySelector(".header-poster img");
    if (poster) {
      [poster.width, poster.height, poster.style.height] = [2, 3, "auto"];
      poster.style.backgroundSize = "cover";
      poster.style.backgroundImage = `url("${tmdbImage("w400", details.posterPath)}")`;
    }
    const actions = modal.querySelector('[data-mount="je-actions"]'), type = modal.dataset.mediaType === "tv" ? "tv" : "movie";
    if (actions && (may(type) || fourKOn(type) && may(type, true))) actions.innerHTML = '<span class="je-skel-badge" style="width:9em;height:2.6em"></span>';
  }
  internal.renderOpening = renderOpening;
  internal.buildSingle4kButton = buildSingle4kButton;
  internal.buildMovieActions = buildMovieActions;
  internal.showAsked = showAsked;
  internal.maybeRenderMoreInfoQuotaChip = maybeRenderMoreInfoQuotaChip;
  internal.renderActions = renderActions;
})();
})();
//# sourceMappingURL=more-info-modal-actions.js.map
