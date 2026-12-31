// The page chrome follows its settings while the page is open (docs/rewrite/live.md): what is switched on appears, what is
// switched off leaves nothing behind, and nothing is loaded again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, loadKeyCombo } from '../helpers/harness.mjs';
import { liveFixture } from '../helpers/live.mjs';
import { everyPageCore } from '../helpers/every-page-core.mjs';
import { chromeJs, fakeClock, fakeSession } from './helpers.mjs';

/** A page with one chrome script, and what the script may leave on it: elements, styles, timers and observers. */
function chrome(t, { html, JE = {}, config = {}, api = {}, url } = {}) {
  const clock = fakeClock(), live = liveFixture(), observers = new Map(), navigation = new Set();
  const signedIn = { user: 'user-a' };
  const session = fakeSession(() => signedIn.user);
  const lifecycles = new Map();
  const lifecycle = name => {
    const tracked = [];
    if (!lifecycles.has(name)) lifecycles.set(name, { track(resource) { tracked.push(resource); return resource; }, teardown() { for (const each of tracked.splice(0)) typeof each === 'function' ? each() : each.unsubscribe(); } });
    return lifecycles.get(name);
  };
  const h = createHarness({ html, ...(url && { url }), globals: clock.globals,
    apiClient: { getCurrentUserId: () => signedIn.user, accessToken: () => 'token', serverId: () => 'server-a', getUrl: path => `http://jellyfin.test${path}`, ...api },
    JE: { live: live.live, session, pluginConfig: { ...config }, currentSettings: {}, t: key => key, cdn: { url: (source, path) => `/JellyfinEnhanced/cdn/${source}/${path}` },
      core: { lifecycle: { register: lifecycle }, navigation: { onNavigate(callback) { navigation.add(callback); return () => navigation.delete(callback); } } },
      helpers: { onBodyMutation(id, callback) { observers.set(id, callback); return { unsubscribe: () => observers.delete(id) }; } }, ...JE } });
  t.after(() => h.close());
  return Object.assign(h, { clock, live, observers, navigation, session,
    signIn(user) { signedIn.user = user; session.change(); },
    /** An administrator saved these settings. */
    async admin(changes) { Object.assign(h.JE.pluginConfig, changes); live.change({ config: Object.keys(changes) }); await clock.advance(500); },
    $: selector => h.document.querySelector(selector), $$: selector => [...h.document.querySelectorAll(selector)] });
}

const PREFERENCES = '<section class="verticalSection"><span class="headerUsername">User</span><a class="lnkUserProfile"></a></section>';
/** jellyfin-web's bundle with its user settings in it: it answers each name once, and Jellyfin draws the CSS again as they change. */
function jellyfinBundle(h) {
  const drawn = [], asked = new Set();
  class UserSettings { customCss() { return h.window.localStorage.getItem('user-a-customCss'); } disableCustomCss() { return false; } }
  const settings = new UserSettings();
  const factory = source => Object.assign(() => {}, { toString: () => source });
  const modules = { 1: { a: 1 }, 2: { Z: UserSettings, fe: settings } };
  const require = Object.assign(id => modules[id], { m: { 1: factory('{customCss:"other"}'), 2: factory('this.set("disableCustomCss",e)') } });
  h.window.webpackChunk = { push([names, , callback]) { if (asked.has(names[0])) return; asked.add(names[0]); callback(require); } };
  const style = h.document.head.appendChild(h.document.createElement('style'));
  h.window.Events = { trigger(target, name, given) {
    assert.equal(target, settings);
    assert.equal(name, 'change');
    assert.deepEqual([...given], ['customCss']);
    drawn.push(style.textContent = settings.customCss() ?? '');
  } };
  return { drawn, style };
}

test('theme selector: switched on and off on the open preferences page, it comes and leaves nothing', async t => {
  const h = chrome(t, { html: PREFERENCES, config: { ThemeSelectorEnabled: false } });
  h.load(chromeJs('extras/theme-selector.js'));
  h.JE.initializeThemeSelector();
  await h.clock.advance(500);
  assert.equal(h.$('#jellyfin-theme-selector'), null);
  for (const next of ['user-b', 'user-a']) {
    await h.admin({ ThemeSelectorEnabled: true });
    assert.equal(h.$$('#jellyfin-theme-selector').length, 1, 'nothing has to change on the page first');
    assert.ok(h.observers.has('theme-selector'));
    await h.admin({ ThemeSelectorEnabled: false });
    assert.equal(h.$('#jellyfin-theme-selector'), null);
    assert.equal(h.$('#jellyfin-theme-selector-css'), null);
    assert.equal(h.observers.size, 0);
    h.signIn(next);
    await h.clock.advance(500);
    assert.equal(h.$('#jellyfin-theme-selector'), null, 'nor does another user bring it back');
    assert.equal(h.clock.pending, 0);
  }
});

/** The preferences page of a Jellyfin that can draw its CSS again; its browser says when it has a sheet. */
async function themes(t, css) {
  const h = chrome(t, { html: PREFERENCES, config: { ThemeSelectorEnabled: true } });
  const { drawn, style } = jellyfinBundle(h), alerts = [], said = [], key = 'user-a-customCss';
  h.JE.toast = (message, _ms, { failed, unseen }) => { if (unseen) said.push([message, failed]); };
  h.window.Dashboard = { alert: message => alerts.push(message) };
  if (css) { h.window.localStorage.setItem(key, css); style.textContent = css; }
  h.load(chromeJs('extras/theme-selector.js'));
  h.JE.initializeThemeSelector();
  await h.clock.advance(500);
  const select = () => h.$('#theme-selector-select');
  return { h, drawn, alerts, said, select, style, stored: () => h.window.localStorage.getItem(key),
    links: () => h.$$('link[rel=stylesheet]'), link: name => h.$(`link[href$="/${name}.css"]`),
    /** What stands over Jellyfin's own style. */
    covers: () => h.$$('style').filter(each => each !== style && each.textContent.includes('@import')),
    async settle(element, name = 'load') { element.dispatchEvent(new h.window.Event(name)); await h.clock.advance(0); },
    async choose(name) { select().value = name; select().dispatchEvent(new h.window.Event('change')); await h.clock.advance(0); } };
}
const FOREST = '@import url("/JellyfinEnhanced/cdn/jellyfish/colors/forest.css");\n.mine{color:red}';

test('theme selector: the page is never without a look while the theme changes, and is not loaded again', async t => {
  const { h, drawn, alerts, said, select, style, settle, stored, links, link, covers, choose } = await themes(t, '.mine{color:red}');
  assert.equal(links().length, 0, 'nothing is read before somebody opens the list');
  select().dispatchEvent(new h.window.Event('pointerdown'));
  assert.equal(links().length, 16);
  assert.ok(links().every(each => each.media === 'not all'), 'read, not used');
  await settle(link('forest'));
  await choose('Forest');
  assert.equal(stored(), FOREST);
  assert.equal(drawn.length, 0, 'Jellyfin would take the old look away first');
  assert.equal(h.document.body.className, '');
  assert.equal(select().disabled, false);
  assert.equal(covers()[0].textContent, FOREST);
  await settle(covers()[0]);
  assert.deepEqual(drawn, [FOREST]);
  assert.deepEqual(alerts, ['theme_selector_applied']);
  assert.deepEqual(said, [['theme_selector_applied', undefined]], 'Jellyfin\'s own box has nothing for a screen reader');
  assert.equal(covers().length, 1, 'stands over it until Jellyfin\'s own is complete');
  await settle(style);
  assert.equal(covers().length, 0);
  await choose('Default');
  assert.equal(drawn[1], '.mine{color:red}', 'nothing to wait for');
  assert.equal(links().length, 16, 'each sheet is asked for once');
  assert.equal(h.clock.pending, 0);
  assert.equal(h.window.sessionStorage.length, 0, 'no notice is kept for a page load');
});

test('theme selector: of quick changes only the last is shown', async t => {
  const { h, drawn, alerts, style, settle, stored, link, covers, choose } = await themes(t);
  await choose('Ocean');
  await choose('Mint');
  await choose('Forest');
  assert.equal(covers().length, 1);
  assert.match(covers()[0].textContent, /forest/);
  for (const name of ['ocean', 'mint', 'forest']) await settle(link(name));
  await settle(covers()[0]);
  assert.equal(drawn.length, 1);
  assert.match(stored(), /forest/);
  assert.equal(alerts.length, 1);
  await settle(style);
  // Another one before Jellyfin is through with this one: the page keeps the one it has.
  await choose('Ocean');
  await settle(covers()[0]);
  await choose('Mint');
  assert.equal(covers().length, 2);
  await settle(covers()[1]);
  assert.equal(covers().length, 1);
  await settle(style);
  assert.equal(covers().length, 0);
  assert.match(drawn.at(-1), /mint/);
  assert.equal(h.clock.pending, 0);
});

test('theme selector: a daily theme that did not come is still due, and the day before stays the last one', async t => {
  const { h, drawn, alerts, links, settle, stored, covers } = await themes(t, '.mine{color:red}');
  const { localStorage } = h.window, day = () => localStorage.getItem('user-a-lastRandomThemeDate'), today = new h.window.Date().toISOString().split('T')[0];
  const daily = () => h.$('#random-theme-button').click();
  for (const before of [null, '2026-01-02']) {
    if (before) localStorage.setItem('user-a-lastRandomThemeDate', before);
    daily();
    assert.equal(day(), today, 'before anything is asked for');
    await settle(links()[0], 'error');
    assert.equal(day(), before);
    assert.equal(stored(), '.mine{color:red}');
    daily();
  }
  assert.equal(alerts.filter(text => text === 'theme_selector_failed').length, 2);
  daily();
  await settle(links()[0]);
  await settle(covers()[0]);
  assert.equal(drawn.length, 1, 'switched on again, it comes');
  assert.equal(day(), today);
});

test('theme selector: a sheet that does not come leaves the look and the setting as they were, and says so', async t => {
  const { h, drawn, alerts, said, select, settle, stored, link, covers, choose } = await themes(t, '.mine{color:red}');
  await choose('Ocean');
  await choose('Forest');
  await settle(link('forest'), 'error');
  assert.equal(stored(), '.mine{color:red}');
  assert.equal(select().value, 'Default');
  assert.deepEqual(alerts, ['theme_selector_failed']);
  assert.deepEqual(said, [['theme_selector_failed', true]]);
  assert.equal(drawn.length, 0);
  assert.equal(link('forest'), null, 'asked for again next time');
  assert.equal(covers().length, 0, 'nothing of it stays in the page');
  // Another sheet of the user's that is not there either keeps no theme away.
  await choose('Coral');
  await settle(covers()[0], 'error');
  assert.equal(drawn.length, 0, 'not known yet which one it was');
  await settle(link('coral'));
  assert.equal(drawn.length, 1);
  await choose('Default');
  // No answer at all.
  await choose('Mint');
  assert.equal(select().value, 'Mint');
  await h.clock.advance(10_000);
  assert.equal(stored(), '.mine{color:red}');
  assert.equal(select().value, 'Default');
  assert.deepEqual(alerts.slice(1), ['theme_selector_applied', 'theme_selector_applied', 'theme_selector_failed']);
  await settle(link('mint'));
  assert.equal(drawn.length, 2, 'too late');
  assert.equal(h.clock.pending, 0);
});

test('theme selector: a change on its way ends with the user, and with the switch', async t => {
  const { h, drawn, alerts, settle, links, link, covers, choose } = await themes(t);
  await choose('Forest');
  const forest = link('forest');
  h.signIn('user-b');
  assert.equal(links().length, 0);
  await settle(forest);
  await h.clock.advance(20_000);
  assert.equal(covers().length + drawn.length + alerts.length, 0);
  h.signIn('user-a');
  await h.clock.advance(500);
  await choose('Mint');
  await h.admin({ ThemeSelectorEnabled: false });
  assert.equal(links().length + covers().length, 0);
  assert.match(drawn.at(-1), /mint/, 'what was chosen is Jellyfin\'s own setting by now');
});

test('theme selector: other words are said at once', async t => {
  const h = chrome(t, { html: PREFERENCES, config: { ThemeSelectorEnabled: true } });
  let language = 'en';
  h.JE.t = key => `${language}:${key}`;
  h.load(chromeJs('extras/theme-selector.js'));
  h.JE.initializeThemeSelector();
  await h.clock.advance(500);
  assert.equal(h.$('#theme-selector-label').textContent, 'en:theme_selector_theme');
  language = 'de';
  h.live.change({ words: true });
  await h.clock.advance(500);
  assert.deepEqual(h.$$('#theme-selector-label').map(label => label.textContent), ['de:theme_selector_theme']);
});

const ACTIVITY = `<a href="#/dashboard/activity"><div class="MuiTypography-body1">User has successfully authenticated</div><div class="MuiAvatar-root"><svg id="bell"></svg></div></a>
  <a href="#/dashboard/activity"><div class="MuiTypography-body1">Something else happened</div><div class="MuiAvatar-root"><svg></svg></div></a>`;
test('activity icons: switched off, the avatars are Jellyfin\'s again, with the very icon they had', async t => {
  const h = chrome(t, { html: ACTIVITY, config: { ColoredActivityIconsEnabled: false }, url: 'http://jellyfin.test/web/index.html#/dashboard/activity' });
  h.document.body.classList.add('dashboardDocument');
  h.load(chromeJs('extras/colored-activity-icons.js'));
  h.JE.initializeActivityIcons();
  await h.clock.advance(500);
  const before = h.document.body.innerHTML, bell = h.$('#bell');
  for (let round = 0; round < 2; round++) {
    await h.admin({ ColoredActivityIconsEnabled: true });
    assert.deepEqual(h.$$('.je-activity-icon').map(icon => icon.textContent), ['key']);
    assert.equal(h.window.getComputedStyle(bell).display, 'none');
    assert.deepEqual([h.observers.size, h.navigation.size], [1, 1]);
    await h.admin({ ColoredActivityIconsEnabled: false });
    assert.equal(h.$('#bell'), bell);
    assert.equal(h.document.body.innerHTML.replaceAll(' style=""', ''), before);
    assert.equal(h.$('#activity-icons-hide-svg'), null);
    assert.deepEqual([h.observers.size, h.navigation.size, h.clock.pending], [0, 0, 0]);
  }
});

const PLUGINS = `<ul aria-labelledby="plugins-subheader"><a href="#/configurationpage?name=Jellyfin%20Enhanced"><div class="MuiListItemIcon-root"><svg></svg></div></a>
  <a href="#/configurationpage?name=Intro%20Skipper"><div class="MuiListItemIcon-root"><span class="material-icons">folder</span></div></a></ul>`;
const customLinks = h => h.$$('[data-jellyfin-enhanced-plugin-id] .MuiListItemText-primary').map(link => link.textContent);
/** The dashboard with the plugin list; `server.links` is what the administrator has saved. */
function dashboard(t, enabled) {
  const server = { links: 'Alpha|star', asked: 0, hold: null };
  const h = chrome(t, { html: PLUGINS, config: { PluginIconsEnabled: enabled }, api: { getPluginConfiguration: async () => { server.asked++; const { links } = server; await server.hold; return { CustomPluginLinks: links }; } } });
  h.document.body.classList.add('dashboardDocument');
  h.load(chromeJs('extras/plugin-icons.js'));
  h.JE.initializePluginIcons();
  return Object.assign(h, { server });
}
test('plugin icons: switched off, Jellyfin\'s icons are back and the links are gone; nothing on its way brings them again', async t => {
  const h = dashboard(t, false);
  await h.clock.advance(500);
  const before = h.document.body.innerHTML;
  assert.equal(h.server.asked, 0);
  for (let round = 0; round < 2; round++) {
    await h.admin({ PluginIconsEnabled: true });
    assert.deepEqual(customLinks(h), ['Alpha']);
    assert.equal(h.$$('.plugin-custom-icon-img, .plugin-material-icon').length, 3);
    assert.deepEqual([h.observers.size, h.navigation.size], [1, 1]);
    await h.admin({ PluginIconsEnabled: false });
    assert.equal(h.document.body.innerHTML, before);
    assert.equal(h.$('#plugin-icons-material'), null);
    assert.deepEqual([h.observers.size, h.navigation.size, h.clock.pending], [0, 0, 0]);
  }
  // Switched off while the links are being read.
  let answer;
  h.server.links = 'Beta|bolt';
  await h.admin({ PluginIconsEnabled: true });
  h.server.hold = new Promise(resolve => { answer = resolve; });
  h.live.change({ answers: true });
  await h.clock.advance(100);
  await h.admin({ PluginIconsEnabled: false });
  answer();
  await h.clock.advance(1000);
  assert.equal(h.document.body.innerHTML, before);
  assert.deepEqual([h.observers.size, h.clock.pending], [0, 0]);
});
test('plugin icons: the administrator\'s own links are read again when they change, those that stay are the same elements', async t => {
  const h = dashboard(t, true);
  await h.clock.advance(500);
  const alpha = h.$('[data-jellyfin-enhanced-plugin-id]');
  h.server.links = 'Alpha|star\nBeta|bolt';
  h.live.change({ answers: true });
  await h.clock.advance(500);
  assert.deepEqual(customLinks(h), ['Alpha', 'Beta']);
  assert.equal(h.$('[data-jellyfin-enhanced-plugin-id]'), alpha);
  assert.equal(h.server.asked, 2);
  h.server.links = '';
  h.live.change({ answers: true });
  await h.clock.advance(500);
  assert.deepEqual(customLinks(h), []);
});
test('plugin icons: links saved while the ones before them are still being read are shown too', async t => {
  const h = dashboard(t, true);
  await h.clock.advance(500);
  let arrive;
  Object.assign(h.server, { links: 'Alpha|star\nBeta|bolt', hold: new Promise(resolve => { arrive = resolve; }) });
  h.live.change({ answers: true });
  await h.clock.advance(500);
  Object.assign(h.server, { links: 'Beta|bolt\nGamma|home', hold: null });
  h.live.change({ answers: true });
  await h.clock.advance(500);
  arrive();
  await h.clock.advance(500);
  assert.deepEqual([customLinks(h), h.server.asked], [['Beta', 'Gamma'], 3]);
});

/** A page with the header tray and the streams counter; `rights` is what this user may see, `server.asked` the reads of the running streams. */
function streams(t, { enabled = true, admin = false, allowed = false } = {}) {
  const rights = { admin }, server = { asked: 0 };
  const h = chrome(t, { html: '<div class="headerRight" id="tray"></div>', config: { ActiveStreamsEnabled: enabled, ActiveStreamsAllUsers: false },
    JE: { activeStreamsAllowed: allowed, helpers: { isAdmin: () => rights.admin, getHeaderButtonTray: () => h.$('#tray'), getHeaderBottom: () => 60, onBodyMutation: () => ({ unsubscribe() {} }) } } });
  h.JE.core.api = { plugin: async () => { server.asked++; return []; } };
  h.load(chromeJs('extras/active-streams.js'));
  h.JE.activeStreams.initialize();
  return Object.assign(h, { rights, server, button: () => h.$('#je-active-streams'), panel: () => h.$('#je-active-streams-panel') });
}
test('active streams: switched on and off, and allowed for everybody or for this user, the counter comes and goes', async t => {
  const h = streams(t, { enabled: false });
  await h.clock.advance(500);
  const before = h.document.documentElement.outerHTML;
  const shown = async (expected, change) => {
    await change();
    await h.clock.advance(500);
    assert.equal(!!h.button(), expected);
    if (!expected) assert.deepEqual([h.document.documentElement.outerHTML, h.navigation.size, h.clock.pending], [before, 0, 0]);
  };
  const allow = allowed => { h.JE.activeStreamsAllowed = allowed; h.live.change({ answers: true }); };
  await shown(false, () => h.admin({ ActiveStreamsEnabled: true }));
  for (let round = 0; round < 2; round++) {
    await shown(true, () => h.admin({ ActiveStreamsAllUsers: true }));
    await shown(false, () => h.admin({ ActiveStreamsAllUsers: false }));
    await shown(true, () => allow(true));
    await shown(false, () => h.admin({ ActiveStreamsEnabled: false }));
    await shown(true, () => h.admin({ ActiveStreamsEnabled: true }));
    await shown(false, () => allow(false));
  }
});
test('active streams: a change that is not about it leaves the button and the open panel alone', async t => {
  const h = streams(t, { admin: true });
  await h.clock.advance(500);
  h.button().click();
  await h.clock.advance(500);
  const button = h.button(), panel = h.panel(), asked = h.server.asked;
  await h.admin({ ActiveStreamsAllUsers: true });
  h.live.change({ answers: true });
  await h.clock.advance(500);
  assert.deepEqual([h.button() === button, h.panel() === panel, h.server.asked], [true, true, asked]);
  assert.ok(panel.classList.contains('je-as-panel-open'));
});
test('active streams: somebody who is no administrator any more loses the broadcast; the panel stays open for who may see it', async t => {
  const h = streams(t, { admin: true, allowed: true });
  await h.clock.advance(500);
  h.button().click();
  await h.clock.advance(500);
  h.$('.je-as-broadcast-textarea').value = 'half a sentence';
  h.rights.admin = false;
  h.live.change({ settings: ['isAdmin'] });
  await h.clock.advance(500);
  assert.equal(h.$('.je-as-broadcast-btn'), null, 'at once, also with a text in it');
  assert.equal(h.$$('#je-active-streams-panel.je-as-panel-open').length, 1);
  h.rights.admin = true;
  h.live.change({ settings: ['isAdmin'] });
  await h.clock.advance(500);
  assert.ok(h.$('.je-as-panel-open .je-as-broadcast-btn'));
});
test('active streams: another language is on the button and in the open panel at once, but not while a broadcast is written', async t => {
  const h = streams(t, { admin: true });
  let language = 'en';
  h.JE.t = key => `${language}:${key}`;
  h.live.change({ words: true });
  await h.clock.advance(500);
  h.button().click();
  await h.clock.advance(500);
  const words = () => [h.button().title, h.button().dataset.headerLabel, h.$('.je-as-panel-title').textContent, h.$('.je-as-broadcast-send').textContent].map(text => text.slice(0, 2));
  assert.deepEqual(words(), ['en', 'en', 'en', 'en']);
  const text = h.$('.je-as-broadcast-textarea');
  text.value = 'The server restarts at eight';
  language = 'de';
  h.live.change({ words: true });
  await h.clock.advance(500);
  assert.equal(h.$('.je-as-broadcast-textarea'), text);
  assert.equal(text.value, 'The server restarts at eight');
  text.value = '';
  assert.equal(h.live.retry(), 0);
  await h.clock.advance(500);
  assert.deepEqual(words(), ['de', 'de', 'de', 'de']);
  assert.equal(h.$$('.je-as-panel-open').length, 1);
});
test('header buttons: another language is on the More button at once', async t => {
  const frames = [], live = liveFixture();
  const draw = () => frames.splice(0).forEach(frame => frame());
  const h = createHarness({ html: '<div class="headerTop"><div class="headerRight"></div></div>', JE: { live: live.live, session: { getUserId: () => 'user', onUserChange() {} } },
    globals: { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, requestAnimationFrame: frame => frames.push(frame) } });
  t.after(() => h.close());
  let language = 'en';
  h.JE.t = key => `${language}:${key}`;
  h.JE.helpers = { getHeaderRightContainer: () => h.document.querySelector('.headerRight'), onBodyMutation() {}, addCSS() {} };
  h.window.HTMLElement.prototype.getClientRects = function() { return [this.getBoundingClientRect()]; };
  h.load(chromeJs('enhanced/header-actions.js'));
  live.change({ words: true });
  draw();
  h.JE.headerActions.getTray();
  draw();
  const more = h.document.getElementById('je-header-launcher');
  assert.equal(more.title, 'en:header_more_actions');
  language = 'de';
  live.change({ words: true });
  draw();
  assert.deepEqual([more.title, more.getAttribute('aria-label')], ['de:header_more_actions', 'de:header_more_actions']);
});

// The player has no header: the tray waits off the page, and comes back with the buttons that were in it.
test('header buttons: renamed or switched off while the player is open, they are so when the header is back', async t => {
  const h = streams(t, { admin: true }), right = h.document.createElement('div');
  await h.clock.advance(500);
  let language = 'en';
  h.JE.t = key => `${language}:${key}`;
  h.window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  h.window.requestAnimationFrame = () => 0;
  h.window.HTMLElement.prototype.getClientRects = function() { return [this.getBoundingClientRect()]; };
  Object.assign(h.JE.helpers, { addCSS() {}, getHeaderRightContainer: () => (right.isConnected ? right : null), getHeaderButtonTray: () => h.JE.headerActions.getTray() });
  h.document.body.append(right);
  h.load(chromeJs('enhanced/header-actions.js'));
  h.JE.currentSettings.randomButtonEnabled = true;
  const core = h.JE.core;
  h.JE.core = everyPageCore();
  h.load('enhanced/features-random-button.js');
  h.JE.core = core;
  h.live.change({ words: true });
  await h.clock.advance(500);
  const titles = () => ['randomItemButton', 'je-active-streams'].map(id => h.$$(`#${id}`).map(button => button.title.slice(0, 2)).join());
  assert.deepEqual(titles(), ['en', 'en']);
  const inThePlayer = async change => {
    right.remove();
    change();
    await h.clock.advance(500);
    h.document.body.append(right);
    h.JE.headerActions.getTray();
    h.JE.addRandomButton(); // (JE's page observer does this whenever the page changes.)
    await h.clock.advance(500);
  };
  await inThePlayer(() => { language = 'de'; h.live.change({ words: true }); });
  assert.deepEqual(titles(), ['de', 'de']);
  await inThePlayer(() => {
    h.JE.currentSettings.randomButtonEnabled = false;
    h.JE.pluginConfig.ActiveStreamsEnabled = false;
    h.live.change({ settings: ['randomButtonEnabled'], config: ['ActiveStreamsEnabled'] });
  });
  assert.deepEqual(titles(), ['', '']);
});
test('shortcuts: switched off and on for everybody, and other keys from the administrator, count at the next press', async t => {
  const h = chrome(t, { html: '<video></video>', config: { DisableAllShortcuts: true }, JE: { state: { activeShortcuts: { GoToHome: 'H' } }, toast() {}, isVideoPage: () => false, showEnhancedPanel() {},
    injectGlobalStyles() {}, helpers: { createObserver() {}, throttle: callback => callback, onBodyMutation() {} } } });
  loadKeyCombo(h);
  h.load(chromeJs('enhanced/events.js'));
  h.JE.initializeEnhancedScript();
  const goesHome = key => {
    h.window.location.hash = '#/start';
    h.document.body.dispatchEvent(new h.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    return h.window.location.hash === '#/home.html';
  };
  assert.equal(goesHome('h'), false);
  for (let round = 0; round < 2; round++) {
    await h.admin({ DisableAllShortcuts: false });
    assert.equal(goesHome('h'), true);
    await h.admin({ DisableAllShortcuts: true });
    assert.equal(goesHome('h'), false);
  }
  await h.admin({ DisableAllShortcuts: false });
  h.JE.state.activeShortcuts = { GoToHome: 'J' };
  assert.deepEqual([goesHome('h'), goesHome('j')], [false, true]);
});
test('local storage: the administrator\'s reset is done on a page that is open, once', async t => {
  const h = chrome(t, { html: '', config: { ClearLocalStorageTimestamp: 0 }, JE: { state: {}, helpers: { createObserver() {}, throttle: callback => callback, onBodyMutation() {} } } });
  h.load(chromeJs('enhanced/events.js'));
  h.window.localStorage.setItem('jellyfinEnhancedSettings', 'old');
  h.JE.initializeEnhancedScript();
  assert.equal(h.window.localStorage.getItem('jellyfinEnhancedSettings'), 'old');
  await h.admin({ ClearLocalStorageTimestamp: 1700000000000 });
  assert.equal(h.window.localStorage.getItem('jellyfinEnhancedSettings'), null);
  h.window.localStorage.setItem('jellyfinEnhancedSettings', 'new');
  await h.admin({ ClearLocalStorageTimestamp: 1700000000000 });
  assert.equal(h.window.localStorage.getItem('jellyfinEnhancedSettings'), 'new');
});

test('splash screen: switched on in an open page it only keeps other splashes away, as after a splash; switched off they may come again', async t => {
  const h = chrome(t, { html: '<div id="indexPage" data-role="page" class="page mainAnimatedPage"></div>', config: { EnableCustomSplashScreen: false } });
  h.load(chromeJs('others/splashscreen.js'));
  h.JE.initializeSplashScreen();
  await h.clock.advance(500);
  const before = h.document.documentElement.outerHTML;
  const other = async () => {
    const loader = h.document.body.appendChild(h.document.createElement('div'));
    loader.id = 'page-loader';
    await h.clock.advance(500);
    const stayed = loader.isConnected;
    loader.remove();
    return stayed;
  };
  assert.equal(await other(), true);
  for (let round = 0; round < 2; round++) {
    await h.admin({ EnableCustomSplashScreen: true });
    assert.equal(h.$('.je-loading'), null, 'no splash over a page that is open');
    assert.equal(await other(), false);
    await h.admin({ EnableCustomSplashScreen: false });
    assert.equal(h.document.documentElement.outerHTML, before);
    assert.equal(await other(), true);
    assert.equal(h.clock.pending, 0);
  }
});
test('login image: stopped, the form and the cards are Jellyfin\'s again, also in the next form; started, they are JE\'s', async t => {
  const card = '<div class="cardContent" data-username="alice" data-userid="u1"><div class="cardImageContainer" style="background-image: url(&quot;/Users/u1/Images/Primary?tag=t&amp;quality=40&quot;)"></div></div>';
  const form = `<div id="divUsers">${card}</div><form class="manualLoginForm"><label for="txtManualName">User</label><div class="inputContainer"><input id="txtManualName" value="alice"></div></form>`;
  const h = chrome(t, { html: form });
  const before = h.document.body.innerHTML.replaceAll(' style=""', ''), now = () => h.document.body.innerHTML.replaceAll(' style=""', '');
  h.load(chromeJs('extras/login-image.js'));
  for (let round = 0; round < 2; round++) {
    await h.clock.advance(500);
    assert.ok(h.$('#userProfileImageContainer img'));
    assert.match(h.$('.cardImageContainer').style.backgroundImage, /quality=90/);
    h.JE.stopLoginImage();
    await h.clock.advance(500);
    assert.equal(now(), before);
    assert.equal(h.clock.pending, 0);
    // Jellyfin draws the form anew, and the user types.
    h.document.body.innerHTML = form;
    h.window.dispatchEvent(new h.window.HashChangeEvent('hashchange'));
    h.$('#txtManualName').dispatchEvent(new h.window.Event('input'));
    await h.clock.advance(500);
    assert.equal(now(), before);
    h.JE.initializeLoginImage();
  }
});
