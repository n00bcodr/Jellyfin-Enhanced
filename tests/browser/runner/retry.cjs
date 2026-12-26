// How soon an assertion that is not true yet is looked at again. Playwright waits 100, 250, 500 and then 1000 ms, for a
// `expect(locator)` as for expect.poll() and toPass(): a seventh of the suite's time went by in those pauses. Only the
// pauses change here: the first look, the matcher, `.not` and the final timeout are Playwright's, and a spec that names
// its own `intervals` keeps them. Load this before anything else of Playwright.
const { internal } = require('./api.cjs');

const PLAYWRIGHT = '100,250,500,1000';
const INTERVALS = [10, 20, 40, 80, 160, 250, 500];
const sooner = intervals => (String(intervals) === PLAYWRIGHT ? [...INTERVALS] : intervals);

const id = internal('playwright-core/lib/utils/isomorphic/timeoutRunner.js');
const runner = require(id);
require.cache[id].exports = { ...runner, pollAgainstDeadline: (callback, deadline, intervals) => runner.pollAgainstDeadline(callback, deadline, sooner(intervals)) };

const { Frame } = require(internal('playwright-core/lib/server/frames.js'));
const { retryWithProgressAndTimeouts } = Frame.prototype;
Frame.prototype.retryWithProgressAndTimeouts = function (progress, intervals, action) { return retryWithProgressAndTimeouts.call(this, progress, sooner(intervals), action); };
