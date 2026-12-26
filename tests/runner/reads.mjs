// Loaded (`--import`) into the test processes that tests/runner/quick.mjs starts: appends to the file JE_READS every path
// under the working directory that the process reads, probes or lists, and every program it starts, each once:
//   r <path>    read, opened, stat'ed or looked for      l <path>    listed      s <command>    started (it may read anything)
// quick.mjs runs a test again when the client build changed something the test had read before. Recording only.
import childProcess from 'node:child_process';
import fs from 'node:fs';
import module from 'node:module';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import workerThreads from 'node:worker_threads';

if (process.env.JE_READS) {
  const root = process.cwd() + sep, skipped = `${root}node_modules${sep}`, seen = new Set();
  const { writeSync } = fs, log = fs.openSync(process.env.JE_READS, 'a');
  const note = (kind, text) => {
    const line = `${kind} ${text}\n`;
    if (!seen.has(line)) { seen.add(line); writeSync(log, line); }
  };
  const path = (kind, value) => {
    try {
      const full = resolve(value instanceof URL ? fileURLToPath(value) : String(value));
      if ((full + sep).startsWith(root) && !full.startsWith(skipped)) note(kind, full.slice(root.length));
    } catch { /* not a path: the call itself reports it */ }
  };
  const wrap = (owner, name, before) => {
    const original = owner[name];
    if (typeof original !== 'function') return;
    const recording = call => function (...args) { before(args); return Reflect.apply(call, this, args); };
    const replacement = owner[name] = recording(original);
    // With all it carries, such as realpathSync.native and what promisify(execFile) calls instead of the function.
    for (const key of Reflect.ownKeys(original)) {
      const property = Object.getOwnPropertyDescriptor(original, key);
      if (!Object.hasOwn(replacement, key)) Object.defineProperty(replacement, key, key === promisify.custom ? { ...property, value: recording(property.value) } : property);
    }
  };
  const LISTS = /^(readdir|opendir|glob)/, READS = /^(open|read|stat|lstat|exists|access|createReadStream|cp|copyFile|openAsBlob)/;
  for (const owner of [fs, fs.promises]) {
    for (const name of Object.keys(owner)) {
      // A pattern can reach anything below the directory it is matched in.
      if (name.startsWith('glob')) wrap(owner, name, () => path('l', '.'));
      else if (LISTS.test(name)) wrap(owner, name, ([value]) => path('l', value));
      else if (READS.test(name)) wrap(owner, name, ([value]) => { if (typeof value !== 'number') path('r', value); });
    }
  }
  for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) wrap(childProcess, name, ([command]) => note('s', String(command).split('\n')[0]));
  workerThreads.Worker = class extends workerThreads.Worker { constructor(file, options) { note('s', 'a worker thread'); super(file, options); } };
  module.syncBuiltinESMExports();
  // Node loads modules without the functions above. (Before Node 22.15 they stay unrecorded, and quick.mjs runs such tests again.)
  module.registerHooks?.({ resolve(specifier, context, next) { const found = next(specifier, context); if (found.url.startsWith('file:')) path('r', new URL(found.url)); return found; } });
}
