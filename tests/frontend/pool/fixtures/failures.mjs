// Run by ../pool.test.mjs: every way a test can fail.
import assert from 'node:assert/strict';
import test from 'node:test';

test('deep', () => assert.deepEqual({ a: 1, b: [1, 2] }, { a: 1, b: [1, 3] }));
test('parent', async t => {
  await t.test('good child', () => {});
  await t.test('bad child', () => { console.log('printed by a test'); throw new TypeError('wrong', { cause: new Error('inner') }); });
});
test('rejects later', async () => { Promise.reject(new Error('late')); await new Promise(done => { setTimeout(done, 20); }); });
test('skipped', { skip: 'why' }, () => {});
test('todo', { todo: true }, () => { throw new Error('not yet'); });
test('good', () => {});
// Last, because in Node 22 the time limit is the whole file's.
test('waits for something that never happens', () => new Promise(() => {}));
