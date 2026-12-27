// The virtual clock of the frontend suite. Importing this module (helpers/runtime/setup.mjs does, and with it every
// shared helper) replaces setTimeout, setInterval, Date and performance.now in this process, and every jsdom window
// follows it (helpers/runtime/jsdom.mjs). Time then passes only when nothing else can run: as soon as the promises,
// immediates and outstanding I/O are done, the clock jumps to the next timer. A wait of three seconds costs
// microseconds, timers always fire in the order of their due time, and no wait can end early or late because the
// machine is busy. See tests/frontend/README.md "Time".
import assert from 'node:assert/strict';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { promisify } from 'node:util';

const require = createRequire(import.meta.url);
const KEY = Symbol.for('je.test.clock');

function install() {
  const timers = require('node:timers'), timersPromises = require('node:timers/promises');
  /** The process's own time, for hang guards and measurements only. */
  const real = {
    setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval, setImmediate: globalThis.setImmediate, clearImmediate: globalThis.clearImmediate,
    Date: globalThis.Date, now: performance.now.bind(performance),
  };
  const RealDate = real.Date;
  /** How long to wait before looking again at something under way since then: 2 % of that, so that a file that waits looks idle to the pool's watchdog. */
  const pause = since => Math.min(20, 1 + (real.now() - since) / 50);

  // ---- time ----------------------------------------------------------------------------------------------------
  let elapsed = 0;                                    // virtual milliseconds since the last reset
  let startPerformance = real.now(), startDate = RealDate.now();
  const now = () => startPerformance + elapsed;
  const dateNow = () => Math.floor(startDate + elapsed);

  // ---- timers: a binary heap by due time, then by creation ----------------------------------------------------
  const heap = [];
  let sequence = 0, live = 0, unreferenced = 0;       // `unreferenced`: how many of the live ones do not keep Node running
  const before = (a, b) => a.due < b.due || (a.due === b.due && a.order < b.order);
  function push(timer) {
    let i = heap.length;
    heap.push(timer);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!before(timer, heap[parent])) break;
      heap[i] = heap[parent]; i = parent;
    }
    heap[i] = timer;
  }
  function pop() {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= heap.length) break;
        if (child + 1 < heap.length && before(heap[child + 1], heap[child])) child++;
        if (!before(heap[child], last)) break;
        heap[i] = heap[child]; i = child;
      }
      heap[i] = last;
    }
    return top;
  }
  /** The next timer that has not been cleared. */
  function peek() {
    while (heap.length && !heap[0].entry) pop();
    return heap.length ? heap[0].timer : null;
  }

  // A heap slot is a small record, so clearing or refreshing a timer only marks its slot stale.
  function enqueue(timer) {
    const slot = { due: timer.due, order: timer.order, entry: true, timer };
    timer.slot = slot; live++; if (!timer.referenced) unreferenced++;
    push(slot);
    schedule();
  }
  function dequeue(timer) {
    timer.cleared = true;
    if (!timer.slot) return;
    timer.slot.entry = false; timer.slot.timer = null; timer.slot = null; live--; if (!timer.referenced) unreferenced--;
  }
  const known = new Map();                            // numeric id -> timer, for clearTimeout(Number(timer))
  let nextId = 1;
  class Timeout {
    constructor(callback, delay, args, repeat) {
      delay = Number(delay);
      if (!(delay >= 1 && delay <= 2147483647)) delay = 1;   // as Node does
      this.callback = callback; this.args = args; this.delay = Math.trunc(delay); this.repeat = repeat;
      this.referenced = true; this.cleared = false; this.slot = null; this.id = 0;
      this.arm();
    }
    arm() { this.cleared = false; this.due = elapsed + this.delay; this.order = ++sequence; enqueue(this); }
    ref() { if (this.slot && !this.referenced) unreferenced--; this.referenced = true; return this; }
    unref() { if (this.slot && this.referenced) unreferenced++; this.referenced = false; return this; }
    hasRef() { return this.referenced; }
    refresh() { dequeue(this); this.arm(); return this; }
    close() { dequeue(this); return this; }
    [Symbol.toPrimitive]() { if (!this.id) { this.id = nextId++; known.set(this.id, this); } return this.id; }
    [Symbol.dispose]() { dequeue(this); }
  }
  const mustBeFunction = callback => {
    if (typeof callback !== 'function') throw Object.assign(new TypeError(`The "callback" argument must be of type function. Received ${String(callback)}`), { code: 'ERR_INVALID_ARG_TYPE' });
  };
  function setTimeout(callback, delay, ...args) { mustBeFunction(callback); return new Timeout(callback, delay, args, false); }
  function setInterval(callback, delay, ...args) { mustBeFunction(callback); return new Timeout(callback, delay, args, true); }
  function clearTimeout(timer) {
    if (timer instanceof Timeout) dequeue(timer);
    else if (typeof timer === 'number' || typeof timer === 'string') { const found = known.get(Number(timer)); if (found) dequeue(found); }
    else if (timer && typeof timer === 'object') real.clearTimeout(timer);           // made before the clock was installed
  }

  // ---- immediates: real ones, counted, so time never jumps while one waits --------------------------------------
  let immediates = 0;
  const pendingImmediates = new Set();
  function setImmediate(callback, ...args) {
    mustBeFunction(callback);
    immediates++;
    const handle = real.setImmediate(() => { if (pendingImmediates.delete(handle)) immediates--; callback(...args); });
    pendingImmediates.add(handle);
    return handle;
  }
  function clearImmediate(handle) { if (pendingImmediates.delete(handle)) immediates--; real.clearImmediate(handle); }

  // ---- work outside this event loop: time keeps the real pace until it is done ----------------------------------
  let outstanding = 0;
  const handles = () => { let count = 0; for (const type of process.getActiveResourcesInfo()) if (type !== 'Immediate' && type !== 'Timeout') count++; return count; };
  // The process's own pipes: never a test's work. A request (Node 22 is still closing the file of the module it has just loaded) is over
  // soon: counted here, it would hide one later piece of work, such as an answer of a server, for as long as the process lives.
  const own = () => process.getActiveResourcesInfo().filter(type => !/^(Immediate|Timeout)$|Req|(Connect|Write|Shutdown)Wrap$/.test(type)).length;
  let ownHandles = own();
  const busyOutside = () => outstanding > 0 || handles() > ownHandles;
  const track = (owner, names) => {
    for (const name of names) {
      const original = owner?.[name];
      if (typeof original !== 'function') continue;
      const wrapped = function (...args) {
        const result = Reflect.apply(original, this, args);
        if (typeof result?.then === 'function') { outstanding++; const done = () => { outstanding--; }; result.then(done, done); }
        return result;
      };
      Object.defineProperty(wrapped, 'name', { value: name });
      try { Object.defineProperty(owner, name, { configurable: true, writable: true, enumerable: true, value: wrapped }); } catch { /* not replaceable: its wait is simply not tracked */ }
    }
  };
  track(Object.getPrototypeOf(globalThis.crypto.subtle), ['digest', 'sign', 'verify', 'encrypt', 'decrypt', 'generateKey', 'importKey', 'deriveBits', 'deriveKey']);
  track(require('node:fs').promises, ['readFile', 'writeFile', 'readdir', 'stat', 'mkdir', 'rm', 'access', 'mkdtemp']);

  // ---- the pump: one timer per event-loop turn, so promise jobs and immediates run between timers as in Node ------
  let scheduled = false, lastReal = 0;
  let waitingSince = 0;                               // since when only work outside the event loop is under way
  let waiting = [];                                   // resolvers of turn()
  function schedule() { if (!scheduled) { scheduled = true; real.setImmediate(pump); } }
  const wake = idle => { const list = waiting; waiting = []; for (const resolve of list) resolve(idle); };
  function pump() {
    scheduled = false;
    const timer = peek();
    if (!timer) {
      if (!waiting.length) { waitingSince = 0; return; }
      const outside = immediates === 0 && busyOutside();
      if (outside) {
        waitingSince ||= real.now();
        scheduled = true; real.setTimeout(() => { scheduled = false; wake(false); if (live) schedule(); }, pause(waitingSince));
      } else { waitingSince = 0; wake(immediates === 0); }
      return;
    }
    // Only timers that would not keep Node running are left (a test's own time limit): turn() reports that nothing is
    // left to happen, and does not let one fire while something waits for it.
    if (waiting.length && live === unreferenced && immediates === 0 && !busyOutside()) { wake(true); schedule(); return; }
    // An immediate comes before every timer except one that is due (0 and 1 ms are the same delay in Node).
    if (timer.due > elapsed + 1 && immediates > 0) { wake(false); schedule(); return; }
    if (timer.due > elapsed && busyOutside()) {
      // Something outside this process's event loop is still at work: let time pass as it does, until it is done.
      const at = real.now();
      if (lastReal) elapsed = Math.min(timer.due, elapsed + (at - lastReal));
      lastReal = at;
      if (timer.due > elapsed) { wake(false); scheduled = true; waitingSince ||= at; real.setTimeout(pump, Math.min(timer.due - elapsed, pause(waitingSince))); return; }
    } else lastReal = 0;
    if (timer.due > elapsed) elapsed = timer.due;
    waitingSince = 0;
    dequeue(timer);
    timer.cleared = false;
    schedule();
    try { Reflect.apply(timer.callback, timer, timer.args); } finally {
      if (timer.repeat && !timer.cleared && !timer.slot) timer.arm();
      wake(false);
    }
  }

  // ---- Date ---------------------------------------------------------------------------------------------------
  // Same prototype and statics as the realm's own Date, so instanceof, constructor and Object.prototype.toString agree.
  const dateSource = `(function (now) {
    const Real = Date;
    const Virtual = function Date(...args) {
      if (new.target === undefined) return new Real(now()).toString();
      return Reflect.construct(Real, args.length ? args : [now()], new.target === Virtual ? Real : new.target);
    };
    for (const key of Reflect.ownKeys(Real)) if (key !== 'now') Object.defineProperty(Virtual, key, Object.getOwnPropertyDescriptor(Real, key));
    Object.defineProperty(Virtual, 'now', { configurable: true, enumerable: false, writable: true, value: function now_() { return now(); } });
    Object.defineProperty(Virtual.now, 'name', { value: 'now' });
    Object.defineProperty(Real.prototype, 'constructor', { configurable: true, enumerable: false, writable: true, value: Virtual });
    Object.defineProperty(globalThis, 'Date', { configurable: true, enumerable: false, writable: true, value: Virtual });
  })`;
  (0, eval)(dateSource)(dateNow);

  const define = (owner, name, value) => { owner[name] = value; };
  for (const [name, value] of Object.entries({ setTimeout, clearTimeout, setInterval, clearInterval: clearTimeout, setImmediate, clearImmediate })) {
    Object.defineProperty(globalThis, name, { configurable: true, enumerable: true, writable: true, value });
    define(timers, name, value);
  }
  const later = (value, options, start, stop) => new Promise((resolve, reject) => {
    const signal = options?.signal;
    if (signal?.aborted) { reject(abortError(signal)); return; }
    const onAbort = () => { stop(handle); reject(abortError(signal)); };
    const handle = start(() => { signal?.removeEventListener('abort', onAbort); resolve(value); });
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  const abortError = signal => Object.assign(new Error('The operation was aborted', { cause: signal.reason }), { name: 'AbortError', code: 'ABORT_ERR' });
  timersPromises.setTimeout = (delay, value, options) => later(value, options, done => setTimeout(done, delay), clearTimeout);
  timersPromises.setImmediate = (value, options) => later(value, options, done => setImmediate(done), clearImmediate);
  timersPromises.setInterval = async function* (delay, value) { for (;;) { await timersPromises.setTimeout(delay); yield value; } };
  setTimeout[promisify.custom] = timersPromises.setTimeout;
  setImmediate[promisify.custom] = timersPromises.setImmediate;
  performance.now = now;
  syncBuiltinESMExports();

  const clock = {
    real, pause, now, dateNow, dateSource, setTimeout, clearTimeout, setInterval, setImmediate,
    /** Virtual milliseconds since the file started. */
    get elapsed() { return elapsed; },
    /** Timers waiting to fire. */
    get pending() { return live; },
    /** Whether anything at all can still happen by itself. */
    get idle() { return live === 0 && immediates === 0 && !busyOutside(); },
    /** One event-loop turn, in which at most one timer fires. Resolves to true when nothing is left to happen. */
    turn: () => new Promise(resolve => { waiting.push(resolve); schedule(); }),
    /** Make it `ms` later at once, as after the machine slept: every waiting timer is still as far away as before. */
    skip(ms) { elapsed += ms; for (const slot of heap) { slot.due += ms; if (slot.timer) slot.timer.due += ms; } },
    /** Drop every timer and immediate and start again from the real time (between test files). */
    reset() {
      for (const slot of heap) if (slot.timer) slot.timer.slot = null;
      heap.length = 0; live = 0; unreferenced = 0; known.clear();
      for (const handle of pendingImmediates) real.clearImmediate(handle);
      pendingImmediates.clear(); immediates = 0; outstanding = 0;
      ownHandles = own();
      elapsed = 0; startPerformance = real.now(); startDate = RealDate.now(); lastReal = 0; waitingSince = 0;
      wake(true);
    },
  };
  return clock;
}

/** One clock per process, whatever the number of copies of this module. */
export const clock = globalThis[KEY] ??= install();
export const real = clock.real;

/**
 * Let `ms` milliseconds pass: everything due in that time happens, in order, and nothing later. The same as
 * `await new Promise(done => setTimeout(done, ms))`.
 */
export const advance = (ms = 0) => new Promise(done => { clock.setTimeout(done, ms); });

/**
 * Let all work that is under way finish: promises, immediates, zero-delay timers and what they start, for `ms`
 * virtual milliseconds (default 50: longer than any chain of zero-delay timers, shorter than the debounces and
 * animations of the product, which a test advances past explicitly).
 */
export const settle = (ms = 50) => advance(ms);

/**
 * Wait until `predicate()` is truthy and return its value. Checked after every event-loop turn; fails as soon as
 * nothing is left that could make it true, or after `within` virtual milliseconds. Never depends on the machine.
 */
export async function until(predicate, message = 'the expected state was never reached', { within = 10_000 } = {}) {
  const end = clock.elapsed + within;
  let idle = 0;
  for (;;) {
    const value = predicate();
    if (value) return value;
    if (idle > 1 || clock.elapsed > end) break;
    idle = await clock.turn() ? idle + 1 : 0;
  }
  assert.fail(typeof message === 'function' ? message() : message);
}
