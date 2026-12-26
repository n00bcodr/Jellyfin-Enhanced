import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

const script = fileURLToPath(new URL('../../scripts/validate-translations.js', import.meta.url));
const english = createRequire(import.meta.url)('../../Jellyfin.Plugin.JellyfinEnhanced/js/locales/en.json');
const { unusedKeys } = createRequire(import.meta.url)(script);

test('en.json holds no text that nothing shows, and find-unused lists only keys that no source names', () => {
  const { status, stdout } = spawnSync(process.execPath, [script, 'find-unused'], { encoding: 'utf8' });
  const listed = [...stripVTControlCharacters(stdout).matchAll(/^ {2}- (\w+)$/gm)].map(match => match[1]);
  assert.match(stdout, /Total translation keys: [1-9]/);
  // Through a renamed `JE`, from a table, from a template with a name in the middle, with an ending, and as a plural form.
  for (const live of ['toast_no_video_found', 'activity_verb_favorited', 'leavingsoon_status_failed', 'maintainerr_marked_days', 'arr_search_started_one']) {
    assert.ok(live in english, live);
    assert.ok(!listed.includes(live), `${live} is in use`);
  }
  assert.equal(status, listed.length ? 1 : 0, 'the exit code says whether there are any');
  assert.deepEqual(listed, [], 'delete these from js/locales/en.json, and only there: the other languages are changed on Weblate');
});

test('a key is used when a source names it or can build it', () => {
  const keys = ['named', 'in_table', 'tag_kind_label', 'tag_kind_other_text', 'row_hidden', 'saved_days', 'gone_days', 'found_one', 'lost_one', 'named_part'];
  const sources = ['JE2.t("named"); const table = { a: \'in_table\' };', 'tx(`tag_${kind}_label`); JE.t(\'row_\' + name);', 'done(\'saved\', `${key}_days`); JE.t("found", { count })'];
  assert.deepEqual(unusedKeys(keys, sources), ['tag_kind_other_text', 'gone_days', 'lost_one', 'named_part']);
});
