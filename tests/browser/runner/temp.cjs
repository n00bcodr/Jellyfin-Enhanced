// The folder for one run's browser profiles and downloads. In memory when there is room: Firefox forces some forty files
// a test to disk, and on a busy disk it then stands still for seconds. It is gone when the run is, however that ends:
// the run removes it when it exits, a watcher when the run was killed, the next run when the watcher was killed too.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOM = 2 ** 31;
const PREFIX = 'je-browser-';
// Waits for the run's end (its side of the pipe closes), then removes the folder while the browsers are still leaving.
const WATCH = 'cat > /dev/null; for i in 1 2 3 4 5 6 7 8 9 10; do rm -rf -- "$0" 2> /dev/null; sleep 0.3; [ -e "$0" ] || exit; done';

const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const room = dir => { try { fs.accessSync(dir, fs.constants.W_OK); const { bavail, bsize } = fs.statfsSync(dir); return bavail * bsize; } catch { return 0; } };

/** Makes the folder, below `disk` when memory is short, and makes it this process's and its children's TMPDIR. */
function ownTemp(disk) {
  const base = room('/dev/shm') > ROOM && process.availableMemory() > 2 * ROOM ? '/dev/shm' : disk;    // /dev/shm counts what it may hold, not what is free
  fs.mkdirSync(base, { recursive: true });
  for (const name of fs.readdirSync(base)) if (name.startsWith(PREFIX) && !alive(parseInt(name.slice(PREFIX.length), 10))) fs.rmSync(path.join(base, name), { recursive: true, force: true });
  const dir = fs.mkdtempSync(path.join(base, `${PREFIX}${process.pid}-`));
  const watcher = spawn('/bin/sh', ['-c', WATCH, dir], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
  watcher.on('error', () => {}); watcher.stdin.on('error', () => {});
  watcher.unref(); watcher.stdin.unref();
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* the watcher tries again */ } });
  process.env.TMPDIR = dir;
}

module.exports = { ownTemp };
