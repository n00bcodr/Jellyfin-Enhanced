// Older TV engines (LG webOS 6 = Chromium 79, Tizen 5.5 = Chromium 69) cannot parse ES2020+ syntax, and one
// `?.` stops a whole file from running (issue #931). The build lowers js/ with scripts/lower-client-js.mjs;
// this checks that every client script still lowers cleanly: it parses as ES2019, keeps its line count, and
// keeps every string literal and `function name` on its original line (the bundle's source map relies on it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { lowerClientScripts, TARGET_CHROME } from '../../scripts/lower-client-js.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../Jellyfin.Plugin.JellyfinEnhanced');
const acorn = createRequire(import.meta.url)('acorn');

test(`every client script lowers for Chromium ${TARGET_CHROME} with its lines in place`, () => {
    const out = mkdtempSync(join(tmpdir(), 'je-lowered-'));
    try {
        const { files, lowered, failures } = lowerClientScripts(join(root, 'js'), out);
        assert.deepEqual(failures, []);
        assert.ok(files > 100, `found ${files} client scripts`);
        assert.ok(lowered > 0, 'nothing needed lowering: is the ES2019 check still working?');

        // The loader is the one script an old engine parses before anything else.
        const loader = readFileSync(join(out, 'plugin.js'), 'utf8');
        assert.doesNotThrow(() => acorn.parse(loader, { ecmaVersion: 2019, sourceType: 'script' }));
    } finally {
        rmSync(out, { recursive: true, force: true });
    }
});

test('lowering rewrites ES2020+ syntax and leaves everything else on its line', () => {
    const out = mkdtempSync(join(tmpdir(), 'je-lowered-fixture-'));
    const src = mkdtempSync(join(tmpdir(), 'je-lowered-src-'));
    try {
        const code = [
            '(function () {',
            "    const title = item?.Name ?? 'Untitled';",
            '    const ticks = 10_000_000;',
            '    function describe(x) { return x?.[0]?.Type || "none"; }',
            "    cache.value ??= 'Critics\\' Choice…';",
            '})();',
            '',
        ].join('\n');
        writeFileSync(join(src, 'sample.js'), code);
        const { lowered, failures } = lowerClientScripts(src, out);
        assert.equal(lowered, 1);
        assert.deepEqual(failures, []);
        const result = readFileSync(join(out, 'sample.js'), 'utf8');
        assert.doesNotThrow(() => acorn.parse(result, { ecmaVersion: 2019, sourceType: 'script' }));
        const lines = result.split('\n');
        assert.equal(lines.length, code.split('\n').length);
        assert.match(lines[1], /Untitled/);
        assert.match(lines[3], /function describe/);
        assert.match(lines[4], /Choice…/);
        assert.doesNotMatch(result, /\?\.|\?\?|_000/);
    } finally {
        rmSync(out, { recursive: true, force: true });
        rmSync(src, { recursive: true, force: true });
    }
});

