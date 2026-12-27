// A link in our Markdown leads somewhere: the file is there, and so is the heading. (Links into the settings page: admin/config/admin-config-address.test.mjs.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repoRoot } from './scan.mjs';
import { brokenLinks, markdownFiles, moved, sourceFiles } from '../helpers/markdown-links.mjs';

test('no page links to a file or a heading that is gone', () => {
  const files = markdownFiles();
  assert.ok(files.length > 80 && files.includes('README.md') && files.includes('docs/index.md'), `the pages are found (${files.length})`);
  assert.deepEqual(files.flatMap(file => brokenLinks(repoRoot, file)), [], 'after moving or renaming a page or heading, search for its old name');
});

test('no link was left unchecked for want of its folder', t => {
  const unseen = [];
  for (const file of markdownFiles()) brokenLinks(repoRoot, file, undefined, undefined, unseen);
  if (unseen.length) t.skip(`not checked, a public copy is made without the folder: ${unseen.join(', ')}`);
});

test('no text of the plugin sends a user to a page or heading of the documentation that is gone', () => {
  const files = sourceFiles();
  assert.ok(files.length > 800, `the sources are found (${files.length})`);
  assert.deepEqual(files.flatMap(file => brokenLinks(repoRoot, file)), []);
  assert.equal(brokenLinks(repoRoot, 'x.ts', "'https://n00bcodr.github.io/Jellyfin-Enhanced/latest/enhanced/gone/', 'https://n00bcodr.github.io/Jellyfin-Enhanced/latest/enhanced/tags/#gone', 'https://n00bcodr.github.io/Jellyfin-Enhanced/latest/enhanced/tags/#presets'").length, 2);
});

test('an old address of the tags page is sent on to a heading that is there', () => {
  const old = Object.keys(moved), page = old.map(anchor => `[x](/Jellyfin-Enhanced/latest/enhanced/tags/#${anchor})`).join('\n');
  assert.ok(old.length > 40, `the redirects are found (${old.length})`);
  assert.deepEqual(brokenLinks(repoRoot, 'README.md', page), [], 'the page and heading behind it are in docs/javascripts/extra.js, MOVED');
  assert.equal(brokenLinks(repoRoot, 'README.md', '[a](/Jellyfin-Enhanced/latest/enhanced/tags/#old) [b](/Jellyfin-Enhanced/latest/enhanced/tags/#older)', { old: ['tags-status', 'gone'], older: ['gone', 'x'] }).length, 2);
});

test('the check sees each kind of broken link, and no other', () => {
  const page = [
    '[gone](gone.md) ![gone](../gone.png) <a href="../gone/">x</a>', '[no heading](../CONTRIBUTING.md#gone) [none here](#gone)', '[site](/Jellyfin-Enhanced/latest/gone/) [no index](/Jellyfin-Enhanced/latest/seerr/) [source](/Jellyfin-Enhanced/latest/enhanced/tags.md)', '[ref]: gone-too.md',
    '## Here & there', '[a](#here-there) [b](#here--there) [c](../CONTRIBUTING.md#robustness-and-security-rules) [d](index.md?x=1) [e](https://example.com/gone) [f](/Jellyfin-Enhanced/)', '`[code](gone.md)`', '```', '[code](gone.md)', '```', '<!-- [comment](gone.md) -->',
  ].join('\n');
  assert.deepEqual(brokenLinks(repoRoot, 'docs/planted.md', page).map(line => line.replace(/^docs\/planted\.md:/, '').split(':')[0]).sort(),
    ['1 ../gone.png', '1 ../gone/', '1 gone.md', '2 #gone', '2 ../CONTRIBUTING.md#gone', '3 /Jellyfin-Enhanced/latest/enhanced/tags.md', '3 /Jellyfin-Enhanced/latest/gone/', '3 /Jellyfin-Enhanced/latest/seerr/', '4 gone-too.md']);
});

test('a link to what only the maintainer\'s copy has is no broken one in a public copy, and one like any other in the maintainer\'s', t => {
  const root = mkdtempSync(join(tmpdir(), 'je-links-')), page = '[a](.forgejo/CONTRIBUTING.md) [b](gone/CONTRIBUTING.md) [c](docs/upstream-sync-procedure.md)';
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const unseen = [];
  assert.deepEqual(brokenLinks(root, 'README.md', page, undefined, unseen), ['README.md:1 gone/CONTRIBUTING.md: no such file']);
  assert.deepEqual(unseen, ['README.md:1 .forgejo/CONTRIBUTING.md', 'README.md:1 docs/upstream-sync-procedure.md'], 'and it is said which one nobody looked at');
  mkdirSync(join(root, '.forgejo'));
  assert.equal(brokenLinks(root, 'README.md', page).length, 3, 'where `.forgejo` is, all of them are looked for');
});
