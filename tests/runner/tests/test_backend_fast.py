"""tests/backend/fast.py must never run stale code, lose a test, or run two `Plugin singleton` classes in one process."""
import importlib.util
import json
import os
import re
import shutil
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from collections import Counter
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import limited

ROOT = Path(__file__).resolve().parents[3]
BACKEND = ROOT / 'tests/backend'


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


with mock.patch.object(sys, 'path', [str(BACKEND), *sys.path]):
    fast = load('fast', BACKEND / 'fast.py')
    import fast_build


class BuildTests(unittest.TestCase):
    """fast_build.ensure() on a tree of a few files; the compiler is replaced by one that copies its inputs."""

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve() / 'repo'
        tools = self.root.parent / 'tools'
        for tool in ('dotnet', 'node'):
            self.write(tools / tool, tool).chmod(0o755)
        self.write(tools / 'sdk/10.0.1/.version', 'one')
        home = self.root.parent / 'home'
        environment = mock.patch.dict(os.environ, {'PATH': str(tools), 'HOME': str(home), 'XDG_CACHE_HOME': ''})
        environment.start()
        self.addCleanup(environment.stop)
        disk = mock.patch.object(shutil, 'disk_usage', lambda path: SimpleNamespace(free=1 << 40))
        disk.start()
        self.addCleanup(disk.stop)
        self.tools, self.home = tools, home
        self.package = self.write(self.root.parent / 'packages/Moq.dll', 'moq')
        for file, text in {'Jellyfin.Plugin.JellyfinEnhanced/A.cs': 'plugin 1', 'Jellyfin.Plugin.JellyfinEnhanced/js/a.js': 'asset 1', 'tests/backend/ATests.cs': 'test 1',
                           'tests/backend/packages.jf12.lock.json': '{}', 'scripts/pack-embedded.mjs': 'pack', 'scripts/old-scripts.mjs': 'old'}.items():
            self.write(self.root / file, text)
        for folder in ('tests/fixtures', 'images/mdblist-logos'):
            (self.root / folder).mkdir(parents=True)
        shutil.copy2(BACKEND / 'fast_build.py', self.root / 'tests/backend/fast_build.py')
        self.steps, self.failing, self.during = [], False, None
        self.use(self.root)

    def use(self, root):
        """From here on the test is about the checkout in this folder."""
        self.root, plugin, tests = root, root / 'Jellyfin.Plugin.JellyfinEnhanced', root / 'tests/backend'
        self.plugin, self.asset, self.test, self.lockfile = plugin / 'A.cs', plugin / 'js/a.js', tests / 'ATests.cs', tests / 'packages.jf12.lock.json'
        self.b = load('fast_build_under_test', tests / 'fast_build.py')
        self.b.full_build = lambda projects=None: self.compile('tests' if projects == ['tests/backend'] else 'full')
        self.b.quick_build = lambda changed, owned, dirty: self.compile('quick', dirty)
        self.b.precompile = lambda say: self.steps.append('precompile')
        self.b.list_tests = lambda: [{'name': 'ATests', 'alone': False, 'tests': ['ATests.One']}]
        self.b.packed_assets = lambda: {os.path.relpath(self.asset, self.root)}
        self.b.lists_every_source = lambda inputs: False
        self.b.compose = self.compose
        self.b.compile_inputs = lambda inputs: ({p: [] for p in self.b.PROJECTS}, {str(self.package): self.b.stamp(self.package)})

    @staticmethod
    def write(path, text):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        return path

    def compile(self, how, dirty=()):
        self.steps.append(how + ''.join(f' +{d}' for d in dirty))
        built = self.plugin.read_text() + self.asset.read_text() + self.test.read_text()
        if self.during:
            self.during.pop()()
        if self.failing:
            raise self.b.BuildError('does not compile')
        self.write(self.b.BIN / 'JE.Tests.dll', built)
        if how == 'full':
            self.write(self.b.OUT / 'obj/JE.Tests/release/je-compile.rsp', f'/out:{self.b.OUT}/a.dll\n/keyfile:"{self.root}"\n/analyzer:{self.root}-2/b.dll\n')
            shutil.copy2(self.package, self.b.BIN / 'Moq.dll')
        if how != 'tests':
            for folder in (self.b.BIN, self.b.OUT / 'obj/JellyfinEnhanced/release'):
                self.write(folder / 'Jellyfin.Plugin.JellyfinEnhanced.dll', self.plugin.read_text())

    def compose(self):
        shutil.rmtree(self.b.RUN, ignore_errors=True)
        shutil.copytree(self.b.BIN, self.b.RUN)
        return {'native': 'precompile' in self.steps, 'run': self.b.output_stamp(self.b.RUN)}

    def ensure(self, **options):
        """-> what was built; the output must be made from the sources as they are now."""
        self.steps.clear()
        _, lock, _ = self.b.ensure(**{'whole': False} | options)
        lock.close()
        self.assertEqual(self.plugin.read_text() + self.asset.read_text() + self.test.read_text(), (self.b.RUN / 'JE.Tests.dll').read_text())
        return list(self.steps)

    def edit(self, path, text):
        """A change that neither size nor time gives away."""
        before = os.stat(path)
        self.assertEqual(before.st_size, len(text))
        path.write_text(text)
        os.utime(path, ns=(before.st_atime_ns, before.st_mtime_ns))

    def test_what_the_build_starts_can_be_found_by_the_marks_of_a_full_run(self):
        with mock.patch.dict(os.environ, {'JE_TEST_RUN': 'one', 'JE_TEST_SUITE': 'backend', 'JE_OTHER': 'x'}):
            self.assertEqual({'JE_TEST_RUN': 'one', 'JE_TEST_SUITE': 'backend'}, {k: v for k, v in self.b.environment().items() if k.startswith('JE_')})

    def test_builds_once_and_then_only_what_changed(self):
        self.assertEqual(['full'], self.ensure())
        self.assertEqual([], self.ensure())
        for path, text in ((self.test, 'test 2'), (self.plugin, 'plugin 2'), (self.asset, 'asset 2')):
            self.edit(path, text)
            self.assertEqual(['quick'], self.ensure())
            self.assertEqual([], self.ensure())
        self.assertEqual(['full'], self.ensure(rebuild=True))

    def test_everything_that_is_not_an_edited_source_file_is_a_full_build(self):
        self.ensure()
        r, p = self.root, self.root / 'Jellyfin.Plugin.JellyfinEnhanced'
        for path in (p / 'New.cs', p / 'Deep/er/New.cs', p / 'js/new.js', r / 'Directory.Build.props', r / 'tests/Directory.Build.targets',
                     r.parent / 'Directory.Build.props', r / 'tests/.editorconfig', r / 'global.json', r / 'nuget.config', self.home / '.nuget/NuGet/NuGet.Config',
                     self.tools / 'sdk/10.0.2/.version', self.tools / 'shared/Microsoft.NETCore.App/10.0.9/Microsoft.NETCore.App.deps.json'):
            with self.subTest(path=path):
                self.write(path, 'a')
                self.assertEqual(['full'], self.ensure(), 'added')
                self.write(path, 'bb')
                self.assertIn(self.ensure(), (['full'], ['quick']) if path.suffix in ('.cs', '.js') and path.name != 'global.json' and 'shared' not in str(path) else (['full'],), 'changed')
                path.unlink()
                self.assertEqual(['full'], self.ensure(), 'removed')
        for path, text in ((self.lockfile, '[]'), (r / 'scripts/pack-embedded.mjs', 'PACK'), (r / 'scripts/old-scripts.mjs', 'OLD'), (r / 'tests/backend/fast_build.py', (r / 'tests/backend/fast_build.py').read_text().swapcase())):
            with self.subTest(path=path):
                self.edit(path, text)
                self.assertEqual(['full'], self.ensure())
        for tool in ('dotnet', 'node'):
            with self.subTest(tool=tool):
                (self.tools / tool).write_text('another version')
                self.assertEqual(['full'], self.ensure())
        self.write(self.package, 'another moq')
        self.assertEqual(['full'], self.ensure(), 'a referenced package file changed')

    def test_test_files_that_come_and_go_do_not_compile_the_plugin_again(self):
        self.ensure()
        new, fixture = self.root / 'tests/backend/Deep/NewTests.cs', self.root / 'tests/fixtures/new.json'
        for path in (new, fixture):
            self.write(path, 'a')
            self.assertEqual(['tests'], self.ensure(), 'added')
            self.assertEqual([], self.ensure())
        self.edit(self.test, 'test 2')
        new.unlink()
        self.assertEqual(['tests'], self.ensure(), 'removed, and another one edited')
        self.write(new, 'does not compile')
        self.failing = True
        for _ in range(2):
            with self.assertRaises(self.b.BuildError):
                self.ensure()
            self.assertEqual(['tests'], self.steps)
        self.failing = False
        self.write(new, 'compiles')
        self.assertEqual(['tests'], self.ensure())
        self.assertEqual([], self.ensure())
        fixture.unlink()
        self.during = [lambda: self.edit(self.test, 'test 3')]
        self.assertEqual(['tests', 'tests'], self.ensure(), 'an edit during the build')

    def test_the_plugin_is_compiled_again_with_new_test_files_when_it_may_have_changed(self):
        new = self.root / 'tests/backend/NewTests.cs'
        made = self.b.OUT / 'obj/JellyfinEnhanced/release/Jellyfin.Plugin.JellyfinEnhanced.dll'

        def failed(path, text):
            self.edit(path, text)
            self.failing = True
            with self.assertRaises(self.b.BuildError):
                self.ensure()
            self.failing = False

        def failed_with_new_tests():
            self.write(new, 'a')
            failed(self.test, 'test 2')
            self.assertEqual(['tests'], self.steps)

        def killed_with_new_tests():
            failed_with_new_tests()
            (self.b.BIN / 'JE.Tests.dll').unlink()

        for what, change in {
                'the plugin was edited': lambda: self.edit(self.plugin, 'plugin 2'),
                'an asset was edited': lambda: self.edit(self.asset, 'asset 2'),
                'the lock file was edited': lambda: self.edit(self.lockfile, '[]'),
                'the package was edited': lambda: self.write(self.package, 'another moq'),
                'its last compilation failed': lambda: failed(self.plugin, 'plugin 2'),
                'and was taken back': lambda: (failed(self.plugin, 'plugin 2'), self.edit(self.plugin, 'plugin 1')),
                'edited after the new tests failed': lambda: (failed_with_new_tests(), self.edit(self.plugin, 'plugin 2')),
                'the build of the new tests was killed': killed_with_new_tests,
                'its assembly is another one': lambda: self.edit(self.b.BIN / made.name, 'plugin 0'),
                'the one MSBuild would copy is another one': lambda: self.edit(made, 'plugin 0'),
                'or gone': made.unlink}.items():
            with self.subTest(what=what):
                for path, text in ((self.plugin, 'plugin 1'), (self.asset, 'asset 1'), (self.test, 'test 1'), (self.lockfile, '{}'), (self.package, 'moq')):
                    self.write(path, text)
                new.unlink(missing_ok=True)
                self.ensure(rebuild=True)
                change()
                self.write(new, 'b')
                self.assertEqual(['full'], self.ensure())
                self.assertEqual([], self.ensure())

    def test_an_output_that_is_not_what_the_build_wrote_is_built_again(self):
        self.ensure()
        self.edit(self.b.BIN / 'JE.Tests.dll', 'plugin 0asset 0test 0')
        self.assertEqual(['full'], self.ensure())
        self.edit(self.b.RUN / 'JE.Tests.dll', 'plugin 0asset 0test 0')
        self.assertEqual([], self.ensure(), 'the folder the tests run from is only put together again')
        (self.b.BIN / 'JE.Tests.dll').unlink()
        self.assertEqual(['full'], self.ensure())
        self.b.STATE.write_text('{"inputs"')
        self.assertEqual(['full'], self.ensure())

    def test_a_failed_build_is_repeated_even_when_the_edit_is_taken_back(self):
        self.ensure()
        self.edit(self.asset, 'asset 2')
        self.failing = True
        for expected in ('quick', 'quick +compile +pack'):
            with self.assertRaises(self.b.BuildError):
                self.ensure()
            self.assertEqual([expected], self.steps)
        self.edit(self.asset, 'asset 1')
        self.failing = False
        self.assertEqual(['quick +compile +pack'], self.ensure())
        self.assertEqual([], self.ensure())

    def test_a_failed_full_build_leaves_nothing_to_reuse(self):
        self.failing = True
        for _ in range(2):
            with self.assertRaises(self.b.BuildError):
                self.ensure()
            self.assertEqual(['full'], self.steps)

    def test_an_edit_during_the_build_is_built_again(self):
        self.ensure()
        self.edit(self.test, 'test 2')
        self.during = [lambda: self.edit(self.test, 'test 3')]
        self.assertEqual(['quick', 'quick +compile'], self.ensure())
        self.edit(self.test, 'test 4')
        self.during = [lambda: self.edit(self.test, f'test {len(self.steps)}') for _ in range(9)]
        with self.assertRaises(self.b.BuildError):
            self.ensure()
        self.during = None
        self.assertEqual(['quick +compile'], self.ensure())

    def test_only_a_run_of_the_whole_suite_waits_for_precompiled_assemblies(self):
        self.assertEqual(['full'], self.ensure())
        self.assertEqual(['precompile'], self.ensure(whole=True))
        self.assertEqual([], self.ensure(whole=True))
        self.edit(self.test, 'test 2')
        self.assertEqual(['quick', 'precompile'], self.ensure(whole=True))

    def test_the_packages_are_precompiled_once_for_every_checkout_and_ours_never(self):
        crossgen = self.write(self.root.parent / 'crossgen/crossgen2', '#!/bin/sh\nPATH=/usr/bin:/bin\n(echo ahead; cat "$1") > "${2#-o:}"\n')
        crossgen.chmod(0o755)
        for name in ('NETCore', 'AspNetCore'):
            self.write(self.tools / f'shared/Microsoft.{name}.App/10.0.9/{name}.dll', name)
        said = []

        def checkout(name, version, package='moq'):
            path = self.root.parent / name / 'tests/backend/fast_build.py'
            path.parent.mkdir(parents=True)
            shutil.copy2(BACKEND / 'fast_build.py', path)
            b = load(f'fast_build_{name}', path)
            self.write(b.OUT / 'obj/JE.Tests/release/je-compile.crossgen', str(crossgen.parent))
            ours = {'JE.Tests.dll': f'tests {version}', 'Jellyfin.Plugin.JellyfinEnhanced.dll': f'plugin {version}', 'testhost.dll': 'never loaded'}
            for dll, text in {**ours, 'Moq.dll': package}.items():
                self.write(b.BIN / dll, text)

            def run(ready, moq, why=None):
                self.assertEqual(ready, b.compose()['native'], why)
                self.assertEqual({**ours, 'Moq.dll': moq}, {f.name: f.read_text() for f in b.RUN.iterdir()}, why)
            return b, run

        one, run_one = checkout('one', 1)
        run_one(False, 'moq')
        one.precompile(said.append)
        run_one(True, 'ahead\nmoq')
        self.assertEqual(['precompiling 1 assemblies of packages (once per version)'], said)
        two, run_two = checkout('two', 2)
        run_two(True, 'ahead\nmoq', 'the packages of the other checkout')
        two.precompile(said.append)
        self.assertEqual(1, len(said))
        self.assertEqual(['Moq'], [f.name.split('.')[0] for f in one.PACKAGES.iterdir()], 'nothing of the project is shared')

        # A week later: what a checkout runs on stays, what none does goes.
        old = self.write(one.PACKAGES / 'Moq.of-an-older-version.dll', 'old')
        one.precompile(said.append)
        self.assertTrue(old.exists())
        def a_week_later(b):
            with mock.patch.object(b, 'time', SimpleNamespace(time=lambda later=b.time.time() + 8 * 24 * 3600: later)):
                b.precompile(said.append)
        a_week_later(one)
        self.assertEqual([False, 1], [old.exists(), len(list(one.PACKAGES.iterdir()))])
        run_one(True, 'ahead\nmoq')
        a_week_later(checkout('newer', 4, 'a newer moq')[0])
        self.assertRegex(said.pop(), 'precompiling 1 ')
        run_one(True, 'ahead\nmoq', 'another checkout runs on another version')
        three, run_three = checkout('three', 3)
        shutil.rmtree(one.RUN)
        shutil.rmtree(two.RUN)
        a_week_later(three)
        run_three(True, 'ahead\nmoq', 'no checkout runs on the copy, but this one is about to')

        def another_disk(source, target, link=os.link):
            if Path(source).parent == one.PACKAGES:
                raise OSError('another disk')
            link(source, target)
        copy, = one.PACKAGES.iterdir()
        os.utime(copy, (0, 0))
        with mock.patch.object(os, 'link', another_disk):
            run_one(True, 'ahead\nmoq', 'copied where no link can be made')
        self.assertGreater(copy.stat().st_mtime, 0, 'where no link shows that it is in use, its time does')

        def only_to_read(path, *times, utime=os.utime, **more):
            if Path(path).parent == one.PACKAGES:
                raise PermissionError(path)
            utime(path, *times, **more)
        with mock.patch.object(os, 'link', another_disk), mock.patch.object(os, 'utime', only_to_read):
            run_one(True, 'ahead\nmoq', "somebody else's copy, on another disk")
        lock = one.RUNTIMES / 'lock'
        lock.unlink()
        lock.mkdir()
        one.precompile(said.append)
        self.assertEqual(1, len(said), 'nothing is slower where the lock cannot be written and every copy is there')
        lock.rmdir()
        copy.unlink()
        for name, value in (('disk_usage', SimpleNamespace(free=1 << 20)), ('access', False)):
            with mock.patch.object(shutil if name == 'disk_usage' else os, name, lambda *_: value):
                one.precompile(said.append)
            self.assertRegex(said.pop(), 'slower')
            self.assertFalse(copy.exists())
        shutil.rmtree(one.PACKAGES)
        self.write(one.PACKAGES, 'not a folder')
        self.assertEqual(1, len(said))
        one.precompile(said.append)
        run_one(False, 'moq', 'the packages as they are')
        self.assertRegex(said[-1], 'slower')

    def test_a_whole_run_that_cannot_keep_the_packages_does_not_try_again_every_time(self):
        self.b.compose = lambda: self.compose() | {'native': False}
        self.assertEqual(['full', 'precompile'], self.ensure(whole=True))
        self.assertEqual([], self.ensure(whole=True))
        self.edit(self.test, 'test 2')
        self.assertEqual(['quick'], self.ensure())
        self.assertEqual(['precompile'], self.ensure(whole=True))

    def test_the_whole_suite_runs_on_a_copy_of_the_installed_dotnet_made_once_per_version(self):
        crossgen = self.write(self.root.parent / 'crossgen/crossgen2', '#!/bin/sh\nPATH=/usr/bin:/bin\ngrep -q broken "$1" && exit 3\n(echo ahead; cat "$1") > "${2#-o:}"\n')
        crossgen.chmod(0o755)
        self.write(self.b.OUT / 'obj/JE.Tests/release/je-compile.crossgen', str(crossgen.parent))
        core, web = (self.tools / f'shared/Microsoft.{n}.App/10.0.9' for n in ('NETCore', 'AspNetCore'))
        for path in (core / 'Core.dll', core / 'libcoreclr.so', web / 'Web.dll', self.tools / 'host/fxr/10.0.9/libhostfxr.so'):
            self.write(path, path.name)
        said = []
        runtime = lambda build=True: self.b.runtime(said.append, build)
        self.assertEqual('dotnet', runtime(build=False), 'a run of selected tests does not wait for it')
        self.assertEqual([], said)
        first = Path(runtime()).parent
        self.assertEqual({'dotnet': 'dotnet', 'host/fxr/10.0.9/libhostfxr.so': 'libhostfxr.so', 'shared/Microsoft.NETCore.App/10.0.9/Core.dll': 'ahead\nCore.dll',
                          'shared/Microsoft.NETCore.App/10.0.9/libcoreclr.so': 'libcoreclr.so', 'shared/Microsoft.AspNetCore.App/10.0.9/Web.dll': 'ahead\nWeb.dll'},
                         {str(f.relative_to(first)): f.read_text() for f in first.rglob('*') if f.is_file()})
        self.assertEqual([str(first / 'dotnet')] * 2, [runtime(), runtime(build=False)])
        self.assertEqual(1, len(said))
        self.write(core / 'Core.dll', 'broken Core')
        with self.assertRaisesRegex(self.b.BuildError, 'Core.dll'):
            runtime()
        self.assertEqual('dotnet', runtime(build=False), 'nothing is left of a copy that was not finished')
        os.utime(first, (0, 0))
        for folder in (self.b.PACKAGES, self.b.BUILDS):
            folder.mkdir()
            os.utime(folder, (0, 0))
        self.write(core / 'Core.dll', 'another Core')
        second = Path(runtime()).parent
        self.assertEqual('ahead\nanother Core', (second / 'shared/Microsoft.NETCore.App/10.0.9/Core.dll').read_text())
        self.assertFalse(first.exists(), 'a copy nobody used for a week goes when another is made')
        self.assertTrue(self.b.PACKAGES.exists() and self.b.BUILDS.exists(), 'what is in these is looked after one by one')
        shutil.rmtree(self.b.RUNTIMES)
        with mock.patch.object(shutil, 'disk_usage', lambda path: SimpleNamespace(free=1 << 20)):
            self.assertEqual('dotnet', runtime(), 'no room for a copy')
        shutil.rmtree(self.b.RUNTIMES)
        self.write(self.b.RUNTIMES, 'not a folder')
        self.assertEqual('dotnet', runtime())
        self.assertIn('installed .NET', said[-1])

    def another_checkout(self, name, **contents):
        """A new checkout beside this one, with these contents, and no build of its own."""
        root = self.root.parent / name
        shutil.copytree(self.root, root, ignore=shutil.ignore_patterns('artifacts'), copy_function=shutil.copy)
        self.use(root)
        for file, text in contents.items():
            self.write(getattr(self, file), text)

    def test_a_checkout_without_a_build_begins_with_the_nearest_of_another_one(self):
        os.symlink(shutil.which('cp', path=os.defpath), self.tools / 'cp')
        self.assertEqual(['full'], self.ensure())
        kept = self.b.BUILDS
        self.another_checkout('same')
        self.assertEqual([], self.ensure())
        paths = f'/out:{self.b.OUT}/a.dll\n/keyfile:"{self.root}"\n/analyzer:{self.root.parent}/repo-2/b.dll\n'
        self.assertEqual(paths, (self.b.OUT / 'obj/JE.Tests/release/je-compile.rsp').read_text())
        self.assertEqual([], self.ensure())
        for name, contents, steps in (('test', {'test': 'test 2'}, ['quick']), ('both', {'test': 'test 2', 'plugin': 'plugin 2'}, ['quick']), ('asset', {'asset': 'asset 2'}, ['quick']),
                                      ('again', {'asset': 'asset 1', 'plugin': 'plugin 2'}, []), ('lock', {'lockfile': '[]'}, ['full']), ('lock-again', {}, [])):
            with self.subTest(name=name):
                self.another_checkout(name, **contents)
                self.assertEqual(steps, self.ensure())
                self.assertEqual([], self.ensure())
        self.another_checkout('another-lock', lockfile='[0]')
        self.during = [lambda: self.assertFalse((self.b.OUT / 'obj').exists(), 'MSBuild begins with nothing')]
        self.assertEqual(['full'], self.ensure())
        for path, steps in (('tests/backend/NewTests.cs', ['tests']), ('Jellyfin.Plugin.JellyfinEnhanced/New.cs', ['full']), ('Directory.Build.props', ['full'])):
            with self.subTest(path=path):
                self.another_checkout(f'with-{Path(path).stem}')
                self.write(self.root / path, 'new')
                self.assertEqual(steps, self.ensure())
        self.edit(self.test, 'test 3')
        self.assertEqual(['quick'], self.ensure(), 'from there on it is a build like any other')
        self.assertEqual(['full'], self.ensure(rebuild=True))
        self.another_checkout('package')
        self.write(self.package, 'another moq')
        self.assertEqual(['full'], self.ensure(), 'a file of a package is not the one of then')
        self.b.KEPT = 2
        self.edit(self.test, 'test 4')
        self.ensure()
        self.assertEqual(2, len(list(kept.iterdir())))
        packages = [os.stat(f).st_ino for f in kept.glob('*/bin/JE.Tests/release/Moq.dll')]
        self.assertEqual([2, 1], [len(packages), len(set(packages))], "the packages' files are there once")
        self.assertNotIn(os.stat(self.b.BIN / 'Moq.dll').st_ino, packages)
        names = os.listdir(kept)
        self.edit(self.test, 'test 5')
        with mock.patch.object(shutil, 'disk_usage', lambda path: SimpleNamespace(free=1 << 30)):
            self.ensure()
        self.assertCountEqual(names, os.listdir(kept), 'a disk that is nearly full gets none')

    def run_compiler(self, compile):
        """A compiler that writes down which files it was given and what is in them; what is public in them is the interface."""
        self.steps.append(compile.assembly.rpartition('.')[2])
        read = ''.join(f'{Path(f).name if os.path.isabs(f) else f}={(self.root / compile.project / f).read_text()};' for f in compile.args if not f.startswith('/') or f.endswith('.cs'))
        if self.during:
            self.during.pop()()
        wrong = ('error CS1002: ; expected' if 'broken' in read else
                 "error CS0246: The type or namespace name 'Odd' could not be found" if 'new Odd()' in read and 'class Odd' not in read else '')
        out, = (Path(a[5:]) for a in compile.args if a.startswith('/out:'))
        interface = [(Path(a[8:]), 'public' + ''.join(re.findall(r'api \d', read))) for a in compile.args if a.startswith('/refout:')]
        for file, text in ((out, read), (out.with_suffix('.pdb'), ''), *interface) if not wrong else ():
            self.write(file, text)
        return SimpleNamespace(communicate=lambda: (wrong, None), returncode=int(bool(wrong)))

    def msbuild(self, projects=None):
        for project, (folder, assembly) in self.b.PROJECTS.items():
            there = sorted((str(f.relative_to(self.root / project)) for f in (self.root / project).rglob('*.cs')), key=str.upper)
            files = [f for f in there if not f.startswith('.') and f != 'Deep/C.cs']
            obj = self.b.OUT / 'obj' / folder / 'release'
            self.write(obj / 'je-compile.tool', '/csc.dll')
            self.write(obj / 'je-compile.rsp', '\n'.join(['/noconfig', f'/out:{obj}/{assembly}.dll', f'/refout:{obj}/refint/{assembly}.dll', *files, f'/reference:{self.package}']) + '\n')
            self.run_compiler(compile := self.b.Compile(project))
            self.write(obj / f'ref/{assembly}.dll', (obj / f'refint/{assembly}.dll').read_text())
            for out in (self.b.BIN, self.b.OUT / f'bin/{folder}/release'):
                out.mkdir(parents=True, exist_ok=True)
                self.b.copy_output(compile, out)
        self.steps[:] = ['MSBuild']

    def use_command_lines(self, root):
        self.use(root)
        b = self.b = load('fast_build_with_command_lines', root / 'tests/backend/fast_build.py')
        b.packed_assets, b.full_build, b.Compile.run = set, self.msbuild, lambda compile: self.run_compiler(compile)

    def test_a_run_of_selected_tests_compiles_only_the_files_they_need(self):
        os.symlink(shutil.which('cp', path=os.defpath), self.tools / 'cp')
        for file, text in {'Runner/FastHost.cs': 'class FastHost { }', 'ATests.cs': 'class ATests { Helper h }', 'Deep/Helper.cs': 'class Helper { }', 'BTests.cs': 'class BTests { }',
                           'CTests.cs': 'class CTests { }', 'Large.cs': f'namespace Far;\nclass LargeTests {{ {"x" * 1500} }}', 'Two.cs': 'class Two { }\nsealed\n  class Odd { }'}.items():
            self.write(self.root / 'tests/backend' / file, text)
        self.write(self.plugin, 'api 1 a')

        def use(root):
            self.use_command_lines(root)
            self.b.ahead = dict
            self.b.list_tests = lambda folder=self.b.BIN: [{'name': name, 'tests': [f'{name}.One']} for name in re.findall(r'class (\w+Tests)', (folder / 'JE.Tests.dll').read_text())]

        def ensure(*patterns):
            """-> (the test files in what the tests would run from, what was compiled for it); every file must be there as it is now"""
            self.steps.clear()
            listed, lock, _ = self.b.ensure(whole=False, patterns=patterns)
            lock.close()
            files = dict(part.split('=', 1) for part in re.split(r';(?=[\w/]+\.cs=|$)', (self.b.RUN / 'JE.Tests.dll').read_text()) if part)
            if len(files) < 7:
                self.assertEqual('namespace Far { }\n', files.pop('Namespaces.cs'), 'the compiler hears of the namespaces that are left out')
            for name, text in files.items():
                self.assertEqual((self.root / 'tests/backend' / name).read_text(), text)
            self.assertEqual(''.join(f'{f.name}={f.read_text()};' for f in sorted(self.plugin.parent.glob('*.cs'))), (self.b.RUN / 'Jellyfin.Plugin.JellyfinEnhanced.dll').read_text())
            self.assertCountEqual([t['name'] for t in listed], re.findall(r'class (\w+Tests)', ''.join(files.values())))
            return ' '.join(Path(f).stem for f in files), list(self.steps)

        def edit(name, text):
            self.write(self.root / 'tests/backend' / name, text)

        everything = 'ATests BTests CTests Helper Large FastHost Two'
        use(self.root)
        self.assertEqual((everything, ['MSBuild']), ensure('ATests'), 'there is no build yet')
        self.assertEqual((everything, []), ensure('ATests'))
        edit('BTests.cs', 'class BTests { 2 }')
        for _ in range(2):
            self.assertEqual(('ATests BTests Helper FastHost', ['Tests']), ensure('ATests'), 'what the class needs, and what changed since the whole build')
            self.assertEqual(('ATests BTests Helper FastHost', []), ensure('ATests'))
            _, used, _ = self.b.ensure(whole=False, patterns=['ATests'])  # the tests of another run use it now
            said, never = [], threading.Timer(20, used.close)
            never.start()
            for patterns, expected in ((['ATests'], []), (['BTests'], ['waiting for another run in this checkout'])):
                self.b.ensure(whole=False, patterns=patterns, say=lambda text: (said.append(text), used.close()))[1].close()
                self.assertEqual((expected, bool(expected)), (said, used.closed), 'only other tests wait until it is not used')
            never.cancel()
            self.assertEqual(('ATests BTests Helper FastHost', []), ensure('BTests'), 'it is there')
            self.assertEqual(('BTests CTests FastHost', ['Tests']), ensure('CTests'))
        self.assertEqual((everything, ['Tests']), ensure(), 'the whole suite is made of every file')
        self.assertEqual((everything, []), ensure('ATests'), 'and so is everything after it')
        edit('BTests.cs', 'class BTests { 3 }')
        self.assertEqual(('ATests BTests Helper FastHost', ['Tests']), ensure('ATests'))
        edit('BTests.cs', 'class BTests { 2 }')
        self.assertEqual((everything, []), ensure('ATests'), 'the change is taken back, and the whole one is still there')
        edit('BTests.cs', 'class BTests { 4 }')
        self.assertEqual((everything, ['Tests', 'Tests']), ensure('ATests', 'nothing has this name'), 'the name could be in any file')

        edit('New/DTests.cs', 'class DTests { Helper h }')
        self.assertEqual(('Helper DTests FastHost', ['Tests']), ensure('DTests'), 'a new file')
        self.assertEqual(('Helper DTests FastHost', []), ensure('DTests', 'T.Helper.'), 'a class without tests, which a quick run asks for too')
        self.assertEqual((everything.replace('FastHost', 'DTests FastHost'), ['Tests']), ensure('DTests', 'nothing has this name'))
        (self.root / 'tests/backend/New/DTests.cs').unlink()
        self.assertEqual(('BTests FastHost', ['Tests']), ensure('BTests'), 'a file less')
        self.assertEqual((everything, ['Tests']), ensure())
        self.write(self.root / 'tests/backend/packages.jf12.lock.json', '[]')
        self.assertEqual((everything, ['MSBuild']), ensure('ATests'), 'the compiler alone would not do')

        self.write(self.root / 'tests/fixtures/a.json', 'one')
        self.assertEqual((everything, ['MSBuild']), ensure('ATests'))
        self.write(self.root / 'tests/fixtures/a.json', 'two')
        self.assertEqual((everything, []), ensure('ATests'), 'the compiler does not read it')

        self.write(self.plugin, 'api 1 b')
        self.assertEqual((everything, ['JellyfinEnhanced']), ensure('ATests'), 'the tests were compiled against the same interface')
        self.write(self.plugin, 'api 2 b')
        self.assertEqual(('ATests Helper FastHost', ['JellyfinEnhanced', 'Tests']), ensure('ATests'), 'against another one')
        self.assertEqual(('CTests FastHost', ['Tests']), ensure('CTests'), 'the plugin is there')
        self.assertEqual((everything, ['Tests']), ensure(), 'and is not compiled again for the whole suite')
        for last in (['ATests'], []):
            self.write(self.plugin.with_name('New.cs'), 'a file that comes')
            self.assertEqual('JellyfinEnhanced', ensure('ATests')[1][0])
            self.plugin.with_name('New.cs').unlink()
            shutil.rmtree(self.b.BUILDS)  # there is no build without the file to go back to
            self.assertEqual('JellyfinEnhanced', ensure(*last)[1][0], 'and goes: it is in what was compiled just now')
        self.write(self.plugin, 'api 3 b')
        edit('BTests.cs', 'class BTests { 3 }')
        self.assertEqual(('ATests BTests Helper FastHost', ['JellyfinEnhanced', 'Tests']), ensure('ATests'))
        self.write(self.plugin, 'broken')
        for _ in range(2):
            with self.assertRaisesRegex(self.b.BuildError, 'Enhanced does not compile'):
                ensure('ATests')
            self.assertEqual(['JellyfinEnhanced'], self.steps)
        self.write(self.plugin, 'api 3 b')
        self.assertEqual(('ATests BTests Helper FastHost', ['JellyfinEnhanced', 'Tests']), ensure('ATests'), 'nobody knows what the last one left')

        edit('ATests.cs', 'class ATests { broken }')
        for _ in range(2):
            with self.assertRaisesRegex(self.b.BuildError, 'CS1002'):
                ensure('ATests')
            self.assertEqual(['Tests'], self.steps, 'all files would not compile either')
        with self.assertRaisesRegex(self.b.BuildError, 'CS1002'):
            ensure('CTests')
        edit('ATests.cs', 'class ATests { new Odd() }')
        self.assertEqual((everything, ['Tests', 'Tests']), ensure('ATests'), 'the file with this name was not found')
        edit('ATests.cs', 'class ATests { Helper h }')
        self.during = [lambda: edit('ATests.cs', 'class ATests { Two t }')]
        self.assertEqual(('ATests FastHost Two', ['Tests', 'Tests']), ensure('ATests'), 'an edit while it is compiled')
        edit('ATests.cs', 'class ATests { LargeTests t }')
        self.assertEqual((everything, ['Tests']), ensure('ATests'), 'nearly all of them')

        self.write(self.plugin, 'api 4 b')
        self.assertEqual(('BTests FastHost', ['JellyfinEnhanced', 'Tests']), ensure('BTests'))
        for name, patterns, expected in (('other', ['BTests'], ('BTests FastHost', ['Tests'])), ('whole', [], (everything, ['Tests']))):
            other = self.root.parent / name
            shutil.copytree(self.root, other, ignore=shutil.ignore_patterns('artifacts'))
            use(other)
            self.assertEqual(expected, ensure(*patterns), 'another checkout begins with the plugin, and knows that the tests are older')
        for kept in list(self.b.BUILDS.iterdir()):  # of two with the same sources, the one with older tests would be the first
            if json.loads((kept / 'state.json').read_text()).get('dirty'):
                os.rename(kept, kept.with_name(f'!{kept.name}'))
        best = self.root.parent / 'best'
        shutil.copytree(self.root, best, ignore=shutil.ignore_patterns('artifacts'))
        use(best)
        self.assertEqual((everything, []), ensure())

        self.write(self.plugin, 'api 5 b')
        ensure()
        use(self.root.parent / 'other')
        self.write(self.plugin, 'api 5 b')

        def no_place(source, target, rename=os.rename):
            if Path(source).parent.name == 'taken':
                raise OSError('no')
            rename(source, target)
        with mock.patch.object(os, 'rename', no_place):
            self.assertEqual((everything, ['MSBuild']), ensure('BTests'), 'its own is gone, and the one of the other checkout did not come')

        edit('BTests.cs', 'class BTests { 5 }')
        self.assertEqual(('BTests FastHost', ['Tests']), ensure('BTests'))
        other = self.root.parent / 'whole-after-some'
        shutil.copytree(self.root, other, ignore=shutil.ignore_patterns('artifacts'))
        use(other)
        self.assertEqual((everything, ['Tests']), ensure(), 'what was made of some files is not kept for others')
        edit('CTests.cs', 'class CTests { new Odd() }')
        self.assertEqual((everything, ['Tests']), ensure())
        edit('Two.cs', 'class Two { }')
        self.assertEqual(('BTests FastHost Two', ['Tests']), ensure('BTests'), 'CTests.cs does not compile any more, and is left out')
        for _ in range(2):
            with self.assertRaisesRegex(self.b.BuildError, "'Odd' could not be found"):
                ensure()

    def test_csharp_files_that_come_and_go_need_only_the_compiler(self):
        """With real command lines, and a compiler that writes down which files it was given and what is in them."""
        plugin, tests = 'Jellyfin.Plugin.JellyfinEnhanced', 'tests/backend'
        for file in ('JellyfinEnhanced.csproj', 'Deep/B.cs', 'Deep/a.cs'):
            self.write(self.root / plugin / file, '<Project />')
        os.symlink(shutil.which('cp', path=os.defpath), self.tools / 'cp')

        def use(root):
            self.use_command_lines(root)
            self.b.list_tests, self.b.compose = list, self.compose

        def ensure():
            self.steps.clear()
            _, lock, _ = self.b.ensure(whole=False)
            lock.close()
            for project, (_, assembly) in self.b.PROJECTS.items():
                files = {str(f.relative_to(self.root / project)): f.read_text() for f in (self.root / project).rglob('*.cs')}
                self.assertEqual(''.join(f'{f}={files[f]};' for f in sorted(files, key=str.upper)), (self.b.RUN / f'{assembly}.dll').read_text())
            return list(self.steps)

        use(self.root)
        self.assertEqual(['MSBuild'], ensure())
        new, more = self.root / plugin / 'Deep/Ab.cs', self.root / tests / 'More/Tests.cs'
        self.write(new, 'new')
        self.assertEqual(['JellyfinEnhanced'], ensure(), 'the plugin has one more')
        self.write(more, 'broken')
        for _ in range(2):
            with self.assertRaisesRegex(self.b.BuildError, 'CS1002'):
                ensure()
            self.assertIn('Tests', self.steps)
        more.unlink()
        self.assertNotIn('MSBuild', ensure(), 'the file that did not compile is gone again')
        self.write(more, 'more')
        new.rename(new.with_name('Ac.cs'))
        self.assertCountEqual(['JellyfinEnhanced', 'Tests'], ensure(), 'one more here, one with another name there')
        self.assertEqual([], ensure())
        other = self.root.parent / 'other'
        shutil.copytree(self.root, other, ignore=shutil.ignore_patterns('artifacts'))
        self.write(other / tests / 'More/Other.cs', 'other')
        (other / tests / 'More/Tests.cs').unlink()
        use(other)
        self.assertEqual(['Tests'], ensure(), 'also in another checkout')
        (other / tests / 'More/Other.cs').unlink()
        self.assertEqual(['Tests'], ensure())
        for file in (f'{plugin}/.hidden/A.cs', f'{plugin}/A b.cs', f'{plugin}/js/b.js', f'{plugin}/A.resx'):
            self.write(self.root / file, 'MSBuild decides what this is')
            self.assertTrue(self.b.load_state()['listed'])
            self.steps.clear()
            self.b.ensure(whole=False)[1].close()
            self.assertEqual(['MSBuild'], self.steps, file)
            (self.root / file).unlink()
            self.b.ensure(whole=False)[1].close()
        self.write(self.root / plugin / 'JellyfinEnhanced.csproj', '<Compile Remove="Deep/C.cs" />')
        self.assertEqual(['MSBuild'], ensure())
        self.write(self.root / plugin / 'Deep/C.cs', 'not compiled')
        self.steps.clear()
        self.b.ensure(whole=False)[1].close()
        self.assertEqual(['MSBuild'], self.steps, 'the project has a rule of its own')

    def test_a_kept_build_that_is_not_whole_or_cannot_be_moved_is_not_used(self):
        os.symlink(shutil.which('cp', path=os.defpath), self.tools / 'cp')
        self.ensure()
        for n, damage in enumerate((
                lambda kept: self.edit(kept / 'bin/JE.Tests/release/JE.Tests.dll', 'plugin 0asset 0test 0'),
                lambda kept: (kept / 'obj/JellyfinEnhanced/release/Jellyfin.Plugin.JellyfinEnhanced.dll').unlink(),
                lambda kept: shutil.rmtree(kept / 'bin'),
                lambda kept: (kept / 'state.json').write_text('{"root"'),
                lambda kept: (kept / 'obj/a.cache').write_bytes(b'\0' + json.loads((kept / 'state.json').read_text())['root'].encode() + b'/a'))):
            with self.subTest(n=n):
                kept, = self.b.BUILDS.iterdir()
                damage(kept)
                self.another_checkout(f'checkout-{n}')
                self.assertEqual(['full'], self.ensure())
                self.assertFalse((self.b.OUT / 'obj/a.cache').exists())
                self.another_checkout(f'checkout-{n}-again')
                self.assertEqual([], self.ensure(), 'the new one is kept in its place')

        own = self.root
        self.another_checkout('ahead', plugin='plugin 3')
        self.assertEqual(['quick'], self.ensure())
        for kept in self.b.BUILDS.glob('*/bin/JE.Tests/release/JE.Tests.dll'):
            if kept.read_text().startswith('plugin 3'):
                kept.write_text('damaged')
        self.use(own)
        self.write(self.plugin, 'plugin 3')
        self.assertEqual(['quick'], self.ensure())
        self.another_checkout('behind')
        self.assertEqual([], self.ensure(), 'the build of the checkout that found the damage is kept instead')
        for kept in list(self.b.BUILDS.iterdir()):
            os.rename(kept, kept.with_suffix('.1.old'))
        self.another_checkout('later')
        self.assertEqual(['full'], self.ensure(), 'what is put aside or not yet finished is not used')

    def test_a_checkout_keeps_its_own_build_when_the_one_of_another_does_not_come(self):
        os.symlink(shutil.which('cp', path=os.defpath), self.tools / 'cp')
        own = self.root
        self.ensure()
        for file, steps in (('Jellyfin.Plugin.JellyfinEnhanced/A.cs', ['quick']), ('tests/fixtures/new.json', ['tests'])):
            self.another_checkout(f'has-{Path(file).stem}')
            self.write(self.root / file, 'plugin 2')
            self.assertEqual(steps, self.ensure())
            other = self.b
            self.use(own)
            before = (own / file).read_text() if (own / file).exists() else None

            def half(sources, target, copy=self.b.copy_tree):
                copy(sources[:1], target)
                raise OSError('taken away at this moment')
            with self.subTest(file=file), mock.patch.object(self.b, 'copy_tree', half):
                self.write(own / file, 'plugin 2')
                self.assertEqual(steps, self.ensure(), 'it goes on with its own')
                self.assertEqual([], self.ensure())
                self.write(own / file, before) if before else (own / file).unlink()
                self.assertEqual(steps, self.ensure(), 'the change is taken back')

            def no_place(source, target, rename=os.rename):
                if Path(source).parent.name == 'taken':
                    raise OSError('no')
                rename(source, target)
            self.write(own / file, 'plugin 2')
            with self.subTest(file=file), mock.patch.object(os, 'rename', no_place):
                self.assertEqual(['full'], self.ensure(), 'its own is gone by then')
                self.assertEqual([], self.ensure())
        self.another_checkout('last')

        def copying(sources, target, copy=self.b.copy_tree):
            other.KEPT = 0
            other.keep(other.load_state()['inputs'], False)
            self.assertTrue(sources[0].exists(), 'none goes while somebody copies one')
            copy(sources, target)
        with mock.patch.object(self.b, 'copy_tree', copying):
            self.assertEqual([], self.ensure())
        with mock.patch.object(shutil, 'rmtree', side_effect=KeyboardInterrupt), self.assertRaises(KeyboardInterrupt):
            other.keep(other.load_state()['inputs'], False)
        self.assertEqual(['.old'], [kept.suffix for kept in other.BUILDS.iterdir() if kept.suffix], 'nobody finds half of one when that is stopped')
        other.keep(other.load_state()['inputs'], False)
        self.assertEqual([], list(other.BUILDS.iterdir()), 'then they go')
        self.use(own)
        self.ensure(rebuild=True)
        self.another_checkout('somebody@computer-1a2b')
        self.assertEqual([], self.ensure(), 'the folder of a checkout on another machine of a run')
        self.another_checkout('with a space')
        self.assertEqual(['full'], self.ensure(), 'its folder has to be quoted on the command lines')

    def test_the_build_of_a_checkout_that_was_moved_or_copied_is_not_taken_for_its_own(self):
        self.ensure()
        moved = self.root.parent / 'moved'
        os.rename(self.root, moved)
        self.use(moved)
        self.assertEqual(['full'], self.ensure(), 'none is kept: the paths in the build are those of the old folder')
        os.symlink(shutil.which('cp', path=os.defpath), self.tools / 'cp')
        self.ensure(rebuild=True)
        copy = self.root.parent / 'copy'
        shutil.copytree(moved, copy)
        self.use(copy)
        self.edit(self.test, 'test 2')
        self.assertEqual(['quick'], self.ensure())
        self.assertIn(f'/out:{copy}/', (self.b.OUT / 'obj/JE.Tests/release/je-compile.rsp').read_text())

    def test_compiler_errors_keep_the_form_that_tools_read(self):
        error = '/repo/tests/backend/A.cs(8,51): error CS0103: The name \'zz\' does not exist in the current context'
        quick = f'{error}\n/repo/B.cs(1,2): warning CS0168: unused\n'
        full = f'  Restored\n{error} [/repo/tests/backend/JE.Tests.csproj]\n{error} [/repo/tests/backend/JE.Tests.csproj::TargetFramework=net10.0]\n'
        self.assertEqual([error, error], [self.b.brief(quick), self.b.brief(full)])
        self.assertEqual('killed', self.b.brief('killed'))

    def test_a_compiler_input_outside_the_hashed_files_stops_the_run(self):
        b = load('fast_build_inputs', self.root / 'tests/backend/fast_build.py')
        b.packed_assets = lambda: set()
        for folder, _ in b.PROJECTS.values():
            self.write(b.OUT / 'obj' / folder / 'release/je-compile.tool', '/csc.dll')
            self.write(b.OUT / 'obj' / folder / 'release/je-compile.rsp', f'/noconfig\n/reference:{self.package}\n')
        inputs = b.snapshot()
        listed = b.OUT / 'obj/JE.Tests/release/je-compile.rsp'
        listed.write_text('ATests.cs\n/additionalfile:../../tests/backend/packages.jf12.lock.json\n')
        owned, external = b.compile_inputs(inputs)
        self.assertEqual({'tests/backend/ATests.cs', 'tests/backend/packages.jf12.lock.json'}, set(owned['tests/backend']))
        self.assertEqual([str(self.package)], list(external))
        for option in ('/resource:../../docs/new.json,name', '/additionalfile:../../docs/new.json', '../../docs/New.cs'):
            with self.subTest(option=option):
                listed.write_text(f'ATests.cs\n{option}\n')
                with self.assertRaisesRegex(b.BuildError, 'does not hash'):
                    b.compile_inputs(inputs)
        listed.write_text('ATests.cs\n')
        b.packed_assets = lambda: {'docs/packed.js'}
        with self.assertRaisesRegex(b.BuildError, 'packed into the plugin'):
            b.compile_inputs(inputs)


class SourcesTests(unittest.TestCase):
    """fast_sources.py: a file that is needed and not compiled would stop the compiler, or change what a test sees."""

    def needed(self, files, *classes, changed=()):
        """The files, beside the asked ones and the one that is always there, that classes need among these and plenty of others."""
        text = {'Host.cs': 'class Host { }', 'Rest.cs': f'class Rest {{ {"x" * 9999} }}'} | files
        needed = fast_build.Sources(text, ['Host.cs']).files(classes, changed)
        return needed and ' '.join(sorted(Path(f).stem for f in needed - {'Host.cs'}))

    def test_a_file_needs_those_that_declare_what_it_names(self):
        use = 'namespace T;\npublic sealed class ATests\n{\n    void One() { Thing.Go(); }\n}'
        for declared in ('class Thing { }', 'public sealed class Thing<T> : Base { }', 'internal static partial class Thing', 'public readonly record struct Thing(int A);', 'record Thing;',
                         'record class Thing;', 'enum Thing { A }', 'file interface Thing { }', '[Serializable] public ref struct Thing { }', 'public delegate Task<int> Thing<T>(T a);',
                         'class First { }\nabstract class Thing { }', 'static class E { public static int Thing(this string s) => 1; }',
                         'static class E\n{\n    internal static Task<T> Thing<T>(\n        [NotNull] this Task<T> t) => t;\n}', 'static class E { static int Thing(this (int, int) s) => 1; }',
                         'static class E { static int Thing(this ref int s) => 1; }'):
            with self.subTest(declared=declared):
                self.assertEqual('A B', self.needed({'A.cs': use, 'B.cs': f'namespace T;\n{declared}', 'C.cs': 'class C { }'}, 'T.ATests'))

    def test_an_attribute_is_named_without_its_last_word(self):
        self.assertEqual('A B', self.needed({'A.cs': 'class ATests\n{\n    [Slow] void One() { }\n}', 'B.cs': 'class SlowAttribute : FactAttribute { }'}, 'ATests'))

    def test_what_is_needed_needs_others_in_turn(self):
        files = {'A.cs': 'class ATests { B b; }', 'B.cs': 'class B { C c; }', 'C.cs': 'class C { A a; }', 'More/C.cs': 'partial class C { }', 'D.cs': 'class D { B b; }'}
        self.assertEqual('A B C C', self.needed(files, 'ATests'))
        self.assertEqual('A B C C', self.needed(files, 'T.U.ATests+Inner'), 'a class inside another one')
        self.assertEqual('A B C C D', self.needed(files, 'ATests', changed=['D.cs']), 'what changed must compile too')

    def test_what_works_without_being_named_is_always_there(self):
        a = {'A.cs': 'class ATests { }'}
        self.assertEqual('A', self.needed(a | {'B.cs': 'class B { }'}, 'ATests'))
        for text in ('[CollectionDefinition("alone")]\nclass B { }', 'class B\n{\n    [ModuleInitializer]\n    static void Go() { }\n}', '[assembly: Trait("a", "b")]\nclass B { }',
                     'global using X;\nclass B { }', 'namespace T\n{\n    class B { }\n}', '// no type that stands at the start of a line\n  class B { }',
                     'static class B { static void Deconstruct(this Uri u, out int a) => a = 1; }', 'static class B { static X GetAwaiter(this Uri u) => null; }',
                     'static class B\n{\n    extension(string s)\n    {\n        int One => 1;\n    }\n}'):
            with self.subTest(text=text):
                self.assertEqual('A B', self.needed(a | {'B.cs': text}, 'ATests'))

    def test_all_files_are_compiled_when_a_part_will_not_do(self):
        b = {'B.cs': 'class B { }'}
        self.assertIsNone(self.needed({'A.cs': 'class ATests { Rest r; }'}, 'ATests'), 'a quarter of the text')
        for looks in ('Assembly.GetExecutingAssembly().GetTypes()', 'typeof(B).Assembly.GetTypes()', 'typeof(T.B).Assembly\n.DefinedTypes', 'GetType().Assembly.GetExportedTypes()',
                      'GetType().Assembly.GetType("T.Rest")'):
            with self.subTest(looks=looks):
                self.assertIsNone(self.needed(b | {'A.cs': f'class ATests {{ x = {looks}; }}'}, 'ATests'))
        for looks in ('typeof(Plugin).Assembly.GetTypes()', 'typeof(B).Assembly.Location', 'x.GetTypes()'):
            with self.subTest(looks=looks):
                self.assertIsNotNone(self.needed(b | {'A.cs': f'class ATests {{ x = {looks}; }}'}, 'ATests'))

    def test_tests_that_take_their_names_from_a_changed_file_are_there(self):
        files = {'A.cs': 'class ATests { }', 'Base.cs': 'class Base { [Fact] void One() }', 'Middle.cs': 'class Middle { static X x = new Base(); }',
                 'B.cs': 'class BTests : Base { }', 'C.cs': 'class CTests : Base\n{ }', 'D.cs': 'class DTests { [MemberData(nameof(Rows))] void One() ; static X Rows => Middle.Rows }',
                 'E.cs': 'class ETests { Base b; }', 'F.cs': 'class FTests : IDisposable { Middle m; }'}
        self.assertEqual('A B Base C D Middle', self.needed(files, 'ATests', changed=['Base.cs']))
        self.assertEqual('A Base E', self.needed(files, 'ATests', changed=['E.cs']))
        self.assertEqual('A', self.needed(files, 'ATests'))

    def test_the_compiler_hears_of_every_namespace(self):
        sources = fast_build.Sources({'A.cs': 'namespace T.One;\nclass A { }', 'B.cs': 'namespace T.Two;\nclass B { }', 'C.cs': 'namespace T.One;\nclass C { }'}, ['A.cs'])
        self.assertEqual('namespace T.One { }\nnamespace T.Two { }\n', sources.namespaces())

    def test_an_error_that_may_come_from_a_missing_file_is_told_from_the_others(self):
        sources = fast_build.Sources({'A.cs': 'class A { }', 'B.cs': 'class B { }\nsealed\n class Odd { int Shown; }'}, ['A.cs'])
        for error, lacks in (("error CS0246: The type or namespace name 'Odd' could not be found", True), ("error CS0103: The name 'Odd' does not exist in the current context", True),
                             ("error CS0234: The type or namespace name 'Odd' does not exist in the namespace 'T'", True), ("error CS1061: 'A' does not contain a definition for 'Shown' and no", True),
                             ("error CS0117: 'A' does not contain a definition for 'Shown'", True), ("error CS0103: The name 'Od' does not exist in the current context", False),
                             ("error CS1002: ; expected", False), ("error CS0029: Cannot implicitly convert type 'Odd' to 'int'", False)):
            with self.subTest(error=error):
                self.assertEqual(lacks, sources.lacks(f'/a/A.cs(1,2): {error}\n', {'A.cs'}))


class PlanTests(unittest.TestCase):
    TESTS = [{'name': 'Slow', 'alone': True, 'tests': [f'Slow.T{i}' for i in range(9)] + ['Slow.Twice', 'Slow.Twice']},
             {'name': 'Parallel', 'alone': False, 'tests': [f'Parallel.T{i}' for i in range(9)]}, {'name': 'New', 'alone': True, 'tests': ['New.One']}]
    SECONDS = {'Slow.T0': 9.0, 'Slow.T1': 5.0, 'Parallel': 99.0}

    def test_every_test_is_owed_once_and_only_alone_classes_are_split(self):
        units = fast.plan(self.TESTS, [], self.SECONDS, 4)
        self.assertEqual(sum((Counter(t['tests']) for t in self.TESTS), Counter()), sum((u['owed'] for u in units), Counter()))
        self.assertEqual({'Slow': 4, 'Parallel': 1, 'New': 1}, Counter(u['class'] for u in units))
        for u in units:
            self.assertEqual(u['tests'] is None, u['class'] != 'Slow')
            self.assertEqual(set(u['tests'] or u['owed']), set(u['owed']))
        self.assertEqual(sorted((-u['cost'] for u in units)), [-u['cost'] for u in units], 'longest first')

    def test_patterns_select_by_full_name(self):
        units = fast.plan(self.TESTS, ['Slow.T1', 'New'], {}, 4)
        self.assertEqual({'Slow.T1': 1, 'New.One': 1}, dict(sum((u['owed'] for u in units), Counter())))
        self.assertEqual({'Slow': ['Slow.T1'], 'New': None}, {u['class']: u['tests'] for u in units})
        self.assertEqual([], fast.plan(self.TESTS, ['absent'], {}, 4))

    def test_few_tests_do_not_start_many_processes(self):
        for alone, others, most, processes in (([0.01], [], 8, 1), ([1, 1, 1], [], 8, 1), ([3, 3], [], 8, 2), ([5, 5, 5, 5], [], 8, 7), ([5, 5, 5, 5], [], 3, 3), ([99], [1], 8, 8),
                                               ([1], [1], 8, 0), ([3], [1], 8, 1), ([], [99], 8, 0)):
            with self.subTest(alone=alone, others=others, most=most):
                self.assertEqual(processes, fast.worth_starting([{'alone': True, 'cost': c} for c in alone] + [{'alone': False, 'cost': c} for c in others], most))

    def test_a_busy_machine_does_not_make_few_tests_worth_many_processes(self):
        with tempfile.TemporaryDirectory() as folder:
            seed, last = Path(folder, 'seed.json'), Path(folder, 'last.json')
            with mock.patch.multiple(fast, SEED=seed, DURATIONS=last):
                tests = [{'name': f'T.{c}', 'alone': True, 'tests': [f'T.{c}.One', f'T.{c}.Two']} for c in 'ABCD']
                self.assertEqual({'T.A': 0, 'T.B': 0, 'T.C': 0, 'T.D': 0}, fast.quiet_seconds(tests))
                seed.write_text('{"T.A": 0.2, "T.B": 0.4, "T.C": 0.6}')
                last.write_text('{"T.A.One": 5, "T.B.One": 19, "T.C.One": 7, "T.D.One": 12}')
                self.assertEqual({'T.A': 0.2, 'T.B': 0.4, 'T.C': 0.6, 'T.D': 0.4}, {name: round(s, 6) for name, s in fast.quiet_seconds(tests).items()}, 'a class that is not in the list')
                for patterns, asked, processes in ((['One'], None, 1), (['T.D'], None, 1), ([], None, 8), (['One'], 3, 3)):
                    with self.subTest(patterns=patterns, asked=asked):
                        units, number = fast.what_runs(tests, patterns, asked, 8)
                        self.assertEqual(processes, number)
                        if patterns == ['One']:
                            self.assertEqual(['T.B', 'T.D', 'T.C', 'T.A'], [u['class'] for u in units], 'the order goes by the last runs')
                self.assertEqual([], fast.what_runs(tests, ['absent'], None, 8)[0])
                seed.write_text('{"T.A": 6, "T.B": 6, "T.C": 6}')
                for patterns, processes in ((['T.'], 8), (['One'], 4), (['A.One'], 1)):
                    self.assertEqual(processes, fast.what_runs(tests, patterns, None, 8)[1], 'one of two tests is half of the work')


# Stands in for `dotnet exec JE.Tests.dll work <socket>`: a test's name says what the process does with it.
HOST = r'''
import json, os, socket, sys, time
s = socket.socket(socket.AF_UNIX); s.connect(sys.argv[-1])
send = lambda **m: s.sendall(json.dumps(m).encode() + b"\n")
send(type="ready")
for line in s.makefile():
    unit = json.loads(line)
    for name in unit["tests"]:
        if "Dies" in name: print("why it died\n   at Go() in /_/D.cs:line 2", flush=True); os._exit(7)
        if "Lost" in name: continue
        if "Waits" in name: print("waiting", flush=True); s.recv(1)
        if "Slow" in name: time.sleep(1.2)
        fails = "Fails" in name
        send(type="result", id=unit["id"], test=name, method="M", seconds=0.1, outcome="FAIL" if fails else "PASS", message="expected 1\nbut got 2" if fails else None,
             stack="   at A.Fails() in /_/A.cs:line 3\n   at B()" if fails else None, output="seen in /_/A.cs:line 4\ntwice" if fails else None)
    if "Broken" in unit["class"]: send(type="error", id=unit["id"], where="cleanup", message="dispose threw", stack="   at Dispose() in /_/D.cs:line 1")
    send(type="done", id=unit["id"], seconds=0.1)
'''


class FakeLink(fast.Link):
    """A full run with one more machine, which goes away in the middle of its first piece of work. This machine gets
    nothing to do before that. `tests` is what its build has; `early`: it is gone before it gets the first piece."""

    def __init__(self, tests, same=True, early=False):
        super().__init__('test')
        self.early = early
        self.path, self.tests, self.same, self.events, self.held, self.lost = 'fake', tests, same, [], [], False
        self.socket, self.wake = socket.socketpair()
        self.later(lambda: self.on_host('other', 4))

    def later(self, event):
        self.events.append(event)
        self.wake.send(b'x')

    def read(self):
        self.socket.recv(1)
        self.events.pop(0)()

    def ask(self, go, host='local', **want):
        self.count += 1
        share = self.count
        if host == 'local' and 'cpu' in want and not self.lost:
            self.held.append(lambda: go(share))
        elif host != 'local' and 'cpu' in want and self.early:
            go(share)
        else:
            self.later(lambda: go(share))

    def release(self):
        self.lost = True
        while self.held:
            self.later(self.held.pop())

    def free(self, share):
        pass

    cancel = progress = lambda self, **_: None

    def command(self, host, argv, on_end):
        ours, theirs = socket.socketpair()
        if argv[-1] == 'build':
            theirs.sendall(json.dumps(self.tests).encode())
            theirs.close()
            self.later(lambda: on_end(0, False))
            if not self.same:
                self.later(self.release)
            return ours

        def gone():
            on_end(None, True)
            self.release()
        if self.early:
            theirs.close()
            self.later(gone)
            return ours

        def work():
            unit = json.loads(theirs.makefile().readline() or 'null')
            if unit:  # half of it is done, and reported, when the machine goes
                theirs.sendall(json.dumps({'type': 'result', 'id': unit['id'], 'test': unit['tests'][0], 'method': 'M', 'seconds': 0.1, 'outcome': 'PASS', 'message': None, 'output': None}).encode() + b'\n')
            theirs.close()
            self.later(gone)
        threading.Thread(target=work, daemon=True).start()
        return ours


class OneCoreLink(fast.Link):
    """A full run whose other suites leave this one a single core: one piece of work at a time, the others wait. With
    `then`, all cores are free when the first piece is done."""

    def __init__(self, then=False):
        super().__init__('test')
        self.then, self.all = then, False
        self.path, self.events, self.waiting, self.running = 'fake', [], [], None
        self.socket, self.wake = socket.socketpair()

    def answer(self, go, share):
        self.events.append(lambda: go(share))
        self.wake.send(b'x')

    def read(self):
        self.socket.recv(1)
        self.events.pop(0)()

    def next(self):
        while (self.running is None or self.all) and self.waiting:
            self.running, go = self.waiting.pop(0)
            self.answer(go, self.running)

    def ask(self, go, host='local', after=None, **want):
        self.free(after)
        self.count += 1
        if 'cpu' in want:
            self.waiting.append((self.count, go))
            self.next()
        else:
            self.answer(go, self.count)

    def free(self, share):
        if share is not None and share == self.running:
            self.running, self.all = None, self.then
            self.next()

    def cancel(self):
        while self.waiting:
            self.answer(self.waiting.pop(0)[1], None)

    def progress(self, **state):
        pass


class LateLink(OneCoreLink):
    """A full run in which every piece of work waits for its core longer than a process may be silent. `time` is what its clock says."""
    time = 0

    def ask(self, go, host='local', after=None, **want):
        self.count += 1

        def later(share=self.count):
            if 'cpu' in want:
                self.time += 2 * fast.HANG
                time.sleep(0.06)  # the run looks at its clock again after 0.05 s
            self.answer(go, share)
        threading.Thread(target=later, daemon=True).start()


class RunTests(unittest.TestCase):
    def host(self):
        """A folder with a stand-in for dotnet."""
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        folder = Path(temporary.name)
        (folder / 'host.py').write_text(HOST)
        dotnet = folder / 'dotnet'
        dotnet.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{folder}/host.py" "$@"\n')
        dotnet.chmod(0o755)
        return folder

    def run_units(self, *classes, link=None, tests=None, singles=2, slots=2, spare=0):
        """classes: (name, alone, tests) -> (Run, everything it printed)"""
        folder = self.host()
        units = [{'id': i, 'class': name, 'alone': alone, 'tests': list(tests), 'owed': Counter(tests), 'cost': 1} for i, (name, alone, tests) in enumerate(classes)]
        said = []
        with mock.patch.dict(os.environ, {'PATH': f'{folder}{os.pathsep}{os.environ["PATH"]}'}):
            run = fast.Run(units, singles, slots, said.append, link=link, tests=tests, spare=spare)
            run.go()
        return run, '\n'.join(said)

    def test_a_run_that_was_held_for_a_while_goes_on(self):
        clock, ahead = time.monotonic, []
        later = threading.Timer(0.6, lambda: ahead.append(1000))  # the machine's clock went on while nothing of the run did
        self.addCleanup(later.join)
        later.start()
        with mock.patch.object(time, 'monotonic', lambda: clock() + sum(ahead)):
            run, _ = self.run_units(('A', True, ['A.Slow']), ('B', True, ['B.Slow']))
        self.assertEqual(([], ['PASS', 'PASS']), (run.problems, [r['outcome'] for r in run.results]))

    def test_a_process_that_waited_for_its_core_was_not_silent(self):
        link = LateLink()
        with mock.patch.object(fast.fast_link.machine, 'Clock', lambda: lambda: link.time):
            run, _ = self.run_units(('A', True, ['A.Passes']), ('B', True, ['B.Passes']), link=link, singles=1)
        self.assertEqual(([], ['PASS', 'PASS']), (run.problems, [r['outcome'] for r in run.results]))

    def test_a_test_process_that_starts_and_never_connects_is_stopped(self):
        folder = self.host()
        (folder / 'dotnet').write_text('#!/bin/sh\nexec sleep 1000\n')
        run = fast.Run([{'id': 0, 'class': 'A', 'alone': True, 'tests': ['A.Passes'], 'owed': Counter(['A.Passes']), 'cost': 1}], 1, 1, lambda text: None, str(folder / 'dotnet'))
        with mock.patch.object(fast, 'HANG', 0.2):
            run.go()
        self.assertIn('did not start', str(run.problems))
        self.assertRegex(str(run.problems), r'Process \d+ before it was ended, \w+: ')

    def test_a_test_process_that_says_it_is_done_and_does_not_end_is_stopped(self):
        for kind, after in (('closed', 's.close()\ntime.sleep(1000)'), ('open', 'time.sleep(1000)')):
            with self.subTest(kind=kind):
                folder = self.host()
                pid_file = folder / 'pid'
                (folder / 'host.py').write_text(
                    HOST.replace(
                        'send(type="done", id=unit["id"], seconds=0.1)',
                        f'open({str(pid_file)!r}, "w").write(str(os.getpid()))\n    send(type="done", id=unit["id"], seconds=0.1)\n    break',
                    ) + f'{after}\n'
                )
                script = f"""
import json, sys; sys.path.insert(0, {str(BACKEND)!r})
import fast; from collections import Counter
fast.EXIT = 0.2
units = [{{'id': 0, 'class': 'A', 'alone': True, 'tests': ['A.Passes'], 'owed': Counter(['A.Passes']), 'cost': 1}}]
run = fast.Run(units, 1, 1, lambda text: None, {str(folder / 'dotnet')!r})
run.go()
print(json.dumps({{'results': [(r['test'], r['outcome']) for r in run.results], 'problems': run.problems}}))
"""
                done = limited.run([sys.executable, '-c', script], capture_output=True, text=True, check=True)
                out = json.loads(done.stdout)
                self.assertEqual([['A.Passes', 'PASS']], out['results'])
                self.assertEqual(['test process'], [p['test'] for p in out['problems']])
                message = out['problems'][0]['message']
                self.assertRegex(message, r'did not end \(exit -\d+\)\nProcess \d+ before it was ended, \S+: ')
                self.assertEqual(kind == 'open', 'read all it was sent' in message)
                self.assertFalse(Path(f'/proc/{int(pid_file.read_text())}').exists())

    def test_a_test_process_that_stands_still_is_looked_at_before_it_is_ended(self):
        stop = f'import threading, time; [threading.Thread(target=time.sleep, args=[1000], daemon=True).start() for _ in "ab"]; os.kill(os.getpid(), {int(signal.SIGSTOP)})'
        for before, reads in (('for name in unit["tests"]:', 'read all it was sent'), ('for line in s.makefile():', 'not read all it was sent')):
            with self.subTest(reads):
                folder, tests = self.host(), ['A.First', 'A.Second']
                (folder / 'host.py').write_text(re.sub(f'( *){re.escape(before)}', lambda at: f'{at[1]}{stop}\n{at[0]}', HOST))
                run = fast.Run([{'id': 0, 'class': 'A', 'alone': True, 'tests': tests, 'owed': Counter(tests), 'cost': 1}], 1, 1, lambda text: None, str(folder / 'dotnet'))

                def standing():
                    while not any(re.search(r'State:\s+T', Path(f'/proc/{worker.process.pid}/status').read_text()) for worker in run.workers if worker.busy):
                        time.sleep(0.01)
                    fast.HANG = 0
                with mock.patch.object(fast, 'HANG', limited.HANG):
                    watch = threading.Thread(target=standing, daemon=True)
                    watch.start()
                    run.go()
                    watch.join(limited.HANG)
                first, *others = [p['message'] for p in run.problems]
                self.assertRegex(first, r'no sign of life[^\n]*\nProcess \d+ before it was ended, \S+: T \(stopped\), in \w+')
                self.assertRegex(first, r'cgroup\.freeze 0; .*frozen 0.*usage_usec \d+.*\n  its own threads ran for \d+\.\d s and waited \d+\.\d s for a processor')
                self.assertRegex(first, rf'\n  it has {reads}\n(  [12] x thread .*: .*\n)+  its memory: not kept \(it does not listen\)\n  tests in hand: 2\n    A\.First\n    A\.Second\n')
                self.assertNotIn('before it was ended', str(others), 'once is enough')

    def test_the_memory_of_a_process_that_stands_still_is_asked_of_its_runtime(self):
        """What the runtime reads: header (magic, size, command set 1, command 1), then the file's name, the kind and the flags."""
        for answer, wanted in ((b'\xff\x00', r'^stood-still\.dmp \(tests/backend/README\.md '), (b'\xff\xff', r'^not kept, .NET answered ffff')):
            with self.subTest(wanted), tempfile.TemporaryDirectory() as folder, \
                    mock.patch.object(fast, 'OUT', Path(folder)), mock.patch.object(fast, 'ROOT', Path(folder)), socket.socket(socket.AF_UNIX) as runtime:
                runtime.bind(f'{folder}/dotnet-diagnostic-77-123-socket')
                runtime.listen()
                asked = []

                def serve():
                    with runtime.accept()[0] as connection:
                        asked.append(message := connection.recv(4096))
                        size, *_, length = struct.unpack_from('<HBBHI', message, 14)
                        self.assertEqual(len(message), size)
                        Path(message[24:24 + 2 * length].decode('utf-16-le').rstrip('\0')).write_bytes(b'memory')
                        connection.sendall(b'DOTNET_IPC_V1\0' + struct.pack('<H', 24) + answer + bytes(6))
                served = threading.Thread(target=serve, daemon=True)
                served.start()
                self.assertRegex(fast.keep_memory(77, folder), wanted)
                served.join(limited.HANG)
                self.assertEqual((b'DOTNET_IPC_V1\0', 1, 1, (2, 0)), (asked[0][:14], asked[0][16], asked[0][17], struct.unpack('<II', asked[0][-8:])))
                self.assertRegex(fast.keep_memory(78, folder), r'^not kept \(it does not listen\)$')

    def test_reports_each_result_and_each_failure(self):
        run, said = self.run_units(('A', True, ['A.Passes', 'A.Fails']), ('B', False, ['B.Passes']), ('C', False, ['C.Passes']), ('D', True, ['D.Passes']))
        self.assertEqual({'A.Passes': 'PASS', 'A.Fails': 'FAIL', 'B.Passes': 'PASS', 'C.Passes': 'PASS', 'D.Passes': 'PASS'}, {r['test']: r['outcome'] for r in run.results})
        self.assertEqual([], run.problems)

    def test_failures_look_like_those_of_dotnet_test(self):
        """Other tools read the names of failed tests from this log; the format is vstest's console logger's."""
        _, said = self.run_units(('A', True, ['A.Fails(x: "a (b) [c]")', 'A.Passes']))
        self.assertEqual(f"""\
  Failed A.Fails(x: "a (b) [c]") [100 ms]
  Error Message:
   expected 1
but got 2
  Stack Trace:
     at A.Fails() in {fast.ROOT}/A.cs:line 3
   at B()
  Standard Output Messages:
 seen in {fast.ROOT}/A.cs:line 4
 twice
""", said)
        _, said = self.run_units(('Broken', True, ['Broken.Passes']))
        self.assertEqual(f'  Failed Broken (cleanup) [< 1 ms]\n  Error Message:\n   dispose threw\n  Stack Trace:\n     at Dispose() in {fast.ROOT}/D.cs:line 1\n', said)
        run, said = self.run_units(('A', True, ['A.Lost(1)', 'A.Passes']), ('B', True, ['B.Dies', 'B.After']))
        named = [line for line in said.split('\n') if line.startswith('  Failed ')]
        self.assertEqual({'  Failed A.Lost(1) [< 1 ms]', '  Failed B.Dies [< 1 ms]', '  Failed B.After [< 1 ms]'}, set(named))
        self.assertEqual(3, said.count(' [< 1 ms]\n  Error Message:\n   This test gave no result: '))
        self.assertEqual({'A.Lost', 'B.Dies', 'B.After'}, {p['again'] for p in run.problems}, 'what runs them again')
        for seconds, text in ((0, '< 1 ms'), (0.0009, '< 1 ms'), (0.25, '250 ms'), (1, '1 s'), (61.5, '1 m 1 s'), (3723, '1 h 2 m 3 s')):
            self.assertIn(f'  Failed A [{text}]\n', fast.failure('A', seconds, 'm'))

    def test_a_missing_result_a_broken_cleanup_and_a_dead_process_are_failures(self):
        run, said = self.run_units(('A', True, ['A.Passes', 'A.Lost']))
        self.assertEqual([('A.Lost', 'This test gave no result: its class ended without one.')], [(p['test'], p['message']) for p in run.problems])
        run, _ = self.run_units(('Broken', True, ['Broken.Passes']))
        self.assertEqual([('Broken (cleanup)', 'dispose threw')], [(p['test'], p['message']) for p in run.problems])
        run, said = self.run_units(('A', True, ['A.Passes', 'A.Dies', 'A.After']))
        self.assertIn('exit 7', said)
        self.assertEqual(['A.After', 'A.Dies'], [p['test'] for p in run.problems])
        self.assertEqual(1, said.count('why it died'))
        self.assertIn(f'at Go() in {fast.ROOT}/D.cs:line 2', said)
        self.assertEqual(['A.Passes'], [r['test'] for r in run.results])
        run, said = self.run_units(('P', False, ['P.Dies']), ('Q', False, ['Q.Passes']))
        self.assertEqual({'P.Dies', 'Q.Passes'}, {p['test'] for p in run.problems}, 'both classes were in the process that died')
        self.assertEqual(1, said.count('why it died'))

    def test_what_a_process_says_just_before_it_is_ended_comes_too_late(self):
        run = fast.Run([{'id': 0, 'class': 'A', 'alone': True, 'tests': ['A'], 'owed': Counter(['A']), 'cost': 1}], 1, 1, lambda text: None)
        ours, its = socket.socketpair()
        self.addCleanup(ours.close)
        self.addCleanup(its.close)
        worker = SimpleNamespace(host='local', core=None, asked=0, closed=False, open=True, alone=True, busy={}, connection=ours, said=lambda: '')
        run.feed(worker)
        run.lost(worker, 'the test process gave no sign of life')
        for message in ({'type': 'result', 'id': 0, 'test': 'A', 'outcome': 'PASS'}, {'type': 'done', 'id': 0, 'seconds': 1}):
            run.receive(worker, message)
        self.assertEqual((['A'], []), ([p['test'] for p in run.problems], run.results))

    def test_a_process_that_dies_while_it_is_handed_work_keeps_that_work(self):
        run = fast.Run([{'id': i, 'class': name, 'alone': True, 'tests': [name], 'owed': Counter([name]), 'cost': 1} for i, name in enumerate('AB')], 1, 1, lambda text: None)
        ours, its = socket.socketpair()
        self.addCleanup(ours.close)
        its.close()
        worker = SimpleNamespace(host='local', core=None, asked=0, closed=False, open=True, alone=True, busy={}, connection=ours, said=lambda: 'why it died')
        run.feed(worker)
        run.lost(worker, 'the test process died')
        self.assertEqual((['A'], ['B']), ([p['test'] for p in run.problems], [u['class'] for u in run.queue[True]]))

    def test_a_process_that_gets_nothing_more_to_do_ends(self):
        run, said = self.run_units(*[(name, name < 'D', [f'{name}.Passes']) for name in 'ABCDEF'], link=OneCoreLink())
        self.assertEqual([], run.problems, said)
        self.assertEqual([f'{name}.Passes' for name in 'ABCDEF'], sorted(r['test'] for r in run.results))

    def test_classes_that_run_alone_never_meet_when_a_process_gets_all_it_asked_for_at_once(self):
        most = Counter()

        class Watched(fast.Run):
            def give(self, worker, share):
                super().give(worker, share)
                most[worker.alone] = max(most[worker.alone], len(worker.busy))
        classes = [('Parallel', False, ['Parallel.Passes'])] + [(name, True, [f'{name}.Passes']) for name in 'ABCDEF']
        with mock.patch.object(fast, 'Run', Watched):
            run, said = self.run_units(*classes, link=OneCoreLink(then=True), singles=0, slots=4)
        self.assertEqual([], run.problems, said)
        self.assertEqual(7, len(run.results))
        self.assertEqual({False: 1, True: 1}, most)

    def test_what_a_lost_machine_had_begun_runs_again_and_counts_once(self):
        classes = [(name, name < 'D', [f'{name}.Passes', f'{name}.Other']) for name in 'ABCDEF']
        for early in (False, True):
            with self.subTest(early=early):
                run, said = self.run_units(*classes, link=FakeLink(['the tests'], early=early), tests=['the tests'])
                self.assertEqual([], run.problems, said)
                self.assertEqual(sorted(test for _, _, tests in classes for test in tests), sorted(r['test'] for r in run.results))
                self.assertIn('other went away', said)

    def test_a_machine_whose_build_has_other_tests_runs_none(self):
        run, said = self.run_units(('A', True, ['A.Passes']), link=FakeLink(['more tests'], same=False), tests=['the tests'])
        self.assertEqual(['A.Passes'], [r['test'] for r in run.results])
        self.assertIn('its build has other tests than this one', said)

    def test_what_no_process_was_left_to_run_is_a_failure(self):
        run, _ = self.run_units(('A', True, ['A.Dies']), ('B', True, ['B.Passes']), ('C', True, ['C.Dies']), ('D', True, ['D.Dies']), ('E', True, ['E.Passes']))
        reported = {r['class'] for r in run.results} | {p['class'] for p in run.problems}
        self.assertEqual(set('ABCDE'), reported)

    def test_another_process_does_what_one_that_died_leaves_to_nobody(self):
        classes = [('A', True, ['A.Dies', 'A.After']), ('B', True, ['B.Passes']), ('C', True, ['C.Dies']), ('D', True, ['D.Dies']), ('E', True, ['E.Passes'])]
        for spare, ran, not_ran in ((0, [], 'BCDE'), (1, ['B.Passes'], 'DE'), (3, ['B.Passes', 'E.Passes'], ''), (8, ['B.Passes', 'E.Passes'], '')):
            with self.subTest(spare=spare):
                run, said = self.run_units(*classes, singles=1, spare=spare)
                self.assertEqual(ran, sorted(r['test'] for r in run.results))
                self.assertEqual({'A', *'CD', *not_ran} - {r['class'] for r in run.results}, {p['class'] for p in run.problems})
                self.assertEqual(set(not_ran), {p['class'] for p in run.problems if 'no test process was left' in p['message']})
                self.assertEqual(1 + min(spare, 4), len(run.workers), 'no more than there are classes left')
        run, _ = self.run_units(('P', False, ['P.Dies']), ('Q', True, ['Q.Passes']), singles=0, spare=1)
        self.assertEqual((['Q.Passes'], ['P.Dies']), ([r['test'] for r in run.results], [p['test'] for p in run.problems]))
        run, _ = self.run_units(('A', True, ['A.Dies']), ('B', True, ['B.Passes']), spare=5)
        self.assertEqual(2, len(run.workers), 'the other one is still there')
        run, _ = self.run_units(('P', False, ['P.Dies']), ('R', False, ['R.Passes']), ('Q', True, ['Q.Slow']), singles=1, slots=1, spare=1)
        self.assertEqual(({'Q.Slow', 'R.Passes'}, ['P.Dies']), ({r['test'] for r in run.results}, [p['test'] for p in run.problems]), 'the other one runs no classes that run beside each other')

        class Impatient(fast.Run):
            def take_over(self):
                for worker in self.workers:
                    if worker.connection and 'waiting' in worker.said():
                        worker.seen -= 2 * fast.HANG
                super().take_over()
        with mock.patch.object(fast, 'Run', Impatient):
            run, _ = self.run_units(('A', True, ['A.Waits']), ('B', True, ['B.Passes']), singles=1, spare=1)
            self.assertEqual((['B.Passes'], ['A.Waits', 'test process']), ([r['test'] for r in run.results], [p['test'] for p in run.problems]), 'one that was stopped for standing still')
            self.assertIn('no sign of life', run.problems[0]['message'])
            run, _ = self.run_units(*((name, False, [f'{name}.Waits']) for name in 'ABC'), singles=0, slots=1, spare=5)
        self.assertEqual(2, len(run.workers), 'where everything stands still it ends after the second time')
        self.assertEqual(['C.Waits'], [p['test'] for p in run.problems if 'no test process was left' in p['message']])

        folder = self.host()
        (folder / 'dotnet').write_text((folder / 'dotnet').read_text().replace('exec', f'mkdir "{folder}/once" && exit 3\nexec', 1))
        run = fast.Run([{'id': 0, 'class': 'A', 'alone': True, 'tests': ['A.Passes'], 'owed': Counter(['A.Passes']), 'cost': 1}], 1, 1, lambda text: None, str(folder / 'dotnet'), spare=1)
        run.go()
        self.assertEqual(['A.Passes'], [r['test'] for r in run.results], 'one that did not start')
        self.assertRegex(run.problems[0]['message'], r'did not start \(exit 3\)')

    def interrupted(self, how, at_a_jump=False):
        """A run in a process of its own, ended by a signal while a test runs -> its exit code and what is left of its files.
        `at_a_jump`: the signal comes just as the main loop goes round, where Python skips the `finally` around the loop."""
        folder = self.host()
        files = folder / ('a long name, ' * 8)  # longer than the path of a socket may be
        files.mkdir()
        script = f"""
import signal, sys; from dis import opmap; sys.path.insert(0, {str(BACKEND)!r})
import fast; from collections import Counter; from pathlib import Path
fast.SHM = {str(files)!r}; fast.temporary_root = lambda: fast.SHM
fast.end_on_signals(); signal.signal(signal.SIGINT, signal.default_int_handler)  # a job in the background ignores it
run = fast.Run([{{'id': 0, 'class': 'A', 'alone': True, 'tests': ['A.Waits'], 'owed': Counter(['A.Waits']), 'cost': 1}}], 1, 1, print, {str(folder / 'dotnet')!r})
receive = run.receive
def said(worker, message):
    receive(worker, message)
    while 'waiting' not in worker.said(): pass
    print(worker.process.pid, flush=True)
    if {at_a_jump}: watch.register_callback(5, watch.events.INSTRUCTION, lambda code, at: code.co_code[at] == opmap['JUMP_BACKWARD'] and signal.raise_signal({int(how)}))
run.receive = said
watch = sys.monitoring; watch.use_tool_id(5, 'test'); watch.set_local_events(5, fast.Run.work.__code__, watch.events.INSTRUCTION)
run.go()
"""
        with limited.Program([sys.executable, '-c', script], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True) as run:
            process = int(run.reads(run.stdout.readline))
            if not at_a_jump:
                self.assertEqual(1, len(list(files.iterdir())))
                run.send_signal(how)
            return run.wait(timeout=limited.HANG), list(files.iterdir()), process, files

    def test_a_run_that_is_told_to_end_stops_its_processes_and_removes_its_files(self):
        for how in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
            for at_a_jump in (False, True):
                with self.subTest(how=how, at_a_jump=at_a_jump):
                    code, left, process, _ = self.interrupted(how, at_a_jump)
                    self.assertNotEqual(0, code)
                    self.assertEqual([], left)
                    self.assertFalse(Path(f'/proc/{process}').exists())

    def test_a_test_process_for_another_machine_ends_and_leaves_no_files_when_its_link_is_told_to_end(self):
        with tempfile.TemporaryDirectory() as files:
            script = f"""
import os, sys; sys.path.insert(0, {str(BACKEND)!r})
import fast, fast_link
fast.SHM = {files!r}; fast.temporary_root = lambda: fast.SHM
fast.end_on_signals()
with fast.temporary_folder() as folder:
    fast_link.work([sys.executable, '-c', 'import os, sys, time; print(os.getpid(), file=sys.stderr, flush=True); time.sleep(60)'], dict(os.environ), '/', folder)
"""
            with limited.Program([sys.executable, '-c', script], stdin=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as run:
                process = int(run.reads(run.stderr.readline))
                self.assertEqual(1, len(os.listdir(files)))
                run.send_signal(signal.SIGTERM)
                self.assertEqual(128 + signal.SIGTERM, run.wait(timeout=limited.HANG))
            self.assertEqual([], os.listdir(files))
            self.assertFalse(Path(f'/proc/{process}').exists())

    def test_the_next_run_removes_the_files_of_a_killed_one_but_not_those_of_a_running_one(self):
        _, left, _, files = self.interrupted(signal.SIGKILL)
        self.assertEqual(1, len(left))
        with mock.patch.multiple(fast, SHM=str(files), temporary_root=lambda: str(files)):
            with fast.temporary_folder() as first:
                self.assertEqual([first], list(files.iterdir()))
                (files / 'something-else').mkdir()
                with fast.temporary_folder() as second:
                    self.assertEqual({'something-else', first.name, second.name}, {f.name for f in files.iterdir()})
                self.assertEqual({'something-else', first.name}, {f.name for f in files.iterdir()})
            with self.assertRaises(FileNotFoundError), fast.temporary_folder():
                raise FileNotFoundError
            self.assertEqual(['something-else'], [f.name for f in files.iterdir()])

    def test_the_files_are_in_memory_only_when_plenty_is_free(self):
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(fast, 'SHM', folder), mock.patch.object(fast, 'SHM_NEEDED', 1 << 20):
            for free, root in ((1 << 21, folder), (1 << 19, tempfile.gettempdir())):
                with mock.patch.object(fast, 'memory_available', lambda: free):
                    self.assertEqual(root, fast.temporary_root())
        self.assertGreater(fast.memory_available(), 0)
        texts = {'/proc/meminfo': 'MemFree: 1 kB\nMemAvailable:    8000 kB\n', '/proc/self/cgroup': '0::/box/job\n',
                 '/sys/fs/cgroup/box/job/memory.max': 'max\n', '/sys/fs/cgroup/box/memory.max': '5000000\n',
                 '/sys/fs/cgroup/box/memory.current': '4000000\n', '/sys/fs/cgroup/box/memory.stat': 'file 9\ninactive_file 500000\n'}
        with mock.patch.object(Path, 'read_text', lambda path: texts[str(path)]):
            self.assertEqual(1500000, fast.memory_available(), 'a box around the process leaves less than the machine has')
            texts['/sys/fs/cgroup/box/memory.max'] = 'max\n'
            self.assertEqual(8000 << 10, fast.memory_available())

    def test_files_hold_every_result_and_every_problem_under_vstest_names(self):
        import xml.etree.ElementTree as ET
        run, _ = self.run_units(('A', True, ['A.Passes(x: "😀\x01")', 'A.Fails', 'A.Lost']))
        with tempfile.TemporaryDirectory() as d:
            fast.write_results(f'{d}/r.txt', run)
            fast.write_trx(f'{d}/r.trx', run, '2026-01-01T00:00:00Z', '2026-01-01T00:00:01Z')
            self.assertEqual(['3 1', 'PASS A.Passes(x: "\\ud83d\\ude00\\u0001")', 'FAIL A.Fails', 'FAIL A.Lost'], Path(d, 'r.txt').read_text().splitlines())
            ns = '{http://microsoft.com/schemas/VisualStudio/TeamTest/2010}'
            root = ET.parse(f'{d}/r.trx').getroot()
            self.assertEqual({'A.Passes(x: "\\ud83d\\ude00\\u0001")': 'Passed', 'A.Fails': 'Failed', 'A.Lost': 'Failed'},
                             {r.get('testName'): r.get('outcome') for r in root.iter(f'{ns}UnitTestResult')})
            self.assertEqual(('3', '1', '2'), tuple(root.find(f'.//{ns}Counters').get(k) for k in ('total', 'passed', 'failed')))


if __name__ == '__main__':
    unittest.main()
