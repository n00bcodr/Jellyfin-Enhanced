import test from 'node:test';
import assert from 'node:assert/strict';
import { bootLoader, BOOT_MODULES, until } from '../helpers/loader-harness.mjs';
import { settle } from '../helpers/runtime/clock.mjs';

const settingsOf = user => ({ PauseScreenDelaySeconds: user === 'user-b' ? 42 : 7 });

/** The first user is signed out (by hand, or because the sign-in has expired) while the component scripts are still on their way. */
function signedOutDuringStart(t) {
  const changes = [], loaded = [];
  const boot = bootLoader(t, { manifest: [...BOOT_MODULES], userSettings: settingsOf,
    bundle: (ids, index) => { if (index === 0) boot.setUser(null); } });
  boot.document.addEventListener('je:user-changed', event => { if (event.detail.userId) changes.push(event.detail.userId); });
  boot.document.addEventListener('je:user-data-loaded', event => loaded.push(event.detail.userId));
  return { boot, changes, loaded };
}

test('whoever signs in after a sign-out during the start gets their own settings, without a reload', async t => {
  const { boot, changes, loaded } = signedOutDuringStart(t);
  await boot.booted();
  assert.equal(boot.plugin.currentSettings.pauseScreenDelaySeconds === 7, false, 'nothing of the user who left stays');
  boot.switchUser('user-b');
  await settle();
  assert.deepEqual(changes, [boot.ids['user-b']], 'the features are told that somebody else is here');
  await until(() => loaded.length === 1, 'the new user\'s data was never loaded');
  assert.equal(boot.plugin.currentSettings.pauseScreenDelaySeconds, 42);
});

test('the same user signing in again after a sign-out during the start has their settings back', async t => {
  const { boot, loaded } = signedOutDuringStart(t);
  await boot.booted();
  boot.switchUser('user-a');
  await until(() => loaded.length === 1, 'the user\'s data was never loaded again');
  assert.equal(boot.plugin.currentSettings.pauseScreenDelaySeconds, 7);
});

test('a start without a sign-out announces nobody: the page has that user\'s data already', async t => {
  const changes = [];
  const boot = bootLoader(t, { manifest: [...BOOT_MODULES], userSettings: settingsOf });
  boot.document.addEventListener('je:user-changed', event => changes.push(event.detail.userId));
  await boot.booted();
  boot.plugin.session.checkNow('test');
  await settle();
  assert.deepEqual(changes, []);
  assert.equal(boot.plugin.currentSettings.pauseScreenDelaySeconds, 7);
  assert.equal(boot.hostRequests.filter(path => path.endsWith('/bootstrap')).length, 1);
});

// The Jellyfin app for Samsung TVs that Apps2Samsung installs keeps its copy of the scripts from the day it was installed;
// only plugin.js comes from the server (bootstrap-loader-groups.test.mjs).
test('with the scripts of an older version, whose session does not know the question, the start goes through as before', async t => {
  const boot = bootLoader(t, { manifest: [...BOOT_MODULES], userSettings: settingsOf, bundle: () => {
    let older;
    Object.defineProperty(boot.plugin, 'session', { configurable: true, get: () => older, set(session) { older = session; delete older.booted; } });
  } });
  await boot.booted();
  assert.equal(typeof boot.plugin.session.booted, 'undefined');
  assert.equal(boot.plugin.initialized, true);
  assert.equal(boot.plugin.currentSettings.pauseScreenDelaySeconds, 7);
});
