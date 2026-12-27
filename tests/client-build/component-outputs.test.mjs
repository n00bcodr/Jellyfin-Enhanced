// Gate FE G's check of js/component-scripts.json and the client/entries output keys (scripts/check-component-outputs.mjs):
// restructure-base plus the approved additions, and nothing else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkCheckout, componentOutputProblems, readApproved } from '../../scripts/check-component-outputs.mjs';

const SHA = 'abcaa16d21dc3a02b2f524b8b7565360c8d6878e';
const approved = readApproved({ additions: [{
  module: 'tags/new.js', after: 'tags/b.js', manifest: 'client/entries/tags.json', upstream: SHA,
  why: 'A module upstream added as a group of its own; approved for this test.',
}] });
const baseScripts = ['// a note', 'core/a.js', 'tags/b.js', 'tags/c.js'];
const baseEntries = { 'client/entries/core.json': ['js/core/a.js'], 'client/entries/tags.json': ['js/tags/b.js', 'js/tags/c.js'] };
const check = (scripts, entries = baseEntries) => componentOutputProblems({ baseScripts, scripts, baseEntries, entries, approved });
const withNew = { ...baseEntries, 'client/entries/tags.json': [...baseEntries['client/entries/tags.json'], 'js/tags/new.js'] };

test('restructure-base as it is passes, and so does an approved addition not added yet', () => {
  assert.deepEqual(check([...baseScripts]), []);
});

test('an approved addition at its place, with its output key, passes', () => {
  assert.deepEqual(check(['// a note', 'core/a.js', 'tags/b.js', 'tags/new.js', 'tags/c.js'], withNew), []);
});

test('an approved addition elsewhere, twice, or without its key fails', () => {
  assert.match(check(['// a note', 'core/a.js', 'tags/b.js', 'tags/c.js', 'tags/new.js'], withNew).join('\n'), /must come right after tags\/b\.js/);
  assert.match(check(['// a note', 'core/a.js', 'tags/b.js', 'tags/new.js', 'tags/new.js', 'tags/c.js'], withNew).join('\n'), /more than once/);
  assert.match(check(['// a note', 'core/a.js', 'tags/b.js', 'tags/new.js', 'tags/c.js']).join('\n'), /without its output key/);
  assert.match(check([...baseScripts], withNew).join('\n'), /keyed in client\/entries\/tags\.json but not in/);
  const elsewhere = { ...baseEntries, 'client/entries/core.json': ['js/core/a.js', 'js/tags/new.js'] };
  assert.match(check(['// a note', 'core/a.js', 'tags/b.js', 'tags/new.js', 'tags/c.js'], elsewhere).join('\n'), /approved for client\/entries\/tags\.json, not here/);
});

test('an addition that is not on the list fails, in the manifest and as a key', () => {
  assert.match(check(['// a note', 'core/a.js', 'tags/b.js', 'tags/other.js', 'tags/c.js']).join('\n'), /tags\/other\.js is not in restructure-base and not an approved addition/);
  assert.match(check([...baseScripts], { ...baseEntries, 'client/entries/core.json': ['js/core/a.js', 'js/core/z.js'] }).join('\n'), /js\/core\/z\.js is not in restructure-base/);
  assert.match(check([...baseScripts], { ...baseEntries, 'client/entries/more.json': ['js/x.js'] }).join('\n'), /a manifest restructure-base does not have/);
});

test('a removal, a rename, a reordering or a changed note of an existing entry fails', () => {
  assert.match(check(['// a note', 'core/a.js', 'tags/c.js']).join('\n'), /tags\/b\.js \(in restructure-base\) was removed or renamed/);
  assert.match(check(['// a note', 'core/a.js', 'tags/bb.js', 'tags/c.js']).join('\n'), /removed or renamed/);
  assert.match(check(['// a note', 'tags/b.js', 'core/a.js', 'tags/c.js']).join('\n'), /reordered/);
  assert.match(check(['// another note', 'core/a.js', 'tags/b.js', 'tags/c.js']).join('\n'), /another note.*not in restructure-base|removed or renamed/);
  assert.match(check([...baseScripts], { ...baseEntries, 'client/entries/tags.json': ['js/tags/b.js'] }).join('\n'), /js\/tags\/c\.js was removed or renamed/);
  const { 'client/entries/core.json': _core, ...without } = baseEntries;
  assert.match(check([...baseScripts], without).join('\n'), /core\.json: removed/);
});

test('the approved list must say which upstream commit and why', () => {
  const entry = { module: 'x.js', after: 'y.js', manifest: 'client/entries/x.json', upstream: SHA, why: 'A module upstream added as a group of its own; approved.' };
  assert.equal(readApproved({ additions: [entry] }).length, 1);
  assert.throws(() => readApproved({ additions: [{ ...entry, upstream: 'abcaa16d' }] }), /full 40-character/);
  assert.throws(() => readApproved({ additions: [{ ...entry, why: 'because' }] }), /why/);
  assert.throws(() => readApproved({ additions: [{ ...entry, manifest: 'elsewhere.json' }] }), /manifest/);
  assert.throws(() => readApproved({ additions: [entry, entry] }), /listed twice/);
  assert.throws(() => readApproved({}), /additions/);
});

const here = checkCheckout(new URL('../..', import.meta.url).pathname);
test('this checkout passes against restructure-base', t => {
  for (const note of here.notes) t.diagnostic(note);
  assert.deepEqual(here.problems, []);
});

test('every approved addition was looked for in its upstream commit', t => {
  if (here.unfetched.length) t.skip(`${here.unfetched.length} not checked: this clone does not have the upstream commits`);
});

/** A small checkout with the kept copy of the base's lists; with a repository of its own that has the tag, or with none. */
function checkout(t, { tag }) {
  const root = mkdtempSync(join(tmpdir(), 'je-outputs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, content) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), JSON.stringify(content)); };
  put('Jellyfin.Plugin.JellyfinEnhanced/js/component-scripts.json', ['// a note', 'a.js', 'b.js']);
  put('client/entries/core.json', { 'js/a.js': 'client/src/a.ts', 'js/b.js': 'client/src/b.ts' });
  put('scripts/component-outputs-approved.json', { additions: [] });
  put('scripts/component-outputs-base.json', { scripts: ['// a note', 'a.js', 'b.js'], entries: { 'client/entries/core.json': ['js/a.js', 'js/b.js'] } });
  if (tag) for (const args of [['init', '--quiet'], ['add', '-A'], ['commit', '--quiet', '-m', 'base'], ['tag', 'restructure-base']]) {
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'maintenance.auto=false', ...args], { cwd: root });
  }
  return { root, put };
}

test('a copy without the tag is held against the lists the repository keeps of it, and says so', t => {
  const { root, put } = checkout(t, { tag: false });
  const same = checkCheckout(root);
  assert.deepEqual(same.problems, []);
  assert.match(same.notes.join('\n'), /no tag restructure-base/);
  put('client/entries/core.json', { 'js/a.js': 'client/src/a.ts' });
  assert.match(checkCheckout(root).problems.join('\n'), /js\/b\.js was removed or renamed/);
});

test('where the tag is, the kept lists must be the tag\'s, and the tag\'s count', t => {
  const { root, put } = checkout(t, { tag: true });
  assert.deepEqual(checkCheckout(root), { problems: [], notes: [], unfetched: [] });
  put('client/entries/core.json', { 'js/a.js': 'client/src/a.ts' });
  put('scripts/component-outputs-base.json', { scripts: ['// a note', 'a.js', 'b.js'], entries: { 'client/entries/core.json': ['js/a.js'] } });
  assert.match(checkCheckout(root).problems.join('\n'), /component-outputs-base\.json is not what restructure-base holds/);
  assert.match(checkCheckout(root).problems.join('\n'), /js\/b\.js was removed or renamed/);
});
