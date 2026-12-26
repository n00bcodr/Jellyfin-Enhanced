// The thread of watchdog.cjs, which says what it looks for.
const { writeSync } = require('node:fs');
const { workerData: { shared, parent, stuckAfter, maxMemory } } = require('node:worker_threads');

const EVERY = Math.min(250, stuckAfter * 250), state = new Int32Array(shared, 0, 2);
const cpu = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1e6; };
let seen = 0, since = 0, last = 0, idle = 0;

function stop(reason) {
  const name = Buffer.from(shared, 8, state[1]).toString();
  writeSync(2, `\nje-test: ${reason}${name && ` (last test started: ${name})`}; the process was stopped\n`);
  process.kill(process.pid, 'SIGKILL');
}

setInterval(() => {
  if (process.ppid !== parent) process.kill(process.pid, 'SIGKILL');
  if (process.memoryUsage.rss() > maxMemory) stop(`more than ${maxMemory / 1e6} MB of memory`);
  const now = Atomics.load(state, 0);
  const used = cpu(), worked = used - last > EVERY / 10_000;   // a tenth of the turn: a process that waits uses less, a loop that has to share the machine more
  last = used;
  if (now !== seen || now === 0) { seen = now; since = used; idle = 0; return; }
  if (used - since > stuckAfter) stop(`no test started or ended in ${stuckAfter} s of CPU time`);
  idle = worked ? 0 : idle + 1;
  if (idle * EVERY > stuckAfter * 2500) stop(`no test started or ended in ${stuckAfter * 2.5} s, and it did nothing`);
}, EVERY);
