#!/usr/bin/env python3
"""The runners' own tests, several at once: python3 tests/runner/tests/run.py [part of a test's name]... [--results <file>]

Each test runs in a process of its own, a copy of this one that has read all test files already, so none sees what another
did. In a full run (tests/all.mjs) each asks the shared budget for its core before it starts, and alone the machine's
(fast_link.py). `--results` gets a line `PASS|FAIL|SKIP <test>` for each. The same tests one after another:
python3 -m unittest discover -s tests/runner/tests"""
import argparse
import json
import os
import selectors
import sys
import tempfile
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path[:0] = [str(ROOT / 'tests/backend'), str(ROOT / 'tests/runner')]
from fast_link import Link
import needs

DURATIONS = ROOT / 'node_modules/.cache/je-tooling-durations.json'  # only to start the longest first


def tests_of(suite):
    for each in suite:
        if isinstance(each, unittest.TestSuite):
            yield from tests_of(each)
        else:
            yield each


class Child:
    """One test in a copy of this process. What it and its programs print goes to a file, its result through a pipe."""

    def __init__(self, test, others):
        self.name, self.output, self.began = test.id(), tempfile.TemporaryFile(), time.monotonic()
        self.pipe, answer = os.pipe()
        self.pid = os.fork()
        if self.pid:
            os.close(answer)
            return
        code = 1
        try:
            for file in others:
                os.close(file)
            for standard in (1, 2):
                os.dup2(self.output.fileno(), standard)
            result = unittest.TextTestRunner(sys.stderr, verbosity=0).run(unittest.TestSuite([test]))
            outcome = 'FAIL' if not result.wasSuccessful() or not (result.testsRun or result.skipped) else 'SKIP' if result.skipped else 'PASS'
            sys.stdout.flush()
            sys.stderr.flush()
            os.write(answer, json.dumps([outcome, *(why for _, why in result.skipped)]).encode())
            code = 0
        finally:
            os._exit(code)

    def end(self):
        """(PASS, FAIL or SKIP, why it was skipped or what it printed)"""
        said = os.read(self.pipe, 1 << 16)
        os.close(self.pipe)
        _, status = os.waitpid(self.pid, 0)
        self.output.seek(0)
        output = self.output.read().decode(errors='replace')
        self.output.close()
        if not said:
            return 'FAIL', f'{output}\nits process ended without a result (exit {os.waitstatus_to_exitcode(status)})'
        outcome, *why = json.loads(said)
        return outcome, why[0] if outcome == 'SKIP' else output


def main():
    options = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    options.add_argument('names', nargs='*', help='run only tests whose full name contains one of these')
    options.add_argument('--results')
    options = options.parse_args()
    if missing := needs.missing('jq'):
        print(*missing, sep='\n', file=sys.stderr, flush=True)
        if not options.names:  # most named tests do without it
            sys.exit(1)
    link = Link('tooling')
    link.share_machine('tooling', 'little' if options.names else 'much', lambda text: print(text, flush=True))
    began = time.monotonic()
    try:
        known = json.loads(DURATIONS.read_text())
    except (OSError, ValueError):
        known = {}
    queue = [test for test in tests_of(unittest.defaultTestLoader.discover(str(HERE))) if not options.names or any(name in test.id() for name in options.names)]
    queue.sort(key=lambda test: -known.get(test.id(), 60))
    total, results, selector, children = len(queue), {}, selectors.DefaultSelector(), set()

    def expected(test):
        return known.get(test.id(), 1)

    def ask(after=None):
        """For one more test: the shared budget first starts what will take longest."""
        if queue:
            link.ask(start, after=after, cpu=1, seconds=max(expected(queue[0]), sum(map(expected, queue)) / 8))
        else:
            link.free(after)
            link.cancel()

    def start(share):
        if share is None or not queue:
            link.free(share)
            return
        child = Child(queue.pop(0), [link.socket.fileno()] * bool(link.socket))
        children.add(child)
        selector.register(child.pipe, selectors.EVENT_READ, lambda: ended(child, share))

    def ended(child, share):
        selector.unregister(child.pipe)
        children.remove(child)
        outcome, text = child.end()
        results[child.name] = outcome
        known[child.name] = round(time.monotonic() - child.began, 2)
        print(f'{outcome} {child.name} ({known[child.name]:.1f} s)' + (f': {text}' if outcome == 'SKIP' else ''), flush=True)
        if outcome == 'FAIL':
            print(f'{"=" * 70}\n{text}\n{"-" * 70}', flush=True)
        link.progress(done=len(results), total=total, failed=sum(each == 'FAIL' for each in results.values()))
        ask(after=share)

    def hear():
        before = link.socket
        link.read()
        if link.socket is not before:
            selector.unregister(before)
            listen()

    def listen():
        if link.socket:
            selector.register(link.socket, selectors.EVENT_READ, hear)
    listen()
    for _ in range(min(total, os.cpu_count() or 4)):
        ask()
    while children or len(results) < total:
        for key, _ in selector.select():
            key.data()

    if options.results:
        Path(options.results).write_text(''.join(f'{outcome} {name}\n' for name, outcome in results.items()))
    try:
        DURATIONS.write_text(json.dumps(known))
    except OSError:
        pass
    count = list(results.values()).count
    print(f'Ran {total} tests in {time.monotonic() - began:.1f} s: {count("PASS")} passed, {count("FAIL")} failed, {count("SKIP")} skipped')
    if not total or count('FAIL'):
        sys.exit(1)


if __name__ == '__main__':
    main()
