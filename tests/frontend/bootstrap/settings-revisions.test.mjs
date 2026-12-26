import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../helpers/harness.mjs';
import { liveFixture } from '../helpers/live.mjs';
import { contractValue, schema } from '../contracts/fixtures.mjs';
import { toCamelCase, toPascalCase } from '../../../client/src/bootstrap/loader/keys.ts';

/** A server with one settings document, which `elsewhere()` (another device) saves too. */
function setup(t, { stored = {}, JE = {} } = {}) {
  const requests = [], notices = [];
  let revision = 'r1', user = 'user-a', base = 'http://a', busy = () => false;
  const document = { IsAdmin: false, ...stored };
  const wire = () => contractValue('RevisionedSettingsResponse', { Revision: revision, Settings: Object.fromEntries(Object.entries(document).filter(([name]) => name in schema.$defs.BootstrapSettings.properties)) });
  const posts = () => requests.filter(request => request.type === 'POST').map(request => JSON.parse(request.data));
  const h = createHarness({ JE: { userConfig: { settings: { isAdmin: false }, settingsRevision: revision, bookmark: { bookmarks: {} } }, toast: text => notices.push(text), toCamelCase, toPascalCase, ...JE },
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
  return { ...h, requests, posts, notices, document, elsewhere, revision: () => revision, whileSaving(value) { busy = value; }, switchServer() { base = 'http://b'; }, switchUser() { user = 'user-b'; } };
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
