// Run by ../pool.test.mjs: a file whose process ends in the middle.
import test from 'node:test';

test('before', () => {});
test('ends the process', () => process.exit(3));
test('never reached', () => {});
