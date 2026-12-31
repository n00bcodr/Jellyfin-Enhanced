import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHarness, deferred, jsRoot, plain } from '../helpers/harness.mjs';
import { manifestModules, rawGroups, resolveGroups } from '../helpers/eval-reads.mjs';
import { BOOT_MODULES, TAB_MODULES, bootLoader, defines, nameOf, until } from '../helpers/loader-harness.mjs';
import { bootstrapFixture, contractValue, USER_A } from '../contracts/fixtures.mjs';

// The component-group loader (client/src/bootstrap/loader/: group-loader.ts, group-rules.ts, group-triggers.ts and
// features.ts, built into js/plugin.js; JE.loader). The loader is real; the bundle route and per-file loading are
// simulated by helpers/loader-harness.mjs, which serves `g=` lists from the groups the test gives, exactly as
// Features/Platform/Services/ClientScriptBundle.cs does. Most tests use small synthetic groups (each module a test body that
// records it ran and defines spy initializers) so each test controls which groups exist.

const only = (log, prefix) => log.filter(entry => entry.startsWith(prefix));
const modulesRun = log => log.filter(entry => entry.endsWith('.js'));
const flush = async (window) => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => window.setTimeout(resolve, 0)); };

// A small world: core is the three boot modules plus one test module; four groups, listed in a different order
// from their modules' manifest order so the run order shows which one wins (the groups file's).
const BASIC_GROUPS = [
  { id: 'tags', note: 'poster tags', modules: ['fake/tags-1.js', 'fake/tags-2.js'] },
  { id: 'details', note: 'details page', modules: ['fake/details-1.js'] },
  { id: 'reviews', note: 'reviews', modules: ['fake/reviews-1.js'] },
  { id: 'hidden-content', note: 'hidden content', modules: ['fake/hidden-content-1.js'] }
];
const BASIC_MANIFEST = [...BOOT_MODULES, 'fake/core-1.js', 'fake/hidden-content-1.js', 'fake/tags-1.js', 'fake/details-1.js', 'fake/reviews-1.js', 'fake/tags-2.js'];
const BASIC_MODULES = {
  'fake/core-1.js': defines('initializeEnhancedScript'),
  'fake/tags-1.js': defines('initializeQualityTags', 'initializeGenreTags'),
  'fake/tags-2.js': defines('tagPipeline.initialize'),
  'fake/reviews-1.js': defines('initializeReviewsScript'),
  'fake/hidden-content-1.js': defines('initializeHiddenContent')
};
const basic = (t, options = {}) => bootLoader(t, { manifest: BASIC_MANIFEST, groups: BASIC_GROUPS, modules: BASIC_MODULES,
  publicConfig: { HiddenContentEnabled: true, ShowReviews: true }, userSettings: { QualityTagsEnabled: true, GenreTagsEnabled: false }, ...options });

test('boot asks for one bundle of the needed groups in file order, runs them in order, then stage 6 for those groups only', async t => {
  const boot = basic(t, { modules: { ...BASIC_MODULES,
    // A core module that defines the Reviews initializer: the reviews group is not loaded, so it must not run.
    'fake/core-1.js': defines('initializeEnhancedScript', 'initializeReviewsScript') } });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,tags,hidden-content']);
  assert.ok(boot.requests[0].url.includes('&v=1.2.3-build123'));
  assert.deepEqual(modulesRun(boot.log), [...BOOT_MODULES, 'fake/core-1.js', 'fake/tags-1.js', 'fake/tags-2.js', 'fake/hidden-content-1.js']);
  // FEATURE_INITIALIZERS order, each under its condition (genre tags off), none of a group that is not loaded.
  assert.deepEqual(only(boot.log, 'init:'), ['init:initializeEnhancedScript', 'init:initializeQualityTags', 'init:tagPipeline.initialize', 'init:initializeHiddenContent']);
  assert.ok(boot.log.indexOf('init:initializeEnhancedScript') > boot.log.indexOf('fake/hidden-content-1.js'), 'stage 6 runs after every boot module');
  assert.deepEqual(plain(boot.plugin.loader.state()), { core: 'ready', tags: 'ready', 'hidden-content': 'ready' });
  assert.deepEqual(plain(boot.plugin.loader.needed()), ['core', 'tags', 'hidden-content']);
  assert.deepEqual(plain(boot.plugin.loader.needed('#/details?id=1')), ['core', 'tags', 'details', 'reviews', 'hidden-content'], 'those of a page the user may open next');
  assert.equal(boot.plugin.initialized, true);
  assert.deepEqual(plain(boot.window.__JE_BUNDLES), {}, 'the loader takes each group it asked for');
});

test('a group whose rule turns true on a navigation loads alone, initializes once, and is not asked for again', async t => {
  const boot = basic(t);
  await boot.booted();
  const bootLog = boot.log.length;
  assert.deepEqual(await boot.navigate('#/details?id=1'), [boot.requests[1]]);
  assert.deepEqual(boot.asked, ['core,tags,hidden-content', 'details,reviews']);
  assert.deepEqual(boot.log.slice(bootLog), ['fake/details-1.js', 'fake/reviews-1.js', 'init:initializeReviewsScript']);
  // Back to Home and to another details page: nothing new to load, nothing initialized again.
  assert.deepEqual(await boot.navigate('#/home'), []);
  assert.deepEqual(await boot.navigate('#/details?id=2'), []);
  assert.equal(only(boot.log, 'init:initializeReviewsScript').length, 1);
  assert.equal(only(boot.log, 'init:initializeQualityTags').length, 1, 'a group loaded later does not re-run the boot groups\' initializers');
});

/** A module whose features `paths` throw as they start; the rest of `module` is as it was. */
const broken = (module, ...paths) => (JE, boot) => {
  module?.(JE, boot);
  for (const path of paths) {
    const at = path.split('.'), name = at.pop(), owner = at.reduce((from, part) => from[part] ??= {}, JE);
    owner[name] = () => { boot.log.push(`threw:${path}`); throw new Error(`${path} is broken`); };
  }
};

test('a feature that throws as it starts takes no other with it, at the start of the page or on a later one, and the console names it', async t => {
  const boot = basic(t, { manifest: [...BASIC_MANIFEST, 'fake/elsewhere-1.js'], groups: [...BASIC_GROUPS, { id: 'elsewhere', modules: ['fake/elsewhere-1.js'] }],
    publicConfig: { HiddenContentEnabled: true, ShowReviews: true, ElsewhereEnabled: true },
    modules: { ...BASIC_MODULES, 'fake/core-1.js': broken(null, 'themer.init', 'initializeEnhancedScript'), 'fake/tags-1.js': broken(BASIC_MODULES['fake/tags-1.js'], 'initializeQualityTags'),
      'fake/elsewhere-1.js': broken(null, 'initializeElsewhereScript') },
    expectedConsoleErrors: [/themer\.init.*is broken/, /initializeEnhancedScript.*is broken/, /initializeQualityTags.*is broken/, /initializeElsewhereScript.*is broken/] });
  await boot.booted();
  const starts = () => boot.log.filter(entry => /^(init|threw):/.test(entry));
  assert.deepEqual(starts(), ['threw:themer.init', 'threw:initializeEnhancedScript', 'threw:initializeQualityTags', 'init:tagPipeline.initialize', 'init:initializeHiddenContent']);
  await boot.navigate('#/details?id=1');
  assert.deepEqual(starts().slice(5), ['threw:initializeElsewhereScript', 'init:initializeReviewsScript']);
});

// The Seerr chain (after), and the settings panel's companion (with).
const CHAIN_GROUPS = [
  { id: 'tags', modules: ['fake/tags-1.js'] },
  { id: 'hidden-content', modules: ['fake/hidden-content-1.js'] },
  { id: 'hidden-content-page', after: ['hidden-content'], modules: ['fake/hidden-content-page-1.js'] },
  { id: 'settings', after: ['tags'], modules: ['fake/settings-1.js'] },
  { id: 'seerr-api', modules: ['fake/seerr-api-1.js'] },
  { id: 'seerr', after: ['seerr-api'], modules: ['fake/seerr-1.js'] },
  { id: 'recommendations', after: ['seerr'], modules: ['fake/recommendations-1.js'] }
];
const CHAIN_MANIFEST = [...BOOT_MODULES, ...CHAIN_GROUPS.flatMap(group => group.modules).reverse()];

for (const hidden of [true, false]) test(`"after" groups and "with" companions load in one request in file order (Hidden Content ${hidden ? 'on' : 'off'})`, async t => {
  const boot = bootLoader(t, { manifest: CHAIN_MANIFEST, groups: CHAIN_GROUPS,
    publicConfig: { HiddenContentEnabled: hidden, HiddenContentUseNativeTab: true, JellyseerrEnabled: true } });
  await boot.booted();
  assert.deepEqual(boot.asked, [hidden ? 'core,hidden-content,seerr-api' : 'core,seerr-api']);
  const before = boot.log.length;
  await boot.plugin.loader.ensure(['settings']);
  // settings is after tags; with Hidden Content on it brings the page (whose own dependency is already loaded).
  assert.deepEqual(boot.asked.slice(1), [hidden ? 'tags,hidden-content-page,settings' : 'tags,settings']);
  assert.deepEqual(boot.log.slice(before), hidden ? ['fake/tags-1.js', 'fake/hidden-content-page-1.js', 'fake/settings-1.js'] : ['fake/tags-1.js', 'fake/settings-1.js']);
  await boot.plugin.loader.ensure(['recommendations']);
  assert.equal(boot.asked.at(-1), 'seerr,recommendations', 'seerr-api is loaded already and is not asked for again');
});

test('batches run strictly in the order they were asked for, even when a later request arrives first', async t => {
  const slow = deferred();
  const boot = bootLoader(t, { manifest: [...BOOT_MODULES, 'fake/awards-1.js', 'fake/reviews-1.js'],
    groups: [{ id: 'reviews', modules: ['fake/reviews-1.js'] }, { id: 'awards', modules: ['fake/awards-1.js'] }],
    modules: { 'fake/reviews-1.js': defines('initializeReviewsScript'), 'fake/awards-1.js': defines('initializeAwardsScript') },
    publicConfig: { ShowReviews: true, ShowAwards: true },
    bundle: ids => (ids && ids.includes('reviews') ? { hold: slow.promise } : undefined) });
  await boot.booted();
  const before = boot.log.length;
  const first = boot.plugin.loader.ensure(['reviews']);
  const second = boot.plugin.loader.ensure(['awards']);
  await until(() => boot.arrivals.includes('awards'));
  await flush(boot.window);
  assert.deepEqual(boot.log.slice(before), [], 'the awards batch waits for the reviews batch asked for before it');
  slow.resolve();
  await second;
  await first;
  assert.deepEqual(boot.arrivals.slice(-2), ['awards', 'reviews']);
  assert.deepEqual(boot.log.slice(before), ['fake/reviews-1.js', 'init:initializeReviewsScript', 'fake/awards-1.js', 'init:initializeAwardsScript']);
});

test('a prefetch runs beside the queue: a later batch waits for it only when it needs its group, and settled() waits for it', async t => {
  const slow = deferred();
  const boot = bootLoader(t, { manifest: [...BOOT_MODULES, 'fake/reviews-1.js', 'fake/awards-1.js', 'fake/mdblist-1.js'],
    groups: [{ id: 'reviews', modules: ['fake/reviews-1.js'] }, { id: 'awards', after: ['reviews'], modules: ['fake/awards-1.js'] },
      { id: 'mdblist', modules: ['fake/mdblist-1.js'] }],
    bundle: ids => (ids && ids.includes('reviews') ? { hold: slow.promise } : undefined) });
  await boot.booted();
  const before = boot.log.length;
  const prefetch = boot.plugin.loader.ensure(['reviews'], { pace: 'boot', prefetch: true });
  await until(() => boot.asked.includes('reviews'));
  assert.equal(boot.requests.at(-1).priority, 'low');
  await boot.plugin.loader.ensure(['mdblist']);
  assert.deepEqual(boot.log.slice(before), ['fake/mdblist-1.js'], 'a batch asked for after the prefetch does not wait for it');
  let settled = false;
  const settling = boot.plugin.loader.settled().then(() => { settled = true; });
  const dependent = boot.plugin.loader.ensure(['awards']);
  await until(() => boot.arrivals.includes('awards'));
  await flush(boot.window);
  assert.deepEqual(boot.asked.slice(-3), ['reviews', 'mdblist', 'awards'], 'the prefetch\'s group is not asked for again');
  assert.deepEqual(boot.log.slice(before), ['fake/mdblist-1.js'], 'a batch that needs the prefetch\'s group waits for it');
  assert.equal(settled, false, 'settled() waits for the prefetch');
  slow.resolve();
  await dependent;
  await prefetch;
  await settling;
  assert.deepEqual(boot.log.slice(before), ['fake/mdblist-1.js', 'fake/reviews-1.js', 'fake/awards-1.js']);
  assert.deepEqual(plain(boot.plugin.loader.state()), { core: 'ready', reviews: 'ready', awards: 'ready', mdblist: 'ready' });
});

test('an ensure of a group a prefetch is loading resolves once the prefetch has run, not after a later batch it does not need', async t => {
  const slow = deferred();
  const later = deferred();
  const boot = bootLoader(t, { manifest: [...BOOT_MODULES, 'fake/reviews-1.js', 'fake/mdblist-1.js'],
    groups: [{ id: 'reviews', modules: ['fake/reviews-1.js'] }, { id: 'mdblist', modules: ['fake/mdblist-1.js'] }],
    bundle: ids => (ids && ids.includes('reviews') ? { hold: slow.promise } : ids && ids.includes('mdblist') ? { hold: later.promise } : undefined) });
  await boot.booted();
  const prefetch = boot.plugin.loader.ensure(['reviews'], { pace: 'boot', prefetch: true });
  await until(() => boot.asked.includes('reviews'));
  const unrelated = boot.plugin.loader.ensure(['mdblist'], { pace: 'boot' });
  await until(() => boot.asked.includes('mdblist'));
  let ready = false;
  const wanted = boot.plugin.loader.ensure(['reviews']).then(() => { ready = true; });
  slow.resolve();
  await until(() => ready, 'the call waited for the later batch it does not need');
  assert.ok(boot.log.includes('fake/reviews-1.js'));
  assert.ok(!boot.log.includes('fake/mdblist-1.js'), 'the later batch is still arriving');
  later.resolve();
  await Promise.all([prefetch, unrelated, wanted]);
  assert.ok(boot.log.includes('fake/mdblist-1.js'));
});

// Stand-in exports: settings (showEnhancedPanel) and seerr (jellyseerrMoreInfo.open).
const STAND_IN_GROUPS = [
  { id: 'tags', modules: ['fake/tags-1.js'] },
  { id: 'settings', after: ['tags'], modules: ['fake/settings-1.js'] },
  { id: 'seerr-api', modules: ['fake/seerr-api-1.js'] },
  { id: 'seerr', after: ['seerr-api'], modules: ['fake/seerr-1.js'] }
];
const standIns = (t, modules, options = {}) => bootLoader(t, { manifest: [...BOOT_MODULES, ...STAND_IN_GROUPS.flatMap(group => group.modules)],
  groups: STAND_IN_GROUPS, modules, publicConfig: { JellyseerrEnabled: true, JellyseerrShowSearchResults: true }, ...options });

test('a stand-in export loads its group, then makes the same call once on the real function', async t => {
  const boot = standIns(t, { 'fake/settings-1.js': defines('showEnhancedPanel'), 'fake/seerr-1.js': defines('jellyseerrMoreInfo.open', 'initializeJellyseerrScript') });
  await boot.booted();
  const JE = boot.plugin;
  assert.equal(JE.showEnhancedPanel.jeLazyGroup, 'settings');
  assert.equal(JE.jellyseerrMoreInfo.open.jeLazyGroup, 'seerr');
  // Stage 6 and the boot triggers left the stand-ins alone: nothing asked for their groups.
  assert.deepEqual(boot.asked, ['core,seerr-api']);
  assert.equal(JE.loader.state().settings, undefined);

  assert.equal(await JE.showEnhancedPanel('shortcuts', { focus: true }), 'result:showEnhancedPanel');
  assert.deepEqual(boot.asked.slice(1), ['tags,settings']);
  assert.deepEqual(plain(boot.calls.filter(call => call.path === 'showEnhancedPanel')), [{ path: 'showEnhancedPanel', args: ['shortcuts', { focus: true }] }]);
  assert.equal(JE.showEnhancedPanel.jeLazyGroup, undefined, 'the module replaced the stand-in');

  assert.equal(await JE.jellyseerrMoreInfo.open(42, 'movie'), 'result:jellyseerrMoreInfo.open');
  assert.equal(boot.asked.at(-1), 'seerr');
  assert.deepEqual(plain(boot.calls.filter(call => call.path === 'jellyseerrMoreInfo.open')), [{ path: 'jellyseerrMoreInfo.open', args: [42, 'movie'] }]);
  assert.equal(JE.jellyseerrMoreInfo.open.jeLazyGroup, undefined);
  // The group's own stage-6 entry ran once when it loaded, after its modules.
  assert.deepEqual(only(boot.log, 'init:initializeJellyseerrScript'), ['init:initializeJellyseerrScript']);
  assert.equal(boot.asked.length, 3, 'nothing else was asked for');
});

// Upstream a66d70c5: the Requests page's "Approve with options" opens the Seerr request dialog, from the seerr group.
test('the Seerr request dialog has a stand-in that loads the seerr group for the Requests page', async t => {
  const boot = standIns(t, { 'fake/seerr-1.js': defines('jellyseerrModal.ensureLoaded', 'initializeJellyseerrScript') });
  await boot.booted();
  const JE = boot.plugin;
  assert.equal(JE.jellyseerrModal.ensureLoaded.jeLazyGroup, 'seerr');
  assert.equal(JE.loader.state().seerr, undefined);
  assert.equal(await JE.jellyseerrModal.ensureLoaded(), 'result:jellyseerrModal.ensureLoaded');
  assert.equal(boot.asked.at(-1), 'seerr');
  assert.equal(JE.loader.state().seerr, 'ready');
  assert.equal(JE.jellyseerrModal.ensureLoaded.jeLazyGroup, undefined, 'the module replaced the stand-in');
});

// Upstream 0a221cbc: as the player's other keys.
test('the key for no subtitles, pressed while the player is still on its way, turns them off once it is there', async t => {
  const boot = bootLoader(t, { manifest: [...BOOT_MODULES, 'fake/player-1.js'], groups: [{ id: 'player', modules: ['fake/player-1.js'] }], modules: { 'fake/player-1.js': defines('turnSubtitlesOff') } });
  await boot.booted();
  assert.equal(boot.plugin.turnSubtitlesOff?.jeLazyGroup, 'player');
  assert.equal(await boot.plugin.turnSubtitlesOff(), 'result:turnSubtitlesOff');
  assert.deepEqual(plain(boot.calls.filter(call => call.path === 'turnSubtitlesOff')), [{ path: 'turnSubtitlesOff', args: [] }]);
});

test('a stand-in whose group does not define the function logs that it is not available', async t => {
  const boot = standIns(t, {}, { expectedConsoleErrors: [/'showEnhancedPanel' is not available \(component group 'settings' did not load\)/] });
  await boot.booted();
  assert.equal(await boot.plugin.showEnhancedPanel(), undefined);
  assert.equal(boot.plugin.loader.state().settings, 'ready');
});

test('a failed bundle request loads that batch\'s files one by one, in order, async=false', async t => {
  const boot = basic(t, { bundle: () => ({ fail: true }) });
  await boot.booted();
  const expected = [...BOOT_MODULES, 'fake/core-1.js', 'fake/tags-1.js', 'fake/tags-2.js', 'fake/hidden-content-1.js'];
  assert.deepEqual(boot.files.map(entry => entry.name), expected);
  assert.ok(boot.files.every(entry => entry.async === false));
  assert.deepEqual(modulesRun(boot.log), expected);
  assert.deepEqual(only(boot.log, 'init:'), ['init:initializeEnhancedScript', 'init:initializeQualityTags', 'init:tagPipeline.initialize', 'init:initializeHiddenContent']);
  assert.deepEqual(plain(boot.plugin.loader.state()), { core: 'ready', tags: 'ready', 'hidden-content': 'ready' });
});

test('a bundle that defines some of its groups loads only the missing groups\' files, keeping the run order', async t => {
  const boot = basic(t, { bundle: ids => (ids && ids.includes('tags') ? { define: ids.filter(id => id !== 'tags') } : undefined) });
  await boot.booted();
  assert.deepEqual(boot.files.map(entry => entry.name), ['fake/tags-1.js', 'fake/tags-2.js']);
  assert.deepEqual(modulesRun(boot.log), [...BOOT_MODULES, 'fake/core-1.js', 'fake/tags-1.js', 'fake/tags-2.js', 'fake/hidden-content-1.js']);
});

// The Jellyfin app for Samsung TVs that Apps2Samsung installs carries one copy of /bundle.js for every address of it, made
// when the app was installed, and none of the single files. A cache that ignores the query answers the same way.
for (const [label, copy] of [['the server\'s own version', BASIC_MANIFEST], ['an older version', BASIC_MANIFEST.filter(name => name !== 'fake/tags-2.js')]])
  test(`a whole bundle sent for a request of groups starts everything it holds, once (${label})`, async t => {
    const boot = basic(t, { bundle: () => ({ whole: copy }), file: () => 'error' });
    await boot.booted();
    assert.deepEqual(modulesRun(boot.log), copy, 'every module of the copy, in its order');
    assert.equal(boot.files.length, 0, 'no single file is asked for');
    assert.deepEqual(only(boot.log, 'init:').filter(entry => entry !== 'init:tagPipeline.initialize'),
      ['init:initializeEnhancedScript', 'init:initializeQualityTags', 'init:initializeReviewsScript', 'init:initializeHiddenContent'], 'the features of every group start, each under its condition');
    // What a page needs later is there already.
    const log = boot.log.length;
    assert.deepEqual(await boot.navigate('#/details?id=1'), []);
    await boot.plugin.loader.ensure(['details', 'reviews']);
    assert.equal(boot.requests.length, 1);
    assert.deepEqual(boot.log.slice(log), []);
  });

test('a whole bundle sent for groups asked for after core has run runs nothing twice: their own files load', async t => {
  const boot = basic(t, { bundle: ids => (ids?.includes('core') ? undefined : { whole: BASIC_MANIFEST }) });
  await boot.booted();
  await boot.navigate('#/details?id=1');
  assert.deepEqual(boot.files.map(file => file.name), ['fake/details-1.js', 'fake/reviews-1.js']);
  assert.equal(new Set(modulesRun(boot.log)).size, modulesRun(boot.log).length);
});

test('groups asked for while a request of core is under way are not run again when that brings everything', async t => {
  const slow = deferred();
  const boot = basic(t, { bundle: () => ({ whole: BASIC_MANIFEST, hold: slow.promise }), file: () => 'error' });
  await until(() => boot.requests.length === 1 && boot.plugin.loader.state().core === 'loading');
  const details = boot.plugin.loader.ensure(['details']);
  slow.resolve();
  await details;
  await boot.booted();
  assert.deepEqual(modulesRun(boot.log), BASIC_MANIFEST);
  assert.deepEqual(plain(boot.plugin.loader.state()), { core: 'ready' });
  assert.equal(boot.files.length, 0);
});

test('a lazy batch of which nothing arrives is forgotten, and asked for again after a pause, not on every trigger', async t => {
  let offline = true;
  const boot = basic(t, { expectedConsoleErrors: [/Failed to load script 'fake\/details-1\.js'/, /Failed to load script 'fake\/reviews-1\.js'/],
    bundle: ids => (offline && ids && ids.includes('details') ? { fail: true } : undefined),
    file: () => (offline ? 'error' : 'ok') });
  await boot.booted();
  await boot.navigate('#/details?id=1');
  assert.deepEqual(boot.files.map(entry => entry.name), ['fake/details-1.js', 'fake/reviews-1.js']);
  assert.equal(boot.plugin.loader.state().details, undefined);
  assert.equal(boot.plugin.loader.state().reviews, undefined);
  // Still unreachable as far as the loader knows: further page changes inside the pause ask for nothing,
  // so a server that is restarting is not sent a request per navigation or DOM change.
  offline = false;
  await boot.navigate('#/details?id=2');
  await boot.navigate('#/details?id=3');
  assert.deepEqual(boot.asked, ['core,tags,hidden-content', 'details,reviews']);
  assert.equal(boot.plugin.loader.state().details, undefined);
  // Once the pause is over, the next trigger asks again.
  const now = boot.window.Date.now;
  boot.window.Date.now = () => now() + 6000;
  t.after(() => { boot.window.Date.now = now; });
  await boot.navigate('#/details?id=4');
  assert.deepEqual(boot.asked, ['core,tags,hidden-content', 'details,reviews', 'details,reviews']);
  assert.equal(boot.plugin.loader.state().details, 'ready');
  assert.deepEqual(only(boot.log, 'init:initializeReviewsScript'), ['init:initializeReviewsScript']);
});

test('a group that keeps failing is retried on a timer with a growing pause, and loads without another trigger once it can', async t => {
  let offline = true;
  const boot = basic(t, { expectedConsoleErrors: [/Failed to load script 'fake\/details-1\.js'/, /Failed to load script 'fake\/reviews-1\.js'/],
    bundle: ids => (offline && ids && ids.includes('details') ? { fail: true } : undefined),
    file: () => (offline ? 'error' : 'ok') });
  await boot.booted();
  // Capture the loader's retry timers instead of waiting for them; every other timer runs as usual.
  const timers = [];
  const setTimeoutReal = boot.window.setTimeout;
  boot.window.setTimeout = (callback, delay, ...rest) => (delay >= 4000 ? timers.push({ callback, delay }) : setTimeoutReal(callback, delay, ...rest));
  const now = boot.window.Date.now;
  let clock = 0;
  boot.window.Date.now = () => now() + clock;
  t.after(() => { boot.window.setTimeout = setTimeoutReal; boot.window.Date.now = now; });
  const fire = async () => { const timer = timers.shift(); clock += timer.delay; timer.callback(); await boot.plugin.loader.settled(); await flush(boot.window); };

  await boot.navigate('#/details?id=1');
  assert.equal(timers.length, 1);
  assert.ok(timers[0].delay >= 5000 && timers[0].delay < 5200, `first pause ${timers[0].delay}`);
  await fire(); // still unreachable: fails again and schedules the next attempt itself, further away
  assert.deepEqual(boot.asked, ['core,tags,hidden-content', 'details,reviews', 'details,reviews']);
  assert.equal(timers.length, 1);
  assert.ok(timers[0].delay >= 10000 && timers[0].delay < 10200, `second pause ${timers[0].delay}`);
  offline = false;
  await fire(); // reachable again: no navigation or other trigger needed
  assert.equal(boot.plugin.loader.state().details, 'ready');
  assert.deepEqual(only(boot.log, 'init:initializeReviewsScript'), ['init:initializeReviewsScript']);
  assert.equal(timers.length, 0);
});

test('a failed group the page no longer needs is not retried', async t => {
  const boot = basic(t, { expectedConsoleErrors: [/Failed to load script 'fake\/details-1\.js'/, /Failed to load script 'fake\/reviews-1\.js'/],
    bundle: ids => (ids && ids.includes('details') ? { fail: true } : undefined), file: () => 'error' });
  await boot.booted();
  const timers = [];
  const setTimeoutReal = boot.window.setTimeout;
  boot.window.setTimeout = (callback, delay, ...rest) => (delay >= 4000 ? timers.push({ callback, delay }) : setTimeoutReal(callback, delay, ...rest));
  t.after(() => { boot.window.setTimeout = setTimeoutReal; });
  await boot.navigate('#/details?id=1');
  assert.equal(timers.length, 1);
  await boot.navigate('#/home');
  const now = boot.window.Date.now;
  boot.window.Date.now = () => now() + 6000;
  t.after(() => { boot.window.Date.now = now; });
  timers.shift().callback();
  await boot.plugin.loader.settled();
  await flush(boot.window);
  assert.deepEqual(boot.asked, ['core,tags,hidden-content', 'details,reviews']);
  assert.equal(timers.length, 0);
});

test('an explicit request for a group that failed to load does not wait for the pause', async t => {
  let offline = true;
  const boot = basic(t, { expectedConsoleErrors: [/Failed to load script 'fake\/details-1\.js'/, /Failed to load script 'fake\/reviews-1\.js'/],
    bundle: ids => (offline && ids && ids.includes('details') ? { fail: true } : undefined),
    file: () => (offline ? 'error' : 'ok') });
  await boot.booted();
  await boot.navigate('#/details?id=1');
  assert.equal(boot.plugin.loader.state().details, undefined);
  offline = false;
  await boot.plugin.loader.ensure(['details']);
  assert.equal(boot.plugin.loader.state().details, 'ready');
});

// A group that arrives by half. "awards" stands on "reviews"; "details" has nothing to do with either.
const HALF_GROUPS = [
  { id: 'details', modules: ['fake/details-1.js'] },
  { id: 'reviews', modules: ['fake/reviews-1.js', 'fake/reviews-2.js'] },
  { id: 'awards', after: ['reviews'], modules: ['fake/awards-1.js'] }
];
const half = (t, options) => bootLoader(t, { manifest: [...BOOT_MODULES, ...HALF_GROUPS.flatMap(group => group.modules)], groups: HALF_GROUPS,
  modules: { 'fake/reviews-1.js': defines('initializeReviewsScript'), 'fake/awards-1.js': defines('initializeAwardsScript') },
  publicConfig: { ShowReviews: true, ShowAwards: true }, expectedConsoleErrors: [/Failed to load script 'fake\/reviews-2\.js'/], ...options });

for (const answer of ['error', 503]) test(`a group one of whose files did not arrive (${answer}) does not run by half: it and what stands on it come whole with the next attempt`, async t => {
  let down = true;
  const boot = half(t, { bundle: ids => (down && ids.includes('details') ? { fail: true } : undefined), file: name => (down && name === 'fake/reviews-2.js' ? answer : 'ok') });
  await boot.booted();
  const before = boot.log.length;
  await boot.navigate('#/details?id=1');
  assert.deepEqual(boot.log.slice(before), ['fake/details-1.js'], 'what arrived whole and stands on nothing that is missing runs');
  assert.deepEqual(plain(boot.plugin.loader.state()), { core: 'ready', details: 'ready' });
  await boot.navigate('#/details?id=2');
  assert.equal(boot.asked.length, 2, 'the next page inside the pause asks for nothing');
  down = false;
  await boot.plugin.loader.ensure(['awards']); // Somebody opens it: at once.
  assert.equal(boot.asked.at(-1), 'reviews,awards');
  assert.deepEqual(boot.log.slice(before), ['fake/details-1.js', 'fake/reviews-1.js', 'fake/reviews-2.js', 'fake/awards-1.js', 'init:initializeReviewsScript', 'init:initializeAwardsScript'], 'in order, each once');
});

test('a group left at the start of the page comes by itself after the pause', async t => {
  let down = true;
  const boot = half(t, { url: 'http://jellyfin.test/web/index.html#/details?id=1', bundle: () => (down ? { fail: true } : undefined), file: name => (down && name === 'fake/reviews-2.js' ? 'error' : 'ok'),
    beforeLoader: window => { const wait = window.setTimeout.bind(window); window.setTimeout = (run, ms, ...rest) => wait(() => { if (ms >= 4000 && ms < 6000) { down = false; now += ms; } run(...rest); }, ms >= 4000 && ms < 6000 ? 0 : ms); const real = window.Date.now.bind(window.Date); let now = 0; window.Date.now = () => real() + now; } });
  await boot.booted();
  await until(() => boot.plugin.loader.state().awards === 'ready');
  assert.deepEqual(modulesRun(boot.log), [...BOOT_MODULES, 'fake/details-1.js', 'fake/reviews-1.js', 'fake/reviews-2.js', 'fake/awards-1.js']);
  assert.deepEqual(only(boot.log, 'init:'), ['init:initializeReviewsScript', 'init:initializeAwardsScript']);
});

test('a file that will not come does not hold its group back for ever: one the server does not have not at all, one that is kept out once', async t => {
  const without = ['fake/details-1.js', 'fake/reviews-1.js', 'fake/awards-1.js', 'init:initializeReviewsScript', 'init:initializeAwardsScript'];
  const gone = half(t, { bundle: ids => (ids.includes('details') ? { fail: true } : undefined), file: name => (name === 'fake/reviews-2.js' ? 404 : 'ok') });
  await gone.booted();
  let before = gone.log.length;
  await gone.navigate('#/details?id=1');
  assert.deepEqual(gone.log.slice(before), without);

  // A content blocker gives no answer, a filter in the network may send its own page with success.
  for (const answer of ['error', 'page']) {
    const blocked = half(t, { bundle: ids => (ids.includes('core') ? undefined : { fail: true }), file: name => (name === 'fake/reviews-2.js' ? answer : 'ok') });
    await blocked.booted();
    before = blocked.log.length;
    await blocked.navigate('#/details?id=1');
    assert.deepEqual(blocked.log.slice(before), ['fake/details-1.js']);
    await blocked.plugin.loader.ensure(['awards']);
    assert.deepEqual(blocked.log.slice(before), without);
  }
});

// What arrived before comes from the browser's cache, so other files that are there do not say that the server is back.
for (const [why, answer, itself = false] of [['it answers 503 as it starts', 503], ['nothing answers', 'error'], ['a proxy answers 404 in its place', 404], ['a proxy answers 404 in its place, and everything else with its own page', 404, 'page'], ['a proxy sends a web page in its place, with success', 'page']]) test(`a longer outage does not let a group run by half (${why})`, async t => {
  let down = true;
  const boot = half(t, { bundle: ids => (down && (ids.includes('details') || ids.includes('reviews')) ? { fail: true } : undefined), reachable: () => (down ? itself : true), file: name => (down && name === 'fake/reviews-2.js' ? answer : 'ok') });
  await boot.booted();
  const before = boot.log.length;
  await boot.navigate('#/details?id=1');
  for (let attempt = 0; attempt < 3; attempt++) await boot.plugin.loader.ensure(['awards']);
  assert.deepEqual(boot.log.slice(before), ['fake/details-1.js'], 'neither the second time nor later');
  assert.equal(boot.plugin.loader.state().reviews, undefined, 'and it can be asked for again');
  down = false;
  await boot.plugin.loader.ensure(['awards']);
  assert.deepEqual(boot.log.slice(before), ['fake/details-1.js', 'fake/reviews-1.js', 'fake/reviews-2.js', 'fake/awards-1.js', 'init:initializeReviewsScript', 'init:initializeAwardsScript']);
});

test('a web page that a proxy sent in place of a file, and the browser has kept, does not keep the group away', async t => {
  let down = true, kept = false;
  const boot = half(t, { publicConfig: {}, bundle: ids => (ids.includes('reviews') ? { fail: true } : undefined), reachable: () => (down ? 'page' : true), file: (name, past) => {
    if (name !== 'fake/reviews-2.js') return 'ok';
    if (down) kept = true;
    else if (past) kept = false;
    return kept ? 'page' : 'ok';
  } });
  await boot.booted();
  const before = boot.log.length;
  await boot.plugin.loader.ensure(['reviews']);
  assert.deepEqual(boot.log.slice(before), []);
  down = false;
  await boot.plugin.loader.ensure(['reviews']);
  assert.deepEqual(modulesRun(boot.log.slice(before)), ['fake/reviews-1.js', 'fake/reviews-2.js']);
});

// It answers an address of the old build with success and a stand-in; what had arrived before is still in the browser's cache.
for (const [what, answer, later = answer] of [['the bundle and the files', { other: true }], ['the files, the bundle fails', { fail: true }], ['all but a later part, which the browser had kept', { other: true }, {}]]) test(`a server that comes back with an update does not let a group run by half (stand-ins for ${what})`, async t => {
  let server = 'down';
  const boot = half(t, { publicConfig: {}, bundle: ids => (ids.includes('core') ? undefined : server === 'down' ? { fail: true } : ids.includes('reviews') ? answer : later), file: name => (name !== 'fake/reviews-2.js' ? 'ok' : server === 'down' ? 503 : 'other') });
  await boot.booted();
  const before = boot.log.length;
  await boot.plugin.loader.ensure(['reviews']);
  server = 'updated';
  await boot.plugin.loader.ensure(['reviews']);
  assert.deepEqual(boot.log.slice(before), [], 'nothing that is left of the old build runs');
  assert.equal(boot.plugin.loader.state().reviews, 'ready', 'asking again would not help: only a new page does');
  assert.equal(boot.window.__JE_OTHER_BUILD, '1.2.4', 'and what brings that has run');
  const asked = boot.fetched.length;
  await boot.plugin.loader.ensure(['awards']);
  assert.deepEqual([boot.log.slice(before), boot.fetched.length], [[], asked], 'nor does a part that is asked for later');
});

test('a group whose own request arrives does not run while one it stands on was left', async t => {
  let down = true;
  const answered = Promise.withResolvers();
  const boot = half(t, { publicConfig: {}, bundle: ids => (ids.includes('reviews') && down ? { fail: true, hold: answered.promise } : undefined), file: name => (down && name === 'fake/reviews-2.js' ? 503 : 'ok') });
  await boot.booted();
  const before = boot.log.length;
  const first = boot.plugin.loader.ensure(['reviews']), second = boot.plugin.loader.ensure(['awards']);
  answered.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(boot.asked.slice(-2), ['reviews', 'awards'], 'asked for one after the other');
  assert.deepEqual(boot.log.slice(before), [], 'it would run into what is missing, and count as loaded');
  assert.deepEqual(plain(boot.plugin.loader.state()), { core: 'ready' });
  down = false;
  await boot.plugin.loader.ensure(['awards']);
  assert.deepEqual(modulesRun(boot.log.slice(before)), ['fake/reviews-1.js', 'fake/reviews-2.js', 'fake/awards-1.js']);
});

test('boot asks again, with a growing pause, while nothing of core can be fetched, then loads every boot group once', async t => {
  let down = true;
  const boot = basic(t, { expectedConsoleErrors: [/Failed to load script '(core|enhanced|fake)\//],
    bundle: () => (down ? { fail: true } : undefined), file: () => (down ? 'error' : 'ok') });
  const pauses = [], wait = boot.window.setTimeout.bind(boot.window);
  boot.window.setTimeout = (run, ms, ...rest) => (ms >= 1000 && ms <= 60_000 ? (pauses.push(ms), wait(run, 0, ...rest)) : wait(run, ms, ...rest));
  await until(() => pauses.length === 3, 'boot did not ask again');
  assert.deepEqual(modulesRun(boot.log), []);
  down = false;
  await boot.booted();
  assert.ok(pauses[0] < pauses[1] && pauses[1] < pauses[2], `the pause grows: ${pauses}`);
  assert.deepEqual([...new Set(boot.asked)], ['core,tags,hidden-content'], 'each time for the whole boot plan');
  assert.deepEqual(modulesRun(boot.log), [...BOOT_MODULES, 'fake/core-1.js', 'fake/tags-1.js', 'fake/tags-2.js', 'fake/hidden-content-1.js']);
  assert.deepEqual(only(boot.log, 'init:'), ['init:initializeEnhancedScript', 'init:initializeQualityTags', 'init:tagPipeline.initialize', 'init:initializeHiddenContent']);
  assert.deepEqual(plain(boot.plugin.loader.state()), { core: 'ready', tags: 'ready', 'hidden-content': 'ready' });
});

// The browser says of such a page that the script has loaded, and may keep it for the address.
test('a web page that a proxy sends in place of core is not taken for it: boot asks again, past what the browser has kept', async t => {
  let down = true, kept = false;
  const boot = basic(t, { expectedConsoleErrors: [/Failed to load script '(core|enhanced|fake)\/.* a web page came in its place/], file: () => (kept ? 'page' : 'ok'), bundle: (ids, index, past) => {
    if (down) kept = true;
    else if (past) kept = false;
    return kept ? { define: [] } : undefined;
  } });
  const pauses = [], wait = boot.window.setTimeout.bind(boot.window);
  boot.window.setTimeout = (run, ms, ...rest) => (ms >= 1000 && ms <= 60_000 ? (pauses.push(ms), wait(run, 0, ...rest)) : wait(run, ms, ...rest));
  await until(() => pauses.length === 2, 'boot did not ask again');
  assert.deepEqual(boot.log, [], 'nothing of the features starts without core');
  down = false;
  await boot.booted();
  assert.deepEqual(modulesRun(boot.log), [...BOOT_MODULES, 'fake/core-1.js', 'fake/tags-1.js', 'fake/tags-2.js', 'fake/hidden-content-1.js']);
  assert.deepEqual(only(boot.log, 'init:'), ['init:initializeEnhancedScript', 'init:initializeQualityTags', 'init:tagPipeline.initialize', 'init:initializeHiddenContent']);
  assert.deepEqual(plain(boot.plugin.loader.state()), { core: 'ready', tags: 'ready', 'hidden-content': 'ready' });
});

test('a web page the browser has kept for a part of JE costs one more question, not every file by itself', async t => {
  let kept = true;
  const asked = [];
  const boot = basic(t, { bundle: (ids, index, past) => {
    if (!ids.includes('details')) return undefined;
    asked.push(past ? 'past the kept copy' : 'script');
    if (past) kept = false;
    return kept ? { define: [] } : undefined;
  } });
  await boot.booted();
  await boot.navigate('#/details?id=1');
  assert.deepEqual(asked, ['script', 'past the kept copy', 'script']);
  assert.equal(boot.files.length, 0);
  assert.equal(boot.plugin.loader.state().details, 'ready');
});

// 'refused': the proxy sent the page with "nosniff", so the browser does not run it and says that the script failed.
for (const page of ['page', 'refused']) test(`a web page in place of the first scripts is asked past too (${page}): JE has its splash screen and its words, takes the bootstrap, and not every file by itself`, async t => {
  const kept = new Set(['others/splashscreen.js', 'enhanced/translations.js', 'contracts/bootstrap.js', 'bundle']);
  const boot = basic(t, { real: [...BOOT_MODULES, 'others/splashscreen.js'], translations: { hello: 'Good day' }, first: (name, past) => { if (past) kept.delete(name); return kept.has(name) ? page : undefined; },
    bundle: (ids, index, past) => { if (past) kept.delete('bundle'); return !kept.has('bundle') ? undefined : page === 'page' ? { define: [] } : { fail: true }; } });
  await boot.booted();
  assert.deepEqual([...kept], []);
  assert.equal(typeof boot.plugin.initializeSplashScreen, 'function');
  assert.equal(boot.files.length, 0);
  assert.equal(boot.plugin.t('hello'), 'Good day');
  assert.deepEqual(boot.hostRequests.filter(path => path !== 'user' && !/\/(bootstrap|live)$/.test(path)), [], 'nothing is asked for one by one');
});

test('while the proxy still sends its page, JE\'s words are asked for again with the next try of the start', async t => {
  let down = true;
  const boot = basic(t, { translations: { hello: 'Good day' }, first: name => (down && name === 'enhanced/translations.js' ? 'page' : undefined), expectedConsoleErrors: [/Failed to load translations module/, /Failed to fetch (public config|version)/],
    ajax: path => { if (down) throw new Error('503'); return path.endsWith('/live') ? 0 : bootstrapFixture({ UserId: USER_A, Version: '1.2.3', PublicConfig: { HiddenContentEnabled: true }, ComponentScripts: BASIC_MANIFEST, ComponentGroups: BASIC_GROUPS.map(({ id, modules }) => ({ id, after: [], modules })) }); } });
  const wait = boot.window.setTimeout.bind(boot.window);
  let pauses = 0;
  boot.window.setTimeout = (run, ms, ...rest) => wait(run, ms >= 1000 && ms <= 60_000 && (down = ++pauses < 2, true) ? 0 : ms, ...rest);
  await boot.booted();
  assert.ok(pauses >= 2);
  assert.equal(boot.plugin.t('hello'), 'Good day');
});

// The scripts of the start may be in the browser's cache while the server is down; the words are kept for a day only.
for (const [when, pauses, code] of [['at once', 0, 'cached'], ['after two pauses, with the code in the browser\'s cache', 2, 'cached'], ['after two pauses, with the code kept away too', 2, 'page']]) test(`an outage that begins after the bootstrap leaves JE its words: nothing is drawn before they are there, no name of a tab on Home either (back ${when})`, async t => {
  let down = true, asked = 0, waited = 0;
  const drawn = [], blocked = () => down && code === 'page';
  const boot = basic(t, { translations: { hello: 'Good day', hidden_content_manage_title: 'Hidden titles' }, publicConfig: { HiddenContentEnabled: true, HiddenContentUseNativeTab: true },
    expectedConsoleErrors: [/Failed to load translations module/], reachable: () => !down,
    first: (name, past) => { if (name !== 'enhanced/translations.js') return undefined; if (!past && !pauses && ++asked > 2) down = false; return down ? 'page' : undefined; },
    bundle: () => (blocked() ? { define: [] } : undefined), file: () => (blocked() ? 'page' : 'ok'),
    modules: { ...BASIC_MODULES, 'fake/core-1.js': JE => { JE.nativeTabs = { register: (_id, title) => drawn.push(title) }; JE.initializeEnhancedScript = () => { drawn.push(JE.t('hello')); }; } } });
  const wait = boot.window.setTimeout.bind(boot.window);
  boot.window.setTimeout = (run, ms, ...rest) => { if (ms < 1000 || ms > 60_000) return wait(run, ms, ...rest); if (++waited >= pauses) down = false; return wait(run, 0, ...rest); };
  await boot.booted();
  assert.deepEqual(drawn, ['Hidden titles', 'Good day']);
  assert.ok(waited >= pauses);
});

test('a server that answers and has no words for JE does not keep JE away', async t => {
  const boot = basic(t, { first: name => (name === 'enhanced/translations.js' ? 'refused' : undefined), expectedConsoleErrors: [/Failed to load translations module/] });
  await boot.booted();
  assert.equal(boot.plugin.initialized, true);
});

test('a server that is back before the last of core\'s files: the first ones are asked for once more, past what the browser has kept', async t => {
  const asked = {}, first = BOOT_MODULES.slice(0, 2);
  const boot = basic(t, { expectedConsoleErrors: [/Failed to load script 'core\/(navigation|session)\.js/], bundle: () => ({ define: [] }), file: (name, past) => {
    if (!first.includes(name)) return 'ok';
    if (past) asked[name] = (asked[name] ?? 0) + 1; // The server is back for the second time.
    return asked[name] > 1 ? 'ok' : 'page';
  } });
  await boot.booted();
  assert.deepEqual(modulesRun(boot.log), [...BOOT_MODULES, 'fake/core-1.js', 'fake/tags-1.js', 'fake/tags-2.js', 'fake/hidden-content-1.js']);
  assert.deepEqual(asked, Object.fromEntries(first.map(name => [name, 2])));
});

test('a server that comes back while core\'s files are asked for one by one: nothing of core runs before all of it is there', async t => {
  let round = 0;
  const boot = basic(t, { expectedConsoleErrors: [/Failed to load script 'core\/(navigation|session)\.js/], bundle: () => (round < 1 ? { define: [] } : undefined), reachable: () => round > 0, file: name => (round < 1 && BOOT_MODULES.indexOf(name) < 2 && BOOT_MODULES.includes(name) ? 'page' : 'ok') });
  const wait = boot.window.setTimeout.bind(boot.window);
  let ran = null;
  boot.window.setTimeout = (run, ms, ...rest) => { if (ms < 1000 || ms > 60_000) return wait(run, ms, ...rest); ran ??= [...boot.log]; round++; return wait(run, 0, ...rest); };
  await boot.booted();
  assert.deepEqual(ran, [], 'the later files were real, but not what they stand on');
  assert.deepEqual(modulesRun(boot.log), [...BOOT_MODULES, 'fake/core-1.js', 'fake/tags-1.js', 'fake/tags-2.js', 'fake/hidden-content-1.js'], 'each once');
});

test('a kept web page in place of the whole bundle, without any groups, is asked past as well', async t => {
  let kept = true;
  const boot = basic(t, { groups: undefined, bundle: (ids, index, past) => { if (past) kept = false; return kept ? { whole: [] } : undefined; } });
  await boot.booted();
  assert.equal(boot.files.length, 0);
  assert.deepEqual(modulesRun(boot.log), BASIC_MANIFEST);
});

test('a boot that got only some of core\'s files goes on with those and runs none of them twice', async t => {
  const boot = basic(t, { expectedConsoleErrors: [/Failed to load script 'fake\/core-1\.js/], bundle: () => ({ fail: true }), file: name => (name === 'fake/core-1.js' ? 'error' : 'ok') });
  await boot.booted();
  assert.equal(boot.asked.length, 2, 'the bundle that failed ahead of the boot is asked for once more');
  assert.deepEqual(modulesRun(boot.log), [...BOOT_MODULES, 'fake/tags-1.js', 'fake/tags-2.js', 'fake/hidden-content-1.js']);
});

test('dev mode never asks for a bundle: the needed groups\' files load at boot, a lazy group\'s on demand', async t => {
  const boot = basic(t, { dev: true });
  await boot.booted();
  assert.equal(boot.scripts.some(script => script.src.includes('/bundle.js')), false);
  assert.deepEqual(boot.files.map(entry => entry.name), [...BOOT_MODULES, 'fake/core-1.js', 'fake/tags-1.js', 'fake/tags-2.js', 'fake/hidden-content-1.js']);
  await boot.navigate('#/details?id=1');
  assert.deepEqual(boot.files.slice(-2).map(entry => entry.name), ['fake/details-1.js', 'fake/reviews-1.js']);
  assert.ok(boot.files.every(entry => entry.async === false));
  assert.equal(boot.requests.length, 0);
  assert.deepEqual(only(boot.log, 'init:initializeReviewsScript'), ['init:initializeReviewsScript']);
});

// Without a usable groups file the loader is the single bundle loader it replaced.
const WHOLE_MODULES = { ...BASIC_MODULES, 'fake/details-1.js': defines('showEnhancedPanel') };
function assertWholeBundle(boot) {
  assert.deepEqual(boot.asked, ['whole']);
  assert.match(boot.requests[0].url, /\/JellyfinEnhanced\/bundle\.js\?v=1\.2\.3-build123$/);
  assert.deepEqual(modulesRun(boot.log), BASIC_MANIFEST);
  // Every initializer is "core" now: Reviews runs on Home as it always did.
  assert.deepEqual(only(boot.log, 'init:'), ['init:initializeEnhancedScript', 'init:initializeQualityTags', 'init:initializeReviewsScript', 'init:tagPipeline.initialize', 'init:initializeHiddenContent']);
  assert.deepEqual(plain(boot.plugin.loader.state()), { core: 'ready' });
  assert.equal(boot.plugin.showEnhancedPanel.jeLazyGroup, undefined, 'no stand-ins: every module has run');
  assert.equal(boot.window.__JE_BUNDLE_MODULES, undefined);
  assert.equal(boot.window.__JE_BUNDLE_PROGRESS, BASIC_MANIFEST.length);
}
const MALFORMED = {
  'no ComponentGroups': undefined,
  'a repeated group id': [{ id: 'tags', modules: ['fake/tags-1.js'] }, { id: 'tags', modules: ['fake/tags-2.js'] }],
  'a module the manifest lacks': [{ id: 'tags', modules: ['fake/tags-1.js', 'fake/missing.js'] }],
  'an "after" naming a later group': [{ id: 'reviews', after: ['tags'], modules: ['fake/reviews-1.js'] }, { id: 'tags', modules: ['fake/tags-1.js'] }]
};
for (const [label, groups] of Object.entries(MALFORMED)) test(`a bootstrap with ${label} loads the whole manifest as one bundle`, async t => {
  const boot = basic(t, { groups, modules: WHOLE_MODULES });
  await boot.booted();
  assertWholeBundle(boot);
  await boot.navigate('#/details?id=1');
  assert.equal(boot.requests.length, 1, 'nothing further is ever asked for');
});

for (const groupsFile of ['fails', 'answers']) test(`without a bootstrap, a groups file that ${groupsFile} decides between the whole bundle and groups`, async t => {
  // This tree's per-endpoint fallback: the settings come as a revisioned document, the bookmarks as theirs.
  const settings = contractValue('RevisionedSettingsResponse', { Revision: 'fallback-r1', Settings: { IsAdmin: false, QualityTagsEnabled: true } });
  const boot = basic(t, { modules: WHOLE_MODULES, ajax: async path => {
    if (path.endsWith('/bootstrap')) throw new Error('bootstrap down');
    if (path.endsWith('/public-config')) return { HiddenContentEnabled: true, ShowReviews: true };
    if (path.endsWith('/version')) return '1.2.3';
    if (path.endsWith('/private-config')) return {};
    if (path === '/Plugins') return [];
    if (path.endsWith('/settings-document')) return settings;
    if (path.includes(`/user-settings/${USER_A}/`)) return {};
    if (path.endsWith('/component-scripts.json')) return BASIC_MANIFEST;
    if (path.endsWith('/component-groups.json')) { if (groupsFile === 'fails') throw new Error('offline'); return { groups: BASIC_GROUPS }; }
    throw new Error(`Unexpected endpoint ${path}`);
  } });
  await boot.booted();
  if (groupsFile === 'fails') assertWholeBundle(boot);
  else assert.deepEqual(boot.asked, ['core,tags,hidden-content']);
});

// User switch: the incoming user's settings are asked again.
const switching = (t, options) => bootLoader(t, { manifest: [...BOOT_MODULES, 'fake/tags-1.js', 'fake/tags-2.js'],
  groups: [{ id: 'tags', modules: ['fake/tags-1.js', 'fake/tags-2.js'] }], modules: BASIC_MODULES,
  userSettings: id => (id === 'user-b' ? { QualityTagsEnabled: true } : {}), ...options });
const dataLoaded = boot => new Promise(resolve => boot.document.addEventListener('je:user-data-loaded', event => {
  boot.log.push(`user-data-loaded:${nameOf(event.detail.userId)}`); resolve(nameOf(event.detail.userId));
}));

test('after a user switch the incoming user\'s groups load, and initialize, before the tag re-initialization runs', async t => {
  const boot = switching(t);
  await boot.booted();
  assert.deepEqual(boot.asked, ['core']);
  const before = boot.log.length;
  const loaded = dataLoaded(boot);
  boot.switchUser('user-b');
  assert.equal(await loaded, 'user-b');
  assert.deepEqual(boot.asked, ['core', 'tags']);
  // Modules, then the group's stage 6 (quality tags, then the pipeline). The switch's re-initialization list is
  // skipped for a tags group that has only just started with this user's settings: a renderer is not started twice.
  assert.deepEqual(boot.log.slice(before), ['fake/tags-1.js', 'fake/tags-2.js', 'init:initializeQualityTags', 'init:tagPipeline.initialize',
    'user-data-loaded:user-b']);
});

test('a user switch with the tags group already loaded restarts the incoming user\'s tag types once', async t => {
  const kinds = ['Quality', 'Genre', 'Rating', 'AgeRating', 'Status', 'Awards', 'Custom', 'Language', 'Logo'], starts = kinds.map(kind => `initialize${kind}Tags`);
  const boot = switching(t, { publicConfig: { TagStyleWebActive: true, AwardsTagsEnabled: true }, userSettings: id => Object.fromEntries(kinds.map(kind => [`${kind}TagsEnabled`, id !== 'user-b' || kind !== 'Genre'])),
    modules: { ...BASIC_MODULES, 'fake/tags-1.js': defines(...starts, 'initializeTagStyles') } });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,tags']);
  const before = boot.log.length;
  const loaded = dataLoaded(boot);
  boot.switchUser('user-b');
  assert.equal(await loaded, 'user-b');
  // Nothing new to load; the re-initialization list restarts the renderer with user B's settings, as it always has.
  assert.deepEqual(boot.asked, ['core,tags']);
  assert.deepEqual(boot.log.slice(before), [...starts.filter(start => start !== 'initializeGenreTags').map(start => `init:${start}`), 'user-data-loaded:user-b']);
});

test('a feature that throws as a switched-in user\'s starts takes neither the next nor the user\'s data with it', async t => {
  const boot = switching(t, { userSettings: () => ({ QualityTagsEnabled: true, GenreTagsEnabled: true }),
    modules: { ...BASIC_MODULES, 'fake/tags-1.js': broken(BASIC_MODULES['fake/tags-1.js'], 'initializeQualityTags', 'initializePauseScreen') },
    expectedConsoleErrors: [/initializeQualityTags.*is broken/, /initializePauseScreen.*is broken/] });
  await boot.booted();
  const before = boot.log.length, loaded = dataLoaded(boot);
  boot.switchUser('user-b');
  assert.equal(await loaded, 'user-b');
  assert.deepEqual(boot.log.slice(before), ['threw:initializeQualityTags', 'init:initializeGenreTags', 'threw:initializePauseScreen', 'user-data-loaded:user-b']);
});

test('a user switch starts the pause screen again with the incoming user\'s settings, once', async t => {
  for (const loadedBefore of [true, false]) {
    const boot = bootLoader(t, { manifest: [...BOOT_MODULES, 'fake/player-1.js'], groups: [{ id: 'player', modules: ['fake/player-1.js'] }],
      modules: { ...BASIC_MODULES, 'fake/player-1.js': defines('initializePauseScreen') } });
    await boot.booted();
    if (loadedBefore) await boot.plugin.loader.ensure(['player']);
    const before = boot.log.length, loaded = dataLoaded(boot);
    boot.switchUser('user-b');
    assert.equal(await loaded, 'user-b');
    assert.deepEqual(boot.log.slice(before), [...(loadedBefore ? ['init:initializePauseScreen'] : []), 'user-data-loaded:user-b']);
  }
});

for (const incomingTags of [false, true]) test(`a second switch while the first user's groups load initializes nothing for the stale user (next user's tags ${incomingTags ? 'on' : 'off'})`, async t => {
  const slow = deferred();
  const boot = switching(t, { bundle: ids => (ids && ids.includes('tags') ? { hold: slow.promise } : undefined),
    userSettings: id => (id === 'user-b' || (id === 'user-c' && incomingTags) ? { QualityTagsEnabled: true } : {}) });
  await boot.booted();
  const before = boot.log.length;
  const loaded = dataLoaded(boot);
  boot.switchUser('user-b');
  await until(() => boot.requests.length === 2);
  boot.switchUser('user-c');
  await until(() => boot.plugin.currentSettings && boot.plugin.currentSettings.qualityTagsEnabled === incomingTags);
  slow.resolve();
  assert.equal(await loaded, 'user-c');
  await boot.plugin.loader.settled();
  await flush(boot.window);
  // The tags group still loads (user B asked for it) and initializes with user C's settings; user B's
  // re-initialization list and "data loaded" never run, and user C's tags start exactly once.
  assert.deepEqual(boot.log.slice(before), ['fake/tags-1.js', 'fake/tags-2.js',
    ...(incomingTags ? ['init:initializeQualityTags'] : []), 'init:tagPipeline.initialize', 'user-data-loaded:user-c']);
});

test('the first plan reads the saved settings before JE.loadSettings exists', async t => {
  // In this tree the server resolves a setting the user never saved to the administrator's default, so the
  // settings document always says; the administrator's default is read here only when that document could not
  // be loaded (null).
  for (const [saved, admin, expected] of [[true, false, 'core,tags'], [false, true, 'core'], [undefined, true, 'core,tags']]) {
    const boot = switching(t, { userSettings: saved === undefined ? null : { QualityTagsEnabled: saved }, publicConfig: { QualityTagsEnabled: admin } });
    await boot.booted();
    assert.equal(boot.asked[0], expected, `saved ${saved}, admin default ${admin}`);
    assert.equal(boot.requests[0].currentSettings, undefined);
    assert.match(String(boot.requests[0].loadSettings), /called before config\.js loaded/, 'asked before enhanced/config.js ran');
    assert.equal(boot.requests.length, 1);
  }
});

test('a boot batch of several groups runs as one paced list: one wait for idle time, not one per group', async t => {
  // Each wait for idle time can take up to 100 ms on a busy page. Waiting once per group spread a twenty-group
  // boot over a second or more, so modules that start work as they load finished before stage 6 had started
  // the features they consult (Seerr cards drawn before Hidden Content existed).
  let idleWaits = 0;
  const boot = basic(t, { url: 'http://jellyfin.test/web/index.html#/details?id=1' });
  // The loader's clock stands still, so only the waits the loader plans are counted. On the wall clock a cold or
  // loaded run spends the 10 ms run budget inside enhanced/config.js, and the slice waits for idle time once more.
  boot.window.performance.now = () => 0;
  // Wrapped before the loader's first wait (it is still waiting for the bootstrap answer).
  const idle = boot.window.requestIdleCallback;
  boot.window.requestIdleCallback = (callback, options) => { idleWaits++; return idle(callback, options); };
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,tags,details,reviews,hidden-content']);
  // Before the modules run. The request does not wait: it is made as soon as the bootstrap says which groups.
  assert.equal(idleWaits, 1);
});

test('groups loaded for a page the user went to run in idle time; a group asked for directly does not wait for it', async t => {
  const boot = basic(t);
  await boot.booted();
  // The loader's clock stands still, as above: a spent run budget between the page's modules is not a planned wait.
  boot.window.performance.now = () => 0;
  let idleWaits = 0;
  const idle = boot.window.requestIdleCallback;
  boot.window.requestIdleCallback = (callback, options) => { idleWaits++; return idle(callback, options); };
  // Navigation: requested at once (no wait before the request), run in idle time so the new view is drawn first.
  await boot.navigate('#/details?id=1');
  assert.deepEqual(boot.asked, ['core,tags,hidden-content', 'details,reviews']);
  assert.equal(idleWaits, 1);
  await boot.navigate('#/home');
  // Asked for directly (what a stand-in export does): no idle wait at all.
  idleWaits = 0;
  const direct = bootLoader(t, { manifest: BASIC_MANIFEST, groups: BASIC_GROUPS, modules: BASIC_MODULES });
  await direct.booted();
  const directIdle = direct.window.requestIdleCallback;
  let directWaits = 0;
  direct.window.requestIdleCallback = (callback, options) => { directWaits++; return directIdle(callback, options); };
  await direct.plugin.loader.ensure(['details']);
  assert.equal(direct.plugin.loader.state().details, 'ready');
  assert.equal(directWaits, 0);
});

test('an address that becomes a details page while boot is under way: the boot features start before that page\'s groups are fetched', async t => {
  // A sign-in redirect lands on its page after the loader has made its first plan. Hidden Content (and Spoiler
  // Guard) must be running before the page's own groups, whose modules start rendering as they load, arrive.
  const boot = basic(t, { bundle: (ids, index) => { if (index === 0) boot.window.location.hash = '#/details?id=1'; } });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,tags,hidden-content', 'details,reviews']);
  assert.ok(boot.log.indexOf('init:initializeHiddenContent') >= 0);
  assert.ok(boot.log.indexOf('init:initializeHiddenContent') < boot.log.indexOf('fake/details-1.js'), 'Hidden Content starts before the details groups run');
  assert.deepEqual(only(boot.log, 'init:initializeReviewsScript'), ['init:initializeReviewsScript']);
  assert.equal(boot.plugin.initialized, true);
});

test('the plan is made again once settings resolve: a group only the resolved settings need loads after the boot features start, before JE.initialized', async t => {
  // The user changes as the first batch starts to run (before session.js exists), so the boot reloads
  // user B's documents and resolves their settings; only then do the tags turn out to be needed.
  const boot = switching(t, { manifest: [...BOOT_MODULES, 'fake/core-1.js', 'fake/tags-1.js', 'fake/tags-2.js'],
    modules: { ...BASIC_MODULES, 'core/navigation.js': () => boot.setUser('user-b'), 'fake/tags-1.js': (JE, run) => {
      defines('initializeGenreTags')(JE, run);
      JE.initializeQualityTags = () => run.log.push(`init:initializeQualityTags initialized=${JE.initialized}`);
    } } });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core', 'tags']);
  assert.equal(boot.requests[1].currentSettings.qualityTagsEnabled, true);
  // The boot groups' features start first (Hidden Content and Spoiler Guard must not wait on a second download);
  // the added group then loads and starts as its own batch, and only then is boot reported complete.
  assert.ok(boot.log.indexOf('init:initializeEnhancedScript') < boot.log.indexOf('fake/tags-1.js'));
  assert.deepEqual(boot.log.slice(boot.log.indexOf('fake/tags-1.js')), ['fake/tags-1.js', 'fake/tags-2.js',
    'init:initializeQualityTags initialized=undefined', 'init:tagPipeline.initialize']);
});

// JE's own Home tabs.
const PAGE_GROUPS = ['hidden-content-page', 'catchup', 'recommendations', 'requests-page', 'calendar-page', 'activity-page', 'leavingsoon-page', 'bookmarks-library'];
const PAGE_FLAGS = { HiddenContent: 'HiddenContentEnabled', CatchUp: 'CatchUpEnabled', Recommendations: 'RecommendationsPageEnabled', Downloads: 'DownloadsPageEnabled',
  Calendar: 'CalendarPageEnabled', ActivityFeed: 'ActivityFeedEnabled', LeavingSoonPage: 'LeavingSoonPageEnabled', Bookmarks: 'BookmarksEnabled' };
const TABBED_CONFIG = Object.fromEntries(Object.entries(PAGE_FLAGS).flatMap(([delivery, flag]) => [[flag, true], [`${delivery}UseNativeTab`, true]]));
const TAB_TITLES = { hidden_content_manage_title: 'Versteckt', catchup_title: 'Nachholen', recommendations_title: 'Empfehlungen', requests_requests: 'Anfragen',
  calendar_title: 'Kalender', activity_title: 'Aktivität', leavingsoon_title: 'Bald weg', bookmarks_library_title: 'Lesezeichen' };
const TAB_MANIFEST = [...TAB_MODULES, 'fake/tags-1.js', ...PAGE_GROUPS.map(id => `fake/${id}-1.js`)];
const TAB_GROUPS = [{ id: 'tags', modules: ['fake/tags-1.js'] }, ...PAGE_GROUPS.map(id => ({ id, modules: [`fake/${id}-1.js`] }))];
const tabbed = (t, options = {}) => bootLoader(t, { manifest: TAB_MANIFEST, groups: TAB_GROUPS, real: TAB_MODULES, translations: TAB_TITLES,
  publicConfig: TABBED_CONFIG, userSettings: { QualityTagsEnabled: true }, ...options });

/** What one registration puts in a tab: [id, title, placeholder class, icon]. */
function describeRegistration([id, title, render, icon], document) {
  const panel = document.createElement('div');
  render(panel);
  return [id, title, panel.firstElementChild?.className, icon];
}

/** The tabs the real pages' own modules register, with the same config and translations. */
async function pageModuleRegistrations(t) {
  const registered = [];
  // (calendarPage: this tree's Calendar tab module registers its tab once the Calendar page's facade exists.)
  const h = createHarness({ JE: { pluginConfig: { ...TABBED_CONFIG }, t: key => TAB_TITLES[key] || key, userConfig: {}, bookmarks: {}, calendarPage: {},
    nativeTabs: { register: (...args) => registered.push(args) },
    helpers: { observeTabContainers: () => ({ teardown() {} }), isActiveTabContainer: () => false },
    core: { navigation: { onNavigate: () => () => {}, onViewPage: () => () => {} }, lifecycle: { register: () => ({ track: value => value, addListener() {}, teardown() {} }) } },
    internals: { bookmarksLibrary: { isPluginPagesActive: () => false, hookViewEvents() {}, renderIfSectionExists() {} } } } });
  t.after(() => h.close());
  // In the order the single bundle runs them, which is the order their tabs appear in when there is no groups file.
  const tabs = ['enhanced/hiddencontent/hidden-content-custom-tab.js', 'enhanced/catchup/catchup-custom-tab.js', 'jellyseerr/recommendations/recommendations-custom-tab.js',
    'arr/requests/requests-custom-tab.js', 'arr/calendar/calendar-custom-tab.js', 'extras/activity-custom-tab.js', 'extras/leavingsoon-custom-tab.js'];
  // The Bookmarks library's last module refuses to start without the library modules before it.
  for (const file of manifestModules().filter(path => tabs.includes(path) || path.startsWith('enhanced/bookmarks/bookmarks-library-'))) h.load(file);
  // The Bookmarks library registers from its readiness timer.
  await until(() => registered.length === 8, 'the page modules did not register their eight tabs');
  return registered.map(args => describeRegistration(args, h.document));
}

test('the loader registers the eight Home tabs right after core, in the single bundle\'s order, exactly as the pages\' own modules do', async t => {
  const boot = tabbed(t);
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,tags'], 'no page is loaded for its tab alone');
  const tabs = ['hidden-content', 'catchup', 'recommendations', 'requests', 'calendar', 'activity', 'leavingsoon', 'bookmarks'];
  assert.deepEqual(boot.log.filter(entry => entry.endsWith('.js') || entry.startsWith('tab:')),
    [...TAB_MODULES, ...tabs.map(id => `tab:${id}`), 'fake/tags-1.js']);
  const ours = boot.registrations.map(args => describeRegistration(args, boot.document));
  assert.deepEqual(ours, await pageModuleRegistrations(t));
  assert.equal(ours.find(([id]) => id === 'bookmarks')[1], 'Lesezeichen', 'upstream 79b9f611: the Bookmarks tab takes its translated title');
  assert.deepEqual(plain(boot.plugin.loader.catalog().pages.map(page => page.tab[0])), tabs);
  // With no poster tag type on, nothing but core is asked for: the eight tabs are registered all the same.
  const tagless = tabbed(t, { userSettings: {} });
  await tagless.booted();
  assert.deepEqual(tagless.asked, ['core']);
  assert.deepEqual(tagless.log.filter(entry => entry.startsWith('tab:')), tabs.map(id => `tab:${id}`));
});

test('a page loads when the Home tab holding its placeholder becomes the active one', async t => {
  const boot = tabbed(t);
  await boot.booted();
  const page = boot.document.createElement('div');
  page.className = 'page';
  page.innerHTML = '<div class="tabContent"><div class="jellyfinenhanced calendar"></div></div>';
  boot.document.body.appendChild(page);
  // Two frames: the tab watcher has seen the inactive placeholder and loaded nothing for it.
  for (let i = 0; i < 2; i++) await new Promise(resolve => boot.window.requestAnimationFrame(() => boot.window.setTimeout(resolve, 0)));
  assert.deepEqual(boot.asked, ['core,tags']);
  page.firstElementChild.classList.add('is-active');
  await until(() => boot.asked.length === 2);
  await boot.plugin.loader.settled();
  assert.deepEqual(boot.asked, ['core,tags', 'calendar-page']);
  assert.equal(boot.plugin.loader.state()['calendar-page'], 'ready');
});

/** JE's after-paint turns (the real body observer and tab watcher run in them). */
const paints = async (boot, count = 4) => { for (let i = 0; i < count; i++) await new Promise(resolve => boot.plugin.core.dom.afterNextPaint(resolve)); };

test('while Home tab pages are not loaded, a DOM change queries their placeholders once, not once per page and rule', async t => {
  const boot = tabbed(t);
  await boot.booted();
  const page = boot.document.createElement('div');
  page.className = 'page';
  page.innerHTML = '<div class="tabContent"><div class="jellyfinenhanced calendar"></div></div>';
  boot.document.body.appendChild(page);
  await paints(boot);
  const counts = new Map();
  const querySelectorAll = boot.document.querySelectorAll;
  boot.document.querySelectorAll = function (selector) { counts.set(selector, (counts.get(selector) || 0) + 1); return querySelectorAll.call(this, selector); };
  boot.document.body.appendChild(boot.document.createElement('span'));
  await paints(boot);
  const markers = [...boot.plugin.loader.catalog().pages].map(entry => '.' + entry.marker.split(' ').join('.'));
  assert.equal(counts.get(markers.join(', ')), 1, 'the watcher\'s own query');
  assert.deepEqual(markers.filter(marker => counts.has(marker)), [], 'no page rule queried its placeholder again');
  assert.deepEqual(boot.asked, ['core,tags']);
});

test('a page without a Home tab flag still loads when its placeholder is in the active tab as the watcher runs for another page', async t => {
  // The watcher's query covers only the tabbed pages' placeholders; every other page's rule queries its own.
  const boot = tabbed(t, { publicConfig: { CalendarPageEnabled: true, CalendarUseNativeTab: true, ActivityFeedEnabled: true } });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,tags']);
  const page = boot.document.createElement('div');
  page.className = 'page';
  page.innerHTML = '<div class="tabContent is-active"><div class="jellyfinenhanced activity"></div></div>';
  boot.document.body.appendChild(page);
  await until(() => boot.asked.length === 2);
  await boot.plugin.loader.settled();
  assert.deepEqual(boot.asked, ['core,tags', 'activity-page']);
});

test('a Home tab page whose load failed while its tab was left is retried after the pause once that tab is shown again', async t => {
  let offline = true;
  const hold = deferred();
  // A second tabbed page that is never shown keeps the watcher running (it stops once every tabbed page was asked for).
  const boot = tabbed(t, { publicConfig: { CalendarPageEnabled: true, CalendarUseNativeTab: true, DownloadsPageEnabled: true, DownloadsUseNativeTab: true },
    expectedConsoleErrors: [/Failed to load script 'fake\/calendar-page-1\.js'/],
    bundle: ids => (offline && ids && ids.includes('calendar-page') ? { fail: true, hold: hold.promise } : undefined),
    file: name => (offline && name === 'fake/calendar-page-1.js' ? 'error' : 'ok') });
  await boot.booted();
  // Capture the loader's retry timers instead of waiting for them; every other timer runs as usual.
  const timers = [];
  const setTimeoutReal = boot.window.setTimeout;
  boot.window.setTimeout = (callback, delay, ...rest) => (delay >= 4000 ? timers.push({ callback, delay }) : setTimeoutReal(callback, delay, ...rest));
  const now = boot.window.Date.now;
  let clock = 0;
  boot.window.Date.now = () => now() + clock;
  t.after(() => { boot.window.setTimeout = setTimeoutReal; boot.window.Date.now = now; });

  const page = boot.document.createElement('div');
  page.className = 'page';
  page.innerHTML = '<div class="tabContent is-active"><div class="jellyfinenhanced calendar"></div></div>';
  boot.document.body.appendChild(page);
  await until(() => boot.asked.length === 2);
  // The user leaves the tab while its page is still being fetched; the fetch then fails.
  page.firstElementChild.classList.remove('is-active');
  await paints(boot);
  hold.resolve();
  await boot.plugin.loader.settled();
  await flush(boot.window);
  assert.equal(boot.plugin.loader.state()['calendar-page'], undefined);
  assert.equal(timers.length, 0, 'not needed any more: no retry');
  // Shown again inside the pause: not asked for at once, but retried when the pause is over.
  page.firstElementChild.classList.add('is-active');
  await paints(boot);
  assert.deepEqual(boot.asked, ['core,tags', 'calendar-page']);
  assert.equal(timers.length, 1);
  offline = false;
  const timer = timers.shift();
  clock += timer.delay;
  timer.callback();
  await boot.plugin.loader.settled();
  assert.deepEqual(boot.asked, ['core,tags', 'calendar-page', 'calendar-page']);
  assert.equal(boot.plugin.loader.state()['calendar-page'], 'ready');
});

// A page with its own address and its entry group (the page's CSS and its stand-in while it is not loaded).
const ENTRY_GROUPS = [
  { id: 'catchup', modules: ['fake/catchup-1.js'] },
  { id: 'calendar-page-entry', modules: ['fake/calendar-page-entry-1.js'] },
  { id: 'calendar-page', after: ['calendar-page-entry'], modules: ['fake/calendar-page-1.js'] }
];
const ENTRY_MANIFEST = [...BOOT_MODULES, 'fake/calendar-page-entry-1.js', 'fake/calendar-page-1.js', 'fake/catchup-1.js'];
/** The calendar page's modules: the entry defines its stage-6 stand-in, the page its initializer and showPage. */
const ENTRY_MODULES = {
  'fake/calendar-page-entry-1.js': defines('internals.calendarPage.initializeEntry'),
  'fake/calendar-page-1.js': (JE, boot) => {
    defines('initializeCalendarPage')(JE, boot);
    JE.calendarPage = { showPage: () => { boot.log.push('show:calendar'); }, prepare: () => { boot.log.push('prepare:calendar'); } };
  }
};
/** Boots the loader on the calendar world; `hasPluginPages` is the bootstrap's flag that the Plugin Pages plugin is installed. */
const entryBoot = (t, options = {}) => bootLoader(t, { modules: ENTRY_MODULES, manifest: ENTRY_MANIFEST, groups: ENTRY_GROUPS, ...options,
  publicConfig: { CalendarPageEnabled: true, CatchUpEnabled: true, ...options.publicConfig } });
const calendarShow = boot => () => (boot.plugin.calendarPage ? boot.plugin.calendarPage.showPage : null);

test('a page delivered standalone loads only its entry group at boot; the page loads when it is opened, and shows once', async t => {
  const boot = entryBoot(t);
  await boot.booted();
  // Catch Up has no standalone mode: without a tab flag nothing loads it.
  assert.deepEqual(boot.asked, ['core,calendar-page-entry']);
  assert.deepEqual(only(boot.log, 'init:'), ['init:internals.calendarPage.initializeEntry']);
  assert.deepEqual(plain(boot.plugin.loader.needed()), ['core', 'calendar-page-entry']);
  // Nothing else loads it: not a navigation elsewhere, not the boot's second plan.
  assert.deepEqual(await boot.navigate('#/details?id=1'), []);

  assert.equal(await boot.plugin.loader.openPage('calendar-page', calendarShow(boot)), true);
  assert.deepEqual(boot.asked, ['core,calendar-page-entry', 'calendar-page']);
  // The page's own start-up runs (its entry's stand-in does not run again), then the page shows.
  assert.deepEqual(boot.log.filter(entry => entry.startsWith('init:') || entry.startsWith('show:')),
    ['init:internals.calendarPage.initializeEntry', 'init:initializeCalendarPage', 'show:calendar']);
  // Loaded: the next open shows it at once, without asking for anything.
  const before = boot.log.length;
  const again = boot.plugin.loader.openPage('calendar-page', calendarShow(boot));
  assert.deepEqual(boot.log.slice(before), ['show:calendar'], 'a loaded page shows synchronously, as its own link did');
  assert.equal(await again, true);
  assert.equal(boot.requests.length, 2);
});

test('a page delivered standalone loads at boot when the address is its own, entry first, and its own start-up runs before the entry\'s', async t => {
  const boot = entryBoot(t, { url: 'http://jellyfin.test/web/index.html#/calendar' });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,calendar-page-entry,calendar-page']);
  assert.deepEqual(only(boot.log, 'init:'), ['init:initializeCalendarPage', 'init:internals.calendarPage.initializeEntry']);
});

test('a page delivered standalone loads when the address becomes its own', async t => {
  const boot = entryBoot(t);
  await boot.booted();
  assert.deepEqual(await boot.navigate('#/calendar'), [boot.requests[1]]);
  assert.deepEqual(boot.asked, ['core,calendar-page-entry', 'calendar-page']);
});

test('a page delivered by Plugin Pages still loads at boot, with its entry group before it', async t => {
  const boot = entryBoot(t, { hasPluginPages: true, publicConfig: { CalendarUsePluginPages: true } });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,calendar-page-entry,calendar-page']);
  assert.deepEqual(only(boot.log, 'init:'), ['init:initializeCalendarPage', 'init:internals.calendarPage.initializeEntry']);
});

test('a Plugin Pages address that names none of JE\'s pages loads the pages Plugin Pages may show, not one delivered standalone', async t => {
  const boot = entryBoot(t, { hasPluginPages: true });
  await boot.booted();
  // Catch Up may be one of Plugin Pages' pages; Calendar, delivered standalone, is not.
  await boot.navigate('#/userpluginsettings?pageUrl=%2FOtherPlugin%2FsettingsPage');
  assert.deepEqual(boot.asked, ['core,calendar-page-entry', 'catchup']);
  // An address that names the page still loads it.
  await boot.navigate('#/userpluginsettings?pageUrl=%2FJellyfinEnhanced%2FcalendarPage');
  assert.deepEqual(boot.asked, ['core,calendar-page-entry', 'catchup', 'calendar-page']);
});

test('a page set to Plugin Pages without the Plugin Pages plugin is standalone (the loader clears the setting), so it loads when opened', async t => {
  const boot = entryBoot(t, { hasPluginPages: false, publicConfig: { CalendarUsePluginPages: true } });
  await boot.booted();
  assert.equal(boot.plugin.pluginConfig.CalendarUsePluginPages, false);
  assert.deepEqual(boot.asked, ['core,calendar-page-entry']);
});

test('a page delivered as a Home tab loads with its entry group when its tab is shown, never at boot', async t => {
  const boot = entryBoot(t, { publicConfig: { CalendarUseNativeTab: true } });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core']);
  await boot.navigate('#/home?jeTab=calendar');
  assert.deepEqual(boot.asked, ['core', 'calendar-page-entry,calendar-page']);
  assert.deepEqual(only(boot.log, 'init:'), ['init:initializeCalendarPage', 'init:internals.calendarPage.initializeEntry']);
});

test('opening a page that is still loading: only the last page asked for shows, and none once the address moved on', async t => {
  const held = deferred();
  const groups = [...ENTRY_GROUPS,
    { id: 'requests-page-entry', modules: ['fake/requests-page-entry-1.js'] },
    { id: 'requests-page', after: ['requests-page-entry'], modules: ['fake/requests-page-1.js'] }];
  const boot = entryBoot(t, { groups, manifest: [...ENTRY_MANIFEST, 'fake/requests-page-entry-1.js', 'fake/requests-page-1.js'],
    modules: { ...ENTRY_MODULES, 'fake/requests-page-1.js': (JE, b) => { JE.downloadsPage = { showPage: () => { b.log.push('show:requests'); } }; } },
    publicConfig: { DownloadsPageEnabled: true },
    bundle: ids => (ids && ids.includes('calendar-page') ? { hold: held.promise } : undefined) });
  await boot.booted();
  const requestsShow = () => (boot.plugin.downloadsPage ? boot.plugin.downloadsPage.showPage : null);
  // Calendar asked for first (its bundle is slow), then Requests: Requests shows, Calendar does not.
  const first = boot.plugin.loader.openPage('calendar-page', calendarShow(boot));
  const second = boot.plugin.loader.openPage('requests-page', requestsShow);
  held.resolve();
  assert.equal(await first, null);
  assert.equal(await second, true);
  assert.deepEqual(only(boot.log, 'show:'), ['show:requests']);

  // A page asked for while the address then changes (the user went elsewhere) loads but does not show.
  const slow = deferred();
  const other = entryBoot(t, { bundle: ids => (ids && ids.includes('calendar-page') ? { hold: slow.promise } : undefined) });
  await other.booted();
  const opening = other.plugin.loader.openPage('calendar-page', calendarShow(other));
  // (Not boot.navigate, which waits for the held batch.)
  const moved = new Promise(done => other.window.addEventListener('hashchange', done, { once: true }));
  other.window.location.hash = '#/details?id=7';
  await moved;
  slow.resolve();
  assert.equal(await opening, null);
  assert.equal(other.plugin.loader.state()['calendar-page'], 'ready');
  assert.deepEqual(only(other.log, 'show:'), []);
});

test('a page the user opens is fetched ahead of the pictures and shows while a batch it does not need is still arriving', async t => {
  for (const approached of [false, true]) {
    const never = deferred();
    const boot = entryBoot(t, { groups: [{ id: 'details', modules: ['fake/details-1.js'] }, ...ENTRY_GROUPS], manifest: [...ENTRY_MANIFEST, 'fake/details-1.js'],
      bundle: ids => (ids && ids.includes('details') ? { hold: never.promise } : undefined) });
    await boot.booted();
    // An item page was opened and left again: its code is behind the pictures of a slow server.
    const details = boot.plugin.loader.ensure(['details'], { pace: 'background' });
    await until(() => boot.asked.includes('details'));
    assert.equal(boot.requests.at(-1).priority, '');
    if (approached) boot.plugin.loader.prefetch('calendar-page');
    assert.equal(await boot.plugin.loader.openPage('calendar-page', calendarShow(boot)), true);
    assert.deepEqual([boot.asked.at(-1), boot.requests.at(-1).priority], ['calendar-page', 'high']);
    assert.deepEqual(only(boot.log, 'show:'), ['show:calendar']);
    assert.ok(!boot.log.includes('fake/details-1.js'), 'the other batch has not arrived');
    never.resolve();
    await details;
    await boot.plugin.loader.settled();
    assert.ok(boot.log.includes('fake/details-1.js'));
  }
});

test('a page waits for the groups it is after, also when a batch asked for before it loads them', async t => {
  const held = deferred();
  const boot = entryBoot(t, { publicConfig: { CalendarUseNativeTab: true }, bundle: ids => (ids && ids.includes('calendar-page-entry') ? { hold: held.promise } : undefined) });
  await boot.booted();
  const entry = boot.plugin.loader.ensure(['calendar-page-entry']);
  await until(() => boot.asked.includes('calendar-page-entry'));
  const opening = boot.plugin.loader.openPage('calendar-page', calendarShow(boot));
  await until(() => boot.arrivals.includes('calendar-page'));
  await flush(boot.window);
  assert.deepEqual(only(boot.log, 'show:'), []);
  held.resolve();
  assert.equal(await opening, true);
  await entry;
  assert.deepEqual(boot.log.filter(line => line.startsWith('fake/calendar')), ['fake/calendar-page-entry-1.js', 'fake/calendar-page-1.js']);
});

test('opening a page whose group cannot be loaded shows nothing and says so; the next attempt asks again', async t => {
  let offline = true;
  const boot = entryBoot(t, { expectedConsoleErrors: [/Failed to load script 'fake\/calendar-page-1\.js'/],
    bundle: ids => (offline && ids && ids.includes('calendar-page') ? { fail: true } : undefined),
    file: name => (offline && name === 'fake/calendar-page-1.js' ? 'error' : 'ok') });
  await boot.booted();
  const warnings = [];
  const warn = boot.window.console.warn;
  boot.window.console.warn = (...args) => { warnings.push(args.join(' ')); };
  t.after(() => { boot.window.console.warn = warn; });
  assert.equal(await boot.plugin.loader.openPage('calendar-page', calendarShow(boot)), false);
  assert.ok(warnings.some(text => text.includes("component group 'calendar-page' could not be loaded")), warnings.join('\n'));
  offline = false;
  assert.equal(await boot.plugin.loader.openPage('calendar-page', calendarShow(boot)), true);
  assert.deepEqual(only(boot.log, 'show:'), ['show:calendar']);
});

test('a page opened while a prefetch of it is still loading stops waiting for idle time', async t => {
  const held = deferred();
  const boot = entryBoot(t, { bundle: ids => (ids && ids.includes('calendar-page') ? { hold: held.promise } : undefined) });
  await boot.booted();
  let idleWaits = 0;
  const idle = boot.window.requestIdleCallback;
  boot.window.requestIdleCallback = (...args) => { idleWaits++; return idle(...args); };
  // The pointer reaches the link (a prefetch, in idle time), then the user clicks before the group has arrived.
  boot.plugin.loader.prefetch('calendar-page');
  const opening = boot.plugin.loader.openPage('calendar-page', calendarShow(boot));
  held.resolve();
  assert.equal(await opening, true);
  assert.deepEqual(boot.asked, ['core,calendar-page-entry', 'calendar-page']);
  assert.equal(idleWaits, 0, 'the batch the click waits for did not wait for idle time');

  // A prefetch alone stays in idle time.
  const other = entryBoot(t);
  await other.booted();
  let otherWaits = 0;
  const otherIdle = other.window.requestIdleCallback;
  other.window.requestIdleCallback = (...args) => { otherWaits++; return otherIdle(...args); };
  other.plugin.loader.prefetch('calendar-page');
  await other.plugin.loader.settled();
  assert.equal(other.plugin.loader.state()['calendar-page'], 'ready');
  assert.ok(otherWaits > 0);
  assert.deepEqual(only(other.log, 'show:'), []);
});

test('an approached page starts to read what it shows once it has loaded, but not when it has been opened by then', async t => {
  const boot = entryBoot(t);
  await boot.booted();
  boot.plugin.loader.prefetch('calendar-page');
  await boot.plugin.loader.settled();
  assert.deepEqual(only(boot.log, 'prepare:'), ['prepare:calendar']);
  assert.equal(await boot.plugin.loader.openPage('calendar-page', calendarShow(boot)), true);
  boot.plugin.loader.prefetch('calendar-page');
  await boot.plugin.loader.settled();
  assert.equal(only(boot.log, 'prepare:').length, 2, 'approached again after a visit');

  const quick = entryBoot(t);
  await quick.booted();
  quick.plugin.loader.prefetch('calendar-page');
  assert.equal(await quick.plugin.loader.openPage('calendar-page', calendarShow(quick)), true);
  await quick.plugin.loader.settled();
  assert.deepEqual([only(quick.log, 'show:').length, only(quick.log, 'prepare:').length], [1, 0], 'the shown page has asked for its data already');
});

test('a page whose Home tab or address somebody looks at is fetched ahead of the pictures and does not wait for idle time; other groups do', async t => {
  const boot = entryBoot(t, { publicConfig: { CalendarUseNativeTab: true } });
  await boot.booted();
  let idleWaits = 0;
  const idle = boot.window.requestIdleCallback;
  boot.window.requestIdleCallback = (...args) => { idleWaits++; return idle(...args); };
  await boot.navigate('#/home?jeTab=calendar');
  assert.deepEqual([boot.asked.at(-1), boot.requests.at(-1).priority], ['calendar-page-entry,calendar-page', 'high']);
  assert.equal(idleWaits, 0);

  // A page Plugin Pages may show, at an address nobody can read: nobody is known to wait for it.
  const other = entryBoot(t, { hasPluginPages: true });
  await other.booted();
  await other.navigate('#/userpluginsettings?pageUrl=%2FOtherPlugin%2FsettingsPage');
  assert.deepEqual([other.asked.at(-1), other.requests.at(-1).priority], ['catchup', '']);
});

test('a page being opened has the reads that can wait give way once its code is asked for, until it is there and left again; one with cards only until its code is there, an approached one not at all', async t => {
  const held = deferred(), told = []; let waiting = 0;
  const boot = entryBoot(t, { publicConfig: { CatchUpEnabled: true, LeavingSoonPageEnabled: true }, bundle: ids => (ids && ids.includes('calendar-page') ? { hold: held.promise } : undefined) });
  await boot.booted();
  boot.plugin.core.api = { ...boot.plugin.core.api, pageOpens: state => told.push(state), pageAwaits: () => { waiting++; return () => { waiting--; }; } };
  boot.plugin.loader.prefetch('calendar-page');
  assert.equal(told.length, 0);
  boot.plugin.loader.prefetch('leavingsoon-page', true);
  const cards = told.pop();
  assert.equal(cards(), 'loading');
  await until(() => cards() === 'left');
  boot.window.location.hash = '#/calendar';
  boot.plugin.loader.prefetch('calendar-page', true);
  assert.equal(told.length, 1);
  await until(() => boot.asked.includes('calendar-page'));
  assert.deepEqual([told[0](), waiting], ['loading', 1]);
  held.resolve();
  await until(() => told[0]() !== 'loading');
  assert.deepEqual([told[0](), waiting], ['shown', 0]);
  boot.window.location.hash = '#/home';
  await flush(boot.window);
  assert.equal(told[0](), 'left');
  assert.equal(await boot.plugin.loader.openPage('calendar-page', calendarShow(boot)), true);
  assert.equal(told.length, 2, 'also when its code is there already');
});

test('a prefetch does not ask again for a page whose load just failed; opening the page does', async t => {
  let offline = true;
  const boot = entryBoot(t, { expectedConsoleErrors: [/Failed to load script 'fake\/calendar-page-1\.js'/],
    bundle: ids => (offline && ids && ids.includes('calendar-page') ? { fail: true } : undefined),
    file: name => (offline && name === 'fake/calendar-page-1.js' ? 'error' : 'ok') });
  await boot.booted();
  boot.plugin.loader.prefetch('calendar-page');
  await boot.plugin.loader.settled();
  assert.equal(boot.plugin.loader.state()['calendar-page'], undefined);
  const asked = boot.requests.length;
  boot.plugin.loader.prefetch('calendar-page');
  await boot.plugin.loader.settled();
  assert.equal(boot.requests.length, asked, 'asked again within the retry pause');
  offline = false;
  assert.equal(await boot.plugin.loader.openPage('calendar-page', calendarShow(boot)), true);
  assert.equal(boot.requests.length, asked + 1);
  assert.deepEqual(only(boot.log, 'show:'), ['show:calendar']);
});

// Bookmarks: bookmarks.js used to load at boot with the standalone library, and its start-up backfills legacy TV bookmarks.
const BOOKMARK_GROUPS = [
  { id: 'bookmarks', modules: ['fake/bookmarks-1.js'] },
  { id: 'bookmarks-library-entry', modules: ['fake/bookmarks-library-entry-1.js'] },
  { id: 'bookmarks-library', after: ['bookmarks', 'bookmarks-library-entry'], modules: ['fake/bookmarks-library-1.js'] }
];
const BOOKMARK_MANIFEST = [...BOOT_MODULES, ...BOOKMARK_GROUPS.flatMap(group => group.modules)];
/** Boots with Bookmarks on; `bookmarks` is the saved bookmark document's Bookmarks map, or one per user. */
const bookmarkBoot = (t, bookmarks, { publicConfig = {}, ...options } = {}) => bootLoader(t, { ...options, bookmarks, manifest: BOOKMARK_MANIFEST,
  groups: BOOKMARK_GROUPS, modules: { 'fake/bookmarks-1.js': defines('initializeBookmarks') }, publicConfig: { BookmarksEnabled: true, ...publicConfig } });

for (const [label, bookmarks, expected] of [
  ['no bookmarks', {}, 'core,bookmarks-library-entry'],
  ['only bookmarks that already have their episode', { a: { ItemId: 'e1', MediaType: 'tv', SeasonNumber: 1, EpisodeNumber: 2 }, m: { ItemId: 'm1', MediaType: 'movie' } }, 'core,bookmarks-library-entry'],
  ['a TV bookmark saved without its episode', { a: { ItemId: 'e1', MediaType: 'tv' } }, 'core,bookmarks,bookmarks-library-entry'],
  ['a TV bookmark whose episode is null', { a: { ItemId: 'e1', MediaType: 'tv', EpisodeNumber: null } }, 'core,bookmarks,bookmarks-library-entry'],
  ['a TV bookmark without an item', { a: { MediaType: 'tv' } }, 'core,bookmarks-library-entry']
]) test(`standalone Bookmarks with ${label}: the player's bookmark module loads at boot only when its start-up has TV bookmarks to complete`, async t => {
  const boot = bookmarkBoot(t, bookmarks);
  await boot.booted();
  assert.deepEqual(boot.asked, [expected]);
  assert.deepEqual(only(boot.log, 'init:'), expected.includes('bookmarks,') ? ['init:initializeBookmarks'] : []);
});

test('Bookmarks delivered by Plugin Pages loads the library and the bookmark module at boot, as before', async t => {
  const boot = bookmarkBoot(t, {}, { hasPluginPages: true, publicConfig: { BookmarksUsePluginPages: true } });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,bookmarks,bookmarks-library-entry,bookmarks-library']);
});

test('the bookmark fix-up is decided for the user the page booted with: a switched-in user does not load the bookmark module', async t => {
  const boot = bookmarkBoot(t, id => (id === 'user-b' ? { a: { ItemId: 'e1', MediaType: 'tv' } } : {}));
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,bookmarks-library-entry']);
  const loaded = new Promise(resolve => boot.document.addEventListener('je:user-data-loaded', resolve, { once: true }));
  boot.switchUser('user-b');
  await loaded;
  await boot.plugin.loader.settled();
  assert.deepEqual(boot.asked, ['core,bookmarks-library-entry']);
});

test('a user switch during boot: the bookmark fix-up is decided for the user signed in once the boot has recovered', async t => {
  // The user changes while the first batch is on its way, so the boot reloads user B's documents before stage 6,
  // which is where bookmarks.js used to start (and complete B's TV bookmarks) when it always booted with the library.
  const boot = bookmarkBoot(t, id => (id === 'user-b' ? { a: { ItemId: 'e1', MediaType: 'tv' } } : {}),
    { bundle: (ids, index) => { if (index === 0) boot.setUser('user-b'); } });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,bookmarks-library-entry', 'bookmarks']);
  assert.deepEqual(only(boot.log, 'init:'), ['init:initializeBookmarks']);
});

test('a <video> that starts loading loads the player group, wherever the address is', async t => {
  const boot = bootLoader(t, { manifest: [...BOOT_MODULES, 'fake/player-1.js', 'fake/bookmarks-1.js'],
    groups: [{ id: 'player', modules: ['fake/player-1.js'] }, { id: 'bookmarks', modules: ['fake/bookmarks-1.js'] }],
    modules: { 'fake/player-1.js': defines('initializePauseScreen', 'initializeOsdRating'), 'fake/bookmarks-1.js': defines('initializeBookmarks') },
    publicConfig: { BookmarksEnabled: true } });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core']);
  const video = boot.document.createElement('video');
  boot.document.body.appendChild(video);
  video.dispatchEvent(new boot.window.Event('loadstart')); // does not bubble: the loader listens in the capture phase
  await until(() => boot.asked.length === 2);
  await boot.plugin.loader.settled();
  assert.match(boot.window.location.hash, /home/);
  assert.deepEqual(boot.asked, ['core', 'player,bookmarks']);
  assert.deepEqual(only(boot.log, 'init:'), ['init:initializePauseScreen', 'init:initializeBookmarks', 'init:initializeOsdRating']);
  video.dispatchEvent(new boot.window.Event('play'));
  await flush(boot.window);
  assert.equal(boot.requests.length, 2);
});

test('with the real manifest and groups file, boot loads exactly the needed groups\' modules once, in order', async t => {
  const manifest = manifestModules();
  const groups = rawGroups();
  const resolved = new Map(resolveGroups(manifest, groups).map(group => [group.id, group.scripts]));
  const boot = bootLoader(t, { manifest, groups, real: TAB_MODULES,
    publicConfig: { HiddenContentEnabled: true, HiddenContentUseNativeTab: true, SpoilerBlurEnabled: true, JellyseerrEnabled: true, ActiveStreamsEnabled: true },
    userSettings: { QualityTagsEnabled: true } });
  await boot.booted();
  const bootGroups = ['core', 'tags', 'spoiler-guard', 'hidden-content', 'seerr-api', 'active-streams'];
  assert.deepEqual(boot.asked, [bootGroups.join(',')]);
  assert.deepEqual(modulesRun(boot.log), bootGroups.flatMap(id => resolved.get(id)));
  assert.ok(boot.log.indexOf('tab:hidden-content') > boot.log.indexOf(resolved.get('core').at(-1)) && boot.log.indexOf('tab:hidden-content') < boot.log.indexOf(resolved.get('tags')[0]));
  const before = boot.log.length;
  await boot.navigate('#/details?id=1');
  assert.deepEqual(boot.asked.slice(1), ['details,seerr-styles,seerr']);
  assert.deepEqual(modulesRun(boot.log.slice(before)), ['details', 'seerr-styles', 'seerr'].flatMap(id => resolved.get(id)));
  assert.equal(new Set(modulesRun(boot.log)).size, modulesRun(boot.log).length, 'no module ran twice');
});

test('window.JE names the plugin once the component scripts have run whenever Bookmarks is enabled, with no group loaded for it', async t => {
  // The Bookmarks library view used to set this alias on every page, as soon as the component scripts had run; scripts outside JE use it.
  const manifest = manifestModules();
  const groups = rawGroups();
  const boot = bootLoader(t, { manifest, groups, real: TAB_MODULES, publicConfig: { BookmarksEnabled: true, BookmarksUseNativeTab: true } });
  assert.equal(boot.window.JE, undefined, 'not while JE is still booting');
  await boot.booted();
  assert.equal(boot.plugin.initialized, true);
  assert.equal(boot.window.JE, boot.window.JellyfinEnhanced);
  const loaded = boot.asked.flatMap(list => list.split(','));
  assert.deepEqual(loaded.filter(id => id.startsWith('bookmarks')), [], `neither Bookmarks group was fetched (${boot.asked.join(' | ')})`);

  // Bookmarks off: no alias, as before.
  const off = basic(t);
  await off.booted();
  assert.equal(off.window.JE, undefined);

  // A page that has a window.JE of its own keeps it.
  const taken = basic(t, { publicConfig: { HiddenContentEnabled: true, BookmarksEnabled: true } });
  taken.window.JE = { theirs: true };
  await taken.booted();
  assert.equal(taken.window.JE.theirs, true);
  // And without one, the same small world gets the alias: after the last component script, before any feature
  // starts (so it is there while features initialize, and stays there if one of them stops the boot).
  const seen = [];
  const small = basic(t, { publicConfig: { HiddenContentEnabled: true, BookmarksEnabled: true }, modules: { ...BASIC_MODULES,
    'fake/hidden-content-1.js': (JE) => { seen.push(['script', typeof small.window.JE]); JE.initializeHiddenContent = () => { seen.push(['init', small.window.JE === JE]); throw new Error('a feature that fails'); }; } },
    expectedConsoleErrors: [/a feature that fails/] });
  await small.booted().catch(() => {});
  await flush(small.window);
  assert.deepEqual(seen, [['script', 'undefined'], ['init', true]]);
  assert.equal(small.window.JE, small.window.JellyfinEnhanced);
});

test('the tag layout\'s custom properties are registered as the loader starts, in Chromium\'s family only', t => {
  // Registering a property restyles every element of the page: it is done while the page is still empty, not when
  // the first card is drawn. The names are the layout controller's own (the built script: either quote).
  const names = [...readFileSync(resolve(jsRoot, 'core/tag-layout.js'), 'utf8').match(/SNAP_PROPERTIES = (\[\[.*?\]\]);/)[1].matchAll(/['"](--je-[a-z-]+)['"]/g)].map(match => match[1]);
  assert.deepEqual(names, ['--je-snap-x', '--je-snap-y', '--je-band-left']);
  const load = (vendor, registerProperty) => {
    const registered = [];
    const h = createHarness({ html: '<script plugin="Jellyfin Enhanced" version="1.2.3-build123"></script>',
      globals: { CSS: { registerProperty: registerProperty || (definition => { registered.push(definition); }) } }, apiClient: { getCurrentUserId: () => null, ajax: async () => ({}) } });
    t.after(() => h.close());
    Object.defineProperty(h.window.navigator, 'vendor', { configurable: true, value: vendor });
    h.load('plugin.js');
    return { h, registered };
  };
  const chromium = load('Google Inc.');
  assert.deepEqual(plain(chromium.registered), names.map(name => ({ name, syntax: '*', inherits: false })));
  assert.deepEqual(load('Apple Computer, Inc.').registered, [], 'nothing in WebKit');
  assert.deepEqual(load('').registered, [], 'nothing in Firefox');
  // One that is registered already (another copy of the loader ran) stops neither the others nor the loader.
  const seen = [];
  const again = load('Google Inc.', definition => { seen.push(definition.name); if (definition.name === '--je-snap-x') throw new Error('registered already'); });
  assert.deepEqual(seen, names);
  assert.equal(typeof again.h.window.JellyfinEnhanced.cdn.url, 'function', 'the loader ran on');
});

test('the status-tag backdrop painter is its own group: no boot and no page change loads it, a direct request loads it alone', async t => {
  const manifest = manifestModules();
  const groups = rawGroups();
  const resolved = new Map(resolveGroups(manifest, groups).map(group => [group.id, group.scripts]));
  assert.deepEqual(resolved.get('tag-status-backdrop'), ['tags/status-tag-backdrop.js'], 'the group holds the painter and nothing else');
  assert.deepEqual(groups.find(group => group.id === 'tag-status-backdrop').after, ['tags']);
  // tags/statustags.js asks for the group by this id when the first status tag is drawn (the built script: either quote).
  const statusTags = readFileSync(resolve(jsRoot, 'tags/statustags.js'), 'utf8');
  assert.match(statusTags, /\bBACKDROP_GROUP = ['"]tag-status-backdrop['"];/);
  assert.ok(resolved.get('tags').includes('tags/statustags.js') && !resolved.get('tags').includes('tags/status-tag-backdrop.js'));

  const boot = bootLoader(t, { manifest, groups, real: TAB_MODULES, userSettings: { StatusTagsEnabled: true, StatusTagsDirectPlay: true } });
  await boot.booted();
  await boot.navigate('#/details?id=1');
  await boot.navigate('#/home');
  const loaded = () => boot.asked.flatMap(list => list.split(','));
  assert.ok(loaded().includes('tags'), 'status tags are on: the tags load at boot');
  assert.ok(!loaded().includes('tag-status-backdrop'), `the painter is not part of a boot or a page change (${boot.asked.join(' | ')})`);
  assert.ok(!modulesRun(boot.log).includes('tags/status-tag-backdrop.js'));

  // Asked for as tags/statustags.js does: at the boot bundle's pace, when the page is idle and at low priority.
  assert.match(statusTags, /\.ensure\(\[BACKDROP_GROUP\], \{ pace: ['"]boot['"] \}\)/);
  const before = boot.log.length;
  await boot.plugin.loader.ensure(['tag-status-backdrop'], { pace: 'boot' });
  assert.equal(boot.asked.at(-1), 'tag-status-backdrop', 'one request, for that group alone');
  assert.equal(boot.requests.at(-1).priority, 'low');
  assert.deepEqual(modulesRun(boot.log.slice(before)), ['tags/status-tag-backdrop.js']);
  const requests = boot.asked.length;
  await boot.plugin.loader.ensure(['tag-status-backdrop']);
  assert.equal(boot.asked.length, requests, 'asked for once');
});

test('the editor of one item\'s tags is its own group: no boot and no page change loads it, the item menu asks for it alone', async t => {
  const manifest = manifestModules(), groups = rawGroups();
  const boot = bootLoader(t, { manifest, groups, real: TAB_MODULES, userSettings: { QualityTagsEnabled: true } });
  await boot.booted();
  await boot.navigate('#/details?id=1');
  assert.ok(modulesRun(boot.log).includes('tags/tag-item-menu.js'), 'its row is there');
  assert.ok(!modulesRun(boot.log).includes('tags/tag-item-editor.js'), boot.asked.join(' | '));
  const before = boot.log.length;
  await boot.plugin.loader.ensure(['tag-item-editor']);
  assert.deepEqual([boot.asked.at(-1), modulesRun(boot.log.slice(before))], ['tag-item-editor', ['tags/tag-item-editor.js']]);
});

test('how subtitles look comes with the player and with the settings panel, and no other page loads it', async t => {
  const SUBTITLES = 'enhanced/player/subtitles.js', manifest = manifestModules(), groups = rawGroups();
  const booted = async () => { const boot = bootLoader(t, { manifest, groups, real: TAB_MODULES }); await boot.booted(); return boot; };
  const player = await booted();
  await player.navigate('#/details?id=1');
  assert.ok(!modulesRun(player.log).includes(SUBTITLES), player.asked.join(' | '));
  await player.navigate('#/video');
  assert.deepEqual(player.asked.at(-1).split(',').slice(0, 2), ['player', 'subtitles'], 'one request with the player');
  assert.ok(modulesRun(player.log).includes(SUBTITLES));
  const panel = await booted(), before = panel.log.length;
  await panel.plugin.loader.ensure(['settings']);
  const run = modulesRun(panel.log.slice(before));
  assert.equal(run[0], SUBTITLES, 'before the panel, which shows the styles as it is built');
  assert.ok(run.includes('enhanced/settingspanel/ui-panel.js'));
});

const ARR = contractValue('BootstrapArrInstance', { Name: 'tv', Url: 'http://sonarr:8989', Enabled: true });
for (const [label, { ArrSearchEnabled, ...lists }, admin, loads] of [
  ['an administrator with Search on and an enabled instance', { ArrSearchEnabled: true, SonarrInstances: [ARR] }, true, true],
  ['Search off', { ArrSearchEnabled: false, SonarrInstances: [ARR] }, true, false],
  ['every instance switched off or without an address', { ArrSearchEnabled: true, SonarrInstances: [{ ...ARR, Enabled: false }], RadarrInstances: [{ ...ARR, Url: ' ' }] }, true, false],
  ['a user who is no administrator', { ArrSearchEnabled: true }, false, false]
]) test(`arr Search loads only when it can work: ${label}`, async t => {
  const manifest = manifestModules();
  const groups = rawGroups();
  const boot = bootLoader(t, { manifest, groups, real: TAB_MODULES, admin, publicConfig: { ArrSearchEnabled },
    privateConfig: admin ? contractValue('BootstrapPrivateConfig', lists) : null });
  await boot.booted();
  const loaded = () => boot.asked.flatMap(list => list.split(','));
  assert.equal(loaded().includes('arr-search'), loads, boot.asked.join(' | '));
  assert.ok(!loaded().includes('arr-search-dialogs'), 'the dialogs wait for the menu to ask');
  if (!loads) return;
  await boot.plugin.loader.ensure(['arr-search-dialogs']);
  assert.equal(boot.asked.at(-1), 'arr-search-dialogs');
});
