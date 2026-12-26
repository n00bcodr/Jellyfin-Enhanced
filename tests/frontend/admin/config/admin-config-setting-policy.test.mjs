// Which settings wait for Apply, and which hold credentials (client/src/admin/config/domain/setting-policy.ts), over
// every setting there is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { repo } from '../../helpers/admin-config-page.mjs';

async function load(file) {
  const { outputFiles } = createRequire(import.meta.url)('esbuild').buildSync({
    entryPoints: [join(repo, 'client/src/admin/config', file)], bundle: true, write: false, format: 'esm', platform: 'neutral',
  });
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
}
const { isSecretSetting, waitsForApply } = await load('domain/setting-policy.ts');
const { ADDRESSES } = await load('page/form-values.ts');
const settings = Object.keys(JSON.parse(readFileSync(join(repo, 'tests/frontend/fixtures/plugin-configuration.json'), 'utf8')));

test('the settings that wait for Apply are the ones upstream holds', () => {
  // Upstream's JE_HELD (7d80e3b2, 38d4e046), with the lookbehind 0e1be05e rewrote for Safari before 16.4 (#1169).
  const held = /^(Maintenance|Analytics|JellyseerrAllowedTagExclusionPatterns$|JellyseerrAutoImportUsers$|JellyseerrImportBlockedUsers$)|(ApiKey|API_KEY|Token|UrlMappings|PathMappings|Instances)$|(?<!Image)Urls?$/;
  for (const name of [...settings, 'SeerrUrl', 'ImageUrl', 'ImageUrls', 'SonarrUrls', 'Url', 'UrlMappings', 'MyImageUrlx']) {
    assert.equal(waitsForApply(name), held.test(name), name);
  }
});

test('every credential waits for Apply and is known as one, so its value never enters the list of changes', () => {
  // Named like a credential, but not one.
  const harmless = new Set(['CustomTagRuleKey', 'JellyseerrFilterKeywords']);
  const credentials = settings.filter((name) => /key|token|password|secret|instances/i.test(name) && !harmless.has(name));
  assert.ok(credentials.length > 5, credentials.join());
  assert.deepEqual(credentials.filter((name) => !isSecretSetting(name) || !waitsForApply(name)), []);
});

test('what stays on the page as it was typed although it is refused waits for Apply, which alone keeps it from being saved', () => {
  const kept = [...ADDRESSES, 'JellyseerrUrls', 'MaintenanceModeAffectedUsers'];
  assert.ok(ADDRESSES.length > 2, ADDRESSES.join());
  assert.deepEqual(kept.filter((name) => !settings.includes(name) || !waitsForApply(name)), []);
});
