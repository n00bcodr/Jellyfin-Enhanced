// A test process of tests/browser/run.cjs: `slots` tests at a time, each in a window of its own. The parent
// hands out tests one by one ({ file, index, project }) and receives a result for each.
const { AsyncLocalStorage } = require('node:async_hooks');
const fs = require('node:fs');
const path = require('node:path');
const { browserDir, connect, internal, loadSpec, suitesOf, tests, titles } = require('./api.cjs');

const { engine, slots, outputDir, baseURL, guard, expectTimeout, updateSnapshots } = JSON.parse(process.argv[2]);
const config = require('../playwright.config.cjs');
const running = new AsyncLocalStorage();
const current = () => running.getStore();

// Playwright's own expect. Its web assertions need no TestInfo; toHaveScreenshot does, so it alone is given one
// (with one set, every other assertion would also record a trace step and its stack).
const { launch } = require('./browser.cjs');
const { after, clock } = require('../../runner/all/clock.cjs');
const globals = require(internal('playwright/lib/common/globals.js'));
let snapshotInfo = null;
require.cache[internal('playwright/lib/common/globals.js')].exports = { ...globals, currentTestInfo: () => snapshotInfo };
const expectModule = require(internal('playwright/lib/matchers/expect.js'));
const { toHaveScreenshot } = require(internal('playwright/lib/matchers/toMatchSnapshot.js'));
const { end, lifetime, scope } = require('./fixtures.cjs');
const expect = expectModule.expect.configure({ timeout: expectTimeout }).extend({
  // The matcher reads the TestInfo before its first await, so the variable is only ever set inside this call.
  toHaveScreenshot(...args) {
    snapshotInfo = current().snapshots();
    try { return toHaveScreenshot.apply({ ...this, _stepInfo: undefined }, args); } finally { snapshotInfo = null; }
  },
});
connect(expect, current);

const contextOptions = ['acceptDownloads', 'bypassCSP', 'colorScheme', 'deviceScaleFactor', 'extraHTTPHeaders', 'geolocation', 'hasTouch', 'httpCredentials',
  'ignoreHTTPSErrors', 'isMobile', 'javaScriptEnabled', 'locale', 'offline', 'permissions', 'proxy', 'reducedMotion', 'serviceWorkers', 'storageState', 'timezoneId', 'userAgent', 'viewport'];
const optionDefaults = { acceptDownloads: true, bypassCSP: false, colorScheme: 'light', hasTouch: false, ignoreHTTPSErrors: false, isMobile: false, javaScriptEnabled: true,
  locale: 'en-US', offline: false, serviceWorkers: 'allow', viewport: { width: 1280, height: 720 } };

const active = new Set();    // the tests running now
class SkipError extends Error {}
const safe = text => text.replace(/[\x00-\x2C\x2E-\x2F\x3A-\x40\x5B-\x60\x7B-\x7F]+/g, '-');
const short = text => { if (text.length <= 100) return text; const hash = require('node:crypto').createHash('sha1').update(text).digest('hex').slice(0, 5); return `${text.slice(0, 47)}-${hash}-${text.slice(-46)}`; };

class Info {
  constructor(test, project, index) {
    Object.assign(this, { title: test.title, file: test.file, line: test.line, column: test.column, fn: test.fn, project, config, retry: 0, repeatEachIndex: 0,
      workerIndex: index, parallelIndex: index, annotations: [], attachments: [], errors: [], expectedStatus: 'passed', status: 'passed', snapshotSuffix: process.platform });
    this.titlePath = [path.relative(browserDir, test.file), ...titles(test)];
    this.outputDir = path.join(outputDir, safe(short(`${this.titlePath[0].replace(/\.spec\.cjs$/, '')}-${this.titlePath.slice(1).join(' ')}`)) + `-${project.name}`);
    this.snapshotDir = `${test.file}-snapshots`;
    this.timeout = guard;
  }
  get error() { return this.errors[0]; }
  /** Declared limits stay a hang guard here: a busy machine must not fail a test. */
  setTimeout(ms) { this.timeout = ms === 0 ? 0 : Math.max(guard, ms); this.rearm?.(); }
  outputPath(...parts) {
    const file = path.join(this.outputDir, ...parts);
    if (path.relative(this.outputDir, file).startsWith('..')) throw new Error(`The outputPath is not allowed outside of the parent directory: ${file}`);
    fs.mkdirSync(this.outputDir, { recursive: true });
    return file;
  }
  snapshotPath(name) { const { name: base, ext } = path.parse(name); return path.join(this.snapshotDir, `${base}-${safe(this.project.name)}-${this.snapshotSuffix}${ext}`); }
  async attach(name, { path: file, body, contentType } = {}) {
    const text = typeof body === 'string';
    this.attachments.push({ name, contentType: contentType || (text ? 'text/plain' : 'application/octet-stream'), ...(file ? { path: file } : { body: Buffer.from(body).toString('base64') }) });
  }
  skip(...args) { this.mark('skip', 'skipped', args); }
  fixme(...args) { this.mark('fixme', 'skipped', args); }
  fail(...args) { this.mark('fail', 'failed', args); }
  slow() { /* limits are hang guards */ }
  mark(type, status, args) {
    if (args.length && !(typeof args[0] === 'function' ? args[0]({ browserName: engine }) : args[0])) return;
    this.annotations.push({ type, description: args[1] });
    this.expectedStatus = status;
    if (status === 'skipped') throw new SkipError(args[1]);
  }
  /** What toHaveScreenshot reads from a TestInfo. */
  snapshots() {
    return {
      config: { updateSnapshots }, _projectInternal: { expect: config.expect || {} },
      _getOutputPath: name => this.outputPath(name),
      _resolveSnapshotPaths: (_, name) => {
        if (typeof name !== 'string') throw new Error('toHaveScreenshot needs a file name here');
        return { absoluteSnapshotPath: this.snapshotPath(name), relativeOutputPath: name };
      },
      _failWithError: error => this.errors.push(error),
    };
  }
}

const builtin = slot => ({
  playwright: slot.playwright, browser: slot.browser, browserName: engine, headless: true, baseURL,
  context: async ({}, use) => { await use(await slot.context()); },
  page: async ({ context }, use) => { await use(context.pages()[0] || await context.newPage()); },
  request: async ({}, use) => { const request = await slot.playwright.request.newContext(); await use(request); await request.dispose(); },
});

/** beforeAll and afterAll run once per slot that has a test of their suite: Playwright's "once per worker process". */
async function hooksOfSlot(slot, suites, type, fixtures, info) {
  for (const s of suites) for (const h of s.hooks) if (h.type === type && !slot.ran.has(h)) {
    slot.ran.add(h);
    if (/^\s*(?:async\s*)?\w*\s*\(\s*\{[^}]*\b(?:page|context)\b/.test(h.fn.toString())) throw new Error(`"context" and "page" fixtures are not supported in "${type}"`);
    const args = await fixtures.args(h.fn);
    await slot.keeping(() => h.fn(args, info));
  }
}

async function runTest(slot, test, project) {
  const suites = suitesOf(test);
  const info = new Info(test, project, slot.index);
  const layers = [builtin(slot), { ...config.use, ...project.use, baseURL }, ...test.fixtures, ...suites.flatMap(s => s.use)];
  const options = { baseURL };
  for (const name of contextOptions) { const layer = layers.findLast(l => Object.hasOwn(l, name)); const v = layer ? layer[name] : optionDefaults[name]; if (v !== undefined) options[name] = v; }
  slot.begin(options);
  const fixtures = scope(layers, info, slot.fixtures);
  slot.layers = layers;
  const fail = error => { info.errors.push(error); if (info.status === 'passed') info.status = 'failed'; };
  const step = async body => { try { await body(); } catch (e) { if (e instanceof SkipError) info.status = 'skipped'; else fail(e); } };

  let notLate = () => {}, timedOut;
  const started = performance.now(), patient = clock();    // a guard that a busy machine does not hurry
  const expired = new Promise(resolve => {
    info.rearm = () => { notLate(); if (info.timeout) notLate = after(info.timeout / 1000 - patient(), () => { timedOut = true; resolve(); }); };
  });
  active.add(info);
  info.rearm();
  const body = running.run(info, async () => {
    await step(async () => {
      for (const s of suites) for (const m of s.skips) if (m.condition({ browserName: engine, ...options })) info[m.type](true, m.reason);
      if (test.modifier) info[test.modifier]();
      await fixtures.auto();
      await hooksOfSlot(slot, suites, 'beforeAll', fixtures, info);
      for (const s of suites) for (const h of s.hooks) if (h.type === 'beforeEach') await h.fn(await fixtures.args(h.fn), info);
      await test.fn(await fixtures.args(test.fn), info);
    });
    for (const s of [...suites].reverse()) for (const h of [...s.hooks].reverse()) if (h.type === 'afterEach') await step(async () => h.fn(await fixtures.args(h.fn), info));
    for (const e of await fixtures.close()) fail(e);
  });
  await Promise.race([body, expired]);
  notLate();
  if (timedOut) { info.status = 'timedOut'; info.errors.unshift(new Error(`Test hung: no result within the ${info.timeout / 1000} s guard`)); }
  const bad = info.status !== 'skipped' && info.status !== info.expectedStatus;
  await slot.end({ fresh: bad || timedOut, reason: timedOut ? 'Test timeout exceeded.' : 'Test ended.' });
  active.delete(info);
  if (timedOut) await Promise.race([body, new Promise(r => setTimeout(r, 5000).unref())]);
  return { info, duration: Math.round(performance.now() - started) };
}

const describeError = e => {
  const error = e instanceof Error || e?.message ? e : { message: String(e) };
  const stack = error.stack || String(error.message);
  const at = stack.split('\n').map(l => l.match(/\(?((?:\/|file:)[^()]*\.spec\.cjs):(\d+):(\d+)\)?$/)).find(Boolean);
  return { message: `${error.name && !String(error.message).startsWith(error.name) ? `${error.name}: ` : ''}${error.message}`, stack, ...(at ? { location: { file: at[1], line: +at[2], column: +at[3] } } : {}) };
};

const waiting = new Map();
process.on('message', ({ slot, job }) => { const resolve = waiting.get(slot); waiting.delete(slot); resolve(job); });
process.on('disconnect', () => process.exit(1));
const next = (slot, last) => new Promise(resolve => { waiting.set(slot, resolve); process.send({ slot, last }); });

// A rejection nobody awaited fails the test it belongs to, or every test that was running when that is unknown.
process.on('unhandledRejection', error => {
  const owner = current();
  if (!active.size && !owner) { process.send({ fatal: describeError(error) }); return; }
  for (const info of owner ? [owner] : active) { info.errors.push(error); if (info.status === 'passed') info.status = 'failed'; }
});

(async () => {
  const launchOptions = config.projects.find(p => (p.use.defaultBrowserType || p.name) === engine)?.use.launchOptions;
  // Chromium's windows are independent of each other, so the slots share one browser. Firefox has one pointer and one
  // active window per process: a click or a new window in one test ends :hover in another. There each slot has its own.
  // Launch lazily on a slot's first job so spare slots never pay browser startup when the queue empties early.
  let shared = null;
  const getBrowser = () => (engine === 'firefox' ? launch(engine, launchOptions) : (shared ??= launch(engine, launchOptions)));
  const browsers = new Set();
  await Promise.all(Array.from({ length: slots }, async (_, n) => {
    let browser = null, slot = null;
    const perProject = new Map();    // project -> what Playwright would keep in that project's worker process
    let last;
    for (let job; (job = await next(n, last));) {
      if (!slot) {
        browser = await getBrowser();
        browsers.add(browser);
        slot = Object.assign(browser.slot(), { index: n });
      }
      const project = config.projects.find(p => p.name === job.project);
      if (!perProject.has(job.project)) perProject.set(job.project, { specs: new Map(), ran: new Set(), fixtures: lifetime(), after: new Map() });
      Object.assign(slot, perProject.get(job.project));
      if (!slot.specs.has(job.file)) slot.specs.set(job.file, [...tests(loadSpec(job.file))]);
      const test = slot.specs.get(job.file)[job.index];
      const startTime = new Date().toISOString();
      const { info, duration } = await runTest(slot, test, project);
      last = { id: job.id, startTime, duration, status: info.status, expectedStatus: info.expectedStatus, annotations: info.annotations, attachments: info.attachments,
        errors: info.errors.map(describeError), timeout: info.timeout };
      for (const s of suitesOf(test)) for (const h of s.hooks) if (h.type === 'afterAll') slot.after.set(h, { s, info, layers: slot.layers });
    }
    if (slot) {
      for (const kept of perProject.values()) {
        Object.assign(slot, kept);
        for (const [, { s, info, layers }] of [...kept.after].reverse()) {
          const fixtures = scope(layers, info, kept.fixtures);
          try { await hooksOfSlot(slot, [s], 'afterAll', fixtures, info); } catch (e) { process.send({ fatal: describeError(e) }); }
          await fixtures.close();
        }
        for (const e of await end(kept.fixtures)) process.send({ fatal: describeError(e) });
      }
    }
  }));
  await Promise.all([...browsers].map(browser => browser.close()));
  process.disconnect();
  process.exit(0);
})().catch(error => { process.send({ fatal: describeError(error) }, () => process.exit(1)); });
