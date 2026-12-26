// The bug-class guards: name (test file and `<name>-baseline.json`), rules, and scanner. `project` when it reads something
// else than client/src, `instead`: what to do, said when it fails.
import { scanAddresses } from './addresses.mjs';
import { scanConfigControls } from './config-control.mjs';
import { scanCss } from './css.mjs';
import { scanErrorEmpty } from './error-empty.mjs';
import { scanEscape } from './escape.mjs';
import { scanLeaks } from './leaks.mjs';
import { scanPerformance } from './perf.mjs';
import { scanWaits, testSources } from './waits.mjs';

export const GUARDS = [
  { name: 'escape-guard', rules: ['X1'], scan: scanEscape },
  { name: 'css-injection-guard', rules: ['X2'], scan: scanCss },
  { name: 'error-as-empty-guard', rules: ['R9-fail-empty', 'R9-fail-cached', 'R9-fail-renders-empty'], scan: scanErrorEmpty },
  { name: 'leak-guard', rules: ['L1-unbounded-cache', 'L2-global-listener', 'L3-observer', 'L4-interval', 'L5-retry-uncapped', 'L6-object-url'], scan: scanLeaks },
  { name: 'performance-rules-guard', rules: ['R3-body-observer', 'R5-interval-dom', 'R6-remote-asset'], scan: scanPerformance },
  { name: 'config-control-guard', rules: ['C1-no-control'], scan: scanConfigControls },
  { name: 'obsolete-address-guard', rules: ['O1-obsolete-address'], scan: scanAddresses },
  { name: 'waits-guard', rules: ['W1-sleep', 'W2-measure', 'W3-limit', 'W4-skip'], scan: scanWaits, project: testSources,
    instead: 'Wait for what the test is about: node: until()/advance() (tests/frontend/README.md "Time"); browser: expect(locator), expect.poll, page.clock, '
      + 'or jeTest.rest()/advance() on tag pages; C#: a TaskCompletionSource, Until.True, a VirtualClock, and Until.Hang as the only limit. A skipped test says why.' },
];

export const guard = name => {
  const found = GUARDS.find(g => g.name === name);
  if (!found) throw new Error(`unknown guard ${name}`);
  return found;
};
