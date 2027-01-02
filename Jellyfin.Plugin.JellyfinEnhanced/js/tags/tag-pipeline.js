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

  // client/generated-shared/stub/client/src/features/media-tags/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/media-tags/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "apiClient");
  var export1 = /* @__PURE__ */ sharedExport(shared, "hasApiClient");
  var export5 = /* @__PURE__ */ sharedExport(shared, "tagRuntimeHost");

  // client/src/features/media-tags/pipeline/ask-again.ts
  var RETRY_MS = [3e4, 6e4, 12e4, 3e5];
  function createAskAgain(s, deps) {
    let pausedUntil = 0;
    let timer = null;
    function askLater(cards) {
      const now = performance.now();
      for (const el of cards) s.failed.add(el);
      if (pausedUntil <= now) pausedUntil = now + (RETRY_MS[Math.min(s.failures++, RETRY_MS.length - 1)] ?? 0);
      planQuestion(now);
    }
    function planQuestion(now = performance.now(), asked) {
      if (timer) clearTimeout(timer);
      timer = null;
      if (document.hidden) {
        document.addEventListener("visibilitychange", onShown, { once: true });
        return;
      }
      const due = s.failed.size > 0 ? now : Math.min(...deps.idsNearScreen().map(deps.unansweredDueAt).filter((at) => asked === void 0 || at > asked));
      if (due < Infinity) timer = setTimeout(ask, Math.max(0, Math.ceil(Math.max(due, pausedUntil) - now)));
    }
    const onShown = () => {
      planQuestion();
    };
    function ask() {
      if (document.hidden) {
        planQuestion();
        return;
      }
      timer = null;
      pausedUntil = 0;
      const now = performance.now(), cards = new Set(s.failed);
      s.failed.clear();
      deps.lookAgain(cards, now);
      planQuestion(now, now);
    }
    return { askLater, planQuestion };
  }

  // client/generated-shared/stub/client/src/features/media-tags/pipeline/dto.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/media-tags/pipeline/dto");
  var export12 = /* @__PURE__ */ sharedExport(shared2, "errorStatus");
  var export4 = /* @__PURE__ */ sharedExport(shared2, "idText");
  var export52 = /* @__PURE__ */ sharedExport(shared2, "isRecord");
  var export6 = /* @__PURE__ */ sharedExport(shared2, "memberRecord");
  var export8 = /* @__PURE__ */ sharedExport(shared2, "members");
  var export9 = /* @__PURE__ */ sharedExport(shared2, "normalizeItemId");
  var export11 = /* @__PURE__ */ sharedExport(shared2, "record");
  var export122 = /* @__PURE__ */ sharedExport(shared2, "records");
  var export13 = /* @__PURE__ */ sharedExport(shared2, "stringList");
  var export14 = /* @__PURE__ */ sharedExport(shared2, "text");

  // client/src/features/media-tags/pipeline/state.ts
  function firstItem(response) {
    const first = Array.isArray(response.Items) ? response.Items[0] : null;
    return export52(first) ? first : null;
  }
  var MEDIA_TYPES = /* @__PURE__ */ new Set(["Movie", "Episode", "Series", "Season", "BoxSet", "Video"]);
  var TAG_SETTING_KEYS = ["qualityTagsEnabled", "genreTagsEnabled", "ratingTagsEnabled", "ageRatingTagsEnabled", "statusTagsEnabled", "languageTagsEnabled", "awardsTagsEnabled", "logoTagsEnabled", "customTagsEnabled"];
  var isMediaType = (type) => typeof type === "string" && MEDIA_TYPES.has(type);
  var logPrefix = "🪼 Jellyfin Enhanced [TagPipeline]:";
  var SERVER_BATCH_LIMIT = 200;
  var CARD_IMAGE_SELECTOR = ":not(.cardOverlayContainer) > .cardImageContainer, div.listItemImage";
  var OVERLAYS = ["quality", "rating", "genre", "language", "age-rating", "status", "awards", "logo", "custom"];
  var TAGGED_ATTRIBUTES = OVERLAYS.map((name) => `data-je-${name}-tagged`);
  function createPipelineState(JE) {
    let prefetchedStripRevision;
    try {
      prefetchedStripRevision = JE.takePrefetched?.("TagStripRevision");
    } catch {
    }
    return {
      held: /* @__PURE__ */ new Map(),
      entryGeneration: 0,
      indexOff: false,
      serverCacheWait: 0,
      lastNavigationRoute: null,
      reviewRatings: null,
      reviewRevision: null,
      reviewRatingsRequestedAt: 0,
      reviewRatingsListeners: /* @__PURE__ */ new Set(),
      renderers: /* @__PURE__ */ new Map(),
      processedCards: /* @__PURE__ */ new WeakSet(),
      firstEpisodeCache: /* @__PURE__ */ new Map(),
      seasonFactIds: /* @__PURE__ */ new Map(),
      itemFacts: /* @__PURE__ */ new Map(),
      parentSeriesCache: /* @__PURE__ */ new Map(),
      fetchTimer: null,
      pipelineStarted: false,
      startWhenRendererRegisters: false,
      isProcessing: false,
      batchGeneration: 0,
      cancelBatchWait: null,
      activeBatch: [],
      requestQueue: [],
      failed: /* @__PURE__ */ new Set(),
      failures: 0,
      cardReuse: /* @__PURE__ */ new WeakMap(),
      tagStripRevision: typeof prefetchedStripRevision === "string" ? prefetchedStripRevision : null,
      lookFacts: null,
      lookFactsSaveRegistered: false
    };
  }

  // client/src/features/media-tags/pipeline/held-entries.ts
  var BATCH_IDS = 100;
  var MAX_REQUESTS = 2;
  var WAIT_DELAYS = [2e3, 3e3, 5e3, 5e3, 1e4, 1e4, 15e3, 15e3, 3e4, 3e4, 3e4, 3e4, 6e4, 6e4];
  var FRESH_MS = 2e4;
  var REREAD_MS = 2e3;
  var CONFIRM_MS = 5e3;
  var HELD_MAX = 3e3;
  var drawn = (entry) => JSON.stringify({ ...entry, LastUpdated: 0 });
  var sameEntry = (a, b) => a && b ? drawn(a) === drawn(b) : a === b;
  var sameTagData = (before, now) => {
    const lasting = (item) => drawn({ ...item, RatingsPending: void 0, RatingsRefreshAt: void 0 });
    return !before || !now || lasting(before) === lasting(now);
  };
  function createHeldEntries(s, JE, deps) {
    let asking = /* @__PURE__ */ new Map();
    let gathering = [];
    let inFlight = 0;
    const readAgain = /* @__PURE__ */ new Set();
    const tagDataAt = /* @__PURE__ */ new WeakMap();
    let slowSince = Infinity;
    const entriesServed = () => !!JE.pluginConfig?.TagCacheServerMode && !s.indexOff;
    function held(id) {
      const known = s.held.get(id);
      if (known) return known;
      const recent = deps.recentEntry(id);
      if (!recent) return void 0;
      const kept = { entry: recent, at: -Infinity, confirm: false };
      s.held.set(id, kept);
      return kept;
    }
    function drawableEntry(id) {
      const known = held(id), now = performance.now();
      if (!known || known.confirm && now - known.at >= CONFIRM_MS) return now - (known?.failedAt ?? -Infinity) < FRESH_MS ? null : void 0;
      return known.entry;
    }
    function entryDueAt(id) {
      if (!entriesServed() || asking.has(id)) return Infinity;
      const known = held(id);
      return known ? Math.max(known.at + (readAgain.has(id) ? REREAD_MS : known.confirm ? CONFIRM_MS : FRESH_MS), (known.failedAt ?? -Infinity) + FRESH_MS) : -Infinity;
    }
    function itemReadAgain(id) {
      readAgain.add(id);
    }
    const entryDue = (id) => entryDueAt(id) <= performance.now();
    const unansweredDueAt = (id) => held(id)?.unanswered ? entryDueAt(id) : Infinity;
    function noteTagData(item, at) {
      tagDataAt.set(item, at);
    }
    const isEntryGone = (id, from) => !!from && !tagDataAt.has(from) && entriesServed() && held(id)?.failedAt === void 0;
    const isOlderTagData = (item, from) => !!item && !!from && (tagDataAt.get(item) ?? Infinity) < (tagDataAt.get(from) ?? -Infinity);
    const isTagDataPast = (item) => performance.now() - (tagDataAt.get(item) ?? Infinity) >= CONFIRM_MS;
    async function askEntries(ids) {
      const waits = /* @__PURE__ */ new Set();
      for (const id of ids) {
        let batch = asking.get(id);
        if (!batch) {
          batch = gathering.find(({ ids: gathered }) => gathered.size < BATCH_IDS) ?? openBatch();
          batch.ids.add(id);
          asking.set(id, batch);
          readAgain.delete(id);
        }
        waits.add(batch.done);
      }
      sendWaiting();
      await Promise.all(waits);
    }
    function openBatch() {
      let finish = () => {
      };
      const done = new Promise((resolve) => {
        finish = resolve;
      });
      const batch = { ids: /* @__PURE__ */ new Set(), done, finish };
      gathering.push(batch);
      return batch;
    }
    function sendWaiting() {
      while (inFlight < MAX_REQUESTS) {
        const batch = gathering.shift();
        if (!batch) return;
        inFlight++;
        void send(batch);
      }
    }
    async function send(batch) {
      const generation = s.entryGeneration;
      const epoch = JE.session?.getEpoch();
      const ids = [...batch.ids];
      const requestedAt = performance.now();
      let answer = null;
      try {
        const userId = deps.apiClient().getCurrentUserId();
        if (userId) {
          const url = deps.apiClient().getUrl(`/JellyfinEnhanced/tag-cache/${userId}`, { ids: ids.join(","), ...s.reviewRevision ? { knownReviews: s.reviewRevision } : {} });
          const response = await (JE.core.api?.aside?.(url) ?? deps.apiClient().ajax({ type: "GET", url, dataType: "json" }));
          if (export52(response) && export52(response.items) && response.ready !== false) answer = response;
        }
      } catch (err) {
        if (generation === s.entryGeneration && export12(err) === 404) {
          s.indexOff = true;
          deps.dropRecent();
        } else if (generation === s.entryGeneration) console.warn(`${logPrefix} Could not read tag entries, asking per item instead:`, err);
      }
      if (generation === s.entryGeneration && (epoch === void 0 || JE.session?.isCurrent(epoch))) {
        inFlight--;
        for (const id of ids) asking.delete(id);
        try {
          takeAnswer(ids, answer, requestedAt);
        } finally {
          sendWaiting();
        }
      }
      batch.finish();
    }
    function takeAnswer(ids, answer, requestedAt) {
      const forgotten = answer ? noteStripRevision(export14(answer.stripRevision)) : false;
      if (answer) deps.applyReviewRatings(answer, requestedAt);
      const items = export52(answer?.items) ? answer.items : {};
      const confirm = new Set(export13(answer?.confirm));
      const changed = [];
      const now = performance.now(), late = now - requestedAt >= CONFIRM_MS;
      let news = false;
      for (const id of ids) {
        const known = s.held.get(id);
        const drawable = known && !known.confirm;
        if (!answer && !s.indexOff) s.held.set(id, { ...known ?? { entry: null, at: -Infinity, confirm: true }, ...drawable ? {} : { failedAt: now }, unanswered: true });
        if (!answer && (drawable || !s.indexOff)) continue;
        const before = known ?? (answer ? deps.drawnFrom(id) : void 0);
        const found = items[id];
        const entry = export52(found) ? found : null;
        const same = !!before && sameEntry(before.entry, entry);
        s.held.delete(id);
        const at = late && confirm.has(id) && (known?.late || requestedAt >= slowSince) ? now : requestedAt;
        s.held.set(id, { entry: same ? before.entry : entry, at, confirm: confirm.has(id), late });
        if (same) continue;
        news = true;
        if (before) changed.push(id);
      }
      if (answer) {
        slowSince = late ? Math.min(slowSince, now) : Infinity;
        s.failures = 0;
      } else if (!s.indexOff) deps.askLater([]);
      if (answer) deps.keepRecent(ids, news);
      dropDerived(changed);
      dropDerived(trimHeld(), { letGo: true });
      if (forgotten) deps.scanPage();
      else deps.entriesArrived(changed);
    }
    function dropDerived(ids, info) {
      if (ids.length === 0) return;
      for (const id of ids) deps.forgetItemFacts(id);
      for (const renderer of s.renderers.values()) {
        try {
          renderer.onServerCacheRefresh?.(ids, info);
        } catch (err) {
          console.warn(`${logPrefix} A renderer could not drop changed tag data:`, err);
        }
      }
    }
    function trimHeld() {
      const dropped = [];
      for (const id of s.held.keys()) {
        if (s.held.size <= HELD_MAX) break;
        s.held.delete(id);
        dropped.push(id);
      }
      return dropped;
    }
    function noteStripRevision(revision) {
      const before = s.tagStripRevision;
      const stale = before !== null && revision !== null && before !== revision && (s.held.size > 0 || asking.size > 0);
      if (stale) deps.forgetDrawnTags();
      s.tagStripRevision = revision;
      return stale;
    }
    function forgetEntries() {
      s.entryGeneration++;
      s.held.clear();
      readAgain.clear();
      s.itemFacts.clear();
      s.seasonFactIds.clear();
      const dropped = /* @__PURE__ */ new Set([...asking.values(), ...gathering]);
      asking = /* @__PURE__ */ new Map();
      gathering = [];
      inFlight = 0;
      for (const batch of dropped) batch.finish();
    }
    async function asksAnswered() {
      while (asking.size > 0) await Promise.all(new Set([...asking.values()].map(({ done }) => done)));
    }
    let anew = null;
    function askAnew() {
      const ask = () => {
        anew = null;
        for (const [id, known] of s.held) s.held.set(id, { ...known, at: -Infinity });
        return entriesServed() ? askEntries(deps.idsNearScreen()) : Promise.resolve();
      };
      return anew ?? (asking.size > 0 ? anew = asksAnswered().then(ask) : ask());
    }
    function heldEntries() {
      return [...s.held.values()].flatMap(({ entry }) => entry ? [entry] : []);
    }
    async function waitForServerCache(ready, options) {
      if (!entriesServed()) return false;
      const wait = ++s.serverCacheWait;
      const epoch = JE.session ? JE.session.getEpoch() : 0;
      const ended = () => wait !== s.serverCacheWait || JE.session && !JE.session.isCurrent(epoch);
      for (const delay of options?.delays || WAIT_DELAYS) {
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (ended()) return false;
        await askEntries(deps.idsNearScreen());
        if (ended()) return false;
        if (ready(heldEntries())) return true;
      }
      return false;
    }
    return { entriesServed, heldEntries, waitForServerCache, heldEntry: held, drawableEntry, entryDue, entryDueAt, unansweredDueAt, itemReadAgain, noteTagData, isEntryGone, isOlderTagData, isTagDataPast, sameTagData, askEntries, askAnew, noteStripRevision, forgetEntries, asksAnswered };
  }

  // client/src/features/media-tags/pipeline/item-facts.ts
  var ITEM_FACTS_TTL_MS = 10 * 60 * 1e3;
  var ITEM_FACTS_MAX = 5e3;
  function createItemFacts(s, JE, deps) {
    function advanceBatchGeneration() {
      s.batchGeneration++;
      s.cancelBatchWait?.();
    }
    function forgetItemFacts(id) {
      const saved = s.itemFacts.get(id);
      if (saved?.seasonKey && s.seasonFactIds.get(saved.seasonKey) === id) s.seasonFactIds.delete(saved.seasonKey);
      s.itemFacts.delete(id);
    }
    function rememberItemFacts(entry, id = entry.Id, fetchedAt = Date.now()) {
      if (!id || entry.Type !== "Series" && entry.Type !== "Season") return;
      const itemId = export9(id);
      if (!Number.isFinite(fetchedAt) || fetchedAt + ITEM_FACTS_TTL_MS <= Date.now() || (s.itemFacts.get(itemId)?.fetchedAt ?? -Infinity) > fetchedAt) return;
      forgetItemFacts(itemId);
      const seriesId = entry.SeriesId ? export9(entry.SeriesId) : null;
      const seasonKey = entry.Type === "Season" && seriesId ? `${seriesId}:${entry.SeasonNumber ?? entry.IndexNumber}` : null;
      if (seasonKey) {
        const previousId = s.seasonFactIds.get(seasonKey);
        if (previousId) forgetItemFacts(previousId);
        s.seasonFactIds.set(seasonKey, itemId);
      }
      s.itemFacts.set(itemId, { entry, fetchedAt, expires: fetchedAt + ITEM_FACTS_TTL_MS, seasonKey });
      for (const oldest of s.itemFacts.keys()) {
        if (s.itemFacts.size <= ITEM_FACTS_MAX) break;
        forgetItemFacts(oldest);
      }
      for (const [key, seasonId] of s.seasonFactIds) {
        if (s.seasonFactIds.size <= ITEM_FACTS_MAX) break;
        s.seasonFactIds.delete(key);
        forgetItemFacts(seasonId);
      }
    }
    function peekItemFacts(id) {
      const known = deps.heldEntry(id);
      if (known?.entry && heldUntil(known) > Date.now()) return known.entry;
      const saved = s.itemFacts.get(id);
      if (saved && saved.expires > Date.now()) return saved.entry;
      forgetItemFacts(id);
      return null;
    }
    function heldUntil(known) {
      return known.confirm ? Date.now() + known.at + ITEM_FACTS_TTL_MS - performance.now() : Infinity;
    }
    function itemFactsExpiry(id) {
      const known = deps.heldEntry(id);
      if (known?.entry && heldUntil(known) > Date.now()) return heldUntil(known);
      const saved = s.itemFacts.get(id);
      return saved && saved.expires > Date.now() ? saved.expires : 0;
    }
    async function lookupItemFacts(ids) {
      const epoch = JE.session ? JE.session.getEpoch() : 0;
      const generation = s.entryGeneration;
      await deps.askEntries(ids.filter(deps.entryDue));
      const missing = [...new Set(ids)].filter((id) => !peekItemFacts(id));
      const userId = deps.apiClient().getCurrentUserId();
      for (let i = 0; i < missing.length; i += SERVER_BATCH_LIMIT) {
        if (!userId || generation !== s.entryGeneration || JE.session && !JE.session.isCurrent(epoch)) return;
        try {
          const response = export11(await deps.apiClient().ajax({
            type: "POST",
            url: deps.apiClient().getUrl(`/JellyfinEnhanced/tag-data/${userId}`, { latestEpisode: true }),
            data: JSON.stringify(missing.slice(i, i + SERVER_BATCH_LIMIT)),
            contentType: "application/json",
            dataType: "json"
          }));
          if (generation !== s.entryGeneration || JE.session && !JE.session.isCurrent(epoch)) return;
          for (const entry of export8(response.Items)) rememberItemFacts(export6(entry));
        } catch {
        }
      }
    }
    function peekSeasonFacts(seriesId, season) {
      const id = s.seasonFactIds.get(`${seriesId}:${season}`);
      return id ? peekItemFacts(id) : null;
    }
    return { advanceBatchGeneration, forgetItemFacts, rememberItemFacts, peekItemFacts, itemFactsExpiry, lookupItemFacts, peekSeasonFacts };
  }

  // client/src/features/media-tags/pipeline/player-on-page.ts
  function playerOnPage() {
    for (let element = document.body.firstElementChild; element; element = element.nextElementSibling) {
      if (element.classList.contains("videoPlayerContainer")) return true;
    }
    return false;
  }

  // client/src/features/media-tags/pipeline/kept-cards.ts
  var KEPT_MAX = 200;
  function spotOf(card, holders) {
    let path = holders.get(card.parentElement);
    if (path === void 0) {
      path = `${/\blayout-\w+/.exec(document.documentElement.className)?.[0] ?? ""}${playerOnPage() ? "video" : ""}`;
      for (let at = card.parentElement; at && at !== document.body; at = at.parentElement) path += `>${at.id}.${at.getAttribute("class") ?? ""}`;
      holders.set(card.parentElement, path);
    }
    return `${path}|${card.getAttribute("class") ?? ""}|${card.getAttribute("data-type") ?? ""}|${card.querySelector("a[href]")?.getAttribute("href") ?? ""}`;
  }
  function createKeptCards(s, JE, deps) {
    const kept = /* @__PURE__ */ new Map();
    const spots = /* @__PURE__ */ new WeakMap();
    const drawn2 = /* @__PURE__ */ new WeakMap();
    function noteSpots(images) {
      if (!JE.core.tagLayout?.lift) return;
      const holders = /* @__PURE__ */ new Map();
      for (const image of images) {
        const card = image.closest(".card");
        if (card) spots.set(image, spotOf(card, holders));
      }
    }
    function noteDrawn(image, host, itemId, entry) {
      const spot = spots.get(image);
      if (spot !== void 0) drawn2.set(host, { itemId, entry, spot, image });
    }
    function keepLeaving(records) {
      const layout = JE.core.tagLayout;
      if (!layout?.lift) return;
      for (const record of records) {
        for (const node of record.removedNodes) {
          if (!(node instanceof HTMLElement) || !node.firstElementChild || node.isConnected) continue;
          for (const host of node.querySelectorAll(".je-tag-host")) {
            const was = drawn2.get(host);
            if (!was || !s.processedCards.has(was.image) || deps.heldEntry(was.itemId)?.entry !== was.entry) continue;
            const card = host.closest(".card");
            const marks = card ? TAGGED_ATTRIBUTES.filter((name) => card.hasAttribute(name)) : [];
            const lifted = layout.lift(host);
            if (!lifted) continue;
            drawn2.delete(host);
            s.processedCards.delete(was.image);
            const key = `${was.spot}|${was.itemId}`;
            kept.delete(key);
            kept.set(key, { lifted, entry: was.entry, marks });
          }
        }
      }
      for (const key of kept.keys()) {
        if (kept.size <= KEPT_MAX) break;
        kept.delete(key);
      }
    }
    function putBack(image, itemId) {
      if (kept.size === 0) return false;
      const spot = spots.get(image), key = `${spot}|${itemId}`;
      const was = spot === void 0 ? void 0 : kept.get(key);
      if (!was || !deps.entriesServed()) return false;
      const entry = deps.drawableEntry(itemId);
      if (entry === void 0) return false;
      kept.delete(key);
      const scalable = image.closest(".cardScalable");
      if (entry !== was.entry || !scalable || !JE.core.tagLayout?.land(was.lifted, scalable)) return false;
      const { host } = was.lifted, card = image.closest(".card");
      for (const name of was.marks) card?.setAttribute(name, "1");
      noteDrawn(image, host, itemId, entry);
      deps.drawWithRenderers((renderer) => renderer.returned?.(host, was.entry, itemId));
      return true;
    }
    function dropKept() {
      kept.clear();
    }
    return { noteSpots, noteDrawn, keepLeaving, putBack, dropKept };
  }

  // client/src/features/media-tags/layout/layout-setting.ts
  var READ = /^[tT]ag(?!s|Style|Cache|Offered)|TagsPosition$|^[rR]atingTagsOn|^[lL]ogoTagsMaxLogos$|^(?:Quality|Awards)TagImages$|^AwardsTagImage(?:Sizes|Arrangement)$/;
  var decidesLayout = (name) => READ.test(name);

  // client/src/features/media-tags/pipeline/live-tags.ts
  var TYPES = [
    ["Quality", "quality", /^(quality(?!TagsPosition)|seriesQuality|show\w+Tag$|\w+TagOrder$)/],
    ["Genre", "genre", null],
    ["Language", "language", /^(languageTags(?!Position)|tagHiddenValues)/],
    ["Rating", "rating", /^(ratingTags(?!Position|On)|showUserR|mdblistRatings)/],
    ["AgeRating", "agerating", null],
    ["Status", "status", /^statusTags(?!Position)/],
    ["Awards", "awards", /^awardsTags(?!Position)/],
    ["Logo", "logos", /^(logoTags(?!Position)|tagHiddenValues)/],
    ["Custom", "custom", /^customTagRule/]
  ];
  var PLACES = /^(tagGroupScopes|ratingTagsOn|disableTagsOnSearchPage|tagLook|tagLayoutLocks)/;
  var ANSWERS = /^(customTagRule|(awards|logo)Tags(?!Position)|showUserR)/;
  var SOURCE = /^(tagCacheServerMode|enableTagsLocal|tagsCacheTtl|clearLocalStorage)/;
  var ANEW = /^(tagCacheServerMode|clearLocalStorage)/;
  var lower = (name) => name.charAt(0).toLowerCase() + name.slice(1);
  function followSettings(JE, sourceChanged) {
    const workedOut = () => `${JE.pluginConfig?.LeavingSoonAvailable}|${JE.pluginConfig?.TmdbEnabled}`;
    let known = workedOut();
    function apply({ config, settings, answers, words, user }) {
      const before = known, others = (known = workedOut()) !== before;
      if (user) return;
      const named = [...config, ...settings], names = named.map(lower);
      const changed = (what) => names.some((name) => what.test(name));
      const source = changed(SOURCE);
      if (source) sourceChanged(changed(ANEW));
      if (answers || changed(ANSWERS)) void JE.tagPipeline?.askAnew();
      if (answers || changed(/^tagStyle/)) void JE.initializeTagStyles?.();
      if (changed(/^showUserR/)) JE.initializeUserReviewTags?.();
      for (const [type, renderer, shows] of TYPES) {
        const key = `${lower(type)}TagsEnabled`, on = !!JE.currentSettings?.[key], switched = names.includes(key);
        if (on && (source || switched && !JE.tagPipeline?.getRenderer(renderer))) JE[`initialize${type}Tags`]?.();
        else if (switched || on && (words || shows && changed(shows) || others && type === "Status")) JE[`reinitialize${type}Tags`]?.();
        if (on && switched) JE.tagPipeline?.scheduleScan();
      }
      if (changed(PLACES)) JE.tagPipeline?.redraw([]);
      if (changed(/^tagsHideOnHover$/)) document.body.classList.toggle("je-tags-hide-on-hover", !!JE.currentSettings?.tagsHideOnHover);
      if (words || named.some(decidesLayout) || changed(/TagsEnabled$/)) JE.reinitializeTagLayout?.();
    }
    JE.live?.feature({
      name: "media-tags",
      apply,
      answers: true,
      words: true,
      config: [
        "AgeRatingTags*",
        "AspectRatioTag*",
        "AudioInfoTag*",
        "AwardsTag*",
        "BitrateTag*",
        "ClearLocalStorageTimestamp",
        "CustomTag*",
        "DisableTags*",
        "DynamicRangeTag*",
        "EditionTag*",
        "EnableTags*",
        "FrameRateTag*",
        "GenreTags*",
        "LanguageTags*",
        "LogoTags*",
        "MdblistRatingsScale*",
        "MdblistRatingsShowPercentSymbol",
        "MdblistRatingsSourceScales",
        "Quality*",
        "RatingTags*",
        "ResolutionTag*",
        "RuntimeTag*",
        "SeriesQuality*",
        "ShowAspectRatioTag",
        "ShowAudioInfoTag",
        "ShowBitrateTag",
        "ShowDynamicRangeTag",
        "ShowEditionTag",
        "ShowFrameRateTag",
        "ShowLowQualitySourceTag",
        "ShowResolutionTag",
        "ShowRuntimeTag",
        "ShowSourceTag",
        "ShowSpecialFormatTag",
        "ShowUserR*",
        "ShowVersionsTag",
        "ShowVideoCodecTag",
        "SourceTag*",
        "SpecialFormatTag*",
        "StatusTags*",
        "TagCacheServerMode",
        "TagEdge*",
        "TagG*",
        "TagHidden*",
        "TagK*",
        "TagL*",
        "TagScale",
        "TagShape*",
        "TagStyle*",
        "TagText*",
        "TagsCacheTtlDays",
        "TagsHide*",
        "VersionsTag*",
        "VideoCodecTag*"
      ],
      settings: [
        "ageRatingTags*",
        "aspectRatioTag*",
        "audioInfoTag*",
        "awardsTags*",
        "bitrateTag*",
        "customTags*",
        "dynamicRangeTag*",
        "editionTag*",
        "frameRateTag*",
        "genreTags*",
        "languageTags*",
        "logoTags*",
        "quality*",
        "ratingTags*",
        "resolutionTag*",
        "runtimeTag*",
        "seriesQuality*",
        "showAspectRatioTag",
        "showAudioInfoTag",
        "showBitrateTag",
        "showDynamicRangeTag",
        "showEditionTag",
        "showFrameRateTag",
        "showLowQualitySourceTag",
        "showResolutionTag",
        "showRuntimeTag",
        "showSourceTag",
        "showSpecialFormatTag",
        "showVersionsTag",
        "showVideoCodecTag",
        "sourceTag*",
        "specialFormatTag*",
        "statusTags*",
        "tag*",
        "versionsTag*",
        "videoCodecTag*"
      ]
    });
  }

  // client/src/features/media-tags/pipeline/look-facts.ts
  var LOOK_FACTS_KEY = "JE_tagLookFacts";
  var LOOK_FACTS_MAX = 3e3;
  var LOOK_FACT_FIELDS = ["Type", "SeriesId", "LibraryId", "Genres", "OfficialRating"];
  function createLookFacts(s, JE, deps) {
    function lookFactsPersist() {
      return JE.pluginConfig?.TagCacheServerMode === false || JE.pluginConfig?.EnableTagsLocalStorageFallback === true;
    }
    function lookFactsMap() {
      if (s.lookFacts) return s.lookFacts;
      s.lookFacts = /* @__PURE__ */ new Map();
      if (!lookFactsPersist()) return s.lookFacts;
      try {
        const ownerKey = `${LOOK_FACTS_KEY}:identity-owner`;
        const userId = JE.session?.getUserId?.() || (deps.hasApiClient() ? deps.apiClient().getCurrentUserId?.() : null) || "";
        const owner = `${JE.session?.getServerId?.() || ""}:${userId}`;
        if (localStorage.getItem(ownerKey) !== owner) {
          localStorage.removeItem(LOOK_FACTS_KEY);
          localStorage.setItem(ownerKey, owner);
          return s.lookFacts;
        }
        const stored = JSON.parse(localStorage.getItem(LOOK_FACTS_KEY) || "{}");
        const clearedAt = Number(JE.pluginConfig?.ClearLocalStorageTimestamp || 0);
        if (export52(stored)) {
          for (const [id, facts] of Object.entries(stored)) {
            if (export52(facts) && Number(facts.at) > clearedAt) s.lookFacts.set(id, facts);
          }
          if (s.lookFacts.size !== Object.keys(stored).length) saveLookFacts();
        }
      } catch (err) {
        console.warn(`${logPrefix} Ignoring unreadable tag look facts`, err);
      }
      return s.lookFacts;
    }
    function saveLookFacts() {
      if (!s.lookFacts || !lookFactsPersist()) return;
      try {
        localStorage.setItem(LOOK_FACTS_KEY, JSON.stringify(Object.fromEntries(s.lookFacts)));
      } catch (err) {
        console.warn(`${logPrefix} Failed to save tag look facts`, err);
      }
    }
    function rememberLookFacts(itemId, item, source = "tag-data") {
      if (!itemId || !item) return;
      const facts = { at: Date.now(), source };
      for (const field of LOOK_FACT_FIELDS) {
        if (item[field] !== void 0 && item[field] !== null) facts[field] = item[field];
      }
      const map = lookFactsMap();
      map.delete(itemId);
      map.set(itemId, facts);
      for (const oldest of map.keys()) {
        if (map.size <= LOOK_FACTS_MAX) break;
        map.delete(oldest);
      }
      if (!lookFactsPersist() || !JE._cacheManager) return;
      if (!s.lookFactsSaveRegistered) {
        JE._cacheManager.register(saveLookFacts);
        s.lookFactsSaveRegistered = true;
      }
      JE._cacheManager.markDirty();
    }
    function enrichedLookFacts(facts) {
      return !!facts && (facts.source === "tag-data" || facts.source == null && /^[a-f0-9]{32}$/i.test(String(facts.LibraryId || "")));
    }
    function needsLibraryFacts() {
      return !!JE.core.tagLook?.read().rules.some((rule) => rule.enabled && rule.when.some((cond) => cond.field === "library"));
    }
    async function itemLookFacts(itemId, whole = false) {
      const epoch = JE.session?.getEpoch?.();
      const held = deps.drawableEntry(itemId);
      if (held === void 0 ? deps.entriesServed() : !held && deps.entryDue(itemId)) await deps.askEntries([itemId]);
      if (epoch !== JE.session?.getEpoch?.()) return null;
      const entry = deps.drawableEntry(itemId);
      if (entry) return entry;
      const generation = s.entryGeneration;
      const known = whole ? void 0 : lookFactsMap().get(itemId);
      if (known && enrichedLookFacts(known)) return known;
      const userId = deps.apiClient().getCurrentUserId();
      const response = export11(await deps.apiClient().ajax({
        type: "POST",
        // With the episode and collection-member dates: the Status renderer draws (and keeps) this answer.
        url: deps.apiClient().getUrl(`/JellyfinEnhanced/tag-data/${userId}`, { latestEpisode: true }),
        data: JSON.stringify([itemId]),
        contentType: "application/json",
        dataType: "json"
      }));
      if (userId !== deps.apiClient().getCurrentUserId() || epoch !== JE.session?.getEpoch?.() || generation !== s.entryGeneration) return null;
      if (deps.noteStripRevision(export14(response.StripRevision))) deps.scanPage();
      const item = export122(response.Items).find((i) => export9(i.Id ?? "") === itemId) || null;
      if (item) rememberLookFacts(itemId, item);
      return item;
    }
    return { lookFactsMap, rememberLookFacts, enrichedLookFacts, needsLibraryFacts, itemLookFacts };
  }

  // client/src/features/media-tags/pipeline/lookup-needs.ts
  function neededSeriesId(item, needs) {
    if (item.Type !== "Season" && item.Type !== "Episode") return null;
    const seriesId = export4(item.SeriesId);
    return seriesId && needs.some((renderer) => renderer.needsParentSeries?.(item)) ? seriesId : null;
  }

  // client/src/features/media-tags/pipeline/queue.ts
  var FETCH_DEBOUNCE_MS = 50;
  var BATCH_WAIT_MS = 2e4;
  var RENDER_YIELD_CHUNK = 40;
  function createQueue(s, JE, deps) {
    let stalled = { generation: -1, done: Promise.resolve() };
    const answers = /* @__PURE__ */ new WeakMap();
    const isAnswered = (card) => (answers.get(card.el)?.came ?? -Infinity) >= card.queuedAt;
    function scheduleFetch() {
      if (s.requestQueue.length === 0 || s.isProcessing) return;
      if (s.fetchTimer) clearTimeout(s.fetchTimer);
      s.fetchTimer = setTimeout(() => {
        s.fetchTimer = null;
        processQueue();
      }, FETCH_DEBOUNCE_MS);
    }
    function queueInDocumentOrder() {
      const rank = /* @__PURE__ */ new Map();
      for (const el of document.querySelectorAll(CARD_IMAGE_SELECTOR)) rank.set(el, rank.size);
      const gone = rank.size;
      s.requestQueue.sort((a, b) => (rank.get(a.el) ?? gone) - (rank.get(b.el) ?? gone));
    }
    function settle(card, item, asked) {
      if ((answers.get(card.el)?.asked ?? -Infinity) > asked) return false;
      const since = isAnswered(card);
      card.answered = true;
      s.failed.delete(card.el);
      s.processedCards.add(card.el);
      answers.set(card.el, { asked, came: performance.now() });
      if (card.clear) card.clear();
      else if (since) deps.wipe(card.el);
      deps.noteMadeFrom(card.el, item);
      return true;
    }
    async function processQueue() {
      if (s.isProcessing || s.requestQueue.length === 0) return;
      s.isProcessing = true;
      let cancel = () => {
      };
      const cancelled = new Promise((resolve) => {
        cancel = resolve;
      });
      s.cancelBatchWait = cancel;
      try {
        const myGeneration = s.batchGeneration;
        while (s.requestQueue.length > 0) {
          if (myGeneration !== s.batchGeneration) break;
          if (s.requestQueue.length > SERVER_BATCH_LIMIT) queueInDocumentOrder();
          const batch = s.requestQueue.splice(0, SERVER_BATCH_LIMIT).filter((entry) => entry.el.isConnected && deps.stillShows(entry));
          if (batch.length === 0) continue;
          s.activeBatch = batch;
          const done = processBatch(batch, myGeneration);
          let givenUp = false, timer;
          const late = new Promise((resolve) => {
            timer = setTimeout(() => void (stalled.generation === myGeneration ? stalled.done : Promise.resolve()).then(() => {
              givenUp = true;
              resolve();
            }), BATCH_WAIT_MS);
          });
          await Promise.race([done, cancelled, late]).finally(() => clearTimeout(timer));
          if (myGeneration !== s.batchGeneration) break;
          if (givenUp) stalled = { generation: myGeneration, done: done.catch(() => {
          }) };
          s.activeBatch = [];
          const unanswered = [];
          for (const entry of batch) {
            if (entry.awaiting) JE.core.tagLayout?.releaseCardContext?.(entry.renderTarget, entry.awaiting);
            if (entry.answered || isAnswered(entry) || !deps.stillShows(entry)) continue;
            if (givenUp) s.processedCards.delete(entry.el);
            if (entry.el.isConnected) unanswered.push(entry.el);
          }
          if (unanswered.length > 0) deps.askLater(unanswered);
        }
      } finally {
        if (s.cancelBatchWait === cancel) s.cancelBatchWait = null;
        s.activeBatch = [];
        s.isProcessing = false;
        scheduleFetch();
      }
    }
    async function processBatch(batch, generation) {
      const userId = deps.apiClient().getCurrentUserId();
      if (!userId) return;
      const epoch = JE.session?.getEpoch?.();
      const isCurrent = () => generation === s.batchGeneration && userId === deps.apiClient().getCurrentUserId() && epoch === JE.session?.getEpoch?.();
      const elMap = /* @__PURE__ */ new Map();
      for (const b of batch) {
        const sameItem = elMap.get(b.itemId);
        if (sameItem) sameItem.push(b);
        else elMap.set(b.itemId, [b]);
      }
      const ids = [...elMap.keys()];
      let needsLatestEpisode = false;
      for (const [, r] of s.renderers) {
        if (r.isEnabled() && r.needsLatestEpisode) {
          needsLatestEpisode = true;
          break;
        }
      }
      const askedAt = performance.now();
      try {
        const response = export11(await deps.apiClient().ajax({
          type: "POST",
          url: deps.apiClient().getUrl(`/JellyfinEnhanced/tag-data/${userId}`, needsLatestEpisode ? { latestEpisode: true } : void 0),
          data: JSON.stringify(ids),
          contentType: "application/json",
          dataType: "json"
        }));
        const answered = export8(response.Items);
        if (!isCurrent()) return;
        if (performance.now() - askedAt < BATCH_WAIT_MS) s.failures = 0;
        if (needsLatestEpisode) answered.forEach((item) => deps.rememberItemFacts(export6(item)));
        const items = answered.map(export6);
        const stripRevision = typeof response.StripRevision === "string" ? response.StripRevision : null;
        const confirm = new Set(export13(response.Confirm).map(export9));
        if (deps.noteStripRevision(stripRevision)) {
          deps.scanPage();
          return;
        }
        const answeredItems = /* @__PURE__ */ new Map();
        for (const item of items) {
          if (item.Id === void 0 || item.Id === null) throw new TypeError("A tag-data item has no id");
          const id = export9(item.Id);
          answeredItems.set(id, item);
          if (confirm.has(id)) deps.noteTagData(item, askedAt);
        }
        if (confirm.size > 0) deps.entriesArrived([...confirm], answeredItems, new Set(batch.map(({ el }) => el)));
        for (const [id, cards] of elMap) {
          if (!isMediaType(answeredItems.get(id)?.Type)) {
            for (const card of cards) if (deps.stillShows(card)) settle(card, null, askedAt);
          }
        }
        const enabled = [...s.renderers.values()].filter((renderer) => renderer.isEnabled());
        const anyNeedsFirstEp = enabled.some((renderer) => renderer.needsFirstEpisode);
        const firstEpisodeIds = /* @__PURE__ */ new Map();
        const seriesIds = /* @__PURE__ */ new Map();
        for (const item of items) {
          const firstEpisode = export52(item.FirstEpisode) ? item.FirstEpisode : null;
          if (anyNeedsFirstEp && firstEpisode?.NeedsStreamFetch) firstEpisodeIds.set(item, export4(firstEpisode.Id));
          const seriesId = neededSeriesId(item, enabled);
          if (seriesId && !answeredItems.has(export9(seriesId))) seriesIds.set(item, seriesId);
        }
        deps.warmFirstEpisodes(userId, [...firstEpisodeIds].flatMap(([item, episodeId]) => episodeId ? [{ parentId: String(item.Id), episodeId }] : []));
        deps.warmParentSeries(userId, [...new Set(seriesIds.values())]);
        const renderItem = (item, firstEpisode, lookedUpSeries = null) => {
          if (!isCurrent()) return;
          const itemId = export9(item.Id);
          const batchEntries = elMap.get(itemId);
          if (!batchEntries || batchEntries.length === 0) return;
          if (!isMediaType(item.Type)) return;
          deps.rememberLookFacts(itemId, item);
          let parentSeries = null;
          let ratingParentSeries = null;
          if (item.SeriesId) {
            parentSeries = answeredItems.get(export9(item.SeriesId)) ?? lookedUpSeries;
            if ((item.Type === "Season" || item.Type === "Episode") && !item.CommunityRating && !item.CriticRating) {
              ratingParentSeries = parentSeries;
            }
          }
          for (const entry of batchEntries) {
            let { el, renderTarget } = entry;
            if (!deps.stillShows(entry)) continue;
            if (entry.was && !item.SeriesId && deps.sameTagData(entry.was, item)) {
              delete entry.clear;
              settle(entry, confirm.has(itemId) ? item : null, askedAt);
              continue;
            }
            if (!renderTarget.isConnected) {
              if (!el.isConnected) continue;
              renderTarget = deps.resolveRenderTarget(el);
            }
            const extras = { firstEpisode, parentSeries, ratingParentSeries, renderTarget, stripRevision: confirm.has(itemId) ? null : stripRevision };
            if (!settle(entry, confirm.has(itemId) ? item : null, askedAt)) continue;
            if (JE.core.tagLayout?.setCardContext?.(renderTarget, item, itemId, entry.cardId) === false) continue;
            deps.drawWithRenderers((renderer) => renderer.render(renderTarget, item, extras));
          }
        };
        let renderedSinceYield = 0;
        let yielding = null;
        const countRender = () => {
          if (++renderedSinceYield < RENDER_YIELD_CHUNK) return;
          renderedSinceYield = 0;
          yielding = deps.idleYield().then(() => {
            yielding = null;
          });
        };
        const renderWhenLookedUp = async (item) => {
          const episodeId = firstEpisodeIds.get(item);
          const seriesId = seriesIds.get(item);
          const [firstEpisode, series] = await Promise.all([
            episodeId !== void 0 ? deps.getFirstEpisode(userId, String(item.Id), episodeId) : export52(item.FirstEpisode) ? item.FirstEpisode : null,
            seriesId ? deps.getParentSeries(userId, seriesId) : null
          ]);
          while (yielding) await yielding;
          if (!isCurrent()) return;
          renderItem(item, firstEpisode, series);
          countRender();
        };
        const waiting = [];
        for (const item of items) {
          if (firstEpisodeIds.has(item) || seriesIds.has(item)) {
            waiting.push(renderWhenLookedUp(item).catch((err) => console.warn(`${logPrefix} Drawing item ${String(item.Id)} failed:`, err)));
            continue;
          }
          renderItem(item, export52(item.FirstEpisode) ? item.FirstEpisode : null);
          countRender();
          while (yielding) await yielding;
          if (!isCurrent()) return;
        }
        await Promise.all(waiting);
      } catch (err) {
        if (!isCurrent()) return;
        console.warn(`${logPrefix} Batch fetch failed, falling back to individual fetches:`, err);
        for (const queued of batch) {
          const { el, renderTarget: queuedRenderTarget, itemId, cardId } = queued;
          if (!isCurrent()) break;
          try {
            const item = JE.helpers?.getItemCached ? await JE.helpers.getItemCached(itemId, { userId }) : await deps.apiClient().getItem(userId, itemId);
            if (!isCurrent()) return;
            if (!export52(item) || !isMediaType(item.Type)) continue;
            deps.rememberLookFacts(itemId, item, "item");
            const firstEpisode = item.Type === "Series" || item.Type === "Season" ? await deps.getFirstEpisode(userId, String(item.Id)) : null;
            if (!isCurrent()) break;
            if (!deps.stillShows(queued)) continue;
            let renderTarget = queuedRenderTarget;
            if (!renderTarget.isConnected) {
              if (!el.isConnected) continue;
              renderTarget = deps.resolveRenderTarget(el);
            }
            const extras = { firstEpisode, parentSeries: null, ratingParentSeries: null, renderTarget, stripRevision: null };
            const layout = JE.core.tagLayout;
            if (layout?.cardIdentity && layout.cardIdentity(renderTarget) !== cardId) continue;
            const canBeHidden = s.tagStripRevision !== "none";
            if (canBeHidden) deps.noteTagData(item, askedAt);
            if (!settle(queued, canBeHidden ? item : null, askedAt)) continue;
            if (!deps.needsLibraryFacts() && layout?.setCardContext?.(renderTarget, item, itemId, cardId) === false) continue;
            deps.drawWithRenderers((renderer) => renderer.render(renderTarget, item, extras));
          } catch {
          }
        }
      }
    }
    return { scheduleFetch };
  }

  // client/src/features/media-tags/pipeline/recent-entries.ts
  var KEY = "JellyfinEnhanced-recentTags";
  var ENTRY_SCHEMA = 56;
  var RECENT_MAX = 120;
  var RECENT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1e3;
  var RECENT_MAX_REVIEWS = 2e3;
  var SAVE_DELAY_MS = 2e3;
  var isEntry = (value) => Array.isArray(value) && typeof value[0] === "string" && export52(value[1]);
  var isAverage = (value) => Array.isArray(value) && typeof value[0] === "string" && typeof value[1] === "number";
  function createRecentEntries(s, JE, deps) {
    const recent = /* @__PURE__ */ new Map();
    let scope = null;
    let saveTimer = null;
    const terms = () => ({ scope, schema: ENTRY_SCHEMA, strip: s.tagStripRevision, stamp: Number(JE.pluginConfig?.ClearLocalStorageTimestamp || 0) });
    const recentEntry = (id) => recent.get(id) ?? null;
    function loadRecent() {
      if (!deps.entriesServed()) {
        dropRecent();
        return;
      }
      const userId = JE.session?.getUserId() || (deps.hasApiClient() ? deps.apiClient().getCurrentUserId() : null);
      if (!userId) return;
      scope = `${JE.session?.getServerId() || ""}:${userId}`;
      if (JE.tagCacheStore?.available()) JE.tagCacheStore.clearOtherScopes(scope).catch(() => {
      });
      try {
        const text = localStorage.getItem(KEY);
        if (!text) return;
        const kept = JSON.parse(text);
        const usable = export52(kept) && s.tagStripRevision !== null && Object.entries(terms()).every(([name, value]) => kept[name] === value) && Date.now() - Number(kept.savedAt) < RECENT_MAX_AGE_MS && Array.isArray(kept.entries);
        if (!usable) {
          localStorage.removeItem(KEY);
          return;
        }
        for (const [id, entry] of kept.entries.filter(isEntry)) recent.set(id, entry);
        if (typeof kept.reviewRevision === "string" && Array.isArray(kept.reviews) && s.reviewRatingsRequestedAt === 0) {
          s.reviewRatings = new Map(kept.reviews.filter(isAverage));
          s.reviewRevision = kept.reviewRevision;
        }
      } catch (err) {
        console.warn(`${logPrefix} Could not read the tags of the last visit:`, err);
      }
    }
    function keepRecent(ids, news) {
      for (const id of ids) {
        const known = s.held.get(id);
        recent.delete(id);
        if (known?.entry && !known.confirm) recent.set(id, known.entry);
      }
      for (const id of recent.keys()) {
        if (recent.size <= RECENT_MAX) break;
        recent.delete(id);
      }
      if (!news || !scope) return;
      stopSaving();
      saveTimer = setTimeout(() => {
        void deps.idleYield().then(saveRecent);
      }, SAVE_DELAY_MS);
      document.addEventListener("visibilitychange", saveWhenHidden);
    }
    function saveWhenHidden() {
      if (document.visibilityState === "hidden") saveRecent();
    }
    function stopSaving() {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = null;
      document.removeEventListener("visibilitychange", saveWhenHidden);
    }
    function deleteKept() {
      try {
        localStorage.removeItem(KEY);
      } catch {
      }
    }
    function saveRecent() {
      if (!saveTimer) return;
      stopSaving();
      if (!scope || s.tagStripRevision === null) return;
      const reviews = s.reviewRatings && s.reviewRatings.size <= RECENT_MAX_REVIEWS ? [...s.reviewRatings] : null;
      try {
        localStorage.setItem(KEY, JSON.stringify({ ...terms(), savedAt: Date.now(), entries: [...recent], reviews, reviewRevision: reviews ? s.reviewRevision : null }));
      } catch (err) {
        deleteKept();
        console.warn(`${logPrefix} Could not keep the tags of this visit:`, err);
      }
    }
    function dropRecent(signedOut = false) {
      stopSaving();
      recent.clear();
      deleteKept();
      if (signedOut) scope = null;
    }
    return { recentEntry, loadRecent, keepRecent, dropRecent };
  }

  // client/src/features/media-tags/pipeline/renderers.ts
  var PIPELINE_SKIP_SELECTORS = [
    ".chapterCardImageContainer",
    // Scenes / chapters
    "#indexPage .verticalSection.MyMedia .cardImageContainer",
    // My Media row
    ".formDialog .cardImageContainer",
    // Modal dialogs
    "#pluginsPage .cardImageContainer",
    // Admin pages
    "#pluginCatalogPage .cardImageContainer",
    "#devicesPage .cardImageContainer",
    "#mediaLibraryPage .cardImageContainer",
    ".listItemImage:not(.listItemImage-large)",
    // Small list rows (Playlists, Albums); listItemImage-large (e.g. episode lists) is big enough for overlays
    ".jellyseerr-card .cardImageContainer"
    // Seerr cards (search, discovery, recommendations): TMDB posters, no Jellyfin item id, so they can never get tags — mark them processed instead of re-walking them on every scan
  ];
  var PIPELINE_SKIP_SELECTOR = PIPELINE_SKIP_SELECTORS.join(", ");
  function createRenderers(s, JE, deps) {
    function shouldSkipElement(el) {
      return el.closest(PIPELINE_SKIP_SELECTOR) !== null;
    }
    function registerRenderer(name, config) {
      s.renderers.set(name, {
        render: config.render,
        renderFromCache: config.renderFromCache || null,
        renderFromServerCache: config.renderFromServerCache || null,
        returned: config.returned || null,
        onServerCacheRefresh: config.onServerCacheRefresh || null,
        undraw: config.undraw || null,
        isEnabled: config.isEnabled,
        needsFirstEpisode: config.needsFirstEpisode || false,
        needsParentSeries: config.needsParentSeries || null,
        needsLatestEpisode: config.needsLatestEpisode || false,
        injectCss: config.injectCss || null,
        cleanup: config.cleanup || null
      });
      if (config.injectCss) {
        try {
          config.injectCss();
        } catch (e) {
          console.warn(`${logPrefix} Failed to inject CSS for ${name}:`, e);
        }
      }
      console.log(`${logPrefix} Renderer registered: ${name} (total: ${s.renderers.size})`);
      if (s.startWhenRendererRegisters && anyTagTypeEnabled()) {
        deps.initialize();
        return;
      }
      deps.resetCards();
      deps.scheduleScan();
    }
    function drawWithRenderers(draw) {
      const drawAll = () => {
        for (const [name, renderer] of s.renderers) {
          if (!renderer.isEnabled()) continue;
          try {
            draw(renderer, name);
          } catch (err) {
            console.warn(`${logPrefix} Renderer "${name}" failed:`, err);
          }
        }
      };
      const layout = JE.core.tagLayout;
      if (layout?.placeTogether) layout.placeTogether(drawAll);
      else drawAll();
    }
    function anyTagTypeEnabled() {
      return TAG_SETTING_KEYS.some((key) => !!JE.currentSettings?.[key]) || hasAnyEnabledRenderer();
    }
    function hasAnyEnabledRenderer() {
      for (const [, r] of s.renderers) {
        if (r.isEnabled()) return true;
      }
      return false;
    }
    return { shouldSkipElement, registerRenderer, drawWithRenderers, anyTagTypeEnabled, hasAnyEnabledRenderer };
  }

  // client/src/features/media-tags/pipeline/review-ratings.ts
  function createReviewRatings(s) {
    function applyReviewRatings(answer, requestedAt) {
      const revision = export14(answer.reviewRevision);
      const missing = revision !== null && revision !== s.reviewRevision && !export52(answer.reviewRatings);
      if (requestedAt < s.reviewRatingsRequestedAt || missing) return;
      s.reviewRatingsRequestedAt = requestedAt;
      const previous = s.reviewRatings;
      const unchanged = revision !== null && revision === s.reviewRevision && previous !== null;
      if (!unchanged) {
        const averages = export52(answer.reviewRatings) ? Object.entries(answer.reviewRatings) : [];
        s.reviewRatings = revision === null ? null : new Map(averages.flatMap(([key, value]) => export52(value) && typeof value.average === "number" && Number.isFinite(value.average) ? [[key, value.average]] : []));
        s.reviewRevision = revision;
      }
      notifyReviewRatingsChanged(previous, s.reviewRatings);
    }
    function notifyReviewRatingsChanged(previous, next) {
      if (s.reviewRatingsListeners.size === 0 || !previous && !next) return;
      let changed = null;
      if (previous && next) {
        changed = /* @__PURE__ */ new Set();
        if (previous !== next) {
          for (const [key, value] of next) if (previous.get(key) !== value) changed.add(key);
          for (const key of previous.keys()) if (!next.has(key)) changed.add(key);
        }
      }
      for (const listener of s.reviewRatingsListeners) {
        try {
          listener(changed);
        } catch (err) {
          console.warn(`${logPrefix} review ratings listener failed:`, err);
        }
      }
    }
    return { applyReviewRatings };
  }

  // client/src/features/media-tags/pipeline/after-layout.ts
  function createAfterLayout() {
    let waiting = [];
    let running = false;
    let observer = null;
    if (typeof ResizeObserver === "function") observer = new ResizeObserver(run);
    function run() {
      observer?.disconnect();
      const batch = waiting;
      waiting = [];
      running = true;
      for (const callback of batch) try {
        callback(true);
      } catch (err) {
        console.warn("🪼 Jellyfin Enhanced [TagPipeline]: something to do after a layout failed:", err);
      }
      queueMicrotask(() => {
        running = false;
      });
    }
    return (callback) => {
      if (!observer || document.hidden && waiting.length === 0) {
        callback(false);
        return;
      }
      waiting.push(callback);
      if (waiting.length > 1) return;
      const watch = () => {
        observer?.observe(document.documentElement);
      };
      if (running) requestAnimationFrame(watch);
      else watch();
    };
  }

  // client/src/features/media-tags/pipeline/card-images.ts
  var ADDED_ROOTS_MAX = 256;
  var OWN_TAG_NODES = ".je-tag-host, .je-tag-caption";
  function addsOnlyOwnTagNodes(record) {
    for (const node of record.addedNodes) {
      if (node instanceof Element && node.matches(OWN_TAG_NODES)) continue;
      return record.target instanceof Element && !!record.target.closest(OWN_TAG_NODES);
    }
    return true;
  }
  function addedCardImages(records) {
    const images = /* @__PURE__ */ new Set();
    let roots = 0;
    for (const record of records) {
      if (record.addedNodes.length === 0 || addsOnlyOwnTagNodes(record)) continue;
      for (const node of record.addedNodes) {
        if (!(node instanceof HTMLElement) || !node.isConnected) continue;
        if (++roots > ADDED_ROOTS_MAX) return null;
        if (node.matches(CARD_IMAGE_SELECTOR)) images.add(node);
        if (node.firstElementChild) for (const image of node.querySelectorAll(CARD_IMAGE_SELECTOR)) images.add(image);
      }
    }
    return images;
  }
  function isHiddenCard(el) {
    return !!el.closest(".card")?.classList.contains("je-hidden") || !!el.closest(".listItem")?.classList.contains("je-hidden");
  }
  var ownerOf = (el) => el.closest(".cardScalable") || el;
  var hasTagHost = (el) => Array.from(ownerOf(el).children).some((c) => c.classList.contains("je-tag-host"));
  function imageItemId(style) {
    const match = style ? /Items\/([a-f0-9]{32})\//i.exec(style) : null;
    return match?.[1] ? match[1].toLowerCase() : "";
  }
  function getItemId(el) {
    const parent = el.closest("[data-id]") || el.closest("[data-itemid]");
    const attrId = parent?.getAttribute("data-id") || parent?.getAttribute("data-itemid");
    const itemId = attrId ? attrId.replace(/-/g, "").toLowerCase() : null;
    if (itemId && /^[a-f0-9]{32}$/.test(itemId)) return itemId;
    return imageItemId(el.style?.backgroundImage) || itemId;
  }
  function getItemType(el) {
    return el.closest("[data-type]")?.getAttribute("data-type") || null;
  }

  // client/src/features/media-tags/pipeline/scan-order.ts
  var AROUND = 1;
  var MEASURED_CARDS_MAX = 200;
  var ROW_SELECTOR = ".emby-scroller";
  var BELOW_SCREEN = 0.25;
  function boxOf(el) {
    try {
      return el.getBoundingClientRect();
    } catch {
      return null;
    }
  }
  function isLaidOut(box) {
    return !!box && !(box.width === 0 && box.height === 0);
  }
  function besideRow(el, box, rows) {
    const row = el.closest(ROW_SELECTOR);
    if (!row) return false;
    let clip = rows.get(row);
    if (clip === void 0) {
      clip = boxOf(row);
      rows.set(row, clip);
    }
    return isLaidOut(clip) && (box.right <= clip.left || box.left >= clip.right);
  }
  function screenOf({ rootBounds: area }) {
    if (!area) return { width: window.innerWidth, height: window.innerHeight };
    const screens = 1 + 2 * AROUND;
    return { width: area.width / screens, height: area.height / screens };
  }
  function isInView(box, { width, height }) {
    return box.top < height * (1 + BELOW_SCREEN) && box.right > 0 && box.left < width;
  }
  function placeCards(cards) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rows = /* @__PURE__ */ new Map();
    return new Map(cards.map((el, i) => {
      if (!(vw > 0 && vh > 0)) return [el, "screen"];
      const box = i < MEASURED_CARDS_MAX ? boxOf(el) : null;
      if (!isLaidOut(box) || box.bottom < -vh || box.top >= 2 * vh || box.right <= -vw || box.left >= 2 * vw) return [el, "far"];
      if (!isInView(box, { width: vw, height: vh }) || besideRow(el, box, rows)) return [el, "near"];
      return [el, box.top < vh ? "screen" : "below"];
    }));
  }
  var NOTED_CARDS = 200;
  function dropGone(cards, limit) {
    if (cards.size <= limit) return limit;
    for (const [itemId, el] of cards) if (!el.isConnected) cards.delete(itemId);
    return Math.max(NOTED_CARDS, 2 * cards.size);
  }

  // client/src/features/media-tags/pipeline/scan.ts
  var SCREEN_SLICE = { ms: 200, cards: 12 };
  var IDLE_SLICE = { ms: 8, cards: 4 };
  var IDLE_TIMEOUT_MS = 100;
  var LOOK_EVERY_MS = 50;
  var OPENING_MS = 3e3;
  var ARTWORK_WATCH = { attributes: true, attributeFilter: ["style"], attributeOldValue: true };
  function createScan(s, JE, deps) {
    let identityObserver = null;
    let artworkWatched = /* @__PURE__ */ new WeakSet();
    const awaitingIdentity = /* @__PURE__ */ new WeakSet();
    let nearObserver;
    const near = /* @__PURE__ */ new Set();
    const unplaced = /* @__PURE__ */ new Set();
    const afterLayout = createAfterLayout();
    const far = /* @__PURE__ */ new Set();
    const waiting = /* @__PURE__ */ new Map();
    const onScreen = /* @__PURE__ */ new Set();
    const below = /* @__PURE__ */ new Set();
    const soon = /* @__PURE__ */ new Set();
    const outdated = /* @__PURE__ */ new WeakMap();
    let redrawing = null;
    const rechecks = /* @__PURE__ */ new Map();
    let recheckTimer = null;
    const foundAt = /* @__PURE__ */ new WeakMap();
    let pageAt = 0;
    const cardOnPage = /* @__PURE__ */ new Map();
    let notedCards = NOTED_CARDS;
    let shows = /* @__PURE__ */ new WeakMap();
    const madeFrom = /* @__PURE__ */ new WeakMap();
    const noteMadeFrom = (el, item) => {
      outdated.delete(el);
      madeFrom.set(ownerOf(el), item);
    };
    let sliceScheduled = false, belowScheduled = false;
    let drawingHeld = false;
    let scanScheduled = false;
    const scheduleIdle = typeof requestIdleCallback === "function" ? (fn) => requestIdleCallback(fn, { timeout: IDLE_TIMEOUT_MS }) : (fn) => setTimeout(fn, 16);
    const nextFrame = typeof requestAnimationFrame === "function" ? (fn) => requestAnimationFrame(fn) : (fn) => setTimeout(fn, 16);
    let paintIsNext = false;
    const afterPaint = (fn) => {
      if (paintIsNext) setTimeout(fn, 0);
      else if (JE.core.dom?.afterNextPaint) JE.core.dom.afterNextPaint(fn);
      else nextFrame(() => setTimeout(fn, 0));
    };
    function idleYield() {
      return new Promise((resolve) => scheduleIdle(resolve));
    }
    function scheduleScan() {
      if (scanScheduled) return;
      scanScheduled = true;
      scheduleIdle(scanIfDue);
    }
    function scanIfDue() {
      redrawNow();
      if (!scanScheduled) return;
      scanScheduled = false;
      scanPage();
    }
    function onPageAdditions(mutations) {
      deps.keepLeaving(mutations);
      const images = addedCardImages(mutations);
      if (!images) scanPage();
      else if (images.size > 0) scan(images);
    }
    function holdDrawing(shown) {
      drawingHeld = true;
      void shown.then(() => {
        drawingHeld = false;
        scanPage();
      });
    }
    function scanPage() {
      for (const el of far) if (!el.isConnected) far.delete(el);
      scan(document.querySelectorAll(CARD_IMAGE_SELECTOR));
    }
    function scan(images) {
      if (!deps.hasAnyEnabledRenderer() || !deps.hasApiClient()) return;
      if (drawingHeld) {
        const cards = [...images].filter((el) => !isHiddenCard(el));
        if (cards.length <= BATCH_IDS) askDue(cards);
        return;
      }
      const found = [];
      for (const el of images) {
        if (s.processedCards.has(el)) JE.core.tagLayout?.resumePresentation?.(ownerOf(el));
        else if (!isQueued(el) && identify(el)) found.push(el);
        else continue;
        watch(el);
      }
      const now = performance.now();
      for (const el of found) {
        foundAt.set(el, now);
        noteCard(el);
      }
      notedCards = dropGone(cardOnPage, notedCards);
      if (found.length <= BATCH_IDS) askDue(found);
      deps.noteSpots(found);
      if (found.length === 0) return;
      const asked = unplaced.size > 0;
      for (const el of found) unplaced.add(el);
      if (!asked) afterLayout(place);
    }
    function place(beforePaint) {
      const found = unplaced.size > MEASURED_CARDS_MAX ? [...document.querySelectorAll(CARD_IMAGE_SELECTOR)].filter((el) => unplaced.has(el)) : [...unplaced].filter((el) => el.isConnected);
      unplaced.clear();
      const places = placeCards(found);
      const close = [];
      for (const el of found) {
        if (nearObserver && places.get(el) === "far") {
          far.add(el);
          continue;
        }
        near.add(el);
        close.push(el);
      }
      paintIsNext = beforePaint;
      if (paintIsNext) afterPaint(() => {
        JE.core.tagLayout?.flushFit?.();
      });
      take(close, (el) => places.get(el) ?? "near");
      if (paintIsNext) drawSlice(onScreen, SCREEN_SLICE);
      paintIsNext = false;
    }
    function noteCard(el) {
      const itemId = taggedItemId(el);
      if (!itemId) return;
      const before = cardOnPage.get(itemId);
      if (before && before !== el && !before.isConnected && performance.now() - pageAt >= OPENING_MS) deps.itemReadAgain(itemId);
      cardOnPage.set(itemId, el);
      const shared3 = before && shows.get(before);
      shows.set(el, shared3?.itemId === itemId ? shared3 : { itemId });
    }
    function taggedItemId(el) {
      const itemType = getItemType(el);
      return deps.shouldSkipElement(el) || itemType && !isMediaType(itemType) ? null : getItemId(el);
    }
    function identify(el) {
      if (isHiddenCard(el)) {
        watch(el);
        return null;
      }
      const itemId = taggedItemId(el);
      if (itemId) return { el, itemId, itemType: getItemType(el), reuse: s.cardReuse.get(el) || 0 };
      if (deps.shouldSkipElement(el) || getItemId(el)) markProcessed(el);
      else {
        awaitingIdentity.add(el);
        watchArtwork(el);
      }
      return null;
    }
    function pageLeft(cancelled) {
      for (const el of cancelled) s.processedCards.delete(el);
      pageAt = performance.now();
      cardOnPage.clear();
      notedCards = NOTED_CARDS;
      forgetRechecks();
      const left = /* @__PURE__ */ new Set([...far, ...waiting.keys(), ...onScreen, ...below, ...soon, ...cancelled]);
      for (const cards of [far, waiting, onScreen, below, soon]) cards.clear();
      for (const el of left) {
        if (!el.isConnected) continue;
        far.add(el);
        watch(el);
      }
      if (!nearObserver) take([...far], () => "near");
    }
    function watch(el) {
      if (nearObserver === void 0) {
        nearObserver = null;
        const options = { rootMargin: `${AROUND * 100}%`, scrollMargin: "0px 100%", delay: LOOK_EVERY_MS };
        if (typeof IntersectionObserver === "function") nearObserver = new IntersectionObserver(onNearChange, options);
      }
      nearObserver?.unobserve(el);
      nearObserver?.observe(el);
    }
    function onNearChange(changes) {
      const arrived = [];
      const inView = /* @__PURE__ */ new Set();
      let screen;
      for (const change of changes) {
        const { target } = change;
        if (!(target instanceof HTMLElement)) continue;
        if (!change.isIntersecting) near.delete(target);
        else {
          near.add(target);
          arrived.push(target);
          if (isInView(change.boundingClientRect, screen ?? (screen = screenOf(change)))) inView.add(target);
        }
      }
      take(arrived, (el) => inView.has(el) ? "screen" : "near");
    }
    function askDue(cards) {
      const due = new Set(cards.flatMap((el) => taggedItemId(el) ?? []).filter((id) => deps.entryDue(id)));
      if (due.size > 0) void deps.askEntries(due);
    }
    function take(cards, placeOf) {
      const due = /* @__PURE__ */ new Set();
      let last = null;
      let onScreenWaits = false, unanswered = false;
      for (const el of cards) {
        const drawn2 = s.processedCards.has(el);
        const itemId = drawn2 ? taggedItemId(el) : identify(el)?.itemId;
        if (!itemId) continue;
        if (drawn2 && !cardOnPage.has(itemId)) cardOnPage.set(itemId, el);
        if (deps.entryDue(itemId)) {
          due.add(itemId);
          if (!drawn2) last = el;
        } else {
          const dueAt = deps.entryDueAt(itemId), known = dueAt < Infinity ? deps.heldEntry(itemId) : void 0;
          if (known?.unanswered) unanswered = true;
          else if (dueAt < Infinity && (known?.at ?? 0) < Math.max(foundAt.get(el) ?? 0, pageAt)) rechecks.set(itemId, dueAt);
        }
        if (drawn2) {
          const from = outdated.has(el) ? null : madeFrom.get(ownerOf(el)), card = from && deps.isTagDataPast(from) && identify(el);
          if (card) askBehind(card, from);
        }
        if (drawn2 || isQueued(el)) continue;
        far.delete(el);
        if (deps.entriesServed() && deps.drawableEntry(itemId) === void 0) {
          const place2 = placeOf(el), visible = place2 === "screen" || place2 === "below";
          waiting.set(el, visible);
          onScreenWaits || (onScreenWaits = visible);
          JE.core.tagLayout?.prepareCard(ownerOf(el));
        } else queueFor(placeOf(el)).add(el);
      }
      if (last && !onScreenWaits) addFollowing(due, last);
      if (due.size > 0) void deps.askEntries(due);
      askWhenDue();
      if (unanswered) deps.planQuestion();
      deps.scheduleFetch();
      drawOnScreen();
    }
    function lookAgain(cards, now) {
      for (const el of cards) s.processedCards.delete(el);
      take([...cardsNearScreen()].filter((el) => el.isConnected && (cards.has(el) || deps.unansweredDueAt(taggedItemId(el) ?? "") <= now)), () => "near");
    }
    function askWhenDue() {
      if (recheckTimer || rechecks.size === 0) return;
      recheckTimer = setTimeout(() => {
        recheckTimer = null;
        const now = performance.now(), near2 = new Set(idsNearScreen()), due = [];
        for (const [id, at] of rechecks) {
          if (at > now) continue;
          rechecks.delete(id);
          if (near2.has(id) && deps.entryDue(id)) due.push(id);
        }
        if (due.length > 0) void deps.askEntries(due);
        askWhenDue();
      }, Math.max(0, Math.ceil(Math.min(...rechecks.values()) - performance.now())));
    }
    function forgetRechecks() {
      rechecks.clear();
      if (recheckTimer) clearTimeout(recheckTimer);
      recheckTimer = null;
    }
    function addFollowing(due, last) {
      const following = [...far];
      for (const el of following.slice(following.findIndex((card) => !!(last.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING)))) {
        if (due.size >= BATCH_IDS) return;
        const itemId = getItemId(el);
        if (itemId && deps.entryDue(itemId)) due.add(itemId);
      }
    }
    const cardsNearScreen = () => nearObserver ? near : document.querySelectorAll(CARD_IMAGE_SELECTOR);
    function idsNearScreen() {
      return [...new Set([...cardsNearScreen()].flatMap((el) => taggedItemId(el) ?? []))];
    }
    function drawnFrom(itemId) {
      const el = cardOnPage.get(itemId), was = el && shows.get(el);
      return was?.itemId === itemId && was.entry !== void 0 ? { entry: was.entry } : void 0;
    }
    function entriesArrived(changed = [], tagData, own) {
      const again = [];
      for (const [el, visible] of waiting) {
        const itemId = getItemId(el);
        if (itemId && deps.entriesServed() && deps.drawableEntry(itemId) === void 0) again.push(el);
        else if (waiting.delete(el)) (visible ? onScreen : soon).add(el);
      }
      askDue(again);
      if (changed.length > 0) {
        const ids = new Set(changed);
        for (const el of document.querySelectorAll(CARD_IMAGE_SELECTOR)) {
          const itemId = shows.get(el)?.itemId;
          if (!itemId || !ids.has(itemId) || own?.has(el)) continue;
          const drawn2 = s.processedCards.has(el), owner = ownerOf(el), from = madeFrom.get(owner), close = near.has(el) || !nearObserver;
          if (!drawn2 && from === void 0) continue;
          const item = tagData?.get(itemId);
          if (deps.isOlderTagData(item, from)) continue;
          if (tagData && deps.sameTagData(from, item)) {
            if (from && item) madeFrom.set(owner, item);
            continue;
          }
          outdated.set(el, null);
          if (!close || deps.drawableEntry(itemId) === void 0) wipe(el);
          if (!drawn2) continue;
          release(el);
          (close ? onScreen : far).add(el);
        }
      }
      drawOnScreen();
    }
    function redraw(renderers) {
      if (!redrawing) queueMicrotask(() => queueMicrotask(redrawNow));
      redrawing = /* @__PURE__ */ new Set([...redrawing ?? [], ...renderers]);
    }
    function redrawNow() {
      const renderers = redrawing;
      redrawing = null;
      if (!renderers || !s.pipelineStarted) return;
      deps.dropKept();
      const again = [];
      for (const el of document.querySelectorAll(CARD_IMAGE_SELECTOR)) {
        const drawn2 = s.processedCards.has(el);
        if (!(drawn2 || hasTagHost(el)) || !(taggedItemId(el) || hasTagHost(el) && !getItemId(el) && !deps.shouldSkipElement(el))) continue;
        const before = outdated.get(el);
        if (before !== null) outdated.set(el, before ? /* @__PURE__ */ new Set([...before, ...renderers]) : renderers);
        if (drawn2) again.push(el);
      }
      const places = placeCards(nearObserver ? again.filter((el) => near.has(el)) : again);
      for (const el of again) {
        release(el);
        const place2 = places.get(el);
        if (!place2 && deps.entriesServed() && deps.drawableEntry(getItemId(el) ?? "") === void 0) far.add(el);
        else (place2 === "screen" || place2 === "below" ? onScreen : soon).add(el);
      }
      drawOnScreen();
    }
    function outdateAll() {
      for (const el of document.querySelectorAll(CARD_IMAGE_SELECTOR)) {
        if (!s.processedCards.has(el) && !hasTagHost(el)) continue;
        release(el);
        outdated.set(el, null);
      }
    }
    const isQueued = (el) => unplaced.has(el) || waiting.has(el) || onScreen.has(el) || below.has(el) || soon.has(el);
    const queueFor = (place2) => place2 === "screen" ? onScreen : place2 === "below" ? below : soon;
    function drawOnScreen() {
      drawSlice(onScreen, SCREEN_SLICE);
      if (below.size > 0 && !belowScheduled) {
        belowScheduled = true;
        afterPaint(() => {
          belowScheduled = false;
          for (const el of below) onScreen.add(el);
          below.clear();
          drawOnScreen();
        });
      }
      if (sliceScheduled || onScreen.size + soon.size === 0) return;
      sliceScheduled = true;
      const next = onScreen.size > 0 ? nextFrame : scheduleIdle;
      next(() => {
        sliceScheduled = false;
        if (onScreen.size === 0) drawSlice(soon, IDLE_SLICE);
        drawOnScreen();
      });
    }
    function drawSlice(cards, slice) {
      if (cards.size === 0) return;
      const started = performance.now();
      let drawn2 = 0;
      for (const el of cards) {
        cards.delete(el);
        try {
          drawCard(el);
        } catch (err) {
          console.warn(`${logPrefix} Could not draw a card's tags:`, err);
        }
        if (++drawn2 >= slice.cards && performance.now() - started >= slice.ms) break;
      }
      deps.scheduleFetch();
    }
    function drawCard(el) {
      if (!el.isConnected || s.processedCards.has(el)) return;
      const card = identify(el);
      if (!card) return;
      const entry = deps.entriesServed() ? deps.drawableEntry(card.itemId) : null;
      if (entry === void 0) {
        waiting.set(el, near.has(el));
        if (deps.entryDue(card.itemId)) void deps.askEntries([card.itemId]);
        return;
      }
      if (shows.get(el)?.itemId !== card.itemId) noteCard(el);
      const note = shows.get(el), owner = ownerOf(el), from = madeFrom.get(owner);
      const again = from !== void 0 && from !== entry ? null : outdated.get(el);
      if (again === null && entry === null && !deps.isEntryGone(card.itemId, from)) {
        markProcessed(el);
        askBehind(card);
        return;
      }
      if (note) note.entry = entry;
      madeFrom.set(owner, entry);
      if (deps.putBack(el, card.itemId)) {
        markProcessed(el);
        return;
      }
      outdated.delete(el);
      if (again === null) JE.core.tagLayout?.clearCard(owner);
      markProcessed(el);
      renderCard(card, entry, again ?? null);
    }
    function wipe(el) {
      const owner = ownerOf(el);
      JE.core.tagLayout?.clearCard(owner);
      JE.core.tagLayout?.prepareCard(owner);
      madeFrom.set(owner, null);
    }
    function askBehind(card, was) {
      const renderTarget = resolveRenderTarget(card.el);
      outdated.set(card.el, null);
      s.requestQueue.push({
        ...card,
        renderTarget,
        cardId: JE.core.tagLayout?.cardIdentity?.(renderTarget) ?? "",
        awaiting: false,
        queuedAt: performance.now(),
        was: was ?? void 0,
        clear: () => {
          wipe(card.el);
        }
      });
    }
    function renderCard(card, serverEntry, again) {
      const { el, itemId, itemType } = card;
      const renderTarget = resolveRenderTarget(el);
      const layout = JE.core.tagLayout;
      const cardId = layout?.cardIdentity?.(renderTarget) ?? "";
      const remembered = deps.lookFactsMap().get(itemId);
      const known = serverEntry || (!deps.needsLibraryFacts() || deps.enrichedLookFacts(remembered) ? remembered : null);
      let awaiting = false;
      if (known) layout?.setCardContext?.(renderTarget, known, itemId, cardId);
      else awaiting = layout?.awaitCardContext?.(renderTarget, cardId, itemType);
      layout?.prepareCard(renderTarget);
      if (serverEntry) {
        deps.drawWithRenderers((renderer, name) => {
          if (again) renderer.undraw?.(renderTarget, again.has(name));
          renderer.renderFromServerCache?.(renderTarget, serverEntry, itemId);
        });
        deps.noteDrawn(el, renderTarget, itemId, serverEntry);
        return;
      }
      let asked = 0;
      let drawn2 = 0;
      deps.drawWithRenderers((renderer, name) => {
        asked++;
        if (again) renderer.undraw?.(renderTarget, again.has(name));
        if (renderer.renderFromCache?.(renderTarget, itemId)) drawn2++;
      });
      if (drawn2 < asked || awaiting) {
        s.requestQueue.push({ el, renderTarget, itemId, itemType, cardId, awaiting, queuedAt: performance.now(), reuse: card.reuse });
      }
    }
    function resolveRenderTarget(el) {
      const scalable = el.closest(".cardScalable");
      if (!scalable) return el;
      let tagHost = scalable.querySelector(".je-tag-host");
      if (!tagHost) {
        tagHost = document.createElement("div");
        tagHost.className = "je-tag-host";
        scalable.insertBefore(tagHost, scalable.querySelector(".cardOverlayContainer"));
      }
      return tagHost;
    }
    function markProcessed(el) {
      s.processedCards.add(el);
      watchArtwork(el);
    }
    function release(el) {
      s.processedCards.delete(el);
      s.failed.delete(el);
      s.cardReuse.set(el, (s.cardReuse.get(el) || 0) + 1);
    }
    function resetCards() {
      s.processedCards = /* @__PURE__ */ new WeakSet();
      shows = /* @__PURE__ */ new WeakMap();
      deps.dropKept();
      for (const cards of [unplaced, near, far, waiting, onScreen, below, soon]) cards.clear();
      forgetRechecks();
      nearObserver?.disconnect();
    }
    function stillShows(card) {
      return (s.cardReuse.get(card.el) || 0) === card.reuse;
    }
    function watchArtwork(el) {
      if (!identityObserver || artworkWatched.has(el)) return;
      artworkWatched.add(el);
      identityObserver.observe(el, ARTWORK_WATCH);
    }
    function adoptIdentityObserver(observer) {
      identityObserver = observer;
      artworkWatched = /* @__PURE__ */ new WeakSet();
      for (const el of document.querySelectorAll(CARD_IMAGE_SELECTOR)) {
        if (s.processedCards.has(el) || awaitingIdentity.has(el) || hasTagHost(el)) watchArtwork(el);
      }
    }
    function isIdentityChange(record) {
      const target = record.target;
      if (!(target instanceof Element) || !record.attributeName) return false;
      if (record.attributeName === "style") {
        if (!target.matches(CARD_IMAGE_SELECTOR)) return false;
        const before = imageItemId(record.oldValue);
        const after = imageItemId(target.getAttribute("style"));
        return !!before && !!after && before !== after;
      }
      const norm = (value) => (value || "").replace(/-/g, "").toLowerCase();
      return norm(target.getAttribute(record.attributeName)) !== norm(record.oldValue);
    }
    function releaseReusedCards(mutations) {
      const released = /* @__PURE__ */ new Set();
      for (const record of mutations) {
        const target = record.target;
        if (!(target instanceof HTMLElement)) continue;
        const named = record.attributeName === "style" && awaitingIdentity.has(target);
        if (!named && !isIdentityChange(record)) continue;
        const images = target.matches(CARD_IMAGE_SELECTOR) ? [target] : Array.from(target.querySelectorAll(CARD_IMAGE_SELECTOR));
        for (const el of images) {
          if (awaitingIdentity.has(el) && getItemId(el)) awaitingIdentity.delete(el);
          else if (!s.processedCards.has(el) && !hasTagHost(el)) continue;
          else {
            release(el);
            JE.core.tagLayout?.clearCard(ownerOf(el));
          }
          released.add(el);
        }
      }
      if (released.size > 0) scan(released);
    }
    return { idleYield, scheduleScan, scanIfDue, scanPage, holdDrawing, onPageAdditions, pageLeft, lookAgain, drawnFrom, entriesArrived, noteMadeFrom, wipe, redraw, outdateAll, idsNearScreen, resolveRenderTarget, stillShows, releaseReusedCards, resetCards, adoptIdentityObserver };
  }

  // client/src/features/media-tags/pipeline/series-lookup.ts
  function createSeriesLookup(s, JE, deps) {
    function keep(cache, key, lookup) {
      const promise = lookup().catch(() => {
        if (cache.get(key) === promise) cache.delete(key);
        return null;
      });
      cache.set(key, promise);
      return promise;
    }
    function requestProjections(userId, ids) {
      const wanted = [...new Map(ids.map((id) => [export9(id), id]))];
      const answers = /* @__PURE__ */ new Map();
      for (let i = 0; i < wanted.length; i += SERVER_BATCH_LIMIT) {
        const chunk = wanted.slice(i, i + SERVER_BATCH_LIMIT);
        const response = (async () => {
          const items = /* @__PURE__ */ new Map();
          try {
            const answer = export11(await deps.apiClient().ajax({
              type: "POST",
              url: deps.apiClient().getUrl(`/JellyfinEnhanced/tag-data/${userId}`, { qualitySummary: false }),
              data: JSON.stringify(chunk.map(([, id]) => id)),
              contentType: "application/json",
              dataType: "json"
            }));
            for (const item of export8(answer.Items).map(export6)) items.set(export9(item.Id), item);
          } catch {
          }
          return items;
        })();
        for (const [id] of chunk) answers.set(id, response.then((items) => items.get(id) ?? null));
      }
      return answers;
    }
    async function nativeFirstEpisode(userId, parentId) {
      const episode = firstItem(export11(await deps.apiClient().ajax({
        type: "GET",
        url: deps.apiClient().getUrl("/Items", {
          ParentId: parentId,
          IncludeItemTypes: "Episode",
          IsVirtualItem: false,
          Recursive: true,
          SortBy: "PremiereDate",
          SortOrder: "Ascending",
          Limit: 1,
          EnableTotalRecordCount: false,
          Fields: "MediaStreams,MediaSources,Genres",
          userId
        }),
        dataType: "json"
      })));
      if (!episode?.Id) return episode;
      const id = String(episode.Id);
      return await requestProjections(userId, [id]).get(export9(id)) ?? episode;
    }
    function warmFirstEpisodes(userId, containers) {
      const missing = containers.filter(({ parentId }) => !s.firstEpisodeCache.has(parentId));
      const answers = requestProjections(userId, missing.map(({ episodeId }) => episodeId));
      for (const { parentId, episodeId } of missing) {
        void keep(s.firstEpisodeCache, parentId, async () => await answers.get(export9(episodeId)) ?? nativeFirstEpisode(userId, parentId));
      }
    }
    async function getFirstEpisode(userId, parentId, firstEpisodeId = null) {
      if (firstEpisodeId) warmFirstEpisodes(userId, [{ parentId, episodeId: firstEpisodeId }]);
      return s.firstEpisodeCache.get(parentId) ?? keep(s.firstEpisodeCache, parentId, () => nativeFirstEpisode(userId, parentId));
    }
    async function nativeSeries(userId, seriesId) {
      const item = JE.helpers?.getItemCached ? await JE.helpers.getItemCached(seriesId, { userId }) : await deps.apiClient().getItem(userId, seriesId);
      if (!export52(item)) throw new TypeError("A series lookup brought no item");
      return item;
    }
    function warmParentSeries(userId, seriesIds) {
      const missing = seriesIds.filter((seriesId) => !s.parentSeriesCache.has(seriesId));
      const answers = requestProjections(userId, missing);
      for (const seriesId of missing) {
        void keep(s.parentSeriesCache, seriesId, async () => await answers.get(export9(seriesId)) ?? nativeSeries(userId, seriesId));
      }
    }
    async function getParentSeries(userId, seriesId) {
      return s.parentSeriesCache.get(seriesId) ?? keep(s.parentSeriesCache, seriesId, () => nativeSeries(userId, seriesId));
    }
    async function itemExtras(item) {
      const userId = deps.apiClient().getCurrentUserId() ?? "", stripRevision = s.tagStripRevision === "none" ? "none" : null;
      const enabled = [...s.renderers.values()].filter((renderer) => renderer.isEnabled());
      const first = export52(item.FirstEpisode) ? item.FirstEpisode : null;
      const seriesId = neededSeriesId(item, enabled);
      if (seriesId) warmParentSeries(userId, [seriesId]);
      const [firstEpisode, parentSeries] = await Promise.all([
        first?.NeedsStreamFetch && enabled.some((renderer) => renderer.needsFirstEpisode) ? getFirstEpisode(userId, String(item.Id), export4(first.Id)) : first,
        seriesId ? getParentSeries(userId, seriesId) : null
      ]);
      return { firstEpisode, parentSeries, ratingParentSeries: item.CommunityRating || item.CriticRating ? null : parentSeries, stripRevision };
    }
    return { getFirstEpisode, warmFirstEpisodes, getParentSeries, warmParentSeries, itemExtras };
  }

  // client/src/features/media-tags/pipeline/tag-pipeline.ts
  var START_RETRY_MS = 100;
  var MAX_POSTPONED_STARTS = 600;
  var BODY_PRIORITY = 5;
  var OVERLAY_SELECTOR = OVERLAYS.map((name) => `.${name}-overlay-container`).join(", ");
  var TAGGED_SELECTOR = TAGGED_ATTRIBUTES.map((name) => `[${name}]`).join(", ");
  function navigationRoute() {
    const url = new URL(window.location.href);
    const [hashPath, hashQuery = ""] = url.hash.split("?");
    const params = new URLSearchParams(hashQuery);
    for (const [name, value] of url.searchParams) params.append(name, value);
    params.delete("query");
    params.sort();
    return `${url.pathname}${hashPath}?${params}`;
  }
  function createTagPipeline(JE) {
    const s = createPipelineState(JE);
    const deps = {};
    Object.assign(
      deps,
      { apiClient: export0, hasApiClient: export1 },
      createItemFacts(s, JE, deps),
      createRenderers(s, JE, deps),
      createSeriesLookup(s, JE, deps),
      createHeldEntries(s, JE, deps),
      createRecentEntries(s, JE, deps),
      createReviewRatings(s),
      createLookFacts(s, JE, deps),
      createKeptCards(s, JE, deps),
      createScan(s, JE, deps),
      createQueue(s, JE, deps),
      createAskAgain(s, deps)
    );
    let postponedStarts = 0;
    function initialize() {
      if (!JE.helpers?.onBodyMutation) {
        postponedStarts++;
        if (postponedStarts > MAX_POSTPONED_STARTS) {
          console.error(`${logPrefix} helpers.onBodyMutation never became available; tags stay off`);
          return;
        }
        if (postponedStarts === 1) console.warn(`${logPrefix} helpers.onBodyMutation not available, retrying...`);
        setTimeout(initialize, START_RETRY_MS);
        return;
      }
      if (s.pipelineStarted) return;
      if (!deps.anyTagTypeEnabled()) {
        s.startWhenRendererRegisters = true;
        console.log(`${logPrefix} No tag renderers enabled; idle until one is`);
        return;
      }
      s.startWhenRendererRegisters = false;
      s.pipelineStarted = true;
      JE.helpers.onBodyMutation("tag-pipeline", deps.onPageAdditions, { priority: BODY_PRIORITY });
      const createObserver = JE.core?.dom?.createObserver || JE.helpers?.createObserver;
      if (typeof createObserver === "function") {
        const observer = createObserver("tag-pipeline-card-identity", deps.releaseReusedCards, document.body, {
          subtree: true,
          attributes: true,
          attributeFilter: ["data-id", "data-itemid"],
          attributeOldValue: true
        });
        if (observer instanceof MutationObserver) deps.adoptIdentityObserver(observer);
      }
      if (JE.helpers.onNavigate) {
        s.lastNavigationRoute = navigationRoute();
        JE.helpers.onNavigate(() => {
          const route = navigationRoute();
          if (route === s.lastNavigationRoute) return;
          s.lastNavigationRoute = route;
          deps.advanceBatchGeneration();
          s.firstEpisodeCache.clear();
          s.parentSeriesCache.clear();
          const cancelled = [...[...s.requestQueue, ...s.activeBatch].map(({ el }) => el), ...s.failed];
          s.requestQueue = [];
          s.failed.clear();
          if (s.fetchTimer) clearTimeout(s.fetchTimer);
          s.fetchTimer = null;
          deps.pageLeft(cancelled);
        });
      }
      if (JE.helpers?.addCSS) {
        JE.helpers.addCSS("je-tag-pipeline-perf", `
                .je-tag-host {
                    position: absolute !important;
                    top: 0; left: 0; right: 0; bottom: 0;
                    pointer-events: none;
                    overflow: visible;
                    z-index: 0;
                }
                .je-tag-host .genre-overlay-container,
                .je-tag-host .quality-overlay-container,
                .je-tag-host .language-overlay-container,
                .je-tag-host .rating-overlay-container,
                .je-tag-host .age-rating-overlay-container,
                .je-tag-host .status-overlay-container,
                .je-tag-host .logo-overlay-container {
                    pointer-events: none;
                    z-index: auto !important;
                }
                /* The top-right indicator offset (unwatched count, played check) is a
                   stable slot rule in tags/tag-layout-styles.js. */
            `);
        const scaleCss = `
                @supports (container-type: inline-size) {
                    .je-tag-host { container-type: inline-size; }
                    html:not(.layout-mobile) .je-tag-host .quality-overlay-container { gap: calc(clamp(1px, 1.8cqw, 4px) * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); }
                    html:not(.layout-mobile) .je-tag-host .quality-overlay-label, html:not(.layout-mobile) .je-tag-host .language-chip {
                        font-size: calc(clamp(9px, 6.6cqw, 13.6px) * var(--je-tag-scale, 1));
                        padding: calc(clamp(0px, 0.6cqw, 2px) * var(--je-tag-scale, 1)) calc(clamp(4px, 4.2cqw, 10px) * var(--je-tag-scale, 1));
                        border-radius: calc(clamp(2px, 2.4cqw, 5px) * var(--je-tag-scale, 1));
                    }
                    html:not(.layout-mobile) .je-tag-host .language-overlay-container { gap: calc(clamp(1px, 1.8cqw, 3px) * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); }
                    html:not(.layout-mobile) .je-tag-host .language-flag { width: calc(clamp(16px, 15cqw, 32px) * var(--je-tag-scale, 1)); }
                    html:not(.layout-mobile) .je-tag-host .rating-overlay-container { gap: calc(clamp(2px, 1.8cqw, 3px) * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); }
                    html:not(.layout-mobile) .je-tag-host .rating-tag {
                        font-size: calc(clamp(9px, 6.8cqw, 13px) * var(--je-tag-scale, 1));
                        padding: calc(clamp(2px, 2cqw, 4px) * var(--je-tag-scale, 1)) calc(clamp(4px, 4.5cqw, 8px) * var(--je-tag-scale, 1));
                        gap: calc(clamp(2px, 2.2cqw, 4px) * var(--je-tag-scale, 1));
                    }
                    html:not(.layout-mobile) .je-tag-host .rating-star-icon { font-size: calc(clamp(9px, 7cqw, 14px) * var(--je-tag-scale, 1)) !important; }
                    html:not(.layout-mobile) .je-tag-host .rating-tomato-icon { width: calc(clamp(9px, 7cqw, 14px) * var(--je-tag-scale, 1)); height: calc(clamp(9px, 7cqw, 14px) * var(--je-tag-scale, 1)); }
                    html:not(.layout-mobile) .je-tag-host .genre-overlay-container { gap: calc(clamp(2px, 1.8cqw, 4px) * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); }
                    html:not(.layout-mobile) .je-tag-host .genre-tag {
                        width: calc(clamp(18px, 15cqw, 30px) * var(--je-tag-scale, 1));
                        height: calc(clamp(18px, 15cqw, 30px) * var(--je-tag-scale, 1));
                        min-width: calc(clamp(18px, 15cqw, 30px) * var(--je-tag-scale, 1));
                    }
                    html:not(.layout-mobile) .je-tag-host .genre-tag .je-msym-outlined { font-size: calc(clamp(11px, 9.5cqw, 20px) * var(--je-tag-scale, 1)); }
                }
            `;
        JE.helpers.addCSS("je-tag-card-scale", JE.core.tagLayout?.preserveLegacySizing?.(scaleCss) || scaleCss);
        JE.helpers.addCSS("je-tag-hover-fade", `
                body.je-tags-hide-on-hover .card:hover .je-tag-host:not([data-je-layout="summary"]):not([data-je-layout="minimal"]) {
                    opacity: 0 !important;
                    transition: opacity 0.15s ease;
                }
            `);
        if (JE.currentSettings?.tagsHideOnHover) {
          document.body.classList.add("je-tags-hide-on-hover");
        }
      }
      const firstPosters = JE.loader?.firstView?.();
      if (firstPosters) deps.holdDrawing(firstPosters);
      start();
      console.log(`${logPrefix} Initialized`);
    }
    function start() {
      deps.loadRecent();
      deps.scanPage();
    }
    function forgetDrawnTags(signedOut = false) {
      deps.dropRecent(signedOut);
      forgetFacts();
      clearProcessed();
      try {
        document.querySelectorAll(OVERLAY_SELECTOR).forEach((el) => el.remove());
        document.querySelectorAll(TAGGED_SELECTOR).forEach((el) => {
          for (const name of TAGGED_ATTRIBUTES) el.removeAttribute(name);
        });
        JE.core.tagLayout?.clearAll();
      } catch (err) {
        console.warn(`${logPrefix} Could not clear the tags on the page:`, err);
      }
    }
    function forgetFacts() {
      deps.forgetEntries();
      for (const renderer of s.renderers.values()) {
        try {
          renderer.onServerCacheRefresh?.(null);
        } catch (err) {
          console.warn(`${logPrefix} A renderer could not drop its tag data:`, err);
        }
      }
    }
    function clearProcessed() {
      deps.resetCards();
      s.requestQueue = [];
      s.failed.clear();
      deps.advanceBatchGeneration();
      s.firstEpisodeCache.clear();
      s.parentSeriesCache.clear();
    }
    const api = {
      registerRenderer: deps.registerRenderer,
      initialize,
      getFirstEpisode: deps.getFirstEpisode,
      getParentSeries: deps.getParentSeries,
      rememberItemFacts: deps.rememberItemFacts,
      peekItemFacts: deps.peekItemFacts,
      itemFactsExpiry: deps.itemFactsExpiry,
      lookupItemFacts: deps.lookupItemFacts,
      peekSeasonFacts: deps.peekSeasonFacts,
      /**
       * The user's tag entry already in memory for an
       * item, without fetching (the status renderer reads parent facts, the
       * tag look lock reads an item's library and genres). The shared entry
       * is read-only; a memory miss is null.
       * @param itemId - Normalised item id.
       * */
      peekServerEntry(itemId) {
        return deps.heldEntry(itemId)?.entry ?? null;
      },
      /** @param name - Renderer name (e.g. 'quality'). */
      getRenderer(name) {
        return s.renderers.get(name);
      },
      rendererNames: () => [...s.renderers.keys()],
      /** The item data an item's cards are matched on by tag look rules (server entry, remembered, else fetched). */
      itemLookFacts: deps.itemLookFacts,
      /** What a /tag-data item's tags are drawn with besides itself: its first episode, its series. */
      itemExtras: deps.itemExtras,
      /** Every tag entry in memory: those of the cards seen last. */
      serverEntries: deps.heldEntries,
      waitForServerCache: deps.waitForServerCache,
      /** End the running waitForServerCache() (it resolves false). */
      stopWaitingForServerCache() {
        s.serverCacheWait++;
      },
      /**
       * Review rating averages that came with the tag entries, once the
       * requests in flight are answered: Map<"mediaType:tmdbKey",
       * average>, or null when none came (the server's index or the poster chips are
       * off) — the user review tags then ask /reviews/ratings themselves.
       * */
      getReviewRatings() {
        return deps.asksAnswered().then(() => s.reviewRatings);
      },
      /**
       * The review rating averages already at hand, without waiting.
       * */
      peekReviewRatings() {
        return s.reviewRatings;
      },
      /** @returns performance.now() when the request behind the current review averages started (0 = none). */
      getReviewRatingsRequestedAt() {
        return s.reviewRatingsRequestedAt;
      },
      /**
       * What Spoiler Guard's Hide tags strips from this user's /tag-data
       * answers: "none" for nothing, another string for a guard set, null
       * while unknown (before the first answer when the bootstrap did not
       * say, and after a user switch or Spoiler Guard change).
       * */
      tagStripRevision() {
        return s.tagStripRevision;
      },
      /**
       * Subscribe to accepted review averages maps.
       * @param listener - Receives the "mediaType:tmdbKey" keys whose value changed (possibly none), or null for all.
       */
      onReviewRatingsChanged(listener) {
        s.reviewRatingsListeners.add(listener);
      },
      // For reinitialize support
      clearProcessed,
      /**
       * Ask for every card's tags anew, and take the ones on the page off meanwhile: this user just changed what
       * Spoiler Guard strips from them.
       */
      async invalidateServerCache() {
        s.tagStripRevision = null;
        if (!s.pipelineStarted) return;
        forgetDrawnTags();
        deps.scanPage();
      },
      scheduleScan: deps.scheduleScan,
      scanIfDue: deps.scanIfDue,
      redraw: deps.redraw,
      askAnew: deps.askAnew
    };
    Object.assign(deps, { initialize, forgetDrawnTags, api });
    JE.tagPipeline = api;
    followSettings(JE, (anew) => {
      s.indexOff = false;
      if (!s.pipelineStarted) return;
      if (anew) {
        forgetFacts();
        s.lookFacts = null;
        deps.outdateAll();
      }
      deps.loadRecent();
    });
    JE.session?.onUserChange("tag-pipeline", () => {
      forgetDrawnTags(true);
      s.tagStripRevision = null;
      s.indexOff = false;
      s.lookFacts = null;
      s.reviewRatings = null;
      s.reviewRevision = null;
      s.reviewRatingsRequestedAt = 0;
    });
    document.addEventListener("je:user-data-loaded", () => {
      JE.reinitializeTagLayout?.();
      if (s.pipelineStarted) start();
    });
    console.log(`${logPrefix} Module loaded`);
  }

  // client/src/features/media-tags/pipeline/tag-pipeline-entry.ts
  createTagPipeline(export5());
})();
})();
//# sourceMappingURL=tag-pipeline.js.map
