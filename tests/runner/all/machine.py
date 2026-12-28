#!/usr/bin/env python3
"""The cores of this machine for everything of one user that runs tests on it at the same time, in whatever checkout.

    python3 tests/runner/all/machine.py          who uses how much right now
    python3 tests/runner/all/machine.py much [--since <time>] [--of <pid>] [--alone <word>] <command>...    runs it when its turn has
          come, as one run with all that it starts. `since`: when it first asked, if not now. `of`: who wants it, whose child
          this is; when that one has ended, the command is not begun any more. `alone`: beside no other with this word
    python3 tests/runner/all/machine.py keep     the keeper; whoever needs one and finds none starts it, and it ends by itself

One process, the keeper, says how many cores each run may use. A run (machine.cjs, or `Share` below) stays connected to it
and says how many it could use (`want`) and how many it does (`use`), a line of JSON whenever that changes; the keeper
answers with how many it `may`. Which test gets them is the run's own matter (budget.mjs). What a run has is free when its
connection ends, so however it dies. The socket has only a name, with the number of the user in it (Linux's abstract
sockets): nothing to find, to write or to clean up, and two keepers cannot be. When the keeper dies the runs start another.

- Every checkout gets the same, and what one cannot use goes to the others. So one that is alone has the whole machine, and
  one that needs little has it at once. Who comes when everything is taken starts with FIRST and gets the rest as soon as the
  others finish pieces of their work: nothing is stopped.
- Before that, a run that needs `much` (whole suites) or `little` (a few named tests) stands in a line, one for each of the
  two, and is let in when its turn comes: whole runs while there are EACH processors for one more, little ones while there are
  FIRST cores for one more, and both only when the memory is there that they take at their largest, beside all that is let in
  and has not grown yet. Who waits has started nothing and holds nothing.
- What is given out follows what the machine really does. Once a second the keeper looks at how many threads ran or waited
  for a processor since the last look, whoever started them: labs, builds, old checkouts and programs that use more or less
  than was asked for count as what they are. It gives out less when they wait, and more when processors are idle.

Why nobody can wait for ever: there is one thing to wait for, the place, and one who decides about it, the keeper, who looks
at cores and memory together. Who waits holds neither, so nobody waits for one that waits. Who is let in never waits for the
keeper again (it has FIRST cores for certain, and its memory is counted), so it ends, and the next one comes. One of each line
is always let in, however little there is. What a run starts belongs to it and stands in no line (PLACE). Whoever takes a lock
that runs with a place wait for takes the place first, or gives it back while it waits (scripts/restructure-gates.sh). The
order is that in which they first asked, and nobody overtakes; one that is frozen when its turn comes is passed over until it
answers, and so is one that must not work beside another that works (`alone`: two gates), until that one has ended. One that
somebody stops while it works (Ctrl-Z) has no place until it goes on. Only a gate that is stopped keeps the other gates out as
long, and a keeper that is stopped everybody.

When the keeper dies, those who work go on, and the next keeper must know of them before it lets anybody in. So every run in
the line has a mark that the kernel removes when the run dies, one more socket with only a name: `wait`, and `in` from before
it begins to work. A new keeper lets nobody in until those who waited are there again, and counts the marks of those who work;
that of a gate says which others have to wait for it.

The skill je12 has the same file. The two talk to each other, so what the lines above say must stay as it is."""
import json
import os
import select
import selectors
import signal
import socket
import struct
import subprocess
import sys
import time
import zlib

NAME = f'\0je-tests-cores-{os.getuid()}'
OFF = 'JE_TEST_MACHINE'     # `off`: a run shares with nobody; another word: the name of another keeper, for tests of this file
PLACE = 'JE_TEST_PLACE'     # a run that was let in sets it, for whatever it starts
FIRST = 2                   # cores that a run may use at any time, whoever else is there
BUSY = 1.3                  # threads that run or wait, for each processor: enough that few are idle between two pieces of work
LEAST, MOST = 0.7, 3       # of the processors: never fewer for all runs together, however busy others are, and never more
LINGER = 10                 # seconds without a run after which the keeper ends
EACH = 4                    # processors for which one more whole run is let in; with fewer for each, all of them only take longer
MEMORY = {'much': (4500, 720), 'little': (1500, 0)}   # MB that a run takes at its largest: so many, and so many more for each core
LEFT = 4000                 # MB that stay free for everything else (as in memory.mjs)
OFFER = 5                   # seconds that a place is kept for a run that does not take it, and that a new keeper waits for one that is frozen


def address():
    word = os.environ.get(OFF) or ('off' if 'JE_TEST_RUN' in os.environ else '')   # what belongs to a full run has its share there
    return None if word == 'off' else f'{NAME}-{word}' if word else NAME


def fill(amount, wants):
    """{who: how much} of an amount: everybody the same, but nobody more than wanted."""
    given = {}
    for at, (who, want) in enumerate(sorted(wants.items(), key=lambda item: item[1])):
        given[who] = min(want, amount / (len(wants) - at))
        amount -= given[who]
    return given


def shares(cores, runs):
    """How many cores each of the runs may use now: {run: number}. A run has `group`, `want`, `use` and `may`, what it was told last."""
    groups = {}
    for run in runs:
        groups.setdefault(run.group, {})[run] = max(run.want, run.use)
    parts = fill(cores, {group: sum(wants.values()) for group, wants in groups.items()})
    goal = {run: part for group, wants in groups.items() for run, part in fill(parts[group], wants).items()}
    # A run that has more than its part gives it back piece by piece. Until then the others share what is really free.
    has = {run: max(run.use, min(run.may, goal[run])) for run in runs}
    more = fill(max(0, cores - sum(has.values())), {run: max(0, goal[run] - has[run]) for run in runs})
    return {run: max(FIRST, min(goal[run], has[run] + more[run])) for run in runs}


def processors():
    """(now, seconds that threads ran on the whole machine so far, and that they waited for a processor); zeros on a system that
    does not count them."""
    try:
        with open('/proc/schedstat') as file:
            rows = [line.split() for line in file if line.startswith('cpu')]
        return time.monotonic(), sum(int(row[7]) for row in rows) / 1e9, sum(int(row[8]) for row in rows) / 1e9
    except (OSError, IndexError, ValueError):
        return time.monotonic(), 0, 0


def available():
    """MB of memory that are free or can be; without end on a system that does not say, and for the keeper of a test, whose runs take none."""
    if os.environ.get(OFF):
        return float('inf')
    try:
        with open('/proc/meminfo') as file:
            return next(int(line.split()[1]) * 1024 / 1e6 for line in file if line.startswith('MemAvailable'))
    except (OSError, StopIteration):
        return float('inf')


def used(roots):
    """{pid: MB} that these processes and what they started have for themselves."""
    parents, sums = {}, dict.fromkeys(roots, 0)
    for entry in filter(str.isdigit, os.listdir('/proc')):
        try:
            with open(f'/proc/{entry}/stat') as file:
                parents[int(entry)] = int(file.read().rpartition(')')[2].split()[1])
        except OSError:
            pass   # it ended
    for pid in parents:
        at = pid
        while at and at not in sums:
            at = parents.get(at)
        if at:
            try:
                with open(f'/proc/{pid}/statm') as file:
                    _, resident, shared = map(int, file.read().split()[:3])
                sums[at] += (resident - shared) * os.sysconf('SC_PAGE_SIZE') / 1e6
            except OSError:
                pass
    return sums


def halted(pid):
    """Whether somebody stopped this process for a while (Ctrl-Z)."""
    try:
        with open(f'/proc/{pid}/stat') as file:
            return file.read().rpartition(')')[2].split()[0] == 'T'
    except OSError:
        return False


def marks():
    """The marks of all runs in the line, of those alive: {(`wait` or `in`, id)}"""
    if not address():
        return set()
    try:
        with open('/proc/net/unix') as file:
            names = [line.split()[-1].split('/') for line in file]
        return {(name[1], name[2]) for name in names if name[0] == address().replace('\0', '@') and len(name) == 3}
    except OSError:
        return set()


def word(alone):
    """How the mark of a run ends that does not work beside another with this word."""
    return f'-{zlib.crc32(alone.encode()):08x}' if alone is not None else ''


def mark(kind, id):
    connection = socket.socket(socket.AF_UNIX)
    try:
        connection.bind(f'{address()}/{kind}/{id}')
    except OSError:
        pass   # only the next keeper would miss it
    return connection


class Clock:
    """Time for limits that only a hang may reach. A second counts in full on a machine that is not busy, and less where threads
    stand in line for a processor: a tenth when they waited nine tenths of the time in which they could have run. While this
    process was stopped, or the machine slept, no time passed. To be asked every second or so. (clock.cjs is the same.)"""
    LONGEST = 3  # seconds between two looks; more passed only for others

    def __init__(self):
        self.passed, self.last = 0, processors()

    def __call__(self):
        (before, ran, waited), self.last = self.last, processors()
        ran, waited = self.last[1] - ran, self.last[2] - waited
        self.passed += min(self.last[0] - before, self.LONGEST) * (ran / (ran + waited) if ran > 0 and waited > 0 else 1)
        return self.passed


class Load:
    """How many threads ran or were ready to run on the whole machine, on average since the last look."""

    def __init__(self):
        self.last = processors()

    def look(self):
        (before, ran, waited), self.last = self.last, processors()
        now, total, then = self.last[0], self.last[1] + self.last[2], ran + waited
        if total <= then:
            try:
                with open('/proc/stat') as file:
                    return next(int(line.split()[1]) - 1 for line in file if line.startswith('procs_running'))
            except (OSError, StopIteration):
                return None
        return (total - then) / max(0.001, now - before)


class Run:
    def __init__(self, connection):
        self.connection, self.rest = connection, b''
        self.group, self.want, self.use, self.may, self.told, self.name, self.came = connection, 0, 0, 0, None, '', time.time()
        self.line, self.since, self.most, self.mb = '', 0, 0, float('inf')   # the line it stands in, if any; when it first asked
        self.alone = None                                                    # those with the same word work one after the other
        self.inside, self.offered, self.asleep, self.before = True, None, False, None   # offered: until when a place is kept for it
        self.halted = False                                                  # it works, but is stopped: what it has is for the others until it goes on
        try:
            self.pid = struct.unpack('3i', connection.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))[0]
        except (OSError, AttributeError):
            self.pid = 0

    def needs(self, cores):
        """MB that it takes at its largest with so many cores."""
        some, more = MEMORY[self.line]
        return min(self.mb, some + more * min(cores, self.most or cores))

    def send(self, **message):
        try:
            self.connection.send(json.dumps(message).encode() + b'\n')
            return True
        except OSError:   # it does not read, or it is gone: told again, or its end is read next
            return False


def whole_runs(cores):
    """How many of them work at the same time."""
    return max(1, round(cores / EACH))


def two_in_one():
    """Whether two processors share a core."""
    try:
        with open('/sys/devices/system/cpu/smt/active') as file:
            return file.read().strip() == '1'
    except OSError:
        return False


class Keeper:
    def __init__(self, listener, cores, load, start=1):
        self.listener, self.cores, self.load, self.start = listener, cores, load, cores * start   # start: before it has measured
        self.runs, self.given, self.smooth = [], self.start, None   # given: how many cores all runs together may have now
        self.missing, self.clock, self.now = marks(), Clock(), 0    # missing: who was there before this keeper and has not come yet
        self.used = None                                            # what the runs have of the memory, when somebody had to know
        self.selector = selectors.DefaultSelector()
        self.selector.register(listener, selectors.EVENT_READ)

    def go(self):
        look = time.monotonic() + 1
        while True:
            left = look - time.monotonic()
            events = self.selector.select(max(0, left) if self.runs else LINGER)
            if not events and not self.runs:
                return
            for key, _ in events:
                if key.fileobj is self.listener:
                    connection, _ = self.listener.accept()
                    connection.setblocking(False)
                    self.selector.register(connection, selectors.EVENT_READ, Run(connection))
                else:
                    self.hear(key.data)
            if look <= time.monotonic():
                self.adjust(self.load.look())
                look = time.monotonic() + 1
                self.look()
            self.let_in()
            self.tell()

    def hear(self, run):
        try:
            data = run.connection.recv(1 << 16)
            *lines, run.rest = (run.rest + data).split(b'\n')
            for message in map(json.loads, lines):
                if 'look' in message:
                    run.connection.send(json.dumps(self.state()).encode() + b'\n')
                    continue
                if run not in self.runs:
                    if not self.runs:
                        self.given, self.smooth = self.start, None
                        self.load.look()
                        self.now = self.clock()
                    self.runs.append(run)
                    if message.get('line') in MEMORY:
                        run.line, run.since, run.most, run.mb = message['line'], float(message['since']), message.get('most', 0), message.get('mb') or run.mb
                        run.alone = message.get('alone')
                        run.inside = bool(message.get('in'))   # a keeper before this one let it in
                        self.missing -= {('wait', message['id']), ('in', message['id'])}
                elif message.get('in') and not run.inside:
                    run.inside, run.offered, run.before, run.came = bool(run.offered), None, None, time.time()   # too late: it is told how many are before it
                run.asleep = False
                run.group, run.name = message.get('group', run.group), message.get('name', run.name)
                run.want, run.use = float(message['want']), float(message['use'])
        except BlockingIOError:
            return
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            data = b''
        if not data:
            self.selector.unregister(run.connection)
            run.connection.close()
            if run in self.runs:
                self.runs.remove(run)

    def look(self):
        """Once a second: who does not answer, is stopped or gone."""
        self.now, self.used = self.clock(), None
        for run in self.runs:
            run.halted = run.inside and halted(run.pid)
            if run.offered and run.offered < self.now:
                run.offered, run.asleep = None, True
        if self.missing:
            self.missing &= marks()
            if self.now > OFFER:
                self.missing = {(kind, id) for kind, id in self.missing if kind == 'in'}

    def let_in(self):
        if any(kind == 'wait' for kind, _ in self.missing):   # somebody who was before the others may still come
            return
        for line in MEMORY:
            waiting = sorted((run for run in self.runs if run.line == line and not run.inside and not run.offered), key=lambda run: run.since)
            while (run := next((run for run in waiting if not run.asleep and not self.works(run.alone)), None)) and self.room(run):
                waiting.remove(run)
                run.offered, run.before = self.now + OFFER, None
                run.send(may=0, come=True)
            for before, run in enumerate(waiting):
                if self.works(run.alone):
                    before = max(before, 1 + sum(other.alone == run.alone for other in waiting[:before]))
                if run.before != before and run.send(may=0, before=before):
                    run.before = before

    def works(self, alone):
        return alone is not None and (any(run.alone == alone and (run.inside or run.offered) for run in self.runs) or
                                      any(kind == 'in' and id.endswith(word(alone)) for kind, id in self.missing))

    def room(self, new):
        """Whether there are cores and memory for one more."""
        inside = [run for run in self.runs if run.line and (run.inside or run.offered) and not run.halted]
        gone = [id.partition('-')[0] for kind, id in self.missing if kind == 'in']
        there = sum(run.line == new.line for run in inside) + gone.count(new.line)
        if not there:
            return True
        if there >= (whole_runs(self.cores) if new.line == 'much' else max(2, int(max(self.given, self.cores) / FIRST))):
            return False
        many = sum(run.line == 'much' for run in inside) + gone.count('much') + (new.line == 'much')
        cores = min(self.cores, self.given) / max(1, many)
        free = available() - LEFT - new.needs(cores) - sum(MEMORY[line][0] + MEMORY[line][1] * cores for line in gone if line in MEMORY)
        if free >= sum(run.needs(cores) for run in inside):
            return True
        self.used = self.used or used({run.pid for run in inside})   # not in full: what they have is not free any more
        return free >= sum(max(0, run.needs(cores) - self.used.get(run.pid, 0)) for run in inside)

    def adjust(self, load):
        """More or fewer cores for all runs, by what the machine did in the last second."""
        if load is None:
            return
        # It jumps from second to second; one in which a hundred threads begin at once says little about the next.
        aim = BUSY * self.cores
        self.smooth = (self.smooth or aim) * 0.8 + min(load, 2 * aim) * 0.2
        used, off = sum(run.use for run in self.runs), aim - self.smooth
        if off < -0.05 * self.cores:
            self.given = min(self.given, max(used, self.cores * LEAST)) + off / 8
        elif off > 0.05 * self.cores and any(run.want > run.may or run.line == 'little' and not run.inside for run in self.runs):   # somebody has more work, and processors are idle
            self.given += off / 8
        self.given = min(max(self.given, self.cores * LEAST), self.cores * MOST)

    def tell(self):
        for run, may in shares(self.given, [run for run in self.runs if run.inside and not run.halted]).items():
            run.may = may
            if (run.told is None or abs(run.told - may) > 0.05) and run.send(may=round(may, 2)):
                run.told = may

    def state(self):
        return {'pid': os.getpid(), 'cores': self.cores, 'given': round(self.given, 1), 'load': self.smooth and round(self.smooth, 1), 'runs': [
            {'group': str(run.group), 'name': run.name, 'want': run.want, 'use': run.use, 'may': round(run.may, 1), 'seconds': round(time.time() - run.came),
             'line': run.line, 'since': run.since, 'before': None if run.inside else run.before or 0} for run in self.runs]}


def keep():
    """Leaves a keeper behind, unless there is one already."""
    listener = socket.socket(socket.AF_UNIX)
    try:
        listener.bind(address())
        listener.listen(4096)   # hundreds of runs can come in the same moment
    except OSError:
        return
    try:
        os.sched_setaffinity(0, range(os.cpu_count()))   # who started it may be held on a few processors
    except OSError:
        pass
    if not os.fork():   # who started it waits for its end: from then on there is a keeper
        Keeper(listener, len(os.sched_getaffinity(0)), Load(), LEAST if two_in_one() else 1).go()   # with more than its real cores a lone run gets slower


def connect():
    """A connection to the keeper, which is started if there is none; None when there can be none."""
    name = address()
    for _ in range(5) if name and sys.platform == 'linux' else ():
        connection = socket.socket(socket.AF_UNIX)
        try:
            connection.connect(name)
            return connection
        except OSError:
            connection.close()
        try:
            keep_one()
        except OSError:
            return None
    return None


def keep_one():
    """There is a keeper after that. In a session of its own and without the marks of the run that starts it: it is there for the others too."""
    subprocess.run([sys.executable, os.path.abspath(__file__), 'keep'], cwd='/', start_new_session=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, env={key: value for key, value in os.environ.items() if key in ('PATH', OFF)})


class Share:
    """This process as a run. `may`: how many cores it may use, `most` when nobody shares them out. `read` when `fileno` is readable.
    `line`: it needs `much` or `little`, and starts nothing before it is `inside` (`await_turn`); until then `before` says how many
    are before it. `since`: when it first asked, if not now. `mb`: the most memory it will take, if it knows. `alone`: it does
    not work beside another with this word."""

    def __init__(self, group, most, name='', line=None, since=None, mb=None, alone=None):
        self.group, self.most, self.name, self.may, self.rest, self.said = str(group), most, name, min(FIRST, most), b'', None
        self.told = self.before = self.mark = self.entering = None
        self.line = None if PLACE in os.environ or not address() else line
        self.inside = not self.line
        self.place = {}
        if self.line:
            since = since or time.time()
            self.place = {'line': line, 'since': since, 'id': f'{line}-{since}-{os.getpid()}{word(alone)}', 'most': most, 'mb': mb, 'alone': alone}
            self.mark = mark('wait', self.place['id'])
        self.connection = connect()
        if not self.connection:
            self.alone()
        elif self.line:
            self.say(0, 0)

    def alone(self):
        self.may, self.inside = self.most, True

    def fileno(self):
        return self.connection.fileno()

    def say(self, want, use):
        self.said = (min(want, self.most), use)
        if self.connection and self.said != self.told:
            self.told = self.said
            try:
                self.connection.sendall(json.dumps({'group': self.group, 'name': self.name, 'want': self.said[0], 'use': use, **self.place,
                                                    **({'in': True} if self.line and (self.inside or self.entering) else {})}).encode() + b'\n')
            except OSError:
                pass   # read() finds out

    def read(self):
        """Takes in what the keeper says. When it is gone, another one is asked, on another connection."""
        try:
            data = self.connection.recv(1 << 16)
        except OSError:
            data = b''
        if data:
            *lines, self.rest = (self.rest + data).split(b'\n')
            for message in map(json.loads, lines):
                self.hear(message)
            return
        self.connection.close()
        self.leave()
        self.connection, self.rest, self.told, self.before = connect(), b'', None, None
        if not self.connection:
            self.alone()
        elif self.said:
            self.say(*self.said)

    def hear(self, message):
        if message.get('may'):
            self.may = message['may']
            if not self.inside:
                self.inside, os.environ[PLACE] = True, '1'
                self.mark.close()
        elif message.get('come'):   # a place is kept for it: from now on its mark says that it is taken, whatever becomes of this keeper
            self.entering, self.told = mark('in', self.place['id']), None
            self.say(*self.said)
        elif not self.inside:
            self.before = message.get('before')
            self.leave()

    def leave(self):
        """The place was not certain yet."""
        if self.entering and not self.inside:
            self.entering.close()
            self.entering = None

    def await_turn(self, tell=lambda text: None, ended=None):
        """Returns when it is let in, or when the file `ended` can be read. `tell(text)` hears how many are before it, again when that changes."""
        told = None
        while not self.inside:
            if ended is not None and ended in select.select([self, ended], [], [])[0]:
                return
            self.read()
            if self.before not in (told, None) and not self.inside:
                told = self.before
                tell(turn(told))

    def close(self):
        if self.connection:
            self.connection.close()
            self.connection = None
        if self.line:
            os.environ.pop(PLACE, None)
            for one in (self.mark, self.entering):
                if one:
                    one.close()


def turn(before):
    return f'Waits for its turn: {"it is the next one" if not before else "1 run is before this one" if before == 1 else f"{before} runs are before this one"}.'


def look():
    """What the keeper says of itself and the runs, or None."""
    name = address()
    if not name:
        return None
    with socket.socket(socket.AF_UNIX) as connection:
        try:
            connection.connect(name)
            connection.sendall(b'{"look": 1}\n')
            return json.loads(connection.makefile().readline())
        except (OSError, ValueError):
            return None


def watch(pid):
    """What can be read as soon as this process has ended; None when it has already, or when this system does not say so."""
    try:
        return os.pidfd_open(pid)
    except (OSError, AttributeError):
        return None


def in_turn(line, command, since=None, of=None, alone=None):
    """Runs a command as one run, with all that it starts."""
    ended = watch(of) if of else None
    if of and os.getppid() != of:   # whoever ended it, and however: nobody waits for this one any more
        return 128 + signal.SIGTERM
    share = Share(os.path.abspath(f'{__file__}/../../../..'), 0, os.path.basename(command[0]), line, since, alone=alone)
    share.await_turn(lambda text: print(text, file=sys.stderr, flush=True), ended)
    if of and os.getppid() != of:   # ended meanwhile
        share.close()
        return 128 + signal.SIGTERM
    process = subprocess.Popen(command)
    for name in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(name, lambda number, _: process.send_signal(number))
    over = watch(process.pid)
    while over is not None and share.line and share.connection and over not in select.select([share, over], [], [])[0]:
        share.read()   # should the keeper die, the next one hears that this one works
    code = process.wait()
    return code if code >= 0 else 128 - code


def main():
    if sys.argv[1:] == ['keep']:
        keep()
        return
    if sys.argv[1:2] in (['much'], ['little']):
        command, said, kinds = sys.argv[2:], {}, {'--since': float, '--of': int, '--alone': str}
        while command[0] in kinds:
            name, value, *command = command
            said[name[2:]] = kinds[name](value)
        sys.exit(in_turn(sys.argv[1], command, **said))
    state = look()
    if not state:
        print('Nobody shares the cores of this machine now.')
        return
    print(f'{state["cores"]} processors, {state["load"]} threads ran or waited for one in the last seconds; {state["given"]} cores are given out')
    for run in state['runs']:
        print(f'  {run["use"]:5.1f} in use, may {run["may"]:5.1f}, could use {run["want"]:5.1f}, for {run["seconds"]} s: {run["name"]} {run["group"]}' if run.get('before') is None else
              f'  waits, {run["before"]} before it, for {run["seconds"]} s: {run["name"]} {run["group"]}')


if __name__ == '__main__':
    main()
