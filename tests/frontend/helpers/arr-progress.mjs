// Shared set-up for the download-progress and arrival specs (js/arr/progress/*): the real modules over a fake
// server that answers the frozen contract (R1 POST arr/progress, R2 GET arr/progress/rev, R3 GET
// arr/progress/item/{id}, R4 GET arr/progress/arrival), a controllable IntersectionObserver, and stubbed
// navigation, session and item cache. Timings are shortened so every spec runs in milliseconds.
import { setTimeout as sleep } from 'node:timers/promises';
import { createHarness, englishT } from './harness.mjs';

export const MODULES = ['arr/progress/progress-core.js', 'arr/progress/progress-styles.js', 'arr/progress/progress-cards.js', 'arr/progress/arrival.js', 'arr/progress/progress-details.js'];
export const SERVER_ID = '0202511b0eac4284ab045b3ba556d72e';

/** 32-hex ids from a number. */
export const hex = n => n.toString(16).padStart(32, '0');

/**
 * An error as JE's api-client throws it for a non-2xx answer.
 * @param {number} status HTTP status.
 * @param {string} [code] The contract's 404 code ("gone" or "disabled").
 */
export function httpError(status, code) {
  return Object.assign(new Error(`HTTP ${status}`), { status, responseJSON: code ? { error: 'x', code } : undefined });
}

/**
 * The plugin side of the contract, held in plain fields a spec changes between reads.
 *   progress: id -> { mode, pct, upgrade } (R1 and R3's progress)
 *   items: id -> R3 body, or an Error (httpError) to throw, or a function returning either
 *   arrival: old id -> openItemId (R4)
 *   fail: { progress?, rev?, item?, arrival? } -> Error thrown by that route instead of answering
 */
export function fakeServer(init = {}) {
  const server = {
    rev: 'r1', next: 30, revNext: null, progress: new Map(), items: new Map(), arrival: new Map(), fail: {}, calls: [], extra: {},
    ...init,
    /** Calls to one route ('progress' | 'rev' | 'item' | 'arrival' | other paths). */
    count(route) { return server.calls.filter(c => c.route === route).length; },
    of(route) { return server.calls.filter(c => c.route === route); },
    async plugin(path, options = {}) {
      const route = path === '/arr/progress' ? 'progress' : path === '/arr/progress/rev' ? 'rev'
        : path.startsWith('/arr/progress/item/') ? 'item' : path.startsWith('/arr/progress/arrival') ? 'arrival' : path;
      server.calls.push({ route, path, options });
      // Answers land after a turn, as a network answer would.
      await Promise.resolve();
      if (server.fail[route]) throw server.fail[route];
      if (route === 'progress') {
        const ids = options.body.ids;
        return { rev: server.rev, next: server.next, items: ids.filter(id => server.progress.has(id)).map(id => ({ id, pct: null, upgrade: false, ...server.progress.get(id) })) };
      }
      if (route === 'rev') return { rev: server.rev, next: server.revNext ?? server.next };
      if (route === 'item') {
        const id = decodeURIComponent(path.slice('/arr/progress/item/'.length));
        let body = server.items.get(id);
        if (typeof body === 'function') body = body(server);
        if (body instanceof Error) throw body;
        if (!body) throw httpError(404, 'gone');
        return { id, rev: server.rev, progress: server.progress.has(id) ? { pct: null, upgrade: false, ...server.progress.get(id) } : null, ...body };
      }
      if (route === 'arrival') {
        const q = new URLSearchParams(path.split('?')[1]);
        return { openItemId: server.arrival.get(q.get('itemId')) ?? null };
      }
      if (server.extra[path]) return server.extra[path](options);
      throw httpError(404);
    },
  };
  return server;
}

/** A controllable IntersectionObserver: `intersect(cards, inView)` delivers entries to every observer watching them. */
export function fakeIntersections() {
  const observers = new Set();
  class FakeIntersectionObserver {
    constructor(callback, options) { this.callback = callback; this.options = options; this.targets = new Set(); observers.add(this); }
    observe(el) { this.targets.add(el); }
    unobserve(el) { this.targets.delete(el); }
    disconnect() { this.targets.clear(); }
  }
  return {
    FakeIntersectionObserver,
    observed: () => [...observers].flatMap(o => [...o.targets]),
    options: () => [...observers].map(o => o.options),
    intersect(cards, inView = true) {
      for (const o of observers) {
        const entries = cards.filter(c => o.targets.has(c)).map(target => ({ target, isIntersecting: inView }));
        if (entries.length) o.callback(entries, o);
      }
    },
  };
}

/** A library card as jellyfin-web 12 draws it. */
export const cardHtml = (id, type = 'Movie') => `<div class="card" data-id="${id}" data-type="${type}"><div class="cardBox"><div class="cardScalable"><div class="cardImageContainer"></div></div></div></div>`;

/**
 * The details page's desktop/TV poster: jellyfin-web draws it with cardBuilder, so it carries the item's id and type.
 * @param {string} [id] Item id (none: a bare card).
 * @param {string} [type] Item type.
 */
export const posterHtml = (id, type = 'Episode') => `<div class="card"${id ? ` data-id="${id}" data-type="${type}"` : ''}><div class="cardImageContainer"></div></div>`;

/** A details page with both posters (desktop/TV and phone) and Jellyfin's primary container. */
export const detailsHtml = (type = 'Episode', id) => `<div id="itemDetailPage" class="page libraryPage" data-type="${type}">`
  + `<div class="detailImageContainer">${posterHtml(id, type)}</div>`
  + '<div class="detailImageContainer"><div class="cardImageContainer"></div></div>'
  + '<div class="detailPagePrimaryContainer"><div class="detailPagePrimaryContent"><div class="detailSection"></div></div>'
  + '<div class="mainDetailButtons"><button class="btnPlay" type="button"></button></div></div></div>';

/**
 * The real arr-progress modules with fast timings.
 * @param {import('node:test').TestContext} t
 * @param {{live?: object, html?: string, hash?: string, server?: object, config?: object, admin?: boolean, apiClient?: object, items?: object, start?: boolean}} [options]
 */
export function setupProgress(t, { html = '', hash = '#/home', server = fakeServer(), config = {}, admin = true, apiClient = {}, items = {}, start = true, live } = {}) {
  const io = fakeIntersections();
  const itemReads = [];
  const replays = [];
  const userChange = new Map();
  const navigations = [];
  const views = [];
  const bodyMutations = [];
  const session = { epoch: 0 };
  // The next signed-in user's role: what their settings say once je:user-data-loaded fires.
  const state = { admin };
  const h = createHarness({
    html,
    url: `http://jellyfin.test/web/index.html${hash}`,
    globals: { IntersectionObserver: io.FakeIntersectionObserver },
    apiClient: { getItem: async (user, id) => ({ Id: id }), ...apiClient },
    JE: {
      pluginConfig: { ArrProgressActive: true, ArrArrivalActive: true, ...config },
      currentSettings: { isAdmin: admin },
      live: live?.live,
      t: englishT,
      helpers: {
        // As enhanced/helpers.js: the signed-in user's server-computed settings, which plugin.js clears on a switch.
        isAdmin: () => h.JE.currentSettings?.isAdmin === true,
        debounce: fn => fn,
        getItemCached: (id, options) => { itemReads.push({ id, options: options || {} }); return Promise.resolve(items[id] || null); },
      },
      core: {
        api: { plugin: (path, options) => server.plugin(path, options) },
        navigation: {
          onNavigate: fn => { navigations.push(fn); return () => {}; },
          onViewPage: fn => { views.push(fn); return () => {}; },
          replayViewShow: el => replays.push(el),
        },
        lifecycle: { register: () => ({ track: x => x, teardown() {} }) },
        dom: { onBodyMutation: (id, fn) => { bodyMutations.push(fn); return { unsubscribe() {} }; } },
      },
      session: { getEpoch: () => session.epoch, isCurrent: e => e === session.epoch, onUserChange: (k, fn) => userChange.set(k, fn) },
    },
  });
  t.after(() => {
    h.JE.internals?.arrProgressDetails?.stop?.();
    h.JE.internals?.arrProgressCards?.stop?.();
    h.close();
  });
  for (const m of MODULES) h.load(m);
  // plugin.js registers its global reset after the group's modules (core/session.js runs them in that order).
  userChange.set('plugin-globals', () => { h.JE.currentSettings = {}; });
  const P = h.JE.arrProgress;
  Object.assign(P.timing, { minNext: 1, fallbackNext: 60, revRetry: [10, 20, 30], hurryNext: 10, hurryFor: 120 });
  const C = h.JE.internals.arrProgressCards;
  Object.assign(C.timing, { start: 0, flush: 1, retry: [10, 20, 30] });
  const D = h.JE.internals.arrProgressDetails;
  Object.assign(D.timing, { startDelay: 0, retry: [10, 20, 30] });
  const A = h.JE.internals.arrProgressArrival;
  Object.assign(A.timing, { probe: 5, recheck: 5, settle: 5, gap: 0, batch: 0, batchMax: 1000, lost: [5, 5] });
  if (start) h.JE.initializeArrProgress();
  const view = h.document.querySelector('#itemDetailPage');
  const host = { shows: [], hides: [], bubbled: 0 };
  if (view) {
    view.addEventListener('viewbeforehide', e => host.hides.push(e));
    view.addEventListener('viewshow', e => host.shows.push(e));
  }
  h.document.addEventListener('viewshow', () => { host.bubbled++; });
  const until = async (fn, ms = 1500) => {
    for (let waited = 0; waited < ms; waited += 5) {
      if (fn()) return true;
      await sleep(5);
    }
    return !!fn();
  };
  return {
    ...h, server, io, itemReads, replays, userChange, navigations, views, bodyMutations, session, state, P, C, D, A, view, host, until, sleep,
    cards: () => [...h.document.querySelectorAll('.card[data-id]')].filter(c => !c.closest('.detailImageContainer')),
    ring: el => el.querySelector('.cardImageContainer > .je-arr-art'),
    id: () => new URLSearchParams(h.window.location.hash.split('?')[1] || '').get('id'),
    /**
     * A user switch as core/session.js and plugin.js make it: every reset handler in registration order (the
     * plugin's global reset last), then, for a sign-in, the user's settings and je:user-data-loaded.
     * @param {{signedOut?: boolean, loaded?: boolean}} [options] signedOut: nobody signs in; loaded false: stop
     *   before the incoming user's settings arrive (a spec calls `userDataLoaded()` itself).
     */
    switchUser({ signedOut = false, loaded = true } = {}) {
      session.epoch++;
      for (const fn of userChange.values()) fn();
      if (!signedOut && loaded) this.userDataLoaded();
    },
    /** plugin.js's re-bootstrap finished: the incoming user's settings are live and je:user-data-loaded fires. */
    userDataLoaded() {
      h.JE.currentSettings = { isAdmin: state.admin };
      h.document.dispatchEvent(new h.window.CustomEvent('je:user-data-loaded', { detail: { epoch: session.epoch } }));
    },
    /** A navigation as core/navigation.js announces it. */
    navigate(to) { h.window.location.hash = to; for (const fn of navigations) fn(); },
  };
}

/**
 * Holds the next call to `route` of a fake server in transit: the server reads its answer when the call is made (as
 * a real server would), and the caller gets it only once released. With `error`, the held call fails with it instead.
 * @param {ReturnType<typeof fakeServer>} server Fake server.
 * @param {string} route 'progress' | 'rev' | 'item' | 'arrival'.
 * @param {Error} [error] What the held call throws when released.
 * @returns {{asked: () => boolean, release: () => void}} Control.
 */
export function holdNext(server, route, error) {
  const plugin = server.plugin;
  let armed = true;
  let asked = false;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  server.plugin = async (path, options) => {
    const answer = plugin(path, options);
    if (armed && server.calls.at(-1)?.route === route) {
      armed = false;
      asked = true;
      answer.catch(() => {});
      await gate;
      if (error) throw error;
    }
    return answer;
  };
  return { asked: () => asked, release: () => release() };
}

/**
 * Holds the next call to `route` of a fake server BEFORE the server reads its answer, as api-client's lanes do
 * when they queue or demote a request (a low request waits behind normal ones, or behind the next page's): the
 * request was made in one order and reaches the server in another, so it answers with the server's state at
 * release time.
 * @param {ReturnType<typeof fakeServer>} server Fake server.
 * @param {string} route 'progress' | 'rev' | 'item' | 'arrival'.
 * @returns {{asked: () => boolean, release: () => void}} Control.
 */
export function queueNext(server, route) {
  const plugin = server.plugin;
  const routeOf = path => path === '/arr/progress' ? 'progress' : path === '/arr/progress/rev' ? 'rev'
    : path.startsWith('/arr/progress/item/') ? 'item' : path.startsWith('/arr/progress/arrival') ? 'arrival' : path;
  let armed = true;
  let asked = false;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  server.plugin = async (path, options) => {
    if (armed && routeOf(path) === route) {
      armed = false;
      asked = true;
      await gate;
    }
    return plugin(path, options);
  };
  return { asked: () => asked, release: () => release() };
}
