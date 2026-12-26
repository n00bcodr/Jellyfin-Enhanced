// AGENTS.md is read by every agent at its start, so each line of it costs every task: it has a limit in bytes, and what it names exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './scan.mjs';
import { brokenLinks } from '../helpers/markdown-links.mjs';

const LIMIT = 9_500;
const guide = readFileSync(join(repoRoot, 'AGENTS.md'), 'utf8');

/** What the text calls a file or folder and is none: `a/path` or `name.json` in backquotes, alone or as a word of a command, without placeholders. `*` stands for any part of a name. */
function missingPaths(text) {
  const inFolder = (folder, name) => existsSync(folder) && (/\*/.test(name) ? readdirSync(folder).some(entry => new RegExp(`^${name.replace(/[.+]/g, '\\$&').replace(/\*+/g, '.*')}$`).test(entry)) : existsSync(join(folder, name)));
  const exists = path => { const parts = path.replace(/\/(\*\*)?$/, '').split('/'), name = parts.pop(); return inFolder(join(repoRoot, ...parts), name); };
  // Short names stand for a folder of the plugin or of the client, as the text around them says.
  const roots = ['', 'client/src/', 'client/', 'Jellyfin.Plugin.JellyfinEnhanced/', 'tests/frontend/architecture/', 'tests/backend/Architecture/', 'Jellyfin.Plugin.JellyfinEnhanced/js/'];
  return [...text.matchAll(/`([^`\n]+)`/g)].flatMap(m => m[1].split(/\s+/))
    .filter(path => /^[\w.*-]+(?:\/[\w.*-]+)*\/?$/.test(path) && /\/.|\.json$/.test(path) && !roots.some(root => exists(root + path)));
}

test('AGENTS.md stays small enough to be read whole', () => {
  const bytes = Buffer.byteLength(guide);
  assert.ok(bytes <= LIMIT, `AGENTS.md has ${bytes} bytes, ${bytes - LIMIT} over its limit. Put the rule on the page of its area (the table at its end), or let it take the place of an old one; do not raise the limit.`);
});

test('AGENTS.md names no page, heading or file that is gone', () => {
  assert.deepEqual(brokenLinks(repoRoot, 'AGENTS.md'), []);
  assert.deepEqual(missingPaths(guide), []);
  assert.equal(brokenLinks(repoRoot, 'AGENTS.md', '[a](docs/gone.md) [b](CONTRIBUTING.md#gone)').length, 2, 'the check itself sees a missing page and a missing heading');
  assert.deepEqual(missingPaths('`scripts/gone.py`, `node tests/gone.mjs --all`, `tests/frontend/guards/*-gone.json`, `gone.json`, `AGENTS.md`'), ['scripts/gone.py', 'tests/gone.mjs', 'tests/frontend/guards/*-gone.json', 'gone.json']);
});
