import test from 'node:test';
import assert from 'node:assert/strict';
import { plain } from '../helpers/harness.mjs';
import { BOOT_MODULES, bootLoader, until } from '../helpers/loader-harness.mjs';
import { bootstrapFixture, USER_A, USER_B } from '../contracts/fixtures.mjs';

// A page opened with a sign-in saved in the browser: Jellyfin first checks the saved server (three requests, one after
// another) and only then signs its own client in. The loader asks for what it needs meanwhile, for the saved session
// (client/src/bootstrap/loader/stored-session.ts), and uses none of it before the host has signed in as exactly that session.

const GROUPS = [{ id: 'tags', modules: ['fake/tags-1.js'] }, { id: 'hidden-content', modules: ['fake/hidden-content-1.js'] }, { id: 'details', modules: ['fake/details-1.js'] }];
const MANIFEST = [...BOOT_MODULES, ...GROUPS.flatMap(group => group.modules)];
const open = (t, options = {}) => bootLoader(t, { manifest: MANIFEST, groups: GROUPS, publicConfig: { HiddenContentEnabled: true },
  userSettings: { QualityTagsEnabled: true }, stored: {}, ...options });
/** Everything the loader can do without the host's sign-in is done. */
const waiting = (boot, bundles = 1) => until(() => boot.arrivals.length === bundles && boot.early.length === 4, 'the loader did not ask before the sign-in');
const bootstraps = boot => boot.hostRequests.filter(path => path === '/JellyfinEnhanced/bootstrap').length;

test('with a saved sign-in the configuration and the code are asked for before Jellyfin has signed in, and not again', async t => {
  const boot = open(t);
  await waiting(boot);
  assert.deepEqual(boot.early.map(request => request.path).sort(), ['/JellyfinEnhanced/bootstrap', '/System/Info', '/System/Info/Public', `/Users/${USER_A}`]);
  assert.ok(boot.early.every(request => request.url.startsWith('http://jellyfin.test/') && request.authorization === 'MediaBrowser Token="stored-token"'));
  assert.deepEqual(boot.asked, ['core,tags,hidden-content']);
  assert.equal(boot.requests[0].priority, 'low');
  boot.signIn();
  await boot.booted();
  // Nothing is asked for a second time: no bootstrap, no user record, no anonymous configuration.
  assert.deepEqual(boot.hostRequests, []);
  assert.equal(boot.early.length, 4);
  assert.deepEqual(boot.asked, ['core,tags,hidden-content']);
  assert.deepEqual(boot.log.filter(entry => entry.endsWith('.js')), [...BOOT_MODULES, 'fake/tags-1.js', 'fake/hidden-content-1.js']);
  assert.equal(boot.plugin.pluginConfig.HiddenContentEnabled, true);
});

const DOWNLOADED = { transferSize: 26300, encodedBodySize: 26000 };
for (const [label, scriptTiming, before, options] of [
  ['the browser has it: this script came from its cache', { transferSize: 0, encodedBodySize: 26000 }, 1],
  ['the browser has it: this script was only checked', { transferSize: 300, encodedBodySize: 26000 }, 1],
  ['a first visit, this script was downloaded', DOWNLOADED, 0],
  ['a first visit of a user who may guard titles, for whom JE has to be there with the posters', DOWNLOADED, 1, { publicConfig: { HiddenContentEnabled: true, SpoilerBlurEnabled: true } }]
]) test(`the code is asked for ahead of the sign-in only where that costs Jellyfin's own code no bandwidth: ${label}`, async t => {
  const boot = open(t, { scriptTiming, ...options });
  await waiting(boot, before);
  await new Promise(resolve => setTimeout(resolve, 2000));
  assert.equal(boot.asked.length, before);
  assert.equal(boot.early.length, 4, 'the small answers are asked for either way');
  const ahead = [...boot.document.head.querySelectorAll('link[rel="prefetch"]')].map(link => link.href);
  boot.signIn();
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,tags,hidden-content'], 'asked for once');
  assert.deepEqual(ahead, before ? [] : boot.requests.map(request => request.url), 'left to the browser until nothing of Jellyfin waits: the same address');
});

test('nothing of the saved session reaches the page, and nothing of JE runs, before Jellyfin has signed in', async t => {
  const boot = open(t, { admin: true, privateConfig: { SonarrUrl: 'secret' } });
  await waiting(boot);
  await new Promise(resolve => setTimeout(resolve, 5000));
  assert.deepEqual(boot.log, []);
  assert.deepEqual(plain(boot.plugin.pluginConfig), {});
  assert.deepEqual(plain(boot.plugin.userConfig.settings), {});
  assert.equal(boot.plugin.hasCustomTabs, undefined);
  assert.equal(boot.plugin.takePrefetched('SeerrStatus'), undefined);
  boot.signIn();
  await boot.booted();
  assert.equal(boot.plugin.pluginConfig.SonarrUrl, 'secret');
});

for (const [label, session] of [
  ['another user', { user: 'user-b' }],
  ['the same user with a new token', { token: 'new-token' }],
  ['the same user on another server', { server: 'server-b' }]
]) test(`when ${label} signs in, nothing asked for the saved session is used`, async t => {
  const userOf = path => ({ Id: path.split('/').at(-1), Policy: { IsAdministrator: true } });
  const payload = (UserId, whose, extra) => bootstrapFixture({ UserId, PublicConfig: { MaintenanceModeMessage: whose }, ComponentScripts: MANIFEST, ComponentGroups: GROUPS.map(group => ({ after: [], ...group })), ...extra });
  const stale = payload(USER_A, 'saved session', { PrivateConfig: { SonarrUrl: 'secret' }, UserSettings: { Settings: { IsAdmin: true, QualityTagsEnabled: true } } });
  stale.Prefetched = { ...stale.Prefetched, SeerrStatus: { owner: 'saved session' } };
  const boot = open(t, { early: path => (path.endsWith('/bootstrap') ? stale : userOf(path)),
    data: user => payload(boot.ids[user], 'signed-in session') });
  await waiting(boot);
  boot.signIn(session);
  await boot.booted();
  assert.equal(bootstraps(boot), 1);
  assert.equal(boot.plugin.pluginConfig.MaintenanceModeMessage, 'signed-in session');
  assert.equal(boot.plugin.pluginConfig.SonarrUrl, undefined);
  assert.equal(boot.plugin.takePrefetched('SeerrStatus'), undefined);
  // The downloaded code is nobody's; of it only what this session needs runs.
  assert.deepEqual(boot.log.filter(entry => entry.startsWith('fake/')), []);
});

test('a saved sign-in the server no longer accepts changes nothing for whoever signs in next', async t => {
  const boot = open(t, { early: () => new Response('', { status: 401 }) });
  await until(() => boot.hostRequests.includes('/JellyfinEnhanced/public-config') || boot.early.length === 4);
  boot.signIn({ user: 'user-b', token: 'new-token' });
  await boot.booted();
  assert.equal(bootstraps(boot), 1);
  assert.equal(boot.asked.length, 1);
  assert.equal(boot.plugin.pluginConfig.HiddenContentEnabled, true);
});

test('a request for the saved session that failed is made again once Jellyfin has signed in', async t => {
  const boot = open(t, { early: () => { throw new TypeError('Failed to fetch'); } });
  await until(() => boot.early.length === 4);
  boot.signIn();
  await boot.booted();
  assert.equal(bootstraps(boot), 1);
  assert.deepEqual(boot.asked, ['core,tags,hidden-content']);
});

test('the answer for the saved session is asked for again when Jellyfin takes more than ten seconds to sign in', async t => {
  for (const [seconds, asked] of [[9, 0], [11, 1]]) {
    const boot = open(t);
    await waiting(boot);
    await new Promise(resolve => setTimeout(resolve, seconds * 1000));
    boot.signIn();
    await boot.booted();
    assert.equal(bootstraps(boot), asked, `after ${seconds} s`);
    assert.equal(boot.asked.length, 1, 'the code is downloaded once either way');
  }
});

test('the administrator policy comes from the user record: a private configuration for anyone else is refused', async t => {
  const boot = open(t, { admin: false, privateConfig: { SonarrUrl: 'secret' }, ajax: async path => {
    if (path.endsWith('/bootstrap')) return bootstrapFixture({ UserId: USER_A, PrivateConfig: { SonarrUrl: 'secret' }, ComponentScripts: MANIFEST });
    if (path.endsWith('/public-config')) return { fromFallback: true };
    if (path.endsWith('/version')) return '1.2.3';
    if (path.endsWith('/component-scripts.json')) return MANIFEST;
    throw new Error('unavailable');
  } });
  await until(() => boot.early.length === 4);
  assert.deepEqual(boot.asked, []);
  boot.signIn();
  await until(() => boot.plugin.initialized === true);
  assert.equal(boot.plugin.pluginConfig.SonarrUrl, undefined);
  assert.equal(boot.plugin.pluginConfig.fromFallback, true);
});

test('the saved token goes only to the server this page came from, and only when the user stays signed in', async t => {
  for (const [label, options] of [
    ['saved for another address', { stored: { ManualAddress: 'http://elsewhere.test', LocalAddress: 'http://10.0.0.5:8096' } }],
    ['no token', { stored: { AccessToken: null } }],
    ['not remembered', { storage: { enableAutoLogin: 'false' } }]
  ]) {
    const boot = open(t, options);
    await until(() => boot.hostRequests.includes('/JellyfinEnhanced/public-config'), label);
    assert.deepEqual(boot.early, [], label);
    assert.deepEqual(boot.asked, [], label);
    boot.signIn();
    await boot.booted();
    assert.deepEqual(boot.asked, ['core,tags,hidden-content'], label);
  }
});

test('when the page needs more groups by the time Jellyfin has signed in, only those are asked for', async t => {
  const boot = open(t);
  await waiting(boot);
  boot.window.location.hash = '#/details?id=1';
  boot.signIn();
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,tags,hidden-content', 'details']);
  assert.deepEqual(boot.log.filter(entry => entry.startsWith('fake/')), ['fake/tags-1.js', 'fake/hidden-content-1.js', 'fake/details-1.js']);
});

test('a bundle that could not be downloaded before the sign-in is asked for again after it', async t => {
  let back = false;
  const boot = open(t, { bundle: () => (back ? undefined : { fail: true }) });
  await waiting(boot);
  back = true;
  boot.signIn();
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,tags,hidden-content', 'core,tags,hidden-content']);
  assert.deepEqual(boot.files, []);
});

test('the maintenance notice of the login page comes from the saved session\'s answer, or else from the anonymous configuration', async t => {
  const publicConfig = { MaintenanceModeEnabled: true, MaintenanceModeMessage: 'Back at nine' };
  const shown = boot => until(() => boot.document.body.textContent.includes('Back at nine'), 'the notice is shown');
  const saved = open(t, { publicConfig });
  await shown(saved);
  assert.deepEqual(saved.hostRequests, []);
  const revoked = open(t, { early: () => new Response('', { status: 401 }), ajax: async path => { assert.equal(path, '/JellyfinEnhanced/public-config'); return publicConfig; } });
  await shown(revoked);
});

/** A browser nobody is signed in to: the login page, with the administrator's defaults in the public configuration. */
const openLogin = (t, options = {}) => {
  const publicConfig = options.publicConfig ?? { HiddenContentEnabled: true, QualityTagsEnabled: true };
  const boot = open(t, { publicConfig, stored: { AccessToken: null }, userSettings: {}, ajax: async path => {
    if (path.endsWith('/public-config')) return publicConfig;
    if (path.endsWith('/component-scripts.json')) return MANIFEST;
    if (path.endsWith('/component-groups.json')) return { groups: GROUPS };
    if (path.endsWith('/bootstrap')) return bootstrapFixture({ UserId: boot.ids[boot.user], PublicConfig: publicConfig, ComponentScripts: MANIFEST,
      ComponentGroups: GROUPS.map(group => ({ after: [], ...group })), UserSettings: { Settings: { IsAdmin: false, QualityTagsEnabled: true, ...options.userSettings } } });
    throw new Error(`Unexpected endpoint ${path}`);
  } });
  return boot;
};

test('while the user types on the login page the code is downloaded, nothing runs, and the sign-in asks only for what is the user\'s', async t => {
  const boot = openLogin(t);
  await until(() => boot.arrivals.length === 1, 'the code was not asked for on the login page');
  assert.deepEqual(boot.asked, ['core,tags,hidden-content']);
  assert.equal(boot.requests[0].priority, 'low');
  await new Promise(resolve => setTimeout(resolve, 60_000));
  assert.deepEqual(boot.early, [], 'there is no session to ask for');
  assert.equal(bootstraps(boot), 0);
  assert.deepEqual(boot.log, []);
  assert.deepEqual(plain(boot.plugin.pluginConfig), {});
  const before = boot.hostRequests.length;
  boot.signIn();
  await boot.booted();
  assert.deepEqual(boot.hostRequests.slice(before).sort(), ['/JellyfinEnhanced/bootstrap', 'user']);
  assert.deepEqual(boot.asked, ['core,tags,hidden-content']);
  assert.deepEqual(boot.log.filter(entry => entry.startsWith('fake/')), ['fake/tags-1.js', 'fake/hidden-content-1.js']);
});

test('code downloaded on the login page that the user turned off never runs', async t => {
  const boot = openLogin(t, { userSettings: { QualityTagsEnabled: false } });
  await until(() => boot.arrivals.length === 1, 'the code was not asked for on the login page');
  boot.signIn();
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,tags,hidden-content']);
  assert.deepEqual(boot.log.filter(entry => entry.startsWith('fake/')), ['fake/hidden-content-1.js']);
});

test('what the user\'s own answer adds to the login page\'s download is asked for as that answer arrives', async t => {
  const boot = openLogin(t, { userSettings: { QualityTagsEnabled: true }, publicConfig: { HiddenContentEnabled: true } });
  await until(() => boot.arrivals.length === 1, 'the code was not asked for on the login page');
  assert.deepEqual(boot.asked, ['core,hidden-content']);
  boot.window.requestIdleCallback = () => 1; // The browser is never idle while Jellyfin draws its first view.
  boot.signIn();
  await until(() => boot.arrivals.length === 2, 'the tags were not asked for');
  assert.deepEqual(boot.asked, ['core,hidden-content', 'tags']);
});
