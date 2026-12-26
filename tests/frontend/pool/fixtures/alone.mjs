// je-test: own-process
// Run by ../pool.test.mjs: a file that no other file shares a process with.
import test from 'node:test';

test('has its own process', () => { process.stdout.write(`process ${process.pid}\n`); });
