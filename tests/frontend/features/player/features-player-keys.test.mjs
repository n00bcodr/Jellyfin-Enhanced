// The keys of the player act in the task of the press. What plays in the page is known in the page: before, each press asked
// the server what this device plays (it is told some seconds late), and then had the server tell the page to change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../../helpers/harness.mjs';
import { playbackManager } from '../../helpers/watch-group.mjs';

const ITEM = 'a'.repeat(32), NEXT = 'b'.repeat(32), INTRO = { Id: 'intro', Type: 'Intro', StartTicks: 10e7, EndTicks: 20e7 };
const track = (Type, Index, more = {}) => ({ Type, Index, DisplayTitle: `${Type} ${Index}`, ...more });
const film = (MediaStreams, Id = ITEM) => ({ item: { Id, RunTimeTicks: 1200e7 }, source: { Id: `file-${Id}`, MediaStreams }, audio: 1, subtitle: -1 });

/** The player page. The server answers nothing unless `answers` says so; `requests` is what it was asked. */
function page(t, { plays, answers = () => new Promise(() => {}), source = 'blob:http://jellyfin.test/1', keys = true, tv = false, open = true } = {}) {
  const requests = [], toasts = [], resets = [];
  const h = createHarness({
    url: 'http://jellyfin.test/web/index.html#/video', html: '<div class="videoPlayerContainer"><video></video></div>',
    JE: {
      currentSettings: {}, state: {}, internals: {}, pluginConfig: {}, isVideoPage: () => open, toast: text => toasts.push(text),
      t: (key, args) => `${key} ${Object.values(args ?? {}).join()}`.trim(), escapeHtml: text => text.replaceAll('<', '&lt;'), icons: { wrapEmoji: String }, icon: () => '', IconName: {},
      helpers: { onBodyMutation: () => ({ unsubscribe() {} }) },
      core: { navigation: { onNavigate: run => { resets.push(run); return () => {}; } }, ui: { isTvLayout: () => tv }, dom: { waitForElement: async () => null } },
    },
    apiClient: { deviceId: () => 'device', getUrl: path => `http://jellyfin.test${path}`,
      ajax: request => { requests.push(`${request.type} ${new URL(request.url).pathname}`); return answers(request); },
      getItem: (user, id) => { requests.push(`item ${id}`); return answers({ url: id }); } },
  });
  t.after(() => h.close());
  let now = 0, id = 0; const jobs = new Map();
  h.window.setTimeout = (run, wait = 0) => { jobs.set(++id, { run, at: now + wait }); return id; };
  h.window.clearTimeout = timer => jobs.delete(timer);
  h.window.performance.now = () => now;
  h.window.PointerEvent ??= h.window.MouseEvent; // jsdom has none
  h.window.matchMedia = query => ({ matches: keys && query.includes('fine') });
  const jellyfin = playbackManager(h, { group: false, plays }), video = h.document.querySelector('video');
  Object.defineProperty(video, 'currentSrc', { configurable: true, get: () => source }); Object.defineProperty(video, 'duration', { value: 1200 });
  let paused = true; Object.defineProperty(video, 'paused', { get: () => paused });
  h.load('enhanced/player/playback.js'); h.load('enhanced/player/now-playing.js');
  return { ...h, ...jellyfin, video, requests, toasts, leave: () => resets.forEach(run => run()), arrive: () => { open = true; paused = false; resets.forEach(run => run()); }, plays: source_ => { source = source_; video.dispatchEvent(new h.window.Event('playing')); },
    async wait(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...jobs].filter(([, job]) => job.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        jobs.delete(next[0]); now = next[1].at; next[1].run(); await new Promise(setImmediate);
      }
      now = end; await new Promise(setImmediate);
    } };
}

test('subtitle key: the track is named and shown in the task of the press, and the server is asked nothing', t => {
  const plays = film([track('Video', 0), track('Audio', 1), track('Subtitle', 2, { IsExternal: true, DeliveryMethod: 'External' }), track('Subtitle', 4, { DisplayTitle: '<b>', DeliveryMethod: 'External' })]);
  const h = page(t, { plays });
  for (const expected of [2, 4, -1]) { h.JE.cycleSubtitleTrack(); assert.equal(plays.subtitle, expected); }
  assert.deepEqual(h.toasts, ['toast_subtitle Subtitle 2', 'toast_subtitle &lt;b>', 'toast_subtitle Off']);
  assert.deepEqual([h.asked, h.requests], [['subtitle 2', 'subtitle 4', 'subtitle -1'], []]);
});

test('track keys: a change that needs a new stream is made once, for the last of several quick presses', async t => {
  const plays = { ...film([track('Audio', 1), track('Audio', 2), track('Audio', 3), track('Subtitle', 4), track('Subtitle', 5)]), method: 'Transcode' };
  const h = page(t, { plays });
  h.JE.cycleAudioTrack(); await h.wait(100); h.JE.cycleAudioTrack(); h.JE.cycleSubtitleTrack();
  assert.deepEqual(h.toasts, ['toast_audio Audio 2', 'toast_audio Audio 3', 'toast_subtitle Subtitle 4'], 'each press is answered');
  assert.deepEqual(h.asked, []);
  await h.wait(300);
  assert.deepEqual(h.asked, ['audio 3', 'subtitle 4']);
  h.JE.cycleAudioTrack(); h.JE.cycleAudioTrack(); h.JE.cycleAudioTrack(); await h.wait(300);
  assert.deepEqual(h.asked, ['audio 3', 'subtitle 4'], 'once around is no change');
  assert.deepEqual(h.requests, []);
});

test('track keys: a press goes on from the track chosen, not from the one the player still has', async t => {
  const plays = { ...film([track('Audio', 1), track('Audio', 2), track('Audio', 3)]), ownAudio: true }, h = page(t, { plays });
  // The player takes the track up a moment later.
  h.manager.setAudioStreamIndex = index => h.asked.push(`audio ${index}`);
  h.JE.cycleAudioTrack(); h.JE.cycleAudioTrack();
  assert.deepEqual(h.asked, ['audio 2', 'audio 3']);
  await h.wait(2000);
  h.JE.cycleAudioTrack();
  assert.equal(h.asked.at(-1), 'audio 2', 'never taken up: from what is heard');
});

test('track keys: a choice that waits is not made for the next episode, nor after leaving the player', async t => {
  const plays = { ...film([track('Audio', 1), track('Audio', 2)]), method: 'Transcode' }, h = page(t, { plays });
  h.JE.cycleAudioTrack();
  Object.assign(plays, film([track('Audio', 1), track('Audio', 2)], NEXT));
  await h.wait(300);
  assert.deepEqual(h.asked, []);
  h.JE.cycleAudioTrack(); h.leave(); await h.wait(300);
  assert.deepEqual(h.asked, []);
  h.JE.cycleAudioTrack(); await h.wait(300);
  assert.deepEqual(h.asked, ['audio 2']);
});

test('track keys: a film without subtitles says so; one with a single sound track names it and changes nothing', async t => {
  const h = page(t, { plays: film([track('Video', 0), track('Audio', 1)]) });
  h.JE.cycleSubtitleTrack(); h.JE.turnSubtitlesOff(); h.JE.cycleAudioTrack(); await h.wait(1000);
  assert.deepEqual([h.toasts, h.asked, h.requests], [['toast_no_subtitles_found', 'toast_no_subtitles_found', 'toast_audio Audio 1'], [], []]);
});

// Upstream 0a221cbc: Turn Subtitles Off, a shortcut of its own beside the one that goes from track to track.
test('subtitle off key: Off is chosen from whichever track shows, and the next track key goes on from there', async t => {
  const plays = { ...film([track('Audio', 1), track('Subtitle', 2, { DeliveryMethod: 'External' }), track('Subtitle', 4, { DeliveryMethod: 'External' })]), subtitle: 2 }, h = page(t, { plays });
  h.JE.turnSubtitlesOff(); assert.equal(plays.subtitle, -1);
  h.JE.turnSubtitlesOff();
  h.JE.cycleSubtitleTrack(); assert.equal(plays.subtitle, 2);
  await h.wait(2000);
  assert.deepEqual([h.asked, h.toasts, h.requests], [['subtitle -1', 'subtitle 2'], ['toast_subtitle Off', 'toast_subtitle Off', 'toast_subtitle Subtitle 2'], []]);
});

test('subtitle off key: a track that waits for its new stream is not chosen any more', async t => {
  const plays = { ...film([track('Audio', 1), track('Subtitle', 4), track('Subtitle', 5)]), method: 'Transcode' }, h = page(t, { plays });
  h.JE.cycleSubtitleTrack(); h.JE.turnSubtitlesOff(); await h.wait(300);
  assert.deepEqual(h.asked, [], 'they were off, and stay off');
  plays.subtitle = 5; await h.wait(2000);
  h.JE.turnSubtitlesOff(); await h.wait(300);
  assert.deepEqual(h.asked, ['subtitle -1'], 'one drawn into the picture goes too');
});

test('track keys: when the page steers another device, the server is asked as before', async t => {
  const plays = { ...film([track('Audio', 1), track('Audio', 2)]), player: { isLocalPlayer: false } }, h = page(t, { plays });
  h.JE.cycleAudioTrack(); await h.wait(0);
  assert.deepEqual([h.asked, [...new Set(h.requests)]], [[], ['GET /Sessions']]);
});

test('frame step: the picture moves in the task of the press, by the rate the page knows', t => {
  const h = page(t, { plays: film([track('Video', 0, { RealFrameRate: 25 })]) });
  h.video.currentTime = 10;
  void h.JE.frameStep('forward');
  assert.equal(h.video.currentTime, 10.04);
  void h.JE.frameStep('back');
  assert.equal(h.video.currentTime, 10);
  assert.deepEqual(h.requests, []);
});

test('frame step: while the next episode loads, its rate is not used for the picture still shown', async t => {
  const h = page(t, { plays: film([track('Video', 0, { RealFrameRate: 25 })], NEXT), source: `http://jellyfin.test/Videos/${ITEM}/stream.mp4` });
  void h.JE.frameStep('forward'); await h.wait(0);
  assert.deepEqual([h.video.currentTime, h.requests], [0, [`item ${ITEM}`]]);
});

test('skip key: its segments are there before it is pressed, asked for once, a moment after the start', async t => {
  const h = page(t, { plays: film([]), answers: async () => ({ Items: [INTRO] }) });
  h.plays('blob:http://jellyfin.test/1'); await h.wait(1900);
  assert.deepEqual(h.requests, [], 'the start of the video is left alone');
  h.plays('blob:http://jellyfin.test/1'); await h.wait(100);
  assert.deepEqual(h.requests, [`GET /MediaSegments/${ITEM}`]);
  h.video.currentTime = 12; h.JE.skipIntroOutro();
  assert.deepEqual([h.video.currentTime, h.toasts], [20, ['toast_skipped_intro']]);
  // Old ones serve the press; the server is asked behind it.
  await h.wait(11 * 60_000);
  h.video.currentTime = 12; h.JE.skipIntroOutro();
  assert.equal(h.video.currentTime, 20);
  assert.equal(h.requests.length, 2);
  await h.wait(0); h.video.currentTime = 12; h.JE.skipIntroOutro();
  assert.equal(h.requests.length, 2);
});

test('skip key: pressed before the segments are there, it takes the skip button that is shown and does not wait', async t => {
  const pending = deferred(), h = page(t, { plays: film([]), answers: () => pending.promise });
  h.document.body.insertAdjacentHTML('beforeend', '<button class="skip-button emby-button">Skip Intro</button>');
  let clicks = 0; h.document.querySelector('.skip-button').addEventListener('click', () => clicks++);
  h.JE.skipIntroOutro();
  assert.deepEqual([clicks, h.toasts], [1, ['toast_skipped_intro']]);
  h.document.querySelector('.skip-button').remove();
  h.video.currentTime = 12; h.JE.skipIntroOutro(); h.JE.skipIntroOutro(); await h.wait(0);
  assert.equal(h.requests.length, 1, 'one question for all presses');
  pending.resolve({ Items: [INTRO] }); await h.wait(0);
  assert.equal(h.video.currentTime, 20);
});

test('read ahead: a title started from its beginning plays before Jellyfin opens the player page, and is read all the same', async t => {
  const h = page(t, { plays: film([]), answers: async () => ({ Items: [INTRO] }), open: false });
  h.plays('blob:http://jellyfin.test/1'); await h.wait(50); h.arrive(); await h.wait(0); await h.wait(2000);
  assert.deepEqual(h.requests, [`GET /MediaSegments/${ITEM}`]);
});

test('skip key: when the server does not answer, it says so and not that there is nothing to skip', async t => {
  const h = page(t, { plays: film([]), answers: async () => { throw new Error('503'); } });
  h.JE.skipIntroOutro(); await h.wait(0);
  assert.deepEqual(h.toasts, ['toast_skip_no_answer']);
});

test('the title of an HLS film: the page names it; a television asks the server and does not go through Jellyfin\'s modules for it', async t => {
  const session = [{ DeviceId: 'device', NowPlayingItem: { Id: ITEM, RunTimeTicks: 1200e7 } }];
  const named = async options => {
    const h = page(t, { plays: film([]), answers: async () => session, ...options });
    return [await h.JE.internals.nowPlaying.resolveItemId(h.video), h.requests, h.found.times > 0];
  };
  assert.deepEqual(await named({}), [ITEM, [], true]);
  assert.deepEqual(await named({ tv: true }), [ITEM, ['GET /Sessions'], false]);
});

for (const [what, options] of [['a phone', { keys: false }], ['a television', { tv: true }]]) test(`read ahead: ${what} has none of these keys and asks for nothing`, async t => {
  const h = page(t, { plays: film([]), ...options });
  h.plays('blob:http://jellyfin.test/1'); await h.wait(10_000);
  assert.deepEqual([h.requests, h.found.times], [[], 0]);
});
