(() => {
"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };

  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }
  function publishSharedModules(modules) {
    const JE = window.JellyfinEnhanced;
    if (!JE) return;
    const core = JE.core ?? (JE.core = {});
    let registry = core.sharedModules;
    if (!registry) {
      registry = /* @__PURE__ */ Object.create(null);
      Object.defineProperty(core, "sharedModules", { value: registry, configurable: true, writable: true, enumerable: false });
    }
    for (const [id, namespace] of Object.entries(modules)) registry[id] ?? (registry[id] = namespace);
  }

  // client/src/features/downloads/runtime.ts
  var runtime_exports = {};
  __export(runtime_exports, {
    runtime: () => runtime
  });

  // client/src/features/downloads/active-container.ts
  var CONTAINER_ID = "je-downloads-container";
  function standaloneContainer(state) {
    if (!state.pageVisible) return null;
    const page = document.getElementById("je-downloads-page");
    return page && !page.classList.contains("hide") ? page.querySelector(`#${CONTAINER_ID}`) : null;
  }
  function tabContainer(state) {
    const tab = state._customTabContainer;
    return tab && document.contains(tab) && !window.location.hash.includes("userpluginsettings") ? tab : null;
  }
  function activeContainer(state) {
    return standaloneContainer(state) ?? tabContainer(state) ?? document.getElementById(CONTAINER_ID);
  }

  // client/src/features/shared/tab-container.ts
  var isHomeAddress = (hash) => /^(?:#!?\/home(?:\.html)?(?:[?#].*)?)?$/.test(hash);
  var KEEP_MS = 30 * 6e4;

  // client/src/features/downloads/runtime.ts
  function runtime(deps) {
    if (deps.P.runtime) return deps.P.runtime;
    const { JE, P, host } = deps;
    let generation = 0, disposed = false;
    const place = () => !host.document ? null : isHomeAddress(host.location.hash) ? "home" : host.location.pathname + host.location.hash;
    let workRoute = place();
    const lanes = /* @__PURE__ */ new Map();
    const removers = [];
    const identityLease = () => {
      const api = host.ApiClient, epoch = JE.session?.getEpoch();
      const serverId = () => typeof api?.serverId === "function" ? api.serverId() : api?.serverId;
      const identity = api?.getCurrentUserId(), server = api?.serverAddress?.(), base = api?.getUrl("/"), token = api?.accessToken?.(), id = serverId();
      return { current: () => !disposed && !!host.document && host.ApiClient === api && (epoch === void 0 || JE.session?.isCurrent(epoch) === true) && api?.getCurrentUserId() === identity && api?.serverAddress?.() === server && api?.getUrl("/") === base && api?.accessToken?.() === token && serverId() === id };
    };
    const owner = {
      cleanup(callback) {
        removers.push(callback);
      },
      installed: /* @__PURE__ */ new Set(),
      captureIdentity: identityLease,
      capture(lane) {
        const version = generation, identity = identityLease();
        const route = workRoute = place();
        const container = P.state ? activeContainer(P.state) : document.getElementById("je-downloads-container");
        const serial = lane ? (lanes.get(lane) || 0) + 1 : 0;
        if (lane) lanes.set(lane, serial);
        const here = () => !disposed && identity.current() && (!container || container.isConnected && !container.closest(".hide, [hidden]") && (!container.closest(".tabContent") || container.closest(".tabContent")?.classList.contains("is-active") === true)) && place() === route;
        return { here, current: () => generation === version && (!lane || lanes.get(lane) === serial) && here() };
      },
      invalidate() {
        generation++;
        if (P.state) {
          P.state.isLoading = false;
        }
      },
      listen(target, event, callback, capture = false) {
        target.addEventListener(event, callback, capture);
        removers.push(() => target.removeEventListener(event, callback, capture));
      },
      dispose() {
        disposed = true;
        owner.invalidate();
        removers.splice(0).forEach((remove) => remove());
        if (P.state?.pollTimer) {
          clearInterval(P.state.pollTimer);
          P.state.pollTimer = null;
        }
      }
    };
    P.runtime = owner;
    const navigated = () => {
      if (place() !== workRoute) owner.invalidate();
    };
    owner.listen(host, "hashchange", navigated);
    owner.listen(host, "popstate", navigated);
    owner.listen(host, "je:navigate", navigated);
    owner.listen(document, "viewhide", (event) => {
      if (event.target instanceof Element && (event.target.id === "je-downloads-page" || event.target.contains(P.state ? activeContainer(P.state) : document.getElementById("je-downloads-container")))) owner.invalidate();
    });
    JE.core?.lifecycle?.register("arr-requests-page").track(() => owner.dispose());
    return owner;
  }

  // client/src/features/downloads/host.ts
  var host_exports = {};
  __export(host_exports, {
    downloadsHost: () => downloadsHost
  });
  function downloadsHost() {
    var _a;
    const host = window;
    const JE = host.JellyfinEnhanced;
    if (!JE) throw new Error("Downloads loaded before Jellyfin Enhanced");
    const ctx = featureContext("downloads", JE, {
      facades: ["downloadsPage", "initializeDownloadsPage", "requestsTabBadge"],
      internalSlots: ["requestsPage"],
      internalsObject: () => JE.internals || (JE.internals = {})
    });
    const P = (_a = ctx.own).requestsPage || (_a.requestsPage = {});
    return { JE, P, host, ctx, getApi: () => {
      if (!host.ApiClient) throw new Error("API client unavailable");
      return host.ApiClient;
    } };
  }

  // client/generated-shared/publish/js/arr/requests/requests-page-styles.js.ts
  publishSharedModules({ "features/downloads/runtime": runtime_exports, "features/downloads/host": host_exports });

  // client/src/features/downloads/downloads.css
  var downloads_default = `
        :root { --je-ink: var(--jf-palette-text-primaryChannel, 255 255 255); --je-ground: var(--jf-palette-common-backgroundChannel, 0 0 0); }
        .je-msym-rounded {
            font-family: 'JE Material Symbols Rounded';
            font-weight: normal;
            font-style: normal;
            font-size: 24px;
            line-height: 1;
            letter-spacing: normal;
            text-transform: none;
            display: inline-block;
            white-space: nowrap;
            word-wrap: normal;
            direction: ltr;
            -webkit-font-feature-settings: 'liga';
            -moz-font-feature-settings: 'liga';
            font-feature-settings: 'liga';
            -webkit-font-smoothing: antialiased;
        }
        .je-downloads-page {
            padding: 2em;
            max-width: 85vw;
            margin: 0 auto;
            position: relative;
            z-index: 1;
        }
        .je-downloads-section {
            margin-bottom: 2em;
        }
        .je-downloads-section h2 {
            display: flex;
            align-items: center;
            gap: 0.5em;
            font-size: 1.5em;
            margin-bottom: 1em;
        }
        .je-downloads-section h2 .je-section-icon {
            font-size: 1.15em;
            /* centred on the lowercase letters rather than the capitals */
            position: relative;
            top: 0.06em;
        }
        .je-downloads-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(min(340px, 100%), 1fr));
          gap: 1.1em;
        }
        .je-requests-more { margin-top: 1.1em; }
        .je-download-card, .je-request-card {
            background: rgba(128,128,128,0.1);
            border-radius: 0.25em;
            overflow: hidden;
        }
        .je-download-card-content {
          display: flex;
          gap: 1em;
          padding: 1.15em;
        }
        .je-download-poster, .je-request-poster {
            border-radius: 0.5em;
            object-fit: cover;
            flex-shrink: 0;
        }
        .je-download-poster {
          width: 72px;
          height: 108px;
        }
        .je-request-poster {
            width: 80px;
            height: 120px;
            max-height: 120px;
        }
        .je-download-poster.placeholder, .je-request-poster.placeholder {
            display: flex;
            align-items: center;
            justify-content: center;
            background: rgba(128,128,128,0.15);
            opacity: 0.5;
        }
        .je-download-info, .je-request-info {
            flex: 1;
            min-width: 0;
            display: flex;
            flex-direction: column;
            gap: 0.3em;
        }
        .je-download-title, .je-request-title {
            font-weight: 600;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        .je-download-subtitle, .je-request-year {
            font-size: 0.85em;
            opacity: 0.7;
        }
        .je-download-meta {
            display: flex;
            gap: 0.5em;
            flex-wrap: wrap;
            margin-top: auto;
        }
        .je-download-badge {
          font-size: 0.72rem;
          padding: 0.3rem 0.6rem;
          border-radius: 999px;
          text-transform: uppercase;
          font-weight: 700;
          color: #fff;
          /* Darkens the colour of the state, or white cannot be read on it. */
          box-shadow: inset 0 0 0 10em rgba(0,0,0,0.55);
        }
        .je-arr-badge {
          box-shadow: none;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 0.25em;
          padding: 0;
          background: transparent;
        }
        .je-arr-badge img {
          width: 18px;
          height: 18px;
          object-fit: contain;
          filter: drop-shadow(0 1px 2px rgba(0,0,0,0.35));
        }
        .je-download-progress-container {
            padding: 0 1em 1em;
        }
        .je-download-progress {
            height: 4px;
            background: rgba(128,128,128,0.2);
            border-radius: 2px;
            overflow: hidden;
        }
        .je-download-progress-bar {
            height: 100%;
            transition: width 0.3s ease;
        }
        .je-download-stats {
          display: flex;
          justify-content: space-between;
          font-size: 1em;
          opacity: 0.95;
          margin-top: 0.6em;
        }
        .je-requests-tabs,
        .je-issues-tabs {
            display: flex;
            gap: 0.5em;
            margin-bottom: 1em;
            flex-wrap: wrap;
        }
        .je-requests-tab.emby-button,
        .je-issues-tab.emby-button {
            background: transparent;
            border: 1px solid rgba(255,255,255,0.3);
            color: inherit;
            padding: 0.5em 1em;
            border-radius: 4px;
            cursor: pointer;
            opacity: 0.7;
            transition: all 0.2s;
        }
        .je-requests-tab.emby-button:hover,
        .je-issues-tab.emby-button:hover {
            opacity: 1;
            background: rgba(255,255,255,0.1);
        }
        .je-requests-tab.emby-button.active,
        .je-issues-tab.emby-button.active {
            opacity: 1;
        }
        .je-request-card {
            display: flex;
            gap: 1em;
            padding: 1em .75em;
            overflow: visible;
        }
        .je-request-poster-col {
            display: flex;
            flex-direction: column;
            align-items: center;
            flex-shrink: 0;
        }
        .je-request-info {
            overflow: hidden;
            min-width: 0;
        }
        .je-request-header {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            gap: 0.5em;
            margin-bottom: 0.5em;
            min-width: 0;
        }
        .je-request-header > div:first-child {
            min-width: 0;
            flex: 1;
            overflow: hidden;
        }
        .je-request-title {
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            display: block;
        }
        .je-request-title-link {
            cursor: pointer;
            color: inherit;
            text-decoration: none;
        }
        .je-request-title-link:hover,
        .je-request-title-link:focus-visible,
        .layout-tv .je-request-title-link:focus {
            text-decoration: underline;
        }
        .je-request-title-link:focus-visible,
        .layout-tv .je-request-title-link:focus {
            outline: 2px solid currentColor;
            outline-offset: -2px;
        }
        .je-request-meta {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 0.5em;
          font-size: 0.85em;
          opacity: 0.8;
          margin-top: 0.5em;
        }
        .je-request-meta-left { display: inline-flex; align-items: center; gap: 0.5em; min-width: 0; }
        .je-request-avatar {
            width: 24px;
            height: 24px;
            border-radius: 50%;
            object-fit: cover;
        }
        .je-request-actions {
            margin-top: 1em;
        }
        .je-request-watch-btn {
          color: inherit;
          border: none;
          padding: 0.45em;
          border-radius: 50%;
          cursor: pointer;
          width: 36px;
          height: 36px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
        }
        .je-request-watch-btn:hover { opacity: 0.9; }
        .je-request-watch-btn .material-icons { font-size: 20px; }
        .je-request-external-links {
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .je-request-external-link {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          opacity: 0.75;
          transition: opacity 0.15s;
          margin: 1em 0em 0em 0em;
          padding: 0.75em;
        }
        .je-request-external-link:hover { opacity: 1; }
        .je-request-external-link img {
          width: 16px;
          height: 16px;
          object-fit: contain;
          filter: drop-shadow(0 1px 2px rgba(0,0,0,0.35));
        }
        .je-request-external-links:empty { display: none; }
        .je-request-approve-btn, .je-request-decline-btn, .je-request-remove-btn, .je-request-options-btn {
          border: none;
          padding: 0.45em;
          border-radius: 50%;
          cursor: pointer;
          width: 36px;
          height: 36px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          margin-left: 6px;
        }
        .je-request-approve-btn { background: #4caf50; color: #fff; }
        .je-request-decline-btn { background: #f44336; color: #fff; }
        .je-request-approve-btn:hover:not(:disabled):not([aria-disabled="true"]) { background: #43a047; }
        .je-request-decline-btn:hover:not(:disabled):not([aria-disabled="true"]) { background: #e53935; }
        .je-request-options-btn { background: rgba(255,255,255,0.12); color: inherit; }
        .je-request-options-btn:hover:not(:disabled):not([aria-disabled="true"]) { background: rgba(255,255,255,0.25); }
        .je-request-remove-btn { background: rgba(255,255,255,0.12); color: #ff8a80; }
        .je-request-remove-btn:hover:not(:disabled):not([aria-disabled="true"]) { background: #c62828; color: #fff; }
        .je-request-approve-btn .material-icons,
        .je-request-decline-btn .material-icons,
        .je-request-options-btn .material-icons,
        .je-request-remove-btn .material-icons { font-size: 20px; }
        .je-request-approve-btn:disabled, .je-request-approve-btn[aria-disabled="true"],
        .je-request-decline-btn:disabled, .je-request-decline-btn[aria-disabled="true"],
        .je-request-options-btn:disabled, .je-request-options-btn[aria-disabled="true"],
        .je-request-remove-btn:disabled, .je-request-remove-btn[aria-disabled="true"] { opacity: 0.5; cursor: default; }
        .je-issues-section h2 {
          font-size: 1.5em;
          margin-bottom: 1em;
        }
        .je-issue-card {
          display: flex;
          gap: 1em;
          padding: 1em;
          background: rgba(128,128,128,0.1);
          border-radius: 0.25em;
          overflow: visible;
        }
        .je-issue-info {
          flex: 1;
          min-width: 0;
          display: flex;
          flex-direction: column;
          gap: 0.35em;
        }
        .je-issue-title-row {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 0.4em;
          min-width: 0;
        }
        .je-skeleton-text.je-issue-untitled {
          display: inline-block;
          width: 9em;
          max-width: 100%;
          margin: 0;
          vertical-align: middle;
        }
        .je-issue-title {
          font-weight: 600;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          max-width: 100%;
        }
        .je-issue-summary {
          font-size: 0.85em;
          opacity: 0.8;
          display: flex;
          flex-wrap: wrap;
          gap: 0.4em;
          align-items: center;
          width: 100%;
        }
        .je-issue-view-btn {
          background: transparent;
          border: none;
          color: inherit;
          width: 28px;
          height: 28px;
          border-radius: 50%;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          opacity: 0.8;
          margin-left: auto;
          transition: opacity 0.2s;
        }
        .je-issue-view-btn:hover { opacity: 1; }
        .je-issue-view-btn.is-disabled { opacity: 0.35; cursor: not-allowed; }
        .je-issue-view-btn .material-icons { font-size: 18px; }
        .je-issue-message {
          font-size: 0.9em;
          opacity: 0.85;
          display: -webkit-box;
          -webkit-line-clamp: 2;
          -webkit-box-orient: vertical;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .je-issue-status-chip {
          font-size: 0.7em;
          font-weight: 700;
          letter-spacing: 0.04em;
          text-transform: uppercase;
          padding: 0.25em 0.6em;
          border-radius: 999px;
          border: 1px solid rgba(255,255,255,0.12);
        }
        .je-issue-status-open { background: rgba(234, 179, 8, 0.25); color: rgba(var(--je-ink) / .96); border-color: rgba(234, 179, 8, 0.5); }
        .je-issue-status-resolved { background: rgba(34, 197, 94, 0.25); color: rgba(var(--je-ink) / .96); border-color: rgba(34, 197, 94, 0.5); }
        .je-issue-type-chip {
          font-size: 0.7em;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.04em;
          padding: 0.25em 0.6em;
          border-radius: 999px;
          background: rgba(59, 130, 246, 0.25);
          border: 1px solid rgba(59, 130, 246, 0.5);
          color: rgba(var(--je-ink) / .96);
        }
        .je-pagination {
            display: flex;
            justify-content: center;
            align-items: center;
            gap: 1em;
            margin-top: 1.5em;
        }
        .je-pagination .emby-button {
            background: transparent;
            border: 1px solid rgba(255,255,255,0.3);
            color: inherit;
            padding: 0.5em 1em;
            border-radius: 4px;
            cursor: pointer;
            opacity: 0.7;
            transition: all 0.2s;
        }
        .je-pagination .emby-button:hover:not(:disabled) {
            opacity: 1;
            background: rgba(255,255,255,0.1);
        }
        .je-pagination .emby-button:disabled { opacity: 0.3; cursor: not-allowed; }
        .je-empty-state {
            text-align: center;
            padding: 3em;
            opacity: 0.5;
        }
        .je-loading {
            display: flex;
            justify-content: center;
            padding: 2em;
        }
        .je-requests-status-chip {
          display: inline-flex;
          align-items: center;
          padding: 0.3rem 0.6rem;
          margin-top: 0.7rem;
          border-radius: 999px;
          font-weight: 700;
          letter-spacing: 0.02em;
          font-size: 0.72rem;
          text-transform: uppercase;
          background: rgba(var(--je-ink) / 0.08);
          border: 1px solid rgba(var(--je-ink) / 0.18);
          color: rgba(var(--je-ink) / .96);
        }
        .je-requests-status-chip.je-chip-available { background: rgba(34, 197, 94, 0.25); color: rgba(var(--je-ink) / .96); border-color: rgba(34, 197, 94, 0.5); }
        .je-requests-status-chip.je-chip-partial { background: rgba(234, 179, 8, 0.25); color: rgba(var(--je-ink) / .96); border-color: rgba(234, 179, 8, 0.5); }
        .je-requests-status-chip.je-chip-processing { background: rgba(59, 130, 246, 0.25); color: rgba(var(--je-ink) / .96); border-color: rgba(59, 130, 246, 0.5); }
        .je-requests-status-chip.je-chip-requested { background: rgba(168, 85, 247, 0.25); color: rgba(var(--je-ink) / .96); border-color: rgba(168, 85, 247, 0.5); }
        .je-requests-status-chip.je-chip-pending { background: rgba(234, 179, 8, 0.25); color: rgba(var(--je-ink) / .96); border-color: rgba(234, 179, 8, 0.5); }
        .je-requests-status-chip.je-chip-declined { background: rgba(248, 113, 113, 0.25); color: rgba(var(--je-ink) / .96); border-color: rgba(248, 113, 113, 0.5); }
        .je-requests-status-chip.je-chip-blocklisted { background: rgba(245, 158, 11, 0.25); color: rgba(var(--je-ink) / .96); border-color: rgba(245, 158, 11, 0.5); }
        .je-requests-status-chip.je-chip-deleted { background: rgba(220, 38, 38, 0.22); color: rgba(var(--je-ink) / .96); border-color: rgba(248, 113, 113, 0.55); }
        .je-requests-status-chip.je-chip-coming-soon { background: rgba(156, 39, 176, 0.25); color: rgba(var(--je-ink) / .96); border-color: rgba(156, 39, 176, 0.5); }
        .je-requests-status-chip.je-chip-orphaned { background: rgba(148, 163, 184, 0.14); color: #aab4c4; border: 1px dashed rgba(148, 163, 184, 0.6); }
        .je-request-card-orphaned { opacity: 0.82; }
        .je-request-card-orphaned .je-request-poster { filter: grayscale(0.7); }
        .je-release-date-chip {
          display: inline-flex;
          align-items: center;
          padding: 0.3rem 0.6rem;
          margin-left: 0.5rem;
          border-radius: 999px;
          font-weight: 700;
          letter-spacing: 0.02em;
          font-size: 0.72rem;
          text-transform: uppercase;
          background: rgba(156, 39, 176, 0.25);
          border: 1px solid rgba(156, 39, 176, 0.5);
          color: rgba(var(--je-ink) / .96);
        }
        /* Centred in the row the icon still rides a little above the capitals (about 0.75px in Quicksand);
           a transform, unlike top, is not rounded to a whole pixel. */
        .je-release-date-icon { font-size: 1em; margin-right: 3px; vertical-align: middle; line-height: 1; transform: translateY(0.05em); }
        /* Centred as a row: on a shared text line the date chip would take its icon's baseline and sit off. */
        .je-request-chips {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 0.5rem;
          margin-top: 0.7rem;
        }
        .je-request-chips > .je-requests-status-chip { margin-top: 0; }
        .je-request-chips > .je-release-date-chip { margin-left: 0; }
        .je-release-date-chip sup,
        .je-requests-status-chip sup,
        .je-request-title sup {
          font-size: 0.6em;
          opacity: 0.85;
          margin-bottom: 1em;
          margin-right: 0.25em;
          text-transform: lowercase;
        }
        .je-downloads-controls {
          display: flex;
          flex-direction: column;
          gap: 1em;
          margin-bottom: 1.5em;
        }
        .je-downloads-tabs {
          display: flex;
          gap: 0.5em;
          flex-wrap: wrap;
          align-items: center;
        }
        .je-downloads-tab.emby-button {
          background: transparent;
          border: 1px solid rgba(255,255,255,0.3);
          color: inherit;
          padding: 0.5em 1em;
          border-radius: 4px;
          cursor: pointer;
          opacity: 0.7;
          transition: all 0.2s;
          display: inline-flex;
          align-items: center;
          gap: 0.5em;
        }
        .je-downloads-tab.emby-button:hover {
          opacity: 1;
          background: rgba(255,255,255,0.1);
        }
        .je-downloads-tab.emby-button.active {
          opacity: 1;
        }
        .je-downloads-search-toggle {
          background: transparent;
          border: 1px solid rgba(255,255,255,0.3);
          color: inherit;
          padding: 0.5em;
          border-radius: 4px;
          cursor: pointer;
          opacity: 0.7;
          transition: all 0.2s;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 36px;
          height: 36px;
        }
        .je-downloads-search-toggle:hover {
          opacity: 1;
          background: rgba(255,255,255,0.1);
        }
        .je-downloads-search-toggle.active {
          opacity: 1;
          background: rgba(255,255,255,0.15);
        }
        @media (forced-colors: active) {
          .je-downloads-tab.emby-button.active, .je-requests-tab.emby-button.active, .je-issues-tab.emby-button.active,
          .je-downloads-search-toggle.active { forced-color-adjust: none; background: Highlight; color: HighlightText; }
          .je-download-progress { outline: 1px solid CanvasText; }
          .je-download-progress-bar { forced-color-adjust: none; }
        }
        .je-downloads-search-toggle .material-icons {
          font-size: 20px;
        }
        .je-downloads-tab-count {
          font-size: 0.8em;
          padding: 0.2em 0.5em;
          background: rgba(255,255,255,0.5);
          border-radius: 999px;
          min-width: 20px;
          text-align: center;
        }
        .je-downloads-search-container {
          display: flex;
          align-items: center;
          gap: 0.5em;
          position: relative;
          width: 100%;
          animation: slideDown 0.2s ease-out;
        }
        @keyframes slideDown {
          from {
            opacity: 0;
            transform: translateY(-10px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
        .je-downloads-search-icon {
          position: absolute;
          left: 0.7em;
          font-size: 20px;
          opacity: 0.5;
          pointer-events: none;
        }
        .je-downloads-search-input {
          background: rgba(255,255,255,0.08);
          border: 1px solid rgba(255,255,255,0.2);
          color: inherit;
          padding: 0.6em 0.9em 0.6em 2.5em;
          border-radius: 4px;
          font-size: 0.9em;
          flex: 1;
          width: 100%;
          transition: all 0.2s;
        }
        .je-downloads-search-input:focus {
          outline: none;
          border-color: rgba(255,255,255,0.4);
          background: rgba(255,255,255,0.12);
        }
        .je-downloads-search-input:focus + .je-downloads-search-icon {
          opacity: 0.7;
        }
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
    `;

  // client/src/features/downloads/styles.ts
  function install(deps) {
    const { JE, P } = deps;
    const life = runtime(deps);
    if (life.installed.has("styles")) return;
    life.installed.add("styles");
    const CSS_STYLES = downloads_default;
    function injectStyles(opened = true) {
      if (!document.getElementById("je-downloads-styles")) JE.core.ui.injectCss("je-downloads-styles", CSS_STYLES);
      if (opened && !document.getElementById("je-downloads-theme-colors")) injectThemeColors();
    }
    function injectThemeColors() {
      const themeVars = JE.themer?.getThemeVariables() || {};
      const primaryAccent = themeVars.primaryAccent || "#00a4dc";
      JE.core.ui.injectCss("je-downloads-theme-colors", `
      .je-requests-tab.emby-button.active,
      .je-issues-tab.emby-button.active,
      .je-downloads-tab.emby-button.active {
        background: ${primaryAccent} !important;
        border-color: ${primaryAccent} !important;
      }
      .je-request-watch-btn {
        background: ${primaryAccent} !important;
      }
    `);
    }
    P.injectStyles = injectStyles;
  }

  // client/src/features/downloads/styles-entry.ts
  install(downloadsHost());
})();
})();
//# sourceMappingURL=requests-page-styles.js.map
