(() => {
"use strict";
(() => {
  // client/src/features/shared/panel-host.ts
  function panelHost() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new TypeError("Jellyfin Enhanced must load before the settings panel");
    return host.JellyfinEnhanced;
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

  // client/src/features/media-tags/settings/tag-preview-interaction.ts
  function previewInteraction(JE) {
    return function bindTagPreviewInteraction(cards, view, options = {}) {
      let pinned = false;
      const pointed = /* @__PURE__ */ new Set();
      const focused = /* @__PURE__ */ new Set();
      const listeners = [];
      const onlyHides = (card) => {
        const layout = queryElement(card, ".je-tag-host")?.dataset.jeLayout;
        return !!layout && layout !== "summary" && layout !== "minimal" && !!options.hides?.();
      };
      const sync = () => {
        let active = pinned;
        for (const card of cards) {
          const reveal = pinned || (pointed.has(card) || focused.has(card)) && !onlyHides(card);
          active || (active = reveal);
          card.classList.toggle("je-tag-reveal", reveal);
          if (reveal) JE.core?.tagLayout?.fitReveal?.(queryElement(card, ".je-tag-host"));
        }
        options.change?.(active);
      };
      const listen = (el, type, fn) => {
        el.addEventListener(type, fn);
        listeners.push(() => el.removeEventListener(type, fn));
      };
      for (const card of cards) {
        listen(card, "pointerenter", (event) => {
          if (event.pointerType === "touch") return;
          pointed.add(card);
          sync();
        });
        listen(card, "pointerleave", () => {
          pointed.delete(card);
          sync();
        });
        listen(card, "focusin", () => {
          focused.add(card);
          sync();
        });
        listen(card, "focusout", (event) => {
          if (event.relatedTarget instanceof Node && card.contains(event.relatedTarget)) return;
          focused.delete(card);
          sync();
        });
      }
      listen(view, "click", (event) => {
        const button = closestTarget(event, "[data-view]");
        if (!button) return;
        pinned = button.dataset.view === "hover";
        view.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
        sync();
        options.touch?.();
      });
      return { sync, dispose() {
        for (const remove of listeners) remove();
        pointed.clear();
        focused.clear();
        pinned = false;
        sync();
      } };
    };
  }

  // client/src/features/media-tags/settings/ui-panel-tag-preview.ts
  var ENABLED = {
    status: "statusTagsEnabled",
    awards: "awardsTagsEnabled",
    quality: "qualityTagsEnabled",
    rating: "ratingTagsEnabled",
    ageRating: "ageRatingTagsEnabled",
    language: "languageTagsEnabled",
    genre: "genreTagsEnabled",
    logos: "logoTagsEnabled",
    custom: "customTagsEnabled"
  };
  var GROUP_IDS = ["status", "awards", "quality", "rating", "ageRating", "language", "genre", "logos", "custom"];
  var ART_RGB = { movie: "181,86,47", series: "44,111,122", episode: "63,113,146", list: "63,113,146" };
  var LOGOS = {
    provider: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="8" fill="#d81b60"/><path d="M13 11h14v5H18v3h8v5h-8v5h9v5H13z" fill="#fff"/></svg>',
    network: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 32"><circle cx="16" cy="16" r="12" fill="#1565c0"/><path d="M10 22V10l12 12V10" stroke="#fff" stroke-width="3" fill="none"/><text x="34" y="22" font-family="Arial,sans-serif" font-size="15" font-weight="700" fill="#111">NWB</text></svg>'
  };
  var FLAGS = {
    fr: { lang: "fr", name: "French", svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2"><rect width="1" height="2" fill="#002395"/><rect x="1" width="1" height="2" fill="#fff"/><rect x="2" width="1" height="2" fill="#ed2939"/></svg>' },
    jp: { lang: "ja", name: "Japanese", svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20"><rect width="30" height="20" fill="#fff"/><circle cx="15" cy="10" r="6" fill="#bc002d"/></svg>' },
    de: { lang: "de", name: "German", svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 5 3"><rect width="5" height="1" fill="#000"/><rect y="1" width="5" height="1" fill="#d00"/><rect y="2" width="5" height="1" fill="#ffce00"/></svg>' },
    it: { lang: "it", name: "Italian", svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2"><rect width="1" height="2" fill="#009246"/><rect x="1" width="1" height="2" fill="#fff"/><rect x="2" width="1" height="2" fill="#ce2b37"/></svg>' }
  };
  var isFlagKey = (code) => code === "fr" || code === "jp" || code === "de" || code === "it";
  var flagFor = (code) => isFlagKey(code) ? FLAGS[code] : void 0;
  var FLAG_LANGS = { fr: "fr", jp: "ja", de: "de", it: "it" };
  var OFF_BY_DEFAULT = /* @__PURE__ */ new Set(["statusTagsSeriesStatus", "statusTagsScenes", "statusTagsLeaving", "statusTagsDirectPlay"]);
  var pluginKeyOf = (key) => key.charAt(0).toUpperCase() + key.slice(1);
  var DISPLAY_MODE_KEYS = { showAudioInfoTag: "qualityAudioDisplayMode", showVideoCodecTag: "qualityVideoCodecDisplayMode", showDynamicRangeTag: "qualityHdrDisplayMode" };
  function installUiPanelTagPreview(JE) {
    const internal = registry(JE);
    function sampleWeekday() {
      const friday = new Date(Date.UTC(2026, 0, 9));
      const locale = JE.getStatusDateContext?.()?.locale || JE.core?.mediaLanguage?.uiLocale?.() || void 0;
      try {
        return new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(friday);
      } catch {
        return new Intl.DateTimeFormat("en", { weekday: "long", timeZone: "UTC" }).format(friday);
      }
    }
    const episode = {
      key: "episode",
      type: "Episode",
      shape: "thumb",
      titleKey: "panel_media_tags_preview_title_episode",
      id: "a11ce0000000000000000000000000c3",
      facts: { Genres: ["Animation", "Family"], OfficialRating: "TV-Y" },
      quality: { showResolutionTag: ["1080p", "1080p", "resolution"], showAudioInfoTag: ["Dolby Digital+ 5.1", "Dolby Digital+", "audio-codec"] },
      rating: { community: "9.3" },
      age: "TV-Y",
      flags: ["jp"],
      genres: [["Animation", "animation"], ["Family", "family_restroom"]],
      logos: [{ kind: "network", name: "Harbor Kids Network" }],
      status: [["statusTagsMilestones", "milestone", "status_tag_season_finale", "status_tag_compact_finale"], ["statusTagsNewRelease", "new", "status_tag_new_episode", "status_tag_compact_new_episode"]]
    };
    const SAMPLES = [
      {
        key: "movie",
        type: "Movie",
        shape: "poster",
        titleKey: "panel_media_tags_preview_title_movie",
        id: "a11ce0000000000000000000000000a1",
        facts: { Genres: ["Science Fiction", "Thriller"], OfficialRating: "PG-13", Scenes: { PostCredits: true, MidCredits: false } },
        quality: { showResolutionTag: ["4K", "4K", "resolution"], showDynamicRangeTag: ["Dolby Vision", "Dolby Vision", "video-codec"], showSpecialFormatTag: ["IMAX", "IMAX", "video-codec"], showVideoCodecTag: ["HEVC", "HEVC", "video-format"], showAudioInfoTag: ["ATMOS 7.1", "ATMOS", "audio-codec"] },
        rating: { critic: "92%", community: "8.1" },
        age: "PG-13",
        flags: ["fr", "jp", "de"],
        genres: [["Science Fiction", "science"], ["Thriller", "psychology"]],
        logos: [{ kind: "provider", name: "Streamflix", svg: LOGOS.provider }],
        status: [["statusTagsLeaving", "leaving", "status_tag_leaving_days", "status_tag_compact_leaving_days", { days: 5 }], ["statusTagsTrending", "trending", "status_tag_trending_today", null, { rank: 3 }], ["statusTagsNewRelease", "new", "status_tag_new_movie"], ["statusTagsJustAdded", "added", "status_tag_just_added", "status_tag_compact_added"], ["statusTagsScenes", "scenes", "status_tag_post_credits"]],
        custom: 2
      },
      {
        key: "series",
        type: "Series",
        shape: "poster",
        titleKey: "panel_media_tags_preview_title_series",
        id: "a11ce0000000000000000000000000b2",
        facts: { Genres: ["Drama", "Mystery"], OfficialRating: "TV-MA" },
        quality: { showResolutionTag: ["4K", "4K", "resolution"], showDynamicRangeTag: ["HDR10", "HDR10", "video-codec"], showAudioInfoTag: ["Dolby Digital+ 5.1", "Dolby Digital+", "audio-codec"] },
        rating: { critic: "97%", community: "8.7" },
        age: "TV-MA",
        flags: ["it"],
        genres: [["Drama", "theater_comedy"], ["Mystery", "psychology_alt"]],
        logos: [{ kind: "network", name: "Northwind Broadcasting", svg: LOGOS.network }],
        status: [["statusTagsSchedule", "schedule", "status_tag_airs_date", null, { get date() {
          return sampleWeekday();
        } }], ["statusTagsSeriesStatus", "status", "status_tag_returning"]],
        custom: 1
      },
      episode
    ];
    SAMPLES.push({ ...episode, key: "list", shape: "list", titleKey: "tag_shapes_preview_list", id: "a11ce0000000000000000000000000d4" });
    const layoutApi = () => JE.core?.tagLayout || null;
    const layout = () => {
      const L = layoutApi();
      if (!L) throw new TypeError("The tag layout controller is unavailable");
      return L;
    };
    const t = (key, params) => JE.t(key ?? "", params);
    const containerClass = (group) => {
      const classes = layout().CONTAINER_CLASS;
      return Object.prototype.hasOwnProperty.call(classes, group) ? classes[group] : void 0;
    };
    function effectiveBool(userKey, pluginKey, fallback = true) {
      const u = JE.currentSettings?.[userKey];
      if (typeof u === "boolean") return u;
      const a = JE.pluginConfig?.[pluginKey];
      return typeof a === "boolean" ? a : fallback;
    }
    function sampleGroup(sample, group) {
      const wrap = document.createElement("div");
      wrap.className = containerClass(group) ?? "undefined";
      const add = (className, text) => {
        const el = document.createElement("div");
        el.className = className;
        if (text !== void 0) el.textContent = text;
        wrap.appendChild(el);
        return el;
      };
      switch (group) {
        case "quality": {
          const cats = internal.tagGroupEditorData?.sortedQualityCats?.() || [];
          for (const cat of cats) {
            const chip = sample.quality[cat.settingKey] || (cat.fallback === false ? cat.sample : null);
            if (!chip || !effectiveBool(cat.settingKey, cat.pluginKey, cat.fallback ?? true)) continue;
            const [label, key, kind] = chip;
            const minimum = JE.currentSettings.qualityMinimumResolution ?? JE.pluginConfig?.QualityMinimumResolution;
            if (cat.settingKey === "showResolutionTag" && minimum === "4k" && !["4K", "8K"].includes(key)) continue;
            const node = add(`quality-overlay-label ${kind}`, label);
            node.dataset.quality = key;
            if (cat.fallback === false) {
              const category = cat.settingKey.slice(4, -3);
              node.dataset.jeQualityCategory = category.charAt(0).toLowerCase() + category.slice(1);
              node.dataset.jeCompact = label.replace(/(\d+)h (\d+)m/, "$1h$2").replace(/:1$/, "");
            }
            const modeKey = Object.prototype.hasOwnProperty.call(DISPLAY_MODE_KEYS, cat.settingKey) ? DISPLAY_MODE_KEYS[cat.settingKey] : void 0;
            const mode = modeKey && (JE.currentSettings[modeKey] ?? JE.pluginConfig?.[modeKey.charAt(0).toUpperCase() + modeKey.slice(1)]);
            const hideSdr = JE.currentSettings.qualityHideSdr ?? JE.pluginConfig?.QualityHideSdr;
            if (mode === "all") {
              const extra = cat.settingKey === "showAudioInfoTag" ? ["DTS 5.1", "DTS"] : cat.settingKey === "showVideoCodecTag" ? ["H264", "H264"] : !hideSdr ? ["SDR", "SDR"] : null;
              if (extra) add(`quality-overlay-label ${kind}`, extra[0]).dataset.quality = extra[1];
            }
          }
          break;
        }
        case "awards": {
          const awards = JE.awardsTags;
          if (awards && (sample.type === "Movie" || sample.type === "Series")) {
            for (const fact of awards.resolve(sample.type === "Movie" ? { ImdbRank: 12, CertifiedFresh: true, OscarWinner: true, OscarYear: 2024, LetterboxdRank: 24 } : { EmmyWinner: true, EmmyYear: 2023 }) || []) wrap.appendChild(awards.chip(fact));
          }
          break;
        }
        case "rating": {
          const ratings = JE.ratingSources;
          if (!ratings) throw new TypeError("Rating sources are unavailable");
          for (const fact of ratings.resolve(
            sample.rating.community,
            sample.rating.critic?.replace("%", ""),
            { imdb: 8.1, tmdb: 81, rtCritic: 92, rtAudience: 88, metacritic: 74, letterboxd: 4.1, trakt: 85, myAnimeList: 8.4, metacriticUser: 7.9, rogerEbert: 3.5, mdblist: 78 }
          )) {
            wrap.appendChild(ratings.chip(fact));
          }
          break;
        }
        case "ageRating":
          add("age-rating-tag", sample.age).setAttribute("rating", sample.age);
          break;
        case "language": {
          const data = { audio: sample.flags.map((flag) => FLAG_LANGS[flag]), subtitles: ["fr", "de"] };
          const built = JE.core.languageTags?.buildGroup?.(data, 0, (code) => {
            const flag = flagFor(code);
            if (flag) return `data:image/svg+xml,${encodeURIComponent(flag.svg)}`;
            const M = JE.core.mediaLanguage;
            if (!M) throw new TypeError("Media language support is unavailable");
            return M.flagSrc(code);
          });
          if (built) return built.children.length ? built : null;
          for (const code of sample.flags) {
            const flag = FLAGS[code];
            const img = document.createElement("img");
            img.className = "language-flag";
            img.src = `data:image/svg+xml,${encodeURIComponent(flag.svg)}`;
            img.alt = img.title = JE.core.mediaLanguage?.localName?.(flag.lang) || flag.name;
            img.dataset.lang = code;
            img.dataset.langName = flag.name;
            wrap.appendChild(img);
          }
          break;
        }
        case "genre":
          for (const [name, icon] of sample.genres) {
            const chip = add("genre-tag");
            chip.title = name;
            const label = JE.genreTags?.labelFor(name);
            if (label) chip.dataset.jeGenre = label;
            const glyph = document.createElement("span");
            glyph.className = "je-msym-outlined";
            glyph.setAttribute("aria-hidden", "true");
            glyph.setAttribute("translate", "no");
            glyph.textContent = icon;
            chip.appendChild(glyph);
            const text = document.createElement("span");
            text.className = "genre-text";
            text.textContent = name;
            chip.appendChild(text);
          }
          break;
        case "status": {
          const badge = sample.status.find(([key]) => effectiveBool(key, pluginKeyOf(key), !OFF_BY_DEFAULT.has(key)));
          if (!badge) break;
          const [, kind, labelKey, compactKey, params] = badge;
          const tag = add(`status-tag status-tag--${kind}`);
          if (compactKey) tag.dataset.jeCompact = JE.t(compactKey, params ? { ...params } : void 0);
          if (kind === "trending") {
            const [before = "", after = ""] = JE.t(labelKey, { rank: "" }).split("");
            const hash = before.endsWith("#") ? "#" : "";
            const rank = document.createElement("span");
            rank.className = "status-tag-rank";
            rank.textContent = `${hash}${params?.rank}`;
            tag.append(before.slice(0, before.length - hash.length), rank, after);
          } else {
            tag.textContent = JE.t(labelKey, params ? { ...params } : void 0);
          }
          break;
        }
        case "logos":
          for (const logo of sample.logos || []) {
            const chip = JE.logoTags?.buildChip(
              { kind: logo.kind, name: logo.name, logo: null },
              logo.svg ? `data:image/svg+xml,${encodeURIComponent(logo.svg)}` : void 0
            );
            if (chip) wrap.appendChild(chip);
          }
          break;
        case "custom": {
          const custom = JE.customTags;
          const rules = custom ? [...custom.currentRules().rules.values()] : [];
          const sampleRule = { id: "collection:sample", match: "collection", value: JE.t("custom_tags_sample"), label: JE.t("custom_tags_sample"), icon: null };
          const shown = rules.length ? rules.slice(0, sample.custom || 0) : sample.custom ? [sampleRule] : [];
          for (const rule of shown) {
            if (custom) wrap.appendChild(custom.buildChip(rule));
            else add("custom-tag", rule.label).dataset.jeCustom = rule.label;
          }
          break;
        }
        default:
          return null;
      }
      return wrap.children.length ? wrap : null;
    }
    function sampleFacts(sample) {
      const look = JE.core.tagLook;
      const { rules, locks } = look ? look.read() : { rules: [], locks: /* @__PURE__ */ new Map() };
      let id = sample.id;
      let type = sample.type;
      const entry = { ...sample.facts, Genres: sample.facts.Genres.slice() };
      if (sample.key === "series" && locks.size) {
        const latest = Array.from(locks.entries()).sort((a, b) => b[1].lockedAt - a[1].lockedAt)[0];
        if (latest) id = latest[0];
      }
      if (sample.key === "episode") {
        const rule = rules.find((r) => r.enabled && r.when.length);
        const genres = [];
        for (const cond of rule?.when || []) {
          if (cond.field === "library") entry.LibraryId = cond.value;
          else if (cond.field === "type") type = cond.value;
          else if (cond.field === "genre") genres.push(cond.value);
          else if (cond.field === "ageRating") entry.OfficialRating = cond.value;
        }
        if (genres.length) entry.Genres = genres;
      }
      return { id, type, entry: { ...entry, Id: id, Type: type } };
    }
    function buildSample(sample) {
      const figure = document.createElement("figure");
      figure.className = "je-mtp-sample";
      figure.dataset.sample = sample.key;
      const card = document.createElement("div");
      card.className = `je-mtp-card je-mtp-card--${sample.shape}`;
      card.dataset.jeShape = sample.shape === "thumb" ? "landscape" : sample.shape === "list" ? "list" : "portrait";
      card.tabIndex = 0;
      card.setAttribute("aria-label", JE.t(sample.titleKey));
      const box = document.createElement("div");
      box.className = "cardBox";
      const scalable = document.createElement("div");
      scalable.className = `${sample.shape === "list" ? "" : "cardScalable "}je-mtp-scalable`;
      const art = document.createElement("div");
      art.className = `je-mtp-art je-mtp-art--${sample.key}`;
      art.dataset.jePosterRgb = ART_RGB[sample.key] || ART_RGB.movie;
      const overlay = document.createElement("div");
      overlay.className = "cardOverlayContainer";
      scalable.append(art, overlay);
      const title = document.createElement("div");
      title.className = "cardText je-mtp-card-title";
      title.textContent = JE.t(sample.titleKey);
      box.append(scalable, title);
      card.appendChild(box);
      const meta = document.createElement("figcaption");
      meta.className = "je-mtp-meta";
      figure.append(card, meta);
      return figure;
    }
    function chipTexts(card, first) {
      const lead = [];
      const rest = [];
      const chips = card.querySelectorAll(".quality-overlay-label, .rating-tag, .age-rating-tag, .language-flag, .language-chip, .genre-tag, .status-tag, .awards-tag, .je-award-large-item, .je-logo-chip, .custom-tag, .je-tag-pill-fact, .je-tag-more");
      for (const el of Array.from(chips)) {
        if (!(el instanceof HTMLElement) || !el.closest('.je-tag-slot:not([data-je-slot="hover"])')) continue;
        if (el.parentElement?.classList.contains("language-subtitle")) continue;
        let text;
        if (el.classList.contains("language-flag")) text = String(el.dataset.lang || "").toUpperCase();
        else if (el.classList.contains("genre-tag")) text = el.title || el.textContent || "";
        else if (el.classList.contains("je-award-large-item")) text = el.title;
        else if (el.classList.contains("je-logo-chip")) text = el.title || el.textContent || "";
        else if (el.classList.contains("rating-tag")) text = `${el.classList.contains("rating-tag-tmdb") ? "★" : ""}${el.querySelector(".rating-text")?.textContent || ""}`;
        else if (el.classList.contains("custom-tag")) text = el.dataset.jeCustom || "";
        else text = el.textContent || "";
        text = text.replace(/\s+/g, " ").trim();
        if (!text) continue;
        const inFirst = first && el.closest(`.${containerClass(first)}`);
        (inFirst ? lead : rest).push(text);
      }
      return lead.concat(rest);
    }
    const PREVIEW_CSS = (JE.awardsTags?.CSS || "") + `
        #jellyfin-enhanced-panel .je-mtp-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
        #jellyfin-enhanced-panel .je-mtp-title { display: flex; align-items: center; gap: 6px; font-weight: 600; font-size: 14px; margin: 0; }

        #jellyfin-enhanced-panel .je-mtp-view { display: inline-flex; border: 1px solid var(--je-mtp-line, rgba(255,255,255,0.22)); border-radius: 999px; overflow: hidden; }
        #jellyfin-enhanced-panel .je-mtp-view button { background: transparent; color: var(--je-mtp-text, rgba(255,255,255,0.85)); border: 0; padding: 5px 12px; min-height: 30px; font: inherit; font-size: 12px; cursor: pointer; }
        #jellyfin-enhanced-panel .je-mtp-view button[aria-pressed="true"] { background: var(--je-mtp-pressed-bg, rgba(255,255,255,0.16)); color: var(--je-mtp-pressed-text, #fff); font-weight: 600; }
        #jellyfin-enhanced-panel .je-mtp-view button:focus-visible { outline: 2px solid var(--je-mtp-strong, #fff); outline-offset: -3px; }
        #jellyfin-enhanced-panel .je-mtp-samples { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 10px; }
        #jellyfin-enhanced-panel .je-mtp-sample { margin: 0; min-width: 0; }
        #jellyfin-enhanced-panel .je-mtp-sample[data-sample="episode"] { grid-column: 1 / -1; display: grid; grid-template-columns: 140px minmax(0, 1fr); gap: 4px 10px; align-items: start; }
        #jellyfin-enhanced-panel .je-mtp-sample[data-sample="list"] { grid-column: 1 / -1; }
        #jellyfin-enhanced-panel .je-mtp-card--list .cardBox { display: flex; height: 92px; gap: 8px; align-items: center; background: var(--je-mtp-surface, rgba(255,255,255,0.05)); border-radius: 6px; }
        #jellyfin-enhanced-panel .je-mtp-card--list .je-mtp-scalable { width: 140px; height: 92px; flex: 0 0 140px; }
        #jellyfin-enhanced-panel .je-mtp-art--list { background: linear-gradient(180deg, #2f5f80 0%, #4f86a6 55%, #3f7d3a 56%, #234f27 100%); }
        #jellyfin-enhanced-panel .je-mtp-card:focus-visible { outline: 2px solid var(--je-mtp-strong, #fff); outline-offset: 2px; }
        #jellyfin-enhanced-panel .je-mtp-card .cardBox { margin: 0; }
        #jellyfin-enhanced-panel .je-mtp-card--poster .je-mtp-scalable { width: 100%; aspect-ratio: 2 / 3; }
        #jellyfin-enhanced-panel .je-mtp-card--thumb { width: 140px; }
        #jellyfin-enhanced-panel .je-mtp-card--thumb .je-mtp-scalable { width: 140px; aspect-ratio: 16 / 9; }
        #jellyfin-enhanced-panel .je-mtp-scalable { position: relative; border-radius: 6px; overflow: hidden; contain: paint; }
        #jellyfin-enhanced-panel .je-mtp-art { position: absolute; inset: 0; }
        #jellyfin-enhanced-panel .je-mtp-card .status-tag { -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); } /* A sample keeps the live blur: the painted one (tags/status-tag-backdrop.js) reads a card's own artwork, which a sample has none of. */
        #jellyfin-enhanced-panel .je-mtp-art--movie { background: linear-gradient(170deg, #e2a35d 0%, #b5562f 48%, #3a1d14 100%); }
        #jellyfin-enhanced-panel .je-mtp-art--movie::after { content: ''; position: absolute; left: 0; right: 0; bottom: 18%; height: 22%; background: linear-gradient(175deg, transparent 30%, rgba(60,25,12,0.85) 31%); }
        #jellyfin-enhanced-panel .je-mtp-art--series { background: radial-gradient(ellipse at 50% 58%, #f2f7f7 0%, #9ccfd2 22%, #2c6f7a 55%, #0d2a31 100%); }
        #jellyfin-enhanced-panel .je-mtp-art--series::after { content: ''; position: absolute; left: 46%; width: 8%; top: 52%; height: 14%; border-radius: 40% 40% 4px 4px; background: #111; }
        #jellyfin-enhanced-panel .je-mtp-art--episode { background: linear-gradient(180deg, #2f5f80 0%, #4f86a6 55%, #3f7d3a 56%, #234f27 100%); }
        #jellyfin-enhanced-panel .je-mtp-art--episode::after { content: ''; position: absolute; left: 18%; bottom: 14%; width: 22%; height: 16%; border-radius: 50%; background: #3f6fd8; box-shadow: 34px 4px 0 -4px #e8a04c; }
        #jellyfin-enhanced-panel .je-mtp-card .cardOverlayContainer { display: none; }
        #jellyfin-enhanced-panel .je-mtp-card .je-tag-host { position: absolute; inset: 0; pointer-events: none; container-type: inline-size; }
        #jellyfin-enhanced-panel .je-mtp-card-title { font-size: 12px; padding: 3px 2px 0; color: var(--je-mtp-text, rgba(255,255,255,0.9)); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        #jellyfin-enhanced-panel .je-mtp-meta { font-size: 12px; line-height: 1.35; color: var(--je-mtp-muted, rgba(255,255,255,0.7)); padding: 2px 2px 0; overflow-wrap: anywhere; }
        #jellyfin-enhanced-panel .je-mtp-meta strong { color: var(--je-mtp-text, rgba(255,255,255,0.9)); font-weight: 400; white-space: nowrap; }
        #jellyfin-enhanced-panel .je-mtp-meta [data-source="lock"] { color: var(--je-mtp-lock, #ffd166); }
        #jellyfin-enhanced-panel .je-mtp-meta [data-source="shape"] { white-space: normal; }
        #jellyfin-enhanced-panel .je-mtp-meta [data-source="rule"] { color: var(--je-mtp-rule, #7fd3ff); }
        #jellyfin-enhanced-panel .je-mtp-meta .je-mtp-look { display: block; white-space: nowrap; }
        #jellyfin-enhanced-panel .je-mtp-foot { margin: 12px 0 0; font-size: 12px; line-height: 1.45; color: var(--je-mtp-muted, rgba(255,255,255,0.7)); }
        #jellyfin-enhanced-panel .je-mtp-foot p { margin: 0; }
        #jellyfin-enhanced-panel .je-mtp-why { margin-top: 4px; }
        #jellyfin-enhanced-panel .je-mtp-why > summary { display: inline-flex; align-items: center; gap: 4px; min-height: 36px; padding: 0 6px 0 2px; border-radius: 6px; cursor: pointer; list-style: none; color: var(--je-mtp-text, rgba(255,255,255,0.9)); font-weight: 600; }
        #jellyfin-enhanced-panel .je-mtp-why > summary::-webkit-details-marker { display: none; }
        #jellyfin-enhanced-panel .je-mtp-why > summary::before { content: 'expand_more'; font-family: 'Material Icons'; font-size: 18px; font-weight: normal; line-height: 1; font-feature-settings: 'liga'; transition: transform 0.2s ease; }
        #jellyfin-enhanced-panel .je-mtp-why[open] > summary::before { transform: rotate(180deg); }
        #jellyfin-enhanced-panel .je-mtp-why > summary:hover { background: var(--je-mtp-surface, rgba(255,255,255,0.05)); }
        #jellyfin-enhanced-panel .je-mtp-why > summary:focus-visible { outline: 2px solid var(--je-mtp-strong, #fff); outline-offset: 2px; }
        #jellyfin-enhanced-panel .je-mtp-foot strong { color: var(--je-mtp-strong, #fff); }
        #jellyfin-enhanced-panel .je-mtp-note { margin: 6px 0 0; font-size: 12px; color: var(--je-mtp-lock, #ffd166); }
        #jellyfin-enhanced-panel .je-mtp-note[hidden] { display: none; }
        /* Spotlight: the group being edited stays bright, the others step back. */
        #jellyfin-enhanced-panel .je-mtp[data-spot] .je-mtp-card :is(.quality-overlay-container, .genre-overlay-container, .language-overlay-container, .rating-overlay-container, .age-rating-overlay-container, .status-overlay-container, .awards-overlay-container, .logo-overlay-container, .custom-overlay-container, .je-tag-pill, .je-tag-dots) { opacity: 0.6; transition: opacity 0.15s; }
    `;
    function spotlightCss() {
      return GROUP_IDS.map((g) => `#jellyfin-enhanced-panel .je-mtp[data-spot="${g}"] .je-mtp-card .${containerClass(g)} { opacity: 1; outline: 1px solid rgba(255,255,255,0.8); outline-offset: 1px; border-radius: 4px; }`).join("\n");
    }
    const bindTagPreviewInteraction = previewInteraction(JE);
    internal.bindTagPreviewInteraction = bindTagPreviewInteraction;
    internal.createTagPreview = function(mount, options = {}) {
      const L = layoutApi();
      if (!L || !mount) return null;
      JE.core.ui?.injectCss?.("je-tag-preview", (PREVIEW_CSS + spotlightCss()).split("#jellyfin-enhanced-panel ").join(":is(#jellyfin-enhanced-panel, .je-tag-admin) "));
      const root = document.createElement("div");
      root.className = "je-mtp";
      const head = document.createElement("div");
      head.className = "je-mtp-head";
      const title = document.createElement("h4");
      title.className = "je-mtp-title";
      title.id = "jeMtpTitle";
      title.textContent = JE.t("panel_media_tags_preview");
      const view = document.createElement("div");
      view.className = "je-mtp-view";
      view.setAttribute("role", "group");
      view.setAttribute("aria-label", JE.t("panel_media_tags_preview_view"));
      for (const [mode, key] of [["rest", "panel_settings_ui_tag_editor_preview_resting"], ["hover", "panel_settings_ui_tag_editor_preview_hover"]]) {
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.view = mode;
        b.setAttribute("aria-pressed", String(mode === "rest"));
        b.textContent = JE.t(key);
        view.appendChild(b);
      }
      head.append(title, view);
      const grid = document.createElement("div");
      grid.className = "je-mtp-samples";
      const figures = SAMPLES.map((sample) => buildSample(sample));
      grid.append(...figures);
      const foot = document.createElement("div");
      foot.className = "je-mtp-foot";
      const note = Object.assign(document.createElement("p"), { className: "je-mtp-note", hidden: true, textContent: JE.t("panel_media_tags_preview_hover_hidden") });
      root.append(head, grid, foot, note);
      root.setAttribute("aria-labelledby", title.id);
      mount.replaceChildren(root);
      let disposed = false, suspended = false, queued = false;
      const styleOwner = {};
      let followKey = "movie";
      const cardOf = (figure) => {
        const card = queryElement(figure, ".je-mtp-card");
        if (!card) throw new TypeError("A preview sample has no card");
        return card;
      };
      const withSource = (fn) => {
        if (!options.source) {
          fn();
          return;
        }
        const saved = [JE.currentSettings, JE.pluginConfig];
        ({ settings: JE.currentSettings, plugin: JE.pluginConfig } = options.source());
        L.invalidateSettings();
        try {
          fn();
        } finally {
          [JE.currentSettings, JE.pluginConfig] = saved;
          L.invalidateSettings();
        }
      };
      const interaction = bindTagPreviewInteraction(figures.map(cardOf), view, {
        change: (active) => withSource(() => {
          note.hidden = !(active && JE.currentSettings?.tagsHideOnHover);
        }),
        touch: options.touch,
        hides: () => root.dataset.jeHideOnHover === "true"
      });
      const drawn = /* @__PURE__ */ new Map();
      let unfolding = null;
      const folded = () => !!unfolding && getComputedStyle(mount).display === "none";
      if (options.strip && typeof ResizeObserver === "function") unfolding = new ResizeObserver(() => {
        if (drawn.size < SAMPLES.length && !folded()) refresh();
      });
      const outcome = (layoutId, density) => JE.t("tag_looks_outcome", {
        layout: t(L.VOCABULARY_KEYS.layout[layoutId]),
        density: JE.t(density === "compact" ? "panel_settings_ui_tag_density_compact" : "panel_settings_ui_tag_density_full")
      });
      const draw = () => withSource(drawSamples);
      const drawSamples = () => {
        if (disposed || suspended || !root.isConnected) return;
        JE.core.tagRenderer?.ensureStyles?.(JE.currentSettings, styleOwner);
        L.invalidateSettings();
        root.dataset.jeHideOnHover = String(!!JE.currentSettings?.tagsHideOnHover);
        drawn.clear();
        const alone = folded() ? followKey : null;
        const cards = SAMPLES.flatMap((sample, i) => {
          const figure = figures[i], target = figure && queryElement(figure, ".je-mtp-scalable");
          if (!figure || !target || alone && sample.key !== alone) return [];
          const { id, type, entry } = sampleFacts(sample), card = cardOf(figure);
          Object.assign(card.dataset, { id, type });
          return [{ sample, figure, card, target, id, type, entry, host: L.ensureHost(target) }];
        });
        L.placeTogether(() => cards.forEach(({ sample, card, target, id, entry }) => {
          L.setCardContext(target, entry, id);
          for (const group of GROUP_IDS) {
            const wrap = JE.currentSettings?.[ENABLED[group]] && !JE.core.tagScopes?.excludes?.(group, card) ? sampleGroup(sample, group) : null;
            if (wrap) L.commitGroup(target, group, wrap);
            else L.removeGroup(target, group);
          }
        }));
        cards.forEach(({ sample, figure, card, target, host, type }) => {
          const conf = L.resolveLayout(host);
          const source = L.lookSource(host);
          const look = outcome(conf.layout, conf.density);
          const sourceText = source.source === "lock" ? JE.t("panel_media_tags_preview_source_lock") : source.source === "override" ? JE.t("panel_media_tags_preview_source_override") : source.source === "rule" ? JE.t("panel_media_tags_preview_source_rule", { n: (source.index ?? 0) + 1 }) : source.source === "shape" ? JE.t("tag_shapes_preview_source", { shape: JE.t(`tag_shapes_${source.shape}`) }) : JE.t("common_default");
          const meta = queryElement(figure, ".je-mtp-meta");
          const typeLabel = t(L.VOCABULARY_KEYS.type[type.toLowerCase()]);
          const strong2 = document.createElement("strong");
          strong2.dataset.source = source.source;
          strong2.textContent = source.source === "lock" ? `🔒 ${sourceText}` : sourceText;
          const lookLine = document.createElement("span");
          lookLine.className = "je-mtp-look";
          lookLine.textContent = look;
          meta?.replaceChildren(document.createTextNode(`${typeLabel} · `), strong2, lookLine);
          drawn.set(sample.key, { figure, card, target, look, source: sourceText });
        });
        const base = L.normalizeSettings();
        const chosenPreset = JE.currentSettings?.tagStylePreset;
        const preset = JE.pluginConfig?.TagStylesAllowUserPreset && chosenPreset ? t(L.VOCABULARY_KEYS.preset[String(chosenPreset)]) : null;
        const defaultLook = outcome(base.layout, base.density);
        const strong = document.createElement("strong");
        strong.textContent = preset ? `${defaultLook} · ${preset}` : defaultLook;
        const forNewUsers = !!options.source;
        const line = document.createElement("p");
        line.append(
          document.createTextNode(`${JE.t(forNewUsers ? "admin_tags_preview_default" : "panel_media_tags_preview_default")} `),
          strong,
          document.createTextNode(forNewUsers ? `. ${JE.t("admin_tags_preview_existing")}.` : ".")
        );
        if (forNewUsers) foot.replaceChildren(line);
        else {
          const why = document.createElement("details");
          why.className = "je-mtp-why";
          why.dataset.jeInfo = "";
          why.open = foot.querySelector(".je-mtp-why")?.hasAttribute("open") || false;
          const summary = document.createElement("summary");
          summary.textContent = JE.t("panel_media_tags_preview_why");
          const text = document.createElement("p");
          text.textContent = JE.t("panel_media_tags_preview_precedence");
          why.append(summary, text);
          foot.replaceChildren(line, why);
        }
        interaction.sync();
        drawStrip();
      };
      const drawStrip = () => {
        const strip = options.strip;
        const item = drawn.get(followKey);
        if (!strip || !item) return;
        const thumb = queryElement(strip, ".je-mth-strip-thumb");
        const text = queryElement(strip, ".je-mth-strip-text");
        const chips = queryElement(strip, ".je-mth-strip-chips");
        if (thumb) {
          thumb.dataset.shape = item.card.dataset.jeShape === "portrait" ? "poster" : "thumb";
          const marks = [];
          const perSlot = /* @__PURE__ */ new Map();
          for (const placed of L.describe(item.target)) {
            if (placed.slot === "off" || placed.slot === "hover") continue;
            const n = perSlot.get(placed.slot) || 0;
            perSlot.set(placed.slot, n + 1);
            const mark = document.createElement("i");
            mark.dataset.slot = placed.slot;
            mark.dataset.group = placed.group;
            mark.style.setProperty("--je-mtp-n", String(n));
            marks.push(mark);
          }
          thumb.dataset.layout = item.card.querySelector(".je-tag-host")?.getAttribute("data-je-layout") || "";
          thumb.replaceChildren(...marks);
        }
        const sample = SAMPLES.find((s) => s.key === followKey);
        if (text && sample) text.textContent = JE.t("panel_media_tags_preview_summary", { title: JE.t(sample.titleKey), source: item.source, look: item.look });
        if (chips && sample) {
          const spot = root.dataset.spot || null;
          const all = spot ? chipTexts(item.card, spot) : [];
          const shown = all.slice(0, 4);
          const more = all.length - shown.length;
          chips.textContent = `${JE.t(sample.titleKey)} · ${shown.length ? shown.join(" · ") + (more > 0 ? ` +${more}` : "") : item.source}`;
        }
      };
      const refresh = () => {
        if (queued || disposed || suspended) return;
        queued = true;
        const redraw = async () => {
          try {
            await internal.drawWaitingTags?.();
          } finally {
            queued = false;
            draw();
          }
        };
        if (typeof JE.core.dom?.afterNextPaint === "function") JE.core.dom.afterNextPaint(() => {
          void redraw();
        });
        else queueMicrotask(() => {
          void redraw();
        });
      };
      document.addEventListener("je:tag-layout-changed", refresh);
      draw();
      unfolding?.observe(mount);
      const dispose = () => {
        if (disposed) return;
        disposed = true;
        unfolding?.disconnect();
        interaction.dispose();
        JE.core.tagRenderer?.releaseStyles?.(styleOwner);
        document.removeEventListener("je:tag-layout-changed", refresh);
        for (const figure of figures) {
          const target = queryElement(figure, ".je-mtp-scalable");
          if (target) L.clearCard(target);
        }
        root.remove();
        options.strip?.querySelector(".je-mth-strip-thumb")?.replaceChildren();
        drawn.clear();
      };
      return {
        root,
        refresh,
        suspend() {
          suspended = true;
          JE.core.tagRenderer?.releaseStyles?.(styleOwner);
        },
        resume() {
          if (disposed) return;
          suspended = false;
          draw();
        },
        /** Outline this group's chips (null: none). */
        setSpotlight(group) {
          if (group) root.dataset.spot = group;
          else delete root.dataset.spot;
          drawStrip();
        },
        /** The sample the phone strip shows ('movie', 'series', 'episode', 'list'). */
        follow(key) {
          if (!SAMPLES.some((s) => s.key === key) || key === followKey) return;
          followKey = key;
          if (drawn.has(key)) drawStrip();
          else refresh();
        },
        dispose
      };
    };
    const previewData = { SAMPLES, sampleFacts, chipTexts };
    internal.tagPreviewData = previewData;
  }
  installUiPanelTagPreview(panelHost());
})();
})();
//# sourceMappingURL=ui-panel-tag-preview.js.map
