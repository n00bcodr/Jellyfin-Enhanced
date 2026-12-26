// The suites of the checkout that test_full_run.py makes: small programs, and one runner that shares its work.
import { sameTests } from './complete.mjs';

const linesOf = text => { const lines = text.split('\n').filter(line => /^(PASS|FAIL) /.test(line)); return { total: lines.length, failed: lines.filter(line => line.startsWith('FAIL')).length, lines }; };
const program = (name, script, more = {}) => ({
  name, about: name, cpu: 1, command: ['bash', '-c', script],
  counts: linesOf,
  complete: (_, { lines }) => sameTests(['a', 'b'], lines), ...more,
});
const both = 'echo PASS a; echo PASS b';

export const SUITES = [
  program('good', both),
  program('bad', 'echo PASS a; echo FAIL b; echo the reason; exit 1'),
  program('crash', `${both}; exit 3`),
  program('incomplete', 'echo PASS a'),
  program('twice', `${both}; echo PASS b`),
  program('empty', 'true', { complete: () => undefined }),
  program('loud', 'head -c 3000000 /dev/zero | tr "\\0" x; echo; echo PASS a; echo FAIL b; exit 1'),
  program('leaves-server', `sleep 1000 & ${both}`),
  // A process in a session of its own, as browsers are, and one that does not want to end.
  program('waits', 'setsid sleep 1000 & echo $! > pids; (trap "" TERM; echo $BASHPID >> pids; : > waiting; while :; do sleep 1000; done)'),
  // One that takes more and more memory, and two that need more than there is.
  program('grows', `exec node -e 'const all = []; setInterval(() => all.push(Buffer.alloc(5e7, 1)), 1)'`),
  ...['large', 'larger'].map(name => program(name, `mkdir alone || exit 1; ${both}; rmdir alone`, { mb: 5000 })),
  // One that keeps this machine busy until the next one is done, which therefore runs on the other machine and writes a report.
  program('holds', `until [ -e "$JE_FIXTURE_DONE" ]; do sleep 0.01; done; ${both}`, { mb: 5000, first: 9 }),
  program('reports', '', { mb: 5000, command: ['bash', '-c', `(${both}) > "$0"; : > "$JE_FIXTURE_DONE"`], reports: file => [file('results')], counts: (_, report) => linesOf(report('results')) }),
  // One whose tests have all passed and that then never ends. It does when it is told to, but not a process in a session of its own.
  program('hangs', `(trap "" TERM; exec setsid sleep 1000) & echo $! > hung; ${both}; sleep 1000`, { limit: 1, mb: 5000 }),
  // One that shares its work and takes longer than its limit, but says all the time that it gets on.
  program('slow', '', { shares: 1, limit: 2, command: ['node', '-e', `const link = require('./tests/runner/all/link.cjs').connect('slow'); let done = 0;
    const next = setInterval(() => { link.progress({ done: ++done, total: 12 }); if (done === 12) { clearInterval(next); console.log('PASS a\\nPASS b'); link.close(); } }, 300);`] }),
  // One that shares its work and gets its place only when `holds` is done, long after its limit.
  program('late', '', { shares: 1, limit: 2, command: ['node', '-e', `const link = require('./tests/runner/all/link.cjs').connect('late'), share = link.ask({ cpu: 1, mb: 5000, seconds: 1 });
    share.granted.then(() => { console.log('PASS a\\nPASS b'); share.free(); link.close(); });`] }),
  // One that takes its machine down with it when that is another one, and passes on this one.
  program('moves', `[ "\${PWD##*/}" != tree ] || kill -9 $PPID; ${both}`, { limit: 2, mb: 5000 }),
  program('split', '', { shares: 1, command: ['node', 'tests/runner/all/split.cjs'], complete: (_, { lines }) => sameTests(Array.from({ length: 40 }, (_, i) => `piece ${i}`), lines) }),
];
