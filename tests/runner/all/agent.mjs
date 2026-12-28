// The other machine's end of a full run: `node agent.mjs <the caller's repository root> <run id> <file for its process
// id>`, started over ssh by
// remote.mjs in its own copy of the tree. It starts what the caller asks for and passes on input, output and messages,
// as frames with a stream number (frames.cjs). When the connection ends, everything it started ends too.
import { fork, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import v8 from 'node:v8';
import stillness from '../../browser/runner/still.cjs';
import frame from './frames.cjs';
import { available, temporaryFolder, watchMemory } from './memory.mjs';
import { leave, stopProcesses, stopSuite } from './processes.mjs';

const { TYPE, frames, write } = frame;
const root = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, ''), [theirRoot, run, mine] = process.argv.slice(2);
writeFileSync(mine, `${process.pid}\n`);
Object.assign(process.env, { JE_TEST_RUN: run, TMPDIR: temporaryFolder() });

/** Paths of one checkout as paths of the other, in everything a message holds. */
function moved(value, from, to) {
  if (typeof value === 'string') return value.includes(from) ? value.replaceAll(from, to) : value;
  if (Array.isArray(value)) return value.map(item => moved(item, from, to));
  if (value && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, moved(item, from, to)]));
  return value;
}
const here = value => moved(value, theirRoot, root), there = value => moved(value, root, theirRoot);

const children = new Map();
const number = id => { const bytes = Buffer.allocUnsafe(4); bytes.writeUInt32LE(id); return bytes; };
let stopping = false;
// Once it stops, nothing more: what its processes still say comes from being stopped, and the caller does their work again.
const send = (type, id, data) => { if (!stopping) write(process.stdout, type, number(id), data); };

/**
 * `reports` are files that the program writes besides its output; what is in them goes back with its exit code. `stop` starts
 * nothing: it is a suite whose processes here have to end.
 */
function open(id, { fork: module, command, args = [], execArgv = [], env = {}, still = false, reports = [], stop: suite }) {
  if (suite) { stopSuite(run, suite, line => send(TYPE.stderr, id, Buffer.from(line))).then(() => send(TYPE.exit, id, Buffer.from('{}'))); return; }
  for (const file of reports.map(here)) { mkdirSync(dirname(file), { recursive: true }); rmSync(file, { force: true }); }
  const options = { cwd: root, env: { ...process.env, ...here(env) } };
  const through = still ? stillness.still() : {};
  const child = module
    ? fork(here(module), here(args), { ...options, ...through, execArgv: [...(through.execArgv ?? []), ...here(execArgv)], serialization: 'advanced', stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
    : spawn(here(command)[0], here(command).slice(1), { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
  children.set(id, child);
  child.on('error', error => { if (!child.pid) { send(TYPE.stderr, id, Buffer.from(`${error.message}\n`)); ended(127, null); } });
  child.stdin?.on('error', () => {});
  child.stdout.on('data', data => send(TYPE.stdout, id, data));
  child.stderr.on('data', data => send(TYPE.stderr, id, data));
  if (module) child.on('message', message => send(TYPE.message, id, v8.serialize(there(message))));
  const ended = (code, signal) => { if (children.delete(id)) send(TYPE.exit, id, Buffer.from(JSON.stringify({ code, signal, reports: reports.filter(file => existsSync(here(file))).map(file => [file, readFileSync(here(file), 'utf8')]) }))); };
  // Not 'close': a build server that the program leaves behind can hold its output open. What the program wrote itself is
  // there to be read when it exits, so the end of it is a turn of the event loop that brings nothing.
  child.on('exit', (code, signal) => {
    let reading = true;
    const more = () => { reading = true; };
    for (const stream of [child.stdout, child.stderr]) stream.on('data', more);
    child.on('message', more);
    let quiet = 0;
    (function turn() { quiet = reading ? 0 : quiet + 1; reading = false; if (quiet < 3) setImmediate(turn); else { for (const stream of [child.stdout, child.stderr]) stream.destroy(); ended(code, signal); } })();
  });
}

frames(process.stdin, (type, data) => {
  const id = data.readUInt32LE(0), rest = data.subarray(4), child = children.get(id);
  if (type === TYPE.open) open(id, JSON.parse(rest.toString()));
  else if (!child) return;                                                  // it ended meanwhile
  else if (type === TYPE.message) { if (child.connected) child.send(here(v8.deserialize(rest)), () => {}); }
  else if (type === TYPE.input) child.stdin.write(rest);
  else if (type === TYPE.inputEnd) child.stdin.end();
  else if (type === TYPE.kill) child.kill(rest.toString());
});
const stop = async () => { if (stopping) return; stopping = true; await stopProcesses(run); leave(0); };
process.stdin.on('end', stop).on('close', stop).on('error', stop);
process.stdout.on('error', stop);
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, stop);
// Its standard error is the caller's log of this machine. A process that grew too large has failed; when this machine is
// short of memory it goes away.
watchMemory({ say: text => console.error(text), stop: reason => { console.error(`stopped: ${reason}`); stop(); } });

send(TYPE.hello, 0, Buffer.from(JSON.stringify({ root, cores: availableParallelism(), mb: Math.floor(available()), node: process.versions.node })));
