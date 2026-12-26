import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '../../..');
const folders = [join(root, 'client/src'), join(root, 'client/html')];

// An icon of an icon font is a word ("theater_comedy"). A screen reader reads it out unless the element is hidden from
// it, or has a name of its own.
const TAG = /<(?:span|i)\b((?:\s+[\w-]+=(?:\\?"[^"]*?\\?"|'[^']*')|\s*\$\{[^}]*\})*)\s*>(?!<\/)/g;
const IN_CODE = /^\s*(\w+)\.className *= *['"`][^'"`]*(?:material-icons|je-msym|je-userreview-icon)[^;]*;\s*$/;
const NAMED = /aria-hidden|aria-label|role=/;

test('no icon of an icon font is read out by its name', () => {
  const found = [];
  for (const file of folders.flatMap(folder => readdirSync(folder, { recursive: true }).filter(name => /\.(?:ts|html)$/.test(name)).map(name => join(folder, name)))) {
    const text = readFileSync(file, 'utf8'), at = line => `${relative(root, file)}:${line}`;
    for (const match of text.matchAll(TAG)) if (/material-icons|je-msym/.test(match[1]) && !NAMED.test(match[1])) found.push(at(text.slice(0, match.index).split('\n').length));
    const lines = text.split('\n');
    lines.forEach((line, index) => {
      const name = IN_CODE.exec(line)?.[1];
      if (name && !new RegExp(`\\b${name}\\.(?:setAttribute\\('aria-(?:hidden|label)'|ariaHidden)`).test(lines.slice(index, index + 10).join('\n'))) found.push(at(index + 1));
    });
  }
  assert.deepEqual(found, []);
});
