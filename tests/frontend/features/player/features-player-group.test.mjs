// Watching together (SyncPlay). Jellyfin's own controls ask the server, which moves everybody. JE moved the <video> of the
// one who pressed: they were somewhere else than the group from then on, and the next pause of anybody threw them back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';
import { advance, settle } from '../../helpers/runtime/clock.mjs';
import { playbackManager } from '../../helpers/watch-group.mjs';

const ITEM = 'a'.repeat(32), INTRO = { Id: 'intro', Type: 'Intro', StartTicks: 10e7, EndTicks: 20e7 };

/** The player page with JE's player scripts, somebody in a group unless `group` is false. */
function page(t, { group = true, settings = {}, source = `http://jellyfin.test/Videos/${ITEM}/stream.mp4?Static=true` } = {}) {
  const toasts = [], own = [];
  const h = createHarness({
    url: 'http://jellyfin.test/web/index.html#/video', fetch: async () => new Response('{}'), html: '<div class="videoPlayerContainer" id="videoOsdPage"><video></video></div>',
    JE: {
      currentSettings: settings, state: {}, internals: {}, pluginConfig: {}, isVideoPage: () => true, toast: text => toasts.push(text),
      t: (key, args) => `${key} ${JSON.stringify(args ?? '')}`, escapeHtml: String, keyCombo: () => '', icon: () => '', IconName: {},
      helpers: { throttle: run => run, createObserver() {}, onBodyMutation: () => ({ unsubscribe() {} }) },
      core: { api: { jf: async path => (path.startsWith('/MediaSegments/') ? { Items: [INTRO] } : []) }, navigation: { onNavigate: () => () => {} }, ui: { isTvLayout: () => false, injectCss() {} }, dom: { waitForElement: async () => null } },
    },
    apiClient: { deviceId: () => 'device', serverAddress: () => 'http://jellyfin.test', getUrl: path => `http://jellyfin.test${path}`, getItem: async () => ({ Id: ITEM }), ajax: async request => (/MediaSegments/.test(request.url) ? { Items: [INTRO] } : []) },
  });
  t.after(() => h.close());
  h.window.localStorage.setItem('jellyfin_credentials', JSON.stringify({ Servers: [{ Id: 'server-a', UserId: 'user-a', AccessToken: 'test' }] }));
  for (const name of ['injectGlobalStyles', 'addPluginMenuButton', 'addUserMenuLink', 'addRandomButton', 'applySavedStylesWhenReady']) h.JE[name] = () => {};
  const jellyfin = playbackManager(h, { group }), video = h.document.querySelector('video');
  let paused = false, hidden = false;
  Object.defineProperty(video, 'currentSrc', { get: () => source }); Object.defineProperty(video, 'duration', { value: 1200 });
  Object.defineProperty(video, 'paused', { get: () => paused }); Object.defineProperty(h.document, 'hidden', { configurable: true, get: () => hidden });
  video.pause = () => { paused = true; own.push('pause'); }; video.play = async () => { paused = false; own.push('play'); };
  h.load('enhanced/player/playback.js'); h.load('enhanced/player/now-playing.js'); h.load('enhanced/player/auto-skip.js'); h.load('enhanced/player/pausescreen.js'); h.load('enhanced/events.js');
  const fire = type => video.dispatchEvent(new h.window.Event(type));
  return {
    ...h, ...jellyfin, video, toasts, own, fire, stop: () => { paused = true; },
    /** Playback reaches `seconds`. */ at(seconds) { video.currentTime = seconds; fire('timeupdate'); },
    /** Jellyfin moves the element, as the server told it to. */ moved(seconds) { video.currentTime = seconds; fire('seeking'); },
    tab(away) { hidden = away; h.document.dispatchEvent(new h.window.Event('visibilitychange')); },
  };
}

test('group: the skip key asks for the end of the intro for everybody and leaves the own player alone', async t => {
  const h = page(t); h.video.currentTime = 12;
  h.JE.skipIntroOutro(); await settle();
  assert.deepEqual([h.asked, h.video.currentTime, h.toasts], [['seek 20'], 12, ['toast_skipped_intro ""']]);
});

test('group: a stream that starts in the middle is asked for by the time of the film, not of the element', async t => {
  const h = page(t, { source: `http://jellyfin.test/Videos/${ITEM}/stream.mp4?StartTimeTicks=${5e7}` }); h.video.currentTime = 7;
  h.JE.skipIntroOutro(); await settle();
  assert.deepEqual(h.asked, ['seek 20']);
});

test('group: automatic skipping asks once, waits for the group, and skips again when the intro is played again', async t => {
  const h = page(t, { settings: { autoSkipIntro: true } });
  h.JE.initializeAutoSkipObserver(); await settle();
  h.at(9.9); h.at(10.1); h.at(10.4); h.at(10.7);
  assert.deepEqual([h.asked, h.video.currentTime, h.toasts], [['seek 20'], 10.7, ['toast_auto_skipped_intro ""']], 'one request while the group moves');
  h.moved(19.96); h.at(19.96); h.at(20.2);
  assert.deepEqual(h.asked, ['seek 20'], 'a landing just before the end is not another skip');
  h.moved(8); h.at(8); h.at(10.2);
  assert.deepEqual(h.asked, ['seek 20', 'seek 20'], 'somebody went back to before the intro');
});

test('group: automatic skipping never asks again for an intro that begins with the film', async t => {
  const h = page(t, { settings: { autoSkipIntro: true } }); INTRO.StartTicks = 0; t.after(() => { INTRO.StartTicks = 10e7; });
  h.JE.initializeAutoSkipObserver(); await settle();
  h.at(0); h.at(0); h.at(0.2);
  assert.deepEqual(h.asked, ['seek 20']);
});

test('group: another member who skipped first is followed without a second request', async t => {
  const h = page(t, { settings: { autoSkipIntro: true } });
  h.JE.initializeAutoSkipObserver(); await settle();
  h.at(9.9); h.moved(20); h.at(20.1);
  assert.deepEqual([h.asked, h.toasts], [[], []]);
});

test('group: jump back takes everybody to where the group was before the last jump', async t => {
  const h = page(t); h.JE.attachSeekTracker(h.video);
  h.at(600); h.moved(900); h.at(900.4);
  h.moved(900); h.at(900.2); // Jellyfin puts every member exactly on the spot, once or twice after a seek
  h.JE.jumpToLastPosition();
  assert.deepEqual([h.asked, h.video.currentTime, h.toasts], [['seek 600'], 900.2, ['toast_jumped_back {"time":"10:00"}']]);
  await advance(900); h.moved(600); h.at(600.1); // the server answers later than a player that moves by itself
  h.JE.jumpToLastPosition();
  assert.deepEqual([h.asked, h.toasts.at(-1)], [['seek 600'], 'toast_no_last_position ""'], 'the jump back itself is not a jump to go back from');
});

test('group: speed, holding for 2x and frame steps say that they are not for a group, and change nothing', async t => {
  const h = page(t, { settings: { longPress2xEnabled: true } });
  h.JE.adjustPlaybackSpeed('increase'); h.JE.adjustPlaybackSpeed('decrease');
  assert.deepEqual([h.video.playbackRate, h.toasts], [1, ['toast_not_in_group ""', 'toast_not_in_group ""']]);
  await h.JE.frameStep('forward');
  assert.deepEqual([h.video.currentTime, h.own, h.asked, h.toasts.length], [0, [], [], 3]);
  h.JE.handleLongPressDown({ button: 0, clientX: 1, clientY: 1, target: h.video, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} });
  await advance(600);
  assert.deepEqual([h.video.playbackRate, h.toasts.length], [1, 4]);
});

test('group: another tab does not pause the own player, which would then be behind the group', t => {
  const h = page(t, { settings: { autoPauseEnabled: true, autoResumeEnabled: true } }); h.JE.initializeEnhancedScript();
  h.tab(true); h.tab(false);
  assert.deepEqual([h.own, h.asked], [[], []]);
});

test('group: resuming from the pause screen resumes everybody', async t => {
  const h = page(t, { settings: { pauseScreenEnabled: true, pauseScreenDelaySeconds: 0 } });
  h.JE.initializePauseScreen(); const screen = h.JE.pauseScreenInstance; screen.currentVideo = h.video; h.stop();
  screen.showOverlay(); h.document.dispatchEvent(new h.window.KeyboardEvent('keydown', { code: 'Space', bubbles: true, cancelable: true }));
  assert.deepEqual([h.asked, h.own], [['play'], []]);
  screen.showOverlay(); screen.overlay.click(); await advance(600);
  assert.deepEqual([h.asked, h.own], [['play', 'play'], []]);
});

test('outside a group, and after leaving one, everything moves the own player as before', async t => {
  for (const left of [false, true]) {
    const h = page(t, { group: left, settings: { autoSkipIntro: true, autoPauseEnabled: true, pauseScreenEnabled: true } });
    if (left) { h.video.currentTime = 12; h.JE.skipIntroOutro(); await settle(); assert.deepEqual(h.asked.splice(0), ['seek 20']); h.manager.syncPlayEnabled = false; }
    h.JE.initializeEnhancedScript(); h.JE.initializeAutoSkipObserver(); await settle();
    h.at(9.9); h.at(10.1); assert.equal(h.video.currentTime, 20);
    h.video.currentTime = 12; h.JE.skipIntroOutro(); await settle(); assert.equal(h.video.currentTime, 20);
    h.JE.adjustPlaybackSpeed('increase'); assert.equal(h.video.playbackRate, 1.25);
    h.tab(true); assert.deepEqual(h.own, ['pause']);
    h.JE.initializePauseScreen(); const screen = h.JE.pauseScreenInstance; screen.currentVideo = h.video; screen.showOverlay();
    h.document.dispatchEvent(new h.window.KeyboardEvent('keydown', { code: 'Space', bubbles: true, cancelable: true }));
    assert.deepEqual([h.own, h.asked], [['pause', 'play'], []]);
  }
});

test('playing and seeking outside a group never look for Jellyfin\'s player; the first control does, once', async t => {
  const h = page(t, { group: false, settings: { autoSkipIntro: true } }); let looks = 0; const { push } = h.window.webpackChunk;
  h.window.webpackChunk.push = chunk => { looks++; push(chunk); };
  h.JE.attachSeekTracker(h.video); h.JE.initializeAutoSkipObserver(); await settle();
  for (let s = 0; s < 9; s++) h.at(s); h.moved(300); h.at(300);
  assert.equal(looks, 0);
  h.JE.jumpToLastPosition(); h.video.currentTime = 12; h.JE.skipIntroOutro(); await settle();
  assert.deepEqual([looks, h.video.currentTime], [1, 20]);
});
