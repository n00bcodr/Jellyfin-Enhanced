import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '../../..'), src = join(root, 'client/src');
// A column of at least 340 px is wider than what a phone of 360 px leaves of its screen, so the cards end outside it.
const TOO_WIDE = /minmax\((2[89]\d|[3-9]\d\d)px/g;
// The two columns of the shortcuts lie under each other on a phone (ui-styles.ts).
const STACKED = /settings-panel\/ui-panel-template\.ts/;

test('a grid whose columns are wider than a small phone gives way to the screen', () => {
  const found = [];
  for (const file of readdirSync(src, { recursive: true })) {
    if (!/\.(?:css|ts)$/.test(file) || STACKED.test(file)) continue;
    const text = readFileSync(join(src, file), 'utf8');
    for (const match of text.matchAll(TOO_WIDE)) found.push(`${relative(root, join(src, file))}:${text.slice(0, match.index).split('\n').length} ${match[0]}`);
  }
  assert.deepEqual(found, [], 'write minmax(min(340px, 100%), 1fr)');
});
