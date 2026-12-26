import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '../../..');
const src = join(root, 'client/src');

// Engines before Chrome 88 (older Tizen and webOS TVs) throw a SyntaxError for these in a DOM query, and the code
// around the call stops there. In a style sheet they only drop their rule.
const QUERY = /\b(?:querySelector(?:All)?|matches|closest)(?:<[^()]*?>)?\(\s*(?:'[^'\n]*:(?:is|where)\(|"[^"\n]*:(?:is|where)\(|`[^`]*:(?:is|where)\()/g;

test('no DOM query in the client uses :is() or :where()', () => {
  const found = [];
  for (const file of readdirSync(src, { recursive: true })) {
    if (!/\.ts$/.test(file)) continue;
    const text = readFileSync(join(src, file), 'utf8');
    for (const match of text.matchAll(QUERY)) found.push(`${relative(root, join(src, file))}:${text.slice(0, match.index).split('\n').length}`);
  }
  assert.deepEqual(found, []);
});
