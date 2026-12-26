// Asked for some titles, Jellyfin also counts every title that matches unless it is told not to (EnableTotalRecordCount), and
// for that it goes through the library a second time: seconds in a large one, with somebody waiting for the answer. Nothing
// in JE shows that number, so every query that is cut short by a Limit says it does not need it.
// je-test: with client-sources
import test from 'node:test';
import assert from 'node:assert/strict';
import { listSources, readSource } from './scan.mjs';

/** Queries that say it elsewhere (tests/frontend/pages/pages-catchup-deck.test.mjs), or that are not for Jellyfin's titles. */
const ELSEWHERE = [/features[/]catchup[/]catchup-core[.]ts$/, /admin[/]config[/]sections[/]arr[.]ts$/];
/** The lines with a Limit whose query, four lines around it, does not say that it needs no count. */
function counted(text) {
  const lines = text.split('\n');
  return lines.filter((line, i) => /\bLimit\s*[:=]/.test(line) && !lines.slice(Math.max(0, i - 4), i + 5).join('\n').includes('EnableTotalRecordCount')).map(line => line.trim());
}

test('the scan finds a query with a Limit that has its matches counted, and lets the others be', () => {
  assert.deepEqual(counted("getItems(user, {\n  Recursive: true,\n  Limit: 1\n})"), ['Limit: 1']);
  assert.deepEqual(counted("getItems(user, {\n  Limit: 1,\n  EnableTotalRecordCount: false\n})\n`/Items?Limit=9&EnableTotalRecordCount=false`"), []);
});

test('no query for a few titles has Jellyfin count all that match', () => {
  const found = listSources(['.ts']).filter(file => !ELSEWHERE.some(one => one.test(file))).flatMap(file => counted(readSource(file)).map(line => `${file}: ${line.slice(0, 160)}`));
  assert.deepEqual(found, []);
});
