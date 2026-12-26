// A script's text is compiled once per process and run in every window that needs it: each run gets its own functions
// and closures, only the compiled code is shared. This holds for everything run with vm.runInContext (jsdom runs a
// page's <script> elements that way) and for `evaluate`, which tests use to run a classic script in a window.
import vm from 'node:vm';

const compiled = new Map();   // code → { file and offsets → vm.Script }
const plain = new Set(['filename', 'lineOffset', 'columnOffset', 'displayErrors']);

function scriptFor(code, { filename = 'evalmachine.<anonymous>', lineOffset = 0, columnOffset = 0 } = {}) {
  if (!compiled.has(code)) compiled.set(code, new Map());
  const versions = compiled.get(code);
  const key = `${filename}:${lineOffset}:${columnOffset}`;
  if (!versions.has(key)) versions.set(key, new vm.Script(code, { filename, lineOffset, columnOffset }));
  return versions.get(key);
}

const runInContext = vm.runInContext;
vm.runInContext = function (code, context, options) {
  const given = typeof options === 'string' ? { filename: options } : options ?? {};
  if (typeof code !== 'string' || !vm.isContext(context) || Object.keys(given).some(name => !plain.has(name))) {
    return Reflect.apply(runInContext, this, arguments);
  }
  return scriptFor(code, given).runInContext(context, { displayErrors: given.displayErrors ?? true });
};

// A window seen from outside is its context's global object, not the object the context was made from, which vm wants.
const contexts = new WeakMap();
const createContext = vm.createContext;
vm.createContext = function (...args) {
  const context = Reflect.apply(createContext, this, args);
  contexts.set(scriptFor('this').runInContext(context), context);
  return context;
};

/**
 * The object behind a window: what the page's scripts and `window` itself define ends up on it, and reading its property
 * descriptors costs a fraction of reading them through the window.
 */
export const contextOf = window => contexts.get(window) ?? window;

/**
 * Run `code` in a jsdom window as a classic script, the way a <script> element or the served bundle runs it: `this` is
 * the window and top-level declarations are global. The result is the script's last value. A window without scripts of
 * its own (no `runScripts`) cannot run it.
 */
export function evaluate(window, code, filename) {
  return vm.runInContext(code, contextOf(window), filename ? { filename } : undefined);
}
