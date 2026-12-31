// A long-lived Node process for the backend tests that drive production JavaScript (tests/backend/Support/NodeScenarios.cs).
// Starting Node and importing jsdom costs more than most of those scenarios, so one process runs them all, each in
// realms of its own. One JSON request per stdin line, {id, module, args, input}: `module` (relative to the repository)
// exports run(args, input). One JSON answer per stdout line, {id, error, log}: error is null when run() resolved, and log is what
// it returned. The process ends with its stdin, that is with the test process.
import { createInterface } from 'node:readline';

const root = new URL('../../../', import.meta.url);
const answer = value => process.stdout.write(`${JSON.stringify(value)}\n`);
// Anything outside a scenario's own promise chain still belongs to the scenario that is running: it fails that one.
let failRunning = error => { throw error; };
process.on('uncaughtException', error => failRunning(error));
process.on('unhandledRejection', error => failRunning(error));
const describe = error => error?.stack
  ? [error.stack, ...(error.errors ?? []).map(describe)].join('\n')
  : JSON.stringify(error) ?? String(error);

for await (const line of createInterface({ input: process.stdin })) {
  const { id, module, args, input } = JSON.parse(line);
  try {
    const escaped = new Promise((_, reject) => { failRunning = reject; });
    const { run } = await import(new URL(module, root));
    const log = await Promise.race([run(args, input), escaped]);
    // Rejections nobody handled are reported after the microtasks that caused them.
    await Promise.race([new Promise(resolve => setImmediate(resolve)), escaped]);
    answer({ id, error: null, log: log ?? '' });
  } catch (error) {
    answer({ id, error: describe(error), log: '' });
  }
}
