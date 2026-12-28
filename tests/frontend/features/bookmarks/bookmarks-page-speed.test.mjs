// What a long list of bookmarks draws and asks for: only what is near the screen. Counted, not timed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../../helpers/harness.mjs';
import { keptFixture, liveFixture, unreadYet } from '../../helpers/live.mjs';
import { nameless } from '../../helpers/names.mjs';
import { people, scrolling } from '../../helpers/on-screen.mjs';
import { advance, settle } from '../../helpers/runtime/clock.mjs';
import { pressEnter } from '../../helpers/window-keys.mjs';
import { installBookmarkPersistenceFixture } from '../../helpers/bookmark-persistence.mjs';

async function bookmarks(t, count, { items = {}, kind = 'movie', save = async () => {}, browser = keptFixture() } = {}) {
  const asked = [], saves = [], toasts = [], failures = [], who = people(), screen = scrolling();
  const records = Object.fromEntries(Array.from({ length: count }, (_, i) => [`b${i}`, { itemId: `item${i}`, mediaType: kind, name: `Film ${i}`, label: `Scene ${i}`, timestamp: 5 }]));
  const h = createHarness({ html: '<div class="sections bookmarks"></div>', JE: { pluginConfig: { BookmarksEnabled: true }, userConfig: { bookmark: { bookmarks: records } }, t: key => key, toast: (text, _ms, options) => { toasts.push(text); if (options?.failed) failures.push(text); },
    session: who.session, live: { ...liveFixture().live, kept: browser }, escapeHtml: value => String(value ?? '').replaceAll('<', '&lt;') },
  apiClient: { getCurrentUserId: () => 'u', getImageUrl: () => '', getItem: async (_user, id) => {
    asked.push(id); const item = await (typeof items[id] === 'function' ? items[id]() : items[id]);
    if (typeof item === 'number') throw Object.assign(new Error('failed'), { status: item });
    return { Id: id, Type: 'Movie', Name: `Film ${id.slice(4)}`, ...item };
  } } });
  t.after(() => h.close());
  h.window.IntersectionObserver = screen.IntersectionObserver;
  const server = installBookmarkPersistenceFixture(h, async (_file, document) => { saves.push(document); await save(document); });
  h.load('enhanced/bookmarks/bookmarks.js');
  for (const part of ['render', 'items', 'modals']) h.load(`enhanced/bookmarks/bookmarks-library-${part}.js`);
  const page = h.document.querySelector('.sections.bookmarks'), render = () => h.JE.internals.bookmarksLibrary.renderBookmarksLibrary(page);
  void render(); await settle();
  return { ...h, page, asked, reads: server.reads, server, saves, toasts, failures, screen, render, changeUser: who.change, api: h.JE.bookmarks, cards: () => [...page.querySelectorAll('.je-bookmark-item')] };
}

test('Bookmarks: a thousand are listed by drawing and reading only those on screen', async t => {
  const h = await bookmarks(t, 1000);
  assert.deepEqual([...h.page.querySelectorAll('h1 > *')].map(part => part.textContent), ['bookmark', 'bookmarks_library_title', '1000'], 'the page says how many there are');
  assert.deepEqual([h.cards().length, h.asked.length], [24, 24]);
  assert.equal(h.reads.length, 1, 'one request for the first screen, not one for each card');
  h.screen.scroll(); await settle();
  assert.deepEqual([h.cards().length, h.asked.length, new Set(h.asked).size, h.reads.length], [48, 48, 48, 2]);
});
test('Bookmarks: every control of the page has a name, and the small buttons of a bookmark say what they do', async t => {
  const h = await bookmarks(t, 2, { items: { item1: 404 } });
  assert.deepEqual(nameless(h.page), []);
  const names = row => [...h.page.querySelectorAll(`[data-row="${row}"] button`)].map(button => [button.title, button.getAttribute('aria-label')]);
  const play = ['tv_clip_play', 'tv_clip_play'], edit = ['bookmark_edit_title', 'bookmark_edit_title'], remove = ['reviews_delete', 'reviews_delete'];
  assert.deepEqual(names('b0'), [play, edit, remove]);
  assert.deepEqual(names('b1'), [remove], 'a bookmark whose film is gone can only be deleted');
});
test('Bookmarks: a search looks through all of them and asks for no film it can tell from the bookmark', async t => {
  const h = await bookmarks(t, 1000), search = h.page.querySelector('.je-bookmark-search'), before = h.asked.length;
  search.value = 'scene 77'; search.dispatchEvent(new h.window.Event('input', { bubbles: true })); await advance(300); await settle();
  assert.deepEqual(h.cards().map(card => /Scene (\d+)/.exec(card.textContent)[1]).sort(), ['77', '770', '771', '772', '773', '774', '775', '776', '777', '778', '779']);
  assert.equal(h.asked.length - before, 11, 'only the films it shows are read');
});
test('Bookmarks: on the tab for everything else, a search finds the name the server gives, scrolled to or not', async t => {
  const h = await bookmarks(t, 40, { kind: 'video', items: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`item${i}`, { Type: 'Video', Name: `Part ${i}` }])) });
  const search = h.page.querySelector('.je-bookmark-search'), last = h.cards().length;
  assert.ok(last < 40);
  search.value = 'part 39'; search.dispatchEvent(new h.window.Event('input', { bubbles: true })); await advance(300); await settle();
  assert.deepEqual(h.cards().map(card => card.querySelector('.je-bookmark-item-title').textContent), ['Part 39']);
});
test('Bookmarks: letters that narrow nothing leave the cards alone; the next one that does draws the result', async t => {
  const h = await bookmarks(t, 100), search = h.page.querySelector('.je-bookmark-search'), before = h.cards(), asked = h.asked.length;
  const type = async text => { search.value = text; search.dispatchEvent(new h.window.Event('input', { bubbles: true })); await advance(300); await settle(); };
  for (const text of ['s', 'sc', 'scene', 'scene ']) await type(text);
  assert.ok(h.cards().every((card, i) => card === before[i])); assert.equal(h.asked.length, asked);
  await type('scene 99');
  assert.equal(h.cards().length, 1); assert.match(h.cards()[0].textContent, /Scene 99/);
  await type('');
  assert.equal(h.cards().length, 24);
});
test('Bookmarks: drawn again, a card shows its item at once; for another user it is asked for again', async t => {
  const h = await bookmarks(t, 1, { kind: 'tv', items: { item0: { Type: 'Episode', SeriesName: 'Real show', Name: 'Pilot', ParentIndexNumber: 1, IndexNumber: 2 } } });
  assert.match(h.cards()[0].textContent, /Real show/);
  const slow = deferred(); h.JE.helpers = { getItemCached: () => slow.promise };
  void h.render(); await settle();
  assert.match(h.cards()[0].textContent, /Real show/, 'before the server has answered');
  h.changeUser(); void h.render(); await settle();
  assert.doesNotMatch(h.page.textContent, /Real show/);
});
test('Bookmarks: after a change of the spoiler guard a card waits for the server instead of showing the name it had', async t => {
  const h = await bookmarks(t, 1, { kind: 'tv', items: { item0: { Type: 'Episode', SeriesName: 'Real show', Name: 'Who did it', ParentIndexNumber: 1, IndexNumber: 2 } } });
  assert.match(h.cards()[0].textContent, /Who did it/);
  h.JE.helpers = { getItemCached: () => deferred().promise };
  h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed'));
  void h.render(); await settle();
  assert.doesNotMatch(h.page.textContent, /Who did it/);
});
test('Bookmarks: left and opened again within a minute, the page is drawn anew when the spoiler guard changed meanwhile', async t => {
  const h = await bookmarks(t, 1, { kind: 'tv', items: { item0: { Type: 'Episode', SeriesName: 'Real show', Name: 'Who did it', ParentIndexNumber: 1, IndexNumber: 2 } } });
  let open = true, name = 'Who did it';
  h.JE.helpers = { isActiveTabContainer: () => open, getItemCached: async () => ({ Id: 'item0', Type: 'Episode', SeriesName: 'Real show', Name: name, ParentIndexNumber: 1, IndexNumber: 2 }) };
  const look = async shown => { open = shown; h.JE.internals.bookmarksLibrary.renderIfSectionExists(); await settle(); };
  await look(true); assert.match(h.cards()[0].textContent, /Who did it/);
  const card = h.cards()[0];
  await look(false); await look(true); assert.equal(h.cards()[0], card, 'nothing changed: as it was left');
  await look(false); name = 'Episode 2';
  h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed'));
  assert.equal(h.page.textContent, '', 'its tab would show it for a moment when it is opened');
  await look(true);
  assert.doesNotMatch(h.page.textContent, /Who did it/); assert.match(h.cards()[0].textContent, /Episode 2/);
  h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed'));
  assert.match(h.page.textContent, /Episode 2/, 'on screen it is not emptied under the settings');
  await look(false);
  assert.equal(h.page.textContent, '', 'but as soon as it is left');
  await look(true); assert.equal(h.cards().length, 1);
});
test('Bookmarks: left open and untouched, the page follows a change of the spoiler guard; the search, the cards and an open form stay', async t => {
  const h = await bookmarks(t, 1, { kind: 'tv' }), look = async () => { h.JE.internals.bookmarksLibrary.renderIfSectionExists(); await settle(); };
  let name = 'Who did it';
  h.JE.helpers = { isActiveTabContainer: () => true, getItemCached: async () => { if (!name) throw Object.assign(new Error('away'), { status: 503 }); return { Id: 'item0', Type: 'Episode', SeriesName: 'Real show', Name: name, ParentIndexNumber: 1, IndexNumber: 2 }; } };
  await look();
  const [card] = h.cards(), search = h.page.querySelector('.je-bookmark-search'), guard = async () => { h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed')); await settle(); };
  assert.match(card.textContent, /Who did it/);
  search.value = 'scene'; search.dispatchEvent(new h.window.Event('input', { bubbles: true })); await settle();
  h.page.querySelector('.btnEditBookmark').click(); h.page.querySelector('.je-input-label').value = 'half typed';
  const asked = h.reads.length;
  name = 'Episode 2'; await guard();
  assert.match(h.page.textContent, /Episode 2/); assert.doesNotMatch(h.page.textContent, /Who did it/);
  assert.equal(h.reads.length, asked + 1, 'asked for once');
  await look(); // The tab watcher, after any change of the page.
  assert.deepEqual([h.cards()[0] === card, h.page.querySelector('.je-bookmark-search').value, h.page.querySelector('.je-input-label')?.value], [true, 'scene', 'half typed']);
  name = ''; await guard();
  assert.doesNotMatch(h.page.textContent, /Episode 2/, 'when Jellyfin cannot say what it is called now, the name it had does not stay');
});

/** What a person did not touch: the cards, the search with what is typed in it, the focus. */
test('Bookmarks: a change draws its own row in the task of the press; every other card, the search and the focus stay, and nothing is asked again', async t => {
  const h = await bookmarks(t, 60), search = h.page.querySelector('.je-bookmark-search'), type = async text => { search.value = text; search.dispatchEvent(new h.window.Event('input', { bubbles: true })); await settle(); };
  await type('scene');
  search.focus();
  const before = h.cards(), pictures = before.map(card => card.querySelector('.je-bookmark-item-poster')), reads = h.reads.length;
  const saved = h.api.update('b3', { label: 'Scene of the chase' });
  assert.match(before[3].textContent, /of the chase/, 'in the same task');
  await saved; await settle();
  assert.deepEqual(h.cards(), before);
  assert.deepEqual(h.cards().map(card => card.querySelector('.je-bookmark-item-poster')), pictures, 'not even its picture is drawn anew');
  const removed = h.api.delete('b0');
  assert.equal(before[0].isConnected, false, 'in the same task');
  await removed; await settle();
  assert.deepEqual(h.cards().slice(0, 23), before.slice(1));
  assert.equal(h.page.querySelector('.je-bookmark-search'), search);
  assert.deepEqual([search.value, h.document.activeElement], ['scene', search]);
  assert.deepEqual(h.reads.slice(reads), [['item24']], 'only the card that moved up is read');
});
test('Bookmarks: a search for a series asks for five hundred episodes fifty at a time, each once', async t => {
  const items = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`item${i}`, { Type: 'Episode', SeriesName: i % 100 ? 'Other' : 'Real show', ParentIndexNumber: 1, IndexNumber: i }]));
  const h = await bookmarks(t, 500, { kind: 'tv', items }), search = h.page.querySelector('.je-bookmark-search');
  search.value = 'real show'; search.dispatchEvent(new h.window.Event('input', { bubbles: true })); await advance(300);
  for (let i = 0; i < 20; i++) await settle();
  assert.equal(h.cards().length, 5);
  assert.deepEqual([h.asked.length, new Set(h.asked).size], [500, 500]);
  assert.ok(h.reads.length <= 11, `${h.reads.length} requests`);
  assert.ok(Math.max(...h.reads.map(ids => encodeURIComponent(ids.map(() => 'f'.repeat(32)).join()).length)) < 1800, 'an address every proxy takes');
});
test('Bookmarks: twenty whose films are gone are cleaned up in one save', async t => {
  const h = await bookmarks(t, 30, { items: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`item${i}`, 404])) });
  assert.equal((await h.api.cleanupOrphaned()).cleaned, 20);
  assert.equal(h.saves.length, 1);
  assert.equal(Object.keys(h.saves[0].bookmarks).length, 10);
});
test('Bookmarks: an edit that is not saved brings the row back as it was, with the form and what was typed in it', async t => {
  const answer = deferred(), h = await bookmarks(t, 1, { save: () => answer.promise });
  h.expectConsoleError(/Failed to update bookmark/);
  const row = () => h.page.querySelector('.je-bookmark-row'), form = () => row().querySelector('.je-btn-edit-row');
  row().querySelector('.btnEditBookmark').click();
  form().querySelector('.je-input-label').value = 'The long take';
  form().querySelector('button').click();
  assert.equal(form(), null, 'the form is closed in the task of the press');
  assert.match(row().textContent, /The long take/);
  answer.reject(new Error('offline'));
  for (let i = 0; i < 5; i++) await settle();
  assert.match(row().textContent, /Scene 0/);
  assert.equal(form().querySelector('.je-input-label').value, 'The long take');
  assert.equal(h.toasts.length, 1); assert.deepEqual(h.failures, h.toasts, 'a screen reader says it at once');
});
/** The phone saved: the loader puts its document in place and says so (bootstrap/loader/live-update.ts). */
const fromPhone = (h, change) => {
  const bookmarks = { ...h.JE.userConfig.bookmark.bookmarks };
  change(bookmarks);
  h.JE.userConfig.bookmark = { bookmarks };
  h.server();
  h.document.dispatchEvent(new h.window.CustomEvent('je-bookmarks-updated', { detail: { reason: 'elsewhere' } }));
};
const ofPhone = { itemId: 'item9', mediaType: 'movie', name: 'Film 9', label: 'From the phone', timestamp: 7 };
test('Bookmarks: one that another device saved is on the page, and can be edited, deleted and moved after a change from here', async t => {
  const h = await bookmarks(t, 2), row = id => h.page.querySelector(`[data-row="${id}"]`);
  await h.api.update('b0', { label: 'Changed here' });
  fromPhone(h, records => { records.phone = ofPhone; delete records.b1; });
  assert.match(row('phone').textContent, /From the phone/); assert.equal(row('b1'), null);
  row('phone').querySelector('.btnEditBookmark').click();
  row('phone').querySelector('.je-input-label').value = 'Edited here';
  row('phone').querySelector('.je-btn-edit-row button').click(); await settle();
  assert.equal(h.saves.at(-1).bookmarks.phone.label, 'Edited here');
  assert.equal(await h.api.adjustOffsets([{ ...ofPhone, id: 'phone' }], 3), 1);
  await advance(1000);
  row('phone').querySelector('.btnDeleteBookmark').click();
  assert.equal(row('phone'), null, 'in the task of the press');
  await settle();
  assert.deepEqual(Object.keys(h.saves.at(-1).bookmarks), ['b0']);
});
/** The bookmark's form, with only its time changed in it. */
async function changeTime(h, meanwhile = async () => {}) {
  h.page.querySelector('.btnEditBookmark').click();
  h.page.querySelector('.je-btn-edit-row .je-input').value = '0:09';
  await meanwhile();
  h.page.querySelector('.je-btn-edit-row button').click(); await settle(); await settle();
}
test('Bookmarks: a changed time leaves the name that another device gave the bookmark while its form was open', async t => {
  const h = await bookmarks(t, 1);
  await changeTime(h, async () => { fromPhone(h, records => { records.b0 = { ...records.b0, label: 'Renamed on the phone' }; }); await settle(); });
  const { timestamp, label } = h.saves.at(-1).bookmarks.b0;
  assert.deepEqual([timestamp, label], [9, 'Renamed on the phone']);
});
test('Bookmarks: a changed time leaves the name that another device gave the bookmark and this page has not heard of', async t => {
  const h = await bookmarks(t, 1), sent = [];
  h.window.ApiClient.ajax = async request => {
    if (request.type === 'GET') return { Document: JSON.stringify({ Bookmarks: { b0: { ItemId: 'item0', MediaType: 'movie', Name: 'Film 0', Label: 'Renamed on the phone', Timestamp: 5 } } }), Revision: 'phone:2' };
    sent.push(JSON.parse(request.data).Operations);
    if (sent.length === 1) throw { status: 409 };
    return { Revision: 'phone:3' };
  };
  await changeTime(h);
  assert.deepEqual(sent.map(([{ Fields }]) => Fields), [{ timestamp: 9 }, { timestamp: 9 }]);
  assert.equal(h.JE.userConfig.bookmark.bookmarks.b0.label, 'Renamed on the phone');
});
test('Bookmarks: one press deletes one bookmark, however long the key is held', async t => {
  const h = await bookmarks(t, 3), deletes = () => [...h.page.querySelectorAll('.btnDeleteBookmark')];
  deletes()[0].focus(); pressEnter(h); await settle();
  assert.equal(h.document.activeElement, deletes()[0], 'the focus is on the next one');
  // A keyboard waits half a second before it sends the key again, a double click never that long.
  await advance(500); pressEnter(h, true); await settle();
  assert.equal(deletes().length, 2);
});
test('Bookmarks: what is on its way from here stays on the page when another device has saved, also when it fails then', async t => {
  let details = deferred();
  const h = await bookmarks(t, 1); h.expectConsoleError(/Failed to sync bookmarks/);
  const moving = h.api.syncBookmarks([{ ...ofPhone, id: 'b0', itemId: 'item0' }], { itemId: 'item5', name: 'Film 5', mediaType: 'movie' }, 0, { replaceOriginals: true, complete: () => details.promise });
  await settle();
  fromPhone(h, records => { for (const id of Object.keys(records)) delete records[id]; records.b0 = { itemId: 'item0', mediaType: 'movie', name: 'Film 0', label: 'Scene 0', timestamp: 5 }; records.phone = ofPhone; });
  assert.deepEqual(Object.values(h.JE.userConfig.bookmark.bookmarks).map(({ itemId }) => itemId).sort(), ['item5', 'item9']);
  details.reject(new Error('offline')); await assert.rejects(moving); await settle();
  assert.deepEqual(Object.keys(h.JE.userConfig.bookmark.bookmarks).sort(), ['b0', 'phone']);
});
test('Bookmarks: a move stays on the page when the loader puts the same records in place anew before it is sent', async t => {
  const details = deferred(), h = await bookmarks(t, 1), film5 = { itemId: 'item5', name: 'Film 5', mediaType: 'movie' };
  const moving = h.api.syncBookmarks([{ ...h.JE.userConfig.bookmark.bookmarks.b0, id: 'b0' }], film5, 0, { replaceOriginals: true, complete: () => details.promise });
  await settle();
  // The same revision, so nobody is told (bootstrap/loader/live-update.ts).
  h.JE.userConfig.bookmark = { bookmarks: { b0: { itemId: 'item0', mediaType: 'movie', name: 'Film 0', label: 'Scene 0', timestamp: 5 } } };
  details.resolve(film5);
  assert.deepEqual((await moving).map(({ itemId }) => itemId), ['item5']); await settle();
  assert.deepEqual(Object.values(h.JE.userConfig.bookmark.bookmarks).map(({ itemId }) => itemId), ['item5']);
  assert.match(h.cards()[0].textContent, /Film 5/);
});
test('Bookmarks: Save on one that another device deleted says that it is gone, and its form does not open again', async t => {
  const h = await bookmarks(t, 2), row = h.page.querySelector('[data-row="b0"]');
  row.querySelector('.btnEditBookmark').click();
  const save = row.querySelector('.je-btn-edit-row button');
  // Read anew without a word, as when they are loaded for the first time.
  h.JE.userConfig.bookmark = { bookmarks: { b1: h.JE.userConfig.bookmark.bookmarks.b1 } };
  save.click(); await settle();
  assert.deepEqual(h.toasts, ['bookmark_gone']); assert.equal(h.page.querySelector('.je-btn-edit-row'), null); assert.equal(h.saves.length, 0);
});
test('Bookmarks: a rename that leaves the search and is not saved comes back with its form and what was typed', async t => {
  const answer = deferred(), h = await bookmarks(t, 3, { save: () => answer.promise }), search = h.page.querySelector('.je-bookmark-search');
  h.expectConsoleError(/Failed to update bookmark/);
  search.value = 'scene 1'; search.dispatchEvent(new h.window.Event('input', { bubbles: true })); await advance(300); await settle();
  h.page.querySelector('.btnEditBookmark').click();
  h.page.querySelector('.je-input-label').value = 'The long take';
  h.page.querySelector('.je-btn-edit-row button').click();
  assert.equal(h.cards().length, 0, 'the search does not find it any more');
  answer.reject(new Error('offline'));
  for (let i = 0; i < 5; i++) await settle();
  assert.equal(h.cards().length, 1); assert.equal(h.page.querySelector('.je-input-label')?.value, 'The long take');
});
test('Bookmarks: Clean up says one thing: what it removed, that not every title could be checked, or that it failed', async t => {
  let offline = false, items = { item0: 404, item1: 404, item2: 500 };
  const h = await bookmarks(t, 4, { items, save: async () => { if (offline) throw new Error('offline'); } });
  h.expectConsoleError(/Failed to delete bookmarks of missing items/);
  const press = async () => { h.toasts.length = h.failures.length = 0; h.page.querySelector('.btnCleanupBookmarks').click(); for (let i = 0; i < 8; i++) await settle(); return h.toasts.splice(0); };
  offline = true; assert.deepEqual(await press(), ['bookmark_cleanup_failed']);
  offline = false; assert.deepEqual(await press(), ['bookmark_cleanup_partly']); assert.deepEqual(h.failures, ['bookmark_cleanup_partly'], 'a screen reader says it at once');
  assert.deepEqual(await press(), ['bookmark_cleanup_failed'], 'nothing removed, one not checked');
  delete items.item2; assert.deepEqual(await press(), ['bookmark_cleanup_complete']); assert.deepEqual(h.failures, []);
});
test('Bookmarks: what the previous user pressed and was not sent yet never is, and nothing of theirs stays on the page', async t => {
  const answers = [], h = await bookmarks(t, 3, { save: () => new Promise(resolve => answers.push(resolve)) }), theirs = h.JE.userConfig;
  const first = h.api.delete('b0'), second = h.api.delete('b1');
  await settle();
  assert.equal(h.saves.length, 1);
  h.changeUser();
  h.JE.userConfig = { bookmark: { bookmarks: { own: { itemId: 'item9', mediaType: 'movie', name: 'Mine', timestamp: 1 } } } };
  h.server();
  await second;
  answers[0]();
  await first; await settle();
  assert.equal(h.saves.length, 1, 'the second one stayed here');
  assert.deepEqual(Object.keys(h.JE.userConfig.bookmark.bookmarks), ['own']);
  assert.ok('b1' in theirs.bookmark.bookmarks, 'it was not deleted, so it does not look as if it were');
  assert.doesNotMatch(h.page.textContent, /Scene/);
  assert.deepEqual(h.toasts, []);
});
const never = () => deferred().promise;
/** What the loader does when somebody signs in on this page. `known`: whether their bookmarks came with the start-up answers. */
const signIn = async (h, film, known = true) => {
  const bookmarks = { mine: { itemId: `item${film}`, mediaType: 'movie', name: `Film ${film}`, label: `Scene ${film}`, timestamp: 5 } };
  h.JE.userConfig = { bookmark: { bookmarks: known ? bookmarks : {} } };
  h.server(); if (!known) h.JE.userConfig.bookmarkRevision = null;
  h.document.dispatchEvent(new h.window.CustomEvent('je:user-data-loaded')); await settle();
};
for (const known of [true, false]) test(`Bookmarks: the next user's page does not wait for a request of the one before that is never answered (${known ? 'their items' : 'their bookmarks'})`, async t => {
  const h = await bookmarks(t, 1), answers = h.window.ApiClient.ajax;
  h.JE.helpers = { isActiveTabContainer: () => true };
  let asked = 0; h.window.ApiClient.ajax = () => { asked++; return never(); };
  await signIn(h, 1, known); assert.equal(asked, 1);
  h.changeUser(); assert.equal(h.page.textContent, '');
  h.window.ApiClient.ajax = async request => request.type === 'GET' && request.url.includes('/bookmark-document')
    ? { Document: '{"Bookmarks":{"mine":{"ItemId":"item2","MediaType":"movie","Name":"Film 2","Label":"Scene 2","Timestamp":5}}}', Revision: 'server:1' } : answers(request);
  await signIn(h, 2, known);
  assert.match(h.page.textContent, /Scene 2/);
  const [card] = h.cards();
  await advance(60_000); await settle();
  assert.deepEqual(h.cards(), [card], 'nor does it change when that request is given up');
});
test('Bookmarks: an item nobody answers for says so after a while, and can be asked for again', async t => {
  const h = await bookmarks(t, 1), answers = h.window.ApiClient.ajax, retry = () => h.page.querySelector('.btnRetryItem');
  h.JE.helpers = { isActiveTabContainer: () => true };
  h.window.ApiClient.ajax = never;
  await signIn(h, 1); assert.equal(retry(), null);
  await advance(60_000); await settle();
  assert.equal(retry()?.disabled, false);
  // Now the list answers without it, and its own address does not answer.
  h.window.ApiClient.ajax = async () => ({ Items: [] }); h.window.ApiClient.getItem = never;
  retry().click(); await advance(60_000); await settle();
  assert.equal(retry()?.disabled, false);
  h.window.ApiClient.getItem = async (_user, id) => ({ Id: id, Type: 'Movie', Name: 'Film 1' }); h.window.ApiClient.ajax = answers;
  retry().click(); await settle();
  assert.equal(retry(), null);
});
test('Bookmarks: the next page load shows the items before the server has answered, unless the spoiler guard changed; where the file is, is not kept', async t => {
  const browser = keptFixture(), episode = { Type: 'Episode', SeriesName: 'Real show', Name: 'Pilot', ParentIndexNumber: 1, IndexNumber: 2, Path: '/marked/pilot.mkv', MediaSources: [{ Path: '/marked/pilot.mkv' }] };
  await bookmarks(t, 1, { kind: 'tv', items: { item0: episode }, browser });
  assert.doesNotMatch(JSON.stringify([...browser.rows]), /marked/);
  const silent = { kind: 'tv', items: { item0: () => deferred().promise } };
  const second = await bookmarks(t, 1, { ...silent, browser });
  assert.match(second.cards()[0].textContent, /Real show/);
  assert.deepEqual(second.asked, ['item0'], 'and it is asked for');
  const opened = unreadYet(browser), early = await bookmarks(t, 1, { ...silent, browser: opened });
  opened.read(); await settle();
  assert.match(early.cards()[0].textContent, /Real show/, 'also when the page draws itself before the browser has been read');
  assert.doesNotMatch((await bookmarks(t, 1, silent)).cards()[0].textContent, /Real show/, 'nothing kept: as on a first visit');
});
test('Bookmarks: an item that cannot be read again keeps its picture and name beside Try again; one that is gone, or was read under other rights, does not', async t => {
  const browser = keptFixture(), episode = { Type: 'Episode', SeriesName: 'Real show', Name: 'Pilot', ParentIndexNumber: 1, IndexNumber: 2 };
  await bookmarks(t, 1, { kind: 'tv', items: { item0: episode }, browser });
  const look = async (status, since) => {
    browser.since = since;
    const card = (await bookmarks(t, 1, { kind: 'tv', items: { item0: status }, browser: { ...browser, known: { ...browser.known, asks: () => () => {} } } })).cards()[0];
    return [/Real show/.test(card.textContent), !!card.querySelector('.btnRetryItem')];
  };
  assert.deepEqual([await look(503, 0), await look(404, 0), await look(503, Infinity)], [[true, true], [false, false], [false, true]]);
  const h = await bookmarks(t, 1, { kind: 'tv', items: { item0: episode } });
  h.window.ApiClient.ajax = async () => { throw Object.assign(new Error('away'), { status: 503 }); };
  await h.render();
  assert.match(h.cards()[0].textContent, /Real show/, 'also when it is asked for again on the same page');
  assert.ok(h.cards()[0].querySelector('.btnRetryItem'));
});
test('Bookmarks: renamed and deleted, and the page loaded again before that was saved or after it failed: the list is the server\'s, and nothing that was not saved was kept', async t => {
  for (const failed of [false, true]) {
    const browser = keptFixture(), left = await bookmarks(t, 2, { browser, save: () => (failed ? Promise.reject(new Error('offline')) : deferred().promise) });
    if (failed) left.expectConsoleError(/Failed to (update|delete) bookmark/);
    void left.api.update('b0', { label: 'The long take' }).catch(() => {}); void left.api.delete('b1').catch(() => {});
    await left.render(); await settle();
    assert.deepEqual([...browser.rows.keys()], ['bookmark items']);
    assert.doesNotMatch(browser.rows.get('bookmark items').text, /long take|Scene|"b\d"/, 'only what Jellyfin says about the films');
    const silent = { browser, items: { item0: () => deferred().promise, item1: () => deferred().promise } };
    const labels = async count => (await bookmarks(t, count, silent)).cards().map(card => card.querySelector('.je-bookmark-label').textContent);
    assert.deepEqual(await labels(2), ['Scene 0', 'Scene 1'], 'the server has neither');
    assert.deepEqual(await labels(1), ['Scene 0'], 'the deletion had reached it: what is kept of the film brings no card back');
  }
});
