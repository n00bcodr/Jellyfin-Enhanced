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
  function seerrCoreHost() {
    const host = window;
    const JE = host.JellyfinEnhanced;
    if (!JE) throw new Error("Jellyfin Enhanced must be initialized before the Seerr core group");
    return { JE, window: host, document, apiClient: () => host.ApiClient, liveBridge: () => host.JellyfinEnhanced };
  }

  // client/generated-shared/stub/client/src/features/seerr/core/decode.ts
  var shared = /* @__PURE__ */ sharedModule("features/seerr/core/decode");
  var export23 = /* @__PURE__ */ sharedExport(shared, "isUserQuota");

  // client/generated-shared/stub/client/src/features/seerr/core/display.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/seerr/core/display");
  var export3 = /* @__PURE__ */ sharedExport(shared2, "formatNextReset");
  var export4 = /* @__PURE__ */ sharedExport(shared2, "formatQuotaLine");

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
  var RequestNotSentError = class extends Error {
    /** `unread`: what had to be known first could not be read; `status`: the answer to that. */
    constructor(reason, detail, status = null) {
      super(detail);
      this.reason = reason;
      this.status = status;
      this.name = "SeerrRequestNotSent";
    }
  };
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

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // client/src/features/seerr/core/ui/quota.ts
  function installQuota(host) {
    const { JE, document: document2 } = host;
    if (!firstInstall(JE, "ui-quota")) return;
    const ui = JE.jellyseerrUI || (JE.jellyseerrUI = {});
    const internals = groupInternals(JE);
    const t = JE.t;
    const quotaEnabled = () => JE.pluginConfig?.JellyseerrShowQuotaInfo !== false;
    function isQuotaError(error) {
      return quotaEnabled() && classifyFailure(error, true) === "quota";
    }
    const nextReset = (resetAt) => export3(resetAt, Date.now(), t);
    const quotaLine = (quota, type) => export4(quota, type, Date.now(), t);
    function buildQuotaChip(value, mediaType) {
      if (!export23(value)) return null;
      const side = mediaType === "tv" ? value.tv : value.movie;
      const line = quotaLine(side, mediaType === "tv" ? "tv" : "movie");
      if (!line.text || line.unlimited) return null;
      const chip = document2.createElement("div");
      chip.className = "jellyseerr-quota-chip";
      const remaining = Number(side?.remaining);
      if (line.restricted) chip.classList.add("jellyseerr-quota-chip-restricted");
      else if (remaining > 0 && remaining <= 2) chip.classList.add("jellyseerr-quota-chip-warning");
      chip.textContent = line.text;
      const sub = (text3) => {
        const element = document2.createElement("div");
        element.className = "jellyseerr-quota-chip-sub";
        element.textContent = text3;
        chip.appendChild(element);
      };
      if (line.restricted) sub(t("jellyseerr_quota_restricted_hint"));
      if (line.resetText) sub(line.resetText);
      return chip;
    }
    let last = null;
    JE.session?.onUserChange?.("seerr-quota-line", () => {
      last = null;
    });
    async function showQuotaLine(mount, mediaType, wanted, className) {
      const api = JE.jellyseerrAPI;
      if (!api) return;
      const origin = captureOrigin(host);
      const line = (quota) => {
        const chip = quotaEnabled() ? buildQuotaChip(quota, mediaType) : null;
        if (className) chip?.classList.add(className);
        return chip;
      };
      const place = line(last);
      if (place) {
        place.style.visibility = "hidden";
        mount.insertBefore(place, mount.firstChild);
      }
      try {
        const quota = await api.fetchUserQuota();
        if (!origin.current()) return;
        last = quota;
        if (!mount.isConnected || !wanted()) return;
        const chip = line(quota);
        if (place?.isConnected) place.replaceWith(...chip ? [chip] : []);
        else if (chip) mount.insertBefore(chip, mount.firstChild);
      } catch (error) {
        console.warn(`${LOG_UI} Quota chip render failed:`, error);
      }
    }
    async function showQuotaErrorDialog(error, mediaType) {
      const origin = captureOrigin(host);
      const quota = await JE.jellyseerrAPI?.fetchUserQuota?.({ skipCache: true }) ?? null;
      if (!origin.current()) return;
      const upstreamMessage = errorBody(error).message || "";
      const lines = [];
      if (upstreamMessage) lines.push(upstreamMessage);
      if (quota) {
        const movie = quotaLine(quota.movie, "movie");
        const tv = quotaLine(quota.tv, "tv");
        const [lead, other] = mediaType === "tv" ? [tv, movie] : [movie, tv];
        if (lead.text) lines.push(lead.text);
        if (lead.resetText) lines.push(lead.resetText);
        if (other.text) lines.push(other.text);
      }
      lines.push(t("jellyseerr_quota_dialog_hint"));
      const title = t("jellyseerr_quota_dialog_title");
      const message = lines.map((line) => escapeHtml(line)).join("<br><br>");
      const dashboard = host.window.Dashboard;
      if (typeof dashboard?.alert === "function") {
        try {
          dashboard.alert({ title, message });
          return;
        } catch (dialogError) {
          console.warn(`${LOG_UI} Dashboard.alert threw, falling back to toast:`, dialogError);
        }
      }
      if (!origin.current()) return;
      JE.toast?.(escapeHtml(`${title}: ${lines.join(" — ")}`), 8e3, { failed: true });
    }
    ui.isQuotaError = isQuotaError;
    ui.showQuotaErrorDialog = showQuotaErrorDialog;
    ui.showQuotaLine = showQuotaLine;
    ui.buildQuotaChip = buildQuotaChip;
    internals.isQuotaError = isQuotaError;
    internals.formatNextReset = nextReset;
    internals.formatQuotaLine = quotaLine;
    internals.buildQuotaChip = buildQuotaChip;
    internals.showQuotaLine = showQuotaLine;
    internals.showQuotaErrorDialog = showQuotaErrorDialog;
  }

  // client/src/features/seerr/core/ui/quota-entry.ts
  installQuota(seerrCoreHost());
})();
})();
//# sourceMappingURL=ui-quota.js.map
