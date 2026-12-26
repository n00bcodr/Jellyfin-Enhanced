import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { after } from 'node:test';

// Runs each request like `python3 <script> <args>`, with a new __main__, argv and output, but in one process.
const SERVER = String.raw`
import contextlib, io, json, runpy, sys, traceback
for line in sys.stdin:
    request = json.loads(line)
    out, err, status = io.StringIO(), io.StringIO(), 0
    sys.argv = [request.get('script') or '-c', *request['args']]
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            if request.get('script'):
                runpy.run_path(request['script'], run_name='__main__')
            else:
                exec(compile(request['code'], '<string>', 'exec'), {'__name__': '__main__'})
        except SystemExit as end:
            status = end.code if isinstance(end.code, int) else 0 if end.code is None else 1
            if status and not isinstance(end.code, int):
                print(end.code, file=err)
        except BaseException:
            traceback.print_exc()
            status = 1
    print(json.dumps({'status': status, 'stdout': out.getvalue(), 'stderr': err.getvalue()}), file=sys.__stdout__, flush=True)
`;

/**
 * Python for the tests of a file that run several scripts: starting it, and importing argparse and what else a script
 * needs, costs far more than most of the scripts do. Call this at the top level of the test file; the process starts
 * with the first request and ends after the file's last test.
 * @returns {(what: { script?: string, code?: string }, ...args: string[]) => Promise<{ status: number, stdout: string, stderr: string }>}
 */
export function pythonSession() {
  let child = null, answers = null;
  after(async () => { if (child) { child.stdin.end(); await new Promise(done => { child.exitCode === null ? child.once('exit', done) : done(); }); } });
  return async ({ script, code }, ...args) => {
    if (!child) {
      child = spawn('python3', ['-c', SERVER], { stdio: ['pipe', 'pipe', 'inherit'] });
      answers = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    }
    child.stdin.write(`${JSON.stringify({ script, code, args })}\n`);
    const { value, done } = await answers.next();
    if (done) throw new Error('python3 ended');
    return JSON.parse(value);
  };
}
