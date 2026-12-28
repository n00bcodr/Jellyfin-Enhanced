(() => {
"use strict";
(() => {
  // client/src/features/shared/wire.ts
  function currentLease(session, getApi) {
    const epoch = session?.getEpoch(), user = getApi?.()?.getCurrentUserId(), server = getApi?.()?.getUrl("/");
    return () => (epoch === void 0 || session?.isCurrent(epoch) === true) && user === getApi?.()?.getCurrentUserId() && server === getApi?.()?.getUrl("/");
  }
  function record(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function object(value) {
    if (!record(value)) throw Error("Invalid response object");
    return value;
  }
  function string(value) {
    if (typeof value !== "string") throw Error("Invalid response string");
    return value;
  }
  function number(value) {
    if (typeof value !== "number" || !Number.isFinite(value)) throw Error("Invalid response number");
    return value;
  }
  function optionalString(value) {
    return value == null ? void 0 : string(value);
  }
  function optionalNumber(value) {
    return value == null ? void 0 : number(value);
  }
  function optionalBoolean(value) {
    if (value == null) return void 0;
    if (typeof value !== "boolean") throw Error("Invalid response boolean");
    return value;
  }
  function array(value, decode) {
    if (!Array.isArray(value)) throw Error("Invalid response array");
    return value.map(decode);
  }

  // client/src/features/activity/model.ts
  function readItem(value) {
    const v = object(value), tags = v.ImageTags == null ? {} : object(v.ImageTags);
    return {
      Id: string(v.Id),
      Name: string(v.Name),
      SeriesName: optionalString(v.SeriesName),
      SeriesId: optionalString(v.SeriesId),
      SeasonNumber: optionalNumber(v.SeasonNumber),
      EpisodeNumber: optionalNumber(v.EpisodeNumber),
      RunTimeTicks: optionalNumber(v.RunTimeTicks),
      HasThumbImage: optionalBoolean(v.HasThumbImage),
      HasPrimaryImage: optionalBoolean(v.HasPrimaryImage),
      SeriesHasThumbImage: optionalBoolean(v.SeriesHasThumbImage),
      SeriesHasPrimaryImage: optionalBoolean(v.SeriesHasPrimaryImage),
      ImageTags: { Thumb: optionalString(tags.Thumb), Primary: optionalString(tags.Primary) },
      ParentThumbImageTag: optionalString(v.ParentThumbImageTag),
      ParentThumbItemId: optionalString(v.ParentThumbItemId),
      SeriesPrimaryImageTag: optionalString(v.SeriesPrimaryImageTag)
    };
  }
  function readEntry(value) {
    const v = object(value);
    return { ActivityType: string(v.ActivityType), UserId: string(v.UserId), UserName: string(v.UserName), UserHasPrimaryImage: optionalBoolean(v.UserHasPrimaryImage), Timestamp: number(v.Timestamp), Item: readItem(v.Item), Rating: optionalNumber(v.Rating), Content: optionalString(v.Content), Completed: optionalBoolean(v.Completed), Progress: optionalNumber(v.Progress) };
  }
  function readFeed(value) {
    return array(object(value).items, readEntry);
  }
  function readSessionItem(value) {
    const v = object(value);
    return { ...readItem(v), SeasonNumber: optionalNumber(v.ParentIndexNumber), EpisodeNumber: optionalNumber(v.IndexNumber) };
  }
  var label = (value) => typeof value === "string" && value ? value : void 0;
  function readSessions(value) {
    return array(value, object).filter((v) => v.NowPlayingItem != null).map((v) => {
      const ps = v.PlayState == null ? {} : object(v.PlayState);
      const tx = record(v.TranscodingInfo) ? v.TranscodingInfo : null;
      return { UserId: string(v.UserId), UserName: string(v.UserName), UserHasPrimaryImage: optionalBoolean(v.UserHasPrimaryImage), Client: label(v.Client), DeviceName: label(v.DeviceName), NowPlayingItem: readSessionItem(v.NowPlayingItem), PlayState: { IsPaused: optionalBoolean(ps.IsPaused), PositionTicks: optionalNumber(ps.PositionTicks), PlayMethod: label(ps.PlayMethod) }, TranscodingInfo: tx ? { IsVideoDirect: typeof tx.IsVideoDirect === "boolean" ? tx.IsVideoDirect : void 0 } : null };
    });
  }

  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }

  // client/src/features/activity/host.ts
  function activityHost() {
    const host = window, JE = host.JellyfinEnhanced;
    const ctx = JE && featureContext("activity", JE, {
      facades: ["activityPage", "initializeActivityIcons", "stopActivityIconsMonitoring"]
    });
    return { host, ctx, getApi: () => host.ApiClient, Emby: host.Emby };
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
  var notUpdatedHtml = (text, again = "") => text === null ? `<p ${LINE} hidden></p>` : `<p ${LINE}>${escapeHtml(text)} ${again}</p>`;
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
    return { line, say(text) {
      if (sentence.textContent !== (text ?? "")) sentence.textContent = text ?? "";
      line.hidden = text === null;
    } };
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
  function setText(element, text) {
    if (element && element.textContent !== text) element.textContent = text;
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
  var refreshButtonHtml = (label2, attributes = "") => `<button type="button" class="je-page-refresh" title="${escapeHtml(label2)}" aria-label="${escapeHtml(label2)}" ${attributes}><i class="material-icons" aria-hidden="true">refresh</i></button>`;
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
  function refreshButton(label2, read) {
    const button = elementOf(refreshButtonHtml(label2));
    button.addEventListener("click", () => {
      pressRefresh(button, read);
    });
    return button;
  }
  function emptyStateHtml(text) {
    ensurePageChromeCss();
    return `<div class="je-page-state">${escapeHtml(text)}</div>`;
  }
  function errorStateHtml(text, retryLabel, retryAttrs = "") {
    ensurePageChromeCss();
    const button = retryLabel ? `<div><button type="button" ${retryAttrs}>${escapeHtml(retryLabel)}</button></div>` : "";
    return `<div class="je-page-state" role="alert">${escapeHtml(text)}${button}</div>`;
  }

  // client/src/features/shared/grow-list.ts
  var AHEAD = "1200px";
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

  // client/src/features/shared/host.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize first");
    return host.JellyfinEnhanced;
  }

  // client/src/features/shared/date-locale.ts
  var dateLocale = () => bridge().core?.mediaLanguage?.dateLocale?.();
  var months;
  function dayMonthYear(date) {
    const language = dateLocale();
    if (!months || months.language !== language) months = { language, name: new Intl.DateTimeFormat(language, { month: "short", timeZone: "UTC" }) };
    const name = months.name.format(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    return `${String(date.getDate()).padStart(2, "0")}-${name.replace(/\.$/, "")}-${date.getFullYear()}`;
  }

  // client/src/features/activity/activity-feed-sections.ts
  var PAGE_SIZE = 20;
  var FEED_LIMIT = 200;
  var HEADING_PX = 33;
  var ROW_PX = 72;
  var STEP = 6;
  var MORE = "more";
  function pagedSection(body, painter) {
    return { body, items: [], painter, shown: PAGE_SIZE, drawn: /* @__PURE__ */ new Map(), keys: [], stop() {
    } };
  }
  function fromStart(section) {
    section.shown = PAGE_SIZE;
    section.keys = [];
  }
  var startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  function dayLabel(day, t) {
    const days = Math.round((startOfDay(/* @__PURE__ */ new Date()) - day) / 864e5);
    if (days === 0) return t("calendar_today", "Today");
    if (days === 1) return t("calendar_yesterday", "Yesterday");
    return dayMonthYear(new Date(day));
  }
  function paintSection(section, emptyText, t, room = window.innerHeight, below) {
    const { body, items, painter, drawn } = section;
    if (!items.length) {
      section.stop();
      drawn.clear();
      section.keys = [];
      body.innerHTML = emptyStateHtml(emptyText);
      return room - ROW_PX;
    }
    const rows = [], keys = /* @__PURE__ */ new Set();
    const add = (key, row, px = ROW_PX) => {
      while (keys.has(key)) key += "+";
      keys.add(key);
      rows.push({ key, px, ...row });
    };
    let lastDay = NaN;
    for (const item of items.slice(0, section.shown)) {
      const day = startOfDay(new Date(item.Timestamp));
      if (day !== lastDay) {
        lastDay = day;
        const label2 = dayLabel(day, t);
        add(`day ${label2}`, { make: () => dayHeading(label2) }, HEADING_PX);
      }
      add(JSON.stringify(item), { make: () => painter.make(item), touch: (row) => {
        painter.touch(row, item);
      } });
    }
    if (items.length > section.shown) add(MORE, { make: () => moreButton(section, emptyText, t) });
    let count = 0;
    if (section.keys.length) rows.forEach(({ key }, index) => {
      if (drawn.get(key)?.parentNode === body && (key !== MORE || below === void 0)) count = index + 1;
    });
    let left = rows.slice(0, count).reduce((rest, { px }) => rest - px, room);
    if (count && section.keys.length === rows.length && section.keys.every((key, index) => key === rows[index]?.key)) {
      for (const { key, touch } of rows.slice(0, count)) touch?.(drawn.get(key));
      return left;
    }
    section.stop();
    section.keys = [...keys];
    for (const key of [...drawn.keys()]) if (!keys.has(key)) drawn.delete(key);
    left = below ?? left;
    for (let row = rows[count]; row && (left > 0 || count < 2 || drawn.has(row.key)); row = rows[count]) {
      left -= row.px;
      count++;
    }
    for (const [key, row] of drawRows(body, rows.slice(0, count), drawn)) drawn.set(key, row);
    section.stop = growList(body, rows, ({ key, make, touch }) => {
      const kept = drawn.get(key), row = kept ?? make();
      if (kept) touch?.(kept);
      else drawn.set(key, row);
      return row;
    }, { step: STEP, there: count });
    return left;
  }
  function dayHeading(day) {
    const heading = document.createElement("div");
    heading.className = "je-activity-day";
    heading.textContent = day;
    return heading;
  }
  function moreButton(section, emptyText, t) {
    const more = document.createElement("div");
    more.className = "je-activity-more";
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = t("common_show_more", "Show more");
    button.addEventListener("click", () => {
      const last = more.previousSibling, below = Math.max(2 * ROW_PX, window.innerHeight - more.getBoundingClientRect().top);
      section.shown += PAGE_SIZE;
      paintSection(section, emptyText, t, 0, below);
      const next = last?.nextSibling;
      if (next instanceof HTMLElement && next !== more) {
        next.tabIndex = -1;
        next.focus({ preventScroll: true });
      }
    });
    more.appendChild(button);
    return more;
  }
  var unmeasured = [];
  function addExpander(content, body, t) {
    if (unmeasured.push({ content, body, t }) > 1) return;
    const nextFrame = typeof window.requestAnimationFrame === "function" ? (fn) => window.requestAnimationFrame(fn) : (fn) => setTimeout(fn, 0);
    nextFrame(() => {
      const added = unmeasured;
      unmeasured = [];
      for (const review of added.filter(({ content: content2 }) => content2.isConnected && content2.scrollHeight > content2.clientHeight + 1)) expandable(review);
    });
  }
  function expandable({ content, body, t }) {
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "je-activity-toggle";
    toggle.setAttribute("aria-expanded", "false");
    toggle.textContent = t("common_show_more", "Show more");
    toggle.addEventListener("click", () => {
      const open = content.classList.toggle("je-expanded");
      toggle.setAttribute("aria-expanded", String(open));
      toggle.textContent = open ? t("common_show_less", "Show less") : t("common_show_more", "Show more");
    });
    body.appendChild(toggle);
  }
  function streamMeta(session, t) {
    const ps = session.PlayState;
    const transcoding = session.TranscodingInfo?.IsVideoDirect === false || ps.PlayMethod === "Transcode";
    const parts = [
      transcoding ? t("pi_transcoding", "Transcoding") : ps.PlayMethod === "DirectStream" ? t("activity_direct_stream", "Direct Stream") : t("activity_direct_play", "Direct Play"),
      [session.Client, session.DeviceName].filter(Boolean).join(" · ")
    ];
    const dur = session.NowPlayingItem.RunTimeTicks || 0;
    const pos = ps.PositionTicks || 0;
    if (dur > pos) {
      const minutes = Math.max(1, Math.round((dur - pos) / 6e8));
      const left = minutes >= 60 ? `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m` : `${minutes}m`;
      parts.push(t("arr_search_time_remaining", "{time} left").replace("{time}", left));
    }
    return parts.filter(Boolean).join(" · ");
  }

  // client/src/features/activity/activity-page.ts
  (function() {
    "use strict";
    const { ctx: context, getApi, Emby } = activityHost();
    if (!context) return;
    const ctx = context, JE = ctx.core;
    const ApiClient = () => {
      const apiCandidate = getApi();
      if (!apiCandidate) throw Error("Jellyfin API unavailable");
      return apiCandidate;
    };
    if (!JE?.pluginConfig?.ActivityFeedEnabled) {
      return;
    }
    const LOG = "🪼 Jellyfin Enhanced: Activity Feed:";
    const ACTIVE_STREAMS_POLL_MS = 15e3;
    const translate = (key, fallback) => {
      const value = JE.t(key);
      return value && value !== key ? value : fallback;
    };
    const getAccentColor = () => {
      try {
        return JE?.themer?.getThemeVariables?.()?.primaryAccent || "#00a4dc";
      } catch (_) {
        return "#00a4dc";
      }
    };
    const applyThemeVars = () => {
      document.documentElement.style.setProperty("--je-activity-accent", getAccentColor());
    };
    function navigateToItem(itemId) {
      if (!itemId) return;
      try {
        if (typeof Emby !== "undefined" && Emby.Page?.showItem) {
          Emby.Page.showItem(itemId);
          return;
        }
      } catch (_) {
      }
      window.location.hash = `#!/details?id=${itemId}`;
    }
    const injectStyles = () => {
      if (document.getElementById("je-activity-feed-styles")) return;
      const style = document.createElement("style");
      style.id = "je-activity-feed-styles";
      style.textContent = `
:root { --je-ink: var(--jf-palette-text-primaryChannel, 255 255 255); --je-ground: var(--jf-palette-common-backgroundChannel, 0 0 0); }
.je-activity-feed { width: 100%; box-sizing: border-box; padding: 12px 3vw 48px; }
.je-activity-section { margin-bottom: 32px; }
.je-activity-section-header {
  display: flex; align-items: center; gap: 10px;
  font-size: 20px; font-weight: 700; color: rgba(var(--je-ink) / 0.95);
  padding: 0 6px 10px; border-bottom: 2px solid rgba(var(--je-ink) / 0.12);
  margin-bottom: 4px;
}
.je-activity-section-header .material-icons { font-size: 22px; opacity: 0.85; }
.je-activity-row {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 14px 6px;
  border-bottom: 1px solid rgba(var(--je-ink) / 0.08);
}
.je-activity-avatar {
  width: 48px; height: 48px; border-radius: 50%;
  flex-shrink: 0; object-fit: cover;
  background: rgba(var(--je-ink) / 0.08);
}
.je-activity-icon {
  width: 48px; height: 48px; border-radius: 50%;
  flex-shrink: 0; display: flex; align-items: center; justify-content: center;
  background: rgba(var(--je-ink) / 0.08);
  font-size: 24px;
}
.je-activity-icon.je-activity-watched { color: var(--je-activity-accent, #00a4dc); }
.je-activity-icon.je-activity-watching { color: var(--je-activity-accent, #00a4dc); opacity: 0.8; }
.je-activity-icon.je-activity-favorited { color: #e0457b; }
.je-activity-icon.je-activity-reviewed { color: #f2b01e; }
.je-activity-body { flex: 1 1 auto; min-width: 0; }
/* (The padding, taken back by the margin, is room for the ring of the link: what is outside of it is cut off.) */
.je-activity-line { font-size: 17px; line-height: 1.4; padding: 4px; margin: -4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: rgba(var(--je-ink) / 0.92); }
.je-activity-user { font-weight: 700; }
.je-activity-item-name { font-weight: 700; color: inherit; text-decoration: none; cursor: pointer; }
.je-activity-item-name:hover { text-decoration: underline; }
.je-activity-item-name:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
.je-activity-time { font-size: 13px; opacity: 0.65; margin-top: 4px; }
.je-activity-content {
  font-size: 15px; opacity: 0.85; margin-top: 6px; line-height: 1.4;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.je-activity-rating { margin-top: 4px; display: inline-flex; align-items: center; gap: 0.5em; }
.je-activity-rating-star { position: relative; display: inline-block; width: 15px; height: 15px; color: rgba(var(--je-ink) / 0.28); }
.je-activity-rating-star svg { position: absolute; top: 0; left: 0; width: 100%; height: 100%; display: block; }
.je-activity-rating-star-fill { color: #f2b01e; }
.je-activity-progress {
  margin-top: 6px; height: 4px; border-radius: 2px;
  background: rgba(var(--je-ink) / 0.12); overflow: hidden; max-width: 320px;
}
.je-activity-progress-fill { height: 100%; background: var(--je-activity-accent, #00a4dc); forced-color-adjust: none; }
.je-activity-thumb {
  border-radius: 4px; object-fit: cover;
  flex-shrink: 0; background: rgba(var(--je-ink) / 0.08); cursor: pointer;
}
.je-activity-thumb.je-thumb-landscape { width: 120px; height: 68px; }
.je-activity-thumb.je-thumb-portrait { width: 56px; height: 84px; }
.je-activity-content.je-expanded { display: block; -webkit-line-clamp: unset; overflow: visible; }
.je-activity-toggle {
  background: none; border: 0; padding: 2px 0; margin-top: 2px; cursor: pointer;
  color: var(--je-activity-accent, #00a4dc); font: inherit; font-size: 13px;
}
.je-activity-toggle:hover, .je-activity-toggle:focus-visible { text-decoration: underline; }
.je-activity-meta { font-size: 13px; opacity: 0.65; margin-top: 4px; }
.je-activity-filter, .je-activity-type-filter {
  background: color-mix(in srgb, currentColor 8%, transparent); color: inherit;
  border: 1px solid color-mix(in srgb, currentColor 20%, transparent); border-radius: 6px;
  padding: 6px 10px; font: inherit; font-size: 14px; min-width: 0; max-width: 100%;
}
.je-activity-filter[hidden], .je-activity-type-filter[hidden] { display: none; }
.je-activity-filter option, .je-activity-type-filter option { color: #000; }
.je-activity-day {
  font-size: 13px; font-weight: 600; letter-spacing: 0.02em; opacity: 0.65;
  padding: 14px 6px 4px;
}
.je-activity-more { display: flex; justify-content: center; padding: 14px 0 0; }
.je-activity-more button {
  background: none; color: inherit; font: inherit; cursor: pointer; padding: 6px 18px; border-radius: 6px;
  border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
}
.je-activity-more button:hover, .je-activity-more button:focus-visible { background: color-mix(in srgb, currentColor 10%, transparent); }
@media (min-width: 900px) {
  .je-activity-row { padding: 16px 10px; }
}
@media (max-width: 600px) {
  .je-activity-feed { padding: 12px 3.3vw 32px; }
  .je-activity-section { margin-bottom: 22px; }
  .je-activity-section-header { font-size: 17px; padding: 0 2px 8px; }
  .je-activity-row { padding: 10px 2px; gap: 10px; }
  .je-activity-avatar, .je-activity-icon { width: 40px; height: 40px; font-size: 20px; }
  .je-activity-thumb.je-thumb-landscape { width: 92px; height: 52px; }
  .je-activity-thumb.je-thumb-portrait { width: 46px; height: 69px; }
  .je-activity-line { font-size: 15px; white-space: normal; }
  .je-activity-content { font-size: 14px; }
}
`;
      document.head.appendChild(style);
    };
    const VERB_ICON = { Watched: "play_circle", Favorited: "favorite", Reviewed: "rate_review" };
    const VERB_KEY = { Watched: "activity_verb_watched", Favorited: "activity_verb_favorited", Reviewed: "activity_verb_reviewed" };
    const STAR_POLYGON = '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>';
    function starIconHtml(fillFraction) {
      const pct = Math.round(Math.max(0, Math.min(1, fillFraction)) * 100);
      return `<span class="je-activity-rating-star" aria-hidden="true">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${STAR_POLYGON}</svg>
            <svg class="je-activity-rating-star-fill" style="clip-path: inset(0 ${100 - pct}% 0 0);" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${STAR_POLYGON}</svg>
        </span>`;
    }
    function getItemDisplayName(item) {
      if (item.SeriesName && item.SeasonNumber != null && item.EpisodeNumber != null) {
        return `${item.SeriesName} - S${item.SeasonNumber}:E${item.EpisodeNumber} - ${item.Name}`;
      }
      return item.SeriesName || item.Name;
    }
    function relativeTime(ms) {
      const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1e3));
      if (diffSec < 60) return JE.t("activity_time_just_now") || "just now";
      const units = [
        ["y", 31536e3],
        ["mo", 2592e3],
        ["w", 604800],
        ["d", 86400],
        ["h", 3600],
        ["m", 60]
      ];
      for (const [abbr, secs] of units) {
        const n = Math.floor(diffSec / secs);
        if (n >= 1) {
          const tpl = JE.t("activity_time_ago") || "{time} ago";
          return tpl.replace("{time}", `${n}${abbr}`);
        }
      }
      return JE.t("activity_time_just_now") || "just now";
    }
    function buildAvatarElement(userId, hasPrimaryImage) {
      if (!hasPrimaryImage) {
        const icon = document.createElement("div");
        icon.className = "je-activity-icon je-activity-avatar-icon";
        icon.innerHTML = '<i class="material-icons" aria-hidden="true">person</i>';
        return icon;
      }
      const avatar = document.createElement("img");
      avatar.className = "je-activity-avatar";
      avatar.alt = "";
      avatar.decoding = "async";
      avatar.src = ApiClient().getUrl("UserImage", { userId });
      avatar.onerror = () => {
        avatar.replaceWith(buildAvatarElement(userId, false));
      };
      return avatar;
    }
    const userNameOf = (entry) => entry.UserName || translate("reviews_user", "User");
    const personOf = (entry) => entry.UserName ? entry.UserId : "deleted";
    function renderRow(entry) {
      const row = document.createElement("div");
      row.className = "je-activity-row";
      row.appendChild(buildAvatarElement(entry.UserId, entry.UserHasPrimaryImage));
      const body = document.createElement("div");
      body.className = "je-activity-body";
      const line = document.createElement("div");
      line.className = "je-activity-line";
      const verbText = JE.t(VERB_KEY[entry.ActivityType] || "") || entry.ActivityType.toLowerCase();
      line.innerHTML = `<span class="je-activity-user"></span> ${verbText} <a href="#" class="je-activity-item-name"></a>`;
      line.querySelector(".je-activity-user").textContent = userNameOf(entry);
      const nameLink = line.querySelector(".je-activity-item-name");
      nameLink.textContent = getItemDisplayName(entry.Item);
      nameLink.addEventListener("click", (e) => {
        e.preventDefault();
        navigateToItem(entry.Item.Id);
      });
      body.appendChild(line);
      const time = document.createElement("div");
      time.className = "je-activity-time";
      time.textContent = relativeTime(entry.Timestamp);
      body.appendChild(time);
      if (entry.ActivityType === "Reviewed") {
        if (entry.Rating) {
          const rating = document.createElement("div");
          rating.className = "je-activity-rating";
          rating.innerHTML = Array.from(
            { length: 5 },
            (_, index) => starIconHtml(Math.max(0, Math.min(1, (entry.Rating || 0) - index)))
          ).join("");
          body.appendChild(rating);
        }
        if (entry.Content) {
          const content = document.createElement("div");
          content.className = "je-activity-content";
          content.textContent = entry.Content;
          body.appendChild(content);
          addExpander(content, body, translate);
        }
      }
      row.appendChild(body);
      row.appendChild(buildItemVisual(entry.Item, entry.ActivityType));
      return row;
    }
    function renderWatchRow(entry) {
      const row = document.createElement("div");
      row.className = "je-activity-row";
      row.appendChild(buildAvatarElement(entry.UserId, entry.UserHasPrimaryImage));
      const body = document.createElement("div");
      body.className = "je-activity-body";
      const line = document.createElement("div");
      line.className = "je-activity-line";
      const verbKey = entry.Completed ? "activity_verb_completed_watching" : "activity_verb_watched";
      const verbFallback = entry.Completed ? "completed watching" : "watched";
      const verbText = JE.t(verbKey) || verbFallback;
      line.innerHTML = `<span class="je-activity-user"></span> ${verbText} <a href="#" class="je-activity-item-name"></a>`;
      line.querySelector(".je-activity-user").textContent = userNameOf(entry);
      const nameLink = line.querySelector(".je-activity-item-name");
      nameLink.textContent = getItemDisplayName(entry.Item);
      nameLink.addEventListener("click", (e) => {
        e.preventDefault();
        navigateToItem(entry.Item.Id);
      });
      body.appendChild(line);
      const time = document.createElement("div");
      time.className = "je-activity-time";
      time.textContent = relativeTime(entry.Timestamp);
      body.appendChild(time);
      if (!entry.Completed) {
        const pct = Math.round(Math.min(1, entry.Progress || 0) * 100);
        const bar = document.createElement("div");
        bar.className = "je-activity-progress";
        const fill = document.createElement("div");
        fill.className = "je-activity-progress-fill";
        fill.style.width = `${pct}%`;
        bar.appendChild(fill);
        body.appendChild(bar);
      }
      row.appendChild(body);
      row.appendChild(buildItemVisual(entry.Item, entry.Completed ? "Watched" : "Watching"));
      return row;
    }
    function buildItemVisual(item, activityType) {
      let posterId, imageType;
      if (item.HasThumbImage) {
        posterId = item.Id;
        imageType = "Thumb";
      } else if (item.SeriesHasThumbImage) {
        posterId = item.SeriesId;
        imageType = "Thumb";
      } else if (item.SeriesHasPrimaryImage) {
        posterId = item.SeriesId;
        imageType = "Primary";
      } else if (item.HasPrimaryImage) {
        posterId = item.Id;
        imageType = "Primary";
      }
      if (posterId) {
        const thumb = document.createElement("img");
        thumb.className = `je-activity-thumb ${imageType === "Thumb" ? "je-thumb-landscape" : "je-thumb-portrait"}`;
        thumb.src = ApiClient().getImageUrl(posterId, { type: imageType || "Primary", width: imageType === "Thumb" ? 120 : 56, quality: 80 });
        thumb.alt = "";
        thumb.decoding = "async";
        thumb.addEventListener("click", () => {
          navigateToItem(item.Id);
        });
        return thumb;
      }
      const icon = document.createElement("div");
      icon.className = `je-activity-icon je-activity-${activityType.toLowerCase()}`;
      icon.style.cursor = "pointer";
      icon.innerHTML = `<i class="material-icons" aria-hidden="true">${VERB_ICON[activityType] || "play_circle"}</i>`;
      icon.addEventListener("click", () => {
        navigateToItem(item.Id);
      });
      return icon;
    }
    const touchTime = (row, entry) => {
      setText(row.querySelector(".je-activity-time"), relativeTime(entry.Timestamp));
    };
    const reviewPainter = { make: renderRow, touch: touchTime };
    const watchPainter = { make: renderWatchRow, touch: touchTime };
    function touchSessionRow(row, session) {
      setText(row.querySelector(".je-activity-meta"), streamMeta(session, translate));
      const fill = row.querySelector(".je-activity-progress-fill");
      const width = streamProgress(session);
      if (fill && fill.style.width !== width) fill.style.width = width;
    }
    const streamProgress = (session) => (
      // As the browser writes it back ("25%", not "25.0%"), so a paused stream's bar compares equal.
      `${Number(Math.min(100, (session.PlayState.PositionTicks || 0) / (session.NowPlayingItem.RunTimeTicks || 1) * 100).toFixed(1))}%`
    );
    const streamKey = (session) => JSON.stringify({ ...session, PlayState: { ...session.PlayState, PositionTicks: null } });
    function renderSessionRow(session) {
      const item = session.NowPlayingItem;
      const ps = session.PlayState || {};
      const row = document.createElement("div");
      row.className = "je-activity-row";
      row.appendChild(buildAvatarElement(session.UserId, session.UserHasPrimaryImage));
      const body = document.createElement("div");
      body.className = "je-activity-body";
      const line = document.createElement("div");
      line.className = "je-activity-line";
      const stateText = ps.IsPaused ? JE.t("activity_verb_active_paused") || "paused watching" : JE.t("activity_verb_active_watching") || "is watching";
      line.innerHTML = `<span class="je-activity-user"></span> ${stateText} <a href="#" class="je-activity-item-name"></a>`;
      line.querySelector(".je-activity-user").textContent = session.UserName;
      const nameLink = line.querySelector(".je-activity-item-name");
      nameLink.textContent = getItemDisplayName(item);
      nameLink.addEventListener("click", (e) => {
        e.preventDefault();
        navigateToItem(item.Id);
      });
      body.appendChild(line);
      const meta = document.createElement("div");
      meta.className = "je-activity-meta";
      body.appendChild(meta);
      if (item.RunTimeTicks) {
        const bar = document.createElement("div");
        bar.className = "je-activity-progress";
        const fill = document.createElement("div");
        fill.className = "je-activity-progress-fill";
        bar.appendChild(fill);
        body.appendChild(bar);
      }
      row.appendChild(body);
      touchSessionRow(row, session);
      let posterId, posterTag, posterType;
      if (item.ImageTags?.Thumb) {
        posterId = item.Id;
        posterTag = item.ImageTags.Thumb;
        posterType = "Thumb";
      } else if (item.ParentThumbImageTag && item.ParentThumbItemId) {
        posterId = item.ParentThumbItemId;
        posterTag = item.ParentThumbImageTag;
        posterType = "Thumb";
      } else if (item.SeriesPrimaryImageTag && item.SeriesId) {
        posterId = item.SeriesId;
        posterTag = item.SeriesPrimaryImageTag;
        posterType = "Primary";
      } else if (item.ImageTags?.Primary) {
        posterId = item.Id;
        posterTag = item.ImageTags.Primary;
        posterType = "Primary";
      }
      if (posterTag && posterId) {
        const thumb = document.createElement("img");
        thumb.className = `je-activity-thumb ${posterType === "Thumb" ? "je-thumb-landscape" : "je-thumb-portrait"}`;
        thumb.src = ApiClient().getImageUrl(posterId, { type: posterType || "Primary", tag: posterTag, width: posterType === "Thumb" ? 120 : 56, quality: 80 });
        thumb.alt = "";
        thumb.decoding = "async";
        thumb.addEventListener("click", () => {
          navigateToItem(item.Id);
        });
        row.appendChild(thumb);
      } else {
        const icon = document.createElement("div");
        icon.className = "je-activity-icon je-activity-watched";
        icon.style.cursor = "pointer";
        icon.innerHTML = `<i class="material-icons" aria-hidden="true">${ps.IsPaused ? "pause_circle" : "play_circle"}</i>`;
        icon.addEventListener("click", () => {
          navigateToItem(item.Id);
        });
        row.appendChild(icon);
      }
      return row;
    }
    function renderSection(parent, title, icon) {
      const section = document.createElement("div");
      section.className = "je-activity-section";
      const header = document.createElement("div");
      header.className = "je-activity-section-header";
      header.innerHTML = `<i class="material-icons" aria-hidden="true">${icon}</i><span></span>`;
      header.querySelector("span").textContent = title;
      section.appendChild(header);
      const body = document.createElement("div");
      body.className = "je-activity-section-body";
      body.innerHTML = JE.core.ui.skeletonGridHtml(2, { minWidth: "100%", height: "3.5em" });
      section.appendChild(body);
      parent.appendChild(section);
      return { section, body };
    }
    const readFeedNow = () => JE.core.api.plugin(`/activity?limit=${FEED_LIMIT}`, { skipCache: true });
    const readStreamsNow = () => JE.core.api.plugin("/active-streams/sessions", { skipCache: true });
    const lease = () => currentLease(JE.session, getApi);
    const feedAhead = headStart(lease, readFeedNow);
    const streamsAhead = headStart(lease, readStreamsNow);
    const showsStreams = () => !!(JE.pluginConfig?.ActiveStreamsEnabled && JE.pluginConfig.ActivityFeedShowActiveStreams);
    const showsReviews = () => !!(JE.pluginConfig?.ActivityFeedShowReviewed && JE.pluginConfig.ShowUserReviews);
    const showsFeed = () => !!(JE.pluginConfig?.ActivityFeedShowWatched || JE.pluginConfig?.ActivityFeedShowFavorited || showsReviews());
    function prepare() {
      if (showsFeed()) feedAhead.start();
      if (showsStreams()) streamsAhead.start();
    }
    let activeStreamsPollTimer = null;
    let pollGeneration = 0;
    let streamsRequest = 0;
    let mounted;
    let removeRouteListener;
    ctx.own.activityPage?.stopPolling();
    JE.session?.onUserChange("activity-page", unmount);
    function stopActiveStreamsPolling() {
      pollGeneration++;
      removeRouteListener?.();
      removeRouteListener = void 0;
      if (activeStreamsPollTimer) {
        clearInterval(activeStreamsPollTimer);
        activeStreamsPollTimer = null;
      }
    }
    function unmount() {
      stopActiveStreamsPolling();
      mounted?.container.replaceChildren();
      mounted = void 0;
    }
    function activityRoute(hash) {
      const normalized = hash.replace(/^#!/, "#");
      const question = normalized.indexOf("?");
      if (question < 0) return normalized;
      const path = normalized.slice(0, question);
      if (path !== "#/home" && path !== "#/home.html") return normalized;
      const params = new URLSearchParams(normalized.slice(question + 1));
      const tab = params.get("tab");
      if (tab === null || !/^\d+$/.test(tab) || !Number.isSafeInteger(Number(tab))) return normalized;
      params.set("tab", String(Number(tab)));
      if (params.get("jeTab") === "activity") params.delete("jeTab");
      params.sort();
      return path + "?" + params.toString();
    }
    async function renderForCustomTab(host, again) {
      applyThemeVars();
      let page = again && mounted?.container.parentElement === host ? mounted : void 0;
      if (page) {
        stopActiveStreamsPolling();
        page.enter();
      } else page = mounted = mount(host, again);
      const visit = pollGeneration;
      await page.load();
      const refreshStreams = visit === pollGeneration && page.current() ? page.streams() : void 0;
      if (refreshStreams) activeStreamsPollTimer = setInterval(() => {
        if (document.visibilityState !== "hidden") refreshStreams();
      }, ACTIVE_STREAMS_POLL_MS);
    }
    function mount(host, again) {
      const chosen = mounted?.chosen();
      unmount();
      let generation = pollGeneration;
      const identity = currentLease(JE.session, getApi);
      host.textContent = "";
      const container = document.createElement("div");
      container.className = "je-activity-feed";
      host.appendChild(container);
      if (again === void 0) {
        const route = activityRoute(window.location.hash);
        const onRoute = () => {
          if (activityRoute(window.location.hash) !== route && generation === pollGeneration) unmount();
        };
        window.addEventListener("hashchange", onRoute);
        removeRouteListener = () => window.removeEventListener("hashchange", onRoute);
      }
      const current = () => generation === pollGeneration && container.isConnected && identity();
      const config = JE.pluginConfig || {};
      const refresh = refreshButton(translate("common_refresh", "Refresh"), () => loadAll());
      const notUpdated = notUpdatedLine();
      container.appendChild(notUpdated.line);
      const away = /* @__PURE__ */ new Set();
      const saidAt = {};
      function sayAway() {
        notUpdated.say(away.size ? translate("activity_error", "Failed to load recent activity.") : null);
      }
      function answered(part) {
        saidAt[part] = Date.now();
        if (away.delete(part)) sayAway();
      }
      function stays(part, error) {
        const stay = outlasts(JE.live?.kept, error, saidAt[part] ?? 0);
        if (stay) away.add(part);
        else {
          away.delete(part);
          saidAt[part] = 0;
        }
        sayAway();
        return stay;
      }
      const userSelect = document.createElement("select");
      userSelect.className = "je-activity-filter";
      userSelect.hidden = true;
      userSelect.setAttribute("aria-label", translate("activity_all_users", "All users"));
      const filters = document.createElement("select");
      filters.className = "je-activity-type-filter";
      filters.setAttribute("aria-label", translate("activity_filter", "Activity type"));
      const shows = { "": true, Watched: config.ActivityFeedShowWatched, Reviewed: showsReviews(), Favorited: config.ActivityFeedShowFavorited };
      for (const [value = "", label2 = ""] of [["", translate("activity_filter_all", "All activity")], ["Watched", translate("activity_section_watch_history", "Watch history")], ["Reviewed", translate("panel_settings_spoiler_guard_override_reviews", "Reviews")], ["Favorited", translate("activity_filter_favorites", "Favorites")]]) {
        if (!shows[value]) continue;
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label2;
        filters.append(option);
      }
      filters.hidden = filters.options.length < 3;
      container.prepend(pageHeader({ title: translate("activity_title", "Activity"), icon: "history" }, userSelect, filters, refresh));
      let userFilter = chosen?.user ?? "";
      let typeFilter = chosen?.type ?? "";
      if (shows[typeFilter]) filters.value = typeFilter;
      let feed = [];
      let feedRequest = 0;
      let feedError = false;
      let activeSection = null;
      if (showsStreams()) {
        activeSection = renderSection(
          container,
          JE.t("activity_section_active_streams") || "Active Streams",
          "cast"
        );
      }
      let watch = null;
      if (config.ActivityFeedShowWatched) {
        watch = renderSection(container, JE.t("activity_section_watch_history") || "Watch History", "history");
      }
      let reviews = null;
      if (config.ActivityFeedShowFavorited || showsReviews()) {
        reviews = renderSection(
          container,
          JE.t("panel_settings_spoiler_guard_override_reviews") || "Reviews",
          "rate_review"
        );
      }
      const emptyText = translate("activity_empty", "No recent activity yet.");
      const watchRows = watch ? pagedSection(watch.body, watchPainter) : null;
      const reviewRows = reviews ? pagedSection(reviews.body, reviewPainter) : null;
      let listedUsers = "";
      function syncUserFilter() {
        const users = /* @__PURE__ */ new Map();
        for (const entry of feed) if (!users.has(personOf(entry))) users.set(personOf(entry), userNameOf(entry));
        const listed = JSON.stringify([...users].sort());
        if (listed === listedUsers) return;
        listedUsers = listed;
        userSelect.textContent = "";
        userSelect.appendChild(new Option(translate("activity_all_users", "All users"), ""));
        [...users].sort((a, b) => a[1].localeCompare(b[1])).forEach(([id, name]) => userSelect.appendChild(new Option(name, id)));
        userSelect.value = users.has(userFilter) ? userFilter : "";
        userSelect.hidden = users.size < 2;
      }
      function paintFeed() {
        const selected = filters.value, person = userSelect.value;
        const mine = feed.filter((i) => !person || personOf(i) === person);
        let room = window.innerHeight;
        if (watch && watchRows) {
          watch.section.hidden = !!selected && selected !== "Watched";
          watchRows.items = mine.filter((i) => i.ActivityType === "Watched");
          const left = paintSection(watchRows, emptyText, translate, room);
          if (!watch.section.hidden) room = left;
        }
        if (reviews && reviewRows) {
          reviews.section.hidden = selected === "Watched";
          reviewRows.items = mine.filter((i) => (i.ActivityType === "Reviewed" || i.ActivityType === "Favorited") && (!selected || i.ActivityType === selected)).sort((a, b) => b.Timestamp - a.Timestamp);
          paintSection(reviewRows, emptyText, translate, room);
        }
      }
      function repaintFromStart() {
        if (!current() || feedError) return;
        if (watchRows) fromStart(watchRows);
        if (reviewRows) fromStart(reviewRows);
        paintFeed();
      }
      userSelect.addEventListener("change", () => {
        userFilter = userSelect.value;
        repaintFromStart();
      });
      filters.onchange = () => {
        typeFilter = filters.value;
        repaintFromStart();
      };
      let streamRows = /* @__PURE__ */ new Map();
      const notice = (html) => ({ key: html, make: () => {
        const row = document.createElement("div");
        row.innerHTML = html;
        return row;
      } });
      async function refreshActiveStreams(section, body, read = readStreamsNow) {
        const request = ++streamsRequest;
        const obsolete = () => !current() || request !== streamsRequest;
        try {
          const active = readSessions(await read()).filter((s) => s.NowPlayingItem);
          if (obsolete()) return;
          answered("streams");
          if (!section.isConnected) notUpdated.line.after(section);
          streamRows = drawRows(body, active.length ? active.map((stream) => ({
            key: streamKey(stream),
            make: () => renderSessionRow(stream),
            touch: (row) => {
              touchSessionRow(row, stream);
            }
          })) : [notice(emptyStateHtml(JE.t("active_streams_none") || "No Active Streams"))], streamRows);
        } catch (e) {
          if (obsolete() || stays("streams", e)) return;
          if (!record(e) || e.status !== 403 && e.status !== 404 && e.status !== 401) {
            streamRows = drawRows(body, [notice(errorStateHtml(translate("activity_error", "Failed to load recent activity.")))], streamRows);
            return;
          }
          if (activeStreamsPollTimer) {
            clearInterval(activeStreamsPollTimer);
            activeStreamsPollTimer = null;
          }
          section.remove();
        }
      }
      async function loadAll(opening = false) {
        if (!current()) return false;
        const request = ++feedRequest;
        let succeeded = true;
        const tasks = [];
        if (activeSection && (opening || activeSection.section.isConnected)) {
          tasks.push(refreshActiveStreams(activeSection.section, activeSection.body, opening ? streamsAhead.take : readStreamsNow));
        }
        if (watch || reviews) {
          tasks.push((async () => {
            try {
              const data = await (opening ? feedAhead.take() : readFeedNow());
              const items = readFeed(data);
              if (!current() || request !== feedRequest) return;
              answered("feed");
              feedError = false;
              feed = items;
              syncUserFilter();
              paintFeed();
            } catch (e) {
              if (!current() || request !== feedRequest) return;
              succeeded = false;
              console.warn(`${LOG} Failed to load activity feed`, e);
              if (stays("feed", e)) return;
              feedError = true;
              if (feed.length) {
                feed = [];
                syncUserFilter();
              }
              const errorHtml = errorStateHtml(translate("activity_error", "Failed to load recent activity."), translate("discovery_retry", "Try again"));
              for (const section of [watch, reviews]) {
                if (!section) continue;
                section.body.innerHTML = errorHtml;
                section.body.querySelector("button")?.addEventListener("click", () => refresh.click());
              }
            }
          })());
        }
        await Promise.all(tasks);
        return succeeded && current() && request === feedRequest;
      }
      return { container, current, chosen: () => ({ user: userFilter, type: typeFilter }), load: () => loadAll(true), enter() {
        generation = pollGeneration;
      }, streams() {
        const shown = activeSection;
        if (!shown?.section.isConnected) return void 0;
        return () => {
          if (current()) void refreshActiveStreams(shown.section, shown.body);
          else stopActiveStreamsPolling();
        };
      } };
    }
    ctx.own.activityPage = {
      injectStyles,
      prepare,
      renderForCustomTab,
      pause: stopActiveStreamsPolling,
      stopPolling: unmount
    };
  })();
})();
})();
//# sourceMappingURL=activity-page.js.map
