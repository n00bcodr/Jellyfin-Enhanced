#!/usr/bin/env node
// Every test and every check of the repository at the same time, under one budget of cores and memory:
//
//   npm run test:all                               everything, on this machine
//   npm run test:all -- --with <ssh host>[:<dir>]  also on another machine (repeatable; or JE_TEST_HOSTS=a,b)
//   npm run test:all -- --only test:backend,client:check   some of it (--list names them all), or --without <suites>
//   npm run test:all -- --cores 6 --memory 8000    less than this machine has: by default all cores that other runs leave it
//                                                  (runner/all/machine.py), and the memory that is free now but for 4 GB
//
// Prints a line when a suite ends, the complete output of what failed, and a table. The logs, and `PASS|FAIL|SKIP <test>`
// lines per suite, stay in artifacts/all/. A suite also fails when it did not run exactly the tests that this run finds
// in the sources. Exit code: 0 all passed, 1 something failed, 2 usage, 130 stopped.
// How the work is shared out: runner/all/budget.mjs, among all runs here runner/all/machine.py; other machines:
// runner/all/remote.mjs; all in tests/README.md.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { availableParallelism } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Budget } from './runner/all/budget.mjs';
import frame from './runner/all/frames.cjs';
import clocks from './runner/all/clock.cjs';
import link from './runner/all/link.cjs';
import machineShare from './runner/all/machine.cjs';
import { LEFT, available, temporaryFolder, watchMemory } from './runner/all/memory.mjs';
import { guard, leave, stopProcesses, stopSuite } from './runner/all/processes.mjs';
import { SUITES } from './runner/all/suites.mjs';

const { TYPE, frames, write } = frame;
const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const usage = message => { console.error(`${message}\nSee the head of tests/all.mjs.`); process.exit(2); };

let options;
try {
  options = parseArgs({ options: { with: { type: 'string', multiple: true }, only: { type: 'string', multiple: true }, without: { type: 'string', multiple: true }, cores: { type: 'string' }, memory: { type: 'string' }, list: { type: 'boolean' } } }).values;
} catch (error) { usage(error.message); }
const [names, without] = [options.only, options.without].map(texts => (texts ?? []).flatMap(text => text.split(',')).filter(Boolean));
for (const name of [...names, ...without]) if (!SUITES.some(suite => suite.name === name)) usage(`There is no suite ${name}. Suites: ${SUITES.map(suite => suite.name).join(', ')}`);
const suites = SUITES.filter(suite => (!names.length || names.includes(suite.name)) && !without.includes(suite.name));
if (options.list) { for (const suite of suites) console.log(`${suite.name.padEnd(24)} ${suite.about}`); process.exit(0); }
const number = (text, name) => { const value = Number(text); if (!(value > 0)) usage(`--${name} must be a positive number`); return value; };
const cores = options.cores ? number(options.cores, 'cores') : availableParallelism();
const targets = options.with ?? (process.env.JE_TEST_HOSTS ?? '').split(',').filter(Boolean);

// ------------------------------------------------------------------------------------------------- the folders
const run = randomUUID();
let started = performance.now();
const seconds = () => (performance.now() - started) / 1000;
const logs = join(root, 'artifacts/all');
mkdirSync(logs, { recursive: true });
const holder = join(logs, 'running');
if (existsSync(holder)) {
  const [pid, id] = readFileSync(holder, 'utf8').split(' ');
  let alive = false;
  try { alive = readFileSync(`/proc/${pid}/cmdline`, 'latin1').includes('all.mjs'); } catch { /* it ended without cleaning up */ }
  if (alive) { console.error(`Another full run is using this checkout (process ${pid}); its suites write the same build outputs. A second checkout can run at the same time.`); process.exit(2); }
  await stopProcesses(id);
}
writeFileSync(holder, `${process.pid} ${run}`);
for (const name of readdirSync(logs)) if (!/^(running|asked-\w+)$/.test(name)) rmSync(join(logs, name), { recursive: true, force: true });

// Whole runs stand in a line (machine.py): until this one is let in it starts nothing, and nothing counts its time.
// One that is stopped while it waits (a command that may take ten minutes, say) and comes again within five has its old turn.
const line = suites.some(suite => suite.shares) || suites.reduce((sum, suite) => sum + suite.cpu, 0) > 4 ? 'much' : 'little';
const asked = join(logs, `asked-${line}`), now = Date.now() / 1000;
let since = now;
try {
  const { since: first } = JSON.parse(readFileSync(asked, 'utf8'));
  if (Number.isFinite(first) && first <= now && Math.abs(now - statSync(asked).mtimeMs / 1000) < 300) since = first;
} catch { /* there is none, or not a whole one */ }
writeFileSync(asked, JSON.stringify({ since }));
const stillWaits = setInterval(() => { try { utimesSync(asked, new Date(), new Date()); } catch { /* somebody tidied up */ } }, 10_000);
let resized = () => {}, may = 1;
// Many a piece uses less than the cores it asks for: while processors are idle, this run may have more than there are.
const here = machineShare.joinMachine({ group: root, name: 'test:all', most: options.cores ? cores : 2 * cores, mb: options.memory && number(options.memory, 'memory'),
  line, since, change(cores) { may = cores; resized(); }, tell: text => console.log(text) });
await here.turn;
clearInterval(stillWaits);
rmSync(asked, { force: true });
if (seconds() > 1) console.log(`Let in after ${seconds().toFixed(0)} s.`);
started = performance.now();
const memory = options.memory ? number(options.memory, 'memory') : available() - LEFT;
process.env.TMPDIR = temporaryFolder();
const scratch = mkdtempSync(join(process.env.TMPDIR.length < 60 ? process.env.TMPDIR : '/var/tmp', 'je-all-'));   // the path of a socket may have 107 characters
const address = join(scratch, 'budget');
const environment = { ...process.env, JE_TEST_RUN: run };
delete environment.JE_TEST_HOSTS;
const over = guard(run, scratch);

// ------------------------------------------------------------------------------------------------- the machines
const budget = new Budget(Object.fromEntries(suites.filter(suite => suite.shares).map(suite => [suite.name, suite.shares])), ({ host }) => { short.set(host, (short.get(host) ?? 0) + 1); },
  () => { const { want, use } = budget.use('local'); here.say(want, use); });
const short = new Map();                                                    // machine -> processes that had to wait for memory
const free = () => available() - LEFT;
budget.addHost('local', { cores: may, mb: memory, spare: options.memory ? undefined : free });
resized = () => budget.resize('local', may);
const time = clocks.clock();
let looked = 0;
setInterval(() => {
  budget.look();
  const now = time(), passed = now - looked;
  looked = now;
  for (const state of states.values()) state.look?.(passed);
}, 1000).unref();
const machines = new Map();                                                 // the other ones, by name
const suiteSockets = new Set();
const describe = host => ({ host: { name: host.name, cores: host.cores, local: host.name === 'local' } });
const say = (socket, message) => { if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`); };
const joining = targets.map(async target => {
  const label = target.split(':')[0];
  try {
    const { connectHost } = await import('./runner/all/remote.mjs');
    const machine = await connectHost(target, { root, run, folder: scratch, log: join(logs, `host-${target.replace(/[^\w.-]/g, '_')}.log`),
      onLost(reason) {
        machines.delete(target); budget.removeHost(target);
        note(`LOST ${label}: ${reason}. Its unfinished work runs here.`);
      } });
    if (stopping) { await machine.close(); return; }
    machines.set(target, machine);
    budget.addHost(target, { cores: machine.cores, mb: machine.mb - LEFT });
    note(`${label} joined: ${machine.cores} cores, the same tree ${machine.tree.slice(0, 12)}`);
    for (const socket of suiteSockets) say(socket, describe(machine));
    newMachine(machine);
  } catch (error) { note(`WITHOUT ${label}: ${error.message}. Everything runs on the machines that are left.`); }
});

// The suites' sockets (runner/all/link.cjs): one per suite for the budget, one for each process it has elsewhere.
const server = createServer(socket => {
  socket.on('error', () => {});
  let rest = Buffer.alloc(0);
  socket.on('data', function first(data) {
    rest = Buffer.concat([rest, data]);
    const at = rest.indexOf(10);
    if (at < 0) return;
    socket.off('data', first);
    const request = JSON.parse(rest.subarray(0, at).toString()), after = rest.subarray(at + 1);
    if (request.host) remoteProcess(socket, request); else suiteSocket(socket, request.suite);
    if (after.length) socket.emit('data', request.host ? after : after.toString());
  });
});
function suiteSocket(socket, name) {
  const asks = new Map(), state = states.get(name);
  suiteSockets.add(socket);
  if (state) {
    state.socket = socket;
    // It has asked and has nothing to work with: others have the cores or the memory. Somebody always works, so this ends.
    state.waits = () => { const all = [...asks.values()]; return all.some(ask => ask.state === 'waiting') && !all.some(ask => ask.state === 'running' && ask.cpu); };
  }
  link.lines(socket, message => {
    if ('ask' in message) {
      const { ask: id, after, ...want } = message, ask = budget.ask({ ...want, suite: name, after: asks.get(after) });
      asks.delete(after);
      asks.set(id, ask);
      ask.granted.then(granted => say(socket, { ask: id, granted }));
    } else if ('free' in message) { asks.get(message.free)?.free(); asks.delete(message.free); }
    else if (message.progress && state) { if (message.progress.done !== state.progress?.done) state.again?.(); state.progress = message.progress; }
  });
  // What the suite had is free when it has ended, and one that is being stopped when nothing of it is left.
  socket.on('close', async () => { suiteSockets.delete(socket); await state?.stopping; for (const ask of asks.values()) ask.free(); });
  say(socket, describe({ name: 'local', cores }));
  for (const machine of machines.values()) say(socket, describe(machine));
}
function remoteProcess(socket, request) {
  const machine = machines.get(request.host);
  if (!machine) { socket.destroy(); return; }
  const raw = Boolean(request.command), owner = states.get(request.suite);
  const send = machine.open({ ...request, env: { ...forwarded(request.env), JE_TEST_SUITE: request.suite } }, (type, data) => {
    if (!raw) { if (type === null) socket.destroy(); else if (type === TYPE.exit) { write(socket, type, data); socket.end(); } else write(socket, type, data); return; }
    if (type === TYPE.stdout) socket.write(data);
    else if (type === TYPE.stderr) owner?.append(data);
    else { if (owner?.socket) say(owner.socket, { ended: request.id, lost: type === null, ...(type === null ? {} : JSON.parse(data.toString())) }); socket.end(); }
  });
  if (raw) { socket.on('data', data => send(TYPE.input, data)); socket.on('end', () => send(TYPE.inputEnd)); }
  else frames(socket, (type, data) => send(type, data));
  socket.on('close', () => send(TYPE.kill, Buffer.from('SIGKILL')));
}
/** Settings travel to another machine; what describes this one (PATH, HOME, …) does not. */
function forwarded(env = {}) { return Object.fromEntries(Object.entries(env).filter(([key]) => /^(JE_(?!TEST_(BUDGET|RUN))|NODE_|TZ$|LANG$|LC_|GOGC$|DOTNET_(?!ROOT)|FORCE_COLOR$)/.test(key))); }

// ---------------------------------------------------------------------------------------------------- the suites
const scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts;
const LIMIT = 240;                                                          // seconds for a suite that has no `limit` of its own
const file = (name, kind) => join(logs, `${name.replaceAll(':', '-')}.${kind}`);
const states = new Map(suites.map(suite => [suite.name, { suite, append: data => appendFileSync(file(suite.name, 'log'), data), progress: null, result: null }]));

/** Ends what a suite still has here and on the other machines. One that does not answer is not waited for: what it has ends with the run. */
const stopEverywhere = ({ suite: { name }, append }) => Promise.all([
  stopSuite(run, name, line => append(`  still there: ${line}\n`)),
  ...[...machines].map(([target, machine]) => new Promise(done => {
    setTimeout(done, 10_000);
    machine.open({ stop: name }, (type, data) => { if (type === TYPE.stderr) append(`  still there on ${target.split(':')[0]}: ${data}\n`); else done(); });
  })),
]);

function launch(state, on = 'local') {
  const { suite, append } = state, reports = [], report = kind => { const at = file(suite.name, kind); reports.push(at); return at; };
  const argv = [...(suite.command ?? scripts[suite.name].split(' ')), ...(suite.reports?.(report, name => states.has(name)) ?? [])];
  const extra = { JE_TEST_SUITE: suite.name, ...suite.env, ...suite.environment?.(ports, kind => file(suite.name, kind)) };
  return new Promise(resolve => {
    // A suite that never ends would keep everybody waiting who needs this machine. What counts is not the clock on the wall
    // (clock.cjs): on a busy machine, one that slept or a run that was held for a while, a suite needs longer.
    const limit = suite.limit ?? LIMIT;
    let left = limit;
    state.again = () => { left = limit; };                                   // it gets on, however slowly
    state.look = async passed => {
      if (state.waits?.() || (left -= passed) >= 0) return;
      state.look = null;
      state.hung = `did not end after ${limit} s`;
      append(`\n${state.hung}\n`);
      await (state.stopping = stopEverywhere(state));
      resolve('SIGKILL');
    };
    const done = result => { if (state.hung) return; state.look = null; resolve(result); };   // while it is being stopped, its end is not an answer
    if (on !== 'local') {
      machines.get(on).open({ command: argv, env: extra, reports }, (type, data) => {
        if (type === TYPE.stdout || type === TYPE.stderr) append(data);
        else if (type === null) done(null);                                 // the machine is gone: not a result
        else if (!state.hung) {
          const { code, signal, reports } = JSON.parse(data.toString());
          for (const [at, text] of reports) writeFileSync(at, text);
          done(code ?? signal);
        }
      });
      return;
    }
    // Its output goes to the file and not through a pipe: a build server that it leaves behind would keep a pipe open.
    const log = openSync(file(suite.name, 'log'), 'a');
    const child = spawn(argv[0], argv.slice(1), { cwd: root, env: { ...environment, ...(suite.shares ? { JE_TEST_BUDGET: address } : {}), ...extra }, stdio: ['ignore', log, log], detached: true });
    closeSync(log);
    child.on('error', error => { append(`${error.message}\n`); done(127); });
    child.on('exit', (code, signal) => done(code ?? signal));
  });
}

function finish(state, code) {
  budget.over(state.suite.name);
  const { suite } = state, log = file(suite.name, 'log'), text = existsSync(log) ? readFileSync(log, 'utf8') : '';
  let counts;
  try { counts = suite.counts(text, kind => readFileSync(file(suite.name, kind), 'utf8')); } catch (error) { counts = { problem: `no result could be read (${error.message})` }; }
  if (counts.total === 0) counts.problem = 'it ran no tests';
  try { counts.problem ??= suite.complete?.(root, counts, text); } catch (error) { counts.problem = `its tests could not be checked (${error.message})`; }
  if (state.hung) counts.problem = state.hung;
  if (code !== 0 && !counts.failed) counts.problem ??= 'it ended with an error, and no test failed';
  const passed = code === 0 && !counts.problem && !counts.failed;
  if (counts.lines) writeFileSync(file(suite.name, 'results'), `${counts.lines.join('\n')}\n`);
  state.result = { ...counts, code, passed, seconds: seconds() - state.began };
  if (stopping) return;                                                     // cut off: neither passed nor failed
  note(`${passed ? 'passed' : 'FAILED'} ${suite.name} ${tally(state.result)}${counts.problem ? `: ${counts.problem}` : ''}`);
  if (passed) return;
  const shown = suite.failures?.(text)?.trim() || text.trim();
  console.log(`\n${'-'.repeat(20)} ${suite.name}: exit code ${code}${counts.problem ? `, ${counts.problem}` : ''}\n${shown}\n${'-'.repeat(20)} all of it: ${relative(process.cwd(), log)}\n`);
}
const tally = r => [r.total === undefined ? '' : `${r.total - (r.failed ?? 0) - (r.skipped ?? 0)} passed`, r.failed ? `${r.failed} failed` : '', r.skipped ? `${r.skipped} skipped` : ''].filter(Boolean).join(', ');

// A suite with a runner of its own asks for each piece of its work and runs until all of it is done. The others are one
// piece: the first machine with room for it runs it.
let newMachine = () => {};
const open = suites.filter(suite => !suite.shares).map(suite => states.get(suite.name));
async function runOne(state) {
  const { suite } = state;
  for (;;) {
    const asks = [];
    const where = await new Promise(resolve => {
      const ask = name => {
        const share = budget.ask({ host: name, cpu: suite.cpu, mb: suite.mb, seconds: suite.first ?? suite.cpu, suite: suite.name });
        asks.push(share);
        share.granted.then(granted => { if (granted) resolve({ name, share }); });
      };
      state.offer = ask;
      ask('local');
      for (const name of machines.keys()) ask(name);
    });
    state.offer = null;
    for (const ask of asks) if (ask !== where.share) ask.free();
    state.began = seconds();
    state.on = where.name;
    const code = await launch(state, where.name);
    where.share.free();
    if (code !== null) { finish(state, code); return; }
    state.append(`\n${where.name} went away; again:\n`);
  }
}
newMachine = machine => { for (const state of open) state.offer?.(machine.name); };

// ------------------------------------------------------------------------------------------------- what it prints
const terminal = process.stdout.isTTY;
const clear = () => { if (terminal) process.stdout.write('\r\x1b[K'); };
function note(text) { clear(); console.log(`${seconds().toFixed(1).padStart(6)} s  ${text}`); }
const ticker = terminal && setInterval(() => {
  const going = [...states.values()].filter(state => state.began !== undefined && !state.result);
  const text = going.map(({ suite, progress }) => progress ? `${suite.name} ${progress.done}/${progress.total}${progress.failed ? ` (${progress.failed} failed)` : ''}` : suite.name).join(' · ');
  process.stdout.write(`\r\x1b[K${`${seconds().toFixed(1).padStart(6)} s  ${text}`.slice(0, process.stdout.columns - 1)}`);
}, 250);

// ------------------------------------------------------------------------------------------------- from start to end
let stopping = false, ended = false;
const grown = [];                                                            // processes stopped for their memory: no run passes with one
async function end(code) {
  if (stopping) return;
  stopping = true;
  clearInterval(ticker);
  const late = setTimeout(() => leave(code), 10_000);                       // whatever does not answer: this one ends
  await Promise.all([...machines.values()].map(machine => machine.close()));
  await stopProcesses(run);
  here.close();
  server.close();
  rmSync(scratch, { recursive: true, force: true });
  rmSync(holder, { force: true });
  over();
  clearTimeout(late);
  ended = true;
  await Promise.all([process.stdout, process.stderr].map(stream => new Promise(done => stream.write('', done))));   // `exit` drops what a pipe has not taken yet
  leave(code);
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { if (ended) leave(130); note(`stopping (${signal})`); end(130); });
for (const stream of [process.stdout, process.stderr]) stream.on('error', () => end(130));      // nobody reads it any more
for (const wrong of ['uncaughtException', 'unhandledRejection']) process.on(wrong, error => { console.error(error); if (!stopping) note('STOPPED: an error in the run itself. This run proves nothing.'); end(1); });

watchMemory({ limit: options.memory && memory, say(text) { note(text); grown.push(text); }, stop(reason) { note(`STOPPED: ${reason}. This run proves nothing; run it again when there is more, or with --memory or --only.`); end(1); } });

/** A port nobody listens on, for the browser tests' own server. */
const freePort = () => new Promise((resolve, reject) => { const probe = createServer().on('error', reject).listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
const ports = { browser: await freePort() };
await new Promise((resolve, reject) => server.on('error', reject).listen(address, resolve));
await Promise.all([...suites.filter(suite => suite.shares).map(async suite => {
  const state = states.get(suite.name);
  state.began = seconds();
  finish(state, await launch(state));
}), ...open.map(runOne)]);
// A small run can be over before another machine has answered: what became of it is said all the same.
await Promise.race([Promise.all(joining), new Promise(done => setTimeout(done, 10_000))]);
if (stopping) await new Promise(() => {});                                  // `end` is at it

const failed = suites.filter(suite => !states.get(suite.name).result.passed);
writeFileSync(join(logs, 'summary.json'), JSON.stringify(suites.map(({ name }) => { const { passed, total, failed, skipped, problem } = states.get(name).result; return { name, passed, total, failed, skipped, problem }; }), null, 1));
clear();
const wide = Math.max(...suites.map(suite => suite.name.length));
console.log(`\n${suites.map(({ name }) => { const { result, on } = states.get(name); return `${result.passed ? 'passed' : 'FAILED'}  ${name.padEnd(wide)}  ${result.seconds.toFixed(1).padStart(5)} s  ${tally(result)}${on && on !== 'local' ? `  (on ${on.split(':')[0]})` : ''}`; }).join('\n')}`);
const sum = key => suites.reduce((total, { name }) => total + (states.get(name).result[key] ?? 0), 0);
for (const [host, count] of short) console.log(`\n${count} test processes had to wait for memory${host === 'local' ? '' : ` on ${host.split(':')[0]}`}: ${(budget.hosts.get(host)?.mb / 1000 || 0).toFixed(1)} GB were free for this run.`);
console.log(`\n${failed.length ? `FAILED: ${failed.map(suite => suite.name).join(', ')}` : grown.length ? 'FAILED' : 'Everything passed'}: ${suites.length} suites, ${sum('total')} tests, ${sum('failed')} failed, ${sum('skipped')} skipped, in ${seconds().toFixed(1)} s. Logs: ${relative(process.cwd(), logs)}/`);
for (const text of grown) console.log(text);
await end(failed.length || grown.length ? 1 : 0);
