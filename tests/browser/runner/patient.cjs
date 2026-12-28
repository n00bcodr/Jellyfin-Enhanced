// Playwright's own limits of 30 seconds and more are guards that only a hang may reach: an action that never becomes possible,
// an assertion that never comes true. Here they count on a clock that goes slower on a busy machine
// (tests/runner/all/clock.cjs), so that a machine which is only slow never looks like one. Shorter ones, which a spec sets
// because it tries again, stay as they are. Load this right after retry.cjs, before anything else of Playwright.
const { after } = require('../../runner/all/clock.cjs');
const { internal } = require('./api.cjs');

const GUARD = 30_000;                                                        // ms

const { ProgressController } = require(internal('playwright-core/lib/server/progress.js'));
const { TimeoutError } = require(internal('playwright-core/lib/server/errors.js'));
const { run } = ProgressController.prototype;
ProgressController.prototype.run = async function (task, timeout) {
  if (!(timeout >= GUARD)) return run.call(this, task, timeout);
  const stop = after(timeout / 1000, () => { this.abort(new TimeoutError(`Timeout ${timeout}ms exceeded.`)); });
  try { return await run.call(this, task, 0); } finally { stop(); }
};

const id = internal('playwright-core/lib/utils/isomorphic/timeoutRunner.js'), { monotonicTime } = require(internal('playwright-core/lib/utils/isomorphic/time.js'));
const runner = require(id);
require.cache[id].exports = { ...runner, async pollAgainstDeadline(callback, deadline, intervals) {
  const limit = deadline - monotonicTime();
  if (!deadline || limit < GUARD - 1000) return runner.pollAgainstDeadline(callback, deadline, intervals);
  let expire, last;
  const expired = new Promise(resolve => { expire = () => resolve({ over: true }); }), stop = after(limit / 1000, expire);
  let over = false;
  expired.then(() => { over = true; });
  try {
    // It has no end of its own, so its last look is the one after the limit; one that never answers is not waited for.
    const polled = runner.pollAgainstDeadline(async () => {
      if (over) return { continuePolling: false, result: last };
      const looked = await callback();
      last = looked.result;
      return looked;
    }, 0, intervals);
    const first = await Promise.race([polled, expired]);
    return first.over ? { timedOut: true, result: last } : first;
  } finally { stop(); }
} };
