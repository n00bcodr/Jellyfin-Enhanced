import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { budgetPath, fileSize, groupSizes, manifestSize, measureScenario, scenarios, signInPageFiles } from '../helpers/bundle-budget.mjs';

// scripts/bundle-budgets.json: what a cold Home load downloads and runs under the component-group loader,
// so the gain of loading groups on demand cannot silently regress, and every file of JE's that is fetched beside the
// groups, the loader itself first. Its "description" says how to update it.
// (The whole bundle's own budget, client/bundle-budget.json, is tests/backend/Api/BundleBudgetTests.cs.)

const budget = JSON.parse(readFileSync(budgetPath, 'utf8'));
const UPDATE = 'Run `node scripts/bundle-budgets.mjs` and update scripts/bundle-budgets.json deliberately (see its "description").';
/** Groups too large for the shared per-group ceiling, each covered by the scenario limits instead. */
const CEILING_EXEMPT = new Set(['core', 'tags', 'seerr', 'seerr-discovery', 'settings', 'settings-media-tags']);

/**
 * The stock bundle, core, the loader and the script of the words have no room in modules and raw bytes: growth is caught there. But the same amount of code can pack some bytes
 * larger (another name, another order), so the gzip limits of the stock bundle and of the loader may be this much over the gzip size.
 */
const GZIP_ROOM = 64;

const bytes = ({ rawBytes, gzipBytes }) => `${rawBytes.toLocaleString('en')} raw, ${gzipBytes.toLocaleString('en')} gzip-9 bytes`;
const most = ({ maxRawBytes, maxGzipBytes }) => bytes({ rawBytes: maxRawBytes, gzipBytes: maxGzipBytes });
const within = (size, limit) => size.rawBytes <= limit.maxRawBytes && size.gzipBytes <= limit.maxGzipBytes;

/** Every numeric limit as path -> value, for comparing history entries. */
function numericLeaves(value, prefix = '') {
  if (typeof value === 'number') return [[prefix, value]];
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) => numericLeaves(child, prefix ? `${prefix}.${key}` : key));
}

test('the budget is a ratchet: limits are the last history entry\'s, and an entry that raises a limit says why', () => {
  assert.ok(typeof budget.description === 'string' && budget.description.includes('scripts/bundle-budgets.mjs'));
  const history = budget.history;
  assert.ok(Array.isArray(history) && history.length > 0, 'history has no entries');
  assert.deepEqual(budget.limits, history.at(-1).limits, '"limits" must equal the last history entry\'s limits');
  for (const [index, entry] of history.entries()) {
    assert.match(entry.date, /^\d{4}-\d{2}-\d{2}$/, `history[${index}] needs a date`);
    assert.ok(entry.change && entry.measured && entry.limits, `history[${index}] needs change, measured and limits`);
    const previous = index === 0 ? null : new Map(numericLeaves(history[index - 1].limits));
    const raised = numericLeaves(entry.limits).filter(([path, value]) => !previous || !previous.has(path) || value > previous.get(path)).map(([path]) => path);
    if (raised.length) {
      assert.ok(typeof entry.reason === 'string' && entry.reason.trim().length > 0,
        `history[${index}] (${entry.date}) sets or raises ${raised.join(', ')}, so it needs a non-empty "reason".`);
    }
  }
  assert.deepEqual(Object.keys(budget.limits.scenarios).sort(), Object.keys(scenarios()).sort());
  assert.deepEqual(Object.keys(budget.measured.scenarios).sort(), Object.keys(scenarios()).sort());
});

test('what every visitor loads gets its limits from the sizes the same entry measured, so that no room ever adds up', () => {
  for (const [index, { date, measured, limits }] of budget.history.entries()) {
    if (!limits.files) continue; // The entries before the loader had a limit.
    const start = measured.scenarios.defaults, loader = measured.files['plugin.js'], words = measured.files['enhanced/translations.js'];
    const highest = { 'scenarios.defaults.maxModules': start.modules, 'scenarios.defaults.maxRawBytes': start.rawBytes, 'scenarios.defaults.maxGzipBytes': start.gzipBytes + GZIP_ROOM,
      'files.plugin.js.maxRawBytes': loader.rawBytes, 'files.plugin.js.maxGzipBytes': loader.gzipBytes + GZIP_ROOM,
      'files.enhanced/translations.js.maxRawBytes': words.rawBytes, 'files.enhanced/translations.js.maxGzipBytes': words.gzipBytes, coreMaxRawBytes: measured.groups.core };
    const set = new Map(numericLeaves(limits));
    const over = Object.entries(highest).filter(([path, value]) => !(set.get(path) <= value)).map(([path, value]) => `${path} is ${set.get(path)}, at most ${value}`);
    assert.deepEqual(over, [], `history[${index}] (${date}) leaves room in what every visitor loads. Modules and raw bytes are what the entry measured; ` +
      `the gzip limits of the bundle and of the loader are at most ${GZIP_ROOM} over what it measured, counted anew each time and not from the limit before.`);
  }
});

test('the description names every scenario and every group exempt from the per-group ceiling', () => {
  const listed = /Scenarios: (.*?)\. Also: .*? any one group other than (.*?)\. HOW TO UPDATE/.exec(budget.description);
  assert.ok(listed, 'the description needs "Scenarios: ….", "Also: … any one group other than …." and "HOW TO UPDATE"');
  const [, scenarioText, exemptText] = listed;
  assert.deepEqual([...scenarioText.matchAll(/(\w+) \(/g)].map(([, name]) => name).sort(), Object.keys(scenarios()).sort());
  assert.deepEqual(exemptText.split(/, | and /).sort(), [...CEILING_EXEMPT].sort());
});

for (const [name, scenario] of Object.entries(scenarios())) test(`cold Home load, ${name}: the groups, modules and bytes stay within the budget`, async t => {
  const measured = await measureScenario(t, scenario);
  const limit = budget.limits.scenarios[name];
  const summary = `${name}: ${measured.modules} modules, ${bytes(measured)} (with the loader's ${bytes(measured.loader)} and the other files a first load is ${bytes(measured.firstLoad)})`;
  assert.equal(measured.requests, 1, `${summary}: a cold Home load is one bundle request`);
  assert.deepEqual(measured.groups, budget.measured.scenarios[name].groups,
    `The groups a cold Home load runs for "${name}" changed. If that is intended, ${UPDATE}`);
  assert.ok(measured.modules <= limit.maxModules, `${summary}: over ${limit.maxModules} modules. Load less at boot, or ${UPDATE}`);
  assert.ok(measured.rawBytes <= limit.maxRawBytes, `${summary}: over ${limit.maxRawBytes.toLocaleString('en')} raw bytes. Load less at boot, or ${UPDATE}`);
  assert.ok(measured.gzipBytes <= limit.maxGzipBytes, `${summary}: over ${limit.maxGzipBytes.toLocaleString('en')} gzip-9 bytes. Load less at boot, or ${UPDATE}`);
  if (name === 'allFeaturesOn') {
    const whole = manifestSize().rawBytes;
    const share = budget.limits.allFeaturesOnMaxShareOfManifestRaw;
    assert.ok(measured.rawBytes <= share * whole,
      `${summary}: more than ${share * 100}% of the whole manifest (${whole.toLocaleString('en')} raw bytes). ${UPDATE}`);
  }
});

test('the loader and every other file that a first load fetches beside the bundle stays within its budget', async t => {
  const fetched = new Set(await signInPageFiles(t));
  let stock;
  for (const [name, scenario] of Object.entries(scenarios())) {
    const measured = await measureScenario(t, scenario);
    if (name === 'defaults') stock = measured.firstLoad;
    for (const file of measured.files) fetched.add(file);
  }
  const limits = budget.limits.files;
  assert.deepEqual(Object.keys(limits).sort(), [...fetched].sort(),
    `The files a first load fetches by their own address changed. Every visitor waits for them: let the bundle carry a new one, or give it a limit. ${UPDATE}`);
  const over = [...fetched].map(file => [file, fileSize(file)]).filter(([file, size]) => !within(size, limits[file]))
    .map(([file, size]) => `${file} is ${bytes(size)}, over ${most(limits[file])}`);
  assert.deepEqual(over, [], `A browser loads these at the very start, the loader before anything else of JE's (with stock settings a first load is ${bytes(stock)}). Take something out of them, or ${UPDATE}`);
});

test('a first load with stock settings, everything together, and what comes right after it stay within their budgets', async t => {
  const { files, loader, firstLoad, ahead, ...bundle } = await measureScenario(t, scenarios().defaults);
  const { firstLoad: limit, files: each, scenarios: { defaults } } = budget.limits;
  const sum = [defaults, ...files.map(file => each[file])].reduce((all, one) => ({ maxRawBytes: all.maxRawBytes + one.maxRawBytes, maxGzipBytes: all.maxGzipBytes + one.maxGzipBytes }), { maxRawBytes: 0, maxGzipBytes: 0 });
  assert.deepEqual(limit, sum, `limits.firstLoad is the sum of the limits of its parts (scenarios.defaults, ${files.join(', ')}): when one of them changes, it changes too, and its history entry shows whether a visitor waits for more.`);
  assert.ok(within(firstLoad, limit), `A first load is ${bytes(firstLoad)}, over ${most(limit)}: the loader ${bytes(loader)}, the bundle ${bytes(bundle)}, and ${files.slice(1).join(', ')}. ${UPDATE}`);
  // Generous on purpose, about twice what it was when it was set: nobody waits for this part, so the limit only catches an accident. The
  // maintainer said of such limits: "mostly remove these limits then if they don't really matter. Or set them to be quite high".
  assert.ok(within(ahead, budget.limits.ahead), `What a browser fetches once Home has shown, before anybody opens a title (${ahead.groups.join(', ')}), is ${bytes(ahead)}, over ${most(budget.limits.ahead)}. ${UPDATE}`);
});

test('core stays within its budget and no other group outgrows the per-group ceiling', () => {
  const sizes = groupSizes();
  const core = sizes.find(group => group.id === 'core');
  assert.ok(core.rawBytes <= budget.limits.coreMaxRawBytes,
    `core is ${core.rawBytes.toLocaleString('en')} raw bytes, over ${budget.limits.coreMaxRawBytes.toLocaleString('en')}: it loads on every page. Move code into a group, or ${UPDATE}`);
  const ceiling = budget.limits.groupMaxRawBytes;
  const over = sizes.filter(group => !CEILING_EXEMPT.has(group.id) && group.rawBytes > ceiling).map(group => `${group.id} (${group.rawBytes.toLocaleString('en')})`);
  assert.deepEqual(over, [], `groups over the ${ceiling.toLocaleString('en')}-byte per-group ceiling: split them, or ${UPDATE}`);
});
