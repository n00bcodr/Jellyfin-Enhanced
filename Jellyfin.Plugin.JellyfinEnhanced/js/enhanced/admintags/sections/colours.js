(() => {
"use strict";
(() => {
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
  function all(scope, selector) {
    return scope ? Array.from(scope.querySelectorAll(selector)).filter((el) => el instanceof HTMLElement) : [];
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

  // client/src/features/media-tags/pipeline/tag-images.ts
  function awardImageSizes(doc) {
    if (typeof doc !== "string" || !doc) return {};
    let parsed;
    try {
      parsed = JSON.parse(doc);
    } catch {
      return {};
    }
    if (!isRecord(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).flatMap(([id, value]) => typeof value === "number" && value > 0 ? [[id, Math.min(50, Math.max(10, value))]] : []));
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

  // client/src/features/media-tags/layout/tag-image-css.ts
  var tagImageCss = (chip, height) => `
                .${chip}.je-quality-image-box {
                    display: block;
                    writing-mode: vertical-lr;
                    box-sizing: border-box;
                    min-width: 0;
                }
                .${chip}.je-quality-image-box .je-quality-image { display: none; }
                .${chip}.je-quality-image-box .je-quality-image-text {
                    display: block;
                    writing-mode: horizontal-tb;
                    width: 0;
                    overflow: hidden;
                    white-space: nowrap;
                    color: transparent;
                }
                .${chip}.je-quality-image-chip:not(.je-quality-image-box) {
                    display: block;
                    line-height: 0;
                }
                .${chip}:not(.je-quality-image-box) .je-quality-image {
                    display: block;
                    height: calc(${height});
                    width: auto;
                    max-width: calc(5 * (${height}));
                    object-fit: contain;
                }
                .${chip}:not(.je-quality-image-box) .je-quality-image-text {
                    position: absolute;
                    width: 1px;
                    height: 1px;
                    overflow: hidden;
                    clip-path: inset(50%);
                    white-space: nowrap;
                }
`;

  // client/src/features/media-tags/types/awards/awards-data.ts
  var DEFAULT_ORDER = ["oscar", "emmy", "imdbTop250", "letterboxdTop250", "certifiedFresh"];
  function awardOrder(chosen) {
    const known = Array.isArray(chosen) ? chosen.flatMap((id) => DEFAULT_ORDER.filter((own2) => own2 === id)) : [];
    return [.../* @__PURE__ */ new Set([...known, ...DEFAULT_ORDER])];
  }
  var CSS = `
        .awards-overlay-container { display:flex; flex-direction:column; gap:calc(4px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); pointer-events:none; max-width:100%; }
        /* Only chip anchors intercept hover; empty poster space still reaches Jellyfin. */
        .je-tag-host:has(.awards-overlay-container) { z-index:2; }
        /* A large award image stays under the buttons Jellyfin shows on a hovered card, whatever its other tags ask for (flags, a status tag at the edge). */
        .je-tag-host:has(.je-award-large) { z-index:0 !important; }
        .awards-link { display:inline-flex; color:inherit; text-decoration:none; pointer-events:auto; }
        .je-tag-pill[href] { pointer-events:auto; text-decoration:none; }
        .awards-tag { display:inline-flex; align-items:center; gap:calc(4px * var(--je-tag-scale, 1)); padding:calc(4px * var(--je-tag-scale, 1)) calc(8px * var(--je-tag-scale, 1)); background:rgba(15,15,15,.85); color:#fff; border-radius:4px; font-size:calc(13px * var(--je-tag-scale, 1)); font-weight:700; line-height:1; white-space:nowrap; box-shadow:0 2px 4px rgba(0,0,0,.3); }
        .awards-tag-logo { display:inline-flex; width:calc(14px * var(--je-tag-scale, 1)); height:calc(14px * var(--je-tag-scale, 1)); flex:0 0 calc(14px * var(--je-tag-scale, 1)); }
        .awards-tag-logo svg, .awards-tag-logo img { width:100%; height:100%; display:block; object-fit:contain; }
        @supports (container-type:inline-size) { html:not(.layout-mobile) .je-tag-host .awards-tag { font-size:calc(clamp(9px,6.8cqw,13px) * var(--je-tag-scale, 1)); padding:calc(clamp(2px,2cqw,4px) * var(--je-tag-scale, 1)) calc(clamp(4px,4.5cqw,8px) * var(--je-tag-scale, 1)); } }
        .layout-mobile .awards-tag { font-size:calc(11px * var(--je-tag-scale, 1)); padding:calc(2px * var(--je-tag-scale, 1)) calc(6px * var(--je-tag-scale, 1)); }
        @media(max-width:480px) { .awards-tag { font-size:calc(11px * var(--je-tag-scale, 1)); padding:calc(2px * var(--je-tag-scale, 1)) calc(4px * var(--je-tag-scale, 1)); } }
        ${tagImageCss("awards-tag", "var(--je-award-image-height, 22px * var(--je-tag-scale, 1))")}
        .layout-mobile .awards-tag { --je-award-image-height:18px * var(--je-tag-scale, 1); }
        @media(max-width:480px) { .awards-tag { --je-award-image-height:18px * var(--je-tag-scale, 1); } }
        /* Chromium measures a link around a stretched image chip as wider than the card, so the chip would not fit. */
        .awards-link > .awards-tag.je-quality-image-box { align-self:flex-start; }
        /* A text chip is as tall as its logo, not its words. */
        .awards-tag.je-quality-image-box .je-quality-image-text { height:calc(14px * var(--je-tag-scale, 1)); line-height:calc(14px * var(--je-tag-scale, 1)); }
    `;

  // client/src/features/media-tags/admin/fields.ts
  function numberRows(list) {
    Array.from(list.children).forEach((row, i) => {
      const rank = row.querySelector(".je-ta-rank");
      if (rank) rank.textContent = String(i + 1);
      row.querySelector('[data-move="-1"]')?.toggleAttribute("disabled", i === 0);
      row.querySelector('[data-move="1"]')?.toggleAttribute("disabled", i === list.children.length - 1);
    });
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
  var AWARDS_ANCHOR = "tag-images-awards";
  var SIZE = { min: 10, max: 50 };
  var sizeOf = (value) => value >= SIZE.min / 2 ? Math.min(SIZE.max, Math.max(SIZE.min, Math.round(value))) : 0;
  var ARRANGEMENTS = [
    { id: "stack", name: "Stacked", says: "Every award image is large, one above the other." },
    { id: "row", name: "Side by side", says: "Award images are large, next to each other, as many as the poster is wide. They can reach under the tags in the opposite corner." },
    { id: "single", name: "Only the first", says: "The first award of the list that has an image and a size is large. The others stay small text tags." }
  ];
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
      goTo: false,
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
      function tileOf(ctx, entry, busy, tag = "div") {
        const doc = ctx.root.ownerDocument;
        const tile = doc.createElement(tag);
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
      function awardRow(ctx, entry, busy, movable) {
        const row = tileOf(ctx, entry, busy, "li");
        row.classList.add("je-qti-award");
        row.dataset.award = entry.Label;
        const attrs = `max="${SIZE.max}" step="1" aria-label="${ctx.esc(A.fmt("{name} image size (%)", { name: entry.Name }))}"${entry.Version ? "" : " disabled"}`;
        const move = (step, words, icon) => `<button type="button" class="je-ta-icon-btn" data-move="${step}" aria-label="${ctx.esc(A.fmt(words, { name: entry.Name }))}"><span class="material-icons" aria-hidden="true">${icon}</span></button>`;
        row.insertAdjacentHTML("afterbegin", '<span class="je-ta-rank" aria-hidden="true"></span>');
        row.insertAdjacentHTML("beforeend", `<div class="je-qti-award-size"><span aria-hidden="true">${ctx.tx("Size")}</span><input type="range" min="0" ${attrs} data-size="range"><span class="je-qti-percent"><input type="number" inputmode="numeric" min="0" ${attrs} data-size="number"><span aria-hidden="true">%</span></span><span class="je-ta-hint" data-size-says></span></div>` + (movable ? `<span class="je-qti-moves">${move(-1, "Move {name} up", "arrow_upward")}${move(1, "Move {name} down", "arrow_downward")}</span>` : ""));
        return row;
      }
      function showSize(row, size, used) {
        for (const input of allAs(row, "input[data-size]", HTMLInputElement)) if (input !== used) input.value = String(size);
        const says = find(row, "[data-size-says]");
        if (says) says.textContent = !row.hasAttribute("data-has-image") ? A.fmt("Upload an image to set its size") : size ? A.fmt("{size}% of the poster's width", { size }) : A.fmt("As tall as the tags");
      }
      function syncAwards(ctx) {
        const section = find(ctx.root, '[data-section="tag-images"]');
        if (!section) return;
        const sizes = awardImageSizes(ctx.config.AwardsTagImageSizes);
        for (const row of all(section, "[data-award]")) showSize(row, sizes[row.dataset.award ?? ""] ?? 0, row.contains(ctx.root.ownerDocument.activeElement) ? ctx.root.ownerDocument.activeElement : null);
        const chosen = ARRANGEMENTS.find((a) => a.id === ctx.config.AwardsTagImageArrangement) ?? ARRANGEMENTS[0];
        allAs(section, 'input[name="jeTaAwardArrangement"]', HTMLInputElement).forEach((r) => {
          r.checked = r.value === chosen.id;
        });
        const says = find(section, "#awardsTagImageArrangementDesc");
        const large = stateOf(ctx).labels?.some((l) => l.group === "awards" && l.Version && sizes[l.Label]);
        if (says) says.textContent = A.fmt(chosen.says) + (large ? "" : ` ${A.fmt("Takes effect once an award above has an image and a size.")}`);
      }
      function setSize(ctx, award, size) {
        const sizes = { ...awardImageSizes(ctx.config.AwardsTagImageSizes), [award]: size };
        const chosen = DEFAULT_ORDER.filter((id) => sizes[id]);
        ctx.set("AwardsTagImageSizes", chosen.length ? JSON.stringify(Object.fromEntries(chosen.map((id) => [id, sizes[id]]))) : null);
      }
      function awardsPanel(ctx, entries, searching) {
        const doc = ctx.root.ownerDocument;
        const order = awardOrder(ctx.config.AwardsTagsOrder);
        const busy = stateOf(ctx).busy;
        const panel = doc.createElement("div");
        panel.className = "je-qti-awards";
        panel.innerHTML = `<p class="je-ta-hint">${ctx.tx("The first award is nearest to the corner. When a poster has no room for every award, the last ones are left out. The order counts for awards without an image too.")}</p>
                <div id="awardsTagImageSizes" data-je-setting-id="awardsTagImageSizes"><ol class="je-qti-award-list" id="awardsTagsOrder" data-je-setting-id="awardsTagsOrder" aria-label="${ctx.tx("Which award comes first")}"></ol></div>
                <p class="je-ta-hint">${ctx.tx("0% keeps an image as tall as the tags. From {min}% to {max}% it sits right in the corner your awards are in, and the tags there move out of its way. Lists, and the layouts other than Corners, keep it as tall as the tags.", SIZE)}</p>
                <h4 class="je-ta-sub" id="awardsTagImageArrangementLabel">${ctx.tx("When a title has several awards")}</h4>
                <div class="je-ta-tiles je-ta-tiles--three" role="radiogroup" id="awardsTagImageArrangement" data-je-setting-id="awardsTagImageArrangement" aria-labelledby="awardsTagImageArrangementLabel" aria-describedby="awardsTagImageArrangementDesc">${ARRANGEMENTS.map(({ id, name }) => `
                    <label class="je-ta-tile"><input type="radio" name="jeTaAwardArrangement" value="${id}"><span class="je-ta-award-art" data-arrangement="${id}" aria-hidden="true"><i></i><i></i></span><span class="je-ta-tile-name">${ctx.tx(name)}</span></label>`).join("")}</div>
                <p class="je-ta-hint" id="awardsTagImageArrangementDesc" aria-live="polite"></p>`;
        const list = find(panel, "#awardsTagsOrder");
        if (!list) return [];
        list.append(...[...entries].sort((a, b) => order.indexOf(a.Label) - order.indexOf(b.Label)).map((entry) => awardRow(ctx, entry, busy.has(entry.id), !searching)));
        if (searching) {
          list.classList.add("je-qti-award-list--found");
          return [list];
        }
        numberRows(list);
        return [panel];
      }
      function bindAwards(ctx, body) {
        const edit = (e) => {
          const input = e.target;
          const row = input instanceof HTMLInputElement && input.dataset.size ? input.closest("[data-award]") : null;
          if (!(input instanceof HTMLInputElement) || !row) return;
          const size = sizeOf(input.valueAsNumber);
          const done = e.type === "change";
          showSize(row, size, done ? null : input);
          if (done) setSize(ctx, row.dataset.award ?? "", size);
        };
        body.addEventListener("input", edit);
        body.addEventListener("change", edit);
        body.addEventListener("change", (e) => {
          if (e.target instanceof HTMLInputElement && e.target.name === "jeTaAwardArrangement") ctx.set("AwardsTagImageArrangement", e.target.value);
        });
        body.addEventListener("click", (e) => {
          const button = closest(e, "[data-move]");
          const row = button?.closest("[data-award]");
          const list = row?.parentElement;
          if (!button || !row || !list || isDisabled(button)) return;
          if (button.dataset.move === "-1") row.previousElementSibling?.before(row);
          else row.nextElementSibling?.after(row);
          numberRows(list);
          ctx.set("AwardsTagsOrder", all(list, "[data-award]").map((li) => li.dataset.award || ""));
          focus(isDisabled(button) ? row.querySelector("[data-move]:not([disabled])") : button);
        });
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
        const body = find(section, "[data-qti-grid]");
        if (!section || !body) return;
        const doc = ctx.root.ownerDocument;
        const state = stateOf(ctx);
        const status = section.querySelector("[data-qti-status]");
        const more = section.querySelector("[data-qti-all]");
        if (!state.labels) {
          body.replaceChildren();
          body.dataset.jeAnchor = AWARDS_ANCHOR;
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
        if (within && pressed instanceof HTMLElement) {
          const { move, size } = pressed.dataset;
          const control2 = move ? `[data-move="${move}"]` : size ? `[data-size="${size}"]` : pressed instanceof HTMLInputElement && pressed.type === "radio" ? `[value="${pressed.value}"]` : "";
          state.focus = { group: within, slug: slot?.dataset.slug ?? "", remove: !control2 && !!slot && pressed !== slot.querySelector("button"), control: control2 };
        } else if (pressed && pressed !== doc.body) state.focus = null;
        body.replaceChildren(...groupsOf(shown).map((group2) => {
          const all2 = labels.filter((l) => groupOf(l) === group2.key);
          const withImage = all2.filter((l) => l.Version).length;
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
          counted.textContent = A.fmt("{count} {count|tag|tags}", { count: all2.length }) + (withImage ? A.fmt(", {used} with an image", { used: withImage }) : "") + (group2.labels.length < all2.length ? A.fmt(", {shown} shown", { shown: group2.labels.length }) : "");
          summary.append(icon, title, counted);
          if (group2.key === "awards") {
            details.dataset.jeAnchor = AWARDS_ANCHOR;
            details.append(summary, ...awardsPanel(ctx, group2.labels, !!filter));
            return details;
          }
          const grid = doc.createElement("div");
          grid.className = "je-qti-slots";
          grid.append(...group2.labels.map((entry) => tileOf(ctx, entry, state.busy.has(entry.id))));
          details.append(summary, grid);
          return details;
        }));
        if (shown.some((l) => l.group === "awards")) delete body.dataset.jeAnchor;
        else body.dataset.jeAnchor = AWARDS_ANCHOR;
        syncAwards(ctx);
        if (state.goTo) {
          state.goTo = false;
          state.focus = null;
          const awards = find(body, '[data-qti-group="awards"]');
          awards?.scrollIntoView?.({ block: "start" });
          find(awards, "summary")?.focus({ preventScroll: true });
          return;
        }
        if (!state.focus) return;
        const { group, slug, remove: dropped, control } = state.focus;
        const held = control ? body.querySelector(`${slug ? `.je-qti-slot[data-slug="${slug}"] ` : `[data-qti-group="${group}"] `}${control}:not([disabled])`) : null;
        if (held) {
          held.focus({ preventScroll: true });
          state.focus = null;
          return;
        }
        const buttons = body.querySelectorAll(`.je-qti-slot[data-slug="${slug}"] .je-qti-actions button`);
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
        fields: [
          { id: "awardsTagsOrder", key: "AwardsTagsOrder", type: "custom", label: "Which award comes first" },
          { id: "awardsTagImageSizes", key: "AwardsTagImageSizes", type: "custom", label: "Size of each award image" },
          { id: "awardsTagImageArrangement", key: "AwardsTagImageArrangement", type: "custom", label: "When a title has several awards" }
        ],
        render(ctx, body) {
          const state = stateOf(ctx);
          body.innerHTML = `<p class="je-ta-hint">${ctx.tx("PNG or WebP, up to 1 MB and 1024 × 512 pixels. Images are drawn as tall as the tag they replace and at most five times as wide. Hidden tags stay hidden. Award images can be larger: Awards below has their size and order.")}</p>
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
          bindAwards(ctx, body);
          body.addEventListener("je-goto", (e) => {
            e.preventDefault();
            state.filter = "";
            if (filter) filter.value = "";
            state.opened.add("awards");
            state.goTo = true;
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
        // Edited elsewhere (an import, an undo, another administrator).
        load: (ctx) => draw(ctx),
        refresh(ctx) {
          repaint(ctx);
          syncAwards(ctx);
        }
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
          { id: 'awardsTagsOrder', key: 'AwardsTagsOrder', type: 'custom', label: 'Which award comes first' },
          { id: 'awardsTagImageSizes', key: 'AwardsTagImageSizes', type: 'custom', label: 'Size of each award image' },
          { id: 'awardsTagImageArrangement', key: 'AwardsTagImageArrangement', type: 'custom', label: 'When a title has several awards' },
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
