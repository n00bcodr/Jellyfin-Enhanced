#!/usr/bin/env python3
"""Every backend test, as fast as this machine allows: the everyday alternative to `dotnet test`.

    python3 tests/backend/fast.py                       the whole suite
    python3 tests/backend/fast.py SpoilerGuard Seerr    only tests whose full name contains one of these texts
    python3 tests/backend/fast.py --trx out.trx         also write a TRX (class, name, outcome, duration, message)
    python3 tests/backend/fast.py --results out.txt     also write `<total> <passed>` and PASS|FAIL|SKIP lines, as the gates read them
    python3 tests/backend/fast.py --rebuild             force a full build first

Exit code: 0 all passed, 1 a test failed or a test did not run, 2 the build failed, this machine lacks a library, or no test matches.

It builds only what changed (fast_build.py), then starts a few processes of the test assembly (Runner/FastHost.cs) and
hands them the classes one by one, longest first. The isolation is xUnit's: a class of the `Plugin singleton`
collection runs with nothing else in its process, which has its own plugin singleton; the other classes run several at
once in one process. When those are done that process helps with the rest. Each result is checked against the discovered
tests: one that is missing, or a process that dies or hangs, fails the run.
"""
import argparse
import contextlib
import datetime
import fcntl
import json
import os
import re
import resource
import selectors
import shutil
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import termios
import time
import uuid
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path

import fast_build
from fast_build import OUT, ROOT, RUN
from fast_link import LOCAL, Link
import fast_link
sys.path.append(str(ROOT / 'tests/runner'))
import needs

DURATIONS = OUT / 'durations.json'
SEED = ROOT / 'tests/backend/singleton-durations.json'
SHM = '/dev/shm'
SHM_NEEDED = 3 << 30  # a whole run: its processes take about 2.5 GB, its files 20 MB
FOLDER = 'je-backend-tests-'
# Seconds of a clock that goes slower on a busy machine and stands while the machine or this run does (tests/runner/all/machine.py, Clock):
HANG = 300  # without any sign of life from a process that has work; only a guard, no test is that slow
EXIT = 15  # a local process gets to end after its work is done or its connection closed
# Measured on the whole suite: together they save a third of its CPU time. A test process lives for seconds, so profiling
# and re-optimizing its code never pays off; idle pool threads spun; a 128 MB nursery saves most collections.
# (The runtime reads these numbers as hexadecimal.)
RUNTIME = {'DOTNET_TieredPGO': '0', 'DOTNET_TC_CallCountThreshold': '2000', 'DOTNET_ThreadPool_UnfairSemaphoreSpinLimit': '0',
           'DOTNET_EnableWriteXorExecute': '0', 'DOTNET_gcConcurrent': '0', 'DOTNET_GCgen0size': '8000000'}


STARTED = 3  # seconds of work, on a quiet machine, that another process is started for when only some tests run
MEMORY = 700  # MB a test process needs, for a run that shares the machine with other suites


def plan(tests, patterns, seconds, processes):
    """-> work units {id, class, tests (None = the whole class), alone, owed: Counter of test names, cost}, longest first."""
    classes = []
    for t in tests:
        owed = Counter(n for n in t['tests'] if not patterns or any(p in n for p in patterns))
        if owed:
            each = seconds.get(t['name'], 0) / len(set(t['tests'])) or 0.005
            cost = {n: seconds.get(n, each) * k for n, k in owed.items()}
            classes.append((t['name'], t['alone'], owed, cost, sum(owed.values()) == len(t['tests'])))
    # A class that would outlast its fair share is handed out in parts. Only `alone` classes: those tests already have
    # a process to themselves, so two parts cannot meet. Tests of one class share no state (xUnit makes an instance per
    # test), and a part is what `--filter` on those tests would run.
    limit = max(1.0, sum(sum(cost.values()) for _, alone, _, cost, _ in classes if alone) / processes / 3)
    units = []
    for name, alone, owed, cost, whole in classes:
        parts = min(len(owed), processes, max(1, round(sum(cost.values()) / limit))) if alone else 1
        bins = [[0.0, []] for _ in range(parts)]
        for n in sorted(owed, key=lambda n: (-cost[n], n)):
            lightest = min(bins, key=lambda b: b[0])
            lightest[0] += cost[n]
            lightest[1].append(n)
        units += [{'class': name, 'tests': None if parts == 1 and whole else names, 'alone': alone,
                   'owed': Counter({n: owed[n] for n in names}), 'cost': load} for load, names in bins]
    units.sort(key=lambda u: (-u['cost'], u['class']))
    for i, u in enumerate(units):
        u['id'] = i
    return units


def worth_starting(units, most):
    """How many processes a run of selected tests starts for the classes that run alone, `most` at most: a start, and compiling the
    same methods once more, costs two seconds of processor time. None when the process of the other classes can do them afterwards."""
    alone = [u['cost'] for u in units if u['alone']]
    return min(most, max(round(sum(alone) / STARTED), int(len(alone) == len(units))))


def memory_available():
    """Bytes of memory a run can still take: what the machine has, or what a control group around this process leaves."""
    free = int(re.search(r'MemAvailable:\s+(\d+)', Path('/proc/meminfo').read_text())[1]) << 10
    top = Path('/sys/fs/cgroup')
    group = top / Path('/proc/self/cgroup').read_text().strip().rpartition('::/')[2]
    for at in (group, *group.parents):
        if at == top:
            break
        try:
            limit = (at / 'memory.max').read_text().strip()
            if limit != 'max':
                cache = re.search(r'^inactive_file (\d+)', (at / 'memory.stat').read_text(), re.MULTILINE)
                free = min(free, int(limit) - int((at / 'memory.current').read_text()) + int(cache[1]))
        except (OSError, TypeError, ValueError):
            pass
    return free


def temporary_root():
    """Where the tests keep their files: in memory when there is plenty. The plugin flushes every save to the disk, and
    how long a disk takes for that depends on who else uses it."""
    try:
        memory = os.statvfs(SHM)
        if os.access(SHM, os.W_OK) and min(memory.f_bavail * memory.f_frsize, memory_available()) > SHM_NEEDED:
            return SHM
    except (OSError, TypeError, ValueError):
        pass
    return tempfile.gettempdir()


@contextlib.contextmanager
def temporary_folder():
    """A folder for the files of one run, removed with it. Its lock says that the run is alive: a run that was killed
    cannot clean up, so the next one removes the folders whose lock is free."""
    root = temporary_root()
    for left in {*Path(SHM).glob(FOLDER + '*'), *Path(root).glob(FOLDER + '*')}:
        try:
            lock = os.open(left, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        except OSError:  # gone by now, or another user's
            continue
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            shutil.rmtree(left, ignore_errors=True)
        except BlockingIOError:  # in use
            pass
        finally:
            os.close(lock)
    while True:
        folder = Path(tempfile.mkdtemp(prefix=FOLDER, dir=root))
        try:
            lock = os.open(folder, os.O_RDONLY)
        except FileNotFoundError:  # another run took it for a leftover before it was locked
            continue
        fcntl.flock(lock, fcntl.LOCK_EX)
        if folder.exists():
            break
        os.close(lock)
    try:
        yield folder
    finally:
        shutil.rmtree(folder, ignore_errors=True)
        os.close(lock)


def end_on_signals():
    """`timeout`, a closed terminal and a stopped job end a run like Ctrl+C does: its processes stop, its files go."""
    signals = signal.SIGTERM, signal.SIGHUP

    def end(number, _):
        for each in signals:  # `timeout` sends it twice: once is enough, the clean-up must not be interrupted
            signal.signal(each, signal.SIG_IGN)
        sys.exit(128 + number)
    for each in signals:
        if signal.getsignal(each) == signal.SIG_DFL:  # `nohup` ignores SIGHUP
            signal.signal(each, end)


def trx_text(text):
    """vstest writes a character XML 1.0 lacks, and each half of a surrogate pair, as \\uXXXX. Same here, so that a
    test has the same name whichever runner reported it."""
    return re.sub('[^\t\n\r\x20-\ud7ff\ue000-\ufffd]', lambda m: ''.join(
        f'\\u{int.from_bytes(pair, "big"):04x}' for pair in zip(*[iter(m[0].encode('utf-16-be', 'surrogatepass'))] * 2)), text)


def test_environment():
    return {k: v for k, v in os.environ.items() if not k.startswith(('JE_UPDATE_', 'JE_ARCH_', 'JE_BENCH_', 'JE_BUNDLE_OUT'))} | RUNTIME | {'DOTNET_NOLOGO': '1'}


def failure(name, seconds, message, stack=None, output=None):
    """One failure as `dotnet test` prints it (vstest's console logger): the tools that read its log read this one too."""
    total = int(seconds * 1000)
    parts = [(total // 3600000, 'h'), (total // 60000 % 60, 'm'), (total // 1000 % 60, 's'), (total % 1000 if total < 60000 else 0, 'ms')]
    lines = [f'  Failed {name} [{" ".join(f"{n} {unit}" for n, unit in parts if n) or "< 1 ms"}]', '  Error Message:', f'   {(message or "").rstrip()}']
    if stack and stack.strip():
        lines += ['  Stack Trace:', f'  {stack.rstrip()}']
    if output and output.strip():
        lines += ['  Standard Output Messages:', *(f' {line}' for line in output.rstrip().splitlines())]
    return '\n'.join(lines) + '\n'


def with_real_paths(text):
    """The compiler calls the checkout /_/ (fast_build.py). An exception's text has the names it gave to the files."""
    return text.replace(' in /_/', f' in {ROOT}/')


def keep_memory(pid, folder):
    """Has a .NET process write its memory to a file, and says where: only in there is what a test that stands still waits for.
    The runtime does it itself when asked at its diagnostics socket (dotnet/diagnostics, ipc-protocol.md, CreateCoreDump)."""
    path = OUT / 'stood-still.dmp'  # only the last one: it has hundreds of megabytes
    name = f'{path}\0'
    body = struct.pack('<I', len(name)) + name.encode('utf-16-le') + struct.pack('<II', 2, 0)  # 2: with the heap
    try:
        with socket.socket(socket.AF_UNIX) as runtime:
            runtime.settimeout(60)
            runtime.connect(str(next(Path(folder).glob(f'dotnet-diagnostic-{pid}-*-socket'))))
            path.unlink(missing_ok=True)
            runtime.sendall(b'DOTNET_IPC_V1\0' + struct.pack('<HBBH', 20 + len(body), 1, 1, 0) + body)
            answer = runtime.recv(24)
        if answer[16:18] == b'\xff\x00' and path.exists():
            return f'{path.relative_to(ROOT)} (tests/backend/README.md says how to read it)'
        return f'not kept, .NET answered {answer[16:].hex()}'
    except (OSError, StopIteration) as error:
        return f'not kept ({str(error) or "it does not listen"})'


class Worker:
    host, memory, asked, closed, ended, stood = LOCAL, None, 0, False, False, ''
    core = None  # the share of what it has just done: its start, or a class

    def __init__(self, index, dotnet, path, folder, environment):
        self.log = folder / f'worker-{index}.log'
        self.files = environment.get('TMPDIR', '/tmp')
        self.alone, self.busy, self.buffer, self.open, self.connection, self.seen = True, {}, b'', True, None, 0
        with open(self.log, 'wb') as log:
            self.process = subprocess.Popen([dotnet, 'exec', str(RUN / 'JE.Tests.dll'), 'work', path], cwd=ROOT, env=environment,
                                            stdin=subprocess.DEVNULL, stdout=log, stderr=log)

    def said(self):
        """What the process wrote; .NET puts the reason of a crash first and then a stack of any length."""
        lines = with_real_paths(self.log.read_text(errors='replace')).splitlines()
        return '\n'.join(lines if len(lines) <= 40 else [*lines[:20], f'... {len(lines) - 40} lines ...', *lines[-20:]])

    def look(self):
        """Before it is ended for standing still, for its log: is it held from outside, or what does it wait for?"""
        def read(path):
            try:
                return ' '.join(path.read_text().split())
            except (OSError, ValueError) as error:
                return f'({error})'

        def state(at):
            return f'{read(at / "comm")}: {(re.search(r"State: (.*?) Tgid", read(at / "status")) or ["", "?"])[1]}, in {read(at / "wchan")}'
        process = Path(f'/proc/{self.process.pid}')
        name = read(process / 'cgroup').rpartition('::')[2]
        group = Path(f'/sys/fs/cgroup{name}')
        hand = sorted(test for unit in self.busy.values() for test in (unit['owed'] - unit['got']).elements())
        lines = [f'Process {self.process.pid} before it was ended, {state(process)}',
                 f'  its group {name}: cgroup.freeze {read(group / "cgroup.freeze")}; {read(group / "cgroup.events")}; {read(group / "cpu.stat")}']
        if times := [at.groups() for at in (re.match(r'(\d+) (\d+) ', read(at / 'schedstat')) for at in process.glob('task/*')) if at]:
            ran, waited = (sum(map(int, column)) / 1e9 for column in zip(*times))
            lines.append(f'  its own threads ran for {ran:.1f} s and waited {waited:.1f} s for a processor since they started')
        with contextlib.suppress(OSError):  # gone meanwhile
            if self.connection:
                unread = int.from_bytes(fcntl.ioctl(self.connection, termios.TIOCOUTQ, bytes(4)), sys.byteorder)
                lines.append(f'  it has {"not " if unread else ""}read all it was sent')
        threads = Counter(state(at) for at in process.glob('task/*') if at.name != process.name)
        lines += [f'  {number} x thread {text}' for text, number in sorted(threads.items())]
        lines.append(f'  its memory: {keep_memory(self.process.pid, self.files)}')
        lines.append(f'  tests in hand: {len(hand)}' + ''.join(f'\n    {test}' for test in hand[:5]) + (f'\n    and {len(hand) - 5} more' if len(hand) > 5 else ''))
        return '\n'.join(lines) + '\n'


class Elsewhere(Worker):
    """A test process on another machine of the run (fast_link.py). It can vanish with its machine: what it had not
    finished then runs again here, so the results of a piece of work count when all of it is done."""

    def __init__(self, host, link, on_end):
        self.host, self.process = host, None
        self.alone, self.busy, self.buffer, self.open, self.seen = True, {}, b'', True, 0
        self.connection = link.command(host, ['python3', 'tests/backend/fast.py', '--elsewhere', 'work'], lambda code, lost: on_end(self, code, lost))

    def said(self):
        return f'(on {self.host}; its output is in the log above, where /_/ is the checkout)'

    def look(self):
        return ''


class Run:
    def __init__(self, units, singles, slots, say, dotnet='dotnet', link=None, tests=None, spare=0):
        self.clock, self.now, self.next_look = fast_link.machine.Clock(), 0, 0  # `now`: its time at this turn of the loop
        self.spare = spare  # so many more processes start when all have ended and something is left that nobody does
        self.link, self.tests, self.selector, self.workers, self.starting = link or Link(None), tests, selectors.DefaultSelector(), [], 0
        self.link.on_host = self.host
        self.units, self.slots, self.say, self.dotnet = units, slots, say, dotnet
        self.queue = {alone: [u for u in units if u['alone'] == alone] for alone in (True, False)}
        self.results, self.problems, self.stats, self.unit_seconds, self.elsewhere = [], [], [], {}, Counter()
        self.count = min(singles, len(self.queue[True])) + (1 if self.queue[False] else 0)

    def problem(self, name, message, stack=None, unit=None, test=None):
        """A failure that is no test's result. It gets a name of its own, or the name of the `test` that has no result."""
        self.problems.append({'test': name, 'message': message, 'stack': stack, 'class': unit['class'] if unit else name,
                              'again': test.split('(')[0] if test else unit and unit['class'] + '.'})
        self.say(failure(name, 0, message, stack))

    def broken(self, unit, where, message, stack=None):
        self.problem(f'{unit["class"]} ({where})', message, stack, unit)

    def unreported(self, unit, why, details=''):
        for test in sorted((unit['owed'] - unit['got']).elements()):
            self.problem(test, f'This test gave no result: {why}.{details}', None, unit, test)
            details = ''

    def feed(self, worker):
        try:
            self.hand_out(worker)
        except OSError:  # it died just now: go() reads the end of its connection next, and reports what it was busy with
            pass
        self.let_go(worker)

    def let_go(self, worker):
        core, worker.core = worker.core, None
        self.link.free(core)

    def hand_out(self, worker):
        while worker.open:
            if not worker.alone and not self.queue[False] and not worker.busy:
                worker.alone = True
            if len(worker.busy) + worker.asked >= (1 if worker.alone else self.slots):
                return
            if not self.queue[worker.alone]:
                if not worker.busy and not worker.asked:
                    worker.open = False
                    worker.seen = self.now
                    worker.connection.shutdown(socket.SHUT_WR)
                return
            worker.asked += 1
            core, worker.core = worker.core, None
            self.link.ask(lambda share: self.give(worker, share), worker.host, after=core, cpu=1, seconds=self.left(worker.alone))

    def left(self, alone):
        """How long this queue still takes with everyone who works on it: a full run first starts what takes longest."""
        queue, workers = self.queue[alone], sum(w.open and w.alone == alone for w in self.workers)
        return max(queue[0]['cost'], sum(u['cost'] for u in queue) / max(1, workers * (1 if alone else self.slots)))

    def give(self, worker, share):
        worker.asked -= 1
        if worker.closed or not worker.open:  # it ended, or its machine went away
            self.link.free(share)
            return
        if worker.alone and worker.busy:  # asked for while it still ran several at once; it asks again when this is done
            self.link.free(share)
            return
        if share is None or not self.queue[worker.alone]:  # others took the rest; it ends, or gets what came back since
            self.link.free(share)
            self.feed(worker)
            return
        unit = self.queue[worker.alone].pop(0)
        if not (self.queue[True] or self.queue[False]):
            self.link.cancel()
        worker.busy[unit['id']] = unit | {'got': Counter(), 'share': share, 'held': []}
        worker.seen = self.now  # it may have waited long for its share
        try:
            worker.connection.sendall(json.dumps({k: unit[k] for k in ('id', 'class', 'tests')}).encode() + b'\n')
        except OSError:
            pass  # it is gone, which its connection says next: `over` deals with all it had

    def receive(self, worker, message):
        worker.seen = self.now
        message |= {k: with_real_paths(v) for k, v in message.items() if k in ('message', 'stack', 'output') and v}
        kind, unit = message['type'], worker.busy.get(message.get('id'))
        if unit is None and 'id' in message:  # said just before it was ended for standing still: its tests have failed already
            return
        if worker.host != LOCAL and kind in ('result', 'error'):
            unit['held'].append(message)
            return
        if kind == 'done':
            for held in unit['held']:
                self.count_in(unit, held)
            self.let_go(worker)
            worker.core = unit['share']
        self.count_in(unit, message, worker)

    def count_in(self, unit, message, worker=None):
        kind = message['type']
        if kind == 'result':
            unit['got'][message['test']] += 1
            self.results.append(message | {'class': unit['class']})
            if message['outcome'] == 'FAIL':
                self.say(failure(message['test'], message['seconds'], message['message'], message['stack'], message['output']))
        elif kind == 'error':
            self.broken(unit, message['where'], message['message'], message['stack'])
        elif kind == 'done':
            del worker.busy[message['id']]
            self.elsewhere[worker.host] += worker.host != LOCAL
            self.unit_seconds[message['id']] = message['seconds']
            self.link.progress(done=len(self.unit_seconds), total=len(self.units), failed=sum(r['outcome'] == 'FAIL' for r in self.results) + len(self.problems))
            self.unreported(unit, 'its class ended without one')
            for test in sorted((unit['got'] - unit['owed']).elements()):
                self.broken(unit, 'a result nobody asked for', f'{test} was not discovered, or not that often.')
        elif kind == 'stats':
            self.stats.append(message)

    def lost(self, worker, why, look=''):
        details = f'\n{look}{worker.said()}'
        for unit in worker.busy.values():
            if unit['owed'] == unit['got']:
                self.broken(unit, 'after its last test', f'{why}.{details}')
            self.unreported(unit, why, details)
            details = ''  # once is enough: every class it was busy with gives the same reason
            self.link.free(unit['share'])
        worker.busy, worker.open = {}, False

    def host(self, name, cores):
        """Another machine joined: once its build has the same tests as this one, start test processes there."""
        listing = b''

        def read():
            nonlocal listing
            if stream.fileno() < 0:  # `ready` came first and has read it all
                return
            data = stream.recv(1 << 20)
            listing += data
            if not data:
                self.selector.unregister(stream)
                stream.close()

        def ready(code, lost):
            self.starting -= 1
            if lost:
                return
            while stream.fileno() >= 0:
                read()
            if code or json.loads(listing) != self.tests:
                self.say(f'No backend tests on {name}: ' + (f'its build failed (exit {code})' if code else 'its build has other tests than this one'))
                return
            for _ in range(min(max(1, min(2, cores // 3)), len(self.queue[True])) + bool(self.queue[False])):
                self.ask_process(lambda: self.join(Elsewhere(name, self.link, self.over)), name)
        self.starting += 1
        stream = self.link.command(name, ['python3', 'tests/backend/fast.py', '--elsewhere', 'build'], ready)
        self.selector.register(stream, selectors.EVENT_READ, read)

    def ask_process(self, start, host=LOCAL):
        """Starts a test process when its machine has the memory for it."""
        self.starting += 1

        def room(memory):
            def go(core):
                self.starting -= 1
                if core is None or not (self.queue[True] or self.queue[False]):
                    self.link.free(core)
                    self.link.free(memory)
                    return
                worker = start()
                worker.memory = memory
                if worker.connection:  # another machine's: it is fed already, and starts when its first class comes
                    self.link.free(core)
                else:
                    worker.core = core
            if memory is None:
                go(None)
            else:
                self.link.ask(go, host, cpu=1, seconds=1000, starts=True)
        self.link.ask(room, host, mb=MEMORY, seconds=1)

    def join(self, worker):
        """The first process of a machine runs the parallel classes, the others start on the classes that run alone."""
        worker.alone = any(not w.alone for w in self.workers if w.host == worker.host and w.open and w is not worker) or not self.queue[False]
        if worker not in self.workers:
            self.workers.append(worker)
        self.selector.register(worker.connection, selectors.EVENT_READ, worker)
        self.feed(worker)
        return worker

    def over(self, worker, code, lost):
        """The process ended, or its machine is gone."""
        while not worker.closed and not lost and self.take(worker):
            pass
        if not worker.closed:
            self.hang_up(worker)
        worker.ended = True
        self.link.free(worker.memory)
        self.let_go(worker)
        if lost:
            for unit in worker.busy.values():
                self.link.free(unit['share'])
                self.queue[unit['alone']].insert(0, next(u for u in self.units if u['id'] == unit['id']))
            if worker.busy:
                self.say(f'{worker.host} went away: {", ".join(sorted(u["class"] for u in worker.busy.values()))} again here')
            worker.busy, worker.open = {}, False
            self.start_here()
        elif worker.busy:
            self.lost(worker, f'the test process died (exit {code})', worker.stood)
        elif code:
            why = f'did not end (exit {code})' if worker.stood else f'ended with exit {code}'
            self.problem('test process', f'{why}\n{worker.stood}{worker.said()}')

    def take_over(self):
        """When all processes have ended, in whatever way, and something is left, those that were put by start. All at once and only this
        time: where every class stands still, each of them one after another would take five minutes."""
        left = len(self.queue[True]) + bool(self.queue[False])
        if left and self.spare and not self.starting and not any(w.open and not w.ended for w in self.workers):
            for _ in range(min(left, self.spare)):
                self.start_here()
            self.spare = 0

    def hang_up(self, worker):
        self.selector.unregister(worker.connection)
        worker.connection.close()
        worker.connection, worker.closed = None, True

    def take(self, worker):
        """Reads what the process sent; False at the end of it."""
        try:
            data = worker.connection.recv(1 << 20)
        except ConnectionError:
            data = b''
        *lines, worker.buffer = (worker.buffer + data).split(b'\n')
        for line in lines:
            self.receive(worker, json.loads(line))
        if data:
            self.feed(worker)
        else:
            self.hang_up(worker)
        return bool(data)

    def go(self):
        with temporary_folder() as folder:
            # Not in work() itself: a signal that comes just as a loop goes round skips the `finally` around that loop
            # (CPython 3.14 does not count the jump as part of the `try`), but never that of the caller.
            try:
                self.work(folder)
            finally:
                for worker in self.workers:
                    if worker.process and worker.process.poll() is None:
                        worker.process.kill()
                        worker.process.wait()

    def work(self, folder):
        environment = test_environment() | {'TMPDIR': str(folder)}
        listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        directory = os.open(folder, os.O_RDONLY)
        path = f'/proc/{os.getpid()}/fd/{directory}/work'  # 107 bytes at most; the folder's own path can be longer
        listener.bind(path)
        listener.listen(128)
        selector, workers = self.selector, self.workers
        selector.register(listener, selectors.EVENT_READ)
        def hear():
            before = self.link.socket
            self.link.read()
            if self.link.socket is not before:
                selector.unregister(before)
                if self.link.socket:
                    selector.register(self.link.socket, selectors.EVENT_READ, hear)
        if self.link.socket:
            selector.register(self.link.socket, selectors.EVENT_READ, hear)
        waiting = {}

        def start():
            worker = Worker(len(workers), self.dotnet, path, folder, environment)
            worker.seen = self.now
            workers.append(worker)
            waiting[worker.process.pid] = worker
            return worker
        self.start_here = lambda: self.ask_process(start)
        try:
            for _ in range(self.count):
                self.start_here()
            # A machine that is still building when the work is done is not waited for.
            while any(not w.ended for w in workers) or ((self.queue[True] or self.queue[False]) and (self.starting or self.link.streams)):
                timeout = 0.05 if any(w.process and w.closed and not w.ended for w in workers) else min(1, EXIT)
                events = selector.select(timeout=timeout)
                if time.monotonic() >= self.next_look:
                    self.now, self.next_look = self.clock(), time.monotonic() + 0.05
                for key, _ in events:
                    if key.fileobj is listener:
                        connection, _ = listener.accept()
                        pid = int.from_bytes(connection.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12)[:4], sys.byteorder)
                        worker = waiting.pop(pid)
                        worker.connection, worker.seen = connection, self.now
                        self.join(worker)
                    elif callable(key.data):
                        key.data()
                    elif key.data.connection and not self.take(key.data) and key.data.host == LOCAL:
                        key.data.seen = self.now
                for pid, worker in list(waiting.items()):
                    if worker.process.poll() is not None:
                        del waiting[pid]
                        worker.ended = True
                        self.let_go(worker)
                        self.problem('test process', f'did not start (exit {worker.process.returncode})\n{worker.stood}{worker.said()}')
                    elif self.now - worker.seen > HANG and not worker.stood:
                        worker.stood = worker.look()
                        worker.process.kill()  # it runs and never connected
                for worker in workers:
                    if worker.process and worker.closed and not worker.ended:
                        if (code := worker.process.poll()) is not None:
                            self.over(worker, code, False)
                        elif self.now - worker.seen > EXIT and not worker.stood:
                            worker.stood = worker.look()
                            worker.process.kill()
                    elif worker.connection and worker.busy and self.now - worker.seen > HANG:
                        self.lost(worker, f'the test process gave no sign of life for {HANG} s and was stopped', worker.look())
                        if worker.process:
                            worker.process.kill()
                        else:
                            worker.connection.shutdown(socket.SHUT_RDWR)
                    elif worker.process and worker.connection and not worker.open and not worker.busy and self.now - worker.seen > EXIT and not worker.stood:
                        worker.stood = worker.look()
                        worker.process.kill()
                self.take_over()
        finally:
            listener.close()
            os.close(directory)
        for unit in self.queue[True] + self.queue[False]:
            self.unreported(unit | {'got': Counter()}, 'no test process was left to run it')


def write_trx(path, run, started, finished):
    ns = 'http://microsoft.com/schemas/VisualStudio/TeamTest/2010'
    ET.register_namespace('', ns)
    outcome = {'PASS': 'Passed', 'FAIL': 'Failed', 'SKIP': 'NotExecuted'}
    root = ET.Element(f'{{{ns}}}TestRun', id=str(uuid.uuid4()), name='tests/backend/fast.py')

    def add(parent, tag, text=None, **attributes):
        element = ET.SubElement(parent, f'{{{ns}}}{tag}', attributes)
        if text is not None:
            element.text = trx_text(text)
        return element

    add(root, 'Times', start=started, finish=finished)
    results, definitions = add(root, 'Results'), add(root, 'TestDefinitions')
    rows = [(r['class'], r['method'], trx_text(r['test']), outcome[r['outcome']], r['seconds'], r['message'], r['stack'], r['output']) for r in run.results]
    rows += [(p['class'], 'error', trx_text(p['test']), 'Failed', 0, p['message'], p['stack'], None) for p in run.problems]
    for cls, method, name, result, seconds, message, stack, output in rows:
        test, execution = str(uuid.uuid4()), str(uuid.uuid4())
        duration = str(datetime.timedelta(seconds=round(seconds, 6)))
        row = add(results, 'UnitTestResult', executionId=execution, testId=test, testName=name, duration=duration, outcome=result)
        if message or output:
            details = add(row, 'Output')
            if output:
                add(details, 'StdOut', output)
            if message:
                info = add(details, 'ErrorInfo')
                add(info, 'Message', message)
                if stack:
                    add(info, 'StackTrace', stack)
        definition = add(definitions, 'UnitTest', name=name, id=test)
        add(definition, 'Execution', id=execution)
        add(definition, 'TestMethod', className=cls, name=method, codeBase=str(RUN / 'JE.Tests.dll'))
    count = Counter(r[3] for r in rows)
    summary = add(root, 'ResultSummary', outcome='Failed' if count['Failed'] else 'Completed')
    add(summary, 'Counters', total=str(len(rows)), executed=str(len(rows) - count['NotExecuted']), passed=str(count['Passed']),
        failed=str(count['Failed']), notExecuted=str(count['NotExecuted']))
    ET.ElementTree(root).write(path, encoding='utf-8', xml_declaration=True)


def write_results(path, run):
    lines = [f'{r["outcome"]} {trx_text(r["test"])}' for r in run.results] + [f'FAIL {trx_text(p["test"])}' for p in run.problems]
    passed = sum(line.startswith('PASS ') for line in lines)
    Path(path).write_text('\n'.join([f'{len(lines)} {passed}', *lines]) + '\n', encoding='utf-8')


def load_seconds(*paths):
    """Seconds per test (or class) from the last runs; they only decide the order."""
    out = {}
    for path in paths or (SEED, DURATIONS):
        try:
            out |= json.loads(path.read_text())
        except (OSError, ValueError):
            pass
    return out


def quiet_seconds(tests):
    """Seconds per class on a quiet machine. On a busy one seven tests of a tenth of a second took nineteen, which says nothing about
    how many processes they are worth, so a class that SEED does not know yet counts like the average of those it knows."""
    seed = load_seconds(SEED)
    average = sum(seed.values()) / max(1, len(seed))
    return {t['name']: seed.get(t['name'], average) for t in tests}


def what_runs(tests, patterns, asked, most):
    """-> (the units, how many processes for the classes that run alone): as many as somebody asked for, or `most`, but for a few
    tests as many as they are worth."""
    processes = asked or most
    if patterns and not asked:
        processes = worth_starting(plan(tests, patterns, quiet_seconds(tests), most), most)
    return plan(tests, patterns, load_seconds(), max(1, processes)), processes


def main():
    cores = os.cpu_count() or 4
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('patterns', nargs='*', help='run only tests whose full name contains one of these')
    most = max(1, min(5 if os.environ.get('JE_TEST_BUDGET') else 2, cores // 2))
    ap.add_argument('--processes', type=int, help=f'processes for the Plugin singleton classes (default: {most}, for selected tests as many as their work is worth)')
    ap.add_argument('--slots', type=int, default=max(2, min(12, cores // 3)), help='other classes at once, in one more process (default: %(default)s)')
    ap.add_argument('--trx')
    ap.add_argument('--results')
    ap.add_argument('--rebuild', action='store_true')
    ap.add_argument('--elsewhere', choices=['build', 'work'], help='what a full run (tests/all.mjs) starts on another machine')
    ap.add_argument('--stats', action='store_true', help='also print the slowest units and what each process spent on JIT and GC')
    a = ap.parse_args()
    end_on_signals()
    t0 = time.monotonic()
    say = lambda text: print(text, file=sys.stderr, flush=True)
    if missing := needs.missing('fontconfig'):
        say('\n'.join(missing))
        if not a.patterns:  # some named tests do without it
            return 2
    if a.elsewhere == 'work':
        with temporary_folder() as folder:
            return fast_link.work([fast_build.runtime(say, build=False), 'exec', str(RUN / 'JE.Tests.dll'), 'work'], test_environment(), ROOT, folder)
    link = Link('test:backend')
    if not a.elsewhere:
        link.share_machine('test:backend', 'little' if a.patterns else 'much', say)
    try:
        tests, lock, how = fast_build.ensure(a.rebuild, say, whole=not a.patterns, patterns=a.patterns)
        dotnet = fast_build.runtime(say, build=not a.patterns)
    except fast_build.BuildError as error:
        say(str(error))
        return 2
    if a.elsewhere:
        print(json.dumps(tests))
        return 0
    t1 = time.monotonic()
    units, processes = what_runs(tests, a.patterns, a.processes, most)
    if not units:
        say(f'No test matches {a.patterns}.')
        return 2
    before = resource.getrusage(resource.RUSAGE_CHILDREN)
    started = datetime.datetime.now().astimezone()
    run = Run(units, processes, a.slots, say, dotnet, link, tests, spare=a.processes or most)
    run.go()
    used = resource.getrusage(resource.RUSAGE_CHILDREN)
    finished = datetime.datetime.now().astimezone()
    t2 = time.monotonic()
    lock.close()
    count = Counter(r['outcome'] for r in run.results)
    if a.trx:
        write_trx(a.trx, run, started.isoformat(), finished.isoformat())
    if a.results:
        write_results(a.results, run)
    if run.results:
        seconds = Counter()
        for r in run.results:
            seconds[r['test']] = max(seconds[r['test']], r['seconds'])
        try:
            known = json.loads(DURATIONS.read_text())
        except (OSError, ValueError):
            known = {}
        DURATIONS.write_text(json.dumps(known | {k: round(v, 4) for k, v in seconds.items()}))
    if a.stats:
        for u in sorted(units, key=lambda u: -run.unit_seconds.get(u['id'], 0))[:20]:
            say(f'{run.unit_seconds.get(u["id"], 0):7.2f} s {"alone   " if u["alone"] else "parallel"} {u["class"]}{"" if u["tests"] is None else f" ({len(u['owed'])} tests)"}')
        for s in run.stats:
            say(f'process: JIT {s["jit"]:.1f} s for {s["methods"]} methods, GC pauses {s["pause"]:.1f} s, {s["allocated"]} MB allocated')
    failed = count['FAIL'] + len(run.problems)
    if failed:
        again = sorted({f'{r["class"]}.{r["method"]}' for r in run.results if r['outcome'] == 'FAIL'} | {p['again'] for p in run.problems if p['again']})
        if again:
            say(f'Again{f" (the first 10 of {len(again)})" if len(again) > 10 else ""}: python3 tests/backend/fast.py {" ".join(again[:10])}\n')
    cpu = used.ru_utime + used.ru_stime - before.ru_utime - before.ru_stime
    say(f'{"Failed" if failed else "Passed"}!  - Failed: {failed}, Passed: {count["PASS"]}, Skipped: {count["SKIP"]}, Total: {len(run.results) + len(run.problems)}, '
        f'Duration: {t2 - t1:.1f} s in {sum(w.host == LOCAL for w in run.workers)} processes ({cpu:.0f} s CPU)' + ''.join(f', {count} of {len(units)} pieces on {host.split(":")[0]}' for host, count in run.elsewhere.items() if count) + f', build: {t1 - t0:.1f} s ({how})')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
