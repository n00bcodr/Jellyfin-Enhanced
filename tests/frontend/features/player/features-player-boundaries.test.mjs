import { test } from 'node:test';
import assert from 'node:assert/strict';
import { advance } from '../../helpers/runtime/clock.mjs';
import { createHarness, deferred } from '../../helpers/harness.mjs';
const settle = () => new Promise(resolve => setImmediate(resolve));
const A = 'a'.repeat(32), B = 'b'.repeat(32);

test('compiled badge remembers stale OSD identity across navigation but clears it for a new account', async t => {
  const navigations = [], changes = [];
  let active = true, sourceId = A, sessionId = null;
  const h = createHarness({
    html: `<div class="videoPlayerContainer"><video></video></div><div class="videoOsdBottom"><button class="btnUserRating" data-id="${A}"></button></div>`,
    url: 'http://jellyfin.test/web/index.html#!/video',
    apiClient: { getUrl: (path, params) => 'http://jellyfin.test' + path + '?' + new URLSearchParams(params), ajax: async request => ({ Items: [{ OfficialRating: request.url.includes(B) ? 'NEW-B' : 'OLD-A' }] }) },
    JE: { pluginConfig: { ShowPlaybackRatingBadge: true }, isVideoPage: () => active,
      core: { navigation: { onNavigate: fn => navigations.push(fn) } },
      session: { onUserChange: (_name, fn) => changes.push(fn) },
      internals: { nowPlaying: { itemIdFromSource: () => sourceId, itemIdFromRoute: () => null, itemIdFromSession: async () => sessionId } } }
  });
  t.after(() => h.close());
  h.load('enhanced/player/playback-rating-badge.js'); h.JE.initializePlaybackRatingBadge();
  const video = h.document.querySelector('video');
  video.dispatchEvent(new h.window.Event('playing')); await settle();
  assert.match(h.document.getElementById('je-playback-rating-badge').textContent, /OLD-A/);
  function navigate(hash) {
    h.window.history.replaceState(null, '', hash);
    for (const fn of navigations) fn();
    h.window.dispatchEvent(new h.window.Event('hashchange'));
  }
  active = false; navigate('#!/home'); sourceId = null;
  video.src = 'blob:http://jellyfin.test/new-item'; active = true; navigate('#!/video');
  video.dispatchEvent(new h.window.Event('playing')); await settle();
  assert.equal(h.document.getElementById('je-playback-rating-badge'), null);
  sessionId = B; await new Promise(resolve => setTimeout(resolve, 550));
  assert.match(h.document.getElementById('je-playback-rating-badge').textContent, /NEW-B/);
  for (const fn of changes) fn();
  assert.equal(h.document.getElementById('je-playback-rating-badge'), null);
  video.dispatchEvent(new h.window.Event('playing')); await settle();
  assert.match(h.document.getElementById('je-playback-rating-badge').textContent, /NEW-B/);
});

test('a resumed or seeked HLS film does not ask the server again what is playing, and the next one does', async t => {
  let asked = 0, playingId = A;
  const h = createHarness({
    html: '<div class="videoPlayerContainer"><video></video></div>', url: 'http://jellyfin.test/web/index.html#/video',
    apiClient: { getUrl: path => 'http://jellyfin.test' + path, ajax: async () => ({ Items: [{ OfficialRating: playingId === A ? 'OLD-A' : 'NEW-B' }] }) },
    JE: { pluginConfig: { ShowPlaybackRatingBadge: true }, isVideoPage: () => true,
      internals: { nowPlaying: { itemIdFromSource: () => null, itemIdFromRoute: () => null, itemIdFromSession: async () => { asked++; return playingId; } } } }
  });
  t.after(() => h.close());
  h.load('enhanced/player/playback-rating-badge.js'); h.JE.initializePlaybackRatingBadge();
  const video = h.document.querySelector('video'); video.src = 'blob:http://jellyfin.test/film';
  const playing = async () => { video.dispatchEvent(new h.window.Event('playing')); await new Promise(resolve => setTimeout(resolve, 20)); };
  await playing();
  assert.match(h.document.getElementById('je-playback-rating-badge').textContent, /OLD-A/); assert.equal(asked, 1);
  // The browser fires "playing" after every pause, seek and stall of the same film.
  await playing(); await playing(); assert.equal(asked, 1, 'the same source is the same film');
  video.src = 'blob:http://jellyfin.test/next'; playingId = B; await playing();
  assert.equal(asked, 2); assert.match(h.document.getElementById('je-playback-rating-badge').textContent, /NEW-B/);
});

test('the same film gone on with later says its age rating at once; right after the last one it waits for Jellyfin to name the new one', async t => {
  let asked = 0, active = true;
  const h = createHarness({
    html: `<div class="videoPlayerContainer"><video></video></div><div class="videoOsdBottom"><button class="btnUserRating" data-id="${A}"></button></div>`, url: 'http://jellyfin.test/web/index.html#/video',
    apiClient: { getUrl: path => 'http://jellyfin.test' + path, ajax: async () => ({ Items: [{ OfficialRating: 'OLD-A' }] }) },
    JE: { pluginConfig: { ShowPlaybackRatingBadge: true }, isVideoPage: () => active,
      internals: { nowPlaying: { itemIdFromSource: () => null, itemIdFromRoute: () => null, itemIdFromSession: async () => { asked++; return A; } } } }
  });
  t.after(() => h.close());
  h.load('enhanced/player/playback-rating-badge.js'); h.JE.initializePlaybackRatingBadge();
  const video = h.document.querySelector('video'), badge = () => h.document.getElementById('je-playback-rating-badge')?.textContent;
  const play = async name => { active = true; video.src = `blob:http://jellyfin.test/${name}`; asked = 0; video.dispatchEvent(new h.window.Event('playing')); await advance(100); };
  const leave = () => { active = false; h.window.dispatchEvent(new h.window.Event('hashchange')); };
  await play('first'); assert.match(badge(), /OLD-A/);
  leave(); assert.equal(badge(), undefined);
  await advance(2000); await play('second');
  assert.equal(badge(), undefined, 'the server may still name the last one');
  await advance(7000); assert.match(badge(), /OLD-A/);
  leave(); await advance(60_000); await play('third');
  assert.match(badge(), /OLD-A/); assert.equal(asked, 1, 'asked once, not for six seconds');
});

for (const cleanup of ['destroy', 'clearState']) {
  test(`compiled pause images stop fallback I/O after ${cleanup} during a GET`, async t => {
    const requests = [], started = deferred();
    const h = createHarness({fetch: async (url, options) => {
      requests.push({url, method:options.method || 'GET'});
      started.resolve();
      return new Promise((_,reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted')), {once:true}));
    }, JE: {currentSettings:{pauseScreenEnabled:true}, t:key=>key, helpers:{onBodyMutation:()=>({unsubscribe(){}})}}});
    t.after(() => h.close());
    h.window.localStorage.setItem('jellyfin_credentials', JSON.stringify({Servers:[{Id:'server-a',UserId:'user-a',AccessToken:'test'}]}));
    h.load('core/ui-kit.js'); h.load('enhanced/player/now-playing.js'); h.load('enhanced/player/pausescreen.js');
    h.JE.initializePauseScreen(); const instance = h.JE.pauseScreenInstance;
    const work=instance.firstAvailableBlobURL(['http://jellyfin.test/one','http://jellyfin.test/two']);
    await started.promise; instance[cleanup]();
    assert.equal(await work, null);
    assert.deepEqual(requests, [{url:'http://jellyfin.test/one',method:'GET'}]);
    if(cleanup==='destroy') {
      assert.equal(await instance.firstAvailableBlobURL(['http://jellyfin.test/late']), null);
      assert.equal(await instance.toBlobURL('http://jellyfin.test/late'), null);
      assert.equal(requests.length, 1);
    } else instance.destroy();
  });
}
