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
  function readState(Id, value) {
    const u = object(value);
    return { Id, Played: optionalBoolean(u.Played) === true, PlayCount: number(u.PlayCount), PlaybackPositionTicks: number(u.PlaybackPositionTicks), LastPlayedDate: optionalString(u.LastPlayedDate) };
  }
  function readEachPlayState(value) {
    return array(object(value).Items, (item) => {
      try {
        const v = object(item);
        const season = optionalString(v.SeasonId);
        return { ...readState(string(v.Id), v.UserData), SeasonId: season && /[^0-]/.test(season) ? season : void 0 };
      } catch {
        return void 0;
      }
    });
  }
  function readVersionState(Id, value) {
    return { ...readState(Id, value), version: true };
  }
  function readVersionCount(value) {
    return array(object(value).Items, (item) => optionalNumber(object(item).MediaSourceCount) ?? 1)[0] ?? 1;
  }
  function readVersions(value) {
    return array(object(value).Items, (item) => array(object(item).MediaSources, (source) => string(object(source).Id))).flat();
  }
  function readMarkedDate(value) {
    return Date.parse(optionalString(object(value).LastPlayedDate) ?? "");
  }
  function readServerTime(value) {
    return Date.parse(optionalString(object(value).ResponseTransmissionTime) ?? "");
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
  var SOON_MS = 3e4;
  var NEXT_MS = 1e4;
  var CLOCK_MS = 5e3;
  var pause = () => new Promise((resolve) => {
    setTimeout(resolve, LOOK_MS);
  });
  var byProxy = (status) => typeof status === "number" && ([408, 502, 503, 504].includes(status) || status >= 520 && status <= 527);
  var uncertain = (error) => error instanceof Error && (error.name === "MutationUncertainError" || "status" in error && byProxy(error.status));
  var untouched = (p) => !p.Played && !p.PlayCount && !p.PlaybackPositionTicks && !p.LastPlayedDate;
  var unchanged = (p) => p.Played && p.PlayCount > 0 && !p.PlaybackPositionTicks && !!p.LastPlayedDate;
  var sameDate = (a, b) => a === b || Math.abs(Date.parse(a ?? "") - Date.parse(b ?? "")) < 1e3;
  var same = (a, b) => a.Played === b.Played && a.PlayCount === b.PlayCount && a.PlaybackPositionTicks === b.PlaybackPositionTicks && sameDate(a.LastPlayedDate, b.LastPlayedDate);
  var whole = ({ Played, PlayCount, PlaybackPositionTicks, LastPlayedDate }) => ({ Played, PlayCount, PlaybackPositionTicks, LastPlayedDate });
  var inVersions = (states) => states.some((p) => p.version);
  var setTimes = (one, since = NaN, answered = NaN) => {
    if (!Number.isNaN(since)) one.since = since;
    if (!Number.isNaN(answered)) one.answered = answered;
  };
  function follow(one, now) {
    const { since = NaN, answered = NaN } = one;
    if (answered - since <= SOON_MS) {
      one.until = answered;
      return;
    }
    const given = (p, there = now.get(p.Id)) => !p.LastPlayedDate && there?.Played && !there.PlaybackPositionTicks && there.LastPlayedDate ? [Date.parse(there.LastPlayedDate)] : [];
    const dates = one.states.flatMap((p) => given(p)).sort((a, b) => a - b), within = (ms, date = NaN, last = NaN) => date >= last && date - last <= ms;
    if (one.until === void 0) {
      const first = dates.find((date) => within(SOON_MS, date, since)) ?? dates.find((date, i) => within(NEXT_MS, dates[i + 1], date));
      if (first === void 0) return;
      one.since = one.until = first;
    }
    for (const date of dates) if (within(NEXT_MS, date, one.until)) one.until = date;
  }
  function dated(now, before, { since = NaN, answered, until = since }) {
    if (before.LastPlayedDate || !now.LastPlayedDate || before.version) return sameDate(now.LastPlayedDate, before.LastPlayedDate) ? "all" : "leave";
    const date = Date.parse(now.LastPlayedDate);
    return date >= since && date <= until ? "all" : date > (until === answered ? until : until + LONG_MS) ? "leave" : "unknown";
  }
  function judge(now, before, one) {
    if (same(now, before)) return "all";
    const plays = now.PlayCount - (before.version ? before.PlayCount : Math.max(before.PlayCount, 1));
    if (!now.Played) return now.PlaybackPositionTicks || !before.PlaybackPositionTicks ? "nothing" : untouched(now) ? { ...whole(before), Played: false } : { PlaybackPositionTicks: before.PlaybackPositionTicks };
    if (now.PlaybackPositionTicks) return before.Played ? "nothing" : plays > 1 ? "unknown" : { Played: false };
    const left = now.later && !sameDate(now.later, before.later) ? plays > 0 ? "unknown" : "all" : dated(now, before, one);
    return left === "all" && plays > 0 ? { Played: before.Played, PlaybackPositionTicks: before.PlaybackPositionTicks } : left;
  }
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
      const same2 = currentLease(JE2.session, api);
      return () => {
        if (!same2()) throw Error("The account changed");
      };
    };
    const listOf = (item, id, fields = "") => jf(`/Items?userId=${userId()}&${item.Type === "Series" ? `ParentId=${id}&Recursive=true` : `Ids=${id}`}${fields && `&Fields=${fields}`}&Filters=IsNotFolder&EnableImages=false`);
    async function readStates(item, id) {
      const film = item.Type !== "Series", list = await listOf(item, id, film ? "MediaSourceCount" : ""), states = readEachPlayState(list), [main] = states;
      if (!film || !main || readVersionCount(list) < 2) return states;
      const others = readVersions(await listOf(item, id, "MediaSources")).filter((version) => version !== id);
      const versions = await Promise.all(others.map(async (version) => readVersionState(version, await jf(`/UserItems/${version}/UserData?userId=${userId()}`))));
      const later = versions.find((p) => p.LastPlayedDate === main.LastPlayedDate)?.LastPlayedDate;
      return [later ? { ...main, LastPlayedDate: void 0, later } : main, ...versions];
    }
    const statesOf = async (item, id) => (await readStates(item, id)).map((p) => {
      if (!p) throw Error("No play state");
      return p;
    });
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
    const cleared = /* @__PURE__ */ new WeakSet();
    let places = LONG_AT_ONCE;
    const waiting = [];
    async function mark(method, { id, states }, goesOut, swipe) {
      if (states.length < 2 || inVersions(states)) return await goesOut() ? jf(played(id), { method }) : void 0;
      if (places) places--;
      else if (!await new Promise((go) => {
        waiting.push({ swipe, go });
      })) return void 0;
      try {
        return await goesOut() ? await jf(played(id), { method, timeoutMs: LONG_MS }) : void 0;
      } finally {
        const next = waiting.shift();
        if (next) next.go(true);
        else places++;
      }
    }
    async function ended(item, marked) {
      const check = samePerson();
      for (let before = -1, still = 0; ; ) {
        const states = (await Promise.all(marked.map(({ id }) => statesOf(item, id)))).flat(), now = states.filter((p) => p.Played).length;
        check();
        still = now === before ? still + 1 : 0;
        if (now === states.length || still === STILL_LOOKS) return states;
        before = now;
        await pause();
      }
    }
    async function serverClock() {
      const asked = Date.now(), time = await jf("/GetUtcTime", { timeoutMs: CLOCK_MS }).then(readServerTime).catch(() => NaN), told = Date.now();
      return { earliest: () => time + Date.now() - told, latest: () => time + Date.now() - asked };
    }
    async function watch(swipe) {
      const { item } = swipe, ids = swipe.opts?.seasons || [item.Id], check = samePerson();
      const [clock, ...marked] = await Promise.all([serverClock(), ...ids.map(async (id) => ({ id, states: await statesOf(item, id) }))]);
      check();
      if (swipe.cancelled) return true;
      swipe.prior = marked;
      const before = new Set(marked.flatMap(({ states }) => states).filter((p) => p.Played).map((p) => p.Id)), sent = [];
      const goesOut = (one) => {
        check();
        if (!swipe.cancelled) {
          sent.push(one);
          setTimes(one, clock.earliest());
        }
        return !swipe.cancelled;
      };
      const known = await write(() => all(marked.map(async (one) => {
        const answer = await mark("POST", one, () => goesOut(one), swipe);
        const date = answer && item.Type !== "Series" ? readMarkedDate(answer) : NaN;
        if (Number.isNaN(date)) setTimes(one, one.since, clock.latest());
        else setTimes(one, date, date);
      })).finally(() => {
        swipe.prior = sent.length ? sent : void 0;
      }), async () => {
        const now = await Promise.all(ids.map((id) => statesOf(item, id)));
        if (now.every((states) => states.length > 0 && states.every((p) => p.Played))) return "done";
        return now.flat().some((p) => p.Played && !before.has(p.Id)) ? "partly" : "not";
      }, check, marked.some(({ states }) => states.length > 1));
      swipe.unsure = !known;
      return known;
    }
    async function restore({ item }, marked) {
      const check = samePerson(), alone = /* @__PURE__ */ new Set(), single = [], seasons = [];
      let unread = false;
      const swiped = new Map(marked.flatMap(({ states }) => states.map((p) => [p.Id, p])));
      async function look(one) {
        check();
        const read = await readStates(item, one.id), now = new Map(read.flatMap((p) => p ? [[p.Id, p]] : []));
        check();
        follow(one, now);
        const film = inVersions(one.states), mine = [];
        const left = one.states.filter((p) => !unchanged(p)).map((p) => {
          const there = now.get(p.Id);
          return [p, !there ? "unread" : cleared.has(p) && untouched(there) ? "all" : judge(there, p, one)];
        });
        const finished = film && left.some(([, its]) => its === "leave");
        for (const [p, its] of left) {
          const what = finished ? "leave" : its;
          if (what === "all") mine.push({ p });
          else if (typeof what === "object") mine.push({ p, part: what });
          else if (what !== "nothing") {
            alone.add(p.Id);
            if (what === "unread" && !one.told?.has(p.Id)) {
              unread = true;
              (one.told ?? (one.told = /* @__PURE__ */ new Set())).add(p.Id);
            }
          }
        }
        const before = new Set(one.states.map((p) => p.Id)), every = mine.length === before.size && mine.every(({ part }) => !part);
        if (film) {
          for (const { p, part } of mine) {
            if (every) cleared.add(p);
            if (!every || !untouched(p)) single.push({ p, part: part ?? whole(p) });
          }
          return every;
        }
        const free = (p, was = swiped.get(p.Id)) => untouched(p) || was && untouched(was) && judge(p, was, one) === "all";
        if (every && mine.every(({ p }) => untouched(p)) && read.every((p) => p && (before.has(p.Id) || free(p)))) return true;
        const clear = new Set(mine.filter(({ p, part }) => !part && untouched(p)).map(({ p }) => p)), inSeason = /* @__PURE__ */ new Map(), rest = new Set(mine);
        if (one.id === item.Id) {
          for (const p of one.states) if (p.SeasonId) {
            const season = inSeason.get(p.SeasonId);
            if (season) season.push(p);
            else inSeason.set(p.SeasonId, [p]);
          }
        }
        for (const [id, states] of inSeason) if (inSeason.size > 1 && states.length > 1 && states.every((p) => clear.has(p))) {
          seasons.push({ ...one, id, states, told: one.told ?? (one.told = /* @__PURE__ */ new Set()) });
          for (const each of mine) if (each.p.SeasonId === id) rest.delete(each);
        }
        single.push(...rest);
        return false;
      }
      const putBack = async (one) => {
        if (!one.states.length || !(inVersions(one.states) || one.states.every(untouched))) {
          await look(one);
          return;
        }
        let sent = false;
        const gone = async () => {
          if (!sent) throw Error("Nothing was sent");
          const left = new Set((await statesOf(item, one.id)).filter((p) => !p.Played).map((p) => p.Id));
          return one.states.every((p) => left.has(p.Id)) ? "done" : "partly";
        };
        const known = await write(() => mark("DELETE", one, async () => sent = await look(one)), gone, check);
        if (!known) throw Error("No answer");
      };
      await inTurn(marked, putBack);
      await inTurn(seasons, putBack);
      await inTurn(single, async ({ p, part }) => {
        check();
        if (!part && !p.LastPlayedDate) {
          cleared.add(p);
          await jf(played(p.Id), { method: "DELETE" });
        }
        if (!part && untouched(p)) return;
        check();
        await jf(`/UserItems/${p.Id}/UserData?userId=${userId()}`, { method: "POST", body: part ?? whole(p) });
      });
      if (unread) throw Error("Not everything could be read");
      return alone;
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
      /** Takes it back on the server. Nothing was changed there when `prior` is not known. @returns Whether something stays marked, as it may have been watched since. */
      async rewind(swipe) {
        const { item, prior, unsure } = swipe;
        if (!prior) return false;
        if (Array.isArray(prior)) {
          if (unsure) await ended(item, prior);
          const alone = await restore(swipe, prior);
          if (!unsure) return alone.size > 0;
          const played2 = new Set((await Promise.all(prior.map(({ id: id2 }) => statesOf(item, id2)))).flat().filter((p) => p.Played).map((p) => p.Id));
          if (prior.some(({ states }) => states.some((p) => !p.Played && played2.has(p.Id) && !alone.has(p.Id)))) throw Error("Marked again");
          return alone.size > 0;
        }
        const id = item.SeriesId || item.Id, check = samePerson(), { likes } = await likeOf(id);
        check();
        if (likes !== true && likes !== prior.likes) return false;
        await (prior.likes === void 0 ? jf(rating(id), { method: "DELETE" }) : jf(`${rating(id)}&likes=${prior.likes}`, { method: "POST" }));
        return false;
      }
    };
  }

  // client/src/features/catchup/catchup-core.ts
  var RANDOM_PAGE = 40;
  var LIST_PAGE = 200;
  var LIST_PAGES = 50;
  var LEARN_PAGE = 100;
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
    const readDismissed = () => new Set(array(JSON.parse(storedDismissed()), string));
    const numbersKey = () => `${dismissKey()}:numbers`;
    let numbers = /* @__PURE__ */ new Map(), dismissedNumbers = /* @__PURE__ */ new Set();
    const asked = /* @__PURE__ */ new Set();
    const numberOf = (item) => {
      const tmdb = item.ProviderIds?.Tmdb, kind = item.Type === "Movie" ? "movie" : item.Type === "Series" ? "tv" : "";
      return tmdb && kind && /^\d+$/.test(tmdb) && Number(tmdb) > 0 ? `${kind}:${tmdb}` : "";
    };
    const countNumbers = () => {
      numbers = new Map([...numbers].filter(([id, number2]) => number2 && state.dismissed.has(id)));
      dismissedNumbers = new Set(numbers.values());
    };
    function readNumbers() {
      try {
        for (const [id, number2] of Object.entries(object(JSON.parse(localStorage.getItem(numbersKey()) || "{}")))) if (!numbers.has(id)) numbers.set(id, string(number2));
      } catch {
      }
    }
    function loadDismissed() {
      try {
        state.dismissed = readDismissed();
      } catch {
        state.dismissed = /* @__PURE__ */ new Set();
      }
      numbers = /* @__PURE__ */ new Map();
      readNumbers();
      countNumbers();
    }
    function saveNumbers(list) {
      countNumbers();
      try {
        localStorage.setItem(numbersKey(), JSON.stringify(Object.fromEntries([...numbers].filter(([id]) => list.has(id)))));
      } catch {
      }
    }
    function dismiss(item, back = false) {
      const id = item.SeriesId || item.Id, number2 = numberOf(item);
      readNumbers();
      if (!back && number2 && !item.SeriesId) numbers.set(id, number2);
      const change = (list2) => {
        if (!back) {
          list2.add(id);
          return;
        }
        list2.delete(id);
        for (const [other, its] of numbers) if (its === number2) list2.delete(other);
      };
      change(state.dismissed);
      let list = state.dismissed;
      try {
        list = readDismissed();
        change(list);
      } catch {
      }
      for (const other of list) state.dismissed.add(other);
      try {
        localStorage.setItem(dismissKey(), JSON.stringify([...list]));
      } catch {
      }
      saveNumbers(list);
    }
    async function learnNumbers() {
      const current = personLease(), unknown = [...state.dismissed].filter((id) => !numbers.has(id) && !asked.has(id));
      let learned = false;
      for (let at = 0; at < unknown.length; at += LEARN_PAGE) {
        const ids = unknown.slice(at, at + LEARN_PAGE);
        for (const id of ids) asked.add(id);
        let items;
        try {
          items = readItems(await jf(`/Items?userId=${userId()}&Ids=${ids.map((id) => encodeURIComponent(id)).join(",")}&Fields=ProviderIds&EnableImages=false&EnableUserData=false&EnableTotalRecordCount=false`));
        } catch (e) {
          if (current()) for (const id of ids) asked.delete(id);
          throw e;
        }
        if (!current()) return false;
        const found = items.filter((item) => state.dismissed.has(item.Id) && numberOf(item));
        if (!found.length) continue;
        learned = true;
        readNumbers();
        for (const item of found) numbers.set(item.Id, numberOf(item));
        let list = state.dismissed;
        try {
          list = readDismissed();
        } catch {
        }
        saveNumbers(list);
      }
      return learned;
    }
    const onTheWay = /* @__PURE__ */ new Set(), newest = /* @__PURE__ */ new Map(), rewinding = /* @__PURE__ */ new Map();
    const isHidden = (item) => state.dismissed.has(item.Id) || !!(item.SeriesId && state.dismissed.has(item.SeriesId)) || dismissedNumbers.has(numberOf(item)) || [...onTheWay].some((s) => !s.cancelled && s.dir === "right" && s.item.Id === item.Id);
    async function refill(into = state, current = lease()) {
      if (into.loading) return 0;
      into.loading = true;
      try {
        const page = async (part) => {
          const query = new URLSearchParams({ IncludeItemTypes: into.mode, Recursive: "true", Filters: "IsUnplayed", EnableTotalRecordCount: "false", ...part, Fields: "Overview,Genres,CommunityRating,RunTimeTicks,ProductionYear,ChildCount,ProviderIds", ImageTypeLimit: "1", EnableImageTypes: "Primary" });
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
    return { LOG: "🪼 Jellyfin Enhanced: Catch Up:", state, tt, h, icon, userId, jf, imageOf, imageUrl, navigateToItem: navigate, loadDismissed, dismiss, learnNumbers, isHidden, refill: () => refill(), onTheWay, newest, rewinding, send, withdraw, rewind, ahead, keep, shelve, take, unwatched, forget: () => {
      drop();
      asked.clear();
      numbers.clear();
      dismissedNumbers.clear();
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
