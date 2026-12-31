import { after } from 'node:test';
import { contextOf } from './runtime/scripts.mjs';

// One window for the tests of a file that need the same modules. Loading them again for every test costs more than most
// tests do, and freshly loaded functions run several times slower than ones that have been called before. Jellyfin is a
// single-page app, so the modules live through many pages and sign-ins there too.
//
// A test gets what it would find after a sign-in on an empty page: `reset` puts back everything a test can have changed.
// A test that needs newly loaded modules, or changes what `reset` does not put back (a prototype, a listener it adds to
// the window), opens a window of its own with createHarness.

// JE_TEST_OWN_WINDOWS=1 gives every test a window of its own instead, to show that no result depends on the sharing.

// Put back before each test: the document's body, the attributes of <html> and <body>, both storages, the address, the own properties of the window and
// the document (a stubbed ApiClient, setTimeout or matchMedia), the methods of the prototypes below, and what the modules published on `JE`.
const PROTOTYPES = ['Node', 'Element', 'HTMLElement', 'Document', 'Storage', 'HTMLCanvasElement', 'HTMLImageElement', 'EventTarget'];

const isPlain = value => typeof value === 'object' && value !== null && !Array.isArray(value)
  && [null, 'Object'].includes(Object.getPrototypeOf(value)?.constructor?.name ?? null);
/** Remember the own properties of `objects`; the returned function puts back those that changed. */
function remember(objects) {
  const known = [...objects].map(object => {
    const properties = new Map(Reflect.ownKeys(object).map(key => [key, Object.getOwnPropertyDescriptor(object, key)]));
    // A window's are looked up on the object behind it (much cheaper), which only lacks the language's own globals.
    const behind = contextOf(object), own = new Set(behind === object ? [] : Reflect.ownKeys(behind));
    return { object, behind, properties, builtins: new Set(behind === object ? [] : [...properties.keys()].filter(key => !own.has(key))) };
  });
  return () => {
    for (const { object, behind, properties, builtins } of known) {
      for (const key of Reflect.ownKeys(behind)) if (!properties.has(key)) Reflect.deleteProperty(object, key);
      for (const [key, descriptor] of properties) {
        const now = Object.getOwnPropertyDescriptor(builtins.has(key) ? object : behind, key);
        if (now && now.value === descriptor.value && now.get === descriptor.get && now.set === descriptor.set) continue;
        if (!now || now.configurable) Object.defineProperty(object, key, descriptor);
        else if (now.writable) object[key] = descriptor.value;
      }
    }
  };
}
/** Remember the attributes of `elements`; the returned function puts them back. */
function rememberAttributes(elements) {
  const known = elements.map(element => [element, [...element.attributes].map(({ name, value }) => [name, value])]);
  return () => {
    for (const [element, attributes] of known) {
      const names = new Set(attributes.map(([name]) => name));
      for (const { name } of [...element.attributes]) if (!names.has(name)) element.removeAttribute(name);
      for (const [name, value] of attributes) if (element.getAttribute(name) !== value) element.setAttribute(name, value);
    }
  };
}
/** `value` and the plain objects in it, `depth` levels down. */
function* published(value, depth, seen = new Set()) {
  if (!isPlain(value) || seen.has(value)) return;
  seen.add(value);
  yield value;
  if (depth) for (const { value: inner } of Object.values(Object.getOwnPropertyDescriptors(value))) yield* published(inner, depth - 1, seen);
}

/**
 * @template H, O
 * @param {{ open: () => H, reset?: (h: H, options: O) => void, leave?: (h: H) => void | Promise<void> }} page `open` makes the harness and loads its modules, once and
 *   when the first test asks; `reset` then prepares the page for each test. `leave` runs when a test is done with the page, still
 *   as it left it: close what listens to the document, and let the timers that are due soon fire. Call this at the top level of a test file: the
 *   window closes after the file's last test.
 * @returns {(t: import('node:test').TestContext, options?: O) => H}
 */
export function sharedWindow({ open, reset, leave }) {
  let h = null, close = null, user = null, restore = null, restoreAttributes = null, address = null;
  after(() => { h = null; close?.(); });
  return (t, options) => {
    if (user && user !== t) throw new Error(`the shared window is still used by "${user.name}"`);
    if (h && user !== t && process.env.JE_TEST_OWN_WINDOWS === '1') { h = null; close(); }
    if (!h) {
      h = open();
      close = h.close.bind(h);
      h.close = () => { throw new Error('the shared window stays open for the next test'); };
      address = h.window.location.href;
      restore = remember([h.window, h.document, ...PROTOTYPES.map(name => h.window[name].prototype), ...published(h.JE, 2)]);
      restoreAttributes = rememberAttributes([h.document.documentElement, h.document.body]);
    }
    // A test may ask twice, for a page after the page it is done with.
    if (!user) t.after(async () => { try { await leave?.(h); } finally { user = null; h.verify(); } });
    user = t;
    // What an earlier test left on the page goes away before the state is put back, as on a navigation.
    h.document.body.replaceChildren();
    restore();
    restoreAttributes();
    h.window.localStorage.clear();
    h.window.sessionStorage.clear();
    if (h.window.location.href !== address) h.window.history.replaceState(null, '', address);
    reset?.(h, options);
    return h;
  };
}

/**
 * `JE.session` for a shared window: `signIn()` tells the modules that the user changed, so they drop what they hold.
 * `listeners` has each module's own handler, by the name it gave.
 */
export function sessionStub(user = 'user-a', server = 'server-a') {
  const listeners = new Map();
  return {
    getUserId: () => user, getServerId: () => server,
    getEpoch: () => 0, isCurrent: () => true, listeners,
    onUserChange: (name, listener) => { listeners.set(name, listener); },
    signIn() { for (const listener of listeners.values()) listener({ userId: user, serverId: server, previousUserId: null }); },
  };
}
