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
  var export5 = /* @__PURE__ */ sharedExport(shared, "tagRuntimeHost");

  // client/generated-shared/stub/client/src/features/media-tags/pipeline/dto.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/media-tags/pipeline/dto");
  var export52 = /* @__PURE__ */ sharedExport(shared2, "isRecord");

  // client/src/features/shared/grow-list.ts
  var AHEAD = "1200px";
  var drawnCards = (grid) => [...grid?.children ?? []].filter((card) => card.getAttribute("aria-hidden") !== "true").length;
  function growList(grid, items, make, { step = 48, first = step, atLeast = 0, there = 0 } = {}) {
    let drawn = there;
    const draw = (count) => {
      const cards = document.createDocumentFragment();
      for (const item of items.slice(drawn, drawn + count)) cards.appendChild(make(item));
      drawn = Math.min(items.length, drawn + count);
      return cards;
    };
    const watches = typeof window.IntersectionObserver === "function";
    if (there) {
      while (grid.children.length > there) grid.lastElementChild?.remove();
      if (!watches) grid.append(draw(items.length));
    } else grid.replaceChildren(draw(watches ? Math.max(first, atLeast) : items.length));
    if (drawn >= items.length) return () => {
    };
    const rest = document.createElement("div");
    rest.style.gridColumn = "1 / -1";
    rest.setAttribute("aria-hidden", "true");
    rest.style.setProperty("overflow-anchor", "none");
    rest.style.height = "1000000px";
    grid.appendChild(rest);
    const keepSpace = () => {
      const top = grid.getBoundingClientRect().top - grid.scrollTop;
      rest.style.height = `${Math.round((rest.getBoundingClientRect().top - top) / drawn * (items.length - drawn))}px`;
    };
    let stopped = false;
    const observer = new IntersectionObserver((entries) => {
      if (stopped || !entries.some((entry) => entry.isIntersecting)) return;
      rest.before(draw(step));
      observer.unobserve(rest);
      if (drawn >= items.length) {
        rest.remove();
        return;
      }
      keepSpace();
      observer.observe(rest);
    }, { rootMargin: `${AHEAD} 0px`, scrollMargin: `${AHEAD} 0px` });
    keepSpace();
    observer.observe(rest);
    return () => {
      stopped = true;
      observer.disconnect();
    };
  }

  // client/src/features/shared/head-start.ts
  var FRESH_MS = 1e4;
  function headStart(lease, read) {
    let ahead = null;
    let listening = false;
    const guardChanged = () => {
      listening = false;
      ahead = null;
    };
    const usable = () => ahead && ahead.current() && Date.now() - ahead.at < FRESH_MS ? ahead.answer : null;
    return {
      start() {
        if (usable()) return;
        const mine = { answer: read(), at: Date.now(), current: lease() };
        ahead = mine;
        if (!listening) window.addEventListener("je:spoiler-state-changed", guardChanged, { once: true });
        listening = true;
        mine.answer.catch(() => {
          if (ahead === mine) ahead = null;
        });
      },
      take() {
        const answer = usable();
        ahead = null;
        return answer ?? read();
      }
    };
  }

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // client/src/features/shared/seerr-failure.ts
  function property(value, key) {
    if (typeof value !== "object" || value === null) return void 0;
    const found = Reflect.get(value, key);
    return found;
  }
  function errorStatus(error) {
    const status = property(error, "status");
    return typeof status === "number" ? status : null;
  }

  // client/src/features/shared/last-shown.ts
  function isAway(error) {
    const status = errorStatus(error);
    return status === null || status === 408 || status === 429 || status >= 500;
  }
  function outlasts(kept, error, at) {
    return at > 0 && isAway(error) && !(kept && at < kept.since);
  }
  var LINE = 'class="je-not-updated" role="status" style="margin: 0 0 1em; opacity: 0.8;"';
  var notUpdatedHtml = (text2, again = "") => text2 === null ? `<p ${LINE} hidden></p>` : `<p ${LINE}>${escapeHtml(text2)} ${again}</p>`;
  function notUpdatedLine(again) {
    const holder = document.createElement("div");
    holder.innerHTML = notUpdatedHtml(null);
    const line = holder.firstElementChild, sentence = document.createElement("span");
    line.append(sentence);
    if (again) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "emby-button raised";
      button.textContent = again.label;
      button.addEventListener("click", again.press);
      line.append(" ", button);
    }
    return { line, say(text2) {
      if (sentence.textContent !== (text2 ?? "")) sentence.textContent = text2 ?? "";
      line.hidden = text2 === null;
    } };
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

  // client/src/features/shared/page-chrome.ts
  var CSS_ID = "je-page-chrome-css";
  var CSS = `
.je-page-topbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; margin: 0 0 20px; }
.je-page-title { display: flex; align-items: center; gap: 10px; min-width: 0; min-height: 48px; margin: 0; font-size: 32px; font-weight: 700; line-height: 1.25; letter-spacing: normal; }
.je-page-title .material-icons.je-page-icon { font-size: 36px; opacity: 0.85; flex: none; }
.je-page-title img.je-page-icon { height: 40px; width: auto; flex: none; filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.4)); }
.je-page-name { min-width: 0; overflow-wrap: anywhere; }
.je-page-count { font-size: 17px; font-weight: 400; opacity: 0.6; }
.je-page-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; margin-inline-start: auto; }
.je-page-refresh { background: none; border: 0; cursor: pointer; color: inherit; opacity: 0.75; padding: 8px; border-radius: 50%; display: flex; align-items: center; justify-content: center; }
.je-page-refresh:hover:not([aria-disabled="true"]), .je-page-refresh:focus-visible { opacity: 1; background: color-mix(in srgb, currentColor 10%, transparent); }
.je-page-refresh[aria-disabled="true"] { cursor: default; }
.je-page-refresh .material-icons { font-size: 22px; }
.je-page-refresh.je-page-refresh-spin .material-icons { animation: je-page-spin 0.8s linear infinite; }
@keyframes je-page-spin { to { transform: rotate(360deg); } }
.je-page-state { text-align: center; padding: 32px 16px; font-size: 15px; opacity: 0.7; }
.je-page-state button { margin-top: 12px; background: none; color: inherit; border: 1px solid color-mix(in srgb, currentColor 30%, transparent); border-radius: 6px; padding: 6px 16px; cursor: pointer; font: inherit; }
.je-page-state button:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
@media (max-width: 600px) { .je-page-topbar { margin-bottom: 14px; } .je-page-title { font-size: 26px; min-height: 40px; } .je-page-title .material-icons.je-page-icon { font-size: 30px; } .je-page-title img.je-page-icon { height: 32px; } }
@media (prefers-reduced-motion: reduce) { .je-page-refresh.je-page-refresh-spin .material-icons { animation: none; } }
`;
  function ensurePageChromeCss() {
    if (document.getElementById(CSS_ID)) return;
    const style = document.createElement("style");
    style.id = CSS_ID;
    style.textContent = CSS;
    document.head.appendChild(style);
  }
  function titleHtml({ title, icon, image, count }) {
    ensurePageChromeCss();
    const picture = image ? `<img class="je-page-icon" alt="" src="${escapeHtml(image)}">` : icon ? `<span class="material-icons je-page-icon" aria-hidden="true">${escapeHtml(icon)}</span>` : "";
    const counted = count === void 0 ? "" : `<span class="je-page-count">${escapeHtml(count)}</span>`;
    return `<h1 class="je-page-title">${picture}<span class="je-page-name">${escapeHtml(title)}</span>${counted}</h1>`;
  }
  var refreshButtonHtml = (label, attributes = "") => `<button type="button" class="je-page-refresh" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" ${attributes}><i class="material-icons" aria-hidden="true">refresh</i></button>`;
  var pageHeaderHtml = (title, actions = "") => `<div class="je-page-topbar">${titleHtml(title)}<div class="je-page-actions">${actions}</div></div>`;
  function elementOf(markup) {
    const template = document.createElement("template");
    template.innerHTML = markup;
    return template.content.firstElementChild;
  }
  function pageHeader(title, ...actions) {
    const row = elementOf(pageHeaderHtml(title));
    row.lastElementChild?.append(...actions);
    return row;
  }
  var SPIN = "je-page-refresh-spin";
  var TURN_MS = 800;
  var turning = /* @__PURE__ */ new WeakMap();
  function turnWhile(button, reading) {
    const since = Date.now();
    const mine = {};
    turning.set(button, mine);
    button.classList.add(SPIN);
    const done = () => {
      setTimeout(() => {
        if (turning.get(button) === mine) button.classList.remove(SPIN);
      }, TURN_MS - (Date.now() - since) % TURN_MS);
    };
    reading.then(done, done);
  }
  function pressRefresh(button, read) {
    if (isIdle(button)) return;
    setIdle(button, true);
    const reading = read(), done = () => {
      setIdle(button, false);
    };
    turnWhile(button, reading);
    reading.then(done, done);
  }
  function refreshButton(label, read) {
    const button = elementOf(refreshButtonHtml(label));
    button.addEventListener("click", () => {
      pressRefresh(button, read);
    });
    return button;
  }
  function errorStateHtml(text2, retryLabel, retryAttrs = "") {
    ensurePageChromeCss();
    const button = retryLabel ? `<div><button type="button" ${retryAttrs}>${escapeHtml(retryLabel)}</button></div>` : "";
    return `<div class="je-page-state" role="alert">${escapeHtml(text2)}${button}</div>`;
  }

  // client/src/features/media-tags/leaving-soon/leaving-soon-page.css
  var leaving_soon_page_default = `.je-ls { width: 100%; box-sizing: border-box; padding: 12px 3vw 48px; }
.je-ls-pills { display: flex; gap: 8px; }
.je-ls-pill, .je-ls-btn { border: 1px solid rgba(128,128,128,.4); background: rgba(128,128,128,.16); color: inherit; border-radius: 999px; padding: 6px 14px; cursor: pointer; font: inherit; font-size: .9em; }
.je-ls-btn { border-radius: 6px; padding: 5px 10px; font-size: .85em; }
.je-ls-pill:hover, .je-ls-btn:not(.danger):hover:not([disabled]):not([aria-disabled="true"]), .je-ls-pill:focus-visible, .je-ls-btn:focus-visible { background: rgba(128,128,128,.34); outline: none; }
.je-ls-icon-btn { width: 36px; height: 36px; box-sizing: border-box; border: 1px solid rgba(128,128,128,.4); border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; color: inherit; background: rgba(128,128,128,.16); padding: 0; flex: none; transition: background .15s, border-color .15s, color .15s; }
.je-ls-icon-btn:hover:not([disabled]):not([aria-disabled="true"]), .je-ls-icon-btn:focus-visible { background: rgba(128,128,128,.34); outline: none; }
.je-ls-icon-btn[disabled], .je-ls-icon-btn[aria-disabled="true"] { opacity: .5; cursor: default; }
.je-ls-icon-btn .material-icons { font-size: 20px; line-height: 1; }
.je-ls-icon-btn.approve, .je-ls-icon-btn.keep { color: #3fbf6a; border-color: rgba(63,191,106,.55); }
.je-ls-icon-btn.deny { color: #ef5350; border-color: rgba(239,83,80,.55); }
.je-ls-icon-btn.date { color: var(--je-ls-accent, #00a4dc); border-color: rgba(0,164,220,.55); }
.je-ls-icon-btn.approve:hover:not([disabled]):not([aria-disabled="true"]), .je-ls-icon-btn.approve:focus-visible, .je-ls-icon-btn.keep:hover:not([disabled]):not([aria-disabled="true"]), .je-ls-icon-btn.keep:focus-visible { background: #2e9d4f; border-color: #2e9d4f; color: #fff; }
.je-ls-icon-btn.deny:hover:not([disabled]):not([aria-disabled="true"]), .je-ls-icon-btn.deny:focus-visible { background: #d03a3a; border-color: #d03a3a; color: #fff; }
.je-ls-icon-btn.date:hover:not([disabled]):not([aria-disabled="true"]), .je-ls-icon-btn.date:focus-visible { background: var(--je-ls-accent, #00a4dc); border-color: transparent; color: #fff; }
.je-ls-pill.active { background: rgba(128,128,128,.34); border-color: var(--je-ls-accent, #00a4dc); font-weight: 600; }
.je-ls-btn[disabled], .je-ls-btn[aria-disabled="true"] { opacity: .5; cursor: default; }
.je-ls-btn.danger { background: #d03a3a; border-color: transparent; color: #fff; }
/* Cards: the Requests page's layout (poster left, details right), one column on a phone. */
.je-ls-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(340px, 100%), 1fr)); gap: 1.1em; }
.je-ls-card { display: flex; gap: 1em; padding: 1em; border-radius: .5em; background: rgba(128,128,128,.1); min-width: 0; }
.je-ls-poster { position: relative; width: 80px; height: 120px; flex: none; border-radius: .5em; overflow: hidden; background: rgba(128,128,128,.18); cursor: pointer; }
.je-ls-poster:focus-visible, .je-ls-name:focus-visible { outline: 2px solid var(--je-ls-accent, #00a4dc); outline-offset: 2px; }
.je-ls-poster.plain { cursor: default; }
.je-ls-poster img { position: absolute; inset: 0; z-index: 1; width: 100%; height: 100%; object-fit: cover; display: block; }
.je-ls-poster .je-ls-fallback { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 2.2em; opacity: .35; }
.je-ls-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: .3em; }
.je-ls-head { display: flex; align-items: baseline; gap: .4em; min-width: 0; }
.je-ls-name { font-weight: 600; line-height: 1.25; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.je-ls-name.plain { cursor: default; }
.je-ls-year { opacity: .65; font-size: .85em; flex: none; }
.je-ls-sub { opacity: .7; font-size: .85em; overflow-wrap: anywhere; }
.je-ls-note { font-style: italic; }
.je-ls-badges { display: flex; gap: .4em; flex-wrap: wrap; align-items: center; }
.je-ls-chip, .je-ls-scope { display: inline-block; padding: .18em .6em; border-radius: 999px; font-size: .68em; font-weight: 700; text-transform: uppercase; letter-spacing: .03em; line-height: 1.4; color: #fff; background: rgba(90,90,90,.85); }
.je-ls-scope { background: rgba(128,128,128,.28); color: inherit; text-transform: none; font-weight: 600; }
.je-ls-chip.warn { background: #c77c0a; }
.je-ls-chip.urgent { background: #c62828; }
.je-ls-chip.ok { background: #2e7d32; }
.je-ls-chip.soon { background: rgba(0,164,220,.85); }
.je-ls-actions, .je-ls-reqactions { margin-top: auto; padding-top: .4em; display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
.je-ls-reqactions:has(.je-ls-warn) { flex-direction: column; align-items: stretch; gap: 8px; }
.je-ls-warn { font-size: .82em; line-height: 1.3; color: #ef7a6c; }
.je-ls-confirm { display: flex; gap: 6px; flex-wrap: wrap; }
.je-ls-note-input { width: 100%; box-sizing: border-box; padding: 6px 8px; border-radius: 6px; border: 1px solid rgba(128,128,128,.45); background: rgba(128,128,128,.12); color: inherit; font: inherit; font-size: .85em; }
.je-ls-who { display: flex; align-items: center; gap: 6px; font-size: .88em; opacity: .9; flex-wrap: wrap; }
.je-ls-avatar { position: relative; width: 22px; height: 22px; border-radius: 50%; background: var(--je-ls-accent, #00a4dc); color: #fff; font-size: .75em; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; overflow: hidden; flex: none; }
.je-ls-avatar img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.je-ls-err { font-size: .82em; color: #ef7a6c; overflow-wrap: anywhere; }
.je-ls-rows { display: flex; flex-direction: column; gap: .5em; }
.je-ls-row { display: flex; align-items: center; gap: .4em .8em; flex-wrap: wrap; padding: .6em .8em; border-radius: .5em; background: rgba(128,128,128,.1); min-width: 0; }
.je-ls-row .je-ls-name { flex: 1 1 14em; }
.je-ls-row .je-ls-sub { flex: 1 1 100%; }
.je-ls-section { margin-top: 34px; }
.je-ls-section h3 { margin: 0 0 12px; font-size: 1.15em; font-weight: 500; display: flex; align-items: center; gap: 8px; }
.je-ls-notice { padding: 10px 12px; border-radius: 8px; background: rgba(199,124,10,.18); font-size: .9em; margin-top: 24px; }
.je-ls-empty { opacity: .7; padding: 40px 0; text-align: center; }
@media (max-width: 600px) {
  .je-ls-grid { grid-template-columns: minmax(0, 1fr); gap: .8em; }
  .je-ls-card { padding: .8em; gap: .8em; }
  .je-ls-poster { width: 72px; height: 108px; }
}
`;

  // client/src/features/media-tags/leaving-soon/leaving-soon-overview.ts
  var records = (value) => Array.isArray(value) ? value.filter(export52) : [];
  var text = (value) => typeof value === "string" ? value : "";
  var num = (value) => typeof value === "number" && Number.isFinite(value) ? value : null;
  function overviewOf(value) {
    const data = export52(value) ? value : {};
    return {
      problems: Array.isArray(data.problems) ? data.problems.filter((p) => typeof p === "string" && p !== "") : [],
      held: records(data.held).map((h) => ({
        kind: text(h.kind),
        title: text(h.title),
        year: num(h.year),
        scope: text(h.scope) || null,
        seasonNumber: num(h.seasonNumber),
        episodeNumber: num(h.episodeNumber),
        state: text(h.state),
        reasons: records(h.reasons).map((r) => ({ code: text(r.code), seasonNumber: num(r.seasonNumber), episodeNumber: num(r.episodeNumber) })),
        error: text(h.error) || null,
        size: num(h.size),
        itemId: text(h.itemId) || null
      })),
      removed: records(data.removed).map((r) => ({
        action: text(r.action),
        at: text(r.at) || null,
        title: text(r.title),
        seasonNumber: num(r.seasonNumber),
        episodeNumber: num(r.episodeNumber),
        version: r.version === true
      }))
    };
  }
  async function loadOverview(fresh, log) {
    try {
      const client = export0();
      return overviewOf(await client.ajax({ type: "GET", url: client.getUrl("JellyfinEnhanced/reclaimerr/overview") + (fresh ? "?fresh=true" : ""), dataType: "json" }));
    } catch (err) {
      console.debug(log, "could not load the holds and removals:", err);
      return null;
    }
  }
  function holdText(reason, p) {
    const key = `leavingsoon_hold_${reason.code}`;
    const said = p.t(key);
    const base = said && said !== key ? said : p.t("leavingsoon_hold_unknown");
    const where = reason.episodeNumber != null && reason.seasonNumber != null ? p.t("leavingsoon_scope_episode", { season: reason.seasonNumber, episode: reason.episodeNumber }) : reason.seasonNumber != null ? p.t("leavingsoon_scope_season", { season: reason.seasonNumber }) : "";
    return where ? `${base} (${where})` : base;
  }
  function overviewRow(p, title, itemId, year, chipText, chipLevel, details) {
    const el = document.createElement("div");
    el.className = "je-ls-row";
    el.innerHTML = `<div class="je-ls-name${itemId ? " focusable" : " plain"}"${itemId ? ' role="link" tabindex="0"' : ""} title="${p.esc(title)}">${p.esc(title)}</div>` + (year ? `<span class="je-ls-year">(${p.esc(year)})</span>` : "") + `<span class="je-ls-chip ${p.esc(chipLevel)}">${p.esc(chipText)}</span>` + (details.length ? `<div class="je-ls-sub">${p.esc(details.join(" · "))}</div>` : "");
    if (itemId) {
      el.dataset.key = itemId;
      p.linkTo(el, itemId);
    }
    return el;
  }
  function rowsSection(p, icon, title, rows) {
    const sec = document.createElement("div");
    sec.className = "je-ls-section";
    sec.innerHTML = `<h3><span class="material-icons" aria-hidden="true">${p.esc(icon)}</span>${p.esc(title)}</h3>`;
    const list = document.createElement("div");
    list.className = "je-ls-rows";
    list.append(...rows);
    sec.appendChild(list);
    return sec;
  }
  function paintOverview(host, overview, p) {
    host.textContent = "";
    if (!overview) return;
    for (const problem of overview.problems) {
      const note = document.createElement("div");
      note.className = "je-ls-notice";
      note.textContent = p.t("leavingsoon_overview_problem", { reason: problem });
      host.appendChild(note);
    }
    if (overview.held.length) {
      host.appendChild(rowsSection(p, "pause_circle", p.t("leavingsoon_held_title", { count: overview.held.length }), overview.held.map((h) => {
        const scope = h.scope === "version" ? p.t("leavingsoon_scope_version") : h.kind === "schedule" ? p.scopeLabel(h) : "";
        const details = [scope, ...h.reasons.map((r) => holdText(r, p)), h.error ?? "", p.formatSize(h.size)].filter(Boolean);
        const failed = h.state === "failed";
        return overviewRow(p, h.title, h.itemId, h.year, p.t(failed ? "leavingsoon_held_failed" : "leavingsoon_held_blocked"), failed ? "urgent" : "warn", details);
      })));
    }
    if (overview.removed.length) {
      host.appendChild(rowsSection(p, "history", p.t("leavingsoon_removed_title", { count: overview.removed.length }), overview.removed.map((r) => {
        const scope = r.version ? p.t("leavingsoon_scope_version") : p.scopeLabel({ ...r, scope: r.episodeNumber != null ? "episode" : r.seasonNumber != null ? "season" : "" });
        const details = [scope, r.at ? p.relativeDate(r.at) : ""].filter(Boolean);
        const moved = r.action === "moved";
        return overviewRow(p, r.title, null, null, p.t(moved ? "leavingsoon_removed_moved" : "leavingsoon_removed_deleted"), moved ? "soon" : "ok", details);
      })));
    }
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

  // client/src/features/shared/pressed-changes.ts
  function pressedChanges() {
    let all = [];
    return {
      /** What was changed, in the order of the presses. */
      list: () => all.map((made) => made.change),
      add(change) {
        const made = { change, agreed: false };
        all.push(made);
        return { agreed() {
          made.agreed = true;
        }, drop() {
          all = all.filter((other) => other !== made);
        } };
      },
      /** A list is asked for now. To be called when it is there: forgets what it knows, except what `stays`. */
      asking() {
        const known = new Set(all.filter((made) => made.agreed));
        return (stays = () => false) => {
          all = all.filter((made) => !known.has(made) || stays(made.change));
        };
      },
      clear() {
        all = [];
      }
    };
  }

  // client/src/features/media-tags/editor/removal-name.ts
  function removalName(name, year, ...parts) {
    if (!name) return "";
    return [year ? `${name} (${String(year)})` : name, ...parts].filter(Boolean).join(" · ");
  }

  // client/src/features/media-tags/second-press.ts
  var DOUBLE_MS = 500;
  var NEAR_PX = 40;
  var KEYS = /* @__PURE__ */ new Set(["Enter", " ", "GamepadA"]);
  var XBOX_A = 195;
  var near = (a, b) => Math.abs(a.x - b.x) < NEAR_PX && Math.abs(a.y - b.y) < NEAR_PX;
  var drop = (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  function holdKeys(root, soon) {
    let dropped = "";
    root.addEventListener("keydown", (event) => {
      const { key, repeat, target } = event;
      dropped = "";
      if (!(KEYS.has(key) || event.keyCode === XBOX_A) || key === " " && target instanceof Element && target.matches("input, textarea, select")) return;
      if (!soon() && !(repeat && key !== " ")) return;
      dropped = key;
      drop(event);
    }, true);
    root.addEventListener("keyup", (event) => {
      if (event.key === dropped) drop(event);
    }, true);
  }
  function secondPresses() {
    let last = null, changed = null;
    const soon = () => changed !== null && Date.now() - changed.at < DOUBLE_MS;
    return {
      /** The press that is being answered moved things. */
      moved() {
        changed = last && { ...last, at: Date.now() };
      },
      guard(root) {
        holdKeys(root, soon);
        root.addEventListener("click", (event) => {
          const { clientX: x, clientY: y, detail } = event;
          const here = changed && detail > 0 && near(changed, { x, y });
          if (here && (detail > 1 || soon())) {
            drop(event);
            return;
          }
          last = { x, y };
          changed = null;
        }, true);
      }
    };
  }

  // client/src/features/media-tags/leaving-soon/leaving-soon-cards.ts
  function cardFor(drawn, key, says, make, asIs = false) {
    const before = drawn.get(key);
    if (before && (asIs || before.says === says)) return before.card;
    const card = make();
    card.dataset.key = key;
    drawn.set(key, { says, card });
    return card;
  }
  var cardsIn = (area) => [...area.querySelectorAll("[data-key]")];
  function wayBack(area, at, otherwise) {
    const card = at.closest("[data-key]"), place = card ? cardsIn(area).indexOf(card) : -1;
    return {
      focus() {
        if (at.isConnected) {
          at.focus({ preventScroll: true });
          return;
        }
        const now = cardsIn(area), same = now.find((other) => other.dataset.key === card?.dataset.key);
        for (const next of [...same ? [same] : [], ...now.slice(place), ...now.slice(0, place).reverse()]) {
          const stops = [...next.querySelectorAll("button, [tabindex]")];
          const stop = stops.find((other) => other.className === at.className) ?? stops[0];
          if (stop) {
            stop.focus({ preventScroll: true });
            return;
          }
        }
        otherwise();
      }
    };
  }
  function keepingFocus(area, fill, otherwise) {
    const at = area.contains(document.activeElement) ? document.activeElement : null, back = at && wayBack(area, at, otherwise);
    fill();
    if (document.activeElement !== at) back?.focus();
  }

  // client/src/core/live.ts
  var KEEP_MS = 36 * 36e5;
  var PAGES = "JE_pages";

  // client/src/core/kept-pages.ts
  var MOST_OF_ONE = 3e5;
  var MOST_OF_ALL = 12e5;
  var MOST = 40;
  var WRITE_MS = 3e4;
  var PATIENCE_MS = 1e3;
  var INTERNAL = /^(?:path|\w*folder|\w*token|apiKey|profileName|settings|executionError|requestsError)$/i;
  var ADDRESS = /:\/\/|\S@\S+\.\S/;
  var PICTURE = /^(?:poster|backdrop)Url$/;
  var writable = (key, value) => INTERNAL.test(key) || typeof value === "string" && (PICTURE.test(key) ? !value.startsWith("https://") : ADDRESS.test(value)) ? void 0 : value;
  var isEntry = (value) => typeof value === "object" && value !== null && typeof value.question === "string" && typeof value.owner === "string" && typeof value.at === "number" && typeof value.text === "string";
  function noted() {
    try {
      const [whose = "", , ...forgotten] = localStorage.getItem(PAGES)?.split("\n") ?? [];
      return { whose, forgotten };
    } catch {
      return { whose: "", forgotten: [] };
    }
  }
  function createKnown(live, { owner }) {
    const entries = /* @__PURE__ */ new Map();
    const unwritten = /* @__PURE__ */ new Set();
    const written = /* @__PURE__ */ new Set();
    let turn = 0;
    const stale = [];
    let over = !owner || !window.indexedDB;
    let opened = false;
    let timer, database, ready;
    const counts = () => !over && live.kept.known === known;
    const use = (mode, work) => (database ?? (database = new Promise((resolve, reject) => {
      const request = window.indexedDB.open(PAGES, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("answers", { keyPath: "question" });
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          database = void 0;
          request.result.close();
        };
        resolve(request.result);
      };
      request.onerror = () => {
        reject(request.error);
      };
    }))).then((db) => new Promise((resolve, reject) => {
      const transaction = db.transaction("answers", mode);
      work(transaction.objectStore("answers"));
      transaction.oncomplete = () => {
        resolve();
      };
      transaction.onabort = () => {
        reject(transaction.error);
      };
    })).catch((error) => {
      database = void 0;
      console.debug("🪼 Jellyfin Enhanced: This browser does not keep what pages showed:", error);
    });
    function note(forgotten = []) {
      try {
        localStorage.setItem(PAGES, [owner, Date.now(), ...forgotten].join("\n"));
      } catch {
        over = true;
      }
    }
    const startingWith = (beginning) => window.IDBKeyRange.bound(beginning, `${beginning}￿`);
    function heed(forgotten) {
      for (const beginning of forgotten) for (const question of [...entries.keys()]) if (question.startsWith(beginning)) {
        entries.delete(question);
        unwritten.add(question);
      }
    }
    function write() {
      clearTimeout(timer);
      timer = void 0;
      if (!unwritten.size || !counts()) return;
      const { whose, forgotten } = noted();
      if (whose !== owner) over = true;
      else {
        heed(forgotten);
        note();
      }
      if (over) {
        entries.clear();
        return;
      }
      const questions = [...unwritten], held = questions.map((question) => entries.get(question));
      unwritten.clear();
      void use("readwrite", (store) => {
        questions.forEach((question, index) => {
          const entry = held[index];
          if (entry) store.put(entry);
          else store.delete(question);
        });
      });
      questions.forEach((question, index) => {
        if (held[index]) written.add(question);
        else written.delete(question);
      });
    }
    function plan() {
      const soon = [...unwritten].some((question) => !written.has(question));
      if (timer !== void 0 && !soon) return;
      clearTimeout(timer);
      timer = setTimeout(write, soon ? 500 : WRITE_MS);
    }
    function keep(question, value) {
      const text2 = JSON.stringify(value, writable), before = entries.get(question);
      entries.delete(question);
      if (text2.length <= MOST_OF_ONE) entries.set(question, { question, owner, at: Date.now(), text: text2 });
      let size = [...entries.values()].reduce((sum, entry) => sum + entry.text.length, 0);
      for (const [oldest, entry] of entries) {
        if (entries.size <= MOST && size <= MOST_OF_ALL) break;
        entries.delete(oldest);
        unwritten.add(oldest);
        size -= entry.text.length;
      }
      unwritten.add(question);
      if (before?.text !== text2) plan();
    }
    function join(found) {
      const isKept = (entry) => isEntry(entry) && entry.owner === owner && entry.at <= Date.now() && Date.now() - entry.at < KEEP_MS;
      const newer = [...entries.values()];
      entries.clear();
      for (const entry of found.filter(isKept).sort((a, b) => a.at - b.at)) entries.set(entry.question, entry);
      heed(stale);
      for (const entry of newer) {
        entries.delete(entry.question);
        entries.set(entry.question, entry);
      }
      for (const value of found) if (isEntry(value)) {
        written.add(value.question);
        if (!entries.has(value.question)) unwritten.add(value.question);
      }
      if (unwritten.size) plan();
    }
    function open() {
      if (opened || !counts()) return;
      opened = true;
      document.addEventListener("visibilitychange", left);
      const { whose, forgotten } = noted();
      note(whose === owner ? forgotten : []);
      if (over) return;
      if (whose !== owner) {
        window.indexedDB.deleteDatabase(PAGES);
        return;
      }
      const reading = use(forgotten.length ? "readwrite" : "readonly", (store) => {
        for (const beginning of forgotten) store.delete(startingWith(beginning));
        const all = store.getAll();
        all.onsuccess = () => {
          if (counts()) join(all.result);
        };
      }).then(() => {
        const now = noted();
        if (forgotten.length && counts() && now.whose === owner) note(now.forgotten.filter((beginning) => !forgotten.includes(beginning)));
      });
      ready = Promise.race([reading, new Promise((resolve) => {
        setTimeout(resolve, PATIENCE_MS);
      })]).then(() => {
        ready = void 0;
      });
    }
    function left() {
      if (live.kept.known !== known) document.removeEventListener("visibilitychange", left);
      if (document.visibilityState !== "hidden") return;
      write();
      void database?.then((db) => {
        db.close();
      }).catch(() => {
      });
      database = void 0;
    }
    const known = {
      get ready() {
        open();
        return ready;
      },
      last(question, within = KEEP_MS) {
        open();
        const entry = counts() ? entries.get(question) : void 0;
        if (!entry || Date.now() - entry.at >= Math.min(within, KEEP_MS)) return void 0;
        return { value: JSON.parse(entry.text), at: entry.at };
      },
      asks(question) {
        open();
        const asked = turn;
        return (value) => {
          if (asked === turn && counts()) keep(question, value);
        };
      },
      forget(beginning) {
        turn++;
        stale.push(beginning);
        for (const question of [...entries.keys(), ...written]) if (question.startsWith(beginning)) {
          entries.delete(question);
          written.delete(question);
        }
        if (!counts() || noted().whose !== owner) return;
        void use("readwrite", (store) => {
          store.delete(startingWith(beginning));
        });
      }
    };
    if (noted().whose === owner) (window.requestIdleCallback ?? setTimeout)(open);
    return known;
  }
  function keptPages(live) {
    var _a;
    return live && ((_a = live.kept).known ?? (_a.known = createKnown(live, live.kept)));
  }

  // client/src/features/media-tags/leaving-soon/leaving-soon-list.ts
  function listOf(value) {
    const data = export52(value) ? value : {};
    const items = Array.isArray(data.items) ? data.items.filter(export52) : [];
    const rows = (v) => Array.isArray(v) ? v.filter(export52) : [];
    return {
      provider: data.provider === "reclaimerr" ? "reclaimerr" : "maintainerr",
      admin: data.admin === true,
      canRequest: data.canRequest === true,
      actions: data.actions === true,
      items,
      requests: rows(data.requests),
      mine: rows(data.mine),
      requestsUnavailable: data.requestsUnavailable === true,
      requestsError: typeof data.requestsError === "string" && data.requestsError ? data.requestsError : null,
      graceDays: typeof data.graceDays === "number" && Number.isInteger(data.graceDays) ? data.graceDays : null,
      source: typeof data.source === "string" && data.source ? data.source : null,
      older: data.older === true
    };
  }
  function canMove(data, item) {
    return data.actions && ["Movie", "Series", "Season"].includes(item.type);
  }
  function answeredList(value) {
    if (!export52(value) || !Array.isArray(value.items)) throw new Error("no list of titles");
    return listOf(value);
  }
  function requesterNote(note) {
    const text2 = (note ?? "").trim();
    if (/^(?:Approved|Denied) by .+ in Jellyfin$/.test(text2)) return "";
    return text2.replace(/ \((?:Approved|Denied) by [^()]+ in Jellyfin\)$/, "");
  }

  // client/src/features/media-tags/leaving-soon/leaving-soon-kept.ts
  var KEPT = "leaving soon";
  function lockButton(button, off) {
    setIdle(button, off && button === document.activeElement);
    button.disabled = off && !isIdle(button);
  }
  function createKeptList(live) {
    const before = { leaving: false, requests: false }, waiting = { leaving: /* @__PURE__ */ new Set(), requests: /* @__PURE__ */ new Set() };
    const known = () => keptPages(live());
    known();
    function isNow(...parts) {
      for (const part of parts) {
        before[part] = false;
        for (const button of waiting[part]) lockButton(button, false);
        waiting[part].clear();
      }
    }
    function waits(part, ...buttons) {
      if (!before[part]) return;
      for (const button of buttons) {
        lockButton(button, true);
        waiting[part].add(button);
      }
    }
    return {
      /** Which parts on screen are from before the current settings or page load. */
      before,
      isNow,
      waits,
      /** Both parts on screen are from before a setting change: their buttons wait until the server has said them again. */
      notNow(leaving, requests) {
        before.leaving = before.requests = true;
        waits("leaving", ...leaving);
        waits("requests", ...requests);
      },
      /** What was kept, about to be drawn, and when the server said it. */
      take() {
        const last = known()?.last(KEPT);
        if (!last) return null;
        before.leaving = before.requests = true;
        return { list: { ...listOf(last.value), older: true }, at: last.at };
      },
      /** Taken as the list is asked for: keeps the answer. (Without its requests it is not what the next page load opens with.) */
      keeper() {
        const keep = known()?.asks(KEPT);
        return (list) => {
          if (!list.older && !list.requestsUnavailable) keep?.(list);
        };
      },
      /** The user changed what it says, or was refused it. */
      forget() {
        known()?.forget(KEPT);
      }
    };
  }

  // client/src/features/media-tags/leaving-soon/leaving-soon-changes.ts
  function onDay(item, day) {
    if (item.movesFrom == null) return { ...item, deleteAt: day };
    return { ...item, movesFrom: day, deleteAt: day === null || item.deleteAt == null ? day : Math.max(day, item.deleteAt) };
  }
  function withMoved(items, changes) {
    let now = items;
    for (const change of changes) {
      now = change.kept ? now.filter((item) => item.id !== change.id) : now.map((item) => item.id === change.id ? onDay(item, change.deleteAt) : item).sort((a, b) => (a.deleteAt ?? Infinity) - (b.deleteAt ?? Infinity) || 0);
    }
    return now;
  }
  function withDecided(requests, decisions) {
    const rows = requests.map((row) => decisions.find((made) => made.row.id === row.id)?.row ?? row);
    for (const { row, place } of [...decisions].sort((a, b) => a.place - b.place)) if (!rows.includes(row)) rows.splice(place, 0, row);
    return rows;
  }

  // client/src/features/media-tags/leaving-soon/leaving-soon-unread.ts
  function unreadPage(t, again) {
    let shown = null;
    let focusWaits = false;
    function keepFocus(give) {
      if (focusWaits && document.activeElement === document.body) give();
      focusWaits = false;
    }
    return {
      keepFocus,
      draw(host, error) {
        const why = t(errorStatus(error) === 401 ? "error_signed_out" : "leavingsoon_unavailable");
        if (host.firstElementChild && host.firstElementChild === shown?.element && shown.why === why) return;
        host.innerHTML = errorStateHtml(why);
        const element = host.firstElementChild, row = document.createElement("div"), retry = document.createElement("button");
        retry.type = "button";
        retry.textContent = t("discovery_retry");
        retry.addEventListener("click", () => {
          focusWaits = document.activeElement === retry;
          again(host);
        });
        row.append(retry);
        element?.append(row);
        shown = { element, why };
        keepFocus(() => {
          retry.focus();
        });
      }
    };
  }

  // client/src/features/media-tags/leaving-soon/leaving-soon-popups.ts
  var parseColour = (value) => {
    const m = String(value || "").match(/[\d.]+/g);
    return m && m.length >= 3 ? m.map(Number) : null;
  };
  var brightness = (c) => 0.299 * (c[0] ?? 0) + 0.587 * (c[1] ?? 0) + 0.114 * (c[2] ?? 0);
  function opaqueSurface(el) {
    const candidates = [];
    for (let n = el.parentElement; n; n = n.parentElement) candidates.push(n);
    for (const sel of [".backgroundContainer", ".skinBody"]) {
      const n = document.querySelector(sel);
      if (n) candidates.push(n);
    }
    for (const n of candidates) {
      const c = parseColour(getComputedStyle(n).backgroundColor);
      if (c && (c.length === 3 || (c[3] ?? 0) >= 0.95)) return c;
    }
    return null;
  }
  function paintPopups(select, dateInput) {
    const text2 = parseColour(getComputedStyle(select).color);
    const light = !!text2 && brightness(text2) > 140;
    const surface = opaqueSurface(select);
    const readable = !!text2 && !!surface && Math.abs(brightness(text2) - brightness(surface)) > 90;
    const bg = readable && surface ? `rgb(${surface[0]}, ${surface[1]}, ${surface[2]})` : light ? "#2b2b2b" : "#ffffff";
    const fg = readable && text2 ? `rgb(${text2[0]}, ${text2[1]}, ${text2[2]})` : light ? "#f2f2f2" : "#1a1a1a";
    for (const el of [select, dateInput]) if (el) el.style.colorScheme = light ? "dark" : "light";
    for (const option of select.options) {
      option.style.backgroundColor = bg;
      option.style.color = fg;
    }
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
            const text2 = press.failed(error);
            if (text2 !== "") saved?.(Object(error));
            if (text2) say(text2);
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
  function answerFirst(JE) {
    const core = JE.core ?? (JE.core = {});
    if (core.answerFirst) return core.answerFirst;
    const { press, forget, ...rest } = createAnswerFirst(
      (text2) => {
        JE.toast?.(escapeHtml(text2), FAILURE_MS, { failed: true });
      },
      (error) => {
        console.error("🪼 Jellyfin Enhanced: after a press:", error);
      },
      (callOff) => JE.stillSaving?.(callOff)
    );
    JE.session?.onUserChange?.("answer-first", forget);
    return core.answerFirst = {
      ...rest,
      press(what) {
        JE.session?.checkNow?.("answer-first");
        press(what);
      }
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
  var shortDate = (date) => date.toLocaleDateString(dateLocale(), { day: "numeric", month: "short", year: "numeric" });

  // client/src/core/tmdb-image.ts
  var isSafeTmdbImagePath = (path) => typeof path === "string" && /^\/[\w.-]+\.(?:jpe?g|png|webp|avif|svg)$/i.test(path);
  function tmdbImage(size, path) {
    const file = isSafeTmdbImagePath(path) ? path : "";
    return file && `https://image.tmdb.org/t/p/${size}${file}`;
  }

  // client/src/features/media-tags/leaving-soon/leaving-soon-page.ts
  var LOG = "🪼 Jellyfin Enhanced: Leaving Soon:";
  var POLL_MS = 5 * 60 * 1e3;
  var DAY_MS = 864e5;
  var utcDate = (value) => new Date(/(?:[zZ]|[+-]\d\d:?\d\d)$/.test(value) ? value : `${value}Z`);
  var pad2 = (n) => String(n).padStart(2, "0");
  var localInput = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  function formatSize(bytes) {
    if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "";
    const gb = bytes / 1073741824;
    if (gb >= 1024) return `${(gb / 1024).toFixed(2)} TB`;
    return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(bytes / 1048576)} MB`;
  }
  function tmdbPoster(path) {
    if (!path) return null;
    if (path.startsWith("https://image.tmdb.org/")) return path;
    return tmdbImage("w185", path) || null;
  }
  function navigateToItem(itemId) {
    if (!itemId) return;
    try {
      const host = window;
      if (host.Emby?.Page?.showItem) {
        host.Emby.Page.showItem(itemId);
        return;
      }
    } catch {
    }
    window.location.hash = `#!/details?id=${itemId}`;
  }
  function createLeavingSoonPage(JE) {
    if (JE.pluginConfig?.LeavingSoonPageEnabled !== true) return null;
    let pollTimer = null;
    let mounted = null;
    let filter = "all";
    let loadTicket = 0, overviewTicket = 0, revision = 0;
    let view = null;
    let saidAt = 0;
    const last = createKeptList(() => JE.live), { before } = last;
    let overview = null;
    const openForms = /* @__PURE__ */ new Map();
    let stopGrowing = () => {
    };
    let requestSource = null;
    const moved = pressedChanges(), decided = pressedChanges(), presses = secondPresses();
    let sending = 0;
    const t = (key, params) => {
      try {
        return JE.t(key, params);
      } catch {
        return key;
      }
    };
    const unread = unreadPage(t, (host) => {
      renderForCustomTab(host);
    });
    const esc = (value) => JE.escapeHtml(String(value ?? ""));
    function daysLeft(deleteAt) {
      if (typeof deleteAt !== "number" || !Number.isFinite(deleteAt)) return null;
      const day = (ms) => {
        const d = new Date(ms);
        return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
      };
      return day(deleteAt) - day(Date.now());
    }
    function relativeDate(value) {
      const date = utcDate(value);
      if (Number.isNaN(date.getTime())) return "";
      const diff = Date.now() - date.getTime();
      if (diff < 0) return shortDate(date);
      const minutes = Math.floor(diff / 6e4), hours = Math.floor(diff / 36e5), days = Math.floor(diff / DAY_MS);
      if (minutes < 1) return t("requests_just_now");
      if (minutes < 60) return t("requests_minutes_ago").replace("{minutes}", String(minutes));
      if (hours < 24) return t("requests_hours_ago").replace("{hours}", String(hours));
      if (days < 30) return t("requests_days_ago").replace("{days}", String(days));
      return shortDate(date);
    }
    function chip(deleteAt) {
      const d = daysLeft(deleteAt);
      if (d === null) return { text: t("leavingsoon_soon"), level: "soon" };
      if (d <= 0) return { text: t("leavingsoon_today"), level: "urgent" };
      if (d === 1) return { text: t("leavingsoon_tomorrow"), level: "urgent" };
      return { text: t("leavingsoon_in_days", { days: d }), level: d <= 7 ? "warn" : "soon" };
    }
    function injectStyles() {
      JE.core.ui?.injectCss?.("je-leavingsoon-styles", leaving_soon_page_default);
      try {
        document.documentElement.style.setProperty("--je-ls-accent", JE.themer?.getThemeVariables?.()?.primaryAccent || "#00a4dc");
      } catch {
      }
    }
    async function load(opening = false) {
      const client = export0(), itemsKnown = moved.asking(), requestsKnown = decided.asking(), keep = last.keeper();
      const list = answeredList(await client.ajax({ type: "GET", url: client.getUrl("JellyfinEnhanced/leaving-soon/list", opening ? { last: true } : void 0), dataType: "json" }));
      keep(list);
      return { list, itemsKnown, requestsKnown };
    }
    const ahead = headStart(() => {
      const lease = JE.session?.createLease?.(), at = revision;
      return () => at === revision && (!lease || lease.isCurrent());
    }, () => load(before.leaving || !view?.host.isConnected));
    async function reasonOf(err) {
      const failure = export52(err) ? err : {};
      try {
        const body = typeof failure.json === "function" ? await failure.json() : null;
        if (export52(body) && typeof body.error === "string" && body.error) return body.error;
      } catch {
      }
      return typeof failure.status === "number" ? String(failure.status) : "";
    }
    function readAgain() {
      last.forget();
      if (pollTimer !== null) void refresh("action");
    }
    function move(change, send) {
      let made = null;
      answerFirst(JE).press({
        key: `removal:${change.id}`,
        show() {
          made = moved.add(change);
          drawLeaving();
          presses.moved();
          return () => {
            made?.drop();
            drawLeaving();
          };
        },
        async send() {
          sending++;
          try {
            if (!await send()) throw new Error("refused");
          } finally {
            sending--;
          }
        },
        done() {
          made?.agreed();
          readAgain();
        },
        failed() {
          readAgain();
          return null;
        }
      });
    }
    function review(request, approve, note, timing) {
      const { id } = request, source = requestSource;
      let made = null;
      answerFirst(JE).press({
        key: `removal-request:${id}`,
        show() {
          const before2 = view?.cards.requests.get(String(id)), form = openForms.get(id);
          openForms.delete(id);
          const day = typeof timing?.date === "string" ? { scheduledAt: timing.date } : {};
          made = decided.add({ row: { ...request, status: approve ? "approved" : "denied", ...day }, place: view ? requestRows(view).findIndex((row) => row.id === id) : 0 });
          drawRequests();
          presses.moved();
          return () => {
            made?.drop();
            if (view && before2 && source === requestSource) {
              view.cards.requests.set(String(id), before2);
              last.waits("requests", ...before2.card.querySelectorAll(".je-ls-reqactions .je-ls-icon-btn"));
              if (form) openForms.set(id, form);
            }
            drawRequests();
          };
        },
        async send() {
          const client = export0();
          try {
            await client.ajax({ type: "POST", url: client.getUrl(`JellyfinEnhanced/reclaimerr/requests/${id}/${approve ? "approve" : "deny"}`), data: JSON.stringify({ ...note ? { note } : {}, ...timing ?? {}, ...source ? { source } : {} }), contentType: "application/json", dataType: "json" });
          } catch (err) {
            throw new Error(await reasonOf(err));
          }
        },
        done() {
          made?.agreed();
          JE.toast?.(esc(t(approve ? "leavingsoon_approved" : "leavingsoon_denied")));
          readAgain();
        },
        failed(error) {
          readAgain();
          return t("maintainerr_failed", { error: error instanceof Error ? error.message : "" });
        }
      });
    }
    function iconButton(kind, icon, label) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `je-ls-icon-btn ${kind}`;
      b.title = label;
      b.setAttribute("aria-label", label);
      b.innerHTML = `<i class="material-icons" aria-hidden="true">${esc(icon)}</i>`;
      return b;
    }
    function linkTo(el, itemId) {
      for (const target of el.querySelectorAll(".je-ls-poster, .je-ls-name")) {
        target.addEventListener("click", () => navigateToItem(itemId));
        target.addEventListener("keydown", (e) => {
          if (e.key === "Enter") navigateToItem(itemId);
        });
      }
    }
    function card(item, data) {
      const c = chip(item.deleteAt);
      const el = document.createElement("div");
      el.className = "je-ls-card";
      el.dataset.type = String(item.type ?? "");
      const poster = export0().getUrl(`Items/${encodeURIComponent(String(item.id))}/Images/Primary`, { maxHeight: 360, quality: 90 });
      const date = typeof item.deleteAt === "number" && Number.isFinite(item.deleteAt) ? shortDate(new Date(item.deleteAt)) : "";
      const when = [date ? t("leavingsoon_leaves_on", { date }) : "", formatSize(item.size)].filter(Boolean).join(" · ");
      el.innerHTML = `<div class="je-ls-poster focusable" role="link" tabindex="0" aria-label="${esc(item.name)}"><span class="je-ls-fallback material-icons" aria-hidden="true">${item.type === "Movie" ? "movie" : "tv"}</span><img referrerpolicy="no-referrer" alt="" loading="lazy" src="${esc(poster)}"/></div><div class="je-ls-info"><div class="je-ls-head"><div class="je-ls-name" role="link" tabindex="0" title="${esc(item.name)}">${esc(item.name)}</div>` + (item.year ? `<span class="je-ls-year">(${esc(item.year)})</span>` : "") + "</div>" + (item.detail ? `<div class="je-ls-sub">${esc(item.detail)}</div>` : "") + `<div class="je-ls-badges"><span class="je-ls-chip ${esc(c.level)}">${esc(c.text)}</span>` + (item.versionOnly ? `<span class="je-ls-scope">${esc(t("leavingsoon_one_version"))}</span>` : "") + "</div>" + (when ? `<div class="je-ls-sub">${esc(when)}</div>` : "") + (canMove(data, item) ? '<div class="je-ls-actions"></div>' : "") + "</div>";
      const img = el.querySelector("img");
      img?.addEventListener("error", () => img.remove());
      linkTo(el, item.id);
      const actions = el.querySelector(".je-ls-actions");
      if (actions) {
        const reclaimerr = data.provider === "reclaimerr";
        const keep = iconButton("keep", "shield", t("maintainerr_keep"));
        keep.addEventListener("click", () => {
          if (isIdle(keep)) return;
          move({ id: item.id, kept: true }, () => (JE.removalMenu ?? JE.maintainerrMenu)?.act?.("unmark", { itemId: item.id }, "maintainerr_kept", reclaimerr ? null : { path: "mark", body: { itemId: item.id }, doneKey: "maintainerr_marked" }, data.provider));
        });
        const when2 = iconButton("date", "event", t(reclaimerr ? "reclaimerr_change_date" : "maintainerr_postpone"));
        when2.addEventListener("click", () => {
          if (!isIdle(when2)) (JE.removalMenu ?? JE.maintainerrMenu)?.postpone?.(
            item.id,
            { Marked: true, DeleteAt: item.movesFrom ?? item.deleteAt ?? null, Name: removalName(item.name, item.year, item.detail, item.versionOnly ? t("leavingsoon_one_version") : ""), Tool: data.provider },
            view && wayBack(view.leaving, when2, focusTop),
            "postpone",
            void 0,
            null,
            (deleteAt, send) => {
              move({ id: item.id, kept: false, deleteAt }, send);
            }
          );
        });
        last.waits("leaving", keep, when2);
        actions.append(keep, when2);
      }
      return el;
    }
    function requestPoster(r) {
      if (r.itemId) return export0().getUrl(`Items/${encodeURIComponent(r.itemId)}/Images/Primary`, { maxHeight: 360, quality: 90 });
      return tmdbPoster(r.posterPath);
    }
    function scopeLabel(r) {
      if (r.scope === "season" && r.seasonNumber != null) return t("leavingsoon_scope_season", { season: r.seasonNumber });
      if (r.scope === "episode" && r.episodeNumber != null && r.seasonNumber != null) return t("leavingsoon_scope_episode", { season: r.seasonNumber, episode: r.episodeNumber });
      if (r.scope === "movie_version") return [r.versionResolution, formatSize(r.versionSize)].filter(Boolean).join(" · ");
      return "";
    }
    function requestChip(r) {
      if (r.executionError || r.scheduleState === "failed" || r.scheduleState === "blocked") return { text: t("leavingsoon_status_failed"), level: "urgent" };
      if (r.deferred) return { text: t("leavingsoon_status_deferred"), level: "warn" };
      return { text: t(`leavingsoon_status_${r.status}`) || r.status, level: r.status === "denied" ? "urgent" : r.status === "approved" ? "ok" : "warn" };
    }
    function requestCard(r, admin) {
      const el = document.createElement("div");
      el.className = "je-ls-card je-ls-reqcard";
      const when = r.createdAt ? relativeDate(r.createdAt) : "";
      const poster = requestPoster(r);
      const person = r.jellyfinUser || r.requestedBy || "";
      const linked = r.itemId ? ' role="link" tabindex="0"' : "";
      const state = requestChip(r);
      const scope = scopeLabel(r);
      const answer = admin ? "" : requesterNote(r.adminNotes);
      const live = r.scheduleState !== "canceled" && r.scheduleState !== "completed";
      const leaves = r.scheduledAt && r.status === "approved" && live ? utcDate(r.scheduledAt) : null;
      const avatar = r.jellyfinUserId ? `<img alt="" src="${esc(export0().getUrl("UserImage", { userId: r.jellyfinUserId }))}"/>` : "";
      el.innerHTML = `<div class="je-ls-poster${r.itemId ? " focusable" : " plain"}"${linked && `${linked} aria-label="${esc(r.title)}"`}><span class="je-ls-fallback material-icons" aria-hidden="true">${r.mediaType === "movie" ? "movie" : "tv"}</span>` + (poster ? `<img referrerpolicy="no-referrer" alt="" loading="lazy" src="${esc(poster)}"/>` : "") + `</div><div class="je-ls-info"><div class="je-ls-head"><div class="je-ls-name${r.itemId ? "" : " plain"}"${linked} title="${esc(r.title)}">${esc(r.title)}</div>` + (r.year ? `<span class="je-ls-year">(${esc(r.year)})</span>` : "") + `</div><div class="je-ls-badges"><span class="je-ls-chip ${esc(state.level)}">${esc(state.text)}</span>${scope ? `<span class="je-ls-scope">${esc(scope)}</span>` : ""}</div><div class="je-ls-who"${admin && r.requestedBy ? ` title="${esc(t("leavingsoon_reclaimerr_account", { name: r.requestedBy }))}"` : ""}>` + (person ? `<span class="je-ls-avatar" aria-hidden="true">${esc(person.charAt(0).toUpperCase())}${avatar}</span><span>${esc(t("leavingsoon_requested_by", { name: person }))}</span>` : "") + "</div>" + (when ? `<div class="je-ls-sub">${esc(when)}</div>` : "") + (leaves && !Number.isNaN(leaves.getTime()) ? `<div class="je-ls-sub">${esc(t("leavingsoon_leaves_on", { date: shortDate(leaves) }))}</div>` : "") + (r.note ? `<div class="je-ls-sub je-ls-note">${esc(r.note)}</div>` : "") + (answer ? `<div class="je-ls-sub je-ls-note">${esc(answer)}</div>` : "") + (r.executionError ? `<div class="je-ls-err">${esc(r.executionError)}</div>` : "") + (admin && r.status === "pending" ? '<div class="je-ls-reqactions"></div>' : "") + "</div>";
      for (const img of el.querySelectorAll("img")) img.addEventListener("error", () => img.remove());
      if (r.itemId) linkTo(el, r.itemId);
      const actions = el.querySelector(".je-ls-reqactions");
      if (actions) {
        const box = actions;
        const showChoice = () => {
          const inside = box.contains(document.activeElement);
          openForms.delete(r.id);
          box.textContent = "";
          const ok = iconButton("approve", "check", t("leavingsoon_approve"));
          const no = iconButton("deny", "close", t("leavingsoon_deny"));
          ok.addEventListener("click", () => {
            if (!isIdle(ok)) showConfirm();
          });
          no.addEventListener("click", () => {
            if (!isIdle(no)) review(r, false);
          });
          box.append(ok, no);
          if (inside) ok.focus({ preventScroll: true });
          last.waits("requests", ok, no);
        };
        const deleteText = scope && r.scope !== "movie_version" ? t("leavingsoon_confirm_delete_scope", { scope }) : t("leavingsoon_confirm_delete");
        const showConfirm = () => {
          const inside = box.contains(document.activeElement);
          box.textContent = "";
          const warn = document.createElement("div");
          warn.className = "je-ls-warn";
          warn.textContent = deleteText;
          const note = document.createElement("input");
          note.type = "text";
          note.className = "je-ls-note-input";
          note.maxLength = 300;
          note.placeholder = t("leavingsoon_note_placeholder");
          note.setAttribute("aria-label", t("leavingsoon_note_placeholder"));
          const row = document.createElement("div");
          row.className = "je-ls-confirm";
          const yes = document.createElement("button");
          yes.type = "button";
          yes.className = "je-ls-btn danger";
          yes.textContent = t("leavingsoon_approve");
          const cancel = document.createElement("button");
          cancel.type = "button";
          cancel.className = "je-ls-btn";
          cancel.textContent = t("maintainerr_cancel");
          const when2 = document.createElement("select");
          when2.className = "je-ls-note-input";
          when2.setAttribute("aria-label", t("reclaimerr_schedule_title"));
          const byDefault = new Option("", "default");
          when2.append(byDefault, new Option(t("leavingsoon_delete_now"), "now"), new Option(t("leavingsoon_when_date"), "date"));
          const day = document.createElement("input");
          day.type = "datetime-local";
          day.className = "je-ls-note-input";
          day.hidden = true;
          day.min = localInput(new Date(Date.now() + 6e4));
          day.value = localInput(new Date(Date.now() + 7 * DAY_MS));
          day.setAttribute("aria-label", t("leavingsoon_when_date"));
          let graceDays = null;
          const sync = () => {
            graceDays = view?.asked.graceDays ?? graceDays;
            byDefault.textContent = graceDays !== null && graceDays > 0 ? t("leavingsoon_when_default_days", { days: graceDays }) : t("leavingsoon_when_default");
            day.hidden = when2.value !== "date";
            const picked = new Date(day.value);
            const valid = when2.value !== "date" || day.value !== "" && !Number.isNaN(picked.getTime()) && picked.getTime() > Date.now();
            lockButton(yes, !valid || before.requests);
            warn.textContent = when2.value === "now" ? deleteText : when2.value === "date" ? valid ? t("leavingsoon_confirm_on", { date: shortDate(picked) }) : "" : graceDays === 0 ? deleteText : graceDays !== null && graceDays > 0 ? t("leavingsoon_confirm_on", { date: shortDate(new Date(Date.now() + graceDays * DAY_MS)) }) : t("leavingsoon_confirm_grace");
          };
          when2.addEventListener("change", sync);
          day.addEventListener("input", sync);
          sync();
          yes.addEventListener("click", () => {
            if (isIdle(yes)) return;
            const timing = when2.value === "date" ? { when: "date", date: new Date(day.value).toISOString() } : when2.value === "default" && graceDays !== null ? { when: "default", graceDays } : { when: when2.value };
            review(r, true, note.value.trim(), timing);
          });
          cancel.addEventListener("click", showChoice);
          row.append(yes, cancel);
          box.append(warn, when2, day, note, row);
          paintPopups(when2, day);
          openForms.set(r.id, sync);
          if (inside) when2.focus({ preventScroll: true });
        };
        showChoice();
      }
      return el;
    }
    const painter = { t, esc, scopeLabel, relativeDate, formatSize, linkTo };
    function section(icon) {
      const all = document.createElement("div"), title = document.createElement("span"), grid = document.createElement("div");
      all.className = "je-ls-section";
      all.innerHTML = `<h3><span class="material-icons" aria-hidden="true">${esc(icon)}</span></h3>`;
      all.firstElementChild?.append(title);
      grid.className = "je-ls-grid";
      all.append(grid);
      return { all, title, grid };
    }
    function textButton(className, label) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = className;
      b.textContent = label;
      return b;
    }
    function topBar() {
      const pills = document.createElement("div");
      pills.className = "je-ls-pills";
      const top = pageHeader({ title: t("leavingsoon_title"), icon: "auto_delete", count: "" }, pills, refreshButton(t("leavingsoon_refresh"), () => refresh("press")));
      return { top, count: top.querySelector(".je-page-count"), pills };
    }
    function filterPills() {
      return [["all", "leavingsoon_all"], ["movies", "leavingsoon_movies"], ["shows", "leavingsoon_shows"]].map(([key, label]) => {
        const b = textButton("je-ls-pill", t(label));
        b.dataset.filter = key;
        b.addEventListener("click", () => {
          filter = key;
          drawLeaving(true);
        });
        return b;
      });
    }
    function build(host, list) {
      const root = document.createElement("div");
      root.className = "je-ls";
      presses.guard(root);
      const { top, count, pills } = topBar();
      const part = () => document.createElement("div"), failed = notUpdatedLine();
      const leaving = part(), notice = part(), requests = part(), holds = part();
      holds.className = "je-ls-overview";
      root.append(top, failed.line, leaving, notice, requests, holds);
      host.replaceChildren(root);
      paintOverview(holds, overview, painter);
      return {
        host,
        top,
        failed,
        count,
        pills,
        leaving,
        grid: null,
        notice,
        requests,
        asking: null,
        overview: holds,
        list,
        asked: list,
        cards: { leaving: /* @__PURE__ */ new Map(), requests: /* @__PURE__ */ new Map() },
        says: { leaving: "", requests: "", overview: overviewSays() }
      };
    }
    const focusTop = () => {
      view?.top.querySelector(".je-ls-pill.active, .je-page-refresh")?.focus({ preventScroll: true });
    };
    function drawLeaving(chosen = false) {
      if (!view) return;
      const { list, count, pills, leaving, says, cards } = view;
      const items = withMoved(list.items, moved.list());
      const total = formatSize(items.reduce((sum, item) => sum + (item.within ? 0 : item.size || 0), 0));
      count?.replaceChildren([
        `${items.length} ${t(items.length === 1 ? "leavingsoon_item" : "leavingsoon_items")}`,
        total ? t("leavingsoon_to_free", { size: total }) : ""
      ].filter(Boolean).join(" · "));
      if (!items.length) keepingFocus(pills, () => {
        pills.replaceChildren();
      }, focusTop);
      else if (!pills.firstChild) pills.append(...filterPills());
      for (const pill of pills.children) {
        const on = pill.dataset.filter === filter;
        pill.classList.toggle("active", on);
        pill.setAttribute("aria-pressed", String(on));
      }
      const shown = items.filter((i) => filter === "all" || (filter === "movies" ? i.type === "Movie" : i.type !== "Movie"));
      const about = JSON.stringify([(/* @__PURE__ */ new Date()).toDateString(), list.provider, list.actions, !items.length]), now = about + JSON.stringify(shown);
      if (now === says.leaving) return;
      says.leaving = now;
      const { grid } = view, atLeast = chosen ? 0 : drawnCards(grid);
      const listed = new Set(list.items.map((item) => item.id));
      for (const id of cards.leaving.keys()) if (!listed.has(id)) cards.leaving.delete(id);
      stopGrowing();
      stopGrowing = () => {
      };
      if (!shown.length) {
        const empty = document.createElement("div");
        empty.className = "je-ls-empty";
        empty.textContent = t(items.length ? "leavingsoon_none_here" : "leavingsoon_none");
        keepingFocus(leaving, () => {
          leaving.replaceChildren(empty);
        }, focusTop);
        view.grid = null;
        return;
      }
      keepingFocus(leaving, () => {
        const target = grid ?? document.createElement("div");
        if (!grid) {
          target.className = "je-ls-grid";
          leaving.replaceChildren(target);
        }
        if (view) view.grid = target;
        stopGrowing = growList(target, shown, (item) => cardFor(cards.leaving, item.id, about + JSON.stringify(item), () => card(item, list)), { atLeast });
      }, focusTop);
    }
    const requestRows = ({ asked }) => asked.admin ? withDecided(asked.requests, decided.list()) : asked.mine;
    function drawRequests() {
      if (!view) return;
      const { asked, notice, requests, says, cards } = view, { admin } = asked;
      if (asked.source !== requestSource) {
        requestSource = asked.source;
        cards.requests.clear();
        openForms.clear();
        decided.clear();
        says.requests = "";
      }
      for (const upToDate of openForms.values()) upToDate();
      const rows = requestRows(view);
      const about = (row) => JSON.stringify([admin, row.createdAt ? relativeDate(row.createdAt) : "", row]);
      const now = JSON.stringify([asked.requestsUnavailable, asked.requestsError, rows.map(about)]);
      if (now === says.requests) return;
      says.requests = now;
      notice.className = asked.requestsUnavailable ? "je-ls-notice" : "";
      notice.textContent = !asked.requestsUnavailable ? "" : admin && asked.requestsError ? t("leavingsoon_requests_unavailable_reason", { reason: asked.requestsError }) : t("leavingsoon_requests_unavailable");
      const listed = new Set(rows.map((row) => String(row.id)));
      for (const id of cards.requests.keys()) if (!listed.has(id)) {
        cards.requests.delete(id);
        openForms.delete(Number(id));
      }
      if (!rows.length) {
        keepingFocus(requests, () => {
          requests.replaceChildren();
        }, focusTop);
        view.asking = null;
        return;
      }
      const { all, title, grid } = view.asking ?? (view.asking = section(admin ? "inbox" : "outbox"));
      if (!requests.firstChild) requests.append(all);
      title.textContent = admin ? t("leavingsoon_requests_title", { count: rows.length - decided.list().length }) : t("leavingsoon_my_requests");
      keepingFocus(requests, () => {
        drawRows(grid, rows.map((row) => ({ key: String(row.id), make: () => cardFor(
          cards.requests,
          String(row.id),
          about(row),
          () => requestCard(row, admin),
          row.status === "pending" && openForms.has(row.id)
        ) })));
      }, focusTop);
    }
    const overviewSays = () => JSON.stringify([overview, overview?.removed.map(({ at }) => at ? relativeDate(at) : "")]);
    async function readOverview(fresh) {
      const ticket = ++overviewTicket, shownIn = view, lease = JE.session?.createLease?.();
      const { list } = shownIn ?? {};
      const answer = list?.admin && list.provider === "reclaimerr" ? await loadOverview(fresh, LOG) : null;
      if (ticket !== overviewTicket || !shownIn || view !== shownIn || lease && !lease.isCurrent()) return;
      overview = answer;
      const now = overviewSays();
      if (now === shownIn.says.overview) return;
      shownIn.says.overview = now;
      keepingFocus(shownIn.overview, () => {
        paintOverview(shownIn.overview, answer, painter);
      }, focusTop);
    }
    function dropView() {
      stopGrowing();
      stopGrowing = () => {
      };
      view = null;
      overview = null;
      openForms.clear();
      last.isNow("leaving", "requests");
      decided.asking()();
    }
    async function refresh(why, read = load, holds = true) {
      if (!mounted) return;
      const ticket = ++loadTicket;
      const lease = JE.session?.createLease?.();
      try {
        const { list, itemsKnown, requestsKnown } = await read();
        if (ticket !== loadTicket || !mounted || lease && !lease.isCurrent()) return;
        const drawn = view?.host === mounted;
        if (!view || !drawn) view = build(mounted, list);
        view.list = list;
        view.failed.say(null);
        saidAt = Date.now();
        last.isNow("leaving");
        itemsKnown();
        drawLeaving();
        unread.keepFocus(focusTop);
        const { asked } = view;
        const none = !(list.admin ? list.requests : list.mine).length;
        if (!(drawn && (before.requests ? list.older && none : list.older || why === "poll" && openForms.size && !asked.older))) {
          const unread2 = drawn && list.requestsUnavailable && list.source === asked.source && list.admin === asked.admin && none;
          view.asked = unread2 ? { ...asked, requestsUnavailable: true, requestsError: list.requestsError } : list;
          if (!unread2) {
            last.isNow("requests");
            requestsKnown(({ row }) => why !== "press" && !list.requests.some((request) => request.id === row.id));
          }
          drawRequests();
        }
        const now = list.older ? refresh("poll", load, false) : null;
        if (holds) await readOverview(why !== "poll");
        await now;
      } catch (err) {
        console.warn(LOG, "could not load the list:", err);
        if (ticket !== loadTicket || !mounted) return;
        if (!isAway(err)) last.forget();
        if (view?.host !== mounted || !outlasts(JE.live?.kept, err, saidAt)) {
          dropView();
          unread.draw(mounted, err);
          return;
        }
        view.failed.say(t("leavingsoon_unavailable"));
        if (view.asked.older && !before.requests) {
          view.asked = { ...view.asked, requestsUnavailable: true };
          drawRequests();
        }
      }
    }
    function drawLast(host) {
      const kept = last.take();
      if (!kept) return false;
      overview = null;
      saidAt = kept.at;
      view = build(host, kept.list);
      drawLeaving();
      drawRequests();
      return true;
    }
    const onChanged = () => {
      if (!sending) void refresh("action");
    };
    function stopPolling() {
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      window.removeEventListener("je-leaving-soon-changed", onChanged);
    }
    function renderForCustomTab(host, again = false) {
      stopPolling();
      const kept = again && view?.host === host;
      if (mounted && mounted !== host) mounted.replaceChildren();
      mounted = host;
      injectStyles();
      if (!kept) {
        dropView();
        if (!drawLast(host)) {
          const blocks = JE.core.ui?.skeletonGrid?.(12, { label: t("leavingsoon_loading") }) ?? document.createElement("div");
          blocks.className = "je-ls";
          host.replaceChildren(blocks);
        }
      }
      void refresh(kept ? "poll" : "press", ahead.take);
      pollTimer = setInterval(() => {
        if (!mounted || document.visibilityState === "hidden" || openForms.size && !view?.asked.older) return;
        void refresh("poll");
      }, POLL_MS);
      window.addEventListener("je-leaving-soon-changed", onChanged);
    }
    JE.core.navigation?.onNavigate?.(() => {
      if (mounted && !mounted.isConnected) {
        stopPolling();
        mounted = null;
      }
    });
    const page = { injectStyles, prepare: ahead.start, renderForCustomTab, stopPolling, chip, daysLeft };
    JE.leavingSoonPage = page;
    JE.live?.feature({
      name: "leaving-soon-page",
      answers: true,
      config: ["LeavingSoonCollections", "LeavingSoonMaintainerr*", "Reclaimerr*"],
      apply: ({ user }) => {
        if (user) return;
        revision++;
        if (!mounted?.isConnected) {
          loadTicket++;
          overviewTicket++;
          dropView();
          return;
        }
        overviewTicket++;
        if (view) {
          view.asked = { ...view.asked, older: true };
          const inCards = (cards, selector) => [...cards.values()].flatMap(({ card: card2 }) => [...card2.querySelectorAll(selector)]);
          last.notNow(inCards(view.cards.leaving, ".je-ls-actions button"), inCards(view.cards.requests, ".je-ls-reqactions .je-ls-icon-btn"));
          for (const upToDate of openForms.values()) upToDate();
        }
        void refresh("poll");
      }
    });
    JE.session?.onUserChange?.("leaving-soon-page", () => {
      loadTicket++;
      stopPolling();
      mounted?.replaceChildren();
      mounted = null;
      dropView();
      moved.clear();
      decided.clear();
      requestSource = null;
      overview = null;
      filter = "all";
    });
    return page;
  }

  // client/src/features/media-tags/leaving-soon/leaving-soon-page-entry.ts
  createLeavingSoonPage(export5());
})();
})();
//# sourceMappingURL=leavingsoon-page.js.map
