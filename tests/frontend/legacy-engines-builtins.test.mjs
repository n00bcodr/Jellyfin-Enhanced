// Lowering (scripts/lower-client-js.mjs) changes syntax only, so built-ins newer than Chromium 69 have to be
// shimmed at the top of plugin.js, which runs before every module, or not used at all (issue #931).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHarness, jsRoot } from './helpers/harness.mjs';

const skip = new Set(['locales', 'fonts']);

/** @returns {string[]} Every .js file below dir, skipping locale and font folders. */
function scripts(dir) {
    return readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) return skip.has(name) ? [] : scripts(full);
        return name.endsWith('.js') ? [full] : [];
    });
}

/** The part of plugin.js that fills in missing built-ins. */
function shims() {
    const source = readFileSync(join(jsRoot, 'plugin.js'), 'utf8');
    const start = source.indexOf('const addMissing');
    const end = source.indexOf('// Create the global namespace');
    assert.ok(start > 0 && end > start, 'the shims sit above the global namespace in plugin.js');
    return `(function () { ${source.slice(start, end)} })();`;
}

test('plugin.js fills in the built-ins an old engine lacks', async () => {
    const h = createHarness();
    const w = h.window;
    const native = w.eval('Object.hasOwn');
    w.eval(shims());
    assert.equal(w.eval('Object.hasOwn'), native, 'an engine that has the built-in keeps its own');

    w.eval('delete Object.hasOwn; delete Object.fromEntries; delete Promise.allSettled; window.queueMicrotask = undefined;');
    w.eval(shims());

    assert.equal(w.eval('Object.hasOwn({ a: undefined }, "a")'), true);
    assert.equal(w.eval('Object.hasOwn({}, "toString")'), false);
    assert.equal(w.eval('Object.hasOwn(Object.create(null), "a")'), false);
    assert.equal(w.eval('JSON.stringify(Object.fromEntries(new Map([["a", 1], ["b", [2]]])))'), '{"a":1,"b":[2]}');
    assert.equal(w.eval('JSON.stringify(Object.fromEntries(new URLSearchParams("x=1&y=2")))'), '{"x":"1","y":"2"}');
    assert.equal(await w.eval('Promise.allSettled([1, Promise.reject("no"), Promise.resolve(2)]).then(JSON.stringify)'),
        '[{"status":"fulfilled","value":1},{"status":"rejected","reason":"no"},{"status":"fulfilled","value":2}]');
    assert.equal(await w.eval('Promise.allSettled([]).then(JSON.stringify)'), '[]');
    assert.equal(await w.eval('new Promise((resolve) => { let order = "a"; queueMicrotask(() => { order += "c"; resolve(order); }); order += "b"; })'), 'abc');
    assert.equal(w.eval('Object.keys(Object).length + Object.keys(Promise).length'), 0, 'the shims are not enumerable');
    h.close();
});

test('no client script calls a newer built-in that has no shim', () => {
    const newer = /\bstructuredClone\(|\.(?:replaceAll|matchAll|at|findLast|findLastIndex|toSorted|toReversed|toSpliced)\(|\bPromise\.(?:any|withResolvers|try)\(|\b(?:Object|Map)\.groupBy\(|\bAbortSignal\.(?:any|timeout)\(|\brandomUUID\(/;
    const offenders = [];
    for (const file of scripts(jsRoot)) {
        readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
            if (newer.test(line) && !/^\s*(\/\/|\/?\*)/.test(line)) offenders.push(`js/${relative(jsRoot, file)}:${i + 1}`);
        });
    }
    assert.deepEqual(offenders, []);
});
