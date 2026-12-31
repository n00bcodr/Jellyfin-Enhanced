(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/generated-shared/stub/client/src/features/details-providers/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/details-providers/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "api");
  var export1 = /* @__PURE__ */ sharedExport(shared, "bridge");
  var export3 = /* @__PURE__ */ sharedExport(shared, "currentUserId");
  var export5 = /* @__PURE__ */ sharedExport(shared, "detailsContext");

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
            const text = press.failed(error);
            if (text !== "") saved?.(Object(error));
            if (text) say(text);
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
      (text) => {
        JE2.toast?.(escapeHtml(text), FAILURE_MS, { failed: true });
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

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE2, feature) {
    let started = false;
    return JE2.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/generated-shared/stub/client/src/features/details-providers/page.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/details-providers/page");
  var export02 = /* @__PURE__ */ sharedExport(shared2, "detailsLease");
  var export12 = /* @__PURE__ */ sharedExport(shared2, "hashItemId");
  var export2 = /* @__PURE__ */ sharedExport(shared2, "lookupDetailsItem");

  // client/generated-shared/stub/client/src/features/details-providers/wire.ts
  var shared3 = /* @__PURE__ */ sharedModule("features/details-providers/wire");
  var export52 = /* @__PURE__ */ sharedExport(shared3, "field");
  var export6 = /* @__PURE__ */ sharedExport(shared3, "int");
  var export7 = /* @__PURE__ */ sharedExport(shared3, "isRecord");
  var export8 = /* @__PURE__ */ sharedExport(shared3, "list");
  var export9 = /* @__PURE__ */ sharedExport(shared3, "num");
  var export11 = /* @__PURE__ */ sharedExport(shared3, "str");

  // client/src/features/details-providers/series-ids.ts
  async function lookupSeriesIds(helpers, itemId, seriesId, userId) {
    const Tmdb = export11(await export5(export1("Details page")).own.features?.knownAhead?.(itemId, "seriesTmdb"));
    return Tmdb ? { ProviderIds: { Tmdb } } : export2(helpers, seriesId, true, userId);
  }

  // client/generated-shared/stub/client/src/features/shared/details-drawn.ts
  var shared4 = /* @__PURE__ */ sharedModule("features/shared/details-drawn");
  var export13 = /* @__PURE__ */ sharedExport(shared4, "holdPlace");
  var export32 = /* @__PURE__ */ sharedExport(shared4, "onDetailsDrawn");
  var export53 = /* @__PURE__ */ sharedExport(shared4, "visibleDetailPage");

  // client/generated-shared/stub/client/src/features/details-providers/links.ts
  var shared5 = /* @__PURE__ */ sharedModule("features/details-providers/links");
  var export03 = /* @__PURE__ */ sharedExport(shared5, "externalLink");
  var export22 = /* @__PURE__ */ sharedExport(shared5, "pathSegment");

  // client/src/features/details-providers/provider-domain.ts
  async function resolveProviderTarget(item, allowPerson, seriesLookup) {
    const type = item?.Type;
    if (!item) return { target: null, unsupported: true };
    if (type === "Movie") return { target: wrap(item.ProviderIds.Tmdb, "movie"), unsupported: false };
    if (type === "Person" && allowPerson) return { target: wrap(item.ProviderIds.Tmdb, "person"), unsupported: false };
    if (type === "Series" || type === "Season" || type === "Episode") {
      let tmdbId;
      if (type === "Series") tmdbId = item.ProviderIds.Tmdb;
      else if (item.SeriesId) {
        try {
          tmdbId = (await seriesLookup(item.SeriesId))?.ProviderIds.Tmdb;
        } catch {
        }
      }
      return { target: wrap(tmdbId, "tv"), unsupported: false };
    }
    return { target: null, unsupported: true };
  }
  function wrap(tmdbId, mediaType) {
    return tmdbId ? { tmdbId, mediaType } : null;
  }
  function isUnconfirmed(value) {
    return export52(value, "Confirmed") === false;
  }
  function decodeDddEntry(value) {
    if (!export7(value) || !value.Found) return null;
    const topics = export8(value.Topics).filter(export7).flatMap((topic) => {
      const id = export6(topic.Id);
      return id === void 0 ? [] : [{ Id: id, Name: export11(topic.Name) ?? "", Yes: export9(topic.Yes) ?? 0, No: export9(topic.No) ?? 0 }];
    });
    return topics.length ? { ItemId: export6(value.ItemId), Topics: topics } : null;
  }
  function decodeDddCatalog(value) {
    return export8(export52(value, "Topics")).filter(export7).flatMap((topic) => {
      const id = export6(topic.Id);
      return id === void 0 ? [] : [{ Id: id, Name: export11(topic.Name) ?? "", Category: export11(topic.Category) ?? "", Group: export11(topic.Group) ?? "" }];
    });
  }
  function decodeDddTriggers(value) {
    if (!export7(value)) return null;
    if (!Object.prototype.hasOwnProperty.call(value, "Triggers")) return [];
    if (!Array.isArray(value.Triggers)) return null;
    const ids = value.Triggers.map(export6);
    if (ids.some((id) => id === void 0)) return null;
    return ids.filter((id) => id !== void 0);
  }
  var DDD_PRESENT_PCT = 50;
  var DDD_MIN_VOTES = 3;
  var dddVotes = (topic) => topic.Yes + topic.No;
  var dddPercent = (topic) => Math.round(topic.Yes / (topic.Yes + topic.No) * 100);
  var dddTone = (pct) => pct >= 90 ? "je-ddd-hi" : pct >= 75 ? "je-ddd-mid" : "je-ddd-low";
  var capitalize = (value) => value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
  function dddView(topics, picked) {
    const byVotes = (a, b) => dddVotes(b) - dddVotes(a);
    const present = topics.filter((topic) => dddPercent(topic) >= DDD_PRESENT_PCT && dddVotes(topic) >= DDD_MIN_VOTES).sort(byVotes);
    const hasPicks = picked.size > 0;
    const mine = hasPicks ? topics.filter((topic) => picked.has(topic.Id)) : [];
    return {
      hasPicks,
      present,
      mine,
      hits: mine.filter((topic) => dddPercent(topic) >= DDD_PRESENT_PCT).sort(byVotes),
      misses: mine.filter((topic) => dddPercent(topic) < DDD_PRESENT_PCT),
      rest: hasPicks ? present.filter((topic) => !picked.has(topic.Id)) : []
    };
  }
  function filterCatalog(topics, query) {
    const q = query.trim().toLowerCase();
    return topics.filter((topic) => !q || topic.Name.toLowerCase().includes(q) || topic.Category.toLowerCase().includes(q)).sort((a, b) => a.Group.localeCompare(b.Group) || a.Category.localeCompare(b.Category) || a.Name.localeCompare(b.Name));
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

  // client/src/features/shared/modal-focus.ts
  var CONTROLS = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]';
  var OPEN = "[data-je-window]";
  function controlsOf(root) {
    const laidOut = document.body.getClientRects().length > 0;
    return [...root.querySelectorAll(CONTROLS)].filter((control) => control.tabIndex >= 0 && (!laidOut || control.getClientRects().length > 0));
  }
  function focusWindow(JE2, dialog) {
    const active = document.activeElement, first = JE2.core?.ui?.isTvLayout?.() ? controlsOf(dialog)[0] : void 0;
    if (active !== dialog && dialog.contains(active) || active === dialog && !first) return;
    pressOnce();
    (first ?? dialog).focus({ preventScroll: true });
  }
  function holdFocus(JE2, dialog, close, opener) {
    const before = document.activeElement, ui = JE2.core?.ui, address = window.location.href;
    const heading = dialog.querySelector("h1, h2, h3");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("data-je-window", "");
    dialog.setAttribute("data-je-own-keys", "");
    if (heading && !dialog.hasAttribute("aria-label")) {
      heading.id || (heading.id = `je-window-title-${Math.random().toString(36).slice(2)}`);
      dialog.setAttribute("aria-labelledby", heading.id);
    }
    dialog.classList.add("focuscontainer");
    dialog.tabIndex = -1;
    dialog.style.outline = "none";
    const onKey2 = (event) => {
      if ([...document.querySelectorAll(OPEN)].pop() !== dialog) return;
      if (isTvBackKey(event)) {
        if (document.activeElement?.matches('[role="combobox"][aria-expanded="true"]')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
        ui?.swallowTvBack?.();
        return;
      }
      if (event.key !== "Tab") return;
      const controls = controlsOf(dialog), first = controls[0] ?? dialog, last = controls[controls.length - 1] ?? dialog;
      const active = document.activeElement, outside = !dialog.contains(active);
      const target = event.shiftKey ? active === first || active === dialog || outside ? last : null : active === last || outside ? first : null;
      if (!target) return;
      event.preventDefault();
      target.focus();
    };
    const onLeave = () => {
      if (window.location.href !== address) close();
    };
    document.addEventListener("keydown", onKey2, true);
    window.addEventListener("popstate", onLeave);
    const leaveStep = ui?.windowStep?.(dialog, close);
    focusWindow(JE2, dialog);
    return (goesOn) => {
      document.removeEventListener("keydown", onKey2, true);
      window.removeEventListener("popstate", onLeave);
      leaveStep?.(goesOn);
      dialog.removeAttribute("data-je-window");
      const active = document.activeElement;
      if (active && active !== document.body && !dialog.contains(active)) return;
      const back = before instanceof HTMLElement && before !== document.body && before.isConnected ? before : opener?.();
      if (!back) return;
      pressOnce();
      back.focus({ preventScroll: true });
    };
  }

  // client/src/features/shared/host.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize first");
    return host.JellyfinEnhanced;
  }

  // client/src/features/shared/date-locale.ts
  var dateLocale = () => bridge().core?.mediaLanguage?.dateLocale?.();

  // client/src/features/shared/saved-answer.ts
  var isWhole = (answer) => !!answer && typeof answer === "object" && "headers" in answer && "json" in answer && typeof answer.json === "function";
  async function readSaved(answer) {
    return isWhole(answer) ? { body: await answer.json(), stamp: answer.headers.get("X-JE-Live") } : { body: answer, stamp: null };
  }
  var CONFLICT_LIMIT = 4;
  async function saveOnStored(save) {
    for (let refused = 0; ; refused++) {
      try {
        return await save(refused);
      } catch (error) {
        if (Object(error).status !== 409 || refused === CONFLICT_LIMIT) throw error;
      }
    }
  }
  var sameList = (a, b) => a.length === b.length && a.every((entry, index) => entry === b[index]);
  function withChanges(stored, before, now) {
    return sameList(before, now) ? [...stored] : [...now.filter((entry) => stored.includes(entry) || !before.includes(entry)), ...stored.filter((entry) => !before.includes(entry) && !now.includes(entry))];
  }
  var choice = (earlier, change) => ({ saved: false, on: (stored) => change(earlier && !earlier.saved ? earlier.on(stored) : stored) });

  // client/src/features/details-providers/doesthedogdie.ts
  var JE = export1("DoesTheDogDie");
  var listed = (ids) => [...ids].sort((a, b) => a - b).join();
  function initializeDoesTheDogDieScript(undo) {
    const logPrefix = "🪼 Jellyfin Enhanced: DoesTheDogDie:";
    const SECTION_CLASS = "je-ddd-section";
    const POWERED_BY = "Powered by DoesTheDogDie.com";
    let picked = null;
    let reading = null;
    let pressed = null;
    let refused = null;
    let redraw = null;
    let catalogPromise = null;
    let closePicker = null;
    let revision = 0;
    const owner = () => `${export0().getUrl("/")}|${export0().accessToken()}|${export3() ?? ""}|${JE.session ? JE.session.getEpoch() : 0}`;
    undo(JE.session?.onUserChange("doesthedogdie", () => {
      picked = reading = pressed = refused = null;
      closePicker?.();
    }));
    function injectCss() {
      const styleId = "je-ddd-styles";
      if (document.getElementById(styleId)) return;
      const style = document.createElement("style");
      style.id = styleId;
      style.textContent = DDD_CSS;
      document.head.appendChild(style);
      undo(() => {
        style.remove();
      });
    }
    function el(tag, className, textContent) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (textContent != null) node.textContent = textContent;
      return node;
    }
    function loadPicked() {
      const key = owner();
      if (picked?.owner === key) return Promise.resolve(picked.ids);
      if (reading?.owner === key) return reading.ids;
      const mine = { owner: key, ids: readPicked(key).finally(() => {
        if (reading === mine) reading = null;
      }) };
      reading = mine;
      return mine.ids;
    }
    async function readStored() {
      const client = export0();
      const userId = client.getCurrentUserId();
      const { body, stamp } = await readSaved(await client.ajax({
        type: "GET",
        url: client.getUrl(`/JellyfinEnhanced/user-settings/${userId}/ddd-triggers.json?_=${Date.now()}`)
      }));
      const ids = decodeDddTriggers(body);
      if (!ids) throw new Error("Invalid trigger document");
      return { ids, stamp };
    }
    async function readPicked(key) {
      const asked = revision;
      try {
        const { ids } = await readStored();
        if (owner() !== key) return null;
        const read = new Set(ids);
        if (asked === revision) picked ?? (picked = { owner: key, ids: read });
        return picked?.owner === key ? picked.ids : read;
      } catch (e) {
        console.warn(`${logPrefix} Could not load your triggers.`, e);
        return null;
      }
    }
    function chip(topic) {
      const pct = dddPercent(topic);
      const node = el("span", `je-ddd-chip ${dddTone(pct)}`);
      node.title = `${topic.Yes} / ${topic.No}`;
      node.append(el("span", "je-ddd-dot"), el("b", null, capitalize(topic.Name)), el("small", null, `${pct}% · ${(topic.Yes + topic.No).toLocaleString(dateLocale())}`));
      return node;
    }
    function clearChip(topic) {
      const node = el("span", "je-ddd-chip je-ddd-clear");
      node.title = `${topic.Yes} / ${topic.No}`;
      node.append(el("span", "je-ddd-dot"), el("b", null, capitalize(topic.Name)), el("small", null, JE.t("ddd_not_reported")));
      return node;
    }
    function buildSection(entry, picks, expanded = false) {
      const view = dddView(entry.Topics, picks);
      const section = el("details", `detailSection ${SECTION_CLASS}`);
      section.open = JE.currentSettings?.contentWarningsExpanded === true;
      const builtFor = owner();
      section.addEventListener("toggle", () => {
        const settings = JE.currentSettings;
        if (!section.isConnected || owner() !== builtFor || !settings || !!settings.contentWarningsExpanded === section.open) return;
        settings.contentWarningsExpanded = section.open;
        JE.saveUserSettings("settings.json", settings);
      });
      const summary = el("summary", "sectionTitle focusable", JE.t("ddd_title"));
      const gear = el("i", "material-icons je-ddd-gear focusable", "settings");
      gear.title = JE.t("ddd_choose_triggers");
      gear.setAttribute("role", "button");
      gear.setAttribute("aria-label", gear.title);
      gear.tabIndex = 0;
      const pick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        void openPicker();
      };
      gear.addEventListener("click", pick);
      const comes = () => {
        void loadPicked();
        getCatalog().catch(() => {
        });
      };
      gear.addEventListener("pointerenter", comes, { passive: true });
      gear.addEventListener("focus", comes);
      gear.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") pick(event);
      });
      const arrow = el("i", "material-icons expand-icon", "expand_more");
      arrow.setAttribute("aria-hidden", "true");
      summary.append(gear, arrow);
      section.appendChild(summary);
      const body = el("div");
      section.appendChild(body);
      const render = () => {
        body.replaceChildren();
        const sum = el("div", "je-ddd-sum");
        sum.textContent = !view.hasPicks ? view.present.length ? JE.t("ddd_summary_all", { count: view.present.length }) : JE.t("ddd_summary_none") : JE.t("ddd_summary_mine", { hits: view.hits.length, total: view.mine.length });
        body.appendChild(sum);
        const grid = el("div", "je-ddd-grid");
        for (const topic of view.hasPicks ? view.hits : view.present) grid.appendChild(chip(topic));
        for (const topic of view.misses) grid.appendChild(clearChip(topic));
        body.appendChild(grid);
        if (view.rest.length) {
          const more = el("button", "je-ddd-more", expanded ? JE.t("ddd_hide_others") : JE.t("ddd_show_others", { count: view.rest.length }));
          more.type = "button";
          more.addEventListener("click", () => {
            expanded = !expanded;
            render();
            body.querySelector(".je-ddd-more")?.focus({ preventScroll: true });
          });
          body.appendChild(more);
          if (expanded) {
            body.appendChild(el("div", "je-ddd-label", JE.t("ddd_other_label")));
            const other = el("div", "je-ddd-grid");
            for (const topic of view.rest) other.appendChild(chip(topic));
            body.appendChild(other);
          }
        }
        const foot = el("div", "je-ddd-foot");
        const href = `https://www.doesthedogdie.com/media/${entry.ItemId}`;
        foot.appendChild(export03(JE.helpers, href, { text: POWERED_BY, resetStyle: true }));
        body.appendChild(foot);
      };
      render();
      return section;
    }
    function buildWaiting() {
      const section = buildSection({ ItemId: void 0, Topics: [] }, /* @__PURE__ */ new Set());
      section.classList.add("je-ddd-waiting");
      section.lastElementChild?.replaceWith(JE.core.ui.skeletonGrid(4, { minWidth: "12em", height: "2em", label: JE.t("ddd_picker_loading") }));
      return section;
    }
    function getCatalog() {
      catalogPromise ?? (catalogPromise = JE.core.api.plugin("/ddd/topics", { cacheKey: "ddd:topics" }).then(decodeDddCatalog).catch((e) => {
        catalogPromise = null;
        throw e;
      }));
      return catalogPromise;
    }
    const visibleGear = () => document.querySelector(`#itemDetailPage:not(.hide) .${SECTION_CLASS} .je-ddd-gear`);
    async function openPicker() {
      const key = owner();
      const modal = el("div", "je-ddd-modal");
      const box = el("div", "je-ddd-box");
      const search = el("input");
      search.type = "text";
      search.placeholder = JE.t("ddd_picker_search");
      const list = el("div", "je-ddd-list");
      list.innerHTML = JE.core.ui.skeletonGridHtml(6, { minWidth: "100%", height: "2em", label: JE.t("ddd_picker_loading") });
      const cancel = el("button", null, JE.t("elsewhere_settings_cancel"));
      const save = el("button", "je-ddd-save", JE.t("elsewhere_settings_save"));
      cancel.type = save.type = "button";
      save.disabled = true;
      const buttons = el("div", "je-ddd-btns");
      buttons.append(cancel, save);
      box.append(el("h3", null, JE.t("ddd_picker_title")), search, list, buttons);
      modal.appendChild(box);
      document.body.appendChild(modal);
      const close = () => {
        modal.remove();
        release();
        closePicker = null;
      };
      const release = holdFocus(JE, modal, close, visibleGear);
      closePicker = close;
      cancel.addEventListener("click", () => {
        refused = null;
        close();
      });
      modal.addEventListener("click", (event) => {
        if (event.target === modal) close();
      });
      let topics;
      let current;
      try {
        [topics, current] = await Promise.all([getCatalog(), loadPicked()]);
      } catch {
        list.textContent = JE.t("ddd_picker_failed");
        return;
      }
      if (!modal.isConnected) return;
      if (!current || owner() !== key) {
        list.textContent = JE.t("ddd_picker_failed");
        return;
      }
      const earlier = refused ?? pressed, shown = earlier?.on([...current]) ?? [...current], draft = new Set(shown);
      const rows = [];
      let lastGroup = null, heading = el("div");
      for (const topic of filterCatalog(topics, "")) {
        const group = topic.Category ? `${topic.Group} / ${topic.Category}` : topic.Group;
        if (group !== lastGroup) heading = el("div", "je-ddd-group", group);
        lastGroup = group;
        const row = el("label", "je-ddd-row");
        const checkbox = el("input");
        checkbox.type = "checkbox";
        checkbox.checked = draft.has(topic.Id);
        checkbox.addEventListener("change", () => {
          if (checkbox.checked) draft.add(topic.Id);
          else draft.delete(topic.Id);
        });
        row.append(checkbox, el("span", null, capitalize(topic.Name)));
        rows.push({ topic, row, heading });
      }
      list.replaceChildren(...new Set(rows.flatMap(({ heading: heading2, row }) => [heading2, row])));
      const filter = () => {
        const found = new Set(filterCatalog(topics, search.value)), headings = /* @__PURE__ */ new Set();
        for (const { topic, row, heading: heading2 } of rows) {
          row.hidden = !found.has(topic);
          if (!row.hidden) headings.add(heading2);
        }
        for (const { heading: heading2 } of rows) heading2.hidden = !headings.has(heading2);
      };
      search.addEventListener("input", filter);
      if (search.value) filter();
      save.disabled = false;
      save.addEventListener("click", () => {
        if (!modal.isConnected || owner() !== key) return;
        savePicks({ ids: draft, ...choice(earlier, (stored) => withChanges(stored, shown, [...draft])) }, key);
        close();
      });
    }
    function savePicks(picks, key) {
      const presses = answerFirst(JE), chosen = listed(picks.ids);
      presses.press({
        key: "content-warnings",
        own: true,
        state: chosen,
        show() {
          refused = null;
          pressed = picks;
          redraw?.();
          return () => {
            pressed = null;
            redraw?.();
          };
        },
        send: () => saveOnStored(async () => {
          const { ids, stamp } = await readStored();
          if (owner() !== key) throw new Error("Another user has signed in");
          const Triggers = picks.on(ids);
          await JE.saveUserSettings("ddd-triggers.json", { Triggers }, { throwOnError: true, isCurrent: () => owner() === key, madeFrom: stamp });
          return new Set(Triggers);
        }),
        done(ids) {
          picks.saved = true;
          picked = { owner: key, ids };
          if (presses.unconfirmed("content-warnings") !== void 0) return;
          pressed = null;
          if (listed(ids) !== chosen) redraw?.();
        },
        failed() {
          refused = picks;
          const text = JE.t("ddd_picker_save_failed");
          return text && text !== "ddd_picker_save_failed" ? text : "Could not save your choices. Try again.";
        }
      });
    }
    function removeSection(page) {
      const root = page || document.querySelector("#itemDetailPage:not(.hide)") || document;
      root.querySelectorAll(`.${SECTION_CLASS}`).forEach((node) => node.remove());
    }
    function insertSection(page, section) {
      const held = page.querySelector(`.${SECTION_CLASS} :focus`);
      removeSection(page);
      placeSection(page, section);
      if (held) (held.matches(".je-ddd-more") && section.querySelector(".je-ddd-more") || section.querySelector(".je-ddd-gear"))?.focus({ preventScroll: true });
    }
    function placeSection(page, section) {
      const reviews = page.querySelector(".tmdb-reviews-section");
      if (reviews?.parentNode) {
        reviews.parentNode.insertBefore(section, reviews);
        return;
      }
      const afterAnchor = page.querySelector(".streaming-lookup-container") || page.querySelector(".itemExternalLinks") || page.querySelector(".tagline");
      if (afterAnchor?.parentNode) {
        afterAnchor.parentNode.insertBefore(section, afterAnchor.nextSibling);
        return;
      }
      const beforeAnchor = page.querySelector("#similarCollapsible");
      beforeAnchor?.parentNode?.insertBefore(section, beforeAnchor);
    }
    async function fetchEntry(type, tmdbId) {
      try {
        const cacheKey = `ddd:/${type}/${tmdbId}`;
        const data = await JE.core.api.plugin(`/ddd/${type}/${export22(tmdbId)}`, { cacheKey });
        if (isUnconfirmed(data)) JE.core.api.manager.clearCacheMatching(cacheKey);
        return decodeDddEntry(data);
      } catch (e) {
        console.warn(`${logPrefix} Failed to fetch content warnings.`, e);
        return null;
      }
    }
    async function processPage(page, opening = false) {
      const asked = revision;
      try {
        const itemId = export12();
        const userId = export3();
        if (!itemId || !userId) return;
        const visit = export02(JE.session, itemId, page);
        const lease = { current: () => revision === asked && visit.current() };
        const item = await export2(JE.helpers, itemId, true, userId);
        const { target } = await resolveProviderTarget(item, false, (seriesId) => lookupSeriesIds(JE.helpers, itemId, seriesId, userId));
        if (!lease.current()) return;
        if (!target) {
          if (lease.current()) removeSection(page);
          return;
        }
        const none = export13(page, `.${SECTION_CLASS}`, buildWaiting, (section) => insertSection(page, section), opening, true);
        const reading2 = loadPicked();
        const entry = await fetchEntry(target.mediaType, target.tmdbId);
        if (!entry) {
          if (lease.current()) none();
          return;
        }
        const picks = await reading2 ?? /* @__PURE__ */ new Set();
        if (!lease.current()) return;
        const isExpanded = () => !!page.querySelector(".je-ddd-label");
        const now = () => pressed?.ids ?? (picked?.owner === owner() ? picked.ids : picks);
        redraw = () => {
          if (lease.current()) insertSection(page, buildSection(entry, now(), isExpanded()));
          else if (visit.current()) void processPage(page);
        };
        insertSection(page, buildSection(entry, now(), asked > 0 && isExpanded()));
      } catch (error) {
        console.error(`${logPrefix} Error processing page:`, error);
      }
    }
    injectCss();
    undo(export32(JE.helpers, (page) => {
      void processPage(page, true);
    }));
    undo(() => {
      revision++;
      redraw = null;
      closePicker?.();
      document.querySelectorAll(`.${SECTION_CLASS}`).forEach((part) => {
        part.remove();
      });
    });
    return ({ config, settings, answers, words }) => {
      if (settings.has("contentWarningsExpanded")) for (const section of document.querySelectorAll(`.${SECTION_CLASS}`)) section.open = JE.currentSettings?.contentWarningsExpanded === true;
      if (!config.size && !answers && !words) return;
      revision++;
      picked = reading = catalogPromise = null;
      const page = export53();
      if (page) void processPage(page);
    };
  }
  JE.initializeDoesTheDogDieScript = liveFeature(JE, {
    name: "content-warnings",
    config: ["DoesTheDogDieEnabled"],
    settings: ["contentWarningsExpanded"],
    answers: true,
    words: true,
    enabled: () => !!JE.pluginConfig?.DoesTheDogDieEnabled,
    // Triggers are being picked.
    busy: () => !!document.querySelector(".je-ddd-modal"),
    start: initializeDoesTheDogDieScript
  });
  var DDD_CSS = `
                .je-ddd-section { display: flex !important; flex-direction: column; width: 100%; min-width: 0; margin: 1.5em 0; }
                .layout-tv .je-ddd-section:not([open]) > :not(summary) { display: none; } /* as .tmdb-reviews-section: a TV remote */
                .je-ddd-section > summary { cursor: pointer; display: flex; align-items: center; gap: .5em; }
                .je-ddd-section > summary::-webkit-details-marker { display: none; }
                .je-ddd-waiting > summary { opacity: .6; cursor: progress; }
                .je-ddd-gear { margin-left: auto; opacity: .75; cursor: pointer; font-size: 1.2em; padding: .2em; border-radius: 50%; }
                .je-ddd-gear:hover { opacity: 1; background: rgba(255,255,255,.1); }
                .je-ddd-section .expand-icon { transition: transform .2s ease-in-out; }
                .je-ddd-section[open] > summary .expand-icon { transform: rotate(180deg); }
                .je-ddd-sum { margin: .6em 0 .8em; font-size: .95em; }
                .je-ddd-grid { display: flex; flex-wrap: wrap; gap: .5em; margin-bottom: .5em; }
                .je-ddd-chip { display: inline-flex; align-items: center; gap: .5em; padding: .4em .75em; border-radius: 999px; font-size: .88em; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.12); }
                .je-ddd-chip small { opacity: .7; }
                .je-ddd-dot { width: .55em; height: .55em; border-radius: 50%; background: currentColor; flex: none; }
                .je-ddd-hi { background: rgba(229,57,53,.2); border-color: rgba(229,57,53,.6); } .je-ddd-hi .je-ddd-dot { color: #e53935; }
                .je-ddd-mid { background: rgba(251,140,0,.17); border-color: rgba(251,140,0,.5); } .je-ddd-mid .je-ddd-dot { color: #fb8c00; }
                .je-ddd-low { background: rgba(253,216,53,.12); border-color: rgba(253,216,53,.4); } .je-ddd-low .je-ddd-dot { color: #fdd835; }
                .je-ddd-clear { background: rgba(76,175,80,.14); border-color: rgba(76,175,80,.45); } .je-ddd-clear .je-ddd-dot { color: #4caf50; }
                .je-ddd-more { cursor: pointer; background: none; border: 1px dashed rgba(255,255,255,.3); color: inherit; border-radius: 999px; padding: .4em .85em; font-size: .88em; font-family: inherit; }
                .je-ddd-more:hover { background: rgba(255,255,255,.08); }
                .je-ddd-label { font-size: .75em; opacity: .6; margin: .8em 0 .4em; text-transform: uppercase; letter-spacing: .06em; }
                .je-ddd-foot { margin-top: .8em; font-size: .8em; opacity: .8; }
                .je-ddd-foot a { color: inherit; text-decoration: underline; }
                .je-ddd-modal { position: fixed; inset: 0; background: rgba(0,0,0,.6); z-index: 100000; display: flex; align-items: center; justify-content: center; }
                .je-ddd-box { background: #1c1c1c; color: #fff; border-radius: 10px; padding: 20px; width: min(460px, 92vw); max-height: 85vh; display: flex; flex-direction: column; gap: 10px; }
                .je-ddd-box h3 { margin: 0; }
                .je-ddd-box input[type=text] { padding: 10px; border: 1px solid #444; border-radius: 6px; background: #2a2a2a; color: #fff; }
                .je-ddd-list { overflow: auto; border: 1px solid #333; border-radius: 6px; max-height: 340px; min-height: 120px; }
                .je-ddd-group { position: sticky; top: 0; background: #262626; padding: 6px 10px; font-size: .75em; text-transform: uppercase; letter-spacing: .06em; opacity: .85; }
                .je-ddd-row { display: flex; gap: 10px; align-items: center; padding: 8px 10px; cursor: pointer; }
                .je-ddd-row:hover { background: #2a2a2a; }
                .je-ddd-list [hidden] { display: none; }
                .je-ddd-btns { display: flex; justify-content: flex-end; gap: 8px; }
                .je-ddd-btns button { padding: 9px 16px; border-radius: 6px; border: 1px solid #444; background: #2a2a2a; color: #fff; cursor: pointer; }
                .je-ddd-btns button.je-ddd-save { background: #0078d4; border: none; }
            `;
})();
})();
//# sourceMappingURL=doesthedogdie.js.map
