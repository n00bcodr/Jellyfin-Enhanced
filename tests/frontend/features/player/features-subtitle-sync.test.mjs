import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';
import { playbackManager } from '../../helpers/watch-group.mjs';
import { checkPhoneBack, pressEnter } from '../../helpers/window-keys.mjs';
import { until } from '../../helpers/runtime/clock.mjs';

// Subtitle sync (#1061, upstream 9d1d5e8f): client/src/features/player/subtitle-sync/ driven through its real
// entry points (the OSD button, JE.toggleSubtitleSync, the shortcut in events.js) with the real
// playback.js (JE.setSubtitleOffset, the own-session probe) and auto-skip.js (source parsing), which also
// installs it here: upstream's enhanced/player/subtitle-sync.js is not a component script of its own.

const TICKS = 10000000;
const ev = (start, end, text) => ({ Id: String(start), Text: text, StartPositionTicks: Math.round(start * TICKS), EndPositionTicks: Math.round(end * TICKS) });
const STREAM = {
  TrackEvents: [
    ev(22.981, 25.734, '<i>The outcome was never</i>\nin our favor, Gary.'),
    ev(26.359, 27.652, '[Gary] Cut it to me straight, HUE.'),
    ev(56.0, 58.0, 'You are really buttering me up\nwith fantastic news.'),
    ev(60.1, 61.0, "[HUE] I'm afraid, Gary,"),
    ev(64.0, 66.5, 'These tickets suck...\\Nright in the nosebleeds.'),
    ev(67.2, 69.0, '{\\an8}[theme music playing]'),
    ev(110.3, 111.0, 'Aah!')
  ]
};

/** JE.keyCombo as enhanced/config.js defines it. */
function keyCombo(e) {
  const key = e.key;
  const isLetter = /^[a-zA-Z]$/.test(key);
  const isShiftedSymbol = key.length === 1 && key !== ' ' && !isLetter;
  return (e.metaKey ? 'Meta+' : '') + (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') +
    (e.shiftKey && !isShiftedSymbol ? 'Shift+' : '') + (isLetter ? key.toUpperCase() : key);
}

/** Copies a value out of the page realm so deepEqual compares structure, not prototypes. */
const plain = v => JSON.parse(JSON.stringify(v));

const flush = async (n = 12) => { for (let i = 0; i < n; i++) await new Promise(done => setTimeout(done, 5)); };

/** Opens the dialog right after a subtitle change: it waits for jellyfin-web's next report. */
const openReported = async (h) => { h.JE.toggleSubtitleSync(); await flush(); h.report(); await flush(); };

/**
 * A player page with jellyfin-web's OSD buttons, its hidden subtitle sync control, a video at
 * `time` and (optionally) the cue track jellyfin-web fills.
 */
function setup(t, {
  enabled = true, playState = {}, nowPlaying = {}, stream = { Type: 'Subtitle', Index: 2, DisplayTitle: 'English - SRT', IsTextSubtitleStream: true },
  data = STREAM, cues = 'match', time = 64.98, slider = '0', before, renderer = 'cues', jf, src = '', getItem, pauseReports = true
} = {}) {
  const toasts = [];
  const requests = [];
  const offsets = [];
  let paused = false;
  // The server's view of this session: `before` until jellyfin-web reports again (it does on
  // pause, and every ten seconds: report()), then the current state with a newer check-in.
  const session = {
    Id: 'session-1', DeviceId: 'device-1', LastPlaybackCheckIn: '2026-11-15T01:00:02Z',
    NowPlayingItem: { Id: 'item1', MediaStreams: [], ...nowPlaying },
    PlayState: { IsPaused: true, SubtitleStreamIndex: 2, MediaSourceId: 'src1', ...playState }
  };
  // What the server holds: the state jellyfin-web last reported, not the live one.
  const snapshot = from => ({ ...from, NowPlayingItem: { ...from.NowPlayingItem }, PlayState: { ...from.PlayState } });
  let served = snapshot({ ...session, PlayState: { ...session.PlayState, ...(before || {}) } });
  let checkIns = 10;
  const report = () => { checkIns++; served = snapshot(session); };
  const ajaxCalls = [];
  let pageDocument = null;
  const JE = {
    currentSettings: { subtitleSyncButtonEnabled: enabled },
    t: key => key,
    toast: text => toasts.push(text),
    // The rewrite's toasts take markup (a string's icon), so the dialog escapes the offset it puts into one.
    escapeHtml: text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
    isVideoPage: () => true,
    keyCombo,
    state: { activeShortcuts: { SubtitleSync: 'Shift+S', SubtitleMenu: 'S' } },
    core: {
      api: { jf: jf || (async (path, opts) => { requests.push({ path, opts }); return structuredClone(data); }) },
      // Resolves with the first element matching, polling instead of observing.
      dom: {
        waitForElement: (selector, { predicate, timeout = 3000 } = {}) => new Promise(resolve => {
          const start = Date.now();
          const look = () => {
            const el = [...pageDocument.querySelectorAll(selector)].find(e => !predicate || predicate(e));
            if (el) resolve(el);
            else if (Date.now() - start > timeout) resolve(null);
            else setTimeout(look, 5);
          };
          look();
        })
      }
    }
  };
  const h = createHarness({
    html: `
      <div class="videoOsdBottom"><div class="buttons focuscontainer-x">
        <button class="btnSubtitles autoSize"></button><button class="btnAudio"></button><button class="btnVideoOsdSettings"></button>
      </div></div>
      <div class="videoPlayerContainer"><video></video></div>
      <div class="subtitleSync"><div class="subtitleSyncContainer hide">
        <div class="subtitleSyncTextField">0s</div>
        <input type="range" class="subtitleSyncSlider" step="0.1" min="-30" max="30" value="${slider}">
      </div></div>`,
    url: 'http://jellyfin.test/web/index.html#/video',
    JE,
    apiClient: {
      deviceId: () => 'device-1',
      getItem: getItem || (async (userId, id) => ({ Id: id, MediaSources: [{ Id: 'src1', MediaStreams: stream ? [stream] : [] }] })),
      getUrl: path => `http://jellyfin.test${path}`,
      ajax: async (req) => {
        ajaxCalls.push({ type: req.type || 'GET', url: String(req.url) });
        if (String(req.url).includes('/Sessions?')) {
          // (No open socket: the server names this device's session, but not among those somebody may control.)
          if (!String(req.url).includes('DeviceId=device-1')) return [];
          return [{ ...served, LastPlaybackCheckIn: `2026-11-15T01:00:${checkIns}Z` }];
        }
        if (req.type === 'POST') return {};
        throw new Error('unexpected ajax ' + req.url);
      }
    }
  });
  t.after(() => h.close());
  const { window, document } = h;
  pageDocument = document;
  window.HTMLElement.prototype.scrollIntoView = function () {};
  const video = document.querySelector('video');
  Object.defineProperty(video, 'paused', { get: () => paused });
  Object.defineProperty(video, 'currentSrc', { get: () => src });
  // jellyfin-web reports its state, with the position it paused at, when playback pauses.
  video.pause = () => {
    paused = true;
    const start = /StartTimeTicks=(\d+)/.exec(src);
    session.PlayState.PositionTicks = Math.round(video.currentTime * TICKS) + (start ? Number(start[1]) : 0);
    if (pauseReports) report();
  };
  video.play = () => { paused = false; return Promise.resolve(); };
  video.currentTime = time;
  // Its first picture came long ago; before that a browser's list of what was played is empty.
  const played = { length: 1 };
  Object.defineProperty(video, 'played', { get: () => played });

  const listeners = [];
  const tracks = [];
  if (renderer === 'cues') {
    const cueList = cues === 'match'
      ? STREAM.TrackEvents.map(e => ({ startTime: e.StartPositionTicks / TICKS - Number(slider), text: e.Text.replace(/\\N/g, '\n').replace(/\{\\[^}]*\}/g, '') }))
      : cues;
    tracks.push({ label: 'manualTrack', mode: 'showing', cues: cueList });
  } else if (renderer === 'ass') {
    const parent = document.createElement('div');
    parent.className = 'libassjs-canvas-parent';
    video.parentElement.append(parent);
  }
  Object.defineProperty(video, 'textTracks', { value: Object.assign(tracks, { addEventListener: (n, fn) => listeners.push(fn), removeEventListener() {} }) });
  const sliderEl = document.querySelector('.subtitleSyncSlider');
  sliderEl.updateOffset = function (v) { offsets.push(v); this.value = String(v); };
  h.load('enhanced/player/playback.js');
  h.load('enhanced/player/auto-skip.js');
  const api = h.JE.internals.subtitleSync;
  Object.assign(api.timeouts, { sessionWait: 300, sessionPoll: 10, lookup: 100 });
  const overlay = () => document.getElementById('je-subtitle-sync');
  const text = sel => overlay()?.querySelector(sel)?.textContent;
  const rows = () => [...overlay().querySelectorAll('.je-subsync-row')];
  const row = startText => rows().find(r => r.textContent.includes(startText));
  return { ...h, api, video, tracks, listeners, session, toasts, requests, offsets, ajaxCalls, overlay, text, rows, row, sliderEl, played, isPaused: () => paused, setPaused: v => { paused = v; }, report, trackListChanged: () => listeners.forEach(fn => fn()) };
}

// ── Pure helpers ──────────────────────────────────────────────────────────────────────────

test('subtitle lines lose ASS overrides and HTML tags, keep line breaks', t => {
  const { api } = setup(t);
  assert.equal(api.cleanLineText('{\\an8}<i>Hello</i>\\Nthere  you\\hare'), 'Hello\nthere you are');
  assert.equal(api.cleanLineText('<font color="#ff0">Loud</font>\r\n  \n quiet '), 'Loud\nquiet');
  assert.equal(api.cleanLineText('I <3 you & a < b'), 'I <3 you & a < b');
  assert.equal(api.cleanLineText('<<i>script>alert(1)<</i>/script>'), 'alert(1)');
  assert.equal(api.cleanLineText(null), '');
});

test('track events become sorted lines in seconds, empty and broken events skipped', t => {
  const { api } = setup(t);
  const lines = api.parseTrackEvents({ TrackEvents: [ev(5, 6, 'second'), ev(1, 2, 'first'), ev(3, 4, '{\\an8}'), { Text: 'no start' }, null, ev(7, 6, 'bad end')] });
  assert.deepEqual(plain(lines.map(l => [l.index, l.start, l.text])), [[0, 1, 'first'], [1, 5, 'second'], [2, 7, 'bad end']]);
  assert.equal(lines[2].end, 7);
  assert.deepEqual(plain(api.parseTrackEvents({})), []);
  assert.deepEqual(plain(api.parseTrackEvents(null)), []);
});

test('search matches every word, ignoring case, accents and punctuation', t => {
  const { api } = setup(t);
  const lines = api.parseTrackEvents({ TrackEvents: [ev(1, 2, "Don't go, Gary!"), ev(2, 3, 'Café crème'), ev(3, 4, 'Gary goes home'), ev(4, 5, '東京へ行く')] });
  const find = q => plain(api.filterLines(lines, q).map(l => l.text));
  assert.deepEqual(find('dont'), ["Don't go, Gary!"]);
  assert.deepEqual(find("DON'T gary"), ["Don't go, Gary!"]);
  assert.deepEqual(find('cafe CREME'), ['Café crème']);
  assert.deepEqual(find('gary go'), ["Don't go, Gary!", 'Gary goes home']);
  assert.deepEqual(find('東京'), ['東京へ行く']);
  assert.deepEqual(find('   '), plain(lines.map(l => l.text)));
  assert.deepEqual(find('nothing here'), []);
});

test('sync offset is line start minus the moment heard, on the 0.1 s step and within ±30 s', t => {
  const { api } = setup(t);
  // jellyfin-web shows a line at start - offset: a line heard 6.3 s after its start needs -6.3.
  assert.equal(api.syncOffsetFor(56.0, 62.3), -6.3);
  assert.equal(api.syncOffsetFor(64.04, 62.0), 2);
  assert.equal(api.syncOffsetFor(10, 10.04), 0);
  assert.ok(Object.is(api.roundOffset(-0.04), 0));
  assert.equal(api.offsetInRange(30), true);
  assert.equal(api.offsetInRange(-30), true);
  assert.equal(api.offsetInRange(30.1), false);
  assert.equal(api.offsetInRange(NaN), false);
  assert.equal(api.formatOffset(-6.3), '-6.3 s');
  assert.equal(api.formatOffset(2), '+2.0 s');
  assert.equal(api.formatTime(64.98), '1:04');
  assert.equal(api.formatTime(3725), '1:02:05');
});

test('the line on screen is the last one started with the offset applied', t => {
  const { api } = setup(t);
  const lines = api.parseTrackEvents(STREAM);
  assert.equal(lines[api.lineIndexAt(lines, 64.98, 0)].text.startsWith('These tickets'), true);
  assert.equal(lines[api.lineIndexAt(lines, 64.98, 5)].text.startsWith('[theme'), true);
  assert.equal(api.lineIndexAt(lines, 1, 0), -1);
});

test('cue comparison measures the applied offset and tells another track apart', t => {
  const { api } = setup(t);
  const lines = api.parseTrackEvents(STREAM);
  const sample = shift => lines.map(l => ({ start: l.start - shift, key: l.search }));
  assert.equal(api.measureOffset(lines, sample(-6.3)), -6.3);
  assert.equal(api.measureOffset(lines, sample(0)), 0);
  const other = lines.map((l, i) => ({ start: l.start, key: 'andere zeile ' + i }));
  assert.equal(api.measureOffset(lines, other), 'mismatch');
  assert.equal(api.measureOffset(lines, null), null);
  assert.equal(api.measureOffset(lines, [{ start: 1, key: '' }]), null);
});

test('repeated lines can\'t pair a cue with the wrong occurrence', t => {
  const { api } = setup(t);
  // "Yes." every 2 s plus five unique lines; jellyfin-web applied +20 s (cue = start - 20).
  const events = [];
  for (let i = 0; i < 40; i++) events.push(ev(i * 2, i * 2 + 1, 'Yes.'));
  for (const [i, text] of ['Alpha one', 'Bravo two', 'Charlie three', 'Delta four', 'Echo five'].entries()) events.push(ev(21 + i * 10, 22 + i * 10, text));
  const lines = api.parseTrackEvents({ TrackEvents: events });
  const sample = lines.map(l => ({ start: l.start - 20, key: l.search }));
  assert.equal(api.measureOffset(lines, sample), 20);
  // Only repeated text: the shift can't be told, so nothing is measured.
  assert.equal(api.measureOffset(lines, sample.filter(c => c.key === 'yes')), null);
});

// ── The OSD button ───────────────────────────────────────────────────────────────────────────

test('the button sits after Subtitles only while the setting is on', t => {
  const h = setup(t, { enabled: false });
  h.JE.addSubtitleSyncButton();
  assert.equal(h.document.getElementById('je-subtitle-sync-btn'), null);
  h.JE.currentSettings.subtitleSyncButtonEnabled = true;
  h.JE.addSubtitleSyncButton();
  h.JE.addSubtitleSyncButton();
  const buttons = h.document.querySelectorAll('#je-subtitle-sync-btn');
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].previousElementSibling.className.includes('btnSubtitles'), true);
  assert.equal(buttons[0].getAttribute('aria-label'), 'Sync subtitles');
  // It hides with jellyfin-web's Subtitles button (items without subtitles).
  assert.match(h.document.getElementById('je-subtitle-sync-style').textContent, /\.btnSubtitles\.hide \+ #je-subtitle-sync-btn/);
  h.JE.currentSettings.subtitleSyncButtonEnabled = false;
  h.JE.addSubtitleSyncButton();
  assert.equal(h.document.getElementById('je-subtitle-sync-btn'), null);
});

test('a player without a <video> gets no button, and the shortcut says the dialog is not available', t => {
  // Jellyfin Desktop plays through mpv, which draws its own subtitles: no cues to check, no element to seek.
  const h = setup(t);
  h.JE.addSubtitleSyncButton();
  assert.ok(h.document.getElementById('je-subtitle-sync-btn'));
  h.video.remove();
  h.JE.addSubtitleSyncButton();
  assert.equal(h.document.getElementById('je-subtitle-sync-btn'), null);
  h.JE.toggleSubtitleSync();
  assert.equal(h.overlay(), null);
  assert.match(h.toasts.at(-1), /Not available with this player/);
});

// ── Sync, jump and the cases that can't sync ─────────────────────────────────────────────────

test('choosing a line syncs it to the moment the dialog opened and resumes playback', async t => {
  const h = setup(t);
  h.JE.addSubtitleSyncButton();
  h.document.getElementById('je-subtitle-sync-btn').click();
  assert.equal(h.isPaused(), true, 'the dialog pauses playback');
  await flush();
  assert.deepEqual(h.requests.map(r => r.path), ['/Videos/item1/src1/Subtitles/2/0/Stream.js']);
  assert.equal(h.requests[0].opts.timeoutMs > 0 && !!h.requests[0].opts.signal, true);
  assert.equal(h.rows().length, 7);
  assert.equal(h.text('.je-subsync-track'), 'English - SRT');
  assert.equal(h.text('.je-subsync-anchor'), 'Heard at 1:04');
  assert.equal(h.text('.je-subsync-offset'), 'Offset 0.0 s');
  assert.match(h.overlay().querySelector('.is-current').textContent, /These tickets suck\.\.\.\nright in the nosebleeds/);
  assert.equal(h.text('.je-subsync-foot'), '7 of 7 lines');
  h.row('buttering me up').querySelector('.je-subsync-line').click();
  assert.deepEqual(h.offsets, [-9]);
  assert.equal(h.overlay(), null);
  assert.equal(h.isPaused(), false, 'resumed because the dialog paused it');
  assert.equal(h.toasts.length, 1);
  assert.equal(h.document.querySelector('.subtitleSyncContainer').classList.contains('hide'), false, 'jellyfin-web\'s offset panel flashes');
});

test('a line more than 30 s away is refused and nothing changes', async t => {
  const h = setup(t);
  h.JE.toggleSubtitleSync();
  await flush();
  h.row('outcome was never').querySelector('.je-subsync-line').click();
  assert.deepEqual(h.offsets, []);
  assert.ok(h.overlay(), 'the dialog stays open');
  assert.match(h.text('.je-subsync-status'), /That line is -42\.0 s away\. Jellyfin can shift subtitles by up to 30 seconds/);
  assert.equal(h.isPaused(), true);
});

const PAL_FACTOR = 25 / (24000 / 1001);
const palTrack = { Type: 'Subtitle', Index: 2, Codec: 'subrip', IsTextSubtitleStream: true };
const palFilm = { Type: 'Video', Index: 0, RealFrameRate: '24000/1001' };
const palEvents = Array.from({ length: 14 }, (_, i) => {
  const delta = 120.04 * (i - 3) + (i % 2 === 0 ? 0.08 : 0);
  return ev(2382.753 + delta, 2386.109 + delta, `Line ${i}.`);
});

async function openPalDialog(h) {
  h.JE.toggleSubtitleSync();
  await until(() => h.rows().length > 0, 'subtitle dialog loaded its lines');
}

test('a 25 fps SRT on 23.976 fps video retimes its cues before applying the residual offset', async t => {
  const cues = palEvents.map(event => ({ startTime: event.StartPositionTicks / TICKS, endTime: event.EndPositionTicks / TICKS, text: event.Text }));
  const original = cues.map(cue => ({ ...cue }));
  const h = setup(t, { time: 2486.553, cues, data: { TrackEvents: palEvents }, stream: palTrack });
  const plays = { item: { Id: 'item1' }, source: { Id: 'src1', MediaStreams: [palFilm, palTrack] }, subtitle: 2 };
  playbackManager(h, { group: false, plays });
  // Jellyfin keeps cue identity and moves the existing cues by the difference in offset.
  const updateOffset = h.sliderEl.updateOffset;
  h.sliderEl.updateOffset = function (offset) {
    const delta = Number(this.value) - offset;
    for (const cue of cues) {
      cue.startTime += delta;
      cue.endTime += delta;
    }
    updateOffset.call(this, offset);
  };

  await openPalDialog(h);
  h.row('Line 3.').querySelector('.je-subsync-line').click();
  assert.deepEqual(h.offsets, [-2]);
  assert.equal(h.overlay(), null);
  for (const index of [0, 3, 13]) {
    assert.ok(Math.abs(cues[index].startTime - (original[index].startTime * PAL_FACTOR + 2)) < 1e-6);
    assert.ok(Math.abs(cues[index].endTime - (original[index].endTime * PAL_FACTOR + 2)) < 1e-6);
  }

  await openPalDialog(h);
  assert.equal(h.row('Line 3.').querySelector('.je-subsync-time').textContent, '41:26');
  h.overlay().querySelector('.je-subsync-meta .je-subsync-reset').click();
  assert.deepEqual(h.offsets, [-2, 0]);
  for (const [index, cue] of cues.entries()) {
    assert.ok(Math.abs(cue.startTime - original[index].startTime) < 1e-6);
    assert.ok(Math.abs(cue.endTime - original[index].endTime) < 1e-6);
  }
});

test('Jellyfin’s custom subtitle renderer reads the converted clock and releases it on track change', async t => {
  const earlier = 1760;
  const events = palEvents.map(e => ({
    ...e, StartPositionTicks: e.StartPositionTicks - earlier * TICKS, EndPositionTicks: e.EndPositionTicks - earlier * TICKS
  }));
  const appearance = ((2382.753 - earlier) * PAL_FACTOR + 2.03659) * 1000;
  const h = setup(t, { time: appearance / 1000, renderer: 'none', data: { TrackEvents: events }, stream: palTrack });
  const subtitles = h.document.createElement('div');
  subtitles.className = 'videoSubtitles';
  const primary = h.document.createElement('div');
  primary.className = 'videoSubtitlesInner';
  subtitles.append(primary);
  h.video.parentElement.append(subtitles);
  const original = time => time;
  const player = { isLocalPlayer: true, updateSubtitleText: original, getSubtitleOffset: () => Number(h.sliderEl.value) };
  playbackManager(h, { group: false, plays: { item: { Id: 'item1' }, source: { Id: 'src1', MediaStreams: [palFilm, palTrack] }, player, subtitle: 2 } });

  await openPalDialog(h);
  h.row('Line 3.').querySelector('.je-subsync-line').click();
  assert.deepEqual(h.offsets, [-2]);
  // This early in the film the original offset is within 30 s. Retiming still corrects the later drift.
  const corrected = ((2382.753 - earlier) * PAL_FACTOR + 2) * 1000;
  assert.ok(Math.abs(player.updateSubtitleText(corrected) - (2384753 - earlier * 1000)) < 1e-6);
  primary.replaceWith(h.document.createElement('div'));
  assert.equal(player.updateSubtitleText(appearance), appearance);
  assert.equal(player.updateSubtitleText, original);
});

for (const [label, video, events, time] of [
  ['a film with no known frame rate', { Type: 'Video' }, palEvents, 2486.553],
  ['a track with irregular cue starts', palFilm, palEvents.map((e, i) => i ? e : { ...e, StartPositionTicks: e.StartPositionTicks + 50000 }), 2486.553],
  ['a line still far from the playback position after conversion', palFilm, palEvents, 2499],
]) {
  test(`cadence detection leaves the normal offset limit in place for ${label}`, async t => {
    const cues = events.map(e => ({ startTime: e.StartPositionTicks / TICKS, endTime: e.EndPositionTicks / TICKS, text: e.Text }));
    const h = setup(t, { time, cues, data: { TrackEvents: events }, stream: palTrack });
    playbackManager(h, { group: false, plays: { item: { Id: 'item1' }, source: { Id: 'src1', MediaStreams: [video, palTrack] }, subtitle: 2 } });
    await openPalDialog(h);
    h.row('Line 3.').querySelector('.je-subsync-line').click();
    assert.deepEqual(h.offsets, []);
    assert.match(h.text('.je-subsync-status'), /Jellyfin can shift subtitles by up to 30 seconds/);
    assert.equal(cues[3].startTime, 2382.753);
  });
}

test('the jump button seeks to where the line shows with the current offset', async t => {
  const h = setup(t, { slider: '2' });
  h.JE.toggleSubtitleSync();
  await flush();
  assert.equal(h.text('.je-subsync-offset'), 'Offset +2.0 s');
  assert.equal(h.row('Aah!').querySelector('.je-subsync-time').textContent, '1:48');
  h.row('Aah!').querySelector('.je-subsync-jump').click();
  assert.ok(Math.abs(h.video.currentTime - 108.3) < 1e-9);
  assert.deepEqual(h.offsets, []);
  assert.equal(h.overlay(), null);
  assert.equal(h.isPaused(), false);
});

test('in a SyncPlay group the dialog does not pause, and a jump takes everybody along', async t => {
  const h = setup(t, { slider: '2' }), { asked } = playbackManager(h);
  h.JE.toggleSubtitleSync();
  await flush();
  assert.equal(h.isPaused(), false, 'the group plays on, and nobody falls behind it');
  h.row('Aah!').querySelector('.je-subsync-jump').click();
  assert.deepEqual([asked, h.video.currentTime, h.overlay()], [['seek 108.3'], 64.98, null]);
});

// A progressive transcode started at 60 s and has produced 80 s of it so far (element 0–80 s).
function progressive(t) {
  const h = setup(t, { renderer: 'none', src: 'http://jellyfin.test/Videos/item1/stream.mp4?StartTimeTicks=600000000', time: 4.98 });
  Object.defineProperty(h.video, 'seekable', { configurable: true, value: { length: 1, start: () => 0, end: () => 80 } });
  return h;
}

test('a progressive transcode jumps on the element clock within what the server has produced', async t => {
  const h = progressive(t);
  h.JE.toggleSubtitleSync();
  await flush();
  assert.equal(h.text('.je-subsync-anchor'), 'Heard at 1:04');
  h.row('Aah!').querySelector('.je-subsync-jump').click();
  assert.ok(Math.abs(h.video.currentTime - 50.3) < 1e-9);
  assert.equal(h.overlay(), null);
  assert.equal(h.isPaused(), false, 'resumed, as the dialog paused it');
});

for (const what of ['before the stream started', 'beyond what is produced']) {
  test(`a progressive transcode refuses a jump ${what}`, async t => {
    const h = progressive(t);
    h.JE.toggleSubtitleSync();
    await flush();
    const line = what.startsWith('before') ? 'outcome was never' : 'Aah!';
    if (what.startsWith('beyond')) Object.defineProperty(h.video, 'seekable', { value: { length: 1, start: () => 0, end: () => 30 } });
    h.row(line).querySelector('.je-subsync-jump').click();
    assert.equal(h.video.currentTime, 4.98);
    assert.ok(h.overlay(), 'the dialog stays open');
    assert.match(h.text('.je-subsync-status'), /only jump within the part the server has prepared/);
    assert.deepEqual(h.ajaxCalls.filter(c => c.type === 'POST'), []);
  });
}

test('only progressive transcodes count as limited to what the server has produced', t => {
  const { api } = setup(t);
  assert.equal(api.isProgressiveTranscode('http://s/Videos/a/stream.mp4?StartTimeTicks=10'), true);
  assert.equal(api.isProgressiveTranscode('http://s/videos/a/stream.mkv?static=TRUE'), false);
  assert.equal(api.isProgressiveTranscode('http://s/Videos/a/master.m3u8?StartTimeTicks=10'), false);
  assert.equal(api.isProgressiveTranscode('blob:http://s/123'), false);
  assert.equal(api.isProgressiveTranscode(''), false);
});

test('burned-in subtitles list lines but choosing one jumps, as the hint says', async t => {
  const h = setup(t, { renderer: 'none' });
  h.JE.toggleSubtitleSync();
  await flush();
  assert.match(h.text('.je-subsync-hint'), /part of the video picture/);
  h.row('Aah!').querySelector('.je-subsync-line').click();
  assert.deepEqual(h.offsets, []);
  assert.ok(Math.abs(h.video.currentTime - 110.3) < 1e-9);
});

test('burned-in subtitles ignore a slider value: times, highlight and jumps are the file\'s', async t => {
  // The slider still says +5 s (an earlier track, or the [ ] keys), but the picture never moves.
  const h = setup(t, { renderer: 'none', slider: '5' });
  h.JE.toggleSubtitleSync();
  await flush();
  assert.equal(h.text('.je-subsync-offset'), '');
  assert.equal(h.row('Aah!').querySelector('.je-subsync-time').textContent, '1:50');
  assert.match(h.overlay().querySelector('.is-current').textContent, /These tickets/);
  h.row('Aah!').querySelector('.je-subsync-line').click(); // choosing a line jumps here
  assert.ok(Math.abs(h.video.currentTime - 110.3) < 1e-9);
});

test('ASS subtitles drawn by libass can be synced', async t => {
  const h = setup(t, { renderer: 'ass' });
  h.JE.toggleSubtitleSync();
  await flush();
  assert.match(h.text('.je-subsync-hint'), /sync the subtitles/);
  h.row("I'm afraid").querySelector('.je-subsync-line').click();
  assert.deepEqual(h.offsets, [-4.9]);
});

test('image subtitles, no subtitles and an unknown session explain themselves without a lines request', async t => {
  const image = setup(t, { stream: { Type: 'Subtitle', Index: 2, Codec: 'PGSSUB', DisplayTitle: 'English - PGSSUB', IsTextSubtitleStream: false } });
  image.JE.toggleSubtitleSync();
  await flush();
  assert.match(image.text('.je-subsync-status'), /made of images/);
  assert.deepEqual(image.requests, []);
  assert.equal(image.text('.je-subsync-offset'), '');

  const off = setup(t, { playState: { SubtitleStreamIndex: -1 } });
  let menuOpened = 0;
  off.document.querySelector('.btnSubtitles').addEventListener('click', () => menuOpened++);
  off.JE.toggleSubtitleSync();
  await flush();
  assert.match(off.text('.je-subsync-status'), /Turn on a subtitle track first/);
  off.overlay().querySelector('.je-subsync-status button').click();
  assert.equal(menuOpened, 1);
  assert.equal(off.overlay(), null);

  const other = setup(t, { src: 'http://jellyfin.test/Videos/aaaaaaaabbbbccccddddeeeeeeeeeeee/stream.mp4?Static=true' });
  other.JE.toggleSubtitleSync();
  // The page is asked next: its subtitle menu never opens here, which takes 3 s to give up on.
  await new Promise(done => setTimeout(done, 3400));
  assert.match(other.text('.je-subsync-status'), /Couldn't tell which subtitles are playing/);
  assert.deepEqual(other.requests, []);
});

test('with no session of its own, the track is read from the subtitle menu', async t => {
  // A wrapper that reports under another device id: the server's session can't be matched to this page.
  const id = 'aaaaaaaabbbbccccddddeeeeeeeeeeee';
  const h = setup(t, {
    src: `http://jellyfin.test/Videos/${id}/stream.mp4?MediaSourceId=src9`,
    getItem: async (userId, itemId) => ({ Id: itemId, MediaSources: [{ Id: 'src9', MediaStreams: [{ Type: 'Subtitle', Index: 4, DisplayTitle: 'English - SUBRIP', IsTextSubtitleStream: true }] }] })
  });
  h.session.DeviceId = 'native-app';
  h.report();
  const { document } = h;
  let menuOpened = 0;
  document.querySelector('.btnSubtitles').addEventListener('click', () => {
    menuOpened++;
    const sheet = document.createElement('div');
    sheet.className = 'dialogContainer';
    sheet.innerHTML = '<div class="actionSheet"><div class="actionSheetContent">'
      + '<button class="actionSheetMenuItem" data-id="-1"><span class="listItemIcon check" style="visibility:hidden"></span></button>'
      + '<button class="actionSheetMenuItem" data-id="3"><span class="listItemIcon check" style="visibility:hidden"></span></button>'
      + '<button class="actionSheetMenuItem" data-id="4"><span class="listItemIcon check"></span></button>'
      + '</div></div>';
    document.body.append(sheet);
  });
  h.JE.toggleSubtitleSync();
  await flush(120);
  assert.equal(menuOpened, 1);
  assert.equal(h.text('.je-subsync-track'), 'English - SUBRIP');
  assert.deepEqual(h.requests.map(r => r.path), [`/Videos/${id}/src9/Subtitles/4/0/Stream.js`]);
  assert.equal(h.rows().length, 7);
});

test('an HLS source with no session takes the item from the OSD favorite button', async t => {
  const h = setup(t, { src: 'blob:http://jellyfin.test/1234' });
  h.session.DeviceId = 'native-app';
  h.report();
  const { document } = h;
  document.querySelector('.videoOsdBottom').insertAdjacentHTML('beforeend', '<button class="btnUserRating" data-id="item7"></button>');
  document.querySelector('.btnSubtitles').addEventListener('click', () => {
    document.body.insertAdjacentHTML('beforeend', '<div class="dialogContainer"><div class="actionSheet"><div class="actionSheetContent">'
      + '<button class="actionSheetMenuItem" data-id="2"><span class="listItemIcon check"></span></button></div></div></div>');
  });
  h.JE.toggleSubtitleSync();
  await flush(120);
  assert.deepEqual(h.requests.map(r => r.path), ['/Videos/item7/item7/Subtitles/2/0/Stream.js']);
});

test('a failed lines request offers a retry that loads them', async t => {
  let calls = 0;
  const h = setup(t, { jf: async () => { calls++; if (calls === 1) throw new Error('500'); return structuredClone(STREAM); } });
  h.allowConsoleError(/./);
  h.JE.toggleSubtitleSync();
  await flush();
  assert.match(h.text('.je-subsync-status'), /Couldn't load the subtitle lines/);
  h.overlay().querySelector('.je-subsync-status button').click();
  await flush();
  assert.equal(h.rows().length, 7);
  assert.equal(h.text('.je-subsync-status'), '');
});

test('opened on playing video, the track is read from the report its pause makes', async t => {
  // The server still says subtitles are off until jellyfin-web reports again; pausing makes it report.
  const h = setup(t, { before: { SubtitleStreamIndex: -1, IsPaused: false } });
  h.JE.toggleSubtitleSync();
  await flush();
  assert.equal(h.rows().length, 7);
  assert.deepEqual(h.requests.map(r => r.path), ['/Videos/item1/src1/Subtitles/2/0/Stream.js']);
});

test('opened on paused video right after a subtitle change, it waits for the next report', async t => {
  const h = setup(t, { before: { SubtitleStreamIndex: -1 } });
  h.setPaused(true);
  h.tracks[0].mode = 'disabled'; // subtitles off
  h.JE.addSubtitleSyncButton(); // the page update that starts watching the player's tracks
  h.tracks[0].mode = 'showing'; // jellyfin-web shows a track
  h.trackListChanged();
  h.JE.toggleSubtitleSync(); // at once: before the change event's own check has run
  await flush();
  assert.match(h.text('.je-subsync-status'), /Loading/);
  assert.deepEqual(h.requests, []);
  h.report(); // jellyfin-web's next progress report
  await flush();
  assert.equal(h.rows().length, 7);
  assert.deepEqual(h.requests.map(r => r.path), ['/Videos/item1/src1/Subtitles/2/0/Stream.js']);
});

/** What Jellyfin's player in this page has, with a German track 3 and an image track 4 beside track 2; its choice is `subtitle`. */
const playsHere = (item = 'item1') => ({ item: { Id: item }, audio: 1, subtitle: 2, source: { Id: 'src1', MediaStreams: [
  { Type: 'Subtitle', Index: 2, DisplayTitle: 'English - SRT', IsTextSubtitleStream: true }, { Type: 'Subtitle', Index: 3, DisplayTitle: 'German', IsTextSubtitleStream: true },
  { Type: 'Subtitle', Index: 4, DisplayTitle: 'Danish - PGSSUB', IsTextSubtitleStream: false }] } });
const GERMAN_LINES = { TrackEvents: STREAM.TrackEvents.map((e, i) => ({ ...e, Text: 'Deutsche Zeile ' + i })) };

// jellyfin-web reports nothing about a choice on paused video, and it sends reports up to ten seconds after it wrote them:
// the next one can still name the track before.
for (const renderer of ['cues', 'ass']) test(`right after another subtitle was chosen, its lines are listed at once and never those of the one before (${renderer})`, async t => {
  const h = setup(t, { renderer, jf: async (path) => { h.requests.push({ path }); return structuredClone(path.includes('/Subtitles/3/') ? GERMAN_LINES : STREAM); } }), plays = playsHere();
  playbackManager(h, { group: false, plays });
  h.setPaused(true);
  h.JE.addSubtitleSyncButton(); // the page update before the choice
  plays.subtitle = 3;
  if (renderer === 'cues') h.tracks[0].cues = GERMAN_LINES.TrackEvents.map(e => ({ startTime: e.StartPositionTicks / TICKS, text: e.Text }));
  else {
    const old = h.document.querySelector('.libassjs-canvas-parent');
    old.replaceWith(old.cloneNode());
  }
  h.JE.toggleSubtitleSync();
  await flush();
  h.report(); // written before the choice
  await flush();
  assert.equal(h.requests.map(r => r.path).join(), '/Videos/item1/src1/Subtitles/3/0/Stream.js');
  assert.equal(h.text('.je-subsync-track'), 'German');
  assert.match(h.rows()[0].textContent, /Deutsche Zeile 0/);
  // Another choice while the window is closed, both told without a question to the server.
  for (const [subtitle, says] of [[-1, /Turn on a subtitle track first/], [4, /made of images/]]) {
    h.JE.toggleSubtitleSync();
    plays.subtitle = subtitle;
    h.JE.toggleSubtitleSync();
    await flush(2);
    assert.match(h.text('.je-subsync-status'), says);
  }
  assert.deepEqual([h.requests.length, h.ajaxCalls], [1, []]);
});

// An HLS stream names no title and two episodes can be equally long: there Jellyfin's rating button still names the one on screen.
for (const [stream, src] of [['a file', id => `http://jellyfin.test/Videos/${id}/stream.mp4?Static=true`], ['HLS', () => 'blob:http://jellyfin.test/1']]) {
  test(`while the next title loads, Jellyfin's player has it already: its lines are not listed over the title still on screen (${stream})`, async t => {
    const shown = 'a'.repeat(32), h = setup(t, { src: src(shown), nowPlaying: { Id: shown } });
    h.document.querySelector('.videoOsdBottom').insertAdjacentHTML('beforeend', `<button class="btnUserRating" data-id="${shown}"></button>`);
    playbackManager(h, { group: false, plays: { ...playsHere('b'.repeat(32)), subtitle: 3 } });
    h.JE.toggleSubtitleSync();
    await flush();
    assert.deepEqual(h.requests.map(r => r.path), [`/Videos/${shown}/src1/Subtitles/2/0/Stream.js`]);
  });
}

// Jellyfin's player takes up a title's own track with its first picture; until then it still names the one of the title before.
// (A browser that lets nothing start by itself shows a picture and has played nothing: there a track can have been chosen.)
for (const [when, readyState, own, says, tracks] of [
  ['its own', 1, 2, '', [2]], ['none of its own', 1, undefined, 'Turn on a subtitle track first', []], ['one chosen before it was started', 4, 2, '', [3]]
]) {
  test(`before a title has played its track is listed, not the number of the title before (${when})`, async t => {
    const h = setup(t), plays = playsHere();
    playbackManager(h, { group: false, plays: { ...plays, subtitle: 3, source: { ...plays.source, DefaultSubtitleStreamIndex: own } } });
    h.played.length = 0;
    Object.defineProperty(h.video, 'readyState', { value: readyState });
    h.JE.toggleSubtitleSync();
    await flush();
    assert.deepEqual(h.requests.map(r => r.path), tracks.map(index => `/Videos/item1/src1/Subtitles/${index}/0/Stream.js`));
    assert.ok(h.text('.je-subsync-status').includes(says), h.text('.je-subsync-status'));
  });
}

test('without a newer report the dialog says it can\'t tell, and Try again asks again', async t => {
  const h = setup(t, { before: { SubtitleStreamIndex: -1 } });
  h.setPaused(true);
  h.tracks[0].mode = 'disabled';
  h.JE.addSubtitleSyncButton();
  h.tracks[0].mode = 'showing';
  h.trackListChanged();
  await new Promise(done => setTimeout(done, 80));
  h.JE.toggleSubtitleSync();
  await new Promise(done => setTimeout(done, 400));
  assert.match(h.text('.je-subsync-status'), /Couldn't tell which subtitles are playing/);
  assert.deepEqual(h.requests, []);
  h.overlay().querySelector('.je-subsync-status button').click();
  await flush();
  h.report();
  await flush();
  assert.equal(h.rows().length, 7);
});

test('opened on paused video with no recent subtitle change, the last report is used at once', async t => {
  const h = setup(t);
  h.setPaused(true);
  h.JE.toggleSubtitleSync();
  await flush(3);
  assert.equal(h.rows().length, 7);
});

test('an item lookup that never answers doesn\'t hold up the lines', async t => {
  const h = setup(t, { getItem: () => new Promise(() => {}), nowPlaying: { MediaStreams: [{ Type: 'Subtitle', Index: 2, DisplayTitle: 'English - SRT (session)' }] } });
  h.JE.toggleSubtitleSync();
  await new Promise(done => setTimeout(done, 250));
  assert.equal(h.rows().length, 7);
  assert.equal(h.text('.je-subsync-track'), 'English - SRT (session)');
});

test('lines that do not match the cues on screen are not offered', async t => {
  const cues = [1, 2, 3, 4, 5].map(i => ({ startTime: i * 10, text: 'Zeile ' + i + ' auf Deutsch' }));
  const h = setup(t, { cues });
  h.JE.toggleSubtitleSync();
  await flush();
  assert.match(h.text('.je-subsync-status'), /don't match the subtitles on screen/);
  assert.equal(h.overlay().querySelectorAll('.je-subsync-row').length, 0);
});

test('Reload asks the server for the lines again: the file can have been corrected under the same number', async t => {
  let file = STREAM;
  const h = setup(t, { jf: async () => structuredClone(file) });
  await openReported(h);
  assert.equal(h.rows().length, 7);
  h.JE.toggleSubtitleSync();
  file = { TrackEvents: STREAM.TrackEvents.map((event, i) => ({ ...event, Text: `Corrected line ${i}` })) };
  h.tracks[0].cues = file.TrackEvents.map(event => ({ startTime: event.StartPositionTicks / TICKS, text: event.Text }));
  await openReported(h);
  assert.match(h.text('.je-subsync-status'), /don't match the subtitles on screen/);
  h.overlay().querySelector('.je-subsync-status button').click();
  await flush();
  h.report();
  await flush();
  assert.deepEqual([h.text('.je-subsync-status'), h.rows().length], ['', 7]);
  assert.ok(h.row('Corrected line 0'));
});

test('the offset shown is the one on the cues, not a slider left over from another track', async t => {
  // jellyfin-web resets the offset to 0 on a track switch but leaves its hidden slider at -6.3.
  const h = setup(t, { slider: '0' });
  h.sliderEl.value = '-6.3';
  h.JE.toggleSubtitleSync();
  await flush();
  assert.equal(h.text('.je-subsync-offset'), 'Offset 0.0 s');
  assert.equal(h.overlay().querySelector('.je-subsync-meta .je-subsync-reset').hidden, true);
  h.row('Aah!').querySelector('.je-subsync-jump').click();
  assert.ok(Math.abs(h.video.currentTime - 110.3) < 1e-9);
});

test('searching hides other rows and counts matches', async t => {
  const h = setup(t);
  h.JE.toggleSubtitleSync();
  await flush();
  const input = h.overlay().querySelector('.je-subsync-input');
  assert.equal(h.document.activeElement, input);
  input.value = 'GARY';
  input.dispatchEvent(new h.window.Event('input'));
  await new Promise(done => setTimeout(done, 120));
  assert.deepEqual(h.rows().filter(r => !r.hidden).map(r => r.dataset.index), ['0', '1', '3']);
  assert.equal(h.text('.je-subsync-foot'), '3 of 7 lines');
  input.value = 'zzz';
  input.dispatchEvent(new h.window.Event('input'));
  await new Promise(done => setTimeout(done, 120));
  assert.equal(h.text('.je-subsync-empty'), 'No lines match your search.');
});

test('the [ and ] offset nudges still step from jellyfin-web\'s slider', async t => {
  const h = setup(t, { slider: '1.2' });
  h.JE.adjustSubtitleOffset(0.1);
  h.JE.adjustSubtitleOffset(-0.3);
  assert.deepEqual(plain(h.offsets), [1.3, 1]);
  assert.equal(h.document.querySelector('.subtitleSyncContainer').classList.contains('hide'), false);
  h.sliderEl.remove();
  h.JE.adjustSubtitleOffset(0.1);
  assert.equal(h.toasts.at(-1), 'Subtitle offset is not available');
  assert.equal(h.JE.setSubtitleOffset(2), false);
});

test('a track switched while the dialog is open makes its lines unusable until reloaded', async t => {
  const GERMAN = { TrackEvents: STREAM.TrackEvents.map((e, i) => ({ ...e, Text: 'Deutsche Zeile ' + i })) };
  const h = setup(t, { jf: async (path) => { h.requests.push({ path }); return structuredClone(path.includes('/Subtitles/3/') ? GERMAN : STREAM); } });
  h.JE.toggleSubtitleSync();
  await flush();
  assert.equal(h.rows().length, 7);
  // Another device switches this player to track 3: jellyfin-web refills its cue track.
  h.session.PlayState.SubtitleStreamIndex = 3;
  h.tracks[0].cues = GERMAN.TrackEvents.map(e => ({ startTime: e.StartPositionTicks / TICKS, text: e.Text }));
  h.row('buttering me up').querySelector('.je-subsync-line').click();
  assert.deepEqual(h.offsets, []);
  assert.match(h.text('.je-subsync-status'), /don't match the subtitles on screen/);
  assert.equal(h.overlay().querySelectorAll('.je-subsync-row').length, 0);
  h.overlay().querySelector('.je-subsync-status button').click();
  await flush();
  h.report(); // jellyfin-web's next report names track 3
  await flush();
  assert.equal(h.rows().length, 7);
  assert.match(h.rows()[0].textContent, /Deutsche Zeile 0/);
});

// jellyfin-web draws each ASS file it loads on a surface of its own, and leaves no cues to compare the lines with.
test('an ASS file that was corrected is listed as it is now once Jellyfin shows it anew', async t => {
  let file = STREAM;
  const h = setup(t, { renderer: 'ass', jf: async (path) => { h.requests.push({ path }); return structuredClone(file); } });
  h.setPaused(true);
  const shows = async () => { h.JE.toggleSubtitleSync(); await flush(); const rows = h.rows().map(row => row.textContent); h.JE.toggleSubtitleSync(); return rows; };
  playbackManager(h, { group: false, plays: playsHere() });
  assert.match((await shows())[6], /Aah!/);
  assert.match((await shows())[6], /Aah!/);
  assert.equal(h.requests.length, 1, 'the same subtitles are asked for once');
  file = { TrackEvents: STREAM.TrackEvents.map((event, i) => ({ ...event, Text: `Corrected line ${i}` })) };
  const old = h.document.querySelector('.libassjs-canvas-parent');
  old.replaceWith(old.cloneNode());
  assert.match((await shows())[6], /Corrected line 6/);
});

test('a new libass surface (another ASS track) makes the listed lines unusable', async t => {
  const h = setup(t, { renderer: 'ass' });
  h.JE.toggleSubtitleSync();
  await flush();
  const old = h.document.querySelector('.libassjs-canvas-parent');
  const fresh = h.document.createElement('div');
  fresh.className = 'libassjs-canvas-parent';
  old.replaceWith(fresh);
  h.row('Aah!').querySelector('.je-subsync-jump').click();
  assert.match(h.text('.je-subsync-status'), /don't match the subtitles on screen/);
  assert.equal(h.video.currentTime, 64.98);
});

test('after an ASS track switch the slider\'s old value is not taken as the offset', async t => {
  // jellyfin-web created this libass surface after resetting the offset to 0; its hidden slider still says -6.7.
  const h = setup(t, { renderer: 'ass', slider: '-6.7' });
  const surface = h.document.querySelector('.libassjs-canvas-parent');
  surface.remove();
  h.JE.addSubtitleSyncButton(); // a page update before the surface exists
  h.video.parentElement.append(surface);
  h.JE.addSubtitleSyncButton(); // the page update that sees it appear
  await openReported(h);
  assert.equal(h.text('.je-subsync-offset'), 'Offset 0.0 s');
  h.row('Aah!').querySelector('.je-subsync-jump').click();
  assert.ok(Math.abs(h.video.currentTime - 110.3) < 1e-9);
  // Once the offset is set again (here by JE), the slider is right again.
  h.JE.setSubtitleOffset(-2);
  await openReported(h);
  assert.equal(h.text('.je-subsync-offset'), 'Offset -2.0 s');
});

test('TV remote and gamepad keys work in the dialog', async t => {
  const h = setup(t);
  const key = (el, keyCode) => el.dispatchEvent(new h.window.KeyboardEvent('keydown', { keyCode, bubbles: true }));
  h.JE.toggleSubtitleSync();
  await flush();
  key(h.overlay().querySelector('.je-subsync-input'), 204); // D-pad down
  assert.equal(h.document.activeElement.closest('.je-subsync-row').classList.contains('is-current'), true);
  key(h.document.activeElement, 195); // A: choose
  assert.deepEqual(h.offsets, [-1]);
  assert.equal(h.overlay(), null);
  for (const back of [461, 10009]) {
    h.JE.toggleSubtitleSync();
    await flush();
    key(h.overlay().querySelector('.je-subsync-input'), back);
    assert.equal(h.overlay(), null, `Back (${back}) closes`);
  }
});

/** What has the focus, as somebody with a remote would say it. */
const focused = (h) => {
  const el = h.document.activeElement, row = el.closest('.je-subsync-row');
  if (el.matches('.je-subsync-input')) return 'search';
  if (el.matches('.je-subsync-close')) return 'Close';
  if (el.matches('.je-subsync-dialog')) return 'window';
  if (!h.overlay()?.contains(el)) return 'OUTSIDE';
  return row ? `${el.matches('.je-subsync-jump') ? 'arrow of ' : ''}line ${row.dataset.index}` : el.textContent;
};
const press = (h, keyCode) => {
  const event = new h.window.KeyboardEvent('keydown', { keyCode, bubbles: true, cancelable: true });
  h.document.activeElement.dispatchEvent(event);
  return focused(h);
};

// The numbers jellyfin-web's keyboardNavigation.js knows: arrow keys, a remote's own, a gamepad's cross and its left stick.
for (const [device, up, down, left, right] of [
  ['the arrow keys', 38, 40, 37, 39], ['a remote with keys of its own', 138, 139, 140, 141],
  ['a gamepad\'s cross', 203, 204, 205, 206], ['a gamepad\'s stick', 211, 212, 214, 213]
]) {
  test(`everything in the dialog can be reached with ${device}: a line's arrow button, "Reset offset" and Close`, async t => {
    const h = setup(t, { slider: '1' });
    await openReported(h);
    assert.equal(focused(h), 'search');
    const line = press(h, down);
    assert.match(line, /^line \d$/);
    assert.equal(press(h, right), `arrow of ${line}`);
    assert.equal(press(h, right), `arrow of ${line}`, 'nothing lies further');
    assert.equal(press(h, left), line);
    press(h, right);
    assert.equal(press(h, down), `line ${Number(line.at(-1)) + 1}`, 'from an arrow button to the next line');
    while (press(h, up) !== 'search') assert.match(focused(h), /^line/);
    assert.deepEqual([press(h, up), press(h, up), press(h, up)], ['Reset offset', 'Close', 'Close']);
    assert.deepEqual([press(h, down), press(h, down), press(h, up)], ['Reset offset', 'search', 'Reset offset']);
    h.document.activeElement.click();
    assert.deepEqual([h.offsets, focused(h)], [[0], 'search']);
  });
}

test('the arrows leave the cursor of the search box and the browser\'s own Alt+Left alone, and follow a page that reads from the right', async t => {
  const h = setup(t);
  await openReported(h);
  const send = (init) => { const e = new h.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }); h.document.activeElement.dispatchEvent(e); return e.defaultPrevented; };
  assert.deepEqual([send({ keyCode: 37 }), send({ keyCode: 39 }), focused(h)], [false, false, 'search']);
  const line = press(h, 40);
  press(h, 39);
  assert.deepEqual([send({ keyCode: 37, altKey: true }), focused(h)], [false, `arrow of ${line}`]);
  h.overlay().style.direction = 'rtl';
  assert.deepEqual([press(h, 39), press(h, 37)], [line, `arrow of ${line}`]);
});

test('the button of a message is reached with a remote too', async t => {
  const h = setup(t, { jf: async () => { throw new Error('offline'); } });
  await openReported(h);
  assert.deepEqual([focused(h), press(h, 40), press(h, 38), press(h, 38)], ['search', 'Try again', 'search', 'Close'], 'and "Reset offset", which is not shown, is left out');
});

/**
 * What jellyfin-web 12 does when the pointer moves over `over`. Its player shows its controls and takes the focus for its pause
 * button, unless focusManager's isCurrentlyFocusable() accepts the element that has it. And on a TV other than LG's its
 * mouseManager focuses the nearest element around the pointer that focusManager's focusableParent() accepts.
 */
const movePointer = (h, over) => {
  const el = h.document.activeElement;
  if (el === h.document.body || (!el.matches('.focusable') && (el.disabled || el.getAttribute('tabindex') === '-1'))) h.document.querySelector('.btnAudio').focus();
  over.closest('.focusable, input, textarea, select, button, a')?.focus();
  return focused(h);
};

const LINES_OF_ANOTHER_TRACK = [{ startTime: 1, text: 'something else' }, { startTime: 5, text: 'and more' }];
// Whatever has the focus can go: the next key of a remote would reach the player behind the window.
for (const [what, opened, lose] of [
  ['"Try again" is pressed', { jf: async () => { throw new Error('offline'); } }, h => { press(h, 40); assert.equal(focused(h), 'Try again'); pressEnter(h); }],
  ['"Try again" is pressed and the lines come', { fails: 1 }, async h => { press(h, 40); assert.equal(focused(h), 'Try again'); pressEnter(h); await flush(); assert.equal(h.rows().length, 7); }],
  ['the lines go because the track changed', {}, async h => { press(h, 40); h.tracks[0].cues = LINES_OF_ANOTHER_TRACK; h.trackListChanged(); await flush(20); assert.equal(h.rows().length, 0); }],
  ['"Reload" is pressed', {}, async h => { h.tracks[0].cues = LINES_OF_ANOTHER_TRACK; h.trackListChanged(); await flush(20); press(h, 40); assert.equal(focused(h), 'Reload'); pressEnter(h); }],
  ['the search hides the line', {}, async h => {
    const box = h.overlay().querySelector('.je-subsync-input');
    box.value = 'Aah';
    box.dispatchEvent(new h.window.Event('input', { bubbles: true }));
    assert.match(press(h, 40), /^line/);
    await flush(25);
    assert.equal(h.rows().filter(row => !row.hidden).length, 1);
  }],
  ['"Reset offset" goes after it was pressed', { slider: '1', tv: true }, async h => { press(h, 38); assert.equal(focused(h), 'Reset offset'); h.tracks[0].cues.forEach(cue => { cue.startTime += 1; }); pressEnter(h); await flush(60); }]
]) {
  test(`the focus stays in the dialog when ${what}, and the next keys are still its own`, async t => {
    let fails = opened.fails ?? 0;
    const h = setup(t, fails ? { ...opened, jf: async () => { if (fails-- > 0) throw new Error('offline'); return structuredClone(STREAM); } } : opened), behind = [];
    if (opened.tv) h.JE.core.ui = { isTvLayout: () => true };
    h.document.addEventListener('keydown', e => behind.push(e.keyCode || e.key)); // jellyfin-web's player keys
    await openReported(h);
    await lose(h);
    assert.equal(focused(h), 'window', 'not the search box: a TV and a phone would open their keyboard');
    assert.equal(movePointer(h, h.overlay().querySelector('.je-subsync-title')), 'window', 'the pointer moves a little');
    const status = h.text('.je-subsync-status');
    pressEnter(h, true);
    pressEnter(h);
    await flush();
    assert.deepEqual([focused(h), h.offsets.filter(Boolean), h.text('.je-subsync-status') === status || !status || !h.rows().length], ['window', [], true], 'OK, held or pressed again, does nothing');
    if (h.rows().some(row => !row.hidden)) assert.match(press(h, 40), /^line/); else assert.match(press(h, 40), /^(Try again|Reload|window)$/);
    while (!['Close', 'OUTSIDE'].includes(press(h, 38)));
    assert.equal(focused(h), 'Close');
    press(h, 461);
    assert.deepEqual([h.overlay(), behind], [null, []], 'Back closes it');
  });
}

test('the pointer leaves the focus where it is: in the search box, on a line, and on the dialog after a click beside its buttons', async t => {
  const h = setup(t);
  await openReported(h);
  const title = h.overlay().querySelector('.je-subsync-title');
  assert.equal(movePointer(h, title), 'search', 'what is typed goes on');
  assert.deepEqual([press(h, 40), movePointer(h, title)], ['line 4', 'line 4']);
  h.overlay().querySelector('.je-subsync-dialog').focus(); // Where a browser puts it for a click on the title.
  assert.equal(movePointer(h, title), 'window');
});

test('the dialog takes no focus that was elsewhere, and Shift+Tab from the dialog itself stays in it', async t => {
  const h = setup(t);
  await openReported(h);
  const elsewhere = h.document.querySelector('.btnAudio');
  elsewhere.focus();
  h.tracks[0].cues = LINES_OF_ANOTHER_TRACK;
  h.trackListChanged();
  await flush(20);
  assert.equal(h.rows().length, 0);
  assert.equal(h.document.activeElement, elsewhere);
  const dialog = h.overlay().querySelector('.je-subsync-dialog');
  dialog.focus();
  for (const el of h.overlay().querySelectorAll('button, input')) Object.defineProperty(el, 'offsetParent', { value: dialog });
  dialog.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
  assert.equal(focused(h), 'Reload');
});

test('OK held too long chooses no line, neither on the button nor in the search field, and does not open the closed dialog again', async t => {
  const h = setup(t);
  h.JE.addSubtitleSyncButton();
  const button = h.document.getElementById('je-subtitle-sync-btn'), search = () => h.overlay().querySelector('.je-subsync-input');
  button.focus();
  pressEnter(h);
  await flush();
  pressEnter(h, true);
  assert.equal(h.document.activeElement, search(), 'on the button');
  pressEnter(h);
  const line = h.document.activeElement;
  assert.ok(line.matches('.je-subsync-line'), 'from the field into the lines');
  pressEnter(h, true);
  assert.deepEqual([h.document.activeElement, h.offsets], [line, []], 'in the search field');
  h.overlay().querySelector('.je-subsync-close').focus();
  pressEnter(h);
  assert.deepEqual([h.overlay(), h.document.activeElement], [null, button]);
  pressEnter(h, true);
  assert.equal(h.overlay(), null, 'on Close');
});

test('an offset change that flips the cue track\'s mode (Firefox) is not a track change', async t => {
  const h = setup(t);
  h.JE.toggleSubtitleSync();
  await flush();
  h.tracks[0].mode = 'disabled';
  h.trackListChanged();
  h.tracks[0].mode = 'showing'; // restored in jellyfin-web's 0 ms timeout
  h.trackListChanged();
  await new Promise(done => setTimeout(done, 120));
  assert.equal(h.rows().length, 7);
  h.row('buttering me up').querySelector('.je-subsync-line').click();
  assert.deepEqual(h.offsets, [-9]);
  assert.equal(h.isPaused(), false, 'the flip is not a change made elsewhere: playback resumes');
});

test('a seek or a track switch made elsewhere while open leaves playback paused on close', async t => {
  const seeked = setup(t);
  seeked.JE.toggleSubtitleSync(); // pauses playback
  await flush();
  seeked.video.dispatchEvent(new seeked.window.Event('seeking')); // another device seeks this player
  seeked.JE.toggleSubtitleSync();
  assert.equal(seeked.overlay(), null);
  assert.equal(seeked.isPaused(), true);

  const switched = setup(t, { renderer: 'ass' });
  switched.JE.toggleSubtitleSync();
  await flush();
  const fresh = switched.document.createElement('div');
  fresh.className = 'libassjs-canvas-parent';
  switched.document.querySelector('.libassjs-canvas-parent').replaceWith(fresh); // another ASS track
  switched.JE.addSubtitleSyncButton(); // the page update that sees it
  switched.JE.toggleSubtitleSync();
  assert.equal(switched.isPaused(), true);

  // Closed at once, before the track change's settle check has run.
  const quick = setup(t);
  quick.JE.toggleSubtitleSync();
  await flush();
  quick.tracks[0].cues = retimedCues(); // another track's cues
  quick.trackListChanged();
  quick.overlay().querySelector('.je-subsync-close').click();
  assert.equal(quick.overlay(), null);
  assert.equal(quick.isPaused(), true);
});

test('closing while the cues are hidden waits: Firefox\'s offset flip resumes, subtitles turned off do not', async t => {
  const flip = setup(t);
  flip.JE.toggleSubtitleSync();
  await flush();
  flip.tracks[0].mode = 'disabled'; // jellyfin-web's debounced offset task hides the cues…
  flip.overlay().querySelector('.je-subsync-close').click();
  flip.tracks[0].mode = 'showing'; // …and its 0 ms task brings the same cues back
  await new Promise(done => setTimeout(done, 100));
  assert.equal(flip.isPaused(), false);

  const off = setup(t);
  off.JE.toggleSubtitleSync();
  await flush();
  off.tracks[0].mode = 'disabled'; // subtitles turned off elsewhere
  off.overlay().querySelector('.je-subsync-close').click();
  await new Promise(done => setTimeout(done, 100));
  assert.equal(off.isPaused(), true);

  // A seek elsewhere, or leaving the page, while that decision waits still stops the resume.
  for (const [what, act] of [['seek', h => h.video.dispatchEvent(new h.window.Event('seeking'))],
    ['page change', h => h.document.dispatchEvent(new h.window.Event('viewshow'))]]) {
    const h = setup(t);
    h.JE.toggleSubtitleSync();
    await flush();
    h.tracks[0].mode = 'disabled';
    h.overlay().querySelector('.je-subsync-close').click();
    h.tracks[0].mode = 'showing';
    act(h);
    await new Promise(done => setTimeout(done, 100));
    assert.equal(h.isPaused(), true, what);
  }

  // Opened again (on paused playback) and closed while that decision waits: the new dialog owns
  // what happens, and it found playback paused.
  const again = setup(t);
  again.JE.toggleSubtitleSync();
  await flush();
  again.tracks[0].mode = 'disabled';
  again.overlay().querySelector('.je-subsync-close').click();
  again.tracks[0].mode = 'showing';
  again.JE.toggleSubtitleSync();
  again.overlay().querySelector('.je-subsync-close').click();
  await new Promise(done => setTimeout(done, 100));
  assert.equal(again.isPaused(), true);
});

test('switching from cues to ASS, or turning subtitles off, while open makes the lines unusable', async t => {
  for (const change of ['ass', 'off']) {
    const h = setup(t);
    h.JE.toggleSubtitleSync();
    await flush();
    h.tracks[0].mode = 'disabled';
    if (change === 'ass') {
      const parent = h.document.createElement('div');
      parent.className = 'libassjs-canvas-parent';
      h.video.parentElement.append(parent);
    }
    h.row('buttering me up').querySelector('.je-subsync-line').click();
    assert.deepEqual(h.offsets, [], change);
    assert.match(h.text('.je-subsync-status'), /don't match the subtitles on screen/, change);
  }
});

test('an ASS switch while the lines load looks them up again for the new track', async t => {
  const GERMAN = { TrackEvents: STREAM.TrackEvents.map((e, i) => ({ ...e, Text: 'Deutsche Zeile ' + i })) };
  let release;
  let calls = 0;
  const h = setup(t, { renderer: 'ass', jf: (path) => {
    calls++;
    if (calls === 1) return new Promise(resolve => { release = () => resolve(structuredClone(STREAM)); });
    return Promise.resolve(structuredClone(path.includes('/Subtitles/3/') ? GERMAN : STREAM));
  } });
  h.JE.toggleSubtitleSync();
  await flush();
  // jellyfin-web switches to ASS track 3: a new libass surface, and the server learns of it.
  const fresh = h.document.createElement('div');
  fresh.className = 'libassjs-canvas-parent';
  h.document.querySelector('.libassjs-canvas-parent').replaceWith(fresh);
  h.session.PlayState.SubtitleStreamIndex = 3;
  release();
  await flush(20);
  h.report(); // the report after the switch
  await flush(20);
  assert.equal(calls, 2);
  assert.match(h.rows()[0].textContent, /Deutsche Zeile 0/);
});

test('jellyfin-web\'s own offset keys count as setting the offset', async t => {
  const h = setup(t, { renderer: 'ass', slider: '-10.8' });
  const surface = h.document.querySelector('.libassjs-canvas-parent');
  surface.remove();
  h.JE.addSubtitleSyncButton();
  h.video.parentElement.append(surface);
  h.JE.addSubtitleSyncButton(); // the surface appears with a stale slider
  // G then H: jellyfin-web's update() goes through the slider's updateOffset.
  h.sliderEl.updateOffset(-10.9);
  h.sliderEl.updateOffset(-10.8);
  await openReported(h);
  assert.equal(h.text('.je-subsync-offset'), 'Offset -10.8 s');
  h.row('Aah!').querySelector('.je-subsync-jump').click();
  assert.ok(Math.abs(h.video.currentTime - 121.1) < 1e-9);
});

test('opening over JE\'s pause screen puts it away first', async t => {
  const h = setup(t);
  let hidden = 0;
  h.JE.pauseScreenInstance = { hideOverlay: () => { hidden++; h.document.documentElement.classList.remove('pause-screen-active'); } };
  h.document.documentElement.classList.add('pause-screen-active');
  h.JE.toggleSubtitleSync();
  assert.equal(hidden, 1);
  assert.equal(h.document.activeElement, h.overlay().querySelector('.je-subsync-input'));
});

test('subtitles turned off while the lines load are looked up again, not listed as burned in', async t => {
  for (const renderer of ['cues', 'ass']) {
    let release;
    let calls = 0;
    const h = setup(t, { renderer, jf: () => { calls++; return new Promise(resolve => { release = () => resolve(structuredClone(STREAM)); }); } });
    h.JE.toggleSubtitleSync();
    await flush();
    if (renderer === 'cues') h.tracks[0].mode = 'disabled';
    else h.document.querySelector('.libassjs-canvas-parent').remove();
    h.session.PlayState.SubtitleStreamIndex = -1;
    release();
    await flush(20);
    h.report(); // the report after subtitles went off
    await flush(20);
    assert.equal(calls, 1, renderer);
    assert.equal(h.overlay().querySelectorAll('.je-subsync-row').length, 0, renderer);
    assert.match(h.text('.je-subsync-status'), /Turn on a subtitle track first/, renderer);
  }
});

/** STREAM with every line 5 s later: another file of the same subtitles, retimed. */
const RETIMED = { TrackEvents: STREAM.TrackEvents.map(e => ({ ...e, StartPositionTicks: e.StartPositionTicks + 5 * TICKS, EndPositionTicks: e.EndPositionTicks + 5 * TICKS })) };
const retimedCues = () => RETIMED.TrackEvents.map(e => ({ startTime: e.StartPositionTicks / TICKS, text: e.Text.replace(/\\N/g, '\n').replace(/\{\\[^}]*\}/g, '') }));

test('a switch to a retimed file with the same text is a track change, not an offset', async t => {
  const h = setup(t, { jf: async (path) => { h.requests.push({ path }); return structuredClone(path.includes('/Subtitles/3/') ? RETIMED : STREAM); } });
  h.setPaused(true);
  h.JE.addSubtitleSyncButton();
  // jellyfin-web switches to track 3: new cue objects with the same text, 5 s later.
  h.tracks[0].cues = retimedCues();
  h.trackListChanged();
  h.session.PlayState.SubtitleStreamIndex = 3;
  h.JE.toggleSubtitleSync();
  await flush();
  assert.deepEqual(h.requests, [], 'waits for the report naming the new track');
  h.report();
  await flush();
  assert.deepEqual(h.requests.map(r => r.path), ['/Videos/item1/src1/Subtitles/3/0/Stream.js']);
  assert.equal(h.text('.je-subsync-offset'), 'Offset 0.0 s');
  h.row('buttering me up').querySelector('.je-subsync-line').click();
  assert.deepEqual(h.offsets, [-4]);
});

test('a retimed same-text switch while the dialog is open makes the lines unusable', async t => {
  const h = setup(t);
  h.JE.toggleSubtitleSync();
  await flush();
  h.tracks[0].cues = retimedCues();
  h.row('buttering me up').querySelector('.je-subsync-line').click();
  assert.deepEqual(h.offsets, []);
  assert.match(h.text('.je-subsync-status'), /don't match the subtitles on screen/);
});

test('subtitles turned off during the load wait for a report sent after that, not the pause report', async t => {
  let release;
  let calls = 0;
  const h = setup(t, { jf: () => { calls++; return new Promise(resolve => { release = () => resolve(structuredClone(STREAM)); }); } });
  h.JE.toggleSubtitleSync(); // pauses: jellyfin-web reports subtitle track 2
  await flush();
  h.tracks[0].mode = 'disabled';
  h.session.PlayState.SubtitleStreamIndex = -1; // not reported yet
  release();
  await flush(20);
  assert.equal(h.overlay().querySelectorAll('.je-subsync-row').length, 0);
  assert.match(h.text('.je-subsync-status'), /Loading/);
  h.report();
  await flush(20);
  assert.equal(calls, 1);
  assert.match(h.text('.je-subsync-status'), /Turn on a subtitle track first/);
});

test('a retimed same-text switch during the load waits for the report naming the new track', async t => {
  let release;
  let calls = 0;
  const h = setup(t, { jf: (path) => {
    calls++;
    h.requests.push({ path });
    if (calls === 1) return new Promise(resolve => { release = () => resolve(structuredClone(STREAM)); });
    return Promise.resolve(structuredClone(path.includes('/Subtitles/3/') ? RETIMED : STREAM));
  } });
  h.JE.toggleSubtitleSync();
  await flush();
  h.tracks[0].cues = retimedCues();
  h.session.PlayState.SubtitleStreamIndex = 3; // not reported yet
  release();
  await flush(20);
  assert.equal(h.overlay().querySelectorAll('.je-subsync-row').length, 0);
  h.report();
  await flush(20);
  assert.deepEqual(h.requests.map(r => r.path), ['/Videos/item1/src1/Subtitles/2/0/Stream.js', '/Videos/item1/src1/Subtitles/3/0/Stream.js']);
  h.row('buttering me up').querySelector('.je-subsync-line').click();
  assert.deepEqual(h.offsets, [-4]);
});

test('with too few cues to measure, a new cue track counts as offset 0 until the offset is set', async t => {
  // Mostly repeated text: the cues can't tell the applied offset.
  const events = [ev(10, 11, 'Alpha one'), ev(56, 58, 'Buttering me up')];
  for (let i = 0; i < 20; i++) events.push(ev(70 + i * 2, 71 + i * 2, 'Yes.'));
  const SPARSE = { TrackEvents: events };
  const cues = SPARSE.TrackEvents.map(e => ({ startTime: e.StartPositionTicks / TICKS, text: e.Text }));
  const h = setup(t, { data: SPARSE, cues, slider: '-6.7' }); // jellyfin-web reset the offset; its slider says -6.7
  h.tracks[0].mode = 'disabled';
  h.JE.addSubtitleSyncButton(); // a page update before the cues are shown
  h.tracks[0].mode = 'showing';
  h.JE.addSubtitleSyncButton(); // the page update that sees the new cues
  await openReported(h);
  assert.equal(h.text('.je-subsync-offset'), 'Offset 0.0 s');
  h.row('Buttering me up').querySelector('.je-subsync-jump').click();
  assert.equal(h.video.currentTime, 56);
  h.JE.setSubtitleOffset(-2);
  await openReported(h);
  assert.equal(h.text('.je-subsync-offset'), 'Offset -2.0 s');
});

for (const earlier of [30, 64.88]) test(`an earlier pause still on the server (at ${earlier} s) is not taken for the dialog's own pause report`, async t => {
  // The server holds a pause on track 2; since then the player switched to track 3 (same text,
  // 5 s later) and resumed, and those reports have not arrived. Even a pause close to where the
  // dialog opens can't stand in for a report sent after the switch.
  const h = setup(t, { before: { IsPaused: true, PositionTicks: Math.round(earlier * TICKS) }, pauseReports: false,
    jf: async (path) => { h.requests.push({ path }); return structuredClone(path.includes('/Subtitles/3/') ? RETIMED : STREAM); } });
  h.JE.addSubtitleSyncButton(); // the page update before the switch
  h.tracks[0].cues = retimedCues();
  h.session.PlayState.SubtitleStreamIndex = 3;
  h.JE.addSubtitleSyncButton(); // the page update that sees the new cues
  h.JE.toggleSubtitleSync(); // pauses at 64.98 s; its report is on its way
  await flush();
  assert.deepEqual(h.requests, []);
  h.report();
  await flush();
  assert.deepEqual(h.requests.map(r => r.path), ['/Videos/item1/src1/Subtitles/3/0/Stream.js']);
  h.row('buttering me up').querySelector('.je-subsync-line').click();
  assert.deepEqual(h.offsets, [-4]);
});

test('an offset set before the page noticed a new renderer still counts as set', async t => {
  const h = setup(t, { renderer: 'ass', slider: '-6.7' });
  const surface = h.document.querySelector('.libassjs-canvas-parent');
  surface.remove();
  h.JE.addSubtitleSyncButton();
  h.video.parentElement.append(surface); // a new ASS track, not yet seen by a page update
  h.JE.setSubtitleOffset(-2);
  await openReported(h);
  assert.equal(h.text('.je-subsync-offset'), 'Offset -2.0 s');
  h.row('Aah!').querySelector('.je-subsync-jump').click();
  assert.ok(Math.abs(h.video.currentTime - 112.3) < 1e-9);
});

// ── Keys, closing and stale answers ──────────────────────────────────────────────────────────

test('keys typed in the dialog never reach the player; Escape closes and resumes', async t => {
  const h = setup(t);
  h.load('enhanced/events.js');
  const reached = [];
  h.document.addEventListener('keydown', e => reached.push(e.key)); // jellyfin-web's player keys
  h.document.addEventListener('keydown', h.JE.keyListener, true);
  let menuOpened = 0;
  h.document.querySelector('.btnSubtitles').addEventListener('click', () => menuOpened++);
  h.document.body.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'S', shiftKey: true, bubbles: true }));
  assert.ok(h.overlay(), 'Shift+S opens the dialog');
  assert.equal(menuOpened, 0);
  await flush();
  const input = h.overlay().querySelector('.je-subsync-input');
  input.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: ' ', bubbles: true }));
  input.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  assert.equal(h.document.activeElement.closest('.je-subsync-row').classList.contains('is-current'), true, 'ArrowDown enters the list at the highlighted line');
  // A row button has focus: JE's own S (Subtitle Menu) must not fire either.
  h.document.activeElement.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 's', bubbles: true }));
  assert.equal(menuOpened, 0);
  assert.deepEqual(reached, [], 'no key reached the player\'s own listener');
  h.document.activeElement.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(h.overlay(), null);
  assert.equal(h.isPaused(), false);
});

test('on a phone Back closes the dialog, and the film stays and plays on', async t => {
  const h = setup(t);
  await checkPhoneBack(h, { open: () => openReported(h), find: h.overlay });
  assert.equal(h.isPaused(), false);
});

test('the shortcut closes the dialog from a line', async t => {
  const h = setup(t);
  h.JE.toggleSubtitleSync();
  await flush();
  const line = h.overlay().querySelector('.je-subsync-line');
  line.focus();
  line.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'S', shiftKey: true, bubbles: true }));
  assert.equal(h.overlay(), null);
});

test('on a keyboard with other letters the same key opens and closes the dialog', async t => {
  const h = setup(t);
  h.load('enhanced/events.js');
  h.document.addEventListener('keydown', h.JE.keyListener, true);
  // What a browser reports for Shift and the key S with a Russian layout.
  const press = target => target.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: '\u042b', code: 'KeyS', shiftKey: true, bubbles: true, cancelable: true }));
  press(h.document.body);
  await flush();
  const line = h.overlay()?.querySelector('.je-subsync-line');
  assert.ok(line, 'it opens');
  line.focus();
  press(line);
  assert.equal(h.overlay(), null, 'it closes');
});

test('a dialog opened on paused playback leaves it paused', async t => {
  const h = setup(t);
  h.setPaused(true);
  h.JE.toggleSubtitleSync();
  await flush();
  h.row('buttering me up').querySelector('.je-subsync-line').click();
  assert.deepEqual(h.offsets, [-9]);
  assert.equal(h.isPaused(), true);
});

test('an answer that arrives after the dialog closed or the video changed is dropped', async t => {
  let release;
  const h = setup(t, { jf: () => new Promise(resolve => { release = () => resolve(structuredClone(STREAM)); }) });
  h.JE.toggleSubtitleSync();
  await flush();
  h.JE.toggleSubtitleSync(); // close while the lines are loading
  assert.equal(h.overlay(), null);
  release();
  await flush();
  assert.equal(h.document.querySelector('.je-subsync-row'), null);

  const v = setup(t);
  v.JE.toggleSubtitleSync();
  v.video.dispatchEvent(new v.window.Event('emptied')); // the source changed (next episode)
  await flush();
  assert.equal(v.overlay(), null);
  assert.equal(v.isPaused(), true, 'not resumed onto a different source');
});

test('leaving the player closes the dialog without resuming', async t => {
  const h = setup(t);
  h.JE.toggleSubtitleSync();
  await flush();
  h.window.location.hash = '#/home';
  h.window.dispatchEvent(new h.window.HashChangeEvent('hashchange'));
  assert.equal(h.overlay(), null);
  assert.equal(h.isPaused(), true);
});
