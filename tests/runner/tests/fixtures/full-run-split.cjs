// A runner that hands out 40 pieces of work, one by one, to a process on this machine and
// four on another one, of which only one at a time has room to work. With JE_FIXTURE_HOSTS=2 this
// machine starts when the other one has done two pieces, and the other one goes on when this one has done its first: both
// have a part, however fast each is. With JE_FIXTURE_CUT, a signal, a process on the other machine sends that to the
// agent at its third piece; that piece and all that are left are then done here, where nothing starts before. A process that is told to end says one more
// thing, as a test whose browser was closed does: nobody may hear it.

if (process.send) {
  let count = 0;
  if (!process.argv.includes('here')) {
    const { canBeStill } = require('../../browser/runner/still.cjs'), hears = () => { try { return Boolean(require('node:os').networkInterfaces()); } catch { return false; /* there is no socket for it */ } };
    console.log(`part of ${process.env.JE_TEST_SUITE}${hears() === canBeStill() ? ' that hears of the network' : ''}`);
  }
  process.on('SIGTERM', () => process.send('broken', () => process.exit(1)));
  process.on('message', piece => {
    if (piece === null) process.exit(0);
    if (++count === 3 && process.env.JE_FIXTURE_CUT_HERE) process.kill(process.ppid, process.env.JE_FIXTURE_CUT_HERE); else process.send(piece);
  });
} else {
  const { fork } = require('node:child_process');
  const link = require('./link.cjs').connect('split'), queue = Array.from({ length: 40 }, (_, i) => i);
  let working = 0, here = null, others = 0, startHere = () => {}, begun;
  const { JE_FIXTURE_HOSTS: hosts, JE_FIXTURE_CUT: cut } = process.env, hereBegan = hosts === '2' && !cut && new Promise(resolve => { begun = resolve; });
  const work = host => {
    working++;
    const child = host.local ? fork(__filename, ['here']) : link.fork(host, __filename, [], { still: true, env: { JE_FIXTURE_CUT_HERE: cut } });
    let piece, share;
    if (!host.local) child.stdout.on('data', text => process.stdout.write(text));
    const next = async () => {
      if (!host.local && others >= 2) await hereBegan;
      share = link.ask({ host, cpu: host.local ? 1 : 1000, seconds: 1 });
      if (!await share.granted) return;
      piece = queue.shift();
      if (piece === undefined) { share.free(); child.send(null); } else child.send(piece);
    };
    child.on('message', done => {
      console.log(`PASS piece ${done}\n${host.local ? 'here' : 'there'} ${done}`);
      piece = undefined; share.free();
      if (host.local) begun?.(); else if (++others === 2 && !cut) startHere();
      next();
    });
    child.on(host.local ? 'exit' : 'close', () => {
      working--; share?.free();
      if (piece !== undefined) { queue.push(piece); console.log(host.local || child.lost ? `lost ${piece}` : `FAIL piece ${piece} died`); }
      if (!working) { if (queue.length) work(here); else link.close(); }
    });
    next();
  };
  link.onHost(host => {
    if (!host.local) for (let i = 0; i < 4; i++) work(host); else { here = host; if (hosts === '2') startHere = () => work(host); else work(host); }
  });
}
