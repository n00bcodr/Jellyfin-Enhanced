'use strict';
// Cheaper windows. jsdom defines ~170 interface classes in every new window, of which a test uses a few dozen. Here
// each class is defined when it is first asked for: by the page, by jsdom itself, or as the base of another one.
// The one thing a page could notice: until then the property descriptor of window.<Class> is that of an accessor.
const WINDOW = Symbol('je window');
const interfaces = { all: null };
const VISIBLE = ['Window'];

/** The prototype of every window's constructor registry: reading a name that is not there yet installs it. */
const registryPrototype = Object.create(null);
/** One getter and setter per interface, shared by all windows. */
const lazyGlobals = Object.create(null);

exports.useInterfaces = all => {
  interfaces.all = all;
  for (const name of Object.keys(all)) {
    Object.defineProperty(registryPrototype, name, {
      configurable: true,
      get() {
        all[name].install(this[WINDOW], VISIBLE);
        if (name === 'DOMException') Object.setPrototypeOf(this[name].prototype, this[WINDOW].Error.prototype);
        return Object.hasOwn(this, name) ? this[name] : undefined;
      },
      set(value) { Object.defineProperty(this, name, { configurable: true, enumerable: true, writable: true, value }); },
    });
    lazyGlobals[name] = {
      configurable: true,
      enumerable: false,
      get() { return this[exports.registrySymbol][name]; },
      set(value) { Object.defineProperty(this, name, { configurable: true, enumerable: false, writable: true, value }); },
    };
  }
  // The one class with a second name.
  lazyGlobals.webkitURL = { ...lazyGlobals.URL, set(value) { Object.defineProperty(this, 'webkitURL', { configurable: true, enumerable: false, writable: true, value }); } };
  // The one interface without a class, which the registry never holds.
  lazyGlobals.NodeFilter.get = function () { delete this.NodeFilter; all.NodeFilter.install(this, VISIBLE); return this.NodeFilter; };
  delete registryPrototype.NodeFilter;
};
exports.createRegistry = window => { const registry = Object.create(registryPrototype); Object.defineProperty(registry, WINDOW, { value: window }); return registry; };
exports.installInterfaces = window => { Object.defineProperties(window, lazyGlobals); };

/** What a generated `install` does last: the class becomes a global, unless the page has put something else there. */
exports.expose = (window, name, constructor) => {
  const current = Object.getOwnPropertyDescriptor(window, name);
  if (current !== undefined && current.get === lazyGlobals[name]?.get) Object.defineProperty(window, name, { configurable: true, enumerable: false, writable: true, value: constructor });
};

/** window[name], a constructor that `create()` makes, made when first read. */
exports.lazyConstructor = (window, name, create) => {
  const define = value => Object.defineProperty(window, name, { configurable: true, enumerable: false, writable: true, value });
  Object.defineProperty(window, name, { configurable: true, enumerable: false, get() { const value = create(); define(value); return value; }, set: define });
};

/** A function that gives what `create()` made when it was first called. */
exports.once = create => { let made; return () => (made ??= create()); };

/** Copies what `source` has and `target` lacks, as jsdom's mixin does, reading the source only once. */
const mixins = new WeakMap();
exports.mixin = (target, source) => {
  let entries = mixins.get(source);
  if (entries === undefined) mixins.set(source, entries = Reflect.ownKeys(source).map(key => [key, Object.getOwnPropertyDescriptor(source, key)]));
  for (let i = 0; i < entries.length; i++) if (!(entries[i][0] in target)) Object.defineProperty(target, entries[i][0], entries[i][1]);
};

/**
 * `install()` defines the on<event> properties and what belongs to them on the window that `use(window)` has set. It
 * runs for the first window only. The others get the same properties at once, with accessors that all windows share.
 */
exports.handlers = (use, install) => {
  let properties = null;
  return window => {
    if (properties === null) {
      const before = new Set(Reflect.ownKeys(window));
      use(window);
      install();
      properties = {};
      for (const key of Reflect.ownKeys(window)) if (!before.has(key)) {
        const { get, set, ...rest } = Object.getOwnPropertyDescriptor(window, key);
        properties[key] = !get ? { ...rest, value: typeof rest.value === 'function' ? rest.value : undefined } : { ...rest,
          get() { use(this._globalObject); return get(); },
          set(value) { use(this._globalObject); set(value); },
        };
      }
    }
    Object.defineProperties(window, properties);
    window._initGlobalEvents();
  };
};

/** An object that V8 keeps as a dictionary from the start, which it otherwise turns into one after hundreds of properties. */
exports.empty = () => {
  const object = { a: 0, b: 0 };
  delete object.a;
  delete object.b;
  return object;
};

/** What `xpath(window)` defines (level3/xpath.js), defined when the page first reads any of it. */
exports.lazyXPath = (window, xpath) => {
  const lazy = (owner, name) => {
    const define = value => Object.defineProperty(owner, name, { configurable: true, enumerable: true, writable: true, value });
    Object.defineProperty(owner, name, { configurable: true, enumerable: true, get() { xpath(window); return owner[name]; }, set: define });
  };
  for (const name of ['XPathException', 'XPathExpression', 'XPathResult', 'XPathEvaluator']) lazy(window, name);
  for (const name of ['createExpression', 'createNSResolver', 'evaluate']) lazy(window.Document.prototype, name);
};
