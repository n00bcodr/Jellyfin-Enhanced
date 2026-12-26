"""Runs a repository Python script as `python3 <script> <args>` would, without starting another interpreter."""
import contextlib
import io
import runpy
import signal
import sys
import traceback
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

ROOT = Path(__file__).resolve().parents[3]


def run_script(script, *args, env=None):
    """The whole file, `__main__` block included. Returns returncode, stdout and stderr, as subprocess.run does.

    For scripts that only print from Python: the output of processes they start is not captured.
    """
    path = ROOT / script
    out, err = io.StringIO(), io.StringIO()
    handlers = {number: signal.getsignal(number) for number in (signal.SIGTERM, signal.SIGINT)}
    code = 0
    with mock.patch.object(sys, 'argv', [str(path), *map(str, args)]), mock.patch.object(sys, 'path', [str(path.parent), *sys.path]), \
         mock.patch.dict('os.environ', env or {}), contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            runpy.run_path(str(path), run_name='__main__')
        except SystemExit as stop:
            if isinstance(stop.code, str):
                print(stop.code, file=sys.stderr)
            code = 0 if stop.code is None else stop.code if isinstance(stop.code, int) else 1
        except Exception:
            traceback.print_exc()
            code = 1
        finally:
            for number, handler in handlers.items():
                signal.signal(number, handler)
    return SimpleNamespace(returncode=code, stdout=out.getvalue(), stderr=err.getvalue())
