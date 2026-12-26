// How a suite's runner takes part in a full run (tests/all.mjs): it asks the shared budget before it starts work and may
// start its test processes on the other machines of the run. Alone (`npm run test:frontend` …), without JE_TEST_BUDGET,
// `connect` returns a stand-in that grants everything at once and knows this machine only.
//
//   const link = connect('frontend');
//   link.onHost(host => …)                      each machine, this one ({ name, cores, local: true }) first; others may follow
//   const share = link.ask({ host, cpu, seconds }); await share.granted; … share.free();        see budget.mjs
//   link.fork(host, module, args, options)      child_process.fork there: send, kill, 'message', 'close', stdout, stderr
//
// A process on another machine ends with `lost` set when that machine went away: its unfinished work is to be done again.
// tests/backend/fast.py speaks the same protocol (its class Link): JSON lines on the suite's socket, and one socket more for
// each process elsewhere, with the frames of frames.cjs or, for a `command`, the program's plain stdin and stdout.
const { EventEmitter } = require('node:events');
const net = require('node:net');
const os = require('node:os');
const { StringDecoder } = require('node:string_decoder');
const v8 = require('node:v8');
const { TYPE, frames, write } = require('./frames.cjs');

// Taken out of the environment: a runner that a test starts is not a suite of the full run.
const path = process.env.JE_TEST_BUDGET;
delete process.env.JE_TEST_BUDGET;

const local = { name: 'local', cores: os.availableParallelism(), local: true };
const alone = { shared: false, onHost(add) { add(local); }, ask: () => ({ granted: Promise.resolve(true), free() {} }), progress() {}, close() {} };

/** JSON lines from a socket. */
function lines(socket, each) {
  let rest = '';
  socket.setEncoding('utf8').on('data', text => { const all = (rest + text).split('\n'); rest = all.pop(); for (const line of all) each(JSON.parse(line)); });
}

function connect(suite) {
  if (!path) return alone;
  const socket = net.connect(path);
  const asks = new Map(), hosts = [], listeners = [];
  let count = 0;
  const say = message => { if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`); };
  say({ suite });
  lines(socket, message => {
    if (message.host) { hosts.push(message.host); for (const add of listeners) add(message.host); }
    else { const answer = asks.get(message.ask); asks.delete(message.ask); answer(message.granted); }
  });
  // The full run is over (stopped, or it died): so is this suite.
  let closing = false;
  socket.on('error', () => {}).on('close', () => { if (!closing) process.exit(1); });

  const open = request => { const stream = net.connect(path); stream.write(`${JSON.stringify(request)}\n`); return stream; };
  return {
    shared: true,
    onHost(add) { listeners.push(add); for (const host of hosts) add(host); },
    ask({ host = local, ...want }) {
      const id = count++, granted = new Promise(resolve => asks.set(id, resolve));
      say({ ask: id, host: host.name, ...want });
      return { granted, free() { say({ free: id }); } };
    },
    progress(state) { say({ progress: state }); },
    close() { closing = true; socket.end(); },
    fork(host, module, args = [], { execArgv = [], env = {} } = {}) {
      const child = new EventEmitter(), stream = open({ fork: module, args, execArgv, env, host: host.name, suite });
      const output = () => Object.assign(new EventEmitter(), { text: new StringDecoder(), setEncoding() { return this; } });
      Object.assign(child, {
        lost: false, stdout: output(), stderr: output(),
        send(message) { if (!stream.destroyed) write(stream, TYPE.message, v8.serialize(message)); },
        kill(signal = 'SIGTERM') { if (!stream.destroyed) write(stream, TYPE.kill, Buffer.from(signal)); },
      });
      let ended = null;
      frames(stream, (type, data) => {
        if (type === TYPE.message) child.emit('message', v8.deserialize(data));
        else if (type === TYPE.stdout) child.stdout.emit('data', child.stdout.text.write(data));
        else if (type === TYPE.stderr) child.stderr.emit('data', child.stderr.text.write(data));
        else if (type === TYPE.exit) ended = JSON.parse(data.toString());
      });
      stream.on('error', () => {}).on('close', () => { child.lost = !ended; child.emit('close', ended?.code ?? null, ended?.signal ?? (ended ? null : 'connection lost')); });
      return child;
    },
  };
}

module.exports = { connect, lines };
