// The virtual clock (clock.mjs): time passes only when nothing else can happen, and then at once.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import test from 'node:test';
import { promisify } from 'node:util';
import { advance, clock, real, settle, until } from './clock.mjs';
import { evaluate } from './scripts.mjs';
import './setup.mjs';
import { JSDOM } from 'jsdom';

const page = (html = '') => new JSDOM(html, { url: 'http://jf.test/', runScripts: 'outside-only', pretendToBeVisual: true }).window;
/** Run `action` and return the virtual milliseconds it took. */
async function took(action) { const start = clock.elapsed; await action(); return clock.elapsed - start; }

test('timers fire in the order of their time, then of their creation, with promises and immediates in between', async () => {
  const seen = [], note = text => () => { seen.push(`${text}@${Math.round(clock.elapsed - start)}`); };
  const start = clock.elapsed;
  setTimeout(note('c'), 30); setTimeout(note('a'), 10); setTimeout(note('b'), 10); setTimeout(note('late'), 3_600_000);
  setTimeout(() => { note('zero')(); Promise.resolve().then(note('promise')); setImmediate(note('immediate')); }, 0);
  const cleared = setTimeout(note('cleared'), 5), refreshed = setTimeout(note('refreshed'), 15);
  clearTimeout(cleared);
  setTimeout(() => refreshed.refresh(), 12);
  const repeated = setInterval(() => { note('tick')(); if (seen.filter(entry => entry.startsWith('tick')).length === 3) clearInterval(repeated); }, 20);
  await advance(100);
  assert.deepEqual(seen, ['zero@1', 'promise@1', 'immediate@1', 'a@10', 'b@10', 'tick@20', 'refreshed@27', 'c@30', 'tick@40', 'tick@60']);
  assert.equal(await took(() => advance(3_600_000)), 3_600_000);
  assert.equal(seen.at(-1), 'late@3600000');
});

test('Date and performance follow the clock, in this process and in every window', async () => {
  const window = page(), date = Date.now(), at = performance.now(), inside = window.Date.now(), insideAt = window.performance.now();
  await wait(3000);
  assert.deepEqual([Date.now() - date, window.Date.now() - inside, Math.round(performance.now() - at), Math.round(window.performance.now() - insideAt)], [3000, 3000, 3000, 3000]);
  assert.ok(new Date() instanceof Date && new window.Date() instanceof window.Date && !(new window.Date() instanceof Date));
  assert.equal(new Date(5).getTime(), 5);
  assert.equal(evaluate(window, 'new Date().getTime() === Date.now() && class extends Date {}.name'), '');
  window.close();
});

test('timers and animation frames of a window take no time, and end with the window', async () => {
  const window = page(), seen = [];
  window.setTimeout(() => seen.push('timer'), 3000);
  window.requestAnimationFrame(() => seen.push('frame'));
  assert.equal(await took(() => until(() => seen.length === 2)), 3000);
  assert.deepEqual(seen, ['frame', 'timer']);
  window.setTimeout(() => seen.push('after closing'), 10);
  window.close();
  await advance(1000);
  assert.equal(seen.length, 2);
});

test('settle finishes what is under way and stops before a debounce', async () => {
  const seen = [];
  const chain = async () => { for (let i = 0; i < 20; i++) await new Promise(done => { setTimeout(done, 0); }); seen.push('chain'); };
  chain(); setTimeout(() => seen.push('debounce'), 250);
  await settle();
  assert.deepEqual(seen, ['chain']);
  await advance(250);
  assert.deepEqual(seen, ['chain', 'debounce']);
});

test('skip makes it later without anything happening in between', async () => {
  const seen = [], before = clock.elapsed;
  setTimeout(() => seen.push('waited'), 100);
  clock.skip(60_000);
  assert.equal(clock.elapsed - before, 60_000);
  await advance(99);
  assert.deepEqual(seen, []);
  await advance(1);
  assert.deepEqual(seen, ['waited']);
});

test('until returns the value, and fails at once when nothing can bring it about any more', async () => {
  let value = 0;
  setTimeout(() => { value = 7; }, 9000);
  assert.equal(await until(() => value), 7);
  const before = real.now();
  await assert.rejects(until(() => false, 'nothing to wait for'), /nothing to wait for/);
  const ticking = setInterval(() => {}, 100);
  assert.ok(await took(() => assert.rejects(until(() => false, () => 'still ticking', { within: 60_000 }), /still ticking/)) >= 60_000);
  clearInterval(ticking);
  assert.ok(real.now() - before < 60_000, 'no real minute passed');
});

test('a timer does not overtake work outside this event loop', async () => {
  let late = false;
  const limit = setTimeout(() => { late = true; }, 3_600_000);
  const { stdout } = await promisify(execFile)(process.execPath, ['-e', 'console.log("done")']);
  assert.equal(stdout, 'done\n');
  assert.equal((await crypto.subtle.digest('SHA-256', new Uint8Array(1 << 20))).byteLength, 32);
  assert.equal(late, false, 'an hour did not pass while a process and a digest were at work');
  clearTimeout(limit);
});

test('a request that was under way when the clock started does not hide later work outside this event loop', async () => {
  // Node 22 still closes the file of the module it has just loaded when the clock is installed.
  const code = `import { stat, writeSync } from 'node:fs';
    import { clock, real } from ${JSON.stringify(new URL('clock.mjs', import.meta.url).href)};
    await new Promise(done => { stat('.', done); clock.reset(); });
    let late = false;
    process.stdin.once('data', () => { writeSync(1, String(late)); process.exit(); });
    setTimeout(() => { late = true; }, 3_600_000);
    for (let turn = 0; turn < 20; turn++) await new Promise(done => { real.setImmediate(done); });
    writeSync(1, 'reading ');`;
  const run = promisify(execFile)(process.execPath, ['--input-type=module', '-e', code]);
  run.child.stdout.once('data', () => run.child.stdin.end('answer'));
  assert.equal((await run).stdout, 'reading false', 'an hour did not pass while one answer was awaited');
});

test('a script is compiled once and still has its own functions and globals in every window', () => {
  const code = 'var count = 0; function next() { return ++count; } next.owner = this; next';
  const windows = [page(), page()], [first, second] = windows.map(window => evaluate(window, code, 'counter.js'));
  assert.notEqual(first, second);
  assert.deepEqual([first(), first(), second()], [1, 2, 1]);
  assert.ok(first.owner === windows[0] && windows[1].count === 1 && first instanceof windows[0].Function);
  assert.throws(() => evaluate(windows[0], 'null.x', 'broken.js'), error => /broken\.js:1/.test(error.stack));
  for (const window of windows) window.close();
});
