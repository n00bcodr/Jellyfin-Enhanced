"""The test-speed tooling must never lose a test, double a test, or select less than a change can reach."""
import contextlib
import fcntl
import importlib.util
import io
import json
import os
import re
import select
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

import limited

ROOT = Path(__file__).resolve().parents[3]


def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'tests/runner' / f'{name}.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


shards = load('dotnet_shards')
affected = load('affected')
NS = 'http://microsoft.com/schemas/VisualStudio/TeamTest/2010'


def trx(path, results, outcome='Completed'):
    rows = ''.join(f'<UnitTestResult testId="{i}" testName="{name}" outcome="{outcome}" duration="00:00:00.0100000"/>'
                   for i, (name, outcome) in enumerate(results))
    defs = ''.join(f'<UnitTest id="{i}"><TestMethod className="{name.rsplit(".", 1)[0]}"/></UnitTest>' for i, (name, _) in enumerate(results))
    passed = sum(1 for _, o in results if o == 'Passed')
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f'<TestRun xmlns="{NS}"><Results>{rows}</Results><TestDefinitions>{defs}</TestDefinitions>'
                    f'<ResultSummary outcome="{outcome}"><Counters total="{len(results)}" passed="{passed}"/></ResultSummary></TestRun>')


def coverage(path, lines, branches):
    path.mkdir(parents=True, exist_ok=True)
    (path / 'coverage.json').write_text(json.dumps({'Jellyfin.Plugin.JellyfinEnhanced.dll': {'/src/A.cs': {'A': {'M': {
        'Lines': {str(k): v for k, v in lines.items()},
        'Branches': [{'Line': 1, 'Offset': o, 'EndOffset': o + 1, 'Path': p, 'Ordinal': p, 'Hits': h} for (o, p), h in branches.items()]}}}}}))


class DotnetShardsTests(unittest.TestCase):
    def test_the_real_tree_has_no_unplaceable_singleton_attribute(self):
        singles, classes, problems = shards.scan()
        self.assertEqual([], problems)
        self.assertGreater(len(singles), 0)
        self.assertTrue(set(singles) <= set(classes))

    def test_singleton_shards_partition_the_singleton_classes_and_the_parallel_filter_excludes_all_of_them(self):
        singles, _, _ = shards.scan()
        with mock.patch('builtins.print') as out:
            self.assertEqual(0, shards.plan(3, None))
        plan = json.loads(out.call_args[0][0])
        placed = [c for name, f in plan.items() if name.startswith('singleton-') for c in
                  (part.removeprefix('FullyQualifiedName~').removesuffix('.') for part in f.split('|'))]
        self.assertEqual(sorted(singles), sorted(placed), 'every singleton class in exactly one shard')
        self.assertEqual(len(placed), len(set(placed)))
        excluded = [part.removeprefix('FullyQualifiedName!~').removesuffix('.') for part in plan['parallel'].split('&')]
        self.assertEqual(sorted(singles), sorted(excluded))

    def test_durations_come_from_every_shard_of_a_run_and_a_plan_says_what_is_missing(self):
        singles = ['N.A', 'N.B']
        with tempfile.TemporaryDirectory() as d, mock.patch.object(shards, 'scan', lambda: (singles, singles, [])), \
                mock.patch.object(shards, 'DURATIONS', Path(d) / 'durations.json'):
            shards.DURATIONS.write_text('{"N.A": 5, "N.Gone": 1}')
            trx(Path(d) / 'a.trx', [('N.A.t1', 'Passed'), ('N.A.t2', 'Passed')])
            trx(Path(d) / 'b.trx', [('N.B.t', 'Passed'), ('N.Parallel.t', 'Passed')])

            def said(call, *args):
                with mock.patch('builtins.print') as out:
                    code = call(*args)
                return code, '\n'.join(str(c[0][0]) for c in out.call_args_list if c[1].get('file'))
            self.assertRegex(said(shards.plan, 2, None)[1], '1 of 2 singleton classes have no recorded duration.* 1 recorded ones are gone')
            code, text = said(shards.record, [Path(d) / 'a.trx'])
            self.assertEqual((1, 5), (code, json.loads(shards.DURATIONS.read_text())['N.A']), 'one shard does not replace the file')
            self.assertIn('N.B', text)
            self.assertEqual((0, ''), said(shards.record, [Path(d) / 'a.trx', Path(d) / 'b.trx']))
            self.assertEqual({'N.A': 0.02, 'N.B': 0.01}, json.loads(shards.DURATIONS.read_text()))
            self.assertEqual((0, ''), said(shards.plan, 2, None))

    def test_merge_adds_counts_refuses_a_test_in_two_shards_and_unions_coverage_exactly(self):
        with tempfile.TemporaryDirectory() as d:
            res = Path(d)
            trx(res / 'a' / 'a.trx', [('N.C.t1', 'Passed'), ('N.C.t2', 'Failed')])
            trx(res / 'b' / 'b.trx', [('N.D.t3', 'Passed')])
            coverage(res / 'a' / 'g1', {1: 1, 2: 0, 3: 0}, {(0, 0): 1, (0, 1): 0})
            coverage(res / 'b' / 'g2', {1: 0, 2: 2, 3: 0}, {(0, 0): 0, (0, 1): 3})
            with mock.patch('builtins.print') as out:
                shards.merge(res, ['a', 'b'])
            lines = [c[0] for c in out.call_args_list if c[0]]
            self.assertEqual((3, 2), lines[0])
            xml = (res / 'merged/coverage.cobertura.xml').read_text()
            self.assertIn('line-rate="0.6666"', xml)     # lines 1 and 2 of 3 covered by one shard or the other (coverlet truncates)
            self.assertIn('branch-rate="1.0"', xml)                  # each branch path covered by one shard
            trx(res / 'b' / 'b.trx', [('N.D.t3', 'Passed'), ('N.D.t3', 'Passed')])   # two theory cases, one truncated name
            with mock.patch('builtins.print'):
                shards.merge(res, ['a', 'b'])
            trx(res / 'b' / 'b.trx', [('N.C.t1', 'Passed')])    # class N.C in both hosts
            with self.assertRaises(SystemExit):
                shards.merge(res, ['a', 'b'])
            trx(res / 'b' / 'b.trx', [], outcome='Aborted')     # a test host that crashed
            with self.assertRaises(SystemExit):
                shards.merge(res, ['a', 'b'])


class AffectedTests(unittest.TestCase):
    def test_trace_parsing_keeps_reads_listings_and_misses_inside_the_checkout_only(self):
        root = affected.ROOT
        text = '\n'.join([
            f'1 openat(AT_FDCWD<{root}>, "package.json", O_RDONLY|O_CLOEXEC) = 20<{root}/package.json>',
            f'1 openat(AT_FDCWD<{root}>, "client/entries", O_RDONLY|O_DIRECTORY) = 21<{root}/client/entries>',
            f'1 newfstatat(AT_FDCWD<{root}>, "client/src/nope.ts", 0x7ffd, 0) = -1 ENOENT (No such file or directory)',
            '1 openat(AT_FDCWD</>, "/etc/hosts", O_RDONLY) = 3</etc/hosts>',
            f'2 openat(AT_FDCWD<{root}>, "client/src/a.ts", O_RDONLY <unfinished ...>',
            '2 <... openat resumed>) = 22',
            f'1 openat(AT_FDCWD<{root}>, "node_modules/x/index.js", O_RDONLY) = 23',
        ])
        reads, dirs, missing = affected.parse_trace(text, root)
        self.assertEqual(['client/src/a.ts', 'package.json'], reads)
        self.assertEqual(['client/entries'], dirs)
        self.assertEqual(['client/src/nope.ts'], missing)

    def selection(self, changed, suites=None, node=None, lock=None):
        files = {'frontend': ['tests/frontend/a.test.mjs', 'tests/frontend/b.test.mjs'], 'client-build': [], 'boundary': [],
                 'browser': ['tests/browser/x.spec.cjs'], 'dotnet': ['tests/backend/JE.Tests.csproj']}
        entry = lambda reads=(), dirs=(), missing=(): {'rc': 0, 'reads': list(reads), 'dirs': list(dirs), 'missing': list(missing)}
        data = {'commit': 'c0ffee', 'node': node or affected.node_version(), 'lock': lock or affected.lock_hash(), 'suites': suites or {
            'frontend': {'tests/frontend/a.test.mjs': entry(['js/a.js'], ['Configuration/admin'], ['js/missing.js']),
                         'tests/frontend/b.test.mjs': entry(['js/b.js'])},
            'browser': {'tests/browser/x.spec.cjs': entry(['js/a.js'])}, 'dotnet': {'tests/backend/JE.Tests.csproj': entry(['docs/feature-map.json'])}}}
        with tempfile.TemporaryDirectory() as d, mock.patch.object(affected, 'suite_files', lambda s: files[s]):
            path = Path(d) / 'map.json'
            path.write_text(json.dumps(data))
            return affected.select(path, changed=changed)

    def test_a_change_selects_exactly_the_files_that_read_it(self):
        s = self.selection({'js/a.js': 'M'})
        self.assertIsNone(s['all'])
        self.assertEqual(['tests/frontend/a.test.mjs'], s['suites'].get('frontend'))
        self.assertEqual(['tests/browser/x.spec.cjs'], s['suites'].get('browser'))
        self.assertNotIn('dotnet', s['suites'])

    def test_a_new_file_where_a_test_looked_or_in_a_directory_it_listed_selects_it(self):
        self.assertEqual(['tests/frontend/a.test.mjs'], self.selection({'js/missing.js': 'A'})['suites'].get('frontend'))
        self.assertEqual(['tests/frontend/a.test.mjs'], self.selection({'Configuration/admin/new.js': 'A'})['suites'].get('frontend'))

    def test_plugin_changes_and_runtime_reads_select_the_dotnet_suite(self):
        self.assertIn('dotnet', self.selection({'Jellyfin.Plugin.JellyfinEnhanced/Features/X.cs': 'M'})['suites'])
        self.assertIn('dotnet', self.selection({'docs/feature-map.json': 'M'})['suites'])

    def test_unknown_state_selects_everything(self):
        self.assertIsNotNone(self.selection({'package-lock.json': 'M'})['all'])
        for shared in ('tests/frontend/helpers/runtime/clock.mjs', 'tests/frontend/helpers/runtime/jsdom/index.mjs', 'tests/browser/runner/worker.cjs'):
            self.assertIsNotNone(self.selection({shared: 'M'})['all'], shared)     # loaded by the runner, not read by each recorded test
        self.assertIsNotNone(self.selection({}, node='v0.0.0')['all'])
        self.assertIsNotNone(self.selection({}, lock='other')['all'])
        s = self.selection({}, suites={'frontend': {}})      # files the map does not know are selected
        self.assertEqual(['tests/frontend/a.test.mjs', 'tests/frontend/b.test.mjs'], s['suites']['frontend'])


class FrontendRunnerTests(unittest.TestCase):
    """tests/frontend/run.mjs may run some files as a first part and report failures early, but never runs fewer files."""
    node = shutil.which('node')

    def test_split_first_parts_are_every_file_exactly_once(self):
        script = ("import('./tests/frontend/helpers/discovery.mjs').then(m => { const all = m.discoverTests();"
                  " const listed = ['tests/frontend/requests/seerr-review-r2.test.mjs', 'tests/frontend/no-such.test.mjs',"
                  " 'tests/frontend/core/core-api-runtime.test.mjs'];"
                  " console.log(JSON.stringify({ all, ...m.splitFirst(all, listed) })); })")
        out = json.loads(limited.run([self.node, '--input-type=module', '-e', script], cwd=ROOT, capture_output=True,
                                     text=True, check=True).stdout)
        self.assertEqual(['tests/frontend/core/core-api-runtime.test.mjs', 'tests/frontend/requests/seerr-review-r2.test.mjs'],
                         [str(Path(f).relative_to(ROOT)) for f in out['first']])
        self.assertEqual(sorted(out['all']), sorted(out['first'] + out['rest']))
        self.assertEqual(len(out['all']), len(set(out['first'] + out['rest'])))

    def test_an_empty_part_runs_nothing(self):
        # `node --test` with no files would discover tests of its own; a part with no files must run none.
        with tempfile.TemporaryDirectory() as d:
            listed = Path(d) / 'first'
            listed.write_text('tests/frontend/no-such.test.mjs\n')
            env = dict(os.environ, JE_TESTS_FIRST=str(listed), JE_TESTS_PART='first')
            r = limited.run([self.node, 'tests/frontend/run.mjs'], cwd=ROOT, env=env, capture_output=True, text=True,
                            timeout=60)
            self.assertEqual((0, ''), (r.returncode, r.stdout))

    def test_early_failures_reports_each_failing_test_at_once_and_nothing_else(self):
        hook = ROOT / 'tests/runner/early-failures.mjs'
        with tempfile.TemporaryDirectory() as d:
            spec = Path(d) / 'sample.test.mjs'
            spec.write_text("import test from 'node:test';\n"
                            "test('passes', () => {});\n"
                            "test('fails', () => { throw new Error('no'); });\n"
                            "test('outer', async t => { await t.test('inner fails', () => { throw new Error('no'); }); });\n")
            log = Path(d) / 'early.log'
            env = dict(os.environ, JE_EARLY_FAILURES=str(log))
            r = limited.run([self.node, f'--import={hook}', '--test', '--test-reporter=tap', str(spec)], cwd=d,
                            env=env, capture_output=True, text=True)
            self.assertNotEqual(0, r.returncode)
            self.assertIn('# tests 4', r.stdout)                        # the hook adds no test
            self.assertEqual(['✖ sample.test.mjs :: fails', '✖ sample.test.mjs :: outer > inner fails'],
                             sorted(log.read_text().splitlines()))
            # A node process that is not a test file's process (a script a test starts) is left alone.
            log.unlink()
            r = limited.run([self.node, f'--import={hook}', '-e', "console.log('plain')"], cwd=d, env=env,
                            capture_output=True, text=True, check=True)
            self.assertEqual('plain\n', r.stdout)
            self.assertFalse(log.exists())


class QuickFeatureTests(unittest.TestCase):
    """restructure-gates.sh quick finds the features a change touches from the changed paths."""

    def quick_map(self, *args):
        script = (ROOT / 'scripts/restructure-gates.sh').read_text()
        start = script.index('quick_map() {')
        end = script.index('\n}\n', script.index("\nPY\n", start)) + 3
        r = limited.run(['bash', '-c', script[start:end] + '\nquick_map "$@"', 'quick_map', *args], cwd=ROOT,
                        capture_output=True, text=True, check=True)
        return r.stdout.split()

    def test_changed_paths_map_to_their_features(self):
        self.assertEqual(['seerr', 'platform'], self.quick_map(
            'features', 'client/src/features/seerr/details/scroll/seamless-scroll.ts', 'client/src/core/api/retry.ts',
            'docs/feature-map.json', 'Jellyfin.Plugin.JellyfinEnhanced/js/core/api-client.js'))
        self.assertEqual([], self.quick_map('features'))

    def test_the_architecture_tests_run_with_every_features_backend_tests(self):
        self.assertEqual(['JE.Tests.Architecture.', 'JE.Tests.Features.Seerr.'], self.quick_map('backend', 'seerr'))


class GateSuitesTests(unittest.TestCase):
    """The gates take their verdict from the full run's exit code and from its summary."""

    def suites(self, exit_code, *suites):
        script = (ROOT / 'scripts/restructure-gates.sh').read_text()
        start = script.index('suites() (')
        body = script[start:script.index('\n)\n', start) + 3]
        # A full run that writes this summary; the frontend's own comparison with its baseline passes.
        stand_ins = ('node() { echo "$SUMMARY" > artifacts/all/summary.json; return "$RUN"; }\n'
                     'keep_report() { :; }\nratchet() { :; }\nBASELINES=.\n')
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / 'artifacts/all').mkdir(parents=True)
            for name in ('npm-tests.txt', 'artifacts/all/test-frontend.results'):
                (Path(d) / name).write_text('')
            r = limited.run(['bash', '-c', stand_ins + body + 'suites'], cwd=d, capture_output=True, text=True,
                            env={**os.environ, 'SUMMARY': json.dumps(suites), 'RUN': str(exit_code)})
        return r.returncode, r.stderr

    def test_a_run_that_failed_outside_its_suites_fails_the_gate(self):
        fine = {'name': 'tooling', 'passed': True}
        self.assertEqual((0, ''), self.suites(0, fine))
        code, said = self.suites(1, fine)
        self.assertEqual(1, code)
        self.assertIn('the run itself (exit 1', said)

    def test_the_frontends_failures_are_left_to_its_baseline(self):
        self.assertEqual((0, ''), self.suites(1, {'name': 'test:frontend', 'passed': False}))
        self.assertEqual(1, self.suites(1, {'name': 'test:frontend', 'passed': False}, {'name': 'tooling', 'passed': False})[0])


class FrontendGateTests(unittest.TestCase):
    """`fe` builds before it checks, so it has to say itself that the committed files were not current."""

    def test_names_the_generated_files_that_were_not_current(self):
        script = (ROOT / 'scripts/restructure-gates.sh').read_text()
        state = next(line for line in script.splitlines() if line.startswith('tree_state()'))
        start = script.index('gate_fe() (')
        stand_ins = ('step() { :; }\nsuites() { :; }\nroute_list() { :; }\nhistory_checks() { :; }\noutput_keys() { :; }\nrun_lanes() { :; }\n'
                     'npm() { if [ "$2" = client:build ]; then printf "%s\\n" "$BUILT" > js/a.js; [ "$BUILT" = old ] || echo > js/new.js; fi; }\n' + state + '\n')
        with tempfile.TemporaryDirectory() as d:
            for name, text in {'js/a.js': 'old\n', 'js/b.js': '', 'source.ts': '', 'docs/rewrite/migration-inventory.json': '{}',
                               'client/generated-manifest.json': '{"outputs":{"js/a.js":"","js/b.js":"","js/new.js":""}}'}.items():
                (Path(d) / name).parent.mkdir(parents=True, exist_ok=True)
                (Path(d) / name).write_text(text)
            limited.run('git init -q . && git add -A && git -c user.name=t -c user.email=t@localhost commit -qm base', shell=True, cwd=d, check=True)
            (Path(d) / 'source.ts').write_text('an edit')
            for built, note in (('old', ''), ('new', '  js/a.js\n  js/new.js\n')):
                r = limited.run(['bash', '-c', stand_ins + script[start:script.index('\n)\n', start) + 3] + 'gate_fe'], cwd=d, capture_output=True, text=True,
                                env={**os.environ, 'BUILT': built})
                self.assertEqual(0, r.returncode, r.stderr)
                self.assertEqual(note, r.stderr.partition('\n')[2])
                self.assertEqual(bool(note), 'not current' in r.stderr)


class BrowserGateTests(unittest.TestCase):
    """The browser gate passes only when every spec file ran: a report without failures is not enough."""
    SPECS = ('a.spec.cjs', 'b.spec.cjs')

    def gate(self, exit_code, ran=SPECS, status='expected', errors=()):
        """gate_browser with a stand-in for the suite that writes this report and ends with this exit code."""
        script = (ROOT / 'scripts/restructure-gates.sh').read_text()
        start = script.index('browser_results() {')
        body = script[start:script.index('\n)\n', script.index('gate_browser() (')) + 3]
        stand_ins = ('set -euo pipefail\nstep() { :; }\nkeep_report() { :; }\n'
                     'npm() { printf %s "$REPORT" > "$PLAYWRIGHT_JSON_OUTPUT_NAME"; return "$RUN"; }\n')
        with tempfile.TemporaryDirectory() as d:
            specs = Path(d) / 'tests/browser'
            specs.mkdir(parents=True)
            for name in self.SPECS:
                (specs / name).write_text('')
            (Path(d) / 'browser-failures.txt').write_text('[chromium] › tests/browser/a.spec.cjs:1:1 › known\n')
            suites = [{'title': name, 'specs': [{'title': 'known' if name == 'a.spec.cjs' else 'works', 'file': name, 'line': 1, 'column': 1,
                       'tests': [{'projectName': 'chromium', 'status': status if name == 'a.spec.cjs' else 'expected'}]}]} for name in ran]
            report = {'config': {'rootDir': str(specs)}, 'suites': suites, 'errors': [{'message': e} for e in errors]}
            r = limited.run(['bash', '-c', stand_ins + body + 'gate_browser'], cwd=d, capture_output=True, text=True,
                            env={**os.environ, 'ROOT': d, 'BASELINES': '.', 'REPORT': json.dumps(report), 'RUN': str(exit_code)})
        return r.returncode, r.stderr

    def test_passes_when_every_spec_ran_and_only_known_failures_failed(self):
        self.assertEqual(0, self.gate(0)[0])
        self.assertEqual(0, self.gate(1, status='unexpected')[0])

    def test_fails_when_tests_did_not_run(self):
        code, said = self.gate(1, ran=(), errors=['SyntaxError: b.spec.cjs'])
        self.assertEqual(1, code)
        self.assertIn('SyntaxError: b.spec.cjs', said)
        code, said = self.gate(0, ran=('a.spec.cjs',))
        self.assertEqual(1, code)
        self.assertIn('no result for tests/browser/b.spec.cjs', said)

    def test_fails_when_the_run_failed_outside_its_tests(self):
        code, said = self.gate(1)
        self.assertEqual(1, code)
        self.assertIn('ended with exit 1 but named no failing test', said)
        code, said = self.gate(1, status='unexpected', errors=['a firefox test process ended early (SIGKILL)'])
        self.assertEqual(1, code)
        self.assertIn('ended early (SIGKILL)', said)


class LaneTests(unittest.TestCase):
    """The lanes of a gate, and what JE_GATE_FAIL_FAST=1 and JE_GATE_LIMIT do to them."""

    def setUp(self):
        script = (ROOT / 'scripts/restructure-gates.sh').read_text()
        self.lanes = 'step() { :; }\n' + script[script.index('stop_tree() '):script.index('\n)\n', script.index('run_lanes() (')) + 3]

    def test_a_lane_that_hangs_is_stopped_and_named_and_the_others_are_reported_before(self):
        hangs = 'hangs() ( echo "3 tests so far" > "$JE_LANE_LOG_DIR/dotnet-T-a.log"; echo "Passed!" > "$JE_LANE_LOG_DIR/dotnet-T-b.log"; bash -c "sleep 300; :"; )\n'
        ran = limited.run(['bash', '-c', self.lanes + hangs + 'run_lanes quick=true hangs=hangs'], cwd=ROOT, text=True,
                          capture_output=True, timeout=60, env={**os.environ, 'JE_GATE_LIMIT': '1'})    # a hang guard
        self.assertEqual(1, ran.returncode, ran.stderr)
        said = [line for line in ran.stderr.splitlines() if re.match(r'lane \S+: (passed|FAILED)|TIMEOUT', line)]
        self.assertEqual(['lane quick: passed', 'TIMEOUT: no end', 'lane hangs: FAILED'], [' '.join(line.split()[:3]) for line in said])
        # The program itself, not the shells around it, and what the test host without a result said last.
        self.assertRegex(ran.stderr, r'\nlane hangs was still running \(seconds, program\):\n  \| \d+ sleep 300\ntest host dotnet-T-a had no result; its last lines:\n  \| 3 tests so far\nlane hangs: FAILED')

    def test_a_lane_that_ends_while_the_result_of_another_is_shown_is_reported_too(self):
        # Bash 5.2 forgets what ended meanwhile (Ubuntu 24.04, GitHub's checks); on 5.3 this passes either way.
        with tempfile.TemporaryDirectory() as d:
            stub = Path(d) / 'tail'
            stub.write_text('#!/bin/sh\n: > "$GO"\nwhile kill -0 "$(cat "$SECOND")" 2>/dev/null; do sleep 0.01; done\n')
            stub.chmod(0o755)
            lanes = ('first() ( until [ -s "$SECOND" ]; do sleep 0.01; done; false )\n'
                     'second() { echo $BASHPID > "$SECOND"; until [ -e "$GO" ]; do sleep 0.01; done; }\n')
            ran = limited.run(['bash', '-c', self.lanes + lanes + 'run_lanes first=first second=second'], cwd=ROOT, text=True, capture_output=True,
                              timeout=60, env={**os.environ, 'GO': f'{d}/go', 'SECOND': f'{d}/second', 'PATH': f'{d}:{os.environ["PATH"]}'})    # a hang guard
        said = [' '.join(line.split()[:3]) for line in ran.stderr.splitlines() if re.match(r'lane \S+: (passed|FAILED)', line)]
        self.assertEqual(['lane first: FAILED', 'lane second: passed'], said)

    def test_fail_fast_ends_every_process_of_the_other_lanes_before_the_gate_ends(self):
        # A lane that waits for a program that started another, as `dotnet test` starts its test host; that one ignores SIGTERM.
        lanes = ('slow() ( bash -c \'bash -c "trap : TERM; echo \\$\\$ > $PIDS/inner; while :; do sleep 0.1; done" & echo $$ > $PIDS/outer; wait\'; : )\n'
                 'broken() ( until [ -s "$PIDS/inner" ] && [ -s "$PIDS/outer" ]; do sleep 0.01; done; false )\n')
        with tempfile.TemporaryDirectory() as d:
            gate = limited.Program(['bash', '-c', self.lanes + lanes + 'JE_GATE_STOP_GRACE=1 run_lanes slow=slow broken=broken'], cwd=ROOT, text=True,
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env={**os.environ, 'PIDS': d, 'JE_GATE_FAIL_FAST': '1'})
            try:
                self.assertEqual(1, gate.wait(timeout=60))    # a hang guard
                pids = ','.join((Path(d) / name).read_text().strip() for name in ('outer', 'inner'))
                states = limited.run(['ps', '-o', 'stat=', '-p', pids], capture_output=True, text=True).stdout.split()
                left = [state for state in states if not state.startswith('Z')]    # an ended process may wait for its collection
                self.assertEqual([], left, 'still running after the gate ended')
            finally:
                try:
                    os.killpg(gate.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass

    def stopped(self, body):
        """Runs stop_tree on what `body` started (it sets $tree); what `body` prints, once stop_tree has returned."""
        script = (ROOT / 'scripts/restructure-gates.sh').read_text()
        function = script[script.index('stop_tree() '):script.index('\n}\n', script.index('stop_tree() ')) + 3]
        gate = limited.Program(['bash', '-c', function + body], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                                env={**os.environ, 'JE_GATE_STOP_GRACE': '1'})
        try:
            return gate.communicate(timeout=20)[0]    # a hang guard
        finally:
            try:
                os.killpg(gate.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            gate.wait(timeout=limited.HANG)

    def test_stopping_a_lane_spares_the_compiler_server_that_other_builds_use(self):
        said = self.stopped("""bash -c 'bash -c "exec -a VBCSCompiler sleep 600" > /dev/null & wait' & tree=$!
            until pid=$(pgrep -P "$tree") && grep -q VBCSCompiler "/proc/$pid/cmdline"; do sleep 0.01; done
            stop_tree "$tree"; kill -0 "$pid" && echo spared""")
        self.assertIn('spared', said)

    def test_stopping_a_lane_returns_where_nothing_collects_ended_processes(self):
        # The lane's program becomes a zombie: its parent, outside the tree, never waits for it.
        with tempfile.TemporaryDirectory() as d:
            with limited.Program([sys.executable, '-c', "import subprocess, sys, time; print(subprocess.Popen(['sleep', '600']).pid, flush=True); time.sleep(600)"],
                                 stdout=subprocess.PIPE, text=True, cwd=d) as parent:
                self.assertIn('returned', self.stopped(f'stop_tree {parent.reads(parent.stdout.readline).strip()}; echo returned'))


class MeasuringScriptTests(unittest.TestCase):
    """The scripts that load a machine or plant a fault leave nothing of it behind."""

    @staticmethod
    def marked(folder):
        """The processes that inherited this test's mark."""
        found = []
        for process in Path('/proc').glob('[0-9]*'):
            try:
                if f'JE_LOAD_TEST={folder}'.encode() in (process / 'environ').read_bytes().split(b'\0'):
                    found.append(int(process.name))
            except OSError:
                pass    # another user's, or gone
        return found

    def under_load(self, folder, *args, stop=None, stay=0):
        """Runs scripts/test-under-load.py with two hogs, sends it `stop` once its command has started, and returns its exit
        code. No process may be left; after SIGKILL, when it cannot end them, all but `stay` must end by themselves."""
        started = Path(folder) / 'started'
        started.unlink(missing_ok=True)
        guard = time.monotonic() + 60    # a hang guard
        run = limited.Program([sys.executable, 'scripts/test-under-load.py', '--runs', '1', '--hog', '2', *args], cwd=ROOT,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env={**os.environ, 'JE_LOAD_TEST': str(folder)})
        try:
            if stop:
                while not started.exists():
                    self.assertLess(time.monotonic(), guard, 'the command did not start')
                    time.sleep(0.01)
                run.send_signal(stop)
            code = run.wait(timeout=60)
            while stay and len(self.marked(folder)) > stay and time.monotonic() < guard:
                time.sleep(0.01)
            self.assertLessEqual(len(self.marked(folder)), stay, 'processes left running')
            return code
        finally:
            for pid in self.marked(folder):
                os.kill(pid, signal.SIGKILL)
            run.wait(timeout=limited.HANG)

    def test_a_load_ends_with_a_command_that_cannot_start(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(2, self.under_load(d, '--', '/no/such/command'))

    def test_a_load_and_its_command_end_when_it_is_stopped_or_runs_out_of_time(self):
        with tempfile.TemporaryDirectory() as d:
            # A command that starts another, as `node --test` does.
            command = ('--', 'sh', '-c', f'sleep 600 & echo > {d}/started; wait')
            self.assertEqual(128 + signal.SIGTERM, self.under_load(d, *command, stop=signal.SIGTERM))
            self.assertEqual(1, self.under_load(d, '--timeout', '0.2', *command))
            self.assertEqual(-signal.SIGKILL, self.under_load(d, *command, stop=signal.SIGKILL, stay=2))    # the command's two

    def test_a_command_that_starts_its_own_sessions_is_asked_to_end_and_leaves_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            # As tests/run.py does: each suite in a session of its own, which it stops itself when it is interrupted.
            script = Path(d) / 'suites.py'
            script.write_text('import pathlib, subprocess, sys\n'
                              "suite = subprocess.Popen(['sleep', '600'], start_new_session=True)\n"
                              "pathlib.Path(sys.argv[1], 'started').touch()\n"
                              'try:\n    suite.wait()\n'
                              "except KeyboardInterrupt:\n    pathlib.Path(sys.argv[1], 'asked').touch()\n")
            command = ('--', sys.executable, str(script), d)
            self.under_load(d, *command, stop=signal.SIGINT)
            self.assertTrue((Path(d) / 'asked').exists(), 'the command was not asked to end')
            self.assertEqual(1, self.under_load(d, '--timeout', '1', *command))

    def test_a_run_on_a_full_machine_gets_no_extra_load(self):
        spec = importlib.util.spec_from_file_location('test_under_load', ROOT / 'scripts/test-under-load.py')
        script = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(script)
        # The threads that are ready before each run, and the hogs that run gets: it is asked anew every time.
        for args, threads, hogs in ((['--starve'], [60, 3], [0, 16]), (['--hog', '30'], [3, 17], [30, 0]), (['--hog', '2'], [60, 60], [2, 2])):
            with self.subTest(args=args), mock.patch.object(script, 'ready', side_effect=threads), \
                    mock.patch.object(script.os, 'cpu_count', return_value=16), mock.patch.object(script.signal, 'signal'), \
                    mock.patch.object(script, 'one_run', return_value=(0, '', 1.0)) as run, \
                    mock.patch.object(sys, 'argv', ['test-under-load.py', '--runs', '2', *args, '--', 'true']), \
                    contextlib.redirect_stdout(io.StringIO()) as said:
                self.assertEqual(0, script.main())
                self.assertEqual(hogs, [call.args[1] for call in run.call_args_list])
                self.assertEqual([n == 0 for n in hogs], ['busy enough' in line for line in said.getvalue().splitlines()[:2]])
                self.assertEqual(0 in hogs, 'in 1 of them' in said.getvalue())
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / 'stat').write_text('cpu  1 2 3\nprocs_running 18\nprocs_blocked 40\n')
            self.assertEqual(17, script.ready(Path(d) / 'stat'))    # not itself, and nothing that waits for a disk

    def planted(self, build, edit=None):
        """scripts/first-failure.py on a small checkout with the frontend fault; what its files hold afterwards."""
        source = 'client/src/features/media-tags/types/status/statustags.ts'
        with tempfile.TemporaryDirectory() as d:
            files = {source: 'if (batch.length === 0) continue;\n', 'notes.txt': 'committed\n', 'scripts/client-build.mjs': build,
                     'scripts/restructure-gates.sh': 'echo "error TS2322"\n'}
            for name, text in files.items():
                (Path(d) / name).parent.mkdir(parents=True, exist_ok=True)
                (Path(d) / name).write_text(text)
            limited.run('git init -q . && git add -A && git -c user.name=t -c user.email=t@localhost commit -qm base', shell=True, cwd=d, check=True)
            if edit:
                (Path(d) / 'notes.txt').write_text(edit)
            r = limited.run([sys.executable, 'scripts/first-failure.py', '--tree', d, '--break', 'frontend'], cwd=ROOT, capture_output=True, text=True)
            return r.returncode, r.stdout + r.stderr, (Path(d) / source).read_text() == files[source], (Path(d) / 'notes.txt').read_text()

    def test_the_first_failure_script_keeps_work_that_is_not_committed(self):
        code, said, restored, notes = self.planted('', edit='an edit\n')
        self.assertEqual((1, True, 'an edit\n'), (code, restored, notes))
        self.assertIn('uncommitted', said)

    def test_the_first_failure_script_takes_its_fault_back(self):
        code, said, restored, _ = self.planted('')
        self.assertEqual((0, True), (code, restored), said)
        self.assertIn('first failure after', said)
        code, _, restored, _ = self.planted('process.exit(1);')
        self.assertEqual((1, True), (code, restored), 'after a client build that failed')


class HeavyGateSlotTests(unittest.TestCase):
    """Two heavy gates on one machine run one after the other, never side by side."""

    @staticmethod
    def machine_of_its_own(d):
        """(the slot, what says that a gate ran, the keeper's name, the environment of a gate). What the script runs once it has
        the slot is `bash <itself> browser`; this stand-in only says that it ran."""
        lock, started = Path(d) / 'heavy.lock', Path(d) / 'started'
        stub = Path(d) / 'bash'
        stub.write_text('#!/bin/sh\necho "$*" >> "$STARTED"\n')
        stub.chmod(0o755)
        env = {k: v for k, v in os.environ.items() if k not in ('JE_GATE_HEAVY_HELD', 'JE_GATE_SIDE_BY_SIDE', limited.machine.PLACE)}
        keeper = {'JE_TEST_MACHINE': f'test-{os.getpid()}-{time.monotonic_ns()}'}
        env.update(**keeper, JE_GATE_HEAVY_LOCK=str(lock), STARTED=str(started), PATH=f'{d}:{env["PATH"]}')
        return lock, started, keeper, env

    def test_a_gate_that_is_stopped_while_it_waits_in_the_line_never_runs(self):
        for stop in (signal.SIGTERM, signal.SIGHUP, signal.SIGKILL):
            with self.subTest(stop.name), tempfile.TemporaryDirectory() as d:
                _, started, keeper, env = self.machine_of_its_own(d)
                with mock.patch.dict(os.environ, keeper):
                    os.environ.pop(limited.machine.PLACE)
                    limited.machine.keep_one()
                    work = []
                    for _ in range(limited.machine.whole_runs(limited.machine.look()['cores'])):    # every place is taken
                        work.append(limited.machine.Share(d, 1, line='much'))
                        self.addCleanup(work[-1].close)
                        work[-1].await_turn()
                        os.environ.pop(limited.machine.PLACE)
                    with limited.Program([shutil.which('bash'), 'scripts/restructure-gates.sh', 'browser'], cwd=ROOT, env=env, text=True,
                                         stdout=subprocess.DEVNULL, stderr=subprocess.PIPE) as gate:
                        self.assertIn('Waits for its turn', gate.reads(gate.stderr.readline))
                        gate.send_signal(stop)    # to the gate itself, not to what it started
                        self.assertEqual(-stop, gate.wait(timeout=limited.HANG))
                        for share in work:
                            share.close()
                        clock = limited.machine.Clock()
                        while (limited.machine.look() or {'runs': []})['runs']:
                            self.assertLess(clock(), limited.HANG, 'it neither ran nor left the line')
                            time.sleep(0.01)
                    self.assertFalse(started.exists(), 'it ran although nobody waits for it any more')

    def test_a_heavy_gate_waits_while_another_holds_the_machine_slot(self):
        with tempfile.TemporaryDirectory() as d:
            lock, started, keeper, env = self.machine_of_its_own(d)
            with lock.open('w') as holder:
                fcntl.flock(holder, fcntl.LOCK_EX)
                gate = limited.Program([shutil.which('bash'), 'scripts/restructure-gates.sh', 'browser'], cwd=ROOT, env=env, text=True,
                                        stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
                try:
                    guard = time.monotonic() + 60    # a hang guard
                    while not self.queued(gate, lock):
                        self.assertIsNone(gate.poll(), 'the gate did not wait for the slot')
                        self.assertLess(time.monotonic(), guard, 'the gate neither ended nor queued for the slot')
                        time.sleep(0.005)
                    self.assertFalse(started.exists(), 'the gate ran while another held the slot')
                    with mock.patch.dict(os.environ, keeper):  # who holds the slot could wait for that place
                        self.assertEqual([], limited.machine.look()['runs'], 'the gate has a place in the line of the runs while it waits')
                    # It said so before it began to wait: the message is there already.
                    self.assertTrue(select.select([gate.stderr], [], [], 0)[0], 'the gate waits without saying so')
                    self.assertIn('another heavy gate is running on this machine; browser waits for it', os.read(gate.stderr.fileno(), 65536).decode())
                    fcntl.flock(holder, fcntl.LOCK_UN)
                    _, err = gate.communicate(timeout=60)    # a hang guard
                    self.assertEqual((0, ''), (gate.returncode, err))
                    self.assertEqual(f'{ROOT}/scripts/restructure-gates.sh browser\n', started.read_text())
                finally:
                    if gate.poll() is None:
                        os.killpg(gate.pid, signal.SIGKILL)
                        gate.wait(timeout=limited.HANG)
                    gate.stderr.close()

    @staticmethod
    def queued(gate, lock):
        """Whether the kernel lists the gate, or a process it started, as a waiter for the lock."""
        inode = str(lock.stat().st_ino)
        for fields in map(str.split, Path('/proc/locks').read_text().splitlines()):
            # "1: -> FLOCK ADVISORY WRITE <pid> <device>:<inode> 0 EOF"
            if fields[1] == '->' and fields[6].rsplit(':', 1)[-1] == inode:
                try:
                    if os.getpgid(int(fields[5])) == gate.pid:
                        return True
                except ProcessLookupError:
                    pass
        return False


class TypecheckSelfTestTests(unittest.TestCase):
    """The type checker's self-test fails when a checker misses the planted errors."""

    planted = json.loads((ROOT / 'tests/typecheck/planted.json').read_text())
    on_commit, on_tree = 'planted cases on the recorded commit', 'planted cases on the current tree'

    def self_test(self, *args, **options):
        r = limited.run(['node', 'scripts/typecheck-selftest.mjs', *args], cwd=ROOT, capture_output=True, text=True, timeout=300, **options)
        return r.returncode, r.stdout

    def test_a_checker_that_reports_nothing_fails_the_self_test(self):
        with tempfile.TemporaryDirectory() as d:
            silent = Path(d) / 'silent-checker'
            silent.write_text('#!/bin/sh\nexit 0\n')
            silent.chmod(0o755)
            for args, mode in (((), self.on_commit), (('--live',), self.on_tree)):
                code, said = self.self_test('--checker', str(silent), *args)
                self.assertEqual(1, code)
                self.assertIn('fixture strict-null-checks.ts: missed TS2322 at line 2', said)
                self.assertRegex(said, r'case 115 \(wrong-generic-argument\) .*: missed .* TS2349')
                self.assertIn(mode, said)

    def test_a_clone_without_the_recorded_commit_checks_every_case(self):
        with tempfile.TemporaryDirectory() as d:
            limited.run(['git', 'init', '--quiet', '--bare', d], check=True)
            code, said = self.self_test(env=os.environ | {'GIT_DIR': d})
        self.assertEqual(0, code, said)
        self.assertIn(f"{len(self.planted['cases'])} of {len(self.planted['cases'])} {self.on_commit}", said)

    def test_no_case_fails_on_the_current_tree(self):
        # Not the exit code: that also says when too few cases apply to today's sources. On the recorded tree they all do.
        _, said = self.self_test('--live')
        self.assertNotIn('FAIL case', said)
        self.assertIn(self.on_tree, said)


if __name__ == '__main__':
    unittest.main()
