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

  // client/generated-shared/stub/client/src/features/bookmarks/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/bookmarks/host");
  var export1 = /* @__PURE__ */ sharedExport(shared, "bookmarksHost");
  var export3 = /* @__PURE__ */ sharedExport(shared, "inTime");
  var export4 = /* @__PURE__ */ sharedExport(shared, "lease");
  var export7 = /* @__PURE__ */ sharedExport(shared, "readItem");
  var export8 = /* @__PURE__ */ sharedExport(shared, "readItems");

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
    const parsed2 = content.firstElementChild;
    if (!parsed2) throw new Error("Nothing to draw");
    return { html, parsed: parsed2, live: was ? patch(was.live, was.parsed, parsed2) : adopt(parsed2) };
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

  // client/src/features/shared/modal-focus.ts
  var CONTROLS = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]';
  var OPEN = "[data-je-window]";
  function controlsOf(root) {
    const laidOut = document.body.getClientRects().length > 0;
    return [...root.querySelectorAll(CONTROLS)].filter((control) => control.tabIndex >= 0 && (!laidOut || control.getClientRects().length > 0));
  }
  function focusWindow(JE, dialog) {
    const active = document.activeElement, first = JE.core?.ui?.isTvLayout?.() ? controlsOf(dialog)[0] : void 0;
    if (active !== dialog && dialog.contains(active) || active === dialog && !first) return;
    pressOnce();
    (first ?? dialog).focus({ preventScroll: true });
  }
  function holdFocus(JE, dialog, close, opener) {
    const before = document.activeElement, ui = JE.core?.ui, address = window.location.href;
    const heading = dialog.querySelector("h1, h2, h3");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("data-je-window", "");
    dialog.setAttribute("data-je-own-keys", "");
    if (heading && !dialog.hasAttribute("aria-label")) {
      heading.id || (heading.id = `je-window-title-${Math.random().toString(36).slice(2)}`);
      dialog.setAttribute("aria-labelledby", heading.id);
    }
    dialog.classList.add("focuscontainer");
    dialog.tabIndex = -1;
    dialog.style.outline = "none";
    const onKey2 = (event) => {
      if ([...document.querySelectorAll(OPEN)].pop() !== dialog) return;
      if (isTvBackKey(event)) {
        if (document.activeElement?.matches('[role="combobox"][aria-expanded="true"]')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
        ui?.swallowTvBack?.();
        return;
      }
      if (event.key !== "Tab") return;
      const controls = controlsOf(dialog), first = controls[0] ?? dialog, last = controls[controls.length - 1] ?? dialog;
      const active = document.activeElement, outside = !dialog.contains(active);
      const target = event.shiftKey ? active === first || active === dialog || outside ? last : null : active === last || outside ? first : null;
      if (!target) return;
      event.preventDefault();
      target.focus();
    };
    const onLeave = () => {
      if (window.location.href !== address) close();
    };
    document.addEventListener("keydown", onKey2, true);
    window.addEventListener("popstate", onLeave);
    const leaveStep = ui?.windowStep?.(dialog, close);
    focusWindow(JE, dialog);
    return (goesOn) => {
      document.removeEventListener("keydown", onKey2, true);
      window.removeEventListener("popstate", onLeave);
      leaveStep?.(goesOn);
      dialog.removeAttribute("data-je-window");
      const active = document.activeElement;
      if (active && active !== document.body && !dialog.contains(active)) return;
      const back = before instanceof HTMLElement && before !== document.body && before.isConnected ? before : opener?.();
      if (!back) return;
      pressOnce();
      back.focus({ preventScroll: true });
    };
  }

  // client/src/features/shared/question.css
  var question_default = ".je-question {\n  position: fixed;\n  inset: 0;\n  z-index: 1000001; /* over Jellyfin's own windows (999999): a menu can still be open or closing */\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  background: rgba(0, 0, 0, .75);\n}\n.je-question-box {\n  box-sizing: border-box;\n  width: 90%;\n  max-width: 480px;\n  max-height: 85vh;\n  overflow-y: auto;\n  padding: 24px;\n  border-radius: 12px;\n  background: #181818;\n  color: #fff;\n  box-shadow: 0 8px 32px rgba(0, 0, 0, .8);\n}\n.je-question-title { margin: 0 0 12px; font-size: 20px; font-weight: 600; }\n.je-question-text { margin: 0; color: #ccc; line-height: 1.5; }\n.je-question-answers { display: flex; flex-wrap: wrap; gap: 12px; justify-content: flex-end; margin-top: 24px; }\n.je-question-answers button {\n  padding: 10px 20px;\n  border: 1px solid rgba(255, 255, 255, .2);\n  border-radius: 6px;\n  background: rgba(255, 255, 255, .08);\n  color: #fff;\n  font: inherit;\n  cursor: pointer;\n}\n.je-question-answers button:hover { background: rgba(255, 255, 255, .15); }\n.je-question-answers button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }\n.je-question-answers .je-question-yes { background: #b3261e; border-color: #b3261e; }\n.je-question-answers .je-question-yes:hover { background: #c9372e; }\n";

  // client/src/features/shared/question.ts
  var holdHere = (JE) => (element, closed) => {
    const close = () => {
      if (!element.isConnected) return;
      element.remove();
      release();
      closed();
    };
    const release = holdFocus(JE, element, close);
    element.querySelector("button")?.focus();
    return close;
  };
  function ask(JE, { text, accept }, hold = holdHere(JE)) {
    return new Promise((resolve) => {
      const element = document.createElement("div"), box = document.createElement("div");
      element.className = "je-question";
      box.className = "je-question-box";
      const make = (tag, className, words) => Object.assign(document.createElement(tag), { className, textContent: words });
      const answers = make("div", "je-question-answers", "");
      const no = make("button", "je-question-no", JE.t("remove_confirm_cancel")), yes = make("button", "je-question-yes", accept);
      no.type = yes.type = "button";
      answers.append(no, yes);
      box.append(make("h2", "je-question-title", accept), make("p", "je-question-text", text), answers);
      element.append(make("style", "", question_default), box);
      document.body.appendChild(element);
      let answer = false;
      const close = hold(element, () => {
        resolve(answer);
      });
      no.addEventListener("click", close);
      const isAnswer = (event) => event.detail < 2;
      yes.addEventListener("click", (event) => {
        if (isAnswer(event)) {
          answer = true;
          close();
        }
      });
      element.addEventListener("click", (event) => {
        if (event.target === element && isAnswer(event)) close();
      });
    });
  }

  // client/src/features/bookmarks/domain.ts
  function formatTimestamp(seconds) {
    const value = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    const h = Math.floor(value / 3600), m = Math.floor(value % 3600 / 60), s = Math.floor(value % 60);
    return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
  }
  function normalizeMediaType(mediaType) {
    const type = (mediaType || "").toLowerCase();
    if (type === "series" || type === "episode" || type === "tvshow" || type === "tv") return "tv";
    if (type === "movie" || type === "film") return "movie";
    return "other";
  }

  // client/src/features/bookmarks/duplicates.ts
  function findDuplicateBookmarks(bookmarks) {
    const records = Object.entries(bookmarks).flatMap(([id, bm]) => {
      const episode = bm.episodeNumber != null ? `:s${bm.seasonNumber ?? "x"}e${bm.episodeNumber}` : "";
      const kind = bm.mediaType ? normalizeMediaType(bm.mediaType) : "";
      return [bm.tmdbId ? `tmdb:${bm.tmdbId}` : "", bm.tvdbId ? `tvdb:${bm.tvdbId}` : ""].filter(Boolean).map((provider) => ({ number: provider + episode, kind, episode, bookmark: { ...bm, id } }));
    });
    const kinds = /* @__PURE__ */ new Map();
    for (const { number, kind } of records) if (kind) kinds.set(number, (kinds.get(number) ?? /* @__PURE__ */ new Set()).add(kind));
    const byTitle = /* @__PURE__ */ new Map();
    for (const { number, kind, episode, bookmark } of records) {
      const known = [...kinds.get(number) ?? []];
      const key = `${kind || (known.length === 1 ? known[0] : "")}:${number}`;
      const title = byTitle.get(key) ?? { episode, items: /* @__PURE__ */ new Map() };
      byTitle.set(key, title);
      title.items.set(bookmark.itemId, [...title.items.get(bookmark.itemId) ?? [], bookmark]);
    }
    const groups = /* @__PURE__ */ new Map();
    for (const { episode, items } of byTitle.values()) {
      if (items.size < 2) continue;
      const key = JSON.stringify([episode, [...items.keys()].sort()]);
      const group = groups.get(key) ?? /* @__PURE__ */ new Map();
      groups.set(key, group);
      for (const [itemId, list] of items) group.set(itemId, new Map([...group.get(itemId) ?? [], ...list.map((bm) => [bm.id, bm])]));
    }
    return [...groups.values()].map((group) => {
      const itemGroups = Object.assign(/* @__PURE__ */ Object.create(null), Object.fromEntries([...group].map(([itemId, list]) => [itemId, [...list.values()]])));
      const all = Object.values(itemGroups).flat();
      return { itemGroups, totalBookmarks: all.length, name: all[0]?.name || "" };
    });
  }
  var episodeNumber = ({ seasonNumber, episodeNumber: episodeNumber2 }) => seasonNumber == null && episodeNumber2 == null ? "" : `S${seasonNumber ?? "?"}:E${episodeNumber2 ?? "?"}`;
  var bookmarkName = (bookmark, now, gone) => gone || normalizeMediaType(bookmark.mediaType) === "movie" ? bookmark.name || now || "" : now || episodeNumber(bookmark);
  function groupName({ itemGroups, name }, names, states) {
    const itemIds = Object.keys(itemGroups), bookmark = Object.values(itemGroups)[0]?.[0];
    return bookmark ? bookmarkName(bookmark, itemIds.map((id) => names.get(id)).find(Boolean), itemIds.every((id) => states.get(id) === "missing")) : name;
  }
  function orderVersions(itemIds, states) {
    const primaryItemId = itemIds.find((id) => states.get(id) === "present") ?? null;
    return { primaryItemId, itemIds: primaryItemId === null ? itemIds : [primaryItemId, ...itemIds.filter((id) => id !== primaryItemId)] };
  }
  var itemState = (itemId, primaryItemId, states) => itemId === primaryItemId ? "primary" : states.get(itemId) ?? "unknown";
  function recordsToMerge(itemGroups, primaryItemId) {
    const mark = (bm) => JSON.stringify([bm.timestamp, bm.label || ""]);
    const seen = new Set((itemGroups[primaryItemId] ?? []).map(mark));
    return Object.entries(itemGroups).flatMap(([itemId, list]) => itemId === primaryItemId ? [] : list).filter((bm) => !seen.has(mark(bm)) && !!seen.add(mark(bm)));
  }

  // client/src/features/bookmarks/dom.ts
  function required(root, selector) {
    const element = root.querySelector(selector);
    if (!element) throw new Error("Missing bookmark control: " + selector);
    return element;
  }
  function parsed(html) {
    const template = document.createElement("template");
    template.innerHTML = html;
    return template.content;
  }

  // client/src/features/shared/item-domain.ts
  function isMissingItem(error) {
    if (typeof error !== "object" || error === null) return false;
    return "status" in error && error.status === 404 || "statusCode" in error && error.statusCode === 404 || "message" in error && typeof error.message === "string" && /^404(?:\b|$)/.test(error.message);
  }

  // client/src/features/bookmarks/item-answers.ts
  var BATCH = 50;
  var REQUESTS_AT_ONCE = 4;
  var plainId = (id) => id.replace(/-/g, "").toLowerCase();
  var FAILED = { item: null, orphaned: false, loadFailed: true };
  async function forEach(things, work) {
    let next = 0;
    const worker = async () => {
      for (let thing = things[next++]; thing !== void 0; thing = things[next++]) await work(thing);
    };
    await Promise.all(Array.from({ length: Math.min(REQUESTS_AT_ONCE, things.length) }, worker));
  }
  async function askForItems(JE, api, itemIds) {
    const answers = /* @__PURE__ */ new Map(), userId = api.getCurrentUserId(), ids = [...new Set(itemIds)];
    if (!userId) return new Map(ids.map((id) => [id, FAILED]));
    const asked = ids.filter((id) => {
      if (!id) answers.set(id, { item: null, orphaned: true, loadFailed: false });
      return !!id;
    });
    const unlisted = [], isCurrent = export4(JE);
    const batches = Array.from({ length: Math.ceil(asked.length / BATCH) }, (_, i) => asked.slice(i * BATCH, (i + 1) * BATCH));
    await forEach(batches, async (batch) => {
      if (!isCurrent()) {
        for (const id of batch) answers.set(id, FAILED);
        return;
      }
      try {
        const found = new Map(export8(await export3(api.ajax({
          type: "GET",
          url: api.getUrl("/Items", { userId, Ids: batch.join(",") }),
          dataType: "json"
        }))).map((item) => [plainId(item.Id), item]));
        for (const id of batch) {
          const item = found.get(plainId(id));
          if (item) answers.set(id, { item, orphaned: false, loadFailed: false });
          else unlisted.push(id);
        }
      } catch (error) {
        console.warn(`Failed to fetch ${batch.length} items:`, error);
        for (const id of batch) answers.set(id, { ...FAILED, error });
      }
    });
    await forEach(unlisted, async (id) => {
      if (!isCurrent()) {
        answers.set(id, FAILED);
        return;
      }
      try {
        answers.set(id, { item: export7(await export3(JE.helpers?.getItemCached ? JE.helpers.getItemCached(id, { userId }) : api.getItem(userId, id))), orphaned: false, loadFailed: false });
      } catch (error) {
        console.warn(`Failed to fetch item ${id}:`, error);
        answers.set(id, isMissingItem(error) ? { item: null, orphaned: true, loadFailed: false } : { ...FAILED, error });
      }
    });
    return answers;
  }

  // client/generated-shared/stub/client/src/features/bookmarks/lifetime.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/bookmarks/lifetime");
  var export0 = /* @__PURE__ */ sharedExport(shared2, "createLifetime");

  // client/src/features/bookmarks/library-modals.ts
  var { ctx, getApi } = export1();
  function install(JE) {
    const lifetime = export0(ctx, "library-modals");
    const internal = ctx.own.bookmarksLibrary = ctx.own.bookmarksLibrary || {};
    if (!JE?.pluginConfig?.BookmarksEnabled) return;
    const escapeHtml = JE.escapeHtml;
    function showOffsetAdjustmentModal(group, typed = "0") {
      const isCurrent = lifetime.current();
      const syncedBookmarks = group.bookmarks.filter((bm) => bm.syncedFrom);
      if (syncedBookmarks.length === 0) {
        if (isCurrent()) JE.toast(JE.t("bookmark_no_synced"), 2e3);
        return;
      }
      const modal = document.createElement("div");
      modal.className = "je-bm-library-modal-overlay";
      modal.innerHTML = `
      <div class="je-bm-library-modal-container" style="max-width: 550px;">
        <button class="je-bm-library-modal-close" aria-label="${JE.escapeHtml(JE.t("awards_close"))}">×</button>
        <div class="je-bm-library-modal-content">
          <div class="je-bookmarks-modal-header">
            <span class="material-icons" aria-hidden="true" style="font-size: 48px; color: #2196f3; flex-shrink: 0;">schedule</span>
            <div style="flex: 1;">
              <h2 class="je-modal-title">${JE.t("bookmark_adjust_offset")}</h2>
              <p class="je-modal-subtitle">${JE.t("bookmark_synced_count").replace("{count}", String(syncedBookmarks.length))} ${JE.t("bookmark_for_item").replace("{name}", () => escapeHtml(group.details.name || JE.t("requests_unknown")))}</p>
            </div>
          </div>

          <div class="je-modal-info-box">
            <div class="je-modal-info-title"><span class="material-icons" aria-hidden="true" style="font-size: 14px; vertical-align: middle;">info</span> ${JE.t("bookmark_synced_info_title")}</div>
            <div class="je-modal-info-text">${JE.t("bookmark_synced_info_body")}</div>
          </div>

          <div style="margin-bottom: 24px;">
            <label for="offset-adjustment-input" class="je-modal-label"><span class="material-icons" aria-hidden="true" style="font-size: 14px; vertical-align: middle;">schedule</span> ${JE.t("bookmark_offset_label")}</label>
            <input type="number" id="offset-adjustment-input" value="${escapeHtml(typed)}" step="0.1" placeholder="0" class="je-modal-input">
            <div class="je-modal-help-text">${JE.t("bookmark_offset_help")}</div>
          </div>

          <div class="je-modal-list-container">
            <div class="je-modal-list-title">${JE.t("bookmark_offset_affected")}</div>
            ${syncedBookmarks.map((bm) => `
              <div class="je-modal-list-item">
                <div class="je-modal-list-item-title">${escapeHtml(bm.label || JE.t("bookmark_unlabeled"))}</div>
                <div class="je-modal-list-item-meta">${formatTimestamp(bm.timestamp)} • ${JE.t("bookmark_from").replace("{source}", () => escapeHtml(bm.syncedFrom || ""))}</div>
              </div>
            `).join("")}
          </div>
        </div>

        <div class="je-bookmark-modal-actions">
          <button class="je-bookmark-btn-cancel">
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">close</span>
            <span>${JE.escapeHtml(JE.t("remove_confirm_cancel"))}</span>
          </button>
          <button class="btnApplyOffset je-modal-btn-primary">
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">check</span>
            <span>${JE.t("bookmark_apply_offset")}</span>
          </button>
        </div>
      </div>
    `;
      document.body.appendChild(modal);
      const closeDialog = lifetime.modal(modal);
      required(modal, ".je-bm-library-modal-close").addEventListener("click", closeDialog);
      required(modal, ".je-bookmark-btn-cancel").addEventListener("click", closeDialog);
      required(modal, ".btnApplyOffset").addEventListener("click", () => {
        if (isCurrent()) void apply(required(modal, "#offset-adjustment-input").value);
      });
      async function apply(value) {
        const offset = parseFloat(value) || 0, page = window.location.href;
        closeDialog();
        try {
          const count = Number(await ctx.own.bookmarks.adjustOffsets(syncedBookmarks, offset));
          if (!isCurrent()) return;
          if (!count) JE.toast(JE.t("bookmark_update_failed"), 3e3, { failed: true });
          else JE.toast(offset === 0 ? JE.t("bookmark_offset_cleared").replace("{count}", String(count)) : JE.t("bookmark_offset_applied").replace("{count}", String(count)).replace("{offset}", `${offset > 0 ? "+" : ""}${offset}s`), 3e3);
        } catch (e) {
          console.error("Failed to apply offset:", e);
          if (isCurrent() && window.location.href === page && !document.querySelector(".je-bm-library-modal-overlay")) showOffsetAdjustmentModal(group, value);
        }
      }
    }
    const stateOf = (info) => info.orphaned ? "missing" : info.loadFailed ? "unknown" : "present";
    async function showDuplicatesSyncModal(bookmarks) {
      const isCurrent = lifetime.current();
      const duplicates = findDuplicateBookmarks(bookmarks);
      if (duplicates.length === 0) {
        if (isCurrent()) JE.toast(JE.t("bookmark_no_duplicates"), 3e3);
        return;
      }
      const itemIds = [...new Set(duplicates.flatMap((dup) => Object.keys(dup.itemGroups)))];
      const states = /* @__PURE__ */ new Map(), names = /* @__PURE__ */ new Map();
      const note = (id, info) => {
        if (info.loadFailed && states.has(id)) return;
        states.set(id, stateOf(info));
        names.set(id, info.item?.Name ?? "");
      };
      for (const id of itemIds) {
        const known = internal.knownItem?.(id);
        if (known) note(id, known);
      }
      const versionLabel = {
        primary: "bookmark_primary_version",
        missing: "bookmark_old_version",
        present: "bookmark_other_version",
        unknown: "bookmark_item_load_failed"
      };
      const versionsOf = duplicates.map((dup) => orderVersions(Object.keys(dup.itemGroups), /* @__PURE__ */ new Map()));
      const listHtml = () => `<div style="margin-top: 20px;">
            ${duplicates.map((dup, idx) => {
        const isKnown = Object.keys(dup.itemGroups).every((id) => states.has(id));
        const { itemIds: itemIds2, primaryItemId } = versionsOf[idx] = orderVersions(Object.keys(dup.itemGroups), isKnown ? states : /* @__PURE__ */ new Map());
        return `
                <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px; padding: 16px; margin-bottom: 16px;">
                  <div style="font-weight: 600; margin-bottom: 12px; color: #ff9800;">${escapeHtml(groupName(dup, names, states) || (isKnown ? JE.t("requests_unknown") : "…"))}</div>
                  <div style="font-size: 12px; color: #888; margin-bottom: 12px;">
                    ${JE.t("bookmark_split_versions").replace("{count}", String(Number(dup.totalBookmarks))).replace("{versions}", String(itemIds2.length))}
                  </div>
                  <div>${itemIds2.map((itemId) => {
          const bms = dup.itemGroups[itemId] ?? [];
          const state = itemState(itemId, primaryItemId, states);
          const color = !isKnown ? "#aaa" : state === "primary" || state === "present" ? "#4caf50" : "#ff9800";
          return `<div data-row="${escapeHtml(itemId)}" data-version="${escapeHtml(itemId)}" data-state="${isKnown ? escapeHtml(state) : ""}" style="background: rgba(255,255,255,0.02); border-left: 3px solid ${color}; padding: 8px 12px; margin-bottom: 8px; border-radius: 4px;">
                        <div style="font-size: 11px; color: ${color}; font-weight: 600; margin-bottom: 4px;">
                          ${isKnown ? JE.t(versionLabel[state]) : "…"}
                        </div>
                        <div style="font-size: 12px; color: #ccc; margin-bottom: 6px;">
                          ${JE.t("bookmark_item_id")}: <code style="background: rgba(0,0,0,0.3); padding: 2px 6px; border-radius: 3px; font-size: 11px;">${escapeHtml(itemId.substring(0, 16))}...</code>
                        </div>
                        <div style="font-size: 12px; color: #aaa; margin-bottom: 8px;">
                          ${JE.t("bookmark_bookmark_count").replace("{count}", String(bms.length))} ${bms.map((b) => formatTimestamp(b.timestamp)).join(", ")}
                        </div>
                        <button class="je-btn" data-sync-from="${escapeHtml(itemId)}" data-dup-index="${Number(idx)}" style="background: rgba(33, 150, 243, 0.15); border-color: #2196f3; color: #2196f3; font-size: 11px;">
                          <span class="material-icons" aria-hidden="true" style="font-size: 14px;">schedule</span>
                          <span>${JE.t("bookmark_adjust_offset")}</span>
                        </button>
                      </div>`;
        }).join("")}</div>
                  ${primaryItemId === null ? "" : `<button class="je-btn" data-dup-index="${Number(idx)}" style="margin-top: 8px; background: rgba(255, 152, 0, 0.15); border-color: #ff9800; color: #ff9800;">
                    <span class="material-icons" aria-hidden="true" style="font-size: 16px;">merge</span>
                    <span>${JE.t("bookmark_merge_primary")}</span>
                  </button>`}
                </div>
              `;
      }).join("")}
          </div>`;
      const modal = document.createElement("div");
      modal.className = "je-bm-library-modal-overlay";
      modal.innerHTML = `
      <div class="je-bm-library-modal-container" style="max-width: 700px; background: #181818; border-radius: 12px; padding: 24px; position: relative; box-shadow: 0 8px 32px rgba(0,0,0,0.8); max-height: 85vh; overflow-y: auto;">
        <button class="je-bm-library-modal-close" aria-label="${JE.escapeHtml(JE.t("awards_close"))}" style="position: absolute; top: 16px; right: 16px; background: transparent; border: none; color: #fff; font-size: 32px; cursor: pointer; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; transition: background 0.2s;">×</button>
        <div class="je-bm-library-modal-content">
          <div class="je-bookmarks-modal-header" style="display: flex; gap: 16px; align-items: flex-start; margin-bottom: 24px;">
            <span class="material-icons" aria-hidden="true" style="font-size: 48px; color: #ff9800; flex-shrink: 0;">merge</span>
            <div style="flex: 1;">
              <h2 style="margin: 0 0 8px 0; font-size: 24px; font-weight: 700; color: #fff;">${JE.t("bookmark_duplicate_title")}</h2>
              <p style="margin: 0; font-size: 13px; color: #aaa;">${JE.t("bookmark_duplicate_subtitle").replace("{count}", String(duplicates.length))}</p>
            </div>
          </div>
        </div>
        <div class="je-bookmark-modal-actions">
          <button class="je-bookmark-btn-cancel">
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">close</span>
            <span>${JE.escapeHtml(JE.t("awards_close"))}</span>
          </button>
        </div>
      </div>
    `;
      let drawn;
      const draw = () => {
        const html = listHtml();
        drawn = drawParsed(html, parsed(html), drawn);
      };
      draw();
      if (drawn) required(modal, ".je-bm-library-modal-content").append(drawn.live);
      document.body.appendChild(modal);
      const closeDialog = lifetime.modal(modal);
      required(modal, ".je-bm-library-modal-close").addEventListener("click", closeDialog);
      required(modal, ".je-bookmark-btn-cancel").addEventListener("click", closeDialog);
      modal.addEventListener("click", (e) => {
        const btn = e.target instanceof Element ? e.target.closest("button[data-dup-index]") : null;
        if (!btn || !isCurrent()) return;
        const dupIndex = Number(btn.dataset.dupIndex), dup = duplicates[dupIndex];
        if (!dup) return;
        if (btn.dataset.syncFrom === void 0) {
          void merge(dup, versionsOf[dupIndex]?.primaryItemId);
          return;
        }
        closeDialog();
        showOffsetAdjustmentModal({ bookmarks: dup.itemGroups[btn.dataset.syncFrom] ?? [], details: { name: groupName(dup, names, states) } });
      });
      async function merge(dup, primaryItemId) {
        const primary = primaryItemId && dup.itemGroups[primaryItemId]?.[0];
        if (!primary) return;
        const oldBookmarks = recordsToMerge(dup.itemGroups, primaryItemId);
        if (oldBookmarks.length === 0) {
          JE.toast(JE.t("bookmark_merge_nothing"), 3e3);
          return;
        }
        if (!await ask(JE, {
          text: JE.t("bookmark_merge_confirm").replace("{count}", String(oldBookmarks.length)),
          accept: JE.t("bookmark_merge_primary")
        }, lifetime.modal) || !isCurrent()) return;
        closeDialog();
        try {
          const synced = await ctx.own.bookmarks.syncBookmarks(oldBookmarks, {
            itemId: primaryItemId,
            tmdbId: primary.tmdbId,
            tvdbId: primary.tvdbId,
            mediaType: primary.mediaType,
            name: primary.name,
            seasonNumber: primary.seasonNumber ?? null,
            episodeNumber: primary.episodeNumber ?? null
          }, 0);
          if (isCurrent()) JE.toast(JE.t("bookmark_merge_success").replace("{count}", String(synced.length)), 3e3);
        } catch (e) {
          console.error("Merge failed:", e);
        }
      }
      const answers = await askForItems(JE, getApi(), itemIds);
      if (!isCurrent() || !modal.isConnected) return;
      for (const [id, info] of answers) note(id, info);
      draw();
    }
    Object.assign(internal, { showOffsetAdjustmentModal, showDuplicatesSyncModal });
  }
  install(ctx.core);
})();
})();
//# sourceMappingURL=bookmarks-library-modals.js.map
