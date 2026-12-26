// One page per worker instead of one per test. A new Playwright context costs about 0.2 CPU seconds in Chromium and a
// whole second in Firefox, before the test does anything; a navigation in a page that exists costs a fraction of it.
// Import `test` and `expect` from here instead of '@playwright/test' and take `page` (and `context`) as usual: every
// test starts on about:blank in a fresh document, with empty storage and cookies, no routes, no listeners, the
// project's viewport, the pointer outside the page and no other tab, as it would in a new context. A test that fails
// takes its context with it. What this cannot undo is refused: see `forbidden` below.
const { test: base, expect: patient } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('./once.cjs');
const { BLANK, root: js, source, urlOf } = require('./tag-scripts.cjs');

// How long to wait for something that will not come: hang guards, far beyond what a loaded machine needs. Nothing is
// measured by them, and a test that passes never waits for one.
const HANG = 120_000;

/** Calls that would outlive their test in a shared context (Playwright offers no way to take them back). */
const forbidden = { page: ['addInitScript', 'exposeFunction', 'exposeBinding', 'setExtraHTTPHeaders'], context: ['addInitScript', 'exposeFunction', 'exposeBinding', 'route', 'setOffline', 'grantPermissions'] };
const LISTENED = ['pageerror', 'console', 'request', 'requestfinished', 'requestfailed', 'response', 'dialog', 'popup', 'framenavigated'];

async function create(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  for (const [target, names] of [[page, forbidden.page], [context, forbidden.context]]) {
    for (const name of names) target[name] = () => { throw new Error(`${name} would reach the next tests in this worker's shared page (helpers/shared-page.cjs)`); };
  }
  // Same reason; use helpers/fast-forward.cjs, which lives and dies with the document.
  page.clock.install = context.clock.install = () => { throw new Error("page.clock would reach the next tests: use controlTime from helpers/fast-forward.cjs"); };
  return { context, page, viewport: page.viewportSize() };
}

// tests/browser/run.cjs keeps and resets a page per slot itself; its own `context` and `page` are then the ones to use.
const keepsPages = Boolean(require.cache[path.resolve(__dirname, '../runner/api.cjs')]);
const expect = keepsPages ? patient : patient.configure({ timeout: 30_000 });    // (its expect waits as long)

const test = keepsPages ? base : base.extend({
  // The worker's page, made by the first test that needs it.
  sharedPage: [async ({ browser }, use) => {
    const holder = { current: null, async take() { return (this.current ??= await create(browser)); }, async drop() { const old = this.current; this.current = null; await old?.context.close(); } };
    await use(holder);
    await holder.drop();
  }, { scope: 'worker', box: true, timeout: HANG }],

  context: [async ({ sharedPage, viewport }, use, testInfo) => {
    const shared = await sharedPage.take();
    const { context, page } = shared;
    // `viewport` may be overridden per file (test.use); a test may have resized the page.
    const size = viewport || shared.viewport;
    const now = page.viewportSize();
    if (size && (now.width !== size.width || now.height !== size.height)) await page.setViewportSize(size);
    let finished = false;
    try { await use(context); finished = true; } finally {
      if (!finished || testInfo.status !== testInfo.expectedStatus || page.isClosed()) await sharedPage.drop();
      else await reset(context, page);
    }
  }, { box: true, timeout: HANG }],

  // (No timeout of its own here: only then is setTimeout about the test.)
  page: [async ({ context }, use, testInfo) => { testInfo.setTimeout(HANG); await use(context.pages()[0]); }, { box: true }],
});

/**
 * `test`, for a describe block of its own whose tests hand one page on *with its document*: for a page that costs far
 * more to open than to take back to its start. The spec does that at the start of each test (and must check that it
 * worked), and opens the page if it is new: the first time, and after a failed test. It is a page of its own, next to
 * the worker's; the calls refused there are not to be used here either.
 */
function keptPage() {
  let kept = null;
  const drop = async () => { const old = kept; kept = null; await old?.context().close(); };
  const open = async browser => { kept = await (await browser.newContext()).newPage(); };
  const own = base.extend({
    page: [async ({ browser }, use, testInfo) => {
      testInfo.setTimeout(HANG);
      if (!kept || kept.isClosed()) await open(browser);
      await use(kept);
      for (const event of LISTENED) kept.removeAllListeners(event);
      if (testInfo.status !== testInfo.expectedStatus) await drop();
    }, { box: true }],
  });
  own.beforeAll(({ browser }) => open(browser));    // (the hook also makes a worker prefer this block's next test)
  own.afterAll(drop);
  return own;
}

/** Leave nothing of the test behind. */
async function reset(context, page) {
  for (const event of LISTENED) page.removeAllListeners(event);
  for (const other of context.pages()) if (other !== page) await other.close();
  await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch { /* about:blank has none */ } });
  await page.goto('about:blank');
  await Promise.all([page.unrouteAll({ behavior: 'ignoreErrors' }), context.clearCookies(), page.mouse.move(-1, -1)]);
}

/** A file's text, read once per process. */
const textOf = file => once(`text ${file}`, () => fs.readFileSync(file, 'utf8'));

/** An entry of `runScripts` as helpers/tag-scripts.cjs names it: a script of the checkout by its path in js/. */
const nameOf = entry => (path.isAbsolute(entry) ? path.relative(js, entry) : entry);

/**
 * Run these scripts of the plugin in order, in one round trip: paths, absolute or in js/, and the built entries of
 * helpers/tag-scripts.cjs ('english', 'loader', ...). The page loads them from the fixture server, each from its own
 * URL, and the browser keeps their text and compiled code from one test to the next. So the page has to be one of the
 * server's (see `openPage`), and a `page.route` in force keeps the browser from using its cache (see `runScriptsRouted`).
 * An error in a script is this call's.
 */
async function runScripts(page, entries) {
  const names = entries.map(nameOf);
  if (names.some(name => name.startsWith('..'))) {    // (scripts of another checkout: CHROME_JS)
    await page.evaluate(scripts => {
      for (const text of scripts) document.head.appendChild(Object.assign(document.createElement('script'), { text }));
    }, names.map((name, i) => `${name.startsWith('..') ? textOf(entries[i]) : source(name)}\n//# sourceURL=${name}`));
    return;
  }
  await page.evaluate(urls => new Promise((done, fail) => {
    let error = null, left = urls.length;
    const heard = event => { error ??= event.error ?? new Error(event.message); };
    const end = () => { if (--left) return; window.removeEventListener('error', heard); if (error) fail(error); else done(); };
    window.addEventListener('error', heard);
    document.head.append(...urls.map(url => {
      const script = Object.assign(document.createElement('script'), { src: location.origin + url, async: false, onload: end });
      script.onerror = () => { error ??= new Error(`${url} did not load`); end(); };
      return script;
    }));
  }), names.map(name => urlOf([name])));
}

/**
 * `runScripts`, then `route()`, which routes the requests they make. One they have made by then is sent after that.
 */
async function runScriptsRouted(page, entries, route) {
  await page.evaluate(() => {
    const { fetch } = window;
    const routed = new Promise(resolve => { window.jeRouted = () => { window.fetch = fetch; delete window.jeRouted; resolve(); }; });
    window.fetch = async (...request) => { await routed; return fetch(...request); };
  });
  await runScripts(page, entries);
  await route();
  await page.evaluate(() => window.jeRouted());
}

/** For runScripts, before the scripts of a feature loaded without core/ui-kit.js: featureContext and the shared modules, which other scripts publish in production. */
const sharedRuntime = () => ['context', 'shared'];

/**
 * Make the current document transparent. Styles, layout, hit testing and what is in view stay as they are, but the
 * browser rasters nothing, which is a large part of a page's cost (every pixel is drawn in software here). For
 * tests that look at elements and never at a screenshot. (Not clip-path: IntersectionObserver takes a clipped element
 * for one out of view, and the Media Tags hub then leaves its preview out.)
 */
const unpainted = page => page.evaluate(() => { document.head.append(Object.assign(document.createElement('style'), { textContent: 'html { opacity: 0 !important; }' })); });

/**
 * A page of the fixture server's origin with this HTML in its body and, in `head`, its head; `hash` is that of its
 * address. It has the viewport Jellyfin's pages have: without one a phone lays a page out 980 px wide.
 * Unpainted unless `painted` (or unless screenshots are asked for).
 */
async function openPage(page, body, { head = '', hash = '', painted = !!process.env.JE_BROWSER_SHOTS } = {}) {
  await page.goto(BLANK + hash);
  await page.evaluate(({ head, body }) => { document.head.insertAdjacentHTML('beforeend', head); document.body.innerHTML = body; },
    { head: painted ? head : `${head}<style>html { opacity: 0 !important; }</style>`, body });
  await shortenTransitions(page);
}

/**
 * From now on every CSS transition and finite animation of this document is at its end one frame after its start, with
 * its events: what a test waits for is where they lead, and a click waits until its target stands still. (`openPage`
 * does this; how long they take is asserted nowhere from what is on screen.)
 */
const shortenTransitions = page => page.evaluate(() => {
  const finish = event => {
    for (const animation of event.target.getAnimations({ subtree: true })) if (animation.effect.getComputedTiming().endTime !== Infinity) animation.finish();
  };
  for (const type of ['transitionrun', 'animationstart']) document.addEventListener(type, finish, true);
});

module.exports = { test, expect, keptPage, openPage, runScripts, runScriptsRouted, sharedRuntime, unpainted, shortenTransitions };
