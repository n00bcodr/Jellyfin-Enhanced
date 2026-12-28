// Runs test files in a pool of warm processes and yields node:test's reporter events, one file after another.
// `node --test` starts a cold process for every file; loading jsdom, esbuild and the harness 290 times costs more than
// most of the tests. See tests/frontend/README.md "How the suite runs".
import { fork } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import link from '../../runner/all/link.cjs';
import { typeScriptFlags } from '../helpers/discovery.mjs';
import { unpackError } from './errors.mjs';

const worker = fileURLToPath(new URL('./worker.mjs', import.meta.url));
/** A test file with this comment near its top gets a process of its own, which nothing else uses before or after it. */
export const OWN_PROCESS = '// je-test: own-process';
/**
 * Files with this comment and the same word run one after another in one process, because they share something costly
 * that a helper keeps (the parsed client sources). Each is still isolated from the others like any file.
 */
const TOGETHER = /^\/\/ je-test: with (\S+)$/m;
/**
 * V8 settings of the workers. DOM tests allocate a lot that dies young or with its window, so both heaps start large. The
 * processes already keep every core busy, so what V8 would do on further threads only takes time from the others: it
 * collects garbage on the test's own thread, optimizes hot helpers with Maglev after 400 calls (paid back across the
 * ~50 files each longer-lived worker now runs), and leaves out its slowest compiler (TurboFan), as TurboFan rarely pays
 * for itself in a run this short. Before V8 13 (Node 22) TurboFan is the only optimizing compiler in use, so there it stays on.
 */
const NODE_FLAGS = [...typeScriptFlags, '--max-semi-space-size=64', '--initial-old-space-size=1500', '--single-threaded-gc', '--invocation-count-for-maglev=400',
  ...(parseInt(process.versions.v8) >= 13 ? ['--no-turbofan'] : []), ...(process.env.JE_TEST_NODE_FLAGS ?? '').split(' ').filter(Boolean)];
/** A test that is not finished after a day of virtual time waits for something that never happens. It fails at once. */
const TIME_LIMIT = 24 * 60 * 60 * 1000;
/**
 * A worker that has grown past this many bytes is replaced after its file: V8 keeps part of every closed window until a full
 * collection, which costs more than a new process. (At 1 GB most would be replaced shortly before the end of a full run, for 7 %
 * more work.) It bounds the whole run, as run.mjs starts one worker for each 1.3 GB free.
 */
const MAX_RSS = 1.2e9;
/** What a worker needs at its largest, in MB, for a run that shares the machine with other suites (runner/all/link.cjs). */
const MEMORY = 1300;

/** What the watchdog of a process writes when it stops it. */
const STOPPED = /\nje-test: (.*)\n/;

const TOTALS = ['tests', 'suites', 'pass', 'fail', 'cancelled', 'skipped', 'todo'];

/** How long each file took last time, only to start the longest first. Results are never kept. */
function durations(cacheFile) {
  let known = {};
  try { known = JSON.parse(readFileSync(cacheFile, 'utf8')); } catch { /* first run */ }
  return {
    // Without a measurement: by size, and the pages of the admin configuration first.
    of: (file, key) => known[key] ?? statSync(file).size / 40 * (/\/admin\/|media-tags-hub/.test(key) ? 5 : 1),
    save(measured) {
      try {
        mkdirSync(dirname(cacheFile), { recursive: true });
        writeFileSync(`${cacheFile}.${process.pid}`, JSON.stringify({ ...known, ...measured }));
        renameSync(`${cacheFile}.${process.pid}`, cacheFile);
      } catch { /* only a scheduling hint */ }
    },
  };
}

/**
 * Run `files` and yield `{ type, data }` as node:test's reporters expect them, ending with the totals. `report` gets
 * each failing test as it happens, `(file, path)`. A file that kills or blocks its process fails; the others go on.
 */
export async function* runPool(files, { root, env, concurrency, options = {}, timeLimit = TIME_LIMIT, onFailure = () => {} }) {
  const started = performance.now(), key = file => relative(root, file);
  const hints = durations(join(root, 'node_modules/.cache/je-frontend-durations.json')), measured = {};
  const weight = new Map(files.map(file => [file, hints.of(file, key(file))]));
  const own = new Set(), groups = new Map(), units = [];   // a unit: files for one process, in order
  for (const file of files) {
    const head = readFileSync(file, 'utf8').slice(0, 2000), group = TOGETHER.exec(head)?.[1];
    if (head.includes(OWN_PROCESS)) own.add(file);
    if (group && groups.has(group)) { groups.get(group).push(file); continue; }
    const unit = [file];
    if (group) groups.set(group, unit);
    units.push(unit);
  }
  const load = unit => unit.reduce((sum, file) => sum + weight.get(file), 0);
  const queue = units.sort((a, b) => load(b) - load(a)), folder = unit => dirname(unit[0]);
  let lanes = 0;
  /** How long the files not yet begun still take, in ms, with every lane at work. */
  const left = () => queue.reduce((sum, unit) => sum + load(unit), 0) / Math.max(1, lanes);
  /**
   * The next unit for a process that has run files of the folders `seen`. The longest go first, so that all processes
   * end together; as long as that leaves a choice, one from a folder the process knows, because its code is compiled already.
   */
  function pick(seen) {
    if (!queue.length) return [];
    const longest = load(queue[0]), enough = longest * 2 < left() ? 0 : longest / 2;
    const known = queue.findIndex(unit => seen.has(folder(unit)) && load(unit) >= enough);
    const [unit] = queue.splice(Math.max(known, 0), 1);
    seen.add(folder(unit));
    return unit;
  }
  const totals = Object.fromEntries(TOTALS.map(name => [name, 0]));
  const shared = link.connect('test:frontend', files.length > 8 ? 'much' : 'little');
  const waiting = new Set();                                                 // shares asked for and not granted yet
  /** Calls `go` with a share of a machine, or with null when there is no work left to use it for. */
  const ask = (want, go) => {
    const share = shared.ask(want);
    waiting.add(share);
    share.granted.then(granted => { waiting.delete(share); go(granted ? share : null); });
  };
  let finishedFiles = 0;

  // What is ready to be reported, and the wake-up of the generator below.
  const ready = [];
  let wake = () => {}, open = 0;
  const emit = event => { ready.push(event); wake(); };

  /** The events of one file, passed on when it is complete so that files never mix. */
  function record(file) {
    const held = [], names = [], running = [];
    let closed = false, registered = 0, reported = 0;
    return {
      file,
      add({ type, data }) {
        if (closed) return;
        if (data.details?.error) data.details.error = unpackError(data.details.error);
        // Every run in a worker ends with its own plan, totals and summary; the pool reports one set for all files.
        if (type === 'test:summary') return;
        if (type === 'test:plan' && data.nesting === 0) {
          if (options.testNamePatterns || options.testSkipPatterns || options.only) { /* the others are left out on purpose */ }
          else if (reported !== registered) this.broken(`${registered} tests and suites were registered and ${reported} reported`);
          closed = true;
          return;
        }
        if (type === 'test:enqueue') registered++;
        if (type === 'test:dequeue') { running.length = data.nesting; running[data.nesting] = data.name; }
        if (type === 'test:start') { names.length = data.nesting; names[data.nesting] = data.name; }
        if (type === 'test:pass' || type === 'test:fail') {
          reported++;
          // node:test passes a file without tests as one test with the file's name.
          if (type === 'test:pass' && data.name === file) { this.broken('there is no test in it'); return; }
          const suite = data.details?.type === 'suite', error = data.details?.error;
          if (suite) totals.suites++;
          else {
            totals.tests++;
            if (data.skip !== undefined && data.skip !== false) totals.skipped++;
            else if (data.todo !== undefined && data.todo !== false) totals.todo++;
            else if (['cancelledByParent', 'testAborted', 'testTimeoutFailure'].includes(error?.failureType)) totals.cancelled++;
            else totals[type === 'test:pass' ? 'pass' : 'fail']++;
          }
          if (type === 'test:fail') { failed ||= data.todo === undefined; onFailure(file, [...names.slice(0, data.nesting), data.name].join(' > ')); }
        }
        held.push({ type, data });
      },
      output(stream, message) { held.push({ type: `test:${stream}`, data: { file, message } }); },
      /** The file itself failed: its process ended or stopped answering. */
      broken(message) {
        const at = running.length ? ` (last test started: ${running.join(' > ')})` : '';
        const error = Object.assign(new Error(message + at, { cause: message + at }), { code: 'ERR_TEST_FAILURE', failureType: 'testCodeFailure' });
        const common = { file, line: 1, column: 1, nesting: 0, name: relative(process.cwd(), file), testNumber: 1 };
        totals.tests++; totals.fail++; failed = true;
        held.push({ type: 'test:start', data: common }, { type: 'test:fail', data: { ...common, details: { duration_ms: 0, error } } });
        onFailure(file, relative(process.cwd(), file));
      },
      /** It is done: all its tests are known to be there only when node:test ended it with its plan. */
      done() { if (!closed) this.broken('its run did not come to an end'); },
      close() { for (const event of held) emit(event); },
    };
  }
  let failed = false;

  /**
   * One lane: a worker at a time on `host`, replaced when it dies, grows too large or has run a file that wants its own.
   * It has a share of a core while a file runs or a worker starts, and the worker's memory while that lives.
   */
  function lane(host) {
    lanes++;
    let current = null, child = null, used = false, unit = [], seen = new Set(), core = null, early = [];
    const take = () => {
      const ahead = unit.length ? unit : queue[0], mine = child, after = core;
      core = null;
      if (!ahead) { after?.free(); child.send({}); child = null; for (const share of waiting) share.free(); return; }
      // A full run first starts what takes longest: this file, or all that is left here.
      ask({ host, cpu: 1, seconds: Math.max(load(ahead), left()) / 1000, after }, share => {
        if (child !== mine) { share?.free(); return; }                       // it died while it waited
        core = share;
        if (!unit.length) unit = pick(seen);
        const file = unit.shift();
        if (!share || !file) { if (file) unit.unshift(file); take(); return; }
        if (own.has(file) && used) { const old = child; child = null; old.send({}); start(file); return; }
        give(file);
      });
    };
    const give = file => {
      used = true;
      current = record(file);
      child.send({ file, options });
    };
    const settle = () => { current.close(); current = null; shared.progress({ done: ++finishedFiles, total: files.length, failed: totals.fail }); };
    const start = first => {
      const over = () => !first && !unit.length && !queue.length;
      if (over()) return;
      open++;
      used = false; seen = new Set(first ? [dirname(first)] : []);
      ask({ host, mb: MEMORY }, memory => {
        const boot = share => {
          if (memory && share && !over()) { core = share; launch(first, memory); return; }
          share?.free(); memory?.free(); core = null;
          open--; wake();
          start(first);                                                      // if a file is still to be run here
        };
        if (core || !memory) boot(core); else ask({ host, cpu: 1, seconds: 1000, starts: true }, boot);
      });
    };
    const launch = (first, memory) => {
      let reason;                                                            // why its watchdog stopped it
      const settings = { cwd: root, env, execArgv: [...NODE_FLAGS, `--test-timeout=${timeLimit}`], serialization: 'advanced', stdio: ['ignore', 'pipe', 'pipe', 'ipc'] };
      // Its watchdog ends it with this process, and elsewhere with the one that starts it there.
      const mine = child = host.local ? fork(worker, [process.pid], settings) : shared.fork(host, worker, [], settings);
      for (const stream of ['stdout', 'stderr']) mine[stream].setEncoding('utf8').on('data', text => {
        text = text.replace(STOPPED, (_, why) => { reason = why; return ''; });
        if (!text) return;
        if (current && child === mine) current.output(stream, text); else process[stream].write(text);
      });
      mine.on('message', message => {
        if (child !== mine) return;
        if (message.ready) { if (first) { give(first); first = undefined; } else take(); return; }
        // Another machine can go away in the middle of a file, which then runs again: its results count when it is done.
        early.push(...message.events ?? []);
        if (!host.local && !message.done) return;
        for (const event of early) current.add(event);
        early = [];
        if (!message.done) return;
        measured[key(message.file)] = Math.round(message.wall);   // with the time its own child processes took
        const alone = own.has(current.file);
        current.done();
        settle();
        if (alone || message.rss > MAX_RSS) { child = null; mine.send({}); core?.free(); core = null; start(); } else take();
      });
      mine.on('error', () => {});
      mine.on('close', (code, signal) => {
        memory.free();
        if (child === mine) {
          // It ended by itself, in the middle of a file or before its first one.
          child = null;
          core?.free(); core = null;
          if (mine.lost) {
            const rest = [current?.file ?? first, ...unit].filter(Boolean);
            current = null; unit = [];
            if (rest.length) queue.unshift(rest);
            lanes--; lane(LOCAL);
          } else if (current) {
            for (const event of early) current.add(event);
            early = [];
            current.broken(reason ?? `the process ended (${signal ?? `exit code ${code}`}) before the file was finished`);
            settle(); start();
          }
          else { failed = true; queue.length = 0; process.stderr.write(`a test process could not start (${signal ?? `exit code ${code}`})\n`); }
        }
        open--;
        wake();
      });
    };
    start();
  }
  // Alone, this run starts `concurrency` processes. Sharing the machine, it offers one per core and the budget decides.
  let LOCAL = null;
  open++;                                                                    // until the first machine is known
  shared.onHost(host => {
    if (host.local) { LOCAL = host; open--; }
    for (let i = Math.min(shared.shared ? host.cores : concurrency, units.length); i > 0; i--) lane(host);
    wake();
  });
  for (;;) {
    while (ready.length) yield ready.shift();
    if (!open) break;
    await new Promise(resolve => { wake = resolve; });
  }
  hints.save(measured);
  shared.close();

  yield { type: 'test:plan', data: { nesting: 0, count: totals.tests } };
  const duration = performance.now() - started;
  for (const name of TOTALS) yield { type: 'test:diagnostic', data: { nesting: 0, message: `${name} ${totals[name]}`, level: 'info' } };
  yield { type: 'test:diagnostic', data: { nesting: 0, message: `duration_ms ${duration}`, level: 'info' } };
  const { tests, pass, ...rest } = totals;
  yield { type: 'test:summary', data: { file: undefined, success: !failed, duration_ms: duration, counts: { tests, passed: pass, failed: rest.fail, cancelled: rest.cancelled, skipped: rest.skipped, todo: rest.todo, suites: rest.suites, topLevel: tests } } };
  return !failed;
}
