"""runner/all/machine.py: all runs on a machine share its cores. Each test has a keeper of its own (JE_TEST_MACHINE)."""
import json
import os
import select
import signal
import subprocess
import sys
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import limited

FIXTURES = Path(__file__).resolve().parent / 'fixtures'
sys.path.append(str(Path(__file__).resolve().parents[1] / 'all'))
import machine


class SharesTests(unittest.TestCase):
    """Who gets how many cores."""

    def may(self, cores, *runs):
        """Each run is (checkout, how many it could use, how many it uses[, how many it was told last])."""
        those = []
        for group, want, use, *told in runs:
            run = machine.Run(None)
            run.group, run.want, run.use, run.may = group, want, use, told[0] if told else use
            those.append(run)
        return [round(may, 1) for may in machine.shares(cores, those).values()]

    def test_everybody_gets_the_same_and_what_one_cannot_use_goes_to_the_others(self):
        for what, runs, may in (
                ('one that is alone has all', [('a', 64, 0)], [32]),
                ('two share', [('a', 64, 16), ('b', 64, 16)], [16, 16]),
                ('a small one has what it needs', [('a', 64, 14), ('b', 4, 4), ('c', 64, 8)], [14, 4, 14]),
                ('one checkout counts once', [('a', 64, 8), ('a', 64, 8), ('b', 64, 16)], [8, 8, 16]),
                ('and there too a small one has what it needs', [('a', 64, 13), ('a', 3, 3), ('b', 64, 16)], [13, 3, 16])):
            with self.subTest(what):
                self.assertEqual(may, self.may(32, *runs))

    def test_one_that_comes_later_starts_at_once_and_gets_what_the_others_give_back(self):
        for first, second in ((32, 2), (28, 4), (20, 12), (16, 16)):
            with self.subTest(first=first):
                self.assertEqual([16, second], self.may(32, ('a', 64, first), ('b', 64, 0)))
        # What a run was told it may use is not free, although it does not use it yet.
        self.assertEqual([10.7, 10.7, 7.3], self.may(32, ('a', 64, 0, 16), ('b', 64, 14), ('c', 64, 0)))

    def test_with_more_runs_than_cores_each_goes_on(self):
        self.assertEqual([machine.FIRST] * 10, self.may(8, *[(name, 16, 1) for name in 'abcdefghij']))


class KeeperTests(unittest.TestCase):
    def adjusted(self, cores, want, *loads):
        """What the keeper gives out after these seconds to one run, which uses the whole cores of it."""
        keeper = machine.Keeper(self.enterContext(machine.socket.socket()), cores, None)
        self.addCleanup(keeper.selector.close)
        run = SimpleNamespace(want=want, use=0, may=0, line='')
        keeper.runs = [run]
        for load in loads:
            run.may = min(want, keeper.given)
            run.use = int(run.may)
            keeper.adjust(load)
        return keeper.given

    def test_it_gives_out_less_while_others_work_and_more_while_processors_are_idle(self):
        self.assertEqual(32, self.adjusted(32, 999, *[41] * 60), 'as many threads as it wants')
        self.assertGreater(self.adjusted(32, 999, *[41, 41, 200, 41, 41]), 24, 'one busy second is not a busy machine')
        self.assertEqual(32 * machine.LEAST, self.adjusted(32, 999, *[200] * 60), 'however busy others are, so much stays')
        self.assertLess(self.adjusted(32, 999, *[60] * 12), 28)
        self.assertGreater(self.adjusted(32, 999, *[20] * 12), 40, 'what is asked for is more than what is used')
        self.assertEqual(32, self.adjusted(32, 10, *[12] * 60), 'they have no more work: more cores would help nobody')
        self.assertEqual(96, self.adjusted(32, 999, *[1] * 99), 'what has cores and does nothing holds nobody up')

    def test_the_load_is_what_ran_and_what_waited(self):
        with mock.patch.object(machine, 'processors', side_effect=[(10, 60, 40), (12, 100, 70), (13, 0, 0)]):
            load = machine.Load()
            self.assertEqual(35, load.look())
            self.assertIsInstance(load.look(), int, 'a system that does not count them says how many are ready now')


class Talk:
    """The keeper's end of a connection: what a run says to it, and what it hears."""

    def __init__(self):
        self.says, self.heard = b'', []

    def getsockopt(self, *_):
        raise OSError

    def recv(self, _):
        return self.says

    def send(self, data):
        self.heard += map(json.loads, data.splitlines())


class LineTests(unittest.TestCase):
    """Who is let in, and who waits."""

    def setUp(self):
        self.free = 1e6  # MB
        self.enterContext(mock.patch.multiple(machine, available=lambda: self.free, used=lambda roots: {0: self.grown}, marks=lambda: set()))
        self.grown = 0  # what each run that is let in has already

    def keeper(self, cores):
        self.keeper_ = machine.Keeper(self.enterContext(machine.socket.socket()), cores, SimpleNamespace(look=lambda: 0))
        self.addCleanup(self.keeper_.selector.close)
        self.count = 0
        return self.keeper_

    def say(self, run, **message):
        run.connection.says = json.dumps({'want': 0, 'use': 0, **message}).encode() + b'\n'
        self.keeper_.hear(run)
        self.keeper_.let_in()

    def come(self, *lines, answers=True, **message):
        """So many more runs, one after another; a place that is offered is taken unless they are frozen."""
        runs = []
        for line in lines:
            self.count += 1
            run = machine.Run(Talk())
            run.id = f'{line}-{self.count}'
            self.say(run, **{'line': line, 'since': self.count, 'id': run.id, **message})
            runs.append(run)
        if answers:
            self.answer(*runs)
        return runs

    def answer(self, *runs):
        for run in runs:
            if run.offered:
                self.say(run, **{'in': True})

    def leave(self, run):
        run.connection.says = b''
        run.connection.close = lambda: None
        with mock.patch.object(self.keeper_.selector, 'unregister'):
            self.keeper_.hear(run)
        self.keeper_.let_in()

    def test_as_many_work_as_there_are_cores_for_and_the_others_follow_in_their_order(self):
        for cores, places in ((32, 8), (10, 2), (6, 2), (4, 1), (2, 1)):
            with self.subTest(cores=cores):
                self.keeper(cores)
                runs = self.come(*['much'] * 12)
                self.assertEqual([True] * places + [False] * (12 - places), [run.inside for run in runs])
                self.assertEqual([{'may': 0, 'before': before} for before in range(12 - places)], [run.connection.heard[-1] for run in runs[places:]])
                self.assertTrue(self.come('little')[0].inside, 'one test does not wait for whole runs')
                self.leave(runs.pop(places + 1))  # one that waits
                self.leave(runs.pop(0))
                self.answer(*runs)
                self.assertEqual([True] * places + [False] * (10 - places), [run.inside for run in runs])
                self.assertEqual({'may': 0, 'before': 0}, runs[places].connection.heard[-1])

    def test_many_small_ones_wait_too_and_not_for_a_whole_one(self):
        keeper = self.keeper(32)
        self.come(*['much'] * 20)
        self.assertEqual(32 / machine.FIRST, sum(run.inside for run in self.come(*['little'] * 100)))
        keeper.given = 60  # they use less than they may, and processors are idle
        self.come(*['little'])
        self.answer(*keeper.runs)
        self.assertEqual(30, sum(run.inside and run.line == 'little' for run in keeper.runs))

    def test_nobody_comes_in_without_memory_but_one_and_what_a_run_will_still_take_is_not_free(self):
        self.keeper(32)
        some, more = machine.MEMORY['much']
        self.free = machine.LEFT + 3 * (some + more * 32 / 3) + 1
        runs = self.come(*['much'] * 5)
        self.assertEqual([True] * 3 + [False] * 2, [run.inside for run in runs])
        self.free, self.grown = machine.LEFT + some + more * 8 - 1, 1e5  # they have grown, and there is a little less than the next one needs
        self.keeper_.look()
        self.keeper_.let_in()
        self.assertIsNone(runs[3].offered)
        self.free += 2
        self.keeper_.let_in()
        self.assertTrue(runs[3].offered)
        self.free = 0
        self.keeper(32)
        self.assertEqual([True, False, True, False], [run.inside for run in self.come('much', 'much', 'little', 'little')], 'one of each always works')

    def test_a_frozen_one_holds_nobody_up_and_has_its_turn_when_it_answers(self):
        keeper = self.keeper(4)
        first, = self.come('much')
        frozen, last = self.come('much', 'much', answers=False)
        self.leave(first)
        self.assertEqual((True, None), (bool(frozen.offered), last.offered))
        with mock.patch.object(keeper, 'clock', lambda: 100):
            keeper.look()
            keeper.let_in()
        self.answer(last)
        self.assertTrue(last.inside)
        self.say(frozen, **{'in': True})  # too late
        self.assertEqual((False, {'may': 0, 'before': 0}), (frozen.inside, frozen.connection.heard[-1]))
        self.leave(last)
        self.answer(frozen)
        self.assertTrue(frozen.inside)

    def test_gates_work_one_after_the_other_in_the_order_of_their_first_ask_and_hold_nobody_else_up(self):
        self.keeper(32)
        first, second, run, third = (self.come('much', **{'alone': alone} if alone else {})[0] for alone in ('slot', 'slot', None, 'slot'))
        other, = self.come('much', alone='another slot')
        self.assertEqual([True, False, True, False, True], [one.inside for one in (first, second, run, third, other)])
        self.assertEqual([1, 2], [one.connection.heard[-1]['before'] for one in (second, third)])
        self.leave(third)
        later, third = *self.come('much', alone='slot'), *self.come('much', alone='slot', since=4)  # it comes again, with the time of its first ask
        self.assertEqual([3, 2], [one.connection.heard[-1]['before'] for one in (later, third)])
        self.leave(first)
        self.answer(second)
        self.assertEqual((True, False), (second.inside, bool(third.offered)))
        self.leave(second)
        self.answer(third)
        self.assertTrue(third.inside)

    def test_the_place_of_a_run_that_somebody_stopped_goes_to_the_next_one_until_it_goes_on(self):
        keeper = self.keeper(8)
        halted = set()
        first, second, third, fourth = self.come(*['much'] * 4)
        first.pid, second.pid, third.pid, fourth.pid = 1, 2, 3, 4
        with mock.patch.object(machine, 'halted', halted.__contains__):
            for now, inside in ({1}, [True, True, True, False]), (set(), [True, True, True, False]), ({1, 2}, [True] * 4):
                halted.clear()
                halted.update(now)
                keeper.look()
                keeper.let_in()
                self.answer(third, fourth)
                self.assertEqual(inside, [run.inside for run in (first, second, third, fourth)])
            for run in keeper.runs:
                run.want = 99
            keeper.tell()
            self.assertEqual([4, 4], [third.may, fourth.may], 'and so do its cores')
            halted.clear()
            keeper.look()
            keeper.tell()
            self.assertEqual({machine.FIRST}, {run.may for run in keeper.runs})

    def test_the_next_keeper_counts_who_works_and_waits_for_who_waited(self):
        alive = {('in', 'much-1'), ('wait', 'much-3'), ('wait', 'much-4')}
        with mock.patch.object(machine, 'marks', lambda: set(alive)):
            keeper = self.keeper(8)
            self.count = 3
            fourth, fifth = self.come('much', 'much')
            self.assertEqual([[], []], [run.connection.heard for run in (fourth, fifth)], 'the third may still come')
            alive -= {('wait', 'much-3')}  # it died
            keeper.look()
            keeper.let_in()
            self.answer(fourth)
            self.assertEqual((True, False), (fourth.inside, fifth.inside), 'the first works, although it has not come yet')
            self.count = 0
            first, = self.come('much', **{'in': True})
            self.assertEqual((True, None, set()), (first.inside, fifth.offered, keeper.missing))
            self.leave(first)
            self.answer(fifth)
            self.assertTrue(fifth.inside)

    def test_the_next_keeper_lets_no_gate_in_before_it_knows_whether_one_works(self):
        for comes in (True, False):
            there = {('in', f'much-1{machine.word("slot")}'), ('in', f'much-0{machine.word("another")}')}
            with self.subTest(comes), mock.patch.object(machine, 'marks', lambda: there):
                keeper = self.keeper(32)
                self.count = 1
                second, run, third = (self.come('much', **{'alone': alone} if alone else {})[0] for alone in ('slot', None, 'slot'))
                self.assertEqual([False, True, False], [one.inside for one in (second, run, third)])
                if comes:
                    self.count = 0
                    first, = self.come('much', alone='slot', id=f'much-1{machine.word("slot")}', **{'in': True})
                    self.assertEqual([1, 2], [one.connection.heard[-1]['before'] for one in (second, third)])
                    self.leave(first)
                else:  # somebody has stopped it: it cannot come, however long that lasts
                    keeper.clock = lambda: keeper.now + machine.OFFER + 1
                    for ended in (False, True):
                        if ended:
                            there = set()
                        self.assertFalse(second.inside or second.offered)
                        keeper.look()
                        keeper.let_in()
                self.answer(second, third)
                self.assertEqual([True, False], [second.inside, third.inside])


class ClockTests(unittest.TestCase):
    def test_a_second_is_less_on_a_busy_machine_and_none_passes_while_everything_stands_still(self):
        looks = [(0, 0, 0), (1, 5, 0), (2, 6, 9), (902, 6, 9), (903, 16, 19)]
        with mock.patch.object(machine, 'processors', side_effect=looks):
            clock = machine.Clock()
            self.assertEqual([1, 1.1, 4.1, 4.6], [round(clock(), 3) for _ in looks[1:]])
        stand_in = ("const fs = require('node:fs'), looks = JSON.parse(process.argv[1]); let at = 0; performance.now = () => looks[at][0] * 1000;"
                    "const read = fs.readFileSync; fs.readFileSync = (path, ...how) => { if (path !== '/proc/schedstat') return read(path, ...how); const [, ran, waited] = looks[at]; return `cpu0 0 0 0 0 0 0 ${ran} ${waited} 0\\ncpu1 0 0 0 0 0 0 0 0 0\\ndomain0 1`; };"
                    f"const seconds = require('{FIXTURES.parents[1]}/all/clock.cjs').clock(); console.log(JSON.stringify(looks.slice(1).map(() => {{ at++; return Number(seconds().toFixed(3)); }})));")
        ran = limited.run(['node', '-e', stand_in, json.dumps(looks)], capture_output=True, text=True, check=True)
        self.assertEqual([1, 1.1, 4.1, 4.6], json.loads(ran.stdout))


class RunsTests(unittest.TestCase):
    """Real runs with a real keeper."""

    def setUp(self):
        self.enterContext(mock.patch.dict(os.environ, {'JE_TEST_MACHINE': f'test-{os.getpid()}-{time.monotonic_ns()}'}))
        os.environ.pop(machine.PLACE)  # these stand in the line, of their own keeper
        self.addCleanup(lambda: (state := machine.look()) and os.kill(state['pid'], signal.SIGKILL))

    def places(self):
        """How many whole runs work at once here. (The keeper counts the processors: a container can have fewer than the machine.)"""
        machine.keep_one()
        return machine.whole_runs(machine.look()['cores'])

    def python(self, group, want, use=0):
        share = machine.Share(group, 64)
        self.addCleanup(share.close)
        share.say(want, use)
        return share

    def until(self, share, right):
        """Reads what the keeper says until `right(may)`."""
        clock = machine.Clock()
        while not right(share.may):
            if select.select([share], [], [], 1)[0]:
                share.read()
            self.assertLess(clock(), limited.HANG, f'it may use {share.may}')
        return share.may

    def until_keeper_knows(self, right, *shares):
        """Until then these `shares` hear what is said to them, as those of a real run always do."""
        clock = machine.Clock()
        while not right((state := machine.look() or {'pid': None, 'runs': []})['runs']):   # without runs the keeper may be gone already
            self.assertLess(clock(), limited.HANG, state)
            for share in select.select(shares, [], [], 0.01)[0]:
                share.read()
        return state

    def test_what_a_run_has_is_free_when_it_is_killed_and_runs_of_both_languages_share(self):
        cores = os.cpu_count()  # as the keeper counts them, wherever this test is held
        with limited.Program(['node', FIXTURES / 'machine-run.cjs', '/one', str(cores), '0'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) as node:
            while float(node.reads(node.stdout.readline)) <= machine.FIRST < cores:
                pass
            node.stdin.write(f'{cores * 9} {cores}\n')  # it wants more than there is, and uses all there is
            node.stdin.flush()
            self.until_keeper_knows(lambda runs: runs and runs[0]['use'] == cores)
            share = self.python('/two', cores)
            self.until(share, lambda may: may == machine.FIRST)
            node.kill()
            self.until(share, lambda may: may > machine.FIRST or cores <= machine.FIRST)
        self.until_keeper_knows(lambda runs: [run['group'] for run in runs] == ['/two'])

    def test_when_the_keeper_dies_another_one_takes_over_with_what_each_run_has(self):
        one, two = self.python('/one', 3, 3), self.python('/two', 1, 1)
        with limited.Program(['node', FIXTURES / 'machine-run.cjs', '/three', '2', '2'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT) as node:
            before = self.until_keeper_knows(lambda runs: len(runs) == 3)['pid']
            os.kill(before, signal.SIGKILL)
            for share in (one, two):
                old = share.connection
                while share.connection is old:
                    share.read()
            # (The new connection can still be one to the keeper that is dying: its socket closes after those of its runs.)
            after = self.until_keeper_knows(lambda runs: len(runs) == 3 and all(run['use'] for run in runs), one, two)
        self.assertNotEqual(before, after['pid'])
        self.assertEqual({('/one', 3), ('/two', 1), ('/three', 2)}, {(run['group'], run['use']) for run in after['runs']})

    def test_a_run_starts_nothing_before_its_turn_and_what_it_starts_belongs_to_it(self):
        others = [machine.Share(f'/{number}', 64, line='much') for number in range(self.places())]
        for share in others:
            self.addCleanup(share.close)
            self.until(share, lambda may: share.inside)
            os.environ.pop(machine.PLACE)
        with limited.Program(['node', FIXTURES / 'machine-run.cjs', '/last', '4', '0', 'much'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) as node:
            self.assertEqual('Waits for its turn: it is the next one.\n', node.reads(node.stdout.readline))
            others[0].close()
            self.assertGreaterEqual(float(node.reads(node.stdout.readline)), machine.FIRST)
            while node.reads(node.stdout.readline) != 'its turn\n':
                self.assertIsNone(node.poll())
            with mock.patch.dict(os.environ, {machine.PLACE: '1'}):
                share = machine.Share('/last', 64, line='much')
                self.addCleanup(share.close)
                self.assertTrue(share.inside)

    def test_who_waits_comes_in_while_one_that_works_is_stopped(self):
        with limited.Program(['node', FIXTURES / 'machine-run.cjs', '/node', '4', '1', 'much'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT) as node:
            self.until_keeper_knows(lambda runs: runs and runs[0]['use'])
            others = [machine.Share(f'/{number}', 64, line='much') for number in range(self.places())]
            for share in others:
                self.addCleanup(share.close)
            for share in others[:-1]:
                self.until(share, lambda may: share.inside)
            self.until(others[-1], lambda may: others[-1].before == 0)
            node.send_signal(signal.SIGSTOP)
            self.until(others[-1], lambda may: others[-1].inside)

    def test_one_that_was_stopped_when_its_turn_came_has_it_when_it_goes_on(self):
        others = [machine.Share(f'/{number}', 64, line='much') for number in range(self.places())]
        for share in others:
            self.addCleanup(share.close)
            self.until(share, lambda may: share.inside)
            os.environ.pop(machine.PLACE)
        with limited.Program(['node', FIXTURES / 'machine-run.cjs', '/last', '4', '0', 'much'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) as node:
            self.assertEqual('Waits for its turn: it is the next one.\n', node.reads(node.stdout.readline))
            node.send_signal(signal.SIGSTOP)
            others[0].close()
            behind = machine.Share('/behind', 64, line='much')
            self.addCleanup(behind.close)
            self.until(behind, lambda may: behind.inside)  # the place was kept for the stopped one for a while: it has two answers to read at once
            behind.close()
            node.send_signal(signal.SIGCONT)
            while node.reads(node.stdout.readline) != 'its turn\n':
                self.assertIsNone(node.poll())

    def test_a_command_that_works_is_known_to_the_next_keeper(self):
        with limited.Program([sys.executable, machine.__file__, 'much', '--alone', 'slot', 'sh', '-c', 'echo up; read end; exit 3'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as gate:
            self.assertEqual('up\n', gate.reads(gate.stdout.readline))
            before = self.until_keeper_knows(lambda runs: len(runs) == 1)['pid']
            os.kill(before, signal.SIGKILL)
            while self.until_keeper_knows(lambda runs: [run['before'] for run in runs] == [None])['pid'] == before:
                pass
            gate.stdin.write('\n')
            gate.stdin.flush()
            self.assertEqual(3, gate.wait(timeout=limited.HANG))

    def test_when_the_keeper_dies_who_works_goes_on_and_who_waits_waits(self):
        with limited.Program(['node', FIXTURES / 'machine-run.cjs', '/node', '4', '1', 'much'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT):
            self.until_keeper_knows(lambda runs: runs and runs[0]['use'])
            others = [machine.Share(f'/{number}', 64, line='much') for number in range(self.places())]
            for share in others:
                self.addCleanup(share.close)
            for share in others[:-1]:
                self.until(share, lambda may: share.inside)
            self.until(others[-1], lambda may: others[-1].before == 0)

            def right(runs):
                return {run['group']: run['before'] for run in runs} == {'/node': None, **{share.group: None for share in others[:-1]}, others[-1].group: 0}
            before = self.until_keeper_knows(right, *others)['pid']
            os.kill(before, signal.SIGKILL)
            while (machine.look() or {'pid': before})['pid'] == before:
                for share in select.select(others, [], [], 0.01)[0]:
                    share.read()
            self.until_keeper_knows(right, *others)
            self.assertEqual([True] * (len(others) - 1) + [False], [share.inside for share in others])
        self.until(others[-1], lambda may: others[-1].inside)

    def test_three_hundred_runs_some_of_which_are_killed_and_the_keeper_twice(self):
        """Each runs in a process of its own and writes what it does into one pipe. A hundred come at once, and one more for each that ends."""
        many, total = self.places(), 300
        kills = {'waits': set(range(5, total, 10)), 'works': set(range(8, total, 10))}
        reads, writes = os.pipe()
        self.addCleanup(os.close, reads)
        pids, state, heard, tail = {}, {}, [], b''

        def run(number):
            os.write(writes, f'{number} asks\n'.encode())
            share = machine.Share(f'/{number}', 64, line='little' if number % 5 == 4 else 'much')
            os.write(writes, f'{number} waits\n'.encode())
            share.await_turn()
            os.write(writes, f'{number} works\n'.encode())
            while number in kills['works']:
                signal.pause()
            sum(range(300_000))
            os.write(writes, f'{number} ends\n'.encode())
            share.close()

        def start(number):
            pids[number] = os.fork()
            if not pids[number]:
                try:
                    run(number)
                finally:
                    os._exit(0)

        self.addCleanup(lambda: [os.kill(pid, signal.SIGKILL) for pid in pids.values() if pid])
        for number in range(100):
            start(number)
        clock, keepers = machine.Clock(), set()
        while len(pids) < total or any(pids.values()):
            if not select.select([reads], [], [], 1)[0]:
                self.assertLess(clock(), limited.HANG, state)
                continue
            *lines, tail = (tail + os.read(reads, 1 << 16)).split(b'\n')
            for line in lines:
                number, does = line.decode().split()
                number = int(number)
                if not pids[number]:
                    continue  # it wrote that just before it was killed
                state[number] = does
                heard.append((number, does))
                here = [each for each, now in state.items() if now == 'works' and each % 5 != 4]
                self.assertLessEqual(len(here), many)
                if does == 'works' and number % 5 != 4:
                    # Of those who waited when this one came, some can have a place and not have said so yet: no more than there are places.
                    before = [each for each, now in heard[:heard.index((number, 'asks'))] if now == 'waits' == state[each] and each % 5 != 4 and each not in kills['waits']]
                    self.assertLess(len(before), many, f'{number} overtook {before}')
                if number in kills.get(does, ()):
                    state[number] = 'ends'
                    os.kill(pids[number], signal.SIGKILL)
                if state[number] == 'ends':
                    os.waitpid(pids[number], 0)
                    pids[number] = 0
                    if len(pids) < total:
                        start(len(pids))
                    if list(state.values()).count('ends') in (60, 160):
                        keepers.add(machine.look()['pid'])
                        os.kill(machine.look()['pid'], signal.SIGKILL)
        self.assertEqual((2, total), (len(keepers), len(state)))
        self.until_keeper_knows(lambda runs: not runs)
        self.assertEqual(set(), machine.marks())

    def test_a_run_goes_on_alone_where_there_can_be_no_keeper(self):
        for setting in ({'JE_TEST_MACHINE': 'off'}, {'JE_TEST_MACHINE': '', 'JE_TEST_RUN': 'its share is there'}):
            with self.subTest(setting), mock.patch.dict(os.environ, setting):
                self.assertEqual(64, self.python('/one', 64).may)
                ran = limited.run(['node', FIXTURES / 'machine-run.cjs', '/one', '8', '0'], input='', capture_output=True, text=True)
                self.assertEqual('8\n', ran.stdout)

    def test_a_keeper_that_nobody_needs_ends(self):
        listener = self.enterContext(machine.socket.socket(machine.socket.AF_UNIX))  # as keep() makes it
        listener.bind(machine.address())
        listener.listen()
        with mock.patch.object(machine, 'LINGER', 0.01):
            machine.Keeper(listener, 4, None).go()  # returns


class BudgetTests(unittest.TestCase):
    """What a run lets begin with the cores that it may use (runner/all/budget.mjs)."""

    def test_fewer_cores_stop_nothing_and_a_process_that_is_there_goes_before_one_that_would_be_started(self):
        ran = limited.run(['node', FIXTURES / 'budget.mjs'], capture_output=True, text=True, check=True)
        self.assertEqual({'said': [
            'two cores:', 'one', 'two', 'one core:', 'one ends:', 'two ends:', 'three',
            'others ask:', 'three goes on:', 'four', 'two cores again:', 'start', 'one more:', 'not never'],
            'use': {'use': 2, 'want': 2}}, json.loads(ran.stdout))


if __name__ == '__main__':
    unittest.main()
