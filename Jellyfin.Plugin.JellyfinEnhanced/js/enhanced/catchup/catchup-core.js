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

  // client/src/features/catchup/host.ts
  function catchupHost() {
    const host = window, JE2 = host.JellyfinEnhanced;
    const ctx2 = JE2 && featureContext("catchup", JE2, {
      facades: ["catchUpPage"],
      internalSlots: ["catchUp"],
      internalsObject: () => JE2.internals ?? (JE2.internals = {})
    });
    return { host, ctx: ctx2, getApi: () => host.ApiClient, Emby: host.Emby };
  }

  // client/src/features/shared/wire.ts
  function currentLease(session, getApi2) {
    const epoch = session?.getEpoch(), user = getApi2?.()?.getCurrentUserId(), server = getApi2?.()?.getUrl("/");
    return () => (epoch === void 0 || session?.isCurrent(epoch) === true) && user === getApi2?.()?.getCurrentUserId() && server === getApi2?.()?.getUrl("/");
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

  // client/src/features/catchup/model.ts
  function readItem(value) {
    const v = object(value), tags = v.ImageTags == null ? {} : object(v.ImageTags), user = v.UserData == null ? {} : object(v.UserData);
    return {
      Id: string(v.Id),
      Name: string(v.Name),
      Type: optionalString(v.Type),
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
  function readPlayStates(value) {
    return array(object(value).Items, (value2) => {
      const v = object(value2), u = object(v.UserData);
      return { Id: string(v.Id), Played: optionalBoolean(u.Played) === true, PlayCount: number(u.PlayCount), PlaybackPositionTicks: number(u.PlaybackPositionTicks), LastPlayedDate: optionalString(u.LastPlayedDate) };
    });
  }
  function readLike(value, id) {
    const item = array(object(value).Items, object).find((v) => v.Id === id);
    return { likes: optionalBoolean(object(item?.UserData).Likes) };
  }

  // client/src/features/catchup/catchup-writes.ts
  var AT_ONCE = 4;
  var LONG_MS = 2 * 6e4;
  var LONG_AT_ONCE = 2;
  var LOOK_MS = 3e3;
  var STILL_LOOKS = 3;
  var pause = () => new Promise((resolve) => {
    setTimeout(resolve, LOOK_MS);
  });
  var byProxy = (status) => typeof status === "number" && ([408, 502, 503, 504].includes(status) || status >= 520 && status <= 527);
  var uncertain = (error) => error instanceof Error && (error.name === "MutationUncertainError" || "status" in error && byProxy(error.status));
  var untouched = (p) => !p.Played && !p.PlayCount && !p.PlaybackPositionTicks && !p.LastPlayedDate;
  var unchanged = (p) => p.Played && p.PlayCount > 0 && !p.PlaybackPositionTicks && !!p.LastPlayedDate;
  async function all(work) {
    const failed = (await Promise.allSettled(work)).find((result) => result.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
  }
  async function inTurn(items, step) {
    const rest = items.values();
    let failed = false;
    await all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
      for (const item of rest) {
        if (failed) return;
        try {
          await step(item);
        } catch (error) {
          failed = true;
          throw error;
        }
      }
    }));
  }
  function createWrites(JE2, api, jf) {
    const userId = () => api().getCurrentUserId();
    const played = (id) => `/UserPlayedItems/${id}?userId=${userId()}`;
    const rating = (id) => `/UserItems/${id}/Rating?userId=${userId()}`;
    const samePerson = () => {
      const same = currentLease(JE2.session, api);
      return () => {
        if (!same()) throw Error("The account changed");
      };
    };
    const statesOf = async (item, id) => readPlayStates(await jf(`/Items?userId=${userId()}&${item.Type === "Series" ? `ParentId=${id}&Recursive=true` : `Ids=${id}`}&Filters=IsNotFolder&EnableImages=false`));
    const likeOf = async (id) => readLike(await jf(`/Items?userId=${userId()}&Ids=${id}&EnableImages=false`), id);
    const happened = async (ask) => {
      try {
        return await ask();
      } catch {
        return void 0;
      }
    };
    async function write(work, ask, check, many = false) {
      try {
        await work();
        return true;
      } catch (error) {
        check();
        let there = await happened(ask);
        if (there === "not" && uncertain(error)) {
          await pause();
          check();
          there = await happened(ask);
        }
        if (there === "done") return true;
        if (there === "partly" || uncertain(error) && (many || there === void 0)) return false;
        throw error;
      }
    }
    let places = LONG_AT_ONCE;
    const waiting = [];
    async function mark(method, { id, states }, goesOut, swipe) {
      if (states.length < 2) {
        if (goesOut()) await jf(played(id), { method });
        return;
      }
      if (places) places--;
      else if (!await new Promise((go) => {
        waiting.push({ swipe, go });
      })) return;
      try {
        if (goesOut()) await jf(played(id), { method, timeoutMs: LONG_MS });
      } finally {
        const next = waiting.shift();
        if (next) next.go(true);
        else places++;
      }
    }
    async function ended(item, marked) {
      const check = samePerson();
      for (let before = -1, still = 0; still < STILL_LOOKS; ) {
        const states = (await Promise.all(marked.map(({ id }) => statesOf(item, id)))).flat(), now = states.filter((p) => p.Played).length;
        check();
        if (now === states.length) return;
        still = now === before ? still + 1 : 0;
        before = now;
        if (still < STILL_LOOKS) await pause();
      }
    }
    async function watch(swipe) {
      const { item } = swipe, ids = swipe.opts?.seasons || [item.Id], check = samePerson();
      const marked = await Promise.all(ids.map(async (id) => ({ id, states: await statesOf(item, id) })));
      check();
      if (swipe.cancelled) return true;
      swipe.prior = marked;
      const before = new Set(marked.flatMap(({ states }) => states).filter((p) => p.Played).map((p) => p.Id)), sent = [];
      const goesOut = (one) => {
        check();
        if (!swipe.cancelled) sent.push(one);
        return !swipe.cancelled;
      };
      const known = await write(() => all(marked.map((one) => mark("POST", one, () => goesOut(one), swipe))).finally(() => {
        swipe.prior = sent.length ? sent : void 0;
      }), async () => {
        const now = await Promise.all(ids.map((id) => statesOf(item, id)));
        if (now.every((states) => states.length > 0 && states.every((p) => p.Played))) return "done";
        return now.flat().some((p) => p.Played && !before.has(p.Id)) ? "partly" : "not";
      }, check, marked.some(({ states }) => states.length > 1));
      swipe.unsure = !known;
      return known;
    }
    async function restore(item, marked) {
      const check = samePerson(), whole = marked.filter(({ states }) => states.length > 0 && states.every(untouched));
      await inTurn(whole, async (one) => {
        check();
        const cleared = async () => {
          const left = new Set((await statesOf(item, one.id)).filter((p) => !p.Played).map((p) => p.Id));
          return one.states.every((p) => left.has(p.Id)) ? "done" : "partly";
        };
        const known = await write(() => mark("DELETE", one, () => {
          check();
          return true;
        }), cleared, check);
        if (!known) throw Error("No answer");
      });
      await inTurn(marked.filter((one) => !whole.includes(one)).flatMap(({ states }) => states).filter((p) => !unchanged(p)), async (p) => {
        check();
        if (!p.LastPlayedDate) await jf(played(p.Id), { method: "DELETE" });
        if (untouched(p)) return;
        check();
        await jf(`/UserItems/${p.Id}/UserData?userId=${userId()}`, { method: "POST", body: { Played: p.Played, PlayCount: p.PlayCount, PlaybackPositionTicks: p.PlaybackPositionTicks, LastPlayedDate: p.LastPlayedDate } });
      });
    }
    async function like(swipe) {
      const id = swipe.item.SeriesId || swipe.item.Id, check = samePerson(), prior = await likeOf(id);
      check();
      if (swipe.cancelled) return true;
      swipe.prior = prior;
      return write(() => jf(`${rating(id)}&likes=true`, { method: "POST" }), async () => (await likeOf(id)).likes === true ? "done" : "not", check);
    }
    return {
      /** Sends a swipe. One that was taken back meanwhile changes nothing. @returns Whether the server is known to have it. */
      send: (swipe) => swipe.dir === "right" ? watch(swipe) : like(swipe),
      /** A swipe that was taken back: what of it still waits in the line leaves it, and is not sent. */
      withdraw(swipe) {
        for (const one of waiting.filter((each) => each.swipe === swipe)) {
          waiting.splice(waiting.indexOf(one), 1);
          one.go(false);
        }
      },
      /** Takes it back on the server. Nothing was changed there when `prior` is not known. */
      async rewind({ item, prior, unsure }) {
        if (!prior) return;
        if (Array.isArray(prior)) {
          if (!unsure) return restore(item, prior);
          await ended(item, prior);
          await restore(item, prior);
          const played2 = new Set((await Promise.all(prior.map(({ id: id2 }) => statesOf(item, id2)))).flat().filter((p) => p.Played).map((p) => p.Id));
          if (prior.some(({ states }) => states.some((p) => !p.Played && played2.has(p.Id)))) throw Error("Marked again");
          return;
        }
        const id = item.SeriesId || item.Id;
        await (prior.likes === void 0 ? jf(rating(id), { method: "DELETE" }) : jf(`${rating(id)}&likes=${prior.likes}`, { method: "POST" }));
      }
    };
  }

  // client/src/features/catchup/catchup-core.ts
  var RANDOM_PAGE = 40;
  var LIST_PAGE = 200;
  var LIST_PAGES = 50;
  var KEPT_MS = 6 * 60 * 6e4;
  var AHEAD_MS = 5 * 6e4;
  var FRESH_MS = 5e3;
  var newPile = (mode) => ({ mode, queue: [], seen: /* @__PURE__ */ new Set(), loading: false, exhausted: false, at: performance.now() });
  function createCatchUp(JE2, api, navigate) {
    const state = { ...newPile("Movie"), undoStack: [], undoStacks: {}, undoUser: "", dismissed: /* @__PURE__ */ new Set(), pickerOpen: false };
    let generation = 0;
    const lease = () => {
      const captured = generation, current = currentLease(JE2.session, api);
      return () => captured === generation && current();
    };
    const reset = () => {
      generation++;
      state.loading = false;
      state.exhausted = false;
      state.queue = [];
      state.seen = /* @__PURE__ */ new Set();
      state.undoStack = [];
      state.pickerOpen = false;
    };
    const personLease = () => currentLease(JE2.session, api);
    const userId = () => api().getCurrentUserId();
    const jf = (path, options) => JE2.core.api.jf(path, { skipCache: true, ...options });
    const tt = (key, fallback, params) => {
      const out = JE2.t?.(key, params);
      return out && out !== key ? out : Object.entries(params || {}).reduce((s, [k, v]) => s.split(`{${k}}`).join(String(v)), fallback);
    };
    function h(tag, cls, text) {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      return e;
    }
    const icons = { undo: "undo", x: "close", info: "info_outline", bookmark: "bookmark_border", check: "check", activity: "history", refresh: "refresh" };
    const icon = (name) => {
      const i = h("i", "material-icons", icons[name]);
      i.setAttribute("aria-hidden", "true");
      return i;
    };
    const imageOf = (item) => item.ImageTags?.Primary ? { id: item.Id, tag: item.ImageTags.Primary } : item.SeriesPrimaryImageTag && item.SeriesId ? { id: item.SeriesId, tag: item.SeriesPrimaryImageTag } : null;
    const imageUrl = (im, width) => im ? api().getUrl(`/Items/${im.id}/Images/Primary`, { maxWidth: width, quality: 85, tag: im.tag }) : "";
    const legacyKey = () => `je-catchup-dismissed-${userId()}`;
    const dismissKey = () => `${legacyKey()}:${encodeURIComponent(api().getUrl("/"))}`;
    function storedDismissed() {
      const key = dismissKey(), saved = localStorage.getItem(key);
      if (saved !== null) return saved;
      const legacy = legacyKey(), owner = localStorage.getItem(`${legacy}:server`), server = api().getUrl("/");
      if (owner !== null && owner !== server) return "[]";
      const old = localStorage.getItem(legacy) || "[]";
      array(JSON.parse(old), string);
      try {
        localStorage.setItem(`${legacy}:server`, server);
        localStorage.setItem(key, old);
      } catch {
      }
      return old;
    }
    function loadDismissed() {
      try {
        state.dismissed = new Set(array(JSON.parse(storedDismissed()), string));
      } catch {
        state.dismissed = /* @__PURE__ */ new Set();
      }
    }
    function saveDismissed() {
      try {
        localStorage.setItem(dismissKey(), JSON.stringify([...state.dismissed]));
      } catch {
      }
    }
    const onTheWay = /* @__PURE__ */ new Set(), newest = /* @__PURE__ */ new Map(), rewinding = /* @__PURE__ */ new Map();
    const isHidden = (item) => state.dismissed.has(item.Id) || !!(item.SeriesId && state.dismissed.has(item.SeriesId)) || [...onTheWay].some((s) => !s.cancelled && s.dir === "right" && s.item.Id === item.Id);
    async function refill(into = state, current = lease()) {
      if (into.loading) return 0;
      into.loading = true;
      try {
        const page = async (part) => {
          const query = new URLSearchParams({ IncludeItemTypes: into.mode, Recursive: "true", Filters: "IsUnplayed", EnableTotalRecordCount: "false", ...part, Fields: "Overview,Genres,CommunityRating,RunTimeTicks,ProductionYear,ChildCount", ImageTypeLimit: "1", EnableImageTypes: "Primary" });
          const answer = await jf(`/Items?userId=${userId()}&${query}`), items = readItems(answer);
          if (!current()) return null;
          let added = 0;
          for (const item of items) if (!into.seen.has(item.Id) && !isHidden(item) && imageOf(item)) {
            into.seen.add(item.Id);
            into.queue.push(item);
            added++;
          }
          into.at = performance.now();
          return { added, end: Number(part.StartIndex ?? 0) + items.length, last: items.length < Number(part.Limit) };
        };
        const random = await page({ SortBy: "Random", Limit: String(RANDOM_PAGE) });
        if (!random || random.added || into.exhausted) return random?.added ?? 0;
        for (let start = 0, pages = 0, last = random.last; !last && pages < LIST_PAGES; pages++) {
          const next = await page({ SortBy: "SortName,DateCreated", SortOrder: "Ascending", Limit: String(LIST_PAGE), StartIndex: String(start) });
          if (!next || next.added) return next?.added ?? 0;
          start = next.end;
          last = next.last;
        }
        into.exhausted = true;
        return 0;
      } finally {
        if (current()) into.loading = false;
      }
    }
    const aside = /* @__PURE__ */ new Map();
    const drop = () => aside.clear();
    const put = (mode, entry) => {
      aside.set(mode, entry);
      window.addEventListener("je-hidden-content-changed", drop, { once: true });
    };
    const usable = (mode) => {
      const found = aside.get(mode);
      if (found && performance.now() - found.pile.at < (found.kept ? KEPT_MS : AHEAD_MS)) return found;
      aside.delete(mode);
      return void 0;
    };
    function ahead(mode) {
      if (usable(mode)) return;
      const pile = newPile(mode), entry = { pile };
      put(mode, entry);
      entry.coming = refill(pile, personLease()).then(() => {
        entry.coming = void 0;
      }, () => {
        if (aside.get(mode) === entry) aside.delete(mode);
      });
    }
    function keep(shown) {
      const { mode, seen, exhausted } = state, queue = [...shown, ...state.queue];
      for (const item of queue.splice(RANDOM_PAGE)) seen.delete(item.Id);
      if (queue.length) put(mode, { kept: true, pile: { mode, queue, seen, exhausted, at: performance.now(), loading: false } });
    }
    function shelve(mode, item, back) {
      const pile = usable(mode)?.pile;
      if (!pile) return;
      pile.queue = pile.queue.filter((q) => q.Id !== item.Id);
      if (back) {
        pile.queue.unshift(item);
        pile.seen.add(item.Id);
      }
    }
    function take() {
      const found = usable(state.mode);
      if (!found) return null;
      if (found.coming) return found.coming;
      aside.delete(state.mode);
      const { queue, seen, exhausted, at } = found.pile;
      if (!queue.length) return null;
      Object.assign(state, { queue, seen, exhausted, at });
      return found.kept || performance.now() - at > FRESH_MS ? "old" : "fresh";
    }
    const unwatched = async (items) => new Set(readItems(await jf(`/Items?userId=${userId()}&Ids=${items.map((item) => item.Id).join(",")}&Filters=IsUnplayed&EnableImages=false&EnableTotalRecordCount=false`)).map((item) => item.Id));
    const { send, withdraw, rewind } = createWrites(JE2, api, jf);
    const ACT_NAME = { right: "watched", left: "dismiss", up: "watchlist", down: "open" };
    const logEvent = (event) => {
      JE2.core.api.plugin("/catchup/event", { method: "POST", body: event, skipRetry: true }).catch(() => {
      });
    };
    const logSwipe = (item, dir, opts, ok) => logEvent({ type: "swipe", action: ACT_NAME[dir], itemId: item.Id, ok, seasons: dir === "right" && item.Type === "Series" ? opts?.numbers ?? ["all"] : void 0 });
    return { LOG: "🪼 Jellyfin Enhanced: Catch Up:", state, tt, h, icon, userId, jf, imageOf, imageUrl, navigateToItem: navigate, loadDismissed, saveDismissed, isHidden, refill: () => refill(), onTheWay, newest, rewinding, send, withdraw, rewind, ahead, keep, shelve, take, unwatched, forget: () => {
      drop();
      onTheWay.clear();
      newest.clear();
      rewinding.clear();
    }, ACT_NAME, logEvent, logSwipe, reset, lease };
  }
  var { ctx, getApi, Emby } = catchupHost();
  var JE = ctx?.core;
  if (ctx && JE?.pluginConfig?.CatchUpEnabled) {
    if (!ctx.own.catchUp) {
      const runtime = createCatchUp(JE, () => {
        const api = getApi();
        if (!api) throw Error("Jellyfin API unavailable");
        return api;
      }, (id) => {
        try {
          if (Emby?.Page?.showItem) {
            Emby.Page.showItem(id);
            return;
          }
        } catch {
        }
        window.location.hash = `#!/details?id=${id}`;
      });
      ctx.own.catchUp = runtime;
      JE.session?.onUserChange("catchup", () => {
        runtime.deck?.dispose();
        runtime.reset();
        runtime.forget();
        runtime.state.dismissed.clear();
        runtime.state.undoStacks = {};
      });
    }
  }
})();
})();
//# sourceMappingURL=catchup-core.js.map
