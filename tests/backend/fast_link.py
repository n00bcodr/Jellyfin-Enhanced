"""How tests/backend/fast.py takes part in a full run (tests/all.mjs): the shared budget of cores and memory, and test
processes on the other machines of the run. The protocol is tests/runner/all/link.cjs's. Alone, `Link` knows this machine
only, and shares its cores with the other runs on it (tests/runner/all/machine.py).

A test process on another machine is `python3 tests/backend/fast.py --elsewhere work` there: it passes the work and the
results on between its own input and output and the test process's socket.
"""
import fcntl
import json
import os
import socket
import subprocess
import sys
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.append(str(ROOT / 'tests/runner/all'))
import machine

LOCAL = 'local'


class Link:
    """`socket` and `read` are for the caller's selector; callbacks run inside `ask`, `free` and `read`. `socket` can be None,
    and another one after `read`."""

    def __init__(self, suite, on_host=lambda name, cores: None):
        path = os.environ.pop('JE_TEST_BUDGET', None)  # a runner that a test starts is not a suite of the full run
        self.path, self.asks, self.streams, self.count, self.rest, self.on_host = path, {}, {}, 0, b'', on_host
        self.socket = socket.socket(socket.AF_UNIX) if path else None
        self.machine, self.used, self.going = None, {}, False
        if path:
            self.socket.connect(path)
            self.say(suite=suite)

    def share_machine(self, name, line, tell):
        """Alone: waits for its turn in this line of machine.py, and uses only the cores that the other runs on this machine leave it."""
        if not self.path:
            self.machine = machine.Share(ROOT, 2 * (os.cpu_count() or 4), name, line)
            self.machine.await_turn(tell)
            self.socket = self.machine.connection

    def say(self, **message):
        self.socket.sendall(json.dumps(message).encode() + b'\n')

    def ask(self, go, host=LOCAL, after=None, **want):
        """Calls go(share) when the work may start; `free(share)` when it is over. `after`: a share that ends with this."""
        self.count += 1
        if not self.path:
            self.used.pop(after, None)
            self.asks[self.count] = go, want.get('cpu', 0)
            self.grant()
            return
        self.asks[self.count] = go
        self.say(ask=self.count, host=host, **want, **({} if after is None else {'after': after}))

    def grant(self):
        """Alone: whoever asked first goes first, as long as there are cores for it."""
        if self.going:  # it was called by a go(), and goes on after that
            return
        self.going = True
        while self.asks:
            share, (go, cpu) = next(iter(self.asks.items()))
            if self.machine and cpu and any(self.used.values()) and sum(self.used.values()) + cpu > self.machine.may:
                break
            del self.asks[share]
            self.used[share] = cpu
            go(share)
        self.going = False
        if self.machine:
            used = sum(self.used.values())
            self.machine.say(used + sum(cpu for _, cpu in self.asks.values()), used)

    def free(self, share):
        if share is None:
            return
        if self.path:
            self.say(free=share)
        elif share in self.asks:
            self.asks.pop(share)[0](None)
        elif self.used.pop(share, None):
            self.grant()

    def cancel(self):
        """There is nothing left to ask for: every waiting go() gets None."""
        for share in list(self.asks):
            self.free(share)

    def progress(self, **state):
        if self.path:
            self.say(progress=state)

    def command(self, host, argv, on_end):
        """The program's input and output on `host` as a socket. on_end(code, lost) tells how it ended."""
        self.count += 1
        self.streams[self.count] = on_end
        stream = socket.socket(socket.AF_UNIX)
        stream.connect(self.path)
        stream.sendall(json.dumps({'command': argv, 'host': host, 'suite': 'test:backend', 'id': self.count}).encode() + b'\n')
        return stream

    def read(self):
        if self.machine:
            self.machine.read()
            self.socket = self.machine.connection
            self.grant()
            return
        data = self.socket.recv(1 << 16)
        if not data:
            sys.exit(1)  # the full run was stopped
        *lines, self.rest = (self.rest + data).split(b'\n')
        for message in map(json.loads, lines):
            if 'host' in message:
                if message['host']['name'] != LOCAL:
                    self.on_host(message['host']['name'], message['host']['cores'])
            elif 'ended' in message:
                self.streams.pop(message['ended'])(message.get('code'), message['lost'])
            else:
                self.asks.pop(message['ask'])(message['ask'] if message['granted'] else None)


def work(command, environment, cwd, folder):
    """The other machine's end of one test process, with its files in `folder`."""
    listener = socket.socket(socket.AF_UNIX)
    path = f'/proc/{os.getpid()}/fd/{os.open(folder, os.O_RDONLY)}/work'  # the folder's own path can be too long for a socket
    listener.bind(path)
    listener.listen(1)
    process = subprocess.Popen([*command, path], cwd=cwd, env=environment | {'TMPDIR': str(folder)}, stdin=subprocess.DEVNULL, stdout=sys.stderr)
    try:
        return pass_on(listener, process)
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()


def pass_on(listener, process):
    # A process that ends before it connects would leave accept() waiting.
    threading.Thread(target=lambda: (process.wait(), listener.shutdown(socket.SHUT_RDWR)), daemon=True).start()
    try:
        connection, _ = listener.accept()
    except OSError:
        return process.wait() or 1

    def forward():
        while data := os.read(0, 1 << 16):
            connection.sendall(data)
        connection.shutdown(socket.SHUT_WR)
    threading.Thread(target=forward, daemon=True).start()
    while data := connection.recv(1 << 16):
        sys.stdout.buffer.write(data)
        sys.stdout.buffer.flush()
    return process.wait()
