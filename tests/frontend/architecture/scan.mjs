// Shared scanner and rule collectors for the architecture guard tests (frontend.md §2.4, §5).
// Not a test file (no `.test.mjs`), so tests/frontend/run.mjs does not run it on its own.
//
// Import edges come from the TypeScript AST (the `typescript` devDependency), never from a regex, so
// imports inside comments or strings are not counted and every import form is (static, `export … from`,
// `import x = require()`, dynamic `import()`, and `import('x').T` type nodes).
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export { ts };
export const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
export const here = fileURLToPath(new URL('./', import.meta.url));
export const srcRoot = 'client/src';

// ---------------------------------------------------------------------------------------------------------
// Files

/** Repo-relative POSIX paths of every file under client/src ending in one of `extensions`, sorted. */
export function listSources(extensions = ['.ts']) {
  const out = [];
  (function walk(folder) {
    for (const entry of readdirSync(join(repoRoot, folder), { withFileTypes: true })) {
      const path = `${folder}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (extensions.some(ext => entry.name.endsWith(ext))) out.push(path);
    }
  })(srcRoot);
  return out.sort();
}

export const readSource = file => readFileSync(join(repoRoot, file), 'utf8');
export const readJson = name => JSON.parse(readFileSync(join(here, name), 'utf8'));

/** The canonical feature map (PLAN.md "Canonical feature list"), shared with the backend parity test. */
export const featureMapPath = 'docs/feature-map.json';
export const readFeatureMap = () => JSON.parse(readFileSync(join(repoRoot, featureMapPath), 'utf8'));
/** The map's rows whose own folder is client/src/features/<name> (kind `feature`), in map order. */
export const mappedFeatures = (map = readFeatureMap()) => map.features.filter(row => row.kind === 'feature');

/** `wc -l` semantics (the plan's baseline command): the number of newline characters. */
export const lineCount = text => text.split('\n').length - 1;

/**
 * Where a client/src file belongs. `features/admin-tags` is part of `media-tags` (PLAN.md canonical
 * feature list: admin-tags is folded into media-tags on both sides).
 * @returns {{ area: string, feature?: string }}
 */
export function classify(file) {
  const inner = file.startsWith(`${srcRoot}/`) ? file.slice(srcRoot.length + 1) : file;
  const parts = inner.split('/');
  if (parts[0] === 'features' && parts.length > 2) {
    return { area: 'feature', feature: parts[1] === 'admin-tags' ? 'media-tags' : parts[1] };
  }
  return { area: parts.length > 1 ? parts[0] : '(root)' };
}

/**
 * A feature's own bridge file: `features/<f>/**​/host.ts`, `host-*.ts` or `*-host.ts`. C1 moves
 * `host/<f>-host.ts` to `features/<f>/host*.ts` (seerr gets several, media-tags gets host.ts,
 * rules-host.ts and admin/host.ts), so all of these names count.
 */
export function isFeatureHostFile(file) {
  if (classify(file).area !== 'feature') return false;
  const base = posix.basename(file);
  return base === 'host.ts' || base.startsWith('host-') || base.endsWith('-host.ts');
}

// ---------------------------------------------------------------------------------------------------------
// Parsing

/** Doc comments are never looked at, so they are not parsed. */
const jsDocParsingMode = ts.JSDocParsingMode.ParseNone;

const parsed = new Map();
/** Parse a repo-relative .ts file once per process, with client/tsconfig.json's options. */
export function parse(file) {
  if (!parsed.has(file)) {
    const { options } = clientConfig();
    parsed.set(file, ts.createSourceFile(file, readSource(file), {
      languageVersion: options.target, setExternalModuleIndicator: ts.getSetExternalModuleIndicator(options), jsDocParsingMode,
    }, true, ts.ScriptKind.TS));
  }
  return parsed.get(file);
}

const listings = new WeakMap();
/** A file's nodes in the order a walk visits them, for each the position after its subtree, and the positions of each kind; made once per file. */
export function listing(sf) {
  let list = listings.get(sf);
  if (!list) {
    const nodes = [], ends = [], kinds = new Map();
    (function add(node) {
      const i = nodes.push(node) - 1, same = kinds.get(node.kind);
      if (same) same.push(i); else kinds.set(node.kind, [i]);
      ts.forEachChild(node, add);
      ends[i] = nodes.length;
    })(sf);
    list = { nodes, ends, kinds, calls: null };
    listings.set(sf, list);
  }
  return list;
}

/** The nodes of a file of the given kinds, in the order a walk visits them. */
export function nodesOf(sf, ...kinds) {
  const { nodes, kinds: positions } = listing(sf);
  const found = kinds.flatMap(kind => positions.get(kind) ?? []);
  if (kinds.length > 1) found.sort((a, b) => a - b);
  return found.map(i => nodes[i]);
}

let cachedConfig;
function clientConfig() {
  cachedConfig ??= ts.getParsedCommandLineOfConfigFile(join(repoRoot, 'client/tsconfig.json'), {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: d => { throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n')); },
  });
  return cachedConfig;
}

function resolveRelative(from, specifier) {
  const base = posix.normalize(posix.join(posix.dirname(from), specifier));
  const candidates = [base, `${base}.ts`, `${base}/index.ts`];
  if (/\.m?js$/.test(base)) candidates.push(base.replace(/\.m?js$/, '.ts'));
  for (const candidate of candidates) {
    const abs = join(repoRoot, candidate);
    if (existsSync(abs) && statSync(abs).isFile()) return candidate;
  }
  return null;
}

/**
 * Every module reference in a file.
 * kind: import | export | import-equals | dynamic-import | import-type (an `import('x').T` type node).
 * typeOnly: erased at build time. client/tsconfig.json sets `verbatimModuleSyntax`, so only an
 * `import type` / `export type` clause is erased; `import { type A } from 'x'` still emits `import 'x'`
 * (a runtime side-effect import), so it counts as runtime here.
 * target: the resolved repo-relative file for a relative specifier, else null.
 * @returns {{ specifier: string, target: string|null, typeOnly: boolean, kind: string, line: number }[]}
 */
export function moduleReferences(file, sf = parse(file)) {
  const refs = [];
  const add = (node, literal, kind, typeOnly) => {
    if (!literal || !ts.isStringLiteralLike(literal)) return;
    const specifier = literal.text;
    refs.push({
      specifier,
      target: specifier.startsWith('.') ? resolveRelative(file, specifier) : null,
      typeOnly,
      kind,
      line: lineOf(sf, node),
    });
  };
  const { ImportDeclaration, ExportDeclaration, ImportEqualsDeclaration, ImportKeyword, ImportType } = ts.SyntaxKind;
  for (const node of nodesOf(sf, ImportDeclaration, ExportDeclaration, ImportEqualsDeclaration, ImportKeyword, ImportType)) {
    if (ts.isImportDeclaration(node)) {
      add(node, node.moduleSpecifier, 'import', Boolean(node.importClause?.isTypeOnly));
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      add(node, node.moduleSpecifier, 'export', node.isTypeOnly);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add(node, node.moduleReference.expression, 'import-equals', node.isTypeOnly);
    } else if (node.kind === ImportKeyword && ts.isCallExpression(node.parent)) {
      add(node, node.parent.arguments[0], 'dynamic-import', false);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node, node.argument.literal, 'import-type', true);
    }
  }
  return refs;
}

export const lineOf = (sf, node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

// ---------------------------------------------------------------------------------------------------------
// Ratchet: current {file: {key: count}} against a baseline of the same shape.

/**
 * @returns {{ regressions: string[], improvements: string[] }} regressions: a (file, key) pair that is new or
 * whose count grew. improvements: a recorded pair whose count fell or vanished (the baseline can be lowered).
 */
export function compareCounts(current, baseline) {
  const regressions = [];
  const improvements = [];
  for (const [file, keys] of Object.entries(current)) {
    for (const [key, count] of Object.entries(keys)) {
      const allowed = baseline[file]?.[key] ?? 0;
      if (count > allowed) regressions.push(`${file}: ${key} ×${count} (baseline ${allowed})`);
    }
  }
  for (const [file, keys] of Object.entries(baseline)) {
    for (const [key, allowed] of Object.entries(keys)) {
      const count = current[file]?.[key] ?? 0;
      if (count < allowed) improvements.push(`${file}: ${key} ×${count} (baseline ${allowed}; lower it)`);
    }
  }
  return { regressions: regressions.sort(), improvements: improvements.sort() };
}

const bump = (map, file, key) => {
  map[file] ??= {};
  map[file][key] = (map[file][key] ?? 0) + 1;
};

/** Sort a {file: {key: n}} or {file: n} map for stable JSON. */
export function sortedMap(map) {
  return Object.fromEntries(Object.keys(map).sort().map(file => [file,
    typeof map[file] === 'object' ? Object.fromEntries(Object.keys(map[file]).sort().map(k => [k, map[file][k]])) : map[file]]));
}

// ---------------------------------------------------------------------------------------------------------
// §2.4 rules 1 and 2: imports

/** Runtime imports of these `features/<f>/public-api.ts` files are allowed (they re-export only pure modules). */
export const PURE_PUBLIC_APIS = new Set([]);

const CONTEXT = `${srcRoot}/host/context.ts`;

/**
 * Rule 1 (feature import rule) and rule 2 (host rule). A feature file may import its own feature, core/,
 * contracts/, host/context.ts, features/shared/ and `import type` from another feature's public-api.ts.
 * host/** may not import features/**.
 * @returns {{ violations: Record<string, Record<string, number>>, unresolved: string[], edges: Map<string, Set<string>> }}
 *   edges: runtime import edges between files of the same feature (for the cycle check).
 */
export function importViolations(files = listSources()) {
  const violations = {};
  const unresolved = [];
  const edges = new Map();
  for (const file of files) {
    const from = classify(file);
    for (const ref of moduleReferences(file)) {
      if (!ref.specifier.startsWith('.')) continue;   // client/src has no package imports today
      if (!ref.target) { unresolved.push(`${file}:${ref.line} ${ref.specifier}`); continue; }
      const to = classify(ref.target);
      if (from.area === 'feature') {
        if (to.area === 'feature' && to.feature === from.feature) {
          if (!ref.typeOnly) {
            if (!edges.has(file)) edges.set(file, new Set());
            edges.get(file).add(ref.target);
          }
          continue;
        }
        if (to.area === 'core' || to.area === 'contracts' || ref.target === CONTEXT) continue;
        if (to.area === 'feature' && to.feature === 'shared') continue;
        if (to.area === 'feature' && ref.target === `${srcRoot}/features/${to.feature}/public-api.ts`
          && (ref.typeOnly || PURE_PUBLIC_APIS.has(ref.target))) continue;
        bump(violations, file, `import ${ref.target}`);
      } else if (from.area === 'host' && to.area === 'feature') {
        bump(violations, file, `host-import ${ref.target}`);
      }
    }
  }
  return { violations, unresolved, edges };
}

/**
 * Import cycles inside one feature: strongly connected components (Tarjan) of the runtime same-feature
 * import graph that have more than one file or a self-import. Type-only imports are erased and never form
 * a runtime cycle, so they are left out.
 * @returns {string[][]} each component's files, sorted.
 */
export function cycles(edges) {
  let index = 0;
  const stack = [];
  const info = new Map();
  const out = [];
  const nodes = [...new Set([...edges.keys(), ...[...edges.values()].flatMap(s => [...s])])].sort();
  function strong(v) {
    info.set(v, { index, low: index, on: true });
    index++;
    stack.push(v);
    for (const w of [...(edges.get(v) ?? [])].sort()) {
      if (!info.has(w)) { strong(w); info.get(v).low = Math.min(info.get(v).low, info.get(w).low); }
      else if (info.get(w).on) info.get(v).low = Math.min(info.get(v).low, info.get(w).index);
    }
    if (info.get(v).low === info.get(v).index) {
      const component = [];
      let w;
      do { w = stack.pop(); info.get(w).on = false; component.push(w); } while (w !== v);
      if (component.length > 1 || edges.get(v)?.has(v)) out.push(component.sort());
    }
  }
  for (const v of nodes) if (!info.has(v)) strong(v);
  return out.sort((a, b) => a[0].localeCompare(b[0]));
}

// ---------------------------------------------------------------------------------------------------------
// §5.3 generated markers

/**
 * Generated files under client/src (frontend.md §5.3). An entry with a `/` is a path; a bare name is looked up
 * by basename anywhere under client/src, so B2's moves of the GEN files need no edit here.
 */
export const GENERATED_SOURCES = [
  'client/src/contracts/generated.ts',
  'client/src/contracts/schema.ts',
  'status-vocabulary.ts',
  'compact-quality.ts',
  'per-user-props.ts',
  'genre-table.ts',
];
// Not listed (coordinator decision E1 (a), step-logs/lane-lm.md): awards-data.ts, rating-data.ts and
// media-language.ts are hand-written source-of-truth tables (no generator; scripts/build_poster_assets.py only
// reads them), and quality-data.ts is hand-written apart from the aspect-ratio region that
// scripts/generate_technical_ratios.py rewrites between its in-body markers. None carries a file header or
// linguist-generated, and all four stay under the file-size guardrail.

/** Other generated outputs that must carry `linguist-generated` in .gitattributes (§5.3). */
export const GENERATED_OUTPUTS = [
  'client/generated-manifest.json',
  'Jellyfin.Plugin.JellyfinEnhanced/js/**/*.js.map',
  'client/html-maps/**/*.js.map',
];

/**
 * The file's header: the comments before its first token (after a BOM or shebang).
 * A generated header starts with `Generated by <tool>` or `GENERATED by <tool>` and the tool path exists, e.g.
 * `// Generated by tools/ClientContracts. Do not edit.`
 * @returns {{ header: string, generated: boolean, tool: string|null, toolExists: boolean }}
 */
export function generatedHeader(text) {
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const ranges = ts.getLeadingCommentRanges(text, ts.getShebang(text.slice(start))?.length ?? start) ?? [];
  const header = ranges.map(r => text.slice(r.pos, r.end)).join('\n');
  const first = ranges[0] ? text.slice(ranges[0].pos, ranges[0].end).replace(/^\/[/*]+\s*/, '') : '';
  const match = /^(?:Generated|GENERATED) by\s+([^\s;,]+?)[.;,]?(?:\s|$)/.exec(first);
  const tool = match?.[1] ?? null;
  return { header, generated: Boolean(match), tool, toolExists: Boolean(tool && existsSync(join(repoRoot, tool))) };
}

/**
 * Resolve GENERATED_SOURCES to files. A bare name must match exactly one file under client/src.
 * @returns {{ entry: string, files: string[] }[]}
 */
export function generatedSourceFiles(sources = listSources()) {
  return GENERATED_SOURCES.map(entry => ({
    entry,
    files: entry.includes('/') ? sources.filter(f => f === entry) : sources.filter(f => posix.basename(f) === entry),
  }));
}

/** path → its `linguist-generated` attribute value (`true`, `unspecified`, …), or null without git. */
export function linguistGenerated(paths) {
  const result = spawnSync('git', ['check-attr', '--stdin', 'linguist-generated'], {
    cwd: repoRoot, input: paths.join('\n') + '\n', encoding: 'utf8',
  });
  if (result.error || result.status !== 0) return null;
  const values = new Map();
  for (const line of result.stdout.split('\n')) {
    const at = line.lastIndexOf(': linguist-generated: ');
    if (at >= 0) values.set(line.slice(0, at), line.slice(at + ': linguist-generated: '.length));
  }
  return values;
}

/** Tracked files for a GENERATED_OUTPUTS pattern (git pathspec glob), or null without git. */
export function trackedFiles(pattern) {
  const result = spawnSync('git', ['ls-files', '-z', '--', `:(glob)${pattern}`], { cwd: repoRoot, encoding: 'utf8' });
  if (result.error || result.status !== 0) return null;
  return result.stdout.split('\0').filter(Boolean).sort();
}

/**
 * §5.3 gaps: {entry: ['header' | 'gitattributes' | 'missing' | 'ambiguous']}.
 * header: the generated source does not start with a `Generated by <existing tool>` header.
 * gitattributes: the file (or, for an output glob, any tracked match) lacks `linguist-generated=true`.
 * @returns {{ gaps: Record<string, string[]>, gitAvailable: boolean }}
 */
export function generatedGaps() {
  const gaps = {};
  const add = (entry, gap) => { (gaps[entry] ??= []).push(gap); };
  const checked = [];   // {entry, files} whose files must all be linguist-generated
  for (const { entry, files } of generatedSourceFiles()) {
    if (files.length !== 1) { add(entry, files.length ? 'ambiguous' : 'missing'); continue; }
    const marker = generatedHeader(readSource(files[0]));
    if (!marker.generated || !marker.toolExists) add(entry, 'header');
    checked.push({ entry, files });
  }
  let values = null;
  const outputs = GENERATED_OUTPUTS.map(entry => ({ entry, files: entry.includes('*') ? trackedFiles(entry) : [entry] }));
  if (outputs.every(o => o.files !== null)) {
    for (const o of outputs) {
      if (o.files.length) checked.push(o);
      else add(o.entry, 'missing');
    }
    values = linguistGenerated(checked.flatMap(c => c.files));
  }
  if (values) {
    for (const { entry, files } of checked) if (files.some(f => values.get(f) !== 'true')) add(entry, 'gitattributes');
  }
  for (const entry of Object.keys(gaps)) gaps[entry].sort();
  return { gaps, gitAvailable: values !== null };
}

// ---------------------------------------------------------------------------------------------------------
// §5.1 file size

export const MAX_LINES = 800;
export const MAX_STYLE_LINES = 1500;

/** The limit for a client/src file: none for a marked generated file, 1500 for `*-styles.ts`/`*.css`, else 800. */
export function lineLimit(file, text = readSource(file)) {
  if (generatedHeader(text).generated) return Infinity;
  return file.endsWith('-styles.ts') || file.endsWith('.css') ? MAX_STYLE_LINES : MAX_LINES;
}

/** {file: lines} for every client/src .ts/.css file over its limit. */
export function sizeOffenders(files = listSources(['.ts', '.css'])) {
  const out = {};
  for (const file of files) {
    const text = readSource(file);
    const lines = lineCount(text);
    if (lines > lineLimit(file, text)) out[file] = lines;
  }
  return out;
}

/** Drop `_comment`-style keys from a baseline or map file. */
export const withoutComments = map => Object.fromEntries(Object.entries(map).filter(([key]) => !key.startsWith('_')));

// ---------------------------------------------------------------------------------------------------------
// Feature map → CONTRIBUTING.md "Where things live" (backend.md §7.6)

/** The table rows of CONTRIBUTING.md's "Where things live" section, rendered from docs/feature-map.json. */
export function whereThingsLiveRows(map = readFeatureMap()) {
  const code = path => `\`${path}/\``;
  return map.features.map(row => {
    const name = `\`${row.name}\`${row.kind === 'area' ? ' (area)' : ''}`;
    const client = row.client.map(path => code(path.slice(srcRoot.length + 1))).join(', ');
    const backend = row.backend ? code(row.backend)
      : row.backendServedBy ? `none (served by ${code(row.backendServedBy)})` : 'none';
    const tests = [...row.tests.frontend, ...row.tests.backend].map(code).join(', ') || '–';
    return `| ${name} | ${client} | ${backend} | ${tests} |`;
  });
}
