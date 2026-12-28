// One browser process shared by several test slots. Each slot has its own Playwright client connection to it, and on
// that connection Playwright's own context reuse (the `_newContextForReuse` of its component tests): between tests the
// context is reset (back to about:blank, storage of every visited origin, cookies, cache, routes, init scripts, bindings,
// clock, emulation, held input, extra pages) instead of being thrown away. In Firefox a new context opens a new browser
// window, which costs more than most tests.
const path = require('node:path');
const { internal } = require('./api.cjs');

const VERSION = '1.58.2';
const installed = require(internal('playwright-core/package.json')).version;
if (installed !== VERSION) throw new Error(`tests/browser/runner drives the internals of playwright-core ${VERSION}, not ${installed}: check it against the new version (npx playwright test runs the same specs without it)`);

// Playwright loads its AI agent (zod schemas) and its TypeScript transform with everything else: half of its load time,
// in every process, for features no spec uses. An inert stand-in takes their place.
const inert = new Proxy(function () {}, {
  get: (_, key) => key === Symbol.toPrimitive ? () => '' : key === 'then' || key === '__esModule' ? undefined : inert,
  apply: () => inert, construct: () => inert, ownKeys: () => ['prototype'], has: () => true,
});
for (const file of ['playwright-core/lib/mcpBundle.js', 'playwright/lib/transform/babelBundle.js']) {
  const id = internal(file);
  require.cache[id] = Object.assign(new (require('node:module'))(id), { filename: id, loaded: true, exports: inert });
}

require('./prepare.cjs').useSmallScript();
require('./stack.cjs');
require('./retry.cjs');
require('./patient.cjs');
const { createPlaywright, DispatcherConnection, RootDispatcher, PlaywrightDispatcher } = require(internal('playwright-core/lib/server/index.js'));
const { BrowserContextDispatcher } = require(internal('playwright-core/lib/server/dispatchers/browserContextDispatcher.js'));
const { BrowserContext } = require(internal('playwright-core/lib/server/browserContext.js'));
const { nodePlatform } = require(internal('playwright-core/lib/server/utils/nodePlatform.js'));
const { Connection } = require(internal('playwright-core/lib/client/connection.js'));


const ACTION_TIMEOUT = 60000;    // a click that never becomes possible; a guard, so that it fails with Playwright's log of why

const server = createPlaywright({ sdkLanguage: 'javascript' });
server.firefox.prepareUserDataDir = async (_, dir) => require('./firefox-profile.cjs').fill(dir);

// Chromium paints what its window shows, at up to 60 frames a second, and nobody looks. A tiny window leaves that out (a
// fifth of the suite's work). The page is not affected: its viewport is emulated either way, so layout, scrolling,
// media queries, IntersectionObserver, animation frames, input and screenshots are the same; only window.outerWidth differs.
const { CRPage } = require(internal('playwright-core/lib/server/chromium/crPage.js'));
let patched = false;
Object.defineProperty(CRPage.prototype, '_mainFrameSession', {
  configurable: true,
  set(session) {
    if (!patched) {
      patched = true;
      const { prototype } = session.constructor, update = prototype._updateViewport;
      prototype._updateViewport = function () { return update.call(this, true); };    // true: leave the window as it is
    }
    Object.defineProperty(this, '_mainFrameSession', { value: session, writable: true });
  },
});
const ARGS = {
  // One renderer process per context, kept from test to test. Without a limit every navigation to another site starts one.
  chromium: ['--window-size=16,16', '--renderer-process-limit=1'],
};

const { ProgressController } = require(internal('playwright-core/lib/server/progress.js'));

// Runs in a page that is being left. Its own scripts may still store something while it unloads (Hidden content
// does), so web storage is cleared by listeners that run after theirs. Answers whether the origin holds anything that
// only a fresh document can remove.
const LEAVE = `(async () => {
  const clear = () => { try { sessionStorage.clear(); localStorage.clear(); } catch { /* no storage here */ } };
  addEventListener('pagehide', clear); addEventListener('unload', clear);
  try {
    if ((await indexedDB.databases()).length) return true;
    if (globalThis.caches && (await caches.keys()).length) return true;
    return !!navigator.serviceWorker && (await navigator.serviceWorker.getRegistrations()).length > 0;
  } catch { return true; }
})()`;
// The page's own code gets no new database from here on.
const CLOSE_DATABASES = "try { Object.defineProperty(window, 'indexedDB', { configurable: true, value: { open() { throw new Error('the test is over'); } } }) } catch {}";

/**
 * What Playwright's resetForReuse does to a context and its page, without the parts that cost a navigation or a round trip
 * when there is nothing to undo, plus the input state it leaves behind (held keys and buttons, window.name, the
 * tab's history). Routes, init scripts and bindings went with the test's client connection (BrowserContextDispatcher._onDispose).
 */
async function reset(context, progress) {
  const [page, ...others] = context.pages();
  for (const other of others) await other.close();
  if (!page) return;
  const { keyboard, mouse } = page;
  for (const button of [...mouse._buttons]) await mouse.up(progress, { button });
  for (const key of [...keyboard._pressedKeys, ...keyboard._pressedModifiers]) await keyboard.up(progress, key);

  const main = page.mainFrame();
  const origins = context._origins;
  const live = new Map();
  for (const frame of page.frames()) { try { live.set(new URL(frame.url()).origin, frame); } catch { /* about:blank */ } }
  let deep = [...origins].some(origin => !live.has(origin));
  if (origins.size && !deep) {
    await Promise.all([...live.values()].map(async frame => {
      try {
        await frame.nonStallingEvaluateInExistingContext(CLOSE_DATABASES, 'main');
        if (await progress.race(frame.evaluateExpression(LEAVE, { world: 'utility' }))) deep = true;
      } catch { deep = true; }
    }));
  }
  await main.gotoImpl(progress, 'about:blank', {});
  if (deep) await context.setStorageState(progress, undefined, 'resetForReuse');    // visits every origin
  else { origins.clear(); if (context.jeCached) await context.clearCache(); await context.doClearCookies(); }
  context.jeCached = false;
  if (deep) await main.gotoImpl(progress, 'about:blank', {});

  await context.clock.uninstall(progress);
  const moved = page._emulatedSize || Object.keys(page._emulatedMedia || {}).length || page._extraHTTPHeaders;
  page._emulatedSize = undefined; page._emulatedMedia = {}; page._extraHTTPHeaders = undefined;
  if (moved) await Promise.all([page.delegate.updateEmulatedViewportSize(), page.delegate.updateEmulateMedia(), page.delegate.updateExtraHTTPHeaders()]);
  await page.delegate.resetForReuse(progress);    // the pointer leaves the page
  if (page.delegate._mainFrameSession) await page.delegate._mainFrameSession._client.send('Page.resetNavigationHistory');
  await main.nonStallingEvaluateInExistingContext("window.name = ''", 'main');
}

/** A client connection to `server` (playwright-core/lib/inProcessFactory.js), optionally with a launched browser. */
function connect(preLaunchedBrowser) {
  const client = new Connection(nodePlatform);
  client.useRawBuffers();
  const dispatcher = new DispatcherConnection(true);
  dispatcher.onmessage = message => client.dispatch(message);
  client.onmessage = message => dispatcher.dispatch(message);
  const root = new PlaywrightDispatcher(new RootDispatcher(dispatcher), server, preLaunchedBrowser ? { preLaunchedBrowser } : {});
  const playwright = client.getObjectWithKnownName('Playwright');
  // From here on both directions are asynchronous, as over a socket.
  dispatcher.onmessage = message => setImmediate(() => client.dispatch(message));
  client.onmessage = message => setImmediate(() => dispatcher.dispatch(message));
  client.toImpl = x => x instanceof Connection ? (x === client ? dispatcher : undefined)
    : dispatcher._dispatcherByGuid.get(x ? x._guid : '')?._object;
  return { playwright, dispatcher, root };
}

/** Launches the browser; returns { slot(), close() }. */
async function launch(name, launchOptions) {
  const own = connect();
  const browser = await own.playwright[name].launch({ handleSIGINT: false, ...launchOptions, args: [...(ARGS[name] || []), ...(launchOptions?.args || [])] });
  const impl = own.playwright._connection.toImpl(browser);
  // Nothing in the browser's temporary profile is worth an orderly shutdown.
  return { slot: () => slot(name, impl, launchOptions), close: () => impl.options.browserProcess.kill() };
}

function slot(name, impl, launchOptions) {
  const { playwright, dispatcher, root } = connect(impl);
  const browser = playwright._preLaunchedBrowser();
  browser._connectToBrowserType(playwright[name], {}, undefined);
  playwright._defaultContextTimeout = playwright._defaultContextNavigationTimeout = ACTION_TIMEOUT;
  playwright._defaultLaunchOptions = { handleSIGINT: false, headless: true, ...launchOptions };

  // Browser.newContextForReuse keeps one context per browser; this keeps one per slot. It is reset as soon as its test
  // is over (end), so that a finished page stops running.
  let reuse = null;
  const channel = root._browserDispatcher;
  channel.newContextForReuse = async function (params, progress) {
    const hash = JSON.stringify(params);
    if (reuse?.hash !== hash || !reuse.context.canResetForReuse()) {
      const old = reuse?.context;
      reuse = null;
      const created = await this._object.newContext(progress, params);
      reuse = { context: created, hash };
      // Whether the browser may have cached anything of a host other than the fixture server, which says itself what to keep (reset() clears the cache then).
      created.on(BrowserContext.Events.Request, request => { const url = new URL(request.url()); if (url.protocol.startsWith('http') && url.hostname !== '127.0.0.1') created.jeCached = true; });
      if (old) await old.close({ reason: 'Context reused' });
    }
    const context = BrowserContextDispatcher.from(this, reuse.context);
    this._dispatchEvent('context', { context });
    return { context };
  };
  channel.disconnectFromReusedContext = async params => {
    const context = reuse && dispatcher.existingDispatcher(reuse.context);
    if (!context) return;
    await context.stopPendingOperations(new Error(params.reason));
    context._dispose();
  };

  let defaults = {};
  const extra = new Set();
  let keep = false;
  playwright._instrumentation.addListener({
    runBeforeCreateBrowserContext: async options => { for (const [k, v] of Object.entries(defaults)) if (!(k in options)) options[k] = v; },
    runBeforeCreateRequestContext: async options => { for (const [k, v] of Object.entries(defaults)) if (!(k in options)) options[k] = v; },
    runAfterCreateBrowserContext: async context => { if (!context._forReuse && !keep) extra.add(context); },
  });

  return {
    playwright, browser,
    /** The context options of the test about to run: contexts the test creates itself get them too. */
    begin(options) { defaults = options; },
    context: () => browser._newContextForReuse(),
    /** Runs a beforeAll: what it opens outlives the test it happens to run before. */
    async keeping(body) { keep = true; try { await body(); } finally { keep = false; } },
    /** Ends the test: detaches the client from the reused context, or drops that context when `fresh`. */
    async end({ fresh, reason = 'Test ended.' }) {
      for (const context of extra) await context.close({ reason }).catch(() => {});
      extra.clear();
      await browser._disconnectFromReusedContext(reason);
      if (!fresh && reuse) await new ProgressController().run(progress => reset(reuse.context, progress), ACTION_TIMEOUT).catch(() => { fresh = true; });
      if (fresh && reuse) { const { context } = reuse; reuse = null; await context.close({ reason }).catch(() => {}); }
    },
  };
}

module.exports = { launch };
