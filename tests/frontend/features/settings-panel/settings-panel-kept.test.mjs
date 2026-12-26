import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../../helpers/harness.mjs';
import { contractValue } from '../../contracts/fixtures.mjs';
import { liveFixture } from '../../helpers/live.mjs';
import { advance } from '../../helpers/runtime/clock.mjs';

// What opening the settings panel, moving about in it and closing it cost: elements built, requests, saves.

const flush = () => new Promise(resolve => setImmediate(resolve));

/** The real dialog host over the real settings save path: two sections, a switch that shows a setting, a number and a search. */
function panelHarness(t, phone = false) {
  const requests = [], live = liveFixture(), userChanged = [];
  let revision = 1;
  const h = createHarness({
    html: '<button id="opener">open</button>',
    JE: {
      pluginConfig: { HelpPanelAutocloseDelay: 60000 }, userConfig: { settings: { isAdmin: false, autoPauseEnabled: false }, settingsRevision: 'r1', shortcuts: { Shortcuts: [] } },
      currentSettings: {}, t: key => key, toast() {}, keyListener() {}, initializeShortcuts() {}, state: { activeShortcuts: { x: '1' } }, live: live.live,
      session: { getEpoch: () => 1, onUserChange: (_name, callback) => { userChanged.push(callback); } },
      themer: { getThemeVariables: () => ({ panelBg: '#000', secondaryBg: '#111', primaryAccent: '#0af', altAccent: '#222', blur: '0px', textColor: '#fff', logo: '' }) },
    },
    apiClient: { ajax: async request => { requests.push(request); await h.answers?.(request); if (request.url.includes('shortcuts.json')) return { Shortcuts: [] }; return request.type === 'POST' ? { Revision: `r${++revision}` } : contractValue('RevisionedSettingsResponse', { Revision: `r${revision}`, Settings: { IsAdmin: false } }); } },
    globals: { matchMedia: () => ({ matches: phone, addEventListener() {}, removeEventListener() {} }) },
  });
  t.after(() => h.close());
  for (const file of ['contracts/bootstrap.js', 'core/ui-kit.js', 'enhanced/config.js']) h.load(file);
  h.JE.currentSettings = h.JE.loadSettings();
  h.JE.escapeHtml = h.JE.core.ui.escapeHtml;
  h.JE.core.dom ??= { afterNextPaint: callback => { h.window.setTimeout(callback, 20); } };
  h.JE.loader = { ensure: async () => {} };
  h.window.Element.prototype.getClientRects = function () { return [{ width: 1, height: 1 }]; };
  h.load('enhanced/settingspanel/ui-panel.js');
  const ui = h.JE.internals.enhancedUi, closers = [];
  ui.buildPanelHtml = () => `<div class="panel-header"><div id="jePanelTitle">JE</div><button id="closeSettingsPanel">x</button></div>
    <div class="je-panel-dock"><select id="jePanelSection"></select></div><div class="je-panel-body"><nav class="je-panel-nav"><input id="jePanelSearch"><ul id="jePanelSearchResults" hidden></ul><div class="je-panel-nav-items"></div></nav><div class="je-panel-main">
    <section class="je-pane" data-pane="player"><h3 class="je-pane-title">Player</h3><input type="checkbox" id="autoPauseToggle"${h.JE.currentSettings.autoPauseEnabled ? ' checked' : ''}><input id="delay" type="number" value="5"><input type="checkbox" id="elsewhere"${h.elsewhere ? ' checked' : ''}><button class="shortcut-key" data-action="OpenSearch">/</button><button>Manage (${h.count ?? 0})</button></section>${h.JE.spoilerBlur?.buildSettingsHtml({ presetBoxBackground: '#111', toggleAccentColor: '#0af' }) ?? ''}
    <section class="je-pane" data-pane="ui"><h3 class="je-pane-title">Interface</h3></section></div></div>`;
  ui.wireMiscSettingsControls = ctx => { h.ctx = ctx; ctx.onClose(() => closers.push('down')); h.wired?.(ctx); };
  const posts = () => requests.filter(r => r.type === 'POST').map(r => JSON.parse(r.data).Settings);
  const on = id => h.document.getElementById(id), panel = () => on('jellyfin-enhanced-panel');
  return Object.assign(h, { live, userChanged, requests, closers, posts, on, panel,
    section: slug => panel().querySelector(`[data-tab="${slug}"]`), shown: () => panel().querySelector('.je-pane.active').dataset.pane,
    fire: (target, type) => target.dispatchEvent(new h.window.Event(type, { bubbles: true })),
    async open() { await h.JE.showEnhancedPanel(); await flush(); return panel(); },
    async shut() { on('closeSettingsPanel').click(); await flush(); assert.equal(panel(), null); } });
}

test('a panel opened again is the one that was closed: nothing of it is built a second time', async t => {
  const h = panelHarness(t);
  const first = await h.open();
  h.section('ui').click();
  h.on('jePanelSearch').value = 'pla';
  h.fire(h.on('jePanelSearch'), 'input');
  assert.equal(h.section('ui').style.display, 'none');
  first.style.transform = 'none'; first.style.left = '31px';
  await h.shut();
  assert.deepEqual(h.closers, [], 'a closed panel is not taken down');
  assert.equal(h.document.getElementById('jePanelSheet'), null);
  h.on('opener').focus();
  assert.equal(await h.open(), first);
  // As a new one opens: on the section used last, in the middle, with nothing in the search.
  assert.deepEqual([h.shown(), h.on('jePanelSearch').value, h.section('ui').style.display, first.style.left, first.style.transform], ['ui', '', '', '50%', 'translate(-50%, -50%)']);
  assert.equal(h.document.activeElement, first);
  h.document.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(h.panel(), null);
  assert.equal(h.document.activeElement.id, 'opener');
});

test('a panel opened again never shows what is not set any more', async t => {
  const h = panelHarness(t);
  /** What happens while the panel is closed, or as it closes, makes the next one a new one. */
  const makesNew = async (what, { before, after } = {}) => {
    const old = await h.open(), down = h.closers.length;
    before?.();
    await h.shut();
    await after?.();
    assert.notEqual(await h.open(), old, what);
    assert.equal(h.closers.length, down + 1, `${what}: the old one is taken down, once`);
    assert.equal(h.on('autoPauseToggle').checked, h.JE.currentSettings.autoPauseEnabled, what);
    await h.shut();
  };
  await makesNew('a setting changed with a key', { after() { h.JE.currentSettings.autoPauseEnabled = true; } });
  await makesNew('a change on another device', { after() { h.JE.currentSettings.autoPauseEnabled = false; h.live.change({ settings: ['autoPauseEnabled'] }); } });
  await makesNew('what the administrator changed', { after() { h.live.change({ config: ['RandomButtonEnabled'] }); } });
  await makesNew('another language', { after() { h.live.change({ words: true }); } });
  await makesNew('a number typed and not taken over', { before() { h.on('delay').value = '17'; h.fire(h.on('delay'), 'input'); } });
  await makesNew('a new key that is waited for', { before() { h.document.querySelector('.shortcut-key').focus(); } });
  const answer = deferred();
  await makesNew('a save that is not answered yet', {
    before() { h.answers = request => (request.type === 'POST' ? answer.promise : undefined); void h.JE.saveUserSettings('settings.json', { ...h.JE.currentSettings, autoPauseEnabled: false }); void h.JE.saveUserSettings('settings.json', h.JE.currentSettings); },
    async after() { answer.resolve(); h.answers = undefined; await flush(); },
  });
  await makesNew('a switch that is not one of the settings, changed on another device while the panel is open', { before() { h.elsewhere = true; } });
  await makesNew('a number that changed on another device while the panel is open', { before() { h.count = 3; } });
  await makesNew('a list that could not be loaded', { before() { h.ctx.incomplete(); } });
  await makesNew('a list that turns out not to load after the panel was closed', { after() { h.ctx.incomplete(); } });
  const now = h.window.Date.now;
  await makesNew('a panel that is an hour old', { before() { h.window.Date.now = () => now() + 61 * 60000; } });
  h.window.Date.now = now;
  await makesNew('another user', { after() { for (const changed of h.userChanged) changed(); } });
});

test('on a phone the section used last can be chosen again in the picker of a panel that is opened again', async t => {
  const h = panelHarness(t, true), state = () => [h.on('jePanelSection').value, h.panel().querySelector('.je-panel-body').classList.contains('je-pane-open')];
  const first = await h.open();
  assert.deepEqual(state(), ['player', false]);
  h.on('jePanelSection').value = 'ui';
  h.fire(h.on('jePanelSection'), 'change');
  assert.deepEqual(state(), ['ui', true]);
  await h.shut();
  assert.equal(await h.open(), first);
  assert.deepEqual(state(), ['player', false], 'the list of sections, as in a new panel');
});

test('a setting changed in the panel stays as it was left when the panel is opened again', async t => {
  const h = panelHarness(t);
  const first = await h.open();
  h.on('autoPauseToggle').checked = true;
  h.JE.currentSettings.autoPauseEnabled = true;
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  await h.shut();
  assert.equal(await h.open(), first);
  assert.equal(h.on('autoPauseToggle').checked, true);
});

test('the keys can be changed in the next panel when they arrive after the panel was closed', async t => {
  const h = panelHarness(t), answer = deferred();
  delete h.JE.userConfig.shortcuts;
  h.answers = request => (request.url.includes('shortcuts.json') ? answer.promise : undefined);
  const first = await h.open();
  await h.shut();
  answer.resolve();
  await flush();
  assert.notEqual(await h.open(), first);
});

test('a panel that waits for a number to be typed before it shows newer keys is not opened again, nor opens by itself', async t => {
  const h = panelHarness(t), answer = deferred();
  delete h.JE.userConfig.shortcuts;
  h.answers = request => (request.url.includes('shortcuts.json') ? answer.promise : undefined);
  const first = await h.open();
  h.fire(h.on('delay'), 'input');
  answer.resolve();
  await flush();
  assert.equal(h.panel(), first, 'not under the hand');
  h.fire(h.on('delay'), 'change');
  await h.shut();
  await advance(5000);
  assert.equal(h.panel(), null);
  assert.notEqual(await h.open(), first);
});

test('the Spoiler Guard switches still save when the panel is opened again on another page', async t => {
  const h = panelHarness(t), prefs = { HideRatings: null }, saved = [];
  delete h.JE.session; // The real one.
  for (const file of ['navigation', 'session', 'lifecycle']) h.load(`core/${file}.js`);
  Object.assign(h.JE, { icon: () => '', IconName: {} });
  h.JE.pluginConfig.SpoilerBlurEnabled = true;
  h.JE.internals.spoilerGuard = { getUserPrefs: () => ({ ...prefs }), whenLoaded: async () => {}, isLoadOk: () => true, isStateLoaded: () => true, async setUserPrefs(next) { saved.push(next); await h.stored?.promise; Object.assign(prefs, next); } };
  h.load('enhanced/spoilerguard/settings-tab.js');
  h.JE.spoilerBlur = h.JE.internals.spoilerGuard;
  const box = () => h.on('sbPrefHideRatings');
  const flip = async () => { box().checked = !box().checked; h.fire(box(), 'change'); await flush(); await flush(); };
  const first = await h.open();
  await h.shut();
  h.window.location.hash = '#/details?id=2';
  h.window.dispatchEvent(new h.window.HashChangeEvent('hashchange'));
  await flush();
  assert.equal(await h.open(), first, 'a page change does not take the kept panel away');
  await flip();
  assert.deepEqual([saved.length, prefs.HideRatings, box().checked, box().disabled], [1, false, false, false]);
  // Closed before the server has answered: the next panel shows what is stored, and its switches can be used.
  h.stored = deferred();
  await flip();
  await h.shut();
  h.stored.resolve();
  await flush();
  await h.open();
  assert.deepEqual([prefs.HideRatings, box().checked, box().disabled], [null, true, false]);
  // Refused while the panel was closed: the kept one shows the switch as it was pressed, so it is not shown again.
  h.stored = deferred();
  await flip();
  assert.equal(box().checked, false);
  await h.shut();
  h.expectConsoleError(/preference save failed/);
  h.stored.reject(new Error('refused'));
  await flush(); await flush();
  await h.open();
  assert.deepEqual([prefs.HideRatings, box().checked, box().disabled], [null, true, false]);
});

test('walking through the sections saves nothing until the panel closes, and then once', async t => {
  const h = panelHarness(t);
  await h.open();
  for (const slug of ['ui', 'player', 'ui', 'player', 'ui']) { h.section(slug).click(); await flush(); }
  assert.deepEqual(h.posts(), []);
  await h.shut();
  assert.deepEqual(h.posts().map(settings => settings.LastOpenedTab ?? settings.lastOpenedTab), ['ui']);
  await h.open();
  h.section('player').click();
  h.JE.currentSettings.autoPauseEnabled = true;
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  await h.shut();
  assert.equal(h.posts().length, 2, 'a change that is saved has the section with it');
});

test('a section asks for what only it shows when somebody goes for it, once in each opening', async t => {
  const h = panelHarness(t), asked = [];
  h.JE.currentSettings.lastOpenedTab = 'player';
  h.wired = ctx => { ctx.whenWanted('ui', () => asked.push('ui')); ctx.whenWanted('player', () => asked.push('player')); };
  await h.open();
  assert.deepEqual(asked, ['player']);
  h.fire(h.section('ui'), 'pointerdown');
  h.section('ui').click();
  h.section('player').click();
  assert.deepEqual(asked, ['player', 'ui']);
  await h.shut();
  await h.open();
  assert.deepEqual(asked, ['player', 'ui', 'player']);
});

test('the letters typed in one go look through the panel once', async t => {
  const h = panelHarness(t), seen = [];
  h.wired = ctx => ctx.registerSearch({ pane: 'ui', begin: () => seen.push('begin'), end: () => seen.push('end'), search: query => { seen.push(query); return query.startsWith('co') ? [{ label: 'Colour', path: 'Interface', run() {} }] : []; } });
  await h.open();
  const box = h.on('jePanelSearch');
  box.focus();
  for (const text of ['c', 'co', 'col']) { box.value = text; h.fire(box, 'input'); }
  assert.equal(h.on('jePanelSearchResults').querySelectorAll('button').length, 1);
  box.blur();
  assert.deepEqual(seen, ['begin', 'c', 'co', 'col'], 'the letters still stand there');
  h.panel().querySelector('.je-pane').append('A list that came late.');
  await flush();
  await advance(150);
  assert.deepEqual(seen.splice(0), ['begin', 'c', 'co', 'col', 'end', 'begin', 'col']);
  await h.shut();
  assert.deepEqual(seen, ['end'], 'a closed panel is not looked through');
});
