#!/usr/bin/env node
// The type checker's self-test: does the pinned tsc-rs still catch every planted type error, and report nothing on
// clean code? It needs no other compiler. Run by `scripts/restructure-gates.sh tool`; run it after every tsc-rs
// version bump (an exact pin) before landing the bump.
//
//   node scripts/typecheck-selftest.mjs [--jobs 6] [--checker /path/to/tsc-rs] [--live] [--alone]
//   (--live applies the cases to the current tree;
//    --alone checks every case in a run of its own, never in batches.)
//
// 1. The current client/ tree plus the fixtures (tests/typecheck/fixtures, one per strictness option client/tsconfig.json
//    sets, plus two that must stay clean) in a folder of their own, checked once: nothing in the tree imports a fixture
//    and every fixture is a module, so the tree must have no diagnostic at all, and each fixture exactly its recorded
//    ones (tests/typecheck/planted.json "fixtures": line and code, as TypeScript 6.0.3 reported them).
// 2. Cases (planted.json "cases": 129 single-site mutations of client/src, 22 kinds), applied to the client/ tree of the
//    commit they were recorded at (so they never go stale) and checked; the diagnostics must be exactly the
//    recorded ones (file, line, code; "alsoAccept" names the code tsc-rs reports instead at the same place where
//    TypeScript 7 changed it on purpose). That tree lies packed in tests/typecheck/planted-tree.tar.br, because a shallow
//    clone and one of the public branch lack the commit; where the commit is, a packed tree that is not its fails the test.
//    To make it again for another commit, in a clone that has it: git -c tar.umask=0002 archive --format=tar COMMIT client/src client/tsconfig.json
//    | brotli -o tests/typecheck/planted-tree.tar.br
//    With --live, the cases whose source text is unchanged are applied to the current tree instead, and fewer than 100 such
//    cases fail the test. The rest of such a file may have changed since, so away from the mutated line only the files and
//    codes must be the recorded ones.
//    Cases that cannot influence each other share one run (see `independent` below), and
//    a run covers every file its mutations can reach: the mutated files and everything that imports them. Any
//    disagreement in a shared run is decided by checking the cases concerned again, each alone on the whole tree.
// Any missed or extra diagnostic fails. Prints one line per failure and a summary.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';
import { tscRs } from './typecheck-tool.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const jobs = Number(opt('--jobs', 6));
const checker = opt('--checker', null) ?? tscRs();
const planted = JSON.parse(readFileSync(join(root, 'tests/typecheck/planted.json'), 'utf8'));
const diag = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/;
const started = performance.now();

function parse(output, tree) {
  const out = [];
  for (const line of output.split('\n')) {
    const m = diag.exec(line.trim());
    if (m) out.push({ file: relative(join(tree, 'client'), resolve(join(tree, 'client'), m[1])).split('\\').join('/'), line: Number(m[2]), code: m[4], message: m[5] });
  }
  return out;
}
function check(tree, ...flags) {
  return new Promise((resolveCheck, reject) => {
    const child = spawn(checker, ['-p', join(tree, 'client/tsconfig.json'), '--pretty', 'false', ...flags], { cwd: join(tree, 'client') });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('error', reject);
    child.on('close', status => {
      const diags = parse(output, tree);
      // A checker that fails without one diagnostic did not check anything.
      if (status !== 0 && !diags.length) reject(new Error(`${checker} exited ${status} without a diagnostic:\n${output.slice(0, 2000)}`));
      else resolveCheck(diags);
    });
  });
}
const key = d => `${d.file}:${d.line} ${d.code}`;
/** Expected against actual as multisets (one line can carry the same diagnostic twice). */
function compare(expected, actual, also = []) {
  const left = [...actual];
  const take = k => { const i = left.findIndex(d => key(d) === k); if (i < 0) return false; left.splice(i, 1); return true; };
  const missed = [];
  for (const e of expected) {
    if (take(key(e))) continue;
    const alt = also.find(a => a.insteadOf === e.code && a.file === e.file && a.line === e.line);
    if (alt && take(key(alt))) continue;
    missed.push(e);
  }
  return { missed, extra: left };
}
/** As compare, for a case on a tree that has changed since it was recorded: exact on the mutated line, by file and code elsewhere. */
function compareChanged(c, actual) {
  const here = d => d.file === c.file && d.line === c.line, kind = d => `${d.file} ${d.code}`;
  const onLine = compare(c.expect.filter(here), actual.filter(here), c.alsoAccept);
  const accepted = new Set([...c.expect, ...c.alsoAccept].map(kind)), got = new Set(actual.map(kind));
  return {
    missed: [...onLine.missed, ...c.expect.filter(e => !here(e) && !got.has(kind(e)) && !c.alsoAccept.some(a => a.insteadOf === e.code && a.file === e.file && got.has(kind(a))))],
    extra: [...onLine.extra, ...actual.filter(d => !here(d) && !accepted.has(kind(d)))],
  };
}
const failures = [];
const fail = text => { failures.push(text); console.log(`FAIL ${text}`); };

/** A checker's input: the sources and the configuration, nothing else of client/. */
function copyClient(from, to) {
  mkdirSync(join(to, 'client'), { recursive: true });
  for (const part of ['src', 'tsconfig.json']) cpSync(join(from, 'client', part), join(to, 'client', part), { recursive: true });
}
const temporary = [];
const scratch = name => { const dir = mkdtempSync(join(tmpdir(), `je-tc-self-${name}-`)); temporary.push(dir); return dir; };
process.on('exit', () => { for (const dir of temporary) rmSync(dir, { recursive: true, force: true }); });

// 1. the current tree and the fixtures
const fixtureFolder = 'src/__typecheck_selftest__';
let clean = true;
async function currentTree() {
  const current = scratch('current');
  copyClient(root, current);
  mkdirSync(join(current, 'client', fixtureFolder));
  for (const name of Object.keys(planted.fixtures)) cpSync(join(root, 'tests/typecheck/fixtures', name), join(current, 'client', fixtureFolder, name));
  const onDisk = readdirSync(join(root, 'tests/typecheck/fixtures')).filter(n => n.endsWith('.ts')).sort();
  if (JSON.stringify(onDisk) !== JSON.stringify(Object.keys(planted.fixtures).sort())) fail(`fixtures on disk ${onDisk.join(',')} differ from planted.json`);
  const diags = await check(current);
  for (const d of diags.filter(d => !d.file.startsWith(`${fixtureFolder}/`))) { clean = false; fail(`clean tree: ${key(d)} ${d.message}`); }
  for (const [name, expected] of Object.entries(planted.fixtures)) {
    const file = `${fixtureFolder}/${name}`;
    const { missed, extra } = compare(expected.map(e => ({ file, ...e })), diags.filter(d => d.file === file));
    for (const d of missed) fail(`fixture ${name}: missed ${d.code} at line ${d.line}`);
    for (const d of extra) fail(`fixture ${name}: extra ${key(d)} ${d.message}`);
  }
}
const currentDone = currentTree();
currentDone.catch(() => {});   // reported where it is awaited

// 2. the planted cases
const live = args.includes('--live'), packed = 'tests/typecheck/planted-tree.tar.br';
const base = scratch('base');
let cases = planted.cases, mode;
if (!live) {
  mode = `the recorded commit ${planted.recordedAt.slice(0, 8)}`;
  const tree = brotliDecompressSync(readFileSync(join(root, packed)));
  if (spawnSync('git', ['cat-file', '-e', `${planted.recordedAt}^{commit}`], { cwd: root }).status === 0) {
    const archive = spawnSync('git', ['-c', 'tar.umask=0002', 'archive', '--format=tar', planted.recordedAt, 'client/src', 'client/tsconfig.json'], { cwd: root, maxBuffer: 1 << 30 });
    if (archive.status !== 0) throw new Error(`git archive failed: ${archive.stderr}`);
    if (!archive.stdout.equals(tree)) fail(`${packed} is not the tree of ${planted.recordedAt}`);
  } else mode += ' as it is packed (this clone does not have the commit)';
  const untar = spawnSync('tar', ['-x', '-C', base], { input: tree });
  if (untar.status !== 0) throw new Error(`tar failed: ${untar.stderr}`);
} else {
  mode = 'the current tree';
  copyClient(root, base);
  // The cases were recorded without noUnusedLocals: a mutation that drops the last use of a name would report that too.
  const config = join(base, 'client/tsconfig.json'), { compilerOptions, ...rest } = JSON.parse(readFileSync(config, 'utf8'));
  writeFileSync(config, JSON.stringify({ ...rest, compilerOptions: { ...compilerOptions, noUnusedLocals: false } }));
  // Relocate each case by its unchanged source line; a case whose line changed or repeats cannot be applied.
  cases = cases.flatMap(c => {
    const path = join(base, 'client', c.file);
    if (!existsSync(path)) return [];
    const text = readFileSync(path, 'utf8');
    const haystack = `\n${text}\n`, needle = `\n${c.context}\n`;
    const at = haystack.indexOf(needle);
    if (at < 0 || haystack.indexOf(needle, at + 1) >= 0) return [];
    const lineStart = at, shift = text.slice(0, lineStart).split('\n').length - c.line;
    const start = lineStart + c.startInLine;
    if (text.slice(start, start + c.original.length) !== c.original) return [];
    return [{ ...c, line: c.line + shift, start, end: start + c.original.length, expect: c.expect.map(e => e.file === c.file ? { ...e, line: e.line + shift } : e),
      alsoAccept: c.alsoAccept.map(e => e.file === c.file ? { ...e, line: e.line + shift } : e) }];
  });
  if (cases.length < 100) fail(`only ${cases.length} of ${planted.cases.length} planted cases still apply to the current tree`);
}
const sources = new Map();
const sourceOf = file => { let text = sources.get(file); if (text === undefined) sources.set(file, text = readFileSync(join(base, 'client', file), 'utf8')); return text; };
cases = cases.filter(c => {
  if (sourceOf(c.file).slice(c.start, c.end) === c.original) return true;
  fail(`case ${c.id} (${c.kind}) ${c.file}:${c.line}: the recorded text is not at its offset`);
  return false;
});

// Which cases may share a run. TypeScript checks a file against the exported types of the modules it imports (directly
// or through others), so a mutation can change the diagnostics of its own file and of files that import it, nowhere
// else; and not even of those when it cannot change an exported type, which holds inside a `seal`:
//   - the body of a function whose return type is written down, and the initializer of a declaration whose type is;
//   - a call that is a statement of the module itself (an entry's IIFE): it declares nothing;
//   - the `type` of `import type {…}` / `export type {…} from`, and `override`: they say how a name may be used or
//     what it must override, not what type it has.
// Two cases are independent when neither is, unsealed, in the import closure of the other's file; within one file, when
// each has a seal of its own and keeps the line numbers.
const tsFiles = [];
(function walk(dir) {
  for (const entry of readdirSync(join(base, 'client', dir), { withFileTypes: true })) {
    if (entry.isDirectory()) walk(`${dir}/${entry.name}`);
    else if (entry.name.endsWith('.ts')) tsFiles.push(`${dir}/${entry.name}`);
  }
})('src');
const known = new Set(tsFiles);
/** Every relative path a file's text quotes that names a source: a superset of its imports in any syntax. */
const imports = new Map(tsFiles.map(file => [file, [...sourceOf(file).matchAll(/['"`](\.\.?\/[^'"`\n]*|\.\.?)['"`]/g)]
  .map(m => join(dirname(file), m[1])).flatMap(p => [p, `${p}.ts`, `${p}.d.ts`, `${p}/index.ts`].filter(q => known.has(q)))]));
const importers = new Map(tsFiles.map(file => [file, []]));
for (const [file, targets] of imports) for (const target of targets) importers.get(target).push(file);
const reach = (graph, starts) => { const seen = new Set(starts); for (const file of seen) for (const next of graph.get(file)) seen.add(next); return seen; };
/** Ambient declarations are visible everywhere, imported or not. */
const ambient = tsFiles.filter(file => file.endsWith('.d.ts') || /\bdeclare\s+(global|module)\b/.test(sourceOf(file)));

const ts = createRequire(import.meta.url)('typescript');   // only as a parser, as in scripts/client-build.mjs
const parsed = new Map();
function sealOf(c) {
  if (ambient.includes(c.file)) return null;
  const text = sourceOf(c.file);
  let source = parsed.get(c.file);
  if (!source) parsed.set(c.file, source = ts.createSourceFile(c.file, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS));
  const holds = node => node && node.getStart(source) <= c.start && node.end >= c.end;
  const typeWord = c.original === 'type ' && c.replacement === '';
  let seal = null;
  (function visit(node, parent) {
    if (seal || node.pos > c.start || node.end < c.end) return;
    if ((ts.isFunctionLike(node) && node.type && holds(node.body))
      || ((ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node)) && node.type && holds(node.initializer))
      || (parent === source && ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) && holds(node))
      || (typeWord && (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && /^(import|export) $/.test(text.slice(node.getStart(source), c.start)))
      || (c.original === 'override ' && c.replacement === '' && ts.isPropertyDeclaration(node))) { seal = node; return; }
    ts.forEachChild(node, child => visit(child, node));
  })(source, null);
  return seal;
}
const lines = text => text.split('\n').length;
for (const c of cases) {
  c.seal = sealOf(c);
  c.closure = reach(imports, [c.file]);
  c.keepsLines = lines(c.original) === lines(c.replacement);
}
const independent = (a, b) => a.file === b.file
  ? Boolean(a.seal && b.seal && a.seal !== b.seal && a.keepsLines && b.keepsLines)
  : (a.seal || !b.closure.has(a.file)) && (b.seal || !a.closure.has(b.file));

const batches = [];
if (args.includes('--alone')) for (const c of cases) batches.push([c]);
else {
  // First fit, the most entangled cases first: a few full runs, then small ones.
  const conflicts = new Map(cases.map(c => [c, cases.filter(other => other !== c && !independent(c, other)).length]));
  for (const c of [...cases].sort((a, b) => conflicts.get(b) - conflicts.get(a) || a.id - b.id)) {
    const batch = batches.find(candidate => candidate.every(other => independent(c, other)));
    if (batch) batch.push(c); else batches.push([c]);
  }
}

const copies = [];
/** Runs `work(item, tree)` over the items, `jobs` at once, each in a copy of the base tree that it leaves as it was. */
async function inCopies(items, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(jobs, items.length) }, async (_, i) => {
    if (!copies[i]) copyClient(base, copies[i] = scratch('job'));
    while (queue.length) await work(queue.shift(), copies[i]);
  }));
}
/**
 * The diagnostics with these cases applied, over `files`, or over the whole tree exactly as client/tsconfig.json has it
 * when null. A run over `files` leaves out the checker's own lib.*.d.ts (step 1 checks them; no case can change them) and
 * uses two checker threads instead of four, because several runs share the machine.
 */
async function checkWith(tree, group, files) {
  const config = join(tree, 'client/tsconfig.json');
  const texts = new Map();
  for (const c of [...group].sort((a, b) => b.start - a.start)) {   // from the end, so earlier offsets stay right
    const text = texts.get(c.file) ?? sourceOf(c.file);
    texts.set(c.file, text.slice(0, c.start) + c.replacement + text.slice(c.end));
  }
  for (const [file, text] of texts) writeFileSync(join(tree, 'client', file), text);
  if (files) {
    const { include: _include, ...options } = JSON.parse(readFileSync(join(base, 'client/tsconfig.json'), 'utf8'));
    options.compilerOptions = { ...options.compilerOptions, skipDefaultLibCheck: true };
    writeFileSync(config, JSON.stringify({ ...options, files }));
  }
  try { return await (files ? check(tree, '--checkers', '2') : check(tree)); }
  finally {
    for (const file of texts.keys()) writeFileSync(join(tree, 'client', file), sourceOf(file));
    if (files) cpSync(join(base, 'client/tsconfig.json'), config);
  }
}

let checked = 0;
const again = new Set();
await inCopies(batches, async (batch, tree) => {
  if (batch.length === 1 && args.includes('--alone')) { again.add(batch[0]); return; }
  const affected = reach(importers, batch.map(c => c.file));
  const diags = await checkWith(tree, batch, [...new Set([...affected, ...ambient])]);
  const byFile = Map.groupBy(batch, c => c.file);
  const outside = diags.some(d => !byFile.has(d.file));
  for (const [file, group] of byFile) {
    const { missed, extra } = compare(group.flatMap(c => c.expect), diags.filter(d => d.file === file), group.flatMap(c => c.alsoAccept));
    if (outside || missed.length || extra.length) for (const c of group) again.add(c);
    else checked += group.length;
  }
});
await inCopies([...again].sort((a, b) => a.id - b.id), async (c, tree) => {
  const diags = await checkWith(tree, [c], null);
  const { missed, extra } = live ? compareChanged(c, diags) : compare(c.expect, diags, c.alsoAccept);
  checked++;
  for (const d of missed) fail(`case ${c.id} (${c.kind}) ${c.file}:${c.line}: missed ${key(d)}`);
  for (const d of extra) fail(`case ${c.id} (${c.kind}) ${c.file}:${c.line}: extra ${key(d)} ${d.message}`);
});
await currentDone;

const seconds = ((performance.now() - started) / 1000).toFixed(1);
const version = spawnSync(checker, ['--version'], { encoding: 'utf8' }).stdout.trim();
console.log(`typecheck self-test (${version} at ${relative(root, checker) || checker}): clean tree ${clean ? 'clean' : 'NOT clean'}; `
  + `${Object.keys(planted.fixtures).length} option fixtures; ${checked} of ${planted.cases.length} planted cases on ${mode}, in ${batches.length} run(s)`
  + `${again.size ? `, ${again.size} checked alone` : ''}; `
  + `${failures.length} failure(s); ${seconds} s`);
process.exitCode = failures.length ? 1 : 0;
