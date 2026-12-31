// Active Streams header widget: visibility, admin-only broadcast and identity ownership.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, englishT, plain } from '../helpers/harness.mjs';
import { chromeJs, fakeSession, isBaseline, settle } from './helpers.mjs';
import { advance } from '../helpers/runtime/clock.mjs';
import { checkPhoneBack } from '../helpers/window-keys.mjs';

const playing = (extra = {}) => ({ UserId: 'u2', UserName: '<b>Viewer</b>', Client: 'Web', DeviceName: 'Chrome', UserHasPrimaryImage: true,
  NowPlayingItem: { Id: 'movie', Name: '<img src=x onerror=alert(1)>', RunTimeTicks: 600000000, ProductionYear: 2020, ImageTags: { Primary: 'tag' },
    MediaStreams: [{ Type: 'Video', Codec: 'h264', BitRate: 8000000 }, { Type: 'Audio', Codec: 'eac3' }] },
  PlayState: { IsPaused: false, PositionTicks: 300000000, PlayMethod: 'Transcode' },
  TranscodingInfo: { IsVideoDirect: false, VideoCodec: 'hevc', AudioCodec: 'aac', Bitrate: 2500000, Width: 1920, Height: 1080, Framerate: 23.976,
    CompletionPercentage: 75, TranscodeReasons: ['AudioCodecNotSupported'] }, ...extra });

function streams(t, { admin = true, allUsers = false, api, prefetched } = {}) {
  let user = 'admin-a', isAdmin = admin;
  const calls = [], navigations = [];
  let bodyChanged = () => {}, joined = null; const live = {};
  const session = fakeSession(() => user);
  const h = createHarness({ html: '<div class="headerRight" id="tray"><button id="native">x</button></div>',
    apiClient: { getCurrentUserId: () => user, getImageUrl: (id, o) => `http://jellyfin.test/Items/${id}/Images/${o.type}?tag=${o.tag}` },
    JE: { pluginConfig: { ActiveStreamsEnabled: true, ActiveStreamsAllUsers: allUsers }, session, t: englishT, live: { feature: options => { live[options.name] = options; } },
      takePrefetched: (name, age) => { calls.push(['prefetched', name, age]); return prefetched; },
      helpers: { isAdmin: () => isAdmin, getHeaderButtonTray: () => h.document.getElementById('tray'), getHeaderBottom: () => 60, onBodyMutation: (_id, callback) => { bodyChanged = callback; return { unsubscribe() {} }; } },
      core: { api: { plugin: async (path, options) => {
          calls.push([path, options]);
          const ask = async () => api ? api(path, options) : [];
          // Two equal questions are one, unless the second wants the server as it is now (core/api/api.ts).
          if (options?.method || options?.skipCache) return ask();
          return joined ??= ask().finally(() => { joined = null; });
        } },
        lifecycle: { register: () => { const resources = []; return { track: r => (resources.push(r), r), teardown: () => resources.splice(0).forEach(r => r()) }; } },
        navigation: { onNavigate: fn => { navigations.push(fn); return () => navigations.splice(navigations.indexOf(fn), 1); } } } } });
  t.after(() => {
    // The baseline stylesheet is unparseable (CHR-STREAMS-2); tolerate only that, only for the baseline comparison run.
    if (isBaseline) for (let i = h.errors.length - 1; i >= 0; i--) if (h.errors[i].message === 'Could not parse CSS stylesheet') h.errors.splice(i, 1);
    h.close();
  });
  h.load(chromeJs('extras/active-streams.js'));
  const $ = selector => h.document.querySelector(selector);
  return { ...h, calls, navigations, session, $, bodyChanged: () => bodyChanged(), live, follow: change => live['active-streams'].apply(change), reads: () => calls.filter(([path]) => path === '/active-streams/sessions').length,
    posts: () => calls.filter(([path]) => path === '/active-streams/broadcast'),
    signIn(next, nextAdmin) { user = next; isAdmin = nextAdmin; },
    open() { $('#je-active-streams').click(); } };
}

test('active streams: an administrator gets the header counter, the panel and the broadcast control', async t => {
  const h = streams(t, { prefetched: [playing()] });
  h.JE.activeStreams.initialize();
  await settle();
  const button = h.$('#je-active-streams');
  assert.equal(h.$('#tray').firstElementChild, button, 'counter is inserted first in the shared tray');
  assert.deepEqual(h.calls[0], ['prefetched', 'ActiveStreamSessions', 5000]);
  assert.equal(h.reads(), 0, 'the fresh bootstrap copy serves the first count');
  assert.equal(button.title, '1 Active Stream');
  assert.equal(button.querySelector('.je-as-sup').textContent, '1');
  assert.ok(button.classList.contains('je-as-active'));
  assert.ok(h.$('#je-active-streams-panel .je-as-broadcast-btn'));
  h.open();
  assert.equal(h.$('#je-active-streams-panel').style.top, '62px');
});

test('active streams: header and theme are read when something shows them, not while JE starts or on a navigation', async t => {
  let sessions = [];
  const h = streams(t, { api: async () => sessions });
  let measured = 0, themed = 0, bottom = 60;
  h.JE.helpers.getHeaderBottom = () => { measured++; return bottom; };
  h.JE.themer = { getThemeVariables: () => { themed++; return { primaryAccent: 'rgb(1, 2, 3)' }; } };
  const accent = () => h.document.documentElement.style.getPropertyValue('--je-as-accent');
  const panel = () => h.$('#je-active-streams-panel');
  h.JE.activeStreams.initialize(); await settle();
  h.navigations.forEach(fn => fn()); await settle();
  assert.deepEqual([measured, themed], [0, 0], 'nobody is streaming and the panel is closed');

  h.open();
  assert.deepEqual([measured, themed, panel().style.top, accent()], [1, 1, '62px', 'rgb(1, 2, 3)'], 'both are there as the panel opens');
  await settle();
  h.open(); bottom = 100; h.open();
  assert.equal(panel().style.top, '102px', 'a header that has grown since is followed');
  h.open(); bottom = 0; h.open();
  assert.equal(panel().style.top, '', 'no header on screen: the place of the stylesheet');
  h.open(); await settle();

  h.document.documentElement.style.removeProperty('--je-as-accent');
  sessions = [playing()];
  await advance(20_000);
  h.navigations.forEach(fn => fn()); await settle();
  assert.ok(h.$('#je-active-streams').classList.contains('je-as-active'));
  assert.equal(accent(), 'rgb(1, 2, 3)', 'the count of running streams has the accent colour');
});

test('active streams: visibility follows the admin policy and ActiveStreamsAllUsers', async t => {
  const hidden = streams(t, { admin: false });
  hidden.JE.activeStreams.initialize();
  assert.equal(hidden.$('#je-active-streams'), null);
  const viewer = streams(t, { admin: false, allUsers: true });
  viewer.JE.activeStreams.initialize();
  await settle();
  assert.ok(viewer.$('#je-active-streams'));
  assert.equal(viewer.$('.je-as-broadcast-btn'), null, 'non-admins never get the broadcast control');
});

test('active streams: opening the panel renders escaped sessions, badges, progress and the admin IP', async t => {
  const h = streams(t, { api: async () => [playing({ RemoteEndPoint: '10.0.0.5' }), { UserName: 'idle' }] });
  h.JE.activeStreams.initialize(); await settle();
  h.open(); await settle();
  const card = h.$('.je-as-card');
  assert.equal(h.$('.je-as-panel-title').textContent, '1 Active Stream');
  assert.equal(card.querySelector('.je-as-card-title-link').textContent, '<img src=x onerror=alert(1)>');
  assert.equal(h.document.querySelector('.je-as-card img[onerror]'), null);
  assert.deepEqual([...card.querySelectorAll('.je-as-badge')].map(b => b.textContent),
    ['Transcoding', 'HEVC', 'AAC', '2.5 Mbps', '1920×1080', '24fps', 'Audio Codec Not Supported', 'EAC3 → AAC']);
  assert.equal(card.querySelector('.je-as-progress-time').textContent, '0:30 / 1:00');
  assert.equal(card.querySelector('.je-as-progress-fill').style.width, '50%');
  assert.equal(card.querySelector('.je-as-transcode-fill').style.width, '75%');
  assert.ok([...card.querySelectorAll('.je-as-user span')].some(span => span.textContent === '10.0.0.5'));
  assert.match(h.$('.je-as-panel-footer').textContent, /^Updated /);
});

test('active streams: broadcast sends once without retry and reports the result', async t => {
  const h = streams(t, { api: async path => path.endsWith('broadcast') ? { sent: 2, skipped: 1, errors: ['x'] } : [] });
  h.JE.activeStreams.initialize(); await settle();
  h.open(); await settle();
  h.$('.je-as-broadcast-btn').click();
  h.$('.je-as-broadcast-textarea').value = ' Restarting ';
  h.$('.je-as-broadcast-send').click(); await settle();
  assert.deepEqual(plain(h.posts()), [['/active-streams/broadcast', { method: 'POST', body: { header: null, text: 'Restarting', timeoutMs: 10000 }, skipRetry: true }]]);
  assert.equal(h.$('.je-as-broadcast-result').textContent, 'Sent to 2 of 3 sessions (1 error)');
  assert.ok(h.$('.je-as-broadcast-result').classList.contains('je-as-broadcast-ok'));
});

test('active streams: an HTTP broadcast failure surfaces the server response body', async t => {
  const h = streams(t, { api: async path => { if (path.endsWith('broadcast')) throw Object.assign(new Error('403'), { status: 403, responseText: 'Forbidden' }); return []; } });
  h.JE.activeStreams.initialize(); await settle();
  h.open(); await settle();
  h.$('.je-as-broadcast-btn').click();
  h.$('.je-as-broadcast-textarea').value = 'hi';
  h.$('.je-as-broadcast-send').click(); await settle();
  assert.equal(h.$('.je-as-broadcast-result').textContent, 'Failed: Forbidden');
});

test('active streams: an account switch tears down and the next account is rebuilt with its own policy', async t => {
  const h = streams(t);
  h.JE.activeStreams.initialize(); await settle();
  h.signIn('viewer-b', false);
  h.JE.pluginConfig.ActiveStreamsAllUsers = true;
  const epoch = h.session.change();
  assert.equal(h.$('#je-active-streams'), null);
  assert.equal(h.$('#je-active-streams-panel'), null);
  h.document.dispatchEvent(new h.window.CustomEvent('je:user-data-loaded', { detail: { userId: 'viewer-b', epoch } }));
  await settle();
  assert.ok(h.$('#je-active-streams'));
  assert.equal(h.$('.je-as-broadcast-btn'), null);
});

// CHR-STREAMS-1: work started for one account must never act as or render for another.
test('CHR-STREAMS-1 active streams: a broadcast form left from an admin account cannot send as the next account', async t => {
  const h = streams(t);
  h.JE.activeStreams.initialize(); await settle();
  h.open(); await settle();
  h.$('.je-as-broadcast-btn').click();
  h.$('.je-as-broadcast-textarea').value = 'hello';
  h.signIn('viewer-b', false); // credentials replaced; the reset has not been delivered yet
  h.$('.je-as-broadcast-send').click(); await settle();
  assert.equal(h.posts().length, 0, 'no broadcast with the next account\'s credentials');
  assert.equal(h.$('#je-active-streams-panel'), null, 'the stale admin panel is removed');
});

test('CHR-STREAMS-1 active streams: an admin session read resolving after an account switch is not shown', async t => {
  const pending = deferred();
  const h = streams(t, { api: () => pending.promise });
  h.JE.activeStreams.initialize(); await settle();
  h.signIn('viewer-b', false);
  h.open();
  pending.resolve([playing({ RemoteEndPoint: '10.0.0.5' })]);
  await settle();
  assert.equal(h.document.body.textContent.includes('10.0.0.5'), false, 'admin-only IP not rendered for the next account');
  assert.equal(h.$('.je-as-card'), null);
});

// CHR-STREAMS-2: a missing selector dropped the timeout row and timeout label styles.
test('CHR-STREAMS-2 active streams: the broadcast timeout row and label styles are present', async t => {
  const h = streams(t);
  h.JE.activeStreams.initialize(); await settle();
  const rules = [...h.$('#je-active-streams-styles').sheet.cssRules].map(rule => rule.selectorText);
  assert.ok(rules.includes('.je-as-broadcast-timeout-row'));
  assert.ok(rules.includes('.je-as-broadcast-timeout-label'));
});

// CHR-STREAMS-3: a non-array body threw an unhandled TypeError instead of showing the error state.
test('CHR-STREAMS-3 active streams: a malformed sessions body shows the failure state', async t => {
  const h = streams(t, { api: async () => ({ error: 'proxy page' }) });
  let unhandled = 0; const count = () => unhandled++; process.on('unhandledRejection', count); t.after(() => process.off('unhandledRejection', count));
  h.JE.activeStreams.initialize(); await settle();
  assert.equal(unhandled, 0);
  assert.equal(h.$('#je-active-streams').title, 'Sessions unavailable');
  assert.ok(h.$('#je-active-streams').classList.contains('je-as-err'));
});

// CHR-STREAMS-4: boot and the user-data reload both initialize; listeners must not double.
test('CHR-STREAMS-4 active streams: repeated initialization for the same account reads once per navigation', async t => {
  const h = streams(t);
  h.JE.activeStreams.initialize(); await settle();
  h.document.dispatchEvent(new h.window.CustomEvent('je:user-data-loaded', { detail: { userId: 'admin-a', epoch: h.session.epoch } }));
  await advance(20_000);
  const before = h.reads();
  for (const navigate of [...h.navigations]) navigate();
  await settle();
  assert.equal(h.reads() - before, 1);
  assert.equal(h.document.querySelectorAll('#je-active-streams').length, 1);
});

test('CHR-STREAMS-5 active streams: a stale user-data announcement for a replaced account is ignored', async t => {
  const h = streams(t);
  const stale = h.session.epoch;
  h.session.change();
  h.document.dispatchEvent(new h.window.CustomEvent('je:user-data-loaded', { detail: { userId: 'admin-a', epoch: stale } }));
  await settle();
  assert.equal(h.$('#je-active-streams'), null);
});

// Upstream 51064707: a direct stream (remuxed, video copied) is labelled as one instead of as direct play.
test('active streams: a direct stream is labelled Direct Stream, direct play stays Direct Play', async t => {
  const direct = method => playing({ PlayState: { IsPaused: false, PositionTicks: 300000000, PlayMethod: method }, TranscodingInfo: null });
  const h = streams(t, { api: async () => [direct('DirectStream'), { ...direct('DirectPlay'), UserId: 'u3' }] });
  h.JE.activeStreams.initialize(); await settle();
  h.open(); await settle();
  const [stream, play] = [...h.document.querySelectorAll('.je-as-card')];
  const first = card => card.querySelector('.je-as-badge');
  assert.equal(first(stream).textContent, 'Direct Stream');
  assert.ok(first(stream).classList.contains('je-as-badge-stream'));
  assert.equal(first(play).textContent, 'Direct Play');
  assert.ok(first(play).classList.contains('je-as-badge-direct'));
});

async function broadcastForm(t, broadcast) {
  const h = streams(t, { api: async path => path.endsWith('broadcast') ? broadcast() : [] });
  h.JE.activeStreams.initialize(); await settle();
  h.open(); await settle();
  h.$('.je-as-broadcast-btn').click();
  const text = h.$('.je-as-broadcast-textarea');
  return { ...h, text, isOpen: () => h.$('.je-as-broadcast-form').classList.contains('je-as-broadcast-form-open'),
    type(value) { text.value = value; text.dispatchEvent(new h.window.Event('input', { bubbles: true })); },
    async send() { h.$('.je-as-broadcast-send').click(); await settle(); } };
}
test('active streams: a broadcast that failed keeps the message and the reason', async t => {
  const h = await broadcastForm(t, () => { throw new Error('offline'); });
  h.type('A long message'); await h.send(); await advance(10000);
  assert.equal(h.isOpen(), true); assert.equal(h.text.value, 'A long message');
  assert.match(h.$('.je-as-broadcast-result').textContent, /^Failed: .*offline/);
});
test('active streams: the form of a sent broadcast closes by itself, but not over a new message', async t => {
  const h = await broadcastForm(t, () => ({ sent: 1, skipped: 0, errors: [] }));
  h.type('First'); await h.send(); await advance(3100);
  assert.equal(h.isOpen(), false); assert.equal(h.text.value, '');
  h.$('.je-as-broadcast-btn').click(); h.type('Second'); await h.send(); await advance(1000);
  h.type('Third'); await advance(10000);
  assert.equal(h.isOpen(), true); assert.equal(h.text.value, 'Third');
  await h.send(); await advance(1000);
  h.$('.je-as-broadcast-cancel').click(); h.$('.je-as-broadcast-btn').click(); h.text.value = 'Fourth'; await advance(10000);
  assert.equal(h.isOpen(), true); assert.equal(h.text.value, 'Fourth');
});

test('active streams: the panel takes the keyboard as it opens, and Escape or a remote\'s Back closes it', async t => {
  const h = streams(t, { api: async () => [playing()] });
  h.JE.core.ui = { isTvBackKey: event => event.keyCode === 10009, swallowTvBack: () => h.calls.push(['swallowed']) };
  h.JE.activeStreams.initialize(); await settle();
  const button = h.$('#je-active-streams'), panel = h.$('#je-active-streams-panel'), isOpen = () => panel.classList.contains('je-as-panel-open');
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.deepEqual([panel.getAttribute('role'), panel.getAttribute('aria-label')], ['dialog', 'Active Streams']);
  for (const init of [{ key: 'Escape' }, { key: 'Unidentified', keyCode: 10009 }]) {
    button.focus(); button.click(); await settle();
    assert.ok(isOpen()); assert.equal(button.getAttribute('aria-expanded'), 'true');
    assert.equal(h.document.activeElement, panel, 'the focus is in the panel');
    const event = new h.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    h.$('.je-as-card-title-link').dispatchEvent(event);
    assert.ok(event.defaultPrevented); assert.ok(!isOpen());
    assert.equal(button.getAttribute('aria-expanded'), 'false'); assert.equal(h.document.activeElement, button, 'and back on the button');
  }
  assert.equal(h.calls.filter(([name]) => name === 'swallowed').length, 2, 'the page behind does not see the same Back');
  const other = h.document.getElementById('native'); button.click(); other.focus(); other.click();
  assert.ok(!isOpen(), 'a click beside it closes it'); assert.equal(h.document.activeElement, other, 'and keeps the focus where it went');
});

test('active streams: on a phone Back closes the panel and the page stays', async t => {
  const h = streams(t, { api: async () => [playing()] });
  h.JE.activeStreams.initialize(); await settle();
  await checkPhoneBack(h, { open: async () => { h.open(); await settle(); }, find: () => h.$('#je-active-streams-panel.je-as-panel-open'), shut: () => h.open(), opens: () => h.document.getElementById('native').click() });
});

test('active streams: the panel closes with the press that opens a title, and on a phone Back from there finds the page without it', async t => {
  const h = streams(t, { api: async () => [playing()] }), { history, location } = h.window;
  h.window.Emby = { Page: { showItem: id => history.pushState({}, '', `#/details?id=${id}`) } };
  h.JE.activeStreams.initialize(); await settle();
  const isOpen = () => !!h.$('#je-active-streams-panel.je-as-panel-open');
  await checkPhoneBack(h, { open: async () => { h.open(); await settle(); }, find: () => h.$('#je-active-streams-panel.je-as-panel-open'), opens: () => h.$('.je-as-card-title-link').click() });
  assert.deepEqual([location.hash, isOpen()], ['#/before', false]);
});

test('active streams: a title is loaded anew over a page of JE\'s that Jellyfin\'s router does not know, and left alone on its own page', async t => {
  const h = streams(t, { api: async () => [playing()] }), opened = [], at = '/details?id=movie&serverId=s';
  h.window.Emby = { Page: { showItem: id => opened.push(id), lastPath: at } };
  h.JE.activeStreams.initialize(); await settle(); h.open(); await settle();
  const press = () => { h.$('.je-as-card-title-link').click(); return [opened.splice(0), h.window.location.hash]; };
  // Firefox: Requests or the Calendar kept the step back to its address from the router, which is still at the film and would load nothing.
  h.window.location.hash = '#/calendar';
  assert.deepEqual(press(), [[], `#!${at}`], 'Jellyfin sends this address on and loads the page');
  h.window.location.hash = `#${at}`;
  assert.deepEqual(press(), [['movie'], `#${at}`]);
});

test('active streams: Escape closes the panel from the page too, gives way to dialogs and text fields, and leaves no listener behind', async t => {
  const h = streams(t, { api: async () => [playing()] });
  const live = new Set();
  const addOrig = h.document.addEventListener.bind(h.document), remOrig = h.document.removeEventListener.bind(h.document);
  const keyOf = (type, fn, opts) => `${type}:${typeof opts === 'boolean' ? opts : !!opts?.capture}`;
  h.document.addEventListener = (type, fn, opts) => {
    live.add({ key: keyOf(type, fn, opts), type, fn });
    return addOrig(type, fn, opts);
  };
  h.document.removeEventListener = (type, fn, opts) => {
    const k = keyOf(type, fn, opts);
    for (const entry of live) if (entry.key === k && entry.fn === fn) { live.delete(entry); break; }
    return remOrig(type, fn, opts);
  };
  const count = type => [...live].filter(entry => entry.type === type).length;
  const press = (target, key = 'Escape') => {
    const event = new h.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  };

  h.JE.activeStreams.initialize(); await settle();
  const button = h.$('#je-active-streams'), panel = h.$('#je-active-streams-panel'), other = h.$('#native');
  const isOpen = () => panel.classList.contains('je-as-panel-open');

  // Tab leaving the panel leaves it open with any typed message intact; Escape from the page closes it and keeps focus there.
  button.focus(); button.click(); await settle();
  h.$('.je-as-broadcast-btn').click();
  const textarea = h.$('.je-as-broadcast-textarea');
  textarea.value = 'Restarting soon';
  textarea.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  press(h.$('.je-as-panel-close'), 'Tab');
  other.focus();
  assert.ok(isOpen(), 'Tab leaving the panel leaves it open');
  assert.equal(textarea.value, 'Restarting soon', 'the typed broadcast message is kept');
  const fromPage = press(other);
  assert.ok(!isOpen(), 'Escape from the page closes the open panel');
  assert.ok(fromPage.defaultPrevented, 'Escape from the page is handled by the open panel');
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(h.document.activeElement, other, 'focus stays where the person is outside the panel');
  assert.equal(count('keydown'), 0, 'no Escape listener stays behind once closed');

  // Reopening still has the typed broadcast message; Escape inside the panel's own field still closes before an earlier document bubble listener (like native-tabs' TV Back) and returns focus to the header button.
  let earlierBack = 0;
  const pageBack = ev => { if (!ev.defaultPrevented && ev.key === 'Escape') { earlierBack++; ev.preventDefault(); } };
  addOrig('keydown', pageBack);
  button.click(); await settle();
  assert.equal(textarea.value, 'Restarting soon');
  textarea.focus();
  assert.ok(press(textarea).defaultPrevented);
  assert.ok(!isOpen());
  assert.equal(earlierBack, 0, 'the panel listener takes Escape before earlier document bubble listeners');
  assert.equal(h.document.activeElement, button);
  assert.equal(count('keydown'), 0);
  remOrig('keydown', pageBack);

  // Open Jellyfin dialog (window bubble listener) gets Escape first; the next Escape closes Active Streams.
  button.click(); await settle();
  const jfDlg = h.document.createElement('div');
  jfDlg.className = 'dialogContainer';
  jfDlg.innerHTML = '<div class="dialog opened"><button id="jf-dlg-btn">OK</button></div>';
  h.document.body.appendChild(jfDlg);
  const closeJfDlg = ev => { if (ev.key === 'Escape') { jfDlg.remove(); h.window.removeEventListener('keydown', closeJfDlg); } };
  h.window.addEventListener('keydown', closeJfDlg);
  const jfBtn = h.$('#jf-dlg-btn'); jfBtn.focus();
  press(jfBtn);
  assert.equal(h.$('.dialogContainer'), null, 'the Jellyfin dialog on top closes first');
  assert.ok(isOpen(), 'one press closes one thing: Active Streams stays open');
  other.focus(); press(other);
  assert.ok(!isOpen(), 'the second Escape closes Active Streams');

  // Open MUI menu gets Escape first; a keepMounted hidden MUI menu does not block Escape.
  button.click(); await settle();
  const muiMenu = h.document.createElement('div');
  muiMenu.className = 'MuiModal-root';
  muiMenu.innerHTML = '<ul role="menu"><li tabindex="0" id="mui-item">Profile</li></ul>';
  h.document.body.appendChild(muiMenu);
  const muiItem = h.$('#mui-item'); muiItem.focus();
  assert.equal(press(muiItem).defaultPrevented, false, 'an open Jellyfin menu gets Escape untouched');
  assert.ok(isOpen());
  muiMenu.classList.add('MuiModal-hidden');
  other.focus();
  assert.ok(press(other).defaultPrevented, 'a closed keepMounted menu does not block Escape');
  assert.ok(!isOpen());
  muiMenu.remove();

  // A JE window opened over the panel (document bubble listener registered later, like Settings) gets Escape first.
  button.click(); await settle();
  const jePanel = h.document.createElement('div');
  jePanel.id = 'jellyfin-enhanced-panel';
  jePanel.setAttribute('role', 'dialog');
  jePanel.setAttribute('aria-modal', 'true');
  jePanel.innerHTML = '<button id="je-win-btn">Done</button>';
  h.document.body.appendChild(jePanel);
  const closeJePanel = ev => { if (ev.key === 'Escape') { ev.stopPropagation(); jePanel.remove(); h.document.removeEventListener('keydown', closeJePanel); } };
  h.document.addEventListener('keydown', closeJePanel);
  const jeBtn = h.$('#je-win-btn'); jeBtn.focus();
  press(jeBtn);
  assert.equal(h.$('#jellyfin-enhanced-panel'), null, 'the JE window over the panel closes first');
  assert.ok(isOpen(), 'Active Streams stays open after that first Escape');
  other.focus(); press(other);
  assert.ok(!isOpen());

  // A closed <dialog aria-modal="true"> (like the More launcher) does not block Escape; an open one does.
  const launcher = h.document.createElement('dialog');
  launcher.id = 'je-header-launcher-panel';
  launcher.setAttribute('aria-modal', 'true');
  h.document.body.appendChild(launcher);
  button.click(); await settle();
  launcher.setAttribute('open', '');
  other.focus();
  assert.equal(press(other).defaultPrevented, false, 'an open dialog blocks Escape');
  assert.ok(isOpen());
  launcher.removeAttribute('open');
  assert.ok(press(other).defaultPrevented, 'a closed dialog does not block Escape');
  assert.ok(!isOpen());
  launcher.remove();

  // Text fields on the page get Escape first; sliders, checkboxes, radios and button-like inputs do not.
  const pageFields = h.document.createElement('div');
  pageFields.innerHTML = '<input type="search" id="p-search"><textarea id="p-text"></textarea><select id="p-select"><option>A</option></select><div id="p-edit" contenteditable="true" tabindex="0"></div><input type="range" id="p-range"><input type="checkbox" id="p-check"><input type="radio" id="p-radio"><input type="button" id="p-btn">';
  h.document.body.appendChild(pageFields);
  Object.defineProperty(h.$('#p-edit'), 'isContentEditable', { value: true }); // jsdom has no contenteditable
  button.click(); await settle();
  for (const id of ['#p-search', '#p-text', '#p-select', '#p-edit']) {
    const field = h.$(id); field.focus();
    const ev = press(field);
    assert.equal(ev.defaultPrevented, false, `${id} on the page gets Escape untouched`);
    assert.ok(isOpen(), `Active Streams stays open while ${id} has focus`);
  }
  for (const id of ['#p-range', '#p-check', '#p-radio', '#p-btn']) {
    const control = h.$(id); control.focus();
    assert.ok(press(control).defaultPrevented, `${id} is not a text field: Escape closes the panel`);
    assert.ok(!isOpen());
    assert.equal(h.document.activeElement, control);
    button.click(); await settle();
  }
  other.focus();
  assert.ok(press(other).defaultPrevented, 'leaving the text field lets Escape close the panel');
  assert.ok(!isOpen());
  assert.equal(h.document.activeElement, other);
  pageFields.remove();

  // Signing out while the panel is open leaves no listener behind.
  button.click(); await settle();
  assert.equal(count('keydown'), 1);
  h.session.change();
  assert.deepEqual([count('keydown'), count('click')], [0, 0], 'no listener stays behind after sign-out');
  assert.equal(press(other).defaultPrevented, false);

  // Switching the feature off live while the panel is open leaves no listener behind.
  h.signIn('admin-b', true);
  h.JE.activeStreams.initialize(); await settle();
  h.$('#je-active-streams').click(); await settle();
  assert.equal(count('keydown'), 1);
  h.JE.pluginConfig.ActiveStreamsEnabled = false;
  h.follow({ words: false });
  assert.deepEqual([count('keydown'), count('click')], [0, 0], 'no listener stays behind when switched off live');
  assert.equal(press(other).defaultPrevented, false);
});

test('active streams: on a TV the panel opens on its first button, and the button that sends a message keeps the highlight', async t => {
  const answer = deferred();
  const h = streams(t, { api: async path => path.endsWith('broadcast') ? answer.promise : [playing()] });
  h.JE.core.ui = { isTvLayout: () => true };
  h.JE.activeStreams.initialize(); await settle();
  h.$('#je-active-streams').focus(); h.open(); await settle();
  const panel = h.$('#je-active-streams-panel'), focused = () => h.document.activeElement;
  assert.ok(focused() !== panel && panel.contains(focused()) && focused().matches('button'), 'from the whole panel no arrow reaches anything');
  h.$('.je-as-broadcast-btn').click(); h.$('.je-as-broadcast-textarea').value = 'Restarting';
  const send = h.$('.je-as-broadcast-send'), look = () => h.window.getComputedStyle(send).opacity;
  const key = (type, repeat) => { const event = new h.window.KeyboardEvent(type, { key: 'Enter', repeat, bubbles: true, cancelable: true }); send.dispatchEvent(event); return event.defaultPrevented; };
  key('keyup'); send.focus(); assert.equal(key('keydown', false), false); send.click(); send.click(); await settle();
  assert.deepEqual([focused() === send, send.disabled, send.getAttribute('aria-disabled'), look(), h.posts().length], [true, false, 'true', '0.5', 1]);
  answer.resolve({ sent: 1, skipped: 0, errors: [] }); await settle();
  assert.deepEqual([send.getAttribute('aria-disabled'), look()], [null, '']);
  assert.equal(key('keydown', true), true, 'the key that sent it, held until the answer is there, does not send it again');
  key('keyup'); assert.equal(key('keydown', false), false, 'the next press does');
});

test('active streams: a refresh of the open panel leaves the focus on the title that had it', async t => {
  let sessions = [playing()];
  const h = streams(t, { api: async () => sessions });
  h.JE.activeStreams.initialize(); await settle();
  h.open(); await settle();
  const link = h.$('.je-as-card-title-link'); link.focus();
  h.$('.je-as-refresh-btn').click(); await settle();
  assert.equal(h.$('.je-as-card-title-link'), link, 'the same one');
  assert.equal(h.document.activeElement, link);
  sessions = []; h.$('.je-as-refresh-btn').click(); await settle();
  assert.equal(h.document.activeElement, h.$('#je-active-streams-panel'), 'the title stopped playing: the panel has it');
});

test('active streams: the panel opens with what the count was read from, and its pictures stay when it is read again', async t => {
  let answer = deferred();
  const h = streams(t, { prefetched: [playing()], api: () => answer.promise });
  h.JE.activeStreams.initialize(); await settle();
  await advance(3000);
  h.open();
  const card = h.$('.je-as-card'), poster = h.$('.je-as-poster'), avatar = h.$('.je-as-avatar');
  assert.ok(card && poster && avatar, 'complete in the press itself, with the server still silent');
  assert.equal(h.$('.je-as-panel-title').textContent, '1 Active Stream');
  assert.match(h.$('.je-as-panel-footer').textContent, /^Updated /);
  answer.resolve([playing({ PlayState: { IsPaused: true, PositionTicks: 450000000, PlayMethod: 'DirectPlay' }, TranscodingInfo: undefined }), playing({ DeviceName: 'Phone' })]);
  await settle();
  assert.deepEqual([h.$('.je-as-card'), h.$('.je-as-poster'), h.$('.je-as-avatar')], [card, poster, avatar], 'nothing drawn anew');
  assert.equal(card.querySelector('.je-as-progress-fill').style.width, '75%');
  assert.equal(card.querySelector('.je-as-progress-time').textContent, '0:45 / 1:00');
  assert.ok(card.querySelector('.je-as-state-paused') && !card.querySelector('.je-as-state-playing'));
  assert.deepEqual([...card.querySelectorAll('.je-as-badge')].map(badge => badge.textContent), ['Direct Play', 'H264', '8.0 Mbps']);
  assert.equal(h.document.querySelectorAll('.je-as-card').length, 2);
  // Nothing of it is left for whoever comes next.
  answer = deferred(); h.JE.pluginConfig.ActiveStreamsAllUsers = true; h.signIn('viewer-b', false);
  const epoch = h.session.change();
  h.document.dispatchEvent(new h.window.CustomEvent('je:user-data-loaded', { detail: { userId: 'viewer-b', epoch } })); await settle();
  h.calls.length = 0; h.open();
  assert.equal(h.document.querySelectorAll('.je-as-card').length, 1, 'only what this user was given with the page');
});

test('active streams: changing pages does not ask again at once, and going to the button asks once', async t => {
  let sessions = [playing()];
  const h = streams(t, { api: async () => sessions });
  h.JE.activeStreams.initialize(); await settle();
  const go = async () => { h.navigations.forEach(fn => fn()); await settle(); };
  const first = h.reads();
  for (let i = 0; i < 5; i++) await go();
  assert.equal(h.reads(), first);
  await advance(20_000); await go(); await go();
  assert.equal(h.reads(), first + 1);
  await advance(5000);
  h.$('#je-active-streams').dispatchEvent(new h.window.Event('pointerenter')); h.open(); await settle();
  assert.equal(h.reads(), first + 2, 'pointer and press share one read');
  await go();
  assert.equal(h.reads(), first + 3, 'an open panel is always kept up to date');
});

test('active streams: Cancel of a broadcast gives the focus back to its button', async t => {
  const h = streams(t); h.JE.activeStreams.initialize(); await settle();
  h.open(); await settle();
  h.$('.je-as-broadcast-btn').click();
  assert.equal(h.document.activeElement, h.$('.je-as-broadcast-textarea'));
  h.$('.je-as-broadcast-cancel').focus(); h.$('.je-as-broadcast-cancel').click();
  assert.equal(h.document.activeElement, h.$('.je-as-broadcast-btn'));
});

test('active streams: OK held too long on Close or broadcast Cancel does not open it again; letting go or clicking works at once', async t => {
  const h = streams(t, { api: async () => [playing()] });
  h.JE.activeStreams.initialize(); await settle();
  const press = (key = 'Enter', repeat = false) => {
    const init = key === 195 ? { key: 'Unidentified', keyCode: 195 } : { key };
    const event = new h.window.KeyboardEvent('keydown', { ...init, repeat, bubbles: true, cancelable: true });
    h.document.activeElement.dispatchEvent(event);
    if (!event.defaultPrevented) h.document.activeElement.click();
    return event;
  };
  const isOpen = () => h.$('#je-active-streams-panel').classList.contains('je-as-panel-open');
  const formOpen = () => h.$('.je-as-broadcast-form').classList.contains('je-as-broadcast-form-open');

  h.$('#je-active-streams').focus(); h.open(); await settle();
  h.$('.je-as-panel-close').focus();
  press();
  assert.equal(isOpen(), false);
  assert.equal(h.document.activeElement, h.$('#je-active-streams'));
  assert.equal(press('Enter', true).defaultPrevented, true, 'held Enter does not reopen Active Streams');
  assert.equal(press(195, true).defaultPrevented, true, 'held Xbox A does not reopen Active Streams');
  assert.equal(isOpen(), false);
  h.document.activeElement.dispatchEvent(new h.window.KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
  press();
  assert.equal(isOpen(), true, 'a fresh press opens it again at once');
  h.$('.je-as-panel-close').focus(); h.$('.je-as-panel-close').click();
  h.$('#je-active-streams').click();
  assert.equal(isOpen(), true, 'a pointer click works at once without keyup');

  h.$('.je-as-broadcast-btn').click();
  assert.equal(formOpen(), true);
  h.$('.je-as-broadcast-cancel').focus();
  press();
  assert.equal(formOpen(), false);
  assert.equal(h.document.activeElement, h.$('.je-as-broadcast-btn'));
  assert.equal(press('Enter', true).defaultPrevented, true, 'held Enter does not reopen broadcast form');
  assert.equal(formOpen(), false);
  h.document.activeElement.dispatchEvent(new h.window.KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
  press();
  assert.equal(formOpen(), true, 'letting go opens broadcast form again');
});

test('active streams: Jellyfin names whoever was active last first; what is on screen keeps its place and its focus', async t => {
  const one = playing(), two = playing({ UserName: 'Second', DeviceName: 'Phone' }), three = playing({ UserName: 'Third', DeviceName: 'TV' });
  let sessions = [one, two];
  const h = streams(t, { api: async () => sessions });
  h.JE.activeStreams.initialize(); await settle(); await advance(3000); h.open(); await settle();
  const links = () => [...h.document.querySelectorAll('.je-as-card-title-link')], before = links();
  before[1].focus();
  for (const next of [[two, one], [three, two, one], [one, three, two]]) {
    sessions = next; h.$('.je-as-refresh-btn').click(); await settle();
    assert.deepEqual(links().slice(0, 2), before, 'in the order they were in, a new one after them');
    assert.equal(h.document.activeElement, before[1]);
  }
  assert.equal(links().length, 3);
  sessions = [three, two]; h.$('.je-as-refresh-btn').click(); await settle();
  assert.equal(links()[0], before[1]); assert.equal(links().length, 2);
});

test('active streams: nothing said before a guard or other rights changed is what the panel opens with', async t => {
  const h = streams(t, { api: () => answer.promise }), cards = () => h.document.querySelectorAll('.je-as-card').length;
  const guard = () => h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed')), rights = () => h.follow({ words: false });
  let answer = deferred();
  h.JE.activeStreams.initialize(); answer.resolve([playing()]); await settle();
  for (const change of [guard, rights]) {
    answer = deferred(); change(); h.open();
    assert.equal(cards(), 0, 'the opening waits for the server');
    answer.resolve([playing()]); await settle();
    assert.equal(cards(), 1);
    // Asked for before the change, answered after it: what is asked for then counts.
    const old = answer = deferred(), kept = change === guard ? 0 : 1; h.$('.je-as-refresh-btn').click();
    answer = deferred(); change();
    assert.equal(cards(), kept, 'a guard empties the open panel, anything else leaves it alone');
    old.resolve([playing(), playing({ DeviceName: 'old' })]); await settle();
    assert.equal(cards(), kept);
    answer.resolve([playing(), playing({ DeviceName: 'Phone' }), playing({ DeviceName: 'TV' })]); await settle();
    assert.equal(cards(), 3);
    h.open(); assert.ok(!h.$('.je-as-panel-open'));
    // Closed, while the header waits for its number.
    await advance(20_000);
    const count = answer = deferred(); h.navigations.forEach(fn => fn());
    answer = deferred(); change(); count.resolve([playing()]); answer.resolve([playing(), playing({ DeviceName: 'Phone' })]); await settle();
    assert.equal(h.$('.je-as-sup').textContent, '2');
  }
});

test('active streams: A of a controller in the Xbox app, held on Send until the answer is there, sends once, and the next press sends again', async t => {
  const answer = deferred();
  const h = streams(t, { api: async path => path.endsWith('broadcast') ? answer.promise : [playing()] });
  h.JE.activeStreams.initialize(); await settle(); h.open(); await settle();
  // Jellyfin's keyboardNavigation.js: this number presses what has the focus, each time it comes.
  h.window.addEventListener('keydown', event => { if (event.keyCode === 195) h.document.activeElement.click(); });
  const key = (type, repeat = false) => h.document.activeElement.dispatchEvent(new h.window.KeyboardEvent(type, { key: 'Unidentified', keyCode: 195, repeat, bubbles: true, cancelable: true }));
  h.$('.je-as-broadcast-btn').click(); h.$('.je-as-broadcast-textarea').value = 'Restarting'; h.$('.je-as-broadcast-send').focus();
  key('keyup'); key('keydown'); key('keydown', true); await settle();
  assert.equal(h.posts().length, 1);
  answer.resolve({ sent: 1, skipped: 0, errors: [] }); await settle();
  key('keydown', true); await settle(); key('keydown', true); await settle();
  assert.equal(h.posts().length, 1, 'still the same press');
  key('keyup'); key('keydown'); await settle();
  assert.equal(h.posts().length, 2);
});

for (const tv of [false, true]) test(`active streams: a guard switched on elsewhere empties the open panel and leaves the focus in it${tv ? ', on a TV on a button' : ''}`, async t => {
  const h = streams(t, { api: () => answer.promise }); if (tv) h.JE.core.ui = { isTvLayout: () => true };
  let answer = deferred();
  h.JE.activeStreams.initialize(); answer.resolve([playing()]); await settle(); h.open(); await settle();
  h.$('.je-as-card-title-link').focus();
  answer = deferred(); h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed'));
  assert.equal(h.$('.je-as-card'), null);
  assert.equal(h.document.activeElement, h.$(tv ? '#je-active-streams-panel button' : '#je-active-streams-panel'), 'so Back still closes it, and a remote\'s arrows go on from there');
});

test('active streams: Spoiler Guard switched on for the server counts at once, before its code is on the page', async t => {
  const h = streams(t, { api: () => answer.promise }), titles = () => h.document.querySelectorAll('.je-as-card').length;
  let answer = deferred();
  h.JE.activeStreams.initialize(); answer.resolve([playing()]); await settle();
  const { config, first, apply } = h.live['active-streams-titles'];
  assert.deepEqual(plain(config), ['SpoilerBlurEnabled', 'SpoilerReplaceTitle', 'SpoilerAdvancedMode'], 'what decides a title'); assert.equal(first, true, 'in the task that puts the setting in place');
  answer = deferred(); apply({}); h.open();
  assert.equal(titles(), 0, 'the opening waits for the server, which hides the title now');
  answer.resolve([playing()]); await settle();
  assert.equal(titles(), 1);
  answer = deferred(); apply({});
  assert.equal(titles(), 0, 'an open panel is emptied too');
});

test('active streams: the button of the header has the last number again when the player is left', async t => {
  let sessions = [playing()];
  const h = streams(t, { api: async () => sessions });
  h.JE.activeStreams.initialize(); await settle(); await advance(60_000);
  const button = h.$('#je-active-streams'), number = () => h.$('#je-active-streams .je-as-sup').textContent;
  assert.equal(number(), '1');
  // The player takes the header away; its own button reads the number anew.
  button.remove(); sessions = [playing(), playing({ DeviceName: 'Phone' })];
  h.bodyChanged(); await settle();
  assert.notEqual(h.$('#je-active-streams'), button); assert.equal(number(), '2');
  h.$('#je-active-streams').remove(); h.$('#tray').prepend(button);
  const reads = h.reads(); h.bodyChanged();
  assert.equal(number(), '2'); assert.equal(h.reads(), reads, 'without asking again');
  // Told while no button was on the page: the player had not shown its own yet.
  await advance(60_000);
  sessions = [playing()]; h.navigations.forEach(fn => fn()); button.remove(); await settle();
  h.$('#tray').prepend(button); h.bodyChanged();
  assert.equal(number(), '1');
});
