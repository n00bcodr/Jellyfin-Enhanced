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

  // client/generated-shared/stub/client/src/features/details-providers/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/details-providers/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "api");
  var export1 = /* @__PURE__ */ sharedExport(shared, "bridge");

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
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
  function answerFirst(JE2) {
    const core = JE2.core ?? (JE2.core = {});
    if (core.answerFirst) return core.answerFirst;
    const { press, forget, ...rest } = createAnswerFirst(
      (text2) => {
        JE2.toast?.(escapeHtml(text2), FAILURE_MS, { failed: true });
      },
      (error) => {
        console.error("🪼 Jellyfin Enhanced: after a press:", error);
      },
      (callOff) => JE2.stillSaving?.(callOff)
    );
    JE2.session?.onUserChange?.("answer-first", forget);
    return core.answerFirst = {
      ...rest,
      press(what) {
        JE2.session?.checkNow?.("answer-first");
        press(what);
      }
    };
  }

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE2, feature) {
    let started = false;
    return JE2.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
  }

  // client/generated-shared/stub/client/src/features/details-providers/page.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/details-providers/page");
  var export12 = /* @__PURE__ */ sharedExport(shared2, "hashItemId");
  var export2 = /* @__PURE__ */ sharedExport(shared2, "lookupDetailsItem");
  var export5 = /* @__PURE__ */ sharedExport(shared2, "sessionLease");
  var export6 = /* @__PURE__ */ sharedExport(shared2, "visibleDetailPage");

  // client/generated-shared/stub/client/src/features/shared/details-drawn.ts
  var shared3 = /* @__PURE__ */ sharedModule("features/shared/details-drawn");
  var export02 = /* @__PURE__ */ sharedExport(shared3, "asRoom");
  var export3 = /* @__PURE__ */ sharedExport(shared3, "onDetailsDrawn");
  var export4 = /* @__PURE__ */ sharedExport(shared3, "onDetailsRedrawn");

  // client/src/features/shared/seerr-failure.ts
  function property(value, key) {
    if (typeof value !== "object" || value === null) return void 0;
    const found = Reflect.get(value, key);
    return found;
  }
  var text = (value) => typeof value === "string" && value ? value : null;
  function errorBody(error) {
    const body = property(error, "responseJSON");
    const outcome = property(body, "requestOutcome");
    return {
      message: text(property(body, "message")),
      code: text(property(body, "code")),
      requestOutcome: outcome === "unknown" || outcome === "rejected" || outcome === "not_sent" ? outcome : null
    };
  }

  // client/src/features/shared/saved-answer.ts
  var isWhole = (answer) => !!answer && typeof answer === "object" && "headers" in answer && "json" in answer && typeof answer.json === "function";
  async function readSaved(answer) {
    return isWhole(answer) ? { body: await answer.json(), stamp: answer.headers.get("X-JE-Live") } : { body: answer, stamp: null };
  }
  var CONFLICT_LIMIT = 4;
  async function saveOnStored(save) {
    for (let refused = 0; ; refused++) {
      try {
        return await save(refused);
      } catch (error) {
        if (Object(error).status !== 409 || refused === CONFLICT_LIMIT) throw error;
      }
    }
  }
  var sameList = (a, b) => a.length === b.length && a.every((entry, index) => entry === b[index]);
  function withChanges(stored, before, now) {
    return sameList(before, now) ? [...stored] : [...now.filter((entry) => stored.includes(entry) || !before.includes(entry)), ...stored.filter((entry) => !before.includes(entry) && !now.includes(entry))];
  }
  var choice = (earlier, change) => ({ saved: false, on: (stored) => change(earlier && !earlier.saved ? earlier.on(stored) : stored) });

  // client/generated-shared/stub/client/src/features/details-providers/links.ts
  var shared4 = /* @__PURE__ */ sharedModule("features/details-providers/links");
  var export03 = /* @__PURE__ */ sharedExport(shared4, "externalLink");
  var export22 = /* @__PURE__ */ sharedExport(shared4, "pathSegment");
  var export52 = /* @__PURE__ */ sharedExport(shared4, "safeHref");

  // client/src/features/details-providers/elsewhere-branding.ts
  function resolveBrandingIconUrl(configuredUrl, uploadVersion) {
    const serverUrl = (path, query) => {
      try {
        return export0().getUrl(path, query);
      } catch {
        return null;
      }
    };
    if (uploadVersion) {
      const uploaded = serverUrl("/JellyfinEnhanced/ElsewhereBrandingIcon", { v: uploadVersion });
      if (uploaded) return uploaded;
    }
    const url = String(configuredUrl || "").trim();
    if (/^\/(web|JellyfinEnhanced)\//i.test(url)) return serverUrl(url) || url;
    return url;
  }
  function brandingIcon(url, uploaded) {
    const icon = document.createElement("img");
    icon.referrerPolicy = "no-referrer";
    icon.src = url;
    icon.alt = "";
    icon.className = "elsewhere-custom-branding-icon";
    icon.style.cssText = `
                        width: 24px;
                        height: 24px;
                        object-fit: contain;
                        margin-left: 4px;
                    `;
    icon.onerror = () => {
      icon.style.display = "none";
      console.warn(uploaded ? `🪼 Jellyfin Enhanced: the uploaded Elsewhere custom branding icon failed to load from "${url}". Re-upload it in the plugin settings.` : `🪼 Jellyfin Enhanced: Elsewhere custom branding icon failed to load from "${url}". It must be a web address the browser can open, not a server file path.`);
    };
    return icon;
  }

  // client/src/core/tmdb-image.ts
  var isSafeTmdbImagePath = (path) => typeof path === "string" && /^\/[\w.-]+\.(?:jpe?g|png|webp|avif|svg)$/i.test(path);
  function tmdbImage(size, path) {
    const file = isSafeTmdbImagePath(path) ? path : "";
    return file && `https://image.tmdb.org/t/p/${size}${file}`;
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

  // client/src/features/details-providers/elsewhere-elements.ts
  var INK = "rgb(var(--jf-palette-text-primaryChannel, 255 255 255))";
  function createMaterialIcon(iconName, size = "18px") {
    const icon = document.createElement("span");
    icon.className = "material-icons";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = iconName;
    icon.style.fontSize = size;
    icon.style.lineHeight = "1";
    return icon;
  }
  function element(tag, cssText, textContent) {
    const node = document.createElement(tag);
    node.style.cssText = cssText;
    if (textContent !== void 0) node.textContent = textContent;
    return node;
  }
  function showPanel(container, panel) {
    const controls = () => [...container.querySelectorAll("button, a")], held = controls().find((control) => control === document.activeElement);
    container.style.display = "";
    container.replaceChildren(panel);
    if (held) controls().find((control) => control.tagName === held.tagName && control.className === held.className)?.focus({ preventScroll: true });
  }
  function createServiceBadge(service) {
    const badge = element("div", `
            display: inline-flex;
            align-items: center;
            padding: 6px 10px;
            margin: 3px 5px 3px 0;
            border-radius: 8px;
            font-size: 13px;
            font-weight: 500;
            color: ${INK};
            white-space: nowrap;
            transition: all 500ms ease;
            background: rgba(255, 255, 255, 0.1);
            border: 1px solid rgba(255, 255, 255, 0.2);
            backdrop-filter: blur(10px);
        `);
    const logo = document.createElement("img");
    logo.referrerPolicy = "no-referrer";
    logo.src = tmdbImage("w92", service.logo_path);
    logo.alt = service.provider_name;
    logo.style.cssText = `
            width: 20px;
            height: 20px;
            margin-right: 8px;
            object-fit: contain;
            border-radius: 4px;
        `;
    logo.onerror = () => {
      logo.style.display = "none";
    };
    badge.appendChild(logo);
    const label = document.createElement("span");
    label.textContent = service.provider_name;
    badge.appendChild(label);
    badge.onmouseenter = () => {
      badge.style.transform = "translateY(-2px)";
      badge.style.background = "rgba(255, 255, 255, 0.2)";
      badge.style.boxShadow = "0 4px 12px rgba(0, 0, 0, 0.3)";
    };
    badge.onmouseleave = () => {
      badge.style.transform = "translateY(0)";
      badge.style.background = "rgba(255, 255, 255, 0.1)";
      badge.style.boxShadow = "none";
    };
    return badge;
  }
  function controlButton(className, icon, label, extraCss) {
    const button = document.createElement("button");
    button.className = className;
    button.setAttribute("aria-label", label);
    button.appendChild(createMaterialIcon(icon, "16px"));
    button.style.cssText = extraCss;
    button.onmouseenter = () => {
      button.style.background = "rgba(255, 255, 255, 0.2)";
    };
    button.onmouseleave = () => {
      button.style.background = "rgba(255, 255, 255, 0.1)";
    };
    return button;
  }
  function closeButton(target, label) {
    const button = document.createElement("button");
    button.setAttribute("aria-label", label);
    button.appendChild(createMaterialIcon("close", "16px"));
    button.style.cssText = `
            display: flex;
            align-items: center;
            justify-content: center;
            background: rgba(255, 255, 255, 0.1);
            color: ${INK};
            border: 1px solid rgba(255, 255, 255, 0.2);
            padding: 6px;
            border-radius: 4px;
            cursor: pointer;
            transition: all 500ms ease;
            width: 28px;
            height: 28px;
        `;
    button.onmouseenter = () => {
      button.style.background = "rgba(255, 0, 0, 0.2)";
      button.style.borderColor = "rgba(255, 0, 0, 0.3)";
    };
    button.onmouseleave = () => {
      button.style.background = "rgba(255, 255, 255, 0.1)";
      button.style.borderColor = "rgba(255, 255, 255, 0.2)";
    };
    button.onclick = () => {
      const isHeld = target.contains(document.activeElement), next = target.nextElementSibling ?? target.previousElementSibling;
      const panel = target.closest(".streaming-lookup-container");
      target.remove();
      if (!isHeld) return;
      pressOnce();
      (next?.querySelector("button") ?? panel?.querySelector(".elsewhere-search-button"))?.focus({ preventScroll: true });
    };
    return button;
  }

  // client/src/core/ui/tv-back.ts
  function isTvBackKey(event) {
    const key = "key" in event ? event.key : void 0;
    const code = "keyCode" in event ? event.keyCode : void 0;
    return code !== 229 && (key === "Escape" || key === "BrowserBack" || key === "GoBack" || code === 27 || code === 10009 || code === 461);
  }

  // client/src/features/details-providers/elsewhere-autocomplete.ts
  var lists = 0;
  function createAutocompleteInput(helpers, placeholder, options, selectedValues, removeLabel) {
    const container = document.createElement("div");
    container.style.cssText = "position: relative; margin-bottom: 6px;";
    let debounceTimer;
    const filterOptions = (filterText) => {
      const value = filterText.toLowerCase();
      if (value.length === 0 || document.activeElement !== input) {
        setOpen(false);
        return;
      }
      showDropdown(options.filter((option) => option.toLowerCase().includes(value) && !selectedValues.includes(option)));
    };
    const debounce = helpers.debounce;
    let pendingText = "";
    const debouncedFilter = debounce ? debounce.call(helpers, () => filterOptions(pendingText), 300) : null;
    const input = document.createElement("input");
    input.type = "text";
    input.placeholder = placeholder;
    input.style.cssText = `
            width: 100%;
            padding: 10px;
            border: 1px solid #444;
            border-radius: 6px;
            box-sizing: border-box;
            background: #2a2a2a;
            color: #fff;
            font-size: 14px;
        `;
    const dropdown = document.createElement("div");
    dropdown.style.cssText = `
            position: absolute;
            top: 100%;
            left: 0;
            right: 0;
            background: #1a1a1a;
            border: 1px solid #444;
            border-top: none;
            border-radius: 6px;
            max-height: 200px;
            overflow-y: auto;
            display: none;
            z-index: 1000;
        `;
    const selectedContainer = document.createElement("div");
    selectedContainer.style.cssText = `
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
            margin-top: 6px;
        `;
    let selectedIndex = -1;
    let filteredOptions = [];
    dropdown.id = `je-elsewhere-options-${++lists}`;
    dropdown.setAttribute("role", "listbox");
    dropdown.setAttribute("aria-label", placeholder);
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-controls", dropdown.id);
    input.setAttribute("aria-label", placeholder);
    const setOpen = (open) => {
      dropdown.style.display = open ? "block" : "none";
      input.setAttribute("aria-expanded", String(open));
      input.removeAttribute("aria-activedescendant");
      selectedIndex = -1;
    };
    setOpen(false);
    function updateSelected() {
      selectedContainer.replaceChildren();
      for (const value of selectedValues) {
        const tag = document.createElement("span");
        tag.className = "selected-tag";
        tag.style.cssText = `
                    background: #0078d4;
                    color: white;
                    padding: 4px 10px;
                    border-radius: 16px;
                    font-size: 12px;
                    display: inline-flex;
                    align-items: center;
                    gap: 6px;
                `;
        tag.textContent = value;
        tag.dataset.value = value;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "×";
        remove.setAttribute("aria-label", `${removeLabel}: ${value}`);
        remove.style.cssText = "cursor: pointer; font: inherit; font-weight: bold; font-size: 14px; background: none; border: 0; padding: 0; margin: 0; color: inherit;";
        remove.onclick = () => {
          const index = selectedValues.indexOf(value);
          if (index > -1) {
            selectedValues.splice(index, 1);
            updateSelected();
            pressOnce();
            (selectedContainer.querySelectorAll("button")[index] ?? input).focus();
          }
        };
        tag.appendChild(remove);
        selectedContainer.appendChild(tag);
      }
    }
    function showDropdown(matches) {
      dropdown.replaceChildren();
      setOpen(matches.length > 0);
      filteredOptions = matches;
      matches.forEach((option, index) => {
        const item = document.createElement("div");
        item.textContent = option;
        item.style.cssText = `
                    padding: 10px;
                    cursor: pointer;
                    border-bottom: 1px solid #333;
                    color: #fff;
                    font-size: 14px;
                `;
        item.dataset.index = String(index);
        item.id = `${dropdown.id}-${index}`;
        item.setAttribute("role", "option");
        item.onmouseenter = () => {
          clearSelection();
          item.style.background = "#333";
          selectedIndex = index;
        };
        item.onmouseleave = () => {
          item.style.background = "#1a1a1a";
        };
        item.onclick = () => selectOption(option);
        dropdown.appendChild(item);
      });
    }
    function clearSelection() {
      dropdown.querySelectorAll("div").forEach((item) => {
        item.style.background = "#1a1a1a";
      });
    }
    function updateSelection() {
      clearSelection();
      input.removeAttribute("aria-activedescendant");
      if (selectedIndex >= 0 && selectedIndex < filteredOptions.length) {
        const item = dropdown.querySelector(`[data-index="${selectedIndex}"]`);
        if (item) {
          item.style.background = "#333";
          item.scrollIntoView({ block: "nearest" });
          input.setAttribute("aria-activedescendant", item.id);
        }
      }
    }
    function selectOption(option) {
      if (!selectedValues.includes(option)) {
        selectedValues.push(option);
        updateSelected();
      }
      input.value = pendingText = "";
      setOpen(false);
    }
    input.oninput = () => {
      pendingText = input.value;
      if (debouncedFilter) debouncedFilter();
      else {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => filterOptions(pendingText), 300);
      }
    };
    input.onkeydown = (event) => {
      if (dropdown.style.display === "none") return;
      if (isTvBackKey(event)) {
        event.preventDefault();
        pendingText = "";
        setOpen(false);
        return;
      }
      switch (event.key) {
        case "ArrowDown":
          event.preventDefault();
          selectedIndex = Math.min(selectedIndex + 1, filteredOptions.length - 1);
          updateSelection();
          break;
        case "ArrowUp":
          event.preventDefault();
          selectedIndex = Math.max(selectedIndex - 1, -1);
          updateSelection();
          break;
        case "Enter": {
          event.preventDefault();
          const option = filteredOptions[selectedIndex];
          if (selectedIndex >= 0 && option !== void 0) selectOption(option);
          break;
        }
      }
    };
    input.onblur = () => {
      setTimeout(() => {
        if (!dropdown.contains(document.activeElement)) setOpen(false);
      }, 200);
    };
    container.append(input, dropdown, selectedContainer);
    updateSelected();
    return container;
  }

  // client/generated-shared/stub/client/src/features/details-providers/wire.ts
  var shared5 = /* @__PURE__ */ sharedModule("features/details-providers/wire");
  var export53 = /* @__PURE__ */ sharedExport(shared5, "field");
  var export62 = /* @__PURE__ */ sharedExport(shared5, "int");
  var export7 = /* @__PURE__ */ sharedExport(shared5, "isRecord");
  var export8 = /* @__PURE__ */ sharedExport(shared5, "list");
  var export11 = /* @__PURE__ */ sharedExport(shared5, "str");
  var export13 = /* @__PURE__ */ sharedExport(shared5, "text");

  // client/src/features/shared/ignored-providers.ts
  function ignoredProviders(entries) {
    const tests = entries.map((entry) => {
      const wanted = entry.toLowerCase();
      try {
        const pattern = new RegExp(entry, "i");
        return (name) => name.toLowerCase() === wanted || pattern.test(name);
      } catch {
        return (name) => name.toLowerCase().includes(wanted);
      }
    });
    return (name) => tests.some((test) => test(name));
  }

  // client/src/features/details-providers/elsewhere-domain.ts
  function parseProviderList(raw) {
    return raw ? raw.replace(/'/g, "").replace(/\n/g, ",").split(",").map((s) => s.trim()).filter((s) => s) : [];
  }
  function decodeService(value) {
    if (!export7(value)) return null;
    const service = { provider_name: export11(value.provider_name) ?? "", logo_path: export11(value.logo_path) ?? "" };
    const id = export62(value.provider_id);
    if (id !== void 0) service.provider_id = id;
    return service;
  }
  function decodeRegion(value) {
    const region = {};
    const link = export13(export53(value, "link"));
    if (link !== void 0) region.link = link;
    const flatrate = export53(value, "flatrate");
    if (Array.isArray(flatrate)) region.flatrate = flatrate.map(decodeService).filter((service) => service !== null);
    return region;
  }
  function decodeWatchProviders(value) {
    const results = {};
    const raw = export53(value, "results");
    if (export7(raw)) for (const [code, region] of Object.entries(raw)) results[code] = decodeRegion(region);
    return { results };
  }
  function seerrWatchProviders(detail) {
    const results = {};
    for (const regional of export8(export53(detail, "watchProviders"))) {
      const code = export11(export53(regional, "iso_3166_1"));
      if (!code || !/^[A-Z]{2}$/.test(code)) continue;
      results[code] = {
        link: export53(regional, "link"),
        flatrate: export8(export53(regional, "flatrate")).filter(export7).map((provider) => ({
          provider_id: export53(provider, "id"),
          provider_name: export53(provider, "name"),
          logo_path: export53(provider, "logoPath")
        }))
      };
    }
    return decodeWatchProviders({ results });
  }
  function regionOf(data, region) {
    return data && Object.prototype.hasOwnProperty.call(data.results, region) ? data.results[region] : void 0;
  }
  function applyProviderFilters(services, filters) {
    const { defaults } = filters, ignored = ignoredProviders(filters.ignore);
    return (services || []).filter(({ provider_name: name }) => (!defaults.length || defaults.includes(name)) && !ignored(name));
  }
  function isDefaultSeasonOrder(order) {
    const value = (order || "").toString().trim().toLowerCase();
    return value === "" || value === "aired" || value === "airdate" || value === "default";
  }
  var KEPT_MS = 30 * 6e4;
  function askOnce(kept, key, ask) {
    const now = Date.now();
    for (const [old, { until }] of kept) if (now >= until) kept.delete(old);
    const known = kept.get(key);
    if (known) return known.answer;
    const mine = { until: now + KEPT_MS, answer: ask().catch(() => {
      if (kept.get(key) === mine) kept.delete(key);
      return null;
    }) };
    kept.set(key, mine);
    return mine.answer;
  }
  async function mapWithLimit(items, limit, mapper) {
    const results = new Array(items.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        const item = items[index];
        if (item !== void 0) results[index] = await mapper(item);
      }
    });
    await Promise.all(workers);
    return results;
  }
  function seasonLabel(seasonNumbers, t) {
    const numbers = seasonNumbers.filter((n) => n > 0);
    const ranges = [];
    for (let i = 0; i < numbers.length; ) {
      let j = i;
      while (j + 1 < numbers.length && numbers[j + 1] === (numbers[j] ?? NaN) + 1) j++;
      ranges.push(j > i ? `${numbers[i]}–${numbers[j]}` : String(numbers[i]));
      i = j + 1;
    }
    const specials = seasonNumbers.includes(0) ? [t("jellyseerr_season_specials")] : [];
    if (numbers.length === 1 && !specials.length) return t("elsewhere_season_label", { number: numbers[0] ?? "" });
    return ranges.length === 0 && specials[0] ? specials[0] : t("elsewhere_seasons_label", { range: [...ranges, ...specials].join(", ") });
  }
  function groupSeasonsByProviders(seasons) {
    const byProviders = /* @__PURE__ */ new Map();
    for (const season of seasons) {
      const key = season.services.map((service) => service.provider_id ?? NaN).sort((a, b) => a - b).join(",");
      let group = byProviders.get(key);
      if (!group) byProviders.set(key, group = { services: season.services, numbers: [] });
      group.numbers.push(season.number);
    }
    if (byProviders.size <= 1) return null;
    const groups = [...byProviders.values()].filter((group) => group.services.length > 0);
    return groups.length > 0 ? groups : null;
  }
  function joinRegionNames(names, locale) {
    try {
      return new Intl.ListFormat(/^en\b/i.test(locale ?? "en") ? "en-GB" : locale).format(names);
    } catch {
      return names.join(", ");
    }
  }
  function parseRegions(textContent) {
    const regions = {};
    for (const line of textContent.trim().split("\n")) {
      if (line.startsWith("#")) continue;
      const [code, name] = line.split("	");
      if (code && name) regions[code] = name;
    }
    return regions;
  }
  function parseProviders(textContent) {
    return textContent.trim().split("\n").filter((line) => !line.startsWith("#") && line.trim() !== "");
  }
  var FALLBACK_REGIONS = {
    US: "United States",
    GB: "United Kingdom",
    IN: "India",
    CA: "Canada",
    DE: "Germany",
    FR: "France",
    JP: "Japan",
    AU: "Australia",
    BR: "Brazil",
    MX: "Mexico",
    IE: "Ireland",
    IT: "Italy",
    ES: "Spain",
    NL: "Netherlands",
    SE: "Sweden",
    NO: "Norway",
    DK: "Denmark",
    FI: "Finland"
  };
  var FALLBACK_PROVIDERS = [
    "Netflix",
    "Amazon Prime Video",
    "Disney Plus",
    "HBO Max",
    "Hulu",
    "Apple TV Plus",
    "Paramount Plus",
    "Peacock",
    "JioCinema",
    "Disney+ Hotstar",
    "ZEE5",
    "SonyLIV"
  ];
  function streamingErrorText(error, translate, isAdmin) {
    const status = Number(export53(error, "status")) || Number(/^HTTP (\d{3})/.exec(export11(export53(error, "message")) || "")?.[1]) || null;
    if (status === 404) return translate("elsewhere_error_not_found");
    if (status === 429) return translate("elsewhere_error_busy");
    if (status === 401 && isAdmin) return translate("elsewhere_error_key");
    return translate("elsewhere_error_no_answer") + (status && isAdmin ? ` (HTTP ${status})` : "");
  }
  function readUserElsewhere(value, defaultRegion) {
    return {
      region: export13(export53(value, "Region")) || defaultRegion,
      regions: Array.isArray(export53(value, "Regions")) ? export8(export53(value, "Regions")).filter((code) => typeof code === "string") : [],
      services: Array.isArray(export53(value, "Services")) ? export8(export53(value, "Services")).filter((name) => typeof name === "string") : [],
      seasonProviders: export53(value, "SeasonProviders") !== false
    };
  }

  // client/src/features/details-providers/elsewhere-form.ts
  function isElsewhereDocument(value) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
    const strings = (list) => list == null || Array.isArray(list) && list.every((entry) => typeof entry === "string");
    const region = export53(value, "Region"), season = export53(value, "SeasonProviders");
    return (region == null || typeof region === "string") && strings(export53(value, "Regions")) && strings(export53(value, "Services")) && (season == null || typeof season === "boolean");
  }
  function withChanged(stored, shown, now) {
    const { region, regions, services, seasonProviders } = readUserElsewhere(stored, "");
    return {
      ...stored,
      Region: now.region === shown.region ? region : now.region,
      Regions: withChanges(regions, shown.regions, now.regions),
      Services: withChanges(services, shown.services, now.services),
      SeasonProviders: now.seasonProviders === shown.seasonProviders ? seasonProviders : now.seasonProviders
    };
  }
  function createElsewhereForm(JE2, options) {
    const { adminRegion, seerrRegion, regionName } = options;
    const content = element("div", `
                background: #181818;
                padding: 20px;
                border-radius: 8px;
                max-width: 500px;
                width: 90%;
                max-height: 80vh;
                overflow-y: auto;
                color: #fff;
                border: 1px solid #333;
                box-shadow: 0 8px 32px rgba(0,0,0,0.5);
            `);
    content.appendChild(element("h3", "margin-top: 0; margin-bottom: 16px; color: #fff; font-size: 18px; font-weight: bolder;", JE2.t("elsewhere_settings_title")));
    const countryBlock = element("div", "margin-bottom: 16px;");
    const countryHeader = element("div", "display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px;");
    const countryLabel = element("label", "font-weight: 600; color: #ccc;", JE2.t("elsewhere_settings_country"));
    countryLabel.htmlFor = "region-select";
    const resetRegionBtn = element("button", "display: flex; align-items: center; justify-content: center; background: transparent; border: none; color: #999; cursor: pointer; padding: 2px; border-radius: 4px;");
    resetRegionBtn.type = "button";
    resetRegionBtn.id = "reset-region-btn";
    resetRegionBtn.title = said(JE2.t, "elsewhere_settings_reset_region", "Reset to plugin default");
    resetRegionBtn.appendChild(createMaterialIcon("restart_alt", "16px"));
    countryHeader.append(countryLabel, resetRegionBtn);
    const seerrNote = element("div", "display: none; margin-bottom: 6px; font-size: 12px; color: #999;");
    seerrNote.id = "seerr-region-note";
    if (seerrRegion) {
      seerrNote.textContent = JE2.t("elsewhere_settings_seerr_region", { region: regionName(seerrRegion) });
      seerrNote.style.display = "";
    }
    const regionSelect = element("select", "width: 100%; padding: 12px; border: 1px solid #444; border-radius: 6px; background: #2a2a2a; color: #fff; font-size: 14px;");
    regionSelect.id = "region-select";
    regionSelect.disabled = !!seerrRegion;
    const offer = (code, name) => {
      const option = document.createElement("option");
      option.value = code;
      option.textContent = name;
      regionSelect.appendChild(option);
    };
    for (const [code, name] of Object.entries(options.regions)) offer(code, name);
    const choose = (code) => {
      if (!Array.from(regionSelect.options).some((option) => option.value === code)) offer(code, regionName(code));
      regionSelect.value = code;
    };
    choose(adminRegion);
    countryBlock.append(countryHeader, seerrNote, regionSelect);
    const regionsBlock = element("div", "margin-bottom: 16px;");
    const regionsContainer = document.createElement("div");
    regionsContainer.id = "regions-autocomplete";
    regionsBlock.append(element("label", "display: block; margin-bottom: 5px; font-weight: 600; color: #ccc;", JE2.t("elsewhere_settings_other_countries")), regionsContainer);
    if (seerrRegion) regionsBlock.style.display = "none";
    const servicesBlock = element("div", "margin-bottom: 16px;");
    const servicesContainer = document.createElement("div");
    servicesContainer.id = "services-autocomplete";
    servicesBlock.append(element("label", "display: block; margin-bottom: 6px; font-weight: 600; color: #ccc;", JE2.t("elsewhere_settings_providers")), servicesContainer);
    content.append(countryBlock, regionsBlock, servicesBlock);
    let seasonCheckbox = null;
    if (options.seasons) {
      const seasonLabel2 = element("label", "display: flex; align-items: center; gap: 8px; margin-bottom: 16px; color: #ccc; cursor: pointer;");
      seasonCheckbox = element("input", "width: 16px; height: 16px; cursor: pointer;");
      seasonCheckbox.type = "checkbox";
      seasonCheckbox.id = "season-providers-checkbox";
      seasonLabel2.append(seasonCheckbox, element("span", "", JE2.t("elsewhere_settings_season_providers")));
      content.appendChild(seasonLabel2);
    }
    const buttons = element("div", "display: flex; gap: 12px; justify-content: flex-end;");
    const cancel = element("button", "padding: 10px 18px; border: 1px solid #444; background: #2a2a2a; color: #fff; border-radius: 6px; cursor: pointer; font-size: 14px;", JE2.t("elsewhere_settings_cancel"));
    cancel.id = "cancel-settings";
    const save = element("button", "padding: 10px 18px; border: none; background: #0078d4; color: white; border-radius: 6px; cursor: pointer; font-size: 14px;", JE2.t("elsewhere_settings_save"));
    save.id = "save-settings";
    buttons.append(cancel, save);
    content.appendChild(buttons);
    const put = {
      region: choose,
      regions(codes) {
        regionsContainer.replaceChildren(createAutocompleteInput(
          JE2.helpers,
          JE2.t("elsewhere_settings_add_countries_placeholder"),
          Object.entries(options.regions).map(([code, name]) => `${name} (${code})`),
          codes.map((code) => `${regionName(code)} (${code})`),
          JE2.t("remove_button_text")
        ));
      },
      services(names) {
        servicesContainer.replaceChildren(createAutocompleteInput(
          JE2.helpers,
          JE2.t("elsewhere_settings_add_providers_placeholder"),
          options.providers,
          [...names],
          JE2.t("remove_button_text")
        ));
      },
      seasonProviders(on) {
        if (seasonCheckbox) seasonCheckbox.checked = on;
      }
    };
    const tags = (container) => [...container.querySelectorAll(".selected-tag")].map((tag) => (tag.dataset.value ?? "").trim());
    const chosen = () => ({
      region: seerrRegion ?? regionSelect.value,
      regions: tags(regionsContainer).map((tag) => /\(([A-Z]{2})\)$/.exec(tag)?.[1]).filter((code) => !!code),
      services: tags(servicesContainer),
      seasonProviders: seasonCheckbox?.checked ?? shown.seasonProviders
    });
    let made = options.earlier;
    const unchanged = (document2) => {
      const { region, ...rest } = readUserElsewhere(made?.on(document2) ?? document2, adminRegion);
      return { region: seerrRegion ?? region, ...rest };
    };
    const changed = () => {
      const from = shown, now = chosen();
      return choice(made, (stored) => withChanged(stored, from, now));
    };
    let shown = unchanged(options.document);
    put.region(shown.region);
    put.regions(shown.regions);
    put.services(shown.services);
    put.seasonProviders(shown.seasonProviders);
    resetRegionBtn.onmouseenter = () => {
      resetRegionBtn.style.color = "#fff";
    };
    resetRegionBtn.onmouseleave = () => {
      resetRegionBtn.style.color = "#999";
    };
    resetRegionBtn.onclick = () => {
      regionSelect.value = adminRegion;
    };
    cancel.onclick = () => {
      options.cancel();
    };
    save.onclick = () => {
      options.save(changed());
    };
    return {
      content,
      stored(document2) {
        const now = chosen();
        made = changed();
        shown = unchanged(document2);
        put.region(shown.region);
        if (!sameList(shown.regions, now.regions)) put.regions(shown.regions);
        if (!sameList(shown.services, now.services)) put.services(shown.services);
        put.seasonProviders(shown.seasonProviders);
      }
    };
  }
  function said(t, key, fallback) {
    const words = t(key);
    return words && words !== key ? words : fallback;
  }

  // client/src/features/shared/host.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize first");
    return host.JellyfinEnhanced;
  }

  // client/src/features/shared/date-locale.ts
  var dateLocale = () => bridge().core?.mediaLanguage?.dateLocale?.();

  // client/src/features/details-providers/elsewhere-search.ts
  function searchResults(host, data, regions, wanted) {
    const boxes = [], without = [];
    for (const region of regions) {
      const offer = regionOf(data, region);
      const services = (offer?.flatrate ?? []).filter((service) => !wanted.length || wanted.includes(service.provider_name));
      if (!offer || !services.length) {
        without.push(region);
        continue;
      }
      const box = regionBox(host, region, offer, services);
      if (boxes.length || without.length) box.style.marginTop = "6px";
      boxes.push(box);
    }
    if (without.length) boxes.unshift(unavailableBox(host, without));
    return boxes;
  }
  function unavailableBox({ t, regionName }, regions) {
    const box = element("div", `
            margin: 0 0 6px 0;
            padding: 12px;
            border-radius: 8px;
            border: 1px solid rgba(139, 19, 19, 0.6);
            background: rgba(139, 19, 19, 0.3);
            backdrop-filter: blur(10px);
            position: relative;
        `);
    const header = element("div", "display: flex; justify-content: space-between; align-items: center; margin-bottom: 0;");
    const title = element(
      "div",
      "font-weight: 600; font-size: 14px; color: rgb(255, 20, 20); flex: 1;",
      t("elsewhere_panel_not_available_in_regions", { regions: joinRegionNames(regions.map(regionName), dateLocale()) })
    );
    const close = closeButton(box, t("awards_close"));
    close.title = t("awards_close");
    header.append(title, close);
    box.appendChild(header);
    return box;
  }
  function regionBox({ helpers, t, regionName }, region, { link }, services) {
    const box = element("div", `
            margin: 10px 0 0 0;
            padding: 12px;
            background: rgba(0, 0, 0, 0.3);
            border-radius: 8px;
            border: 1px solid rgba(255, 255, 255, 0.1);
            backdrop-filter: blur(10px);
            position: relative;
        `);
    const header = element("div", "display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;");
    const title = export03(helpers, link || "#", { title: "JustWatch" });
    title.textContent = t("elsewhere_panel_available_in_region", { region: regionName(region) });
    title.style.cssText = `font-weight: 600; font-size: 14px; text-decoration: none; cursor: pointer; color: ${INK}; flex: 1; text-align: left;`;
    if (link) {
      title.classList.add("elsewhere-link-reset");
      title.href = export52(link);
      title.style.padding = "0";
      title.style.margin = "0";
    }
    header.append(title, closeButton(box, t("awards_close")));
    const row = element("div", "display: flex; flex-wrap: wrap; gap: 3px;");
    for (const service of services) row.appendChild(createServiceBadge(service));
    box.append(header, row);
    return box;
  }

  // client/src/features/shared/modal-focus.ts
  var CONTROLS = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]';
  var OPEN = "[data-je-window]";
  function controlsOf(root) {
    const laidOut = document.body.getClientRects().length > 0;
    return [...root.querySelectorAll(CONTROLS)].filter((control) => control.tabIndex >= 0 && (!laidOut || control.getClientRects().length > 0));
  }
  function focusWindow(JE2, dialog) {
    const active = document.activeElement, first = JE2.core?.ui?.isTvLayout?.() ? controlsOf(dialog)[0] : void 0;
    if (active !== dialog && dialog.contains(active) || active === dialog && !first) return;
    pressOnce();
    (first ?? dialog).focus({ preventScroll: true });
  }
  function holdFocus(JE2, dialog, close, opener) {
    const before = document.activeElement, ui = JE2.core?.ui, address = window.location.href;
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
    focusWindow(JE2, dialog);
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

  // client/src/features/details-providers/elsewhere.ts
  var JE = export1("Jellyfin Elsewhere");
  var LOG = "🪼 Jellyfin Enhanced: 🎬 Jellyfin Elsewhere:";
  var MODAL_ID = "streaming-settings-modal";
  function readAdmin() {
    const config = JE.pluginConfig, tmdb = !!config.TmdbEnabled, seerr = !!config.JellyseerrEnabled;
    const filters = { defaults: parseProviderList(config.DEFAULT_PROVIDERS), ignore: parseProviderList(config.IGNORE_PROVIDERS) };
    return {
      region: config.DEFAULT_REGION || "US",
      filters,
      brandingText: config.ElsewhereCustomBrandingText || "",
      brandingIconUploaded: !!config.ElsewhereCustomBrandingIconVersion,
      brandingImageUrl: resolveBrandingIconUrl(config.ElsewhereCustomBrandingImageUrl, config.ElsewhereCustomBrandingIconVersion),
      // Without a TMDB key, provider data comes from Seerr's movie/tv detail
      // (its watchProviders field). Seerr has no per-season providers.
      askSeerr: !tmdb && seerr,
      seasonProviders: tmdb && config.ElsewhereSeasonProviders !== false,
      // The country is the user's Seerr "Streaming Region" instead of their own Elsewhere country or the Default
      // Region. Until Seerr names one (or when it cannot be read) the saved/default country stays.
      followSeerrRegion: !!config.ElsewhereUseSeerrRegion && seerr
    };
  }
  function initializeElsewhereScript(undo) {
    let admin = readAdmin();
    let seerrRegion = null;
    let regionRequest = 0;
    const followingSeerrRegion = () => admin.followSeerrRegion && seerrRegion !== null;
    const effectiveRegion = (saved) => admin.followSeerrRegion && seerrRegion || saved;
    let userRegion = admin.region;
    let userRegions = [];
    let userServices = [];
    let availableRegions = {};
    let availableProviders = [];
    let userSeasonProviders = true;
    let settingsGeneration = 0;
    let formRequest = 0;
    let stopped = false;
    const unsaved = /* @__PURE__ */ new Set();
    const unsavedLast = () => [...unsaved].pop() ?? null;
    let refused = null;
    let saves = 0;
    const filterServices = (services) => applyProviderFilters(services, admin.filters);
    const regionName = (code) => {
      const listed = [availableRegions, FALLBACK_REGIONS].find((names) => Object.prototype.hasOwnProperty.call(names, code))?.[code];
      if (listed) return listed;
      try {
        return new Intl.DisplayNames(["en"], { type: "region" }).of(code) || code;
      } catch {
        return code;
      }
    };
    console.log("🪼 Jellyfin Enhanced: 🎬 Jellyfin Elsewhere starting...");
    const catalog = (file) => fetch(JE.cdn.url("elsewhere-res", file)).then((response) => response.ok ? response.text() : Promise.reject(new Error(`HTTP ${response.status}`)));
    function loadRegionsAndProviders() {
      const takeNames = (names) => {
        const before = regionName(userRegion);
        availableRegions = names;
        if (stopped || regionName(userRegion) === before) return;
        document.querySelectorAll(".streaming-lookup-container").forEach((container) => {
          const about = panels.get(container);
          if (about?.drawn) void fillPanel(container, about);
        });
      };
      catalog("providers.txt").then((body) => {
        availableProviders = parseProviders(body);
      }).catch(() => {
        availableProviders = [...FALLBACK_PROVIDERS];
      });
      catalog("regions.txt").then((body) => {
        takeNames(parseRegions(body));
      }).catch(() => {
        takeNames({ ...FALLBACK_REGIONS });
      });
    }
    let releaseFocus = null;
    function closeSettingsForm() {
      const modal = document.getElementById(MODAL_ID);
      if (modal instanceof HTMLElement) {
        modal.style.display = "none";
        modal.replaceChildren();
      }
      releaseFocus?.();
      releaseFocus = null;
    }
    function settingsModal() {
      const existing = document.getElementById(MODAL_ID);
      if (existing instanceof HTMLDivElement) return existing;
      const modal = document.createElement("div");
      modal.id = MODAL_ID;
      modal.style.cssText = `
                position: fixed;
                top: 0;
                left: 0;
                width: 100%;
                height: 100%;
                background: rgba(0,0,0,0.85);
                display: none;
                z-index: 10000;
                align-items: center;
                justify-content: center;
            `;
      modal.onclick = (event) => {
        if (event.target === modal) closeSettingsForm();
      };
      document.body.appendChild(modal);
      return modal;
    }
    async function readStored() {
      const client = export0(), user = client.getCurrentUserId();
      if (!user) throw new Error("Nobody is signed in");
      const { body, stamp } = await readSaved(await client.ajax({ type: "GET", url: client.getUrl(`/JellyfinEnhanced/user-settings/${user}/elsewhere.json?_=${Date.now()}`) }));
      if (!isElsewhereDocument(body)) throw new Error("Invalid Elsewhere settings document");
      return { settings: body, stamp };
    }
    const savedRegion = () => export13(export53(JE.userConfig.elsewhere, "Region")) ?? "";
    function adopt(document2) {
      const before = savedRegion();
      JE.userConfig.elsewhere = document2;
      followChoices();
      if (savedRegion() !== before) window.dispatchEvent(new CustomEvent("je:elsewhere-region-changed"));
    }
    function askIfMissing() {
      const missing = () => !Object.keys(JE.userConfig.elsewhere ?? {}).length;
      if (!missing()) return;
      const sameSession = export5(JE.session);
      readStored().then(
        ({ settings }) => {
          if (!stopped && sameSession() && missing()) adopt(settings);
        },
        (error) => {
          console.warn(`${LOG} The choices could not be loaded:`, error);
        }
      );
    }
    function save(chosen, read, readAfter) {
      const sameSession = export5(JE.session);
      answerFirst(JE).press({
        key: "elsewhere",
        own: true,
        show() {
          refused = null;
          unsaved.add(chosen);
          followChoices();
          return () => {
            unsaved.delete(chosen);
            followChoices();
          };
        },
        send: () => saveOnStored(async (refusals) => {
          const early = readAfter === saves && !refusals ? await read.catch(() => null) : null;
          const { settings: stored, stamp } = early?.stamp ? early : await readStored();
          if (!sameSession()) throw new Error("Another user has signed in");
          const document2 = chosen.on(stored);
          await JE.saveUserSettings("elsewhere.json", document2, { throwOnError: true, isCurrent: sameSession, madeFrom: stamp });
          return document2;
        }),
        done(document2) {
          chosen.saved = true;
          saves++;
          refused = null;
          unsaved.delete(chosen);
          adopt(document2);
        },
        failed() {
          if (unsaved.size) return "";
          refused = chosen;
          return said(JE.t, "elsewhere_settings_save_failed", "Could not save your choices. Try again.");
        }
      });
    }
    function openSettings() {
      const modal = settingsModal();
      const request = ++formRequest;
      const sameSession = export5(JE.session);
      const current = () => request === formRequest && sameSession() && modal.isConnected && modal.style.display !== "none";
      modal.style.display = "flex";
      modal.setAttribute("aria-label", JE.t("elsewhere_settings_title"));
      releaseFocus ?? (releaseFocus = holdFocus(JE, modal, closeSettingsForm, () => document.querySelector("#itemDetailPage:not(.hide) .elsewhere-settings-button")));
      const read = readStored(), readAfter = saves;
      let form = null;
      const show = (stored) => {
        form = createElsewhereForm(JE, {
          document: stored,
          earlier: unsavedLast() ?? refused,
          adminRegion: admin.region,
          seerrRegion: followingSeerrRegion() ? seerrRegion : null,
          regions: availableRegions,
          providers: availableProviders,
          regionName,
          seasons: admin.seasonProviders,
          save(chosen) {
            if (!current()) return;
            closeSettingsForm();
            save(chosen, read, readAfter);
          },
          cancel() {
            refused = null;
            closeSettingsForm();
          }
        });
        modal.replaceChildren(form.content);
        focusWindow(JE, modal);
      };
      const known = JE.userConfig.elsewhere;
      if (isElsewhereDocument(known) && Object.keys(known).length) show(known);
      else modal.replaceChildren(element("p", "color: #fff;", said(JE.t, "elsewhere_settings_loading", "Loading your settings…")));
      read.then(({ settings: stored }) => {
        if (!current()) return;
        const now = readAfter === saves ? stored : JE.userConfig.elsewhere ?? stored;
        adopt(now);
        if (form) form.stored(now);
        else show(now);
      }).catch(() => {
        if (!current() || form) return;
        const message = element("div", "padding: 24px; background: #181818; color: #fff;", said(JE.t, "elsewhere_settings_load_failed", "Your settings could not be loaded. No changes were saved."));
        const retry = element("button", "", said(JE.t, "elsewhere_settings_retry", "Retry"));
        retry.type = "button";
        retry.onclick = openSettings;
        const cancel = element("button", "", JE.t("elsewhere_settings_cancel"));
        cancel.type = "button";
        cancel.onclick = () => {
          closeSettingsForm();
          formRequest++;
        };
        message.append(retry, cancel);
        modal.replaceChildren(message);
        focusWindow(JE, modal);
      });
    }
    function forgetAnswers(known) {
      settingsGeneration++;
      seasonFallbackInFlight.clear();
      if (!known) return;
      seasonProvidersCache.clear();
      tmdbSeasonNumbersCache.clear();
    }
    function invalidateProviderPanels() {
      forgetAnswers(true);
      document.querySelectorAll(".streaming-lookup-container").forEach((panel) => panel.remove());
    }
    const panels = /* @__PURE__ */ new WeakMap();
    function refillPanels(asked = false) {
      forgetAnswers(asked);
      const page = export6(), itemId = export12();
      document.querySelectorAll(".streaming-lookup-container").forEach((container) => {
        const about = panels.get(container);
        if (!about || !page?.contains(container) || about.itemId !== itemId || about.ofSeason && !(admin.seasonProviders && userSeasonProviders)) {
          container.remove();
          return;
        }
        if (asked) about.data = about.seasonNumbers = void 0;
        void fillPanel(container, about);
      });
      addStreamingLookup();
    }
    const choices = () => readUserElsewhere(unsavedLast()?.on(JE.userConfig.elsewhere ?? {}) ?? JE.userConfig.elsewhere, admin.region);
    const inEffect = () => JSON.stringify([userRegion, userRegions, userServices, userSeasonProviders]);
    function readSettings() {
      const settings = choices();
      userRegion = effectiveRegion(settings.region);
      userRegions = settings.regions;
      userServices = settings.services;
      userSeasonProviders = settings.seasonProviders;
    }
    function followChoices() {
      const before = inEffect();
      readSettings();
      if (inEffect() !== before) refillPanels();
    }
    function loadSettings() {
      readSettings();
      formRequest++;
      closeSettingsForm();
      refillPanels();
    }
    function refreshSeerrRegion() {
      if (!admin.followSeerrRegion) return;
      const request = ++regionRequest;
      const sameSession = export5(JE.session);
      JE.core.api.fetch(export0().getUrl("/JellyfinEnhanced/jellyseerr/streaming-region"), { givesWay: true }).then((data) => export11(export53(data, "region")) ?? null, () => null).then((region) => {
        if (request !== regionRequest || !sameSession()) return;
        seerrRegion = region !== null && /^[A-Z]{2}$/.test(region) ? region : null;
        if (effectiveRegion(choices().region) !== userRegion) loadSettings();
      });
    }
    const userLoaded = () => {
      loadSettings();
      askIfMissing();
      refreshSeerrRegion();
    };
    document.addEventListener("je:user-data-loaded", userLoaded);
    undo(() => {
      document.removeEventListener("je:user-data-loaded", userLoaded);
    });
    undo(JE.session?.onUserChange("elsewhere", () => {
      seerrRegion = null;
      regionRequest++;
      unsaved.clear();
      refused = null;
      userRegion = admin.region;
      userRegions = [];
      userServices = [];
      userSeasonProviders = true;
      formRequest++;
      closeSettingsForm();
      invalidateProviderPanels();
    }));
    function askStreamingData(tmdbId, mediaType) {
      if (admin.askSeerr) {
        const seerrUrl = export0().getUrl(`/JellyfinEnhanced/jellyseerr/${mediaType}/${export22(tmdbId)}`);
        return JE.core.api.fetch(seerrUrl, { cacheKey: `jellyseerr:/${mediaType}/${tmdbId}` }).then((detail) => [null, seerrWatchProviders(detail)], (error) => {
          const { code, message } = errorBody(error);
          const noAccount = code === "unlinked" || code === "blocked";
          return [noAccount ? null : message ?? JE.t("elsewhere_error_seerr"), null];
        });
      }
      const path = `/${mediaType}/${export22(tmdbId)}/watch/providers`;
      return JE.core.api.fetch(export0().getUrl(`/JellyfinEnhanced/tmdb${path}`), { cacheKey: `tmdb:${path}` }).then((data) => [null, decodeWatchProviders(data)], (error) => [streamingErrorText(error, (key) => JE.t(key), JE.helpers?.isAdmin?.() === true), null]);
    }
    const SEASON_FETCH_CONCURRENCY = 4;
    const seasonProvidersCache = /* @__PURE__ */ new Map();
    const tmdbSeasonNumbersCache = /* @__PURE__ */ new Map();
    function fetchSeasonProviders(tmdbId, seasonNumber) {
      return askOnce(seasonProvidersCache, `${tmdbId}:${seasonNumber}`, () => JE.core.api.fetch(export0().getUrl(`/JellyfinEnhanced/tmdb/tv/${export22(tmdbId)}/season/${seasonNumber}/watch/providers`)).then(decodeWatchProviders));
    }
    function fetchTmdbSeasonNumbers(tmdbId) {
      return askOnce(tmdbSeasonNumbersCache, tmdbId, async () => {
        const seasons = export53(await JE.core.api.fetch(export0().getUrl(`/JellyfinEnhanced/tmdb/tv/${export22(tmdbId)}`)), "seasons");
        return Array.isArray(seasons) ? new Set(seasons.map((season) => export62(export53(season, "season_number"))).filter((n) => n !== void 0)) : null;
      });
    }
    async function fetchJellyfinSeasonNumbers(seriesId) {
      const client = export0();
      const url = client.getUrl(`Shows/${seriesId}/Seasons`, { userId: client.getCurrentUserId() ?? "" });
      const result = await JE.core.api.fetch(url);
      return export8(export53(result, "Items")).map((season) => export53(season, "IndexNumber")).filter((number) => Number.isInteger(number)).sort((a, b) => a - b);
    }
    let noSeason = null;
    async function resolveSeasonContext(itemId, expectedTmdbId) {
      if (!admin.seasonProviders || !userSeasonProviders || !itemId) return null;
      const sameSession = export5(JE.session);
      const item = await export2(JE.helpers, itemId, false);
      if (!item || !sameSession()) return null;
      if (item.Type !== "Season") noSeason = itemId;
      let series;
      let seasonNumber = null;
      if (item.Type === "Series") {
        series = item;
      } else if (item.Type === "Season" && item.SeriesId && Number.isInteger(item.IndexNumber)) {
        series = await export2(JE.helpers, item.SeriesId, false);
        seasonNumber = item.IndexNumber ?? null;
      } else {
        return null;
      }
      if (!series || !series.Id || !isDefaultSeasonOrder(series.DisplayOrder)) return null;
      const tmdbId = series.ProviderIds.Tmdb;
      if (!tmdbId || expectedTmdbId && tmdbId !== expectedTmdbId) return null;
      return { kind: seasonNumber === null ? "series" : "season", seriesId: series.Id, tmdbId, seasonNumber };
    }
    function listSeasons(ctx, about) {
      const here = ctx.kind === "season" && ctx.seasonNumber !== null ? [ctx.seasonNumber] : about.seasonNumbers ?? (about.seasonNumbers = fetchJellyfinSeasonNumbers(ctx.seriesId).catch((error) => {
        about.seasonNumbers = void 0;
        throw error;
      }));
      return Promise.all([fetchTmdbSeasonNumbers(ctx.tmdbId), here]);
    }
    async function buildSeasonView(ctx, lists2, seriesData, current) {
      const seriesServices = filterServices(regionOf(seriesData, userRegion)?.flatrate);
      const [tmdbSeasons, seasonNumbers] = await lists2;
      if (!current()) return null;
      if (seasonNumbers.length === 0) return null;
      const entries = await mapWithLimit(seasonNumbers, SEASON_FETCH_CONCURRENCY, async (number) => {
        if (!current()) return null;
        const data = !tmdbSeasons || tmdbSeasons.has(number) ? await fetchSeasonProviders(ctx.tmdbId, number) : null;
        const own = regionOf(data, userRegion);
        if (own?.flatrate?.length) return { number, services: filterServices(own.flatrate), link: own.link };
        return number === 0 ? null : { number, services: seriesServices, link: void 0 };
      });
      const seasons = entries.filter((entry) => !!entry && (entry.number !== 0 || entry.services.length > 0 || ctx.kind === "season"));
      const [first] = seasons;
      if (!first) return null;
      if (ctx.kind === "season") return { servicesOverride: first.services, link: first.link };
      const groups = groupSeasonsByProviders(seasons);
      return groups ? { groups: groups.map((group) => ({ label: seasonLabel(group.numbers, JE.t), services: group.services })) } : { servicesOverride: first.services };
    }
    function processDefaultRegionData(data, tmdbId, mediaType, seasonView = {}) {
      const regionData = regionOf(data, userRegion);
      const container = element("div", `
                margin: 10px 0;
                padding: 12px;
                background: rgba(0, 0, 0, 0.2);
                border-radius: 8px;
                border: 1px solid rgba(255, 255, 255, 0.1);
                backdrop-filter: blur(10px);
                position: relative;
            `);
      const header = element("div", `
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: 10px;
            `);
      const hasServices = !!regionData?.flatrate && regionData.flatrate.length > 0;
      let filteredServices = hasServices ? filterServices(regionData?.flatrate) : [];
      if (seasonView.servicesOverride) filteredServices = seasonView.servicesOverride;
      const seasonGroups = seasonView.groups || null;
      const linkUrl = seasonView.link || regionData?.link || "";
      const hasFilteredServices = !!seasonGroups || filteredServices.length > 0;
      const brandedEmpty = !hasFilteredServices && !!admin.brandingText;
      const title = export03(JE.helpers, hasFilteredServices && linkUrl ? linkUrl : "#", { title: "JustWatch" });
      if (hasFilteredServices) {
        title.textContent = JE.t("elsewhere_panel_available_in", { region: regionName(userRegion) });
      } else if (admin.brandingText) {
        title.textContent = admin.brandingText;
        title.classList.add("elsewhere-custom-branding");
        title.style.cursor = "default";
        if (admin.brandingImageUrl) title.appendChild(brandingIcon(admin.brandingImageUrl, admin.brandingIconUploaded));
      } else {
        title.textContent = JE.t("elsewhere_panel_not_available_in", { region: regionName(userRegion) });
      }
      title.style.cssText = `
                font-weight: 600;
                font-size: 14px;
                text-decoration: none;
                cursor: pointer;
                color: ${INK};
                flex: 1;
                text-align: left;
                display: flex;
                align-items: flex-end;
            `;
      if (title.querySelector(".elsewhere-custom-branding-icon")) {
        title.style.alignItems = "center";
        title.style.gap = "8px";
      }
      if (hasFilteredServices && linkUrl) {
        title.classList.add("elsewhere-link-reset");
        title.href = export52(linkUrl);
        title.style.padding = "0";
        title.style.margin = "0";
      } else if (brandedEmpty) {
        title.style.cursor = "default";
      }
      const controls = element("div", `
                display: flex;
                gap: 8px;
                align-items: center;
            `);
      const searchButton = controlButton("elsewhere-search-button", "search", JE.t("discovery_filter_search"), `
                display: flex; align-items: center; gap: 6px; background: rgba(255, 255, 255, 0.1); color: ${INK};
                border: 1px solid rgba(255, 255, 255, 0.2); padding: 6px 12px; border-radius: 4px; font-size: 12px; font-weight: 500; cursor: pointer;
                transition: all 500ms ease; opacity: ${brandedEmpty ? "0" : "1"};
            `);
      searchButton.appendChild(document.createTextNode(""));
      const settingsButton = controlButton("elsewhere-settings-button", "settings", JE.t("elsewhere_settings_title"), `
                display: flex; align-items: center; justify-content: center; background: rgba(255, 255, 255, 0.1); color: ${INK};
                border: 1px solid rgba(255, 255, 255, 0.2); padding: 6px; border-radius: 4px; cursor: pointer; transition: all 500ms ease;
                width: 28px; height: 28px; opacity: ${brandedEmpty ? "0" : "1"};
            `);
      settingsButton.onclick = () => openSettings();
      controls.append(searchButton, settingsButton);
      header.append(title, controls);
      container.appendChild(header);
      if (brandedEmpty) {
        let hasPointer = false, hasFocus = false;
        const show = () => {
          searchButton.style.opacity = settingsButton.style.opacity = hasPointer || hasFocus ? "1" : "0";
        };
        container.onmouseenter = () => {
          hasPointer = true;
          show();
        };
        container.onmouseleave = () => {
          hasPointer = false;
          show();
        };
        container.addEventListener("focusin", () => {
          hasFocus = true;
          show();
        });
        container.addEventListener("focusout", () => {
          hasFocus = false;
          show();
        });
      }
      if (hasServices || hasFilteredServices) {
        if (seasonGroups) {
          for (const group of seasonGroups) {
            container.appendChild(element("div", "font-size: 12px; font-weight: 600; color: #aaa; margin: 4px 0 2px;", group.label));
            const groupServices = element("div", "display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 8px;");
            for (const service of group.services) groupServices.appendChild(createServiceBadge(service));
            container.appendChild(groupServices);
          }
        } else if (hasFilteredServices) {
          const servicesContainer = element("div", "display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 12px;");
          for (const service of filteredServices) servicesContainer.appendChild(createServiceBadge(service));
          container.appendChild(servicesContainer);
        } else if (admin.filters.defaults.length > 0) {
          container.appendChild(element("div", "color: #999; font-size: 13px; margin-bottom: 12px;", JE.t("elsewhere_panel_no_configured_services")));
        }
      }
      const resultContainer = document.createElement("div");
      resultContainer.id = "streaming-result-container";
      container.appendChild(resultContainer);
      searchButton.onclick = () => {
        const regions = !followingSeerrRegion() && userRegions.length > 0 ? userRegions : [userRegion];
        resultContainer.replaceChildren(...searchResults({ helpers: JE.helpers, t: JE.t, regionName }, data, regions, userServices));
      };
      return container;
    }
    async function fillPanel(container, about) {
      const { tmdbId, mediaType } = about;
      const sameSession = export5(JE.session);
      const generation = settingsGeneration;
      const current = () => sameSession() && generation === settingsGeneration && container.isConnected;
      const seasons = mediaType === "tv" && admin.seasonProviders && userSeasonProviders ? resolveSeasonContext(about.itemId, tmdbId).then((ctx) => ctx && current() ? { ctx, lists: listSeasons(ctx, about) } : null) : null;
      seasons?.then((known) => known?.lists).catch(() => {
      });
      const [error, data] = about.data ? [null, about.data] : await askStreamingData(tmdbId, mediaType);
      if (!current()) return;
      if (!error && !data) {
        container.replaceChildren();
        container.style.display = "none";
        return;
      }
      if (error || !data) {
        showPanel(container, element("div", "font-size: 13px; margin-top: 8px; color: #ff6b6b;", JE.t("elsewhere_panel_error", { error: error ?? "" })));
        return;
      }
      about.data = data;
      const draw = (view2 = {}) => {
        about.drawn = current;
        showPanel(container, processDefaultRegionData(data, tmdbId, mediaType, view2));
      };
      const ofShow = filterServices(regionOf(data, userRegion)?.flatrate);
      let view = null, isShown = false;
      try {
        const known = await seasons;
        if (!current()) return;
        if (known) {
          const asked = buildSeasonView(known.ctx, known.lists, data, current);
          if (known.ctx.kind === "series" && !about.drawn && ofShow.length && await isLaterThanAFrame(asked)) {
            if (!current()) return;
            draw();
            isShown = true;
          }
          view = await asked;
        }
      } catch (e) {
        console.warn(`${LOG} Per-season providers unavailable, using series providers.`, e);
      }
      if (!current() || isShown && (!view || isTheSame(view, ofShow))) return;
      const found = about.drawn?.() ? container.querySelector("#streaming-result-container") : null, held = found?.contains(document.activeElement) ? document.activeElement : null;
      draw(view ?? {});
      if (found?.childElementCount) container.querySelector("#streaming-result-container")?.replaceWith(found);
      if (held instanceof HTMLElement) held.focus({ preventScroll: true });
    }
    const isTheSame = (view, services) => !view.groups && JSON.stringify(view.servicesOverride?.map((service) => service.provider_id)) === JSON.stringify(services.map((service) => service.provider_id));
    async function isLaterThanAFrame(answer) {
      let isThere = false;
      const settled = answer.then(() => {
        isThere = true;
      }, () => {
        isThere = true;
      });
      await Promise.race([settled, new Promise((resolve) => {
        requestAnimationFrame(resolve);
      })]);
      return !isThere;
    }
    function mountStreamingLookup(section, tmdbId, mediaType, ofSeason = false) {
      const container = element("div", "margin: 16px 0;");
      container.className = "streaming-lookup-container";
      const about = { tmdbId, mediaType, itemId: export12(), ofSeason };
      panels.set(container, about);
      const unnamed = { provider_name: " ".repeat(12), logo_path: "" };
      const place = export02(processDefaultRegionData({ results: {} }, tmdbId, mediaType, { link: "#", servicesOverride: [unnamed, unnamed, unnamed] }));
      for (const logo of place.querySelectorAll("img")) logo.onerror = null;
      container.appendChild(place);
      const externalLinks = section.querySelector(".itemExternalLinks");
      if (externalLinks?.parentNode) externalLinks.parentNode.insertBefore(container, externalLinks.nextSibling);
      else section.appendChild(container);
      void fillPanel(container, about);
    }
    const seasonFallbackInFlight = /* @__PURE__ */ new Set();
    function mountSeasonPageFallback(section) {
      if (!admin.seasonProviders || !userSeasonProviders) return;
      const page = section.closest("#itemDetailPage") ?? document;
      if (page !== document && page !== export6()) return;
      if (page.querySelector(".streaming-lookup-container")) return;
      if (section !== page.querySelector(".detailSectionContent")) return;
      const itemId = export12();
      if (!itemId || itemId === noSeason || seasonFallbackInFlight.has(itemId)) return;
      seasonFallbackInFlight.add(itemId);
      const sameSession = export5(JE.session);
      const generation = settingsGeneration;
      resolveSeasonContext(itemId).then((ctx) => {
        if (!sameSession() || generation !== settingsGeneration || !ctx || ctx.kind !== "season") return;
        if (!section.isConnected || export12() !== itemId || page.querySelector(".streaming-lookup-container")) return;
        mountStreamingLookup(section, ctx.tmdbId, "tv", true);
      }).catch(() => {
      }).finally(() => seasonFallbackInFlight.delete(itemId));
    }
    function addStreamingLookup() {
      document.querySelectorAll(".detailSectionContent").forEach((section) => {
        const page = section.closest("#itemDetailPage");
        if (page && page !== export6()) return;
        if (section.querySelector(".streaming-lookup-container")) return;
        const tmdbLink = section.querySelector('a[href*="themoviedb.org"]');
        if (!tmdbLink) {
          mountSeasonPageFallback(section);
          return;
        }
        const match = tmdbLink.href.match(/themoviedb\.org\/(movie|tv)\/(\d+)/);
        if (!match?.[1] || !match[2]) return;
        mountStreamingLookup(section, match[2], match[1]);
      });
    }
    readSettings();
    askIfMissing();
    loadRegionsAndProviders();
    refreshSeerrRegion();
    const idle = (callback, timeout) => typeof requestIdleCallback === "undefined" ? setTimeout(callback, timeout) : requestIdleCallback(callback, { timeout });
    idle(() => {
      if (!stopped) settingsModal();
    }, 2e3);
    let processingElsewhere = false;
    undo(export4(JE.helpers, "elsewhere", () => {
      if (processingElsewhere) return;
      processingElsewhere = true;
      idle(() => {
        processingElsewhere = false;
        if (!stopped) addStreamingLookup();
      }, 500);
    }));
    undo(export3(JE.helpers, addStreamingLookup));
    undo(() => {
      stopped = true;
      regionRequest++;
      formRequest++;
      invalidateProviderPanels();
      closeSettingsForm();
      document.getElementById(MODAL_ID)?.remove();
    });
    console.log("🪼 Jellyfin Enhanced: 🎬 Jellyfin Elsewhere loaded!");
    return (change) => {
      const { config, documents, stored } = change;
      admin = readAdmin();
      if (!admin.followSeerrRegion) {
        seerrRegion = null;
        regionRequest++;
      }
      if (documents.has("elsewhere") && !change.user) adopt(stored.elsewhere);
      if (!config.size && !change.answers && !change.words) return;
      readSettings();
      refillPanels(config.size > 0 || change.answers);
      if (change.answers || config.has("ElsewhereUseSeerrRegion") || config.has("JellyseerrEnabled")) refreshSeerrRegion();
    };
  }
  JE.initializeElsewhereScript = liveFeature(JE, {
    name: "elsewhere",
    config: ["Elsewhere*", "DEFAULT_REGION", "DEFAULT_PROVIDERS", "IGNORE_PROVIDERS", "JellyseerrEnabled"],
    documents: ["elsewhere"],
    answers: true,
    words: true,
    enabled: () => !!JE.pluginConfig.ElsewhereEnabled && !!(JE.pluginConfig.TmdbEnabled || JE.pluginConfig.JellyseerrEnabled),
    // The choices being made in the form are not saved yet.
    busy: () => {
      const form = document.getElementById(MODAL_ID);
      return !!form?.childElementCount && form.style.display !== "none";
    },
    start: initializeElsewhereScript
  });
})();
})();
//# sourceMappingURL=elsewhere.js.map
