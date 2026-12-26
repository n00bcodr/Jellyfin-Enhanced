(() => {
"use strict";
(() => {
  // client/src/features/calendar/domain.ts
  function releaseDate(value) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const [y = 0, m = 0, d = 0] = value.split("-").map(Number);
      const result = new Date(y, m - 1, d);
      if (result.getFullYear() !== y || result.getMonth() !== m - 1 || result.getDate() !== d) return /* @__PURE__ */ new Date(NaN);
      return result;
    }
    return new Date(value);
  }

  // client/src/host/context.ts
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/generated-shared/stub/client/src/features/calendar/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/calendar/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "calendarHost");

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // client/src/features/shared/last-shown.ts
  var LINE = 'class="je-not-updated" role="status" style="margin: 0 0 1em; opacity: 0.8;"';
  var notUpdatedHtml = (text, again = "") => text === null ? `<p ${LINE} hidden></p>` : `<p ${LINE}>${escapeHtml(text)} ${again}</p>`;

  // client/src/core/ui/held-key.ts
  var isPressKey = (event) => event.key === "Enter" || event.key === " " || event.keyCode === 195;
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
  function elementOf(markup2) {
    const template = document.createElement("template");
    template.innerHTML = markup2;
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
  function drawAnew(html, parse) {
    const root = () => {
      const element = parse().firstElementChild;
      if (!element) throw new Error("Nothing to draw");
      return element;
    };
    let parsed;
    return { html, live: document.adoptNode(root()), get parsed() {
      return parsed ?? (parsed = root());
    } };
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

  // client/src/features/calendar/calendar-days.ts
  var STEP = 4;
  var ABOVE_PX = 200;
  var NAME_PX = 40;
  var ENTRY_PX = { list: 56, cards: 180 };
  function onScreen(days, columns, cards, top = ABOVE_PX) {
    let count = 0;
    for (; count < days.length && top < window.innerHeight; count += columns)
      top += NAME_PX + Math.max(...days.slice(count, count + columns).map((day2) => day2.entries)) * ENTRY_PX[cards ? "cards" : "list"];
    return count + 1;
  }
  var day = (key, entries, write) => ({ key, entries, write });
  function markup(html) {
    return { html, parse() {
      const template = document.createElement("template");
      template.innerHTML = html;
      return template.content;
    } };
  }
  function drawMarkup({ html, parse }, was) {
    return was?.html === html ? was : was ? drawParsed(html, parse(), was) : drawAnew(html, parse);
  }
  function createDays() {
    let list = null, look = "";
    let days = /* @__PURE__ */ new Map();
    const drawn = /* @__PURE__ */ new Map();
    let stop = () => {
    };
    function draw({ key, write }) {
      const now = drawMarkup(write(), drawn.get(key));
      drawn.set(key, now);
      return now.live;
    }
    function clear() {
      stop();
      stop = () => {
      };
      list = null;
      days = /* @__PURE__ */ new Map();
      drawn.clear();
    }
    return {
      clear,
      /** @param columns How many days stand beside each other, at most. @param as How their entries look: another look starts anew. */
      show(into, next, columns, as) {
        if (into !== list || as !== look) clear();
        const were = [...days.keys()], cards = as === "cards", there = list ? [...into.children].filter((each) => !each.hasAttribute("aria-hidden")) : [];
        const same = next.length === were.length && were.every((key, index) => key === next[index]?.key);
        list = into;
        look = as;
        days = new Map(next.map((day2) => [day2.key, day2]));
        for (const key of drawn.keys()) if (!days.has(key)) drawn.delete(key);
        const make = ({ key }) => draw(days.get(key));
        if (!there.length) {
          stop();
          stop = growList(into, next, make, { step: STEP, first: onScreen(next, columns, cards) });
          return;
        }
        const places = there.map((each) => each.getBoundingClientRect()), now = new Map(next.map(({ key }, index) => [key, index + 1]));
        const upTo = (keys) => Math.max(0, ...keys.map((key) => now.get(key) ?? 0));
        const above = upTo(were.slice(0, places.findIndex(({ bottom }) => bottom > 0) + 1)), first = Math.max(0, above - 1);
        const top = (first ? places[were.indexOf(next[first]?.key ?? "")] : into.getBoundingClientRect())?.top;
        let count = Math.min(next.length, Math.max(
          upTo(were.filter((_, index) => (places[index]?.top ?? Infinity) < window.innerHeight)),
          first + onScreen(next.slice(first), columns, cards, top)
        ));
        const stays = ({ key, write }) => {
          const was = drawn.get(key);
          return was?.live.parentNode === into && was.html === write().html;
        };
        for (let day2 = next[count]; day2 && stays(day2); day2 = next[count]) count++;
        if (same && count === there.length) {
          next.slice(0, count).forEach(draw);
          return;
        }
        stop();
        drawRows(
          into,
          next.slice(0, count).map((day2) => ({ key: day2.key, make: () => draw(day2), touch: () => {
            draw(day2);
          } })),
          new Map([...drawn].map(([key, { live }]) => [key, live]))
        );
        stop = growList(into, next, make, { step: STEP, there: count });
      }
    };
  }

  // client/src/features/calendar/calendar-page-render-views.ts
  (function() {
    "use strict";
    const { JE, ctx, P } = export0();
    const state = P.state;
    const STATUS_COLORS = P.STATUS_COLORS;
    const filterEvents = P.filterEvents;
    const groupEventsByDate = P.groupEventsByDate;
    const getRangeForView = P.getRangeForView;
    const getDaysInMonth = P.getDaysInMonth;
    const getFirstDayOfMonth = P.getFirstDayOfMonth;
    const isTodayDate = P.isTodayDate;
    const formatRangeLabel = P.formatRangeLabel;
    const formatHourLabel = P.formatHourLabel;
    const locale = P.locale;
    const weekdayNames = () => {
      const name = new Intl.DateTimeFormat(locale(), { weekday: "short" });
      return Array.from({ length: 7 }, (_, index) => name.format(new Date(2026, 1, 1 + index)));
    };
    const renderEvent = P.renderEvent;
    const renderAgendaEvent = P.renderAgendaEvent;
    const renderCardItems = P.renderCardItems;
    const compareEventsWithinDay = P.compareEventsWithinDay;
    const collapseEpisodes = P.collapseEpisodes;
    function getDefaultSidebarCollapsed() {
      if (window.matchMedia) {
        return window.matchMedia("(max-width: 768px)").matches;
      }
      return false;
    }
    function applySidebarCollapsedState() {
      const sidebar = document.querySelector(".je-calendar-sidebar");
      const toggle = document.querySelector(".je-calendar-sidebar-toggle");
      if (!sidebar || !toggle) return;
      sidebar.classList.toggle("is-collapsed", !!state.sidebarCollapsed);
      toggle.setAttribute("aria-expanded", state.sidebarCollapsed ? "false" : "true");
    }
    function setSidebarCollapsed(collapsed) {
      state.sidebarCollapsed = !!collapsed;
      applySidebarCollapsedState();
    }
    function toggleSidebarCollapsed() {
      if (typeof state.sidebarCollapsed !== "boolean") {
        state.sidebarCollapsed = getDefaultSidebarCollapsed();
      }
      setSidebarCollapsed(!state.sidebarCollapsed);
    }
    function updateDisplayModeButtons() {
      const buttons = document.querySelectorAll(".je-calendar-mode-btn");
      buttons.forEach((btn) => {
        const mode = btn.dataset.mode;
        btn.classList.toggle("active", mode === state.settings.displayMode);
        btn.setAttribute("aria-pressed", String(mode === state.settings.displayMode));
      });
    }
    const empty = () => ({ html: `<div class="je-calendar-empty">${JE.t("calendar_no_releases")}</div>` });
    function renderMonthView() {
      const anchor = new Date(state.currentDate);
      anchor.setHours(0, 0, 0, 0);
      anchor.setDate(1);
      const daysInMonth = getDaysInMonth(anchor);
      const firstDay = getFirstDayOfMonth(anchor);
      let filteredEvents = filterEvents(state.events);
      const hiddenContent = ctx.peer("hiddenContent");
      if (hiddenContent) filteredEvents = hiddenContent.filterCalendarEvents(filteredEvents);
      const groupedEvents = groupEventsByDate(filteredEvents);
      if (filteredEvents.length === 0) {
        return empty();
      }
      const daysOfWeek = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
      const firstDayOfWeekIndex = daysOfWeek.indexOf(state.settings.firstDayOfWeek);
      const orderedDaysOfWeek = [...daysOfWeek.slice(firstDayOfWeekIndex), ...daysOfWeek.slice(0, firstDayOfWeekIndex)];
      const names = weekdayNames();
      let html = '<div class="je-calendar-month">';
      html += '<div class="je-calendar-weekdays">';
      orderedDaysOfWeek.forEach((day2) => {
        html += `<div class="je-calendar-weekday">${JE.escapeHtml(names[daysOfWeek.indexOf(day2)] ?? "")}</div>`;
      });
      html += "</div>";
      html += '<div class="je-calendar-month-grid"></div></div>';
      const days = [];
      if (firstDay) {
        const place = '<div class="je-calendar-day je-calendar-day-placeholder" style="opacity: 0.3;"></div>';
        days.push(day(`before ${anchor.getFullYear()}-${anchor.getMonth()}`, 0, () => markup(`<div style="display: contents">${place.repeat(firstDay)}</div>`)));
      }
      for (let date = 1; date <= daysInMonth; date++) {
        const year = anchor.getFullYear();
        const month = String(anchor.getMonth() + 1).padStart(2, "0");
        const dayStr = String(date).padStart(2, "0");
        const dateStr = `${year}-${month}-${dayStr}`;
        let dayEvents = groupedEvents[dateStr] || [];
        dayEvents.sort(compareEventsWithinDay);
        dayEvents = collapseEpisodes(dayEvents);
        const dayDate = new Date(year, anchor.getMonth(), date);
        const todayClass = isTodayDate(dayDate) ? " je-calendar-today" : "";
        const weekdayLabel = JE.escapeHtml(names[dayDate.getDay()] ?? "");
        days.push(day(dateStr, dayEvents.length, () => markup(`
        <div class="je-calendar-day${todayClass}">
          <div class="je-calendar-day-header">
            <span class="je-calendar-day-number">${date}</span>
            <span class="je-calendar-month-day-name">${weekdayLabel}</span>
          </div>
          <div class="${state.settings.displayMode === "cards" ? "je-calendar-day-cards" : "je-calendar-events-list"}">
            ${state.settings.displayMode === "cards" ? renderCardItems(dayEvents) : dayEvents.map((event) => renderEvent(event)).join("")}
          </div>
        </div>
      `)));
      }
      return { html, list: ".je-calendar-month-grid", days };
    }
    function renderWeekView() {
      const { start } = getRangeForView(state.currentDate, "week");
      let filteredEvents = filterEvents(state.events);
      const hiddenContent = ctx.peer("hiddenContent");
      if (hiddenContent) filteredEvents = hiddenContent.filterCalendarEvents(filteredEvents);
      const groupedEvents = groupEventsByDate(filteredEvents);
      if (filteredEvents.length === 0) {
        return empty();
      }
      const names = weekdayNames();
      const days = [];
      for (let i = 0; i < 7; i++) {
        const date = new Date(start);
        date.setDate(start.getDate() + i);
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, "0");
        const dayNum = String(date.getDate()).padStart(2, "0");
        const dateKey = `${year}-${month}-${dayNum}`;
        let dayEvents = groupedEvents[dateKey] || [];
        dayEvents.sort(compareEventsWithinDay);
        dayEvents = collapseEpisodes(dayEvents);
        const todayClass = isTodayDate(date) ? " je-calendar-today" : "";
        days.push(day(dateKey, dayEvents.length, () => markup(`
        <div class="je-calendar-day${todayClass}">
          <div class="je-calendar-day-header">
            <span class="je-calendar-day-number">${date.getDate()}</span>
            <span class="je-calendar-day-name">${JE.escapeHtml(names[date.getDay()] ?? "")}</span>
          </div>
          <div class="${state.settings.displayMode === "cards" ? "je-calendar-day-cards" : "je-calendar-events-list"}">
            ${state.settings.displayMode === "cards" ? renderCardItems(dayEvents) : dayEvents.map((event) => renderEvent(event)).join("")}
          </div>
        </div>
      `)));
      }
      return { html: '<div class="je-calendar-grid"></div>', list: ".je-calendar-grid", days };
    }
    function renderAgendaView() {
      let filteredEvents = filterEvents(state.events);
      const hiddenContent = ctx.peer("hiddenContent");
      if (hiddenContent) filteredEvents = hiddenContent.filterCalendarEvents(filteredEvents);
      const groupedEvents = groupEventsByDate(filteredEvents);
      const dates = Object.keys(groupedEvents).sort();
      if (dates.length === 0) {
        return empty();
      }
      const days = dates.map((dateKey) => {
        const [year = "0", month = "1", date = "1"] = dateKey.split("-");
        const dateObj = new Date(parseInt(year), parseInt(month) - 1, parseInt(date));
        const dateLabel = (options) => dateObj.toLocaleDateString(locale(), options);
        let dayEvents = groupedEvents[dateKey] || [];
        dayEvents.sort(compareEventsWithinDay);
        dayEvents = collapseEpisodes(dayEvents);
        return day(dateKey, dayEvents.length, () => markup(`
        <div class="je-calendar-agenda-row">
          <div class="je-calendar-agenda-date">
            <div>${dateLabel({ weekday: "short" })}, ${dateLabel({ month: "short", day: "numeric" })}</div>
          </div>
          <div class="je-calendar-agenda-events">
            ${dayEvents.map((event) => renderAgendaEvent(event)).join("")}
          </div>
        </div>
      `));
      });
      return { html: '<div class="je-calendar-agenda"></div>', list: ".je-calendar-agenda", days };
    }
    function renderDayView() {
      let filteredEvents = filterEvents(state.events);
      const hiddenContent = ctx.peer("hiddenContent");
      if (hiddenContent) filteredEvents = hiddenContent.filterCalendarEvents(filteredEvents);
      const groupedEvents = groupEventsByDate(filteredEvents);
      const current = new Date(state.currentDate);
      const dateKey = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, "0")}-${String(current.getDate()).padStart(2, "0")}`;
      let dayEvents = groupedEvents[dateKey] || [];
      dayEvents.sort(compareEventsWithinDay);
      dayEvents = collapseEpisodes(dayEvents);
      if (dayEvents.length === 0) {
        return empty();
      }
      if (state.settings.displayMode === "cards") {
        return { html: `
        <div class="je-calendar-dayline je-calendar-day-cards">
          ${renderCardItems(dayEvents)}
        </div>
      ` };
      }
      const groups = { allDay: [], hours: /* @__PURE__ */ new Map() };
      dayEvents.forEach((event) => {
        const date = releaseDate(event.releaseDate);
        if (Number.isNaN(date.getTime())) {
          groups.allDay.push(event);
          return;
        }
        const hasTime = !(date.getHours() === 0 && date.getMinutes() === 0);
        if (!hasTime) {
          groups.allDay.push(event);
          return;
        }
        const hour = date.getHours();
        if (!groups.hours.has(hour)) groups.hours.set(hour, []);
        groups.hours.get(hour)?.push(event);
      });
      let html = '<div class="je-calendar-day-hours">';
      for (let hour = 0; hour < 24; hour += 1) {
        const hourEvents = groups.hours.get(hour);
        if (!hourEvents || hourEvents.length === 0) continue;
        const hourClass = state.settings.displayMode === "cards" ? "je-calendar-hour-events je-calendar-day-cards" : "je-calendar-hour-events";
        html += `
        <div class="je-calendar-hour-row">
          <div class="je-calendar-hour-label">${formatHourLabel(hour)}</div>
          <div class="${hourClass}">
            ${state.settings.displayMode === "cards" ? renderCardItems(hourEvents) : hourEvents.map((event) => renderEvent(event)).join("")}
          </div>
        </div>
      `;
      }
      const allDayLabel = JE.t?.("calendar_all_day") || "All day";
      if (groups.allDay.length) {
        const allDayEvents = groups.allDay;
        const allDayClass = state.settings.displayMode === "cards" ? "je-calendar-hour-events je-calendar-day-cards" : "je-calendar-hour-events";
        html += `
        <div class="je-calendar-hour-row">
          <div class="je-calendar-hour-label">${allDayLabel}</div>
          <div class="${allDayClass}">
            ${state.settings.displayMode === "cards" ? renderCardItems(allDayEvents) : allDayEvents.map((event) => renderEvent(event)).join("")}
          </div>
        </div>
      `;
      }
      html += "</div>";
      return { html };
    }
    const retryButton = () => `<button type="button" class="je-calendar-nav-btn je-calendar-nav-today" onclick="window.JellyfinEnhanced.calendarPage.refresh(); event.stopPropagation();">${JE.t("calendar_retry")}</button>`;
    const byRequests = () => state.settings.forceOnlyRequested || state.activeFilters.has("Requests");
    function notUpdated() {
      if (state.isLoading || !state.events.length && state.error || byRequests() && state.requestError) return null;
      return state.notUpdated ?? (byRequests() && state.requestsNotUpdated ? JE.t("requests_requests_load_failed") : null);
    }
    function renderCalendar() {
      if (state.error && !state.events.length || state.requestError && byRequests()) {
        const retry = !state.error && state.requestsNoAccount ? "" : retryButton();
        return { html: `<div class="je-calendar-error" role="alert">${JE.escapeHtml(state.error || state.requestError || "")}${retry}</div>` };
      }
      if (state.viewMode === "week") return renderWeekView();
      if (state.viewMode === "agenda") return renderAgendaView();
      if (state.viewMode === "day") return renderDayView();
      return renderMonthView();
    }
    function renderLegend() {
      const hasActiveFilters = state.activeFilters.size > 0;
      const toggle = (look, pressed, call, color, icon, label) => `<button type="button" class="je-calendar-legend-item ${look}" aria-pressed="${pressed}" onclick="window.JellyfinEnhanced.calendarPage.${call}; event.stopPropagation();">
          <span class="je-msym-rounded" aria-hidden="true" style="${color ? `color: ${color}; ` : ""}font-size: 18px;">${icon}</span>
          <span>${label}</span>
        </button>`;
      const filter = (type, color, icon, label) => {
        const on = state.activeFilters.has(type);
        return toggle(on ? "active" : hasActiveFilters ? "inactive" : "", on, `toggleFilter('${type}')`, color, icon, label);
      };
      const showRequestsFilter = !!JE.pluginConfig?.JellyseerrEnabled && !state.settings.forceOnlyRequested;
      const requestsLegend = showRequestsFilter ? filter("Requests", "#6f63f2", "download", JE.t?.("requests_requests") || "Requests") : "";
      const watchlistLegend = state.settings.highlightFavorites ? filter("Watchlist", "#ffd700; font-variation-settings: 'FILL' 1", "bookmark", JE.t("calendar_watchlist")) : "";
      const watchedLegend = state.settings.highlightWatchedSeries ? filter("Watched", "#64b5f6", "visibility", JE.t("calendar_watched")) : "";
      const hasTwoFilters = state.activeFilters.size >= 2;
      const { showUnmonitored, collapseEpisodes: collapseEpisodes2 } = state.settings;
      const unmonitoredLegend = toggle(
        `je-calendar-unmonitored-toggle ${showUnmonitored ? "active" : hasActiveFilters ? "inactive" : ""}`,
        !!showUnmonitored,
        "toggleShowUnmonitored()",
        "#ff9800",
        showUnmonitored ? "visibility" : "visibility_off",
        JE.t?.("calendar_include_unmonitored") || "Unmonitored"
      );
      const collapseLegend = toggle(
        collapseEpisodes2 ? "active" : "",
        !!collapseEpisodes2,
        "toggleCollapseEpisodes()",
        "",
        collapseEpisodes2 ? "unfold_less" : "unfold_more",
        JE.t("calendar_collapse_episodes")
      );
      const modeButton = (mode, label) => `<button type="button" class="je-calendar-filter-btn ${state.filterMatchMode === mode ? "active" : ""}" aria-pressed="${state.filterMatchMode === mode}" data-filter-mode="${mode}" ${hasTwoFilters ? "" : 'disabled aria-disabled="true"'}>${label}</button>`;
      const filterControls = `
      <div class="je-calendar-filter-controls">
        <div class="je-calendar-filter-toggle ${hasTwoFilters ? "" : "is-disabled"}" role="group" aria-label="${JE.escapeHtml(JE.t("calendar_filter_mode"))}">
          ${modeButton("any", JE.t("calendar_filter_any"))}
          ${modeButton("all", JE.t("calendar_filter_all"))}
        </div>
        <button type="button" class="je-calendar-filter-invert ${state.filterInvert ? "active" : ""} ${hasActiveFilters ? "" : "is-disabled"}" aria-pressed="${!!state.filterInvert}" data-filter-invert="true" ${hasActiveFilters ? "" : 'disabled aria-disabled="true"'}>${JE.t("calendar_filter_not")}</button>
      </div>`;
      return `
      <div class="je-calendar-legend">
        ${filterControls}
        ${filter("CinemaRelease", STATUS_COLORS.CinemaRelease, "local_movies", JE.t("calendar_cinema_release"))}
        ${filter("DigitalRelease", STATUS_COLORS.DigitalRelease, "ondemand_video", JE.t("calendar_digital_release"))}
        ${filter("PhysicalRelease", STATUS_COLORS.PhysicalRelease, "album", JE.t("calendar_physical_release"))}
        ${filter("Episode", STATUS_COLORS.Episode, "tv_guide", JE.t("calendar_episode"))}
        ${JE.pluginConfig?.ShokoConfigured ? filter("Anime", STATUS_COLORS.Anime, "animation", JE.t("calendar_anime")) : ""}
        ${filter("Available", "#4caf50", "check_circle", JE.t?.("jellyseerr_btn_available") || "Available")}
        ${requestsLegend}
        ${watchlistLegend}
        ${watchedLegend}
        ${unmonitoredLegend}
        ${collapseLegend}
      </div>
    `;
    }
    function createPageContainer() {
      let page = document.getElementById("je-calendar-page");
      if (!page) {
        page = document.createElement("div");
        page.id = "je-calendar-page";
        page.className = "page type-interior mainAnimatedPage hide";
        page.setAttribute("data-title", JE.t("calendar_title"));
        page.setAttribute("data-backbutton", "true");
        page.setAttribute("data-url", "#/calendar");
        page.setAttribute("data-type", "custom");
        page.innerHTML = `
        <div data-role="content">
          <div class="content-primary je-calendar-page">
            <div id="je-calendar-container" style="padding-top: 5em; padding-left: 0.5em; padding-right: 0.5em;"></div>
          </div>
        </div>
      `;
        const mainContent = document.querySelector(".mainAnimatedPages");
        if (mainContent) {
          mainContent.appendChild(page);
        } else {
          document.body.appendChild(page);
        }
      }
      return page;
    }
    function loadingBlocks() {
      const label = JE.t("calendar_loading");
      if (state.viewMode === "month" || state.viewMode === "week") {
        return [state.viewMode === "month" ? 35 : 7, { minWidth: "max(150px, 12%)", height: "20em", label }];
      }
      return [8, { minWidth: "100%", height: "6em", label }];
    }
    let titleRow = null;
    function drawTitle(anew) {
      const text = JE.t("calendar_title");
      if (!anew && titleRow?.text === text) return titleRow.row;
      const row = pageHeader({ title: text, icon: "calendar_today" }, refreshButton(JE.t("common_refresh"), () => P.loadAllData()));
      if (!anew) titleRow?.row.replaceWith(row);
      titleRow = { text, row };
      return row;
    }
    let drawn = null;
    const daysShown = createDays();
    JE.session?.onUserChange("calendar-page-days", () => {
      drawn = null;
      daysShown.clear();
    });
    const columns = () => state.viewMode === "agenda" ? 1 : window.innerWidth > 1340 ? 7 : Math.max(1, Math.floor(window.innerWidth / 158));
    const controlKey = (el) => [
      el.getAttribute("onclick") ?? el.classList[0],
      // (The arrow of a group stands in its first episode when it is folded, in its last one when it is not.)
      el.dataset.groupKey ?? el.closest("[data-event-id]")?.dataset.eventId,
      el.dataset.mode,
      el.dataset.filterMode
    ].join("|");
    function focusedControl(container) {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement) || active === container || !container.contains(active)) return null;
      const key = controlKey(active);
      return () => {
        const controls = [...container.querySelectorAll("button, a[href], [tabindex]")];
        const same = controls.find((el) => controlKey(el) === key) ?? controls.find((el) => el.classList.contains("je-calendar-nav-today"));
        same?.focus({ preventScroll: true });
      };
    }
    function renderPage(targetContainer) {
      syncPageModeClasses();
      let container;
      if (targetContainer) {
        state._customTabContainer = targetContainer;
        container = targetContainer;
      } else if (state._customTabContainer && document.contains(state._customTabContainer) && window.location.hash.indexOf("userpluginsettings") === -1) {
        container = state._customTabContainer;
      } else {
        state._customTabContainer = null;
        const page = createPageContainer();
        container = document.getElementById("je-calendar-container");
        if (!page || !container) return;
      }
      if (typeof state.sidebarCollapsed !== "boolean") {
        state.sidebarCollapsed = getDefaultSidebarCollapsed();
      }
      const head = `
      <div class="je-calendar-header">
        <h2 class="je-calendar-title">${formatRangeLabel()}</h2>
        <div class="je-calendar-actions je-calendar-actions-center">
          <div class="je-calendar-nav">
            <div class="je-calendar-nav-group">
              <button class="je-calendar-nav-btn" onclick="window.JellyfinEnhanced.calendarPage.shiftPeriod('prev'); event.stopPropagation();" aria-label="${JE.escapeHtml(JE.t("header_previous_page"))}">‹</button>
              <button class="je-calendar-nav-btn je-calendar-nav-today" onclick="window.JellyfinEnhanced.calendarPage.goToday(); event.stopPropagation();">${JE.t("calendar_today")}</button>
              <button class="je-calendar-nav-btn" onclick="window.JellyfinEnhanced.calendarPage.shiftPeriod('next'); event.stopPropagation();" aria-label="${JE.escapeHtml(JE.t("header_next_page"))}">›</button>
            </div>
          </div>
        </div>
        <div class="je-calendar-actions je-calendar-actions-right">
          <div class="je-calendar-nav">
            <button class="je-calendar-view-btn ${state.viewMode === "day" ? "active" : ""}" aria-pressed="${state.viewMode === "day"}" onclick="window.JellyfinEnhanced.calendarPage.setViewMode('day'); event.stopPropagation();">${JE.t?.("calendar_day") || "Day"}</button>
            <button class="je-calendar-view-btn ${state.viewMode === "week" ? "active" : ""}" aria-pressed="${state.viewMode === "week"}" onclick="window.JellyfinEnhanced.calendarPage.setViewMode('week'); event.stopPropagation();">${JE.t("calendar_week")}</button>
            <button class="je-calendar-view-btn ${state.viewMode === "month" ? "active" : ""}" aria-pressed="${state.viewMode === "month"}" onclick="window.JellyfinEnhanced.calendarPage.setViewMode('month'); event.stopPropagation();">${JE.t("calendar_month")}</button>
            <button class="je-calendar-view-btn ${state.viewMode === "agenda" ? "active" : ""}" aria-pressed="${state.viewMode === "agenda"}" onclick="window.JellyfinEnhanced.calendarPage.setViewMode('agenda'); event.stopPropagation();">${JE.t("calendar_agenda")}</button>
            <div class="je-calendar-mode-toggle ${state.viewMode === "agenda" ? "is-disabled" : ""}" role="group" aria-label="${JE.escapeHtml(JE.t("calendar_display_mode"))}">
              <button type="button" class="je-calendar-mode-btn ${state.settings.displayMode === "list" ? "active" : ""}" title="${JE.escapeHtml(JE.t("calendar_display_list"))}" aria-label="${JE.escapeHtml(JE.t("calendar_display_list"))}" data-mode="list" aria-pressed="${state.settings.displayMode === "list"}" ${state.viewMode === "agenda" ? 'disabled aria-disabled="true"' : ""}>
                <span class="material-icons" aria-hidden="true">view_list</span>
              </button>
              <button type="button" class="je-calendar-mode-btn ${state.settings.displayMode === "backdrop" ? "active" : ""}" title="${JE.escapeHtml(JE.t("calendar_display_backdrop"))}" aria-label="${JE.escapeHtml(JE.t("calendar_display_backdrop"))}" data-mode="backdrop" aria-pressed="${state.settings.displayMode === "backdrop"}" ${state.viewMode === "agenda" ? 'disabled aria-disabled="true"' : ""}>
                <span class="material-icons" aria-hidden="true">image</span>
              </button>
              <button type="button" class="je-calendar-mode-btn ${state.settings.displayMode === "cards" ? "active" : ""}" title="${JE.escapeHtml(JE.t("calendar_display_cards"))}" aria-label="${JE.escapeHtml(JE.t("calendar_display_cards"))}" data-mode="cards" aria-pressed="${state.settings.displayMode === "cards"}" ${state.viewMode === "agenda" ? 'disabled aria-disabled="true"' : ""}>
                <span class="material-icons" aria-hidden="true">view_module</span>
              </button>
            </div>
          </div>
        </div>
      </div>`;
      const view = state.isLoading ? { html: JE.core.ui.skeletonGridHtml(...loadingBlocks()) } : renderCalendar();
      const body = `
        <div class="je-calendar-layout">
          <div class="je-calendar-main">
            ${notUpdatedHtml(notUpdated(), retryButton())}${view.html}
          </div>
          <aside class="je-calendar-sidebar${state.sidebarCollapsed ? " is-collapsed" : ""}">
            <button type="button" class="je-calendar-sidebar-toggle" aria-expanded="${state.sidebarCollapsed ? "false" : "true"}" aria-controls="je-calendar-sidebar-content" aria-label="${JE.escapeHtml(JE.t("discovery_filters"))}">
              <span class="material-icons je-calendar-sidebar-toggle-icon" aria-hidden="true">expand_more</span>
            </button>
            <div class="je-calendar-sidebar-content" id="je-calendar-sidebar-content">
              ${renderLegend().replace('je-calendar-legend"', 'je-calendar-legend je-calendar-legend-vertical"')}
            </div>
          </aside>
        </div>`;
      const was = drawn?.container === container && drawn.parts.every(({ live }) => live.parentNode === container) ? drawn.parts : [];
      const again = focusedControl(container);
      const parts = [markup(head), markup(body)].map((part, index) => drawMarkup(part, was[index]));
      drawn = { container, parts };
      const title = drawTitle(!was.length);
      if (!was.length) container.replaceChildren(title, ...parts.map(({ live }) => live));
      const list = view.list && container.querySelector(view.list);
      if (list && view.days) daysShown.show(list, view.days, columns(), state.viewMode === "agenda" ? "list" : state.settings.displayMode || "list");
      else daysShown.clear();
      if (!container.contains(document.activeElement)) again?.();
      if (parts[1] !== was[1]) applySidebarCollapsedState();
    }
    function syncPageModeClasses() {
      const nodes = document.querySelectorAll(".je-calendar-page, .content-primary.je-calendar-page");
      if (!nodes.length) return;
      nodes.forEach((node) => {
        node.classList.remove("je-view-day", "je-view-week", "je-view-month", "je-view-agenda");
        node.classList.remove("je-display-list", "je-display-backdrop", "je-display-cards");
        if (state.viewMode) {
          node.classList.add(`je-view-${state.viewMode}`);
        }
        if (state.settings.displayMode) {
          node.classList.add(`je-display-${state.settings.displayMode}`);
        }
      });
    }
    P.updateDisplayModeButtons = updateDisplayModeButtons;
    P.toggleSidebarCollapsed = toggleSidebarCollapsed;
    P.renderPage = renderPage;
    P.syncPageModeClasses = syncPageModeClasses;
    P.createPageContainer = createPageContainer;
  })();
})();
})();
//# sourceMappingURL=calendar-page-render-views.js.map
