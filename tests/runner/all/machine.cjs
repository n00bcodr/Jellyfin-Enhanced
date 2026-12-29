// A run's end of the machine's cores, which machine.py shares out among all runs of this user: how, and why, is said there.
//
//   const share = joinMachine({ group, name, most, change });   `change(may)`: how many cores it may use from now on
//   share.say(want, use); share.close();
//
// With `line` ('much' or 'little') it stands in that line first: it starts nothing before `await share.turn`. `mb`: the most
// memory it will take, if it knows. `since`: when it first asked, if not now (seconds). `tell(text)` hears how many runs are before it, again when that changes.
//
// Without the keeper (no Linux, no python3, JE_TEST_MACHINE=off) it may use `most`, as if it were alone.
// The whole run, the frontend and the browser suite load this file before they do anything, so an old Node is named here.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  console.error(`Node 22.12 or newer is needed and this is ${process.versions.node}: get it from https://nodejs.org.`);
  process.exit(1);
}
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

const FIRST = 2;                                                             // cores that a run may use before it has an answer (machine.py)
const word = process.env.JE_TEST_MACHINE || (process.env.JE_TEST_RUN ? 'off' : '');   // what belongs to a full run has its share there
const address = word === 'off' || process.platform !== 'linux' ? null : `\0je-tests-cores-${process.getuid()}${word ? `-${word}` : ''}`;
const PLACE = 'JE_TEST_PLACE', placed = PLACE in process.env;                // a run that was let in started it

const turn = before => `Waits for its turn: ${before === 0 ? 'it is the next one' : before === 1 ? '1 run is before this one' : `${before} runs are before this one`}.`;

function joinMachine({ group, name = '', most, change = () => {}, line, since = Date.now() / 1000, mb, tell = text => console.error(text) }) {
  if (!address) { change(most); return { turn: Promise.resolve(), say() {}, close() {} }; }
  if (placed) line = undefined;
  const { promise, resolve } = Promise.withResolvers(), id = `${line}-${since}-${process.pid}`;
  let socket = null, up = false, over = false, said = line ? [0, 0] : null, told = null, timer = null, tries = 0;
  let inside = !line, before = null, entering = null;
  const place = line ? { line, since, id, most, mb } : {};
  const mark = (kind, done = () => {}) => net.createServer().on('error', done).listen(`${address}/${kind}/${id}`, done).unref();
  const waits = line ? mark('wait') : null;
  const letIn = () => { if (inside) return; inside = true; process.env[PLACE] = '1'; waits.close(); socket.unref(); resolve(); };
  const leave = () => { if (inside) return; entering?.close(); entering = null; };
  if (inside) resolve();
  const send = () => {
    timer = null;
    if (!up || over || (told && Math.abs(told[0] - said[0]) < 0.05 && Math.abs(told[1] - said[1]) < 0.05)) return;
    told = said;
    socket.write(`${JSON.stringify({ group, name, want: said[0], use: said[1], ...place, ...(line && (inside || entering) ? { in: true } : {}) })}\n`);
  };
  function hear(message) {
    if (message.may) { letIn(); change(Math.min(message.may, most)); }
    else if (message.come) {                                                 // a place is kept for it: from now on its mark says that it is taken
      const mine = entering = mark('in', () => { if (entering === mine) { told = null; send(); } });
    } else if (!inside && message.before !== undefined) {
      if (entering) { leave(); told = null; send(); }                        // too late for that place, but awake again: the next one can be its
      if (message.before !== before) tell(turn(before = message.before));
    }
  }
  function join() {
    let rest = '';
    up = false; told = null;
    socket = net.connect(address, () => { up = true; if (said) send(); });
    socket.setEncoding('utf8').on('data', text => {
      const lines = (rest + text).split('\n');
      rest = lines.pop(); tries = 0;
      for (const each of lines) if (!over) hear(JSON.parse(each));
    }).on('error', () => {}).on('close', () => {
      if (over) return;
      leave();
      if (tries++ === 5) { letIn(); change(most); return; }
      // There is no keeper, or it died: this run starts one, for all.
      const keeper = spawn('python3', [path.join(__dirname, 'machine.py'), 'keep'], { cwd: '/', detached: true, stdio: 'ignore',
        env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key === 'PATH' || key === 'JE_TEST_MACHINE')) });
      let ended = false;
      const next = () => { if (!ended && !over) { ended = true; join(); } };
      keeper.on('error', next).on('exit', next);
      if (inside) keeper.unref();
    });
    if (inside) socket.unref();                                              // one that waits stays for its turn
  }
  if (inside) change(Math.min(FIRST, most));
  join();
  return {
    turn: promise,
    /** The first word goes out at once; then what changes within a moment is one word. */
    say(want, use) {
      said = [Math.min(want, most), use];
      if (!told) send(); else timer ??= setTimeout(send, 20).unref();
    },
    close() { over = true; clearTimeout(timer); socket.destroy(); for (const one of [waits, entering]) one?.close(); },
  };
}

module.exports = { joinMachine };
