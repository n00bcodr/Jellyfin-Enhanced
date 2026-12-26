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
  Logos: [{ Kind: 'studio', Name: 'Studio' }],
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
