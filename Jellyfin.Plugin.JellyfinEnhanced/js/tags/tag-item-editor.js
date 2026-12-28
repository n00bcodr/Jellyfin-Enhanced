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

  // client/generated-shared/stub/client/src/features/media-tags/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/media-tags/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "apiClient");
  var export3 = /* @__PURE__ */ sharedExport(shared, "settingsUi");
  var export4 = /* @__PURE__ */ sharedExport(shared, "settingsUiLoaded");
  var export5 = /* @__PURE__ */ sharedExport(shared, "tagRuntimeHost");

  // client/generated-shared/stub/client/src/features/media-tags/pipeline/dto.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/media-tags/pipeline/dto");
  var export52 = /* @__PURE__ */ sharedExport(shared2, "isRecord");
  var export10 = /* @__PURE__ */ sharedExport(shared2, "own");
  var export11 = /* @__PURE__ */ sharedExport(shared2, "record");
  var export14 = /* @__PURE__ */ sharedExport(shared2, "text");

  // client/src/features/media-tags/pipeline/state.ts
  var MEDIA_TYPES = /* @__PURE__ */ new Set(["Movie", "Episode", "Series", "Season", "BoxSet", "Video"]);
  var isMediaType = (type) => typeof type === "string" && MEDIA_TYPES.has(type);
  var OVERLAYS = ["quality", "rating", "genre", "language", "age-rating", "status", "awards", "logo", "custom"];
  var TAGGED_ATTRIBUTES = OVERLAYS.map((name) => `data-je-${name}-tagged`);

  // client/generated-shared/stub/client/src/features/media-tags/layout/layout-rules.ts
  var shared3 = /* @__PURE__ */ sharedModule("features/media-tags/layout/layout-rules");
  var export23 = /* @__PURE__ */ sharedExport(shared3, "normalizeLayout");
  var export39 = /* @__PURE__ */ sharedExport(shared3, "withShape");

  // client/src/features/media-tags/settings/tag-caps.ts
  var MAX_CAP = 10;
  var GROUP_RULES = {
    awards: { settingKey: "awardsTagsEnabled", nameKey: "awards_label", capAll: true },
    status: { settingKey: "statusTagsEnabled", nameKey: "panel_settings_ui_tag_group_status", capFixed: true },
    quality: { settingKey: "qualityTagsEnabled", nameKey: "panel_settings_ui_tag_group_quality", capAll: true },
    rating: { settingKey: "ratingTagsEnabled", nameKey: "panel_settings_ui_tag_group_rating", capAll: true },
    ageRating: { settingKey: "ageRatingTagsEnabled", nameKey: "panel_settings_ui_tag_group_age_rating", capFixed: true },
    language: { settingKey: "languageTagsEnabled", nameKey: "panel_settings_ui_tag_group_language" },
    genre: { settingKey: "genreTagsEnabled", nameKey: "common_genre" },
    logos: { settingKey: "logoTagsEnabled", nameKey: "common_logos", capAll: true },
    custom: { settingKey: "customTagsEnabled", nameKey: "common_custom" }
  };
  function stepCap(cap, dir, meta) {
    if (meta.capFixed) return null;
    if (dir < 0) {
      if (cap === 0) return MAX_CAP;
      return cap > 1 ? cap - 1 : null;
    }
    if (cap === 0) return null;
    if (cap < MAX_CAP) return cap + 1;
    return meta.capAll ? 0 : null;
  }

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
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

  // client/src/features/media-tags/editor/dialog-focus.ts
  function closeOnBack(event, close, ui) {
    if (!isTvBackKey(event)) return;
    event.preventDefault();
    event.stopPropagation();
    close();
    ui?.swallowTvBack?.();
  }
  function holdFocus(backdrop, dialog, focusables, ui, close) {
    dialog.classList.add("focuscontainer");
    pressOnce();
    const focus = focusKeeper(() => {
      ((ui?.isTvLayout?.() ? focusables()[0] : null) ?? dialog).focus({ preventScroll: true });
    });
    const onFocusIn = (e) => {
      if (backdrop.isConnected && !(e.target instanceof Node && backdrop.contains(e.target))) focus.take();
    };
    const onKeydown = (e) => {
      if (e.key !== "Tab") return;
      const list = focusables();
      if (!list.length) return;
      e.stopPropagation();
      const focused = document.activeElement;
      const at = focused instanceof HTMLElement ? list.indexOf(focused) : -1;
      const outside = !dialog.contains(focused);
      if (e.shiftKey ? at > 0 : at !== list.length - 1 && !outside) return;
      e.preventDefault();
      list[e.shiftKey ? list.length - 1 : 0]?.focus();
    };
    const leaveStep = ui?.windowStep?.(dialog, close);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("keydown", onKeydown, true);
    return () => {
      leaveStep?.();
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("keydown", onKeydown, true);
    };
  }

  // client/src/features/media-tags/editor/item-editor-dialog.ts
  var text = (parent, selector, value) => {
    const element = parent.querySelector(selector);
    if (element) element.textContent = value;
  };
  var reachable = (dialog) => () => Array.from(dialog.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), summary, [tabindex="0"]')).filter((el) => !el.closest("[hidden]") && !(el.tagName !== "SUMMARY" && el.closest("details:not([open])")) && el.tabIndex >= 0 && !(el instanceof HTMLInputElement && el.type === "radio" && !el.checked && dialog.querySelector(`input[name="${el.name}"]:checked`)));
  function openEditorDialog({ uid, title, words, badge, shape, image, host, light, ui, returnFocus }) {
    const backdrop = document.createElement("div");
    backdrop.className = light ? "je-tie-backdrop je-tie-light" : "je-tie-backdrop";
    backdrop.innerHTML = `<div class="je-tie" role="dialog" aria-modal="true" aria-busy="true" aria-labelledby="${escapeHtml(uid)}Title" tabindex="-1">
            <div class="je-tie-head"><h3 class="je-tie-title" id="${escapeHtml(uid)}Title"><span data-tie-title></span></h3>
                <button type="button" class="je-tie-jump" data-tie-jump hidden><span class="je-tie-jump-thumb" aria-hidden="true"></span><span data-tie-jump-text></span></button>
                <button type="button" class="je-tie-close" data-tie-close><span class="material-icons" aria-hidden="true">close</span></button></div>
            <div class="je-tie-body"><div class="je-tie-side" aria-hidden="true"><div class="je-tie-card"><div class="cardBox"><div class="je-tie-scalable cardScalable"></div></div></div></div><div class="je-tie-main je-tie-waiting"></div></div>
            <div class="je-tie-foot"><p class="je-tie-status" data-tie-status role="status" aria-live="polite"></p>
                <button type="button" data-tie-close data-tie-cancel></button>
                <button type="button" class="je-tie-save" data-tie-save disabled></button></div>
        </div>`;
    text(backdrop, "[data-tie-title]", title);
    text(backdrop, "[data-tie-jump-text]", words.preview);
    text(backdrop, "[data-tie-cancel]", words.cancel);
    text(backdrop, "[data-tie-save]", words.save);
    text(backdrop, "[data-tie-status]", words.loading);
    backdrop.querySelector(".je-tie-close")?.setAttribute("aria-label", words.close);
    backdrop.querySelector(".je-tie-jump")?.setAttribute("aria-label", words.toPreview);
    if (badge) backdrop.querySelector(".je-tie-title")?.append(Object.assign(document.createElement("span"), { className: "je-tie-chip", textContent: badge }));
    const dialog = backdrop.firstElementChild, body = backdrop.querySelector(".je-tie-body");
    if (!(dialog instanceof HTMLElement) || !body) throw new Error("Item editor markup is incomplete");
    const waiting = body.querySelector(".je-tie-card");
    if (waiting) waiting.dataset.jeShape = shape;
    if (image) body.querySelector(".je-tie-scalable")?.style.setProperty("background-image", image);
    const cleaners = [];
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      for (const clean of cleaners.splice(0)) clean();
      backdrop.remove();
      pressOnce();
      returnFocus()?.focus({ preventScroll: true });
    };
    dialog.addEventListener("keydown", (e) => {
      closeOnBack(e, close, ui);
    });
    backdrop.addEventListener("click", (e) => {
      if (e.target instanceof Element && e.target.closest("[data-tie-close]")) close();
    });
    window.addEventListener("hashchange", close);
    cleaners.push(() => {
      window.removeEventListener("hashchange", close);
    });
    host.appendChild(backdrop);
    cleaners.push(holdFocus(backdrop, dialog, reachable(dialog), ui, close));
    dialog.focus({ preventScroll: true });
    return {
      backdrop,
      dialog,
      body,
      close,
      isClosed: () => closed,
      setTitle: (value) => {
        text(backdrop, "[data-tie-title]", value);
      },
      ready() {
        dialog.removeAttribute("aria-busy");
        const focused = document.activeElement;
        if (focused !== dialog && dialog.contains(focused)) return;
        (dialog.querySelector("input:checked") ?? dialog.querySelector("input"))?.focus({ preventScroll: true });
      },
      onClose: (clean) => {
        cleaners.push(clean);
      }
    };
  }

  // client/src/features/shared/keyed-rows.ts
  function drawRows(parent, rows, drawn = /* @__PURE__ */ new Map()) {
    const now = /* @__PURE__ */ new Map();
    for (const row of rows) {
      let key = row.key;
      while (now.has(key)) key += "+";
      const kept = drawn.get(key);
      if (kept) row.touch?.(kept);
      now.set(key, kept ?? row.make());
    }
    const wanted = new Set(now.values());
    for (const child of [...parent.childNodes]) if (!wanted.has(child)) child.remove();
    let next = parent.firstChild;
    for (const row of wanted) {
      if (row === next) next = next.nextSibling;
      else parent.insertBefore(row, next);
    }
    return now;
  }

  // client/src/features/shared/patch-html.ts
  var ROW = "data-row";
  var adopt = (node) => document.importNode(node, true);
  var kindOf = (element) => `${element.tagName}.${element.classList[0] ?? ""}`;
  function patchAttributes(live, before, after) {
    for (const { name, value } of after.attributes) {
      if (before.getAttribute(name) === value) continue;
      if (name === "class") {
        for (const token of before.classList) if (!after.classList.contains(token)) live.classList.remove(token);
        live.classList.add(...after.classList);
      } else live.setAttribute(name, value);
      if (name === "value" && live instanceof HTMLInputElement && live.value !== value) live.value = value;
    }
    for (const { name } of [...before.attributes]) if (!after.hasAttribute(name)) live.removeAttribute(name);
  }
  var holdsRows = (element) => element.firstElementChild?.hasAttribute(ROW) ?? null;
  function patchRows(live, before, after) {
    const were = /* @__PURE__ */ new Map(), drawn = /* @__PURE__ */ new Map();
    [...before.children].forEach((row, index) => {
      const there = live.children[index], key = row.getAttribute(ROW) ?? "";
      if (there instanceof HTMLElement) {
        were.set(key, row);
        drawn.set(key, there);
      }
    });
    drawRows(live, [...after.children].map((row) => {
      const key = row.getAttribute(ROW) ?? "";
      return {
        key,
        make: () => adopt(row),
        touch: (there) => {
          const was = were.get(key);
          if (was) patch(there, was, row);
        }
      };
    }), drawn);
  }
  function patch(live, before, after) {
    if (before.isEqualNode(after)) return live;
    if (kindOf(before) !== kindOf(after) || after.tagName === "IMG") {
      const next = adopt(after);
      live.replaceWith(next);
      return next;
    }
    patchAttributes(live, before, after);
    const had = holdsRows(before), has = holdsRows(after);
    if (had && has === false) {
      live.replaceChildren(...[...after.childNodes].map(adopt));
      return live;
    }
    if (had || had === null && has) {
      patchRows(live, before, after);
      return live;
    }
    const were = [...before.childNodes], now = [...after.childNodes], there = [...live.childNodes];
    now.forEach((node, index) => {
      const was = were[index], shown = there[index];
      if (!was || !shown) live.insertBefore(adopt(node), there[were.length] ?? null);
      else if (was instanceof Element && node instanceof Element && shown instanceof Element) patch(shown, was, node);
      else if (!was.isEqualNode(node)) shown.replaceWith(adopt(node));
    });
    for (const node of there.slice(now.length, were.length)) node.remove();
    return live;
  }
  function drawParsed(html, content, was) {
    const parsed = content.firstElementChild;
    if (!parsed) throw new Error("Nothing to draw");
    return { html, parsed, live: was ? patch(was.live, was.parsed, parsed) : adopt(parsed) };
  }

  // client/src/features/media-tags/editor/item-editor-groups.ts
  var ANCHORS = ["tl", "tc", "tr", "ml", "c", "mr", "bl", "bc", "br"];
  var parse = (html) => {
    const template = document.createElement("template");
    template.innerHTML = html;
    return template.content;
  };
  var groupOf = (element) => element.closest("[data-group]")?.dataset.group || "";
  var canFocus = (el) => !!el && !el.matches(":disabled") && !el.closest("[hidden]");
  function editorGroups(JE, { esc, vocabularyKey }, options) {
    const { list, dialog, uid, draft, serverMode, baseCap, singleChip, changed } = options;
    let openGroup = null;
    const lastSlot = {};
    const rows = /* @__PURE__ */ new Map();
    const say = (key, params) => esc(JE.t(key, params));
    const slotLabel = (slot) => slot === "off" ? JE.t("panel_settings_ui_tag_slot_off") : JE.t(vocabularyKey("slot", `${draft.layout}_${slot}`));
    const positionsFor = (group) => (export10(JE.core.tagLayout?.LAYOUT_SLOTS ?? {}, draft.layout) || []).filter((slot) => slot !== "off" && (slot !== "dots" || group === "quality"));
    const groupOn = (group) => {
      if (group === "awards" && JE.pluginConfig?.AwardsTagsEnabled === false) return false;
      const meta = export10(GROUP_RULES, group);
      return !!meta && JE.currentSettings?.[meta.settingKey] === true;
    };
    const tucked = (group) => !serverMode && !groupOn(group);
    const slots = () => {
      var _a, _b;
      return (_a = draft.slots)[_b = draft.layout] ?? (_a[_b] = {});
    };
    const rowHtml = (group) => {
      const meta = export10(GROUP_RULES, group);
      if (!meta) return "";
      const key = esc(group), row = `${esc(uid)}-${key}`;
      const slot = slots()[group] || "off";
      const on = slot !== "off";
      const name = JE.t(meta.nameKey);
      const positions = positionsFor(group);
      const current = on ? slot : lastSlot[`${draft.layout}:${group}`] || positions[0] || "";
      const off = on ? "" : "disabled";
      const corners = draft.layout === "corners";
      const choice = (value) => `<label class="${corners ? "je-tie-anchor" : "je-tie-pill"}"><input type="radio" name="${row}" value="${esc(value)}" data-tie-key="${key}-${esc(value)}" ${value === current ? "checked" : ""} ${off}>${esc(slotLabel(value))}</label>`;
      const where = `<div class="${corners ? "je-tie-anchors" : "je-tie-pills"}" role="radiogroup" aria-label="${say("tag_item_editor_position", { group: name })}">${(corners ? ANCHORS : positions).map(choice).join("")}</div>`;
      const fixed = singleChip(group);
      const cap = fixed ? 1 : draft.caps[group] ?? baseCap(group);
      const capText = cap === 0 ? JE.t("panel_settings_ui_tag_editor_cap_all") : String(cap);
      const stepper = fixed ? `<p class="je-tie-hint" data-je-limit-na="${key}">${say("tag_limit_single")}</p>` : `<div class="je-tie-cap" role="group" aria-label="${say("tag_item_editor_cap_named", { group: name })}">
                    <span>${say("panel_settings_ui_tag_editor_show_up_to")}</span>
                    <button type="button" data-tie-step="-1" data-tie-key="${key}-down" aria-label="${say("tag_item_editor_cap_fewer", { group: name })}" ${!on || stepCap(cap, -1, meta) === null ? "disabled" : ""}>−</button>
                    <output aria-live="polite">${esc(capText)}</output>
                    <button type="button" data-tie-step="1" data-tie-key="${key}-up" aria-label="${say("tag_item_editor_cap_more", { group: name })}" ${!on || stepCap(cap, 1, meta) === null ? "disabled" : ""}>+</button></div>`;
      const open = openGroup === group;
      const summary = on ? fixed ? slotLabel(slot) : JE.t(cap === 0 ? "tag_item_editor_group_summary_all" : "tag_item_editor_group_summary", { where: slotLabel(slot), cap: capText }) : JE.t("panel_settings_ui_tag_slot_off");
      return `<li class="je-tie-group" data-group="${key}" data-on="${on ? 1 : 0}" data-open="${open ? 1 : 0}">
                    <div class="je-tie-gname"><label class="je-tie-switch"><input type="checkbox" data-tie-on data-tie-key="${key}-on" ${on ? "checked" : ""} aria-label="${say("tag_item_editor_include_group", { group: name })}"${tucked(group) ? ` aria-describedby="${esc(uid)}HiddenHint"` : ""}>${esc(name)}</label></div>
                    <span class="je-tie-gsum">${esc(summary)}</span>
                    <button type="button" class="je-tie-gopen" data-tie-open data-tie-key="${key}-open" aria-expanded="${open}" aria-controls="${row}-detail" aria-label="${say("tag_item_editor_group_edit", { group: name })}" ${on ? "" : "disabled"}>${say("tag_shapes_edit")}<span class="material-icons" aria-hidden="true">expand_more</span></button>
                    <div class="je-tie-detail" id="${row}-detail" ${open && on ? "" : "hidden"}><div class="je-tie-where">${where}</div>${stepper}</div></li>`;
    };
    const drawRow = (group) => {
      const html = rowHtml(group), was = rows.get(group);
      if (was?.html === html) return was;
      const row = drawParsed(html, parse(html), was);
      rows.set(group, row);
      if (was) {
        for (const input of row.live.querySelectorAll("input")) if (input.checked !== input.defaultChecked) input.checked = input.defaultChecked;
      }
      return row;
    };
    const build = () => {
      const known = options.order.filter((group) => export10(GROUP_RULES, group));
      const shown = known.filter((group) => !tucked(group)), hidden = known.filter(tucked);
      const scopeNote = JE.core.tagSettingsMatrix?.offers("itemEditor", "quality", "scopes");
      list.innerHTML = '<ul class="je-tie-groups"></ul>' + (typeof scopeNote === "string" ? `<p class="je-tie-hint" data-je-scope-na="itemEditor">${say(scopeNote)}</p>` : "") + (hidden.length ? `<details class="je-tie-hidden" data-tie-hidden><summary class="je-tie-hidden-toggle"><span class="material-icons" aria-hidden="true">expand_more</span>${say("tag_item_editor_hidden_groups", { n: hidden.length })}</summary><p class="je-tie-hint" id="${esc(uid)}HiddenHint">${say("tag_item_editor_hidden_groups_hint")}</p><ul class="je-tie-groups"></ul></details>` : "");
      const [first, second] = list.querySelectorAll(".je-tie-groups");
      first?.append(...[...shown.filter(groupOn), ...shown.filter((group) => !groupOn(group))].map((group) => drawRow(group).live));
      second?.append(...hidden.map((group) => drawRow(group).live));
    };
    const draw = () => {
      if (!rows.size) {
        build();
        return;
      }
      const focused = document.activeElement;
      const held = focused instanceof HTMLElement && list.contains(focused) ? focused : null;
      for (const group of rows.keys()) drawRow(group);
      if (!held || held.isConnected && canFocus(held)) return;
      const row = rows.get(groupOf(held))?.live;
      const next = ["[data-tie-step]", "[data-tie-open]", "[data-tie-on]"].map((selector) => Array.from(row?.querySelectorAll(selector) || []).find(canFocus)).find(Boolean);
      (next ?? dialog).focus({ preventScroll: true });
    };
    list.addEventListener("change", (e) => {
      const input = e.target, group = input instanceof HTMLInputElement ? groupOf(input) : "";
      if (!(input instanceof HTMLInputElement) || !group) return;
      const now = slots(), key = `${draft.layout}:${group}`, held = now[group];
      if (input.type === "radio") now[group] = input.value;
      else if (input.checked) now[group] = lastSlot[key] || positionsFor(group)[0] || "off";
      else {
        if (held && held !== "off") lastSlot[key] = held;
        now[group] = "off";
      }
      draw();
      changed();
    });
    list.addEventListener("click", (e) => {
      const button = e.target instanceof Element ? e.target.closest("[data-tie-open], [data-tie-step]") : null;
      if (!button || button.disabled) return;
      const group = groupOf(button);
      if (button.matches("[data-tie-open]")) {
        openGroup = openGroup === group ? null : group;
        draw();
        return;
      }
      const meta = export10(GROUP_RULES, group);
      if (!meta || singleChip(group)) return;
      const next = stepCap(draft.caps[group] ?? baseCap(group), Number(button.dataset.tieStep), meta);
      if (next === null) return;
      draft.caps[group] = next;
      draw();
      changed();
    });
    return draw;
  }

  // client/src/core/ui/message-line.ts
  function messageLine(document2, quiet = false) {
    let line = document2.getElementById("je-messages");
    if (!line) {
      line = document2.createElement("div");
      line.id = "je-messages";
      line.setAttribute("aria-live", "polite");
      document2.body.append(line);
    }
    if (!quiet) for (const box of document2.querySelectorAll("#je-messages>*,.jellyfin-enhanced-toast,.je-tie-toast")) {
      const layer = +box.style.zIndex || 99999;
      if (layer < 1e5) box.style.zIndex = `${layer - 1}`;
    }
    return line;
  }

  // client/src/features/media-tags/editor/item-editor-save.ts
  var UNDO_MS = 8e3;
  var FAILURE_MS = 2e4;
  function createLookSaver(JE, escapeHtml2) {
    function say({ text: text2, button: label, press, host, ms, failed = false }) {
      const isCurrent = JE.core?.tagLook?.captureSession() ?? (() => false);
      document.querySelectorAll(".je-tie-toast").forEach((el) => el.remove());
      const toast = document.createElement("div");
      toast.className = "je-tie-toast";
      if (failed) toast.setAttribute("role", "alert");
      const words = document.createElement("span");
      words.textContent = text2;
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      const timer = setTimeout(() => toast.remove(), ms);
      button.addEventListener("click", () => {
        clearTimeout(timer);
        toast.remove();
        if (isCurrent()) press();
      });
      toast.append(words, button);
      const inside = host?.isConnected ? host : null;
      (inside ?? (failed ? document.body : messageLine(document))).append(toast);
      if (inside && !failed) JE.toast?.(escapeHtml2(text2), 3e3, { unseen: true });
    }
    async function save(change, locksBefore) {
      const look = JE.core?.tagLook;
      if (!look) return;
      const { target, name, mine, everyone, host } = change;
      const isCurrent = look.captureSession();
      const lockIds = [target, ...change.ownLock ? [change.ownLock] : []];
      const locks = export11(JE.currentSettings?.tagLayoutLocks);
      const removed = locksBefore ?? Object.fromEntries(lockIds.filter((id) => locks[id]).map((id) => [id, JSON.parse(JSON.stringify(locks[id]))]));
      const done = (saving) => saving.catch((err) => {
        console.warn("🪼 Jellyfin Enhanced [TagLook]: saving the item look failed:", err);
        return false;
      });
      const personal = !mine || done(look.editLocks(mine === "keep" ? { [target]: change.look } : {}, mine === "keep" ? lockIds.slice(1) : lockIds));
      const ready = everyone !== "remove" || await personal && isCurrent();
      const [forMe, forAll] = await Promise.all([
        personal,
        !everyone || ready && done(look.saveItemOverride(target, everyone === "keep" ? change.look : null, everyone === "keep" && change.ownOverride ? { remove: [change.ownOverride] } : {}))
      ]);
      if (!isCurrent()) return;
      const undo = [];
      if (mine && forMe) {
        if (mine === "keep") JE.toast?.(escapeHtml2(JE.t("tag_item_editor_kept", { name })));
        else undo.push({ text: JE.t("tag_item_editor_unlocked", { name }), press: () => look.restoreLocks(removed) });
      }
      if (everyone && forAll) {
        if (everyone === "keep") JE.toast?.(escapeHtml2(JE.t("tag_item_editor_everyone_saved", { name })));
        else undo.push({ text: JE.t("tag_item_editor_everyone_removed", { name }), press: () => look.saveItemOverride(target, change.before, { restoreOnly: true }) });
      }
      if (forMe && forAll) {
        if (undo.length) say({ text: undo.map((part) => part.text).join(" · "), button: JE.t("hidden_content_undo"), press: () => {
          for (const part of undo) void done(part.press()).then((back) => {
            if (!back && isCurrent()) JE.toast?.(escapeHtml2(JE.t("tag_item_editor_error")), void 0, { failed: true });
          });
        }, host, ms: UNDO_MS });
        return;
      }
      const both = !!mine && !!everyone;
      say({
        text: JE.t(both && forMe && mine === "keep" ? "tag_item_editor_error_everyone_only" : both && forAll ? "tag_item_editor_error_personal_only" : "tag_item_editor_error"),
        button: JE.t("panel_media_tags_retry"),
        host,
        ms: FAILURE_MS,
        failed: true,
        press: () => {
          void save({ ...change, mine: forMe ? null : mine, everyone: forAll ? null : everyone }, removed);
        }
      });
    }
    return save;
  }

  // client/src/features/media-tags/editor/tag-item-editor.css
  var tag_item_editor_default = `.je-tie-backdrop { position: fixed; inset: 0; z-index: 100000; display: flex; align-items: flex-start; justify-content: center; padding: 24px 12px; box-sizing: border-box; background: rgba(0,0,0,0.6); overflow-y: auto; }
.je-tie { width: min(880px, 100%); box-sizing: border-box; margin: auto 0; border-radius: 10px; border: 1px solid rgba(255,255,255,0.18); background: #1d2026; color: #fff; box-shadow: 0 10px 40px rgba(0,0,0,0.5); font-size: 14px; text-align: left; }
.je-tie:focus { outline: none; }
.je-tie-head { display: flex; align-items: center; gap: 12px; padding: 12px 14px 8px 16px; border-bottom: 1px solid rgba(255,255,255,0.08); }
.je-tie-title { flex: 1 1 auto; min-width: 0; margin: 0; font-size: 17px; font-weight: 600; overflow-wrap: anywhere; }
.je-tie-chip { display: inline-block; margin-left: 6px; padding: 1px 5px; border: 1px solid #ffb74d; border-radius: 4px; color: #ffb74d; font-size: 10px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; vertical-align: middle; }
.je-tie-close { display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px; flex: 0 0 auto; border: 0; border-radius: 6px; background: transparent; color: #fff; cursor: pointer; }
.je-tie-close:hover { background: rgba(255,255,255,0.08); }
.je-tie-jump { display: none; }
.je-tie-body { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 16px; padding: 14px 16px; }
.je-tie-side { position: sticky; top: 0; align-self: start; }
.je-tie-card { position: relative; width: 100%; }
.je-tie-card:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.je-tie-view { margin-top: 8px; }
.je-tie-view button { font: inherit; color: inherit; }
/* Resting / Hover: one joined control, as on the hub's and the admin page's previews. */
.je-tie-view.je-tie-pills { display: inline-flex; flex-wrap: nowrap; gap: 0; border: 1px solid rgba(255,255,255,0.22); border-radius: 999px; overflow: hidden; }
.je-tie-view .je-tie-pill { min-height: 32px; padding: 0 14px; border: 0; border-radius: 0; background: transparent; font-size: 13px; font-weight: 400; }
.je-tie-view .je-tie-pill[aria-pressed="true"] { background: rgba(255,255,255,0.16); color: #fff; font-weight: 600; }
.je-tie-view .je-tie-pill:disabled { opacity: 0.45; cursor: default; }
.je-tie-view .je-tie-pill:focus-visible { outline-offset: -3px; }
.je-tie-card .cardBox { margin: 0; }
.je-tie-scalable { position: relative; width: 100%; aspect-ratio: 2 / 3; border-radius: 6px; overflow: hidden; contain: paint; background: #2b303a center / cover no-repeat; }
.je-tie-card[data-je-shape="landscape"] .je-tie-scalable { aspect-ratio: 16 / 9; }
.je-tie-card .je-tag-host { position: absolute; inset: 0; pointer-events: none; container-type: inline-size; }
.je-tie-card-title { font-size: 12px; padding: 4px 2px 0; color: rgba(255,255,255,0.9); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.je-tie-source { margin: 10px 0 0; font-size: 13px; line-height: 1.45; color: rgba(255,255,255,0.7); }
.je-tie-source strong { color: #fff; font-weight: 600; }
.je-tie-note { margin: 6px 0 0; font-size: 13px; color: #ffd699; }
.je-tie-main { min-width: 0; display: flex; flex-direction: column; gap: 12px; }
.je-tie-box { margin: 0; padding: 12px 14px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.03); min-width: 0; }
.je-tie-box > legend, .je-tie-h { padding: 0; margin: 0 0 8px; font-size: 14px; font-weight: 600; }
/* A legend sits on the fieldset's border by default: float it into the box like the section headings. */
.je-tie-box > legend { float: left; width: 100%; }
.je-tie-box > legend + * { clear: both; }
.je-tie-hint { margin: 2px 0 0; font-size: 13px; line-height: 1.45; color: rgba(255,255,255,0.68); }
.je-tie input[type="radio"] { position: absolute; opacity: 0; width: 1px; height: 1px; margin: 0; pointer-events: none; }
.je-tie-tiles { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; }
.je-tie-tile, .je-tie-pill { position: relative; display: inline-flex; align-items: center; justify-content: center; min-height: 36px; padding: 4px 12px; box-sizing: border-box; border-radius: 999px; border: 1px solid rgba(255,255,255,0.46); background: transparent; cursor: pointer; font-size: 13px; font-weight: 400; text-align: center; }
.je-tie-tile { flex-direction: column; gap: 6px; padding: 10px 4px 8px; border-radius: 8px; border-color: rgba(255,255,255,0.46); background: rgba(0,0,0,0.2); font-weight: 600; }
.je-tie-tile:hover, .je-tie-pill:hover { background: rgba(255,255,255,0.06); }
.je-tie-pill:has(input:checked) { border-color: #0077a3; background: #0077a3; color: #fff; font-weight: 600; }
.je-tie-tile:has(input:checked) { border: 2px solid #00a4dc; padding: 9px 3px 7px; background: rgba(0,164,220,0.14); }
/* Without :has() (Chrome before 105, Firefox before 121) the chosen label carries je-tie-checked instead. */
@supports not selector(:has(*)) {
    .je-tie-pill.je-tie-checked { border-color: #0077a3; background: #0077a3; color: #fff; font-weight: 600; }
    .je-tie-tile.je-tie-checked { border: 2px solid #00a4dc; padding: 9px 3px 7px; background: rgba(0,164,220,0.14); }
}
/* The hub's layout pictures (ui-panel-media-tags.js, admin-tags.css). */
.je-tie-art { position: relative; width: 22px; height: 32px; border-radius: 3px; background: #4a5160; }
.je-tie-art i { position: absolute; display: none; height: 4px; border-radius: 1px; }
.je-tie-art[data-layout="corners"] i { display: block; width: 7px; }
.je-tie-art[data-layout="corners"] i:nth-child(1) { left: 2px; top: 2px; background: #42a5f5; }
.je-tie-art[data-layout="corners"] i:nth-child(2) { right: 2px; top: 2px; background: #ef5350; }
.je-tie-art[data-layout="corners"] i:nth-child(3) { left: 2px; bottom: 2px; background: #ab47bc; }
.je-tie-art[data-layout="corners"] i:nth-child(4) { right: 2px; bottom: 2px; background: #ffca28; }
.je-tie-art[data-layout="bands"] { width: 26px; height: 26px; margin: 3px 0; }
.je-tie-art[data-layout="bands"] i:nth-child(-n+4) { display: block; width: 6px; }
.je-tie-art[data-layout="bands"] i:nth-child(1) { left: 2px; top: -6px; background: #ef5350; }
.je-tie-art[data-layout="bands"] i:nth-child(2) { left: 9px; top: -6px; background: #42a5f5; }
.je-tie-art[data-layout="bands"] i:nth-child(3) { left: 2px; bottom: -6px; background: #ffca28; }
.je-tie-art[data-layout="bands"] i:nth-child(4) { left: 9px; bottom: -6px; background: #66bb6a; }
.je-tie-art[data-layout="caption"] { height: 26px; margin-bottom: 6px; }
.je-tie-art[data-layout="caption"] i:nth-child(1) { display: block; right: 2px; top: 2px; width: 7px; background: #ef5350; }
.je-tie-art[data-layout="caption"] i:nth-child(2) { display: block; left: 0; bottom: -7px; width: 7px; background: #42a5f5; }
.je-tie-art[data-layout="caption"] i:nth-child(3) { display: block; left: 8px; bottom: -7px; width: 7px; background: #ffca28; }
.je-tie-art[data-layout="caption"] i:nth-child(4) { display: block; left: 16px; bottom: -7px; width: 6px; background: #66bb6a; }
.je-tie-art[data-layout="summary"] i:nth-child(1) { display: block; left: 3px; right: 3px; bottom: 3px; height: 5px; border-radius: 3px; background: #111; box-shadow: inset 0 0 0 1px #ffca28; }
.je-tie-art[data-layout="minimal"] i:nth-child(1) { display: block; right: 2px; top: 2px; width: 7px; background: #ef5350; }
.je-tie-art[data-layout="minimal"] i:nth-child(2) { display: block; left: 3px; bottom: 3px; width: 4px; height: 4px; border-radius: 50%; background: #42a5f5; }
.je-tie-art[data-layout="minimal"] i:nth-child(3) { display: block; left: 9px; bottom: 3px; width: 4px; height: 4px; border-radius: 50%; background: #66bb6a; }
.je-tie-tile:has(input:focus-visible), .je-tie-pill:has(input:focus-visible) { outline: 2px solid #fff; outline-offset: 2px; }
@supports not selector(:has(*)) {
    .je-tie-tile:focus-within, .je-tie-pill:focus-within { outline: 2px solid #fff; outline-offset: 2px; }
}
.je-tie-pills { display: flex; flex-wrap: wrap; gap: 6px; }
.je-tie-scope { display: flex; flex-direction: column; gap: 6px; }
.je-tie-scope .je-tie-pill { justify-content: flex-start; text-align: left; }
.je-tie-groups-hint { margin: -2px 0 10px; }
.je-tie-under { margin-top: 8px; }
.je-tie-hidden { margin-top: 12px; border: 1px solid rgba(255,255,255,0.1); border-radius: 8px; }
.je-tie-hidden-toggle { display: flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 12px 0 8px; list-style: none; cursor: pointer; font-size: 14px; font-weight: 600; border-radius: 8px; }
.je-tie-hidden-toggle::-webkit-details-marker { display: none; }
.je-tie-hidden-toggle:hover { background: rgba(255,255,255,0.05); }
.je-tie-hidden-toggle:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.je-tie-hidden-toggle .material-icons { font-size: 20px; transition: transform 0.2s ease; }
.je-tie-hidden[open] > .je-tie-hidden-toggle .material-icons { transform: rotate(180deg); }
.je-tie-hidden > .je-tie-hint { margin: 0 12px 10px; }
.je-tie-hidden > .je-tie-groups { padding: 0 8px 8px; }
.je-tie-groups { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.je-tie-group { display: grid; grid-template-columns: minmax(120px, 160px) minmax(0, 1fr) auto; align-items: center; gap: 8px 12px; min-height: 56px; box-sizing: border-box; padding: 8px 10px 8px 12px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.08); background: rgba(0,0,0,0.16); }
.je-tie-group[data-open="1"] { border-color: rgba(255,255,255,0.2); background: rgba(255,255,255,0.03); }
.je-tie-gsum { min-width: 0; font-size: 13px; color: rgba(255,255,255,0.72); }
.je-tie-group[data-on="0"] .je-tie-gsum { color: rgba(255,255,255,0.5); }
.je-tie-gopen { display: inline-flex; align-items: center; gap: 2px; min-height: 36px; padding: 0 8px 0 12px; font: inherit; font-size: 13px; font-weight: 600; color: #fff; background: transparent; border: 1px solid rgba(255,255,255,0.46); border-radius: 6px; cursor: pointer; }
.je-tie-gopen:hover { background: rgba(255,255,255,0.06); }
.je-tie-gopen:disabled { opacity: 0.4; cursor: default; }
.je-tie-gopen .material-icons { font-size: 20px; transition: transform 0.2s ease; }
.je-tie-gopen[aria-expanded="true"] .material-icons { transform: rotate(180deg); }
.je-tie-detail { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 16px; padding: 10px 0 2px; border-top: 1px solid rgba(255,255,255,0.08); }
.je-tie-detail[hidden] { display: none; }
.je-tie-detail .je-tie-where { flex: 1 1 280px; }
.je-tie-group[data-on="0"] .je-tie-where, .je-tie-group[data-on="0"] .je-tie-cap { opacity: 0.4; }
.je-tie-gname { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.je-tie-gname small { padding-left: 26px; font-size: 12px; color: rgba(255,255,255,0.62); font-weight: 400; }
.je-tie-switch { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; font-size: 14px; font-weight: 600; min-height: 36px; }
.je-tie-switch input { width: 18px; height: 18px; margin: 0; flex: 0 0 auto; accent-color: #00a4dc; cursor: pointer; }
.je-tie-where .je-tie-pill { min-height: 30px; padding: 2px 8px; font-size: 12px; }
/* Corners positions by name in a 3 × 3 grid, as on the hub and the admin page. */
.je-tie-anchors { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; max-width: 420px; }
.je-tie-anchor { position: relative; display: flex; align-items: center; justify-content: center; min-height: 36px; padding: 2px 6px; box-sizing: border-box; border-radius: 8px; border: 1px solid rgba(255,255,255,0.46); background: transparent; cursor: pointer; font-size: 13px; line-height: 1.2; text-align: center; }
.je-tie-anchor:hover { background: rgba(255,255,255,0.06); }
.je-tie-anchor:has(input:checked) { border-color: #0077a3; background: #0077a3; color: #fff; font-weight: 600; }
.je-tie-group[data-on="0"] :is(.je-tie-anchor, .je-tie-pill) { cursor: default; }
.je-tie-anchor:has(input:focus-visible) { outline: 2px solid #fff; outline-offset: 1px; }
@supports not selector(:has(*)) {
    .je-tie-anchor.je-tie-checked { border-color: #0077a3; background: #0077a3; color: #fff; font-weight: 600; }
    .je-tie-anchor:focus-within { outline: 2px solid #fff; outline-offset: 1px; }
}
.je-tie-cap { display: inline-flex; align-items: center; justify-content: flex-end; gap: 6px; font-size: 13px; white-space: nowrap; }
.je-tie-cap button, .je-tie-foot button, .je-tie-toast button { font: inherit; color: #fff; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.46); border-radius: 6px; min-height: 32px; cursor: pointer; font-weight: 600; }
.je-tie-cap button { width: 36px; min-height: 36px; padding: 0; }
.je-tie-cap button:disabled { opacity: 0.35; cursor: default; }
.je-tie-cap output { min-width: 26px; text-align: center; font-weight: 600; }
/* Size and spacing: one row each, label left and the whole choice readable on the right. */
.je-tie-row3 { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
.je-tie-row3 label { display: grid; grid-template-columns: minmax(100px, 1fr) minmax(220px, 1.6fr); align-items: center; gap: 12px; font-size: 14px; font-weight: 600; min-width: 0; }
.je-tie select { font: inherit; font-size: 13px; color: #fff; background: #12141a; border: 1px solid #80868f; border-radius: 6px; padding: 6px; min-height: 36px; min-width: 0; }
.je-tie select option { background: #222; color: #fff; }
/* Where Save keeps the look: first in the form, so the choice comes before the edits. */
.je-tie-keeps { display: flex; flex-direction: column; gap: 8px; }
.je-tie-keep { border-color: rgba(0,164,220,0.45); }
.je-tie-keep[data-everyone] { border-color: rgba(255,183,77,0.5); }
.je-tie-keep .je-tie-hint { padding-left: 26px; }
.je-tie-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; padding: 10px 16px 14px; border-top: 1px solid rgba(255,255,255,0.08); }
.je-tie-foot .je-tie-status { flex: 1 1 200px; margin: 0; font-size: 13px; color: #ffd699; }
.je-tie-foot .je-tie-status:empty { display: none; }
.je-tie-foot button { padding: 0 16px; min-height: 40px; }
.je-tie-foot .je-tie-save { background: #0077a3; border-color: #0077a3; }
.je-tie button:focus-visible, .je-tie select:focus-visible, .je-tie-switch input:focus-visible, .je-tie-toast button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.je-tie-toast { position: fixed; left: 50%; bottom: 24px; z-index: 100001; transform: translateX(-50%); display: flex; align-items: center; gap: 12px; max-width: calc(100vw - 32px); box-sizing: border-box; padding: 10px 12px 10px 16px; border-radius: 8px; background: #2b2f38; color: #fff; box-shadow: 0 6px 24px rgba(0,0,0,0.5); font-size: 14px; }
.je-tie-toast button { padding: 0 12px; color: #7fd3ff; }
/* Desktop: title and actions stay in view; the form scrolls between them. */
@media (min-width: 641px) {
    .je-tie { display: flex; flex-direction: column; max-height: calc(100vh - 48px); max-height: calc(100dvh - 48px); overflow: hidden; }
    .je-tie-head, .je-tie-foot { flex-shrink: 0; }
    .je-tie-body { min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
    .je-tie-foot { min-height: 64px; box-sizing: border-box; padding: 12px 16px; }
    .je-tie-foot button { min-height: 44px; }
}
@media (max-width: 640px) {
    .je-tie-backdrop { padding: 0; }
    .je-tie-row3 label { grid-template-columns: minmax(0, 1fr); gap: 6px; }
    .je-tie-close { width: 44px; height: 44px; }
    .je-tie { border-radius: 0; min-height: 100%; border: 0; }
    .je-tie-body { grid-template-columns: minmax(0, 1fr); padding: 10px 12px; }
    .je-tie-side { position: static; display: grid; grid-template-columns: 120px minmax(0, 1fr); gap: 4px 12px; align-items: start; }
    .je-tie-card[data-je-shape="landscape"] { grid-column: 1 / -1; max-width: 260px; }
    .je-tie-tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .je-tie-anchors { max-width: none; }
    .je-tie-cap button, .je-tie-pill, .je-tie-anchor { min-height: 44px; }
    .je-tie-cap button { width: 44px; }
    .je-tie-group { grid-template-columns: minmax(0, 1fr) auto; }
    .je-tie-gsum { grid-column: 1; grid-row: 2; padding-left: 26px; }
    .je-tie-gopen { grid-column: 2; grid-row: 1 / span 2; min-height: 44px; }
    .je-tie-row3 { grid-template-columns: minmax(0, 1fr); }
    .je-tie-foot { position: sticky; bottom: 0; background: #1d2026; }
    .je-tie-head { position: sticky; top: 0; z-index: 3; background: #1d2026; }
    /* Keyboard scrolling keeps focus clear of the sticky title and footer. */
    .je-tie-backdrop { scroll-padding: 76px 0 84px; }
    .je-tie-hint, .je-tie-gsum { font-size: 14px; line-height: 1.45; }
    .je-tie-jump:not([hidden]) { display: inline-flex; align-items: center; gap: 8px; flex: 0 0 auto; min-height: 44px; padding: 0 12px 0 6px; border: 1px solid rgba(255,255,255,0.22); border-radius: 8px; background: transparent; color: #fff; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
    .je-tie-jump-thumb { width: 22px; height: 33px; border-radius: 3px; background: #2b303a center / cover no-repeat; }
    .je-tie-foot button, .je-tie-gopen, .je-tie select, .je-tie-view .je-tie-pill { min-height: 44px; }
}
/* The window while its item is being read: as tall as it will be, so that it does not jump. */
.je-tie-waiting { min-height: 60vh; }
`;

  // client/src/features/media-tags/editor/tag-item-editor.ts
  function must(value) {
    if (!value) throw new Error("Item editor markup is incomplete");
    return value;
  }
  function createItemEditor(JE) {
    const logPrefix = "🪼 Jellyfin Enhanced [TagLook]:";
    const LAYOUTS = ["corners", "bands", "caption", "summary", "minimal"];
    const SCALES = ["smaller", "default", "larger", "largest"];
    const GAPS = ["tight", "default", "roomy"];
    const EDGES = ["default", "tight", "flush"];
    let current = null;
    let sequence = 0;
    let opening = false;
    const esc = (value) => JE.escapeHtml(String(value ?? ""));
    const tx = (key, params) => esc(JE.t(key, params));
    const layoutApi = () => JE.core?.tagLayout || null;
    const lookApi = () => JE.core?.tagLook || null;
    const vocabularyKey = (section, id) => layoutApi()?.VOCABULARY_KEYS[section][id] ?? "";
    const save = createLookSaver(JE, esc);
    function lookOf(draft, scope) {
      return {
        layout: draft.layout,
        density: draft.density,
        slots: { ...draft.slots[draft.layout] },
        caps: Object.keys(draft.caps).length ? { ...draft.caps } : null,
        tagScale: draft.tagScale,
        tagGap: draft.tagGap,
        edge: draft.edge,
        scope
      };
    }
    function sourceText(source, inherited) {
      switch (source.source) {
        case "lock":
          return JE.t(inherited ? "tag_item_editor_source_lock_series" : "tag_item_editor_source_lock");
        case "override":
          return JE.t(inherited ? "tag_item_editor_source_override_series" : "tag_item_editor_source_override");
        case "rule":
          return JE.t("panel_media_tags_preview_source_rule", { n: source.index + 1 });
        case "shape":
          return JE.t("tag_item_editor_source_shape");
        default:
          return JE.t("tag_item_editor_source_default");
      }
    }
    function isOf(L, host, id) {
      const named = L.cardIdentity(host);
      return named ? named === id : !!host.closest(".cardScalable")?.querySelector(".cardImageContainer")?.style.backgroundImage.includes(`/${id}/`);
    }
    function shownTags(L, id, card, anywhere) {
      const all = [...document.querySelectorAll(".je-tag-host")], shown = all.filter((el) => !el.closest(".hide"));
      for (const host of [...shown.filter((el) => card?.contains(el)), ...shown, ...anywhere ? all : []]) {
        if (host.parentElement?.closest("[data-je-shape]") || !isOf(L, host, id)) continue;
        const groups = L.describe(host).map(({ group }) => group);
        if (groups.length) return { host, groups };
      }
      return null;
    }
    function drawTags(target, id, card, data) {
      const L = layoutApi();
      if (!L) return { drawn: false, missing: false };
      const pipeline = JE.tagPipeline, entry = pipeline?.peekServerEntry?.(id) || null;
      L.ensureHost(target);
      const shown = shownTags(L, id, card, !entry);
      if (entry) L.setCardContext(target, entry, id);
      else if (shown) {
        for (const group of shown.groups) {
          const copy = L.getGroup(shown.host, group)?.cloneNode(true);
          if (copy instanceof HTMLElement) L.commitGroup(target, group, copy);
        }
        return { drawn: true, missing: false };
      }
      const place = (name) => {
        const at = shown?.groups.findIndex((group) => group === L.normalizeGroup(name)) ?? -1;
        return at < 0 ? L.GROUPS.length : at;
      };
      let missing = false;
      for (const name of (pipeline?.rendererNames?.() ?? []).sort((a, b) => place(a) - place(b))) {
        const renderer = pipeline?.getRenderer?.(name);
        if (!renderer || !renderer.isEnabled?.()) continue;
        try {
          if (entry) renderer.renderFromServerCache?.(target, entry, id);
          else if (data?.extras) renderer.render(target, data.facts, { ...data.extras, renderTarget: target });
          else if (!renderer.renderFromCache?.(target, id)) missing = true;
        } catch (err) {
          console.warn(`${logPrefix} the item editor's sample could not draw ${name}:`, err);
        }
      }
      return { drawn: [...L.GROUPS].some((group) => L.hasGroup(target, group)), missing };
    }
    async function fetchItem(id) {
      try {
        const item = await export0().getItem(export0().getCurrentUserId(), id);
        return export52(item) ? item : null;
      } catch (err) {
        console.warn(`${logPrefix} could not read item ${id}:`, err);
        return null;
      }
    }
    async function isAdministrator() {
      try {
        const user = await export0().getCurrentUser();
        return export11(export11(user).Policy).IsAdministrator === true;
      } catch {
        return false;
      }
    }
    async function itemData(id, whole = false) {
      try {
        const pipeline = JE.tagPipeline, facts = await pipeline?.itemLookFacts?.(id, whole);
        return pipeline && facts ? { facts, extras: facts.Id ? await pipeline.itemExtras(facts) : null } : null;
      } catch {
        return null;
      }
    }
    function cardName(card) {
      return export14(card?.querySelector(".cardImageContainer[aria-label], .cardContent[aria-label]")?.getAttribute("aria-label")) ?? export14(card?.querySelector(".cardText")?.textContent?.trim());
    }
    function isWatched(item) {
      const user = export11(item.UserData);
      return !user.UnplayedItemCount && (user.Played === true || Number(user.PlayedPercentage) >= 100);
    }
    function hasTags(L, el) {
      return [...el.closest("[data-id], [data-itemid]")?.querySelectorAll(".je-tag-host") ?? []].some((host) => [...L.GROUPS].some((group) => L.hasGroup(host, group)));
    }
    function itemOnPage(id, name, card, entry) {
      const type = export14(entry?.Type) ?? export14(card?.dataset.type), series = export14(entry?.SeriesId);
      return type && name && (series || type !== "Season" && type !== "Episode") ? { Id: id, Type: type, Name: name, SeriesId: series } : null;
    }
    async function open(itemId, options = {}) {
      const L = layoutApi();
      const look = lookApi();
      const id = look?.normalizeId(String(itemId || ""));
      if (!L || !look || !id) return false;
      const serverMode = options.mode === "server";
      const active = document.activeElement;
      const opener = options.opener || (active instanceof HTMLElement ? active : null);
      const isCurrent = look.captureSession();
      const itemCard = opener?.closest?.(".card") || document.querySelector(`.card[data-id="${id}"]`);
      const serverEntry = JE.tagPipeline?.peekServerEntry?.(id) || null;
      const shownName = options.name ?? cardName(itemCard);
      const known = options.item ?? itemOnPage(id, shownName, itemCard, serverEntry);
      const refuse = (key, failed = false) => {
        JE.toast?.(JE.t(key), void 0, { failed });
        return false;
      };
      if (known && !isMediaType(known.Type)) return refuse("tag_item_editor_unsupported");
      const titleOf = (name2) => JE.t(serverMode ? "tag_item_editor_title_server" : "tag_item_editor_title", { name: name2 });
      const shapeFor = (kind) => itemCard ? L.shapeOf(itemCard) : kind === "Episode" ? "landscape" : "portrait";
      const cardImage = itemCard?.querySelector(".cardImageContainer")?.style.backgroundImage ?? "";
      current?.close();
      JE.core.ui?.injectCss?.("je-tag-item-editor", tag_item_editor_default);
      const uid = `jeTie${++sequence}`;
      const shell = openEditorDialog({
        uid,
        title: titleOf(export14(known?.Name) ?? shownName ?? "…"),
        words: {
          close: JE.t("awards_close"),
          cancel: JE.t("jellyseerr_modal_cancel"),
          preview: JE.t("common_preview"),
          toPreview: JE.t("tag_item_editor_show_preview"),
          loading: JE.t("hidden_content_admin_loading"),
          save: JE.t(serverMode ? "tag_item_editor_save_server" : "tag_item_editor_done")
        },
        badge: serverMode ? JE.t("common_admin") : null,
        shape: shapeFor(known?.Type),
        image: cardImage,
        host: options.host?.isConnected ? options.host : document.body,
        // Opened from the admin page on a light dashboard: the dialog follows it (admin-tags.css).
        light: !!opener?.closest?.(".je-ta-light"),
        ui: JE.core.ui,
        returnFocus: () => {
          const key = opener?.dataset?.jeFocusKey;
          return options.returnFocus?.() || (opener?.isConnected ? opener : key ? Array.from(document.querySelectorAll("[data-je-focus-key]")).find((el) => el.dataset.jeFocusKey === key) : null);
        }
      });
      current = shell;
      opening = true;
      shell.onClose(() => {
        if (current === shell) {
          current = null;
          opening = false;
        }
      });
      const reading = options.item ? Promise.resolve(options.item) : fetchItem(id);
      const held = serverEntry && opener && L.cardIdentity(opener) === id && hasTags(L, opener) ? { facts: serverEntry, extras: null } : null;
      let item, admin, data;
      try {
        [item, admin, data] = await Promise.all([known ?? reading, serverMode || isAdministrator(), held ?? itemData(id), export4(JE)]);
      } catch (err) {
        shell.close();
        throw err;
      }
      if (shell.isClosed()) return false;
      if (!isCurrent()) {
        shell.close();
        return false;
      }
      if (!item || !isMediaType(item.Type)) {
        shell.close();
        return item ? refuse("tag_item_editor_unsupported") : refuse("panel_media_tags_load_failed", true);
      }
      opening = false;
      const type = String(item.Type), facts = data?.facts ?? null;
      const watched = item.UserData && !opener?.closest?.(".card") ? isWatched(item) : !!itemCard?.querySelector(".playedIndicator");
      let name = String(item.Name || "");
      const seriesId = type === "Season" || type === "Episode" ? look.normalizeId(String(item.SeriesId || "")) : null;
      const hasSeries = type === "Series" || !!seriesId;
      const seriesTarget = type === "Series" ? id : seriesId;
      const read = look.read();
      const own = read.locks.get(id) || null;
      const seriesLock = seriesId ? read.locks.get(seriesId) || null : null;
      const ownOverride = read.overrides.get(id) || null;
      const seriesOverride = seriesId ? read.overrides.get(seriesId) || null : null;
      const shape = shapeFor(type);
      const context = { ...facts || {}, Id: id, Type: type, SeriesId: seriesId || facts?.SeriesId, itemId: id, cardType: type, shape };
      const before = L.lookSource(context);
      const base = L.normalizeSettings();
      const conf = L.resolveLayout(context);
      const usable = (lock) => lock && (lock !== seriesLock || lock.scope !== "item");
      const baseCap = (group) => export10(base.caps, group) ?? 0;
      const startLock = serverMode ? options.look ? look.normalizeLock(options.look) : null : own || (usable(seriesLock) ? seriesLock : null) || ownOverride || (seriesOverride && seriesOverride.scope !== "item" ? seriesOverride : null);
      let effective = conf;
      if (serverMode && startLock) {
        const sample = document.createElement("div");
        sample.dataset.jeShape = shape;
        L.setPreviewLook(sample, startLock);
        effective = L.resolveLayout(sample);
        L.setPreviewLook(sample, null);
      }
      const startLayout = effective.layout;
      const said = startLock && export39(startLock, shape === "landscape" || shape === "list" ? startLock.shapes?.[shape] : null);
      const setHere = (key) => said?.[key] || (effective[key] === base[key] ? null : effective[key]);
      const singleChip = (name2) => {
        const group = L.normalizeGroup(name2);
        return !!group && L.singleChipGroup(group);
      };
      const draft = {
        layout: startLayout,
        density: effective.density,
        slots: {},
        caps: {
          ...Object.fromEntries(Object.entries(effective.caps).filter(([group, cap]) => cap !== baseCap(group))),
          // (A saved single-chip cap too, which is drawn as one.)
          ...said?.caps
        },
        tagScale: setHere("tagScale"),
        tagGap: setHere("tagGap"),
        edge: setHere("edge")
      };
      for (const layout of LAYOUTS) draft.slots[layout] = { ...base.profiles[layout] };
      draft.slots[startLayout] = { ...effective.slots };
      let scope = (type === "Series" ? startLock?.scope !== "item" : !!startLock && startLock === seriesLock) ? "series" : "item";
      const keptAt = (target2) => target2 ? read.locks.get(target2) || null : null;
      const whole = (look2) => JSON.stringify({ ...look2, slots: { ...base.profiles[look2.layout], ...look2.slots }, lockedAt: 0 });
      const sameLook = (a, b) => whole(a) === whole(b);
      const overrideAt = (target2) => {
        const look2 = admin && target2 ? read.overrides.get(target2) : null;
        return look2 && startLock && sameLook(look2, startLock) ? look2 : null;
      };
      const targetOf = () => scope === "series" && seriesTarget ? seriesTarget : id;
      const scopeField = () => type === "Series" && scope === "item" ? "item" : null;
      const startScope = scope, startTarget = targetOf(), wasKept = !!keptAt(startTarget), wasEveryone = !!overrideAt(startTarget);
      const pressed = {};
      const keep = () => pressed.keep ?? (wasKept || !!keptAt(targetOf()));
      const everyone = () => pressed.everyone ?? wasEveryone;
      const { backdrop, dialog } = shell;
      const typeName = JE.t(vocabularyKey("type", type.toLowerCase()));
      shell.body.innerHTML = `
                <div class="je-tie-side">
                    <div class="je-tie-card" data-je-shape="${esc(shape)}" data-id="${esc(id)}" data-type="${esc(type)}"${watched ? " data-je-watched" : ""} tabindex="0" aria-label="${tx("panel_media_tags_preview")}: ${esc(name || typeName)}"><div class="cardBox"><div class="je-tie-scalable cardScalable"></div><div class="cardText je-tie-card-title">${esc(name)}</div></div></div>
                    <div><div class="je-tie-view je-tie-pills" role="group" aria-label="${tx("panel_media_tags_preview_view")}">
                        <button type="button" class="je-tie-pill" data-view="rest" aria-pressed="true">${tx("panel_settings_ui_tag_editor_preview_resting")}</button>
                        <button type="button" class="je-tie-pill" data-view="hover" aria-pressed="false">${tx("panel_settings_ui_tag_editor_preview_hover")}</button></div>
                        <p class="je-tie-note" data-tie-hover-note hidden>${tx("panel_media_tags_preview_hover_hidden")}</p>
                        <p class="je-tie-source" data-tie-source></p><p class="je-tie-note" data-tie-note hidden></p></div>
                </div>
                <div class="je-tie-main">
                    ${serverMode ? `<p class="je-tie-box je-tie-keep je-tie-hint" data-everyone>${tx("tag_item_editor_server_hint")}</p>` : `<div class="je-tie-keeps"><div class="je-tie-box je-tie-keep">
                        <label class="je-tie-switch"><input type="checkbox" data-tie-keep aria-describedby="${uid}KeepHint">${tx("tag_item_editor_keep")}</label>
                        <p class="je-tie-hint" id="${uid}KeepHint">${tx("tag_item_editor_keep_hint")}</p></div>
                    ${admin ? `<div class="je-tie-box je-tie-keep" data-everyone>
                        <label class="je-tie-switch"><input type="checkbox" data-tie-everyone aria-describedby="${uid}EveryoneHint">${tx("tag_item_editor_everyone")}<span class="je-tie-chip">${tx("common_admin")}</span></label>
                        <p class="je-tie-hint" id="${uid}EveryoneHint">${tx("tag_item_editor_everyone_hint")}</p></div>` : ""}</div>`}
                    ${hasSeries ? `<fieldset class="je-tie-box"><legend>${tx("tag_item_editor_scope")}</legend><div class="je-tie-scope" role="radiogroup">
                        <label class="je-tie-pill"><input type="radio" name="${uid}Scope" value="item">${tx(type === "Series" ? "tag_item_editor_scope_series_only" : "tag_item_editor_scope_item", { type: typeName })}</label>
                        <label class="je-tie-pill"><input type="radio" name="${uid}Scope" value="series">${tx("tag_item_editor_scope_series")}</label></div></fieldset>` : ""}
                    <fieldset class="je-tie-box" aria-describedby="${uid}LayoutDesc"><legend>${tx("common_layout")}</legend><div class="je-tie-tiles">
                        ${LAYOUTS.map((l) => `<label class="je-tie-tile"><input type="radio" name="${uid}Layout" value="${l}"><span class="je-tie-art" data-layout="${l}" aria-hidden="true"><i></i><i></i><i></i><i></i></span>${tx(vocabularyKey("layout", l))}</label>`).join("")}</div><p class="je-tie-hint je-tie-under" id="${uid}LayoutDesc" aria-live="polite"></p></fieldset>
                    <fieldset class="je-tie-box" aria-describedby="${uid}DensityDesc"><legend>${tx("panel_settings_ui_tag_density")}</legend><div class="je-tie-pills">
                        ${["full", "compact"].map((d) => `<label class="je-tie-pill"><input type="radio" name="${uid}Density" value="${d}">${tx(`panel_settings_ui_tag_density_${d}`)}</label>`).join("")}</div><p class="je-tie-hint je-tie-under" id="${uid}DensityDesc">${tx("panel_settings_ui_tag_density_desc")}</p></fieldset>
                    <section class="je-tie-box" aria-labelledby="${uid}Groups" aria-describedby="${uid}GroupsHint"><h4 class="je-tie-h" id="${uid}Groups">${tx("tag_item_editor_groups_title")}</h4><p class="je-tie-hint je-tie-groups-hint" id="${uid}GroupsHint">${tx(serverMode ? "tag_item_editor_groups_hint_server" : "tag_item_editor_groups_hint")}</p><div data-tie-groups></div></section>
                    <fieldset class="je-tie-box"><legend>${tx("tag_item_editor_spacing")}</legend><div class="je-tie-row3">
                        <label>${tx("tag_scale_label")}<select data-tie-select="tagScale"></select></label>
                        <label>${tx("tag_gap_label")}<select data-tie-select="tagGap"></select></label>
                        <label>${tx("panel_settings_ui_tag_edge")}<select data-tie-select="edge"></select></label></div></fieldset>
                </div>`;
      const target = must(dialog.querySelector(".je-tie-scalable"));
      const groupsList = must(dialog.querySelector("[data-tie-groups]"));
      const sourceEl = must(dialog.querySelector("[data-tie-source]"));
      const noteEl = must(dialog.querySelector("[data-tie-note]"));
      const statusEl = must(dialog.querySelector("[data-tie-status]"));
      const saveButton = must(dialog.querySelector("[data-tie-save]"));
      const keepBox = dialog.querySelector("[data-tie-keep]");
      const everyoneBox = dialog.querySelector("[data-tie-everyone]");
      const previewSide = must(dialog.querySelector(".je-tie-side"));
      const hoverNote = must(dialog.querySelector("[data-tie-hover-note]"));
      const interaction = export3(JE)?.bindTagPreviewInteraction?.([dialog.querySelector(".je-tie-card")], dialog.querySelector(".je-tie-view"), {
        change: (active2) => {
          const hidden = !!JE.currentSettings?.tagsHideOnHover;
          previewSide.dataset.jeHideOnHover = String(hidden);
          hoverNote.hidden = !(active2 && hidden);
        },
        hides: () => !!JE.currentSettings?.tagsHideOnHover
      });
      const jump = must(dialog.querySelector("[data-tie-jump]"));
      const showPoster = (read2) => {
        const tag = export11(read2?.ImageTags).Primary;
        const poster = tag ? `url("${export0().getScaledImageUrl(id, { type: "Primary", maxHeight: 480, tag: String(tag) })}")` : "";
        const image = [poster, cardImage].filter(Boolean).join(", ");
        target.style.backgroundImage = image;
        must(jump.querySelector(".je-tie-jump-thumb")).style.backgroundImage = image;
      };
      showPoster(item);
      if (item !== options.item) void reading.then((read2) => {
        if (shell.isClosed() || !read2) return;
        showPoster(read2);
        name = export14(read2.Name) ?? name;
        shell.setTitle(titleOf(name || typeName));
        must(dialog.querySelector(".je-tie-card-title")).textContent = name;
        must(dialog.querySelector(".je-tie-card")).setAttribute("aria-label", `${JE.t("panel_media_tags_preview")}: ${name || typeName}`);
      });
      jump.addEventListener("click", () => {
        dialog.querySelector(".je-tie-side")?.scrollIntoView?.({ block: "start" });
        dialog.querySelector(".je-tie-card")?.focus({ preventScroll: true });
      });
      const sideWatch = typeof IntersectionObserver === "function" ? new IntersectionObserver(([entry]) => {
        jump.hidden = !!entry?.isIntersecting;
      }, { root: backdrop, threshold: 0 }) : null;
      const side = dialog.querySelector(".je-tie-side");
      if (sideWatch && side) sideWatch.observe(side);
      const showTags = (from) => {
        const { drawn, missing } = drawTags(target, id, opener?.closest?.(".card") ?? null, from), more = missing && !!from;
        noteEl.hidden = drawn || more;
        noteEl.textContent = noteEl.hidden ? "" : JE.t("tag_item_editor_no_tags");
        dialog.querySelectorAll(".je-tie-view button").forEach((b) => {
          b.disabled = !drawn;
        });
        return more;
      };
      if (showTags(data)) void itemData(id, true).then((rest) => {
        if (shell.isClosed()) return;
        if (rest) L.clearCard(target);
        showTags(rest);
      });
      let presentTimer = null;
      let edited = false;
      const dirty = () => edited || scope !== startScope;
      const present = () => {
        L.setPreviewLook(target, { ...lookOf(draft, scopeField()), locked: keep() });
        const inherited = before.source === "lock" && !own || before.source === "override" && !ownOverride;
        const unknown = !facts && (read.rules.length > 0 || !!seriesId);
        if (serverMode) sourceEl.replaceChildren(document.createTextNode(`${JE.t("tag_item_editor_editing")} `), Object.assign(document.createElement("strong"), { textContent: JE.t("tag_item_editor_editing_server") }));
        else sourceEl.replaceChildren(document.createTextNode(`${JE.t("tag_item_editor_now")} `), Object.assign(document.createElement("strong"), { textContent: unknown ? JE.t("tag_item_editor_source_unknown") : sourceText(before, !!inherited) }));
        if (dirty()) sourceEl.append(document.createElement("br"), document.createTextNode(JE.t("tag_item_editor_draft")));
        showStatus();
      };
      const showStatus = () => {
        const key = saveLabelKey();
        statusEl.textContent = !serverMode && !keep() && plan().mine === "keep" ? JE.t("tag_item_editor_lock_save_hint") : "";
        saveButton.textContent = JE.t(key);
      };
      const plan = () => {
        const target2 = targetOf(), change = dirty();
        const forAll = everyone() ? change || !wasEveryone ? "keep" : null : wasEveryone && target2 === startTarget ? "remove" : null;
        if (keep()) return { mine: change || !wasKept ? "keep" : null, everyone: forAll };
        if (keptAt(target2) || target2 !== id && own) return { mine: change && forAll === "remove" ? "keep" : "remove", everyone: forAll };
        return { mine: change && !everyone() ? "keep" : null, everyone: forAll };
      };
      const saveLabelKey = () => {
        if (serverMode) return dirty() ? "tag_item_editor_save_server" : "tag_item_editor_done";
        const { mine, everyone: forAll } = plan();
        if (forAll === "remove") return mine === "keep" ? "tag_item_editor_save_mine_only" : "tag_item_editor_remove_everyone";
        if (mine === "keep") return !keep() ? "tag_item_editor_lock_save" : forAll === "keep" ? "tag_item_editor_save_both" : "tag_item_editor_save_mine";
        if (forAll === "keep") return "tag_item_editor_save_everyone";
        return mine ? "elsewhere_settings_save" : "tag_item_editor_done";
      };
      const schedule = () => {
        if (presentTimer) return;
        presentTimer = setTimeout(() => {
          presentTimer = null;
          if (backdrop.isConnected) present();
        }, 0);
      };
      const markChecked = () => {
        if (typeof CSS !== "undefined" && CSS.supports("selector(:has(*))")) return;
        dialog.querySelectorAll("label.je-tie-pill, label.je-tie-tile, label.je-tie-anchor").forEach((label) => label.classList.toggle("je-tie-checked", !!label.querySelector("input:checked")));
      };
      const draftChanged = (look2 = true) => {
        edited = edited || look2;
        markChecked();
        schedule();
      };
      const drawGroups = editorGroups(JE, { esc, vocabularyKey }, {
        list: groupsList,
        dialog,
        uid,
        draft,
        serverMode,
        order: base.order || L.DEFAULT_ORDER,
        baseCap,
        singleChip,
        changed: draftChanged
      });
      const describeLayout = () => {
        const desc = dialog.querySelector(`#${uid}LayoutDesc`);
        if (desc) desc.textContent = JE.t(`panel_settings_ui_tag_layout_${draft.layout}`);
      };
      const sync = () => {
        describeLayout();
        dialog.querySelectorAll(`input[name="${uid}Layout"]`).forEach((r) => {
          r.checked = r.value === draft.layout;
        });
        dialog.querySelectorAll(`input[name="${uid}Density"]`).forEach((r) => {
          r.checked = r.value === draft.density;
        });
        dialog.querySelectorAll(`input[name="${uid}Scope"]`).forEach((r) => {
          r.checked = r.value === scope;
        });
        if (keepBox) keepBox.checked = keep();
        if (everyoneBox) everyoneBox.checked = everyone();
        drawGroups();
        markChecked();
      };
      const selectOptions = {
        tagScale: { values: SCALES, label: (v) => L.sizeLabel("scale", v), base: base.tagScale },
        tagGap: { values: GAPS, label: (v) => JE.t(vocabularyKey("gap", v)), base: base.tagGap },
        edge: { values: EDGES, label: (v) => JE.t(vocabularyKey("edge", v)), base: base.edge }
      };
      for (const key of ["tagScale", "tagGap", "edge"]) {
        const spec = selectOptions[key];
        const select = must(dialog.querySelector(`[data-tie-select="${key}"]`));
        select.innerHTML = `<option value="">${serverMode ? tx("tag_item_editor_same_as_user") : tx("tag_item_editor_same_as_default", { value: spec.label(spec.base) })}</option>` + spec.values.map((v) => `<option value="${v}">${esc(spec.label(v))}</option>`).join("");
        select.value = draft[key] || "";
        select.addEventListener("change", () => {
          draft[key] = select.value || null;
          draftChanged();
        });
      }
      dialog.addEventListener("change", (e) => {
        const input = e.target;
        if (!(input instanceof HTMLInputElement)) return;
        if (input.name === `${uid}Layout`) {
          draft.layout = export23(input.value);
          describeLayout();
          drawGroups();
        } else if (input.name === `${uid}Density`) {
          draft.density = input.value;
        } else if (input.name === `${uid}Scope`) {
          scope = input.value === "series" ? "series" : "item";
          sync();
        } else if (input.matches("[data-tie-keep]")) {
          pressed.keep = input.checked;
        } else if (input.matches("[data-tie-everyone]")) {
          pressed.everyone = input.checked;
        } else {
          return;
        }
        draftChanged(!input.matches('[data-tie-keep], [data-tie-everyone], [name$="Scope"]'));
      });
      shell.onClose(() => {
        if (presentTimer) clearTimeout(presentTimer);
        interaction?.dispose();
        sideWatch?.disconnect();
        L.setPreviewLook(target, null);
        L.clearCard(target);
      });
      saveButton.addEventListener("click", () => {
        if (!isCurrent()) return;
        const targetId = targetOf();
        const chosen = lookOf(draft, scopeField());
        if (serverMode && dirty()) options.onSave?.(chosen, targetId);
        shell.close();
        const { mine, everyone: forAll } = plan(), had = overrideAt(targetId);
        if (serverMode || !mine && !forAll) return;
        void save({
          name: name || typeName,
          target: targetId,
          look: chosen,
          mine,
          everyone: forAll,
          ownLock: targetId !== id && own ? id : null,
          ownOverride: targetId !== id && ownOverride ? id : null,
          before: had ? { ...had } : null,
          host: options.host
        });
      });
      saveButton.disabled = false;
      sync();
      present();
      shell.ready();
      return true;
    }
    function close() {
      current?.close();
    }
    JE.session?.onUserChange?.("tag-item-editor", () => {
      close();
      document.querySelectorAll(".je-tie-toast").forEach((el) => el.remove());
    });
    const api = {
      open,
      close,
      isOpen: () => !!current,
      /** @returns Whether it still waits for its item's data. */
      isOpening: () => opening,
      // Exposed for tests.
      stepCap
    };
    JE.tagItemEditor = api;
    return api;
  }

  // client/src/features/media-tags/editor/tag-item-editor-entry.ts
  createItemEditor(export5());
})();
})();
//# sourceMappingURL=tag-item-editor.js.map
