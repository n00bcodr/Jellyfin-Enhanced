"""scripts/restructure-gates.sh quick overlaps its steps: it must never pass on a tree or a build that no test has seen."""
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

import limited

ROOT = Path(__file__).resolve().parents[3]
LATE, EARLY = 'tests/frontend/features/a/a.test.mjs', 'tests/frontend/guards/g.test.mjs'

# A client build of one file (js/a.js is the upper-case text of client/src/a.ts and docs/more.txt) that first waits until everything
# in $WAIT has run, and a stand-in for the suite's runner that loads the test files after what the driver asks to be preloaded.
BUILD = '''for name in $WAIT; do until grep -q "$name" .git/ran; do sleep 0.01; done; done
if grep -q "type error" client/src/a.ts; then echo "Client build failed: client/src/a.ts(1,1): error TS2322" >&2; exit 1; fi
cat client/src/a.ts docs/more.txt | tr a-z A-Z > .git/made
cmp -s .git/made js/a.js && exit 0
cp .git/made js/a.js
echo "{\\"outputs\\":{\\"js/a.js\\":\\"$(sha256sum < js/a.js | cut -d' ' -f1)\\"}}" > client/generated-manifest.json
'''
RUNNER = '''
import { appendFileSync } from 'node:fs'; import { resolve } from 'node:path';
const args = process.argv.slice(2), to = args.filter(a => a.startsWith('--test-reporter-destination=')).at(-1).split('=')[1];
await import(process.env.JE_TEST_NODE_FLAGS.split('--import=')[1]);
for (const file of args.filter(a => a.endsWith('.test.mjs'))) {
  let result = 'PASS';
  try { await import(resolve(file)); } catch (error) { result = error.message === 'left out' ? 'SKIP' : 'FAIL'; if (result === 'FAIL') { console.log(error.message); process.exitCode = 1; } }
  appendFileSync('.git/ran', `${file}\\n`); appendFileSync(to, `${result} ${file} :: test\\n`);
}
'''
FAST = '''
import os, pathlib, sys
with open('.git/ran', 'a') as log: log.write('dotnet ' + pathlib.Path('js/a.js').read_text().strip() + '\\n')
print('Passed!  - Failed: 0, Skipped: ' + os.environ.get('LEFT_OUT', '0') + ', ' + ' '.join(sys.argv[1:]), file=sys.stderr)
'''
READ = 'import { readFileSync } from "node:fs"; '


class QuickTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temporary = tempfile.TemporaryDirectory(prefix='je-quick-test-')
        cls.addClassCleanup(temporary.cleanup)
        cls.home, cls.base = Path(temporary.name), Path(temporary.name) / 'base'
        files = {'client/src/a.ts': 'one', 'docs/more.txt': '', 'js/a.js': 'ONE', 'client/generated-manifest.json': '{"outputs":{"js/a.js":""}}',
                 'package.json': json.dumps({'scripts': {'client:build': 'sh build.sh', 'contracts:check': 'echo "Stale contract: x" >&2; exit 1'}}),
                 'build.sh': BUILD, 'tests/frontend/run.mjs': RUNNER, 'tests/backend/fast.py': FAST, 'notes.txt': 'notes', '.gitignore': 'node_modules\n',
                 'artifacts/restructure-plan/baselines/npm-failures.txt': 'tests/frontend/known.test.mjs :: test\n',
                 EARLY: READ + 'readFileSync("client/src/a.ts");', LATE: READ + 'console.log("saw " + readFileSync("js/a.js"));'}
        for name, text in files.items():
            (cls.base / name).parent.mkdir(parents=True, exist_ok=True)
            (cls.base / name).write_text(text)
        limited.run('git init -q . && git add -A && git -c user.name=t -c user.email=t@localhost commit -qm base', shell=True, cwd=cls.base, check=True)
        for tool in ('quick.mjs', 'reads.mjs'):
            shutil.copy(ROOT / 'tests/runner' / tool, cls.base / '.git' / tool)

    def tree(self, **files):
        root = Path(tempfile.mkdtemp(dir=self.home)) / 'tree'
        shutil.copytree(self.base, root)
        for name, text in files.items():
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            (root / name).write_text(text)
        if files:
            limited.run('git add -A && git -c user.name=t -c user.email=t@localhost commit -qm tree', shell=True, cwd=root, check=True)
        return root

    def quick(self, root, edit=(), dotnet=(), contracts=False, changed=None, **environment):
        for name, text in dict(edit).items():
            (root / name).write_text(text)
        now = limited.run(['git', 'diff', '--name-only', 'HEAD'], cwd=root, capture_output=True, text=True, check=True).stdout.split()
        plan = {'base': 'HEAD', 'features': ['a'], 'changed': now if changed is None else changed, 'files': [LATE, EARLY], 'specs': [], 'skipped': '',
                'dotnet': list(dotnet), 'contracts': contracts, 'notes': []}
        (root / '.git/plan.json').write_text(json.dumps(plan))
        (root / '.git/ran').write_text('')
        env = limited.environment('JE_', 'NODE_') | environment
        r = limited.run(['node', '.git/quick.mjs', '.git/plan.json'], cwd=root, env=env, capture_output=True, text=True, timeout=300)
        return r.returncode, r.stdout + r.stderr, (root / '.git/ran').read_text().splitlines()

    def test_each_run_tests_the_build_of_the_files_as_they_are(self):
        root = self.tree()
        code, out, ran = self.quick(root, {'client/src/a.ts': 'two'}, ['A.'])
        self.assertEqual(0, code, out)
        self.assertIn('saw TWO', out)
        self.assertIn('QUICK: node 2 passed, 0 failed', out)
        self.assertEqual({EARLY, LATE, 'dotnet TWO'}, set(ran))
        # The build seems to have nothing to do, so everything starts at once, before the build ends. Here that is wrong (it reads
        # a file under docs/): what saw the old output runs again and only that counts.
        code, out, ran = self.quick(root, {'docs/more.txt': ' more'}, ['A.'], WAIT=f'dotnet {LATE}')
        self.assertEqual((0, 2), (code, ran.count(LATE)), out)
        self.assertLess(ran.index('dotnet TWO'), ran.index('dotnet TWO MORE'))
        self.assertIn('saw TWO MORE', out)
        self.assertNotIn('saw TWO\n', out)

    def test_a_test_that_read_an_output_before_the_build_wrote_it_runs_again(self):
        root = self.tree(**{EARLY: READ + 'console.log("guard saw " + readFileSync("js/a.js"));'})
        code, out, ran = self.quick(root, {'client/src/a.ts': 'two'}, WAIT=EARLY)
        self.assertEqual((0, 2), (code, ran.count(EARLY)), out)
        self.assertIn('running them again', out)
        self.assertIn('guard saw TWO', out)
        self.assertNotIn('guard saw ONE', out)

    def test_an_edit_while_it_runs_is_not_a_pass(self):
        for by, file in (('a test', EARLY), ('a late test', LATE)):
            with self.subTest(by):
                root = self.tree(**{file: 'import { writeFileSync } from "node:fs"; writeFileSync("notes.txt", "edited");'})
                code, out, _ = self.quick(root)
                self.assertEqual(1, code, out)
                self.assertRegex(out, r'changed while quick ran.*\n  notes\.txt')
        code, out, _ = self.quick(self.tree(), {'client/src/a.ts': 'two'}, changed=[])   # after the selection, before the run
        self.assertEqual(1, code, out)
        self.assertRegex(out, r'changed while quick ran.*\n  client/src/a\.ts')

    def test_failures_are_named_and_a_broken_build_is_never_tested(self):
        fails = 'throw new Error("✖ why it failed");'
        root = self.tree(**{EARLY: fails})
        code, out, _ = self.quick(root)
        self.assertEqual(1, code)
        self.assertIn('✖ why it failed', out)
        self.assertIn('QUICK: node 1 passed, 1 failed', out)
        self.assertIn(f'QUICK: failing test(s) not in artifacts/restructure-plan/baselines/npm-failures.txt:\n  {EARLY} :: test', out)
        (root / 'artifacts/restructure-plan/baselines/npm-failures.txt').write_text(f'{EARLY} :: test\n')
        self.assertEqual(0, self.quick(root)[0])
        code, out, ran = self.quick(root, {'client/src/a.ts': 'type error'}, ['A.'])
        self.assertEqual((1, [EARLY]), (code, ran), out)
        self.assertIn('Client build failed: client/src/a.ts(1,1): error TS2322', out)
        self.assertRegex(out, r'not run, because they test the built client: 1 node test files, the dotnet tests')

    def test_the_last_line_of_a_pass_says_what_did_not_run(self):
        self.assertRegex(self.quick(self.tree(), dotnet=['A.'])[1].splitlines()[-1], r'^QUICK: passed in [\d.]+ s \([^()]*\)$')
        root = self.tree(**{EARLY: 'throw new Error("left out");', LATE: 'throw new Error("known");'})
        (root / 'artifacts/restructure-plan/baselines/npm-failures.txt').write_text(f'{LATE} :: test\n')
        for environment, says in (({'JE_QUICK_DOTNET': '0'}, r'dotnet tests skipped \(JE_QUICK_DOTNET=0\), 1 skipped node test'),
                                  ({'LEFT_OUT': '2'}, '1 skipped node test, 2 skipped dotnet tests')):
            with self.subTest(**environment):
                code, out, _ = self.quick(root, dotnet=['A.'], **environment)
                self.assertEqual(0, code, out)
                self.assertRegex(out.splitlines()[-1], rf'^QUICK: passed in [\d.]+ s \([^()]*\); not run: {says}; 1 known failure$')

    def test_a_runner_that_ends_without_naming_a_failure_fails(self):
        code, out, _ = self.quick(self.tree(**{EARLY: 'process.exit(3);'}))
        self.assertEqual(1, code, out)
        self.assertRegex(out, 'node wrote no results|named no failing test')

    def test_the_recorder_sees_every_way_to_read_and_changes_nothing(self):
        root = self.tree()
        (root / 'reads.test.mjs').write_text('''import childProcess, { execFile, execFileSync } from 'node:child_process'; import fs, { readFileSync, realpathSync } from 'node:fs';
import { opendir, readFile } from 'node:fs/promises'; import { createRequire } from 'node:module'; import { promisify } from 'node:util'; import { Worker } from 'node:worker_threads';
import './imported.mjs'; import assert from 'node:assert';
createRequire(import.meta.url)('./required.cjs'); readFileSync('sync'); await readFile('promise'); await promisify(fs.readFile)('promisified'); fs.existsSync('absent');
await (await opendir('listed')).close(); await fs.createReadStream('stream').toArray(); assert.equal(await promisify(fs.exists)('sync'), true);
assert.equal((await promisify(execFile)('echo', ['promisified'])).stdout, 'promisified\\n'); assert.equal(String(execFileSync('printf', ['sync'])), 'sync');
assert.equal(typeof realpathSync.native, 'function'); new Worker('', { eval: true });''')
        for name in ('imported.mjs', 'required.cjs', 'sync', 'promise', 'promisified', 'stream'):
            (root / name).write_text('')
        (root / 'listed').mkdir()
        r = limited.run(['node', '--import', str(root / '.git/reads.mjs'), 'reads.test.mjs'], cwd=root, env={**os.environ, 'JE_READS': 'log'}, capture_output=True, text=True)
        self.assertEqual((0, ''), (r.returncode, r.stderr))
        wanted = {f'r {name}' for name in ('reads.test.mjs', 'imported.mjs', 'required.cjs', 'sync', 'promise', 'promisified', 'absent', 'stream')}
        self.assertEqual(set(), (wanted | {'l listed', 's echo', 's printf', 's a worker thread'}) - set((root / 'log').read_text().splitlines()))

    def test_the_affected_map_is_asked_about_the_new_build_and_only_adds(self):
        more, spec = 'tests/frontend/features/b/b.test.mjs', 'tests/browser/b.spec.cjs'
        select = '''import json, pathlib
print(json.dumps({'all': None, 'recorded': ['frontend'], 'suites': {'browser': ['%s'], 'frontend': ['%s'] if pathlib.Path('js/a.js').read_text() == 'TWO' else []}}))'''
        root = self.tree(**{'tests/runner/affected.py': select % (spec, more), more: 'console.log("b ran");', 'node_modules/.cache/je-affected/map.json': '{}'})
        code, out, ran = self.quick(root, {'client/src/a.ts': 'two'})
        self.assertEqual((0, sorted([EARLY, LATE, more])), (code, sorted(ran)), out)
        self.assertIn('== QUICK: 3 node test files', out)
        self.assertNotIn('Playwright', out)      # the map holds no trace of that suite, so it says nothing about it

    def test_stale_contracts_fail_and_the_dotnet_part_can_be_left_out(self):
        root = self.tree()
        code, out, _ = self.quick(root, dotnet=['A.'], contracts=True)
        self.assertEqual(1, code, out)
        self.assertIn('Stale contract: x', out)
        code, out, ran = self.quick(root, dotnet=['A.'], contracts=True, JE_QUICK_DOTNET='0')
        self.assertEqual((0, sorted([EARLY, LATE])), (code, sorted(ran)), out)
        self.assertIn('== QUICK: dotnet tests skipped (JE_QUICK_DOTNET=0)', out)


class SelectionTests(unittest.TestCase):
    """quick_map plan: the features' tests, and what a changed file calls for besides them."""

    def plan(self, *paths, features=''):
        script = (ROOT / 'scripts/restructure-gates.sh').read_text()
        program = script.split("quick_map() { python3 - \"$@\" <<'PY'\n", 1)[1].split('\nPY\n', 1)[0]
        r = limited.run([sys.executable, '-', 'plan', 'HEAD', features, *paths], input=program, cwd=ROOT, capture_output=True, text=True, check=True)
        return json.loads(r.stdout)

    def test_a_changed_test_and_the_tests_beside_a_changed_file_run(self):
        plugin = 'Jellyfin.Plugin.JellyfinEnhanced'
        changed = ['client/src/features/hidden-content/x.ts', 'tests/client-build/tag-data.test.mjs', 'tests/backend/Shared/UrlPolicyTests.cs',
                   f'{plugin}/Shared/SpoilerGuard/New.cs', 'tests/browser/a.spec.cjs']
        plan = self.plan(*changed)
        self.assertEqual((['hidden-content', 'platform'], changed), (plan['features'], plan['changed']))
        for name in ('tests/client-build/tag-data.test.mjs', 'tests/frontend/architecture/feature-boundaries.test.mjs', 'tests/frontend/features/hidden-content/'):
            self.assertTrue(any(f.startswith(name) for f in plan['files']), name)
        self.assertLessEqual({'JE.Tests.Architecture.', 'JE.Tests.Features.HiddenContent.', 'JE.Tests.Features.SpoilerGuard.'}, set(plan['dotnet']))
        self.assertTrue(any(name.endswith('.UrlPolicyTests.') for name in plan['dotnet']), plan['dotnet'])
        self.assertIn('npm run test:browser', ' '.join(plan['notes']))
        self.assertFalse(plan['contracts'])

    def test_dotnet_runs_for_a_changed_source_and_contracts_for_one_they_are_made_from(self):
        self.assertEqual([], self.plan('client/src/core/api/retry.ts')['dotnet'])
        plan = self.plan('Jellyfin.Plugin.JellyfinEnhanced/Transport/BootstrapResponse.cs', features='seerr')
        self.assertEqual((['seerr'], ['JE.Tests.Architecture.', 'JE.Tests.Features.Seerr.'], True), (plan['features'], plan['dotnet'], plan['contracts']))


if __name__ == '__main__':
    unittest.main()
