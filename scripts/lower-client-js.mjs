// Lowers the client scripts (Jellyfin.Plugin.JellyfinEnhanced/js) for older TV engines, such as
// LG webOS 6 (Chromium 79) and Tizen 5.5 (Chromium 69). They cannot parse ES2020+ syntax (`?.`, `??`,
// `??=`, numeric separators), and one such token stops a whole file from running (issue #931).
//
// Babel rewrites only that syntax (four plugins, listed below) with retainLines, so every statement
// stays on its original line. The bundle's line-identity source map (Services/ClientScriptBundle.cs)
// and stack traces therefore still point at the right line of the original file. Each output is
// checked: it parses as ES2019, it has the original line count, and every string literal and
// `function name` is still on its original line. Files that already parse as ES2019 are copied as is.
//
// The build (JellyfinEnhanced.csproj, target JeLowerClientScripts) runs this when Node and the npm
// dev dependencies are installed, and embeds the output under the original resource names.
//
// Usage: node scripts/lower-client-js.mjs <outDir> [srcDir]   (srcDir defaults to the plugin's js/)
import { readdirSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { join, relative, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Oldest engine the lowered scripts are meant for (Tizen 5.5); ES2019 syntax parses from Chromium 66 on. */
export const TARGET_CHROME = '69';

/** Folders that hold no client code. Same list as tests/frontend/core-no-regexp-lookbehind.test.mjs. */
const SKIP = new Set(['locales', 'fonts']);

function scripts(dir) {
    return readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) return SKIP.has(name) ? [] : scripts(full);
        return name.endsWith('.js') ? [full] : [];
    });
}

function parsesAs2019(acorn, code) {
    try {
        acorn.parse(code, { ecmaVersion: 2019, sourceType: 'script', allowHashBang: true });
        return true;
    } catch {
        return false;
    }
}

/** Returns the first string literal or `function name` that is no longer on its original line, or null. */
function lineIdentityError(acorn, code, lowered) {
    const lines = lowered.split('\n');
    let afterFunction = false;
    for (const token of acorn.tokenizer(code, { ecmaVersion: 'latest', locations: true, allowHashBang: true })) {
        const label = token.type.label;
        // Compared as written in the source, without quotes and escapes: Babel may re-quote a string.
        const wanted = label === 'string' && String(token.value).length >= 4 ? code.slice(token.start + 1, token.end - 1)
            : afterFunction && label === 'name' ? token.value : null;
        afterFunction = label === 'function';
        if (wanted === null) continue;
        const line = (lines[token.loc.start.line - 1] || '').replace(/\\/g, '');
        if (!line.includes(wanted.slice(0, 30).replace(/\\/g, ''))) {
            return `line ${token.loc.start.line} no longer holds ${JSON.stringify(String(token.value).slice(0, 60))}`;
        }
    }
    return null;
}

/**
 * Lowers every client script below srcDir into outDir (same relative paths).
 * @returns {{ files: number, lowered: number, failures: string[] }}
 */
export function lowerClientScripts(srcDir, outDir) {
    const babel = require('@babel/core');
    const acorn = require('acorn');
    // Only the ES2020+ syntax this code base uses (preset-env would pull in browser data with licenses
    // outside dependency-review's allow list). Anything else ES2020+ fails the ES2019 check below.
    const plugins = [
        '@babel/plugin-transform-optional-chaining',
        '@babel/plugin-transform-nullish-coalescing-operator',
        '@babel/plugin-transform-logical-assignment-operators',
        '@babel/plugin-transform-numeric-separator',
    ].map((name) => require.resolve(name));
    const failures = [];
    let lowered = 0;
    const files = scripts(srcDir);
    for (const file of files) {
        const rel = relative(srcDir, file).split('\\').join('/');
        const code = readFileSync(file, 'utf8');
        let out = code;
        if (!parsesAs2019(acorn, code)) {
            out = babel.transformSync(code, {
                filename: rel, babelrc: false, configFile: false, sourceType: 'script',
                retainLines: true, comments: true, compact: false,
                generatorOpts: { jsescOption: { minimal: true } },   // keep "…", "★" as written
                plugins,
                // `x == null` instead of `x === null || x === void 0`: only document.all tells them apart.
                // Safe here: no client script reads document.all, so no value is ever that object.
                assumptions: { noDocumentAll: true },
            }).code;
            out = out.replace(/\n*$/, '') + code.match(/\n*$/)[0];   // Babel normalises the trailing newlines
            lowered++;
            const error = !parsesAs2019(acorn, out) ? 'still does not parse as ES2019'
                : out.split('\n').length !== code.split('\n').length ? `line count ${code.split('\n').length} -> ${out.split('\n').length}`
                : lineIdentityError(acorn, code, out);
            if (error) failures.push(`js/${rel}: ${error}`);
        }
        const dest = join(outDir, rel);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, out);
    }
    return { files: files.length, lowered, failures };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [outDir, srcDir = join(repositoryRoot, 'Jellyfin.Plugin.JellyfinEnhanced', 'js')] = process.argv.slice(2);
    if (!outDir) {
        console.error('usage: node scripts/lower-client-js.mjs <outDir> [srcDir]');
        process.exit(2);
    }
    const { files, lowered, failures } = lowerClientScripts(resolve(srcDir), resolve(outDir));
    for (const f of failures) console.error(`lower-client-js: ${f}`);
    console.log(`lower-client-js: ${files} scripts, ${lowered} lowered for Chromium ${TARGET_CHROME}, ${failures.length} failed`);
    process.exit(failures.length ? 1 : 0);
}
