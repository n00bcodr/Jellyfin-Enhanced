// What the player's shortcuts and OSD additions take for the playing item, and which OSD page they read.
// jellyfin-web plays on #/video, which names no item: a direct stream names it in its URL
// (/Videos/{id}/stream), an hls.js stream (blob:) only through this device's server session.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';
import { advance, settle, until } from '../../helpers/runtime/clock.mjs';

const A = 'a'.repeat(32), B = 'b'.repeat(32);
const stream = (id, query = 'Static=true') => `http://jellyfin.test/Videos/${id}/stream.mp4?${query}`;
const BLOB = 'blob:http://jellyfin.test/1';

/** The player on #/video. `x.source(url)` swaps the element's stream as jellyfin-web does for the next item. */
function player(t, { source = '', sessionItem = null, items = {}, segments = [], html = '' } = {}) {
  const toasts = [], requests = [], mutations = new Map(), navigations = [];
  const h = createHarness({
    url: 'http://jellyfin.test/web/index.html#/video',
    html: `<div class="videoPlayerContainer"><video></video></div>${html}`,
    JE: {
      currentSettings: {}, state: {}, internals: {}, pluginConfig: {}, isVideoPage: () => true, toast: text => toasts.push(text),
      t: (key, args) => (args ? `${key}:${JSON.stringify(args)}` : key), escapeHtml: String,
      helpers: { onBodyMutation: (name, run) => { mutations.set(name, run); return { unsubscribe() {} }; } },
      core: { navigation: { onNavigate: run => { navigations.push(run); return () => {}; } }, ui: { isTvLayout: () => false } },
    },
    apiClient: {
      deviceId: () => 'device',
      getUrl: (path, query) => `http://jellyfin.test${path}${query ? `?${new URLSearchParams(query)}` : ''}`,
      getItem: async (_user, id) => { requests.push(`item ${id}`); if (!items[id]) throw new Error('404'); return items[id]; },
      ajax: async request => {
        const path = new URL(request.url).pathname;
        requests.push(path);
        // (This device has no open socket: the server names it among those of a device, not among those somebody may control.)
        if (path === '/Sessions') return sessionItem && new URL(request.url).searchParams.get('DeviceId') === 'device' ? [{ DeviceId: 'device', NowPlayingItem: { Id: sessionItem, RunTimeTicks: 1200 * 1e7 } }] : [];
        if (path.startsWith('/MediaSegments/')) return { Items: segments };
        throw new Error(`Unexpected request: ${request.url}`);
      },
    },
  });
  t.after(() => h.close());
  if (!h.window.PointerEvent) h.window.PointerEvent = h.window.MouseEvent;
  const video = h.document.querySelector('video');
  let currentSrc = source;
  Object.defineProperty(video, 'currentSrc', { get: () => currentSrc });
  Object.defineProperty(video, 'duration', { value: 1200 });
  const fire = type => video.dispatchEvent(new h.window.Event(type));
  h.load('enhanced/player/playback.js'); h.load('enhanced/player/now-playing.js');
  return { ...h, video, fire, toasts, requests, mutations, source(url) { fire('emptied'); currentSrc = url; fire('loadstart'); } };
}
const withFps = fps => ({ MediaSources: [{ MediaStreams: [{ Type: 'Video', RealFrameRate: fps }] }] });
const overlay = h => h.document.querySelector('[data-je-frame-overlay]')?.textContent;

test('frame step on #/video uses the frame rate of the item the stream URL names', async t => {
  const h = player(t, { source: stream(A), items: { [A]: withFps(50) } });
  await h.JE.frameStep('forward');
  assert.equal(h.video.currentTime, 1 / 50);
  assert.match(overlay(h), /"fps":"50"/);
  assert.deepEqual(h.toasts, []);
});
test('frame step on an HLS stream asks this device\'s session for the item, once per stream', async t => {
  const h = player(t, { source: BLOB, sessionItem: A, items: { [A]: withFps(25) } });
  await Promise.all([h.JE.frameStep('forward'), h.JE.frameStep('forward')]);
  await h.JE.frameStep('forward');
  assert.ok(Math.abs(h.video.currentTime - 3 / 25) < 1e-9, String(h.video.currentTime));
  assert.deepEqual(h.requests, ['/Sessions', `item ${A}`]);
});
test('frame step says once that it assumes a frame rate when nothing names the playing item', async t => {
  const h = player(t, { source: BLOB });
  await h.JE.frameStep('forward'); await h.JE.frameStep('forward');
  assert.deepEqual(h.toasts, ['toast_frame_step_fps_fallback:{"fps":24}']);
  assert.equal(h.video.currentTime, 2 / 24);
});

/** Plays at `from`, then seeks to `to`: the position Jump to Last Position returns to is `from`. */
function seek(h, from, to) { h.video.currentTime = from; h.fire('timeupdate'); h.video.currentTime = to; h.fire('seeking'); }
test('Jump to Last Position never sends the next episode to a position of the previous one', t => {
  for (const [first, next] of [[stream(A), stream(B)], [BLOB, 'blob:http://jellyfin.test/2']]) {
    const h = player(t, { source: first });
    h.JE.attachSeekTracker(h.video); seek(h, 600, 900);
    h.source(next); h.video.currentTime = 30; h.fire('seeking'); // the next episode's resume seek
    h.JE.jumpToLastPosition();
    assert.equal(h.video.currentTime, 30);
    assert.deepEqual(h.toasts, ['{{icon:rewind}} No previous position saved']);
  }
});
test('Jump to Last Position survives a stream restart of the same item', t => {
  const h = player(t, { source: stream(A) });
  h.JE.attachSeekTracker(h.video); seek(h, 600, 900); h.fire('timeupdate');
  h.source(stream(A, 'AudioStreamIndex=2'));
  seek(h, 0.2, 900.5); h.fire('seeking'); h.fire('timeupdate'); // the player resumes where the old stream was
  h.JE.jumpToLastPosition();
  assert.equal(h.video.currentTime, 600);
});
test('Jump to Last Position survives another quality or audio track of an HLS stream, which names no item', t => {
  // Jellyfin writes the running time in the digits of the language, here Persian.
  for (const duration of ['20:00', '\u06f2\u06f0:\u06f0\u06f0']) {
    const h = player(t, { source: BLOB, html: osdPage(A, false, duration) });
    h.JE.attachSeekTracker(h.video); seek(h, 600, 900); h.fire('timeupdate');
    h.source('blob:http://jellyfin.test/2');
    seek(h, 0.2, 900.5); h.fire('seeking'); h.fire('timeupdate');
    h.JE.jumpToLastPosition();
    assert.equal(h.video.currentTime, 600, duration);
  }
});
test('Jump to Last Position forgets the previous episode of an HLS stream also when the OSD names the next one a moment late', t => {
  for (const late of ['before the resume seek', 'after it', 'after playing on']) {
    const h = player(t, { source: BLOB, html: osdPage(A, false) }), named = () => { h.document.querySelector('.btnUserRating').dataset.id = B; };
    h.JE.attachSeekTracker(h.video); seek(h, 600, 900); h.fire('timeupdate');
    h.source('blob:http://jellyfin.test/2');
    if (late === 'before the resume seek') named();
    h.video.currentTime = 30; h.fire('seeking');
    if (late === 'after it') named();
    h.video.currentTime = 31; h.fire('timeupdate');
    if (late === 'after playing on') named();
    h.JE.jumpToLastPosition();
    assert.equal(h.video.currentTime, 31, late);
    assert.deepEqual(h.toasts, ['{{icon:rewind}} No previous position saved']);
    h.fire('timeupdate'); seek(h, 40, 300);
    h.JE.jumpToLastPosition();
    assert.equal(h.video.currentTime, 40, `${late}: its own seeks count`);
  }
});
// What jellyfin-web's emby-slider puts on the bar of a stream without a length.
const ENDLESS = '<div class="mdl-slider-background-lower mdl-slider-background-lower-clear"></div>';
test('Jump to Last Position forgets the previous stream of live TV, whose next one counts from zero again', async t => {
  // The controls name the channel. Its running time is empty with a programme in the guide, else it grows with the stream.
  // A TV plays the stream itself (native HLS), whose address names the channel.
  for (const [duration, first, next] of [['', BLOB, 'blob:http://jellyfin.test/2'], ['14:40', BLOB, 'blob:http://jellyfin.test/2'], ['14:40', stream(A), stream(A, 'AudioStreamIndex=2')]]) {
    const h = player(t, { source: first, html: osdPage(A, false, duration, ENDLESS) });
    h.JE.attachSeekTracker(h.video); seek(h, 870, 840); h.fire('timeupdate');
    h.JE.jumpToLastPosition();
    assert.equal(h.video.currentTime, 870, 'within one stream it works');
    await advance(500); h.fire('timeupdate'); seek(h, 875, 845); h.fire('timeupdate');
    h.source(next); // another quality or audio track
    h.video.currentTime = 5; h.fire('timeupdate');
    h.JE.jumpToLastPosition();
    assert.equal(h.video.currentTime, 5, `running time ${duration || 'empty'}`);
    assert.equal(h.toasts.at(-1), '{{icon:rewind}} No previous position saved');
  }
});
test('Jump to Last Position forgets the film when a channel starts in the same player', t => {
  const h = player(t, { source: BLOB, html: osdPage(A, false) });
  h.JE.attachSeekTracker(h.video); seek(h, 600, 900); h.fire('timeupdate');
  h.source('blob:http://jellyfin.test/2');
  h.document.querySelector('.btnUserRating').dataset.id = B; // the controls follow a moment later
  h.document.querySelector('.osdDurationText').textContent = '';
  h.document.querySelector('.videoOsdBottom').insertAdjacentHTML('beforeend', ENDLESS);
  h.video.currentTime = 5; h.fire('timeupdate');
  h.JE.jumpToLastPosition();
  assert.equal(h.video.currentTime, 5);
  assert.deepEqual(h.toasts, ['{{icon:rewind}} No previous position saved']);
});
test('Jump to Last Position forgets an item that nothing named when another one starts in the same player', t => {
  // The controls have no rating button for an item without user data, and an HLS stream names none; the film after it is played directly.
  const h = player(t, { source: BLOB, html: osdPage(A, false) });
  h.document.querySelector('.btnUserRating').remove();
  h.JE.attachSeekTracker(h.video); seek(h, 600, 900); h.fire('timeupdate');
  h.source(stream(B)); h.video.currentTime = 5; h.fire('timeupdate');
  h.JE.jumpToLastPosition();
  assert.equal(h.video.currentTime, 5);
  assert.deepEqual(h.toasts, ['{{icon:rewind}} No previous position saved']);
});
test('Jump to Last Position waits while a stream that names no item loads: it can be the next episode', t => {
  const h = player(t, { source: BLOB, html: osdPage(A, false) });
  h.JE.attachSeekTracker(h.video); seek(h, 600, 900); h.fire('timeupdate');
  h.source('blob:http://jellyfin.test/2'); h.video.currentTime = 0;
  h.JE.jumpToLastPosition();
  assert.equal(h.video.currentTime, 0);
  assert.deepEqual(h.toasts, ['{{icon:rewind}} No previous position saved']);
  // It was the same item after all: the position is still there.
  h.video.currentTime = 900; h.fire('seeking'); h.fire('timeupdate');
  h.JE.jumpToLastPosition();
  assert.equal(h.video.currentTime, 600);
});
test('Jump to Last Position returns from a seek that restarts the stream, and follows playback after a restart', t => {
  const h = player(t, { source: stream(A) });
  h.JE.attachSeekTracker(h.video); h.video.currentTime = 600; h.fire('timeupdate');
  h.source(stream(A, 'StartTimeTicks=9')); seek(h, 0.2, 900); // a seek while transcoding
  h.JE.jumpToLastPosition();
  assert.equal(h.video.currentTime, 600);
  const again = player(t, { source: stream(A) });
  again.JE.attachSeekTracker(again.video); again.video.currentTime = 1190; again.fire('timeupdate');
  again.source(stream(A)); seek(again, 300, 700); // repeated from its start, without a resume seek
  again.JE.jumpToLastPosition();
  assert.equal(again.video.currentTime, 300);
});

const intro = [{ Type: 'Intro', StartTicks: 10 * 1e7, EndTicks: 90 * 1e7 }];
test('Skip Intro/Outro finds the segments of an HLS stream through this device\'s session', async t => {
  const h = player(t, { source: BLOB, sessionItem: A, segments: intro });
  h.video.currentTime = 20; h.JE.skipIntroOutro();
  await until(() => h.toasts.length, 'the shortcut answered');
  assert.equal(h.video.currentTime, 90);
  assert.deepEqual(h.requests, ['/Sessions', `/MediaSegments/${A}`]);
});
test('Skip Intro/Outro on an HLS stream does nothing once the stream has changed, and says so when no item is known', async t => {
  const moved = player(t, { source: BLOB, sessionItem: A, segments: intro });
  moved.video.currentTime = 20; moved.JE.skipIntroOutro(); moved.source('blob:http://jellyfin.test/2');
  await settle();
  assert.equal(moved.video.currentTime, 20); assert.deepEqual(moved.toasts, []);
  const unknown = player(t, { source: BLOB });
  unknown.JE.skipIntroOutro(); await settle();
  assert.deepEqual(unknown.toasts, ['toast_no_skip_button']);
});

/** jellyfin-web's subtitle sheet, titled with the same translated text as its button; an outside tap closes it. */
function subtitleSheets(h, title = 'Untertitel') {
  h.window.HTMLElement.prototype.getClientRects = () => [{}]; // jsdom lays nothing out
  h.document.querySelector('.btnSubtitles').addEventListener('click', () => {
    const container = h.document.createElement('div'); container.className = 'dialogContainer';
    container.innerHTML = `<div class="actionSheet"><h1 class="actionSheetTitle">${title}</h1><div class="actionSheetContent"></div></div>`;
    let down = false;
    container.addEventListener('mousedown', () => { down = true; });
    container.addEventListener('click', event => { if (down && event.target === container) container.remove(); });
    h.document.body.append(container);
  });
  h.JE.state.activeShortcuts = { SubtitleMenu: 'S' }; h.JE.keyCombo = event => event.key.toUpperCase();
  h.load('enhanced/events.js');
  return { press: () => h.JE.keyListener(new h.window.KeyboardEvent('keydown', { key: 's' })), open: () => h.document.querySelectorAll('.actionSheet').length };
}
const OSD_BUTTONS = '<div class="videoOsdBottom"><button class="btnSubtitles" title="Untertitel"></button></div>';
test('the Subtitle Menu shortcut closes the menu it opened in any language', t => {
  const h = player(t, { html: OSD_BUTTONS }), menu = subtitleSheets(h);
  menu.press(); assert.equal(menu.open(), 1);
  menu.press(); assert.equal(menu.open(), 0);
  menu.press(); assert.equal(menu.open(), 1);
});
test('the Subtitle Menu shortcut does not stack on another open menu', t => {
  const h = player(t, { html: OSD_BUTTONS }), menu = subtitleSheets(h);
  h.document.body.insertAdjacentHTML('beforeend', '<div class="dialogContainer"><div class="actionSheet"><h1 class="actionSheetTitle">Audio</h1><div class="actionSheetContent"></div></div></div>');
  menu.press(); assert.equal(menu.open(), 1);
  assert.equal(h.document.querySelector('.actionSheetTitle').textContent, 'Audio');
});

// jellyfin-web keeps three view slots: a hidden OSD of an earlier playback can sit before the one showing.
const osdPage = (id, hidden, duration = '20:00', slider = '') => `<div id="videoOsdPage" class="page${hidden ? ' hide' : ''}" data-of="${id[0]}"><div class="videoOsdBottom">
  <span class="osdPositionText"></span><span class="osdTimeText"></span><span class="osdDurationText">${duration}</span><div class="buttons focuscontainer-x"><button class="btnSubtitles" title="Subtitles"></button>
  <button class="btnUserRating" data-id="${id}"></button><button class="btnVideoOsdSettings"></button></div>${slider}</div></div>`;
const TWO_OSDS = osdPage(A, true) + osdPage(B, false);
const pageOf = element => element?.closest('#videoOsdPage')?.dataset.of;
test('player buttons go into the OSD that is showing, not into a hidden earlier one', t => {
  const h = player(t, { html: TWO_OSDS });
  h.window.matchMedia = () => ({ matches: true });
  h.JE.currentSettings = { jumpBackButtonEnabled: true, subtitleSyncButtonEnabled: true };
  h.load('enhanced/player/auto-skip.js');
  h.JE.addPlayerButtons(); h.JE.addPlayerButtons(); h.JE.addSubtitleSyncButton();
  assert.deepEqual([...h.document.querySelectorAll('#je-jump-back-button')].map(pageOf), ['b']);
  assert.deepEqual([...h.document.querySelectorAll('#je-subtitle-sync-btn')].map(pageOf), ['b']);
});
test('settings and track menus open from the OSD that is showing', t => {
  const h = player(t, { html: TWO_OSDS }), clicked = [];
  h.document.querySelectorAll('.btnVideoOsdSettings, .btnSubtitles').forEach(button => button.addEventListener('click', () => clicked.push(pageOf(button))));
  h.JE.openSettings(() => {}); h.JE.openTrackMenu('button.btnSubtitles', 'toast_no_subtitles_found');
  assert.deepEqual(clicked, ['b', 'b']);
});

/** The OSD rating with a controllable answer; `pass()` is one body mutation and the 200 ms pause after it. */
function rating(t, answer, html = osdPage(B, false), observed = false) {
  const h = player(t, { html }), asked = [];
  h.window.ApiClient.getUrl = (path, query) => `http://jellyfin.test${path}?${new URLSearchParams(query)}`;
  h.window.ApiClient.ajax = async request => {
    const url = new URL(request.url), id = url.searchParams.get('Ids');
    assert.deepEqual([url.pathname, url.searchParams.get('userId')], ['/Items', h.window.ApiClient.getCurrentUserId()]);
    asked.push(id); return answer(id, asked.length);
  };
  if (observed) { h.load('core/dom-observer.js'); Object.assign(h.JE.helpers, h.JE.core.dom); } // the real page observer in place of `pass()`
  h.load('enhanced/player/osd-rating.js'); h.JE.initializeOsdRating();
  return { ...h, asked, shown: () => h.document.querySelector('#je-osd-rating-container'), pass: async () => { h.mutations.get('osd-rating')(); await advance(250); } };
}
test('the OSD rating is of the item in the OSD that is showing', async t => {
  const h = rating(t, async () => ({ Items: [{ CommunityRating: 8 }] }), TWO_OSDS);
  await h.pass();
  assert.deepEqual(h.asked, [B]); assert.equal(pageOf(h.shown()), 'b');
});
test('the rating is asked for the moment the controls are there, not after a pause', async t => {
  const h = rating(t, async () => ({ Items: [{ CommunityRating: 8 }] }), '', true);
  h.document.body.insertAdjacentHTML('beforeend', osdPage(B, false)); await settle(); // no time passes
  assert.deepEqual(h.asked, [B]); assert.match(h.shown().textContent, /8\.0/);
  await advance(250);
  assert.equal(h.asked.length, 1);
});
test('a failed rating request is asked again after 30 seconds, not on every page change, and never kept as "no rating"', async t => {
  const h = rating(t, async (_id, call) => { if (call === 1) throw new Error('offline'); return { Items: [{ CommunityRating: 8 }] }; });
  await h.pass(); await h.pass(); await h.pass();
  assert.equal(h.asked.length, 1); assert.equal(h.shown(), null);
  await advance(30_000); await h.pass();
  assert.equal(h.asked.length, 2); assert.match(h.shown().textContent, /8\.0/);
});
test('a failed rating request is asked again while the video just plays: only the OSD clock changes', async t => {
  const h = rating(t, async (_id, call) => { if (call === 1) throw new Error('offline'); return { Items: [{ CommunityRating: 8 }] }; }, undefined, true);
  h.document.body.append(h.document.createElement('i')); await advance(1000);
  assert.equal(h.asked.length, 1);
  for (let second = 0; second < 31; second++) { h.document.querySelector('.osdPositionText').textContent = `0:${second}`; await advance(1000); }
  assert.equal(h.asked.length, 2); assert.match(h.shown().textContent, /8\.0/);
});
// Jellyfin 12.4 keeps the controls for the next episode: it writes the title as text and the new id onto the rating button.
test('the next episode in the same controls gets its own rating at once, also when nothing is added to the page', async t => {
  const h = rating(t, async id => ({ Items: [{ CommunityRating: id === B ? 8 : 6 }] }), undefined, true);
  h.document.body.append(h.document.createElement('i')); await advance(1000);
  assert.match(h.shown().textContent, /8\.0/);
  const next = async id => {
    h.document.querySelector('.osdPositionText').textContent = '0:01';
    const button = h.document.querySelector('.btnUserRating');
    if (id) button.setAttribute('data-id', id); else button.removeAttribute('data-id');
    await settle();
  };
  await next(A);
  assert.deepEqual(h.asked, [B, A]); assert.match(h.shown().textContent, /6\.0/);
  await next(B);
  assert.deepEqual(h.asked, [B, A], 'a title that was read is not read again'); assert.match(h.shown().textContent, /8\.0/);
  await next(null);
  assert.equal(h.shown(), null, 'a channel after it has no rating, and keeps none of the title before');
});
test('a hidden player page is not followed: only the controls that are showing', async t => {
  const h = rating(t, async () => ({ Items: [{ CommunityRating: 8 }] }), TWO_OSDS, true);
  h.document.body.append(h.document.createElement('i')); await advance(1000);
  assert.deepEqual(h.asked, [B]);
  h.document.querySelector('.btnUserRating').setAttribute('data-id', 'c'.repeat(32)); await advance(1000);
  assert.deepEqual(h.asked, [B]); assert.equal(pageOf(h.shown()), 'b');
});
test('a failed series rating is asked again too, and an item without a rating is asked for once', async t => {
  const h = rating(t, async (id, call) => { if (id === 'series' && call === 2) throw new Error('offline'); return { Items: [id === 'series' ? { CommunityRating: 7 } : { Type: 'Episode', SeriesId: 'series' }] }; });
  await h.pass(); await advance(30_000); await h.pass();
  assert.match(h.shown()?.textContent ?? '', /7\.0/);
  const none = rating(t, async () => ({ Items: [{ Type: 'Movie' }] }));
  await none.pass(); await advance(60_000); await none.pass();
  assert.equal(none.asked.length, 1);
});
