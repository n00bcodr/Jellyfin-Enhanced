// Run by ../pool.test.mjs: a test that takes 600 MB and goes on for ever, always with another test in it, so that only its memory can stop it.
import test from 'node:test';

const kept = [];
test('grows', async t => { for (;;) await t.test('more', () => { if (kept.length < 40) kept.push(Buffer.alloc(15e6, 1)); }); });
