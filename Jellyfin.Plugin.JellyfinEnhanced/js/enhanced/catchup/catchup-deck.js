(() => {
"use strict";
(() => {
  // client/src/features/shared/tab-container.ts
  var isHomeAddress = (hash) => /^(?:#!?\/home(?:\.html)?(?:[?#].*)?)?$/.test(hash);
  var KEEP_MS = 30 * 6e4;

  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }

  // client/src/features/catchup/host.ts
  function catchupHost() {
    const host = window, JE = host.JellyfinEnhanced;
    const ctx = JE && featureContext("catchup", JE, {
      facades: ["catchUpPage"],
      internalSlots: ["catchUp"],
      internalsObject: () => JE.internals ?? (JE.internals = {})
    });
    return { host, ctx, getApi: () => host.ApiClient, Emby: host.Emby };
  }

  // client/src/features/shared/wire.ts
  function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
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
  function array(value, decode) {
    if (!Array.isArray(value)) throw Error("Invalid response array");
    return value.map(decode);
  }

  // client/src/features/catchup/model.ts
  function readItem(value) {
    const v = object(value), tags = v.ImageTags == null ? {} : object(v.ImageTags), ids = v.ProviderIds == null ? {} : object(v.ProviderIds), user = v.UserData == null ? {} : object(v.UserData);
    return {
      Id: string(v.Id),
      Name: string(v.Name),
      Type: optionalString(v.Type),
      ProviderIds: { Tmdb: optionalString(ids.Tmdb) },
      SeriesId: optionalString(v.SeriesId),
      SeriesPrimaryImageTag: optionalString(v.SeriesPrimaryImageTag),
      ImageTags: { Primary: optionalString(tags.Primary) },
      Genres: v.Genres == null ? void 0 : array(v.Genres, string),
      Overview: optionalString(v.Overview),
      ChildCount: optionalNumber(v.ChildCount),
      RunTimeTicks: optionalNumber(v.RunTimeTicks),
      ProductionYear: optionalNumber(v.ProductionYear),
      CommunityRating: optionalNumber(v.CommunityRating),
      IndexNumber: optionalNumber(v.IndexNumber),
      UserData: { UnplayedItemCount: optionalNumber(user.UnplayedItemCount) }
    };
  }
  function readItems(value) {
    return array(object(value).Items, readItem);
  }

  // client/src/features/catchup/catchup-seasons.ts
  var unwatchedIn = (season) => season.UserData?.UnplayedItemCount ?? season.ChildCount ?? 0;
  var KEEP_MS2 = 5 * 6e4;
  function createSeasons(S) {
    const asked = /* @__PURE__ */ new Map();
    return {
      /** `now` is there once the answer is. */
      of(item) {
        const known = asked.get(item.Id);
        if (known && performance.now() - known.at < KEEP_MS2) return known;
        const entry = { at: performance.now(), answer: S.jf(`/Shows/${item.Id}/Seasons?userId=${S.userId()}&Fields=ChildCount`).then(readItems).then((all) => entry.now = {
          numbered: all.flatMap((one) => one.IndexNumber !== void 0 && one.IndexNumber > 0 ? [{ ...one, IndexNumber: one.IndexNumber }] : []).sort((a, b) => a.IndexNumber - b.IndexNumber),
          specials: all.some((one) => one.IndexNumber === 0 && unwatchedIn(one) > 0)
        }) };
        asked.set(item.Id, entry);
        entry.answer.catch(() => {
          if (asked.get(item.Id) === entry) asked.delete(item.Id);
        });
        return entry;
      },
      forget(item) {
        if (item) asked.delete(item.Id);
        else asked.clear();
      }
    };
  }

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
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
  function elementOf(markup) {
    const template = document.createElement("template");
    template.innerHTML = markup;
    return template.content.firstElementChild;
  }
  var pageTitle = (title) => elementOf(titleHtml(title));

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
  function answerFirst(JE) {
    const core = JE.core ?? (JE.core = {});
    if (core.answerFirst) return core.answerFirst;
    const { press, forget, ...rest } = createAnswerFirst(
      (text) => {
        JE.toast?.(escapeHtml(text), FAILURE_MS, { failed: true });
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

  // client/src/core/ui/tv-back.ts
  function isTvBackKey(event) {
    const key = "key" in event ? event.key : void 0;
    const code = "keyCode" in event ? event.keyCode : void 0;
    return code !== 229 && (key === "Escape" || key === "BrowserBack" || key === "GoBack" || code === 27 || code === 10009 || code === 461);
  }

  // client/src/features/catchup/catchup-deck.ts
  (function() {
    "use strict";
    const { ctx: context } = catchupHost();
    if (!context) return;
    const ctx = context, JE = ctx.core;
    if (!JE?.pluginConfig?.CatchUpEnabled) return;
    const runtime = ctx.own.catchUp;
    if (!runtime) return;
    const S = runtime;
    const { state, tt, h, icon, ACT_NAME, newest, rewinding } = S;
    const seasonsOf = createSeasons(S);
    const onTv = () => document.documentElement.classList.contains("layout-tv");
    const THRESHOLD = 110;
    const TAP_SLOP = 8;
    const TAP_MS = 400;
    const REFILL_AT = 6;
    const TOLD_MS = 6e3;
    const DOUBLE_MS = 300;
    const FLY = { right: [1, 0], left: [-1, 0], up: [0, -1] };
    const OVER = "#jellyfin-enhanced-panel, .dialogContainer .dialog:not(.hide), .dialog.opened, .actionSheet:not(.hide)";
    const store = {
      get: (k) => {
        try {
          return localStorage.getItem(k);
        } catch (_) {
          return null;
        }
      },
      set: (k, v) => {
        try {
          localStorage.setItem(k, v);
        } catch (_) {
        }
      }
    };
    const lastMode = () => store.get("je-catchup-mode") === "Series" ? "Series" : "Movie";
    let ui = null;
    let observer;
    let removeKeys;
    function dispose() {
      S.activity?.dispose();
      leaveStep?.(true);
      observer?.disconnect();
      observer = void 0;
      removeKeys?.();
      removeKeys = void 0;
      putAside();
      clearTimeout(resting);
      seasonsOf.forget();
      S.reset();
      ui?.root.replaceChildren();
      ui = null;
    }
    const address = () => isHomeAddress(window.location.hash) ? "home" : window.location.hash;
    function viewLease() {
      const mounted = ui, route = address(), current = S.lease();
      return () => !!mounted && ui === mounted && mounted.root.isConnected && route === address() && current();
    }
    const cards = /* @__PURE__ */ new WeakMap();
    const liveCards = () => ui ? [...ui.stage.querySelectorAll(".je-catchup-card:not(.leaving)")].flatMap((el) => {
      const item = cards.get(el);
      return item ? [Object.assign(el, { item })] : [];
    }) : [];
    const topCard = () => {
      const c = liveCards();
      return c[c.length - 1];
    };
    const putAside = () => {
      if (ui) S.keep(liveCards().map((c) => c.item).reverse());
    };
    const tellFailed = (msg, ms) => {
      try {
        JE.toast(msg, ms, { failed: true });
      } catch (_) {
      }
    };
    function subline(item) {
      let length = "";
      if (state.mode === "Series") {
        if (item.ChildCount) length = tt("catchup_seasons", "{n} season(s)", { n: item.ChildCount });
      } else if (item.RunTimeTicks) {
        length = tt("catchup_minutes", "{n} min", { n: Math.round(item.RunTimeTicks / 6e8) });
      }
      return [item.ProductionYear, length, item.CommunityRating ? "★ " + item.CommunityRating.toFixed(1) : "", (item.Genres || []).slice(0, 2).join(", ")].filter(Boolean).join(" · ");
    }
    function cardEl(item) {
      const el = Object.assign(h("div", "je-catchup-card"), { item });
      cards.set(el, item);
      const img = document.createElement("img");
      img.draggable = false;
      img.alt = "";
      img.src = S.imageUrl(S.imageOf(item), 700);
      const meta = h("div", "je-catchup-meta");
      meta.append(h("h2", "", item.Name), h("p", "", subline(item)), h("div", "ov", item.Overview || ""));
      el.append(
        img,
        meta,
        h("div", "je-catchup-stamp r", tt("catchup_stamp_watched", "WATCHED")),
        h("div", "je-catchup-stamp l", tt("catchup_stamp_dismiss", "DISMISS")),
        h("div", "je-catchup-stamp u", tt("catchup_stamp_watchlist", "WATCHLIST")),
        h("div", "je-catchup-stamp d", tt("catchup_stamp_open", "OPEN"))
      );
      attachDrag(el);
      return el;
    }
    const preloaded = /* @__PURE__ */ new Set();
    function preloadQueue() {
      state.queue.slice(0, 3).forEach((item) => {
        const url = S.imageUrl(S.imageOf(item), 700);
        if (!url || preloaded.has(url)) return;
        preloaded.add(url);
        new Image().src = url;
      });
    }
    const askAhead = (item) => {
      if (state.mode === "Series" && item.ChildCount !== 1 && !rewinding.has(item.Id)) seasonsOf.of(item).answer.catch(() => {
      });
    };
    let resting = 0;
    function render() {
      if (!ui) return;
      liveCards().forEach((c) => {
        if (S.isHidden(c.item)) c.remove();
      });
      state.queue = state.queue.filter((i) => !S.isHidden(i));
      const have = liveCards();
      while (have.length < 2 && state.queue.length) {
        const c = cardEl(state.queue.shift());
        ui.stage.prepend(c);
        have.unshift(c);
      }
      liveCards().forEach((c, i, all) => c.classList.toggle("back", i < all.length - 1));
      ui.empty.style.display = liveCards().length ? "none" : "flex";
      if (state.pickerOpen && topCard()?.item.Id !== askedFor) closePicker();
      preloadQueue();
      clearTimeout(resting);
      const top = topCard();
      if (top) resting = window.setTimeout(() => {
        if (topCard() === top) askAhead(top.item);
      }, 300);
      if (state.queue.length < REFILL_AT) {
        if (!liveCards().length) ui.empty.textContent = "";
        const current = viewLease();
        S.refill().then((n) => {
          if (current() && ui) {
            ui.empty.textContent = tt("catchup_empty", "Nothing more to show here.");
            if (n && liveCards().length < 2) render();
          }
        }).catch((e) => {
          if (current() && ui) ui.empty.textContent = tt("catchup_failed", "Failed: {error}", { error: errorMessage(e) });
        });
      }
    }
    const flash = (el, k) => {
      const s = el.querySelector(".je-catchup-stamp." + k);
      if (s) s.style.opacity = "1";
    };
    function resetCard(el) {
      el.style.transition = "transform .25s";
      el.style.transform = "";
      el.querySelectorAll(".je-catchup-stamp").forEach((x) => {
        x.style.opacity = "0";
      });
    }
    const modeOf = (item) => item.Type === "Series" ? "Series" : "Movie";
    const keyOf = (item) => `catchup:${item.SeriesId || item.Id}`;
    const say = (key, fallback, item) => tt(key, fallback, { title: item.Name });
    function flyAway(el, dir) {
      const [x, y] = FLY[dir];
      flash(el, dir.charAt(0));
      el.style.transition = "transform .3s ease-in, opacity .3s";
      el.style.transform = `translate(${x * innerWidth}px, ${y * innerHeight}px) rotate(${x * 25}deg)`;
      el.style.opacity = "0";
      el.classList.add("leaving");
      el.classList.remove("back");
      setTimeout(() => el.remove(), 300);
    }
    function takeOut(item, dir) {
      if (!ui || state.mode !== modeOf(item)) {
        S.shelve(modeOf(item), item, false);
        return;
      }
      state.queue = state.queue.filter((q) => q.Id !== item.Id);
      liveCards().filter((c) => c.item.Id === item.Id).forEach((c) => flyAway(c, dir));
      render();
    }
    function putBack(item, onTop) {
      if (!ui || state.mode !== modeOf(item)) {
        S.shelve(modeOf(item), item, true);
        return;
      }
      state.queue = state.queue.filter((q) => q.Id !== item.Id);
      liveCards().filter((c) => c.item.Id === item.Id).forEach((c) => c.remove());
      state.seen.add(item.Id);
      const live = liveCards();
      if (onTop) ui.stage.append(cardEl(item));
      if (live.length > 1) {
        const behind = live[0];
        behind.remove();
        state.queue.unshift(behind.item);
      }
      if (!onTop) state.queue.unshift(item);
      render();
    }
    function fire(dir, opts) {
      const el = topCard();
      if (!el || !ui?.root.isConnected || state.pickerOpen && !opts) return;
      if (dir === "right" && state.mode === "Series" && !opts) {
        pickSeasons(el);
        return;
      }
      if (dir === "down") {
        S.logSwipe(el.item, dir, null, true);
        S.navigateToItem(el.item.Id);
        resetCard(el);
        return;
      }
      const item = el.item, stack = state.undoStack, swipe = { item, dir, opts, cancelled: false };
      const show = () => {
        newest.set(item.Id, swipe);
        stack.push(swipe);
        seasonsOf.forget(item);
        flyAway(el, dir);
        render();
      };
      if (dir === "left") {
        S.dismiss(item);
        S.logSwipe(item, dir, opts, true);
        show();
        return;
      }
      answerFirst(JE).press({
        key: keyOf(item),
        show() {
          S.onTheWay.add(swipe);
          show();
          return () => {
            S.onTheWay.delete(swipe);
            const at = stack.lastIndexOf(swipe);
            if (at >= 0) stack.splice(at, 1);
            if (newest.get(item.Id) === swipe && !swipe.cancelled) putBack(item, false);
          };
        },
        send: () => S.send(swipe),
        done(known) {
          S.onTheWay.delete(swipe);
          if (!swipe.cancelled || swipe.prior) S.logSwipe(item, dir, opts, known);
          if (known || swipe.cancelled) return;
          const at = newest.get(item.Id) === swipe ? stack.lastIndexOf(swipe) : -1;
          if (at >= 0) stack.push(...stack.splice(at, 1));
          tellFailed(escapeHtml(at >= 0 && stack === state.undoStack ? say("catchup_not_known_rewind", "Your swipe of {title} may not have been saved, or only in part. Rewind takes it back.", item) : say("catchup_not_known", "Your swipe of {title} may not have been saved, or only in part.", item)), TOLD_MS);
        },
        failed() {
          S.logSwipe(item, dir, opts, false);
          if (swipe.cancelled) return null;
          return dir === "right" ? say("catchup_not_watched", "{title} was not marked as watched. It is back in the pile.", item) : say("catchup_not_on_watchlist", "{title} was not put on the watchlist. It is back in the pile.", item);
        }
      });
    }
    function undo() {
      if (!ui?.root.isConnected || state.pickerOpen) return;
      const stack = state.undoStack, last = stack.pop();
      if (!last) return;
      const { item, dir } = last, log = (ok) => S.logEvent({ type: "swipe", action: "undo", undoOf: ACT_NAME[dir], itemId: item.Id, ok });
      if (dir === "left") {
        S.dismiss(item, true);
        putBack(item, true);
        log(true);
        return;
      }
      let ended = () => {
      };
      const running = new Promise((resolve) => {
        ended = resolve;
      });
      const over = () => {
        if (rewinding.get(item.Id) === running) rewinding.delete(item.Id);
        seasonsOf.forget(item);
        ended();
      };
      answerFirst(JE).press({
        key: keyOf(item),
        show() {
          last.cancelled = true;
          S.withdraw(last);
          rewinding.set(item.Id, running);
          seasonsOf.forget(item);
          putBack(item, true);
          return () => {
            last.cancelled = false;
            const now = newest.get(item.Id);
            if (now === last) {
              stack.push(last);
              takeOut(item, dir);
              return;
            }
            const at = now ? stack.lastIndexOf(now) : -1;
            stack.splice(at < 0 ? stack.length : at, 0, last);
          };
        },
        send: () => S.rewind(last),
        done(stays) {
          over();
          if (last.prior) log(true);
          if (stays) tellFailed(escapeHtml(say("catchup_rewind_stays", "{title}: what may have been watched since the swipe stays marked as watched.", item)), TOLD_MS);
        },
        failed() {
          over();
          log(false);
          return say("catchup_rewind_failed", "Rewind did not finish for {title}. Press it again to go on.", item);
        }
      });
    }
    let asking = 0;
    let askedFor = "", cameFrom = null;
    let whenClosed, leaveStep;
    function closePicker() {
      asking++;
      state.pickerOpen = false;
      leaveStep?.();
      const waited = whenClosed;
      whenClosed = void 0;
      if (waited) void Promise.resolve().then(waited);
      if (!ui) return;
      const focused = ui.picker.root.contains(document.activeElement);
      ui.picker.root.style.display = "none";
      if (focused) cameFrom?.focus();
    }
    const ALL = { seasons: null, numbers: ["all"] };
    function pickSeasons(el) {
      if (!ui) return;
      const item = el.item, current = viewLease(), p = ui.picker, turn = ++asking;
      if (item.ChildCount === 1) return fire("right", ALL);
      state.pickerOpen = true;
      askedFor = item.Id;
      resetCard(el);
      const at = document.activeElement;
      cameFrom = at instanceof HTMLElement && ui.root.contains(at) ? at : null;
      leaveStep = JE.core.ui?.windowStep?.(p.root, closePicker);
      const rewound = rewinding.get(item.Id), known = rewound ? { answer: rewound.then(() => seasonsOf.of(item).answer) } : seasonsOf.of(item);
      if ("now" in known && known.now) return offer(item, known.now);
      p.title.textContent = item.Name;
      p.grid.replaceChildren();
      p.ok.disabled = true;
      p.ok.textContent = tt("catchup_picker_select", "Select seasons");
      p.cancel.onclick = closePicker;
      p.root.style.display = "flex";
      if (onTv()) p.cancel.focus();
      known.answer.then((list) => {
        if (current() && turn === asking) offer(item, list);
      }, (e) => {
        if (!current() || turn !== asking) return;
        closePicker();
        tellFailed(tt("catchup_failed", "Failed: {error}", { error: escapeHtml(errorMessage(e)) }));
      });
    }
    function offer(item, { numbered: seasons, specials }) {
      if (!ui) return;
      if (seasons.length < 2) {
        closePicker();
        return fire("right", ALL);
      }
      const p = ui.picker;
      p.title.textContent = item.Name;
      p.grid.replaceChildren();
      const sel = /* @__PURE__ */ new Set(), btns = [];
      const paint = () => {
        btns.forEach((b, k) => b.classList.toggle("on", sel.has(k)));
        const n = sel.size;
        p.ok.disabled = !n;
        p.ok.textContent = !n ? tt("catchup_picker_select", "Select seasons") : specials && n === seasons.length ? tt("catchup_picker_mark_specials", "Mark {n} season(s) and the specials watched", { n }) : tt("catchup_picker_mark", "Mark {n} season(s) watched", { n });
      };
      seasons.forEach((s, k) => {
        const total = s.ChildCount || 0, seen = Math.max(0, total - unwatchedIn(s));
        const b = h("button", seen && seen >= total ? "done" : "", String(s.IndexNumber));
        if (total) b.append(h("small", "", `${seen}/${total}`));
        b.onclick = () => {
          if (sel.has(k)) sel.delete(k);
          else for (let j = 0; j <= k; j++) sel.add(j);
          paint();
        };
        btns.push(b);
        p.grid.append(b);
      });
      p.ok.onclick = () => {
        const picked = [...sel].sort((a, b) => a - b), all = picked.length === seasons.length;
        closePicker();
        fire("right", { seasons: all ? null : picked.map((k) => seasons[k].Id), numbers: all ? ["all"] : picked.map((k) => String(seasons[k].IndexNumber)) });
      };
      p.cancel.onclick = closePicker;
      paint();
      p.root.style.display = "flex";
      p.box.scrollTop = 0;
      if (onTv()) btns[0]?.focus();
    }
    function attachDrag(el) {
      let sx = 0, sy = 0, downAt = 0, dragging = false;
      const stamp = (k) => el.querySelector(".je-catchup-stamp." + k);
      el.addEventListener("pointerdown", (e) => {
        if (el.classList.contains("back") || e.button > 0) return;
        dragging = true;
        sx = e.clientX;
        sy = e.clientY;
        downAt = performance.now();
        el.setPointerCapture(e.pointerId);
        el.style.transition = "none";
        askAhead(el.item);
      });
      el.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        const dx = e.clientX - sx, dy = e.clientY - sy, horiz = Math.abs(dx) > Math.abs(dy);
        const o = (k) => Math.min(1, Math.max(0, k / THRESHOLD));
        el.style.transform = `translate(${dx}px,${dy}px) rotate(${dx / 20}deg)`;
        stamp("r").style.opacity = String(horiz && dx > 0 ? o(dx) : 0);
        stamp("l").style.opacity = String(horiz && dx < 0 ? o(-dx) : 0);
        stamp("u").style.opacity = String(!horiz && dy < 0 ? o(-dy) : 0);
        stamp("d").style.opacity = String(!horiz && dy > 0 ? o(dy) : 0);
      });
      const end = (e) => {
        if (!dragging) return;
        dragging = false;
        const dx = e.clientX - sx, dy = e.clientY - sy, horiz = Math.abs(dx) > Math.abs(dy);
        const committed = Math.max(Math.abs(dx), Math.abs(dy)) > THRESHOLD;
        el.style.transition = "transform .25s";
        if (Math.max(Math.abs(dx), Math.abs(dy)) < TAP_SLOP && performance.now() - downAt < TAP_MS && !state.pickerOpen) {
          resetCard(el);
          void fire("down");
          return;
        }
        if (committed) fire(horiz ? dx > 0 ? "right" : "left" : dy > 0 ? "down" : "up");
        if (!committed || !horiz && dy > 0 || horiz && dx > 0 && state.pickerOpen) resetCard(el);
      };
      el.addEventListener("pointerup", end);
      el.addEventListener("pointercancel", () => {
        dragging = false;
        resetCard(el);
      });
    }
    function buildPicker() {
      const root = h("div", "je-catchup-modal focuscontainer"), box = h("div", "box");
      const title = h("h3"), grid = h("div", "je-catchup-grid");
      const ok = h("button", "primary"), cancel = h("button", "ghost", tt("catchup_picker_cancel", "Cancel"));
      box.append(title, h("p", "", tt("catchup_picker_help", "Select the seasons you have watched. Selecting a later season selects all the earlier ones too; select a selected season again to untick just that one.")), grid, ok, cancel);
      root.append(box);
      return { root, box, title, grid, ok, cancel };
    }
    function mount(root, main) {
      dispose();
      const head = h("div", "je-catchup-head");
      const headActions = h("div", "je-catchup-headbtns");
      head.append(pageTitle({ title: tt("catchup_title", "Catch Up"), icon: "style" }), headActions);
      const tabs = h("div", "je-catchup-tabs");
      [["Movie", tt("catchup_tab_movies", "Movies")], ["Series", tt("catchup_tab_shows", "Shows")]].forEach(([mode, label]) => {
        const b = h("button", "", label);
        b.dataset.mode = mode;
        b.onclick = () => {
          if (state.mode === mode) return;
          putAside();
          state.mode = mode;
          store.set("je-catchup-mode", mode);
          void start();
        };
        for (const type of ["pointerenter", "pointerdown", "focus"]) b.addEventListener(type, () => {
          if (state.mode !== mode) S.ahead(mode);
        });
        tabs.append(b);
      });
      const stage = h("div", "je-catchup-stage"), empty = h("div", "je-catchup-empty", tt("catchup_empty", "Nothing more to show here."));
      stage.append(empty);
      const buttons = h("div", "je-catchup-buttons");
      const cap = (k, f) => {
        const w = tt(k, f);
        return w.charAt(0) + w.slice(1).toLowerCase();
      };
      const controls = [
        ["z", "undo", tt("catchup_btn_rewind", "Rewind (Backspace)"), undo],
        ["l", "x", `${cap("catchup_stamp_dismiss", "DISMISS")} (←)`, () => fire("left")],
        ["d", "info", `${cap("catchup_stamp_open", "OPEN")} (↓)`, () => fire("down")],
        ["u", "bookmark", `${cap("catchup_stamp_watchlist", "WATCHLIST")} (↑)`, () => fire("up")],
        ["r", "check", `${cap("catchup_stamp_watched", "WATCHED")} (→)`, () => fire("right")]
      ];
      controls.forEach(([cls, ic, name, fn]) => {
        const title = onTv() ? name.replace(/\s*[(\uff08][^()\uff08\uff09]*[)\uff09]$/, "") : name;
        const b = h("button", cls);
        let last = -DOUBLE_MS;
        b.title = title;
        b.setAttribute("aria-label", title);
        b.append(icon(ic));
        buttons.append(b);
        b.onclick = (e) => {
          const twice = (e.detail > 1 || onTv()) && performance.now() - last < DOUBLE_MS;
          last = performance.now();
          if (!twice) fn();
        };
      });
      const touchOnly = !!window.matchMedia?.("(hover: none) and (pointer: coarse)").matches;
      const hint = h("div", "je-catchup-hint", onTv() ? "" : touchOnly ? tt("catchup_hint_touch", "Swipe right = watched · left = dismiss · up = watchlist · down or tap = open") : tt("catchup_hint", "→ watched · ← dismiss · ↑ watchlist · ↓ open · Backspace = rewind"));
      const picker = buildPicker();
      main.append(head, tabs, stage, buttons, hint);
      root.append(picker.root);
      ui = { root, stage, empty, picker, tabs };
      let byKeyboard = false;
      try {
        byKeyboard = !!document.activeElement?.matches(":focus-visible");
      } catch (_) {
      }
      const onPointer = () => {
        byKeyboard = false;
      };
      const elsewhere = () => {
        const at = document.activeElement;
        return byKeyboard && !!at && at !== document.body && !stage.contains(at) && !buttons.contains(at);
      };
      const onKey = (e) => {
        if (e.key === "Tab") byKeyboard = true;
        if (!document.contains(root)) {
          if (ui?.root === root) dispose();
          return;
        }
        if (e.ctrlKey || e.altKey || e.metaKey || e.repeat || e.defaultPrevented || onTv() || document.querySelector(OVER)) return;
        const activityModal = root.querySelector(".je-catchup-activity.open") && !root.classList.contains("docked");
        if (e.target instanceof Element && (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.target instanceof HTMLElement && e.target.isContentEditable) || state.pickerOpen || activityModal) return;
        const directions = { ArrowRight: "right", ArrowLeft: "left", ArrowUp: "up", ArrowDown: "down" };
        const dir = directions[e.key];
        if (dir) {
          if (elsewhere()) return;
          e.preventDefault();
          fire(dir);
        } else if (e.key === "Backspace" || (/^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === "z" : e.code === "KeyZ")) undo();
      };
      const onKeyFirst = (e) => {
        if (state.pickerOpen && isTvBackKey(e) && !e.defaultPrevented && !document.querySelector(OVER)) {
          e.preventDefault();
          closePicker();
          JE.core.ui?.swallowTvBack?.();
          return;
        }
        if (e.repeat && e.key === "Enter" && e.target instanceof Node && (buttons.contains(e.target) || picker.root.contains(e.target))) e.preventDefault();
      };
      const page = root.ownerDocument;
      page.addEventListener("keydown", onKeyFirst, true);
      page.addEventListener("keydown", onKey);
      page.addEventListener("pointerdown", onPointer, true);
      observer = new MutationObserver(() => {
        if (ui?.root === root && !root.isConnected) dispose();
      });
      observer.observe(document.body, { childList: true, subtree: true });
      const route = address();
      const onRoute = () => {
        if (address() !== route && ui?.root === root) dispose();
      };
      window.addEventListener("hashchange", onRoute);
      removeKeys = () => {
        page.removeEventListener("keydown", onKeyFirst, true);
        page.removeEventListener("keydown", onKey);
        page.removeEventListener("pointerdown", onPointer, true);
        window.removeEventListener("hashchange", onRoute);
      };
      state.mode = lastMode();
      return { start, headActions };
    }
    async function lookAgain(current) {
      const shown = [...liveCards().map((c) => c.item), ...state.queue].filter((i) => !rewinding.has(i.Id)), before = new Map(newest);
      if (!shown.length) return;
      try {
        const left = await S.unwatched(shown);
        if (!current() || !ui) return;
        const gone = new Set(shown.filter((i) => !left.has(i.Id) && newest.get(i.Id) === before.get(i.Id)).map((i) => i.Id));
        if (!gone.size) return;
        state.queue = state.queue.filter((i) => !gone.has(i.Id));
        liveCards().filter((c) => gone.has(c.item.Id)).forEach((c) => c.remove());
        render();
      } catch (_) {
        const anew = () => {
          if (current()) void start();
        };
        if (state.pickerOpen && current()) whenClosed = anew;
        else anew();
      }
    }
    const learn = (current) => void S.learnNumbers().then((learned) => {
      if (learned && current()) render();
    }, () => {
    });
    async function start() {
      if (!ui) return;
      ui.tabs.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.mode === state.mode));
      S.reset();
      preloaded.clear();
      ui.picker.root.style.display = "none";
      const current = viewLease();
      S.loadDismissed();
      state.queue = [];
      state.seen = /* @__PURE__ */ new Set();
      let uid = "";
      try {
        uid = S.userId() || "";
      } catch (_) {
      }
      if (state.undoUser !== uid) {
        if (state.undoUser) S.forget();
        state.undoStacks = {};
        state.undoUser = uid;
      }
      state.undoStack = state.undoStacks[state.mode] || (state.undoStacks[state.mode] = []);
      ui.stage.querySelectorAll(".je-catchup-card").forEach((c) => c.remove());
      ui.empty.textContent = "";
      let there = S.take();
      if (there instanceof Promise) {
        await there;
        if (!current()) return;
        there = S.take();
      }
      if (there) {
        render();
        if (there === "old") void lookAgain(current);
        learn(current);
        return;
      }
      try {
        await S.refill();
      } catch (e) {
        if (current() && ui) {
          ui.empty.textContent = tt("catchup_failed", "Failed: {error}", { error: errorMessage(e) });
          ui.empty.style.display = "flex";
        }
        return;
      }
      if (current() && ui) {
        ui.empty.textContent = tt("catchup_empty", "Nothing more to show here.");
        render();
        learn(current);
      }
    }
    S.deck = { mount, start, dispose, lastMode };
  })();
})();
})();
//# sourceMappingURL=catchup-deck.js.map
