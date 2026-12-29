// Runs the frontend suite: `node tests/frontend/run.mjs [test files or a part of their names] [node:test reporter and filter options]`.
// The files run in a pool of warm processes (pool/pool.mjs) on virtual time and the accelerated jsdom
// (helpers/runtime/setup.mjs). A file can also be run on its own with plain `node --test <file>`.
import { spawnSync } from 'node:child_process';
import { appendFileSync, createWriteStream, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { compose } from 'node:stream';
import { finished } from 'node:stream/promises';
import * as builtin from 'node:test/reporters';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { discoverTests, namedTests, repositoryRoot, splitFirst, testArguments, testConcurrency, testEnvironment, typeScriptFlags } from './helpers/discovery.mjs';
import featureContextHelper from './helpers/feature-context.cjs';
import { runPool } from './pool/pool.mjs';

const list = { type: 'string', multiple: true };
const known = {
  'test-reporter': list, 'test-reporter-destination': list, 'test-name-pattern': list, 'test-skip-pattern': list,
  'test-only': { type: 'boolean' }, 'test-timeout': { type: 'string' }, 'test-concurrency': { type: 'string' },
};
const args = process.argv.slice(2);
const { values, positionals, tokens } = parseArgs({ args, options: known, allowPositionals: true, strict: false, tokens: true });
// An option this runner does not have (--inspect-brk, --test-isolation, …) or JE_TEST_POOL=0: plain `node --test`.
const plain = process.env.JE_TEST_POOL === '0' || tokens.some(token => token.kind === 'option' && !(token.name in known));

// JE_TESTS_FIRST names a file listing test files (repository-relative), e.g. the ones a change can reach
// (scripts/restructure-gates.sh takes them from the affected map); JE_TESTS_PART=first runs only those, =rest only the
// others. The gate runs the two parts one after the other, so a broken change fails in the first seconds.
function selected() {
  if (positionals.length && !plain) {
    try { return namedTests(positionals); } catch (error) { console.error(error.message); process.exit(1); }
  }
  const all = discoverTests();
  if (!process.env.JE_TESTS_FIRST || !process.env.JE_TESTS_PART) return all;
  const parts = splitFirst(all, readFileSync(process.env.JE_TESTS_FIRST, 'utf8').split('\n').filter(Boolean));
  if (!(process.env.JE_TESTS_PART in parts)) throw new Error(`JE_TESTS_PART must be first or rest, not ${process.env.JE_TESTS_PART}`);
  return parts[process.env.JE_TESTS_PART];
}

/** `/pattern/flags` or a plain pattern, as `node --test` reads it. */
function pattern(text) {
  const literal = /^\/(.*)\/([a-z]*)$/s.exec(text);
  return literal ? new RegExp(literal[1], literal[2]) : new RegExp(text);
}

async function reporter(name) {
  const loaded = builtin[name] ?? builtin.default?.[name] ?? (await import(/^\.{0,2}\//.test(name) ? pathToFileURL(resolve(name)).href : name)).default;
  return loaded.prototype && Object.getOwnPropertyDescriptor(loaded.prototype, 'constructor') ? new loaded() : loaded;
}

/** One process for each 1.3 GB that is free, about what one grows to (pool.mjs): more would make the machine swap. A given number is used as it is. */
const affordable = process.env.JE_TEST_CONCURRENCY ? testConcurrency : Math.max(2, Math.min(testConcurrency, Math.floor(process.availableMemory() / 1.3e9)));

async function runInPool(files) {
  const reporters = values['test-reporter'] ?? ['spec'], destinations = values['test-reporter-destination'] ?? ['stdout'];
  if (reporters.length !== destinations.length) throw new Error('give one --test-reporter-destination for each --test-reporter');
  const sinks = await Promise.all(reporters.map(async (name, i) => {
    const standard = { stdout: process.stdout, stderr: process.stderr }[destinations[i]];
    const output = standard ?? createWriteStream(destinations[i]);
    const events = [];
    let wake = () => {}, open = true;
    const stream = compose(async function* () { for (;;) { while (events.length) yield events.shift(); if (!open) return; await new Promise(next => { wake = next; }); } }, await reporter(name));
    const done = standard ? finished(stream, { writable: false }) : finished(output);
    stream.pipe(output, { end: !standard });
    return { push(event) { events.push(event); wake(); }, async end() { open = false; wake(); await done; } };
  }));
  // JE_EARLY_FAILURES names a file that each failing test is appended to the moment it fails.
  const log = process.env.JE_EARLY_FAILURES;
  const onFailure = (file, path) => { if (log) try { appendFileSync(log, `✖ ${relative(process.cwd(), file)} :: ${path}\n`); } catch { /* reporting only */ } };
  // Warm the disk cache for the compiled shared-runtime installers once so the pool workers skip esbuild.
  if (process.env.JE_TEST_DOM !== '0') featureContextHelper.featureContextInstaller();
  const run = runPool(files, {
    root: repositoryRoot, env: testEnvironment(), concurrency: Number(values['test-concurrency']) || affordable, onFailure,
    ...(values['test-timeout'] ? { timeLimit: Number(values['test-timeout']) } : {}),
    options: {
      ...(values['test-name-pattern'] ? { testNamePatterns: values['test-name-pattern'].map(pattern) } : {}),
      ...(values['test-skip-pattern'] ? { testSkipPatterns: values['test-skip-pattern'].map(pattern) } : {}),
      ...(values['test-only'] ? { only: true } : {}),
    },
  });
  let step;
  while (!(step = await run.next()).done) for (const sink of sinks) sink.push(step.value);
  await Promise.all(sinks.map(sink => sink.end()));
  return step.value ? 0 : 1;
}

const files = selected();
if (files.length === 0) {
  process.exitCode = 0;                 // an empty part runs nothing
} else if (plain) {
  // `node --test` loads what is required into itself and its children, but what is imported only into them.
  const load = [...typeScriptFlags, `--require=${join(repositoryRoot, 'tests/frontend/pool/watchdog-plain.cjs')}`,
    ...(process.env.JE_EARLY_FAILURES ? [`--import=${join(repositoryRoot, 'tests/runner/early-failures.mjs')}`] : [])];
  const result = spawnSync(process.execPath, [...load, '--test', ...testArguments, ...args, ...(positionals.length ? [] : files)],
    { cwd: repositoryRoot, stdio: 'inherit', env: testEnvironment() });
  process.exitCode = result.error || result.signal || result.status === null ? 1 : result.status;
} else {
  process.exitCode = await runInPool(files);
}
