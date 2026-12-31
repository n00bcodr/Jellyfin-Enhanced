import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../../helpers/harness.mjs';

// What a card needs beyond its own item with the server tag cache off: a series' or season's first episode and a
// season's or episode's series. The real pipeline and renderers run; the test answers the requests.

const id = n => String(n).padStart(32, '0');
const card = ([itemId, type]) => `<div class="card" data-id="${itemId}" data-type="${type}"><div class="cardScalable"><div class="cardImageContainer"></div></div></div>`;
const RENDERERS = { quality: ['Quality', 'qualitytags'], genre: ['Genre', 'genretags'], rating: ['Rating', 'ratingtags'], language: ['Language', 'languagetags'] };
const video = [{ Type: 'Video', Height: 2160, Codec: 'hevc' }];

/**
 * A page of cards with some tag types on.
 * @param options.cards - [item id, type] of each card.
 * @param options.on - Names of RENDERERS.
 * @param options.tagData - Ids asked for → their items (or a promise); throws for a failed request.
 * @param options.native - One id → its /Items answer; the default fails.
 * @param options.store - localStorage content, kept between pages.
 * @param options.now - The time the page opens at.
 */
async function page(t, { cards, on, tagData, now, native = () => { throw new Error('unreachable'); }, store = new Map(), plugin = {}, settings = {} }) {
  const idle = [], timers = new Map(), saves = [], posts = [], items = [], urls = [];
  let seq = 0;
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k),
    key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
  const h = createHarness({ html: `<div id="page">${cards.map(card).join('')}</div>`,
    JE: { currentSettings: { ...Object.fromEntries(on.map(name => [`${name}TagsEnabled`, true])), qualityTagsPreferredAudioLanguage: 'none', ...settings },
      pluginConfig: { TagCacheServerMode: false, ...plugin }, t: k => k, cdn: { flagSvg: c => `/flags/${c}.svg` },
      takePrefetched: k => (k === 'TagStripRevision' ? 'none' : undefined),
      _cacheManager: { register: f => saves.push(f), markDirty() {} },
      helpers: { onBodyMutation() {}, onNavigate() {}, addCSS() {}, getItemCached: async itemId => { items.push(itemId); return native(itemId); } } },
    apiClient: {
      getUrl: (path, params) => `${path}${params ? `?${new URLSearchParams(params)}` : ''}`,
      ajax: async options => {
        if (options.type === 'GET') { items.push(options.url); return { Items: [native(options.url)] }; }
        const ids = JSON.parse(options.data);
        posts.push(ids); urls.push(options.url);
        return { StripRevision: 'none', Items: await tagData(ids) };
      } },
    globals: { requestIdleCallback: f => idle.push(f), setTimeout: (f, ms) => { timers.set(++seq, { f, ms }); return seq; }, clearTimeout: n => timers.delete(n) } });
  Object.defineProperty(h.window, 'localStorage', { value: storage, configurable: true });
  if (now !== undefined) h.window.Date.now = () => now;
  t.after(() => h.close());
  for (const file of ['core/ui-kit.js', 'core/media-language.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'tags/tag-layout-styles.js', 'tags/rating-sources.js', 'tags/tag-pipeline.js']) h.load(file);
  if (plugin.ShowUserReviews) h.load('tags/userreviewtags.js');
  for (const name of on) { h.load(`tags/${RENDERERS[name][1]}.js`); h.JE[`initialize${RENDERERS[name][0]}Tags`](); }
  h.JE.tagPipeline.initialize();
  const flush = async () => { for (let n = 0; n < 12; n++) {
    await new Promise(r => setImmediate(r));
    while (idle.length) idle.shift()({ timeRemaining: () => 50, didTimeout: false });
    for (const [key, timer] of [...timers]) if (timer.ms === 50) { timers.delete(key); timer.f(); }
  } };
  await flush();
  return { h, posts, items, urls, flush,
    save: () => { for (const save of saves) save(); },
    /** Draw every card again, as a later visit in the same session does. */
    revisit: async () => { h.JE.tagPipeline.clearProcessed(); h.document.getElementById('page').innerHTML = cards.map(card).join(''); h.JE.tagPipeline.scheduleScan(); await flush(); },
    chips: (itemId, selector) => [...h.document.querySelectorAll(`.card[data-id="${itemId}"] ${selector}`)].map(chip => chip.dataset.quality || chip.title || chip.textContent) };
}
const answer = library => ids => ids.filter(key => library[key]).map(key => ({ Id: key, ...library[key] }));

test('tags that need no parent series ask for none', async t => {
  const library = {};
  for (let n = 1; n <= 10; n++) library[id(n)] = { Type: n % 2 ? 'Season' : 'Episode', SeriesId: id(100 + n), MediaStreams: video, FirstEpisode: null };
  const p = await page(t, { cards: Object.entries(library).map(([key, item]) => [key, item.Type]), on: ['quality'], tagData: answer(library) });
  assert.deepEqual(p.items, []);
  assert.equal(p.posts.length, 1);
  assert.deepEqual(p.chips(id(2), '.quality-overlay-label').slice(0, 1), ['4K']);
});

test('the series several cards need are asked for in one request, and hold back only those cards', async t => {
  const series = deferred(), library = { [id(1)]: { Type: 'Movie', CommunityRating: 7 }, [id(2)]: { Type: 'Episode', CommunityRating: 6, SeriesId: id(12) } };
  for (let n = 3; n <= 6; n++) library[id(n)] = { Type: n % 2 ? 'Season' : 'Episode', SeriesId: id(10 + n) };
  const p = await page(t, { cards: Object.entries(library).map(([key, item]) => [key, item.Type]), on: ['rating'],
    tagData: ids => (ids.includes(id(1)) ? answer(library)(ids) : series.promise.then(() => ids.map(key => ({ Id: key, Type: 'Series', CommunityRating: 8.4 })))) });
  assert.deepEqual(p.posts.slice(1).map(ids => [...ids].sort()), [[id(13), id(14), id(15), id(16)]]);
  assert.equal(p.chips(id(1), '.rating-tag').length, 1, 'a movie does not wait');
  assert.equal(p.chips(id(2), '.rating-tag').length, 1, 'nor does an episode with its own rating');
  assert.equal(p.chips(id(3), '.rating-tag').length, 0);
  series.resolve(); await p.flush();
  for (let n = 3; n <= 6; n++) assert.match(p.chips(id(n), '.rating-tag').join(), /8\.4/);
  assert.deepEqual(p.items, []);
  assert.deepEqual(p.urls.map(url => new URLSearchParams(url.split('?')[1]).get('qualitySummary')), [null, 'false'], 'the server does not read every episode for a summary nobody shows');
});

test('the first episodes of thirty series are asked for in one request; only one it leaves out is looked up on its own', async t => {
  const library = {}, episodes = {};
  for (let n = 1; n <= 30; n++) {
    library[id(n)] = { Type: 'Series', FirstEpisode: { Id: id(1000 + n), NeedsStreamFetch: true } };
    if (n !== 7) episodes[id(1000 + n)] = { Type: 'Episode', MediaStreams: video };
  }
  const p = await page(t, { cards: Object.keys(library).map(key => [key, 'Series']), on: ['quality', 'language'], tagData: answer({ ...library, ...episodes }),
    native: () => ({ Id: id(1007), Type: 'Episode', MediaStreams: [{ Type: 'Video', Height: 1080, Codec: 'hevc' }] }) });
  assert.equal(p.posts[0].length, 30);
  assert.equal(p.posts[1].length, 30);
  assert.deepEqual(p.posts.slice(2), [[id(1007)]], 'the native answer is enriched as before');
  assert.equal(p.items.length, 1); assert.ok(p.items[0].includes(id(7)));
  for (let n = 1; n <= 30; n++) assert.ok(p.chips(id(n), '.quality-overlay-label').includes(n === 7 ? '1080p' : '4K'), `series ${n}`);
});

for (const [name, on, item, found, chip] of [
  ['first episode of a series (quality)', 'quality', { Type: 'Series', FirstEpisode: { Id: id(50), NeedsStreamFetch: true } }, { Type: 'Episode', MediaStreams: video }, '.quality-overlay-label'],
  ['first episode of a series without genres (genre)', 'genre', { Type: 'Series', FirstEpisode: { Id: id(50), NeedsStreamFetch: true } }, { Type: 'Episode', Genres: ['Mystery'] }, '.genre-tag'],
  ['series of a season (genre)', 'genre', { Type: 'Season', SeriesId: id(50), FirstEpisode: null }, { Type: 'Series', Genres: ['Mystery'] }, '.genre-tag'],
  ['series of a season (rating)', 'rating', { Type: 'Season', SeriesId: id(50), FirstEpisode: null }, { Type: 'Series', CommunityRating: 8.4 }, '.rating-tag'],
]) test(`a failed lookup of the ${name} is asked again on the next visit, not kept as "no tags"`, async t => {
  const store = new Map();
  let down = true;
  const options = { cards: [[id(1), item.Type]], on: [on], store,
    tagData: ids => { if (ids[0] === id(1)) return [{ Id: id(1), ...item }]; if (down) throw new Error('offline'); return [{ Id: id(50), ...found }]; } };
  const p = await page(t, options);
  assert.equal(p.chips(id(1), chip).length, 0);
  p.save();
  down = false;
  await p.revisit();
  assert.ok(p.chips(id(1), chip).length > 0, 'in the same session');
  const reload = await page(t, { ...options });
  assert.ok(reload.chips(id(1), chip).length > 0, 'after a reload');
});

test('a series that has no first episode keeps its known empty answer', async t => {
  const store = new Map(), options = { cards: [[id(1), 'Series']], on: ['quality'], store, tagData: answer({ [id(1)]: { Type: 'Series', FirstEpisode: null } }) };
  const p = await page(t, options);
  p.save();
  assert.equal(p.posts.length, 1);
  assert.equal((await page(t, options)).posts.length, 0);
});

test('the languages of a show are asked again after a day, and at the next page while it has no episode to play', async t => {
  const HOUR = 3600000, store = new Map();
  let show = { Type: 'Series', FirstEpisode: null, AudioLanguages: [], PartialAudioLanguages: [], SubtitleLanguages: [], SdhSubtitleLanguages: [] };
  const visit = async now => {
    const p = await page(t, { cards: [[id(1), 'Series']], on: ['language'], store, now, tagData: ids => answer({ [id(1)]: show, [id(50)]: { Type: 'Episode' } })(ids) });
    p.save();
    return [p.posts.some(ids => ids.includes(id(1))), p.chips(id(1), '.language-flag').length];
  };
  assert.deepEqual(await visit(HOUR), [true, 0]);
  show = { ...show, FirstEpisode: { Id: id(50), NeedsStreamFetch: true }, AudioLanguages: ['ja'] };
  assert.deepEqual(await visit(2 * HOUR), [true, 1], 'its first episode is there');
  show = { ...show, AudioLanguages: ['ja', 'en'], PartialAudioLanguages: ['en'] };
  assert.deepEqual(await visit(20 * HOUR), [false, 1], 'kept for a day');
  assert.deepEqual(await visit(27 * HOUR), [true, 2], 'the dub that began since');

  const open = await page(t, { cards: [[id(1), 'Series']], on: ['language'], now: 0, tagData: ids => answer({ [id(1)]: show, [id(50)]: { Type: 'Episode' } })(ids) });
  const asked = async now => { open.posts.length = 0; open.h.window.Date.now = () => now; await open.revisit(); return open.posts.some(ids => ids.includes(id(1))); };
  assert.deepEqual([await asked(20 * HOUR), await asked(25 * HOUR)], [false, true], 'also in a tab that stays open');
});

const REVIEWS = { ShowUserReviews: true, ShowUserRatingOnPosters: true };
const EPISODE = { Type: 'Episode', SeriesId: id(50), ProviderIds: { Tmdb: '603' }, IndexNumber: 4, ParentIndexNumber: 2, CommunityRating: 7 };
const reviewKeyOf = p => p.h.document.querySelector('[data-je-review-key]')?.dataset.jeReviewKey ?? null;

test('an episode of a spoiler-guarded series keeps its review chip: that series comes with its TMDB id only', async t => {
  const options = { cards: [[id(1), 'Episode']], on: ['rating'], plugin: REVIEWS,
    tagData: answer({ [id(1)]: EPISODE, [id(50)]: { Type: 'Series', ProviderIds: null, TmdbId: '1399' } }) };
  const p = await page(t, options);
  assert.equal(reviewKeyOf(p), 'tv:1399:s2:e4');
  await p.revisit();
  assert.equal(reviewKeyOf(p), 'tv:1399:s2:e4', 'from the cache');
});

test('a rated episode kept while review chips were off gets its chip once they are on, asked for once', async t => {
  const store = new Map(), options = { cards: [[id(1), 'Episode']], on: ['rating'], store,
    tagData: answer({ [id(1)]: EPISODE, [id(50)]: { Type: 'Series', ProviderIds: { Tmdb: '1399' } } }) };
  const off = await page(t, options);
  assert.equal(off.chips(id(1), '.rating-tag').length, 1);
  off.save();
  const on = await page(t, { ...options, plugin: REVIEWS });
  assert.equal(reviewKeyOf(on), 'tv:1399:s2:e4');
  on.save();
  const again = await page(t, { ...options, plugin: REVIEWS });
  assert.equal(reviewKeyOf(again), 'tv:1399:s2:e4');
  assert.deepEqual(again.posts, []);
});

for (const [type, own, key] of [
  ['Episode', { ProviderIds: { Tmdb: '603' }, IndexNumber: 4, ParentIndexNumber: 2, CommunityRating: 7 }, 'tv:1399:s2:e4'],
  ['Season', { ProviderIds: { Tmdb: '603' }, IndexNumber: 2, CommunityRating: 7 }, 'tv:1399:s2'],
]) test(`a rated ${type.toLowerCase()} is looked up for reviews as itself, first drawn and from the browser's cache`, async t => {
  const reviewKey = p => p.h.document.querySelector('[data-je-review-key]')?.dataset.jeReviewKey ?? null;
  for (const seriesTmdb of [null, '1399']) for (const guarded of [false, true]) {
    const expected = seriesTmdb ? key : null;
    const options = { cards: [[id(1), type]], on: ['rating'], plugin: REVIEWS, store: new Map(),
      tagData: answer({ [id(1)]: { Type: type, SeriesId: id(50), ...own }, [id(50)]: { Type: 'Series', ProviderIds: seriesTmdb ? { Tmdb: seriesTmdb } : {} } }) };
    const first = await page(t, options);
    assert.equal(reviewKey(first), expected, `first drawn, series ${seriesTmdb}`);
    if (guarded) {
      first.h.JE.pluginConfig.SpoilerBlurEnabled = true;
      first.h.JE.spoilerBlur = { isLoaded: () => true, isLoadOk: () => true, isEnabledFor: () => true };
    }
    await first.revisit();
    assert.equal(first.chips(id(1), '.rating-tag').length, guarded ? 0 : 1);
    assert.equal(first.posts.filter(ids => ids.includes(id(1))).length, 1, 'drawn from the cache');
    assert.equal(reviewKey(first), expected, `from the cache, series ${seriesTmdb}, guarded ${guarded}`);
  }
});

test('genres already in the browser\'s cache stay off the search page when tags are off there', async t => {
  const store = new Map(), options = { cards: [[id(1), 'Movie']], on: ['genre'], store, tagData: answer({ [id(1)]: { Type: 'Movie', Genres: ['Mystery'] } }) };
  const first = await page(t, options);
  assert.equal(first.chips(id(1), '.genre-tag').length, 1);
  first.save();
  const again = await page(t, { ...options, plugin: { DisableTagsOnSearchPage: true } });
  assert.equal(again.posts.length, 0); assert.equal(again.chips(id(1), '.genre-tag').length, 1, 'elsewhere the cache draws');
  again.h.document.getElementById('page').id = 'searchPage';
  again.h.document.getElementById('searchPage').innerHTML = card([id(1), 'Movie']);
  again.h.JE.tagPipeline.clearProcessed(); again.h.JE.tagPipeline.scheduleScan(); await again.flush();
  assert.equal(again.chips(id(1), '.genre-tag').length, 0);
});
