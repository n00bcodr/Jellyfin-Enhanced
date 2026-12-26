#!/usr/bin/env python3
"""Run a test command N times, alone or beside a CPU hog, and count how often it fails.

    scripts/test-under-load.py --runs 20 --hog 10 -- node --test tests/frontend/core/core-api-runtime.test.mjs
    scripts/test-under-load.py --runs 20 --hog 0  -- ...        # the same command on a quiet machine, for contrast

--hog K starts K busy-loop processes (`while :; do :; done` at normal priority) before each run and stops them after,
so the command competes for the CPU the way it does when several gates or labs run at once. --starve also loads
tests/runner/starve.mjs into every Node process the command starts (NODE_OPTIONS=--import), which blocks each one's
event loop for 20-80 ms at random moments: a harsher, cheaper stand-in for a saturated machine that exposes tests
assuming work settles within a fixed time. A run that finds more threads ready than the machine has processors gets
no hogs on top, unless the call asks for one or two: the load that is there does it. The output of every
failing run is kept (--keep DIR). Exit status 1 if any run failed, 2 if the command cannot start. The hogs and
everything the command started end with each run, also when it runs out of time or this script is stopped: they are
interrupted as by Ctrl+C, and killed once the command has ended or after 10 s. Prints one line per run and a summary:
`runs N, failed F, wall median M s (min, max)`.
"""
import argparse
import os
import re
import signal
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path


# A hog looks now and then whether this script still runs, so that it also ends when the script was killed.
HOG = 'while kill -0 "$0" 2>/dev/null; do i=0; while [ "$i" -lt 20000 ]; do i=$((i + 1)); done; done'


# Every process of a run inherits this mark, also one that moves to a session of its own.
MARK = f'JE_LOAD_RUN={os.getpid()}'
# Build servers serve every later build of this user on purpose (as in tests/runner/all/processes.mjs).
SERVERS = re.compile(rb'VBCSCompiler|/nodemode:|MSBuild\.dll.*nodeReuse', re.IGNORECASE | re.DOTALL)
GRACE = 10
FEW = 2    # so many hogs do no harm on any machine


def ready(stat=Path('/proc/stat')):
    """How many threads run or could run now, this one left out: the mean of five looks in half a second. The load average
    is too slow for this: it misses what began a minute ago, and still counts what has ended."""
    looks = []
    for _ in range(5):
        time.sleep(0.1)
        looks.append(int(re.search(r'^procs_running (\d+)', stat.read_text(), re.MULTILINE)[1]) - 1)
    return statistics.mean(looks)


def running():
    """The processes of this run that have not ended."""
    found = []
    for process in Path('/proc').glob('[0-9]*'):
        try:
            if (MARK.encode() in (process / 'environ').read_bytes().split(b'\0')
                    and not SERVERS.search((process / 'cmdline').read_bytes())):
                found.append(int(process.name))
        except OSError:
            pass    # another user's, or gone
    return found


def end_all(started):
    """Ends the run's processes: asks first, because a test run stops its own suites when it is interrupted."""
    def send(number):
        for pid in left:
            try:
                os.kill(pid, number)
            except ProcessLookupError:
                pass

    try:
        left, deadline = running(), time.monotonic() + GRACE
        send(signal.SIGINT)
        while any(process.poll() is None for process in started) and time.monotonic() < deadline:
            time.sleep(0.02)
    finally:    # also when Ctrl+C is pressed again
        while left := running():
            send(signal.SIGKILL)
            time.sleep(0.02)
        for process in started:
            process.wait()


def one_run(command, hogs, timeout, env):
    """Runs the command once beside `hogs` busy loops: its exit code, its output and the seconds it took."""
    started, (name, mark) = [], MARK.split('=')
    env = {**env, name: mark}
    with tempfile.TemporaryFile('w+', errors='replace') as output:    # a pipe would stay open as long as anything holds it
        try:
            for _ in range(hogs):
                started.append(subprocess.Popen(['sh', '-c', HOG, str(os.getpid())], env=env, start_new_session=True))
            time.sleep(0.5)
            t = time.perf_counter()
            run = subprocess.Popen(command, stdout=output, stderr=subprocess.STDOUT, env=env, start_new_session=True)
            started.append(run)
            try:
                rc, late = run.wait(timeout), ''
            except subprocess.TimeoutExpired:
                rc, late = 124, f'TIMEOUT after {timeout} s\n'
            wall = time.perf_counter() - t
        finally:
            end_all(started)
        output.seek(0)
        return rc, late + output.read(), wall


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--runs', type=int, default=20)
    ap.add_argument('--hog', type=int, default=os.cpu_count())
    ap.add_argument('--keep', type=Path, default=None)
    ap.add_argument('--timeout', type=float, default=1800)
    ap.add_argument('--starve', action='store_true', help='block every Node process\'s event loop at random moments')
    ap.add_argument('command', nargs='+')
    a = ap.parse_args()
    if a.keep:
        a.keep.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ)
    if a.starve:
        starve = Path(__file__).resolve().parents[1] / 'tests/runner/starve.mjs'
        env['NODE_OPTIONS'] = f"{env.get('NODE_OPTIONS', '')} --import={starve}".strip()
    signal.signal(signal.SIGINT, signal.default_int_handler)    # a shell's background job starts with it ignored
    for number in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(number, lambda n, _: sys.exit(128 + n))
    fails, walls, alone, processors = 0, [], 0, os.cpu_count()
    for i in range(a.runs):
        hogs, note = a.hog, ''
        if a.hog > FEW and (threads := ready()) > processors:
            hogs, alone = 0, alone + 1
            note = f', without extra load: the machine is busy enough ({threads:.0f} threads ready on {processors} processors)'
        try:
            rc, out, wall = one_run(a.command, hogs, a.timeout, env)
        except OSError as error:
            print(f'cannot run {a.command[0]}: {error.strerror}', file=sys.stderr)
            return 2
        walls.append(wall)
        if rc:
            fails += 1
            if a.keep:
                (a.keep / f'run-{i + 1:02d}.log').write_text(out)
        print(f'run {i + 1}: {"FAIL" if rc else "pass"} (exit {rc}) {wall:.1f} s{note}', flush=True)
    beside = f'hog {a.hog}' + (f' in {a.runs - alone} of them' if alone else '') + (', starved' if a.starve else '')
    print(f'runs {a.runs}, failed {fails}, {beside}, wall median {statistics.median(walls):.1f} s '
          f'(min {min(walls):.1f}, max {max(walls):.1f})', flush=True)
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
