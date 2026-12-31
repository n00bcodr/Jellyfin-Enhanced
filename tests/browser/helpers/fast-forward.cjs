// Time a test moves by hand, inside the current document only (page.clock stays in its context for good, which a shared
// page cannot have). `controlTime(page)` goes after the navigation and before the scripts under test:
// setTimeout, setInterval, requestAnimationFrame, requestIdleCallback, Date and performance.now are then driven by one
// clock. By default the clock runs with real time and `fastForward(page, ms)` jumps ahead, running every timer that
// falls due on the way, in order and at its own time; with { paused: true } nothing is due until fastForward says so.
// Between two timers the page gets a real turn of its event loop, so promise chains they start have settled. A test
// therefore never waits for a delay, and a busy machine cannot make a delay fire early or late.

/** Runs in the page. */
function install({ paused, start }) {
  if (window.jeTime) throw new Error('controlTime was already called in this document');
  const real = { setTimeout: window.setTimeout.bind(window), clearTimeout: window.clearTimeout.bind(window), frame: window.requestAnimationFrame.bind(window),
    cancelFrame: window.cancelAnimationFrame.bind(window), perf: performance.now.bind(performance), Date: window.Date };
  const base = real.perf();
  const epoch = start ?? real.Date.now();
  const perfBase = base;
  let jumped = 0;
  let stopped = paused ? 0 : null;
  // The clock, in ms since installation.
  const now = () => (stopped !== null ? stopped : real.perf() - base + jumped);
  const timers = new Map();
  let ids = 1e6;
  const FRAME = 16;

  const arm = timer => {
    if (stopped !== null) return;
    if (timer.frame) timer.handle = real.frame(() => { timer.handle = null; fire(timer); });
    else timer.handle = real.setTimeout(() => { timer.handle = null; fire(timer); }, Math.max(0, timer.due - now()));
  };
  const disarm = timer => {
    if (timer.handle == null) return;
    (timer.frame ? real.cancelFrame : real.clearTimeout)(timer.handle);
    timer.handle = null;
  };
  const add = timer => { timer.id = ++ids; timers.set(timer.id, timer); arm(timer); return timer.id; };
  const remove = id => { const timer = timers.get(id); if (timer) { timers.delete(id); disarm(timer); } };
  function fire(timer) {
    if (timers.get(timer.id) !== timer) return;
    if (timer.every === undefined) timers.delete(timer.id);
    else { timer.due = Math.max(now(), timer.due) + timer.every; arm(timer); }
    timer.run();
  }
  const schedule = (callback, delay, args, every) => {
    const wait = Math.max(0, Number(delay) || 0);
    // An interval of 0 still moves time on, as browsers clamp it.
    return add({ due: now() + wait, every: every ? Math.max(1, wait) : undefined, run: () => (typeof callback === 'function' ? callback.apply(window, args) : (0, eval)(String(callback))) });
  };
  window.setTimeout = (callback, delay, ...args) => schedule(callback, delay, args, false);
  window.setInterval = (callback, delay, ...args) => schedule(callback, delay, args, true);
  window.clearTimeout = window.clearInterval = remove;
  window.requestAnimationFrame = callback => add({ frame: true, due: (Math.floor(now() / FRAME) + 1) * FRAME, run: () => callback(performance.now()) });
  window.cancelAnimationFrame = remove;
  window.requestIdleCallback = callback => add({ due: now() + 1, run: () => callback({ didTimeout: false, timeRemaining: () => 50 }) });
  window.cancelIdleCallback = remove;
  performance.now = () => perfBase + now();
  window.Date = new Proxy(real.Date, {
    construct: (Target, args, self) => Reflect.construct(Target, args.length ? args : [Math.floor(epoch + now())], self === window.Date ? Target : self),
    apply: () => new real.Date(Math.floor(epoch + now())).toString(),
    get: (Target, key) => (key === 'now' ? () => Math.floor(epoch + now()) : Reflect.get(Target, key)),
  });

  // A real turn of the event loop: queued tasks and every microtask they lead to run first.
  const channel = new MessageChannel();
  const waiting = [];
  channel.port1.onmessage = () => waiting.shift()();
  const turn = () => new Promise(resolve => { waiting.push(resolve); channel.port2.postMessage(0); });

  window.jeTime = {
    turn,
    real: real.perf,
    /** `count` real frames: layout and paint done, the browser's own observers notified. */
    frames: count => new Promise(resolve => { const step = () => (count-- > 0 ? real.frame(step) : resolve()); step(); }),
    async forward(ms) {
      await turn();
      const target = now() + ms;
      const running = stopped === null;
      stopped = now();
      for (const timer of timers.values()) disarm(timer);
      for (;;) {
        let next = null;
        for (const timer of timers.values()) if (timer.due <= target && (!next || timer.due < next.due)) next = timer;
        if (!next) break;
        stopped = Math.max(stopped, next.due);
        // An error in a timer reaches window.onerror, as it would from a real one, and the clock goes on.
        try { fire(next); } catch (error) { reportError(error); }
        await turn();
      }
      stopped = Math.max(stopped, target);
      if (running) {
        jumped = stopped - (real.perf() - base);
        stopped = null;
        for (const timer of timers.values()) arm(timer);
      }
    },
  };
}

/** Take over the current document's clock. `start` sets the date (ms since 1970); `paused` stops time between jumps. */
const controlTime = (page, { paused = false, start } = {}) => page.evaluate(install, { paused, start });
/**
 * Move that clock `ms` ahead, running everything due on the way. The browser gets two real frames before and after, so
 * what it reports by itself (IntersectionObserver, ResizeObserver, scroll) is in too: after it, `ms` have passed for the
 * page in every respect, and "nothing happened" can be asserted.
 */
const fastForward = (page, ms) => page.evaluate(async ms => {
  await window.jeTime.frames(2);
  await window.jeTime.forward(ms);
  await window.jeTime.frames(2);
  await window.jeTime.forward(0);
}, ms);

module.exports = { controlTime, fastForward };
