(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function featureContext(feature, core2, slots) {
    const shared = core2.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core2, slots);
  }

  // client/src/features/arr-search/host.ts
  function arrSearchHost() {
    var _a;
    const JE2 = window.JellyfinEnhanced;
    if (!JE2) throw new Error("arr Search loaded before Jellyfin Enhanced");
    const ctx2 = featureContext("arr-search", JE2, {
      internalSlots: ["arrSearch"],
      internalsObject: () => JE2.internals ?? (JE2.internals = {})
    });
    return { JE: JE2, ctx: ctx2, registry: (_a = ctx2.own).arrSearch ?? (_a.arrSearch = {}) };
  }
  var LOG = "🪼 Jellyfin Enhanced [arr Search]:";

  // client/src/features/arr-search/decode.ts
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  var text = (value) => typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
  var textOrNull = (value) => text(value) || null;
  function number(value) {
    if (value === null || value === void 0 || value === "" || typeof value === "boolean") return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  var strings = (value) => Array.isArray(value) ? value.filter((entry) => typeof entry === "string" && entry.trim() !== "") : [];
  var list = (value, decode) => Array.isArray(value) ? value.filter(isRecord).map(decode) : [];
  var service = (value) => value === "sonarr" || value === "radarr" ? value : null;
  var KINDS = ["movie", "series", "season", "episode", "unknown"];
  var instanceRef = (value) => ({ instanceName: text(value.instanceName), revision: textOrNull(value.revision) });
  var instanceError = (value) => ({ ...instanceRef(value), reason: text(value.reason) });
  function target(value) {
    return {
      ...instanceRef(value),
      service: service(value.service),
      monitored: value.monitored === true,
      hasFile: value.hasFile === true,
      episodeFileCount: number(value.episodeFileCount),
      episodeCount: number(value.episodeCount)
    };
  }
  function decodeContext(value) {
    if (!isRecord(value) || typeof value.kind !== "string") return null;
    return {
      kind: KINDS.find((kind) => kind === value.kind) ?? "unknown",
      service: service(value.service),
      name: text(value.name),
      seasonNumber: number(value.seasonNumber),
      episodeNumber: number(value.episodeNumber),
      hasIdentity: value.hasIdentity !== false,
      serviceConfigured: value.serviceConfigured !== false,
      supportsInteractive: value.supportsInteractive !== false,
      canManage: value.canManage === true,
      resolutionComplete: value.resolutionComplete !== false,
      targets: list(value.targets, target),
      addableInstances: strings(value.addableInstances),
      errors: list(value.errors, instanceError)
    };
  }
  function decodeDispatch(value) {
    if (!isRecord(value) || !Array.isArray(value.dispatched) || !Array.isArray(value.errors)) return null;
    return {
      dispatched: list(value.dispatched, (entry) => ({ instanceName: text(entry.instanceName) })),
      errors: list(value.errors, (entry) => ({ ...instanceError(entry), outcomeUnknown: entry.outcomeUnknown === true, code: textOrNull(entry.code) }))
    };
  }
  var isAcknowledged = (value) => isRecord(value) && value.ok === true;
  function release(value) {
    return {
      key: text(value.key),
      title: text(value.title),
      indexer: text(value.indexer),
      quality: text(value.quality),
      protocol: text(value.protocol),
      releaseGroup: text(value.releaseGroup),
      size: number(value.size),
      ageHours: number(value.ageHours),
      seeders: number(value.seeders),
      leechers: number(value.leechers),
      customFormatScore: number(value.customFormatScore) ?? 0,
      rejections: strings(value.rejections),
      languages: strings(value.languages)
    };
  }
  function decodeReleases(value) {
    if (!isRecord(value)) return null;
    const error = textOrNull(value.error);
    if (!Array.isArray(value.releases) && !error) return null;
    return { releases: list(value.releases, release), error, truncated: value.truncated === true };
  }
  function decodeAddOptions(value) {
    if (!isRecord(value)) return null;
    const error = textOrNull(value.error);
    if (!error && (!Array.isArray(value.qualityProfiles) || !Array.isArray(value.rootFolders))) return null;
    return {
      service: service(value.service),
      revision: textOrNull(value.revision),
      qualityProfiles: list(value.qualityProfiles, (entry) => ({ id: number(entry.id) ?? 0, name: text(entry.name) })).filter((profile) => profile.id !== 0),
      rootFolders: list(value.rootFolders, (entry) => ({ path: text(entry.path), freeSpace: number(entry.freeSpace) })).filter((folder) => folder.path !== ""),
      minimumAvailabilityOptions: strings(value.minimumAvailabilityOptions),
      error
    };
  }
  function queueRow(value) {
    return {
      ...instanceRef(value),
      service: service(value.service),
      status: text(value.status),
      // Only a number the server reported is a progress: nothing is made up from another type.
      progress: typeof value.progress === "number" && Number.isFinite(value.progress) ? value.progress : null,
      timeRemaining: textOrNull(value.timeRemaining),
      seasonNumber: number(value.seasonNumber),
      episodeNumber: number(value.episodeNumber),
      groupKey: textOrNull(value.groupKey),
      quality: textOrNull(value.quality),
      releaseTitle: textOrNull(value.releaseTitle)
    };
  }
  function decodeStatus(value) {
    const answer = isRecord(value) ? value : {};
    return {
      items: list(answer.items, queueRow),
      errors: list(answer.errors, instanceError),
      isComplete: answer.isComplete === true && Array.isArray(answer.items),
      ...Array.isArray(answer.targets) ? { targets: list(answer.targets, instanceRef) } : {}
    };
  }

  // client/src/features/arr-search/core/errors.ts
  var ArrTimeoutError = class extends Error {
    constructor() {
      super(...arguments);
      this.name = "TimeoutError";
      this.isTimeout = true;
    }
  };
  var ArrUnacknowledgedError = class extends Error {
    constructor() {
      super(...arguments);
      this.outcomeUnknown = true;
    }
  };
  var GATEWAY_TIMEOUTS = [408, 504, 520, 524];
  var LOST_ANSWERS = ["TypeError", "SyntaxError", "MutationUncertainError"];
  var field = (error, name) => typeof error === "object" && error !== null ? error[name] : void 0;
  var statusOf = (error) => field(error, "status");
  function bodyOf(error) {
    const body = field(error, "responseJSON");
    return isRecord(body) ? body : {};
  }
  var isAbort = (error, signal) => signal ? signal.aborted : field(error, "name") === "AbortError";
  var ranOutOfTime = (error) => field(error, "name") === "TimeoutError" || field(field(error, "cause"), "name") === "TimeoutError";
  var isTimeout = (error) => field(error, "isTimeout") === true;
  function isOutcomeUnknown(error) {
    if (field(error, "outcomeUnknown") === true || isTimeout(error)) return true;
    const status = statusOf(error);
    const body = bodyOf(error);
    if (GATEWAY_TIMEOUTS.includes(status) || body.outcomeUnknown === true) return true;
    if (status === 502) return !(body.outcomeUnknown === false && typeof body.error === "string");
    return !status && LOST_ANSWERS.includes(field(error, "name"));
  }
  var CONFIGURATION_CHANGED = "configurationChanged";
  var isConfigurationChanged = (error) => statusOf(error) === 400 && bodyOf(error).code === CONFIGURATION_CHANGED;
  var isConfigurationChangedError = (error) => error.code === CONFIGURATION_CHANGED && error.outcomeUnknown !== true;
  var failureKind = (error) => isTimeout(error) ? "timeout" : String(statusOf(error) || field(error, "name") || "");
  function createErrors(JE2) {
    function errorMessage(error) {
      const status = statusOf(error);
      if (status === 401) return JE2.t("error_signed_out");
      if (status === 403) return JE2.t("arr_search_error_forbidden");
      if (isTimeout(error)) return JE2.t("arr_search_timeout");
      const body = bodyOf(error);
      for (const reason of [body.error, body.title, field(error, "message")]) if (typeof reason === "string" && reason) return reason;
      return JE2.t("unknown_error");
    }
    function describeWriteError(error) {
      if (isOutcomeUnknown(error)) return { text: JE2.t("arr_search_outcome_unknown"), tone: "warning", unknown: true, expired: false };
      if (statusOf(error) === 410) return { text: JE2.t("arr_search_grab_expired"), tone: "error", unknown: false, expired: true };
      return { text: errorMessage(error), tone: "error", unknown: false, expired: false };
    }
    return { isAbort, isTimeout, isOutcomeUnknown, isConfigurationChanged, isConfigurationChangedError, failureKind, errorMessage, describeWriteError };
  }

  // client/src/features/arr-search/core/calls.ts
  var TOUCHED_EVENT = "je-arr-touched";
  function createCalls(JE2, written) {
    const TIMEOUTS = { context: 3e4, auto: 6e4, releases: 125e3, grab: 45e3, monitor: 6e4, addOptions: 3e4, add: 75e3, status: 3e4 };
    async function call(path, options, signal) {
      const api = JE2.core.api;
      if (!api) throw new Error(JE2.t("unknown_error"));
      try {
        return await api.plugin(`/arr/search/${path}`, signal ? { ...options, signal } : options);
      } catch (error) {
        if ((ranOutOfTime(error) || isAbort(error)) && !signal?.aborted) throw new ArrTimeoutError(JE2.t("arr_search_timeout"));
        throw error;
      }
    }
    async function write(path, body, timeoutMs, read, reached) {
      const touched = () => {
        document.dispatchEvent(new CustomEvent(TOUCHED_EVENT, { detail: { itemId: body.itemId, write: path } }));
      };
      written();
      try {
        const result = read(await call(path, { method: "POST", body, skipRetry: true, timeoutMs }));
        if (reached(result)) touched();
        return result;
      } catch (error) {
        if (isOutcomeUnknown(error)) touched();
        throw error;
      } finally {
        written();
      }
    }
    const unacknowledged = () => new ArrUnacknowledgedError(JE2.t("arr_search_outcome_unknown"));
    function answer(decoded) {
      if (decoded === null) throw new Error(JE2.t("unknown_error"));
      return decoded;
    }
    const dispatch = (path, body, timeoutMs) => write(path, body, timeoutMs, (value) => {
      const result = decodeDispatch(value);
      if (!result) throw unacknowledged();
      return result;
    }, (result) => result.dispatched.length > 0 || result.errors.some((error) => error.outcomeUnknown));
    const send = (path, body, timeoutMs) => write(path, body, timeoutMs, (value) => {
      if (!isAcknowledged(value)) throw unacknowledged();
    }, () => true);
    const itemQuery = (itemId) => `itemId=${encodeURIComponent(itemId)}`;
    const instanceQuery = (itemId, instanceName) => `${itemQuery(itemId)}&instanceName=${encodeURIComponent(instanceName)}`;
    const revisionField = (revision) => revision ? { revision } : {};
    return {
      TIMEOUTS,
      /** Which instances track the item, and what can be done with it. */
      async fetchContext(itemId, signal) {
        return answer(decodeContext(await call(`context?${itemQuery(itemId)}`, { timeoutMs: TIMEOUTS.context }, signal)));
      },
      /** Start an automatic search on one named instance, or on every one that tracks the item. */
      async autoSearch(itemId, instanceName = null) {
        return dispatch("auto", { itemId, instanceName: instanceName || null }, TIMEOUTS.auto);
      },
      /** The releases one instance's indexers return. Not retried: one sweep of the indexers can take over a minute. */
      async fetchReleases(itemId, instanceName, signal) {
        return answer(decodeReleases(await call(`releases?${instanceQuery(itemId, instanceName)}`, { skipRetry: true, timeoutMs: TIMEOUTS.releases }, signal)));
      },
      /** Grab one listed release by its key. A 410 means the listing it came from has expired. */
      async grab(itemId, key) {
        await send("grab", { itemId, key }, TIMEOUTS.grab);
      },
      /**
       * Turn monitoring on or off on one named instance, never on all of them. `revision` is the target's own: when
       * the name stands for another server by now, the server sends nothing and says so.
       */
      async setMonitored(itemId, monitored, instanceName, revision = null) {
        if (typeof monitored !== "boolean" || !instanceName.trim()) throw new Error(JE2.t("unknown_error"));
        return dispatch("monitor", { itemId, monitored, instanceName, ...revisionField(revision) }, TIMEOUTS.monitor);
      },
      /** One instance's quality profiles and root folders, and Radarr's availability choices. */
      async fetchAddOptions(itemId, instanceName, signal) {
        return answer(decodeAddOptions(await call(`add-options?${instanceQuery(itemId, instanceName)}`, { timeoutMs: TIMEOUTS.addOptions }, signal)));
      },
      /**
       * Add the movie or series to one instance. The series type "auto" is sent as null (the server keeps the one
       * the lookup found), and `revision` is the add options' own, so an instance replaced meanwhile gets nothing.
       */
      async addItem(request) {
        await send("add", {
          itemId: request.itemId,
          instanceName: request.instanceName,
          qualityProfileId: Number(request.qualityProfileId) || 0,
          rootFolderPath: request.rootFolderPath || "",
          monitored: request.monitored !== false,
          searchOnAdd: request.searchOnAdd !== false,
          minimumAvailability: request.minimumAvailability || null,
          seriesType: request.seriesType && request.seriesType !== "auto" ? request.seriesType : null,
          ...revisionField(request.revision)
        }, TIMEOUTS.add);
      },
      /** The item's rows in the download queues of the instances that track it. */
      async fetchStatus(itemId, signal) {
        return decodeStatus(await call(`status?${itemQuery(itemId)}`, { timeoutMs: TIMEOUTS.status }, signal));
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

  // client/src/core/ui/tv-back.ts
  function isTvBackKey(event) {
    const key = "key" in event ? event.key : void 0;
    const code = "keyCode" in event ? event.keyCode : void 0;
    return code !== 229 && (key === "Escape" || key === "BrowserBack" || key === "GoBack" || code === 27 || code === 10009 || code === 461);
  }

  // client/src/features/shared/focus-keeper.ts
  var TIMES = 100;
  var WITHIN_MS = 1e3;
  function focusKeeper(takeBack) {
    let taking = false, since = -Infinity, times = 0;
    return {
      get taking() {
        return taking;
      },
      take() {
        if (taking) return;
        const now = performance.now();
        if (now - since > WITHIN_MS) {
          since = now;
          times = 0;
        }
        if (++times > TIMES) return;
        taking = true;
        try {
          takeBack();
        } finally {
          taking = false;
        }
      }
    };
  }

  // client/src/features/shared/dom.ts
  function createCustomElement(tag, is) {
    const create = document.createElement;
    const element = create.call(document, tag, is);
    if (element.getAttribute("is") !== is) element.setAttribute("is", is);
    return element;
  }

  // client/src/features/shared/standalone-page.ts
  var DRAWER = ".mainDrawer-scrollContainer";
  var pluginPageLink = (page) => `a[is="emby-linkbutton"][data-itemid="Jellyfin.Plugin.JellyfinEnhanced.${page}"]`;
  var findPluginPageLink = (pluginPage) => document.querySelector(DRAWER)?.querySelector(pluginPageLink(pluginPage)) ?? null;
  async function openPage(JE2, group, resolveShow, at = () => false) {
    const shown = await JE2.loader?.openPage?.(group, resolveShow);
    const { hash, pathname } = window.location;
    if (shown === false && !resolveShow() && !(at({ hash: hash.replace(/\?.*/, ""), pathname }) && document.querySelector(".je-page-wait"))) JE2.toast?.(JE2.t?.("page_load_failed") ?? "", void 0, { failed: true });
  }

  // client/src/features/arr-search/core/dialog.css
  var dialog_default = '.je-as-backdrop{position:fixed;inset:0;z-index:1000001;background:rgba(0,0,0,.6);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;padding:16px;animation:je-as-fade .15s ease}\n@keyframes je-as-fade{from{opacity:0}to{opacity:1}}\n.je-as-dialog{--je-as-accent:#00a4dc;--je-as-on-accent:#fff;background:linear-gradient(180deg,#252a2f,#1b1f23);color:#fff;border:1px solid rgba(255,255,255,.08);border-radius:16px;width:760px;max-width:100%;max-height:92vh;display:flex;flex-direction:column;box-shadow:0 18px 60px rgba(0,0,0,.65);font-size:15px;outline:none;animation:je-as-pop .18s ease}\n@keyframes je-as-pop{from{transform:translateY(8px) scale(.98);opacity:0}to{transform:none;opacity:1}}\n.je-as-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:18px 20px 12px;border-bottom:1px solid rgba(255,255,255,.08)}\n.je-as-titles{min-width:0}\n.je-as-title{margin:0;font-size:1.2em;font-weight:600;display:flex;align-items:center;gap:10px}\n.je-as-title .material-icons{color:var(--je-as-accent);font-size:24px}\n.je-as-subtitle{margin-top:3px;font-size:.87em;opacity:.65;overflow-wrap:anywhere}\n.je-as-subtitle:empty{display:none}\n.je-as-x{background:none;border:none;color:inherit;opacity:.7;cursor:pointer;border-radius:50%;width:36px;height:36px;display:flex;align-items:center;justify-content:center;padding:0;flex:none}\n.je-as-x:hover,.je-as-x:focus-visible{opacity:1;background:rgba(255,255,255,.1);outline:none}\n.je-as-body{padding:14px 20px;overflow-y:auto;flex:1 1 auto;min-height:0;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}\n.je-as-status{display:flex;align-items:center;gap:8px;padding:8px 20px;font-size:.9em;border-top:1px solid rgba(255,255,255,.08)}\n.je-as-status:empty{display:none}\n.je-as-status .material-icons{font-size:20px;flex:none}\n.je-as-status-text{flex:1;min-width:0;overflow-wrap:anywhere}\n.je-as-status-success .material-icons{color:#81c784}\n.je-as-status-warning .material-icons{color:#ffb74d}\n.je-as-status-error{color:#f2a09a}\n.je-as-status-info .material-icons{color:var(--je-as-accent)}\n.je-as-foot{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:10px;padding:12px 20px;border-top:1px solid rgba(255,255,255,.08)}\n.je-as-foot:empty{display:none}\n.je-as-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;cursor:pointer;border-radius:10px;padding:8px 14px;font:inherit;font-size:.95em;font-weight:500;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.07);color:inherit;transition:background .15s,border-color .15s}\n.je-as-btn .material-icons{font-size:19px}\n.je-as-btn-text:empty{display:none}\n.je-as-btn:hover:not(:disabled):not([aria-disabled="true"]),.je-as-btn:focus-visible{background:rgba(255,255,255,.16);outline:none}\n.je-as-btn-primary{background:var(--je-as-accent);border-color:transparent;color:var(--je-as-on-accent);font-weight:600}\n.je-as-btn-primary:hover:not(:disabled):not([aria-disabled="true"]),.je-as-btn-primary:focus-visible{background:var(--je-as-accent);filter:brightness(1.12)}\n.je-as-btn:disabled,.je-as-btn[aria-disabled="true"],.je-as-switch input[aria-disabled="true"]{opacity:.55;cursor:default}\n.je-as-x.je-as-btn{border:none;background:none;padding:0}\n.je-as-status-action{margin-left:auto;padding:5px 10px}\n.je-as-toolbar{display:flex;flex-wrap:wrap;align-items:flex-end;gap:10px;margin-bottom:10px}\n.je-as-field{display:flex;flex-direction:column;gap:4px;min-width:0}\n.je-as-field-label{font-size:.78em;opacity:.7;text-transform:uppercase;letter-spacing:.04em}\n.je-as-select,.je-as-input{background:rgba(0,0,0,.28);color:inherit;border:1px solid rgba(255,255,255,.14);border-radius:10px;padding:8px 10px;font:inherit;font-size:.95em;box-sizing:border-box;color-scheme:dark}\n.je-as-select:focus,.je-as-input:focus{border-color:var(--je-as-accent);outline:none}\n.je-as-select option{color:#000}\n.je-as-filter{flex:1 1 180px}\n.je-as-filter .je-as-input{width:100%}\n.je-as-check,.je-as-switch{display:inline-flex;align-items:center;gap:8px;cursor:pointer;font-size:.92em}\n.je-as-check input,.je-as-switch input{accent-color:var(--je-as-accent);width:18px;height:18px;margin:0}\n.je-as-count{font-size:.82em;opacity:.6;margin-bottom:8px}\n.je-as-hint{font-size:.85em;opacity:.7;margin:6px 0}\n.je-as-list{display:flex;flex-direction:column;gap:6px}\n.je-as-rel{display:flex;align-items:center;gap:10px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);border-radius:10px;padding:8px 10px}\n.je-as-rel.je-as-rejected{opacity:.75}\n.je-as-rel-main{min-width:0;flex:1 1 auto}\n.je-as-rel-title{font-size:.9em;font-weight:500;line-height:1.35;overflow-wrap:anywhere;word-break:break-word}\n.je-as-rel-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;margin-top:4px;font-size:.8em;opacity:.85}\n.je-as-rel-rej{display:flex;align-items:flex-start;gap:4px;margin-top:4px;font-size:.78em;color:#f0b37e;overflow-wrap:anywhere}\n.je-as-rel-rej .material-icons{font-size:15px}\n.je-as-dim{opacity:.6}\n.je-as-dialog .je-as-badge{background:color-mix(in srgb,var(--je-as-accent) 28%,transparent);border:1px solid color-mix(in srgb,var(--je-as-accent) 55%,transparent);border-radius:5px;padding:1px 6px;font-size:.78em;font-weight:600;white-space:nowrap}\n.je-as-dialog .je-as-badge-ok{background:rgba(76,175,80,.25);border-color:rgba(76,175,80,.55);color:#b8f0ba}\n.je-as-cf{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.14);border-radius:5px;padding:1px 6px;font-size:.78em;white-space:nowrap}\n.je-as-grab{flex:none;width:42px;height:42px;padding:0;border-radius:10px}\n.je-as-grab.je-as-grabbed{background:rgba(76,175,80,.55);border-color:rgba(76,175,80,.75)}\n.je-as-more{display:flex;justify-content:center;margin-top:10px}\n.je-as-section{margin-bottom:16px}\n.je-as-section-title{font-size:.78em;text-transform:uppercase;letter-spacing:.04em;opacity:.6;margin:0 0 8px;font-weight:600}\n.je-as-target{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px 12px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);border-radius:10px;padding:10px 12px;margin-bottom:6px}\n.je-as-target-name{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0;font-weight:500;overflow-wrap:anywhere}\n.je-as-errors{display:flex;flex-direction:column;gap:3px;font-size:.85em;opacity:.7;margin:6px 0 12px;overflow-wrap:anywhere}\n.je-as-q{margin-bottom:10px}\n.je-as-q-head{display:flex;align-items:center;flex-wrap:wrap;gap:8px;font-size:.92em;margin-bottom:4px;overflow-wrap:anywhere}\n.je-as-chip{border-radius:999px;padding:1px 8px;font-size:.78em;font-weight:600;color:#fff}\n.je-as-bar{height:8px;border-radius:4px;background:rgba(255,255,255,.1);overflow:hidden}\n.je-as-bar-fill{height:100%;background:var(--je-as-accent);transition:width .3s ease}\n.je-as-q-meta{display:flex;flex-wrap:wrap;gap:4px 10px;margin-top:3px;font-size:.8em;opacity:.7}\n.je-as-form{display:flex;flex-direction:column;gap:12px}\n.je-as-form .je-as-select{width:100%}\n.je-as-form-title{margin:0 0 4px;font-size:1em;font-weight:600}\n.je-as-center{display:flex;align-items:center;justify-content:center;min-height:120px;text-align:center}\n.je-as-spinner{width:32px;height:32px;border-radius:50%;border:3px solid rgba(255,255,255,.15);border-top-color:var(--je-as-accent);animation:je-as-spin .8s linear infinite}\n@keyframes je-as-spin{to{transform:rotate(360deg)}}\n.je-as-msg{display:flex;align-items:center;gap:8px;font-size:.95em;opacity:.85;padding:12px;overflow-wrap:anywhere}\n.je-as-msg-error{color:#f2a09a;opacity:1}\n.je-as-tv-picker{display:flex;flex-direction:column;gap:4px;margin-top:6px;padding:6px;border-radius:10px;background:rgba(0,0,0,.35)}\n.je-as-tv-picker-option{background:rgba(255,255,255,.06);border:1px solid transparent;border-radius:8px;color:inherit;font:inherit;padding:8px 12px;text-align:left;cursor:pointer}\n.je-as-tv-picker-option[aria-selected="true"]{border-color:var(--je-as-accent)}\n@media (forced-colors:active){.je-as-tv-picker-option[aria-selected="true"]{forced-color-adjust:none;background:Highlight;color:HighlightText}.je-as-tv-picker-option:focus{outline:3px solid CanvasText!important}}\n.je-as-tv-picker-option:focus{background:var(--je-as-accent);color:var(--je-as-on-accent);outline:none}\n@media (min-width:641px){.je-as-dialog .je-as-body{scroll-padding:12px}}\n@media (max-width:640px){\n.je-as-backdrop{padding:0;align-items:stretch}\n.je-as-dialog{border-radius:0;width:100%;height:100%;max-height:none;border:none}\n.je-as-head{padding:12px 12px 10px 16px}\n.je-as-body{padding:12px 16px}\n.je-as-status{padding:8px 16px}\n.je-as-foot{padding:10px 16px calc(10px + env(safe-area-inset-bottom,0px))}\n.je-as-btn,.je-as-x,.je-as-select,.je-as-input,.je-as-tv-picker-option{min-height:44px}\n.je-as-grab{width:44px;height:44px}\n.je-as-check,.je-as-switch{min-height:44px}\n.je-as-target{flex-wrap:nowrap}\n.je-as-target-name{flex:1 1 0}\n.je-as-target>.je-as-switch,.je-as-target>.je-as-btn{flex:0 1 auto}\n.je-as-toolbar{flex-direction:column;align-items:stretch}\n.je-as-toolbar>.je-as-field{flex:0 0 auto}\n.je-as-rel-meta{font-size:.76em}\n}\n@media (prefers-reduced-motion:reduce){\n.je-as-backdrop,.je-as-dialog{animation:none}\n.je-as-spinner{animation:none;border-top-color:rgba(255,255,255,.15);border-right-color:var(--je-as-accent)}\n.je-as-bar-fill{transition:none}\n}\n';

  // client/src/features/arr-search/core/dialog-focus.ts
  var CONTROLS = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex="0"]';
  function focusables(root) {
    const laidOut = document.body.getClientRects().length > 0;
    return [...root.querySelectorAll(CONTROLS)].filter((control) => !control.closest("[hidden]") && (!laidOut || control.getClientRects().length > 0));
  }
  function focusHome(JE2, dialog, body) {
    const first = JE2.core.ui?.isTvLayout?.() ? [...focusables(body), ...focusables(dialog)].find((control) => !control.matches('[type="search"]')) : void 0;
    (first ?? dialog).focus();
  }
  function wrapTab(event, dialog) {
    const controls = focusables(dialog);
    const first = controls[0];
    const last = controls[controls.length - 1];
    const active = document.activeElement;
    const outside = !dialog.contains(active);
    const target2 = !first || !last ? dialog : event.shiftKey ? active === first || active === dialog || outside ? last : null : active === last || outside ? first : null;
    if (!target2) return;
    event.preventDefault();
    target2.focus();
  }

  // client/src/features/arr-search/core/item-id.ts
  function routeKey(href) {
    const text2 = String(href || "");
    const at = text2.indexOf("#");
    const head = at < 0 ? text2.split("?")[0] ?? "" : text2.slice(0, at);
    const tail = at < 0 ? text2.slice(head.length) : text2.slice(at + 1).split("#")[0] ?? "";
    const mark = tail.indexOf("?");
    const id = mark < 0 ? null : new URLSearchParams(tail.slice(mark + 1)).get("id");
    return `${head}#${mark < 0 ? tail : tail.slice(0, mark)}?id=${(id ?? "").replace(/-/g, "").toLowerCase()}`;
  }

  // client/src/features/arr-search/core/dialog-history.ts
  var STATE_KEY = "jeArrSearch";
  var SHEET_WAIT_MS = 1500;
  var POP_WAIT_MS = 1e3;
  var ROUTE_EVENTS = ["popstate", "hashchange", "je:navigate"];
  var pendingBacks = 0;
  function goBack() {
    pendingBacks += 1;
    return new Promise((resolve) => {
      const done = () => {
        window.removeEventListener("popstate", done);
        window.clearTimeout(timer);
        pendingBacks -= 1;
        resolve();
      };
      const timer = window.setTimeout(done, POP_WAIT_MS);
      window.addEventListener("popstate", done);
      window.history.back();
    });
  }
  function historyState() {
    const state = window.history.state;
    return typeof state === "object" && state !== null ? { ...state } : {};
  }
  function watchHistory(token, onLeave) {
    const page = routeKey(window.location.href);
    const opened = Date.now();
    let disposed = false;
    let entryHref = null;
    let timer = window.setTimeout(waitForSheet, 0);
    const ownEntry = () => entryHref !== null && historyState()[STATE_KEY] === token;
    function waitForSheet() {
      const busy = pendingBacks > 0 || document.querySelector(".actionSheet") !== null;
      timer = busy && Date.now() - opened < SHEET_WAIT_MS ? window.setTimeout(waitForSheet, 50) : window.setTimeout(addEntry, 0);
    }
    function addEntry() {
      entryHref = window.location.href;
      try {
        window.history.pushState({ ...historyState(), [STATE_KEY]: token }, "", entryHref);
      } catch (error) {
        console.warn(LOG, "no history entry for the dialog:", error);
      }
    }
    const onRoute = (event) => {
      const popped = event.type === "popstate" && entryHref !== null && !ownEntry();
      const moved = event.type === "hashchange" && entryHref !== null && window.location.href !== entryHref;
      if (popped || moved || routeKey(window.location.href) !== page) onLeave();
    };
    for (const type of ROUTE_EVENTS) window.addEventListener(type, onRoute);
    return {
      dispose(takeBack) {
        if (disposed) return Promise.resolve();
        disposed = true;
        window.clearTimeout(timer);
        for (const type of ROUTE_EVENTS) window.removeEventListener(type, onRoute);
        return takeBack && ownEntry() ? goBack() : Promise.resolve();
      }
    };
  }

  // client/src/features/shared/idle-control.ts
  var isIdle = (control) => control.getAttribute("aria-disabled") === "true";

  // client/src/features/arr-search/core/dom.ts
  var lastId = 0;
  var nextId = (prefix) => `${prefix}-${++lastId}`;
  function el(tag, className, text2) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text2 !== void 0) node.textContent = text2;
    return node;
  }
  function icon(name) {
    const node = el("span", "material-icons", name);
    node.setAttribute("aria-hidden", "true");
    return node;
  }
  function button(options) {
    const node = el("button", ["je-as-btn", options.primary ? "je-as-btn-primary" : "", options.className ?? ""].filter(Boolean).join(" "));
    node.type = "button";
    if (options.icon) node.append(icon(options.icon));
    node.append(el("span", "je-as-btn-text", options.text));
    if (options.ariaLabel) node.setAttribute("aria-label", options.ariaLabel);
    const { onClick } = options;
    if (onClick) node.addEventListener("click", (event) => {
      if (!isIdle(node)) onClick(event);
    });
    return node;
  }
  function message(tone, text2) {
    const box = el("div", `je-as-msg je-as-msg-${tone}`);
    box.append(icon(tone), el("span", "", text2));
    const wrap = el("div", "je-as-center");
    wrap.append(box);
    return wrap;
  }
  function buildSelect(options) {
    const select = createCustomElement("select", "emby-select");
    select.classList.add("emby-select", "je-as-select");
    select.id = nextId("je-as-select");
    for (const { value, label: label2 } of options.options) {
      const option = el("option", "", label2);
      option.value = value;
      select.append(option);
    }
    if (options.options.some((option) => option.value === options.value)) select.value = options.value ?? "";
    const { onChange } = options;
    if (onChange) select.addEventListener("change", () => {
      onChange(select.value);
    });
    const label = el("label", "je-as-field-label", options.label);
    label.htmlFor = select.id;
    const field2 = el("div", "je-as-field");
    field2.append(label, select);
    return { field: field2, select };
  }
  function debounce(run, ms) {
    let timer;
    const cancel = () => {
      window.clearTimeout(timer);
    };
    return Object.assign(() => {
      cancel();
      timer = window.setTimeout(run, ms);
    }, { cancel });
  }
  function createDom(JE2) {
    function spinner() {
      const ring = el("div", "je-as-spinner");
      ring.setAttribute("role", "status");
      ring.setAttribute("aria-label", JE2.t("arr_search_loading"));
      const wrap = el("div", "je-as-center");
      wrap.append(ring);
      return wrap;
    }
    function buildCheck(options) {
      const input = el("input");
      input.type = "checkbox";
      input.checked = options.checked !== false;
      if (options.isSwitch) input.setAttribute("role", "switch");
      if (options.ariaLabel) input.setAttribute("aria-label", options.ariaLabel);
      const { onChange } = options;
      if (onChange) input.addEventListener("change", () => {
        onChange(input.checked, input);
      });
      input.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || !JE2.core.ui?.isTvLayout?.()) return;
        event.preventDefault();
        if (!event.repeat) input.click();
      });
      const field2 = el("label", options.isSwitch ? "je-as-switch" : "je-as-check");
      field2.append(input, el("span", "", options.label));
      return { field: field2, input };
    }
    return { nextId, el, icon, button, message, buildSelect, buildCheck, debounce, spinner };
  }

  // client/src/features/arr-search/core/dialog-tv-picker.ts
  var EVENTS = ["mousedown", "click", "keydown"];
  function isEnter(event) {
    return "key" in event && event.key === "Enter";
  }
  function createTvPicker(JE2, dialog) {
    let open = null;
    function close() {
      const closing = open;
      open = null;
      if (!closing) return;
      closing.list.remove();
      pressOnce();
      closing.select.focus();
    }
    function show(select) {
      close();
      const list2 = el("div", "je-as-tv-picker");
      list2.setAttribute("role", "listbox");
      for (const { value, text: text2 } of select.options) {
        const choice = el("button", "je-as-tv-picker-option focusable", text2);
        choice.type = "button";
        choice.setAttribute("role", "option");
        choice.setAttribute("aria-selected", String(value === select.value));
        choice.addEventListener("click", () => {
          select.value = value;
          select.dispatchEvent(new Event("change", { bubbles: true }));
          close();
        });
        list2.append(choice);
      }
      open = { list: list2, select };
      select.after(list2);
      pressOnce();
      (list2.querySelector('[aria-selected="true"]') ?? list2.querySelector("button"))?.focus();
    }
    function intercept(event) {
      if (!JE2.core.ui?.isTvLayout?.()) return;
      const select = event.target instanceof Element ? event.target.closest("select") : null;
      if (!select || event.type === "keydown" && !isEnter(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type !== "mousedown") show(select);
    }
    for (const type of EVENTS) dialog.addEventListener(type, intercept, true);
    return {
      isOpen: () => open !== null,
      close,
      dispose() {
        for (const type of EVENTS) dialog.removeEventListener(type, intercept, true);
      }
    };
  }

  // client/src/features/arr-search/core/dialog.ts
  var STATUS_ICONS = { info: "info", success: "check_circle", warning: "warning", error: "error" };
  function buildFrame(JE2, options) {
    const title = el("h2", "je-as-title");
    title.id = nextId("je-as-title");
    if (options.icon) title.append(icon(options.icon));
    title.append(el("span", "je-as-title-text", options.title));
    const subtitle = el("div", "je-as-subtitle");
    subtitle.setAttribute("aria-live", "polite");
    const titles = el("div", "je-as-titles");
    titles.append(title, subtitle);
    const closeButton = button({ text: "", icon: "close", ariaLabel: JE2.t("arr_search_close"), className: "je-as-x" });
    const head = el("header", "je-as-head");
    head.append(titles, closeButton);
    const body = el("div", "je-as-body");
    const status = el("div", "je-as-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    const foot = el("footer", "je-as-foot");
    const dialog = el("div", ["je-as-dialog focuscontainer", options.className ?? ""].filter(Boolean).join(" "));
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", title.id);
    dialog.tabIndex = -1;
    dialog.setAttribute("data-je-own-keys", "");
    dialog.append(head, body, status, foot);
    const backdrop = el("div", "je-as-backdrop");
    backdrop.append(dialog);
    return { backdrop, dialog, subtitle, closeButton, body, status, foot };
  }
  function applyAccent(dialog, accent) {
    if (!accent) return;
    dialog.style.setProperty("--je-as-accent", accent);
    const probe = el("span");
    probe.style.color = accent;
    document.body.append(probe);
    const [red, green, blue] = (getComputedStyle(probe).color.match(/\d+(\.\d+)?/g) ?? []).map(Number);
    probe.remove();
    if (red === void 0 || green === void 0 || blue === void 0) return;
    const luminance = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
    dialog.style.setProperty("--je-as-on-accent", luminance > 0.55 ? "#10151a" : "#fff");
  }
  function createDialogs(ctx2, gates2, toastText) {
    const JE2 = ctx2.core;
    const open = /* @__PURE__ */ new Map();
    const closeAll = () => {
      for (const handle of [...open.keys()]) void handle.close();
    };
    function openDialog(options) {
      closeAll();
      const ui = JE2.core.ui;
      ui?.injectCss?.("je-arr-search", dialog_default);
      const epoch = gates2.epoch();
      const { opener } = options;
      const restoreTvFocus = ui?.rememberFocus?.();
      const { backdrop, dialog, subtitle, closeButton, body, status, foot } = buildFrame(JE2, options);
      applyAccent(dialog, JE2.themer?.getThemeVariables?.().primaryAccent);
      const picker = createTvPicker(JE2, dialog);
      const closeCallbacks = [];
      const out = /* @__PURE__ */ new Map();
      let closing = null;
      function finish(takeBack) {
        if (closing) return closing;
        open.delete(handle);
        document.removeEventListener("keydown", onKey2, true);
        document.removeEventListener("focusin", onFocusIn, true);
        drawn.disconnect();
        picker.dispose();
        closing = history.dispose(takeBack);
        backdrop.remove();
        for (const callback of closeCallbacks) {
          try {
            callback();
          } catch (error) {
            console.warn(LOG, "close callback failed:", error);
          }
        }
        pressOnce();
        if (opener?.isConnected) opener.focus();
        else restoreTvFocus?.();
        return closing;
      }
      function onKey2(event) {
        const { target: target2 } = event;
        if (!(target2 instanceof Node) || !(dialog.contains(target2) || target2 === document.body || target2 === document.documentElement)) return;
        if (isTvBackKey(event)) {
          event.preventDefault();
          event.stopPropagation();
          ui?.swallowTvBack?.();
          if (picker.isOpen()) picker.close();
          else void handle.close();
        } else if (event.key === "Tab") wrapTab(event, dialog);
      }
      let focused = null;
      const focus = focusKeeper(() => {
        focused?.focus();
        if (!backdrop.contains(document.activeElement)) focusHome(JE2, dialog, body);
      });
      function onFocusIn(event) {
        const { target: target2 } = event;
        if (!(target2 instanceof HTMLElement)) return;
        if (backdrop.contains(target2)) {
          focused = target2 === dialog ? null : target2;
          return;
        }
        if (!target2.closest(".jellyfin-enhanced-toast")) focus.take();
      }
      const drawn = new MutationObserver(() => {
        const active = document.activeElement;
        if (active !== dialog && active !== document.body || !ui?.isTvLayout?.() || body.querySelector(":scope > * > .je-as-spinner")) return;
        pressOnce();
        focusHome(JE2, dialog, body);
      });
      const handle = {
        backdrop,
        dialog,
        body,
        foot,
        status,
        epoch,
        isActive: () => !closing && gates2.isCurrent(epoch),
        setSubtitle(text2) {
          if (!closing) subtitle.textContent = text2;
        },
        setStatus(text2, { tone = "info", action = null } = {}) {
          if (closing) return;
          status.className = `je-as-status je-as-status-${tone}`;
          status.replaceChildren(icon(STATUS_ICONS[tone]), el("span", "je-as-status-text", text2));
          if (action) {
            status.append(button({
              text: action.label,
              className: `je-as-status-action ${action.className ?? ""}`.trim(),
              onClick: () => {
                if (handle.isActive()) action.onClick();
              },
              ...action.icon ? { icon: action.icon } : {}
            }));
          }
        },
        clearStatus() {
          if (!closing) {
            status.className = "je-as-status";
            status.replaceChildren();
          }
        },
        followDownloads() {
          if (gates2.downloadsAvailable()) {
            for (const [place, link] of out) place.replaceWith(link);
            out.clear();
          } else for (const link of dialog.querySelectorAll(".je-as-to-downloads")) {
            if (link === document.activeElement) dialog.focus();
            const place = document.createComment("");
            out.set(place, link);
            link.replaceWith(place);
          }
        },
        close: () => finish(true),
        onClose(callback) {
          if (closing) callback();
          else closeCallbacks.push(callback);
        }
      };
      const history = watchHistory(nextId("je-as-dlg"), () => {
        void finish(false);
      });
      open.set(handle, options.allowed ?? gates2.searchEnabled);
      closeButton.addEventListener("click", () => {
        void handle.close();
      });
      backdrop.addEventListener("click", (event) => {
        if (event.target === backdrop) void handle.close();
      });
      document.addEventListener("keydown", onKey2, true);
      document.addEventListener("focusin", onFocusIn, true);
      document.body.append(backdrop);
      pressOnce();
      focusHome(JE2, dialog, body);
      drawn.observe(dialog, { childList: true, subtree: true });
      return handle;
    }
    async function openDownloads(handle) {
      const epoch = handle ? handle.epoch : gates2.epoch();
      await handle?.close();
      if (!gates2.isCurrent(epoch)) return;
      const link = JE2.pluginConfig?.DownloadsUsePluginPages ? findPluginPageLink("DownloadsPage") : null;
      if (link) link.click();
      else await openPage({ ...JE2, toast: (text2) => toastText(text2, "error", { fallback: true }) }, "requests-page", () => ctx2.peer("downloadsPage")?.showPage ?? null);
    }
    JE2.session?.onUserChange("arr-search-core", closeAll);
    JE2.live?.feature({
      name: "arr-search-dialogs",
      config: ["ArrSearchEnabled", "ArrSearchManageEnabled", "DownloadsPageEnabled", "ShowDownloadsInRequests"],
      apply() {
        for (const [handle, allowed] of [...open]) {
          if (!allowed()) void handle.close();
          else handle.followDownloads();
        }
      }
    });
    return { openDialog, closeAll, openDownloads };
  }

  // client/src/features/shared/host.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize first");
    return host.JellyfinEnhanced;
  }

  // client/src/features/shared/date-locale.ts
  var dateLocale = () => bridge().core?.mediaLanguage?.dateLocale?.();

  // client/src/features/arr-search/core/format.ts
  var UNKNOWN = "—";
  var isNumber = (value) => typeof value === "number" && Number.isFinite(value);
  var positive = (value) => isNumber(value) && value > 0;
  var fixed = (value, decimals) => new Intl.NumberFormat(dateLocale(), { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);
  var SIZE_UNITS = [["B", 0], ["KB", 0], ["MB", 1], ["GB", 2], ["TB", 2], ["PB", 2]];
  function formatSize(bytes) {
    if (!positive(bytes)) return UNKNOWN;
    const power = Math.min(Math.floor(Math.log2(bytes) / 10), SIZE_UNITS.length - 1);
    const [unit, decimals] = SIZE_UNITS[Math.max(0, power)] ?? SIZE_UNITS[0];
    return `${fixed(bytes / 1024 ** Math.max(0, power), decimals)} ${unit}`;
  }
  function formatAge(hours) {
    if (!positive(hours)) return UNKNOWN;
    const days = hours / 24;
    if (days < 1) return `${Math.round(hours)}h`;
    if (days < 14) return `${Math.round(days)}d`;
    if (days < 60) return `${Math.round(days / 7)}w`;
    return days < 365 ? `${Math.round(days / 30)}mo` : `${fixed(days / 365, 1)}y`;
  }
  function formatTimeRemaining(text2) {
    if (!text2) return "";
    const match = /^(?:(\d+)\.)?(\d+):(\d+):(\d+)(?:\.\d+)?$/.exec(text2);
    if (!match) return text2;
    const [days = 0, hours = 0, minutes = 0, seconds = 0] = match.slice(1).map((part) => parseInt(part || "0", 10));
    if (days > 0) return `${days}d ${hours}h ${minutes}m`;
    if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
    return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
  }
  function episodeCode(season, episode) {
    if (!isNumber(season)) return "";
    const two = (value) => String(value).padStart(2, "0");
    return `S${two(season)}${isNumber(episode) ? `E${two(episode)}` : ""}`;
  }
  function createFormatters(JE2) {
    function subtitle(context) {
      if (!context) return "";
      const { name, kind, seasonNumber, episodeNumber } = context;
      const scope = kind === "season" && isNumber(seasonNumber) ? JE2.t("arr_search_season", { number: seasonNumber }) : kind === "episode" ? episodeCode(seasonNumber, episodeNumber) : "";
      return [name, scope].filter(Boolean).join(" · ");
    }
    function monitorScopeLabel(kind) {
      switch (kind) {
        case "movie":
          return JE2.t("arr_search_monitor_scope_movie");
        case "series":
          return JE2.t("arr_search_monitor_scope_series");
        case "season":
          return JE2.t("arr_search_monitor_scope_season");
        case "episode":
          return JE2.t("arr_search_monitor_scope_episode");
        default:
          return JE2.t("arr_search_monitored");
      }
    }
    function targetFileLabel(kind, target2) {
      if (kind === "movie" || kind === "episode") return target2.hasFile ? JE2.t("arr_search_has_file") : "";
      if (!positive(target2.episodeCount)) return "";
      const have = positive(target2.episodeFileCount) ? target2.episodeFileCount : 0;
      return JE2.t("arr_search_episode_counts", { have, total: target2.episodeCount });
    }
    function addSeriesHint(kind) {
      if (kind === "season") return JE2.t("arr_search_add_series_hint_season");
      return kind === "episode" ? JE2.t("arr_search_add_series_hint_episode") : "";
    }
    return { formatSize, formatAge, formatTimeRemaining, episodeCode, subtitle, monitorScopeLabel, targetFileLabel, addSeriesHint };
  }

  // client/src/core/arr-instances.ts
  function hasEnabledArrInstance(list2) {
    return Array.isArray(list2) && list2.some((entry) => {
      if (typeof entry !== "object" || entry === null) return false;
      const { Enabled, Url } = entry;
      return Enabled !== false && typeof Url === "string" && Url.trim() !== "";
    });
  }

  // client/src/features/arr-search/core/gates.ts
  var serviceForType = (type) => type === "Movie" ? "radarr" : type === "Series" || type === "Season" || type === "Episode" ? "sonarr" : null;
  var supportsInteractive = (type) => type === "Movie" || type === "Season" || type === "Episode";
  var serviceLabel = (service2) => service2 === "radarr" ? "Radarr" : "Sonarr";
  function createGates(JE2) {
    const searchEnabled = () => JE2.pluginConfig?.ArrSearchEnabled === true;
    return {
      serviceForType,
      supportsInteractive,
      serviceLabel,
      hasEnabledInstance: hasEnabledArrInstance,
      /** Search and Interactive Search are on. */
      searchEnabled,
      /** Manage (monitoring and adding) is on too; it needs Search. */
      manageEnabled: () => searchEnabled() && JE2.pluginConfig?.ArrSearchManageEnabled === true,
      isAdmin: () => JE2.helpers?.isAdmin?.() === true,
      serviceConfigured: (service2) => hasEnabledArrInstance(service2 === "radarr" ? JE2.pluginConfig?.RadarrInstances : JE2.pluginConfig?.SonarrInstances),
      /** The Downloads page exists to link to. */
      downloadsAvailable: () => JE2.pluginConfig?.DownloadsPageEnabled === true && JE2.pluginConfig.ShowDownloadsInRequests !== false,
      /** The current sign-in (0 without a session module). */
      epoch: () => JE2.session?.getEpoch() ?? 0,
      /** The user of that sign-in is still signed in. */
      isCurrent: (epoch) => JE2.session?.isCurrent(epoch) ?? true
    };
  }

  // client/src/features/arr-search/core/opening.ts
  var FRESH_MS = 1e4;
  var isTracked = (context) => !!context.service && context.hasIdentity && context.serviceConfigured && context.targets.length > 0;
  var isWhole = (context) => isTracked(context) && context.resolutionComplete && !context.errors.length;
  function createOpening(JE2, gates2, calls2) {
    let known = null;
    function of(itemId) {
      if (known?.itemId !== itemId || !gates2.isCurrent(known.epoch)) known = { itemId, epoch: gates2.epoch() };
      return known;
    }
    const usable = (read) => read && Date.now() < read.until ? read : void 0;
    function started(answer, gone, keeps = () => true) {
      const read = { answer, until: Infinity };
      answer.then((value) => {
        if (keeps(value)) read.until = Date.now() + FRESH_MS;
        else gone();
      }, gone);
      return read;
    }
    function readContext(item, signal) {
      const read = started(
        calls2.fetchContext(item.itemId, signal),
        () => {
          if (item.context === read) item.context = void 0;
        },
        (context) => !signal || isWhole(context)
      );
      item.context = read;
      return read.answer;
    }
    function forgetOpening() {
      known = null;
      JE2.core.api?.manager?.clearCacheMatching?.("/arr/search/");
    }
    JE2.live?.feature({ name: "arr-search-opening", config: ["ArrSearchEnabled", "ArrSearchManageEnabled", "SonarrInstances", "RadarrInstances"], answers: true, apply: forgetOpening });
    return {
      /** The user is about to open a window for this item; Manage shows the download queue as well. */
      aboutToOpen(itemId, withQueue) {
        const item = of(itemId);
        if (!usable(item.context)) void readContext(item);
        if (!withQueue || usable(item.status)) return;
        const read = started(calls2.fetchStatus(itemId), () => {
          if (item.status === read) item.status = void 0;
        });
        item.status = read;
      },
      /** The context a window opens with. */
      openingContext(itemId, signal) {
        const item = of(itemId), read = usable(item.context);
        if (!read) return readContext(item, signal);
        read.answer.then((context) => {
          if (!isWhole(context) && item.context === read) item.context = void 0;
        }, () => {
        });
        return read.answer;
      },
      /** The queue a window opens with. It moves on, so it is handed out once. */
      openingStatus(itemId, signal) {
        const item = of(itemId), read = usable(item.status);
        item.status = void 0;
        return read?.answer ?? calls2.fetchStatus(itemId, signal);
      },
      forgetOpening
    };
  }

  // client/src/features/arr-search/core/queue.ts
  var STATES = [
    ["downloading", "downloads_status_downloading", "accent"],
    ["queued", "downloads_status_queued", "rgba(128,128,128,0.6)"],
    ["delay", "downloads_status_delayed", "#ff9800"],
    ["paused", "downloads_status_paused", "#ff9800"],
    ["importpending", "arr_search_status_import_pending", "#4caf50"],
    ["importing", "downloads_status_importing", "#4caf50"],
    ["importblocked", "arr_search_status_import_blocked", "#ff9800"],
    ["completed", "downloads_status_completed", "#4caf50"],
    ["warning", "downloads_status_warning", "#ff9800"],
    ["downloadclientunavailable", "downloads_status_client_unavailable", "#f44336"],
    ["fallback", "downloads_status_fallback", "#ff9800"],
    ["failed", "downloads_status_failed", "#f44336"]
  ];
  var UNKNOWN_STATE = ["unknown", "downloads_status_unknown", "rgba(128,128,128,0.5)"];
  var PACK_ROWS = 3;
  var revisionOf = (entry) => entry?.revision || null;
  var isRow = (row) => isRecord(row);
  function collect(lists, key, value) {
    const list2 = lists.get(key);
    if (list2) list2.push(value);
    else lists.set(key, [value]);
  }
  function mergeStatus(previous, answer) {
    const items = (Array.isArray(answer.items) ? answer.items : []).filter(isRow);
    const errors2 = (Array.isArray(answer.errors) ? answer.errors : []).filter(isRecord);
    if (answer.isComplete === true) return { items, errors: errors2, isComplete: true, kept: [] };
    const answered = new Set(items.map((row) => row.instanceName));
    const failing = /* @__PURE__ */ new Map();
    for (const error of errors2) {
      if (error.instanceName && !answered.has(error.instanceName)) collect(failing, error.instanceName, revisionOf(error));
    }
    const keep = (row) => {
      const own = revisionOf(row);
      return failing.get(row.instanceName)?.some((revision) => own === null || revision === null || revision === own) ?? false;
    };
    const lastKnown = (previous ?? []).filter((row) => isRow(row) && keep(row));
    return { items: [...items, ...lastKnown], errors: errors2, isComplete: false, kept: [...new Set(lastKnown.map((row) => row.instanceName))] };
  }
  function createQueue(JE2) {
    function queueStatus(status) {
      const raw = String(status ?? "").toLowerCase();
      const at = STATES.findIndex(([name2]) => name2 === (raw === "delayed" ? "delay" : raw));
      const [name, key, color] = STATES[at] ?? UNKNOWN_STATE;
      const accent = () => JE2.themer?.getThemeVariables?.().primaryAccent || "#00a4dc";
      return { status: name, key, label: JE2.t(key), color: color === "accent" ? accent() : color, rank: at < 0 ? STATES.length : at };
    }
    function groupQueue(rows) {
      const packs = /* @__PURE__ */ new Map();
      const groups = [];
      const single = (row) => {
        groups.push({ type: "single", item: row, episodes: [row], count: 1 });
      };
      for (const row of (rows ?? []).filter(isRow)) {
        if (row.service === "sonarr" && Number.isFinite(row.seasonNumber) && row.groupKey) {
          collect(packs, JSON.stringify([row.instanceName, row.groupKey, row.seasonNumber, String(row.status).toLowerCase(), row.progress]), row);
        } else single(row);
      }
      for (const pack of packs.values()) {
        const episodes = [...pack].sort((a, b) => (a.episodeNumber ?? 0) - (b.episodeNumber ?? 0));
        const [first] = episodes;
        if (first && episodes.length >= PACK_ROWS) groups.push({ type: "seasonPack", item: first, episodes, count: episodes.length });
        else pack.forEach(single);
      }
      return groups.sort((a, b) => queueStatus(a.item.status).rank - queueStatus(b.item.status).rank);
    }
    function queueTitle(group, itemName) {
      const { service: service2, seasonNumber, episodeNumber } = group.item;
      if (group.type === "seasonPack") return JE2.t("arr_search_season_pack", { season: seasonNumber ?? 0, count: group.count });
      const code = service2 === "sonarr" && Number.isFinite(episodeNumber) ? episodeCode(seasonNumber, episodeNumber) : "";
      return code || itemName || "—";
    }
    function collidingGroups(groups, itemName) {
      const byLabel = /* @__PURE__ */ new Map();
      for (const group of groups) collect(byLabel, JSON.stringify([group.item.instanceName, queueTitle(group, itemName)]), group);
      return new Set([...byLabel.values()].filter((alike) => alike.length > 1).flat());
    }
    return { queueStatus, groupQueue, queueTitle, collidingGroups, mergeStatus, revisionOf };
  }

  // client/src/features/arr-search/core/report.ts
  var TOAST_MS = { info: 4e3, success: 5e3, warning: 6e3, error: 6e3 };
  var NAMED_FAILURES = 3;
  function createReports(ctx2, gates2, calls2, errors2) {
    const JE2 = ctx2.core;
    function toastText(text2, tone = "info", options = {}) {
      const shown = JE2.toast?.(JE2.escapeHtml(text2), TOAST_MS[tone], { failed: tone === "warning" || tone === "error" }) ?? null;
      if (!shown && options.fallback) ctx2.peer("homeRemoval")?.showNotification?.(text2, tone === "warning" ? "error" : tone);
      return shown;
    }
    function report(handle, text2, tone = "info", options = {}) {
      if (handle?.isActive()) {
        handle.setStatus(text2, { tone, action: options.action ?? null });
        return "status";
      }
      const epoch = handle ? handle.epoch : options.epoch;
      if (epoch !== void 0 && !gates2.isCurrent(epoch)) return "dropped";
      toastText(text2, tone, { fallback: true });
      return "toast";
    }
    function failureList(failed, describe, separator) {
      const lines = failed.slice(0, NAMED_FAILURES).map(describe);
      if (failed.length > NAMED_FAILURES) lines.push(JE2.t("arr_search_more_failed", { count: failed.length - NAMED_FAILURES }));
      return lines.join(separator);
    }
    function reportDispatch(result, handle = null, epoch) {
      const say = (text2, tone) => {
        report(handle, text2, tone, { epoch });
      };
      const count = result.dispatched.length;
      const unknown = result.errors.filter((error) => error.outcomeUnknown);
      const failed = result.errors.filter((error) => !error.outcomeUnknown);
      if (!count && !unknown.length) {
        if (!failed.length) {
          say(JE2.t("arr_search_not_tracked"), "info");
          return;
        }
        say(`${JE2.t("arr_search_none_started")}: ${failureList(failed, (error) => `${error.instanceName}: ${error.reason}`, "; ")}`, "error");
        return;
      }
      if (!unknown.length && !failed.length) {
        say(gates2.downloadsAvailable() ? JE2.t("arr_search_started_downloads", { count }) : JE2.t("arr_search_started", { count }), "success");
        return;
      }
      const parts = [];
      if (count) parts.push(JE2.t("arr_search_started", { count }));
      if (unknown.length) {
        const names = unknown.map((error) => error.instanceName.trim()).filter(Boolean).join(", ");
        parts.push(names ? JE2.t("arr_search_outcome_unknown_on", { instance: names }) : JE2.t("arr_search_outcome_unknown"));
      }
      if (failed.length) parts.push(failureList(failed, ({ instanceName, reason }) => instanceName.trim() ? JE2.t("arr_search_not_started_on", { instance: instanceName.trim(), reason }) : `${JE2.t("arr_search_none_started")}: ${reason}`, " "));
      say(parts.join(" "), "warning");
    }
    async function runAutoSearch(itemId, handle = null) {
      const epoch = handle ? handle.epoch : gates2.epoch();
      try {
        const result = await calls2.autoSearch(itemId);
        if (!gates2.isCurrent(epoch)) return null;
        reportDispatch(result, handle, epoch);
        return result;
      } catch (error) {
        if (!gates2.isCurrent(epoch)) return null;
        console.warn(LOG, "search failed:", errors2.failureKind(error));
        const failure = errors2.describeWriteError(error);
        report(handle, failure.text, failure.tone, { epoch });
        return null;
      }
    }
    return { toast: toastText, report, reportDispatch, runAutoSearch };
  }

  // client/src/features/arr-search/core/core-entry.ts
  var { JE, ctx, registry } = arrSearchHost();
  var gates = createGates(JE);
  var calls = createCalls(JE, () => {
    opening.forgetOpening();
  });
  var opening = createOpening(JE, gates, calls);
  var errors = createErrors(JE);
  var reports = createReports(ctx, gates, calls, errors);
  var core = {
    ...gates,
    ...calls,
    ...opening,
    ...errors,
    routeKey,
    ...reports,
    ...createFormatters(JE),
    ...createQueue(JE),
    ...createDom(JE),
    ...createDialogs(ctx, gates, reports.toast),
    timing: { pollMs: 1e4, maxPolls: 60 }
  };
  Object.assign(registry, core);
})();
})();
//# sourceMappingURL=arr-search-core.js.map
