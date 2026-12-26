// The part of `@playwright/test` the specs use, for tests/browser/runner. A spec is an ordinary Playwright spec: it
// requires '@playwright/test' and runs unchanged under `npx playwright test` (traces, UI mode, debugging). Under
// tests/browser/run.cjs that name resolves to this module, which records the same tests (title, position, options, hooks,
// fixtures) without loading Playwright Test into every process. Anything not listed here throws, so a spec cannot
// silently lose a check.
const Module = require('node:module');
const path = require('node:path');

const browserDir = path.resolve(__dirname, '..');
const modules = path.resolve(browserDir, '../../node_modules');
/** A file inside an installed package, past its `exports` map. */
const internal = file => path.join(modules, file);

let loading = null;   // { file, suite } while a spec file is being required
let expect = null;    // the real expect (test processes only)
let currentInfo = () => null;
let devices;

/** file:line:column of the caller's caller, as Playwright records it. */
function location() {
  const { stackTraceLimit } = Error;
  Error.stackTraceLimit = 6;
  const { prepareStackTrace } = Error;
  Error.prepareStackTrace = (_, sites) => sites.map(s => ({ file: s.getFileName(), line: s.getLineNumber(), column: s.getColumnNumber() }));
  const sites = {}; Error.captureStackTrace(sites, location);
  const frames = sites.stack;
  Error.prepareStackTrace = prepareStackTrace; Error.stackTraceLimit = stackTraceLimit;
  return frames.find(f => f.file !== __filename) || frames[0];
}

/** The tags of a test's or describe block's details, `{ tag: '@name' }`. */
const tagsOf = details => (details && typeof details === 'object' && details.tag ? [details.tag].flat() : []);

const newSuite = (title, parent, at) => ({ title, parent, line: at?.line || 0, column: at?.column || 0, tags: [], use: [], hooks: [], skips: [], suites: [], tests: [] });

function define(fixtures, modifier, title, details, fn) {
  if (typeof details === 'function') fn = details;
  if (!loading) throw new Error('test() is only allowed while a spec file loads');
  const at = location();
  loading.suite.tests.push({ title, fn, tags: tagsOf(details), suite: loading.suite, fixtures, modifier, file: loading.file, line: at.line, column: at.column });
}
function describe(title, details, fn) {
  if (typeof title === 'function') { fn = title; title = ''; } else if (typeof details === 'function') fn = details;
  const suite = newSuite(title, loading.suite, location());
  suite.tags = tagsOf(details);
  loading.suite.suites.push(suite);
  loading.suite = suite;
  try { fn(); } finally { loading.suite = suite.parent; }
}
const unsupported = name => () => { throw new Error(`${name} is not supported by tests/browser/runner (add it to runner/api.cjs, or run this spec with npx playwright test)`); };
describe.configure = ({ mode, timeout, retries } = {}) => {
  if (mode === 'serial' || retries) unsupported('test.describe.configure({ mode: "serial" | retries })')();
  if (timeout !== undefined) loading.suite.timeout = timeout;
};
for (const name of ['only', 'skip', 'fixme', 'serial', 'parallel']) describe[name] = unsupported(`test.describe.${name}`);

/** test.skip()/fixme()/fail() inside a test (condition form) and test.skip(title, fn) at file level. */
function modifier(type, fixtures) {
  return (...args) => {
    if (loading) {
      if (typeof args[0] === 'string' && typeof args.at(-1) === 'function') { define(fixtures, type, args[0], args.at(-1)); return; }
      if (typeof args[0] === 'function') { loading.suite.skips.push({ type, condition: args[0], reason: args[1] }); return; }
      if (!args.length || args[0]) loading.suite.skips.push({ type, condition: () => true, reason: args[1] });
      return;
    }
    const info = currentInfo();
    if (!info) throw new Error(`test.${type}() is only allowed in a spec file or a test`);
    info[type](...args);
  };
}

function makeTest(fixtures) {
  const test = (title, details, fn) => define(fixtures, null, title, details, fn);
  test.describe = describe;
  test.use = options => { loading.suite.use.push(options); };
  for (const hook of ['beforeEach', 'afterEach', 'beforeAll', 'afterAll']) test[hook] = (title, fn) => { loading.suite.hooks.push({ type: hook, fn: fn || title, fixtures }); };
  test.only = (title, details, fn) => { define(fixtures, null, title, details, fn); loading.suite.tests.at(-1).only = true; };
  for (const type of ['skip', 'fixme', 'fail', 'slow']) test[type] = modifier(type, fixtures);
  test.setTimeout = ms => { if (loading) loading.suite.timeout = ms; else currentInfo().setTimeout(ms); };
  test.info = () => { const info = currentInfo(); if (!info) throw new Error('test.info() can only be called while a test runs'); return info; };
  test.step = async (title, body) => body({ skip: unsupported('step.skip'), attach: (...a) => currentInfo().attach(...a) });
  test.extend = more => makeTest([...fixtures, more]);
  return test;
}

const facade = {
  test: makeTest([]),
  defineConfig: config => config,
  get devices() { return devices ??= require(internal('playwright-core/lib/server/deviceDescriptorsSource.json')); },
  // While titles are being collected nothing asserts; a call at file level is a mistake in the spec.
  get expect() { return expect || unsupported('expect() outside a test'); },
};

const load = Module._load;
Module._load = function (request, ...rest) {
  return request === '@playwright/test' || request === 'playwright/test' ? facade : load.call(this, request, ...rest);
};

/** Requires a spec afresh (its own module instance, like a Playwright worker's) and returns its root suite. */
function loadSpec(file) {
  const mine = Object.keys(require.cache).filter(f => f.startsWith(browserDir + path.sep) && !f.startsWith(__dirname + path.sep));
  for (const f of mine) delete require.cache[f];
  loading = { file, suite: newSuite(path.relative(browserDir, file), null) };
  const root = loading.suite;
  try { require(file); } finally { loading = null; }
  return root;
}

/** Every test of a root suite, in file order. */
function* tests(suite) {
  const entries = [...suite.tests, ...suite.suites].sort((a, b) => a.line - b.line);
  for (const entry of entries) if (entry.suites) yield* tests(entry); else yield entry;
}
/** Describe titles, then the test's: what follows the file name in Playwright's titlePath. */
function titles(test) {
  const out = [test.title];
  for (let s = test.suite; s.parent; s = s.parent) if (s.title) out.unshift(s.title);
  return out;
}
const suitesOf = test => { const out = []; for (let s = test.suite; s; s = s.parent) out.unshift(s); return out; };

module.exports = {
  browserDir, internal, loadSpec, tests, titles, suitesOf, facade,
  connect(realExpect, info) { expect = realExpect; currentInfo = info; },
};
