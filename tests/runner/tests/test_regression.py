"""Protect regression tooling against false-green reports."""
import ctypes
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

import limited
from inprocess import run_script

ROOT = Path(__file__).resolve().parents[3]


class RegressionToolingTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.output = Path(self.temporary.name)

    def test_quality_asset_regeneration_preserves_unrelated_assets_and_manifest_records(self):
        import importlib.util
        import hashlib
        spec = importlib.util.spec_from_file_location('poster_assets', ROOT / 'scripts/build_poster_assets.py')
        generator = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(generator)
        source = ROOT / 'Jellyfin.Plugin.JellyfinEnhanced/Assets/PosterTags'
        manifest = json.loads((source / 'manifest.json').read_text())
        before = json.loads(json.dumps(manifest))
        (self.output / 'manifest.json').write_text(json.dumps(manifest))
        age = source.joinpath('age-rating-colours.json').read_bytes()
        self.output.joinpath('age-rating-colours.json').write_bytes(age)
        generator.build_quality(self.output)
        after = json.loads((self.output / 'manifest.json').read_text())
        data = (self.output / 'quality-colours.json').read_bytes()
        self.assertEqual('#546e7a', json.loads(data)['labels']['Mixed']['background'])
        self.assertEqual({'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}, after['outputs']['quality-colours.json'])
        self.assertEqual(age, self.output.joinpath('age-rating-colours.json').read_bytes())
        for section, key in [('outputs', 'quality-colours.json'), ('inputs', 'Jellyfin.Plugin.JellyfinEnhanced/js/tags/qualitytags.js')]:
            before[section].pop(key)
            after[section].pop(key)
        self.assertEqual(before, after)

    def test_an_answer_that_breaks_off_while_jellyfin_starts_is_asked_for_again(self):
        # Jellyfin 12.4 can fail in the middle of drawing its own start page.
        import importlib.util
        import socketserver
        import threading
        spec = importlib.util.spec_from_file_location('je_host_run', ROOT / 'tests/host/run.py')
        host = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(host)
        answers = [b'HTTP/1.1 200 OK\r\nContent-Length: 9000\r\n\r\n<html>', b'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n6\r\n<html>\r\n',
                   b'HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\n12.20']
        asked = []

        class Answer(socketserver.BaseRequestHandler):
            def handle(self):
                asked.append(self.request.recv(4096))
                self.request.sendall(answers[min(len(asked), len(answers)) - 1])

        with socketserver.TCPServer(('127.0.0.1', 0), Answer) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                host.Host(f'http://127.0.0.1:{server.server_address[1]}').ready()
            finally:
                server.shutdown()
        self.assertEqual(3, len(asked))

    def coverage(self, folder, lines=0.5, branches=0.4, plugin=True):
        path = self.output / folder / 'coverage.cobertura.xml'
        path.parent.mkdir(parents=True, exist_ok=True)
        name = 'Jellyfin.Plugin.JellyfinEnhanced' if plugin else 'Unrelated.Assembly'
        path.write_text(f'<coverage><packages><package name="{name}" line-rate="{lines}" branch-rate="{branches}"/></packages></coverage>')

    def check_coverage(self):
        return run_script('tests/runner/coverage.py', self.output)

    def test_vstest_duplicate_attachment_is_one_report(self):
        self.coverage('collector')
        self.coverage('trx/In/host')
        self.assertEqual(0, self.check_coverage().returncode)
        self.assertTrue(json.loads((self.output / 'coverage-summary.json').read_text())['passed'])

    def test_distinct_runs_must_not_select_a_stale_passing_report(self):
        self.coverage('old', lines=0.9)
        self.coverage('new', lines=0.01)
        self.assertNotEqual(0, self.check_coverage().returncode)

    def test_low_coverage_fails_even_with_a_valid_report(self):
        self.coverage('collector', branches=0.01)
        self.assertEqual(1, self.check_coverage().returncode)
        self.assertFalse(json.loads((self.output / 'coverage-summary.json').read_text())['passed'])

    def test_missing_plugin_or_report_fails(self):
        self.assertNotEqual(0, self.check_coverage().returncode)
        self.coverage('collector', plugin=False)
        self.assertNotEqual(0, self.check_coverage().returncode)

    def test_failed_prerequisites_replace_previous_passing_summary(self):
        summary = self.output / 'summary.json'
        summary.write_text('[{"status":"passed"}]')
        result = run_script('tests/run.py', 'frontend', '--artifacts', self.output, env={'PATH': str(self.output / 'no-tools')})
        self.assertNotEqual(0, result.returncode)
        self.assertIn('Missing prerequisites', result.stderr)
        self.assertEqual('failed', json.loads(summary.read_text())[0]['status'])

    def test_a_stopped_run_lets_a_suite_clean_up_and_leaves_none_of_its_programs(self):
        # `npm` ends at once, one of its programs cleans up first, and one does not listen, like a test host.
        npm = self.output / 'npm'
        npm.write_text('#!/bin/bash\ncd "$(dirname "$0")"\nbash -c \'trap "echo > cleaned; exit" TERM; echo > ready-1; while :; do sleep 0.05; done\' &\n'
                       'bash -c \'trap "" TERM; echo $$ > deaf; echo > ready-2; while :; do sleep 0.05; done\' &\necho started; wait\n')
        npm.chmod(0o755)
        start = 'import signal, sys; signal.signal(signal.SIGINT, signal.default_int_handler); sys.path.insert(0, "tests"); import run; run.GRACE = 2; sys.argv = sys.argv[:1] + ["frontend", "--artifacts", sys.argv[1]]; run.main()'
        with limited.Program([sys.executable, '-c', start, self.output], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             env={**os.environ, 'PATH': f'{self.output}:{os.environ["PATH"]}'}) as run:
            while run.poll() is None and not all((self.output / name).exists() for name in ('ready-1', 'ready-2')):
                time.sleep(0.01)
            run.send_signal(signal.SIGINT)
            self.assertEqual(130, run.wait(timeout=limited.HANG))
        self.assertTrue((self.output / 'cleaned').exists())
        state = limited.run(['ps', '-o', 'stat=', '-p', (self.output / 'deaf').read_text().strip()], capture_output=True, text=True).stdout.strip()
        self.assertIn(state[:1], ('', 'Z'), 'still running after the run ended')

    @unittest.skipUnless(shutil.which('node'), 'needs node')
    def test_an_old_node_is_named_with_the_one_that_is_needed(self):
        def said(version):
            old = f'Object.defineProperty(process, "versions", {{ value: {{ ...process.versions, node: "{version}" }} }});'
            return limited.run(['node', '-e', old + 'require("./tests/runner/all/machine.cjs"); console.log("loads")'], cwd=ROOT, capture_output=True, text=True)
        for version in ('20.18.1', '22.11.0'):
            old = said(version)
            self.assertEqual((1, '', f'Node 22.12 or newer is needed and this is {version}: get it from https://nodejs.org.\n'), (old.returncode, old.stdout, old.stderr))
        self.assertEqual('loads\n', said('22.12.0').stdout)

    def test_a_missing_package_is_named_and_a_whole_run_does_not_start_without_it(self):
        library, which = ctypes.CDLL, shutil.which

        def load(file, *more, **named):
            if file == 'libfontconfig.so.1':
                raise OSError(f'{file}: cannot open shared object file')
            return library(file, *more, **named)
        whole = [('libfontconfig1', ['tests/backend/fast.py']), ('libfontconfig1', ['tests/run.py', 'backend', '--artifacts', self.output]),
                 ('jq', ['tests/runner/tests/run.py']), ('jq', ['tests/run.py', 'tooling', '--artifacts', self.output])]
        named = [('jq', ['tests/runner/tests/run.py', 'no_such_test'])]
        started = mock.Mock(side_effect=AssertionError('something was started'))  # it would be this test again, and so on
        with mock.patch.object(ctypes, 'CDLL', load), mock.patch.object(sys, 'platform', 'linux'), \
             mock.patch.object(shutil, 'which', lambda name, *more, **named: None if name == 'jq' else which(name, *more, **named)):
            for package, command in whole:
                with self.subTest(command=command), mock.patch.object(subprocess, 'Popen', started), mock.patch.object(os, 'fork', started):
                    result = run_script(*command)
                    self.assertIn(f'sudo apt-get install {package}', result.stderr)
                    self.assertNotEqual(0, result.returncode)
                    self.assertEqual('', result.stdout)
            for package, command in named:
                with self.subTest(command=command):
                    result = run_script(*command)
                    self.assertIn(f'sudo apt-get install {package}', result.stderr)
                    self.assertIn('Ran 0 tests', result.stdout, 'most named tests do without it')

    def test_mutation_manifest_cannot_target_original_checkout(self):
        original = ROOT / 'Jellyfin.Plugin.JellyfinEnhanced/Features/MediaTags/PosterTags/NativeClientPolicy.cs'
        before = original.read_bytes()
        for path in (str(original), '../outside.cs'):
            with self.subTest(path=path):
                manifest = self.output / 'cases.json'
                manifest.write_text(json.dumps([dict(name='escape', layer='backend', file=path,
                    before='Jellium Desktop', after='changed', test='Example', assertion='Assert.Equal')]))
                result = run_script('tests/runner/mutations.py', '--cases', manifest)
                self.assertNotEqual(0, result.returncode)
                self.assertIn('paths must be relative', result.stderr)
                self.assertEqual(before, original.read_bytes())

    def test_a_frontend_mutation_of_a_generated_file_is_refused(self):
        case = dict(name='generated', layer='frontend', file='Jellyfin.Plugin.JellyfinEnhanced/js/enhanced/config.js', before='a', after='b', test='t', assertion='x')
        with tempfile.TemporaryDirectory() as folder:
            manifest = Path(folder) / 'cases.json'
            manifest.write_text(json.dumps([case]))
            result = run_script('tests/runner/mutations.py', '--cases', manifest)
        self.assertEqual(2, result.returncode)
        self.assertIn('client/src', result.stderr)

    def test_empty_mutation_selection_cannot_report_success(self):
        manifest = self.output / 'cases.json'
        manifest.write_text('[]')
        result = run_script('tests/runner/mutations.py', '--cases', manifest)
        self.assertNotEqual(0, result.returncode)
        self.assertIn('nonempty JSON list', result.stderr)

    def test_frontend_discovery_includes_nested_specs_and_rejects_empty_suite(self):
        discovery = (ROOT / 'tests/frontend/helpers/discovery.mjs').as_uri()
        command = ['node', '--input-type=module', '-e',
            f'import {{discoverTests}} from {json.dumps(discovery)}; console.log(JSON.stringify(discoverTests(process.argv[1])));', str(self.output)]
        empty = limited.run(command, capture_output=True, text=True)
        self.assertNotEqual(0, empty.returncode)
        self.assertIn('No frontend tests discovered', empty.stderr)
        nested = self.output / 'feature' / 'nested'
        nested.mkdir(parents=True)
        spec = nested / 'behavior.test.mjs'
        spec.write_text('// discovery fixture; never executed')
        (nested / 'helper.mjs').write_text('// not a test')
        found = limited.run(command, capture_output=True, text=True)
        self.assertEqual(0, found.returncode, found.stderr)
        self.assertEqual([str(spec)], json.loads(found.stdout))

    def test_inventory_routes_use_each_controllers_class_route(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location('je_inventory', ROOT / 'tests/inventory/generate.py')
        generator = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(generator)
        production = self.output / 'Jellyfin.Plugin.JellyfinEnhanced'
        (production / 'Controllers').mkdir(parents=True)
        (production / 'JellyfinEnhanced.csproj').write_text('<Project/>')
        (production / 'Controllers/Feature.cs').write_text('\n'.join([
            'public class FeatureRequest { }',
            '[ApiController]',
            '[Route("JellyfinEnhanced/feature")]',
            'public class FeatureController : ControllerBase',
            '{',
            '    private sealed class Nested { }',
            '    [HttpPost("event")]',
            '    public IActionResult PostEvent() => Ok();',
            '}',
            '[ApiController]',
            'public class PlainController : ControllerBase',
            '{',
            '    [HttpGet("status")]',
            '    public IActionResult GetStatus() => Ok();',
            '}']))
        # A feature controller outside Controllers/ that derives from a shared base (no Controller/ControllerBase
        # in its base list), a partial of it with no base list and no class-level [Route], and the shared base
        # itself, whose name does not end in Controller and which declares no routes.
        (production / 'Features/X').mkdir(parents=True)
        (production / 'Infrastructure/Http').mkdir(parents=True)
        (production / 'Infrastructure/Http/JeControllerBase.cs').write_text('\n'.join([
            'public abstract class JeControllerBase : ControllerBase',
            '{',
            '    protected bool IsAdminUser() => true;',
            '}']))
        (production / 'Features/X/JeXController.cs').write_text('\n'.join([
            '[ApiController]',
            '[Route("JellyfinEnhanced")]',
            'public partial class JeXController : JeControllerBase',
            '{',
            '    [HttpGet("x/items/{id}")]',
            '    [Authorize]',
            '    public IActionResult GetXItem(string id) => Ok();',
            '}']))
        (production / 'Features/X/JeXController.Admin.cs').write_text('\n'.join([
            'public partial class JeXController',
            '{',
            '    [HttpDelete("admin/x/{id}")]',
            '    public IActionResult DeleteX(string id) => Ok();',
            '}']))
        # Not a controller: an [HttpGet] in a comment, as in SpoilerBlurImageFilter.cs, stays out.
        (production / 'Features/X/XImageFilter.cs').write_text('\n'.join([
            '// Runs for the native [HttpGet] image endpoints.',
            'public sealed class XImageFilter { }']))
        generator.ROOT = self.output
        generator.PRODUCTION = production
        routes = json.loads(generator.inventory())['routes']
        plugin = 'Jellyfin.Plugin.JellyfinEnhanced/'
        self.assertEqual([('PostEvent', '/JellyfinEnhanced/feature/event', plugin + 'Controllers/Feature.cs'),
                          ('GetStatus', '/JellyfinEnhanced/status', plugin + 'Controllers/Feature.cs'),
                          ('DeleteX', '/JellyfinEnhanced/admin/x/{id}', plugin + 'Features/X/JeXController.Admin.cs'),
                          ('GetXItem', '/JellyfinEnhanced/x/items/{id}', plugin + 'Features/X/JeXController.cs')],
            [(route['method'], route['path'], route['file']) for route in routes])
        self.assertEqual(['Authorize'], next(route for route in routes if route['method'] == 'GetXItem')['following_attributes'])

    def test_inventory_drift_inherited_from_base_only_warns(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location('je_inventory', ROOT / 'tests/inventory/generate.py')
        generator = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(generator)
        # Base stale, change touches nothing the inventory covers.
        self.assertTrue(generator.inherited_drift('new', 'old', 'new', 'old'))
        # Base current: any staleness is the change's own.
        self.assertFalse(generator.inherited_drift('new', 'old', 'old', 'old'))
        # Base stale, and the change adds more drift on top.
        self.assertFalse(generator.inherited_drift('newer', 'old', 'new', 'old'))
        # Base stale, and the change commits a different (still wrong) inventory.
        self.assertFalse(generator.inherited_drift('new', 'edited', 'new', 'old'))

    def test_host_network_scan_tolerates_a_network_removed_after_listing(self):
        import importlib.util
        from types import SimpleNamespace
        spec = importlib.util.spec_from_file_location('je_host_run', ROOT / 'tests/host/run.py')
        host = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(host)
        calls = []
        networks = {'used': '10.253.0.0/28', 'other': '172.17.0.0/16'}

        def docker(args, **_):
            args = list(args)
            calls.append(args[1:])
            if args[1:3] == ['network', 'ls']:
                return SimpleNamespace(returncode=0, stdout='used\ngone\nother\n')
            if args[1:3] == ['network', 'inspect']:
                ids = args[3:]
                if 'gone' in ids:
                    return SimpleNamespace(returncode=1, stdout='Error response from daemon: network gone not found')
                return SimpleNamespace(returncode=0, stdout=json.dumps([{'IPAM': {'Config': [{'Subnet': networks[i]}]}} for i in ids]))
            if args[1:3] == ['network', 'create']:
                return SimpleNamespace(returncode=0, stdout='created')
            raise AssertionError(f'unexpected docker call {args}')

        host.subprocess = SimpleNamespace(run=docker, PIPE=subprocess.PIPE, STDOUT=subprocess.STDOUT)
        self.assertEqual('10.253.0.16/28', str(host.create_network('je-regression-test')))
        self.assertTrue(all(len(call) <= 3 for call in calls if call[:2] == ['network', 'inspect']), calls)


if __name__ == '__main__':
    unittest.main()
