// What every frontend test file runs on: the virtual clock and the accelerated jsdom. Shared helpers import it, and
// the runner (tests/frontend/run.mjs) loads it before any test file. It must come before the first import of jsdom.
import './clock.mjs';
import './scripts.mjs';
import './jsdom.mjs';
