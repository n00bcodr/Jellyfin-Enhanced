// The bookmark button and markers in jellyfin-web's video OSD, driven the way the page drives them: body mutations
// (never the OSD's clock text, which the shared page observer leaves out) and the videos' own events.
import {installBookmarkPersistenceFixture} from '../../helpers/bookmark-persistence.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHarness} from '../../helpers/harness.mjs';
import {advance, settle} from '../../helpers/runtime/clock.mjs';
import {playbackManager} from '../../helpers/watch-group.mjs';

const A = 'a'.repeat(32), B = 'b'.repeat(32), BLOB = 'blob:http://jellyfin.test/1';
const osd = (id, {hidden = false, controls = true} = {}) => `<div id="videoOsdPage" class="page${hidden ? ' hide' : ''}" data-of="${id[0]}"><div class="videoOsdBottom"><span class="osdPositionText"></span>
  ${controls ? '<div class="sliderContainer"><input class="osdPositionSlider"></div>' : ''}<div class="buttons focuscontainer-x"><button class="btnUserRating" data-id="${id}"></button>
  ${controls ? '<button class="btnVideoOsdSettings"></button>' : ''}</div></div></div>`;
/** Two movies with one bookmark each, at 10 (A) and 50 (B) of 100 seconds. */
function setup(t, {html = osd(A), source = BLOB, records, observed = false} = {}) {
  let mutated = () => {}, epoch = 0; const lookups = [], saved = [];
  const h = createHarness({html: `<div class="videoPlayerContainer"><video></video></div>${html}`, JE: {
    pluginConfig: {BookmarksEnabled: true}, t: key => key, toast() {}, escapeHtml: String, isVideoPage: () => true,
    userConfig: {bookmark: {bookmarks: records ?? {a: {itemId: A, timestamp: 10}, b: {itemId: B, timestamp: 50}}}},
    session: {getEpoch: () => epoch, isCurrent: e => e === epoch, onUserChange: () => () => {}},
    helpers: {createObserver: (_id, run) => { mutated = run; }, disconnectObserver() {}, onBodyMutation: () => ({unsubscribe() {}})},
  }, apiClient: {getUrl: (path, query) => `http://jellyfin.test${path}${query ? `?${new URLSearchParams(query)}` : ''}`}});
  t.after(() => h.close());
  const server = installBookmarkPersistenceFixture(h, async (_file, data) => saved.push(data));
  const persist = h.window.ApiClient.ajax, x = {answer: async id => ({Items: [{Id: id, Type: 'Movie', Name: id}]})};
  h.window.ApiClient.ajax = async request => {
    if (request.type === 'POST') return persist(request);
    const id = new URL(request.url).searchParams.get('Ids'); lookups.push(id); return x.answer(id);
  };
  const video = h.document.querySelector('video'); let currentSrc = source, duration = 100;
  Object.defineProperty(video, 'currentSrc', {get: () => currentSrc}); Object.defineProperty(video, 'duration', {get: () => duration});
  if (observed) { h.load('core/dom-observer.js'); Object.assign(h.JE.helpers, h.JE.core.dom); } // the real page observer in place of `pass()`
  h.load('enhanced/bookmarks/bookmarks.js');
  return Object.assign(x, h, {lookups, saved, video,
    play(url, seconds = 100) { currentSrc = url; duration = seconds; }, button: id => h.document.querySelectorAll('.btnUserRating').forEach(b => { b.dataset.id = id; }),
    signIn(config) { epoch++; h.JE.userConfig = config; server(); },
    pass: async () => { mutated(); await advance(300); },
    markers: () => [...h.document.querySelectorAll('.je-bookmark-marker')].map(m => m.style.left), buttons: () => [...h.document.querySelectorAll('#jeBookmarkBtn')]});
}

test('markers follow the OSD to the next item when its rating button changes after the stream', async t => {
  const h = setup(t); h.JE.initializeBookmarks(); await h.pass();
  assert.deepEqual(h.markers(), ['10%']);
  h.play('blob:http://jellyfin.test/2'); await h.pass();        // the button still names the previous item
  h.button(B); await h.pass();
  assert.deepEqual(h.markers(), ['50%']);
  const asked = h.lookups.length; await h.pass(); await h.pass();
  assert.equal(h.lookups.length, asked, 'nothing more to do for this item');
});
test('bookmarks that did not come with the start-up answers are asked for once as the player begins, and their marks appear', async t => {
  for (const away of [false, true]) {
    const h = setup(t), inner = h.window.ApiClient.ajax; let reads = 0;
    h.JE.userConfig = {bookmark: {bookmarks: {}}, bookmarkRevision: null};
    h.window.ApiClient.ajax = async request => {
      if (!request.url.includes('/bookmark-document')) return inner(request);
      reads++; if (away) throw new Error('unreadable');
      return {Document: JSON.stringify({Bookmarks: {a: {ItemId: A, Timestamp: 10, MediaType: 'movie'}}}), Revision: 'server:4'};
    };
    h.JE.initializeBookmarks(); await h.pass(); await h.pass();
    assert.deepEqual([h.markers(), reads], [away ? [] : ['10%'], 1]);
    assert.equal(h.JE.userConfig.bookmarkRevision, away ? null : 'server:4');
  }
});
test('markers and button appear once the OSD is ready, however late', async t => {
  const h = setup(t, {html: osd(A, {controls: false})}); h.play(BLOB, NaN);
  h.JE.initializeBookmarks(); await h.pass(); await h.pass();
  assert.deepEqual([h.markers(), h.buttons().length], [[], 0]);
  h.play(BLOB, 100); h.document.getElementById('videoOsdPage').outerHTML = osd(A); await h.pass();
  assert.deepEqual([h.markers(), h.buttons().length], [['10%'], 1]);
});
test('the button comes with Jellyfin\'s controls, before they are painted, and only then', async t => {
  const h = setup(t, {html: '', observed: true}); h.JE.initializeBookmarks();
  h.document.body.insertAdjacentHTML('beforeend', osd(A)); await settle(); // no time passes
  const buttons = h.document.querySelector('.buttons');
  assert.deepEqual([...buttons.children].map(el => el.id || el.className), ['btnUserRating', 'jeBookmarkBtn', 'btnVideoOsdSettings']);
  // Another script that takes the button away is not answered in the same breath: the two would take turns for ever.
  h.buttons()[0].remove(); await settle();
  assert.equal(h.buttons().length, 0);
});
test('a failed item lookup clears the previous item\'s markers and is tried again after 30 seconds', async t => {
  const h = setup(t); h.JE.initializeBookmarks(); await h.pass();
  const works = h.answer; h.answer = async () => { throw new Error('offline'); };
  h.button(B); h.play('blob:http://jellyfin.test/2'); await h.pass(); await h.pass(); await h.pass();
  assert.deepEqual(h.markers(), []); assert.deepEqual(h.lookups, [A, B]);
  h.answer = works; await advance(30_000); await h.pass();
  assert.deepEqual(h.markers(), ['50%']);
});
test('a failed item lookup is tried again while the video just plays: only the OSD clock changes', async t => {
  const h = setup(t, {observed: true}), works = h.answer; h.answer = async () => { throw new Error('offline'); };
  h.JE.initializeBookmarks(); h.document.body.append(h.document.createElement('i')); await advance(1000);
  assert.deepEqual([h.lookups, h.markers()], [[A], []]);
  h.answer = works;
  for (let second = 0; second < 31; second++) { h.document.querySelector('.osdPositionText').textContent = `0:${second}`; await advance(1000); }
  assert.deepEqual([h.lookups, h.markers()], [[A, A], ['10%']]);
});
test('a bookmark is saved on the item in the OSD that is showing, and the button and markers go there', async t => {
  const h = setup(t, {html: osd(A, {hidden: true}) + osd(B)});
  h.document.querySelector('.btnVideoOsdSettings').insertAdjacentHTML('beforebegin', '<button id="jeBookmarkBtn"></button>'); // of the earlier playback
  h.JE.initializeBookmarks(); await h.pass();
  assert.deepEqual(h.markers(), ['50%']);
  assert.deepEqual([...h.document.querySelectorAll('.je-bookmark-marker, #jeBookmarkBtn')].map(el => el.closest('#videoOsdPage').dataset.of).sort(), ['a', 'b', 'b']);
  assert.equal((await h.JE.bookmarks.add(7)).itemId, B);
});
test('a bookmark is saved on the item the stream URL names while the rating button still names the previous one', async t => {
  const h = setup(t, {source: `http://jellyfin.test/Videos/${B}/stream.mkv?Static=true`});
  assert.equal((await h.JE.bookmarks.add(7)).itemId, B);
});
test('another user\'s episode bookmarks are completed when they sign in on the same page, once', async t => {
  const h = setup(t, {records: {}});
  h.answer = async id => ({Items: [{Id: id, Type: 'Episode', ParentIndexNumber: 0, IndexNumber: 3}]});
  h.JE.initializeBookmarks();
  h.signIn({bookmark: {bookmarks: {tv: {itemId: 'episode', mediaType: 'tv', timestamp: 1}, gone: {itemId: 'other', mediaType: 'tv', timestamp: 1, episodeNumber: 1}}}});
  const loaded = () => h.document.dispatchEvent(new h.window.CustomEvent('je:user-data-loaded'));
  loaded(); loaded(); await settle();
  assert.equal(h.JE.userConfig.bookmark.bookmarks.tv.episodeNumber, 3);
  assert.deepEqual(h.lookups, ['episode']); assert.equal(h.saved.length, 1);
});
test('a marker moves the own player, and in a SyncPlay group everybody', async t => {
  for (const group of [false, true]) {
    const h = setup(t), {asked} = playbackManager(h, {group}); h.JE.initializeBookmarks(); await h.pass();
    h.document.querySelector('.je-bookmark-marker').click();
    assert.deepEqual([h.video.currentTime, asked], group ? [0, ['seek 10']] : [10, []]);
  }
});
test('after a change of the Spoiler Guard the player asks again what the playing item is called', async t => {
  const h = setup(t); h.JE.initializeBookmarks();
  const name = async () => (await h.JE.bookmarks.itemDetails(A)).name;
  h.answer = async id => ({Items: [{Id: id, Type: 'Movie', Name: 'Who did it'}]});
  assert.deepEqual([await name(), await name()], ['Who did it', 'Who did it']);
  h.answer = async id => ({Items: [{Id: id, Type: 'Movie', Name: 'Episode 2'}]});
  h.window.dispatchEvent(new h.window.Event('je:spoiler-state-changed'));
  assert.equal(await name(), 'Episode 2');
});
