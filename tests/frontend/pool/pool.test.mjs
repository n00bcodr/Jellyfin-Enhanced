// The runner itself (run.mjs, pool.mjs, worker.mjs): what it reports, and that files in one process do not meet.
import assert from 'node:assert/strict';
import { execFile, fork, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import v8 from 'node:v8';
import frame from '../../runner/all/frames.cjs';
import { lines as jsonLines } from '../../runner/all/link.cjs';
import { repositoryRoot } from '../helpers/discovery.mjs';

const fixtures = 'tests/frontend/pool/fixtures';
const environment = { ...process.env, JE_TEST_POOL: '1', JE_TEST_CONCURRENCY: '2', JE_TEST_DOM: '0', NODE_TEST_CONTEXT: undefined };
/** The exit code, both reports and the early failures of one run of the fixtures. */
async function run(names, env = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'je-pool-'));
  try {
    const early = join(directory, 'early'), results = join(directory, 'results');
    const { code, text } = await new Promise(resolve => {
      execFile(process.execPath, ['tests/frontend/run.mjs', '--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=./scripts/restructure-gates-reporter.mjs', `--test-reporter-destination=${results}`, ...names.map(name => `${fixtures}/${name}.mjs`)],
        { cwd: repositoryRoot, env: { ...environment, JE_EARLY_FAILURES: early, ...env } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, text: stdout + stderr }));
    });
    const lines = path => { try { return readFileSync(path, 'utf8').trim().split('\n').map(line => line.replaceAll(`${fixtures}/`, '')).sort(); } catch { return []; } };
    const counts = Object.fromEntries([...text.matchAll(/^ℹ (\w+) (\d+)$/gm)].map(([, name, count]) => [name, Number(count)]));
    return { code, text, counts, results: lines(results), early: lines(early) };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

// Which file gets which limit: on a full machine any process can stand still for a moment, while it waits for memory or for a
// processor. So only the two files that are to be stopped for standing still have the short time, one after the other.
const stuck = JE_TEST_POOL => run(['loops', 'waits'], { JE_TEST_STUCK_AFTER: '1', JE_TEST_CONCURRENCY: '1', JE_TEST_POOL });
const large = { JE_TEST_MAX_MEMORY: '500' };
/** Every other failure, in one run of the pool for the tests that look at it. */
let everything;
const failing = () => (everything ??= run(['failures', 'dies', 'grows', 'alone'], large));

test('every kind of failure is reported for its own test, and the other tests and files still run', async () => {
  const { code, text, counts, results, early } = await failing();
  assert.equal(code, 1, text);
  assert.deepEqual(results, [
    'FAIL dies.mjs :: dies.mjs', 'FAIL grows.mjs :: grows.mjs',
    'FAIL failures.mjs :: deep', 'FAIL failures.mjs :: parent', 'FAIL failures.mjs :: parent > bad child', 'FAIL failures.mjs :: rejects later', 'FAIL failures.mjs :: waits for something that never happens',
    'PASS alone.mjs :: has its own process', 'PASS dies.mjs :: before', 'PASS failures.mjs :: good', 'PASS failures.mjs :: parent > good child',
    'SKIP failures.mjs :: skipped', 'SKIP failures.mjs :: todo',
  ].sort(), text);
  assert.equal(counts.tests, results.length);
  assert.equal(counts.pass, 4);
  assert.equal(counts.fail + counts.cancelled, 7);
  assert.deepEqual(early.filter(line => !line.endsWith(':: todo')), results.filter(line => line.startsWith('FAIL')).map(line => line.replace('FAIL', '✖')).sort());
  for (const expected of ['printed by a test', /\+ actual/, /TypeError: wrong/, /\[cause\]: Error: inner/, /Error: late/, /the process ended \(exit code 3\).*last test started: ends the process/]) assert.match(text, expected instanceof RegExp ? expected : new RegExp(expected));
});

test('files that share a process start clean, and a passing run succeeds', async () => {
  const { code, text, counts } = await run(['leaves-things', 'finds-nothing', 'alone']);
  assert.equal(code, 0, text);
  assert.deepEqual([counts.tests, counts.pass, counts.fail], [3, 3, 0]);
  const processes = [...text.matchAll(/^process (\d+)$/gm)].map(([, id]) => id);
  assert.equal(processes.length, 3, text);
  assert.equal(new Set(processes).size, 2, 'the two files with the same word share a process, the third has its own');
});

for (const [mode, JE_TEST_POOL] of [['pool', '1'], ['plain node --test', '0']]) {
  test(`${mode}: a file that makes no progress or takes too much memory is stopped and reported, and the others still run`, async () => {
    const [{ code, text, results }, others] = await Promise.all([
      stuck(JE_TEST_POOL),
      mode === 'pool' ? failing() : run(['grows', 'alone'], { ...large, JE_TEST_POOL }),
    ]);
    assert.deepEqual([code, others.code], [1, 1], text + others.text);
    for (const line of ['FAIL loops.mjs :: loops.mjs', 'FAIL waits.mjs :: waits.mjs']) assert.ok(results.includes(line), `${line}\n${text}`);
    for (const line of ['FAIL grows.mjs :: grows.mjs', 'PASS alone.mjs :: has its own process']) assert.ok(others.results.includes(line), `${line}\n${others.text}`);
    // A loop that hardly gets a processor looks idle, so it may be stopped for either.
    assert.match(text, /no test started or ended in (1 s of CPU time|2\.5 s, and it did nothing) \(last test started: around > loops for ever\); the process was stopped/);
    assert.match(text, /no test started or ended in 2\.5 s, and it did nothing \(last test started: waits for ever\); the process was stopped/);
    assert.match(others.text, /more than 500 MB of memory \(last test started: grows > more\); the process was stopped/);
  });

  test(`${mode}: a looping test process ends by itself when the runner is killed`, async () => {
    const directory = mkdtempSync(join(tmpdir(), 'je-pool-')), socket = join(directory, 'socket');
    const server = createServer().listen(socket);
    try {
      await once(server, 'listening');
      const runner = spawn(process.execPath, ['tests/frontend/run.mjs', `${fixtures}/loops.mjs`], { cwd: repositoryRoot, stdio: 'ignore', env: { ...environment, JE_TEST_POOL, JE_POOL_SOCKET: socket } });
      const [looping] = await once(server, 'connection');       // it stays open for as long as that process lives
      looping.on('error', () => {}).resume();
      runner.kill('SIGKILL');
      await once(looping, 'close');
    } finally { server.close(); rmSync(directory, { recursive: true, force: true }); }
  });
}

/**
 * A full run (tests/all.mjs) with another machine, which goes away as soon as it has reported a part of a file. This
 * machine gets no work before that.
 */
function machineThatGoesAway(path) {
  const { TYPE, frames, write } = frame, held = [];
  let runner, lost = false, server;
  const say = message => runner.write(`${JSON.stringify(message)}\n`);
  function other(socket, { fork: module, args, execArgv, env }) {
    const child = fork(module, args, { cwd: repositoryRoot, env: { ...process.env, ...env, NODE_TEST_CONTEXT: undefined }, execArgv, serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    child.on('message', message => {
      if (lost) return;
      write(socket, TYPE.message, v8.serialize(message));
      if (!message.events || message.done) return;
      lost = true;
      socket.end(); child.kill('SIGKILL');
      for (const ask of held.splice(0)) say({ ask, granted: true });
    });
    frames(socket, (type, data) => { if (type === TYPE.message && child.connected) child.send(v8.deserialize(data)); });
    socket.on('close', () => child.kill('SIGKILL'));
  }
  server = createServer(socket => socket.on('error', () => {}).once('data', data => {
    const request = JSON.parse(data.toString().split('\n')[0]);
    if (request.host) { other(socket, request); return; }
    runner = socket;
    jsonLines(socket, ({ ask, host, cpu }) => { if (ask !== undefined) { if (host === 'local' && cpu && !lost) held.push(ask); else say({ ask, granted: true }); } });
    say({ host: { name: 'local', cores: 1, local: true } }); say({ host: { name: 'other', cores: 1, local: false } });
  }));
  return new Promise(resolve => server.listen(path, () => resolve({ close: () => server.close(), wasLost: () => lost })));
}

test('what a lost machine had begun runs again here, and its tests count once', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'je-pool-')), path = join(directory, 'budget');
  const machine = await machineThatGoesAway(path);
  try {
    const names = ['failures', 'alone', 'finds-nothing'];
    const [here, both] = await Promise.all([run(names), run(names, { JE_TEST_BUDGET: path })]);
    assert.ok(machine.wasLost());
    assert.deepEqual([both.code, both.counts.tests, both.results], [here.code, here.counts.tests, here.results], both.text);
  } finally { machine.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('a file without a test, or with one that never reports, is a failure', async () => {
  const { code, text, results } = await run(['no-tests', 'stops-reporting', 'alone']);
  assert.equal(code, 1, text);
  assert.deepEqual(results.filter(line => line.startsWith('FAIL')), ['FAIL no-tests.mjs :: no-tests.mjs', 'FAIL stops-reporting.mjs :: stops-reporting.mjs'], text);
  assert.match(text, /there is no test in it/);
  assert.match(text, /2 tests and suites were registered and 1 reported/);
});
