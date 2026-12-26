// Loaded (`--require`) by tests/frontend/run.mjs without its pool into `node --test`, which ends its files' processes only
// if it is asked to, and into each of those.
const { url: debuggerUrl } = require('node:inspector');
const { watch } = require('./watchdog.cjs');

const { progress } = watch();
// Only a file's own process has tests to wait for, and one that is being debugged may stand still.
if (process.env.NODE_TEST_CONTEXT === 'child-v8' && !debuggerUrl()) {
  const { afterEach, beforeEach } = require('node:test');
  progress(process.argv[1]);
  beforeEach(t => progress(t.fullName));
  afterEach(() => progress());
}
