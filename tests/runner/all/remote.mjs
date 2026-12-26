// A second machine for a full run: `node tests/all.mjs --with <ssh host>[:<folder>]`. It gets the exact content of this
// checkout, uncommitted files included, in a folder of its own, proves that it has it, and then runs what it is sent
// (agent.mjs) over the same ssh connection.
//
// The content travels as a git commit of the whole tree: made with a temporary index, so the caller's index and branches
// stay as they are, and pushed into a repository only these runs use. Before anything runs there, the other machine
// hashes every file it has checked out again, and the tree id it finds must be the one made here. Ignored files are not
// part of the content: dependencies are installed there by `npm ci` whenever package-lock.json changed, and build
// outputs are made there, from the files that were just verified (tests/backend/fast_build.py hashes its inputs itself).
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, readFileSync } from 'node:fs';
import { copyFile, rm } from 'node:fs/promises';
import { hostname, userInfo } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import frame from './frames.cjs';

const { TYPE, frames, write } = frame;
const exec = promisify(execFile);
const quote = text => `'${text.replaceAll("'", `'\\''`)}'`;

/** The tree id of the checkout as it is on disk, and a commit of it on top of HEAD. */
export async function snapshot(root, folder) {
  const index = join(folder, 'index');
  const git = async (...args) => (await exec('git', ['-C', root, ...args], { env: { ...process.env, GIT_INDEX_FILE: index }, maxBuffer: 1 << 26 })).stdout.trim();
  await copyFile(join(await git('rev-parse', '--absolute-git-dir'), 'index'), index);   // its stat data saves reading unchanged files
  await git('add', '-A');
  const tree = await git('write-tree');
  const commit = await git('-c', 'user.name=tests', '-c', 'user.email=tests@localhost', 'commit-tree', tree, '-p', 'HEAD', '-m', 'the content of a test run');
  await rm(index);
  return { tree, commit };
}

// Runs on the other machine, in its folder. fd 9 is the lock of the folder, held as long as the agent lives; nothing it
// starts inherits it. The first line it writes answers whether the folder is free; then the commit is pushed.
const SETUP = `set -e
folder=$1 their_root=$2 run=$3 tree=$4 lock_hash=$5
mkdir -p "$folder"; cd "$folder"
exec 9>>lock
if ! flock -n 9; then
  # Only one run of a checkout goes on at a time, so this is an earlier one whose connection was lost: end it.
  read -r agent < agent && grep -qa runner/all/agent.mjs "/proc/$agent/cmdline" && kill "$agent" || true
  flock -w 10 9 || { echo "busy"; exit 0; }
fi
[ -d tree/.git ] || { git init -q tree; git -C tree config gc.auto 0; }
echo "ready $PWD/tree"
read -r commit
cd tree
git checkout -qf --detach "$commit" 9>&-
git clean -ffdq
# An index without stat data: git has to read every file to know whether it is still the committed one.
found=$(export GIT_INDEX_FILE="$folder/index"; rm -f "$GIT_INDEX_FILE"; git read-tree HEAD; git add -A 9>&-; git write-tree; rm -f "$GIT_INDEX_FILE")
[ "$found" = "$tree" ] || { echo "content $found is not $tree"; exit 0; }
if [ "$(cat node_modules/.je-lock 2>/dev/null)" != "$lock_hash $(node -v)" ]; then
  npm ci --prefer-offline --no-audit --no-fund >&2 9>&-; mkdir -p node_modules; echo "$lock_hash $(node -v)" > node_modules/.je-lock
fi
echo "same $found"
node tests/runner/all/agent.mjs "$their_root" "$run" "$folder/agent" 9>&-`;

/**
 * Connects to `target`, syncs the tree there and starts the agent. Resolves to the host, or rejects with the reason it
 * cannot be used. `onLost(reason)` is called once if the connection ends later.
 */
export async function connectHost(target, { root, run, folder, log, onLost }) {
  const [, host, where] = /^([^:]+)(?::(.+))?$/.exec(target);
  // Each checkout has a folder of its own there, so that runs of two checkouts do not wait for each other.
  const own = `${userInfo().username}@${hostname()}-${createHash('sha256').update(root).digest('hex').slice(0, 12)}`;
  const control = join(folder, `ssh-${createHash('sha256').update(target).digest('hex').slice(0, 8)}`);
  const started = snapshot(root, folder);
  started.catch(() => {});
  const lockHash = createHash('sha256').update(readFileSync(join(root, 'package-lock.json'))).digest('hex').slice(0, 16);
  const { tree, commit } = await started;
  const base = where ?? '.cache/je-tests';
  const script = `f=${quote(`${base}/${own}`)}; mkdir -p "$f"; exec bash -c ${quote(SETUP)} setup "$(cd "$f" && pwd)" ${[root, `${run}-there`, tree, lockHash].map(quote).join(' ')}`;
  const ssh = spawn('ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', '-o', 'ServerAliveInterval=2', '-o', 'ServerAliveCountMax=3',
    '-o', 'ControlMaster=yes', '-o', `ControlPath=${control}`, '-o', 'ControlPersist=no', host, `bash -lc ${quote(script)}`],
    { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, JE_TEST_RUN: run } });
  const notes = createWriteStream(log);
  let last = '', lost = false, hello;
  ssh.stderr.on('data', data => { notes.write(data); last = data.toString().trim().split('\n').at(-1) || last; });
  ssh.stdin.on('error', () => {});
  const ended = new Promise((_, reject) => {
    ssh.on('error', reject);
    ssh.on('close', code => reject(new Error(last || `ssh ended with exit code ${code}`)));
  });
  ended.catch(() => {});

  /** The next line of the setup script; what follows it stays in the stream. */
  const line = () => new Promise(resolve => {
    let text = Buffer.alloc(0);
    const read = () => {
      for (let part; (part = ssh.stdout.read()) !== null;) {
        text = Buffer.concat([text, part]);
        const at = text.indexOf(10);
        if (at < 0) continue;
        ssh.stdout.off('readable', read);
        if (at + 1 < text.length) ssh.stdout.unshift(text.subarray(at + 1));
        resolve(text.subarray(0, at).toString());
        return;
      }
    };
    ssh.stdout.on('readable', read);
    read();
  });
  const expect = async word => {
    const answer = await Promise.race([line(), ended]);
    if (!answer.startsWith(`${word} `)) { ssh.kill(); throw new Error(answer === 'busy' ? 'an earlier run of this checkout still uses its folder there' : answer); }
    return answer.slice(word.length + 1);
  };

  try {
    const theirs = await expect('ready');
    await exec('git', ['-C', root, 'push', '-q', '--no-verify', '-f', `${host}:${theirs}`, `${commit}:refs/je/run`, ...await tags(root)],
      { env: { ...process.env, GIT_SSH_COMMAND: `ssh -o BatchMode=yes -o ControlMaster=no -o ControlPath=${quote(control)}`, GIT_TERMINAL_PROMPT: '0' } });
    ssh.stdin.write(`${commit}\n`);
    await expect('same');
    const streams = new Map();
    const greeted = new Promise(resolve => {
      frames(ssh.stdout, (type, data) => {
        const id = data.readUInt32LE(0), rest = data.subarray(4);
        if (type === TYPE.hello) { hello = JSON.parse(rest.toString()); resolve(); return; }
        const stream = streams.get(id);
        if (type === TYPE.exit) streams.delete(id);
        stream?.(type, rest);
      });
    });
    await Promise.race([greeted, ended]);
    let count = 0;
    const lose = error => {
      if (lost) return;
      lost = true;
      const open = [...streams.values()];
      streams.clear();
      onLost(error.message);
      for (const stream of open) stream(null, null);                        // null: the machine is gone
    };
    ended.catch(lose);
    return {
      name: target, ...hello, tree,
      /** Starts a process there; `each(type, data)` gets its frames, `null` when the machine is lost. Returns what sends to it. */
      open(request, each) {
        const id = count++, number = Buffer.allocUnsafe(4);
        number.writeUInt32LE(id);
        const send = (type, data = Buffer.alloc(0)) => { if (!lost) write(ssh.stdin, type, number, data); };
        if (lost) { queueMicrotask(() => each(null, null)); return send; }
        streams.set(id, each);
        send(TYPE.open, Buffer.from(JSON.stringify(request)));
        return send;
      },
      /** Ends the connection, and with it everything that still runs there. */
      async close() { lost = true; ssh.stdin.end(); await ended.catch(() => {}); notes.end(); },
    };
  } catch (error) {
    ssh.stdin.end(); ssh.kill();
    throw new Error(String(error.stderr || error.message).trim().split('\n').at(-1));
  }
}

/** The tags the checks compare the tree with, when this clone has them. */
async function tags(root) {
  const { stdout } = await exec('git', ['-C', root, 'tag', '-l', 'restructure-base']);
  return stdout.split('\n').filter(Boolean).map(tag => `refs/tags/${tag}:refs/tags/${tag}`);
}
