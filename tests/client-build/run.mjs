// Runs the client builder's tests: `node tests/client-build/run.mjs [files] [--results <file>]`, the file for a line
// `PASS|FAIL|SKIP <file> :: <test>` for each. All files share one process: each needs
// TypeScript, esbuild and mostly jsdom, and loading those for every file costs a third of the work. No file changes
// anything outside its own temporary folders. A single file also runs with plain `node --test <file>`.
import { enableCompileCache } from 'node:module';
import { createWriteStream, existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { compose } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import ratchetReporter from '../../scripts/restructure-gates-reporter.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url)), here = join(root, 'tests/client-build');
// V8's code of the modules, where the build keeps it.
if (process.env.JE_NODE_COMPILE_CACHE !== '0' && existsSync(join(root, 'node_modules'))) enableCompileCache(process.env.NODE_COMPILE_CACHE || join(root, 'node_modules/.cache/client-build-compile-cache'));
const { run } = await import('node:test'), { spec } = await import('node:test/reporters');

const { values: { results }, positionals } = parseArgs({ options: { results: { type: 'string' } }, allowPositionals: true });
const given = positionals.map(file => resolve(file));
const files = given.length ? given : readdirSync(here).filter(name => name.endsWith('.test.mjs')).sort().map(name => join(here, name));
if (!files.length) throw new Error(`no test files in ${here}`);
process.chdir(root);
let missing = 0, ended = false;                        // tests and suites that were registered and gave no result yet
const events = run({ files, isolation: 'none', timeout: 300_000 })   // a hang guard: no test takes seconds
  .on('test:enqueue', () => { missing++; }).on('test:pass', () => { missing--; }).on('test:fail', () => { missing--; })
  .on('test:pass', ({ name, file }) => { if (name === file) { console.error(`${file}: there is no test in it`); process.exitCode = 1; } })   // node:test passes such a file
  .on('test:fail', ({ todo }) => { if (todo === undefined || todo === false) process.exitCode = 1; })
  .on('end', () => { ended = true; });
process.on('exit', () => { if (missing || !ended) { console.error(`the process ended with ${missing} tests or suites without a result`); process.exitCode = 1; } });
if (results) compose(events, ratchetReporter).pipe(createWriteStream(results));
events.compose(new spec()).pipe(process.stdout);
