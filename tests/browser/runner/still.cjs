// A browser that is not told when this machine's network changes. Chromium listens to the kernel for that and then drops
// every request that still waits for a connection (net::ERR_NETWORK_CHANGED), those to 127.0.0.1 too. A docker network
// that somebody makes or removes meanwhile is such a change, and a script of the page under test is then missing.
// Here Chromium asks for the socket that brings the news (NETLINK_ROUTE) and hears that there is none: it takes the network
// as unchanging. No rights are needed. Where it cannot be done (not Linux, no python3) the browser starts as it always did.
const { spawnSync } = require('node:child_process');

// Runs a command under a seccomp filter: socket(AF_NETLINK, …, NETLINK_ROUTE) fails with EAFNOSUPPORT, all else is allowed.
// It ends with 3 where that cannot be done: where the kernel does not even take a filter that allows everything.
const FILTER = `
import errno, os, platform, struct, sys
try: import ctypes
except ImportError: sys.exit(3)
call, arch = {'x86_64': (41, 0xC000003E), 'aarch64': (198, 0xC00000B7)}.get(platform.machine()) or sys.exit(3)
LOAD, EQUAL, RETURN = 0x20, 0x15, 0x06
steps = [(LOAD, 0, 0, 4), (EQUAL, 0, 7, arch), (LOAD, 0, 0, 0), (EQUAL, 0, 5, call), (LOAD, 0, 0, 16), (EQUAL, 0, 3, 16),
         (LOAD, 0, 0, 32), (EQUAL, 0, 1, 0), (RETURN, 0, 0, 0x00050000 | 97), (RETURN, 0, 0, 0x7FFF0000)]
class Program(ctypes.Structure): _fields_ = [('length', ctypes.c_ushort), ('steps', ctypes.c_void_p)]
libc = ctypes.CDLL(None, use_errno=True)
def refused(steps):
    code = ctypes.create_string_buffer(b''.join(struct.pack('HBBI', *step) for step in steps))
    return ctypes.get_errno() if libc.prctl(22, 2, ctypes.byref(Program(len(steps), ctypes.addressof(code))), 0, 0) else 0
error = libc.prctl(38, 1, 0, 0, 0) or refused([(RETURN, 0, 0, 0x7FFF0000)])
if error and error != errno.EFAULT: sys.exit(3)
if error := error or refused(steps): sys.exit('the filter is refused: ' + os.strerror(error))
os.execv(sys.argv[1], sys.argv[1:])
`;
const python = ['-I', '-c', FILTER];

let tried;
function attempt() {
  if (tried || process.platform !== 'linux') return tried ??= {};
  const { status, signal, error, stderr } = spawnSync('python3', [...python, process.execPath, '--version'], { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
  return tried = { can: status === 0, broken: [0, 3].includes(status) || error?.code === 'ENOENT' ? undefined : stderr || String(error ?? signal ?? `exit code ${status}`) };
}
/** Whether it can be done here; tried once. */
const canBeStill = () => Boolean(attempt().can);
/** What went wrong where it should have worked: the filter itself is broken. */
const whatBroke = () => attempt().broken;
/** What `child_process.fork` needs to start node, and all it starts, that way. */
const still = () => canBeStill() ? { execPath: 'python3', execArgv: [...python, process.execPath] } : {};

module.exports = { canBeStill, still, whatBroke };
