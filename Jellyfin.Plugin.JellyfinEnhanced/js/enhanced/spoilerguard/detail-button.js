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

  // client/generated-shared/stub/client/src/features/spoiler-guard/ownership.ts
  var shared = /* @__PURE__ */ sharedModule("features/spoiler-guard/ownership");
  var export0 = /* @__PURE__ */ sharedExport(shared, "own");
  var export1 = /* @__PURE__ */ sharedExport(shared, "whenListReady");

  // client/generated-shared/stub/client/src/features/spoiler-guard/host.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/spoiler-guard/host");
  var export02 = /* @__PURE__ */ sharedExport(shared2, "spoilerHost");

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // client/src/core/answer-first.ts
  var FAILURE_MS = 6e3;
  function createAnswerFirst(say2, report, stillSaving = () => void 0) {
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
            if (text) say2(text);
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

  // client/src/features/shared/dom.ts
  function createCustomElement(tag, is) {
    const create = document.createElement;
    const element = create.call(document, tag, is);
    if (element.getAttribute("is") !== is) element.setAttribute("is", is);
    return element;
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
    const cover2 = (cards, hidden) => {
      if (hidden) {
        for (const card of root.querySelectorAll(cards)) if (!card.querySelector(".playedIndicator")) card.setAttribute(SHIELD, hidden);
      }
    };
    const episodePicture = config?.SpoilerKeepEpisodeThumbnails !== true && prefs.HideEpisodeThumbnails !== false;
    cover2('.card[data-type="Episode"], .listItem[data-type="Episode"]', `${episodePicture ? "picture " : ""}${parts}`);
    const seasonPicture = config?.SpoilerKeepSeasonPosters !== true && prefs.HideSeasonPosters !== false;
    cover2('.card[data-type="Season"], .listItem[data-type="Season"], .season-card', `${seasonPicture ? "picture " : ""}${parts}`);
    cover2(".chapterCard", hides(config?.SpoilerStripChapters, prefs.HideChapterNames) ? "picture titles" : "picture");
    if (hides(config?.SpoilerStripCast, prefs.HideCast)) cover2("#guestCastContent .card", "picture titles");
  }
  function unshield(root, own = false) {
    root.removeAttribute(SHIELD);
    if (!own) for (const part of root.querySelectorAll(`[${SHIELD}]`)) part.removeAttribute(SHIELD);
  }
  function shieldPage(page, JE2, prefs, kind) {
    const cover2 = () => {
      shield(page, JE2, prefs, kind);
    };
    let saved = false;
    const observer = new MutationObserver((records) => {
      if (!saved || !records.some(({ target }) => target instanceof Element && target.matches(".nameContainer"))) {
        cover2();
        return;
      }
      observer.disconnect();
      unshield(page, true);
    });
    cover2();
    if (page.hasAttribute(SHIELD)) observer.observe(page, { childList: true, subtree: true });
    return { saved() {
      saved = true;
    }, end() {
      observer.disconnect();
    } };
  }

  // client/src/features/spoiler-guard/detail-button.ts
  var { JE, internal } = export02();
  var owner = export0(JE, "detail-button", true);
  var logPrefix = "🪼 Jellyfin Enhanced [SpoilerGuard]:";
  function nameButton(button, enabled) {
    const label = JE.t(enabled ? "spoiler_blur_button_on" : "spoiler_blur_button_off");
    button.title = label;
    button.setAttribute("aria-label", label);
  }
  function renderButton(button, enabled) {
    nameButton(button, enabled);
    button.classList.toggle("je-spoiler-blur-on", enabled);
    button.setAttribute("aria-pressed", enabled ? "true" : "false");
    button.replaceChildren();
    const content = document.createElement("div");
    content.className = "detailButton-content";
    const icon = document.createElement("span");
    icon.className = "material-icons detailButton-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = enabled ? "blur_on" : "blur_off";
    content.appendChild(icon);
    button.appendChild(content);
  }
  function placeButton(button, container) {
    const moreButton = container.querySelector(".btnMoreCommands");
    if (moreButton) {
      if (button.nextElementSibling !== moreButton) container.insertBefore(button, moreButton);
    } else if (button.parentNode !== container) {
      container.appendChild(button);
    }
  }
  function show(itemId, kind, enabled, busy = false) {
    for (const button of document.querySelectorAll(".je-spoiler-blur-btn")) {
      if (button.getAttribute("data-je-item-id") !== itemId || button.getAttribute("data-je-spoiler-kind") !== kind) continue;
      if (button.getAttribute("data-je-spoiler-state") === "on" !== enabled) {
        button.setAttribute("data-je-spoiler-state", enabled ? "on" : "off");
        renderButton(button, enabled);
      }
      if (busy) button.setAttribute("aria-busy", "true");
      else button.removeAttribute("aria-busy");
    }
  }
  function say(kind, enabled) {
    const text = kind === "movie" ? enabled ? "spoiler_blur_enabled_movie_toast" : "spoiler_blur_disabled_movie_toast" : kind === "collection" ? enabled ? "spoiler_blur_enabled_collection_toast" : "spoiler_blur_disabled_collection_toast" : enabled ? "spoiler_blur_enabled_toast" : "spoiler_blur_disabled_toast";
    JE.toast?.(JE.t(text));
  }
  var requests = {
    movie: [(id, name) => internal.enableForMovie(id, name), (id) => internal.disableForMovie(id)],
    collection: [(id, name) => internal.enableForCollection(id, name), (id) => internal.disableForCollection(id)],
    series: [(id) => internal.enableForSeries(id), (id) => internal.disableForSeries(id)]
  };
  var cover = null;
  function change(itemId, kind, page, enable) {
    const [on, off] = requests[kind] ?? requests.series;
    const key = internal.guardKey(kind, itemId), now = () => {
      show(itemId, kind, internal.isEnabledForKind(kind, itemId));
    };
    const name = page.querySelector("h1.itemName-name, h1.itemName, .itemName, h2.itemName-name")?.textContent?.trim() || "";
    const answers = answerFirst(JE), uncovered = enable && !internal.isEnabledForKind(kind, itemId);
    const isHere = () => (page.querySelector(".je-spoiler-blur-btn")?.getAttribute("data-je-item-id") ?? itemId) === itemId;
    const uncover = () => {
      if (cover?.key === key) {
        cover.shield.end();
        cover = null;
      }
      if (isHere()) unshield(page);
    };
    answers.press({
      key,
      state: enable,
      own: true,
      show() {
        if (uncovered) {
          cover?.shield.end();
          const mine = shieldPage(page, JE, internal.getUserPrefs(), kind);
          cover = { key, shield: mine };
          owner.track(() => {
            mine.end();
            unshield(page);
          });
        }
        show(itemId, kind, true, !enable);
        return () => {
          if (enable) uncover();
          now();
        };
      },
      send: () => enable ? on(itemId, name) : off(itemId),
      done() {
        if (enable && cover?.key === key && isHere()) cover.shield.saved();
        if (answers.unconfirmed(key) !== void 0) return;
        if (!enable) uncover();
        now();
        say(kind, enable);
      },
      failed(error) {
        console.error(`${logPrefix} toggle failed:`, error);
        return JE.t("spoiler_blur_error_toast");
      }
    });
  }
  var asking = false;
  function onToggle(itemId, kind, page) {
    if (asking || !internal.isLoadOk()) return;
    const sent = JE.core?.answerFirst?.unconfirmed(internal.guardKey(kind, itemId));
    if (!(sent ?? internal.isEnabledForKind(kind, itemId))) {
      change(itemId, kind, page, true);
      return;
    }
    const token = owner.lease();
    asking = true;
    internal.confirmDisableSpoiler().then(function(proceed) {
      if (proceed && token.current()) change(itemId, kind, page, false);
    }).catch(function(err) {
      if (token.current()) console.warn(`${logPrefix} disable confirmation failed:`, err);
    }).finally(() => {
      asking = false;
    });
  }
  function showWhenCurrent(itemId, kind) {
    const token = owner.lease();
    void internal.whenLoaded().then(() => {
      if (!token.current() || !internal.isLoadOk() || JE.core?.answerFirst?.unconfirmed(internal.guardKey(kind, itemId)) !== void 0) return;
      show(itemId, kind, internal.isEnabledForKind(kind, itemId));
    });
  }
  var stopWaiting = null;
  internal.addSpoilerBlurButton = function(itemId, visiblePage, itemType, versionIds) {
    if (JE.pluginConfig?.SpoilerBlurEnabled !== true || !itemId || !visiblePage) return;
    if (itemType && itemType !== "Series" && itemType !== "Movie" && itemType !== "BoxSet") return;
    stopWaiting?.();
    stopWaiting = null;
    if (!internal.isStateLoaded() || !internal.isLoadOk()) {
      if (!visiblePage.isConnected || visiblePage.classList.contains("hide")) return;
      const startHash = window.location.hash, versions = versionIds ? [...versionIds] : void 0;
      stopWaiting = export1(
        JE,
        internal,
        owner,
        () => visiblePage.isConnected && !visiblePage.classList.contains("hide") && window.location.hash === startHash,
        () => internal.addSpoilerBlurButton(itemId, visiblePage, itemType, versions)
      );
      return;
    }
    if (internal.getUserPrefs().Enabled === false) {
      visiblePage.querySelector(".je-spoiler-blur-btn")?.remove();
      return;
    }
    const kind = internal.kindOf(itemType);
    if (kind === "movie" && versionIds?.length) internal.noteMovieVersions([itemId, ...versionIds]);
    const container = [".detailButtons", ".itemActionsBottom", ".mainDetailButtons", ".detailButtonsContainer"].map((selector) => visiblePage.querySelector(selector)).find(Boolean);
    if (!container) return;
    const enabled = internal.isEnabledForKind(kind, itemId);
    const state = enabled ? "on" : "off";
    let button = visiblePage.querySelector(".je-spoiler-blur-btn");
    if (!button) {
      button = createCustomElement("button", "emby-button");
      button.classList.add("button-flat", "detailButton", "emby-button", "je-spoiler-blur-btn");
      button.type = "button";
      placeButton(button, container);
      const targetButton = button;
      owner.track(() => targetButton.remove());
      owner.listen(button, "click", function(event) {
        event.preventDefault();
        event.stopPropagation();
        pressOnce();
        const liveId = targetButton.getAttribute("data-je-item-id") || "";
        const liveKind = targetButton.getAttribute("data-je-spoiler-kind") || "series";
        const livePage = targetButton.closest("#itemDetailPage:not(.hide)") || visiblePage;
        onToggle(liveId, liveKind, livePage);
      });
      button.setAttribute("data-je-item-id", itemId);
      button.setAttribute("data-je-spoiler-kind", kind);
      button.setAttribute("data-je-spoiler-state", state);
      renderButton(button, enabled);
      showWhenCurrent(itemId, kind);
      return;
    }
    placeButton(button, container);
    const previousId = button.getAttribute("data-je-item-id");
    const previousKind = button.getAttribute("data-je-spoiler-kind");
    button.setAttribute("data-je-item-id", itemId);
    button.setAttribute("data-je-spoiler-kind", kind);
    if (button.getAttribute("data-je-spoiler-state") !== state || previousId !== itemId || previousKind !== kind) {
      button.setAttribute("data-je-spoiler-state", state);
      button.removeAttribute("aria-busy");
      renderButton(button, enabled);
    }
    if (previousId !== itemId || previousKind !== kind) showWhenCurrent(itemId, kind);
  };
  JE.live?.feature({
    name: "spoiler-guard-button",
    words: true,
    apply() {
      for (const button of document.querySelectorAll(".je-spoiler-blur-btn")) nameButton(button, button.getAttribute("data-je-spoiler-state") === "on");
    }
  });
})();
})();
//# sourceMappingURL=detail-button.js.map
