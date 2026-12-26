"""No test of the runners can hang: every program they start has a time limit and is then killed with what it started."""
import ast
import os
import tempfile
import time
import unittest
from pathlib import Path
from subprocess import PIPE
from unittest.mock import patch

import limited


class LimitedTests(unittest.TestCase):
    def test_a_program_that_hangs_is_killed_with_what_it_started_and_what_it_said_is_shown(self):
        # The one it started keeps its output open, so that waiting for the end of the output would never end.
        began = time.monotonic()
        with self.assertRaisesRegex(AssertionError, r'did not end after 0\.5 s(.|\n)*said \d+') as failure:
            limited.run(['bash', '-c', 'sleep 1000 & echo said $!; trap "" TERM; while :; do sleep 1000; done'], timeout=0.5, capture_output=True, text=True)
        self.assertLess(time.monotonic() - began, 60)
        started = int(str(failure.exception).split('said ')[-1].split()[0])
        while os.path.exists(f'/proc/{started}/exe') and time.monotonic() - began < 60:
            time.sleep(0.01)
        self.assertFalse(os.path.exists(f'/proc/{started}/exe'))

    def test_a_program_that_says_nothing_is_stopped_when_a_test_reads_from_it(self):
        with patch.object(limited, 'HANG', 0.2), limited.Program(['sleep', '1000'], stdout=PIPE) as program:
            self.assertEqual(b'', program.reads(program.stdout.readline))

    def test_a_commit_in_a_repository_of_a_test_leaves_nothing_running(self):
        with tempfile.TemporaryDirectory() as d:
            said = limited.run('git init -q . && GIT_TRACE=1 git -c user.name=t -c user.email=t@localhost commit -qm x --allow-empty', shell=True, cwd=d,
                               env={**os.environ, 'GIT_CONFIG_GLOBAL': os.devnull}, check=True, capture_output=True, text=True).stderr
        self.assertIn('git commit', said)
        self.assertNotRegex(said, r'maintenance|\bgc\b')    # git's own tidying, which goes on in the background

    def test_every_wait_of_these_tests_for_a_program_has_a_limit(self):
        without = []
        for file in sorted(Path(__file__).parent.glob('*.py')):
            if file.name == 'limited.py':
                continue
            for part in ast.walk(ast.parse(file.read_text())):
                # A program that is not in a `with` needs a `try` with a `finally` right after it.
                body = part.body if isinstance(getattr(part, 'body', None), list) else []
                for line, after in zip(body, [*body[1:], None]):
                    if isinstance(line, ast.Assign) and ast.unparse(line.value).startswith('limited.Program(') and not getattr(after, 'finalbody', None):
                        without.append(f'{file.name}:{line.lineno} limited.Program without with')
                if not isinstance(part, ast.Call) or not isinstance(part.func, ast.Attribute):
                    continue
                name, owner = part.func.attr, ast.unparse(part.func.value)
                if (owner == 'subprocess' and name in ('Popen', 'run', 'call', 'check_call', 'check_output')
                        or name in ('wait', 'communicate') and not any(word.arg == 'timeout' for word in part.keywords)
                        or name in ('read', 'readline', 'readlines') and owner.endswith(('.stdout', '.stderr'))):
                    without.append(f'{file.name}:{part.lineno} {owner}.{name}')
        self.assertEqual([], without, 'use limited.run, `with limited.Program`, its reads() or timeout=')


if __name__ == '__main__':
    unittest.main()
