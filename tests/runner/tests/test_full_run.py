"""tests/all.mjs, the run of everything: what counts as passed, how it ends, and what happens to work on another machine.
Each test runs it in a small checkout of its own, with the suites of fixtures/full-run-suites.mjs and a stand-in for ssh."""
import json
import os
import select
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.parse
from pathlib import Path
from unittest import mock

import limited

ROOT = Path(__file__).resolve().parents[3]
FIXTURES = Path(__file__).resolve().parent / 'fixtures'
GIT = ['git', '-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'init.defaultBranch=main']
HANG = limited.HANG
machine = limited.machine

# Runs the command on this machine, in a shell that keeps PATH.
SSH = '''#!/usr/bin/env bash
while [ $# -gt 0 ]; do case $1 in -o) shift 2 ;; -*) shift ;; *) break ;; esac; done
case $1 in unreachable) sleep 1; echo "ssh: connect to host unreachable: No route to host" >&2; exit 255 ;; esac
shift; cd "$HOME"; exec bash -c "${*/bash -lc/bash -c}"
'''


class FullRunTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = Path(tempfile.mkdtemp(prefix='je-full-run-'))
        cls.addClassCleanup(shutil.rmtree, cls.folder, ignore_errors=True)
        cls.template = cls.checkout('template')
        programs = cls.folder / 'bin'
        programs.mkdir()
        (programs / 'ssh').write_text(SSH)
        (programs / 'npm').write_text('#!/bin/sh\nmkdir -p node_modules; echo installed >&2\n')
        for program in programs.iterdir():
            program.chmod(0o755)
        cls.environment = limited.environment('JE_') | {
            'PATH': f'{programs}:{os.environ["PATH"]}', 'JE_FIXTURE_HOSTS': '2', 'JE_TEST_GRACE': '50'}

    @classmethod
    def checkout(cls, name):
        root = cls.folder / name
        (root / 'tests/runner').mkdir(parents=True)
        shutil.copy(ROOT / 'tests/all.mjs', root / 'tests')
        shutil.copytree(ROOT / 'tests/runner/all', root / 'tests/runner/all')
        (root / 'tests/browser/runner').mkdir(parents=True)
        shutil.copy(ROOT / 'tests/browser/runner/still.cjs', root / 'tests/browser/runner')
        shutil.copy(FIXTURES / 'full-run-suites.mjs', root / 'tests/runner/all/suites.mjs')
        shutil.copy(FIXTURES / 'full-run-split.cjs', root / 'tests/runner/all/split.cjs')
        (root / 'package.json').write_text('{"scripts": {}}')
        (root / 'package-lock.json').write_text('{}')
        (root / '.gitignore').write_text('artifacts/\nnode_modules/\nhung\npids\nwaiting\n')
        limited.run([*GIT, 'init', '-q'], cwd=root, check=True)
        limited.run([*GIT, 'add', '-A'], cwd=root, check=True)
        limited.run([*GIT, 'commit', '-qm', 'x'], cwd=root, check=True)
        return root

    def start(self, *args, root=None, environment={}):
        environment = {name: value for name, value in (self.environment | environment).items() if value is not None}
        return limited.Program(['node', 'tests/all.mjs', *args], cwd=root or self.template, env=environment, text=True,
                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT)

    def run_suites(self, only, *args, **kwargs):
        with self.start('--only', only, *args, **kwargs) as process:
            text = process.output(HANG)[0]
        return process.returncode, text

    def test_passes_only_when_every_suite_ran_exactly_its_tests(self):
        code, text = self.run_suites('good,bad,crash,incomplete,twice,empty')
        self.assertEqual(1, code, text)
        self.assertRegex(text, r'passed good 2 passed')
        self.assertIn('FAILED bad 1 passed, 1 failed', text)
        self.assertIn('the reason', text)
        self.assertIn('crash: exit code 3', text)
        self.assertIn('FAILED incomplete 1 passed: no result for b', text)
        self.assertIn('FAILED twice 3 passed: more results than tests for b', text)
        self.assertRegex(text, r'FAILED empty .*: it ran no tests')
        self.assertIn('FAILED: bad, crash, incomplete, twice, empty: 6 suites', text)
        self.assertNotIn('good: exit code', text)
        summary = {suite['name']: suite for suite in json.loads((self.template / 'artifacts/all/summary.json').read_text())}
        self.assertEqual((True, None), (summary['good']['passed'], summary['good'].get('problem')))
        self.assertEqual((False, 'it ended with an error, and no test failed'), (summary['crash']['passed'], summary['crash']['problem']))

    def test_the_result_comes_after_all_of_a_long_output(self):
        code, text = self.run_suites('loud')
        self.assertEqual(1, code)
        self.assertGreater(len(text), 3_000_000)
        self.assertRegex(text[-200:], r'FAILED: loud: 1 suites, 2 tests, 1 failed.*Logs: artifacts/all/\n$')

    def test_runs_with_a_temporary_folder_too_long_for_a_socket(self):
        folder = self.folder / ('long' * 30)
        folder.mkdir()
        code, text = self.run_suites('good,split', environment={'TMPDIR': str(folder), 'JE_FIXTURE_HOSTS': '1'})
        self.assertEqual(0, code, text)

    def full_line(self):
        """A keeper of its own, and runs that have all its places."""
        keeper, others = {'JE_TEST_MACHINE': f'test-{os.getpid()}-{time.monotonic_ns()}'}, []
        self.enterContext(mock.patch.dict(os.environ))  # a run that is let in, and one that ends, change it
        with mock.patch.dict(os.environ, keeper):
            machine.keep_one()
            places = machine.whole_runs(machine.look()['cores'])
        for number in range(places):
            others.append(self.asks(keeper, number))
            while not others[-1].inside:
                self.hears(keeper, others[-1])
        return keeper, others

    def asks(self, keeper, number):
        with mock.patch.dict(os.environ, keeper):  # where it has its place
            os.environ.pop(machine.PLACE, None)
            share = machine.Share(f'/{number}', 64, line='much')
        self.addCleanup(share.close)
        return share

    def hears(self, keeper, share):
        clock = machine.Clock()
        while not select.select([share], [], [], 1)[0]:
            self.assertLess(clock(), HANG)
        with mock.patch.dict(os.environ, keeper):
            share.read()

    def test_one_that_is_stopped_while_it_waits_and_comes_again_keeps_its_turn(self):
        keeper, others = self.full_line()
        waits, start = 'Waits for its turn: it is the next one.\n', lambda: self.start('--only', 'good,split', environment={**keeper, machine.PLACE: None, 'JE_FIXTURE_HOSTS': '1'})
        with start() as process:
            self.assertEqual(waits, process.reads(process.stdout.readline))
            process.kill()
        later = self.asks(keeper, 'later')
        while later.before != 0:
            self.hears(keeper, later)
        with start() as process:
            self.assertEqual(waits, process.reads(process.stdout.readline))
            others[0].close()
            text = process.output(HANG)[0]
        self.assertEqual(0, process.returncode, text)
        while not later.inside:
            self.hears(keeper, later)
        with start() as process:  # it had its turn: this is another ask
            self.assertEqual(waits, process.reads(process.stdout.readline))
            again = self.asks(keeper, 'again')
            process.kill()
        asked = self.template / 'artifacts/all/asked-much'
        os.utime(asked, (time.time() - 3600,) * 2)  # an hour ago
        while again.before != 0:
            self.hears(keeper, again)
        with start() as process:
            self.assertEqual('Waits for its turn: 1 run is before this one.\n', process.reads(process.stdout.readline))

    def test_a_note_of_the_last_ask_that_cannot_be_read_gives_no_turn(self):
        keeper, others = self.full_line()
        later, asked = self.asks(keeper, 'later'), self.template / 'artifacts/all/asked-much'
        while later.before != 0:
            self.hears(keeper, later)
        asked.parent.mkdir(parents=True, exist_ok=True)
        for note in ('', '{"since":', '{"since": 17', 'much 17', '{"since": null}', '{"since": "soon"}', f'{{"since": {time.time() + 9e9}}}', '[]', 'null'):
            asked.write_text(note)
            with self.subTest(note), self.start('--only', 'good,split', environment={**keeper, machine.PLACE: None, 'JE_FIXTURE_HOSTS': '1'}) as process:
                self.assertEqual('Waits for its turn: 1 run is before this one.\n', process.reads(process.stdout.readline))
                self.assertLessEqual(json.loads(asked.read_text())['since'], time.time())
                if note != 'null':
                    process.kill()
                    continue
                asked.unlink()  # somebody tidies up while it waits
                later.close()
                others[0].close()
                text = process.output(HANG)[0]
                self.assertEqual(0, process.returncode, text)

    def test_one_that_waits_for_its_turn_has_started_nothing(self):
        keeper, others = self.full_line()
        with self.start('--only', 'good,split', environment={**keeper, machine.PLACE: None, 'JE_FIXTURE_HOSTS': '1'}) as process:
            self.assertEqual('Waits for its turn: it is the next one.\n', process.reads(process.stdout.readline))
            children = Path(f'/proc/{process.pid}/task/{process.pid}/children')
            self.assertEqual('', children.read_text() if children.exists() else '')
            others[0].close()
            text = process.output(HANG)[0]
        self.assertEqual(0, process.returncode, text)
        self.assertRegex(text, r'passed good 2 passed')

    def test_ends_with_its_suites_and_not_with_what_they_leave_running(self):
        code, text = self.run_suites('good,leaves-server')
        self.assertEqual(0, code, text)
        self.assertIn('Everything passed: 2 suites, 4 tests', text)

    def until(self, sign, then, only, *args, **kwargs):
        """A run, and `then` as soon as a line of its output holds `sign`."""
        with self.start('--only', only, *args, **kwargs) as process:
            text = ''
            while line := process.reads(process.stdout.readline):
                text += line
                if sign in line:
                    then()
        return process.returncode, text

    def test_a_suite_that_never_ends_fails_after_its_limit_and_leaves_nothing_running(self):
        there, done = self.folder / 'hangs', self.folder / 'hung'
        for only, folder, *args in (('hangs,slow', self.template), ('holds,hangs', there, '--memory', '1000', '--with', f'other:{there}')):
            with self.subTest(only=only):
                left = []
                done.unlink(missing_ok=True)

                def look():  # the run still goes on
                    left.extend(pid for file in folder.glob('**/hung') if os.path.exists(f'/proc/{(pid := file.read_text().strip())}/exe'))
                    done.touch()
                code, text = self.until('FAILED hangs', look, only, *args, environment={'JE_FIXTURE_DONE': str(done)})
                self.assertEqual(1, code, text)
                self.assertRegex(text, r'FAILED hangs 2 passed: did not end after 1 s')
                self.assertEqual([], left, text)
                self.assertRegex(text, r'still there(: \d+| on other: \d+) sleep 1000')
                self.assertRegex(text, r'passed (slow|holds) 2 passed')

    def test_the_limit_of_a_suite_does_not_count_while_it_waits_for_its_place_or_to_be_done_again(self):
        done = self.folder / 'moved'
        code, text = self.until('LOST other', lambda: (time.sleep(3.2), done.touch()), 'holds,moves,late', '--memory', '1000', '--with', f'other:{self.folder / "moves"}',
                                environment={'JE_FIXTURE_DONE': str(done)})
        self.assertEqual(0, code, text)
        self.assertRegex(text, r'passed late 2 passed')
        self.assertIn('went away; again', (self.template / 'artifacts/all/moves.log').read_text())

    def test_it_ends_although_node_cannot(self):
        # Node 26 once waited for its own threads for good while it ended; a handler that never returns stands in for that.
        if limited.run(['node', '-p', 'typeof process.execve'], capture_output=True, text=True).stdout.strip() != 'function':
            self.skipTest('this Node cannot become another program (22.15 and 23.11 can)')
        stuck = 'process.argv[1]?.endsWith("all.mjs") && process.on("exit", () => { for (;;); })'
        code, text = self.run_suites('good,bad', environment={'NODE_OPTIONS': f'--import="data:text/javascript,{urllib.parse.quote(stuck)}"'})
        self.assertEqual(1, code, text)
        self.assertIn('FAILED: bad: 2 suites, 4 tests, 1 failed', text)

    def test_it_leaves_an_output_that_others_share_as_it_was(self):
        # A pipe that stays non-blocking makes the next program of the script fail when its reader is slow.
        script = f'(node tests/all.mjs --only good; "{sys.executable}" -c "import os; print(os.get_blocking(1))") | cat'
        text = limited.run(['bash', '-c', script], cwd=self.template, env=self.environment, capture_output=True, text=True).stdout
        self.assertIn('Everything passed', text)
        self.assertTrue(text.endswith('True\n'), text)

    def test_a_process_that_grows_without_end_is_stopped_and_its_suite_fails(self):
        code, text = self.run_suites('grows,good', environment={'JE_TEST_MEMORY_LARGEST': '300', 'JE_TEST_MEMORY_LOOK': '20'})
        self.assertEqual(1, code, text)
        self.assertRegex(text, r'stopped a process that had grown to \d+\.\d GB: \S*node -e const all')
        self.assertIn('FAILED grows', text)
        self.assertIn('passed good 2 passed', text)

    def test_what_needs_more_memory_than_there_is_runs_alone(self):
        code, text = self.run_suites('large,larger', '--memory', '1000')
        self.assertEqual(0, code, text)
        self.assertIn('1 test processes had to wait for memory: 1.0 GB were free for this run.', text)

    def test_it_ends_with_all_its_processes_when_memory_runs_short_or_it_is_killed(self):
        for short in (True, False):
            with self.subTest(short=short):
                for name in ('waiting', 'pids'):
                    (self.template / name).unlink(missing_ok=True)
                temporary = self.folder / f'temporary {short}'
                temporary.mkdir()
                environment = {'TMPDIR': str(temporary)} | ({'JE_TEST_MEMORY_FLOOR': '1e9', 'JE_TEST_MEMORY_LOOK': '300'} if short else {})
                with self.start('--only', 'waits', environment=environment) as process:
                    end = time.monotonic() + HANG
                    while not (self.template / 'waiting').exists() and process.poll() is None and time.monotonic() < end:
                        time.sleep(0.01)
                    if not short:
                        process.kill()
                    text = process.output(HANG)[0]
                if short:
                    self.assertEqual(1, process.returncode, text)
                    self.assertRegex(text, r'STOPPED: only \d+\.\d GB of memory is free .* This run proves nothing')
                    self.assertNotRegex(text, 'passed|FAILED')  # cut off, so neither
                pids = self.template / 'pids'  # it may have been stopped before they started
                pids = [int(pid) for pid in pids.read_text().split()] if pids.exists() else []
                self.assertTrue(short or pids)
                while (left := [pid for pid in pids if os.path.exists(f'/proc/{pid}/exe')] + list(temporary.iterdir())) and time.monotonic() < end:
                    time.sleep(0.01)
                self.assertEqual([], left)

    def test_a_signal_or_the_loss_of_its_output_ends_it_and_its_processes_only(self):
        bystander = self.enterContext(limited.Program(['sleep', '1000']))
        for how in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP, None):
            with self.subTest(how=how):
                for name in ('waiting', 'pids'):
                    (self.template / name).unlink(missing_ok=True)
                with self.start('--only', 'waits,good') as process:
                    end = time.monotonic() + HANG
                    while not (self.template / 'waiting').exists() and process.poll() is None and time.monotonic() < end:
                        time.sleep(0.01)
                    pids = [int(pid) for pid in (self.template / 'pids').read_text().split()]
                    self.assertEqual(2, len(pids))
                    if how:
                        process.send_signal(how)
                        process.output(HANG)
                    else:
                        process.stdout.close()  # `… | head`: the next line it prints has no reader
                        process.stdout = None
                        process.send_signal(signal.SIGHUP)
                    self.assertEqual(130, process.wait(timeout=HANG))
                self.assertEqual([], [pid for pid in pids if os.path.exists(f'/proc/{pid}') and 'sleep' in Path(f'/proc/{pid}/cmdline').read_text()])
        self.assertIsNone(bystander.poll())
        self.assertFalse((self.template / 'artifacts/all/running').exists())

    def test_two_checkouts_run_at_once_and_one_checkout_only_once(self):
        other = self.checkout('other')
        (self.template / 'waiting').unlink(missing_ok=True)
        with self.start('--only', 'waits') as first:
            end = time.monotonic() + HANG
            while not (self.template / 'waiting').exists() and first.poll() is None and time.monotonic() < end:
                time.sleep(0.01)
            code, text = self.run_suites('good')
            self.assertEqual(2, code, text)
            self.assertIn('Another full run is using this checkout', text)
            code, text = self.run_suites('good', root=other)
            self.assertEqual(0, code, text)
            self.assertIsNone(first.poll())
            first.terminate()
            first.output(HANG)

    def test_another_machine_runs_the_same_tree_and_takes_part_of_the_work(self):
        root = self.checkout('uncommitted')
        (root / 'tests/new-file').write_text('not committed\n')
        there = self.folder / 'elsewhere'
        code, text = self.run_suites('split,good', '--with', f'other:{there}', root=root)
        self.assertEqual(0, code, text)
        self.assertRegex(text, r'other joined: \d+ cores, the same tree')
        log = (root / 'artifacts/all/split.log').read_text()
        self.assertEqual({'here', 'there'}, {line.split()[0] for line in log.splitlines()} - {'PASS', 'part'})
        self.assertIn('part of split\n', log)  # by this mark all of a suite's processes are found there when it has to be stopped
        self.assertNotIn('hears of the network', log)
        self.assertEqual(['not committed\n'], [file.read_text() for file in there.glob('*/tree/tests/new-file')])
        self.assertEqual('', limited.run([*GIT, 'diff', '--cached', '--name-only'], cwd=root, capture_output=True, text=True).stdout)

    def test_a_suite_that_ran_on_another_machine_brings_its_report_back(self):
        code, text = self.run_suites('holds,reports', '--memory', '1000', '--with', f'other:{self.folder / "report"}', environment={'JE_FIXTURE_DONE': str(self.folder / 'done')})
        self.assertEqual(0, code, text)
        self.assertRegex(text, r'passed  reports +\d+\.\d s  2 passed  \(on other\)')

    def test_the_work_of_a_machine_that_goes_away_is_done_here_once(self):
        for how in ('SIGKILL', 'SIGTERM'):  # the second as when its memory runs short: it ends its processes itself
            with self.subTest(how=how):
                code, text = self.run_suites('split', '--with', f'other:{self.folder / "lost"}', environment={'JE_FIXTURE_CUT': how})
                self.assertEqual(0, code, text)
                self.assertIn('LOST other', text)
                log = (self.template / 'artifacts/all/split.log').read_text()
                self.assertEqual(1, log.count('lost '), log)
                self.assertIn('split  40 passed', ' '.join(text.split()).replace('split ', 'split  '), text)

    def test_what_a_lost_connection_left_running_there_ends_when_the_next_run_comes(self):
        there = self.folder / 'left'
        self.run_suites('split', '--with', f'other:{there}')
        folder = next(there.iterdir())
        with limited.Program(['bash', '-c', 'exec 9>>lock; flock 9; cd tree; node tests/runner/all/agent.mjs /nowhere old ../agent 9>&-; true'], cwd=folder,
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE) as old:  # its connection stays open
            old.reads(old.stdout.read, 1)  # it is up
            code, text = self.run_suites('split', '--with', f'other:{there}')
            self.assertEqual(0, code, text)
            self.assertIn('other joined', text)
            self.assertEqual(0, old.wait(timeout=HANG))

    def test_a_machine_that_cannot_be_reached_is_said_and_done_without(self):
        code, text = self.run_suites('split', environment={'JE_FIXTURE_HOSTS': '1', 'JE_TEST_HOSTS': 'unreachable'})
        self.assertEqual(0, code, text)
        self.assertIn('WITHOUT unreachable: ssh: connect to host unreachable: No route to host. Everything runs on the machines that are left.', text)


if __name__ == '__main__':
    unittest.main()
