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

  // client/generated-shared/stub/client/src/features/spoiler-guard/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/spoiler-guard/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "spoilerHost");

  // client/generated-shared/stub/client/src/features/spoiler-guard/ownership.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/spoiler-guard/ownership");
  var export02 = /* @__PURE__ */ sharedExport(shared2, "own");

  // client/src/features/spoiler-guard/ids-logic.ts
  var MADE_FOR_GUARD = "sb-";
  function normalizeId(id) {
    if (!id) return "";
    if (typeof id !== "string" && typeof id !== "number" && typeof id !== "bigint") return "";
    return String(id).replace(/-/g, "").toLowerCase();
  }

  // client/src/features/spoiler-guard/wire.ts
  function decodeWatched(message) {
    const { Data } = message ?? {};
    if (!Array.isArray(Data?.UserDataList)) return [];
    return Data.UserDataList.flatMap((title) => typeof title?.ItemId === "string" && typeof title.Played === "boolean" ? [{ id: normalizeId(title.ItemId), played: title.Played }] : []);
  }

  // client/src/features/spoiler-guard/late-answers.ts
  var { JE, internal, host } = export0();
  var owner = export02(JE, "late-answers", false);
  var titlesRoute = /^(?!.*\/(?:JellyfinEnhanced|Images|PlaybackInfo|UserData|Rating)\b)[^?]*\/(?:(?:Items|Shows|Movies|UserItems|Search)(?:[/?]|$)|Videos\/[^/?]+\/AdditionalParts)/i;
  var LOADING_MS = 12e4;
  var MARK = /([?&])jeGuard=(\d+)(?:&|$)/;
  var changes = 0;
  var session = () => JE.session?.getEpoch() ?? 0;
  var guardedIn = null;
  function matters(asked) {
    const now = session();
    if (internal.everGuarded()) guardedIn = now;
    return asked === now && guardedIn === now;
  }
  var seen = /* @__PURE__ */ new WeakSet();
  async function askCurrent(method, url, ask) {
    const asked = session(), titles = method === "GET" && titlesRoute.test(url);
    for (; ; ) {
      const before = changes, response = await ask();
      if (!titles || before === changes || !response.ok || !matters(asked)) {
        seen.add(response);
        return response;
      }
      void response.body?.cancel().catch(() => {
      });
    }
  }
  function askUnseenAgain(ms) {
    if (typeof Response !== "function") return;
    const original = Response.prototype.json, asked = session();
    let on = true;
    const json = async function() {
      const value = await original.call(this), client = host.ApiClient, { url } = this;
      const old = on && !seen.has(this) && titlesRoute.test(url) && Number(MARK.exec(url)?.[2] ?? -1) !== changes && matters(asked);
      if (!old || !client?.getJSON || !url.startsWith(`${client.serverAddress?.() ?? ""}/`)) return value;
      const address = url.replace(MARK, "$1").replace(/[?&]$/, "");
      return client.getJSON(`${address}${address.includes("?") ? "&" : "?"}jeGuard=${changes}`);
    };
    Response.prototype.json = json;
    owner.later(owner.track(() => {
      on = false;
      if (Response.prototype.json === json) Response.prototype.json = original;
    }), ms);
  }
  function followChanges() {
    const start = performance.now();
    let looking = false;
    const changed = () => {
      changes++;
      matters(session());
      const left = start + LOADING_MS - performance.now();
      if (looking || left <= 0) return;
      looking = true;
      askUnseenAgain(left);
    };
    window.addEventListener("je:spoiler-state-changed", changed);
    return () => {
      window.removeEventListener("je:spoiler-state-changed", changed);
      changes++;
      matters(session());
      owner.reset();
    };
  }

  // client/src/features/shared/user-data.ts
  function onUserData(name, client, heard2) {
    const user = () => client.getCurrentUserId?.() ?? "";
    let tabs = null;
    try {
      tabs = new BroadcastChannel(`je-user-data-${name}`);
    } catch {
    }
    if (tabs) tabs.onmessage = ({ data }) => {
      if (data?.user === user()) heard2(data.message);
    };
    const stop = client.subscribe?.(["UserDataChanged"], (message) => {
      heard2(message);
      tabs?.postMessage({ user: user(), message });
    });
    return () => {
      tabs?.close();
      if (typeof stop === "function") stop();
    };
  }

  // client/src/features/spoiler-guard/watched-refresh.ts
  var { JE: JE2, internal: internal2, ApiClient, host: host2 } = export0();
  var owner2 = export02(JE2, "watched", false);
  var playedRoute = /\/(?:Users\/[a-f0-9-]+\/PlayedItems|UserPlayedItems)\/([a-f0-9-]+)/i;
  var stoppedRoute = /\/Sessions\/Playing\/Stopped(?:\?|$)/i;
  var MESSAGE_MS = 1500;
  var uninstall = null;
  var waiting = null;
  var pictures = /* @__PURE__ */ new Set();
  var watched = /* @__PURE__ */ new Map();
  var presses = /* @__PURE__ */ new Map();
  function toldOf(key) {
    presses.get(key)?.();
    return presses.delete(key);
  }
  var keyOf = (id) => `${ApiClient.getCurrentUserId() ?? ""}:${id}`;
  function follow(changed) {
    if (!changed.size || !internal2.hasAnyState()) return;
    window.dispatchEvent(new CustomEvent("je:spoiler-watched-changed"));
    const draw = (pages) => {
      if (pages.length) JE2.live?.redrawDetails((view) => pages.includes(view));
    };
    const idsOn = (view) => [...view.querySelectorAll("[data-id]")].map(({ dataset }) => internal2.normalizeId(dataset.id));
    const concerned = [];
    for (const view of document.querySelectorAll("#itemDetailPage")) {
      const ids = idsOn(view), film = internal2.normalizeId(view.querySelector('.btnPlaystate[data-type="Movie"]')?.dataset.id);
      if (!ids.some((id) => changed.has(id))) continue;
      if (ids.some((id) => internal2.isEnabledFor(id) || internal2.isMovieEnabledFor(id) || internal2.isCollectionEnabledFor(id))) concerned.push(view);
      else if (changed.has(film)) internal2.isMovieInScope(film).then((guarded) => {
        if (guarded) draw([view]);
      }, () => void 0);
    }
    draw(concerned);
  }
  var stopped = /* @__PURE__ */ new Map();
  function playerClosed(body) {
    let id = "";
    try {
      id = internal2.normalizeId(JSON.parse(String(body))?.ItemId);
    } catch {
    }
    if (!id) return;
    stopped.get(id)?.();
    stopped.set(id, owner2.later(() => {
      stopped.delete(id);
      watched.delete(keyOf(id));
      follow(/* @__PURE__ */ new Set([id]));
    }, MESSAGE_MS));
  }
  function heard(message) {
    const titles = decodeWatched(message);
    const repeats = titles.filter(({ id }) => toldOf(keyOf(id))).length > 0;
    follow(new Set(titles.filter(({ id, played }) => {
      stopped.get(id)?.();
      stopped.delete(id);
      const before = watched.get(keyOf(id)) ?? (repeats ? false : void 0);
      watched.set(keyOf(id), played);
      return before !== played;
    }).map(({ id }) => id)));
  }
  var listening = null;
  function silence() {
    const ending = listening;
    listening = null;
    if (typeof ending?.stop === "function") ending.stop();
  }
  function listen() {
    const client = host2.ApiClient;
    if (listening?.client === client) return;
    silence();
    listening = { client, stop: null };
    try {
      listening.stop = client && onUserData("guard", client, heard);
    } catch (error) {
      console.warn("🪼 Jellyfin Enhanced [SpoilerGuard]: no messages about watched titles; one marked elsewhere shows once its page is opened again:", error);
    }
  }
  function pressed(method, url) {
    const id = internal2.normalizeId(playedRoute.exec(url)?.[1]);
    if (!id || method !== "POST" && method !== "DELETE") return false;
    if (internal2.isStateLoaded() && internal2.isLoadOk() && !internal2.hasAnyState()) return false;
    const key = keyOf(id);
    watched.set(key, method === "POST");
    toldOf(key);
    presses.set(key, owner2.later(() => presses.delete(key), MESSAGE_MS));
    follow(/* @__PURE__ */ new Set([id]));
    return true;
  }
  function loadAnew() {
    const items = pictures;
    pictures = /* @__PURE__ */ new Set();
    if (items) internal2.refreshSpoilerableImages((id, tag) => items.has(id) || !tag || tag.startsWith(MADE_FOR_GUARD), () => true);
    else internal2.refreshSpoilerableImages();
  }
  function answered(method, url, body) {
    const press = playedRoute.test(url);
    if (!press && !stoppedRoute.test(url)) return void 0;
    const token = owner2.lease();
    return () => {
      if (!token.current()) return;
      if (!press) playerClosed(body);
      else if (pressed(method, url)) {
        waiting?.();
        if (method === "DELETE") pictures = null;
        else pictures?.add(internal2.normalizeId(playedRoute.exec(url)?.[1]));
        waiting = owner2.later(loadAnew, 200);
      }
    };
  }
  internal2.installWatchedRefresh = () => {
    listen();
    if (uninstall) return uninstall;
    let installed = true;
    const stopFollowing = followChanges();
    const originalFetch = window.fetch;
    const wrappedFetch = function(input, init) {
      if (!installed) return originalFetch.call(this, input, init);
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = String(init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
      const then = answered(method, url, init?.body);
      const promise = askCurrent(method, url, () => originalFetch.call(this, input, init));
      if (then) void promise.then((response) => {
        if (response.ok) then();
      }).catch(() => {
      });
      return promise;
    };
    if (typeof originalFetch === "function") window.fetch = wrappedFetch;
    const requests = /* @__PURE__ */ new WeakMap();
    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;
    const open = function(method, url, async = true, username, password) {
      if (installed) requests.set(this, { method: method.toUpperCase(), url: String(url) });
      originalOpen.call(this, method, url, async, username, password);
    };
    const send = function(body) {
      const request = installed ? requests.get(this) : void 0;
      const then = request && answered(request.method, request.url, body);
      if (then) {
        const xhr = this;
        const completed = () => {
          release();
          if (xhr.status >= 200 && xhr.status < 300) then();
        };
        const release = owner2.track(() => xhr.removeEventListener("loadend", completed));
        xhr.addEventListener("loadend", completed, { once: true });
      }
      originalSend.call(this, body);
    };
    XMLHttpRequest.prototype.open = open;
    XMLHttpRequest.prototype.send = send;
    const undo = uninstall = () => {
      if (uninstall !== undo) return;
      uninstall = null;
      installed = false;
      stopFollowing();
      silence();
      owner2.reset();
      if (window.fetch === wrappedFetch) window.fetch = originalFetch;
      if (XMLHttpRequest.prototype.open === open) XMLHttpRequest.prototype.open = originalOpen;
      if (XMLHttpRequest.prototype.send === send) XMLHttpRequest.prototype.send = originalSend;
    };
    JE2.core?.lifecycle?.register("spoiler-guard-watched-installation").onTeardown(undo);
    return undo;
  };
})();
})();
//# sourceMappingURL=watched-refresh.js.map
