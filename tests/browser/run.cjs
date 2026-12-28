#!/usr/bin/env node
// Runs the browser suite. Same specs, same playwright.config.cjs and same assertions as `npx playwright test`, but a few
// processes with one warm browser each run several tests at once and reset their page between tests, instead of
// one process and one browser per worker and a new window per test (tests/browser/README.md, "How the suite runs").
//
//   npm run test:browser -- [file or regex[:line]]... [--project <name>]... [-g|--grep <regex>] [--grep-invert <regex>]
//                           [--reporter list,json] [--workers <n>] [--repeat-each <n>] [--list]
//
// Every other option (--ui, --debug, --headed, --trace, --update-snapshots ...) hands the whole command
// to Playwright Test. JE_BROWSER_WORKERS is the number of tests in flight; the JSON report has Playwright's format and goes
// to PLAYWRIGHT_JSON_OUTPUT_NAME. A test that fails is run again under Playwright Test with a trace, for diagnosis
// only: it stays failed.
const { execFileSync, fork, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const argv = process.argv.slice(2);
const stock = args => spawnSync(process.execPath, [path.join(root, 'node_modules/@playwright/test/cli.js'), 'test', '--config', path.join(__dirname, 'playwright.config.cjs'), ...args], { cwd: root, stdio: 'inherit' }).status ?? 1;

const options = { files: [], project: [], reporter: [] };
for (let i = 0; i < argv.length; i++) {
  const [flag, inline] = argv[i].startsWith('--') && argv[i].includes('=') ? [argv[i].slice(0, argv[i].indexOf('=')), argv[i].slice(argv[i].indexOf('=') + 1)] : [argv[i]];
  const value = () => inline ?? argv[++i];
  if (flag === '--project') { options.project.push(value()); while (inline === undefined && argv[i + 1] && !argv[i + 1].startsWith('-') && !/spec|[/:]/.test(argv[i + 1])) options.project.push(argv[++i]); }
  else if (flag === '-g' || flag === '--grep') options.grep = new RegExp(value());
  else if (flag === '--grep-invert') options.invert = new RegExp(value());
  else if (flag === '--reporter') options.reporter = value().split(',');
  else if (flag === '-j' || flag === '--workers') options.workers = Number(value());
  else if (flag === '--repeat-each') options.repeat = Number(value());
  else if (flag === '--list') options.list = true;
  else if (flag.startsWith('-')) process.exit(stock(argv));
  else options.files.push(argv[i]);
}
for (const name of options.reporter) if (!['list', 'line', 'dot', 'json'].includes(name)) process.exit(stock(argv));

const { browserDir, loadSpec, suitesOf, tests, titles } = require('./runner/api.cjs');
const { still } = require('./runner/still.cjs');
const config = require('./playwright.config.cjs');

const HANG_GUARD = config.timeout, EXPECT_TIMEOUT = config.expect.timeout;    // only a hang gets near them, on any machine

// ---------------------------------------------------------------------------------------------------- the tests
const projects = config.projects.filter(p => !options.project.length || options.project.some(n => new RegExp(`^${n.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`, 'i').test(p.name)));
const unknown = options.project.filter(n => !config.projects.some(p => new RegExp(`^${n.replaceAll('*', '.*')}$`, 'i').test(p.name)));
if (unknown.length) { console.error(`Project(s) ${unknown.map(n => `"${n}"`).join(', ')} not found. Available projects: ${config.projects.map(p => `"${p.name}"`).join(', ')}`); process.exit(1); }
const wanted = options.files.map(text => { const [, file, line] = text.match(/^(.*?)(?::(\d+))?(?::\d+)?$/); return { file: new RegExp(file), line: line && Number(line) }; });
const engineOf = project => project.use.defaultBrowserType || 'chromium';

const suites = [], jobs = [];
for (const name of fs.readdirSync(browserDir).filter(f => f.endsWith('.spec.cjs')).sort()) {
  const file = path.join(browserDir, name);
  const filters = wanted.filter(w => w.file.test(file));
  if (wanted.length && !filters.length) continue;
  const suite = loadSpec(file);
  suites.push(suite);
  const seen = new Set();
  for (const [index, test] of [...tests(suite)].entries()) {
    const title = titles(test).join(' ');
    if (seen.has(title)) throw new Error(`duplicate test title "${title}" in ${name}`);
    seen.add(title);
    if (test.only && process.env.CI) throw new Error(`test.only in ${name}:${test.line}`);
    if (filters.length && !filters.some(f => !f.line || f.line === test.line)) continue;
    test.runs = [];
    const tags = [...suitesOf(test).flatMap(s => s.tags), ...test.tags];
    for (const project of projects) {
      const full = [project.name, name, title, ...tags].join(' ');    // what Playwright matches its grep options against
      if ((options.grep && !options.grep.test(full)) || (options.invert && options.invert.test(full)) || [project.grepInvert ?? []].flat().some(out => out.test(full))) continue;
      const context = project.name + JSON.stringify([...test.fixtures, ...suitesOf(test).flatMap(s => s.use)], (_, v) => (typeof v === 'function' ? undefined : v)) + (suitesOf(test).some(s => s.hooks.some(h => h.type === 'beforeAll')) ? name : '');
      for (let i = 0; i < (options.repeat || 1); i++) {
        const job = { id: jobs.length, file, name, index, test, title: titles(test).join(' › '), project, engine: engineOf(project), context };
        jobs.push(job); test.runs.push(job);
      }
    }
  }
}
const focused = jobs.some(j => j.test.only);
if (focused) for (let i = jobs.length; i--;) if (!jobs[i].test.only) { jobs[i].test.runs = []; jobs.splice(i, 1); }
const label = job => `[${job.project.name}] › tests/browser/${job.name}:${job.test.line}:${job.test.column} › ${job.title}`;
if (options.list) { for (const job of jobs) console.log(`  ${label(job)}`); console.log(`Total: ${jobs.length} tests in ${suites.length} files`); process.exit(0); }
if (!jobs.length) { console.error('Error: No tests found'); process.exit(1); }
const few = jobs.length <= 8 || (options.files.length > 0 && options.files.length <= 8);
const shared = require('../runner/all/link.cjs').connect('test:browser', few ? 'little' : 'much');    // a full run's budget and machines; alone, a stand-in

// ------------------------------------------------------------------------------------------------- the order
// Longest first, from the last run's durations on this machine (only the order depends on them; without them, file
// order). Unknown tests go first.
const outputDir = config.outputDir;
const timings = path.join(path.dirname(outputDir), 'durations.json');
let durations = {};
try { durations = JSON.parse(fs.readFileSync(timings, 'utf8')); } catch { /* first run */ }
const keyOf = job => `${job.project.name} ${job.name} ${job.title}`;
for (const job of jobs) job.expected = durations[keyOf(job)] ?? Infinity;
const queues = {};
for (const job of jobs) (queues[job.engine] ??= []).push(job);
for (const queue of Object.values(queues)) queue.sort((a, b) => b.expected - a.expected || a.id - b.id);

// ---------------------------------------------------------------------------------------------- the processes
const inFlight = Math.max(1, options.workers || Number(process.env.JE_BROWSER_WORKERS) || Math.min(24, os.availableParallelism()));
/** Of a full run's cores: a test waits for its browser part of the time. And what a process with its browsers needs, in MB. */
const CORE = 0.6, MEMORY = { chromium: 700, firefox: 1500 };
/** The time each engine's tests need, to share out the tests in flight so that the engines finish together. */
function shares(engines) {
  const known = e => queues[e].map(j => j.expected).filter(Number.isFinite);
  if (engines.every(e => known(e).length > queues[e].length / 2)) return Object.fromEntries(engines.map(e => [e, known(e).reduce((a, b) => a + b) / known(e).length * queues[e].length]));
  return Object.fromEntries(engines.map(e => [e, queues[e].length * (e === 'firefox' ? 1.6 : 1)]));    // no last run: Firefox takes longer per test
}
const DEFAULT_SLOTS = { chromium: 8, firefox: 3 };
const DEFAULT_MAX = { chromium: 8, firefox: 3 };
function layout(inFlight) {
  const engines = Object.keys(queues);
  const weight = shares(engines);
  const total = engines.reduce((sum, e) => sum + weight[e], 0);
  const customWorkers = Boolean(options.workers || process.env.JE_BROWSER_WORKERS);
  const plan = [];
  for (const engine of engines) {
    const cap = Number(process.env[`JE_BROWSER_${engine.toUpperCase()}_MAX`]) || (customWorkers || shared.shared ? Infinity : DEFAULT_MAX[engine] || Infinity);
    const share = Math.min(queues[engine].length || 1, cap, Math.max(1, Math.round(inFlight * weight[engine] / total)));
    const each = Number(process.env[`JE_BROWSER_${engine.toUpperCase()}_SLOTS`]) || DEFAULT_SLOTS[engine] || 3;
    const processes = Math.ceil(share / each);
    for (let i = 0; i < processes; i++) plan.push({ engine, slots: Math.floor(share / processes) + (i < share % processes ? 1 : 0) });
  }
  return plan;
}

const startedAt = new Date(), t0 = performance.now();
let done = 0;
const list = options.reporter.includes('list');
const report = (job, r) => {
  const bad = r.status !== 'skipped' && r.status !== r.expectedStatus;
  job.result = r; job.outcome = r.status === 'skipped' ? 'skipped' : bad ? 'unexpected' : 'expected';
  done++;
  if (list) console.log(`  ${bad ? '✘' : r.status === 'skipped' ? '-' : '✓'}  ${String(done).padStart(String(jobs.length).length)} ${label(job)} (${r.duration}ms)`);
  shared.progress({ done, total: jobs.length, failed: jobs.filter(j => j.outcome === 'unexpected').length });
  if (!list && bad) console.log(`  ✘  ${label(job)} (${r.duration}ms)`);
};

const fatal = [];
const waiting = new Set(), processes = new Set();
/** Calls `go` with a share of a machine, or with null when there is no test left to use it for. */
function ask(want, go) {
  const share = shared.ask(want);
  waiting.add(share);
  return share.granted.then(granted => { waiting.delete(share); return go(granted ? share : null); });
}
const noMore = () => { if (Object.values(queues).every(queue => !queue.length)) for (const share of waiting) share.free(); };
let local, count = 0;

/** How long an engine's tests still take, in seconds, with all its slots at work: a full run first starts what takes longest. */
const atWork = { chromium: 0, firefox: 0 };
const left = engine => queues[engine].reduce((sum, job) => sum + Math.min(job.expected, 3000), 0) / 1000 / atWork[engine];

/** A test process on `host`, as soon as there is memory for it; `baseURL` is that machine's fixture server. */
function runProcess(host, baseURL, { engine, slots }) {
  const queue = queues[engine], running = ask({ host, mb: MEMORY[engine], seconds: 1 }, memory => memory && queue.length
    ? ask({ host, cpu: 1, seconds: 1000, starts: true }, start => start && queue.length ? serve(host, baseURL, { engine, slots: Math.min(slots, queue.length) }, start) : start?.free()).finally(() => memory.free())
    : memory?.free());
  processes.add(running);
  running.finally(() => processes.delete(running));
}
function serve(host, baseURL, { engine, slots }, start) {
  return new Promise(resolve => {
    const index = count++;
    atWork[engine] += slots;
    const settings = { engine, slots, outputDir, baseURL, guard: HANG_GUARD, expectTimeout: EXPECT_TIMEOUT, updateSnapshots: 'none' };
    const file = path.join(__dirname, 'runner/worker.cjs'), options = { cwd: root, env: { ...process.env, JE_BROWSER_RUNNER: '1' } };
    const child = host.local ? fork(file, [JSON.stringify(settings)], { ...options, ...(engine === 'chromium' ? still() : {}) }) : shared.fork(host, file, [JSON.stringify(settings)], { still: engine === 'chromium', env: { ...options.env, TMPDIR: host.temporary } });
    if (!host.local) for (const stream of ['stdout', 'stderr']) child[stream].on('data', text => process[stream].write(text));
    const held = new Map();    // slot -> the job it runs
    const cores = new Map();   // slot -> its share of the machine
    const contexts = new Map();
    const queue = queues[engine];
    child.on('message', ({ slot, last, fatal: error }) => {
      if (error) { fatal.push(error); return; }
      const after = cores.get(slot) ?? start;    // the test is done, or the browser is up
      cores.delete(slot); if (after === start) start = null;
      if (last) { const job = held.get(slot); held.delete(slot); report(job, { ...last, workerIndex: index, parallelIndex: index }); }
      if (!queue.length) { after?.free(); child.send({ slot, job: null }); noMore(); return; }
      ask({ host, cpu: CORE, seconds: left(engine), after }, core => {
        // Prefer a test whose browser context the slot already has, unless a clearly longer one is waiting.
        const mine = contexts.get(slot);
        let at = mine === undefined ? 0 : queue.findIndex(j => j.context === mine);
        if (at < 0 || (queue[0] && queue[0].expected > 2 * (queue[at].expected + 200) && queue[0].expected !== Infinity)) at = 0;
        const job = ended ? null : queue.splice(at, 1)[0];
        if (!job) { core?.free(); if (!ended) child.send({ slot, job: null }); return; }
        held.set(slot, job); contexts.set(slot, job.context); cores.set(slot, core);
        child.send({ slot, job: { id: job.id, file: job.file, index: job.index, project: job.project.name } });
      });
    });
    let ended = false;
    child.on(host.local ? 'exit' : 'close', (code, signal) => {
      ended = true;
      atWork[engine] -= slots;
      start?.free();
      for (const core of cores.values()) core?.free();
      if (child.lost) {
        // The machine went away. What it was running, and what it would have run, runs here.
        queue.unshift(...held.values());
        if (queue.length) runProcess(local, config.use.baseURL, { engine, slots });
        resolve();
        return;
      }
      for (const job of held.values()) report(job, { status: 'failed', expectedStatus: 'passed', startTime: new Date().toISOString(), duration: 0, timeout: HANG_GUARD, annotations: [], attachments: [],
        errors: [{ message: `the test process ended while this test ran (${signal || `exit ${code}`})` }], workerIndex: index, parallelIndex: index });
      if ((code || signal) && !held.size) fatal.push({ message: `a ${engine} test process ended early (${signal || `exit ${code}`})` });
      resolve();
    });
  });
}

/** Another machine's own fixture server and prepared browsers; without them it takes no browser tests. */
function serverOn(host) {
  return new Promise(resolve => {
    const { TMPDIR, ...env } = process.env;    // that folder is this machine's
    const child = shared.fork(host, path.join(__dirname, 'runner/elsewhere.cjs'), Object.keys(queues), { cwd: root, env });
    for (const stream of ['stdout', 'stderr']) child[stream].on('data', text => process[stream].write(text));
    child.on('message', ({ url, temporary }) => { host.temporary = temporary; resolve(url); });
    child.on('close', () => resolve(null));
  });
}

const json = () => {
  const test = job => ({ timeout: job.result.timeout, annotations: job.result.annotations, expectedStatus: job.result.expectedStatus, projectId: job.project.name, projectName: job.project.name,
    results: [{ workerIndex: job.result.workerIndex, parallelIndex: job.result.parallelIndex, status: job.result.status, duration: job.result.duration, ...(job.result.errors[0] ? { error: job.result.errors[0], errorLocation: job.result.errors[0].location } : {}),
      errors: job.result.errors, stdout: [], stderr: [], retry: 0, startTime: job.result.startTime, annotations: job.result.annotations, attachments: job.result.attachments }],
    status: job.outcome });
  const walk = (suite, file) => {
    const specs = suite.tests.filter(t => t.runs?.length).map(t => ({ title: t.title, ok: t.runs.every(j => j.outcome !== 'unexpected'), tags: [...(t.title.match(/@\S+/g) || []), ...suitesOf(t).flatMap(s => s.tags), ...t.tags].map(tag => tag.slice(1)), tests: t.runs.map(test),
      id: createHash('sha1').update(`${file} ${titles(t).join('\0')}`).digest('hex'), file, line: t.line, column: t.column }));
    const inner = suite.suites.map(s => walk(s, file)).filter(Boolean);
    return specs.length || inner.length ? { title: suite.title, file, column: suite.column, line: suite.line, specs, ...(inner.length ? { suites: inner } : {}) } : null;
  };
  const count = outcome => jobs.filter(j => j.outcome === outcome).length;
  return {
    config: { configFile: path.join(__dirname, 'playwright.config.cjs'), rootDir: browserDir, fullyParallel: true, workers: inFlight, version: require('../../node_modules/@playwright/test/package.json').version,
      projects: projects.map(p => ({ id: p.name, name: p.name, outputDir, testDir: browserDir, retries: 0, repeatEach: 1 })) },
    suites: suites.map(s => walk(s, s.title)).filter(Boolean), errors: fatal,
    stats: { startTime: startedAt.toISOString(), duration: performance.now() - t0, expected: count('expected'), skipped: count('skipped'), unexpected: count('unexpected'), flaky: 0 },
  };
};

/** The failed tests once more, one Playwright worker per test, with a trace: evidence, not a verdict. */
function diagnose(failed) {
  const some = failed.slice(0, 6);
  console.log(`\nDiagnosis only: ${some.length < failed.length ? `the first ${some.length} of ${failed.length}` : 'the'} failed test(s) once more under Playwright Test, with a trace. They stay failed.`);
  // A page whose time a test holds can stop the snapshots of a trace, for good: then the trace ends there.
  const filters = [...new Set(some.map(j => `${j.name}:${j.test.line}`))], names = [...new Set(some.map(j => j.project.name))];
  spawnSync(process.execPath, [path.join(root, 'node_modules/@playwright/test/cli.js'), 'test', '--config', path.join(__dirname, 'playwright.config.cjs'), ...filters, ...names.map(n => `--project=${n}`),
    '--trace=on', '--reporter=line', '--workers=2', '--timeout=30000', `--output=${path.join(path.dirname(outputDir), 'traced')}`], { cwd: root, stdio: 'inherit', timeout: 300000, killSignal: 'SIGKILL', env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: '' } });
  console.log(`Traces: npx playwright show-trace artifacts/browser/traced/<test>/trace.zip`);
}

(async () => {
  await shared.turn;
  require('./runner/temp.cjs').ownTemp(path.dirname(outputDir));
  fs.rmSync(outputDir, { recursive: true, force: true });
  let server;
  if (config.webServer) {
    server = require('./server.cjs').createServer();
    // Any free port unless one was asked for, so that runs in several checkouts never collide.
    await new Promise((resolve, reject) => server.once('error', reject).listen(Number(process.env.JE_BROWSER_PORT || 0), '127.0.0.1', resolve));
    process.env.JE_BROWSER_PORT = String(server.address().port);    // the test processes read the config again
    config.use.baseURL = `http://127.0.0.1:${server.address().port}`;
  }
  execFileSync(process.execPath, [path.join(__dirname, 'runner/prepare.cjs'), ...Object.keys(queues)], { stdio: 'inherit' });    // once per checkout
  const begun = new Promise(resolve => shared.onHost(async host => {
    if (host.local) local = host;
    const url = host.local ? config.use.baseURL : await serverOn(host);
    if (!url) { console.log(`No browser tests on ${host.name}: its browsers or its fixture server did not start (above).`); return; }
    const some = shared.shared ? Math.min(inFlight, Math.ceil(host.cores / CORE)) : inFlight, plan = layout(some);
    const totalSlots = plan.reduce((n, p) => n + p.slots, 0);
    console.log(`Running ${jobs.length} tests, ${host.local ? '' : `on ${host.name} too, `}${totalSlots} at a time (${plan.map(p => `${p.engine}×${p.slots}`).join(' ')})`);
    for (const each of plan) runProcess(host, url, each);
    resolve();
  }));
  await begun;
  while (processes.size) await Promise.all(processes);
  shared.close();
  for (const job of jobs) if (!job.result) report(job, { status: 'failed', expectedStatus: 'passed', startTime: new Date().toISOString(), duration: 0, timeout: HANG_GUARD, annotations: [], attachments: [], errors: [{ message: 'not run: every test process ended' }], workerIndex: -1, parallelIndex: -1 });
  server?.closeAllConnections(); server?.close();

  const failed = jobs.filter(j => j.outcome === 'unexpected');
  for (const [i, job] of failed.entries()) console.log(`\n  ${i + 1}) ${label(job)}\n\n${job.result.errors.map(e => (e.stack || e.message).replace(/^/gm, '    ')).join('\n\n')}`);
  for (const error of fatal) console.log(`\n  Error outside a test:\n${(error.stack || error.message).replace(/^/gm, '    ')}`);
  fs.mkdirSync(path.dirname(timings), { recursive: true });
  for (const job of jobs) if (job.outcome === 'expected') durations[keyOf(job)] = job.result.duration;
  fs.writeFileSync(timings, JSON.stringify(durations));
  if (options.reporter.includes('json')) {
    const text = JSON.stringify(json(), null, 1), to = process.env.PLAYWRIGHT_JSON_OUTPUT_FILE || process.env.PLAYWRIGHT_JSON_OUTPUT_NAME;
    if (to) { fs.mkdirSync(path.dirname(path.resolve(to)), { recursive: true }); fs.writeFileSync(path.resolve(to), text); } else console.log(text);
  }
  const count = outcome => jobs.filter(j => j.outcome === outcome).length;
  console.log(`\n${failed.length ? `  ${failed.length} failed\n${failed.map(j => `    ${label(j)}\n`).join('')}` : ''}${count('skipped') ? `  ${count('skipped')} skipped\n` : ''}  ${count('expected')} passed (${((performance.now() - t0) / 1000).toFixed(1)}s)`);
  if (failed.length && process.env.JE_BROWSER_TRACE_FAILURES !== '0') diagnose(failed);
  process.exit(failed.length || fatal.length ? 1 : 0);
})();
