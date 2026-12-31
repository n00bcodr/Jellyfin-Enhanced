(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }

  // client/src/features/chrome/host.ts
  function chromeContext(JE2, facades) {
    return featureContext("chrome", JE2, { facades });
  }
  function chromeBridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize before chrome modules");
    return host.JellyfinEnhanced;
  }
  function hostClient() {
    const host = window;
    return host.ApiClient;
  }
  function idString(value) {
    return typeof value === "string" && value.length > 0 ? value : null;
  }
  function readClientIdentity(client) {
    let userId = null;
    let serverId = null;
    try {
      userId = idString(client?.getCurrentUserId?.());
    } catch {
    }
    try {
      const raw = client?.serverId;
      serverId = idString(typeof raw === "function" ? raw.call(client) : raw) || idString(client?._serverInfo?.Id);
    } catch {
    }
    return { userId, serverId };
  }
  function captureIdentity(session, client) {
    const live = readClientIdentity(client);
    let epoch = null;
    try {
      epoch = typeof session?.getEpoch === "function" ? session.getEpoch() : null;
    } catch {
      epoch = null;
    }
    const read = (get) => {
      try {
        return idString(get());
      } catch {
        return null;
      }
    };
    const token = read(() => client?.accessToken?.());
    const root = read(() => client?.getUrl?.("/"));
    return {
      userId: live.userId,
      serverId: live.serverId,
      epoch,
      client,
      credentialsCurrent: () => read(() => client?.accessToken?.()) === token && read(() => client?.getUrl?.("/")) === root
    };
  }
  function isSameIdentity(owner, current) {
    return owner.client === current.client && owner.credentialsCurrent() && current.credentialsCurrent() && owner.userId === current.userId && owner.serverId === current.serverId && owner.epoch === current.epoch;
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

  // client/src/features/chrome/active-streams.css
  var active_streams_default = '\n#je-active-streams {\n  position: relative;\n  overflow: visible;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  width: 40px;\n  height: 40px;\n  flex-shrink: 0;\n}\n#je-active-streams.je-as-in-osd {\n  width: 48px;\n  height: 48px;\n  color: inherit;\n  background: none;\n  border: 0;\n  cursor: pointer;\n}\n#je-active-streams .je-as-icon {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  font-size: 24px;\n  transition: color 0.3s;\n}\n#je-active-streams .je-as-sup {\n  position: absolute;\n  top: 2px;\n  right: 2px;\n  min-width: 12px;\n  padding: 0;\n  font-size: 11px;\n  font-weight: 700;\n  line-height: 1.1;\n  letter-spacing: -0.15px;\n  pointer-events: none;\n  text-align: center;\n  white-space: nowrap;\n  transition: color 0.3s;\n}\n#je-active-streams .je-as-sup:empty { display: none; }\n#je-active-streams.je-as-active .je-as-icon,\n#je-active-streams.je-as-active .je-as-sup { color: var(--je-as-accent, #00a4dc); }\n#je-active-streams.je-as-err .je-as-icon   { color: #b91c1c; }\n#je-active-streams.je-as-err .je-as-sup    { color: #991b1b; }\n\n/* Panel */\n#je-active-streams-panel {\n  position: fixed;\n  right: 12px;\n  width: 360px;\n  max-width: calc(100vw - 16px);\n  max-height: calc(100vh - 72px);\n  overflow-y: auto;\n  background: rgba(18,18,18,0.97);\n  border: 1px solid rgba(255,255,255,0.12);\n  border-radius: 10px;\n  box-shadow: 0 8px 32px rgba(0,0,0,0.7);\n  z-index: 9999;\n  padding: 12px;\n  display: none;\n  flex-direction: column;\n  gap: 10px;\n  box-sizing: border-box;\n}\n#je-active-streams-panel.je-as-panel-open { display: flex; }\n#je-active-streams-panel:focus { outline: none; }\n[dir="rtl"] #je-active-streams-panel { right: auto; left: 12px; }\n\n.je-as-panel-header {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  padding-bottom: 8px;\n  border-bottom: 1px solid rgba(255,255,255,0.08);\n}\n.je-as-panel-title {\n  font-size: 13px;\n  font-weight: 600;\n  color: rgba(255,255,255,0.85);\n  letter-spacing: 0.3px;\n}\n.je-as-panel-close {\n  background: none;\n  border: none;\n  color: rgba(255,255,255,0.4);\n  cursor: pointer;\n  font-size: 18px;\n  line-height: 1;\n  padding: 0;\n  display: flex;\n  align-items: center;\n}\n.je-as-panel-close:hover { color: rgba(255,255,255,0.8); }\n.je-as-panel-empty {\n  font-size: 13px;\n  color: rgba(255,255,255,0.35);\n  text-align: center;\n  padding: 20px 0;\n}\n\n/* Session card */\n.je-as-card {\n  background: rgba(255,255,255,0.07);\n  border: 1px solid rgba(255,255,255,0.1);\n  border-radius: 8px;\n  padding: 10px 12px;\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n}\n.je-as-card-top {\n  display: flex;\n  align-items: flex-start;\n  justify-content: space-between;\n  gap: 8px;\n}\n.je-as-card-info { flex: 1; min-width: 0; }\n.je-as-card-title {\n  font-size: 13px;\n  font-weight: 600;\n  color: rgba(255,255,255,0.9);\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;\n}\n.je-as-card-subtitle {\n  font-size: 11px;\n  color: rgba(255,255,255,0.45);\n  margin-top: 1px;\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;\n}\n.je-as-state {\n  font-size: 10px;\n  font-weight: 600;\n  padding: 2px 7px;\n  border-radius: 4px;\n  flex-shrink: 0;\n  letter-spacing: 0.4px;\n  text-transform: uppercase;\n}\n.je-as-state-playing { background: rgba(29,78,216,0.25); color: #93c5fd; }\n.je-as-state-paused  { background: rgba(255,255,255,0.08); color: rgba(255,255,255,0.4); }\n\n/* Progress */\n.je-as-progress-row {\n  display: flex;\n  align-items: center;\n  gap: 7px;\n}\n.je-as-progress-bar {\n  flex: 1;\n  height: 6px;\n  background: rgba(255,255,255,0.1);\n  border-radius: 3px;\n  overflow: hidden;\n}\n.je-as-progress-fill {\n  position: relative;\n  z-index: 1;\n  height: 100%;\n  background: var(--je-as-accent, #00a4dc);\n  forced-color-adjust: none;\n  border-radius: 3px;\n  transition: width 0.4s;\n}\n.je-as-progress-time {\n  font-size: 10px;\n  color: rgba(255,255,255,0.35);\n  white-space: nowrap;\n}\n\n/* Badges */\n.je-as-badges {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 5px;\n  margin-top: 2px;\n}\n.je-as-badge {\n  font-size: 10px;\n  font-weight: 600;\n  padding: 2px 6px;\n  border-radius: 4px;\n  letter-spacing: 0.3px;\n}\n.je-as-badge-direct    { background: rgba(16,185,129,0.15); color: #6ee7b7; }\n.je-as-badge-stream    { background: rgba(56,189,248,0.15); color: #7dd3fc; }\n.je-as-badge-transcode { background: rgba(245,158,11,0.15); color: #fcd34d; }\n.je-as-badge-neutral   { background: rgba(255,255,255,0.07); color: rgba(255,255,255,0.45); }\n.je-as-badge-reason    { background: rgba(239,68,68,0.12); color: #fca5a5; font-style: italic; }\n\n/* User row */\n.je-as-user {\n  font-size: 11px;\n  color: rgba(255,255,255,0.35);\n  display: flex;\n  align-items: center;\n  gap: 4px;\n}\n.je-as-user .material-icons { font-size: 13px; opacity: 0.5; }\n.je-as-avatar {\n  width: 20px;\n  height: 20px;\n  border-radius: 50%;\n  object-fit: cover;\n  flex-shrink: 0;\n}\n\n/* Panel open animation */\n@keyframes je-as-fadein {\n  from { opacity: 0; transform: translateY(-6px); }\n  to   { opacity: 1; transform: translateY(0); }\n}\n#je-active-streams-panel.je-as-panel-open {\n  animation: je-as-fadein 150ms ease forwards;\n}\n\n@media (max-width: 400px) {\n  #je-active-streams-panel {\n    right: 8px;\n    left: 8px;\n    width: auto;\n  }\n}\n\n/* Poster thumbnail */\n.je-as-card-with-poster {\n  flex-direction: row !important;\n  align-items: flex-start;\n  gap: 10px !important;\n}\n.je-as-poster {\n  width: 40px;\n  height: 60px;\n  border-radius: 4px;\n  object-fit: cover;\n  flex-shrink: 0;\n  background: rgba(255,255,255,0.06);\n}\n.je-as-poster-placeholder {\n  width: 40px;\n  height: 60px;\n  border-radius: 4px;\n  background: rgba(255,255,255,0.06);\n  flex-shrink: 0;\n}\n.je-as-card-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }\n\n/* Clickable title */\n.je-as-card-title-link {\n  cursor: pointer;\n  text-decoration: none;\n  color: inherit;\n}\n.je-as-card-title-link:hover { text-decoration: underline; }\n\n/* Transcode buffer behind the progress bar */\n.je-as-progress-bar { position: relative; }\n.je-as-transcode-fill {\n  position: absolute;\n  top: 0; left: 0;\n  z-index: 0;\n  height: 100%;\n  background: rgba(245,158,11,0.8);\n  border-radius: 3px;\n  transition: width 0.4s;\n}\n\n/* Last updated footer */\n.je-as-panel-footer {\n  font-size: 10px;\n  color: rgba(255,255,255,0.45);\n  text-align: right;\n  padding-top: 6px;\n  border-top: 1px solid rgba(255,255,255,0.08);\n  margin-top: 2px;\n}\n\n/* Refresh button */\n.je-as-refresh-btn {\n  background: none;\n  border: none;\n  color: rgba(255,255,255,0.4);\n  cursor: pointer;\n  font-size: 18px;\n  line-height: 1;\n  padding: 0;\n  display: flex;\n  align-items: center;\n  margin-right: 4px;\n  transition: color 0.2s;\n}\n.je-as-refresh-btn:hover { color: rgba(255,255,255,0.8); }\n.je-as-refresh-btn.je-as-refreshing { animation: je-as-spin 0.6s linear; }\n@keyframes je-as-spin {\n  from { transform: rotate(0deg); }\n  to   { transform: rotate(360deg); }\n}\n\n/* ── Broadcast button ──────────────────────────────────────────────────── */\n.je-as-broadcast-btn {\n  background: none;\n  border: none;\n  color: rgba(255,255,255,0.4);\n  cursor: pointer;\n  font-size: 18px;\n  line-height: 1;\n  padding: 0;\n  display: flex;\n  align-items: center;\n  margin-right: 4px;\n  transition: color 0.2s;\n}\n.je-as-broadcast-btn:hover { color: var(--je-as-accent, #00a4dc); }\n.je-as-broadcast-btn.je-as-broadcast-active { color: var(--je-as-accent, #00a4dc); }\n\n/* ── Broadcast compose form ────────────────────────────────────────────── */\n.je-as-broadcast-form {\n  display: none;\n  flex-direction: column;\n  gap: 6px;\n  padding: 10px 0 4px;\n  border-bottom: 1px solid rgba(255,255,255,0.08);\n  animation: je-as-fadein 150ms ease forwards;\n}\n.je-as-broadcast-form.je-as-broadcast-form-open {\n  display: flex;\n}\n.je-as-broadcast-input,\n.je-as-broadcast-textarea {\n  background: rgba(255,255,255,0.07);\n  border: 1px solid rgba(255,255,255,0.15);\n  border-radius: 6px;\n  color: #fff;\n  padding: 8px 10px;\n  font-size: 12px;\n  font-family: inherit;\n  outline: none;\n  width: 100%;\n  box-sizing: border-box;\n  transition: border-color 0.2s;\n}\n.je-as-broadcast-input:focus,\n.je-as-broadcast-textarea:focus {\n  border-color: var(--je-as-accent, #00a4dc);\n}\n.je-as-broadcast-input::placeholder,\n.je-as-broadcast-textarea::placeholder {\n  color: rgba(255,255,255,0.3);\n  font-style: italic;\n}\n.je-as-broadcast-textarea {\n  resize: vertical;\n  min-height: 72px;\n}\n.je-as-broadcast-field-label {\n  font-size: 11px;\n  font-weight: 600;\n  color: rgba(255,255,255,0.65);\n  letter-spacing: 0.3px;\n  text-transform: uppercase;\n  margin-bottom: 2px;\n}\n\n.je-as-broadcast-timeout-row {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n}\n.je-as-broadcast-timeout-label {\n  font-size: 11px;\n  color: rgba(255,255,255,0.45);\n  white-space: nowrap;\n}\n.je-as-broadcast-timeout-input {\n  background: rgba(255,255,255,0.07);\n  border: 1px solid rgba(255,255,255,0.15);\n  border-radius: 6px;\n  color: #fff;\n  padding: 6px 8px;\n  font-size: 12px;\n  font-family: inherit;\n  outline: none;\n  width: 72px;\n  box-sizing: border-box;\n  transition: border-color 0.2s;\n}\n.je-as-broadcast-timeout-input:focus {\n  border-color: var(--je-as-accent, #00a4dc);\n}\n.je-as-broadcast-actions {\n  display: flex;\n  gap: 8px;\n  justify-content: flex-end;\n}\n.je-as-broadcast-send {\n  background: var(--je-as-accent, #00a4dc);\n  border: none;\n  border-radius: 6px;\n  color: #fff;\n  cursor: pointer;\n  font-size: 12px;\n  font-weight: 600;\n  padding: 6px 14px;\n  transition: opacity 0.2s;\n}\n.je-as-broadcast-send:hover { opacity: 0.85; }\n.je-as-broadcast-send[aria-disabled="true"] { opacity: 0.5; cursor: not-allowed; }\n.je-as-broadcast-cancel {\n  background: rgba(255,255,255,0.08);\n  border: 1px solid rgba(255,255,255,0.15);\n  border-radius: 6px;\n  color: rgba(255,255,255,0.7);\n  cursor: pointer;\n  font-size: 12px;\n  padding: 6px 12px;\n  transition: background 0.2s;\n}\n.je-as-broadcast-cancel:hover { background: rgba(255,255,255,0.14); }\n.je-as-broadcast-result {\n  font-size: 11px;\n  padding: 5px 8px;\n  border-radius: 5px;\n  display: none;\n}\n.je-as-broadcast-result.je-as-broadcast-ok {\n  display: block;\n  background: rgba(16,185,129,0.15);\n  color: #6ee7b7;\n}\n.je-as-broadcast-result.je-as-broadcast-err {\n  display: block;\n  background: rgba(239,68,68,0.12);\n  color: #fca5a5;\n}\n.je-as-broadcast-field-note {\n  font-size: 10px;\n  color: rgba(255,193,7,0.8);\n  line-height: 1.4;\n  padding: 3px 0 1px;\n}';

  // client/src/features/chrome/active-streams-styles.ts
  var ACTIVE_STREAMS_CSS = active_streams_default;

  // client/src/features/shared/dom.ts
  function createCustomElement(tag, is) {
    const create = document.createElement;
    const element = create.call(document, tag, is);
    if (element.getAttribute("is") !== is) element.setAttribute("is", is);
    return element;
  }

  // client/src/features/shared/host.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize first");
    return host.JellyfinEnhanced;
  }

  // client/src/features/shared/date-locale.ts
  var dateLocale = () => bridge().core?.mediaLanguage?.dateLocale?.();

  // client/src/features/shared/header-button.ts
  var headerButton = (JE2, id) => document.getElementById(id) ?? JE2.headerActions?.find?.(id) ?? null;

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

  // client/src/features/shared/modal-focus.ts
  var CONTROLS = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]';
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

  // client/src/features/shared/open-title.ts
  function openItem(id) {
    const host = window, router = host.Emby?.Page, at = router?.lastPath ?? "";
    const still = at.startsWith("/details?") && new URLSearchParams(at.slice(9)).get("id") === id && at !== window.location.hash.slice(1);
    if (still) window.location.hash = `#!${at}`;
    else void router?.showItem?.(id);
  }

  // client/src/core/ui/keep-place.ts
  var DIALOGS = '.dialogContainer .dialog, .dialog.opened, [role="dialog"], [aria-modal="true"], .actionSheet, #jellyfin-enhanced-panel';

  // client/src/features/chrome/active-streams-text.ts
  function ticksToTime(ticks) {
    if (!ticks) return "0:00";
    const total = Math.floor(ticks / 1e7);
    const h = Math.floor(total / 3600);
    const m = Math.floor(total % 3600 / 60);
    const s = total % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    return `${m}:${String(s).padStart(2, "0")}`;
  }
  var bitrate = (bits) => {
    const kbps = Math.round(bits / 1e3);
    return kbps >= 1e3 ? `${(kbps / 1e3).toFixed(1)} Mbps` : `${kbps} kbps`;
  };
  function sessionBadges(session, t) {
    const badges = [];
    const ts = session.TranscodingInfo;
    const ps = session.PlayState || {};
    if (ts && ts.IsVideoDirect === false) {
      badges.push({ label: t("pi_transcoding"), cls: "je-as-badge-transcode" });
      if (ts.VideoCodec) badges.push({ label: ts.VideoCodec.toUpperCase(), cls: "je-as-badge-neutral" });
      if (ts.AudioCodec) badges.push({ label: ts.AudioCodec.toUpperCase(), cls: "je-as-badge-neutral" });
      if (ts.Bitrate) badges.push({ label: bitrate(ts.Bitrate), cls: "je-as-badge-neutral" });
      if (ts.Width && ts.Height) badges.push({ label: `${ts.Width}×${ts.Height}`, cls: "je-as-badge-neutral" });
      if (ts.Framerate) badges.push({ label: `${Math.round(ts.Framerate)}fps`, cls: "je-as-badge-neutral" });
    } else {
      if (ps.PlayMethod === "DirectStream") badges.push({ label: t("activity_direct_stream"), cls: "je-as-badge-stream" });
      else badges.push({ label: t("activity_direct_play"), cls: "je-as-badge-direct" });
      const stream = session.NowPlayingItem?.MediaStreams?.find((s) => s.Type === "Video");
      if (stream?.Codec) badges.push({ label: stream.Codec.toUpperCase(), cls: "je-as-badge-neutral" });
      if (stream?.BitRate) badges.push({ label: bitrate(stream.BitRate), cls: "je-as-badge-neutral" });
    }
    if (ps.PlayMethod === "Transcode" && ts?.TranscodeReasons?.length) {
      const streams2 = session.NowPlayingItem?.MediaStreams || [];
      for (const raw of ts.TranscodeReasons) {
        badges.push({ label: raw.replace(/([A-Z])/g, " $1").trim(), cls: "je-as-badge-reason" });
        const pair = raw === "AudioCodecNotSupported" ? [streams2.find((s) => s.Type === "Audio")?.Codec, ts.AudioCodec] : raw === "VideoCodecNotSupported" ? [streams2.find((s) => s.Type === "Video")?.Codec, ts.VideoCodec] : null;
        const [source, target] = pair ?? [];
        if (source && target && source.toLowerCase() !== target.toLowerCase()) {
          badges.push({ label: `${source.toUpperCase()} → ${target.toUpperCase()}`, cls: "je-as-badge-reason" });
        }
      }
    }
    return badges;
  }
  function counterState(sessions, t) {
    const playing = sessions.filter((s) => s.NowPlayingItem && !s.PlayState?.IsPaused);
    const paused = sessions.filter((s) => s.NowPlayingItem && s.PlayState?.IsPaused);
    const total = playing.length + paused.length;
    if (total === 0) return { icon: "play_circle", sup: "", active: false, title: t("active_streams_none") };
    if (playing.length === 0) return { icon: "pause_circle", sup: `${total}`, active: true, title: t("active_streams_all_paused", { count: total }) };
    if (total === 1) return { icon: "person", sup: "1", active: true, title: countTitle(t("active_streams_count"), 1) };
    return { icon: "group", sup: `${total}`, active: true, title: paused.length ? t("active_streams_playing_paused", { playing: playing.length, paused: paused.length }) : t("active_streams_all_playing", { count: playing.length }) };
  }
  function countTitle(template, count) {
    const parts = template.split("|");
    const singular = parts[0] || "{count} Active Stream";
    const plural = parts[1] || parts[0] || "{count} Active Streams";
    return (count === 1 ? singular : plural).replace("{count}", String(count));
  }

  // client/src/features/chrome/typing.ts
  var TAKES_LETTERS = '[role="combobox"], [role="listbox"], [role="menu"], [role="menubar"], [role="tree"], [role="textbox"], [role="searchbox"]';
  function isTyping(focused = document.activeElement) {
    return ["INPUT", "TEXTAREA", "SELECT"].includes(focused?.tagName ?? "") || focused instanceof HTMLElement && focused.isContentEditable || !!focused?.closest(TAKES_LETTERS);
  }

  // client/src/features/chrome/active-streams.ts
  var LOG = "🪼 Jellyfin Enhanced:";
  var PREFETCHED_SESSIONS_MAX_AGE_MS = 5e3;
  var COUNT_FRESH_MS = 15e3;
  var PRESS_FRESH_MS = 2e3;
  var OVER_PANEL = `${DIALOGS}, .MuiModal-root`;
  var hasDialogOver = (panel) => [...document.querySelectorAll(OVER_PANEL)].some((el) => {
    if (el === panel || el.id === "pause-screen-overlay" || el.closest('.hide,[hidden],[aria-hidden="true"],.MuiModal-hidden,dialog:not([open])')) return false;
    const { display, visibility } = getComputedStyle(el);
    return display !== "none" && visibility !== "hidden";
  });
  var isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
  var str = (value) => typeof value === "string" ? value : void 0;
  var num = (value) => typeof value === "number" && Number.isFinite(value) ? value : void 0;
  var bool = (value) => typeof value === "boolean" ? value : void 0;
  function compact(value) {
    for (const key of Object.keys(value)) if (value[key] === void 0) delete value[key];
    return value;
  }
  function sub(value, decode) {
    return isRecord(value) ? compact(decode(value)) : void 0;
  }
  function decodeSession(value) {
    if (!isRecord(value)) return null;
    return compact({
      UserId: str(value.UserId),
      UserName: str(value.UserName),
      UserHasPrimaryImage: bool(value.UserHasPrimaryImage),
      Client: str(value.Client),
      DeviceName: str(value.DeviceName),
      RemoteEndPoint: str(value.RemoteEndPoint),
      NowPlayingItem: sub(value.NowPlayingItem, (item) => ({
        Id: str(item.Id),
        Name: str(item.Name),
        SeriesName: str(item.SeriesName),
        RunTimeTicks: num(item.RunTimeTicks),
        ProductionYear: num(item.ProductionYear),
        ParentIndexNumber: num(item.ParentIndexNumber),
        IndexNumber: num(item.IndexNumber),
        ImageTags: isRecord(item.ImageTags) ? Object.fromEntries(Object.entries(item.ImageTags).filter((entry) => typeof entry[1] === "string")) : void 0,
        SeriesId: str(item.SeriesId),
        SeriesPrimaryImageTag: str(item.SeriesPrimaryImageTag),
        MediaStreams: Array.isArray(item.MediaStreams) ? item.MediaStreams.filter(isRecord).map((stream) => compact({ Type: str(stream.Type), Codec: str(stream.Codec), BitRate: num(stream.BitRate) })) : void 0
      })),
      PlayState: sub(value.PlayState, (state) => ({ IsPaused: bool(state.IsPaused), PositionTicks: num(state.PositionTicks), PlayMethod: str(state.PlayMethod) })),
      TranscodingInfo: sub(value.TranscodingInfo, (info) => ({
        IsVideoDirect: bool(info.IsVideoDirect),
        VideoCodec: str(info.VideoCodec),
        AudioCodec: str(info.AudioCodec),
        Bitrate: num(info.Bitrate),
        CompletionPercentage: num(info.CompletionPercentage),
        TranscodeReasons: Array.isArray(info.TranscodeReasons) ? info.TranscodeReasons.filter((reason) => typeof reason === "string") : void 0,
        Width: num(info.Width),
        Height: num(info.Height),
        Framerate: num(info.Framerate)
      }))
    });
  }
  function decodeSessions(value) {
    if (!Array.isArray(value)) return null;
    return value.map(decodeSession).filter((session) => session !== null);
  }
  function decodeBroadcast(value) {
    if (!isRecord(value)) throw new Error("Invalid broadcast response");
    const sent = num(value.sent), skipped = num(value.skipped);
    if (sent === void 0 || skipped === void 0) throw new Error("Invalid broadcast response");
    const errors = Array.isArray(value.errors) ? value.errors.map(String) : [];
    return { sent, skipped, errors };
  }
  function createActiveStreams(JE2, readClient) {
    const host = window;
    let panelOpen = false;
    let leaveStep;
    let observer = null;
    let lifecycle = null;
    let outsideClickListener = null;
    let escapeListener = null;
    let lastUpdated = null;
    let last = null;
    let reading = null;
    let answers = 0;
    let drawnOn = null;
    let cards = /* @__PURE__ */ new Map();
    let broadcastFormOpen = false;
    let broadcastCollapseTimer = null;
    let generation = 0;
    let owner = null;
    let ownerIsAdmin = false;
    const t = (key, params) => JE2.t?.(key, params) ?? key;
    const currentIdentity = () => captureIdentity(JE2.session, readClient());
    const isAdmin = () => JE2.helpers?.isAdmin?.() === true;
    const isVisible = () => isAdmin() || JE2.pluginConfig?.ActiveStreamsAllUsers === true || JE2.activeStreamsAllowed === true;
    const ownerCurrent = () => owner !== null && isSameIdentity(owner, currentIdentity());
    function accentColor() {
      try {
        return JE2.themer?.getThemeVariables?.()?.primaryAccent || "#00a4dc";
      } catch {
        return "#00a4dc";
      }
    }
    const applyThemeVars = () => {
      document.documentElement.style.setProperty("--je-as-accent", accentColor());
    };
    function injectStyles() {
      if (document.getElementById("je-active-streams-styles")) return;
      const style = document.createElement("style");
      style.id = "je-active-streams-styles";
      style.textContent = ACTIVE_STREAMS_CSS;
      document.head.appendChild(style);
    }
    async function fetchSessions(usePrefetched) {
      if (usePrefetched) {
        const prefetched = decodeSessions(JE2.takePrefetched?.("ActiveStreamSessions", PREFETCHED_SESSIONS_MAX_AGE_MS));
        if (prefetched) return prefetched;
      }
      try {
        return decodeSessions(await JE2.core.api.plugin("/active-streams/sessions", { givesWay: !panelOpen, skipCache: true }));
      } catch {
        return null;
      }
    }
    function el(tag, className, text) {
      const element = document.createElement(tag);
      if (className) element.className = className;
      if (text !== void 0) element.textContent = text;
      return element;
    }
    function materialIcon(name, size) {
      const icon = el("span", "material-icons", name);
      icon.setAttribute("aria-hidden", "true");
      if (size) icon.style.fontSize = size;
      return icon;
    }
    function showItem(id) {
      try {
        if (host.Emby?.Page?.showItem) openItem(id);
        else window.location.hash = `#!/details?id=${id}`;
      } catch {
        window.location.hash = `#!/details?id=${id}`;
      }
    }
    function buildSessionCard(session, item) {
      const client = readClient();
      const title = item.SeriesName || item.Name || t("requests_unknown");
      const subtitle = item.SeriesName ? `S${String(item.ParentIndexNumber || 0).padStart(2, "0")}E${String(item.IndexNumber || 0).padStart(2, "0")} · ${item.Name}` : item.ProductionYear ? String(item.ProductionYear) : "";
      const card = el("div", "je-as-card je-as-card-with-poster");
      const placeholder = () => el("div", "je-as-poster-placeholder");
      const useSeries = !!(item.SeriesId && item.SeriesPrimaryImageTag);
      const posterId = useSeries ? item.SeriesId : item.Id;
      const posterTag = useSeries ? item.SeriesPrimaryImageTag : item.ImageTags?.Primary;
      if (posterTag && posterId && client) {
        const poster = el("img", "je-as-poster");
        poster.alt = "";
        poster.loading = "lazy";
        poster.src = client.getImageUrl(posterId, { type: "Primary", tag: posterTag, height: 120, quality: 80 });
        poster.addEventListener("error", () => {
          poster.replaceWith(placeholder());
        });
        card.appendChild(poster);
      } else {
        card.appendChild(placeholder());
      }
      const main = el("div", "je-as-card-main");
      const top = el("div", "je-as-card-top");
      const info = el("div", "je-as-card-info");
      const titleEl = el("div", "je-as-card-title");
      const itemId = item.Id;
      if (itemId && client) {
        const link = el("a", "je-as-card-title-link", title);
        link.href = "#";
        link.addEventListener("click", (event) => {
          event.preventDefault();
          closePanel(true);
          showItem(itemId);
        });
        titleEl.appendChild(link);
      } else {
        titleEl.textContent = title;
      }
      info.appendChild(titleEl);
      if (subtitle) info.appendChild(el("div", "je-as-card-subtitle", subtitle));
      top.appendChild(info);
      top.appendChild(el("span", "je-as-state"));
      main.appendChild(top);
      if (item.RunTimeTicks) {
        const progressRow = el("div", "je-as-progress-row");
        const bar = el("div", "je-as-progress-bar");
        bar.appendChild(el("div", "je-as-transcode-fill"));
        bar.appendChild(el("div", "je-as-progress-fill"));
        progressRow.appendChild(bar);
        progressRow.appendChild(el("span", "je-as-progress-time"));
        main.appendChild(progressRow);
      }
      main.appendChild(el("div", "je-as-badges"));
      const userRow = el("div", "je-as-user");
      if (session.UserId && session.UserHasPrimaryImage && client) {
        const img = el("img", "je-as-avatar");
        img.alt = "";
        img.src = client.getUrl("UserImage", { userId: session.UserId });
        const fallback = materialIcon("person");
        fallback.style.display = "none";
        img.addEventListener("error", () => {
          img.style.display = "none";
          fallback.style.display = "inline";
        });
        userRow.appendChild(img);
        userRow.appendChild(fallback);
      } else {
        userRow.appendChild(materialIcon("person"));
      }
      userRow.appendChild(el("span", void 0, [session.UserName, session.Client, session.DeviceName].filter(Boolean).join(" · ")));
      main.appendChild(userRow);
      if (session.RemoteEndPoint) {
        const ipRow = el("div", "je-as-user");
        ipRow.appendChild(materialIcon("router"));
        ipRow.appendChild(el("span", void 0, session.RemoteEndPoint));
        main.appendChild(ipRow);
      }
      card.appendChild(main);
      showState(card, session);
      return card;
    }
    function showState(card, session) {
      const { IsPaused: paused, PositionTicks: pos = 0 } = session.PlayState || {}, dur = session.NowPlayingItem?.RunTimeTicks || 0;
      const state = card.querySelector(".je-as-state");
      state?.classList.toggle("je-as-state-paused", !!paused);
      state?.classList.toggle("je-as-state-playing", !paused);
      setText(state, paused ? t("downloads_status_paused") : t("toast_playing"));
      const width = (selector, percent) => {
        const fill = card.querySelector(selector);
        if (fill) fill.style.width = `${Math.min(100, percent).toFixed(1)}%`;
      };
      width(".je-as-transcode-fill", session.TranscodingInfo?.CompletionPercentage ?? 0);
      width(".je-as-progress-fill", dur ? pos / dur * 100 : 0);
      setText(card.querySelector(".je-as-progress-time"), `${ticksToTime(pos)} / ${ticksToTime(dur)}`);
      const badges = sessionBadges(session, t).map((badge) => el("span", `je-as-badge ${badge.cls}`, badge.label)), row = card.querySelector(".je-as-badges");
      if (row && (row.childElementCount !== badges.length || badges.some((badge, index) => !badge.isEqualNode(row.children[index] ?? null)))) row.replaceChildren(...badges);
    }
    function renderPanel(sessions) {
      const panel = document.getElementById("je-active-streams-panel");
      if (!panel) return;
      const active = (sessions || []).filter((s) => s.NowPlayingItem);
      const titleEl = panel.querySelector(".je-as-panel-title");
      if (titleEl) {
        titleEl.textContent = sessions === null ? t("active_streams_unavailable") : active.length ? countTitle(t("active_streams_count"), active.length) : t("active_streams_none");
      }
      const body = panel.querySelector(".je-as-panel-body");
      if (!body) return;
      const focused = body.contains(document.activeElement);
      const note = (className, text) => ({ key: className + text, make: () => el("div", className, text) });
      const rows = sessions === null ? [note("je-as-panel-error", t("active_streams_load_failed"))] : !active.length ? [note("je-as-panel-empty", t("active_streams_none"))] : active.flatMap(({ PlayState: _state, TranscodingInfo: _transcoding, NowPlayingItem: item, ...person }, index) => {
        const session = active[index];
        if (!item || !session) return [];
        return [{ key: JSON.stringify([person, { ...item, MediaStreams: void 0 }]), make: () => buildSessionCard(session, item), touch: (card) => {
          showState(card, session);
        } }];
      });
      const places = [...cards.keys()], place = (row) => {
        const at = places.indexOf(row.key);
        return at < 0 ? places.length : at;
      };
      cards = drawRows(body, rows.sort((a, b) => place(a) - place(b)), cards);
      if (focused && !body.contains(document.activeElement)) focusWindow(JE2, panel);
      let footer = panel.querySelector(".je-as-panel-footer");
      if (!footer) {
        footer = el("div", "je-as-panel-footer");
        panel.appendChild(footer);
      }
      if (sessions === null) footer.textContent = lastUpdated ? t("active_streams_last_success").replace("{time}", lastUpdated.toLocaleTimeString(dateLocale())) : "";
      else if (lastUpdated) footer.textContent = t("active_streams_updated", { time: lastUpdated.toLocaleTimeString(dateLocale()) });
    }
    function updateCounter(usePrefetched = false) {
      const run = reading ?? (reading = readCount(usePrefetched));
      void run.finally(() => {
        if (reading === run) reading = null;
      });
      return run;
    }
    const answeredWithin = (ms) => !!last?.sessions && !!lastUpdated && Date.now() - lastUpdated.getTime() < ms;
    async function readCount(usePrefetched) {
      const startGeneration = generation, asked = answers;
      const sessions = await fetchSessions(usePrefetched);
      if (startGeneration !== generation || asked !== answers || !ownerCurrent()) return;
      last = { sessions };
      if (sessions !== null) lastUpdated = /* @__PURE__ */ new Date();
      const btn = document.getElementById("je-active-streams");
      if (!btn) {
        drawnOn = null;
        return;
      }
      drawCount(btn, sessions);
      if (panelOpen) renderPanel(sessions);
    }
    function drawCount(btn, sessions) {
      drawnOn = btn;
      const iconEl = btn.querySelector(".je-as-icon");
      const supEl = btn.querySelector(".je-as-sup");
      btn.classList.remove("je-as-active", "je-as-err");
      if (!sessions) {
        if (iconEl) iconEl.textContent = "cast";
        if (supEl) supEl.textContent = "";
        btn.classList.add("je-as-err");
        btn.title = t("active_streams_unavailable");
      } else {
        const state = counterState(sessions, t);
        if (iconEl) iconEl.textContent = state.icon;
        if (supEl) supEl.textContent = state.sup;
        if (state.active) {
          applyThemeVars();
          btn.classList.add("je-as-active");
        }
        btn.title = state.title;
      }
    }
    function forgetAnswers() {
      const waited = reading;
      answers++;
      last = null;
      reading = null;
      if (waited) void updateCounter();
    }
    function emptyPanel() {
      const panel = document.getElementById("je-active-streams-panel"), body = panel?.querySelector(".je-as-panel-body");
      const focused = !!body?.contains(document.activeElement);
      cards = /* @__PURE__ */ new Map();
      body?.replaceChildren();
      if (panel && focused) focusWindow(JE2, panel);
    }
    function followGuard() {
      forgetAnswers();
      emptyPanel();
      if (panelOpen) void updateCounter();
    }
    function resetForm(view) {
      view.result.className = "je-as-broadcast-result";
      view.result.textContent = "";
      view.text.value = "";
      view.header.value = "";
      view.timeout.value = "10";
    }
    function keepBroadcastForm() {
      if (broadcastCollapseTimer !== null) clearTimeout(broadcastCollapseTimer);
      broadcastCollapseTimer = null;
    }
    function toggleBroadcastForm(view) {
      keepBroadcastForm();
      broadcastFormOpen = !broadcastFormOpen;
      view.button.classList.toggle("je-as-broadcast-active", broadcastFormOpen);
      view.form.classList.toggle("je-as-broadcast-form-open", broadcastFormOpen);
      if (broadcastFormOpen) {
        resetForm(view);
        view.text.focus();
      }
    }
    function collapseBroadcastForm(view) {
      keepBroadcastForm();
      broadcastFormOpen = false;
      if (view.form.contains(document.activeElement)) {
        pressOnce();
        view.button.focus();
      }
      view.button.classList.remove("je-as-broadcast-active");
      view.form.classList.remove("je-as-broadcast-form-open");
      resetForm(view);
    }
    async function sendBroadcast(header, text, timeoutMs, result, sendGeneration) {
      let message;
      try {
        const data = decodeBroadcast(await JE2.core.api.plugin("/active-streams/broadcast", {
          method: "POST",
          body: { header: header || null, text, timeoutMs },
          skipRetry: true
        }));
        const errNote = data.errors.length ? ` (${t("active_streams_broadcast_errors", { count: data.errors.length })})` : "";
        message = { ok: true, text: t("active_streams_broadcast_sent", { sent: data.sent, total: data.sent + data.skipped }) + errNote };
      } catch (error) {
        const status = isRecord(error) ? error.status : void 0;
        const detail = error instanceof Error ? error.message : String(error);
        message = status ? { ok: false, text: t("active_streams_broadcast_failed", { error: (isRecord(error) ? str(error.responseText) : void 0) || detail }) } : { ok: false, text: t("active_streams_broadcast_failed", { error: detail }) };
      }
      if (sendGeneration !== generation) return false;
      result.className = `je-as-broadcast-result ${message.ok ? "je-as-broadcast-ok" : "je-as-broadcast-err"}`;
      result.textContent = message.text;
      return message.ok;
    }
    function injectBroadcastButton(panel) {
      if (panel.querySelector(".je-as-broadcast-btn")) return;
      const header = panel.querySelector(".je-as-panel-header");
      if (!header) return;
      const form = el("div", "je-as-broadcast-form");
      const headerInput = el("input", "je-as-broadcast-input");
      headerInput.type = "text";
      headerInput.placeholder = t("active_streams_broadcast_title_example");
      headerInput.maxLength = 200;
      const textArea = el("textarea", "je-as-broadcast-textarea");
      textArea.placeholder = t("active_streams_broadcast_message_example");
      textArea.maxLength = 1e3;
      const timeoutRow = el("div", "je-as-broadcast-timeout-row");
      const timeoutInput = el("input", "je-as-broadcast-timeout-input");
      timeoutInput.type = "number";
      timeoutInput.value = "10";
      timeoutInput.min = "1";
      timeoutInput.max = "3600";
      timeoutRow.appendChild(el("span", "je-as-broadcast-timeout-label", t("active_streams_broadcast_timeout")));
      timeoutRow.appendChild(timeoutInput);
      const result = el("div", "je-as-broadcast-result");
      const actions = el("div", "je-as-broadcast-actions");
      const sendBtn = el("button", "je-as-broadcast-send", t("active_streams_broadcast_send"));
      const cancelBtn = el("button", "je-as-broadcast-cancel", t("remove_confirm_cancel"));
      actions.appendChild(cancelBtn);
      actions.appendChild(sendBtn);
      form.appendChild(el("div", "je-as-broadcast-field-label", t("active_streams_broadcast_title")));
      form.appendChild(headerInput);
      form.appendChild(el("div", "je-as-broadcast-field-label", t("active_streams_broadcast_message")));
      form.appendChild(textArea);
      form.appendChild(el("div", "je-as-broadcast-field-note", `⚠ ${t("active_streams_broadcast_note")}`));
      form.appendChild(timeoutRow);
      form.appendChild(result);
      form.appendChild(actions);
      const button = el("button", "je-as-broadcast-btn");
      button.setAttribute("aria-label", t("active_streams_broadcast_all"));
      button.title = t("active_streams_broadcast");
      button.appendChild(materialIcon("campaign", "18px"));
      header.insertBefore(button, header.querySelector(".je-as-panel-close"));
      panel.insertBefore(form, panel.querySelector(".je-as-panel-body"));
      const view = { button, form, result, text: textArea, header: headerInput, timeout: timeoutInput };
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        toggleBroadcastForm(view);
      });
      cancelBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        collapseBroadcastForm(view);
      });
      form.addEventListener("input", keepBroadcastForm);
      sendBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        if (isIdle(sendBtn)) return;
        void (async () => {
          const text = textArea.value.trim();
          if (!text) {
            textArea.focus();
            return;
          }
          if (!ownerCurrent() || !ownerIsAdmin || !isAdmin()) {
            console.warn(`${LOG} Active Streams: broadcast refused, the signed-in account changed.`);
            destroy();
            return;
          }
          keepBroadcastForm();
          const sendGeneration = generation;
          const secs = parseFloat(timeoutInput.value) || 10;
          setIdle(sendBtn, true);
          result.className = "je-as-broadcast-result";
          result.textContent = "";
          const typed = [textArea.value, headerInput.value];
          const sent = await sendBroadcast(headerInput.value.trim() || void 0, text, Math.round(secs * 1e3), result, sendGeneration);
          if (sendGeneration !== generation) return;
          setIdle(sendBtn, false);
          if (!sent || textArea.value !== typed[0] || headerInput.value !== typed[1]) return;
          keepBroadcastForm();
          broadcastCollapseTimer = setTimeout(() => {
            broadcastCollapseTimer = null;
            collapseBroadcastForm(view);
          }, 3e3);
        })();
      });
    }
    function handleEscape(event, panel) {
      if (!panelOpen || event.defaultPrevented || event.isComposing || event.key !== "Escape" && !JE2.core.ui?.isTvBackKey?.(event)) return;
      const target = event.target, active = document.activeElement;
      if (!(target instanceof Node && panel.contains(target)) && (!panel.contains(active) && isTyping() && !active?.matches('input[type="range"],input[type="checkbox"],input[type="radio"],input[type="button"],input[type="submit"],input[type="reset"],input[type="image"]') || target instanceof Element && !target.isConnected)) return;
      if (hasDialogOver(panel)) return;
      event.preventDefault();
      event.stopPropagation();
      closePanel();
      JE2.core.ui?.swallowTvBack?.();
    }
    function togglePanel() {
      if (!ownerCurrent()) {
        destroy();
        return;
      }
      const panel = document.getElementById("je-active-streams-panel");
      if (!panel) return;
      if (panelOpen) {
        closePanel();
        return;
      }
      panelOpen = true;
      const btn = document.getElementById("je-active-streams");
      applyThemeVars();
      const bottom = btn?.closest(".osdHeader, .videoOsd-appBar") ? btn.getBoundingClientRect().bottom : JE2.helpers?.getHeaderBottom?.() ?? 0;
      panel.style.top = bottom > 0 ? bottom + 2 + "px" : "";
      if (last) renderPanel(last.sessions);
      else emptyPanel();
      panel.classList.add("je-as-panel-open");
      btn?.setAttribute("aria-expanded", "true");
      leaveStep = JE2.core.ui?.windowStep?.(panel, closePanel);
      focusWindow(JE2, panel);
      if (escapeListener) document.removeEventListener("keydown", escapeListener);
      document.addEventListener("keydown", escapeListener = (event) => handleEscape(event, panel));
      if (!answeredWithin(PRESS_FRESH_MS)) void updateCounter();
    }
    function closePanel(goesOn) {
      panelOpen = false;
      leaveStep?.(goesOn);
      if (escapeListener) {
        document.removeEventListener("keydown", escapeListener);
        escapeListener = null;
      }
      const panel = document.getElementById("je-active-streams-panel"), btn = document.getElementById("je-active-streams");
      const focused = panel?.contains(document.activeElement);
      panel?.classList.remove("je-as-panel-open");
      btn?.setAttribute("aria-expanded", "false");
      if (focused) {
        pressOnce();
        btn?.focus({ preventScroll: true });
      }
    }
    function injectPanel() {
      if (document.getElementById("je-active-streams-panel")) return;
      const panel = el("div");
      panel.id = "je-active-streams-panel";
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-label", t("activity_section_active_streams"));
      panel.className = "focuscontainer";
      panel.tabIndex = -1;
      panel.addEventListener("keydown", (event) => handleEscape(event, panel));
      const header = el("div", "je-as-panel-header");
      const closeBtn = el("button", "je-as-panel-close");
      closeBtn.setAttribute("aria-label", t("awards_close"));
      closeBtn.appendChild(materialIcon("close", "18px"));
      closeBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        closePanel();
      });
      header.appendChild(el("span", "je-as-panel-title", t("activity_section_active_streams")));
      header.appendChild(closeBtn);
      panel.appendChild(header);
      panel.appendChild(el("div", "je-as-panel-body"));
      document.body.appendChild(panel);
      const refreshBtn = el("button", "je-as-refresh-btn");
      refreshBtn.setAttribute("aria-label", t("common_refresh"));
      refreshBtn.title = t("common_refresh");
      refreshBtn.appendChild(materialIcon("refresh", "18px"));
      refreshBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        refreshBtn.classList.add("je-as-refreshing");
        refreshBtn.addEventListener("animationend", () => refreshBtn.classList.remove("je-as-refreshing"), { once: true });
        void updateCounter();
      });
      header.insertBefore(refreshBtn, closeBtn);
      if (ownerIsAdmin) injectBroadcastButton(panel);
      outsideClickListener = (event) => {
        const btn = document.getElementById("je-active-streams");
        const target = event.target;
        if (panelOpen && target instanceof Node && !panel.contains(target) && btn && !btn.contains(target)) closePanel(target instanceof Element && !!target.closest('a, button, [role="button"], [data-action], .card'));
      };
      document.addEventListener("click", outsideClickListener);
    }
    function getOsdHeaderContainer() {
      const bar = document.querySelector(".videoOsd-appBar");
      if (bar) {
        const menuButtons = [...bar.querySelectorAll('[aria-controls="app-sync-play-menu"], [aria-controls="app-remote-play-menu"]')];
        const visible = menuButtons.find((element) => element.offsetParent !== null) || menuButtons[0];
        return visible?.parentElement || null;
      }
      return document.querySelector(".skinHeader.osdHeader .headerRight");
    }
    function syncPlacementClasses(btn) {
      const inOsd = !!btn.closest(".osdHeader, .videoOsd-appBar");
      btn.classList.toggle("je-as-in-osd", inOsd);
      btn.classList.toggle("headerButton", !inOsd);
      btn.classList.toggle("headerButtonRight", !inOsd);
    }
    function tryInjectHeader(attempts = 0, injectGeneration = generation) {
      if (injectGeneration !== generation) return;
      if (document.getElementById("je-active-streams") || attempts > 20) return;
      const headerRight = JE2.isVideoPage?.() ? getOsdHeaderContainer() : JE2.helpers?.getHeaderButtonTray?.() ?? null;
      if (!headerRight) {
        setTimeout(() => tryInjectHeader(attempts + 1, injectGeneration), 500);
        return;
      }
      if (document.getElementById("je-active-streams")) return;
      const btn = createCustomElement("button", "paper-icon-button-light");
      btn.classList.add("headerButton", "headerButtonRight", "paper-icon-button-light");
      btn.id = "je-active-streams";
      btn.type = "button";
      btn.title = t("active_streams_none");
      btn.setAttribute("aria-expanded", String(panelOpen));
      btn.dataset.headerLabel = JE2.t?.("activity_section_active_streams") ?? "";
      const icon = el("i", "material-icons je-as-icon", "play_circle");
      icon.setAttribute("aria-hidden", "true");
      const sup = el("span", "je-as-sup");
      sup.setAttribute("aria-hidden", "true");
      btn.appendChild(icon);
      btn.appendChild(sup);
      btn.addEventListener("click", (event) => {
        event.stopPropagation();
        togglePanel();
      });
      btn.addEventListener("pointerenter", () => {
        if (!panelOpen && ownerCurrent() && !answeredWithin(PRESS_FRESH_MS)) void updateCounter();
      });
      headerRight.insertBefore(btn, headerRight.firstChild);
      syncPlacementClasses(btn);
      injectPanel();
      void updateCounter(true);
    }
    function startObserver() {
      if (observer) return;
      const callback = () => {
        const btn = document.getElementById("je-active-streams");
        if (!btn) tryInjectHeader(0);
        else {
          syncPlacementClasses(btn);
          if (last && btn !== drawnOn) drawCount(btn, last.sessions);
        }
      };
      if (JE2.helpers?.onBodyMutation) {
        observer = JE2.helpers.onBodyMutation("active-streams", callback, { outsideCards: true });
      } else {
        const native = new MutationObserver(callback);
        native.observe(document.body, { childList: true, subtree: true });
        observer = { unsubscribe: () => native.disconnect() };
      }
    }
    function initialize() {
      if (!JE2.pluginConfig?.ActiveStreamsEnabled) return;
      if (owner && ownerCurrent()) return;
      if (owner) destroy();
      if (!isVisible()) {
        console.log(`${LOG} Active Streams: skipping — not visible for this user.`);
        return;
      }
      console.log(`${LOG} Active Streams: initializing.`);
      owner = currentIdentity();
      ownerIsAdmin = isAdmin();
      injectStyles();
      startObserver();
      tryInjectHeader(0);
      lifecycle = JE2.core.lifecycle.register("active-streams");
      window.addEventListener("je:spoiler-state-changed", followGuard);
      lifecycle.track(() => {
        window.removeEventListener("je:spoiler-state-changed", followGuard);
      });
      lifecycle.track(JE2.core.navigation.onNavigate(() => {
        if (panelOpen) applyThemeVars();
        if (document.getElementById("je-active-streams") && (panelOpen || !answeredWithin(COUNT_FRESH_MS))) void updateCounter();
      }));
    }
    function destroy() {
      console.log(`${LOG} Active Streams: destroying.`);
      generation++;
      owner = null;
      ownerIsAdmin = false;
      observer?.unsubscribe();
      observer = null;
      if (lifecycle) {
        lifecycle.teardown();
        lifecycle = null;
      }
      if (outsideClickListener) {
        document.removeEventListener("click", outsideClickListener);
        outsideClickListener = null;
      }
      if (escapeListener) {
        document.removeEventListener("keydown", escapeListener);
        escapeListener = null;
      }
      if (broadcastCollapseTimer !== null) {
        clearTimeout(broadcastCollapseTimer);
        broadcastCollapseTimer = null;
      }
      if (panelOpen) closePanel();
      document.getElementById("je-active-streams")?.remove();
      headerButton(JE2, "je-active-streams")?.remove();
      document.getElementById("je-active-streams-panel")?.remove();
      document.getElementById("je-active-streams-styles")?.remove();
      panelOpen = false;
      broadcastFormOpen = false;
      lastUpdated = null;
      last = null;
      reading = null;
      drawnOn = null;
      cards = /* @__PURE__ */ new Map();
    }
    function follow({ words }) {
      const wanted = !!JE2.pluginConfig?.ActiveStreamsEnabled && isVisible();
      if (wanted && !words && owner && ownerCurrent() && ownerIsAdmin === isAdmin()) {
        forgetAnswers();
        return;
      }
      const wasOpen = panelOpen;
      if (owner) destroy();
      if (!wanted) return;
      initialize();
      if (wasOpen) togglePanel();
    }
    const writing = () => isAdmin() && !!JE2.pluginConfig?.ActiveStreamsEnabled && [...document.querySelectorAll(".je-as-broadcast-textarea, .je-as-broadcast-input")].some((field) => field.value.trim());
    function bindSession() {
      JE2.live?.feature({
        name: "active-streams",
        config: ["ActiveStreamsEnabled", "ActiveStreamsAllUsers"],
        settings: ["isAdmin"],
        answers: true,
        words: true,
        busy: writing,
        apply: follow
      });
      JE2.live?.feature({ name: "active-streams-titles", config: ["SpoilerBlurEnabled", "SpoilerReplaceTitle", "SpoilerAdvancedMode"], first: true, apply: followGuard });
      JE2.session?.onUserChange("active-streams", destroy);
      document.addEventListener("je:user-data-loaded", (event) => {
        const epoch = event instanceof CustomEvent && isRecord(event.detail) ? num(event.detail.epoch) : void 0;
        if (epoch !== void 0 && typeof JE2.session?.isCurrent === "function" && !JE2.session.isCurrent(epoch)) return;
        initialize();
      });
    }
    return { initialize, destroy, bindSession };
  }

  // client/src/features/chrome/active-streams-entry.ts
  var JE = chromeBridge();
  var streams = createActiveStreams(JE, () => hostClient());
  chromeContext(JE, ["activeStreams"]).own.activeStreams = { initialize: streams.initialize, destroy: streams.destroy };
  streams.bindSession();
})();
})();
//# sourceMappingURL=active-streams.js.map
