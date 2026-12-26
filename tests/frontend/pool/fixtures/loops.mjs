// Run by ../pool.test.mjs: a test that never gives the process back. With JE_POOL_SOCKET it says there first that it runs.
import { connect } from 'node:net';
import { once } from 'node:events';
import test from 'node:test';

test('before', () => {});
test('around', async t => {
  await t.test('loops for ever', async () => {
    if (process.env.JE_POOL_SOCKET) await once(connect(process.env.JE_POOL_SOCKET), 'connect');
    for (;;);
  });
});
