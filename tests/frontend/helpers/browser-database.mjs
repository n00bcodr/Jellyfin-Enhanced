import { buildSync } from 'esbuild';
import { repositoryRoot } from './discovery.mjs';

let code;
/** The part of the store every page has compiled in, as code that puts it at `window.store`. */
export const pagesStore = () => code ??= buildSync({
  absWorkingDir: repositoryRoot, bundle: true, write: false, format: 'iife', target: 'es2020', logLevel: 'silent',
  stdin: { resolveDir: repositoryRoot, sourcefile: 'je-test-page.ts', loader: 'ts', contents: "import { keptPages } from './client/src/core/kept-pages';\nimport { doubtKept, forgetKept } from './client/src/core/live';\nObject.assign(window, { store: { keptPages, doubtKept, forgetKept } });\n" }
}).outputFiles[0].text;

/**
 * IndexedDB as far as JE's stores of whole records use it (client/src/core/kept-pages.ts). One of these is one
 * browser: give it to one page after another. `opened` and `writes` count what pages cost it, `slow` is how long (ms) it
 * takes to answer on a busy device.
 */
export function browserDatabase() {
  const databases = new Map(), connections = new Map();
  const browser = { databases, opened: 0, writes: 0, refuses: false, slow: 0 };
  const soon = callback => { queueMicrotask(callback); };
  const within = (range, key) => (range instanceof KeyRange ? key >= range.lower && key <= range.upper : key === range);
  class KeyRange { constructor(lower, upper) { Object.assign(this, { lower, upper }); } static bound(lower, upper) { return new KeyRange(lower, upper); } }
  browser.IDBKeyRange = KeyRange;
  browser.indexedDB = {
    open(name, version) {
      browser.opened++;
      const request = {};
      soon(() => {
        if (browser.refuses) { request.error = new Error('A mutation operation was attempted on a database that did not allow mutations.'); request.onerror?.(); return; }
        const isNew = !databases.has(name);
        if (isNew) databases.set(name, { version, stores: {} });
        const { stores } = databases.get(name), open = connections.get(name) ?? new Set();
        connections.set(name, open);
        request.result = {
          createObjectStore: (store, { keyPath }) => { stores[store] = { keyPath, rows: new Map() }; },
          close() { open.delete(request.result); },
          transaction(store) {
            if (!open.has(request.result)) throw new Error('The database connection is closing.');
            const { rows, keyPath } = stores[store], work = [], transaction = {};
            const later = action => { const asked = {}; work.push(() => { asked.result = action(); asked.onsuccess?.(); }); return asked; };
            transaction.objectStore = () => ({
              getAll: () => later(() => structuredClone([...rows.values()])),
              put: value => { browser.writes++; return later(() => { rows.set(value[keyPath], structuredClone(value)); }); },
              delete: range => later(() => { for (const key of [...rows.keys()]) if (within(range, key)) rows.delete(key); }),
              clear: () => later(() => rows.clear())
            });
            const run = () => { for (const action of work) action(); transaction.oncomplete?.(); };
            soon(() => { if (browser.slow) setTimeout(run, browser.slow); else soon(run); });
            return transaction;
          }
        };
        open.add(request.result);
        if (isNew) request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    },
    /** Asks who has it open to close it, and waits for them: a page that does not keeps what is in it. */
    deleteDatabase(name) {
      soon(() => {
        for (const connection of connections.get(name) ?? []) connection.onversionchange?.();
        soon(() => { if (!connections.get(name)?.size) databases.delete(name); });
      });
      return {};
    }
  };
  /** What a store holds, by key. */
  browser.rows = (name, store) => [...databases.get(name)?.stores[store]?.rows.values() ?? []];
  /** Gives it to a page before the page's scripts run. */
  browser.into = window => { window.indexedDB = browser.indexedDB; window.IDBKeyRange = KeyRange; };
  return browser;
}
