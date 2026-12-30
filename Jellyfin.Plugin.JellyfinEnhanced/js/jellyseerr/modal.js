(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared2 = core.core?.featureContext;
    if (typeof shared2 !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared2(feature, core, slots);
  }
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/src/features/seerr/host-core.ts
  var coreContexts = /* @__PURE__ */ new WeakMap();
  function seerrCoreContext(JE) {
    let ctx = coreContexts.get(JE);
    if (!ctx) {
      ctx = featureContext("seerr", JE, {
        internalSlots: ["jellyseerrUi", "seerrAsked"],
        internalsObject: () => JE.internals || (JE.internals = {})
      });
      coreContexts.set(JE, ctx);
    }
    return ctx;
  }
  function seerrCoreHost() {
    const host = window;
    const JE = host.JellyfinEnhanced;
    if (!JE) throw new Error("Jellyfin Enhanced must be initialized before the Seerr core group");
    return { JE, window: host, document, apiClient: () => host.ApiClient, liveBridge: () => host.JellyfinEnhanced };
  }

  // client/generated-shared/stub/client/src/features/seerr/core/decode.ts
  var shared = /* @__PURE__ */ sharedModule("features/seerr/core/decode");
  var export1 = /* @__PURE__ */ sharedExport(shared, "decodeAdvancedData");
  var export23 = /* @__PURE__ */ sharedExport(shared, "isRecord");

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

  // client/src/features/seerr/core/advanced-options.ts
  var field = (root, id) => {
    const element = root.querySelector(`#${id}`);
    return element instanceof HTMLSelectElement || element instanceof HTMLInputElement ? element.value : "";
  };
  var UNREAD_SERVER = "unread";
  var YOURSELF = "yourself";
  function requester(root, idPrefix) {
    const chosen = root.querySelector(`#${idPrefix}-user option:checked`);
    const userId = chosen && !chosen.dataset[YOURSELF] ? parseInt(chosen.value, 10) : NaN;
    if (!chosen || !Number.isInteger(userId)) return {};
    const { account, seerr } = chosen.dataset;
    return account === void 0 ? { userId } : { userId, requestedFor: { jellyfinUserId: account || null, name: chosen.textContent ?? "", ...seerr ? { seerr } : {} } };
  }
  function byAccount(jellyfinUserId, users) {
    const plain = (id) => typeof id === "string" ? id.replace(/-/g, "").toLowerCase() : "";
    const account = plain(jellyfinUserId);
    return account ? users.find((user) => plain(user.jellyfinUserId) === account) : void 0;
  }
  function samePerson({ jellyfinUserId, name }, userId, users) {
    return jellyfinUserId ? byAccount(jellyfinUserId, users) : users.find((user) => user.id === userId && !user.jellyfinUserId && userLabel(user) === name);
  }
  function whichServer({ servers, seerr }, serverId) {
    const server = servers.find(({ id }) => id === serverId), name = server?.key ?? server?.name;
    return name ? JSON.stringify([seerr, serverId, name]) : void 0;
  }
  var chosenServer = (root, idPrefix) => serverOption(root, idPrefix)?.dataset.which;
  var serverOption = (root, idPrefix) => root.querySelector(`#${idPrefix}-server option:checked`);
  function readAdvancedOptions(root, idPrefix) {
    if (!/^[A-Za-z0-9_-]+$/.test(idPrefix)) return null;
    if (!root.querySelector(`#${idPrefix}-server`)) return {};
    const server = field(root, `${idPrefix}-server`);
    const quality = field(root, `${idPrefix}-quality`);
    const folder = field(root, `${idPrefix}-folder`);
    const { seerr, [UNREAD_SERVER]: unread } = serverOption(root, idPrefix)?.dataset ?? {};
    const rest = { ...requester(root, idPrefix), ...seerr ? { seerr } : {} };
    if (unread) return { ...server ? { serverId: parseInt(server, 10) } : {}, ...rest };
    if (!server || !quality || !folder) return null;
    const tags = Array.from(root.querySelectorAll(`#${idPrefix}-tags .jellyseerr-tag-chip.selected`)).map((chip) => parseInt(chip.dataset.tagId || "", 10)).filter((id) => Number.isInteger(id));
    return { serverId: parseInt(server, 10), profileId: parseInt(quality, 10), rootFolder: folder, tags, ...rest };
  }
  function autoApproveNotice(JE, escapeHtml2, mediaType, is4k) {
    if (!JE.jellyseerrAPI?.willAutoApprove?.(mediaType, !!is4k)) return "";
    return `<div class="jellyseerr-auto-approve"><span class="material-icons" aria-hidden="true">check_circle</span><span>${escapeHtml2(JE.t("jellyseerr_auto_approve_notice"))}</span></div>`;
  }
  function spendBack(JE, event) {
    event.preventDefault();
    event.stopPropagation();
    JE.core?.ui?.swallowTvBack?.();
  }
  function buildTagPicker(document2, JE, box, tags, selectedIds) {
    const { t } = JE;
    box.textContent = "";
    box.classList.add("jellyseerr-tag-picker");
    const chosen = new Set(selectedIds.filter((id) => tags.some((tag) => tag.id === id)));
    const fieldEl = document2.createElement("div");
    fieldEl.className = "jellyseerr-tag-field";
    const input = document2.createElement("input");
    input.type = "text";
    input.className = "jellyseerr-tag-input";
    input.placeholder = t("jellyseerr_tags_placeholder");
    input.setAttribute("aria-label", t("jellyseerr_tags_select"));
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-expanded", "false");
    input.autocomplete = "off";
    const list = document2.createElement("div");
    list.className = "jellyseerr-tag-options";
    list.setAttribute("role", "listbox");
    list.hidden = true;
    let active = 0;
    const available = () => {
      const query = input.value.trim().toLowerCase();
      return tags.filter((tag) => !chosen.has(tag.id) && (!query || tag.label.toLowerCase().includes(query)));
    };
    const closeList = () => {
      list.hidden = true;
      input.setAttribute("aria-expanded", "false");
    };
    const renderChips = () => {
      for (const chip of Array.from(fieldEl.querySelectorAll(".jellyseerr-tag-chip"))) chip.remove();
      for (const tag of tags.filter((entry) => chosen.has(entry.id))) {
        const chip = document2.createElement("span");
        chip.className = "jellyseerr-tag-chip selected";
        chip.dataset.tagId = String(tag.id);
        chip.append(document2.createTextNode(tag.label));
        const remove = document2.createElement("button");
        remove.type = "button";
        remove.className = "jellyseerr-tag-remove";
        remove.setAttribute("aria-label", `${t("jellyseerr_tags_remove")} ${tag.label}`);
        remove.textContent = "×";
        remove.addEventListener("click", (event) => {
          event.stopPropagation();
          chosen.delete(tag.id);
          renderChips();
          renderList();
        });
        chip.appendChild(remove);
        fieldEl.insertBefore(chip, input);
      }
    };
    const add = (tag) => {
      chosen.add(tag.id);
      input.value = "";
      active = 0;
      renderChips();
      renderList();
      input.focus();
    };
    const renderList = () => {
      list.textContent = "";
      const items = available();
      if (!items.length) {
        closeList();
        return;
      }
      active = Math.min(active, items.length - 1);
      items.forEach((tag, index) => {
        const option = document2.createElement("div");
        option.className = "jellyseerr-tag-option" + (index === active ? " active" : "");
        option.setAttribute("role", "option");
        option.textContent = tag.label;
        option.addEventListener("mousedown", (event) => {
          event.preventDefault();
          add(tag);
        });
        list.appendChild(option);
      });
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
      list.scrollIntoView?.({ block: "nearest" });
    };
    input.addEventListener("input", () => {
      active = 0;
      renderList();
    });
    input.addEventListener("focus", renderList);
    input.addEventListener("blur", closeList);
    input.addEventListener("keydown", (event) => {
      const items = available();
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (list.hidden) {
          renderList();
          return;
        }
        if (!items.length) return;
        active = (active + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        renderList();
        list.querySelector(".active")?.scrollIntoView?.({ block: "nearest" });
      } else if (event.key === "Enter") {
        const item = items[active];
        if (!list.hidden && item) {
          event.preventDefault();
          event.stopPropagation();
          add(item);
        }
      } else if (isTvBackKey(event) && !list.hidden) {
        spendBack(JE, event);
        closeList();
      } else if (event.key === "Backspace" && !input.value && chosen.size) {
        chosen.delete([...chosen].pop() ?? NaN);
        renderChips();
        renderList();
      }
    });
    fieldEl.addEventListener("click", () => input.focus());
    fieldEl.appendChild(input);
    box.append(fieldEl, list);
    renderChips();
  }
  function userLabel(user) {
    return user.displayName || user.username || `User ${user.id}`;
  }
  function userAvatar(document2, apiClient, user) {
    const wrap = document2.createElement("span");
    wrap.className = "jellyseerr-user-avatar";
    wrap.textContent = userLabel(user).trim().charAt(0).toUpperCase();
    const id = user.jellyfinUserId;
    if (id && /^[0-9a-f]{32}$|^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) && apiClient) {
      const image = document2.createElement("img");
      image.alt = "";
      image.loading = "lazy";
      image.addEventListener("error", () => image.remove(), { once: true });
      image.addEventListener("load", () => {
        wrap.textContent = "";
        wrap.appendChild(image);
      }, { once: true });
      image.src = apiClient.getUrl("UserImage", { userId: id });
      wrap.appendChild(image);
    }
    return wrap;
  }
  function buildUserPicker(document2, JE, apiClient, select) {
    select.style.display = "none";
    const former = select.parentElement?.querySelector(".jellyseerr-user-picker");
    const focused = !!former?.contains(document2.activeElement);
    former?.remove();
    const picker = document2.createElement("div");
    picker.className = "jellyseerr-user-picker";
    const toggle = document2.createElement("button");
    toggle.type = "button";
    toggle.className = "jellyseerr-user-toggle";
    toggle.setAttribute("aria-haspopup", "listbox");
    toggle.setAttribute("aria-expanded", "false");
    const label = select.closest(".jellyseerr-form-group")?.querySelector("label")?.textContent;
    if (label) toggle.setAttribute("aria-label", label);
    const list = document2.createElement("div");
    list.className = "jellyseerr-user-list";
    list.setAttribute("role", "listbox");
    list.hidden = true;
    const note = document2.createElement("p");
    note.className = "jellyseerr-user-note";
    note.setAttribute("role", "status");
    const drawn = [];
    const close = () => {
      list.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
    };
    const pictureAndName = (user) => {
      const name = document2.createElement("span");
      name.textContent = userLabel(user);
      return [userAvatar(document2, apiClient, user), name];
    };
    const renderToggle = () => {
      toggle.textContent = "";
      const user = drawn[select.selectedIndex];
      if (user) toggle.append(...pictureAndName(user));
    };
    const addRow = (at) => {
      const item = document2.createElement("button");
      item.type = "button";
      item.className = "jellyseerr-user-item";
      item.setAttribute("role", "option");
      item.addEventListener("click", () => {
        select.selectedIndex = at;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        renderToggle();
        close();
        pressOnce();
        toggle.focus();
      });
      return list.appendChild(item);
    };
    toggle.addEventListener("click", () => {
      list.hidden = !list.hidden;
      toggle.setAttribute("aria-expanded", String(!list.hidden));
      if (list.hidden) return;
      const current = list.children[select.selectedIndex];
      pressOnce();
      (current instanceof HTMLElement ? current : list.firstElementChild instanceof HTMLElement ? list.firstElementChild : null)?.focus();
      (note.textContent ? note : list).scrollIntoView?.({ block: "nearest" });
    });
    picker.addEventListener("keydown", (event) => {
      if (isTvBackKey(event) && !list.hidden) {
        spendBack(JE, event);
        close();
        toggle.focus();
      }
    });
    picker.append(toggle, list, note);
    select.after(picker);
    if (focused) toggle.focus();
    return (people, text) => {
      people.forEach((user, at) => {
        if (user === drawn[at]) return;
        const row = drawn[at] && list.children[at] || addRow(at);
        row.replaceChildren(...pictureAndName(user));
        drawn[at] = user;
      });
      renderToggle();
      note.textContent = text;
    };
  }

  // client/src/features/seerr/core/anime-defaults.ts
  var ANIME_KEYWORD_ID = 210024;
  function isAnimeMedia(details) {
    if (!export23(details)) return false;
    const keywords = Array.isArray(details.jeRuleKeywords) ? details.jeRuleKeywords : details.keywords;
    return Array.isArray(keywords) && keywords.some((keyword) => export23(keyword) && Number(keyword.id) === ANIME_KEYWORD_ID);
  }
  function serverDefaults(server, isAnime) {
    const regular = { profileId: server.activeProfileId ?? null, rootFolder: server.activeDirectory ?? null, tags: server.activeTags ?? [] };
    if (!isAnime) return regular;
    const { activeAnimeProfileId: profileId, activeAnimeDirectory: rootFolder } = server;
    return {
      profileId: profileId && server.qualityProfiles.some((profile) => profile.id === profileId) ? profileId : regular.profileId,
      rootFolder: rootFolder?.trim() && server.rootFolders.some((folder) => folder.path === rootFolder) ? rootFolder : regular.rootFolder,
      tags: server.activeAnimeTags ?? []
    };
  }

  // client/src/features/seerr/core/runtime.ts
  function groupInternals(JE) {
    const own = seerrCoreContext(JE).own;
    return own.jellyseerrUi || (own.jellyseerrUi = { state: { jellyseerrHoverPopover: null, jellyseerrHoverLock: false, active4KPopup: null } });
  }
  function firstInstall(JE, name) {
    const internals = groupInternals(JE);
    const installed = internals.installed || (internals.installed = /* @__PURE__ */ new Set());
    if (installed.has(name)) return false;
    installed.add(name);
    return true;
  }

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // client/src/core/tmdb-image.ts
  var isSafeTmdbImagePath = (path) => typeof path === "string" && /^\/[\w.-]+\.(?:jpe?g|png|webp|avif|svg)$/i.test(path);
  function tmdbImage(size, path) {
    const file = isSafeTmdbImagePath(path) ? path : "";
    return file && `https://image.tmdb.org/t/p/${size}${file}`;
  }

  // client/src/features/seerr/core/modal.ts
  var LOG = "🪼 Jellyfin Enhanced: Jellyseerr Modal:";
  var FOCUSABLE_TRAP = 'button:not([disabled]), select:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';
  var FOCUSABLE_FIRST = 'button:not([disabled]), select:not([disabled]), input:not([disabled]), [tabindex="0"]';
  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "0 Bytes";
    const k = 1024;
    const sizes = ["Bytes", "KB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"];
    const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i] ?? "Bytes"}`;
  }
  function formatFolderLabel(name, folder) {
    return typeof folder.freeSpace === "number" ? `${name} (${formatBytes(folder.freeSpace)})` : name;
  }
  var STEPS = ["popstate", "je:popstate"];
  var LOADING_ROWS = '<div class="jellyseerr-modal-loading"></div>'.repeat(4);
  function installModal(host) {
    const { JE, document: document2, window: window2 } = host;
    if (!firstInstall(JE, "modal")) return;
    const historyKey = "jeSeerrModal";
    let nextModal = 0;
    const handOvers = /* @__PURE__ */ new WeakMap();
    const retiredEntries = /* @__PURE__ */ new Map();
    const historyToken = () => {
      const state = window2.history.state;
      return export23(state) && typeof state[historyKey] === "string" ? state[historyKey] : null;
    };
    for (const step of STEPS) window2.addEventListener(step, () => {
      const token = historyToken();
      if (token && retiredEntries.get(token) === window2.location.href) {
        retiredEntries.delete(token);
        window2.history.back();
      }
    });
    const openDialogs = /* @__PURE__ */ new Map();
    JE.session?.onUserChange("jellyseerr-modal", () => {
      for (const { leave } of [...openDialogs.values()]) leave();
      for (const closing of Array.from(document2.querySelectorAll(".jellyseerr-season-modal"))) closing.remove();
    });
    const filled = /* @__PURE__ */ new WeakMap();
    let saves = 0;
    const askedFor = /* @__PURE__ */ new WeakMap();
    const lookups = /* @__PURE__ */ new WeakMap();
    const sayYourself = (name, key = "jellyseerr_request_as_not_allowed") => {
      JE.toast?.(JE.t(key, { name: escapeHtml(name) }), 8e3, { failed: true });
    };
    const NOT_FOUND = "jellyseerr_request_as_yourself";
    function dropForbidden(modalElement, kind) {
      const api = JE.jellyseerrAPI, options = modalElement.querySelector(".jellyseerr-advanced-options");
      const gone = JE.pluginConfig?.JellyseerrShowAdvanced && api?.shouldShowAdvanced() === false ? options : api?.canSetRequestUser?.() === false ? modalElement.querySelector(`#${kind}-user`)?.closest(".jellyseerr-form-row") : null;
      if (!gone) return;
      const { requestedFor } = requester(modalElement, kind), focused = gone.contains(document2.activeElement);
      gone.remove();
      if (focused) modalElement.querySelector(gone === options ? ".jellyseerr-modal-button-secondary" : `#${kind}-server`)?.focus();
      if (requestedFor) sayYourself(requestedFor.name);
    }
    async function refill(modalElement, kind) {
      const lookup = {};
      lookups.set(modalElement, lookup);
      const answer = await JE.jellyseerrAPI?.fetchAdvancedRequestData(kind).catch(() => null);
      const from = filled.get(modalElement);
      if (lookups.get(modalElement) !== lookup || !from || !openDialogs.has(modalElement)) return;
      dropForbidden(modalElement, kind);
      const { requestedFor } = requester(modalElement, kind);
      if (!answer) {
        if (!requestedFor) return;
        from.yourself?.();
        sayYourself(requestedFor.name, NOT_FOUND);
        return;
      }
      const data = { ...answer, currentUserId: answer.currentUserId ?? byAccount(host.apiClient()?.getCurrentUserId?.(), answer.users)?.id ?? null };
      if (JSON.stringify(data) === JSON.stringify(from.data)) return;
      const chosen = readAdvancedOptions(modalElement, kind);
      const kept = chosen ? { ...chosen, server: chosenServer(modalElement, kind) } : requester(modalElement, kind);
      populateAdvancedOptions(modalElement, data, kind, from.is4k, kept, { isAnime: from.isAnime });
    }
    JE.live?.feature({
      name: "seerr-dialogs",
      answers: true,
      config: ["JellyseerrEnabled", "JellyseerrShowQuotaInfo"],
      apply(change) {
        const { JellyseerrEnabled, JellyseerrShowQuotaInfo } = JE.pluginConfig ?? {};
        if (change.answers) saves++;
        for (const [modalElement, { close }] of [...openDialogs].reverse()) {
          if (JellyseerrEnabled === false) close();
          else if (change.answers) {
            const from = filled.get(modalElement);
            if (from) void refill(modalElement, from.kind);
          }
          if (JellyseerrShowQuotaInfo === false) modalElement.querySelector(".jellyseerr-quota-chip")?.remove();
        }
      }
    });
    function enableTvSelectPicker(modalElement, bodyEl) {
      let picker = null;
      let owner = null;
      const closePicker = (restoreFocus = true) => {
        if (!picker) return;
        document2.removeEventListener("keydown", onPickerKey, true);
        picker.remove();
        picker = null;
        if (restoreFocus) {
          pressOnce();
          owner?.focus();
        }
        owner = null;
      };
      function onPickerKey(event) {
        if (!isTvBackKey(event)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        JE.core?.ui?.swallowTvBack?.();
        closePicker();
      }
      const openPicker = (select) => {
        closePicker();
        owner = select;
        const list = document2.createElement("div");
        list.className = "jellyseerr-tv-picker";
        list.setAttribute("role", "listbox");
        for (const option of Array.from(select.options)) {
          const item = document2.createElement("button");
          item.type = "button";
          item.className = "jellyseerr-tv-picker-option focusable";
          item.setAttribute("role", "option");
          item.setAttribute("aria-selected", String(option.value === select.value));
          item.textContent = option.textContent;
          item.addEventListener("click", () => {
            select.value = option.value;
            select.dispatchEvent(new Event("change", { bubbles: true }));
            closePicker();
          });
          list.appendChild(item);
        }
        picker = list;
        select.insertAdjacentElement("afterend", list);
        document2.addEventListener("keydown", onPickerKey, true);
        const selected = list.querySelector('[aria-selected="true"]') || list.firstElementChild;
        pressOnce();
        if (selected instanceof HTMLElement) selected.focus();
      };
      const intercept = (event) => {
        const select = event.target instanceof Element ? event.target.closest("select") : null;
        if (!select || !bodyEl.contains(select)) return;
        if (event.type === "keydown" && (!(event instanceof KeyboardEvent) || event.key !== "Enter")) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.type !== "mousedown") openPicker(select);
      };
      for (const type of ["mousedown", "click", "keydown"]) modalElement.addEventListener(type, intercept, true);
      return () => {
        document2.removeEventListener("keydown", onPickerKey, true);
        for (const type of ["mousedown", "click", "keydown"]) modalElement.removeEventListener(type, intercept, true);
        closePicker(false);
      };
    }
    function create(options) {
      const { title, subtitle, bodyHtml, backdropPath, backdropUrl, onSave, onClose, buttonText, loading = false } = options;
      const modalElement = document2.createElement("div");
      askedFor.set(modalElement, saves);
      modalElement.className = "jellyseerr-season-modal focuscontainer";
      modalElement.setAttribute("role", "dialog");
      modalElement.setAttribute("aria-modal", "true");
      modalElement.setAttribute("aria-labelledby", "jellyseerr-modal-title");
      modalElement.setAttribute("tabindex", "-1");
      let backdropImage;
      if (backdropUrl) backdropImage = `url('${backdropUrl.replace(/['"\\\s]/g, (c) => c === "'" ? "%27" : encodeURIComponent(c))}')`;
      else if (isSafeTmdbImagePath(backdropPath)) backdropImage = `url('${tmdbImage("w1280", backdropPath)}')`;
      else backdropImage = "linear-gradient(45deg, #3b82f6, #8b5cf6)";
      const contentEl = document2.createElement("div");
      contentEl.className = "jellyseerr-season-content";
      contentEl.setAttribute("role", "document");
      const headerEl = document2.createElement("div");
      headerEl.className = "jellyseerr-season-header";
      headerEl.style.cssText = `background-image: ${backdropImage}; background-size: cover; background-position: center;`;
      const titleEl = document2.createElement("div");
      titleEl.id = "jellyseerr-modal-title";
      titleEl.className = "jellyseerr-season-title";
      titleEl.textContent = title;
      const subtitleEl = document2.createElement("div");
      subtitleEl.className = "jellyseerr-season-subtitle";
      subtitleEl.textContent = subtitle;
      headerEl.append(titleEl, subtitleEl);
      const bodyEl = document2.createElement("div");
      bodyEl.className = "jellyseerr-modal-body";
      bodyEl.style.cssText = "padding: 24px; max-height: calc(80vh - 200px); overflow-y: auto;";
      bodyEl.innerHTML = loading ? LOADING_ROWS : bodyHtml;
      if (loading) modalElement.setAttribute("aria-busy", "true");
      const footerEl = document2.createElement("div");
      footerEl.className = "jellyseerr-modal-footer";
      const cancelBtn = document2.createElement("button");
      cancelBtn.className = "jellyseerr-modal-button jellyseerr-modal-button-secondary";
      cancelBtn.setAttribute("aria-label", JE.t("jellyseerr_modal_cancel"));
      cancelBtn.textContent = JE.t("jellyseerr_modal_cancel");
      const primaryBtn = document2.createElement("button");
      primaryBtn.className = "jellyseerr-modal-button jellyseerr-modal-button-primary";
      const primaryLabel = buttonText || JE.t("jellyseerr_modal_request");
      primaryBtn.setAttribute("aria-label", primaryLabel);
      primaryBtn.textContent = primaryLabel;
      primaryBtn.disabled = loading;
      footerEl.append(cancelBtn);
      if (onSave) footerEl.append(primaryBtn);
      contentEl.append(headerEl, bodyEl, footerEl);
      modalElement.appendChild(contentEl);
      const handleKeydown = (event) => {
        if (!ownsHistory()) return;
        if (isTvBackKey(event)) {
          event.preventDefault();
          event.stopPropagation();
          JE.core?.ui?.swallowTvBack?.();
          close();
          return;
        }
        if (event.key !== "Tab") return;
        const focusable = Array.from(modalElement.querySelectorAll(FOCUSABLE_TRAP));
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!first || !last) return;
        if (event.shiftKey) {
          if (document2.activeElement === first || document2.activeElement === modalElement) {
            event.preventDefault();
            last.focus();
          }
        } else if (document2.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      };
      const disposePicker = JE.core?.ui?.isTvLayout?.() ? enableTvSelectPicker(modalElement, bodyEl) : () => {
      };
      let isClosing = false;
      let shown = false;
      let restoreFocus = null;
      let token = String(Date.now()) + ":" + String(++nextModal);
      let openedUrl = "";
      const ownsHistory = () => shown && historyToken() === token && window2.location.href === openedUrl;
      const dismiss = (restoreHistory) => {
        if (isClosing) return;
        isClosing = true;
        openDialogs.delete(modalElement);
        disposePicker();
        if (typeof onClose === "function") {
          try {
            onClose();
          } catch (error) {
            console.error(LOG + " onClose handler failed:", error);
          }
        }
        for (const step of STEPS) window2.removeEventListener(step, onHistoryChange);
        document2.removeEventListener("keydown", handleKeydown);
        modalElement.classList.remove("show");
        modalElement.setAttribute("aria-hidden", "true");
        if (!document2.querySelector('.jellyseerr-season-modal:not([aria-hidden="true"])')) {
          document2.body.classList.remove("jellyseerr-modal-is-open");
        }
        restoreFocus?.();
        window2.setTimeout(() => modalElement.remove(), 300);
        if (restoreHistory && shown) {
          if (ownsHistory()) window2.history.back();
          else retiredEntries.set(token, openedUrl);
        }
      };
      const close = () => dismiss(true);
      const leave = () => {
        retiredEntries.set(token, openedUrl);
        dismiss(false);
      };
      const onHistoryChange = (event) => {
        const state = "state" in event ? event.state : null;
        if (!export23(state) || state[historyKey] !== token || !ownsHistory()) dismiss(false);
      };
      const handOver = () => {
        if (!shown || isClosing) return null;
        isClosing = true;
        openDialogs.delete(modalElement);
        disposePicker();
        for (const step of STEPS) window2.removeEventListener(step, onHistoryChange);
        document2.removeEventListener("keydown", handleKeydown);
        const keyed = document2.activeElement === document2.body || modalElement.contains(document2.activeElement);
        modalElement.remove();
        return { token, openedUrl, restoreFocus, keyed };
      };
      if (loading) handOvers.set(modalElement, handOver);
      const focusFirst = () => {
        const first = loading ? null : modalElement.querySelector(FOCUSABLE_FIRST);
        if (first instanceof HTMLElement) first.focus();
        else modalElement.focus();
      };
      const show = (standIn) => {
        if (shown || isClosing) return;
        const place = standIn ? handOvers.get(standIn.modalElement)?.() : null;
        if (standIn) askedFor.set(modalElement, askedFor.get(standIn.modalElement) ?? saves);
        shown = true;
        openDialogs.set(modalElement, { leave, close });
        if (place) {
          ({ token, openedUrl, restoreFocus } = place);
          modalElement.classList.add("show");
          document2.body.appendChild(modalElement);
          for (const step of STEPS) window2.addEventListener(step, onHistoryChange);
          document2.addEventListener("keydown", handleKeydown);
          if (place.keyed) focusFirst();
          return;
        }
        pressOnce();
        openedUrl = window2.location.href;
        restoreFocus = JE.core?.ui?.rememberFocus?.((opener) => opener.closest(".jellyseerr-card")?.querySelector(".jellyseerr-poster-image") ?? opener.closest(".je-more-info-modal")?.querySelector(".modal-close")) ?? null;
        for (const closing of Array.from(document2.querySelectorAll('.jellyseerr-season-modal[aria-hidden="true"]'))) closing.remove();
        document2.body.appendChild(modalElement);
        document2.body.classList.add("jellyseerr-modal-is-open");
        const previous = window2.history.state;
        window2.history.pushState({ ...export23(previous) ? previous : {}, [historyKey]: token }, "", openedUrl);
        for (const step of STEPS) window2.addEventListener(step, onHistoryChange);
        document2.addEventListener("keydown", handleKeydown);
        window2.setTimeout(() => {
          if (isClosing || !modalElement.isConnected) return;
          modalElement.classList.add("show");
          focusFirst();
        }, 10);
      };
      cancelBtn.addEventListener("click", close);
      modalElement.addEventListener("click", (event) => {
        if (event.target === modalElement) close();
      });
      primaryBtn.addEventListener("click", () => {
        void onSave?.(modalElement, primaryBtn, close);
      });
      return { modalElement, show, close };
    }
    function createAdvancedOptionsHTML(idPrefix, { showUser = false, isAnime = false } = {}) {
      const id = escapeHtml(idPrefix);
      return `
            <div class="jellyseerr-advanced-options">
                <h3>${JE.t("jellyseerr_advanced_options")}</h3>
                <div class="jellyseerr-form-row">
                    <div class="jellyseerr-form-group">
                        <label for="${id}-server">${JE.t("jellyseerr_server_select")}</label>
                        <select is="emby-select" id="${id}-server" class="emby-select"></select>
                    </div>
                </div>
                <div class="jellyseerr-form-row">
                    <div class="jellyseerr-form-group">
                        <label for="${id}-quality">${JE.t("jellyseerr_quality_select")}</label>
                        <select is="emby-select" id="${id}-quality" class="emby-select"></select>
                    </div>
                    <div class="jellyseerr-form-group">
                        <label for="${id}-folder">${JE.t("jellyseerr_folder_select")}</label>
                        <select is="emby-select" id="${id}-folder" class="emby-select"></select>
                    </div>
                </div>
                <div class="jellyseerr-form-row jellyseerr-tags-group" id="${id}-tags-group" hidden>
                    <div class="jellyseerr-form-group">
                        <label>${JE.t("jellyseerr_tags_select")}</label>
                        <div class="jellyseerr-tag-list" id="${id}-tags" role="group"></div>
                    </div>
                </div>
                ${showUser ? `<div class="jellyseerr-form-row">
                    <div class="jellyseerr-form-group">
                        <label for="${id}-user">${JE.t("jellyseerr_request_as")}</label>
                        <select is="emby-select" id="${id}-user" class="emby-select"></select>
                    </div>
                </div>` : ""}
                ${isAnime ? `<p class="jellyseerr-anime-notice">${escapeHtml(JE.t("jellyseerr_anime_series_notice"))}</p>` : ""}
            </div>
        `;
    }
    function populateAdvancedOptions(modalElement, value, idPrefix, is4k, former, { isAnime = false } = {}) {
      const data = value === null ? { ...export1(value), moreUsers: true } : export1(value);
      const there = !former || !("server" in former) || !!former.server && former.server === whichServer(data, former.serverId);
      const preset = there ? former : { userId: former.userId, requestedFor: former.requestedFor };
      if (!/^[A-Za-z0-9_-]+$/.test(idPrefix)) return;
      filled.get(modalElement)?.stop.abort();
      const stop = new AbortController();
      if (idPrefix === "movie" || idPrefix === "tv") {
        const first = !filled.has(modalElement);
        filled.set(modalElement, { kind: idPrefix, is4k, isAnime, data, stop });
        dropForbidden(modalElement, idPrefix);
        if (first && askedFor.get(modalElement) !== saves) void refill(modalElement, idPrefix);
        if (!modalElement.querySelector(".jellyseerr-advanced-options")) {
          if (preset?.requestedFor && openDialogs.has(modalElement)) sayYourself(preset.requestedFor.name);
          return;
        }
      }
      let attempts = 0;
      const maxAttempts = 50;
      const fill = () => {
        const find = (suffix) => {
          const element = modalElement.querySelector(`#${idPrefix}-${suffix}`);
          return element instanceof HTMLSelectElement ? element : null;
        };
        const serverSelect = find("server");
        const qualitySelect = find("quality");
        const folderSelect = find("folder");
        if (!serverSelect || !qualitySelect || !folderSelect) {
          attempts++;
          if (attempts > maxAttempts) {
            window2.clearInterval(interval);
            console.error(`${LOG} Could not find advanced options elements in modal after ${maxAttempts} attempts.`);
          }
          return;
        }
        window2.clearInterval(interval);
        serverSelect.innerHTML = `<option value=""${value === null ? ` data-${UNREAD_SERVER}="true"` : ""}>${JE.t("jellyseerr_server_placeholder")}</option>`;
        qualitySelect.innerHTML = `<option value="">${JE.t("jellyseerr_quality_placeholder")}</option>`;
        folderSelect.innerHTML = `<option value="">${JE.t("jellyseerr_folder_placeholder")}</option>`;
        const modeServers = is4k === void 0 ? data.servers : data.servers.filter((server) => !!server.is4k === !!is4k);
        const sorted = [...modeServers.length ? modeServers : data.servers].sort((a, b) => (a.name || "").localeCompare(b.name || ""));
        for (const server of sorted) {
          const option = document2.createElement("option");
          option.value = String(server.id);
          option.dataset.which = whichServer(data, server.id) ?? "";
          option.dataset.seerr = data.seerr ?? "";
          option.textContent = server.name || `${JE.t("common_server")} ${server.id}`;
          const chosen = preset?.serverId !== void 0 ? server.id === preset.serverId : !!server.isDefault && (is4k === void 0 || !!server.is4k === !!is4k);
          if (chosen) option.selected = true;
          const own = !preset || filled.has(modalElement) || (preset.serverId === void 0 ? chosen || preset.profileId === void 0 && !preset.rootFolder && !preset.tags?.length : preset.serverId === server.id);
          if (server.unread && own) option.dataset[UNREAD_SERVER] = "true";
          serverSelect.appendChild(option);
        }
        const userSelect = find("user");
        if (userSelect) {
          const from = filled.get(modalElement);
          let meant = preset;
          let people = [], awaited, showPeople, said = "";
          const list = (users, whole, text = said) => {
            const before = people[userSelect.selectedIndex], former2 = awaited, { userId, requestedFor } = meant ?? {};
            const there2 = people.filter((user) => user !== former2), ids = new Set(there2.map((user) => user.id));
            const all = [...there2, ...users.filter((user) => !ids.has(user.id))];
            const known = from && requestedFor ? samePerson(requestedFor, userId, all) : all.find((user) => user.id === userId);
            const you = byAccount(host.apiClient()?.getCurrentUserId?.(), all) ?? all.find((user) => user.id === data.currentUserId && !user.jellyfinUserId);
            const gone = from && requestedFor && !requestedFor.jellyfinUserId && all.some((user) => user.id === userId || !user.jellyfinUserId && userLabel(user) === requestedFor.name);
            awaited = known || whole || gone || !requestedFor || userId === void 0 ? void 0 : former2 ?? { id: userId, displayName: requestedFor.name, jellyfinUserId: requestedFor.jellyfinUserId };
            const first = awaited ?? (former2 && known), next = first ? [first, ...all.filter((user) => user !== first)] : all;
            if (!showPeople || former2 && !first) {
              userSelect.textContent = "";
              people = [];
              showPeople = buildUserPicker(document2, JE, host.apiClient(), userSelect);
            }
            next.forEach((user, at) => {
              if (user === people[at]) return;
              const option = people[at] && userSelect.options[at] || userSelect.appendChild(document2.createElement("option"));
              option.value = String(user.id);
              option.textContent = userLabel(user);
              if (from) option.dataset.account = user.jellyfinUserId ?? "";
              if (from) option.dataset.seerr = (user === awaited ? requestedFor?.seerr : data.seerr) ?? "";
              if (user === you && from) option.dataset[YOURSELF] = "true";
            });
            people = next;
            const chosen = before && before !== former2 ? before : first ?? known ?? (from || userId === void 0 ? you : void 0);
            userSelect.selectedIndex = chosen ? people.indexOf(chosen) : -1;
            showPeople(people, said = text);
            if (!requestedFor || known || awaited || before !== former2 || !openDialogs.has(modalElement)) return;
            if (from) {
              meant = null;
              sayYourself(requestedFor.name, NOT_FOUND);
            } else JE.toast?.(JE.t("jellyseerr_err_request_as_unknown"), 8e3, { failed: true });
          };
          if (from) from.yourself = () => {
            meant = null;
            userSelect.selectedIndex = -1;
            list([], false);
          };
          list(data.users, !data.moreUsers, data.moreUsers ? JE.t("discovery_filter_loading") : "");
          if (data.moreUsers) void JE.jellyseerrAPI?.fetchRequestableUsers?.().then(({ users, whole }) => {
            if (!stop.signal.aborted && userSelect.isConnected && openDialogs.has(modalElement)) list(users, whole, whole ? "" : JE.t("jellyseerr_request_as_incomplete"));
          }, () => void 0);
        } else if (preset?.requestedFor && filled.has(modalElement) && openDialogs.has(modalElement)) sayYourself(preset.requestedFor.name);
        const tagsGroup = modalElement.querySelector(`#${idPrefix}-tags-group`);
        const tagsBox = modalElement.querySelector(`#${idPrefix}-tags`);
        const renderTags = (server, selected) => {
          if (!(tagsGroup instanceof HTMLElement) || !(tagsBox instanceof HTMLElement)) return;
          const tags = server?.tags ?? [];
          tagsGroup.hidden = tags.length === 0;
          buildTagPicker(document2, JE, tagsBox, tags, selected);
        };
        let usePreset = !!preset;
        const updateServerDependentOptions = () => {
          const selected = data.servers.find((server) => String(server.id) === serverSelect.value);
          qualitySelect.innerHTML = `<option value="">${JE.t("jellyseerr_quality_placeholder")}</option>`;
          folderSelect.innerHTML = `<option value="">${JE.t("jellyseerr_folder_placeholder")}</option>`;
          const fromPreset = usePreset ? preset : void 0;
          usePreset = false;
          const defaults = selected && serverDefaults(selected, isAnime);
          renderTags(selected, fromPreset?.tags ?? defaults?.tags ?? []);
          if (!selected || !defaults) return;
          if (selected.unread) {
            if (openDialogs.has(modalElement)) JE.toast?.(JE.t("jellyseerr_err_load_server_options"), 3e3, { failed: true });
            return;
          }
          for (const profile of selected.qualityProfiles) {
            const option = document2.createElement("option");
            option.value = String(profile.id);
            option.textContent = profile.name || `${JE.t("jellyseerr_quality_select")} ${profile.id}`;
            if (profile.id === (fromPreset?.profileId ?? defaults.profileId)) option.selected = true;
            qualitySelect.appendChild(option);
          }
          for (const [place, folder] of selected.rootFolders.entries()) {
            const option = document2.createElement("option");
            option.value = folder.path;
            option.textContent = formatFolderLabel(/^#\d+$/.test(folder.path) ? `${JE.t("jellyseerr_folder_select")} ${place + 1}` : folder.path, folder);
            if (folder.path === (fromPreset?.rootFolder || defaults.rootFolder)) option.selected = true;
            folderSelect.appendChild(option);
          }
        };
        serverSelect.addEventListener("change", updateServerDependentOptions, { signal: stop.signal });
        updateServerDependentOptions();
      };
      const interval = window2.setInterval(fill, 100);
      fill();
    }
    const modal = {
      create,
      createAdvancedOptionsHTML,
      populateAdvancedOptions,
      readAdvancedOptions,
      isAnimeMedia,
      sayOwnRequest: (name) => {
        sayYourself(name, JE.pluginConfig?.JellyseerrShowAdvanced ? "jellyseerr_request_as_not_allowed" : "jellyseerr_request_as_off");
      },
      autoApproveNoticeHTML: (mediaType, is4k) => autoApproveNotice(JE, escapeHtml, mediaType, is4k),
      ensureLoaded: () => Promise.resolve()
    };
    JE.jellyseerrModal = modal;
  }

  // client/src/features/seerr/core/modal-entry.ts
  installModal(seerrCoreHost());
})();
})();
//# sourceMappingURL=modal.js.map
