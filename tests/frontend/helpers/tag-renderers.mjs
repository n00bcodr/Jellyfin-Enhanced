import { createHarness } from './harness.mjs';
import { sessionStub, sharedWindow } from './shared-window.mjs';

/** The scripts of the layout controller, in their order. */
const LAYOUT = ['core/tag-layout.js', 'tags/tag-layout-styles.js'];
/** Keep note of what starts to listen to `targets`. The returned function takes those listeners off again, as leaving the page would (false: they stay). */
function listenersOf(...targets) {
  const added = [];
  for (const target of targets) {
    const add = target.addEventListener;
    target.addEventListener = function (...args) { added.push([target, args]); return Reflect.apply(add, target, args); };
  }
  return (off = true) => { for (const [target, args] of added.splice(0)) if (off) target.removeEventListener(...args); };
}

/**
 * The real tag renderers and layout controller over a page of cards, with only the pipeline that would find the cards
 * stubbed. Call it at the top level of a test file: the modules are loaded once, and every test starts after a sign-in,
 * with its own settings and cards.
 * @param {{ files: string[], start?: string[], html: string | (() => string), settings?: object, plugin?: object, JE?: object, pipeline?: object,
 *   register?: (renderer: object) => object, now?: number, newLayout?: boolean }} page
 *   start: the groups whose renderer is started for each test ('Quality', 'AgeRating'). settings, plugin: what a test's own are
 *   laid over. JE, pipeline: further members of `JE` and of the pipeline stub. register: wraps each renderer as it registers.
 *   now: the date every test has. newLayout: the layout controller is loaded anew for each test, on a page nothing listens to
 *   any more and without styles, for tests of what it finds out once about the browser and the page's CSS and then remembers.
 * @returns {(t: import('node:test').TestContext, options?: { html?: string, settings?: object, plugin?: object, globals?: object, own?: boolean, before?: (window: Window) => void }) => object}
 *   globals: properties the window has before the renderers start.
 *   own: newly loaded modules in a window of the test's own, for a test that changes what the modules remember for the
 *   page's lifetime. before: the same, for a browser this function changes before they load (with newLayout it changes the shared
 *   one, before the layout controller loads).
 */
export function tagRenderers({ files, start = [], html: cards, settings: usual, plugin: usualPlugin, JE: published, pipeline, register = renderer => renderer, now, newLayout = false }) {
  const open = (before) => {
    const renderers = new Map(), session = sessionStub('a', 's');
    const h = createHarness({ JE: {
      currentSettings: {}, pluginConfig: {}, t: key => key,
      cdn: { flagSvg: code => `http://jellyfin.test/flags/${code}.svg` },
      session, _cacheManager: { register() {}, markDirty() {} },
      tagPipeline: {
        registerRenderer: (name, r) => renderers.set(name, register(r)), getRenderer: name => renderers.get(name), clearProcessed() {}, scheduleScan() {},
        peekReviewRatings: () => null, getReviewRatingsRequestedAt: () => 1, getReviewRatings: async () => null, onReviewRatingsChanged() {}, ...pipeline,
      },
      ...published,
    } });
    before?.(h.window);
    // The renderers listen once, when they first start; only the layout controller goes.
    const leave = newLayout ? listenersOf(h.window, h.document) : null;
    for (const file of files) { h.load(file); leave?.(LAYOUT.includes(file)); }
    if (newLayout) for (const group of start) h.JE[`initialize${group}Tags`]();
    leave?.(false);
    return { ...h, renderers, userChange: session.listeners, leave };
  };
  const reset = (h, { html = typeof cards === 'function' ? cards() : cards, settings, plugin, globals, before } = {}) => {
    const { JE } = h;
    if (now !== undefined) h.window.Date.now = () => now;
    JE.session.signIn();
    JE.currentSettings = { ...usual, ...settings };
    JE.pluginConfig = { TagCacheServerMode: true, ...usualPlugin, ...plugin };
    if (newLayout) {
      h.leave();
      h.document.head.replaceChildren();
      for (const element of [h.document.documentElement, h.document.body]) for (const { name } of [...element.attributes]) element.removeAttribute(name);
      // The clock stands still here, so what an earlier test scrolled would be scrolling for ever: a scroll of long ago takes its place.
      h.window.performance.now = () => -1e6;
      h.document.dispatchEvent(new h.window.Event('scroll'));
      delete h.window.performance.now;   // (and with it a test's own clock)
      before?.(h.window);
    }
    Object.assign(h.window, globals);
    h.document.body.innerHTML = html;
    h.renderers.clear();
    if (newLayout) for (const file of LAYOUT) h.load(file);
    for (const group of start) JE[`initialize${group}Tags`]();
  };
  const shared = sharedWindow({ open: () => open(), reset });
  return (t, { own = false, before, ...options } = {}) => {
    let h;
    if (own || (before && !newLayout)) { h = open(before); t.after(() => h.close()); reset(h, options); } else h = shared(t, { before, ...options });
    const { JE } = h;
    return {
      ...h, layout: JE.core.tagLayout,
      /** Apply new settings the way the panel does. */
      async apply(changes) { Object.assign(JE.currentSettings, changes); await JE.reinitializeTagLayout(); },
    };
  };
}
