(() => {
"use strict";
(() => {
  // client/src/features/media-tags/host.ts
  function settingsUi(JE) {
    return JE.internals?.enhancedUi;
  }

  // client/src/features/media-tags/admin/host.ts
  var host = () => window;
  function adminBridge() {
    const JE = host().JellyfinEnhanced;
    if (!JE) throw new TypeError("Jellyfin Enhanced must load before the Media Tags admin tab");
    return JE;
  }
  function adminTagsApi(JE) {
    const facade = JE.adminTags;
    return facade && isCore(facade) ? facade : null;
  }
  function isCore(facade) {
    return typeof facade.registerSection === "function" && typeof facade.fmt === "function" && Array.isArray(facade.sections);
  }

  // client/src/features/media-tags/settings/ui-panel-tag-kinds.ts
  var FIELDS = ["opacity", "scale"];
  var FIELD_ATTR = "data-je-kind-field";
  var isField = (value) => value === "opacity" || value === "scale";
  var same = (a, b) => FIELDS.every((field) => a[field] === b[field]);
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
  function valueHtml(L, text, field, value, name, esc) {
    const { min, max, step } = L.KIND_LOOK_LIMITS[field];
    const attrs = `min="${Number(min)}" max="${Number(max)}" step="${Number(step)}" value="${Math.round(value)}" ${FIELD_ATTR}="${field}" aria-label="${esc(text.field(name, field))}"`;
    return `<span class="je-kind-looks-value"><span aria-hidden="true">${esc(field === "opacity" ? text.opacity : text.size)}</span><input type="range" ${attrs}><span class="je-kind-looks-percent"><input type="number" inputmode="numeric" ${attrs}><span aria-hidden="true">%</span></span></span>`;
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
    const valuesNow = () => JSON.stringify(ids.map(source.shown()).map((look) => FIELDS.map((field) => look[field])));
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
      return `<div class="je-kind-looks-row" role="group" aria-label="${esc(name)}" data-je-kind="${esc(id)}"><span>${esc(name)}</span>${FIELDS.map((field) => valueHtml(L, text, field, look[field], name, esc)).join("")}${reset}</div>`;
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
        const field = input.getAttribute(FIELD_ATTR);
        const id = input.closest("[data-je-kind]")?.getAttribute("data-je-kind");
        if (isField(field) && input !== document.activeElement) input.value = String((id ? shown(id) : all)[field]);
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
      const field = input.getAttribute(FIELD_ATTR);
      const id = input.closest("[data-je-kind]")?.getAttribute("data-je-kind");
      if (!isField(field) || id === null || id === void 0 || !Number.isFinite(input.valueAsNumber)) return;
      const { min, max } = L.KIND_LOOK_LIMITS[field];
      const value = Math.min(max, Math.max(min, Math.round(input.valueAsNumber)));
      const final = e.type === "change";
      if (final && String(value) !== input.value) input.value = String(value);
      input.closest(".je-kind-looks-value")?.querySelectorAll(`input[${FIELD_ATTR}]`).forEach((other) => {
        if (other !== input) other.value = String(value);
      });
      const changed = id ? [id] : ids.filter((kind) => !listed.has(kind));
      if (!id) all = { ...all, [field]: value };
      update((own2) => ({ ...own2, ...Object.fromEntries(changed.map((kind) => [kind, { ...own2[kind], [field]: value }])) }), final);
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
      update((own2) => {
        const rest = Object.fromEntries(Object.entries(own2).filter(([kind]) => kind !== id));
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

  // client/src/features/media-tags/admin/dom.ts
  function isDisabled(el) {
    return el instanceof HTMLButtonElement || el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement ? el.disabled : false;
  }
  function find(scope, selector) {
    const el = scope?.querySelector(selector);
    return el instanceof HTMLElement ? el : null;
  }
  function findAs(scope, selector, type) {
    const el = scope?.querySelector(selector);
    return el instanceof type ? el : null;
  }
  function allAs(scope, selector, type) {
    return scope ? Array.from(scope.querySelectorAll(selector)).filter((el) => el instanceof type) : [];
  }
  function closest(event, selector) {
    const target = event.target;
    const el = target instanceof Element ? target.closest(selector) : null;
    return el instanceof HTMLElement ? el : null;
  }
  function focus(el, options) {
    if (el instanceof HTMLElement) el.focus(options);
  }

  // client/src/features/media-tags/admin/format.ts
  function word(table, key) {
    return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : void 0;
  }

  // client/src/features/media-tags/admin/values.ts
  function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  function pick(obj, key) {
    if (!isObject(obj)) return void 0;
    const own2 = Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : void 0;
    if (own2 !== void 0 && own2 !== null) return own2;
    const pascal2 = key.charAt(0).toUpperCase() + key.slice(1);
    const other = Object.prototype.hasOwnProperty.call(obj, pascal2) ? obj[pascal2] : void 0;
    return other !== void 0 && other !== null ? other : void 0;
  }
  function own(table, key) {
    return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : void 0;
  }
  var list = (value) => Array.isArray(value) ? value : [];

  // client/src/features/media-tags/admin/sections/install.ts
  function installSection(register) {
    const JE = adminBridge();
    const A = adminTagsApi(JE);
    if (A) register(A, JE);
  }

  // client/src/features/media-tags/admin/sections/layout.ts
  /*! Lexical index of this module's declarations, in the order Shared/MediaTags/MediaTagsPageFields.cs (the field
   *  patch's allowlist), Features/Admin/Services/WhatsNewService.cs and scripts/generate_config_flag_groups.py read them
   *  from the generated file. Not code: tests/frontend/features/media-tags/admin/admin-tags-rewrite.test.mjs keeps it equal
   *  to the sections this module registers and to what those readers found in the JavaScript module.
  registerSection({
      tab: 'layout',
      title: 'Default look',
          { id: 'tagLayout', key: 'TagLayout', type: 'custom', label: 'Default layout' },
          { id: 'tagLabelDensity', key: 'TagLabelDensity', type: 'pills', label: 'Label density' },
          { id: 'tagScale', key: 'TagScale', type: 'pills', label: 'Tag size' },
          { id: 'tagGap', key: 'TagGap', type: 'pills', label: 'Gap' },
          { id: 'tagEdgeSpacing', key: 'TagEdgeSpacing', type: 'pills', label: 'Edge spacing' },
          { id: 'tagKindLooks', key: 'TagKindLooks', type: 'custom', label: 'Size and opacity per tag' },
      tab: 'layout',
      title: 'Group placement',
      writes: ['TagLayouts', 'TagGroupOrder', 'TagGroupCaps'],
          { id: 'qualityTagsPosition', key: 'QualityTagsPosition', type: 'custom', label: 'Quality position' },
          { id: 'genreTagsPosition', key: 'GenreTagsPosition', type: 'custom', label: 'Genre position' },
          { id: 'languageTagsPosition', key: 'LanguageTagsPosition', type: 'custom', label: 'Language position' },
          { id: 'ratingTagsPosition', key: 'RatingTagsPosition', type: 'custom', label: 'Rating position' },
          { id: 'ageRatingTagsPosition', key: 'AgeRatingTagsPosition', type: 'custom', label: 'Age rating position' },
          { id: 'statusTagsPosition', key: 'StatusTagsPosition', type: 'custom', label: 'Status position' },
          { id: 'awardsTagsPosition', key: 'AwardsTagsPosition', type: 'custom', label: 'Awards position' },
          { id: 'logoTagsPosition', key: 'LogoTagsPosition', type: 'custom', label: 'Logos position' },
          { id: 'customTagsPosition', key: 'CustomTagsPosition', type: 'custom', label: 'Custom position' },
  registerSection({
  registerSection({
      tab: 'layout',
      title: 'Card shapes',
          { id: 'tagShapeLandscapeDefault', key: 'TagShapeOverrides', type: 'custom', label: 'Episode thumbnails' },
          { id: 'tagShapeListDefault', key: 'TagShapeOverrides', type: 'custom', label: 'List rows' },
  registerSection({
      tab: 'layout',
      title: 'Display',
          { id: 'tagsHideOnHover', key: 'TagsHideOnHover', type: 'switch', label: 'Hide tags on hover' },
          { id: 'disableTagsOnSearchPage', key: 'DisableTagsOnSearchPage', type: 'switch', label: 'No tags on the search page' },
  */
  var LAYOUTS = ["corners", "bands", "caption", "summary", "minimal"];
  var ANCHORS = ["tl", "tc", "tr", "ml", "c", "mr", "bl", "bc", "br"];
  var pascal = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  var layoutOf = (value) => LAYOUTS.find((l) => l === value);
  var SHAPE_FIELDS = [["landscape", "tagShapeLandscapeDefault"], ["list", "tagShapeListDefault"]];
  var shapeOf = (value) => SHAPE_FIELDS.find(([s]) => s === value)?.[0];
  var SHAPE_CAP_POLICY = { capAll: true };
  function wireLook(look) {
    const caps = look.caps ? Object.fromEntries(Object.entries(look.caps).filter((e) => e[1] !== void 0).map(([g, n]) => [pascal(g), n])) : null;
    return {
      Layout: look.layout || null,
      Density: look.density || null,
      ...look.tagScale ? { TagScale: look.tagScale } : {},
      ...look.tagGap ? { TagGap: look.tagGap } : {},
      Slots: look.slots ? Object.entries(look.slots).filter((e) => e[1] !== void 0).map(([group, slot]) => ({ group, slot })) : null,
      Caps: caps
    };
  }
  function anchorKeys(e) {
    const cell = closest(e, ".je-ta-anchors [data-slot]");
    if (!cell || e.altKey || e.ctrlKey || e.metaKey) return;
    const cells = allAs(cell.closest(".je-ta-anchors"), "[data-slot]", HTMLElement);
    const at = cells.indexOf(cell);
    const step = own({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }, e.key);
    const next = step ? cells[Math.min(cells.length - 1, Math.max(0, at + step))] : e.key === "Home" ? cells[0] : e.key === "End" ? cells[cells.length - 1] : null;
    if (!next) return;
    e.preventDefault();
    cells.forEach((c) => {
      c.tabIndex = c === next ? 0 : -1;
    });
    next.focus();
  }
  installSection((A, JE) => {
    const L = () => {
      const layout = JE.core.tagLayout;
      if (!layout) throw new TypeError("core/tag-layout.js must load before the Media Tags tab");
      return layout;
    };
    const editorData = () => settingsUi(JE)?.tagGroupEditorData || null;
    const groupName = (g) => A.fmt(word(A.WORDS.group, `${g === "ageRating" ? "age_rating" : g}`));
    const enabledKey = (g) => `${g === "logos" ? "Logo" : pascal(g)}TagsEnabled`;
    const offFor = (g) => g === "awards" ? "Off for everyone" : "Off for new users";
    const slotWord = (layout, slot) => A.fmt(slot === "off" ? "Hidden" : word(A.WORDS.slot, `${layout}_${slot}`));
    function readState(c) {
      const layout = layoutOf(String(c.TagLayout || "").toLowerCase()) || "corners";
      const groups = L().DEFAULT_ORDER;
      let order = null;
      if (Array.isArray(c.TagGroupOrder)) {
        const seen = [];
        for (const g of c.TagGroupOrder) {
          const id = L().normalizeGroup(g);
          if (id && !seen.includes(id)) seen.push(id);
        }
        if (seen.length) order = seen.concat(groups.filter((g) => !seen.includes(g)));
      }
      const caps = {};
      for (const g of groups) {
        const raw = pick(c.TagGroupCaps, g);
        const n = Number(raw);
        if (raw !== void 0 && Number.isFinite(n)) caps[g] = Math.max(0, Math.min(L().MAX_CAP, Math.round(n)));
      }
      const profiles = { corners: {}, bands: {}, caption: {}, summary: {}, minimal: {} };
      for (const name of LAYOUTS) {
        const profile = {};
        const entries = pick(pick(c.TagLayouts, name), "groups");
        for (const entry of list(entries)) {
          const g = L().normalizeGroup(pick(entry, "group"));
          const slot = String(pick(entry, "slot") || "").toLowerCase();
          if (!g || profile[g] || !L().LAYOUT_SLOTS[name].includes(slot) || slot === "dots" && g !== "quality") continue;
          if (name === "corners" && slot !== "off") continue;
          profile[g] = slot;
        }
        profiles[name] = profile;
      }
      return { layout, order, caps, profiles };
    }
    function writeState(state) {
      const caps = {};
      for (const [g, n] of Object.entries(state.caps)) if (n !== void 0) caps[pascal(g)] = n;
      const layouts = {};
      let anyProfile = false;
      for (const name of LAYOUTS) {
        const groups = Object.entries(state.profiles[name]).filter((e) => e[1] !== void 0).map(([g, slot]) => ({ Group: g, Slot: slot }));
        layouts[pascal(name)] = groups.length ? { Groups: groups } : null;
        if (groups.length) anyProfile = true;
      }
      return {
        TagGroupOrder: state.order ? state.order.slice() : null,
        TagGroupCaps: Object.keys(caps).length ? caps : null,
        TagLayouts: anyProfile ? layouts : null
      };
    }
    function slotOf(c, state, name, g) {
      const picked = state.profiles[name][g];
      if (picked) return picked;
      if (name === "corners") return own(L().POSITION_TO_SLOT, String(c[L().POSITION_SETTINGS[g].pluginKey])) || "tl";
      return L().DEFAULT_PROFILES[name][g] || "";
    }
    function capOf(g, state, config) {
      if (L().singleChipGroup(g, config)) return 1;
      const cap = state.caps[g];
      return cap !== void 0 && Number.isFinite(cap) ? cap : L().DEFAULT_CAPS[g];
    }
    function slotPickerHtml(ctx, layout, g, slot, name, id) {
      const label = ctx.esc(A.fmt("{group} position", { group: name }));
      if (layout === "corners") {
        const anchors = ANCHORS.map((a) => {
          const text = A.fmt(word(A.WORDS.slot, `corners_${a}`));
          return `<button type="button" class="je-ta-anchor" data-slot="${a}" aria-pressed="${slot === a}" tabindex="${slot === a ? 0 : -1}" aria-label="${ctx.esc(A.fmt("{group}: {slot}", { group: name, slot: text }))}">${ctx.esc(text)}</button>`;
        }).join("");
        return `<span class="je-ta-anchors" role="group"${id ? ` id="${ctx.esc(id)}"` : ""} aria-label="${label}">${anchors}<button type="button" class="je-ta-pill je-ta-anchor-off" data-slot="off" aria-pressed="${slot === "off"}" tabindex="${slot === "off" ? 0 : -1}">${ctx.tx("Hidden")}</button></span>`;
      }
      return `<span class="je-ta-pills" role="group" aria-label="${label}">${L().LAYOUT_SLOTS[layout].filter((s) => s !== "dots" || g === "quality").map((s) => `<button type="button" class="je-ta-pill" data-slot="${ctx.esc(s)}" aria-pressed="${slot === s}">${ctx.esc(slotWord(layout, s))}</button>`).join("")}</span>`;
    }
    function capHtml(ctx, g, cap, name, meta = editorData()?.GROUP_META[g] || {}) {
      const data = editorData();
      const stepCap = data ? data.stepCap : () => null;
      return `<span class="je-ta-lrow-cap" role="group" aria-label="${ctx.esc(A.fmt("{group} limit", { group: name }))}">${ctx.tx("Show up to")}
                <button type="button" class="je-ta-icon-btn" data-act="cap" data-dir="-1" aria-label="${ctx.esc(A.fmt("Fewer {group} tags", { group: name }))}" ${stepCap(cap, -1, meta) === null ? "disabled" : ""}><span class="material-icons" aria-hidden="true">remove</span></button>
                <output aria-live="polite">${cap === 0 ? ctx.tx("All") : Number(cap)}</output>
                <button type="button" class="je-ta-icon-btn" data-act="cap" data-dir="1" aria-label="${ctx.esc(A.fmt("More {group} tags", { group: name }))}" ${stepCap(cap, 1, meta) === null ? "disabled" : ""}><span class="material-icons" aria-hidden="true">add</span></button>
            </span>`;
    }
    function rowSummary(layout, slot, cap, fixed) {
      const where = slotWord(layout, slot);
      if (slot === "off" || fixed) return where;
      return A.fmt(cap === 0 ? "{where} · all tags" : "{where} · up to {cap}", { where, cap: String(cap) });
    }
    function kindText() {
      const readable = (id) => id.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
      return {
        caption: A.fmt("Make one kind of tag bigger, smaller or more transparent without changing the others. 100% is the usual look; Tag size above still applies to every tag. All tags sets every tag not listed under it. Users can set their own."),
        opacity: A.fmt("Opacity"),
        size: A.fmt("Size"),
        all: A.fmt("All tags"),
        add: A.fmt("Add a tag…"),
        resetAll: A.fmt("Reset all"),
        name: (kind) => A.fmt((kind.group === "quality" ? word(A.WORDS.kind, kind.id) : word(A.WORDS.group, kind.group === "ageRating" ? "age_rating" : kind.group)) ?? readable(kind.id)),
        field: (name, field) => A.fmt(field === "opacity" ? "{kind} opacity (%)" : "{kind} size (%)", { kind: name }),
        reset: (name) => A.fmt("Reset {kind}", { kind: name })
      };
    }
    function kindShown(ctx) {
      const looks = L().readKindLooks(ctx.config.TagKindLooks);
      const { opacity, scale } = L().KIND_LOOK_LIMITS;
      return (kind) => ({ opacity: looks[kind]?.opacity ?? opacity.fallback, scale: looks[kind]?.scale ?? scale.fallback });
    }
    const kindLists = /* @__PURE__ */ new WeakMap();
    const openGroups = /* @__PURE__ */ new WeakMap();
    const groupSettingsLink = (ctx, g, name) => `<a class="je-ta-link je-ta-crosslink" href="#" data-je-goto="groups:${g}"><span class="je-ta-link-text">${ctx.esc(A.fmt("{group} settings (Groups)", { group: name }))}</span><span class="material-icons" aria-hidden="true">arrow_forward</span></a>`;
    function rowHtml(ctx, state, g, index, count) {
      const c = ctx.config;
      const name = groupName(g);
      const cap = capOf(g, state, c);
      const slot = slotOf(c, state, state.layout, g);
      const off = c[enabledKey(g)] !== true;
      const slots = slotPickerHtml(ctx, state.layout, g, slot, name, L().POSITION_SETTINGS[g].userKey);
      const fixed = L().singleChipGroup(g, c);
      const summary = rowSummary(state.layout, slot, cap, fixed);
      const open = openGroups.get(ctx) === g;
      return `<li class="je-ta-lrow" data-group="${g}" data-off="${off}" data-open="${open}" data-je-anchor="placement-${g}">
            <span class="je-ta-lrow-move">
                <button type="button" class="je-ta-icon-btn" data-act="move" data-dir="-1" aria-label="${ctx.esc(A.fmt("Move {name} up", { name }))}" ${index === 0 ? "disabled" : ""}><span class="material-icons" aria-hidden="true">arrow_upward</span></button>
                <button type="button" class="je-ta-icon-btn" data-act="move" data-dir="1" aria-label="${ctx.esc(A.fmt("Move {name} down", { name }))}" ${index === count - 1 ? "disabled" : ""}><span class="material-icons" aria-hidden="true">arrow_downward</span></button>
            </span>
            <span class="je-ta-lrow-name">${ctx.esc(name)}${off ? `<small>${ctx.tx(offFor(g))}</small>` : ""}</span>
            <span class="je-ta-lrow-sum">${ctx.esc(summary)}</span>
            <button type="button" class="je-ta-button je-ta-lrow-open" data-act="open" data-dir="0" aria-expanded="${open}" aria-controls="jeTaLrow-${g}" aria-label="${ctx.esc(A.fmt("Edit {group} position and limit", { group: name }))}">${ctx.tx("Edit")}<span class="material-icons" aria-hidden="true">expand_more</span></button>
            <span class="je-ta-lrow-detail" id="jeTaLrow-${g}" ${open ? "" : "hidden"}>
            <span class="je-ta-lrow-slots">${slots}</span>
            ${fixed ? "" : capHtml(ctx, g, cap, name)}
            ${groupSettingsLink(ctx, g, name)}
            </span>
        </li>`;
    }
    A.registerSection({
      id: "layout-look",
      tab: "layout",
      order: 10,
      title: "Default look",
      hint: "Where the tags sit on a poster, and how long their labels are.",
      fields: [
        { id: "tagLayout", key: "TagLayout", type: "custom", label: "Default layout" },
        { id: "tagLabelDensity", key: "TagLabelDensity", type: "pills", label: "Label density", desc: "Compact shortens quality labels (DV, Atmos) and hides the critic score next to a community score.", options: [["full", "Full"], ["compact", "Compact"]], read: (v) => String(v || "").toLowerCase() === "compact" ? "compact" : "full" },
        // Size, gap and edge as the hub shows them: a row of choices with its help line.
        { id: "tagScale", key: "TagScale", type: "pills", label: "Tag size", desc: "Scale tag text, icons and padding on web and native posters.", options: [["smaller", "=85%"], ["default", "=100%"], ["larger", "=115%"], ["largest", "=130%"]] },
        { id: "tagGap", key: "TagGap", type: "pills", label: "Gap", desc: "Adjust spacing between tags in stacks, rows, bands and captions.", options: [["tight", "=Tight"], ["default", "=Default"], ["roomy", "=Roomy"]] },
        { id: "tagEdgeSpacing", key: "TagEdgeSpacing", type: "pills", label: "Edge spacing", desc: "How close the Corners layout puts tags to the poster edge. Flush tags touch the edge and follow the poster's rounded corners.", options: [["default", "=Default"], ["tight", "=Tight"], ["flush", "=Flush"]] },
        // Per kind of tag, under the sizes above (drawn by render: a table, not one control).
        { id: "tagKindLooks", key: "TagKindLooks", type: "custom", label: "Size and opacity per tag" }
      ],
      render(ctx, body) {
        const card = body.closest(".je-ta-card");
        const tiles = document.createElement("div");
        tiles.innerHTML = `<span class="je-ta-label" id="tagLayoutLabel">${ctx.tx("Default layout")}</span>
                <div class="je-ta-tiles" role="radiogroup" id="tagLayout" data-je-setting-id="tagLayout" aria-labelledby="tagLayoutLabel" aria-describedby="tagLayoutDesc">${LAYOUTS.map((id) => `
                    <label class="je-ta-tile"><input type="radio" name="jeTaLayout" value="${id}"><span class="je-ta-tile-art" data-layout="${id}" aria-hidden="true"><i></i><i></i><i></i><i></i></span><span class="je-ta-tile-name">${ctx.tx(word(A.WORDS.layout, id))}</span></label>`).join("")}</div>
                <p class="je-ta-hint" id="tagLayoutDesc" aria-live="polite" style="margin-top:8px"></p>`;
        card?.querySelector(".je-ta-hint")?.after(tiles);
        tiles.addEventListener("change", (e) => {
          const input = e.target;
          if (input instanceof HTMLInputElement && input.name === "jeTaLayout") ctx.set("TagLayout", input.value);
        });
        JE.core.ui.injectCss("je-kind-looks", KIND_LOOKS_CSS);
        const kinds = document.createElement("div");
        kinds.className = "je-ta-field je-ta-field--block";
        kinds.dataset.fieldRow = "tagKindLooks";
        kinds.dataset.jeSettingId = "tagKindLooks";
        kinds.innerHTML = `<span class="je-ta-switch-text"><span class="je-ta-switch-name" id="tagKindLooksLabel" data-je-label>${ctx.tx("Size and opacity per tag")}</span></span><div></div>`;
        body.append(kinds);
        const { opacity, scale } = L().KIND_LOOK_LIMITS;
        const usual = { opacity: opacity.fallback, scale: scale.fallback };
        const mount = kinds.querySelector("div");
        if (mount) kindLists.set(body, mountKindLooks(mount, L(), kindText(), (s) => ctx.esc(s), {
          shown: () => kindShown(ctx),
          inherited: () => usual,
          update(change, final) {
            if (!final) return;
            const next = L().kindLooksToWire(change(L().readKindLooks(ctx.config.TagKindLooks))).filter((e) => (e.opacity ?? usual.opacity) !== usual.opacity || (e.scale ?? usual.scale) !== usual.scale);
            ctx.set("TagKindLooks", next.length ? next.map((e) => ({ Kind: e.kind, ...e.opacity === void 0 ? {} : { Opacity: e.opacity }, ...e.scale === void 0 ? {} : { Scale: e.scale } })) : null);
          }
        }));
      },
      refresh(ctx, body) {
        if (body) kindLists.get(body)?.sync();
        const layout = readState(ctx.config).layout;
        allAs(ctx.root, 'input[name="jeTaLayout"]', HTMLInputElement).forEach((r) => {
          r.checked = r.value === layout;
        });
        const desc = ctx.root.querySelector("#tagLayoutDesc");
        if (desc) desc.textContent = word(A.WORDS.layoutName, layout) ?? "";
      }
    });
    function focusSelector(el) {
      const row = el.closest(".je-ta-lrow");
      const g = row instanceof HTMLElement ? row.dataset.group : void 0;
      if (!g) return null;
      const ownSelector = el.dataset.slot ? `[data-slot="${el.dataset.slot}"]` : el.dataset.act ? `[data-act="${el.dataset.act}"][data-dir="${el.dataset.dir}"]` : null;
      return ownSelector && `.je-ta-lrow[data-group="${g}"] ${ownSelector}`;
    }
    const groupsSection = {
      id: "layout-groups",
      tab: "layout",
      order: 20,
      title: "Group placement",
      hint: "Higher groups win when space is short and stack nearest the edge. The limit is how many chips a group shows.",
      writes: ["TagLayouts", "TagGroupOrder", "TagGroupCaps"],
      fields: [
        { id: "qualityTagsPosition", key: "QualityTagsPosition", type: "custom", label: "Quality position" },
        { id: "genreTagsPosition", key: "GenreTagsPosition", type: "custom", label: "Genre position" },
        { id: "languageTagsPosition", key: "LanguageTagsPosition", type: "custom", label: "Language position" },
        { id: "ratingTagsPosition", key: "RatingTagsPosition", type: "custom", label: "Rating position" },
        { id: "ageRatingTagsPosition", key: "AgeRatingTagsPosition", type: "custom", label: "Age rating position" },
        { id: "statusTagsPosition", key: "StatusTagsPosition", type: "custom", label: "Status position" },
        { id: "awardsTagsPosition", key: "AwardsTagsPosition", type: "custom", label: "Awards position" },
        { id: "logoTagsPosition", key: "LogoTagsPosition", type: "custom", label: "Logos position" },
        { id: "customTagsPosition", key: "CustomTagsPosition", type: "custom", label: "Custom position" }
      ],
      render(ctx, body) {
        body.innerHTML = `<p class="je-ta-hint" data-layout-note></p><button type="button" class="je-ta-button je-ta-reorder" data-reorder aria-pressed="false"><span class="material-icons" aria-hidden="true">swap_vert</span><span>${ctx.tx("Reorder groups")}</span></button><ol class="je-ta-lrows" id="tagGroupAdminRows"></ol>`;
        const reorder = find(body, "[data-reorder]");
        reorder?.addEventListener("click", () => {
          const on = !body.classList.contains("je-ta-reordering");
          body.classList.toggle("je-ta-reordering", on);
          reorder.setAttribute("aria-pressed", String(on));
          if (reorder.lastElementChild) reorder.lastElementChild.textContent = A.fmt(on ? "Finish reordering" : "Reorder groups");
        });
        body.addEventListener("keydown", anchorKeys);
        body.addEventListener("click", (e) => {
          const button = closest(e, "button");
          const row = button?.closest(".je-ta-lrow");
          if (!button || !(row instanceof HTMLElement) || isDisabled(button)) return;
          const g = L().normalizeGroup(row.dataset.group || "");
          if (!g) return;
          const c = ctx.config;
          const state = readState(c);
          const values = {};
          let keep = "";
          if (button.dataset.act === "open") {
            openGroups.set(ctx, openGroups.get(ctx) === g ? null : g);
            groupsSection.refresh?.(ctx, body);
            find(ctx.root, `#tagGroupAdminRows .je-ta-lrow[data-group="${g}"] [data-act="open"]`)?.focus();
            return;
          }
          if (button.dataset.act === "move") {
            const order = state.order ? state.order.slice() : L().DEFAULT_ORDER.slice();
            const from = order.indexOf(g);
            const to = from + Number(button.dataset.dir);
            if (to < 0 || to >= order.length) return;
            order.splice(to, 0, ...order.splice(from, 1));
            state.order = order;
            keep = `[data-act="move"][data-dir="${button.dataset.dir}"]`;
            ctx.announce(A.fmt("{name} moved to position {n}", { name: groupName(g), n: to + 1 }));
          } else if (button.dataset.act === "cap") {
            const data = editorData();
            const next = data?.stepCap(capOf(g, state, ctx.config), Number(button.dataset.dir), data.GROUP_META[g] || {});
            if (next === null || next === void 0) return;
            state.caps[g] = next;
            keep = `[data-act="cap"][data-dir="${button.dataset.dir}"]`;
            ctx.announce(A.fmt("{group} limit: {n}", { group: groupName(g), n: next === 0 ? A.fmt("all tags") : next }));
          } else if (button.dataset.slot) {
            const slot = button.dataset.slot;
            if (state.layout === "corners") {
              if (slot === "off") state.profiles.corners[g] = "off";
              else {
                delete state.profiles.corners[g];
                values[L().POSITION_SETTINGS[g].pluginKey] = own(L().SLOT_TO_POSITION, slot) ?? null;
              }
            } else {
              state.profiles[state.layout][g] = slot;
            }
            keep = `[data-slot="${slot}"]`;
          } else return;
          const before = writeState(readState(c));
          const after = writeState(state);
          for (const key of ["TagGroupOrder", "TagGroupCaps", "TagLayouts"]) if (JSON.stringify(after[key]) !== JSON.stringify(before[key])) values[key] = after[key];
          if (!Object.keys(values).length) return;
          ctx.setMany(values);
          const again = find(ctx.root, `#tagGroupAdminRows .je-ta-lrow[data-group="${g}"] ${keep}`);
          const fallback = ctx.root.querySelector(`#tagGroupAdminRows .je-ta-lrow[data-group="${g}"] button:not([disabled])`);
          focus(again && !isDisabled(again) ? again : fallback);
        });
      },
      refresh(ctx, body) {
        const rows = find(body, "#tagGroupAdminRows");
        if (!rows || !body) return;
        const state = readState(ctx.config);
        const order = state.order || L().DEFAULT_ORDER;
        A.redrawList(rows, order.map((g, i) => rowHtml(ctx, state, g, i, order.length)).join(""), focusSelector);
        const note = body.querySelector("[data-layout-note]");
        if (note) note.textContent = A.fmt("Positions for the {layout} layout. Pick another layout above to set its positions.", { layout: A.fmt(word(A.WORDS.layout, state.layout)) });
      }
    };
    A.registerSection(groupsSection);
    const recommendedWire = (shape) => wireLook(L().RECOMMENDED_SHAPES[shape]);
    function isRecommended(shape, look) {
      const want = L().readShapeOverrides({ [shape]: L().RECOMMENDED_SHAPES[shape] })[shape];
      const have = L().readShapeOverrides({ [shape]: look })[shape];
      return JSON.stringify(want) === JSON.stringify(have);
    }
    function shapeChoice(c, shape) {
      const look = pick(c.TagShapeOverrides, shape) || null;
      return !look ? "inherit" : isRecommended(shape, look) ? "recommended" : "custom";
    }
    const openShapes = /* @__PURE__ */ new WeakMap();
    function openOf(ctx) {
      let open = openShapes.get(ctx);
      if (!open) openShapes.set(ctx, open = /* @__PURE__ */ new Map());
      return open;
    }
    function shapeView(c, look) {
      const state = readState(c);
      const layout = look.layout || state.layout;
      const slots = look.slots || {};
      return {
        state,
        layout,
        density: look.density || (String(c.TagLabelDensity || "").toLowerCase() === "compact" ? "compact" : "full"),
        slot: (g) => {
          const picked = slots[g];
          return picked && L().LAYOUT_SLOTS[layout].includes(picked) ? picked : slotOf(c, state, layout, g);
        },
        cap: (g) => L().singleChipGroup(g, c) ? 1 : look.caps?.[g] ?? capOf(g, state, c)
      };
    }
    function shapeSelectHtml(ctx, shape, key, label, options, value) {
      const id = ctx.esc(`jeTaShape-${shape}-${key}`);
      return `<div class="je-ta-field"><span class="je-ta-switch-text"><label class="je-ta-switch-name" for="${id}">${ctx.tx(label)}</label></span>
            <span class="je-ta-field-control"><select id="${id}" data-shape-key="${ctx.esc(key)}">${options.map(([v, text]) => `<option value="${ctx.esc(v)}" ${v === value ? "selected" : ""}>${ctx.esc(A.fmt(text))}</option>`).join("")}</select></span></div>`;
    }
    function shapeEditorHtml(ctx, shape) {
      const c = ctx.config;
      const look = L().readShapeOverrides(c.TagShapeOverrides)[shape];
      if (!look) return "";
      const open = openOf(ctx).has(shape);
      const panel = ctx.esc(`jeTaShape-${shape}`);
      const shapeName = A.fmt(word(A.WORDS.shape, shape));
      const button = `<button type="button" class="je-ta-button" data-act="edit" aria-expanded="${open}" aria-controls="${panel}" aria-label="${ctx.esc(A.fmt("Edit the look of {shape}", { shape: shapeName }))}"><span class="material-icons" aria-hidden="true">${open ? "expand_less" : "tune"}</span>${ctx.tx(open ? "Close" : "Edit look")}</button>`;
      if (!open) return button;
      const view = shapeView(c, look);
      const posters = "Same as posters";
      const fields = [
        shapeSelectHtml(ctx, shape, "layout", "Layout", LAYOUTS.map((id) => [id, word(A.WORDS.layout, id) ?? id]), view.layout),
        shapeSelectHtml(ctx, shape, "density", "Label density", [["full", "Full"], ["compact", "Compact"]], view.density),
        shapeSelectHtml(ctx, shape, "tagScale", "Tag size", [["", posters], ["smaller", "85%"], ["default", "100%"], ["larger", "115%"], ["largest", "130%"]], look.tagScale || ""),
        shapeSelectHtml(ctx, shape, "tagGap", "Gap", [["", posters], ["tight", "Tight"], ["default", "Default"], ["roomy", "Roomy"]], look.tagGap || "")
      ].join("");
      const rows = (view.state.order || L().DEFAULT_ORDER).map((g) => {
        const name = groupName(g);
        const fixed = L().singleChipGroup(g, c);
        const slot = view.slot(g);
        const rowOpen = openOf(ctx).get(shape) === g;
        const id = ctx.esc(`jeTaShape-${shape}-${g}`);
        return `<li class="je-ta-lrow" data-group="${ctx.esc(g)}" data-open="${rowOpen}">
                <span class="je-ta-lrow-name">${ctx.esc(name)}${c[enabledKey(g)] !== true ? `<small>${ctx.tx(offFor(g))}</small>` : ""}</span>
                <span class="je-ta-lrow-sum">${ctx.esc(rowSummary(view.layout, slot, view.cap(g), fixed))}</span>
                <button type="button" class="je-ta-button je-ta-lrow-open" data-act="open" aria-expanded="${rowOpen}" aria-controls="${id}" aria-label="${ctx.esc(A.fmt("Edit {group} position and limit", { group: name }))}">${ctx.tx("Edit")}<span class="material-icons" aria-hidden="true">expand_more</span></button>
                <span class="je-ta-lrow-detail" id="${id}" ${rowOpen ? "" : "hidden"}>
                    <span class="je-ta-lrow-slots">${slotPickerHtml(ctx, view.layout, g, slot, name)}</span>
                    ${fixed ? "" : capHtml(ctx, g, view.cap(g), name, SHAPE_CAP_POLICY)}
                </span>
            </li>`;
      }).join("");
      return `${button}<div id="${panel}"><div class="je-ta-fields">${fields}</div><ol class="je-ta-lrows">${rows}</ol></div>`;
    }
    function shapeFocusSelector(el) {
      if (el.dataset.shapeKey) return `[data-shape-key="${el.dataset.shapeKey}"]`;
      const ownSelector = el.dataset.slot ? `[data-slot="${el.dataset.slot}"]` : el.dataset.act ? `[data-act="${el.dataset.act}"]${el.dataset.dir ? `[data-dir="${el.dataset.dir}"]` : ""}` : null;
      const row = el.closest(".je-ta-lrow");
      const g = row instanceof HTMLElement ? row.dataset.group : void 0;
      return ownSelector && (g ? `.je-ta-lrow[data-group="${g}"] ${ownSelector}` : ownSelector);
    }
    function editShape(ctx, shape, edit) {
      const c = ctx.config;
      const look = L().readShapeOverrides(c.TagShapeOverrides)[shape];
      if (!look || edit(look, shapeView(c, look)) === false) return;
      const out = {};
      for (const [s] of SHAPE_FIELDS) out[pascal(s)] = s === shape ? wireLook(look) : pick(c.TagShapeOverrides, s) || null;
      ctx.set("TagShapeOverrides", out);
      ctx.preview?.follow(shape === "landscape" ? "episode" : "list");
    }
    function editShapeKey(look, key, value) {
      if (key === "layout") {
        look.slots = null;
        look.layout = layoutOf(value) ?? null;
      } else if (key === "density") look.density = value || null;
      else if (key === "tagScale") {
        if (value) look.tagScale = value;
        else delete look.tagScale;
      } else if (key === "tagGap") {
        if (value) look.tagGap = value;
        else delete look.tagGap;
      } else return false;
      return true;
    }
    const shapesSection = {
      id: "layout-shapes",
      tab: "layout",
      order: 30,
      title: "Card shapes",
      hint: "Episode thumbnails and list rows have less room than a poster: give them their own look or keep the default one. Native Poster Tags draw on posters only and ignore these.",
      fields: [
        { id: "tagShapeLandscapeDefault", key: "TagShapeOverrides", type: "custom", label: "Episode thumbnails" },
        { id: "tagShapeListDefault", key: "TagShapeOverrides", type: "custom", label: "List rows" }
      ],
      render(ctx, body) {
        body.innerHTML = `<div class="je-ta-fields">${SHAPE_FIELDS.map(([shape, id]) => `
                <div class="je-ta-field"><span class="je-ta-switch-text"><label class="je-ta-switch-name" for="${id}">${ctx.tx(word(A.WORDS.shape, shape))}</label></span>
                <span class="je-ta-field-control"><select id="${id}" data-shape="${shape}">
                    <option value="inherit">${ctx.tx("Same look as posters")}</option>
                    <option value="recommended">${ctx.tx(word(A.WORDS.shapeRecommended, shape))}</option>
                    <option value="custom">${ctx.tx("Custom")}</option>
                </select></span></div>
                <div class="je-ta-shape-editor" data-shape-editor="${shape}"></div>`).join("")}</div>`;
        body.addEventListener("keydown", anchorKeys);
        const redraw = () => shapesSection.refresh?.(ctx, body);
        body.addEventListener("click", (e) => {
          const button = closest(e, "[data-shape-editor] button");
          const editor = button?.closest("[data-shape-editor]");
          if (!button || !(editor instanceof HTMLElement) || isDisabled(button)) return;
          const shape = shapeOf(editor.dataset.shapeEditor);
          if (!shape) return;
          const row = button.closest(".je-ta-lrow");
          const g = row instanceof HTMLElement ? L().normalizeGroup(row.dataset.group || "") : null;
          const open = openOf(ctx);
          const keep = shapeFocusSelector(button);
          if (button.dataset.act === "edit") {
            if (open.has(shape)) open.delete(shape);
            else open.set(shape, null);
            redraw();
          } else if (!g) return;
          else if (button.dataset.act === "open") {
            open.set(shape, open.get(shape) === g ? null : g);
            redraw();
          } else if (button.dataset.act === "cap") {
            editShape(ctx, shape, (look, view) => {
              const next = editorData()?.stepCap(view.cap(g), Number(button.dataset.dir), SHAPE_CAP_POLICY);
              if (next === null || next === void 0) return false;
              look.caps = { ...look.caps || {}, [g]: next };
              ctx.announce(A.fmt("{group} limit: {n}", { group: groupName(g), n: next === 0 ? A.fmt("all tags") : next }));
              return true;
            });
          } else if (button.dataset.slot) {
            const slot = button.dataset.slot;
            editShape(ctx, shape, (look, view) => {
              if (view.slot(g) === slot) return false;
              look.slots = { ...look.slots || {}, [g]: slot };
              return true;
            });
          } else return;
          const again = keep ? find(editor, keep) : null;
          focus(again && !isDisabled(again) ? again : find(editor, g ? `.je-ta-lrow[data-group="${g}"] button:not([disabled])` : "button"), { preventScroll: true });
        });
        body.addEventListener("change", (e) => {
          const select = e.target;
          if (!(select instanceof HTMLSelectElement)) return;
          const key = select.dataset.shapeKey;
          if (key) {
            const editing = shapeOf(select.closest("[data-shape-editor]")?.dataset.shapeEditor);
            if (editing) editShape(ctx, editing, (look) => editShapeKey(look, key, select.value));
            return;
          }
          const shape = shapeOf(select.dataset.shape);
          if (!shape) return;
          const out = {};
          for (const [s] of SHAPE_FIELDS) {
            const choice = s === shape ? select.value : shapeChoice(ctx.config, s);
            out[pascal(s)] = choice === "recommended" ? recommendedWire(s) : choice === "custom" ? pick(ctx.config.TagShapeOverrides, s) || null : null;
          }
          ctx.set("TagShapeOverrides", Object.values(out).some(Boolean) ? out : null);
        });
      },
      refresh(ctx, body) {
        for (const [shape, id] of SHAPE_FIELDS) {
          const select = findAs(body, `#${id}`, HTMLSelectElement);
          if (!select) continue;
          const choice = shapeChoice(ctx.config, shape);
          const custom = findAs(select, 'option[value="custom"]', HTMLOptionElement);
          if (custom) {
            custom.hidden = choice !== "custom";
            custom.disabled = choice !== "custom";
          }
          if (document.activeElement !== select) select.value = choice;
          const editor = find(body, `[data-shape-editor="${shape}"]`);
          if (editor) A.redrawList(editor, shapeEditorHtml(ctx, shape), shapeFocusSelector);
        }
      }
    };
    A.registerSection(shapesSection);
    A.registerSection({
      id: "layout-display",
      tab: "layout",
      order: 40,
      title: "Display",
      fields: [
        { id: "tagsHideOnHover", key: "TagsHideOnHover", type: "switch", label: "Hide tags on hover", desc: "Tags fade out while the pointer is over a card. Users can change this." },
        { id: "disableTagsOnSearchPage", key: "DisableTagsOnSearchPage", type: "switch", label: "No tags on the search page", desc: "Keeps quality, language, genre and rating tags off search results. Recommended with the Gelato plugin." }
      ]
    });
    A.layoutData = { readState, writeState, slotOf, capOf, shapeChoice, recommendedWire };
  });
})();
})();
//# sourceMappingURL=layout.js.map
