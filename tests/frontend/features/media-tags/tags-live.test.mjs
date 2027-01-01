import test from 'node:test';
import assert from 'node:assert/strict';
import { card, idOf, labelOf, tagPage } from '../../helpers/tag-page.mjs';
import { deferred } from '../../helpers/harness.mjs';
import { liveFixture } from '../../helpers/live.mjs';

// A setting of the poster tags changes while a page full of them is open: saved by the administrator, or by the user on
// another device (pipeline/live-tags.ts, docs/rewrite/live.md). The real renderers, pipeline and layout run; the cards
// further down lie outside the screen.

const FILES = { Quality: 'qualitytags', Genre: 'genretags', Language: 'languagetags', Rating: 'ratingtags', AgeRating: 'ageratingtags', Awards: 'awardstags', Status: 'statustags', Logo: 'logotags', Custom: 'customtags' };
const NOW = Date.UTC(2026, 9, 30), DAY = 24 * 60 * 60 * 1000;
const ITEM = {
  Type: 'Movie', CommunityRating: 8.4, CriticRating: 91, OfficialRating: 'PG-13', Genres: ['Drama', 'Action'], AudioLanguages: ['eng', 'fra'], SubtitleLanguages: ['ger'],
  DateCreated: NOW - DAY, PremiereDate: NOW - 900 * DAY, CustomTags: ['r1'], Awards: { OscarWinner: true, EmmyWinner: true }, TmdbId: '7', Ratings: { imdb: 8.1 },
  Logos: [{ Kind: 'studio', Name: 'Studio' }], Leaving: {},
  StreamData: { Sources: [], Streams: [{ Type: 'Video', Height: 2160, Codec: 'hevc' }, { Type: 'Audio', Codec: 'eac3', Channels: 6, Language: 'eng' }] },
};
const RULE = label => ({ Id: 'r1', Label: label, Icon: '' });

/** Cards "a" and "b" on screen, "c" just below it and "d" far down, with every tag type in `types`. */
async function open(t, types, { settings = {}, config = {}, library = ITEM, page: where = 'moviesPage', loader } = {}) {
  const { live, change } = liveFixture(), keys = types.map(type => `${type[0].toLowerCase()}${type.slice(1)}TagsEnabled`);
  const page = await tagPage(t, '', { library: Object.fromEntries(['a', 'b', 'c', 'd'].map(label => [label, structuredClone(library)])), live, loader,
    server: { reviewRevision: 'r1', reviewRatings: { 'movie:7': { average: 4.5 } } },
    settings: { qualityTagsEnabled: false, tagLayoutSettingsVersion: 1, qualityTagsPreferredAudioLanguage: 'none', ...Object.fromEntries(keys.map(key => [key, true])), ...settings },
    config: { CustomTagRules: [RULE('Rule')], ...config } });
  Object.assign(page.JE, { t: key => key, _cacheManager: { register() {}, markDirty() {} }, cdn: { url: (bucket, file) => `/cdn/${file}`, flagSvg: code => `/flags/${code}.svg`, flagPng: code => `/flags/${code}.png` } });
  Object.assign(page.JE.helpers, { addCSS() {} });
  page.window.Date.now = () => NOW;
  page.window.fetch = async () => ({ ok: true, text: async () => '' });
  // A tag host covers its card's image.
  const read = page.window.Element.prototype.getBoundingClientRect;
  page.window.Element.prototype.getBoundingClientRect = function () { return read.call(this.classList.contains('je-tag-host') ? this.closest('.card').querySelector('.cardImageContainer') : this); };
  for (const file of ['core/ui-kit', 'core/media-language', 'core/tag-renderer-base', 'core/tag-layout', 'tags/tag-layout-styles', 'core/tag-look', 'tags/rating-sources', 'tags/status-vocabulary', 'tags/userreviewtags', 'tags/tag-styles']) page.load(`${file}.js`);
  for (const type of Object.keys(FILES)) page.load(`tags/${FILES[type]}.js`);
  for (const type of types) page.JE[`initialize${type}Tags`]();
  const settle = async () => { for (let i = 0; i < 4; i++) { await page.answerAll(); await page.rest(); } };
  await page.add(`<div class="page" id="${where}">${card('a')}${card('b', [200, 0, 180, 200])}${card('c', [0, 1000, 180, 200])}${card('d', [0, 5000, 180, 200])}</div>`);
  await settle();
  // The one far down was near once: it has tags too.
  await page.scrollTo(4800); await settle(); await page.scrollTo(0); await settle();
  /** What a card shows of a group, or of all: each chip's text or name. */
  const chips = (label, group = null) => [...page.document.querySelectorAll(`[data-id="${idOf(label)}"] .je-tag-slot [data-je-group${group ? `="${group}"` : ''}] > *`)]
    .map(el => el.dataset.quality || el.textContent || el.title || el.alt || el.src);
  const all = group => ['a', 'b', 'c', 'd'].map(label => chips(label, group).join(' '));
  return Object.assign(page, { settle, chips, all, node: (label, group) => page.document.querySelector(`[data-id="${idOf(label)}"] .je-tag-slot [data-je-group="${group}"]`),
    /** The new values are in place and told; what runs before the next paint has run. */
    async set(values, more = {}) {
      page.frames.length = page.idle.length = 0;
      const names = { config: [], settings: [] };
      for (const [name, value] of Object.entries(values)) {
        const kind = /^[A-Z]/.test(name) ? 'config' : 'settings';
        page.JE[kind === 'config' ? 'pluginConfig' : 'currentSettings'][name] = value;
        names[kind].push(name);
      }
      change({ ...names, ...more });
      await new Promise(resolve => setImmediate(resolve));
    } });
}
const same = value => [value, value, value, value];

for (const [type, group, setting] of [['Quality', 'quality', 'qualityTagsEnabled'], ['Genre', 'genre', 'genreTagsEnabled'], ['Language', 'language', 'languageTagsEnabled'], ['Rating', 'rating', 'ratingTagsEnabled'],
  ['AgeRating', 'ageRating', 'ageRatingTagsEnabled'], ['Awards', 'awards', 'awardsTagsEnabled'], ['Status', 'status', 'statusTagsEnabled'], ['Logo', 'logos', 'logoTagsEnabled'], ['Custom', 'custom', 'customTagsEnabled']]) {
  test(`${group}: switched off, on and off again elsewhere, on every card, and the other tags stay`, async t => {
    const other = type === 'Genre' ? 'Quality' : 'Genre', kept = other.toLowerCase();
    const page = await open(t, [type, other]), before = page.all(group), beside = ['a', 'b', 'c', 'd'].map(label => page.node(label, kept));
    assert.notEqual(before[0], '', 'it is there');
    for (const on of [false, true, false]) {
      await page.set({ [setting]: on, [setting[0].toUpperCase() + setting.slice(1)]: on });
      assert.deepEqual([page.chips('a', group).join(' '), page.chips('b', group).join(' ')], on ? before.slice(0, 2) : ['', ''], `before the next paint: ${on}`);
      await page.settle();
      if (on) { await page.scrollTo(4800); await page.settle(); await page.scrollTo(0); await page.settle(); }
      assert.deepEqual(page.all(group), on ? before : same(''), `everywhere: ${on}`);
      assert.deepEqual(['a', 'b'].map((label, i) => page.node(label, kept) === beside[i]), [true, true], 'the very elements that were there');
    }
  });
}

test('a tag type nobody had on when the page was opened is switched on', async t => {
  const page = await open(t, []);
  assert.deepEqual(page.all(), same(''));
  await page.set({ ratingTagsEnabled: true });
  await page.settle();
  assert.match(page.chips('a').join(), /8\.4/);
});

const CHANGES = [
  ['quality: a category and what it says', 'Quality', 'quality', { showResolutionTag: false }, { showResolutionTag: true }],
  ['language: codes instead of flags', 'Language', 'language', { languageTagsStyle: 'codes' }, { languageTagsStyle: 'flags' }],
  ['rating: one source only', 'Rating', 'rating', { ratingTagsShowCritic: false }, { ratingTagsShowCritic: true }],
  ['status: no "just added"', 'Status', 'status', { StatusTagsJustAdded: false, statusTagsJustAdded: false }, { StatusTagsJustAdded: true, statusTagsJustAdded: true }],
  ['awards: no Oscars', 'Awards', 'awards', { AwardsTagsOscar: false }, { AwardsTagsOscar: true }],
  ['awards: none for anybody', 'Awards', 'awards', { AwardsTagsEnabled: false }, { AwardsTagsEnabled: true }],
  ['custom: another label', 'Custom', 'custom', { CustomTagRules: [RULE('Changed')] }, { CustomTagRules: [RULE('Rule')] }],
  ['where to show: not on movies', 'Genre', 'genre', { tagGroupScopes: { genre: { movies: false } } }, { tagGroupScopes: null }],
  ['hidden tags', 'Genre', 'genre', { TagHiddenValues: { Genre: ['drama'] } }, { TagHiddenValues: {} }],
  ['rating: the scale of the ratings', 'Rating', 'rating', { MdblistRatingsScaleOnPosters: true, MdblistRatingsScale: '100' }, { MdblistRatingsScaleOnPosters: false, MdblistRatingsScale: '10' }, { ratingTagsSources: ['imdb'] }],
  ['rating: the average of the reviews', 'Rating', 'rating', { ShowUserReviews: true, ShowUserRatingOnPosters: true }, { ShowUserRatingOnPosters: false }],
  ['the limit of a group', 'Genre', 'genre', { tagGroupCaps: { genre: 1 } }, { tagGroupCaps: { genre: 6 } }],
];
for (const [what, type, group, to, back, settings] of CHANGES) {
  test(`${what}: on screen before the next paint, further down in idle time, and back`, async t => {
    const other = type === 'Rating' ? 'Quality' : 'Rating', kept = other.toLowerCase();
    const page = await open(t, [type, other], { settings }), before = page.all(group), beside = page.all(kept);
    await page.set(to);
    const changed = page.chips('a', group).join(' ');
    assert.notEqual(changed, before[0]);
    assert.deepEqual(page.all(group), [changed, changed, before[2], before[3]], 'the cards off screen keep what they show until it is their turn');
    await page.settle();
    assert.deepEqual([page.all(group), page.all(kept)], [same(changed), beside]);
    await page.set(back);
    await page.settle();
    assert.deepEqual([page.all(group), page.all(kept)], [before, beside]);
  });
}

test('only the group a setting is about is drawn again, and one without tags of its own costs no card anything', async t => {
  const page = await open(t, ['Quality', 'Genre', 'Rating', 'Status']), groups = ['quality', 'genre', 'rating', 'status'];
  const nodes = () => groups.map(group => page.node('a', group)), before = nodes();
  await page.set({ showResolutionTag: false, ShowResolutionTag: false });
  await page.settle();
  assert.deepEqual(nodes().map((node, i) => node === before[i]), [false, true, true, true]);
  const then = nodes();
  await page.set({ tagsHideOnHover: true, TagsHideOnHover: true });
  assert.equal(page.document.body.classList.contains('je-tags-hide-on-hover'), true);
  await page.set({ languageTagsStyle: 'codes', AwardsTagsOscar: false, CustomTagRules: [] });
  await page.settle();
  assert.deepEqual(nodes().map((node, i) => node === then[i]), [true, true, true, true], 'types that are off');
});

for (const [type, name, label] of [['Quality', 'QualityTagImages', '4K'], ['Awards', 'AwardsTagImages', 'oscar']]) {
  test(`${name}: an image is given and taken away, on every card of an open page`, async t => {
    const page = await open(t, [type], { config: { AwardsTagsEnabled: true } });
    const images = () => ['a', 'b', 'c', 'd'].map(card => page.document.querySelectorAll(`[data-id="${idOf(card)}"] .je-tag-slot .je-quality-image-chip`).length);
    assert.deepEqual(images(), same(0));
    await page.set({ [name]: { [label]: { Slug: 'x', Version: '1', Width: 20, Height: 10 } } }, { answers: true });
    await page.settle();
    assert.deepEqual(images(), same(1));
    await page.set({ [name]: {} }, { answers: true });
    await page.settle();
    assert.deepEqual(images(), same(0));
  });
}

test('settings of several types changed at once draw each card once', async t => {
  const page = await open(t, ['Quality', 'Language', 'Status']), presented = [];
  const commit = page.JE.core.tagLayout.placeTogether;
  page.JE.core.tagLayout.placeTogether = place => { presented.push(1); commit(place); };
  await page.set({ showResolutionTag: false, languageTagsStyle: 'codes', statusTagsJustAdded: false });
  await page.settle();
  assert.equal(presented.length, 4);
});

test('the style sheet of the tags is asked for again when a setting changed it, and stays when it is the same', async t => {
  const page = await open(t, ['Quality'], { config: { TagStyleWebActive: false, TagStylesAllowUserPreset: true } }), asked = [];
  page.JE.core.ui.injectCss = (id, css) => { page.document.getElementById(id)?.remove(); page.document.head.append(Object.assign(page.document.createElement('style'), { id, textContent: css })); };
  let colour = 'rgba(200, 0, 0, 1)';
  page.window.ApiClient.ajax = async ({ url }) => { asked.push(url.split('/').pop()); return { quality: { '*': { background: colour } } }; };
  const sheet = () => page.document.getElementById('je-tag-style-overrides');
  assert.equal(sheet(), null);
  await page.set({ TagStyleWebActive: true });
  const first = sheet();
  assert.match(first.textContent, /200, 0, 0/);
  await page.set({ tagStylePreset: 'glass' });
  assert.equal(sheet(), first);
  colour = 'rgba(0, 0, 200, 1)'; // The administrator's own colours: pages are not told their name.
  await page.set({}, { answers: true });
  assert.match(sheet().textContent, /0, 0, 200/);
  assert.deepEqual(asked.filter(url => url.startsWith('tag-styles')), ['tag-styles', 'tag-styles?preset=glass', 'tag-styles?preset=glass']);
  await page.set({ TagStyleWebActive: false });
  assert.equal(sheet(), null);
});

test('no tags on the search page', async t => {
  const page = await open(t, ['Genre', 'Quality'], { page: 'searchPage' }), before = page.all();
  assert.notEqual(before[0], '');
  await page.set({ DisableTagsOnSearchPage: true });
  await page.settle();
  assert.deepEqual(page.all(), same(''));
  await page.set({ DisableTagsOnSearchPage: false });
  await page.settle();
  assert.deepEqual(page.all(), before);
});

test('a setting pages are not told by name: the cards near the screen are asked for once, and only one that is different is drawn again', async t => {
  const page = await open(t, ['Genre']), before = ['a', 'b'].map(label => page.node(label, 'genre'));
  page.library.b.Genres = ['Comedy'];
  await page.set({}, { answers: true });
  assert.deepEqual(page.asks().map(({ ids }) => ids.sort()), [['a', 'b', 'c']]);
  assert.deepEqual(['a', 'b'].map((label, i) => page.node(label, 'genre') === before[i]), [true, true], 'nothing goes while the server is asked');
  await page.settle();
  assert.deepEqual(['a', 'b'].map((label, i) => page.node(label, 'genre') === before[i]), [true, false]);
  assert.match(page.chips('b').join(), /Comedy/i);
});

test('each such change is asked for, not only the first since the page was opened', async t => {
  const page = await open(t, ['Genre']);
  for (const genre of ['Comedy', 'Horror', 'Western']) {
    page.library.b.Genres = [genre];
    await page.set({}, { answers: true });
    await page.settle();
    assert.match(page.chips('b').join(), new RegExp(genre, 'i'));
  }
});

test('such a change while the server cannot answer yet: it is asked again after a pause, though nobody touches the page', async t => {
  const page = await open(t, ['Genre']), before = page.chips('b');
  page.library.b.Genres = ['Horror'];
  page.server.ready = false;
  await page.set({}, { answers: true });
  await page.answer(); page.server.ready = true;
  await page.pass(29_000);
  assert.deepEqual([page.asks(), page.chips('b')], [[], before], 'not at once');
  await page.pass(1000);
  assert.deepEqual(page.asks().map(({ ids }) => ids.sort()), [['a', 'b', 'c']]);
  await page.settle();
  assert.match(page.chips('b').join(), /Horror/);
});

// The server works these out from settings that pages are not told: a change says so, and names none of them.
test('the source of "Leaving soon" is taken away and comes back: the badge follows before the next paint', async t => {
  const page = await open(t, ['Status'], { settings: { statusTagsLeaving: true }, config: { LeavingSoonAvailable: true } });
  const [leaving] = page.all('status'), node = page.node('a', 'status');
  await page.set({}, { answers: true });
  assert.equal(page.node('a', 'status'), node, 'another such change draws no badge again');
  await page.set({ LeavingSoonAvailable: false }, { answers: true });
  const without = page.chips('a', 'status').join(' ');
  assert.notEqual(without, leaving);
  await page.settle();
  assert.deepEqual(page.all('status'), same(without));
  await page.set({ LeavingSoonAvailable: true }, { answers: true });
  assert.equal(page.chips('a', 'status').join(' '), leaving);
});

test('a TMDB key is set: the schedules of the series on the page are asked for', async t => {
  const page = await open(t, ['Status'], { config: { StatusTagsEnabled: true }, library: { ...ITEM, Type: 'Series' } });
  // The tags' own box is on the screen (the page's observer only knows the boxes of the cards' images).
  page.window.IntersectionObserver = class { constructor(report) { this.report = report; } observe(target) { queueMicrotask(() => this.report([{ target, isIntersecting: true }], this)); } unobserve() {} disconnect() {} };
  const schedules = () => page.requests.filter(({ path }) => path.includes('status-tags/series')).map(({ ids }) => ids.sort());
  assert.deepEqual(schedules(), []);
  await page.set({ TmdbEnabled: true }, { answers: true });
  await page.settle(); await page.runTimers(1000); await page.settle();
  assert.deepEqual(schedules(), [['a', 'b', 'c', 'd']]);
});

test('a setting that changes before the first posters of the page load are on the screen: nothing is drawn sooner for it, then every card has the new value', async t => {
  const shown = deferred();
  const page = await open(t, ['Quality', 'Genre'], { loader: { ensure: async () => {}, firstView: () => shown.promise } });
  assert.deepEqual(page.all(), same(''));
  await page.set({ qualityTagsEnabled: false, QualityTagsEnabled: false });
  await page.settle();
  assert.deepEqual(page.all(), same(''));
  shown.resolve();
  await page.settle();
  await page.scrollTo(4800); await page.settle();
  assert.deepEqual([page.all('quality'), page.all('genre').every(Boolean)], [same(''), true]);
});

test('what was on its way when the setting changed is not taken for the answer after it', async t => {
  const page = await open(t, ['Genre']);
  await page.add(card('e', [400, 0, 180, 200]));
  const [early] = page.asks(), old = page.entriesFor(early);
  page.library.e = { ...structuredClone(ITEM), Genres: ['Comedy'] };
  old.items[idOf('e')] = { ...structuredClone(ITEM), LastUpdated: 1 };
  await page.set({}, { answers: true });
  early.answered = true; early.resolve(old);
  await page.settle();
  assert.match(page.chips('e').join(), /Comedy/i);
  assert.equal(page.requests.filter(({ ids }) => ids.includes('e')).length, 2);
});

for (const [what, values] of [['which awards count', { AwardsTagsMovieMode: 'all' }], ['which logos there are', { LogoTagsMovieMode: 'all' }]]) {
  test(`${what}: only the server knows, and is asked while the tags stay`, async t => {
    const page = await open(t, ['Awards', 'Logo']), before = page.all();
    await page.set(values);
    assert.deepEqual(page.asks().map(({ ids }) => ids.sort()), [['a', 'b', 'c']]);
    assert.deepEqual(page.all(), before);
  });
}

test('the tag cache of the server goes off and on: every card is drawn from where its tags come from now, and shows the old ones until then', async t => {
  const page = await open(t, ['Genre', 'Quality']), before = page.all();
  await page.set({ TagCacheServerMode: false });
  await page.settle();
  await page.runTimers(50);
  assert.deepEqual([page.all(), page.asks().length], [before, 0], 'nothing goes while the items are read');
  const [request] = page.fallbacks();
  assert.deepEqual([page.fallbacks().length, request.ids.sort()], [1, ['a', 'b', 'c']], 'the ones near the screen');
  request.answered = true;
  // The server has nothing for "c".
  request.resolve({ StripRevision: 'none', Items: ['a', 'b'].map(label => ({ ...structuredClone(ITEM), Id: idOf(label), Genres: ['Comedy'] })) });
  await page.settle();
  assert.deepEqual(page.all('genre').slice(0, 3).map(text => /comedy$/i.test(text) && !/drama/i.test(text)), [true, true, false]);
  assert.deepEqual([page.chips('b', 'quality').join(' '), page.chips('c').length], [page.chips('a', 'quality').join(' '), 0]);
  await page.set({ TagCacheServerMode: true });
  assert.match(page.chips('a', 'genre').join(), /comedy$/i, 'nothing goes while the server is asked');
  await page.settle();
  assert.deepEqual(page.all().slice(0, 3), before.slice(0, 3));
});

test('an administrator clears the tags every browser keeps: an open page reads its items again, and shows the old tags until then', async t => {
  const page = await open(t, ['Genre'], { config: { EnableTagsLocalStorageFallback: true } });
  const answer = async genre => {
    const request = page.fallbacks().at(-1);
    request.answered = true;
    request.resolve({ StripRevision: 'none', Items: ['a', 'b', 'c'].map(label => ({ ...structuredClone(ITEM), Id: idOf(label), Genres: [genre] })) });
    await page.settle();
  };
  await page.set({ TagCacheServerMode: false });
  await page.settle(); await page.runTimers(50); await answer('Comedy');
  const shown = page.all('genre').slice(0, 3), asked = page.fallbacks().length;
  assert.ok(shown.every(text => /comedy$/i.test(text)), shown.join());
  await page.set({ ClearLocalStorageTimestamp: NOW + 1 });
  await page.settle(); await page.runTimers(50);
  assert.deepEqual([page.all('genre').slice(0, 3), page.fallbacks().length], [shown, asked + 1]);
  await answer('Horror');
  assert.ok(page.all('genre').slice(0, 3).every(text => /horror$/i.test(text)), page.all('genre').join());
});

/** A page whose server keeps no index: `data` is what it says of the items asked for by now (`item`: what is different about them from the start), `confirm` which of them the guard can hide later. */
async function withoutIndex(t, types, { confirm = [], item = {}, ...options } = {}) {
  const page = await open(t, types, { ...options, config: { TagCacheServerMode: false, ...options.config } });
  page.server.stripRevision = confirm.length ? 'g2:x' : 'none';
  const data = { ...ITEM, MediaStreams: ITEM.StreamData.Streams, ...item }, asked = [];
  /** The server answers a question, with what it says `now` unless something else is given. */
  const reply = async (request, now = data) => {
    request.answered = true;
    asked.push(request.ids.sort().join(''));
    request.resolve({ StripRevision: confirm.length ? 'g2:x' : 'none', Confirm: confirm.map(idOf), Items: request.ids.map(label => ({ ...structuredClone(now), Id: idOf(label) })) });
    await page.settle();
  };
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await page.rest(); await page.runTimers(50);
      for (const request of page.fallbacks()) await reply(request);
    }
  };
  await settle();
  asked.length = 0;
  return Object.assign(page, { data, asked, answers: settle, reply });
}
/** What the server says once Spoiler Guard hides the item: unwatched again, on another device. */
const WITHHELD = { Genres: [], CustomTags: null, AudioLanguages: [], SubtitleLanguages: [], CommunityRating: null, CriticRating: null, Ratings: null, StreamData: null, MediaStreams: null, Logos: null, Awards: null };

/** Where tag data stands in for the entries of the server's index: it is off, or leaves the library out. */
const BY_TAG_DATA = [['without the index of the server', {}], ['not in the index of the server', { config: { TagCacheServerMode: true }, library: null }]];
for (const [what, options] of BY_TAG_DATA) test(`${what}, Spoiler Guard hides a title again: its next card shows nothing of what was kept`, async t => {
  const hiding = ['Genre', 'Rating', 'Custom', 'Quality', 'Language', 'Logo', 'Awards'];
  const page = await withoutIndex(t, hiding, { confirm: ['a', 'b', 'c', 'd'], ...options });
  for (const group of ['genre', 'rating', 'custom', 'quality', 'language', 'logos', 'awards']) assert.notEqual(page.chips('a', group).length, 0, group);
  Object.assign(page.data, WITHHELD);
  // Home is built again on the way back.
  page.document.querySelector('.page').remove();
  await page.navigate('#/movies'); await page.navigate('#/home');
  await page.add(`<div class="page" id="indexPage">${card('a')}${card('b', [200, 0, 180, 200])}</div>`);
  await page.answers();
  assert.deepEqual([page.asked, page.chips('a'), page.chips('b')], [['ab'], [], []]);
});

for (const [what, options] of BY_TAG_DATA) test(`${what}, Spoiler Guard hides a title again: a card that stayed is asked for as it comes near`, async t => {
  const page = await withoutIndex(t, ['Genre', 'Rating', 'Custom'], { confirm: ['a', 'b', 'c'], ...options });
  Object.assign(page.data, WITHHELD);
  await page.scrollTo(4800); await page.answers();
  page.asked.length = 0;
  await page.scrollTo(0); await page.answers();
  assert.deepEqual(page.asked, [], 'not again within seconds');
  await page.scrollTo(4800); page.clock.now += 6000; await page.scrollTo(0);
  assert.match(page.chips('a').join(' '), /drama/i, 'nothing goes while the server is asked');
  await page.answers();
  assert.deepEqual([page.asked, page.chips('a'), page.chips('b')], [['abc'], [], []]);
});

test('without the index of the server, Spoiler Guard hides a title again: a card drawn item by item, as the request for all had failed, is asked for as it comes near', async t => {
  const page = await withoutIndex(t, ['Genre', 'Rating', 'Custom'], { confirm: ['a', 'b', 'c', 'd'] });
  page.JE.helpers.getItemCached = async id => ({ ...structuredClone(page.data), Id: id });
  await page.scrollTo(4800); page.clock.now += 6000; await page.scrollTo(0);
  await page.rest(); await page.runTimers(50);
  const [request] = page.fallbacks();
  request.answered = true;
  request.reject({ status: 500 });
  await page.settle();
  assert.match(page.chips('a').join(' '), /drama/i);
  Object.assign(page.data, WITHHELD);
  await page.scrollTo(4800); page.clock.now += 6000; await page.scrollTo(0); await page.answers();
  assert.deepEqual([page.chips('a'), page.chips('b')], [[], []]);
});

test('without the index of the server, Spoiler Guard hides a title again: drawn again for one setting, it loses all that is hidden', async t => {
  const page = await withoutIndex(t, ['Genre', 'Rating', 'Custom'], { confirm: ['a', 'b', 'c', 'd'] });
  Object.assign(page.data, WITHHELD);
  await page.set({ CustomTagRules: [RULE('Another')] });
  await page.answers();
  assert.deepEqual([page.chips('a'), page.chips('b')], [[], []]);
});

test('without the index of the server, Spoiler Guard hides a title again: its card on the page kept out of sight has no tags left once its own page was answered', async t => {
  const page = await withoutIndex(t, ['Genre', 'Rating', 'Custom'], { confirm: ['a', 'b', 'c', 'd'] });
  const kept = page.document.querySelector('.page'), b = page.chips('b');
  const own = async () => {
    kept.classList.add('hide');
    await page.navigate('#/details'); await page.look();
    await page.add(`<div class="page" id="own">${card('a')}</div>`);
    await page.answers();
    page.document.getElementById('own').remove();
    kept.classList.remove('hide');
    await page.navigate('#/movies');
  };
  await own();
  assert.match(page.chips('a').join(' '), /drama/i, 'the same answer changes nothing');
  Object.assign(page.data, WITHHELD, { RatingsRefreshAt: 7 });
  await own();
  assert.deepEqual([page.chips('a'), page.chips('b')], [[], b]);
});

/** Away from the first cards and back to them after more than five seconds: their tag data is asked for again. */
async function lookAgain(page) {
  await page.scrollTo(4800); page.clock.now += 6000; await page.scrollTo(0);
  await page.rest(); await page.runTimers(50);
}

for (const [what, options] of BY_TAG_DATA) test(`${what}, the server says the same of a title that Spoiler Guard can hide: its tags are not drawn again`, async t => {
  const page = await withoutIndex(t, ['Genre', 'Rating', 'Custom'], { confirm: ['a', 'b', 'c', 'd'], ...options });
  const before = page.node('a', 'genre');
  for (const time of [1, 2]) {
    await lookAgain(page); await page.answers();
    assert.deepEqual([page.asked.splice(0).length, page.node('a', 'genre') === before], [1, true], `asked ${time}`);
  }
});

for (const [what, options] of BY_TAG_DATA) test(`${what}, the server is gone for a moment: the tags stay, and what Spoiler Guard hides by then goes with the next answer, without anybody scrolling`, async t => {
  const page = await withoutIndex(t, ['Genre', 'Rating', 'Custom'], { confirm: ['a', 'b', 'c', 'd'], ...options });
  page.JE.helpers.getItemCached = async () => { throw new Error('gone'); };
  const before = page.all();
  await lookAgain(page);
  const [request] = page.fallbacks();
  request.answered = true;
  request.reject({ status: 503 });
  await page.settle();
  assert.deepEqual(page.all(), before, 'that it could not be asked says nothing of a title');
  Object.assign(page.data, WITHHELD);
  await page.scrollTo(200); await page.scrollTo(4800); await page.scrollTo(0); await page.rest(); await page.runTimers(50);
  assert.ok(!page.fallbacks().some(({ ids }) => ids.includes('a')), 'not at every look');
  await page.runTimers(30_000); await page.answers();
  assert.deepEqual([page.chips('a'), page.chips('b')], [[], []]);
});

for (const seconds of [25, 60]) for (const [what, options] of BY_TAG_DATA) test(`${what}, a server that needs ${seconds} seconds for an answer is not asked again and again by a page nobody touches`, async t => {
  const page = await withoutIndex(t, ['Genre', 'Rating', 'Custom'], { confirm: ['a', 'b', 'c', 'd'], ...options });
  await lookAgain(page);
  const [{ at }] = page.fallbacks(), minutes = [];
  while (page.clock.now - at < 3_600_000) {
    await page.pass(5000); await page.answerAll();
    for (const request of page.fallbacks()) if (page.clock.now - request.at >= seconds * 1000) await page.reply(request);
  }
  for (const request of page.requests) if (request.path.startsWith('tag-data/') && request.at > at) minutes.push(Math.round((request.at - at) / 6000) / 10);
  assert.ok(minutes.length <= 1, `asked again after ${minutes.join(', ')} minutes`);
});

test('without the index of the server, an answer that took longer than twenty seconds does not make the pauses short again', async t => {
  const page = await withoutIndex(t, ['Genre'], { confirm: ['a', 'b', 'c', 'd'] });
  await lookAgain(page); await page.pass(25_000);
  await page.reply(page.fallbacks()[0]);
  await page.pass(60_000);
  assert.equal(page.fallbacks().length, 0);
  await lookAgain(page);
  const [request] = page.fallbacks();
  request.answered = true; request.reject({ status: 503 });
  await page.settle();
  await page.pass(31_000);
  assert.equal(page.fallbacks().length, 0);
  await page.pass(30_000);
  assert.equal(page.fallbacks().length, 1);
});

for (const drawn of [false, true]) for (const olderFirst of [true, false]) test(`without the index of the server, a card ${drawn ? 'with' : 'without'} tags whose first question took too long: what the answer to the second one says stands, when the first one is answered just ${olderFirst ? 'before' : 'after'} it`, async t => {
  const page = await withoutIndex(t, ['Genre', 'Rating', 'Custom'], { confirm: ['a', 'b', 'c', 'd'] });
  const shown = structuredClone(page.data), hidden = { ...shown, ...WITHHELD }, before = page.chips('a');
  if (drawn) await lookAgain(page);
  else {
    page.document.querySelector('.page').remove();
    await page.navigate('#/movies'); await page.navigate('#/home');
    await page.add(`<div class="page" id="indexPage">${card('a')}</div>`);
    await page.rest(); await page.pass(50);
  }
  await page.pass(51_000);
  const [first, second] = page.fallbacks();
  // The one without tags is hidden between the two, the one with tags was hidden for a moment.
  const answers = [[first, drawn ? hidden : shown], [second, drawn ? shown : hidden]];
  for (const [request, says] of olderFirst ? answers : answers.reverse()) await page.reply(request, says);
  await page.rest();
  assert.deepEqual(page.chips('a'), drawn ? before : []);
});

test('without the index of the server, a card that waits for an answer is asked for again, also when the one to an old question that says nothing new comes in between', async t => {
  const page = await withoutIndex(t, ['Genre', 'Rating', 'Custom'], { confirm: ['a', 'b', 'c', 'd'] });
  const before = page.chips('a');
  await lookAgain(page); await page.pass(51_000);
  const [first, second] = page.fallbacks();
  await page.reply(second);
  await lookAgain(page);
  const third = page.fallbacks().at(-1);
  assert.notEqual(third, first);
  page.JE.helpers.getItemCached = async () => { throw new Error('gone'); };
  third.answered = true; third.reject({ status: 503 });
  await page.settle();
  Object.assign(page.data, WITHHELD);
  await page.reply(first, { ...page.data, Genres: ['Old'] });
  assert.deepEqual([page.chips('a'), page.fallbacks()], [before, []]);
  await page.pass(31_000);
  assert.deepEqual(page.fallbacks().map(({ ids }) => ids.sort().join('')), ['abc']);
  await page.answers();
  assert.deepEqual([page.chips('a'), page.chips('b')], [[], []]);
});

test('without the index of the server, a card on a page kept out of sight is not touched by an answer that is older than the one it goes by', async t => {
  const page = await withoutIndex(t, ['Genre', 'Rating', 'Custom'], { confirm: ['a', 'b', 'c', 'd'] });
  const kept = page.document.querySelector('.page'), before = page.chips('a');
  kept.classList.add('hide');
  await page.navigate('#/details'); await page.look();
  await page.add(`<div class="page" id="own">${card('a')}</div>`);
  await page.rest(); await page.pass(51_000);
  const [first, second] = page.fallbacks();
  await page.reply(second); await page.reply(first, { ...page.data, ...WITHHELD });
  page.document.getElementById('own').remove();
  assert.deepEqual(page.chips('a'), before);
});

test('without the index of the server, an episode whose card on another page was answered, and that page left before its series was: it is asked for again as it comes near', async t => {
  const page = await withoutIndex(t, ['Rating'], { confirm: ['a', 'b', 'c', 'd'], item: { Type: 'Episode', SeriesId: idOf('s'), CommunityRating: null, CriticRating: null } });
  const kept = page.document.querySelector('.page');
  kept.classList.add('hide');
  await page.navigate('#/details'); await page.look(); await page.pass(6000);
  await page.add(`<div class="page" id="own">${card('a')}</div>`);
  await page.rest(); await page.pass(50);
  await page.reply(page.fallbacks()[0]);
  const [series] = page.fallbacks();
  assert.deepEqual(series.ids, ['s']);
  series.answered = true;
  page.document.getElementById('own').remove();
  kept.classList.remove('hide');
  await page.navigate('#/movies');
  await lookAgain(page);
  assert.deepEqual(page.fallbacks().map(({ ids }) => ids.sort().join('')), ['abcd']);
});

for (const [what, options] of BY_TAG_DATA) test(`${what}, Spoiler Guard hides a title again: the card on the page kept out of sight, whose own question was given up as the title was opened, has no tags left`, async t => {
  const page = await withoutIndex(t, ['Genre', 'Rating', 'Custom'], { confirm: ['a', 'b', 'c', 'd'], ...options });
  const kept = page.document.querySelector('.page'), b = page.chips('b');
  await lookAgain(page);
  assert.equal(page.fallbacks().length, 1);
  page.fallbacks()[0].answered = true;
  Object.assign(page.data, WITHHELD);
  kept.classList.add('hide');
  await page.navigate('#/details'); await page.look();
  await page.add(`<div class="page" id="own">${card('a')}</div>`);
  await page.answers();
  page.document.getElementById('own').remove();
  kept.classList.remove('hide');
  await page.navigate('#/movies');
  assert.deepEqual([page.chips('a'), page.chips('b')], [[], b]);
});

test('without the index of the server, titles that nothing can hide are not asked for again', async t => {
  const page = await withoutIndex(t, ['Genre', 'Rating', 'Custom']);
  const before = page.all();
  await page.scrollTo(4800); page.clock.now += 60_000; await page.scrollTo(0); await page.answers();
  page.document.querySelector('.page').remove();
  await page.navigate('#/movies'); await page.navigate('#/home');
  await page.add(`<div class="page" id="indexPage">${card('a')}${card('b', [200, 0, 180, 200])}</div>`);
  await page.answers();
  assert.deepEqual([page.asked, page.chips('a').join(' '), page.chips('b').join(' ')], [[], before[0], before[1]]);
});

test('other words are on every tag', async t => {
  const page = await open(t, ['Status']), before = page.all('status');
  page.JE.t = key => `${key}!`;
  await page.set({}, { words: true });
  await page.settle();
  assert.deepEqual(page.all('status').map((text, i) => text !== before[i]), same(true));
});

test('another user: the switch itself draws everything, nothing is done twice for it', async t => {
  const page = await open(t, ['Genre']);
  let redraws = 0;
  page.JE.reinitializeGenreTags = page.JE.initializeGenreTags = () => { redraws++; };
  await page.set({ genreTagsEnabled: true }, { user: true, answers: true });
  assert.deepEqual([redraws, page.asks().length], [0, 0]);
  assert.equal(labelOf(idOf('a')), 'a');
});

// "a" to "d" are watched episodes of a guarded series: the server shows their tags until they are marked as not watched, on
// another device. It is asked again before one is drawn, and its answer comes late.
const HIDDEN = { Type: ITEM.Type, DateCreated: ITEM.DateCreated, PremiereDate: ITEM.PremiereDate };
for (const [what, setting] of [
  ['of one kind of tag', { showResolutionTag: false }],
  ['that brings a kind of tag for the first time', { genreTagsEnabled: true, GenreTagsEnabled: true }],
  ['of where tags show', { tagGroupScopes: { status: { movies: false } } }],
]) for (const [when, steps] of [
  ['before it', ['unwatched', 'setting']],
  ['while the server is asked', ['setting', 'unwatched']],
  ['before it, and the answer comes while the row is off the page', ['unwatched', 'setting', 'away', 'answer', 'back']],
]) test(`no poster keeps a tag that Spoiler Guard hides by now after a setting ${what}: marked as not watched ${when}`, async t => {
  const page = await open(t, ['Rating', 'Quality', 'Status']), row = page.document.querySelector('.page');
  const look = async () => { page.clock.now += 21_000; await page.scrollTo(4800); await page.settle(); await page.scrollTo(0); await page.settle(); };
  Object.assign(page.server, { stripRevision: 'g2:x', confirm: ['a', 'b', 'c', 'd'] });
  await look();
  assert.match(page.all('rating').join(), /^([^,]*8\.4,?){4}$/, 'watched: every tag is there');
  page.clock.now += 6_000;
  const step = { unwatched() { for (const label of ['a', 'b', 'c', 'd']) page.library[label] = structuredClone(HIDDEN); }, setting: () => page.set(setting),
    away: () => row.remove(), answer: () => page.answerAll(), back: () => page.document.body.append(row) };
  for (const name of steps) { await step[name](); await page.rest(); }
  await page.settle(); await look();
  assert.deepEqual(['rating', 'quality', 'genre'].map(page.all), [same(''), same(''), same('')]);
});
