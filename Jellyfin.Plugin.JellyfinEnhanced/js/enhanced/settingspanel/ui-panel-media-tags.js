(() => {
"use strict";
(() => {
  // client/src/features/shared/panel-host.ts
  function panelHost() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new TypeError("Jellyfin Enhanced must load before the settings panel");
    return host.JellyfinEnhanced;
  }
  function optionalApiClient() {
    const host = window;
    return host.ApiClient;
  }
  function currentUserKey() {
    return optionalApiClient()?.getCurrentUserId?.() || "";
  }

  // client/src/features/media-tags/settings/ui-panel-tag-kinds.ts
  var FIELDS = ["opacity", "scale"];
  var FIELD_ATTR = "data-je-kind-field";
  var isField = (value) => value === "opacity" || value === "scale";
  var same = (a, b) => FIELDS.every((field2) => a[field2] === b[field2]);
  var KIND_LOOKS_CSS = `
    .je-kind-looks { container: je-kind-looks / inline-size; font-size: 0.9em; }
    .je-kind-looks-caption { margin: 0 0 6px; opacity: 0.8; }
    .je-kind-looks-row { display: grid; grid-template-columns: minmax(0, 1fr) 32px; gap: 6px 16px; align-items: center; padding: 8px 0; border-top: 1px solid rgba(128, 128, 128, 0.25); }
    .je-kind-looks-row[data-je-kind=""] { border-top: 0; font-weight: 600; }
    .je-kind-looks-value { grid-column: 1 / -1; display: grid; grid-template-columns: 4em minmax(0, 1fr) auto; gap: 8px; align-items: center; font-weight: normal; }
    .je-kind-looks-value input[type="range"] { width: 100%; min-width: 0; margin: 0; accent-color: var(--je-ta-accent, var(--je-mth-accent, var(--primary-accent-color, #00a4dc))); }
    .je-kind-looks-percent { display: flex; align-items: center; gap: 3px; }
    .je-kind-looks .je-kind-looks-percent input[type="number"] { width: 4.2em; min-height: 32px; padding: 2px 4px; box-sizing: border-box; font: inherit; color: inherit; background: rgba(128, 128, 128, 0.15); border: 1px solid rgba(128, 128, 128, 0.5); border-radius: 4px; }
    .je-kind-looks-reset { grid-row: 1; grid-column: 2; width: 32px; height: 32px; padding: 0; background: none; border: 0; color: inherit; cursor: pointer; opacity: 0.7; line-height: 1; }
    .je-kind-looks-reset:hover, .je-kind-looks-reset:focus-visible { opacity: 1; }
    .je-kind-looks-reset .material-icons { font-size: 18px; }
    .je-kind-looks-actions { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; padding-top: 8px; border-top: 1px solid rgba(128, 128, 128, 0.25); }
    .je-kind-looks-actions :is(button, select) { font: inherit; color: inherit; cursor: pointer; padding: 4px 10px; border-radius: 6px; border: 1px solid rgba(128, 128, 128, 0.5); background: rgba(128, 128, 128, 0.12); }
    .je-kind-looks .je-kind-looks-actions select { flex: 0 1 220px; width: 220px; min-width: 0; }
    .je-kind-looks-actions option { background: Canvas; color: CanvasText; }
    @container je-kind-looks (min-width: 640px) {
        .je-kind-looks-row { grid-template-columns: minmax(0, 0.7fr) minmax(0, 1fr) minmax(0, 1fr) 32px; padding: 4px 0; }
        .je-kind-looks-value { grid-column: auto; }
        .je-kind-looks-reset { grid-row: auto; grid-column: 4; }
    }
`;
  function valueHtml(L, text, field2, value, name, esc) {
    const { min, max, step } = L.KIND_LOOK_LIMITS[field2];
    const attrs = `min="${Number(min)}" max="${Number(max)}" step="${Number(step)}" value="${Math.round(value)}" ${FIELD_ATTR}="${field2}" aria-label="${esc(text.field(name, field2))}"`;
    return `<span class="je-kind-looks-value"><span aria-hidden="true">${esc(field2 === "opacity" ? text.opacity : text.size)}</span><input type="range" ${attrs}><span class="je-kind-looks-percent"><input type="number" inputmode="numeric" ${attrs}><span aria-hidden="true">%</span></span></span>`;
  }
  function commonest(values, fallback) {
    const count = (value) => values.filter((v) => v === value).length;
    return values.reduce((best, value) => count(value) > count(best) ? value : best, fallback);
  }
  function mountKindLooks(mount, L, text, esc, source) {
    const ids = L.TAG_KINDS.map((kind) => kind.id);
    const names = new Map(L.TAG_KINDS.map((kind) => [kind.id, text.name(kind)]));
    let listed = /* @__PURE__ */ new Set();
    let all = { opacity: L.KIND_LOOK_LIMITS.opacity.fallback, scale: L.KIND_LOOK_LIMITS.scale.fallback };
    let drawn = "";
    let busy = false;
    const valuesNow = () => JSON.stringify(ids.map(source.shown()).map((look) => FIELDS.map((field2) => look[field2])));
    function read() {
      const shown = source.shown();
      const looks = ids.map((id) => shown(id));
      all = {
        opacity: commonest(looks.map((look) => look.opacity), L.KIND_LOOK_LIMITS.opacity.fallback),
        scale: commonest(looks.map((look) => look.scale), L.KIND_LOOK_LIMITS.scale.fallback)
      };
      listed = new Set(ids.filter((id) => !same(shown(id), all)));
    }
    function rowHtml(id, look) {
      const name = names.get(id) ?? text.all;
      const reset = id ? `<button type="button" class="je-kind-looks-reset" data-je-kind-act="reset" aria-label="${esc(text.reset(name))}" title="${esc(text.reset(name))}"><span class="material-icons" aria-hidden="true">close</span></button>` : "";
      return `<div class="je-kind-looks-row" role="group" aria-label="${esc(name)}" data-je-kind="${esc(id)}"><span>${esc(name)}</span>${FIELDS.map((field2) => valueHtml(L, text, field2, look[field2], name, esc)).join("")}${reset}</div>`;
    }
    function draw() {
      const others = ids.filter((id) => !listed.has(id));
      const shown = source.shown();
      mount.innerHTML = `<div class="je-kind-looks" data-je-kind-looks><p class="je-kind-looks-caption">${esc(text.caption)}</p>
            ${rowHtml("", all)}${ids.filter((id) => listed.has(id)).map((id) => rowHtml(id, shown(id))).join("")}
            <div class="je-kind-looks-actions"><select id="jeKindLooksAdd" aria-label="${esc(text.add)}"${others.length ? "" : " disabled"}><option value="">${esc(text.add)}</option>${others.map((id) => `<option value="${esc(id)}">${esc(names.get(id) ?? id)}</option>`).join("")}</select>
            <button type="button" data-je-kind-act="reset-all">${esc(text.resetAll)}</button></div></div>`;
      drawn = valuesNow();
    }
    function fill() {
      const shown = source.shown();
      mount.querySelectorAll(`input[${FIELD_ATTR}]`).forEach((input) => {
        const field2 = input.getAttribute(FIELD_ATTR);
        const id = input.closest("[data-je-kind]")?.getAttribute("data-je-kind");
        if (isField(field2) && input !== document.activeElement) input.value = String((id ? shown(id) : all)[field2]);
      });
    }
    function update(change, final) {
      busy = true;
      try {
        source.update(change, final);
      } finally {
        busy = false;
      }
      drawn = valuesNow();
    }
    const edit = (e) => {
      const input = e.target;
      if (!(input instanceof HTMLInputElement)) return;
      const field2 = input.getAttribute(FIELD_ATTR);
      const id = input.closest("[data-je-kind]")?.getAttribute("data-je-kind");
      if (!isField(field2) || id === null || id === void 0 || !Number.isFinite(input.valueAsNumber)) return;
      const { min, max } = L.KIND_LOOK_LIMITS[field2];
      const value = Math.min(max, Math.max(min, Math.round(input.valueAsNumber)));
      const final = e.type === "change";
      if (final && String(value) !== input.value) input.value = String(value);
      input.closest(".je-kind-looks-value")?.querySelectorAll(`input[${FIELD_ATTR}]`).forEach((other) => {
        if (other !== input) other.value = String(value);
      });
      const changed = id ? [id] : ids.filter((kind) => !listed.has(kind));
      if (!id) all = { ...all, [field2]: value };
      update((own) => ({ ...own, ...Object.fromEntries(changed.map((kind) => [kind, { ...own[kind], [field2]: value }])) }), final);
      if (final) fill();
    };
    const add = (e) => {
      const select = e.target;
      if (!(select instanceof HTMLSelectElement) || !names.has(select.value)) return;
      const id = select.value;
      listed.add(id);
      draw();
      mount.querySelector(`[data-je-kind="${id}"] input`)?.focus();
    };
    const click = (e) => {
      const button = e.target instanceof Element ? e.target.closest("button[data-je-kind-act]") : null;
      if (!button) return;
      if (button.getAttribute("data-je-kind-act") === "reset-all") {
        update(() => ({}), true);
        read();
        draw();
        mount.querySelector('[data-je-kind-act="reset-all"]')?.focus();
        return;
      }
      const id = button.closest("[data-je-kind]")?.getAttribute("data-je-kind");
      if (!id) return;
      update((own) => {
        const rest = Object.fromEntries(Object.entries(own).filter(([kind]) => kind !== id));
        return same(source.inherited(id), all) ? rest : { ...rest, [id]: { ...all } };
      }, true);
      listed.delete(id);
      draw();
      mount.querySelector("#jeKindLooksAdd")?.focus();
    };
    mount.addEventListener("input", edit);
    mount.addEventListener("change", edit);
    mount.addEventListener("change", add);
    mount.addEventListener("click", click);
    read();
    draw();
    return {
      sync() {
        if (busy || valuesNow() === drawn) return;
        read();
        draw();
      },
      dispose() {
        mount.removeEventListener("input", edit);
        mount.removeEventListener("change", edit);
        mount.removeEventListener("change", add);
        mount.removeEventListener("click", click);
        mount.replaceChildren();
      }
    };
  }
  function hubLayout(JE) {
    const L = JE.core?.tagLayout;
    if (!L) throw new TypeError("core/tag-layout.js must load before the Media Tags hub");
    return L;
  }
  function hubText(JE) {
    const L = hubLayout(JE);
    const say = (key, params) => JE.t(key, params);
    const readable = (id) => id.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
    return {
      caption: say("tag_kind_looks_desc"),
      opacity: say("tag_kind_looks_opacity"),
      size: say("tag_kind_looks_size"),
      all: say("tag_kind_looks_all"),
      add: say("tag_kind_looks_add"),
      resetAll: say("tag_kind_looks_reset_all"),
      name(kind) {
        const key = kind.setting ? `panel_settings_ui_quality_tags_${kind.setting.replace(/^show|Tag$/g, "").replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase()}` : L.VOCABULARY_KEYS.group[kind.group === "ageRating" ? "age_rating" : kind.group];
        const name = key ? say(key) : "";
        return name && name !== key ? name : readable(kind.id);
      },
      field: (name, field2) => say(field2 === "opacity" ? "tag_kind_looks_opacity_for" : "tag_kind_looks_size_for", { kind: name }),
      reset: (name) => say("tag_kind_looks_reset", { kind: name })
    };
  }
  function bindKindLooksHub(hub, JE) {
    const L = hubLayout(JE);
    const place = hub.querySelector("[data-je-kind-looks-mount]");
    if (!place) return () => {
    };
    const esc = (s) => JE.escapeHtml(s);
    JE.core?.ui?.injectCss?.("je-kind-looks", KIND_LOOKS_CSS);
    place.innerHTML = `<section class="je-mth-card je-mth-kind-looks" aria-labelledby="jeMthKindLooksTitle">
        <h4 class="je-mth-card-title" id="jeMthKindLooksTitle">${esc(JE.t("tag_kind_looks_title"))}</h4><div></div></section>`;
    const mount = place.querySelector("div");
    if (!mount) return () => {
    };
    const usual = { opacity: L.KIND_LOOK_LIMITS.opacity.fallback, scale: L.KIND_LOOK_LIMITS.scale.fallback };
    const list = mountKindLooks(mount, L, hubText(JE), esc, {
      shown() {
        L.invalidateSettings();
        const looks = L.normalizeSettings().kindLooks;
        return (kind) => looks[kind] ?? usual;
      },
      // The administrator's.
      inherited: (kind) => L.normalizeSettings({ tagLayoutSettingsVersion: 1 }).kindLooks[kind] ?? usual,
      update(change, final) {
        L.promoteLegacySettings(JE.currentSettings);
        JE.currentSettings.tagKindLooks = L.kindLooksToWire(change(L.readKindLooks(JE.currentSettings.tagKindLooks)));
        JE.currentSettings.tagLayoutSettingsVersion = 1;
        L.invalidateSettings();
        void JE.reinitializeTagLayout?.();
        if (final) JE.saveUserSettings("settings.json", JE.currentSettings);
      }
    });
    document.addEventListener("je:tag-layout-changed", list.sync);
    return () => {
      document.removeEventListener("je:tag-layout-changed", list.sync);
      list.dispose();
    };
  }

  // client/src/features/media-tags/settings/host.ts
  function registry(JE) {
    JE.internals = JE.internals || {};
    return JE.internals.enhancedUi = JE.internals.enhancedUi || {};
  }

  // client/src/features/shared/dom.ts
  function targetElement(event) {
    return event.target instanceof Element ? event.target : null;
  }
  function closestTarget(event, selector) {
    const found = targetElement(event)?.closest(selector);
    return found instanceof HTMLElement ? found : null;
  }
  function queryElement(root, selector) {
    const found = root.querySelector(selector);
    return found instanceof HTMLElement ? found : null;
  }
  function queryElements(root, selector) {
    return Array.from(root.querySelectorAll(selector)).filter((node) => node instanceof HTMLElement);
  }
  function controlValue(target) {
    return target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement ? target.value : void 0;
  }
  function setDisabled(node, disabled) {
    if (node instanceof HTMLButtonElement || node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement || node instanceof HTMLFieldSetElement || node instanceof HTMLOptionElement) node.disabled = disabled;
  }
  function isDisabled(node) {
    return (node instanceof HTMLButtonElement || node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement || node instanceof HTMLFieldSetElement || node instanceof HTMLOptionElement) && node.disabled;
  }
  function focusElement(node, options) {
    if (node instanceof HTMLElement || node instanceof SVGElement) node.focus(options);
  }

  // client/src/features/media-tags/settings/hub-follow.ts
  var NAMES = ["data-language-key", "data-rating-source", "data-rating-minimum", "data-rating-color", "data-rating-move", "data-je-scope-follow"];
  var STEPS = ["je-cat-up", "je-cat-down"];
  var ROWS = "[data-cat-key], [data-source]";
  var OWN = ".je-language-priority, .je-mth-shapes";
  var rowOf = (row) => row ? row.getAttribute("data-cat-key") ?? row.getAttribute("data-source") ?? "" : "";
  function nameOf(control) {
    if (control instanceof HTMLInputElement && control.type === "radio") return `${control.name}=${control.value}`;
    if (control.id && !(control instanceof HTMLButtonElement)) return `#${control.id}`;
    const name = NAMES.find((attribute) => control.hasAttribute(attribute));
    const own = name ? `${name}=${control.getAttribute(name)}` : STEPS.find((step) => control.classList.contains(step));
    return own ? `${rowOf(control.closest(ROWS))} ${own}` : "";
  }
  var controlsOf = (root) => Array.from(root.querySelectorAll("input, select, button")).filter((control) => !control.closest(OWN));
  var valuesOf = (list) => Array.from(list.options, (option) => option.value).join();
  function order(hub, now) {
    const rows = new Map(queryElements(hub, ROWS).map((row) => [rowOf(row), row]));
    for (const next of now.querySelectorAll(ROWS)) {
      const row = rows.get(rowOf(next)), list = row?.parentElement;
      if (!row || !list) continue;
      const above = next.previousElementSibling?.matches(ROWS) ? rows.get(rowOf(next.previousElementSibling)) : void 0;
      const place = above ? above.nextElementSibling : list.querySelector(ROWS);
      if (row !== place) list.insertBefore(row, place);
    }
  }
  function takeOver(hub, html, audioLanguage) {
    const template = document.createElement("template");
    template.innerHTML = html;
    order(hub, template.content);
    const shown = new Map(controlsOf(hub).map((control) => [nameOf(control), control]));
    for (const next of controlsOf(template.content)) {
      const name = nameOf(next), control = name && shown.get(name);
      if (!control) continue;
      if (control instanceof HTMLInputElement && next instanceof HTMLInputElement) {
        if (next.type === "radio" || next.type === "checkbox") control.checked = next.checked;
      } else if (control instanceof HTMLSelectElement && next instanceof HTMLSelectElement) {
        const chosen = next.querySelector("option[selected]");
        if (chosen instanceof HTMLOptionElement) {
          if (valuesOf(control) !== valuesOf(next)) control.replaceChildren(...next.childNodes);
          control.value = chosen.value;
        } else if (control.id === "qualityTagsAudioLanguageSelect") {
          control.querySelector("[data-je-unlisted]")?.remove();
          if (!Array.from(control.options).some((option) => option.value === audioLanguage)) {
            const option = new Option(audioLanguage, audioLanguage);
            option.setAttribute("data-je-unlisted", "");
            control.add(option);
          }
          control.value = audioLanguage;
        }
      } else if (control instanceof HTMLButtonElement && next instanceof HTMLButtonElement) {
        setDisabled(control, next.disabled);
        control.style.removeProperty("cursor");
        control.style.removeProperty("opacity");
        const label = control.lastElementChild, text = next.lastElementChild?.textContent;
        if (label && label.textContent !== text) label.textContent = text ?? "";
      }
    }
    const policy = hub.querySelector("[data-language-priority-status]");
    if (policy) policy.textContent = template.content.querySelector("[data-language-priority-status]")?.textContent ?? "";
  }

  // client/src/features/media-tags/settings/hub-search.ts
  function controlLabel(el, labels) {
    const text = (node) => (node?.textContent || "").replace(/\s+/g, " ").trim();
    const ownLabel = el.getAttribute("aria-label");
    if (ownLabel) return ownLabel.trim();
    const named = el.querySelector?.("[data-je-label]");
    if (named) return text(named);
    const label = labels.get(el);
    if (label) return text(label.querySelector("[data-je-label]") || label);
    const by = el.getAttribute("aria-labelledby");
    if (by) return by.split(/\s+/).map((id) => text(document.getElementById(id))).join(" ").trim();
    return text(el);
  }
  function hubSearchIndex(hub, section, tabNameOf) {
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    const labels = new Map([...hub.querySelectorAll("label")].reverse().map((label) => [label.control, label]));
    for (const panel of queryElements(hub, '[role="tabpanel"]')) {
      const tabName = tabNameOf(`${panel.dataset.tab}`);
      const controls = queryElements(panel, 'input:not([type="hidden"]), select, button, a[href], [role="group"][aria-labelledby], [role="radiogroup"][aria-labelledby]');
      for (const el of controls) {
        if (el.closest("datalist, [data-je-cap-control][hidden]")) continue;
        const label = controlLabel(el, labels);
        if (!label) continue;
        const row = el.closest(".je-tge-row");
        const group = row ? (row.querySelector(".je-tge-name")?.textContent || "").trim() : "";
        const path = [section, tabName, group].filter(Boolean).join(" › ");
        const key = `${path}|${label}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ label, path, el });
      }
    }
    return out;
  }
  function hubSearchProvider(read, reveal) {
    let index = null;
    return {
      pane: "media-tags",
      begin() {
        index = read();
      },
      end() {
        index = null;
      },
      /** `query` is lower-case and trimmed. */
      search(query) {
        const words = query.split(/\s+/).filter(Boolean);
        if (!words.length) return [];
        const scored = [];
        for (const entry of index ?? read()) {
          const label = entry.label.toLowerCase();
          const hay = `${entry.path} ${entry.label}`.toLowerCase();
          if (!words.every((w) => hay.includes(w))) continue;
          const score = label.startsWith(query) ? 0 : label.includes(query) ? 1 : 2;
          scored.push({ score, entry });
        }
        scored.sort((a, b) => a.score - b.score);
        return scored.map(({ entry }) => ({ label: entry.label, path: entry.path, run: () => reveal(entry.el) }));
      }
    };
  }

  // client/src/features/media-tags/settings/no-has.ts
  var P = "#jellyfin-enhanced-panel .je-no-has ";
  var NO_HAS_CSS = `
    ${P}.je-mth-tile.je-checked { border: 2px solid var(--je-mth-accent); padding: 9px 3px 7px; background: rgba(0,164,220,0.16); background: color-mix(in srgb, var(--je-mth-accent) 16%, transparent); }
    ${P}.je-mth-pill.je-checked { background: var(--je-mth-sel); border-color: var(--je-mth-sel); color: #fff; font-weight: 600; }
    ${P}.je-mth-preset.je-checked { border: 2px solid var(--je-mth-accent); padding: 9px; }
    ${P}.je-mth-badge:not(.je-checked) .je-mth-badge-sample { opacity: 0.35; filter: grayscale(1); }
    ${P}.je-tge-row.je-open { border-color: rgba(255,255,255,0.2); background: rgba(255,255,255,0.03); }
    ${P}.je-tge-toggle-pill.je-checked { background: var(--je-tge-sel); border-color: var(--je-tge-sel); color: #fff; font-weight: 600; }
    ${P}.je-tge-cats .je-tge-toggle-pill.je-checked { flex: 1 1 auto; min-width: 0; justify-content: flex-start; gap: 10px; border: 0; border-radius: 6px; padding: 4px 8px; background: transparent; color: #fff; font-weight: 400; }
    ${P}.je-tge-cats .je-tge-toggle-pill:not(.je-checked) > span { color: rgba(255,255,255,0.68); }
    ${P}.je-mth-tile:focus-within, ${P}.je-mth-pill:focus-within, ${P}.je-mth-preset:focus-within { outline: 2px solid #fff; outline-offset: 2px; }
    ${P}.je-tge-toggle-pill:focus-within { outline: 2px solid #fff; outline-offset: 2px; }
    ${P}.je-tge-enable-hit:focus-within { outline: 2px solid #fff; outline-offset: -2px; }
    ${P}.je-tge-cats .je-tge-toggle-pill:focus-within { outline: none; }
`;
  var CHOICES = ".je-mth-tile, .je-mth-pill, .je-mth-preset, .je-mth-badge, .je-tge-toggle-pill";
  function markWithoutHas(hub, injectCss) {
    if (typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("selector(:has(*))")) return () => {
    };
    injectCss?.("je-media-tags-no-has", NO_HAS_CSS);
    hub.classList.add("je-no-has");
    const mark = () => {
      hub.querySelectorAll(CHOICES).forEach((el) => el.classList.toggle("je-checked", !!el.querySelector("input:checked")));
      hub.querySelectorAll(".je-tge-row").forEach((el) => el.classList.toggle("je-open", !!el.querySelector('.je-tge-expand[aria-expanded="true"]')));
    };
    mark();
    const redrawn = new MutationObserver(mark);
    redrawn.observe(hub, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-expanded"] });
    hub.addEventListener("change", mark);
    document.addEventListener("je:tag-layout-changed", mark);
    return () => {
      redrawn.disconnect();
      hub.removeEventListener("change", mark);
      document.removeEventListener("je:tag-layout-changed", mark);
    };
  }

  // client/src/features/media-tags/settings/preset-palettes.ts
  var isChipKind = (value) => value === "quality" || value === "status" || value === "rating" || value === "genre";
  var CHIP_DEFAULTS = {
    quality: { background: "rgba(189, 5, 232, 0.95)", color: "#ffffff", border: "transparent" },
    status: { background: "rgba(15, 15, 15, 0.72)", color: "#ffffff", border: "rgba(255, 255, 255, 0.18)" },
    rating: { background: "rgba(0, 0, 0, 0.85)", color: "#ffc107", border: "transparent" },
    genre: { background: "rgba(10, 10, 10, 0.8)", color: "#E0E0E0", border: "rgba(255, 255, 255, 0.2)" }
  };
  var GENRE_SAMPLE = "drama";
  var POSTER_SAMPLE_ART = { quality: [178, 34, 34], status: [30, 60, 140], rating: [20, 120, 130], genre: [96, 40, 128] };
  var TOGETHER_MS = 1e3;
  var field = (value, key) => value !== null && typeof value === "object" ? Reflect.get(value, key) : void 0;
  var coloursOf = (value) => {
    const out = {};
    for (const key of ["background", "color", "border"]) {
      const v = field(value, key);
      if (v) out[key] = String(v);
    }
    return out;
  };
  function presetPalettes(JE) {
    let kept = null, again = null;
    const palettes = (hub) => {
      const client = optionalApiClient();
      if (!client?.ajax || kept?.config === JE.pluginConfig) return kept;
      const styles = /* @__PURE__ */ new Map();
      const all = Promise.all(queryElements(hub, ".je-mth-preset-chips").map(async (box) => {
        const preset = box.dataset.preset ?? "";
        await null;
        try {
          styles.set(preset, await client.ajax({ type: "GET", url: client.getUrl("JellyfinEnhanced/tag-styles", preset && preset !== "server" ? { preset } : void 0), dataType: "json" }));
        } catch (err) {
          if (kept === mine) kept = null;
          console.warn("🪼 Jellyfin Enhanced: could not load a tag colour preset for the panel", err);
        }
      }));
      const mine = { styles, all, config: JE.pluginConfig };
      return kept = mine;
    };
    const paintTile = (box, styles) => {
      const genreField = field(styles, "genre");
      const genres = genreField !== null && typeof genreField === "object" ? genreField : {};
      const genre = Object.keys(genres).find((key) => key !== "*" && Reflect.get(genres, key)) || GENRE_SAMPLE;
      const quality = field(styles, "quality");
      const pick = {
        quality: field(quality, "4K") || field(quality, "*"),
        status: field(field(styles, "status"), "added"),
        rating: field(field(styles, "rating"), "community"),
        genre: Reflect.get(genres, genre) || Reflect.get(genres, "*")
      };
      const glyph = box.querySelector('[data-chip="genre"]');
      if (glyph instanceof HTMLElement && glyph.dataset.jeGenre !== genre) {
        glyph.dataset.jeGenre = genre;
        const icon = glyph.querySelector(".je-mth-chip-glyph");
        if (icon) icon.textContent = JE.genreTags?.iconFor?.(genre) || "theaters";
      }
      const stylePreset = field(styles, "preset");
      const posterGroupsField = field(styles, "posterGroups");
      const posterGroups = Array.isArray(posterGroupsField) ? posterGroupsField : stylePreset === "poster" ? null : [];
      const sampled = !posterGroups || posterGroups.length ? JE.tagPosterColours : null;
      queryElements(box, "[data-chip]").forEach((chip) => {
        const chipKind = chip.dataset.chip || "quality";
        const kind = isChipKind(chipKind) ? chipKind : "quality";
        const art = sampled && (!posterGroups || posterGroups.includes(kind)) ? sampled.normalise(POSTER_SAMPLE_ART[kind]) : null;
        const base = sampled && art ? { background: sampled.css(art.background), color: sampled.css(art.text), border: sampled.css(art.border) } : CHIP_DEFAULTS[kind];
        const colours = { ...base, ...coloursOf(pick[kind]) };
        chip.style.setProperty("background", colours.background, "important");
        chip.style.setProperty("color", colours.color, "important");
        chip.style.setProperty("border-color", colours.border || "transparent", "important");
      });
    };
    const paint = (hub, current) => {
      const asked = palettes(hub);
      if (!asked) return;
      const draw = () => {
        if (!current()) return;
        for (const box of queryElements(hub, ".je-mth-preset-chips")) {
          const preset = box.dataset.preset ?? "";
          if (asked.styles.has(preset)) paintTile(box, asked.styles.get(preset));
        }
      };
      again = () => {
        if (current()) paint(hub, current);
      };
      void Promise.race([asked.all, new Promise((resolve) => setTimeout(resolve, TOGETHER_MS))]).then(draw);
      void asked.all.then(draw);
    };
    JE.session?.onUserChange?.("tag-preset-tiles", () => {
      kept = again = null;
    });
    JE.live?.feature({ name: "tag-preset-tiles", config: ["TagStyle*"], apply: () => {
      kept = null;
      again?.();
    } });
    return { ask: (hub) => {
      palettes(hub);
    }, paint };
  }

  // client/src/features/shared/settings-values.ts
  function isJson(value) {
    if (value === null || typeof value === "string" || typeof value === "boolean") return true;
    if (typeof value === "number") return Number.isFinite(value);
    if (Array.isArray(value)) return value.every(isJson);
    if (typeof value === "object") return Object.values(value).every(isJson);
    return false;
  }

  // client/src/features/media-tags/settings/ui-panel-media-tags.ts
  var LAYOUTS = ["corners", "bands", "caption", "summary", "minimal"];
  var isLayout = (value) => LAYOUTS.some((id) => id === value);
  var PRESETS = ["default", "glass", "outline", "dark", "light", "mono", "poster"];
  var ADMIN_PAGE_NAME = "Jellyfin Enhanced";
  var ADMIN_TAB = "media-tags";
  var TAB_STORE_PREFIX = "JE_mediaTagsTab:";
  var BADGE_FAMILIES = [
    { key: "statusTagsJustAdded", id: "statusTagsJustAddedToggle", fallback: true, nameKey: "status_tag_just_added", descKey: "panel_media_tags_badge_just_added_desc", chip: ["added", "added", "status_tag_just_added"], windowKey: "panel_media_tags_badge_window_added", windowSetting: "StatusTagsJustAddedDays", windowFallback: 7 },
    { key: "statusTagsNewRelease", id: "statusTagsNewReleaseToggle", fallback: true, nameKey: "panel_media_tags_badge_new_release", descKey: "panel_settings_ui_status_tags_new_release", chip: ["new", "newMovie", "status_tag_new_movie"], windowKey: "panel_media_tags_badge_window_new", windowSetting: "StatusTagsNewReleaseDays", windowFallback: 30 },
    { key: "statusTagsTrending", id: "statusTagsTrendingToggle", fallback: true, nameKey: "recommendations_trending", descKey: "panel_media_tags_badge_trending_desc", chip: ["trending", "trending", "status_tag_trending_today"] },
    { key: "statusTagsSchedule", id: "statusTagsScheduleToggle", fallback: true, nameKey: "panel_media_tags_badge_schedule", descKey: "panel_settings_ui_status_tags_schedule", chip: ["schedule", "airing_today", "status_tag_airing_today"] },
    { key: "statusTagsMilestones", id: "statusTagsMilestonesToggle", fallback: true, nameKey: "panel_media_tags_badge_milestones", descKey: "panel_settings_ui_status_tags_milestones", chip: ["milestone", "season_finale", "status_tag_season_finale"] },
    { key: "statusTagsSeriesStatus", id: "statusTagsSeriesStatusToggle", fallback: false, nameKey: "panel_media_tags_badge_series_status", descKey: "panel_settings_ui_status_tags_series_status", chip: ["status", "returning", "status_tag_returning"] },
    { key: "statusTagsScenes", id: "statusTagsScenesToggle", fallback: false, nameKey: "panel_media_tags_badge_scenes", descKey: "panel_settings_ui_status_tags_scenes", chip: ["scenes", "post_credits", "status_tag_post_credits"] },
    { key: "statusTagsLeaving", id: "statusTagsLeavingToggle", fallback: false, nameKey: "common_leaving_soon", descKey: "panel_media_tags_badge_leaving_desc", chip: ["leaving", "leaving", "status_tag_leaving_days", { days: 5 }], requires: "LeavingSoonAvailable", requiresKey: "panel_media_tags_badge_leaving_unavailable" },
    { key: "statusTagsDirectPlay", id: "statusTagsDirectPlayToggle", fallback: false, nameKey: "panel_media_tags_badge_direct_play", descKey: "panel_media_tags_badge_direct_play_desc", chip: ["playback", "direct_play", "status_tag_transcode"] }
  ];
  var SERVER_LINKS = [
    { nameKey: "panel_media_tags_server_defaults", descKey: "panel_media_tags_server_defaults_desc", tab: "layout" },
    { nameKey: "panel_media_tags_server_colours", descKey: "panel_media_tags_server_colours_desc", tab: "colours" },
    { nameKey: "panel_media_tags_server_cache", descKey: "panel_media_tags_server_cache_desc", tab: "server" },
    { nameKey: "panel_media_tags_server_native", descKey: "panel_media_tags_server_native_desc", tab: "server" }
  ];
  var DOCS_URL = "https://n00bcodr.github.io/Jellyfin-Enhanced/latest/enhanced/tags/";
  var DOCS_ANCHORS = { layout: "layouts", groups: "tag-groups-order-position-limits", badges: "badges-and-priority", rules: "rules-and-locked-items", colours: "tag-styles-and-css", server: "server-side-tag-cache" };
  var docsAnchor = (tab) => new Map(Object.entries(DOCS_ANCHORS)).get(tab);
  var EDGES = ["default", "tight", "flush"];
  var SHAPE_SELECTS = ["enabled", "layout", "density", "tagScale", "tagGap"];
  function installUiPanelMediaTags(JE) {
    const internal = registry(JE);
    const tiles = presetPalettes(JE);
    const escapeHtml = (value) => JE.escapeHtml(String(value));
    const tx = (key, params) => escapeHtml(JE.t(key ?? "", params));
    const t = (key, params) => JE.t(key ?? "", params);
    const isAdmin = () => JE.helpers?.isAdmin ? JE.helpers.isAdmin() : JE.currentSettings?.isAdmin === true;
    const presetsAllowed = () => JE.pluginConfig?.TagStylesAllowUserPreset === true;
    const layout = () => {
      const L = JE.core?.tagLayout;
      if (!L) throw new TypeError("The tag layout controller is unavailable");
      return L;
    };
    const vocab = () => layout().VOCABULARY_KEYS;
    function tabsFor() {
      const tabs = [
        // The admin page's icons for the same sections.
        { id: "layout", nameKey: "common_layout", icon: "view_quilt" },
        { id: "groups", nameKey: "common_groups", icon: "label" },
        { id: "badges", nameKey: "panel_media_tags_tab_badges", shortKey: "common_badges", icon: "new_releases" },
        { id: "rules", nameKey: "panel_media_tags_tab_rules", shortKey: "common_rules", icon: "rule" }
      ];
      if (presetsAllowed() || isAdmin()) tabs.push({ id: "colours", nameKey: "common_colours", icon: "palette" });
      if (isAdmin()) tabs.push({ id: "server", nameKey: "common_server", admin: true, icon: "dns" });
      return tabs;
    }
    function effectiveBool(userKey, fallback) {
      const u = JE.currentSettings?.[userKey];
      if (typeof u === "boolean") return u;
      const a = JE.pluginConfig?.[userKey.charAt(0).toUpperCase() + userKey.slice(1)];
      return typeof a === "boolean" ? a : fallback;
    }
    function configUrl(tab) {
      const base = `${window.location.origin}${window.location.pathname}`;
      return `${base}#/configurationpage?name=${encodeURIComponent(ADMIN_PAGE_NAME)}&jeSection=${ADMIN_TAB}${tab ? `&tab=${encodeURIComponent(tab)}` : ""}`;
    }
    function layoutConf() {
      const L = JE.core?.tagLayout;
      if (!L) return { layout: "corners", density: "full", edge: "default" };
      L.invalidateSettings();
      return L.normalizeSettings();
    }
    function switchRow(id, checked, nameKey, descKey) {
      return `
            <label class="je-mth-switch">
                <input type="checkbox" id="${id}" ${checked ? "checked" : ""} aria-describedby="${id}Desc">
                <span class="je-mth-switch-text">
                    <span class="je-mth-switch-name" data-je-label>${tx(nameKey)}</span>
                    <span class="je-mth-switch-desc" id="${id}Desc">${tx(descKey)}</span>
                </span>
            </label>`;
    }
    const openShapes = /* @__PURE__ */ new Set();
    const stepCap = (cap, dir) => {
      const data = internal.tagGroupEditorData;
      if (!data) throw new TypeError("The tag group editor is unavailable");
      return data.stepCap(cap, dir, { capAll: true });
    };
    function shapeRowHtml(shape) {
      const L = layout();
      const own = L.normalizeSettings().shapes[shape];
      const conf = L.resolveLayout({ shape });
      const shapeName = JE.t(`tag_shapes_${shape}`);
      const summary = [
        t(L.VOCABULARY_KEYS.layout[conf.layout]),
        JE.t(`panel_settings_ui_tag_density_${conf.density}`),
        own?.tagScale ? L.sizeLabel("scale", own.tagScale) : ""
      ].filter(Boolean).join(" · ");
      const sizeSelect = (look, kind) => {
        const key = kind === "scale" ? "tagScale" : "tagGap";
        const choices = kind === "scale" ? L.TAG_SCALES : L.TAG_GAPS;
        const chosen = look[key];
        return `<label>${tx(`tag_${kind}_label`)}<select data-shape-action="${key}" aria-label="${escapeHtml(shapeName)}: ${tx(`tag_${kind}_label`)}">
                        <option value="" ${!chosen ? "selected" : ""}>${tx("tag_size_inherit")}</option>
                        ${Object.keys(choices).map((id) => `<option value="${id}" ${chosen === id ? "selected" : ""}>${escapeHtml(L.sizeLabel(kind, id))}</option>`).join("")}
                    </select></label>`;
      };
      const controls = own ? `
            <details class="je-mth-shape-more" data-shape-more ${openShapes.has(shape) ? "open" : ""}>
            <summary class="je-mth-shape-summary"><span class="je-mth-shape-summary-text">${escapeHtml(summary)}</span><span class="je-mth-shape-summary-action">${tx("tag_shapes_edit")}<span class="material-icons" aria-hidden="true">expand_more</span></span></summary>
            <div class="je-mth-shape-fields">
                <label>${tx("panel_settings_ui_tag_layout")}<select data-shape-action="layout" aria-label="${tx("tag_shapes_layout_for", { shape: shapeName })}">
                    ${LAYOUTS.map((id) => `<option value="${id}" ${conf.layout === id ? "selected" : ""}>${tx(L.VOCABULARY_KEYS.layout[id])}</option>`).join("")}
                </select></label>
                <label>${tx("panel_settings_ui_tag_density")}<select data-shape-action="density" aria-label="${tx("tag_shapes_density_for", { shape: shapeName })}">
                    ${["full", "compact"].map((id) => `<option value="${id}" ${conf.density === id ? "selected" : ""}>${tx(`panel_settings_ui_tag_density_${id}`)}</option>`).join("")}
                </select></label>
                ${sizeSelect(own, "scale")}${sizeSelect(own, "gap")}
                <button type="button" class="je-mth-button" data-shape-action="recommended">${tx("tag_shapes_recommended")}</button>
            </div>
            <div class="je-mth-shape-groups">${L.DEFAULT_ORDER.map((group) => {
        const groupName = t(L.VOCABULARY_KEYS.group[`${group === "ageRating" ? "age_rating" : group}`]);
        const cap = conf.caps[group];
        return `<div class="je-mth-shape-group" data-shape-group="${group}">
                    <span class="je-mth-label">${escapeHtml(groupName)}</span>
                    <div class="je-mth-shape-positions" role="group" aria-label="${tx("tag_shapes_position_for", { group: groupName, shape: shapeName })}">
                        ${L.LAYOUT_SLOTS[conf.layout].filter((slot) => slot !== "dots" || group === "quality").map((slot) => `<button type="button" data-shape-action="slot" data-value="${slot}" aria-pressed="${conf.slots[group] === slot}">${tx(slot === "off" ? "panel_settings_ui_tag_slot_off" : L.VOCABULARY_KEYS.slot[`${conf.layout}_${slot}`])}</button>`).join("")}
                    </div>
                    <div class="je-mth-shape-cap" data-je-cap-control ${L.singleChipGroup(group) ? "hidden" : ""} role="group" aria-label="${tx("tag_shapes_cap_for", { group: groupName, shape: shapeName })}">
                        <button type="button" data-shape-action="cap" data-value="-1" ${stepCap(cap, -1) === null ? "disabled" : ""} aria-label="${tx("tag_shapes_fewer", { group: groupName })}">−</button>
                        <output aria-live="polite">${cap === 0 ? tx("panel_settings_ui_tag_editor_summary_all") : cap}</output>
                        <button type="button" data-shape-action="cap" data-value="1" ${stepCap(cap, 1) === null ? "disabled" : ""} aria-label="${tx("tag_shapes_more", { group: groupName })}">+</button>
                    </div>
                </div>`;
      }).join("")}</div>
            </details>` : "";
      return `<section class="je-mth-card je-mth-shape" data-shape="${shape}" aria-labelledby="jeShape-${shape}">
            <h4 class="je-mth-card-title" id="jeShape-${shape}">${escapeHtml(shapeName)}</h4>
            <label class="je-mth-shape-toggle"><input type="checkbox" data-shape-action="enabled" ${own ? "checked" : ""}>${tx("tag_shapes_different")}</label>
            ${controls}
        </section>`;
    }
    function shapesHtml() {
      return JE.core?.tagLayout ? JE.core.tagLayout.SHAPES.map(shapeRowHtml).join("") : "";
    }
    function sizeControlHtml(kind, conf) {
      const name = kind === "scale" ? "Scale" : "Gap";
      const L = layout();
      const choices = kind === "scale" ? L.TAG_SCALES : L.TAG_GAPS;
      const chosen = kind === "scale" ? conf.tagScale : conf.tagGap;
      return `<div class="je-mth-density">
            <div class="je-mth-field-text">
                <span class="je-mth-label" id="jeMth${name}Label">${tx(`tag_${kind}_label`)}</span>
                <span class="je-mth-hint" id="jeMth${name}Desc">${tx(`tag_${kind}_desc`)}</span>
            </div>
            <div class="je-mth-pills" id="jeTag${name}Choice" role="radiogroup" aria-labelledby="jeMth${name}Label" aria-describedby="jeMth${name}Desc">
                ${Object.keys(choices).map((value) => `<label class="je-mth-pill"><input type="radio" name="jeTag${name}" value="${value}" ${chosen === value ? "checked" : ""}><span data-je-label>${escapeHtml(L.sizeLabel(kind, value))}</span></label>`).join("")}
            </div>
        </div>`;
    }
    function layoutPanelHtml() {
      const conf = layoutConf();
      const tiles2 = LAYOUTS.map((id) => `
            <label class="je-mth-tile">
                <input type="radio" name="jeTagLayout" value="${id}" ${conf.layout === id ? "checked" : ""}>
                <span class="je-mth-tile-art" data-layout="${id}" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
                <span class="je-mth-tile-name" data-je-label>${tx(vocab().layout[id])}</span>
            </label>`).join("");
      const density = ["full", "compact"].map((id) => `
            <label class="je-mth-pill">
                <input type="radio" name="jeTagDensity" value="${id}" ${conf.density === id ? "checked" : ""}>
                <span data-je-label>${tx(`panel_settings_ui_tag_density_${id}`)}</span>
            </label>`).join("");
      const edge = EDGES.map((id) => `
            <label class="je-mth-pill">
                <input type="radio" name="jeTagEdge" value="${id}" ${conf.edge === id ? "checked" : ""}>
                <span data-je-label>${tx(vocab().edge[id])}</span>
            </label>`).join("");
      const native = JE.pluginConfig?.NativePosterTagsEnabled === true ? switchRow("nativePosterTagsToggle", JE.currentSettings.useNativePosterTags !== false, "panel_settings_ui_native_poster_tags", "panel_settings_ui_native_poster_tags_desc") : "";
      return `
            <section class="je-mth-card" aria-labelledby="jeMthLayoutTitle">
                <div class="je-mth-card-head"><h4 class="je-mth-card-title" id="jeMthLayoutTitle">${tx("common_layout")}</h4>
                    <button type="button" class="je-mth-button je-mth-jump" data-je-jump="jeMthPresetsTitle"><span class="material-icons" aria-hidden="true">auto_awesome</span>${tx("panel_media_tags_browse_presets")}</button></div>
                <p class="je-mth-hint">${tx("panel_media_tags_layout_desc")}</p>
                <div class="je-mth-tiles" id="jeTagLayoutChoice" role="radiogroup" aria-labelledby="jeMthLayoutTitle" aria-describedby="jeMthLayoutDesc">${tiles2}</div>
                <p class="je-mth-desc" id="jeMthLayoutDesc" aria-live="polite">${tx(`panel_settings_ui_tag_layout_${conf.layout}`)}</p>
                <div class="je-mth-density">
                    <div class="je-mth-field-text">
                        <span class="je-mth-label" id="jeMthDensityLabel">${tx("panel_settings_ui_tag_density")}</span>
                        <span class="je-mth-hint" id="jeMthDensityDesc">${tx("panel_settings_ui_tag_density_desc")}</span>
                    </div>
                    <div class="je-mth-pills" id="jeTagDensityChoice" role="radiogroup" aria-labelledby="jeMthDensityLabel" aria-describedby="jeMthDensityDesc">${density}</div>
                </div>
                ${sizeControlHtml("scale", conf)}
                ${sizeControlHtml("gap", conf)}
                <div class="je-mth-density je-mth-edge">
                    <div class="je-mth-field-text">
                        <span class="je-mth-label" id="jeMthEdgeLabel">${tx("panel_settings_ui_tag_edge")}</span>
                        <span class="je-mth-hint" id="jeMthEdgeDesc">${tx("panel_settings_ui_tag_edge_desc")}</span>
                    </div>
                    <div class="je-mth-pills" id="jeTagEdgeChoice" role="radiogroup" aria-labelledby="jeMthEdgeLabel" aria-describedby="jeMthEdgeDesc">${edge}</div>
                </div>
            </section>
            <div data-je-kind-looks-mount></div><div class="je-mth-shapes">${shapesHtml()}</div>
            <p class="je-mth-hint je-mth-shapes-note">${tx("tag_shapes_limitations")}</p>
            <section class="je-mth-card" aria-labelledby="jeMthSwitchesTitle">
                <h4 class="je-mth-card-title" id="jeMthSwitchesTitle">${tx("panel_media_tags_switches_title")}</h4>
                <p class="je-mth-hint">${tx("panel_media_tags_switches_desc")}</p>
                <div class="je-mth-switches">
                    ${switchRow("tagsHideOnHoverToggle", !!JE.currentSettings.tagsHideOnHover, "panel_settings_ui_hide_tags_on_hover", "panel_settings_ui_hide_tags_on_hover_desc")}
                    ${native}
                    ${switchRow("peopleTagsToggle", !!JE.currentSettings.peopleTagsEnabled, "panel_settings_ui_people_tags", "panel_settings_ui_people_tags_desc")}
                    <p class="je-mth-hint" data-je-scope-na="people">${tx("tag_scope_people_na")}</p>
                </div>
            </section>
            ${internal.buildTagPortableHtml?.() || ""}`;
    }
    function statusChipHtml([kind, status, labelKey, params]) {
      if (kind === "trending") {
        const [before = "", after = ""] = JE.t(labelKey, { rank: "" }).split("");
        const hash = before.endsWith("#") ? "#" : "";
        return `<span class="status-tag status-tag--${kind}" data-je-status="${status}">${escapeHtml(before.slice(0, before.length - hash.length))}<span class="status-tag-rank">${hash}1</span>${escapeHtml(after)}</span>`;
      }
      return `<span class="status-tag status-tag--${kind}" data-je-status="${status}">${tx(labelKey, params)}</span>`;
    }
    function badgesPanelHtml() {
      const admin = isAdmin();
      const rows = BADGE_FAMILIES.map((f) => {
        const days = Number(f.windowSetting ? JE.pluginConfig?.[f.windowSetting] : void 0) || (f.windowFallback ?? NaN);
        const window2 = f.windowKey ? `<span class="je-mth-badge-window">${tx(f.windowKey, { days })}</span>` : f.requires && JE.pluginConfig?.[f.requires] !== true ? `<span class="je-mth-badge-requires">${tx(f.requiresKey)}</span>` : "";
        return `
                <div class="je-quality-cat-row je-mth-badge" data-cat-key="${f.key}">
                    <label class="je-mth-badge-main">
                        <input type="checkbox" id="${f.id}" ${effectiveBool(f.key, f.fallback) ? "checked" : ""} aria-describedby="${f.id}Desc">
                        <span class="je-mth-badge-text">
                            <span class="je-mth-badge-name" data-je-label>${tx(f.nameKey)}</span>
                            <span class="je-mth-badge-desc" id="${f.id}Desc">${tx(f.descKey)}${window2 ? " · " : ""}${window2}</span>
                        </span>
                    </label>
                    <span class="je-mth-badge-sample" aria-hidden="true">${statusChipHtml(f.chip)}</span>
                </div>`;
      }).join("");
      const adminLink = admin ? `
            <a class="je-mth-link" href="${escapeHtml(configUrl("badges"))}" data-je-config-link>${tx("panel_media_tags_badge_windows_admin")}<span class="material-icons" aria-hidden="true">open_in_new</span></a>` : "";
      return `
            <section class="je-mth-card" aria-labelledby="jeMthBadgesTitle">
                <h4 class="je-mth-card-title" id="jeMthBadgesTitle" tabindex="-1">${tx("panel_media_tags_tab_badges")}</h4>
                <p class="je-mth-hint">${tx("panel_media_tags_badges_desc")}</p>
                <div class="je-mth-off je-mth-off--action" id="jeMthBadgesOff" ${JE.currentSettings.statusTagsEnabled ? "hidden" : ""}><span>${tx("panel_media_tags_badges_off")}</span>
                    <button type="button" class="je-mth-button" data-je-goto="groups:status">${tx("panel_media_tags_badges_turn_on")}<span class="material-icons" aria-hidden="true">arrow_forward</span></button></div>
                <div id="statusTagsSubToggles" class="je-mth-badges">${rows}</div>
                <div class="je-mth-actions">
                    <button type="button" class="je-mth-button" data-je-goto="groups:status">${tx("panel_media_tags_badges_to_groups")}<span class="material-icons" aria-hidden="true">arrow_forward</span></button>
                    ${adminLink}
                </div>
            </section>`;
    }
    function rulesPanelHtml() {
      return `
            <section class="je-mth-card" aria-labelledby="jeTagLooksTitle">
                <h4 class="je-mth-card-title" id="jeTagLooksTitle">${tx("panel_media_tags_tab_rules")}</h4>
                <p class="je-mth-hint">${tx("tag_looks_hub_desc")}</p>
                <div id="jeTagLooksMount"></div>
            </section>`;
    }
    function coloursPanelHtml() {
      const admin = isAdmin();
      let presets;
      if (presetsAllowed()) {
        const chosen = JE.currentSettings.tagStylePreset;
        const configured = JE.pluginConfig.TagStylePreset;
        const mine = typeof chosen === "string" && PRESETS.includes(chosen) ? chosen : "";
        const server = typeof configured === "string" && PRESETS.includes(configured) ? configured : "default";
        const tile = (value, name, sub = "") => `
                <label class="je-mth-preset">
                    <input type="radio" name="jeTagPreset" value="${value}" ${mine === value ? "checked" : ""}>
                    <span class="je-mth-preset-chips" data-preset="${value || "server"}" aria-hidden="true">
                        <span class="je-mth-chip" data-chip="quality">4K</span><span class="je-mth-chip" data-chip="status">${tx("status_tag_compact_added")}</span><span class="je-mth-chip" data-chip="rating">★ 8.1</span><span class="je-mth-chip je-mth-chip-genre" data-chip="genre" data-je-genre="${GENRE_SAMPLE}"><i class="je-mth-chip-glyph">${escapeHtml(JE.genreTags?.iconFor?.(GENRE_SAMPLE) || "theater_comedy")}</i></span>
                    </span>
                    <span class="je-mth-preset-name" data-je-label>${escapeHtml(name)}</span>${sub ? `<span class="je-mth-preset-sub">${escapeHtml(sub)}</span>` : ""}
                </label>`;
        presets = `
                <div class="je-mth-presets" id="jeTagPresetChoice" role="radiogroup" aria-labelledby="jeMthColoursTitle" aria-describedby="jeMthColoursDesc">
                    ${tile("", JE.t("panel_settings_ui_tag_style_preset_follow"), JE.t("panel_settings_ui_tag_style_preset_server", { preset: t(vocab().preset[server]) }))}
                    ${PRESETS.map((id) => tile(id, t(vocab().preset[id]))).join("")}
                </div>`;
      } else {
        presets = `<p class="je-mth-off">${tx("panel_media_tags_colours_presets_off")}</p>`;
      }
      const editor = admin ? `
            <section class="je-mth-card je-mth-admin" aria-labelledby="jeMthColourEditorTitle">
                <div class="je-mth-pointer">
                    <div>
                        <h4 class="je-mth-card-title" id="jeMthColourEditorTitle">${tx("panel_media_tags_server_colours")} <span class="je-mth-admin-chip">${tx("common_admin")}</span></h4>
                        <p class="je-mth-hint">${tx("panel_media_tags_server_colours_desc")}</p>
                    </div>
                    <a class="je-mth-button" href="${escapeHtml(configUrl("colours"))}" data-je-config-link aria-label="${tx("panel_media_tags_open_named", { name: JE.t("panel_media_tags_server_colours") })}">${tx("common_open")}<span class="material-icons" aria-hidden="true">open_in_new</span></a>
                </div>
            </section>` : "";
      return `
            <section class="je-mth-card" aria-labelledby="jeMthColoursTitle">
                <h4 class="je-mth-card-title" id="jeMthColoursTitle">${tx("panel_settings_ui_tag_style_preset")}</h4>
                <p class="je-mth-hint" id="jeMthColoursDesc">${tx("panel_settings_ui_tag_style_preset_desc")}</p>
                ${presets}
            </section>
            ${editor}`;
    }
    function serverPanelHtml() {
      const rows = SERVER_LINKS.map((link) => `
            <li class="je-mth-pointer">
                <div>
                    <div class="je-mth-pointer-name" data-je-label>${tx(link.nameKey)}</div>
                    <div class="je-mth-hint">${tx(link.descKey)}</div>
                </div>
                <a class="je-mth-button" href="${escapeHtml(configUrl(link.tab))}" data-je-config-link aria-label="${tx("panel_media_tags_open_named", { name: JE.t(link.nameKey) })}">${tx("common_open")}<span class="material-icons" aria-hidden="true">open_in_new</span></a>
            </li>`).join("");
      return `
            <section class="je-mth-card je-mth-admin" aria-labelledby="jeMthServerTitle">
                <h4 class="je-mth-card-title" id="jeMthServerTitle">${tx("panel_media_tags_server_title")} <span class="je-mth-admin-chip">${tx("common_admin")}</span></h4>
                <p class="je-mth-hint">${tx("panel_media_tags_server_desc")}</p>
                <ul class="je-mth-pointers">${rows}</ul>
            </section>`;
    }
    const buildMediaTagsHubHtml = (ctx) => {
      const tabs = tabsFor();
      const content = {
        layout: layoutPanelHtml,
        groups: () => internal.buildTagGroupEditorHtml?.(ctx) || "",
        badges: badgesPanelHtml,
        rules: rulesPanelHtml,
        colours: coloursPanelHtml,
        server: serverPanelHtml
      };
      const tabButtons = tabs.map((tab, i) => {
        const name = JE.t(tab.nameKey);
        const short = tab.shortKey ? JE.t(tab.shortKey) : name;
        const label = tab.admin ? JE.t("panel_media_tags_tab_server_name", { name }) : name;
        return `<button type="button" role="tab" class="je-mth-tab${tab.admin ? " je-mth-tab--admin" : ""}" id="jeMthTab-${tab.id}" data-tab="${tab.id}" aria-controls="jeMthPanel-${tab.id}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}" aria-label="${escapeHtml(label)}"><span class="material-icons je-mth-tab-icon" aria-hidden="true">${tab.icon}</span><span class="je-mth-tab-long">${escapeHtml(name)}</span><span class="je-mth-tab-short" aria-hidden="true">${escapeHtml(short)}</span>` + (tab.admin ? `<span class="je-mth-admin-chip" aria-hidden="true">${tx("common_admin")}</span>` : "") + "</button>";
      }).join("");
      const docsLink = (tab) => `<p class="je-mth-docs"><a href="${DOCS_URL}#${docsAnchor(tab.id)}" target="_blank" rel="noopener noreferrer" aria-label="${tx("media_tags_docs_link_label", { name: JE.t(tab.nameKey) })}"><span class="material-icons" aria-hidden="true">menu_book</span>${tx("media_tags_docs_link")}</a></p>`;
      const panels = tabs.map((tab, i) => `
            <div class="je-mth-panel" role="tabpanel" id="jeMthPanel-${tab.id}" data-tab="${tab.id}" aria-labelledby="jeMthTab-${tab.id}" ${i === 0 ? "" : "hidden"}>${content[tab.id]?.() ?? ""}${docsLink(tab)}</div>`).join("");
      return `
            <section class="je-pane" data-pane="media-tags">
                <div class="je-mth" id="jeMediaTagsHub" data-tab="${tabs[0]?.id}">
                    <div class="je-mth-top">
                        <h3 class="je-pane-title">${JE.icon(JE.IconName.TAG)} ${tx("common_media_tags")}</h3>
                        <div class="je-mth-tabs" role="tablist" aria-label="${tx("common_media_tags")}">${tabButtons}</div>
                    </div>
                    <div class="je-mth-strip" id="jeMthStrip">
                        <button type="button" class="je-mth-strip-toggle" id="jeMthStripToggle" aria-expanded="false" aria-controls="jeMthPreview">${tx("common_preview")}<span class="material-icons" aria-hidden="true">expand_more</span></button>
                        <div class="je-mth-strip-thumb" aria-hidden="true"></div>
                        <div class="je-mth-strip-info">
                            <div class="je-mth-strip-text"></div>
                            <div class="je-mth-strip-chips"></div>
                        </div>
                    </div>
                    <div class="je-mth-body">
                        <aside class="je-mth-preview" id="jeMthPreview" aria-label="${tx("panel_media_tags_preview")}"></aside>
                        <div class="je-mth-panels">${panels}</div>
                    </div>
                    <div class="je-mth-live" id="jeMthLive" role="status" aria-live="polite"></div>
                </div>
            </section>`;
    };
    internal.buildMediaTagsHubHtml = buildMediaTagsHubHtml;
    internal.buildMediaTagsHub = (ctx) => {
      const template = document.createElement("template");
      template.innerHTML = buildMediaTagsHubHtml(ctx);
      return queryElement(template.content, ".je-pane");
    };
    const HUB_CSS = `
        #jellyfin-enhanced-panel .je-mth { container: je-mth / inline-size; padding-bottom: 8px; --je-mth-sel: color-mix(in srgb, var(--je-mth-accent) 72%, #000); }
        #jellyfin-enhanced-panel .je-mth-top { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 0 20px; border-bottom: 1px solid rgba(255,255,255,0.12); margin-bottom: 12px; }
        #jellyfin-enhanced-panel .je-mth-top .je-pane-title { margin: 14px 0 10px; }
        #jellyfin-enhanced-panel .je-mth-tabs { display: flex; gap: 2px; min-width: 0; }
        #jellyfin-enhanced-panel .je-mth-docs { margin: 16px 0 0; font-size: 13px; }
        #jellyfin-enhanced-panel .je-mth-docs a { display: inline-flex; align-items: center; gap: 6px; color: rgba(255,255,255,0.72); }
        #jellyfin-enhanced-panel .je-mth-docs .material-icons { font-size: 16px; }
        #jellyfin-enhanced-panel .je-mth-tab { position: relative; display: inline-flex; align-items: center; gap: 6px; padding: 10px 10px 11px; min-height: 40px; background: transparent; border: 0; color: rgba(255,255,255,0.72); font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; white-space: nowrap; border-radius: 6px 6px 0 0; }
        #jellyfin-enhanced-panel .je-mth-tab:hover { color: #fff; background: rgba(255,255,255,0.05); }
        #jellyfin-enhanced-panel .je-mth-tab[aria-selected="true"] { color: var(--je-mth-accent); }
        #jellyfin-enhanced-panel .je-mth-tab[aria-selected="true"]::after { content: ''; position: absolute; left: 6px; right: 6px; bottom: -1px; height: 3px; border-radius: 3px; background: var(--je-mth-accent); }
        #jellyfin-enhanced-panel .je-mth-tab:focus-visible { outline: 2px solid #fff; outline-offset: -2px; }
        @media (forced-colors: active) { #jellyfin-enhanced-panel .je-mth-tab[aria-selected="true"] { forced-color-adjust: none; background: Highlight; color: HighlightText; } }
        #jellyfin-enhanced-panel .je-mth-tab-short { display: none; }
        #jellyfin-enhanced-panel .je-mth-tab-icon { font-size: 18px; }

        #jellyfin-enhanced-panel .je-mth-admin-chip { display: inline-block; padding: 1px 5px; border: 1px solid #ffb74d; border-radius: 4px; color: #ffb74d; font-size: 10px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; vertical-align: middle; }
        #jellyfin-enhanced-panel .je-mth-body { display: grid; grid-template-columns: minmax(0, 1fr) clamp(288px, 30cqi, 400px); gap: 16px; align-items: start; }
        #jellyfin-enhanced-panel .je-mth-panels { grid-column: 1; grid-row: 1; min-width: 0; container: je-mth-panels / inline-size; }
        #jellyfin-enhanced-panel .je-mth-preview { grid-column: 2; grid-row: 1; position: sticky; top: 8px; padding: 12px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.03); }
        /* (A browser before Chromium 57: a row, since old-styles.ts cannot know which of the two is which.) */
        @supports not (display: grid) {
            #jellyfin-enhanced-panel .je-mth-body > .je-mth-panels { flex: 1 1 0%; }
            #jellyfin-enhanced-panel .je-mth-body > .je-mth-preview { flex: 0 0 288px; box-sizing: border-box; }
        }
        #jellyfin-enhanced-panel .je-mth[data-tab="server"] .je-mth-body { grid-template-columns: minmax(0, 1fr); }
        #jellyfin-enhanced-panel .je-mth[data-tab="server"] :is(.je-mth-preview, .je-mth-strip) { display: none !important; }
        #jellyfin-enhanced-panel .je-mth-panel[hidden] { display: none; }
        #jellyfin-enhanced-panel .je-mth-card { margin: 0 0 12px; padding: 12px 14px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.1); background: var(--je-mth-box); }
        #jellyfin-enhanced-panel .je-mth-card .je-tge { margin: 0; padding: 0; background: none; border: 0; }
        #jellyfin-enhanced-panel .je-mth-card-title { margin: 0 0 4px; font-size: 16px; font-weight: 600; color: #fff; }
        #jellyfin-enhanced-panel .je-mth-card-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
        #jellyfin-enhanced-panel .je-mth-jump { min-height: 32px; padding: 0 10px; font-size: 13px; }
        #jellyfin-enhanced-panel #jeMthPresetsTitle { scroll-margin-top: 72px; }
        #jellyfin-enhanced-panel .je-mth-card-title:focus { outline: none; }
        #jellyfin-enhanced-panel .je-mth-card-title:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
        #jellyfin-enhanced-panel .je-mth-hint { margin: 0 0 8px; font-size: 13px; line-height: 1.45; color: rgba(255,255,255,0.68); }
        #jellyfin-enhanced-panel .je-mth-desc { margin: 8px 0 4px; font-size: 13px; color: rgba(255,255,255,0.85); }
        #jellyfin-enhanced-panel .je-mth-label { font-size: 14px; font-weight: 600; }
        #jellyfin-enhanced-panel .je-mth-off { margin: 4px 0 10px; padding: 8px 10px; border-radius: 6px; background: rgba(255,183,77,0.12); color: #ffd699; font-size: 12px; }
        #jellyfin-enhanced-panel .je-mth-off[hidden] { display: none; }
        #jellyfin-enhanced-panel .je-mth-off--action { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; font-size: 13px; }
        #jellyfin-enhanced-panel .je-mth-off--action .je-mth-button { min-height: 40px; }
        #jellyfin-enhanced-panel .je-mth-off--action[hidden] { display: none; }
        #jellyfin-enhanced-panel .je-mth input[type="radio"] { position: absolute; opacity: 0; width: 1px; height: 1px; margin: 0; pointer-events: none; }
        #jellyfin-enhanced-panel .je-mth-tiles { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; margin-top: 6px; }
        #jellyfin-enhanced-panel .je-mth-tile { position: relative; display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 10px 4px 8px; min-height: 40px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.46); background: rgba(0,0,0,0.2); cursor: pointer; text-align: center; }
        #jellyfin-enhanced-panel .je-mth-tile:hover { background: rgba(255,255,255,0.06); }
        #jellyfin-enhanced-panel .je-mth-tile:has(input:checked) { border: 2px solid var(--je-mth-accent); padding: 9px 3px 7px; background: color-mix(in srgb, var(--je-mth-accent) 16%, transparent); }
        #jellyfin-enhanced-panel :is(.je-mth-tile, .je-mth-pill, .je-mth-preset):has(input:focus-visible) { outline: 2px solid #fff; outline-offset: 2px; }
        #jellyfin-enhanced-panel .je-mth-tile-name { font-size: 13px; font-weight: 600; line-height: 1.2; }
        #jellyfin-enhanced-panel .je-mth-tile-art { position: relative; width: 26px; height: 38px; border-radius: 3px; background: #4a5160; }
        #jellyfin-enhanced-panel .je-mth-tile-art i { position: absolute; display: none; height: 4px; border-radius: 1px; }
        #jellyfin-enhanced-panel [data-layout="corners"] i { display: block; width: 8px; }
        #jellyfin-enhanced-panel [data-layout="corners"] i:nth-child(1) { left: 2px; top: 2px; background: #42a5f5; }
        #jellyfin-enhanced-panel [data-layout="corners"] i:nth-child(2) { right: 2px; top: 2px; background: #ef5350; }
        #jellyfin-enhanced-panel [data-layout="corners"] i:nth-child(3) { left: 2px; bottom: 2px; background: #ab47bc; }
        #jellyfin-enhanced-panel [data-layout="corners"] i:nth-child(4) { right: 2px; bottom: 2px; background: #ffca28; }
        #jellyfin-enhanced-panel [data-layout="bands"] { width: 30px; height: 30px; margin: 4px 0; }
        #jellyfin-enhanced-panel [data-layout="bands"] i:nth-child(-n+4) { display: block; width: 7px; }
        #jellyfin-enhanced-panel [data-layout="bands"] i:nth-child(1) { left: 2px; top: -6px; background: #ef5350; }
        #jellyfin-enhanced-panel [data-layout="bands"] i:nth-child(2) { left: 10px; top: -6px; background: #42a5f5; }
        #jellyfin-enhanced-panel [data-layout="bands"] i:nth-child(3) { left: 2px; bottom: -6px; background: #ffca28; }
        #jellyfin-enhanced-panel [data-layout="bands"] i:nth-child(4) { left: 10px; bottom: -6px; background: #66bb6a; }
        #jellyfin-enhanced-panel [data-layout="caption"] { height: 32px; margin-bottom: 6px; }
        #jellyfin-enhanced-panel [data-layout="caption"] i:nth-child(1) { display: block; right: 2px; top: 2px; width: 8px; background: #ef5350; }
        #jellyfin-enhanced-panel [data-layout="caption"] i:nth-child(2) { display: block; left: 0; bottom: -7px; width: 8px; background: #42a5f5; }
        #jellyfin-enhanced-panel [data-layout="caption"] i:nth-child(3) { display: block; left: 9px; bottom: -7px; width: 8px; background: #ffca28; }
        #jellyfin-enhanced-panel [data-layout="caption"] i:nth-child(4) { display: block; left: 18px; bottom: -7px; width: 8px; background: #66bb6a; }
        #jellyfin-enhanced-panel [data-layout="summary"] i:nth-child(1) { display: block; left: 4px; right: 4px; bottom: 4px; height: 6px; border-radius: 3px; background: #111; box-shadow: inset 0 0 0 1px #ffca28; }
        #jellyfin-enhanced-panel [data-layout="minimal"] i:nth-child(1) { display: block; right: 2px; top: 2px; width: 8px; background: #ef5350; }
        #jellyfin-enhanced-panel [data-layout="minimal"] i:nth-child(2) { display: block; left: 3px; bottom: 3px; width: 4px; height: 4px; border-radius: 50%; background: #42a5f5; }
        #jellyfin-enhanced-panel [data-layout="minimal"] i:nth-child(3) { display: block; left: 9px; bottom: 3px; width: 4px; height: 4px; border-radius: 50%; background: #66bb6a; }
        #jellyfin-enhanced-panel .je-mth-shape-toggle { display: flex; align-items: center; gap: 10px; min-height: 40px; font-size: 14px; cursor: pointer; }
        #jellyfin-enhanced-panel .je-mth-shape-toggle input { width: 18px; height: 18px; margin: 0; accent-color: var(--je-mth-accent); }
        #jellyfin-enhanced-panel .je-mth-shape-more { margin-top: 6px; border: 1px solid rgba(255,255,255,0.1); border-radius: 8px; }
        #jellyfin-enhanced-panel .je-mth-shape-summary { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 48px; padding: 0 10px 0 12px; list-style: none; cursor: pointer; border-radius: 8px; }
        #jellyfin-enhanced-panel .je-mth-shape-summary::-webkit-details-marker { display: none; }
        #jellyfin-enhanced-panel .je-mth-shape-summary:hover { background: rgba(255,255,255,0.05); }
        #jellyfin-enhanced-panel .je-mth-shape-summary:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
        #jellyfin-enhanced-panel .je-mth-shape-summary-text { font-size: 14px; font-weight: 600; }
        #jellyfin-enhanced-panel .je-mth-shape-summary-action { display: inline-flex; align-items: center; gap: 2px; font-size: 13px; color: rgba(255,255,255,0.75); }
        #jellyfin-enhanced-panel .je-mth-shape-summary-action .material-icons { font-size: 20px; transition: transform 0.2s ease; }
        #jellyfin-enhanced-panel .je-mth-shape-more[open] .je-mth-shape-summary-action .material-icons { transform: rotate(180deg); }
        #jellyfin-enhanced-panel .je-mth-shape-more > :not(summary) { margin-left: 12px; margin-right: 12px; }
        #jellyfin-enhanced-panel .je-mth-shape-more[open] > summary { border-bottom: 1px solid rgba(255,255,255,0.08); border-radius: 8px 8px 0 0; }
        #jellyfin-enhanced-panel .je-mth-shapes-note { margin: -2px 2px 12px; }
        #jellyfin-enhanced-panel .je-mth-shape-fields { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; margin: 8px 0; }
        #jellyfin-enhanced-panel .je-mth-shape-fields label { display: flex; flex-direction: column; gap: 4px; flex: 1 1 120px; font-size: 12px; }
        #jellyfin-enhanced-panel .je-mth-shape-fields select { min-height: 36px; width: 100%; border: 1px solid #666; border-radius: 5px; background: #20242b; color: #fff; font: inherit; padding: 4px; }
        #jellyfin-enhanced-panel .je-mth-shape-group { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; padding: 8px 0; border-top: 1px solid rgba(255,255,255,0.1); }
        #jellyfin-enhanced-panel .je-mth-shape-group > .je-mth-label { flex: 1 0 100%; }
        #jellyfin-enhanced-panel .je-mth-shape-positions { display: flex; flex-wrap: wrap; gap: 4px; flex: 1 1 180px; }
        #jellyfin-enhanced-panel .je-mth-shape :is(button, input):focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
        #jellyfin-enhanced-panel .je-mth-shape-positions button, #jellyfin-enhanced-panel .je-mth-shape-cap button { min-height: 32px; padding: 3px 8px; background: rgba(255,255,255,0.06); color: #fff; border: 1px solid #666; border-radius: 16px; font: inherit; font-size: 12px; cursor: pointer; }
        #jellyfin-enhanced-panel .je-mth-shape-positions [aria-pressed="true"] { background: var(--je-mth-sel); border-color: var(--je-mth-sel); font-weight: 600; }
        #jellyfin-enhanced-panel .je-mth-shape-cap { display: flex; align-items: center; gap: 6px; font-size: 12px; }
        #jellyfin-enhanced-panel .je-mth-shape-cap output { min-width: 24px; text-align: center; }
        #jellyfin-enhanced-panel .je-mth-shape-cap button:disabled { opacity: 0.35; cursor: default; }
        /* A field row: label and its help on the left, the choice on the right (below on a narrow pane). */
        #jellyfin-enhanced-panel .je-mth-density { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; padding: 12px 0; border-top: 1px solid rgba(255,255,255,0.08); }
        #jellyfin-enhanced-panel .je-mth-desc + .je-mth-density { margin-top: 8px; }
        #jellyfin-enhanced-panel .je-mth-density:last-child { padding-bottom: 2px; }
        #jellyfin-enhanced-panel .je-mth-field-text { display: flex; flex-direction: column; gap: 2px; flex: 1 1 240px; min-width: 0; }
        #jellyfin-enhanced-panel .je-mth-field-text .je-mth-hint { margin: 0; }
        #jellyfin-enhanced-panel .je-mth-density > .je-mth-pills { margin-left: auto; }
        #jellyfin-enhanced-panel .je-mth-pills { display: inline-flex; flex-wrap: wrap; gap: 6px; }
        #jellyfin-enhanced-panel .je-mth-pill { position: relative; display: inline-flex; align-items: center; min-height: 36px; padding: 0 16px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.46); font-size: 13px; cursor: pointer; }
        #jellyfin-enhanced-panel .je-mth-pill:hover { background: rgba(255,255,255,0.06); }
        #jellyfin-enhanced-panel .je-mth-pill:has(input:checked) { background: var(--je-mth-sel); border-color: var(--je-mth-sel); color: #fff; font-weight: 600; }
        #jellyfin-enhanced-panel .je-mth-switches { border: 1px solid rgba(255,255,255,0.1); border-radius: 8px; overflow: hidden; }
        #jellyfin-enhanced-panel .je-mth-switch { display: flex; align-items: flex-start; gap: 12px; padding: 8px 12px; min-height: 40px; box-sizing: border-box; cursor: pointer; }
        #jellyfin-enhanced-panel .je-mth-switch + .je-mth-switch { border-top: 1px solid rgba(255,255,255,0.08); }
        #jellyfin-enhanced-panel .je-mth-switch input { width: 18px; height: 18px; margin: 2px 0 0; flex-shrink: 0; accent-color: var(--je-mth-accent); cursor: pointer; }
        #jellyfin-enhanced-panel .je-mth-switch-text, #jellyfin-enhanced-panel .je-mth-badge-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
        #jellyfin-enhanced-panel .je-mth-switch-name, #jellyfin-enhanced-panel .je-mth-badge-name { font-size: 14px; font-weight: 500; }
        #jellyfin-enhanced-panel .je-mth-switch-desc, #jellyfin-enhanced-panel .je-mth-badge-desc { font-size: 13px; color: rgba(255,255,255,0.66); line-height: 1.4; min-width: 0; }
        /* Two lines at rest; the row never changes height under the pointer. */
        #jellyfin-enhanced-panel .je-mth-switch-desc { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
        #jellyfin-enhanced-panel .je-mth-badges { display: flex; flex-direction: column; gap: 6px; }
        #jellyfin-enhanced-panel .je-mth-badge { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 12px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.1); background: rgba(0,0,0,0.18); }
        #jellyfin-enhanced-panel .je-mth-badge-main { display: flex; align-items: flex-start; gap: 12px; min-width: 0; cursor: pointer; flex: 1; }
        #jellyfin-enhanced-panel .je-mth-badge-main input { width: 18px; height: 18px; margin: 2px 0 0; flex-shrink: 0; accent-color: var(--je-mth-accent); cursor: pointer; }
        #jellyfin-enhanced-panel .je-mth-badge-window { white-space: nowrap; }
        /* Not a .status-overlay-container: the status module removes every one of those when it re-initialises. */
        #jellyfin-enhanced-panel .je-mth-badge-sample { display: inline-flex; flex-shrink: 0; max-width: 45%; }
        #jellyfin-enhanced-panel .je-mth-badge:not(:has(input:checked)) .je-mth-badge-sample { opacity: 0.35; filter: grayscale(1); }
        /* The samples keep a chip shape even while the Status module (and its stylesheet) is off; dimmed then. */
        #jellyfin-enhanced-panel #jeMthBadgesOff:not([hidden]) ~ .je-mth-badges .je-mth-badge-sample .status-tag { display: inline-flex; gap: 0.3em; align-items: center; padding: 3px 8px; border-radius: 6px; background: #2b2f38; color: #fff; font-size: 12px; font-weight: 700; line-height: 1.2; white-space: nowrap; }
        #jellyfin-enhanced-panel #jeMthBadgesOff:not([hidden]) ~ .je-mth-badges .je-mth-badge-sample { opacity: 0.35; filter: grayscale(1); }
        #jellyfin-enhanced-panel .je-mth-actions { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; margin-top: 10px; }
        #jellyfin-enhanced-panel .je-mth-button { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 0 12px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.46); background: rgba(255,255,255,0.06); color: #fff; font: inherit; font-size: 13px; font-weight: 600; text-decoration: none; cursor: pointer; white-space: nowrap; }
        #jellyfin-enhanced-panel .je-mth-button:hover { background: rgba(255,255,255,0.12); }
        #jellyfin-enhanced-panel :is(.je-mth-button, .je-mth-link, .je-mth-strip-toggle):focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
        #jellyfin-enhanced-panel .je-mth-button .material-icons, #jellyfin-enhanced-panel .je-mth-link .material-icons { font-size: 16px; }
        #jellyfin-enhanced-panel .je-mth-link { display: inline-flex; align-items: center; gap: 4px; min-height: 36px; color: #7fd3ff; font-size: 13px; }
        #jellyfin-enhanced-panel .je-mth-presets { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 8px; margin-top: 6px; }
        #jellyfin-enhanced-panel .je-mth-preset { position: relative; display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.46); background: rgba(0,0,0,0.25); cursor: pointer; }
        #jellyfin-enhanced-panel .je-mth-preset:has(input:checked) { border: 2px solid var(--je-mth-accent); padding: 9px; }
        #jellyfin-enhanced-panel .je-mth-preset-chips { display: flex; flex-wrap: wrap; gap: 3px; min-height: 22px; padding: 6px 5px; border-radius: 4px; background: linear-gradient(135deg, #39424f, #1b1f26); overflow: hidden; }
        #jellyfin-enhanced-panel .je-mth-chip { display: inline-flex; align-items: center; padding: 2px 4px; border-radius: 4px; border: 1px solid transparent; font-size: 10px; font-weight: 700; line-height: 1.2; white-space: nowrap; }
        /* The genre circle sits at the right, as on a poster; in a narrow tile it takes a row of its own. */
        #jellyfin-enhanced-panel .je-mth-chip-genre { justify-content: center; flex-shrink: 0; width: 18px; height: 18px; margin-left: auto; padding: 0; border-radius: 50%; box-sizing: border-box; }
        #jellyfin-enhanced-panel .je-mth-chip-glyph { font-family: 'JE Material Symbols Outlined'; font-style: normal; font-weight: normal; font-size: 12px; line-height: 1; letter-spacing: normal; text-transform: none; direction: ltr; font-feature-settings: 'liga'; -webkit-font-smoothing: antialiased; }
        #jellyfin-enhanced-panel .je-mth-preset-name { font-size: 13px; font-weight: 600; }
        #jellyfin-enhanced-panel .je-mth-preset-sub { margin-top: -6px; font-size: 12px; color: rgba(255,255,255,0.68); }
        #jellyfin-enhanced-panel .je-mth-admin { background: rgba(255,183,77,0.05); border-color: rgba(255,183,77,0.25); }
        #jellyfin-enhanced-panel .je-mth-pointers { list-style: none; margin: 0; padding: 0; border: 1px solid rgba(255,255,255,0.1); border-radius: 8px; }
        #jellyfin-enhanced-panel .je-mth-pointer { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
        #jellyfin-enhanced-panel .je-mth-pointers .je-mth-pointer { padding: 10px 12px; }
        #jellyfin-enhanced-panel .je-mth-pointers .je-mth-pointer + .je-mth-pointer { border-top: 1px solid rgba(255,255,255,0.08); }
        #jellyfin-enhanced-panel .je-mth-pointer .je-mth-hint { margin: 2px 0 0; }
        #jellyfin-enhanced-panel .je-mth-pointer-name { font-size: 14px; font-weight: 600; }
        #jellyfin-enhanced-panel .je-mth-strip { display: none; }
        /* The strip thumbnail: one mark per group where the followed sample shows it. */
        #jellyfin-enhanced-panel .je-mth-strip-thumb i { position: absolute; width: 8px; height: 4px; border-radius: 1px; background: #ccc; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-group="status"] { background: #ef5350; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-group="quality"] { background: #42a5f5; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-group="rating"] { background: #ffca28; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-group="ageRating"] { background: #ab47bc; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-group="language"] { background: #66bb6a; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-group="genre"] { background: #26a69a; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-group="custom"] { background: #90a4ae; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i:is([data-slot="tl"], [data-slot="top"]) { left: 2px; top: calc(2px + var(--je-mtp-n) * 5px); }
        #jellyfin-enhanced-panel .je-mth-strip-thumb[data-layout="bands"] i[data-slot="top"] { left: calc(2px + var(--je-mtp-n) * 9px); top: 2px; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb[data-layout="minimal"] i[data-slot="top"], #jellyfin-enhanced-panel .je-mth-strip-thumb i:is([data-slot="tr"], [data-slot="poster"]) { left: auto; right: 2px; top: calc(2px + var(--je-mtp-n) * 5px); }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-slot="bl"] { left: 2px; bottom: calc(2px + var(--je-mtp-n) * 5px); }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i:is([data-slot="br"], [data-slot="corner"]) { right: 2px; bottom: calc(2px + var(--je-mtp-n) * 5px); }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-slot="bottom"] { left: calc(2px + var(--je-mtp-n) * 9px); bottom: 2px; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-slot="caption"] { left: calc(var(--je-mtp-n) * 9px); bottom: -6px; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-slot="pill"] { left: calc(50% - 7px + (var(--je-mtp-n) - 1) * 4px); bottom: 3px; width: 6px; height: 6px; border-radius: 3px; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-slot="dots"] { left: 3px; bottom: 3px; width: 4px; height: 4px; border-radius: 50%; }
        /* Keyboard focus never lands under the rule form's sticky Add rule bar. */
        #jellyfin-enhanced-panel .je-panel-main:has(.je-mth[data-tab="rules"]) { scroll-padding-bottom: 72px; }
        #jellyfin-enhanced-panel .je-mth-live { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
        /* Narrow pane (phone, or a small window): one column, the preview
           collapses into a one-line strip under the tabs that expands on tap. */
        /* Phone: the panel's Back button sits on the Media Tags title row instead of a row of its own. */
        @media (max-width: 760px) {
            #jellyfin-enhanced-panel .je-panel-main:has(.je-pane.active[data-pane="media-tags"], .je-pane[data-pane="media-tags"].active) > .je-pane-back { position: sticky; top: 6px; z-index: 6; float: left; width: 40px; height: 40px; margin: 6px 0 -46px 0; }
            /* The section select above already names Media Tags: the title stays for screen readers; the tabs sit beside Back. */
            #jellyfin-enhanced-panel .je-pane[data-pane="media-tags"] .je-mth-top .je-pane-title { position: absolute; width: 1px; height: 1px; margin: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
            #jellyfin-enhanced-panel .je-pane[data-pane="media-tags"] .je-mth-tabs { margin-left: 50px; min-height: 44px; }
            /* The tab row stays at the top while a long tab scrolls; the preview strip sits under it. */
            #jellyfin-enhanced-panel .je-pane[data-pane="media-tags"] .je-mth-top { position: sticky; top: 0; z-index: 5; background: rgb(24, 24, 24); }
            #jellyfin-enhanced-panel .je-pane[data-pane="media-tags"] .je-mth-strip { top: 58px; }
        }
        @container je-mth (max-width: 679px) {
            #jellyfin-enhanced-panel .je-mth-top { gap: 0; }
            #jellyfin-enhanced-panel .je-mth-top .je-pane-title { margin: 2px 0 8px; font-size: 16px; }
            #jellyfin-enhanced-panel .je-mth-tabs { flex: 1 1 100%; display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 2px; }
            #jellyfin-enhanced-panel .je-mth-tab { justify-content: center; min-height: 44px; padding: 8px 2px 9px; font-size: 13px; min-width: 0; }
            #jellyfin-enhanced-panel .je-mth-tab-long, #jellyfin-enhanced-panel .je-mth-tab .je-mth-admin-chip { display: none; }
            #jellyfin-enhanced-panel .je-mth-tab-short { display: inline; overflow: hidden; text-overflow: ellipsis; }
            /* Icon over a short label; the admin section's icon is amber (its name says admin to screen readers). */
            #jellyfin-enhanced-panel .je-mth-tab { flex-direction: column; gap: 2px; padding: 6px 1px 8px; font-size: 12px; }
            #jellyfin-enhanced-panel .je-mth-tab-icon { font-size: 20px; }
            #jellyfin-enhanced-panel .je-mth-tab--admin .je-mth-tab-icon { color: #ffb74d; }
            #jellyfin-enhanced-panel .je-mth-body { grid-template-columns: minmax(0, 1fr); gap: 10px; }
            #jellyfin-enhanced-panel .je-mth-preview { grid-column: 1; grid-row: auto; position: static; display: none; }
            #jellyfin-enhanced-panel .je-mth-panels { grid-row: auto; }
            #jellyfin-enhanced-panel .je-mth.je-mth-strip-open .je-mth-preview { display: block; }
            #jellyfin-enhanced-panel .je-mth-strip { position: sticky; top: 0; z-index: 3; display: flex; align-items: center; gap: 10px; margin: 0 0 10px; padding: 4px 8px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.1); background: rgb(28, 28, 28); }
            #jellyfin-enhanced-panel .je-mth-strip-toggle { display: inline-flex; align-items: center; gap: 2px; flex-shrink: 0; min-height: 40px; padding: 0 8px 0 12px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.22); background: rgba(255,255,255,0.06); color: #fff; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
            #jellyfin-enhanced-panel .je-mth-strip-toggle[aria-expanded="true"] .material-icons { transform: rotate(180deg); }
            #jellyfin-enhanced-panel .je-mth-strip-thumb { position: relative; flex-shrink: 0; width: 28px; height: 42px; border-radius: 3px; background: #4a5160; }
            #jellyfin-enhanced-panel .je-mth-strip-thumb[data-shape="thumb"] { width: 48px; height: 27px; }
            #jellyfin-enhanced-panel .je-mth-strip-info { min-width: 0; flex: 1; font-size: 12px; line-height: 1.35; }
            #jellyfin-enhanced-panel .je-mth-strip-text { color: #fff; font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            #jellyfin-enhanced-panel .je-mth-strip-chips { color: rgba(255,255,255,0.75); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            #jellyfin-enhanced-panel .je-mth-tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
            #jellyfin-enhanced-panel .je-mth-tile { padding: 8px 2px 6px; }
            #jellyfin-enhanced-panel .je-mth-tile-name { font-size: 13px; }
            #jellyfin-enhanced-panel .je-mtp-view button { min-height: 44px; }
            #jellyfin-enhanced-panel .je-mth-switch-desc { -webkit-line-clamp: 3; }
            /* Phone reading size for help and descriptions (preview metadata stays small). */
            #jellyfin-enhanced-panel :is(.je-mth-hint, .je-mth-switch-desc, .je-mth-badge-desc, .je-tge-hint, .je-tge-summary) { font-size: 14px; line-height: 1.45; }
            #jellyfin-enhanced-panel .je-mth-presets { grid-template-columns: repeat(2, minmax(0, 1fr)); }
            #jellyfin-enhanced-panel .je-mth-pill, #jellyfin-enhanced-panel .je-mth-button, #jellyfin-enhanced-panel .je-mth-strip-toggle { min-height: 44px; }
            #jellyfin-enhanced-panel .je-mtp .je-mtp-view button { min-height: 44px; font-size: 13px; }
            #jellyfin-enhanced-panel .je-mth-density > .je-mth-pills { margin-left: 0; }
            #jellyfin-enhanced-panel .je-mth-pointer { flex-wrap: wrap; }
            #jellyfin-enhanced-panel .je-mth-badge { position: relative; display: block; }
            #jellyfin-enhanced-panel .je-mth-badge-sample { position: absolute; top: 10px; right: 12px; max-width: 40%; }
            #jellyfin-enhanced-panel .je-mth-badge-name { display: block; min-height: 22px; padding-right: 40%; }
            #jellyfin-enhanced-panel .je-mth-tabs { order: 2; }
        }
    `;
    internal.wireMediaTagsHub = function(ctx) {
      internal.mediaTagsHub?.dispose?.();
      const hub = document.getElementById("jeMediaTagsHub");
      if (!hub) return;
      JE.core.ui?.injectCss?.("je-media-tags-hub", HUB_CSS);
      hub.style.setProperty("--je-mth-accent", ctx.toggleAccentColor || "#00a4dc");
      hub.style.setProperty("--je-mth-box", ctx.presetBoxBackground || "rgba(255,255,255,0.04)");
      const touch = () => {
        try {
          ctx.resetAutoCloseTimer?.();
        } catch {
        }
      };
      const tablist = queryElement(hub, '[role="tablist"]');
      const tabs = queryElements(hub, '[role="tab"]');
      const live = queryElement(hub, "#jeMthLive");
      if (!tablist || !live) throw new TypeError("The Media Tags hub markup is incomplete");
      const stripToggle = queryElement(hub, "#jeMthStripToggle");
      const storeKey = `${TAB_STORE_PREFIX}${currentUserKey()}`;
      let disposed = false;
      let preview = null;
      let io = null;
      const cleanups = [bindKindLooksHub(hub, JE)];
      const announce = (message) => {
        live.textContent = "";
        setTimeout(() => {
          if (!disposed) live.textContent = message;
        }, 30);
      };
      const current = () => hub.dataset.tab || "layout";
      const syncFocusOfPreview = () => {
        if (!preview) return;
        const tab = current();
        let spot = null;
        if (tab === "badges") spot = "status";
        else if (tab === "groups") {
          const open = hub.querySelector('.je-tge-row .je-tge-expand[aria-expanded="true"]');
          const row = open?.closest(".je-tge-row");
          spot = row instanceof HTMLElement ? row.dataset.group || null : null;
        }
        preview.setSpotlight(spot);
        preview.follow(tab === "rules" ? "episode" : "movie");
      };
      const select = (id, opts = {}) => {
        const tab = tabs.find((candidate) => candidate.dataset.tab === id);
        if (!tab) return false;
        for (const other of tabs) {
          const on = other === tab;
          other.setAttribute("aria-selected", String(on));
          other.tabIndex = on ? 0 : -1;
          const panel = document.getElementById(`jeMthPanel-${other.dataset.tab}`);
          if (panel) panel.hidden = !on;
        }
        hub.dataset.tab = id;
        try {
          window.localStorage.setItem(storeKey, id);
        } catch {
        }
        if (id === "rules") internal.tagLooksPanel?.show?.();
        if (id === "colours") tiles.paint(hub, () => !disposed);
        syncFocusOfPreview();
        if (opts.focusTab) tab.focus();
        if (opts.focus) {
          const panel = document.getElementById(`jeMthPanel-${id}`);
          const heading = panel ? queryElement(panel, ".je-mth-card-title, .je-tge-title") : null;
          if (heading) {
            heading.tabIndex = -1;
            heading.focus();
          }
        }
        touch();
        return true;
      };
      tablist.addEventListener("click", (e) => {
        const tab = closestTarget(e, '[role="tab"]');
        if (tab) select(tab.dataset.tab || "layout");
      });
      for (const type of ["pointerover", "pointerdown", "focusin"]) {
        tablist.addEventListener(type, (e) => {
          if (closestTarget(e, '[data-tab="colours"]')) tiles.ask(hub);
        }, { passive: true });
      }
      tablist.addEventListener("keydown", (e) => {
        const index = tabs.findIndex((tab) => tab === document.activeElement);
        if (index < 0) return;
        let next = -1;
        const step = getComputedStyle(tablist).direction === "rtl" || tablist.closest("[dir]")?.getAttribute("dir") === "rtl" ? -1 : 1;
        if (e.key === "ArrowRight") next = (index + step + tabs.length) % tabs.length;
        else if (e.key === "ArrowLeft") next = (index - step + tabs.length) % tabs.length;
        else if (e.key === "Home") next = 0;
        else if (e.key === "End") next = tabs.length - 1;
        const target = tabs[next];
        if (next < 0 || !target) return;
        e.preventDefault();
        select(target.dataset.tab || "layout", { focusTab: true });
      });
      const layoutDesc = hub.querySelector("#jeMthLayoutDesc");
      const check = (name, value) => {
        hub.querySelectorAll(`input[name="${name}"]`).forEach((r) => {
          if (r instanceof HTMLInputElement) r.checked = r.value === value;
        });
      };
      const syncLayoutChoice = () => {
        if (disposed) return;
        const conf = layoutConf();
        check("jeTagLayout", conf.layout);
        check("jeTagDensity", conf.density);
        check("jeTagScale", conf.tagScale);
        check("jeTagGap", conf.tagGap);
        check("jeTagEdge", conf.edge);
        if (layoutDesc) layoutDesc.textContent = JE.t(`panel_settings_ui_tag_layout_${conf.layout}`);
        const off = queryElement(hub, "#jeMthBadgesOff");
        if (off) off.hidden = !!JE.currentSettings?.statusTagsEnabled;
      };
      document.addEventListener("je:tag-layout-changed", syncLayoutChoice);
      cleanups.push(() => document.removeEventListener("je:tag-layout-changed", syncLayoutChoice));
      const shapeMount = queryElement(hub, ".je-mth-shapes");
      const syncShapes = () => {
        if (disposed || !shapeMount) return;
        const active = document.activeElement;
        const row = active?.closest(".je-mth-shape");
        const focus = row instanceof HTMLElement && active instanceof HTMLElement ? {
          shape: row.dataset.shape,
          action: active.dataset.shapeAction,
          group: queryClosestData(active, "[data-shape-group]", "shapeGroup"),
          value: active.dataset.value
        } : null;
        shapeMount.innerHTML = shapesHtml();
        if (focus) {
          const selector = `[data-shape="${focus.shape}"] ${focus.group ? `[data-shape-group="${focus.group}"] ` : ""}[data-shape-action="${focus.action}"]${focus.value ? `[data-value="${focus.value}"]` : ""}`;
          focusElement(shapeMount.querySelector(selector), { preventScroll: true });
        }
      };
      function queryClosestData(el, selector, key) {
        const found = el.closest(selector);
        return found instanceof HTMLElement ? found.dataset[key] : void 0;
      }
      document.addEventListener("je:tag-layout-changed", syncShapes);
      cleanups.push(() => document.removeEventListener("je:tag-layout-changed", syncShapes));
      const editShape = (event) => {
        const control = closestTarget(event, "[data-shape-action]");
        const row = control?.closest("[data-shape]");
        if (!control || isDisabled(control) || !(row instanceof HTMLElement) || !shapeMount?.contains(row)) return;
        const action = control.dataset.shapeAction ?? "";
        if (event.type === "change" !== SHAPE_SELECTS.includes(action)) return;
        const L = layout();
        const shape = row.dataset.shape;
        if (shape !== "landscape" && shape !== "list") return;
        L.invalidateSettings();
        const shapes = L.readShapeOverrides(L.normalizeSettings().shapes);
        L.promoteLegacySettings(JE.currentSettings);
        let look = shapes[shape];
        const value = controlValue(control) ?? "";
        if (action === "enabled") {
          const on = control instanceof HTMLInputElement && control.checked;
          look = on ? L.readShapeOverrides(L.RECOMMENDED_SHAPES)[shape] : null;
          if (on) openShapes.add(shape);
        } else if (action === "recommended") look = L.readShapeOverrides(L.RECOMMENDED_SHAPES)[shape];
        else if (look) {
          const groupName = queryClosestData(control, "[data-shape-group]", "shapeGroup");
          const group = groupName && L.normalizeGroup(groupName);
          if (action === "layout" && isLayout(value)) {
            look.layout = value;
            look.slots = null;
          }
          if (action === "density") look.density = value;
          if (action === "tagScale" || action === "tagGap") {
            if (value) look[action] = value;
            else delete look[action];
          }
          if (action === "slot" && group) look.slots = { ...look.slots || {}, [group]: control.dataset.value ?? "" };
          if (action === "cap" && group) {
            const cap = L.resolveLayout({ shape }).caps[group];
            const next = stepCap(cap, Number(control.dataset.value));
            if (next === null) return;
            look.caps = { ...look.caps || {}, [group]: next };
          }
        }
        shapes[shape] = look;
        const wire = L.shapesToWire(shapes);
        if (wire && !isJson(wire)) throw new TypeError("Shape overrides are not JSON");
        JE.currentSettings.tagShapeOverrides = wire && isJson(wire) ? wire : { landscape: null, list: null };
        L.invalidateSettings();
        JE.saveUserSettings("settings.json", JE.currentSettings);
        JE.reinitializeTagLayout?.();
        preview?.follow(shape === "landscape" ? "episode" : "list");
        preview?.refresh();
        touch();
      };
      shapeMount?.addEventListener("toggle", (e) => {
        const more = e.target;
        if (!(more instanceof HTMLDetailsElement) || !more.matches("[data-shape-more]")) return;
        const shape = queryClosestData(more, "[data-shape]", "shape");
        if (!shape) return;
        if (more.open) openShapes.add(shape);
        else openShapes.delete(shape);
      }, true);
      shapeMount?.addEventListener("change", editShape);
      shapeMount?.addEventListener("click", editShape);
      hub.addEventListener("change", (e) => {
        const target = e.target;
        if (!(target instanceof Element)) return;
        const name = target instanceof HTMLInputElement ? target.name : "";
        if (name === "jeTagLayout" && layoutDesc) layoutDesc.textContent = JE.t(`panel_settings_ui_tag_layout_${controlValue(target)}`);
        if (target.id === "statusTagsToggle") syncLayoutChoice();
        preview?.refresh();
        if (BADGE_FAMILIES.some((f) => f.id === target.id)) {
          preview?.follow(["statusTagsScheduleToggle", "statusTagsSeriesStatusToggle"].includes(target.id) ? "series" : target.id === "statusTagsMilestonesToggle" ? "episode" : "movie");
        }
      });
      hub.addEventListener("click", (e) => {
        const target = targetElement(e);
        if (!target) return;
        const jump = closestTarget(e, "[data-je-jump]");
        if (jump) {
          const heading = queryElement(hub, `#${jump.dataset.jeJump}`);
          if (heading) {
            heading.tabIndex = -1;
            heading.scrollIntoView?.({ block: "start" });
            heading.focus({ preventScroll: true });
          }
          return;
        }
        const goto = closestTarget(e, "[data-je-goto]");
        const gotoGroup = goto?.dataset.jeGoto;
        if (gotoGroup?.startsWith("groups:")) {
          const group = gotoGroup.slice(7);
          select("groups");
          const row = hub.querySelector(`.je-tge-row[data-group="${group}"]`);
          const expand = row ? queryElement(row, ".je-tge-expand") : null;
          if (expand?.getAttribute("aria-expanded") !== "true") expand?.click();
          expand?.focus();
          expand?.scrollIntoView?.({ block: "nearest" });
          return;
        }
        if (target.closest("[data-je-config-link]")) {
          ctx.closePanel?.();
          return;
        }
        if (target.closest(".je-tge-expand, .je-tge-move")) syncFocusOfPreview();
        if (target.closest('button, input, [role="tab"]')) preview?.refresh();
      });
      const stopPortable = internal.wireTagPortable?.(hub, ctx, { announce });
      if (typeof stopPortable === "function") cleanups.push(stopPortable);
      stripToggle?.addEventListener("click", () => {
        const open = stripToggle.getAttribute("aria-expanded") !== "true";
        stripToggle.setAttribute("aria-expanded", String(open));
        hub.classList.toggle("je-mth-strip-open", open);
        touch();
      });
      const mount = queryElement(hub, "#jeMthPreview");
      const build = () => {
        if (preview || disposed || !mount) return;
        preview = internal.createTagPreview?.(mount, { strip: queryElement(hub, "#jeMthStrip"), touch }) || null;
        syncFocusOfPreview();
      };
      if (mount && typeof window.IntersectionObserver === "function") {
        io = new window.IntersectionObserver((entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            io?.disconnect();
            io = null;
            build();
          }
        });
        io.observe(hub);
      } else {
        build();
      }
      const searchIndex = () => hubSearchIndex(hub, JE.t("common_media_tags"), (tab) => t(vocab().tab[tab]));
      const reveal = (el) => {
        const panelEl = el.closest('[role="tabpanel"]');
        const panel = panelEl instanceof HTMLElement ? panelEl : null;
        const tabId = panel?.dataset.tab || "layout";
        const focusKey = el.dataset.jeFocusKey || "";
        const elId = el.id;
        const ruleId = queryClosestData(el, "[data-je-rule-id]", "jeRuleId") || "";
        const inLocks = !!el.closest(".je-tag-looks-locks");
        const bodyEl = el.closest(".je-tge-body");
        const body = bodyEl instanceof HTMLElement ? bodyEl : null;
        if (panel) select(tabId);
        if (body?.hidden) {
          const expand = body.closest(".je-tge-row")?.querySelector(".je-tge-expand");
          if (expand instanceof HTMLElement) expand.click();
        }
        const locksToggle = inLocks ? queryElement(hub, ".je-tag-looks-locks-toggle") : null;
        if (locksToggle && locksToggle.getAttribute("aria-expanded") === "false" && locksToggle.offsetParent !== null) locksToggle.click();
        const byData = (attr, value) => queryElements(hub, `[${attr}]`).find((node) => node.getAttribute(attr) === value) || null;
        const byId = elId ? document.getElementById(elId) : null;
        const panelNow = document.getElementById(`jeMthPanel-${tabId}`);
        let target = el.isConnected ? el : focusKey && byData("data-je-focus-key", focusKey) || (byId && hub.contains(byId) ? byId : null) || ruleId && byData("data-je-rule-id", ruleId) || (panelNow ? queryElement(panelNow, ".je-mth-card-title, .je-tge-title") : null) || tabs.find((tab) => tab.dataset.tab === tabId) || el;
        const closed = target.closest("details:not([open])");
        if (closed instanceof HTMLDetailsElement) closed.open = true;
        if (target !== el && !target.matches("button, input, select, a[href], [tabindex]")) target.tabIndex = -1;
        if (target.matches('[role="group"], [role="radiogroup"]')) {
          target = queryElement(target, "input:checked, button:not(:disabled), input:not(:disabled)") || target;
        }
        if (isDisabled(target)) {
          target = (target.parentElement ? queryElement(target.parentElement, "button:not(:disabled), input:not(:disabled), select:not(:disabled)") : null) || target;
        }
        target.scrollIntoView?.({ block: "center" });
        target.focus({ preventScroll: true });
      };
      const unregister = ctx.registerSearch?.(hubSearchProvider(searchIndex, reveal));
      if (typeof unregister === "function") cleanups.push(unregister);
      let initial = "layout";
      try {
        initial = window.localStorage.getItem(storeKey) || "layout";
      } catch {
      }
      if (!select(initial)) select("layout");
      cleanups.push(markWithoutHas(hub, JE.core.ui?.injectCss), () => JE.core.ui?.removeCss?.("je-media-tags-hub"));
      const dispose = () => {
        if (disposed) return;
        disposed = true;
        io?.disconnect();
        io = null;
        preview?.dispose();
        preview = null;
        for (let cleanup = cleanups.pop(); cleanup; cleanup = cleanups.pop()) cleanup();
        if (internal.mediaTagsHub === api) internal.mediaTagsHub = null;
      };
      let behind = false;
      const follow = () => {
        if (disposed) return;
        behind = !hub.isConnected;
        if (behind) return;
        layout().invalidateSettings();
        takeOver(hub, buildMediaTagsHubHtml(ctx), String(JE.currentSettings.qualityTagsPreferredAudioLanguage || ""));
        internal.tagGroupEditor?.followLanguages();
        document.dispatchEvent(new CustomEvent("je:tag-layout-changed"));
        preview?.refresh();
      };
      ctx.onShowAgain?.(() => {
        if (behind) follow();
      });
      const api = {
        follow,
        openTab: (id, opts) => select(id, opts),
        announce,
        refreshPreview: () => preview?.refresh(),
        hasPreview: () => !!preview,
        searchIndex,
        reveal,
        dispose
      };
      internal.mediaTagsHub = api;
      ctx.onClose?.(dispose);
    };
  }
  installUiPanelMediaTags(panelHost());
})();
})();
//# sourceMappingURL=ui-panel-media-tags.js.map
