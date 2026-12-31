import { readdirSync, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url));
export const frontendRoot = fileURLToPath(new URL('../', import.meta.url));

/** Discover every nested behavioral spec; an empty suite is an error. */
export function discoverTests(directory = frontendRoot) {
  function walk(folder) {
    return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
      const path = join(folder, entry.name);
      return entry.isDirectory() ? walk(path) : entry.name.endsWith('.test.mjs') ? [path] : [];
    });
  }
  const files = walk(directory).sort();
  if (!files.length) throw new Error(`No frontend tests discovered under ${directory}`);
  return files;
}

/** The test files that these words name, each a path or a part of one, as the other suites take them. */
export function namedTests(words, all = discoverTests()) {
  return [...new Set(words.flatMap(word => {
    const path = resolve(word);
    if (statSync(path, { throwIfNoEntry: false })?.isFile()) return [path];
    const found = all.filter(file => relative(repositoryRoot, file).replaceAll('\\', '/').includes(word));
    if (!found.length) throw new Error(`No frontend test file is called "${word}", in whole or in part.`);
    return found;
  }))];
}

/**
 * The files split into the listed ones (repository-relative, e.g. the files a change can reach) and the rest, each in
 * discovery order. Together they are exactly `files`, each once; a listed file not in `files` is ignored.
 */
export function splitFirst(files, listed) {
  const wanted = new Set(listed.map(file => resolve(repositoryRoot, file)));
  const first = files.filter(file => wanted.has(file)), rest = files.filter(file => !wanted.has(file));
  if (first.length + rest.length !== files.length || new Set([...first, ...rest]).size !== new Set(files).size)
    throw new Error('splitFirst changed the set of test files');
  return { first, rest };
}

/**
 * Test files run at once: JE_TEST_CONCURRENCY when it is a positive integer, otherwise one
 * less than the machine's cores, capped at 8 (fewer longer-lived workers amortize startup,
 * Maglev JIT, and pooled admin pages for far lower CPU while staying faster than the baseline
 * wall time) and never below 4 (the four-core CI runner keeps 4).
 */
const requestedConcurrency = Number(process.env.JE_TEST_CONCURRENCY);
export const testConcurrency = Number.isInteger(requestedConcurrency) && requestedConcurrency > 0
  ? requestedConcurrency
  : Math.max(4, Math.min(8, availableParallelism() - 1));

/**
 * For runs without the pool (JE_TEST_POOL=0; pool.mjs has its own limits). A hung test fails on its own instead of
 * stalling the whole run. Node 22 (CI) applies --test-timeout to each test file as a whole, newer Node to each test,
 * so the limit leaves room for the heaviest file on a slow runner.
 */
export const testArguments = ['--test-timeout=300000', `--test-concurrency=${testConcurrency}`];

/** Some tests import the client's TypeScript as it is written. Node 22 before 22.18 (CI) reads it only when told to. */
export const typeScriptFlags = process.features.typescript ? [] : ['--experimental-strip-types', '--disable-warning=ExperimentalWarning'];

/** Dates and locale-formatted text must not depend on the machine running the tests. */
export function testEnvironment(extra = {}) {
  // Every test process loads jsdom, the harness and esbuild's JS API. NODE_COMPILE_CACHE lets
  // Node reuse V8's compiled code for those modules between processes and runs (keyed by each file's content and the
  // V8 version, so an edited module is compiled again). JE_NODE_COMPILE_CACHE=0 turns it off.
  const cache = process.env.JE_NODE_COMPILE_CACHE === '0' ? {} : { NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE || join(repositoryRoot, 'node_modules/.cache/node-compile-cache') };
  return { ...process.env, ...cache, TZ: 'UTC', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', ...extra };
}
