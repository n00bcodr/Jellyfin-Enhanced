import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHarness, deferred, jsRoot, plain } from '../helpers/harness.mjs';
import { manifestModules, rawGroups, resolveGroups } from '../helpers/eval-reads.mjs';
import { TAB_MODULES, bootLoader, defines, until } from '../helpers/loader-harness.mjs';
import { pluginDefaults, publicConfigFrom } from '../helpers/bundle-budget.mjs';

// The Seerr code a page loads (js/component-groups.json, client/src/bootstrap/loader/group-rules.ts): `seerr` on Seerr's
// search, details and list pages; the discovery sections (`seerr-discovery`) only where one can draw; the More
// Info modal (`seerr-more-info`) in idle time after the page, or at once for a call made before that. The loader
// and the two entry modules (jellyseerr/discovery/discovery-entry.js, jellyseerr/moreinfo/more-info-entry.js)
// run for real against the real manifest and groups file; every other module is a test body or nothing.

const manifest = manifestModules();
const groups = rawGroups();
const ownerOf = new Map(resolveGroups(manifest, groups).flatMap(group => group.scripts.map(path => [path, group.id])));
const SECTIONS = ['genre', 'network', 'tag', 'person', 'collection'].map(key => `jellyseerr/discovery/${key}-discovery.js`);
const ENTRY = 'jellyseerr/discovery/discovery-entry.js';
const MORE_INFO_ENTRY = 'jellyseerr/moreinfo/more-info-entry.js';
const REAL = [...TAB_MODULES, ENTRY];
// Every Seerr setting at its stock value (PluginConfiguration.cs: every discovery section on, the studio and
// network one included), with Seerr on; only the keys the bootstrap contract carries.
const SEERR = { ...Object.fromEntries(Object.entries(publicConfigFrom(pluginDefaults())).filter(([key]) => key.startsWith('Jellyseerr'))), JellyseerrEnabled: true };
const modulesRun = log => log.filter(entry => entry.endsWith('.js'));
const flush = async window => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => window.setTimeout(resolve, 0)); };

/**
 * A real loader on the real manifest. `items` answers the shared item lookup (JE.helpers.getItemCached) by id, a
 * value or a promise.
 */
function seerrBoot(t, { url, config = {}, items = {}, real = REAL, modules = {}, ...options } = {}) {
  const lookups = [];
  return Object.assign(bootLoader(t, { manifest, groups, real, url, publicConfig: { ...SEERR, ...config },
    modules: {
      'enhanced/helpers.js': JE => { JE.helpers.getItemCached = async id => { lookups.push(id); return items[id]; }; },
      ...modules
    }, ...options }), { lookups });
}

test('the discovery sections are their own group, after seerr; the More Info modal is its own group too', () => {
  for (const section of SECTIONS) assert.equal(ownerOf.get(section), 'seerr-discovery', section);
  for (const part of ['badges', 'render', 'actions-tv', 'actions', 'init']) assert.equal(ownerOf.get(`jellyseerr/moreinfo/more-info-modal-${part}.js`), 'seerr-more-info');
  // What every Seerr page keeps: More Info's styles (their place in the cascade), data and seasons check, and the two entries.
  // The More Info styles load with seerr from the seerr-styles group, which seerr is after.
  assert.equal(ownerOf.get('jellyseerr/moreinfo/more-info-modal-styles.js'), 'seerr-styles');
  for (const path of ['jellyseerr/moreinfo/more-info-modal-data.js', 'jellyseerr/moreinfo/more-info-modal-seasons.js',
    MORE_INFO_ENTRY, 'jellyseerr/seamless-scroll.js', ENTRY]) assert.equal(ownerOf.get(path), 'seerr', path);
  const byId = new Map(groups.map(group => [group.id, group]));
  assert.deepEqual(byId.get('seerr-discovery').after, ['seerr']);
  assert.deepEqual(byId.get('seerr-more-info').after, ['seerr']);
  assert.deepEqual(byId.get('recommendations').after, ['seerr', 'seerr-discovery', 'recommendations-entry']);
});

test('a Movie details page, search and a plain list load seerr alone: no discovery sections, no More Info modal yet', async t => {
  const boot = seerrBoot(t, { items: { m1: { Id: 'm1', Type: 'Movie' } } });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,seerr-api']);
  assert.deepEqual(await boot.navigate('#/details?id=m1&serverId=s1').then(requests => requests.map(request => request.ids.join(','))), ['details,seerr-styles,seerr']);
  await until(() => boot.lookups.includes('m1'), 'the details page\'s item was looked up');
  await boot.navigate('#/search.html?query=dune');
  await boot.navigate('#/list.html?parentId=p1&serverId=s1');
  await boot.navigate('#/list?genreId=');
  await boot.plugin.loader.settled();
  await flush(boot.window);
  assert.deepEqual(boot.asked, ['core,seerr-api', 'details,seerr-styles,seerr']);
  for (const section of SECTIONS) assert.ok(!boot.log.includes(section), `${section} did not run`);
});

/** Whether the real loader asks for the discovery sections on a cold load of `hash` with `config`. */
async function coldLoadsDiscovery(t, hash, config) {
  const boot = seerrBoot(t, { url: `http://jellyfin.test/web/index.html${hash}`, config });
  await boot.booted();
  return boot.asked.flatMap(list => list.split(',')).includes('seerr-discovery');
}

test('a genre\'s, studio\'s or tag\'s list page loads the sections with seerr in the boot request, when that section is on', async t => {
  const boot = seerrBoot(t, { url: 'http://jellyfin.test/web/index.html#/list.html?genreId=g1&serverId=s1' });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,seerr-api,seerr-styles,seerr,seerr-discovery'], 'one request, in the groups file\'s order');
  assert.deepEqual(modulesRun(boot.log).filter(path => SECTIONS.includes(path)), SECTIONS.filter(path => manifest.indexOf(path) >= 0).sort((a, b) => manifest.indexOf(a) - manifest.indexOf(b)));
  assert.equal(await coldLoadsDiscovery(t, '#/list.html?genreId=g1', { JellyseerrShowGenreDiscovery: false }), false, 'genre section off');
  // The studio and network section is on by default (its client rule reads a missing setting as off).
  assert.equal(await coldLoadsDiscovery(t, '#/list.html?studioId=st1', {}), true, 'stock settings');
  assert.equal(await coldLoadsDiscovery(t, '#/list.html?studioId=st1', { JellyseerrShowNetworkDiscovery: false }), false, 'studio section off');
  assert.equal(await coldLoadsDiscovery(t, '#/list.html?type=tag&tag=Time%20Travel', {}), true);
  assert.equal(await coldLoadsDiscovery(t, '#/list.html?type=tag&tag=Time%20Travel', { JellyseerrShowTagDiscovery: false }), false);
  assert.equal(await coldLoadsDiscovery(t, '#/list.html?genreId=g1', { JellyseerrEnabled: false }), false, 'Seerr off');
});

/** Each section's spec as it hands it to the discovery base: its own address parser and on/off rule. */
function sectionSpecs(t) {
  const specs = [];
  const h = createHarness({ JE: { pluginConfig: {} } });
  t.after(() => h.close());
  if (existsSync(resolve(jsRoot, ENTRY))) h.load(ENTRY);
  h.load('jellyseerr/discovery/discovery-base.js');
  h.JE.discoveryFilter = { createSessionCache: () => ({ scope: () => new Map() }) };
  h.JE.discoveryBase = { ...h.JE.discoveryBase, createDiscovery: spec => { specs.push(spec); return { start() {} }; } };
  for (const section of SECTIONS) h.load(section);
  const enabled = (spec, config) => (spec.defaultEnabled === false ? !!config[spec.configKey] : config[spec.configKey] !== false);
  const listSections = specs.filter(spec => spec.mode === 'dual-feed');
  assert.deepEqual(listSections.map(spec => spec.key).sort(), ['genre', 'network', 'tag']);
  /** The list sections that draw on `hash` with `config`. */
  const drawing = (hash, config) => { h.window.location.hash = hash; return listSections.filter(spec => enabled(spec, config) && !!spec.getIdFromUrl()); };
  return { drawing };
}

const ADDRESSES = ['#/list.html?genreId=g1&serverId=s1', '#!/list.html?genreId=g1', '#/list?genreId=g1', '#/list.html?genreId=',
  '#/list.html?parentId=p1#genreId=g1', '#/list.html?genreId=g1&serverId=s1#jeType=movies&jeSort=vote_count.desc', '#/list.html?xgenreId=g1',
  '#/list.html?studioId=st1&serverId=s1', '#/list.html?type=tag&tag=Fantasy', '#/list.html?type=tag&tag=', '#/list.html?type=tag&tag=%E0%A4%A',
  '#/list.html?type=Tag&tag=Fantasy', '#/list.html?tag=Fantasy', '#/list.html?type=tag&tag=Sci%20Fi&serverId=s1', '#/list.html?parentId=p1',
  '#/details?id=x&genreId=g1', '#/search.html?query=genreId%3D1', '#/movies.html?topParentId=t&genreId=g1', '#/home.html'];
// Stock settings, then each list section off in turn.
const SECTION_CONFIGS = [{}, { JellyseerrShowGenreDiscovery: false }, { JellyseerrShowNetworkDiscovery: false }, { JellyseerrShowTagDiscovery: false }];

/** For each configuration and address: the list sections that draw there, and the groups the loader needs there. */
async function listPagePlans(t) {
  const { drawing } = sectionSpecs(t);
  const plans = [];
  for (const config of SECTION_CONFIGS) {
    const boot = seerrBoot(t, { config });
    await boot.booted();
    for (const hash of ADDRESSES) {
      boot.window.location.hash = hash;
      plans.push({ label: `${hash} with ${JSON.stringify(config)}`, sections: drawing(hash, { ...SEERR, ...config }), needed: [...boot.plugin.loader.needed()] });
    }
    await boot.plugin.loader.settled();
    await flush(boot.window);
  }
  return plans;
}
const moduleOf = spec => `jellyseerr/discovery/${spec.key}-discovery.js`;

test('as before: on every list page a discovery section draws on, the loader loads that section\'s module', async t => {
  let drawn = 0;
  for (const plan of await listPagePlans(t)) {
    for (const spec of plan.sections) {
      drawn++;
      assert.ok(plan.needed.includes(ownerOf.get(moduleOf(spec))), `${plan.label}: ${moduleOf(spec)} (group ${ownerOf.get(moduleOf(spec))}) is not loaded`);
    }
  }
  assert.ok(drawn > 10, 'the table covers pages the sections draw on');
});

test('the loader asks for the sections on exactly the list pages a section reads as its own (each section\'s address parser and on/off rule)', async t => {
  for (const plan of await listPagePlans(t)) {
    assert.equal(plan.needed.includes('seerr-discovery'), plan.sections.length > 0, plan.label);
  }
});

test('as before: a Person or BoxSet details page runs its section, reached from a Movie page or opened directly', async t => {
  const items = { m1: { Id: 'm1', Type: 'Movie' }, p1: { Id: 'p1', Type: 'Person' }, b1: { Id: 'b1', Type: 'BoxSet' } };
  const boot = seerrBoot(t, { items });
  await boot.booted();
  await boot.navigate('#/details?id=m1&serverId=s1');
  await boot.navigate('#/details?id=p1&serverId=s1');
  await until(() => ['person', 'collection'].every(key => boot.log.includes(`jellyseerr/discovery/${key}-discovery.js`)), 'the Person page\'s sections ran');
  const cold = seerrBoot(t, { items, url: 'http://jellyfin.test/web/index.html#/details?id=b1&serverId=s1' });
  await cold.booted();
  await until(() => cold.log.includes('jellyseerr/discovery/collection-discovery.js'), 'the BoxSet page\'s section ran');
  for (const run of [boot, cold]) assert.equal(new Set(modulesRun(run.log)).size, modulesRun(run.log).length, 'no module ran twice');
});

test('a Person or BoxSet details page loads the sections once the shared item lookup has answered; a Movie page never does', async t => {
  const items = { m1: { Id: 'm1', Type: 'Movie' }, p1: { Id: 'p1', Type: 'Person' }, p2: { Id: 'p2', Type: 'Person' }, b1: { Id: 'b1', Type: 'BoxSet' } };
  const boot = seerrBoot(t, { items });
  await boot.booted();
  await boot.navigate('#/details?id=m1&serverId=s1');
  await until(() => boot.lookups.includes('m1'));
  await flush(boot.window);
  assert.deepEqual(boot.asked, ['core,seerr-api', 'details,seerr-styles,seerr']);
  const before = boot.log.length;
  await boot.navigate('#/details?id=p1&serverId=s1');
  await until(() => boot.asked.length === 3, 'the sections were asked for');
  assert.equal(boot.asked[2], 'seerr-discovery', 'alone: seerr is loaded already');
  assert.equal(boot.requests[2].priority, '', 'asked for at once, for the page in view');
  await boot.plugin.loader.settled();
  assert.deepEqual(modulesRun(boot.log.slice(before)), resolveGroups(manifest, groups).find(group => group.id === 'seerr-discovery').scripts);
  // Loaded once: later pages ask for nothing.
  await boot.navigate('#/details?id=p2&serverId=s1');
  await boot.navigate('#/details?id=b1&serverId=s1');
  await flush(boot.window);
  assert.equal(boot.asked.length, 3);

  const boxSet = seerrBoot(t, { items, url: 'http://jellyfin.test/web/index.html#/details?id=b1&serverId=s1' });
  await boxSet.booted();
  await until(() => boxSet.asked.length === 2, 'a cold BoxSet page asked for the sections');
  assert.deepEqual(boxSet.asked, ['core,details,seerr-api,seerr-styles,seerr', 'seerr-discovery'], 'after the boot request, never in it');
});

test('a Person or BoxSet page whose section is off, and a lookup answered after the viewer left, load nothing', async t => {
  const items = { p1: { Id: 'p1', Type: 'Person' }, b1: { Id: 'b1', Type: 'BoxSet' } };
  const off = seerrBoot(t, { items, config: { JellyseerrShowPersonDiscovery: false } });
  await off.booted();
  await off.navigate('#/details?id=p1');
  await until(() => off.lookups.includes('p1'));
  await flush(off.window);
  assert.equal(off.asked.length, 2, 'person section off: a Person page loads no sections');
  await off.navigate('#/details?id=b1');
  await until(() => off.asked.length === 3, 'collection section on: a BoxSet page does');
  assert.equal(off.asked[2], 'seerr-discovery');

  const none = seerrBoot(t, { items, config: { JellyseerrShowPersonDiscovery: false, JellyseerrShowCollectionDiscovery: false } });
  await none.booted();
  await none.navigate('#/details?id=b1');
  await flush(none.window);
  assert.deepEqual(none.lookups, [], 'with both sections off nothing is looked up');
  assert.equal(none.asked.length, 2);

  const person = deferred();
  const late = seerrBoot(t, { items: { p1: person.promise, m1: { Id: 'm1', Type: 'Movie' } } });
  await late.booted();
  await late.navigate('#/details?id=p1');
  await until(() => late.lookups.includes('p1'));
  await late.navigate('#/details?id=m1');
  person.resolve({ Id: 'p1', Type: 'Person' });
  await until(() => late.lookups.includes('m1'));
  await flush(late.window);
  assert.deepEqual(late.asked, ['core,seerr-api', 'details,seerr-styles,seerr'], 'the Person answer came after the viewer had moved on');
});

test('a Person page of which Jellyfin did not say what it is loads the sections once it does, without another navigation; a page that was left is not asked about', async t => {
  let away = true;
  const items = { get p1() { if (away) throw Object.assign(new Error('away'), { status: 503 }); return { Id: 'p1', Type: 'Person' }; }, m1: { Id: 'm1', Type: 'Movie' } };
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const open = async () => {
    away = true;
    const boot = seerrBoot(t, { items });
    await boot.booted();
    await boot.navigate('#/details?id=p1&serverId=s1');
    await until(() => boot.lookups.includes('p1'));
    await flush(boot.window);
    boot.lookups.length = 0;
    return boot;
  };
  const boot = await open();
  away = false;
  await pause(5100);
  await until(() => boot.asked.at(-1) === 'seerr-discovery', 'the sections were asked for');

  const left = await open();
  await left.navigate('#/details?id=m1&serverId=s1');
  away = false;
  await pause(600000);
  assert.equal(left.lookups.includes('p1'), false);

  const stays = await open();
  await pause(600000);
  assert.deepEqual(stays.lookups, ['p1', 'p1', 'p1'], 'three times more, then no more on this visit');
});

test('the sweep of posters whose cards left the page runs on each navigation and user switch of a Seerr page without the sections', async t => {
  const sweeps = [];
  const boot = seerrBoot(t, { items: { m1: { Id: 'm1', Type: 'Movie' } }, modules: {
    'jellyseerr/ui/ui-cards.js': JE => {
      JE.jellyseerrUI = JE.jellyseerrUI || {};
      JE.jellyseerrUI.releasePosters = root => { sweeps.push(root === undefined ? 'detached' : 'root'); };
    }
  } });
  await boot.booted();
  await boot.navigate('#/details?id=m1&serverId=s1');
  assert.deepEqual(sweeps, [], 'nothing to sweep before the first navigation of a Seerr page');
  await boot.navigate('#/search.html?query=dune');
  assert.deepEqual(sweeps, ['detached'], 'leaving the details page sweeps the posters of the cards it left');
  await boot.navigate('#/list.html?parentId=p1&serverId=s1');
  assert.deepEqual(sweeps, ['detached', 'detached']);
  boot.switchUser('user-b');
  assert.deepEqual(sweeps, ['detached', 'detached', 'detached'], 'a user switch sweeps too');
  await boot.plugin.loader.settled();
  await flush(boot.window);
  assert.ok(!boot.asked.some(list => list.split(',').includes('seerr-discovery')), 'the sections never loaded');
});

/** Test bodies for the More Info pieces: the seasons module publishes its check, init.js the real open. */
function moreInfoModules(checker) {
  return {
    'jellyseerr/moreinfo/more-info-modal-seasons.js': JE => {
      JE.internals = JE.internals || {};
      JE.internals.moreInfoModal = { state: { currentModal: null }, checkForUnrequestedSeasons: checker };
    },
    'jellyseerr/moreinfo/more-info-modal-init.js': defines('jellyseerrMoreInfo.open')
  };
}
const MORE_INFO_REAL = [...REAL, MORE_INFO_ENTRY];

test('More Info loads in idle time after a Seerr page has settled; the Request More check is there before it', async t => {
  const checker = async () => false;
  const seen = {};
  const boot = seerrBoot(t, { real: MORE_INFO_REAL, modules: moreInfoModules(checker),
    afterModule: (name, JE) => {
      // item-details.js (seerr) runs after the More Info entry and before the modal's own modules.
      if (name === 'jellyseerr/item-details.js') Object.assign(seen, { checker: JE.jellyseerrMoreInfo?.checkForUnrequestedSeasons, open: JE.jellyseerrMoreInfo?.open });
    } });
  await boot.booted();
  await boot.navigate('#/details?id=m1');
  assert.equal(seen.checker, checker, 'the Series page\'s Request More check is published with seerr');
  assert.equal(typeof seen.open, 'function');
  assert.equal(seen.open.jeLazyGroup, undefined, 'a Seerr page has its own open, not the loader\'s stand-in');
  await until(() => boot.asked.includes('seerr-more-info'), 'the modal was loaded');
  assert.deepEqual(boot.asked, ['core,seerr-api', 'details,seerr-styles,seerr', 'seerr-more-info']);
  assert.equal(boot.requests[2].priority, 'low', 'at the boot bundle\'s pace: idle, low priority');
  await boot.plugin.loader.settled();
  assert.equal(await boot.plugin.jellyseerrMoreInfo.open(7, 'tv'), 'result:jellyseerrMoreInfo.open');
  assert.deepEqual(plain(boot.calls), [{ path: 'jellyseerrMoreInfo.open', args: [7, 'tv'] }]);
  assert.equal(boot.plugin.jellyseerrMoreInfo.checkForUnrequestedSeasons, checker);
});

/** A Seerr details page whose More Info request is held until `arrive` resolves. */
async function heldMoreInfo(t, options = {}) {
  const arrive = deferred();
  const boot = seerrBoot(t, { real: MORE_INFO_REAL, modules: moreInfoModules(async () => false),
    bundle: ids => (ids && ids.includes('seerr-more-info') ? { hold: arrive.promise } : undefined), ...options });
  await boot.booted();
  await boot.navigate('#/details?id=m1');
  await until(() => boot.asked.includes('seerr-more-info'), 'the modal was asked for');
  return { boot, arrive };
}

test('a More Info call made before the modal arrived opens it once it has, and the latest call wins', async t => {
  const { boot, arrive } = await heldMoreInfo(t);
  const open = boot.plugin.jellyseerrMoreInfo.open;
  const first = open(1, 'movie');
  const second = open(2, 'tv');
  await flush(boot.window);
  assert.deepEqual(boot.calls, [], 'nothing opens before the modal is there');
  assert.equal(boot.asked.filter(list => list.includes('seerr-more-info')).length, 1, 'the calls wait for the request already made');
  arrive.resolve();
  assert.equal(await first, undefined);
  assert.equal(await second, 'result:jellyseerrMoreInfo.open');
  assert.deepEqual(plain(boot.calls), [{ path: 'jellyseerrMoreInfo.open', args: [2, 'tv'] }]);
});

test('a view change or a user switch between a More Info call and the modal\'s arrival drops the call', async t => {
  const view = await heldMoreInfo(t);
  const dropped = view.boot.plugin.jellyseerrMoreInfo.open(1, 'movie');
  view.boot.document.body.dispatchEvent(new view.boot.window.CustomEvent('viewshow', { bubbles: true }));
  view.arrive.resolve();
  assert.equal(await dropped, undefined);
  await view.boot.plugin.loader.settled();
  assert.deepEqual(view.boot.calls, []);
  // A call after the view change goes ahead.
  assert.equal(await view.boot.plugin.jellyseerrMoreInfo.open(3, 'movie'), 'result:jellyseerrMoreInfo.open');

  const user = await heldMoreInfo(t);
  const stale = user.boot.plugin.jellyseerrMoreInfo.open(1, 'movie');
  user.boot.switchUser('user-b');
  user.arrive.resolve();
  assert.equal(await stale, undefined);
  await user.boot.plugin.loader.settled();
  await flush(user.boot.window);
  assert.deepEqual(user.boot.calls, []);
});

test('as before: a More Info call opens the modal once, from a page without Seerr in one request and on a Seerr page', async t => {
  const boot = seerrBoot(t, { real: MORE_INFO_REAL, modules: moreInfoModules(async () => false) });
  await boot.booted();
  assert.equal(await boot.plugin.jellyseerrMoreInfo.open(5, 'movie'), 'result:jellyseerrMoreInfo.open');
  assert.equal(boot.asked.length, 2, 'one request');
  assert.ok(boot.asked[1].split(',').includes(ownerOf.get('jellyseerr/moreinfo/more-info-modal-init.js')), 'it brought the modal');
  await boot.navigate('#/details?id=m1');
  await boot.plugin.loader.settled();
  assert.equal(await boot.plugin.jellyseerrMoreInfo.open(7, 'tv'), 'result:jellyseerrMoreInfo.open');
  assert.deepEqual(plain(boot.calls), [{ path: 'jellyseerrMoreInfo.open', args: [5, 'movie'] }, { path: 'jellyseerrMoreInfo.open', args: [7, 'tv'] }]);
});

test('a More Info call from a page without seerr (Home Screen Sections, Hidden Content) loads seerr and the modal in one request', async t => {
  const boot = seerrBoot(t, { real: MORE_INFO_REAL, modules: moreInfoModules(async () => false) });
  await boot.booted();
  assert.equal(boot.plugin.jellyseerrMoreInfo.open.jeLazyGroup, 'seerr', 'the loader\'s stand-in');
  assert.deepEqual(plain(boot.plugin.loader.catalog().groups.seerr.exportGroups), { 'jellyseerrMoreInfo.open': ['seerr-more-info'] });
  assert.equal(await boot.plugin.jellyseerrMoreInfo.open(5, 'movie'), 'result:jellyseerrMoreInfo.open');
  assert.deepEqual(boot.asked, ['core,seerr-api', 'seerr-styles,seerr,seerr-more-info']);
  assert.deepEqual(plain(boot.calls), [{ path: 'jellyseerrMoreInfo.open', args: [5, 'movie'] }]);
  await boot.plugin.loader.settled();
  await flush(boot.window);
  assert.equal(boot.asked.length, 2, 'the idle load finds the modal there');
});

test('a page the viewer goes to while the More Info modal is still arriving loads its groups without waiting for it', async t => {
  const arrive = deferred();
  const detailsModules = resolveGroups(manifest, groups).find(group => group.id === 'details').scripts;
  const boot = seerrBoot(t, { real: MORE_INFO_REAL, modules: moreInfoModules(async () => false), items: { m1: { Id: 'm1', Type: 'Movie' } },
    url: 'http://jellyfin.test/web/index.html#/search.html?query=dune',
    bundle: ids => (ids && ids.includes('seerr-more-info') ? { hold: arrive.promise } : undefined) });
  // (Not booted(): settled() also waits for the modal, which this test holds back.)
  await until(() => boot.plugin.initialized === true, 'JE.initialized was never set');
  await until(() => boot.asked.includes('seerr-more-info'), 'the modal was asked for once the search page had settled');
  boot.window.location.hash = '#/details?id=m1&serverId=s1';
  await until(() => boot.asked.at(-1) === 'details', 'the details page asked for its group');
  await until(() => detailsModules.every(path => boot.log.includes(path)), 'the details page\'s modules ran while the modal was still arriving');
  assert.ok(!boot.log.includes('jellyseerr/moreinfo/more-info-modal-init.js'), 'the modal has not arrived yet');
  // A click on the new page waits for the modal only, and opens it once it is there.
  const click = boot.plugin.jellyseerrMoreInfo.open(5, 'movie');
  await flush(boot.window);
  assert.deepEqual(boot.calls, []);
  arrive.resolve();
  assert.equal(await click, 'result:jellyseerrMoreInfo.open');
  await boot.plugin.loader.settled();
  assert.deepEqual(plain(boot.calls), [{ path: 'jellyseerrMoreInfo.open', args: [5, 'movie'] }]);
  assert.equal(boot.asked.filter(list => list.split(',').includes('seerr-more-info')).length, 1, 'the modal was asked for once');
  assert.equal(new Set(modulesRun(boot.log)).size, modulesRun(boot.log).length, 'no module ran twice');
});

test('a click while the More Info modal is still arriving runs its modules at once, without idle-time waits', async t => {
  const { boot, arrive } = await heldMoreInfo(t);
  let idleWaits = 0;
  const idle = boot.window.requestIdleCallback;
  boot.window.requestIdleCallback = (callback, options) => { idleWaits++; return idle(callback, options); };
  const click = boot.plugin.jellyseerrMoreInfo.open(5, 'movie');
  arrive.resolve();
  assert.equal(await click, 'result:jellyseerrMoreInfo.open');
  assert.equal(idleWaits, 0, 'someone is waiting: the modal\'s modules do not wait for idle time');
});

test('a click while the More Info modal is still arriving waits for the modal only, not for a batch asked for after it began', async t => {
  const modal = deferred();
  const backdrop = deferred();
  const boot = seerrBoot(t, { real: MORE_INFO_REAL, modules: moreInfoModules(async () => false),
    bundle: ids => (ids && ids.includes('seerr-more-info') ? { hold: modal.promise }
      : ids && ids.includes('tag-status-backdrop') ? { hold: backdrop.promise } : undefined) });
  await boot.booted();
  await boot.navigate('#/details?id=m1');
  await until(() => boot.asked.includes('seerr-more-info'), 'the modal was asked for');
  // A status tag is drawn meanwhile (statustags.js asks for its backdrop group at boot pace), and its request hangs.
  boot.plugin.loader.ensure(['tag-status-backdrop'], { pace: 'boot' });
  await until(() => boot.asked.some(list => list.split(',').includes('tag-status-backdrop')), 'the backdrop group was asked for');
  // Card A is clicked before the modal is there, card B once it is.
  const cardA = boot.plugin.jellyseerrMoreInfo.open(1, 'movie');
  modal.resolve();
  await until(() => boot.calls.length === 1, 'card A opened once the modal had arrived, with the backdrop batch still loading');
  assert.equal(await cardA, 'result:jellyseerrMoreInfo.open');
  assert.equal(await boot.plugin.jellyseerrMoreInfo.open(2, 'tv'), 'result:jellyseerrMoreInfo.open');
  backdrop.resolve();
  await boot.plugin.loader.settled();
  await flush(boot.window);
  assert.deepEqual(plain(boot.calls), [{ path: 'jellyseerrMoreInfo.open', args: [1, 'movie'] }, { path: 'jellyseerrMoreInfo.open', args: [2, 'tv'] }],
    'the older click never opens over the newer one');
});

test('the More Info modal loading in idle time does not wake the page\'s body observers', async t => {
  const added = [];
  const { boot, arrive } = await heldMoreInfo(t);
  const observer = new boot.window.MutationObserver(records => { for (const record of records) added.push(...record.addedNodes); });
  observer.observe(boot.document.body, { childList: true });
  t.after(() => observer.disconnect());
  arrive.resolve();
  await until(() => boot.log.includes('jellyseerr/moreinfo/more-info-modal-init.js'), 'the modal arrived');
  await boot.plugin.loader.settled();
  await flush(boot.window);
  assert.deepEqual(added, [], 'nothing on the page waits for the modal\'s modules, so nothing is nudged');
});

/** Captures the loader's retry timers (pauses of seconds) on `boot`'s window, with a clock to move past them. */
function retryTimers(t, boot) {
  const timers = [];
  const setTimeoutReal = boot.window.setTimeout;
  boot.window.setTimeout = (callback, delay, ...rest) => (delay >= 4000 && delay <= 61000 ? timers.push({ callback, delay }) : setTimeoutReal(callback, delay, ...rest));
  const now = boot.window.Date.now;
  let clock = 0;
  boot.window.Date.now = () => now() + clock;
  t.after(() => { boot.window.setTimeout = setTimeoutReal; boot.window.Date.now = now; });
  /** Moves the clock past the first timer and runs it. */
  const fire = async () => { const timer = timers.shift(); clock += timer.delay; timer.callback(); await until(() => true); await boot.plugin.loader.settled(); await flush(boot.window); };
  return { timers, fire };
}

test('a Person page whose sections did not arrive at all asks for them again after a pause, without another navigation', async t => {
  let offline = true;
  const items = { p1: { Id: 'p1', Type: 'Person' }, m1: { Id: 'm1', Type: 'Movie' } };
  const discovery = resolveGroups(manifest, groups).find(group => group.id === 'seerr-discovery').scripts;
  const options = { items, expectedConsoleErrors: [/Failed to load script 'jellyseerr\/discovery\//],
    bundle: ids => (offline && ids && ids.includes('seerr-discovery') ? { fail: true } : undefined),
    file: name => (offline && discovery.includes(name) ? 'error' : 'ok') };
  const boot = seerrBoot(t, options);
  await boot.booted();
  const { timers, fire } = retryTimers(t, boot);
  await boot.navigate('#/details?id=p1&serverId=s1');
  await until(() => boot.asked.includes('seerr-discovery'), 'the Person page asked for the sections');
  await boot.plugin.loader.settled();
  await flush(boot.window);
  assert.equal(boot.plugin.loader.state()['seerr-discovery'], undefined, 'nothing arrived');
  assert.equal(timers.length, 1, 'a retry is scheduled, as for any group the page needs');
  assert.ok(timers[0].delay >= 5000 && timers[0].delay < 5200, `first pause ${timers[0].delay}`);
  offline = false;
  await fire();
  assert.equal(boot.plugin.loader.state()['seerr-discovery'], 'ready', 'reachable again: loaded with no navigation');
  assert.ok(boot.log.includes('jellyseerr/discovery/person-discovery.js'));
  assert.equal(timers.length, 0);

  // A viewer who has left the Person page by the end of the pause gets no retry there.
  offline = true;
  const left = seerrBoot(t, options);
  await left.booted();
  const retry = retryTimers(t, left);
  await left.navigate('#/details?id=p1&serverId=s1');
  await until(() => left.asked.includes('seerr-discovery'));
  await left.plugin.loader.settled();
  await flush(left.window);
  assert.equal(retry.timers.length, 1);
  await left.navigate('#/details?id=m1&serverId=s1');
  await until(() => left.lookups.includes('m1'));
  offline = false;
  await retry.fire();
  assert.equal(left.asked.filter(list => list === 'seerr-discovery').length, 1, 'a Movie page does not ask for the sections');
});

test('every group a stand-in loads along with its own is a real group after it', async t => {
  const boot = seerrBoot(t);
  await boot.booted();
  const byId = new Map(groups.map(group => [group.id, group]));
  for (const [name, { exports, exportGroups = {} }] of Object.entries(boot.plugin.loader.catalog().groups)) {
    for (const [path, extra] of Object.entries(exportGroups)) {
      assert.ok(exports.includes(path), `${name}: ${path} is not one of its exports`);
      for (const id of extra) assert.ok(byId.get(id)?.after?.includes(name), `${name}: ${id} is not a group after it`);
    }
  }
});

test('Home Screen Sections discover-card handler loads with seerr-api, not core, and opens More Info on the first click', async t => {
  assert.equal(ownerOf.get('jellyseerr/hss-discovery-handler.js'), 'seerr-api');

  const off = seerrBoot(t, { config: { JellyseerrEnabled: false }, real: [...REAL, 'jellyseerr/hss-discovery-handler.js'] });
  await off.booted();
  assert.ok(!off.log.includes('jellyseerr/hss-discovery-handler.js'), 'not loaded when Seerr is off');

  const boot = seerrBoot(t, {
    real: [...MORE_INFO_REAL, 'jellyseerr/hss-discovery-handler.js'],
    modules: moreInfoModules(async () => false),
  });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,seerr-api']);
  assert.ok(boot.log.includes('jellyseerr/hss-discovery-handler.js'), 'loaded at boot with seerr-api when Seerr is on');

  const card = boot.document.createElement('a');
  card.className = 'discover-card';
  card.dataset.tmdbId = '550';
  card.dataset.mediaType = 'movie';
  card.href = 'https://seerr.example/movie/550';
  boot.document.body.appendChild(card);

  const click = new boot.window.MouseEvent('click', { bubbles: true, cancelable: true });
  card.dispatchEvent(click);
  assert.equal(click.defaultPrevented, true, 'first click is intercepted before leaving the page');

  await until(() => boot.calls.length === 1, 'More Info opened from the first discover-card click');
  await boot.plugin.loader.settled();
  assert.deepEqual(boot.asked, ['core,seerr-api', 'seerr-styles,seerr,seerr-more-info']);
  assert.deepEqual(plain(boot.calls), [{ path: 'jellyseerrMoreInfo.open', args: ['550', 'movie'] }]);
});
