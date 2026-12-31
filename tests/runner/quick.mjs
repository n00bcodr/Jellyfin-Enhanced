// The inner loop: `node tests/runner/quick.mjs <plan.json>`, started by `scripts/restructure-gates.sh quick`, which selects
// the tests. It type-checks and builds the client, refreshes the inventory and runs the selected node, Playwright and dotnet
// tests, each step as early as its inputs allow:
//
//   at once            the client build; the tests of SOURCE_ONLY, which read no generated file
//   after the build    the inventory (when package.json has it); the other node tests; the dotnet tests (the plugin embeds the built client)
//   after everything   the Playwright specs, which need the machine
//
// When nothing the build reads changed since the last run, the build will write nothing, so everything starts at once.
// Both are only guesses about the order. What counts is checked afterwards: every test process records what it reads
// (reads.mjs), and tests that read a file before the build or the inventory changed it run again. No result is kept
// between runs. A source that changes while quick runs fails the run, since its parts may have seen different trees.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import machine from './all/machine.cjs';

const LEDGER = 'client/generated-manifest.json', INVENTORY = 'docs/rewrite/migration-inventory.json';
const FAILURES = 'tests/baselines/npm-failures.txt';
/** Tests that read the client's sources but nothing the build writes (if one does after all, it runs again). */
const SOURCE_ONLY = /^tests\/frontend\/(guards\/|architecture\/(feature-boundaries|file-size|feature-map)\.test\.mjs$)/;
/** Files whose change cannot make the build write something. */
const NOT_BUILT = /^(tests|docs|artifacts|images|css|tools|contracts)\/|\.(cs|md)$|\/js\/locales\//;
const CURRENT = 'node_modules/.cache/je-quick/built.json';

const plan = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const root = process.cwd(), work = mkdtempSync(join(tmpdir(), 'je-quick-')), began = performance.now();
const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts;
const running = new Set(), took = [];
let failed = false;
if (process.env.JE_QUICK_DOTNET === '0' && (plan.dotnet.length || plan.contracts)) {
  Object.assign(plan, { dotnet: [], contracts: false, skipped: 'dotnet tests skipped (JE_QUICK_DOTNET=0): the changed .cs files are not compiled or tested' });
}

const say = text => process.stderr.write(`${text}\n`);
const step = text => {
  say(`\n== QUICK: ${text}`);
  if (process.env.JE_GATE_TRACE) writeFileSync(process.env.JE_GATE_TRACE, `${Date.now() / 1000}\t${process.pid}\tQUICK: ${text}\n`, { flag: 'a' });
};
const fail = text => { failed = true; if (text) say(text); };

process.on('exit', () => rmSync(work, { recursive: true, force: true }));
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { for (const child of running) child.kill(signal); process.exit(1); });

/** Run a program; its output is kept, so that parts that run at the same time do not mix, and shown by show(). */
function start(label, command, args, env = {}) {
  const from = performance.now(), output = [];
  return new Promise(resolve => {
    const child = spawn(command, args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child);
    for (const stream of ['stdout', 'stderr']) child[stream].on('data', data => output.push([stream, data]));
    child.on('error', error => output.push(['stderr', `${error.message}\n`]));
    child.on('close', (code, signal) => {
      running.delete(child);
      took.push(`${label} ${((performance.now() - from) / 1000).toFixed(1)}`);
      resolve({ code: code ?? 1, signal, says: pattern => pattern.exec(output.map(([, data]) => data).join('')), show() { for (const [stream, data] of output) process[stream].write(data); } });
    });
  });
}
/** A package.json script, without the time npm itself takes. */
const script = name => start(name, 'sh', ['-c', `PATH="$PWD/node_modules/.bin:$PATH"; ${scripts[name]}`]);

const git = async (...args) => (await promisify(execFile)('git', args, { cwd: root, maxBuffer: 1 << 28 })).stdout.split('\0').filter(Boolean);
const signature = path => { const s = lstatSync(path, { bigint: true, throwIfNoEntry: false }); return s ? `${s.size} ${s.mtimeNs} ${s.ino}` : 'missing'; };
/** Every file git does not ignore, with what changes when it is written. */
const tree = async () => new Map((await git('ls-files', '-coz', '--exclude-standard')).map(path => [path, signature(path)]));
const differences = (a, b) => [...new Set([...a.keys(), ...b.keys()])].filter(path => (a.get(path) ?? 'missing') !== (b.get(path) ?? 'missing'));
const ledger = () => { try { return JSON.parse(readFileSync(LEDGER, 'utf8')).outputs ?? {}; } catch { return {}; } };
const lines = path => { try { return readFileSync(path, 'utf8').split('\n').filter(Boolean); } catch { return []; } };

const buildInputs = files => {
  const hash = createHash('sha256').update(`${process.version} ${root}`);
  for (const tool of ['typescript', 'esbuild', 'tsc-rs']) hash.update(signature(`node_modules/${tool}/package.json`));
  for (const path of [...files.keys()].sort()) if (!NOT_BUILT.test(path)) hash.update(`${path} ${files.get(path)}\n`);
  return hash.digest('hex');
};

// All of it has one place in the line of this machine's runs; its steps then take their cores for themselves.
const place = machine.joinMachine({ group: root, name: 'quick', most: 2 * availableParallelism(), line: 'much' });
await place.turn;

step(`features ${plan.features.join(' ') || '(none; architecture and guards only)'}`);
const before = await tree();
const generated = new Set([LEDGER, INVENTORY, ...Object.keys(ledger())]);
let guess;
try { guess = JSON.parse(readFileSync(CURRENT, 'utf8')) === buildInputs(before); } catch { guess = false; }

// The selection was made a moment before `before`: a file edited in between would not have been considered.
const selection = Promise.all([git('diff', '--name-only', '-z', plan.base), git('ls-files', '-oz', '--exclude-standard')]).then(([a, b]) => {
  const chosen = new Set(plan.changed), now = new Set([...a, ...b]);
  return [...chosen.symmetricDifference(now)];
});

let pools = 0;
/** Files of the frontend suite in its pool of processes. `seen`: the tree when they start. */
function frontend(files, seen) {
  const id = ++pools, results = join(work, `results-${id}`), reads = join(work, `reads-${id}`);
  const flags = [process.env.JE_TEST_NODE_FLAGS, `--import=${pathToFileURL(fileURLToPath(new URL('./reads.mjs', import.meta.url)))}`];
  return { files, seen, results, reads, done: files.length ? start('node tests', process.execPath, ['tests/frontend/run.mjs', ...reporters(results), ...files],
    { JE_READS: reads, JE_TEST_NODE_FLAGS: flags.filter(Boolean).join(' ') }) : null };
}
/** Test files of other suites (the client build's), as `npm run test:client-build` runs them. */
function others(files) {
  const results = join(work, 'results-other');
  const processes = process.env.JE_TEST_CONCURRENCY || (availableParallelism() > 5 ? availableParallelism() - 1 : 4);
  return { files, results, done: files.length ? start('node --test', process.execPath, ['--test', '--test-timeout=300000', `--test-concurrency=${processes}`,
    ...reporters(results), ...files], { TZ: 'UTC', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' }) : null };
}
const reporters = results => ['--test-reporter=spec', '--test-reporter-destination=stdout',
  `--test-reporter=${join(root, 'scripts/restructure-gates-reporter.mjs')}`, `--test-reporter-destination=${results}`];

/** What the tests of a pool read, listed or could have read of the generated files that changed after they started. */
function outdated(pool, now) {
  const changed = differences(pool.seen, now).filter(path => generated.has(path));
  if (!changed.length) return undefined;
  const written = new Set(changed), appeared = changed.filter(path => (pool.seen.get(path) ?? 'missing') === 'missing' || now.get(path) === 'missing');
  const recorded = lines(pool.reads);
  if (!new Set(recorded).isSupersetOf(new Set(pool.files.map(file => `r ${file}`)))) return 'files nobody recorded';
  for (const line of recorded) {
    const kind = line[0], path = line.slice(2);
    if (kind === 'r' && written.has(path)) return path;
    if (kind === 'l' && appeared.some(file => path === '' || file.startsWith(`${path}/`))) return `the list of ${path || 'all files'}`;
    if (kind === 's') return `whatever ${path} reads`;
  }
  return undefined;
}

/**
 * What a recorded affected map (affected.py) adds to the features' tests: the test files and Playwright specs whose traced
 * inputs the change touches. Asked after the build, because tests read what is built. It never takes a file away.
 */
async function affected() {
  if (!existsSync(process.env.JE_AFFECTED_MAP || 'node_modules/.cache/je-affected/map.json')) return;
  const { stdout } = await promisify(execFile)('python3', ['tests/runner/affected.py', 'select', '--json'], { cwd: root, maxBuffer: 1 << 28 }).catch(() => ({}));
  if (!stdout) return void say('QUICK: the affected map could not be read; the feature map decides');
  const { all, suites, recorded } = JSON.parse(stdout);
  if (all) return void say(`QUICK: the affected map selects everything (${all}); the feature map decides`);
  const from = suite => recorded.includes(suite) ? suites[suite] ?? [] : [];
  const files = [...from('frontend'), ...from('client-build')].filter(file => !plan.files.includes(file));
  plan.files.push(...files);
  plan.specs = from('browser');
  say(`QUICK: the affected map adds ${files.length} node test file(s) and ${plan.specs.length} spec(s)`);
  const added = files.filter(isFrontend);
  otherFiles.push(...files.filter(file => !isFrontend(file)));
  if (added.length) node.push(frontend(added, after));
}

const early = [], backendTests = plan.dotnet.length > 0;
const isFrontend = file => file.startsWith('tests/frontend/');
const frontendFiles = plan.files.filter(isFrontend), otherFiles = plan.files.filter(file => !isFrontend(file));
const atOnce = guess ? frontendFiles : frontendFiles.filter(file => SOURCE_ONLY.test(file));
const dotnet = () => start('dotnet tests', 'python3', ['tests/backend/fast.py', ...plan.dotnet]);

const build = script('client:build');
if (atOnce.length) early.push(frontend(atOnce, before));
let backend = backendTests && guess ? dotnet() : null;
const contracts = plan.contracts ? script('contracts:check') : null;

const built = await build;
built.show();
let after = await tree();
for (const path of Object.keys(ledger())) generated.add(path);
const inTime = () => ((performance.now() - began) / 1000).toFixed(1);
const node = [...early];
let othersRun = null;
if (built.code) {
  fail(`QUICK: the client build failed after ${inTime()} s`);
  const left = frontendFiles.length - atOnce.length + otherFiles.length;
  if (left || plan.specs.length || (backendTests && !backend)) {
    say(`QUICK: not run, because they test the built client: ${[left && `${left} node test files`, plan.specs.length && `${plan.specs.length} Playwright spec(s)`,
      backendTests && !backend && 'the dotnet tests'].filter(Boolean).join(', ')}`);
  }
} else {
  // What the build wrote must be what it says it wrote (nobody else's edit, no half-written file).
  const outputs = ledger();
  for (const path of differences(before, after)) {
    if (path in outputs && createHash('sha256').update(readFileSync(path)).digest('hex') !== outputs[path]) fail(`QUICK: ${path} is not what the client build wrote; run quick again`);
  }
  const inventory = scripts['inventory:rewrite'] ? script('inventory:rewrite') : { code: 0 };
  const late = frontendFiles.filter(file => !atOnce.includes(file));
  if (late.length) node.push(frontend(late, after));
  if (backendTests && !backend) backend = dotnet();
  await affected();
  const listed = await inventory;
  if (listed.code) { listed.show(); fail('QUICK: the inventory step failed'); }
  after = new Map(after).set(INVENTORY, signature(INVENTORY));
  othersRun = others(otherFiles);
  if (othersRun.done) node.push(othersRun);
}

step(`${plan.files.length} node test files (failures ratcheted by name vs ${FAILURES})`);
const results = [];
for (let pool of node) {
  let ended = await pool.done;
  const read = !built.code && pool.seen && outdated(pool, after);
  if (read) {
    say(`QUICK: ${pool.files.length} node test files started before the build had changed ${read}; running them again`);
    pool = frontend(pool.files, after);
    ended = await pool.done;
  }
  ended.show();
  const found = lines(pool.results);
  if (!found.length) fail(`QUICK: node wrote no results (exit ${ended.signal ?? ended.code})`);
  else if (ended.code && !found.some(line => line.startsWith('FAIL '))) fail(`QUICK: node ended with ${ended.signal ?? `exit ${ended.code}`} but named no failing test`);
  results.push(...found);
}
const failures = results.filter(line => line.startsWith('FAIL ')).map(line => line.slice(5));
say(`QUICK: node ${results.filter(line => line.startsWith('PASS ')).length} passed, ${failures.length} failed`);
const known = new Set(lines(FAILURES)), fresh = [...new Set(failures)].filter(name => !known.has(name)).sort();
if (fresh.length) fail(`QUICK: failing test(s) not in ${FAILURES}:\n${fresh.map(name => `  ${name}`).join('\n')}`);

if (contracts) {
  step('contracts (a source of the generated client contracts changed)');
  const checked = await contracts;
  checked.show();
  if (checked.code) fail('QUICK: the generated contracts are not current: npm run contracts:generate');
}
let leftThere = 0;                                                          // C# tests that were skipped in a run that passed
if (backend) {
  let ended = await backend;
  // fast.py hashes every input itself; only a build output written after it had looked can be missing from its run.
  if (guess && !built.code && differences(before, after).some(path => generated.has(path) && path !== INVENTORY)) {
    say('QUICK: the dotnet tests started before the build had changed the client; running them again');
    ended = await dotnet();
  }
  step(`dotnet tests for ${plan.features.join(' ') || 'Architecture'}`);
  ended.show();
  if (ended.code) fail();
  leftThere = Number(ended.says(/^Passed!.*Skipped: (\d+)/m)?.[1] ?? 0);
}
if (plan.skipped) step(plan.skipped);
if (plan.specs.length && !built.code) {
  step(`${plan.specs.length} Playwright spec(s) the change can reach (chromium)`);
  const port = process.env.JE_BROWSER_PORT || await new Promise(resolve => { const server = createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); }); });
  const ended = await start('Playwright', process.execPath, ['tests/browser/run.cjs', '--project=chromium', ...plan.specs], { JE_BROWSER_PORT: String(port) });
  ended.show();
  if (ended.code) fail();
}

const end = await tree();
const edited = [...new Set([...differences(before, end).filter(path => !generated.has(path)), ...differences(after, end), ...(await selection).filter(path => !generated.has(path))])];
if (edited.length) {
  fail(`QUICK: changed while quick ran, so this result is not about one state of the files; run it again:\n${edited.slice(0, 20).map(path => `  ${path}`).join('\n')}${edited.length > 20 ? `\n  ... ${edited.length - 20} more` : ''}`);
} else if (!built.code) {
  try { mkdirSync(dirname(CURRENT), { recursive: true }); writeFileSync(CURRENT, JSON.stringify(buildInputs(end))); } catch { /* only decides the order next time */ }
}
for (const note of plan.notes) say(`QUICK: note: ${note}`);
// A pass says what it is a pass of: what was left out, and what fails and is known to.
const left = results.filter(line => line.startsWith('SKIP ')).length, expected = new Set(failures).size;
const tests = (count, kind) => count && `${count} skipped ${kind} test${count > 1 ? 's' : ''}`;
const notRun = [plan.skipped.replace(/:.*/s, ''), tests(left, 'node'), tests(leftThere, 'dotnet')].filter(Boolean).join(', ');
const aside = failed ? '' : `${notRun && `; not run: ${notRun}`}${expected ? `; ${expected} known failure${expected > 1 ? 's' : ''}` : ''}`;
say(`QUICK: ${failed ? 'failed' : 'passed'} in ${inTime()} s (${took.join(', ')})${aside}`);
place.close();
process.exitCode = failed ? 1 : 0;
