(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }

  // client/src/features/arr-search/host.ts
  function arrSearchHost() {
    var _a;
    const JE2 = window.JellyfinEnhanced;
    if (!JE2) throw new Error("arr Search loaded before Jellyfin Enhanced");
    const ctx = featureContext("arr-search", JE2, {
      internalSlots: ["arrSearch"],
      internalsObject: () => JE2.internals ?? (JE2.internals = {})
    });
    return { JE: JE2, ctx, registry: (_a = ctx.own).arrSearch ?? (_a.arrSearch = {}) };
  }
  function arrSearchRuntime() {
    const access = arrSearchHost();
    if (!hasCore(access.registry)) throw new Error("arr Search: arr-search-core.js must load first");
    return { ...access, runtime: access.registry };
  }
  var hasCore = (registry) => typeof registry.openDialog === "function";
  var LOG = "🪼 Jellyfin Enhanced [arr Search]:";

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

  // client/src/features/shared/idle-control.ts
  var isIdle = (control) => control.getAttribute("aria-disabled") === "true";
  function swallow(event) {
    if (!isIdle(event.currentTarget)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function setIdle(control, off) {
    control.addEventListener("click", swallow, true);
    if (off) {
      control.setAttribute("aria-disabled", "true");
      pressOnce();
    } else control.removeAttribute("aria-disabled");
  }

  // client/src/features/arr-search/error-list.ts
  function errorLine(error) {
    const name = error.instanceName.trim();
    return name ? `${name}: ${error.reason}` : error.reason;
  }
  function errorList(runtime2, errors) {
    if (!errors.length) return [];
    const list = runtime2.el("div", "je-as-errors");
    for (const error of errors) list.append(runtime2.el("div", "", errorLine(error)));
    return [list];
  }

  // client/src/features/arr-search/manage/add-form.ts
  function availabilityLabel(JE2, value) {
    switch (value) {
      case "announced":
        return JE2.t("arr_search_availability_announced");
      case "inCinemas":
        return JE2.t("arr_search_availability_in_cinemas");
      case "released":
        return JE2.t("arr_search_availability_released");
      default:
        return value;
    }
  }
  function buildAddForm(JE2, runtime2, instanceName, service, options) {
    const quality = runtime2.buildSelect({
      label: JE2.t("arr_search_quality_profile"),
      options: options.qualityProfiles.map(({ id, name }) => ({ value: String(id), label: name || String(id) }))
    });
    const folder = runtime2.buildSelect({
      label: JE2.t("arr_search_root_folder"),
      options: options.rootFolders.map(({ path, freeSpace }) => ({
        value: path,
        label: freeSpace !== null && freeSpace > 0 ? JE2.t("arr_search_root_folder_free", { path, free: runtime2.formatSize(freeSpace) }) : path
      }))
    });
    const availabilities = service === "radarr" ? options.minimumAvailabilityOptions : [];
    const availability = availabilities.length ? runtime2.buildSelect({
      label: JE2.t("arr_search_min_availability"),
      options: availabilities.map((value) => ({ value, label: availabilityLabel(JE2, value) })),
      value: "released"
    }) : null;
    const seriesType = service === "sonarr" ? runtime2.buildSelect({
      label: JE2.t("arr_search_series_type"),
      // "auto" keeps the type the server's lookup found.
      options: [
        { value: "auto", label: JE2.t("arr_search_series_type_auto") },
        { value: "standard", label: JE2.t("arr_search_series_type_standard") },
        { value: "daily", label: JE2.t("arr_search_series_type_daily") },
        { value: "anime", label: JE2.t("arr_search_series_type_anime") }
      ]
    }) : null;
    const monitored = runtime2.buildCheck({ label: JE2.t("arr_search_monitored") });
    const searchOnAdd = runtime2.buildCheck({ label: JE2.t("arr_search_search_on_add") });
    const element = runtime2.el("div", "je-as-form");
    element.append(
      runtime2.el("h3", "je-as-form-title", JE2.t("arr_search_add_to_named", { name: instanceName })),
      quality.field,
      folder.field,
      ...[availability, seriesType].flatMap((choice) => choice ? [choice.field] : []),
      monitored.field,
      searchOnAdd.field
    );
    return {
      element,
      values: () => ({
        qualityProfileId: Number(quality.select.value),
        rootFolderPath: folder.select.value,
        monitored: monitored.input.checked,
        searchOnAdd: searchOnAdd.input.checked,
        minimumAvailability: availability?.select.value ?? null,
        seriesType: seriesType?.select.value ?? null
      })
    };
  }

  // client/src/features/arr-search/manage/context-changes.ts
  var isUnresolved = (context) => !context.targets.length && !context.resolutionComplete;
  var isPartial = (context) => context.targets.length > 0 && !context.resolutionComplete;
  var sameInstances = (a, b) => {
    const names = (list) => JSON.stringify([...new Set(list.map((entry) => entry.instanceName))].sort());
    return names(a) === names(b);
  };
  var hasContextChanged = (shown, next) => next.resolutionComplete || !sameInstances(next.targets, shown.targets) || !sameInstances(next.errors, shown.errors);
  function haveTargetsMoved(shown, status) {
    const revisions = new Map(shown.targets.map((target) => [target.instanceName, target.revision]));
    const moved = [...status.items, ...status.errors, ...status.targets ?? []].some(({ instanceName, revision }) => {
      const known = revisions.get(instanceName);
      return Boolean(revision && known) && known !== revision;
    });
    return moved || status.targets !== void 0 && status.isComplete && !sameInstances(status.targets, shown.targets);
  }

  // client/src/features/arr-search/manage/instance-rows.ts
  var hasAllFiles = (context, target) => context.kind === "movie" || context.kind === "episode" || target.episodeCount !== null && target.episodeFileCount !== null && target.episodeFileCount >= target.episodeCount;
  function targetRow(JE2, runtime2, context, target, onChange) {
    const { el } = runtime2;
    const name = el("div", "je-as-target-name");
    name.append(el("span", "", target.instanceName));
    const files = runtime2.targetFileLabel(context.kind, target);
    if (files) name.append(el("span", hasAllFiles(context, target) ? "je-as-badge je-as-badge-ok" : "je-as-badge", files));
    const { field, input } = runtime2.buildCheck({
      label: runtime2.monitorScopeLabel(context.kind),
      checked: target.monitored,
      isSwitch: true,
      ariaLabel: JE2.t("arr_search_monitored_in", { instance: target.instanceName }),
      onChange
    });
    const row = el("div", "je-as-target");
    row.append(name, field);
    return { row, input };
  }
  function addableRow(JE2, runtime2, instanceName, onAdd) {
    const row = runtime2.el("div", "je-as-target");
    row.append(runtime2.el("div", "je-as-target-name", instanceName), runtime2.button({
      text: JE2.t("arr_search_add"),
      icon: "add",
      ariaLabel: JE2.t("arr_search_add_to_named", { name: instanceName }),
      onClick: onAdd
    }));
    return row;
  }

  // client/src/features/arr-search/manage/manage.css
  var manage_default = ".je-as-manage .je-as-progress:empty{display:none}\n.je-as-manage .je-as-progress{margin-bottom:12px}\n.je-as-manage .je-as-inline{padding:6px 0;justify-content:flex-start;text-align:left}\n.je-as-manage .je-as-notice .je-as-errors{margin:0 0 8px 28px}\n.je-as-manage .je-as-q-title{font-weight:500}\n.je-as-manage .je-as-q-release{font-size:.85em;opacity:.75;margin:2px 0 4px;overflow-wrap:anywhere;word-break:break-word}\n.je-as-manage .je-as-q-stale{opacity:.7}\n.je-as-manage .je-as-q-loading{margin:0}\n.je-as-manage .je-as-waiting{font-style:italic}\n.je-as-manage .je-as-form .je-as-check{align-self:flex-start}\n";

  // client/src/features/arr-search/manage/monitor-write.ts
  async function writeMonitored(JE2, runtime2, itemId, target, wanted) {
    const instance = target.instanceName;
    const unknown = () => ({ kind: "unknown", text: JE2.t("arr_search_monitor_outcome_unknown", { instance }), tone: "warning" });
    const changed = () => ({ kind: "changed", text: JE2.t("arr_search_monitor_config_changed", { instance }), tone: "warning" });
    try {
      const { dispatched, errors } = await runtime2.setMonitored(itemId, wanted, instance, target.revision);
      if (dispatched.length) return { kind: "done", text: wanted ? JE2.t("arr_search_monitor_on") : JE2.t("arr_search_monitor_off"), tone: "success" };
      if (errors.some((error) => error.outcomeUnknown)) return unknown();
      if (errors.some(runtime2.isConfigurationChangedError)) return changed();
      const [first] = errors;
      return { kind: "failed", text: first && errorLine(first) || JE2.t("unknown_error"), tone: "error" };
    } catch (error) {
      if (runtime2.isOutcomeUnknown(error)) return unknown();
      if (runtime2.isConfigurationChanged(error)) return changed();
      const { text, tone } = runtime2.describeWriteError(error);
      return { kind: "failed", text, tone };
    }
  }

  // client/src/features/arr-search/manage/poller.ts
  function createPoller(options) {
    let enabled = false;
    let left = options.timing().maxPolls;
    let timer;
    let running = null;
    const ready = () => enabled && left > 0 && document.visibilityState === "visible" && options.canPoll();
    function pause() {
      window.clearTimeout(timer);
      running?.abort();
      running = null;
    }
    function schedule(ms) {
      window.clearTimeout(timer);
      if (ready()) timer = window.setTimeout(() => {
        void run();
      }, ms);
    }
    async function run() {
      if (!ready()) return;
      left -= 1;
      const mine = new AbortController();
      running = mine;
      const reload = await options.poll(mine.signal);
      if (running !== mine) return;
      running = null;
      if (reload) options.reload();
      else schedule(options.timing().pollMs);
    }
    function onVisibility() {
      if (document.visibilityState !== "visible") pause();
      else if (!running) schedule(0);
    }
    document.addEventListener("visibilitychange", onVisibility);
    return {
      /** Begin, with the first read after the usual interval. */
      start() {
        enabled = true;
        schedule(options.timing().pollMs);
      },
      stop() {
        enabled = false;
        pause();
      },
      refill() {
        left = options.timing().maxPolls;
      },
      /** Something new is expected: read at once, with the full number of reads left. */
      expectNews() {
        pause();
        left = options.timing().maxPolls;
        enabled = true;
        schedule(0);
      },
      dispose() {
        enabled = false;
        pause();
        document.removeEventListener("visibilitychange", onVisibility);
      }
    };
  }

  // client/src/features/arr-search/manage/view-parts.ts
  function inlineMessage(runtime2, tone, text, live = false) {
    const box = runtime2.el("div", `je-as-msg je-as-msg-${tone} je-as-inline`);
    if (live) box.setAttribute("role", "status");
    box.append(runtime2.icon(tone), runtime2.el("span", "", text));
    return box;
  }
  function section(runtime2, title, content) {
    const heading = runtime2.el("h3", "je-as-section-title", title);
    heading.id = runtime2.nextId("je-as-sec");
    const box = runtime2.el("section", "je-as-section");
    box.setAttribute("aria-labelledby", heading.id);
    box.append(heading, ...content);
    return box;
  }

  // client/src/features/arr-search/manage/queue-view.ts
  var WAIT_READS = 3;
  var emptyQueue = () => ({ rows: [], errors: [], complete: true, kept: /* @__PURE__ */ new Set(), pending: false, failed: false, waitReads: 0 });
  function createQueueView(JE2, runtime2) {
    const { el } = runtime2;
    const progressOf = (row) => row.progress === null ? null : Math.max(0, Math.min(100, row.progress));
    function progressBar(progress) {
      const rounded = Math.round(progress * 10) / 10;
      const bar = el("div", "je-as-bar");
      bar.setAttribute("role", "progressbar");
      bar.setAttribute("aria-valuemin", "0");
      bar.setAttribute("aria-valuemax", "100");
      bar.setAttribute("aria-valuenow", String(rounded));
      bar.setAttribute("aria-label", JE2.t("arr_search_progress", { progress: rounded }));
      const fill = el("div", "je-as-bar-fill");
      fill.style.width = `${progress}%`;
      bar.append(fill);
      return bar;
    }
    function queueRow(context, group, isLastKnown, showRelease) {
      const row = group.item;
      const state = runtime2.queueStatus(row.status);
      const chip = el("span", "je-as-chip", state.label);
      chip.style.background = state.color;
      const head = el("div", "je-as-q-head");
      head.append(el("span", "je-as-q-title", runtime2.queueTitle(group, context.name)), chip);
      const box = el("div", isLastKnown ? "je-as-q je-as-q-stale" : "je-as-q");
      box.append(head);
      if (showRelease && row.releaseTitle) box.append(el("div", "je-as-q-release", row.releaseTitle));
      const progress = progressOf(row);
      if (progress !== null) box.append(progressBar(progress));
      const facts = el("div", "je-as-q-meta");
      const fact = (text) => {
        facts.append(el("span", "", text));
      };
      if (isLastKnown) fact(JE2.t("arr_search_status_last_known"));
      if (row.quality) facts.append(el("span", "je-as-badge", row.quality));
      if (progress !== null) fact(`${progress.toFixed(0)}%`);
      const time = runtime2.formatTimeRemaining(row.timeRemaining);
      if (time) fact(JE2.t("arr_search_time_remaining", { time }));
      if (row.instanceName) fact(`${runtime2.serviceLabel(row.service ?? context.service)} · ${row.instanceName}`);
      if (facts.hasChildNodes()) box.append(facts);
      return box;
    }
    function hint(className, text) {
      return el("p", `je-as-hint ${className}`, text);
    }
    function render(context, queue) {
      const parts = [];
      const tracked = context.targets.length > 0;
      const pending = queue.pending && tracked;
      if (pending) {
        const loading = hint("je-as-dim je-as-q-loading", JE2.t("arr_search_queue_loading"));
        loading.setAttribute("role", "status");
        parts.push(loading);
      }
      if (queue.failed && !pending) parts.push(inlineMessage(runtime2, "error", JE2.t("arr_search_status_refresh_failed"), true));
      const listed = new Set(context.errors.map(errorLine));
      const errors = pending ? [] : queue.errors.filter((error) => !listed.has(errorLine(error)));
      const incomplete = !queue.complete && !pending;
      if (!isUnresolved(context) && (errors.length || incomplete && !queue.failed)) {
        const notice = el("div", "je-as-notice");
        notice.setAttribute("role", "status");
        notice.append(inlineMessage(runtime2, "error", JE2.t("arr_search_status_degraded")), ...errorList(runtime2, errors));
        parts.push(notice);
      }
      if (queue.rows.length) {
        const groups = runtime2.groupQueue(queue.rows);
        const alike = runtime2.collidingGroups(groups, context.name);
        parts.push(section(
          runtime2,
          JE2.t("requests_downloads"),
          groups.map((group) => queueRow(context, group, queue.kept.has(group.item.instanceName), alike.has(group)))
        ));
      } else if (tracked && !pending) {
        if (queue.waitReads > 0) parts.push(hint("je-as-waiting", JE2.t("arr_search_waiting_for_arr")));
        else if (queue.complete) parts.push(hint("je-as-dim", JE2.t("arr_search_queue_empty")));
      }
      return parts;
    }
    return {
      render,
      /** The state after a status answer: rows of an instance that could not be read stay, marked as last known. */
      afterAnswer(queue, answer) {
        const merged = runtime2.mergeStatus(queue.rows, answer);
        return { ...queue, rows: merged.items, errors: merged.errors, complete: merged.isComplete, kept: new Set(merged.kept), pending: false, failed: false };
      },
      /** The state after a read that failed as a whole: that is not an empty queue, so the rows stay. */
      afterFailure: (queue) => ({ ...queue, pending: false, failed: true }),
      /** One more read came back since something was sent. */
      countRead: (queue) => ({ ...queue, waitReads: queue.rows.length ? 0 : Math.max(0, queue.waitReads - 1) }),
      /** Something was sent: its download is expected soon. */
      expectDownload: (queue) => ({ ...queue, waitReads: WAIT_READS })
    };
  }

  // client/src/features/arr-search/manage/manage.ts
  var CONTROLS = "input:not([disabled]), select:not([disabled]), button:not([disabled])";
  function refusal(JE2, context) {
    if (context.kind === "unknown" || !context.service) return JE2.t("arr_search_not_arr_item");
    if (!context.hasIdentity) return JE2.t("arr_search_no_identity");
    return context.serviceConfigured ? "" : JE2.t("arr_search_service_not_configured");
  }
  function createManage(JE2, runtime2) {
    return (itemId, opener = null) => {
      const handle = runtime2.openDialog({ title: JE2.t("arr_search_manage"), icon: "dns", opener, className: "je-as-manage", allowed: runtime2.manageEnabled });
      JE2.core.ui?.injectCss?.("je-arr-search-manage", manage_default);
      const queueView = createQueueView(JE2, runtime2);
      let context = null;
      let queue = emptyQueue();
      let queueBlock = null;
      let generation = 0;
      let inAddForm = false;
      let reads = null;
      let searching = false;
      const switches = /* @__PURE__ */ new Map();
      const monitorPending = /* @__PURE__ */ new Set();
      const poller = createPoller({
        timing: () => runtime2.timing,
        canPoll: () => handle.isActive() && !inAddForm && context !== null && !refusal(JE2, context) && (context.targets.length > 0 || isUnresolved(context)),
        poll,
        // An instance that comes and goes must not keep the polling going for ever, so the reads left stay as they are.
        reload() {
          void load({ focus: focusedSwitch(), keepReadsLeft: true });
        }
      });
      const focusedSwitch = () => [...switches].find(([, input]) => input === document.activeElement)?.[0] ?? null;
      function beginView(addForm) {
        poller.stop();
        reads?.all.abort();
        reads?.status.abort();
        reads = { all: new AbortController(), status: new AbortController() };
        inAddForm = addForm;
        queueBlock = null;
        switches.clear();
        handle.body.replaceChildren(runtime2.spinner());
        handle.foot.replaceChildren();
        return { mine: ++generation, ...reads };
      }
      const isShown = (mine) => mine === generation && handle.isActive();
      function drawQueue() {
        if (context && handle.isActive()) queueBlock?.replaceChildren(...queueView.render(context, queue));
      }
      function setQueue(next) {
        const hadRows = queue.rows.length > 0;
        queue = next;
        drawQueue();
        if (hadRows !== queue.rows.length > 0) drawFooter();
      }
      async function readContextAgain(signal) {
        try {
          return await runtime2.fetchContext(itemId, signal);
        } catch (error) {
          if (!runtime2.isAbort(error, signal)) console.warn(LOG, "context read again failed:", runtime2.failureKind(error));
          return null;
        }
      }
      async function poll(signal) {
        const shown = context;
        if (!shown) return false;
        if (isUnresolved(shown)) {
          const next2 = await readContextAgain(signal);
          return next2 !== null && !isUnresolved(next2);
        }
        reads?.status.abort();
        const contextRead = isPartial(shown) ? readContextAgain(signal) : Promise.resolve(null);
        let moved = false;
        try {
          const answer = await runtime2.fetchStatus(itemId, signal);
          if (signal.aborted) return false;
          moved = haveTargetsMoved(shown, answer);
          setQueue(queueView.countRead(queueView.afterAnswer(queue, answer)));
        } catch (error) {
          if (signal.aborted) return false;
          console.warn(LOG, "status refresh failed:", runtime2.failureKind(error));
          setQueue(queueView.countRead(queueView.afterFailure(queue)));
        }
        const next = await contextRead;
        return moved || next !== null && hasContextChanged(shown, next);
      }
      const search = runtime2.button({ text: JE2.t("arr_search_search_now"), icon: "search", primary: true, onClick: () => {
        void searchNow();
      } });
      const tryAgain = runtime2.button({ text: JE2.t("arr_search_try_again"), icon: "refresh", onClick: () => {
        void load();
      } });
      const viewDownloads = runtime2.button({ text: JE2.t("arr_search_view_downloads"), icon: "download", className: "je-as-to-downloads", onClick: () => {
        void runtime2.openDownloads(handle);
      } });
      function drawFooter() {
        if (!context || inAddForm || !handle.isActive()) return;
        const buttons = [];
        if (context.targets.length) buttons.push(search);
        if (isPartial(context) || isUnresolved(context)) buttons.push(tryAgain);
        if (queue.rows.length) buttons.push(viewDownloads);
        const focused = buttons.find((button) => button === document.activeElement);
        handle.foot.replaceChildren(...buttons);
        handle.followDownloads();
        focused?.focus();
      }
      function focusFirst(preferred) {
        const active = document.activeElement;
        if (active !== handle.dialog && handle.dialog.contains(active)) return;
        const usable = preferred && !preferred.disabled ? preferred : null;
        (usable ?? handle.body.querySelector(CONTROLS) ?? handle.foot.querySelector(CONTROLS))?.focus();
      }
      function drawTarget(shown, target) {
        const { row, input } = targetRow(JE2, runtime2, shown, target, (wanted) => {
          void toggleMonitor(target, wanted, input);
        });
        input.disabled = !shown.canManage;
        setIdle(input, monitorPending.has(target.instanceName));
        switches.set(target.instanceName, input);
        return row;
      }
      function drawMain(shown, focus) {
        handle.setSubtitle(runtime2.subtitle(shown));
        const refused = refusal(JE2, shown);
        if (refused) {
          handle.body.replaceChildren(runtime2.message("info", refused), ...shown.serviceConfigured ? [] : errorList(runtime2, shown.errors));
          return;
        }
        const parts = [queueBlock = runtime2.el("div", "je-as-progress")];
        if (shown.targets.length) parts.push(section(runtime2, JE2.t("arr_search_tracked_in"), shown.targets.map((target) => drawTarget(shown, target))));
        else if (isUnresolved(shown)) parts.push(inlineMessage(runtime2, "error", JE2.t("arr_search_tracking_unknown")));
        else {
          parts.push(inlineMessage(runtime2, "info", JE2.t("arr_search_not_tracked")));
          const hint = runtime2.addSeriesHint(shown.kind);
          if (hint) parts.push(runtime2.el("p", "je-as-hint", hint));
        }
        parts.push(...errorList(runtime2, shown.errors));
        if (shown.canManage && shown.addableInstances.length) {
          parts.push(section(
            runtime2,
            JE2.t("arr_search_add_to"),
            shown.addableInstances.map((name) => addableRow(JE2, runtime2, name, () => {
              void openAddForm(name);
            }))
          ));
        }
        handle.body.replaceChildren(...parts);
        drawQueue();
        drawFooter();
        focusFirst(focus === null ? void 0 : switches.get(focus));
      }
      async function readStatus(read, signal) {
        try {
          const answer = await read(itemId, signal);
          return signal.aborted ? void 0 : answer;
        } catch (error) {
          if (runtime2.isAbort(error, signal)) return void 0;
          console.warn(LOG, "status read failed:", runtime2.failureKind(error));
          return null;
        }
      }
      async function load({ focus = null, keepReadsLeft = false, opening = false } = {}) {
        if (!handle.isActive()) return;
        const { mine, all, status } = beginView(false);
        if (!opening) runtime2.forgetOpening();
        if (!keepReadsLeft) poller.refill();
        queue = { ...queue, pending: true };
        const statusRead = readStatus(opening ? runtime2.openingStatus : runtime2.fetchStatus, status.signal);
        let next;
        try {
          next = await (opening ? runtime2.openingContext : runtime2.fetchContext)(itemId, all.signal);
        } catch (error) {
          status.abort();
          if (!isShown(mine) || runtime2.isAbort(error, all.signal)) return;
          console.warn(LOG, "Manage context failed:", runtime2.failureKind(error));
          handle.setSubtitle("");
          handle.body.replaceChildren(runtime2.message("error", runtime2.errorMessage(error)));
          return;
        }
        if (!isShown(mine)) return;
        context = next;
        drawMain(next, focus);
        const answer = await statusRead;
        if (!isShown(mine) || answer === void 0) return;
        setQueue(answer ? queueView.afterAnswer(queue, answer) : { ...queueView.afterFailure(queue), complete: false });
        poller.start();
      }
      async function toggleMonitor(target, wanted, input) {
        if (!handle.isActive()) return;
        const { instanceName } = target;
        const mine = generation;
        monitorPending.add(instanceName);
        setIdle(input, true);
        const outcome = await writeMonitored(JE2, runtime2, itemId, target, wanted);
        monitorPending.delete(instanceName);
        runtime2.report(handle, outcome.text, outcome.tone);
        if (!handle.isActive() || inAddForm) return;
        const redrawn = mine !== generation;
        if (outcome.kind === "unknown" || outcome.kind === "changed" || outcome.kind === "done" && redrawn) {
          void load({ focus: instanceName });
          return;
        }
        if (outcome.kind === "done") target.monitored = wanted;
        else if (!redrawn) input.checked = !wanted;
        const shown = switches.get(instanceName);
        if (shown) setIdle(shown, false);
      }
      async function searchNow() {
        if (searching || !handle.isActive()) return;
        searching = true;
        setIdle(search, true);
        const result = await runtime2.runAutoSearch(itemId, handle);
        searching = false;
        setIdle(search, false);
        if (!result?.dispatched.length || !handle.isActive()) return;
        queue = queueView.expectDownload(queue);
        drawQueue();
        poller.expectNews();
      }
      const back = (text) => runtime2.button({ text, icon: "arrow_back", onClick: () => {
        void load();
      } });
      async function openAddForm(instanceName) {
        if (!handle.isActive()) return;
        const { mine, all } = beginView(true);
        let options;
        try {
          options = await runtime2.fetchAddOptions(itemId, instanceName, all.signal);
        } catch (error) {
          if (isShown(mine) && !runtime2.isAbort(error, all.signal)) showAddError(runtime2.errorMessage(error));
          return;
        }
        if (!isShown(mine)) return;
        if (options.error) {
          showAddError(options.error);
          return;
        }
        const form = buildAddForm(JE2, runtime2, instanceName, options.service ?? context?.service ?? null, options);
        const submit = runtime2.button({
          text: JE2.t("arr_search_add"),
          icon: "add",
          primary: true,
          onClick: () => {
            void add(instanceName, options, form.values(), submit, mine);
          }
        });
        handle.body.replaceChildren(form.element);
        handle.foot.replaceChildren(back(JE2.t("arr_search_cancel")), submit);
        focusFirst();
      }
      function showAddError(text) {
        handle.body.replaceChildren(runtime2.message("error", text));
        handle.foot.replaceChildren(back(JE2.t("arr_search_back")));
        focusFirst();
      }
      async function add(instanceName, options, values, submit, mine) {
        if (!handle.isActive()) return;
        if (!values.qualityProfileId || !values.rootFolderPath) {
          runtime2.report(handle, JE2.t("arr_search_add_missing_fields"), "error");
          return;
        }
        setIdle(submit, true);
        const showMain = () => {
          if (mine === generation || !inAddForm) void load();
        };
        try {
          await runtime2.addItem({ itemId, instanceName, revision: options.revision, ...values });
          runtime2.report(handle, JE2.t("arr_search_add_success", { name: instanceName }), "success");
          if (values.searchOnAdd) queue = queueView.expectDownload(queue);
          showMain();
        } catch (error) {
          if (runtime2.isConfigurationChanged(error)) {
            runtime2.report(handle, JE2.t("arr_search_add_config_changed", { name: instanceName }), "warning");
            if (isShown(mine)) void openAddForm(instanceName);
            return;
          }
          const failure = runtime2.describeWriteError(error);
          runtime2.report(handle, failure.text, failure.tone);
          if (failure.unknown) showMain();
          else setIdle(submit, false);
        }
      }
      handle.onClose(() => {
        poller.dispose();
        reads?.all.abort();
        reads?.status.abort();
        queueBlock = null;
      });
      handle.setSubtitle(JE2.t("arr_search_loading"));
      void load({ opening: true });
      return handle;
    };
  }

  // client/src/features/arr-search/manage/manage-entry.ts
  var { JE, runtime } = arrSearchRuntime();
  runtime.openManage = createManage(JE, runtime);
})();
})();
//# sourceMappingURL=arr-search-manage.js.map
