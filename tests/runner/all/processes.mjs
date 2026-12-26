// Stopping what a run started, and nothing else. Every process of a run inherits JE_TEST_RUN=<its id>, and browsers and
// others that move to a process group of their own keep it, so the run's processes can be told from everybody else's; in
// the same way JE_TEST_SUITE=<name> tells those of one suite.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Build servers serve every later build of this user on purpose (fast_build.py's compiler server, MSBuild's nodes). */
const SERVERS = /VBCSCompiler|\/nodemode:|MSBuild\.dll.*nodeReuse/i;

/** The processes of run `id`, or of one `suite` of it, this one excepted. */
export function processesOf(id, suite) {
  const marks = [`JE_TEST_RUN=${id}\0`, ...(suite ? [`JE_TEST_SUITE=${suite}\0`] : [])], found = [];
  for (const pid of readdirSync('/proc')) {
    if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
    try {
      const its = readFileSync(`/proc/${pid}/environ`, 'latin1');
      if (marks.every(mark => its.includes(mark)) && !SERVERS.test(readFileSync(`/proc/${pid}/cmdline`, 'latin1'))) found.push(Number(pid));
    } catch { /* somebody else's, or gone */ }
  }
  return found;
}

/** Asks the processes of the run, or of one suite, to end, and ends those that have not after `grace` milliseconds. Resolves to how many there were. */
export async function stopProcesses(id, suite, grace = Number(process.env.JE_TEST_GRACE ?? 3000)) {
  const signal = (pids, name) => { for (const pid of pids) try { process.kill(pid, name); } catch { /* gone */ } };
  let left = processesOf(id, suite);
  const count = left.length;
  signal(left, 'SIGTERM');
  for (const end = Date.now() + grace; left.length && Date.now() < end; left = processesOf(id, suite)) await new Promise(next => setTimeout(next, 50));
  // A process may start another while it is being stopped.
  for (let i = 0; left.length && i < 20; i++, left = processesOf(id, suite)) { signal(left, 'SIGKILL'); await new Promise(next => setTimeout(next, 20)); }
  return count;
}

/** Stops one suite of the run. `say` gets a line about each of its processes first: somebody has to find out why they did not end. */
export async function stopSuite(id, suite, say) {
  for (const pid of processesOf(id, suite)) try { say(`${pid} ${readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim().slice(0, 300)}`); } catch { /* gone */ }
  await stopProcesses(id, suite);
}

/**
 * Stops the run's processes and removes its temporary `folder` when this process is gone without having done it, however it
 * ended: a shell waits for the end of a pipe that only this process has open. The returned function lets it go.
 */
export function guard(id, folder) {
  const shell = spawn('sh', ['-c', 'read -r over || { "$0" "$1" "$2"; rm -rf "$3"; }', process.execPath, fileURLToPath(import.meta.url), id, folder], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
  shell.on('error', () => {});
  shell.stdin.on('error', () => {});
  shell.unref();
  return () => { shell.stdin.write('over\n'); };
}

/**
 * Ends this process with `code`, without `process.exit`: that first waits for V8's own threads, and once they and it waited
 * for each other for good (Node 26). Whoever becomes another program loses its threads without being asked. Its output is
 * made blocking again, as Node does when it exits: a pipe is the same one for the next program of a script.
 */
export function leave(code) {
  for (const stream of [process.stdout, process.stderr]) stream._handle?.setBlocking?.(true);
  if (process.execve && existsSync('/bin/sh')) process.execve('/bin/sh', ['sh', '-c', `exit ${code}`], {});
  process.exit(code);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await stopProcesses(process.argv[2]);
