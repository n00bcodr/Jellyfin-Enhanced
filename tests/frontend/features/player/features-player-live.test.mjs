// What the administrator, another device or the settings panel changes while a player is open: it is there at once, both
// ways, and the film never notices (docs/rewrite/live.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../../helpers/harness.mjs';
import { liveFixture } from '../../helpers/live.mjs';
import { advance } from '../../helpers/runtime/clock.mjs';

const settle = () => new Promise(resolve => setTimeout(resolve, 20));
const ITEM = 'a'.repeat(32);
const PLAYER = `<div id="videoOsdPage" class="page"><div class="videoOsdBottom"><span class="osdTimeText"></span><div class="buttons focuscontainer-x">
  <button class="btnSubtitles" title="Subtitles"></button><button class="btnUserRating" data-id="${ITEM}"></button><button class="btnVideoOsdSettings"></button></div></div></div>
  <div class="videoPlayerContainer"><video class="htmlvideoplayer"></video><div class="videoSubtitles"><div class="videoSubtitlesInner" style="color: red">Cue</div></div></div>`;

/** A page with a film in its player; `film.touched` is everything that was done to it. */
function player(t, scripts, { settings = {}, config = {}, answer = async () => ({ Items: [{ CommunityRating: 8, OfficialRating: 'PG' }] }), html = PLAYER, paused = false } = {}) {
  const live = liveFixture(), watching = new Map(), touched = [];
  const h = createHarness({
    html, url: 'http://jellyfin.test/web/index.html#/video',
    apiClient: { serverAddress: () => 'http://jellyfin.test', deviceId: () => 'device', ajax: answer },
    fetch: async url => String(url).includes('/Images/') ? { ok: false, status: 404 } : { ok: true, status: 200, json: async () => ({ Id: ITEM, Name: 'Film' }) },
    JE: {
      live: live.live, currentSettings: settings, pluginConfig: config, state: {}, internals: {}, toast() {}, language: 'en', t(key) { return `${this.language}:${key}`; }, escapeHtml: String,
      isVideoPage: () => true, icons: { wrapEmoji: text => text }, icon: () => '', IconName: { PLAY: 'play', FAST_FORWARD: 'fast' },
      helpers: { onBodyMutation(name, run) { watching.set(name, run); return { unsubscribe() { watching.delete(name); } }; } },
      session: { getEpoch: () => 1, isCurrent: () => true, getUserId: () => 'user-a', createLease: () => ({ isCurrent: () => true }), onUserChange: () => () => {} }
    }
  });
  t.after(() => h.close());
  h.window.localStorage.setItem('jellyfin_credentials', JSON.stringify({ Servers: [{ Id: 'server-a', UserId: 'user-a', AccessToken: 'test' }] }));
  const video = h.document.querySelector('video');
  if (video) {
    const film = { currentSrc: `http://jellyfin.test/Videos/${ITEM}/stream.mp4`, paused, ended: false, duration: 5400, played: { length: 1 } };
    for (const name of Object.keys(film)) Object.defineProperty(video, name, { configurable: true, get: () => film[name], set() { touched.push(name); } });
    for (const name of ['currentTime', 'playbackRate', 'src']) Object.defineProperty(video, name, { configurable: true, get: () => ({ currentTime: 60, playbackRate: 1, src: film.currentSrc })[name], set() { touched.push(name); } });
    for (const name of ['play', 'pause', 'load']) video[name] = async () => { touched.push(name); };
    h.film = Object.assign(film, { say: name => video.dispatchEvent(new h.window.Event(name)) });
  }
  h.load('core/ui-kit.js');
  for (const script of ['playback.js', 'now-playing.js', ...scripts]) h.load(`enhanced/player/${script}`);
  return {
    ...h, video, watching, touched,
    set(values) { Object.assign(h.JE.currentSettings, values); live.change({ settings: Object.keys(values) }); },
    configure(values) { Object.assign(h.JE.pluginConfig, values); live.change({ config: Object.keys(values) }); },
    say(language) { h.JE.language = language; live.change({ words: true }); }
  };
}

test('the rating in the player comes and goes with its setting, without waiting for the controls to change', async t => {
  const late = deferred();
  let answer = async () => ({ Items: [{ CommunityRating: 8 }] });
  const h = player(t, ['osd-rating.js'], { config: { ShowRatingInPlayer: false }, answer: () => answer() });
  const shown = () => h.document.querySelector('#je-osd-rating-container')?.textContent;
  h.JE.initializeOsdRating();
  assert.equal(h.watching.size, 0, 'off: it watches nothing');
  h.configure({ ShowRatingInPlayer: true }); await settle();
  assert.match(shown(), /8\.0/);
  h.JE.initializeOsdRating();
  h.configure({ ShowRatingInPlayer: false });
  assert.equal(shown(), undefined);
  assert.equal(h.watching.size, 0);
  assert.equal(h.document.querySelectorAll('style[id^="je-osd"]').length, 0);
  await advance(1000);
  assert.equal(shown(), undefined, 'nor later');
  h.configure({ ShowRatingInPlayer: true }); await settle();
  assert.match(shown(), /8\.0/, 'on again');
  assert.deepEqual(h.touched, []);
  // Switched off while the server still answers.
  h.configure({ ShowRatingInPlayer: false });
  answer = () => late.promise;
  h.document.querySelector('.btnUserRating').dataset.id = 'b'.repeat(32);
  h.configure({ ShowRatingInPlayer: true });
  h.configure({ ShowRatingInPlayer: false });
  late.resolve({ Items: [{ CommunityRating: 9 }] }); await settle();
  assert.equal(shown(), undefined);
});

test('the age rating at the start of a film: on for the next film, not in the middle of this one; off at once', async t => {
  const h = player(t, ['playback-rating-badge.js'], { config: { ShowPlaybackRatingBadge: false } });
  const shown = () => h.document.getElementById('je-playback-rating-badge');
  h.JE.initializePlaybackRatingBadge();
  h.film.say('playing'); await settle();
  assert.equal(shown(), null);
  h.configure({ ShowPlaybackRatingBadge: true });
  h.film.say('playing'); await settle(); // the end of a pause
  assert.equal(shown(), null, 'this film had begun already');
  h.film.currentSrc = `http://jellyfin.test/Videos/${'b'.repeat(32)}/stream.mp4`;
  h.film.say('playing'); await settle();
  assert.match(shown().textContent, /PG/);
  h.configure({ ShowPlaybackRatingBadge: false });
  assert.equal(shown(), null);
  assert.equal(h.document.getElementById('je-playback-rating-badge-style'), null);
  h.film.currentSrc = `http://jellyfin.test/Videos/${'c'.repeat(32)}/stream.mp4`;
  h.film.say('playing'); await settle();
  assert.equal(shown(), null);
  h.configure({ ShowPlaybackRatingBadge: true });
  h.film.currentSrc = `http://jellyfin.test/Videos/${'d'.repeat(32)}/stream.mp4`;
  h.film.say('playing'); await settle();
  assert.equal(h.document.querySelectorAll('#je-playback-rating-badge').length, 1, 'on again: once');
  assert.deepEqual(h.touched, []);
});

test('the age rating at the start of a film is asked for again when the request failed', async t => {
  let fails = true, asked = 0, looked = 0;
  const h = player(t, ['playback-rating-badge.js'], { config: { ShowPlaybackRatingBadge: true }, answer: async ({ url }) => {
    if (url.includes('/Sessions')) { looked++; return [{ DeviceId: 'device', NowPlayingItem: { Id: ITEM } }]; }
    asked++;
    if (fails) throw new TypeError('Failed to fetch');
    return { Items: [{ OfficialRating: 'PG' }] };
  } });
  h.film.currentSrc = 'blob:http://jellyfin.test/film'; // a converted stream: only the server knows what plays in it
  const shown = () => h.document.getElementById('je-playback-rating-badge');
  h.film.played = { length: 0 };
  h.JE.initializePlaybackRatingBadge();
  h.film.say('playing'); await settle();
  assert.equal(shown(), null); assert.equal(asked, 1); assert.equal(looked, 1);
  fails = false;
  h.film.say('playing'); await settle(); // it plays on after a stall
  assert.match(shown().textContent, /PG/);
  h.film.say('playing'); await settle();
  assert.equal(asked, 2, 'said once: not asked again');
  assert.equal(looked, 1, 'the same stream is the same film');
});

test('the age rating is asked for again too when the request fails after another sound track was chosen', async t => {
  const first = deferred(); let asked = 0;
  const h = player(t, ['playback-rating-badge.js'], { config: { ShowPlaybackRatingBadge: true }, answer: () => (++asked === 1 ? first.promise : Promise.resolve({ Items: [{ OfficialRating: 'PG' }] })) });
  h.film.played = { length: 0 };
  h.JE.initializePlaybackRatingBadge();
  h.film.say('playing'); await settle();
  // The same film goes on from another address.
  h.film.currentSrc += '?AudioStreamIndex=2'; h.film.say('playing'); await settle();
  assert.equal(asked, 1);
  first.reject(new TypeError('Failed to fetch')); await settle();
  h.film.say('playing'); await settle(); // after a pause
  assert.match(h.document.getElementById('je-playback-rating-badge').textContent, /PG/);
});

test('the age rating that arrives after another sound track was chosen is shown, also when that has not begun to play yet', async t => {
  for (const begun of [true, false]) {
    const answer = deferred(); let asked = 0;
    const h = player(t, ['playback-rating-badge.js'], { config: { ShowPlaybackRatingBadge: true }, answer: () => { asked++; return answer.promise; } });
    const shown = () => h.document.getElementById('je-playback-rating-badge');
    h.film.played = { length: 0 };
    h.JE.initializePlaybackRatingBadge();
    h.film.say('playing'); await settle();
    h.film.currentSrc += '?AudioStreamIndex=2';
    if (begun) { h.film.say('playing'); await settle(); }
    answer.resolve({ Items: [{ OfficialRating: 'PG' }] }); await settle();
    if (!begun) { assert.equal(shown(), null); h.film.say('playing'); await settle(); }
    assert.match(shown().textContent, /PG/);
    assert.equal(asked, 1);
  }
});

test('the age rating: a request of an earlier start of the same film that fails late changes nothing', async t => {
  const first = deferred(); let asked = 0;
  const h = player(t, ['playback-rating-badge.js'], { config: { ShowPlaybackRatingBadge: true }, answer: () => (++asked === 1 ? first.promise : Promise.resolve({ Items: [{ OfficialRating: 'PG' }] })) });
  h.film.played = { length: 0 };
  h.JE.initializePlaybackRatingBadge();
  h.film.say('playing'); await settle();
  assert.equal(asked, 1);
  // Back to the film's page, and the same film again.
  h.window.location.hash = '#/details?id=' + ITEM; await settle();
  h.window.location.hash = '#/video'; await settle();
  h.film.say('playing'); await settle();
  const badge = h.document.getElementById('je-playback-rating-badge');
  assert.match(badge.textContent, /PG/);
  first.reject(new TypeError('Failed to fetch')); await settle();
  badge.remove();
  h.film.say('playing'); await settle(); // after a pause
  assert.equal(h.document.getElementById('je-playback-rating-badge'), null, 'said once');
  assert.equal(asked, 2);
});

test('the pause screen: another delay, off and on again during a pause', async t => {
  const h = player(t, ['pausescreen.js'], { settings: { pauseScreenEnabled: true, pauseScreenDelaySeconds: 60 },
    answer: async request => /Sessions/.test(request.url) ? [{ DeviceId: 'device', NowPlayingItem: { Id: ITEM, RunTimeTicks: 54_000_000_000 } }] : { Items: [] } });
  const overlay = () => h.document.getElementById('pause-screen-overlay')?.getAttribute('aria-hidden');
  h.JE.initializePauseScreen(); await settle();
  h.film.paused = true; h.film.say('pause'); await advance(20_000);
  assert.equal(overlay(), 'true');
  h.set({ pauseScreenDelaySeconds: 5 }); await advance(4000);
  assert.equal(overlay(), 'true');
  await advance(2000);
  assert.equal(overlay(), 'false', 'the pause that runs has the new delay');
  h.set({ pauseScreenDelaySeconds: 30 });
  assert.equal(overlay(), 'false', 'what is shown stays');
  h.set({ pauseScreenEnabled: false });
  assert.equal(overlay(), undefined);
  assert.equal(h.document.getElementById('pause-screen-style'), null);
  assert.equal(h.watching.size, 0);
  h.film.currentSrc = 'blob:http://jellyfin.test/converted'; // says nothing of what plays: the server is asked
  h.set({ pauseScreenEnabled: true, pauseScreenDelaySeconds: 5 }); await settle();
  assert.equal(overlay(), 'true');
  await advance(6000);
  assert.equal(overlay(), 'false', 'switched on during a pause');
  assert.equal(h.document.querySelectorAll('#pause-screen-overlay').length, 1);
  assert.match(h.document.getElementById('pause-screen-plot').textContent, /^en:/);
  h.say('de'); await settle();
  assert.match(h.document.getElementById('pause-screen-plot').textContent, /^de:/);
  assert.equal(overlay(), 'false');
  assert.deepEqual(h.touched, [], 'the film is where it was');
});

test('subtitles on the screen take over their look and place, and get Jellyfin\'s back when it is switched off', t => {
  const h = player(t, ['subtitles.js'], { settings: { customSubtitleTextColor: '#FFFFFFFF', customSubtitleBgColor: '#00000000', subtitleHorizontalPosition: 50, subtitleVerticalPosition: 95 } });
  const cue = h.document.querySelector('.videoSubtitlesInner').style, place = h.document.querySelector('.videoSubtitles').style;
  h.JE.applySavedStylesWhenReady();
  h.set({ customSubtitleTextColor: '#FFFF00FF', customSubtitleBgColor: '#000000FF' });
  assert.match(cue.color, /rgb\(255, 255, 0\)|#ffff00/i); assert.match(cue.backgroundColor, /rgb\(0, 0, 0\)|#000000/i);
  const size = cue.fontSize, family = cue.fontFamily, shadow = cue.textShadow;
  h.set({ selectedFontSizePresetIndex: 4 }); assert.notEqual(cue.fontSize, size);
  h.set({ selectedFontFamilyPresetIndex: 3 }); assert.notEqual(cue.fontFamily, family);
  h.set({ selectedTextEffectPresetIndex: 3 }); assert.notEqual(cue.textShadow, shadow);
  h.set({ subtitleHorizontalPosition: 30, subtitleVerticalPosition: 20 });
  assert.deepEqual([place.left, place.bottom], ['30%', '80%']);
  h.set({ disableCustomSubtitleStyles: true });
  assert.equal(h.document.querySelector('.videoSubtitlesInner').getAttribute('style'), 'color: red');
  assert.equal(place.left, '');
  assert.equal(h.watching.has('subtitles'), false);
  h.set({ disableCustomSubtitleStyles: false });
  assert.match(cue.color, /rgb\(255, 255, 0\)|#ffff00/i);
  assert.equal(place.left, '30%');
  assert.deepEqual(h.touched, []);
});

test('the optional player buttons come, go and speak another language on the controls that are shown', t => {
  const h = player(t, ['auto-skip.js']);
  h.window.matchMedia = () => ({ matches: true });
  Object.defineProperty(h.document, 'pictureInPictureEnabled', { value: true, configurable: true });
  const buttons = () => [...h.document.querySelectorAll('.videoOsdBottom [id^="je-"]')].map(button => button.id);
  assert.deepEqual(buttons(), []);
  h.set({ jumpBackButtonEnabled: true, pipButtonEnabled: true, subtitleSyncButtonEnabled: true });
  assert.deepEqual(buttons(), ['je-subtitle-sync-btn', 'je-pip-button', 'je-jump-back-button']);
  h.say('de');
  assert.deepEqual(buttons(), ['je-subtitle-sync-btn', 'je-pip-button', 'je-jump-back-button']);
  for (const id of buttons()) assert.match(h.document.getElementById(id).title, /^de:/, id);
  h.set({ jumpBackButtonEnabled: false }); assert.deepEqual(buttons(), ['je-subtitle-sync-btn', 'je-pip-button']);
  h.set({ pipButtonEnabled: false }); assert.deepEqual(buttons(), ['je-subtitle-sync-btn']);
  h.set({ subtitleSyncButtonEnabled: false }); assert.deepEqual(buttons(), []);
  h.set({ subtitleSyncButtonEnabled: true, jumpBackButtonEnabled: true }); assert.deepEqual(buttons(), ['je-subtitle-sync-btn', 'je-jump-back-button']);
  assert.deepEqual(h.touched, []);
});
