// je-test: with isolation
// Run by ../pool.test.mjs before finds-nothing.mjs, in the same process: leaves everything behind that a file can.
import test, { mock } from 'node:test';
import { readFileSync } from 'node:fs';

globalThis.poolFixture = { process: process.pid, file: readFileSync };
test('leaves things behind', () => {
  process.env.JE_POOL_FIXTURE = 'left';
  delete process.env.TZ;
  globalThis.fetch = null;
  globalThis.setTimeout(() => { throw new Error('a timer of a finished file'); }, 60_000).unref();
  process.on('unhandledRejection', () => {});
  process.exitCode = 0;
  process.stdout.write(`process ${process.pid}\n`);
  mock.method(Math, 'max', () => -1);
  mock.timers.enable({ apis: ['Date'], now: 5 });
});
