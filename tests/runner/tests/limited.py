"""Programs a test starts, with an end. One that hangs is killed with everything it started, and its test fails."""
import os
import signal
import subprocess
import sys
import threading
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / 'all'))
import machine

HANG = 120  # seconds, longer on a busy machine (machine.py, Clock); nothing here takes a tenth of it
# After a commit git tidies the repository in the background. In one that a test has just made, the test's copy or clean-up then meets files that come and go.
# A run that a test starts belongs to the run of the tests: in the line of the machine's runs (machine.py) it would wait for its own.
os.environ |= {machine.PLACE: '1', 'GIT_CONFIG_COUNT': '1', 'GIT_CONFIG_KEY_0': 'maintenance.auto', 'GIT_CONFIG_VALUE_0': 'false'}


def environment(*prefixes):
    """The environment without the settings whose names begin like that. What marks the processes of a full run stays: it stops them by it. And so does PLACE."""
    return {k: v for k, v in os.environ.items() if k in ('JE_TEST_RUN', 'JE_TEST_SUITE', machine.PLACE) or not k.startswith(prefixes)}


def patiently(wait, limit):
    """wait(seconds), which raises TimeoutExpired, again and again until so much time has passed on a clock that a busy machine does not hurry."""
    clock = machine.Clock()
    while True:
        try:
            return wait(min(1, limit))
        except subprocess.TimeoutExpired:
            if clock() >= limit:
                raise


class Program(subprocess.Popen):
    """subprocess.Popen in a process group of its own. A `with` that is left while it runs, by a failed assertion for example, kills it."""

    def __init__(self, command, **options):
        super().__init__(command, start_new_session=True, **options)

    def stop(self):
        """Asks first: a run that still answers ends what it started in other process groups."""
        try:
            self.terminate()
            super().wait(timeout=2)
        except subprocess.TimeoutExpired:
            pass
        try:
            os.killpg(self.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass

    def reads(self, read, *size):
        """What `read`, of one of its outputs, returns. A program that says nothing for too long is stopped, which ends its output."""
        done, clock = threading.Event(), machine.Clock()

        def watch():
            while not done.wait(min(1, HANG)):
                if clock() >= HANG:
                    self.stop()
                    return
        threading.Thread(target=watch, daemon=True).start()
        try:
            return read(*size)
        finally:
            done.set()

    def wait(self, timeout=None):
        return super().wait() if timeout is None else patiently(super().wait, timeout)

    def output(self, timeout=HANG, input=None):
        """What it prints until it ends, as communicate() gives it."""
        try:
            first = [input]
            return patiently(lambda seconds: self.communicate(first.pop() if first else None, timeout=seconds), timeout)
        except subprocess.TimeoutExpired:
            self.stop()
            said = [text if isinstance(text, str) else text.decode(errors='replace') for text in self.communicate(timeout=HANG) if text]
            raise AssertionError('\n'.join([f'did not end after {timeout} s: {self.args}', *(text[-4000:] for text in said)])) from None

    def __exit__(self, *error):
        if self.poll() is None:
            self.stop()
        super().__exit__(*error)


def run(command, *, timeout=HANG, input=None, capture_output=False, check=False, **options):
    """subprocess.run, which on a time limit kills only the program itself and then waits for whoever still holds its output."""
    if capture_output:
        options |= {'stdout': subprocess.PIPE, 'stderr': subprocess.PIPE}
    if input is not None:
        options['stdin'] = subprocess.PIPE
    with Program(command, **options) as program:
        out, err = program.output(timeout, input)
    done = subprocess.CompletedProcess(command, program.returncode, out, err)
    if check:
        done.check_returncode()
    return done
