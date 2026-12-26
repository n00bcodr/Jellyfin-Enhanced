// Upstream 0e1be05e (tests/frontend/core-no-regexp-lookbehind.test.mjs): Safari before 16.4 cannot parse a RegExp
// lookbehind, and one literal stops the whole file from running (upstream issue 1169). Guards every shipped client
// script and the admin page script. Here those are build outputs (js/, min/js/ and Configuration/), so the guard reads
// what the browser gets, whatever client/src module a pattern comes from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../Jellyfin.Plugin.JellyfinEnhanced');
const skip = new Set(['locales', 'fonts']);

/** @returns {string[]} Every .js file below dir, and every page (its scripts are inline), skipping locale and font folders. */
function scripts(dir) {
    return readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) return skip.has(name) ? [] : scripts(full);
        return /\.(js|html)$/.test(name) ? [full] : [];
    });
}

test('no client script uses a RegExp lookbehind', () => {
    const offenders = [];
    for (const dir of ['js', 'min', 'Configuration']) {
        for (const file of scripts(join(root, dir))) {
            const lines = readFileSync(file, 'utf8').split('\n');
            lines.forEach((line, i) => {
                if (/\(\?<[=!]/.test(line) && !/^\s*(\/\/|\*)/.test(line)) offenders.push(`${file}:${i + 1}`);
            });
        }
    }
    assert.deepEqual(offenders, []);
});

test('the rewritten pattern keeps its old results', () => {
    // Upstream also checks its admin page's JE_HELD pattern here: admin/config/admin-config-setting-policy.test.mjs.
    const oldAd = /(?<![A-Za-z0-9])AD(?![A-Za-z0-9])/, newAd = /(?:^|[^A-Za-z0-9])AD(?![A-Za-z0-9])/;
    for (const t of ['AD', 'English AD', 'English (AD)', 'ADD', 'bAD', 'x.AD.y', 'ad', '']) {
        assert.equal(newAd.test(t), oldAd.test(t), t);
    }
});
