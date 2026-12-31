// A warm test process: it loads the shared runtime once, then runs the test files the pool sends, one after another.
// What a file may leave behind in the process (environment, globals, listeners, timers, the time) is put back before
// the next one. Module instances stay loaded, so a helper may keep immutable caches (sources, parsed pages) but never
// state that a test depends on.
import { watch } from './watchdog.cjs';
import { clock } from '../helpers/runtime/clock.mjs';
import { packError } from './errors.mjs';
// jsdom is most of a process's start-up. The fixtures of pool.test.mjs do not need it.
if (process.env.JE_TEST_DOM !== '0') await import('../helpers/runtime/setup.mjs');
const { mock, run } = await import('node:test');               // after the clock is installed, so its time limits follow it

const watchdog = watch(Number(process.argv[2]) || process.ppid);   // the pool gives its id, as it may be gone by now
process.setMaxListeners(0);                              // each file may register its own 'exit' clean-up
process.stdout.write(''); process.stderr.write('');      // opened now, so their pipes are not taken for a test's work

const EVENTS = ['unhandledRejection', 'uncaughtException', 'uncaughtExceptionMonitor', 'beforeExit', 'warning', 'message'];
/** Remember the process as it is; the returned function puts it back. ('exit' listeners stay: they clean up at exit.) */
function snapshot() {
  const env = { ...process.env }, cwd = process.cwd();
  const globals = new Map(Reflect.ownKeys(globalThis).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const listeners = new Map(EVENTS.map(name => [name, process.listeners(name)]));
  return () => {
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
    for (const [key, value] of Object.entries(env)) if (process.env[key] !== value) process.env[key] = value;
    if (process.cwd() !== cwd) process.chdir(cwd);
    for (const key of Reflect.ownKeys(globalThis)) if (!globals.has(key) && typeof key === 'string') Reflect.deleteProperty(globalThis, key);
    for (const [key, descriptor] of globals) {
      const now = Object.getOwnPropertyDescriptor(globalThis, key);
      if (descriptor.configurable && (!now || now.value !== descriptor.value || now.get !== descriptor.get)) Object.defineProperty(globalThis, key, descriptor);
    }
    for (const [name, kept] of listeners) for (const listener of process.listeners(name)) if (!kept.includes(listener)) process.removeListener(name, listener);
    process.exitCode = undefined;
  };
}

async function runFile(file, options) {
  const restore = snapshot();
  clock.reset();
  const started = clock.real.now();
  let events = [], ended = false;
  const running = [];                                    // the names of the test under way and of those around it
  watchdog.progress('');
  const flush = () => { if (events.length) process.send({ file, events }); events = []; };
  process.once('exit', flush);                           // the file ends the process: what it did until then still counts
  const stream = run({ ...options, files: [file], isolation: 'none', concurrency: 1 });
  const finished = new Promise(resolve => {
    stream.on('data', ({ type, data }) => {
      data = { ...data };
      if (data.details?.error) data.details = { ...data.details, error: packError(data.details.error) };
      events.push({ type, data });
      if (type === 'test:dequeue') { running.length = data.nesting; running[data.nesting] = data.name; watchdog.progress(running.join(' > ')); }
      if (type === 'test:pass' || type === 'test:fail') watchdog.progress();
      if (type === 'test:fail') flush();                 // a failure shows at once, not when the file is done
    });
    stream.on('end', () => { ended = true; resolve(); });
  });
  // node:test closes a run in this process when the process is about to exit, so say so as soon as the event loop has
  // nothing left to do. (A test that hangs has a time limit pending, set by pool.mjs; the clock goes there at once and it fails.)
  let quiet = 0, busySince = started;
  const watch = () => {
    if (ended) return;
    quiet = clock.idle ? quiet + 1 : 0;
    if (quiet > 0) busySince = clock.real.now();
    if (quiet > 3) { process.emit('beforeExit', 0); quiet = -1000; }
    if (quiet > 0) clock.real.setImmediate(watch); else clock.real.setTimeout(watch, clock.pause(busySince));
  };
  clock.real.setImmediate(watch);
  await finished;
  process.off('exit', flush);
  mock.reset();
  restore();
  flush();
  watchdog.rest();
  process.send({ file, done: true, wall: clock.real.now() - started, rss: process.memoryUsage().rss });
}

process.on('disconnect', () => process.exit(1));         // the runner is gone
process.on('message', ({ file, options }) => { if (file) runFile(file, options); else process.exit(0); });
process.send({ ready: true });
