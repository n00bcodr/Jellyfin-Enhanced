// je-test: with isolation
// Run by ../pool.test.mjs after leaves-things.mjs, in the same process.
import assert from 'node:assert/strict';
import test from 'node:test';

test('finds nothing left behind', async () => {
  process.stdout.write(`process ${process.pid}\n`);
  assert.equal(process.env.JE_POOL_FIXTURE, undefined);
  assert.equal(process.env.TZ, 'UTC');
  assert.equal(globalThis.poolFixture, undefined);
  assert.equal(typeof fetch, 'function');
  assert.equal(process.listeners('unhandledRejection').some(listener => String(listener) === '() => {}'), false);
  assert.equal(Math.max(1, 2), 2);
  assert.ok(Date.now() > 1e12);
  await new Promise(done => { setTimeout(done, 120_000); });
});
