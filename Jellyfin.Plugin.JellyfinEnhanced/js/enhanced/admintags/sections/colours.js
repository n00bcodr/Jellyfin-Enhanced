(() => {
"use strict";
(() => {
  // client/src/features/media-tags/admin/dom.ts
  function find(scope, selector) {
    const el = scope?.querySelector(selector);
    return el instanceof HTMLElement ? el : null;
  }
  function findAs(scope, selector, type) {
    const el = scope?.querySelector(selector);
    return el instanceof type ? el : null;
  }

  // client/src/features/media-tags/admin/format.ts
  function word(table, key) {
    return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : void 0;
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
  function apiClient() {
    const client = host().ApiClient;
    if (!client) throw new ReferenceError("ApiClient is not defined");
    return client;
  }

  // client/src/features/media-tags/admin/sections/install.ts
  function installSection(register) {
    const JE = adminBridge();
    const A = adminTagsApi(JE);
    if (A) register(A, JE);
  }

  // client/src/features/media-tags/pipeline/dto.ts
  var EMPTY = Object.freeze({});
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function either(value, key) {
    return isRecord(value) ? value[key] ?? value[key.charAt(0).toUpperCase() + key.slice(1)] : void 0;
  }
  function hasOwn(value, key) {
    return Object.prototype.hasOwnProperty.call(value, key);
  }
  function own(table, key) {
    return hasOwn(table, key) ? table[key] : void 0;
  }

  // client/src/features/media-tags/pipeline/tag-hidden.ts
  var HIDDEN_GROUPS = ["quality", "ageRating", "rating", "genre", "status", "language", "awards", "logos", "custom"];
  var GROUP_ALIASES = { agerating: "ageRating" };
  var groupId = (group) => (Object.prototype.hasOwnProperty.call(GROUP_ALIASES, group) ? GROUP_ALIASES[group] : void 0) ?? group;
  function createTagHidden(plugin) {
    let memo = { doc: void 0, ages: void 0, sets: /* @__PURE__ */ new Map(), ratings: /* @__PURE__ */ new Set() };
    function labels(group) {
      const doc = plugin()?.TagHiddenValues;
      const ages = plugin()?.TagHiddenAgeRatings;
      if (memo.doc !== doc || memo.ages !== ages) memo = { doc, ages, sets: /* @__PURE__ */ new Map(), ratings: new Set(Array.isArray(ages) ? ages.map(String) : []) };
      let set = memo.sets.get(group);
      if (!set) {
        const list = either(doc, group);
        set = new Set(Array.isArray(list) ? list.map(String) : []);
        memo.sets.set(group, set);
      }
      return set;
    }
    return {
      GROUPS: HIDDEN_GROUPS,
      hides: (group, label) => label !== null && label !== void 0 && labels(groupId(group)).has(String(label)),
      any(group) {
        const id = groupId(group);
        return labels(id).size > 0 || id === "ageRating" && memo.ratings.size > 0;
      },
      hidesAgeRating(rating) {
        labels("ageRating");
        return rating !== null && rating !== void 0 && memo.ratings.has(String(rating));
      }
    };
  }

  // client/src/features/media-tags/pipeline/tag-text.ts
  function createTagText(plugin) {
    let memo = { doc: void 0, map: {} };
    return {
      of(group, label) {
        const doc = plugin()?.TagTextOverrides;
        if (memo.doc !== doc) {
          let map = {};
          try {
            map = typeof doc === "string" && doc ? JSON.parse(doc) : {};
          } catch {
          }
          memo = { doc, map: isRecord(map) ? map : {} };
        }
        if (label === null || label === void 0) return null;
        const labels = own(memo.map, group);
        const text2 = isRecord(labels) ? own(labels, String(label)) : null;
        return typeof text2 === "string" && text2 ? text2 : null;
      }
    };
  }

  // client/src/features/media-tags/admin/sections/tag-images.ts
  var SOURCES = {
    quality: { api: "JellyfinEnhanced/quality-tag-images", image: "JellyfinEnhanced/quality-tag-image", setting: "QualityTagImages" },
    awards: { api: "JellyfinEnhanced/awards-tag-images", image: "JellyfinEnhanced/awards-tag-image", setting: "AwardsTagImages" }
  };
  var TAG_GROUPS = ["quality", "awards"];
  var GROUPS = [
    ["resolution", "Resolution"],
    ["dynamicRange", "Dynamic range"],
    ["videoCodec", "Video codec"],
    ["audioInfo", "Audio"],
    ["source", "Source"],
    ["specialFormat", "Special format"],
    ["edition", "Edition"],
    ["awards", "Awards"],
    ["other", "Other"]
  ];
  var GROUP_KEYS = new Set(GROUPS.map(([key]) => key));
  var COMMON = /* @__PURE__ */ new Set([
    "4K",
    "1080p",
    "720p",
    "SD",
    "Dolby Vision",
    "HDR10+",
    "HDR10",
    "HDR",
    "SDR",
    "AV1",
    "HEVC",
    "H264",
    "TRUEHD ATMOS",
    "DTS-X",
    "ATMOS",
    "DD+ ATMOS",
    "TRUEHD",
    "DTS-HD MA",
    "Dolby Digital+",
    "DTS",
    "Dolby Digital",
    "REMUX",
    "BluRay",
    "WEB",
    "IMAX",
    "3D",
    "Director's Cut",
    "Extended"
  ]);
  var isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
  var text = (value) => typeof value === "string" && value ? value : null;
  var count = (value) => typeof value === "number" && Number.isFinite(value) ? value : null;
  function slotOf(group, value) {
    if (!isObject(value)) return null;
    const label = text(value.Label);
    const slug = text(value.Slug);
    if (!label || !slug) return null;
    return { group, id: group === "quality" ? slug : `${group}-${slug}`, Label: label, Name: text(value.Name) ?? label, Slug: slug, Category: text(value.Category), Rank: count(value.Rank), Version: text(value.Version), Width: count(value.Width), Height: count(value.Height) };
  }
  function storedOf(value) {
    const slot = isObject(value) ? value : {};
    return { Version: text(slot.Version), Width: count(slot.Width), Height: count(slot.Height) };
  }
  var Superseded = class extends Error {
    constructor(message, stored) {
      super(message);
      this.stored = stored;
    }
  };
  var groupOf = (entry) => entry.Category && GROUP_KEYS.has(entry.Category) ? entry.Category : "other";
  var states = /* @__PURE__ */ new WeakMap();
  function stateOf(ctx) {
    let state = states.get(ctx);
    if (!state) states.set(ctx, state = {
      labels: null,
      failed: false,
      filter: "",
      maxFileBytes: null,
      busy: /* @__PURE__ */ new Set(),
      showAll: false,
      opened: /* @__PURE__ */ new Set(),
      openedBefore: /* @__PURE__ */ new Set(),
      focus: null,
      hidden: createTagHidden(() => ctx.config),
      texts: createTagText(() => ctx.config)
    });
    return state;
  }
  var authHeaders = () => ({ Authorization: `MediaBrowser Token="${apiClient().accessToken?.() ?? ""}"` });
  var imageUrl = (entry) => apiClient().getUrl(`${SOURCES[entry.group].image}/${entry.Slug}`, { v: entry.Version || "" });
  var isCommon = (entry) => entry.group !== "quality" || COMMON.has(entry.Label);
  function installTagImages(coloursOf) {
    installSection((A, JE) => {
      async function errorOf(response) {
        try {
          const body = await response.json();
          if (response.status === 409 && isObject(body)) return new Superseded(A.fmt("Changed elsewhere: {fields}", { fields: String(body.Name ?? body.Label) }), storedOf(body));
          if (isObject(body) && typeof body.Error === "string") return new Error(body.Error);
        } catch {
        }
        return new Error(A.fmt("The server refused the image ({status}).", { status: response.status }));
      }
      const slotUrl = (slot, expected) => apiClient().getUrl(`${SOURCES[slot.group].api}/${slot.Slug}`, expected ? { expected } : void 0);
      async function upload(slot, file, expected) {
        const form = new FormData();
        form.append("file", file, "image");
        const response = await fetch(slotUrl(slot, expected), { method: "POST", body: form, headers: authHeaders() });
        if (!response.ok) throw await errorOf(response);
        return storedOf(await response.json());
      }
      async function remove(slot, expected) {
        const response = await fetch(slotUrl(slot, expected), { method: "DELETE", headers: authHeaders() });
        if (!response.ok && response.status !== 404) throw await errorOf(response);
        return null;
      }
      async function snapshot(entry) {
        if (!entry.Version) return null;
        try {
          const response = await fetch(imageUrl(entry), { cache: "no-store" });
          return response.ok ? await response.blob() : null;
        } catch {
          return null;
        }
      }
      function apply(ctx, slot, stored) {
        const state = stateOf(ctx);
        const entry = state.labels?.find((l) => l.id === slot.id);
        if (!entry) return;
        Object.assign(entry, { Version: stored.Version || null, Width: stored.Width || null, Height: stored.Height || null });
        const map = {};
        for (const l of state.labels || []) if (l.group === slot.group && l.Version) map[l.Label] = { Slug: l.Slug, Version: l.Version, Width: l.Width, Height: l.Height };
        if (JE.pluginConfig) JE.pluginConfig[SOURCES[slot.group].setting] = Object.keys(map).length ? map : null;
        JE.core?.tagRenderer?.reinitialize?.(slot.group);
        ctx.refresh({ controls: false });
      }
      async function change(ctx, slot, work) {
        const state = stateOf(ctx);
        state.busy.add(slot.id);
        draw(ctx);
        try {
          const stored = await work();
          if (!ctx.isCurrent()) return false;
          apply(ctx, slot, stored || { Version: null, Width: null, Height: null });
          return true;
        } catch (err) {
          if (ctx.isCurrent() && err instanceof Superseded) apply(ctx, slot, err.stored);
          if (ctx.isCurrent()) ctx.snack(err instanceof Error && err.message ? err.message : A.fmt("The image could not be saved."));
          return false;
        } finally {
          state.busy.delete(slot.id);
          if (ctx.isCurrent()) draw(ctx);
        }
      }
      function restore(ctx, slot, before, left) {
        void change(ctx, slot, () => before ? upload(slot, before, left) : remove(slot, left));
      }
      async function pick(ctx, entry, file) {
        const max = stateOf(ctx).maxFileBytes;
        if (!/^image\/(png|webp)$/.test(file.type)) {
          ctx.snack(A.fmt("Only PNG or WebP images are accepted."));
          return;
        }
        if (max && file.size > max) {
          ctx.snack(A.fmt("The file is larger than {size} KB.", { size: Math.round(max / 1024) }));
          return;
        }
        const replaces = !!entry.Version;
        const before = await snapshot(entry);
        if (!ctx.isCurrent()) return;
        let left = "";
        const ok = await change(ctx, entry, async () => {
          const stored = await upload(entry, file);
          left = stored.Version || "";
          return stored;
        });
        if (ok) ctx.snack(A.fmt(replaces ? "{name} image replaced" : "{name} now shows an image", { name: entry.Name }), replaces && !before ? null : () => restore(ctx, entry, before, left));
      }
      async function clear(ctx, entry) {
        const before = await snapshot(entry);
        if (!ctx.isCurrent()) return;
        const ok = await change(ctx, entry, () => remove(entry));
        if (ok) ctx.snack(A.fmt("{name} shows its own chip again", { name: entry.Name }), before ? () => restore(ctx, entry, before, "none") : null);
      }
      function paintChip(ctx, chip, { group, Label: label, Name }) {
        const { background = "", text: text2 = "", border = "" } = coloursOf(group, label);
        Object.assign(chip.style, { background, color: text2, borderColor: border });
        const { hidden: tagHidden, texts } = stateOf(ctx);
        chip.textContent = texts.of(group, label) ?? Name;
        const hidden = tagHidden.hides(group, label);
        chip.classList.toggle("je-qti-text--hidden", hidden);
        chip.title = hidden ? A.fmt("Hidden for everyone") : "";
      }
      function repaint(ctx) {
        const slots = new Map(stateOf(ctx).labels?.map((entry) => [entry.id, entry]));
        for (const chip of ctx.root.querySelectorAll('[data-section="tag-images"] .je-qti-text')) {
          const slot = slots.get(chip.closest(".je-qti-slot")?.dataset.slug ?? "");
          if (slot) paintChip(ctx, chip, slot);
        }
      }
      function tileOf(ctx, entry, busy) {
        const doc = ctx.root.ownerDocument;
        const tile = doc.createElement("div");
        tile.className = "je-qti-slot";
        tile.dataset.slug = entry.id;
        tile.toggleAttribute("data-has-image", !!entry.Version);
        tile.setAttribute("aria-busy", String(busy));
        const preview = doc.createElement("div");
        preview.className = "je-qti-preview";
        if (entry.Version) {
          const img = doc.createElement("img");
          img.src = imageUrl(entry);
          img.alt = A.fmt("{name} image", { name: entry.Name });
          if (entry.Width && entry.Height) {
            img.width = entry.Width;
            img.height = entry.Height;
          }
          preview.appendChild(img);
        } else {
          const chip = doc.createElement("span");
          chip.className = "je-qti-text";
          paintChip(ctx, chip, entry);
          preview.appendChild(chip);
        }
        const name = doc.createElement("div");
        name.className = "je-qti-name";
        name.textContent = entry.Name;
        const size = doc.createElement("div");
        size.className = "je-qti-size";
        size.textContent = entry.Version && entry.Width ? `${entry.Width} × ${entry.Height}` : A.fmt("Text");
        const input = doc.createElement("input");
        input.type = "file";
        input.accept = "image/png,image/webp";
        input.hidden = true;
        input.id = `jeQti-${entry.id}`;
        input.addEventListener("change", () => {
          const file = input.files?.[0];
          input.value = "";
          if (file) void pick(ctx, entry, file);
        });
        const actions = doc.createElement("div");
        actions.className = "je-qti-actions";
        const choose = doc.createElement("button");
        choose.type = "button";
        choose.className = "je-ta-button je-qti-button";
        choose.disabled = busy;
        choose.textContent = A.fmt(entry.Version ? "Replace" : "Upload");
        choose.setAttribute("aria-label", A.fmt(entry.Version ? "Replace the {name} image" : "Upload an image for {name}", { name: entry.Name }));
        choose.addEventListener("click", () => input.click());
        actions.appendChild(choose);
        if (entry.Version) {
          const drop = doc.createElement("button");
          drop.type = "button";
          drop.className = "je-ta-button je-ta-button--danger je-qti-button";
          drop.disabled = busy;
          drop.textContent = A.fmt("Remove");
          drop.setAttribute("aria-label", A.fmt("Remove the {name} image", { name: entry.Name }));
          drop.addEventListener("click", () => {
            void clear(ctx, entry);
          });
          actions.appendChild(drop);
        }
        tile.append(preview, name, size, actions, input);
        return tile;
      }
      function groupsOf(labels) {
        return GROUPS.map(([key, name]) => ({
          key,
          name,
          labels: labels.filter((l) => groupOf(l) === key).sort((a, b) => (a.Rank ?? Infinity) - (b.Rank ?? Infinity) || a.Name.localeCompare(b.Name))
        })).filter((g) => g.labels.length);
      }
      function draw(ctx) {
        const section = ctx.root.querySelector('[data-section="tag-images"]');
        const body = section?.querySelector("[data-qti-grid]");
        if (!section || !body) return;
        const doc = ctx.root.ownerDocument;
        const state = stateOf(ctx);
        const status = section.querySelector("[data-qti-status]");
        const more = section.querySelector("[data-qti-all]");
        if (!state.labels) {
          body.replaceChildren();
          if (more) more.hidden = true;
          if (status) status.textContent = A.fmt(state.failed ? "The tags could not be loaded. Reload the page to try again." : "Loading…");
          return;
        }
        const labels = state.labels;
        const filter = state.filter.trim().toLowerCase();
        const total = labels.length;
        const used = labels.filter((l) => l.Version).length;
        const fewer = !filter && !state.showAll;
        const shown = labels.filter((l) => filter ? l.Name.toLowerCase().includes(filter) : !fewer || !!l.Version || isCommon(l));
        if (status) {
          status.textContent = !shown.length ? A.fmt('No tag matches "{text}".', { text: state.filter.trim() }) : A.fmt("{used} of {total} tags show an image.", { used, total });
        }
        if (more) {
          more.hidden = !!filter || shown.length === total && !state.showAll;
          more.textContent = state.showAll ? A.fmt("Show only common tags") : A.fmt("Show all {total} tags ({hidden} more)", { total, hidden: total - shown.length });
          more.setAttribute("aria-expanded", String(state.showAll));
        }
        const pressed = doc.activeElement;
        const slot = pressed?.closest(".je-qti-slot");
        const within = pressed?.closest(".je-qti-group")?.dataset.qtiGroup;
        if (within) state.focus = { group: within, slug: slot?.dataset.slug ?? "", remove: !!slot && pressed !== slot.querySelector("button") };
        else if (pressed && pressed !== doc.body) state.focus = null;
        body.replaceChildren(...groupsOf(shown).map((group2) => {
          const all = labels.filter((l) => groupOf(l) === group2.key);
          const withImage = all.filter((l) => l.Version).length;
          const details = doc.createElement("details");
          details.className = "je-qti-group";
          details.dataset.qtiGroup = group2.key;
          details.open = !!filter || state.opened.has(group2.key);
          details.addEventListener("toggle", () => {
            if (filter || !details.isConnected) return;
            if (details.open) state.opened.add(group2.key);
            else state.opened.delete(group2.key);
          });
          const summary = doc.createElement("summary");
          summary.className = "je-qti-group-toggle";
          const icon = doc.createElement("span");
          icon.className = "material-icons";
          icon.setAttribute("aria-hidden", "true");
          icon.textContent = "expand_more";
          const title = doc.createElement("span");
          title.className = "je-qti-group-name";
          title.textContent = A.fmt(group2.name);
          const counted = doc.createElement("span");
          counted.className = "je-qti-group-count";
          counted.textContent = A.fmt("{count} {count|tag|tags}", { count: all.length }) + (withImage ? A.fmt(", {used} with an image", { used: withImage }) : "") + (group2.labels.length < all.length ? A.fmt(", {shown} shown", { shown: group2.labels.length }) : "");
          summary.append(icon, title, counted);
          const grid = doc.createElement("div");
          grid.className = "je-qti-slots";
          grid.append(...group2.labels.map((entry) => tileOf(ctx, entry, state.busy.has(entry.id))));
          details.append(summary, grid);
          return details;
        }));
        if (!state.focus) return;
        const { group, slug, remove: dropped } = state.focus;
        const buttons = body.querySelectorAll(`.je-qti-slot[data-slug="${slug}"] button`);
        const button = dropped && buttons[1] || buttons[0];
        if (button?.disabled) return;
        const place = button ?? body.querySelector(`[data-qti-group="${group}"] summary`) ?? more;
        place?.focus({ preventScroll: true });
        state.focus = null;
      }
      A.registerSection({
        id: "tag-images",
        tab: "colours",
        order: 20,
        title: "Tag images",
        hint: "Show your own image instead of a quality or awards tag, for every user, on the web and in native posters. Tags without an image stay as they are.",
        render(ctx, body) {
          const state = stateOf(ctx);
          body.innerHTML = `<p class="je-ta-hint">${ctx.tx("PNG or WebP, up to 1 MB and 1024 × 512 pixels. Images are drawn as tall as the tag they replace and at most five times as wide. Hidden tags stay hidden.")}</p>
                    <div class="je-qti-toolbar">
                        <input type="search" class="je-qti-filter" data-qti-filter placeholder="${ctx.tx("Find a tag")}" aria-label="${ctx.tx("Find a tag")}">
                        <span class="je-ta-hint je-qti-status" data-qti-status role="status"></span>
                    </div>
                    <div class="je-qti-grid" data-qti-grid id="jeQtiGroups"></div>
                    <button type="button" class="je-ta-button je-qti-all" data-qti-all aria-controls="jeQtiGroups" hidden></button>`;
          const filter = body.querySelector("[data-qti-filter]");
          if (filter) {
            filter.value = state.filter;
            filter.addEventListener("input", () => {
              state.filter = filter.value;
              draw(ctx);
            });
          }
          body.querySelector("[data-qti-all]")?.addEventListener("click", () => {
            state.showAll = !state.showAll;
            if (state.showAll) state.openedBefore = state.opened;
            state.opened = state.showAll ? new Set(GROUP_KEYS) : state.openedBefore;
            draw(ctx);
          });
          ctx.root.addEventListener("je-tag-colours", () => {
            if (ctx.isCurrent()) repaint(ctx);
          }, { signal: ctx.signal });
          draw(ctx);
          Promise.all(TAG_GROUPS.map((group) => apiClient().ajax({ type: "GET", url: apiClient().getUrl(SOURCES[group].api), dataType: "json" }))).then((lists) => {
            if (!ctx.isCurrent()) return;
            const answers = lists.map((list) => isObject(list) ? list : {});
            state.labels = answers.flatMap((answer, i) => {
              const group = TAG_GROUPS[i];
              return group && Array.isArray(answer.Labels) ? answer.Labels.map((label) => slotOf(group, label)).filter((s) => s !== null) : [];
            });
            state.maxFileBytes = count(answers[0]?.MaxFileBytes);
            state.failed = false;
            draw(ctx);
          }).catch((err) => {
            console.warn("🪼 Jellyfin Enhanced: could not load the tag images", err);
            if (!ctx.isCurrent()) return;
            state.failed = true;
            draw(ctx);
          });
        },
        refresh: repaint
      });
    });
  }

  // client/src/features/media-tags/admin/sections/colours.ts
  /*! Lexical index of this module's declarations, in the order Shared/MediaTags/MediaTagsPageFields.cs (the field
   *  patch's allowlist), Features/Admin/Services/WhatsNewService.cs and scripts/generate_config_flag_groups.py read them
   *  from the generated file. Not code: tests/frontend/features/media-tags/admin/admin-tags-rewrite.test.mjs keeps it equal
   *  to the sections this module registers and to what those readers found in the JavaScript module.
  registerSection({
      tab: 'colours',
      title: 'Tag colours and text',
      writes: ['TagStyleOverrides', 'TagStylePreset', 'TagHiddenValues', 'TagTextOverrides'],
          { id: 'tagStylesEnabled', key: 'TagStylesEnabled', type: 'switch', label: 'Use tag colours' },
          { id: 'tagStyleTarget', key: 'TagStyleTarget', type: 'pills', label: 'Apply to' },
          { id: 'tagStylesAllowUserPreset', key: 'TagStylesAllowUserPreset', type: 'switch', label: 'Let users pick their own preset' },
  registerSection({
      tab: 'colours',
      title: 'Tag images',
  */
  var RENDERERS = ["quality", "genre", "rating", "agerating", "status", "language", "awards", "logos", "custom"];
  var TEXT_RENDERERS = ["quality", "genre", "status", "awards"];
  function textDoc(value) {
    const doc = {};
    let parsed = null;
    try {
      parsed = typeof value === "string" && value ? JSON.parse(value) : null;
    } catch {
      return doc;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return doc;
    for (const [group, labels] of Object.entries(parsed)) {
      if (!labels || typeof labels !== "object" || Array.isArray(labels)) continue;
      const texts = {};
      for (const [label, text2] of Object.entries(labels)) if (typeof text2 === "string") texts[label] = text2;
      doc[group] = texts;
    }
    return doc;
  }
  function hiddenDoc(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const doc = {};
    for (const [group, list] of Object.entries(value)) if (Array.isArray(list)) doc[group] = list.map(String);
    return doc;
  }
  var RESTS_MS = 150;
  var editor = null;
  installSection((A, JE) => {
    let last = "";
    let marked = "";
    const marksOf = (ctx) => JSON.stringify([ctx.config.TagHiddenValues, ctx.config.TagTextOverrides]);
    function load(ctx) {
      if (!editor) return;
      editor.load(ctx.config.TagStyleOverrides, ctx.config.TagStylePreset);
      last = editor.snapshot();
      marked = marksOf(ctx);
    }
    A.registerSection({
      id: "colours",
      tab: "colours",
      order: 10,
      title: "Tag colours and text",
      hint: "Colours for quality, age rating, rating, genre, status, language, awards, logo and custom tags, and the words of quality, genre, status and awards tags.",
      writes: ["TagStyleOverrides", "TagStylePreset", "TagHiddenValues", "TagTextOverrides"],
      fields: [
        { id: "tagStylesEnabled", key: "TagStylesEnabled", type: "switch", label: "Use tag colours", desc: "Off shows the original colours (custom CSS keeps working). Your edits are kept. Hidden tags apply either way.", master: true },
        { id: "tagStyleTarget", key: "TagStyleTarget", type: "pills", label: "Apply to", desc: "Web recolours the overlays and wins over custom CSS colours. Native posters draws the colours into the posters of apps such as Android TV (needs Native Poster Tags; status tags are not drawn there).", options: [["web", "Web"], ["native", "Native posters"], ["both", "Both"]], read: (v) => typeof v === "string" && ["web", "native", "both"].includes(v) ? v : "both", when: (c) => c.TagStylesEnabled === true },
        { id: "tagStylesAllowUserPreset", key: "TagStylesAllowUserPreset", type: "switch", label: "Let users pick their own preset", desc: "Shows a colour preset choice in each user's Media Tags settings. Your group and label colours stay on top of their preset.", break: true }
      ],
      render(ctx, body) {
        body.innerHTML = `<div id="tagStylesBody" style="margin-top:14px">${A.EDITOR_HTML ?? ""}
                <div class="je-ta-actions"><button type="button" class="je-ta-button je-ta-button--danger" id="tagStyleResetAll"><span class="material-icons" aria-hidden="true">restart_alt</span>${ctx.tx("Reset all colours")}</button></div></div>`;
        const label = (selector, value) => {
          const el = body.querySelector(selector);
          if (el) el.textContent = value;
        };
        label("#tagStylePresetLabel", A.fmt("Preset"));
        label("#tagStyleTargetsLabel", A.fmt("Editing"));
        label("#tagStylePresets", A.fmt("Loading…"));
        body.querySelector("#tagStyleTabs")?.setAttribute("aria-label", A.fmt("Tag group"));
        const section = body.closest("[data-section]");
        const wraps = ["tagStyleTarget", "tagStylesAllowUserPreset"].map((id) => section?.querySelector(`[data-field-row="${id}"]`)?.parentElement).filter((w) => !!w);
        const first = wraps[0];
        if (section && first && !section.querySelector(".je-ta-more")) {
          const more = document.createElement("details");
          more.className = "je-ta-more";
          more.innerHTML = '<summary class="je-ta-more-toggle"><span class="material-icons" aria-hidden="true">expand_more</span><span data-more-text></span></summary>';
          first.before(more);
          wraps.forEach((w) => more.appendChild(w));
          const sum = () => {
            const target = findAs(more, '[name="tagStyleTarget"]:checked', HTMLInputElement);
            const allow = findAs(more, "#tagStylesAllowUserPreset", HTMLInputElement);
            const parts = [A.fmt("Options")];
            if (target && ctx.config.TagStylesEnabled === true) parts.push(word(A.WORDS.colourTarget, ["web", "native", "both"].includes(target.value) ? target.value : "both") || "");
            if (allow) parts.push(A.fmt(allow.checked ? "User presets allowed" : "No user presets"));
            const textEl = more.querySelector("[data-more-text]");
            if (textEl) textEl.textContent = parts.filter(Boolean).join(" · ");
          };
          sum();
          section.addEventListener("change", () => setTimeout(sum), { signal: ctx.signal });
        }
        const create = A.createTagStylesEditor;
        if (!create) {
          editor = null;
          return;
        }
        const customLabels = () => {
          const rules = Array.isArray(ctx.config.CustomTagRules) ? ctx.config.CustomTagRules : [];
          const labels = [];
          for (const r of rules) {
            if (!r || typeof r !== "object" || Array.isArray(r)) continue;
            const value = r.Label || r.label;
            if (value) labels.push(String(value));
          }
          return [...new Set(labels)];
        };
        const setHiddenDoc = (doc, ages) => {
          if (JE.pluginConfig) Object.assign(JE.pluginConfig, { TagHiddenValues: doc, TagHiddenAgeRatings: ages });
          ctx.setMany({ TagHiddenValues: doc }, { redraw: false });
          for (const name of RENDERERS) JE.core.tagRenderer?.reinitialize?.(name);
        };
        const hiddenStore = {
          get: () => ctx.config.TagHiddenValues || null,
          set(doc, ages, change) {
            const before = hiddenDoc(ctx.config.TagHiddenValues);
            const beforeAges = Array.isArray(JE.pluginConfig?.TagHiddenAgeRatings) ? JE.pluginConfig.TagHiddenAgeRatings.map(String) : [];
            setHiddenDoc(doc, ages);
            const message = change.orphan && !change.hidden ? A.fmt("{name} is no longer hidden", { name: change.label.key }) : change.count > 1 ? A.fmt(change.hidden ? "{count} ratings hidden" : "{count} ratings show again", { count: change.count }) : A.fmt(change.hidden ? "{name} hidden" : "{name} shown again", { name: change.noun || change.label.name });
            ctx.snack(message, () => {
              setHiddenDoc(before, beforeAges);
              editor?.refreshHidden();
            }, () => find(ctx.root, "#tagStyleHide"));
          }
        };
        const setTextDoc = (docText) => {
          if (JE.pluginConfig) Object.assign(JE.pluginConfig, { TagTextOverrides: docText });
          ctx.setMany({ TagTextOverrides: docText }, { redraw: false });
          for (const name of TEXT_RENDERERS) JE.core.tagRenderer?.reinitialize?.(name);
        };
        const textStore = {
          get: () => textDoc(ctx.config.TagTextOverrides),
          set(group, label2, text2) {
            const before = typeof ctx.config.TagTextOverrides === "string" && ctx.config.TagTextOverrides ? ctx.config.TagTextOverrides : null;
            const doc = textDoc(before);
            const labels = { ...doc[group] || {} };
            if (text2) labels[label2.key] = text2;
            else delete labels[label2.key];
            if (Object.keys(labels).length) doc[group] = labels;
            else delete doc[group];
            setTextDoc(Object.keys(doc).length ? JSON.stringify(doc) : null);
            ctx.snack(text2 ? A.fmt('{name} now reads "{text}"', { name: label2.name, text: text2 }) : A.fmt("{name} shows its own text again", { name: label2.name }), () => {
              setTextDoc(before);
              editor?.refreshHidden();
            }, () => find(ctx.root, "#tagStyleText"));
          }
        };
        const own2 = create(ctx.root, customLabels, () => ctx.isCurrent(), hiddenStore, textStore);
        editor = own2;
        ctx.root.addEventListener("je-custom-labels", () => {
          if (ctx.isCurrent()) own2.refreshLabels();
        }, { signal: ctx.signal });
        document.addEventListener("click", (e) => {
          const link = e.target instanceof Element ? e.target.closest("[data-je-colours-group]") : null;
          if (link && ctx.root.contains(link) && ctx.isCurrent()) setTimeout(() => editor?.openGroup(link.dataset.jeColoursGroup || ""));
        }, { signal: ctx.signal });
        let resting;
        const changed = (live) => {
          const now = own2.snapshot();
          if (now === last) return;
          last = now;
          ctx.setMany({ TagStyleOverrides: own2.serialize(), TagStylePreset: own2.settings().preset }, { redraw: false, live });
          clearTimeout(resting);
          if (live) resting = setTimeout(() => ctx.refresh({ controls: false }), RESTS_MS);
        };
        const editorEl = find(body, "#tagStyleEditor");
        for (const type of ["click", "input", "change"]) editorEl?.addEventListener(type, () => changed(type === "input"));
        body.querySelector("#tagStyleResetAll")?.addEventListener("click", async () => {
          const ok = await ctx.confirm(A.fmt("Every group and label colour goes back to the Default preset."), A.fmt("Reset all colours"));
          if (!ok) return;
          const before = { json: ctx.config.TagStyleOverrides || "", preset: ctx.config.TagStylePreset || "default" };
          own2.load("", "default");
          last = own2.snapshot();
          ctx.setMany({ TagStyleOverrides: "", TagStylePreset: "default" }, { redraw: false });
          ctx.snack(A.fmt("All colours reset"), () => {
            own2.load(before.json, before.preset);
            last = own2.snapshot();
            ctx.setMany({ TagStyleOverrides: before.json, TagStylePreset: before.preset }, { redraw: false });
          });
        });
        load(ctx);
      },
      load,
      refresh(ctx, body) {
        find(body, "#tagStylesBody")?.classList.toggle("je-ts-colours-off", ctx.config.TagStylesEnabled !== true);
        editor?.setColoursOffNote(ctx.config.TagStylesEnabled !== true, () => {
          const input = find(ctx.root, "#tagStylesEnabled");
          input?.scrollIntoView?.({ block: "center" });
          input?.focus();
        });
        const marks = marksOf(ctx);
        if (marks !== marked) editor?.refreshHidden();
        marked = marks;
      }
    });
  });
  installTagImages((group, label) => editor?.coloursOf(group, label) ?? {});
})();
})();
//# sourceMappingURL=colours.js.map
