// Stops a test process that its own tests keep from stopping: a thread of its own (watchdog-thread.cjs) looks at it four
// times a second (more often for a short limit), so neither an endless loop nor the virtual clock can hold it up. The process is killed, with the reason
// on stderr, when
// - no test started or ended while it used JE_TEST_STUCK_AFTER seconds of CPU time (120), or in 2.5 times as long without
//   using (almost) any. CPU time, and turns of the thread instead of the clock, so a slow or a suspended machine is no reason;
// - it has more than JE_TEST_MAX_MEMORY MB of memory (2500; the pool replaces a process at 1200 between two files);
// - the process that started it is gone, however that ended.
const { join } = require('node:path');
const { Worker } = require('node:worker_threads');

const NAME = 1000;                                        // bytes kept of the running test's name
const limits = { stuckAfter: Number(process.env.JE_TEST_STUCK_AFTER) || 120, maxMemory: (Number(process.env.JE_TEST_MAX_MEMORY) || 2500) * 1e6 };

/**
 * Watch this process, whose parent is `parent`. While a file runs, call `progress(name)` whenever a test starts or ends;
 * `rest()` says that none runs. Until the first `progress` only the memory and the parent are watched.
 */
exports.watch = function watch(parent = process.ppid) {
  const shared = new SharedArrayBuffer(8 + NAME), state = new Int32Array(shared, 0, 2), text = Buffer.from(shared, 8);
  let count = 0;
  new Worker(join(__dirname, 'watchdog-thread.cjs'), { workerData: { shared, parent, ...limits }, execArgv: [], env: {}, resourceLimits: { maxYoungGenerationSizeMb: 1 } }).unref();
  return {
    progress(name) {
      if (name !== undefined) state[1] = text.write(name);
      Atomics.store(state, 0, ++count);
    },
    rest() { state[1] = 0; Atomics.store(state, 0, 0); },
  };
};
