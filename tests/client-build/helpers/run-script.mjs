// Runs a command-line script of a fixture in this process: the same file, arguments, output and exit code as
// `node <script> <args>` in the fixture, without a new process loading TypeScript or jsdom each time.
import { pathToFileURL } from 'node:url';
import { format } from 'node:util';

let runs = 0;

/**
 * Evaluates the module at `path` (anew each time) with process.argv set and console output captured. One at a time:
 * argv, the exit code and console are the process's. For scripts that only use those and synchronous work or
 * top-level await; an uncaught error is reported on stderr with exit code 1, as node does.
 */
export async function runScript(path, args = []) {
  const { argv, exitCode } = process;
  const { log, error } = console;
  const output = { stdout: '', stderr: '' };
  process.argv = [process.execPath, path, ...args];
  process.exitCode = undefined;
  console.log = (...values) => { output.stdout += `${format(...values)}\n`; };
  console.error = (...values) => { output.stderr += `${format(...values)}\n`; };
  try {
    await import(`${pathToFileURL(path)}?run=${++runs}`);
    return { status: process.exitCode ?? 0, ...output };
  } catch (thrown) {
    return { status: 1, stdout: output.stdout, stderr: `${output.stderr}${thrown?.stack ?? thrown}\n` };
  } finally {
    process.argv = argv;
    process.exitCode = exitCode;
    Object.assign(console, { log, error });
  }
}
