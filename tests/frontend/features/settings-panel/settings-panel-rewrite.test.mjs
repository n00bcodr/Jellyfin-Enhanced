import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, englishT, jsonResponse } from '../../helpers/harness.mjs';
import { contractValue } from '../../contracts/fixtures.mjs';
import { countingServer } from '../../helpers/counting-server.mjs';
import { liveFixture } from '../../helpers/live.mjs';
import { advance } from '../../helpers/runtime/clock.mjs';
import { rivalWindow } from '../../helpers/rival-window.mjs';
import { checkPhoneBack } from '../../helpers/window-keys.mjs';

// The settings panel's TypeScript bundles (client/src/features/settings-panel) loaded as the
// production scripts. These cover the defects fixed by the rewrite (SETTINGS-PANEL-*) and the
// registry contract other bundles (admin Media Tags page, item editor) read.

/** The real dialog host with a minimal template, over the real settings save path and contract. */
function panelHarness(t, { revision = 'loaded-r1', isAdmin = false, hostAdmin, ajax, live } = {}) {
  const requests = [];
  const h = createHarness({
    html: '<button id="opener">open</button>',
    JE: {
      pluginConfig: { HelpPanelAutocloseDelay: 60000 },
      userConfig: { settings: { isAdmin, autoPauseEnabled: false }, settingsRevision: revision, shortcuts: { Shortcuts: [] } },
      currentSettings: {},
      t: key => key, toast() {}, keyListener() {}, initializeShortcuts() {}, state: { activeShortcuts: { x: '1' } }, ...(live && { live: live.live }),
      themer: { getThemeVariables: () => ({ panelBg: '#000', secondaryBg: '#111', primaryAccent: '#0af', altAccent: '#222', blur: '0px', textColor: '#fff', logo: '' }) },
    },
    apiClient: { ajax: async request => { requests.push(request); return ajax ? ajax(request) : null; },
      ...(hostAdmin === undefined ? {} : { getCurrentUser: async () => ({ Id: 'user-a', Policy: { IsAdministrator: hostAdmin } }) }) },
    globals: { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) },
  });
  t.after(() => h.close());
  h.load('contracts/bootstrap.js');
  for (const file of ['core/ui-kit.js', 'enhanced/config.js']) h.load(file);
  h.JE.currentSettings = h.JE.loadSettings();
  h.JE.escapeHtml = h.JE.core.ui.escapeHtml;
  h.JE.core.dom ??= { afterNextPaint: callback => { h.window.setTimeout(callback, 20); } };
  h.JE.toCamelCase = value => Object.fromEntries(Object.entries(value).map(([k, v]) => [k.charAt(0).toLowerCase() + k.slice(1), v]));
  h.window.Element.prototype.getClientRects = function () { return [{ width: 1, height: 1 }]; };
  h.load('enhanced/settingspanel/ui-panel.js');
  const ui = h.JE.internals.enhancedUi;
  ui.buildPanelHtml = () => '<div class="panel-header"><div id="jePanelTitle">JE</div><button id="closeSettingsPanel">x</button></div>'
    + '<div class="je-panel-body"><nav class="je-panel-nav"><div class="je-panel-nav-items"></div></nav>'
    + '<div class="je-panel-main"><section class="je-pane" data-pane="ui"><h3 class="je-pane-title">UI</h3></section></div></div>';
  const snapshot = (rev, settings = {}) => contractValue('RevisionedSettingsResponse', { Revision: rev, Settings: { IsAdmin: isAdmin, ...settings } });
  const posts = () => requests.filter(r => r.type === 'POST' && r.url.endsWith('/settings-document')).map(r => JSON.parse(r.data));
  return { ...h, ui, requests, posts, snapshot, panel: () => h.document.getElementById('jellyfin-enhanced-panel') };
}

test('the panel stays open while it is used by keyboard, TV remote or touch, and still closes once left alone', async t => {
  const h = panelHarness(t, { ajax: request => request.type === 'GET' ? h.snapshot('loaded-r1') : null });
  h.JE.pluginConfig.HelpPanelAutocloseDelay = 15000;
  let now = 0, nextId = 1; const timers = new Map();
  h.window.setTimeout = (fn, ms = 0) => { timers.set(nextId, { at: now + Number(ms), fn }); return nextId++; };
  h.window.clearTimeout = id => { timers.delete(id); };
  const advance = ms => { now += ms; for (const [id, timer] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (timer.at <= now && timers.delete(id)) timer.fn(); };
  await h.JE.showEnhancedPanel();
  // No mouse event at all: the pointer never enters the panel.
  const inside = h.panel().querySelector('.je-pane-title');
  const uses = [() => inside.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })),
    () => inside.dispatchEvent(new h.window.FocusEvent('focusin', { bubbles: true })),
    () => inside.dispatchEvent(new h.window.Event('touchstart', { bubbles: true }))];
  for (const use of uses) for (let i = 0; i < 3; i++) { advance(10000); assert.ok(h.panel(), `open ${now / 1000} s after opening, used every 10 s`); use(); }
  advance(14999); assert.ok(h.panel());
  advance(1); assert.equal(h.panel(), null, 'closed once nobody used it for the configured delay');
});

test('a delay meant as seconds does not close the panel the moment it opens', async t => {
  const h = panelHarness(t, { ajax: request => request.type === 'GET' ? h.snapshot('loaded-r1') : null });
  h.JE.pluginConfig.HelpPanelAutocloseDelay = 15;
  await h.JE.showEnhancedPanel();
  await advance(900);
  assert.ok(h.panel(), 'there is time to reach it');
  await advance(200);
  assert.equal(h.panel(), null, 'left alone it still closes');
});

test('SETTINGS-PANEL-01: opening the panel loads the revisioned document and the next save uses its revision', async t => {
  let answer;
  const h = panelHarness(t, { ajax: request => request.type === 'GET' ? answer : { Revision: 'saved-r3' } });
  answer = h.snapshot('other-tab-r2', { AutoPauseEnabled: true });
  const before = h.JE.currentSettings;
  await h.JE.showEnhancedPanel();
  const get = h.requests.find(r => r.type === 'GET');
  assert.match(get.url, /\/JellyfinEnhanced\/user-settings\/user-a\/settings-document\?_=\d+$/, 'the revisioned route, never the unrevisioned settings.json');
  assert.equal(h.JE.userConfig.settingsRevision, 'other-tab-r2', 'content and revision change together');
  assert.equal(h.JE.currentSettings, before, 'the same object, as features and waiting saves hold it');
  assert.equal(h.JE.currentSettings.autoPauseEnabled, true);
  assert.ok(h.panel());
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings, { throwOnError: true });
  assert.equal(h.posts().at(-1).Revision, 'other-tab-r2', 'the panel save is not a spurious conflict');
});

test('SETTINGS-PANEL-01: an unchanged revision keeps the loaded object, so queued edits are never replaced', async t => {
  const h = panelHarness(t, { revision: 'same-r1', ajax: request => request.type === 'GET' ? h.snapshot('same-r1', { AutoPauseEnabled: true }) : null });
  const loaded = h.JE.currentSettings;
  loaded.autoPauseEnabled = 'edited locally';
  await h.JE.showEnhancedPanel();
  assert.equal(h.JE.currentSettings, loaded);
  assert.equal(h.JE.currentSettings.autoPauseEnabled, 'edited locally');
  assert.ok(h.panel());
});

test('SETTINGS-PANEL-01: a local save finishing during the request keeps the newer local document', async t => {
  const pending = deferred();
  const h = panelHarness(t, { revision: 'start-r1', ajax: request => request.type === 'GET' ? pending.promise : null });
  const loaded = h.JE.currentSettings;
  const opening = h.JE.showEnhancedPanel();
  // This tab's own save completed meanwhile (its receipt advanced the revision).
  h.JE.userConfig.settingsRevision = 'local-r2';
  pending.resolve(h.snapshot('server-r3', { AutoPauseEnabled: true }));
  await opening;
  assert.equal(h.JE.currentSettings, loaded);
  assert.equal(h.JE.userConfig.settingsRevision, 'local-r2');
});

test('the panel is on screen in the call that opens it, and an unchanged document costs one request', async t => {
  const answer = deferred();
  let asked = 0;
  const h = panelHarness(t, { ajax: request => request.type === 'GET' ? answer.promise : null });
  h.window.ApiClient.getCurrentUser = async () => { asked++; return { Id: 'user-a', Policy: { IsAdministrator: false } }; };
  const opening = h.JE.showEnhancedPanel();
  const shown = h.panel();
  assert.ok(shown, 'before the server answered');
  answer.resolve(h.snapshot('loaded-r1'));
  await opening;
  assert.equal(h.panel(), shown, 'and it is not built again');
  assert.equal(h.requests.length, 1);
  assert.equal(asked, 0, 'nobody is asked who may have a document that did not change');
});

test('what another device saved is put into the open panel, once, where the user is in it', async t => {
  const answer = deferred();
  const h = panelHarness(t, { ajax: request => request.type === 'GET' ? answer.promise : { Revision: 'saved-r3' } });
  const built = [], template = h.ui.buildPanelHtml;
  h.ui.buildPanelHtml = ctx => { built.push(h.JE.currentSettings.autoPauseEnabled); return template(ctx).replace('<div class="je-panel-nav-items">', '<input id="jePanelSearch"><div class="je-panel-nav-items">')
    .replace('</div></div>', '<section class="je-pane" data-pane="player"><h3 class="je-pane-title">Player</h3></section></div></div>'); };
  const opener = h.document.getElementById('opener');
  opener.focus();
  const opening = h.JE.showEnhancedPanel();
  h.panel().querySelector('[data-tab="player"]').click();
  const search = h.panel().querySelector('#jePanelSearch');
  search.value = 'play';
  answer.resolve(h.snapshot('other-device-r2', { AutoPauseEnabled: true, LastOpenedTab: 'ui' }));
  await opening;
  assert.deepEqual(built, [false, true]);
  assert.equal(h.document.querySelectorAll('#jellyfin-enhanced-panel').length, 1);
  assert.equal(h.panel().querySelector('.je-pane.active').dataset.pane, 'player');
  assert.equal(h.panel().querySelector('#jePanelSearch').value, 'play');
  h.document.getElementById('closeSettingsPanel').click();
  assert.equal(h.document.activeElement, opener, 'focus still goes back to what opened it');
  assert.equal(h.document.querySelector('[inert]'), null);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.posts().map(post => [post.Revision, post.Settings.LastOpenedTab ?? post.Settings.lastOpenedTab]), [['other-device-r2', 'player']],
    'the section chosen meanwhile is saved over the new document, not refused as a conflict');
});

/** The server as another device left it: a save is accepted only on the revision it has, and the read waits for `answer`. */
function otherDevice(h, answer, settings) {
  let revision = 'other-device-r2';
  let saves = 0;
  return {
    reply: request => {
      if (request.type === 'GET') return answer.promise;
      const sent = JSON.parse(request.data);
      if (sent.Revision !== revision) throw { status: 409 };
      revision = `saved-${++saves}`;
      return { Revision: revision };
    },
    arrive: () => answer.resolve(h().snapshot(revision, settings)),
  };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('a setting changed before the newer document has arrived is saved on top of it, and so is every later one', async t => {
  const answer = deferred();
  let h;
  const server = otherDevice(() => h, answer, { AutoPauseEnabled: true, AutoResumeEnabled: false, RuntimeTagOrder: 7 });
  h = panelHarness(t, { ajax: request => server.reply(request) });
  const toasts = [];
  h.JE.toast = message => toasts.push(message);
  const opening = h.JE.showEnhancedPanel();
  const settings = h.JE.currentSettings;
  settings.autoResumeEnabled = true;
  h.JE.setSettingInherited(settings, 'aspectRatioTagOrder', false);
  const save = h.JE.saveUserSettings('settings.json', settings, { throwOnError: true, isCurrent: () => h.JE.currentSettings === settings });
  await flush();
  assert.deepEqual(h.posts(), [], 'nothing is sent on a revision that may be old');
  const before = h.panel();
  server.arrive();
  await opening;
  await save;
  assert.notEqual(h.panel(), before, 'the panel shows what the other device changed');
  const saved = body => [body.Revision, body.Settings.autoPauseEnabled, body.Settings.autoResumeEnabled, body.Settings.runtimeTagOrder, body.Settings.showFrameRateTag];
  assert.deepEqual(h.posts().map(saved), [['other-device-r2', true, true, 7, null]], 'both changes, and what follows the administrator still does');
  assert.equal(h.JE.isSettingInherited(h.JE.currentSettings, 'aspectRatioTagOrder'), false, "the user's own choice of the administrator's value stays their choice");
  assert.equal(h.JE.isSettingInherited(h.JE.currentSettings, 'runtimeTagOrder'), false);
  assert.equal(h.JE.isSettingInherited(h.JE.currentSettings, 'showFrameRateTag'), true);
  h.JE.currentSettings.autoPauseEnabled = false;
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings, { throwOnError: true });
  assert.deepEqual(h.posts().slice(1).map(saved), [['saved-1', false, true, 7, null]]);
  assert.deepEqual(toasts, []);
});

test('a setting changed while the document is read is saved as soon as it proves unchanged or unreadable', async t => {
  for (const end of [(h, answer) => answer.resolve(h.snapshot('loaded-r1')), (h, answer) => answer.reject(new Error('offline'))]) {
    const answer = deferred();
    const h = panelHarness(t, { ajax: request => request.type === 'GET' ? answer.promise : { Revision: 'saved-r2' } });
    h.window.console.warn = () => {};
    const opening = h.JE.showEnhancedPanel();
    const shown = h.panel();
    h.JE.currentSettings.autoPauseEnabled = true;
    const save = h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
    end(h, answer);
    await opening;
    await save;
    assert.equal(h.panel(), shown, 'the panel is not built again');
    assert.deepEqual(h.posts().map(body => [body.Revision, body.Settings.autoPauseEnabled]), [['loaded-r1', true]]);
  }
});

test('a server that does not answer the read holds a changed setting back for a few seconds only', async t => {
  const answer = deferred();
  let h;
  const server = otherDevice(() => h, answer, { AutoPauseEnabled: true });
  h = panelHarness(t, { ajax: request => request.type === 'GET' ? answer.promise : { Revision: 'saved-r2' } });
  const timers = [];
  const { setTimeout } = h.window;
  h.window.setTimeout = (fn, ms = 0) => { timers.push({ fn, ms: Number(ms) }); return setTimeout.call(h.window, () => {}, 0); };
  const opening = h.JE.showEnhancedPanel();
  const settings = h.JE.currentSettings;
  settings.autoResumeEnabled = true;
  const save = h.JE.saveUserSettings('settings.json', settings);
  await flush();
  assert.deepEqual(h.posts(), []);
  timers.filter(timer => timer.ms > 0 && timer.ms <= 5000).forEach(timer => timer.fn());
  await save;
  assert.equal(h.posts().length, 1);
  // What was read is from before that save.
  server.arrive();
  await opening;
  assert.equal(h.JE.currentSettings, settings);
  assert.equal(h.JE.userConfig.settingsRevision, 'saved-r2');
});

test('the control in use keeps the focus when the panel is built again with the newer document', async t => {
  const answer = deferred();
  const h = panelHarness(t, { ajax: request => request.type === 'GET' ? answer.promise : { Revision: 'saved-r3' } });
  const template = h.ui.buildPanelHtml;
  h.ui.buildPanelHtml = ctx => template(ctx).replace('UI</h3>', 'UI</h3><input type="checkbox" id="autoPauseToggle">');
  for (const control of ['#autoPauseToggle', '.je-panel-nav-items [data-tab="ui"]']) {
    const opening = h.JE.showEnhancedPanel();
    const before = h.panel();
    before.querySelector(control).focus();
    answer.resolve(h.snapshot('other-device-r2', { AutoPauseEnabled: true }));
    await opening;
    assert.notEqual(h.panel(), before);
    assert.equal(h.document.activeElement, h.panel().querySelector(control));
    h.document.getElementById('closeSettingsPanel').click();
    h.JE.userConfig.settingsRevision = 'loaded-r1';
  }
});

for (const [change, apply] of [
  ['user', h => { h.window.ApiClient.getCurrentUserId = () => 'user-b'; }],
  ['server', h => { h.window.ApiClient.serverId = () => 'server-b'; }],
  ['token', h => { h.window.ApiClient.accessToken = () => 'token-b'; }],
  ['session', h => { h.document.dispatchEvent(new h.window.CustomEvent('je:user-changed')); }],
]) test(`settings loaded before the ${change} changed are never shown: the panel waits for the answer`, async t => {
  const answer = deferred();
  const h = panelHarness(t, { hostAdmin: false, ajax: request => request.type === 'GET' ? answer.promise : null });
  apply(h);
  const opening = h.JE.showEnhancedPanel();
  assert.equal(h.panel(), null);
  answer.resolve(h.snapshot('theirs-r1', { AutoPauseEnabled: true }));
  await opening;
  assert.ok(h.panel());
  assert.equal(h.JE.currentSettings.autoPauseEnabled, true);
});

// jellyfin-web dispatches a bubbling legacy `pagehide` on the view it leaves when it shows the next one, after the address
// has changed (lab: 140-240 ms after its pushState), so a panel opened in between saw it. Only the document's own pagehide
// is the page going away.
for (const [name, hide, opens] of [
  ["jellyfin-web's view pagehide (an in-app navigation)", h => h.document.body.appendChild(Object.assign(h.document.createElement('div'), { className: 'page' }))
    .dispatchEvent(new h.window.CustomEvent('pagehide', { bubbles: true })), true],
  ["the document's own pagehide", h => h.window.dispatchEvent(new h.window.PageTransitionEvent('pagehide', { persisted: false })), false],
]) test(`an opening panel ${opens ? 'still opens after' : 'is cancelled by'} ${name}`, async t => {
  const pending = deferred();
  // Only an opening whose settings were never loaded waits for an answer.
  const h = panelHarness(t, { revision: null, hostAdmin: false, ajax: request => request.type === 'GET' ? pending.promise : null });
  const opening = h.JE.showEnhancedPanel();
  assert.equal(h.panel(), null);
  hide(h);
  pending.resolve(h.snapshot('loaded-r1'));
  await opening;
  assert.equal(!!h.panel(), opens);
});

for (const [name, answer] of [
  ['an invalid transport', { Revision: 'r9', Settings: { AutoPauseEnabled: 'yes' } }],
  ['another caller authority', 'admin-mismatch'],
  ['a document without a revision', 'no-revision'],
]) test(`SETTINGS-PANEL-01: ${name} keeps the loaded document and still opens the panel`, async t => {
  const h = panelHarness(t, { ajax: request => {
    if (request.type !== 'GET') return null;
    if (answer === 'admin-mismatch') return h.snapshot('r9', { IsAdmin: true });
    if (answer === 'no-revision') return h.snapshot('', { AutoPauseEnabled: true });
    return answer;
  } });
  const warnings = [];
  h.window.console.warn = (...args) => warnings.push(args.map(String).join(' '));
  const loaded = h.JE.currentSettings;
  await h.JE.showEnhancedPanel();
  assert.equal(h.JE.currentSettings, loaded);
  assert.equal(h.JE.userConfig.settingsRevision, 'loaded-r1');
  assert.ok(warnings.some(w => w.includes('Could not refresh settings for panel display')));
  assert.ok(h.panel());
});

for (const [hostAdmin, documentAdmin, applied] of [[true, true, true], [false, true, false], [true, false, false]]) {
  test(`SETTINGS-PANEL-01: the host's own policy decides the caller authority (host ${hostAdmin}, document ${documentAdmin})`, async t => {
    // The loaded document says "not an administrator": the host's policy wins, as the loader checks it.
    const h = panelHarness(t, { hostAdmin, ajax: request => request.type === 'GET'
      ? contractValue('RevisionedSettingsResponse', { Revision: 'policy-r2', Settings: { IsAdmin: documentAdmin } }) : null });
    h.window.console.warn = () => {};
    await h.JE.showEnhancedPanel();
    assert.equal(h.JE.userConfig.settingsRevision, applied ? 'policy-r2' : 'loaded-r1');
    assert.ok(h.panel());
  });
}

test('SETTINGS-PANEL-01: without the contract validator nothing unvalidated is applied', async t => {
  const h = panelHarness(t, { ajax: request => request.type === 'GET' ? h.snapshot('r2', { AutoPauseEnabled: true }) : null });
  delete h.window.__JE_BOOTSTRAP_CONTRACT__;
  h.window.console.warn = () => {};
  const loaded = h.JE.currentSettings;
  await h.JE.showEnhancedPanel();
  assert.equal(h.JE.currentSettings, loaded);
  assert.equal(h.JE.userConfig.settingsRevision, 'loaded-r1');
});

const TOGGLES = ['autoPauseToggle', 'autoResumeToggle', 'autoPipToggle', 'autoSkipIntroToggle', 'autoSkipOutroToggle', 'autoSkipRecapToggle', 'autoSkipPreviewToggle', 'autoSkipCommercialToggle',
  'randomButtonToggle', 'randomUnwatchedOnly', 'randomScopeCurrentContainer', 'showWatchProgressToggle', 'showFileSizesToggle', 'showItemBitrateToggle',
  'showAudioLanguagesToggle', 'removeContinueWatchingToggle', 'qualityTagsToggle', 'genreTagsToggle', 'pauseScreenToggle',
  'languageTagsToggle', 'ratingTagsToggle', 'ageRatingTagsToggle', 'statusTagsToggle', 'logoTagsToggle', 'customTagsToggle', 'peopleTagsToggle',
  'tagsHideOnHoverToggle', 'disableCustomSubtitleStyles', 'longPress2xEnabled', 'pipButtonEnabled', 'jumpBackButtonEnabled', 'subtitleSyncButtonEnabled'];

/** The real Settings-tab wiring over the real save path, with document listener bookkeeping. */
function settingsHarness(t, { settings = {}, html = '' } = {}) {
  const writes = [];
  const h = createHarness({
    html: TOGGLES.map(id => `<input type="checkbox" id="${id}">`).join('') + html,
    JE: { pluginConfig: {}, userConfig: { settings: {}, shortcuts: { Shortcuts: [] } }, currentSettings: {},
      t: (key, params) => params ? `${key}:${JSON.stringify(params)}` : key, toast() {} },
    apiClient: { ajax: async request => { if (request.type === 'POST') writes.push(JSON.parse(request.data).Settings); } },
  });
  t.after(() => h.close());
  const counts = new Map();
  const { addEventListener, removeEventListener } = h.document;
  h.document.addEventListener = function (type, ...rest) { counts.set(type, (counts.get(type) || 0) + 1); return addEventListener.call(this, type, ...rest); };
  h.document.removeEventListener = function (type, ...rest) { counts.set(type, (counts.get(type) || 0) - 1); return removeEventListener.call(this, type, ...rest); };
  h.load('tags/rating-sources.js'); h.load('enhanced/config.js');
  h.JE.currentSettings = Object.assign(h.JE.loadSettings(), settings);
  h.load('enhanced/settingspanel/ui-panel-settings.js');
  return { ...h, writes, counts, settle: () => new Promise(resolve => setImmediate(resolve)) };
}

test('the note that these subtitles cannot be styled goes by what this device plays, not by somebody else\'s film', async t => {
  const playing = (DeviceId, Codec) => ({ DeviceId, NowPlayingItem: { MediaStreams: [{ Type: 'Subtitle', Index: 2, Codec }] }, PlayState: { SubtitleStreamIndex: 2 } });
  const noted = async mine => {
    const h = settingsHarness(t, { settings: { disableCustomSubtitleStyles: false }, html: '<div id="je-subtitle-format-warning" style="display:none"></div>' });
    // An administrator may control every device; the server lists them all then.
    const sessions = [playing('tv of bob', mine === 'pgssub' ? 'srt' : 'pgssub'), playing('mine', mine)];
    Object.assign(h.window.ApiClient, { deviceId: () => 'mine', getSessions: async ({ DeviceId }) => sessions.filter(session => !DeviceId || session.DeviceId === DeviceId) });
    h.JE.internals.enhancedUi.wireSettingsListeners({ resetAutoCloseTimer() {}, onClose() {} }); await h.settle();
    return h.document.getElementById('je-subtitle-format-warning').style.display;
  };
  assert.deepEqual([await noted('srt'), await noted('pgssub')], ['none', 'flex']);
});

test('a player setting changed in the panel is in the open player at once: no toast asks for a reload', async t => {
  const h = settingsHarness(t, { settings: { pauseScreenEnabled: false, pauseScreenDelaySeconds: 5, disableCustomSubtitleStyles: false }, html: '<input type="number" id="pauseScreenDelayInput" value="5">' });
  const player = [], said = [];
  h.JE.toast = text => said.push(text);
  h.JE.initializePauseScreen = () => player.push(['pause screen', h.JE.currentSettings.pauseScreenEnabled, h.JE.currentSettings.pauseScreenDelaySeconds]);
  h.JE.applySavedStylesWhenReady = () => player.push(['subtitles', h.JE.currentSettings.disableCustomSubtitleStyles]);
  h.JE.addPlayerButtons = () => player.push(['buttons', h.JE.currentSettings.pipButtonEnabled]);
  h.JE.internals.enhancedUi.wireSettingsListeners({ resetAutoCloseTimer() {}, onClose() {} });
  const change = (id, value) => { const control = h.document.getElementById(id); if (typeof value === 'boolean') control.checked = value; else control.value = value; control.dispatchEvent(new h.window.Event('change')); };
  change('pauseScreenToggle', true); change('pauseScreenDelayInput', '12'); change('pauseScreenToggle', false);
  change('disableCustomSubtitleStyles', true); change('disableCustomSubtitleStyles', false); change('pipButtonEnabled', true);
  assert.deepEqual(player, [['pause screen', true, 5], ['pause screen', true, 12], ['pause screen', false, 12], ['subtitles', true], ['subtitles', false], ['buttons', true]]);
  await h.settle();
  assert.equal(said.length, 5);
  assert.doesNotMatch(said.join(), /refresh|reload/i);
});

const GRID = '<div id="subtitlePositionGrid"></div><div id="subtitlePositionPreview"></div>';

test('SETTINGS-PANEL-02: the subtitle position drag listeners go with the panel instead of accumulating', async t => {
  const h = settingsHarness(t, { html: GRID });
  const grid = h.document.getElementById('subtitlePositionGrid');
  grid.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 });
  const tracked = ['mousemove', 'mouseup', 'touchmove', 'touchend'];
  const closers = [];
  for (let open = 0; open < 3; open++) {
    h.JE.internals.enhancedUi.wireSettingsListeners({ createToast: () => '', resetAutoCloseTimer() {}, onClose: fn => closers.push(fn) });
  }
  for (const type of tracked) assert.equal(h.counts.get(type), 3, `${type} bound once per open panel`);
  // Dragging still follows the pointer anywhere on the page and saves on release.
  grid.dispatchEvent(new h.window.MouseEvent('mousedown', { clientX: 50, clientY: 50, bubbles: true }));
  h.document.dispatchEvent(new h.window.MouseEvent('mousemove', { clientX: 150, clientY: 20, bubbles: true }));
  h.document.dispatchEvent(new h.window.MouseEvent('mouseup', { bubbles: true }));
  await h.settle();
  assert.equal(h.JE.currentSettings.subtitleHorizontalPosition, 75);
  assert.equal(h.JE.currentSettings.subtitleVerticalPosition, 20);
  assert.equal(h.writes.at(-1).subtitleHorizontalPosition, 75);
  // Closing every panel removes every document listener it added.
  closers.forEach(fn => fn());
  for (const type of tracked) assert.equal(h.counts.get(type), 0, `${type} released on close`);
  const saves = h.writes.length;
  h.document.dispatchEvent(new h.window.MouseEvent('mousemove', { clientX: 10, clientY: 10, bubbles: true }));
  h.document.dispatchEvent(new h.window.MouseEvent('mouseup', { bubbles: true }));
  await h.settle();
  assert.equal(h.JE.currentSettings.subtitleHorizontalPosition, 75, 'a closed panel never moves the subtitles');
  assert.equal(h.writes.length, saves);
});

test('SETTINGS-PANEL-02: a drag still held when the panel closes is saved, once', async t => {
  const h = settingsHarness(t, { html: GRID });
  const grid = h.document.getElementById('subtitlePositionGrid');
  grid.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 });
  let close;
  h.JE.internals.enhancedUi.wireSettingsListeners({ createToast: () => '', resetAutoCloseTimer() {}, onClose: fn => { close = fn; } });
  grid.dispatchEvent(new h.window.MouseEvent('mousedown', { clientX: 30, clientY: 40, bubbles: true }));
  close();
  await h.settle();
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].subtitleHorizontalPosition, 30);
  h.document.dispatchEvent(new h.window.MouseEvent('mouseup', { bubbles: true }));
  await h.settle();
  assert.equal(h.writes.length, 1);
});

test('dragging through the subtitle colours shows every step and saves once, as the slider is let go of', async t => {
  const h = settingsHarness(t, { html: '<input type="color" id="customSubtitleTextColorPicker" value="#ffffff"><input type="range" min="0" max="255" value="255" id="customSubtitleTextAlpha"><input type="color" id="customSubtitleBgColorPicker"><input type="range" min="0" max="255" value="0" id="customSubtitleBgAlpha"><div id="subtitleColorPreview"></div>' });
  let shown = 0, later = 0;
  Object.assign(h.JE, { getSubtitleTextShadow: () => 'none', applySavedStylesWhenReady() { shown++; } });
  h.JE.internals.enhancedUi.wireSettingsListeners({ resetAutoCloseTimer() {}, saveLater() { later++; } });
  const slider = h.document.getElementById('customSubtitleTextAlpha');
  for (const value of ['250', '200', '150', '100']) { slider.value = value; slider.dispatchEvent(new h.window.Event('input', { bubbles: true })); await h.settle(); }
  assert.equal(shown, 4);
  assert.match(h.JE.currentSettings.customSubtitleTextColor, /^#ffffff64$/i);
  assert.equal(later, 4, 'a panel that closes before the slider is let go of saves it');
  assert.equal(h.writes.length, 0);
  slider.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  await h.settle();
  assert.equal(h.writes.length, 1);
  assert.match(h.writes[0].customSubtitleTextColor, /^#ffffff64$/i);
});

test('a crafted subtitle colour never breaks out of the panel preview style attributes', t => {
  const h = createHarness({ JE: { pluginConfig: { HelpPanelAutocloseDelay: 60000 }, userConfig: { settings: {}, shortcuts: { Shortcuts: [] } }, currentSettings: {}, state: { activeShortcuts: {} }, pauseScreenInstance: {}, t: k => k, toast() {} } });
  t.after(() => h.close());
  for (const file of ['core/ui-kit.js', 'tags/rating-sources.js', 'enhanced/config.js', 'enhanced/icons.js', 'enhanced/helpers.js', 'enhanced/player/subtitles.js']) h.load(file);
  h.JE.currentSettings = h.JE.loadSettings();
  h.JE.currentSettings.customSubtitleTextColor = 'red" onmouseover="window.pwned=1" data-x="';
  h.JE.currentSettings.customSubtitleBgColor = 'red; background-image: url(https://tracker.invalid/x)';
  h.JE.themer = { getThemeVariables: () => ({}) };
  for (const file of ['ui-panel-settings.js', 'ui-panel-template.js']) h.load(`enhanced/settingspanel/${file}`);
  const tpl = h.document.createElement('template');
  tpl.innerHTML = h.JE.internals.enhancedUi.buildPanelHtml({});
  for (const id of ['subtitleColorPreview', 'subtitlePositionPreview']) {
    const el = tpl.content.getElementById(id);
    assert.equal(el.getAttribute('onmouseover'), null, `${id}: no attribute from the stored colour`);
    assert.doesNotMatch(el.getAttribute('style'), /tracker\.invalid|background-image/, `${id}: no declaration from the stored colour`);
  }
  assert.equal(tpl.content.getElementById('customSubtitleTextColorPicker').value, '#ffffff');
});

// A recognised theme's stylesheet (an @import of the author's hosted file) controls the variables the panel is drawn
// with; a stylesheet must not be able to run script through them in the panel's <style>, style attributes or handlers.
test('a theme variable that is not a plain CSS value never reaches the opened panel as markup or script', async t => {
  const h = panelHarness(t, { ajax: request => request.type === 'GET' ? h.snapshot('loaded-r1') : null });
  h.window.console.log = () => {};
  for (const file of ['tags/rating-sources.js', 'enhanced/icons.js', 'enhanced/helpers.js', 'enhanced/player/subtitles.js']) h.load(file);
  Object.assign(h.JE, { themer: undefined, cdn: { url: (repo, file) => `/cdn/${repo}/${file}` } });
  h.load('enhanced/themer.js');
  h.load('enhanced/settingspanel/ui-panel-settings.js');
  // The real template; the controls' wiring is not what this checks.
  for (const name of ['wireShortcutEditor', 'wireSettingsListeners', 'wireHiddenContentListeners', 'wireMiscSettingsControls', 'wireTagGroupEditor', 'wireLanguageControls']) h.ui[name] = () => {};
  delete h.ui.buildPanelHtml;
  h.load('enhanced/settingspanel/ui-panel-template.js');
  const root = h.document.documentElement.style;
  root.setProperty('--theme-updated-on', '2025-01-01'); // Jellyfish
  root.setProperty('--primary-accent-color', '</style><img id="je-theme-probe" src="x" onerror="window.pwned=1">');
  root.setProperty('--alt-accent-color', "red';window.pwned=2;'");
  root.setProperty('--secondary-background-transparent', 'red" onfocus="window.pwned=3" data-x="');
  root.setProperty('--text-color', 'rgba(1, 2, 3, 0.5)');
  await h.JE.showEnhancedPanel();
  const panel = h.panel();
  assert.ok(panel, 'the panel opened with the real template');
  assert.equal(panel.querySelector('#je-theme-probe'), null, 'nothing closed the panel <style> element');
  const carriers = [...panel.querySelectorAll('*')].flatMap(el => [...el.attributes].filter(a => /pwned/.test(a.value)).map(a => `${el.tagName}[${a.name}]`));
  assert.deepEqual(carriers, [], 'no attribute or handler holds the theme text');
  assert.doesNotMatch([...panel.querySelectorAll('style')].map(s => s.textContent).join(''), /pwned|<img/);
  assert.match(panel.querySelector('#releaseNotesBtn').getAttribute('style'), /color:\s*rgba\(1, 2, 3, 0\.5\)/, 'a plain colour is still used');
});

/** The rows of the panel's shortcuts for this list of the administrator's: action, key, text and whether it is shown as off. */
function shortcutRows(t, Shortcuts, translate = k => k) {
  const h = createHarness({ JE: { pluginConfig: { HelpPanelAutocloseDelay: 60000, Shortcuts }, userConfig: { settings: {}, shortcuts: { Shortcuts: [] } }, currentSettings: {},
    state: { activeShortcuts: Object.fromEntries(Shortcuts.map(s => [s.Name, s.Key])) }, pauseScreenInstance: {}, t: translate, toast() {} } });
  t.after(() => h.close());
  for (const file of ['core/ui-kit.js', 'tags/rating-sources.js', 'enhanced/config.js', 'enhanced/icons.js', 'enhanced/helpers.js', 'enhanced/player/subtitles.js']) h.load(file);
  h.JE.currentSettings = h.JE.loadSettings();
  h.JE.themer = { getThemeVariables: () => ({}) };
  for (const file of ['ui-panel-settings.js', 'ui-panel-template.js']) h.load(`enhanced/settingspanel/${file}`);
  const tpl = h.document.createElement('template');
  tpl.innerHTML = h.JE.internals.enhancedUi.buildPanelHtml({});
  return [...tpl.content.querySelectorAll('.shortcut-key')].map(key => [key.dataset.action, key.textContent, key.parentElement.parentElement.lastElementChild.textContent.trim(), key.nextElementSibling.getAttribute('aria-pressed')]);
}

// Upstream 533614b8: the two subtitle offset shortcuts are listed in the panel's Player column.
test('the panel lists the subtitle offset shortcuts in the Player column with their keys', t => {
  const rows = shortcutRows(t, [{ Name: 'FrameStepForward', Key: '.', Label: 'Step Forward One Frame', Category: 'Player' },
    { Name: 'DecreaseSubtitleOffset', Key: '[', Label: 'Decrease Subtitle Offset', Category: 'Player' },
    { Name: 'IncreaseSubtitleOffset', Key: ']', Label: 'Increase Subtitle Offset', Category: 'Player' },
    { Name: 'JumpToLastPosition', Key: 'Z', Label: 'Jump to Last Position', Category: 'Player' }]).map(row => row.slice(0, 3));
  const at = rows.findIndex(row => row[0] === 'FrameStepForward');
  // Upstream 9d1d5e8f lists Sync Subtitles after them (it has no binding in this fixture, so it shows its name).
  assert.deepEqual(rows.slice(at, at + 5), [['FrameStepForward', '.', 'Step Forward One Frame'], ['DecreaseSubtitleOffset', '[', 'Decrease Subtitle Offset'],
    ['IncreaseSubtitleOffset', ']', 'Increase Subtitle Offset'], ['SubtitleSync', '', 'SubtitleSync'], ['JumpToLastPosition', 'Z', 'Jump to Last Position']]);
});

// Upstream 0a221cbc. The server adds it to a list that 12.20.0.0 stored; where it could not (a settings file nobody may write), the row is there all the same.
test('the panel lists Turn Subtitles Off between the two track keys, off until it has a key, and by its name when the server\'s list lacks it', t => {
  const cycles = [{ Name: 'CycleSubtitleTracks', Key: 'C', Label: 'Cycle Subtitle Tracks', Category: 'Player' }, { Name: 'CycleAudioTracks', Key: 'V', Label: 'Cycle Audio Tracks', Category: 'Player' }];
  for (const [stored, shown] of [[[{ Name: 'TurnSubtitlesOff', Key: '', Label: 'Turn Subtitles Off', Category: 'Player' }], ['Disabled', 'Turn Subtitles Off', 'true']], [[], ['', 'Turn Subtitles Off', 'false']]]) {
    const rows = shortcutRows(t, [...cycles, ...stored], englishT), at = rows.findIndex(row => row[0] === 'CycleSubtitleTracks');
    assert.deepEqual(rows.slice(at, at + 3), [['CycleSubtitleTracks', 'C', 'Cycle Subtitle Tracks', 'false'], ['TurnSubtitlesOff', ...shown], ['CycleAudioTracks', 'V', 'Cycle Audio Tracks', 'false']]);
  }
});

/** The subtitle preset grids the template renders, with the real preset lists' shape. */
function presetHarness(t, settings) {
  const applied = [];
  const h = settingsHarness(t, {
    settings,
    html: '<input id="randomIncludeMovies" type="checkbox" checked><input id="randomIncludeShows" type="checkbox" checked><button id="releaseNotesBtn"></button>'
      + '<div id="subtitle-style-presets-container"><div class="preset-box style-preset" data-preset-index="1"><span>Aa</span></div></div>'
      + '<div id="font-size-presets-container"><div class="preset-box font-size-preset" data-preset-index="0"></div></div>'
      + '<div id="text-effect-presets-container"><div class="preset-box text-effect-preset" data-preset-index="1"></div></div>'
      + '<input type="color" id="customSubtitleTextColorPicker" value="#ffffff"><input type="range" id="customSubtitleTextAlpha" min="0" max="255" value="255">'
      + '<input type="color" id="customSubtitleBgColorPicker" value="#000000"><input type="range" id="customSubtitleBgAlpha" min="0" max="255" value="0">',
  });
  Object.assign(h.JE, {
    subtitlePresets: [{ name: 'Clean', textColor: '#FFFFFFFF', bgColor: '#00000000' }, { name: 'Boxed', textColor: '#FFFF00FF', bgColor: '#000000CC' }],
    fontSizePresets: [{ name: 'Tiny', size: 0.6 }, { name: 'Small', size: 0.8 }, { name: 'Normal', size: 1 }],
    fontFamilyPresets: [{ name: 'Default', family: 'inherit' }, { name: 'Serif', family: 'serif' }],
    subtitleTextEffectPresets: [{ name: 'Auto' }, { name: 'Outline' }],
    decodeSubtitleColor: value => ({ swatch: String(value).slice(0, 7), alphaValue: 255 }),
    getSubtitleTextShadow: (bg, effect) => `shadow:${bg}:${effect ?? ''}`,
    applySubtitleStyles: (...args) => applied.push(args),
    applySavedStylesWhenReady() {},
  });
  h.JE.internals.enhancedUi.wireMiscSettingsControls({ primaryAccentColor: '#0af', resetAutoCloseTimer() {}, closePanel() {} });
  return { ...h, applied, click: selector => h.document.querySelector(selector).click() };
}

/** The panel's own markup and wiring, as somebody without a mouse meets the subtitle section. */
function subtitleSection(t, { tv = false, settings = {} } = {}) {
  const writes = [];
  const h = createHarness({
    JE: { pluginConfig: { HelpPanelAutocloseDelay: 60000 }, userConfig: { settings: {}, shortcuts: { Shortcuts: [] } }, currentSettings: {}, state: { activeShortcuts: {} }, pauseScreenInstance: {}, t: key => key, toast() {} },
    apiClient: { ajax: async request => { if (request.type === 'POST') writes.push(JSON.parse(request.data).Settings); } },
  });
  t.after(() => h.close());
  for (const file of ['core/ui-kit.js', 'tags/rating-sources.js', 'enhanced/config.js', 'enhanced/icons.js', 'enhanced/helpers.js', 'enhanced/player/subtitles.js']) h.load(file);
  h.JE.currentSettings = Object.assign(h.JE.loadSettings(), settings);
  Object.assign(h.JE, { themer: { getThemeVariables: () => ({}) }, applySubtitleStyles() {}, applySavedStylesWhenReady() {} });
  if (tv) h.document.documentElement.classList.add('layout-tv');
  for (const file of ['ui-panel-settings.js', 'ui-panel-template.js']) h.load(`enhanced/settingspanel/${file}`);
  const ui = h.JE.internals.enhancedUi, panel = h.document.createElement('div');
  panel.innerHTML = ui.buildPanelHtml({});
  h.document.body.append(panel);
  let later = 0; const passed = [];
  ui.wireSettingsListeners({ help: panel, mediaTagsPending: true, resetAutoCloseTimer() {}, saveLater() { later++; } });
  ui.wireMiscSettingsControls({ primaryAccentColor: '#0af', resetAutoCloseTimer() {}, closePanel() {} });
  // What the section leaves alone reaches the page: there an arrow of the remote leads on to the next control.
  h.document.addEventListener('keydown', event => { passed.push(event.key); });
  const grid = h.document.getElementById('subtitlePositionGrid');
  const press = (key, keyCode, more = {}) => {
    for (const type of ['keydown', 'keyup']) grid.dispatchEvent(new h.window.KeyboardEvent(type, { key, keyCode, bubbles: true, cancelable: true, ...more }));
  };
  const at = () => [h.JE.currentSettings.subtitleHorizontalPosition, h.JE.currentSettings.subtitleVerticalPosition];
  return { ...h, writes, passed, grid, press, at, later: () => later, settle: async () => { for (let turn = 0; turn < 10; turn++) await new Promise(resolve => setImmediate(resolve)); } };
}

test('the looks of the subtitles are buttons in named groups, and the chosen one is said', async t => {
  const h = subtitleSection(t);
  const boxes = [...h.document.querySelectorAll('.preset-box')];
  assert.deepEqual([...new Set(boxes.map(box => box.tagName))], ['BUTTON'], 'Tab and the remote stop at each one');
  assert.deepEqual(boxes.filter(box => box.getAttribute('aria-label') !== box.title), [], 'said by its name, not by its "Aa"');
  assert.deepEqual([...new Set(boxes.map(box => box.parentElement))].map(group => [group.getAttribute('role'), group.getAttribute('aria-label')]),
    ['style', 'size', 'font', 'text_effect'].map(name => ['group', `panel_settings_subtitles_${name}`]));
  const chosen = () => boxes.filter(box => box.getAttribute('aria-pressed') === 'true').map(box => `${box.parentElement.id.replace('-presets-container', '')} ${box.dataset.presetIndex}`);
  assert.deepEqual(chosen(), ['subtitle-style 0', 'font-size 2', 'font-family 0', 'text-effect 0']);
  boxes.find(box => box.matches('.font-size-preset[data-preset-index="4"]')).click();
  await h.settle();
  assert.equal(h.writes.at(-1).selectedFontSizePresetIndex, 4);
  assert.deepEqual(chosen(), ['subtitle-style 0', 'font-size 4', 'font-family 0', 'text-effect 0']);
  // A colour of one's own is none of the styles.
  const colour = h.document.getElementById('customSubtitleTextColorPicker');
  colour.value = '#ff0000'; colour.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  assert.deepEqual(chosen(), ['font-size 4', 'font-family 0', 'text-effect 0']);
});

test('the arrow keys move the subtitle position, which says where it is and is saved as the key is let go', async t => {
  const h = subtitleSection(t, { settings: { subtitleHorizontalPosition: 50, subtitleVerticalPosition: 96 } });
  const said = () => h.grid.getAttribute('aria-valuetext');
  assert.deepEqual([h.grid.tabIndex, h.grid.getAttribute('role'), h.grid.getAttribute('aria-label'), said()], [0, 'slider', 'panel_settings_subtitles_position', '50%, 96%']);
  h.press('ArrowRight', 39);
  await h.settle();
  h.press('ArrowUp', 38);
  await h.settle();
  assert.deepEqual([h.at(), said(), h.document.getElementById('subtitlePositionPreview').style.left], [[51, 95], '51%, 95%', '51%']);
  assert.deepEqual([h.writes.length, h.writes.at(-1).subtitleHorizontalPosition, h.writes.at(-1).subtitleVerticalPosition], [2, 51, 95]);
  assert.equal(h.later(), 2, 'a panel that closes before the key is let go saves it');
  h.press('ArrowDown', 40, { shiftKey: true });
  assert.deepEqual(h.at(), [51, 98], 'it stops at the edge, as it does for the mouse');
  assert.deepEqual(h.passed, [], 'the page does not scroll with it');
  h.press('Tab', 9); h.press('Escape', 27); h.press('ArrowLeft', 37, { altKey: true });
  assert.deepEqual([h.passed, h.at()], [['Tab', 'Escape', 'ArrowLeft'], [51, 98]], 'every other key does what it did');
  h.document.getElementById('subtitlePositionReset').click();
  assert.equal(said(), '50%, 95%');
});

test('with a remote the arrows pass by the subtitle position until OK takes hold of it', async t => {
  const h = subtitleSection(t, { tv: true, settings: { subtitleHorizontalPosition: 50, subtitleVerticalPosition: 90 } });
  assert.ok(h.grid.matches('.focusable'), 'Jellyfin leads the remote to it');
  h.press('ArrowDown', 40);
  assert.deepEqual([h.passed, h.at()], [['ArrowDown'], [50, 90]]);
  h.press('Enter', 13); h.press('ArrowDown', 40); h.press('GamepadDPadLeft', 37);
  assert.deepEqual([h.passed.filter(key => key !== 'Enter'), h.at()], [['ArrowDown'], [49, 91]]);
  h.press('Enter', 13); h.press('ArrowUp', 38);
  assert.deepEqual([h.passed.filter(key => key !== 'Enter'), h.at()], [['ArrowDown', 'ArrowUp'], [49, 91]], 'OK again lets go of it');
  h.press('Enter', 13); h.grid.dispatchEvent(new h.window.FocusEvent('blur')); h.press('ArrowUp', 38);
  assert.deepEqual(h.at(), [49, 91], 'and so does leaving it');
  await h.settle();
  assert.deepEqual([h.writes.at(-1).subtitleHorizontalPosition, h.writes.at(-1).subtitleVerticalPosition], [49, 91]);
});

// jellyfin-web sends events of its own for a gamepad (gamepadtokey.js), which clicks as A is let go unless its keydown was
// answered; in the Xbox app the browser sends them, and only their numbers are known (keyboardNavigation.js).
for (const [where, ok, up, left] of [['a browser', ['GamepadA', 13], ['GamepadDPadUp', 38], ['GamepadLeftThumbStickLeft', 37]], ['the Xbox app, with the cross', ['', 195], ['', 203], ['', 205]], ['the Xbox app, with the stick', ['', 195], ['', 211], ['', 214]]]) test(`with a gamepad in ${where} A takes hold of the subtitle position and lets go of it`, async t => {
  const h = subtitleSection(t, { tv: true, settings: { subtitleHorizontalPosition: 50, subtitleVerticalPosition: 90 } });
  const press = ([key, keyCode]) => ['keydown', 'keyup'].map(type => h.grid.dispatchEvent(Object.assign(new h.window.Event(type, { bubbles: true, cancelable: true }), { key, keyCode })))[0];
  assert.equal(press(ok), false, 'answered: it is not clicked as well');
  press(up); press(left);
  assert.deepEqual(h.at(), [49, 89]);
  press(ok); press(up);
  assert.deepEqual(h.at(), [49, 89], 'A again lets go of it');
  await h.settle();
  assert.deepEqual([h.writes.at(-1).subtitleHorizontalPosition, h.writes.at(-1).subtitleVerticalPosition], [49, 89]);
});

for (const stored of [99, -1, 'large']) test(`SETTINGS-PANEL-03: a style preset applies and saves with a stored size index ${JSON.stringify(stored)} the presets lack`, async t => {
  const h = presetHarness(t, { selectedFontSizePresetIndex: stored, selectedFontFamilyPresetIndex: 7 });
  h.click('.style-preset');
  await h.settle();
  assert.deepEqual(h.applied.at(-1), ['#FFFF00FF', '#000000CC', 1, 'inherit', 'shadow:#000000CC:'], 'Normal size and the first font, as the template shows them');
  assert.equal(h.writes.at(-1).selectedStylePresetIndex, 1);
  assert.equal(h.writes.at(-1).customSubtitleBgColor, '#000000CC');
  h.click('.text-effect-preset');
  await h.settle();
  assert.deepEqual(h.applied.at(-1), ['#FFFF00FF', '#000000CC', 1, 'inherit', 'shadow:#000000CC:1']);
  assert.equal(h.writes.at(-1).selectedTextEffectPresetIndex, 1);
});

test('one subtitle colour is saved without the other, which another device may have changed meanwhile', async t => {
  const h = presetHarness(t, { customSubtitleTextColor: '#FFFFFFFF', customSubtitleBgColor: '#00000000' });
  h.JE.internals.enhancedUi.wireSettingsListeners({ resetAutoCloseTimer() {}, onClose() {} });
  const move = (id, value) => { h.document.getElementById(id).value = value; for (const type of ['input', 'change']) h.document.getElementById(id).dispatchEvent(new h.window.Event(type, { bubbles: true })); return h.settle(); };
  h.JE.currentSettings.customSubtitleBgColor = '#112233FF';
  await move('customSubtitleTextAlpha', '128');
  assert.match(h.writes.at(-1).customSubtitleTextColor, /^#ffffff80$/i);
  assert.equal(h.writes.at(-1).customSubtitleBgColor, '#112233FF');
  h.JE.currentSettings.customSubtitleTextColor = '#445566FF';
  await move('customSubtitleBgColorPicker', '#aabbcc');
  assert.match(h.writes.at(-1).customSubtitleBgColor, /^#aabbcc00$/i);
  assert.equal(h.writes.at(-1).customSubtitleTextColor, '#445566FF');
  h.JE.currentSettings.customSubtitleTextColor = 'no colour';
  await move('customSubtitleBgColorPicker', '#aabbcd');
  assert.match(h.writes.at(-1).customSubtitleTextColor, /^#ffffff80$/i, 'one that is no colour is put right, as before');
});

test('SETTINGS-PANEL-03: in-range stored indexes keep their presets', async t => {
  const h = presetHarness(t, { selectedFontSizePresetIndex: 1, selectedFontFamilyPresetIndex: 1 });
  h.click('.style-preset');
  await h.settle();
  assert.deepEqual(h.applied.at(-1).slice(2, 4), [0.8, 'serif']);
  h.click('.font-size-preset');
  await h.settle();
  assert.deepEqual(h.applied.at(-1).slice(2, 4), [0.6, 'serif']);
  assert.equal(h.writes.at(-1).selectedFontSizePresetIndex, 0);
});

test('the release notes panel and its failure are translated, with the date in the chosen language', async t => {
  let fail = false;
  const h = createHarness({
    JE: { t: key => key, icon: () => '', IconName: {}, escapeHtml: value => String(value ?? ''),
      themer: { getThemeVariables: () => ({}) }, core: { mediaLanguage: { uiLocale: () => 'de' } } },
    fetch: async () => fail ? jsonResponse({}, 500) : jsonResponse({ body: 'Notes', tag_name: 'v12.1', published_at: '2026-11-01T12:00:00Z', html_url: 'https://github.com/x' }),
  });
  t.after(() => h.close());
  h.load('enhanced/settingspanel/ui-release-notes.js');
  await h.JE.internals.enhancedUi.showReleaseNotesNotification();
  const panel = h.document.getElementById('jellyfin-release-notes-notification');
  assert.match(panel.textContent, /release_notes_latest/);
  assert.match(panel.textContent, new RegExp(`v12\\.1 - ${new Date('2026-11-01T12:00:00Z').toLocaleDateString('de').replace(/\./g, '\\.')}`));
  assert.equal(panel.querySelector('a[target="_blank"]').textContent, 'release_notes_view_full');
  assert.equal([...panel.querySelectorAll('button')].at(-1).textContent, 'release_notes_close');
  assert.equal(panel.querySelector('button').getAttribute('aria-label'), 'release_notes_close', 'the × in the corner is not read as "times"');
  panel.remove();
  fail = true;
  h.expectConsoleError(/Failed to fetch release notes/);
  // An hour later: what GitHub said is not taken for the latest any more.
  const now = h.window.Date.now;
  h.window.Date.now = () => now() + 3_700_000;
  await h.JE.internals.enhancedUi.showReleaseNotesNotification();
  const failed = h.document.getElementById('jellyfin-release-notes-notification');
  assert.match(failed.textContent, /release_notes_load_failed/);
  assert.equal(failed.querySelector('a[target="_blank"]').getAttribute('href'), 'https://github.com/n00bcodr/Jellyfin-Enhanced/releases/latest', 'the way to the page stays');
  failed.remove();
});

test('a link in the release notes leads where it says, and the button below them to the release', async t => {
  const h = createHarness({
    JE: { t: key => key, icon: () => '', IconName: {}, escapeHtml: value => String(value ?? ''), themer: { getThemeVariables: () => ({}) } },
    fetch: async () => jsonResponse({ body: 'Read the [guide](https://example.org/guide) first', tag_name: 'v12.1', published_at: '2026-11-01T12:00:00Z', html_url: 'https://github.com/x/releases/v12.1' }),
  });
  t.after(() => h.close());
  h.load('enhanced/settingspanel/ui-release-notes.js');
  for (const time of ['first', 'second']) {
    await h.JE.internals.enhancedUi.showReleaseNotesNotification();
    const panel = h.document.getElementById('jellyfin-release-notes-notification');
    assert.deepEqual([...panel.querySelectorAll('a')].map(link => [link.textContent, link.getAttribute('href')]),
      [['guide', 'https://example.org/guide'], ['release_notes_view_full', 'https://github.com/x/releases/v12.1']], `opened for the ${time} time`);
  }
  h.document.getElementById('jellyfin-release-notes-notification').remove();
});

test('the release notes window comes with the press and is complete at once the second time', async t => {
  let asked = 0, answer;
  const h = createHarness({
    JE: { t: key => key, icon: () => '', IconName: {}, escapeHtml: value => String(value ?? ''), themer: { getThemeVariables: () => ({}) } },
    fetch: async () => {
      asked++;
      await new Promise(resolve => { answer = resolve; });
      return jsonResponse({ body: '**Much faster**', tag_name: 'v12.1', published_at: '2026-11-01T12:00:00Z', html_url: 'https://github.com/x' });
    },
  });
  t.after(() => h.close());
  h.load('enhanced/settingspanel/ui-release-notes.js');
  const show = h.JE.internals.enhancedUi.showReleaseNotesNotification, panel = () => h.document.getElementById('jellyfin-release-notes-notification');
  const shown = show();
  assert.match(panel()?.textContent ?? '', /release_notes_latest[^]*loading/, 'GitHub has not answered yet');
  await advance(15000);
  panel().dispatchEvent(new h.window.Event('mouseleave'));
  await advance(25000);
  assert.ok(panel(), 'it waits for GitHub, also when the mouse has passed over it');
  answer();
  await shown;
  assert.equal(panel().querySelector('strong').textContent, 'Much faster');
  await advance(15000);
  assert.ok(panel(), 'the twenty seconds are for reading: they count from the text');
  await advance(6000);
  assert.equal(panel(), null);
  void show();
  assert.equal(panel().querySelector('strong').textContent, 'Much faster');
  assert.equal(asked, 1);
  panel().remove();
});

test('on a phone Back closes the release notes and the page stays', async t => {
  const h = createHarness({
    JE: { t: key => key, icon: () => '', IconName: {}, escapeHtml: value => String(value ?? ''), themer: { getThemeVariables: () => ({}) } },
    fetch: async () => jsonResponse({ body: 'Notes', tag_name: 'v12.1', published_at: '2026-11-01T12:00:00Z', html_url: 'https://github.com/x' }),
  });
  t.after(() => h.close());
  h.load('enhanced/settingspanel/ui-release-notes.js');
  const panel = () => h.document.getElementById('jellyfin-release-notes-notification');
  // Left alone they go by themselves.
  await checkPhoneBack(h, { open: () => h.JE.internals.enhancedUi.showReleaseNotesNotification(), find: panel, shut: () => advance(30000) });
});

test('on a phone release notes that were opened again are closed by neither the time nor the step of those before', async t => {
  const h = createHarness({
    JE: { t: key => key, icon: () => '', IconName: {}, escapeHtml: value => String(value ?? ''), themer: { getThemeVariables: () => ({}) } },
    fetch: async () => jsonResponse({ body: 'Notes', tag_name: 'v12.1', published_at: '2026-11-01T12:00:00Z', html_url: 'https://github.com/x' }),
  });
  t.after(() => h.close());
  h.load('core/ui-kit.js'); h.load('enhanced/settingspanel/ui-release-notes.js');
  h.document.documentElement.className = 'layout-mobile';
  const { history, location } = h.window, show = h.JE.internals.enhancedUi.showReleaseNotesNotification, open = () => h.document.querySelectorAll('#jellyfin-release-notes-notification').length;
  history.pushState({}, '', '#/details?id=1');
  await show(); await advance(10000);
  history.back(); await advance(600);
  assert.deepEqual([open(), location.hash], [0, '#/details?id=1']);
  await show(); await advance(15000); // The time of the first ones is over.
  assert.equal(open(), 1);
  history.back(); await advance(600);
  assert.deepEqual([open(), location.hash], [0, '#/details?id=1'], 'Back closes them and the page stays');
  await show(); await advance(10000); await show(); await advance(15000);
  assert.equal(open(), 1, 'nor when they were drawn anew over the ones before');
  await advance(6000);
  assert.equal(open(), 0, 'their own time');
});

test('release notes keep a GitHub link only when it is http(s), and escape release text', async t => {
  const h = createHarness({
    JE: { t: key => key, toast() {}, icon: () => '', IconName: {}, escapeHtml: value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
      themer: { getThemeVariables: () => ({}) } },
    fetch: async () => jsonResponse({ body: '**Bold** <img src=x onerror=alert(1)>', tag_name: 'v12.1', published_at: '2026-11-01T00:00:00Z', html_url: 'javascript:alert(1)' }),
  });
  t.after(() => h.close());
  h.load('enhanced/settingspanel/ui-release-notes.js');
  await h.JE.internals.enhancedUi.showReleaseNotesNotification();
  const panel = h.document.getElementById('jellyfin-release-notes-notification');
  assert.equal(panel.querySelector('a[target="_blank"]').getAttribute('href'), 'https://github.com/n00bcodr/Jellyfin-Enhanced/releases/latest');
  assert.equal(panel.querySelector('img'), null, 'release text cannot add elements');
  assert.ok(panel.querySelector('strong'));
  assert.match(panel.textContent, /v12\.1/);
  panel.remove();
});

test('a rebound shortcut the plugin defaults lack is stored under its action name', async t => {
  const writes = [];
  const h = createHarness({
    html: '<div id="p"><div style="display: flex; justify-content: space-between;"><div><span class="shortcut-key" tabindex="0" data-action="FrameStepBack">,</span></div><div></div></div></div>',
    JE: { pluginConfig: {}, userConfig: { shortcuts: { Shortcuts: [] } }, state: { activeShortcuts: { FrameStepBack: ',' } }, t: key => key,
      keyCombo: e => e.key.toUpperCase(), saveUserSettings: async (file, doc) => { writes.push(JSON.parse(JSON.stringify(doc))); } },
  });
  t.after(() => h.close());
  h.load('enhanced/settingspanel/ui-panel-shortcut-editor.js');
  h.JE.internals.enhancedUi.wireShortcutEditor({ help: h.document.getElementById('p'), pluginShortcuts: [], primaryAccentColor: '#0af', kbdBackground: '#222' });
  const key = h.document.querySelector('.shortcut-key');
  key.focus();
  key.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'q', bubbles: true, cancelable: true }));
  assert.deepEqual(writes.at(-1).Shortcuts, [{ Name: 'FrameStepBack', Key: 'Q' }]);
  key.focus();
  // The key that opens the panel, on whichever keyboard, is no shortcut.
  for (const mark of ['?', '\u061f', '\uff1f']) key.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: mark, bubbles: true, cancelable: true }));
  assert.equal(writes.length, 1);
  key.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
  await new Promise(resolve => setImmediate(resolve)); // It is sent once the first one has its answer.
  assert.deepEqual(writes.at(-1).Shortcuts, [{ Name: 'FrameStepBack', Key: '' }]);
});

/** The keys in an open panel over the real save path. The page has heard of no save since it opened, not even of its own. */
function keysHere(t) {
  const active = { FrameStepBack: ',', GoToHome: 'X', OpenSearch: '/' }, toasts = [], stored = { Shortcuts: [{ Name: 'GoToHome', Key: 'X' }] };
  const h = createHarness({
    html: `<div id="p">${Object.keys(active).map(name => `<div style="display: flex; justify-content: space-between;"><div><span class="shortcut-key" tabindex="0" data-action="${name}"></span></div><div></div></div>`).join('')}</div>`,
    JE: { pluginConfig: {}, userConfig: { settings: {}, shortcuts: structuredClone(stored) }, state: { activeShortcuts: active }, t: key => key, toast: text => { toasts.push(text); },
      keyCombo: e => e.key.toUpperCase(), live: { ...liveFixture().live, stamp: () => 'b,c.0,u.0' } },
  });
  t.after(() => h.close());
  const server = countingServer(h, stored);
  h.load('enhanced/settingspanel/ui-panel-shortcut-editor.js');
  h.JE.internals.enhancedUi.wireShortcutEditor({ help: h.document.getElementById('p'), pluginShortcuts: [], primaryAccentColor: '#0af', kbdBackground: '#222' });
  return { ...h, server, toasts, active, keys: () => Object.fromEntries(server.stored.Shortcuts.map(({ Name, Key }) => [Name, Key])),
    set(action, key) { const field = h.document.querySelector(`[data-action="${action}"]`); field.focus(); field.dispatchEvent(new h.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); },
    async settled() { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); } };
}
const elsewhere = stored => { stored.Shortcuts = [{ Name: 'GoToHome', Key: 'W' }]; };
for (const [when, happens] of [['of which this page has not heard yet', server => { server.other(elsewhere); }], ['in the moment one is set here', server => { server.between = elsewhere; }]]) {
  test(`a key set in another tab or on another device ${when} is not lost`, async t => {
    const h = keysHere(t);
    happens(h.server);
    h.set('FrameStepBack', 'q'); await h.settled();
    assert.deepEqual(h.keys(), { GoToHome: 'W', FrameStepBack: 'Q' });
    assert.deepEqual(h.server.kinds, ['refused', 'read', 'saved'], 'the list is read again only where the server asks for it');
    h.set('FrameStepBack', 'Backspace'); await h.settled();
    assert.deepEqual(h.keys(), { GoToHome: 'W' }, 'the default key again, and only for this one');
    assert.deepEqual(h.toasts, []);
  });
}
test('a key the server did not take stays, is told, and goes along with the next one, also when another device saved in between', async t => {
  const h = keysHere(t);
  h.expectConsoleError(/after a press|Failed to save/);
  h.server.down = true;
  h.set('FrameStepBack', 'q'); await h.settled();
  assert.deepEqual(h.toasts, ['Your settings could not be saved. Please try again.']);
  assert.equal(h.active.FrameStepBack, 'Q');
  h.server.down = false; h.server.other(elsewhere);
  h.set('OpenSearch', 'f'); await h.settled();
  assert.deepEqual(h.keys(), { GoToHome: 'W', FrameStepBack: 'Q', OpenSearch: 'F' });
});
test('several keys set in a row are all saved', async t => {
  const h = keysHere(t), held = h.server.held = deferred();
  h.set('FrameStepBack', 'q'); h.set('OpenSearch', 'f'); h.set('GoToHome', 'g'); h.set('FrameStepBack', 'z');
  held.resolve(); await h.settled(); await h.settled();
  assert.deepEqual(h.keys(), { GoToHome: 'G', FrameStepBack: 'Z', OpenSearch: 'F' });
  assert.deepEqual(h.toasts, []);
});

test('shortcut overrides that failed to load are listed but cannot be rebound over the stored list', t => {
  const writes = [];
  const Shortcuts = [{ Name: 'FrameStepForward', Key: '.', Label: 'Step Forward One Frame', Category: 'Player' }];
  const h = createHarness({ JE: { pluginConfig: { HelpPanelAutocloseDelay: 60000, Shortcuts }, userConfig: { settings: {}, shortcuts: null }, currentSettings: {},
    state: { activeShortcuts: { FrameStepForward: '.' } }, pauseScreenInstance: {}, t: k => k, toast() {},
    keyCombo: e => e.key.toUpperCase() } });
  t.after(() => h.close());
  for (const file of ['core/ui-kit.js', 'tags/rating-sources.js', 'enhanced/config.js', 'enhanced/icons.js', 'enhanced/helpers.js', 'enhanced/player/subtitles.js']) h.load(file);
  h.JE.saveUserSettings = async (file, doc) => { writes.push([file, JSON.parse(JSON.stringify(doc))]); };
  h.JE.currentSettings = h.JE.loadSettings();
  h.JE.themer = { getThemeVariables: () => ({}) };
  for (const file of ['ui-panel-settings.js', 'ui-panel-template.js', 'ui-panel-shortcut-editor.js']) h.load(`enhanced/settingspanel/${file}`);
  const help = h.document.createElement('div');
  help.innerHTML = h.JE.internals.enhancedUi.buildPanelHtml({});
  h.document.body.append(help);
  h.JE.internals.enhancedUi.wireShortcutEditor({ help, pluginShortcuts: Shortcuts, primaryAccentColor: '#0af', kbdBackground: '#222' });
  const key = help.querySelector('.shortcut-key[data-action="FrameStepForward"]');
  assert.equal(key.textContent, '.');
  key.focus();
  key.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'q', bubbles: true, cancelable: true }));
  help.querySelector('.shortcut-toggle[data-action="FrameStepForward"]').click();
  assert.deepEqual(writes, []);
  assert.equal(h.JE.state.activeShortcuts.FrameStepForward, '.');
});

test('the shared panel registry keeps every member the admin page and item editor read', t => {
  const h = createHarness({ JE: { t: key => key, escapeHtml: value => String(value), core: {}, currentSettings: {}, pluginConfig: {}, session: { onUserChange() {} } } });
  t.after(() => h.close());
  for (const file of ['ui-release-notes', 'ui-panel-template', 'ui-panel-shortcut-editor', 'ui-panel-settings', 'ui-panel-tag-editor', 'ui-panel-hidden-content',
    'ui-panel-language', 'ui-panel-tag-looks', 'ui-panel-tag-preview', 'ui-panel-tag-portable', 'ui-panel-media-tags', 'ui-panel-resize', 'ui-panel']) {
    h.load(`enhanced/settingspanel/${file}.js`);
  }
  const ui = h.JE.internals.enhancedUi;
  // admin-tags.js, admintags/sections/layout.js and portable.js, tags/tag-item-editor.js, configPage.html.
  assert.equal(typeof ui.createTagPreview, 'function');
  assert.equal(typeof ui.bindTagPreviewInteraction, 'function');
  assert.deepEqual(Object.keys(ui.tagGroupEditorData).sort(), ['GROUP_META', 'QUALITY_CATS', 'effectiveBool', 'sortedQualityCats', 'stepCap']);
  assert.deepEqual(Object.keys(ui.tagPortable).sort(), ['buttonHtml', 'copyText', 'download', 'errorOf', 'errorText', 'fieldName', 'injectDialogCss',
    'openDialog', 'parseDocument', 'previewHtml', 'readFile', 'sourceHtml', 'stamp', 'valueText', 'wireSource']);
  assert.equal(ui.createTagPreview(null), null, 'no preview without a mount or layout controller');
  assert.equal(ui.tagGroupEditorData.stepCap(10, 1, { capAll: true }), 0);
  assert.equal(ui.tagGroupEditorData.stepCap(0, -1, {}), 10);
  assert.equal(ui.tagGroupEditorData.stepCap(3, 1, { capFixed: true }), null);
  const plain = value => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(ui.tagPortable.parseDocument('[1]')), { error: 'not-object' });
  assert.deepEqual(plain(ui.tagPortable.parseDocument('{')), { error: 'not-json' });
  assert.equal(typeof h.JE.showEnhancedPanel, 'function');
});

// Upstream 6f487184 (#835): jellyfin-web's player listens for keys on document, so typing K, J, L or Space in the
// panel's search paused and seeked the video. Typed characters stay inside the panel; Escape, Tab, Enter and the
// arrows still bubble, and '?' outside a text field still reaches document, where it closes the panel.
test('typed characters stay inside the panel while navigation keys and a bare ? still reach the page', async t => {
  const h = panelHarness(t, { ajax: request => request.type === 'GET' ? h.snapshot('loaded-r1') : null });
  const build = h.ui.buildPanelHtml;
  h.ui.buildPanelHtml = () => build().replace('<h3 class="je-pane-title">UI</h3>', '<h3 class="je-pane-title">UI</h3><input id="je-test-search" type="search">');
  await h.JE.showEnhancedPanel();
  const reached = [];
  h.document.addEventListener('keydown', ev => reached.push(ev.key));
  const press = (target, key) => target.dispatchEvent(new h.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  const search = h.document.getElementById('je-test-search');
  for (const key of ['k', 'J', 'l', ' ', '?', '1']) press(search, key);
  assert.deepEqual(reached, [], 'typing in the search reaches no page handler');
  assert.ok(h.panel(), "a typed '?' does not close the panel");
  for (const key of ['ArrowDown', 'Enter', 'Tab']) press(search, key);
  assert.deepEqual(reached, ['ArrowDown', 'Enter', 'Tab']);
  const title = h.panel().querySelector('.je-pane-title');
  press(title, 'k');
  assert.deepEqual(reached, ['ArrowDown', 'Enter', 'Tab'], 'a letter outside a text field stays inside too');
  press(title, '?');
  assert.equal(h.panel(), null, "'?' outside a text field still closes the panel");
  await h.JE.showEnhancedPanel();
  press(h.document.getElementById('je-test-search'), '\u061f');
  assert.ok(h.panel());
  press(h.panel().querySelector('.je-pane-title'), '\u061f');
  assert.equal(h.panel(), null, 'so does the question mark of an Arabic keyboard');
});

/** An open panel whose player section shows two settings and what the administrator allows, and what the loader would tell it. */
async function openLive(t) {
  const live = liveFixture();
  const h = panelHarness(t, { live, ajax: request => request.type === 'GET' ? h.snapshot('loaded-r1') : { Revision: 'saved-r2' } });
  h.JE.loader = { ensure: async () => {} };
  const template = h.ui.buildPanelHtml;
  h.ui.buildPanelHtml = ctx => template(ctx).replace('<div class="je-panel-nav-items">', '<input id="jePanelSearch"><div class="je-panel-nav-items">')
    .replace('</div></div>', `<section class="je-pane" data-pane="player"><h3 class="je-pane-title">${h.JE.t('player')}</h3><input type="checkbox" id="autoPauseToggle"${h.JE.currentSettings.autoPauseEnabled ? ' checked' : ''}>
      <select id="mode"><option>${h.JE.currentSettings.watchProgressMode}</option><option>other</option></select><input id="delay" type="number"><input id="alpha" type="range"><input id="colour" type="color">
      <button class="shortcut-key" data-action="OpenSearch">/</button>${h.JE.pluginConfig.HiddenContentEnabled ? '<p id="hidden-content">' : ''}</section></div></div>`);
  await h.JE.showEnhancedPanel();
  h.panel().querySelector('[data-tab="player"]').click();
  await flush();
  const on = id => h.document.getElementById(id);
  return { ...h, live, on, fire: (target, type) => target.dispatchEvent(new h.window.Event(type, { bubbles: true })),
    elsewhere(changes, rest = {}) { Object.assign(h.JE.currentSettings, changes); live.change({ settings: Object.keys(changes), ...rest }); } };
}

test('an open panel shows what another device or the administrator changed, where the user is in it, and only then is it built again', async t => {
  const h = await openLive(t);
  const first = h.panel();
  first.style.transform = 'none'; first.style.left = '31px'; first.style.top = '12px';
  h.on('jePanelSearch').value = 'pau';
  h.on('autoPauseToggle').focus();
  h.elsewhere({ autoPauseEnabled: true });
  assert.notEqual(h.panel(), first);
  assert.equal(h.document.querySelectorAll('#jellyfin-enhanced-panel').length, 1);
  assert.equal(h.on('autoPauseToggle').checked, true);
  assert.equal(h.document.activeElement.id, 'autoPauseToggle');
  assert.deepEqual([h.panel().querySelector('.je-pane.active').dataset.pane, h.on('jePanelSearch').value, h.panel().style.left, h.panel().style.top, h.panel().style.transform], ['player', 'pau', '31px', '12px', 'none']);

  const second = h.panel();
  h.elsewhere({ lastOpenedTab: 'ui' });
  assert.equal(h.panel(), second, 'the section another device has open is no reason');
  h.live.change({ config: ['ToastDuration'] });
  assert.equal(h.panel(), second, 'nor is a setting it shows nothing of');
  h.JE.pluginConfig.HiddenContentEnabled = true;
  h.live.change({ config: ['HiddenContentEnabled'] });
  assert.ok(h.on('hidden-content'), 'a feature the administrator turned on has its section');
  h.JE.t = key => `de:${key}`;
  h.live.change({ words: true });
  assert.equal(h.panel().querySelector('[data-pane="player"] h3').textContent, 'de:player');
  h.document.getElementById('closeSettingsPanel').click();
  h.elsewhere({ autoPauseEnabled: false });
  assert.equal(h.panel(), null, 'a closed one stays closed');
});

test('an open panel waits while somebody is in the middle of something in it', async t => {
  const h = await openLive(t);
  const shown = h.panel();
  const waits = (what, begin, end) => {
    begin();
    h.elsewhere({ autoPauseEnabled: !h.JE.currentSettings.autoPauseEnabled });
    assert.equal(h.panel(), shown, what);
    end();
  };
  waits('a slider is held', () => h.fire(h.on('alpha'), 'pointerdown'), () => { h.fire(h.on('alpha'), 'input'); assert.equal(h.live.retry(), 1); h.fire(h.document, 'pointerup'); h.fire(h.on('alpha'), 'pointerdown'); });
  waits('a list is open', () => { h.fire(h.document, 'pointerup'); h.fire(h.on('mode'), 'pointerdown'); h.fire(h.document, 'pointerup'); }, () => h.fire(h.on('mode'), 'change'));
  const press = (id, key, more) => { h.on(id).focus(); h.on(id).dispatchEvent(new h.window.KeyboardEvent('keydown', { key, bubbles: true, ...more })); };
  waits('a list is opened with OK, closed without a choice, and opened again', () => press('mode', 'Enter'), () => {
    press('mode', 'Enter'); assert.equal(h.live.retry(), 1); assert.equal(h.panel(), shown, 'the second press may have opened it');
    h.on('delay').focus();
  });
  waits('a list is opened with Space', () => press('mode', ' '), () => h.fire(h.on('mode'), 'change'));
  waits('a list is opened with Alt and an arrow', () => press('mode', 'ArrowDown', { altKey: true }), () => h.on('delay').focus());
  waits('the colours are a window of the system', () => { h.on('colour').focus(); h.fire(h.on('colour'), 'pointerdown'); h.fire(h.document, 'pointerup'); h.fire(h.on('colour'), 'focusout'); }, () => h.on('delay').focus());
  waits('a number is being typed', () => h.fire(h.on('delay'), 'input'), () => h.fire(h.on('delay'), 'change'));
  waits('a new key is waited for', () => h.document.querySelector('.shortcut-key').focus(), () => {
    h.live.change({ documents: ['shortcuts'], stored: { shortcuts: { Shortcuts: [{ Name: 'FrameStepForward', Key: 'W' }] } } });
    assert.equal(h.panel(), shown);
    assert.deepEqual(JSON.parse(JSON.stringify(h.JE.userConfig.shortcuts.Shortcuts)), [{ Name: 'FrameStepForward', Key: 'W' }], 'it is saved with the keys of the other device');
    h.on('mode').focus();
  });
  let saved;
  h.window.ApiClient.ajax = () => new Promise(resolve => { saved = () => resolve({ Revision: 'r3' }); });
  h.JE.currentSettings.autoResumeEnabled = !h.JE.currentSettings.autoResumeEnabled;
  const save = h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  await flush();
  waits('a change made here is on its way', () => {}, () => saved());
  await save;
  assert.equal(h.live.retry(), 0);
  assert.notEqual(h.panel(), shown);
  assert.equal(h.on('autoPauseToggle').checked, h.JE.currentSettings.autoPauseEnabled);
});

test('newer settings wait for a dialog of the panel, not for a window behind it, whenever that comes', async t => {
  for (const [id, first, waits] of [['seerr-details', true, false], ['seerr-details', false, false], ['pause-screen-overlay', false, false], ['question', false, true]]) {
    const newer = deferred();
    const h = panelHarness(t, { ajax: request => request.type === 'GET' ? newer.promise : null });
    const show = () => {
      (waits ? h.panel() : h.document.body).insertAdjacentHTML('beforeend', `<div id="${id}" role="dialog" aria-modal="true"></div>`);
      h.document.getElementById(id).getClientRects = () => [{}];
    };
    if (first) show();
    const opening = h.JE.showEnhancedPanel(), shown = h.panel();
    if (!first) show();
    newer.resolve(h.snapshot('other-tab-r2', { AutoPauseEnabled: true }));
    await opening;
    await advance(1000);
    assert.equal(h.panel() === shown, waits, `${id}, ${first ? 'there before' : 'opened after'} the panel`);
    h.document.getElementById(id).remove();
    await advance(1000);
    assert.ok(h.panel());
    assert.notEqual(h.panel(), shown);
  }
});

test('newer settings that arrive while a new key is being set wait until that is done', async t => {
  const newer = deferred();
  const h = panelHarness(t, { ajax: request => request.type === 'GET' ? newer.promise : null });
  const template = h.ui.buildPanelHtml;
  h.ui.buildPanelHtml = ctx => template(ctx).replace('</section>', '<button class="shortcut-key" data-action="OpenSearch">/</button></section>');
  const opening = h.JE.showEnhancedPanel(), shown = h.panel(), key = h.document.querySelector('.shortcut-key');
  key.focus();
  newer.resolve(h.snapshot('other-tab-r2', { AutoPauseEnabled: true }));
  await opening;
  await advance(5000);
  assert.equal(h.panel(), shown);
  assert.equal(h.document.activeElement, key);
  h.document.getElementById('closeSettingsPanel').focus();
  await advance(1000);
  assert.ok(h.panel());
  assert.notEqual(h.panel(), shown, 'then it shows them');
  const last = h.panel();
  await advance(5000);
  assert.equal(h.panel(), last, 'once');
});

test('keys set on another device work and are shown at once, in the document the panel saves', async t => {
  const h = await openLive(t);
  const document = h.JE.userConfig.shortcuts, active = h.JE.state.activeShortcuts, shown = h.panel();
  h.JE.initializeShortcuts = () => { for (const { Name, Key } of h.JE.userConfig.shortcuts.Shortcuts) h.JE.state.activeShortcuts[Name] = Key; };
  h.live.change({ documents: ['shortcuts'], stored: { shortcuts: { Shortcuts: [{ Name: 'OpenSearch', Key: 'Q' }] } } });
  assert.equal(h.JE.userConfig.shortcuts, document);
  assert.equal(h.JE.state.activeShortcuts, active);
  assert.deepEqual({ ...active }, { OpenSearch: 'Q' }, 'one that is gone is gone');
  assert.notEqual(h.panel(), shown);
  h.live.change({ documents: ['shortcuts'], stored: { shortcuts: null } });
  assert.deepEqual({ ...active }, { OpenSearch: 'Q' }, 'keys that could not be read are not none');
});

test('keys that did not come at start are asked for as the panel opens, each time until they are there', async t => {
  let away = true;
  const asked = [], h = panelHarness(t, { ajax: request => {
    if (!/\/shortcuts\.json\?/.test(request.url)) return h.snapshot('loaded-r1');
    asked.push(request.type);
    if (away) throw new Error('server away');
    return { Shortcuts: [{ Name: 'OpenSearch', Key: 'Q' }] };
  } });
  h.window.console.warn = () => {};
  h.JE.userConfig.shortcuts = null;
  const open = async () => { await h.JE.showEnhancedPanel(); await new Promise(resolve => { setTimeout(resolve, 5); }); };
  await open();
  assert.deepEqual([asked, h.JE.userConfig.shortcuts, !!h.panel()], [['GET'], null, true], 'unknown is not none');
  const first = h.panel();
  await h.JE.showEnhancedPanel();
  assert.equal(h.panel(), null, 'closed');
  away = false;
  await open();
  assert.deepEqual(JSON.parse(JSON.stringify(h.JE.userConfig.shortcuts)), { Shortcuts: [{ Name: 'OpenSearch', Key: 'Q' }] });
  assert.ok(h.panel() && h.panel() !== first);
  await h.JE.showEnhancedPanel(); await open();
  assert.equal(asked.length, 2, 'not asked for again once they are there');
});

test('keys that arrive while one has the focus that cannot be set yet are there at once', async t => {
  const keys = deferred(), h = panelHarness(t, { ajax: request => /\/shortcuts\.json\?/.test(request.url) ? keys.promise : h.snapshot('loaded-r1') });
  const template = h.ui.buildPanelHtml;
  h.ui.buildPanelHtml = ctx => template(ctx).replace('</section>', '<kbd class="shortcut-key" tabindex="0" data-action="OpenSearch">/</kbd></section>');
  h.JE.userConfig.shortcuts = null;
  await h.JE.showEnhancedPanel();
  const shown = h.panel();
  h.document.querySelector('.shortcut-key').focus();
  keys.resolve({ Shortcuts: [{ Name: 'OpenSearch', Key: 'Q' }] });
  await flush(); await flush();
  assert.ok(h.panel());
  assert.notEqual(h.panel(), shown);
});

/** The panel's real markup, every text of it asked for from `t`. */
function wholePanel(t, translate) {
  const Shortcuts = [{ Name: 'OpenSearch', Key: '/', Label: 'Open Search', Category: 'Global' }, { Name: 'FrameStepForward', Key: '.', Label: 'Step Forward One Frame', Category: 'Player' },
    { Name: 'OpenEpisodePreview', Key: 'P', Label: 'Open Episode Preview', Category: 'Player' }];
  const h = createHarness({ JE: { pluginConfig: { Shortcuts }, userConfig: { settings: {}, shortcuts: { Shortcuts: [{ Name: 'OpenSearch', Key: 'Q' }, { Name: 'FrameStepForward', Key: 'W' }] } }, currentSettings: {},
    state: { activeShortcuts: { OpenSearch: 'Q', FrameStepForward: 'W', OpenEpisodePreview: 'P' } }, pauseScreenInstance: {}, t: translate, toast() {}, keyCombo: e => e.key.toUpperCase() } });
  t.after(() => h.close());
  for (const file of ['core/ui-kit.js', 'tags/rating-sources.js', 'enhanced/config.js', 'enhanced/icons.js', 'enhanced/helpers.js', 'enhanced/player/subtitles.js']) h.load(file);
  h.JE.saveUserSettings = async () => {};
  h.JE.currentSettings = h.JE.loadSettings();
  h.JE.themer = { getThemeVariables: () => ({}) };
  for (const file of ['ui-panel-settings.js', 'ui-panel-template.js', 'ui-panel-shortcut-editor.js', 'ui-panel-resize.js']) h.load(`enhanced/settingspanel/${file}`);
  const help = h.document.createElement('div');
  help.innerHTML = h.JE.internals.enhancedUi.buildPanelHtml({ logoUrl: 'http://jellyfin.test/logo.png' });
  h.document.body.append(help);
  h.JE.internals.enhancedUi.wireShortcutEditor({ help, pluginShortcuts: Shortcuts, primaryAccentColor: '#0af', kbdBackground: '#222' });
  return { h, help };
}

test('a screen reader gets the names of the panel\'s buttons and colours, and never the word an icon font draws', t => {
  const { help } = wholePanel(t, (key, values) => values ? `${key} ${Object.values(values).join(' ')}` : key);
  const icons = [...help.querySelectorAll('.material-icons')];
  assert.ok(icons.length > 0);
  assert.deepEqual(icons.filter(icon => !icon.closest('[aria-hidden="true"]')).map(icon => icon.textContent), []);
  const named = control => {
    const own = control.cloneNode(true);
    own.querySelectorAll('[aria-hidden="true"]').forEach(hidden => hidden.remove());
    return control.getAttribute('aria-label') || own.textContent.trim() || control.title;
  };
  assert.deepEqual([...help.querySelectorAll('button')].filter(button => !named(button)).map(button => button.id || button.className), []);
  const colours = [...help.querySelectorAll('.je-subtitle-color-controls input')].map(input => input.getAttribute('aria-label'));
  assert.equal(new Set(colours).size, 4, 'which colour, and how much of it');
  // Which shortcut the button switches off, and whether it is.
  const toggle = help.querySelector('.shortcut-toggle[data-action="OpenSearch"]');
  assert.match(named(toggle), /Open Search/);
  assert.equal(toggle.getAttribute('aria-pressed'), 'false');
  toggle.click();
  assert.equal(toggle.getAttribute('aria-pressed'), 'true');
});

test('the panel has no text of its own in English: all of it comes from the language files', t => {
  const { help } = wholePanel(t, () => '§');
  // Names, a sample, units, key names and what a font draws; the names of the subtitle looks are the presets' own.
  const NO_TEXT = '.material-icons, .shortcut-key, style, #watchProgressTimeFormatSelect option, #subtitleColorPreview, #subtitlePositionPreview, .preset-box';
  const English = /[A-Za-z]{3,}/, NAMES = /Jellyfin Enhanced|GitHub/g, found = [];
  for (const element of help.querySelectorAll('*')) {
    if (element.closest(NO_TEXT)) continue;
    const texts = [...element.childNodes].filter(node => node.nodeType === 3).map(node => node.data);
    for (const name of ['title', 'aria-label', 'placeholder', 'alt']) texts.push(element.getAttribute(name) ?? '');
    found.push(...texts.map(text => text.replace(NAMES, '').trim()).filter(text => English.test(text)));
  }
  assert.deepEqual(found, []);
});

test('a switch says what it did once it is saved, and a save that fails says only that', async t => {
  const h = settingsHarness(t, { html: '<input type="checkbox" id="nativePosterTagsToggle">' });
  h.expectConsoleError(/Failed to save settings\.json/);
  const said = [], answers = [];
  Object.assign(h.JE.userConfig, { settingsRevision: 'r1' });
  h.JE.pluginConfig.NativePosterTagsEnabled = true;
  h.JE.toast = text => said.push(text.replace(/:.*/, ''));
  h.window.ApiClient.ajax = () => new Promise((resolve, reject) => answers.push({ resolve, reject }));
  h.JE.internals.enhancedUi.wireSettingsListeners({ resetAutoCloseTimer() {}, onClose() {} });
  const flip = id => { const control = h.document.getElementById(id); control.checked = !control.checked; control.dispatchEvent(new h.window.Event('change')); return control; };
  for (const [id, message] of [['autoPauseToggle', 'toast_feature_status'], ['nativePosterTagsToggle', 'toast_native_poster_tags_saved']]) {
    said.length = 0;
    flip(id); await h.settle();
    assert.deepEqual(said, [], `${id}: not before the server has it`);
    answers.shift().resolve({ Revision: 'r2' }); await h.settle();
    assert.deepEqual(said, [message], id);
    said.length = 0;
    flip(id); await h.settle();
    answers.shift().reject({ status: 500 }); await h.settle();
    assert.equal(said.length, 1, `${id}: one message, not that it worked`);
    assert.match(said[0], /save_failed|could not be saved/);
  }
});

test('opened from a menu that holds the focus while it closes, the panel does not fight over it and has it once the menu is gone', async t => {
  const h = panelHarness(t, { ajax: request => request.type === 'GET' ? h.snapshot('loaded-r1') : null });
  const menu = rivalWindow(h.document, h.document.getElementById('opener'));
  await h.JE.showEnhancedPanel();
  assert.ok(menu.answers < 10, `the menu had to take the focus back ${menu.answers} times`);
  menu.close();
  assert.ok(h.panel().contains(h.document.activeElement), 'the panel has the focus');
  h.document.getElementById('opener').focus();
  assert.ok(h.panel().contains(h.document.activeElement), 'and keeps it');
});

test('an arrow key held at the edge of the panel on a TV does not wear it out: the focus is in the panel after each of thirty steps', async t => {
  const h = panelHarness(t, { ajax: request => request.type === 'GET' ? h.snapshot('loaded-r1') : null });
  const behind = h.document.getElementById('opener');
  await h.JE.showEnhancedPanel();
  const inside = [];
  for (let step = 0; step < 30; step++) {
    // Jellyfin moves a remote's focus by position. The panel hears of it twice: something outside has it, and something inside lost it.
    behind.focus();
    await null;
    inside.push(h.panel().contains(h.document.activeElement));
  }
  assert.deepEqual(inside, Array(30).fill(true));
});

/** Signing out and somebody else in, as core/session.ts tells it. */
function twoPeople() {
  let epoch = 0; const leave = [];
  return { session: { getEpoch: () => epoch, onUserChange: (_name, callback) => { leave.push(callback); } }, next() { epoch++; for (const callback of leave) callback(); } };
}

test('what a switch saved for somebody who has left is not told to the next person', async t => {
  const h = settingsHarness(t, { html: '<input type="checkbox" id="nativePosterTagsToggle">' }), people = twoPeople();
  const said = [], answers = [];
  Object.assign(h.JE.userConfig, { settingsRevision: 'r1' });
  h.JE.session = people.session;
  h.JE.pluginConfig.NativePosterTagsEnabled = true;
  h.JE.toast = text => said.push(text);
  h.window.ApiClient.ajax = () => new Promise(resolve => answers.push(resolve));
  h.JE.internals.enhancedUi.wireSettingsListeners({ resetAutoCloseTimer() {}, onClose() {} });
  // The first is on its way to the server, the second waits for its turn and is never sent.
  for (const id of ['autoPauseToggle', 'nativePosterTagsToggle']) { const control = h.document.getElementById(id); control.checked = !control.checked; control.dispatchEvent(new h.window.Event('change')); }
  await h.settle();
  h.JE.userConfig = { settings: {}, settingsRevision: 'theirs', shortcuts: { Shortcuts: [] } };
  people.next();
  answers.shift()({ Revision: 'r2' });
  await h.settle(); await h.settle();
  assert.deepEqual({ said, sent: answers.length }, { said: [], sent: 0 });
});

test('the window with the release notes goes with whoever asked for it, also while it still waits for them', async t => {
  const answers = [], people = twoPeople();
  const h = createHarness({
    JE: { t: key => key, icon: () => '', IconName: {}, escapeHtml: value => String(value ?? ''), themer: { getThemeVariables: () => ({}) }, session: people.session },
    fetch: () => new Promise(resolve => answers.push(resolve)),
  });
  t.after(() => h.close());
  h.load('enhanced/settingspanel/ui-release-notes.js');
  const panel = () => h.document.getElementById('jellyfin-release-notes-notification'), ask = () => h.JE.internals.enhancedUi.showReleaseNotesNotification();
  const asked = ask();
  assert.ok(panel());
  people.next();
  assert.equal(panel(), null, 'while it waited');
  answers.shift()(jsonResponse({ body: 'Notes', tag_name: 'v12.1', published_at: '2026-11-01T12:00:00Z', html_url: 'https://github.com/x' }));
  await asked;
  assert.equal(panel(), null, 'the notes came after they left');
  await ask();
  assert.ok(panel());
  people.next();
  assert.equal(panel(), null, 'open as they left');
});

test('the personal request updates toggle appears only when the admin offers it on a Requests tab and updates the badge live', async t => {
  const renderToggle = (pluginConfig, settings = {}) => {
    const h = createHarness({
      JE: {
        pluginConfig: { HelpPanelAutocloseDelay: 60000, ...pluginConfig },
        userConfig: { settings, shortcuts: { Shortcuts: [] } },
        currentSettings: {}, state: { activeShortcuts: {} }, pauseScreenInstance: {}, t: k => k, toast() {},
      },
    });
    t.after(() => h.close());
    for (const file of ['core/ui-kit.js', 'tags/rating-sources.js', 'enhanced/config.js', 'enhanced/icons.js', 'enhanced/helpers.js', 'enhanced/player/subtitles.js']) h.load(file);
    h.JE.currentSettings = h.JE.loadSettings();
    h.JE.themer = { getThemeVariables: () => ({}) };
    for (const file of ['ui-panel-settings.js', 'ui-panel-template.js']) h.load(`enhanced/settingspanel/${file}`);
    const tpl = h.document.createElement('template');
    tpl.innerHTML = h.JE.internals.enhancedUi.buildPanelHtml({});
    return tpl.content.querySelector('#requestsStatusBadgeToggle');
  };

  for (const off of [
    {},
    { DownloadsPageEnabled: true, DownloadsStatusBadgeEnabled: false, DownloadsUseNativeTab: true },
    { DownloadsPageEnabled: false, DownloadsStatusBadgeEnabled: true, DownloadsUseNativeTab: true },
    { DownloadsPageEnabled: true, DownloadsStatusBadgeEnabled: true, DownloadsUseNativeTab: false, DownloadsUseCustomTabs: false },
  ]) {
    assert.equal(renderToggle(off), null, JSON.stringify(off));
  }
  for (const on of [
    { DownloadsPageEnabled: true, DownloadsStatusBadgeEnabled: true, DownloadsUseNativeTab: true },
    { DownloadsPageEnabled: true, DownloadsStatusBadgeEnabled: true, DownloadsUseCustomTabs: true },
  ]) {
    const el = renderToggle(on);
    assert.ok(el, JSON.stringify(on));
    assert.equal(el.checked, true, 'defaults to on for new users');
  }
  assert.equal(renderToggle({ DownloadsPageEnabled: true, DownloadsStatusBadgeEnabled: true, DownloadsUseNativeTab: true }, { requestsStatusBadgeEnabled: false }).checked, false);

  let notified = 0;
  const h = settingsHarness(t, { html: '<input type="checkbox" id="requestsStatusBadgeToggle" checked>' });
  h.JE.requestsTabBadge = { refresh() {}, settingChanged() { notified++; } };
  h.JE.internals.enhancedUi.wireSettingsListeners({ resetAutoCloseTimer() {}, onClose() {} });
  const toggle = h.document.getElementById('requestsStatusBadgeToggle');
  toggle.checked = false;
  toggle.dispatchEvent(new h.window.Event('change'));
  await h.settle();
  assert.equal(h.JE.currentSettings.requestsStatusBadgeEnabled, false);
  assert.equal(h.writes.at(-1).requestsStatusBadgeEnabled, false);
  assert.equal(notified, 1);
});
