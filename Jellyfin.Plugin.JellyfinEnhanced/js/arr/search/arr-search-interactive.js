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

  // client/src/features/arr-search/interactive/interactive.css
  var interactive_default = ".je-as-loading{flex-direction:column;gap:12px}\n.je-as-slow{display:flex;flex-direction:column;align-items:center;gap:8px}\n.je-as-slow .je-as-hint{margin:0}\n.je-as-hidden-note{display:flex;flex-direction:column;align-items:center;gap:10px}\n.je-as-grab.je-as-pending .material-icons{opacity:.8}\n.je-as-interactive .je-as-errors{margin-top:0}\n.je-as-more[hidden]{display:none}\n.je-as-truncated{display:flex;align-items:center;gap:8px;font-size:.85em;opacity:.8;margin:6px 0;overflow-wrap:anywhere}\n.je-as-truncated[hidden]{display:none}\n.je-as-truncated .material-icons{font-size:1.2em}\n";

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

  // client/src/features/arr-search/interactive/release-details.ts
  var releaseTitle = (release) => release.title || "—";
  function releaseDetails(JE2, runtime2, release) {
    const { el } = runtime2;
    const title = el("div", "je-as-rel-title", releaseTitle(release));
    title.title = releaseTitle(release);
    const facts = el("div", "je-as-rel-meta");
    const fact = (text) => {
      if (text) facts.append(el("span", "je-as-dim", text));
    };
    if (release.quality) facts.append(el("span", "je-as-badge", release.quality));
    fact(runtime2.formatSize(release.size));
    fact(runtime2.formatAge(release.ageHours));
    fact(release.indexer);
    fact(release.protocol === "torrent" ? JE2.t("arr_search_seeders", { seeders: release.seeders ?? 0, leechers: release.leechers ?? 0 }) : release.protocol);
    fact(release.releaseGroup);
    const score = el("span", "je-as-cf", JE2.t("arr_search_cf", { score: release.customFormatScore }));
    score.title = JE2.t("arr_search_cf_title");
    facts.append(score);
    fact(release.languages.join(", "));
    const main = el("div", "je-as-rel-main");
    main.append(title, facts);
    if (release.rejections.length) {
      const rejected = el("div", "je-as-rel-rej");
      rejected.append(runtime2.icon("warning"), el("span", "", release.rejections.join(" · ")));
      main.append(rejected);
    }
    return main;
  }

  // client/src/features/arr-search/interactive/grabs.ts
  function createGrabs(JE2, runtime2, handle, options) {
    let buttons = /* @__PURE__ */ new Map();
    function paint(button, release, listing) {
      const state = listing.grabs.get(release.key);
      for (const [name, on] of [["je-as-pending", "pending"], ["je-as-grabbed", "done"], ["je-as-unknown", "unknown"]]) button.classList.toggle(name, state === on);
      button.disabled = !release.key;
      setIdle(button, state !== void 0 || listing.expired);
      if (state === "pending") button.setAttribute("aria-busy", "true");
      else button.removeAttribute("aria-busy");
      const icon = button.querySelector(".material-icons");
      if (icon) icon.textContent = state === "pending" ? "hourglass_empty" : state === "done" ? "check" : state === "unknown" ? "help_outline" : "download";
      button.title = state === "done" ? JE2.t("arr_search_grabbed") : state === "unknown" ? JE2.t("arr_search_grab_unknown") : listing.expired ? JE2.t("arr_search_grab_expired") : JE2.t("arr_search_grab");
    }
    function repaint() {
      for (const [button, { release, listing }] of buttons) paint(button, release, listing);
    }
    const viewDownloads = () => runtime2.downloadsAvailable() ? { label: JE2.t("arr_search_view_downloads"), icon: "download", className: "je-as-to-downloads", onClick: () => {
      void runtime2.openDownloads(handle);
    } } : null;
    const scoped = (listing, text) => listing === options.current() ? text : JE2.t("arr_search_result_on", { instance: listing.instance, message: text });
    async function grab(release, listing) {
      const { key } = release;
      if (!handle.isActive() || listing !== options.current() || !key || listing.expired || listing.grabs.has(key)) return;
      listing.grabs.set(key, "pending");
      repaint();
      try {
        await runtime2.grab(options.itemId, key);
        listing.grabs.set(key, "done");
        repaint();
        const text = runtime2.downloadsAvailable() ? JE2.t("arr_search_grab_sent_downloads") : JE2.t("arr_search_grab_sent");
        runtime2.report(handle, scoped(listing, text), "success", { action: viewDownloads() });
      } catch (error) {
        const failure = runtime2.describeWriteError(error);
        if (failure.unknown) listing.grabs.set(key, "unknown");
        else listing.grabs.delete(key);
        if (failure.expired) listing.expired = true;
        repaint();
        console.warn(LOG, "grab failed:", failure.unknown ? "outcome unknown" : runtime2.failureKind(error));
        const again = failure.expired && listing === options.current() ? { label: JE2.t("arr_search_search_again"), icon: "refresh", onClick: () => {
          if (listing === options.current()) options.searchAgain();
        } } : null;
        runtime2.report(handle, scoped(listing, failure.text), failure.tone, { action: failure.unknown ? viewDownloads() : again });
      }
    }
    return {
      /** A new list is drawn: its buttons are the only ones left to repaint. */
      clear() {
        buttons = /* @__PURE__ */ new Map();
      },
      button(release, listing) {
        const button = runtime2.button({
          text: "",
          icon: "download",
          className: "je-as-grab",
          ariaLabel: JE2.t("arr_search_grab_release", { title: releaseTitle(release) }),
          onClick: () => {
            void grab(release, listing);
          }
        });
        paint(button, release, listing);
        buttons.set(button, { release, listing });
        return button;
      }
    };
  }

  // client/src/features/arr-search/interactive/select-releases.ts
  var RANK = {
    size: (release) => release.size ?? 0,
    age: (release) => -(release.ageHours ?? Infinity),
    seeders: (release) => release.seeders ?? -1,
    score: (release) => release.customFormatScore
  };
  var descending = (a, b) => a === b ? 0 : b > a ? 1 : -1;
  function selectReleases(releases, view) {
    const matching = releases.filter((release) => release.title.toLowerCase().includes(view.filter));
    const visible = view.hideRejected ? matching.filter((release) => !release.rejections.length) : matching;
    const hiddenRejected = matching.length - visible.length;
    if (view.sort === "default") return { visible, hiddenRejected };
    const rank = RANK[view.sort];
    return { visible: [...visible].sort((a, b) => descending(rank(a), rank(b))), hiddenRejected };
  }

  // client/src/features/arr-search/interactive/toolbar.ts
  function buildToolbar(JE2, runtime2, options) {
    const view = { filter: "", sort: "default", hideRejected: true };
    const { el } = runtime2;
    const element = el("div", "je-as-toolbar");
    const [first] = options.instances;
    const instance = options.instances.length < 2 ? null : runtime2.buildSelect({
      label: JE2.t("arr_search_instance"),
      options: options.instances.map((name) => ({ value: name, label: name })),
      value: first ?? null,
      onChange: (name) => {
        options.onInstance(name);
      }
    });
    if (instance) element.append(instance.field);
    const input = el("input", "je-as-input");
    input.type = "search";
    input.placeholder = JE2.t("arr_search_filter_placeholder");
    input.setAttribute("aria-label", JE2.t("arr_search_filter_label"));
    input.autocomplete = "off";
    const applyFilter = runtime2.debounce(() => {
      view.filter = input.value.trim().toLowerCase();
      options.onChange();
    }, options.filterMs);
    input.addEventListener("input", applyFilter);
    const filterField = el("div", "je-as-field je-as-filter");
    filterField.append(input);
    const orders = [
      { value: "default", label: JE2.t("arr_search_sort_default") },
      { value: "size", label: JE2.t("arr_search_sort_size") },
      { value: "age", label: JE2.t("arr_search_sort_age") },
      { value: "seeders", label: JE2.t("arr_search_sort_seeders") },
      { value: "score", label: JE2.t("arr_search_sort_score") }
    ];
    const sort = runtime2.buildSelect({
      label: JE2.t("arr_search_sort"),
      options: orders,
      value: "default",
      onChange: (value) => {
        view.sort = orders.find((order) => order.value === value)?.value ?? "default";
        options.onChange();
      }
    });
    const hide = runtime2.buildCheck({
      label: JE2.t("arr_search_hide_rejected"),
      onChange: (checked) => {
        view.hideRejected = checked;
        options.onChange();
      }
    });
    element.append(filterField, sort.field, hide.field);
    return {
      element,
      view,
      firstControl: instance?.select ?? sort.select,
      showRejected() {
        view.hideRejected = false;
        hide.input.checked = false;
        options.onChange();
        hide.input.focus();
      },
      dispose() {
        applyFilter.cancel();
      }
    };
  }

  // client/src/features/arr-search/interactive/release-view.ts
  function mountReleaseView(JE2, runtime2, handle, options) {
    const { el } = runtime2;
    const { itemId, timing } = options;
    let [instance] = options.instances;
    let listing = null;
    let request = null;
    let shown = timing.chunk;
    let slowTimer;
    const toolbar = buildToolbar(JE2, runtime2, {
      instances: options.instances,
      filterMs: timing.filterMs,
      onInstance(name) {
        instance = name;
        void load();
      },
      onChange() {
        shown = timing.chunk;
        render();
      }
    });
    const partial = el("div", "je-as-truncated");
    partial.setAttribute("role", "note");
    partial.hidden = true;
    const count = el("div", "je-as-count");
    count.setAttribute("aria-live", "polite");
    const list = el("div", "je-as-list");
    list.setAttribute("role", "list");
    const more = el("div", "je-as-more");
    more.hidden = true;
    const grabs = createGrabs(JE2, runtime2, handle, { itemId, current: () => listing, searchAgain() {
      void load();
    } });
    function clearMore() {
      more.hidden = true;
      more.replaceChildren();
    }
    function showLoading() {
      const loading = runtime2.spinner();
      loading.classList.add("je-as-loading");
      list.replaceChildren(loading);
      clearMore();
      slowTimer = window.setTimeout(() => {
        const slow = el("div", "je-as-slow");
        slow.append(el("p", "je-as-hint", JE2.t("arr_search_slow_hint")), runtime2.button({ text: JE2.t("arr_search_cancel"), onClick: () => {
          void handle.close();
        } }));
        loading.append(slow);
      }, timing.slowMs);
    }
    async function load() {
      if (!handle.isActive()) return;
      request?.abort();
      window.clearTimeout(slowTimer);
      const mine = new AbortController();
      request = mine;
      const name = instance;
      listing = null;
      grabs.clear();
      shown = timing.chunk;
      count.textContent = "";
      partial.hidden = true;
      handle.clearStatus();
      showLoading();
      const isCurrent = () => request === mine && handle.isActive();
      try {
        const answer = await runtime2.fetchReleases(itemId, name, mine.signal);
        if (!isCurrent()) return;
        window.clearTimeout(slowTimer);
        if (answer.error) {
          list.replaceChildren(runtime2.message("error", answer.error));
          return;
        }
        listing = { instance: name, releases: answer.releases, truncated: answer.truncated, expired: false, grabs: /* @__PURE__ */ new Map() };
        if (answer.truncated) {
          partial.replaceChildren(runtime2.icon("info"), el("span", "", JE2.t("arr_search_releases_truncated", { total: answer.releases.length })));
          partial.hidden = false;
        }
        render();
      } catch (error) {
        if (!isCurrent() || runtime2.isAbort(error, mine.signal)) return;
        window.clearTimeout(slowTimer);
        console.warn(LOG, "releases failed:", runtime2.failureKind(error));
        list.replaceChildren(runtime2.message("error", runtime2.errorMessage(error)));
      }
    }
    function row(release, own) {
      const node = el("div", release.rejections.length ? "je-as-rel je-as-rejected" : "je-as-rel");
      node.setAttribute("role", "listitem");
      node.append(releaseDetails(JE2, runtime2, release), grabs.button(release, own));
      return node;
    }
    function hiddenNote(hidden) {
      const note = el("div", "je-as-hidden-note");
      note.append(
        el("div", "je-as-msg", JE2.t("arr_search_rejected_hidden", { n: hidden })),
        runtime2.button({ text: JE2.t("arr_search_show_rejected"), onClick: () => {
          toolbar.showRejected();
        } })
      );
      const wrap = el("div", "je-as-center");
      wrap.append(note);
      return wrap;
    }
    function render() {
      const own = listing;
      if (!own || !handle.isActive()) return;
      const total = own.releases.length;
      const { visible, hiddenRejected } = selectReleases(own.releases, toolbar.view);
      count.textContent = JE2.t(own.truncated ? "arr_search_release_count_partial" : "arr_search_release_count", { shown: visible.length, total });
      grabs.clear();
      clearMore();
      if (visible.length) {
        list.replaceChildren(...visible.slice(0, shown).map((release) => row(release, own)));
        offerMore(visible, own);
      } else if (total && hiddenRejected) list.replaceChildren(hiddenNote(hiddenRejected));
      else {
        list.replaceChildren(runtime2.message("info", !total ? JE2.t("arr_search_no_releases") : own.truncated ? JE2.t("arr_search_no_matches_partial", { total }) : JE2.t("arr_search_no_matches")));
      }
    }
    function offerMore(visible, own) {
      clearMore();
      if (visible.length <= shown) return;
      more.hidden = false;
      more.append(runtime2.button({
        text: JE2.t("arr_search_show_more"),
        onClick: () => {
          const added = visible.slice(shown, shown + timing.chunk).map((release) => row(release, own));
          shown += timing.chunk;
          list.append(...added);
          offerMore(visible, own);
          const next = added.map((node) => node.querySelector(".je-as-grab:not([disabled])")).find(Boolean);
          pressOnce();
          (next ?? more.querySelector("button") ?? toolbar.firstControl).focus();
        }
      }));
    }
    handle.body.replaceChildren(...errorList(runtime2, options.errors), toolbar.element, partial, count, list, more);
    handle.onClose(() => {
      toolbar.dispose();
      window.clearTimeout(slowTimer);
      request?.abort();
    });
    if (document.activeElement === handle.dialog) toolbar.firstControl.focus();
    void load();
  }

  // client/src/features/arr-search/interactive/interactive.ts
  function refusal(JE2, context) {
    if (context.kind === "unknown" || !context.service) return JE2.t("arr_search_not_arr_item");
    if (!context.hasIdentity) return JE2.t("arr_search_no_identity");
    if (!context.supportsInteractive || context.kind === "series") return JE2.t("arr_search_interactive_unsupported");
    if (!context.serviceConfigured) return JE2.t("arr_search_service_not_configured");
    if (!context.targets.length && context.resolutionComplete) return JE2.t("arr_search_not_tracked");
    return null;
  }
  function createInteractive(JE2, runtime2) {
    const timing = runtime2.interactiveTiming ?? (runtime2.interactiveTiming = { slowMs: 5e3, filterMs: 150, chunk: 100 });
    return async function openInteractive(itemId, opener = null) {
      const handle = runtime2.openDialog({ title: JE2.t("arr_search_interactive"), icon: "travel_explore", opener, className: "je-as-interactive" });
      JE2.core.ui?.injectCss?.("je-arr-search-interactive", interactive_default);
      let request = null;
      handle.onClose(() => {
        request?.abort();
      });
      async function load(opening = false) {
        if (!handle.isActive()) return;
        if (!opening) runtime2.forgetOpening();
        const mine = new AbortController();
        request = mine;
        if (handle.dialog.contains(document.activeElement)) handle.dialog.focus();
        handle.setSubtitle(JE2.t("arr_search_loading"));
        handle.body.replaceChildren(runtime2.spinner());
        handle.foot.replaceChildren();
        try {
          const context = await (opening ? runtime2.openingContext : runtime2.fetchContext)(itemId, mine.signal);
          if (handle.isActive()) show(context);
        } catch (error) {
          if (!handle.isActive() || runtime2.isAbort(error, mine.signal)) return;
          console.warn(LOG, "context failed:", runtime2.failureKind(error));
          handle.setSubtitle("");
          handle.body.replaceChildren(runtime2.message("error", runtime2.errorMessage(error)));
        }
      }
      function show(context) {
        handle.setSubtitle(runtime2.subtitle(context));
        const refused = refusal(JE2, context);
        if (refused) {
          const explained = !context.targets.length || !context.serviceConfigured;
          handle.body.replaceChildren(runtime2.message("info", refused), ...explained ? errorList(runtime2, context.errors) : []);
          return;
        }
        const [first, ...others] = new Set(context.targets.map((target) => target.instanceName).filter((name) => name.trim()));
        if (first) {
          mountReleaseView(JE2, runtime2, handle, { itemId, instances: [first, ...others], errors: context.errors, timing });
          return;
        }
        handle.body.replaceChildren(runtime2.message("error", JE2.t("arr_search_tracking_unknown")), ...errorList(runtime2, context.errors));
        const retry = runtime2.button({ text: JE2.t("arr_search_try_again"), icon: "refresh", onClick: () => {
          void load();
        } });
        handle.foot.replaceChildren(retry);
        if (document.activeElement === handle.dialog) retry.focus();
      }
      await load(true);
      return handle;
    };
  }

  // client/src/features/arr-search/interactive/interactive-entry.ts
  var { JE, runtime } = arrSearchRuntime();
  runtime.openInteractive = createInteractive(JE, runtime);
})();
})();
//# sourceMappingURL=arr-search-interactive.js.map
