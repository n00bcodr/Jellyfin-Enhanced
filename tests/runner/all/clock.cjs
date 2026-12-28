// Time for limits that only a hang may reach. A second counts in full on a machine that is not busy, and less where threads
// stand in line for a processor: a tenth when they waited nine tenths of the time in which they could have run. While a
// process was stopped, or the machine slept, no time passed. The same in Python: machine.py, `Clock`.
//
//   const seconds = clock();          seconds() → how much time has passed since then; to be asked every second or so
//   const stop = after(60, action);   calls it when so much time has passed
const { readFileSync } = require('node:fs');

/** How long threads ran, and how long they waited for a processor, on the whole machine so far. */
function processors() {
  let ran = 0, waited = 0;
  try {
    for (const line of readFileSync('/proc/schedstat', 'latin1').split('\n')) if (line.startsWith('cpu')) { const its = line.split(' '); ran += Number(its[7]); waited += Number(its[8]); }
  } catch { /* this system does not count it: seconds are seconds */ }
  return { ran, waited };
}

const LONGEST = 3;                                                           // seconds between two looks; more passed only for others
function clock() {
  let passed = 0, last = performance.now(), then = processors();
  return () => {
    const now = performance.now(), { ran, waited } = processors(), running = ran - then.ran, waiting = waited - then.waited;
    passed += Math.min((now - last) / 1000, LONGEST) * (running > 0 && waiting > 0 ? running / (running + waiting) : 1);
    last = now; then = { ran, waited };
    return passed;
  };
}

const waiting = new Set();
let seconds = null, timer = null;
function look() {
  const now = seconds();
  for (const each of [...waiting]) if (now >= each.at) { waiting.delete(each); each.action(); }
  if (!waiting.size) { clearInterval(timer); timer = null; }
}
/** All limits of a process look at one clock, once a second as long as there are any. The returned function takes the limit back. */
function after(limit, action) {
  if (!timer) { seconds = clock(); timer = setInterval(look, 1000); timer.unref(); }
  const each = { at: seconds() + limit, action };
  waiting.add(each);
  return () => { waiting.delete(each); };
}

module.exports = { clock, after };
