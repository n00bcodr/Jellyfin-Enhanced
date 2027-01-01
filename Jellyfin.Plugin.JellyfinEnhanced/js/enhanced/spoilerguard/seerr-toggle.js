(() => {
"use strict";
(() => {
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
            const text = press.failed(error);
            if (text !== "") saved?.(Object(error));
            if (text) say(text);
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
      (text) => {
        JE2.toast?.(escapeHtml(text), FAILURE_MS, { failed: true });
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

  // client/src/features/spoiler-guard/shield.ts
  var SHIELD = "data-je-guarding";
  var hides = (rule, wish) => rule !== false && wish !== false;
  function hiddenParts(config, prefs, series) {
    const parts = {
      overview: series ? hides(config?.SpoilerStripSeriesOverview ?? config?.SpoilerStripOverview, prefs.HideSeriesDescriptions) : hides(config?.SpoilerStripOverview, prefs.HideEpisodeDescriptions),
      seasons: hides(config?.SpoilerStripOverview, prefs.HideEpisodeDescriptions),
      tagline: hides(config?.SpoilerStripTaglines, prefs.HideTaglines),
      ratings: hides(config?.SpoilerStripRatings, prefs.HideRatings),
      tags: hides(config?.SpoilerStripTags, prefs.HideTags),
      titles: hides(config?.SpoilerReplaceTitle, prefs.ReplaceEpisodeTitles),
      reviews: hides(config?.SpoilerStripReviews, prefs.HideReviews)
    };
    return Object.keys(parts).filter((part) => parts[part]).join(" ");
  }
  function shield(root, JE2, prefs, kind) {
    if (kind !== "series" && kind !== "movie") return;
    if (kind === "movie" && root.querySelector('.btnPlaystate[data-played="true"]')) return;
    const config = JE2.pluginConfig, parts = hiddenParts(config, prefs, kind === "series");
    root.setAttribute(SHIELD, parts);
    const cover = (cards, hidden) => {
      if (hidden) {
        for (const card of root.querySelectorAll(cards)) if (!card.querySelector(".playedIndicator")) card.setAttribute(SHIELD, hidden);
      }
    };
    const episodePicture = config?.SpoilerKeepEpisodeThumbnails !== true && prefs.HideEpisodeThumbnails !== false;
    cover('.card[data-type="Episode"], .listItem[data-type="Episode"]', `${episodePicture ? "picture " : ""}${parts}`);
    const seasonPicture = config?.SpoilerKeepSeasonPosters !== true && prefs.HideSeasonPosters !== false;
    cover('.card[data-type="Season"], .listItem[data-type="Season"], .season-card', `${seasonPicture ? "picture " : ""}${parts}`);
    cover(".chapterCard", hides(config?.SpoilerStripChapters, prefs.HideChapterNames) ? "picture titles" : "picture");
    if (hides(config?.SpoilerStripCast, prefs.HideCast)) cover("#guestCastContent .card", "picture titles");
  }
  function unshield(root, own = false) {
    root.removeAttribute(SHIELD);
    if (!own) for (const part of root.querySelectorAll(`[${SHIELD}]`)) part.removeAttribute(SHIELD);
  }

  // client/src/features/spoiler-guard/wire.ts
  function record(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Invalid Spoiler Guard object");
    return Object.fromEntries(Object.entries(value));
  }
  function decodeSeerr(value) {
    const input = record(value);
    const id = input.id;
    if (typeof id !== "number" && typeof id !== "string") throw new Error("Invalid Seerr ID");
    const media = input.mediaInfo == null ? {} : record(input.mediaInfo);
    const items = input.jeSpoilerGuardItems ?? [];
    if (!Array.isArray(items)) throw new Error("Invalid guarded item list");
    const guarded = [];
    for (const item of items) {
      if (typeof item !== "string") throw new Error("Invalid guarded item");
      guarded.push(item);
    }
    for (const key of ["jeSpoilerGuard", "jeSpoilerGuardInherited"]) {
      if (input[key] !== void 0 && typeof input[key] !== "boolean") throw new Error("Invalid guard verdict");
    }
    if (media.jellyfinMediaId != null && typeof media.jellyfinMediaId !== "string") throw new Error("Invalid Jellyfin ID");
    return {
      id,
      title: typeof input.title === "string" ? input.title : "",
      name: typeof input.name === "string" ? input.name : "",
      mediaInfo: { jellyfinMediaId: typeof media.jellyfinMediaId === "string" ? media.jellyfinMediaId : null },
      jeSpoilerGuard: input.jeSpoilerGuard === true,
      jeSpoilerGuardInherited: input.jeSpoilerGuardInherited === true,
      jeSpoilerGuardItems: guarded
    };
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

  // client/generated-shared/stub/client/src/features/spoiler-guard/ownership.ts
  var shared = /* @__PURE__ */ sharedModule("features/spoiler-guard/ownership");
  var export0 = /* @__PURE__ */ sharedExport(shared, "own");
  var export1 = /* @__PURE__ */ sharedExport(shared, "whenListReady");

  // client/generated-shared/stub/client/src/features/spoiler-guard/host.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/spoiler-guard/host");
  var export02 = /* @__PURE__ */ sharedExport(shared2, "spoilerHost");

  // client/src/features/spoiler-guard/seerr-toggle.ts
  var { JE, internal } = export02();
  var owner = export0(JE, "seerr-toggle", false);
  var logPrefix = "🪼 Jellyfin Enhanced [SpoilerGuard]:";
  var latest = null;
  var stopWaiting = null;
  var kindOf = (mediaType) => mediaType === "tv" ? "series" : "movie";
  internal.buildSeerrToggle = function(raw, mediaType, onClose) {
    const data = decodeSeerr(raw);
    const token = owner.lease();
    if (JE.pluginConfig?.SpoilerBlurEnabled !== true || internal.getUserPrefs().Enabled === false) return null;
    if (mediaType !== "tv" && mediaType !== "movie") return null;
    const tmdbId = data?.id;
    if (!tmdbId) return null;
    const jellyfinMediaId = data?.mediaInfo?.jellyfinMediaId || null;
    const displayName = data?.title || data?.name || "";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "je-spoiler-pending-btn";
    button.dataset.jeTmdbId = String(tmdbId);
    button.dataset.jeMediaType = mediaType;
    const icon = document.createElement("span");
    icon.className = "material-icons";
    icon.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    button.appendChild(icon);
    button.appendChild(label);
    const inherited = data?.jeSpoilerGuardInherited === true;
    let guarded = data?.jeSpoilerGuard === true;
    function isEnabled() {
      return guarded || internal.isTmdbEnabled(mediaType, tmdbId, jellyfinMediaId);
    }
    const key = internal.guardKey("tmdb", internal.pendingKey(mediaType, tmdbId));
    const pressed = () => JE.core?.answerFirst?.unconfirmed(key);
    function refresh() {
      if (!token.current()) {
        button.disabled = true;
        return;
      }
      const enabled = isEnabled();
      const waits = internal.isTmdbPending(mediaType, tmdbId) || pressed() === true && !guarded && !jellyfinMediaId;
      const onLabel = waits ? "spoiler_blur_pending_button_on" : "spoiler_blur_button_on";
      const text = JE.t(enabled ? onLabel : "spoiler_blur_pending_button_off");
      button.classList.toggle("je-spoiler-pending-on", enabled);
      button.setAttribute("aria-pressed", enabled ? "true" : "false");
      const hint = JE.t("spoiler_blur_inherited_hint");
      button.title = inherited && hint !== "spoiler_blur_inherited_hint" ? hint : text;
      const off = inherited || internal.isStateLoaded() && !internal.isLoadOk();
      setIdle(button, off && button === document.activeElement);
      button.disabled = off && !isIdle(button);
      if (pressed() === false) button.setAttribute("aria-busy", "true");
      else button.removeAttribute("aria-busy");
      icon.textContent = enabled ? "blur_on" : "blur_off";
      label.textContent = text;
    }
    const epoch = JE.session ? JE.session.getEpoch() : 0;
    const sameUser = () => token.current() && (!JE.session || JE.session.isCurrent(epoch));
    const inWindow = () => {
      const modal = button.closest(".je-more-info-modal");
      return sameUser() && button.isConnected && modal?.isConnected === true && !("_isClosing" in modal && modal._isClosing === true);
    };
    stopWaiting?.();
    refresh();
    const stop = stopWaiting = export1(JE, internal, owner, inWindow, refresh, refresh);
    onClose?.(stop);
    const say = (name, failed = false) => {
      JE.toast?.(JE.t(name), void 0, { failed });
    };
    function change(enable) {
      const answers = answerFirst(JE), content = button.closest(".modal-content"), uncovered = enable && !isEnabled();
      const failed = (error) => {
        if (!sameUser()) return null;
        console.warn(`${logPrefix} Seerr toggle failed:`, error);
        return JE.t("spoiler_blur_pending_error_toast");
      };
      const here = () => latest?.key === key ? latest : null;
      const refreshAll = () => {
        refresh();
        here()?.refresh();
      };
      const drawn = () => {
        refresh();
        return () => {
          if (enable) {
            for (const part of [content, here()?.button.closest(".modal-content")]) if (part) unshield(part);
          }
          refreshAll();
        };
      };
      if (enable) answers.press({
        key,
        state: true,
        own: true,
        failed,
        show() {
          if (content && uncovered) shield(content, JE, internal.getUserPrefs(), kindOf(mediaType));
          return drawn();
        },
        send: () => internal.enableForTmdb(mediaType, tmdbId, displayName),
        done(result) {
          refreshAll();
          if (sameUser() && pressed() === void 0) say(result?.promoted === "pending" ? "spoiler_blur_pending_enabled_toast" : "spoiler_blur_enabled_toast");
        }
      });
      else answers.press({
        key,
        state: false,
        own: true,
        failed,
        show: drawn,
        async send() {
          const result = await internal.disableForTmdb(mediaType, tmdbId);
          const outcomes = await Promise.allSettled((data?.jeSpoilerGuardItems || []).map((id) => {
            if (!sameUser()) throw new Error("Another user is signed in");
            return mediaType === "tv" ? internal.disableForSeries(id) : internal.disableForMovie(id);
          }));
          if (result?.removed === false && !outcomes.some((outcome) => outcome.status === "fulfilled")) throw new Error("The server took no guard off");
          const whole = outcomes.every((outcome) => outcome.status === "fulfilled");
          const copies = whole && mediaType === "movie" ? /* @__PURE__ */ new Set([...data?.jeSpoilerGuardItems || [], ...jellyfinMediaId ? [jellyfinMediaId] : []]) : [];
          const still = await Promise.all([...copies].map((id) => internal.isMovieInScope(id).catch(() => null)));
          return still.includes(true) ? "collection" : whole && !still.includes(null) ? "free" : "unknown";
        },
        done(left) {
          guarded = left !== "free";
          if (!guarded) raw.jeSpoilerGuard = false;
          refreshAll();
          if (sameUser() && pressed() === void 0) say(left === "free" ? "spoiler_blur_pending_disabled_toast" : left === "collection" ? "spoiler_blur_inherited_hint" : "spoiler_blur_pending_error_toast", left === "unknown");
        }
      });
    }
    let asking = false;
    function press() {
      if (button.disabled || isIdle(button) || asking || !internal.isLoadOk()) return;
      if (!(pressed() ?? isEnabled())) {
        change(true);
        return;
      }
      asking = true;
      internal.confirmDisableSpoiler().then((yes) => {
        if (yes && inWindow()) change(false);
      }).catch((error) => {
        if (sameUser()) console.warn(`${logPrefix} Seerr toggle failed:`, error);
      }).finally(() => {
        asking = false;
      });
    }
    button.addEventListener("click", function(event) {
      event.preventDefault();
      event.stopPropagation();
      if (button.disabled || isIdle(button) || !token.current()) return;
      pressOnce();
      if (internal.isStateLoaded()) {
        press();
        return;
      }
      setIdle(button, true);
      void internal.whenLoaded().then(() => {
        refresh();
        if (inWindow()) press();
      });
    });
    latest = { key, button, refresh };
    return button;
  };
  internal.appendSeerrToggle = function(mount, raw, mediaType, onClose) {
    if (!mount) return;
    try {
      const button = internal.buildSeerrToggle(raw, mediaType, onClose);
      if (!button) return;
      mount.appendChild(button);
      const content = mount.closest(".modal-content"), data = decodeSeerr(raw);
      if (!content || data?.jeSpoilerGuard === true) return;
      const sent = JE.core?.answerFirst?.unconfirmed(internal.guardKey("tmdb", internal.pendingKey(mediaType, data?.id)));
      if (sent === void 0) unshield(content);
      else if (sent === true) shield(content, JE, internal.getUserPrefs(), kindOf(mediaType));
    } catch (e) {
      console.warn(`${logPrefix} Seerr toggle render failed:`, e);
    }
  };
})();
})();
//# sourceMappingURL=seerr-toggle.js.map
