// Whoever takes the last use of a text away runs the guards, and would otherwise hear of the text left in en.json only
// from the whole suite. How the script finds such a text is tested in tests/client-build/validate-translations.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { repoRoot } from './lib.mjs';

test('en.json holds no text that nothing shows', () => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(repoRoot, 'scripts/validate-translations.js'), 'find-unused'], { encoding: 'utf8' });
  const said = stripVTControlCharacters(stdout);
  assert.match(said, /Total translation keys: [1-9]/, `the script did not look: ${stderr}`);
  assert.deepEqual([...said.matchAll(/^ {2}- (\w+)$/gm)].map(match => match[1]), [], 'delete these from js/locales/en.json, and only there: the other languages are changed on Weblate');
  assert.equal(status, 0, said);
});
