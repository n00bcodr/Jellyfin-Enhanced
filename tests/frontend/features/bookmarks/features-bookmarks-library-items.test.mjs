// The bookmarks page's cards and its Find Duplicates dialog: what they say about an item that is there, gone, or could
// not be asked for, and which records they change.
import {installBookmarkPersistenceFixture} from '../../helpers/bookmark-persistence.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHarness, englishT} from '../../helpers/harness.mjs';
import {settle} from '../../helpers/runtime/clock.mjs';

/** `items[id]`: the item, or the HTTP status its request fails with. */
async function library(t, records, items = {}, translate = key => key) {
  const toasts = [], questions = [];
  const h = createHarness({html: '<div class="sections bookmarks"></div>', JE: {pluginConfig: {BookmarksEnabled: true}, userConfig: {bookmark: {bookmarks: records}}, t: translate,
    toast: text => toasts.push(text), escapeHtml: value => String(value ?? '').replaceAll('<', '&lt;')},
  apiClient: {getImageUrl: () => '', getItem: async (_user, id) => {
    const item = items[id] ?? {Type: 'Movie', Name: id};
    if (typeof item === 'number') throw Object.assign(new Error('failed'), {status: item});
    return {Id: id, ...item};
  }}});
  t.after(() => h.close());
  installBookmarkPersistenceFixture(h, async () => {});
  h.window.confirm = () => assert.fail('the browser\'s own question never appears in many TV apps');
  h.load('enhanced/bookmarks/bookmarks.js');
  for (const part of ['render', 'items', 'modals']) h.load(`enhanced/bookmarks/bookmarks-library-${part}.js`);
  const page = h.document.querySelector('.sections.bookmarks');
  await h.JE.internals.bookmarksLibrary.renderBookmarksLibrary(page);
  const duplicates = async () => { page.querySelector('.btnFindDuplicates').click(); await settle(); return h.document.querySelector('.je-bm-library-modal-overlay'); };
  const yes = async () => { questions.push(h.document.querySelector('.je-question-text').textContent); h.document.querySelector('.je-question-yes').click(); await settle(); };
  return {...h, page, items, toasts, questions, yes, duplicates, stored: () => Object.values(h.JE.userConfig.bookmark.bookmarks)};
}

test('only an item the server says is gone is shown as orphaned; a failed request offers a retry', async t => {
  const bookmark = {mediaType: 'movie', timestamp: 5};
  const h = await library(t, {a: {...bookmark, itemId: 'gone'}, b: {...bookmark, itemId: 'busy', name: 'Busy movie'}}, {gone: 404, busy: 500});
  const cards = () => [...h.page.querySelectorAll('.je-bookmark-item')];
  const offers = card => ['.btnFindReplacement', '.btnPlayBookmark', '.btnEditBookmark', '.btnRetryItem'].map(button => !!card.querySelector(button));
  assert.deepEqual(cards().map(offers), [[true, false, false, false], [false, true, true, true]]);
  assert.deepEqual(cards().map(card => /bookmark_orphaned/.test(card.textContent)), [true, false]);
  assert.match(cards()[1].textContent, /bookmark_item_load_failed/);
  h.items.busy = {Type: 'Movie', Name: 'Busy movie'}; cards()[1].querySelector('.btnRetryItem').click(); await settle();
  assert.deepEqual(offers(cards()[1]), [false, true, true, false]);
});
test('a bookmarked episode that cannot be read is called by its number, never by what the bookmark stored', async t => {
  const episode = {mediaType: 'tv', name: 'Who did it', timestamp: 5, seasonNumber: 1, episodeNumber: 2, tmdbId: '7', syncedFrom: 'old'};
  const h = await library(t, {a: {...episode, itemId: 'busy'}, b: {...episode, itemId: 'slow', timestamp: 6}, c: {...episode, itemId: 'unnumbered', seasonNumber: undefined, episodeNumber: undefined}}, {busy: 500, slow: 500, unnumbered: 500});
  const cards = () => [...h.page.querySelectorAll('.je-bookmark-item')], overlay = () => h.document.querySelector('.je-bm-library-modal-overlay');
  assert.deepEqual(cards().map(card => card.querySelector('.je-bookmark-item-title').textContent), ['S1:E2', 'S1:E2', 'requests_unknown']);
  cards()[0].querySelector('.btnAdjustOffset').click();
  assert.ok(overlay());
  assert.doesNotMatch(h.document.body.textContent, /Who did it/, 'nor in the dialog for its time');
  overlay().remove();
  assert.match((await h.duplicates()).textContent, /S1:E2/);
  assert.doesNotMatch(overlay().textContent, /Who did it/);
  overlay().remove();
  h.items.slow = {Type: 'Episode', SeriesName: 'Show', Name: 'Episode 2'};
  assert.match((await h.duplicates()).textContent, /Episode 2/, 'what the server says now');
  overlay().remove();
  h.items.busy = h.items.slow = 404;
  assert.match((await h.duplicates()).textContent, /Who did it/, 'one that is gone has no other name');
});
test('the second file of an episode, an extra and a bookmark without a kind have the name the server gives, and none it does not', async t => {
  const stored = {name: 'Who did it', timestamp: 5, tmdbId: '7'}, page = {first: {...stored, itemId: 'part', mediaType: 'video'}, second: {...stored, itemId: 'extra', mediaType: 'trailer'}, third: {...stored, itemId: 'old', timestamp: 6}, fourth: {...stored, itemId: 'older', timestamp: 7}};
  const h = await library(t, page, {part: {Type: 'Video', Name: 'Part 2'}, extra: {Type: 'Trailer', Name: 'Deleted Scene'}, old: {Type: 'Episode', SeriesName: 'Show', Name: 'Episode 2'}, older: 500});
  assert.deepEqual([...h.page.querySelectorAll('.je-bookmark-item-title')].map(title => title.textContent), ['Part 2', 'Deleted Scene', 'Episode 2', 'requests_unknown']);
  const dialog = await h.duplicates();
  assert.match(dialog.textContent, /Part 2|Deleted Scene|Episode 2/);
  assert.doesNotMatch(dialog.textContent, /Who did it/);
});
test('a film that cannot be read keeps the name of its bookmark', async t => {
  const h = await library(t, {a: {itemId: 'busy', mediaType: 'movie', name: 'Busy film', timestamp: 5}}, {busy: 500});
  assert.equal(h.page.querySelector('.je-bookmark-item-title').textContent, 'Busy film');
});
test('a season or episode numbered 0 shows its number', async t => {
  const h = await library(t, {a: {itemId: 'special', mediaType: 'tv', timestamp: 5}, b: {itemId: 'unnumbered', mediaType: 'tv', timestamp: 5}},
    {special: {Type: 'Episode', SeriesName: 'Show', Name: 'Pilot', ParentIndexNumber: 0, IndexNumber: 0}, unnumbered: {Type: 'Episode', SeriesName: 'Show', Name: 'Extra'}});
  assert.deepEqual([...h.page.querySelectorAll('.je-episode-title')].map(el => el.textContent), ['S0:E0 Pilot', 'S?:E? Extra']);
});
test('editing only a bookmark\'s label keeps its exact time, and an edited time is stored', async t => {
  const h = await library(t, {a: {itemId: 'movie', mediaType: 'movie', timestamp: 123.87, label: 'old'}});
  const save = async (time, label) => {
    assert.equal(h.page.querySelector('.je-btn-edit-row'), null, 'the form is made when it is wanted');
    h.page.querySelector('.btnEditBookmark').click();
    const row = h.page.querySelector('.je-btn-edit-row'), [timeInput, labelInput] = row.querySelectorAll('input');
    if (time) timeInput.value = time;
    labelInput.value = label; row.querySelector('.je-btn-action').click(); await settle();
    return [h.stored()[0].timestamp, h.stored()[0].label];
  };
  assert.deepEqual(await save(null, 'new'), [123.87, 'new']);
  assert.deepEqual(await save('2:10', 'new'), [130, 'new']);
});

test('a movie and a series that share a provider number never match each other', async t => {
  const h = await library(t, {movie: {itemId: 'm', tmdbId: '42', mediaType: 'movie', timestamp: 1}, tv: {itemId: 's', tmdbId: '42', mediaType: 'tv', timestamp: 2},
    old: {itemId: 'o', tmdbId: '42', timestamp: 3}});
  const ids = found => Array.from(found.bookmarks, bookmark => bookmark.id);
  assert.deepEqual(ids(h.JE.bookmarks.findForItem('new', '42', null, null, null, 'movie')), ['movie', 'old']);
  assert.deepEqual(ids(h.JE.bookmarks.findForItem('new', '42', null, 1, 2, 'tv')), ['tv', 'old']);
  assert.deepEqual(ids(h.JE.bookmarks.findForItem('s', '42', null, null, null, 'movie')), ['tv', 'movie', 'old'], 'the item itself always matches');
  assert.equal(await h.duplicates(), null); assert.deepEqual(h.toasts, ['bookmark_no_duplicates']);
});
test('the player asks for the playing item\'s own kind of bookmarks', async t => {
  const h = await library(t, {tv: {itemId: 's', tmdbId: '42', mediaType: 'tv', timestamp: 2, label: 'series scene'}});
  h.document.body.insertAdjacentHTML('beforeend', '<div class="videoPlayerContainer"><video></video></div><div class="videoOsdBottom"><button class="btnUserRating" data-id="film"></button></div>');
  h.window.ApiClient.ajax = async () => ({Items: [{Id: 'film', Type: 'Movie', Name: 'Film', ProviderIds: {Tmdb: '42'}}]});
  await h.JE.bookmarks.showModal('add');
  assert.equal(h.document.querySelector('.je-bm-player-modal-overlay').textContent.includes('series scene'), false);
});

test('every bookmark dialog says Cancel and Close in the user\'s language', async t => {
  const copy = {tmdbId: '42', mediaType: 'movie', name: 'Film', timestamp: 5};
  const h = await library(t, {a: {...copy, itemId: 'one', syncedFrom: 'x'}, b: {...copy, itemId: 'two', timestamp: 9}});
  h.load('enhanced/bookmarks/bookmarks-library-replacements.js');
  h.JE.core = {...h.JE.core, api: {fetch: async () => ({Items: []})}};
  const group = {details: {itemId: 'one', tmdbId: '42', mediaType: 'movie', name: 'Film'}, bookmarks: [{...h.stored()[0], id: 'a'}]};
  const label = () => { const word = h.document.querySelector('.je-bookmark-btn-cancel span:last-child').textContent; h.document.querySelector('[class*="-modal-overlay"]').remove(); return word; };
  h.JE.internals.bookmarksLibrary.showOffsetAdjustmentModal(group); const offset = label();
  h.JE.internals.bookmarksLibrary.findAndOfferReplacement(group); const replacement = label();
  await h.duplicates(); const duplicates = label();
  h.document.body.insertAdjacentHTML('beforeend', '<div class="videoPlayerContainer"><video></video></div><div class="videoOsdBottom"><button class="btnUserRating" data-id="one"></button></div>');
  h.window.ApiClient.ajax = async () => ({Items: [{Id: 'one', Type: 'Movie', Name: 'Film', ProviderIds: {Tmdb: '42'}}]});
  await h.JE.bookmarks.showModal('add'); const player = label();
  assert.deepEqual([offset, replacement, player, duplicates], ['remove_confirm_cancel', 'remove_confirm_cancel', 'remove_confirm_cancel', 'awards_close']);
});

const both = {tmdbId: '42', tvdbId: '7', mediaType: 'movie', name: 'Film'};
const versions = dialog => [...dialog.querySelectorAll('[data-version]')].map(row => [row.dataset.version, row.dataset.state]);
const mergeButtons = dialog => [...dialog.querySelectorAll('button[data-dup-index]:not([data-sync-from])')];
test('merging duplicates copies onto the file that is still there, once', async t => {
  const h = await library(t, {a: {...both, itemId: 'replaced', timestamp: 5, label: 'x'}, b: {...both, itemId: 'replaced', timestamp: 9}, c: {...both, itemId: 'current', timestamp: 5, label: 'x'}}, {replaced: 404});
  const dialog = await h.duplicates();
  assert.deepEqual(versions(dialog), [['current', 'primary'], ['replaced', 'missing']], 'one group for both provider ids');
  const [merge] = mergeButtons(dialog); assert.ok(merge); merge.click(); await h.yes();
  const current = () => h.stored().filter(bookmark => bookmark.itemId === 'current').map(bookmark => bookmark.timestamp).sort();
  assert.deepEqual(current(), [5, 9]); assert.equal(h.stored().length, 4, 'the originals stay');
  mergeButtons(await h.duplicates())[0].click(); await settle();
  assert.deepEqual(current(), [5, 9]); assert.deepEqual(h.questions, ['bookmark_merge_confirm']); assert.equal(h.toasts.at(-1), 'bookmark_merge_nothing');
});
test('one bookmark is told of as one: on its card, in the dialogs, and in the messages after them', async t => {
  const h = await library(t, {a: {...both, itemId: 'replaced', timestamp: 5, syncedFrom: 'x'}, b: {...both, itemId: 'current', timestamp: 9, syncedFrom: 'x'}, c: {...both, itemId: 'current', timestamp: 12}}, {replaced: 404}, englishT);
  const words = element => element.textContent.replace(/\s+/g, ' ');
  assert.deepEqual([...h.page.querySelectorAll('.je-bookmark-item')].map(card => /\d+ bookmark(\(s\))?/.exec(words(card))[0]).sort(), ['1 bookmark', '2 bookmark(s)']);
  const adjust = async (id, offset) => {
    h.JE.internals.bookmarksLibrary.showOffsetAdjustmentModal({details: both, bookmarks: [{...h.JE.userConfig.bookmark.bookmarks[id], id}]});
    const dialog = h.document.querySelector('.je-bm-library-modal-overlay'), said = words(dialog);
    dialog.querySelector('input').value = offset; dialog.querySelector('.btnApplyOffset').click(); await settle();
    return [/\d+ synced bookmark(\(s\))?/.exec(said)[0], h.toasts.at(-1)];
  };
  assert.deepEqual(await adjust('a', '5'), ['1 synced bookmark', 'Adjusted 1 bookmark by +5s']);
  assert.deepEqual(await adjust('b', '0'), ['1 synced bookmark', 'Cleared sync markers for 1 bookmark']);
  const dialog = await h.duplicates();
  assert.match(words(dialog), /Found 1 item with bookmarks/);
  assert.match(words(dialog), / 1 bookmark: /);
  mergeButtons(dialog)[0].click(); await h.yes();
  assert.match(h.questions[0], /^Merge 1 bookmark from/);
  assert.match(h.toasts.at(-1), /Merged 1 bookmark to primary version$/);
});
test('a second file that is still there is not called old, and no merge is offered without a file known to exist', async t => {
  const records = {a: {...both, itemId: 'hd', timestamp: 5}, b: {...both, itemId: 'uhd', timestamp: 9}};
  assert.deepEqual(versions(await (await library(t, {...records})).duplicates()), [['hd', 'primary'], ['uhd', 'present']]);
  for (const [status, state] of [[404, 'missing'], [500, 'unknown']]) {
    const dialog = await (await library(t, {...records}, {hd: status, uhd: status})).duplicates();
    assert.deepEqual(versions(dialog), [['hd', state], ['uhd', state]]); assert.deepEqual(mergeButtons(dialog), []);
  }
});
test('a stored time below zero is not shown, zero is, and no time is written as negative', async t => {
  const h = await library(t, {below: {itemId: 'movie', mediaType: 'movie', timestamp: -5}, zero: {itemId: 'movie', mediaType: 'movie', timestamp: 0}});
  assert.deepEqual([...h.page.querySelectorAll('.je-bm-time')].map(el => el.textContent.trim()), ['0:00']);
  assert.equal(h.stored().length, 2, 'the record itself is kept');
  assert.equal(h.JE.bookmarks.formatTimestamp(-5), '0:00');
});
