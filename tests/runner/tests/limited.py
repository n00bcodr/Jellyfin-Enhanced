"""Programs a test starts, with an end. One that hangs is killed with everything it started, and its test fails."""
import os
import signal
import subprocess
import threading

HANG = 120  # seconds; nothing here takes a tenth of it
# After a commit git tidies the repository in the background. In one that a test has just made, the test's copy or clean-up then meets files that come and go.
os.environ |= {'GIT_CONFIG_COUNT': '1', 'GIT_CONFIG_KEY_0': 'maintenance.auto', 'GIT_CONFIG_VALUE_0': 'false'}


def environment(*prefixes):
    """The environment without the settings whose names begin like that. What marks the processes of a full run stays: it stops them by it."""
    return {k: v for k, v in os.environ.items() if k in ('JE_TEST_RUN', 'JE_TEST_SUITE') or not k.startswith(prefixes)}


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
        watch = threading.Timer(HANG, self.stop)
        watch.start()
        try:
            return read(*size)
        finally:
            watch.cancel()

    def output(self, timeout=HANG, input=None):
        """What it prints until it ends, as communicate() gives it."""
        try:
            return self.communicate(input, timeout=timeout)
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
