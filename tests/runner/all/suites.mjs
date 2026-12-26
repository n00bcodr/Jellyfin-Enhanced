import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { everyFile, filesBelow, sameTests } from './complete.mjs';

// What a full run (tests/all.mjs) consists of. `name` is the npm script it runs, unless `command` says otherwise.
//   shares    its runner takes part in the budget (link.cjs) and starts right away; the number is the part of the memory
//             that is kept for it. The others are one piece of work of about `cpu` cores and `mb` MB, the highest `first` first
//   limit     after so many seconds it counts as hung and is stopped: about four times what it takes, and never less than
//             the 240 that a suite without one has
//   counts    (log, report) => { total, failed, skipped, lines? }: what it says about itself; `report(kind)` reads a file
//             that `reports` made it write (its arguments: a file by kind, whether a suite is in this run). A suite that does not say how many tests ran, or says none, has failed.
//   complete  (root, { lines, total }, log) => what is wrong when these are not all the tests in the sources (complete.mjs)
//   failures  (log) => the part of the log to show when it failed (default: all of it)
const total = (log, pattern, what) => { const found = pattern.exec(log); if (!found) throw new Error(`no ${what} in its log`); return Number(found[1]); };
const results = text => { const lines = text.split('\n').filter(line => /^(PASS|FAIL|SKIP) /.test(line)); const count = word => lines.filter(line => line.startsWith(word)).length; return { total: lines.length, failed: count('FAIL '), skipped: count('SKIP '), lines }; };
const failingTests = log => { const at = log.indexOf('✖ failing tests:'); return at < 0 ? null : log.slice(at); };
/** Playwright's JSON report as one line per test, named as its list reporter does. */
const browserResults = report => report.suites.flatMap(function walk(suite) {
  const titles = this?.titles ?? [];
  return [...(suite.specs ?? []).flatMap(spec => spec.tests.map(test => `${{ expected: 'PASS', skipped: 'SKIP' }[test.status] ?? 'FAIL'} [${test.projectName}] › tests/browser/${spec.file}:${spec.line}:${spec.column} › ${[...titles, spec.title].join(' › ')}`)),
    ...(suite.suites ?? []).flatMap(inner => walk.call({ titles: [...titles, inner.title] }, inner))];
});
/** A check without tests: `says` must be in its log, so that one that did nothing does not pass. */
const oneCheck = says => ({ counts: log => (says.test(log) ? {} : { problem: `its log does not say ${says}` }) });
const reporter = file => ['--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=./scripts/restructure-gates-reporter.mjs', `--test-reporter-destination=${file('results')}`];
const lines = (_, report) => results(report('results'));
const testFiles = (folder, ending = '.test.mjs') => (root, { lines }) => everyFile(filesBelow(root, folder, ending), lines);
/** As the backend's runner writes a test's name (`trx_text` in tests/backend/fast.py). */
const written = name => name.replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD]/g, unit => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`);

// Processes that live for a second or two: optimizing, collecting and spinning never pay off there.
const DOTNET = { DOTNET_TieredPGO: '0', DOTNET_TC_CallCountThreshold: '2000', DOTNET_gcConcurrent: '0', DOTNET_ThreadPool_UnfairSemaphoreSpinLimit: '0',
  DOTNET_EnableWriteXorExecute: '0', DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1', DOTNET_PROCESSOR_COUNT: '2', GOGC: 'off' };

export const SUITES = [
  { name: 'client:check', about: 'the committed client outputs are current; includes the type check (client:typecheck)', cpu: 3, mb: 1300, first: 100, env: { GOGC: 'off' }, ...oneCheck(/^Client: [1-9]\d* TypeScript sources checked; [1-9]\d* mapped/m) },
  { name: 'test:contract-boundary', about: 'contract generation and the plugin build guards', limit: 400, cpu: 2, mb: 400, first: 90, env: DOTNET, command: ['node', '--test'],
    // contracts:check is this one of its tests; without that suite in the run, the test stays.
    reports: (file, runs) => [...reporter(file), ...(runs('contracts:check') ? ['--test-skip-pattern=/^the committed contracts are current/'] : []), 'tools/ClientContracts/boundary.test.mjs'],
    counts: lines, complete: testFiles('tools/ClientContracts'), failures: failingTests },
  { name: 'test:client-build', about: 'the client builder', cpu: 1.5, mb: 650, first: 80, env: { GOGC: 'off' }, reports: file => ['--results', file('results')],
    counts: lines, complete: testFiles('tests/client-build'), failures: failingTests },
  { name: 'typecheck-selftest', about: 'the type checker catches every planted error', cpu: 3, mb: 600, first: 10, command: ['node', 'scripts/typecheck-selftest.mjs'],
    counts: log => ({ total: total(log, /(\d+) of \d+ planted cases/, 'count'), failed: total(log, /(\d+) failure\(s\)/, 'count') && 1 }) },   // it checks itself how many cases it must have
  { name: 'tooling', about: 'the runners themselves', limit: 360, cpu: 1.3, mb: 200, first: 9, command: ['python3', '-m', 'unittest', 'discover', '-s', 'tests/runner/tests', '-v'],
    counts(log) {
      const end = log.slice(log.lastIndexOf('\nRan ')), number = word => Number(new RegExp(`${word}=(\\d+)`).exec(end)?.[1] ?? 0);
      return { total: total(end, /^Ran (\d+) tests? in/m, 'count'), failed: number('failures') + number('errors'), skipped: number('skipped') };
    },
    complete(root, { total }) {
      const written = filesBelow(root, 'tests/runner/tests', '.py').reduce((sum, file) => sum + (readFileSync(join(root, file), 'utf8').match(/^ {4}def test_/gm)?.length ?? 0), 0);
      return total === written ? undefined : `${total} tests ran, and ${written} are in the sources`;
    },
    failures: log => { const at = log.indexOf(`${'='.repeat(70)}\n`); return at < 0 ? null : log.slice(at); } },
  { name: 'contracts:check', about: 'the committed contracts are what the server\'s types give', cpu: 1, mb: 150, first: 8, env: DOTNET, ...oneCheck(/^/) },
  { name: 'inventory:rewrite:check', about: 'the migration inventory is current', cpu: 1, mb: 260, first: 7, ...oneCheck(/"typedOutputs":[1-9]/) },
  { name: 'inventory', about: 'the production inventory is current', cpu: 1, mb: 20, first: 6, command: ['python3', 'tests/inventory/generate.py', '--check'], ...oneCheck(/inventory is current/) },
  { name: 'test:backend', about: 'the backend tests', limit: 540, shares: 0.22, reports: file => ['--results', file('results')], counts: lines,
    complete: (root, { lines }) => sameTests(JSON.parse(readFileSync(join(root, 'artifacts/backend-fast/state.json'), 'utf8')).tests.flatMap(group => group.tests.map(written)), lines) },   // what xUnit finds in the build of these sources
  { name: 'test:frontend', about: 'the frontend tests', limit: 400, shares: 0.4, reports: reporter, counts: lines, complete: testFiles('tests/frontend'), failures: failingTests },
  { name: 'test:browser', about: 'the browser tests', limit: 400, shares: 0.38, reports: () => ['--reporter=list,json'],
    environment: (ports, file) => ({ JE_BROWSER_PORT: String(ports.browser), PLAYWRIGHT_JSON_OUTPUT_NAME: file('json') }),
    counts: (_, report) => results(browserResults(JSON.parse(report('json'))).join('\n')),
    complete(root, { lines }, log) {
      const count = total(log, /^Running (\d+) tests/m, 'count'), fileOf = test => /› (.*?\.spec\.cjs):/.exec(test)?.[1];
      return lines.length === count && new Set(lines).size === count
        ? sameTests(filesBelow(root, 'tests/browser', '.spec.cjs'), [...new Set(lines.map(fileOf))].map(file => `RAN ${file}`))
        : `${new Set(lines).size} different tests have a result, of ${count}`;
    },
    failures: log => { const at = log.search(/^ {2}(1\) |Error outside a test)/m); return at < 0 ? null : log.slice(at); } },
];
