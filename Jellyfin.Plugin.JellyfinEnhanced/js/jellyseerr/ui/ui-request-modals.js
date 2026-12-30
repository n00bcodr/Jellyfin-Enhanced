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

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE, feature) {
    let started = false;
    return JE.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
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
  var export0 = /* @__PURE__ */ sharedExport(shared, "DISPLAY");
  var export1 = /* @__PURE__ */ sharedExport(shared, "MEDIA");
  var export2 = /* @__PURE__ */ sharedExport(shared, "REQUEST");
  var export6 = /* @__PURE__ */ sharedExport(shared, "getButtonConfig");
  var export9 = /* @__PURE__ */ sharedExport(shared, "isRequestable");
  var export11 = /* @__PURE__ */ sharedExport(shared, "resolveDisplayStatus");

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
  var export3 = /* @__PURE__ */ sharedExport(shared2, "decodeCollectionParts");
  var export23 = /* @__PURE__ */ sharedExport(shared2, "isRecord");
  var export24 = /* @__PURE__ */ sharedExport(shared2, "isString");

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

  // client/src/core/tmdb-image.ts
  var isSafeTmdbImagePath = (path) => typeof path === "string" && /^\/[\w.-]+\.(?:jpe?g|png|webp|avif|svg)$/i.test(path);
  function tmdbImage(size, path) {
    const file = isSafeTmdbImagePath(path) ? path : "";
    return file && `https://image.tmdb.org/t/p/${size}${file}`;
  }

  // client/src/features/seerr/core/ui/request-modals.ts
  var ROW_CLASSES = {
    [export0.AVAILABLE]: "available",
    [export0.AVAILABLE_UPDATING]: "available",
    [export0.PARTIAL]: "partially-available",
    [export0.PROCESSING]: "processing",
    [export0.REQUESTED]: "pending",
    [export0.PENDING]: "pending",
    [export0.BLOCKED]: "blocked"
  };
  function installRequestModals(host) {
    const { JE } = host;
    if (!firstInstall(JE, "ui-request-modals")) return;
    const ui = JE.jellyseerrUI || (JE.jellyseerrUI = {});
    const internals = groupInternals(JE);
    const posterNotFound = () => JE.cdn?.url?.("ibb", "fdbkXQdP/jellyseerr-poster-not-found.png") ?? "";
    const showUser = () => !!JE.jellyseerrAPI?.canSetRequestUser?.();
    function addQuotaChip(modalElement, mediaType) {
      const body = modalElement.querySelector(".jellyseerr-modal-body");
      if (body instanceof HTMLElement) void internals.showQuotaLine?.(body, mediaType, () => true);
    }
    let openMovie = null;
    const refused = /* @__PURE__ */ new Map();
    JE.session?.onUserChange?.("seerr-refused-movie", () => {
      refused.clear();
    });
    function onAsked(event) {
      const { mediaType, tmdbId, is4k, step } = event.detail, movie = `${tmdbId}:${is4k}`;
      const former = refused.get(movie)?.requestedFor;
      if (step !== "asked" || mediaType !== "movie" || !former || JE.jellyseerrAPI?.shouldShowAdvanced() !== false) return;
      refused.delete(movie);
      JE.jellyseerrModal?.sayOwnRequest?.(former.name);
    }
    liveFeature(JE, {
      name: "seerr-refused-movies",
      config: ["JellyseerrEnabled"],
      enabled: () => JE.pluginConfig?.JellyseerrEnabled !== false,
      start(undo) {
        document.addEventListener(MEDIA_ASKED, onAsked);
        undo(() => {
          document.removeEventListener(MEDIA_ASKED, onAsked);
        });
      }
    })();
    async function showMovieRequestModal(tmdbId, title, searchResultItem, is4k = false) {
      const modal = JE.jellyseerrModal;
      const api = JE.jellyseerrAPI;
      if (!modal || !api) return;
      const movie = `${tmdbId}:${is4k}`;
      if (openMovie === movie) return;
      const origin = captureOrigin(host);
      const backdropPath = export23(searchResultItem) && export24(searchResultItem.backdropPath) ? searchResultItem.backdropPath : null;
      dialogTurn(JE);
      const { modalElement, show } = modal.create({
        title: JE.t("jellyseerr_modal_title_movie"),
        subtitle: title,
        bodyHtml: autoApproveNotice(JE, escapeHtml, "movie", is4k) + modal.createAdvancedOptionsHTML("movie", { showUser: showUser() }),
        backdropPath,
        onClose: () => {
          if (openMovie === movie) openMovie = null;
        },
        onSave: (modalEl, _button, closeFn) => {
          const settings = readAdvancedOptions(modalEl, "movie");
          if (!settings) {
            JE.toast?.(JE.t("jellyseerr_modal_toast_options_missing"), 3e3);
            return;
          }
          const former = { ...settings, server: chosenServer(modalEl, "movie") };
          closeFn();
          if (!origin.current()) return;
          refused.delete(movie);
          askAtOnce(askPage(host), {
            mediaType: "movie",
            tmdbId,
            is4k,
            title,
            send: () => api.requestMedia(tmdbId, "movie", settings, is4k, searchResultItem),
            settled(made) {
              if (!made) refused.set(movie, former);
            }
          });
        }
      });
      openMovie = movie;
      show();
      addQuotaChip(modalElement, "movie");
      const data = await api.fetchAdvancedRequestData("movie").catch((error) => {
        console.error(`${LOG_UI} Failed to load advanced options:`, error);
        if (origin.current()) JE.toast?.(JE.t("jellyseerr_err_load_server_options"), 3e3, { failed: true });
        return null;
      });
      if (origin.current()) modal.populateAdvancedOptions(modalElement, data, "movie", is4k, refused.get(movie) ?? null);
    }
    function askForCollection(parts, selected, settings, notTaken) {
      const origin = captureOrigin(host), page = askPage(host), api = JE.jellyseerrAPI;
      if (!api) return;
      const partById = new Map(parts.map((part) => [part.id, part]));
      let last = Promise.resolve(), left = selected.length;
      let made = 0, failures = 0, uncertain = 0, quotaHit = null, reason = "";
      let unsent = selected.length;
      const stay = (event) => {
        event.preventDefault();
        event.returnValue = "";
      };
      window.addEventListener("beforeunload", stay);
      const tellAll = async () => {
        let text3 = JE.t("jellyseerr_toast_collection_requested_count", { success: made, count: selected.length });
        if (failures > 0) text3 += " " + JE.t("jellyseerr_toast_collection_failed_count", { count: failures });
        if (reason) text3 += " " + escapeHtml(reason);
        if (uncertain > 0) {
          text3 += " " + translated(JE, "jellyseerr_toast_collection_uncertain_count", `${uncertain} with unknown status (check Seerr before requesting again)`, { count: uncertain });
        }
        JE.toast?.(text3, 4e3, { failed: failures + uncertain > 0 });
        if (quotaHit) await ui.showQuotaErrorDialog?.(quotaHit, "movie");
      };
      if (selected.length > 1) JE.toast?.(JE.t("jellyseerr_toast_collection_requesting", { count: selected.length }), 4e3);
      for (const id of selected) {
        const film = `${id}:false`, former = settings.requestedFor && refused.get(film);
        if (former) refused.delete(film);
        const part = partById.get(id), turn = last.catch(() => void 0);
        const answer = last = turn.then(() => {
          if (--unsent === 0) window.removeEventListener("beforeunload", stay);
          if (quotaHit || !origin.current()) throw new RequestNotSentError("identity-changed", "Not sent");
          return api.requestMedia(id, "movie", settings, false, part);
        });
        answer.then(() => {
          made++;
        }, (error) => {
          if (former && origin.current()) refused.set(film, former);
          if (quotaHit || !origin.current()) return;
          notTaken();
          if (ui.isQuotaError?.(error)) {
            quotaHit = error;
            return;
          }
          if (classifyFailure(error, true) === "uncertain") uncertain++;
          else failures++;
          if (["request_as_unknown", "folder_unknown"].includes(String(errorBody(error).code))) reason = requestErrorText(JE, error);
          console.error(`Failed to request movie ${id}:`, error);
        }).then(() => {
          if (--left === 0 && origin.current()) void tellAll();
        }).catch(() => void 0);
        askAtOnce(page, { mediaType: "movie", tmdbId: id, is4k: false, title: part?.title ?? "", turn: id === selected[0] ? void 0 : turn, send: () => answer, failed() {
        } });
      }
    }
    async function showCollectionRequestModal(collectionId, collectionName) {
      const modal = JE.jellyseerrModal;
      const api = JE.jellyseerrAPI;
      if (!modal || !api) return;
      const collection = `collection:${collectionId}`;
      const origin = captureOrigin(host);
      const myTurn = dialogTurn(JE);
      const label = (key, fallback) => JE.t(key) || fallback;
      const mayRequest = api.mayRequest?.("movie") !== false;
      const dialogTitle = mayRequest ? label("jellyseerr_modal_request_collection", "Request Collection") : label("jellyseerr_card_badge_collection", "Collection");
      const buttonText = label("jellyseerr_modal_request_selected_movies", "Request Selected Movies");
      const notRequested = label(JE.translationsFromEnglish?.has("jellyseerr_movie_status_not_requested") ? "jellyseerr_season_status_not_requested" : "jellyseerr_movie_status_not_requested", "Not Requested");
      let closed = false;
      const standIn = modal.create({
        title: dialogTitle,
        subtitle: collectionName,
        bodyHtml: "",
        buttonText,
        loading: true,
        onSave: mayRequest ? () => {
        } : void 0,
        onClose: () => {
          closed = true;
        }
      });
      standIn.show();
      const showAdvanced = mayRequest && api.shouldShowAdvanced();
      const advancedData = showAdvanced ? api.fetchAdvancedRequestData("movie") : null;
      advancedData?.catch(() => void 0);
      const withRequests = api.requestsFromNow?.();
      let details;
      try {
        details = await api.fetchCollectionDetails(collectionId);
      } catch {
        details = null;
      }
      if (closed || !myTurn() || !origin.current()) {
        standIn.close?.();
        return;
      }
      if (!export23(details)) {
        standIn.close?.();
        JE.toast?.(JE.t("jellyseerr_toast_collection_fetch_failed"), 4e3, { failed: true });
        return;
      }
      const read = export3(details), parts = withRequests?.(read) ?? read;
      if (parts.length === 0) {
        standIn.close?.();
        JE.toast?.(JE.t("jellyseerr_toast_no_movies_in_collection"), 4e3);
        return;
      }
      const { own } = askPage(host);
      const stateOf = (movie) => {
        const hasActiveDownloads = (movie.mediaInfo?.downloadStatus?.length ?? 0) > 0;
        const status = isAsked(own, "movie", movie.id, false) ? export1.PROCESSING : movie.mediaInfo?.status;
        return { status, hasActiveDownloads, requestable: export9(status, hasActiveDownloads) };
      };
      const before = refused.get(collection)?.films, films = parts.some((movie) => before?.includes(movie.id) && stateOf(movie).requestable) ? before : void 0;
      const rows = parts.map((movie) => {
        const { status, hasActiveDownloads, requestable } = stateOf(movie);
        const display = export11(status, hasActiveDownloads);
        const statusClass = requestable ? "not-requested" : ROW_CLASSES[display] ?? "not-requested";
        const statusText = requestable ? notRequested : isWaiting(own, "movie", movie.id, false) ? label("jellyseerr_btn_requesting", "Requesting") : JE.t(export6(display).labelKey);
        const year = movie.releaseDate ? Number(String(movie.releaseDate).slice(0, 4)) : NaN;
        const poster = tmdbImage("w92", movie.posterPath) || posterNotFound();
        return `
                <div class="jellyseerr-collection-movie-row${mayRequest ? "" : ' focusable" tabindex="0" style="grid-template-columns: 46px 1fr auto'}">
                    ${mayRequest ? `<input type="checkbox"
                           class="jellyseerr-collection-checkbox"
                           id="movie-${escapeHtml(movie.id)}"
                           data-tmdb-id="${escapeHtml(movie.id)}"
                           ${!requestable ? "disabled" : !films || films.includes(movie.id) ? "checked" : ""}>` : ""}
                    <img referrerpolicy="no-referrer" src="${escapeHtml(poster)}" alt="${escapeHtml(movie.title ?? "")}" class="jellyseerr-collection-movie-poster">
                    <label class="jellyseerr-collection-movie-details" for="movie-${escapeHtml(movie.id)}">
                        <span class="title">${escapeHtml(movie.title ?? "")}</span>
                        <span class="year">${escapeHtml(Number.isNaN(year) ? "" : year)}</span>
                    </label>
                    <div class="jellyseerr-season-status jellyseerr-season-status-${escapeHtml(statusClass)}">${escapeHtml(statusText)}</div>
                </div>
            `;
      }).join("");
      const bodyHtml = `
            ${mayRequest ? autoApproveNotice(JE, escapeHtml, "movie", false) : ""}
            <div class="jellyseerr-collection-list" style="max-height: 600px; overflow-y: auto;">
                ${mayRequest ? `<div class="jellyseerr-collection-header-row">
                    <input type="checkbox" class="jellyseerr-collection-checkbox" id="jellyseerr-select-all-movies">
                    <label class="jellyseerr-collection-header-label" for="jellyseerr-select-all-movies">${label("jellyseerr_select_all_movies", "Select All")}</label>
                    <div></div>
                    <div></div>
                </div>` : ""}
                ${rows}
            </div>
            ${showAdvanced ? modal.createAdvancedOptionsHTML("movie", { showUser: showUser() }) : ""}
        `;
      const backdrop = export24(details.backdrop_path) && details.backdrop_path ? details.backdrop_path : export24(details.backdropPath) ? details.backdropPath : null;
      const instance = modal.create({
        title: dialogTitle,
        subtitle: collectionName,
        bodyHtml,
        backdropPath: backdrop,
        buttonText,
        onClose: () => {
          closed = true;
        },
        onSave: !mayRequest ? void 0 : (modalEl, _button, closeFn) => {
          if (!origin.current()) {
            closeFn();
            return;
          }
          const chosen = readAdvancedOptions(modalEl, "movie");
          if (!chosen) {
            JE.toast?.(label("jellyseerr_modal_toast_options_missing", "Please select all options"), 3e3);
            return;
          }
          const selected = [...new Set(Array.from(modalEl.querySelectorAll(".jellyseerr-collection-movie-row .jellyseerr-collection-checkbox:checked:not(:disabled)")).map((checkbox) => parseInt(checkbox.dataset.tmdbId || "", 10)).filter((id) => Number.isInteger(id) && id > 0))];
          if (selected.length === 0) {
            JE.toast?.(label("jellyseerr_modal_toast_select_movie", "Please select at least one movie"), 3e3);
            return;
          }
          const former2 = { ...chosen, server: chosenServer(modalEl, "movie"), films: selected };
          closeFn();
          refused.delete(collection);
          askForCollection(parts, selected, chosen, () => {
            refused.set(collection, former2);
          });
        }
      });
      instance.show(standIn);
      const former = refused.get(collection)?.requestedFor;
      if (!showAdvanced && former) modal.sayOwnRequest?.(former.name);
      const options = advancedData?.catch((error) => {
        console.error("Failed to load advanced options:", error);
        if (!closed && origin.current()) JE.toast?.(JE.t("jellyseerr_err_load_server_options"), 3e3, { failed: true });
        return null;
      }).then((data) => {
        if (origin.current()) modal.populateAdvancedOptions(instance.modalElement, data, "movie", false, refused.get(collection) ?? null);
      });
      const selectAll = instance.modalElement.querySelector("#jellyseerr-select-all-movies");
      const list = instance.modalElement.querySelector(".jellyseerr-collection-list");
      if (!(selectAll instanceof HTMLInputElement) || !list) return;
      const rowBoxes = (checked) => list.querySelectorAll(`.jellyseerr-collection-movie-row .jellyseerr-collection-checkbox:not(:disabled)${checked ? ":checked" : ""}`);
      const updateSelectAllState = () => {
        const all = rowBoxes(false).length;
        const checked = rowBoxes(true).length;
        selectAll.checked = checked > 0 && checked === all;
        selectAll.indeterminate = checked > 0 && checked < all;
      };
      selectAll.addEventListener("change", () => {
        for (const box of rowBoxes(false)) box.checked = selectAll.checked;
      });
      list.addEventListener("change", (event) => {
        const target = event.target;
        if (target instanceof HTMLElement && target.classList.contains("jellyseerr-collection-checkbox") && target.id !== "jellyseerr-select-all-movies") updateSelectAllState();
      });
      updateSelectAllState();
      await options;
    }
    ui.showMovieRequestModal = showMovieRequestModal;
    ui.showCollectionRequestModal = showCollectionRequestModal;
  }

  // client/src/features/seerr/core/ui/request-modals-entry.ts
  installRequestModals(seerrCoreHost());
})();
})();
//# sourceMappingURL=ui-request-modals.js.map
