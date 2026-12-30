(() => {
"use strict";
(() => {
  // client/src/features/media-tags/admin/host.ts
  var host = () => window;
  function adminBridge() {
    const JE2 = host().JellyfinEnhanced;
    if (!JE2) throw new TypeError("Jellyfin Enhanced must load before the Media Tags admin tab");
    return JE2;
  }
  function optionalApiClient() {
    return host().ApiClient;
  }

  // client/src/features/media-tags/admin/dom.ts
  function find(scope, selector) {
    const el = scope?.querySelector(selector);
    return el instanceof HTMLElement ? el : null;
  }
  function findAs(scope, selector, type) {
    const el = scope?.querySelector(selector);
    return el instanceof type ? el : null;
  }

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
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

  // client/src/features/media-tags/admin/format.ts
  var fmt = (text, params) => {
    let out = String(text);
    if (params) {
      out = out.replace(/\{(\w+)\|([^|{}]*)\|([^|{}]*)\}/g, (_m, name, one, many) => Number(params[name]) === 1 ? one : many);
      for (const [name, value] of Object.entries(params)) out = out.split("{" + name + "}").join(String(value));
    }
    return out;
  };

  // client/src/features/media-tags/admin/library-filters.ts
  var member = (value, key) => value && typeof value === "object" ? Reflect.get(value, key) : void 0;
  async function libraryFilters(client, folders, types = []) {
    if (!Array.isArray(folders)) throw new TypeError("The library list is not an array");
    const libraries = folders.map((folder) => member(folder, "ItemId")).filter(Boolean).map(String);
    const answers = await Promise.all(libraries.map((ParentId) => client.getJSON(client.getUrl("Items/Filters", { userId: client.getCurrentUserId?.(), ParentId, IncludeItemTypes: types.join(",") }))));
    const names2 = (key) => {
      const found = /* @__PURE__ */ new Map();
      for (const answer of answers) {
        const list = member(answer, key);
        for (const value of Array.isArray(list) ? list : []) {
          const name = String(value || "").trim();
          if (name && !found.has(name.toLowerCase())) found.set(name.toLowerCase(), name);
        }
      }
      return Array.from(found.values()).sort((a, b) => a.localeCompare(b));
    };
    return { genres: names2("Genres"), ratings: names2("OfficialRatings"), tags: names2("Tags") };
  }

  // client/src/features/media-tags/admin/values.ts
  function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  function pick(obj, key) {
    if (!isObject(obj)) return void 0;
    const own = Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : void 0;
    if (own !== void 0 && own !== null) return own;
    const pascal = key.charAt(0).toUpperCase() + key.slice(1);
    const other = Object.prototype.hasOwnProperty.call(obj, pascal) ? obj[pascal] : void 0;
    return other !== void 0 && other !== null ? other : void 0;
  }

  // client/src/features/media-tags/admin/custom-rules-model.ts
  var MAX_RULES = 20;
  var MAX_LABEL = 24;
  var ICONS = [
    "theaters",
    "sports_martial_arts",
    "explore",
    "animation",
    "mood",
    "local_police",
    "article",
    "theater_comedy",
    "family_restroom",
    "auto_awesome",
    "history_edu",
    "skull",
    "music_note",
    "psychology_alt",
    "favorite",
    "science",
    "tv",
    "psychology",
    "military_tech",
    "landscape",
    "domino_mask",
    "music_video",
    "menu_book",
    "sports_soccer",
    "quiz",
    "live_tv",
    "hd",
    "4k",
    "8k",
    "high_quality",
    "hdr_on",
    "surround_sound",
    "spatial_audio",
    "headphones",
    "volume_up",
    "closed_caption",
    "subtitles",
    "translate",
    "language",
    "public",
    "movie",
    "videocam",
    "album",
    "stream",
    "sensors",
    "cloud",
    "download",
    "hard_drive",
    "dns",
    "link",
    "star",
    "bookmark",
    "verified",
    "workspace_premium",
    "trophy",
    "crown",
    "diamond",
    "thumb_up",
    "fiber_new",
    "local_fire_department",
    "bolt",
    "check_circle",
    "visibility",
    "visibility_off",
    "lock",
    "block",
    "warning",
    "flag",
    "schedule",
    "history",
    "update",
    "archive",
    "delete",
    "child_care",
    "person",
    "groups",
    "pets",
    "rocket_launch",
    "swords",
    "sports_esports",
    "celebration",
    "cake",
    "ac_unit",
    "forest",
    "church",
    "school",
    "restaurant",
    "flight",
    "directions_car"
  ];
  function clean(value) {
    return String(value || "").replace(/[\p{White_Space}\p{Cc}]+/gu, " ").replace(/^ | $/g, "");
  }
  function isReservedLabel(value) {
    const label = clean(value);
    return label !== "" && /^[\p{P}\p{White_Space}]+$/u.test(label);
  }
  var matchKey = (row) => row.match + ":" + clean(row.value).toLowerCase();
  function isDouble(rows, row) {
    return clean(row.value) !== "" && rows.some((other) => other !== row && matchKey(other) === matchKey(row));
  }
  function collectRules(rows) {
    const seen = /* @__PURE__ */ new Set();
    const out = [];
    rows.forEach((r) => {
      const value = clean(r.value);
      const label = clean(r.label).slice(0, MAX_LABEL).replace(/ $/, "");
      const key = matchKey(r);
      if (!value || !label || isReservedLabel(label) || seen.has(key) || out.length >= MAX_RULES) return;
      seen.add(key);
      out.push({ Match: r.match, Value: value, Label: label, Icon: r.icon !== null && ICONS.indexOf(r.icon) >= 0 ? r.icon : null });
    });
    return out;
  }
  function readRows(stored) {
    return (Array.isArray(stored) ? stored : []).slice(0, MAX_RULES).map((r) => {
      const match = String(pick(r, "match") || "").toLowerCase();
      const icon = String(pick(r, "icon") || "");
      return {
        match: match === "collection" ? "collection" : "tag",
        value: String(pick(r, "value") || ""),
        label: String(pick(r, "label") || ""),
        icon: ICONS.indexOf(icon) >= 0 ? icon : null
      };
    });
  }

  // client/src/features/media-tags/admin/custom-rules-editor.ts
  var tr = fmt;
  var trHtml = (key, params) => escapeHtml(tr(key, params));
  var customHtml = () => `<div id="customTagRules" class="je-ct-rules" role="table" aria-describedby="customTagRulesHelp">
                                        <div class="je-ct-row je-ct-head" role="row">
                                            <span role="columnheader">${trHtml("Match")}</span><span role="columnheader">${trHtml("Tag or collection")}</span><span role="columnheader">${trHtml("Label")}</span><span role="columnheader">${trHtml("Icon")}</span><span role="columnheader"><span class="je-ct-sr">${trHtml("Remove")}</span></span>
                                        </div>
                                        <div id="customTagRuleRows" role="rowgroup"></div>
                                    </div>
                                    <div class="je-ct-actions">
                                        <button id="customTagRuleAdd" is="emby-button" type="button" class="raised raised-mini emby-button"><span>${trHtml("Add rule")}</span></button>
                                        <span id="customTagRulesStatus" class="fieldDescription" role="status" aria-live="polite"></span>
                                    </div>
                                    <datalist id="customTagTagOptions"></datalist>
                                    <datalist id="customTagCollectionOptions"></datalist>`;
  function names(answer, key, name) {
    const items = answer && typeof answer === "object" ? Reflect.get(answer, key) : void 0;
    return Array.isArray(items) ? items.map(name).filter(Boolean).map(String) : [];
  }
  var createCustomTagRules = (root, onChange = () => {
  }, isCurrent = () => true) => {
    const byId = (id) => find(root, "#" + id);
    let rows = [];
    let sourcesLoaded = false;
    let onLabels = null;
    let kept = [];
    const toSave = () => rows.some((r) => isDouble(rows, r)) ? kept : collectRules(rows);
    function labels() {
      const out = [];
      toSave().forEach((r) => {
        if (out.indexOf(r.Label) < 0) out.push(r.Label);
      });
      return out;
    }
    function changed() {
      if (!isCurrent()) return;
      mark();
      onChange(toSave());
      if (typeof onLabels === "function") onLabels();
    }
    function mark() {
      root.querySelectorAll("#customTagRuleRows .je-ct-value input").forEach((input, index) => {
        const row = rows[index];
        input.setAttribute("aria-invalid", String(!row || !clean(row.value) || isDouble(rows, row)));
      });
      const status = byId("customTagRulesStatus");
      const text = rows.some((r) => isDouble(rows, r)) ? tr("Two rules match the same tag or collection. The rules are not saved until you change or remove one of them.") : tr("{count} of {max} rules", { count: rows.length, max: MAX_RULES });
      if (status && status.textContent !== text) status.textContent = text;
    }
    function loadSources() {
      const client = optionalApiClient();
      if (sourcesLoaded || !client) return;
      sourcesLoaded = true;
      const userId = client.getCurrentUserId?.();
      const fill = (id, list) => {
        const box = byId(id);
        if (!isCurrent() || !box) return;
        box.textContent = "";
        list.slice().sort((a, b) => a.localeCompare(b)).forEach((name) => {
          const option = document.createElement("option");
          option.value = name;
          box.appendChild(option);
        });
      };
      client.getJSON(client.getUrl("Library/VirtualFolders")).then((folders) => libraryFilters(client, folders)).then(({ tags }) => fill("customTagTagOptions", tags)).catch(() => {
        sourcesLoaded = false;
      });
      client.ajax({ type: "GET", url: client.getUrl("Items", { UserId: userId, IncludeItemTypes: "BoxSet", Recursive: true, SortBy: "SortName", EnableImages: false, EnableUserData: false }), dataType: "json" }).then((r) => fill("customTagCollectionOptions", names(r, "Items", (i) => i && typeof i === "object" ? Reflect.get(i, "Name") : void 0))).catch(() => {
      });
    }
    function iconName(name) {
      return name ? name.replace(/_/g, " ") : tr("No icon");
    }
    function drawIcon(button, name) {
      const face = document.createElement("span");
      face.className = name ? "je-ct-glyph" : "je-ct-none";
      face.setAttribute("aria-hidden", "true");
      face.textContent = name || tr("None");
      button.textContent = "";
      button.appendChild(face);
      button.title = iconName(name);
    }
    function render() {
      const box = byId("customTagRuleRows");
      if (!box) return;
      const active = document.activeElement;
      let keep = null;
      if (active && box.contains(active)) {
        const activeRow = active.closest(".je-ct-row");
        const activeCell = active.closest('[role="cell"]');
        const text = active instanceof HTMLInputElement ? active : null;
        keep = activeRow instanceof HTMLElement && activeCell ? {
          index: activeRow.dataset.index,
          cell: activeCell.className,
          start: text && typeof text.selectionStart === "number" ? text.selectionStart : null,
          end: text && typeof text.selectionEnd === "number" ? text.selectionEnd : null
        } : null;
      }
      box.textContent = "";
      if (!rows.length) {
        const empty = document.createElement("div");
        empty.className = "je-ct-empty fieldDescription";
        empty.textContent = tr("No rules yet. Add one to turn a tag or collection into a chip.");
        box.appendChild(empty);
      }
      rows.forEach((r, index) => {
        const n = index + 1;
        const row = document.createElement("div");
        row.className = "je-ct-row";
        row.setAttribute("role", "row");
        row.dataset.index = String(index);
        const cell = (cls, control) => {
          const c = document.createElement("span");
          c.className = cls;
          c.setAttribute("role", "cell");
          c.appendChild(control);
          row.appendChild(c);
          return control;
        };
        const value = document.createElement("input");
        const match = document.createElement("select");
        match.setAttribute("aria-label", tr("Rule {n} match", { n }));
        [["tag", tr("Tag")], ["collection", tr("Collection")]].forEach(([optionValue = "", label2 = ""]) => {
          const option = document.createElement("option");
          option.value = optionValue;
          option.textContent = label2;
          option.selected = r.match === optionValue;
          match.appendChild(option);
        });
        match.addEventListener("change", () => {
          r.match = match.value;
          value.setAttribute("list", r.match === "collection" ? "customTagCollectionOptions" : "customTagTagOptions");
          changed();
        });
        cell("je-ct-match", match);
        value.type = "text";
        value.maxLength = 200;
        value.value = r.value;
        value.placeholder = tr("e.g. 4K Remaster");
        value.setAttribute("list", r.match === "collection" ? "customTagCollectionOptions" : "customTagTagOptions");
        value.setAttribute("aria-label", tr("Rule {n} tag or collection name", { n }));
        value.addEventListener("focus", loadSources);
        value.addEventListener("input", () => {
          r.value = value.value;
          changed();
        });
        cell("je-ct-value", value);
        const label = document.createElement("input");
        label.type = "text";
        label.maxLength = MAX_LABEL;
        label.value = r.label;
        label.placeholder = tr("e.g. Remaster");
        label.setAttribute("aria-label", tr("Rule {n} label", { n }));
        const hint = document.createElement("span");
        hint.className = "je-ct-hint fieldDescription";
        hint.id = "customTagRuleLabelHint" + index;
        label.setAttribute("aria-describedby", hint.id);
        const checkLabel = () => {
          const reserved = isReservedLabel(r.label);
          label.setAttribute("aria-invalid", String(!clean(r.label) || reserved));
          hint.textContent = reserved ? tr("Use a letter, number or symbol: punctuation alone (such as *) is reserved, and this rule will not be saved.") : "";
          hint.hidden = !reserved;
        };
        checkLabel();
        label.addEventListener("input", () => {
          r.label = label.value;
          checkLabel();
          changed();
        });
        cell("je-ct-label", label).parentNode?.appendChild(hint);
        const icon = document.createElement("button");
        icon.type = "button";
        icon.className = "je-ct-icon-button";
        const choices = document.createElement("span");
        choices.className = "je-ct-icon-panel";
        choices.id = "customTagRuleIcons" + index;
        choices.setAttribute("role", "cell");
        choices.setAttribute("aria-label", tr("Rule {n} icon choices", { n }));
        choices.hidden = true;
        icon.setAttribute("aria-controls", choices.id);
        icon.setAttribute("aria-expanded", "false");
        const showIcon = () => {
          drawIcon(icon, r.icon);
          icon.setAttribute("aria-label", tr("Rule {n} icon: {icon}", { n, icon: iconName(r.icon) }));
        };
        const closeIcons = () => {
          choices.hidden = true;
          icon.setAttribute("aria-expanded", "false");
        };
        const chooseIcon = (name) => {
          r.icon = name || null;
          showIcon();
          closeIcons();
          icon.focus();
          changed();
          icon.dispatchEvent(new Event("change", { bubbles: true }));
        };
        showIcon();
        icon.addEventListener("click", () => {
          const opening = choices.hidden;
          box.querySelectorAll(".je-ct-icon-panel").forEach((panel) => {
            panel.hidden = true;
          });
          box.querySelectorAll(".je-ct-icon-button").forEach((button) => {
            button.setAttribute("aria-expanded", "false");
          });
          if (!opening) return;
          if (!choices.firstChild) {
            [""].concat(ICONS).forEach((name) => {
              const option = document.createElement("button");
              option.type = "button";
              option.dataset.icon = name;
              drawIcon(option, name);
              option.setAttribute("aria-label", iconName(name));
              option.addEventListener("click", () => {
                chooseIcon(name);
              });
              choices.appendChild(option);
            });
          }
          let selected = null;
          Array.from(choices.children).forEach((option) => {
            if (!(option instanceof HTMLElement)) return;
            const pressed = option.dataset.icon === (r.icon || "");
            option.setAttribute("aria-pressed", String(pressed));
            if (pressed) selected = option;
          });
          choices.hidden = false;
          icon.setAttribute("aria-expanded", "true");
          selected?.focus();
        });
        row.addEventListener("keydown", (e) => {
          if (e.key !== "Escape" || e.keyCode === 229 || choices.hidden) return;
          e.preventDefault();
          e.stopPropagation();
          closeIcons();
          icon.focus();
        });
        cell("je-ct-icon", icon);
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "raised raised-mini je-ct-remove";
        remove.setAttribute("aria-label", tr("Remove rule {n}", { n }));
        remove.innerHTML = '<i class="material-icons" aria-hidden="true">delete</i>';
        remove.addEventListener("click", () => {
          rows.splice(index, 1);
          render();
          const next = find(root, '#customTagRuleRows .je-ct-row[data-index="' + Math.min(index, rows.length - 1) + '"] .je-ct-remove') || byId("customTagRuleAdd");
          pressOnce();
          if (next) next.focus();
          changed();
        });
        cell("je-ct-remove-cell", remove);
        row.appendChild(choices);
        box.appendChild(row);
      });
      if (keep) {
        const again = find(box, '.je-ct-row[data-index="' + keep.index + '"] [class="' + keep.cell + '"] select, .je-ct-row[data-index="' + keep.index + '"] [class="' + keep.cell + '"] input, .je-ct-row[data-index="' + keep.index + '"] [class="' + keep.cell + '"] button');
        if (again) {
          again.focus({ preventScroll: true });
          if (keep.start !== null && again instanceof HTMLInputElement) {
            try {
              again.setSelectionRange(keep.start, keep.end);
            } catch {
            }
          }
        }
      }
      const add2 = findAs(root, "#customTagRuleAdd", HTMLButtonElement);
      if (add2) add2.disabled = rows.length >= MAX_RULES;
      mark();
    }
    const matches = (config) => JSON.stringify(collectRules(readRows(config.CustomTagRules))) === JSON.stringify(toSave());
    function load(config) {
      rows = readRows(config.CustomTagRules);
      kept = collectRules(rows);
      render();
      if (typeof onLabels === "function") onLabels();
    }
    function collect(config) {
      const out = toSave().map((r) => ({ ...r }));
      config.CustomTagRules = out;
    }
    byId("customTagRuleRows")?.addEventListener("focusin", () => {
      kept = toSave();
    });
    const add = byId("customTagRuleAdd");
    if (!add) throw new Error("The Custom rules table markup (CUSTOM_HTML) is missing");
    add.addEventListener("click", () => {
      if (rows.length >= MAX_RULES) return;
      rows.push({ match: "tag", value: "", label: "", icon: null });
      render();
      const inputs = root.querySelectorAll("#customTagRuleRows .je-ct-row:last-child input");
      const first = inputs[0];
      if (first instanceof HTMLElement) first.focus();
      changed();
    });
    return {
      load,
      matches,
      collect,
      labels,
      snapshot: () => JSON.stringify(toSave()),
      onLabelsChanged: (fn) => {
        onLabels = fn;
      }
    };
  };
  var JE = adminBridge();
  var A = JE.adminTags = JE.adminTags || {};
  Object.defineProperty(A, "CUSTOM_HTML", { get: customHtml, configurable: true, enumerable: true });
  A.createCustomTagRules = createCustomTagRules;
})();
})();
//# sourceMappingURL=custom-rules-editor.js.map
