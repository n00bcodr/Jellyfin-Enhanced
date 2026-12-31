import { setImmediate as settle } from 'node:timers/promises';
import { createHarness, deferred } from './harness.mjs';
import { withoutIs } from './old-selectors.mjs';

/** A card id (32 hex digits, as Jellyfin's) for a label such as "r1c3", and back. */
export const idOf = label => Buffer.from(label).toString('hex').padEnd(32, '0');
export const labelOf = id => Buffer.from(id.replace(/(00)+$/, ''), 'hex').toString();
/**
 * A card whose image lies at [left, top] with the given size (none: not laid out).
 * @param {string} label
 * @param {number[]|null} box - [left, top, width, height]
 * `hover`: with the layer that Jellyfin puts over the image for a mouse, in its desktop layout alone (a phone's and a TV's cards have none).
 */
export const card = (label, box = [0, 0, 180, 200], { type = 'Movie', cls = '', hover = true } = {}) => `<div class="card ${cls}" data-id="${idOf(label)}" data-type="${type}"><div class="cardScalable">`
  + `<div class="cardImageContainer"${box ? ` data-rect="${box.join(',')}"` : ''}></div>`
  // The link over the card, as in jellyfin-web's React libraries: the same class, and no card image.
  + `${hover ? `<div class="cardOverlayContainer"><a class="cardImageContainer"${box ? ` data-rect="${box.join(',')}"` : ''}></a></div>` : ''}</div></div>`;
/** `count` cards 200 px apart, the first at `left`, all at `top`: cut off at the screen's right edge after six. */
export const row = (name, top, count, left = 0) => Array.from({ length: count }, (_, i) => card(`${name}c${i}`, [left + i * 200, top, 180, 200])).join('');
/** A library's grid: five cards to a row, `rows` rows of 220 px from `top` on. The screen is 1024 x 768. */
export const grid = (name, rows, top = 0) => Array.from({ length: rows }, (_, r) => row(`${name}${r}`, top + r * 220, 5)).join('');

/** Where the browser keeps the tags of the last visit (pipeline/recent-entries.ts). */
const KEPT = 'JellyfinEnhanced-recentTags';

/**
 * A page with the real tag pipeline and the real page observer (core/dom-observer.js), one renderer, and a browser
 * whose time stands still: idle time, frames, timers, the clock and what is near the screen all move when the test says.
 * The server answers tag entries from `library` (label → entry fields; absent: it has none) when the test calls answer().
 * `kept`: what the browser kept from an earlier page load (page.kept() of that one, or null).
 * `old`: the browser is one before Chrome 88 (old-selectors.mjs).
 * `layouts`: the browser says when it has laid the page out (pipeline/after-layout.ts): page.layout(). Otherwise boxes are read at once.
 */
export async function tagPage(t, html, { library = {}, server = {}, kept = null, strip = 'none', user = 'user-a', settings = { qualityTagsEnabled: true }, config = {}, observer = true, answers = null, live = undefined, loader, layouts = false, old = false } = {}) {
  const idle = [], frames = [], timers = new Map(), requests = [], drawn = [], refreshed = [], userChange = new Map(), navigations = [], laidOut = new Set();
  let seq = 0, boxReads = 0, sizeReads = 0, epoch = 0, keptWrites = 0;
  const clock = { now: 1000 };
  const session = { user, getUserId: () => session.user, getServerId: () => 'server-a', getEpoch: () => epoch, isCurrent: e => e === epoch,
    onUserChange: (name, fn) => userChange.set(name, fn) };
  class NearObserver {
    static last = null;
    constructor(callback, options) { this.callback = callback; this.options = options; this.targets = new Map(); this.fresh = new Set(); NearObserver.last = this; }
    observe(el) { if (!this.targets.has(el)) { this.targets.set(el, false); this.fresh.add(el); } }
    unobserve(el) { this.targets.delete(el); this.fresh.delete(el); }
    disconnect() { this.targets.clear(); }
  }
  /** Reports what it started to watch once the page is laid out. */
  class LayoutObserver { constructor(callback) { this.callback = callback; } observe() { laidOut.add(this); } disconnect() { laidOut.delete(this); } }
  const h = createHarness({ html,
    globals: {
      requestIdleCallback: fn => { idle.push(fn); return idle.length; }, requestAnimationFrame: fn => { frames.push(fn); return frames.length; }, cancelAnimationFrame() {},
      setTimeout: (fn, ms = 0) => { timers.set(++seq, { fn, ms, at: clock.now + ms }); return seq; }, clearTimeout: id => timers.delete(id),
      ...(observer ? { IntersectionObserver: NearObserver } : {}),
      ...(layouts ? { ResizeObserver: LayoutObserver } : {}),
    },
    apiClient: {
      getCurrentUserId: () => session.user,
      getUrl: (path, params) => `http://jellyfin.test${path}${params ? `?${new URLSearchParams(params)}` : ''}`,
      ajax: options => {
        const url = new URL(options.url), reply = deferred();
        const request = { method: options.type, path: url.pathname.replace('/JellyfinEnhanced/', ''), ids: (url.searchParams.get('ids')?.split(',') ?? JSON.parse(options.data ?? '[]')).map(labelOf), params: url.searchParams, at: clock.now, ...reply };
        requests.push(request);
        answers?.(request);
        return reply.promise;
      },
    },
    JE: { pluginConfig: { TagCacheServerMode: true, ...config }, currentSettings: settings, session, live,
      takePrefetched: name => (name === 'TagStripRevision' ? strip ?? undefined : undefined), core: {}, helpers: {}, loader } });
  t.after(() => h.close());
  if (old) withoutIs(t, h);
  h.window.performance.now = () => clock.now;
  if (kept !== null) h.window.localStorage.setItem(KEPT, kept);
  const setItem = h.window.Storage.prototype.setItem;
  h.window.Storage.prototype.setItem = function (key, value) { if (key === KEPT) keptWrites++; setItem.call(this, key, value); };
  // (A phone's browser lays the page out to answer this.)
  for (const [name, value] of [['innerWidth', 1024], ['innerHeight', 768]]) Object.defineProperty(h.window, name, { get: () => { sizeReads++; return value; } });
  const scroll = { y: 0 };
  const boxOf = el => {
    const rect = el.getAttribute?.('data-rect');
    const [left, top, width, height] = rect && el.isConnected && !el.closest('.je-hidden, .hide') ? rect.split(',').map(Number) : [0, 0, 0, 0];
    return { left, top: top - scroll.y, width, height, right: left + width, bottom: top - scroll.y + height };
  };
  h.window.Element.prototype.getBoundingClientRect = function () { if (this.classList.contains('cardImageContainer')) boxReads++; return boxOf(this); };
  h.load('core/dom-observer.js');
  Object.assign(h.JE.helpers, { onBodyMutation: h.JE.core.dom.onBodyMutation, createObserver: h.JE.core.dom.createObserver, onNavigate: fn => navigations.push(fn) });
  h.load('tags/tag-pipeline.js');
  const pipeline = h.JE.tagPipeline;
  const chip = (host, id, text) => { drawn.push(labelOf(id)); const el = h.document.createElement('span'); el.className = 'probe-tag'; el.textContent = text; host.querySelector('.probe-tag')?.remove(); host.append(el); };
  pipeline.registerRenderer('probe', { isEnabled: () => settings.qualityTagsEnabled !== false,
    render: (host, item) => chip(host, item.Id, item.Name ?? 'fallback'),
    renderFromServerCache: (host, entry, id) => chip(host, id, entry.Name),
    onServerCacheRefresh: ids => refreshed.push(ids && [...ids].map(labelOf)) });
  // (No layout controller here: what it does when a card is cleared.)
  h.JE.core.tagLayout = { clearCard: owner => owner.querySelector('.probe-tag')?.remove(), clearAll() { for (const el of h.document.querySelectorAll('.probe-tag')) el.remove(); }, prepareCard() {}, resumePresentation() {} };
  pipeline.initialize();

  const page = Object.assign(h, {
    pipeline, idle, frames, timers, requests, drawn, refreshed, clock, session, library, server, scroll,
    /** What the browser keeps for the next page load, as text (null: nothing), and its entries. */
    kept: () => h.window.localStorage.getItem(KEPT),
    keptEntries: () => JSON.parse(page.kept() ?? 'null')?.entries.map(([id]) => labelOf(id)) ?? null,
    /** The tags on a card now, or null. */
    tagsOf: label => h.document.querySelector(`[data-id="${idOf(label)}"] .probe-tag`)?.textContent ?? null,
    tagged: () => [...h.document.querySelectorAll('.card')].filter(el => el.querySelector('.probe-tag')).map(el => labelOf(el.dataset.id)),
    /** Add cards to the page as Jellyfin does, and let what runs before the next paint run. */
    async add(cards, target = h.document.body) { target.insertAdjacentHTML('beforeend', cards); await settle(); },
    /** Tell the observer's callback what is near the screen now (within one screen of it), as the browser does each frame. */
    async look() {
      const it = NearObserver.last;
      if (!it) return;
      const changes = [];
      for (const [target, was] of it.targets) {
        const box = boxOf(target), isIntersecting = box.width > 0 && box.top < 2 * 768 && box.bottom > -768 && box.left < 2 * 1024 && box.right > -1024;
        if (isIntersecting !== was || it.fresh.has(target)) changes.push({ target, isIntersecting, boundingClientRect: box, rootBounds: { left: -1024, top: -768, width: 3 * 1024, height: 3 * 768 } });
        it.targets.set(target, isIntersecting);
      }
      it.fresh.clear();
      if (changes.length) it.callback(changes, it);
      await settle();
    },
    async scrollTo(y) { scroll.y = y; await page.look(); },
    /** The browser lays the page out for the next frame. */
    async layout() { for (const it of [...laidOut]) it.callback([], it); await settle(); },
    async runIdle() { for (let i = 0; i < 200 && idle.length; i++) { idle.shift()({ timeRemaining: () => 50, didTimeout: false }); await settle(); } },
    async runFrames() { for (let i = 0; i < 200 && frames.length; i++) { frames.shift()(clock.now); await settle(); } },
    /** Run the timers set for at most `ms`. */
    async runTimers(ms) { for (const [id, timer] of [...timers]) if (timer.ms <= ms) { timers.delete(id); timer.fn(); } await settle(); },
    /** `ms` go by: each timer runs when it is over, and what it leaves for idle time right after it. */
    async pass(ms) {
      const until = clock.now + ms;
      for (let ran = 0; ; ran++) {
        if (ran > 1000) throw new Error('A timer is set again and again without any time going by');
        const [id, timer] = [...timers].filter(([, { at }]) => at <= until).sort(([, one], [, other]) => one.at - other.at)[0] ?? [];
        if (!timer) break;
        clock.now = Math.max(clock.now, timer.at);
        timers.delete(id); timer.fn();
        await settle(); await page.runIdle();
      }
      clock.now = until;
    },
    /** Everything that is due without the clock moving. */
    async rest() { await page.look(); await page.paint(); await page.runIdle(); await page.look(); },
    /** The next frame, and what was left for right after it (afterNextPaint: a timer of 0 ms set in the frame). */
    async paint() { for (let i = 0; i < 20 && (frames.length || [...timers.values()].some(timer => timer.ms === 0)); i++) { await page.runFrames(); await page.runTimers(0); } },
    /** Let what changed be kept for the next page load. */
    async keep() { await page.runTimers(2000); await page.runIdle(); },
    /** Requests not answered yet for tag entries, and for tag-data. */
    asks: () => requests.filter(r => r.path.startsWith('tag-cache/') && !r.answered),
    fallbacks: () => requests.filter(r => r.path.startsWith('tag-data/') && !r.answered),
    /** The server's answer to a request for tag entries. */
    entriesFor(request) {
      const items = {};
      for (const label of request.ids) if (library[label]) items[idOf(label)] = { Type: 'Movie', LastUpdated: 1, ...library[label] };
      const { confirm = [], ...rest } = server;
      return { items, stripRevision: 'none', confirm: confirm.filter(label => items[idOf(label)]).map(idOf), ...rest };
    },
    async answer(request = page.asks()[0]) { request.answered = true; request.resolve(page.entriesFor(request)); await settle(); },
    async answerAll() { while (page.asks().length) await page.answer(); },
    async fail(status = 500, request = page.asks()[0]) { request.answered = true; request.reject({ status }); await settle(); },
    async navigate(hash) { h.window.location.hash = hash; for (const fn of navigations) fn(); await settle(); },
    /** Sign out and in: the reset before the credentials change, then the new user's settings. */
    async switchUser(next) {
      epoch++;
      for (const fn of userChange.values()) fn({ userId: next });
      session.user = next;
      h.document.dispatchEvent(new h.window.CustomEvent('je:user-data-loaded'));
      await settle();
    },
  });
  Object.defineProperties(page, {
    /** How many card images were measured (each read makes the browser lay the page out when it changed). */
    boxReads: { get: () => boxReads },
    /** How often the window was asked for its size (a phone's browser lays the page out for that, too). */
    sizeReads: { get: () => sizeReads },
    /** How often the browser's record was written. */
    keptWrites: { get: () => keptWrites },
    near: { get: () => NearObserver.last },
  });
  await settle();
  return page;
}
/** A library in which each of these labels has an entry named after it. */
export const libraryOf = (...labels) => Object.fromEntries(labels.flat().map(label => [label, { Name: `${label} tags` }]));
/** The labels of every card in some markup. */
export const labelsIn = html => [...html.matchAll(/data-id="([0-9a-f]{32})"/g)].map(([, id]) => labelOf(id));
