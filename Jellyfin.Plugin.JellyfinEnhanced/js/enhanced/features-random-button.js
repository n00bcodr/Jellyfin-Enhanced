(() => {
"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };

  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }
  function publishSharedModules(modules) {
    const JE3 = window.JellyfinEnhanced;
    if (!JE3) return;
    const core = JE3.core ?? (JE3.core = {});
    let registry = core.sharedModules;
    if (!registry) {
      registry = /* @__PURE__ */ Object.create(null);
      Object.defineProperty(core, "sharedModules", { value: registry, configurable: true, writable: true, enumerable: false });
    }
    for (const [id, namespace] of Object.entries(modules)) registry[id] ?? (registry[id] = namespace);
  }

  // client/src/features/details-providers/wire.ts
  var wire_exports = {};
  __export(wire_exports, {
    bool: () => bool,
    decodeDetailsItem: () => decodeDetailsItem,
    decodeItems: () => decodeItems,
    errorMessage: () => errorMessage,
    errorShape: () => errorShape,
    field: () => field,
    int: () => int,
    isRecord: () => isRecord,
    list: () => list,
    num: () => num,
    providerId: () => providerId,
    str: () => str,
    stringList: () => stringList,
    text: () => text
  });
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function field(value, key) {
    return isRecord(value) ? value[key] : void 0;
  }
  function str(value) {
    return typeof value === "string" ? value : void 0;
  }
  function text(value) {
    return typeof value === "string" && value !== "" ? value : void 0;
  }
  function num(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : void 0;
  }
  function int(value) {
    return typeof value === "number" && Number.isInteger(value) ? value : void 0;
  }
  function bool(value) {
    return typeof value === "boolean" ? value : void 0;
  }
  function list(value) {
    return Array.isArray(value) ? value : [];
  }
  function stringList(value) {
    return list(value).filter((entry) => typeof entry === "string");
  }
  function providerId(value) {
    if (typeof value === "string") return value || void 0;
    if (typeof value === "number" && Number.isFinite(value) && value !== 0) return String(value);
    return void 0;
  }
  function decodeProviderIds(value) {
    const ids = {};
    if (!isRecord(value)) return ids;
    const tmdb = providerId(value.Tmdb), imdb = providerId(value.Imdb), tvdb = providerId(value.Tvdb);
    const aniList = providerId(value.AniList), anilist = providerId(value.Anilist);
    if (tmdb !== void 0) ids.Tmdb = tmdb;
    if (imdb !== void 0) ids.Imdb = imdb;
    if (tvdb !== void 0) ids.Tvdb = tvdb;
    if (aniList !== void 0) ids.AniList = aniList;
    if (anilist !== void 0) ids.Anilist = anilist;
    return ids;
  }
  function decodeStreams(value) {
    if (!Array.isArray(value)) return void 0;
    return value.filter(isRecord).map((stream) => {
      const result = {};
      const type = str(stream.Type), language = str(stream.Language), bitRate = num(stream.BitRate);
      if (type !== void 0) result.Type = type;
      if (language !== void 0) result.Language = language;
      if (bitRate !== void 0) result.BitRate = bitRate;
      return result;
    });
  }
  function decodeSources(value) {
    if (!Array.isArray(value)) return void 0;
    return value.map((source2) => {
      const result = {};
      const id = str(field(source2, "Id")), streams = decodeStreams(field(source2, "MediaStreams")), bitrate = num(field(source2, "Bitrate"));
      if (id !== void 0) result.Id = id;
      if (streams !== void 0) result.MediaStreams = streams;
      if (bitrate !== void 0) result.Bitrate = bitrate;
      return result;
    });
  }
  function set(item, key, value) {
    if (value !== void 0) item[key] = value;
  }
  function decodeDetailsItem(value) {
    if (!isRecord(value)) return null;
    const item = { ProviderIds: decodeProviderIds(value.ProviderIds), SeriesProviderIds: decodeProviderIds(value.SeriesProviderIds) };
    set(item, "Id", str(value.Id));
    set(item, "Type", str(value.Type));
    set(item, "Name", str(value.Name));
    set(item, "SeriesId", str(value.SeriesId));
    set(item, "SeriesName", str(value.SeriesName));
    set(item, "IndexNumber", num(value.IndexNumber));
    set(item, "ParentIndexNumber", num(value.ParentIndexNumber));
    set(item, "PremiereDate", str(value.PremiereDate));
    set(item, "DisplayOrder", str(value.DisplayOrder));
    set(item, "MediaSources", decodeSources(value.MediaSources));
    set(item, "MediaStreams", decodeStreams(value.MediaStreams));
    set(item, "FirstEpisodeId", str(field(value.FirstEpisode, "Id")));
    if (Array.isArray(value.Tags)) item.Tags = stringList(value.Tags);
    const userData = value.UserData;
    set(item, "Played", bool(field(userData, "Played")));
    set(item, "PlayedPercentage", num(field(userData, "PlayedPercentage")));
    set(item, "UnplayedItemCount", num(field(userData, "UnplayedItemCount")));
    return item;
  }
  function decodeItems(value) {
    return list(field(value, "Items")).map(decodeDetailsItem).filter((item) => item !== null);
  }
  function errorShape(error) {
    const shape = {};
    const status = num(field(error, "status")), message = str(field(error, "message"));
    const json = field(error, "responseJSON");
    const code = str(field(json, "code")), responseMessage = str(field(json, "message"));
    const retry = num(field(json, "retryAfterSeconds"));
    if (status !== void 0) shape.status = status;
    if (message !== void 0) shape.message = message;
    if (code !== void 0) shape.responseCode = code;
    if (responseMessage !== void 0) shape.responseMessage = responseMessage;
    if (retry !== void 0) shape.retryAfterSeconds = retry;
    return shape;
  }
  function errorMessage(error) {
    return errorShape(error).message || "";
  }

  // client/src/features/details-providers/page.ts
  var page_exports = {};
  __export(page_exports, {
    detailsLease: () => detailsLease,
    hashItemId: () => hashItemId,
    lookupDetailsItem: () => lookupDetailsItem,
    lookupItem: () => lookupItem,
    removeFirst: () => removeFirst,
    sessionLease: () => sessionLease,
    visibleDetailPage: () => visibleDetailPage
  });

  // client/src/features/details-providers/host.ts
  var host_exports = {};
  __export(host_exports, {
    api: () => api,
    bridge: () => bridge,
    browserTranslator: () => browserTranslator,
    currentUserId: () => currentUserId,
    dashboard: () => dashboard,
    detailsContext: () => detailsContext,
    embyPage: () => embyPage,
    hasApi: () => hasApi,
    serverId: () => serverId
  });
  function hostWindow() {
    return window;
  }
  function bridge(feature) {
    const host = window;
    const JE3 = host.JellyfinEnhanced;
    if (!JE3) throw new Error(`${feature} loaded before Jellyfin Enhanced`);
    return JE3;
  }
  function api() {
    const client = hostWindow().ApiClient;
    if (!client) throw new Error("Jellyfin ApiClient unavailable");
    return client;
  }
  function hasApi() {
    return hostWindow().ApiClient !== void 0;
  }
  function currentUserId() {
    const id = hostWindow().ApiClient?.getCurrentUserId();
    return typeof id === "string" && id ? id : null;
  }
  function serverId() {
    const id = api().serverId();
    return typeof id === "string" ? id : "";
  }
  function dashboard() {
    return hostWindow().Dashboard;
  }
  function embyPage() {
    return hostWindow().Emby?.Page;
  }
  function browserTranslator() {
    return hostWindow().Translator;
  }
  function detailsContext(JE3) {
    const holder = JE3;
    return featureContext("details-providers", JE3, {
      internalSlots: ["features"],
      internalsObject: () => holder.internals ?? (holder.internals = {})
    });
  }

  // client/src/features/shared/details-drawn.ts
  function visibleDetailPage() {
    return document.querySelector("#itemDetailPage:not(.hide)");
  }

  // client/src/features/details-providers/page.ts
  function hashItemId(hash = window.location.hash) {
    try {
      return new URLSearchParams(hash.split("?")[1] ?? "").get("id");
    } catch {
      return null;
    }
  }
  function lookupItem(helpers, itemId, withUser, userId = currentUserId()) {
    if (helpers?.getItemCached) {
      return withUser ? helpers.getItemCached(itemId, { userId }) : helpers.getItemCached(itemId);
    }
    return api().getItem(userId, itemId);
  }
  async function lookupDetailsItem(helpers, itemId, withUser, userId = currentUserId()) {
    return decodeDetailsItem(await lookupItem(helpers, itemId, withUser, userId));
  }
  function detailsLease(session, itemId, page) {
    const sameSession = sessionLease(session);
    return {
      itemId,
      page,
      current: () => sameSession() && hashItemId() === itemId && page.isConnected && visibleDetailPage() === page
    };
  }
  function sessionLease(session) {
    const epoch = session?.getEpoch();
    const userId = currentUserId();
    const client = api();
    const root = client.getUrl("/");
    const token = client.accessToken();
    return () => hasApi() && api() === client && client.getUrl("/") === root && client.accessToken() === token && (!session || epoch === void 0 || session.isCurrent(epoch)) && currentUserId() === userId;
  }
  function removeFirst(page, selector) {
    const root = page || visibleDetailPage() || document;
    const section = root.querySelector(selector);
    section?.parentNode?.removeChild(section);
  }

  // client/generated-shared/publish/js/enhanced/features-random-button.js.ts
  publishSharedModules({ "features/details-providers/wire": wire_exports, "features/details-providers/page": page_exports, "features/details-providers/host": host_exports });

  // client/src/features/details-providers/random-domain.ts
  var DOTS = [
    [[12, 12]],
    [[15, 9], [9, 15]],
    [[16, 8], [12, 12], [8, 16]],
    [[16, 8], [8, 8], [8, 16], [16, 16]],
    [[16, 8], [8, 8], [8, 16], [16, 16], [12, 12]],
    [[16, 8], [16, 12], [16, 16], [8, 8], [8, 12], [8, 16]]
  ];
  var DICE_FACES = DOTS.map((dots) => `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="je-dice-icon"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/>${dots.map(([x, y]) => `<path d="M${Number(x)} ${Number(y)}h.01"/>`).join("")}</svg>`);
  function randomDiceFace(random2, excludeIndex) {
    let face;
    do {
      face = Math.floor(random2() * DICE_FACES.length);
    } while (face === excludeIndex);
    return face;
  }
  var CONTAINER_TYPES = ["Playlist", "BoxSet"];
  function isContainer(item) {
    return item !== null && item.Type !== void 0 && CONTAINER_TYPES.includes(item.Type);
  }
  function includeItemTypes(settings, inContainer) {
    const types = [];
    if (settings.randomIncludeMovies) types.push("Movie");
    if (settings.randomIncludeShows) types.push("Series", ...inContainer ? ["Episode"] : []);
    return types.join(",");
  }
  function candidatesPath(userId, settings, parentId) {
    const scope = parentId ? `ParentId=${encodeURIComponent(parentId)}` : "Recursive=true";
    const unwatched = settings.randomUnwatchedOnly ? "&Filters=IsUnplayed" : "";
    return `/Items?userId=${userId}&IncludeItemTypes=${includeItemTypes(settings, !!parentId)}&${scope}${unwatched}&SortBy=Random&Limit=100&Fields=ExternalUrls&EnableTotalRecordCount=false`;
  }
  function filterUnwatched(settings, items2) {
    if (!settings.randomUnwatchedOnly) return items2;
    return items2.filter((item) => item.Type === "Series" ? (item.UnplayedItemCount ?? 0) > 0 : !item.Played);
  }
  function shuffled(entries, random2) {
    const left = [...entries], drawn2 = [];
    while (left.length) drawn2.push(...left.splice(Math.floor(random2() * left.length), 1));
    return drawn2;
  }
  function detailsRoute(itemId, serverId2) {
    return `/details?id=${itemId}${serverId2 ? `&serverId=${serverId2}` : ""}`;
  }

  // client/src/features/details-providers/item-ahead.ts
  var JE = bridge("Item pages");
  var _a;
  var internal = (_a = detailsContext(JE).own).features ?? (_a.features = {});
  var MAX_ITEMS = 4;
  var LIFE_MS = 1e4;
  var MAX_POINTED = 2;
  var REST_MS = { mouse: 90, touch: 60, focus: 200 };
  var SETTLED_MS = 3e3;
  var LINK = 'a[href*="details?id="], .card[data-id], .listItem[data-id]';
  var TYPES = ["Movie", "Series", "Season", "Episode", "Person", "BoxSet"];
  var ANSWERED = /^\/(?:item-stats|awards|mdblist-ratings|(?:reviews|ddd|tmdb|jellyseerr)\/(?:movie|tv))\//;
  var nothing = () => ({ answers: /* @__PURE__ */ new Map(), missing: [] });
  var items = /* @__PURE__ */ new Map();
  var pointed = 0;
  var isDetails = (hash) => /^#!?\/?details\b/i.test(hash);
  var entryOf = (itemId) => {
    const entry = itemId ? items.get(itemId) : void 0;
    return entry?.live() ? entry : null;
  };
  async function askFor(itemId) {
    const settings = (JE.initialized ? JE.currentSettings : JE.loadSettings?.()) ?? {}, config = JE.pluginConfig ?? {};
    const stats = !!(settings.showWatchProgress || settings.showFileSizes), audio = !!settings.showAudioLanguages;
    if (!stats && !audio && !config.ShowReviews && !config.ShowUserReviews && !config.ShowAwards && !config.MdblistRatingsEnabled && !config.DoesTheDogDieEnabled && !config.ElsewhereEnabled && !config.ShowReleaseDates) return nothing();
    const { manager, authHeaders } = JE.core.api;
    const response = await manager.fetchWithRetry(
      api().getUrl(`/JellyfinEnhanced/item-page/${encodeURIComponent(itemId)}`, { stats, audio }),
      { headers: authHeaders() },
      { ...manager.CONFIG.retry, maxAttempts: 1, timeoutBudgetMs: LIFE_MS }
    );
    const body = await response.json(), answers = field(body, "answers");
    return { answers: new Map(isRecord(answers) ? Object.entries(answers) : []), missing: stringList(field(body, "missing")), body };
  }
  function prepare(itemId) {
    const userId = currentUserId();
    if (!userId || entryOf(itemId)) return null;
    items.delete(itemId);
    letJellyfinJoin(api());
    const mine = sessionLease(JE.session), until = Date.now() + LIFE_MS;
    const known = askFor(itemId).catch(nothing);
    const item = JE.helpers.getItemCached(itemId, { userId, forceRefresh: true }).catch(() => null);
    void item.then((value) => {
      const seriesId = str(field(value, "SeriesId"));
      if (seriesId && mine()) return JE.helpers.getItemCached(seriesId, { userId });
    }).catch(() => {
    });
    items.set(itemId, { live: () => Date.now() < until && mine(), known, item });
    for (const oldest of items.keys()) if (items.size > MAX_ITEMS) items.delete(oldest);
    return Promise.all([known, item]);
  }
  async function askMissing(itemId) {
    const entry = entryOf(itemId), known = await entry?.known;
    if (!entry || !known || entryOf(itemId) !== entry || hashItemId() !== itemId) return;
    const { plugin, manager } = JE.core.api;
    for (const address of known.missing.splice(0)) {
      if (manager.getCached(address.replace(/^\/(\w+)/, "$1:")) !== null) continue;
      const answer = plugin(address, { skipCache: true, priority: "low" });
      answer.catch(() => {
      });
      known.answers.set(address, answer);
    }
  }
  async function take(itemId, entry, path) {
    const { answers } = await entry.known;
    if (items.get(itemId) !== entry) return void 0;
    const answer = answers.get(path);
    answers.delete(path);
    return answer;
  }
  JE.core.api.manager.usePrepared((url) => {
    const root = api().getUrl("/JellyfinEnhanced");
    const path = url.startsWith(root) ? url.slice(root.length) : "";
    const itemId = hashItemId(), entry = ANSWERED.test(path) ? entryOf(itemId) : null;
    return itemId && entry ? take(itemId, entry, path) : null;
  });
  internal.knownAhead = async (itemId, name) => {
    const entry = entryOf(itemId), known = await entry?.known;
    return items.get(itemId) === entry ? field(known?.body, name) ?? null : null;
  };
  var HEADER_FRAMES = 6;
  var headerGivesRoom = true;
  async function headerSettled() {
    const header = document.querySelector("header"), page = visibleDetailPage();
    if (!headerGivesRoom || !header || !page || document.hidden) return;
    const isLow = () => page.getBoundingClientRect().top + window.scrollY > header.offsetHeight + 1;
    for (let frame = 0; frame < HEADER_FRAMES && isLow(); frame++) await new Promise((resolve) => {
      requestAnimationFrame(resolve);
    });
    if (isLow()) headerGivesRoom = false;
  }
  var joined = null;
  function letJellyfinJoin(client) {
    if (joined === client) return;
    joined = client;
    const ask = client.getItem;
    client.getItem = async function(userId, itemId) {
      const entry = itemId === hashItemId() && userId === currentUserId() ? entryOf(itemId) : null;
      const item = entry?.item;
      if (entry && item) {
        entry.item = null;
        const [value] = await Promise.all([item, headerSettled()]);
        if (value && items.get(itemId) === entry) return structuredClone(value);
      }
      return ask.call(client, userId, itemId);
    };
  }
  var resting;
  var restingOn = null;
  function leave() {
    clearTimeout(resting);
    restingOn = null;
  }
  function linkOf(event) {
    return event.target instanceof Element ? event.target.closest(LINK) : null;
  }
  function rest(event, ms) {
    const link = linkOf(event);
    if (ms && link && link === restingOn) return;
    leave();
    const { id, type } = link?.dataset ?? {};
    const itemId = id ? TYPES.includes(type ?? "") ? id : null : hashItemId(link?.getAttribute("href") ?? "");
    if (!link || !itemId) return;
    restingOn = link;
    resting = setTimeout(() => {
      loadDetailsScripts();
      if (pointed >= MAX_POINTED) return;
      const asked = prepare(itemId);
      if (!asked) return;
      pointed++;
      void asked.finally(() => {
        pointed--;
      });
    }, ms);
  }
  var scriptsAsked = false;
  function loadDetailsScripts() {
    const loader = JE.loader;
    if (scriptsAsked || !loader) return;
    scriptsAsked = true;
    void loader.ensure(loader.needed("#/details"), { pace: "background", prefetch: true }).catch(() => {
      scriptsAsked = false;
    });
  }
  var forget = () => items.clear();
  var inPlayer = false;
  function arrive() {
    leave();
    const { hash } = window.location, wasInPlayer = inPlayer;
    inPlayer = /^#!?\/?video\b/i.test(hash);
    if (wasInPlayer) forget();
    const itemId = isDetails(hash) ? hashItemId(hash) : null;
    if (!itemId) return;
    void prepare(itemId);
    void askMissing(itemId);
  }
  var lifecycle = JE.core.lifecycle.register("item-ahead");
  if (!navigator.connection?.saveData) {
    const isMouse = (event) => event.pointerType === "mouse";
    lifecycle.addListener(document, "pointerover", (event) => {
      if (isMouse(event)) rest(event, REST_MS.mouse);
    }, { passive: true });
    lifecycle.addListener(document, "pointerdown", (event) => {
      rest(event, isMouse(event) ? 0 : REST_MS.touch);
    }, { passive: true });
    lifecycle.addListener(document, "pointercancel", leave, { passive: true });
    lifecycle.addListener(document, "focusin", (event) => {
      rest(event, REST_MS.focus);
    }, { passive: true });
  }
  lifecycle.addListener(document, "click", (event) => {
    const pressed = event.target instanceof Element ? event.target.closest("button, a, [data-action]") : null;
    if (pressed && !pressed.matches('a[href*="details?id="], [data-action="link"], #randomItemButton')) forget();
  }, { capture: true, passive: true });
  lifecycle.addListener(window, "je:spoiler-state-changed", forget);
  lifecycle.addListener(window, "je:spoiler-watched-changed", forget);
  JE.session?.onUserChange("item-ahead", forget);
  JE.live?.feature({ name: "item-ahead", answers: true, first: true, apply: forget });
  JE.core.navigation.onNavigate(arrive);
  arrive();
  void JE.loader?.settled().then(() => {
    setTimeout(loadDetailsScripts, SETTLED_MS);
  });

  // client/src/features/shared/dom.ts
  function createCustomElement(tag, is) {
    const create = document.createElement;
    const element = create.call(document, tag, is);
    if (element.getAttribute("is") !== is) element.setAttribute("is", is);
    return element;
  }

  // client/src/features/shared/header-button.ts
  var headerButton = (JE3, id) => document.getElementById(id) ?? JE3.headerActions?.find?.(id) ?? null;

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

  // client/src/features/shared/open-title.ts
  function openTitle(hash) {
    const host = window, router = host.Emby?.Page;
    if (router?.show && router.lastPath !== hash.slice(1)) void router.show(hash);
    else window.location.hash = router?.show ? hash.replace("#/", "#!/") : hash;
  }

  // client/src/features/shared/user-data.ts
  function onUserData(name, client, heard) {
    const user = () => client.getCurrentUserId?.() ?? "";
    let tabs = null;
    try {
      tabs = new BroadcastChannel(`je-user-data-${name}`);
    } catch {
    }
    if (tabs) tabs.onmessage = ({ data }) => {
      if (data?.user === user()) heard(data.message);
    };
    const stop = client.subscribe?.(["UserDataChanged"], (message) => {
      heard(message);
      tabs?.postMessage({ user: user(), message });
    });
    return () => {
      tabs?.close();
      if (typeof stop === "function") stop();
    };
  }

  // client/src/features/details-providers/random-button.ts
  var JE2 = bridge("Random button");
  var ctx = detailsContext(JE2);
  var random = () => Math.random();
  var DRAWN_MS = 5 * 6e4;
  var STAND_IN_MS = 5e3;
  var AGAIN_MS = 300;
  var REST_MS2 = 90;
  var NEXT_PAGE_MS = 1e3;
  var drawn = null;
  var openedAt = 0;
  var drawing = null;
  var stopListening = null;
  async function fetchItem(itemId) {
    try {
      return await lookupDetailsItem(JE2.helpers, itemId, true);
    } catch {
      return null;
    }
  }
  async function resolveSourceContainer() {
    const settings = JE2.currentSettings;
    if (settings.randomScopeCurrentContainer && /details/.test(window.location.hash)) {
      const itemId = hashItemId();
      const item = itemId ? await fetchItem(itemId) : null;
      if (isContainer(item)) return { item };
    }
    const pinnedId = settings.randomSourceId;
    if (pinnedId) {
      const item = await fetchItem(pinnedId);
      return isContainer(item) ? { item } : { item: null, missing: true };
    }
    return { item: null };
  }
  async function fetchCandidates(userId, parentId) {
    const client = api();
    const url = client.getUrl(candidatesPath(userId, JE2.currentSettings, parentId));
    return decodeItems(await client.ajax({ type: "GET", url, dataType: "json" }));
  }
  function source() {
    const { randomScopeCurrentContainer: scoped, randomSourceId, randomIncludeMovies, randomIncludeShows, randomUnwatchedOnly } = JE2.currentSettings;
    return JSON.stringify([scoped && /details/.test(window.location.hash) ? hashItemId() : "", randomSourceId, randomIncludeMovies, randomIncludeShows, randomUnwatchedOnly]);
  }
  var usable = (of) => !!of && of.live() && of.from === source();
  async function draw(from, current) {
    const userId = currentUserId();
    if (!userId) throw new Error("User not logged in.");
    const { item: container, missing = false } = await resolveSourceContainer();
    let items2 = container ? filterUnwatched(JE2.currentSettings, await fetchCandidates(userId, container.Id ?? null)) : [];
    const empty = container && items2.length === 0 ? container.Name ?? "" : null;
    if (items2.length === 0) {
      const libraryItems = await fetchCandidates(userId, null);
      if (libraryItems.length === 0) throw new Error(JE2.t("random_none_in_libraries"));
      items2 = filterUnwatched(JE2.currentSettings, libraryItems);
      if (items2.length === 0) throw new Error(JE2.t("random_none_unwatched"));
    }
    const until = Date.now() + (missing || empty !== null ? STAND_IN_MS : DRAWN_MS);
    return { from, missing, empty, ids: shuffled(items2.flatMap((item) => item.Id ?? []), random), live: () => current() && Date.now() < until };
  }
  function drawAhead() {
    if (drawing && usable(drawing)) return drawing.done;
    const from = source(), live = sessionLease(JE2.session), done = draw(from, live), mine = drawing = { from, live, done };
    window.addEventListener("je-hidden-content-changed", forget2, { once: true });
    if (JE2.currentSettings.randomUnwatchedOnly) {
      try {
        stopListening ?? (stopListening = onUserData("random", api(), () => {
          drawn = drawing = null;
        }));
      } catch {
      }
    }
    done.then((titles) => {
      if (drawing === mine) drawn = titles;
    }, () => {
    }).finally(() => {
      if (drawing === mine) drawing = null;
    });
    return done;
  }
  function forget2() {
    drawn = drawing = null;
    stopListening?.();
    stopListening = null;
  }
  function first({ ids }) {
    const list2 = ctx.peer("hiddenContent");
    while (ids[0] && list2?.getSettings().filterLibrary && list2.isHidden(ids[0])) ids.shift();
    return ids[0];
  }
  var noKind = () => !JE2.currentSettings.randomIncludeMovies && !JE2.currentSettings.randomIncludeShows;
  function getReady() {
    if (noKind()) return;
    const ahead = drawn && usable(drawn) && first(drawn) ? Promise.resolve(drawn) : drawAhead();
    ahead.then((titles) => {
      const itemId = titles === drawn ? first(titles) : void 0;
      if (itemId) void prepare(itemId);
    }, () => {
    });
  }
  function openNext(titles) {
    const itemId = first(titles);
    if (!itemId) throw new Error(JE2.t("random_none_in_libraries"));
    titles.ids.shift();
    openedAt = Date.now();
    if (titles.missing || titles.empty !== null) forget2();
    const page = embyPage(), host = dashboard();
    if (/details/.test(window.location.hash) && hashItemId() === itemId) window.location.replace(window.location.href.replace("#/", "#!/"));
    else if (typeof page?.show === "function") openTitle(`#${detailsRoute(itemId, serverId())}`);
    else if (typeof host?.navigate === "function") host.navigate(`details.html?id=${itemId}`);
    else window.location.hash = `#!${detailsRoute(itemId, serverId())}`;
    if (titles.missing) JE2.toast(JE2.t("toast_random_source_missing"), 3e3);
    else if (titles.empty !== null) JE2.toast(JE2.t("toast_random_source_empty", { name: JE2.escapeHtml(titles.empty) }), 3e3);
    else JE2.toast(JE2.t("toast_random_item_loaded"), 2e3);
  }
  JE2.addRandomButton = () => {
    if (!JE2.currentSettings.randomButtonEnabled) {
      headerButton(JE2, "randomItemButtonContainer")?.remove();
      return;
    }
    if (document.getElementById("randomItemButton")) return;
    const headerRight = JE2.helpers.getHeaderButtonTray();
    if (!headerRight || document.getElementById("randomItemButton")) return;
    const buttonContainer = document.createElement("div");
    buttonContainer.id = "randomItemButtonContainer";
    const randomButton = createCustomElement("button", "paper-icon-button-light");
    randomButton.id = "randomItemButton";
    randomButton.classList.add("headerButton", "headerButtonRight", "paper-icon-button-light");
    randomButton.title = JE2.t("random_button_tooltip");
    const headerLabel = JE2.t("header_random_item");
    randomButton.dataset.headerLabel = headerLabel === "header_random_item" ? "Random item" : headerLabel;
    const spin = document.createElement("span");
    spin.className = "je-dice-spin";
    const diceFace = document.createElement("span");
    diceFace.className = "je-dice-face";
    spin.appendChild(diceFace);
    randomButton.appendChild(spin);
    let currentFace = randomDiceFace(random);
    diceFace.innerHTML = DICE_FACES[currentFace] ?? "";
    const rollDice = () => {
      currentFace = randomDiceFace(random, currentFace);
      diceFace.innerHTML = DICE_FACES[currentFace] ?? "";
    };
    let resting2, pointing = false;
    const leave2 = () => clearTimeout(resting2), rest2 = () => {
      leave2();
      resting2 = setTimeout(getReady, REST_MS2);
    };
    for (const type of ["pointerenter", "focus"]) randomButton.addEventListener(type, rest2);
    for (const type of ["pointerleave", "blur"]) randomButton.addEventListener(type, leave2);
    for (const type of ["pointerenter", "pointerleave"]) randomButton.addEventListener(type, () => {
      pointing = type === "pointerenter";
    });
    randomButton.addEventListener("keydown", (event) => {
      if (event.repeat && event.key === "Enter") event.preventDefault();
    });
    randomButton.addEventListener("pointerdown", () => {
      leave2();
      getReady();
    }, { passive: true });
    randomButton.addEventListener("click", async () => {
      if (isIdle(randomButton) || Math.abs(Date.now() - openedAt) < AGAIN_MS) return;
      if (noKind()) {
        JE2.toast(JE2.t("toast_at_least_one_item_type"));
        return;
      }
      const current = sessionLease(JE2.session), from = source(), { hash } = window.location;
      if (drawn && usable(drawn) && first(drawn)) {
        rollDice();
        openNext(drawn);
      } else {
        setIdle(randomButton, true);
        randomButton.classList.add("loading");
        const rollInterval = setInterval(rollDice, 120);
        try {
          const titles = await drawAhead();
          if (current() && JE2.currentSettings.randomButtonEnabled && from === source() && hash === window.location.hash) openNext(titles);
        } catch (error) {
          console.error("🪼 Jellyfin Enhanced: Error fetching random item:", error);
          if (current()) JE2.toast(`${JE2.icon(JE2.IconName.ERROR)} ${JE2.escapeHtml(errorMessage(error) || JE2.t("unknown_error"))}`, 2e3, { failed: true });
        } finally {
          clearInterval(rollInterval);
          setIdle(randomButton, false);
          randomButton.classList.remove("loading");
          rollDice();
        }
      }
      setTimeout(() => {
        if (current() && pointing) getReady();
      }, NEXT_PAGE_MS);
    });
    buttonContainer.appendChild(randomButton);
    const streams = headerRight.querySelector(":scope > #je-active-streams");
    if (streams) streams.after(buttonContainer);
    else headerRight.prepend(buttonContainer);
  };
  JE2.session?.onUserChange("random-button", forget2);
  JE2.live?.feature({
    name: "random-button",
    settings: ["random*"],
    words: true,
    answers: true,
    apply(change) {
      forget2();
      if (change.words) headerButton(JE2, "randomItemButtonContainer")?.remove();
      JE2.addRandomButton?.();
    }
  });
})();
})();
//# sourceMappingURL=features-random-button.js.map
