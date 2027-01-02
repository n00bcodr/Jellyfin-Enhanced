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
  var export5 = /* @__PURE__ */ sharedExport(shared, "tagRuntimeHost");

  // client/generated-shared/stub/client/src/features/media-tags/pipeline/dto.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/media-tags/pipeline/dto");
  var export52 = /* @__PURE__ */ sharedExport(shared2, "isRecord");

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
    const known = Array.isArray(chosen) ? chosen.flatMap((id) => DEFAULT_ORDER.filter((own) => own === id)) : [];
    return [.../* @__PURE__ */ new Set([...known, ...DEFAULT_ORDER])];
  }
  var NAMES = { "imdbTop250": "awards_tags_imdbTop250", "certifiedFresh": "awards_tags_certifiedFresh", "oscar": "awards_tags_oscar", "emmy": "awards_tags_emmy", "letterboxdTop250": "awards_tags_letterboxdTop250" };
  var CAPTION_KEYS = { "imdbTop250": "awards_tags_label_imdbTop250", "certifiedFresh": "awards_tags_label_certifiedFresh", "oscar": "awards_tags_oscar", "emmy": "awards_tags_emmy", "letterboxdTop250": "awards_tags_label_imdbTop250" };
  var LOGOS = { "imdbTop250": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><path fill="#f5c518" d="M1 2H23V14H1Z"/><path fill="#151515" d="M3 4H5V12H3ZM7 4H10L11 8L12 4H15V12H13V7L12 12H10L9 7V12H7ZM17 4H20L22 6V10L20 12H17ZM19 6V10H20V6Z"/></svg>', "certifiedFresh": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#ef4135" d="M4 7C1 17 9 23 15 20C23 18 23 7 16 6C12 3 7 3 4 7Z"/><path fill="#48a848" d="M12 8L6 2L11 4L14 0L15 5L21 3L17 8Z"/></svg>', "oscar": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#d7ae52" d="M10 1H14L15 5L13 8L15 17H18V20H20V23H4V20H6V17H9L11 8L9 5Z"/></svg>', "emmy": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#d7ae52" d="M2 3L9 7L12 2L15 7L22 3L19 12L14 14L15 20H19V23H5V20H9L10 14L5 12ZM9 9L12 12L15 9L12 6Z"/></svg>', "letterboxdTop250": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#ff8000" d="M0 12A5 5 0 1 0 10 12A5 5 0 1 0 0 12"/><path fill="#00e054" d="M7 12A5 5 0 1 0 17 12A5 5 0 1 0 7 12"/><path fill="#40bcf4" d="M14 12A5 5 0 1 0 24 12A5 5 0 1 0 14 12"/></svg>' };
  var LABELS = { imdbTop250: "Top 250", certifiedFresh: "Certified Fresh", oscar: "Oscar Winner", emmy: "Emmy Winner", letterboxdTop250: "Top 250" };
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
  var LOGO_FILES = {
    imdbTop250: ["mdblist-logos", "imdb.png"],
    letterboxdTop250: ["mdblist-logos", "letterboxd.png"],
    certifiedFresh: ["mdblist-logos", "rottentomatoes_fresh.png"],
    oscar: ["award-logos", "oscar"],
    emmy: ["award-logos", "emmy"]
  };

  // client/src/features/media-tags/types/awards/awardstags.ts
  var IDS = ["imdbTop250", "certifiedFresh", "oscar", "emmy", "letterboxdTop250"];
  function createAwardsTags(JE) {
    function read(facts, key) {
      return facts[key] ?? facts[key.charAt(0).toUpperCase() + key.slice(1)];
    }
    function resolve(facts) {
      if (!export52(facts) || JE.pluginConfig?.AwardsTagsEnabled === false) return [];
      const out = [];
      const admin = JE.pluginConfig || {};
      const push = (id, flag, rank, year) => {
        if (!flag) return;
        if (rank === void 0 || rank === null) out.push({ id, rank: void 0, year });
        else if (typeof rank === "number" && Number.isInteger(rank) && rank > 0 && rank <= 250) out.push({ id, rank, year });
      };
      const imdb = read(facts, "imdbRank"), letterboxd = read(facts, "letterboxdRank");
      push("imdbTop250", admin.AwardsTagsImdb !== false && imdb != null, imdb);
      push("certifiedFresh", admin.AwardsTagsCertifiedFresh !== false && read(facts, "certifiedFresh") === true);
      push("oscar", admin.AwardsTagsOscar !== false && read(facts, "oscarWinner") === true, void 0, read(facts, "oscarYear"));
      push("emmy", admin.AwardsTagsEmmy !== false && read(facts, "emmyWinner") === true, void 0, read(facts, "emmyYear"));
      push("letterboxdTop250", admin.AwardsTagsLetterboxd !== false && letterboxd != null, letterboxd);
      const order = awardOrder(admin.AwardsTagsOrder);
      return out.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    }
    function chip(fact) {
      const el = document.createElement("div");
      el.className = "awards-tag";
      el.dataset.jeAward = fact.id;
      const name = JE.t(NAMES[fact.id]);
      el.title = name + (fact.rank ? " · " + JE.t("awards_tags_rank", { rank: fact.rank }) : "") + (Number.isInteger(fact.year) ? " · " + fact.year : "");
      el.setAttribute("aria-label", el.title);
      const logo = document.createElement("span");
      logo.className = "awards-tag-logo";
      logo.setAttribute("aria-hidden", "true");
      const file = LOGO_FILES[fact.id];
      if (file && typeof JE.cdn?.url === "function") {
        const img = document.createElement("img");
        img.src = JE.cdn.url(file[0], file[1]);
        img.alt = "";
        img.decoding = "async";
        logo.appendChild(img);
      } else {
        logo.innerHTML = LOGOS[fact.id] || "";
      }
      const text = document.createElement("span");
      text.textContent = JE.t(CAPTION_KEYS[fact.id]);
      el.append(logo, text);
      return el;
    }
    function render(ctx, el, facts) {
      if (ctx.shouldIgnore(el) || el.closest(".je-hidden")) return;
      ctx.removeExistingOverlay(el);
      const wrapper = document.createElement("div");
      wrapper.className = "awards-overlay-container";
      for (const fact of resolve(facts)) wrapper.appendChild(chip(fact));
      ctx.commitOverlay(el, wrapper);
    }
    const spec = {
      logPrefix: "[AwardsTags]",
      settingKey: "awardsTagsEnabled",
      containerClass: "awards-overlay-container",
      taggedAttr: "jeAwardsTagged",
      styleId: "je-awards-tags-css",
      buildCss: () => CSS,
      position: { userKey: "awardsTagsPosition", pluginKey: "AwardsTagsPosition", fallback: "top-left" },
      cache: { key: "JellyfinEnhanced-awardsTagsCache", legacyPrefix: "awardsTagsCache", hotBucket: "awards", saveOnUnload: false },
      pipeline: {
        needsFirstEpisode: false,
        render(ctx, el, item) {
          ctx.setPersistent(String(item.Id), { facts: item.Awards || null });
          render(ctx, el, item.Awards);
        },
        renderFromCache(ctx, el, itemId) {
          if (ctx.isTagged(el)) return true;
          const cached = ctx.hot?.get(itemId) ?? ctx.getPersistent(itemId);
          if (!export52(cached)) return false;
          render(ctx, el, cached.facts);
          return true;
        },
        renderFromServerCache(ctx, el, entry) {
          if (!ctx.isTagged(el)) render(ctx, el, entry.Awards);
        }
      }
    };
    JE.initializeAwardsTags = function() {
      JE.core.tagRenderer.register("awards", spec).injectCss();
    };
    JE.reinitializeAwardsTags = function() {
      JE.core.tagRenderer.reinitialize("awards", spec);
    };
    JE.awardsTags = { IDS, LABELS, resolve, chip, CSS };
    JE.core.tagRenderer.registerStyles(spec);
  }

  // client/src/features/media-tags/types/awards/awardstags-entry.ts
  createAwardsTags(export5());
})();
})();
//# sourceMappingURL=awardstags.js.map
