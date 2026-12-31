// Shared page for the tag specs: one browser page per worker, plugin scripts loaded in one round trip, and an in-page
// settle that runs the layout's passes when they are due instead of waiting for frames, timers and idle periods.
//
// Why: a new browser context costs about 0.2 CPU seconds in Chromium and close to 1 in Firefox, more than most of
// these tests' own work. Every test still gets a fresh document and JavaScript realm (a navigation to about:blank),
// no routes, no listeners, no storage, the project's viewport and a pointer outside the page. A failed test's context
// is thrown away, so nothing it left behind reaches the next one.
const base = require('@playwright/test');
const path = require('node:path');
const { BLANK, NOTHING, root, source, urlOf } = require('./tag-scripts.cjs');

const english = require('../../../Jellyfin.Plugin.JellyfinEnhanced/js/locales/en.json');

/** On a lab's origin (JE_BROWSER_LAB_URL) there is no fixture server to load anything from: the test sends it all. */
const lab = !!process.env.JE_BROWSER_LAB_URL;

/** The worker's page and the context options it was made with. */
let shared = null;

/** Give the next test a page as good as new. */
async function reset(page, viewport) {
  const context = page.context();
  for (const other of context.pages()) if (other !== page) await other.close();
  for (const event of ['pageerror', 'console', 'request', 'response', 'requestfailed', 'dialog', 'load', 'framenavigated']) page.removeAllListeners(event);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  if (/^https?:/.test(page.url())) {
    // A page of the fixture server's origin: what it stored would be the next test's.
    await page.evaluate(async () => {
      localStorage.clear();
      sessionStorage.clear();
      for (const { name } of await indexedDB.databases()) if (name) await new Promise((done) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = done; });
    });
    await context.clearCookies();
  }
  // Outside the page: no element of the next test's document is under the pointer, as in a new page.
  await page.mouse.move(-5, -5);
  const size = page.viewportSize();
  if (viewport && size && (size.width !== viewport.width || size.height !== viewport.height)) await page.setViewportSize(viewport);
  await page.goto('about:blank');
}

/** Under tests/browser/run.cjs, where there is one: it hands every test a page that is reused and reset already, and closes any other when the test ends. */
const warm = !!require.cache[path.resolve(__dirname, '../runner/api.cjs')];

/**
 * What every test starts with: an empty document. It is the fixture server's, for the scripts' sake alone: it has the
 * base URL of about:blank (`run` gives that to a new document too), where a relative address (an image of Jellyfin web's)
 * leads nowhere. A test that is about the address bar, storage or the server's files goes to BLANK itself.
 */
async function ready(page) {
  if (!lab) await page.goto(NOTHING);
  await page.evaluate(() => { window.jeNowhere = true; document.head.prepend(Object.assign(document.createElement('base'), { href: 'about:blank' })); });
}

/**
 * scaledPage's screens, side by side: each the largest that a window at its left edge reaches, so that is the window's
 * screen. They are this small because Chromium draws only one frame a second in a window that lies further from the
 * first screen's corner than its own size.
 */
const SCREENS = [{ scale: 1, left: 0, size: 8 }, { scale: 1.25, left: 8, size: 6 }, { scale: 1.5, left: 14, size: 4 }, { scale: 2, left: 18, size: 2 }];
// One scaled Chromium process per worker process, shared across concurrent slots of run.cjs (each call still gets a fresh context).
let scaledUsers = 0;
const scaledBrowsers = new Map();

const fixtures = {
  page: async ({ browser, viewport, deviceScaleFactor, isMobile, hasTouch }, use, testInfo) => {
    // A hang guard only: these tests wait for nothing that time brings, and a busy machine may take as long as it needs.
    testInfo.setTimeout(120000);
    const key = JSON.stringify([viewport, deviceScaleFactor, isMobile, hasTouch]);
    if (!shared || shared.key !== key || shared.page.isClosed() || !browser.isConnected()) {
      await shared?.page.context().close().catch(() => {});
      const context = await browser.newContext();
      shared = { key, page: await context.newPage() };
    }
    const { page } = shared;
    await ready(page);
    await use(page);
    if (testInfo.status === testInfo.expectedStatus && testInfo.errors.length === 0) {
      await reset(page, viewport);
    } else {
      shared = null;
      await page.context().close();
    }
  },
  context: async ({ page }, use) => { await use(page.context()); },
  /** A page on a screen of this real device scale: the runner's own ratio is an emulated one. All scales are screens of one browser per worker process. */
  scaledPage: [async ({ playwright }, use, workerInfo) => {
    scaledUsers++;
    const launchOptions = workerInfo.project.use.launchOptions || {};
    const key = JSON.stringify(launchOptions);
    try {
      await use(async (scale, width, height) => {
        let pending = scaledBrowsers.get(key);
        if (!pending) {
          const screens = SCREENS.map(({ size, scale: ratio }) => `{${size}x${size} devicePixelRatio=${ratio}}`).join('');
          pending = playwright.chromium.launch({ ...launchOptions, args: [...(launchOptions.args || []), `--screen-info=${screens}`] });
          pending.catch(() => { if (scaledBrowsers.get(key) === pending) scaledBrowsers.delete(key); });
          scaledBrowsers.set(key, pending);
        }
        const browser = await pending;
        // (No viewport and no ratio of the runner's: either would be an emulated one.)
        const page = await (await browser.newContext({ viewport: null, deviceScaleFactor: undefined })).newPage();
        const session = await page.context().newCDPSession(page);
        const { windowId } = await session.send('Browser.getWindowForTarget');
        await session.send('Browser.setWindowBounds', { windowId, bounds: { left: SCREENS.find((screen) => screen.scale === scale).left, top: 0, width, height } });
        await page.waitForFunction(want => devicePixelRatio === want[0] && innerWidth === want[1] && innerHeight === want[2], [scale, width, height]);
        await ready(page);
        return page;
      });
    } finally {
      if (--scaledUsers === 0 && scaledBrowsers.size) {
        const closing = [...scaledBrowsers.values()];
        scaledBrowsers.clear();
        await Promise.all(closing.map(p => p.then(b => b.close(), () => {})));
      }
    }
  }, { scope: 'worker' }],
};
if (warm) {
  delete fixtures.context;
  fixtures.page = async ({ page }, use) => {
    await ready(page);
    await use(page);
  };
}
const test = base.test.extend(fixtures);

/** In the page: load the fixture server's script at this path; an error in it is this call's. */
const LOAD = (url) => new Promise((done, fail) => {
  if (window.jeNowhere && !document.querySelector('base')) document.head.prepend(Object.assign(document.createElement('base'), { href: 'about:blank' }));
  const script = document.createElement('script');
  let error = null;
  const heard = (event) => { error ??= event.error ?? new Error(event.message); };
  const end = (then) => () => { window.removeEventListener('error', heard); script.remove(); then(error); };
  window.addEventListener('error', heard);
  script.addEventListener('load', end((e) => (e ? fail(e) : done())));
  script.addEventListener('error', end(() => fail(new Error(`${url} did not load`))));
  script.src = location.origin + url;
  document.head.append(script);
});

/** Run these entries of helpers/tag-scripts.cjs in order in the page, in one round trip; an error in one of them is this call's. */
async function run(page, names) {
  if (lab) await page.evaluate((text) => { (0, eval)(text); }, names.map(source).join(''));
  else await page.evaluate(LOAD, urlOf(names));
}

/**
 * Put these texts into the page's present document, as window.jeSources: 'english' is the English strings (JSON), 'icons'
 * the subset icon font and 'noto' the posters' bold Noto Sans (data URLs). To do again after a navigation.
 */
const give = (page, names) => run(page, names);

/**
 * Bring every CSS transition and animation on the page to its end: the styles read next are those it comes to rest in.
 * None may last more than a second, its delay included (as declared: no time is measured).
 */
async function finishTransitions(page) {
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) {
      const { endTime } = animation.effect.getComputedTiming();
      if (!(endTime <= 1000)) throw new Error(`${animation.transitionProperty || animation.animationName} of <${animation.effect.target.className}> takes ${endTime} ms`);
      animation.finish();
    }
  });
}

/** Declare the posters' bold Noto Sans under a family name (with any other descriptors) and load it. */
async function fontFace(page, family, descriptors = '') {
  await give(page, ['noto']);
  await page.evaluate(async ([family, descriptors]) => {
    const style = document.createElement('style');
    style.textContent = `@font-face { font-family: '${family}'; src: url(${window.jeSources.noto}); ${descriptors} }`;
    document.head.append(style);
    await document.fonts.load(`700 12px '${family}'`);
  }, [family, descriptors]);
}

/**
 * Declare the fixtures' Liberation Sans, regular and bold, as 'Fixture' and load both. For what is measured against the
 * width of a text: `sans-serif` is another font, with other widths, on each machine.
 */
async function fixtureFont(page) {
  await give(page, ['regular', 'bold']);
  await page.evaluate(async () => {
    const { regular, bold } = window.jeSources, style = document.createElement('style');
    style.textContent = `@font-face { font-family: Fixture; src: url(${regular}); } @font-face { font-family: Fixture; src: url(${bold}); font-weight: 700; }`;
    document.head.append(style);
    await Promise.all(['12px Fixture', '700 12px Fixture'].map((font) => document.fonts.load(font)));
  });
}

/** Run plugin scripts (paths relative to js/) in order, in one round trip. */
const loadScripts = (page, files) => run(page, files);

/**
 * In-page tools (window.jeTest), for page.evaluate bodies:
 *   settle({ snap })  the preview's queued redraw, its images, then the fitting pass (and the whole-pixel pass):
 *                     the state the page comes to rest in, with no frame, timer or idle period waited for.
 *   icons()           the bundled icon font.
 *   resized()         tell the layout every card's size now, as the browser's size observer does with the next frame.
 *   resettle()        the same after a change of layout, size, density, edge or width alone: the cards' groups stay,
 *                     every card is presented again (the preview's own redraw builds the same groups from the sample
 *                     data first, whatever those settings are).
 *   present()         its first half: the cards are presented, nothing is fitted yet.
 */
const TOOLS = () => {
  // Intl formatters are immutable and slow to build, and the tag scripts build one per chip: one per set of options.
  for (const name of ['DateTimeFormat', 'DisplayNames', 'NumberFormat']) {
    const Real = Intl[name];
    const made = new Map();
    Intl[name] = new Proxy(Real, { construct(target, args) {
      const key = JSON.stringify(args);
      let value = made.get(key);
      if (!value) made.set(key, value = Reflect.construct(target, args));
      return value;
    } });
  }
  // The real observer still delivers; resized() delivers the cards' sizes at once, ahead of the next frame.
  const Observer = window.ResizeObserver;
  const observers = new Set();
  window.ResizeObserver = class extends Observer {
    constructor(callback) { super(callback); this.deliver = callback; this.targets = new Set(); observers.add(this); }
    observe(target, options) { this.targets.add(target); super.observe(target, options); }
    unobserve(target) { this.targets.delete(target); super.unobserve(target); }
    disconnect() { this.targets.clear(); super.disconnect(); }
  };
  const layout = () => window.JellyfinEnhanced.core.tagLayout;
  /** Every image loaded, the language flags too: those are lazy, and the browser alone knows when (or whether) it fetches a lazy image. */
  const loaded = (img) => new Promise((done) => {
    const { loading } = img;
    const end = () => { if (loading === 'lazy') img.loading = 'lazy'; done(); };
    img.addEventListener('load', end, { once: true });
    img.addEventListener('error', end, { once: true });
    if (loading === 'lazy') img.loading = 'eager';
  });
  const loading = () => Array.from(document.images).filter((img) => !img.complete && img.hasAttribute('src'));
  const images = () => Promise.all(loading().map(loaded));
  // A fitting pass that a frame runs before an image has its size plans rows that nothing plans again, so whether one
  // did would depend on the machine's load: what the page asks of a frame is done once its images are there.
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (fn) => raf((time) => {
    if (loading().length) images().then(() => window.requestAnimationFrame(fn)); else fn(time);
  });
  window.jeTest = {
    images,
    /** The bundled icon font, as the plugin's loader declares it. */
    icons() {
      const style = document.createElement('style');
      style.textContent = `@font-face { font-family:'JE Material Symbols Outlined'; src:url('${window.jeSources.icons}') }`;
      document.head.append(style);
    },
    async flush({ snap = false } = {}) {
      // flushFit() can clone <img> chips (logos, flags); if Chromium's shared memory cache was evicted
      // by another slot's reset, wait for any newly cloned images to finish loading before snapping.
      for (layout().flushFit(); loading().length; layout().flushFit()) await images();
      if (snap) layout().flushSnap();
    },
    async settle(options) {
      await null;
      await images();
      return this.flush(options);
    },
    resized() {
      for (const observer of observers) {
        const entries = [...observer.targets].filter((el) => el.matches('.je-tag-host')).map((target) => {
          const { width, height } = target.getBoundingClientRect();
          return { target, contentRect: new DOMRect(0, 0, width, height), borderBoxSize: [{ inlineSize: width, blockSize: height }] };
        });
        if (entries.length) observer.deliver(entries, observer);
      }
    },
    present() {
      layout().invalidateSettings();
      for (const host of document.querySelectorAll('.je-tag-host')) layout().refreshPresentation(host);
    },
    async resettle(options) {
      this.present();
      return this.settle(options);
    },
    /** The browser has said which pixel grid it snaps to (nothing is measured before that), where whole pixels are done. */
    async gridKnown() {
      if (navigator.vendor !== 'Google Inc.') return;
      while (!layout().snapStats().scale) await new Promise((r) => requestAnimationFrame(r));
    },
  };
};

/**
 * Virtual time for the page (window.jeTest.rest and friends): timers, idle periods and performance.now run on a clock
 * of the test's, so what the page does later is done now, in order, however busy the machine is. Animation frames,
 * size observers, images and fonts stay the browser's own. Install it before the plugin's scripts.
 *   rest()        let everything run that is due or will be: frames, then idle callbacks, then the next timer, until
 *                 two frames pass in which the page asked for nothing more. Nothing can happen after that by itself
 *                 for ten seconds of the page's time (a timer set for later than that, such as a refresh, is left).
 *                 `until`: stop as soon as it says so.
 *   advance(ms)   let that much time pass: the timers due in it run, idle callbacks do not.
 *   frame()       one real frame: its callbacks have run, the page is laid out and the size observers have reported.
 *   pending()     how much is still queued (0 at rest).
 */
const VIRTUAL_TIME = () => {
  const timers = new Map();
  const idle = new Map();
  let now = 0, id = 1, asked = 0, frames = 0;
  const raf = window.requestAnimationFrame.bind(window);
  const caf = window.cancelAnimationFrame.bind(window);
  const waiting = new Set();
  const call = (fn, ...args) => { try { fn(...args); } catch (error) { window.reportError(error); } };
  performance.now = () => now;
  window.setTimeout = (fn, ms = 0, ...args) => { asked++; timers.set(id, { at: now + Math.max(0, Number(ms) || 0), fn: () => fn(...args) }); return id++; };
  window.clearTimeout = window.cancelIdleCallback = (key) => { timers.delete(key); idle.delete(key); };
  window.setInterval = (fn, ms = 0, ...args) => { asked++; const key = id++; const again = () => { timers.set(key, { at: now + Math.max(1, Number(ms) || 0), fn: () => { again(); fn(...args); } }); }; again(); return key; };
  window.clearInterval = window.clearTimeout;
  window.requestIdleCallback = (fn) => { asked++; idle.set(id, fn); return id++; };
  window.requestAnimationFrame = (fn) => { asked++; frames++; const key = raf((time) => { if (waiting.delete(key)) frames--; fn(time); }); waiting.add(key); return key; };
  window.cancelAnimationFrame = (key) => { if (waiting.delete(key)) frames--; caf(key); };
  const channel = new MessageChannel();
  const after = [];
  channel.port1.onmessage = () => after.shift()();
  // A message posted from a frame's callback is handled once that frame has been laid out and observed.
  const frame = () => new Promise((done) => raf(() => { after.push(done); channel.port2.postMessage(null); })).then(() => { now += 16; });
  const REST_MS = 10000;
  /** How many timers are due by a time. */
  const dueBy = (time) => { let count = 0; for (const timer of timers.values()) if (timer.at <= time) count++; return count; };
  /** Go to the time the next timers are due and run those, in order. */
  const runTimers = () => {
    now = Math.max(now, Math.min(...Array.from(timers.values(), (timer) => timer.at)));
    for (const [key, timer] of [...timers].filter(([, timer]) => timer.at <= now).sort((a, b) => a[1].at - b[1].at)) if (timers.delete(key)) call(timer.fn);
  };
  Object.assign(window.jeTest ??= {}, {
    frame,
    async advance(ms) {
      const end = now + ms;
      await frame();
      now = Math.min(now, end);
      while (dueBy(end)) { runTimers(); await null; }
      now = end;
    },
    pending: () => dueBy(now + REST_MS) + idle.size + frames,
    async rest({ until } = {}) {
      const end = now + REST_MS;
      let quiet = 0;
      for (let turns = 0; quiet < 2 && !until?.(); turns++) {
        if (turns > 1000) throw new Error(`the page never came to rest: ${timers.size} timers, ${idle.size} idle callbacks, ${frames} frames queued`);
        const before = asked;
        await frame();
        const loading = Array.from(document.images).filter((img) => !img.complete && img.loading !== 'lazy');
        if (loading.length) await Promise.all(loading.map((img) => new Promise((done) => { img.addEventListener('load', done, { once: true }); img.addEventListener('error', done, { once: true }); })));
        if (frames) { quiet = 0; continue; }
        const waited = dueBy(end) + idle.size;
        if (idle.size) {
          const batch = [...idle];
          idle.clear();
          for (const [, fn] of batch) call(fn, { didTimeout: false, timeRemaining: () => 50 });
        } else if (waited) runTimers();
        quiet = asked === before && !waited ? quiet + 1 : 0;
      }
    },
  });
};

/** The preview's page: the samples' cards alone take room. Its title, note and captions are drawn but not laid out (a third of the layout's cost). */
const PREVIEW_PAGE = 'body{margin:0;padding:8px}.je-mtp .je-mtp-foot,.je-mtp .je-mtp-meta{display:none!important}';

/** The scripts of the settings hub's live preview, with every tag group's chip styles. */
const PREVIEW_FILES = ['core/ui-kit.js', 'core/media-language.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'core/tag-look.js', 'tags/tag-layout-styles.js',
  'tags/rating-sources.js', 'tags/status-vocabulary.js', 'tags/statustags.js', 'tags/qualitytags.js', 'tags/ratingtags.js', 'tags/ageratingtags.js', 'tags/languagetags.js',
  'tags/genretags.js', 'enhanced/settingspanel/ui-panel-tag-editor.js', 'enhanced/settingspanel/ui-panel-tag-preview.js'];

/**
 * The production preview (four sample cards drawn by the real layout) in a page of its own, as window.preview.
 * It is laid out as ever but not painted, which saves Firefox 5 to 10 % of these tests' cost: it is not for screenshots.
 * @param {import('@playwright/test').Page} page
 * @param {object} options
 * @param {number} options.width - The preview mount's width.
 * @param {object} options.settings - The user's settings (over the current layout settings version).
 * @param {object} [options.plugin] - The plugin configuration.
 * @param {string} [options.css] - The page's style sheet.
 * @param {string} [options.wrap] - Attributes of the element around the preview (default: the hub's panel).
 * @param {string[]} [options.files] - The scripts to load.
 */
async function openPreview(page, { width, settings, plugin = {}, css = PREVIEW_PAGE, wrap = 'id="jellyfin-enhanced-panel"', files = PREVIEW_FILES }) {
  const html = `<div ${wrap}><div id="preview" style="width:${width}px"></div></div>`;
  const load = lab ? `() => { (0, eval)(${JSON.stringify(['english', ...files].map(source).join(''))}); }` : `${LOAD}`;
  await page.evaluate(async ({ css, html, settings, plugin, tools, load, url }) => {
    if (window.preview) throw new Error('openPreview: this document has a preview already');
    document.head.append(Object.assign(document.createElement('style'), { textContent: css }));
    document.body.innerHTML = html;
    (0, eval)(`(${tools})`)();
    let english;
    const t = (key, params = {}) => {
      english ??= JSON.parse(window.jeSources.english);
      return Object.entries(params).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v), english[key] || key);
    };
    window.JellyfinEnhanced = { core: {}, helpers: {}, pluginConfig: plugin, currentSettings: { tagLayoutSettingsVersion: 1, ...settings }, t,
      tagPipeline: { registerRenderer() {}, clearProcessed() {}, scheduleScan() {} } };
    await (0, eval)(`(${load})`)(url);
    window.preview = window.JellyfinEnhanced.internals.enhancedUi.createTagPreview(document.querySelector('#preview'), {});
  }, { css: `html{opacity:0!important}${css}`, html, settings, plugin, tools: `${TOOLS}`, load, url: urlOf(['english', ...files]) });
}

module.exports = { BLANK, test, expect: base.expect, give, loadScripts, fontFace, fixtureFont, finishTransitions, openPreview, PREVIEW_FILES, TOOLS, VIRTUAL_TIME, english, root, PREVIEW_PAGE };
