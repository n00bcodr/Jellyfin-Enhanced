// jsdom as the suite uses it: the package from node_modules, sped up while it is loaded (jsdom/patches.cjs) and
// following the virtual clock. Nothing in node_modules is changed. JE_STOCK_JSDOM=1 leaves jsdom as it is (only the
// clock is applied), to compare the two or to rule the patches out while looking into a failure.
import { createRequire } from 'node:module';
import Module, { enableCompileCache } from 'node:module';
import { join } from 'node:path';
import vm from 'node:vm';
import { clock } from './clock.mjs';

const require = createRequire(import.meta.url);
// V8's compiled code of the packages is reused between processes (keyed by content), as run.mjs does for its workers.
if (process.env.JE_NODE_COMPILE_CACHE !== '0') enableCompileCache(process.env.NODE_COMPILE_CACHE || join(import.meta.dirname, '../../../../node_modules/.cache/node-compile-cache'));
export const stock = process.env.JE_STOCK_JSDOM === '1';

// A test file run on its own with `node --test` may have imported jsdom before a helper: it then runs on jsdom as it is.
// (An import that is only linked yet is in the cache too, but not loaded.)
const loaded = require.cache[require.resolve('jsdom')]?.loaded === true;
if (!stock && !loaded) {
  const patches = require('./jsdom/patches.cjs');
  const { generated, preamble } = patches;          // `generated`: the edits shared by all of jsdom/living/generated/
  const pending = new Set(Object.keys(patches).filter(name => name.includes('/lib/')));
  const compile = Module.prototype._compile;
  Module.prototype._compile = function (source, filename, ...rest) {
    const at = filename.lastIndexOf('/node_modules/');
    const name = at < 0 ? '' : filename.slice(at + '/node_modules/'.length);
    if (pending.delete(name)) {
      for (const [from, to] of patches[name]) {
        const first = source.indexOf(from);
        if (first < 0 || source.indexOf(from, first + 1) >= 0) throw new Error(`tests/frontend/helpers/runtime/jsdom/patches.cjs: the text to replace in ${name} is ${first < 0 ? 'missing' : 'not unique'}: ${from.slice(0, 80)}`);
        source = source.slice(0, first) + to + source.slice(first + from.length);
      }
    }
    if (name.startsWith('jsdom/lib/jsdom/living/generated/')) source = generated(source, name);
    if (name.startsWith('jsdom/')) source = source.replace('"use strict";', () => `"use strict"; ${preamble(source)}`);
    return Reflect.apply(compile, this, [source, filename, ...rest]);
  };
  require('jsdom');
  Module.prototype._compile = compile;
  if (pending.size) throw new Error(`jsdom no longer has: ${[...pending].join(', ')}`);
}

// Every window's Date and performance.now follow the virtual clock (its timers do through the process's own).
const installDate = new vm.Script(clock.dateSource, { filename: 'je-test-clock.js' });
const createContext = vm.createContext;
vm.createContext = function (...args) {
  const context = Reflect.apply(createContext, this, args);
  installDate.runInContext(context)(clock.dateNow);
  return context;
};
require('jsdom');
