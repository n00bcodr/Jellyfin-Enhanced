import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../helpers/harness.mjs';
import { liveFixture } from '../helpers/live.mjs';
import { contractValue, schema } from '../contracts/fixtures.mjs';
import { toCamelCase, toPascalCase } from '../../../client/src/bootstrap/loader/keys.ts';

/** A server with one settings document, which `elsewhere()` (another device) saves too. */
function setup(t, { stored = {}, JE = {} } = {}) {
  const requests = [], notices = [], lasting = [];
  let revision = 'r1', user = 'user-a', base = 'http://a', busy = () => false;
  const document = { IsAdmin: false, ...stored };
  const wire = () => contractValue('RevisionedSettingsResponse', { Revision: revision, Settings: Object.fromEntries(Object.entries(document).filter(([name]) => name in schema.$defs.BootstrapSettings.properties)) });
  const posts = () => requests.filter(request => request.type === 'POST').map(request => JSON.parse(request.data));
  /** Like the real one it hands back the message that is on the page now. */
  function toast(text, ms) { notices.push(text); lasting.push(ms); return h.window.document.body.appendChild(h.window.document.createElement('div')); }
  const h = createHarness({ JE: { userConfig: { settings: { isAdmin: false }, settingsRevision: revision, bookmark: { bookmarks: {} } }, toast, toCamelCase, toPascalCase, ...JE },
    apiClient: { getCurrentUserId: () => user, getUrl: path => base + path, ajax: async request => {
      requests.push(request);
      const url = request.url.split('?')[0];
      assert.ok(url.endsWith('/settings-document'));
      if (request.type === 'GET') return wire();
      const body = JSON.parse(request.data);
      if (busy()) elsewhere({});
      if (body.Revision !== revision) throw { status: 409 };
      revision += '+';
      Object.assign(document, body.Settings);
      return { Revision: revision };
    } } });
  function elsewhere(changes) { Object.assign(document, changes); revision += 'x'; }
  t.after(() => h.close());
  h.JE.userConfig.settings = h.JE.toCamelCase(wire().Settings);
  h.load('contracts/bootstrap.js'); h.load('enhanced/config.js'); h.JE.currentSettings = h.JE.loadSettings();
  return { ...h, requests, posts, notices, lasting, document, elsewhere, revision: () => revision, whileSaving(value) { busy = value; }, switchServer() { base = 'http://b'; }, switchUser(to = 'user-b') { user = to; } };
}

test('compiled settings use the loaded revision and chain successful revisions', async t => {
  const h = setup(t);
  const settings = h.JE.currentSettings;
  settings.autoPauseEnabled = false;
  await h.JE.saveUserSettings('settings.json', settings, { throwOnError: true });
  settings.autoPauseEnabled = true;
  await h.JE.saveUserSettings('settings.json', settings, { throwOnError: true });
  assert.deepEqual(h.posts().map(post => post.Revision), ['r1', 'r1+']);
  assert.equal(h.requests.length, 2);
  assert.equal(h.JE.userConfig.settingsRevision, 'r1++');
});

test('a save another device was faster than goes on top of what that device saved, and both changes stay', async t => {
  const live = liveFixture(), told = [];
  const h = setup(t, { JE: { live: live.live } });
  live.live.feature({ name: 'player', settings: ['autoResumeEnabled', 'autoPauseEnabled'], apply(change) { told.push([...change.settings]); } });
  const settings = h.JE.currentSettings;
  assert.equal(settings.autoResumeEnabled, false);
  h.elsewhere({ AutoResumeEnabled: true });
  let rolledBack = false;
  settings.autoPauseEnabled = false;
  await h.JE.saveUserSettings('settings.json', settings, { throwOnError: true, onError() { rolledBack = true; } });
  assert.equal(rolledBack, false);
  assert.deepEqual(h.notices, [], 'nobody has to know');
  assert.equal(h.document.AutoPauseEnabled, false, 'changed here');
  assert.equal(h.document.AutoResumeEnabled, true, 'changed there');
  assert.equal(h.JE.currentSettings, settings, 'features hold this object');
  assert.equal(settings.autoResumeEnabled, true);
  assert.deepEqual(told, [['autoResumeEnabled']], 'only what is different here');

  // The two devices take turns: neither is refused for ever.
  for (const value of [true, false, true]) {
    h.elsewhere({ AutoResumeEnabled: !value });
    settings.autoPauseEnabled = value;
    await h.JE.saveUserSettings('settings.json', settings, { throwOnError: true });
    assert.equal(h.document.AutoPauseEnabled, value);
    assert.equal(settings.autoResumeEnabled, !value);
  }
  assert.equal(h.JE.userConfig.settingsRevision, h.revision());
});

test('the same setting changed on two devices has the value of the later save', async t => {
  const h = setup(t);
  h.elsewhere({ PauseScreenDelaySeconds: 20 });
  h.JE.currentSettings.pauseScreenDelaySeconds = 9;
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings, { throwOnError: true });
  assert.equal(h.document.PauseScreenDelaySeconds, 9);
});

test('a setting that follows the administrator still does after a refused save', async t => {
  const h = setup(t);
  h.elsewhere({ ShowRuntimeTag: true });
  h.JE.currentSettings.autoPauseEnabled = false;
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings, { throwOnError: true });
  assert.equal(h.document.ShowRuntimeTag, true, 'the choice made there');
  assert.equal(h.document.ShowFrameRateTag, null, 'not pinned to the default of today');
  assert.equal(h.document.UseNativePosterTags, null);
});

test('a save that never gets its turn gives up after a few tries and says so without asking for a reload', async t => {
  const h = setup(t, { JE: { t: key => key === 'toast_settings_save_failed' ? 'Not saved' : key } });
  h.whileSaving(() => true);
  let rolledBack = 0;
  h.JE.currentSettings.autoPauseEnabled = false;
  await assert.rejects(h.JE.saveUserSettings('settings.json', h.JE.currentSettings, { throwOnError: true, onError() { rolledBack++; } }));
  assert.equal(h.posts().length, 6);
  assert.equal(rolledBack, 1);
  assert.deepEqual(h.notices, ['Not saved']);
});

test('settings and shortcuts that are too large to be saved say why, once', async t => {
  const h = setup(t, { JE: { t: key => key === 'save_too_large' ? 'Too large' : key } });
  h.window.ApiClient.ajax = async () => { throw { status: 413 }; };
  h.expectConsoleError(/Failed to save settings.json/);
  h.expectConsoleError(/Failed to save shortcuts.json/);
  h.JE.currentSettings.autoPauseEnabled = false;
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  assert.deepEqual(h.notices, ['Too large']);
  await h.JE.saveUserSettings('shortcuts.json', { Shortcuts: [] });
  assert.deepEqual(h.notices, ['Too large', 'Too large']);
  // Whoever asks for the error says it, as the page of a feature does beside its own button.
  await assert.rejects(h.JE.saveUserSettings('elsewhere.json', {}, { throwOnError: true }));
  assert.equal(h.notices.length, 2);
});

test('what another device saved is not taken over for a user who has left', async t => {
  const h = setup(t);
  h.elsewhere({ AutoResumeEnabled: true });
  const ajax = h.window.ApiClient.ajax;
  h.window.ApiClient.ajax = async request => { const answer = await ajax(request); if (request.type === 'GET') h.switchUser(); return answer; };
  h.JE.currentSettings.autoPauseEnabled = false;
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  assert.equal(h.JE.currentSettings.autoResumeEnabled, false);
  assert.equal(h.posts().length, 1);
  assert.deepEqual(h.notices, []);
});

for (const change of ['switchServer', 'switchUser']) test(`loaded settings cannot save after ${change} without caller guard`, async t => {
  const h = setup(t); h[change]();
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings, { throwOnError: true });
  assert.equal(h.requests.length, 0);
});

test('missing revision is a hard failure and never fetched opportunistically', async t => {
  const h = setup(t); h.JE.userConfig.settingsRevision = null;
  await assert.rejects(h.JE.saveUserSettings('settings.json', h.JE.currentSettings, { throwOnError: true }), /revision/);
  assert.equal(h.requests.length, 0);
});

test('invalid successful response does not invent a revision or retry the write', async t => {
  const h = setup(t);
  let writes = 0;
  h.window.ApiClient.ajax = async () => { writes++; return {}; };
  await assert.rejects(h.JE.saveUserSettings('settings.json', h.JE.currentSettings, { throwOnError: true }), /Invalid settings save response/);
  assert.equal(writes, 1);
  assert.equal(h.JE.userConfig.settingsRevision, 'r1');
});


test('other documents retain their existing wire body and loaded account binding', async t => {
  const h = setup(t);
  const requests = [];
  h.window.ApiClient.ajax = async request => { requests.push(request); };
  const bookmarks = h.JE.userConfig.bookmark;
  await h.JE.saveUserSettings('bookmark.json', bookmarks, { throwOnError: true });
  assert.equal(requests.length, 1);
  assert.ok(requests[0].url.endsWith('/bookmark.json'));
  assert.deepEqual(JSON.parse(requests[0].data), { Bookmarks: {} });
  assert.equal(requests[0].dataType, undefined);
  h.switchServer();
  bookmarks.bookmarks.new = { label: 'stale account' };
  await h.JE.saveUserSettings('bookmark.json', bookmarks, { throwOnError: true });
  assert.equal(requests.length, 1);
});

for (const throwOnError of [false, true]) test(`stale failed writes retain throwOnError=${throwOnError} without stale callbacks`, async t => {
  const h = setup(t);
  const gate = deferred();
  let rollbacks = 0;
  h.window.ApiClient.ajax = () => gate.promise;
  const pending = h.JE.saveUserSettings('settings.json', h.JE.currentSettings, { throwOnError, onError() { rollbacks++; } });
  await new Promise(resolve => setImmediate(resolve));
  h.switchUser();
  gate.reject(new Error('offline'));
  if (throwOnError) await assert.rejects(pending, /offline/);
  else await pending;
  assert.equal(rollbacks, 0);
  assert.equal(h.notices.length, 0);
  assert.equal(h.JE.userConfig.settingsRevision, 'r1');
});

/**
 * Jellyfin's own sign-out: its buttons call Dashboard.logout, and connectionManager.js then tells the server in two ways at once, through the
 * client and beside it. From the first on the server takes nothing from this person any more; when both are through the tab forgets who it was.
 * Its sign-in page takes the loading sign away, as every page of Jellyfin that has read what it shows.
 */
function signOut(h, { answersAfter = 0, save = answersAfter } = {}) {
  const client = h.window.ApiClient, ajax = client.ajax, log = [], over = deferred();
  let signedIn = true, busy = false;
  const later = ms => new Promise(resolve => { h.window.setTimeout(resolve, ms); });
  client.ajax = async request => {
    if (!signedIn) { log.push('refused'); throw { status: 401 }; }
    log.push('save');
    await later(save);
    return ajax(request);
  };
  const tellServer = async () => { signedIn = false; await later(answersAfter); };
  h.window.Dashboard = {
    showLoadingMsg() { busy = true; }, hideLoadingMsg() { busy = false; },
    async logout() {
      log.push('sign-out');
      await Promise.allSettled([tellServer(), tellServer()]);
      log.push(`signed out, ${h.notices.length} told`);
      h.switchUser();
      h.window.document.dispatchEvent(new h.window.CustomEvent('je:user-changed'));
      over.resolve(busy);
      busy = false;
    } };
  // The one on Jellyfin's settings page, drawn before JE begins: it keeps the function there was then.
  h.window.document.body.insertAdjacentHTML('beforeend', '<div class="page" id="myPreferencesMenuPage"><a class="btnLogout"></a></div>');
  const button = h.window.document.querySelector('#myPreferencesMenuPage .btnLogout');
  button.addEventListener('click', h.window.Dashboard.logout);
  h.load('enhanced/config.js');
  h.JE.currentSettings = h.JE.loadSettings();
  return { log, over: over.promise, button, press: () => { h.window.Dashboard.logout(); }, waiting: () => busy };
}
const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });

for (const [where, press] of [['', out => out.press()], [' (on a page drawn before JE began)', out => out.button.click()]]) test(`two settings flipped on a slow server and a sign-out at once: both are saved, for the person who flipped them${where}`, async t => {
  const h = setup(t), out = signOut(h, { answersAfter: 2000 }), settings = h.JE.currentSettings;
  const stored = { ...h.document };
  settings.autoPauseEnabled = !stored.AutoPauseEnabled;
  h.JE.saveUserSettings('settings.json', settings);
  await wait(300); // The first is on its way, the second has to wait for its answer.
  settings.autoResumeEnabled = !stored.AutoResumeEnabled;
  h.JE.saveUserSettings('settings.json', settings);
  press(out);
  const told = out.waiting(), stillTold = await out.over;
  assert.deepEqual(out.log, ['save', 'save', 'sign-out', 'signed out, 0 told']);
  assert.deepEqual([told, stillTold, out.waiting()], [true, true, false], 'the page says that something is being done, until the sign-in page is there');
  assert.equal(h.document.AutoPauseEnabled, !stored.AutoPauseEnabled);
  assert.equal(h.document.AutoResumeEnabled, !stored.AutoResumeEnabled);
  assert.ok(h.requests.every(request => request.url.includes('/user-a/')), 'nothing for the next person');
});

test('a setting that is not saved in time, or not at all, is told before the sign-out changes the page, and never saved afterwards', async t => {
  const slow = setup(t), out = signOut(slow, { save: 60_000 }), began = Date.now();
  slow.JE.currentSettings.autoPauseEnabled = false;
  slow.JE.saveUserSettings('settings.json', slow.JE.currentSettings);
  await wait(300);
  slow.JE.currentSettings.autoResumeEnabled = true;
  slow.JE.saveUserSettings('settings.json', slow.JE.currentSettings);
  out.press();
  await out.over;
  assert.deepEqual(out.log, ['save', 'sign-out', 'signed out, 1 told']);
  assert.match(slow.notices[0], /could not be saved/);
  assert.deepEqual(slow.lasting, [4000]);
  assert.ok(Date.now() - began < 5600, 'a server that does not answer keeps nobody signed in for longer than 5 seconds');
  // The next person, who changed nothing, does not wait for it.
  slow.window.Dashboard.logout();
  assert.equal(out.log.at(-1), 'sign-out');
  assert.equal(out.waiting(), false);
  await wait(120_000);
  assert.equal(out.log.filter(entry => entry === 'save').length, 1, 'the second is not sent for the next person');

  const refused = setup(t), no = signOut(refused), ajax = refused.window.ApiClient.ajax;
  refused.window.ApiClient.ajax = async request => { if (request.data) throw { status: 500 }; return ajax(request); };
  refused.expectConsoleError(/Failed to save settings.json/);
  refused.JE.currentSettings.autoPauseEnabled = false;
  refused.JE.saveUserSettings('settings.json', refused.JE.currentSettings);
  const pressed = Date.now();
  no.press();
  await no.over;
  assert.deepEqual(no.log, ['sign-out', 'signed out, 1 told']);
  assert.ok(Date.now() - pressed < 300, 'with nothing left to wait for it begins');
  assert.deepEqual(refused.lasting, [4000]);
});

test('pressed again while it waits, it is one sign-out: whoever signs in next is not signed out by the first press', async t => {
  const h = setup(t), out = signOut(h, { save: 2000 });
  h.JE.currentSettings.autoPauseEnabled = false;
  h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  out.press();
  await wait(1000);
  out.press();
  await wait(60_000);
  assert.deepEqual(out.log, ['save', 'sign-out', 'signed out, 0 told']);

  // The side menu of the classic layout has such a button too. It asks for the function at the press, and the menu closes by the same press.
  const menu = setup(t), side = signOut(menu, { save: 2000 });
  let closes = 0;
  menu.window.document.body.insertAdjacentHTML('beforeend', '<div class="mainDrawer"><a class="navMenuOption btnLogout"></a></div>');
  const drawer = menu.window.document.querySelector('.mainDrawer');
  drawer.addEventListener('click', () => { closes++; });
  drawer.firstElementChild.addEventListener('click', side.press);
  menu.JE.currentSettings.autoPauseEnabled = false;
  menu.JE.saveUserSettings('settings.json', menu.JE.currentSettings);
  drawer.firstElementChild.click();
  await side.over;
  assert.deepEqual([closes, ...side.log], [1, 'save', 'sign-out', 'signed out, 0 told']);

  // Somebody else is signed in before the wait is over, in whatever way: they leave when they want to.
  const other = setup(t), late = signOut(other, { save: 5000 });
  other.JE.currentSettings.autoPauseEnabled = false;
  other.JE.saveUserSettings('settings.json', other.JE.currentSettings);
  late.press();
  await wait(300);
  other.switchUser();
  other.window.document.dispatchEvent(new other.window.CustomEvent('je:user-changed'));
  await wait(60_000);
  assert.deepEqual(late.log, ['save']);
  late.press();
  assert.deepEqual(late.log, ['save', 'sign-out']);

  const third = setup(t), soon = signOut(third, { save: 60_000 });
  third.JE.currentSettings.autoPauseEnabled = false;
  third.JE.saveUserSettings('settings.json', third.JE.currentSettings);
  soon.press();
  await wait(300);
  third.switchUser();
  third.window.document.dispatchEvent(new third.window.CustomEvent('je:user-changed'));
  soon.press();
  await wait(60_000);
  assert.equal(soon.log.filter(entry => entry === 'sign-out').length, 1, 'at once, and only theirs');
  assert.deepEqual([...other.notices, ...third.notices], [], 'nothing of theirs was lost, so nobody tells them');
});

test('the window is closed, or the app put away on a phone, while the sign-out waits: the server is told at once, so nobody finds this person signed in', async t => {
  const h = setup(t), out = signOut(h, { save: 5000 }), { document, Event } = h.window, told = [];
  h.window.ApiClient.accessToken = () => 'token-a';
  h.JE.currentSettings = h.JE.loadSettings();
  h.window.fetch = async (url, options) => { told.push([url, options.method, options.keepalive, options.headers.Authorization]); };
  let sight = 'visible', mouse = false;
  h.window.matchMedia = query => ({ matches: mouse && query === '(pointer: fine)' });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => sight });
  const turn = to => { sight = to; document.dispatchEvent(new Event('visibilitychange')); };
  const hide = target => target.dispatchEvent(new Event('pagehide', { bubbles: true }));
  h.JE.currentSettings.autoPauseEnabled = false;
  h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  turn('hidden');
  hide(document);
  out.press();
  turn('visible');
  hide(out.button.parentElement); // Jellyfin's own, for a view it leaves.
  assert.deepEqual(told, [], 'only a sign-out that waits');
  mouse = true;
  document.documentElement.className = 'layout-desktop';
  turn('hidden');
  assert.deepEqual(told, [], 'a computer goes on saving behind another tab');
  const logout = ['http://a/Sessions/Logout', 'POST', true, 'MediaBrowser Token="token-a"'];
  hide(document);
  assert.deepEqual(told, [logout], 'the window is closed');
  mouse = false;
  turn('hidden');
  assert.deepEqual(told, [logout, logout], 'a phone says no more than this, whatever its layout');
  mouse = true;
  document.documentElement.className = 'layout-tv';
  turn('hidden');
  assert.equal(told.length, 3, 'nor a television, whatever its remote');
  await out.over;
  turn('hidden');
  hide(document);
  assert.equal(told.length, 3);
});

test('somebody else signs in and out while the first sign-out still waits: the end of the first wait does not end theirs', async t => {
  const h = setup(t), out = signOut(h, { save: 60_000 }), { document, Event } = h.window, told = [];
  h.window.fetch = async (url, options) => { told.push(options.headers.Authorization); };
  const flip = () => { h.JE.currentSettings.autoPauseEnabled = !h.JE.currentSettings.autoPauseEnabled; h.JE.saveUserSettings('settings.json', h.JE.currentSettings); };
  h.window.ApiClient.accessToken = () => 'token-a';
  h.JE.currentSettings = h.JE.loadSettings();
  flip();
  out.press();
  await wait(3100);
  h.switchUser();
  h.window.ApiClient.accessToken = () => 'token-b';
  document.dispatchEvent(new h.window.CustomEvent('je:user-changed'));
  h.JE.currentSettings = h.JE.loadSettings();
  flip();
  out.press();
  await wait(3000);
  assert.equal(out.waiting(), true);
  document.dispatchEvent(new Event('pagehide', { bubbles: true }));
  assert.deepEqual(told, ['MediaBrowser Token="token-b"']);
  await out.over;
  assert.deepEqual(out.log.filter(entry => entry === 'sign-out'), ['sign-out'], 'and only they are signed out');
  assert.equal(out.waiting(), false);
});

for (const [what, breaks] of [
  ['the message', h => { h.JE.toast = () => { throw new Error('no message'); }; }],
  ['its translation', h => { h.JE.t = () => { throw new Error('no translation'); }; }],
  ["Jellyfin's loading sign", h => { h.window.Dashboard.showLoadingMsg = () => { throw new Error('no sign'); }; }],
]) test(`the sign-out comes once, 5 seconds after the press at the latest, also when a save is never answered and ${what} fails`, async t => {
  const h = setup(t), out = signOut(h, { save: 1e9 }), began = Date.now();
  h.expectConsoleError(/Sign-out:/);
  breaks(h);
  h.JE.currentSettings.autoPauseEnabled = false;
  h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  out.press();
  await wait(1000);
  out.press();
  await out.over;
  assert.ok(Date.now() - began <= 5100, `${Date.now() - began} ms`);
  await wait(60_000);
  assert.deepEqual(out.log.filter(entry => entry === 'sign-out'), ['sign-out']);
  assert.equal(h.notices.length, /message|translation/.test(what) ? 0 : 1);
});

test('a computer that slept, or a tab that was put to sleep, during the wait signs out as soon as it wakes', async t => {
  const h = setup(t), out = signOut(h, { save: 1e9 }), now = h.window.Date.now;
  h.JE.currentSettings.autoPauseEnabled = false;
  h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  out.press();
  await wait(1000);
  assert.deepEqual(out.log, ['save']);
  h.window.Date.now = () => now() + 3_600_000; // The lid was closed for an hour. No timer went on.
  h.window.document.dispatchEvent(new h.window.Event('visibilitychange'));
  assert.deepEqual(out.log, ['save', 'sign-out'], 'the page is seen again');
  await out.over;

  const other = setup(t), quiet = signOut(other, { save: 1e9 });
  other.JE.currentSettings.autoPauseEnabled = false;
  other.JE.saveUserSettings('settings.json', other.JE.currentSettings);
  quiet.press();
  await wait(1000);
  other.window.Date.now = () => now() + 3_600_000;
  await wait(260);
  assert.deepEqual(quiet.log.slice(0, 2), ['save', 'sign-out'], 'and also when no event says so');
});

for (const [when, answer] of [
  ['came back with an error during the wait', async () => { await wait(300); throw { status: 500 }; }],
  ['was not through in 5 seconds', () => new Promise(() => {})],
]) for (const next of [false, true]) test(`a save that ${when} is told over the sign-in page, and gone ${next ? 'as soon as somebody signs in' : 'after a few seconds'}`, async t => {
  let signedOut = deferred();
  const h = setup(t), become = user => { h.switchUser(user); h.JE.session.checkNow('test'); };
  const onScreen = () => [...h.window.document.querySelectorAll('.jellyfin-enhanced-toast')].map(toast => toast.textContent);
  const fail = () => { h.JE.currentSettings.autoPauseEnabled = !h.JE.currentSettings.autoPauseEnabled; h.JE.saveUserSettings('settings.json', h.JE.currentSettings); };
  h.expectConsoleError(/Failed to save settings.json/);
  h.window.Dashboard = { async logout() { become(null); signedOut.resolve(); } };
  for (const file of ['core/session.js', 'core/ui-kit.js', 'enhanced/config.js']) h.load(file);
  h.JE.currentSettings = h.JE.loadSettings();
  const sentence = 'Your settings could not be saved. Please try again.';
  h.window.ApiClient.ajax = async () => { throw { status: 500 }; };
  h.JE.toast('Anna has seen all of it', 60_000);
  fail();
  await wait(100);
  assert.deepEqual(onScreen(), ['Anna has seen all of it', sentence]);
  h.window.Dashboard.logout();
  assert.deepEqual(onScreen(), [], 'what was told before, and every other message, goes with the person');
  become('user-a');
  h.JE.currentSettings = h.JE.loadSettings();
  h.window.ApiClient.ajax = answer;
  signedOut = deferred();
  h.JE.toast('Anna has seen all of it', 60_000);
  fail();
  h.window.Dashboard.logout();
  await signedOut.promise;
  await wait(500);
  assert.deepEqual(onScreen(), [sentence], 'only this one stays');
  if (next) become('user-b'); else await wait(4000);
  assert.deepEqual(onScreen(), []);
});

/** Chosen in JE's panel, which is closed at once: from then on the list of languages says nothing itself. */
async function chooseLanguage({ window, JE, load }) {
  const closing = [], { document } = window;
  document.body.insertAdjacentHTML('beforeend', '<select id="displayLanguageSelect"><option value="">Auto</option></select>');
  load('enhanced/settingspanel/ui-panel-language.js');
  JE.internals.enhancedUi.wireLanguageControls({ resetAutoCloseTimer() {}, onClose: fn => closing.push(fn) });
  await wait(100);
  const list = document.getElementById('displayLanguageSelect');
  list.value = 'de';
  list.dispatchEvent(new window.Event('change'));
  for (const fn of closing) fn();
  list.remove();
}
/** Chosen on the page of a film. When they are refused, a message of their own says so for 6 seconds. */
async function chooseWarnings({ window: { document, history }, JE, load }, opens = 100) {
  let show;
  history.replaceState({}, '', '#!/details?id=one');
  document.body.insertAdjacentHTML('beforeend', '<div id="itemDetailPage"><div class="tagline"></div></div>');
  JE.helpers = { onViewPage(fn) { show = fn; return () => {}; }, createExternalLink: () => document.createElement('a') };
  JE.core.api = { manager: { clearCacheMatching() {} }, plugin: async path => path === '/ddd/topics'
    ? { Topics: [{ Id: 1, Name: 'dog dies', Category: 'Animals', Group: 'Violence' }] }
    : { Found: true, Confirmed: true, ItemId: 3, Topics: [{ Id: 1, Name: 'dog dies', Yes: 9, No: 1 }] } };
  load('others/doesthedogdie.js');
  JE.initializeDoesTheDogDieScript();
  await show(null, document.getElementById('itemDetailPage'), '#!/details?id=one');
  await wait(1000);
  document.querySelector('.je-ddd-gear').click();
  await wait(opens);
  document.querySelector('.je-ddd-row input').click();
  document.querySelector('.je-ddd-save').click();
}
const flip = ({ JE }) => { JE.currentSettings.autoPauseEnabled = !JE.currentSettings.autoPauseEnabled; return JE.saveUserSettings('settings.json', JE.currentSettings); };

for (const [what, change] of [
  ['a display language that was chosen in a panel closed by then', chooseLanguage],
  ['picks for content warnings, which say so themselves', chooseWarnings],
  ['a switch whose message is covered by the one of the picks', h => Promise.all([chooseWarnings(h), wait(1090).then(() => { flip(h); })])],
  ['a display language, taken back, whose message is covered by the one that a switch is saved', async h => {
    await chooseLanguage(h);
    await wait(100);
    h.window.ApiClient.ajax = () => wait(3300).then(() => ({ Revision: 'r2' }));
    flip(h).then(() => { h.JE.toast('Auto-Pause Enabled'); });
  }],
]) test(`refused while the sign-out waits, it is told over the sign-in page: ${what}`, async t => {
  const signedOut = deferred(), h = setup(t, { JE: { pluginConfig: { DoesTheDogDieEnabled: true }, t: key => key } });
  const onScreen = () => [...h.window.document.querySelectorAll('.jellyfin-enhanced-toast')].map(toast => toast.textContent);
  h.allowConsoleError(/Failed to save settings.json/);
  h.window.Dashboard = { async logout() { await wait(50); h.switchUser(null); h.JE.session.checkNow('test'); signedOut.resolve(); } };
  for (const file of ['core/session.js', 'core/ui-kit.js', 'enhanced/config.js']) h.load(file);
  h.JE.currentSettings = h.JE.loadSettings();
  h.window.ApiClient.getItem = async () => ({ Id: 'one', Type: 'Movie', ProviderIds: { Tmdb: '7' } });
  h.window.ApiClient.ajax = async request => {
    if (request.type === 'POST') { await wait(300); throw { status: 500 }; }
    return request.url.includes('ddd-triggers.json') ? { Triggers: [] } : request.url.endsWith('/locales') ? ['de', 'fr'] : [];
  };
  await change(h);
  await wait(10);
  h.window.Dashboard.logout();
  await signedOut.promise;
  await wait(500);
  assert.deepEqual(onScreen(), ['Your settings could not be saved. Please try again.']);
  await wait(4000);
  assert.deepEqual(onScreen(), []);
});

test('with nothing left to save the sign-out goes to the server in the same moment', async t => {
  const h = setup(t), out = signOut(h);
  h.JE.currentSettings.autoPauseEnabled = false;
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  out.press();
  assert.deepEqual(out.log, ['save', 'sign-out']);
  await out.over;
  const other = setup(t), theirs = signOut(other);
  theirs.button.click();
  assert.deepEqual(theirs.log, ['sign-out'], "Jellyfin's own button is left alone");
});

test('a switch whose turn to be saved comes when the sign-out has begun is not sent, and nobody says that it is saved', async t => {
  const h = setup(t), out = signOut(h, { answersAfter: 20_000, save: 8000 }), said = [];
  for (const name of ['autoPauseEnabled', 'autoResumeEnabled']) {
    h.JE.currentSettings[name] = !h.JE.currentSettings[name];
    h.JE.saveUserSettings('settings.json', h.JE.currentSettings, { throwOnError: true }).then(() => { said.push(`${name} saved`); }, () => { said.push(`${name} not saved`); });
    await wait(100);
  }
  out.press();
  await out.over;
  assert.deepEqual(out.log, ['save', 'sign-out', 'signed out, 1 told']);
  assert.deepEqual(said, ['autoPauseEnabled saved', 'autoResumeEnabled not saved']);
});

test('switches of which the first save is refused and the next stores them all are not told', async t => {
  const h = setup(t), out = signOut(h, { answersAfter: 600 }), { ajax } = h.window.ApiClient, settings = h.JE.currentSettings;
  let sent = 0;
  h.window.ApiClient.ajax = async request => { const first = !sent++; const answer = await ajax(first ? { ...request, type: 'GET' } : request); if (first) throw { status: 500 }; return answer; };
  h.allowConsoleError(/Failed to save settings.json/);
  settings.autoPauseEnabled = true;
  h.JE.saveUserSettings('settings.json', settings);
  settings.autoResumeEnabled = true;
  h.JE.saveUserSettings('settings.json', settings);
  out.press();
  await out.over;
  assert.deepEqual([h.document.AutoPauseEnabled, h.document.AutoResumeEnabled], [true, true]);
  assert.deepEqual(h.notices, []);
});

/**
 * JE's own scripts on a server that takes 600 ms for every answer (`reads`: for what is only read). From the sign-out on it takes nothing from this person any more; `forgets` ms
 * later the tab forgets who it was. The changes it `refuses`, and those that get no answer (JE gives up after 15 seconds), by their number.
 */
function slowServer(t, { forgets = 50, reads = 600, refuses = () => false, unanswered = () => false } = {}) {
  const signedOut = deferred(), stored = {}, late = [], h = setup(t, { JE: { t: key => key, escapeHtml: text => text, state: { removeContext: null },
    pluginConfig: { DoesTheDogDieEnabled: true, HiddenContentEnabled: true, SpoilerBlurEnabled: true, BookmarksEnabled: true, ElsewhereEnabled: true, TmdbEnabled: true, DEFAULT_REGION: 'US' },
    icon: () => '', IconName: {}, cdn: { url: (source, file) => `/cdn/${source}/${file}` } } });
  const film = { Id: 'film', Name: 'Film', Type: 'Movie', ProviderIds: { Tmdb: '7' } };
  let signedIn = true, busy = false, left = 0, changes = 0;
  const documents = { 'hidden-content.json': { items: {}, settings: { filterLibrary: true, showButtonLibrary: true } }, 'elsewhere.json': { Region: 'GB', Regions: [], Services: [], SeasonProviders: true }, 'ddd-triggers.json': { Triggers: [] }, film, Items: { Items: [film] } };
  async function answer({ type = 'GET', url, data }) {
    const name = url.split('?')[0].split('/').pop();
    if (!signedIn) { late.push(`${type} ${name}`); throw { status: 401 }; }
    const number = type === 'POST' ? ++changes : 0;
    await wait(unanswered(number) ? 15_000 : number ? 600 : reads);
    if (type === 'GET') return documents[name] ?? (url.includes('/spoiler-blur/') ? { Series: {}, Movies: {}, Collections: {}, PendingTmdb: {}, Prefs: {} } : []);
    if (refuses(number) || unanswered(number)) throw { status: 500 };
    const sent = JSON.parse(data ?? '{}');
    if (name === 'bookmark-document') (stored[name] ??= []).push(...sent.Operations.map(operation => operation.Fields.timestamp)); else stored[name] = sent;
    if (name in documents) documents[name] = sent;
    return name === 'user-prefs' ? { success: true, prefs: sent } : { success: true, Revision: `r${changes}` };
  }
  h.window.ApiClient.getItem = () => answer({ url: '/Items/film' });
  h.JE.userConfig.elsewhere = documents['elsewhere.json'];
  h.JE.userConfig.hiddenContent = documents['hidden-content.json'];
  h.JE.userConfig.bookmarkRevision = 'r0';
  h.JE.core = { api: { plugin: (path, { method, body } = {}) => answer({ type: method, url: path, data: JSON.stringify(body) }), fetch: async () => ({ results: {} }), manager: { clearCacheMatching() {} } } };
  h.window.fetch = async url => new Response(String(url).endsWith('regions.txt') ? 'GB\tUnited Kingdom\nDE\tGermany' : '');
  h.window.Dashboard = { showLoadingMsg() { busy = true; }, hideLoadingMsg() { busy = false; },
    async logout() { signedIn = false; left = Date.now(); await wait(forgets); h.switchUser(null); h.JE.session.checkNow('test'); signedOut.resolve(busy); } };
  for (const file of ['core/session.js', 'core/ui-kit.js', 'enhanced/config.js']) h.load(file);
  h.window.ApiClient.ajax = answer;
  h.JE.currentSettings = h.JE.loadSettings();
  h.allowConsoleError(/Failed to|failed|could not be|not possible/);
  return { ...h, stored, late, left: () => left, signedOut: signedOut.promise,
    onScreen: () => [...h.window.document.querySelectorAll('.jellyfin-enhanced-toast')].map(toast => toast.textContent) };
}
const NOT_SAVED = 'Your settings could not be saved. Please try again.';
const add = ({ window: { document } }, html) => { document.body.insertAdjacentHTML('beforeend', html); return document.body.lastElementChild; };
function loadHidden(h) {
  h.JE.helpers = { ...h.JE.helpers, isAdmin: () => false, onViewPage() {}, onBodyMutation() {}, addCSS() {}, onSidebarRebuilt() {}, observeTabContainers() {} };
  for (const name of ['data', 'save', 'dialogs', 'filter', 'buttons']) h.load(`enhanced/hiddencontent/hidden-content-${name}.js`);
  const hc = h.JE.internals.hiddenContent;
  hc.resetFromUserConfig();
  return hc;
}
function loadGuard(h) {
  for (const name of ['ids', 'state', 'image-refresh', 'snooze', 'dialog', 'identity', 'styles', 'settings-tab', 'seerr-toggle', 'detail-button', 'index']) h.load(`enhanced/spoilerguard/${name}.js`);
  return h.JE.internals.spoilerGuard;
}
/**
 * What somebody changes that is not saved with the settings: the presses, what the server has of it in the end, what it should have, and what it
 * has when it refused the first save: the same (left out) where the change goes along with the next one, or is sent once more.
 */
const PRESSES = {
  'one switch under Hidden Content': [async h => {
    h.JE.hiddenContent = loadHidden(h);
    const box = add(h, '<input type="checkbox" id="hiddenFilterLibrary" checked>');
    h.load('enhanced/settingspanel/ui-panel-hidden-content.js');
    h.JE.internals.enhancedUi.wireHiddenContentListeners({ resetAutoCloseTimer() {}, closePanel() {} });
    box.click();
  }, stored => stored['hidden-content.json']?.settings.filterLibrary, false],
  'a film hidden on its card': [async h => {
    const hc = loadHidden(h);
    const row = add(h, '<div class="verticalSection nextup"><h2 class="sectionTitle">Next Up</h2><div class="itemsContainer"><div class="card" data-id="film" data-type="Movie"><div class="cardBox"><div class="cardText">Film</div></div></div></div></div>');
    hc.addLibraryHideButtons();
    await wait(1000);
    row.querySelector('.je-hide-btn').click();
    [...h.window.document.querySelectorAll('.je-hide-confirm-hide')].pop().click();
  }, stored => Object.keys(stored['hidden-content.json']?.items ?? {}).length, 1],
  'a title taken out of Continue Watching': [async h => {
    const hc = loadHidden(h);
    h.JE.hiddenContent = { flushPendingSave: hc.flushPendingSave, markScopedHidden: hc.markScopedHidden };
    h.load('enhanced/homeremoval/features-remove-home.js');
    h.JE.internals.features.removeFromHomeSurface('film', 'continuewatching');
  }, stored => 'film' in stored, true, false],
  'a show guarded on its page': [async h => {
    loadGuard(h);
    add(h, '<div id="itemDetailPage"><h1 class="itemName">Show</h1><div class="detailButtons"></div></div>');
    await wait(1000);
    h.JE.spoilerBlur.addSpoilerBlurButton('show', h.window.document.getElementById('itemDetailPage'), 'Series');
    h.window.document.querySelector('.je-spoiler-blur-btn').click();
  }, stored => 'show' in stored, true, false],
  "a show guarded in Seerr's window": [async h => {
    const guard = loadGuard(h), content = add(h, '<div class="modal-content"></div>');
    await wait(1000);
    guard.appendSeerrToggle(content, { id: 42 }, 'tv');
    content.querySelector('button').click();
  }, stored => '42' in stored, true, false],
  'two switches under Spoiler Guard': [async h => {
    const guard = loadGuard(h), ctx = { resetAutoCloseTimer() {}, help: add(h, '<div></div>') };
    ctx.help.innerHTML = guard.buildSettingsHtml(ctx);
    guard.wireSettings(ctx);
    await wait(1000);
    for (const name of ['HideRatings', 'HideTags']) ctx.help.querySelector(`[data-pref="${name}"]`).click();
  }, stored => stored['user-prefs'], { HideRatings: false, HideTags: false }],
  'two keys': [async h => {
    Object.assign(h.JE, { state: { activeShortcuts: {} }, keyCombo: event => event.key });
    h.JE.userConfig.shortcuts = { Shortcuts: [] };
    const help = add(h, `<div>${['One', 'Two'].map(name => `<div style="display: flex; justify-content: space-between;"><div><span class="shortcut-key" tabindex="0" data-action="${name}"></span></div><div></div></div>`).join('')}</div>`);
    h.load('enhanced/settingspanel/ui-panel-shortcut-editor.js');
    h.JE.internals.enhancedUi.wireShortcutEditor({ help, pluginShortcuts: [] });
    for (const [name, key] of [['One', 'q'], ['Two', 'f']]) help.querySelector(`[data-action="${name}"]`).dispatchEvent(new h.window.KeyboardEvent('keydown', { key, cancelable: true }));
  }, stored => stored['shortcuts.json']?.Shortcuts.map(({ Name, Key }) => [Name, Key]), [['One', 'q'], ['Two', 'f']]],
  'two bookmarks': [async h => {
    h.JE.helpers = { ...h.JE.helpers, isActiveTabContainer: () => false };
    h.load('enhanced/bookmarks/bookmarks.js');
    for (const at of [10, 20]) h.JE.bookmarks.add(at, '', 'film').catch(() => {});
  }, stored => stored['bookmark-document'], [10, 20], [20]],
  "two choices in Elsewhere's settings": [async h => {
    h.JE.helpers = { createObserver() {}, onViewPage(show) { show(); }, getItemCached: async () => null };
    add(h, '<div id="itemDetailPage"><div class="detailSectionContent"><div class="itemExternalLinks"><a href="https://www.themoviedb.org/movie/7">TMDB</a></div></div></div>');
    h.window.history.replaceState({}, '', '#!/details?id=one');
    h.load('elsewhere/elsewhere.js');
    h.JE.initializeElsewhereScript();
    await wait(1000);
    const find = selector => h.window.document.querySelector(selector);
    find('.elsewhere-settings-button').click();
    find('#region-select').value = 'DE';
    find('#save-settings').click();
    find('.elsewhere-settings-button').click();
    find('#season-providers-checkbox').checked = false;
    find('#save-settings').click();
  }, stored => { const { Region, SeasonProviders } = stored['elsewhere.json'] ?? {}; return [Region, SeasonProviders]; }, ['DE', false]],
  'content warnings picked twice': [async h => {
    await chooseWarnings(h, 700);
    const { document } = h.window;
    document.querySelector('.je-ddd-gear').click();
    await wait(100);
    document.querySelector('.je-ddd-row input').click();
    document.querySelector('.je-ddd-save').click();
  }, stored => stored['ddd-triggers.json']?.Triggers, []],
};

for (const [what, [press, has, wanted]] of Object.entries(PRESSES)) test(`changed just before signing out, it is saved: ${what}`, async t => {
  const h = slowServer(t, { forgets: 3000 });
  await press(h);
  h.window.Dashboard.logout();
  const waits = await h.signedOut;
  assert.deepEqual(has(h.stored), wanted);
  assert.equal(waits, true, "Jellyfin's loading sign stays until its sign-in page takes it away");
  await wait(60_000);
  assert.deepEqual(h.late, [], 'nothing is sent after the sign-out');
  assert.deepEqual(h.onScreen(), []);
});

test('a title taken out of Continue Watching that was hidden everywhere before its turn came is saved, and nobody says otherwise', async t => {
  const h = slowServer(t), hc = loadHidden(h);
  h.JE.hiddenContent = { ...hc };
  h.load('enhanced/homeremoval/features-remove-home.js');
  hc.hideItem({ itemId: 'other', name: 'Other', type: 'Movie' });
  h.JE.internals.features.removeFromHomeSurface('film', 'continuewatching');
  await wait(100);
  hc.hideItem({ itemId: 'film', name: 'Film', type: 'Movie' });
  h.window.Dashboard.logout();
  await h.signedOut;
  assert.deepEqual(Object.keys(h.stored['hidden-content.json'].items).sort(), ['film', 'other']);
  assert.equal('film' in h.stored, false, 'the removal itself is not asked for any more');
  assert.equal(h.onScreen().includes(NOT_SAVED), false);
});

for (const [what, [press, has, wanted, left = wanted]] of Object.entries(PRESSES)) test(`changed just before signing out and refused, it is told over the sign-in page, unless it is saved after all: ${what}`, async t => {
  const h = slowServer(t, { refuses: () => true });
  await press(h);
  h.window.Dashboard.logout();
  await h.signedOut;
  assert.deepEqual(h.onScreen(), [NOT_SAVED]);

  const once = slowServer(t, { refuses: number => number === 1 });
  await press(once);
  once.window.Dashboard.logout();
  await once.signedOut;
  assert.deepEqual(has(once.stored), left);
  assert.deepEqual(once.onScreen(), left === wanted ? [] : [NOT_SAVED]);
});

for (const [what, [press]] of Object.entries(PRESSES)) for (const [how, server] of [
  ['refused each time', { refuses: () => true }],
  ['never answered', { unanswered: number => number > 0 }],
]) test(`changed just before signing out and ${how}, it keeps nobody signed in for longer than 5 seconds, and is not tried again after that: ${what}`, async t => {
  const h = slowServer(t, { ...server, forgets: 40_000 });
  await press(h);
  const pressed = Date.now();
  h.window.Dashboard.logout();
  await h.signedOut;
  assert.ok(h.left() - pressed <= 5100, `${h.left() - pressed} ms`);
  h.switchUser('user-b');
  h.JE.session.checkNow('test');
  await wait(60_000);
  assert.deepEqual(h.late, [], 'nothing, neither while the server takes its time over the sign-out nor for the next person');
});

test('the list is read again before a switch under Hidden Content is saved: when that takes too long, nothing is written after the sign-out', async t => {
  const h = slowServer(t, { reads: 6000, forgets: 40_000 }), [press, has] = PRESSES['one switch under Hidden Content'];
  await press(h);
  h.window.Dashboard.logout();
  await wait(5300);
  assert.deepEqual(h.onScreen(), [NOT_SAVED]);
  await h.signedOut;
  assert.deepEqual([has(h.stored), h.late], [undefined, []]);
});
