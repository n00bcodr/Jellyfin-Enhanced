// Whether a suite ran all of its tests: what it reported is compared with what this run found in the sources, never with
// a stored list. A test that is missing or came twice, a file without a result and an empty suite are failures, whatever
// the suite's exit code says and wherever its tests ran.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const some = names => `${names.slice(0, 5).join(', ')}${names.length > 5 ? `, … (${names.length} in all)` : ''}`;
const name = line => line.slice(line.indexOf(' ') + 1);
const tally = names => { const counts = new Map(); for (const each of names) counts.set(each, (counts.get(each) ?? 0) + 1); return counts; };

/** `lines` (`PASS|FAIL|SKIP <test>`) must hold exactly the tests `expected` names, each as often as it is there. */
export function sameTests(expected, lines) {
  if (!expected.length) return 'no tests were found';
  const wanted = tally(expected), got = tally(lines.map(name));
  const missing = [...wanted].filter(([test, count]) => (got.get(test) ?? 0) < count).map(([test]) => test);
  const extra = [...got].filter(([test, count]) => count > (wanted.get(test) ?? 0)).map(([test]) => test);
  return [missing.length && `no result for ${some(missing)}`, extra.length && `more results than tests for ${some(extra)}`].filter(Boolean).join('; ') || undefined;
}

/**
 * Every file must have results (`PASS <file> :: <test>`), in one piece: a file that ran twice has two. A file without
 * tests has none, though node:test reports it as a test with the file's name.
 */
export function everyFile(files, lines) {
  if (!files.length) return 'no test files were found';
  const pieces = [];
  for (const line of lines) {
    const [file, test] = name(line).split(' :: ', 2);
    if (file !== pieces.at(-1) && !test.endsWith(file)) pieces.push(file);
  }
  return sameTests(files, pieces.map(file => `RAN ${file}`));
}

/** The files below `folder` whose names end with `ending`, relative to `root`. */
export function filesBelow(root, folder, ending) {
  return readdirSync(join(root, folder), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith(ending) && !entry.parentPath.includes('node_modules'))
    .map(entry => join(entry.parentPath, entry.name).slice(root.length + 1));
}
