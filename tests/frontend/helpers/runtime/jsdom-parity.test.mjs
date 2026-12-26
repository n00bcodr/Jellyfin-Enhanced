// The accelerated jsdom (jsdom/patches.cjs) must be indistinguishable from the published one: every observation in
// jsdom-observations.mjs is made on both and compared.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { promisify } from 'node:util';
import { observations, productSelectors } from './jsdom-observations.mjs';
import { stock } from './jsdom.mjs';

// The published jsdom's compiled code goes where the build keeps it: Node keeps one version of a file, and in the suite's own folder it would replace the edited one.
const kept = process.env.NODE_COMPILE_CACHE && { NODE_COMPILE_CACHE: fileURLToPath(new URL('../../../../node_modules/.cache/client-build-compile-cache', import.meta.url)) };
const published = promisify(execFile)(process.execPath, [fileURLToPath(new URL('./jsdom-observations.mjs', import.meta.url))], { env: { ...process.env, ...kept, JE_STOCK_JSDOM: '1' }, maxBuffer: 1 << 28 })
  .then(({ stdout }) => JSON.parse(stdout));
published.catch(() => {});                      // reported by the tests that wait for it

test('the comparison is made with the accelerated jsdom, over the selectors of the product', () => {
  assert.equal(stock, false, 'JE_STOCK_JSDOM must not be set for the suite');
  assert.ok(productSelectors().length > 700, `${productSelectors().length} selectors found in client/src`);
});

for (const [name, observe] of Object.entries(observations)) {
  test(`the same as the published jsdom: ${name}`, async () => {
    const seen = JSON.parse(JSON.stringify(await observe()));
    assert.deepEqual(seen, (await published)[name]);
  });
}
