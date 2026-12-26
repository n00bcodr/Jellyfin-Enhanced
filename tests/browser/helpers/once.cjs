// The runner (tests/browser/run.cjs) loads specs and helpers afresh for every spec file, slot and project. What a helper
// makes of the checkout's own files is the same each time: `once(key, make)` makes it once per process.
const made = (globalThis[Symbol.for('jellyfin-enhanced.browser-tests')] ??= new Map());
const once = (key, make) => { if (!made.has(key)) made.set(key, make()); return made.get(key); };

module.exports = { once };
