// Active Streams for a trusted user: the widget follows the server's per-user answer (upstream 19a262624, #1180).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';
import { BOOT_MODULES, bootLoader, nameOf } from '../helpers/loader-harness.mjs';
import { bootstrapFixture, contractValue, USER_A } from '../contracts/fixtures.mjs';

// Upstream's tests: Active Streams starts for admins, for everyone when the admin opened it (ActiveStreamsAllUsers),
// and for a user the server said may see it (bootstrap ActiveStreamsAllowed -> JE.activeStreamsAllowed).
function start(t, { admin = false, all = false, allowed } = {}) {
  const h = createHarness({ html: '<body></body>', JE: { pluginConfig: { ActiveStreamsEnabled: true, ActiveStreamsAllUsers: all },
    helpers: { isAdmin: () => admin, getHeaderButtonTray: () => null }, t: k => k,
    core: { api: { plugin: async () => [] }, lifecycle: { register: () => ({ track: x => x, teardown() {} }) }, navigation: { onNavigate: () => () => {} },
      domObserver: { subscribe: () => ({ unsubscribe() {} }) } } } });
  t.after(() => h.close());
  if (allowed !== undefined) h.JE.activeStreamsAllowed = allowed;
  h.load('extras/active-streams.js');
  const logs = []; h.window.console.log = (...a) => logs.push(a.join(' '));
  h.JE.activeStreams.initialize();
  h.JE.activeStreams.destroy();
  return { skipped: logs.some(l => l.includes('not visible for this user')) };
}

test('a non-admin who is not allowed does not get the widget', t => {
  assert.equal(start(t).skipped, true);
  assert.equal(start(t, { allowed: false }).skipped, true);
  assert.equal(start(t, { allowed: 'true' }).skipped, true, 'only the server\'s true counts');
});
test('an admin, a user on the allow list and everyone with ActiveStreamsAllUsers start it', t => {
  assert.equal(start(t, { admin: true }).skipped, false);
  assert.equal(start(t, { allowed: true }).skipped, false);
  assert.equal(start(t, { all: true }).skipped, false);
});

// The flag itself, set by the real loader. user-a is trusted, user-b is not. While `down` holds, the bootstrap fails and
// each endpoint answers for itself: none of them says who is trusted.
const manifest = [...BOOT_MODULES];
const perEndpoint = path => {
  if (path.endsWith('/public-config')) return { ActiveStreamsEnabled: true };
  if (path.endsWith('/private-config')) throw Object.assign(new Error('403'), { status: 403 });
  if (path.endsWith('/settings-document')) return contractValue('RevisionedSettingsResponse', { Revision: 'r1', Settings: { IsAdmin: false } });
  if (path.endsWith('/bookmark-document')) return contractValue('BookmarkDocumentResponse', { Revision: 'b1', Document: '{"Bookmarks":{}}' });
  if (path.endsWith('/version')) return '1.2.3';
  if (path.endsWith('/Plugins')) return [];
  if (path.endsWith('/component-scripts.json')) return manifest;
  if (path.endsWith('/component-groups.json')) return { groups: [] };
  return {};
};
function trustedBoot(t, { down = false, ...options } = {}) {
  const server = { down };
  let boot;
  boot = bootLoader(t, { manifest, groups: [], ...options, ajax: path => {
    if (!path.endsWith('/bootstrap')) return perEndpoint(path);
    if (server.down) throw new Error('bootstrap down');
    // The loader asks as soon as it runs, before the harness is handed out.
    const user = boot?.user ?? 'user-a';
    return bootstrapFixture({ UserId: user === 'user-a' ? USER_A : boot.ids[user], ActiveStreamsAllowed: user === 'user-a', PublicConfig: { ActiveStreamsEnabled: true },
      UserSettings: { Settings: { IsAdmin: false } }, ComponentScripts: manifest, ComponentGroups: [] });
  } });
  /** Signs someone else in. Resolves with what the flag said right after the reset and once their data was there. */
  const switchTo = async name => {
    const seen = [];
    const stop = boot.plugin.session.onUserChange(`test-${name}`, () => seen.push(boot.plugin.activeStreamsAllowed));
    const loaded = new Promise(resolve => boot.document.addEventListener('je:user-data-loaded', resolve, { once: true }));
    boot.switchUser(name);
    const event = await loaded;
    if (typeof stop === 'function') stop();
    assert.equal(nameOf(event.detail.userId), name);
    return [...seen, boot.plugin.activeStreamsAllowed];
  };
  return { boot, server, switchTo };
}

test('the bootstrap decides the flag, and a switch clears it before the next user\'s answer arrives', async t => {
  const { boot, switchTo } = trustedBoot(t);
  assert.equal(boot.plugin.activeStreamsAllowed, false, 'nothing is allowed before the server answered');
  await boot.booted();
  assert.equal(boot.plugin.activeStreamsAllowed, true);
  assert.deepEqual(await switchTo('user-b'), [false, false]);
  assert.deepEqual(await switchTo('user-a'), [false, true]);
});

test('a user switch during boot leaves nothing of the first user\'s answer', async t => {
  const { boot } = trustedBoot(t, { bundle: (ids, index) => { if (index === 0) boot.setUser('user-b'); } });
  await boot.booted();
  assert.equal(boot.user, 'user-b');
  assert.equal(boot.plugin.activeStreamsAllowed, false);
});

test('without a bootstrap answer the flag is false, at boot and after a switch', async t => {
  const { boot, server, switchTo } = trustedBoot(t, { down: true });
  await boot.booted();
  assert.equal(boot.plugin.activeStreamsAllowed, false);
  server.down = false;
  await switchTo('user-b');
  assert.deepEqual(await switchTo('user-a'), [false, true], 'the server answers again');
  server.down = true;
  assert.deepEqual(await switchTo('user-c'), [false, false]);
});
