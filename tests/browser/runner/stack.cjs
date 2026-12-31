// Playwright writes down the call stack of every call to it, and of every step it waits for, for the error of one that
// fails: a tenth of what a test process does. Here the stack is captured the same way but only written out when there
// is an error, which reads exactly the same. Load this before the rest of Playwright.
const { internal } = require('./api.cjs');

function capture(from) {
  const { stackTraceLimit } = Error, at = {};
  Error.stackTraceLimit = 50;
  Error.captureStackTrace(at, from);
  Error.stackTraceLimit = stackTraceLimit;
  return at;
}
const lines = at => at.stack.split('\n');

const id = internal('playwright-core/lib/utils/isomorphic/stackTrace.js');
const stackTrace = require(id);
let reading = null;    // the captured stack captureLibraryStackTrace is to parse
function captureRawStack() {
  if (reading) return lines(reading);
  const at = capture(captureRawStack);
  return { [Symbol.iterator]: () => lines(at)[Symbol.iterator]() };    // LongStandingScope spreads it into the error of a closed page
}
require.cache[id].exports = { ...stackTrace, captureRawStack };
const { captureLibraryStackTrace } = require(internal('playwright-core/lib/client/clientStackTrace.js'));
const { ChannelOwner } = require(internal('playwright-core/lib/client/channelOwner.js'));
function read(at, platform) {
  reading = at;
  try { return captureLibraryStackTrace(platform); } finally { reading = null; }
}

// ChannelOwner._wrapApiCall of playwright-core 1.58.2, without its log and with the stack read in `catch`.
ChannelOwner.prototype._wrapApiCall = async function wrapApiCall(call, options) {
  const { zones } = this._platform, outer = zones.current().data();
  if (outer) return await call(outer);
  const at = capture(wrapApiCall);
  const zone = { title: options?.title, internal: options?.internal ?? false, reported: false };
  try {
    const result = await zones.current().push(zone).run(async () => await call(zone));
    if (!options?.internal) this._instrumentation.onApiCallEnd(zone);
    return result;
  } catch (e) {
    const { apiName, frames } = read(at, this._platform);
    if (apiName && !apiName.includes('<anonymous>')) e.message = `${apiName}: ${e.message}`;
    const text = stackTrace.stringifyStackFrames(frames).join('\n');
    e.stack = text.trim() ? `${e.message}\n${text}` : '';
    if (!options?.internal) { zone.error = e; this._instrumentation.onApiCallEnd(zone); }
    throw e;
  }
};
