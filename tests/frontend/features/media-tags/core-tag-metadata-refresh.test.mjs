// Upstream ee1c92dc (#1029): cards already on the page redraw when the server's tag entry of their item changed or is gone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { createHarness, deferred, englishT } from '../../helpers/harness.mjs';

const movie = 'a'.repeat(32);
const other = 'b'.repeat(32);
const card = id => `<div class="card" data-id="${id}" data-type="Movie"><div class="cardScalable"><div class="cardImageContainer"></div><div class="cardOverlayContainer"></div></div></div>`;
const audio = (...languages) => ({ Type: 'Movie', AudioLanguages: languages });

/** Production pipeline, renderer and layout; only the server's answers are a fixture: `entries` (its index) and `lookups` (tag-data). */
async function setup(t) {
  const idle = [], timers = new Map(), asked = [], looked = [];
  const server = { entries: { [movie]: audio('en', 'fr'), [other]: audio('ja') }, lookups: [], lookup: null };
  let now = 0, timerId = 0, look;
  class NearObserver {
    constructor(callback) { this.targets = new Set(); look = isIntersecting => callback([...this.targets].map(target => ({ target, isIntersecting, boundingClientRect: target.getBoundingClientRect() }))); }
    observe(el) { this.targets.add(el); }
    unobserve(el) { this.targets.delete(el); }
  }
  const h = createHarness({ html: card(movie) + card(movie) + card(other),
    globals: { IntersectionObserver: NearObserver, requestIdleCallback: fn => idle.push(fn),
      setTimeout: (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; },
      clearTimeout: id => timers.delete(id) },
    apiClient: { ajax: async options => {
      if (options.url.includes('/tag-data/')) { looked.push(JSON.parse(options.data)); return server.lookup ? server.lookup.promise : { Items: server.lookups }; }
      const ids = new URL(options.url).searchParams.get('ids').split(',');
      asked.push(ids);
      return { items: Object.fromEntries(ids.filter(id => server.entries[id]).map(id => [id, { ...server.entries[id] }])), stripRevision: null, confirm: [] };
    } },
    JE: { pluginConfig: { TagCacheServerMode: true }, currentSettings: { languageTagsEnabled: true },
      helpers: { onBodyMutation() {}, onNavigate() {}, addCSS() {} },
      t: englishT, cdn: { flagSvg: code => `/flags/${code}.svg` },
      session: { getUserId: () => 'user-a', getServerId: () => 'server-a', getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
      _cacheManager: { register() {}, markDirty() {} } } });
  t.after(() => h.close());
  h.window.performance.now = () => now;
  h.window.ApiClient.getUrl = (path, params) => `http://jellyfin.test${path}?${new URLSearchParams(params)}`;
  for (const file of ['core/ui-kit.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'core/media-language.js', 'tags/tag-pipeline.js', 'tags/languagetags.js']) h.load(file);
  h.JE.initializeLanguageTags();
  h.JE.tagPipeline.initialize();
  const flush = async () => {
    for (let turn = 0; turn < 5; turn++) {
      await settle();
      while (idle.length) idle.shift()({ timeRemaining: () => 50 });
    }
  };
  await settle();
  look(true);
  await flush();
  const cards = [...h.document.querySelectorAll('.card')];
  return Object.assign(h, { asked, looked, server, flush, cards,
    flags: () => cards.map(el => [...el.querySelectorAll('.language-flag')].map(flag => flag.dataset.lang)),
    /** The item's tag-data lookup, which waits 50 ms for others. */
    async lookUp() {
      for (const [id, timer] of [...timers]) if (timer.ms === 50) { timers.delete(id); timer.fn(); }
      await flush();
    },
    /** The cards leave the screen and come back once the entries held are old enough to be asked for again. */
    async visit() {
      now += 21_000;
      look(false);
      look(true);
      await flush();
    } });
}

test('a changed entry removes obsolete language flags from every card of the item, and only from those', async t => {
  const h = await setup(t);
  assert.deepEqual(h.flags(), [['gb', 'fr'], ['gb', 'fr'], ['jp']]);
  const unaffected = h.cards[2].querySelector('.language-flag');
  h.server.entries[movie] = audio('en');
  await h.visit();
  assert.deepEqual(h.asked, [[movie, other], [movie, other]]);
  assert.deepEqual([...h.JE.tagPipeline.peekServerEntry(movie).AudioLanguages], ['en']);
  assert.deepEqual(h.flags(), [['gb'], ['gb'], ['jp']], 'existing cards redraw after the audio track is removed');
  assert.equal(h.cards[2].querySelector('.language-flag'), unaffected, 'unrelated cards retain their presentation');
});

test('an unchanged answer leaves every flag in place, also when only the time the server stored the entry moved', async t => {
  const h = await setup(t);
  const flags = [...h.document.querySelectorAll('.language-flag')];
  h.server.entries[movie] = { ...audio('en', 'fr'), LastUpdated: 99 };
  await h.visit();
  assert.equal(h.asked.length, 2);
  assert.deepEqual([...h.document.querySelectorAll('.language-flag')], flags);
});

test('an item the server has no entry for any more loses its flags when its own lookup finds nothing', async t => {
  const h = await setup(t);
  delete h.server.entries[movie];
  await h.visit();
  assert.equal(h.JE.tagPipeline.peekServerEntry(movie), null);
  assert.deepEqual(h.flags(), [[], [], ['jp']], 'gone at once: the viewer may not be allowed to see it any more');
  await h.lookUp();
  assert.deepEqual(h.looked, [[movie]], 'one lookup, for that item');
  assert.deepEqual(h.flags(), [[], [], ['jp']]);
  h.server.entries[movie] = audio('en');
  await h.visit();
  assert.deepEqual(h.flags(), [['gb'], ['gb'], ['jp']], 'and has them again once the server does');
});

test('an item that only left the index keeps the tags its own lookup finds', async t => {
  // Moved into a library excluded from the index, it stays visible: tag-data still answers for it.
  const h = await setup(t);
  delete h.server.entries[movie];
  h.server.lookups = [{ Id: movie, Type: 'Movie', MediaStreams: [{ Type: 'Audio', Language: 'en' }] }];
  await h.visit();
  await h.lookUp();
  assert.deepEqual(h.flags(), [['gb'], ['gb'], ['jp']]);
});

test('a lookup overtaken by an entry draws nothing', async t => {
  const h = await setup(t);
  delete h.server.entries[movie];
  await h.visit();
  const overtaken = h.server.lookup = deferred();
  await h.lookUp();
  assert.equal(h.looked.length, 1);
  h.server.entries[movie] = audio('en');
  await h.visit();
  overtaken.resolve({ Items: [{ Id: movie, Type: 'Movie', MediaStreams: [{ Type: 'Audio', Language: 'fr' }] }] });
  await h.flush();
  assert.deepEqual(h.flags(), [['gb'], ['gb'], ['jp']]);
});
