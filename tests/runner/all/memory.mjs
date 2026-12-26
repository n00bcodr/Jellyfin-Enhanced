// The memory of a full run (tests/all.mjs) on one machine. Other programs run beside it, so it leaves LEFT free when it
// decides how much it may use (budget.mjs), and `watchMemory` looks at what really happens: one process that grows without
// end is stopped, so that its test fails, and the whole run stops before the machine is short of memory.
import { mkdirSync, readFileSync, readdirSync, statSync, statfsSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';

const setting = (name, otherwise) => Number(process.env[name] ?? otherwise);
export const LEFT = 4000;                                                   // MB for everything else on the machine
const FLOOR = setting('JE_TEST_MEMORY_FLOOR', 2000);                         // MB; the run stops when less is free
const LARGEST = setting('JE_TEST_MEMORY_LARGEST', 3000);                     // MB; no process of the tests needs half of it
const LOOK = setting('JE_TEST_MEMORY_LOOK', 1000);                           // ms between two looks
export const available = () => process.availableMemory() / 1e6;

/** What the processes started below `root` use for themselves, in MB. `known` keeps those whose parent has ended. */
function measure(known, root = process.pid) {
  const all = new Map();
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const stat = readFileSync(`/proc/${entry}/stat`, 'latin1'), fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      all.set(Number(entry), { parent: Number(fields[1]), born: fields[19] });
    } catch { /* it ended */ }
  }
  for (const [pid, born] of known) if (all.get(pid)?.born !== born) known.delete(pid);
  const ours = pid => { for (let at = pid; at > 1; at = all.get(at)?.parent ?? 0) if (at === root || known.has(at)) return true; return false; };
  let used = 0, largest = { mb: 0 };
  for (const [pid, { born }] of all) {
    if (pid === root || !ours(pid)) continue;
    known.set(pid, born);
    try {
      const [, resident, shared] = readFileSync(`/proc/${pid}/statm`, 'latin1').split(' ').map(Number), mb = (resident - shared) * 4096 / 1e6;
      used += mb;
      if (mb > largest.mb) largest = { mb, pid };
    } catch { /* it ended */ }
  }
  return { used, largest };
}
const gb = mb => `${(mb / 1000).toFixed(1)} GB`;

/** `say(text)` hears of a process that was stopped; `stop(reason)` is called once, when the run has to end. */
export function watchMemory({ limit = Infinity, say, stop }) {
  const known = new Map();
  let short = 0;
  const timer = setInterval(() => {
    const { used, largest } = measure(known), free = available();
    if (largest.mb > LARGEST) {
      let command = '';
      try { command = readFileSync(`/proc/${largest.pid}/cmdline`, 'latin1').replaceAll('\0', ' ').trim().slice(0, 200); process.kill(largest.pid, 'SIGKILL'); } catch { /* it ended */ }
      say(`stopped a process that had grown to ${gb(largest.mb)}: ${command}`);
      return;
    }
    short = free < FLOOR || used > limit * 1.25 ? short + 1 : 0;              // twice in a row: not for a moment only
    if (short < 2) return;
    clearInterval(timer);
    stop(`${free < FLOOR ? `only ${gb(free)} of memory is free` : `it uses more than the ${gb(limit)} it was given`} (this run: ${gb(used)})`);
  }, LOOK);
  timer.unref();
}

/** Where temporary files go: a folder on a disk, because a /tmp that lives in memory takes it from the tests. */
export function temporaryFolder() {
  const inMemory = folder => statfsSync(folder).type === 0x01021994;          // tmpfs
  const usual = tmpdir(), user = userInfo().uid, folder = `/var/tmp/je-tests-${user}`;
  try {
    if (!inMemory(usual)) return usual;
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    return statSync(folder).uid === user && !inMemory(folder) ? folder : usual;
  } catch { return usual; }
}
